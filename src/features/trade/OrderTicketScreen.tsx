/**
 * Trade Feature UI: OrderTicketScreen
 *
 * WHAT THIS FILE DOES (in simple words):
 * Core order-entry screen where a trader opens a brand-new trade on any symbol
 * (for example EURUSD or XAUUSD). Supports both Market Execution (instant BUY
 * or SELL at the live Bid/Ask price) and Pending Orders (Buy/Sell Limit, Stop,
 * and Stop Limit scheduled to trigger at a future price).
 *
 * HOW IT WORKS:
 * 1. Renders an instant launch shell first (`OrderTicketInitialShell`) so opening
 *    the screen feels immediate, then hands off to `OrderTicketInteractiveContent`.
 * 2. Streams live Bid/Ask quotes, fetches broker symbol specs (min/max lot size,
 *    tick precision, stop distance), and queries the server margin calculator
 *    (debounced) to show exact required Margin and Account Leverage.
 * 3. On BUY/SELL or Place Pending tap, validates permissions, investor read-only
 *    status, live quote freshness, trading policy, and session identity before
 *    calling `ordersApi.placeMarketOrder` or `ordersApi.placePendingOrder`.
 * 4. Shows an anchored execution receipt stack (`ChartTradeReceiptStack`) for
 *    live sent/confirmed fills and a feedback overlay (`TradeFeedbackModal`) for
 *    broker rejections or unconfirmed outcomes.
 *
 * WORDS USED:
 * - Bid / Ask / Spread: Sell price (`Bid`), Buy price (`Ask`), and the gap
 *   between them measured in points (`Spread`).
 * - Lots / Volume: Size of the trade; clamped to the symbol's min/max/step rules.
 * - Margin / Leverage: Required collateral calculated by the broker and account
 *   leverage ratio (such as `1:100`).
 * - SL / TP: Stop Loss and Take Profit automatic protection exit prices.
 * - Fill Policy (Immediate or Cancel): Fill what is available immediately and
 *   cancel any unfilled remainder rather than queuing a partial order.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import {
  createContext,
  forwardRef,
  memo,
  useContext,
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
  useImperativeHandle,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppForeground } from '../../hooks/useAppForeground';
import { useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';
import { useQueryClient } from '@tanstack/react-query';
import { useUserPreferences } from '../../state/userPreferences';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLogin, resolveTradingLoginString, useResolvedTradingLogin } from '../../state/tradingLogin';
import { ordersApi } from '../../api/orders';
import { scheduleMarketOrderSummaryRefresh } from '../../query/orders';
import { resolveBrokerExecutionEvidence } from '../../api/orders/executionEvidence';
import { isMarketOrderFeedbackCurrent } from '../../api/orders/marketOrderFeedback';
import { createMarketOrderIntentId } from '../../api/orders/marketOrderInFlight';
import { useAccountSummary } from '../../query/account';
import { useMarginCalculation } from '../../query/calculators';
import type { MarginCalcPayload } from '../../api/calculators';
import { useInstrumentMeta } from '../../query/instruments';
import { useMarketSymbols } from '../../query/market';
import { checkOrderPolicy } from '../../services/tradingPolicy';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { GDark, GLight } from '../../ui/theme/glass';
import { formatBackendPrice } from '../../utils/backendPrice';
import {
  ORDER_TICKET_MARGIN_DEBOUNCE_MS,
  orderTicketMarginDisplay,
  resolveOrderTicketRequiredMargin,
} from './orderTicketBackendValues';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';
import {
  getCurrentLiveQuoteSnapshot,
  useLiveQuoteSnapshot,
  useLiveQuoteSubscription,
} from '../quotes/useLiveQuotes';
import { normalizeSymbol } from '../../domain/symbols';
import { normalizeQuoteTickTimestampToMs } from '../../api/ws/quoteTimestamp';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveSessionQuoteActionAvailability,
} from '../../market/quoteIntegrity';
import { assertTradeSide, normalizeTradeSide, TRADE_SIDE, type TradeSide } from '../../domain/tradeSide';
import { classifyTradingError, createFrontendTradingError } from '../../api/tradingErrors';
import { TradeFeedbackModal, TRADE_MODAL_INITIAL, type TradeFeedbackState } from '../../ui/components/TradeFeedbackModal';
import { resolveConfirmedTradeReceipt } from '../../ui/components/tradeFeedbackPresentation';
import {
  ChartTradeReceiptStack,
  createChartTradeReceiptStackController,
} from '../chart/components/ChartTradeReceiptStack';
import { FastPressable } from '../../ui/components/FastPressable';
import { ActionSheet } from '../../ui/components/ActionSheet';
import { useDeferredRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS, runImmediateAction } from '../../utils/actionLatency';
import { useTranslation } from '../../i18n/useTranslation';
import { OrderTicketLaunchShell } from './OrderTicketLaunchShell';

// The iPhone look of this screen. It only draws; all the trading logic stays in this file.
import { OrderTicketIosLayout } from './OrderTicketIosLayout';
import {
  getOrderTicketOriginHref,
  hideOrderTicketLaunch,
  resolveOrderTicketOrigin,
} from './orderTicketLaunchController';
import {
  formatTradeVolume,
  incrementTradeVolume,
  isValidTradeVolume,
  normalizeTradeVolume,
  sanitizeTradeVolumeDraft,
} from '../../utils/tradeVolume';
import {
  CHART_ORDER_TYPES,
  getChartOrderSide,
  isPendingChartOrderType,
  isStopLimitChartOrderType,
  resolveDefaultStopLimitPrice,
  supportsChartTradeFillPolicy,
  type ChartOrderType,
} from '../chart/chartTradeOrderUtils';
import {
  ALL_ORDER_FILL_POLICIES,
  FILL_POLICY_LABELS,
  resolveDefaultFillPolicy,
  type OrderFillPolicy,
} from './fillPolicy';
import {
  clampDeviationPoints,
  extractRequoteDetails,
  isExecutionModeSupported,
  isLocalBinaryBridgeUrl,
  parseDeviationPoints,
  resolveExecutionModeLabel,
  resolveInstrumentExecutionMode,
  resolveSupportedFillPoliciesForExecutionMode,
} from './executionMode';
import { useRequestQuoteFlow } from './useRequestQuoteFlow';
import {
  REQUOTE_PROMPT_INITIAL,
  RequotePromptModal,
  type RequotePromptState,
} from './RequotePromptModal';
import { resolveChartSymbolFullName } from '../chart/chartSymbolMetadata';
import { redactDiagnosticValue, redactSensitiveString } from '../../utils/securityRedaction';
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionProvenance,
  subscribeActiveBrokerSession,
  isActiveBrokerSessionProvenanceCurrent,
} from '../../state/activeBrokerSession';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import {
  resolveOrderTicketDefaultPendingPrice,
  resolveOrderTicketPendingOffset,
  resolveOrderTicketPriceDecimals,
  resolveOrderTicketStopLimitOffset,
  roundOrderTicketPrice,
} from './orderTicketPreviewUtils';
import {
  getActiveSltpUnavailableMessage,
  isPendingOrderTypeBackendLocked,
  isPendingOrderPlacementBackendLocked,
  isNewMarketOrderProtectionBackendLocked,
  isPendingOrderProtectionBackendLocked,
  SLTP_COMING_SOON_TITLE,
} from './tradeBackendCapabilities';
import { PENDING_ORDER_PREVIEW_MESSAGE } from '../../config/pendingOrderAvailability';
import { PendingOrderFields } from './PendingOrderFields';
import { pendingMinimumDistance, pendingExpiry, pendingPriceRulesReady, validatePendingOrder, type PendingTimeInForce } from '../../domain/pendingOrders';
import { normalizePendingOrderType } from '../../api/orders/pendingOrderPayload';
import {
  publishChartProtectionDraftExecution,
  publishChartProtectionDraftSubmission,
  releaseChartProtectionDraftSubmission,
} from '../chart/chartProtectionDraftLifecycle';
import { markTradeIntent } from '../../utils/tradeIntent';
import { createOrderTicketReceiptAnchor, type OrderTicketReceiptAnchor } from './orderTicketReceiptAnchor';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/* Main screen */
// Action model driving the lower market execution BUY and SELL buttons.
type OrderTicketTradeAction = {
  side: TradeSide;
  marketLabel: 'BUY' | 'SELL';
  execStyle: object;
  execTestID: string;
};

const ORDER_TICKET_FULL_CONTENT_DELAY_MS = 0;

// True on iPhone: the ticket body is then drawn by OrderTicketIosLayout.tsx instead of the layout
// in this file. Android never uses it.
const ORDER_TICKET_IOS_LAYOUT = Platform.OS === 'ios';

const ORDER_TICKET_DIAGNOSTICS_ENABLED =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_CHART_TRADE === 'true';

// Optional debug loggers (enabled only when EXPO_PUBLIC_DEBUG_CHART_TRADE=true) that redact secrets before printing.
const logOrderTicketDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (ORDER_TICKET_DIAGNOSTICS_ENABLED) console.log(...args.map(redactDiagnosticValue));
};

const warnOrderTicketDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (ORDER_TICKET_DIAGNOSTICS_ENABLED) console.log(...args.map(redactDiagnosticValue));
};

// Validates and formats positive account leverage numbers into standard ratio text (such as "1:100").
const isOrderTicketLeverageValue = (value: number | null | undefined): value is number => (
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value > 0
);

const formatOrderTicketLeverage = (value: number) => `1:${value}` as const;

/**
 * Main Order Ticket screen for placing new trades. Orchestrates order type tabs (Market, Limit, Stop), lot size, and SL/TP fields.
 */
export function OrderTicketScreen() {
  const isScreenFocused = useIsFocused();
  const contentReady = useDeferredRouteContentReady(ORDER_TICKET_FULL_CONTENT_DELAY_MS, isScreenFocused);
  // The full-content delay is 0, so `contentReady` is true synchronously on Frame 0
  // when this screen is focused: the interactive ticket mounts atomically with the
  // native sheet transition on iOS and Android, with no mid-transition shell swap.
  // The lightweight shell below is only shown while `contentReady` is still false.
  const isNativeMobileOrderTicket = Platform.OS === 'ios' || Platform.OS === 'android';
  const wasFocusedRef = useRef(false);

  // Dismiss the pre-launch handoff shell whenever this route loses focus after having been active.
  useEffect(() => {
    if (isScreenFocused) {
      wasFocusedRef.current = true;
      return;
    }

    // A warmed route can mount once while still unfocused. Only dismiss the
    // optimistic shell after a real focused -> blurred transition.
    if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      hideOrderTicketLaunch();
    }
  }, [isScreenFocused]);

  // Once the interactive ticket is ready under the stack, drop the handoff
  // shell so Back only pops one layer (no double shell + stack lag).
  useEffect(() => {
    if (!isScreenFocused || !contentReady) {
      return;
    }

    hideOrderTicketLaunch();
  }, [contentReady, isScreenFocused]);

  // On iOS and Android, keep the last rendered view intact during the OS native pop animation
  // so the screen never flashes blank mid-transition; live queries and subscriptions already
  // stop immediately via `isScreenFocused`.
  if (!isScreenFocused && !isNativeMobileOrderTicket) {
    return null;
  }

  if (!contentReady) {
    return <OrderTicketInitialShell />;
  }
  return <OrderTicketInteractiveContent />;
}

/**
 * A placeholder loading shell displayed while the Order Ticket fetches initial quote and configuration data.
 */
function OrderTicketInitialShell() {
  const { symbol: routeSymbol, origin } = useLocalSearchParams<{ symbol?: string; origin?: string }>();
  const symbol = normalizeSymbol(routeSymbol || 'EURUSD');
  const originHref = getOrderTicketOriginHref(resolveOrderTicketOrigin(origin));
  const router = useRouter();
  const backNavigationStartedRef = useRef(false);

  // Safely returns to the screen that launched Order Ticket (Chart, Quotes, or Trade) if the user backs out during loading.
  const handleBack = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;
    hideOrderTicketLaunch();
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      safeRouterBack(router, originHref);
      return;
    }
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, originHref);
    });
  }, [originHref, router]);

  // `app/_layout.tsx` already declares `headerShown: false` in `orderTicketSheetOptions`.
  // Avoid setting Stack screen options inline here, which calls `navigation.setOptions`
  // mid-presentation and forces iOS `RNSModalScreen` to recreate `UISheetPresentationController`
  // detents during sheet layout.
  return (
    <OrderTicketLaunchShell
      symbol={symbol}
      active
      onBack={handleBack}
      backLatencyLabel="orderTicket.route.shell.back"
    />
  );
}

type OrderTicketSymbolPickerSheetHostHandle = {
  open: () => void;
};

type OrderTicketSymbolPickerSheetHostProps = {
  actions: ComponentProps<typeof ActionSheet>['actions'];
};

const ORDER_TICKET_SYMBOL_PICKER_VISUAL_KEY = 'orderTicket.symbolPicker';
const lastOrderTicketReceiptGeometry: Parameters<OrderTicketReceiptAnchor['update']>[0] = {};
const NOOP_REQUEST_QUOTE_COUNTDOWN_SUBSCRIBE = () => () => undefined;
const ZERO_REQUEST_QUOTE_COUNTDOWN_SNAPSHOT = () => 0;

/**
 * Isolated 10 Hz countdown leaf for Request Execution quotes so the full
 * OrderTicketScreen does not re-render while a dealer quote timer ticks down.
 */
const RequestQuoteCountdownLabel = memo(function RequestQuoteCountdownLabel({
  subscribeCountdown,
  getRemainingMs,
  isExpired,
  expiredLabel,
  style,
  expiredColor,
}: {
  subscribeCountdown: (listener: () => void) => () => void;
  getRemainingMs: () => number;
  isExpired: boolean;
  expiredLabel: string;
  style: ComponentProps<typeof Text>['style'];
  expiredColor: string;
}) {
  const remainingMs = useSyncExternalStore(
    subscribeCountdown,
    getRemainingMs,
    getRemainingMs,
  );
  const expired = isExpired || remainingMs <= 0;

  return (
    <Text style={[style, expired && { color: expiredColor }]}>
      {expired ? expiredLabel : `${(remainingMs / 1000).toFixed(1)}s`}
    </Text>
  );
});

type OrderTicketIosLayoutWithCountdownProps = ComponentProps<typeof OrderTicketIosLayout> & {
  subscribeRequestQuoteCountdown: (listener: () => void) => () => void;
  getRequestQuoteRemainingMs: () => number;
};

/**
 * Keeps 10 Hz Request-Quote countdown subscriptions scoped inside the iOS layout
 * leaf so OrderTicketInteractiveContent never re-renders at 10 Hz during countdowns.
 */
const OrderTicketIosLayoutWithCountdown = memo(function OrderTicketIosLayoutWithCountdown({
  requestQuoteState,
  subscribeRequestQuoteCountdown,
  getRequestQuoteRemainingMs,
  ...layoutProps
}: OrderTicketIosLayoutWithCountdownProps) {
  const countdownActive =
    requestQuoteState?.phase === 'quoted' &&
    Boolean(requestQuoteState.quote) &&
    !requestQuoteState.isExpired;
  const remainingMs = useSyncExternalStore(
    countdownActive ? subscribeRequestQuoteCountdown : NOOP_REQUEST_QUOTE_COUNTDOWN_SUBSCRIBE,
    countdownActive ? getRequestQuoteRemainingMs : ZERO_REQUEST_QUOTE_COUNTDOWN_SNAPSHOT,
    countdownActive ? getRequestQuoteRemainingMs : ZERO_REQUEST_QUOTE_COUNTDOWN_SNAPSHOT,
  );
  const liveRequestQuoteState = useMemo(
    () =>
      requestQuoteState
        ? {
            ...requestQuoteState,
            remainingMs: countdownActive ? remainingMs : requestQuoteState.remainingMs,
            isExpired: requestQuoteState.isExpired || (countdownActive && remainingMs <= 0),
          }
        : undefined,
    [countdownActive, remainingMs, requestQuoteState],
  );

  return <OrderTicketIosLayout {...layoutProps} requestQuoteState={liveRequestQuoteState} />;
});

/**
 * Retained route-local sheet host. It owns only picker visibility so opening
 * the dollar menu never reconciles the live quote, graph, and order form tree.
 */
const OrderTicketSymbolPickerSheetHost = memo(forwardRef<
  OrderTicketSymbolPickerSheetHostHandle,
  OrderTicketSymbolPickerSheetHostProps
>(function OrderTicketSymbolPickerSheetHost({ actions }, ref) {
  const { t } = useTranslation();
  const [symbolPickerOpen, setSymbolPickerOpen] = useState(false);
  const open = useCallback(() => setSymbolPickerOpen(true), []);
  const close = useCallback(() => setSymbolPickerOpen(false), []);

  useImperativeHandle(ref, () => ({ open }), [open]);

  if (!symbolPickerOpen) {
    return null;
  }

  return (
    <ActionSheet
      visible={symbolPickerOpen}
      onClose={close}
      title={t('Select Symbol')}
      searchable
      compactText
      presentation="mt5Plain"
      deferOffscreenActions
      maximumVisibleActionRows={9}
      detent="large"
      instantOpen
      entryMotion="mt5Slide"
      immediateHostHideOnClose
      visualKey={ORDER_TICKET_SYMBOL_PICKER_VISUAL_KEY}
      runActionAfterClose={false}
      keepFullHeightOnKeyboard
      actions={actions}
    />
  );
}));

type OrderTicketEmbeddedHostConfig = Readonly<{
  symbol: string;
  initialOrderType: ChartOrderType;
  active: boolean;
  modifyPositionLabel?: string;
  onSelectModifyPosition?: () => void;
  onBack: () => void;
}>;

const OrderTicketEmbeddedContext = createContext<OrderTicketEmbeddedHostConfig | null>(null);

/**
 * Embedded New Order host used when switching from iOS Modify Position into
 * Market Execution or any of the 6 Pending Order types right in place.
 */
export function EmbeddedOrderTicketScreen(config: OrderTicketEmbeddedHostConfig) {
  return (
    <OrderTicketEmbeddedContext.Provider value={config}>
      <OrderTicketInteractiveContent />
    </OrderTicketEmbeddedContext.Provider>
  );
}

/**
 * The fully loaded, interactive portion of the Order Ticket containing the trade forms and order type tabs.
 */
