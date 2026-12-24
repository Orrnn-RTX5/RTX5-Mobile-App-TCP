/**
 * ============================================================================
 * FILE: tickProcessor.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   Every message that the live price socket receives goes through this file.
 *   It finds out what kind of message it is, takes the prices and candles out
 *   of it, cleans them, and sends each one to the places that need it:
 *     - prices go to the screens that listen, to the live chart candle, and
 *       to the waiting list that is later written into the price store;
 *     - finished candles from the server go to the live chart candle stream.
 *
 * WHY WE NEED IT
 *   The server can wrap prices in many shapes: one object, a list, a list
 *   inside a "data" field, a snapshot list, or even JSON text inside JSON.
 *   Reading all those shapes in one place keeps the socket class simple.
 *   The code was moved out of the socket class to keep that file small. It
 *   talks to the socket only through a small "bridge" (a list of functions),
 *   so it can be tested with a fake bridge and no real socket.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket in this folder). It calls
 *     the main entry function for every message, and it is the bridge.
 *   - Tests: tickProcessor.test.ts and feedContractFrames.test.ts.
 *
 * HOW IT WORKS (step by step)
 *   1. If the message is still text that looks like JSON, read it as data.
 *   2. Control messages (answers to our subscribe requests, errors, pong)
 *      carry no price. They are skipped here; the socket handles them.
 *   3. Candle messages are checked (right broker session? candle source
 *      allowed?) and given to the live chart candle stream.
 *   4. A pure candle frame stops here. Any other message is opened up into a
 *      list of possible prices. Useful outer fields (time, sequence number,
 *      broker, session) are copied into each price.
 *   5. Each possible price goes through the tick step:
 *      a. clean it with the tick normalizer; skip "no price" entries quietly
 *         and count broken ones;
 *      b. ask the socket if it belongs to the current session and is newer
 *         than the last price of that symbol;
 *      c. choose which time to use for the chart candle (the feed time when it
 *         is fresh, otherwise the time the phone received the price);
 *      d. build one tick event and give it to the listeners at once;
 *      e. move the current chart candle with the bid price;
 *      f. if some screen reads prices from the store, put a full record into
 *         the waiting list (and keep the highest and lowest bid of the batch).
 *   6. Answer true when something new waits in the list. The socket then
 *      plans a flush (see the flush pipeline file).
 *
 * WORDS YOU WILL SEE
 *   - tick          : one new price update for one symbol.
 *   - bid / ask     : the price to sell / the price to buy. Ask is never
 *                     below bid. The chart line uses the bid.
 *   - payload       : the data inside one socket message.
 *   - frame         : one socket message.
 *   - envelope      : the outer part of a message that wraps the real data.
 *   - control frame : a message about the connection, not about prices.
 *   - snapshot      : a list of the current prices of many symbols, sent once
 *                     right after we subscribe.
 *   - candle        : one bar on the chart with open, high, low, close prices.
 *   - bucket        : the time slot of one candle (for example one minute).
 *   - normalize     : turn many possible input shapes into one clean shape.
 *   - feed clock    : the time the server wrote on a price.
 *   - stale         : old. The server marks a price stale when it is not fresh.
 *   - degraded      : the price is not complete (for example the ask is
 *                     missing), so it is less trusted.
 *   - tradable      : false when the server says you cannot trade at this price.
 *   - sequence      : a number that grows with each price, used to drop
 *                     prices that arrive out of order.
 *   - session       : one broker login (broker, account and epoch number).
 *   - monotonic time: a clock that only moves forward, even when the phone's
 *                     wall clock is changed. Good for measuring delays.
 *   - telemetry     : small counters and events that help us watch app health.
 */
