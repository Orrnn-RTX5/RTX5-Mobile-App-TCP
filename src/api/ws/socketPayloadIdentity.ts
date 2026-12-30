/**
 * ============================================================================
 * FILE: socketPayloadIdentity.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   Every message that arrives on a WebSocket is checked here before the app
 *   uses it. The check asks: "Does this message really belong to the broker
 *   and the trading account that is active right now?"
 *   If the message names a different broker, a different account or an older
 *   login session, the answer is "no" and the caller throws the message away.
 *
 * WHY WE NEED IT
 *   A user can switch accounts or brokers while a socket is still open. A late
 *   message for the OLD account could then arrive and be shown as if it were
 *   the balance or the positions of the NEW account. In a trading app that is
 *   dangerous. This file is the guard that stops such mix-ups.
 *
 * WHO USES THIS FILE
 *   - the account socket (accountSocket.ts)
 *   - the legacy trading socket (socket.ts)
 *   - BrokerRealtimeService (the main trading socket)
 *   - QuotesWebSocketService (the live price socket)
 *   - CandlesWebSocketService (the chart candle socket)
 *
 * HOW IT WORKS (step by step)
 *   1. Collect the outer message and the objects nested inside it.
 *   2. Look in them for a broker id. If one is written and it is not ours,
 *      reject the message.
 *   3. Do the same for the account login number.
 *   4. Do the same for the session epoch.
 *   5. Look at the channel name. Some channels end with an account login.
 *      If that login is not ours, reject the message.
 *   6. If nothing was wrong, accept the message.
 *   Important: a message that does not mention any of these values is
 *   accepted. Many message types simply do not carry them, and the socket was
 *   already opened for the right session.
 *
 * WORDS YOU WILL SEE
 *   - payload        : the content of one message from the server.
 *   - identity       : broker id + account login + session epoch together.
 *   - broker id      : the name of the broker company.
 *   - account login  : the number of the trading account.
 *   - session epoch  : a counter that goes up each time the user logs in or
 *                      switches account. An old number means an old session.
 *   - channel        : the topic of a message, for example the positions of
 *                      one account.
 *   - record         : a plain object with named fields.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Only the TYPE of the identity is imported (broker id, account login, epoch).
import type { ActiveBrokerSessionIdentity } from '../../state/activeBrokerSession';

// ----------------------------------------------------------------------------
// SECTION 2: SMALL CLEANING HELPERS
// ----------------------------------------------------------------------------

// Returns the value as a plain object, or null when it is not one.
// Arrays, numbers, texts and empty values all give null.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  // It must exist, be an object, and must not be an array.
  value && typeof value === 'object' && !Array.isArray(value)

    // Yes: treat it as an object with named fields.
    ? value as Record<string, unknown>

    // No: there is nothing to read from it.
    : null;

// Turns any value into text without spaces at the start or the end.
// A missing value becomes an empty text.
const clean = (value: unknown): string => String(value ?? '').trim();

// The same cleaning, and also lower case, because broker names must match
// even when the server writes them with different capital letters.
const cleanBroker = (value: unknown): string => clean(value).toLowerCase();

// Checks if two account logins mean the same account.
// The server may send the login as a number and the app may hold it as text,
// so a plain text compare is not enough.
const sameAccountLogin = (left: unknown, right: unknown): boolean => {
  // Clean both sides into text.
  const leftText = clean(left);
  const rightText = clean(right);

  // Exactly the same text: it is the same account.
  if (leftText === rightText) return true;

  // If one side is not made of digits only, we cannot compare as numbers,
  // and the texts were already different, so they do not match.
  if (!/^\d+$/.test(leftText) || !/^\d+$/.test(rightText)) return false;

  // Both sides are digits: turn them into numbers.
  const leftNumber = Number(leftText);
  const rightNumber = Number(rightText);

  // They match when the numbers are equal. The "safe integer" check refuses
  // numbers that are too big to be compared exactly.
  return Number.isSafeInteger(leftNumber) && leftNumber === rightNumber;
};

// ----------------------------------------------------------------------------
// SECTION 3: CHANNELS THAT BELONG TO ONE ACCOUNT
// ----------------------------------------------------------------------------

// Channel names start with one of these words and end with an account login.
// Only for these channels is the ending checked against our own account.
// Other channels (for example price or candle channels) end with a symbol.
const ACCOUNT_SCOPED_CHANNELS = new Set([
  'account',
  'metrics',
  'positions',
  'orders',
  'drawings',
  'deals',
  'history',
  'state',
]);

// ----------------------------------------------------------------------------
// SECTION 4: FIND A VALUE THAT THE SERVER REALLY WROTE
// ----------------------------------------------------------------------------

// Looks through several objects for the first field that has a real value.
// The server does not always use the same field name, so a list of possible
// names (keys) is tried on every object.
const explicitValue = (
  // The objects to search, in order of importance.
  records: readonly Record<string, unknown>[],

  // The possible field names for the value we want.
  keys: readonly string[],
): unknown => {
  // Go through each object.
  for (const record of records) {
    // Try each possible field name on this object.
    for (const key of keys) {
      // Use the field only when it is present and not empty.
      if (record[key] !== undefined && record[key] !== null && record[key] !== '') {
        // Found it: the first real value wins.
        return record[key];
      }
    }
  }

  // Nothing found: the message does not mention this value at all.
  return undefined;
};

// ----------------------------------------------------------------------------
// SECTION 5: THE MAIN CHECK
// ----------------------------------------------------------------------------

/**
 * Rejects explicit cross-broker/account/epoch payloads while allowing protocols
 * that omit identity fields and rely on their already-captured socket session.
 */
