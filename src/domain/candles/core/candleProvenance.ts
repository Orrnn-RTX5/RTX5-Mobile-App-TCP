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
 * Applies `markTrustedHistoryCandle` across a whole array of candles in a single
 * pass, filtering out any live or unclosed candles, deduplicating/sorting once,
 * and normalizing the timeframe only once per series.
 */
export const markTrustedHistorySeries = (
  candles: Candle[],
  timeframe: string,
  priceBasis: CandlePriceBasis,
): TrustedHistoryCandle[] => {
  if (candles.length === 0) {
    return [];
  }

  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const filtered: Candle[] = [];
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    const record = candle as Record<string, unknown>;
    if (record.source !== 'live' && record.source !== 'live_candle' && record.closed !== false) {
      filtered.push(candle);
    }
  }

  const ordered = sortAndDedupeCandles(filtered);
  const result: TrustedHistoryCandle[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const candle = ordered[i];
    if (!isStructurallyValidCandle(candle) || !isBucketAlignedCandle(candle, normalizedTimeframe)) {
      continue;
    }
    result.push({
      ...candle,
      source: 'rest',
      closed: true,
      priceBasis,
      serverTimeframe: normalizedTimeframe,
    });
  }

  return result;
};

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
 * Separates a raw array of fetched REST candles into two distinct groups in a
 * single fused pass (avoiding 3× validate/sort/clone per bar):
 * 1. Fully closed historical candles (trusted, sorted, deduped, bucket-aligned).
 * 2. The single active, still-forming candle at the tip of the series (if present).
 */
export const splitRestHistoryCandles = (
  candles: Candle[],
  timeframe: string,
  priceBasis: CandlePriceBasis,
): { closedHistory: TrustedHistoryCandle[]; currentCandle: Candle | null } => {
  if (candles.length === 0) {
    return { closedHistory: [], currentCandle: null };
  }

  // Normalize timeframe once for the entire batch.
  const normalizedTimeframe = normalizeTimeframe(timeframe);

  // Filter structurally valid candles and detect if already sorted non-decreasingly.
  const validCandles: Candle[] = [];
  let isSorted = true;
  let prevTime = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    if (!isStructurallyValidCandle(candle)) {
      continue;
    }
    if (candle.time < prevTime) {
      isSorted = false;
    }
    prevTime = candle.time;
    validCandles.push(candle);
  }

  if (!isSorted) {
    validCandles.sort((left, right) => left.time - right.time);
  }

  const closedRaw: Candle[] = [];
  let hasClosedDuplicates = false;
  let lastClosedTime = Number.NEGATIVE_INFINITY;
  let currentCandle: Candle | null = null;
  const lastIndex = validCandles.length - 1;

  for (let index = 0; index <= lastIndex; index += 1) {
    const candle = validCandles[index];
    const record = candle as Record<string, unknown>;
    const explicitClosed = getExplicitClosedFlag(candle);
    const isLiveSource = record.source === 'live' || record.source === 'live_candle';
    const shouldTreatAsClosed =
      !isLiveSource &&
      (explicitClosed === true || (explicitClosed === null && index !== lastIndex));

    if (!shouldTreatAsClosed) {
      currentCandle = candle;
      continue;
    }

    if (!isBucketAlignedCandle(candle, normalizedTimeframe)) {
      continue;
    }

    if (candle.time <= lastClosedTime) {
      hasClosedDuplicates = true;
    }
    lastClosedTime = candle.time;
    closedRaw.push(candle);
  }

  // Fast path: already strictly sorted & unique closed history — stamp once directly.
  if (!hasClosedDuplicates) {
    const closedHistory = new Array<TrustedHistoryCandle>(closedRaw.length);
    for (let i = 0; i < closedRaw.length; i += 1) {
      closedHistory[i] = {
        ...closedRaw[i],
        source: 'rest',
        closed: true,
        priceBasis,
        serverTimeframe: normalizedTimeframe,
      };
    }
    return { closedHistory, currentCandle };
  }

  // Duplicate timestamps present: merge coherent duplicates via sortAndDedupeCandles once, then stamp once.
  const dedupedClosed = sortAndDedupeCandles(closedRaw);
  const closedHistory = new Array<TrustedHistoryCandle>(dedupedClosed.length);
  for (let i = 0; i < dedupedClosed.length; i += 1) {
    closedHistory[i] = {
      ...dedupedClosed[i],
      source: 'rest',
      closed: true,
      priceBasis,
      serverTimeframe: normalizedTimeframe,
    };
  }

  return { closedHistory, currentCandle };
};
