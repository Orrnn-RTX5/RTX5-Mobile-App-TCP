// ============================================================================
// FILE: src/domain/candles/core/timeframeUtils.ts
// WHAT THIS FILE DOES:
//   Provides canonical timeframe constants, alias normalizers (mapping REST,
//   WebSocket bridge, and numeric minute strings to `Timeframe`), permissive
//   timestamp unit normalizers (converting nanoseconds, microseconds,
//   milliseconds, seconds, ISO strings, or `Date` instances to Unix seconds),
//   and UTC calendar-aware candle bucket boundary & gap calculators.
// ============================================================================

// Import the canonical symbol normalizer from the symbols domain module.
import { normalizeSymbol as normalizeMarketSymbol } from '../../symbols';

// Import `CandleStreamKey` and `Timeframe` types.
import type { CandleStreamKey, Timeframe } from './candleTypes';

/**
 * Complete list of all 21 standard chart timeframe identifiers supported by the frontend.
 * These map to recognizable minute, hour, day, week, and month buckets.
 */
export const SUPPORTED_TIMEFRAMES: readonly Timeframe[] = [
  'M1',
  'M2',
  'M3',
  'M4',
  'M5',
  'M6',
  'M10',
  'M12',
  'M15',
  'M20',
  'M30',
  'H1',
  'H2',
  'H3',
  'H4',
  'H6',
  'H8',
  'H12',
  'D1',
  'W1',
  'MN',
];

/**
 * Timeframes natively supported by the backend candle-history REST contract.
 * Derived timeframes (e.g. M2..M20, H2..H12) fall back to aggregating base bars client-side.
 */
export const CANDLE_HISTORY_TIMEFRAMES: readonly Timeframe[] = [
  'M1',
  'M5',
  'M15',
  'M30',
  'H1',
  'H4',
  'D1',
  'W1',
  'MN',
];

// Lowercase timeframe identifiers accepted by the real-time WebSocket candle bridge (`subscribe_candles`).
export const BRIDGE_CANDLE_TIMEFRAMES = [
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1d',
] as const;

// Union type of valid WebSocket bridge candle timeframe strings (`'1m' | '5m' | ... | '1d'`).
export type BridgeCandleTimeframe = typeof BRIDGE_CANDLE_TIMEFRAMES[number];

// Lookup table mapping canonical `Timeframe` codes to their WebSocket bridge equivalents (`W1`, `MN`, and derived intervals are not bridge-streamed).
const BRIDGE_CANDLE_TF_BY_CANONICAL: Partial<Record<Timeframe, BridgeCandleTimeframe>> = {
  M1: '1m',
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1h',
  H4: '4h',
  D1: '1d',
};

// Duration of each canonical `Timeframe` in seconds (with `MN` approximated as 30 days for nominal duration queries).
const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  M1: 60,
  M2: 2 * 60,
  M3: 3 * 60,
  M4: 4 * 60,
  M5: 5 * 60,
  M6: 6 * 60,
  M10: 10 * 60,
  M12: 12 * 60,
  M15: 15 * 60,
  M20: 20 * 60,
  M30: 30 * 60,
  H1: 60 * 60,
  H2: 2 * 60 * 60,
  H3: 3 * 60 * 60,
  H4: 4 * 60 * 60,
  H6: 6 * 60 * 60,
  H8: 8 * 60 * 60,
  H12: 12 * 60 * 60,
  D1: 24 * 60 * 60,
  W1: 7 * 24 * 60 * 60,
  MN: 30 * 24 * 60 * 60,
};

// Canonical base timeframe used for client-side bar aggregation fallback:
// M1 -> M2..H1, H1 -> H2..H12, D1 -> W1/MN.
const BASE_AGGREGATION_TIMEFRAME: Readonly<Partial<Record<Timeframe, Timeframe>>> = {
  M2: 'M1',
  M3: 'M1',
  M4: 'M1',
  M5: 'M1',
  M6: 'M1',
  M10: 'M1',
  M12: 'M1',
  M15: 'M1',
  M20: 'M1',
  M30: 'M1',
  H1: 'M1',
  H2: 'H1',
  H3: 'H1',
  H4: 'H1',
  H6: 'H1',
  H8: 'H1',
  H12: 'H1',
  W1: 'D1',
  MN: 'D1',
};

