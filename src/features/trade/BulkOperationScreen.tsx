// =============================================================================
// FILE: src/features/trade/BulkOperationScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Confirmation and execution screen for closing multiple open positions at once
// (for example: Close All, Close Profitable, Close Losing, Close All Buy, Close
// All Sell, or Close all positions for a single symbol).
//
// HOW IT WORKS:
// 1. Reads the requested bulk `mode` from route params and filters matching
//    open positions using `filterPositionsForBulk` + live Bid/Ask quotes.
// 2. Displays a review summary card (affected count, symbol count, total lot
//    volume, combined live Floating P/L) and previews up to 8 matching tickets.
// 3. Before sending closes, verifies: user has an active trading session, is
//    not an Investor (read-only) account, and every affected symbol has fresh
//    executable quotes (blocking execution if the market feed is stale).
// 4. Performs an "optimistic close" (hides the positions right away in local
//    Zustand state and pops back to the Trade tab so the UI feels instant),
//    then calls `runBulkClose` sequentially while verifying the active account
//    has not changed before each ticket. Any failed close is rolled back into
//    the positions list, TanStack Query caches are invalidated twice (now and
//    +1.2s), and a summary alert is shown if any close request was rejected.
//
// WORDS USED:
// - Bulk close: Closing a filtered group of open trades in one confirmation step.
// - Optimistic close & rollback: Immediately removing rows from the UI when the
//   user confirms, then restoring any row whose backend close request failed.
// - Quote integrity / freshness: Checking that live Bid/Ask prices are recent
//   and healthy before letting the user execute market closes.
// - Investor read-only session: A view-only login password provided by brokers
//   that can view positions/history but is forbidden from placing/closing trades.
// - Session provenance: Snapshot of the exact broker/account identity captured
//   at tap time so an account switch mid-batch aborts remaining closes safely.
// - TanStack Query invalidation: Marking cached server lists (`positions`,
//   `deals`, `accountSummary`, etc.) stale so React refetches fresh data.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Trade Feature UI: BulkOperationScreen
 *
 * Confirm and run bulk close actions on matching open positions.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  View,
  Platform,
  unstable_batchedUpdates,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppForeground } from '../../hooks/useAppForeground';
import {
  clearOptimisticCloseShield,
  hasActiveOptimisticCloseShield,
  markOptimisticCloseConfirmed,
  useLiveAccountState,
} from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
import { useUserPreferences } from '../../state/userPreferences';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { positionsApi } from '../../api/positions';
import { StaleBrokerSessionError } from '../../api/brokerApi';
import { appQueryClient } from '../../state/providers/AppProviders';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { ThemeColors } from '../../ui/theme/glass';
import { fmt } from '../../utils/format';
import { safeRouterBack } from '../../utils/navigation';
import { useTranslation } from '../../i18n/useTranslation';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../utils/actionLatency';
import { bulkModeLabel, filterPositionsForBulk } from './tradeFlow';
import {
  resolveLivePositionEquityPnl,
  resolveLivePositionMargin,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
  sumLivePositionEquityPnl,
} from './livePositionMetrics';
import { claimCloseTickets, releaseCloseTickets, resolveBulkCloseFeedback, runBulkClose } from './bulkClose';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../bar-replay/liveOrderGuard';
import {
  CLOSE_BULK_FALLBACK_SYNC_DELAY_MS,
  applyAuthoritativeCloseResponseMetrics,
  applyImmediateCloseBalanceDelta,
  extractConfirmedCloseMetrics,
  resolveActiveCloseReconciliationThreshold,
  resolveCurrentAccountLeverage,
  splitGrossTradeProfit,
  syncAuthoritativeAccountSummaryAfterClose,
} from './closePositionFlow';
import {
  createFrontendTradingError,
  formatTradingErrorFeedback,
} from '../../api/tradingErrors';
import { getLatestLiveSymbolQuotes, useLiveSymbolQuotes } from '../../query/websocket';
import {
  resolveClosePositionQuoteAvailability,
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  type QuoteActionAvailability,
} from '../../market/quoteIntegrity';
import {
  getFeedHealthRenderSnapshot,
  subscribeFeedHealth,
} from '../../market/feedHealthRuntime';
import {
  captureActiveBrokerSessionProvenance,
  isActiveBrokerSessionCurrent,
} from '../../state/activeBrokerSession';
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';

