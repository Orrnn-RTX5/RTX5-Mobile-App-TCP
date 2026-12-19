/**
 * ============================================================================
 * FILE: quoteTickNormalizer.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A price message from the server can look very different from server to
 *   server. The same thing (for example the buy price) can have many field
 *   names, the value can be a number or a text, and the data can be nested
 *   one or two levels deep inside the message. This file reads ANY such
 *   message and turns it into ONE clean, standard price update that the rest
 *   of the app understands. If the message is not usable, it says why.
 *
 * WHY WE NEED IT
 *   Every screen (price list, chart, order ticket) must show the same price
 *   in the same way. If each screen read raw messages by itself, each would
 *   need all these rules, and small differences would show different prices.
 *   Here the rules live in one place and are tested once.
 *
 * WHO USES THIS FILE
 *   - quotesSocket/tickProcessor.ts : cleans every live price of a logged-in
 *     user.
 *   - publicMarketSocketCore.ts : cleans every live price of a guest.
 *   - src/features/quotes/useLiveQuotes.ts and src/query/restQuoteTick.ts :
 *     clean prices that come from a normal web request.
 *   - Many files use the two result types (the price event and the cleaned
 *     update), for example src/market/quoteStreamIntegrity.ts and the quotes
 *     screen helpers.
 *
 * HOW IT WORKS (step by step)
 *   1. The message must be an object. Otherwise: "missing payload".
 *   2. Make a list of places to look: the message itself and the objects
 *      nested inside it under common names (quote, data, payload, tick, ...).
 *   3. Find the symbol: from a symbol field, or else from a channel name
 *      such as a quote channel with the symbol after a dot. No symbol:
 *      "missing symbol".
 *   4. If the message says the server has no price for this symbol: "no
 *      quote". This is normal, not an error.
 *   5. Read bid and ask. Both must be positive numbers and ask must not be
 *      below bid. Otherwise: "missing bid ask".
 *   6. Read all optional facts (daily open, high, low, decimals, sequence,
 *      market state, stale, tradable, ...). For these we also look inside a
 *      nested session object, because one server puts daily values there.
 *   7. Find the price time. If the message has none, use the time the caller
 *      gave (the time we received it), and note where the time came from.
 *   8. Return the clean update.
 *
 * IMPORTANT
 *   These are pure functions. They do not store anything and do not read the
 *   clock. The caller passes the receive time if it wants a fallback time.
 *
 * WORDS YOU WILL SEE
 *   - tick        : one price update for one symbol.
 *   - payload     : the content of one message.
 *   - normalize   : turn many possible forms into one standard form.
 *   - record      : a plain object with named fields.
 *   - key         : the name of a field in a message.
 *   - bid         : the price you can SELL at.
 *   - ask         : the price you can BUY at (normally a bit above bid).
 *   - spread      : the gap between ask and bid.
 *   - digits      : how many numbers after the decimal point a price has.
 *   - point       : the smallest price step for the symbol (like 0.00001).
 *   - sequence    : a counter the server puts on each tick, so the app can
 *                   spot ticks that arrive out of order.
 *   - stale       : the price is old and may not be true any more.
 *   - tradable    : the price may be used to place a trade.
 *   - degraded    : the price is shown but something is missing (for example
 *                   the ask).
 *   - finite      : a real number (not NaN and not Infinity).
 *   - hub         : the market data server that collects prices from the
 *                   providers and sends them to the app.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Two symbol cleaners. The first trims, makes upper case and removes slashes
// and spaces. The second does the same (with a small cache) and gives the
// key the whole app uses to find a symbol.
import { normalizeQuoteSymbolKey, normalizeSymbol } from '../../domain/symbols';

// Coerces a raw timestamp value (see quoteTimestamp.ts).
import { coerceQuoteTimestampCandidate } from './quoteTimestamp';

// ----------------------------------------------------------------------------
// SECTION 2: RESULT TYPES
// A question mark after a field name means the field may be missing.
// ----------------------------------------------------------------------------

// The final price event that listeners (screens, charts) receive. It is the
// cleaned update plus the receive details added by the socket code.
export type QuoteTickEvent = {
  // The app's standard symbol key (upper case, cleaned).
  symbol: string;

  // The symbol as read from the message (after basic cleaning).
  rawSymbol?: string;

  // The sell price and the buy price. Always present.
  bid: number;
  ask: number;

  // Raw un-widened feed prices and applied spread markup when account-group
  // spread shaping is active on an authenticated session.
  rawBid?: number;
  rawAsk?: number;
  spreadMarkup?: number;

  // The last traded price, if the server sends one.
  last?: number;

  // Today's highest and lowest price (plus bid/ask extremes and 24h range).
  high?: number;
  low?: number;
  bidHigh?: number;
  bidLow?: number;
  askHigh?: number;
  askLow?: number;
  high24h?: number;
  low24h?: number;

  // Today's first price (two names for the same value).
  open?: number;
  dailyOpen?: number;

  // Yesterday's last price.
  previousClose?: number;

  // How much the price changed today, in percent and absolute units.
  changePct?: number;
  dailyChange?: number;

  // The gap between ask and bid, as sent by the server.
  spread?: number;

  // How much trading happened (or how many ticks) and top-of-book sizes.
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
  bidVolume?: number;
  askVolume?: number;

  // How many numbers after the decimal point a price has.
  digits?: number;

  // The smallest price step, and the smallest allowed price move.
  point?: number;
  tickSize?: number;

  // The server's counter for this tick (text or number).
  sequence?: string | number;

  // The server's own id for this tick.
  tickId?: string;

  // Which price provider sent it, which server is the trusted owner of it, and
  // the monotonic backend source revision (increments on quote-source/LP switches).
  source?: string;
  authority?: string;
  sourceRevision?: number;

  // The state of the market for this symbol, as the hub sees it.
  /** Hub quote state: live | delayed | inactive | no_quote | source_mismatch. */
  marketState?: string;

  // How the price arrived: by live socket, or by a normal web request.
  transport?: 'websocket' | 'rest_snapshot';

  // True when this item came from a subscribe-handshake `{"type":"snapshot"}`
  // frame rather than a live incremental tick update.
  fromFeedSnapshot?: boolean;

  // Is the price old? May it be used to trade? Did the backend flag a source mismatch?
  stale?: boolean;
  tradable?: boolean;
  sourceMismatch?: boolean;
  staleReason?: string;

  // How old the price is, in milliseconds and in seconds, said by the server.
  ageMs?: number;
  ageSec?: number;

  // Is the price incomplete, and why (only one reason exists: no ask).
  degraded?: boolean;
  degradationReason?: 'missing_ask';

  // The price time as sent by the feed, in milliseconds (if it had one).
  feedTickAt?: number;

  // A forward-only clock reading taken when the price arrived. It is used to
  // measure delay, because it cannot jump when the phone clock is changed.
  /** Monotonic process-local timestamp captured beside receivedAt. */
  receiptMonotonicAt?: number;

  // The phone clock time when the price arrived (ms).
  receivedAt: number;

  // The time of the price itself (ms). Always present here.
  timestamp: number;
};

