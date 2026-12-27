// =============================================================================
// FILE: ChartScreen.web.tsx
//
// The Chart screen for the web (browser) version of the app. On phones the app uses
// ChartScreen.native.tsx instead; ChartScreen.ts picks the right one. Here the chart is drawn
// directly in the page with the Lightweight Charts library (no WebView is needed in a browser).
// What the user sees, from top to bottom:
// - Header: the title, the symbol (for example EURUSD) with its group and full name, and the live
//   price with the daily change.
// - Toolbar: symbol, timeframe, chart type, objects, templates, fullscreen and More menu.
// - Optional left toolbar with drawing tools (trend line, Fibonacci, text, measure...).
// - The chart itself, with O / H / L / C values, a candle countdown, price lines for positions,
//   pending orders and alerts, and trade markers.
// - Bottom bar: quick time ranges, a date picker, a clock and "auto".
// - Trading area: market sentiment bar, Sell / Buy buttons and the volume (lot) box.
// - Menus (timeframe, symbol, chart type, templates, More) and order receipt cards.
// Main pieces, in order:
// - Small helpers for the area chart view, colors and volume bars.
// - Small live components: LivePriceHeader, LiveTradeButtons, LiveTvLegend (they redraw on their
//   own so price changes do not redraw the whole screen), and CustomDatePicker.
// - Time and data format helpers (mapTf, resolveChartDate, mapWebChartData...).
// - ChartScreen: settings and data hooks, chart creation, series creation, data sync, overlay
//   drawing, and the page layout.
// Trading words: bid = sell price, ask = buy price, lot = trade size, position = open trade,
// pending order = order waiting for a price, SL / TP = stop loss / take profit.
// =============================================================================

// Imports, grouped roughly as: styles and fast-tap helpers; React and React Native views; toolbar
// icons and drawing tools; settings, theme and account state; live candle and quote hooks; order,
// position, deal and alert queries; the Lightweight Charts library (it draws the chart inside a
// normal web page element); chart helpers (Renko, colors, time ranges, overlays); and trade
// helpers.
import { makeStyles } from './ChartScreen.web.styles';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { markTradeIntent } from '../../utils/tradeIntent';

/**
 * Core Charting Interface for Web
 * 
 * This component represents the primary technical analysis interface for the browser.
 * It directly integrates TradingView's lightweight-charts library onto a native DOM element.
 * 
 * Key Architecture:
 * - Real-time Data: Subscribes directly to WebSocket feeds (candlesSocket/quotesSocket) bypassing React render cycles.
 * - Hardware Acceleration: Uses requestAnimationFrame (rAF) queues for injecting backend candle snapshots directly into the canvas.
 * - Micro-Components: Isolated components (like LivePriceHeader) to prevent full DOM tree re-renders on every price tick.
 * - Drawing Manager: Bridges native interaction onto the chart canvas.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useFocusEffect } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { ActivityIndicator, Alert, LayoutChangeEvent, ScrollView, Text, TextInput, View, Image, Platform } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ActionSheet } from '../../ui/components/ActionSheet';
import { runCriticalTradeAction, runImmediateAction } from '../../utils/actionLatency';
import { safeRouterNavigate, safeRouterPush } from '../../utils/navigation';
import { hideChartConfigDestination } from './chartConfigDestinationController';
import { showChartSettingsHost } from './chartSettingsHostController';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import {
  TvCrosshair, TvTrendLine, TvFib, TvText, TvMeasure, TvZoom, TvPencil, TvLock, TvHide, TvTrash, TvLayers,
  TvCandles, TvGrid4, TvUndo, TvRedo, TvSaveSquare, TvPrediction, TvStayInDrawingMode, TvRadialObjects
} from './components/ChartToolbarIcons';
import { ChartCandleCountdownBadge } from './components/ChartCandleCountdownBadge.web';
import { DrawingToolsManager } from './plugins/drawing-tools-manager';
import { Screen } from '../../ui/components/Screen';
import {
  resolveChartColorsForTheme,
  useUserPreferences,
  type ChartVisualType,
} from '../../state/userPreferences';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLogin, useResolvedTradingLogin } from '../../state/tradingLogin';
import { useUIState } from '../../state/uiState';
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBackendDailyChange } from '../../utils/backendDailyChange';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { GDark, GLight } from '../../ui/theme/glass';
import { useLiveCandles, useLiveTick } from '../../domain/candles/hooks/useLiveCandles';
import { liveCandleStream as liveCandlesEngine } from '../../domain/candles/stream/liveCandleStream';
import { useLiveAccountState } from '../../state/liveAccountState';
import { useOrdersByLoginQuery, usePlaceOrderExecutor } from '../../query/orders';
import { usePendingOrdersQuery } from '../../query/pendingOrders';
import { pendingOrdersToChartOrders } from '../trade/pendingOrderPresentation';
import { createMarketOrderIntentId } from '../../api/orders/marketOrderInFlight';
import { ChartTradeReceiptStack } from './components/ChartTradeReceiptStack';
import { useMarketTradeReceipts } from '../trade/useMarketTradeReceipts';
import { useLatestDailyCandle } from '../../domain/candles/query/candles';
import { useMarketSymbols } from '../../query/market';
import { buildAvailableChartSymbols, resolveBrokerChartSymbol } from './chartBrokerSymbols';
import { useAccountSummary } from '../../query/account';
import { useInstrumentMeta } from '../../query/instruments';
import { useActiveBrokerQuerySession } from '../../query/authenticatedQueryScope';
import { ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE } from '../../config/orrnnDemoPublicMarket';

// The chart library: create a chart, add series (candles, bars, line, area, volume), markers, and
// settings for colors, crosshair and line styles.
import {
  createChart,
  createSeriesMarkers,
  IChartApi,
  ISeriesApi,
  ColorType,
  CrosshairMode,
  AreaSeries,
  BarSeries,
  LineSeries,
  LineStyle,
  LineType,
  HistogramSeries,
} from 'lightweight-charts';
import { usePositionsState } from '../../state/positionsState';
import {
  captureActiveBrokerSessionProvenance,
} from '../../state/activeBrokerSession';
import { TradingSignalDetailsModal } from './TradingSignalDetailsModal';
import { hasLiveQuoteFeedData, useMarketData } from '../../query/websocket';
import { useExecutableQuote } from '../quotes/useExecutableQuote';
import {
  formatChartMarketClosedReason,
  resolveChartTradeMarketClosed,
  resolveChartTradeQuoteAvailability,
} from './components/ChartTradeButtonsFeature/tradeAvailability';
import { useMarketStatus } from '../../query/marketStatus';
import { resolveChartMarketSessionPolicy } from '../../market/chartMarketSessionPolicy';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveSessionQuoteActionAvailability,
} from '../../market/quoteIntegrity';
import { LiveClock } from '../../ui/components/LiveClock';
import { classifyTradingError, createFrontendTradingError } from '../../api/tradingErrors';
import { usePositionHistoryQuery } from '../../query/positions';
import { useChartDealsQuery } from '../../query/deals';
import { useAlertsQuery } from '../../query/alerts';
import { requestOrrnnDemoTradeAuth } from '../trade/tradeAuthPrompt';

// Custom candle drawing, Renko bricks, live chart sync helpers, overlays, price decimals, area
// chart color, time range presets, sentiment, candle clean-up and trade volume helpers.
import {
  buildRTX5CustomCandlestickSeriesOptions,
  createRTX5CustomCandlestickPaneView,
  mapCandlesToRTX5CustomCandlestickData,
} from '../../domain/candles/rendering/customCandlestickSeries';
import {
  buildRTX5CustomVolumeSeriesOptions,
  createRTX5CustomVolumePaneView,
} from '../../domain/candles/rendering/customVolumeSeries';
import {
  CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME,
  CHART_VOLUME_SCALE_MARGINS,
  getDisplayVolume,
  resolveVolumeBarColors,
  shouldShowChartVolume,
} from '../../domain/candles/rendering/chartVolume';
import {
  buildRenkoBricks,
  resolveRenkoMinimumPriceIncrement,
} from '../../domain/candles/renko';
import { resolveStableRenkoBrickSize } from './renkoBrickSizeCache';
import {
  buildChartSeriesSnapshot,
  EMPTY_CHART_SERIES_SNAPSHOT,
  getChartSeriesUpdateMode,
} from './liveChartSync';
import { buildChartOverlayPayload } from './chartOverlays';
import {
  isOverlappingTradeHistoryArrow,
  isOverlappingTradeHistorySegment,
  type RenderedTradeHistoryArrowPoint,
  type RenderedTradeHistorySegmentBounds,
} from './chartOverlays/tradeHistory';
import { resolveChartDisplayDecimals } from './chartPricePrecision';
import {
  resolveAreaChartColor,
  resolveAreaChartDirectionForRange,
} from './areaChartDirection';
import {
  filterCandlesForChartTimeRange,
  getChartTimeRangeLabel,
  resolveChartVisibleRange,
  type ChartTimeRange,
} from './timeRangePresets';
import { useShallow } from 'zustand/shallow';
import { calculateMarketSentiment } from '../../domain/marketSentiment';
import { CANDLE_HISTORY_TIMEFRAMES, normalizeSymbol, normalizeTimeframeStrict } from '../../domain/candles/core/candles';
import { sanitizeCandlesForChart } from '../../domain/candles/normalization/chartAdapter';
import {
  formatTradeVolume,
  incrementTradeVolume,
  normalizeTradeVolume,
  sanitizeTradeVolumeDraft,
} from '../../utils/tradeVolume';
import type { TradeSide } from '../../domain/tradeSide';
import { buildChartMarketOrderPayload, getChartTradeAction } from './chartTradeActions';
import { resolveChartTradeButtonQuote } from './components/ChartTradeButtonsFeature/quoteFallback';

// Symbol flags, logos, groups and names, and shared chart numbers (bar spacing, opacity...).
import {
  SYMBOL_FLAGS,
  SYMBOL_LOGOS,
  resolveChartSymbolCategory,
  resolveChartSymbolFullName,
  resolveChartSymbolKey,
} from './chartSymbolMetadata';
import {
  CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
  CHART_AREA_LINE_WIDTH,
  CHART_BEARISH_CANDLE_RENDER_OPACITY,
  CHART_CANDLE_RENDER_OPACITY,
  CHART_SYMBOL_PICKER_PREFETCH_DELAY_MS,
  CHART_SYMBOL_PICKER_PREFETCH_LIMIT,
  CHART_DEFAULT_TIME_SCALE_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
  CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
  CHART_TIME_SCALE_FIX_LEFT_EDGE,
  CHART_TIME_SCALE_FIX_RIGHT_EDGE,
} from './ChartScreen.constants';
import { useAreaChartHistoryExpansion } from './useAreaChartHistoryExpansion';

// Timeframes the user can pick (M = minutes, H = hours, D1 = day, W1 = week, MN = month).
const timeframes = [...CANDLE_HISTORY_TIMEFRAMES];

// Colors of the O / H / L / C values (open, high, low, close of the last candle) at the top left:
// open and close use a neutral color (white in dark mode, near-black in light mode), high is green
// and low is red.
const CHART_OHLC_NEUTRAL_DARK_COLOR = '#FFFFFF';
const CHART_OHLC_NEUTRAL_LIGHT_COLOR = '#0F172A';
const CHART_OHLC_HIGH_COLOR = GDark.trading.profit;
const CHART_OHLC_LOW_COLOR = '#F23645';

// Area chart only: shows the newest bars. It scrolls so that about the target number of bars fit
// on screen, ending at the last bar.
const applyWebAreaRecentViewport = (
  chart: IChartApi,
  dataLength: number,
  visibleBarTarget: number,
): void => {
  // No data yet: nothing to scroll.
  if (!(dataLength > 0)) return;

  // How many bars to show (at least 1, at most all of them) and where the right edge is.
  // Lightweight Charts counts bars by index; half a bar of space keeps the last bar fully visible.
  const visibleBars = Math.min(dataLength, Math.max(1, Math.round(visibleBarTarget)));
  const rightEdge = Math.max(0.5, dataLength - 0.5);

  // Allow bars to get thin enough to fit, then set the visible range.
  chart.timeScale().applyOptions({
    minBarSpacing: CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
  });

  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(-0.5, rightEdge - visibleBars),
    to: rightEdge,
  });
};

// Area chart only: decides whether to widen the view after older history was loaded. Answer yes
// only when the user has not moved the chart themselves: the view still ends at the newest bar and
// still shows the default number of bars. Then the view can grow to show more bars without
// fighting the user.
const shouldExpandUntouchedWebAreaViewport = (input: Readonly<{
  previousLength: number;
  nextLength: number;
  previousFirstTime: number | null;
  nextFirstTime: number | null;
  previousRange: { from: number; to: number } | null;
  visibleBarTarget: number;
}>): boolean => {
  // No earlier view, no new bars, or the new bars are not older than the old first bar (so this
  // was not a history load): do not widen.
  if (
    !input.previousRange
    || input.previousLength <= 0
    || input.nextLength <= input.previousLength
    || input.previousFirstTime === null
    || input.nextFirstTime === null
    || input.nextFirstTime >= input.previousFirstTime
  ) {
    return false;
  }

  // The user scrolled back from the newest bar: leave their view alone.
  const priorRightEdge = Math.max(0.5, input.previousLength - 0.5);
  if (input.previousRange.to < priorRightEdge - 1.25) {
    return false;
  }

  // Widen only if the default would now show more bars, and the current view still has the default
  // width (with a small tolerance), meaning the user did not zoom.
  const priorDefaultBars = Math.min(input.previousLength, input.visibleBarTarget);
  const nextDefaultBars = Math.min(input.nextLength, input.visibleBarTarget);
  const span = input.previousRange.to - input.previousRange.from;
  const tolerance = Math.max(2, priorDefaultBars * 0.03);

  return nextDefaultBars > priorDefaultBars && Math.abs(span - priorDefaultBars) <= tolerance;
};



// The fields of a candle that the volume bars need. Volume = how much was traded in that candle.
type VolumeSourceCandle = {
  time: number;
  open: number;
  close: number;
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
  closed?: boolean;
};

// Returns the same color with a new see-through level (alpha, 0 = invisible, 1 = solid). Works
// with rgba(...), rgb(...) and #hex colors. Unknown formats are returned unchanged.
const withAlpha = (color: string | undefined, alpha: number): string => {
  // No color given: use a soft grey.
  if (!color) {
    return `rgba(148, 163, 184, ${alpha})`;
  }

  const trimmed = color.trim();

  // rgba color: keep red, green and blue, replace the alpha.
  if (trimmed.startsWith('rgba(')) {
    const parts = trimmed.slice(5, -1).split(',').map((part) => part.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }

  // rgb color: add the alpha.
  if (trimmed.startsWith('rgb(')) {
    const parts = trimmed.slice(4, -1).split(',').map((part) => part.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }

  // Hex color: expand the short form (#abc means #aabbcc), then read red, green and blue.
  let hex = trimmed.replace('#', '');
  if (hex.length === 3) {
    hex = hex.split('').map((char) => char + char).join('');
  }

  // A real 6-digit hex color: split it into red, green and blue numbers.
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);

    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  return trimmed;
};

// Color of one volume bar: the up-candle color when the price closed higher than it opened,
// otherwise the down-candle color. The bar under the cursor (active) is stronger, others are
// faint.
const getVolumeBarColor = (
  candle: Pick<VolumeSourceCandle, 'open' | 'close'>,
  colors: { candlesUptrend?: string; candlesDowntrend?: string } | null | undefined,
  isActive: boolean = false,
): string => {
  const baseColor =
    candle.close >= candle.open
      ? colors?.candlesUptrend ?? '#2962FF'
      : colors?.candlesDowntrend ?? '#EF5350';

  return withAlpha(baseColor, isActive ? 0.78 : 0.32);
};

// Builds one volume bar for the chart: time, display volume value, and contrast-safe direction color.
const buildVolumeDatum = (
  candle: VolumeSourceCandle,
  colors: {
    candlesUptrend?: string;
    candlesDowntrend?: string;
    barUp?: string;
    barDown?: string;
    hollowBody?: string;
    background?: string;
    foreground?: string;
  } | null | undefined,
  _isActive: boolean = false,
  minValue?: number,
  options?: {
    volumeSettings?: { showTickVolumes?: boolean; showRealVolumes?: boolean } | null;
    chartType?: string | null;
  },
) => {
  const rawValue = getDisplayVolume(candle, options?.volumeSettings);
  const value = typeof minValue === 'number' && rawValue > 0 ? Math.max(minValue, rawValue) : rawValue;
  const resolvedVisual = resolveVolumeBarColors(colors ?? {}, options?.chartType ?? 'candles');
  const isUp = Number(candle.close) >= Number(candle.open);

  return {
    time: candle.time,
    value,
    color: isUp ? resolvedVisual.upColor : resolvedVisual.downColor,
  };
};

// Live price in the header (bid or ask, as the user chose), with the daily change in percent. It
// is its own small component so only this part redraws on every price change, not the whole
// screen. React.memo = skip redrawing when the props did not change. "active" turns live updates
// off while the screen is hidden.
// Micro-component: isolated 4fps render cycle, 0 DOM depth
const LivePriceHeader = React.memo(({ symbol, styles, displayDecimals, priceSource, active = true }: any) => {
  const T = useTheme({ active });

  // Live prices for this symbol. A quote is the current bid (sell) and ask (buy) price.
  const liveQuotes = useMarketData([symbol], active);
  const q = liveQuotes[symbol] || {};

  // Pick bid or ask, as set in the price source preference. Zero or missing means "no price yet".
  const selectedQuote =
    priceSource === 'ask'
      ? (typeof q.ask === 'number' && q.ask > 0 ? q.ask : null)
      : (typeof q.bid === 'number' && q.bid > 0 ? q.bid : null);

  const currentPrice = selectedQuote;

  // No price yet: show dashes.
  if (currentPrice === null) return <View style={styles.priceSection}><Text style={[styles.livePriceText, { fontWeight: FONT_WEIGHT.uiSemibold, opacity: 0.9 }]}>---</Text></View>;

  // "LIVE PRICE" when the price is fresh enough to trade on, otherwise "DELAYED SNAPSHOT".
  const priceLabel = resolveSessionQuoteActionAvailability(q).allowed
    ? 'LIVE PRICE'
    : 'DELAYED SNAPSHOT';

  return (
    // Label, price, and the daily change (green up, red down, grey when unknown).
    <View style={styles.priceSection}>
      <Text style={[styles.symbolText, { textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: 2, opacity: 0.9 }]}>{priceLabel}</Text>
      <Text style={styles.livePriceText}>{formatBackendPrice(currentPrice)}</Text>

      {/* Daily change in percent, colored by direction. */}
      {(() => {
        const changePct = q.changePct;
        const hasDailyChange = typeof changePct === 'number' && Number.isFinite(changePct);
        const isUp = typeof changePct === 'number' && changePct >= 0;

        return (
          <Text style={[styles.priceChangePct, { color: hasDailyChange ? (isUp ? T.trading.profit : '#F23645') : T.textMuted }]}>
            {formatBackendDailyChange(changePct)}
          </Text>
        );
      })()}
    </View>
  );
});