const CANVAS_DARK = '#121212';
const CARD_DARK = '#1E1E1E';
const DIVIDER_DARK = 'rgba(255,255,255,0.06)';
const PREVIEW_LIMIT = 8;

// Confirmation screen that previews and closes a filtered batch of open positions (all, profitable, losing, buy, sell, or single symbol).
export function BulkOperationScreen() {
  const isScreenFocused = useIsFocused();
  const appForeground = useAppForeground();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const [isRunning, setIsRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusError, setStatusError] = useState(false);
  const runningRef = useRef(false);
  const isDark = useIsDarkTheme();
  const T = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const { t } = useTranslation();
  const investorReadOnly = useInvestorReadOnlySession();

  // Freeze the displayed position list while a bulk close is running or while the screen is popping away, preventing jumpy rows.
  const retainedPositionsRef = useRef(usePositionsState.getState().positions);
  const retainLivePositions = isScreenFocused && !isRunning && !runningRef.current;
  const positions = usePositionsState((state) => (
    retainLivePositions ? state.positions : retainedPositionsRef.current
  ));

  if (retainLivePositions) {
    retainedPositionsRef.current = positions;
  }

  const resolvedLogin = resolveTradingLoginString();
  const accountCurrency = useLiveAccountState((state) => state.currency);
  const screenBg = isDark ? CANVAS_DARK : T.bg;

  // Resolve and translate the header title (supporting both standard bulk modes and dynamic per-symbol titles like "Close EURUSD Positions").
  const title = useMemo(() => {
    const rawTitle = bulkModeLabel(mode);
    const translated = t(rawTitle);
    if (translated !== rawTitle) return translated;
    const symbolTitle = /^Close (.+) Positions$/.exec(rawTitle);

    return symbolTitle
      ? t('Close {symbol} Positions').replace('{symbol}', symbolTitle[1])
      : translated;
  }, [mode, t]);

  // Filter out invalid symbols, then deduplicate and subscribe once to the exact set of symbols needed by this bulk mode.
  const renderablePositions = useMemo(
    () => positions.filter((position) => isRenderablePositionSymbol(position.symbol)),
    [positions],
  );

  const quoteScopePositions = useMemo(
    () => (mode === 'profitable' || mode === 'losing'
      ? renderablePositions
      : filterPositionsForBulk(renderablePositions, mode)),
    [renderablePositions, mode],
  );

  const affectedSymbols = useMemo(
    () => Array.from(new Set(quoteScopePositions.map((position) => position.symbol))),
    [quoteScopePositions],
  );

  const quotes = useLiveSymbolQuotes(
    affectedSymbols,
    isScreenFocused && appForeground && affectedSymbols.length > 0,
    0,
  );

  // Select only the positions matching the requested bulk mode using the single deduplicated quote map.
  const affectedPositions = useMemo(
    () => filterPositionsForBulk(renderablePositions, mode, quotes, accountCurrency),
    [accountCurrency, renderablePositions, mode, quotes],
  );

  // Track live quote-feed health only while this screen is active so stale-feed checks stay up to date.
  const retainedFeedHealthRef = useRef(getFeedHealthRenderSnapshot());
  const subscribeFocusedFeedHealth = useCallback(
    (listener: () => void) => (isScreenFocused ? subscribeFeedHealth(listener) : () => undefined),
    [isScreenFocused],
  );

  const getFocusedFeedHealthSnapshot = useCallback(
    () => (isScreenFocused ? getFeedHealthRenderSnapshot() : retainedFeedHealthRef.current),
    [isScreenFocused],
  );

  const feedHealth = useSyncExternalStore(
    subscribeFocusedFeedHealth,
    getFocusedFeedHealthSnapshot,
    getFocusedFeedHealthSnapshot,
  );

  if (isScreenFocused) {
    retainedFeedHealthRef.current = feedHealth;
  }

  // Risk-reducing bulk closes only block when unauthenticated or market is explicitly closed/halted.
  const resolveBulkQuoteBlock = useCallback((now = Date.now()): QuoteActionAvailability | null => {
    for (const position of affectedPositions) {
      const availability = resolveClosePositionQuoteAvailability(quotes[position.symbol], now);
      if (!availability.allowed) {
        return availability;
      }
    }

    return null;
  }, [affectedPositions, quotes]);

  // Re-check once per second while focused and foregrounded, committing state ONLY when the
  // freshness/availability gate outcome actually changes so steady fresh feeds avoid 1 Hz re-renders.
  const [quoteFreshnessNow, setQuoteFreshnessNow] = useState(() => Date.now());

  const bulkQuoteBlock = useMemo(
    () => resolveBulkQuoteBlock(Math.max(quoteFreshnessNow, Date.now())),
    [feedHealth, quoteFreshnessNow, resolveBulkQuoteBlock],
  );

  const resolveBulkQuoteBlockRef = useRef(resolveBulkQuoteBlock);
  resolveBulkQuoteBlockRef.current = resolveBulkQuoteBlock;
  const bulkQuoteBlockRef = useRef(bulkQuoteBlock);
  bulkQuoteBlockRef.current = bulkQuoteBlock;

  useEffect(() => {
    if (!isScreenFocused || !appForeground || affectedSymbols.length === 0) return;
    const syncFreshnessGate = () => {
      const nextNow = Date.now();
      const nextBlock = resolveBulkQuoteBlockRef.current(nextNow);
      const prevBlock = bulkQuoteBlockRef.current;
      const nextReason = nextBlock && !nextBlock.allowed ? nextBlock.reason : undefined;
      const prevReason = prevBlock && !prevBlock.allowed ? prevBlock.reason : undefined;
      if (Boolean(nextBlock) !== Boolean(prevBlock) || nextReason !== prevReason) {
        setQuoteFreshnessNow(nextNow);
      }
    };
    syncFreshnessGate();
    const timer = setInterval(syncFreshnessGate, 1_000);
    return () => clearInterval(timer);
  }, [affectedSymbols.length, appForeground, isScreenFocused]);

  // Aggregate metrics displayed in the top summary card: combined canonical Floating P/L (`profit + swap`),
  // total lot volume, and unique symbol count.
  const totalPnl = useMemo(
    () => affectedPositions.reduce(
      (sum, position) => sum + resolveLivePositionEquityPnl(position, quotes[position.symbol], Date.now(), accountCurrency),
      0,
    ),
    [accountCurrency, affectedPositions, quotes],
  );

  const totalVolume = useMemo(
    () => affectedPositions.reduce((sum, position) => sum + (position.volume || 0), 0),
    [affectedPositions],
  );

  const symbolCount = useMemo(
    () => new Set(affectedPositions.map((position) => position.symbol)).size,
    [affectedPositions],
  );

  const extraPreviewCount = Math.max(0, affectedPositions.length - PREVIEW_LIMIT);

  // Validates auth and quote health, optimistically hides matching positions, then sends each close request in order with rollback protection.
  const handleExecute = useCallback(async () => {
    // Guard 1: Check demo login gate, block investor read-only accounts, and prevent duplicate batch runs.
    if (requestOrrnnDemoTradeAuth({
      kind: 'bulk-action',
      bulkMode: mode === 'all'
        || mode === 'profitable'
        || mode === 'losing'
        || mode === 'buy'
        || mode === 'sell'
        ? mode
        : undefined,
    })) {
      return;
    }

    // Investor (read-only) login: the server would answer 403 INVESTOR_READ_ONLY.
    if (blockInvestorTradeAction(t)) return;
    if (isLiveTradingBlockedByReplay()) {
      setStatusError(true);
      setStatusMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(t('Bar Replay Active'), t(REPLAY_TRADING_DISABLED_TOOLTIP)),
        ),
      );
      return;
    }
    if (runningRef.current || affectedPositions.length === 0) {
      return;
    }

    // Guard 2: Refuse execution if any affected symbol has stale/offline quotes or if no valid auth token exists.
    const currentQuoteBlock = resolveBulkQuoteBlock();
    if (currentQuoteBlock) {
      recordBlockedPriceAction('bulk_position_operation', currentQuoteBlock);
      setStatusError(true);
      setStatusMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Market Data Unavailable'),
            t(quoteActionBlockMessage(currentQuoteBlock)),
          ),
        ),
      );

      return;
    }

    const accountDetails = useUserPreferences.getState().accountDetails;
    if (!accountDetails?.credentials?.accessToken) {
      setStatusError(true);
      setStatusMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Authentication Error'),
            t('The app does not have a valid local trading session. Log in again before closing positions.'),
          ),
        ),
      );

      return;
    }

    // Step 1: Stamp the active broker account, record optimistic local closes, and return to the Trade tab right away.
    const actionProvenance = captureActiveBrokerSessionProvenance();
    if (!actionProvenance) return;

    retainedPositionsRef.current = positions;
    runningRef.current = true;
    setIsRunning(true);
    setStatusMessage(null);
    setStatusError(false);

    const snapshots = affectedPositions.map((position) => ({ ...position }));
    const leverage = resolveCurrentAccountLeverage(actionProvenance.cacheNamespace, resolvedLogin);
    const estimatedPnlByTicket = new Map<string, number>();
    const estimatedMarginByTicket = new Map<string, number>();
    const fallbackClosePriceByTicket = new Map<string, number | undefined>();
    const estimatedGrossProfitByTicket = new Map<string, number | undefined>();
    let totalEstimatedBatchPnl = 0;
    let totalFreedMargin = 0;

    const batchEntries = snapshots.map((position) => {
      const symbolQuote = quotes[position.symbol];
      const liveClosePrice = resolveLivePositionPrice(position, symbolQuote);
      const liveClosePnl = resolveLivePositionPnl(position, symbolQuote, Date.now(), accountCurrency);
      const liveBalanceDelta = resolveLivePositionEquityPnl(position, symbolQuote, Date.now(), accountCurrency);
      const safePnl = Number.isFinite(liveBalanceDelta) ? liveBalanceDelta : 0;
      const { grossProfit, swap, commission } = splitGrossTradeProfit(position, liveClosePnl);
      const positionMargin = resolveLivePositionMargin(position, symbolQuote, leverage);
      const closePrice = Number.isFinite(liveClosePrice) && liveClosePrice > 0 ? liveClosePrice : undefined;

      estimatedPnlByTicket.set(String(position.id), safePnl);
      estimatedMarginByTicket.set(String(position.id), positionMargin);
      fallbackClosePriceByTicket.set(String(position.id), closePrice);
      estimatedGrossProfitByTicket.set(String(position.id), grossProfit);
      totalEstimatedBatchPnl += safePnl;
      totalFreedMargin += positionMargin;

      return {
        position,
        details: {
          closePrice,
          profit: grossProfit,
          swap,
          commission,
          accountLogin: resolvedLogin,
        },
      };
    });

    const runBatched = (fn: () => void) => {
      if (typeof unstable_batchedUpdates === 'function') {
        unstable_batchedUpdates(fn);
      } else {
        fn();
      }
    };

    const computeRemainingFloating = (
      remaining: typeof positions,
      quotesOverride?: Parameters<typeof sumLivePositionEquityPnl>[1],
    ): number => {
      if (remaining.length === 0) return 0;
      const symbols = Array.from(new Set(remaining.map((item) => item.symbol)));
      const latestQuotes = getLatestLiveSymbolQuotes(symbols);
      const mergedQuotes = quotesOverride ? { ...latestQuotes, ...quotesOverride } : latestQuotes;
      return sumLivePositionEquityPnl(remaining, mergedQuotes, accountCurrency);
    };

    runBatched(() => {
      usePositionsState.getState().beginOptimisticCloseBatch(batchEntries);
      const remainingPositions = usePositionsState
        .getState()
        .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
      const remainingFloating = computeRemainingFloating(remainingPositions, quotes);
      const remainingEquityFloating = remainingFloating;
      applyImmediateCloseBalanceDelta(totalEstimatedBatchPnl, {
        remainingOpenPositions: remainingPositions.length,
        freedMargin: totalFreedMargin,
        remainingFloating,
        remainingEquityFloating,
        ticketIds: snapshots.map((snapshot) => snapshot.id),
        cacheNamespace: actionProvenance.cacheNamespace,
        accountLogin: resolvedLogin,
      });
    });

    safeRouterBack(router, '/(tabs)/trade');

    // Claim cross-screen per-ticket locks before starting so navigating back and reopening
    // BulkOperationScreen cannot submit duplicate closes for still-in-flight tickets.
    const bulkLockScope = actionProvenance.cacheNamespace;
    const claimedIds = claimCloseTickets(
      bulkLockScope,
      snapshots.map((snapshot) => snapshot.id),
    );
    if (claimedIds.length === 0) {
      runningRef.current = false;
      setIsRunning(false);
      return;
    }

    // Step 2: Hold the mutation barrier while closing so background polls/WS history storms
    // coalesce instead of competing with the Chart screen during tab switch.
    const releaseMutationBarrier = beginProtectedPositionsMutation();
    let summary;
    try {
      summary = await runBulkClose(
        snapshots,
        (position) => positionsApi.closePosition(position.id),
        {
          assertCurrent: () => {
            if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) {
              throw new StaleBrokerSessionError();
            }
          },
        },
      );
    } finally {
      releaseMutationBarrier();
      releaseCloseTickets(bulkLockScope, claimedIds);
    }

    // Abort local store updates if the user switched trading accounts while requests were in flight.
    if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) {
      runningRef.current = false;
      setIsRunning(false);
      return;
    }

    // Step 3: Finalize confirmed closes, reconcile broker-settled P/L & costs, and roll back any rejected ticket.
    const latest = usePositionsState.getState();
    const fulfilledIds: (string | number)[] = [];
    const failedSnapshots: typeof snapshots = [];
    let lastFulfilledResponse: unknown = undefined;
    let appliedDirectResponseMetrics = false;
    let pennyDelta = 0;
    let rollbackPnlDelta = 0;
    let rollbackMarginDelta = 0;

    runBatched(() => {
      summary.results.forEach((result, index) => {
        const snapshot = snapshots[index];
        const ticketKey = String(snapshot.id);
        if (result.status === 'fulfilled') {
          fulfilledIds.push(snapshot.id);
          lastFulfilledResponse = result.value;
          const confirmed = extractConfirmedCloseMetrics(
            snapshot,
            result.value,
            fallbackClosePriceByTicket.get(ticketKey),
          );
          latest.recordClosedPosition(snapshot, {
            closePrice: confirmed.closePrice,
            profit: confirmed.grossProfit ?? estimatedGrossProfitByTicket.get(ticketKey),
            swap: confirmed.swap,
            commission: confirmed.commission,
            fee: confirmed.fee,
            dealTicket: confirmed.dealTicket,
            orderTicket: confirmed.orderTicket,
            closeTimeSeconds: confirmed.closeTimeSeconds,
            accountLogin: resolvedLogin,
          });
          if (confirmed.settledNetPnl !== undefined) {
            pennyDelta += confirmed.settledNetPnl - (estimatedPnlByTicket.get(ticketKey) ?? 0);
          }
        } else {
          failedSnapshots.push(snapshot);
        }
      });

      if (fulfilledIds.length > 0) {
        latest.finishOptimisticCloseBatch(fulfilledIds);
      }

      if (failedSnapshots.length > 0) {
        clearOptimisticCloseShield(failedSnapshots.map((snapshot) => snapshot.id));
        for (const failedSnapshot of failedSnapshots) {
          const ticketKey = String(failedSnapshot.id);
          latest.rollbackOptimisticClose(failedSnapshot);
          rollbackPnlDelta -= estimatedPnlByTicket.get(ticketKey) ?? 0;
          rollbackMarginDelta -= estimatedMarginByTicket.get(ticketKey) ?? 0;
        }
      }

      const remainingNow = usePositionsState
        .getState()
        .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
      if (failedSnapshots.length === 0 && lastFulfilledResponse !== undefined) {
        appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(lastFulfilledResponse, {
          cacheNamespace: actionProvenance.cacheNamespace,
          accountLogin: resolvedLogin,
          ticketIds: fulfilledIds,
        });
      }
      if (!appliedDirectResponseMetrics) {
        const reconciliationThreshold = resolveActiveCloseReconciliationThreshold(
          actionProvenance.cacheNamespace,
          resolvedLogin,
        );
        const totalReconciliationDelta = pennyDelta + rollbackPnlDelta;
        if (
          Math.abs(totalReconciliationDelta) >= reconciliationThreshold ||
          Math.abs(rollbackMarginDelta) >= reconciliationThreshold
        ) {
          const remainingFloating = computeRemainingFloating(remainingNow);
          applyImmediateCloseBalanceDelta(totalReconciliationDelta, {
            remainingOpenPositions: remainingNow.length,
            freedMargin: rollbackMarginDelta !== 0 ? rollbackMarginDelta : undefined,
            remainingFloating,
            remainingEquityFloating: remainingFloating,
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: resolvedLogin,
          });
        }
        if (fulfilledIds.length > 0) {
          markOptimisticCloseConfirmed(fulfilledIds, {
            expectedFlat: remainingNow.length === 0,
          });
        }
      }
    });

    // Immediately sync authoritative account summary after barrier release, bypassing any pre-close poll.
    if (!appliedDirectResponseMetrics) {
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, resolvedLogin, {
        bypassInFlight: true,
        ticketIds: fulfilledIds,
      });
    }

    // Step 4: Coalesce into a single background refresh after settlement (avoids double 7-query storms).
    setTimeout(() => {
      if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) return;
      if (!appliedDirectResponseMetrics && hasActiveOptimisticCloseShield()) {
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, resolvedLogin, {
          bypassInFlight: true,
          ticketIds: fulfilledIds,
        });
      }
      void invalidateSessionQueryRoots(
        appQueryClient,
        actionProvenance.cacheNamespace,
        ['positionHistory', 'accountDeals', 'deals', 'positions', 'ordersByLogin', 'transactions'],
      );
      if (resolvedLogin) {
        void usePositionsState.getState().refreshPositions(resolvedLogin);
      }
    }, CLOSE_BULK_FALLBACK_SYNC_DELAY_MS);

    const feedback = resolveBulkCloseFeedback(summary);
    if (feedback) {
      Alert.alert(t(feedback.title), t(feedback.message));
    }

    runningRef.current = false;
    setIsRunning(false);
  }, [accountCurrency, affectedPositions, mode, positions, quotes, resolveBulkQuoteBlock, resolvedLogin, t]);

  if (!isScreenFocused) {
    // Keep the screen content mounted while the route pops back to Trade so
    // losing navigation focus never flashes a blank white surface.
  }

  return (
    <View style={[styles.root, { backgroundColor: screenBg, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={{ height: insets.top, backgroundColor: screenBg }} />

      {/* Top navigation header with back button and centered bulk-operation title. */}
      <View style={styles.customHeader}>
        <Pressable
          onPress={() => safeRouterBack(router, '/(tabs)/trade')}
          hitSlop={16}
          style={styles.headerBtn}
          activateOnPressIn
          latencyLabel="bulk.back"
          unstable_pressDelay={0}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>

        <View style={styles.headerTitleWrap} pointerEvents="none">
          <Text
            style={[styles.headerTitle, { color: T.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
          >
            {title}
          </Text>
        </View>

        <View style={styles.headerBtn} />
      </View>

      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
        ]}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.subTitle}>{t('Review positions before closing')}</Text>

        {/* Summary card: count of matching positions, unique symbols, total lot volume, and combined Floating P/L. */}
        <View style={styles.summaryCard}>
          <SummaryRow
            label={t('Affected Positions')}
            value={String(affectedPositions.length)}
            styles={styles}
            T={T}
          />
          <SummaryRow
            label={t('Symbols')}
            value={String(symbolCount)}
            styles={styles}
            T={T}
            border
          />
          <SummaryRow
            label={t('Total Volume')}
            value={totalVolume.toFixed(2)}
            styles={styles}
            T={T}
            border
          />
          <SummaryRow
            label={t('Floating P/L')}
            value={fmt.pnl(totalPnl)}
            styles={styles}
            T={T}
            border
            danger={totalPnl < 0}
            positive={totalPnl > 0}
          />
        </View>

        {/* Preview card listing up to 8 matching tickets (with a "+N more" count or empty state when none match). */}
        <Text style={styles.sectionLabel}>{t('Positions')}</Text>
        <View style={styles.previewCard}>
          {affectedPositions.slice(0, PREVIEW_LIMIT).map((position, index) => {
            const livePnl = resolveLivePositionEquityPnl(position, quotes[position.symbol], Date.now(), accountCurrency);
            const isBuy = position.side === 'buy';

            return (
              <View
                key={position.id}
                style={[styles.previewRow, index !== 0 && styles.previewRowBorder]}
              >
                <View style={styles.previewLeft}>
                  <Text style={styles.ticket}>#{position.id}</Text>
                  <View style={styles.symbolLine}>
                    <Text style={styles.symbolText}>{position.symbol.replace(/\//g, '')}</Text>
                    <View style={[styles.sideChip, isBuy ? styles.sideChipBuy : styles.sideChipSell]}>
                      <Text style={[styles.sideChipText, isBuy ? styles.sideTextBuy : styles.sideTextSell]}>
                        {position.side}
                      </Text>
                    </View>
                    <Text style={styles.volumeText}>{(position.volume || 0).toFixed(2)}</Text>
                  </View>
                </View>
                <Text style={[styles.previewPnl, livePnl < 0 ? styles.danger : livePnl > 0 ? styles.positive : null]}>
                  {fmt.pnl(livePnl)}
                </Text>
              </View>
            );
          })}

          {extraPreviewCount > 0 ? (
            <Text style={styles.moreText}>
              {t('+{count} more').replace('{count}', String(extraPreviewCount))}
            </Text>
          ) : null}

          {affectedPositions.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="layers-outline" size={28} color={T.textMuted} />
              <Text style={styles.emptyText}>{t('No positions match this operation.')}</Text>
            </View>
          ) : null}
        </View>

        {/* Error/status banner (such as stale quotes or auth errors) shown above the confirm button. */}
        {statusMessage ? (
          <View style={[styles.statusBox, statusError ? styles.statusBoxError : styles.statusBoxSuccess]}>
            <Text style={[styles.statusText, statusError ? styles.statusTextError : styles.statusTextSuccess]}>
              {statusMessage}
            </Text>
          </View>
        ) : bulkQuoteBlock && affectedPositions.length > 0 ? (
          <View style={[styles.statusBox, styles.statusBoxError]}>
            <Text style={[styles.statusText, styles.statusTextError]}>
              {t(quoteActionBlockMessage(bulkQuoteBlock))}
            </Text>
          </View>
        ) : null}

        {/* Final bulk-close confirmation button (disabled when read-only, empty, already running, or quotes are stale). */}
        <Pressable
          style={[
            styles.executeButton,
            (!investorReadOnly && (affectedPositions.length === 0 || isRunning || Boolean(bulkQuoteBlock))) && styles.executeDisabled,
          ]}
          onPress={() => { void handleExecute(); }}
          disabled={!investorReadOnly && (affectedPositions.length === 0 || isRunning || Boolean(bulkQuoteBlock))}
          latencyLabel="bulk.execute"
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          unstable_pressDelay={0}
        >
          {isRunning ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.executeText}>
              {affectedPositions.length === 0
                ? t('No positions to close')
                : t('Close {count} positions').replace('{count}', String(affectedPositions.length))}
            </Text>
          )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

// Renders one label/value row inside the top bulk-close summary card, highlighting positive/negative P/L colors.
function SummaryRow({
  label,
  value,
  danger = false,
  positive = false,
  border = false,
  styles,
  T,
}: {
  label: string;
  value: string;
  danger?: boolean;
  positive?: boolean;
  border?: boolean;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
}) {
  return (
    <View style={[styles.summaryRow, border && styles.summaryRowBorder]}>
      <Text style={[styles.summaryLabel, { color: T.textMuted }]}>{label}</Text>
      <Text
        style={[
          styles.summaryValue,
          { color: T.text },
          danger && styles.danger,
          positive && styles.positive,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

// Theme-aware styles for the bulk-close screen header, summary metrics card, position preview list, and execute button.
const makeStyles = (T: ThemeColors, isDark: boolean) => StyleSheet.create({
  // Screen shell and top header bar.
  root: { flex: 1 },
  customHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: isDark ? DIVIDER_DARK : T.borderSubtle,
  },

  headerBtn: {
    width: 44,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },

  headerTitleWrap: {
    flex: 1,
    paddingHorizontal: 8,
  },

  headerTitle: {
    textAlign: 'center',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.15,
  },

  scrollView: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingTop: 12 },
  subTitle: {
    color: T.textMuted,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    marginBottom: 14,
    paddingHorizontal: spacing.md,
  },

  // Top summary metrics card (position count, symbols, total lots, and Floating P/L).
  summaryCard: {
    marginHorizontal: spacing.md,
    marginBottom: 18,
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderSubtle,
    backgroundColor: isDark ? CARD_DARK : T.glass2,
  },

  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },

  summaryRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: isDark ? DIVIDER_DARK : T.borderSubtle,
  },

  summaryLabel: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  summaryValue: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },

  sectionLabel: {
    marginHorizontal: spacing.md,
    marginBottom: 8,
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },

  // Matching positions preview card, side chips, overflow text, and empty state.
  previewCard: {
    marginHorizontal: spacing.md,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderSubtle,
    backgroundColor: isDark ? CARD_DARK : T.glass2,
    overflow: 'hidden',
  },

  previewRow: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },

  previewRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: isDark ? DIVIDER_DARK : T.borderSubtle,
  },

  previewLeft: { flex: 1, minWidth: 0 },
  ticket: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    color: T.textMuted,
    marginBottom: 4,
  },

  symbolLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },

  symbolText: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    textTransform: 'uppercase',
    color: T.text,
  },

  sideChip: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },

  // Side badge colors, volume text, and right-aligned live P/L readout.
  sideChipBuy: { backgroundColor: 'rgba(37,99,235,0.12)' },
  sideChipSell: { backgroundColor: 'rgba(220,38,38,0.12)' },
  sideChipText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'lowercase',
  },

  sideTextBuy: { color: T.trading.buy.primary },
  sideTextSell: { color: T.trading.sell.primary },
  volumeText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    color: T.textMuted,
    fontVariant: ['tabular-nums'],
  },

  previewPnl: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
    color: T.text,
  },

  moreText: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    textAlign: 'center',
    color: T.textMuted,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: isDark ? DIVIDER_DARK : T.borderSubtle,
  },

  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    paddingHorizontal: spacing.md,
    gap: 10,
  },

  emptyText: {
    textAlign: 'center',
    color: T.textMuted,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.regular,
  },

  // Status feedback banners and primary bulk-close button.
  statusBox: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },

  statusBoxSuccess: {
    borderColor: `${T.trading.profit}55`,
    backgroundColor: T.upGlow,
  },

  statusBoxError: {
    borderColor: isDark ? 'rgba(239,68,68,0.34)' : 'rgba(220,38,38,0.24)',
    backgroundColor: T.downGlow,
  },

  statusText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, lineHeight: 18 },
  statusTextSuccess: { color: T.trading.profit },
  statusTextError: { color: T.trading.loss },
  executeButton: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xl,
    borderRadius: 14,
    backgroundColor: T.trading.sell.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
  },

  executeDisabled: {
    opacity: 0.45,
  },

  executeText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.2,
  },

  danger: {
    color: T.trading.loss,
  },

  positive: {
    color: T.trading.profit,
  },
});