export const payloadMatchesSocketIdentity = (
  // The message that came from the server (any shape).
  payload: unknown,

  // The broker, account and session that the socket was opened for.
  identity: ActiveBrokerSessionIdentity,
): boolean => {
  // The message itself must be a plain object.
  const outer = asRecord(payload);

  // If it is not (a text, a number, an array...), reject it.
  if (!outer) return false;

  // First level: the message plus the three places where the server usually
  // puts the real content. Places that are missing are removed by the filter.
  const first = [
    outer,
    asRecord(outer.data),
    asRecord(outer.payload),
    asRecord(outer.result),
  ].filter((record): record is Record<string, unknown> => Boolean(record));

  // Contract v3 trade frames nest the row one level deeper:
  // `{channel, data:{event_id, type, data:{ticket, account_login, broker_id, ...}}}`.
  // So the full search list is the first level plus one more level inside
  // each content object. The outer message is skipped here because its own
  // inner content is already in the first level.
  const records = [
    ...first,
    ...first.slice(1).map((record) => asRecord(record.data)),
  ].filter((record): record is Record<string, unknown> => Boolean(record));

  // CHECK 1: the broker. Read the broker id if the message wrote one.
  const brokerId = explicitValue(records, ['broker_id', 'brokerId']);

  // A broker id is written and it is not our broker: reject.
  if (brokerId !== undefined && cleanBroker(brokerId) !== cleanBroker(identity.brokerId)) {
    return false;
  }

  // CHECK 2: the account. Read the account login if the message wrote one.
  const accountLogin = explicitValue(records, ['account_login', 'accountLogin', 'login']);

  // `account_login` is a JSON number on the wire; compare numerically when both
  // sides are numeric so `200074`, `"200074"` and `"0200074"` agree.
  // A login is written and it is not our account: reject.
  if (accountLogin !== undefined && !sameAccountLogin(accountLogin, identity.accountLogin)) {
    return false;
  }

  // CHECK 3: the session. Read the session epoch if the message wrote one.
  const epoch = explicitValue(records, ['session_epoch', 'sessionEpoch']);

  // An epoch is written and it is not our current one (old session): reject.
  if (epoch !== undefined && Number(epoch) !== identity.sessionEpoch) {
    return false;
  }

  // CHECK 4: the channel name. Some servers call this field "topic".
  const channel = clean(outer.channel ?? outer.topic);

  // Only check when the message has a channel name.
  if (channel) {
    // A channel name has two parts joined by a dot. Find the first dot.
    const separator = channel.indexOf('.');

    // Go on only when there is a dot and there is text before it.
    if (separator > 0) {
      // The part before the dot says what kind of channel it is.
      const prefix = channel.slice(0, separator).toLowerCase();

      // The part after the dot is the account login for account channels.
      const scopedLogin = channel.slice(separator + 1);

      // It is an account channel and its login is not our account: reject.
      if (ACCOUNT_SCOPED_CHANNELS.has(prefix) && !sameAccountLogin(scopedLogin, identity.accountLogin)) {
        return false;
      }
    }
  }

  // Nothing in the message points to another broker, account or session.
  return true;
};