/**
 * Tick processing extracted from `QuotesWebSocketService` to keep the service
 * class under the 500-line ceiling.
 *
 * `processIncomingPayload` does the upstream-shape demux (array vs object vs
 * nested `data`); `processTick` does the heavy work: normalize the wire-shape
 * tick, fan it out to quote listeners and the candle stream, and stage the
 * merged record into `pendingUpdates` for the next flush. Both depend on a small
 * `TickProcessorBridge` interface so they can be unit-tested without the full
 * service.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The live chart candle stream. It takes finished candles from the server and
// can also move the current candle with each new price.
import { liveCandleStream } from '../../../domain/candles/stream/liveCandleStream';

// Helpers that understand candle messages.
import {
  // Reads the symbol and the timeframe from a candle message.
  extractCandlePayloadContext,

  // Gives the list of candles inside a candle message.
  getCandlePayloadItems,

  // True when an object has open, high, low and close prices.
  hasBackendCandleShape,
} from '../../../domain/candles/ws/candlesSocketProtocol';

// True when the app is set to also take candles made by the server in every
// message shape (server mode). It only decides which server candle messages
// are used; the current candle is built from prices in both modes.
import { shouldRouteBackendCandlePayloads } from '../../../domain/candles/ws/liveCandlesEnginePolicy';

// True when a symbol is a crypto coin. Only used in a debug log.
import { isCryptoSymbol } from '../../../domain/symbols';

// A clock that only moves forward. Used to measure price delays.
import { quoteLatencyMonotonicNow } from '../../../market/quoteLatencyMetrics';

// Records a small health event (for example "a price was dropped").
import { recordMarketDataEvent } from '../../../market/marketDataTelemetry';

// Applies per-group visible spread shaping for authenticated sessions.
import { applyAccountSpreadMarkup, getAccountSpreadMarkup } from '../../../market/accountSpreadMarkup';

// Recomputes integer spread in points when per-group spread shaping widens bid/ask.
import { calculateQuoteSpreadPoints } from '../../../utils/quoteSpread';

// Lightweight live-tick SL/TP pinpoint crossing monitor (O(1) when flat).
import { notifyLiveTickForSlTpMonitor } from '../../../market/slTpTriggerReconcileMonitor';

// Turns one raw price message into one clean price record (or a reason why not).
import { normalizeQuoteTickPayload } from '../quoteTickNormalizer';

// Turns a time in seconds, ms, microseconds or nanoseconds into ms.
import { normalizeQuoteTickTimestampToMs } from '../quoteTimestamp';

// The shape of one tick event that listeners receive (type only).
import type { QuoteTickEvent } from '../quoteTickNormalizer';

// The shape of one clean price record from the normalizer (type only).
import type { NormalizedQuoteFeedUpdate } from '../quoteTickNormalizer';

// ----------------------------------------------------------------------------
// SECTION 2: THE BRIDGE
// The few things this file needs from the live price socket. The socket class
// has all of them. Tests give a small fake object with the same members.
// ----------------------------------------------------------------------------

export interface TickProcessorBridge {
  // The waiting list: symbol -> newest price record, written to the store at
  // the next flush. "readonly" means the list itself is not replaced here.
  readonly pendingUpdates: Map<string, any>;

  // Gives one tick to every listener that wants ALL symbols.
  emitTick(tick: QuoteTickEvent): void;

  // Gives one tick to the listeners of ONE symbol (for example a Quotes row).
  emitSymbolTick(symbol: string, tick: QuoteTickEvent): void;

  // True when at least one screen reads prices for `symbol` (or wildcard) from the store.
  // When false we skip building the store record, which saves work and avoids full-map churn.
  shouldStageQuoteUpdate(symbol?: string): boolean;

  // Writes a debug log line. The last number is how many times the same event
  // may be printed, so a busy feed does not flood the log.
  logCandleFeed(event: string, details?: Record<string, unknown>, limit?: number): void;

  // Optional fast-path check so hot tick handlers skip allocating diagnostic
  // detail objects when candle-feed diagnostics are disabled.
  shouldLogCandleDiagnostics?(): boolean;

  // Optional gate: true when a clean price belongs to the current broker
  // session and is newer than the last accepted price of that symbol.
  acceptNormalizedTick?(
    // The raw message part the price came from.
    raw: unknown,

    // The clean price record.
    update: NormalizedQuoteFeedUpdate,

    // When the phone received it, in ms.
    receivedAt: number,
  ): boolean;

  // Optional gate: true when a candle message belongs to the current session.
  acceptCandlePayload?(raw: unknown): boolean;

  // Optional coalescer: stages a candle quote-tick extension into the 33ms
  // flush pipeline instead of invoking the candle engine synchronously per tick.
  // Returns `true` when staged so the socket schedules a flush.
  stageCandleQuoteTick?(
    symbol: string,
    tick: {
      price: number;
      high: number;
      low: number;
      time: number;
      volume?: number;
      allowFlatNewBucket: boolean;
    },
  ): boolean;
}

// ----------------------------------------------------------------------------
// SECTION 3: SMALL HELPERS
// Tiny tools used by the bigger steps below.
// ----------------------------------------------------------------------------

const EXPLICIT_CANDLE_CHANNEL_KEYS = ['channel', 'topic', 'stream'] as const;
const EXPLICIT_CANDLE_TYPE_KEYS = ['type', 'event', 'name'] as const;

const shouldLogCandleFeedDiagnostics = (bridge: TickProcessorBridge): boolean =>
  typeof bridge.shouldLogCandleDiagnostics === 'function'
    ? bridge.shouldLogCandleDiagnostics()
    : (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_CANDLE_FEED === 'true');

// Gives the value back as a plain object when it is one. A list, null, text
// or a number gives null. This lets the code below read fields safely.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

// Some servers put JSON text inside a field. This turns such text into data.
// Anything that is not JSON text is given back unchanged.
const parseJsonStringPayload = (value: unknown): unknown => {
  // Not text at all: nothing to read.
  if (typeof value !== 'string') {
    // Give it back as it is.
    return value;
  }

  // Remove spaces at both ends.
  const trimmed = value.trim();

  // Empty text, or text that does not start like a JSON object or list.
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    // It is normal text, not JSON. Give it back as it is.
    return value;
  }

  // Try to read the JSON text.
  try {
    // Success: give back the data inside it.
    return JSON.parse(trimmed);
  } catch {
    // Broken JSON: give back the original text. We never throw here.
    return value;
  }
};

// Looks at the given field names in order and gives back the first one that
// holds non-empty text (with spaces at the ends removed), or null.
const pickString = (record: Record<string, unknown> | null, keys: readonly string[]): string | null => {
  // No object: nothing to look at.
  if (!record) {
    // No text found.
    return null;
  }

  // Try each field name, one after the other.
  for (const key of keys) {
    // The value of this field.
    const value = record[key];

    // It is text and not only spaces.
    if (typeof value === 'string' && value.trim()) {
      // Use it, without the spaces at the ends.
      return value.trim();
    }
  }

  // None of the fields held usable text.
  return null;
};

// True when a message holds a candle (or bar) somewhere: at the top, or one
// level down inside its data, payload or result field.
const hasNestedCandleEnvelope = (record: Record<string, unknown>): boolean => {
  // The three common inner fields, each read as an object (or null).
  const data = asRecord(record.data);
  const payload = asRecord(record.payload);
  const result = asRecord(record.result);

  // True if any of these places has a candle or a bar field.
  return Boolean(
    // At the top of the message.
    record.candle ||
    record.bar ||
    // Inside the data field.
    data?.candle ||
    data?.bar ||
    // Inside the payload field.
    payload?.candle ||
    payload?.bar ||
    // Inside the result field.
    result?.candle ||
    result?.bar,
  );
};

// ----------------------------------------------------------------------------
// SECTION 4: WHAT KIND OF MESSAGE IS THIS?
// Each message has a type word. These checks sort messages into control
// messages, candle messages, snapshot messages and the rest (prices).
// ----------------------------------------------------------------------------

// The type words of messages that are about the connection, not about
// prices: answers to subscribe and unsubscribe (for prices and for candles),
// an error, and a pong (the answer to a ping).
/**
 * `/ws/feed` control frames. They carry `symbols` lists or error text but no
 * price, so they must never reach the quote normalizer (which would record
 * them as dropped quotes).
 */
const FEED_CONTROL_FRAME_TYPES = new Set([
  // Answers to our price subscribe and unsubscribe requests.
  'subscribed',
  'unsubscribed',

  // Answers to our candle subscribe and unsubscribe requests.
  'subscribed_candles',
  'unsubscribed_candles',

  // An error message from the server, and the answer to a ping.
  'error',
  'pong',
]);

// Gives the type word of a message, cleaned (no outer spaces, small letters).
// Gives empty text when the message has no type word.
const getFrameType = (payload: unknown): string => {
  // Read the message as an object (or null).
  const record = asRecord(payload);

  // The type field is text: clean it. Otherwise: empty text.
  return typeof record?.type === 'string' ? record.type.trim().toLowerCase() : '';
};

// True when the message is a control message (its type word is in the set
// above). Such a message carries no price.
export const isFeedControlFrame = (payload: unknown): boolean =>
  FEED_CONTROL_FRAME_TYPES.has(getFrameType(payload));

// True when the message is a live candle from the feed: its type word is
// candle AND it has open, high, low and close prices.
/** `{"type":"candle","symbol","tf","open","high","low","close","time",...}` */
export const isFeedCandleFrame = (payload: unknown): boolean =>
  getFrameType(payload) === 'candle' && hasBackendCandleShape(payload);

// True when the message is a snapshot: its type word is snapshot AND it has a
// list of symbols (each one with its current price).
const isFeedSnapshotFrame = (record: Record<string, unknown>): boolean =>
  getFrameType(record) === 'snapshot' && Array.isArray(record.symbols);

// True when the message clearly says "I am a candle". Three ways count:
//   1. its channel name has a part that is the word candle or candles;
//   2. it holds a candle or bar field (at the top or one level down);
//   3. its type word is a candle word AND it has open, high, low and close.
const isExplicitCandlePayload = (payload: unknown): boolean => {
  // Read the message as an object (or null).
  const record = asRecord(payload);

  // Not an object: it cannot be a candle message.
  if (!record) {
    // Not a candle.
    return false;
  }

  // Fast-path plain live quote ticks without running pickString/regex scans.
  if (
    record.type === 'tick' &&
    record.candle === undefined &&
    record.bar === undefined &&
    record.channel === undefined &&
    record.topic === undefined &&
    record.stream === undefined &&
    record.data === undefined &&
    record.payload === undefined &&
    record.result === undefined
  ) {
    return false;
  }

  // The channel name, from the first of three possible field names.
  const channel = pickString(record, EXPLICIT_CANDLE_CHANNEL_KEYS);

  // Way 1: the channel name has the word candle or candles as one part,
  // between dots, colons or slashes (any letter case).
  if (channel && /(?:^|[.:/])candles?(?:[.:/]|$)/i.test(channel)) {
    // It is a candle message.
    return true;
  }

  // Way 2: a candle or bar field is inside the message.
  if (hasNestedCandleEnvelope(record)) {
    // It is a candle message.
    return true;
  }

  // The type word, from the first of three possible field names.
  const type = pickString(record, EXPLICIT_CANDLE_TYPE_KEYS);

  // Way 3: the type word is one of the known candle words (whole word, any
  // letter case) AND the message has open, high, low and close prices.
  return Boolean(
    // A type word exists.
    type &&
    // It is one of the candle words.
    /^(?:update|candle|bar|ohlc|candle\.update|candles\.update)$/i.test(type) &&
    // The message has the candle prices.
    hasBackendCandleShape(record),
  );
};

