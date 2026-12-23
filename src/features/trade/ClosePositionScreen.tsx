// =============================================================================
// FILE: src/features/trade/ClosePositionScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the confirmation screen for closing a single open position at the
// current live market price (Bid for BUY trades, Ask for SELL trades), showing
// the ticket number, symbol, side, lot volume, Open Price, Current Price, and
// live Floating P/L before the trader taps "Close position".
//
// HOW IT WORKS:
// 1. Works both inside the instant `TradePositionActionHost` overlay
//    (`hosted={true}`) and as a regular Expo Router screen (`hosted={false}`).
// 2. Binds the selected position to the current account's `activeCacheNamespace`
//    (`ScopedStablePosition`) so switching accounts immediately clears stale
//    tickets and can never close a position from the wrong account.
// 3. Before calling `positionsApi.closePosition(ticketId)`, checks: active
//    trading auth session, not an Investor (read-only) login, valid numeric
//    ticket ID, fresh executable live quote, and unchanged broker provenance.
// 4. Performs an optimistic close (records the closed trade locally, removes it
//    from open positions, and exits the screen immediately for snappy latency),
//    then confirms or rolls back when the backend responds, and invalidates
//    TanStack Query caches (`positions`, `deals`, `accountSummary`, etc.).
//
// WORDS USED:
// - Market close: Exiting an open trade right away at the best available Bid
//   (for BUY) or Ask (for SELL) price.
// - Optimistic close & rollback: Hiding the closed row immediately on tap, then
//   putting it back with an error alert if the broker rejects the close call.
// - Cache namespace / Provenance: Identity stamp of the active broker + account
//   captured on tap so late network callbacks ignore old sessions.
// - Investor read-only session: View-only account login that cannot close trades.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Trade Feature UI: ClosePositionScreen
 *
 * Interface for closing a single active position at market.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View, Platform, unstable_batchedUpdates } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/shallow';
import { useUserPreferences } from '../../state/userPreferences';
import { useIsDarkTheme } from '../../state/themeMode';
import {
  clearOptimisticCloseShield,
  hasActiveOptimisticCloseShield,
  markOptimisticCloseConfirmed,
} from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { positionsApi } from '../../api/positions';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../bar-replay/liveOrderGuard';
import { appQueryClient } from '../../state/providers/AppProviders';
import type { PositionItem } from '../../domain/tradingModels';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { ThemeColors } from '../../ui/theme/glass';
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { resolveQuoteDisplayDigits } from '../../utils/quoteSpread';
import {
  CLOSE_FALLBACK_SYNC_DELAY_MS,
  applyAuthoritativeCloseResponseMetrics,
  applyImmediateCloseBalanceDelta,
  computeRemainingOpenEquityFloating,
  computeRemainingOpenFloating,
  extractConfirmedCloseMetrics,
  resolveActiveCloseReconciliationThreshold,
  resolveCurrentAccountLeverage,
  splitGrossTradeProfit,
  syncAuthoritativeAccountSummaryAfterClose,
} from './closePositionFlow';
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
import { safeRouterBack } from '../../utils/navigation';
import { useTranslation } from '../../i18n/useTranslation';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../utils/actionLatency';
import { findPositionById, symbolDisplayName } from './tradeFlow';
import {
  resolveLivePositionEquityPnl,
  resolveLivePositionMargin,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
} from './livePositionMetrics';
import {
  classifyTradingError,
  createFrontendTradingError,
  formatTradingErrorFeedback,
} from '../../api/tradingErrors';
import { hideTradePositionActionHost } from './tradePositionActionHostController';
import { useExecutableQuote } from '../quotes/useExecutableQuote';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveClosePositionQuoteAvailability,
} from '../../market/quoteIntegrity';
import {
  captureActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';

const CANVAS_DARK = '#121212';
const CARD_DARK = '#1E1E1E';
const DIVIDER_DARK = 'rgba(255,255,255,0.06)';
const CLOSE_SCREEN_FAST_INVALIDATION_KEYS = ['positions'] as const;
const CLOSE_SCREEN_HISTORY_INVALIDATION_KEYS = [
  'positionHistory',
  'accountDeals',
  'deals',
  'ordersByLogin',
  'transactions',
] as const;
const CLOSE_SCREEN_ALL_INVALIDATION_KEYS = [
  ...CLOSE_SCREEN_FAST_INVALIDATION_KEYS,
  ...CLOSE_SCREEN_HISTORY_INVALIDATION_KEYS,
] as const;
const CLOSE_TIMEOUT_BROKER_VERIFY_MS = 4_000;

const isAmbiguousCloseTimeoutError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as {
    name?: unknown;
    isTimeout?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    response?: { status?: unknown };
  };
  if (record.isTimeout === true || record.name === 'TimeoutError') return true;
  if (record.status === 504 || record.statusCode === 504 || record.response?.status === 504) {
    return true;
  }
  const message = typeof record.message === 'string' ? record.message : '';
  return /timed out|timeout|gateway timeout|\b504\b/i.test(message);
};

