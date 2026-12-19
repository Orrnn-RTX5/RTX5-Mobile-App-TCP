// ============================================================================
// FILE: src/domain/candles/core/candleValidator.ts
// WHAT THIS FILE DOES:
//   Provides non-mutating geometric and numeric validation for individual
//   candles (`validateCandle`) and full candle series (`validateCandles`,
//   `hasCandleValidationProblems`), plus opt-in development diagnostic loggers
//   (`logCandleSeriesDiagnosticsInDevelopment`, `logInvalidCandleInDevelopment`).
// ============================================================================

// Import the canonical `Candle` type.
import type { Candle } from './candleTypes';

// Aggregate counts of structural, ordering, duplication, and gap anomalies found across a candle series.
export type CandleValidationSummary = {
  // Total number of candidate candle items inspected.
  total: number;

  // Number of candles whose OHLC values violate `low <= open/close <= high` or `time <= 0`.
  invalidOhlc: number;

  // Number of candles sharing an identical `time` with an earlier candle in the array.
  duplicateTimes: number;

  // Number of candles whose `time` is strictly less than the immediately preceding valid candle's `time`.
  unsorted: number;

  // Number of candles missing a finite numeric `time`, `open`, `high`, `low`, `close`, or having a non-finite `volume`.
  invalidNumbers: number;

  // Number of adjacent candle pairs separated by more than `1.5 * expectedGapSeconds`.
  suspiciousGaps: number;

  // Minimum valid `time` observed in the series, or `null` if none.
  firstTime: number | null;

  // Maximum valid `time` observed in the series, or `null` if none.
  lastTime: number | null;
};

// Optional metadata describing the caller, symbol, timeframe, and subscription context for diagnostic logs.
export type CandleValidationContext = {
  symbol?: string;
  timeframe?: string;
  source?: string;
  requestId?: number | string;
  subscriptionId?: number | string;
  chartId?: number | string;
  componentName?: string;
  timeframeMs?: number | null;
  timeframeSeconds?: number | null;
};

// Internal structure pairing the normalized `CandleValidationContext` with the resolved `expectedGapSeconds`.
type ResolvedValidationContext = {
  context: CandleValidationContext;
  expectedGapSeconds: number | null;
};

/**
 * Type guard to check if a value is a valid, finite number.
 */
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Strictly validates a candle object to ensure its geometric and numeric integrity.
 * 
 * Rules:
 * - Time, Open, High, Low, Close must all be finite numbers.
 * - Time must be positive.
 * - High must be >= Open, Close, and Low.
 * - Low must be <= Open, Close, and High.
 * 
 * @param candle The raw or partial candle object to validate.
 * @returns True if the candle is geometrically valid.
 */
export const validateCandle = (
  candle: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'> | null | undefined,
): candle is Candle => {
  // Reject null or undefined inputs immediately.
  if (!candle) {
    return false;
  }

  // Verify finite numbers, positive timestamp, and valid OHLC envelope bounds.
  return (
    isFiniteNumber(candle.time) &&
    candle.time > 0 &&
    isFiniteNumber(candle.open) &&
    isFiniteNumber(candle.high) &&
    isFiniteNumber(candle.low) &&
    isFiniteNumber(candle.close) &&
    candle.high >= candle.open &&
    candle.high >= candle.close &&
    candle.high >= candle.low &&
    candle.low <= candle.open &&
    candle.low <= candle.close &&
    candle.low <= candle.high
  );
};

// Returns `true` if `candle` is null/undefined or has a non-finite required numeric field (`time`, `open`, `high`, `low`, `close`, or defined `volume`).
const hasInvalidRequiredNumber = (
  candle: Partial<Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume'>> | null | undefined,
): boolean => {
  if (!candle) {
    return true;
  }

  return (
    !isFiniteNumber(candle.time) ||
    !isFiniteNumber(candle.open) ||
    !isFiniteNumber(candle.high) ||
    !isFiniteNumber(candle.low) ||
    !isFiniteNumber(candle.close) ||
    (candle.volume !== undefined && !isFiniteNumber(candle.volume))
  );
};

