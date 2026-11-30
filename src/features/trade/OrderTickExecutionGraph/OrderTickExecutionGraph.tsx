// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Draws the small live Bid/Ask tick graph shown on the New Order screen and on
// the position and pending-order screens.
//
// WHAT YOU SEE:
// - Two thin lines: Ask (the buy price) and Bid (the sell price). Every point is
//   one real price update from the broker. Points are joined by straight lines,
//   so nothing is smoothed or invented between two updates.
// - A faint band between the two lines: the spread.
// - A price scale on the right with round price steps, and two filled badges
//   that show the current Ask and Bid on that same scale.
// - A dotted line across the plot at the current Ask and at the current Bid.
// - A dashed line with a small tag for Stop Loss, Take Profit and the pending
//   entry price, only when that price is inside the visible price range.
// - The time of the oldest and of the newest update under the plot.
//
// THE LOOK, ON PURPOSE:
// Flat colors only: no gradients, no shadows, no glowing rings. Each kind of line
// has its own style so they are never mixed up: solid faint = grid, dotted = live
// price, dashed = order level, solid strong = the price trace.
//
// HOW IT WORKS:
// - `OrderTickExecutionGraph`: draws only. It gets the list of ticks as a prop.
// - `LiveOrderTickExecutionGraph`: collects the live ticks with
//   `useOrderExecutionTicks` and hands them to the drawing component.
// =============================================================================

import { formatBackendPrice } from '../../../utils/backendPrice';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { clampValue, isValidTickPoint, resolveFallbackTickSize, roundToDecimals } from './tickHelpers';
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

// Price steps on the scale are always 1, 2, 2.5 or 5 times a power of ten.
const NICE_STEP_MULTIPLIERS = [1, 2, 2.5, 5, 10] as const;
// The graph never draws more than this many of the newest ticks.
const MAX_VISIBLE_TICKS = 120;
// With fewer ticks than this, the trace keeps a fixed gap per tick and grows in from the
// right, instead of stretching two or three ticks across the whole plot.
const MIN_TRACE_SLOTS = 40;
// Free space between the newest point and the price scale.
const LIVE_HEAD_RIGHT_INSET = 10;
const LIVE_HEAD_RADIUS = 2.75;
const BADGE_RADIUS = 3;
// Text size of the price scale. It shrinks for long prices so they never cross the scale line.
const AXIS_FONT_MAX = 10;
const AXIS_FONT_MIN = 7;
const AXIS_LABEL_LEFT_GAP = 4;
const TIME_FONT_SIZE = 9;
const LEVEL_TAG_HEIGHT = 14;
const LEVEL_TAG_FONT_SIZE = 8.5;

/** Rounds a raw price step up to the next round step (1 / 2 / 2.5 / 5 × 10^n). */
function resolveNicePriceStep(rawStep: number, minStep: number): number {
  const safeMin = Number.isFinite(minStep) && minStep > 0 ? minStep : 0.00001;
  const target = Math.max(Number.isFinite(rawStep) ? rawStep : 0, safeMin);
  const exponent = Math.floor(Math.log10(target));
  const magnitude = Math.pow(10, exponent);
  const normalized = target / magnitude;

  for (let i = 0; i < NICE_STEP_MULTIPLIERS.length; i += 1) {
    if (normalized <= NICE_STEP_MULTIPLIERS[i] + 1e-9) {
      return Math.max(safeMin, NICE_STEP_MULTIPLIERS[i] * magnitude);
    }
  }

  return Math.max(safeMin, 10 * magnitude);
}

/** Turns a tick time (seconds or milliseconds) into `HH:MM:SS` for the line under the plot. */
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

// How one order level (Stop Loss, Take Profit or pending entry) is drawn.
type LevelStyle = {
  id: 'sl' | 'tp' | 'entry';
  label: string;
  lineColor: string;
  textColor: string;
};

// An order level with the pixel position of its line and of its tag.
type PlacedLevelTag = LevelStyle & { lineY: number; tagX: number; tagY: number; tagWidth: number };