// ----------------------------------------------------------------------------
// SECTION 5: COPY OUTER FIELDS INTO THE INNER ITEMS
// A message often wraps a list of items. Some facts (time, sequence number,
// broker, session) are written only once, on the outer part. These helpers
// copy those facts into each item, so every item can be checked on its own.
// The item's own value always wins over the outer value.
// ----------------------------------------------------------------------------

// Builds one complete candle item for the chart from:
//   - the outer message (only its time fields, when present),
//   - the item itself,
//   - the symbol and the timeframe found for this item (when known).
const mergeCandleEnvelopeContext = (
  // The whole outer message.
  payload: unknown,

  // One candle item from inside it.
  item: unknown,

  // The symbol for this candle, or null when unknown.
  symbol: string | null,

  // The timeframe for this candle, or null when unknown.
  tf: string | null,
): unknown => {
  // Read the item as an object (or null).
  const itemRecord = asRecord(item);

  // The item is not an object: nothing to merge into.
  if (!itemRecord) {
    // Give it back unchanged.
    return item;
  }

  // Read the outer message as an object (or null).
  const payloadRecord = asRecord(payload);

  // Build one merged object using direct writes instead of 7 conditional spreads.
  const merged: Record<string, unknown> = {};
  if (payloadRecord?.time !== undefined) merged.time = payloadRecord.time;
  if (payloadRecord?.timestamp === undefined) {
    // Outer envelope has no timestamp to inherit.
  } else {
    merged.timestamp = payloadRecord.timestamp;
  }
  if (payloadRecord?.t !== undefined) merged.t = payloadRecord.t;
  if (payloadRecord?.serverTime !== undefined) merged.serverTime = payloadRecord.serverTime;
  if (payloadRecord?.server_time !== undefined) merged.server_time = payloadRecord.server_time;
  for (const key in itemRecord) {
    if (Object.prototype.hasOwnProperty.call(itemRecord, key)) {
      merged[key] = itemRecord[key];
    }
  }
  if (symbol) merged.symbol = symbol;
  if (tf) merged.timeframe = tf;
  return merged;
};

// The outer fields that are worth copying into each price inside a message.
// Different servers use different names for the same fact, so several
// spellings of each fact are listed.
const QUOTE_ENVELOPE_CONTEXT_KEYS = [
  // Where the message came from, and what kind of message it is.
  'channel',
  'topic',
  'stream',
  'event',
  'type',

  // The time of the message (seconds, ms, or other spellings).
  'time',
  'time_ms',
  'timeMs',
  'timestamp',
  'timestamp_ms',
  'timestampMs',
  't',

  // The server clock time.
  'server_time',
  'server_time_ms',
  'serverTime',
  'serverTimeMs',

  // The time of the price itself (including SuperAdmin bridge wire keys).
  'provider_timestamp',
  'providerTimestamp',
  'lp_timestamp',
  'lpTimestamp',
  'receive_timestamp',
  'receiveTimestamp',
  'source_timestamp',
  'sourceTimestamp',
  'tick_time',
  'tick_time_ms',
  'tickTime',
  'tickTimeMs',

  // The sequence number, used to drop prices that come out of order.
  'sequence',
  'seq',
  'source_seq',
  'sourceSeq',
  'sequence_id',
  'sequenceId',
  'source_sequence',
  'sourceSequence',

  // Monotonic backend source revision, authority, and mismatch metadata from
  // envelope frames (e.g. `{"type":"snapshot","source_revision":N,"authority":"rtx5_hub"}`).
  'source_revision',
  'sourceRevision',
  'source_mismatch',
  'sourceMismatch',
  'authority',
  'expected_source',
  'stale_reason',
  'staleReason',
  'state_reason',
  'stateReason',

  // The id of one price.
  'tick_id',
  'tickId',
  'source_tick_id',
  'sourceTickId',

  // Who the price is for: the broker, the account and the login session.
  // The socket uses them to drop prices from another session.
  'broker_id',
  'brokerId',
  'account_login',
  'accountLogin',
  'session_epoch',
  'sessionEpoch',

  // End of the list. The words after the bracket make the list fixed (no one
  // may change it) and keep the exact text of each name as its type.
] as const;

const EMPTY_ENVELOPE_CONTEXT_KEYS: readonly string[] = [];
let cachedEnvelopeRef: Record<string, unknown> | null = null;
let cachedEnvelopePresentKeys: readonly string[] = EMPTY_ENVELOPE_CONTEXT_KEYS;

// Scans `QUOTE_ENVELOPE_CONTEXT_KEYS` once per outer envelope frame instead of
// once per candidate tick inside batched/snapshot frames.
const getPresentEnvelopeContextKeys = (envelope: Record<string, unknown>): readonly string[] => {
  if (envelope === cachedEnvelopeRef) {
    return cachedEnvelopePresentKeys;
  }
  let present: string[] | null = null;
  for (let i = 0; i < QUOTE_ENVELOPE_CONTEXT_KEYS.length; i += 1) {
    const key = QUOTE_ENVELOPE_CONTEXT_KEYS[i];
    if (envelope[key] !== undefined) {
      if (!present) present = [];
      present.push(key);
    }
  }
  cachedEnvelopeRef = envelope;
  cachedEnvelopePresentKeys = present ?? EMPTY_ENVELOPE_CONTEXT_KEYS;
  return cachedEnvelopePresentKeys;
};

const clearEnvelopeContextCache = (): void => {
  cachedEnvelopeRef = null;
  cachedEnvelopePresentKeys = EMPTY_ENVELOPE_CONTEXT_KEYS;
};

// Builds one price item that also carries the useful outer fields listed
// above. A field the item already has is never replaced.
const mergeQuoteEnvelopeContext = (
  // The outer message as an object, or null when there is none.
  envelope: Record<string, unknown> | null,

  // One possible price from inside the message.
  candidate: unknown,
): unknown => {
  // Read the item (first as JSON text if needed) as an object (or null).
  const candidateRecord = asRecord(parseJsonStringPayload(candidate));

  // The item is not an object, or there is no outer message.
  if (!candidateRecord || !envelope) {
    // Nothing to merge: give back the item object, or the item as it came.
    return candidateRecord ?? candidate;
  }

  const presentKeys = getPresentEnvelopeContextKeys(envelope);
  if (presentKeys.length === 0) {
    return candidateRecord;
  }

  // The outer fields we will copy in (allocated lazily only when needed).
  let context: Record<string, unknown> | null = null;

  // Look only at context keys actually present on this outer envelope.
  for (let i = 0; i < presentKeys.length; i += 1) {
    const key = presentKeys[i];
    if (candidateRecord[key] === undefined) {
      if (!context) context = {};
      context[key] = envelope[key];
    }
  }

  // Something was copied: build a new object, outer fields first and the
  // item's own fields after them. Nothing copied: use the item as it is.
  return context !== null
    ? { ...context, ...candidateRecord }
    : candidateRecord;
};

