// =============================================================================
// FILE: liveChartSync.ts
//
// Helpers that decide how to update the chart when new candles arrive, and that find gaps in the
// candle data. A candle is one bar on the chart: open, high, low and close price (OHLC) for one
// time step (the timeframe, for example M1 = one minute, H1 = one hour). Times are in seconds. The
// chart is drawn inside a WebView (a small built-in browser). Sending all candles again is slow,
// so the app compares a short "snapshot" of the old and new candle lists and picks:
// - 'noop': nothing changed, send nothing
// - 'incremental': only the last candle changed, or one new candle was added at the end
// - 'full_reload': anything else, send the whole list again
// Main pieces, in order:
// - types: a chart candle, the snapshot, the update mode, and a found gap
// - two checks that say when the visible chart area should be reset
// - candle "signature" text and the timeframe alignment check
// - gap helpers: format a gap as bars and time, and find the latest gap
// - buildChartSeriesSnapshot and getChartSeriesUpdateMode
// Used by ChartScreen.native.tsx and ChartScreen.web.tsx. Timeframe maths comes from
// domain/candles/core/timeframeUtils.
// =============================================================================

// Timeframe helpers: count time steps between two times, find the start of a step, find the next
// expected candle time, get the length of a timeframe, and clean up a timeframe name.
import {
  getBucketGapCount,
  getBucketStart,
  getExpectedNextCandleTime,
  getTimeframeSeconds,
  normalizeTimeframe,
} from '../../domain/candles/core/timeframeUtils';

/**
 * One candle ready to draw: start time (seconds), open, high, low, close and optional volume.
 */
export type RenderableChartCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
  closed?: boolean;
};

/**
 * A short summary of a candle list, cheap to compare: how many candles, first and last time, and
 * "signature" texts of the last candle, the one before it, and a few candles before the last.
 */
export type ChartSeriesSnapshot = {
  length: number;
  firstTime: number | null;
  lastTime: number | null;
  lastSignature: string;
  previousLastSignature: string;
  tailWithoutLastSignature: string;
};

/**
 * How the chart should be updated: not at all, only the end, or fully.
 */
export type ChartSeriesUpdateMode = 'noop' | 'incremental' | 'full_reload';

/**
 * A place where candles are missing: the last candle before the gap, the time the next candle was
 * expected, the time of the next real candle (or "now"), the missing time in seconds and bars, and
 * a short label such as "3 bars".
 */
export type ChartCandleGap = {
  fromTime: number;
  expectedTime: number;
  toTime: number;
  missingSeconds: number;

  /** Whole-bar count of the gap for the active timeframe (>= 1 when the gap is at least one bar). */
  missingBars: number;
  label: string;
};

/**
 * The snapshot of an empty candle list.
 */
export const EMPTY_CHART_SERIES_SNAPSHOT: ChartSeriesSnapshot = {
  length: 0,
  firstTime: null,
  lastTime: null,
  lastSignature: '',
  previousLastSignature: '',
  tailWithoutLastSignature: '',
};

/**
 * True when the market is closed and the newest candle is now OLDER than before (the candle list
 * was cut back). Then the chart should reset its visible area instead of keeping a view that
 * points past the data.
 */
export const shouldResetViewportForClosedMarketClamp = (
  previous: ChartSeriesSnapshot,
  next: ChartSeriesSnapshot,
  isMarketClosed: boolean,
): boolean =>
  isMarketClosed &&
  previous.lastTime !== null &&
  next.lastTime !== null &&
  next.lastTime < previous.lastTime;

/**
 * True when the chart was first drawn with only a few live candles (no history yet) and now real
 * history candles arrived for the same symbol and timeframe. Then the chart should reset its
 * visible area so the user sees the full history in a normal view.
 */
export const shouldResetViewportForHistorylessBootstrap = (
  pendingContextKey: string,
  currentContextKey: string,
  historylessBootstrapSnapshot: ChartSeriesSnapshot,
  next: ChartSeriesSnapshot,
  nextHasHistoryCandles: boolean,
): boolean =>
  // There is a pending "drawn without history" mark, it is for the chart now on screen, that first
  // drawing had candles, and the new list has candles that include history.
  pendingContextKey.length > 0 &&
  pendingContextKey === currentContextKey &&
  historylessBootstrapSnapshot.length > 0 &&
  next.length > 0 &&
  nextHasHistoryCandles;

