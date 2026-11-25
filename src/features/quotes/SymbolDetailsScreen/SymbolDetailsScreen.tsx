// =============================================================================
// FILE: SymbolDetailsScreen.tsx
//
// What this file does:
// The "Quote Details" screen (also called Properties). It opens when the user taps a symbol on the
// Quotes screen and picks Properties in the options sheet. Route: /quotes/details?symbol=XXX.
//
// What the user sees, top to bottom:
// - A top bar with a back arrow and the title.
// - A feed health banner when live prices have a problem.
// - A big card with the symbol and its full name, Price Alert and Share buttons, the current price
//   with the day's change, SELL and BUY buttons with live prices and the spread, a "Live Market
//   Data / Market Closed" line, four small numbers (Mid, Open, Prev, Volume), the day's low-high
//   range bar, and a buyers/sellers bar.
// - "Trade Now" (opens the order ticket) and "Full Chart" (switches to the Chart tab) buttons.
// - The symbol's contract specification table.
// - Pop-up receipts for orders sent from this screen.
//
// Trading words: symbol (EURUSD, XAUUSD = gold, ...), bid = sell price, ask = buy price, spread =
// the gap between them, point/pip = small price steps, volume/lot = order size, swap = overnight
// fee, leverage = how much bigger a trade can be than the money behind it, MT5 = the MetaTrader 5
// trading server.
//
// How it opens fast: a light copy of this screen (the launch shell) is shown first. This file
// shows that shell until the real body is ready, then tells the launch controller to remove the
// cover. Back works the same way in reverse (see quoteInfoLaunchController.ts).
//
// Main pieces:
// - Small number formatters.
// - SymbolDetailsScreen: the route component that handles the shell, focus and Back.
// - SymbolDetailsInteractiveContent: the real screen (data, calculations, trade buttons and
//   layout).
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
import { useAccountSummary } from '../../../query/account';
import { useAlertsQuery } from '../../../query/alerts';
import { useLatestDailyCandle } from '../../../domain/candles/query/candles';

// Helpers: account number, price formatting, buyers/sellers calculation, trade checks, error texts
// and navigation.
import { resolveTradingLogin, resolveTradingLoginString, useResolvedTradingLogin } from '../../../state/tradingLogin';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { formatBackendDailyChange } from '../../../utils/backendDailyChange';
import { splitFormattedChartTradePrice } from '../../chart/components/ChartTradeButtonsFeature/pricePresentation';
import { calculateMarketSentiment } from '../../../domain/marketSentiment';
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
import { MetricPill, MomentumBar, RangeBar, Row, Section } from './SubComponents';
import { makeSymbolDetailsStyles } from './styles';

// Fast-open helpers: the light shell and launch controller for this screen, deferred loading, and
// the order ticket's launch controller.
import { QuoteInfoLaunchShell } from '../QuoteInfoLaunchShell';
import {
  beginQuoteInfoBackCover,
  completeQuoteInfoLaunch,
  markQuoteInfoLaunchCovered,
  quoteInfoLaunchController,
  scheduleQuoteInfoBackCoverRemoval,
} from '../quoteInfoLaunchController';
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

// Other parts: frame timing, tab switching, the feed health banner, the login prompt, trade
// timing, and the specification table.
import { scheduleAfterVisualFrame } from '../../../utils/afterVisualFrame';
import { showFastTabVisual } from '../../../ui/navigation/fastTabVisualController';
import { BrokerFeedHealthBanner } from '../../../market/BrokerFeedHealthBanner';
import { requestOrrnnDemoTradeAuth } from '../../trade/tradeAuthPrompt';
import { markTradeIntent } from '../../../utils/tradeIntent';
import {
  SymbolSpecificationModal,
  SymbolSpecificationSurface,
} from '../../specification/SymbolSpecificationModal';
import { useSymbolSpecification } from '../../specification/useSymbolSpecification';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// When Full Chart is tapped, wait for one painted frame, but never longer than 34 ms.
// Matches the Quotes sheet's Chart handoff: prefer a real paint boundary, but
// never let a throttled Android frame hold a confirmed tap.
const FULL_CHART_REVEAL_FALLBACK_MS = 34;