// Short same-signature bounce guard (ms) blocking accidental double-taps without delaying distinct scalping clicks.
const WEB_ONE_CLICK_BOUNCE_WINDOW_MS = 250;

// Scales price font size cleanly on RN-Web (where `adjustsFontSizeToFit` is a no-op) so 5-6+ digit prices never clip.
const resolveWebTradePriceFontSize = (priceText: string) =>
  priceText.length >= 9 ? 10 : priceText.length >= 7 ? 11.5 : 13;

// The big Sell and Buy buttons under the chart, each showing its live price. It is its own small
// component so price changes only redraw these buttons. With one-click trading on, a tap places a
// market order at once; with it off, the tap opens the order ticket screen instead.
// Micro-component: isolated 4fps render cycle, 0 DOM depth
const LiveTradeButtons = React.memo(({ symbol, styles, displayDecimals, lotSize, createTradeReceipt, active = true, isMarketClosed: hostIsMarketClosed = false, marketClosedReason: hostMarketClosedReason }: any) => {
  // The live quote that is safe to trade on, refreshed at most about every 16 ms, plus a function
  // that reads the very latest quote at the moment of the tap.
  const {
    quote: liveQuote,
    getCurrentExecutableQuoteState,
  } = useExecutableQuote(symbol, active, 16);

  // Bid (sell price) and ask (buy price) for the button labels; 0 means "not known".
  const latestBid = typeof liveQuote?.bid === 'number' && liveQuote.bid > 0 ? liveQuote.bid : 0;
  const latestAsk = typeof liveQuote?.ask === 'number' && liveQuote.ask > 0 ? liveQuote.ask : 0;

  // True when nobody is logged in (public demo prices only). Then a tap asks the user to sign in.
  const isPublicDemoTradePrompt = useUserPreferences(
    (state) => !state.isLoggedIn,
  );

  // Can the buttons be used right now? (A fresh price is needed.) Otherwise they are greyed out.
  const rawQuoteActionAvailability = resolveChartTradeQuoteAvailability({
    quote: liveQuote,
    isPublicDemoTradePrompt,
  });

  // Confirmed market-closed state: host prop, per-symbol market status
  // (shared cache), or a quote whose market state literally says closed.
  const { data: symbolMarketStatus } = useMarketStatus(symbol, active, active);
  const symbolMarketSessionPolicy = useMemo(
    () => resolveChartMarketSessionPolicy(symbolMarketStatus),
    [symbolMarketStatus],
  );
  const quoteMarketStateSaysClosed = /closed/i.test(String(liveQuote?.marketState ?? ''));
  const marketClosed = resolveChartTradeMarketClosed({
    isChartMarketClosed: hostIsMarketClosed || quoteMarketStateSaysClosed,
    tradeOpen: symbolMarketSessionPolicy.tradeOpen,
  }) || symbolMarketSessionPolicy.quotePhase === 'closed';
  const marketClosedMessage =
    hostMarketClosedReason ||
    formatChartMarketClosedReason(symbol, symbolMarketSessionPolicy.sessionOpen);

  // A confirmed-closed market stays tappable so the tap can show the clear
  // Market Closed reason; the handler check above is the real guard and no
  // order is ever fired. Everything else keeps the strict quote policy.
  const quoteActionAvailability = marketClosed
    ? { ...rawQuoteActionAvailability, allowed: true }
    : rawQuoteActionAvailability;

  // Function that sends an order to the server, and the fixed details of both buttons.
  const placeOrder = usePlaceOrderExecutor();
  const webTradeBounceGuardRef = useRef<{
    namespace: string;
    inFlightKeys: Set<string>;
    recentTapAtMs: Map<string, number>;
  }>({
    namespace: '',
    inFlightKeys: new Set(),
    recentTapAtMs: new Map(),
  });
  const sellAction = getChartTradeAction('sell');
  const buyAction = getChartTradeAction('buy');

  // Runs when the user taps Sell or Buy.
  const handleTrade = (side: TradeSide) => {
    // Tap time for the Journal's order latency telemetry.
    markTradeIntent();

    const oneClickState = useUserPreferences.getState();
    const isOneClickTradingActive =
      oneClickState.oneClickAccepted && oneClickState.oneClickDisclaimerAccepted !== false;

    // Not signed in: show the sign-in prompt instead of trading, and stop.
    if (requestOrrnnDemoTradeAuth({
      kind: isOneClickTradingActive ? 'market-order' : 'order-ticket',
      symbol,
      side,
      origin: 'chart',
    })) {
      return;
    }

    // Market/trade session confirmed closed: never fire a doomed order (and
    // never open the ticket for one); show the clear Market Closed reason.
    if (marketClosed) {
      Alert.alert('Market Closed', marketClosedMessage);
      return;
    }

    // One-click trading is off: open the order ticket screen for this symbol and side, and stop.
    if (!isOneClickTradingActive) {
      safeRouterNavigate(router, {
        pathname: '/trade/order-ticket',
        params: { symbol, side, origin: 'chart' },
      });

      return;
    }

    // Read the newest quote at the moment of the tap and check it can be traded on.
    const action = getChartTradeAction(side);
    const currentQuote = getCurrentExecutableQuoteState();
    const currentQuoteAvailability = resolveChartTradeQuoteAvailability({
      quote: currentQuote.quote,
      isPublicDemoTradePrompt,
    });

    // No fresh price (for example the market is closed or the feed stalled):
    // record the blocked tap and tell the user why.
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('chart_web_market_order', currentQuoteAvailability);
      Alert.alert('Market Data Unavailable', quoteActionBlockMessage(currentQuoteAvailability));
      return;
    }

    // Take a snapshot of the current broker session (which account and server this tap belongs
    // to).
    const actionProvenance = captureActiveBrokerSessionProvenance();

    // No active broker session: ask the user to sign in.
    if (!actionProvenance) {
      const feedback = createFrontendTradingError(
        'Sign In Required',
        'Please sign in to the active broker account before placing an order.',
      );

      Alert.alert(feedback.title, feedback.message);
      return;
    }

    // The selected trading account must match the session snapshot. If not (for example the user
    // switched account at the same moment), stop with an error instead of trading on the wrong
    // account.
    const tradingLogin = resolveTradingLogin();
    if (!tradingLogin || String(tradingLogin) !== actionProvenance.identity.accountLogin) {
      const feedback = createFrontendTradingError(
        'Account Error',
        'The app could not resolve the active trading account from local state. Select an account and try again.',
      );

      Alert.alert(feedback.title, feedback.message);
      return;
    }

    const numericLotSize = Number(lotSize);
    if (!Number.isFinite(numericLotSize) || numericLotSize <= 0) {
      Alert.alert('Invalid Lot Size', `Volume must be greater than 0. Current: ${lotSize}`);
      return;
    }

    // Same-signature (namespace:symbol:side:volume) bounce lock resets automatically on account switch.
    const bounceGuard = typeof webTradeBounceGuardRef !== 'undefined' ? webTradeBounceGuardRef.current : null;
    const bounceKey = `${actionProvenance.cacheNamespace}:${symbol}:${action.side}:${numericLotSize}`;
    let acquiredBounceKey: string | null = null;
    if (bounceGuard) {
      if (bounceGuard.namespace !== actionProvenance.cacheNamespace) {
        bounceGuard.namespace = actionProvenance.cacheNamespace;
        bounceGuard.inFlightKeys.clear();
        bounceGuard.recentTapAtMs.clear();
      }
      const nowMs = Date.now();
      const lastTapMs = bounceGuard.recentTapAtMs.get(bounceKey) ?? 0;
      if (bounceGuard.inFlightKeys.has(bounceKey) || nowMs - lastTapMs < WEB_ONE_CLICK_BOUNCE_WINDOW_MS) {
        return;
      }
      if (bounceGuard.recentTapAtMs.size > 32) {
        for (const [k, ts] of bounceGuard.recentTapAtMs) {
          if (nowMs - ts >= WEB_ONE_CLICK_BOUNCE_WINDOW_MS) {
            bounceGuard.recentTapAtMs.delete(k);
          }
        }
      }
      bounceGuard.inFlightKeys.add(bounceKey);
      bounceGuard.recentTapAtMs.set(bounceKey, nowMs);
      acquiredBounceKey = bounceKey;
    }

    let settled = false;
    const releaseSubmitLock = () => {
      if (settled) return;
      settled = true;
      if (bounceGuard && acquiredBounceKey) {
        bounceGuard.inFlightKeys.delete(acquiredBounceKey);
      }
    };

    let receiptCallbacks: ReturnType<typeof createTradeReceipt> | undefined;
    // Keep payload building, intent ID generation, receipt creation, and dispatch inside try/catch so any throw releases the lock.
    try {
      // Build the market order (account, symbol, side, volume in lots) with a unique id for this
      // tap, so the server can spot accidental duplicates.
      const payload = {
        ...buildChartMarketOrderPayload({
          accountLogin: tradingLogin,
          symbol,
          side: action.side,
          volume: numericLotSize,
        }), frontendIntentId: createMarketOrderIntentId()
      };

      // Send the order. The receipt card on the chart shows its progress; it is tied to the session
      // snapshot so a result from an old session is never shown.
      receiptCallbacks = createTradeReceipt({ symbol, side: action.side, volume: Number(lotSize) }, actionProvenance.cacheNamespace);
      placeOrder(payload, {
        onSuccess: (data: any) => {
          releaseSubmitLock();
          receiptCallbacks?.onSuccess?.(data);
        },
        onError: (error: unknown) => {
          releaseSubmitLock();
          receiptCallbacks?.onError?.(error);
        },
        onSettled: () => {
          releaseSubmitLock();
          receiptCallbacks?.onSettled?.();
        },
      });
    } catch (error) {
      releaseSubmitLock();
      receiptCallbacks?.onError?.(error);
      receiptCallbacks?.onSettled?.();
    }

  };

  return (
    // Row with the two buttons.
    <View style={styles.tradeControlsRow}>
      {/* Sell button (red). It reacts as soon as the finger touches it and is greyed out while
          trading is not possible. It shows the bid price. */}
      <Pressable
        style={[styles.actionBtn, styles.actionBtnSell, (!quoteActionAvailability.allowed || marketClosed) && { opacity: 0.5 }]}
        disabled={!quoteActionAvailability.allowed}
        onPress={() => runCriticalTradeAction('chart.web.trade.sell', () => handleTrade('sell'))}
        activateOnPressIn
        activateOnTouchStart
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={sellAction.accessibilityLabel}
        testID={sellAction.testID}
      >
        {/* "SELL" label with a small arrow, then the bid price below (dashes when unknown). */}
        <View style={styles.actionBtnHeader}>
          <Text style={[styles.actionBtnLabelTitle, styles.actionBtnLabelSell]}>{sellAction.displayLabel}</Text>
          <Ionicons name="chevron-down" size={16} color="#FFF" />
        </View>
        {(() => {
          const bidPriceText = latestBid > 0 ? formatBackendPrice(latestBid) : '--';
          return (
            <Text
              style={[
                styles.actionBtnPriceText,
                { fontSize: resolveWebTradePriceFontSize(bidPriceText) },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.62}
            >@ {bidPriceText}</Text>
          );
        })()}
      </Pressable>

      {/* Small space between the buttons. */}
      <View style={styles.actionSpacer} />

      {/* Buy button (blue). Same behaviour; it shows the ask price. */}
      <Pressable
        style={[styles.actionBtn, styles.actionBtnBuy, (!quoteActionAvailability.allowed || marketClosed) && { opacity: 0.5 }]}
        disabled={!quoteActionAvailability.allowed}
        onPress={() => runCriticalTradeAction('chart.web.trade.buy', () => handleTrade('buy'))}
        activateOnPressIn
        activateOnTouchStart
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={buyAction.accessibilityLabel}
        testID={buyAction.testID}
      >
        {/* Small arrow with the "BUY" label, then the ask price below (dashes when unknown). */}
        <View style={styles.actionBtnHeader}>
          <Ionicons name="chevron-up" size={16} color="#FFF" />
          <Text style={[styles.actionBtnLabelTitle, styles.actionBtnLabelBuy]}>{buyAction.displayLabel}</Text>
        </View>
        {(() => {
          const askPriceText = latestAsk > 0 ? formatBackendPrice(latestAsk) : '--';
          return (
            <Text
              style={[
                styles.actionBtnPriceText,
                { fontSize: resolveWebTradePriceFontSize(askPriceText) },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.62}
            >@ {askPriceText}</Text>
          );
        })()}
      </Pressable>
    </View>
  );
});

// Small legend in the style of TradingView: latest price and daily change in percent. Hidden until
// there is a live candle and at least two candles.
// Micro-component: isolated 4fps render cycle, 0 DOM depth
const LiveTvLegend = React.memo(({ symbol, styles, displayDecimals, candles, active = true }: any) => {
  const T = useTheme({ active });

  // The newest live candle of this symbol and the live quote (for the daily change).
  const latestTick = useLiveTick(symbol, undefined, active);
  const liveQuotes = useMarketData([symbol], active);
  if (!latestTick || candles.length < 2) return null;

  // The newest price is the close of the newest live candle.
  const latestBid = latestTick.close;
  const changePct = liveQuotes[symbol]?.changePct;
  const hasDailyChange = typeof changePct === 'number' && Number.isFinite(changePct);
  const isUp = typeof changePct === 'number' && changePct >= 0;

  return (
    // Price and change in percent: green up, red down, grey when unknown.
    <View style={styles.tvLegendContainer} pointerEvents="box-none">
      <View>
        <View style={styles.tvLegendRow}>
          <Text style={[styles.tvLegendPriceChange, { fontWeight: FONT_WEIGHT.medium, color: hasDailyChange ? (isUp ? T.trading.profit : '#F23645') : T.textMuted }]}>
            {formatBackendPrice(latestBid || 0)} {formatBackendDailyChange(changePct)}
          </Text>
        </View>
      </View>
    </View>
  );
});

// A simple month calendar used on the web ("go to date"). It is drawn with plain web elements
// (div), because this file only runs in a browser. Today is highlighted. The user can move between
// months, pick a day, choose Today, or Clear.
const CustomDatePicker = ({ visible, onClose, onSelectDate, bg, text, accent, borderColor }: any) => {
  // useState = a value the screen remembers; changing it redraws the screen. Here: which month the
  // calendar shows.
  const [currentDate, setCurrentDate] = useState(new Date());

  // Calendar closed: draw nothing.
  if (!visible) return null;

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  // Number of days in the month, and on which weekday it starts. Weeks start on Monday.
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const startDay = firstDay === 0 ? 6 : firstDay - 1;

  // Previous / next month. stopPropagation stops the click from also closing the calendar.
  const handlePrev = (e: any) => { e.stopPropagation(); setCurrentDate(new Date(year, month - 1, 1)); };
  const handleNext = (e: any) => { e.stopPropagation(); setCurrentDate(new Date(year, month + 1, 1)); };

  // Empty cells before the first day, then one cell per day.
  const days = [];
  for (let i = 0; i < startDay; i++) days.push(null);
  for (let i = 1; i <= daysInMonth; i++) days.push(new Date(year, month, i));

  return (
    <>
      {/* Dark layer behind the calendar; clicking it closes the calendar. */}
      <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9998, backgroundColor: 'rgba(0,0,0,0.3)' }} onClick={onClose} />

      {/* The calendar box in the middle of the window. It never gets wider or taller than the
          window. */}
      <div style={{
        position: 'fixed',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: 9999,
        backgroundColor: bg,
        border: `1px solid ${borderColor || accent}`,
        padding: 20,
        borderRadius: 16,
        width: 'min(300px, calc(100vw - 32px))',
        boxSizing: 'border-box',
        maxHeight: 'calc(100vh - 32px)',
        overflowY: 'auto',
        color: text,
        boxShadow: '0 12px 48px rgba(0,0,0,0.6)'
      }}>
        {/* Month name with arrows to go to the previous or next month. */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16, alignItems: 'center' }}>
          <Text style={{ color: text, fontWeight: FONT_WEIGHT.uiSemibold, fontSize: FONT_SIZE.base }}>{currentDate.toLocaleString('default', { month: 'long', year: 'numeric' })}</Text>
          <div style={{ display: 'flex', gap: 12 }}>
            <Ionicons name="arrow-up" size={16} color={text} style={{ cursor: 'pointer' }} onClick={handlePrev} />
            <Ionicons name="arrow-down" size={16} color={text} style={{ cursor: 'pointer' }} onClick={handleNext} />
          </div>
        </div>

        {/* Weekday names. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, textAlign: 'center', fontSize: FONT_SIZE.xs, marginBottom: 8, color: accent, fontWeight: FONT_WEIGHT.medium }}>
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(d => <div key={d}>{d}</div>)}
        </div>

        {/* Grid of days. Clicking a day selects it and closes the calendar. Empty cells are
            invisible. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, textAlign: 'center', fontSize: FONT_SIZE.md }}>
          {/* One cell per day; today's cell has the accent color. */}
          {days.map((d, i) => (
            <div key={i}
              onClick={(e) => { e.stopPropagation(); if (d) { onSelectDate(d); onClose(); } }}
              style={{
                padding: '6px 0',
                cursor: d ? 'pointer' : 'default',
                borderRadius: 6,
                backgroundColor: d && d.getDate() === new Date().getDate() && d.getMonth() === new Date().getMonth() ? accent : 'transparent',
                color: d && d.getDate() === new Date().getDate() && d.getMonth() === new Date().getMonth() ? '#FFF' : text,
                opacity: d ? 1 : 0
              }}>
              {d ? d.getDate() : ''}
            </div>
          ))}
        </div>

        {/* Clear (just close) and Today (select today and close). */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16, fontSize: FONT_SIZE.md, cursor: 'pointer', fontWeight: FONT_WEIGHT.medium }}>
          <Text style={{ color: accent }} onPress={(e: any) => { e.stopPropagation(); onClose(); }}>Clear</Text>
          <Text style={{ color: accent }} onPress={(e: any) => { e.stopPropagation(); onSelectDate(new Date()); onClose(); }}>Today</Text>
        </div>
      </div>
    </>
  );
};