// ----------------------------------------------------------------------------
// SECTION 6: SEND SERVER CANDLES TO THE CHART
// Input: the bridge and one message (or a list of messages).
// Output: true when at least one candle was handed to the chart candle stream.
// ----------------------------------------------------------------------------

const routeBackendCandleUpdates = (bridge: TickProcessorBridge, payload: unknown): boolean => {
  // A list of messages: handle each one.
  if (Array.isArray(payload)) {
    // Becomes true when any item handed over a candle.
    let routedAny = false;

    // Look at each item of the list.
    for (const item of payload) {
      // Handle this item first, then join its answer with the earlier ones.
      // The call comes first on purpose, so no item is ever skipped.
      routedAny = routeBackendCandleUpdates(bridge, item) || routedAny;
    }

    // True when at least one item handed over a candle.
    return routedAny;
  }

  // The message does not clearly say "I am a candle".
  if (!isExplicitCandlePayload(payload)) {
    // Not a candle message: nothing to do here.
    return false;
  }

  // The socket says this candle belongs to another broker session (an old
  // login, or another account). The question mark skips the check when the
  // bridge has no such gate.
  if (bridge.acceptCandlePayload?.(payload) === false) {
    // Count the dropped candle in the health events.
    recordMarketDataEvent('payload_dropped', {
      // Which socket it came from.
      transport: 'quotes_ws',

      // What kind of data was dropped.
      payloadType: 'candle',

      // Why it was dropped: it is for another session.
      reason: 'identity_mismatch',
    });

    // Write a debug line (at most 20 times).
    bridge.logCandleFeed('feed_candle_update_dropped_identity_mismatch', undefined, 20);

    // Do not show a candle of another session.
    return false;
  }

  // `/ws/feed` `{"type":"candle"}` frames answer our own `subscribe_candles`
  // request and are the contract's live-candle source (they fill the gap left
  // by lagging REST history). Other candle shapes stay behind the opt-in flag.
  if (!isFeedCandleFrame(payload) && !shouldRouteBackendCandlePayloads()) {
    // Write a debug line that says why this candle is ignored (at most 20 times).
    if (shouldLogCandleFeedDiagnostics(bridge)) {
      bridge.logCandleFeed('feed_candle_update_ignored_unverified', {
        // Server candles are switched off in the app settings.
        reason: 'server_candle_source_disabled',
      }, 20);
    }

    // Ignore the candle.
    return false;
  }

  // The list of candles inside the message.
  const items = getCandlePayloadItems(payload);

  // The message holds no candle.
  if (items.length === 0) {
    // Nothing to hand over.
    return false;
  }

  // The symbol and timeframe written on the outer message (each may be null).
  const outerContext = extractCandlePayloadContext(payload);

  // Becomes true when at least one candle is handed over.
  let routed = false;

  // Look at each candle item.
  for (const item of items) {
    // The item does not have open, high, low and close prices.
    if (!hasBackendCandleShape(item)) {
      // Skip it and go to the next item.
      continue;
    }

    // The symbol and timeframe written on this item (each may be null).
    const itemContext = extractCandlePayloadContext(item);

    // Use the item's symbol; if it has none, use the outer symbol.
    const symbol = itemContext.symbol ?? outerContext.symbol;

    // Use the item's timeframe; if it has none, use the outer timeframe.
    const tf = itemContext.tf ?? outerContext.tf;

    // Build one complete candle with the outer time, the symbol and the timeframe.
    const routedItem = mergeCandleEnvelopeContext(payload, item, symbol, tf);

    // Hand the candle to the live chart candle stream (an unknown symbol or
    // timeframe is passed as "not given", and the stream tries to work it out).
    liveCandleStream.ingestLiveCandle(routedItem, symbol ?? undefined, tf ?? undefined);

    // Write a debug line (at most 20 times).
    if (shouldLogCandleFeedDiagnostics(bridge)) {
      bridge.logCandleFeed('feed_candle_update_routed', {
        // Which symbol and timeframe.
        symbol,
        tf,
      }, 20);
    }

    // Remember that a candle was handed over.
    routed = true;
  }

  // True when at least one candle reached the chart.
  return routed;
};

// ----------------------------------------------------------------------------
// SECTION 7: HANDLE ONE PRICE (the tick step)
// Input: the bridge and one possible price from a message.
// Output: true when a record was put into the waiting list for the store.
// Steps: clean -> check -> choose the candle time -> tell listeners ->
//        move the chart candle -> put a record into the waiting list.
// ----------------------------------------------------------------------------

