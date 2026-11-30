// =============================================================================
// FILE: SymbolDetailsScreen.tsx
//
// What this file does:
// The "Quote Details" screen — a focused live quote & quick execution hub.
// Opened when the user taps a symbol on Quotes and picks "Quote Details".
// Route: /quotes/details?symbol=XXX.
//
// What the user sees, top to bottom (zero duplication with Market Statistics or Properties):
// - A top bar with a back orb/arrow, "Quote Details" title, and Price Alert / Share actions.
// - A feed health banner when live prices have a problem.
// - Pure typographic instrument masthead: symbol, live/closed status, full name, spot price,
//   daily % change, and points moved today.
// - Monochrome Bid / Ask clickable execution card (SELL / BID & BUY / ASK) with live spread.
// - "Trade Now" (order ticket) and "Full Chart" (Chart tab) quick actions.
// - "More Information" drill-down links to:
//     • Market Statistics (/quotes/market-statistics) — real-time highs/lows, range & sentiment
//     • Properties (/quotes/properties) — broker contract specifications & trading sessions
// - Pop-up receipts for orders sent from this screen.
// =============================================================================

// Imports: a fast button (used under the name Pressable), icons, blur and gradient effects,
// navigation, React and React Native parts, live market data and order hooks, session and login
// helpers, price formatters, trade checks, launch controllers for this screen and for the order
// ticket, and the specification table.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, View, Platform } from 'react-native';

// Data: the quote type, live market data, theme and user settings, the logged-in session, orders,
// receipts, instrument details, account, alerts and daily candles.
import type { QuoteItem } from '../../../domain/tradingModels';
import { useMarketData } from '../../../query/websocket';
import { useLiveQuoteSnapshot } from '../useLiveQuotes';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { useUserPreferences } from '../../../state/userPreferences';
import {
  captureActiveBrokerSessionProvenance,
} from '../../../state/activeBrokerSession';
import { useTheme } from '../../../ui/theme/useTheme';
import { usePlaceOrderExecutor } from '../../../query/orders';
import { createMarketOrderIntentId } from '../../../api/orders/marketOrderInFlight';
import { ChartTradeReceiptStack } from '../../chart/components/ChartTradeReceiptStack';
import { OneClickRiskDisclaimerOverlay } from '../../chart/components/OneClickRiskDisclaimerOverlay';
import { useMarketTradeReceipts } from '../../trade/useMarketTradeReceipts';
import { useInstrumentMeta } from '../../../query/instruments';
import { useAlertsQuery } from '../../../query/alerts';
import { useLatestDailyCandle } from '../../../domain/candles/query/candles';

// Helpers: account number, price formatting, trade checks, error texts and navigation.
import { resolveTradingLogin, resolveTradingLoginString } from '../../../state/tradingLogin';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { formatBackendDailyChange } from '../../../utils/backendDailyChange';
import { splitFormattedChartTradePrice } from '../../chart/components/ChartTradeButtonsFeature/pricePresentation';
import { normalizeSymbol } from '../../../domain/symbols';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveSessionQuoteActionAvailability,
} from '../../../market/quoteIntegrity';
import { createFrontendTradingError } from '../../../api/tradingErrors';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../../utils/navigation';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../../utils/actionLatency';
import {
  prefetchChartSelectionHistory,
  prefetchOrderTicketData,
} from '../../../utils/navigationPrefetch';
import { useTranslation } from '../../../i18n/useTranslation';
import { dCol, getMeta, normalizeTradingSessions } from './instrumentMeta';
import { makeSymbolDetailsStyles } from './styles';

// Fast-open helpers: the light shell and launch controller for this screen, deferred loading, and
// the order ticket's launch controller.
import { QuoteInfoLaunchShell } from '../QuoteInfoLaunchShell';
import {
  beginQuoteInfoBackCover,
  completeQuoteInfoLaunch,
  hideQuoteInfoLaunch,
  markQuoteInfoLaunchCovered,
  prepareQuoteInfoLaunch,
  quoteInfoLaunchController,
  scheduleQuoteInfoBackCoverRemoval,
  scheduleQuoteInfoLaunchNavigation,
  showQuoteInfoLaunch,
} from '../quoteInfoLaunchController';
import {
  MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY,
  SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
  loadMarketStatisticsScreenRoute,
  loadSymbolPropertiesScreenRoute,
} from '../quotesRoutePreloads';
import { prefetchSymbolSpecification } from '../../specification/useSymbolSpecification';
import {
  preloadDeferredRouteModule,
  useDeferredRouteContentReady,
} from '../../../ui/components/DeferredRouteMount';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../../trade/orderTicketScreenPreload';
import {
  hideOrderTicketLaunch,
  prepareOrderTicketLaunch,
  scheduleOrderTicketLaunchNavigation,
  showOrderTicketLaunch,
} from '../../trade/orderTicketLaunchController';

// Other parts: frame timing, tab switching, the feed health banner, the login prompt, and trade timing.
import { scheduleAfterVisualFrame } from '../../../utils/afterVisualFrame';
import { showFastTabVisual } from '../../../ui/navigation/fastTabVisualController';
import { BrokerFeedHealthBanner } from '../../../market/BrokerFeedHealthBanner';
import { requestOrrnnDemoTradeAuth } from '../../trade/tradeAuthPrompt';
import { markTradeIntent } from '../../../utils/tradeIntent';
import { IosGlassSurface } from '../../../ui/components/IosGlassSurface';
import { splitIosTicketPrice } from '../../trade/OrderTicketIosLayout';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// When Full Chart is tapped, wait for one painted frame, but never longer than 34 ms.
// Matches the Quotes sheet's Chart handoff: prefer a real paint boundary, but
// never let a throttled Android frame hold a confirmed tap.
const FULL_CHART_REVEAL_FALLBACK_MS = 34;

// Strictly iOS-only institutional Quote Details (Properties) above-part UI; Android keeps its existing card layout.
const QUOTE_DETAILS_IOS_PREMIUM = Platform.OS === 'ios';

// Returns the first value that is a real number, or undefined.
const resolveDetailNumber = (...values: Array<number | null | undefined>) =>
  values.find((value): value is number => typeof value === 'number' && Number.isFinite(value));

// Price text for a positive price with exact instrument trailing-zero precision, otherwise "--".
const formatDetailPrice = (value: number | null | undefined, digits?: number) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? formatBackendPrice(value, '--', digits)
    : '--';

const formatCompactVolume = (volume?: number) => {
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume <= 0) return null;
  if (volume >= 1_000_000) return `${(volume / 1_000_000).toFixed(2)}M`;
  if (volume >= 1_000) return `${(volume / 1_000).toFixed(1)}K`;
  return volume.toLocaleString();
};

/**
 * The route component for /quotes/details. Until the real body may be shown it draws the light
 * launch shell; after that it draws the real screen. It also tells the launch controller when the
 * real screen is painted, when it is left, and when Back is tapped.
 */
