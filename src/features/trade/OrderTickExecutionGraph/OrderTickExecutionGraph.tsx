// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Draws the live Bid/Ask tick execution chart shown on the New Order screen
// and on the position and pending-order screens.
//
// WHAT YOU SEE:
// - Two crisp lines: Ask (buy price) and Bid (sell price). Every point is a
//   real price update from the broker joined by straight segments (never
//   smoothed or fabricated).
// - A soft vertical depth fade under the Bid trace and a subtle spread ribbon
//   between Ask and Bid so spread expansion/contraction is legible at a glance.
// - A neutral 2D coordinate grid (dashed horizontal price guides + subtle
//   vertical time guides) calibrated strictly to the app's Dark/Light tokens.
// - A right-hand price scale with round price steps and pointed MT5/TradingView
//   Ask/Bid live price flags anchored directly onto the price axis.
// - A dedicated bottom time-scale strip with evenly spaced `HH:MM:SS` ticks.
// - Optional Stop Loss, Take Profit, and pending entry level lines plus subtle
//   visible-window High/Low markers on full-height order ticket graphs.
//
// HOW IT WORKS:
// - `OrderTickExecutionGraph`: pure SVG renderer receiving real ticks as props.
// - `LiveOrderTickExecutionGraph`: collects live broker ticks with
//   `useOrderExecutionTicks` and hands them to the renderer.
// =============================================================================

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { GDark, GLight } from '../../../ui/theme/glass';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { formatBackendPrice } from '../../../utils/backendPrice';
import {
  clampValue,
  isValidTickPoint,
  resolveFallbackTickSize,
  resolveTickPriceBoundsFromRange,
  roundToDecimals,
} from './tickHelpers';
import { useOrderExecutionTicks } from './useOrderExecutionTicks';
import {
  DEFAULT_GRAPH_HEIGHT,
  GRAPH_AXIS_LABEL_OFFSET,
  GRAPH_AXIS_LABEL_RIGHT_PADDING,
  GRAPH_BADGE_HEIGHT,
  GRAPH_BADGE_WIDTH,
  GRAPH_BOTTOM_PADDING,
  GRAPH_LABEL_COUNT,
  GRAPH_LEFT_PADDING,
  GRAPH_MIN_LINE_GAP,
  GRAPH_RIGHT_AXIS_WIDTH,
  GRAPH_TOP_PADDING,
  GRAPH_TRACE_MAIN_STROKE_WIDTH,
  GRAPH_TRACE_SOFT_OPACITY,
  GRAPH_TRACE_SOFT_STROKE_WIDTH,
  type LiveOrderTickExecutionGraphProps,
  type OrderTickExecutionGraphProps,
} from './types';

// The graph never draws more than this many of the newest ticks.
const MAX_VISIBLE_TICKS = 120;
// Cap LiveOrderTickExecutionGraph SVG commits to <=10 Hz via ref-poll while still recording every real tick.
const LIVE_TICK_GRAPH_COMMIT_INTERVAL_MS = 100;
// With fewer ticks than this, the trace keeps a fixed gap per tick and grows in from the
// right, instead of stretching two or three ticks across the whole plot.
const MIN_TRACE_SLOTS = 40;
// Free space between the newest live point and the right price axis (clears pulse ring + badge pointer).
const LIVE_HEAD_RIGHT_INSET = 14;
const LIVE_HEAD_RADIUS = 2.5;
const LIVE_HEAD_HALO_RADIUS = 5.2;
const BADGE_POINTER_WIDTH = 4.5;
const BADGE_CORNER_RADIUS = 2.5;
// Text size of the price scale. It shrinks for long prices so they never cross the scale line.
const AXIS_FONT_MAX = 10;
const AXIS_FONT_MIN = 7;
const AXIS_LABEL_LEFT_GAP = 4;
const TIME_FONT_SIZE = 9;
const EXTREMUM_FONT_SIZE = 8.5;
const LEVEL_TAG_HEIGHT = 14;
const LEVEL_TAG_FONT_SIZE = 8.5;
// Fixed fractional columns for the subtle vertical time grid so lines never jitter as ticks arrive.
const VERTICAL_GRID_FRACTIONS_WIDE = [0.22, 0.5, 0.78] as const;
const VERTICAL_GRID_FRACTIONS_NARROW = [0.33, 0.67] as const;
const MIN_TIME_LABEL_GAP_PX = 56;

