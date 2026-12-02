// ============================================================================
// FILE: src/domain/candles/core/candles.ts
// WHAT THIS FILE DOES:
//   Central facade and domain logic module for candlestick time-bucket math,
//   incoming WebSocket/REST payload extraction, series normalization, bootstrap
//   seed trustworthiness/recency checks, gap detection, and merging REST
//   history with live forming candles.
// ============================================================================

// Import single-candle and array normalization helpers from the normalization layer.
import {
  normalizeHistoryCandle,
  normalizeHistoryCandles,
  normalizeLiveCandle,
} from '../normalization/candleNormalizer';

// Import map-based candle series merging and deduplicating sort utilities.
import {
  createCandleMap,
  materializeCandleMap,
  mergeCandleByTimestamp,
  mergeCandleIntoMap,
  mergeHistoryAndLiveMaps,
  sortAndDedupeCandles as canonicalSortAndDedupeCandles,
} from '../series/candleSeriesMerger';

// Import geometric candle validators and development diagnostic loggers.
import {
  type CandleValidationContext,
  logCandleSeriesDiagnosticsInDevelopment,
  validateCandle,
  validateCandles,
} from './candleValidator';

// Import timeframe constants, alias normalizers, and UTC bucket boundary calculators.
import {
  CANDLE_HISTORY_TIMEFRAMES,
  BRIDGE_CANDLE_TIMEFRAMES,
  type BridgeCandleTimeframe,
  canAggregateTimeframe,
  computeBaseAggregationFetchCount,
  createCandleStreamKey,
  getBaseAggregationTimeframe,
  getBucketGapCount,
  getBucketStart,
  getExpectedNextCandleTime,
  getTimeframeSeconds,
  isCandleHistoryTimeframe,
  isSupportedTimeframe,
  normalizeCandleHistoryTimeframe,
  normalizeCandleHistoryTimeframeStrict,
  normalizeSymbol,
  normalizeTimeframe,
  normalizeTimeframeStrict,
  normalizeTimestampToSeconds,
  toBridgeCandleTf,
  toNativeRestCandleTf,
  toRestCandleTf,
  SUPPORTED_TIMEFRAMES,
} from './timeframeUtils';

// Import low-level volume parsing, binary candle decoding, and timeframe aggregation helpers.
import {
  aggregateCandlesToTimeframe,
  BINARY_CANDLE_RECORD_BYTES,
  decodeBinaryCandle64At,
  decodeBinaryCandles64,
  decodeRtx5RawBinaryCandles,
  extractCandleVolumeFields,
  resolveCandleVolumeFields,
} from './candleUtils';

// Import the canonical `Candle` type.
import type { Candle } from './candleTypes';

// Re-export core types and timeframe/validation utilities for downstream candle domain consumers.
export type { Candle } from './candleTypes';
export type { CandleValidationContext } from './candleValidator';

export {
  aggregateCandlesToTimeframe,
  BINARY_CANDLE_RECORD_BYTES,
  CANDLE_HISTORY_TIMEFRAMES,
  BRIDGE_CANDLE_TIMEFRAMES,
  type BridgeCandleTimeframe,
  canAggregateTimeframe,
  computeBaseAggregationFetchCount,
  createCandleStreamKey,
  decodeBinaryCandle64At,
  decodeBinaryCandles64,
  decodeRtx5RawBinaryCandles,
  extractCandleVolumeFields,
  getBaseAggregationTimeframe,
  getBucketGapCount,
  getExpectedNextCandleTime,
  getTimeframeSeconds,
  isCandleHistoryTimeframe,
  isSupportedTimeframe,
  normalizeCandleHistoryTimeframe,
  normalizeCandleHistoryTimeframeStrict,
  normalizeSymbol,
  normalizeTimeframe,
  normalizeTimeframeStrict,
  normalizeTimestampToSeconds,
  resolveCandleVolumeFields,
  toBridgeCandleTf,
  toNativeRestCandleTf,
  toRestCandleTf,
  logCandleSeriesDiagnosticsInDevelopment,
  SUPPORTED_TIMEFRAMES,
  validateCandles,
};

