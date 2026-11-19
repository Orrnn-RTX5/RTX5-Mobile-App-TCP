// =============================================================================
// FILE: areaChartDirection.ts
//
// What this file does:
// Decides the colour of the Area chart. The Area chart is the chart type that draws one filled
// line instead of candles. When the price went up over the shown period the area uses the "up"
// candle colour, when it went down it uses the "down" colour, and when this cannot be told it uses
// the normal line colour.
//
// Main pieces, in order:
// 1. Types for the direction ("up", "down", "unknown") and for one price point.
// 2. resolvePointValue: reads the price of one point (its value, or its close price).
// 3. resolveAreaChartDirection: compares the first and the last price of a list of points.
// 4. resolveAreaChartDirectionForRange: the same, but for the time range the user picked (Auto, 1
//    Day, 5 Days, ...). Auto and 1 Day use the daily change from the Quotes feed.
// 5. resolveAreaChartColor: turns the direction into a colour from the user's chart colours.
//
// Used by the chart screens and the live chart preview. It uses the shared time-range helper from
// the time range presets file.
// =============================================================================

// The user's chart colour settings, the default number of visible bars, and the helper that cuts
// candles to a chosen time range.
import type { ChartColorsConfig } from '../../state/userPreferences';
import { CHART_DEFAULT_VISIBLE_BAR_MAX } from './ChartScreen.constants';
import {
  filterCandlesForChartTimeRange,
  type ChartTimeRange,
} from './timeRangePresets';

/**
 * Which way the price moved over the shown period. "unknown" means there is not enough data.
 */
export type AreaChartDirection = 'up' | 'down' | 'unknown';

/**
 * One point of the Area chart: a time (in seconds) and a price. The price may come as "value"
 * (line data) or "close" (candle data).
 */
export type AreaChartDirectionPoint = Readonly<{
  time: number;
  value?: number | null;
  close?: number | null;
}>;

// A cleaned point that surely has a usable price.
type NormalizedAreaChartPoint = Readonly<{
  time: number;
  value: number;
}>;

// Reads the price of one point. Returns null when the point has no real number.
const resolvePointValue = (point: AreaChartDirectionPoint): number | null => {
  // Line data: the price is in "value".
  if (typeof point.value === 'number' && Number.isFinite(point.value)) {
    return point.value;
  }

  // Candle data: use the close price.
  if (typeof point.close === 'number' && Number.isFinite(point.close)) {
    return point.close;
  }

  // Neither field holds a real number, so this point is skipped by the callers.
  return null;
};

/**
 * Resolves the Area color from the same period that is being rendered.
 *
 * The first usable point is a fixed period baseline and the latest usable
 * point is the terminal value. Sorting and last-write-wins timestamp handling
 * keep this stable even when a backend snapshot arrives out of order.
 */
export const resolveAreaChartDirection = (
  points: readonly AreaChartDirectionPoint[],
): AreaChartDirection => {
  // One entry per time. If the same time comes twice, the later point replaces the earlier one.
  const pointsByTime = new Map<number, NormalizedAreaChartPoint>();

  // Clean every point: skip points with a broken time or no price.
  for (const point of points) {
    if (!Number.isFinite(point.time)) {
      continue;
    }

    const value = resolvePointValue(point);
    if (value === null) {
      continue;
    }

    // Keep this point for its time (overwriting an older point with the same time).
    pointsByTime.set(point.time, { time: point.time, value });
  }

  // Put the points in time order, oldest first, because the server may send them out of order.
  const normalizedPoints = Array.from(pointsByTime.values()).sort(
    (left, right) => left.time - right.time,
  );

  // With fewer than two prices there is nothing to compare, so the direction is unknown.
  if (normalizedPoints.length < 2) {
    return 'unknown';
  }

  // Compare the first price with the last price. Equal prices count as "up".
  const baseline = normalizedPoints[0].value;
  const terminal = normalizedPoints[normalizedPoints.length - 1].value;

  return terminal >= baseline ? 'up' : 'down';
};

// Inputs for the range-based direction: the chosen range, the points, the date for a custom range,
// the daily change in percent from the Quotes feed, and how many bars Auto shows.
type AreaChartRangeDirectionOptions = Readonly<{
  range: ChartTimeRange;
  points: readonly AreaChartDirectionPoint[];
  customDateValue?: Date | null;
  dailyChangePct?: number | null;
  autoVisiblePointCount?: number;
}>;

/**
 * Resolves the performance direction represented by the selected range.
 *
 * Auto and 1 Day mirror the daily move shown on Quotes whenever that feed
 * value exists. Every other preset compares the first and last usable close
 * in the exact candle range selected by the shared time-range helper.
 */
export const resolveAreaChartDirectionForRange = ({
  range,
  points,
  customDateValue,
  dailyChangePct,
  autoVisiblePointCount = CHART_DEFAULT_VISIBLE_BAR_MAX,
}: AreaChartRangeDirectionOptions): AreaChartDirection => {
  // Auto or 1 Day, and the Quotes feed sent a daily change: use its sign so the chart colour
  // matches the up/down daily change the user sees on the Quotes screen.
  if (
    (range === 'auto' || range === '1d')
    && typeof dailyChangePct === 'number'
    && Number.isFinite(dailyChangePct)
  ) {
    return dailyChangePct >= 0 ? 'up' : 'down';
  }

  // Keep only the points inside the chosen time range.
  const rangePoints = filterCandlesForChartTimeRange(
    range,
    points,
    customDateValue,
  );

  // Any fixed range (5 Days, 1 Month, ...): compare first and last price inside that range.
  if (range !== 'auto') {
    return resolveAreaChartDirection(rangePoints);
  }

  // Auto without a daily change: look only at the bars that Auto shows on screen (the newest
  // ones). The count is at least 2; a broken count falls back to the default number of visible
  // bars.
  const requestedVisibleCount = Number.isFinite(autoVisiblePointCount)
    ? Math.max(2, Math.floor(autoVisiblePointCount))
    : CHART_DEFAULT_VISIBLE_BAR_MAX;

  return resolveAreaChartDirection(rangePoints.slice(-requestedVisibleCount));
};

/**
 * Picks the Area colour for a direction: the up-candle colour, the down-candle colour, or the
 * normal line colour when the direction is unknown.
 */
export const resolveAreaChartColor = (
  direction: AreaChartDirection,
  colors: Pick<
    ChartColorsConfig,
    'candlesUptrend' | 'candlesDowntrend' | 'lineBody'
  >,
): string => {
  // The price went up (or stayed the same): use the user's up-candle colour.
  if (direction === 'up') {
    return colors.candlesUptrend;
  }

  // The price went down: use the user's down-candle colour.
  if (direction === 'down') {
    return colors.candlesDowntrend;
  }

  // Not enough data to know: use the plain line colour.
  return colors.lineBody;
};
