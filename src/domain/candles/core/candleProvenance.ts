// ============================================================================
// FILE: src/domain/candles/core/candleProvenance.ts
// WHAT THIS FILE DOES:
//   Defines candle provenance types (`CandlePriceBasis`, `TrustedHistoryCandle`,
//   `RestHistorySeedCandles`) and pure functions that classify, validate,
//   stamp, strip, and split authoritative REST history candles vs. live/forming
//   candles so live WebSocket ticks can never corrupt closed historical bars.
// ============================================================================

// Import structural validation, bucket alignment, timeframe normalization, and deduplicating sort helpers.
import {
  isBucketAlignedCandle,
  isStructurallyValidCandle,
  normalizeTimeframe,
  sortAndDedupeCandles,
} from './candles';

// Import boolean closed-flag coercion and public OHLCV projection helpers.
import { coerceClosedFlag, toPublicCandle } from './candleUtils';

// Import the canonical `Candle` type.
import type { Candle } from '../../../state/tradingState';

/** Represents the exact price line used to build a candle (e.g. tracking the bid vs ask price). */
export type CandlePriceBasis = 'bid' | 'ask' | 'mid' | 'last';

/** 
 * A specialized type representing a candle that has been fully closed and retrieved 
 * from the authoritative REST backend. We trust this candle entirely and do not 
 * modify it with live data.
 */
export type TrustedHistoryCandle = Candle & {
  // Marks this bar as originating from the authoritative REST history endpoint.
  source: 'rest';

  // Marks this bar as permanently closed and immutable by live quote/candle ticks.
  closed: true;

  // Records which price basis ('bid' | 'ask' | 'mid' | 'last') built this bar.
  priceBasis: CandlePriceBasis;

  // Records the normalized timeframe string (e.g., 'M1', 'H1', 'D1') validated for this bar.
  serverTimeframe: string;

  // Optional client epoch-millisecond timestamp recording when the REST snapshot was received.
  receivedAtMs?: number;
};

// Exhaustive tuple of valid `CandlePriceBasis` values used for runtime validation.
export const CANDLE_PRICE_BASIS_VALUES: readonly CandlePriceBasis[] = ['bid', 'ask', 'mid', 'last'];

/** Validates and standardizes a raw price basis string. */
export const normalizeCandlePriceBasis = (value: unknown): CandlePriceBasis | null => {
  // Reject non-string inputs immediately.
  if (typeof value !== 'string') {
    return null;
  }

  // Trim whitespace and lowercase before checking membership in `CANDLE_PRICE_BASIS_VALUES`.
  const normalized = value.trim().toLowerCase();

  return CANDLE_PRICE_BASIS_VALUES.includes(normalized as CandlePriceBasis)
    ? (normalized as CandlePriceBasis)
    : null;
};

// Reads the configured candle price basis from `EXPO_PUBLIC_CANDLE_PRICE_BASIS`, defaulting to `'bid'`.
export const getConfiguredCandlePriceBasis = (): CandlePriceBasis =>
  normalizeCandlePriceBasis(process.env.EXPO_PUBLIC_CANDLE_PRICE_BASIS) ?? 'bid';

/** 
 * Safely extracts a boolean "closed" flag from various possible backend/JSON representations
 * (e.g., '1', 'true', 'closed', etc.).
 */
export const getExplicitClosedFlag = (input: unknown): boolean | null => {
  // Return `null` if `input` is null, undefined, or not an object.
  if (!input || typeof input !== 'object') {
    return null;
  }

  // Check common backend property aliases for bar completion in priority order.
  const record = input as Record<string, unknown>;

  return (
    coerceClosedFlag(record.closed) ??
    coerceClosedFlag(record.isClosed) ??
    coerceClosedFlag(record.complete) ??
    coerceClosedFlag(record.completed) ??
    coerceClosedFlag(record.final) ??
    coerceClosedFlag(record.isFinal) ??
    null
  );
};

/** Type guard to check if a generic Candle has the exact footprint of a TrustedHistoryCandle. */
export const isTrustedHistoryCandle = (candle: Candle): candle is TrustedHistoryCandle => {
  // Cast to generic record to inspect provenance properties alongside structural OHLC validity.
  const record = candle as Record<string, unknown>;
  return record.source === 'rest' && record.closed === true && isStructurallyValidCandle(candle);
};

/**
 * Validates a candle and strictly annotates it as a TrustedHistoryCandle.
 * If the candle is invalid or not aligned to the timeframe bucket, returns null.
 */
export const markTrustedHistoryCandle = (
  candle: Candle,
  timeframe: string,
  priceBasis: CandlePriceBasis,
): TrustedHistoryCandle | null => {
  // Normalize the target timeframe code (e.g., `'1m'` -> `'M1'`).
  const normalizedTimeframe = normalizeTimeframe(timeframe);

  // Reject the candle if its OHLC geometry is invalid or its timestamp is not aligned to a bucket boundary.
  if (!isStructurallyValidCandle(candle) || !isBucketAlignedCandle(candle, normalizedTimeframe)) {
    return null;
  }

  // Return a new `TrustedHistoryCandle` stamped with REST provenance metadata.
  return {
    ...candle,
    source: 'rest',
    closed: true,
    priceBasis,
    serverTimeframe: normalizedTimeframe,
  };
};