// The clean update that the main function of this file returns. The fields
// mean the same as in the event above. The differences: the raw symbol is
// always present, there are no receive details, the time may be unknown, and
// we also say where the time came from and which fields the message had.
export type NormalizedQuoteFeedUpdate = {
  // The app's standard symbol key, and the symbol as read from the message.
  symbol: string;
  rawSymbol: string;

  // The sell price and the buy price. Always present and checked.
  bid: number;
  ask: number;

  // The last traded price, if sent.
  last?: number;

  // Today's highest and lowest price (plus bid/ask extremes and 24h range).
  high?: number;
  low?: number;
  bidHigh?: number;
  bidLow?: number;
  askHigh?: number;
  askLow?: number;
  high24h?: number;
  low24h?: number;

  // Today's first price (two names for the same value).
  open?: number;
  dailyOpen?: number;

  // Yesterday's last price (only when it is known, so never zero).
  previousClose?: number;

  // Today's change in percent and absolute units.
  changePct?: number;
  dailyChange?: number;

  // The gap between ask and bid, as sent by the server.
  spread?: number;

  // How much trading happened (never negative) and top-of-book sizes.
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
  bidVolume?: number;
  askVolume?: number;

  // Number of decimals, smallest price step, smallest allowed price move.
  digits?: number;
  point?: number;
  tickSize?: number;

  // The server's counter for this tick, and its id.
  sequence?: string | number;
  tickId?: string;

  // The price provider, trusted owner, and monotonic backend source revision.
  source?: string;
  authority?: string;
  sourceRevision?: number;

  // The state of the market for this symbol, as the hub sees it.
  /** Hub quote state: live | delayed | inactive | no_quote | source_mismatch. */
  marketState?: string;

  // Is the price old? May it be used to trade? Did the backend flag a source mismatch?
  stale?: boolean;
  tradable?: boolean;
  sourceMismatch?: boolean;
  staleReason?: string;

  // How old the price is, said by the server (ms and seconds).
  ageMs?: number;
  ageSec?: number;

  // Is the price incomplete, and why.
  degraded?: boolean;
  degradationReason?: 'missing_ask';

  // True when this normalized item originated from a subscribe-handshake `{"type":"snapshot"}` frame.
  fromFeedSnapshot?: boolean;

  // The price time, kept in the unit the server used. Null when unknown.
  timestamp: number | null;

  // Where the time came from: the message itself, the receive time the
  // caller gave, or nowhere.
  timestampSource: 'feed' | 'received_at' | 'missing';

  // The names of the top-level fields of the message. Useful when looking
  // for the cause of a problem in the logs.
  rawKeys: string[];
};

// The answer of the main function. It has one of two shapes:
export type QuoteTickNormalizationResult =
  // Shape 1: success. The clean update is inside.
  | { ok: true; update: NormalizedQuoteFeedUpdate }

  // Shape 2: failure, with the reason and the field names of the message.
  | {
      ok: false;

      // Why it failed: the message was not an object, it had no symbol, it
      // had no valid bid and ask, or the server said it has no price.
      reason: 'missing_payload' | 'missing_symbol' | 'missing_bid_ask' | 'no_quote';
      rawKeys: string[];
    };

// ----------------------------------------------------------------------------
// SECTION 3: THE FIELD NAMES WE LOOK FOR
// Each list holds every name a server may use for one fact. The names are
// tried in the order written, so the most common name comes first. The first
// name that holds a value wins.
// ----------------------------------------------------------------------------

// Names of the symbol field (some servers use just one letter).
const SYMBOL_KEYS = ['symbol', 'Symbol', 'SYMBOL', 's', 'S', 'instrument', 'instrumentSymbol'];

// Names of a channel or topic field. The symbol can be read from its text
// when there is no symbol field.
const CHANNEL_KEYS = ['channel', 'topic', 'stream'];

// Names of the sell price field.
const BID_KEYS = ['bid', 'Bid', 'BID', 'bidPrice', 'BidPrice', 'bid_price', 'b', 'B'];

// Names of the buy price field.
const ASK_KEYS = ['ask', 'Ask', 'ASK', 'askPrice', 'AskPrice', 'ask_price', 'a', 'A'];

// Names of the last traded price field (a plain price or a close also count).
const LAST_KEYS = ['last', 'Last', 'LAST', 'lastPrice', 'LastPrice', 'last_price', 'price', 'p', 'P', 'close', 'c'];

// Names of today's first price.
const OPEN_KEYS = ['open', 'Open', 'OPEN', 'daily_open', 'dailyOpen', 'dayOpen'];

// Names of yesterday's last price.
const PREVIOUS_CLOSE_KEYS = ['previous_close', 'previousClose', 'prev_close', 'prevClose'];

// Names of today's highest price. Some servers send the highest bid.
const HIGH_KEYS = ['high', 'High', 'HIGH', 'high_bid', 'highBid', 'daily_high', 'dailyHigh', 'dayHigh'];

// Names of today's lowest price. Some servers send the lowest bid.
const LOW_KEYS = ['low', 'Low', 'LOW', 'low_bid', 'lowBid', 'daily_low', 'dailyLow', 'dayLow'];

// Side-specific session extremes and 24h range keys.
const BID_HIGH_KEYS = ['bidHigh', 'bid_high', 'high_bid', 'highBid'];
const BID_LOW_KEYS = ['bidLow', 'bid_low', 'low_bid', 'lowBid'];
const ASK_HIGH_KEYS = ['askHigh', 'ask_high', 'high_ask', 'highAsk'];
const ASK_LOW_KEYS = ['askLow', 'ask_low', 'low_ask', 'lowAsk'];
const HIGH_24H_KEYS = ['high24h', 'high_24h', 'high24H', '24h_high', '24hHigh'];
const LOW_24H_KEYS = ['low24h', 'low_24h', 'low24H', '24h_low', '24hLow'];

// Names of today's change in percent and absolute change.
const CHANGE_KEYS = ['changePct', 'dailyChangePct', 'daily_change_pct', 'change_pct', 'changePercent'];
const DAILY_CHANGE_KEYS = ['dailyChange', 'daily_change', 'change', 'Change', 'netChange', 'net_change'];

// Top-of-book bid/ask size keys.
const BID_VOLUME_KEYS = ['bidVolume', 'bid_volume', 'bidSize', 'bid_size', 'bidQty', 'bid_qty'];
const ASK_VOLUME_KEYS = ['askVolume', 'ask_volume', 'askSize', 'ask_size', 'askQty', 'ask_qty'];

// Names of the spread field.
const SPREAD_KEYS = ['spread', 'Spread', 'SPREAD'];

// Names of the tick-volume field across broker and feed schemas.
const TICK_VOLUME_KEYS = [
  'tick_volume',
  'tickVolume',
  'TickVolume',
  'TICK_VOLUME',
  'tick_count',
  'tickCount',
  'ticks',
  'TICK_COUNT',
  'tick_vol',
  'tickVol',
] as const;