/** Turns a tick time (seconds or milliseconds) into `HH:MM:SS` for the time scale. */
function formatTickClock(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const ms = timestamp > 1e12 ? timestamp : timestamp > 1e9 ? timestamp * 1000 : 0;
  if (ms <= 0) return '';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Rough width of a price text, in units of its font size (a digit is wider than a dot). */
function estimateLabelEm(label: string): number {
  let em = 0;
  for (let i = 0; i < label.length; i += 1) {
    const ch = label[i];
    em += ch >= '0' && ch <= '9' ? 0.64 : 0.3;
  }
  return em;
}

/** Builds a TradingView / MT5-style left-pointed price flag path anchored at x = 0 on the right axis. */
function buildAxisFlagPath(width: number, height: number, pointer: number, radius: number): string {
  const r = Math.min(radius, height / 2, width / 2);
  const midY = (height / 2).toFixed(2);
  const w = width.toFixed(2);
  const wr = (width - r).toFixed(2);
  const h = height.toFixed(2);
  const hr = (height - r).toFixed(2);
  const rf = r.toFixed(2);
  const p = pointer.toFixed(2);
  return `M -${p} ${midY} L 0 0 L ${wr} 0 Q ${w} 0 ${w} ${rf} L ${w} ${hr} Q ${w} ${h} ${wr} ${h} L 0 ${h} Z`;
}

const AXIS_FLAG_PATH = buildAxisFlagPath(
  GRAPH_BADGE_WIDTH,
  GRAPH_BADGE_HEIGHT,
  BADGE_POINTER_WIDTH,
  BADGE_CORNER_RADIUS,
);

// How one order level (Stop Loss, Take Profit or pending entry) is drawn.
type LevelStyle = {
  id: 'sl' | 'tp' | 'entry';
  label: string;
  lineColor: string;
  textColor: string;
};

// An order level with the pixel position of its line and of its tag.
type PlacedLevelTag = LevelStyle & { lineY: number; tagX: number; tagY: number; tagWidth: number };

// Compact pinned indicator for a set Price / SL / TP level that lies above or below the zoomed tick window.
type OffScaleLevelTag = LevelStyle & {
  edge: 'top' | 'bottom';
  text: string;
  tagX: number;
  tagY: number;
  tagWidth: number;
};

type TimeAxisColumn = {
  x: number;
  label: string;
  anchor: 'start' | 'middle' | 'end';
};

// Pure SVG tick-trace renderer for Bid and Ask lines with a right-side price scale.
export const OrderTickExecutionGraph = React.memo(function OrderTickExecutionGraph({
  ticks,
  height = DEFAULT_GRAPH_HEIGHT,
  bidColor,
  askColor,
  priceDecimals = 5,
  isDark = false,
  backgroundColor,
  borderRadius = 0,
  stopLoss,
  takeProfit,
  entryPrice,
}: OrderTickExecutionGraphProps) {
  // Unique SVG gradient ID per mounted graph instance so multiple graphs never collide.
  const rawId = useId();
  const bidAreaGradientId = useMemo(
    () => `tick-bid-area-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawId],
  );

  // Measure the real width on layout. Until then use the window width so the first frame can draw.
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const layoutWidth = measuredWidth > 0
    ? measuredWidth
    : Math.max(0, Math.round(windowWidth));

  const safePriceDecimals = Number.isInteger(priceDecimals) && priceDecimals >= 0 && priceDecimals <= 10
    ? priceDecimals
    : 5;

  // Theme-matched monochrome palette from `src/ui/theme/glass.ts` (zero cold slate tint).
  const palette = isDark ? GDark : GLight;
  const resolvedBidColor = bidColor ?? (isDark ? GDark.up : GLight.trading.buy.primary);
  const resolvedAskColor = askColor ?? (isDark ? GDark.down : GLight.trading.sell.primary);
  const surfaceColor = backgroundColor ?? palette.chart.background;
  const gridColor = isDark ? 'rgba(255,255,255,0.075)' : 'rgba(15,23,42,0.075)';
  const verticalGridColor = isDark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.05)';
  const axisColor = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.15)';
  const labelColor = palette.textMuted;
  const timeLabelColor = palette.textDimmed;

  const gridLineSpacing = Math.max(
    0,
    (height - GRAPH_TOP_PADDING - GRAPH_BOTTOM_PADDING) / Math.max(GRAPH_LABEL_COUNT, 1),
  );

  // Fuse valid-tick filtering, tail slicing, fallback tick step, price bounds, and high/low extrema
  // into a single memoized pass over the newest MAX_VISIBLE_TICKS ticks.
  const { visibleTicks, fallbackTickSize, chartMin, chartMax, highIdx, lowIdx } = useMemo(() => {
    const collectedReversed: typeof ticks = [];
    for (let i = ticks.length - 1; i >= 0 && collectedReversed.length < MAX_VISIBLE_TICKS; i -= 1) {
      const candidate = ticks[i];
      if (isValidTickPoint(candidate)) {
        collectedReversed.push(candidate);
      }
    }
    const count = collectedReversed.length;
    const filtered = new Array<typeof ticks[number]>(count);
    let minBid = Number.POSITIVE_INFINITY;
    let maxAsk = Number.NEGATIVE_INFINITY;
    let bestHighIdx = 0;
    let bestLowIdx = 0;
    for (let i = 0; i < count; i += 1) {
      const tick = collectedReversed[count - 1 - i];
      filtered[i] = tick;
      if (tick.bid < minBid) {
        minBid = tick.bid;
        bestLowIdx = i;
      }
      if (tick.ask > maxAsk) {
        maxAsk = tick.ask;
        bestHighIdx = i;
      }
    }
    const stepSize = resolveFallbackTickSize(filtered, safePriceDecimals);
    const bounds = resolveTickPriceBoundsFromRange(
      minBid,
      maxAsk,
      count > 0,
      safePriceDecimals,
      GRAPH_LABEL_COUNT,
      stepSize,
    );
    return {
      visibleTicks: filtered,
      fallbackTickSize: stepSize,
      chartMin: bounds.chartMin,
      chartMax: bounds.chartMax,
      highIdx: bestHighIdx,
      lowIdx: bestLowIdx,
    };
  }, [ticks, safePriceDecimals]);

  // The plot rectangle. The price scale takes a fixed strip on the right.
  const plotWidth = Math.max(0, layoutWidth - GRAPH_RIGHT_AXIS_WIDTH - GRAPH_LEFT_PADDING);
  const plotHeight = Math.max(0, gridLineSpacing * Math.max(GRAPH_LABEL_COUNT - 1, 0));
  const plotLeft = GRAPH_LEFT_PADDING;
  const plotRight = plotLeft + plotWidth;
  const traceRight = Math.max(plotLeft, plotRight - LIVE_HEAD_RIGHT_INSET);
  const traceSpanWidth = Math.max(0, traceRight - plotLeft);
  const graphBottomGuideY = Math.min(height - 1, GRAPH_TOP_PADDING + gridLineSpacing * Math.max(GRAPH_LABEL_COUNT, 1));
  const priceLabelX = Math.min(
    layoutWidth - GRAPH_AXIS_LABEL_RIGHT_PADDING,
    plotRight + GRAPH_AXIS_LABEL_OFFSET,
  );

  const chartSpan = Math.max(chartMax - chartMin, fallbackTickSize);
  const tickCount = visibleTicks.length;
  const latestTick = visibleTicks[tickCount - 1];

  // The newest tick always sits at the right end. Older ticks step to the left by a fixed gap.
  const tickStepX = traceSpanWidth / Math.max(Math.max(tickCount, MIN_TRACE_SLOTS) - 1, 1);
  const xForTick = (index: number, total: number) => traceRight - (total - 1 - index) * tickStepX;

  // Turns a price into a vertical pixel position (a higher price is higher up).
  const yForPrice = (price: number) =>
    GRAPH_TOP_PADDING + plotHeight - ((price - chartMin) / chartSpan) * plotHeight;

  // The Ask line, Bid line, Bid depth area fill, and spread corridor between Ask and Bid.
  const { askPath, bidPath, spreadBandPath, bidAreaPath } = useMemo(() => {
    if (layoutWidth <= 0 || tickCount < 2 || traceSpanWidth <= 0) {
      return { askPath: '', bidPath: '', spreadBandPath: '', bidAreaPath: '' };
    }

    const askPoints = new Array<string>(tickCount);
    const bidPoints = new Array<string>(tickCount);
    const bidPointsBackwards = new Array<string>(tickCount);
    let firstX = '0';
    let lastX = '0';

    for (let index = 0; index < tickCount; index += 1) {
      const x = xForTick(index, tickCount).toFixed(2);
      if (index === 0) firstX = x;
      if (index === tickCount - 1) lastX = x;
      const askY = clampValue(yForPrice(visibleTicks[index].ask), 0, graphBottomGuideY).toFixed(2);
      const bidY = clampValue(yForPrice(visibleTicks[index].bid), 0, graphBottomGuideY).toFixed(2);
      const bidPoint = `${x} ${bidY}`;
      askPoints[index] = `${x} ${askY}`;
      bidPoints[index] = bidPoint;
      bidPointsBackwards[tickCount - 1 - index] = bidPoint;
    }

    const askD = `M ${askPoints.join(' L ')}`;
    const bidD = `M ${bidPoints.join(' L ')}`;
    const bottomY = graphBottomGuideY.toFixed(2);

    return {
      askPath: askD,
      bidPath: bidD,
      spreadBandPath: `${askD} L ${bidPointsBackwards.join(' L ')} Z`,
      bidAreaPath: `${bidD} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`,
    };
  }, [
    layoutWidth,
    visibleTicks,
    tickCount,
    chartMin,
    chartSpan,
    traceRight,
    tickStepX,
    traceSpanWidth,
    plotHeight,
    graphBottomGuideY,
  ]);

  // The evenly spaced prices of the scale, from the top one down to the lowest.
  const priceLevels = useMemo(
    () =>
      Array.from({ length: GRAPH_LABEL_COUNT }, (_, index) =>
        roundToDecimals(
          chartMax - (chartSpan * index) / Math.max(GRAPH_LABEL_COUNT - 1, 1),
          safePriceDecimals,
        ),
      ),
    [chartMax, chartSpan, safePriceDecimals],
  );

  const bottomGuidePriceLevel =
    chartMin - chartSpan / Math.max(GRAPH_LABEL_COUNT - 1, 1);

  const latestX = tickCount > 0 ? xForTick(tickCount - 1, tickCount) : traceRight;
  const latestAskY = latestTick ? clampValue(yForPrice(latestTick.ask), 0, graphBottomGuideY) : 0;
  const latestBidY = latestTick ? clampValue(yForPrice(latestTick.bid), 0, graphBottomGuideY) : 0;
  const latestAskLabel = latestTick ? formatBackendPrice(latestTick.ask, '--', safePriceDecimals) : '';
  const latestBidLabel = latestTick ? formatBackendPrice(latestTick.bid, '--', safePriceDecimals) : '';

  // One text size for the whole price scale and both flags, small enough for the longest price.
  const axisFontSize = useMemo(() => {
    const widestEm = Math.max(
      estimateLabelEm(formatBackendPrice(chartMax, '--', safePriceDecimals)),
      estimateLabelEm(latestAskLabel),
      1,
    );
    const roomForText = Math.max(0, priceLabelX - plotRight - AXIS_LABEL_LEFT_GAP);
    return clampValue(Math.floor((roomForText / widestEm) * 4) / 4, AXIS_FONT_MIN, AXIS_FONT_MAX);
  }, [chartMax, latestAskLabel, safePriceDecimals, priceLabelX, plotRight]);
  // Moves text down from its center line so digits sit vertically centered on the line.
  const axisTextDrop = axisFontSize * 0.36;

  // Fixed vertical time-grid positions across the plot so grid lines stay rock-steady during live updates.
  const verticalGridXs = useMemo(() => {
    if (plotWidth <= 0) return [] as number[];
    const fractions = plotWidth >= 240 ? VERTICAL_GRID_FRACTIONS_WIDE : VERTICAL_GRID_FRACTIONS_NARROW;
    return fractions.map((fraction) => Math.round(plotLeft + plotWidth * fraction));
  }, [plotLeft, plotWidth]);

  // Real broker timestamps mapped cleanly onto the bottom time-scale strip with collision filtering.
  const timeColumns = useMemo<TimeAxisColumn[]>(() => {
    if (tickCount === 0 || plotWidth <= 0) return [];

    const columns: TimeAxisColumn[] = [];
    const seenLabels = new Set<string>();
    const traceStartX = xForTick(0, tickCount);

    const tryPushColumn = (x: number, label: string, anchor: 'start' | 'middle' | 'end') => {
      if (!label || seenLabels.has(label)) return;
      for (let i = 0; i < columns.length; i += 1) {
        if (Math.abs(columns[i].x - x) < MIN_TIME_LABEL_GAP_PX) {
          return;
        }
      }
      seenLabels.add(label);
      columns.push({ x, label, anchor });
    };

    // Always anchor the newest broker tick timestamp on the right end of the time scale.
    const latestLabel = formatTickClock(visibleTicks[tickCount - 1].time);
    tryPushColumn(plotRight - 6, latestLabel, 'end');

    // Sample real ticks directly underneath each fixed vertical grid line when the trace spans that column.
    if (tickCount >= 2 && tickStepX > 0) {
      for (let i = verticalGridXs.length - 1; i >= 0; i -= 1) {
        const gridX = verticalGridXs[i];
        if (gridX < traceStartX - tickStepX * 0.5 || gridX > traceRight) continue;
        const approxIndex = Math.round(tickCount - 1 - (traceRight - gridX) / tickStepX);
        if (approxIndex < 0 || approxIndex >= tickCount - 1) continue;
        const label = formatTickClock(visibleTicks[approxIndex].time);
        tryPushColumn(gridX, label, 'middle');
      }

      // Add the oldest tick timestamp on the left when the trace fills the plot and space allows.
      if (tickCount >= MIN_TRACE_SLOTS) {
        const firstLabel = formatTickClock(visibleTicks[0].time);
        tryPushColumn(plotLeft, firstLabel, 'start');
      }
    }

    return columns.sort((a, b) => a.x - b.x);
  }, [plotLeft, plotRight, plotWidth, tickCount, tickStepX, traceRight, verticalGridXs, visibleTicks]);

  // Subtle High/Low micro-markers on full-height graphs using the fused extrema indices.
  const visibleExtrema = useMemo(() => {
    if (height < 200 || tickCount < 12 || traceSpanWidth <= 0) {
      return null;
    }

    const highPrice = visibleTicks[highIdx].ask;
    const lowPrice = visibleTicks[lowIdx].bid;
    if (highPrice - lowPrice < fallbackTickSize * 3) {
      return null;
    }

    const buildMarker = (index: number, price: number, kind: 'high' | 'low') => {
      if (index >= tickCount - 2) return null;
      const x = xForTick(index, tickCount);
      if (latestX - x < 34) return null;
      const y = clampValue(yForPrice(price), GRAPH_TOP_PADDING, graphBottomGuideY);
      const textY = kind === 'high' ? y - 5 : y + 11;
      if (textY < 10 || textY > graphBottomGuideY - 4) return null;
      const anchor: 'start' | 'middle' | 'end' =
        x < plotLeft + 34 ? 'start' : x > traceRight - 34 ? 'end' : 'middle';
      return {
        x,
        y,
        textY,
        anchor,
        label: `${kind === 'high' ? 'H' : 'L'} ${formatBackendPrice(price, '--', safePriceDecimals)}`,
      };
    };

    const high = buildMarker(highIdx, highPrice, 'high');
    const low = buildMarker(lowIdx, lowPrice, 'low');
    if (high && low && Math.abs(high.x - low.x) < 42 && Math.abs(high.textY - low.textY) < 12) {
      return { high, low: null };
    }
    return high || low ? { high, low } : null;
  }, [
    fallbackTickSize,
    graphBottomGuideY,
    height,
    highIdx,
    latestX,
    lowIdx,
    plotLeft,
    safePriceDecimals,
    tickCount,
    traceRight,
    traceSpanWidth,
    visibleTicks,
    chartMin,
    chartSpan,
    plotHeight,
  ]);

  // Stop Loss (red), Take Profit (green), and Price/Entry (white) lines across the visible price span,
  // plus compact pinned top/bottom edge tags when a set level sits outside the zoomed tick window.
  const { levelTags, offScaleLevelTags } = useMemo<{
    levelTags: PlacedLevelTag[];
    offScaleLevelTags: OffScaleLevelTag[];
  }>(() => {
    const candidates: Array<LevelStyle & { value: number | null | undefined }> = [
      {
        id: 'tp',
        label: 'TP',
        value: takeProfit,
        lineColor: isDark ? '#22C55E' : '#16A34A',
        textColor: isDark ? '#4ADE80' : '#15803D',
      },
      {
        id: 'entry',
        label: 'PRICE',
        value: entryPrice,
        lineColor: isDark ? '#FFFFFF' : '#111827',
        textColor: isDark ? '#FFFFFF' : '#111827',
      },
      {
        id: 'sl',
        label: 'SL',
        value: stopLoss,
        lineColor: isDark ? '#EF4444' : '#DC2626',
        textColor: isDark ? '#F87171' : '#B91C1C',
      },
    ];

    const placed: PlacedLevelTag[] = [];
    const offScale: OffScaleLevelTag[] = [];
    let nextTopX = plotLeft;
    let nextBottomX = plotLeft;

    for (let i = 0; i < candidates.length; i += 1) {
      const { value, ...level } = candidates[i];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        continue;
      }

      if (value > chartMax || value < bottomGuidePriceLevel) {
        const edge: 'top' | 'bottom' = value > chartMax ? 'top' : 'bottom';
        const arrow = edge === 'top' ? '▲' : '▼';
        const priceStr = formatBackendPrice(value, '--', safePriceDecimals);
        const text = `${arrow} ${level.label} ${priceStr}`;
        const tagWidth = Math.round(text.length * LEVEL_TAG_FONT_SIZE * 0.62 + 10);
        const tagX = edge === 'top' ? nextTopX : nextBottomX;
        const tagY = edge === 'top' ? 3 : Math.max(3, graphBottomGuideY - LEVEL_TAG_HEIGHT - 3);

        if (tagX + tagWidth <= plotRight - 4) {
          offScale.push({ ...level, edge, text, tagX, tagY, tagWidth });
          if (edge === 'top') {
            nextTopX = tagX + tagWidth + 4;
          } else {
            nextBottomX = tagX + tagWidth + 4;
          }
        }
        continue;
      }

      const lineY = clampValue(
        GRAPH_TOP_PADDING + plotHeight - ((value - chartMin) / chartSpan) * plotHeight,
        1,
        graphBottomGuideY - 1,
      );
      const tagY = clampValue(lineY - LEVEL_TAG_HEIGHT / 2, 1, Math.max(1, graphBottomGuideY - LEVEL_TAG_HEIGHT));
      const tagWidth = Math.round(level.label.length * LEVEL_TAG_FONT_SIZE * 0.68 + 10);

      // Two levels at almost the same price: put the second tag beside the first, not on top of it.
      let tagX = plotLeft - 4;
      for (let j = 0; j < placed.length; j += 1) {
        if (Math.abs(placed[j].tagY - tagY) < LEVEL_TAG_HEIGHT + 2) {
          tagX = Math.max(tagX, placed[j].tagX + placed[j].tagWidth + 4);
        }
      }

      placed.push({ ...level, lineY, tagX, tagY, tagWidth });
    }

    return { levelTags: placed, offScaleLevelTags: offScale };
  }, [
    bottomGuidePriceLevel,
    chartMax,
    chartMin,
    chartSpan,
    entryPrice,
    graphBottomGuideY,
    isDark,
    plotHeight,
    plotLeft,
    plotRight,
    safePriceDecimals,
    stopLoss,
    takeProfit,
  ]);

  // Where the Ask and Bid price flags sit on the right axis. Tight spreads nudge them apart cleanly.
  const badgePositions = useMemo(() => {
    if (!latestTick) return null;

    const topLimit = 1;
    const bottomLimit = Math.max(
      topLimit,
      Math.min(height - GRAPH_BADGE_HEIGHT - 1, graphBottomGuideY - GRAPH_BADGE_HEIGHT / 2),
    );
    let askTop = latestAskY - GRAPH_BADGE_HEIGHT / 2;
    let bidTop = latestBidY - GRAPH_BADGE_HEIGHT / 2;

    const overlap = askTop + GRAPH_MIN_LINE_GAP - bidTop;
    if (overlap > 0) {
      askTop -= overlap / 2;
      bidTop += overlap / 2;
    }

    askTop = clampValue(askTop, topLimit, Math.max(topLimit, bottomLimit - GRAPH_MIN_LINE_GAP));
    bidTop = clampValue(bidTop, askTop + GRAPH_MIN_LINE_GAP, Math.max(askTop + GRAPH_MIN_LINE_GAP, bottomLimit));

    return { askTop, bidTop };
  }, [latestTick, latestAskY, latestBidY, height, graphBottomGuideY]);

  // A scale label that would sit under a price flag is hidden, so no half-covered digits show.
  const isCoveredByBadge = (labelY: number) => {
    if (!badgePositions) return false;
    const reach = GRAPH_BADGE_HEIGHT / 2 + axisFontSize * 0.5 + 2;
    return (
      Math.abs(labelY - (badgePositions.askTop + GRAPH_BADGE_HEIGHT / 2)) < reach ||
      Math.abs(labelY - (badgePositions.bidTop + GRAPH_BADGE_HEIGHT / 2)) < reach
    );
  };

  // Vertical center inside the dedicated bottom time-scale strip.
  const timeLabelY = Math.min(height - 5, graphBottomGuideY + 15);

  // Keeps the real width once React Native has measured the container.
  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredWidth((current) => (current === nextWidth ? current : nextWidth));
    }
  };

  // Layers, from back to front:
  // 1. 2D coordinate grid (dashed horizontal price guides + subtle vertical time guides) & axes
  // 2. Soft Bid area depth gradient & translucent Ask-Bid spread corridor
  // 3. Stop Loss / Take Profit / entry dashed order level lines
  // 4. Dotted live horizontal Ask and Bid price lines
  // 5. Ask and Bid price traces, subtle High/Low markers, and live pulse heads
  // 6. Right price-scale labels & bottom time-scale labels
  // 7. Order level tags & TradingView/MT5-style pointed Ask/Bid right-axis flags
  return (
    <View style={[styles.card, { height, backgroundColor: surfaceColor, borderRadius }]} onLayout={handleLayout}>
      {layoutWidth > 0 && tickCount > 0 ? (
        <Svg width={layoutWidth} height={height}>
          {/* Skip the SVG gradient on Android so frequent tick paints never
              recreate a native gradient shader; use a matching solid tint. */}
          {Platform.OS !== 'android' ? (
            <Defs>
              <LinearGradient id={bidAreaGradientId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={resolvedBidColor} stopOpacity={isDark ? 0.16 : 0.10} />
                <Stop offset="75%" stopColor={resolvedBidColor} stopOpacity={isDark ? 0.03 : 0.02} />
                <Stop offset="100%" stopColor={resolvedBidColor} stopOpacity={0} />
              </LinearGradient>
            </Defs>
          ) : null}

          {/* Horizontal price grid: subtle MT5-style dashed guides + right-axis tick notches */}
          {priceLevels.map((priceLevel, index) => {
            const y = yForPrice(priceLevel);

            return (
              <G key={`grid-h-${index}`}>
                <Line
                  x1={0}
                  y1={y}
                  x2={plotRight}
                  y2={y}
                  stroke={gridColor}
                  strokeDasharray="2 3"
                  strokeWidth="0.75"
                />
                <Line x1={plotRight} y1={y} x2={plotRight + 3} y2={y} stroke={axisColor} strokeWidth="0.75" />
              </G>
            );
          })}

          {/* Vertical time grid: stable subtle columns + bottom-axis tick notches */}
          {verticalGridXs.map((gridX, index) => (
            <G key={`grid-v-${index}`}>
              <Line
                x1={gridX}
                y1={0}
                x2={gridX}
                y2={graphBottomGuideY}
                stroke={verticalGridColor}
                strokeDasharray="2 3"
                strokeWidth="0.75"
              />
              <Line
                x1={gridX}
                y1={graphBottomGuideY}
                x2={gridX}
                y2={graphBottomGuideY + 3}
                stroke={axisColor}
                strokeWidth="0.75"
              />
            </G>
          ))}

          {/* Bottom time-scale axis line and right price-scale axis line */}
          <Line
            x1={0}
            y1={graphBottomGuideY}
            x2={plotRight}
            y2={graphBottomGuideY}
            stroke={axisColor}
            strokeWidth="0.75"
          />
          <Line
            x1={plotRight}
            y1={graphBottomGuideY}
            x2={plotRight + 3}
            y2={graphBottomGuideY}
            stroke={axisColor}
            strokeWidth="0.75"
          />
          <Line x1={plotRight} y1={0} x2={plotRight} y2={height} stroke={axisColor} strokeWidth="0.75" />

          {/* Subtle depth gradient beneath Bid and translucent spread corridor between Ask and Bid */}
          {bidAreaPath ? (
            Platform.OS === 'android' ? (
              <Path d={bidAreaPath} fill={resolvedBidColor} fillOpacity={isDark ? 0.16 : 0.1} />
            ) : (
              <Path d={bidAreaPath} fill={`url(#${bidAreaGradientId})`} />
            )
          ) : null}
          {spreadBandPath ? (
            <Path d={spreadBandPath} fill={resolvedAskColor} fillOpacity={isDark ? 0.11 : 0.07} />
          ) : null}

          {/* Stop Loss / Take Profit / entry lines */}
          {levelTags.map((level) => (
            <Line
              key={`level-line-${level.id}`}
              x1={0}
              y1={level.lineY}
              x2={plotRight}
              y2={level.lineY}
              stroke={level.lineColor}
              strokeDasharray="5 3"
              strokeWidth="1"
              strokeOpacity={0.9}
            />
          ))}

          {/* Dotted live reference lines at the current Ask and Bid across the plot */}
          {latestTick ? (
            <>
              <Line
                x1={0}
                y1={latestAskY}
                x2={plotRight}
                y2={latestAskY}
                stroke={resolvedAskColor}
                strokeDasharray="1.5 3"
                strokeWidth="0.85"
                strokeOpacity={isDark ? 0.72 : 0.62}
              />
              <Line
                x1={0}
                y1={latestBidY}
                x2={plotRight}
                y2={latestBidY}
                stroke={resolvedBidColor}
                strokeDasharray="1.5 3"
                strokeWidth="0.85"
                strokeOpacity={isDark ? 0.72 : 0.62}
              />
            </>
          ) : null}

          {/* Ask and Bid traces: soft outer stroke beneath a sharp core line */}
          {askPath ? (
            <>
              <Path
                d={askPath}
                stroke={resolvedAskColor}
                strokeWidth={GRAPH_TRACE_SOFT_STROKE_WIDTH}
                strokeOpacity={GRAPH_TRACE_SOFT_OPACITY}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <Path
                d={askPath}
                stroke={resolvedAskColor}
                strokeWidth={GRAPH_TRACE_MAIN_STROKE_WIDTH}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </>
          ) : null}
          {bidPath ? (
            <>
              <Path
                d={bidPath}
                stroke={resolvedBidColor}
                strokeWidth={GRAPH_TRACE_SOFT_STROKE_WIDTH}
                strokeOpacity={GRAPH_TRACE_SOFT_OPACITY}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <Path
                d={bidPath}
                stroke={resolvedBidColor}
                strokeWidth={GRAPH_TRACE_MAIN_STROKE_WIDTH}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </>
          ) : null}

          {/* First-frame single-tick indicator so tick #1 is legible before tick #2 arrives */}
          {tickCount === 1 && latestTick ? (
            <>
              <Line
                x1={Math.max(plotLeft, latestX - 18)}
                y1={latestAskY}
                x2={latestX}
                y2={latestAskY}
                stroke={resolvedAskColor}
                strokeWidth={GRAPH_TRACE_MAIN_STROKE_WIDTH}
                strokeLinecap="round"
              />
              <Line
                x1={Math.max(plotLeft, latestX - 18)}
                y1={latestBidY}
                x2={latestX}
                y2={latestBidY}
                stroke={resolvedBidColor}
                strokeWidth={GRAPH_TRACE_MAIN_STROKE_WIDTH}
                strokeLinecap="round"
              />
            </>
          ) : null}

          {/* Subtle visible-window High / Low markers on full-height order graphs */}
          {visibleExtrema?.high ? (
            <G>
              <Circle cx={visibleExtrema.high.x} cy={visibleExtrema.high.y} r={1.8} fill={resolvedAskColor} />
              <SvgText
                x={visibleExtrema.high.x}
                y={visibleExtrema.high.textY}
                fill={timeLabelColor}
                fontSize={EXTREMUM_FONT_SIZE}
                fontWeight="500"
                textAnchor={visibleExtrema.high.anchor}
              >
                {visibleExtrema.high.label}
              </SvgText>
            </G>
          ) : null}
          {visibleExtrema?.low ? (
            <G>
              <Circle cx={visibleExtrema.low.x} cy={visibleExtrema.low.y} r={1.8} fill={resolvedBidColor} />
              <SvgText
                x={visibleExtrema.low.x}
                y={visibleExtrema.low.textY}
                fill={timeLabelColor}
                fontSize={EXTREMUM_FONT_SIZE}
                fontWeight="500"
                textAnchor={visibleExtrema.low.anchor}
              >
                {visibleExtrema.low.label}
              </SvgText>
            </G>
          ) : null}

          {/* Live pulse heads at the newest Ask and Bid point */}
          {latestTick ? (
            <>
              <Circle
                cx={latestX}
                cy={latestAskY}
                r={LIVE_HEAD_HALO_RADIUS}
                fill={resolvedAskColor}
                fillOpacity={isDark ? 0.24 : 0.18}
              />
              <Circle
                cx={latestX}
                cy={latestBidY}
                r={LIVE_HEAD_HALO_RADIUS}
                fill={resolvedBidColor}
                fillOpacity={isDark ? 0.24 : 0.18}
              />
              <Circle
                cx={latestX}
                cy={latestAskY}
                r={LIVE_HEAD_RADIUS}
                fill={resolvedAskColor}
                stroke={surfaceColor}
                strokeWidth="1.25"
              />
              <Circle
                cx={latestX}
                cy={latestBidY}
                r={LIVE_HEAD_RADIUS}
                fill={resolvedBidColor}
                stroke={surfaceColor}
                strokeWidth="1.25"
              />
            </>
          ) : null}

          {/* Price-scale labels */}
          {priceLevels.map((priceLevel, index) => {
            const y = yForPrice(priceLevel);
            if (isCoveredByBadge(y)) return null;

            return (
              <SvgText
                key={`label-${index}`}
                x={priceLabelX}
                y={y + axisTextDrop}
                fill={labelColor}
                fontSize={axisFontSize}
                fontWeight="500"
                textAnchor="end"
              >
                {formatBackendPrice(priceLevel, '--', safePriceDecimals)}
              </SvgText>
            );
          })}

          {isCoveredByBadge(graphBottomGuideY) ? null : (
            <SvgText
              x={priceLabelX}
              y={graphBottomGuideY + 4}
              fill={labelColor}
              fontSize={axisFontSize}
              fontWeight="500"
              textAnchor="end"
            >
              {formatBackendPrice(bottomGuidePriceLevel, '--', safePriceDecimals)}
            </SvgText>
          )}

          {/* Time-scale labels in the dedicated bottom strip */}
          {timeColumns.map((column, index) => (
            <SvgText
              key={`time-${index}`}
              x={column.x}
              y={timeLabelY}
              fill={timeLabelColor}
              fontSize={TIME_FONT_SIZE}
              fontWeight="500"
              textAnchor={column.anchor}
            >
              {column.label}
            </SvgText>
          ))}

          {/* Order level tags: compact tinted label sitting on its own dashed line */}
          {levelTags.map((level) => (
            <G key={`level-tag-${level.id}`} x={level.tagX} y={level.tagY}>
              <Rect width={level.tagWidth} height={LEVEL_TAG_HEIGHT} rx={3} fill={surfaceColor} />
              <Rect
                width={level.tagWidth}
                height={LEVEL_TAG_HEIGHT}
                rx={3}
                fill={level.lineColor}
                fillOpacity={isDark ? 0.18 : 0.12}
                stroke={level.lineColor}
                strokeOpacity={0.65}
                strokeWidth="0.75"
              />
              <SvgText
                x={level.tagWidth / 2}
                y={LEVEL_TAG_HEIGHT / 2 + LEVEL_TAG_FONT_SIZE * 0.36}
                fill={level.textColor}
                fontSize={LEVEL_TAG_FONT_SIZE}
                fontWeight="700"
                textAnchor="middle"
              >
                {level.label}
              </SvgText>
            </G>
          ))}

          {/* Pinned top/bottom edge pills for Price (white), SL (red), and TP (green) outside the zoomed window */}
          {offScaleLevelTags.map((level) => (
            <G key={`offscale-tag-${level.id}`} x={level.tagX} y={level.tagY}>
              <Rect width={level.tagWidth} height={LEVEL_TAG_HEIGHT} rx={3} fill={surfaceColor} />
              <Rect
                width={level.tagWidth}
                height={LEVEL_TAG_HEIGHT}
                rx={3}
                fill={level.lineColor}
                fillOpacity={isDark ? 0.16 : 0.11}
                stroke={level.lineColor}
                strokeOpacity={0.65}
                strokeWidth="0.75"
              />
              <SvgText
                x={level.tagWidth / 2}
                y={LEVEL_TAG_HEIGHT / 2 + LEVEL_TAG_FONT_SIZE * 0.36}
                fill={level.textColor}
                fontSize={LEVEL_TAG_FONT_SIZE}
                fontWeight="700"
                textAnchor="middle"
              >
                {level.text}
              </SvgText>
            </G>
          ))}

          {/* Pointed right-axis Ask and Bid price flags with subtle displacement tether lines */}
          {latestTick && badgePositions ? (
            <>
              {Math.abs(badgePositions.askTop + GRAPH_BADGE_HEIGHT / 2 - latestAskY) > 2 ? (
                <Line
                  x1={plotRight}
                  y1={latestAskY}
                  x2={plotRight}
                  y2={badgePositions.askTop + GRAPH_BADGE_HEIGHT / 2}
                  stroke={resolvedAskColor}
                  strokeWidth="1"
                  strokeOpacity={0.8}
                />
              ) : null}
              {Math.abs(badgePositions.bidTop + GRAPH_BADGE_HEIGHT / 2 - latestBidY) > 2 ? (
                <Line
                  x1={plotRight}
                  y1={latestBidY}
                  x2={plotRight}
                  y2={badgePositions.bidTop + GRAPH_BADGE_HEIGHT / 2}
                  stroke={resolvedBidColor}
                  strokeWidth="1"
                  strokeOpacity={0.8}
                />
              ) : null}

              <G x={plotRight} y={badgePositions.askTop}>
                <Path d={AXIS_FLAG_PATH} fill={resolvedAskColor} />
                <SvgText
                  x={priceLabelX - plotRight}
                  y={GRAPH_BADGE_HEIGHT / 2 + axisTextDrop}
                  fill="#FFFFFF"
                  fontSize={axisFontSize}
                  fontWeight="700"
                  textAnchor="end"
                >
                  {latestAskLabel}
                </SvgText>
              </G>
              <G x={plotRight} y={badgePositions.bidTop}>
                <Path d={AXIS_FLAG_PATH} fill={resolvedBidColor} />
                <SvgText
                  x={priceLabelX - plotRight}
                  y={GRAPH_BADGE_HEIGHT / 2 + axisTextDrop}
                  fill="#FFFFFF"
                  fontSize={axisFontSize}
                  fontWeight="700"
                  textAnchor="end"
                >
                  {latestBidLabel}
                </SvgText>
              </G>
            </>
          ) : null}
        </Svg>
      ) : <ActivityIndicator accessibilityLabel="Loading live prices" style={{ height }} />}
    </View>
  );
});

