// =============================================================================
// FILE: timeRangePresets.ts
//
// The chart's "Time Range" choices (1 Day, 5 Days, 1 Month, ..., All Data, Custom) and the maths
// behind them. A candle is one bar on the chart for one time step (the timeframe, such as M5 or
// H1). Times are in seconds. When the user picks a range, the chart can:
// - switch to a fitting timeframe (for example 1 Day uses M5 candles)
// - keep only the candles inside the range
// - move its view so the range fills the screen, with a little empty space on the right
// "Custom" means the user picked a start date; it shows about one week from that date. Main
// pieces, in order:
// - the range names, their screen labels and their matching timeframes
// - small helpers: label, timeframe, clean and sort candles, start time of a range
// - resolveChartTimeRangeBounds: the start and end time of a range for given candles
// - filterCandlesForChartTimeRange: the candles inside the range
// - resolveChartVisibleRange: the part of the time axis the chart should show
// Used by ChartScreen (native and web) and several chart components (headers, trade controls, the
// pending order preview chart and the meta overlay).
// =============================================================================

// Any candle with a start time in seconds.
type CandleLike = {
  time: number;
};

// A start and end time in seconds.
type ChartTimeRangeBounds = {
  from: number;
  to: number;
};

/**
 * All range choices. 'auto' means no range picked (the chart's normal view); 'ytd' means "year to
 * date" (from 1 January until now).
 */
export type ChartTimeRange =
  | 'auto'
  | '1d'
  | '5d'
  | '1m'
  | '3m'
  | '6m'
  | 'ytd'
  | '1y'
  | 'all'
  | 'custom';

// The text shown for each range (also used as translation keys).
const RANGE_LABELS: Record<Exclude<ChartTimeRange, 'custom'>, string> = {
  auto: 'Time Range',
  '1d': '1 Day',
  '5d': '5 Days',
  '1m': '1 Month',
  '3m': '3 Months',
  '6m': '6 Months',
  ytd: 'Year To Date',
  '1y': '1 Year',
  all: 'All Data',
};

// The timeframe that fits each range, so the screen holds a sensible number of candles. Auto, All
// Data and Custom keep the current timeframe.
const RANGE_TIMEFRAMES: Partial<Record<ChartTimeRange, string>> = {
  '1d': 'M5',
  '5d': 'H1',
  '1m': 'H4',
  '3m': 'D1',
  '6m': 'D1',
  ytd: 'D1',
  '1y': 'W1',
};

// Seconds in one day.
const DAY_SECONDS = 24 * 60 * 60;

/**
 * Returns the text for a range, for example "5 Days".
 */
export function getChartTimeRangeLabel(range: ChartTimeRange) {
  if (range === 'custom') {
    return 'Custom';
  }

  return RANGE_LABELS[range];
}

/**
 * Returns the timeframe that fits a range, or nothing when the range keeps the current one.
 */
export function getChartTimeframeForRange(range: ChartTimeRange) {
  return RANGE_TIMEFRAMES[range];
}

// Drops candles with a broken time and returns the rest sorted from oldest to newest. It only
// sorts when the list is not already in order.
function normalizeCandles<T extends CandleLike>(candles: readonly T[]) {
  const normalized: T[] = [];
  let sorted = true;
  let previousTime = -Infinity;

  // Keep each candle with a real time, and note if any is older than the one before.
  for (const candle of candles) {
    if (!Number.isFinite(candle.time)) {
      continue;
    }

    if (candle.time < previousTime) {
      sorted = false;
    }

    previousTime = candle.time;
    normalized.push(candle);
  }

  // Sort only when needed.
  return sorted ? normalized : normalized.sort((left, right) => left.time - right.time);
}

// Returns the start time of a fixed range, counted back from the newest candle.
function getRangeStartTimestamp(range: Exclude<ChartTimeRange, 'auto' | 'all' | 'custom'>, latestTime: number) {
  // Year to date: 1 January (UTC) of the newest candle's year.
  if (range === 'ytd') {
    const latestDate = new Date(latestTime * 1000);
    return Date.UTC(latestDate.getUTCFullYear(), 0, 1) / 1000;
  }

  // Other ranges: a number of days back (a month counts as 30 days, a year as 365).
  const durationDays: Record<Exclude<ChartTimeRange, 'auto' | 'all' | 'custom' | 'ytd'>, number> = {
    '1d': 1,
    '5d': 5,
    '1m': 30,
    '3m': 90,
    '6m': 182,
    '1y': 365,
  };

  return latestTime - durationDays[range] * DAY_SECONDS;
}