// Case-sensitive aliases checked before uppercasing so `'1m'` (1 minute) and `'1M'` (1 month) are disambiguated accurately.
const CASE_SENSITIVE_ALIASES: Record<string, Timeframe> = {
  '1m': 'M1',
  '2m': 'M2',
  '3m': 'M3',
  '4m': 'M4',
  '5m': 'M5',
  '6m': 'M6',
  '10m': 'M10',
  '12m': 'M12',
  '15m': 'M15',
  '20m': 'M20',
  '30m': 'M30',
  '1h': 'H1',
  '2h': 'H2',
  '3h': 'H3',
  '4h': 'H4',
  '6h': 'H6',
  '8h': 'H8',
  '12h': 'H12',
  '1d': 'D1',
  '1w': 'W1',
  '1M': 'MN',
};

// Case-insensitive (uppercased) aliases mapping numeric minute counts, MT5/RTX5 codes, and human-readable strings to canonical `Timeframe` values.
const NORMALIZED_ALIASES: Record<string, Timeframe> = {
  '1': 'M1',
  '2': 'M2',
  '3': 'M3',
  '4': 'M4',
  '5': 'M5',
  '6': 'M6',
  '10': 'M10',
  '12': 'M12',
  '15': 'M15',
  '20': 'M20',
  '30': 'M30',
  '60': 'H1',
  '120': 'H2',
  '180': 'H3',
  '240': 'H4',
  '360': 'H6',
  '480': 'H8',
  '720': 'H12',
  M1: 'M1',
  M2: 'M2',
  M3: 'M3',
  M4: 'M4',
  M5: 'M5',
  M6: 'M6',
  M10: 'M10',
  M12: 'M12',
  M15: 'M15',
  M20: 'M20',
  M30: 'M30',
  H1: 'H1',
  H2: 'H2',
  H3: 'H3',
  H4: 'H4',
  H6: 'H6',
  H8: 'H8',
  H12: 'H12',
  D1: 'D1',
  W1: 'W1',
  MN: 'MN',
  MN1: 'MN',
  MONTH: 'MN',
  MONTHLY: 'MN',
  '1MIN': 'M1',
  '2MIN': 'M2',
  '3MIN': 'M3',
  '4MIN': 'M4',
  '5MIN': 'M5',
  '6MIN': 'M6',
  '10MIN': 'M10',
  '12MIN': 'M12',
  '15MIN': 'M15',
  '20MIN': 'M20',
  '30MIN': 'M30',
  '1H': 'H1',
  '2H': 'H2',
  '3H': 'H3',
  '4H': 'H4',
  '6H': 'H6',
  '8H': 'H8',
  '12H': 'H12',
  '1D': 'D1',
  '1W': 'W1',
  '1MO': 'MN',
};

// Number of seconds in one standard 24-hour UTC day (86,400 seconds).
const DAY_SECONDS = 24 * 60 * 60;

/**
 * Normalizes a market symbol to a standard uppercase format for cache keys and matching.
 */
export const normalizeSymbol = (symbol: string): string => normalizeMarketSymbol(symbol);

/**
 * Strictly parses an unknown timeframe value against known aliases and normalizes it.
 * Returns null if the timeframe is unrecognized.
 * @param timeframe The raw timeframe string (e.g., '1m', '1H', '60', 'MONTHLY').
 */
export const normalizeTimeframeStrict = (timeframe: unknown): Timeframe | null => {
  // Coerce to string and trim whitespace; return `null` for empty inputs.
  const raw = String(timeframe ?? '').trim();
  if (!raw) {
    return null;
  }

  // Check case-sensitive aliases first (distinguishing `'1m'` -> `'M1'` from `'1M'` -> `'MN'`).
  const caseSensitive = CASE_SENSITIVE_ALIASES[raw];
  if (caseSensitive) {
    return caseSensitive;
  }

  // Uppercase the string and look up in `NORMALIZED_ALIASES`.
  const normalized = raw.toUpperCase();

  return NORMALIZED_ALIASES[normalized] ?? null;
};