async function verifyCloseTicketAlreadyClosedOnBroker(
  accountLogin: string | null | undefined,
  ticketId: string | number,
): Promise<boolean> {
  if (typeof positionsApi.getPositions !== 'function') return false;
  const numericLogin = Number(accountLogin);
  if (!Number.isSafeInteger(numericLogin) || numericLogin <= 0) return false;

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  try {
    const openPositions = await Promise.race([
      positionsApi.getPositions(numericLogin),
      new Promise<null>((resolve) => {
        timeoutHandle = setTimeout(() => resolve(null), CLOSE_TIMEOUT_BROKER_VERIFY_MS);
      }),
    ]);
    if (!Array.isArray(openPositions)) return false;
    const normalizedTicket = String(ticketId);
    return !openPositions.some((entry: unknown) => {
      if (!entry || typeof entry !== 'object') return false;
      const candidate = entry as { ticket?: unknown; position_ticket?: unknown; id?: unknown };
      const rawId = candidate.ticket ?? candidate.position_ticket ?? candidate.id;
      return rawId !== undefined && rawId !== null && String(rawId) === normalizedTicket;
    });
  } catch {
    return false;
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

type RetainedClosePositionState = Pick<
  ReturnType<typeof usePositionsState.getState>,
  'positions' | 'positionSnapshots'
>;

export type ClosePositionScreenProps = Readonly<{
  hosted?: boolean;
  hostedActive?: boolean;
  hostedPositionId?: string | null;
  onHostedBack?: () => void;
}>;

// Checks that a position ticket ID is a valid positive whole number (or digit-only string) before sending a close request.
function isValidCloseTicket(value: unknown): value is string | number {
  return typeof value === 'number'
    ? Number.isInteger(value) && value > 0
    : typeof value === 'string' && /^\d+$/.test(value.trim());
}

// Verifies that a position has a real trading symbol and valid ticket ID before we show it on the close confirmation screen.
function isRenderableClosePosition(position: PositionItem | undefined): position is PositionItem {
  const symbol = position?.symbol?.trim();

  return Boolean(
    position &&
    symbol &&
    symbol.toUpperCase() !== 'UNKNOWN' &&
    symbol.toUpperCase() !== 'UNDEFINED' &&
    isValidCloseTicket(position.id),
  );
}

// Pairs a displayed position with the broker account namespace it came from so account switches never leak old tickets.
type ScopedStablePosition = Readonly<{
  position: PositionItem;
  cacheNamespace: string;
}>;

// External-store subscription helpers that let React react immediately whenever the active broker account changes.
const subscribeActiveCacheNamespace = (listener: () => void) =>
  subscribeActiveBrokerSession(() => listener());

const getActiveCacheNamespaceSnapshot = (): string =>
  captureActiveBrokerSessionProvenance()?.cacheNamespace ?? '';

const getServerActiveCacheNamespaceSnapshot = (): string => '';

// Screen where the trader reviews live price and Floating P/L for one open trade and confirms closing it at market.
export function ClosePositionScreen({
  hosted = false,
  hostedActive = true,
  hostedPositionId = null,
  onHostedBack,
}: ClosePositionScreenProps = {}) {
  const params = useLocalSearchParams<{ positionId?: string }>();
  const positionId = hosted
    ? (hostedPositionId ?? undefined)
    : (Array.isArray(params.positionId) ? params.positionId[0] : params.positionId);

  const [submitted, setSubmitted] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [actionLocked, setActionLocked] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const actionLockRef = useRef(false);
  const actionReleaseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const routeFocused = useIsFocused();
  const isScreenFocused = hosted ? hostedActive : routeFocused;
  const themeActive = isScreenFocused;
  const T = useTheme({ active: themeActive });
  const { t } = useTranslation();
  const investorReadOnly = useInvestorReadOnlySession();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const insets = useSafeAreaInsets();
  const screenBg = isDark ? CANVAS_DARK : T.bg;

  // Freeze position-store reads when this overlay is hidden in the background so offscreen screens do not waste renders.
  const retainedPositionStateRef = useRef<RetainedClosePositionState | null>(null);
  if (retainedPositionStateRef.current === null) {
    const initialPositionState = usePositionsState.getState();
    retainedPositionStateRef.current = {
      positions: initialPositionState.positions,
      positionSnapshots: initialPositionState.positionSnapshots,
    };
  }

  const positionState = usePositionsState(
    useShallow((state): RetainedClosePositionState => (
      isScreenFocused
        ? { positions: state.positions, positionSnapshots: state.positionSnapshots }
        : retainedPositionStateRef.current as RetainedClosePositionState
    )),
  );

  if (isScreenFocused) {
    retainedPositionStateRef.current = positionState;
  }

  // Look up the live position first, falling back to the pre-primed snapshot passed from the Trade tab for instant display.
  const positions = positionState.positions;
  const primedPosition = positionId
    ? positionState.positionSnapshots[Array.isArray(positionId) ? positionId[0] : positionId]
    : undefined;

  const resolvedPosition = useMemo(
    () => findPositionById(positions, positionId) ?? primedPosition,
    [positions, positionId, primedPosition]
  );

  // Track the active broker/account namespace and keep the rendered ticket strictly bound to that account.
  const activeCacheNamespace = useSyncExternalStore(
    subscribeActiveCacheNamespace,
    getActiveCacheNamespaceSnapshot,
    getServerActiveCacheNamespaceSnapshot,
  );

  const [stablePosition, setStablePosition] = useState<ScopedStablePosition | null>(() =>
    isRenderableClosePosition(resolvedPosition) && activeCacheNamespace
      ? { position: resolvedPosition, cacheNamespace: activeCacheNamespace }
      : null,
  );

  // Sync the displayed ticket whenever fresh position data arrives, and clear it immediately if the account changes.
  useEffect(() => {
    setStablePosition((current) => {
      if (!activeCacheNamespace) {
        return null;
      }

      // A session transition invalidates the retained ticket immediately. Do
      // not bind a still-rendered old position to the newly active session.
      if (current && current.cacheNamespace !== activeCacheNamespace) {
        return null;
      }

      if (isRenderableClosePosition(resolvedPosition)) {
        return {
          position: resolvedPosition,
          cacheNamespace: activeCacheNamespace,
        };
      }

      return current;
    });
  }, [activeCacheNamespace, resolvedPosition]);

  const position = stablePosition?.cacheNamespace === activeCacheNamespace
    ? stablePosition.position
    : null;

  const positionCacheNamespace = position ? stablePosition?.cacheNamespace ?? '' : '';
  const resolvedLogin = resolveTradingLoginString();

  // Subscribe to live Bid/Ask quotes for this symbol and compute the real-time closing price and Floating P/L.
  const {
    quote: executableQuote,
  } = useExecutableQuote(position?.symbol ?? '', themeActive && Boolean(position?.symbol));

  // Closing an open position is risk-reducing and executes on the server's authoritative live
  // price — never disable the Close button due to a transient local quote hiccup.
  const quoteAvailability = useMemo(
    () => resolveClosePositionQuoteAvailability(executableQuote),
    [executableQuote],
  );
  const getCurrentCloseAvailability = useCallback(
    () => resolveClosePositionQuoteAvailability(executableQuote, Date.now()),
    [executableQuote],
  );

  const livePrice = position ? resolveLivePositionPrice(position, executableQuote) : 0;
  // Canonical unrealized floating P/L (`profit + swap`, matching Trade Row, Top Header, and Equity).
  const livePnl = position ? resolveLivePositionEquityPnl(position, executableQuote) : 0;

  // The displayed close price/P&L is only an estimate when the live feed is
  // stale, missing, or not executable: execution still fills at the broker's
  // live price, so warn clearly instead of presenting a stale number as firm.
  const isStaleCloseQuote =
    !executableQuote || executableQuote.stale === true || !quoteAvailability.allowed;

  // If the user opened this screen via a deep link before positions loaded, trigger a positions refresh right away.
  useEffect(() => {
    if (isScreenFocused && !position && resolvedLogin) {
      void usePositionsState.getState().refreshPositions(resolvedLogin);
    }
  }, [isScreenFocused, position, resolvedLogin]);

  // Cancel any pending button-unlock delay timer when this screen unmounts to avoid updating unmounted state.
  useEffect(() => () => {
    if (actionReleaseTimeoutRef.current) {
      clearTimeout(actionReleaseTimeoutRef.current);
      actionReleaseTimeoutRef.current = null;
    }
  }, []);

  // Re-enables the "Close position" button (optionally after a brief cooldown) once a submission finishes or aborts.
  const releaseActionLock = useCallback((delay = 0) => {
    if (actionReleaseTimeoutRef.current) {
      clearTimeout(actionReleaseTimeoutRef.current);
      actionReleaseTimeoutRef.current = null;
    }

    const finalize = () => {
      actionLockRef.current = false;
      setActionLocked(false);
      actionReleaseTimeoutRef.current = null;
    };

    if (delay > 0) {
      actionReleaseTimeoutRef.current = setTimeout(finalize, delay);
      return;
    }

    finalize();
  }, []);

  // Closes the overlay host or navigates back to the Trade tab depending on how this screen was launched.
  const leaveScreen = useCallback(() => {
    if (hosted) {
      if (onHostedBack) {
        onHostedBack();
      } else {
        hideTradePositionActionHost();
      }

      return;
    }

    safeRouterBack(router, '/(tabs)/trade');
  }, [hosted, onHostedBack]);

  // Validates safety guards, removes the trade optimistically for instant UI feedback, then sends the close request to the broker.
  const handleClosePosition = useCallback(async () => {
    // Guard 1: Prompt demo users to log in, block read-only investor accounts, and prevent accidental double taps.
    if (requestOrrnnDemoTradeAuth({
      kind: 'position-action',
      symbol: position?.symbol,
      action: 'close',
    })) {
      return;
    }

    // Investor (read-only) login: the server would answer 403 INVESTOR_READ_ONLY.
    if (blockInvestorTradeAction(t)) return;
    if (!position || actionLockRef.current || isClosing) {
      return;
    }

    // Guard 2: Risk-reducing close only blocks when session is unauthenticated or market is explicitly closed/halted.
    const currentQuoteAvailability = getCurrentCloseAvailability();
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('close_position', currentQuoteAvailability);
      setCloseError(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Market Data Unavailable'),
            t(quoteActionBlockMessage(currentQuoteAvailability)),
          ),
        ),
      );

      return;
    }

    actionLockRef.current = true;
    setActionLocked(true);

    // Guard 3: Confirm the ticket ID is valid, the local auth token exists, and the active broker account has not changed.
    const ticketId = position.id;
    if (!isValidCloseTicket(ticketId)) {
      setCloseError(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Position Error'),
            t('The position ticket is still loading. Return to Trade and select the position again.'),
          ),
        ),
      );

      releaseActionLock();
      return;
    }

    const currentAccountDetails = useUserPreferences.getState().accountDetails;
    if (!currentAccountDetails?.credentials?.accessToken) {
      setCloseError(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Authentication Error'),
            t('The app does not have a valid local trading session. Log in again before closing a position.'),
          ),
        ),
      );

      releaseActionLock();
      return;
    }

    const actionProvenance = captureActiveBrokerSessionProvenance();
    if (
      !actionProvenance ||
      !positionCacheNamespace ||
      positionCacheNamespace !== actionProvenance.cacheNamespace ||
      !resolvedLogin ||
      resolvedLogin !== actionProvenance.identity.accountLogin
    ) {
      setCloseError(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Position Session Changed'),
            t('The active broker account changed. Return to Trade and select the position again.'),
          ),
        ),
      );

      releaseActionLock();
      return;
    }

    if (isLiveTradingBlockedByReplay()) {
      setCloseError(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Bar Replay Active'),
            t(REPLAY_TRADING_DISABLED_TOOLTIP),
          ),
        ),
      );
      releaseActionLock();
      return;
    }

    // Step 1: Optimistically record the closed trade locally, hide it from open positions, settle metrics at 0ms, and exit back to Trade immediately.
    setIsClosing(true);
    setCloseError(null);
    const closeSnapshot = { ...position };
    const fallbackClosePrice = Number.isFinite(livePrice) && livePrice > 0 ? livePrice : undefined;
    const estimatedBalanceDelta = resolveLivePositionEquityPnl(closeSnapshot, executableQuote);
    const optimisticDelta = Number.isFinite(estimatedBalanceDelta) ? estimatedBalanceDelta : 0;
    const liveNetPnlForHistory = resolveLivePositionPnl(closeSnapshot, executableQuote);
    const { grossProfit: estimatedGrossProfit, swap: safeSwap, commission: safeCommission } =
      splitGrossTradeProfit(closeSnapshot, liveNetPnlForHistory);
    const leverage = resolveCurrentAccountLeverage(actionProvenance.cacheNamespace, resolvedLogin);
    const freedMargin = resolveLivePositionMargin(closeSnapshot, executableQuote, leverage);

    const runBatched = (fn: () => void) => {
      if (typeof unstable_batchedUpdates === 'function') {
        unstable_batchedUpdates(fn);
      } else {
        fn();
      }
    };

    runBatched(() => {
      const initialState = usePositionsState.getState();
      initialState.recordClosedPosition(closeSnapshot, {
        closePrice: fallbackClosePrice,
        profit: estimatedGrossProfit,
        swap: safeSwap,
        commission: safeCommission,
        accountLogin: resolvedLogin,
      });

      initialState.beginOptimisticClose(ticketId);
      const remainingPositions = usePositionsState
        .getState()
        .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
      const remainingFloating = computeRemainingOpenFloating(remainingPositions);
      const remainingEquityFloating = computeRemainingOpenEquityFloating(remainingPositions);
      applyImmediateCloseBalanceDelta(optimisticDelta, {
        remainingOpenPositions: remainingPositions.length,
        freedMargin,
        remainingFloating,
        remainingEquityFloating,
        ticketIds: [ticketId],
        cacheNamespace: actionProvenance.cacheNamespace,
        accountLogin: resolvedLogin,
      });
    });

    setSubmitted(true);
    leaveScreen();

    // Hold the positions mutation barrier while the close API request is in flight so
    // background polls cannot resurrect or overwrite local state mid-close.
    const releaseMutationBarrier = beginProtectedPositionsMutation();
    let barrierReleased = false;
    const releaseBarrierOnce = () => {
      if (!barrierReleased) {
        barrierReleased = true;
        releaseMutationBarrier();
      }
    };

    // Step 2: Ask the broker backend to close the ticket. On success refresh history/balance caches; on rejection restore the position.
    void positionsApi.closePosition(ticketId)
      .then((response) => {
        if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
          releaseBarrierOnce();
          return;
        }

        const confirmed = extractConfirmedCloseMetrics(closeSnapshot, response, fallbackClosePrice);
        const state = usePositionsState.getState();
        let appliedDirectResponseMetrics = false;
        runBatched(() => {
          state.recordClosedPosition(closeSnapshot, {
            closePrice: confirmed.closePrice,
            profit: confirmed.grossProfit ?? estimatedGrossProfit,
            swap: confirmed.swap,
            commission: confirmed.commission,
            fee: confirmed.fee,
            dealTicket: confirmed.dealTicket,
            orderTicket: confirmed.orderTicket,
            closeTimeSeconds: confirmed.closeTimeSeconds,
            accountLogin: resolvedLogin,
          });

          state.finishOptimisticClose(ticketId);
          const remainingNow = usePositionsState
            .getState()
            .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
          appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(response, {
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: resolvedLogin,
            ticketIds: [ticketId],
          });
          if (!appliedDirectResponseMetrics) {
            const reconciliationThreshold = resolveActiveCloseReconciliationThreshold(
              actionProvenance.cacheNamespace,
              resolvedLogin,
            );
            if (confirmed.settledNetPnl !== undefined) {
              const diff = confirmed.settledNetPnl - optimisticDelta;
              if (Math.abs(diff) >= reconciliationThreshold) {
                applyImmediateCloseBalanceDelta(diff, {
                  remainingOpenPositions: remainingNow.length,
                  remainingFloating: computeRemainingOpenFloating(remainingNow),
                  remainingEquityFloating: computeRemainingOpenEquityFloating(remainingNow),
                  cacheNamespace: actionProvenance.cacheNamespace,
                  accountLogin: resolvedLogin,
                });
              }
            }
            markOptimisticCloseConfirmed([ticketId], {
              expectedFlat: remainingNow.length === 0,
            });
          }
        });

        releaseBarrierOnce();
        if (!appliedDirectResponseMetrics) {
          syncAuthoritativeAccountSummaryAfterClose(actionProvenance, resolvedLogin, {
            bypassInFlight: true,
            ticketIds: [ticketId],
          });
        }

        // Invalidate positions immediately and coalesce history/deal replica invalidation once
        // after CLOSE_FALLBACK_SYNC_DELAY_MS (eliminating duplicate 6-key invalidation storms).
        void invalidateSessionQueryRoots(
          appQueryClient,
          actionProvenance.cacheNamespace,
          CLOSE_SCREEN_FAST_INVALIDATION_KEYS,
        );

        setTimeout(() => {
          if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
          if (!appliedDirectResponseMetrics && hasActiveOptimisticCloseShield()) {
            syncAuthoritativeAccountSummaryAfterClose(actionProvenance, resolvedLogin, {
              bypassInFlight: true,
              ticketIds: [ticketId],
            });
          }
          void invalidateSessionQueryRoots(
            appQueryClient,
            actionProvenance.cacheNamespace,
            CLOSE_SCREEN_HISTORY_INVALIDATION_KEYS,
          );
        }, CLOSE_FALLBACK_SYNC_DELAY_MS);

        if (resolvedLogin) {
          void state.refreshPositions(resolvedLogin);
        }
      })
      .catch(async (error: unknown) => {
        if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
          releaseBarrierOnce();
          return;
        }

        // On TimeoutError / HTTP 504, run one bounded broker verification before rolling back:
        // if the broker already closed the ticket, finalize cleanly instead of resurrecting it.
        if (isAmbiguousCloseTimeoutError(error)) {
          const alreadyClosed = await verifyCloseTicketAlreadyClosedOnBroker(resolvedLogin, ticketId);
          if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
            releaseBarrierOnce();
            return;
          }
          if (alreadyClosed) {
            usePositionsState.getState().finishOptimisticClose(ticketId);
            releaseBarrierOnce();
            syncAuthoritativeAccountSummaryAfterClose(actionProvenance, resolvedLogin, {
              bypassInFlight: true,
              ticketIds: [ticketId],
            });
            void invalidateSessionQueryRoots(
              appQueryClient,
              actionProvenance.cacheNamespace,
              CLOSE_SCREEN_ALL_INVALIDATION_KEYS,
            );
            if (resolvedLogin) {
              void usePositionsState.getState().refreshPositions(resolvedLogin);
            }
            return;
          }
        }

        releaseBarrierOnce();
        if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
        const feedback = classifyTradingError(error, { action: 'close-position' });
        runBatched(() => {
          clearOptimisticCloseShield([ticketId]);
          usePositionsState.getState().rollbackOptimisticClose(closeSnapshot);
          const remainingNow = usePositionsState
            .getState()
            .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
          applyImmediateCloseBalanceDelta(-optimisticDelta, {
            remainingOpenPositions: remainingNow.length,
            freedMargin: -freedMargin,
            remainingFloating: computeRemainingOpenFloating(remainingNow),
            remainingEquityFloating: computeRemainingOpenEquityFloating(remainingNow),
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: resolvedLogin,
          });
        });
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, resolvedLogin, {
          bypassInFlight: true,
          ticketIds: [ticketId],
        });
        setCloseError(formatTradingErrorFeedback(feedback));
        Alert.alert(feedback.title, feedback.message);
      })
      .finally(() => {
        releaseBarrierOnce();
        setIsClosing(false);
        releaseActionLock();
      });
  }, [executableQuote, getCurrentCloseAvailability, isClosing, leaveScreen, livePnl, livePrice, position, positionCacheNamespace, releaseActionLock, resolvedLogin, t]);

  // Inactive retained layers skip paint work while another screen is visible.
  if (hosted && !isScreenFocused) {
    return <View style={[styles.root, { backgroundColor: screenBg }]} />;
  }

  // Reusable top bar with safe-area spacer and back arrow.
  const header = (
    <>
      <View style={{ height: insets.top, backgroundColor: screenBg }} />
      <View style={styles.customHeader}>
        <Pressable
          onPress={leaveScreen}
          hitSlop={16}
          style={styles.headerBtn}
          activateOnPressIn
          latencyLabel="closePosition.back"
          unstable_pressDelay={0}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: T.text }]} numberOfLines={1}>{t('Close position')}</Text>
        <View style={styles.headerBtn} />
      </View>
    </>
  );

  // Show a centered loading indicator if the selected position has not finished hydrating yet.
  if (!position) {
    return (
      <View style={[styles.root, { backgroundColor: screenBg, paddingLeft: insets.left, paddingRight: insets.right }]}>
        {header}
        <View style={styles.centered}>
          <ActivityIndicator size="small" color={T.accent} />
        </View>
      </View>
    );
  }

  const isBuy = position.side === 'buy';
  const symbol = position.symbol.replace(/\//g, '');

  return (
    <View style={[styles.root, { backgroundColor: screenBg, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {header}
      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.contentWrap}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
      >
        <Text style={styles.subTitle}>{t('Review and confirm closing order')}</Text>

        {/* Position summary card: ticket number, symbol, BUY/SELL lot badge, entry vs live price, and Floating P/L. */}
        <View style={styles.card}>
          <View style={styles.cardTop}>
            <View style={styles.cardTopLeft}>
              <Text style={styles.ticket}>#{position.id}</Text>
              <Text style={styles.symbol}>{symbol}</Text>
              <Text style={styles.instrument} numberOfLines={1}>{symbolDisplayName(position.symbol)}</Text>
            </View>
            <View style={[styles.sideBadge, isBuy ? styles.sideBadgeBuy : styles.sideBadgeSell]}>
              <Text style={[styles.sideBadgeText, isBuy ? styles.sideTextBuy : styles.sideTextSell]}>
                {position.side.toUpperCase()}
              </Text>
              <Text style={[styles.sideVolume, isBuy ? styles.sideTextBuy : styles.sideTextSell]}>
                {(position.volume || 0).toFixed(2)}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          <MetricRow
            label={t('Open Price')}
            value={formatBackendPrice(
              position.openPrice,
              '--',
              resolveQuoteDisplayDigits(position.symbol, livePrice || position.openPrice, executableQuote?.digits, executableQuote?.point),
            )}
            styles={styles}
            muted
          />
          <MetricRow
            label={t(isBuy ? 'Current Price (Bid)' : 'Current Price (Ask)')}
            value={formatBackendPrice(
              livePrice,
              '--',
              resolveQuoteDisplayDigits(position.symbol, livePrice || position.openPrice, executableQuote?.digits, executableQuote?.point),
            )}
            styles={styles}
          />
          <View style={styles.pnlBlock}>
            <Text style={styles.pnlLabel}>{t('Floating P/L')}</Text>
            <Text style={[styles.pnlValue, livePnl < 0 ? styles.negative : livePnl > 0 ? styles.positive : null]}>
              {fmt.pnl(livePnl)}
            </Text>
          </View>

          {isStaleCloseQuote ? (
            <View style={styles.staleBadge} accessibilityRole="alert">
              <Ionicons name="warning-outline" size={14} color={T.trading.loss} />
              <Text style={styles.staleBadgeText}>
                {t('Delayed quote: displayed P/L is an estimate. Execution fills at the live broker price.')}
              </Text>
            </View>
          ) : null}
        </View>

        {/* Inline feedback banner showing close errors, confirmation text, or stale market-quote warnings. */}
        {closeError || submitted ? (
          <View style={[styles.statusBox, closeError ? styles.statusBoxError : styles.statusBoxSuccess]}>
            <Text style={[styles.statusText, closeError ? styles.statusTextError : styles.statusTextSuccess]}>
              {closeError ?? t('Close order submitted. Position closed successfully.')}
            </Text>
          </View>
        ) : !quoteAvailability.allowed ? (
          <View style={[styles.statusBox, styles.statusBoxError]}>
            <Text style={[styles.statusText, styles.statusTextError]}>
              {t(quoteActionBlockMessage(quoteAvailability))}
            </Text>
          </View>
        ) : null}

        {/* Primary market-close confirmation button (disabled for read-only accounts, stale quotes, or active requests). */}
        <View style={styles.buttonStack}>
          <Pressable
            style={[
              styles.primaryBtn,
              (!investorReadOnly && (isClosing || actionLocked || !quoteAvailability.allowed)) && styles.btnDisabled,
            ]}
            disabled={!investorReadOnly && (isClosing || actionLocked || !quoteAvailability.allowed)}
            onPress={() => { void handleClosePosition(); }}
            activateOnPressIn={false}
            latencyLabel="closePosition.submit"
            latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
            unstable_pressDelay={0}
          >
            {isClosing ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryBtnText}>{t('Close position')}</Text>
            )}
          </Pressable>

        </View>
      </ScrollView>
    </View>
  );
}

