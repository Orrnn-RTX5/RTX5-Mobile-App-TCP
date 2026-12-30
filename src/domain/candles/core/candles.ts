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
  normalizeHistoryCandles,
} from '../normalization/candleNormalizer';

// Import map-based candle series merging and deduplicating sort utilities.
import {
  mergeHistoryAndLiveMaps,
  sortAndDedupeCandles as canonicalSortAndDedupeCandles,
} from '../series/candleSeriesMerger';

// Import geometric candle validators and development diagnostic loggers.
import {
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

/** Converts an array of raw unknown data objects into a strictly validated and sorted array of Candles. */
export const normalizeCandleSeries = (candles: unknown[], _timeframe: string): Candle[] =>
  canonicalSortAndDedupeCandles(normalizeHistoryCandles(candles));

/** Deduplicates and sorts an array of Candles by time. */
export const sortAndDedupeCandles = (candles: Candle[]): Candle[] =>
  canonicalSortAndDedupeCandles(candles);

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
