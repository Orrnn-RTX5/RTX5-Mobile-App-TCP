/**
 * ============================================================================
 * FILE: protectionTriggeredEvent.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A position can have a stop loss (SL) and a take profit (TP): prices at
 *   which the server closes the position by itself. When the market reaches
 *   one of these prices we say the SL or the TP was "hit" or "triggered".
 *   The server then tells the app through the trade WebSocket.
 *
 *   This file has one main helper. It reads one socket message and answers:
 *     - "this is an SL hit" or "this is a TP hit", together with clean data
 *       about it (ticket, row, data for the journal, and a fingerprint), or
 *     - null, which means "this message is not an SL or TP hit".
 *
 * WHY WE NEED IT
 *   The server has used two ways to report a hit:
 *     - NEW (contract v3): a normal "position closed" event whose data has a
 *       close reason field set to sl or tp.
 *     - OLD (legacy): an event named sl triggered or tp triggered.
 *   The rest of the app should not care about that. It wants one clean answer
 *   in one fixed shape. Messages that are broken or unknown must never cause
 *   harm, so they simply give null.
 *
 * WHO USES THIS FILE
 *   - BrokerRealtimeService (the trading socket). For every position message
 *     it first calls the main helper. When the answer is not null it:
 *       1. skips the event when its fingerprint was already handled,
 *       2. ends the "closing..." state of that ticket on the screen,
 *       3. tells the modify-position logic that this ticket changed,
 *       4. writes an "SL/TP triggered" line in the Terminal journal,
 *       5. asks the server for the true list of positions, and
 *       6. loads the saved history and account data again.
 *
 * HOW IT WORKS (step by step)
 *   1. The message must be a plain object, else the answer is null.
 *   2. Find the event name: use the name the caller already found when it is
 *      one we know, else read it from the message.
 *   3. Find the details object (the position data) inside the message.
 *   4. When the event is a "position closed" event, turn its close reason
 *      sl or tp into the SL or TP hit name. Other reasons give null.
 *   5. The ticket must be a real positive whole number, else null.
 *   6. Build the answer: a clean row, the data for the journal line, and a
 *      fingerprint that identifies this one hit.
 *
 * IMPORTANT
 *   This is a pure function. It does not touch the socket, the screen or any
 *   saved state. Data goes in, an answer comes out. Every object it returns is
 *   frozen (nobody can change it later).
 *
 * WORDS YOU WILL SEE
 *   - SL / TP       : stop loss / take profit. Together called "protection".
 *   - triggered     : the price was reached and the server closed the position.
 *   - terminal event: an event after which the position no longer exists.
 *   - ticket        : the number the broker gives to one position.
 *   - envelope      : the outer object of the message (it holds the event name).
 *   - details       : the inner object with the position data.
 *   - inherited event name : the event name the caller already found in the
 *                     outer message and passes in.
 *   - canonical     : the one official spelling of a name.
 *   - journal       : the Terminal journal, a list in the app that shows what
 *                     happened in the account.
 *   - fingerprint   : a short text that identifies one exact event. When the
 *                     same event arrives twice, the second copy is skipped.
 *   - safe integer  : a whole number small enough for JavaScript to store it
 *                     exactly (up to 9007199254740991).
 *   - legacy        : old; still accepted, but the server no longer sends it.
 */

// ----------------------------------------------------------------------------
// SECTION 1: TYPES AND FIXED NAMES
// ----------------------------------------------------------------------------

// Any object whose fields are not known in advance.
type UnknownRecord = Record<string, unknown>;

// The two old event names that report a hit directly (stop loss and take profit).
/**
 * Legacy event names. Contract v3 no longer sends them (SL/TP hits arrive as
 * `position_closed` with `close_reason`), but they stay harmlessly accepted.
 */
const PROTECTION_TRIGGER_EVENTS = new Set(['sl.triggered', 'tp.triggered']);

// The cleaned name of the normal "position closed" event (the new way to report a hit).
const POSITION_CLOSED_EVENT = 'position.closed';

// A table from the close reason of a closed position to the hit name it means.
// Only two reasons are hits. Every other reason is an ordinary close.
const CLOSE_REASON_TO_PROTECTION_EVENT: Readonly<Record<string, 'sl.triggered' | 'tp.triggered'>> =
  // Frozen, so nobody can change the table.
  Object.freeze({
    // The stop loss reason means a stop loss hit.
    sl: 'sl.triggered',

    // The take profit reason means a take profit hit.
    tp: 'tp.triggered',
  });