// Maximum number of candles retained in a single merged series in memory (2,500 bars).
export const MAX_CANDLE_SERIES_LENGTH = 2_500;

// Default limit requested when fetching a full candle history series (2,500 bars).
export const DEFAULT_CANDLE_HISTORY_LIMIT = MAX_CANDLE_SERIES_LENGTH;

// Minimum number of valid candles required to consider a cached series trustworthy for cold bootstrap (8 bars).
export const MIN_TRUSTED_BOOTSTRAP_CANDLE_COUNT = 8;

// Keep enough chart contexts in the authenticated runtime cache for a normal
// multi-symbol browsing session without retaining 60,000+ bars in Hermes RAM.
// The smaller persisted cap below remains intentionally separate.
export const MAX_CANDLE_CACHE_ENTRIES = 10;

// Maximum number of `Symbol.Timeframe` series persisted to AsyncStorage per session (8 entries).
export const MAX_PERSISTED_CANDLE_CACHE_ENTRIES = 8;

// Garbage-collection TTL in milliseconds for inactive TanStack Query candle history entries (60 seconds).
export const CANDLE_HISTORY_QUERY_GC_MS = 60_000;

// Number of daily (`D1`) candles fetched when computing daily change / high / low summaries (2 bars: yesterday + today).
export const LATEST_DAILY_CANDLE_HISTORY_LIMIT = 2;

/**
 * Represents the different types of WebSocket events that can arrive for a candle stream.
 * - 'full_sync': Replaces the entire series (e.g., initial load, timeframe change).
 * - 'replace_last': Overwrites the current active candle (standard live update).
 * - 'append': Adds a new closed candle and starts the next one.
 * - 'resync_required': Instructs the frontend to drop state and re-fetch from REST.
 */
export type CandleStreamEvent =
  | { type: 'full_sync'; symbol: string; tf: string; candles: Candle[]; reason: 'subscription_change' | 'history_seed' | 'resync' | 'historical_patch' }
  | { type: 'replace_last'; symbol: string; tf: string; candle: Candle }
  | { type: 'append'; symbol: string; tf: string; candle: Candle }
  | { type: 'resync_required'; symbol: string; tf: string; reason: string };

/**
 * A wrapper for a raw live candle payload that also tracks whether the backend
 * explicitly provided high/low boundaries, which affects how we merge it.
 */
export type NormalizedIncomingCandle = {
  // The validated and normalized `Candle` object.
  candle: Candle;

  // True if the raw payload explicitly included finite `high` AND `low` numbers (rather than synthesized from open/close).
  hasExplicitHighLow: boolean;
};

/** Snaps a raw Unix seconds timestamp to the start of its respective candle bucket. */
export const alignTimeToBucket = (timeInSeconds: number, timeframe: string): number =>
  // Delegate to `getBucketStart`, falling back to `Math.floor(timeInSeconds)` if `getBucketStart` returns `null`.
  getBucketStart(timeInSeconds, timeframe) ?? Math.floor(timeInSeconds);

/** Alias for alignTimeToBucket. The reference bucket argument is accepted by the public candle API. */
export const alignTimeToBucketWithReference = (
  timeInSeconds: number,
  timeframe: string,
  _referenceBucketTime?: number | null,
): number => alignTimeToBucket(timeInSeconds, timeframe);

/** Parses an unknown timestamp and snaps it directly to a bucket start time in seconds. */
export const normalizeTimestampToBucket = (
  value: unknown,
  timeframe: string,
  _referenceBucketTime?: number | null,
): number | null => {
  // Convert the raw value (seconds, ms, us, ns, ISO string, or Date) to Unix seconds.
  const timestamp = normalizeTimestampToSeconds(value);

  // Snap the resulting Unix seconds to the start of the `timeframe` bucket, or return `null` if invalid.
  return timestamp === null ? null : alignTimeToBucket(timestamp, timeframe);
};

/** Validates if an object loosely matches the required OHLC properties of a Candle. */
export const isStructurallyValidCandle = (
  candle: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'> | null | undefined,
): candle is Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'> => validateCandle(candle);