// Returns `true` if a numerically finite candle violates `time > 0` or the OHLC envelope invariants.
const hasInvalidOhlcRange = (
  candle: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'>,
): boolean => (
  candle.time <= 0 ||
  candle.high < candle.open ||
  candle.high < candle.close ||
  candle.high < candle.low ||
  candle.low > candle.open ||
  candle.low > candle.close ||
  candle.low > candle.high
);

// Exact second durations >= 60_000s for higher chart timeframes (D1, W1, MN) that never collide with valid ms timeframes.
const LARGE_TIMEFRAME_SECONDS_SET = new Set([86_400, 604_800, 2_592_000]);

// Converts an explicit seconds duration, explicit milliseconds duration, or legacy bare numeric duration into seconds, or `null` if non-positive.
const normalizeExpectedGapSeconds = (
  timeframeValue?: number | null,
  unit: 'auto' | 'seconds' | 'ms' = 'auto',
): number | null => {
  if (!isFiniteNumber(timeframeValue) || timeframeValue <= 0) {
    return null;
  }

  if (unit === 'seconds') {
    return timeframeValue;
  }

  if (unit === 'ms') {
    return timeframeValue / 1000;
  }

  // Legacy bare-number overload (`validateCandles(candles, duration)`):
  // smallest standard ms timeframe is M1 (60_000 ms), whereas M20 (1_200 s) through
  // H12 (43_200 s) are all < 60_000 and D1/W1/MN seconds are exact known durations.
  if (timeframeValue < 60_000 || LARGE_TIMEFRAME_SECONDS_SET.has(timeframeValue)) {
    return timeframeValue;
  }

  return timeframeValue / 1000;
};

// Normalizes overloaded validation arguments (`number | CandleValidationContext | null`, `symbol`, `timeframe`) into a `ResolvedValidationContext`.
const resolveValidationContext = (
  timeframeOrContext?: number | CandleValidationContext | null,
  symbol?: string,
  timeframe?: string,
): ResolvedValidationContext => {
  // When a context object is provided, keep explicit `timeframeSeconds` (no /1000 rescaling)
  // strictly separate from explicit `timeframeMs` (always /1000).
  if (typeof timeframeOrContext === 'object' && timeframeOrContext !== null) {
    const timeframeSeconds =
      normalizeExpectedGapSeconds(timeframeOrContext.timeframeSeconds, 'seconds') ??
      normalizeExpectedGapSeconds(timeframeOrContext.timeframeMs ?? null, 'ms');

    return {
      context: {
        ...timeframeOrContext,
        ...(symbol ? { symbol } : {}),
        ...(timeframe ? { timeframe } : {}),
      },
      expectedGapSeconds: timeframeSeconds,
    };
  }

  // When a numeric duration (or null/undefined) is provided, wrap `symbol` and `timeframe` into a fresh context object.
  return {
    context: {
      ...(symbol ? { symbol } : {}),
      ...(timeframe ? { timeframe } : {}),
    },
    expectedGapSeconds: normalizeExpectedGapSeconds(timeframeOrContext, 'auto'),
  };
};

// Detailed diagnostic record describing a single validation anomaly at a specific array index.
type CandleValidationIssue = {
  issue: string;
  index: number;
  timestamp: unknown;
  candle: Partial<Candle> | null | undefined;
  previous?: Partial<Candle> | null | undefined;
  next?: Partial<Candle> | null | undefined;
};