// Names of the real/exchange volume field.
const REAL_VOLUME_KEYS = [
  'real_volume',
  'realVolume',
  'REAL_VOLUME',
  'volume_real',
  'volumeReal',
] as const;

// Names of generic/session/legacy volume fields.
const LEGACY_VOLUME_KEYS = [
  'volume',
  'Volume',
  'VOLUME',
  'volume_ext',
  'volumeExt',
  'session_volume',
  'sessionVolume',
  'daily_volume',
  'dailyVolume',
  'day_volume',
  'dayVolume',
  'total_volume',
  'totalVolume',
  'volume_24h',
  'volume24h',
  'quote_volume',
  'quoteVolume',
  'trade_volume',
  'tradeVolume',
  'last_volume',
  'lastVolume',
  'vol',
  'Vol',
  'VOL',
  'v',
  'V',
] as const;

// Names of the volume field (tick volume, generic/session volume, or real volume).
const VOLUME_KEYS = [
  ...TICK_VOLUME_KEYS,
  ...LEGACY_VOLUME_KEYS,
  ...REAL_VOLUME_KEYS,
] as const;

// Names of the "number of decimals" field. There are many, because each
// server (and each version) chose its own name.
const DIGITS_KEYS = [
  // The plain name in three spellings.
  'digits',
  'Digits',
  'DIGITS',

  // Names that use the word precision.
  'precision',
  'pricePrecision',
  'price_precision',

  // Names that say digits of the symbol, the price or the quote.
  'symbolDigits',
  'symbol_digits',
  'priceDigits',
  'price_digits',
  'quoteDigits',
  'quote_digits',

  // The precision of the quote.
  'quotePrecision',
  'quote_precision',

  // Names that say decimal places.
  'decimalPlaces',
  'decimal_places',
];

// Names of the smallest price step field.
const POINT_KEYS = ['point', 'Point', 'POINT', 'pricePoint', 'price_point'];

// Names of the smallest allowed price move.
const TICK_SIZE_KEYS = [
  // The plain name in several spellings (one even uses a dash).
  'tickSize',
  'TickSize',
  'TICK_SIZE',
  'tick_size',
  'tick-size',

  // The same with the word price in front.
  'priceTickSize',
  'price_tick_size',

  // A longer name used by some servers for the same idea.
  'minimumPriceIncrement',
  'minimum_price_increment',
];

// Names of the tick counter (sequence) field (includes SuperAdmin `sequence_id`
// and `source_sequence` wire fields from `central-market-data-bridge/bridge/feed.go`).
const SEQUENCE_KEYS = [
  'sequence',
  'seq',
  'source_seq',
  'sourceSeq',
  'sequence_id',
  'sequenceId',
  'source_sequence',
  'sourceSequence',
  'upstream_source_sequence',
] as const;

// Names of the market state field (live, delayed, ...).
const MARKET_STATE_KEYS = ['market_state', 'marketState'];

// Names of the tick id field.
const TICK_ID_KEYS = ['tick_id', 'tickId', 'source_tick_id', 'sourceTickId'];

// Names of the price provider field.
const SOURCE_KEYS = ['source', 'feed_source', 'feedSource', 'provider'];

// Names of the "trusted owner" field.
const AUTHORITY_KEYS = ['authority', 'feed_authority', 'feedAuthority'];

// Hoisted key lists for boolean/age/timestamp extraction (avoid per-tick array literals).
const STALE_KEYS = ['stale', 'is_stale', 'isStale'] as const;
const FRESH_KEYS = ['fresh', 'is_fresh', 'isFresh'] as const;
const DEGRADED_KEYS = ['degraded', 'is_degraded', 'isDegraded'] as const;
const TRADABLE_KEYS = ['tradable', 'trade_allowed', 'tradeAllowed'] as const;
const SOURCE_REVISION_KEYS = ['source_revision', 'sourceRevision'] as const;
const SOURCE_MISMATCH_KEYS = ['source_mismatch', 'sourceMismatch'] as const;
const STALE_REASON_KEYS = ['stale_reason', 'staleReason', 'state_reason', 'stateReason'] as const;
const AGE_MS_KEYS = ['age_ms', 'ageMs'] as const;
const AGE_SEC_KEYS = ['age_sec', 'ageSec'] as const;

const TIMESTAMP_KEYS = ['timestamp', 'Timestamp', 'TIMESTAMP'] as const;
// Precedence matches SuperAdmin (`central-market-data-bridge/bridge/feed.go`) and
// Broker (`services/bridge/ws/tick_bridge.go` `effective_time_ms`):
//   1. LP / provider / explicit quote ms timestamps (`provider_timestamp`,
//      `lp_timestamp`, `quote_time_ms`, `timestamp_ms`)
//   2. Explicit quote `time_ms` / `tick_time_ms` / `source_time_ms`
//   3. General quote `timestamp`, `time`, `t`
//   4. Immutable receipt/ingest timestamps (`receive_timestamp`, `hub_ingest_timestamp`,
//      `source_timestamp`)
//   5. Mutable observability/server publish clocks (`bridge_publish_timestamp`,
//      `publish_timestamp`, `hub_publish_timestamp`, `server_time_ms`, `server_time`)
const TIMESTAMP_MS_KEYS = [
  'provider_timestamp',
  'providerTimestamp',
  'lp_timestamp',
  'lpTimestamp',
  'quote_time_ms',
  'quoteTimeMs',
  'timestamp_ms',
  'timestampMs',
  'TimestampMs',
  'TIMESTAMP_MS',
] as const;
const TIME_KEYS = [
  'time',
  'Time',
  'TIME',
  'tick_time',
  'tickTime',
  'source_time',
  'sourceTime',
  'quote_time_unix',
  'quoteTimeUnix',
] as const;
const TIME_MS_KEYS = [
  'time_ms',
  'timeMs',
  'tick_time_ms',
  'tickTimeMs',
  'source_time_ms',
  'sourceTimeMs',
] as const;
const SHORT_TIME_KEYS = ['t', 'T', 'ts', 'TS'] as const;
const INGEST_TIME_MS_KEYS = [
  'receive_timestamp',
  'receiveTimestamp',
  'upstream_receive_timestamp',
  'upstreamReceiveTimestamp',
  'hub_ingest_timestamp',
  'hubIngestTimestamp',
] as const;
const INGEST_TIME_KEYS = ['source_timestamp', 'sourceTimestamp'] as const;
const LAST_TICK_AT_KEYS = ['lastTickAt', 'last_tick_at', 'last_tick_time'] as const;
const SERVER_TIME_KEYS = [
  'serverTime',
  'server_time',
  'serverTimestamp',
  'server_timestamp',
  'createdAt',
  'created_at',
  'updatedAt',
  'updated_at',
  'receivedAt',
  'received_at',
] as const;
const SERVER_TIME_MS_KEYS = [
  'bridge_publish_timestamp',
  'bridgePublishTimestamp',
  'publish_timestamp',
  'publishTimestamp',
  'upstream_publish_timestamp',
  'upstreamPublishTimestamp',
  'hub_publish_timestamp',
  'hubPublishTimestamp',
  'serverTimeMs',
  'server_time_ms',
  'serverTimestampMs',
  'server_timestamp_ms',
  'receivedAtMs',
  'received_at_ms',
] as const;