/** Strictly normalizes any chart-history-capable timeframe (all 21 supported timeframes via native REST or base-bar aggregation). */
export const normalizeCandleHistoryTimeframeStrict = (timeframe: unknown): Timeframe | null =>
  normalizeTimeframeStrict(timeframe);

/** Returns the native backend REST timeframe if directly served, or null when derived via base-bar aggregation. */
export const toNativeRestCandleTf = (timeframe: unknown): Timeframe | null => {
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);

  return normalizedTimeframe && CANDLE_HISTORY_TIMEFRAMES.includes(normalizedTimeframe)
    ? normalizedTimeframe
    : null;
};

/** Returns the base timeframe used to aggregate `timeframe` client-side (`M1`->`M2..H1`, `H1`->`H2..H12`, `D1`->`W1/MN`). */
export const getBaseAggregationTimeframe = (timeframe: unknown): Timeframe | null => {
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  return normalizedTimeframe ? (BASE_AGGREGATION_TIMEFRAME[normalizedTimeframe] ?? null) : null;
};

/** Returns true when `sourceTimeframe` bars can be safely aggregated client-side into `targetTimeframe` bars. */
export const canAggregateTimeframe = (
  sourceTimeframe: unknown,
  targetTimeframe: unknown,
): boolean => {
  const source = normalizeTimeframeStrict(sourceTimeframe);
  const target = normalizeTimeframeStrict(targetTimeframe);
  if (!source || !target || source === target) {
    return false;
  }

  if (BASE_AGGREGATION_TIMEFRAME[target] === source) {
    return true;
  }

  const sourceSeconds = TIMEFRAME_SECONDS[source];
  const targetSeconds = TIMEFRAME_SECONDS[target];
  if (sourceSeconds >= targetSeconds) {
    return false;
  }

  if (source === 'M1' && targetSeconds <= TIMEFRAME_SECONDS.H1) {
    return true;
  }

  if (source === 'H1' && targetSeconds > TIMEFRAME_SECONDS.H1 && targetSeconds <= TIMEFRAME_SECONDS.H12) {
    return true;
  }

  if (source === 'D1' && (target === 'W1' || target === 'MN')) {
    return true;
  }

  return false;
};

/** Computes how many base-timeframe bars to fetch to cover `targetCount` aggregated bars. */
export const computeBaseAggregationFetchCount = (
  targetCount: number,
  baseTimeframe: Timeframe,
  targetTimeframe: Timeframe,
  maxLimit = 2_500,
): number => {
  const safeTargetCount = Math.max(1, Number.isFinite(targetCount) ? Math.floor(targetCount) : 1);
  const ratio = Math.max(
    1,
    Math.ceil(TIMEFRAME_SECONDS[targetTimeframe] / TIMEFRAME_SECONDS[baseTimeframe]),
  );

  return Math.min(maxLimit, Math.max(safeTargetCount, safeTargetCount * ratio));
};

/** Maps app/chart timeframe keys to broker websocket candle keys. */
export const toBridgeCandleTf = (timeframe: unknown): BridgeCandleTimeframe | null => {
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  return normalizedTimeframe ? BRIDGE_CANDLE_TF_BY_CANONICAL[normalizedTimeframe] ?? null : null;
};

/** Maps app/chart timeframe keys to native REST candle query keys. */
export const toRestCandleTf = (timeframe: unknown): Timeframe | null =>
  toNativeRestCandleTf(timeframe);

/** Returns true if the provided timeframe can be requested or aggregated for chart candle history. */
export const isCandleHistoryTimeframe = (timeframe: unknown): boolean =>
  normalizeCandleHistoryTimeframeStrict(timeframe) !== null;

/** Returns a chart-history-safe timeframe, defaulting to M1 when invalid or unsupported. */
export const normalizeCandleHistoryTimeframe = (
  timeframe: unknown,
  fallback: Timeframe = 'M1',
): Timeframe => normalizeCandleHistoryTimeframeStrict(timeframe) ?? fallback;

/** Returns true if the provided timeframe resolves to a recognized bucket size. */
export const isSupportedTimeframe = (timeframe: unknown): boolean =>
  normalizeTimeframeStrict(timeframe) !== null;

