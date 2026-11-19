// =============================================================================
// FILE: markerCollections.ts
//
// What this file does:
// Builds the small markers drawn on candles (arrows, circles, squares) and offers helpers to add
// lines and markers to a list without duplicates. A candle is one bar of the chart with open,
// high, low and close prices for one time period.
//
// Main pieces, in order:
// 1. sanitizeCandles: removes broken candles and sorts them by time.
// 2. addUniquePriceLine / addUniqueMarker: store a line or marker by id, skipping bad values.
// 3. findNearestCandleTime: finds the candle closest to a given time.
// 4. buildPatternMarkers: arrows on candles with a long tail (only when the "patterns" tool is
//    on).
// 5. buildTradingSignalMarkers: one "Signal"/"Trend" arrow on the last candle from two averages.
// 6. buildHmrMarkers: "HMR" squares on candles with an unusually big high-to-low range.
// 7. buildClosedPositionMarkers: a grey dot or square where recent closed trades ended.
//
// All are plain functions (no React state), so the main payload builder can combine them freely.
// =============================================================================

// Colour helper, types and other helpers from this folder.
import { resolveLiveChartPnlColor } from './livePnlColors';

/**
 * Marker collection helpers and per-feature builders (patterns, signals, HMR,
 * closed positions). Each builder is a pure function so they can be composed
 * inside `buildChartOverlayPayload` without touching React state.
 */
import type { ClosedPosition } from '../../../api/positions';
import type { ChartColorsConfig } from '../../../state/userPreferences';
import { normalizeChartOverlaySymbol } from './symbolUtils';
import { toUpper } from './orderHelpers';
import {
  MAX_CLOSED_POSITION_MARKERS,
  MAX_HMR_MARKERS,
  type ChartOverlayCandle,
  type ChartOverlayMarker,
  type ChartOverlayPriceLine,
} from './types';

// Keeps a marker size between 1 and 1.8 (1 when missing), so markers never get too big.
const clampMarkerSize = (value: number | undefined): number => {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(value ?? 1, 1.8));
};

/**
 * Keeps only candles where time and all four prices are real numbers, sorted from oldest to
 * newest.
 */
export const sanitizeCandles = (candles: ChartOverlayCandle[]): ChartOverlayCandle[] =>
  candles
    .filter(
      (candle) =>
        Number.isFinite(candle?.time) &&
        Number.isFinite(candle?.open) &&
        Number.isFinite(candle?.high) &&
        Number.isFinite(candle?.low) &&
        Number.isFinite(candle?.close),
    )
    .sort((left, right) => left.time - right.time);

/**
 * Adds a line to the map by its id (a line with the same id is replaced). Lines with no price or a
 * price of zero or less are skipped.
 */
export const addUniquePriceLine = (
  target: Map<string, ChartOverlayPriceLine>,
  line: ChartOverlayPriceLine,
) => {
  const parsedPrice = Number(line.price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) return;
  target.set(line.id, { ...line, price: parsedPrice });
};

/**
 * Adds a marker to the map by its id. Skips it when its time is not a number or when it has a
 * price that is not a positive number. The size is kept in the allowed range.
 */
export const addUniqueMarker = (target: Map<string, ChartOverlayMarker>, marker: ChartOverlayMarker) => {
  const parsedTime = Number(marker.time);
  if (!Number.isFinite(parsedTime)) return;

  let parsedPrice = marker.price;

  // The price is optional; only check it when there is one.
  if (parsedPrice !== undefined) {
    parsedPrice = Number(parsedPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) return;
  }

  target.set(marker.id, {
    ...marker,
    time: parsedTime,
    price: parsedPrice,
    size: clampMarkerSize(marker.size),
  });
};

// Returns the time of the candle closest to the given time, so a marker lands on a real candle.
// Uses a binary search (halving the list each step), which is fast on long candle lists. The
// candles must be sorted by time.
const findNearestCandleTime = (candles: ChartOverlayCandle[], rawTime: number): number | null => {
  if (!Number.isFinite(rawTime) || candles.length === 0) return null;

  let low = 0;
  let high = candles.length - 1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = candles[mid].time;

    // Exact match found.
    if (candidate === rawTime) return candidate;
    if (candidate < rawTime) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  // No exact match: compare the candle just before and just after, and take the closer one.
  const previous = candles[Math.max(0, high)];
  const next = candles[Math.min(candles.length - 1, low)];
  if (!previous) return next?.time ?? null;
  if (!next) return previous.time;

  return Math.abs(previous.time - rawTime) <= Math.abs(next.time - rawTime)
    ? previous.time
    : next.time;
};