// Collects detailed per-index `CandleValidationIssue` objects for development diagnostic logging.
const collectValidationIssues = (
  candles: readonly Partial<Candle>[],
  expectedGapSeconds: number | null,
): CandleValidationIssue[] => {
  const issues: CandleValidationIssue[] = [];

  // Tracks the first index at which each timestamp was seen to report duplicates.
  const seenTimes = new Map<number, number>();
  let previousTime: number | null = null;

  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    const previous = index > 0 ? candles[index - 1] : undefined;
    const next = index + 1 < candles.length ? candles[index + 1] : undefined;

    // Check 1: Missing or non-finite numeric fields.
    if (hasInvalidRequiredNumber(candle)) {
      issues.push({
        issue: 'invalid_numbers',
        index,
        timestamp: candle?.time,
        candle,
        previous,
        next,
      });

      continue;
    }

    const typed = candle as Candle;

    // Check 2: Geometric OHLC bounds (`high < low`, `high < open`, etc.) or non-positive time.
    if (hasInvalidOhlcRange(typed)) {
      issues.push({
        issue: 'invalid_ohlc',
        index,
        timestamp: typed.time,
        candle,
        previous,
        next,
      });
    }

    // Check 3: Duplicate bucket timestamp.
    const firstSeenIndex = seenTimes.get(typed.time);
    if (firstSeenIndex !== undefined) {
      issues.push({
        issue: 'duplicate_time',
        index,
        timestamp: typed.time,
        candle,
        previous: candles[firstSeenIndex],
        next,
      });
    }

    seenTimes.set(typed.time, index);

    // Check 4: Out-of-order timestamps (`unsorted`) or gaps exceeding `1.5 * expectedGapSeconds` (`suspicious_gap`).
    if (previousTime !== null) {
      if (typed.time < previousTime) {
        issues.push({
          issue: 'unsorted',
          index,
          timestamp: typed.time,
          candle,
          previous,
          next,
        });
      } else if (
        expectedGapSeconds !== null &&
        typed.time > previousTime + expectedGapSeconds * 1.5
      ) {
        issues.push({
          issue: 'suspicious_gap',
          index,
          timestamp: typed.time,
          candle,
          previous,
          next,
        });
      }
    }

    previousTime = typed.time;
  }

  return issues;
};

/**
 * Validates a whole candle series without mutating it.
 *
 * The app's canonical candle timestamp unit is Unix seconds. The second
 * argument accepts either timeframe milliseconds (the debug prompt contract)
 * or seconds (convenient for existing domain helpers).
 */
export const validateCandles = (
  candles: readonly Partial<Candle>[] | null | undefined,
  timeframeOrContext?: number | CandleValidationContext | null,
  symbol?: string,
  timeframe?: string,
): CandleValidationSummary => {
  // Normalize null/undefined input to an empty array.
  const input = Array.isArray(candles) ? candles : [];
  const seenTimes = new Set<number>();
  const { expectedGapSeconds } = resolveValidationContext(timeframeOrContext, symbol, timeframe);

  // Initialize anomaly counters and min/max timestamp trackers.
  let invalidNumbers = 0;
  let invalidOhlc = 0;
  let duplicateTimes = 0;
  let unsorted = 0;
  let suspiciousGaps = 0;
  let previousTime: number | null = null;
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  // Single pass over `input` to accumulate validation metrics.
  for (const candle of input) {
    if (hasInvalidRequiredNumber(candle)) {
      invalidNumbers += 1;
      continue;
    }

    const typed = candle as Candle;
    if (hasInvalidOhlcRange(typed)) {
      invalidOhlc += 1;
    }

    if (seenTimes.has(typed.time)) {
      duplicateTimes += 1;
    }

    seenTimes.add(typed.time);

    if (previousTime !== null) {
      if (typed.time < previousTime) {
        unsorted += 1;
      } else if (
        expectedGapSeconds !== null &&
        typed.time > previousTime + expectedGapSeconds * 1.5
      ) {
        suspiciousGaps += 1;
      }
    }

    previousTime = typed.time;

    // Update earliest and latest valid timestamps observed.
    firstTime = firstTime === null ? typed.time : Math.min(firstTime, typed.time);
    lastTime = lastTime === null ? typed.time : Math.max(lastTime, typed.time);
  }

  return {
    total: input.length,
    invalidOhlc,
    duplicateTimes,
    unsorted,
    invalidNumbers,
    suspiciousGaps,
    firstTime,
    lastTime,
  };
};