/** Returns the normalized timeframe, defaulting to 'M1' (1 minute) if invalid. */
export const normalizeTimeframe = (timeframe: string | number | null | undefined): Timeframe =>
  normalizeTimeframeStrict(timeframe) ?? 'M1';

/** Returns the exact duration of a timeframe in seconds (Note: 'MN' is treated as a flat 30 days here). */
export const getTimeframeSeconds = (timeframe: string): number =>
  TIMEFRAME_SECONDS[normalizeTimeframe(timeframe)];

/** Returns the exact duration of a timeframe in milliseconds. */
export const getTimeframeMs = (timeframe: string): number =>
  getTimeframeSeconds(timeframe) * 1000;

/**
 * Highly permissive timestamp normalizer.
 * Takes a Unix timestamp (seconds or ms), a date string, or a Date object,
 * and standardizes it to a strictly positive integer in Unix SECONDS.
 */
export const normalizeTimestampToSeconds = (value: unknown): number | null => {
  // Reject null, undefined, or empty string immediately.
  if (value === null || value === undefined || value === '') {
    return null;
  }

  let numeric: number | null = null;

  // Extract a numeric value from a number, numeric string, ISO date string, or `Date` object.
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    // Prefer direct numeric parsing first; fall back to `Date.parse` for ISO-8601 date strings (which returns milliseconds).
    const parsedNumber = Number(trimmed);
    if (Number.isFinite(parsedNumber)) {
      numeric = parsedNumber;
    } else {
      const parsedDate = Date.parse(trimmed);
      if (Number.isFinite(parsedDate)) {
        numeric = parsedDate;
      }
    }
  } else if (value instanceof Date) {
    numeric = value.getTime();
  }

  // Reject non-finite or non-positive values.
  if (numeric === null || !Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }

  // Scale down nanoseconds (`> 4.2e16`), microseconds (`> 4.2e13`), or milliseconds (`> 4.2e10`) into whole Unix seconds.
  if (numeric > 4.2e16) return Math.floor(numeric / 1_000_000_000);
  if (numeric > 4.2e13) return Math.floor(numeric / 1_000_000);
  if (numeric > 4.2e10) return Math.floor(numeric / 1_000);

  return Math.floor(numeric);
};

/** Same as normalizeTimestampToSeconds, but returns Unix MILLISECONDS. */
export const normalizeTimestampToMs = (value: unknown): number | null => {
  const seconds = normalizeTimestampToSeconds(value);
  return seconds === null ? null : seconds * 1000;
};

// Computes 00:00:00 UTC of the calendar day containing `timestampSeconds` (in Unix seconds).
const getUtcDayStart = (timestampSeconds: number): number => {
  const date = new Date(timestampSeconds * 1000);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000);
};

// Computes 00:00:00 UTC on Monday of the ISO week containing `timestampSeconds` (in Unix seconds).
const getUtcWeekStart = (timestampSeconds: number): number => {
  const dayStart = getUtcDayStart(timestampSeconds);
  const date = new Date(dayStart * 1000);

  // `getUTCDay()` returns 0 for Sunday..6 for Saturday; `(day + 6) % 7` maps Monday -> 0, ..., Sunday -> 6.
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;

  return dayStart - daysSinceMonday * DAY_SECONDS;
};

// Computes 00:00:00 UTC on the 1st of the calendar month containing `timestampSeconds` (in Unix seconds).
const getUtcMonthStart = (timestampSeconds: number): number => {
  const date = new Date(timestampSeconds * 1000);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000);
};

/**
 * Calculates the exact start time of the bucket (candle) that a given timestamp belongs to.
 * Uses strict UTC calendar logic for Daily (D1), Weekly (W1 - starting Monday), and Monthly (MN) boundaries.
 * 
 * @param timestamp The raw timestamp to snap to a grid.
 * @param timeframe The resolution of the grid.
 * @returns The Unix SECONDS of the bucket's start, or null if invalid.
 */
