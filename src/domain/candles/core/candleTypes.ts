// ============================================================================
// FILE: src/domain/candles/core/candleTypes.ts
// WHAT THIS FILE DOES:
//   Defines the core TypeScript types for the candlestick domain pipeline:
//   supported `Timeframe` codes, the canonical `Candle` OHLCV shape (with
//   `time` in Unix seconds), internal `MutableCandle` and `LiveCandle` shapes,
//   untrusted `RawCandle` wire payloads, `CandleStreamKey`, and
//   `CandleStreamState`.
// ============================================================================

// Union of all canonical chart timeframe identifiers supported by the app (21 standard MT5/RTX5 timeframes).
export type Timeframe =
  // 1-minute bars.
  | 'M1'

  // 2-minute bars.
  | 'M2'

  // 3-minute bars.
  | 'M3'

  // 4-minute bars.
  | 'M4'

  // 5-minute bars.
  | 'M5'

  // 6-minute bars.
  | 'M6'

  // 10-minute bars.
  | 'M10'

  // 12-minute bars.
  | 'M12'

  // 15-minute bars.
  | 'M15'

  // 20-minute bars.
  | 'M20'

  // 30-minute bars.
  | 'M30'

  // 1-hour bars.
  | 'H1'

  // 2-hour bars.
  | 'H2'

  // 3-hour bars.
  | 'H3'

  // 4-hour bars.
  | 'H4'

  // 6-hour bars.
  | 'H6'

  // 8-hour bars.
  | 'H8'

  // 12-hour bars.
  | 'H12'

  // 1-day (UTC daily) bars.
  | 'D1'

  // 1-week (Monday-anchored UTC weekly) bars.
  | 'W1'

  // 1-month (1st-of-month UTC monthly; alias MN1) bars.
  | 'MN';

/**
 * Canonical frontend candle shape.
 *
 * `time` is always Unix seconds at the candle bucket start. Backend payloads
 * may arrive in seconds, milliseconds, microseconds, nanoseconds, or ISO date
 * strings, but they are normalized before entering the chart pipeline.
 */
export type Candle = {
  // Bucket start timestamp in Unix seconds (strictly positive finite number).
  time: number;

  // Opening price of the timeframe bucket.
  open: number;

  // Highest price reached during the timeframe bucket (`high >= max(open, close, low)`).
  high: number;

  // Lowest price reached during the timeframe bucket (`low <= min(open, close, high)`).
  low: number;

  // Latest or final closing price of the timeframe bucket.
  close: number;

  // Non-negative tick or trade volume accumulated during the timeframe bucket.
  volume: number;

  // Optional tick volume count accumulated during the timeframe bucket.
  tickVolume?: number;

  // Optional exchange/real volume accumulated during the timeframe bucket.
  realVolume?: number;

  // Optional boolean flag indicating whether this candle bucket is finalized/closed.
  closed?: boolean;
};

// Extended internal candle record used by the live aggregator and series merger to track update timestamps and provenance.
export type MutableCandle = Candle & {
  // Epoch timestamp when this bucket was first created in the local aggregator.
  firstUpdateTime?: number;

  // Epoch timestamp of the most recent update (either backend candle or quote tick) applied to this bucket.
  lastUpdateTime?: number;

  // Epoch timestamp of the most recent authoritative backend candle frame applied to this bucket.
  lastBackendUpdateTime?: number;

  // Epoch timestamp of the most recent live quote tick used to extend this active bucket.
  lastQuoteTime?: number;

  // Provenance tag distinguishing authoritative REST history from live WebSocket candles.
  source?: 'history' | 'live_candle';

  // True when the bucket is finalized/closed; false while still forming.
  closed?: boolean;
};

// Normalized incoming live candle frame from a WebSocket stream before merging into a series map.
export type LiveCandle = Candle & {
  // Optional normalized symbol identifier carried on the wire frame (e.g., `'EURUSD'`).
  symbol?: string;

  // Optional timeframe string carried on the wire frame (e.g., `'M1'`, `'1m'`).
  timeframe?: string;

  // Optional upstream event timestamp in Unix seconds.
  updateTime?: number;

  // Optional boolean flag indicating whether the backend marked this candle as closed.
  closed?: boolean;
};

// Untrusted raw JSON object record received from REST or WebSocket endpoints prior to field normalization.
export type RawCandle = Record<string, unknown>;

// Composite key (`"${SYMBOL}:${Timeframe}"`, e.g. `'EURUSD:M1'`) uniquely identifying a symbol+timeframe stream.
export type CandleStreamKey = `${string}:${Timeframe}`;

// Complete state snapshot published by `liveCandleStream` for a subscribed `Symbol:Timeframe` stream.
export type CandleStreamState = {
  // Normalized uppercase symbol name (e.g., `'EURUSD'`).
  symbol: string;

  // Canonical timeframe code (e.g., `'M1'`, `'H1'`).
  timeframe: Timeframe;

  // Composite key (`"${symbol}:${timeframe}"`) for this stream entry.
  streamKey: CandleStreamKey;

  // Monotonically increasing request counter used to discard stale async REST history responses.
  requestId: number;

  // Current merged, sorted, and sanitized array of `Candle` bars ready for chart consumption.
  candles: Candle[];

  // True while an initial or paginated REST history load is in flight.
  loading: boolean;

  // Human-readable error message if the most recent history load failed, or `null`.
  error: string | null;

  // True when the underlying real-time WebSocket candle/quote feed is connected.
  isLiveConnected: boolean;

  // Epoch millisecond timestamp of the most recent candle commit, or `null` if never updated.
  lastUpdateTime: number | null;

  // True if `candles` was initially populated from the local memory or AsyncStorage cache before REST finished.
  seededFromCache: boolean;
};