// Turns one candle into a short text with all its values. Two equal texts mean an equal candle.
const buildCandleSignature = (candle: RenderableChartCandle | undefined): string => {
  // No candle (for example the list is too short): empty text.
  if (!candle) {
    return '';
  }

  return `${candle.time}:${candle.open}:${candle.high}:${candle.low}:${candle.close}:${candle.volume ?? 0}:${candle.tickVolume ?? ''}:${candle.realVolume ?? ''}`;
};

// Tells if a candle time sits exactly on the start of a time step of this timeframe (for example
// an M5 candle must start at :00, :05, :10 ...).
// Source of truth for timeframe maths (bucket starts, expected next bar,
// gap counting) lives in `domain/candles/core/timeframeUtils`. The chart's
// gap logic delegates to it so we can never drift from the canonical
// behaviour — D1/W1 align to UTC day/week, MN respects calendar months
// with variable bucket length, etc.
const isCandleAlignedToTimeframe = (
  time: number,
  timeframe: string,
): boolean => {
  // A broken or negative time is never aligned.
  if (!Number.isFinite(time) || time < 0) {
    return false;
  }

  const normalized = normalizeTimeframe(timeframe);

  // Daily, weekly and monthly candles: ask the calendar helper where the step starts. Time zero (1
  // January 1970) counts as aligned.
  // Calendar-aligned timeframes need real-date arithmetic via getBucketStart.
  // (We can't use it for non-calendar timeframes because `normalizeTimestampToSeconds`
  // inside it rejects time === 0 — and that's fine for a phone-clock chart but
  // breaks the modulo-style alignment check when called with a unix epoch.)
  if (normalized === 'D1' || normalized === 'W1' || normalized === 'MN') {
    if (time === 0) {
      return true;
    }

    return getBucketStart(time, timeframe) === time;
  }

  // Other timeframes: the time must divide evenly by the step length in seconds.
  const intervalSeconds = getTimeframeSeconds(normalized);

  return intervalSeconds > 0 && time % intervalSeconds === 0;
};

// Measures the gap between two times for the given timeframe. Returns how many whole bars are
// missing, the missing seconds, and a label for the screen.
/**
 * Format a gap in terms of the active timeframe. The bar count comes from
 * the canonical `getBucketGapCount` helper (handles calendar-month MN bars
 * properly) so the same gap reported on M5 vs H1 gives different bar
 * totals — exactly what the user expects when switching timeframes.
 *
 * Examples:
 *   M1 gap = 5min  →  `5 bars`
 *   M5 gap = 5min  →  `1 bar`
 *   M5 gap = 17min →  `3 bars (17m 0s)` (sub-bar leftover shown)
 *   M5 gap = 30s   →  `30s` (sub-bar — bar count would be misleading)
 */
export const formatCandleGapForTimeframe = (
  fromTime: number,
  toTime: number,
  timeframe: string,
): { label: string; missingBars: number; missingSeconds: number } => {
  // Clean the input times: whole seconds, never negative, and the end never before the start.
  const safeFrom = Math.max(0, Math.floor(Number.isFinite(fromTime) ? fromTime : 0));
  const safeTo = Math.max(safeFrom, Math.floor(Number.isFinite(toTime) ? toTime : 0));
  const missingSeconds = Math.max(0, safeTo - safeFrom);

  // No time between them: no gap.
  if (missingSeconds === 0) {
    return { label: '0s', missingBars: 0, missingSeconds };
  }

  // How many bar steps fit in the gap.
  const missingBars = getBucketGapCount(safeFrom, safeTo, timeframe);

  // Less than one bar: show only the time, for example "30s".
  if (missingBars === 0) {
    return {
      label: formatCandleGapDuration(missingSeconds),
      missingBars: 0,
      missingSeconds,
    };
  }

  // "1 bar" or "N bars".
  const barsLabel = missingBars === 1 ? '1 bar' : `${missingBars} bars`;

  // Is the gap exactly a whole number of bars? Monthly bars never count as exact, because months
  // have different lengths.
  // For non-MN timeframes the bar boundary is exact, so check whether the
  // gap is a clean multiple. (For MN we always append the duration since
  // calendar months vary and a numeric multiple wouldn't be reliable.)
  const tfSeconds = getTimeframeSeconds(timeframe);
  const isCleanMultiple = normalizeTimeframe(timeframe) !== 'MN' && missingSeconds === missingBars * tfSeconds;

  // Exact: show only the bar count.
  if (isCleanMultiple) {
    return { label: barsLabel, missingBars, missingSeconds };
  }

  // Not exact: show the bar count and the real time, for example "3 bars (17m 0s)".
  return {
    label: `${barsLabel} (${formatCandleGapDuration(missingSeconds)})`,
    missingBars,
    missingSeconds,
  };
};