const PRICE_CHANNEL_PREFIXES = new Set(['quote', 'quotes', 'tick', 'ticks', 'price', 'prices']);
const EMPTY_RAW_KEYS: string[] = [];

// Canonical broker tick keys eligible for the zero-allocation flat fast-path.
// Any payload containing a key outside this set (legacy aliases, higher-priority
// timestamp/volume fields, or nested wrapper/session objects) falls through to
// the full normalizer below with 100% backward compatibility.
const CANONICAL_TICK_FAST_PATH_KEYS = new Set([
  'symbol',
  'bid',
  'ask',
  'timestamp',
  'volume',
  'open',
  'high',
  'low',
  'close',
  'change',
  'change_pct',
  'spread',
  'digits',
  // Harmless envelope/identity fields often present on canonical broker frames
  'broker_id',
  'brokerId',
  'has_quote',
  'hasQuote',
  'type',
]);

const isPresentFieldValue = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';

// ----------------------------------------------------------------------------
// SECTION 4: FIND THE PLACES TO LOOK INSIDE A MESSAGE
// ----------------------------------------------------------------------------

// Returns the value as a record (a plain object with named fields), or null
// when it is not one. A list is not a record, and nothing is not a record.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const EMPTY_RECORD: Record<string, unknown> = Object.freeze({});
const SINGLE_CANDIDATE_RECORDS: Record<string, unknown>[] = [EMPTY_RECORD];
const EMPTY_VOLUME_FIELDS: ExtractedBackendQuoteVolumeFields = Object.freeze({});

const releaseSingleCandidateRecord = (): void => {
  SINGLE_CANDIDATE_RECORDS[0] = EMPTY_RECORD;
};

// Makes the list of all objects inside a message where price fields may be.
// Servers wrap the price in different ways, for example the price can be at
// the top, inside a quote object, or inside a data object that holds a tick
// object. The order of the list is the order of search: the top first.
// Fast path: flat ticks (the common `/ws/feed` shape) reuse a preallocated
// 1-element view with zero array allocation.
const getCandidateRecords = (input: Record<string, unknown>): Record<string, unknown>[] => {
  // One level deep: objects under the common wrapper names.
  const nestedQuote = asRecord(input.quote);
  const nestedData = asRecord(input.data);
  const nestedPayload = asRecord(input.payload);
  const nestedTick = asRecord(input.tick);
  const nestedPrice = asRecord(input.price);
  const nestedMessage = asRecord(input.message);
  const nestedEvent = asRecord(input.event);

  if (
    !nestedQuote &&
    !nestedData &&
    !nestedPayload &&
    !nestedTick &&
    !nestedPrice &&
    !nestedMessage &&
    !nestedEvent
  ) {
    SINGLE_CANDIDATE_RECORDS[0] = input;
    return SINGLE_CANDIDATE_RECORDS;
  }

  const records: Record<string, unknown>[] = [input];
  if (nestedQuote) records.push(nestedQuote);
  if (nestedData) records.push(nestedData);
  if (nestedPayload) records.push(nestedPayload);
  if (nestedTick) records.push(nestedTick);
  if (nestedPrice) records.push(nestedPrice);
  if (nestedMessage) records.push(nestedMessage);
  if (nestedEvent) records.push(nestedEvent);

  // Two levels deep: a quote, tick or price object inside the data object.
  if (nestedData) {
    const nestedDataQuote = asRecord(nestedData.quote);
    if (nestedDataQuote) records.push(nestedDataQuote);
    const nestedDataTick = asRecord(nestedData.tick);
    if (nestedDataTick) records.push(nestedDataTick);
    const nestedDataPrice = asRecord(nestedData.price);
    if (nestedDataPrice) records.push(nestedDataPrice);
  }

  // Two levels deep: the same three inside the payload object.
  if (nestedPayload) {
    const nestedPayloadQuote = asRecord(nestedPayload.quote);
    if (nestedPayloadQuote) records.push(nestedPayloadQuote);
    const nestedPayloadTick = asRecord(nestedPayload.tick);
    if (nestedPayloadTick) records.push(nestedPayloadTick);
    const nestedPayloadPrice = asRecord(nestedPayload.price);
    if (nestedPayloadPrice) records.push(nestedPayloadPrice);
  }

  return records;
};

// ----------------------------------------------------------------------------
// SECTION 5: SMALL HELPERS THAT READ ONE VALUE
// ----------------------------------------------------------------------------