export function SymbolDetailsScreen() {
  // True while this screen is the one on top (focused).
  const isScreenFocused = useIsFocused();

  // The launch controller's state. useSyncExternalStore = reads a value kept outside React and
  // redraws when it changes.
  const launchSnapshot = useSyncExternalStore(
    quoteInfoLaunchController.subscribe,
    quoteInfoLaunchController.getSnapshot,
    quoteInfoLaunchController.getSnapshot,
  );

  // True while the root launch shell for Quote Details is covering the screen.
  const launchCovers = launchSnapshot.visible
    && launchSnapshot.destination === 'details';

  // Becomes true (and stays true) once the screen has been focused.
  const deferredReady = useDeferredRouteContentReady(0, isScreenFocused);

  const bodyMountedRef = useRef(false);
  if (isScreenFocused && (deferredReady || launchCovers)) {
    bodyMountedRef.current = true;
  }

  // Whether to draw the real body.
  const contentReady = bodyMountedRef.current;

  // The symbol from the route address (BTCUSD if missing), cleaned. useMemo = remembers a value
  // until its inputs change.
  const { symbol: routeSymbol = 'BTCUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(() => normalizeSymbol(routeSymbol), [routeSymbol]);

  // Remembers whether the screen was focused before, and whether a Back tap is already running.
  const wasFocusedRef = useRef(false);
  const backNavigationStartedRef = useRef(false);

  // Talks to the launch controller when focus or readiness changes.
  useEffect(() => {
    if (isScreenFocused) {
      wasFocusedRef.current = true;
      backNavigationStartedRef.current = false;

      if (contentReady) {
        markQuoteInfoLaunchCovered('details');
      }

      return;
    }

    if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      if (!backNavigationStartedRef.current) {
        completeQuoteInfoLaunch('details');
      }
    }
  }, [contentReady, isScreenFocused]);

  // Back button. Re-covers with the launch shell, navigates back on the next painted frame, then clears the cover.
  const handleBack = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;

    const coverRevision = beginQuoteInfoBackCover('details', symbol);

    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/quotes');
      scheduleQuoteInfoBackCoverRemoval(coverRevision);
    });
  }, [symbol]);

  // Not ready yet: show the light shell. It only uses live prices while focused.
  if (!contentReady) {
    return (
      <QuoteInfoLaunchShell
        active={isScreenFocused}
        destination="details"
        symbol={symbol}
        onBack={handleBack}
        backLatencyLabel="quoteInfo.properties.initial.back"
      />
    );
  }

  // Ready: show the real screen.
  return <SymbolDetailsInteractiveContent onBack={handleBack} />;
}

/**
 * Props of the real screen: the Back action, an optional symbol (wins over the route address) and
 * an optional active flag (wins over the focus state).
 */
export type SymbolDetailsInteractiveContentProps = Readonly<{
  onBack: () => void;

  /** When set (launch host), wins over the route param. */
  symbol?: string;

  /**
   * Sidebar-style activity gate for pre-mounted launch hosts: warm while the
   * action sheet is open, then go fully live on the same tap turn as show().
   */
  active?: boolean;
}>;

/**
 * The real Quote Details screen. "active" (the focus state by default) turns live data on and off,
 * so the screen does no work while another screen is on top.
 */