/**
 * Turns seconds into short text such as "1d 2h 5m 0s". Units bigger than the first non-zero unit
 * are left out, so 90 seconds becomes "1m 30s".
 */
export const formatCandleGapDuration = (seconds: number): string => {
  // Split the seconds into days, hours, minutes and seconds.
  const totalSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;
  const parts: string[] = [];

  // Add each unit once a bigger unit is shown or this unit is not zero. Seconds are always shown.
  if (days > 0) {
    parts.push(`${days}d`);
  }

  if (hours > 0 || parts.length > 0) {
    parts.push(`${hours}h`);
  }

  if (minutes > 0 || parts.length > 0) {
    parts.push(`${minutes}m`);
  }

  parts.push(`${remainingSeconds}s`);

  return parts.join(' ');
};

/**
 * Finds the most recent place where candles are missing, or null when there is none. When "now" is
 * given, a gap between the last candle and now counts first (for example the feed stopped).
 * Otherwise the newest gap between two candles is returned.
 */
export const resolveLatestCandleGap = (
  candles: RenderableChartCandle[],
  timeframe: string,
  options: { nowSeconds?: number } = {},
): ChartCandleGap | null => {
  // Copy the candles with a valid time, and note whether they are already in time order.
  const sortedCandles: RenderableChartCandle[] = [];
  let sorted = true;
  let previousTime = -Infinity;
  for (const candle of candles) {
    if (!Number.isFinite(candle.time)) {
      continue;
    }

    if (candle.time < previousTime) {
      sorted = false;
    }

    previousTime = candle.time;
    sortedCandles.push(candle);
  }

  // Sort them by time only when needed.
  if (!sorted) {
    sortedCandles.sort((left, right) => left.time - right.time);
  }

  // No usable candles: no gap.
  if (sortedCandles.length === 0) {
    return null;
  }

  // If the last two candles do not fit this timeframe, the list still holds the old timeframe's
  // data (the user just switched). Report no gap until the new data arrives.
  // Bucket-alignment guard: when the user changes timeframe the chart goes
  // through a transient where the candles array is still the *old*
  // timeframe's data while `chartTimeframe` already updated to the new
  // value. Computing a gap during that window produces nonsense numbers
  // (e.g. M1 candles read against an M5 expected interval claim ~4-bar
  // gaps everywhere). If the most recent candles aren't bucket-aligned to
  // the requested timeframe, suppress the gap until the candle stream
  // catches up.
  const lastCandle = sortedCandles[sortedCandles.length - 1];
  if (!isCandleAlignedToTimeframe(lastCandle.time, timeframe)) {
    return null;
  }

  if (sortedCandles.length >= 2) {
    const previousCandle = sortedCandles[sortedCandles.length - 2];
    if (!isCandleAlignedToTimeframe(previousCandle.time, timeframe)) {
      return null;
    }
  }

  // One candle alone cannot show a gap.
  if (sortedCandles.length < 2) {
    return null;
  }

  // The current time in seconds, if the caller gave one.
  const nowSeconds = Math.floor(Number.isFinite(options.nowSeconds) ? Number(options.nowSeconds) : 0);

  // Check the gap from the last candle up to now.
  if (nowSeconds > 0) {
    const expectedTime = getExpectedNextCandleTime(lastCandle.time, timeframe);

    // The next candle should already exist. Report it when at least one whole bar is missing.
    if (nowSeconds > expectedTime) {
      const gap = formatCandleGapForTimeframe(expectedTime, nowSeconds, timeframe);
      if (gap.missingBars >= 1) {
        return {
          fromTime: lastCandle.time,
          expectedTime,
          toTime: nowSeconds,
          missingSeconds: gap.missingSeconds,
          missingBars: gap.missingBars,
          label: gap.label,
        };
      }
    }
  }

  // Check each pair of neighbour candles, newest first.
  // Walk pairs from latest backward — return the most recent in-between gap.
  for (let index = sortedCandles.length - 2; index >= 0; index -= 1) {
    const current = sortedCandles[index];
    const next = sortedCandles[index + 1];
    const expectedTime = getExpectedNextCandleTime(current.time, timeframe);

    // The next candle came on time: no gap here.
    if (next.time <= expectedTime) {
      continue;
    }

    // Report the first gap of at least one whole bar.
    const gap = formatCandleGapForTimeframe(expectedTime, next.time, timeframe);
    if (gap.missingBars >= 1) {
      return {
        fromTime: current.time,
        expectedTime,
        toTime: next.time,
        missingSeconds: gap.missingSeconds,
        missingBars: gap.missingBars,
        label: gap.label,
      };
    }
  }

  // No gap found.
  return null;
};