// Searches the places (in order) for the field names (in order) and returns
// the first value that is really there. Missing, null and empty text do not
// count. If no value is found, the answer is undefined.
const pickFirstValue = (
  records: Record<string, unknown>[],
  keys: readonly string[],
): unknown => {
  const keyLen = keys.length;
  if (records.length === 1) {
    const record = records[0];
    for (let k = 0; k < keyLen; k += 1) {
      const value = record[keys[k]];
      if (value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
    return undefined;
  }

  // For each place to look, from the top of the message down...
  for (let r = 0; r < records.length; r += 1) {
    const record = records[r];
    // ...try each field name, most common name first.
    for (let k = 0; k < keyLen; k += 1) {
      // Read the field.
      const value = record[keys[k]];

      // A real value: stop the search and return it.
      if (value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
  }

  // Nothing found anywhere.
  return undefined;
};

// Searches for the first valid positive timestamp candidate in key-priority order.
// Crucially, explicit zeros such as SuperAdmin's `"lp_timestamp": 0` /
// `"provider_timestamp": 0` (serialized without `omitempty` when an LP omits FIX
// tags 272/273) are skipped instead of shadowing later valid timestamps.
const pickFirstTimestampValue = (
  records: Record<string, unknown>[],
  keys: readonly string[],
): number | undefined => {
  const keyLen = keys.length;
  if (records.length === 1) {
    const record = records[0];
    for (let k = 0; k < keyLen; k += 1) {
      const raw = record[keys[k]];
      if (raw === undefined || raw === null || raw === 0 || raw === '') {
        continue;
      }
      const coerced = coerceQuoteTimestampCandidate(raw);
      if (coerced !== null) {
        return coerced;
      }
    }
    return undefined;
  }

  for (let k = 0; k < keyLen; k += 1) {
    const key = keys[k];
    for (let r = 0; r < records.length; r += 1) {
      const raw = records[r][key];
      if (raw === undefined || raw === null || raw === 0 || raw === '') {
        continue;
      }
      const coerced = coerceQuoteTimestampCandidate(raw);
      if (coerced !== null) {
        return coerced;
      }
    }
  }

  return undefined;
};

// Reads a price. A price must be a real number above zero. Text like a
// number is turned into a number. Anything else gives null (no price).
const toFinitePrice = (value: unknown): number | null => {
  // Keep a number as it is; turn anything else into a number.
  const parsed = typeof value === 'number' ? value : Number(value);

  // Accept only a real number above zero.
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

// Reads an optional number. Any real number is fine (also zero or negative,
// for example a negative change in percent). Otherwise undefined.
const toFiniteOptionalNumber = (value: unknown): number | undefined => {
  // Keep a number as it is; clean commas in numeric strings before parsing.
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Number(value.trim().replace(/,/g, ''))
      : Number(value);

  // Accept it only when it is a real number.
  return Number.isFinite(parsed) ? parsed : undefined;
};

// Reads an optional number that must be above zero (for example a high
// price or a price step). Zero or less gives undefined.
const toPositiveOptionalNumber = (value: unknown): number | undefined => {
  // First read it as a normal optional number.
  const parsed = toFiniteOptionalNumber(value);

  // Then keep it only when it is above zero.
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
};

// Reads an optional number that may be zero but never negative (for example
// a volume or an age).
const toNonNegativeOptionalNumber = (value: unknown): number | undefined => {
  // First read it as a normal optional number.
  const parsed = toFiniteOptionalNumber(value);

  // Then keep it only when it is zero or more.
  return parsed !== undefined && parsed >= 0 ? parsed : undefined;
};

// Reads an optional text. A number is turned into text. Spaces at the start
// and end are removed. Empty text gives undefined.
const toCleanString = (value: unknown): string | undefined => {
  // Only text and numbers can become a clean text.
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }

  // Turn it into text and remove the outer spaces.
  const cleaned = String(value).trim();

  // Empty text means "no value".
  return cleaned ? cleaned : undefined;
};

// Reads the tick counter (sequence). This one is exported, because other
// files and tests use it too. The answer is a whole number when possible,
// else a clean text, else undefined.
/**
 * /ws/feed sends `sequence` / `source_seq` as decimal strings ("293935").
 * Parse them to numbers so the backward-sequence gate compares numerically;
 * non-numeric identifiers are kept as trimmed strings.
 */
export const parseQuoteSequence = (value: unknown): string | number | undefined => {
  // A number: keep it only when it is a safe whole number of zero or more.
  // A "safe" whole number is one that a number can hold without losing digits.
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }

  // Neither number nor text: there is no sequence.
  if (typeof value !== 'string') {
    return undefined;
  }

  // Remove the outer spaces of the text.
  const trimmed = value.trim();

  // Empty text: there is no sequence.
  if (!trimmed) {
    return undefined;
  }

  // The text holds only digits: try to turn it into a number, so two
  // sequences can be compared as numbers (bigger means newer).
  if (/^\d+$/.test(trimmed)) {
    // Turn the digit text into a number.
    const parsed = Number(trimmed);

    // Use the number only when it is safe (not too long to keep all digits).
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }

  // Any other text (letters, or digits too long for a safe number) is kept
  // as text, exactly as sent, so no digit is lost.
  return trimmed;
};

// Reads yesterday's last price. Zero is treated as "not known", so it is
// dropped instead of being shown as a real price of zero.
/** previous_close: 0 means "unknown" on the current hub (Trivanta). */
const toKnownPreviousClose = (value: unknown): number | undefined => {
  // Read it as a normal optional number.
  const parsed = toFiniteOptionalNumber(value);

  // Keep it only when it is above zero.
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
};

// Reads a yes/no value. Servers send it as a real yes/no, as a number
// (0 is no, anything else is yes) or as text. Anything unclear gives
// undefined, which means "the server did not say".
const toOptionalBoolean = (value: unknown): boolean | undefined => {
  // Already a yes/no value: use it.
  if (typeof value === 'boolean') return value;

  // A number: zero means no, any other number means yes.
  if (typeof value === 'number') return value !== 0;

  // Text: only four words are understood.
  if (typeof value === 'string') {
    // Remove outer spaces and use small letters, so TRUE and true match.
    const normalized = value.trim().toLowerCase();

    // The word true or the digit one mean yes.
    if (normalized === 'true' || normalized === '1') return true;

    // The word false or the digit zero mean no.
    if (normalized === 'false' || normalized === '0') return false;
  }

  // Anything else: unknown.
  return undefined;
};

// Reads the symbol from a channel name, for example a name that starts with
// the word quote and then has the symbol after a dot, a colon or a slash.
// Returns empty text when no symbol can be found.
const extractSymbolFromChannel = (value: unknown): string => {
  // Read the channel name as clean text.
  const channel = toCleanString(value);

  // No channel name: no symbol.
  if (!channel) {
    return '';
  }

  // Split the name at every dot, colon or slash, trim each part, and drop
  // empty parts.
  const parts = channel.split(/[.:/]/).map((part) => part.trim()).filter(Boolean);

  // We need at least two parts: the kind of channel and the symbol.
  if (parts.length < 2) {
    return '';
  }

  // The first part says what kind of channel it is (in small letters).
  const prefix = parts[0].toLowerCase();

  // Only price channels carry a symbol we may use. Other kinds (for example
  // candles or orders) are ignored here.
  if (!PRICE_CHANNEL_PREFIXES.has(prefix)) {
    return '';
  }

  // The symbol is everything after the first part. The parts are joined with
  // dots again, so a symbol that has a dot in its name stays whole.
  return parts.slice(1).join('.');
};

// Adds nested daily/session/stats objects of each place to the list of places to look.
// Some feeds send today's high, low, or volume inside a nested session/stats/summary object,
// so the optional facts are searched there too (after the normal places).
const NESTED_METRIC_CONTAINER_KEYS = ['session', 'stats', 'statistics', 'summary', 'daily', 'market', 'meta'] as const;

const withSessionRecords = (records: Record<string, unknown>[]): Record<string, unknown>[] => {
  let combined: Record<string, unknown>[] | null = null;
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    for (let k = 0; k < NESTED_METRIC_CONTAINER_KEYS.length; k += 1) {
      const candidate = asRecord(record[NESTED_METRIC_CONTAINER_KEYS[k]]);
      if (candidate !== null) {
        if (!combined) {
          combined = records.slice();
        }
        combined.push(candidate);
      }
    }
  }

  // The normal places first, then the nested metric objects (zero allocation when flat).
  return combined ?? records;
};

const pickPreferredVolumeFromKeys = (
  records: Record<string, unknown>[],
  keys: readonly string[],
): number | undefined => {
  let zeroFallback: number | undefined;
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];
      if (value === undefined || value === null || value === '') {
        continue;
      }

      const parsed = toNonNegativeOptionalNumber(value);
      if (parsed === undefined) {
        continue;
      }

      if (parsed > 0) {
        return parsed;
      }

      if (zeroFallback === undefined) {
        zeroFallback = parsed;
      }
    }
  }

  return zeroFallback;
};