// Formats a plain number for the details: whole numbers as they are, others with a sensible number
// of decimals and no trailing zeros. "--" when missing.
const formatDetailNumber = (value: number | null | undefined) => {
  // Missing or not a real number.
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '--';
  }

  // Whole number: show it as it is.
  if (Number.isInteger(value)) {
    return String(value);
  }

  // Small numbers (below 1) get enough decimals to show their first digits (between 2 and 10
  // decimals); larger numbers get 4.
  const abs = Math.abs(value);
  const decimals = abs > 0 && abs < 1
    ? Math.min(10, Math.max(2, Math.ceil(-Math.log10(abs)) + 2))
    : 4;

  // Remove zeros at the end, and a dot left at the end.
  return value.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
};

// Returns the first value that is a real number, or undefined.
const resolveDetailNumber = (...values: Array<number | null | undefined>) =>
  values.find((value): value is number => typeof value === 'number' && Number.isFinite(value));

// Swap value with " pts" (points) after it, or "--".
const formatSwapValue = (value: number | null | undefined) => {
  const formatted = formatDetailNumber(value);
  return formatted === '--' ? formatted : `${formatted} pts`;
};

// Price text for a positive price, otherwise "--".
const formatDetailPrice = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? formatBackendPrice(value)
    : '--';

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

  // True while the root launch shell for Properties is covering the screen.
  // Optimistic cover already hides mount cost — mount the body on the same
  // focus frame so markCovered can swap as soon as the interactive tree paints.
  // Keep readiness sticky after markCovered removes the cover, so the body is
  // not torn down while the deferred 2-frame timer is still catching up.
  const launchCovers = launchSnapshot.visible
    && launchSnapshot.destination === 'properties';

  // Becomes true (and stays true) once the screen has been focused.
  const deferredReady = useDeferredRouteContentReady(0, isScreenFocused);

  // Once the screen is focused and ready (or covered by the shell), the real body is drawn and
  // stays drawn for the life of this screen. useRef = a box that keeps a value between redraws
  // without causing a redraw.
  // Latched for the life of this route instance once it has been focused. A
  // route stacked on top (Price Alerts, the order ticket) blurs this screen
  // but leaves it mounted underneath. Dropping the body on that blur put the
  // teardown of this whole tree into the same commit as the incoming screen,
  // and a full rebuild into the commit that returns here, so both the open
  // and the Back froze. The body pauses its own live work while blurred. An
  // instance that was never focused (boot prefetch) still renders the shell.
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

  // Talks to the launch controller when focus or readiness changes. useEffect = runs after the
  // screen is drawn and again when the listed values change.
  useEffect(() => {
    // The screen is in front: remember that and allow Back again.
    if (isScreenFocused) {
      wasFocusedRef.current = true;
      backNavigationStartedRef.current = false;

      // The real body is drawn: the shell cover can be removed.
      // Keep the optimistic layer visible until this route has produced its
      // own painted body. Focus can arrive before the native stack surface is
      // actually visible; hiding here caused a one-frame Quotes flash.
      if (contentReady) {
        markQuoteInfoLaunchCovered('properties');
      }

      return;
    }

    // The screen just lost focus (for example the user left it without our Back button). If no
    // Back is running, end the launch.
    if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      if (!backNavigationStartedRef.current) {
        completeQuoteInfoLaunch('properties');
      }
    }
  }, [contentReady, isScreenFocused]);

  // Back button. It first shows the shell again above everything, then goes back after one painted
  // frame, then removes the shell. So the user never sees a half-drawn Quotes screen. A second tap
  // while this runs is ignored. useCallback = keeps the same function between redraws.
  const handleBack = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;

    // Show the cover.
    // Re-cover with the root retained shell first so stack pop never flashes
    // a laggy Quotes remount (same class as RegisterLaunch back cover).
    const coverRevision = beginQuoteInfoBackCover('properties', symbol);

    // After one frame: go back (to Quotes if there is no history), then remove the cover after two
    // more frames.
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/quotes');
      scheduleQuoteInfoBackCoverRemoval(coverRevision);
    });
  }, [symbol]);

  // Not ready yet: show the light shell. It only uses live prices while focused.
  if (!contentReady) {
    return (
      <QuoteInfoLaunchShell

        // Focus-gated: this branch also renders for the boot-prefetched route
        // instance, which must not hold a live per-tick quote subscription
        // while hidden. The root QuoteInfoLaunchHost cover carries the live
        // shell during the open transition.
        active={isScreenFocused}
        destination="properties"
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

  // The trading account number, as text.
  const resolvedLogin = useResolvedTradingLogin();
  const accountLoginString = resolvedLogin !== undefined ? String(resolvedLogin) : undefined;

  // Opens the Price Alerts screen for this symbol.
  const handleOpenPriceAlerts = useCallback(() => {
    router.push({ pathname: '/chart/alerts', params: { symbol } });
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

  // Instrument details from the server (contract size, volumes, swaps, ...) and the specification
  // table data.
  const { data: remoteMeta } = useInstrumentMeta(symbol, active);
  const spec = useSymbolSpecification(symbol, active, remoteMeta);

  // Whether the full specification pop-up is open. useState = a value the screen remembers;
  // changing it redraws the screen.
  const [specModalOpen, setSpecModalOpen] = useState(false);

  // Account summary (used for the leverage), only while active and when an account is known.
  const { data: accountSummary } = useAccountSummary(accountLoginString, {
    enabled: active && !!accountLoginString,
  });

  // While active, load the order ticket screen code and its data in the background, so Trade Now
  // opens fast.
  useEffect(() => {
    if (!active) return;
    preloadDeferredRouteModule(
      ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
      loadOrderTicketScreenRoute,
    );

    prefetchOrderTicketData(accountLoginString, symbol);
  }, [accountLoginString, active, symbol]);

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

  // Today's daily candle (open, high, low, volume), used for the day's range.
  const { data: dailyRangeCandle = null } = useLatestDailyCandle(symbol, active);

  // Number of decimals in the price (2 when unknown).
  const d = q.digits ?? 2;

  // Color for the change: green up, red down, grey when unknown.
  const hasDailyChange = Number.isFinite(q.changePct);
  const col = hasDailyChange ? dCol(q.changePct, T) : T.textMuted;

  // Mid price: halfway between sell and buy.
  const mid = ((q.bid || 0) + (q.ask || 0)) / 2;

  // Price texts, and each split into the main part and the last two decimals (shown highlighted,
  // like MT5).
  const bidPriceText = formatDetailPrice(q.bid);
  const askPriceText = formatDetailPrice(q.ask);
  const bidPriceParts = splitFormattedChartTradePrice(bidPriceText);
  const askPriceParts = splitFormattedChartTradePrice(askPriceText);

  // The day's high and low, and where the price sits in that range. It is also shown as a
  // buyers/sellers split.
  const marketSentiment = useMemo(
    () => calculateMarketSentiment(q, dailyRangeCandle),
    [dailyRangeCandle, q],
  );

  const dynHigh = marketSentiment.dayHigh;
  const dynLow = marketSentiment.dayLow;

  // The day's open price: from the daily candle when known, else the quote's open, close or bid.
  const dynOpen = useMemo(() => {
    let baseOpen = q.open ?? q.close ?? q.bid ?? 0;
    if (dailyRangeCandle) {
      baseOpen = dailyRangeCandle.open;
    }

    return baseOpen;
  }, [dailyRangeCandle, q.bid, q.close, q.open]);

  // The day's volume: from the daily candle when positive (or when quote volume is absent),
  // else the quote's backend volume.
  const dynVol = useMemo(() => {
    let baseVol = q.volume;
    if (dailyRangeCandle && (dailyRangeCandle.volume > 0 || baseVol === undefined)) {
      baseVol = dailyRangeCandle.volume;
    }

    return baseVol;
  }, [dailyRangeCandle, q.volume]);

  // The day's range in price and in percent of the low.
  const rng = dynHigh - dynLow;
  const rPct = dynLow > 0 && dynLow !== Infinity ? (rng / dynLow) * 100 : 0;

  // Where the price sits in the day's range, 0 to 100 percent.
  const rangePositionPct = marketSentiment.rangePositionPct;

  // The smallest price step for the shown decimals, and the instrument's point size (server
  // first).
  const pip = 1 / Math.pow(10, d);
  const point = remoteMeta?.point ?? q.point ?? q.tickSize ?? pip;

  // Account leverage as "1:100" style text, or "--".
  const resolvedLeverage = accountSummary?.leverage && accountSummary.leverage > 0
    ? accountSummary.leverage
    : undefined;

  const leverageText = resolvedLeverage && resolvedLeverage > 0
    ? `1:${formatDetailNumber(resolvedLeverage)}`
    : '--';

  // Swap values, and whether any is known.
  const swapLong = resolveDetailNumber(remoteMeta?.swapLong, q.swapLong);
  const swapShort = resolveDetailNumber(remoteMeta?.swapShort, q.swapShort);
  const hasSwapRates = (swapLong !== undefined && Number.isFinite(swapLong))
    || (swapShort !== undefined && Number.isFinite(swapShort));

  // Spread in points: the quote's spread, or calculated from ask minus bid, or 0.
  const rawSpreadPoints = q.spread && q.spread > 0
    ? q.spread
    : Number.isFinite(q.bid) && Number.isFinite(q.ask) && point > 0
      ? Math.abs(q.ask - q.bid) / point
      : 0;

  // Spread in pips. For prices with 5 or 3 decimals one pip is 10 points.
  const spp = (rawSpreadPoints / (d === 5 || d === 3 ? 10 : 1)).toFixed(1);

  // Tick value: from the quote, or a rough guess from the mid price.
  const ctk = q.tickValue ?? (Number.isFinite(mid) && mid > 0 ? 10 / mid : undefined);

  // How many points the sell price moved since the day's open, as text with a + sign when not
  // negative ("--" when unknown).
  const ptsRaw = Number.isFinite(q.bid) && Number.isFinite(dynOpen)
    ? (q.bid - dynOpen) / (pip || 1)
    : Number.NaN;

  const pts = Number.isFinite(ptsRaw) ? `${ptsRaw >= 0 ? '+' : ''}${ptsRaw.toFixed(0)}` : '--';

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

  return (
    // Whole screen.
    <View style={{ flex: 1, backgroundColor: screenBg }}>
      {/* Top bar area, below the status bar, with a thin line at the bottom. */}
      <View style={{
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: screenBg,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
      }}>
        {/* Bar row: back arrow, centered title, and an empty box that keeps the title centered. */}
        <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 }}>
          {/* Back button. Reacts on touch-down for speed. */}
          <Pressable
            onPress={onBack}
            activateOnPressIn
            latencyLabel="quoteInfo.properties.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
            hitSlop={15}
            style={{ width: 42, alignItems: 'flex-start', padding: 4 }}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Title "Quote Details". */}
          <Text style={{ flex: 1, textAlign: 'center', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, color: T.text }}>
            {t('Quote Details')}
          </Text>
          <View style={{ width: 42 }} />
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
          paddingBottom: Math.max(60, insets.bottom + 24),
          paddingTop: 6,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >

        {/* Small warning banner when the live price feed has a problem, with a retry button. */}
        <BrokerFeedHealthBanner
          compact
          latencyLabel="symbolDetails.feedHealth.retry"
          style={{ marginHorizontal: 12, marginBottom: 8 }}
        />

        {/* The big "glass" card. Skip live BlurView inside ScrollView on iOS so CoreAnimation
            never runs nested multi-pass UIVisualEffectView re-blurs on every scroll & price-tick frame. */}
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
            {/* Symbol (without a trailing "m" and "/") and its full name. */}
            <View style={{ flex: 1 }}>
              <Text style={s.hero.sym}>{symbol.replace(/m$/i, '').replace(/\//g, '')}</Text>
              <Text style={s.hero.name}>{meta.name}</Text>
            </View>

            {/* Price Alerts bell (yellow and filled when an alert is set) and Share button. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 6, marginRight: -8 }}>
              {/* Opens on touch-down like the other launchers on this screen.
                  Disabled while a stacked route covers this one, so a queued
                  second touch cannot push Price Alerts twice. */}
              <Pressable style={{ paddingHorizontal: 6, paddingVertical: 4 }}
                accessibilityRole="button" accessibilityLabel={t('Price Alerts')}
                activateOnPressIn
                disabled={!active}
                latencyLabel="quoteInfo.properties.priceAlerts"
                onPress={handleOpenPriceAlerts}>
                <Ionicons name={alertOn ? 'notifications' : 'notifications-outline'} size={22} color={alertOn ? '#FACC15' : T.textSub} />
              </Pressable>

              {/* Share button. */}
              <Pressable style={{ paddingHorizontal: 6, paddingVertical: 4 }} onPress={handleShare}>
                <Ionicons name="share-outline" size={22} color={T.textSub} />
              </Pressable>
            </View>
          </View>

          {/* Big sell price in the change color, with the change pill (arrow and percent) and the
              points moved today. */}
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

            {/* Spread badge at the top. */}
            <View style={s.ticker.spreadBadge}>
              <Text style={s.ticker.spreadVal}>{parseFloat(Number(rawSpreadPoints || 0).toFixed(2)).toString()}</Text>
              <Text style={s.ticker.spreadLbl}>{t('Spread').toUpperCase()}</Text>
            </View>

            {/* Row with the SELL button, the pip badge and the BUY button. */}
            <View style={[s.ticker.inner]}>
              {/* SELL button (red). Disabled and faded when one-click trading is on but the price
                  may not be used. Guests can always tap it (it asks them to log in). */}
              <Pressable
                style={[s.ticker.side, (!isPublicDemoTradePrompt && oneClickAccepted && !quoteActionAvailability.allowed) && { opacity: 0.5 }]}
                disabled={!isPublicDemoTradePrompt && oneClickAccepted && !quoteActionAvailability.allowed}
                onPress={() => handleTrade('sell')}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                unstable_pressDelay={0}
                latencyLabel="symbolDetails.trade.sell"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
              >
                <LinearGradient colors={[isDark ? 'rgba(239,68,68,0.08)' : 'rgba(239,68,68,0.02)', 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFillObject} />

                {/* "SELL" label with a down arrow. */}
                <View style={s.ticker.sideHeader}>
                  <Text style={[s.ticker.sideLabel, { color: T.down }]}>{t('SELL')}</Text>
                  <View style={s.ticker.arrowWrap}>
                    <Ionicons name="caret-down" size={10} color={T.down} style={{ marginTop: 1 }} />
                  </View>
                </View>

                {/* Sell price; the last two decimals are highlighted. Long prices shrink to fit. */}
                <View style={s.ticker.priceWrap}>
                  <Text style={s.ticker.priceBase} numberOfLines={1} adjustsFontSizeToFit>
                    {bidPriceParts.leading}<Text style={[s.ticker.pipHighlight, { color: T.down }]}>{bidPriceParts.trailing}</Text>
                  </Text>
                </View>
              </Pressable>

              {/* Middle column: a thin line and the spread in pips. */}
              <View style={s.ticker.dividerCol}>
                <View style={s.ticker.dividerLine} />
                <View style={s.ticker.pipBadge}>
                  <Text style={s.ticker.pipVal}>{spp}</Text>
                  <Text style={s.ticker.pipUnit}>{t('PIP')}</Text>
                </View>
              </View>

              {/* BUY button (green), with the same rules as SELL. */}
              <Pressable
                style={[s.ticker.side, (!isPublicDemoTradePrompt && oneClickAccepted && !quoteActionAvailability.allowed) && { opacity: 0.5 }]}
                disabled={!isPublicDemoTradePrompt && oneClickAccepted && !quoteActionAvailability.allowed}
                onPress={() => handleTrade('buy')}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                unstable_pressDelay={0}
                latencyLabel="symbolDetails.trade.buy"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
              >
                <LinearGradient colors={[T.upGlow, 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFillObject} />

                {/* "BUY" label with an up arrow. */}
                <View style={s.ticker.sideHeader}>
                  <Text style={[s.ticker.sideLabel, { color: T.up }]}>{t('BUY')}</Text>
                  <View style={s.ticker.arrowWrap}>
                    <Ionicons name="caret-up" size={10} color={T.up} style={{ marginTop: -1 }} />
                  </View>
                </View>

                {/* Buy price with the last two decimals highlighted. */}
                <View style={s.ticker.priceWrap}>
                  <Text style={s.ticker.priceBase} numberOfLines={1} adjustsFontSizeToFit>
                    {askPriceParts.leading}<Text style={[s.ticker.pipHighlight, { color: T.up }]}>{askPriceParts.trailing}</Text>
                  </Text>
                </View>
              </Pressable>
            </View>

            {/* Status line with a dot: "Live Market Data" (green), "Market Closed", or "Market Data
                Unavailable". */}
            <View style={[s.ticker.infoStrip, { justifyContent: 'center' }]}>
              <View style={s.ticker.infoItem}>
                {/* Status dot: green with a glow when open, grey otherwise. */}
                <View style={[
                  s.nav.liveDot,
                  { marginRight: 2, backgroundColor: isMarketOpen ? T.up : T.textMuted, shadowColor: isMarketOpen ? T.up : 'transparent' }
                ]} />

                {/* Status text: open, closed by the server, or no usable data. */}
                <Text style={[s.ticker.infoTxt, { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', letterSpacing: 0.4, color: T.textSub }]}>
                  {isMarketOpen ? t('Live Market Data') : q.tradeAllowed === false ? t('Market Closed') : t('Market Data Unavailable')}
                </Text>
              </View>
            </View>
          </View>

          {/* Four small numbers: mid price, day open, previous price, and volume. */}
          <View style={s.glassHero.metricsRow}>
            <MetricPill label={t('Mid').toUpperCase()} value={formatDetailPrice(mid)} icon="analytics-outline" />
            <MetricPill label={t('Open').toUpperCase()} value={formatDetailPrice(dynOpen)} icon="time-outline" />
            <MetricPill label={t('PREV')} value={formatDetailPrice(q.close ?? q.ask)} icon="calendar-outline" />
            <MetricPill label={t('Vol').toUpperCase()} value={dynVol === undefined ? '--' : dynVol.toLocaleString()} icon="bar-chart-outline" />
          </View>

          {/* Day range card: low on the left, range in percent in the middle, high on the right,
              and a bar showing where the price is. */}
          <View style={s.glassHero.rangeCard}>
            <View style={s.glassHero.rangeTop}>
              {/* Day low (the bid when no low is known). */}
              <View>
                <Text style={s.glassHero.rangeLbl}>{t('LOW')}</Text>
                <Text style={s.glassHero.rangeVal}>{formatDetailPrice(dynLow !== Infinity ? dynLow : q.bid)}</Text>
              </View>

              {/* Day range in percent, in the change color. */}
              <View style={{ alignItems: 'center' }}>
                <Text style={s.glassHero.rangeLbl}>{t('Day Range').toUpperCase()}</Text>
                <Text style={[s.glassHero.rangeVal, { color: col }]}>{(rPct || 0).toFixed(2)}%</Text>
              </View>

              {/* Day high. */}
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.glassHero.rangeLbl}>{t('HIGH')}</Text>
                <Text style={s.glassHero.rangeVal}>{formatDetailPrice(dynHigh)}</Text>
              </View>
            </View>

            {/* The range bar. */}
            <View style={{ paddingHorizontal: 14, paddingTop: 6 }}>
              <RangeBar pos={rangePositionPct} color={col} />
            </View>
          </View>

          {/* Buyers / sellers bar, based on where the price sits in the day's range. */}
          <MomentumBar sentiment={marketSentiment} />
        </View>

        {/* Two action buttons. */}
        <View style={s.act.row}>
          {/* Blue "Trade Now" button with a lightning icon: opens the order ticket. */}
          <Pressable

            // Slightly faded while pressed. Reacts on touch-down for speed on Android.
            style={({ pressed }) => [s.act.btn, s.act.buyBtn, pressed && { opacity: 0.85 }]}
            activateOnPressIn={Platform.OS !== 'ios'}
            activateOnTouchStart={Platform.OS !== 'ios'}
            unstable_pressDelay={0}
            latencyLabel="quoteInfo.properties.tradeNow"
            latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
            onPress={handleTradeNow}
          >
            {/* Blue gradient background, icon and label. */}
            <LinearGradient colors={['#2563EB', '#1D4ED8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFillObject} />
            <Ionicons name="flash" size={15} color="#fff" />
            <Text style={s.act.buyTxt}>{t('Trade Now')}</Text>
          </Pressable>

          {/* "Full Chart" button: switches to the Chart tab on this symbol. */}
          <Pressable
            style={({ pressed }) => [s.act.btn, s.act.chartBtn, pressed && { opacity: 0.85 }]}
            activateOnPressIn={Platform.OS !== 'ios'}
            activateOnTouchStart={Platform.OS !== 'ios'}
            unstable_pressDelay={0}
            latencyLabel="quoteInfo.properties.fullChart"
            onPress={handleOpenFullChart}
          >
            {/* Chart icon and label. */}
            <Ionicons name="stats-chart-outline" size={15} color={isDark ? "#94A3B8" : T.textSub} />
            <Text style={s.act.chartTxt}>{t('Full Chart')}</Text>
          </Pressable>
        </View>

        {/* Contract specification table for the symbol (from the server, with a local fallback). */}
        <View style={{ marginHorizontal: 16, marginTop: 4 }}>
          <SymbolSpecificationSurface
            symbol={symbol}
            instrument={spec.instrument}
            fallbackInstrument={spec.fallbackInstrument}
            requestStatus={spec.requestStatus}
            scrollable={false}
          />
        </View>

      </ScrollView>

      {/* Full specification pop-up, controlled by the open flag above. */}
      <SymbolSpecificationModal
        isOpen={specModalOpen}
        onClose={() => setSpecModalOpen(false)}
        symbol={symbol}
        instrument={spec.instrument}
        fallbackInstrument={spec.fallbackInstrument}
        requestStatus={spec.requestStatus}
      />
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
