/**
 * Main active trading overview screen (aka the 'Trade' tab).
 *
 * Displays:
 * 1. Global account summary (Balance = settled cash, Equity = balance plus live
 *    profit/loss, Margin = funds locked for open trades) updated in real time.
 * 2. Scrollable list of all Open Positions (active trades) and Pending Orders
 *    (scheduled orders waiting for a target price to trigger).
 * 3. Individual profit/loss (P/L) per trade, plus total Floating P/L across all open trades.
 *
 * It relies on `usePositionsState` for synchronous, optimistic UI updates (showing
 * changes immediately while the broker confirms in the background) to ensure
 * lightning-fast feedback when order states change locally without waiting for server-side replica sync.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { useMemo, useEffect, useCallback, useContext, useRef, useState } from 'react';
import { Alert, Animated, Text, View, FlatList, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/shallow';
import { Screen } from '../../../ui/components/Screen';
import { AppHeader } from '../../../ui/components/AppHeader';
import { useTranslation } from '../../../i18n/useTranslation';
import { TradePositionRow, closeActiveTradeSwipeRow } from '../../../ui/components/TradePositionRow';
import { FastPressable } from '../../../ui/components/FastPressable';
import { PositionItem } from '../../../domain/tradingModels';
import { useUserPreferences } from '../../../state/userPreferences';
import { useIsDarkTheme } from '../../../state/themeMode';
import { usePositionsState } from '../../../state/positionsState';
import { useTradingState } from '../../../state/tradingState';
import { useResolvedTradingLogin } from '../../../state/tradingLogin';
import { useAccountSummary } from '../../../query/account';
import { isRenderablePositionSymbol } from '../../../state/positionsMapper';
import { buildOpenPositionsCacheSignature, dedupePositionsById } from '../../../state/positionsState.helpers';
import { useTheme } from '../../../ui/theme/useTheme';
import { useUIState } from '../../../state/uiState';
import { classifyTradingError, getTradingErrorOriginLabel } from '../../../api/tradingErrors';
import { positionsApi } from '../../../api/positions';
import { invalidateSessionQueryRoots } from '../../../query/authenticatedQueryScope';
import { appQueryClient } from '../../../state/providers/AppProviders';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../../bar-replay/liveOrderGuard';
import {
  removePendingOrder,
  rollbackPendingOrderRemoval,
} from '../../../state/pendingOrdersState';
import { prefetchOrderTicketData } from '../../../utils/navigationPrefetch';
import { safeRouterNavigate, safeRouterPush } from '../../../utils/navigation';
import { preloadDeferredRouteModule } from '../../../ui/components/DeferredRouteMount';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../orderTicketScreenPreload';
import { runImmediateAction } from '../../../utils/actionLatency';
import { useDeferredActiveFlag } from '../../../hooks/useDeferredActiveFlag';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { useNextFrameValue } from '../../../hooks/useNextFrameValue';
import { showTradePositionAction } from '../tradePositionActionHostController';
import { openModifyPositionModal } from '../../modify-position/modifyPositionModalController';
import {
  pendingOrderToModifyTarget,
  positionItemToModifyTarget,
} from '../../modify-position/utils/modifyPositionRuntimeDeps';
import { formatPendingOrderTypeLabel } from '../../modify-position/utils/modifyPositionSubmission';
import { closeBulkPositionsImmediately, closePositionImmediately } from '../closePositionFlow';
import { filterPositionsForBulk, positionPairCandidates } from '../tradeFlow';
import { getLatestLiveSymbolQuote, getLatestLiveSymbolQuotes, LiveSymbolQuoteCommitIntervalProvider } from '../../../query/websocket';
import { isIosScrollPaused, useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { isAndroidKeyboardGlidePaused } from '../../../ui/components/androidKeyboardGlideState';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';
import { requestOrrnnDemoTradeAuth } from '../tradeAuthPrompt';
import { getActiveSltpUnavailableMessage, isExistingPositionModifyBackendLocked, SLTP_COMING_SOON_TITLE } from '../tradeBackendCapabilities';
import { IOS_STICKY_HERO_DEFAULT_HEIGHT, TradeSummaryDetailsHeader, TradeSummaryHeader } from './SummaryHeader';
import { makeTradeScreenStyles } from './styles';

// The unified mobile top bar: live floating profit/loss, icon-only Modify Position, and "+".
import { TradeIosTopBar, openTradeIosModifyPosition, openTradeIosNewOrder } from './TradeIosLayout';
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionOwnerStampCurrent,
} from '../../../state/activeBrokerSession';
import { getFeedHealthRenderSnapshot, requestFeedHealthRetry, subscribeFeedHealth } from '../../../market/feedHealthRuntime';
import { feedHealthStateMatchesIdentity } from '../../../market/feedHealthState';
import { buildFeedHealthBannerModel } from '../../../market/feedHealthPresentation';
import { quotesWsService } from '../../../api/ws/quotesSocket';
import { useConnectionTelemetryStore } from '../../../state/useConnectionTelemetryStore';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../../hooks/useInvestorReadOnlySession';
import { useResponsiveLayout } from '../../../ui/layout/useResponsiveLayout';
import { shouldScrollTradingSummary } from '../summaryViewport';
import { PendingOrderRow, PendingOrdersSection } from '../PendingOrdersSection';
import {
  cancelPendingOrder,
  modifyPendingOrder,
  type PendingOrderReadModel,
} from '../../../api/orders/pendingOrders';
import {
  PENDING_BULK_OPTIONS,
  PENDING_ORDER_TYPE_BULK_OPTIONS,
  selectPendingOrdersForBulk,
} from '../pendingBulkCancel';
import { cancelBulkPendingOrdersImmediately } from '../pendingBulkFlow';
import { usePendingOrdersQuery } from '../../../query/pendingOrders';
import { AccountPageGate } from '../../auth/AccountPageGate';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../../utils/devicePerformanceTier';

const EMPTY_POSITIONS: PositionItem[] = [];

// Render only the first screenful of trade rows first. This prevents 15-30 open
// positions from all mounting and subscribing to live quotes before the user scrolls.
const TRADE_INITIAL_POSITION_RENDER_COUNT = 5;
const TRADE_POSITION_RENDER_BATCH_SIZE = 5;
// While the retained Trade tab is hidden offscreen behind Chart/Quotes, cap the
// offscreen FlatList dataset to one full viewport of rows (12 rows ~= 732px+) so
// tapping Trade paints Frame 0 with zero blank gap while taking 100 trades on Chart
// never mounts 25-45 hidden Reanimated/RNGH TradePositionRow subtrees in native RAM.
const TRADE_OFFSCREEN_VISIBLE_ROW_CAP = 12;
const TRADE_POSITION_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 10 };
const TRADE_BULK_ACTION_ICON_LIGHT = '#4F535C';
const TRADE_BULK_ACTION_ICON_DARK = '#EEF1F5';
const TRADE_POSITION_CLOSE_ACTION_LIGHT = '#000000';
const TRADE_POSITION_CLOSE_ACTION_DARK = '#EEF1F5';
const TRADE_POSITION_CLOSE_ACTION_FONT_WEIGHT = '400';

// Live WS quote subscriptions start as soon as Trade is focused, MT5-style.
// The heavier backend ledger refresh still waits for first paint below.
// MT5 shows cached rows immediately, then keeps the live trade ledger current.
// Start the backend verification as soon as the first paint lands and keep a
// focused fallback poll for new/closed positions when websocket events lag.
const TRADE_SCREEN_FETCH_DELAY_MS = 0;
const TRADE_SCREEN_REFRESH_INTERVAL_MS = 3000;

// Unified mobile Trade screen layout (iOS & Android, see TradeIosLayout.tsx). The live floating
// profit/loss sits in the top bar next to a "+" button, and the account metrics and positions are
// plain flat rows on the screen background, without cards. Web keeps the card layout below.
const TRADE_IOS_PLAIN_LAYOUT = Platform.OS === 'ios' || Platform.OS === 'android';

// Checks whether two sets of position IDs contain the exact same tickets so we skip redundant state updates while scrolling.
function areStringSetsEqual(left: Set<string>, right: Set<string>) {
  if (left.size !== right.size) {
    return false;
  }

  for (const item of left) {
    if (!right.has(item)) {
      return false;
    }
  }

  return true;
}

type TradeListEntry =
  | { kind: 'position'; key: string; position: PositionItem }
  | { kind: 'pending'; key: string; order: PendingOrderReadModel };

type TradeFlatListHandle = FlatList<TradeListEntry>;

const EMPTY_TRADE_LIST_ENTRIES: TradeListEntry[] = [];

const tradeListKeyExtractor = (entry: TradeListEntry) => entry.key;

type TradeRowVisibilityStore = {
  isRowVisible: (id: string) => boolean;
  setVisibleIds: (nextIds: Set<string>) => void;
  subscribeRow: (id: string, listener: () => void) => () => void;
};

function createTradeRowVisibilityStore(): TradeRowVisibilityStore {
  let visibleIds = new Set<string>();
  const listenersById = new Map<string, Set<() => void>>();

  const notifyId = (id: string) => {
    const listeners = listenersById.get(id);
    if (!listeners) return;
    listeners.forEach((listener) => listener());
  };

  return {
    isRowVisible: (id: string) => visibleIds.has(id),
    setVisibleIds: (nextIds: Set<string>) => {
      if (areStringSetsEqual(visibleIds, nextIds)) {
        return;
      }

      const previous = visibleIds;
      visibleIds = nextIds;

      previous.forEach((id) => {
        if (!nextIds.has(id)) {
          notifyId(id);
        }
      });
      nextIds.forEach((id) => {
        if (!previous.has(id)) {
          notifyId(id);
        }
      });
    },
    subscribeRow: (id: string, listener: () => void) => {
      let listeners = listenersById.get(id);
      if (!listeners) {
        listeners = new Set();
        listenersById.set(id, listeners);
      }
      listeners.add(listener);

      return () => {
        const current = listenersById.get(id);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listenersById.delete(id);
        }
      };
    },
  };
}

// Per-row visibility wrapper so FlatList's `onViewableItemsChanged` only toggles
// the affected row without re-rendering `TradeScreenInner` mid-scroll.
const TradePositionListRow = React.memo(function TradePositionListRow({
  visibilityStore,
  item,
  index,
  positionRowsActive,
  onPress,
  onLongPress,
  onExpandChange,
  onBulkPress,
  onCloseSellPress,
  onSwipeActiveChange,
  closeSellDisabled,
  pnlCurrency,
}: {
  visibilityStore: TradeRowVisibilityStore;
  item: PositionItem;
  index: number;
  positionRowsActive: boolean;
  onPress: (item: PositionItem) => void;
  onLongPress: (item: PositionItem) => void;
  onExpandChange: (item: PositionItem, expanded: boolean) => void;
  onBulkPress: () => void;
  onCloseSellPress: () => void;
  onSwipeActiveChange: (swiping: boolean, rowId?: string) => void;
  closeSellDisabled: boolean;
  pnlCurrency: string;
}) {
  const rowId = String(item.id);
  const [isVisible, setIsVisible] = useState(() => visibilityStore.isRowVisible(rowId));

  useEffect(() => {
    setIsVisible(visibilityStore.isRowVisible(rowId));
    return visibilityStore.subscribeRow(rowId, () => {
      setIsVisible(visibilityStore.isRowVisible(rowId));
    });
  }, [rowId, visibilityStore]);

  // Keep the first visible batch live immediately; below-fold rows only start
  // quote subscriptions after FlatList reports that they are coming on screen.
  const rowActive = positionRowsActive && (index < TRADE_INITIAL_POSITION_RENDER_COUNT || isVisible);

  return (
    <TradePositionRow
      item={item}
      onPress={onPress}
      onLongPress={onLongPress}
      onExpandChange={onExpandChange}
      onBulkPress={onBulkPress}
      onCloseSellPress={onCloseSellPress}
      onSwipeActiveChange={onSwipeActiveChange}
      closeSellDisabled={closeSellDisabled}
      pnlCurrency={pnlCurrency}
      active={rowActive}
      plain={TRADE_IOS_PLAIN_LAYOUT}
    />
  );
});

/**
 * Main screen for the Trade tab, displaying the user's active open positions, pending orders, and real-time equity/margin summary.
 */