/** Checks if a candle's timestamp perfectly aligns with the start of a bucket for the given timeframe. */
export const isBucketAlignedCandle = (candle: Pick<Candle, 'time'>, timeframe: string): boolean => {
  // Reject non-finite timestamps immediately.
  if (!Number.isFinite(candle.time)) {
    return false;
  }

  // Normalize the timeframe string to a canonical `Timeframe`.
  const normalizedTimeframe = normalizeTimeframe(timeframe);

  // Daily, Weekly, and Monthly bars from broker servers may use broker session-open offsets, so accept their timestamps as aligned.
  if (normalizedTimeframe === 'D1' || normalizedTimeframe === 'W1' || normalizedTimeframe === 'MN') {
    return true;
  }

  // For intraday timeframes (M1–H4), require `candle.time` to equal the exact start of its bucket.
  return alignTimeToBucket(candle.time, normalizedTimeframe) === candle.time;
};

/**
 * Normalizes an unknown WebSocket payload into a structured NormalizedIncomingCandle.
 * Attempts to parse nested payload structures (e.g., { candle: { ... } }).
 */
export const parseIncomingCandlePayload = (
  input: unknown,
  _timeframe: string,
): NormalizedIncomingCandle | null => {
  // Normalize the raw live payload into a `Candle`; return `null` if invalid.
  const candle = normalizeLiveCandle(input);
  if (!candle) {
    return null;
  }

  // Unwrap top-level object and optional nested `record.candle` object to check whether `high` and `low` were explicitly supplied.
  const record = input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};

  const nested = record.candle && typeof record.candle === 'object' && !Array.isArray(record.candle)
    ? (record.candle as Record<string, unknown>)
    : record;

  // Determine whether both a finite high key ('high' | 'h' | 'High' | 'H') and a finite low key ('low' | 'l' | 'Low' | 'L') were present.
  const hasExplicitHighLow =
    ['high', 'h', 'High', 'H'].some((key) => Number.isFinite(Number(nested[key]))) &&
    ['low', 'l', 'Low', 'L'].some((key) => Number.isFinite(Number(nested[key])));

  return { candle, hasExplicitHighLow };
};

/** Removes duplicate candles belonging to the same bucket from an array of incoming payloads. */
export const dedupeIncomingCandlePayloads = (
  entries: NormalizedIncomingCandle[],
): NormalizedIncomingCandle[] => {
  // Map keyed by `candle.time` so later entries for the same bucket overwrite earlier ones.
  const byTime = new Map<number, NormalizedIncomingCandle>();
  for (const entry of entries) {
    // Only retain geometrically valid candles.
    if (validateCandle(entry.candle)) {
      byTime.set(entry.candle.time, {
        candle: { ...entry.candle },
        hasExplicitHighLow: entry.hasExplicitHighLow,
      });
    }
  }

  // Return deduplicated entries sorted in ascending timestamp order.
  return Array.from(byTime.values()).sort((left, right) => left.candle.time - right.candle.time);
};

/** Extracts a normalized array of incoming candles from heavily nested or varying REST/WS JSON structures. */
export const extractIncomingCandlePayloads = (
  payload: unknown,
  timeframe: string,
): NormalizedIncomingCandle[] => {
  // Accumulator for parsed incoming candle entries.
  const parsed: NormalizedIncomingCandle[] = [];

  // Helper that parses a single candidate item and pushes it if valid.
  const push = (value: unknown) => {
    const entry = parseIncomingCandlePayload(value, timeframe);
    if (entry) parsed.push(entry);
  };

  // If `payload` is already a top-level array, parse each item and deduplicate.
  if (Array.isArray(payload)) {
    payload.forEach(push);
    return dedupeIncomingCandlePayloads(parsed);
  }

  // Return an empty array for primitives or null.
  if (!payload || typeof payload !== 'object') {
    return [];
  }

  // Inspect common envelope array properties (`data`, `candles`, `items`) or fall back to single-candle `record.candle ?? record`.
  const record = payload as Record<string, unknown>;
  const nested = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.candles)
      ? record.candles
      : Array.isArray(record.items)
        ? record.items
        : null;

  if (nested) {
    nested.forEach(push);
  } else {
    push(record.candle ?? record);
  }

  // Deduplicate and sort all extracted entries by timestamp.
  return dedupeIncomingCandlePayloads(parsed);
};