/**
 * Builds the short summary of a candle list. tailSize sets how many of the last candles are
 * included in the "tail" signature (default 12).
 */
export const buildChartSeriesSnapshot = (
  candles: RenderableChartCandle[],
  tailSize: number = 12,
): ChartSeriesSnapshot => {
  // Empty list: use the shared empty snapshot.
  if (candles.length === 0) {
    return EMPTY_CHART_SERIES_SNAPSHOT;
  }

  // The first, last and second-to-last candles, and the few candles before the last one.
  const first = candles[0];
  const last = candles[candles.length - 1];
  const previousLast = candles[candles.length - 2];
  const tailWithoutLast = candles.slice(Math.max(0, candles.length - tailSize), candles.length - 1);

  // Store the count, the first and last times, and the signature texts.
  return {
    length: candles.length,
    firstTime: first?.time ?? null,
    lastTime: last?.time ?? null,
    lastSignature: buildCandleSignature(last),
    previousLastSignature: buildCandleSignature(previousLast),
    tailWithoutLastSignature: tailWithoutLast.map(buildCandleSignature).join('|'),
  };
};

/**
 * Compares the old and new snapshots and picks how the chart should be updated.
 */
export const getChartSeriesUpdateMode = (
  previous: ChartSeriesSnapshot,
  next: ChartSeriesSnapshot,
): ChartSeriesUpdateMode => {
  // The new list is empty: do nothing.
  if (next.length === 0) {
    return 'noop';
  }

  // Nothing was drawn before: send everything.
  if (previous.length === 0) {
    return 'full_reload';
  }

  // The list starts at another time (for example older history was loaded): send everything.
  if (next.firstTime !== previous.firstTime) {
    return 'full_reload';
  }

  // Candles were removed, or more than one was added: send everything.
  if (next.length < previous.length || next.length > previous.length + 1) {
    return 'full_reload';
  }

  // Exactly one new candle: send only the end, but only if the candle before it is unchanged.
  if (next.length === previous.length + 1) {
    return next.previousLastSignature === previous.lastSignature ? 'incremental' : 'full_reload';
  }

  // Same count, same last candle and same tail: nothing changed.
  if (
    next.lastSignature === previous.lastSignature &&
    next.tailWithoutLastSignature === previous.tailWithoutLastSignature
  ) {
    return 'noop';
  }

  // Same count, same last time and same tail: only the last (still forming) candle changed.
  if (
    next.lastTime === previous.lastTime &&
    next.tailWithoutLastSignature === previous.tailWithoutLastSignature
  ) {
    return 'incremental';
  }

  // Anything else: send everything.
  return 'full_reload';
};