function OrderTicketInteractiveContent() {
  const embeddedHost = useContext(OrderTicketEmbeddedContext);

  // Route params let chart and quote screens open the ticket with a specific
  // symbol, initial trade side, or order comment.
  const {
    symbol: routeSymbol,
    comment: routeComment,
    side: routeSideParam,
    sl: routeSlParam,
    tp: routeTpParam,
    protectionDraftId: routeProtectionDraftIdParam,
    origin,
  } = useLocalSearchParams<{
    symbol?: string;
    comment?: string;
    side?: string;
    sl?: string;
    tp?: string;
    protectionDraftId?: string;
    origin?: string;
  }>();

  const resolvedOrigin = resolveOrderTicketOrigin(origin);
  const originHref = getOrderTicketOriginHref(resolvedOrigin);
  const routeInitialSymbol = String(embeddedHost?.symbol || routeSymbol || 'EURUSD').trim() || 'EURUSD';
  const routeProtectionDraftId =
    typeof routeProtectionDraftIdParam === 'string'
      ? routeProtectionDraftIdParam.trim()
      : '';

  const [symbol, setSymbol] = useState(routeInitialSymbol);
  const routeSymbolRef = useRef(routeInitialSymbol);
  const routeSide = normalizeTradeSide(routeSideParam);
  const initialRouteSlPrice = Number(routeSlParam);
  const initialRouteTpPrice = Number(routeTpParam);
  const initialMarketProtectionBackendLocked = isNewMarketOrderProtectionBackendLocked();
  const initialSlPrice = !initialMarketProtectionBackendLocked
    && Number.isFinite(initialRouteSlPrice)
    && initialRouteSlPrice > 0
    ? initialRouteSlPrice
    : 0;

  const initialTpPrice = !initialMarketProtectionBackendLocked
    && Number.isFinite(initialRouteTpPrice)
    && initialRouteTpPrice > 0
    ? initialRouteTpPrice
    : 0;

  const insets = useSafeAreaInsets();
  const rawDims = typeof useWindowDimensions === 'function' ? useWindowDimensions() : undefined;
  const windowWidth = typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0 ? rawDims.width : 390;
  const windowFontScale = typeof rawDims?.fontScale === 'number' && Number.isFinite(rawDims.fontScale) && rawDims.fontScale > 0 ? rawDims.fontScale : 1;
  const stackSltpRow = windowWidth < 360 || windowFontScale > 1.25;
  const compactQuickPills = windowWidth < 340 || windowFontScale >= 1.4;
  const router = useRouter();
  const routeFocused = useIsFocused();
  const isScreenFocused = embeddedHost ? embeddedHost.active : routeFocused;
  const appForeground = useAppForeground();
  const backNavigationStartedRef = useRef(false);
  const symbolPickerSheetRef = useRef<OrderTicketSymbolPickerSheetHostHandle>(null);
  const accountDetails = useUserPreferences((s) => s.accountDetails);
  const tradeVolume = useUserPreferences((s) => s.tradeVolume);
  const setTradeVolume = useUserPreferences((s) => s.setTradeVolume);
  const brokerId = useUserPreferences((s) => s.brokerId);
  const T = useTheme();
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // The outer route already painted its shell. Start values now,
  // without another timer for each section.
  const routeQueriesActive = isScreenFocused;
  const { data: marketSymbols = [], isFetching: marketSymbolsFetching } = useMarketSymbols(routeQueriesActive);

  // Prompt unauthenticated demo users to log in before trading as soon as the ticket gains focus.
  useEffect(() => {
    if (!isScreenFocused || useUserPreferences.getState().isLoggedIn) return;
    requestOrrnnDemoTradeAuth({ kind: 'order-ticket', symbol: routeSymbol, side: routeSide ?? undefined, volume: tradeVolume, origin: resolvedOrigin });
  }, [isScreenFocused, routeSymbol, routeSide, tradeVolume, resolvedOrigin]);

  // Reset the duplicate-back navigation guard whenever the screen becomes focused again.
  useEffect(() => {
    if (isScreenFocused) {
      backNavigationStartedRef.current = false;
    }
  }, [isScreenFocused]);

  // Pops back to the originating tab (Chart, Quotes, or Trade) after the press frame paints smoothly.
  const handleOrderTicketBack = useCallback(() => {
    if (embeddedHost?.onBack) {
      embeddedHost.onBack();
      return;
    }

    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;

    // Drop any leftover handoff shell first. On iOS and Android, pop immediately so the OS
    // built-in Stack transition begins the native exit animation on Frame 0.
    hideOrderTicketLaunch();
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      safeRouterBack(router, originHref);
      return;
    }
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, originHref);
    });
  }, [embeddedHost, originHref, router]);

  // Update the active ticket symbol if a new navigation call passes a different route symbol param.
  useEffect(() => {
    if (routeSymbolRef.current === routeInitialSymbol) {
      return;
    }

    routeSymbolRef.current = routeInitialSymbol;
    setSymbol(routeInitialSymbol);
  }, [routeInitialSymbol]);

  const SELL_C = T.trading.sell.primary;
  const BUY_C = T.trading.buy.primary;

  // The order type decides whether this ticket submits immediately or prepares
  // a pending order with an editable trigger price.
  const [orderType, setOrderType] = useState<ChartOrderType>('Market Execution');
  const embeddedInitialOrderTypeRef = useRef<ChartOrderType | null>(null);
  useEffect(() => {
    const nextOrderType = embeddedHost?.initialOrderType;
    if (!nextOrderType || embeddedInitialOrderTypeRef.current === nextOrderType) {
      return;
    }
    embeddedInitialOrderTypeRef.current = nextOrderType;
    setOrderType(nextOrderType);
  }, [embeddedHost?.initialOrderType]);
  const { data: instrumentMeta } = useInstrumentMeta(symbol, routeQueriesActive);
  const symbolExecutionMode = useMemo(
    () => resolveInstrumentExecutionMode(instrumentMeta),
    [instrumentMeta],
  );
  const executionModeLabel = resolveExecutionModeLabel(symbolExecutionMode);
  const executionModeSupported = isExecutionModeSupported(symbolExecutionMode);
  const supportedFillPolicies = useMemo(
    () => resolveSupportedFillPoliciesForExecutionMode(instrumentMeta, orderType, symbolExecutionMode),
    [instrumentMeta, orderType, symbolExecutionMode],
  );
  const [fillPolicy, setFillPolicy] = useState<OrderFillPolicy>(() =>
    resolveDefaultFillPolicy(instrumentMeta, 'Market Execution'),
  );
  const [fillPolicyExplicitlySelected, setFillPolicyExplicitlySelected] = useState(false);
  const handleSelectFillPolicy = useCallback((nextPolicy: OrderFillPolicy) => {
    setFillPolicyExplicitlySelected(true);
    setFillPolicy(nextPolicy);
  }, []);
  useEffect(() => {
    setFillPolicyExplicitlySelected(false);
  }, [symbol, orderType]);
  useEffect(() => {
    setFillPolicy((current) =>
      supportedFillPolicies.includes(current)
        ? current
        : resolveDefaultFillPolicy(instrumentMeta, orderType),
    );
  }, [instrumentMeta, orderType, supportedFillPolicies]);

  // Broker metadata defines the valid lot range and step size for the symbol.
  const volumeBounds = useMemo(
    () => ({
      minVolume: instrumentMeta?.minVolume,
      maxVolume: instrumentMeta?.maxVolume,
      stepVolume: instrumentMeta?.stepVolume,
    }),
    [instrumentMeta?.maxVolume, instrumentMeta?.minVolume, instrumentMeta?.stepVolume],
  );

  const [volume, setVolume] = useState(() => normalizeTradeVolume(tradeVolume, volumeBounds));
  const [volumeInput, setVolumeInput] = useState(() => formatTradeVolume(tradeVolume, volumeBounds));
  const volumeRef = useRef(volume);
  const volumeInputRef = useRef(volumeInput);
  const volumeInputFocusedRef = useRef(false);
  const volumeDraftDirtyRef = useRef(false);
  const [slEnabled, setSlEnabled] = useState(initialSlPrice > 0);
  const [slPrice, setSlPrice] = useState(initialSlPrice);
  const [tpEnabled, setTpEnabled] = useState(initialTpPrice > 0);
  const [tpPrice, setTpPrice] = useState(initialTpPrice);
  const [symbolCatalogReady, setSymbolCatalogReady] = useState(false);

  // Defer sorting the full broker symbol catalog until one frame after mount so the order form paints first.
  useEffect(() => {
    if (!isScreenFocused || symbolCatalogReady) {
      return;
    }

    const frameId = requestAnimationFrame(() => {
      setSymbolCatalogReady(true);
    });

    return () => cancelAnimationFrame(frameId);
  }, [isScreenFocused, symbolCatalogReady]);

  // Builds a deduplicated, alphabetically sorted list of tradable symbols for the top-right "$" symbol picker.
  const availableSymbols = useMemo(() => {
    if (!symbolCatalogReady) {
      return [];
    }

    const seen = new Set<string>();
    const options: string[] = [];
    const addSymbol = (candidate: string | undefined) => {
      const nextSymbol = String(candidate || '').trim();
      if (!nextSymbol || seen.has(nextSymbol)) {
        return;
      }

      seen.add(nextSymbol);
      options.push(nextSymbol);
    };

    marketSymbols
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b))
      .forEach(addSymbol);

    return options;
  }, [marketSymbols, symbolCatalogReady]);

  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // Opens the isolated symbol picker sheet immediately on touch.
  const handleOpenSymbolPicker = useCallback(() => {
    runImmediateAction('orderTicket.symbol.open', () => {
      setSymbolCatalogReady(true);
      symbolPickerSheetRef.current?.open();
    });
  }, []);

  // Switches the active symbol on the ticket when the trader picks a new instrument from the sheet.
  const handleSymbolSelect = useCallback((nextSymbol: string) => {
    const normalizedNextSymbol = nextSymbol.trim();

    if (!normalizedNextSymbol || normalizedNextSymbol === symbol) {
      return;
    }

    setSymbol(normalizedNextSymbol);
  }, [symbol]);

  // Formats every available symbol into an action-sheet row with its full instrument name and selected indicator.
  const symbolPickerActions = useMemo(() => {
    if (!availableSymbols.length) {
      return [{
        label: marketSymbolsFetching ? t('Loading symbols...') : t('No symbols available'),
        disabled: true,
      }];
    }

    return availableSymbols.map((candidate) => ({
      label: candidate.replace(/\//g, ''),
      subtitle: candidate === symbol
        ? `${t('Selected')} - ${resolveChartSymbolFullName(candidate)}`
        : resolveChartSymbolFullName(candidate),
      onPress: () => handleSymbolSelect(candidate),
    }));
  }, [availableSymbols, handleSymbolSelect, marketSymbolsFetching, symbol, t]);

  // Market BUY/SELL executions and broker rejections share one feedback surface,
  // without device vibration. Confirmed fills use its RTX5 execution receipt.
  const [modalState, setModalState] = useState<TradeFeedbackState>({
    visible: false,
    type: 'error',
    title: '',
    message: '',
  });
  const [requotePrompt, setRequotePrompt] = useState<RequotePromptState>(REQUOTE_PROMPT_INITIAL);
  const [deviationInput, setDeviationInput] = useState('0');

  // Tracks the floating execution receipt stack and caches layout geometry so receipts appear cleanly above the action buttons.
  const [orderTicketReceiptController] = useState(createChartTradeReceiptStackController);
  const [orderTicketReceiptAnchor] = useState<OrderTicketReceiptAnchor>(() => {
    const anchor = createOrderTicketReceiptAnchor();
    if (Object.keys(lastOrderTicketReceiptGeometry).length > 0) {
      anchor.update({ ...lastOrderTicketReceiptGeometry, scrollOffset: 0 });
    }

    const baseUpdate = anchor.update;

    return {
      ...anchor,
      update(patch) {
        Object.assign(lastOrderTicketReceiptGeometry, patch);
        baseUpdate(patch);
      },
    };
  });

  // Routes confirmed fills to the inline receipt stack and surfaces rejections or unconfirmed errors in the feedback dialog.
  const nextReceiptIdRef = useRef(1);
  const showModal = useCallback((
    state: TradeFeedbackState,
    receiptId?: number,
    unresolvedStatus?: 'failed' | 'unconfirmed',
  ) => {
    const submitted = receiptId === undefined ? undefined
      : orderTicketReceiptController.getSnapshot().find(event => event.queueId === receiptId);

    // Unmount/account cleanup must not resurrect an old submitted receipt.
    if (receiptId !== undefined && !submitted) return;
    const receipt = resolveConfirmedTradeReceipt(state);
    if (receipt) {
      orderTicketReceiptController.applyEvent({
        queueId: receiptId ?? nextReceiptIdRef.current++,
        status: 'confirmed',
        side: receipt.side,
        symbol: receipt.symbol,
        volume: Number(state.volume),
        feedback: state,
      });

      setModalState(current => current.visible ? TRADE_MODAL_INITIAL : current);
      return;
    }

    if (submitted) {
      orderTicketReceiptController.applyEvent({
        ...submitted,
        status: unresolvedStatus ?? (state.type === 'error' ? 'failed' : 'unconfirmed'),
        feedback: state,
      });

      setModalState(current => current.visible ? TRADE_MODAL_INITIAL : current);
      return;
    }

    // Keep rejection and incomplete-execution details; never mark them done.
    setModalState(state);
  }, [orderTicketReceiptController]);

  // Clear visible trade receipts and dialogs immediately whenever the user switches broker accounts or leaves this screen.
  useEffect(() => {
    let namespace = captureActiveBrokerSessionProvenance()?.cacheNamespace;
    const unsubscribe = subscribeActiveBrokerSession(() => {
      const nextNamespace = captureActiveBrokerSessionProvenance()?.cacheNamespace;
      if (nextNamespace !== namespace) {
        namespace = nextNamespace;
        orderTicketReceiptController.clear();
        setModalState(TRADE_MODAL_INITIAL);
        if (typeof setRequotePrompt === 'function' && typeof REQUOTE_PROMPT_INITIAL !== 'undefined') {
          setRequotePrompt(REQUOTE_PROMPT_INITIAL);
        }
      }
    });

    return () => {
      unsubscribe();
      orderTicketReceiptController.clear();
    };
  }, [orderTicketReceiptController]);

  // Dismisses the trade feedback dialog when the user taps OK/Close.
  const handleModalClose = useCallback(() => {
    setModalState(prev => ({ ...prev, visible: false }));
  }, []);

  // Keep the editable volume field aligned with saved preferences and the
  // latest broker volume limits without overwriting an actively typed draft.
  useEffect(() => {
    const normalized = normalizeTradeVolume(tradeVolume, volumeBounds);
    if (volumeInputFocusedRef.current && volumeDraftDirtyRef.current) {
      return;
    }
    volumeRef.current = normalized;
    setVolume(normalized);
    if (!volumeInputFocusedRef.current) {
      const formatted = formatTradeVolume(normalized, volumeBounds);
      volumeInputRef.current = formatted;
      setVolumeInput(formatted);
    }
  }, [tradeVolume, volumeBounds]);

  // Live WebSocket pricing drives the BID/ASK buttons and every price preview.
  // Seed from the shared watchlist snapshot — the price the user was just
  // looking at on the Quotes screen — so BID/ASK render real values in the
  // first frame instead of "--" while this route's own subscription warms up.
  useLiveQuoteSubscription(symbol, routeQueriesActive);
  // LiveTicketPrices self-subscribes at 33ms on iOS, so once an initial priced quote is
  // available the parent screen commits at a calm cadence (500ms on iOS Market Execution,
  // 150ms otherwise) while execution always reads fresh unthrottled quotes via getCurrentLiveQuoteSnapshot.
  const hasSeededLiveQuoteRef = useRef(false);
  const currentInitialSnap = getCurrentLiveQuoteSnapshot(symbol);
  if (typeof currentInitialSnap?.bid === 'number' && currentInitialSnap.bid > 0 && typeof currentInitialSnap?.ask === 'number' && currentInitialSnap.ask > 0) {
    hasSeededLiveQuoteRef.current = true;
  }
  const parentQuoteCommitIntervalMs = !hasSeededLiveQuoteRef.current
    ? 33
    : ORDER_TICKET_IOS_LAYOUT && orderType === 'Market Execution'
      ? 500
      : 150;
  const liveQuote = useLiveQuoteSnapshot(symbol, isScreenFocused, parentQuoteCommitIntervalMs);
  const BID = typeof liveQuote?.bid === 'number' && liveQuote.bid > 0 ? liveQuote.bid : 0;
  const ASK = typeof liveQuote?.ask === 'number' && liveQuote.ask > 0 ? liveQuote.ask : 0;
  if (BID > 0 && ASK > 0) {
    hasSeededLiveQuoteRef.current = true;
  }
  const tickTimestamp =
    liveQuote?.feedTickAt
    ?? liveQuote?.lastTickAt
    ?? liveQuote?.lastReceivedAt
    ?? null;

  // Re-check quote freshness once per second while focused and foregrounded so if the live price stream goes silent, trading buttons disable promptly.
  const [quoteFreshnessNow, setQuoteFreshnessNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isScreenFocused || !appForeground) return;
    const timer = setInterval(() => {
      const now = Date.now();
      if (resolveSessionQuoteActionAvailability(executableLiveQuoteRef.current, now).allowed !== quoteAllowedRef.current) {
        setQuoteFreshnessNow(now);
      }
    }, 1_000);

    return () => clearInterval(timer);
  }, [appForeground, isScreenFocused]);

  const quoteTimeMs = normalizeQuoteTickTimestampToMs(
    liveQuote?.lastReceivedAt
      ?? liveQuote?.lastTickAt
      ?? tickTimestamp,
  );

  // Same executable shape for UI disable + submit recheck. Spreading liveQuote
  // alone used to drop normalized bid/ask/receipt time on the press path and
  // show a false "live quote is stale" while the tiles still had prices.
  const executableLiveQuote = liveQuote
    ? {
        ...liveQuote,
        bid: BID,
        ask: ASK,
        lastReceivedAt: quoteTimeMs ?? liveQuote.lastReceivedAt ?? liveQuote.lastTickAt,
        feedTickAt: liveQuote.feedTickAt ?? liveQuote.lastTickAt,
        transport: liveQuote.transport ?? ('websocket' as const),
      }
    : null;

  const quoteActionAvailability = resolveSessionQuoteActionAvailability(
    executableLiveQuote,
    Math.max(Date.now(), quoteFreshnessNow),
  );

  const quoteIsUnavailable = !quoteActionAvailability.allowed;
  const executableLiveQuoteRef = useRef(executableLiveQuote);
  executableLiveQuoteRef.current = executableLiveQuote;
  const quoteAllowedRef = useRef(quoteActionAvailability.allowed);
  quoteAllowedRef.current = quoteActionAvailability.allowed;
  const quoteUnavailableMessage = quoteActionBlockMessage(quoteActionAvailability);
  const resolveCurrentQuoteAvailability = () =>
    resolveSessionQuoteActionAvailability(executableLiveQuote, Date.now());
  // At submit time, read the fresh unthrottled live quote directly from the quote store
  // (falling back to the rendered `executableLiveQuote` if null/unpriced) so trade
  // submission and Instant Execution pricing never use a render-throttled or scroll-paused quote.
  const resolveFreshSubmitQuoteAvailability = () => {
    const latest = getCurrentLiveQuoteSnapshot(symbol);
    const latestBid = typeof latest?.bid === 'number' && latest.bid > 0 ? latest.bid : 0;
    const latestAsk = typeof latest?.ask === 'number' && latest.ask > 0 ? latest.ask : 0;
    if (latest && latestBid > 0 && latestAsk > 0) {
      const latestTickTimestamp =
        latest.feedTickAt
        ?? latest.lastTickAt
        ?? latest.lastReceivedAt
        ?? null;
      const latestQuoteTimeMs = normalizeQuoteTickTimestampToMs(
        latest.lastReceivedAt
          ?? latest.lastTickAt
          ?? latestTickTimestamp,
      );
      return resolveSessionQuoteActionAvailability(
        {
          ...latest,
          bid: latestBid,
          ask: latestAsk,
          lastReceivedAt: latestQuoteTimeMs ?? latest.lastReceivedAt ?? latest.lastTickAt,
          feedTickAt: latest.feedTickAt ?? latest.lastTickAt,
          transport: latest.transport ?? ('websocket' as const),
        },
        Date.now(),
      );
    }
    return resolveCurrentQuoteAvailability();
  };
  const isMarketExecution = orderType === 'Market Execution';

  const loginStr = resolveTradingLoginString();

  // Reactive numeric login — the codebase's standard source for query hooks
  // keyed by account login (see useResolvedTradingLogin docs).
  const loginNum = useResolvedTradingLogin();
  const { data: accountSummary, isError: accountSummaryError } = useAccountSummary(loginStr, {
    enabled: routeQueriesActive && !ORDER_TICKET_IOS_LAYOUT,
  });
  const backendLeverage = isOrderTicketLeverageValue(accountSummary?.leverage)
    ? accountSummary.leverage
    : null;

  const leverageDisplay = backendLeverage !== null
    ? formatOrderTicketLeverage(backendLeverage)
    : '--';

  const currency = accountSummary?.currency;

  // Authoritative margin from the server calculator. It applies the account's
  // real leverage, the broker's contract specs, and the symbol's margin mode —
  // the only figure that matches what the trading engine actually locks. Keyed
  // on (login, symbol, side, volume) so it refetches as the user edits volume.
  // Margin is direction-independent for display, so 'buy' is representative.
  const rawMarginCalcPayload = useMemo<MarginCalcPayload | null>(() => {
    if (!routeQueriesActive || ORDER_TICKET_IOS_LAYOUT) return null;
    if (loginNum === undefined || loginNum <= 0) return null;
    if (!symbol || !(volume > 0)) return null;

    return { account_login: loginNum, symbol, side: 'buy', volume };
  }, [loginNum, routeQueriesActive, symbol, volume]);

  // Debounce server margin calculator queries while the trader rapidly taps volume +/- buttons.
  const [marginCalcPayload, setMarginCalcPayload] = useState<MarginCalcPayload | null>(rawMarginCalcPayload);
  useEffect(() => {
    if (rawMarginCalcPayload === null) {
      setMarginCalcPayload(null);
      return;
    }

    const timer = setTimeout(() => {
      setMarginCalcPayload(rawMarginCalcPayload);
    }, ORDER_TICKET_MARGIN_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [rawMarginCalcPayload]);

  const { data: serverMargin, isFetching: marginFetching, isError: marginError } = useMarginCalculation(marginCalcPayload);

  const serverRequiredMargin = resolveOrderTicketRequiredMargin(serverMargin, {
    isLoading: marginFetching,
    isError: marginError,
  });

  const marginDisplay = orderTicketMarginDisplay(serverRequiredMargin, currency);

  const baseSymbol = symbol.replace(/[a-z_.-].*$/, '');
  const liveQuoteDigits =
    typeof liveQuote?.digits === 'number' && Number.isFinite(liveQuote.digits) && liveQuote.digits >= 0
      ? Math.round(liveQuote.digits)
      : undefined;
  const liveQuotePoint =
    typeof liveQuote?.point === 'number' && Number.isFinite(liveQuote.point) && liveQuote.point > 0
      ? liveQuote.point
      : undefined;
  const brokerTickSize =
    instrumentMeta?.tickSize && instrumentMeta.tickSize > 0
      ? instrumentMeta.tickSize
      : liveQuotePoint;
  const knownDigits = instrumentMeta?.digits ?? liveQuoteDigits;
  const pipSize = baseSymbol.includes('JPY')
    ? 0.01
    : baseSymbol.includes('BTC')
      ? 10
      : baseSymbol.includes('XAU')
        ? 0.1
        : Math.max(Math.abs(BID), Math.abs(ASK)) >= 100
          ? 0.01
          : 0.0001;
  const priceTickSize =
    brokerTickSize && brokerTickSize > 0
      ? brokerTickSize
      : knownDigits !== undefined
        ? Math.pow(10, -knownDigits)
        : pipSize;

  // Price precision comes from broker digits/tick size when available; otherwise the
  // ticket falls back to a symbol-family or price-scale pip size.
  const priceDecimals = useMemo(
    () => knownDigits ?? resolveOrderTicketPriceDecimals(priceTickSize, BID, ASK),
    [ASK, BID, knownDigits, priceTickSize],
  );

  // Smallest price point, minimum trigger offset from live Bid/Ask, and Stop Limit offset used to seed valid pending orders.
  const pricePointSize = useMemo(() => {
    if (priceTickSize > 0) {
      return priceTickSize;
    }

    return Math.pow(10, -Math.max(priceDecimals, 0));
  }, [priceDecimals, priceTickSize]);

  const pendingOffset = useMemo(
    () => Math.max(resolveOrderTicketPendingOffset(baseSymbol, pricePointSize), pendingMinimumDistance({ digits: priceDecimals, stopsLevel: instrumentMeta?.stopsLevel }) + pricePointSize),
    [baseSymbol, pricePointSize, priceDecimals, instrumentMeta?.stopsLevel],
  );

  const stopLimitOffset = useMemo(
    () => resolveOrderTicketStopLimitOffset(baseSymbol, pricePointSize, pendingOffset),
    [baseSymbol, pendingOffset, pricePointSize],
  );

  // Rounds a proposed pending trigger, stop-limit, SL, or TP price onto the symbol's tick precision grid.
  const roundPendingPrice = useCallback(
    (value: number) => roundOrderTicketPrice(value, priceTickSize, priceDecimals),
    [priceDecimals, priceTickSize],
  );

  // Picks a sensible initial trigger price on the valid side of live Bid/Ask when switching into a pending order type.
  const resolveDefaultPendingPrice = useCallback(
    (type: ChartOrderType) => {
      const freshSnap = getCurrentLiveQuoteSnapshot(symbol);
      const freshBid = typeof freshSnap?.bid === 'number' && freshSnap.bid > 0 ? freshSnap.bid : BID;
      const freshAsk = typeof freshSnap?.ask === 'number' && freshSnap.ask > 0 ? freshSnap.ask : ASK;
      return resolveOrderTicketDefaultPendingPrice({
        orderType: type,
        bid: freshBid,
        ask: freshAsk,
        pendingOffset,
        roundPrice: roundPendingPrice,
      });
    },
    [ASK, BID, pendingOffset, roundPendingPrice, symbol],
  );

  const [pendingEntryPrice, setPendingEntryPrice] = useState(0);
  const [pendingStopLimitPrice, setPendingStopLimitPrice] = useState(0);
  const [pendingTimeInForce, setPendingTimeInForce] = useState<PendingTimeInForce>('GTC');
  const [pendingExpirySeconds, setPendingExpirySeconds] = useState<number | null>(null);
  const lastConfiguredPendingOrderTypeRef = useRef<ChartOrderType | null>(null);
  const isPendingOrderType = isPendingChartOrderType(orderType);
  const pendingOrderPlacementBackendLocked = isPendingOrderPlacementBackendLocked(orderType);
  const isStopLimitOrderType = isStopLimitChartOrderType(orderType);
  const newMarketOrderProtectionBackendLocked =
    isNewMarketOrderProtectionBackendLocked();
  const pendingOrderProtectionBackendLocked =
    isPendingOrderProtectionBackendLocked();
  const protectionBackendLocked = isPendingOrderType
    ? pendingOrderProtectionBackendLocked
    : newMarketOrderProtectionBackendLocked;

  const hasProtectionIntent =
    slEnabled
    || tpEnabled
    || (Number.isFinite(slPrice) && slPrice > 0)
    || (Number.isFinite(tpPrice) && tpPrice > 0);

  // Clear any entered SL/TP draft levels whenever the current order mode disables protection in backend capabilities.
  useEffect(() => {
    if (!protectionBackendLocked) {
      return;
    }

    setSlEnabled(false);
    setSlPrice(0);
    setTpEnabled(false);
    setTpPrice(0);
  }, [protectionBackendLocked]);

  // Reset SL/TP and pending trigger prices when switching to a different symbol so old prices never carry across instruments.
  const previousSymbolRef = useRef(symbol);
  useEffect(() => {
    if (previousSymbolRef.current === symbol) {
      return;
    }

    previousSymbolRef.current = symbol;
    hasSeededLiveQuoteRef.current = false;
    setSlEnabled(false);
    setSlPrice(0);
    setTpEnabled(false);
    setTpPrice(0);
    setPendingEntryPrice(0);
    setPendingStopLimitPrice(0);
    setDeviationInput('0');
    setRequotePrompt(REQUOTE_PROMPT_INITIAL);
    lastConfiguredPendingOrderTypeRef.current = null;
  }, [symbol]);

  // When the user switches into a pending order type, seed the trigger and
  // stop-limit prices once. User edits are preserved until the type changes.
  useEffect(() => {
    if (!isPendingOrderType) {
      lastConfiguredPendingOrderTypeRef.current = null;
      return;
    }

    const nextEntry = resolveDefaultPendingPrice(orderType);
    if (!Number.isFinite(nextEntry) || nextEntry <= 0) {
      return;
    }

    const shouldResetPendingDefaults =
      lastConfiguredPendingOrderTypeRef.current !== orderType;

    if (!shouldResetPendingDefaults) {
      return;
    }

    setPendingEntryPrice(nextEntry);
    setSlEnabled(false); setSlPrice(0); setTpEnabled(false); setTpPrice(0);
    setPendingTimeInForce('GTC'); setPendingExpirySeconds(null);
    setPendingStopLimitPrice(
      resolveDefaultStopLimitPrice(orderType, nextEntry, stopLimitOffset, roundPendingPrice),
    );

    lastConfiguredPendingOrderTypeRef.current = orderType;
  }, [
    isPendingOrderType,
    orderType,
    resolveDefaultPendingPrice,
    roundPendingPrice,
    stopLimitOffset,
  ]);

  // Stepper and manual edits round to valid tick precision while allowing the
  // user to clear the field cleanly and keep custom stop-limit prices intact.
  const handlePendingEntryPriceChange = useCallback(
    (nextPrice: number) => {
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        setPendingEntryPrice(0);
        return;
      }

      const roundedEntry = roundPendingPrice(nextPrice);
      if (!Number.isFinite(roundedEntry) || roundedEntry <= 0) {
        setPendingEntryPrice(0);
        return;
      }

      setPendingEntryPrice(roundedEntry);
      if (isStopLimitOrderType) {
        setPendingStopLimitPrice((current) => (
          current > 0
            ? current
            : resolveDefaultStopLimitPrice(orderType, roundedEntry, stopLimitOffset, roundPendingPrice)
        ));
      }
    },
    [isStopLimitOrderType, orderType, roundPendingPrice, stopLimitOffset],
  );

  // Helper text explains the selected pending order's trigger price (and stop-limit price).
  const pendingPreviewSummary = useMemo(() => {
    const triggerValue = pendingEntryPrice > 0 ? formatBackendPrice(pendingEntryPrice) : '--';
    if (!isPendingOrderType) {
      return '';
    }

    if (isStopLimitOrderType) {
      const stopLimitValue = pendingStopLimitPrice > 0 ? formatBackendPrice(pendingStopLimitPrice) : '--';
      return `${t('Set your trigger and stop-limit prices below.')}\n${t('Trigger')}: ${triggerValue}\n${t('Stop Limit')}: ${stopLimitValue}`;
    }

    return `${t('Set your trigger price below to schedule this pending order.')}\n${t('Trigger')}: ${triggerValue}`;
  }, [
    isPendingOrderType,
    isStopLimitOrderType,
    pendingEntryPrice,
    pendingStopLimitPrice,
    t,
  ]);

  // Tracks in-flight BUY/SELL market requests and pending-order locks without blocking rapid independent market clicks.
  const [pendingSide, setPendingSide] = useState<TradeSide | null>(null);
  const [tradeActionLocked, setTradeActionLocked] = useState(false);
  const marketPendingCountsRef = useRef({ buy: 0, sell: 0 });
  const marketPendingCounts = marketPendingCountsRef.current;
  const setMarketPendingCounts = useCallback(
    (update: (counts: { buy: number; sell: number }) => { buy: number; sell: number }) => {
      marketPendingCountsRef.current = update(marketPendingCountsRef.current);
    },
    [],
  );

  // Pending-order preview submission has its own lock. Market-order submits use a
  // lightweight per-signature (namespace:symbol:side:volume) in-flight + <=250ms
  // hardware bounce guard so accidental double-taps never duplicate orders while
  // rapid distinct Buy/Sell scalping clicks stay immediate.
  const tradeTapLockRef = useRef(false);
  const tradeTapLockSideRef = useRef<TradeSide | null>(null);
  const marketOrderBounceGuardRef = useRef<{
    namespace: string;
    inFlightKeys: Set<string>;
    recentTapAtMs: Map<string, number>;
  }>({
    namespace: '',
    inFlightKeys: new Set(),
    recentTapAtMs: new Map(),
  });

  // Investor (read-only) login: keep Buy/Sell buttons visible and tappable so
  // pressing them opens the "User Password Required" popup via blockInvestorTradeAction.
  const investorReadOnly = useInvestorReadOnlySession();

  // Split input-cadence structural pending-order check from live quote wrong-side validation
  // so invalid/empty entry drafts skip quote-driven re-validation.
  const pendingStructuralState = useMemo(() => {
    if (isMarketExecution) {
      return { normalizedType: null as ReturnType<typeof normalizePendingOrderType>, error: null as string | null };
    }
    try {
      const normalizedType = normalizePendingOrderType(orderType);
      if (!normalizedType) {
        return { normalizedType: null, error: 'Invalid pending order type.' };
      }
      return { normalizedType, error: null };
    } catch {
      return { normalizedType: null, error: 'Invalid pending order type.' };
    }
  }, [isMarketExecution, orderType]);

  // Live pending-order criteria validation shared across Android and iOS so the Place button
  // highlights Blue (Buy pending) or Red (Sell pending) only when criteria match.
  const androidPendingValidationError = useMemo(() => {
    if (isMarketExecution) return null;
    if (pendingStructuralState.error) return pendingStructuralState.error;
    if (!pendingStructuralState.normalizedType) return 'Invalid pending order type.';
    return validatePendingOrder({
      type: pendingStructuralState.normalizedType,
      price: pendingEntryPrice,
      priceLimit: pendingStopLimitPrice,
      sl: slEnabled && slPrice > 0 ? slPrice : null,
      tp: tpEnabled && tpPrice > 0 ? tpPrice : null,
      bid: BID,
      ask: ASK,
      digits: priceDecimals,
      tickSize: priceTickSize,
      stopsLevel: instrumentMeta?.stopsLevel,
    });
  }, [
    isMarketExecution,
    pendingStructuralState,
    pendingEntryPrice,
    pendingStopLimitPrice,
    slEnabled,
    slPrice,
    tpEnabled,
    tpPrice,
    BID,
    ASK,
    priceDecimals,
    priceTickSize,
    instrumentMeta?.stopsLevel,
  ]);

  const {
    isLiveVolumeDraftValid,
    liveVolume,
    liveVolumePolicyError,
  } = useMemo(() => {
    const trimmed = volumeInput.trim();
    const parsed =
      trimmed === '' || trimmed === '.'
        ? Number.NaN
        : Number(trimmed);
    const valid =
      isValidTradeVolume(trimmed, volumeBounds)
      && Number.isFinite(parsed)
      && parsed > 0;
    return {
      isLiveVolumeDraftValid: valid,
      liveVolume: valid ? parsed : volume,
      liveVolumePolicyError: !valid
        ? 'Enter a valid trade volume within the symbol limits.'
        : null,
    };
  }, [volumeInput, volume, volumeBounds]);

  const isRequestExecutionMode = isMarketExecution && symbolExecutionMode === 'request';
  const isInstantExecutionMode = isMarketExecution && symbolExecutionMode === 'instant';
  const activeApiBase = captureActiveBrokerSession()?.session.apiBase;
  const isBinaryBridgeConnected = isLocalBinaryBridgeUrl(activeApiBase);
  const instantRestBridgeWarning = isInstantExecutionMode && !isBinaryBridgeConnected
    ? t('Connected via REST only: slippage deviation tolerance requires the Binary TCP bridge.')
    : '';
  const instantDeviationPoints = useMemo(() => parseDeviationPoints(deviationInput), [deviationInput]);
  const deviationError = isInstantExecutionMode && instantDeviationPoints === null
    ? t('Enter an integer deviation between 0 and 10000 points.')
    : null;
  const handleDeviationInputChange = useCallback((text: string) => {
    setDeviationInput(text.replace(/[^\d]/g, ''));
  }, []);
  const handleDeviationDelta = useCallback((delta: number) => {
    setDeviationInput((current) => {
      const parsed = parseDeviationPoints(current);
      return String(clampDeviationPoints((parsed ?? 0) + delta));
    });
  }, []);

  const requestQuoteFlow = useRequestQuoteFlow({
    enabled: isRequestExecutionMode && routeQueriesActive,
    symbol,
    volume: liveVolume,
    accountLogin: loginNum,
    orderType,
    executionMode: symbolExecutionMode,
    sl: !newMarketOrderProtectionBackendLocked && slEnabled && slPrice > 0 ? slPrice : undefined,
    tp: !newMarketOrderProtectionBackendLocked && tpEnabled && tpPrice > 0 ? tpPrice : undefined,
    comment: typeof routeComment === 'string' ? routeComment.trim().slice(0, 31) : undefined,
    executionPolicy: fillPolicy,
  });

  // Match One-Click submission: local permissions and quotes guard the tap;
  // the order endpoint decides final market/margin acceptance. Calculator
  // previews load independently and never hold up an executable order.
  const tradePolicyErrors = useMemo(() => ({
    buy: liveVolumePolicyError ?? (instrumentMeta ? checkOrderPolicy(instrumentMeta, liveVolume, 'buy', accountDetails) : null),
    sell: liveVolumePolicyError ?? (instrumentMeta ? checkOrderPolicy(instrumentMeta, liveVolume, 'sell', accountDetails) : null),
  }), [liveVolumePolicyError, instrumentMeta, liveVolume, accountDetails]);

  const tradeActionUnavailable = (!investorReadOnly && quoteIsUnavailable)
    || (!investorReadOnly && !executionModeSupported)
    || (!investorReadOnly && isInstantExecutionMode && instantDeviationPoints === null)
    || (!investorReadOnly && !isLiveVolumeDraftValid)
    || (!investorReadOnly && Boolean(tradePolicyErrors.buy && tradePolicyErrors.sell));
  const tradeActionDisabled = tradeActionUnavailable
    || (!isMarketExecution && (
      pendingSide !== null
      || tradeActionLocked
      || (typeof androidPendingValidationError !== 'undefined' && androidPendingValidationError !== null)
    ));
  const isTradeActionPending = (side: TradeSide) => isMarketExecution
    ? marketPendingCounts[side] > 0 : pendingSide === side;
  const isSideActionDisabled = (side: TradeSide) => tradeActionDisabled || (!investorReadOnly && Boolean(tradePolicyErrors[side]));

  // Precomputed descriptors for the bottom SELL/BUY execution buttons.
  const tradeButtonActions: readonly OrderTicketTradeAction[] = [
    {
      side: TRADE_SIDE.sell,
      marketLabel: 'SELL',
      execStyle: styles.execSell,
      execTestID: 'order-ticket-sell-market-button',
    },
    {
      side: TRADE_SIDE.buy,
      marketLabel: 'BUY',
      execStyle: styles.execBuy,
      execTestID: 'order-ticket-buy-market-button',
    },
  ];

  // Submit a market order. This path validates account context, builds the API
  // payload, handles backend rejection, and updates the positions list.
  const handlePlaceOrder = async (side: TradeSide, overrideOptions?: { overridePrice?: number }) => {
    // Guard 1: Record tap latency timestamp, check demo login, block read-only logins, enforce policy, and ensure market mode is active.
    // Tap time for the Journal's order latency telemetry.
    markTradeIntent();
    const submittedVolume = (() => {
      const liveInput =
        typeof volumeInputRef !== 'undefined'
          ? volumeInputRef.current
          : (typeof volumeInput !== 'undefined' ? volumeInput : undefined);
      if (typeof liveInput !== 'string') {
        return typeof volumeRef !== 'undefined' ? volumeRef.current : volume;
      }
      const draft = liveInput.trim();
      if (!draft || draft === '.' || (typeof isValidTradeVolume === 'function' && !isValidTradeVolume(draft, volumeBounds))) {
        return Number.NaN;
      }
      const parsed = Number(draft);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : Number.NaN;
    })();
    if (requestOrrnnDemoTradeAuth({
      kind: 'market-order',
      symbol,
      side,
      volume: Number.isFinite(submittedVolume) && submittedVolume > 0 ? submittedVolume : volume,
      origin: resolvedOrigin,
    })) {
      return;
    }

    if (blockInvestorTradeAction(t)) return;
    if (!Number.isFinite(submittedVolume) || submittedVolume <= 0) {
      showModal({
        visible: true,
        type: 'error',
        title: 'Invalid Volume',
        message: 'Enter a valid trade volume within the symbol limits.',
        side,
      });
      return;
    }
    const policyError = instrumentMeta ? checkOrderPolicy(instrumentMeta, submittedVolume, side, accountDetails) : null;
    if (policyError) {
      showModal({ visible: true, type: 'error', title: 'Trading unavailable', message: policyError, side });
      return;
    }
    if (
      typeof setTradeVolume === 'function' &&
      typeof useUserPreferences !== 'undefined' &&
      Math.abs(useUserPreferences.getState().tradeVolume - submittedVolume) > 0.000001
    ) {
      setTradeVolume(submittedVolume);
    }

    const requestedSide = assertTradeSide(side);
    const activeExecutionMode = typeof symbolExecutionMode !== 'undefined' ? symbolExecutionMode : 'market';
    const activeExecutionSupported =
      typeof isExecutionModeSupported === 'function' ? isExecutionModeSupported(activeExecutionMode) : true;
    if (!activeExecutionSupported) {
      showModal({
        visible: true,
        type: 'error',
        title: 'Execution Mode Unsupported',
        message: 'This instrument execution mode is unsupported on this client.',
        side: requestedSide,
      });
      return;
    }
    if (!isMarketExecution) {
      logOrderTicketDiagnostic('[TRADE-BUTTON-PRESS]', {
        symbol,
        buttonPressed: requestedSide,
        displayedLabel: requestedSide === 'buy' ? 'BUY' : 'SELL',
        sidePassedToHandler: requestedSide,
        routeSide: routeSide ?? null,
        ignored: true,
        reason: 'order-type-not-market',
        timestamp: new Date().toISOString(),
      });

      return;
    }

    const marketProtectionLockedAtSubmit =
      isNewMarketOrderProtectionBackendLocked();
    if (marketProtectionLockedAtSubmit && hasProtectionIntent) {
      showModal({
        visible: true,
        type: 'error',
        title: t(SLTP_COMING_SOON_TITLE),
        message: t(getActiveSltpUnavailableMessage()),
        side: requestedSide,
      });

      return;
    }

    // Guard 2: Verify the symbol has a fresh executable Bid/Ask quote, valid auth token, and unchanged active broker account.
    const currentQuoteAvailability =
      typeof resolveFreshSubmitQuoteAvailability === 'function'
        ? resolveFreshSubmitQuoteAvailability()
        : resolveCurrentQuoteAvailability();
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('order_ticket_market_order', currentQuoteAvailability);
      showModal({
        visible: true,
        type: 'error',
        title: 'Market Data Unavailable',
        message: quoteActionBlockMessage(currentQuoteAvailability),
        side: requestedSide,
      });

      return;
    }

    // Client-side SL/TP validation (finite, positive, side-of-market vs bid/ask, stopsLevel) before network submit.
    if (!marketProtectionLockedAtSubmit && (slEnabled || tpEnabled)) {
      const refBid = Number.isFinite(currentQuoteAvailability.bid) && currentQuoteAvailability.bid > 0
        ? currentQuoteAvailability.bid
        : (typeof BID === 'number' && Number.isFinite(BID) && BID > 0 ? BID : 0);
      const refAsk = Number.isFinite(currentQuoteAvailability.ask) && currentQuoteAvailability.ask > 0
        ? currentQuoteAvailability.ask
        : (typeof ASK === 'number' && Number.isFinite(ASK) && ASK > 0 ? ASK : 0);
      const marketPrice = requestedSide === 'buy' ? refBid : refAsk;
      const refDigits = typeof instrumentMeta?.digits === 'number' && Number.isFinite(instrumentMeta.digits)
        ? instrumentMeta.digits
        : (typeof priceDecimals === 'number' && Number.isFinite(priceDecimals) ? priceDecimals : 5);
      const refPoint = typeof instrumentMeta?.point === 'number' && Number.isFinite(instrumentMeta.point) && instrumentMeta.point > 0
        ? instrumentMeta.point
        : Math.pow(10, -Math.max(0, Math.min(10, refDigits)));
      const rawStopsLevel = Number(instrumentMeta?.stopsLevel);
      const minStopDistance = Number.isFinite(rawStopsLevel) && rawStopsLevel > 0 ? rawStopsLevel * refPoint : 0;
      const epsilon = Math.max(refPoint * 1e-5, Number.EPSILON * Math.max(marketPrice, 1) * 8);

      if (slEnabled) {
        if (!Number.isFinite(slPrice) || slPrice <= 0) {
          showModal({
            visible: true,
            type: 'error',
            title: 'Invalid Stop Loss',
            message: 'Stop Loss must be a positive price.',
            side: requestedSide,
          });
          return;
        }
        if (marketPrice > 0) {
          const delta = requestedSide === 'buy' ? marketPrice - slPrice : slPrice - marketPrice;
          if (delta <= epsilon || delta + epsilon < minStopDistance) {
            showModal({
              visible: true,
              type: 'error',
              title: 'Invalid Stop Loss',
              message: requestedSide === 'buy'
                ? `Stop Loss must be below the current Bid${minStopDistance > 0 ? ` by at least ${minStopDistance.toFixed(refDigits)}` : ''}.`
                : `Stop Loss must be above the current Ask${minStopDistance > 0 ? ` by at least ${minStopDistance.toFixed(refDigits)}` : ''}.`,
              side: requestedSide,
            });
            return;
          }
        }
      }

      if (tpEnabled) {
        if (!Number.isFinite(tpPrice) || tpPrice <= 0) {
          showModal({
            visible: true,
            type: 'error',
            title: 'Invalid Take Profit',
            message: 'Take Profit must be a positive price.',
            side: requestedSide,
          });
          return;
        }
        if (marketPrice > 0) {
          const delta = requestedSide === 'buy' ? tpPrice - marketPrice : marketPrice - tpPrice;
          if (delta <= epsilon || delta + epsilon < minStopDistance) {
            showModal({
              visible: true,
              type: 'error',
              title: 'Invalid Take Profit',
              message: requestedSide === 'buy'
                ? `Take Profit must be above the current Bid${minStopDistance > 0 ? ` by at least ${minStopDistance.toFixed(refDigits)}` : ''}.`
                : `Take Profit must be below the current Ask${minStopDistance > 0 ? ` by at least ${minStopDistance.toFixed(refDigits)}` : ''}.`,
              side: requestedSide,
            });
            return;
          }
        }
      }
    }

    logOrderTicketDiagnostic('[TRADE-BUTTON-PRESS]', {
      symbol,
      buttonPressed: requestedSide,
      displayedLabel: requestedSide === 'buy' ? 'BUY' : 'SELL',
      sidePassedToHandler: requestedSide,
      routeSide: routeSide ?? null,
      timestamp: new Date().toISOString(),
    });

    // Verify local authentication token, numeric trading login, and active broker session match before sending the market order.
    if (!accountDetails?.id || !accountDetails?.credentials?.accessToken) {
      const feedback = createFrontendTradingError(
        'Authentication Error',
        'The app does not have a valid local trading session. Log in again before placing an order.',
      );

      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: requestedSide });
      return;
    }

    const tradingLogin = resolveTradingLogin();
    if (!tradingLogin) {
      const feedback = createFrontendTradingError(
        'Account Error',
        'The app could not resolve the active trading account from local state. Select an account and try again.',
      );

      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: requestedSide });
      return;
    }

    const marketActionProvenance = captureActiveBrokerSessionProvenance();
    if (
      !marketActionProvenance ||
      marketActionProvenance.identity.accountLogin !== String(tradingLogin)
    ) {
      const feedback = createFrontendTradingError(
        'Account Session Changed',
        'The active trading account changed before this order could be sent. Reopen New Order from the current account and try again.',
      );

      showModal({
        visible: true,
        type: 'error',
        title: feedback.title,
        message: feedback.message,
        side: requestedSide,
      });

      return;
    }

    const bounceGuard = typeof marketOrderBounceGuardRef !== 'undefined' ? marketOrderBounceGuardRef.current : null;
    const bounceKey = `${marketActionProvenance.cacheNamespace}:${normalizeSymbol(symbol)}:${requestedSide}:${submittedVolume}`;
    let acquiredBounceKey: string | null = null;
    let skipSubmitCooldown = false;
    if (bounceGuard && !overrideOptions?.overridePrice) {
      if (bounceGuard.namespace !== marketActionProvenance.cacheNamespace) {
        bounceGuard.namespace = marketActionProvenance.cacheNamespace;
        bounceGuard.inFlightKeys.clear();
        bounceGuard.recentTapAtMs.clear();
      }
      const nowMs = Date.now();
      const lastTapMs = bounceGuard.recentTapAtMs.get(bounceKey) ?? 0;
      if (bounceGuard.inFlightKeys.has(bounceKey) || nowMs - lastTapMs < 250) {
        return;
      }
      if (bounceGuard.recentTapAtMs.size > 32) {
        for (const [k, ts] of bounceGuard.recentTapAtMs) {
          if (nowMs - ts >= 250) {
            bounceGuard.recentTapAtMs.delete(k);
          }
        }
      }
      bounceGuard.inFlightKeys.add(bounceKey);
      bounceGuard.recentTapAtMs.set(bounceKey, nowMs);
      acquiredBounceKey = bounceKey;
    }

    let releaseProtectionSubmissionOnExit = false;
    let submittedReceiptId: number | undefined;
    try {
      // Live API Integration: POST /api/v2/orders
      // Places a market order via the centralized ordersApi.
      // Rate limited: 60 requests/min per account.
      // Routed through ordersApi -> apiClient which handles:
      //   - Automatic Bearer token injection from Zustand state
      //   - 401 token refresh loops
      //   - DB transaction atomicity on the server side
      //   - Rejection on zero/negative market prices
      //   - SL/TP validation against current market price
      // Read the broker_id that was persisted at login time. The server
      // requires this to route the order to the correct MT5 manager; without
      // it the response is 403 "No broker context found".
      const brokerIdForOrder = brokerId || undefined;

      // Only include SL/TP when explicitly enabled by the user. Sending 0
      // makes some MT5 bridges interpret it as "set price to zero" and the
      // backend rejects the insert. Same for trailing_stop/trailing_step/magic.
      const refBidForOrder = Number.isFinite(currentQuoteAvailability.bid) && currentQuoteAvailability.bid > 0
        ? currentQuoteAvailability.bid
        : (typeof BID === 'number' && Number.isFinite(BID) && BID > 0 ? BID : 0);
      const refAskForOrder = Number.isFinite(currentQuoteAvailability.ask) && currentQuoteAvailability.ask > 0
        ? currentQuoteAvailability.ask
        : (typeof ASK === 'number' && Number.isFinite(ASK) && ASK > 0 ? ASK : 0);
      const instantReferencePrice =
        activeExecutionMode === 'instant'
          ? (typeof overrideOptions?.overridePrice === 'number' &&
              Number.isFinite(overrideOptions.overridePrice) &&
              overrideOptions.overridePrice > 0
              ? overrideOptions.overridePrice
              : requestedSide === 'buy'
                ? refAskForOrder
                : refBidForOrder)
          : undefined;
      const instantDeviation =
        activeExecutionMode === 'instant' && typeof instantDeviationPoints === 'number'
          ? instantDeviationPoints
          : undefined;

      const payload = {
        frontendIntentId: createMarketOrderIntentId(),
        account_login: tradingLogin,
        broker_id: brokerIdForOrder,
        symbol: symbol,
        side: requestedSide,
        volume: submittedVolume,
        ...(typeof fillPolicyExplicitlySelected === 'undefined' || fillPolicyExplicitlySelected ? { execution_policy: fillPolicy } : {}),
        ...(activeExecutionMode !== 'market' ? { executionMode: activeExecutionMode } : {}),
        ...(instantReferencePrice !== undefined && instantReferencePrice > 0 ? { price: instantReferencePrice } : {}),
        ...(instantDeviation !== undefined ? { deviation: instantDeviation } : {}),
        ...(!marketProtectionLockedAtSubmit && slEnabled && slPrice > 0 ? { price_sl: slPrice } : {}),
        ...(!marketProtectionLockedAtSubmit && tpEnabled && tpPrice > 0 ? { price_tp: tpPrice } : {}),
        comment: typeof routeComment === 'string' ? routeComment.trim().slice(0, 31) : '',
      };

      logOrderTicketDiagnostic('[TRADE-PAYLOAD]', {
        symbol: payload.symbol,
        side: payload.side,
        action: payload.side,
        orderType: 'market',
        command: payload.side,
        tradeType: 'market',
        volume: payload.volume,
        priceSource: payload.side === 'buy' ? 'ask' : 'bid',
        rawPayload: payload,
      });

      if (
        routeProtectionDraftId &&
        resolvedOrigin === 'chart' &&
        normalizeSymbol(symbol) === routeInitialSymbol
      ) {
        releaseProtectionSubmissionOnExit = true;
        publishChartProtectionDraftSubmission(routeProtectionDraftId);
      }

      // Start transport before React busy-state rendering can occupy the tap.
      const request = ordersApi.placeMarketOrder(payload);
      submittedReceiptId = nextReceiptIdRef.current++;
      orderTicketReceiptController.applyEvent({
        queueId: submittedReceiptId,
        status: 'pending',
        side: requestedSide,
        symbol: symbol.replace(/\//g, ''),
        volume: submittedVolume,
      });

      setMarketPendingCounts(counts => ({ ...counts, [requestedSide]: counts[requestedSide] + 1 }));
      const data = await request;
      if (!isMarketOrderFeedbackCurrent(marketActionProvenance.cacheNamespace)) return;
      logOrderTicketDiagnostic('[TRADE-RESPONSE]', {
        requestSide: requestedSide,
        result: data?.status ?? 'success',
        backendSide: data?.side ?? null,
        rawResponse: data,
      });

      // Step 3: Check broker acceptance and execution evidence (ticket + fill price) before marking the receipt confirmed.
      if (['rejected', 'failed', 'error'].includes((data.status ?? '').toLowerCase())) {
        const feedback = classifyTradingError(
          { status: 400, data: { message: data.comment || `Server returned status: ${data.status}` } },
          { action: 'place-order' },
        );

        showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: requestedSide }, submittedReceiptId);
        return;
      }

      const executionEvidence = resolveBrokerExecutionEvidence(data);
      const positionTicket = executionEvidence.ticket;
      const executionPrice = executionEvidence.executionPrice;

      // ExecutionResult is a mutation hint only. Netting can open, increase,
      // decrease, close, or reverse an existing position, and it does not echo
      // authoritative SL/TP. The API-owned captured-session reconciliation is
      // the only writer for this market mutation.

      const displaySymbol = symbol.replace(/\//g, '');
      const successFeedback: TradeFeedbackState = executionEvidence.confirmed
        ? {
          visible: true,
          type: 'success',
          executionConfirmed: true,
          title: 'Order Executed',
          message: `Successfully placed ${requestedSide.toUpperCase()} ${formatTradeVolume(submittedVolume, volumeBounds)} lot(s) on ${displaySymbol}`,
          side: requestedSide,
          symbol: displaySymbol,
          volume: submittedVolume,
          executedAt: new Date().toLocaleTimeString(),
        }
        : {
          visible: true,
          type: 'success',
          executionConfirmed: false,
          title: 'Order Submitted — Confirmation Pending',
          message: 'The broker accepted the request but did not return both a ticket and execution price. Verify it in Positions or Orders before acting on it.',
          side: requestedSide,
          symbol: displaySymbol,
          volume: submittedVolume,
        };

      if (positionTicket) {
        successFeedback.ticket = String(positionTicket);
      }

      if (executionPrice !== undefined) {
        successFeedback.price = executionPrice;
      }

      // Notify the Chart screen if this market order came from a chart SL/TP protection draft.
      if (
        routeProtectionDraftId &&
        resolvedOrigin === 'chart' &&
        normalizeSymbol(symbol) === routeInitialSymbol
      ) {
        publishChartProtectionDraftExecution({
          draftId: routeProtectionDraftId,
          executionConfirmed: executionEvidence.confirmed,
          ...(positionTicket !== undefined
            ? { ticket: String(positionTicket) }
            : {}),
        });

        releaseProtectionSubmissionOnExit = false;
      }

      showModal(successFeedback, submittedReceiptId);

      // Display broker evidence first. The API already reconciles positions;
      // coalesce summary refreshes through the same path as One-Click Trading.
      scheduleMarketOrderSummaryRefresh(queryClient, marketActionProvenance.cacheNamespace);
    } catch (error: any) {
      // Step 4: Translate network or broker rejections into a readable error dialog and mark the receipt failed or unconfirmed.
      if (!isMarketOrderFeedbackCurrent(marketActionProvenance.cacheNamespace)) return;
      const feedback = classifyTradingError(error, { action: 'place-order' });

      // Extract raw server message for redacted diagnostics; user-facing modal uses mapped feedback
      const rawMsg = redactSensitiveString(
        String(error?.response?.data?.message || error?.response?.data?.error || error?.data?.message || ''),
      );

      const displayMsg = feedback.message || rawMsg;
      warnOrderTicketDiagnostic('[TRADE-RESPONSE]', {
        requestSide: requestedSide,
        result: 'error',
        backendSide: error?.response?.data?.side ?? error?.data?.side ?? null,
        rawResponse: error?.response?.data ?? error?.data ?? error,
      });

      const requoteDetails =
        activeExecutionMode === 'instant' && typeof extractRequoteDetails === 'function'
          ? extractRequoteDetails(error)
          : null;
      if (requoteDetails && typeof setRequotePrompt === 'function') {
        skipSubmitCooldown = true;
        showModal(
          {
            visible: true,
            type: 'error',
            title: requoteDetails.code === 'PRICE_CHANGED' ? 'Price Changed' : 'Requote',
            message: requoteDetails.message || displayMsg,
            side: requestedSide,
          },
          submittedReceiptId,
          'failed',
        );
        const origPrice =
          typeof overrideOptions?.overridePrice === 'number' && overrideOptions.overridePrice > 0
            ? overrideOptions.overridePrice
            : requestedSide === 'buy'
              ? (typeof ASK === 'number' && ASK > 0 ? ASK : 0)
              : (typeof BID === 'number' && BID > 0 ? BID : 0);
        setRequotePrompt({
          visible: true,
          symbol,
          side: requestedSide,
          volume: submittedVolume,
          originalPrice: origPrice,
          offeredBid: requoteDetails.bid,
          offeredAsk: requoteDetails.ask,
          offeredPrice: requoteDetails.price,
          code: requoteDetails.code,
          message: requoteDetails.message || displayMsg,
        });
        return;
      }

      showModal(
        { visible: true, type: 'error', title: feedback.title, message: displayMsg, side: requestedSide },
        submittedReceiptId,
        feedback.status !== 202 && (feedback.kind === 'backend-rejection' || feedback.kind === 'rate-limit')
          ? 'failed' : 'unconfirmed',
      );
    } finally {
      if (bounceGuard && acquiredBounceKey) {
        bounceGuard.inFlightKeys.delete(acquiredBounceKey);
        if (skipSubmitCooldown) {
          bounceGuard.recentTapAtMs.delete(acquiredBounceKey);
        }
      }
      const unsettledReceipt = submittedReceiptId === undefined ? undefined
        : orderTicketReceiptController.getSnapshot().find(event => event.queueId === submittedReceiptId);
      if (unsettledReceipt?.status === 'pending') {
        orderTicketReceiptController.applyEvent({ ...unsettledReceipt, status: 'cancelled' });
      }

      if (releaseProtectionSubmissionOnExit && routeProtectionDraftId) {
        releaseChartProtectionDraftSubmission(routeProtectionDraftId);
      }

      if (submittedReceiptId !== undefined) {
        setMarketPendingCounts(counts => ({ ...counts, [requestedSide]: Math.max(0, counts[requestedSide] - 1) }));
      }
    }
  };

  const queryClient = useQueryClient();

  const handleRequestQuoteSide = async (side: TradeSide) => {
    if (requestOrrnnDemoTradeAuth({
      kind: 'market-order',
      symbol,
      side,
      volume: liveVolume,
      origin: resolvedOrigin,
    })) {
      return;
    }

    if (blockInvestorTradeAction(t)) return;
    if (!executionModeSupported || !isRequestExecutionMode) return;

    if (!isLiveVolumeDraftValid) {
      showModal({
        visible: true,
        type: 'error',
        title: 'Invalid Volume',
        message: 'Enter a valid trade volume within the symbol limits.',
        side,
      });
      return;
    }

    const policyError = checkOrderPolicy(instrumentMeta, liveVolume, side, accountDetails);
    if (policyError) {
      showModal({ visible: true, type: 'error', title: 'Trading unavailable', message: policyError, side });
      return;
    }

    const currentQuoteAvailability =
      typeof resolveFreshSubmitQuoteAvailability === 'function'
        ? resolveFreshSubmitQuoteAvailability()
        : resolveCurrentQuoteAvailability();
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('order_ticket_request_quote', currentQuoteAvailability);
      showModal({
        visible: true,
        type: 'error',
        title: 'Market Data Unavailable',
        message: quoteActionBlockMessage(currentQuoteAvailability),
        side,
      });
      return;
    }

    if (!accountDetails?.id || !accountDetails?.credentials?.accessToken) {
      const feedback = createFrontendTradingError(
        'Authentication Error',
        'The app does not have a valid local trading session. Log in again before requesting a quote.',
      );
      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side });
      return;
    }

    const tradingLogin = resolveTradingLogin();
    const provenance = captureActiveBrokerSessionProvenance();
    if (!tradingLogin || !provenance || provenance.identity.accountLogin !== String(tradingLogin)) {
      const feedback = createFrontendTradingError(
        'Account Session Changed',
        'The active trading account changed before this quote could be requested.',
      );
      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side });
      return;
    }

    try {
      await requestQuoteFlow.requestSideQuote(side, {
        volume: liveVolume,
        sl: !newMarketOrderProtectionBackendLocked && slEnabled && slPrice > 0 ? slPrice : undefined,
        tp: !newMarketOrderProtectionBackendLocked && tpEnabled && tpPrice > 0 ? tpPrice : undefined,
      });
    } catch (error: unknown) {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      const feedback = classifyTradingError(error, { action: 'place-order' });
      showModal({
        visible: true,
        type: 'error',
        title: feedback.title,
        message: feedback.message,
        side,
      });
    }
  };

  const handleConfirmRequestQuote = async () => {
    const activeQuote = requestQuoteFlow.quote;
    if (!activeQuote) return;
    const requestedSide = assertTradeSide(activeQuote.side);

    if (requestOrrnnDemoTradeAuth({
      kind: 'market-order',
      symbol,
      side: requestedSide,
      volume: activeQuote.volume,
      origin: resolvedOrigin,
    })) {
      return;
    }

    if (blockInvestorTradeAction(t)) return;

    const tradingLogin = resolveTradingLogin();
    const provenance = captureActiveBrokerSessionProvenance();
    if (!tradingLogin || !provenance || provenance.identity.accountLogin !== String(tradingLogin)) {
      const feedback = createFrontendTradingError(
        'Account Session Changed',
        'The active trading account changed before this quote could be confirmed.',
      );
      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: requestedSide });
      return;
    }

    try {
      const confirmed = await requestQuoteFlow.confirmActiveQuote();
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;

      if (['rejected', 'failed', 'error'].includes((confirmed.status ?? '').toLowerCase())) {
        const feedback = classifyTradingError(
          { status: 400, data: { message: `Server returned status: ${confirmed.status}` } },
          { action: 'place-order' },
        );
        showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: requestedSide });
        return;
      }

      const executionEvidence = resolveBrokerExecutionEvidence({
        status: confirmed.status,
        position_ticket: confirmed.position_ticket,
        price: confirmed.fill_price,
      });
      const positionTicket = executionEvidence.ticket;
      const executionPrice = executionEvidence.executionPrice;
      const confirmedVolume = confirmed.volume || activeQuote.volume;
      const displaySymbol = symbol.replace(/\//g, '');
      const successFeedback: TradeFeedbackState = executionEvidence.confirmed
        ? {
          visible: true,
          type: 'success',
          executionConfirmed: true,
          title: 'Order Executed',
          message: `Successfully placed ${requestedSide.toUpperCase()} ${formatTradeVolume(confirmedVolume, volumeBounds)} lot(s) on ${displaySymbol}`,
          side: requestedSide,
          symbol: displaySymbol,
          volume: confirmedVolume,
          executedAt: new Date().toLocaleTimeString(),
        }
        : {
          visible: true,
          type: 'success',
          executionConfirmed: false,
          title: 'Order Submitted — Confirmation Pending',
          message: 'The broker accepted the request but did not return both a ticket and execution price. Verify it in Positions or Orders before acting on it.',
          side: requestedSide,
          symbol: displaySymbol,
          volume: confirmedVolume,
        };

      if (positionTicket) {
        successFeedback.ticket = String(positionTicket);
      }

      if (executionPrice !== undefined) {
        successFeedback.price = executionPrice;
      }

      showModal(successFeedback);

      scheduleMarketOrderSummaryRefresh(queryClient, provenance.cacheNamespace);
    } catch (error: unknown) {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      const feedback = classifyTradingError(error, { action: 'place-order' });
      showModal({
        visible: true,
        type: 'error',
        title: feedback.title,
        message: feedback.message,
        side: requestedSide,
      });
    }
  };

  const tradeVolumePersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (tradeVolumePersistTimerRef.current) {
        clearTimeout(tradeVolumePersistTimerRef.current);
        tradeVolumePersistTimerRef.current = null;
      }
    };
  }, []);

  // All volume changes go through one helper so typed values, stepper presses,
  // quick presets, and persisted preferences stay consistent and never lose rapid updates.
  const updateVolume = useCallback(
    (nextVolume: number | string) => {
      if (tradeVolumePersistTimerRef.current) {
        clearTimeout(tradeVolumePersistTimerRef.current);
        tradeVolumePersistTimerRef.current = null;
      }
      const normalized = normalizeTradeVolume(nextVolume, volumeBounds);
      const formatted = formatTradeVolume(normalized, volumeBounds);
      volumeRef.current = normalized;
      volumeInputRef.current = formatted;
      volumeDraftDirtyRef.current = false;
      setVolume(normalized);
      setVolumeInput(formatted);
      setTradeVolume(normalized);
    },
    [setTradeVolume, volumeBounds],
  );

  const handleVolumeInputFocus = useCallback(() => {
    volumeInputFocusedRef.current = true;
    volumeDraftDirtyRef.current = false;
  }, []);

  const handleVolumeDraftChange = useCallback(
    (text: string) => {
      const sanitized = sanitizeTradeVolumeDraft(text);
      volumeInputRef.current = sanitized;
      volumeDraftDirtyRef.current = true;
      setVolumeInput(sanitized);
      if (sanitized !== '' && sanitized !== '.' && isValidTradeVolume(sanitized, volumeBounds)) {
        const parsed = Number(sanitized);
        if (Number.isFinite(parsed) && parsed > 0) {
          volumeRef.current = parsed;
          setVolume(parsed);
          // Defer persisted Zustand store write until typing pauses (300ms) or blurs/submits.
          if (tradeVolumePersistTimerRef.current) {
            clearTimeout(tradeVolumePersistTimerRef.current);
          }
          tradeVolumePersistTimerRef.current = setTimeout(() => {
            tradeVolumePersistTimerRef.current = null;
            setTradeVolume(parsed);
          }, 300);
        }
      }
    },
    [setTradeVolume, volumeBounds],
  );

  // Commits a typed lot size when the user finishes editing without letting a stale closure
  // or trailing onBlur revert a preset pill / stepper tap back to the previous lot (e.g. 0.01).
  const commitVolumeInput = useCallback(
    (event?: { nativeEvent?: unknown }) => {
      volumeInputFocusedRef.current = false;
      if (!volumeDraftDirtyRef.current) {
        const formatted = formatTradeVolume(volumeRef.current, volumeBounds);
        volumeInputRef.current = formatted;
        setVolumeInput(formatted);
        return;
      }
      const rawEventText = (event?.nativeEvent as { text?: unknown } | undefined)?.text;
      const eventText = typeof rawEventText === 'string'
        ? sanitizeTradeVolumeDraft(rawEventText)
        : undefined;
      const candidate = volumeInputRef.current.trim()
        ? volumeInputRef.current
        : (eventText ?? '');
      if (!candidate.trim()) {
        volumeDraftDirtyRef.current = false;
        const formatted = formatTradeVolume(volumeRef.current, volumeBounds);
        volumeInputRef.current = formatted;
        setVolumeInput(formatted);
        return;
      }

      updateVolume(candidate);
    },
    [updateVolume, volumeBounds],
  );

  // Increments or decrements lot size by one broker volume step using the freshest ref value
  // so rapid consecutive taps accumulate reliably instead of stepping off a stale closure.
  const adj = useCallback(
    (direction: -1 | 1) => {
      updateVolume(incrementTradeVolume(volumeRef.current, direction, volumeBounds));
    },
    [updateVolume, volumeBounds],
  );

  // Picks the starting anchor price for the first SL/TP stepper tap (trigger price for pending orders, mid-price for market orders).
  const resolveProtectionPriceSeed = useCallback(() => {
    if (isPendingOrderType) return isStopLimitOrderType ? pendingStopLimitPrice : pendingEntryPrice;
    const freshSnap = getCurrentLiveQuoteSnapshot(symbol);
    const freshBid = typeof freshSnap?.bid === 'number' && freshSnap.bid > 0 ? freshSnap.bid : BID;
    const freshAsk = typeof freshSnap?.ask === 'number' && freshSnap.ask > 0 ? freshSnap.ask : ASK;
    if (freshBid > 0 && freshAsk > 0) return (freshBid + freshAsk) / 2;
    return 0;
  }, [ASK, BID, isPendingOrderType, isStopLimitOrderType, pendingEntryPrice, pendingStopLimitPrice, symbol]);

  // Steps the Stop Loss price up or down by 10 price points and enables SL protection.
  const adjustStopLoss = useCallback(
    (direction: -1 | 1) => {
      const seed = slEnabled && slPrice > 0 ? slPrice : resolveProtectionPriceSeed();
      if (seed <= 0) {
        // A silent return here read as a dead stepper button.
        showModal({
          visible: true,
          type: 'error',
          title: t('Market Data Unavailable'),
          message: t('Wait for a live price before setting Stop Loss or Take Profit.'),
        });

        return;
      }

      const initialStep = isPendingOrderType && (!slEnabled || slPrice <= 0)
        ? (getChartOrderSide(orderType) === 'buy' ? -1 : 1) * Math.max(pendingOffset, pricePointSize * 10)
        : direction * pricePointSize * 10;
      const nextPrice = roundPendingPrice(seed + initialStep);
      if (nextPrice <= 0) return;
      setSlEnabled(true);
      setSlPrice(nextPrice);
    },
    [isPendingOrderType, orderType, pendingOffset, pricePointSize, resolveProtectionPriceSeed, roundPendingPrice, slEnabled, slPrice, showModal, t],
  );

  // Steps the Take Profit price up or down by 10 price points and enables TP protection.
  const adjustTakeProfit = useCallback(
    (direction: -1 | 1) => {
      const seed = tpEnabled && tpPrice > 0 ? tpPrice : resolveProtectionPriceSeed();
      if (seed <= 0) {
        showModal({
          visible: true,
          type: 'error',
          title: t('Market Data Unavailable'),
          message: t('Wait for a live price before setting Stop Loss or Take Profit.'),
        });

        return;
      }

      const initialStep = isPendingOrderType && (!tpEnabled || tpPrice <= 0)
        ? (getChartOrderSide(orderType) === 'buy' ? 1 : -1) * Math.max(pendingOffset, pricePointSize * 10)
        : direction * pricePointSize * 10;
      const nextPrice = roundPendingPrice(seed + initialStep);
      if (nextPrice <= 0) return;
      setTpEnabled(true);
      setTpPrice(nextPrice);
    },
    [isPendingOrderType, orderType, pendingOffset, pricePointSize, resolveProtectionPriceSeed, roundPendingPrice, tpEnabled, tpPrice, showModal, t],
  );

  // Routes SL/TP stepper taps through the backend capability check before adjusting either protection level.
  const handleStopLevelAdjustment = useCallback(
    (target: 'sl' | 'tp', direction: -1 | 1) => {
      // Backend capability gate: keep both complete adjustment functions and
      // payload wiring intact, but do not expose values the API cannot apply.
      if (protectionBackendLocked) {
        Alert.alert(t(SLTP_COMING_SOON_TITLE), t(getActiveSltpUnavailableMessage()));
        return;
      }

      if (target === 'sl') {
        adjustStopLoss(direction);
        return;
      }

      adjustTakeProfit(direction);
    },
    [adjustStopLoss, adjustTakeProfit, protectionBackendLocked, t],
  );

  /* Pending order placement */
  // Pending orders share market-order safety checks, then add price_open and
  // type so the backend can create the correct pending order.
  const handlePlacePendingOrder = async () => {
    // Guard 1: Verify pending orders are enabled, user is authorized (not investor read-only), and live quotes are fresh.
    // A retained callback must not prompt for login or submit a preview draft.
    if (isPendingOrderPlacementBackendLocked(orderType)) return;
    if (requestOrrnnDemoTradeAuth({
      kind: 'pending-order',
      symbol,
      side: getChartOrderSide(orderType),
      origin: resolvedOrigin,
    })) {
      return;
    }

    if (blockInvestorTradeAction(t)) return;
    if (isMarketExecution) return;
    const pendingProtectionLockedAtSubmit =
      isPendingOrderProtectionBackendLocked();
    if (pendingProtectionLockedAtSubmit && hasProtectionIntent) {
      showModal({
        visible: true,
        type: 'error',
        title: t(SLTP_COMING_SOON_TITLE),
        message: t(getActiveSltpUnavailableMessage()),
        side: getChartOrderSide(orderType),
      });

      return;
    }

    // Verify live Bid/Ask quotes are fresh before allowing a pending order to be placed.
    const currentQuoteAvailability =
      typeof resolveFreshSubmitQuoteAvailability === 'function'
        ? resolveFreshSubmitQuoteAvailability()
        : resolveCurrentQuoteAvailability();
    if (!currentQuoteAvailability.allowed) {
      const pendingSideValue = getChartOrderSide(orderType);
      recordBlockedPriceAction('order_ticket_pending_order', currentQuoteAvailability);
      showModal({
        visible: true,
        type: 'error',
        title: 'Market Data Unavailable',
        message: quoteActionBlockMessage(currentQuoteAvailability),
        side: pendingSideValue,
      });

      return;
    }

    if (tradeTapLockRef.current || tradeActionLocked || pendingSide !== null) return;

    // Guard 2: Validate trigger price, stop-limit price, SL/TP distance rules, trading policy, auth token, and active account session.
    const pendingSideValue = getChartOrderSide(orderType);
    const pendingType = normalizePendingOrderType(orderType);
    const resolvedPendingDigits =
      typeof instrumentMeta?.digits === 'number' && Number.isInteger(instrumentMeta.digits)
        ? instrumentMeta.digits
        : (typeof priceDecimals === 'number' && Number.isInteger(priceDecimals) && priceDecimals >= 0 && priceDecimals <= 10
          ? priceDecimals
          : undefined);
    const resolvedPendingStopsLevel =
      instrumentMeta?.stopsLevel !== undefined
        ? instrumentMeta.stopsLevel
        : (resolvedPendingDigits !== undefined ? '0' : undefined);
    if (!pendingPriceRulesReady({ digits: resolvedPendingDigits, stopsLevel: resolvedPendingStopsLevel })) {
      showModal({ visible: true, type: 'error', title: 'Symbol Details Unavailable', message: 'Wait for the symbol price precision and stop distance to load.', side: pendingSideValue });
      return;
    }

    const pendingValidation = pendingType ? validatePendingOrder({
      type: pendingType, price: roundPendingPrice(pendingEntryPrice), priceLimit: roundPendingPrice(pendingStopLimitPrice),
      sl: slEnabled ? roundPendingPrice(slPrice) : null, tp: tpEnabled ? roundPendingPrice(tpPrice) : null,
      bid: currentQuoteAvailability.bid, ask: currentQuoteAvailability.ask,
      digits: resolvedPendingDigits ?? priceDecimals, tickSize: priceTickSize, stopsLevel: resolvedPendingStopsLevel,
    }) : 'Select a valid pending order type.';

    if (pendingValidation) {
      showModal({ visible: true, type: 'error', title: 'Invalid Pending Order', message: pendingValidation, side: pendingSideValue });
      return;
    }

    const submittedPendingVolume = (() => {
      const liveInput =
        typeof volumeInputRef !== 'undefined'
          ? volumeInputRef.current
          : (typeof volumeInput !== 'undefined' ? volumeInput : undefined);
      if (typeof liveInput !== 'string') {
        return typeof volumeRef !== 'undefined' ? volumeRef.current : volume;
      }
      const draft = liveInput.trim();
      if (!draft || draft === '.' || (typeof isValidTradeVolume === 'function' && !isValidTradeVolume(draft, volumeBounds))) {
        return Number.NaN;
      }
      const parsed = Number(draft);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : Number.NaN;
    })();
    if (!Number.isFinite(submittedPendingVolume) || submittedPendingVolume <= 0) {
      const feedback = createFrontendTradingError('Invalid Volume', 'Enter a valid trade volume within the symbol limits.');
      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: pendingSideValue });
      return;
    }
    if (
      typeof setTradeVolume === 'function' &&
      typeof useUserPreferences !== 'undefined' &&
      Math.abs(useUserPreferences.getState().tradeVolume - submittedPendingVolume) > 0.000001
    ) {
      setTradeVolume(submittedPendingVolume);
    }

    const pendingPolicyError = checkOrderPolicy(instrumentMeta, submittedPendingVolume, pendingSideValue, accountDetails);
    if (pendingPolicyError) {
      const feedback = createFrontendTradingError('Order Not Allowed', pendingPolicyError);
      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: pendingSideValue });
      return;
    }

    // Acquire the pending-order submission lock and confirm local credentials + broker session identity before sending.
    tradeTapLockRef.current = true;
    tradeTapLockSideRef.current = pendingSideValue;
    const releaseLock = () => {
      tradeTapLockRef.current = false;
      tradeTapLockSideRef.current = null;
      setTradeActionLocked(false);
      setPendingSide(null);
    };

    if (!accountDetails?.id || !accountDetails?.credentials?.accessToken) {
      const feedback = createFrontendTradingError(
        'Authentication Error',
        'Log in again before placing an order.',
      );

      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: pendingSideValue });
      releaseLock();

      return;
    }

    const tradingLogin = resolveTradingLogin();
    if (!tradingLogin) {
      const feedback = createFrontendTradingError('Account Error', 'Could not resolve the active trading account.');
      showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: pendingSideValue });
      releaseLock();

      return;
    }

    const pendingActionProvenance = captureActiveBrokerSessionProvenance();
    if (
      !pendingActionProvenance ||
      pendingActionProvenance.identity.accountLogin !== String(tradingLogin)
    ) {
      releaseLock();
      return;
    }

    // Step 3: Build the pending-order payload, send it to the broker, render the placement receipt, and refresh pending-order caches.
    let pendingReceiptId: number | undefined;
    try {
      const brokerIdForOrder = brokerId || undefined;
      const payload = {
        account_login: tradingLogin,
        broker_id: brokerIdForOrder,
        symbol,
        side: pendingSideValue,
        volume: submittedPendingVolume,
        digits: priceDecimals,
        tickSize: priceTickSize,
        time_in_force: pendingTimeInForce,
        expiry: pendingExpiry(pendingTimeInForce, pendingExpirySeconds),
        ...(pendingEntryPrice > 0 ? { price: pendingEntryPrice } : {}),
        ...(isStopLimitOrderType && pendingStopLimitPrice > 0 ? { stopLimitPrice: pendingStopLimitPrice } : {}),
        ...(!pendingProtectionLockedAtSubmit && slEnabled && slPrice > 0 ? { price_sl: slPrice } : {}),
        ...(!pendingProtectionLockedAtSubmit && tpEnabled && tpPrice > 0 ? { price_tp: tpPrice } : {}),
        comment: typeof routeComment === 'string' ? routeComment.trim().slice(0, 31) : '',
        type: orderType.toLowerCase().replace(/\s+/g, '_'),
        ...(fillPolicyExplicitlySelected && supportsChartTradeFillPolicy(orderType) ? { execution_policy: fillPolicy } : {}),
      };

      logOrderTicketDiagnostic('[PENDING-ORDER-PAYLOAD]', payload);

      const request = ordersApi.placePendingOrder(payload);
      pendingReceiptId = nextReceiptIdRef.current++;
      orderTicketReceiptController.applyEvent({
        queueId: pendingReceiptId, status: 'pending', side: pendingSideValue, symbol, volume: submittedPendingVolume,
      });

      setTradeActionLocked(true);
      setPendingSide(pendingSideValue);
      const data = await request;
      if (!isActiveBrokerSessionProvenanceCurrent(pendingActionProvenance)) return;

      // Check whether the broker accepted the pending order and returned a ticket number before showing the placed receipt.
      if (['rejected', 'failed', 'error'].includes((data.status ?? '').toLowerCase())) {
        const feedback = classifyTradingError(
          { status: 400, data: { message: data.comment || `Server returned status: ${data.status}` } },
          { action: 'place-order' },
        );

        showModal({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: pendingSideValue }, pendingReceiptId);
        return;
      }

      const pendingOrderEvidence = resolveBrokerExecutionEvidence(data);

      if (pendingOrderEvidence.ticket !== undefined) {
        const submitted = orderTicketReceiptController.getSnapshot().find(row => row.queueId === pendingReceiptId);
        if (submitted) orderTicketReceiptController.applyEvent({
          ...submitted,
          status: 'placed',
          feedback: {
            visible: true, type: 'success', executionConfirmed: false,
            title: 'Pending Order Placed', side: pendingSideValue, symbol, volume: submittedPendingVolume,
            ticket: String(pendingOrderEvidence.ticket),
          },
        });
      } else {
        showModal({
          visible: true,
          type: 'success',
          executionConfirmed: false,
          title: 'Pending Order Submitted — Confirmation Pending',
          message: 'The broker accepted the request without returning an order ticket. Verify it in Orders before acting on it.',
          side: pendingSideValue,
          symbol: symbol.replace(/\//g, ''),
          volume: submittedPendingVolume,
        }, pendingReceiptId);
      }

      // Reconcile only after the receipt, without holding the submit lock.
      void invalidateSessionQueryRoots(
        queryClient,
        pendingActionProvenance.cacheNamespace,
        ['pendingOrders', 'ordersByLogin', 'accountOrders'],
      );
    } catch (error: any) {
      // Step 4: Surface broker/network rejection details while ignoring stale responses from a previous account session.
      if (!isActiveBrokerSessionProvenanceCurrent(pendingActionProvenance)) return;
      const feedback = classifyTradingError(error, { action: 'place-order' });
      const rawMsg = redactSensitiveString(
        String(error?.response?.data?.message || error?.response?.data?.error || error?.data?.message || ''),
      );

      const displayMsg = feedback.message || rawMsg;
      showModal(
        { visible: true, type: 'error', title: feedback.title, message: displayMsg, side: pendingSideValue },
        pendingReceiptId,
        feedback.status !== 202 && (feedback.kind === 'backend-rejection' || feedback.kind === 'rate-limit')
          ? 'failed' : 'unconfirmed',
      );
    } finally {
      const unsettled = orderTicketReceiptController.getSnapshot().find(row => row.queueId === pendingReceiptId);
      if (unsettled?.status === 'pending') orderTicketReceiptController.dismiss(unsettled.queueId);
      releaseLock();
    }
  };

  // Compute the current Bid-Ask spread measured in symbol price points for the header pillar and telemetry row.
  const rawSpreadPoints = pricePointSize > 0 && ASK > 0 && BID > 0 && Number.isFinite(ASK) && Number.isFinite(BID)
    ? Math.round((ASK - BID) / pricePointSize)
    : Number.NaN;

  const spread = Math.max(0, rawSpreadPoints);

  const androidPendingCriteriaMatched =
    !isMarketExecution &&
    !pendingOrderPlacementBackendLocked &&
    !tradeActionDisabled &&
    pendingEntryPrice > 0 &&
    androidPendingValidationError === null;
  const slValueColor = isDark ? '#EF4444' : '#DC2626';
  const tpValueColor = isDark ? '#22C55E' : '#16A34A';
  const mutedPlaceBg = isDark ? '#3A3A3C' : '#9CA3AF';

  // Memoized props & stable callbacks so OrderTicketIosLayout and PendingOrderFields bail out on unaffected updates.
  const pendingFieldsRules = useMemo(
    () => ({ digits: priceDecimals, tickSize: priceTickSize, stopsLevel: instrumentMeta?.stopsLevel }),
    [priceDecimals, priceTickSize, instrumentMeta?.stopsLevel],
  );
  const requestQuoteStateMemo = useMemo(
    () => ({
      phase: requestQuoteFlow.phase,
      quote: requestQuoteFlow.quote,
      remainingMs: requestQuoteFlow.isExpired ? 0 : requestQuoteFlow.getRemainingMs(),
      isExpired: requestQuoteFlow.isExpired,
      busy: requestQuoteFlow.busy,
    }),
    [
      requestQuoteFlow.phase,
      requestQuoteFlow.quote,
      requestQuoteFlow.getRemainingMs,
      requestQuoteFlow.isExpired,
      requestQuoteFlow.busy,
    ],
  );
  const volumePlaceholder = useMemo(
    () => formatTradeVolume(volume, volumeBounds),
    [volume, volumeBounds],
  );
  const handleVolumeDelta = useCallback(
    (delta: number) => updateVolume(volumeRef.current + delta),
    [updateVolume],
  );
  const handleSlValueChange = useCallback((value: number) => {
    setSlEnabled(value > 0);
    setSlPrice(value);
  }, []);
  const handleTpValueChange = useCallback((value: number) => {
    setTpEnabled(value > 0);
    setTpPrice(value);
  }, []);
  const handleExpirationChange = useCallback((mode: PendingTimeInForce, timestamp: number | null) => {
    setPendingTimeInForce(mode);
    setPendingExpirySeconds(timestamp);
  }, []);
  const latestActionHandlersRef = useRef({
    handlePlaceOrder,
    handleRequestQuoteSide,
    handleConfirmRequestQuote,
  });
  latestActionHandlersRef.current = {
    handlePlaceOrder,
    handleRequestQuoteSide,
    handleConfirmRequestQuote,
  };
  const handleDeclineRequote = useCallback(() => {
    setRequotePrompt(REQUOTE_PROMPT_INITIAL);
  }, []);
  const handleAcceptRequote = useCallback(
    (acceptedPrice: number | undefined) => {
      const pending = requotePrompt;
      setRequotePrompt(REQUOTE_PROMPT_INITIAL);
      if (blockInvestorTradeAction(t)) {
        return;
      }
      void latestActionHandlersRef.current.handlePlaceOrder(
        pending.side,
        acceptedPrice !== undefined ? { overridePrice: acceptedPrice } : undefined,
      );
    },
    [requotePrompt, t],
  );
  const handleRequestQuoteStable = useCallback((side: TradeSide) => {
    void latestActionHandlersRef.current.handleRequestQuoteSide(side);
  }, []);
  const handleConfirmRequestQuoteStable = useCallback(() => {
    void latestActionHandlersRef.current.handleConfirmRequestQuote();
  }, []);
  // Opaque reference token invalidated whenever submit-time-only closure state changes
  // (session credentials, instrument metadata, brokerId, or fillPolicyExplicitlySelected),
  // allowing memo(OrderTicketIosLayout) to safely skip quote-only ticks while keeping inline handlers fresh.
  const submitContextToken = useMemo(
    () => ({}),
    [accountDetails, brokerId, fillPolicyExplicitlySelected, instrumentMeta, routeComment, routeProtectionDraftId],
  );
  const androidOrderTypeTabsNode = useMemo(
    () => (
      <ScrollView
        horizontal
        directionalLockEnabled
        nestedScrollEnabled
        {...({ delaysContentTouches: false } as Record<string, unknown>)}
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={styles.orderTypeTabsScroll}
        contentContainerStyle={styles.orderTypeTabs}
      >
        {embeddedHost?.modifyPositionLabel && embeddedHost?.onSelectModifyPosition ? (
          <FastPressable
            hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
            style={styles.orderTypeTab}
            accessibilityRole="button"
            accessibilityLabel={embeddedHost.modifyPositionLabel}
            onPress={embeddedHost.onSelectModifyPosition}
            latencyLabel="orderTicket.orderType.modifyPosition"
          >
            <Text style={styles.orderTypeTabText}>{embeddedHost.modifyPositionLabel}</Text>
          </FastPressable>
        ) : null}
        {CHART_ORDER_TYPES.map((option) => {
          const active = option === orderType;
          const isSell = option.toLowerCase().startsWith('sell');
          const isBackendLocked = isPendingOrderTypeBackendLocked(option);

          return (
            <FastPressable
              key={option}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[
                styles.orderTypeTab,
                active && styles.orderTypeTabActive,
                active && { borderColor: isSell ? SELL_C : BUY_C },
                isBackendLocked && styles.orderTypeTabLocked,
              ]}
              disabled={isBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={isBackendLocked ? `${option}. Locked` : option}
              accessibilityState={{ selected: active, disabled: isBackendLocked }}
              onPress={() => {
                // Preserve the complete pending-order path below. This UI
                // gate lifts automatically when the backend-ready flag is
                // enabled after API integration and verification.
                if (isPendingOrderTypeBackendLocked(option)) {
                  return;
                }

                setOrderType(option);
              }}
              latencyLabel={`orderTicket.orderType.${option}`}
            >
              <Text style={[styles.orderTypeTabText, active && styles.orderTypeTabTextActive]}>{option}</Text>
              {isBackendLocked ? (
                <Ionicons name="lock-closed" size={13} color={T.textMuted} />
              ) : null}
            </FastPressable>
          );
        })}
      </ScrollView>
    ),
    [
      BUY_C,
      SELL_C,
      T.textMuted,
      embeddedHost?.modifyPositionLabel,
      embeddedHost?.onSelectModifyPosition,
      orderType,
      styles.orderTypeTab,
      styles.orderTypeTabActive,
      styles.orderTypeTabLocked,
      styles.orderTypeTabText,
      styles.orderTypeTabTextActive,
      styles.orderTypeTabs,
      styles.orderTypeTabsScroll,
    ],
  );

  return (
    <View
      collapsable={false}
      style={[
        styles.root,
        styles.rootSheetBounds,
        {
          paddingBottom: Math.max(insets.bottom, Platform.OS === 'android' ? 12 : 0),
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
      onLayout={({ nativeEvent }) => orderTicketReceiptAnchor.update({ rootHeight: nativeEvent.layout.height })}
    >
      {/* iPhone look: the top bar, the form, the prices and the buttons are drawn by
          OrderTicketIosLayout.tsx. Every value and every action still comes from this component,
          so the trading logic is the same on both platforms. Android draws the layout below. */}
      {ORDER_TICKET_IOS_LAYOUT ? (
        <OrderTicketIosLayoutWithCountdown
          T={T}
          isDark={isDark}
          t={t}
          topInset={insets.top}
          bottomInset={insets.bottom}
          isFormSheet={!embeddedHost}
          symbol={symbol}
          active={isScreenFocused}
          submitContextToken={submitContextToken}
          onBack={handleOrderTicketBack}
          onOpenSymbolPicker={handleOpenSymbolPicker}
          orderType={orderType}
          onSelectOrderType={setOrderType}
          modifyPositionLabel={embeddedHost?.modifyPositionLabel}
          onSelectModifyPosition={embeddedHost?.onSelectModifyPosition}
          volumeInput={volumeInput}
          volumePlaceholder={volumePlaceholder}
          onVolumeInputFocus={handleVolumeInputFocus}
          onVolumeInputChange={handleVolumeDraftChange}
          onVolumeInputCommit={commitVolumeInput}
          onVolumeDelta={handleVolumeDelta}
          protectionLocked={protectionBackendLocked}
          slPrice={slEnabled ? slPrice : 0}
          tpPrice={tpEnabled ? tpPrice : 0}
          onStepProtection={handleStopLevelAdjustment}
          onSlChange={handleSlValueChange}
          onTpChange={handleTpValueChange}
          pendingPrice={pendingEntryPrice}
          pendingStopLimitPrice={pendingStopLimitPrice}
          onPendingPriceChange={handlePendingEntryPriceChange}
          onPendingStopLimitPriceChange={setPendingStopLimitPrice}
          priceStep={priceTickSize}
          stopsLevel={instrumentMeta?.stopsLevel}
          roundPrice={roundPendingPrice}
          timeInForce={pendingTimeInForce}
          expirySeconds={pendingExpirySeconds}
          onExpiration={handleExpirationChange}
          pendingFieldsDisabled={pendingSide !== null || investorReadOnly}
          pendingPlacementLocked={pendingOrderPlacementBackendLocked}
          pendingSubmitDisabled={pendingOrderPlacementBackendLocked || tradeActionDisabled || pendingEntryPrice <= 0}
          pendingValidationError={androidPendingValidationError}
          pendingBusy={pendingSide !== null}
          onPlacePending={() => { void handlePlacePendingOrder(); }}
          fillPolicy={fillPolicy}
          supportedFillPolicies={supportedFillPolicies}
          onSelectFillPolicy={handleSelectFillPolicy}
          fillPolicyLabel={`${fillPolicy} · ${t(FILL_POLICY_LABELS[fillPolicy])}`}
          bid={BID}
          ask={ASK}
          priceDecimals={priceDecimals}
          tradeUnavailable={tradeActionUnavailable}
          isSideDisabled={isSideActionDisabled}
          isSideBusy={isTradeActionPending}
          onPlaceMarket={(side) => { void handlePlaceOrder(side); }}
          quoteUnavailableMessage={quoteIsUnavailable ? quoteUnavailableMessage : ''}
          receiptAnchor={orderTicketReceiptAnchor}
          scrollPauseHandlers={iosScrollPauseHandlers}
          executionMode={symbolExecutionMode}
          executionModeLabel={executionModeLabel}
          executionModeUnsupported={!executionModeSupported}
          deviationInput={deviationInput}
          deviationError={deviationError}
          onDeviationInputChange={handleDeviationInputChange}
          onDeviationDelta={handleDeviationDelta}
          instantRestBridgeWarning={instantRestBridgeWarning}
          requestQuoteState={requestQuoteStateMemo}
          subscribeRequestQuoteCountdown={requestQuoteFlow.subscribeCountdown}
          getRequestQuoteRemainingMs={requestQuoteFlow.getRemainingMs}
          onRequestQuote={handleRequestQuoteStable}
          onConfirmRequestQuote={handleConfirmRequestQuoteStable}
          onResetRequestQuote={requestQuoteFlow.resetQuote}
        />
      ) : (
      <>
      {/* Compact header: back button, current symbol, and symbol picker. */}
      <View style={[styles.header, { paddingTop: insets.top + 2, zIndex: 10 }]}>
        <FastPressable
          onPress={handleOrderTicketBack}
          activateOnPressIn
          latencyLabel="orderTicket.back"
          latencyBudgetMs={50}
          unstable_pressDelay={0}
          hitSlop={{ top: 24, bottom: 24, left: 24, right: 24 }}
          style={styles.backBtn}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </FastPressable>
        <View style={styles.hCenter}>
          <Text style={styles.hSymbol}>{symbol?.replace(/\//g, '')}</Text>
        </View>
        <FastPressable
          style={styles.symbolPickerBtn}
          onPress={handleOpenSymbolPicker}
          activateOnPressIn
          activateOnTouchStart
          latencyLabel="orderTicket.symbol.open"
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          accessibilityRole="button"
          accessibilityLabel={t('Select Symbol')}
          testID="order-ticket-symbol-picker-button"
        >
          <Ionicons name="logo-usd" size={20} color={T.accent} />
        </FastPressable>
      </View>

      {/* Prices and the form share one scroll area so the ticket stays reachable
          on short landscape screens and while the software keyboard is open. */}
      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        style={styles.root}
        contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 2, paddingBottom: 24 }}
        onLayout={({ nativeEvent }) => orderTicketReceiptAnchor.update({
          viewportTop: nativeEvent.layout.y, viewportHeight: nativeEvent.layout.height,
        })}
        onScroll={({ nativeEvent }) => orderTicketReceiptAnchor.update({ scrollOffset: nativeEvent.contentOffset.y })}
        onScrollBeginDrag={(e) => {
          iosScrollPauseHandlers.onScrollBeginDrag?.(e);
          orderTicketReceiptAnchor.update({ scrollOffset: e.nativeEvent.contentOffset.y });
        }}
        onScrollEndDrag={(e) => {
          iosScrollPauseHandlers.onScrollEndDrag?.(e);
          orderTicketReceiptAnchor.update({ scrollOffset: e.nativeEvent.contentOffset.y });
        }}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={(e) => {
          iosScrollPauseHandlers.onMomentumScrollEnd?.(e);
          orderTicketReceiptAnchor.update({ scrollOffset: e.nativeEvent.contentOffset.y });
        }}
        scrollEventThrottle={Platform.OS === 'ios' ? 32 : 16}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
      {/* Order type, volume, risk controls, graph, market data, and submit controls. */}
        {/* 
 * Order type tabs: 
 * Allows the user to switch between Market Execution and pending order types 
 * (Buy Limit, Sell Limit, Buy Stop, Sell Stop, Buy Stop Limit, Sell Stop Limit).
 */}
        <Text style={styles.sectionTitle}>ORDER TYPE</Text>
        {androidOrderTypeTabsNode}

        {isMarketExecution ? (
          <>
            <View style={styles.executionModeRow} testID="order-ticket-execution-mode-row">
              <Text style={styles.rowLabel}>{t('Execution')}</Text>
              <Text
                style={[
                  styles.rowValueWhite,
                  !executionModeSupported && { color: SELL_C },
                ]}
              >
                {t(executionModeLabel)}
              </Text>
            </View>
            {!executionModeSupported ? (
              <View style={styles.marketDataGuard} accessibilityRole="alert" testID="order-ticket-unsupported-execution-banner">
                <Ionicons name="warning-outline" size={18} color={T.trading.sell.primary} />
                <Text style={styles.marketDataGuardText}>
                  {t('This instrument execution mode is unsupported on this client.')}
                </Text>
              </View>
            ) : null}
          </>
        ) : null}
        <View style={styles.hairline} />


        {/* Volume controls: typed lot input, plus/minus stepper, and quick presets. */}
        <View style={styles.volSection}>
          <Text style={styles.rowLabel} maxFontSizeMultiplier={1.25}>Volume</Text>
          <View style={styles.volStepper}>
            <FastPressable style={styles.volBtn} onPress={() => adj(-1)} accessibilityRole="button" accessibilityLabel={t('Decrease volume')} latencyLabel="orderTicket.volume.decrement" hitSlop={8}>
              <Ionicons name="remove" size={18} color={T.textSub} />
            </FastPressable>
            <View style={styles.volCenter}>
              <TextInput
                style={styles.volInput}
                maxFontSizeMultiplier={1.25}
                accessibilityLabel={t('Volume')}
                value={volumeInput}
                onFocus={handleVolumeInputFocus}
                onChangeText={handleVolumeDraftChange}
                onBlur={commitVolumeInput}
                onSubmitEditing={commitVolumeInput}
                keyboardType="decimal-pad"
                returnKeyType="done"
                placeholder={formatTradeVolume(volume, volumeBounds)}
                placeholderTextColor={T.textMuted}
              />
            </View>
            <FastPressable style={styles.volBtn} onPress={() => adj(1)} accessibilityRole="button" accessibilityLabel={t('Increase volume')} latencyLabel="orderTicket.volume.increment" hitSlop={8}>
              <Ionicons name="add" size={18} color={T.textSub} />
            </FastPressable>
          </View>
        </View>
        <View style={[styles.quickRow, compactQuickPills && styles.quickRowWrap]}>
          {[0.01, 0.05, 0.10, 0.50, 1.00].map(v => (
            <FastPressable
              key={v}
              style={[
                styles.quickPill,
                compactQuickPills && styles.quickPillCompact,
                Math.abs(volume - v) < 0.000001 && styles.quickPillActive,
              ]}
              onPress={() => updateVolume(v)}
              accessibilityRole="button"
              accessibilityLabel={`${t('Volume')} ${v.toFixed(2)}`}
              accessibilityState={{ selected: Math.abs(volume - v) < 0.000001 }}
              latencyLabel={`orderTicket.volume.quick.${v.toFixed(2)}`}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
                style={[styles.quickTxt, Math.abs(volume - v) < 0.000001 && styles.quickTxtActive]}
              >
                {(v || 0).toFixed(2)}
              </Text>
            </FastPressable>
          ))}
        </View>

        <View style={styles.hairline} />

        {/* MT5-style protection controls: compact SL/TP steppers above Fill policy. */}
        {isMarketExecution && <View style={[styles.sltpRow, protectionBackendLocked && styles.sltpRowDisabled]}>
          <View style={[styles.sltpGroup, stackSltpRow && styles.sltpGroupStacked]}>
            <FastPressable
              style={styles.sltpBtn}
              onPress={() => handleStopLevelAdjustment('sl', -1)}
              latencyLabel="orderTicket.sl.decrement"
              hitSlop={8}
              disabled={protectionBackendLocked}
              accessibilityLabel={t('Decrease Stop Loss')}
              accessibilityState={{ disabled: protectionBackendLocked }}
            >
              <Text style={styles.sltpAction} maxFontSizeMultiplier={1.25}>-</Text>
            </FastPressable>
            <FastPressable
              style={{ flex: 1, minWidth: 0, alignItems: 'center' }}
              onPress={() => {
                if (slEnabled) {
                  setSlEnabled(false);
                  setSlPrice(0);
                }
              }}
              disabled={!slEnabled || protectionBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={slEnabled ? t('Clear Stop Loss') : t('Stop Loss')}
            >
              <Text
                style={[styles.sltpLabel, slEnabled && styles.sltpValue, slEnabled && slPrice > 0 && { color: slValueColor }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
              >
                {slEnabled && slPrice > 0 ? formatBackendPrice(slPrice) : 'SL'}
              </Text>
            </FastPressable>
            <FastPressable
              style={styles.sltpBtn}
              onPress={() => handleStopLevelAdjustment('sl', 1)}
              latencyLabel="orderTicket.sl.increment"
              hitSlop={8}
              disabled={protectionBackendLocked}
              accessibilityLabel={t('Increase Stop Loss')}
              accessibilityState={{ disabled: protectionBackendLocked }}
            >
              <Text style={styles.sltpAction} maxFontSizeMultiplier={1.25}>+</Text>
            </FastPressable>
          </View>

          {/* Inline Take Profit (TP) -/+ stepper and tap-to-clear label. */}
          <View style={[styles.sltpGroup, stackSltpRow && styles.sltpGroupStacked]}>
            <FastPressable
              style={styles.sltpBtn}
              onPress={() => handleStopLevelAdjustment('tp', -1)}
              latencyLabel="orderTicket.tp.decrement"
              hitSlop={8}
              disabled={protectionBackendLocked}
              accessibilityLabel={t('Decrease Take Profit')}
              accessibilityState={{ disabled: protectionBackendLocked }}
            >
              <Text style={styles.sltpAction} maxFontSizeMultiplier={1.25}>-</Text>
            </FastPressable>
            <FastPressable
              style={{ flex: 1, minWidth: 0, alignItems: 'center' }}
              onPress={() => {
                if (tpEnabled) {
                  setTpEnabled(false);
                  setTpPrice(0);
                }
              }}
              disabled={!tpEnabled || protectionBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={tpEnabled ? t('Clear Take Profit') : t('Take Profit')}
            >
              <Text
                style={[styles.sltpLabel, tpEnabled && styles.sltpValue, tpEnabled && tpPrice > 0 && { color: tpValueColor }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
              >
                {tpEnabled && tpPrice > 0 ? formatBackendPrice(tpPrice) : 'TP'}
              </Text>
            </FastPressable>
            <FastPressable
              style={styles.sltpBtn}
              onPress={() => handleStopLevelAdjustment('tp', 1)}
              latencyLabel="orderTicket.tp.increment"
              hitSlop={8}
              disabled={protectionBackendLocked}
              accessibilityLabel={t('Increase Take Profit')}
              accessibilityState={{ disabled: protectionBackendLocked }}
            >
              <Text style={styles.sltpAction} maxFontSizeMultiplier={1.25}>+</Text>
            </FastPressable>
          </View>
        </View>}
        {protectionBackendLocked ? (
          <Text style={styles.sltpUnavailableText} accessibilityRole="alert">
            {t(getActiveSltpUnavailableMessage())}
          </Text>
        ) : null}

        {/* Instant Execution: slippage deviation control (points) + optional REST-only note. */}
        {isInstantExecutionMode ? (
          <>
            <View style={styles.volSection} testID="order-ticket-deviation-section">
              <Text style={styles.rowLabel}>{t('Deviation (pts)')}</Text>
              <View style={styles.volStepper}>
                <FastPressable
                  style={styles.volBtn}
                  onPress={() => handleDeviationDelta(-5)}
                  accessibilityRole="button"
                  accessibilityLabel={t('Decrease Deviation')}
                  latencyLabel="orderTicket.deviation.decrement"
                  hitSlop={8}
                >
                  <Ionicons name="remove" size={18} color={T.textSub} />
                </FastPressable>
                <View style={styles.volCenter}>
                  <TextInput
                    style={styles.volInput}
                    maxFontSizeMultiplier={1.25}
                    accessibilityLabel={t('Deviation (pts)')}
                    value={deviationInput}
                    onChangeText={handleDeviationInputChange}
                    keyboardType="number-pad"
                    returnKeyType="done"
                    placeholder="0"
                    placeholderTextColor={T.textMuted}
                    testID="order-ticket-deviation-input"
                  />
                </View>
                <FastPressable
                  style={styles.volBtn}
                  onPress={() => handleDeviationDelta(5)}
                  accessibilityRole="button"
                  accessibilityLabel={t('Increase Deviation')}
                  latencyLabel="orderTicket.deviation.increment"
                  hitSlop={8}
                >
                  <Ionicons name="add" size={18} color={T.textSub} />
                </FastPressable>
              </View>
            </View>
            {deviationError ? (
              <Text style={styles.sltpUnavailableText} accessibilityRole="alert">
                {deviationError}
              </Text>
            ) : null}
            {instantRestBridgeWarning ? (
              <Text style={styles.sltpUnavailableText}>
                {instantRestBridgeWarning}
              </Text>
            ) : null}
            <View style={styles.hairline} />
          </>
        ) : null}

        {/* Fill policy: mirrors MT5's compact order-ticket row before the graph and respects symbol fill_flags. */}
        {supportsChartTradeFillPolicy(orderType) ? (
          <>
            <View style={styles.fillPolicyBlock}>
              <View style={styles.fillPolicyHeaderRow}>
                <Text style={styles.fillPolicyLabel}>{t('Fill Policy')}</Text>
                <Text style={styles.fillPolicySummary} numberOfLines={1}>
                  {`${fillPolicy} · ${t(FILL_POLICY_LABELS[fillPolicy])}`}
                </Text>
              </View>
              <View style={[styles.quickRow, compactQuickPills && styles.quickRowWrap]} accessibilityRole="radiogroup">
                {ALL_ORDER_FILL_POLICIES.map((policy) => {
                  const supported = supportedFillPolicies.includes(policy);
                  const active = fillPolicy === policy;
                  return (
                    <FastPressable
                      key={policy}
                      style={[
                        styles.quickPill,
                        compactQuickPills && styles.quickPillCompact,
                        active && styles.quickPillActive,
                        !supported && styles.fillPolicyPillDisabled,
                      ]}
                      disabled={!supported}
                      onPress={() => handleSelectFillPolicy(policy)}
                      latencyLabel={`orderTicket.fillPolicy.${policy}`}
                      accessibilityRole="radio"
                      accessibilityLabel={t(FILL_POLICY_LABELS[policy])}
                      accessibilityState={{ selected: active, disabled: !supported }}
                    >
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.78}
                        maxFontSizeMultiplier={1.25}
                        style={[
                          styles.quickTxt,
                          active && styles.quickTxtActive,
                          !supported && styles.fillPolicyTxtDisabled,
                        ]}
                      >
                        {policy}
                      </Text>
                    </FastPressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.hairline} />
          </>
        ) : null}

        {/* Spread, server-calculated Margin, Account Leverage, and stale-quote warning banner. */}
        <View style={styles.tradeFeedbackAnchor}>
          <InfoRow label={t('Spread')} value={Number.isFinite(spread) ? `${spread} ${t('pts')}` : '--'} styles={styles} />
          <View style={styles.hairline} />
          <InfoRow label={t('Margin')} value={marginDisplay} loading={marginDisplay === '--' && !marginError && !accountSummaryError} styles={styles} />
          <View style={styles.hairline} />
          <InfoRow label={t('Acc. Leverage')} value={leverageDisplay} loading={backendLeverage === null && !accountSummaryError} styles={styles} />
          <View style={styles.hairline} />

          {quoteIsUnavailable ? (
            <View style={styles.marketDataGuard} accessibilityRole="alert">
              <Ionicons name="warning-outline" size={18} color={T.trading.sell.primary} />
              <Text style={styles.marketDataGuardText}>{quoteUnavailableMessage}</Text>
            </View>
          ) : null}
        </View>

        {/* Execution buttons: request quote, market orders, or pending order controls. */}
        {isMarketExecution && isRequestExecutionMode ? (
          <View
            style={styles.requestQuoteSection}
            onLayout={({ nativeEvent }) => orderTicketReceiptAnchor.update({ actionsTop: nativeEvent.layout.y })}
            testID="order-ticket-request-quote-section"
          >
            {(requestQuoteFlow.phase === 'quoted' || requestQuoteFlow.phase === 'confirming') && requestQuoteFlow.quote ? (
              <>
                <View style={styles.requestQuoteCard}>
                  <View style={styles.requestQuoteRow}>
                    <Text style={styles.requestQuoteTitle}>
                      {requestQuoteFlow.quote.side.toUpperCase()} {formatTradeVolume(requestQuoteFlow.quote.volume, volumeBounds)} {t('Lots')}
                    </Text>
                    <RequestQuoteCountdownLabel
                      subscribeCountdown={requestQuoteFlow.subscribeCountdown}
                      getRemainingMs={requestQuoteFlow.getRemainingMs}
                      isExpired={requestQuoteFlow.isExpired}
                      expiredLabel={t('Quote expired')}
                      style={styles.requestQuoteCountdown}
                      expiredColor={SELL_C}
                    />
                  </View>
                  <Text style={styles.requestQuotePrices}>
                    {t('Bid')} {formatBackendPrice(requestQuoteFlow.quote.bid ?? 0, '--', priceDecimals)} / {t('Ask')} {formatBackendPrice(requestQuoteFlow.quote.ask ?? 0, '--', priceDecimals)}
                  </Text>
                </View>
                <View style={styles.requestQuoteBtnRow}>
                  <FastPressable
                    style={[styles.execBtn, { backgroundColor: mutedPlaceBg }]}
                    onPress={requestQuoteFlow.resetQuote}
                    disabled={requestQuoteFlow.busy}
                    latencyLabel="orderTicket.requestQuote.reset"
                    accessibilityRole="button"
                    accessibilityLabel={t('New Quote')}
                    testID="order-ticket-request-reset-button"
                  >
                    <Text style={styles.execCta}>{t('New Quote')}</Text>
                  </FastPressable>
                  <FastPressable
                    style={[
                      styles.execBtn,
                      requestQuoteFlow.quote.side === 'buy' ? styles.execBuy : styles.execSell,
                      (requestQuoteFlow.isExpired || requestQuoteFlow.busy) && styles.execBtnDisabled,
                    ]}
                    onPress={() => { void handleConfirmRequestQuote(); }}
                    disabled={requestQuoteFlow.isExpired || requestQuoteFlow.busy}
                    latencyLabel="orderTicket.requestQuote.confirm"
                    accessibilityRole="button"
                    accessibilityLabel={requestQuoteFlow.quote.side === 'buy' ? t('Confirm Buy') : t('Confirm Sell')}
                    testID="order-ticket-request-confirm-button"
                  >
                    {requestQuoteFlow.phase === 'confirming' ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.execCta}>
                        {requestQuoteFlow.quote.side === 'buy' ? t('CONFIRM BUY') : t('CONFIRM SELL')}
                      </Text>
                    )}
                  </FastPressable>
                </View>
              </>
            ) : (
              <View style={styles.requestQuoteBtnRow}>
                <FastPressable
                  style={[
                    styles.execBtn,
                    styles.execSell,
                    (tradeActionUnavailable || requestQuoteFlow.busy) && styles.execBtnDisabled,
                  ]}
                  onPress={() => { void handleRequestQuoteSide(TRADE_SIDE.sell); }}
                  disabled={isSideActionDisabled(TRADE_SIDE.sell) || requestQuoteFlow.busy}
                  latencyLabel="orderTicket.requestQuote.sell"
                  accessibilityRole="button"
                  accessibilityLabel={t('Request Sell Quote')}
                  testID="order-ticket-request-sell-button"
                >
                  {requestQuoteFlow.phase === 'requesting' ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.execCta}>{t('REQUEST SELL QUOTE')}</Text>
                  )}
                </FastPressable>
                <FastPressable
                  style={[
                    styles.execBtn,
                    styles.execBuy,
                    (tradeActionUnavailable || requestQuoteFlow.busy) && styles.execBtnDisabled,
                  ]}
                  onPress={() => { void handleRequestQuoteSide(TRADE_SIDE.buy); }}
                  disabled={isSideActionDisabled(TRADE_SIDE.buy) || requestQuoteFlow.busy}
                  latencyLabel="orderTicket.requestQuote.buy"
                  accessibilityRole="button"
                  accessibilityLabel={t('Request Buy Quote')}
                  testID="order-ticket-request-buy-button"
                >
                  {requestQuoteFlow.phase === 'requesting' ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.execCta}>{t('REQUEST BUY QUOTE')}</Text>
                  )}
                </FastPressable>
              </View>
            )}
          </View>
        ) : isMarketExecution ? (
          <>
            <AndroidMarketBidAskStrip
              symbol={symbol}
              active={isScreenFocused}
              fallbackBid={BID}
              fallbackAsk={ASK}
              priceDecimals={priceDecimals}
              sellLabel={t('Bid')}
              buyLabel={t('Ask')}
              styles={styles}
            />
            <View
              style={styles.execRow}
              onLayout={({ nativeEvent }) => orderTicketReceiptAnchor.update({ actionsTop: nativeEvent.layout.y })}
            >
              {tradeButtonActions.map((action) => (
                <FastPressable
                  key={action.side}
                  style={[
                    styles.execBtn,
                    action.execStyle,
                    tradeActionUnavailable && styles.execBtnDisabled,
                  ]}
                  android_ripple={{ color: 'rgba(255, 255, 255, 0.28)', foreground: true }}
                  onPress={() => { void handlePlaceOrder(action.side); }}
                  activateOnPressIn
                  unstable_pressDelay={0}
                  latencyLabel={`orderTicket.exec.${action.side}`}
                  latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                  disabled={isSideActionDisabled(action.side)}
                  accessibilityState={{ disabled: isSideActionDisabled(action.side), busy: isTradeActionPending(action.side) }}
                  accessibilityRole="button"
                  accessibilityLabel={action.marketLabel}
                  testID={action.execTestID}
                >
                  <View style={styles.execButtonContent}>
                    <Text style={styles.execCta}>{action.marketLabel}</Text>
                  </View>
                </FastPressable>
              ))}
            </View>
          </>
        ) : (
          <>
            {/* Pending order info card explains the selected order type and trigger price. */}
            <View style={styles.pendingSubmitPlaceholder}>
              <Ionicons name='analytics-outline' size={18} color={T.accent} />
              <View style={styles.pendingSubmitCopy}>
                <Text style={styles.pendingSubmitTitle}>{orderType}</Text>
                <Text style={styles.pendingSubmitText}>
                  {pendingPreviewSummary}
                </Text>
              </View>
            </View>

            <PendingOrderFields
              symbol={symbol}
              active={isScreenFocused}
              type={orderType.toLowerCase().replace(/\s+/g, '_')}
              price={pendingEntryPrice} priceLimit={pendingStopLimitPrice}
              sl={slEnabled ? slPrice : 0} tp={tpEnabled ? tpPrice : 0}
              onPrice={handlePendingEntryPriceChange} onPriceLimit={setPendingStopLimitPrice}
              onSl={handleSlValueChange}
              onTp={handleTpValueChange}
              bid={BID} ask={ASK} rules={pendingFieldsRules}
              timeInForce={pendingTimeInForce} expiry={pendingExpirySeconds}
              onExpiration={handleExpirationChange}
              disabled={pendingSide !== null || investorReadOnly} />

            {pendingOrderPlacementBackendLocked ? (
              <Text style={styles.pendingSubmitText}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
            ) : null}

            {!quoteIsUnavailable && androidPendingValidationError ? (
              <View style={[styles.marketDataGuard, { marginTop: 8 }]} accessibilityRole="alert">
                <Ionicons name="warning-outline" size={18} color={T.trading.sell.primary} />
                <Text style={styles.marketDataGuardText}>{t(androidPendingValidationError)}</Text>
              </View>
            ) : null}

            {/* Highlight Blue (Buy pending) or Red (Sell pending) only when live pending criteria match. */}
            <View
              style={[styles.execRow, { marginTop: 8 }]}
              onLayout={({ nativeEvent }) => orderTicketReceiptAnchor.update({ actionsTop: nativeEvent.layout.y })}
            >
              <FastPressable
                style={({ pressed }) => [
                  styles.execBtn,
                  androidPendingCriteriaMatched
                    ? (orderType.toLowerCase().startsWith('sell') ? styles.execSell : styles.execBuy)
                    : { backgroundColor: mutedPlaceBg },
                  !androidPendingCriteriaMatched && styles.execBtnDisabled,
                  pressed && androidPendingCriteriaMatched && { opacity: 0.88 },
                ]}
                onPress={pendingOrderPlacementBackendLocked || !androidPendingCriteriaMatched ? undefined : () => { void handlePlacePendingOrder(); }}
                latencyLabel="orderTicket.pending.submit"
                unstable_pressDelay={0}
                disabled={pendingOrderPlacementBackendLocked || tradeActionDisabled || pendingEntryPrice <= 0}
                accessibilityRole="button"
                accessibilityLabel={t(orderType)}
                accessibilityState={{ disabled: !androidPendingCriteriaMatched }}
                testID="order-ticket-pending-submit"
              >
                {pendingSide !== null ? (
                  <ActivityIndicator color={T.text} />
                ) : (
                  <Text style={styles.execCta}>{t(orderType).toUpperCase()}</Text>
                )}
              </FastPressable>
            </View>
          </>
        )}
      </ScrollView>
      </>
      )}

      {/* Keep the virtualized One-Click stack outside the page ScrollView. */}
      <View style={styles.tradeReceiptHost} pointerEvents="box-none">
        <OrderTicketAnchoredReceipts
          anchor={orderTicketReceiptAnchor}
          controller={orderTicketReceiptController}
          isDark={isDark}
          buyColor={BUY_C}
          sellColor={SELL_C}
        />
      </View>

      {/* Shared RTX5 execution receipt plus detailed rejected/unconfirmed feedback. */}
      <TradeFeedbackModal
        state={modalState}
        onClose={handleModalClose}
        isDark={isDark}
      />

      {/* Instant Execution requote confirmation modal. */}
      <RequotePromptModal
        state={requotePrompt}
        priceDecimals={priceDecimals}
        T={T}
        isDark={isDark}
        t={t}
        onAccept={handleAcceptRequote}
        onDecline={handleDeclineRequote}
      />

      {/* Isolated searchable symbol picker opened by the top-right "$" button. */}
      <OrderTicketSymbolPickerSheetHost
        ref={symbolPickerSheetRef}
        actions={symbolPickerActions}
      />
    </View>
  );
}

// Subscribe only this overlay to layout/scroll updates, keeping the graph and
// order form out of the popup placement render path.
const OrderTicketAnchoredReceipts = memo(function OrderTicketAnchoredReceipts({
  anchor, ...props
}: {
  anchor: OrderTicketReceiptAnchor;
} & ComponentProps<typeof ChartTradeReceiptStack>) {
  const placement = useSyncExternalStore(anchor.subscribe, anchor.getSnapshot, anchor.getSnapshot);
  if (!placement) return null;
  return <ChartTradeReceiptStack {...props} pendingLabel="sent" topOffset={placement.top} bottomOffset={placement.bottom} />;
});

/* Live executable Bid/Ask price strip for Android Market Execution (33ms cadence, parity with iOS LiveTicketPrices). */
const AndroidMarketBidAskStrip = memo(function AndroidMarketBidAskStrip({
  symbol,
  active,
  fallbackBid,
  fallbackAsk,
  priceDecimals,
  sellLabel,
  buyLabel,
  styles,
}: {
  symbol: string;
  active: boolean;
  fallbackBid: number;
  fallbackAsk: number;
  priceDecimals: number;
  sellLabel: string;
  buyLabel: string;
  styles: any;
}) {
  const liveQuote = useLiveQuoteSnapshot(symbol, active, 33);
  const liveBid = typeof liveQuote?.bid === 'number' && liveQuote.bid > 0 ? liveQuote.bid : fallbackBid;
  const liveAsk = typeof liveQuote?.ask === 'number' && liveQuote.ask > 0 ? liveQuote.ask : fallbackAsk;
  return (
    <View style={styles.marketBidAskStrip} testID="order-ticket-android-live-bid-ask">
      <View style={styles.marketBidAskSide}>
        <Text style={styles.marketBidAskCaption} numberOfLines={1}>{sellLabel}</Text>
        <Text
          style={[styles.marketBidAskPrice, styles.marketBidPriceColor]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.78}
        >
          {liveBid > 0 ? formatBackendPrice(liveBid, '--', priceDecimals) : '--'}
        </Text>
      </View>
      <View style={styles.marketBidAskDivider} />
      <View style={styles.marketBidAskSide}>
        <Text style={styles.marketBidAskCaption} numberOfLines={1}>{buyLabel}</Text>
        <Text
          style={[styles.marketBidAskPrice, styles.marketAskPriceColor]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.78}
        >
          {liveAsk > 0 ? formatBackendPrice(liveAsk, '--', priceDecimals) : '--'}
        </Text>
      </View>
    </View>
  );
});

/* Info row */
// Reusable key-value row used by the market data section.
const InfoRow = memo(function InfoRow({ label, value, styles, loading = false }: {
  label: string;
  value: string;
  styles: any;
  loading?: boolean;
}) {
  return (
    <View style={styles.flatRow}>
      <Text style={styles.rowLabel} maxFontSizeMultiplier={1.25}>{label}</Text>
      {loading ? <ActivityIndicator size="small" accessibilityLabel={`${label} loading`} /> : <Text style={styles.rowValueWhite} maxFontSizeMultiplier={1.25}>{value}</Text>}
    </View>
  );
});

/* Styles */
// Local styles live with the screen because this ticket has many compact,
// screen-specific controls that are not shared elsewhere.
let cachedDarkOrderTicketStyles: ReturnType<typeof createOrderTicketStyles> | null = null;
let cachedLightOrderTicketStyles: ReturnType<typeof createOrderTicketStyles> | null = null;

function makeStyles(T: ThemeColors, isDark: boolean) {
  if (isDark && typeof GDark !== 'undefined' && T === GDark) {
    cachedDarkOrderTicketStyles ??= createOrderTicketStyles(GDark, true);
    return cachedDarkOrderTicketStyles;
  }
  if (!isDark && typeof GLight !== 'undefined' && T === GLight) {
    cachedLightOrderTicketStyles ??= createOrderTicketStyles(GLight, false);
    return cachedLightOrderTicketStyles;
  }
  return createOrderTicketStyles(T, isDark);
}

function createOrderTicketStyles(T: ThemeColors, isDark: boolean) {
  const BG = T.bg;
  const SURFACE = T.glass2;
  const ELEVATED = T.glass1;
  const LINE = T.border;
  const WHITE = T.text;
  const SUB = T.textSub;
  const DIM = T.textMuted;
  const ACCENT = T.accent;

  const SELL_C = T.trading.sell.primary;
  const BUY_C = T.trading.buy.primary;

  return StyleSheet.create({
    // Top screen shell, header bar, and symbol picker "$" button.
    // `rootSheetBounds` keeps the root view a bounded Fabric layout container inside iOS
    // formSheet (preventing RNSModalScreen / RNSScreenContentWrapper 0-height collapse).
    root: { flex: 1, backgroundColor: BG },
    rootSheetBounds: { width: '100%', height: '100%', minHeight: 0, borderWidth: 0 },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 6, zIndex: 10 },
    backBtn: { width: 40, height: 40, alignItems: 'flex-start', justifyContent: 'center' },
    hCenter: { flex: 1, alignItems: 'center' },
    hSymbol: { color: WHITE, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.3 },
    symbolPickerBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(59,130,246,0.12)' : 'rgba(37,99,235,0.08)',
      borderWidth: 1,
      borderColor: T.border,
    },

    scroll: { flex: 1 },
    scrollContent: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10 },
    shellBody: { paddingHorizontal: 14, paddingTop: 2 },
    shellOrderTypeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingTop: 2,
      paddingBottom: 2,
      overflow: 'hidden',
    },

    sectionTitle: { color: T.textSub, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 1, textTransform: 'uppercase', marginTop: 2, marginBottom: 2 },

    flatRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingVertical: 6 },
    rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    rowRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    rowLabel: { color: SUB, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium },
    rowValueWhite: { maxWidth: '100%', flexShrink: 1, color: WHITE, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
    hairline: { height: 1, backgroundColor: LINE },

    // Horizontal order-type selector pills (Market Execution, Limit, Stop, Stop Limit).
    orderTypeTabsScroll: { marginTop: 0 },
    orderTypeTabs: { gap: 5, paddingTop: 2, paddingBottom: 2, paddingRight: 0 },
    orderTypeTab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: ELEVATED,
      borderWidth: 1,
      borderColor: T.border,
    },

    orderTypeTabActive: {
      backgroundColor: isDark ? 'rgba(34,211,238,0.1)' : T.glass3,
    },

    orderTypeTabLocked: {
      opacity: 0.58,
    },

    orderTypeTabText: {
      color: SUB,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    orderTypeTabTextActive: {
      color: WHITE,
    },

    // Lot volume stepper, quick preset pills (0.01 - 1.00 lots), and inline SL/TP steppers.
    volSection: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 5, gap: 8 },
    volStepper: { flexDirection: 'row', alignItems: 'center', minHeight: 36, borderRadius: 8, backgroundColor: ELEVATED, overflow: 'hidden', borderWidth: 1, borderColor: T.border },
    volBtn: { width: 36, minHeight: 36, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
    volCenter: { paddingHorizontal: 14, paddingVertical: 4, minHeight: 36, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderLeftWidth: 1, borderRightWidth: 1, borderColor: LINE },
    volNum: { color: WHITE, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] },
    volInput: { color: WHITE, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'], minWidth: 68, textAlign: 'center', paddingVertical: 0 },
    quickRow: { flexDirection: 'row', gap: 5, paddingBottom: 4 },
    quickRowWrap: { flexWrap: 'wrap' },
    quickPill: { flex: 1, paddingVertical: 5, paddingHorizontal: 4, borderRadius: 6, backgroundColor: ELEVATED, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: T.border },
    quickPillCompact: { flexGrow: 1, flexBasis: '30%', minWidth: 52, paddingHorizontal: 6 },
    quickPillActive: { backgroundColor: isDark ? 'rgba(59,130,246,0.12)' : T.glass3, borderColor: ACCENT },
    quickTxt: { color: SUB, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
    quickTxtActive: { color: ACCENT },
    fillPolicyBlock: { paddingVertical: 6, gap: 5 },
    fillPolicyHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    fillPolicyLabel: { color: SUB, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium },
    fillPolicySummary: { flex: 1, textAlign: 'right', color: WHITE, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    fillPolicyPillDisabled: { opacity: 0.35 },
    fillPolicyTxtDisabled: { color: T.textMuted },

    sltpRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 16, rowGap: 6, paddingVertical: 6 },
    sltpRowDisabled: { opacity: 0.4 },
    sltpGroup: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sltpGroupStacked: { flexGrow: 0, flexShrink: 0, flexBasis: '100%', width: '100%' },
    sltpBtn: { width: 38, height: 34, alignItems: 'center', justifyContent: 'center' },
    sltpAction: { color: ACCENT, fontSize: FONT_SIZE.hero, lineHeight: 26, fontWeight: FONT_WEIGHT.bold },
    sltpLabel: { flex: 1, color: DIM, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.medium, textAlign: 'center', fontVariant: ['tabular-nums'] },
    sltpValue: { color: WHITE, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
    sltpUnavailableText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      paddingBottom: 8,
      textAlign: 'center',
    },

    marketDataGuard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginHorizontal: 8,
      marginTop: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,59,48,0.45)' : 'rgba(220,38,38,0.35)',
      backgroundColor: isDark ? 'rgba(255,59,48,0.08)' : 'rgba(220,38,38,0.06)',
    },

    marketDataGuardText: { flex: 1, color: SUB, fontSize: FONT_SIZE.sm, lineHeight: 17 },

    // Primary SELL / BUY and Place Pending Order buttons, tick graph wrapper, and pending summary card.
    executionModeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 6,
      gap: 8,
    },
    marketBidAskStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 10,
      marginBottom: 4,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: ELEVATED,
      borderWidth: 1,
      borderColor: LINE,
    },
    marketBidAskSide: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    marketBidAskDivider: {
      width: 1,
      height: 28,
      backgroundColor: LINE,
      marginHorizontal: 8,
    },
    marketBidAskCaption: {
      color: SUB,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
      textTransform: 'uppercase',
    },
    marketBidAskPrice: {
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.bold,
      fontVariant: ['tabular-nums'],
    },
    marketBidPriceColor: {
      color: SELL_C,
    },
    marketAskPriceColor: {
      color: BUY_C,
    },
    requestQuoteSection: {
      paddingHorizontal: 0,
      paddingTop: 8,
      paddingBottom: 4,
      gap: 8,
    },
    requestQuoteCard: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: SURFACE,
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 4,
    },
    requestQuoteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    requestQuoteTitle: {
      color: WHITE,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
    },
    requestQuoteCountdown: {
      color: SUB,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    requestQuotePrices: {
      color: SUB,
      fontSize: FONT_SIZE.sm,
      fontVariant: ['tabular-nums'],
    },
    requestQuoteBtnRow: {
      flexDirection: 'row',
      direction: 'ltr',
      gap: 8,
    },
    execRow: { flexDirection: 'row', direction: 'ltr', paddingHorizontal: 0, paddingTop: 8, paddingBottom: 4, gap: 8 },
    execBtn: { flex: 1, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, shadowOffset: { width: 0, height: 4 }, shadowOpacity: Platform.OS === 'ios' ? 0 : 0.3, shadowRadius: Platform.OS === 'ios' ? 0 : 8, elevation: 6 },
    execButtonContent: { alignItems: 'center' },

    // Mirrors the chart trade buttons' stale-quote dim (opacity 0.5) so the
    // order screen reads as blocked whenever the executable quote is stale.
    execBtnDisabled: { opacity: 0.5 },
    execSell: { backgroundColor: SELL_C, shadowColor: SELL_C },
    execBuy: { backgroundColor: BUY_C, shadowColor: BUY_C },
    execCta: { color: '#FFFFFF', fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.5 },

    pendingSubmitPlaceholder: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      marginHorizontal: 0,
      marginTop: 4,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: SURFACE,
      borderWidth: 1,
      borderColor: T.border,
    },

    pendingSubmitCopy: {
      flex: 1,
    },

    pendingSubmitTitle: {
      color: WHITE,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
    },

    pendingSubmitText: {
      color: SUB,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      marginTop: 4,
    },

    /* Success / Error Modal */
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0, 0, 0, 0.55)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 28,
      zIndex: 999,
      elevation: 999,
    },

    modalCard: {
      width: '92%',
      maxWidth: 360,
      backgroundColor: SURFACE,
      borderRadius: 28,
      paddingTop: 32,
      paddingBottom: 24,
      paddingHorizontal: 24,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 20 },
      shadowOpacity: Platform.OS === 'ios' ? 0.14 : 0.25,
      shadowRadius: Platform.OS === 'ios' ? 16 : 40,
      elevation: 16,
    },

    modalIconWrap: {
      width: 80,
      height: 80,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 20,
    },

    modalIconGlow: {
      position: 'absolute',
      width: 80,
      height: 80,
      borderRadius: 40,
    },

    modalIconCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      justifyContent: 'center',
      alignItems: 'center',
    },

    modalTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
      marginBottom: 12,
    },

    // Execution feedback popup card layout (status icon, symbol/side pill, price, and detail columns).
    modalSymbolRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 6,
    },

    modalSymbolText: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
    },

    modalSidePill: {
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 6,
    },

    modalSidePillText: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.8,
    },

    modalPrice: {
      color: T.text,
      fontSize: FONT_SIZE.displayLg,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'] as any,
      letterSpacing: 0,
      marginTop: 4,
      marginBottom: 20,
    },

    modalDivider: {
      width: '100%',
      height: StyleSheet.hairlineWidth,
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
      marginBottom: 16,
    },

    // Three-column detail strip inside the execution feedback card (volume, ticket, timestamp).
    modalDetailsRow: {
      flexDirection: 'row',
      width: '100%',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 24,
    },

    modalDetailItem: {
      flex: 1,
      alignItems: 'center',
    },

    modalDetailLabel: {
      color: SUB,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 4,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },

    modalDetailValue: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'] as any,
    },

    modalDetailSep: {
      width: 1,
      height: 28,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    },

    // Feedback message body and bottom dismiss button inside the execution dialog.
    modalMessage: {
      color: SUB,
      fontSize: FONT_SIZE.base,
      textAlign: 'center',
      lineHeight: 21,
      marginBottom: 24,
      paddingHorizontal: 4,
    },

    modalBtn: {
      width: '100%',
      paddingVertical: 15,
      borderRadius: 14,
      alignItems: 'center',
    },

    modalBtnText: {
      color: '#fff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Overlay shared with the One-Click receipt stack; it never affects page layout.
    tradeFeedbackAnchor: { position: 'relative' },
    tradeReceiptHost: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 24,
      elevation: 24,
    },
  });
}