// ----------------------------------------------------------------------------
// SECTION 2: SMALL CLEANING HELPERS
// ----------------------------------------------------------------------------

// Gives back the value as an object when it is a plain object, otherwise null.
// A list is also an object in JavaScript, so lists are left out on purpose.
const asRecord = (value: unknown): UnknownRecord | null =>
  // It must be present, of type object, and not a list.
  value && typeof value === 'object' && !Array.isArray(value)

    // Yes: use it as an object.
    ? (value as UnknownRecord)

    // No: answer null.
    : null;

// Cleans an event name so all spellings look the same.
const normalizeEventName = (value: unknown): string =>
  // A missing value becomes an empty text first.
  String(value ?? '')

    // Remove the spaces at the start and at the end.
    .trim()

    // Make every letter lower case.
    .toLowerCase()

    // Turn every run of underscores or dashes into one dot.
    .replace(/[_-]+/g, '.');

// Cleans a close reason so all spellings look the same. Note: here the joining
// sign is an underscore, not a dot, because the reasons are written that way.
const normalizeCloseReason = (value: unknown): string =>
  // A missing value becomes an empty text first.
  String(value ?? '')

    // Remove the spaces at the start and at the end.
    .trim()

    // Make every letter lower case.
    .toLowerCase()

    // Turn every run of dots, spaces or dashes into one underscore.
    .replace(/[.\s-]+/g, '_');

// ----------------------------------------------------------------------------
// SECTION 3: THE SHAPE OF THE ANSWER
// ----------------------------------------------------------------------------

// The clean answer for one SL or TP hit.
export type NormalizedProtectionTriggeredEvent = Readonly<{
  // Which hit it was: the stop loss hit or the take profit hit.
  eventName: 'sl.triggered' | 'tp.triggered';

  // The ticket number of the position that was closed.
  ticket: number;

  // A copy of the position data, with the ticket and the hit name written in.
  row: Readonly<UnknownRecord>;

  // The data used to write the line in the Terminal journal.
  journalPayload: Readonly<{
    // The ticket number of the position.
    ticket: number;

    // Optional: the position ticket, when the server sent one.
    position_ticket?: string | number;

    // Optional: the account number.
    account_login?: string | number;

    // Optional: the symbol (for example EURUSD).
    symbol?: string;

    // Optional: the price at which the position was really closed.
    price_close?: number | string;

    // Optional: another price field the server may send.
    price?: number | string;

    // Optional: a reason text that is shown in the journal line.
    reason?: string;

    // Optional: the close reason exactly as the server sent it.
    close_reason?: string;

    // The hit name, written into two fields (type and event) so every reader
    // finds it.
    type: 'sl.triggered' | 'tp.triggered';
    event: 'sl.triggered' | 'tp.triggered';
  }>;

  // A short text that identifies this one hit: the hit name, the ticket and an
  // event number joined with colons. Used to skip a copy of the same event.
  eventFingerprint: string;
}>;

// ----------------------------------------------------------------------------
// SECTION 4: READ ONE MESSAGE AND DECIDE IF IT IS AN SL OR TP HIT
// Input 1: one message (any value).
// Input 2 (optional): the event name the caller already found. Empty by default.
// Output: the clean answer above, or null when it is not an SL or TP hit.
// ----------------------------------------------------------------------------

/**
 * Normalizes an SL/TP hit into one terminal event.
 *
 * Contract v3: `{type:'position_closed', data:{ticket, close_reason:'sl'|'tp', price_close,
 * profit, swap, deal_ticket, closed_at}}`. The other close reasons (`stop_out`,
 * `netting_close`, `netting_reverse`) are ordinary terminal closes, not SL/TP hits.
 * Legacy `{type:'sl_triggered'|'tp_triggered', data:{ticket}}` envelopes are still accepted.
 * Unknown/malformed messages remain harmless hints and return null.
 */