export const getBucketStart = (timestamp: unknown, timeframe: string): number | null => {
  // Normalize the input timestamp to Unix seconds first.
  const timestampSeconds = normalizeTimestampToSeconds(timestamp);
  if (timestampSeconds === null) {
    return null;
  }

  // Use UTC calendar boundaries for `D1`, `W1`, and `MN`.
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  if (normalizedTimeframe === 'D1') {
    return getUtcDayStart(timestampSeconds);
  }

  if (normalizedTimeframe === 'W1') {
    return getUtcWeekStart(timestampSeconds);
  }

  if (normalizedTimeframe === 'MN') {
    return getUtcMonthStart(timestampSeconds);
  }

  // For fixed-duration intraday timeframes (M1–H4), floor to the nearest multiple of `intervalSeconds`.
  const intervalSeconds = getTimeframeSeconds(normalizedTimeframe);

  return Math.floor(timestampSeconds / intervalSeconds) * intervalSeconds;
};

/**
 * Resolves the final candle bucket that belongs to a completed market session.
 * Session close is exclusive, so an exact-boundary close belongs to the prior
 * bucket rather than permitting a synthetic candle at the close timestamp.
 */
export const getLastClosedSessionBucketStart = (
  sessionClose: unknown,
  timeframe: string,
): number | null => {
  const closeTimeSeconds = normalizeTimestampToSeconds(sessionClose);
  if (closeTimeSeconds === null || closeTimeSeconds <= 0) {
    return null;
  }

  // Subtract 1 second from the exclusive session close timestamp before snapping to its bucket start.
  return getBucketStart(closeTimeSeconds - 1, timeframe);
};

/** Alias for getBucketStart that returns Unix MILLISECONDS. */
export const getBucketStartMs = (timestamp: unknown, timeframe: string): number | null => {
  const bucketStart = getBucketStart(timestamp, timeframe);
  return bucketStart === null ? null : bucketStart * 1000;
};

// Advances a UTC month-start timestamp by `monthOffset` calendar months while preserving the 1st-of-month UTC time-of-day.
const addUtcMonths = (timestampSeconds: number, monthOffset: number): number => {
  const date = new Date(timestampSeconds * 1000);

  return Math.floor(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() + monthOffset,
      1,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
    ) / 1000,
  );
};

/**
 * Given a bucket's start time, calculates exactly when the next bucket should start.
 * Safely handles variable month lengths for the 'MN' timeframe via UTC dates.
 */
export const getExpectedNextCandleTime = (lastTime: number, timeframe: string): number => {
  const normalizedTimeframe = normalizeTimeframe(timeframe);

  // For monthly candles, step forward by 1 UTC calendar month rather than adding a fixed 30 days.
  if (normalizedTimeframe === 'MN') {
    return addUtcMonths(getUtcMonthStart(lastTime), 1);
  }

  // For all other timeframes, add the fixed `TIMEFRAME_SECONDS` duration.
  return lastTime + getTimeframeSeconds(normalizedTimeframe);
};

/**
 * Calculates how many theoretical candles exist between two timestamps.
 * Used primarily for detecting missing data or calculating pagination limits.
 */
export const getBucketGapCount = (fromTime: number, toTime: number, timeframe: string): number => {
  // Return `0` if either bound is non-finite or `toTime <= fromTime`.
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime) || toTime <= fromTime) {
    return 0;
  }

  const normalizedTimeframe = normalizeTimeframe(timeframe);

  // For fixed-length timeframes (M1–W1), divide the time span by `getTimeframeSeconds`.
  if (normalizedTimeframe !== 'MN') {
    return Math.floor((toTime - fromTime) / getTimeframeSeconds(normalizedTimeframe));
  }

  // For monthly (`MN`) bars, step month-by-month in UTC (capped at 600 months = 50 years).
  let cursor = getUtcMonthStart(fromTime);
  let count = 0;
  while (cursor < toTime && count < 600) {
    cursor = getExpectedNextCandleTime(cursor, normalizedTimeframe);
    count += 1;
  }

  return count;
};

/** Generates a deterministic string key representing a specific chart configuration. */
export const createCandleStreamKey = (symbol: string, timeframe: string): CandleStreamKey => {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  return `${normalizedSymbol}:${normalizedTimeframe}`;
};
