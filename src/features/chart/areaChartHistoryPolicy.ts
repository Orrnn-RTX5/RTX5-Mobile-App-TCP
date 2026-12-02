// =============================================================================
// FILE: areaChartHistoryPolicy.ts
//
// What this file does:
// Decides how many candles of history the app asks the server for when the chart type is Area (one
// filled line instead of candles). Area is an overview, so it asks for more candles than the
// normal chart, with a fixed amount per timeframe (M1 = 1 minute candles, H1 = 1 hour, D1 = 1 day,
// MN = 1 month, and so on).
//
// Main pieces, in order:
// 1. A table of how many candles to load per timeframe for Area.
// 2. resolveAreaChartHistoryTarget: the number of candles to load for one timeframe.
// 3. resolveAreaChartVisibleBarTarget: the same number, but never more than a render limit.
// 4. resolveChartHistoryTarget: the number for any chart type (Area uses the table, other types
//    use the normal first-load amount).
//
// Used by the chart screen and by the hook that loads more Area history.
// =============================================================================

// The helper that cleans a timeframe name (for example "h1" to "H1"), and the normal candle
// amounts used by the live candle stream: the first-load amount and the page amount.
import type { Timeframe } from '../../domain/candles/core/candleTypes';
import { normalizeTimeframeStrict } from '../../domain/candles/core/timeframeUtils';
import {
  INITIAL_HISTORY_LIMIT,
  PAGINATED_HISTORY_LIMIT,
} from '../../domain/candles/stream/liveCandleStream/types';

// Number of candles to load for Area per timeframe. Longer timeframes need fewer candles to cover
// a long period. M1 uses one normal page of history. Frozen so nobody changes it by mistake.
/**
 * Area is an overview of the selected candle timeframe, not a second date-range
 * selector. These bounded targets ask for genuine closes at that timeframe so
 * the line can be compressed without interpolating or inventing price points.
 */
const AREA_HISTORY_TARGET_BY_TIMEFRAME: Readonly<Record<Timeframe, number>> = Object.freeze({
  M1: PAGINATED_HISTORY_LIMIT,
  M2: 480,
  M3: 460,
  M4: 440,
  M5: 420,
  M6: 400,
  M10: 380,
  M12: 370,
  M15: 360,
  M20: 340,
  M30: 320,
  H1: 280,
  H2: 265,
  H3: 250,
  H4: 240,
  H6: 235,
  H8: 230,
  H12: 225,
  D1: 220,
  W1: 180,
  MN: 144,
});

/**
 * How many candles to load for the Area chart on this timeframe.
 */
export const resolveAreaChartHistoryTarget = (timeframe: string): number => {
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);

  // Unknown timeframe name: fall back to the normal first-load amount.
  if (!normalizedTimeframe) {
    return INITIAL_HISTORY_LIMIT;
  }

  return AREA_HISTORY_TARGET_BY_TIMEFRAME[normalizedTimeframe];
};

/**
 * How many Area bars to aim for, capped by an optional render limit (at least 1 bar).
 */
export const resolveAreaChartVisibleBarTarget = (
  timeframe: string,
  renderLimit?: number | null,
): number => {
  const historyTarget = resolveAreaChartHistoryTarget(timeframe);

  // No usable render limit was given: use the full Area amount.
  if (typeof renderLimit !== 'number' || !Number.isFinite(renderLimit)) {
    return historyTarget;
  }

  // Use the smaller of the two numbers, rounded down, and never less than 1.
  return Math.max(1, Math.min(historyTarget, Math.floor(renderLimit)));
};

/**
 * How many candles to load for any chart type. Only Area loads the bigger amount.
 */
export const resolveChartHistoryTarget = (
  chartType: string,
  timeframe: string,
): number => chartType === 'area'
  ? resolveAreaChartHistoryTarget(timeframe)
  : INITIAL_HISTORY_LIMIT;

// The same table, shared under a public name (tests read it).
export const AREA_CHART_HISTORY_TARGETS = AREA_HISTORY_TARGET_BY_TIMEFRAME;