export const processTick = (
  bridge: TickProcessorBridge,
  raw: any,
  options?: { fromFeedSnapshot?: boolean },
): boolean => {
  const fromFeedSnapshot = options?.fromFeedSnapshot === true;
  // STEP A: note the arrival time and clean the price.
  // The wall clock time (in ms) when the phone received this price.
  const receivedAt = Date.now();

  // The same moment on the clock that only moves forward. It is used to
  // measure delays, because the wall clock can jump.
  const receiptMonotonicAt = quoteLatencyMonotonicNow();

  // Clean the raw price. The arrival time is given as the time to use when
  // the price has no time of its own.
  const normalized = normalizeQuoteTickPayload(raw, receivedAt);

  // The cleaner says "this symbol has no price yet".
  if (!normalized.ok && normalized.reason === 'no_quote') {
    // Snapshot entry for a symbol the hub has no price for. Not an error.
    return false;
  }

  // Any other cleaning failure (no symbol, no bid or ask, ask below bid, ...).
  if (!normalized.ok) {
    // Count the dropped price in the health events.
    recordMarketDataEvent('payload_dropped', {
      // Which socket it came from.
      transport: 'quotes_ws',

      // What kind of data was dropped.
      payloadType: 'quote',

      // Why the cleaner refused it.
      reason: normalized.reason,
    });

    // Write a debug line with the reason and the field names that came in.
    bridge.logCandleFeed('tick_dropped_before_store', {
      // Why it was refused.
      reason: normalized.reason,

      // The field names of the raw message (no values), to help find the cause.
      rawKeys: normalized.rawKeys,
    });

    // Drop this price.
    return false;
  }

  // Tag snapshot-originated updates before handing them to the socket gate so
  // non-executable handshake snapshots (e.g. `source_mismatch`) never downgrade
  // already-live symbols or poison monotonic stream cursors.
  if (fromFeedSnapshot) {
    normalized.update.fromFeedSnapshot = true;
  }

  // STEP B: ask the socket if this price may be used. It refuses a price from
  // another broker session, or one that is older than the last accepted price
  // of this symbol. The socket logs the reason itself.
  if (bridge.acceptNormalizedTick?.(raw, normalized.update, receivedAt) === false) {
    // Drop this price.
    return false;
  }

  // STEP C: choose the times.
  // The clean price record.
  const normalizedUpdate = normalized.update;

  // The time of the price as the cleaner found it (may be null).
  const normalizedTimestamp = normalizedUpdate.timestamp;

  // The same time, turned into ms (null when there is none).
  const normalizedTimestampMs = normalizeQuoteTickTimestampToMs(normalizedTimestamp);

  // The feed's own time in ms, but only when the time really came from the
  // feed. When the cleaner used our arrival time instead, this stays undefined.
  const sourceTimestampMs = normalizedUpdate.timestampSource === 'feed'
    ? normalizedTimestampMs ?? undefined
    : undefined;

  // The time given to the listeners: the price's time, or the arrival time.
  const liveListenerTimestamp = normalizedTimestamp ?? receivedAt;

  // Quote-driven candles must keep forming on the current bucket. MyProp (and
  // similar hubs) can attach a lagging feed clock while still streaming prices
  // (age_ms / stale=true). Using that lagging clock puts the tick behind
  // historyCutoff and freezes the active candle while only the price line moves.
  // So: a feed time more than 5 seconds old is not trusted for the candle.
  const CANDLE_FEED_TIME_MAX_AGE_MS = 5_000;

  // How old the price is, in ms. The first known answer is used:
  const feedAgeMs = Number.isFinite(normalizedUpdate.ageMs)

    // 1. the age in ms that the server wrote on the price;
    ? Number(normalizedUpdate.ageMs)
    : Number.isFinite(normalizedUpdate.ageSec)

      // 2. the age in seconds that the server wrote, turned into ms;
      ? Number(normalizedUpdate.ageSec) * 1000
      : sourceTimestampMs !== undefined

        // 3. arrival time minus feed time (never below zero);
        ? Math.max(0, receivedAt - sourceTimestampMs)

        // 4. unknown.
        : null;

  // True when the feed time is too old to use for the candle: the server
  // marked the price stale, or its age is more than 5 seconds.
  const feedTimeTooOld =
    normalizedUpdate.stale === true ||
    (feedAgeMs !== null && feedAgeMs > CANDLE_FEED_TIME_MAX_AGE_MS);

  // The time used to place this price in a chart candle: the feed time when
  // it came from the feed, exists, and is fresh; otherwise the arrival time.
  const candleExtensionTimestamp =
    normalizedUpdate.timestampSource === 'feed' &&
    normalizedTimestamp !== null &&
    !feedTimeTooOld
      ? normalizedTimestamp
      : receivedAt;

  // The gap between the phone's arrival time and the feed time, in ms (null
  // when there is no feed time). It can be below zero when the clocks differ.
  const feedClockOffsetMs = sourceTimestampMs === undefined
    ? null
    : receivedAt - sourceTimestampMs;

  // True when the feed time can be trusted: it came from the feed, it exists,
  // and it is within 5 seconds of the phone clock (either way).
  const hasFreshFeedClock =
    normalizedUpdate.timestampSource === 'feed' &&
    normalizedTimestamp !== null &&
    feedClockOffsetMs !== null &&
    Math.abs(feedClockOffsetMs) <= CANDLE_FEED_TIME_MAX_AGE_MS;

  // True when the time is our own arrival time. That time is fresh by nature.
  const hasFreshReceiptClock = normalizedUpdate.timestampSource === 'received_at';

  // May this price start a new, flat candle (open = high = low = close) when
  // it falls into a new time bucket with the same price as before? Only when
  // we trust both the time and the price health. If not, the chart waits for
  // a real price move before it starts the next candle.
  const allowFlatNewCandleBucket =
    // The feed time is not too old,
    !feedTimeTooOld &&
    // the price is complete,
    normalizedUpdate.degraded !== true &&
    // trading is not switched off for it,
    normalizedUpdate.tradable !== false &&
    // the backend did not flag a source mismatch,
    normalizedUpdate.sourceMismatch !== true &&
    // and its time is fresh (feed clock or our own arrival time).
    (hasFreshFeedClock || hasFreshReceiptClock);

  // The candle time is NOT the feed time (none, or too old): write a debug
  // line so this fallback can be seen while testing (at most 20 times).
  if ((normalizedUpdate.timestampSource !== 'feed' || feedTimeTooOld) && shouldLogCandleFeedDiagnostics(bridge)) {
    bridge.logCandleFeed('tick_candle_time_receipt_fallback', {
      // Which symbol, and where its time came from.
      symbol: normalizedUpdate.symbol,
      timestampSource: normalizedUpdate.timestampSource,

      // How old the feed said the price was.
      feedAgeMs,

      // Whether the server marked the price stale.
      stale: normalizedUpdate.stale === true,

      // Whether it is a crypto coin. This helps to see if the fallback
      // happens more often for one kind of symbol.
      cryptoSymbol: isCryptoSymbol(normalizedUpdate.symbol),

      // The field names of the raw message.
      rawKeys: raw && typeof raw === 'object' ? Object.keys(raw) : normalizedUpdate.rawKeys,
    }, 20);
  }

  // STEP D: build the tick event that listeners receive, and hand it out.
  // Most fields are copied from the clean price record as they are.
  const tickEvent: QuoteTickEvent = {
    // The app's symbol name, and the symbol name as the server wrote it.
    symbol: normalizedUpdate.symbol,
    rawSymbol: normalizedUpdate.rawSymbol,

    // The sell price, the buy price, and the last traded price (if sent).
    bid: normalizedUpdate.bid,
    ask: normalizedUpdate.ask,
    last: normalizedUpdate.last,

    // The day's high, low and open, the daily open, and yesterday's close.
    high: normalizedUpdate.high,
    low: normalizedUpdate.low,
    open: normalizedUpdate.open,
    dailyOpen: normalizedUpdate.dailyOpen,
    previousClose: normalizedUpdate.previousClose,

    // The change of the day in percent, as the server sent it.
    changePct: normalizedUpdate.changePct,

    // The spread and the volume, as the server sent them.
    spread: normalizedUpdate.spread,
    volume: normalizedUpdate.volume,

    // Facts about the symbol: digits to show, point size, smallest price step.
    digits: normalizedUpdate.digits,
    point: normalizedUpdate.point,
    tickSize: normalizedUpdate.tickSize,

    // Order and origin: sequence number, price id, data source, the service
    // that vouches for the price, and the market state word.
    sequence: normalizedUpdate.sequence,
    tickId: normalizedUpdate.tickId,
    source: normalizedUpdate.source,
    authority: normalizedUpdate.authority,
    marketState: normalizedUpdate.marketState,

    // This price came over the live socket (not from a one-time web request).
    transport: 'websocket',

    // Health of the price: stale, tradable, its age,
    // and if it is incomplete (and why).
    stale: normalizedUpdate.stale,
    tradable: normalizedUpdate.tradable,
    ageMs: normalizedUpdate.ageMs,
    ageSec: normalizedUpdate.ageSec,
    degraded: normalizedUpdate.degraded,
    degradationReason: normalizedUpdate.degradationReason,

    // Times: the feed's own time (only when it came from the feed), the
    // forward-only arrival time, the wall clock arrival time, and the time
    // listeners should show.
    feedTickAt: sourceTimestampMs,
    receiptMonotonicAt,
    receivedAt,
    timestamp: liveListenerTimestamp,
  };
  if (fromFeedSnapshot) tickEvent.fromFeedSnapshot = true;
  if (normalizedUpdate.sourceRevision !== undefined) tickEvent.sourceRevision = normalizedUpdate.sourceRevision;
  if (normalizedUpdate.sourceMismatch !== undefined) tickEvent.sourceMismatch = normalizedUpdate.sourceMismatch;
  if (normalizedUpdate.staleReason !== undefined) tickEvent.staleReason = normalizedUpdate.staleReason;
  if (normalizedUpdate.bidHigh !== undefined) tickEvent.bidHigh = normalizedUpdate.bidHigh;
  if (normalizedUpdate.bidLow !== undefined) tickEvent.bidLow = normalizedUpdate.bidLow;
  if (normalizedUpdate.askHigh !== undefined) tickEvent.askHigh = normalizedUpdate.askHigh;
  if (normalizedUpdate.askLow !== undefined) tickEvent.askLow = normalizedUpdate.askLow;
  if (normalizedUpdate.high24h !== undefined) tickEvent.high24h = normalizedUpdate.high24h;
  if (normalizedUpdate.low24h !== undefined) tickEvent.low24h = normalizedUpdate.low24h;
  if (normalizedUpdate.dailyChange !== undefined) tickEvent.dailyChange = normalizedUpdate.dailyChange;
  if (normalizedUpdate.tickVolume !== undefined) tickEvent.tickVolume = normalizedUpdate.tickVolume;
  if (normalizedUpdate.realVolume !== undefined) tickEvent.realVolume = normalizedUpdate.realVolume;
  if (normalizedUpdate.bidVolume !== undefined) tickEvent.bidVolume = normalizedUpdate.bidVolume;
  if (normalizedUpdate.askVolume !== undefined) tickEvent.askVolume = normalizedUpdate.askVolume;

  // Apply authenticated per-group visible spread shaping (Layer 1 symbol base +
  // Layer 2 account group markup/diff). Raw feed bid/ask are preserved on
  // `rawBid`/`rawAsk` for idempotent re-shaping; Guest Mode passes through untouched.
  const quoteSymbolForMarkup = normalizedUpdate.rawSymbol || normalizedUpdate.symbol;
  const shapedTickEvent = applyAccountSpreadMarkup(quoteSymbolForMarkup, tickEvent);
  if (shapedTickEvent !== tickEvent) {
    const spreadDigits = shapedTickEvent.digits ?? getAccountSpreadMarkup(quoteSymbolForMarkup)?.digits;
    const shapedSpread = calculateQuoteSpreadPoints(shapedTickEvent.bid, shapedTickEvent.ask, spreadDigits);
    if (shapedSpread !== undefined) {
      shapedTickEvent.spread = shapedSpread;
    }
  }

  // Give the tick to every listener that wants all symbols.
  bridge.emitTick(shapedTickEvent);

  // Fan out to per-symbol listeners synchronously. This is the path the
  // Quotes screen relies on for live bid/ask updates — it doesn't need to
  // wait for the rAF/setTimeout-driven Zustand flush.
  // The server's spelling of the symbol is used when there is one; the
  // socket also finds the listeners of the other spellings by itself.
  bridge.emitSymbolTick(quoteSymbolForMarkup, shapedTickEvent);

  // Pinpoint SL/TP crossing check across all symbols & all 9 timeframes:
  // when live Bid (BUY) or Ask (SELL) hits or crosses an open position's SL/TP,
  // immediately trigger an authoritative REST reconciliation instead of waiting
  // up to 30s if a position_closed WS frame was delayed or dropped.
  if (normalizedUpdate.stale !== true) {
    notifyLiveTickForSlTpMonitor(shapedTickEvent);
  }

  // STEP E: move the current chart candle with this price.
  // Quote-driven active candle: RTX5 renders one Bid price line on raw feed Bid
  // (matching broker-backend historical OHLC bars and Desktop terminal behavior),
  // so candles intentionally stay on un-widened `normalizedUpdate.bid` while
  // quotes/DOM display per-group widened Bid/Ask.
  // The bid as a real number, or null when it is not one.
  const bidPrice = Number.isFinite(normalizedUpdate.bid) ? normalizedUpdate.bid : null;

  // The price used for the candle: always the bid (see the note above).
  const tickPriceForCandle = bidPrice;

  // The phone builds the candle from live prices in EVERY candle mode, also
  // when server candles are switched on. Server candles are joined in by the
  // candle stream when they come (SECTION 6); they never replace this step.
  // Why: the candle stream keeps each candle it builds. When this step was
  // skipped in server candle mode and the server sent no candle, nothing
  // stored a candle when its time slot ended, so every finished candle
  // vanished from the chart at the minute change.
  // Move the candle whenever there is a valid price and a time.
  let candleStaged = false;
  if (
    // A real bid price,
    tickPriceForCandle !== null &&
    // and a time to place it in a candle.
    candleExtensionTimestamp !== null
  ) {
    if (typeof bridge.stageCandleQuoteTick === 'function') {
      candleStaged = bridge.stageCandleQuoteTick(normalizedUpdate.symbol, {
        price: tickPriceForCandle,
        high: tickPriceForCandle,
        low: tickPriceForCandle,
        time: candleExtensionTimestamp,
        volume: normalizedUpdate.volume,
        allowFlatNewBucket: allowFlatNewCandleBucket,
      });
    } else {
      // Guard the call; see the note in the catch part below.
      try {
        // Update the forming candle of this symbol in every chart series that
        // is open right now (one series for each timeframe in use).
        liveCandleStream.extendActiveCandlesFromQuoteTick(normalizedUpdate.symbol, {
          // The new close price of the candle.
          price: tickPriceForCandle,

          // The new high and low to compare with: the same bid price.
          high: tickPriceForCandle,
          low: tickPriceForCandle,

          // The time that decides which candle the price belongs to.
          time: candleExtensionTimestamp,

          // The volume, when the server sent one.
          volume: normalizedUpdate.volume,

          // May a flat new candle start? (see STEP C above)
          allowFlatNewBucket: allowFlatNewCandleBucket,
        });
      } catch (_error) {
        // Defensive: under hot-module-reload the singleton may pre-date this
        // method on its prototype. Skip silently — the chart still receives
        // backend candle snapshots via the dedicated candle WS.
      }
    }
  }

  // Write a debug line about the price that listeners received (at most 8 times).
  if (shouldLogCandleFeedDiagnostics(bridge)) {
    bridge.logCandleFeed('tick_emitted_to_quote_listeners', {
      // Which symbol, and its prices.
      symbol: normalizedUpdate.symbol,
      bid: normalizedUpdate.bid,
      ask: normalizedUpdate.ask,

      // The times: shown time, feed time, arrival time.
      timestamp: liveListenerTimestamp,
      feedTickAt: sourceTimestampMs,
      receivedAt,

      // The field names of the raw message.
      rawKeys: raw && typeof raw === 'object' ? Object.keys(raw) : normalizedUpdate.rawKeys,

      // Whether the price is incomplete, and why.
      degraded: normalizedUpdate.degraded,
      degradationReason: normalizedUpdate.degradationReason,
    }, 8);
  }

  // STEP F: put a full record into the waiting list for the price store.
  // No screen reads prices for this symbol from the store right now (only row
  // listeners or other symbols). Skip staging to eliminate unneeded Zustand churn.
  if (!bridge.shouldStageQuoteUpdate(normalizedUpdate.symbol)) {
    // Return true only when a candle tick was staged for the flush pipeline.
    return candleStaged;
  }

  // The record for the store: construct directly from normalized fields without
  // cloning the raw wire envelope (`{ ...raw }`) on every staged tick.
  // Row-only subscribers receive their tick before any unused store payload is built.
  let data: any = {
    symbol: normalizedUpdate.symbol,
    rawSymbol: normalizedUpdate.rawSymbol,
    bid: shapedTickEvent.bid,
    ask: shapedTickEvent.ask,
    changePct: normalizedUpdate.changePct,
    volume: normalizedUpdate.volume,
    transport: 'websocket',
    feedTickAt: sourceTimestampMs,
    lastReceivedAt: receivedAt,
  };
  if (shapedTickEvent.rawBid !== undefined) data.rawBid = shapedTickEvent.rawBid;
  if (shapedTickEvent.rawAsk !== undefined) data.rawAsk = shapedTickEvent.rawAsk;
  if (shapedTickEvent.spreadMarkup !== undefined) data.spreadMarkup = shapedTickEvent.spreadMarkup;

  if (normalizedUpdate.last !== undefined) data.last = normalizedUpdate.last;
  if (normalizedUpdate.high !== undefined) data.high = normalizedUpdate.high;
  if (normalizedUpdate.low !== undefined) data.low = normalizedUpdate.low;
  if (normalizedUpdate.askHigh !== undefined) data.askHigh = normalizedUpdate.askHigh;
  if (normalizedUpdate.askLow !== undefined) data.askLow = normalizedUpdate.askLow;
  if (normalizedUpdate.high24h !== undefined) data.high24h = normalizedUpdate.high24h;
  if (normalizedUpdate.low24h !== undefined) data.low24h = normalizedUpdate.low24h;
  if (normalizedUpdate.open !== undefined) data.open = normalizedUpdate.open;
  if (normalizedUpdate.dailyOpen !== undefined) data.dailyOpen = normalizedUpdate.dailyOpen;
  if (normalizedUpdate.previousClose !== undefined) data.previousClose = normalizedUpdate.previousClose;
  if (normalizedUpdate.dailyChange !== undefined) data.dailyChange = normalizedUpdate.dailyChange;
  if (shapedTickEvent.spread !== undefined) data.spread = shapedTickEvent.spread;
  if (normalizedUpdate.tickVolume !== undefined) data.tickVolume = normalizedUpdate.tickVolume;
  if (normalizedUpdate.realVolume !== undefined) data.realVolume = normalizedUpdate.realVolume;
  if (normalizedUpdate.bidVolume !== undefined) data.bidVolume = normalizedUpdate.bidVolume;
  if (normalizedUpdate.askVolume !== undefined) data.askVolume = normalizedUpdate.askVolume;
  if (normalizedUpdate.volume !== undefined) data.volumeSource = 'backend';
  if (normalizedUpdate.digits !== undefined) data.digits = normalizedUpdate.digits;
  if (normalizedUpdate.point !== undefined) data.point = normalizedUpdate.point;
  if (normalizedUpdate.tickSize !== undefined) data.tickSize = normalizedUpdate.tickSize;
  if (normalizedUpdate.sequence !== undefined) data.sequence = normalizedUpdate.sequence;
  if (normalizedUpdate.tickId !== undefined) data.tickId = normalizedUpdate.tickId;
  if (normalizedUpdate.source !== undefined) data.source = normalizedUpdate.source;
  if (normalizedUpdate.authority !== undefined) data.authority = normalizedUpdate.authority;
  if (normalizedUpdate.marketState !== undefined) data.marketState = normalizedUpdate.marketState;
  if (normalizedUpdate.stale !== undefined) data.stale = normalizedUpdate.stale;
  if (normalizedUpdate.tradable !== undefined) data.tradable = normalizedUpdate.tradable;
  if (normalizedUpdate.sourceRevision !== undefined) data.sourceRevision = normalizedUpdate.sourceRevision;
  if (normalizedUpdate.sourceMismatch !== undefined) data.sourceMismatch = normalizedUpdate.sourceMismatch;
  if (normalizedUpdate.staleReason !== undefined) data.staleReason = normalizedUpdate.staleReason;
  if (normalizedUpdate.ageMs !== undefined) data.ageMs = normalizedUpdate.ageMs;
  if (normalizedUpdate.ageSec !== undefined) data.ageSec = normalizedUpdate.ageSec;
  if (normalizedUpdate.degraded !== undefined) data.degraded = normalizedUpdate.degraded;
  if (normalizedUpdate.degradationReason !== undefined) {
    data.degradationReason = normalizedUpdate.degradationReason;
  }
  if (normalizedTimestamp !== null) {
    data.time = normalizedTimestamp;
    data.timestamp = normalizedTimestamp;
    data.t = normalizedTimestamp;
  }

  // Preserve intra-flush quote extremes and defined metadata fields from an
  // earlier coalesced tick in the same flush window so sparse ticks never wipe
  // session OHLC/volume/specs before `flushUpdates` commits.
  const existing = bridge.pendingUpdates.get(normalizedUpdate.symbol);
  if (existing) {
    const prevFlushHigh =
      typeof existing.flushBidHigh === 'number'
        ? existing.flushBidHigh
        : typeof existing.bidHigh === 'number'
          ? existing.bidHigh
          : existing.bid;
    const prevFlushLow =
      typeof existing.flushBidLow === 'number'
        ? existing.flushBidLow
        : typeof existing.bidLow === 'number'
          ? existing.bidLow
          : existing.bid;
    data.flushBidHigh = Math.max(prevFlushHigh, data.bid);
    data.flushBidLow = Math.min(prevFlushLow, data.bid);

    if (normalizedUpdate.bidHigh !== undefined) {
      data.bidHigh = normalizedUpdate.bidHigh;
    } else if (typeof existing.bidHigh === 'number') {
      data.bidHigh = Math.max(existing.bidHigh, data.bid);
    } else {
      data.bidHigh = data.flushBidHigh;
    }

    if (normalizedUpdate.bidLow !== undefined) {
      data.bidLow = normalizedUpdate.bidLow;
    } else if (typeof existing.bidLow === 'number') {
      data.bidLow = Math.min(existing.bidLow, data.bid);
    } else {
      data.bidLow = data.flushBidLow;
    }

    if (data.high === undefined && existing.high !== undefined) data.high = existing.high;
    if (data.low === undefined && existing.low !== undefined) data.low = existing.low;
    if (data.open === undefined && existing.open !== undefined) data.open = existing.open;
    if (data.dailyOpen === undefined && existing.dailyOpen !== undefined) data.dailyOpen = existing.dailyOpen;
    if (data.previousClose === undefined && existing.previousClose !== undefined) {
      data.previousClose = existing.previousClose;
    }
    if (data.volume === undefined && existing.volume !== undefined) {
      data.volume = existing.volume;
      if (existing.volumeSource !== undefined) data.volumeSource = existing.volumeSource;
    }
    if (data.tickVolume === undefined && existing.tickVolume !== undefined) data.tickVolume = existing.tickVolume;
    if (data.realVolume === undefined && existing.realVolume !== undefined) data.realVolume = existing.realVolume;
    if (data.digits === undefined && existing.digits !== undefined) data.digits = existing.digits;
    if (data.point === undefined && existing.point !== undefined) data.point = existing.point;
    if (data.tickSize === undefined && existing.tickSize !== undefined) data.tickSize = existing.tickSize;
    if (data.askHigh === undefined && existing.askHigh !== undefined) data.askHigh = existing.askHigh;
    if (data.askLow === undefined && existing.askLow !== undefined) data.askLow = existing.askLow;
    if (data.high24h === undefined && existing.high24h !== undefined) data.high24h = existing.high24h;
    if (data.low24h === undefined && existing.low24h !== undefined) data.low24h = existing.low24h;
    if (data.dailyChange === undefined && existing.dailyChange !== undefined) {
      data.dailyChange = existing.dailyChange;
    }
    if (data.bidVolume === undefined && existing.bidVolume !== undefined) data.bidVolume = existing.bidVolume;
    if (data.askVolume === undefined && existing.askVolume !== undefined) data.askVolume = existing.askVolume;

    // Preserve prior `changePct` only across truly sparse ticks (no session
    // anchors or explicit change fields). When a session-bearing tick omits
    // `daily_change_pct`, keep `changePct: undefined` so stale % clears cleanly.
    if (data.changePct === undefined && existing.changePct !== undefined) {
      const hasSessionAnchorOrChangeKey =
        normalizedUpdate.open !== undefined ||
        normalizedUpdate.dailyOpen !== undefined ||
        normalizedUpdate.previousClose !== undefined ||
        Boolean(
          raw &&
          typeof raw === 'object' &&
          ('changePct' in raw ||
            'dailyChangePct' in raw ||
            'daily_change_pct' in raw ||
            'change_pct' in raw ||
            'changePercent' in raw),
        );
      if (!hasSessionAnchorOrChangeKey) {
        data.changePct = existing.changePct;
      }
    }
  } else {
    data.flushBidHigh = data.bid;
    data.flushBidLow = data.bid;
    data.bidHigh = normalizedUpdate.bidHigh ?? data.bid;
    data.bidLow = normalizedUpdate.bidLow ?? data.bid;
  }

  // Put the record into the waiting list (it replaces an older one).
  bridge.pendingUpdates.set(normalizedUpdate.symbol, data);

  // Tell the caller that something now waits for a flush.
  return true;
};

