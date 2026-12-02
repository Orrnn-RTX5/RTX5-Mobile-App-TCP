// =============================================================================
// FILE: chartCandleCountdown.ts
//
// What this file does:
// Works out the countdown shown on the chart: how much time is left until the current candle
// closes and a new one starts. A candle is one price bar that covers a fixed time, the timeframe
// (M1 = 1 minute, H1 = 1 hour, D1 = 1 day, MN = 1 month...).
//
// Main pieces, in order:
// 1. CHART_CANDLE_COUNTDOWN_FIXED_SECONDS: the length of each timeframe in seconds (also sent to
//    the chart WebView).
// 2. resolveChartCandleCloseTimeMs: when the current candle closes.
// 3. getChartCandleCountdownSeconds: whole seconds left until that close.
// 4. formatChartCandleCountdown: turns the seconds into text such as "04:59" or "23:59:59".
//
// Uses the shared timeframe helpers of the candle engine. Used by the countdown badge on the chart
// and by the chart WebView page.
// =============================================================================

// Timeframe helpers: start of a candle's time slot, start of the next slot, clean timeframe name,
// and a time reader that returns seconds.
import {
  getBucketStart,
  getExpectedNextCandleTime,
  normalizeTimeframeStrict,
  normalizeTimestampToSeconds,
} from '../../domain/candles/core/timeframeUtils';

// Length of each timeframe in seconds. A month has no fixed length, so MN is null.
export const CHART_CANDLE_COUNTDOWN_FIXED_SECONDS = Object.freeze({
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
  MN: null,
} as const);

// Inputs: open time of the current candle, the time now (for tests; default is the clock) and the
// timeframe.
type ChartCandleCountdownInput = Readonly<{
  candleOpenTime: unknown;
  nowMs?: number;
  timeframe: unknown;
}>;

/**
 * Returns when the current candle closes, in milliseconds, or null when the inputs are not usable.
 */
export const resolveChartCandleCloseTimeMs = (
  candleOpenTime: unknown,
  timeframe: unknown,
): number | null => {
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  const candleOpenSeconds = normalizeTimestampToSeconds(candleOpenTime);

  // Unknown timeframe or unreadable open time.
  if (!normalizedTimeframe || candleOpenSeconds === null) {
    return null;
  }

  // Move the open time to the exact start of its time slot (for example 10:00:00 for an H1
  // candle).
  const candleBucketOpenSeconds = getBucketStart(candleOpenSeconds, normalizedTimeframe);

  // The slot start could not be found.
  if (candleBucketOpenSeconds === null) {
    return null;
  }

  // The close is the start of the next slot.
  return getExpectedNextCandleTime(candleBucketOpenSeconds, normalizedTimeframe) * 1000;
};

/**
 * Returns the selected timeframe's remaining whole display seconds.
 *
 * The current candle timestamp is aligned to the selected timeframe's market
 * bucket before its close is calculated. Once that boundary is reached this
 * remains at zero until the candle engine receives the first tick for the next
 * bucket; this helper never creates bars.
 */
export const getChartCandleCountdownSeconds = ({
  candleOpenTime,
  nowMs = Date.now(),
  timeframe,
}: ChartCandleCountdownInput): number | null => {
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  const candleOpenSeconds = normalizeTimestampToSeconds(candleOpenTime);

  // Unknown timeframe, unreadable open time, or a broken clock value: no countdown.
  if (
    !normalizedTimeframe ||
    candleOpenSeconds === null ||
    !Number.isFinite(nowMs) ||
    nowMs < 0
  ) {
    return null;
  }

  // Find the slot start of the current candle, as above.
  const candleBucketOpenSeconds = getBucketStart(candleOpenSeconds, normalizedTimeframe);
  if (candleBucketOpenSeconds === null) {
    return null;
  }

  // Close time, the full length of the slot, and the seconds left (rounded up, never below 0).
  const closeTimeMs = getExpectedNextCandleTime(candleBucketOpenSeconds, normalizedTimeframe) * 1000;
  const bucketDurationSeconds = Math.max(
    0,
    Math.round(closeTimeMs / 1000 - candleBucketOpenSeconds),
  );

  const remainingSeconds = Math.max(0, Math.ceil((closeTimeMs - nowMs) / 1000));

  // A device clock that is behind the candle open must not display more than
  // one complete selected-timeframe bucket.
  return Math.min(bucketDurationSeconds, remainingSeconds);
};

// Writes a number with at least two digits (5 becomes "05").
const padCountdownUnit = (value: number): string => String(value).padStart(2, '0');

/**
 * Turns the seconds left into countdown text. Returns null when there is no valid number. The
 * format depends on the timeframe.
 */
export const formatChartCandleCountdown = (
  remainingSeconds: number | null,
  timeframe?: unknown,
): string | null => {
  // No countdown to show.
  if (remainingSeconds === null || !Number.isFinite(remainingSeconds) || remainingSeconds < 0) {
    return null;
  }

  // Split the seconds into days, hours, minutes and seconds. The "total" values are not cut by the
  // bigger unit (for example 90 total minutes).
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  const totalSeconds = Math.floor(remainingSeconds);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const totalHours = Math.floor(totalMinutes / 60);
  const hours = totalHours % 24;
  const days = Math.floor(totalHours / 24);

  // H1: minutes and seconds, like "59:30".
  if (normalizedTimeframe === 'H1') {
    return `${padCountdownUnit(totalMinutes)}:${padCountdownUnit(seconds)}`;
  }

  // H2..H12, D1, W1 and MN: total hours, minutes and seconds, like "03:59:30" or "120:00:00".
  if (
    normalizedTimeframe === 'H2'
    || normalizedTimeframe === 'H3'
    || normalizedTimeframe === 'H4'
    || normalizedTimeframe === 'H6'
    || normalizedTimeframe === 'H8'
    || normalizedTimeframe === 'H12'
  ) {
    return `${padCountdownUnit(totalHours)}:${padCountdownUnit(minutes)}:${padCountdownUnit(seconds)}`;
  }

  if (normalizedTimeframe === 'D1') {
    return `${padCountdownUnit(totalHours)}:${padCountdownUnit(minutes)}:${padCountdownUnit(seconds)}`;
  }

  if (normalizedTimeframe === 'W1' || normalizedTimeframe === 'MN') {
    return `${padCountdownUnit(totalHours)}:${padCountdownUnit(minutes)}:${padCountdownUnit(seconds)}`;
  }

  // Other timeframes, a day or more left: days first, like "1d 02:00:00".
  if (days > 0) {
    return `${days}d ${padCountdownUnit(hours)}:${padCountdownUnit(minutes)}:${padCountdownUnit(seconds)}`;
  }

  // An hour or more left: hours, minutes and seconds.
  if (totalHours > 0) {
    return `${padCountdownUnit(totalHours)}:${padCountdownUnit(minutes)}:${padCountdownUnit(seconds)}`;
  }

  // Less than an hour: minutes and seconds.
  return `${padCountdownUnit(totalMinutes)}:${padCountdownUnit(seconds)}`;
};