export const normalizeProtectionTriggeredEvent = (
  // The message to read. It can be anything.
  data: unknown,

  // The event name the caller already found. When it is not given it is empty.
  inheritedEventName = '',
): NormalizedProtectionTriggeredEvent | null => {
  // STEP 1: use the message only when it is a plain object.
  const envelope = asRecord(data);

  // Not an object: it cannot be a hit.
  if (!envelope) {
    // Answer "not a hit".
    return null;
  }

  // STEP 2: find the event name. Clean the name the caller passed in.
  const inherited = normalizeEventName(inheritedEventName);

  // Use that name when it is one of the names we care about (the two old hit
  // names, or the position closed name). Otherwise read the name from the
  // message itself: its type, event or action field, cleaned.
  const rawEventName = (
    PROTECTION_TRIGGER_EVENTS.has(inherited) || inherited === POSITION_CLOSED_EVENT
      ? inherited
      : normalizeEventName(envelope.type ?? envelope.event ?? envelope.action)
  );

  // STEP 3: find the details (the position data). Use the first of these
  // fields that holds a plain object. When none does, the message itself is
  // the details.
  const details =
    asRecord(envelope.data) ??
    asRecord(envelope.payload) ??
    asRecord(envelope.result) ??
    asRecord(envelope.position) ??
    envelope;

  // STEP 4: work out which hit it is. For a position closed event, look up
  // its cleaned close reason in the table (sl or tp). Any other reason gives
  // an empty name. For every other event keep the name as it is.
  const eventName = rawEventName === POSITION_CLOSED_EVENT
    ? CLOSE_REASON_TO_PROTECTION_EVENT[normalizeCloseReason(details.close_reason)] ?? ''
    : rawEventName;

  // Only the two hit names go on. Everything else is not a hit.
  if (!PROTECTION_TRIGGER_EVENTS.has(eventName)) {
    // Answer "not a hit".
    return null;
  }

  // STEP 5: read the ticket from the ticket field of the details only.
  const rawTicket = details.ticket;

  // The ticket is not usable when any of these is true:
  if (
    // it is not a number (a text is not accepted here),
    typeof rawTicket !== 'number' ||
    // or it is not a whole number that JavaScript can store exactly,
    !Number.isSafeInteger(rawTicket) ||
    // or it is zero or below.
    rawTicket <= 0
  ) {
    // Without a usable ticket we cannot say which position closed.
    return null;
  }

  // STEP 6: build the answer. The ticket is now known to be good.
  const ticket = rawTicket;

  // The hit name, now known to be one of the two exact names.
  const canonicalEventName = eventName as 'sl.triggered' | 'tp.triggered';

  // A frozen copy of the details with the clean values written in.
  const row = Object.freeze({
    // Start with every field of the details.
    ...details,

    // The checked ticket number.
    ticket,

    // Keep the position ticket the server sent; when there is none, use the ticket.
    position_ticket: details.position_ticket ?? ticket,

    // Write the hit name into the event, type and status fields, so every
    // reader of the row sees the same name.
    event: canonicalEventName,
    type: canonicalEventName,
    status: canonicalEventName,
  });

  // Find a value that tells this event apart from other events of the same
  // ticket. Use the first of these fields that has a value: the event id, the
  // deal ticket, the close time, a correlation id, other time fields, and last
  // the close price. When none is there, use an empty text.
  const eventSequence =
    details.event_id ??
    envelope.event_id ??
    details.deal_ticket ??
    details.closed_at ??
    details.correlation_id ??
    details.time_close ??
    details.time ??
    details.timestamp ??
    details.price_close ??
    envelope.correlation_id ??
    '';

  // The close reason as the server sent it, but only when it is a text.
  const closeReason = typeof details.close_reason === 'string' ? details.close_reason : undefined;

  // Return the frozen answer.
  return Object.freeze({
    // Which hit it was.
    eventName: canonicalEventName,

    // The ticket of the closed position.
    ticket,

    // The clean copy of the position data.
    row,

    // The data for the Terminal journal line, frozen too.
    journalPayload: Object.freeze({
      // The ticket of the closed position.
      ticket,

      // The position ticket, only as the server sent it (may be missing).
      position_ticket: details.position_ticket as string | number | undefined,

      // The account number (servers use two field names for it).
      account_login: (details.account_login ?? details.login) as string | number | undefined,

      // The symbol of the position.
      symbol: details.symbol as string | undefined,

      // The real close price (servers use two field names for it).
      price_close: (details.price_close ?? details.close_price) as number | string | undefined,

      // Another price field, used by the journal when no close price is known.
      price: details.price as number | string | undefined,

      // The reason text for the journal: the reason field, or else the close reason.
      reason: (details.reason ?? closeReason) as string | undefined,

      // Add the close reason field only when the server sent one.
      ...(closeReason ? { close_reason: closeReason } : {}),

      // The hit name, in both the type and the event field.
      type: canonicalEventName,
      event: canonicalEventName,
    }),

    // The fingerprint: hit name, ticket and event value, joined with colons.
    eventFingerprint: `${canonicalEventName}:${String(ticket)}:${String(eventSequence)}`,
  });
};
