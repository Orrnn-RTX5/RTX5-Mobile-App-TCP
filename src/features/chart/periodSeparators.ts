// =============================================================================
// FILE: periodSeparators.ts
//
// Finds where to draw the thin vertical "period separator" lines on the chart, like in MT5
// (MetaTrader 5). A separator marks where a new day, week, month or year starts, or where a big
// time gap in the candles is (for example a weekend or a holiday). A candle is one bar on the
// chart for one time step (the timeframe, such as M5 or H1). Times are in seconds and dates are
// read in UTC (world time, no local time zone). Main pieces, in order:
// - types and default options (all separator kinds turned on)
// - date helpers: split a time into year / month / day / week start
// - resolveBoundaryType: which kind of period starts between two candles
// - hasLargeGap: is the space between two candles much bigger than normal
// - getPeriodSeparators: the list of separators for a candle list
// - getMarketCloseSeparator: the last candle before the market closes
// Used by ChartScreen.native.tsx, which sends the result to the chart WebView to draw.
// =============================================================================

// Timeframe helpers: the next expected candle time, the length of a timeframe, and the standard
// timeframe name.
import {
  getExpectedNextCandleTime,
  getTimeframeSeconds,
  normalizeTimeframe,
} from '../../domain/candles/core/timeframeUtils';

/**
 * The kinds of separator line.
 */
export type PeriodSeparatorType = 'day' | 'week' | 'month' | 'gap' | 'year' | 'market_close';

/**
 * The only candle field needed here: its start time in seconds.
 */
export type PeriodSeparatorCandle = {
  time: number;
};

/**
 * One separator: the candle time where it is drawn, that candle's place in the list, and its kind.
 */
export type PeriodSeparator = {
  time: number;
  index: number;
  type: PeriodSeparatorType;
};

/**
 * Settings: turn all separators on or off, turn each kind on or off, and how many times bigger
 * than one candle step a gap must be to count as a big gap.
 */
export type PeriodSeparatorOptions = {
  periodSeparators?: boolean;
  showDaily?: boolean;
  showWeekly?: boolean;
  showMonthly?: boolean;
  showYearly?: boolean;
  showGapSeparators?: boolean;
  gapMultiplier?: number;
};

/**
 * Defaults: everything on; a gap counts when it is more than 3 candle steps.
 */
export const DEFAULT_PERIOD_SEPARATOR_OPTIONS = {
  periodSeparators: true,
  showDaily: true,
  showWeekly: true,
  showMonthly: true,
  showYearly: true,
  showGapSeparators: true,
  gapMultiplier: 3,
} satisfies Required<PeriodSeparatorOptions>;

// Day lines are only drawn on timeframes shorter than one day (on D1 every candle is a new day).
const DAILY_SEPARATOR_TIMEFRAMES = new Set(['M1', 'M5', 'M15', 'M30', 'H1', 'H4']);

// Splits a time into its UTC year, month, day of month and the start of its week.
const toUtcParts = (timeSeconds: number) => {
  const date = new Date(timeSeconds * 1000);

  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    weekStart: getUtcWeekStartSeconds(date),
  };
};

// Returns the time of Monday 00:00 UTC of the week that holds this date.
const getUtcWeekStartSeconds = (date: Date): number => {
  // Start of the same day, then go back to Monday (getUTCDay counts Sunday as 0, so it is
  // shifted).
  const dayStartSeconds = Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000,
  );

  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return dayStartSeconds - daysSinceMonday * 24 * 60 * 60;
};

// True when the value is a real number above zero.
const isFinitePositiveTime = (time: unknown): time is number =>
  typeof time === 'number' && Number.isFinite(time) && time > 0;

// Tells which kind of period starts between two neighbour candles, or null when none. Only the
// biggest kind is returned (a new year beats a new month, and so on).
const resolveBoundaryType = (
  previousTime: number,
  currentTime: number,
  timeframe: string,
  options: Required<PeriodSeparatorOptions>,
): PeriodSeparatorType | null => {
  // Compare the dates of the two candles. A new year is also a new month, and a new month is also
  // a new day.
  const previous = toUtcParts(previousTime);
  const current = toUtcParts(currentTime);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const yearChanged = current.year !== previous.year;
  const monthChanged = yearChanged || current.month !== previous.month;
  const weekChanged = current.weekStart !== previous.weekStart;
  const dayChanged = monthChanged || current.day !== previous.day;

  // Year lines only on weekly and monthly charts.
  if (options.showYearly && yearChanged && (normalizedTimeframe === 'W1' || normalizedTimeframe === 'MN')) {
    return 'year';
  }

  // Month lines on every chart except the monthly one (where every candle is a new month).
  if (options.showMonthly && monthChanged && normalizedTimeframe !== 'MN') {
    return 'month';
  }

  // Week lines on every chart below weekly.
  if (options.showWeekly && weekChanged && normalizedTimeframe !== 'W1' && normalizedTimeframe !== 'MN') {
    return 'week';
  }

  // Day lines only on charts below daily.
  if (options.showDaily && dayChanged && DAILY_SEPARATOR_TIMEFRAMES.has(normalizedTimeframe)) {
    return 'day';
  }

  return null;
};