// Returns `true` if the summary contains any structural, numeric, duplicate, or ordering errors (excluding `suspiciousGaps`, which can occur over weekends/holidays).
export const hasCandleValidationProblems = (summary: CandleValidationSummary): boolean =>
  summary.invalidOhlc > 0 ||
  summary.duplicateTimes > 0 ||
  summary.unsorted > 0 ||
  summary.invalidNumbers > 0;

// Checks whether development candle stream diagnostic logging is enabled via `__DEV__` and `EXPO_PUBLIC_DEBUG_CANDLE_STREAM=true`.
const shouldLogCandleSeriesDebug = (): boolean =>
  typeof __DEV__ !== 'undefined' &&
  __DEV__ &&
  typeof process !== 'undefined' &&
  process.env.EXPO_PUBLIC_DEBUG_CANDLE_STREAM === 'true';

// Checks whether tabular printing of the last 20 candles is enabled via `EXPO_PUBLIC_DEBUG_CANDLE_TABLE=true`.
const shouldPrintCandleSeriesTable = (): boolean =>
  shouldLogCandleSeriesDebug() &&
  typeof process !== 'undefined' &&
  process.env.EXPO_PUBLIC_DEBUG_CANDLE_TABLE === 'true';

const EMPTY_VALIDATION_SUMMARY: CandleValidationSummary = Object.freeze({
  total: 0,
  invalidOhlc: 0,
  duplicateTimes: 0,
  unsorted: 0,
  invalidNumbers: 0,
  suspiciousGaps: 0,
  firstTime: null,
  lastTime: null,
});

// Validates `candles`, optionally logs any structural or gap issues in dev mode, and returns the `CandleValidationSummary`.
export const logCandleSeriesDiagnosticsInDevelopment = (
  label: string,
  candles: readonly Partial<Candle>[],
  timeframeOrContext: number | CandleValidationContext | null | undefined,
  symbol?: string,
  timeframe?: string,
): CandleValidationSummary => {
  // Gate BEFORE running O(N) validation + Set allocation so production builds
  // pay zero validation overhead when candle debug logging is disabled.
  if (!shouldLogCandleSeriesDebug()) {
    return EMPTY_VALIDATION_SUMMARY;
  }

  // Resolve context metadata and compute the validation summary.
  const { context, expectedGapSeconds } = resolveValidationContext(timeframeOrContext, symbol, timeframe);
  const summary = validateCandles(
    candles,
    expectedGapSeconds !== null ? { ...context, timeframeSeconds: expectedGapSeconds } : context,
  );

  // Log the summary and up to 20 specific issues when problems or suspicious gaps are present.
  if (hasCandleValidationProblems(summary) || summary.suspiciousGaps > 0) {
    console.log('[candles] series validation', {
      label,
      ...context,
      ...summary,
    });

    console.log('[candles] series validation issues', {
      label,
      ...context,
      issues: collectValidationIssues(candles, expectedGapSeconds).slice(0, 20),
    });
  }

  // Optionally print the most recent 20 candles as a table when `EXPO_PUBLIC_DEBUG_CANDLE_TABLE=true`.
  if (shouldPrintCandleSeriesTable() && candles.length > 0) {
    console.table(
      candles.slice(-20).map((candle) => ({
        time: candle.time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
        source: (candle as Partial<Candle> & { source?: string }).source,
      })),
    );
  }

  return summary;
};

/**
 * Logs a rejected (already filtered-out) candle in development builds only.
 * Uses console.log: the rejection is handled, so it must not raise a LogBox toast.
 */
export const logInvalidCandleInDevelopment = (label: string, raw: unknown): void => {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.log(`[candles] rejected invalid candle: ${label}`, raw);
  }
};