// Turns a timeframe code into a short label: M5 becomes "5 m", H1 "1 h", D1 "1 d", W1 "1 w", MN "1
// M" (one month).
const mapTf = (tf: string) => {
  if (tf.startsWith('M') && tf !== 'MN') return tf.replace('M', '') + ' m';
  if (tf.startsWith('H')) return tf.replace('H', '') + ' h';
  if (tf === 'D1') return '1 d';
  if (tf === 'W1') return '1 w';
  if (tf === 'MN') return '1 M';

  return tf;
};

// Short month names for the time labels under the chart.
const CHART_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Turns a time value into a date. Servers send times in different units, so the size of the number
// decides the unit: nanoseconds, microseconds, milliseconds or seconds. Text can be a number or a
// normal date text. Returns null when it is not a time.
const resolveChartDate = (value: number | string): Date | null => {
  // Text: empty means no time; a number in text is used as a number; other text is read as a date.
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      value = numeric;
    } else {
      const parsed = new Date(trimmed);
      return Number.isFinite(parsed.getTime()) ? parsed : null;
    }
  }

  if (!Number.isFinite(value)) return null;

  // Very large numbers are nanoseconds, then microseconds, then milliseconds; small ones are
  // seconds.
  const absValue = Math.abs(value);
  if (absValue > 4.2e16) return new Date(Math.floor(value / 1_000_000));
  if (absValue > 4.2e13) return new Date(Math.floor(value / 1_000));
  if (absValue > 4.2e10) return new Date(value);

  return new Date(value * 1000);
};

// Text for a time label on the chart's bottom axis, in UTC time (GMT):
// "HH:MM", or "DD Mon HH:MM" when the date should be shown too.
const formatChartTickLabel = (value: number | string, includeDate: boolean): string => {
  const date = resolveChartDate(value);
  if (!date || !Number.isFinite(date.getTime())) return '';

  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = CHART_MONTHS[date.getUTCMonth()] || '';
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');

  if (!includeDate) {
    return `${hours}:${minutes}`;
  }

  return `${day} ${month} ${hours}:${minutes}`;
};

/** Format a Unix timestamp into a short time label for the x-axis */
const formatXLabel = (time: number, tf: string): string => {
  const d = resolveChartDate(time);
  if (!d) return '';

  // Daily, weekly and monthly charts show "day/month"; shorter timeframes show "HH:MM".
  if (['D1', 'W1', 'MN'].includes(tf)) {
    return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
  }

  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');

  return `${hh}:${mm}`;
};

// A short text built from the last candle's values. If it is unchanged, the chart does not need to
// be updated.
const getLastCandleSignature = (candles: Array<{ time: number; open: number; high: number; low: number; close: number; volume?: number }>) => {
  const candle = candles[candles.length - 1];
  if (!candle) return '';
  return `${candle.time}:${candle.open}:${candle.high}:${candle.low}:${candle.close}:${candle.volume ?? 0}`;
};

// Turns candles into the data shape that the chosen chart type needs:
// - line and area: one value per bar (the close price),
// - candles, hollow candles and Renko: the custom candle shape with up / down colors,
// - anything else: the candles as they are.
// Renko bricks are built first from the full history (a brick only appears after the price moves
// by a fixed size, so each brick depends on the ones before it).
const mapWebChartData = (
  sourceCandles: Array<{ time: number; open: number; high: number; low: number; close: number; volume?: number }>,
  chartType: ChartVisualType,
  colors: ReturnType<typeof resolveChartColorsForTheme>,
  renkoBrickSize?: number,
) => {
  // Make sure every candle has a volume (0 when missing).
  const uniqueData = sourceCandles.map((item) => ({
    ...item,
    volume: item.volume ?? 0,
  }));

  // Renko is path-dependent, so build bricks from the complete source history
  // before choosing the Lightweight Charts data shape.
  const renderedData = chartType === 'renko'
    ? buildRenkoBricks(uniqueData, { brickSize: renkoBrickSize })
    : uniqueData;

  // Line and Area share the same close-price path; Area differs only in how the
  // series paints the gradient below that path.
  if (chartType === 'line' || chartType === 'area') {
    return renderedData.map((item) => ({
      time: item.time,
      value: item.close,
      open: item.open,
      close: item.close,
      volume: item.volume,
    }));
  }

  // Completed/projected Renko bricks already have an OHLC shape, so they reuse
  // the custom candle body renderer with wicks disabled when the series is made.
  if (chartType === 'candles' || chartType === 'hollow' || chartType === 'renko') {
    return mapCandlesToRTX5CustomCandlestickData({
      candles: renderedData,
      bullishColor: colors.candlesUptrend,
      bearishColor: colors.candlesDowntrend,
    });
  }

  return renderedData;
};

// Converts just one candle (for a quick live update) using the same rules as above.
// This one-candle shortcut is for time-based modes. Renko live updates select
// the final brick from a full-history transform because its path needs context.
const mapWebChartTick = (
  candle: { time: number; open: number; high: number; low: number; close: number; volume?: number },
  chartType: ChartVisualType,
  colors: ReturnType<typeof resolveChartColorsForTheme>,
  renkoBrickSize?: number,
) => mapWebChartData([candle], chartType, colors, renkoBrickSize)[0];

// Whole-number chart size, at least 1 x 1 pixel (the chart library fails with zero size).
const getSafeChartDimensions = (width: number, height: number) => ({
  width: Math.max(1, Math.floor(width)),
  height: Math.max(1, Math.floor(height)),
});

// Chart size from its container, minus a small margin.
const getContainerChartDimensions = (container: { clientWidth: number; clientHeight: number }) =>
  getSafeChartDimensions(container.clientWidth - 4, container.clientHeight - 8);



/**
 * The web Chart screen (the main chart of the app when it runs in a browser). It draws the chart
 * with Lightweight Charts directly in the page and keeps it updated with live candles. Around the
 * chart it shows a header with the symbol and live price, a toolbar (symbol, timeframe, chart
 * type, drawing tools, fullscreen...), a left drawing toolbar, the O / H / L / C values, market
 * sentiment, Sell / Buy buttons with the volume (lot) box, and a bottom bar with quick time
 * ranges.
 */