// True when the time between two candles is much longer than normal: more than the set number of
// candle steps, and later than the time the next candle was expected.
const hasLargeGap = (
  previousTime: number,
  currentTime: number,
  timeframe: string,
  gapMultiplier: number,
): boolean => {
  const expectedSeconds = getTimeframeSeconds(timeframe);

  // Unknown step length: cannot judge a gap.
  if (!Number.isFinite(expectedSeconds) || expectedSeconds <= 0) {
    return false;
  }

  const expectedNextTime = getExpectedNextCandleTime(previousTime, timeframe);
  const gapThreshold = expectedSeconds * Math.max(1, gapMultiplier);

  return currentTime > previousTime && currentTime - previousTime > gapThreshold && currentTime > expectedNextTime;
};

/**
 * Returns all separator lines for a candle list, in time order. Each candle gets at most one line.
 */
export const getPeriodSeparators = (
  candles: readonly PeriodSeparatorCandle[],
  timeframe: string,
  rawOptions: PeriodSeparatorOptions = {},
): PeriodSeparator[] => {
  // Start from the defaults and apply the caller's settings on top.
  const options: Required<PeriodSeparatorOptions> = {
    ...DEFAULT_PERIOD_SEPARATOR_OPTIONS,
    ...rawOptions,
  };

  // Separators are turned off, or there are too few candles to compare.
  if (!options.periodSeparators || candles.length < 2) {
    return [];
  }

  // The result list, and the candle times that already have a line.
  const separators: PeriodSeparator[] = [];
  const seenTimes = new Set<number>();

  // Compare each candle with the one before it.
  for (let index = 1; index < candles.length; index += 1) {
    const previousTime = candles[index - 1]?.time;
    const currentTime = candles[index]?.time;

    // Skip pairs with a broken time.
    if (!isFinitePositiveTime(previousTime) || !isFinitePositiveTime(currentTime)) {
      continue;
    }

    // A new period wins; if there is none, check for a big gap.
    const boundaryType = resolveBoundaryType(previousTime, currentTime, timeframe, options);
    const separatorType =
      boundaryType ??
      (options.showGapSeparators && hasLargeGap(previousTime, currentTime, timeframe, options.gapMultiplier)
        ? 'gap'
        : null);

    // No line here, or this time already has one (duplicate candles).
    if (!separatorType || seenTimes.has(currentTime)) {
      continue;
    }

    // Add the line at the newer candle.
    separators.push({
      time: currentTime,
      index,
      type: separatorType,
    });

    seenTimes.add(currentTime);
  }

  return separators;
};

/**
 * Finds the last candle before the market's session close time, so the chart can draw a "market
 * closed" line there. Returns null when there is no usable close time or no such candle. The
 * timeframe is not used.
 */
export const getMarketCloseSeparator = (
  candles: readonly PeriodSeparatorCandle[],
  _timeframe: string,
  sessionClose: unknown,
): PeriodSeparator | null => {
  // No candles: no line.
  if (candles.length === 0) {
    return null;
  }

  // The close time may come as a number or as text; anything else is not usable.
  const parsedClose = typeof sessionClose === 'number'
    ? sessionClose
    : typeof sessionClose === 'string' && sessionClose.trim()
      ? Number(sessionClose)
      : Number.NaN;

  // Very large numbers are milliseconds; turn them into seconds.
  const closeSeconds = parsedClose > 10_000_000_000 ? parsedClose / 1000 : parsedClose;

  // No real close time.
  if (!Number.isFinite(closeSeconds) || closeSeconds <= 0) {
    return null;
  }

  // The place of the last candle before the close; -1 means none found yet.
  let boundaryIndex = -1;

  // Walk the candles from oldest to newest.
  for (let index = 0; index < candles.length; index += 1) {
    const candleTime = candles[index]?.time;

    // Skip candles with a broken time.
    if (!isFinitePositiveTime(candleTime)) {
      continue;
    }

    // This candle started before the close: remember it and keep going.
    // The backend close is exclusive. Direct comparison respects broker-local
    // D1/W1/MN rollovers instead of forcing those candles onto UTC buckets.
    if (candleTime < closeSeconds) {
      boundaryIndex = index;
      continue;
    }

    // The first candle at or after the close: stop.
    break;
  }

  // Every candle is at or after the close: no line.
  if (boundaryIndex < 0) {
    return null;
  }

  // The "market close" line at that last candle.
  return {
    time: candles[boundaryIndex].time,
    index: boundaryIndex,
    type: 'market_close',
  };
};