// Renders a single left-label / right-value row inside the position details card (such as Open Price or Current Price).
function MetricRow({
  label,
  value,
  styles,
  muted = false,
}: {
  label: string;
  value: string;
  styles: ReturnType<typeof makeStyles>;
  muted?: boolean;
}) {
  return (
    <View style={styles.metricRow}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, muted && styles.metricValueMuted]}>{value}</Text>
    </View>
  );
}

// Theme-aware styles for the Close Position screen header, position summary card, status box, and action buttons.
const makeStyles = (T: ThemeColors, isDark = false) => StyleSheet.create({
  // Screen shell and top navigation header.
  root: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  customHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: isDark ? DIVIDER_DARK : T.borderSubtle,
  },

  headerBtn: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerTitle: {
    flex: 1,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.medium,
    textAlign: 'center',
    letterSpacing: 0.15,
  },

  contentWrap: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingTop: 12 },
  subTitle: {
    color: T.textMuted,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    marginBottom: 12,
    paddingHorizontal: spacing.md,
  },

  // Position details card, side/lot pill, price rows, and highlighted Floating P/L row.
  card: {
    marginHorizontal: spacing.md,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderMedium,
    backgroundColor: isDark ? CARD_DARK : T.glass2,
  },

  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },

  cardTopLeft: { flex: 1, minWidth: 0 },
  ticket: {
    color: T.textMuted,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    marginBottom: 4,
  },

  symbol: {
    color: T.text,
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.2,
  },

  instrument: {
    marginTop: 2,
    color: T.textMuted,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
  },

  sideBadge: {
    alignItems: 'flex-end',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 2,
  },

  sideBadgeBuy: { backgroundColor: 'rgba(37,99,235,0.12)' },
  sideBadgeSell: { backgroundColor: 'rgba(220,38,38,0.12)' },
  sideBadgeText: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },
  sideVolume: { fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] },
  sideTextBuy: { color: T.trading.buy.primary },
  sideTextSell: { color: T.trading.sell.primary },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: isDark ? DIVIDER_DARK : T.borderSubtle,
    marginVertical: 14,
  },

  // Price breakdown rows and live Floating P/L banner inside the card.
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },

  metricLabel: {
    color: T.textMuted,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  metricValue: {
    color: T.text,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },

  metricValueMuted: {
    color: T.textSub,
  },

  pnlBlock: {
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : T.glass1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  pnlLabel: {
    color: T.text,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
  },

  pnlValue: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
    color: T.text,
  },

  negative: { color: T.trading.loss },
  positive: { color: T.trading.profit },

  staleBadge: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(239,68,68,0.34)' : 'rgba(220,38,38,0.24)',
    backgroundColor: T.downGlow,
  },

  staleBadgeText: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 16,
    color: T.trading.loss,
  },

  // Status banners (error/success) and bottom submit button stack.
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

  // Bottom confirmation button stack (red "Close position" button and disabled state).
  buttonStack: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.md,
    gap: 10,
  },

  primaryBtn: {
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    backgroundColor: T.trading.sell.primary,
  },

  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.2,
  },

  secondaryBtn: {
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    backgroundColor: isDark ? CARD_DARK : T.glass1,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderMedium,
  },

  secondaryBtnText: {
    color: T.text,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  btnDisabled: { opacity: 0.55 },
});
