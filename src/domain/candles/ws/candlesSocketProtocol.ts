/**
 * ============================================================================
 * FILE: candlesSocketProtocol.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A "protocol" is the set of rules two sides follow when they talk. This
 *   file holds the rules the app follows when it talks to the broker server
 *   about candles over a WebSocket:
 *     1. Which socket address is allowed (only the exact checked address of
 *        the active broker, never a guessed one).
 *     2. How a timeframe is written on the server side (M1 is written 1m).
 *     3. How a candle channel name is built (candles, symbol, timeframe,
 *        joined with dots).
 *     4. How to tell if a message really holds a candle (it needs open,
 *        high, low and close).
 *     5. How to find the symbol and the timeframe inside a message.
 *     6. How to unpack the candles from the many message layouts the server
 *        may send (a list, a single candle, candles inside a data field...).
 *
 * WHY WE NEED IT
 *   Different servers (and different server versions) wrap candles in
 *   different ways and use different spellings (open, Open, o ...). This file
 *   hides all of that, so the socket code gets one clean list of candles with
 *   a known symbol and timeframe. The address rule protects the user: candles
 *   can only come from the broker the user is logged in to.
 *
 * WHO USES THIS FILE
 *   - candlesSocket/CandlesWebSocketService.ts : the candle socket service.
 *   - src/api/ws/quotesSocket/tickProcessor.ts : the live price socket also
 *     uses the unpack, shape and context helpers for candle messages that
 *     arrive on the quote feed.
 *   - Tests: candlesSocket.test.ts and
 *     tests/candle-engine/live-history-symbol-timeframe-matrix.test.ts.
 *
 * HOW IT WORKS (step by step)
 *   All helpers are pure: a value goes in, an answer comes out. Nothing here
 *   opens a socket or keeps any state.
 *
 * WORDS YOU WILL SEE
 *   - WSS        : a secure (encrypted) WebSocket address. It starts with
 *                  wss and two slashes. A plain ws address is not allowed.
 *   - endpoint   : the address of the server we connect to.
 *   - channel    : a named topic on the socket. A candle channel name looks
 *                  like the word candles, the symbol and the timeframe, with
 *                  dots between them.
 *   - payload    : the content of one message from the server.
 *   - envelope   : the outer wrapper object around the real data.
 *   - OHLC       : open, high, low, close. The four prices of one candle.
 *   - canonical  : the one standard spelling the app uses inside (M1, H1...).
 *   - record     : a plain object with named fields.
 *   - nested     : an object that sits inside another object.
 *   - context    : here, the symbol and the timeframe a message belongs to.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Helpers that clean a market name and a timeframe into their standard form.
import { normalizeSymbol, normalizeTimeframeStrict } from '../core/candles';
import type { Timeframe } from '../core/candleTypes';

// Checks a secure socket address and gives it back cleaned, or empty text when
// the address is not allowed.
import { normalizeBrokerWssUrl } from '../../../api/brokerRouting';

// Small helpers for reading candle fields:
// - turn a value into a plain object (or null),
// - the lists of allowed spellings for open, high, low, close, symbol and
//   timeframe (for example open, Open, OPEN, o, O),
// - pick the first filled field from such a list, or the first filled text.
import {
  asRecord,
  CANDLE_CLOSE_KEYS,
  CANDLE_HIGH_KEYS,
  CANDLE_LOW_KEYS,
  CANDLE_OPEN_KEYS,
  CANDLE_SYMBOL_KEYS,
  CANDLE_TIMEFRAME_KEYS,
  pickFirst,
  pickString,
} from '../core/candleUtils';

// ----------------------------------------------------------------------------
// SECTION 2: THE ALLOWED SOCKET ADDRESS
// The address must be the exact trading socket address that came with the
// active broker record. It must be secure, use an approved public host name
// (no raw IP number), and have no user name, password, query or hash part.
// Anything else gives empty text, which means "do not connect".
// ----------------------------------------------------------------------------

/**
 * Accepts only the exact trading WebSocket endpoint supplied by the validated
 * active broker record. It never derives a host/path or falls back globally.
 */
export const resolveCandlesWsUrl = (
  // The trading socket address of the active broker (may be missing).
  exactTradeWsBase?: string | null,

// Let the shared broker address checker decide. It returns the cleaned
// address, or empty text when the address is not allowed.
): string => normalizeBrokerWssUrl(exactTradeWsBase);

// ----------------------------------------------------------------------------
// SECTION 3: TIMEFRAMES AND CHANNEL NAMES
// Inside the app a timeframe is written like M1 or H4. The server writes the
// same thing like 1m or 4h. This section translates between them and builds
// the channel name used to ask the server for one candle stream.
// ----------------------------------------------------------------------------