/** Converts an array of raw unknown data objects into a strictly validated and sorted array of Candles. */
export const normalizeCandleSeries = (candles: unknown[], _timeframe: string): Candle[] =>
  canonicalSortAndDedupeCandles(normalizeHistoryCandles(candles));

/** Deduplicates and sorts an array of Candles by time. */
export const sortAndDedupeCandles = (candles: Candle[]): Candle[] =>
  canonicalSortAndDedupeCandles(candles);

/** Attempts to merge a live candle over an existing candle. Returns null if either is geometrically invalid. */
export const mergeCandleUpdate = (existing: Candle, incoming: Candle): Candle | null =>
  validateCandle(existing) && validateCandle(incoming)
    ? mergeCandleByTimestamp(existing, incoming, { volumeStrategy: 'sum' })
    : null;

/** Gets the exact Unix SECONDS of the bucket that encompasses the current system time. */
export const getCurrentBucketTime = (
  timeframe: string,
  nowInSeconds: number = Math.floor(Date.now() / 1000),
): number => alignTimeToBucket(nowInSeconds, timeframe);

/** Checks if a candle's time belongs to the active, unclosed bucket currently forming right now. */
export const isWithinLiveBucketHorizon = (
  candleTime: number,
  timeframe: string,
  nowInSeconds: number = Math.floor(Date.now() / 1000),
): boolean => candleTime <= getExpectedNextCandleTime(getCurrentBucketTime(timeframe, nowInSeconds), timeframe);

/**
 * Detects if the candle series ends with a very short sequence of candles (a "tail")
 * that is separated from the main historical block by a massive time gap.
 * Useful for catching bad historical pagination jumps.
 */
export const hasDetachedShortCandleTail = (
  candles: Candle[],
  timeframe: string,
  maxDetachedTailCandles: number = 3,
): boolean => {
  // Sort and deduplicate the input series first; a series of 0 or 1 bar cannot have a detached tail.
  const normalized = sortAndDedupeCandles(candles);
  if (normalized.length <= 1) {
    return false;
  }

  // Walk backward from the end of the series looking for the first gap larger than 1 bucket.
  for (let index = normalized.length - 2; index >= 0; index -= 1) {
    if (getBucketGapCount(normalized[index].time, normalized[index + 1].time, timeframe) <= 1) {
      continue;
    }

    // Report `true` if the number of bars after that multi-bucket gap is `<= maxDetachedTailCandles`.
    return normalized.length - (index + 1) <= maxDetachedTailCandles;
  }

  return false;
};

/** Checks if we have enough continuous historical candles to render a chart properly. */
export const isTrustworthyCandleBootstrapSeed = (
  candles: Candle[],
  _timeframe: string,
  minCandles: number = MIN_TRUSTED_BOOTSTRAP_CANDLE_COUNT,
): boolean => {
  // Deduplicate and sort the candidate candles and verify the count meets `minCandles`.
  const normalized = sortAndDedupeCandles(candles);
  return normalized.length >= minCandles;
};

/** Checks if the most recent candle in a series is sufficiently close to current time (not hopelessly stale). */
export const isRecentCandleBootstrapSeed = (
  candles: Candle[],
  timeframe: string,
  maxStalenessBuckets: number = 2,
  nowInSeconds: number = Math.floor(Date.now() / 1000),
): boolean => {
  // Sort and deduplicate to find the newest bar at the end of the series.
  const normalized = sortAndDedupeCandles(candles);
  const last = normalized[normalized.length - 1];
  if (!last) {
    return false;
  }

  // Step forward `maxStalenessBuckets` buckets from `last.time` to compute the maximum allowed wall-clock timestamp.
  let allowed = last.time;
  for (let index = 0; index < maxStalenessBuckets; index += 1) {
    allowed = getExpectedNextCandleTime(allowed, timeframe);
  }

  // Series is considered recent if `nowInSeconds` has not passed `allowed`.
  return nowInSeconds <= allowed;
};