export type ExtractedBackendQuoteVolumeFields = {
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
};

// Selects backend volume across all candidate records and volume aliases.
// Prefers the first positive (> 0) value in [tickVolume, legacyVolume, realVolume]
// so payloads carrying both `volume: 0` (empty exchange lots on OTC FX) and
// `tick_volume: 4520` report the actual tick volume instead of dropping it behind 0.
// Falls back to explicit 0 when every present volume field is 0.
const pickPreferredVolumeFields = (
  records: Record<string, unknown>[],
): ExtractedBackendQuoteVolumeFields => {
  const tickVolume = pickPreferredVolumeFromKeys(records, TICK_VOLUME_KEYS);
  const legacyVolume = pickPreferredVolumeFromKeys(records, LEGACY_VOLUME_KEYS);
  const realVolume = pickPreferredVolumeFromKeys(records, REAL_VOLUME_KEYS);

  let volume: number | undefined;
  if (typeof tickVolume === 'number' && Number.isFinite(tickVolume) && tickVolume > 0) {
    volume = tickVolume;
  } else if (typeof legacyVolume === 'number' && Number.isFinite(legacyVolume) && legacyVolume > 0) {
    volume = legacyVolume;
  } else if (typeof realVolume === 'number' && Number.isFinite(realVolume) && realVolume > 0) {
    volume = realVolume;
  } else {
    volume = tickVolume ?? legacyVolume ?? realVolume;
  }

  if (volume === undefined && tickVolume === undefined && realVolume === undefined) {
    return EMPTY_VOLUME_FIELDS;
  }

  const out: ExtractedBackendQuoteVolumeFields = {};
  if (volume !== undefined) out.volume = volume;
  if (tickVolume !== undefined) out.tickVolume = tickVolume;
  if (realVolume !== undefined) out.realVolume = realVolume;
  return out;
};

const pickPreferredVolume = (records: Record<string, unknown>[]): number | undefined =>
  pickPreferredVolumeFields(records).volume;

/**
 * Extracts backend volume fields (`volume`, `tickVolume`, `realVolume`) directly
 * from a raw quote payload even when bid/ask are absent.
 */
export const extractBackendQuoteVolumeFields = (
  payload: unknown,
): ExtractedBackendQuoteVolumeFields => {
  const input = asRecord(payload);
  if (!input) {
    return {};
  }

  const records = getCandidateRecords(input);
  try {
    const metricRecords = withSessionRecords(records);
    return pickPreferredVolumeFields(metricRecords);
  } finally {
    if (records === SINGLE_CANDIDATE_RECORDS) {
      releaseSingleCandidateRecord();
    }
  }
};

/**
 * Extracts a non-negative backend volume directly from a raw quote payload
 * even when bid/ask are absent (e.g. volume-only REST backfill rows).
 */
export const extractBackendQuoteVolume = (payload: unknown): number | undefined => {
  return extractBackendQuoteVolumeFields(payload).volume;
};

// ----------------------------------------------------------------------------
// SECTION 6: FIND THE TIME OF THE PRICE
// Each time field has many possible names. This collects the value of each
// kind of time field, then lets quoteTimestamp.ts choose the most trusted
// one. If the message has no time at all, the fallback time is used.
// ----------------------------------------------------------------------------

const resolveTimestamp = (
  // The places to look inside the message.
  records: Record<string, unknown>[],

  // The time to use when the message has none (or null for "none").
  fallbackMs: number | null,

// The answer: the time (or null) and where it came from.
): { timestamp: number | null; timestampSource: NormalizedQuoteFeedUpdate['timestampSource'] } => {
  // Short-circuit in the exact priority order of `resolveQuoteTickTimestamp`:
  //   1. Explicit ms quote/LP timestamps (`TIMESTAMP_MS_KEYS`, `TIME_MS_KEYS`)
  //   2. General quote timestamps (`TIMESTAMP_KEYS`, `TIME_KEYS`, `SHORT_TIME_KEYS`)
  //   3. Immutable bridge/hub ingest timestamps (`INGEST_TIME_MS_KEYS`, `INGEST_TIME_KEYS`)
  //   4. Last-tick metadata and server/publish clocks (`LAST_TICK_AT_KEYS`, `SERVER_TIME_MS_KEYS`, `SERVER_TIME_KEYS`)
  // Avoids evaluating remaining key lists and allocating an intermediate payload object/array.
  const fromFeed =
    pickFirstTimestampValue(records, TIMESTAMP_MS_KEYS) ??
    pickFirstTimestampValue(records, TIME_MS_KEYS) ??
    pickFirstTimestampValue(records, TIMESTAMP_KEYS) ??
    pickFirstTimestampValue(records, TIME_KEYS) ??
    pickFirstTimestampValue(records, SHORT_TIME_KEYS) ??
    pickFirstTimestampValue(records, INGEST_TIME_MS_KEYS) ??
    pickFirstTimestampValue(records, INGEST_TIME_KEYS) ??
    pickFirstTimestampValue(records, LAST_TICK_AT_KEYS) ??
    pickFirstTimestampValue(records, SERVER_TIME_MS_KEYS) ??
    pickFirstTimestampValue(records, SERVER_TIME_KEYS);

  // The message had a usable time: use it and say it came from the feed.
  if (fromFeed !== undefined) {
    return { timestamp: fromFeed, timestampSource: 'feed' };
  }

  // No time in the message: use fallbackMs directly (matching resolveQuoteTickTimestamp({}, fallbackMs)).
  return fallbackMs === null
    ? { timestamp: null, timestampSource: 'missing' }
    : { timestamp: fallbackMs, timestampSource: 'received_at' };
};

// ----------------------------------------------------------------------------
// SECTION 7: THE MAIN FUNCTION - CLEAN ONE PRICE MESSAGE
// ----------------------------------------------------------------------------