/** 
 * Applies `markTrustedHistoryCandle` across a whole array of candles,
 * filtering out any live or unclosed candles.
 */
export const markTrustedHistorySeries = (
  candles: Candle[],
  timeframe: string,
  priceBasis: CandlePriceBasis,
): TrustedHistoryCandle[] =>
  // First exclude any bar tagged as `'live'` / `'live_candle'` or explicitly `closed: false`, then sort and deduplicate by time.
  sortAndDedupeCandles(
    candles.filter((candle) => {
      const record = candle as Record<string, unknown>;
      return record.source !== 'live' && record.source !== 'live_candle' && record.closed !== false;
    }),
  )

    // Stamp each remaining valid, bucket-aligned bar as a `TrustedHistoryCandle`.
    .map((candle) => markTrustedHistoryCandle(candle, timeframe, priceBasis))

    // Drop any bar that failed structural or bucket-alignment validation (`null`).
    .filter((candle): candle is TrustedHistoryCandle => candle !== null);

/** Removes all internal tracking metadata from a candle, leaving only pure OHLCV data. */
export const stripCandleProvenance = (candle: Candle): Candle => toPublicCandle(candle);

/** Represents the initial batch of historical data used to boot up a chart. */
export type RestHistorySeedCandles = {
  /** The full combined array of history candles. */
  candles: Candle[];

  /** The timestamp of the most recent FULLY CLOSED candle in history. */
  closedHistoryLastTime: number | null;

  /** The timestamp of the currently active, still-forming candle (if provided by REST). */
  currentCandleTime: number | null;
};

/**
 * Assembles a structured `RestHistorySeedCandles` object from arrays of closed and forming candles.
 * Deduplicates and strips provenance metadata.
 */
export const buildRestHistorySeedCandles = (
  closedHistory: readonly Candle[],
  currentCandle: Candle | null | undefined,
): RestHistorySeedCandles => {
  // Filter closed history to structurally valid bars, strip internal provenance fields, and sort/deduplicate by timestamp.
  const safeClosedHistory = sortAndDedupeCandles(
    closedHistory
      .filter(isStructurallyValidCandle)
      .map(stripCandleProvenance),
  );

  // Validate and strip provenance from the optional forming `currentCandle`.
  const safeCurrentCandle = currentCandle && isStructurallyValidCandle(currentCandle)
    ? stripCandleProvenance(currentCandle)
    : null;

  // Combine closed history with `safeCurrentCandle` (if present) and sort/deduplicate into a single contiguous array.
  const candles = sortAndDedupeCandles([
    ...safeClosedHistory,
    ...(safeCurrentCandle ? [safeCurrentCandle] : []),
  ]);

  // Return the combined series along with the boundary timestamps for closed history and the forming bar.
  return {
    candles,
    closedHistoryLastTime: safeClosedHistory[safeClosedHistory.length - 1]?.time ?? null,
    currentCandleTime: safeCurrentCandle?.time ?? null,
  };
};

/**
 * Separates a raw array of fetched REST candles into two distinct groups:
 * 1. Fully closed historical candles (trusted).
 * 2. The single active, still-forming candle at the tip of the series (if present).
 */
export const splitRestHistoryCandles = (
  candles: Candle[],
  timeframe: string,
  priceBasis: CandlePriceBasis,
): { closedHistory: TrustedHistoryCandle[]; currentCandle: Candle | null } => {
  // Keep only structurally valid candles and sort them in ascending chronological order (`left.time - right.time`).
  const normalizedCandles = candles
    .filter(isStructurallyValidCandle)
    .sort((left, right) => left.time - right.time);

  // Accumulator for validated closed history bars.
  const closedHistory: TrustedHistoryCandle[] = [];

  // Holder for the latest forming/unclosed candle (if any).
  let currentCandle: Candle | null = null;

  // Inspect each sorted candle in chronological order.
  for (let index = 0; index < normalizedCandles.length; index += 1) {
    const candle = normalizedCandles[index];
    const record = candle as Record<string, unknown>;

    // Extract any explicit boolean `closed` flag from the candle object.
    const explicitClosed = getExplicitClosedFlag(candle);

    // Check whether this bar is the final (most recent) element in the sorted array.
    const isLast = index === normalizedCandles.length - 1;

    // Check whether this bar originated from a live stream rather than REST history.
    const isLiveSource = record.source === 'live' || record.source === 'live_candle';

    // Treat the bar as closed if it is not from a live source AND either:
    //   - it explicitly declares `closed === true`, OR
    //   - it has no explicit closed flag (`null`) and is NOT the final bar in the array.
    const shouldTreatAsClosed =
      !isLiveSource &&
      (explicitClosed === true || (explicitClosed === null && !isLast));

    // If the bar is forming/live/unclosed, assign it to `currentCandle` and skip adding it to `closedHistory`.
    if (!shouldTreatAsClosed) {
      currentCandle = candle;
      continue;
    }

    // Validate bucket alignment and stamp the closed bar as a `TrustedHistoryCandle`.
    const trusted = markTrustedHistoryCandle(candle, timeframe, priceBasis);
    if (trusted) {
      closedHistory.push(trusted);
    }
  }

  // Return the deduplicated trusted closed history array and the isolated `currentCandle`.
  return {
    closedHistory: markTrustedHistorySeries(closedHistory, timeframe, priceBasis),
    currentCandle,
  };
};