export function SymbolDetailsInteractiveContent({
  onBack,
  symbol: symbolOverride,
  active: activeOverride,
}: SymbolDetailsInteractiveContentProps) {
  // Translation function for the texts.
  const { t } = useTranslation();

  // The symbol: the given one, else the one from the route address, cleaned.
  const { symbol: routeSymbol = 'BTCUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(
    () => normalizeSymbol(symbolOverride || routeSymbol),
    [routeSymbol, symbolOverride],
  );

  // Saved user settings: change the chart's symbol, the chart's timeframe, and whether one-click
  // trading is on.
  const setChartSymbol = useUserPreferences((s) => s.setChartSymbol);
  const chartTimeframe = useUserPreferences((s) => s.chartTimeframe);
  const oneClickAccepted = useUserPreferences((s) => s.oneClickAccepted);
  const setOneClickAccepted = useUserPreferences((s) => s.setOneClickAccepted);
  const setOneClickDisclaimerAccepted = useUserPreferences((s) => s.setOneClickDisclaimerAccepted);
  const [pendingOneClickSide, setPendingOneClickSide] = useState<'buy' | 'sell' | null>(null);

  // True when the user is not logged in (only browsing). Then trade taps ask the user to log in.
  const isPublicDemoTradePrompt = useUserPreferences(
    (state) => !state.isLoggedIn,
  );

  // Sends a market order. The receipt controller shows the small pop-up receipts for sent orders.
  const placeOrder = usePlaceOrderExecutor();
  const { controller: tradeReceiptController, createTradeReceipt } = useMarketTradeReceipts();

  // Active = the given flag, or "this screen is in front".
  const isScreenFocused = useIsFocused();
  const active = activeOverride ?? isScreenFocused;

  // The user's price alerts. The bell icon is filled when this symbol has an alert that has not
  // fired yet.
  const { data: alerts = [] } = useAlertsQuery({ enabled: active });
  const alertOn = alerts.some((alert) => !alert.triggered && normalizeSymbol(alert.symbol) === symbol);

  // Opens the Price Alerts screen for this symbol.
  const handleOpenPriceAlerts = useCallback(() => {
    router.push({ pathname: '/chart/alerts', params: { symbol } });
  }, [symbol]);

  // Opens dedicated Market Statistics via the instant UI-thread launch shell.
  const handleOpenMarketStatistics = useCallback(() => {
    prepareQuoteInfoLaunch(symbol);
    const launchRevision = showQuoteInfoLaunch('market-statistics', symbol);
    scheduleQuoteInfoLaunchNavigation(launchRevision, () => {
      try {
        router.push({ pathname: '/quotes/market-statistics', params: { symbol } });
      } catch {
        hideQuoteInfoLaunch(launchRevision);
      }
    });
  }, [symbol]);

  // Opens dedicated Properties (Contract Specification & Trading Hours) via the instant UI-thread launch shell.
  const handleOpenProperties = useCallback(() => {
    void preloadDeferredRouteModule(
      SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
      loadSymbolPropertiesScreenRoute,
    );
    prefetchSymbolSpecification(symbol);
    prepareQuoteInfoLaunch(symbol);
    const launchRevision = showQuoteInfoLaunch('properties', symbol);
    scheduleQuoteInfoLaunchNavigation(launchRevision, () => {
      try {
        router.push({ pathname: '/quotes/properties', params: { symbol } });
      } catch {
        hideQuoteInfoLaunch(launchRevision);
      }
    });
  }, [symbol]);

  // A planned "show the chart" step, so it can be cancelled if the screen closes first.
  const fullChartRevealCancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    fullChartRevealCancelRef.current?.();
    fullChartRevealCancelRef.current = null;
  }, []);

  // Full Chart button: start loading the chart history, set the chart's symbol, then after one
  // frame switch to the Chart tab.
  const handleOpenFullChart = useCallback(() => {
    // Already planned: a second tap is ignored.
    if (fullChartRevealCancelRef.current) {
      // A reveal is already queued for this press; a repeat tap is one request.
      return;
    }

    // Start loading the candles early and set the chart's symbol.
    // Dispatch the exact public/authenticated history warm-up before changing
    // the retained Chart context and revealing its route.
    void prefetchChartSelectionHistory(symbol, chartTimeframe);
    setChartSymbol(symbol);

    // Quote Details is a root-stack route ABOVE the tab navigator. Pushing
    // '/(tabs)/chart' from here does not switch tabs: it stacks a second, cold
    // copy of the whole tab navigator (all five screens and a new chart
    // WebView) over the warm one, which is what made Full Chart take seconds.
    // Pop back to the mounted tabs and select Chart in one atomic action
    // instead. The single bounded frame lets the retained Chart adopt the
    // symbol first, so it is never revealed showing the previous symbol.
    fullChartRevealCancelRef.current = scheduleAfterVisualFrame(() => {
      fullChartRevealCancelRef.current = null;
      showFastTabVisual('chart');
      router.dismissTo('/(tabs)/chart');
    }, FULL_CHART_REVEAL_FALLBACK_MS);
  }, [chartTimeframe, setChartSymbol, symbol]);

  // Live price for the symbol (only while active), and whether trading with it is allowed right
  // now.
  const liveQuotes = useMarketData([symbol], active);
  const liveSnapshot = useLiveQuoteSnapshot(symbol, active, Platform.OS === 'ios' ? 250 : 0);
  const liveQuote = liveQuotes[symbol] as Partial<QuoteItem> | undefined;
  const quoteActionAvailability = resolveSessionQuoteActionAvailability(liveQuote);

  // Theme colors, dark mode flag, safe-area space, and the styles for this theme.
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();
  const s = useMemo(() => makeSymbolDetailsStyles(T, isDark), [T, isDark]);

  // Screen background color.
  const screenBg = isDark ? '#121212' : T.bg;

  // Instrument details from the server (name, volume limits, point size).
  const { data: remoteMeta } = useInstrumentMeta(symbol, active);

  // While active, warm the order ticket, Properties, and Market Statistics modules + data so
  // every drill-down tap opens immediately with zero loading lag.
  useEffect(() => {
    if (!active) return;
    preloadDeferredRouteModule(
      ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
      loadOrderTicketScreenRoute,
    );
    preloadDeferredRouteModule(
      SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
      loadSymbolPropertiesScreenRoute,
    );
    preloadDeferredRouteModule(
      MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY,
      loadMarketStatisticsScreenRoute,
    );

    prefetchOrderTicketData(resolveTradingLoginString(), symbol);
    prefetchSymbolSpecification(symbol);
  }, [active, symbol]);

  // One combined quote for the screen: the live price, plus details from the server. Missing
  // prices become NaN ("not a number") so the formatters show "--".
  const q = useMemo<QuoteItem>(() => {
    const base = {
      ...(liveQuote || {}),
      symbol,
      bid: resolveDetailNumber(liveQuote?.bid) ?? Number.NaN,
      ask: resolveDetailNumber(liveQuote?.ask) ?? Number.NaN,
      changePct: resolveDetailNumber(liveQuote?.changePct) ?? Number.NaN,
      high: resolveDetailNumber(liveQuote?.high) ?? Number.NaN,
      low: resolveDetailNumber(liveQuote?.low) ?? Number.NaN,

      // Contract size and swaps prefer the server's instrument details.
      contractSize: resolveDetailNumber(remoteMeta?.contractSize, liveQuote?.contractSize) ?? 0,
      swapLong: resolveDetailNumber(remoteMeta?.swapLong, liveQuote?.swapLong) ?? Number.NaN,
      swapShort: resolveDetailNumber(remoteMeta?.swapShort, liveQuote?.swapShort) ?? Number.NaN,
      spread: resolveDetailNumber(liveQuote?.spread) ?? 0,
    } as QuoteItem;

    // Server details are known: they replace the matching quote fields. Server details are known:
    // they replace the matching quote fields (contract size, volume limits, point and tick size,
    // margins and currencies).
    if (remoteMeta) {
      base.contractSize = remoteMeta.contractSize ?? base.contractSize;
      base.minVolume = remoteMeta.minVolume ?? base.minVolume;
      base.maxVolume = remoteMeta.maxVolume ?? base.maxVolume;
      base.stepVolume = remoteMeta.stepVolume ?? base.stepVolume;
      base.point = remoteMeta.point ?? base.point;
      base.tickSize = remoteMeta.tickSize ?? base.tickSize;
      base.marginInitial = remoteMeta.marginInitial ?? base.marginInitial;
      base.marginMaintenance = remoteMeta.marginMaintenance ?? base.marginMaintenance;
      base.baseCurrency = remoteMeta.baseCurrency ?? base.baseCurrency;
      base.profitCurrency = remoteMeta.profitCurrency ?? base.profitCurrency;
    }

    // Swap for buy (long) and sell (short) positions, from the server first.
    base.swapLong = resolveDetailNumber(remoteMeta?.swapLong, base.swapLong) ?? Number.NaN;
    base.swapShort = resolveDetailNumber(remoteMeta?.swapShort, base.swapShort) ?? Number.NaN;

    return base;
  }, [liveQuote, symbol, remoteMeta]);

  // Descriptive information (name, category, sector, trading hours, ...): the local table, with
  // server values on top when known.
  const meta = useMemo(() => {
    const localMeta = getMeta(symbol);
    if (!remoteMeta) return localMeta;

    return {
      // Start from the local values; each server value wins when present. Trading hours are
      // cleaned to one text format.
      ...localMeta,
      category: remoteMeta.category ?? localMeta.category,
      sector: remoteMeta.sector ?? localMeta.sector,
      spreadMode: remoteMeta.spreadMode ?? localMeta.spreadMode,
      stopsLevel: remoteMeta.stopsLevel !== undefined ? String(remoteMeta.stopsLevel) : localMeta.stopsLevel,
      calculation: remoteMeta.calculation ?? localMeta.calculation,
      chartMode: remoteMeta.chartMode ?? localMeta.chartMode,
      sessions: normalizeTradingSessions(remoteMeta.sessions ?? localMeta.sessions),
    };
  }, [symbol, remoteMeta]);

  // Today's daily candle (used for day open -> points moved today).
  const { data: dailyRangeCandle = null } = useLatestDailyCandle(symbol, active);

  // Number of decimals in the price (2 when unknown).
  const d = q.digits ?? 2;

  // Color for the change: green up, red down, grey when unknown.
  const hasDailyChange = Number.isFinite(q.changePct);
  const col = hasDailyChange ? dCol(q.changePct, T) : T.textMuted;

  // Price texts with fixed instrument decimals (trailing zeros preserved so split-pip never collapses).
  const bidPriceText = formatDetailPrice(q.bid, d);
  const askPriceText = formatDetailPrice(q.ask, d);
  const bidPriceParts = splitFormattedChartTradePrice(bidPriceText);
  const askPriceParts = splitFormattedChartTradePrice(askPriceText);

  // The day's open price: from the daily candle when known, else the quote's open, close or bid.
  const dynOpen = useMemo(() => {
    let baseOpen = q.open ?? q.close ?? q.bid ?? 0;
    if (dailyRangeCandle) {
      baseOpen = dailyRangeCandle.open;
    }

    return baseOpen;
  }, [dailyRangeCandle, q.bid, q.close, q.open]);

  // The smallest price step for the shown decimals, and the instrument's point size (server first).
  const pip = 1 / Math.pow(10, d);
  const point = remoteMeta?.point ?? q.point ?? q.tickSize ?? pip;

  // Spread in points: the quote's spread, or calculated from ask minus bid, or 0.
  const rawSpreadPoints = q.spread && q.spread > 0
    ? q.spread
    : Number.isFinite(q.bid) && Number.isFinite(q.ask) && point > 0
      ? Math.abs(q.ask - q.bid) / point
      : 0;

  // Spread in pips. Only show pips separately on fractional-pip (5- or 3-digit) instruments so 2-digit symbols never repeat "12 pts · 12.0 pips".
  const hasFractionalPip = d === 5 || d === 3;
  const spp = (rawSpreadPoints / (hasFractionalPip ? 10 : 1)).toFixed(1);

  // How many points the sell price moved since the day's open, formatted with thousands separators.
  const ptsRaw = Number.isFinite(q.bid) && Number.isFinite(dynOpen)
    ? (q.bid - dynOpen) / (pip || 1)
    : Number.NaN;

  const pts = Number.isFinite(ptsRaw)
    ? `${ptsRaw >= 0 ? '+' : ''}${Math.round(ptsRaw).toLocaleString()}`
    : '--';

  // Is the day's change up?
  const isUp = q.changePct >= 0;

  // The market counts as open when the live price may be traded and the server does not forbid
  // trading.
  const isMarketOpen = quoteActionAvailability.allowed && q.tradeAllowed !== false;


  // Share button: opens the phone's share menu with a short text (symbol, bid, ask, change,
  // spread).
  const handleShare = async () => {
    try {
      // Symbol for display: without a trailing "m" broker suffix and without "/".
      const displayName = symbol.replace(/m$/i, '').replace(/\//g, '');
      const bidPrice = bidPriceText;
      const askPrice = askPriceText;
      const changePct = formatBackendDailyChange(q.changePct);
      const spreadVal = parseFloat(Number(rawSpreadPoints || 0).toFixed(2)).toString();

      // The share text, one item per line.
      const message = [
        `📊 ${displayName}`,
        ``,
        `💰 Bid: ${bidPrice}  |  Ask: ${askPrice}`,
        `📈 Change: ${changePct}`,
        `📉 Spread: ${spreadVal}`,
        ``,
        `Shared from RTX5 Trading App`,
      ].join('\n');

      // Open the share menu.
      await Share.share({ message, title: `${displayName} - Live Quote` });

      // The user closed the menu or sharing failed: nothing to do.
    } catch (_err) {
      // User cancelled or share failed silently
    }
  };

  // SELL / BUY button.
  // - Not logged in: ask the user to log in.
  // - One-click trading off: open the order ticket for this side.
  // - One-click trading on: send a market order right away, after safety checks.
  const handleTrade = (side: 'buy' | 'sell') => {
    // Tap time for the Journal's order latency telemetry.
    markTradeIntent();

    // No valid trading session: the login pop-up opens (remembering what the user wanted to do),
    // and nothing else happens here.
    if (requestOrrnnDemoTradeAuth({
      kind: useUserPreferences.getState().oneClickAccepted ? 'market-order' : 'order-ticket',
      symbol,
      side,
      origin: 'quotes',
    })) {
      return;
    }

    // One-click trading is off: open the order ticket for this symbol and side, and load its data.
    if (!useUserPreferences.getState().oneClickAccepted) {
      // Navigate before prefetching; opening the ticket never submits an order.
      router.navigate({ pathname: '/trade/order-ticket', params: { symbol, side, origin: 'quotes' } });
      prefetchOrderTicketData(resolveTradingLoginString(), symbol);
      return;
    }

    if (useUserPreferences.getState().oneClickDisclaimerAccepted === false) {
      if (typeof setPendingOneClickSide === 'function') {
        setPendingOneClickSide(side);
      }

      return;
    }

    // Check again at the moment of the tap that the live price may be used. If not, record why and
    // show a message.
    const currentQuoteAvailability = resolveSessionQuoteActionAvailability(liveQuote);
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('symbol_details_market_order', currentQuoteAvailability);
      Alert.alert(t('Market Data Unavailable'), t(quoteActionBlockMessage(currentQuoteAvailability)));
      return;
    }

    // Who is logged in right now. If nobody is, show a login error.
    const actionProvenance = captureActiveBrokerSessionProvenance();
    if (!actionProvenance) {
      const feedback = createFrontendTradingError(
        t('Authentication Error'),
        t('The active broker session is unavailable. Log in again before placing an order.'),
      );

      Alert.alert(feedback.title, feedback.message);
      return;
    }

    // The trading account number. It must match the logged-in session's account; if not, show an
    // account error.
    const tradingLogin = resolveTradingLogin();
    if (!tradingLogin || String(tradingLogin) !== actionProvenance.identity.accountLogin) {
      const feedback = createFrontendTradingError(
        t('Account Error'),
        t('The app could not resolve the active trading account from local state. Select an account and try again.'),
      );

      Alert.alert(feedback.title, feedback.message);
      return;
    }

    // Order size (volume in lots): the saved size (0.01 by default), kept between the symbol's
    // minimum and maximum (0.01 and 500 when unknown).
    const savedVolume = useUserPreferences.getState().tradeVolume || 0.01;
    const minVol = q.minVolume && q.minVolume > 0 ? q.minVolume : 0.01;
    const maxVol = q.maxVolume && q.maxVolume > 0 ? q.maxVolume : 500;
    const resolvedVolume = Math.min(maxVol, Math.max(minVol, savedVolume));

    // Send the market order (no SL/TP = stop loss / take profit, no trailing stop) with a unique
    // ID, and show a receipt pop-up for it.
    placeOrder(
      {
        // A unique ID for this tap, so the same order is never sent twice.
        frontendIntentId: createMarketOrderIntentId(),
        account_login: tradingLogin,
        symbol,
        side,
        volume: resolvedVolume,
        price_sl: 0,
        price_tp: 0,
        comment: '',
        trailing_stop: 0,
        trailing_step: 0,
        magic: 0
      },

      // The receipt pop-up for this order, tied to the current session.
      createTradeReceipt({ symbol, side, volume: resolvedVolume }, actionProvenance.cacheNamespace),
    );
  };

  // Trade Now button: opens the order ticket. A light copy of the ticket is shown in the same tap,
  // and the real ticket screen is opened behind it.
  const handleTradeNow = useCallback(() => {
    // No valid trading session: show the login pop-up instead.
    if (requestOrrnnDemoTradeAuth({
      kind: 'order-ticket',
      symbol,
      origin: 'quotes',
    })) {
      return;
    }

    // Show the ticket shell now, then open the real ticket after one frame. If opening fails, hide
    // the shell.
    // Same handoff as Quotes > New Order: paint the lightweight ticket shell
    // in this press turn, then mount the heavy interactive route behind it.
    // Navigating directly froze this screen until that mount had finished.
    prepareOrderTicketLaunch(symbol, 'quotes');
    const launchRevision = showOrderTicketLaunch(symbol, 'quotes');
    scheduleOrderTicketLaunchNavigation(launchRevision, () => {
      try {
        router.navigate({ pathname: '/trade/order-ticket', params: { symbol, origin: 'quotes' } });
      } catch {
        hideOrderTicketLaunch(launchRevision);
      }
    });

    // Start loading the ticket's data.
    prefetchOrderTicketData(resolveTradingLoginString(), symbol);
  }, [symbol]);

  const displaySymbol = symbol.replace(/m$/i, '').replace(/\//g, '');
  const spreadPointsText = parseFloat(Number(rawSpreadPoints || 0).toFixed(2)).toString();
  const iosBidSplit = splitIosTicketPrice(bidPriceText);
  const iosAskSplit = splitIosTicketPrice(askPriceText);

  // Institutional live connection status palette: emerald green for Live (never Buy blue), crimson for Closed.
  const liveEmerald = isDark ? '#22C55E' : '#16A34A';
  const marketStatusLabel = isMarketOpen
    ? t('Live')
    : q.tradeAllowed === false
      ? t('Closed')
      : t('Unavailable');
  const marketStatusColor = isMarketOpen ? liveEmerald : q.tradeAllowed === false ? T.down : T.textMuted;
  const marketStatusHaloBg = isMarketOpen
    ? (isDark ? 'rgba(34,197,94,0.20)' : 'rgba(22,163,74,0.16)')
    : q.tradeAllowed === false
      ? (isDark ? 'rgba(239,68,68,0.20)' : 'rgba(220,38,38,0.14)')
      : (isDark ? 'rgba(148,163,184,0.16)' : 'rgba(100,116,139,0.14)');

  // Price delta mathematically consistent with broker changePct (e.g. "-11.36 (-0.31%)"), falling back to daily open.
  const priceDeltaText = useMemo(() => {
    if (!Number.isFinite(q.bid) || q.bid <= 0) return null;
    let delta: number | null = null;
    if (hasDailyChange && Math.abs(1 + q.changePct / 100) > 1e-6) {
      const impliedPrev = q.bid / (1 + q.changePct / 100);
      delta = q.bid - impliedPrev;
    } else if (Number.isFinite(dynOpen) && dynOpen > 0) {
      delta = q.bid - dynOpen;
    }
    if (delta === null || !Number.isFinite(delta)) return null;
    const sign = delta >= 0 ? '+' : '-';
    return `${sign}${formatBackendPrice(Math.abs(delta), '--', d)}`;
  }, [d, dynOpen, hasDailyChange, q.bid, q.changePct]);

  const spreadBridgeLabel = hasFractionalPip
    ? `${spp} ${t('pips')}`
    : `${spreadPointsText} ${t('pts')}`;

  // Live data-driven subtitles for the Instrument Data navigation rows (no generic boilerplate).
  const activeAlertsCount = alerts.filter((alert) => !alert.triggered && normalizeSymbol(alert.symbol) === symbol).length;
  const previewLow = dailyRangeCandle?.low ?? (Number.isFinite(q.low) && q.low > 0 ? q.low : undefined);
  const previewHigh = dailyRangeCandle?.high ?? (Number.isFinite(q.high) && q.high > 0 ? q.high : undefined);
  const previewVolume = formatCompactVolume(liveQuote?.volume ?? liveSnapshot?.volume ?? dailyRangeCandle?.volume);
  const marketStatsSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (previewLow !== undefined && previewHigh !== undefined) {
      parts.push(`${formatDetailPrice(previewLow, d)} – ${formatDetailPrice(previewHigh, d)}`);
    }
    if (previewVolume) {
      parts.push(`${t('Vol')} ${previewVolume}`);
    }
    return parts.length > 0 ? parts.join(' · ') : t('Session highs, lows, volume & day range');
  }, [d, previewHigh, previewLow, previewVolume, t]);

  const propertiesSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (typeof q.contractSize === 'number' && Number.isFinite(q.contractSize) && q.contractSize > 0) {
      parts.push(`${t('Contract')} ${q.contractSize.toLocaleString()}`);
    }
    if (typeof q.minVolume === 'number' && Number.isFinite(q.minVolume) && q.minVolume > 0) {
      parts.push(`${t('Min')} ${q.minVolume}`);
    }
    parts.push(`${d} ${t('Digits')}`);
    return parts.length > 1 ? parts.join(' · ') : t('Contract size, swaps, margin & trading hours');
  }, [d, q.contractSize, q.minVolume, t]);

  const tradeSideDisabled = !isPublicDemoTradePrompt && oneClickAccepted && !quoteActionAvailability.allowed;

  return (
    // Whole screen.
    <View style={{ flex: 1, backgroundColor: screenBg }}>
      {/* Top bar area, below the status bar. On iOS: borderless nav with glass back orb & crisp toolbar icons. */}
      <View style={{
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: screenBg,
        borderBottomWidth: QUOTE_DETAILS_IOS_PREMIUM ? 0 : StyleSheet.hairlineWidth,
        borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
      }}>
        {/* Bar row: back orb/arrow, centered title, and (on iOS) Price Alerts + Share toolbar icons. */}
        <View style={QUOTE_DETAILS_IOS_PREMIUM ? s.ios.navBar : { height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 }}>
          {/* Back button. Reacts on touch-down for speed. */}
          <View style={QUOTE_DETAILS_IOS_PREMIUM ? s.ios.navLeftSlot : undefined}>
            <Pressable
              onPress={onBack}
              activateOnPressIn
              latencyLabel="quoteInfo.properties.back"
              latencyBudgetMs={50}
              unstable_pressDelay={0}
              hitSlop={15}
              style={QUOTE_DETAILS_IOS_PREMIUM ? s.ios.navBackOrb : { width: 42, alignItems: 'flex-start', padding: 4 }}
            >
              {QUOTE_DETAILS_IOS_PREMIUM ? (
                <IosGlassSurface
                  active={active}
                  isDark={isDark}
                  radius={18}
                  solidColor={T.glass1}
                  solidBorderColor={T.border}
                />
              ) : null}
              <Ionicons
                name={QUOTE_DETAILS_IOS_PREMIUM ? 'chevron-back' : 'arrow-back'}
                size={QUOTE_DETAILS_IOS_PREMIUM ? 21 : 24}
                color={T.text}
                style={QUOTE_DETAILS_IOS_PREMIUM ? { marginLeft: -1 } : undefined}
              />
            </Pressable>
          </View>

          {/* Title "Quote Details". */}
          <Text
            numberOfLines={1}
            style={QUOTE_DETAILS_IOS_PREMIUM ? s.ios.navTitle : { flex: 1, textAlign: 'center', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, color: T.text }}
          >
            {t('Quote Details')}
          </Text>

          {QUOTE_DETAILS_IOS_PREMIUM ? (
            <View style={s.ios.navRightSlot}>
              <Pressable
                style={s.ios.navIconBtn}
                accessibilityRole="button"
                accessibilityLabel={t('Price Alerts')}
                activateOnPressIn
                disabled={!active}
                latencyLabel="quoteInfo.properties.priceAlerts"
                onPress={handleOpenPriceAlerts}
              >
                <Ionicons name={alertOn ? 'notifications' : 'notifications-outline'} size={21} color={alertOn ? '#FACC15' : T.text} />
              </Pressable>
              <Pressable
                style={s.ios.navIconBtn}
                accessibilityRole="button"
                accessibilityLabel={t('Share')}
                onPress={handleShare}
              >
                <Ionicons name="share-outline" size={21} color={T.text} />
              </Pressable>
            </View>
          ) : (
            <View style={{ width: 42 }} />
          )}
        </View>
      </View>

      {/* Scrollable content. Taps work even while the keyboard is open. */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
        onScrollEndDrag={iosScrollPauseHandlers.onScrollEndDrag}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={iosScrollPauseHandlers.onMomentumScrollEnd}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: Math.max(28, insets.bottom + 14),
          paddingTop: QUOTE_DETAILS_IOS_PREMIUM ? 0 : 4,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >

        {/* Small warning banner when the live price feed has a problem, with a retry button. */}
        <BrokerFeedHealthBanner
          compact
          latencyLabel="symbolDetails.feedHealth.retry"
          style={{ marginHorizontal: 12, marginBottom: 6 }}
        />

        {QUOTE_DETAILS_IOS_PREMIUM ? (
          <>
            {/* Editorial Apple Stocks / Bloomberg instrument masthead — single left-aligned spine, zero boxes. */}
            <View style={s.ios.masthead}>
              <View style={s.ios.mastheadTopRow}>
                <Text style={s.ios.mastheadSymbol} numberOfLines={1}>{displaySymbol}</Text>
                <View style={s.ios.mastheadStatus}>
                  <View style={[s.ios.mastheadStatusHalo, { backgroundColor: marketStatusHaloBg }]}>
                    <View style={[s.ios.mastheadStatusDot, { backgroundColor: marketStatusColor }]} />
                  </View>
                  <Text style={[s.ios.mastheadStatusText, { color: marketStatusColor }]}>{marketStatusLabel}</Text>
                </View>
              </View>

              <Text style={s.ios.mastheadName} numberOfLines={1}>
                {meta.name}
                {meta.category ? <Text style={s.ios.mastheadCategoryMuted}> · {t(meta.category)}</Text> : null}
              </Text>

              <Text style={s.ios.mastheadSpotPrice} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.76}>
                {bidPriceText}
              </Text>

              <View style={s.ios.mastheadDeltaRow}>
                <View style={s.ios.mastheadChangeGroup}>
                  <Ionicons name={hasDailyChange ? (isUp ? 'caret-up' : 'caret-down') : 'remove'} size={10} color={col} />
                  <Text style={[s.ios.mastheadChangeText, { color: col }]} numberOfLines={1}>
                    {priceDeltaText
                      ? `${priceDeltaText} (${formatBackendDailyChange(q.changePct)})`
                      : formatBackendDailyChange(q.changePct)}
                  </Text>
                  <Text style={s.ios.mastheadTodayText} numberOfLines={1}>{t('Today')}</Text>
                </View>

                <Text
                  style={[
                    s.ios.execModeLabel,
                    { color: oneClickAccepted ? liveEmerald : T.textMuted },
                  ]}
                  numberOfLines={1}
                >
                  {oneClickAccepted ? t('One-Click On') : t('Order Ticket')}
                </Text>
              </View>
            </View>

            <View style={s.ios.mastheadDivider} />

            {/* Standalone pro-trader SELL / BUY execution deck bridged by floating Spread pill (zero nested boxes). */}
            <View style={s.ios.execDeck}>
              <View style={s.ios.quoteRow}>
                <Pressable
                  style={({ pressed }) => [
                    s.ios.quoteSide,
                    s.ios.quoteSideSell,
                    tradeSideDisabled && { opacity: 0.45 },
                    pressed && !tradeSideDisabled && s.ios.quoteSideSellPressed,
                  ]}
                  disabled={tradeSideDisabled}
                  onPress={() => handleTrade('sell')}
                  activateOnPressIn={Platform.OS !== 'ios'}
                  activateOnTouchStart={Platform.OS !== 'ios'}
                  unstable_pressDelay={0}
                  latencyLabel="symbolDetails.trade.sell"
                  latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                >
                  <View style={s.ios.quoteSideHeaderLeft}>
                    <Text style={[s.ios.quoteSideLabel, { color: T.down }]}>{t('SELL')}</Text>
                  </View>
                  <View style={s.ios.quotePriceLine}>
                    <Text style={s.ios.quotePriceLead} numberOfLines={1}>{iosBidSplit.lead}</Text>
                    {iosBidSplit.big ? (
                      <Text style={s.ios.quotePriceBig} numberOfLines={1}>{iosBidSplit.big}</Text>
                    ) : null}
                    {iosBidSplit.raised ? (
                      <Text style={s.ios.quotePriceRaised} numberOfLines={1}>{iosBidSplit.raised}</Text>
                    ) : null}
                  </View>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    s.ios.quoteSide,
                    s.ios.quoteSideBuy,
                    tradeSideDisabled && { opacity: 0.45 },
                    pressed && !tradeSideDisabled && s.ios.quoteSideBuyPressed,
                  ]}
                  disabled={tradeSideDisabled}
                  onPress={() => handleTrade('buy')}
                  activateOnPressIn={Platform.OS !== 'ios'}
                  activateOnTouchStart={Platform.OS !== 'ios'}
                  unstable_pressDelay={0}
                  latencyLabel="symbolDetails.trade.buy"
                  latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                >
                  <View style={s.ios.quoteSideHeaderRight}>
                    <Text style={[s.ios.quoteSideLabel, { color: T.up }]}>{t('BUY')}</Text>
                  </View>
                  <View style={s.ios.quotePriceLine}>
                    <Text style={s.ios.quotePriceLead} numberOfLines={1}>{iosAskSplit.lead}</Text>
                    {iosAskSplit.big ? (
                      <Text style={s.ios.quotePriceBig} numberOfLines={1}>{iosAskSplit.big}</Text>
                    ) : null}
                    {iosAskSplit.raised ? (
                      <Text style={s.ios.quotePriceRaised} numberOfLines={1}>{iosAskSplit.raised}</Text>
                    ) : null}
                  </View>
                </Pressable>
              </View>

              {/* Floating Spread pill aligned cleanly with the SELL / BUY header row. */}
              <View pointerEvents="none" style={s.ios.spreadBridgeWrap}>
                <View style={s.ios.spreadBridgePill}>
                  <Text style={s.ios.spreadBridgeText} numberOfLines={1}>{spreadBridgeLabel}</Text>
                </View>
              </View>
            </View>

            {/* Monochrome institutional action row — crisp contrast CTA without clashing under SELL/BUY. */}
            <View style={s.ios.actionsRow}>
              <Pressable
                style={({ pressed }) => [s.ios.actionBtn, s.ios.actionPrimary, pressed && { opacity: 0.85 }]}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                unstable_pressDelay={0}
                latencyLabel="quoteInfo.properties.tradeNow"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                onPress={handleTradeNow}
              >
                <Ionicons name="flash" size={15} color={isDark ? '#0F172A' : '#FFFFFF'} />
                <Text style={s.ios.actionPrimaryText}>{t('Trade Now')}</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [s.ios.actionBtn, s.ios.actionSecondary, pressed && { opacity: 0.8 }]}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                unstable_pressDelay={0}
                latencyLabel="quoteInfo.properties.fullChart"
                onPress={handleOpenFullChart}
              >
                <Ionicons name="stats-chart-outline" size={15} color={T.text} />
                <Text style={s.ios.actionSecondaryText}>{t('Full Chart')}</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            {/* The big "glass" card (Android layout, focused on live quote & quick execution). Skip live BlurView
            inside ScrollView on iOS so CoreAnimation never runs nested multi-pass UIVisualEffectView re-blurs. */}
            <View style={s.glassHero.container}>
              {isDark && Platform.OS !== 'ios' && <BlurView intensity={20} tint="dark" style={[StyleSheet.absoluteFillObject, { borderRadius: 24, overflow: 'hidden' }]} />}
              {isDark && (
                <LinearGradient
                  colors={['rgba(255,255,255,0.035)', 'rgba(255,255,255,0.008)', 'transparent']}
                  start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }}
                  style={[StyleSheet.absoluteFillObject, { borderRadius: 24, overflow: 'hidden' }]}
                />
              )}
              {isDark && <View style={s.glassHero.borderHighlight} />}

              {/* Card header: symbol and full name on the left, alert and share buttons on the right. */}
              <View style={[s.glassHero.header, { alignItems: 'flex-start' }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.hero.sym}>{displaySymbol}</Text>
                  <Text style={s.hero.name}>{meta.name}</Text>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 6, marginRight: -8 }}>
                  <Pressable style={{ paddingHorizontal: 6, paddingVertical: 4 }}
                    accessibilityRole="button" accessibilityLabel={t('Price Alerts')}
                    activateOnPressIn
                    disabled={!active}
                    latencyLabel="quoteInfo.properties.priceAlerts"
                    onPress={handleOpenPriceAlerts}>
                    <Ionicons name={alertOn ? 'notifications' : 'notifications-outline'} size={22} color={alertOn ? '#FACC15' : T.textSub} />
                  </Pressable>

                  <Pressable style={{ paddingHorizontal: 6, paddingVertical: 4 }} onPress={handleShare}>
                    <Ionicons name="share-outline" size={22} color={T.textSub} />
                  </Pressable>
                </View>
              </View>

              {/* Big sell price in the change color, with the change pill and points moved today. */}
              <View style={s.glassHero.priceRow}>
                <Text style={[s.glassHero.bigPrice, { color: col }]}>{bidPriceText}</Text>
                <View style={{ alignItems: 'flex-start', justifyContent: 'center' }}>
                  <View style={s.hero.changePill}>
                    <Ionicons name={hasDailyChange ? (isUp ? 'caret-up' : 'caret-down') : 'remove'} size={14} color={col} />
                    <Text style={[s.hero.changeTxt, { color: col }]}>{formatBackendDailyChange(q.changePct)}</Text>
                  </View>
                  <Text style={s.glassHero.ptsTxt}>{pts} {t('pts today')}</Text>
                </View>
              </View>

              {/* Trading panel: spread badge, SELL and BUY buttons, and the market status line. */}
              <View style={s.ticker.container}>
                {isDark && Platform.OS !== 'ios' && <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFillObject} />}
                {isDark && <LinearGradient colors={['rgba(0,0,0,0.6)', 'rgba(0,0,0,0.2)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFillObject} />}

                <View style={s.ticker.spreadBadge}>
                  <Text style={s.ticker.spreadVal}>{spreadPointsText}</Text>
                  <Text style={s.ticker.spreadLbl}>{t('Spread').toUpperCase()}</Text>
                </View>

                <View style={[s.ticker.inner]}>
                  <Pressable
                    style={[s.ticker.side, tradeSideDisabled && { opacity: 0.5 }]}
                    disabled={tradeSideDisabled}
                    onPress={() => handleTrade('sell')}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    activateOnTouchStart={Platform.OS !== 'ios'}
                    unstable_pressDelay={0}
                    latencyLabel="symbolDetails.trade.sell"
                    latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                  >
                    <LinearGradient colors={[isDark ? 'rgba(239,68,68,0.08)' : 'rgba(239,68,68,0.02)', 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFillObject} />

                    <View style={s.ticker.sideHeader}>
                      <Text style={[s.ticker.sideLabel, { color: T.down }]}>{t('SELL')}</Text>
                      <View style={s.ticker.arrowWrap}>
                        <Ionicons name="caret-down" size={10} color={T.down} style={{ marginTop: 1 }} />
                      </View>
                    </View>

                    <View style={s.ticker.priceWrap}>
                      <Text style={s.ticker.priceBase} numberOfLines={1} adjustsFontSizeToFit>
                        {bidPriceParts.leading}<Text style={[s.ticker.pipHighlight, { color: T.down }]}>{bidPriceParts.trailing}</Text>
                      </Text>
                    </View>
                  </Pressable>

                  <View style={s.ticker.dividerCol}>
                    <View style={s.ticker.dividerLine} />
                    <View style={s.ticker.pipBadge}>
                      <Text style={s.ticker.pipVal}>{spp}</Text>
                      <Text style={s.ticker.pipUnit}>{t('PIP')}</Text>
                    </View>
                  </View>

                  <Pressable
                    style={[s.ticker.side, tradeSideDisabled && { opacity: 0.5 }]}
                    disabled={tradeSideDisabled}
                    onPress={() => handleTrade('buy')}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    activateOnTouchStart={Platform.OS !== 'ios'}
                    unstable_pressDelay={0}
                    latencyLabel="symbolDetails.trade.buy"
                    latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                  >
                    <LinearGradient colors={[T.upGlow, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFillObject} />

                    <View style={s.ticker.sideHeader}>
                      <Text style={[s.ticker.sideLabel, { color: T.up }]}>{t('BUY')}</Text>
                      <View style={s.ticker.arrowWrap}>
                        <Ionicons name="caret-up" size={10} color={T.up} style={{ marginTop: -1 }} />
                      </View>
                    </View>

                    <View style={s.ticker.priceWrap}>
                      <Text style={s.ticker.priceBase} numberOfLines={1} adjustsFontSizeToFit>
                        {askPriceParts.leading}<Text style={[s.ticker.pipHighlight, { color: T.up }]}>{askPriceParts.trailing}</Text>
                      </Text>
                    </View>
                  </Pressable>
                </View>

                <View style={[s.ticker.infoStrip, { justifyContent: 'center' }]}>
                  <View style={s.ticker.infoItem}>
                    <View style={[
                      s.nav.liveDot,
                      { marginRight: 2, backgroundColor: isMarketOpen ? T.up : T.textMuted, shadowColor: isMarketOpen ? T.up : 'transparent' }
                    ]} />
                    <Text style={[s.ticker.infoTxt, { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', letterSpacing: 0.4, color: T.textSub }]}>
                      {isMarketOpen ? t('Live Market Data') : q.tradeAllowed === false ? t('Market Closed') : t('Market Data Unavailable')}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            {/* Two action buttons. */}
            <View style={s.act.row}>
              <Pressable
                style={({ pressed }) => [s.act.btn, s.act.buyBtn, pressed && { opacity: 0.85 }]}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                unstable_pressDelay={0}
                latencyLabel="quoteInfo.properties.tradeNow"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                onPress={handleTradeNow}
              >
                <LinearGradient colors={['#2563EB', '#1D4ED8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFillObject} />
                <Ionicons name="flash" size={15} color="#fff" />
                <Text style={s.act.buyTxt}>{t('Trade Now')}</Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [s.act.btn, s.act.chartBtn, pressed && { opacity: 0.85 }]}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                unstable_pressDelay={0}
                latencyLabel="quoteInfo.properties.fullChart"
                onPress={handleOpenFullChart}
              >
                <Ionicons name="stats-chart-outline" size={15} color={isDark ? "#94A3B8" : T.textSub} />
                <Text style={s.act.chartTxt}>{t('Full Chart')}</Text>
              </Pressable>
            </View>
          </>
        )}

        {/* Drill-down navigation to dedicated Market Statistics, Properties, and Price Alerts with live data previews. */}
        <Text style={s.ios.linkSectionLabel}>{t('Instrument Data')}</Text>
        <View style={s.ios.card}>
          <Pressable
            style={({ pressed }) => [s.ios.linkRow, pressed && s.ios.linkRowPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('Market Statistics')}
            disabled={!active}
            unstable_pressDelay={0}
            latencyLabel="quoteInfo.details.openMarketStatistics"
            onPress={handleOpenMarketStatistics}
          >
            <View style={s.ios.linkIconBox}>
              <Ionicons name="pulse-outline" size={17} color={T.text} />
            </View>
            <View style={s.ios.linkCopy}>
              <Text style={s.ios.linkTitle} numberOfLines={1}>{t('Market Statistics')}</Text>
              <Text style={s.ios.linkSubtitle} numberOfLines={1}>
                {marketStatsSubtitle}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={T.textMuted} />
          </Pressable>

          <View style={s.ios.linkRowDivider} />

          <Pressable
            style={({ pressed }) => [s.ios.linkRow, pressed && s.ios.linkRowPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('Properties')}
            disabled={!active}
            unstable_pressDelay={0}
            latencyLabel="quoteInfo.details.openProperties"
            onPress={handleOpenProperties}
          >
            <View style={s.ios.linkIconBox}>
              <Ionicons name="document-text-outline" size={17} color={T.text} />
            </View>
            <View style={s.ios.linkCopy}>
              <Text style={s.ios.linkTitle} numberOfLines={1}>{t('Properties')}</Text>
              <Text style={s.ios.linkSubtitle} numberOfLines={1}>
                {propertiesSubtitle}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={T.textMuted} />
          </Pressable>

          <View style={s.ios.linkRowDivider} />

          <Pressable
            style={({ pressed }) => [s.ios.linkRow, pressed && s.ios.linkRowPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('Manage Price Alerts')}
            disabled={!active}
            latencyLabel="quoteInfo.details.openPriceAlerts"
            onPress={handleOpenPriceAlerts}
          >
            <View style={s.ios.linkIconBox}>
              <Ionicons
                name={alertOn ? 'notifications' : 'notifications-outline'}
                size={17}
                color={alertOn ? '#FACC15' : T.text}
              />
            </View>
            <View style={s.ios.linkCopy}>
              <Text style={s.ios.linkTitle} numberOfLines={1}>{t('Price Alerts')}</Text>
              <Text style={[s.ios.linkSubtitle, alertOn && { color: '#FACC15' }]} numberOfLines={1}>
                {activeAlertsCount > 0
                  ? `${activeAlertsCount} ${t(activeAlertsCount === 1 ? 'active alert' : 'active alerts')}`
                  : t('Set target price notification')}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={T.textMuted} />
          </Pressable>
        </View>

      </ScrollView>
      <OneClickRiskDisclaimerOverlay
        visible={pendingOneClickSide !== null}
        isDark={isDark}
        onCancel={() => {
          setPendingOneClickSide(null);
          setOneClickDisclaimerAccepted(false);
          setOneClickAccepted(false);
        }}
        onAccept={() => {
          const confirmedSide = pendingOneClickSide;
          setPendingOneClickSide(null);
          setOneClickDisclaimerAccepted(true);
          setOneClickAccepted(true);
          if (confirmedSide) {
            handleTrade(confirmedSide);
          }
        }}
      />

      {/* Layer over the whole screen for the order receipt pop-ups. It lets touches pass through to
          the screen below. */}
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFillObject, { zIndex: 24 }]}>
        {/* The stack of order receipt pop-ups, placed below the top bar and above the bottom edge,
            in the buy/sell colors. */}
        <ChartTradeReceiptStack
          controller={tradeReceiptController}
          isDark={isDark}
          buyColor={T.trading.buy.primary}
          sellColor={T.trading.sell.primary}
          topOffset={insets.top + 52}
          bottomOffset={insets.bottom + 16}
          pendingLabel="sent"
        />
      </View>
    </View>
  );
}