// Zero-allocation fast-path for flat canonical broker ticks carrying only canonical
// keys (`symbol`, `bid`, `ask`, `timestamp`, `volume`, `open`, `high`, `low`,
// `close`, `change`, `change_pct`, `spread`, `digits`). Returns `null` whenever
// any non-canonical alias or nested container key is present so the full normalizer
// handles all ~160 legacy aliases with identical precedence.
const tryNormalizeCanonicalFlatTick = (
  input: Record<string, unknown>,
  fallbackTimestampMs: number | null,
): QuoteTickNormalizationResult | null => {
  if (!isPresentFieldValue(input.symbol)) {
    return null;
  }

  for (const key in input) {
    if (!CANONICAL_TICK_FAST_PATH_KEYS.has(key)) {
      return null;
    }
  }

  const rawSymbol = normalizeQuoteSymbolKey(String(input.symbol));
  const symbol = normalizeSymbol(rawSymbol);
  if (!symbol) {
    return { ok: false, reason: 'missing_symbol', rawKeys: Object.keys(input) };
  }

  if (input.has_quote === false || input.hasQuote === false) {
    return { ok: false, reason: 'no_quote', rawKeys: Object.keys(input) };
  }

  const bid = toFinitePrice(input.bid);
  const ask = toFinitePrice(input.ask);
  if (bid === null || ask === null || ask < bid) {
    return { ok: false, reason: 'missing_bid_ask', rawKeys: Object.keys(input) };
  }

  const rawClose = input.close;
  const last = isPresentFieldValue(rawClose) ? (toFinitePrice(rawClose) ?? undefined) : undefined;

  const rawOpen = input.open;
  const dailyOpen = isPresentFieldValue(rawOpen) ? toFiniteOptionalNumber(rawOpen) : undefined;

  const rawHigh = input.high;
  const high = isPresentFieldValue(rawHigh) ? toPositiveOptionalNumber(rawHigh) : undefined;

  const rawLow = input.low;
  const low = isPresentFieldValue(rawLow) ? toPositiveOptionalNumber(rawLow) : undefined;

  const rawChangePct = input.change_pct;
  const changePct = isPresentFieldValue(rawChangePct) ? toFiniteOptionalNumber(rawChangePct) : undefined;

  const rawChange = input.change;
  const dailyChange = isPresentFieldValue(rawChange) ? toFiniteOptionalNumber(rawChange) : undefined;

  const rawSpread = input.spread;
  const spread = isPresentFieldValue(rawSpread) ? toFiniteOptionalNumber(rawSpread) : undefined;

  const rawVolume = input.volume;
  const volume = isPresentFieldValue(rawVolume) ? toNonNegativeOptionalNumber(rawVolume) : undefined;

  const rawDigits = input.digits;
  const digits = isPresentFieldValue(rawDigits) ? toFiniteOptionalNumber(rawDigits) : undefined;

  const rawTimestamp = input.timestamp;
  const coercedTimestamp =
    rawTimestamp !== undefined && rawTimestamp !== null && rawTimestamp !== 0 && rawTimestamp !== ''
      ? coerceQuoteTimestampCandidate(rawTimestamp)
      : null;

  const timestamp = coercedTimestamp !== null ? coercedTimestamp : fallbackTimestampMs;
  const timestampSource: NormalizedQuoteFeedUpdate['timestampSource'] =
    coercedTimestamp !== null
      ? 'feed'
      : fallbackTimestampMs === null
        ? 'missing'
        : 'received_at';

  // Preserve identical property layout to the general path so Hermes retains one monomorphic hidden class.
  const update: NormalizedQuoteFeedUpdate = {
    symbol,
    rawSymbol,
    bid,
    ask,
    last,
    open: dailyOpen,
    dailyOpen,
    previousClose: undefined,
    high,
    low,
    changePct,
    spread,
    volume,
    digits,
    point: undefined,
    tickSize: undefined,
    sequence: undefined,
    tickId: undefined,
    source: undefined,
    authority: undefined,
    stale: undefined,
    degraded: undefined,
    tradable: undefined,
    ageMs: undefined,
    ageSec: undefined,
    timestamp,
    timestampSource,
    rawKeys: EMPTY_RAW_KEYS,
  };

  if (dailyChange !== undefined) {
    update.dailyChange = dailyChange;
  }

  return {
    ok: true,
    update,
  };
};