const TradeScreenInner = React.memo(function TradeScreenInner({
  isScreenFocused,
  isLiveScreenFocused,
}: {
  isScreenFocused: boolean;
  isLiveScreenFocused: boolean;
}) {
  const positionVisibilityStore = useMemo(() => createTradeRowVisibilityStore(), []);
  const [activeSection, setActiveSection] = useState<'positions' | 'pending'>('positions');
  const T = useTheme();
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const conserveMemory = React.useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const lowMemoryListThrottling = conserveMemory;
  const scrollSummary = shouldScrollTradingSummary(useResponsiveLayout());
  // Strictly iOS-only sticky Floating Profit/Loss hero:
  // - Pulling down past top (`scrollY < 0`): translates down 1:1 on the native UI thread so
  //   Floating Profit/Loss + its right-side value stay glued together with Balance/Equity/Margin.
  // - Scrolling up (`scrollY >= 0`): clamps at `translateY = 0` so Floating Profit/Loss stays
  //   fixed at the top while account details and position rows scroll smoothly underneath.
  // Android keeps its existing pinned hero + plain FlatList completely untouched.
  const isIosStickyHero = Platform.OS === 'ios' && !scrollSummary;

  // The pinned card is only used by the older iPhone look. In the plain look the floating
  // profit/loss is in the top bar, so the list is a normal one with no card pinned over it.
  const iosStickyHeroEnabled = isIosStickyHero && !TRADE_IOS_PLAIN_LAYOUT;
  const iosScrollY = useRef(new Animated.Value(0)).current;
  const iosHeroTranslateY = useMemo(
    () =>
      iosScrollY.interpolate({
        inputRange: [-1000, 0, 1],
        outputRange: [1000, 0, 0],
        extrapolateLeft: 'extend',
        extrapolateRight: 'clamp',
      }),
    [iosScrollY],
  );
  const iosHeroScrollEvent = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: iosScrollY } } }],
        { useNativeDriver: true },
      ),
    [iosScrollY],
  );
  const [iosStickyHeroHeight, setIosStickyHeroHeight] = useState(IOS_STICKY_HERO_DEFAULT_HEIGHT);
  const handleIosHeroLayout = useCallback((height: number) => {
    setIosStickyHeroHeight((current) => (Math.abs(current - height) < 0.25 ? current : height));
  }, []);
  useEffect(() => {
    if (!isIosStickyHero) {
      iosScrollY.setValue(0);
    }
  }, [iosScrollY, isIosStickyHero]);
  const s = useMemo(() => makeTradeScreenStyles(T, isDark), [T, isDark]);
  const bottomTabBarHeight = useContext(BottomTabBarHeightContext);
  const safeInsets = useSafeAreaInsets();
  const listBottomPadding = useMemo(() => {
    const measuredTabBarHeight =
      typeof bottomTabBarHeight === 'number' && Number.isFinite(bottomTabBarHeight) && bottomTabBarHeight > 0
        ? bottomTabBarHeight
        : 0;
    if (Platform.OS === 'ios') {
      return Math.ceil(measuredTabBarHeight > 0 ? measuredTabBarHeight + 20 : safeInsets.bottom + 82);
    }
    return Math.max(32, Math.round(measuredTabBarHeight > 0 ? measuredTabBarHeight * 0.75 : safeInsets.bottom + 48));
  }, [bottomTabBarHeight, safeInsets.bottom]);
  const listContentContainerStyle = useMemo(
    () => [s.listContent, { paddingBottom: listBottomPadding }],
    [listBottomPadding, s.listContent],
  );
  const bulkActionIconColor = isDark ? TRADE_BULK_ACTION_ICON_DARK : TRADE_BULK_ACTION_ICON_LIGHT;
  const positionCloseActionColor = isDark ? TRADE_POSITION_CLOSE_ACTION_DARK : TRADE_POSITION_CLOSE_ACTION_LIGHT;

  const setChartSymbol = useUserPreferences((s) => s.setChartSymbol);
  const activeBrokerLabel = useUserPreferences((state) => state.accountDetails?.server || state.brokerId);
  const showTradeActionSheet = useUIState((st) => st.showTradeActionSheet);

  // Investor (read-only) logins get no close/modify/trade/bulk actions.
  const investorReadOnly = useInvestorReadOnlySession();

  // Subscribe to live quote-feed health only while the Trade tab is active so background tabs stay quiet.
  const retainedFeedHealthRef = useRef(getFeedHealthRenderSnapshot());
  const subscribeFocusedFeedHealth = useCallback((listener: () => void) => (isLiveScreenFocused ? subscribeFeedHealth(listener) : () => undefined), [isLiveScreenFocused]);
  const getFocusedFeedHealthSnapshot = useCallback(() => (isLiveScreenFocused ? getFeedHealthRenderSnapshot() : retainedFeedHealthRef.current), [isLiveScreenFocused]);
  const feedHealth = React.useSyncExternalStore(subscribeFocusedFeedHealth, getFocusedFeedHealthSnapshot, getFocusedFeedHealthSnapshot);
  if (isLiveScreenFocused) {
    retainedFeedHealthRef.current = feedHealth;
  }

  // Build the stale/disconnected market-data warning banner only if the feed status belongs to the active broker login.
  const activeCapture = captureActiveBrokerSession();
  const activeFeedIdentity = activeCapture ? getActiveBrokerSessionIdentity(activeCapture.session) : null;
  const feedHealthModel = useMemo(() => {
    if (!activeFeedIdentity || !feedHealthStateMatchesIdentity(feedHealth, activeFeedIdentity)) {
      return null;
    }

    return buildFeedHealthBannerModel(feedHealth, activeBrokerLabel || activeFeedIdentity.brokerId);
  }, [activeBrokerLabel, activeFeedIdentity, feedHealth]);

  // Triggered when the user taps "Retry" on the quote-feed warning banner; reconnects the live price stream for the current session.
  const retryActiveFeed = useCallback(() => {
    if (!activeFeedIdentity || !isActiveBrokerSessionCurrent(activeFeedIdentity) || !requestFeedHealthRetry(activeFeedIdentity)) {
      return;
    }

    quotesWsService.connect();
  }, [activeFeedIdentity]);

  // Fast tabs reveal this retained native layer before React Navigation commits
  // focus. Keep opens, closes, cache hydration, and account changes rendered
  // offscreen so that reveal is complete, while ignoring price/P&L-only arrays.
  const tradeLedgerRenderState = usePositionsState(
    useShallow((state) => ({
      positionsSignature: buildOpenPositionsCacheSignature(state.positions),
      lastFetchLogin: state.lastFetchLogin,
      hydratedLogin: state.hydratedLogin,
      lastError: state.lastError,
    })),
  );

  const { positionsSignature, lastFetchLogin, hydratedLogin, lastError } = tradeLedgerRenderState;

  // Read the latest open positions array whenever the ticket list changes, a new account loads, or the tab gains focus.
  const positions = useMemo(
    () => usePositionsState.getState().positions,
    [hydratedLogin, isScreenFocused, lastFetchLogin, positionsSignature],
  );

  // Actions are stable Zustand members; keeping them in separate selectors
  // prevents the hidden Trade tree from following unrelated store mutations.
  const refreshPositions = usePositionsState((state) => state.refreshPositions);
  const hydrateCachedPositions = usePositionsState((state) => state.hydrateCachedPositions);
  const primePositionSnapshot = usePositionsState((state) => state.primePositionSnapshot);

  // Use the reactive login hook here. If the Trade tab is already mounted while
  // login state hydrates, this rerenders immediately and starts cache/fetch work.
  const resolvedLogin = useResolvedTradingLogin();
  const accountLoginString = resolvedLogin !== undefined ? String(resolvedLogin) : undefined;

  // Fetches the authoritative list of open positions from the broker backend for the active login.
  const fetchPositions = useCallback(async () => {
    if (!resolvedLogin) {
      return;
    }

    await refreshPositions(String(resolvedLogin));
  }, [refreshPositions, resolvedLogin]);

  // Cache hydration is cheap and lets the Trade tab show the last known real
  // positions immediately, while the focused screen fetch below verifies them.
  useEffect(() => {
    if (resolvedLogin) {
      void hydrateCachedPositions(String(resolvedLogin));
    }
  }, [hydrateCachedPositions, resolvedLogin]);

  // Wait one display frame after mounting before enabling background network refreshes so tab navigation paints smoothly first.
  const [firstPaintReady, setFirstPaintReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let frameId: number | null = null;
    const markReady = () => {
      if (!cancelled) {
        setFirstPaintReady(true);
      }
    };

    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(markReady);
    } else {
      const timerId = setTimeout(markReady, 16);

      return () => {
        cancelled = true;
        clearTimeout(timerId);
      };
    }

    return () => {
      cancelled = true;
      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, []);

  // Live quotes should not wait behind the REST ledger work. The rows need the
  // websocket bid/ask stream as soon as the Trade tab is focused.
  // Keep the heavy Trade tree independent from drawer visibility. Subscribing
  // this screen to sidebarOpen made every menu tap re-render all position rows
  // before navigation could paint. Native-driver drawer motion does not need to
  // pause the already-focused quote stream or its deferred ledger refresh.
  const tradeLiveActive = isLiveScreenFocused;
  const tradeFetchActive = useDeferredActiveFlag(isScreenFocused && firstPaintReady, TRADE_SCREEN_FETCH_DELAY_MS);
  const appForeground = useAppForeground();
  const appForegroundRef = useRef(appForeground);
  appForegroundRef.current = appForeground;
  const prevAppForegroundRef = useRef(appForeground);

  // Fetch only after the route has painted once so sidebar navigation is visual
  // first, then keep a short MT5-style fallback poll while Trade remains open and foregrounded.
  useEffect(() => {
    const wasForeground = prevAppForegroundRef.current;
    prevAppForegroundRef.current = appForeground;

    if (!tradeFetchActive || !resolvedLogin) {
      return undefined;
    }
    if (!appForeground) {
      return undefined;
    }

    let cancelled = false;
    let lastLedgerRestSyncAt = 0;
    const refreshVisibleTradeLedger = () => {
      if (cancelled || !appForegroundRef.current || isIosScrollPaused() || isAndroidKeyboardGlidePaused()) {
        return;
      }
      // When the live trade WebSocket / Binary TCP stream is connected, back off
      // redundant REST position polling from 3s to 30s to save bandwidth & CPU on
      // 2G/3G networks and low-RAM phones while keeping 3s recovery when disconnected.
      const wsHealthy = useConnectionTelemetryStore.getState().connectionState === 'connected';
      const now = Date.now();
      if (lastLedgerRestSyncAt > 0 && wsHealthy && now - lastLedgerRestSyncAt < 30_000) {
        return;
      }
      lastLedgerRestSyncAt = now;
      void fetchPositions();
    };

    const lastForegroundBootstrapAt =
      (globalThis as { __rtx5LastForegroundBootstrapAt?: unknown }).__rtx5LastForegroundBootstrapAt;
    const recentlyBootstrapped =
      typeof lastForegroundBootstrapAt === 'number' &&
      Date.now() - lastForegroundBootstrapAt < 2_500;
    const shouldStaggerForegroundResume =
      (!wasForeground && appForeground) || recentlyBootstrapped;

    let resumeStaggerTimerId: ReturnType<typeof setTimeout> | null = null;
    if (shouldStaggerForegroundResume) {
      // Stagger foreground-resume refresh by 350ms so Frame 0 paints cleanly and we do not
      // fire a duplicate `/positions/{login}` GET at t=0ms alongside `bootstrapApp()`.
      resumeStaggerTimerId = setTimeout(() => {
        resumeStaggerTimerId = null;
        refreshVisibleTradeLedger();
      }, 350);
    } else {
      refreshVisibleTradeLedger();
    }
    const refreshIntervalId = setInterval(
      refreshVisibleTradeLedger,
      conserveMemory ? TRADE_SCREEN_REFRESH_INTERVAL_MS * 2 : TRADE_SCREEN_REFRESH_INTERVAL_MS,
    );

    return () => {
      cancelled = true;
      if (resumeStaggerTimerId !== null) {
        clearTimeout(resumeStaggerTimerId);
        resumeStaggerTimerId = null;
      }
      clearInterval(refreshIntervalId);
    };
  }, [appForeground, tradeFetchActive, resolvedLogin, fetchPositions, conserveMemory]);

  // Load pending orders (Buy/Sell Limit & Stop orders waiting to fill) and account summary (leverage, balance, currency).
  const positionRowsActive = tradeLiveActive && appForeground && activeSection === 'positions';
  const { data: rawPendingOrders = [], isError: pendingOrdersError } = usePendingOrdersQuery(tradeFetchActive && appForeground && resolvedLogin !== undefined);
  const pendingOrders = resolvedLogin !== undefined ? rawPendingOrders : [];
  const activeSessionNamespace = activeCapture?.session.cacheNamespace ?? '';
  const { data: accountSummary } = useAccountSummary(accountLoginString, {
    enabled: tradeFetchActive && !!accountLoginString && appForeground,
  });

  const pnlCurrency = useTradingState((state: any) => state.account?.currency) || accountSummary?.currency || 'USD';

  // Filter out invalid/unrenderable symbols and deduplicate by ticket ID before rendering the positions list.
  const renderablePositions = useMemo(
    () => (resolvedLogin !== undefined ? dedupePositionsById(positions.filter((position) => isRenderablePositionSymbol(position.symbol))) : EMPTY_POSITIONS),
    [positions, resolvedLogin],
  );

  // Sum up total open trade size in lots across all visible positions for the section summary.
  const totalVolume = useMemo(
    () => renderablePositions.reduce((sum, p) => sum + (p.volume || 0), 0),
    [renderablePositions],
  );

  // Whether at least one open Sell position exists (used to disable row-level Close Sell quick action when all open trades are Buy).
  const hasSellPositions = useMemo(
    () => renderablePositions.some((position) => position.side === 'sell'),
    [renderablePositions],
  );

  // Fingerprint strings passed to the scrollable list so memoized rows know when theme or section changes.
  // Row-level viewport visibility is tracked in `positionVisibilityStore` so scrolling never invalidates `flatListExtraData`.
  const positionsListSignature = useMemo(() => renderablePositions.map((position) => position.id).join('|'), [renderablePositions]);
  const rowActivationKey = useMemo(
    () => `${positionRowsActive ? '1' : '0'}:${isDark ? 'dark' : 'light'}:${activeSection}`,
    [activeSection, isDark, positionRowsActive],
  );

  // Bundled metadata telling the virtualized list when it must refresh rendered rows or header values.
  const flatListExtraData = useMemo(
    () => ({
      activeSection,
      hasSellPositions,
      isDark,
      pendingOrdersCount: pendingOrders.length,
      rowActivationKey,
      positionsListSignature,
      positionCount: renderablePositions.length,
    }),
    [activeSection, hasSellPositions, isDark, pendingOrders.length, rowActivationKey, positionsListSignature, renderablePositions.length],
  );

  // Cache list row wrapper objects by stable key & item reference identity so unchanged rows
  // keep identical wrapper references across structural updates and `TradePositionListRow` memo bails.
  const listEntryCacheRef = useRef<Map<string, TradeListEntry>>(new Map());

  // Virtualized FlatList dataset: renders either open positions or working pending orders
  // (falling back to PendingOrdersSection in ListEmptyComponent for empty/loading/error states).
  const listEntries = useMemo<TradeListEntry[]>(() => {
    const cache = listEntryCacheRef.current;
    if (activeSection === 'positions') {
      if (renderablePositions.length === 0) {
        cache.clear();
        return EMPTY_TRADE_LIST_ENTRIES;
      }
      const entryCount = isScreenFocused
        ? renderablePositions.length
        : Math.min(renderablePositions.length, TRADE_OFFSCREEN_VISIBLE_ROW_CAP);
      const nextCache = new Map<string, TradeListEntry>();
      const entries = new Array<TradeListEntry>(entryCount);
      for (let i = 0; i < entryCount; i += 1) {
        const position = renderablePositions[i];
        const key = `pos:${position.id}`;
        const prev = cache.get(key);
        const entry: TradeListEntry =
          prev && prev.kind === 'position' && prev.position === position
            ? prev
            : { kind: 'position', key, position };
        nextCache.set(key, entry);
        entries[i] = entry;
      }
      listEntryCacheRef.current = nextCache;
      return entries;
    }

    if (pendingOrdersError || pendingOrders.length === 0) {
      cache.clear();
      return EMPTY_TRADE_LIST_ENTRIES;
    }

    const pendingCount = isScreenFocused
      ? pendingOrders.length
      : Math.min(pendingOrders.length, TRADE_OFFSCREEN_VISIBLE_ROW_CAP);
    const nextCache = new Map<string, TradeListEntry>();
    const entries = new Array<TradeListEntry>(pendingCount);
    for (let i = 0; i < pendingCount; i += 1) {
      const order = pendingOrders[i];
      const key = `pending:${activeSessionNamespace}:${order.ticket}`;
      const prev = cache.get(key);
      const entry: TradeListEntry =
        prev && prev.kind === 'pending' && prev.order === order
          ? prev
          : { kind: 'pending', key, order };
      nextCache.set(key, entry);
      entries[i] = entry;
    }
    listEntryCacheRef.current = nextCache;
    return entries;
  }, [activeSection, activeSessionNamespace, isScreenFocused, pendingOrders, pendingOrdersError, renderablePositions]);

  /**
   * Callback to update which position rows are currently visible on screen, typically used for performance optimization in long lists.
   */
  const handleViewablePositionRowsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ item?: TradeListEntry | null }> }) => {
    // FlatList calls this as rows enter/leave the viewport. We update only the
    // external visibility store so scrolling never triggers a TradeScreenInner re-render.
    const nextIds = new Set<string>();
    viewableItems.forEach(({ item }) => {
      if (item?.kind === 'position' && item.position?.id !== undefined && item.position.id !== null) {
        nextIds.add(String(item.position.id));
      }
    });

    positionVisibilityStore.setVisibleIds(nextIds);
  }).current;

  useEffect(() => {
    if (renderablePositions.length === 0) {
      positionVisibilityStore.setVisibleIds(new Set());
    }
  }, [positionVisibilityStore, renderablePositions.length]);

  const flatListRef = useRef<TradeFlatListHandle>(null);
  const activeSwipeRowIdRef = useRef<string | null>(null);
  const rowSwipeUnlockWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rowSwipeActive, setRowSwipeActive] = useState(false);

  const clearRowSwipeUnlockWatchdog = useCallback(() => {
    if (rowSwipeUnlockWatchdogRef.current !== null) {
      clearTimeout(rowSwipeUnlockWatchdogRef.current);
      rowSwipeUnlockWatchdogRef.current = null;
    }
  }, []);

  const unlockRowSwipeScrollNow = useCallback(() => {
    clearRowSwipeUnlockWatchdog();
    activeSwipeRowIdRef.current = null;
    flatListRef.current?.setNativeProps?.({ scrollEnabled: true });
    setRowSwipeActive((current) => (current ? false : current));
  }, [clearRowSwipeUnlockWatchdog]);

  // Lock vertical FlatList scrolling immediately when a row horizontal swipe begins so this row
  // and rows below it cannot shift vertically or cancel/shrink the swipe drawer on Android or iOS.
  const handleRowSwipeActiveChange = useCallback((swiping: boolean, rowId?: string) => {
    if (swiping) {
      activeSwipeRowIdRef.current = rowId ?? '__active__';
      flatListRef.current?.setNativeProps?.({ scrollEnabled: false });
      setRowSwipeActive((current) => (current ? current : true));
      // Failsafe watchdog: if iOS drops a touch-end/terminate callback mid-swipe,
      // automatically release `scrollEnabled: false` so TradeScreen can never lock permanently.
      clearRowSwipeUnlockWatchdog();
      rowSwipeUnlockWatchdogRef.current = setTimeout(() => {
        rowSwipeUnlockWatchdogRef.current = null;
        unlockRowSwipeScrollNow();
      }, 2500);
      return;
    }

    if (rowId && activeSwipeRowIdRef.current && activeSwipeRowIdRef.current !== rowId) {
      return;
    }

    unlockRowSwipeScrollNow();
  }, [clearRowSwipeUnlockWatchdog, unlockRowSwipeScrollNow]);

  // Ensure vertical list scrolling is never left locked when switching sections, tabs, or backgrounding.
  useEffect(() => {
    if (!isScreenFocused || !appForeground || activeSection !== 'positions') {
      unlockRowSwipeScrollNow();
      closeActiveTradeSwipeRow();
    }
  }, [activeSection, appForeground, isScreenFocused, unlockRowSwipeScrollNow]);

  // Also release any native `scrollEnabled: false` lock immediately on iOS `'inactive'`/`'background'`
  // transitions (Notification Center, Control Center, Face ID, system sheet) and re-assert scrollability
  // on resume so Fabric `nativeProps_DEPRECATED` can never leave the list frozen.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      unlockRowSwipeScrollNow();
      closeActiveTradeSwipeRow();
      return;
    }
    if (activeSwipeRowIdRef.current === null) {
      flatListRef.current?.setNativeProps?.({ scrollEnabled: true });
    }
  }), [unlockRowSwipeScrollNow]);

  useEffect(() => clearRowSwipeUnlockWatchdog, [clearRowSwipeUnlockWatchdog]);

  // Pause live quote / store commits on iOS across drags and momentum deceleration while keeping
  // any user-opened trade swipe drawers open across vertical scrolling.
  const tradeIosScrollPauseHandlers = useIosScrollPauseHandlers();

  // Directly executes bulk-close for the chosen filter (all, profitable, losing, buy, or sell) in place without redirecting to a separate confirmation screen.
  const navigateToBulkMode = useCallback((mode: 'all' | 'profitable' | 'losing' | 'buy' | 'sell') => {
    useUIState.getState().hideTradeActionSheet();
    closeBulkPositionsImmediately(mode, {
      resolvedLogin: accountLoginString,
      translate: t,
    });
  }, [accountLoginString, t]);

  // Builds the bottom action sheet menu listing every bulk-close filter option for open positions,
  // conditionally disabling "Close Profitable Positions", "Close Losing Positions",
  // "Close Buy Positions", and "Close Sell Positions" whenever no matching open positions exist.
  const buildBulkActionSheetConfig = useCallback((
    hasProfitablePositions: boolean,
    hasLosingPositions: boolean,
    hasBuyPositions: boolean,
    hasSellPositionsOption: boolean,
  ): Parameters<typeof showTradeActionSheet>[0] => {
    const disabledIconColor = isDark ? T.textMuted : '#CDD1D8';
    const actions: Parameters<typeof showTradeActionSheet>[0]['actions'] = [
      {
        icon: <Ionicons name="close-circle-outline" size={20} color={bulkActionIconColor} />,
        label: t('Close All Positions'),
        onPress: () => navigateToBulkMode('all'),
      },
      {
        icon: <Ionicons name="trending-up-outline" size={20} color={hasProfitablePositions ? bulkActionIconColor : disabledIconColor} />,
        label: t('Close Profitable Positions'),
        disabled: !hasProfitablePositions,
        onPress: () => navigateToBulkMode('profitable'),
      },
      {
        icon: <Ionicons name="trending-down-outline" size={20} color={hasLosingPositions ? bulkActionIconColor : disabledIconColor} />,
        label: t('Close Losing Positions'),
        disabled: !hasLosingPositions,
        onPress: () => navigateToBulkMode('losing'),
      },
      {
        icon: <Ionicons name="arrow-up-circle-outline" size={20} color={hasBuyPositions ? bulkActionIconColor : disabledIconColor} />,
        label: t('Close Buy Positions'),
        disabled: !hasBuyPositions,
        onPress: () => navigateToBulkMode('buy'),
      },
      {
        icon: <Ionicons name="arrow-down-circle-outline" size={20} color={hasSellPositionsOption ? bulkActionIconColor : disabledIconColor} />,
        label: t('Close Sell Positions'),
        disabled: !hasSellPositionsOption,
        onPress: () => navigateToBulkMode('sell'),
      },
    ];

    return {
      presentation: 'mt5Plain',
      showActionIcons: true,
      detent: 'auto',
      instantOpen: true,
      entryMotion: 'mt5Slide',
      mt5SlideMotionProfile: 'fast',
      runActionAfterClose: false,
      actions,
    };
  }, [T.textMuted, bulkActionIconColor, isDark, navigateToBulkMode, t]);

  // Pre-builds the default bulk action sheet config for stable ref access.
  const bulkActionSheetConfig = useMemo<Parameters<typeof showTradeActionSheet>[0]>(
    () => buildBulkActionSheetConfig(true, true, true, true),
    [buildBulkActionSheetConfig],
  );

  // Stores latest theme colors and sheet config in a ref so row callbacks stay stable without rebuilding every row on theme change.
  const themeSheetRefs = useRef({
    textMuted: T.textMuted,
    positionCloseActionColor,
    bulkActionSheetConfig,
    buildBulkActionSheetConfig,
  });

  themeSheetRefs.current.textMuted = T.textMuted;
  themeSheetRefs.current.positionCloseActionColor = positionCloseActionColor;
  themeSheetRefs.current.bulkActionSheetConfig = bulkActionSheetConfig;
  themeSheetRefs.current.buildBulkActionSheetConfig = buildBulkActionSheetConfig;

  // Opens the bulk-close menu for open positions (prompts for user password on investor logins),
  // evaluating live profit/loss and buy/sell sides per position so non-applicable actions disable accurately.
  const showBulkSheet = useCallback(() => {
    if (blockInvestorTradeAction(t)) return;
    const livePositions = usePositionsState
      .getState()
      .positions.filter((position) => isRenderablePositionSymbol(position.symbol));
    if (livePositions.length === 0) return;

    const allSymbols = Array.from(new Set(livePositions.map((position) => position.symbol)));
    const liveQuotes = getLatestLiveSymbolQuotes(allSymbols);
    const hasProfitablePositions = filterPositionsForBulk(livePositions, 'profitable', liveQuotes).length > 0;
    const hasLosingPositions = filterPositionsForBulk(livePositions, 'losing', liveQuotes).length > 0;
    const hasBuyPositions = filterPositionsForBulk(livePositions, 'buy', liveQuotes).length > 0;
    const hasSellPositionsOption = filterPositionsForBulk(livePositions, 'sell', liveQuotes).length > 0;
    const config = themeSheetRefs.current.buildBulkActionSheetConfig(
      hasProfitablePositions,
      hasLosingPositions,
      hasBuyPositions,
      hasSellPositionsOption,
    );

    runImmediateAction('trade.bulkSheet.open', () => showTradeActionSheet(config));
  }, [showTradeActionSheet, t]);

  // Opens the bulk-cancel menu for pending orders, executing the selected deletion immediately
  // without opening a confirmation screen (matching open-position bulk operations).
  const showPendingBulkSheet = useCallback(() => {
    if (blockInvestorTradeAction(t)) return;
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!tradeFetchActive || !owner || pendingOrders.length === 0) return;
    const disabledIconColor = isDark ? T.textMuted : '#CDD1D8';
    const bulkOptions = [
      ...PENDING_BULK_OPTIONS,
      ...PENDING_ORDER_TYPE_BULK_OPTIONS.filter(
        (option) => selectPendingOrdersForBulk(pendingOrders, option.mode, owner.accountLogin).length > 0,
      ),
    ];
    const config: Parameters<typeof showTradeActionSheet>[0] = {
      presentation: 'mt5Plain',
      showActionIcons: true,
      detent: 'auto',
      instantOpen: true,
      entryMotion: 'mt5Slide',
      mt5SlideMotionProfile: 'fast',
      runActionAfterClose: false,
      actions: bulkOptions.map((option) => {
        const optionDisabled = selectPendingOrdersForBulk(pendingOrders, option.mode, owner.accountLogin).length === 0;
        return {
          label: t(option.label),
          icon: <Ionicons name={option.icon} size={20} color={optionDisabled ? disabledIconColor : bulkActionIconColor} />,
          disabled: optionDisabled,
          onPress: () => {
            if (blockInvestorTradeAction(t)) return;
            if (
              !tradeFetchActive ||
              !isActiveBrokerSessionOwnerStampCurrent(owner) ||
              selectPendingOrdersForBulk(pendingOrders, option.mode, owner.accountLogin).length === 0
            ) {
              return;
            }

            useUIState.getState().hideTradeActionSheet();
            void cancelBulkPendingOrdersImmediately(option.mode, {
              orders: pendingOrders,
              owner,
              translate: t,
            });
          },
        };
      }),
    };

    runImmediateAction('trade.pendingBulk.open', () => showTradeActionSheet(config));
  }, [T.textMuted, bulkActionIconColor, isDark, pendingOrders, showTradeActionSheet, t, tradeFetchActive]);

  // Routes the "Bulk" header button to either pending-order bulk cancellation or open-position bulk close depending on the active tab.
  const handleBulkPress = useCallback(() => {
    if (activeSection === 'pending') {
      showPendingBulkSheet();
      return;
    }

    showBulkSheet();
  }, [activeSection, showBulkSheet, showPendingBulkSheet]);

  const isBulkDisabled =
    !investorReadOnly &&
    (activeSection === 'pending' ? pendingOrders.length === 0 : renderablePositions.length === 0);

  // Quick-action shortcut passed to rows for jumping straight to closing all Sell positions.
  const showCloseSellPositions = useCallback(() => {
    if (blockInvestorTradeAction(t)) return;
    const livePositions = usePositionsState
      .getState()
      .positions.filter((position) => isRenderablePositionSymbol(position.symbol));
    if (filterPositionsForBulk(livePositions, 'sell').length === 0) return;
    navigateToBulkMode('sell');
  }, [navigateToBulkMode, t]);

  // Pre-warm the trade action sheet while this tab is visible so tapping a position or Bulk opens with zero delay.
  const preloadTradeActionSheet = useUIState((s) => s.preloadScopedActionSheet);
  useEffect(() => {
    if (!isScreenFocused) {
      return;
    }

    preloadTradeActionSheet('trade', bulkActionSheetConfig);
  }, [bulkActionSheetConfig, isScreenFocused, preloadTradeActionSheet]);

  // Immediately cancels one working pending order (Buy/Sell Limit, Buy/Sell Stop,
  // Buy/Sell Stop Limit) with optimistic 0ms local removal and rollback on failure.
  const cancelSinglePendingOrderImmediately = useCallback(
    async (order: PendingOrderReadModel) => {
      if (isLiveTradingBlockedByReplay()) {
        Alert.alert(t('Bar Replay Active'), t(REPLAY_TRADING_DISABLED_TOOLTIP));
        return;
      }
      if (blockInvestorTradeAction(t)) return;
      const owner = captureActiveBrokerSessionOwnerStamp();
      if (!owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) return;
      if (!Number.isSafeInteger(order.ticket) || order.ticket <= 0) return;

      removePendingOrder(owner, order.ticket);
      try {
        await cancelPendingOrder(order.ticket);
        if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
          void invalidateSessionQueryRoots(
            appQueryClient,
            owner.cacheNamespace,
            ['pendingOrders', 'ordersByLogin', 'accountOrders'],
          );
        }
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error
            ? Number((error as { status?: unknown }).status)
            : Number.NaN;
        const code =
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code?: unknown }).code ?? '').toUpperCase()
            : '';
        const alreadyGone =
          status === 404 ||
          code === 'ORDER_NOT_FOUND' ||
          code === 'ORDER_ALREADY_FILLED' ||
          code === 'ORDER_ALREADY_CANCELLED' ||
          code === 'ORDER_ALREADY_CANCELED';

        if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
          if (alreadyGone) {
            void invalidateSessionQueryRoots(
              appQueryClient,
              owner.cacheNamespace,
              ['pendingOrders', 'ordersByLogin', 'accountOrders'],
            );
            return;
          }
          rollbackPendingOrderRemoval(owner, [order]);
          const feedback = classifyTradingError(error, { action: 'cancel-pending-order' });
          Alert.alert(t(feedback.title), t(feedback.message));
        }
      }
    },
    [t],
  );

  // Immediately removes Stop Loss or Take Profit from a working pending order.
  const cancelPendingOrderStopLevel = useCallback(
    async (order: PendingOrderReadModel, role: 'sl' | 'tp') => {
      if (isLiveTradingBlockedByReplay()) {
        Alert.alert(t('Bar Replay Active'), t(REPLAY_TRADING_DISABLED_TOOLTIP));
        return;
      }
      if (blockInvestorTradeAction(t)) return;
      const owner = captureActiveBrokerSessionOwnerStamp();
      if (!owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) return;
      if (!Number.isSafeInteger(order.ticket) || order.ticket <= 0) return;

      try {
        await modifyPendingOrder(order.ticket, role === 'sl' ? { sl: null } : { tp: null });
        if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
          void invalidateSessionQueryRoots(
            appQueryClient,
            owner.cacheNamespace,
            ['pendingOrders', 'ordersByLogin', 'accountOrders'],
          );
        }
      } catch (error) {
        if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
          const feedback = classifyTradingError(error, { action: 'modify-position' });
          Alert.alert(t(feedback.title), t(feedback.message));
        }
      }
    },
    [t],
  );

  // Immediately removes Stop Loss or Take Profit from an open position and clears
  // the local store level at 0ms so Trade and Chart vanish the SL/TP line immediately.
  const cancelOpenPositionStopLevel = useCallback(
    async (item: PositionItem, role: 'sl' | 'tp') => {
      if (isLiveTradingBlockedByReplay()) {
        Alert.alert(t('Bar Replay Active'), t(REPLAY_TRADING_DISABLED_TOOLTIP));
        return;
      }
      if (
        requestOrrnnDemoTradeAuth({
          kind: 'position-action',
          symbol: item.symbol,
          action: 'modify',
        })
      ) {
        return;
      }
      if (blockInvestorTradeAction(t)) return;
      if (isExistingPositionModifyBackendLocked()) {
        Alert.alert(t(SLTP_COMING_SOON_TITLE), t(getActiveSltpUnavailableMessage()));
        return;
      }

      const ticketId = Number(item.id);
      if (!Number.isSafeInteger(ticketId) || ticketId <= 0) return;
      const owner = captureActiveBrokerSessionOwnerStamp();
      if (!owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) return;

      try {
        await positionsApi.modifyPosition(
          ticketId,
          role === 'sl' ? { price_sl: 0 } : { price_tp: 0 },
          { expectedSymbol: item.symbol },
        );
        if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
          usePositionsState
            .getState()
            .patchPositionProtection(item.id, role === 'sl' ? { sl: 0 } : { tp: 0 });
          void fetchPositions();
        }
      } catch (error) {
        if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
          const feedback = classifyTradingError(error, { action: 'modify-position' });
          Alert.alert(t(feedback.title), t(feedback.message));
        }
      }
    },
    [fetchPositions, t],
  );

  // Opens the MT5-style action sheet for a single working pending order (Cancel <Order Type>,
  // Modify order, conditional Cancel Stop Loss / Cancel Take Profit, and Chart).
  const showPendingOrderSheet = useCallback(
    (order: PendingOrderReadModel) => {
      const { textMuted, positionCloseActionColor } = themeSheetRefs.current;
      const orderTypeLabel = formatPendingOrderTypeLabel(order.type);
      const hasOrderSl = Number(order.sl) > 0;
      const hasOrderTp = Number(order.tp) > 0;

      runImmediateAction('trade.pendingSheet.open', () => {
        showTradeActionSheet({
          presentation: 'mt5Plain',
          showActionIcons: true,
          detent: 'auto',
          instantOpen: true,
          entryMotion: 'mt5Slide',
          mt5SlideMotionProfile: 'fast',
          immediateHostHideOnClose: true,
          runActionAfterClose: false,
          actions: [
            {
              icon: <Ionicons name="close-circle-outline" size={20} color={positionCloseActionColor} />,
              label: `${t('Cancel')} ${t(orderTypeLabel)}`,
              textColor: positionCloseActionColor,
              textFontWeight: TRADE_POSITION_CLOSE_ACTION_FONT_WEIGHT,
              onPress: () => {
                useUIState.getState().hideTradeActionSheet();
                void cancelSinglePendingOrderImmediately(order);
              },
            },
            {
              icon: <Ionicons name="create-outline" size={20} color={textMuted} />,
              label: t('Modify order'),
              onPress: () => {
                useUIState.getState().hideTradeActionSheet();
                if (blockInvestorTradeAction(t)) return;
                openModifyPositionModal({
                  kind: 'pending-order',
                  initialMode: 'modify',
                  target: pendingOrderToModifyTarget(order),
                  sessionScope: activeSessionNamespace,
                });
              },
            },
            ...(hasOrderSl
              ? [
                {
                  icon: <Ionicons name="remove-circle-outline" size={20} color={textMuted} />,
                  label: t('Cancel Stop Loss'),
                  onPress: () => {
                    useUIState.getState().hideTradeActionSheet();
                    void cancelPendingOrderStopLevel(order, 'sl');
                  },
                },
              ]
              : []),
            ...(hasOrderTp
              ? [
                {
                  icon: <Ionicons name="remove-circle-outline" size={20} color={textMuted} />,
                  label: t('Cancel Take Profit'),
                  onPress: () => {
                    useUIState.getState().hideTradeActionSheet();
                    void cancelPendingOrderStopLevel(order, 'tp');
                  },
                },
              ]
              : []),
            {
              icon: <Ionicons name="analytics-outline" size={20} color={textMuted} />,
              label: t('Chart'),
              onPress: () => {
                useUIState.getState().hideTradeActionSheet();
                setChartSymbol(order.symbol);
                safeRouterPush(router, '/(tabs)/chart');
              },
            },
          ],
        });
      });
    },
    [
      activeSessionNamespace,
      cancelPendingOrderStopLevel,
      cancelSinglePendingOrderImmediately,
      setChartSymbol,
      showTradeActionSheet,
      t,
    ],
  );

  // Opens the action menu for a single open position (Close, Modify SL/TP, open Order Ticket, or view Chart) and preloads the order ticket screen.
  const showPositionSheet = useCallback(
    (item: PositionItem) => {
      const { textMuted, positionCloseActionColor } = themeSheetRefs.current;
      runImmediateAction('trade.positionSheet.open', () => {
        showTradeActionSheet({
          presentation: 'mt5Plain',
          showActionIcons: true,
          detent: 'auto',
          instantOpen: true,
          entryMotion: 'mt5Slide',
          mt5SlideMotionProfile: 'fast',
          immediateHostHideOnClose: true,
          runActionAfterClose: false,
          actions: [
            ...([
              {
                icon: <Ionicons name="close-circle-outline" size={20} color={positionCloseActionColor} />,
                label: t('Close position'),
                textColor: positionCloseActionColor,
                textFontWeight: TRADE_POSITION_CLOSE_ACTION_FONT_WEIGHT,
                onPress: () => {
                  useUIState.getState().hideTradeActionSheet();
                  if (blockInvestorTradeAction(t)) return;
                  closePositionImmediately(item, {
                    quote: getLatestLiveSymbolQuote(item.symbol),
                    resolvedLogin: accountLoginString,
                  });
                },
              },

              // Edit Stop Loss / Take Profit (guarded if SL/TP editing is locked on the active broker).
              {
                icon: <Ionicons name="create-outline" size={20} color={textMuted} />,
                label: t('Modify position'),
                activateOnPressIn: true,
                onPress: () => {
                  if (
                    requestOrrnnDemoTradeAuth({
                      kind: 'position-action',
                      symbol: item.symbol,
                      action: 'modify',
                    })
                  ) {
                    return;
                  }
                  if (blockInvestorTradeAction(t)) {
                    useUIState.getState().hideTradeActionSheet();
                    return;
                  }

                  if (isExistingPositionModifyBackendLocked()) {
                    Alert.alert(t(SLTP_COMING_SOON_TITLE), t(getActiveSltpUnavailableMessage()));
                    return;
                  }

                  primePositionSnapshot(item);
                  showTradePositionAction('modify', item.id);
                },
              },
              ...(Number(item.sl) > 0
                ? [
                  {
                    icon: <Ionicons name="remove-circle-outline" size={20} color={textMuted} />,
                    label: t('Cancel Stop Loss'),
                    onPress: () => {
                      useUIState.getState().hideTradeActionSheet();
                      void cancelOpenPositionStopLevel(item, 'sl');
                    },
                  },
                ]
                : []),
              ...(Number(item.tp) > 0
                ? [
                  {
                    icon: <Ionicons name="remove-circle-outline" size={20} color={textMuted} />,
                    label: t('Cancel Take Profit'),
                    onPress: () => {
                      useUIState.getState().hideTradeActionSheet();
                      void cancelOpenPositionStopLevel(item, 'tp');
                    },
                  },
                ]
                : []),
              {
                icon: <Ionicons name="pie-chart-outline" size={20} color={textMuted} />,
                label: t('Partial close'),
                onPress: () => {
                  useUIState.getState().hideTradeActionSheet();
                  if (
                    requestOrrnnDemoTradeAuth({
                      kind: 'position-action',
                      symbol: item.symbol,
                      action: 'close',
                    })
                  ) {
                    return;
                  }
                  if (blockInvestorTradeAction(t)) return;
                  primePositionSnapshot(item);
                  openModifyPositionModal({
                    kind: 'position',
                    initialMode: 'close',
                    target: positionItemToModifyTarget(item),
                    sessionScope: activeSessionNamespace,
                  });
                },
              },
              ...(positionPairCandidates(renderablePositions, item).length > 0
                ? [
                  {
                    icon: <Ionicons name="git-compare-outline" size={20} color={textMuted} />,
                    label: t('Close By'),
                    activateOnPressIn: true,
                    onPress: () => {
                      if (
                        requestOrrnnDemoTradeAuth({
                          kind: 'position-action',
                          symbol: item.symbol,
                          action: 'close',
                        })
                      ) {
                        return;
                      }
                      if (blockInvestorTradeAction(t)) {
                        useUIState.getState().hideTradeActionSheet();
                        return;
                      }
                      primePositionSnapshot(item);
                      showTradePositionAction('close-by', item.id);
                    },
                  },
                ]
                : []),
              {
                icon: <Ionicons name="swap-horizontal-outline" size={20} color={textMuted} />,
                label: t('Trade'),
                activateOnPressIn: true,
                onPress: () => {
                  if (
                    requestOrrnnDemoTradeAuth({
                      kind: 'order-ticket',
                      symbol: item.symbol,
                      origin: 'trade',
                    })
                  ) {
                    return;
                  }
                  if (blockInvestorTradeAction(t)) {
                    useUIState.getState().hideTradeActionSheet();
                    return;
                  }

                  safeRouterNavigate(router, {
                    pathname: '/trade/order-ticket',
                    params: { symbol: item.symbol, origin: 'trade' },
                  });

                  prefetchOrderTicketData(String(resolvedLogin ?? ''), item.symbol);
                },
              },
            ] satisfies Parameters<typeof showTradeActionSheet>[0]['actions']),

            // Chart view is always available, even on read-only investor logins.
            {
              icon: <Ionicons name="analytics-outline" size={20} color={textMuted} />,
              label: t('Chart'),
              activateOnPressIn: true,
              onPress: () => {
                setChartSymbol(item.symbol);
                safeRouterPush(router, '/(tabs)/chart');
              },
            },
          ],
        });

        // Warm up the order-ticket screen module and symbol data while the user reads the action menu.
        if (!shouldConserveDeviceMemory() && hasConfirmedHighRamDevice()) {
          preloadDeferredRouteModule(
            ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
            loadOrderTicketScreenRoute,
          );
        }

        prefetchOrderTicketData(String(resolvedLogin ?? ''), item.symbol);
      });
    },
    [accountLoginString, activeSessionNamespace, cancelOpenPositionStopLevel, primePositionSnapshot, renderablePositions, resolvedLogin, setChartSymbol, showTradeActionSheet, t],
  );

  // Tracks the most recently expanded open position so the top-bar Modify Position
  // icon opens that exact position (falling back to the top open position when none is expanded).
  const activeExpandedPositionIdRef = useRef<string | null>(null);
  const handleRowExpandChange = useCallback((item: PositionItem, expanded: boolean) => {
    const id = String(item.id);
    if (expanded) {
      activeExpandedPositionIdRef.current = id;
    } else if (activeExpandedPositionIdRef.current === id) {
      activeExpandedPositionIdRef.current = null;
    }
  }, []);

  // Renders a single open-position row or virtualized pending-order row.
  const renderPositionRow = useCallback(
    ({ item, index }: { item: TradeListEntry; index: number }) => {
      if (item.kind === 'pending') {
        return (
          <PendingOrderRow
            order={item.order}
            active={tradeLiveActive && appForeground && activeSection === 'pending'}
            namespace={activeSessionNamespace}
            onLongPress={showPendingOrderSheet}
            onMorePress={showPendingOrderSheet}
          />
        );
      }

      return (
        <TradePositionListRow
          visibilityStore={positionVisibilityStore}
          item={item.position}
          index={index}
          positionRowsActive={positionRowsActive}
          onPress={showPositionSheet}
          onLongPress={showPositionSheet}
          onExpandChange={handleRowExpandChange}
          onBulkPress={showBulkSheet}
          onCloseSellPress={showCloseSellPositions}
          onSwipeActiveChange={handleRowSwipeActiveChange}
          closeSellDisabled={!hasSellPositions}
          pnlCurrency={pnlCurrency}
        />
      );
    },
    [
      activeSection,
      activeSessionNamespace,
      appForeground,
      handleRowExpandChange,
      handleRowSwipeActiveChange,
      hasSellPositions,
      pnlCurrency,
      positionRowsActive,
      positionVisibilityStore,
      showBulkSheet,
      showCloseSellPositions,
      showPendingOrderSheet,
      showPositionSheet,
      tradeLiveActive,
    ],
  );

  // Warm the Order Ticket route module once Trade has painted so tapping "+" opens
  // atomically on Frame 0 on both iOS and Android without a mid-transition skeleton swap.
  useEffect(() => {
    if (!isLiveScreenFocused) return;
    if (shouldConserveDeviceMemory() || !hasConfirmedHighRamDevice()) return;
    void preloadDeferredRouteModule(
      ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
      loadOrderTicketScreenRoute,
    ).catch(() => undefined);
  }, [isLiveScreenFocused]);

  // Top-bar icon-only Modify Position button (directly before "+"): opens Modify Position
  // for the expanded row if one is open, otherwise the top open position.
  const handleIosModifyPositionPress = useCallback(() => {
    const livePositions = usePositionsState
      .getState()
      .positions.filter((position) => isRenderablePositionSymbol(position.symbol));
    const candidates = livePositions.length > 0 ? livePositions : renderablePositions;
    const expandedId = activeExpandedPositionIdRef.current;
    const target =
      (expandedId ? candidates.find((position) => String(position.id) === expandedId) : undefined)
      ?? candidates[0];
    openTradeIosModifyPosition({
      position: target,
      primePositionSnapshot,
      translate: t,
    });
  }, [primePositionSnapshot, renderablePositions, t]);

  // iPhone look: the "+" in the top bar opens the New Order screen for the symbol last shown on
  // the chart (the first open position's symbol is the fallback).
  const handleIosNewOrderPress = useCallback(() => {
    openTradeIosNewOrder({
      resolvedLogin,
      fallbackSymbol: renderablePositions[0]?.symbol,
      translate: t,
    });
  }, [renderablePositions, resolvedLogin, t]);

  const tradeListEmptyComponent = useMemo(
    () =>
      activeSection === 'positions' ? (
        <View style={s.emptyState}>
          <Ionicons name="receipt-outline" size={48} color={T.textDimmed} />
          <Text style={[s.emptyTitle, { color: T.textMuted }]}>{t('No open positions')}</Text>
          <Text style={[s.emptySub, { color: T.textDimmed }]}>
            {lastError
              ? `${t('Account')} ${lastFetchLogin ?? resolvedLogin ?? t('unknown')}: ${getTradingErrorOriginLabel(lastError.origin)}. ${lastError.title}: ${lastError.message}`
              : resolvedLogin
                ? `${t('Account')} ${resolvedLogin}: ${t('your active trades will appear here')}`
                : t('Waiting for active trading account')}
          </Text>
        </View>
      ) : (
        <PendingOrdersSection active={tradeFetchActive && appForeground} hideHeader />
      ),
    [
      T.textDimmed,
      T.textMuted,
      activeSection,
      appForeground,
      lastError,
      lastFetchLogin,
      resolvedLogin,
      s.emptyState,
      s.emptySub,
      s.emptyTitle,
      t,
      tradeFetchActive,
    ],
  );

  const tradeListHeaderComponent = useMemo(
    () => (
      <TradeSummaryDetailsHeader
        positions={renderablePositions}
        s={s}
        T={T}
        isDark={isDark}
        totalVolume={totalVolume}
        onBulkPress={handleBulkPress}
        bulkDisabled={isBulkDisabled}
        scrollSummary={scrollSummary}
        iosStickyHeroSpacerHeight={iosStickyHeroEnabled ? iosStickyHeroHeight : undefined}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        pendingOrdersCount={pendingOrders.length}
        iosPlain={TRADE_IOS_PLAIN_LAYOUT}
      />
    ),
    [
      T,
      activeSection,
      handleBulkPress,
      iosStickyHeroHeight,
      isBulkDisabled,
      isDark,
      iosStickyHeroEnabled,
      pendingOrders.length,
      renderablePositions,
      s,
      scrollSummary,
      totalVolume,
    ],
  );

  return (
    <Screen noBottomInset style={s.screen}>
      {/* Top title bar and optional warning banner if the live quote stream is stale or disconnected.
          The iPhone look has its own top bar: the live floating profit/loss as the title and a "+"
          button that opens the New Order screen. */}
      {TRADE_IOS_PLAIN_LAYOUT ? (
        <TradeIosTopBar
          active={isScreenFocused}
          onModifyPosition={handleIosModifyPositionPress}
          modifyDisabled={renderablePositions.length === 0}
          onNewOrder={handleIosNewOrderPress}
        />
      ) : (
        <AppHeader title={t('Trade')} noBorder />
      )}
      {feedHealthModel?.visible ? (
        <View accessibilityRole="alert" style={[s.marketDataBanner, feedHealthModel.tone === 'critical' ? s.marketDataBannerCritical : s.marketDataBannerWarning]}>
          <Ionicons name={feedHealthModel.tone === 'critical' ? 'cloud-offline-outline' : 'time-outline'} size={18} color={feedHealthModel.tone === 'critical' ? '#EF4444' : '#F59E0B'} />
          <View style={s.marketDataBannerCopy}>
            <Text style={[s.marketDataBannerTitle, { color: T.text }]}>
              {t(feedHealthModel.title)} · {feedHealthModel.brokerLabel}
            </Text>
            <Text style={[s.marketDataBannerReason, { color: T.textSub }]}>{t(feedHealthModel.reasonLabel)}</Text>
            <Text style={[s.marketDataBannerLastSuccess, { color: T.textMuted }]}>
              {t('Last success')}: {feedHealthModel.lastSuccessAt ? new Date(feedHealthModel.lastSuccessAt).toLocaleString() : t('No successful live update yet')}
            </Text>
          </View>
          {feedHealthModel.canRetry ? (
            <FastPressable accessibilityRole="button" accessibilityLabel={t('Retry market data')} onPress={retryActiveFeed} activateOnPressIn latencyLabel="trade.feedHealth.retry" style={s.marketDataRetry}>
              <Text style={s.marketDataRetryText}>{t('Retry')}</Text>
            </FastPressable>
          ) : null}
        </View>
      ) : null}

      {/* Pinned Floating P/L header + single live account summary context provider wrapping the scrolling FlatList. */}
      <TradeSummaryHeader
        positions={renderablePositions}
        hydratedLogin={hydratedLogin}
        resolvedLogin={resolvedLogin}
        s={s}
        T={T}
        isDark={isDark}
        active={tradeLiveActive}
        restAccountSummary={accountSummary}
        scrollSummary={scrollSummary}
        iosStickyHero={iosStickyHeroEnabled}
        iosHeroTranslateY={iosStickyHeroEnabled ? iosHeroTranslateY : undefined}
        onIosHeroLayout={iosStickyHeroEnabled ? handleIosHeroLayout : undefined}
        iosPlain={TRADE_IOS_PLAIN_LAYOUT}
      >
        {/* Main vertical scrolling list for the Trade screen:
            - `ListHeaderComponent` renders the collapsible account breakdown card + "Positions / Pending Orders" switcher.
            - When "Positions" is selected, `data` renders each `TradePositionRow` with iOS 33ms quote-commit throttling.
            - When "Pending Orders" is selected, `data` virtualizes each `PendingOrderRow` directly inside the FlatList.
            - `nestedScrollEnabled` and `overScrollMode="always"` ensure smooth vertical scrolling across all touch targets. */}
        <LiveSymbolQuoteCommitIntervalProvider intervalMs={lowMemoryListThrottling ? 50 : 33}>
          {iosStickyHeroEnabled ? (
            <Animated.FlatList
              ref={flatListRef}
              scrollEnabled={!rowSwipeActive}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches
              nestedScrollEnabled
              overScrollMode="always"
              bounces
              alwaysBounceVertical
              automaticallyAdjustContentInsets={false}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustsScrollIndicatorInsets={false}
              style={s.list}
              data={listEntries}
              keyExtractor={tradeListKeyExtractor}
              contentContainerStyle={listContentContainerStyle}
              showsVerticalScrollIndicator={false}
              initialNumToRender={TRADE_INITIAL_POSITION_RENDER_COUNT}
              maxToRenderPerBatch={TRADE_POSITION_RENDER_BATCH_SIZE}
              windowSize={lowMemoryListThrottling ? (isScreenFocused ? 3 : 1) : 5}
              updateCellsBatchingPeriod={lowMemoryListThrottling ? 50 : 16}
              removeClippedSubviews={false}
              viewabilityConfig={TRADE_POSITION_VIEWABILITY_CONFIG}
              onViewableItemsChanged={handleViewablePositionRowsChanged}
              scrollEventThrottle={16}
              onScroll={iosHeroScrollEvent}
              {...tradeIosScrollPauseHandlers}
              extraData={flatListExtraData}
              renderItem={renderPositionRow}
              ListHeaderComponent={tradeListHeaderComponent}
              ListEmptyComponent={tradeListEmptyComponent}
              ListFooterComponent={null}
            />
          ) : (
            <FlatList
              ref={flatListRef}
              scrollEnabled={!rowSwipeActive}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              nestedScrollEnabled
              overScrollMode="always"
              bounces
              {...(Platform.OS === 'ios'
                ? {
                  alwaysBounceVertical: true,
                  automaticallyAdjustContentInsets: false,
                  contentInsetAdjustmentBehavior: 'never' as const,
                  automaticallyAdjustsScrollIndicatorInsets: false,
                }
                : undefined)}
              style={s.list}
              data={listEntries}
              keyExtractor={tradeListKeyExtractor}
              contentContainerStyle={listContentContainerStyle}
              showsVerticalScrollIndicator={false}
              initialNumToRender={TRADE_INITIAL_POSITION_RENDER_COUNT}
              maxToRenderPerBatch={
                lowMemoryListThrottling
                  ? Math.min(TRADE_POSITION_RENDER_BATCH_SIZE, 4)
                  : TRADE_POSITION_RENDER_BATCH_SIZE
              }
              windowSize={
                lowMemoryListThrottling
                  ? (isScreenFocused ? 3 : 1)
                  : (Platform.OS === 'android' ? 3 : 5)
              }
              updateCellsBatchingPeriod={lowMemoryListThrottling ? 50 : 16}
              removeClippedSubviews={false}
              viewabilityConfig={TRADE_POSITION_VIEWABILITY_CONFIG}
              onViewableItemsChanged={handleViewablePositionRowsChanged}
              scrollEventThrottle={16}
              {...tradeIosScrollPauseHandlers}
              extraData={flatListExtraData}
              renderItem={renderPositionRow}
              ListHeaderComponent={tradeListHeaderComponent}
              ListEmptyComponent={tradeListEmptyComponent}
              ListFooterComponent={null}
            />
          )}
        </LiveSymbolQuoteCommitIntervalProvider>
      </TradeSummaryHeader>
    </Screen>
  );
});

// Exported Trade tab entry point: tracks tab focus, delays live stream activation by one frame for smooth tab switches, and enforces account gating.
export function TradeScreen() {
  const isScreenFocused = useIsFocused();
  const isLiveScreenFocused = useNextFrameValue(isScreenFocused);
  return <AccountPageGate page="Trade"><TradeScreenInner isScreenFocused={isScreenFocused} isLiveScreenFocused={isLiveScreenFocused} /></AccountPageGate>;
}