// ----------------------------------------------------------------------------
// SECTION 8: FIND THE POSSIBLE PRICES INSIDE A MESSAGE
// Input: one message. Output: a list of possible prices. Each one is later
// checked by the tick step; anything that is not a real price is dropped there.
// ----------------------------------------------------------------------------

const getQuoteCandidateItems = (payload: unknown): unknown[] => {
  // Read the message as JSON first, when it is JSON text.
  const parsed = parseJsonStringPayload(payload);

  // The message is a list: each item is a possible price.
  if (Array.isArray(parsed)) {
    // Use the list as it is.
    return parsed;
  }

  // Read the message as an object (or null).
  const record = asRecord(parsed);

  // Not an object and not a list (for example plain text or a number).
  if (!record) {
    // Pass it on as one item. The tick step will refuse it.
    return [parsed];
  }

  // `{"type":"snapshot","symbols":[{symbol,bid,ask,...}]}` is sent right after
  // the subscribe ack. Each entry is a quote; entries with has_quote:false are
  // skipped by the normalizer.
  if (isFeedSnapshotFrame(record)) {
    // Each entry of the symbols list, with the useful outer fields copied in.
    return (record.symbols as unknown[]).map((item) => mergeQuoteEnvelopeContext(record, item));
  }

  // Try the field names that often hold a LIST of prices, in this order.
  for (const key of ['data', 'ticks', 'prices', 'quotes', 'items', 'payload', 'message']) {
    // The value of this field (read as JSON first when it is JSON text).
    const value = parseJsonStringPayload(record[key]);

    // It is a list.
    if (Array.isArray(value)) {
      // Each item of it, with the useful outer fields copied in.
      return value.map((item) => mergeQuoteEnvelopeContext(record, item));
    }
  }

  // Try the field names that often hold ONE price, in this order.
  for (const key of ['data', 'tick', 'quote', 'price', 'payload', 'message']) {
    // The value of this field (read as JSON first when it is JSON text).
    const value = parseJsonStringPayload(record[key]);

    // It is an object.
    if (asRecord(value)) {
      // That one price, with the useful outer fields copied in.
      return [mergeQuoteEnvelopeContext(record, value)];
    }
  }

  // No wrapper was found: the message itself is the price.
  return [record];
};