export const normalizeQuoteTickPayload = (
  // The raw message (any type, because we do not trust what arrives).
  payload: unknown,

  // The time to use when the message has no time of its own, normally the
  // time we received it. Null (the default) means "do not invent a time".
  fallbackTimestampMs: number | null = null,
): QuoteTickNormalizationResult => {
  // Step 1: the message must be a plain object.
  const input = asRecord(payload);

  // It is not: fail with "missing payload" (and no field names to report).
  if (!input) {
    return { ok: false, reason: 'missing_payload', rawKeys: [] };
  }

  // Fast-path: flat canonical broker ticks bypass the ~160 legacy alias lookups with zero allocations.
  const fastResult = tryNormalizeCanonicalFlatTick(input, fallbackTimestampMs);
  if (fastResult !== null) {
    return fastResult;
  }

  // Step 2: all the places inside the message where fields may be.
  const records = getCandidateRecords(input);
  try {
    // Step 3: find the symbol. First from a symbol field...
    const explicitSymbol = pickFirstValue(records, SYMBOL_KEYS);

    // ...and only fall back to a channel name when no symbol field is present.
    const channelSymbol = explicitSymbol !== undefined
      ? ''
      : extractSymbolFromChannel(pickFirstValue(records, CHANNEL_KEYS));

    // Use the symbol field when it exists, else the channel symbol. Turn it
    // into text and clean it (trim, upper case, no slash or space).
    const rawSymbol = normalizeQuoteSymbolKey(String(explicitSymbol ?? channelSymbol ?? ''));

    // The app's standard key for this symbol.
    const symbol = normalizeSymbol(rawSymbol);

    // No symbol at all: we cannot know whose price this is. Fail.
    if (!symbol) {
      return { ok: false, reason: 'missing_symbol', rawKeys: Object.keys(input) };
    }

    // Step 4: the server says it has no price for this symbol (in either
    // spelling of that field). This is a normal case, not a broken message.
    // Snapshot entries for unknown/unquoted symbols carry has_quote:false and no
    // bid/ask. They are expected, so report them apart from malformed ticks.
    if (input.has_quote === false || input.hasQuote === false) {
      return { ok: false, reason: 'no_quote', rawKeys: Object.keys(input) };
    }

    // Step 5: read the sell price (a positive number, or null).
    const bid = toFinitePrice(pickFirstValue(records, BID_KEYS));

    // Read the raw buy price value...
    const rawAsk = pickFirstValue(records, ASK_KEYS);

    // ...and turn it into a positive number (or null).
    const ask = toFinitePrice(rawAsk);

    // Both prices are needed, and the buy price can never be below the sell
    // price. A price like that would be wrong on screen and in trading. Fail.
    if (bid === null || ask === null || ask < bid) {
      return { ok: false, reason: 'missing_bid_ask', rawKeys: Object.keys(input) };
    }

    // Step 6: the optional facts.
    // The last traded price (a positive number), or undefined.
    const last = toFinitePrice(pickFirstValue(records, LAST_KEYS)) ?? undefined;

    // For the daily facts also look inside the session objects.
    const metricRecords = withSessionRecords(records);

    // Today's first price (any real number).
    const dailyOpen = toFiniteOptionalNumber(pickFirstValue(metricRecords, OPEN_KEYS));

    // Yesterday's last price (only when known, so zero is dropped).
    const previousClose = toKnownPreviousClose(pickFirstValue(metricRecords, PREVIOUS_CLOSE_KEYS));

    // /ws/feed has no top-level high/low: daily extremes come from
    // session.high_bid / session.low_bid, reached through metricRecords.
    // Today's highest and lowest price (above zero only), plus side-specific extremes and 24h range.
    const bidHigh = toPositiveOptionalNumber(pickFirstValue(metricRecords, BID_HIGH_KEYS));
    const bidLow = toPositiveOptionalNumber(pickFirstValue(metricRecords, BID_LOW_KEYS));
    const askHigh = toPositiveOptionalNumber(pickFirstValue(metricRecords, ASK_HIGH_KEYS));
    const askLow = toPositiveOptionalNumber(pickFirstValue(metricRecords, ASK_LOW_KEYS));
    const high24h = toPositiveOptionalNumber(pickFirstValue(metricRecords, HIGH_24H_KEYS));
    const low24h = toPositiveOptionalNumber(pickFirstValue(metricRecords, LOW_24H_KEYS));
    const high = toPositiveOptionalNumber(pickFirstValue(metricRecords, HIGH_KEYS)) ?? high24h;
    const low = toPositiveOptionalNumber(pickFirstValue(metricRecords, LOW_KEYS)) ?? low24h;

    // Today's change in percent and absolute change (may be negative).
    const changePct = toFiniteOptionalNumber(pickFirstValue(metricRecords, CHANGE_KEYS));
    const dailyChange = toFiniteOptionalNumber(pickFirstValue(metricRecords, DAILY_CHANGE_KEYS));

    // Top-of-book bid/ask volume (zero or more).
    const bidVolume = toNonNegativeOptionalNumber(pickFirstValue(metricRecords, BID_VOLUME_KEYS));
    const askVolume = toNonNegativeOptionalNumber(pickFirstValue(metricRecords, ASK_VOLUME_KEYS));

    // The spread as sent by the server.
    const spread = toFiniteOptionalNumber(pickFirstValue(metricRecords, SPREAD_KEYS));

    // The volume fields (zero or more).
    // Backend volume/tick_volume/real_volume may be absent, but should never be negative.
    const volumeFields = pickPreferredVolumeFields(metricRecords);
    const volume = volumeFields.volume;

    // The number of decimals of a price.
    const digits = toFiniteOptionalNumber(pickFirstValue(metricRecords, DIGITS_KEYS));

    // The smallest price step and the smallest allowed price move (above zero).
    const point = toPositiveOptionalNumber(pickFirstValue(metricRecords, POINT_KEYS));
    const tickSize = toPositiveOptionalNumber(pickFirstValue(metricRecords, TICK_SIZE_KEYS));

    // The tick counter (a number when safe, else text).
    const sequence = parseQuoteSequence(pickFirstValue(metricRecords, SEQUENCE_KEYS));

    // Text facts: market state, tick id, price provider, trusted owner, and backend stale/state reason.
    const marketState = toCleanString(pickFirstValue(metricRecords, MARKET_STATE_KEYS));
    const tickId = toCleanString(pickFirstValue(metricRecords, TICK_ID_KEYS));
    const source = toCleanString(pickFirstValue(metricRecords, SOURCE_KEYS));
    const authority = toCleanString(pickFirstValue(metricRecords, AUTHORITY_KEYS));
    const staleReason = toCleanString(pickFirstValue(metricRecords, STALE_REASON_KEYS));

    // Monotonic backend source revision (positive safe integer; 0 means unset/unmanaged in Go omitempty).
    const rawSourceRevision = toPositiveOptionalNumber(pickFirstValue(metricRecords, SOURCE_REVISION_KEYS));
    const sourceRevision =
      rawSourceRevision !== undefined && Number.isSafeInteger(rawSourceRevision)
        ? rawSourceRevision
        : undefined;

    // Yes/no facts from the backend response:
    // - `stale` falls back to `!fresh` when the backend sends `fresh` without `stale`.
    // - `source_mismatch: true` always forces `tradable: false` (matching `feed_hub.go` & `feed_snapshot.go`).
    const explicitStale = toOptionalBoolean(pickFirstValue(metricRecords, STALE_KEYS));
    const fresh = toOptionalBoolean(pickFirstValue(metricRecords, FRESH_KEYS));
    const stale = explicitStale !== undefined ? explicitStale : fresh !== undefined ? !fresh : undefined;

    // Is the price incomplete?
    const degraded = toOptionalBoolean(pickFirstValue(metricRecords, DEGRADED_KEYS));

    // Did the backend report a source authority mismatch?
    const sourceMismatch = toOptionalBoolean(pickFirstValue(metricRecords, SOURCE_MISMATCH_KEYS));

    // May the price be used to trade?
    const explicitTradable = toOptionalBoolean(pickFirstValue(metricRecords, TRADABLE_KEYS));
    const tradable = sourceMismatch === true ? false : explicitTradable;

    // How old the server says the price is, in ms and in seconds (zero or more).
    const ageMs = toNonNegativeOptionalNumber(pickFirstValue(metricRecords, AGE_MS_KEYS));
    const ageSec = toNonNegativeOptionalNumber(pickFirstValue(metricRecords, AGE_SEC_KEYS));

    // Step 7: the price time and where it came from. Only the normal places
    // are searched here, not the session objects (a session time is not the
    // time of this price).
    const resolvedTimestamp = resolveTimestamp(records, fallbackTimestampMs);

    // Step 8: return the clean update using direct property writes (no conditional spreads).
    const update: NormalizedQuoteFeedUpdate = {
      symbol,
      rawSymbol,
      bid,
      ask,
      last,
      open: dailyOpen,
      dailyOpen,
      previousClose,
      high,
      low,
      changePct,
      spread,
      volume,
      digits,
      point,
      tickSize,
      sequence,
      tickId,
      source,
      authority,
      stale,
      degraded,
      tradable,
      ageMs,
      ageSec,
      timestamp: resolvedTimestamp.timestamp,
      timestampSource: resolvedTimestamp.timestampSource,
      rawKeys: EMPTY_RAW_KEYS,
    };

    if (bidHigh !== undefined) update.bidHigh = bidHigh;
    if (bidLow !== undefined) update.bidLow = bidLow;
    if (askHigh !== undefined) update.askHigh = askHigh;
    if (askLow !== undefined) update.askLow = askLow;
    if (high24h !== undefined) update.high24h = high24h;
    if (low24h !== undefined) update.low24h = low24h;
    if (dailyChange !== undefined) update.dailyChange = dailyChange;
    if (volumeFields.tickVolume !== undefined) update.tickVolume = volumeFields.tickVolume;
    if (volumeFields.realVolume !== undefined) update.realVolume = volumeFields.realVolume;
    if (bidVolume !== undefined) update.bidVolume = bidVolume;
    if (askVolume !== undefined) update.askVolume = askVolume;
    if (marketState !== undefined) update.marketState = marketState;
    if (sourceRevision !== undefined) update.sourceRevision = sourceRevision;
    if (sourceMismatch !== undefined) update.sourceMismatch = sourceMismatch;
    if (staleReason !== undefined) update.staleReason = staleReason;

    return {
      ok: true,
      update,
    };
  } finally {
    if (records === SINGLE_CANDIDATE_RECORDS) {
      releaseSingleCandidateRecord();
    }
  }
};