// Collects the live ticks for `symbol` and commits them to the SVG renderer at <=10 Hz via ref-poll.
export const LiveOrderTickExecutionGraph = React.memo(function LiveOrderTickExecutionGraph(
  props: LiveOrderTickExecutionGraphProps,
) {
  const appForeground = useAppForeground();
  const effectiveEnabled = props.enabled !== false && appForeground;
  const ticks = useOrderExecutionTicks({ ...props, enabled: effectiveEnabled });
  const latestTicksRef = useRef(ticks);
  latestTicksRef.current = ticks;

  const [committedState, setCommittedState] = useState(() => ({
    symbol: props.symbol,
    ticks,
  }));

  useEffect(() => {
    const commitLatest = () => {
      const nextTicks = latestTicksRef.current;
      setCommittedState((prev) =>
        prev.symbol === props.symbol && prev.ticks === nextTicks
          ? prev
          : { symbol: props.symbol, ticks: nextTicks },
      );
    };

    commitLatest();
    if (!effectiveEnabled) {
      return undefined;
    }

    const interval = setInterval(commitLatest, LIVE_TICK_GRAPH_COMMIT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [effectiveEnabled, props.symbol]);

  // Switch instruments immediately without painting one frame of the previous symbol's scale.
  const renderedTicks = committedState.symbol === props.symbol
    ? (committedState.ticks.length === 0 && ticks.length > 0 ? ticks : committedState.ticks)
    : ticks;

  return (
    <OrderTickExecutionGraph
      ticks={renderedTicks}
      height={props.height}
      bidColor={props.bidColor}
      askColor={props.askColor}
      priceDecimals={props.priceDecimals}
      isDark={props.isDark}
      backgroundColor={props.backgroundColor}
      borderRadius={props.borderRadius}
      stopLoss={props.stopLoss}
      takeProfit={props.takeProfit}
      entryPrice={props.entryPrice}
    />
  );
});

// Container clips the SVG cleanly (full-bleed by default; callers may supply borderRadius).
const styles = StyleSheet.create({
  card: {
    width: '100%',
    overflow: 'hidden',
  },
});