/**
 * Marks candles with a "hammer"-like shape when the user turned on the patterns tool:
 * a green candle with a long lower tail gets an up arrow below it; a red candle with a long upper
 * tail gets a down arrow above it.
 */
export const buildPatternMarkers = (
  candles: ChartOverlayCandle[],
  activeTool: string | undefined,
): ChartOverlayMarker[] => {
  // The patterns tool is off, or there are no candles yet.
  if (activeTool !== 'patterns' || candles.length === 0) return [];

  const markers: ChartOverlayMarker[] = [];
  candles.forEach((candle) => {
    // Measure the candle: body size and the upper and lower tails (shadows).
    const isGreen = candle.close > candle.open;
    const isRed = candle.open > candle.close;
    const body = Math.abs(candle.close - candle.open);
    const upperShadow = candle.high - Math.max(candle.open, candle.close);
    const lowerShadow = Math.min(candle.open, candle.close) - candle.low;

    // Green candle, lower tail more than 1.5 times the body, short upper tail.
    if (isGreen && lowerShadow > body * 1.5 && upperShadow < body * 0.5) {
      // Up arrow below the candle.
      markers.push({
        id: `pattern-lower-${candle.time}`,
        time: candle.time,
        position: 'belowBar',
        color: '#089981',
        shape: 'arrowUp',
        text: 'Pattern',
        size: 1,
      });

    // Red candle, upper tail more than 1.5 times the body, short lower tail.
    } else if (isRed && upperShadow > body * 1.5 && lowerShadow < body * 0.5) {
      // Down arrow above the candle.
      markers.push({
        id: `pattern-upper-${candle.time}`,
        time: candle.time,
        position: 'aboveBar',
        color: '#F23645',
        shape: 'arrowDown',
        text: 'Pattern',
        size: 1,
      });
    }
  });

  return markers;
};

/**
 * Puts one arrow on the newest candle based on two moving averages of the close price (last 5 and
 * last 20 candles). Up arrow when the short average is above the long one, down arrow otherwise.
 * The text is "Signal" when the two averages just crossed, else "Trend".
 */
export const buildTradingSignalMarkers = (
  candles: ChartOverlayCandle[],
  colors: ChartColorsConfig,
): ChartOverlayMarker[] => {
  // Fewer than 20 candles: not enough data for the 20-candle average.
  if (candles.length < 20) return [];

  const closes = candles.map((candle) => candle.close);
  const latest = candles[candles.length - 1];

  // Average close of the last "window" candles, optionally ending some candles earlier.
  const average = (window: number, offset: number = 0) => {
    const end = closes.length - offset;
    const start = Math.max(0, end - window);
    const values = closes.slice(start, end);
    if (values.length === 0) return 0;

    return values.reduce((sum, value) => sum + value, 0) / values.length;
  };

  // Both averages now and one candle ago.
  const fastNow = average(5);
  const slowNow = average(20);
  const fastPrev = average(5, 1);
  const slowPrev = average(20, 1);

  const isBullish = fastNow >= slowNow;

  // If the gap between the averages changed sign (or is zero), they just crossed: "Signal".
  const label = (fastNow - slowNow) * (fastPrev - slowPrev) <= 0 ? 'Signal' : 'Trend';

  return [
    {
      id: `signal-${latest.time}`,
      time: latest.time,
      position: isBullish ? 'belowBar' : 'aboveBar',

      // Up arrow uses the user's TP/SL colour (or the profit colour); down arrow uses the stop-out
      // colour (or red).
      color: isBullish ? colors.tradeTpSl || resolveLiveChartPnlColor(1, colors.background, '#4597FF') : colors.tradeStopOut || '#EF4444',
      shape: isBullish ? 'arrowUp' : 'arrowDown',
      text: label,
      size: 1.1,
    },
  ];
};

/**
 * Marks the candles with the biggest high-to-low range (the top 15%), keeping some candles of
 * space between marks. Only the newest few are kept.
 */