export function ChartScreen() {
  // Small cards that show the progress of orders placed from this screen.
  const { controller: tradeReceiptController, createTradeReceipt } = useMarketTradeReceipts();

  // True while the Chart screen is the one in front. Most live data is only loaded while it is.
  const isScreenFocused = useIsFocused();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // Theme colors used below: buy blue, sell red, grey text.
  const BLUE = T.trading.buy.primary;
  const RED = T.trading.sell.primary;
  const TEXT_MUTED = T.textMuted;

  // Read the chart settings from the user preferences store in one go: symbol, timeframe, chart
  // type, price source (bid or ask), colors, display options, trade volume, and setters.
  // useShallow redraws only when one of these values really changes.
  const {
    chartSymbol,
    chartTimeframe,
    chartVisualType,
    priceSource,
    chartColors,
    chartColorScheme,
    chartDisplay,
    tradeVolume,
    tradeSoundsEnabled,
    setChartTimeframe,
    setChartVisualType,
    setChartSymbol,
    setTradeVolume,
    setTradeSoundsEnabled,
  } = useUserPreferences(
    // Pick just these fields from the store.
    useShallow((state) => ({
      chartSymbol: state.chartSymbol,
      chartTimeframe: state.chartTimeframe,
      chartVisualType: state.chartVisualType,
      priceSource: state.priceSource,
      chartColors: state.chartColors,
      chartColorScheme: state.chartColorScheme,
      chartDisplay: state.chartDisplay,
      tradeVolume: state.tradeVolume,
      tradeSoundsEnabled: state.tradeSoundsEnabled,
      setChartTimeframe: state.setChartTimeframe,
      setChartVisualType: state.setChartVisualType,
      setChartSymbol: state.setChartSymbol,
      setTradeVolume: state.setTradeVolume,
      setTradeSoundsEnabled: state.setTradeSoundsEnabled,
    })),
  );

  // True once the saved settings have been loaded from the phone or browser storage.
  const preferencesHydrated = useUserPreferences((s) => s.hasHydrated);
  const chartShowOnChart = useUserPreferences((s) => s.chartShowOnChart);
  const chartAutoScaleEnabled = useUserPreferences((s) => s.chartAutoScaleEnabled);

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // The final chart colors for the chosen color scheme and dark / light mode.
  const resolvedChartColors = useMemo(
    () => resolveChartColorsForTheme(chartColors, chartColorScheme, isDark),
    [chartColors, chartColorScheme, isDark],
  );

  // Safely strip MT4/MT5 suffixes like 'm', '.c', '_std' to resolve flags properly
  const baseSymbol = useMemo(() => resolveChartSymbolKey(chartSymbol), [chartSymbol]);

  // Live quote and symbol details (digits, lot limits...) for the chart symbol.
  const chartLiveQuotes = useMarketData(chartSymbol ? [chartSymbol] : [], isScreenFocused);
  const chartLiveQuote = chartLiveQuotes[chartSymbol];
  const { data: chartInstrumentMeta } = useInstrumentMeta(chartSymbol, isScreenFocused);
  const chartLiveQuoteDigitsSource = (chartLiveQuote as { digitsSource?: string } | undefined)?.digitsSource;
  const hasLiveChartQuote = hasLiveQuoteFeedData(chartLiveQuote);

  // Confirmed market-closed state for quick-trade gating on this symbol.
  const { data: chartMarketStatus } = useMarketStatus(chartSymbol, isScreenFocused, isScreenFocused);
  const chartMarketSessionPolicy = useMemo(
    () => resolveChartMarketSessionPolicy(chartMarketStatus),
    [chartMarketStatus],
  );
  const isChartMarketClosed = resolveChartTradeMarketClosed({
    isChartMarketClosed: chartMarketSessionPolicy.quotePhase === 'closed',
    tradeOpen: chartMarketSessionPolicy.tradeOpen,
  });
  const chartMarketClosedReason = formatChartMarketClosedReason(
    chartSymbol,
    chartMarketSessionPolicy.sessionOpen,
  );

  // Open / closed state of the side menu, the timeframe list, the symbol list and the signal
  // details.
  const setSidebarOpen = useUIState((s) => s.setSidebarOpen);
  const [tfOpen, setTfOpen] = useState(false);
  const [symbolPickerOpen, setSymbolPickerOpen] = useState(false);
  const [showSignalDetails, setShowSignalDetails] = useState(false);

  // Open positions (trades) of the account, so they can be drawn on the chart.
  // Hydrate positions on page refresh
  const refreshPositions = usePositionsState((s) => s.refreshPositions);
  const accountLogin = useResolvedTradingLogin();
  const activeBrokerQuerySession = useActiveBrokerQuerySession();

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. While the screen is in front and an account is known: load
  // positions now and every 10 seconds.
  useEffect(() => {
    if (!isScreenFocused || !accountLogin) return;

    refreshPositions(String(accountLogin));
    const interval = setInterval(() => {
      refreshPositions(String(accountLogin));
    }, 10000);

    return () => clearInterval(interval);
  }, [accountLogin, isScreenFocused, refreshPositions]);

  // useRef = a box that keeps a value between redraws without causing a redraw. Boxes for the
  // chart object, its main series (the price drawing), the markers, the volume bars, and the last
  // values sent, so updates can be small and skipped when nothing changed.
  const [showTemplatesMenu, setShowTemplatesMenu] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const chartContainerRef = useRef<any>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<any>(null);
  const overlayMarkersRef = useRef<{ detach: () => void } | null>(null);
  const tradeHistoryPrimitiveRef = useRef<{
    series: any;
    primitive: any;
    requestUpdate: (() => void) | null;
    payload: { markers: any[]; tradeHistorySegments: any[]; isDark: boolean };
  } | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const lastVolumePointRef = useRef<{ time: number; value: number } | null>(null);
  const lastCandleLengthRef = useRef(0);
  const lastRenderedCandleSignatureRef = useRef('');
  const renderedSeriesSnapshotRef = useRef(EMPTY_CHART_SERIES_SNAPSHOT);

  // Screen state: chart size, open menus, fullscreen mode, the active drawing tool, the calendar,
  // and counters that force overlays to be redrawn.
  const [chartLayout, setChartLayout] = useState({ width: 0, height: 0 });
  const chartType = chartVisualType;
  const [showChartTypeMenu, setShowChartTypeMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [overlaySyncRevision, setOverlaySyncRevision] = useState(0);
  const isChartExpanded = useUIState((s) => s.isChartFullscreen);
  const setIsChartExpanded = useUIState((s) => s.setChartFullscreen);
  const [activeTool, setActiveTool] = useState<string>('crosshair');
  const [showDrawingToolbar, setShowDrawingToolbar] = useState(false);

  // Toolbar icon colors; the fullscreen icon turns blue while fullscreen is on.
  const toolbarNeutralIconColor = isDark ? '#D1D4DC' : '#131722';
  const toolbarFullscreenIconColor = isChartExpanded ? BLUE : toolbarNeutralIconColor;
  const [showCalendar, setShowCalendar] = useState(false);

  // The drawing tools manager (draws lines and shapes on the chart).
  const drawingToolsRef = useRef<DrawingToolsManager | null>(null);
  const [overlayRevision, setOverlayRevision] = useState(0);

  // Symbols that the broker offers, plus the current one, for the symbol picker.
  const { data: apiSymbols } = useMarketSymbols(isScreenFocused);
  const availableSymbols = useMemo(
    () => buildAvailableChartSymbols(chartSymbol, apiSymbols),
    [apiSymbols, chartSymbol],
  );

  // Allowed trade sizes of the symbol: minimum, maximum and step (in lots).
  const tradeVolumeBounds = useMemo(
    () => ({
      minVolume: chartInstrumentMeta?.minVolume,
      maxVolume: chartInstrumentMeta?.maxVolume,
      stepVolume: chartInstrumentMeta?.stepVolume,
    }),
    [chartInstrumentMeta?.maxVolume, chartInstrumentMeta?.minVolume, chartInstrumentMeta?.stepVolume],
  );

  // The text in the volume box (it can differ from the saved volume while the user types).
  const [lotInput, setLotInput] = useState(() => formatTradeVolume(tradeVolume, tradeVolumeBounds));

  // Keep the saved volume inside the symbol's limits. If it had to change, save the fixed value
  // (this effect runs again); otherwise just show it in the box.
  useEffect(() => {
    const normalized = normalizeTradeVolume(tradeVolume, tradeVolumeBounds);
    if (Math.abs(normalized - tradeVolume) > 0.000001) {
      setTradeVolume(normalized);
      return;
    }

    setLotInput(formatTradeVolume(normalized, tradeVolumeBounds));
  }, [setTradeVolume, tradeVolume, tradeVolumeBounds]);

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Saves a new volume (fixed to the symbol's limits) and shows it in the box.
  const updateTradeVolume = useCallback(
    (nextVolume: number | string) => {
      const normalized = normalizeTradeVolume(nextVolume, tradeVolumeBounds);
      setTradeVolume(normalized);
      setLotInput(formatTradeVolume(normalized, tradeVolumeBounds));
    },
    [setTradeVolume, tradeVolumeBounds],
  );

  // When the user leaves the volume box: an empty box goes back to the saved volume; otherwise the
  // typed value is checked and saved.
  const commitLotDraft = useCallback(() => {
    if (!lotInput.trim()) {
      setLotInput(formatTradeVolume(tradeVolume, tradeVolumeBounds));
      return;
    }

    updateTradeVolume(lotInput);
  }, [lotInput, tradeVolume, tradeVolumeBounds, updateTradeVolume]);

  // Chosen quick time range (bottom bar) and a custom date from the calendar.
  const [activeDateRange, setActiveDateRange] = useState<ChartTimeRange>('auto');
  const [customDateValue, setCustomDateValue] = useState<Date | null>(null);

  // Load candles only while the screen is in front.
  const chartDataActive = isScreenFocused;

  // Live candles for the symbol and timeframe: history from the server plus live updates. Also
  // gives loading and error states, a refresh function and a function to load older history.
  const {
    candles,
    hasHistoryCandles: chartHasHistoryCandles,
    loading: chartDataLoading,
    error: chartDataError,
    refresh: refreshChartHistory,
    paginate,
  } = useLiveCandles(chartSymbol, chartTimeframe, chartDataActive);

  // Area chart: how many bars to show. It grows as older history is loaded in the background.
  const areaVisibleBarTarget = useAreaChartHistoryExpansion({
    active: chartDataActive,
    chartType,
    symbol: chartSymbol,
    timeframe: chartTimeframe,
    cacheScopeKey: activeBrokerQuerySession?.cacheNamespace ?? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
    candleCount: candles.length,
    hasHistoryCandles: chartHasHistoryCandles,
    historyLoading: chartDataLoading,
    paginate,
  });

  // Clean candles (sorted, no duplicates, no broken values) ready for the chart.
  const sanitizedCandles = useMemo(
    () => sanitizeCandlesForChart(candles, { timeframe: chartTimeframe }),
    [candles, chartTimeframe],
  );

  // Prices of the newest candle, used to guess decimals when nothing better is known.
  const latestChartPrecisionPrices = useMemo(() => {
    const latest = sanitizedCandles[sanitizedCandles.length - 1];
    return latest ? [latest.open, latest.high, latest.low, latest.close] : [];
  }, [sanitizedCandles]);

  // How many decimals to show for prices. The symbol details and the live quote are preferred;
  // candle prices are only a fallback.
  const displayDecimals = useMemo(() => {
    return resolveChartDisplayDecimals({
      instrumentDigits: chartInstrumentMeta?.digits,
      instrumentPoint: chartInstrumentMeta?.point,
      instrumentTickSize: chartInstrumentMeta?.tickSize,
      liveQuoteDigits: chartLiveQuote?.digits,
      liveQuoteDigitsFromBackend: hasLiveChartQuote && chartLiveQuoteDigitsSource === 'backend',
      liveQuotePoint: chartLiveQuote?.point,
      liveQuoteTickSize: chartLiveQuote?.tickSize,
      liveQuoteBid: chartLiveQuote?.bid,
      liveQuoteAsk: chartLiveQuote?.ask,
      liveQuoteLast: chartLiveQuote?.close,
      candlePrices: latestChartPrecisionPrices,
    });

    // Recalculate when any of these symbol or quote details change.
  }, [
    chartInstrumentMeta?.digits,
    chartInstrumentMeta?.point,
    chartInstrumentMeta?.tickSize,
    chartLiveQuote?.ask,
    chartLiveQuote?.bid,
    chartLiveQuote?.close,
    chartLiveQuote?.digits,
    chartLiveQuote?.point,
    chartLiveQuote?.tickSize,
    chartLiveQuoteDigitsSource,
    hasLiveChartQuote,
    latestChartPrecisionPrices,
  ]);

  // Smallest price step from the symbol details, under its server name.
  const renkoExplicitInstrumentTickSize = (
    chartInstrumentMeta as (Record<string, unknown> & { tick_size?: unknown }) | undefined
  )?.tick_size;

  // Smallest price step for Renko bricks: the first real value from the broker data, or one unit
  // of the last decimal as a fallback.
  // Prefer broker tick/point metadata for the brick grid. Decimal precision is
  // only a fallback when the connected instrument supplies no explicit increment.
  const renkoMinimumPriceIncrement = useMemo(
    () => resolveRenkoMinimumPriceIncrement(
      [
        renkoExplicitInstrumentTickSize,
        chartLiveQuote?.tickSize,
        chartInstrumentMeta?.tickSize,
        chartInstrumentMeta?.point,
        chartLiveQuote?.point,
      ],
      1 / Math.pow(10, displayDecimals),
    ),

    // Recalculate when any price step source or the decimals change.
    [
      chartInstrumentMeta?.point,
      chartInstrumentMeta?.tickSize,
      chartLiveQuote?.point,
      chartLiveQuote?.tickSize,
      displayDecimals,
      renkoExplicitInstrumentTickSize,
    ],
  );

  // Renko brick size for this account, symbol and timeframe. It is cached so the size does not
  // jump while new candles arrive.
  const resolveCachedRenkoBrickSize = useCallback((sourceCandles: typeof sanitizedCandles) => {
    return resolveStableRenkoBrickSize({
      scopeKey: activeBrokerQuerySession?.cacheNamespace ?? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
      symbol: chartSymbol,
      timeframe: chartTimeframe,
      displayDecimals,
      minimumPriceIncrement: renkoMinimumPriceIncrement,
      candles: sourceCandles,
    });

    // Rebuild this function when the account, symbol, timeframe or price step changes.
  }, [
    activeBrokerQuerySession?.cacheNamespace,
    chartSymbol,
    chartTimeframe,
    displayDecimals,
    renkoMinimumPriceIncrement,
  ]);

  // Today's daily candle (for the day's high and low).
  const { data: chartDailyRangeCandle = null } = useLatestDailyCandle(chartSymbol, isScreenFocused);
  const hasCandles = sanitizedCandles.length > 0;

  // Latest candles in a box, for code that runs outside a redraw.
  const timeRangeCandlesRef = useRef(sanitizedCandles);

  // Candles inside the chosen time range (for example the last day, or from a calendar date).
  const chartCandles = useMemo(
    () =>
      filterCandlesForChartTimeRange(
        activeDateRange,
        sanitizedCandles,
        customDateValue,
      ),
    [activeDateRange, customDateValue, sanitizedCandles],
  );

  // Area chart: is the price up or down over the chosen range? This decides the area color.
  const areaChartDirection = useMemo(
    () => resolveAreaChartDirectionForRange({
      range: activeDateRange,
      points: sanitizedCandles,
      customDateValue,
      dailyChangePct: chartLiveQuote?.changePct,
    }),
    [activeDateRange, chartLiveQuote?.changePct, customDateValue, sanitizedCandles],
  );

  // The area color for that direction (up color or down color).
  const areaChartColor = useMemo(
    () => resolveAreaChartColor(areaChartDirection, resolvedChartColors),
    [areaChartDirection, resolvedChartColors],
  );

  // Latest area color in a box, for the chart code that runs outside a redraw.
  const areaChartColorRef = useRef(areaChartColor);
  areaChartColorRef.current = areaChartColor;

  // Keep the candles box up to date after each redraw.
  useEffect(() => {
    timeRangeCandlesRef.current = sanitizedCandles;
  }, [sanitizedCandles]);

  // Formats a price for display with the server's own number of decimals.
  const formatChartValue = useCallback(
    (value: number | null | undefined) => formatBackendPrice(value),
    [displayDecimals],
  );

  // The newest candle in range, used for the O / H / L / C values.
  const chartMetaLastCandle = chartCandles.length > 0 ? chartCandles[chartCandles.length - 1] : null;

  // Prices used for the market sentiment bar: live bid and ask, or the last close when there is no
  // live price, plus today's high and low.
  const chartSentimentQuote = useMemo(
    () => ({
      bid:
        typeof chartLiveQuote?.bid === 'number' && chartLiveQuote.bid > 0
          ? chartLiveQuote.bid
          : chartMetaLastCandle?.close ?? 0,
      ask:
        typeof chartLiveQuote?.ask === 'number' && chartLiveQuote.ask > 0
          ? chartLiveQuote.ask
          : chartMetaLastCandle?.close ?? 0,
      high: chartLiveQuote?.high,
      low: chartLiveQuote?.low,
    }),
    [chartLiveQuote?.ask, chartLiveQuote?.bid, chartLiveQuote?.high, chartLiveQuote?.low, chartMetaLastCandle?.close],
  );

  // Market sentiment bar: where the current price sits between today's low and high, shown as a
  // sell percent and a buy percent.
  const sentiment = useMemo(
    () => calculateMarketSentiment(chartSentimentQuote, chartDailyRangeCandle),
    [chartDailyRangeCandle, chartSentimentQuote],
  );

  // Color for the open and close values, depending on dark or light mode.
  const chartMetaNeutralColor = isDark ? CHART_OHLC_NEUTRAL_DARK_COLOR : CHART_OHLC_NEUTRAL_LIGHT_COLOR;

  // The four values shown at the top left of the chart: O (open), H (high), L (low), C (close) of
  // the newest candle, each with its own color. Empty while there is no candle.
  const chartMetaItems = useMemo(
    () =>
      chartMetaLastCandle
        ? [
          { label: 'O', value: formatChartValue(chartMetaLastCandle.open), color: chartMetaNeutralColor },
          { label: 'H', value: formatChartValue(chartMetaLastCandle.high), color: isDark ? CHART_OHLC_HIGH_COLOR : GLight.trading.profit },
          { label: 'L', value: formatChartValue(chartMetaLastCandle.low), color: CHART_OHLC_LOW_COLOR },
          { label: 'C', value: formatChartValue(chartMetaLastCandle.close), color: chartMetaNeutralColor },
        ]
        : [],
    [chartMetaLastCandle, chartMetaNeutralColor, formatChartValue, isDark],
  );

  // Show the O / H / L / C row only when the user turned it on, the chart is not Renko, and there
  // is a candle.
  // Renko bricks can span price movement across source candles, so displaying
  // them as one timed candle's O/H/L/C row would be misleading.
  const showChartMetaRow =
    chartDisplay.showOHLC && chartType !== 'renko' && chartMetaItems.length > 0;

  // Data that can be drawn on the chart, loaded only while the screen is in front:
  // closed positions, deals (single executed buys or sells), pending orders (orders that wait for
  // a price), price alerts and the account summary.
  const { data: closedPositions = [], refetch: refetchClosedPositions } = usePositionHistoryQuery(accountLogin, {
    enabled: isScreenFocused,
  });

  const { data: chartDeals = [], refetch: refetchChartDeals } = useChartDealsQuery(accountLogin, {
    enabled: isScreenFocused,
  });

  const { data: activePendingOrders, refetch: refetchOrders } = usePendingOrdersQuery(isScreenFocused);

  // Pending orders in the shape the chart overlay needs.
  const orders = useMemo(() => pendingOrdersToChartOrders(activePendingOrders), [activePendingOrders]);
  const { data: alerts = [], refetch: refetchAlerts } = useAlertsQuery({
    enabled: isScreenFocused,
  });

  const { data: accountSummary, refetch: refetchAccountSummary } = useAccountSummary(
    accountLogin ? String(accountLogin) : undefined,
    { enabled: isScreenFocused },
  );

  // Live account values: equity (balance plus open profit), margin (money held for open trades)
  // and margin level (equity compared to margin, in percent).
  const liveAccountEquity = useLiveAccountState((s) => s.equity);
  const liveAccountMargin = useLiveAccountState((s) => s.margin);
  const liveAccountMarginLevel = useLiveAccountState((s) => s.margin_level);

  // Account values for the chart overlay: live values when any are known, otherwise the last
  // account summary from the server.
  const overlayAccountMetrics = useMemo(() => {
    const hasLiveMetrics =
      (Number.isFinite(liveAccountEquity) && liveAccountEquity > 0) ||
      (Number.isFinite(liveAccountMargin) && liveAccountMargin > 0) ||
      (Number.isFinite(liveAccountMarginLevel) && liveAccountMarginLevel > 0);

    // Use live values if there are any, otherwise the summary (or 0).
    return {
      equity: hasLiveMetrics ? liveAccountEquity : accountSummary?.equity ?? 0,
      margin: hasLiveMetrics ? liveAccountMargin : accountSummary?.margin ?? 0,
      marginLevel: hasLiveMetrics ? liveAccountMarginLevel : accountSummary?.marginLevel ?? 0,
    };
  }, [
    liveAccountEquity,
    liveAccountMargin,
    liveAccountMarginLevel,
    accountSummary?.equity,
    accountSummary?.margin,
    accountSummary?.marginLevel,
  ]);

  // Asks the overlay code to redraw (by bumping a counter).
  const requestOverlaySync = useCallback(() => {
    setOverlaySyncRevision((revision) => revision + 1);
  }, []);

  // Reloads everything drawn on top of the chart: positions, pending orders, closed positions,
  // deals, alerts and the account summary, and asks for an overlay redraw.
  const refreshShowOnChartSources = useCallback(() => {
    requestOverlaySync();
    if (accountLogin) {
      refreshPositions(String(accountLogin));
    }

    void refetchOrders();
    void refetchClosedPositions();
    void refetchChartDeals();
    void refetchAlerts();
    void refetchAccountSummary();

    // Rebuild when the account or any reload function changes.
  }, [
    accountLogin,
    refreshPositions,
    refetchOrders,
    refetchClosedPositions,
    refetchChartDeals,
    refetchAlerts,
    refetchAccountSummary,
    requestOverlaySync,
  ]);

  // useFocusEffect = runs each time this screen comes to the front. Reload the overlay data
  // whenever the user returns to the chart.
  useFocusEffect(
    useCallback(() => {
      refreshShowOnChartSources();
    }, [refreshShowOnChartSources]),
  );

  // The colors as text, to notice quickly when any color changed.
  const chartColorsSignature = useMemo(() => JSON.stringify(resolvedChartColors), [resolvedChartColors]);

  // After 10 seconds without candles, stop showing the loading spinner (so the user sees "no data"
  // instead of a spinner forever).
  const [forceHideLoading, setForceHideLoading] = useState(false);
  const candlesAvailable = sanitizedCandles.length > 0;

  // Restart the 10 second timer each time the symbol or timeframe changes.
  useEffect(() => {
    setForceHideLoading(false);
    const tmr = setTimeout(() => setForceHideLoading(true), 10000);
    return () => clearTimeout(tmr);
  }, [chartSymbol, chartTimeframe]);

  // Candles arrived: reset the flag for next time.
  useEffect(() => {
    if (candlesAvailable && forceHideLoading) {
      setForceHideLoading(false);
    }
  }, [candlesAvailable, forceHideLoading]);

  // Which message covers the chart:
  // - error: loading failed and there are no candles to show,
  // - loading: no candles yet, no error, and still loading (or within the 10 seconds),
  // - no market data: nothing arrived and nothing is loading.
  const isError = Boolean(chartDataError && !candlesAvailable);
  const isLoading = sanitizedCandles.length === 0 && !isError && (chartDataLoading || !forceHideLoading);
  const isNoMarketData = sanitizedCandles.length === 0 && !isLoading && !isError;

  // Creates the chart inside its page element. It is built again when the theme, colors, decimals
  // or grid setting change. The cleanup removes the chart and its tools.
  // Initialize Lightweight Chart
  useEffect(() => {
    // The page element does not exist yet.
    if (!chartContainerRef.current) return;


    const initialDimensions = getContainerChartDimensions(chartContainerRef.current);

    // Chart settings: size, background and text colors, grid, crosshair, time labels and price
    // scale.
    const chart = createChart(chartContainerRef.current, {
      width: initialDimensions.width,
      height: initialDimensions.height,
      layout: {
        background: { type: ColorType.Solid, color: resolvedChartColors.background },
        textColor: resolvedChartColors.foreground,
        fontSize: FONT_SIZE.xs,
      },

      // Grid lines, only when the user turned the grid on.
      grid: {
        // Sparse dotted guides match the MT5 mobile chart grid.
        vertLines: { color: chartDisplay.showGrid ? resolvedChartColors.grid : 'transparent', style: LineStyle.SparseDotted },
        horzLines: { color: chartDisplay.showGrid ? resolvedChartColors.grid : 'transparent', style: LineStyle.SparseDotted },
      },

      // The library's own crosshair (cursor lines) is fully hidden.
      crosshair: {
        mode: CrosshairMode.Hidden,
        vertLine: {
          visible: false,
          labelVisible: false,
          color: 'transparent',
          width: 1,
          style: LineStyle.Solid,
          labelBackgroundColor: 'transparent',
        },
        horzLine: {
          visible: false,
          labelVisible: false,
          color: 'transparent',
          width: 1,
          style: LineStyle.Solid,
          labelBackgroundColor: 'transparent',
        },
      },

      // Time text shown by the library, in our own format.
      localization: {
        timeFormatter: (timestamp: number) => {
          return formatChartTickLabel(timestamp, true);
        },
      },

      // Bottom time axis: show hours and minutes, bar width, and keep the view on the newest bar
      // when a new bar arrives.
      timeScale: {
        borderColor: chartDisplay.showGrid ? resolvedChartColors.grid : 'transparent',
        timeVisible: true,
        secondsVisible: false,

        // Labels under the time axis use our "DD Mon HH:MM" format.
        tickMarkFormatter: (time: number) => {
          return formatChartTickLabel(time, true);
        },
        rightOffset: 0,
        barSpacing: CHART_DEFAULT_TIME_SCALE_BAR_SPACING,
        minBarSpacing: CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
        maxBarSpacing: CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
        shiftVisibleRangeOnNewBar: true,
        fixLeftEdge: CHART_TIME_SCALE_FIX_LEFT_EDGE,
        fixRightEdge: CHART_TIME_SCALE_FIX_RIGHT_EDGE,
      },

      // Right price axis: always visible, honoring the saved Auto-scale
      // preference (OFF by default on first app open).
      rightPriceScale: {
        visible: true,
        borderVisible: false,
        borderColor: chartDisplay.showGrid ? resolvedChartColors.grid : 'transparent',
        autoScale: chartAutoScaleEnabled,
        entireTextOnly: false,
        minimumWidth: CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,

        // Empty space: 8% at the top, 25% at the bottom.
        scaleMargins: {
          top: 0.08,
          bottom: 0.25,
        },
      },
    });

    // Instead of initializing series here, we decouple it
    chartRef.current = chart;

    // When the browser window changes size, resize the chart to fit its container.
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions(getContainerChartDimensions(chartContainerRef.current));
      }
    };

    window.addEventListener('resize', handleResize);

    // Cleanup: stop listening for resize, and remove the drawing tools, markers, series and chart.
    // Each step is in try / catch because the chart may already be gone.
    return () => {
      window.removeEventListener('resize', handleResize);
      try { drawingToolsRef.current?.remove(); } catch (e) { }
      drawingToolsRef.current = null;
      try { overlayMarkersRef.current?.detach(); } catch (e) { }
      overlayMarkersRef.current = null;
      if (tradeHistoryPrimitiveRef.current?.series && tradeHistoryPrimitiveRef.current?.primitive) {
        try { tradeHistoryPrimitiveRef.current.series.detachPrimitive(tradeHistoryPrimitiveRef.current.primitive); } catch (e) { }
      }
      tradeHistoryPrimitiveRef.current = null;

      // Remove the price series before removing the whole chart.
      if (seriesRef.current) {
        try { chart.removeSeries(seriesRef.current); } catch (e) { }
        seriesRef.current = null;
      }

      try { chart.remove(); } catch (e) { }
      chartRef.current = null;
    };
  // `chartDisplay.showGrid` is intentionally applied in-place below so toggling the grid
  // never destroys and recreates `chartRef.current` with a blank `seriesRef.current = null`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark, BLUE, RED, displayDecimals, resolvedChartColors]);

  // Apply grid visibility changes in-place without tearing down the chart or its series.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const gridColor = chartDisplay.showGrid ? resolvedChartColors.grid : 'transparent';
    try {
      chart.applyOptions({
        grid: {
          vertLines: { color: gridColor, style: LineStyle.SparseDotted },
          horzLines: { color: gridColor, style: LineStyle.SparseDotted },
        },
        timeScale: {
          borderColor: gridColor,
        },
        rightPriceScale: {
          borderColor: gridColor,
        },
      });
    } catch (_e) { }
  }, [chartDisplay.showGrid, resolvedChartColors.grid]);

  // Creates the price series (the drawing of the prices) for the chosen chart type, and the volume
  // bars. When the type or colors change, the old series is removed and a new one is made.
  // Series Initialization & Swap
  useEffect(() => {
    if (!chartRef.current) return;
    const chart = chartRef.current;

    // Area charts may use thinner bars than other types.
    chart.timeScale().applyOptions({
      minBarSpacing: chartType === 'area'
        ? CHART_AREA_TIME_SCALE_MIN_BAR_SPACING
        : CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
      maxBarSpacing: CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
    });

    // Colors from the chosen scheme. The line color of an area chart follows the price direction.
    const UP_COLOR = resolvedChartColors.candlesUptrend;
    const DOWN_COLOR = resolvedChartColors.candlesDowntrend;
    const HOLLOW_BODY = resolvedChartColors.hollowBody;
    const BAR_UP_COLOR = resolvedChartColors.barsUptrend;
    const BAR_DOWN_COLOR = resolvedChartColors.barsDowntrend;
    const LINE_COLOR = chartType === 'area'
      ? areaChartColorRef.current
      : resolvedChartColors.lineBody || BLUE;

    // Price format: number of decimals and the smallest price step.
    const priceFormatInfo = {
      type: 'price' as const,
      precision: displayDecimals,
      minMove: 1 / Math.pow(10, displayDecimals),
    };

    // Remove the old price series and its markers, if there is one.
    if (seriesRef.current) {
      try { overlayMarkersRef.current?.detach(); } catch (e) { }
      overlayMarkersRef.current = null;
      if (tradeHistoryPrimitiveRef.current?.series && tradeHistoryPrimitiveRef.current?.primitive) {
        try { tradeHistoryPrimitiveRef.current.series.detachPrimitive(tradeHistoryPrimitiveRef.current.primitive); } catch (e) { }
      }
      tradeHistoryPrimitiveRef.current = null;
      try { chart.removeSeries(seriesRef.current); } catch (e) { }
      seriesRef.current = null;
    }

    // Remove the old volume bars, if there are any.
    if (volumeSeriesRef.current) {
      try { chart.removeSeries(volumeSeriesRef.current); } catch (e) { }
      volumeSeriesRef.current = null;
    }

    // Add custom volume series BEFORE the main price series so volume always
    // renders behind candlesticks, bars, and lines inside the bottom 13%.
    const initialShowVolume = shouldShowChartVolume(chartDisplay, chartType);
    if (chartType !== 'area' && chartType !== 'renko') {
      const volumeVisual = resolveVolumeBarColors(resolvedChartColors, chartType);
      const nextVolumeSeries = chart.addCustomSeries(
        createRTX5CustomVolumePaneView(),
        buildRTX5CustomVolumeSeriesOptions({
          volumeStyle: volumeVisual.style === 'spikes' ? 'spikes' : 'columns',
          opacity: volumeVisual.opacity,
          defaultColor: volumeVisual.upColor,
          visible: initialShowVolume,
        }) as any,
      );
      volumeSeriesRef.current = nextVolumeSeries;

      nextVolumeSeries.priceScale().applyOptions({
        scaleMargins: { ...CHART_VOLUME_SCALE_MARGINS },
        visible: false,
        ticksVisible: false,
        borderVisible: false,
      } as any);
    }

    let series: ISeriesApi<any>;

    // Candles, Hollow, and Renko share the custom OHLC body renderer. Renko is
    // brick-shaped rather than wick-shaped, hence the type-specific wick flag.
    if (chartType === 'candles' || chartType === 'hollow' || chartType === 'renko') {
      // Custom candle series with the shared opacity values. Hollow candles use the hollow body
      // color for both up and down bodies; only their borders are colored. Renko hides the wicks.
      series = chart.addCustomSeries(
        createRTX5CustomCandlestickPaneView(),
        buildRTX5CustomCandlestickSeriesOptions({
          candleOpacity: CHART_CANDLE_RENDER_OPACITY,
          bearishCandleOpacity: CHART_BEARISH_CANDLE_RENDER_OPACITY,
          bodyUpColor: chartType === 'hollow' ? HOLLOW_BODY : UP_COLOR,
          bodyDownColor: chartType === 'hollow' ? HOLLOW_BODY : DOWN_COLOR,
          borderUpColor: UP_COLOR,
          borderDownColor: DOWN_COLOR,
          wickUpColor: UP_COLOR,
          wickDownColor: DOWN_COLOR,
          wickVisible: chartType !== 'renko',
          lastValueVisible: false,
          priceLineVisible: true,
          priceFormat: priceFormatInfo,
        }) as any,
      );
    } else if (chartType === 'bars') {
      // OHLC bars (a vertical line with small ticks for open and close).
      series = chart.addSeries(BarSeries, {
        upColor: BAR_UP_COLOR,
        downColor: BAR_DOWN_COLOR,
        lastValueVisible: false,
        priceLineVisible: true,
        priceFormat: priceFormatInfo,
      });
    } else if (chartType === 'area') {
      // Area follows the same closing-price path as Line, then fills below it
      // with the current line color so theme and custom palette stay in sync.
      series = chart.addSeries(AreaSeries, {
        lineColor: LINE_COLOR,
        topColor: withAlpha(LINE_COLOR, 0.32),
        bottomColor: withAlpha(LINE_COLOR, 0.04),
        lineWidth: CHART_AREA_LINE_WIDTH,
        lineType: LineType.Simple,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: true,
        priceFormat: priceFormatInfo,
      });
    } else {
      // Line chart: a simple line through the close prices.
      series = chart.addSeries(LineSeries, {
        color: LINE_COLOR,
        lineWidth: 2,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: true,
        priceFormat: priceFormatInfo,
      });
    }

    // Remember the new series and attach a fresh drawing tools manager to it.
    seriesRef.current = series;

    try { drawingToolsRef.current?.remove(); } catch (e) { }
    try {
      drawingToolsRef.current = new DrawingToolsManager(chart, series as any);
    } catch (e) { }

    // Keep room at the bottom for volume bars when visible (top 5%, bottom 28%).
    chart.priceScale('right').applyOptions({
      scaleMargins: initialShowVolume
        ? { ...CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME }
        : { top: 0.05, bottom: 0.05 },
    });

    lastVolumePointRef.current = null;

    // Forget what was sent before, so the data effect below sends the full data to the new series.
    // Force data sync to reload
    dataSignatureRef.current = '';
    renderedSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    lastCandleLengthRef.current = 0;
    lastRenderedCandleSignatureRef.current = '';

    // Force overlay effects (price lines + markers) to re-run with the new series
    setOverlayRevision((prev) => prev + 1);

  }, [chartType, isDark, BLUE, RED, displayDecimals, resolvedChartColors]);

  // Keep latest candles in a ref so toggling tick/real volume redraws only the
  // volume layer without firing setData on every live price tick.
  const latestVolumeSourceCandlesRef = useRef(sanitizedCandles);
  latestVolumeSourceCandlesRef.current = sanitizedCandles;

  // Instantly toggle or switch built-in chart volume (tick vs real) without rebuilding the chart.
  useEffect(() => {
    const chart = chartRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart) return;

    const showVolumeNow = shouldShowChartVolume(chartDisplay, chartType);
    const volumeVisual = resolveVolumeBarColors(resolvedChartColors, chartType);
    if (volumeSeries) {
      try {
        volumeSeries.applyOptions({
          visible: showVolumeNow,
          volumeStyle: volumeVisual.style === 'spikes' ? 'spikes' : 'columns',
          opacity: volumeVisual.opacity,
          defaultColor: volumeVisual.upColor,
        } as any);
        if (showVolumeNow) {
          const sourceCandles = latestVolumeSourceCandlesRef.current;
          const volData = sourceCandles.map((item, index) =>
            buildVolumeDatum(item, resolvedChartColors, index === sourceCandles.length - 1, undefined, {
              volumeSettings: chartDisplay,
              chartType,
            }),
          );
          volumeSeries.setData(volData as any);
          const lastVolPoint = volData[volData.length - 1];
          lastVolumePointRef.current =
            lastVolPoint && typeof lastVolPoint.value === 'number'
              ? { time: lastVolPoint.time, value: lastVolPoint.value }
              : null;
        } else {
          volumeSeries.setData([] as any);
          lastVolumePointRef.current = null;
        }
      } catch (_volToggleErr) { }
    }

    try {
      chart.priceScale('right').applyOptions({
        scaleMargins: showVolumeNow
          ? { ...CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME }
          : { top: 0.05, bottom: 0.05 },
      });
    } catch (_scaleErr) { }
  }, [
    chartDisplay.showRealVolumes,
    chartDisplay.showTickVolumes,
    chartType,
    resolvedChartColors,
  ]);

  // Area chart: change the area color when the price direction changes, without rebuilding it.
  useEffect(() => {
    // Not an area chart, or no series yet: nothing to recolor.
    if (chartType !== 'area' || !seriesRef.current) {
      return;
    }

    // Live candles only change the period terminal. Recolor the retained Area
    // series in place so crossing the fixed baseline never resets its viewport.
    try {
      seriesRef.current.applyOptions({
        lineColor: areaChartColor,
        topColor: withAlpha(areaChartColor, 0.32),
        bottomColor: withAlpha(areaChartColor, 0.04),
      });
    } catch (_error) {
      // The chart may have been disposed during a route or chart-type change.
    }
  }, [areaChartColor, chartType]);

  // Text that names the data last sent to the chart (symbol, timeframe, theme, type, colors). When
  // it changes, the chart gets a full reload instead of a small update.
  const dataSignatureRef = useRef('');

  // Moves the chart view to a quick time range from the bottom bar.
  const applyWebTimeRange = useCallback((range: ChartTimeRange, nextCustomDateValue?: Date | null) => {
    const visibleCandles = timeRangeCandlesRef.current;

    // No chart or no candles yet: nothing to move.
    if (!chartRef.current || visibleCandles.length === 0) return;

    // Auto: fit the price scale again and jump to the newest bar.
    if (range === 'auto') {
      if (typeof chartRef.current?.priceScale === 'function') {
        chartRef.current.priceScale('right').applyOptions({ autoScale: true });
      }

      if (typeof chartRef.current?.timeScale === 'function') {
        chartRef.current.timeScale().scrollToRealTime();
      }

      return;
    }

    // All: show every loaded bar.
    if (range === 'all') {
      chartRef.current.timeScale().fitContent();
      return;
    }

    // Other ranges (for example one day, or from a calendar date): work out the start and end time
    // and show that part.
    const visibleRange = resolveChartVisibleRange(range, visibleCandles, nextCustomDateValue ?? customDateValue);
    if (!visibleRange) return;

    chartRef.current.timeScale().setVisibleRange({
      from: visibleRange.from as any,
      to: visibleRange.to as any,
    });
  }, [customDateValue]);

  // A quick range button was pressed: remember it, clear any calendar date, and move the view.
  const handleRangePress = (range: ChartTimeRange) => {
    setActiveDateRange(range);
    setCustomDateValue(null);
    applyWebTimeRange(range, null);
  };

  // A date was picked in a date field: show the chart from that date.
  const handleCustomDateRange = (e: any) => {
    const val = e.target.value;
    if (!val) return;
    const selectedDate = new Date(val);
    setCustomDateValue(selectedDate);
    setActiveDateRange('custom');
    applyWebTimeRange('custom', selectedDate);
  };

  // Loads candle history in the background so switching later is fast.
  const prefetchChartTimeframeHistory = useCallback((targetSymbol: string, targetTimeframe: string) => {
    return liveCandlesEngine.prefetchHistory(targetSymbol, targetTimeframe);
  }, []);

  // When the symbol list opens: quietly load history for the first few other symbols in the list,
  // so picking one of them shows the chart quickly.
  const prefetchSymbolPickerHistory = useCallback(() => {
    const currentSymbolKey = chartSymbol.trim().toUpperCase();
    const targets = availableSymbols
      .filter((symbol) => symbol.trim().toUpperCase() !== currentSymbolKey)
      .slice(0, CHART_SYMBOL_PICKER_PREFETCH_LIMIT);

    // Nothing to load.
    if (targets.length === 0 || !chartTimeframe) {
      return;
    }

    // Do it a little later, when the app is not busy, so the list opens smoothly. Failures are
    // only logged during development.
    scheduleIdleWork(() => {
      targets.forEach((targetSymbol) => {
        // Load one symbol's history; a failure is only logged in development builds.
        void prefetchChartTimeframeHistory(targetSymbol, chartTimeframe).catch((error) => {
          if (typeof __DEV__ !== 'undefined' && __DEV__) {
            console.log('[CHART] Web symbol picker history prefetch failed', {
              symbol: targetSymbol,
              timeframe: chartTimeframe,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        });
      });
    }, {
      delayMs: CHART_SYMBOL_PICKER_PREFETCH_DELAY_MS,
      timeoutMs: 1500,
    });
  }, [availableSymbols, chartSymbol, chartTimeframe, prefetchChartTimeframeHistory]);

  // Asks for fresh history for a symbol and timeframe the user just picked.
  const refreshSelectedChartHistory = useCallback((targetSymbol: string, targetTimeframe: string) => {
    const normalizedSymbol = normalizeSymbol(targetSymbol);
    const normalizedTimeframe = normalizeTimeframeStrict(targetTimeframe);

    // Unknown symbol or timeframe: do nothing.
    if (!normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    void liveCandlesEngine.prefetchHistory(normalizedSymbol, normalizedTimeframe);
    liveCandlesEngine.refreshHistoryForContext(normalizedSymbol, normalizedTimeframe);
  }, []);

  // Opens the symbol list and closes every other menu first.
  const handleOpenSymbolPicker = useCallback(() => {
    runImmediateAction('chart.web.symbolPicker.open', () => {
      setTfOpen(false);
      setShowChartTypeMenu(false);
      setShowMoreMenu(false);
      setShowTemplatesMenu(false);
      setSymbolPickerOpen(true);
      prefetchSymbolPickerHistory();
    });
  }, [prefetchSymbolPickerHistory]);

  // The user picked a timeframe: reset the time range, load fresh history, and save the choice.
  const handleTimeframeSelect = useCallback((nextTimeframe: string) => {
    setActiveDateRange('auto');
    setCustomDateValue(null);
    refreshSelectedChartHistory(chartSymbol, nextTimeframe);
    setChartTimeframe(nextTimeframe);
  }, [chartSymbol, refreshSelectedChartHistory, setChartTimeframe]);

  // The user picked a symbol: same steps. Picking the current symbol does nothing.
  const handleSymbolSelect = useCallback((nextSymbol: string) => {
    if (nextSymbol === chartSymbol) {
      return;
    }

    setActiveDateRange('auto');
    setCustomDateValue(null);
    refreshSelectedChartHistory(nextSymbol, chartTimeframe);
    setChartSymbol(nextSymbol);
  }, [chartSymbol, chartTimeframe, refreshSelectedChartHistory, setChartSymbol]);

  // If the saved symbol is not offered by this broker (or is written differently), switch to the
  // broker's matching or first available symbol.
  useEffect(() => {
    if (!isScreenFocused) return;
    const nextSymbol = resolveBrokerChartSymbol(chartSymbol, apiSymbols);
    if (nextSymbol) handleSymbolSelect(nextSymbol);
  }, [apiSymbols, chartSymbol, handleSymbolSelect, isScreenFocused]);

  // When candles first arrive, or the range or timeframe changes, move the view to the chosen
  // range.
  useEffect(() => {
    if (!hasCandles) return;
    applyWebTimeRange(activeDateRange, customDateValue);
  }, [activeDateRange, applyWebTimeRange, chartTimeframe, customDateValue, hasCandles]);

  // Sends candle data to the chart. A full reload happens on first load, after a symbol,
  // timeframe, type or color change, or when history was corrected. Normal live price changes only
  // update the last bar, which is much cheaper.
  // Sync canonical candle data. Full `setData` is reserved for first load,
  // context changes, and history corrections; normal live ticks use
  // Lightweight Charts' incremental update path.
  useEffect(() => {
    // No price series yet (the chart is still being built): wait.
    if (!seriesRef.current) {
      return;
    }

    // Name of the current data context. A different name means a full reload is needed.
    const sig = `${chartSymbol}-${chartTimeframe}-${isDark}-${chartType}-${chartColorsSignature}`;
    const safeCandles = sanitizedCandles;

    // Renko only: the brick size, and all bricks built from the full history.
    const renkoBrickSize = chartType === 'renko'
      ? resolveCachedRenkoBrickSize(safeCandles)
      : undefined;

    // Renko is path-dependent: one source-candle update can complete several
    // boxes. Diff the rendered bricks, not only the canonical candle list.
    const renkoMappedData = chartType === 'renko'
      ? mapWebChartData(safeCandles, chartType, resolvedChartColors, renkoBrickSize)
      : null;

    // A short summary of what the chart showed before and what it should show now, plus the
    // current view range (needed for the area chart check further down).
    const previousSnapshot = renderedSeriesSnapshotRef.current;
    const previousVisibleLogicalRange = chartRef.current
      ?.timeScale()
      .getVisibleLogicalRange() ?? null;

    const nextSnapshot = buildChartSeriesSnapshot(
      (renkoMappedData ?? safeCandles) as typeof safeCandles,
    );

    // Choose how to update: full reload when the context changed or all candles disappeared;
    // otherwise compare old and new summaries to pick "nothing", "update last bar" or "full
    // reload".
    const contextChanged = dataSignatureRef.current !== sig;
    const updateMode = contextChanged || (safeCandles.length === 0 && renderedSeriesSnapshotRef.current.length > 0)
      ? 'full_reload'
      : getChartSeriesUpdateMode(renderedSeriesSnapshotRef.current, nextSnapshot);

    // Nothing changed: skip.
    if (updateMode === 'noop') {
      return;
    }

    try {
      // Full reload: replace all price data, and all volume bars (the newest bar is stronger).
      if (safeCandles.length === 0 || updateMode === 'full_reload') {
        const mappedData = renkoMappedData
          ?? mapWebChartData(safeCandles, chartType, resolvedChartColors);
        seriesRef.current.setData(mappedData as any);

        // Rebuild all volume bars using active tick/real volume settings.
        if (volumeSeriesRef.current) {
          const showVolumeNow = shouldShowChartVolume(chartDisplay, chartType);
          if (showVolumeNow) {
            const volumeCandles = (renkoMappedData ?? safeCandles) as typeof safeCandles;
            const volData = volumeCandles.map((item, index) =>
              buildVolumeDatum(item, resolvedChartColors, index === volumeCandles.length - 1, undefined, {
                volumeSettings: chartDisplay,
                chartType,
              }),
            );

            volumeSeriesRef.current.setData(volData as any);
            const lastVolPoint = volData[volData.length - 1];
            lastVolumePointRef.current =
              lastVolPoint && typeof lastVolPoint.value === 'number'
                ? { time: lastVolPoint.time, value: lastVolPoint.value }
                : null;
          } else {
            volumeSeriesRef.current.setData([] as any);
            lastVolumePointRef.current = null;
          }
        }
      } else {
        // Small update: only send the newest bar (or newest Renko brick) and its volume bar.
        const lastCandle = safeCandles[safeCandles.length - 1];
        const mappedTick = renkoMappedData
          ? renkoMappedData[renkoMappedData.length - 1]
          : mapWebChartTick(lastCandle, chartType, resolvedChartColors);

        // Nothing to send.
        if (!mappedTick) {
          return;
        }

        // Update or add the newest bar.
        seriesRef.current.update(mappedTick as any);

        // Update the newest volume bar incrementally when volume is enabled.
        if (volumeSeriesRef.current && shouldShowChartVolume(chartDisplay, chartType)) {
          const volumePoint = buildVolumeDatum(
            (renkoMappedData ? mappedTick : lastCandle) as typeof lastCandle,
            resolvedChartColors,
            true,
            undefined,
            {
              volumeSettings: chartDisplay,
              chartType,
            },
          );

          volumeSeriesRef.current.update(volumePoint as any);
          lastVolumePointRef.current =
            typeof volumePoint.value === 'number'
              ? { time: volumePoint.time, value: volumePoint.value }
              : null;
        }
      }

      // Area chart: show the newest bars on first load, after a context change, or when older
      // history arrived and the user has not moved the view.
      if (
        chartType === 'area'
        && safeCandles.length > 0
        && chartRef.current
        && (
          contextChanged
          || previousSnapshot.length === 0
          || shouldExpandUntouchedWebAreaViewport({
            previousLength: previousSnapshot.length,
            nextLength: nextSnapshot.length,
            previousFirstTime: previousSnapshot.firstTime,
            nextFirstTime: nextSnapshot.firstTime,
            previousRange: previousVisibleLogicalRange,
            visibleBarTarget: areaVisibleBarTarget,
          })
        )
      ) {
        // Scroll the area chart to show the newest bars.
        applyWebAreaRecentViewport(
          chartRef.current,
          safeCandles.length,
          areaVisibleBarTarget,
        );
      }

      // Remember what was sent, so the next run can compare.
      dataSignatureRef.current = sig;
      renderedSeriesSnapshotRef.current = nextSnapshot;
      lastCandleLengthRef.current = safeCandles.length;
      lastRenderedCandleSignatureRef.current = getLastCandleSignature(safeCandles);
    } catch (e) {
      // Chart might be disposed.
    }
  }, [
    sanitizedCandles,
    isDark,
    chartSymbol,
    chartTimeframe,
    chartType,
    chartColorsSignature,
    areaVisibleBarTarget,
    resolvedChartColors,
    resolveCachedRenkoBrickSize,
  ]);

  // Open positions, and a box for the price lines currently drawn on the chart.
  const positions = usePositionsState((s) => s.positions);
  const positionLinesRef = useRef<any[]>([]);

  // Strictly obey the user's "Show Ask line" preference (MT5 parity). Turning Ask
  // price line OFF always hides it even when holding open SELL positions.
  const showAskPriceLineEffective = chartDisplay.showAskPriceLine;

  // Bid and ask for the overlay: live prices when there is a live feed, otherwise the last close
  // price.
  const { bid: chartBid, ask: chartAsk } = useMemo(
    () =>
      resolveChartTradeButtonQuote({
        liveBid: hasLiveChartQuote ? chartLiveQuote?.bid : undefined,
        liveAsk: hasLiveChartQuote ? chartLiveQuote?.ask : undefined,
        fallbackBid: chartMetaLastCandle?.close,
        fallbackAsk: chartMetaLastCandle?.close,
      }),
    [chartLiveQuote?.ask, chartLiveQuote?.bid, chartMetaLastCandle?.close, hasLiveChartQuote],
  );

  // Only real positive prices are used; otherwise "no price".
  const overlayLiveBid = useMemo(
    () =>
      Number.isFinite(chartBid) && chartBid > 0
        ? chartBid
        : null,
    [chartBid],
  );

  // Same for the ask price.
  const overlayLiveAsk = useMemo(
    () =>
      Number.isFinite(chartAsk) && chartAsk > 0
        ? chartAsk
        : null,
    [chartAsk],
  );

  // Everything drawn on top of the price series: price lines (positions, SL / TP, pending orders,
  // alerts, live price) and markers (trade arrows). Built by the shared overlay builder.
  const overlayPayload = useMemo(
    () => {
      // Saved settings are not loaded yet: draw nothing, so hidden items never flash on screen.
      if (!preferencesHydrated) {
        return { priceLines: [], markers: [], tradeHistorySegments: [] };
      }

      // Inputs: symbol, candles, positions, pending orders, closed positions, deals, alerts,
      // colors, live prices (only when there is a live feed), account values and the "show on
      // chart" switches.
      const nextPayload = buildChartOverlayPayload({
        chartSymbol,
        candles: sanitizedCandles,
        positions,
        orders,
        closedPositions,
        deals: chartDeals,
        alerts,
        colors: resolvedChartColors,
        sellColor: RED,
        liveBid: hasLiveChartQuote ? overlayLiveBid : null,
        liveAsk: hasLiveChartQuote ? overlayLiveAsk : null,
        liveQuote: hasLiveChartQuote ? chartLiveQuote : undefined,
        liveAccount: overlayAccountMetrics,
        accountCurrency: accountSummary?.currency,
        showOnChart: chartShowOnChart,
        showTradeHistory: chartDisplay.showTradeHistory,
        chartTimeframe,
        activeTool,
      });

      // Optional MT5-style solid 1px Ask line (the buy price), when the user turned it on and a
      // live ask exists (no floating "ASK @" text over the candles).
      if (showAskPriceLineEffective && hasLiveChartQuote && overlayLiveAsk !== null && overlayLiveAsk > 0) {
        nextPayload.priceLines = [...nextPayload.priceLines, {
          id: 'live-ask',
          price: overlayLiveAsk,
          color: resolvedChartColors.candlesDowntrend || '#EF5350',
          lineWidth: 1,
          lineStyle: 0,
          axisLabelVisible: false,
          title: '',
        }];
      }

      // Renko bricks do not have real candle times, so markers cannot be placed; keep only the
      // lines.
      // Canonical candle-time markers cannot be attached safely to synthetic
      // Renko brick times, so keep price lines but omit those markers.
      return chartType === 'renko'
        ? { ...nextPayload, markers: [], tradeHistorySegments: [] }
        : nextPayload;
    },

    // Rebuild the overlay when any of these inputs change.
    [
      preferencesHydrated,
      chartSymbol,
      sanitizedCandles,
      positions,
      orders,
      closedPositions,
      chartDeals,
      alerts,
      resolvedChartColors,
      RED,
      chartLiveQuote,
      hasLiveChartQuote,
      overlayLiveBid,
      overlayLiveAsk,
      overlayAccountMetrics,
      accountSummary?.currency,
      chartShowOnChart,
      chartDisplay.showTradeHistory,
      chartDisplay.showAskPriceLine,
      showAskPriceLineEffective,
      chartTimeframe,
      chartType,
      activeTool,
    ],
  );

  // The overlay as text, so it is only redrawn when something really changed.
  const overlayPayloadSignature = useMemo(() => JSON.stringify(overlayPayload), [overlayPayload]);

  // Draws the overlay on the price series: remove the old lines and markers, then add the new
  // ones. It also runs again when the series was rebuilt or a redraw was requested.
  useEffect(() => {
    // No series yet: nothing to draw on.
    if (!seriesRef.current) return;

    // Remove all old price lines and the old markers.
    positionLinesRef.current.forEach((line) => {
      try { seriesRef.current.removePriceLine(line); } catch (e) { }
    });

    positionLinesRef.current = [];

    try { overlayMarkersRef.current?.detach(); } catch (e) { }
    overlayMarkersRef.current = null;

    // Add each horizontal price line. Errors are logged and do not stop the other lines.
    overlayPayload.priceLines.forEach((line) => {
      try {
        positionLinesRef.current.push(
          seriesRef.current.createPriceLine({
            price: line.price,
            color: line.color,
            lineWidth: line.lineWidth,
            lineStyle: line.lineStyle,
            axisLabelVisible: line.axisLabelVisible,
            title: line.title,
          }),
        );
      } catch (e) {
        console.error('[ChartOverlay] Error creating overlay line:', e);
      }
    });

    // Separate trade-history execution arrows (drawn on canvas with pinpoint anchors & solid connectors)
    // from library markers (patterns/alerts).
    const isTradeArrow = (marker: any) =>
      Boolean(
        marker &&
        typeof marker.id === 'string' &&
        marker.id.startsWith('trade-history-') &&
        (marker.shape === 'arrowUp' || marker.shape === 'arrowDown'),
      );
    const nativeMarkers = overlayPayload.markers.filter((marker) => !isTradeArrow(marker));
    const tradeArrowMarkers = overlayPayload.markers.filter((marker) => isTradeArrow(marker));

    // Attach/update canvas primitive for solid trade connectors + filled institutional execution arrows.
    const activeSeries = seriesRef.current;
    const activeChart = chartRef.current;
    if (activeSeries && activeChart && typeof activeSeries.attachPrimitive === 'function') {
      if (
        tradeHistoryPrimitiveRef.current &&
        tradeHistoryPrimitiveRef.current.series !== activeSeries
      ) {
        try {
          tradeHistoryPrimitiveRef.current.series.detachPrimitive(
            tradeHistoryPrimitiveRef.current.primitive,
          );
        } catch (e) { }
        tradeHistoryPrimitiveRef.current = null;
      }

      if (!tradeHistoryPrimitiveRef.current) {
        const holder = {
          series: activeSeries,
          primitive: null as any,
          requestUpdate: null as (() => void) | null,
          payload: {
            markers: tradeArrowMarkers,
            tradeHistorySegments: overlayPayload.tradeHistorySegments ?? [],
            isDark,
          },
        };
        const paneView = {
          zOrder: () => 'top' as const,
          renderer: () => ({
            draw: (target: any) => {
              if (!target || typeof target.useBitmapCoordinateSpace !== 'function') return;
              const chartApi = chartRef.current;
              const seriesApi = seriesRef.current;
              if (!chartApi || !seriesApi) return;
              const timeScale = chartApi.timeScale();
              const { markers: drawArrows, tradeHistorySegments: drawSegments, isDark: darkBg } = holder.payload;
              if (drawSegments.length === 0 && drawArrows.length === 0) return;

              target.useBitmapCoordinateSpace((scope: any) => {
                const ctx = scope?.context;
                if (!ctx) return;
                const hpr = scope.horizontalPixelRatio || 1;
                const vpr = scope.verticalPixelRatio || 1;
                const spacing = Number(timeScale.options()?.barSpacing) || 9;
                const h = Math.max(10, Math.min(16, Math.round(spacing * 0.45 + 9)));
                const w = Math.max(9, Math.round(h * 0.88));
                const stroke = h >= 14 ? 1.4 : 1.15;

                ctx.save();
                try {
                  const dashPx = Math.max(2, Math.round(4 * hpr));
                  const gapPx = Math.max(2, Math.round(4 * hpr));
                  ctx.setLineDash([dashPx, gapPx]);
                  const drawnSegments: RenderedTradeHistorySegmentBounds[] = [];
                  for (let i = drawSegments.length - 1; i >= 0; i -= 1) {
                    const segment = drawSegments[i];
                    const fromX = timeScale.timeToCoordinate(segment.fromTime as any);
                    const toX = timeScale.timeToCoordinate(segment.toTime as any);
                    const fromY = seriesApi.priceToCoordinate(segment.fromPrice);
                    const toY = seriesApi.priceToCoordinate(segment.toPrice);
                    if (fromX == null || toX == null || fromY == null || toY == null) continue;
                    const color = segment.color || '#2962FF';
                    const bounds: RenderedTradeHistorySegmentBounds = {
                      fromX,
                      fromY,
                      toX,
                      toY,
                      color,
                    };
                    if (isOverlappingTradeHistorySegment(bounds, drawnSegments)) continue;
                    drawnSegments.push(bounds);
                    const lw = Math.max(0.4, Math.min(4, Number(segment.lineWidth) || 0.55));
                    const x1 = fromX * hpr;
                    const y1 = fromY * vpr;
                    const x2 = toX * hpr;
                    const y2 = toY * vpr;

                    ctx.beginPath();
                    ctx.strokeStyle = color;
                    ctx.globalAlpha = 0.9;
                    ctx.lineWidth = Math.max(0.85, lw * vpr);
                    ctx.lineCap = 'butt';
                    ctx.moveTo(x1, y1);
                    ctx.lineTo(x2, y2);
                    ctx.stroke();
                  }

                  ctx.setLineDash([]);
                  const drawnArrows: RenderedTradeHistoryArrowPoint[] = [];
                  for (let m = drawArrows.length - 1; m >= 0; m -= 1) {
                    const marker = drawArrows[m];
                    const arrowX = timeScale.timeToCoordinate(marker.time as any);
                    const arrowY = seriesApi.priceToCoordinate(marker.price);
                    if (arrowX == null || arrowY == null) continue;
                    const dir = marker.shape === 'arrowUp' ? 1 : -1;
                    const color = marker.color || '#2962FF';
                    const arrowPoint: RenderedTradeHistoryArrowPoint = {
                      x: arrowX,
                      y: arrowY,
                      shape: marker.shape || 'arrowUp',
                      color,
                    };
                    if (isOverlappingTradeHistoryArrow(arrowPoint, drawnArrows)) continue;
                    drawnArrows.push(arrowPoint);
                    const tipX = Math.round(arrowX * hpr);
                    const tipY = Math.round(arrowY * vpr);
                    const headY = tipY + dir * Math.round(h * 0.54 * vpr);
                    const baseY = tipY + dir * Math.round(h * vpr);
                    const halfW = Math.max(3, Math.round(w * 0.48 * hpr));
                    const stemHalfW = Math.max(1.5, Math.round(w * 0.21 * hpr));

                    ctx.beginPath();
                    ctx.moveTo(tipX, tipY);
                    ctx.lineTo(tipX - halfW, headY);
                    ctx.lineTo(tipX - stemHalfW, headY);
                    ctx.lineTo(tipX - stemHalfW, baseY);
                    ctx.lineTo(tipX + stemHalfW, baseY);
                    ctx.lineTo(tipX + stemHalfW, headY);
                    ctx.lineTo(tipX + halfW, headY);
                    ctx.closePath();
                    ctx.globalAlpha = 1;
                    ctx.strokeStyle = '#FFFFFF';
                    ctx.lineWidth = Math.max(1.6, stroke * 2 * hpr);
                    ctx.lineJoin = 'round';
                    ctx.miterLimit = 2;
                    ctx.stroke();
                    ctx.fillStyle = color;
                    ctx.fill();
                  }
                } finally {
                  ctx.restore();
                }
              });
            },
          }),
        };
        const primitive = {
          attached: (param: any) => {
            holder.requestUpdate = typeof param?.requestUpdate === 'function' ? param.requestUpdate : null;
          },
          detached: () => {
            holder.requestUpdate = null;
          },
          updateAllViews: () => {},
          paneViews: () => [paneView],
        };
        holder.primitive = primitive;
        try {
          activeSeries.attachPrimitive(primitive);
          tradeHistoryPrimitiveRef.current = holder;
        } catch (e) { }
      } else {
        tradeHistoryPrimitiveRef.current.payload = {
          markers: tradeArrowMarkers,
          tradeHistorySegments: overlayPayload.tradeHistorySegments ?? [],
          isDark,
        };
      }
      try { tradeHistoryPrimitiveRef.current?.requestUpdate?.(); } catch (e) { }
    }

    // Add non-trade-history markers (patterns/alerts) via LWC series markers.
    if (nativeMarkers.length > 0) {
      try {
        overlayMarkersRef.current = createSeriesMarkers(
          seriesRef.current as any,
          nativeMarkers as any,
        ) as any;
      } catch (e) {
        console.error('[ChartOverlay] Error creating overlay markers:', e);
      }
    }
  }, [isDark, overlayPayloadSignature, overlayRevision, overlaySyncRevision]);

  const CHART_HEIGHT = chartLayout.height;

  // The chart area got a new size: remember it and resize the chart.
  const handleLayout = (e: LayoutChangeEvent) => {
    setChartLayout({
      width: e.nativeEvent.layout.width,
      height: e.nativeEvent.layout.height,
    });

    if (chartRef.current && chartContainerRef.current) {
      chartRef.current.applyOptions(getSafeChartDimensions(e.nativeEvent.layout.width - 4, e.nativeEvent.layout.height - 8));
    }
  };

  // After switching fullscreen on or off, resize the chart shortly after the layout has settled.
  useEffect(() => {
    if (chartRef.current && chartContainerRef.current) {
      setTimeout(() => {
        if (chartRef.current && chartContainerRef.current) {
          chartRef.current.applyOptions(getContainerChartDimensions(chartContainerRef.current));
        }
      }, 50);
    }
  }, [isChartExpanded]);

  // Header details of the symbol: name without slashes, flags, full name, group (FOREX, METAL...)
  // and logo.
  const displaySymbol = chartSymbol.replace(/\//g, '');
  const symbolFlags = SYMBOL_FLAGS[baseSymbol] ?? null;
  const symbolName = resolveChartSymbolFullName(chartSymbol);
  const symbolCategory = resolveChartSymbolCategory(chartSymbol);
  const symbolLogo = SYMBOL_LOGOS[baseSymbol] ?? null;

  // Three evenly spaced time labels taken from the candles, with their position in percent.
  // Dynamic X-axis labels from actual candle timestamps
  const xAxisLabels = useMemo(() => {
    if (chartCandles.length === 0) return [];
    const labelCount = 3;
    const labels: { text: string; position: `${number}%` }[] = [];

    // Take candles at 1/4, 2/4 and 3/4 of the list and turn their times into labels.
    for (let i = 0; i < labelCount; i++) {
      const idx = Math.floor((chartCandles.length / (labelCount + 1)) * (i + 1));
      const candle = chartCandles[Math.min(idx, chartCandles.length - 1)];
      if (candle && candle.time) {
        labels.push({
          text: formatXLabel(candle.time, chartTimeframe),
          position: `${Math.round(((idx + 0.5) / chartCandles.length) * 100)}%`,
        });
      }
    }

    return labels;
  }, [chartCandles, chartTimeframe]);

  return (
    // The page. In fullscreen mode the header is hidden.
    <Screen style={styles.screen}>
      {!isChartExpanded && (
        // Header, row 1: the title "Chart" in the middle (the menu button comes from the app
        // layout).
        <View style={styles.headerWrapper}>
          {/* Row 1: Account Badge (hamburger is global from _layout.tsx) */}
          <View style={styles.topBar}>
            <View style={{ width: 40 }} />
            <View style={{ flex: 1 }} />
            <View style={styles.headerTitleContainer}>
              <Text style={styles.headerTitleText}>Chart</Text>
            </View>
            <View style={{ flex: 1 }} />
            <View style={{ width: 40 }} />
          </View>

          {/* Header, row 2: symbol on the left, live price on the right. */}
          {/* Row 2: Symbol | Price | Balance */}
          <View style={styles.compactHeader}>
            {/* Symbol name with its group badge and full name. Tapping it opens the symbol list. */}
            {/* Left: Symbol Info */}
            <Pressable
              style={styles.symbolSection}
              onPressIn={handleOpenSymbolPicker}
              unstable_pressDelay={0}
            >
              <View>
                {/* Symbol name, its group badge (only when known) and a small down arrow. */}
                <View style={styles.symbolNameRow}>
                  <Text style={[styles.symbolText, { opacity: 0.9 }]}>{displaySymbol}</Text>
                  {symbolCategory ? (
                    <View style={styles.fxBadge}>
                      <Text style={styles.fxBadgeText}>{symbolCategory}</Text>
                    </View>
                  ) : null}
                  <Ionicons name="chevron-down" size={12} color={TEXT_MUTED} />
                </View>

                {/* Full symbol name, for example "Euro / US Dollar". */}
                <Text style={styles.symbolSubText}>{symbolName}</Text>
              </View>
            </Pressable>

            {/* Live price (its own small component so price changes do not redraw the whole
                screen). */}

            {/* Right: Balance + Price + P/L */}
            <View style={styles.rightSection}>
              <LivePriceHeader symbol={chartSymbol} styles={styles} displayDecimals={displayDecimals} priceSource={priceSource} candles={sanitizedCandles} active={isScreenFocused} />
            </View>
          </View>
        </View>
      )}

      {/* Main body: toolbar, drawing toolbar and the chart. */}
      <View style={styles.card}>

        <View style={styles.chartContainer}>
          {/* Toolbar above the chart. It scrolls sideways when the window is narrow. Each button
              reacts on touch-down for speed. */}

          {/* Top Integrated Toolbar (TradingView Exact Style) */}
          <View style={styles.chartTopToolbar}>
            <ScrollView
              keyboardShouldPersistTaps="always" horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}
              contentContainerStyle={styles.toolbarScrollContent}>
              <View style={styles.toolbarButtonRow}>
                {/* 1: Symbol & Add */}
                <View style={styles.toolbarLeadingGroup}>
                  {/* Symbol name and a plus button; both open the symbol list. */}
                  <Pressable style={styles.toolbarSymbolButton} onPressIn={handleOpenSymbolPicker} hitSlop={8} unstable_pressDelay={0}>
                    <Text style={{ fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, color: isDark ? '#D1D4DC' : '#131722' }}>{displaySymbol}</Text>
                  </Pressable>
                  <Pressable style={styles.toolbarIconButton} onPressIn={handleOpenSymbolPicker} unstable_pressDelay={0}>
                    <Ionicons name="add-outline" size={16} color={toolbarNeutralIconColor} />
                  </Pressable>
                </View>

                <View style={styles.toolbarSeparator} />

                {/* Current timeframe; opens the timeframe list. */}
                {/* 3: Timeframe */}
                <Pressable style={styles.toolbarTimeframeButton} onPressIn={() => runImmediateAction('chart.web.timeframePicker.open', () => setTfOpen(true))} hitSlop={8} unstable_pressDelay={0}>
                  <Text style={{ fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, color: isDark ? '#D1D4DC' : '#131722' }}>{chartTimeframe.toUpperCase()}</Text>
                </Pressable>

                <View style={styles.toolbarSeparator} />

                {/* Chart type menu (candles, line, area...). */}
                {/* 4: Candles Type */}
                <Pressable style={styles.toolbarIconButton} onPressIn={() => runImmediateAction('chart.web.chartType.open', () => setShowChartTypeMenu(true))} unstable_pressDelay={0}>
                  <TvCandles color={isDark ? '#D1D4DC' : '#131722'} />
                </Pressable>

                <View style={styles.toolbarSeparator} />

                {/* Templates menu. */}
                {/* 6: Grid/Templates */}
                <Pressable style={styles.toolbarIconButton} onPressIn={() => runImmediateAction('chart.web.templates.open', () => setShowTemplatesMenu(true))} unstable_pressDelay={0}>
                  <TvGrid4 color={isDark ? '#D1D4DC' : '#131722'} />
                </Pressable>

                <View style={styles.toolbarSeparator} />

                {/* Fullscreen on / off. */}
                {/* 7: Expand */}
                <Pressable style={styles.toolbarIconButton} onPressIn={() => runImmediateAction('chart.web.expand.toggle', () => setIsChartExpanded(!isChartExpanded))} hitSlop={8} unstable_pressDelay={0}>
                  <Ionicons name={isChartExpanded ? "contract-outline" : "expand-outline"} size={16} color={toolbarFullscreenIconColor} />
                </Pressable>

                <View style={styles.toolbarSeparator} />

                {/* More menu. */}
                {/* 8: More */}
                <Pressable style={styles.toolbarIconButton} onPressIn={() => runImmediateAction('chart.web.moreMenu.open', () => setShowMoreMenu(true))} hitSlop={8} unstable_pressDelay={0}>
                  <Ionicons name="ellipsis-vertical" size={16} color={toolbarNeutralIconColor} />
                </Pressable>
              </View>
            </ScrollView>
          </View>

          {/* Row with the drawing toolbar on the left and the chart on the right. */}
          <View style={{ flex: 1, flexDirection: 'row' }}>
            {/* Left drawing toolbar: always shown in fullscreen, otherwise only when opened (then
                it floats over the chart). Each tool is wrapped in a web element with a title, so
                the browser shows the tool name when the mouse rests on it. Choosing a tool tells
                the drawing tools manager and closes the floating toolbar. */}
            {(isChartExpanded || showDrawingToolbar) && (
              <ScrollView
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                style={[styles.leftToolbar, !isChartExpanded && styles.leftToolbarOverlay]}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.leftToolbarContent}
              >
                {/* Crosshair: the normal pointer, no drawing. */}
                <div title="Crosshair" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'crosshair' && styles.toolIconActive]} onPress={() => { setActiveTool('crosshair'); drawingToolsRef.current?.setActiveTool('crosshair'); setShowDrawingToolbar(false); }}><TvCrosshair color={activeTool === 'crosshair' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>

                {/* Drawing tools: trend line, Fibonacci levels, text, and a long position
                    (prediction) box. */}
                <div title="Trend Line" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'trendline' && styles.toolIconActive]} onPress={() => { setActiveTool('trendline'); drawingToolsRef.current?.setActiveTool('trendline'); setShowDrawingToolbar(false); }}><TvTrendLine color={activeTool === 'trendline' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>
                <div title="Fib Retracement" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'fib' && styles.toolIconActive]} onPress={() => { setActiveTool('fib'); drawingToolsRef.current?.setActiveTool('fib'); setShowDrawingToolbar(false); }}><TvFib color={activeTool === 'fib' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>

                {/* Text tool. */}
                <div title="Text" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'text' && styles.toolIconActive]} onPress={() => { setActiveTool('text'); drawingToolsRef.current?.setActiveTool('text'); setShowDrawingToolbar(false); }}><TvText color={activeTool === 'text' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>

                {/* Long position box (shows entry, target and stop on the chart). */}
                <div title="Long Position" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'prediction' && styles.toolIconActive]} onPress={() => { setActiveTool('prediction'); drawingToolsRef.current?.setActiveTool('prediction'); setShowDrawingToolbar(false); }}><TvPrediction color={activeTool === 'prediction' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>
                <View style={styles.toolSeparator} />

                {/* Measure and zoom tools. */}
                <div title="Measure" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'measure' && styles.toolIconActive]} onPress={() => { setActiveTool('measure'); drawingToolsRef.current?.setActiveTool('measure'); setShowDrawingToolbar(false); }}><TvMeasure color={activeTool === 'measure' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>
                <div title="Zoom In" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'zoom' && styles.toolIconActive]} onPress={() => { setActiveTool('zoom'); drawingToolsRef.current?.setActiveTool('zoom'); setShowDrawingToolbar(false); }}><TvZoom color={activeTool === 'zoom' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>
                <View style={styles.toolSeparator} />

                {/* Modes: stay in drawing mode, lock all drawings, hide all drawings. */}
                <div title="Stay in Drawing Mode" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'stay_in_drawing_mode' && styles.toolIconActive]} onPress={() => { setActiveTool('stay_in_drawing_mode'); drawingToolsRef.current?.setActiveTool('stay_in_drawing_mode'); setShowDrawingToolbar(false); }}><TvStayInDrawingMode color={activeTool === 'stay_in_drawing_mode' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>

                {/* Lock all drawings so they cannot be moved. */}
                <div title="Lock All Drawings" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'lock' && styles.toolIconActive]} onPress={() => { setActiveTool('lock'); drawingToolsRef.current?.setActiveTool('lock'); setShowDrawingToolbar(false); }}><TvLock color={activeTool === 'lock' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>

                {/* Hide all drawings. */}
                <div title="Hide All Drawings" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable style={[styles.toolIcon, activeTool === 'hide' && styles.toolIconActive]} onPress={() => { setActiveTool('hide'); drawingToolsRef.current?.setActiveTool('hide'); setShowDrawingToolbar(false); }}><TvHide color={activeTool === 'hide' ? BLUE : TEXT_MUTED} /></Pressable>
                </div>
                <View style={styles.toolSeparator} />

                {/* Delete all drawings and go back to the crosshair. Re-instantiate DrawingToolsManager
                    afterward because its removeAllDrawings() detaches the Rectangle tool's chart/series listeners. */}
                <div title="Remove Drawings" style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                  <Pressable
                    style={[styles.toolIcon]}
                    onPress={() => {
                      drawingToolsRef.current?.removeAllDrawings();
                      if (chartRef.current && seriesRef.current) {
                        try { drawingToolsRef.current?.remove(); } catch (_e) { }
                        drawingToolsRef.current = new DrawingToolsManager(chartRef.current, seriesRef.current as any);
                      }
                      setActiveTool('crosshair');
                    }}
                  >
                    <TvTrash color={TEXT_MUTED} />
                  </Pressable>
                </div>
              </ScrollView>
            )}

            {/* The chart area. Its size changes are passed to the chart. */}
            <View style={{ flex: 1, position: 'relative' }} onLayout={handleLayout}>
              {/* Hides the small library logo that Lightweight Charts adds to the chart. */}
              <style>{`#tv-attr-logo { display: none !important; }`}</style>

              {/* O / H / L / C values at the top left. Touches pass through to the chart. */}
              {showChartMetaRow && (
                <View pointerEvents="none" style={styles.chartMetaOverlay}>
                  <View style={styles.chartMetaOhlc}>
                    {/* One pair per value: the letter and the value in its color. */}
                    {chartMetaItems.map((item) => (
                      <View key={item.label} style={styles.chartMetaPair}>
                        <Text style={styles.chartMetaLabel}>{item.label}</Text>
                        <Text
                          style={[
                            styles.chartMetaValue,
                            { color: item.color },
                          ]}
                        >
                          {item.value}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {/* Loading spinner over the chart. */}
              {/* Loading Spinner */}
              {isLoading && (
                <View style={styles.chartOverlay}>
                  <ActivityIndicator size="large" color={BLUE} />
                  <Text style={styles.overlayText}>Loading chart data...</Text>
                </View>
              )}

              {/* Error message when the candles could not be loaded, with Retry and Select Symbol
                  buttons. */}

              {/* Error / Retry */}
              {isError && !isLoading && (
                <View style={styles.chartOverlay}>
                  <Ionicons name="cloud-offline-outline" size={36} color={TEXT_MUTED} />
                  <Text style={styles.overlayText}>Unable to load chart</Text>
                  <Text style={styles.overlaySubText}>{chartDataError ?? 'Waiting for market data connection...'}</Text>
                  <View style={styles.overlayActions}>
                    {/* Retry: load the candles again. */}
                    <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={refreshChartHistory}>
                      <Text style={styles.overlayActionText}>Retry</Text>
                    </Pressable>

                    {/* Select Symbol: open the symbol list to try another symbol. */}
                    <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={handleOpenSymbolPicker}>
                      <Text style={styles.overlayActionText}>Select Symbol</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {/* Message when nothing arrived and nothing is loading, with the same two buttons. */}
              {isNoMarketData && (
                <View style={styles.chartOverlay}>
                  <Ionicons name="analytics-outline" size={36} color={TEXT_MUTED} />
                  <Text style={styles.overlayText}>No market data available</Text>
                  <Text style={styles.overlaySubText}>Waiting for backend candle data...</Text>
                  <View style={styles.overlayActions}>
                    {/* Retry and Select Symbol, as above. */}
                    <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={refreshChartHistory}>
                      <Text style={styles.overlayActionText}>Retry</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={handleOpenSymbolPicker}>
                      <Text style={styles.overlayActionText}>Select Symbol</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {/* The plain web element that Lightweight Charts draws the chart into. It fills the
                  chart area. */}
              <div
                ref={chartContainerRef}
                style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }}
              />

              {/* Badge at the live price that counts down until the current candle closes. Shown
                  only when the live price line is on, candles exist, and the chart is not Renko. */}

              {/* A Renko brick closes at a price threshold, not a timeframe
                  boundary, so no truthful time countdown exists below price. */}
              <ChartCandleCountdownBadge
                active={isScreenFocused && chartType !== 'renko'}
                askColor={resolvedChartColors.candlesDowntrend || '#EF5350'}
                askPrice={showAskPriceLineEffective && hasLiveChartQuote && overlayLiveAsk !== null && overlayLiveAsk > 0 ? overlayLiveAsk : null}
                backgroundColor={resolvedChartColors.background || (isDark ? '#0D1117' : '#FFFFFF')}
                candle={sanitizedCandles.length > 0 ? sanitizedCandles[sanitizedCandles.length - 1] : null}
                chartContainerRef={chartContainerRef}
                chartRef={chartRef}
                displayDecimals={displayDecimals}
                downColor={resolvedChartColors.candlesDowntrend || '#EF5350'}
                seriesRef={seriesRef}
                timeframe={chartTimeframe}
                upColor={resolvedChartColors.candlesUptrend || '#2962FF'}
                visible={chartDisplay.showLivePriceLine && candlesAvailable && chartType !== 'renko'}
              />

              {/* Chart Overlay handled natively in lightweight charts or not needed right now */}




              {/* Small legend with the latest price and daily change. */}
              <LiveTvLegend symbol={chartSymbol} styles={styles} displayDecimals={displayDecimals} candles={sanitizedCandles} active={isScreenFocused} />

            </View>
          </View>

          {/* Bottom bar under the chart: quick time ranges on the left; date, clock and "auto" on
              the right. */}
          <View style={styles.tvBottomToolbar}>
            <View style={styles.tvRangesLeft}>
              {/* Browser drop-down list with quick time ranges (1 day ... 1 year). Picking one
                  moves the view. The hidden first option shows the name of the current range. */}
              <select
                value={['1d', '5d', '1m', '6m', '1y'].includes(activeDateRange) ? activeDateRange : 'auto'}
                onChange={(e) => handleRangePress(e.target.value as ChartTimeRange)}
                style={{
                  backgroundColor: 'transparent',
                  color: '#787B86',
                  border: 'none',
                  fontSize: FONT_SIZE.sm,
                  fontWeight: FONT_WEIGHT.regular,
                  fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
                  outline: 'none',
                  cursor: 'pointer',
                  paddingLeft: 4,
                }}
              >
                {/* The choices, with colors that match dark or light mode. */}
                <option value="auto" hidden style={{ backgroundColor: isDark ? '#121212' : '#FFFFFF', color: isDark ? '#FFFFFF' : '#0F172A' }}>{getChartTimeRangeLabel(activeDateRange)}</option>
                <option value="1d" style={{ backgroundColor: isDark ? '#121212' : '#FFFFFF', color: isDark ? '#FFFFFF' : '#0F172A' }}>1 Day</option>
                <option value="5d" style={{ backgroundColor: isDark ? '#121212' : '#FFFFFF', color: isDark ? '#FFFFFF' : '#0F172A' }}>5 Days</option>
                <option value="1m" style={{ backgroundColor: isDark ? '#121212' : '#FFFFFF', color: isDark ? '#FFFFFF' : '#0F172A' }}>1 Month</option>
                <option value="6m" style={{ backgroundColor: isDark ? '#121212' : '#FFFFFF', color: isDark ? '#FFFFFF' : '#0F172A' }}>6 Months</option>
                <option value="1y" style={{ backgroundColor: isDark ? '#121212' : '#FFFFFF', color: isDark ? '#FFFFFF' : '#0F172A' }}>1 Year</option>
              </select>
            </View>
            <View style={styles.tvRangesRight}>
              {/* "Date Range" button (or the chosen date). Clicking it opens the calendar. */}
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', marginRight: 8 }}>
                <div onClick={() => setShowCalendar(true)} style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
                  <Text style={styles.tvRangeDropdownText}>
                    {customDateValue ? customDateValue.toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'Date Range'}
                  </Text>
                  <Ionicons name="chevron-down" size={10} color="#787B86" style={{ marginLeft: 4 }} />
                </div>

                {/* The calendar. A picked day is turned into "YYYY-MM-DD" text and the chart shows
                    that date. */}

                {/* Custom Overlay */}
                <CustomDatePicker
                  visible={showCalendar}
                  onClose={() => setShowCalendar(false)}

                  // Turn the picked day into "YYYY-MM-DD" and use it like a date typed in a date
                  // field.
                  onSelectDate={(d: Date) => {
                    const yyyy = d.getFullYear();
                    const mm = String(d.getMonth() + 1).padStart(2, '0');
                    const dd = String(d.getDate()).padStart(2, '0');
                    handleCustomDateRange({ target: { value: `${yyyy}-${mm}-${dd}` } } as any);
                  }}
                  bg={isDark ? '#121212' : '#FFFFFF'}
                  text={isDark ? '#FFFFFF' : '#0F172A'}
                  accent={BLUE}
                  borderColor={isDark ? '#2A2E39' : '#E0E3EB'}
                />
              </div>

              {/* A ticking clock with a fixed time zone label. */}
              <LiveClock style={styles.tvRangeTimeText} suffix="(UTC+5:30)" />

              {/* "auto": go back to the automatic view (blue while it is active). */}
              <Pressable onPress={() => handleRangePress('auto')}>
                <Text style={[styles.tvRangeAutoText, activeDateRange === 'auto' && { color: BLUE }]}>auto</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Bottom trading area (hidden in fullscreen). */}
        {!isChartExpanded && (
          <View style={styles.bottomArea}>
            {/* Market sentiment: sell and buy percent as text, and a red / blue bar split by those
                percents. */}
            <View style={styles.sentimentLabelsRow}>
              <Text style={styles.sentimentLabelSell}>{sentiment.sellPct}% SELL</Text>
              <Text style={styles.sentimentLabelBuy}>{sentiment.buyPct}% BUY</Text>
            </View>
            <View style={styles.sentimentBarRow}>
              <View style={[styles.sentimentHalf, styles.sentimentSell, { flex: sentiment.sellPct }]} />
              <View style={[styles.sentimentHalf, styles.sentimentBuy, { flex: sentiment.buyPct }]} />
            </View>

            {/* Sell and Buy buttons with live prices. */}
            <LiveTradeButtons symbol={chartSymbol} styles={styles} displayDecimals={displayDecimals} lotSize={tradeVolume} seriesRef={seriesRef} createTradeReceipt={createTradeReceipt} active={isScreenFocused} isMarketClosed={isChartMarketClosed} marketClosedReason={chartMarketClosedReason} />

            {/* Volume (lot) box: minus button, typed value, plus button. A lot is the standard
                trade size unit; the steps follow the symbol's limits. */}
            <View style={styles.lotSelectorBar}>
              {/* Minus: one volume step down. */}
              <Pressable style={styles.lotStepperBtn} onPress={() => updateTradeVolume(incrementTradeVolume(tradeVolume, -1, tradeVolumeBounds))}>
                <Ionicons name="remove" size={18} color={T.textSub} />
              </Pressable>
              <Text style={styles.lotLabelText}>Lot:</Text>

              {/* Typed volume. Only number characters are kept while typing; the value is checked
                  and saved when the user leaves the box or presses done. */}
              <TextInput
                style={styles.lotInput}
                value={lotInput}
                onChangeText={(text) => setLotInput(sanitizeTradeVolumeDraft(text))}
                onBlur={commitLotDraft}
                onSubmitEditing={commitLotDraft}
                keyboardType="decimal-pad"
                returnKeyType="done"
                placeholder={formatTradeVolume(tradeVolume, tradeVolumeBounds)}
                placeholderTextColor={T.textMuted}
              />

              {/* Plus: one volume step up. */}
              <Pressable style={styles.lotStepperBtn} onPress={() => updateTradeVolume(incrementTradeVolume(tradeVolume, 1, tradeVolumeBounds))}>
                <Ionicons name="add" size={18} color={T.textSub} />
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {/* Timeframe list (a grid like in MT5). The current timeframe is marked. */}
      <ActionSheet
        visible={tfOpen}
        onClose={() => setTfOpen(false)}
        presentation="mt5TimeframeGrid"
        detent="auto"
        instantOpen
        actions={timeframes.map((tf) => ({ label: tf, selected: tf === chartTimeframe, onPress: () => handleTimeframeSelect(tf) }))}
      />

      {/* Symbol list with a search box. Each row shows the symbol and its full name. */}
      <ActionSheet
        visible={symbolPickerOpen}
        onClose={() => setSymbolPickerOpen(false)}
        title='Select Symbol'
        searchable={true}
        compactText
        detent='adaptive'
        instantOpen
        runActionAfterClose={false}

        // One row per symbol that the broker offers.
        actions={availableSymbols.map((sym) => ({
          label: sym,
          subtitle: resolveChartSymbolFullName(sym),
          onPress: () => handleSymbolSelect(sym),
        }))}
      />

      {/* Templates and layouts menu. Its items only close the menu for now. */}
      <ActionSheet
        visible={showTemplatesMenu}
        onClose={() => setShowTemplatesMenu(false)}
        title='Templates & Layouts'
        detent="adaptive"
        instantOpen
        actions={[
          { label: 'Save Indicator Template', onPress: () => setShowTemplatesMenu(false) },
          { label: 'Apply Default Template', onPress: () => setShowTemplatesMenu(false) },
          { label: 'Multi-Chart Layout', onPress: () => setShowTemplatesMenu(false) },
        ]}
      />

      {/* Chart type menu. Choosing an item saves the chart type in the user preferences. */}
      {/* Area and Renko use the same persisted chart-type selection flow as
          the original visual types; only their downstream rendering differs. */}
      <ActionSheet
        visible={showChartTypeMenu}
        onClose={() => setShowChartTypeMenu(false)}
        title='Chart Type'
        detent="auto"
        instantOpen
        presentation="mt5Plain"

        // The five chart types.
        actions={[
          { label: 'Candlestick', onPress: () => setChartVisualType('candles') },
          { label: 'Hollow Candles', onPress: () => setChartVisualType('hollow') },
          { label: 'Renko', onPress: () => setChartVisualType('renko') },
          { label: 'Line', onPress: () => setChartVisualType('line') },
          { label: 'Area', onPress: () => setChartVisualType('area') },
        ]}
      />

      {/* More menu ("Options"). */}
      <ActionSheet
        visible={showMoreMenu}
        onClose={() => setShowMoreMenu(false)}
        title='Options'
        detent="adaptive"
        instantOpen
        actions={[
          // Chart Preferences: close any deeper settings page and open the preferences layer over
          // the chart.
          {
            label: 'Chart Preferences',
            icon: <Ionicons name="options-outline" size={20} color={TEXT_MUTED} />,
            onPress: () => runImmediateAction('chart.web.settings.open', () => {
              setShowMoreMenu(false);
              hideChartConfigDestination();
              showChartSettingsHost();
            }),
          },

          // Trade execution sound toggle: mutes or restores Buy, Sell, and Close confirmation sounds.
          {
            label: tradeSoundsEnabled ? 'Mute Trade Sound' : 'Enable Trade Sound',
            icon: (
              <Ionicons
                name={tradeSoundsEnabled ? 'volume-mute-outline' : 'volume-high-outline'}
                size={20}
                color={TEXT_MUTED}
              />
            ),
            onPress: () => {
              setShowMoreMenu(false);
              setTradeSoundsEnabled(!tradeSoundsEnabled);
            },
          },

          // Open the analytics page for this symbol.
          {
            label: 'Analytics',
            icon: <Ionicons name="analytics-outline" size={20} color={TEXT_MUTED} />,
            onPress: () => { setShowMoreMenu(false); safeRouterPush(router, { pathname: '/chart/analytics', params: { symbol: chartSymbol } }); }
          },
        ]}
      />

      {/* Pop-up with trading signal details (closed until opened). */}
      <TradingSignalDetailsModal
        visible={showSignalDetails}
        onClose={() => setShowSignalDetails(false)}
        symbol={chartSymbol}
      />

      {/* Small cards that show the progress and result of orders placed from the Sell / Buy
          buttons. */}
      <ChartTradeReceiptStack
        controller={tradeReceiptController}
        isDark={isDark}
        buyColor={BLUE}
        sellColor={RED}
        topOffset={64}
        bottomOffset={160}
        pendingLabel="sent"
      />
    </Screen>
  );
}