// Returns the start and end time of a range for these candles, never outside the candles' own
// first and last time. Returns null when there are no candles, or Custom has no date.
function resolveChartTimeRangeBounds<T extends CandleLike>(
  range: ChartTimeRange,
  candles: readonly T[],
  customDateValue?: Date | null,
): ChartTimeRangeBounds | null {
  // Clean and sort the candles; stop when none are left.
  const normalizedCandles = normalizeCandles(candles);
  if (normalizedCandles.length === 0) {
    return null;
  }

  // The oldest and newest candle times.
  const firstTime = normalizedCandles[0]?.time ?? 0;
  const lastTime = normalizedCandles[normalizedCandles.length - 1]?.time ?? firstTime;

  // No range or All Data: the whole candle list.
  if (range === 'auto' || range === 'all') {
    return {
      from: firstTime,
      to: lastTime,
    };
  }

  // Custom: one week from the picked date, kept inside the candle list.
  if (range === 'custom') {
    // The user has not picked a date yet.
    if (!customDateValue) {
      return null;
    }

    const requestedFrom = Math.floor(customDateValue.getTime() / 1000);

    return {
      from: Math.max(firstTime, requestedFrom),
      to: Math.min(lastTime, requestedFrom + DAY_SECONDS * 7),
    };
  }

  // Fixed ranges: from the range start (but not before the oldest candle) to the newest candle.
  return {
    from: Math.max(firstTime, getRangeStartTimestamp(range, lastTime)),
    to: lastTime,
  };
}

/**
 * Returns only the candles inside the chosen range, sorted by time. If nothing falls inside, it
 * returns a sensible fallback instead of an empty chart.
 */
export function filterCandlesForChartTimeRange<T extends CandleLike>(
  range: ChartTimeRange,
  candles: readonly T[],
  customDateValue?: Date | null,
) {
  // No candles, no range, or All Data: return all (clean, sorted) candles.
  const normalizedCandles = normalizeCandles(candles);
  if (normalizedCandles.length === 0 || range === 'auto' || range === 'all') {
    return normalizedCandles;
  }

  // Find the range; if it cannot be found (Custom with no date), return all candles.
  const bounds = resolveChartTimeRangeBounds(range, normalizedCandles, customDateValue);
  if (!bounds) {
    return normalizedCandles;
  }

  // Keep the candles inside the range; return them if there are any.
  const filteredCandles = normalizedCandles.filter((candle) => candle.time >= bounds.from && candle.time <= bounds.to);
  if (filteredCandles.length > 0) {
    return filteredCandles;
  }

  // Custom date with no candles in its week: show a week of real data instead.
  if (range === 'custom' && customDateValue) {
    const firstTime = normalizedCandles[0]?.time ?? 0;
    const lastTime = normalizedCandles[normalizedCandles.length - 1]?.time ?? firstTime;
    const requestedFrom = Math.floor(customDateValue.getTime() / 1000);

    // The picked date is before the oldest candle: show the first week of data.
    if (requestedFrom < firstTime) {
      const fallbackTo = Math.min(firstTime + DAY_SECONDS * 7, lastTime);
      return normalizedCandles.filter((candle) => candle.time >= firstTime && candle.time <= fallbackTo);
    }

    // The picked date is after the data: show the last week of data.
    const fallbackFrom = Math.max(firstTime, lastTime - DAY_SECONDS * 7);

    return normalizedCandles.filter((candle) => candle.time >= fallbackFrom && candle.time <= lastTime);
  }

  // Any other case: all candles.
  return normalizedCandles;
}

/**
 * Returns the part of the time axis the chart should show for a range, with some empty space after
 * the newest candle. Returns null when the chart should keep its normal view (no candles, Auto, or
 * Custom with no date).
 */
export function resolveChartVisibleRange<T extends CandleLike>(
  range: ChartTimeRange,
  candles: readonly T[],
  customDateValue?: Date | null,
) {
  // Clean and sort the candles; stop when none are left.
  const normalizedCandles = normalizeCandles(candles);
  if (normalizedCandles.length === 0) {
    return null;
  }

  // The oldest and newest candle times.
  const firstTime = normalizedCandles[0]?.time ?? 0;
  const lastTime = normalizedCandles[normalizedCandles.length - 1]?.time ?? firstTime;

  // The average time between candles (at least 60 seconds).
  const averageStep =
    normalizedCandles.length > 1
      ? Math.max((lastTime - firstTime) / (normalizedCandles.length - 1), 60)
      : 60;

  // Empty space after the newest candle: about two candles wide.
  const rightPadding = Math.max(averageStep * 2, 60);

  // All Data: from the oldest candle to just after the newest.
  if (range === 'all') {
    return {
      from: firstTime,
      to: lastTime + rightPadding,
    };
  }

  // Custom: from the picked date (not before the oldest candle) to one week later, but not past
  // the newest candle plus the empty space.
  if (range === 'custom') {
    // No date picked yet: keep the normal view.
    if (!customDateValue) {
      return null;
    }

    const from = Math.floor(customDateValue.getTime() / 1000);

    return {
      from: Math.max(firstTime, from),
      to: Math.min(Math.max(from + DAY_SECONDS * 7, from + rightPadding), lastTime + rightPadding),
    };
  }

  // Auto: keep the chart's normal view.
  if (range === 'auto') {
    return null;
  }

  // Fixed ranges: from the range start to just after the newest candle.
  const bounds = resolveChartTimeRangeBounds(range, normalizedCandles, customDateValue);
  const start = bounds?.from ?? firstTime;

  return {
    from: Math.max(firstTime, start),
    to: lastTime + rightPadding,
  };
}