// ----------------------------------------------------------------------------
// SECTION 9: THE MAIN ENTRY - HANDLE ONE WHOLE MESSAGE
// The live price socket calls this for every message it receives.
// Output: true when something new was handled; the socket then plans a flush
// if the waiting list is not empty.
// ----------------------------------------------------------------------------

export const processIncomingPayload = (bridge: TickProcessorBridge, payload: any): boolean => {
  // Read the message as JSON first, when it is JSON text.
  const parsedPayload = parseJsonStringPayload(payload);

  // A control message (subscribe answer, error, pong): it has no price.
  if (isFeedControlFrame(parsedPayload)) {
    // Acks are handled by the service; `unsupported_request` errors (for
    // example a stray ping) leave the socket open and are ignored here.
    return false;
  }

  // Hand any candles in the message to the chart. Remember if any went through.
  let hasUpdates = routeBackendCandleUpdates(bridge, parsedPayload);

  // A pure candle message from the feed holds no price, so stop here.
  if (isFeedCandleFrame(parsedPayload)) {
    // True when its candle reached the chart.
    return hasUpdates;
  }

  const topLevelRecord = asRecord(parsedPayload);
  const topLevelSnapshot = Boolean(topLevelRecord && isFeedSnapshotFrame(topLevelRecord));
  const batchedArrayPayload = Array.isArray(parsedPayload);

  // Run the tick step for each possible price in the message, skipping batched
  // control/candle frames (e.g. inside `?batch=true` JSON arrays) so they are
  // never fed into `processTick` as bogus dropped quotes.
  try {
    for (const candidate of getQuoteCandidateItems(parsedPayload)) {
      const parsedCandidate = parseJsonStringPayload(candidate);
      if (isFeedControlFrame(parsedCandidate) || isFeedCandleFrame(parsedCandidate)) {
        continue;
      }

      const candidateRecord = asRecord(parsedCandidate);
      if (candidateRecord && isFeedSnapshotFrame(candidateRecord)) {
        for (const snapshotItem of getQuoteCandidateItems(candidateRecord)) {
          if (processTick(bridge, snapshotItem, { fromFeedSnapshot: true })) {
            hasUpdates = true;
          }
        }
        continue;
      }

      // Unwrap nested tick envelopes (e.g. `{"type":"ticks","ticks":[...]}`) inside
      // `?batch=true` JSON arrays using the single `getQuoteCandidateItems` decoder
      // so batched live quotes are never dropped as `missing_symbol`.
      if (batchedArrayPayload && candidateRecord) {
        const nestedCandidates = getQuoteCandidateItems(candidateRecord);
        if (nestedCandidates.length !== 1 || nestedCandidates[0] !== candidateRecord) {
          for (const nestedItem of nestedCandidates) {
            if (processTick(bridge, nestedItem)) {
              hasUpdates = true;
            }
          }
          continue;
        }
      }

      // This price was put into the waiting list.
      if (processTick(bridge, parsedCandidate, topLevelSnapshot ? { fromFeedSnapshot: true } : undefined)) {
        // Remember that something new waits.
        hasUpdates = true;
      }
    }
  } finally {
    clearEnvelopeContextCache();
  }

  // True when a candle or at least one price was handled.
  return hasUpdates;
};