// The translation table: app spelling on the left, server spelling on the right.
const CANDLE_WS_TIMEFRAME_BY_CANONICAL: Partial<Record<Timeframe, string>> = Object.freeze({
  // One minute and five minutes.
  M1: '1m',
  M5: '5m',

  // Fifteen minutes and thirty minutes.
  M15: '15m',
  M30: '30m',

  // One hour and four hours.
  H1: '1h',
  H4: '4h',

  // One day and one week.
  D1: '1d',
  W1: '1w',

  // One month. Gateway `candle_history_snapshot.go:109` explicitly rejects `'1M'`
  // as ambiguous between 1 minute and 1 month; `'MN'` is the accepted canonical token.
  MN: 'MN',
});

// Gives the server spelling of a timeframe, or null when there is none.
export const resolveCandleWsTimeframe = (tf: string): string | null => {
  // First clean the timeframe into the app spelling. Derived or unknown values
  // (e.g. M3 or H2, which have no WS channel) give null.
  const normalizedTimeframe = normalizeTimeframeStrict(tf);

  // Known WS timeframe: look it up in the table. Otherwise: give null.
  return normalizedTimeframe ? (CANDLE_WS_TIMEFRAME_BY_CANONICAL[normalizedTimeframe] ?? null) : null;
};

/**
 * Constructs the standardized dot-delimited channel string used to subscribe
 * to a specific market symbol and timeframe (e.g. `candles.EURUSD.1m`).
 */
export const createCandleChannel = (symbol: string, tf: string): string | null => {
  // Clean the market name (upper case). The broker's exact symbol is kept,
  // also a suffix after a dot.
  const normalizedSymbol = normalizeSymbol(symbol);

  // Translate the timeframe into the server spelling (or null).
  const wsTimeframe = resolveCandleWsTimeframe(tf);

  // Both parts are known: join the word candles, the symbol and the timeframe
  // with dots. If one part is missing there is no valid channel: give null.
  return normalizedSymbol && wsTimeframe
    ? `candles.${normalizedSymbol}.${wsTimeframe}`
    : null;
};

// ----------------------------------------------------------------------------
// SECTION 4: SMALL READING HELPERS (used only inside this file)
// ----------------------------------------------------------------------------