/** Combines trustworthiness (length) and recency checks to determine if a chart can safely render. */
export const isRenderableCandleBootstrapSeed = (
  candles: Candle[],
  timeframe: string,
  minCandles: number = MIN_TRUSTED_BOOTSTRAP_CANDLE_COUNT,
  maxStalenessBuckets: number = 2,
  nowInSeconds: number = Math.floor(Date.now() / 1000),
): boolean =>
  isTrustworthyCandleBootstrapSeed(candles, timeframe, minCandles) &&
  isRecentCandleBootstrapSeed(candles, timeframe, maxStalenessBuckets, nowInSeconds);

/**
 * Checks if an incoming real-time price tick is dangerously far into the future compared to the last known candle.
 * This indicates a disconnect/sleep event where the user lost network for a long time.
 */
export const hasExcessiveLivePriceGap = (
  candles: Candle[],
  price: number,
  timestamp: unknown,
  timeframe: string,
  maxGapCandles: number = 5,
): boolean => {
  // Find the latest bar in the sorted series and the bucket start of the incoming tick timestamp.
  const normalized = sortAndDedupeCandles(candles);
  const last = normalized[normalized.length - 1];
  const incomingTime = normalizeTimestampToBucket(timestamp, timeframe);

  // Return `true` when the incoming tick is strictly newer than `last.time` by more than `maxGapCandles` buckets.
  return Boolean(
    last &&
      incomingTime !== null &&
      Number.isFinite(price) &&
      incomingTime > last.time &&
      getBucketGapCount(last.time, incomingTime, timeframe) > maxGapCandles,
  );
};

/** Discards live real-time candles that fall in a time range now covered by authoritative REST history. */
export const pruneLiveCandlesCoveredByHistory = (
  historyCandles: Candle[],
  liveCandles: Candle[],
): Candle[] => {
  // Sort and deduplicate both history and live series.
  const history = sortAndDedupeCandles(historyCandles);
  const live = sortAndDedupeCandles(liveCandles);

  // Keep only live bars with timestamps strictly greater than the last authoritative history bar.
  const historyLast = history[history.length - 1]?.time;

  return historyLast === undefined ? live : live.filter((candle) => candle.time > historyLast);
};

/** Merges REST history and active WebSocket candles into a single unified array. */
export const materializeHistoryAndLiveCandles = (
  historyCandles: Candle[],
  liveCandles: Candle[],
  timeframe: string,
): Candle[] => mergeHistoryAndLiveMaps(historyCandles, liveCandles, timeframe, MAX_CANDLE_SERIES_LENGTH);

// Alias for `materializeHistoryAndLiveCandles` used by canonical history+live pipeline callers.
export const materializeCanonicalHistoryAndLiveCandles = materializeHistoryAndLiveCandles;

/** Merges REST history and active WebSocket candles into a single unified array (alias). */
export const overlayLiveCandlesOnHistory = (
  historyCandles: Candle[],
  liveCandles: Candle[],
  timeframe: string = 'M1', // Default or require passing it if used
): Candle[] => mergeHistoryAndLiveMaps(historyCandles, liveCandles, timeframe, MAX_CANDLE_SERIES_LENGTH);

/** Safely splices a newly fetched chunk of REST history into the existing full series map. */
export const mergeRecentHistoryIntoCandles = (
  candles: Candle[],
  recentHistory: Candle[],
  _timeframe: string,
): Candle[] => {
  // Build a timestamp-keyed map from the existing candles.
  const map = createCandleMap(candles);

  // Merge each deduplicated recent REST bar into the map as closed history.
  for (const candle of sortAndDedupeCandles(recentHistory)) {
    mergeCandleIntoMap(map, candle, { source: 'history', closed: true, volumeStrategy: 'sum' });
  }

  // Materialize the merged map back into a sorted array bounded to `MAX_CANDLE_SERIES_LENGTH`.
  return materializeCandleMap(map, MAX_CANDLE_SERIES_LENGTH);
};
