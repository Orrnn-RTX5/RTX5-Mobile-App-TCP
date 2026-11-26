// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the live Bid/Ask tick trace SVG graph displayed on the Order Ticket
// and position-edit screens, complete with horizontal grid lines, right-axis
// price labels, and non-overlapping Ask/Bid price badges for the latest tick.
//
// HOW IT WORKS:
// - `OrderTickExecutionGraph`: Pure SVG presentation component taking an array
//   of `TickPoint` values, computing auto-scaled Y bounds, SVG paths for Ask
//   and Bid lines, and clamped badge positions so Ask and Bid pills never collide.
// - `LiveOrderTickExecutionGraph`: Thin wrapper that accumulates real-time
//   ticks via `useOrderExecutionTicks` and passes them into the SVG renderer.
// =============================================================================

/**
 * Order tick execution graph — renders a live bid/ask trace with badged
 * latest-tick price labels on the right axis. Pure presentation; the
 * `LiveOrderTickExecutionGraph` wrapper subscribes to live data.
 */
import { formatBackendPrice } from '../../../utils/backendPrice';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { clampValue, isValidTickPoint, resolveFallbackTickSize } from './tickHelpers';
import { useOrderExecutionTicks } from './useOrderExecutionTicks';
import {
  DEFAULT_GRAPH_HEIGHT,
  GRAPH_AXIS_LABEL_OFFSET,
  GRAPH_AXIS_LABEL_RIGHT_PADDING,
  GRAPH_BADGE_GAP,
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

// Pure SVG tick-trace renderer for Bid and Ask lines with right-axis price badges.
export const OrderTickExecutionGraph = React.memo(function OrderTickExecutionGraph({
  ticks,
  height = DEFAULT_GRAPH_HEIGHT,
  bidColor = '#2563EB',
  askColor = '#E53935',
  priceDecimals = 5,
  isDark = false,
  backgroundColor,
}: OrderTickExecutionGraphProps) {
  // Measure the card width on layout, starting with a window-width estimate so frame 1 can draw.
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const layoutWidth = measuredWidth > 0
    ? measuredWidth
    : Math.max(0, Math.round(windowWidth - 32));

  // Keep the embedded execution graph visually attached to the parent order
  // sheet. Without these theme-aware drawing colors, dark mode still showed a
  // light graph card at the bottom of the SL/TP flow.
  const surfaceColor = backgroundColor ?? (isDark ? '#1E1E1E' : '#FFFFFF');
  const gridColor = isDark ? 'rgba(148,163,184,0.2)' : '#D3D8E0';
  const labelColor = isDark ? '#94A3B8' : '#7B8794';

  // Keep up to the latest 120 valid ticks; duplicate a lone first tick so a flat horizontal line draws.
  const visibleTicks = useMemo(() => {
    const nextTicks = ticks.filter(isValidTickPoint).slice(-120);
    if (nextTicks.length === 1) {
      return [
        nextTicks[0],
        { ...nextTicks[0], time: nextTicks[0].time + 1 },
      ];
    }

    return nextTicks;
  }, [ticks]);

  // Estimate the smallest price increment so flat markets still have a visible vertical range.
  const fallbackTickSize = useMemo(
    () => resolveFallbackTickSize(visibleTicks, priceDecimals),
    [priceDecimals, visibleTicks],
  );

  const gridLineSpacing = Math.max(
    0,
    (height - GRAPH_TOP_PADDING - GRAPH_BOTTOM_PADDING) / Math.max(GRAPH_LABEL_COUNT, 1),
  );

  // Compute padded vertical min/max bounds across all visible Bid and Ask prices.
  const { chartMin, chartMax } = useMemo(() => {
    if (visibleTicks.length === 0) {
      return { chartMin: 0, chartMax: fallbackTickSize * 6 };
    }

    let minPrice = Number.POSITIVE_INFINITY;
    let maxPrice = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < visibleTicks.length; i += 1) {
      const tick = visibleTicks[i];
      if (tick.bid < minPrice) minPrice = tick.bid;
      if (tick.ask < minPrice) minPrice = tick.ask;
      if (tick.bid > maxPrice) maxPrice = tick.bid;
      if (tick.ask > maxPrice) maxPrice = tick.ask;
    }

    const pricePadding = (maxPrice - minPrice) * 0.15 || fallbackTickSize;

    return {
      chartMin: minPrice - pricePadding,
      chartMax: maxPrice + pricePadding,
    };
  }, [fallbackTickSize, visibleTicks]);

  // Precompute plot rectangle edges and price span for coordinate projection helpers.
  const plotWidth = Math.max(0, layoutWidth - GRAPH_RIGHT_AXIS_WIDTH - GRAPH_LEFT_PADDING);
  const plotHeight = Math.max(0, gridLineSpacing * Math.max(GRAPH_LABEL_COUNT - 1, 0));
  const plotLeft = GRAPH_LEFT_PADDING;
  const plotRight = plotLeft + plotWidth;
  const graphBottomGuideY = Math.min(height - 1, GRAPH_TOP_PADDING + gridLineSpacing * Math.max(GRAPH_LABEL_COUNT, 1));
  const priceLabelX = Math.min(
    layoutWidth - GRAPH_AXIS_LABEL_RIGHT_PADDING,
    plotRight + GRAPH_AXIS_LABEL_OFFSET,
  );

  const chartSpan = Math.max(chartMax - chartMin, fallbackTickSize);
  const latestTick = visibleTicks[visibleTicks.length - 1];

  // Maps a tick's array index to its horizontal pixel X coordinate inside the plot area.
  const xForTick = (index: number, total: number) => {
    if (total <= 1) {
      return plotLeft;
    }

    return plotLeft + (index / (total - 1)) * plotWidth;
  };

  // Maps a numeric market price to its vertical pixel Y coordinate (higher price = smaller Y).
  const yForPrice = (price: number) =>
    GRAPH_TOP_PADDING + plotHeight - ((price - chartMin) / chartSpan) * plotHeight;

  // Builds an SVG path string ("M x y L x y ...") tracing either the Ask or Bid series.
  const buildTracePath = (side: 'bid' | 'ask') => {
    const total = visibleTicks.length;
    if (total === 0) return '';

    const parts = new Array<string>(total);
    parts[0] = `M ${xForTick(0, total)} ${yForPrice(visibleTicks[0][side])}`;
    for (let index = 1; index < total; index += 1) {
      parts[index] = `L ${xForTick(index, total)} ${yForPrice(visibleTicks[index][side])}`;
    }

    return parts.join(' ');
  };

  // Memoize the Ask and Bid SVG path strings so they rebuild only when ticks or layout change.
  const askPath = useMemo(
    () => (layoutWidth > 0 ? buildTracePath('ask') : ''),
    [layoutWidth, visibleTicks, chartMin, chartSpan, plotWidth, plotHeight],
  );

  const bidPath = useMemo(
    () => (layoutWidth > 0 ? buildTracePath('bid') : ''),
    [layoutWidth, visibleTicks, chartMin, chartSpan, plotWidth, plotHeight],
  );

  // Generate evenly spaced horizontal reference price levels from chartMax down to chartMin.
  const priceLevels = useMemo(
    () =>
      Array.from({ length: GRAPH_LABEL_COUNT }, (_, index) =>
        chartMax - (chartSpan * index) / Math.max(GRAPH_LABEL_COUNT - 1, 1),
      ),
    [chartMax, chartSpan],
  );

  const bottomGuidePriceLevel =
    chartMin - chartSpan / Math.max(GRAPH_LABEL_COUNT - 1, 1);

  // Position the right-axis Ask and Bid price pills while separating them if spread is very tight.
  const badgePositions = useMemo(() => {
    if (!latestTick) return null;

    const topLimit = GRAPH_TOP_PADDING;
    const bottomLimit = GRAPH_TOP_PADDING + plotHeight - GRAPH_BADGE_HEIGHT;
    let askTop = clampValue(yForPrice(latestTick.ask) - GRAPH_BADGE_HEIGHT / 2, topLimit, bottomLimit);
    let bidTop = clampValue(yForPrice(latestTick.bid) - GRAPH_BADGE_HEIGHT / 2, topLimit, bottomLimit);

    if (bidTop < askTop + GRAPH_MIN_LINE_GAP) {
      bidTop = Math.min(bottomLimit, askTop + GRAPH_MIN_LINE_GAP);
      if (bidTop >= bottomLimit) {
        askTop = Math.max(topLimit, bidTop - GRAPH_MIN_LINE_GAP);
      }
    }

    return { askTop, bidTop };
  }, [latestTick, plotHeight]);

  // Captures the real container width once React Native measures the card.
  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredWidth((current) => (current === nextWidth ? current : nextWidth));
    }
  };

  // Render the SVG layers in back-to-front order (or a spinner while awaiting the first tick):
  // 1. Dashed horizontal grid lines
  // 2. Soft glow + crisp Ask and Bid trace lines
  // 3. Right-axis price labels and bottom guide line
  // 4. Connector ticks and colored right-axis Ask/Bid latest-price badges
  return (
    <View style={[styles.card, { height, backgroundColor: surfaceColor }]} onLayout={handleLayout}>
      {layoutWidth > 0 && visibleTicks.length > 0 ? (
        <Svg width={layoutWidth} height={height}>
          {priceLevels.map((priceLevel, index) => {
            const y = yForPrice(priceLevel);

            return (
              <Line
                key={`grid-${index}`}
                x1={plotLeft} y1={y} x2={plotRight} y2={y}
                stroke={gridColor} strokeDasharray="4 4" strokeWidth="1"
              />
            );
          })}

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

          {priceLevels.map((priceLevel, index) => (
            <SvgText
              key={`label-${index}`}
              x={priceLabelX} y={yForPrice(priceLevel) + 4}
              fill={labelColor} fontSize="10" fontWeight="500" textAnchor="end"
            >
              {formatBackendPrice(priceLevel)}
            </SvgText>
          ))}

          <Line
            x1={plotLeft} y1={graphBottomGuideY} x2={plotRight} y2={graphBottomGuideY}
            stroke={gridColor} strokeDasharray="4 4" strokeWidth="1"
          />
          <SvgText
            x={priceLabelX} y={graphBottomGuideY + 4}
            fill={labelColor} fontSize="10" fontWeight="500" textAnchor="end"
          >
            {formatBackendPrice(bottomGuidePriceLevel)}
          </SvgText>

          {latestTick ? (
            <>
              <Line x1={plotRight - 2} y1={yForPrice(latestTick.ask)} x2={layoutWidth - GRAPH_BADGE_WIDTH - GRAPH_BADGE_GAP} y2={yForPrice(latestTick.ask)} stroke={askColor} strokeWidth="0.9" />
              <Line x1={plotRight - 2} y1={yForPrice(latestTick.bid)} x2={layoutWidth - GRAPH_BADGE_WIDTH - GRAPH_BADGE_GAP} y2={yForPrice(latestTick.bid)} stroke={bidColor} strokeWidth="0.9" />
            </>
          ) : null}

          {latestTick && badgePositions ? (
            <>
              <G x={layoutWidth - GRAPH_BADGE_WIDTH - GRAPH_BADGE_GAP} y={badgePositions.askTop}>
                <Rect width={GRAPH_BADGE_WIDTH} height={GRAPH_BADGE_HEIGHT} rx={5} fill={askColor} />
                <SvgText x={GRAPH_BADGE_WIDTH / 2} y={GRAPH_BADGE_HEIGHT / 2 + 3} fill="#FFFFFF" fontSize="9" fontWeight="700" textAnchor="middle">
                  {formatBackendPrice(latestTick.ask)}
                </SvgText>
              </G>
              <G x={layoutWidth - GRAPH_BADGE_WIDTH - GRAPH_BADGE_GAP} y={badgePositions.bidTop}>
                <Rect width={GRAPH_BADGE_WIDTH} height={GRAPH_BADGE_HEIGHT} rx={5} fill={bidColor} />
                <SvgText x={GRAPH_BADGE_WIDTH / 2} y={GRAPH_BADGE_HEIGHT / 2 + 3} fill="#FFFFFF" fontSize="9" fontWeight="700" textAnchor="middle">
                  {formatBackendPrice(latestTick.bid)}
                </SvgText>
              </G>
            </>
          ) : null}
        </Svg>
      ) : <ActivityIndicator accessibilityLabel="Loading live prices" style={{ height }} />}
    </View>
  );
});

// Stateful wrapper that collects incoming live ticks for `symbol` and renders the SVG graph.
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
    />
  );
});

// Container styling clipping the SVG canvas cleanly inside rounded corners.
const styles = StyleSheet.create({
  card: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    overflow: 'hidden',
  },
});
