// =============================================================================
// FILE: src/features/trade/OrderTypePreviewCard.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays a compact interactive SVG "Live Market Graph" card on the Order
// Ticket showing recent Bid, Ask, and Mid price lines plus current ASK/BID
// price badges on the right axis. When a pending order type (Limit, Stop, or
// Stop Limit) is selected, it also draws a dashed Trigger price line that the
// user can drag up and down with their finger to pick the pending entry price.
//
// HOW IT WORKS:
// - Uses `buildOrderTicketPreviewSeries` to turn recent candles + live Bid/Ask
//   into a smooth line series, then scales all visible prices into SVG X/Y
//   coordinates.
// - Attaches a React Native `PanResponder` overlay (`dragLayer`) only for
//   pending orders so vertical finger drags convert touch Y coordinates back
//   into tick-rounded prices via `onPendingEntryPriceChange`.
//
// WORDS USED:
// - Trigger price: The target market price at which a pending order activates.
// - Mid price: The midpoint halfway between Bid and Ask `(bid + ask) / 2`.
// - PanResponder: React Native touch-gesture recognizer used here to drag the
//   horizontal trigger price line smoothly up and down.
// =============================================================================

import { formatBackendPrice } from '../../utils/backendPrice';
import { useCallback, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, PanResponder, Platform, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import type { CandleParams } from '../../domain/candles/hooks/useLiveCandles';
import type { ThemeColors } from '../../ui/theme/useTheme';
import {
  getChartOrderSide,
  isPendingChartOrderType,
  type ChartOrderType,
} from '../chart/chartTradeOrderUtils';
import {
  buildOrderTicketPreviewSeries,
  resolveOrderTicketPriceDecimals,
  roundOrderTicketPrice,
} from './orderTicketPreviewUtils';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Fixed layout geometry for the mini SVG canvas, right price axis, and draggable trigger pill.
const CHART_HEIGHT = 166;
const RIGHT_AXIS_WIDTH = 88;
const HORIZONTAL_PADDING = 6;
const VERTICAL_PADDING = 14;
const TRIGGER_PILL_WIDTH = 96;
const TRIGGER_PILL_HEIGHT = 28;
const TRIGGER_HANDLE_MIN_HEIGHT = 44;
const TRIGGER_DRAG_INTENT_THRESHOLD_PX = 6;

// Props supplied by the Order Ticket to render the live price preview and handle trigger drags.
type OrderTypePreviewCardProps = {
  symbol: string;
  candles: CandleParams[];
  bid: number;
  ask: number;
  tickSize?: number;
  orderType: ChartOrderType;
  pendingEntryPrice: number;
  onPendingEntryPriceChange?: (next: number) => void;
  T: ThemeColors;
  isDark: boolean;
};

// Interactive mini SVG chart displaying live Bid/Ask/Mid lines and a draggable pending trigger line.
export function OrderTypePreviewCard({
  symbol,
  candles,
  bid,
  ask,
  tickSize,
  orderType,
  pendingEntryPrice,
  onPendingEntryPriceChange,
  T,
  isDark,
}: OrderTypePreviewCardProps) {
  const [layoutWidth, setLayoutWidth] = useState(0);

  // Convert recent candles + live Bid/Ask into a fixed-length series for the preview lines.
  const previewPoints = useMemo(
    () => buildOrderTicketPreviewSeries({ candles, bid, ask }),
    [ask, bid, candles],
  );

  // Determine how many decimal places to display for spread and tick-snapped trigger prices.
  const decimals = useMemo(
    () => resolveOrderTicketPriceDecimals(tickSize, bid, ask),
    [ask, bid, tickSize],
  );

  // Resolve order direction and the active pending trigger price (falling back to live Ask/Bid).
  const isPendingOrder = isPendingChartOrderType(orderType);
  const orderSide = getChartOrderSide(orderType);
  const triggerColor = orderSide === 'buy' ? T.trading.buy.primary : T.trading.sell.primary;
  const fallbackTriggerPrice = orderSide === 'buy'
    ? (Number.isFinite(ask) && ask > 0 ? ask : bid)
    : (Number.isFinite(bid) && bid > 0 ? bid : ask);

  const resolvedTriggerPrice = Number.isFinite(pendingEntryPrice) && pendingEntryPrice > 0
    ? pendingEntryPrice
    : roundOrderTicketPrice(fallbackTriggerPrice, tickSize, decimals);

  // Gather every positive price shown on the chart so vertical scaling always frames them cleanly.
  const visibleLevels = useMemo(() => {
    const values = [
      bid,
      ask,
      ...previewPoints.flatMap((point) => [point.bid, point.ask]),
    ];

    if (isPendingOrder) {
      values.push(resolvedTriggerPrice);
    }

    return values.filter((value) => Number.isFinite(value) && value > 0);
  }, [ask, bid, isPendingOrder, previewPoints, resolvedTriggerPrice]);

  // Add breathing room above and below the visible price range so lines never hug the canvas border.
  const range = useMemo(() => {
    const minPrice = visibleLevels.length > 0 ? Math.min(...visibleLevels) : Math.min(bid, ask, 0);
    const maxPrice = visibleLevels.length > 0 ? Math.max(...visibleLevels) : Math.max(bid, ask, 0);
    const baseTick = typeof tickSize === 'number' && Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.0001;
    const dynamicPadding = Math.max((maxPrice - minPrice) * 0.18, Math.abs(ask - bid) * 8, baseTick * 18, 0.0001);

    return {
      min: Math.max(0, minPrice - dynamicPadding),
      max: maxPrice + dynamicPadding,
    };
  }, [ask, bid, tickSize, visibleLevels]);

  // Memoize theme styles and precompute drawable canvas coordinates.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const drawableWidth = Math.max(layoutWidth - RIGHT_AXIS_WIDTH - HORIZONTAL_PADDING * 2, 0);
  const chartRightX = HORIZONTAL_PADDING + drawableWidth;
  const chartBottomY = CHART_HEIGHT - VERTICAL_PADDING;
  const chartTopY = VERTICAL_PADDING;
  const rangeSpan = Math.max(range.max - range.min, 0.0001);

  // Maps a price value into a vertical SVG pixel position (higher prices sit near chartTopY).
  const yPos = (value: number) => {
    const progress = (value - range.min) / rangeSpan;
    return chartBottomY - progress * (chartBottomY - chartTopY);
  };

  // Maps a sample index into a horizontal SVG pixel position across the plot area.
  const xPos = (index: number, total: number) => {
    if (total <= 1) {
      return HORIZONTAL_PADDING;
    }

    return HORIZONTAL_PADDING + (index / (total - 1)) * drawableWidth;
  };

  // Builds an SVG polyline path ("M x y L x y ...") from an array of prices.
  const buildPath = (values: number[]) =>
    values.map((value, index) => `${index === 0 ? 'M' : 'L'} ${xPos(index, values.length)} ${yPos(value)}`).join(' ');

  // Closes a line path down to the bottom edge to create the gradient-filled area beneath Mid.
  const buildAreaPath = (linePath: string, total: number) => {
    if (!linePath) {
      return '';
    }

    return `${linePath} L ${xPos(total - 1, total)} ${chartBottomY} L ${xPos(0, total)} ${chartBottomY} Z`;
  };

  // Compute SVG paths and trigger pill placement for the current render.
  const midpointSeries = previewPoints.map((point) => (point.bid + point.ask) / 2);
  const bidPath = layoutWidth > 0 ? buildPath(previewPoints.map((point) => point.bid)) : '';
  const askPath = layoutWidth > 0 ? buildPath(previewPoints.map((point) => point.ask)) : '';
  const midPath = layoutWidth > 0 ? buildPath(midpointSeries) : '';
  const areaPath = layoutWidth > 0 ? buildAreaPath(midPath, midpointSeries.length) : '';
  const triggerY = yPos(resolvedTriggerPrice);
  const triggerPillY = Math.min(
    chartBottomY - TRIGGER_PILL_HEIGHT - 4,
    Math.max(chartTopY + 4, triggerY - TRIGGER_PILL_HEIGHT - 6),
  );
  const triggerHandleTop = Math.max(
    0,
    Math.min(CHART_HEIGHT - TRIGGER_HANDLE_MIN_HEIGHT, Math.min(triggerPillY - 4, triggerY - 18)),
  );
  const triggerHandleBottom = Math.min(
    CHART_HEIGHT,
    Math.max(
      triggerHandleTop + TRIGGER_HANDLE_MIN_HEIGHT,
      Math.max(triggerPillY + TRIGGER_PILL_HEIGHT + 4, triggerY + 18),
    ),
  );
  const triggerHandleHeight = triggerHandleBottom - triggerHandleTop;
  const triggerYRef = useRef(triggerY);
  triggerYRef.current = triggerY;
  const dragStartYRef = useRef(triggerY);

  const spreadText =
    Number.isFinite(ask) && Number.isFinite(bid) && ask > bid
      ? `Spread ${(ask - bid).toFixed(decimals)}`
      : 'Spread --';

  const footerText = isPendingOrder
    ? 'Drag the dotted trigger line up or down to set the pending price on the live graph.'
    : 'Live bid and ask data update this same graph on every order-type tab.';

  // Captures the measured card width so the SVG scales to fill the container.
  const handleLayout = (event: LayoutChangeEvent) => {
    setLayoutWidth(event.nativeEvent.layout.width);
  };

  // Converts a vertical touch coordinate inside the chart back into a tick-rounded pending price.
  const applyPendingEntryFromTouchY = useCallback(
    (touchY: number) => {
      if (!isPendingOrder || !onPendingEntryPriceChange || layoutWidth <= 0) {
        return;
      }

      const clampedY = Math.min(chartBottomY, Math.max(chartTopY, touchY));
      const progress = (chartBottomY - clampedY) / Math.max(chartBottomY - chartTopY, 1);
      const rawPrice = range.min + progress * rangeSpan;
      const roundedPrice = roundOrderTicketPrice(rawPrice, tickSize, decimals);

      if (roundedPrice > 0) {
        onPendingEntryPriceChange(roundedPrice);
      }
    },
    [
      chartBottomY,
      chartTopY,
      decimals,
      isPendingOrder,
      layoutWidth,
      onPendingEntryPriceChange,
      range.min,
      rangeSpan,
      tickSize,
    ],
  );

  // Claims drags ONLY on the draggable trigger handle after explicit gesture intent
  // (never stealing touch-start from parent ScrollView scrolling outside the handle).
  const pendingLinePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_event, gestureState) =>
          isPendingOrder &&
          layoutWidth > 0 &&
          (Math.abs(gestureState.dy) >= TRIGGER_DRAG_INTENT_THRESHOLD_PX ||
            Math.abs(gestureState.dx) >= TRIGGER_DRAG_INTENT_THRESHOLD_PX),
        onPanResponderGrant: () => {
          dragStartYRef.current = triggerYRef.current;
        },
        onPanResponderMove: (_event, gestureState) =>
          applyPendingEntryFromTouchY(dragStartYRef.current + gestureState.dy),
        onPanResponderRelease: (_event, gestureState) =>
          applyPendingEntryFromTouchY(dragStartYRef.current + gestureState.dy),
        onPanResponderTerminationRequest: () => false,
      }),
    [applyPendingEntryFromTouchY, isPendingOrder, layoutWidth],
  );

  // Render the preview card:
  // 1. Header with symbol, spread readout, and LIVE / DRAG PRICE badge
  // 2. Color legend row (Bid, Ask, Mid, plus Trigger when placing a pending order)
  // 3. SVG chart (dashed grid, gradient Mid fill, Bid/Ask lines, draggable trigger line, ASK/BID tags)
  // 4. Invisible drag overlay (pending orders only) and helper footer text
  return (
    <View style={styles.card} onLayout={handleLayout}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>LIVE MARKET GRAPH</Text>
          <Text style={styles.title}>{symbol.replace(/\//g, '')} - {spreadText}</Text>
        </View>
        <View style={styles.typePill}>
          <Text style={styles.typePillText}>{isPendingOrder ? 'DRAG PRICE' : 'LIVE'}</Text>
        </View>
      </View>

      <View style={styles.legendRow}>
        <Legend swatch={T.trading.sell.primary} label='Bid' styles={styles} />
        <Legend swatch={T.trading.buy.primary} label='Ask' styles={styles} />
        <Legend swatch={T.accent} label='Mid' styles={styles} />
        {isPendingOrder ? <Legend swatch={triggerColor} label='Trigger' styles={styles} /> : null}
      </View>

      <View style={styles.canvasWrap}>
        {layoutWidth > 0 ? (
          <Svg width={layoutWidth} height={CHART_HEIGHT}>
            {/* Skip the SVG gradient on Android so frequent tick paints
                never recreate a native gradient shader; use a solid tint. */}
            {Platform.OS !== 'android' ? (
              <Defs>
                <LinearGradient id='ticketPreviewFill' x1='0' y1='0' x2='0' y2='1'>
                  <Stop offset='0%' stopColor={T.accent} stopOpacity='0.28' />
                  <Stop offset='100%' stopColor={T.accent} stopOpacity='0.02' />
                </LinearGradient>
              </Defs>
            ) : null}

            {[0.2, 0.5, 0.8].map((ratio) => {
              const y = chartTopY + (chartBottomY - chartTopY) * ratio;

              return (
                <Line
                  key={ratio}
                  x1={HORIZONTAL_PADDING}
                  y1={y}
                  x2={chartRightX}
                  y2={y}
                  stroke={T.border}
                  strokeDasharray='4 4'
                  strokeWidth='1'
                />
              );
            })}

            {areaPath ? (
              Platform.OS === 'android' ? (
                <Path d={areaPath} fill={T.accent} fillOpacity={0.28} />
              ) : (
                <Path d={areaPath} fill='url(#ticketPreviewFill)' />
              )
            ) : null}
            {midPath ? <Path d={midPath} stroke={T.accent} strokeWidth='1.2' fill='none' opacity={0.9} /> : null}
            {bidPath ? <Path d={bidPath} stroke={T.trading.sell.primary} strokeWidth='1.4' fill='none' /> : null}
            {askPath ? <Path d={askPath} stroke={T.trading.buy.primary} strokeWidth='1.4' fill='none' /> : null}

            {isPendingOrder ? (
              <>
                <Line
                  x1={HORIZONTAL_PADDING}
                  y1={triggerY}
                  x2={chartRightX}
                  y2={triggerY}
                  stroke={triggerColor}
                  strokeWidth='1.5'
                  strokeDasharray='7 5'
                  strokeLinecap='round'
                />
                <Rect
                  x={HORIZONTAL_PADDING + 8}
                  y={triggerPillY}
                  width={TRIGGER_PILL_WIDTH}
                  height={TRIGGER_PILL_HEIGHT}
                  rx={8}
                  fill={isDark ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.94)'}
                  stroke={triggerColor}
                  strokeWidth='1'
                />
                <SvgText
                  x={HORIZONTAL_PADDING + 8 + TRIGGER_PILL_WIDTH / 2}
                  y={triggerPillY + 10}
                  fill={triggerColor}
                  fontSize='8'
                  fontWeight='700'
                  letterSpacing='0.6'
                  textAnchor='middle'
                >
                  TRIGGER
                </SvgText>
                <SvgText
                  x={HORIZONTAL_PADDING + 8 + TRIGGER_PILL_WIDTH / 2}
                  y={triggerPillY + 21}
                  fill={T.text}
                  fontSize='9'
                  fontWeight='800'
                  textAnchor='middle'
                >
                  {formatBackendPrice(resolvedTriggerPrice)}
                </SvgText>
                <Circle cx={chartRightX - 8} cy={triggerY} r={5.5} fill={triggerColor} />
                <Circle
                  cx={chartRightX - 8}
                  cy={triggerY}
                  r={10}
                  fill='transparent'
                  stroke={triggerColor}
                  strokeOpacity={0.24}
                  strokeWidth='1'
                />
              </>
            ) : null}

            <G x={chartRightX + 8} y={yPos(ask) - 13}>
              <Rect width={RIGHT_AXIS_WIDTH - 16} height={26} rx={7} fill={T.trading.buy.primary} />
              <SvgText x={(RIGHT_AXIS_WIDTH - 16) / 2} y={11} fill='#FFFFFF' fontSize='8' fontWeight='700' letterSpacing='0.6' textAnchor='middle'>
                ASK
              </SvgText>
              <SvgText x={(RIGHT_AXIS_WIDTH - 16) / 2} y={21} fill='#FFFFFF' fontSize='9' fontWeight='800' textAnchor='middle'>
                {formatBackendPrice(ask)}
              </SvgText>
            </G>

            <G x={chartRightX + 8} y={yPos(bid) - 13}>
              <Rect width={RIGHT_AXIS_WIDTH - 16} height={26} rx={7} fill={T.trading.sell.primary} />
              <SvgText x={(RIGHT_AXIS_WIDTH - 16) / 2} y={11} fill='#FFFFFF' fontSize='8' fontWeight='700' letterSpacing='0.6' textAnchor='middle'>
                BID
              </SvgText>
              <SvgText x={(RIGHT_AXIS_WIDTH - 16) / 2} y={21} fill='#FFFFFF' fontSize='9' fontWeight='800' textAnchor='middle'>
                {formatBackendPrice(bid)}
              </SvgText>
            </G>
          </Svg>
        ) : null}

        {isPendingOrder ? (
          <View
            style={[
              styles.dragHandleBand,
              { top: triggerHandleTop, height: triggerHandleHeight },
            ]}
            {...pendingLinePanResponder.panHandlers}
          />
        ) : null}
      </View>

      <Text style={styles.footerText}>
        {footerText}
      </Text>
    </View>
  );
}

// Small colored dot + text label used in the chart legend row.
function Legend({
  swatch,
  label,
  styles,
}: {
  swatch: string;
  label: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendSwatch, { backgroundColor: swatch }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

// Builds theme-aware styles for the live preview card and legend.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    card: {
      marginTop: 12,
      marginBottom: 10,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: T.glass2,
      paddingHorizontal: 14,
      paddingTop: 14,
      paddingBottom: 12,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.22 : 0.08,
      shadowRadius: 18,
      elevation: 4,
    },

    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    headerCopy: {
      flex: 1,
    },

    eyebrow: {
      color: T.textSub,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 1,
    },

    title: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      marginTop: 4,
    },

    typePill: {
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(59,130,246,0.16)' : T.glass3,
      paddingHorizontal: 10,
      paddingVertical: 6,
      maxWidth: '52%',
    },

    typePillText: {
      color: T.accent,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    legendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginTop: 12,
      marginBottom: 8,
      flexWrap: 'wrap',
    },

    legendItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    legendSwatch: {
      width: 10,
      height: 10,
      borderRadius: 5,
    },

    legendText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    canvasWrap: {
      position: 'relative',
      height: CHART_HEIGHT,
      overflow: 'hidden',
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(15,23,42,0.3)' : 'rgba(255,255,255,0.55)',
    },

    dragHandleBand: {
      position: 'absolute',
      left: 0,
      right: 0,
    },

    footerText: {
      marginTop: 10,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
    },
  });
}