// Pure SVG tick-trace renderer for Bid and Ask lines with a right-side price scale.
export const OrderTickExecutionGraph = React.memo(function OrderTickExecutionGraph({
  ticks,
  height = DEFAULT_GRAPH_HEIGHT,
  bidColor = '#2563EB',
  askColor = '#E53935',
  priceDecimals = 5,
  isDark = false,
  backgroundColor,
  borderRadius = 12,
  stopLoss,
  takeProfit,
  entryPrice,
}: OrderTickExecutionGraphProps) {
  // Measure the real width on layout. Until then use the window width so the first frame can draw.
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const layoutWidth = measuredWidth > 0
    ? measuredWidth
    : Math.max(0, Math.round(windowWidth - 32));

  const safePriceDecimals = Number.isInteger(priceDecimals) && priceDecimals >= 0 && priceDecimals <= 10
    ? priceDecimals
    : 5;

  // Colors. Everything that is not a price uses one quiet gray family.
  const surfaceColor = backgroundColor ?? (isDark ? '#12151C' : '#FFFFFF');
  const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.07)';
  const axisColor = isDark ? 'rgba(148,163,184,0.26)' : 'rgba(15,23,42,0.16)';
  const labelColor = isDark ? '#8B97AD' : '#64748B';
  const timeLabelColor = isDark ? '#6B778C' : '#94A3B8';
  const spreadBandColor = isDark ? 'rgba(148,163,184,0.10)' : 'rgba(15,23,42,0.04)';

  // Only real ticks are drawn, and only the newest ones.
  const visibleTicks = useMemo(
    () => ticks.filter(isValidTickPoint).slice(-MAX_VISIBLE_TICKS),
    [ticks],
  );

  // The smallest price move seen, so a flat market still gets a sensible price range.
  const fallbackTickSize = useMemo(
    () => resolveFallbackTickSize(visibleTicks, safePriceDecimals),
    [safePriceDecimals, visibleTicks],
  );

  const gridLineSpacing = Math.max(
    0,
    (height - GRAPH_TOP_PADDING - GRAPH_BOTTOM_PADDING) / Math.max(GRAPH_LABEL_COUNT, 1),
  );

  // Lowest and highest price of the scale, snapped to round price steps.
  const { chartMin, chartMax } = useMemo(() => {
    const intervals = Math.max(GRAPH_LABEL_COUNT - 1, 1);
    if (visibleTicks.length === 0) {
      return {
        chartMin: 0,
        chartMax: roundToDecimals(fallbackTickSize * intervals, safePriceDecimals),
      };
    }

    let minPrice = Number.POSITIVE_INFINITY;
    let maxPrice = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < visibleTicks.length; i += 1) {
      const tick = visibleTicks[i];
      if (tick.bid < minPrice) minPrice = tick.bid;
      if (tick.ask > maxPrice) maxPrice = tick.ask;
    }

    const rawSpan = maxPrice - minPrice;
    const pricePadding = Math.max(rawSpan * 0.24, fallbackTickSize * 1.5);
    const paddedMin = minPrice - pricePadding;
    const paddedMax = maxPrice + pricePadding;
    const niceStep = resolveNicePriceStep((paddedMax - paddedMin) / intervals, fallbackTickSize);

    // Center the round steps on the middle of the prices so the trace sits mid-plot.
    const midPrice = (minPrice + maxPrice) / 2;
    const totalSpan = niceStep * intervals;
    const snappedMin = roundToDecimals(
      Math.floor((midPrice - totalSpan / 2) / niceStep) * niceStep,
      safePriceDecimals,
    );
    const snappedMax = roundToDecimals(snappedMin + totalSpan, safePriceDecimals);

    if (snappedMax > snappedMin && snappedMin <= minPrice && snappedMax >= maxPrice) {
      return { chartMin: snappedMin, chartMax: snappedMax };
    }

    // The centered steps did not cover every price: fall back to a wider step.
    const widerStep = resolveNicePriceStep(niceStep * 1.25, fallbackTickSize);
    const widerMin = roundToDecimals(
      Math.floor(paddedMin / widerStep) * widerStep,
      safePriceDecimals,
    );
    const widerMax = roundToDecimals(widerMin + widerStep * intervals, safePriceDecimals);

    return {
      chartMin: widerMin,
      chartMax: widerMax > widerMin ? widerMax : roundToDecimals(widerMin + fallbackTickSize * intervals, safePriceDecimals),
    };
  }, [fallbackTickSize, safePriceDecimals, visibleTicks]);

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
  const firstTick = visibleTicks[0];

  // The newest tick always sits at the right end. Older ticks step to the left by a fixed gap.
  const tickStepX = traceSpanWidth / Math.max(Math.max(tickCount, MIN_TRACE_SLOTS) - 1, 1);
  const xForTick = (index: number, total: number) => traceRight - (total - 1 - index) * tickStepX;

  // Turns a price into a vertical pixel position (a higher price is higher up).
  const yForPrice = (price: number) =>
    GRAPH_TOP_PADDING + plotHeight - ((price - chartMin) / chartSpan) * plotHeight;

  // The Ask line, the Bid line and the band between them, as straight lines from tick to tick.
  const { askPath, bidPath, spreadBandPath } = useMemo(() => {
    if (layoutWidth <= 0 || tickCount < 2 || traceSpanWidth <= 0) {
      return { askPath: '', bidPath: '', spreadBandPath: '' };
    }

    const askPoints = new Array<string>(tickCount);
    const bidPoints = new Array<string>(tickCount);
    const bidPointsBackwards = new Array<string>(tickCount);
    for (let index = 0; index < tickCount; index += 1) {
      const x = xForTick(index, tickCount).toFixed(2);
      const bidPoint = `${x} ${yForPrice(visibleTicks[index].bid).toFixed(2)}`;
      askPoints[index] = `${x} ${yForPrice(visibleTicks[index].ask).toFixed(2)}`;
      bidPoints[index] = bidPoint;
      bidPointsBackwards[tickCount - 1 - index] = bidPoint;
    }

    const askD = `M ${askPoints.join(' L ')}`;
    return {
      askPath: askD,
      bidPath: `M ${bidPoints.join(' L ')}`,
      spreadBandPath: `${askD} L ${bidPointsBackwards.join(' L ')} Z`,
    };
  }, [layoutWidth, visibleTicks, tickCount, chartMin, chartSpan, traceRight, tickStepX, traceSpanWidth, plotHeight]);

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
  const latestAskY = latestTick ? yForPrice(latestTick.ask) : 0;
  const latestBidY = latestTick ? yForPrice(latestTick.bid) : 0;
  const latestAskLabel = latestTick ? formatBackendPrice(latestTick.ask, '--', safePriceDecimals) : '';
  const latestBidLabel = latestTick ? formatBackendPrice(latestTick.bid, '--', safePriceDecimals) : '';

  // One text size for the whole price scale and both badges, small enough for the longest price.
  const axisFontSize = useMemo(() => {
    const widestEm = Math.max(
      estimateLabelEm(formatBackendPrice(chartMax, '--', safePriceDecimals)),
      estimateLabelEm(latestAskLabel),
      1,
    );
    const roomForText = Math.max(0, priceLabelX - plotRight - AXIS_LABEL_LEFT_GAP);
    return clampValue(Math.floor((roomForText / widestEm) * 4) / 4, AXIS_FONT_MIN, AXIS_FONT_MAX);
  }, [chartMax, latestAskLabel, safePriceDecimals, priceLabelX, plotRight]);
  // Moves a text down from its center line so the digits sit centered on that line.
  const axisTextDrop = axisFontSize * 0.36;

  // Stop Loss, Take Profit and pending entry lines. A level outside the visible prices is left
  // out, so a far-away target never squeezes the live trace flat.
  const levelTags = useMemo<PlacedLevelTag[]>(() => {
    const candidates: Array<LevelStyle & { value: number | null | undefined }> = [
      { id: 'tp', label: 'TP', value: takeProfit, lineColor: '#10B981', textColor: isDark ? '#34D399' : '#047857' },
      { id: 'entry', label: 'ENTRY', value: entryPrice, lineColor: '#F59E0B', textColor: isDark ? '#FBBF24' : '#B45309' },
      { id: 'sl', label: 'SL', value: stopLoss, lineColor: '#EF4444', textColor: isDark ? '#F87171' : '#B91C1C' },
    ];

    const placed: PlacedLevelTag[] = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const { value, ...level } = candidates[i];
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value <= 0 ||
        value < chartMin ||
        value > chartMax
      ) {
        continue;
      }

      const lineY = GRAPH_TOP_PADDING + plotHeight - ((value - chartMin) / chartSpan) * plotHeight;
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

    return placed;
  }, [chartMax, chartMin, chartSpan, entryPrice, graphBottomGuideY, isDark, plotHeight, plotLeft, stopLoss, takeProfit]);

  // Where the Ask and Bid badges sit on the price scale. With a tight spread the two would
  // overlap, so both move apart by the same amount and stay next to their own line.
  const badgePositions = useMemo(() => {
    if (!latestTick) return null;

    const topLimit = 1;
    const bottomLimit = Math.max(topLimit, Math.min(height - GRAPH_BADGE_HEIGHT - 1, graphBottomGuideY - GRAPH_BADGE_HEIGHT / 2));
    let askTop = yForPrice(latestTick.ask) - GRAPH_BADGE_HEIGHT / 2;
    let bidTop = yForPrice(latestTick.bid) - GRAPH_BADGE_HEIGHT / 2;

    const overlap = askTop + GRAPH_MIN_LINE_GAP - bidTop;
    if (overlap > 0) {
      askTop -= overlap / 2;
      bidTop += overlap / 2;
    }

    askTop = clampValue(askTop, topLimit, Math.max(topLimit, bottomLimit - GRAPH_MIN_LINE_GAP));
    bidTop = clampValue(bidTop, askTop + GRAPH_MIN_LINE_GAP, Math.max(askTop + GRAPH_MIN_LINE_GAP, bottomLimit));

    return { askTop, bidTop };
  }, [latestTick, plotHeight, height, graphBottomGuideY, chartMin, chartSpan]);

  // A scale label that would sit under a badge is hidden, so no half-covered digits show.
  const isCoveredByBadge = (labelY: number) => {
    if (!badgePositions) return false;
    const reach = GRAPH_BADGE_HEIGHT / 2 + axisFontSize * 0.5 + 2;
    return (
      Math.abs(labelY - (badgePositions.askTop + GRAPH_BADGE_HEIGHT / 2)) < reach ||
      Math.abs(labelY - (badgePositions.bidTop + GRAPH_BADGE_HEIGHT / 2)) < reach
    );
  };

  // Times under the plot. The left one shows only once the trace reaches the left edge,
  // because only then does the left edge stand for the oldest tick.
  const startClockLabel = firstTick ? formatTickClock(firstTick.time) : '';
  const latestClockLabel = latestTick ? formatTickClock(latestTick.time) : '';
  const traceFillsPlot = tickCount >= MIN_TRACE_SLOTS;
  const showStartClock = Boolean(traceFillsPlot && startClockLabel && startClockLabel !== latestClockLabel);
  const timeLabelY = Math.min(height - 3, graphBottomGuideY + 12);

  // Keeps the real width once React Native has measured the card.
  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredWidth((current) => (current === nextWidth ? current : nextWidth));
    }
  };

  // Layers, from the back to the front:
  // 1. Grid lines and the price-scale line
  // 2. The spread band
  // 3. Stop Loss / Take Profit / entry lines
  // 4. Dotted lines at the current Ask and Bid
  // 5. The Ask and Bid traces and their newest points
  // 6. Price-scale labels and the times under the plot
  // 7. Level tags and the Ask and Bid badges
  return (
    <View style={[styles.card, { height, backgroundColor: surfaceColor, borderRadius }]} onLayout={handleLayout}>
      {layoutWidth > 0 && tickCount > 0 ? (
        <Svg width={layoutWidth} height={height}>
          {/* Grid: one faint solid line per price step, with a small notch on the price scale */}
          {priceLevels.map((priceLevel, index) => {
            const y = yForPrice(priceLevel);

            return (
              <G key={`grid-${index}`}>
                <Line x1={0} y1={y} x2={plotRight} y2={y} stroke={gridColor} strokeWidth="0.75" />
                <Line x1={plotRight} y1={y} x2={plotRight + 3} y2={y} stroke={axisColor} strokeWidth="0.75" />
              </G>
            );
          })}

          <Line
            x1={0}
            y1={graphBottomGuideY}
            x2={plotRight}
            y2={graphBottomGuideY}
            stroke={gridColor}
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

          {/* The line that separates the plot from the price scale */}
          <Line x1={plotRight} y1={0} x2={plotRight} y2={height} stroke={axisColor} strokeWidth="0.75" />

          {/* The spread: a faint band between the Ask and the Bid trace */}
          {spreadBandPath ? <Path d={spreadBandPath} fill={spreadBandColor} /> : null}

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

          {/* Dotted lines at the current Ask and Bid, across the plot up to the price scale */}
          {latestTick ? (
            <>
              <Line
                x1={0}
                y1={latestAskY}
                x2={plotRight}
                y2={latestAskY}
                stroke={askColor}
                strokeDasharray="1.5 3"
                strokeWidth="0.75"
                strokeOpacity={0.6}
              />
              <Line
                x1={0}
                y1={latestBidY}
                x2={plotRight}
                y2={latestBidY}
                stroke={bidColor}
                strokeDasharray="1.5 3"
                strokeWidth="0.75"
                strokeOpacity={0.6}
              />
            </>
          ) : null}

          {/* The Ask and Bid traces: a soft wide stroke under a thin sharp one */}
          {askPath ? (
            <>
              <Path d={askPath} stroke={askColor} strokeWidth={GRAPH_TRACE_SOFT_STROKE_WIDTH} strokeOpacity={GRAPH_TRACE_SOFT_OPACITY} fill="none" strokeLinejoin="round" strokeLinecap="round" />
              <Path d={askPath} stroke={askColor} strokeWidth={GRAPH_TRACE_MAIN_STROKE_WIDTH} fill="none" strokeLinejoin="round" strokeLinecap="round" />
            </>
          ) : null}
          {bidPath ? (
            <>
              <Path d={bidPath} stroke={bidColor} strokeWidth={GRAPH_TRACE_SOFT_STROKE_WIDTH} strokeOpacity={GRAPH_TRACE_SOFT_OPACITY} fill="none" strokeLinejoin="round" strokeLinecap="round" />
              <Path d={bidPath} stroke={bidColor} strokeWidth={GRAPH_TRACE_MAIN_STROKE_WIDTH} fill="none" strokeLinejoin="round" strokeLinecap="round" />
            </>
          ) : null}

          {/* The newest Ask and Bid point */}
          {latestTick ? (
            <>
              <Circle cx={latestX} cy={latestAskY} r={LIVE_HEAD_RADIUS} fill={askColor} stroke={surfaceColor} strokeWidth="1.25" />
              <Circle cx={latestX} cy={latestBidY} r={LIVE_HEAD_RADIUS} fill={bidColor} stroke={surfaceColor} strokeWidth="1.25" />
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

          {/* Times under the plot: oldest tick on the left, newest tick on the right */}
          {showStartClock ? (
            <SvgText
              x={plotLeft}
              y={timeLabelY}
              fill={timeLabelColor}
              fontSize={TIME_FONT_SIZE}
              fontWeight="500"
              textAnchor="start"
            >
              {startClockLabel}
            </SvgText>
          ) : null}
          {latestClockLabel ? (
            <SvgText
              x={plotRight - 6}
              y={timeLabelY}
              fill={timeLabelColor}
              fontSize={TIME_FONT_SIZE}
              fontWeight="500"
              textAnchor="end"
            >
              {latestClockLabel}
            </SvgText>
          ) : null}

          {/* Level tags: a small tinted label sitting on its own dashed line */}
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
                strokeOpacity={0.6}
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

          {/* The current Ask and Bid on the price scale, in the same column as the scale labels */}
          {latestTick && badgePositions ? (
            <>
              <G x={plotRight} y={badgePositions.askTop}>
                <Rect width={GRAPH_BADGE_WIDTH} height={GRAPH_BADGE_HEIGHT} rx={BADGE_RADIUS} fill={askColor} />
                <SvgText
                  x={priceLabelX - plotRight}
                  y={GRAPH_BADGE_HEIGHT / 2 + axisTextDrop}
                  fill="#FFFFFF"
                  fontSize={axisFontSize}
                  fontWeight="600"
                  textAnchor="end"
                >
                  {latestAskLabel}
                </SvgText>
              </G>
              <G x={plotRight} y={badgePositions.bidTop}>
                <Rect width={GRAPH_BADGE_WIDTH} height={GRAPH_BADGE_HEIGHT} rx={BADGE_RADIUS} fill={bidColor} />
                <SvgText
                  x={priceLabelX - plotRight}
                  y={GRAPH_BADGE_HEIGHT / 2 + axisTextDrop}
                  fill="#FFFFFF"
                  fontSize={axisFontSize}
                  fontWeight="600"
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

// Collects the live ticks for `symbol` and draws them with the graph above.
export const LiveOrderTickExecutionGraph = React.memo(function LiveOrderTickExecutionGraph(
  props: LiveOrderTickExecutionGraphProps,
) {
  const ticks = useOrderExecutionTicks(props);

  return (
    <OrderTickExecutionGraph
      ticks={ticks}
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

// The card clips the drawing to its rounded corners.
const styles = StyleSheet.create({
  card: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    overflow: 'hidden',
  },
});