// Reads a timeframe field from an object. A timeframe may be text (like 1m)
// or a number (like 60 for sixty minutes). Anything else gives null.
const pickTimeframeValue = (record: Record<string, unknown> | null, keys: readonly string[]): unknown => {
  // Take the first filled field from the list of allowed spellings.
  const value = pickFirst(record, keys);

  // Text that is not only spaces is accepted as it is.
  if (typeof value === 'string' && value.trim()) {
    return value;
  }

  // A real number (not NaN, not Infinity) is accepted too. Otherwise null.
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

// Some servers put the candle one level deeper, inside a field. This returns
// that inner object. It tries the fields in this order: candle, bar, data,
// payload. If none of them holds a plain object, it gives null.
const getNestedRecord = (record: Record<string, unknown> | null): Record<string, unknown> | null =>
  asRecord(record?.candle) ??
  asRecord(record?.bar) ??
  asRecord(record?.data) ??
  asRecord(record?.payload) ??
  null;

// True when the object has at least one of the given fields filled in.
// A field that is missing, null or empty text does not count.
const hasAnyKey = (record: Record<string, unknown> | null, keys: readonly string[]): boolean =>
  Boolean(record && keys.some((key) => record[key] !== undefined && record[key] !== null && record[key] !== ''));

// ----------------------------------------------------------------------------
// SECTION 5: DOES THIS MESSAGE HOLD A CANDLE?
// ----------------------------------------------------------------------------

/**
 * Type guard / shape validator for incoming WebSocket messages.
 * Verifies that the payload contains at least the 4 mandatory OHLC properties,
 * accommodating various capitalizations used by different backend environments.
 */
export const hasBackendCandleShape = (payload: unknown): boolean => {
  // Turn the message into a plain object (null if it is not one).
  const record = asRecord(payload);

  // Look for a candle one level deeper.
  const nested = getNestedRecord(record);

  // Check the inner candle if there is one, otherwise the message itself.
  const candidate = nested ?? record;

  // All four prices must be present (in any of the allowed spellings).
  return (
    hasAnyKey(candidate, CANDLE_OPEN_KEYS) &&
    hasAnyKey(candidate, CANDLE_HIGH_KEYS) &&
    hasAnyKey(candidate, CANDLE_LOW_KEYS) &&
    hasAnyKey(candidate, CANDLE_CLOSE_KEYS)
  );
};

// ----------------------------------------------------------------------------
// SECTION 6: WHICH SYMBOL AND TIMEFRAME DOES A MESSAGE BELONG TO?
// ----------------------------------------------------------------------------

// Reads the symbol and the timeframe out of a channel name. Example: the
// channel for EURUSD one-minute candles gives symbol EURUSD and timeframe M1.
const extractChannelContext = (channel: unknown): { symbol: string | null; tf: string | null } => {
  // The channel name must be text. Otherwise we know nothing.
  if (typeof channel !== 'string') {
    return { symbol: null, tf: null };
  }

  // Cut the name into parts at every dot.
  const parts = channel.split('.');

  // A candle channel has at least three parts and starts with the word
  // candles. Any other channel is not a candle channel: we know nothing.
  if (parts.length < 3 || parts[0] !== 'candles') {
    return { symbol: null, tf: null };
  }

  // The LAST part is the timeframe. Clean it into the app spelling.
  const tf = normalizeTimeframeStrict(parts[parts.length - 1]);

  // Everything between the first and the last part is the symbol. The parts
  // are joined with dots again, because a symbol may itself contain a dot.
  const symbol = normalizeSymbol(parts.slice(1, -1).join('.'));

  // Give back what we found. Empty text for the symbol becomes null.
  return {
    symbol: symbol || null,
    tf,
  };
};

/**
 * Extracts the symbol and timeframe metadata from an incoming WebSocket message.
 * Searches through standard payload structures, nested data objects, and the routing
 * channel string itself to resolve the exact context of the update.
 */
export const extractCandlePayloadContext = (payload: unknown): { symbol: string | null; tf: string | null } => {
  // Turn the message into a plain object (null if it is not one).
  const record = asRecord(payload);

  // The inner object, if the server put the candle one level deeper.
  const nested = getNestedRecord(record);

  // What the channel name of the message says.
  const channelContext = extractChannelContext(record?.channel);

  // The symbol: trust the channel name first, then a symbol field on the
  // message, then a symbol field on the inner object.
  const symbol =
    channelContext.symbol ??
    pickString(record, CANDLE_SYMBOL_KEYS) ??
    pickString(nested, CANDLE_SYMBOL_KEYS);

  // The timeframe: same order. Channel name, then the message, then the
  // inner object.
  const timeframe =
    channelContext.tf ??
    pickTimeframeValue(record, CANDLE_TIMEFRAME_KEYS) ??
    pickTimeframeValue(nested, CANDLE_TIMEFRAME_KEYS);

  // Give back both values in their clean standard form (or null).
  return {
    // A found symbol is cleaned (upper case). Nothing found gives null.
    symbol: symbol ? normalizeSymbol(symbol) : null,

    // The timeframe is cleaned into the app spelling. Unknown gives null.
    tf: normalizeTimeframeStrict(timeframe),
  };
};

// ----------------------------------------------------------------------------
// SECTION 7: UNPACK THE CANDLES FROM A MESSAGE
// The server may send many layouts. This helper always gives back a plain
// list. The checks run from the most specific layout to the most general.
// The caller still checks every item with the candle shape test above.
// ----------------------------------------------------------------------------

/**
 * Flattens various possible JSON envelope formats into a consistent array of candle objects.
 * Handles nested `{ data: [...] }`, `{ items: [...] }`, `{ result: [...] }`, 
 * and single-object updates.
 */
export const getCandlePayloadItems = (payload: unknown): unknown[] => {
  // Layout 1: the message itself is already a list of candles.
  if (Array.isArray(payload)) {
    return payload;
  }

  // Turn the message into a plain object.
  const record = asRecord(payload);

  // Not an object (text, number, nothing): there are no candles.
  if (!record) {
    return [];
  }

  // Layout 2: a list of candles sits directly in one of these fields.
  // The fields are tried in this order: data, candles, items, bars.
  if (Array.isArray(record.data)) return record.data;
  if (Array.isArray(record.candles)) return record.candles;
  if (Array.isArray(record.items)) return record.items;
  if (Array.isArray(record.bars)) return record.bars;

  // Prepare the inner objects that may wrap the candles one level deeper:
  // the data field, the payload field and the result field.
  const nestedData = asRecord(record.data);
  const nestedPayload = asRecord(record.payload);
  const nestedResult = asRecord(record.result);

  // Keep only the inner objects that really exist.
  const nestedCandidates = [nestedData, nestedPayload, nestedResult].filter(
    (entry): entry is Record<string, unknown> => entry !== null,
  );

  // Layout 3: a list of candles one level deeper. This is how a v2 snapshot
  // arrives: a data object that holds a candles list.
  for (const nested of nestedCandidates) {
    if (Array.isArray(nested.candles)) return nested.candles;
    if (Array.isArray(nested.items)) return nested.items;
    if (Array.isArray(nested.bars)) return nested.bars;
    if (Array.isArray(nested.data)) return nested.data;
  }

  // Layout 4: ONE candle in a candle or bar field on the message itself.
  // It is put into a list of one.
  if (record.candle) return [record.candle];
  if (record.bar) return [record.bar];

  // Layout 5: ONE candle one level deeper. This is how a v2 update arrives:
  // a data object that holds a candle field, or a data object that IS the
  // candle (it has open, high, low and close itself).
  for (const nested of nestedCandidates) {
    if (nested.candle) return [nested.candle];
    if (nested.bar) return [nested.bar];
    if (hasBackendCandleShape(nested)) return [nested];
  }

  // Layout 6: the data field is some other object. Hand it over as one item;
  // the caller's shape check will skip it if it is not a candle.
  if (record.data && typeof record.data === 'object') return [record.data];

  // Last try: the message itself may be one candle.
  return [record];
};
