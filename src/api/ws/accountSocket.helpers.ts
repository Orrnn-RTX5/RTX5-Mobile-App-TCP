/**
 * ============================================================================
 * FILE: accountSocket.helpers.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It holds two small helpers for live account data:
 *     1. One helper builds the "account socket session": the account login and
 *        the identity (broker, account, session epoch) that a socket belongs to.
 *     2. One helper reads the account numbers (balance, equity, margin, free
 *        margin, margin level, floating profit, ...) out of a server message
 *        and returns them in the one fixed shape that the app store expects.
 *
 * WHY WE NEED IT
 *   The servers do not always use the same field names. One server writes the
 *   used margin as "margin_used", another as "usedMargin", and numbers may come
 *   as text. The data may also be wrapped inside other objects. Without this
 *   file every caller would need its own long list of names. Here the list is
 *   kept in one place, so every screen reads the same numbers in the same way.
 *
 * WHO USES THIS FILE
 *   - src/api/ws/accountSocket.ts : the account socket (both helpers).
 *   - src/api/ws/BrokerRealtimeService.ts : the main trading socket reads the
 *     account numbers from its metrics messages.
 *   - src/api/account.ts : reads the account numbers from the REST answer.
 *   - src/services/bootstrapApp.ts : reads them while the app starts up.
 *
 * HOW IT WORKS (step by step)
 *   Reading account numbers:
 *     1. Start at the outer object of the message.
 *     2. Read every known account field from it. For each field a list of
 *        possible names is tried, and the first real number wins.
 *     3. Look inside the usual wrapper fields (data, account, snapshot,
 *        metrics, payload) and do the same there, again and again, deeper.
 *     4. Numbers found deeper inside win over numbers found outside, but
 *        outside numbers that have no deeper value are kept (for example a
 *        login written only on the outer object).
 *     5. If nothing was found at all, the answer is "nothing" (null).
 *   Building the socket session:
 *     1. Take the snapshot of the active broker session.
 *     2. Refuse when there is no session, no access token or no checked
 *        trading socket address.
 *     3. Return the login and the identity of that session.
 *
 * WORDS YOU WILL SEE
 *   - metrics        : the live account numbers (balance, equity, margin ...).
 *   - balance        : the money on the account without open trades.
 *   - equity         : balance plus the profit or loss of open trades.
 *   - margin         : money that is blocked because trades are open.
 *   - free margin    : money that can still be used to open new trades.
 *   - margin level   : equity divided by margin, as a percent.
 *   - floating       : the profit or loss of all open trades right now.
 *   - alias          : another name for the same field.
 *   - capture        : a snapshot of the active broker session and its login
 *                      tokens, taken at one moment.
 *   - identity       : broker id + account login + session epoch together.
 *   - session epoch  : a counter that goes up on every login or account
 *                      switch. An older number means an older session.
 *   - finite number  : a real number (not NaN and not Infinity).
 *   - WeakSet        : a list of objects we already visited. "Weak" means it
 *                      does not keep those objects in memory by itself.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The shape of the account numbers in the live account store. Only the type
// is imported, no code.
import type { LiveAccountData } from '../../state/liveAccountState';

// The types of the active session snapshot and of the session identity.
import type {
  ActiveBrokerSessionCapture,
  ActiveBrokerSessionIdentity,
} from '../../state/activeBrokerSession';

// Two shared tools: one turns a server value into a number (it also accepts
// text like "1,250.5"), the other finds how many decimals the money has.
import { readBackendNumber, resolveAccountCurrencyDigits } from '../../utils/accountCurrency';

// ----------------------------------------------------------------------------
// SECTION 2: TYPES
// ----------------------------------------------------------------------------

// Everything the account socket needs to know about the session it serves.
export type AccountWsSession = {
  // The trading account number as text. It is used in the channel names.
  login: string;

  // The broker, account and session epoch. Used to drop late messages that
  // belong to an older login or to another account.
  identity: ActiveBrokerSessionIdentity;
};

// ----------------------------------------------------------------------------
// SECTION 3: NUMBER HELPERS
// ----------------------------------------------------------------------------

// Turns one server value into a real number, or "undefined" when it is not a
// number. Empty text, true / false and missing values all give "undefined".
function toFiniteNumber(value: unknown): number | undefined {
  // Let the shared tool do the work, so all screens read numbers the same way.
  return readBackendNumber(value);
}

// Goes through several possible values and returns the first one that is a
// real number. The order of the values is the order of preference.
function pickFiniteNumber(...values: unknown[]): number | undefined {
  // Look at each value in turn.
  for (const value of values) {
    // Try to turn it into a number.
    const parsed = toFiniteNumber(value);

    // It worked: this is the answer, the later values are not needed.
    if (parsed !== undefined) {
      return parsed;
    }
  }

  // None of the values was a number.
  return undefined;
}

// ----------------------------------------------------------------------------
// SECTION 4: READ THE ACCOUNT NUMBERS FROM ONE OBJECT
// This looks only at the fields of the one object it gets. It does not look
// inside nested objects (that is done in SECTION 5).
// ----------------------------------------------------------------------------

// Builds the account numbers from one object. Returns null when the object
// holds none of the known fields.
function extractMetricsFromRecord(source: Record<string, unknown>): Partial<LiveAccountData> | null {
  // Start with an empty result. Only fields that are found are added, so a
  // missing field never overwrites a good value in the store.
  const metrics: Partial<LiveAccountData> = {};

  // The account number. Servers use many names for it.
  const login = pickFiniteNumber(
    source.login,
    source.account_login,
    source.accountLogin,
    source.account_id,
    source.accountId,
    source.account_number,
    source.accountNumber,
  );

  // The balance (money without open trades).
  const balance = pickFiniteNumber(source.balance_amount, source.balance, source.Balance);

  // The credit or bonus money that the broker added to the account.
  const credit = pickFiniteNumber(
    source.credit_amount,
    source.credit,
    source.credit_bonus,
    source.bonus,
  );

  // The equity (balance plus the result of open trades).
  const equity = pickFiniteNumber(source.equity_amount, source.equity, source.Equity);

  // Account snapshots use several aliases across the REST and realtime
  // gateways. Prefer the explicit "used" fields before the legacy `margin`
  // field so a placeholder `margin: 0` cannot hide a populated used-margin
  // value from the same payload.
  // (In simple words: the names that clearly say "used margin" are tried
  // first, and the old plain margin name is tried last.)
  const margin = pickFiniteNumber(
    source.margin_used,
    source.used_margin,
    source.marginUsed,
    source.usedMargin,
    source.margin,
  );

  // The free margin (money still available for new trades).
  const marginFree = pickFiniteNumber(
    source.free_margin_amount,
    source.margin_free,
    source.free_margin,
    source.freeMargin,
    source.margin_available,
    source.marginAvailable,
  );

  // The margin level in percent.
  const marginLevel = pickFiniteNumber(source.margin_level, source.marginLevel);

  // The floating profit or loss of all open trades. This has the longest
  // list of names because every server calls it something different.
  const floating = pickFiniteNumber(
    source.floating,
    source.floatingPnl,
    source.floating_pnl,
    source.unrealizedPnl,
    source.unrealizedPL,
    source.unrealizedPnL,
    source.unrealized_pnl,
    source.profit,
    source.pnl,
    source.pl,
    source.profitLoss,
    source.unrealized_pl,
  );

  // Copy each number into the result, but only when it was found.
  // The result always uses the store's own field names.
  if (login !== undefined) metrics.login = login;
  if (balance !== undefined) metrics.balance = balance;
  if (credit !== undefined) metrics.credit = credit;
  if (equity !== undefined) metrics.equity = equity;
  if (margin !== undefined) metrics.margin = margin;
  if (marginFree !== undefined) metrics.margin_free = marginFree;
  if (marginLevel !== undefined) metrics.margin_level = marginLevel;
  if (floating !== undefined) metrics.floating = floating;

  // The account currency (for example USD), only when it is real text.
  if (typeof source.currency === 'string' && source.currency.trim()) {
    // Remove spaces and use capital letters, so every screen shows it the same.
    metrics.currency = source.currency.trim().toUpperCase();
  }

  // The number of decimals of the currency, when the server sends it.
  if (source.currency_digits !== undefined || source.currencyDigits !== undefined) {
    // Check the value with the shared tool. It refuses strange values.
    const digits = resolveAccountCurrencyDigits(
      source,
      source.currency_digits ?? source.currencyDigits,
    );

    // Store it only when the value was accepted.
    if (digits !== null) {
      metrics.currency_digits = digits;
    }
  }

  // The leverage of the account (for example 100 for 1:100).
  const leverage = pickFiniteNumber(source.leverage);

  // Zero or a negative leverage makes no sense, so it is ignored.
  if (leverage !== undefined && leverage > 0) {
    metrics.leverage = leverage;
  }

  // The publication token: a stamp the server puts on each set of account
  // numbers. The store uses it to refuse numbers older than the ones it has.
  const rawToken = source.publication_token ?? source.publicationToken;

  // Keep it only when it is non-empty text, without outer spaces.
  if (typeof rawToken === 'string' && rawToken.trim()) {
    metrics.publication_token = rawToken.trim();
  }

  // The server may say the numbers are valid or not.
  if (typeof source.valid === 'boolean') {
    metrics.valid = source.valid;
  }

  // The server may say the numbers are old (stale).
  if (typeof source.stale === 'boolean') {
    metrics.stale = source.stale;
  }

  // Broker `NO-INVENTED-RATE` valuation availability flag (`available: false`,
  // `reason: "margin_unavailable"` when FX/margin valuation cannot be computed).
  const rawAvailable = source.available ?? source.metrics_available ?? source.metricsAvailable;
  if (typeof rawAvailable === 'boolean') {
    metrics.available = rawAvailable;
  }

  if (typeof source.reason === 'string' && source.reason.trim()) {
    metrics.reason = source.reason.trim();
  }

  // A status word from the server, only when it is non-empty text.
  if (typeof source.status === 'string' && source.status.trim()) {
    metrics.status = source.status.trim();
  }

  // The time the server calculated these numbers.
  if (source.calculated_at !== undefined || source.calculatedAt !== undefined) {
    metrics.calculated_at = (source.calculated_at ?? source.calculatedAt) as string | number;
  }

  // The time these numbers are valid for ("as of").
  if (source.as_of !== undefined || source.asOf !== undefined) {
    metrics.as_of = (source.as_of ?? source.asOf) as string | number;
  }

  // The time of the source data that the numbers were built from.
  if (source.source_as_of !== undefined || source.sourceAsOf !== undefined) {
    metrics.source_as_of = (source.source_as_of ?? source.sourceAsOf) as string | number;
  }

  // The broker that sent the numbers.
  const rawBrokerId = source.broker_id ?? source.brokerId;

  // Keep it only when it exists and is not empty text after trimming.
  if (rawBrokerId !== undefined && rawBrokerId !== null && String(rawBrokerId).trim()) {
    metrics.broker_id = String(rawBrokerId).trim();
  }

  // Give back the result when at least one field was found, otherwise null.
  return Object.keys(metrics).length > 0 ? metrics : null;
}

// ----------------------------------------------------------------------------
// SECTION 5: LOOK INSIDE WRAPPED MESSAGES
// Servers often wrap the numbers, for example inside a data object, inside a
// snapshot, inside an account object. This walks down through those wrappers.
// ----------------------------------------------------------------------------

// Reads the account numbers from an object and from the wrappers inside it.
// The visited list stops an endless loop when an object points to itself.
function extractNestedLiveAccountMetrics(
  data: unknown,
  seen: WeakSet<object>,
): Partial<LiveAccountData> | null {
  // Only objects can hold fields. Missing values, numbers and text give null.
  if (!data || typeof data !== 'object') {
    return null;
  }

  // This object was already read on this walk: stop, to avoid a loop.
  if (seen.has(data)) {
    return null;
  }

  // Remember that this object is now being read.
  seen.add(data);

  // Treat the value as an object with named fields.
  const source = data as Record<string, unknown>;

  // Read the numbers written directly on this object.
  const directMetrics = extractMetricsFromRecord(source);

  // Try the usual wrapper fields, in this order of preference.
  for (const key of ['data', 'account', 'snapshot', 'metrics', 'payload']) {
    // The value inside this wrapper field (may be missing).
    const nested = source[key];

    // Read the numbers inside it, going deeper again if needed.
    const nestedMetrics = extractNestedLiveAccountMetrics(nested, seen);

    // The first wrapper that holds numbers gives the answer.
    if (nestedMetrics) {
      // Join both: the inner numbers win when the same field is in both
      // places, and outer-only fields (like a top login) are kept.
      return directMetrics ? { ...directMetrics, ...nestedMetrics } : nestedMetrics;
    }
  }

  // No wrapper held numbers: use what this object had itself (may be null).
  return directMetrics;
}

// ----------------------------------------------------------------------------
// SECTION 6: PUBLIC HELPERS (used by other files)
// ----------------------------------------------------------------------------

// Builds the account socket session from a snapshot of the active session.
// Returns null when this session cannot use the account socket.
export function resolveAccountWsSession(
  capture: ActiveBrokerSessionCapture | null,
): AccountWsSession | null {
  // Refuse when there is no session, the access token is empty, or the
  // session has no checked trading socket address. The socket must never
  // guess an address, so without one we simply do not connect.
  if (
    !capture ||
    !capture.credentials.accessToken.trim() ||
    !capture.session.tradeWsBase
  ) {
    return null;
  }

  // The account number as clean text (a missing value becomes empty text).
  const login = String(capture.session.accountLogin ?? '').trim();

  // Without an account number we cannot name the channels: refuse.
  if (!login) {
    return null;
  }

  // Give back the login and the identity of this exact session.
  return {
    // The account number used in the channel names.
    login,

    // The identity used later to drop messages from an older session.
    identity: {
      // Which broker.
      brokerId: capture.session.brokerId,

      // Which account (the same clean text as above).
      accountLogin: login,

      // Which login session.
      sessionEpoch: capture.session.sessionEpoch,
    },
  };
}

// Reads the live account numbers from any server message (wrapped or not).
// Returns null when the message holds no account numbers.
export function extractLiveAccountMetrics(data: unknown): Partial<LiveAccountData> | null {
  // Start the walk with a new, empty visited list for this one message.
  return extractNestedLiveAccountMetrics(data, new WeakSet<object>());
}