export const buildHmrMarkers = (candles: ChartOverlayCandle[]): ChartOverlayMarker[] => {
  // Too few candles to judge what "big" means.
  if (candles.length < 12) return [];

  // Every candle's range, smallest first.
  const ranges = candles
    .map((candle) => candle.high - candle.low)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((left, right) => left - right);

  if (ranges.length === 0) return [];

  // A candle must be at least as big as 85% of all candles to be marked.
  const percentileIndex = Math.max(0, Math.floor((ranges.length - 1) * 0.85));
  const threshold = ranges[percentileIndex];

  // Minimum distance between two marks: 4 candles or 8% of the list, whichever is larger.
  const minGap = Math.max(4, Math.floor(candles.length * 0.08));

  const selected: ChartOverlayMarker[] = [];
  let lastAcceptedIndex = -minGap;

  candles.forEach((candle, index) => {
    const candleRange = candle.high - candle.low;

    // Skip normal-size candles and candles too close to the last mark.
    if (candleRange < threshold) return;
    if (index - lastAcceptedIndex < minGap) return;

    // Remember where the last mark was, then add a yellow "HMR" square above the candle.
    lastAcceptedIndex = index;
    selected.push({
      id: `hmr-${candle.time}`,
      time: candle.time,
      position: 'aboveBar',
      color: '#F59E0B',
      shape: 'square',
      text: 'HMR',
      size: 1,
    });
  });

  // Keep only the newest few marks.
  return selected.slice(-MAX_HMR_MARKERS);
};

// Turns a close time from the server into Unix seconds like the candles use. Returns null for a
// missing or bad time.
/** Normalize close times to candle time units (unix seconds on the chart). */
const toChartCandleTimeSeconds = (raw: unknown): number | null => {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;

  // ms timestamps are ~1e12+; candle series times are unix seconds.
  if (value > 1e12) return Math.floor(value / 1000);
  if (value > 1e10) return Math.floor(value / 1000);

  return Math.floor(value);
};

/**
 * Marks where recent closed trades on this symbol ended: a grey circle for a buy, a grey square
 * for a sell, placed at the close price on the nearest candle. Only trades that closed inside the
 * time range of the loaded candles are used, and only the newest few.
 */
export const buildClosedPositionMarkers = (
  candles: ChartOverlayCandle[],
  closedPositions: ClosedPosition[],
  chartSymbol: string,
): ChartOverlayMarker[] => {
  // No candles loaded or no closed trades: nothing to mark.
  if (candles.length === 0 || closedPositions.length === 0) return [];

  // The time range covered by the loaded candles.
  const normalizedChartSymbol = normalizeChartOverlaySymbol(chartSymbol);
  const fromTime = candles[0].time;
  const toTime = candles[candles.length - 1].time;

  // Keep only trades on this chart's symbol, read their close time and price (current price when
  // no close price was sent).
  return closedPositions
    .filter((position) => normalizeChartOverlaySymbol(position.symbol) === normalizedChartSymbol)
    .map((position) => ({
      position,
      closeTime: toChartCandleTimeSeconds(position.time_close),
      closePrice: Number(position.price_close ?? position.price_current),
    }))

    // Drop trades without a usable close time or price, or that closed outside the loaded candles.
    .filter(
      (entry): entry is { position: ClosedPosition; closeTime: number; closePrice: number } =>
        entry.closeTime != null
        && Number.isFinite(entry.closePrice)
        && entry.closePrice > 0
        && entry.closeTime >= fromTime
        && entry.closeTime <= toTime,
    )

    // Oldest first, then keep only the newest few.
    .sort((left, right) => left.closeTime - right.closeTime)
    .slice(-MAX_CLOSED_POSITION_MARKERS)

    // Turn each trade into a marker on the nearest candle.
    .reduce<ChartOverlayMarker[]>((accumulator, entry) => {
      const alignedTime = findNearestCandleTime(candles, entry.closeTime);

      // No candle found near this time: skip the trade.
      if (!alignedTime) return accumulator;

      const isBuy = toUpper(entry.position.side) === 'BUY';
      const ticket = entry.position.ticket;
      accumulator.push({
        id: `closed-${ticket}`,
        time: alignedTime,
        position: 'atPriceMiddle',
        price: entry.closePrice,
        color: '#64748B',
        shape: isBuy ? 'circle' : 'square',

        // The marker itself records the historical exit without covering live
        // candles with a persistent "Closed" word.
        text: undefined,
        size: 1,
      });

      return accumulator;
    }, []);
};
