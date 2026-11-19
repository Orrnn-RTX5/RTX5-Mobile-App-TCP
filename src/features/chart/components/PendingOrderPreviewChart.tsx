// =============================================================================
// FILE: PendingOrderPreviewChart.tsx
//
// A small picture of where a pending order would sit compared with the current price. A pending
// order is an order that waits until the price reaches a chosen level. The picture is drawn with
// SVG (simple vector shapes), not with the big chart WebView. It shows:
// - dashed grey guide lines with price labels on the right,
// - two short lines on the left that trace recent ask (buy) and bid (sell) prices,
// - one line with a colored price tag for each important level: the order's entry price (with a
//   round marker), the stop limit price, the stop loss (SL), the take profit (TP), and the live
//   ask and bid.
// Price tags are moved apart when they would overlap, so all stay readable. The chart screen hands
// this component to the trade panel (ChartTradeFeature.tsx) as one of its parts; the current trade
// panel does not draw it. Sizes come from ChartScreen.constants.ts.
// =============================================================================

// Imports: price formatting, theme, React, SVG shapes, a few types, and the preview size constants
// plus the clamp helper.
import { formatBackendPrice } from '../../../utils/backendPrice';
import { useTheme } from '../../../ui/theme/useTheme';
import React, { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

// Type imports that are not used in this file.
import {
  type TradeVolumeBounds,
} from '../../../utils/tradeVolume';
import {
  type ChartTimeRange,
} from '../timeRangePresets';
import {
  type FooterLotPickerMode,
} from '../chartTradeInteractionUtils';

import { CHART_TRADE_MINI_PREVIEW_AXIS_WIDTH, CHART_TRADE_MINI_PREVIEW_LEFT_PAD, CHART_TRADE_MINI_PREVIEW_HEIGHT, CHART_TRADE_MINI_PREVIEW_TOP_PAD, CHART_TRADE_MINI_PREVIEW_BOTTOM_PAD, CHART_TRADE_MINI_PREVIEW_TAG_WIDTH, CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT, clampValue } from "../ChartScreen.constants";


/**
 * Mini preview chart for a pending order. React.memo = skip redrawing when the props did not
 * change. Props: recent candles, bid / ask, the entry, stop limit, SL and TP prices with on/off
 * flags, the number of decimals, and the buy and sell colors.
 */
export const PendingOrderPreviewChart = React.memo(({
  styles,
  candles,
  bid,
  ask,
  entryPrice,
  entryLabel,
  stopLimitPriceEnabled,
  stopLimitPrice,
  stopLossEnabled,
  stopLossPrice,
  takeProfitEnabled,
  takeProfitPrice,
  displayDecimals,
  buyColor,
  sellColor,
}: any) => {
  // Theme colors (used for the take profit line).
  const T = useTheme();

  // useState = a value the component remembers; changing it redraws. Here: the measured width.
  // Nothing is drawn until the width is known.
  const [layoutWidth, setLayoutWidth] = useState(0);

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // The smallest price step for the symbol's decimals (for example 0.00001 for five decimals).
  const pointSize = useMemo(() => Math.pow(10, -Math.max(displayDecimals, 0)), [displayDecimals]);

  // Keep only complete candles (open, high, low and close are real numbers), and only the last 28.
  const previewCandles = useMemo(
    () =>
      Array.isArray(candles)
        ? candles
            .filter(
              (candle: any) =>
                candle &&
                Number.isFinite(candle.open) &&
                Number.isFinite(candle.high) &&
                Number.isFinite(candle.low) &&
                Number.isFinite(candle.close),
            )
            .slice(-28)
        : [],
    [candles],
  );

  // Lowest and highest price the picture must show: all candle highs and lows plus every level
  // that is switched on.
  const range = useMemo(() => {
    const values: number[] = [];
    previewCandles.forEach((candle: any) => {
      values.push(candle.high, candle.low);
    });

    if (Number.isFinite(bid) && bid > 0) values.push(bid);
    if (Number.isFinite(ask) && ask > 0) values.push(ask);
    if (Number.isFinite(entryPrice) && entryPrice > 0) values.push(entryPrice);
    if (stopLimitPriceEnabled && Number.isFinite(stopLimitPrice) && stopLimitPrice > 0) values.push(stopLimitPrice);
    if (stopLossEnabled && Number.isFinite(stopLossPrice) && stopLossPrice > 0) values.push(stopLossPrice);
    if (takeProfitEnabled && Number.isFinite(takeProfitPrice) && takeProfitPrice > 0) values.push(takeProfitPrice);

    // No prices at all yet: use a tiny made-up range so the drawing still works.
    if (values.length === 0) {
      return { min: 0, max: pointSize * 16 };
    }

    // Make the range at least twelve points tall, then add some empty space above and below.
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const rawSpan = Math.max(rawMax - rawMin, pointSize * 12);
    const padding = Math.max(rawSpan * 0.18, pointSize * 10);

    return {
      min: rawMin - padding,
      max: rawMax + padding,
    };
  }, [
    ask,
    bid,
    entryPrice,
    pointSize,
    previewCandles,
    stopLimitPrice,
    stopLimitPriceEnabled,
    stopLossEnabled,
    stopLossPrice,
    takeProfitEnabled,
    takeProfitPrice,
  ]);

  // Drawing area size: the width minus the price label column, the height minus top and bottom
  // padding.
  const plotWidth = Math.max(100, layoutWidth - CHART_TRADE_MINI_PREVIEW_AXIS_WIDTH - CHART_TRADE_MINI_PREVIEW_LEFT_PAD - 6);
  const plotHeight = CHART_TRADE_MINI_PREVIEW_HEIGHT - CHART_TRADE_MINI_PREVIEW_TOP_PAD - CHART_TRADE_MINI_PREVIEW_BOTTOM_PAD;
  const valueSpan = Math.max(range.max - range.min, pointSize * 12);

  // Left edge of the price tags, near the right side of the picture.
  const tagX = Math.max(
    CHART_TRADE_MINI_PREVIEW_LEFT_PAD + 8,
    layoutWidth - CHART_TRADE_MINI_PREVIEW_TAG_WIDTH - 2,
  );

  // useCallback = keeps the same function between redraws. Turns a price into a height on the
  // picture: higher prices are drawn nearer the top. A broken price is put in the middle.
  const yForPrice = useCallback(
    (price: number) => {
      if (!Number.isFinite(price)) {
        return CHART_TRADE_MINI_PREVIEW_TOP_PAD + plotHeight / 2;
      }

      return CHART_TRADE_MINI_PREVIEW_TOP_PAD + ((range.max - price) / valueSpan) * plotHeight;
    },
    [plotHeight, range.max, valueSpan],
  );

  // Eight evenly spaced prices from the top to the bottom of the range, for the guide lines.
  const guideLines = useMemo(
    () => Array.from({ length: 8 }, (_, index) => range.max - (valueSpan * index) / 7),
    [range.max, valueSpan],
  );

  // The spread is the gap between ask and bid. Use the real one when it makes sense, otherwise a
  // small default of ten points.
  const effectiveSpread = useMemo(() => {
    if (Number.isFinite(ask) && Number.isFinite(bid) && ask > bid) {
      return ask - bid;
    }

    return Math.max(pointSize * 10, pointSize * 2);
  }, [ask, bid, pointSize]);

  // The list of level lines to draw, each with its color, tag color and label.
  const priceLines = useMemo(() => {
    const lines: Array<{
      key: string;
      price: number;
      stroke: string;
      tagFill: string;
      textColor: string;
      dashed?: boolean;
      lineWidth?: number;
      showMarker?: boolean;
      helperLabel?: string;
    }> = [];

    // Entry price: grey dashed line with a round marker. Its label is the given one, or "Price".
    if (Number.isFinite(entryPrice) && entryPrice > 0) {
      lines.push({
        key: 'entry',
        price: entryPrice,
        stroke: '#8A8F98',
        tagFill: '#2B2F36',
        textColor: '#FFFFFF',
        dashed: true,
        lineWidth: 1,
        showMarker: true,
        helperLabel: typeof entryLabel === 'string' && entryLabel.trim() ? entryLabel.trim() : 'Price',
      });
    }

    // Stop limit price (only for stop limit orders): blue dashed line.
    if (stopLimitPriceEnabled && Number.isFinite(stopLimitPrice) && stopLimitPrice > 0) {
      lines.push({
        key: 'stop-limit',
        price: stopLimitPrice,
        stroke: '#2563EB',
        tagFill: '#2563EB',
        textColor: '#FFFFFF',
        dashed: true,
        lineWidth: 1,
        helperLabel: 'Stop Limit',
      });
    }

    // Stop loss: orange dashed line labeled "SL".
    if (stopLossEnabled && Number.isFinite(stopLossPrice) && stopLossPrice > 0) {
      lines.push({
        key: 'sl',
        price: stopLossPrice,
        stroke: '#F97316',
        tagFill: '#F97316',
        textColor: '#FFFFFF',
        dashed: true,
        lineWidth: 1,
        helperLabel: 'SL',
      });
    }

    // Take profit: dashed line in the theme's profit color, labeled "TP".
    if (takeProfitEnabled && Number.isFinite(takeProfitPrice) && takeProfitPrice > 0) {
      lines.push({
        key: 'tp',
        price: takeProfitPrice,
        stroke: T.trading.profit,
        tagFill: T.trading.profit,
        textColor: '#FFFFFF',
        dashed: true,
        lineWidth: 1,
        helperLabel: 'TP',
      });
    }

    // Live ask (buy price): solid line in the sell color.
    if (Number.isFinite(ask) && ask > 0) {
      lines.push({
        key: 'ask',
        price: ask,
        stroke: sellColor,
        tagFill: sellColor,
        textColor: '#FFFFFF',
        lineWidth: 1.5,
      });
    }

    // Live bid (sell price): solid line in the buy color.
    if (Number.isFinite(bid) && bid > 0) {
      lines.push({
        key: 'bid',
        price: bid,
        stroke: buyColor,
        tagFill: buyColor,
        textColor: '#FFFFFF',
        lineWidth: 1.5,
      });
    }

    return lines;
  }, [
    T.trading.profit,
    ask,
    bid,
    buyColor,
    entryLabel,
    entryPrice,
    sellColor,
    stopLimitPrice,
    stopLimitPriceEnabled,
    stopLossEnabled,
    stopLossPrice,
    takeProfitEnabled,
    takeProfitPrice,
  ]);

  // Works out where each price tag goes so that no two tags overlap.
  const tagTops = useMemo(() => {
    // Nothing to place yet.
    if (layoutWidth <= 0 || priceLines.length === 0) {
      return new Map<string, number>();
    }

    // Tags must stay inside the drawing area, with at least a small gap between them.
    const topLimit = CHART_TRADE_MINI_PREVIEW_TOP_PAD;
    const bottomLimit = CHART_TRADE_MINI_PREVIEW_TOP_PAD + plotHeight - CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT;
    const minGap = CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT + 3;

    // Start each tag centered on its line, then sort the tags from top to bottom.
    const positions = priceLines
      .map((line) => ({
        key: line.key,
        top: clampValue(
          yForPrice(line.price) - CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT / 2,
          topLimit,
          bottomLimit,
        ),
      }))
      .sort((left, right) => left.top - right.top);

    // Walk down the list and push each tag below the one above it if they touch.
    for (let index = 1; index < positions.length; index += 1) {
      positions[index].top = Math.max(positions[index].top, positions[index - 1].top + minGap);
    }

    // If the last tag fell off the bottom, put it at the bottom and push the others up.
    if (positions.length > 0 && positions[positions.length - 1].top > bottomLimit) {
      positions[positions.length - 1].top = bottomLimit;
      for (let index = positions.length - 2; index >= 0; index -= 1) {
        positions[index].top = Math.min(positions[index].top, positions[index + 1].top - minGap);
      }
    }

    // Final place of each tag by its line key, kept inside the limits.
    return new Map(
      positions.map((position) => [
        position.key,
        clampValue(position.top, topLimit, bottomLimit),
      ]),
    );
  }, [layoutWidth, plotHeight, priceLines, yForPrice]);

  // Points for the two short price traces on the left, built from the last ten candles.
  const previewTracePoints = useMemo(() => {
    const history = previewCandles.slice(-10);

    // No width or no candles: no traces.
    if (layoutWidth <= 0 || history.length === 0) {
      return { ask: '', bid: '' };
    }

    // The traces use a small part of the width at the left.
    const traceWidth = Math.max(56, plotWidth * 0.17);
    const denom = Math.max(1, history.length - 1);

    // Ask trace: each candle's close plus half the spread; the last point is the live ask.
    const askPoints = history
      .map((candle: any, index: number) => {
        const x = CHART_TRADE_MINI_PREVIEW_LEFT_PAD + (traceWidth * index) / denom;
        const derivedAsk =
          index === history.length - 1 && Number.isFinite(ask) && ask > 0
            ? ask
            : candle.close + effectiveSpread / 2;

        return `${x},${yForPrice(derivedAsk)}`;
      })
      .join(' ');

    // Bid trace: each candle's close minus half the spread; the last point is the live bid.
    const bidPoints = history
      .map((candle: any, index: number) => {
        const x = CHART_TRADE_MINI_PREVIEW_LEFT_PAD + (traceWidth * index) / denom;
        const derivedBid =
          index === history.length - 1 && Number.isFinite(bid) && bid > 0
            ? bid
            : candle.close - effectiveSpread / 2;

        return `${x},${yForPrice(derivedBid)}`;
      })
      .join(' ');

    return { ask: askPoints, bid: bidPoints };
  }, [ask, bid, effectiveSpread, layoutWidth, plotWidth, previewCandles, yForPrice]);

  // The entry marker sits near the middle of the drawing area.
  const markerX = CHART_TRADE_MINI_PREVIEW_LEFT_PAD + plotWidth * 0.48;

  return (
    // Outer box. It measures its width, and stores it only when it changed.
    <View
      style={styles.chartTradeMiniPreview}
      onLayout={(event) => {
        const nextWidth = Math.max(0, Math.floor(event.nativeEvent.layout.width));
        if (nextWidth !== layoutWidth) {
          setLayoutWidth(nextWidth);
        }
      }}
    >
      {/* The SVG picture, drawn once the width is known. */}
      {layoutWidth > 0 ? (
        <Svg width={layoutWidth} height={CHART_TRADE_MINI_PREVIEW_HEIGHT}>
          {/* Grey dashed guide lines with their price on the right. */}
          {guideLines.map((price, index) => {
            const y = yForPrice(price);

            return (
              <G key={`guide-${index}`}>
                <Line
                  x1={CHART_TRADE_MINI_PREVIEW_LEFT_PAD}
                  y1={y}
                  x2={layoutWidth - 2}
                  y2={y}
                  stroke="#E2E7EE"
                  strokeWidth={1}
                  strokeDasharray="5 5"
                />
                <SvgText
                  x={layoutWidth - 6}
                  y={Math.min(CHART_TRADE_MINI_PREVIEW_HEIGHT - 6, Math.max(12, y + 5))}
                  fill="#5E6673"
                  fontSize="11"
                  textAnchor="end"
                >
                  {formatBackendPrice(price)}
                </SvgText>
              </G>
            );
          })}

          {/* The ask trace line (sell color) and the bid trace line (buy color). */}
          {previewTracePoints.ask ? (
            <Polyline
              points={previewTracePoints.ask}
              fill="none"
              stroke={sellColor}
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}
          {previewTracePoints.bid ? (
            <Polyline
              points={previewTracePoints.bid}
              fill="none"
              stroke={buyColor}
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}

          {/* One level line with its label, optional marker and price tag. */}
          {priceLines.map((line) => {
            const y = yForPrice(line.price);

            // Use the place found above, or simply center the tag on the line.
            const tagTop = tagTops.get(line.key) ?? clampValue(
              y - CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT / 2,
              CHART_TRADE_MINI_PREVIEW_TOP_PAD,
              CHART_TRADE_MINI_PREVIEW_TOP_PAD + plotHeight - CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT,
            );

            return (
              <G key={line.key}>
                {/* The level line, from the left edge to the price tag. Dashed for order levels,
                    solid for bid / ask. */}
                <Line
                  x1={CHART_TRADE_MINI_PREVIEW_LEFT_PAD}
                  y1={y}
                  x2={tagX + 4}
                  y2={y}
                  stroke={line.stroke}
                  strokeWidth={line.lineWidth ?? 1}
                  strokeDasharray={line.dashed ? '4 4' : undefined}
                />

                {/* Small label just above the line, for example "SL" or "TP". */}
                {line.helperLabel ? (
                  <SvgText
                    x={CHART_TRADE_MINI_PREVIEW_LEFT_PAD + 4}
                    y={Math.max(14, y - 8)}
                    fill="#4B5563"
                    fontSize="11"
                    fontWeight="600"
                  >
                    {line.helperLabel}
                  </SvgText>
                ) : null}

                {/* Round marker on the entry line. */}
                {line.showMarker ? (
                  <Circle
                    cx={markerX}
                    cy={y}
                    r={6}
                    fill="#4B5563"
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  />
                ) : null}

                {/* Colored price tag with the price written in the middle. */}
                <Rect
                  x={tagX}
                  y={tagTop}
                  width={CHART_TRADE_MINI_PREVIEW_TAG_WIDTH}
                  height={CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT}
                  rx={4}
                  fill={line.tagFill}
                />
                <SvgText
                  x={tagX + CHART_TRADE_MINI_PREVIEW_TAG_WIDTH / 2}
                  y={tagTop + 14.5}
                  fill={line.textColor}
                  fontSize="11"
                  fontWeight="700"
                  textAnchor="middle"
                >
                  {formatBackendPrice(line.price)}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      ) : null}
    </View>
  );
});

