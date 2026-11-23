// =============================================================================
// FILE: src/features/trade/closePositionFlow.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides the two single-position close flows used across the app:
// 1. `closePositionConfirmed`: Waits for the broker API to confirm the close
//    before removing the position (used by chart controls).
// 2. `closePositionImmediately`: Removes the row from the UI immediately for
//    instant tap feedback, confirms with the broker in the background, and
//    restores the row with an alert if the broker rejects the close (used by
//    quick-close actions on the Trade tab).
//
// WORDS USED:
// - Optimistic close: Hiding a position immediately on tap so the UI feels
//   instant, then rolling it back if the server says the close failed.
// - Provenance: A snapshot of the active broker account/session when the action
//   started; prevents late network replies from updating a newly switched account.
// - Mutation barrier: A lock that stops background polling from overwriting
//   local positions while a close request is still in flight.
// - Bid / Ask: A BUY position closes at the Bid price; a SELL closes at Ask.
// =============================================================================

/**
 * Shared "close a single position immediately" flow used by the Trade row's
 * quick-close (X) action.
 *
 * Mirrors ClosePositionScreen.handleClosePosition: the row is removed
 * optimistically for instant feedback, the broker confirmation runs in the
 * background, and the position is restored (with an alert) if the close is
 * rejected. Centralised here so the row and the Close Position screen share
 * the exact same close semantics.
 */
import { Alert } from 'react-native';

import { positionsApi } from '../../api/positions';
import { StaleBrokerSessionError } from '../../api/brokerApi';
import {
  classifyTradingError,
  createFrontendTradingError,
} from '../../api/tradingErrors';
import { appQueryClient } from '../../state/providers/AppProviders';
import { useLiveAccountState } from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { useTradingState } from '../../state/tradingState';
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
import { getAccountSummaryWithMetrics, type AccountSummary } from '../../api/account';
import { getAccountSummaryQueryKey } from '../../query/account';
import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveSessionQuoteActionAvailability,
  type ExecutableQuoteInput,
} from '../../market/quoteIntegrity';
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionProvenance,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionProvenanceCurrent,
} from '../../state/activeBrokerSession';
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import { getLatestLiveSymbolQuotes } from '../../query/websocket';
import { blockInvestorTradeAction } from '../../hooks/useInvestorReadOnlySession';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';
import { resolveBulkCloseFeedback, runBulkClose } from './bulkClose';
import { resolveLivePositionPnl, resolveLivePositionPrice, type QuoteLike } from './livePositionMetrics';
import { bulkModeLabel, filterPositionsForBulk } from './tradeFlow';

// Narrows an ExecutableQuoteInput (whose fields may be `unknown`) into a numeric QuoteLike.
function toLivePnlQuote(quote: ExecutableQuoteInput | null | undefined): QuoteLike {
  if (!quote) return undefined;
  const bid = typeof quote.bid === 'number' && Number.isFinite(quote.bid) ? quote.bid : undefined;
  const ask = typeof quote.ask === 'number' && Number.isFinite(quote.ask) ? quote.ask : undefined;
  if (bid === undefined && ask === undefined) return undefined;
  return {
    ...(quote as Partial<QuoteItem>),
    bid,
    ask,
  };
}

// Immediately settles realized P/L into Balance (and settled Equity/Free Margin when flat)
// across liveAccountState, tradingState, and the cached accountSummary query so closing
// a trade updates Balance live on frame 0 without waiting for a backend poll.
export function applyImmediateCloseBalanceDelta(
  delta: number,
  options: Readonly<{
    remainingOpenPositions?: number;
    cacheNamespace?: string;
    accountLogin?: string | null;
  }> = {},
): void {
  if (!Number.isFinite(delta)) return;

  const isFlat = options.remainingOpenPositions === 0;
  const tradingState = useTradingState.getState();
  const queryKey =
    options.cacheNamespace && options.accountLogin
      ? getAccountSummaryQueryKey(options.cacheNamespace, options.accountLogin)
      : null;
  const cached = queryKey ? appQueryClient.getQueryData<AccountSummary>(queryKey) : undefined;
  const liveState = useLiveAccountState.getState();

  // Resolve the best known real balance & credit across cached REST summary, tradingState,
  // and liveAccountState so closing all trades never starts from a 0 placeholder.
  const candidateBalances = [
    liveState.metricFlags.balance && Number.isFinite(liveState.balance) ? liveState.balance : undefined,
    cached && Number.isFinite(cached.balance) ? cached.balance : undefined,
    tradingState.account && Number.isFinite(tradingState.account.balance) ? tradingState.account.balance : undefined,
  ].filter((v): v is number => v !== undefined);
  const fallbackBalance =
    candidateBalances.find((v) => v !== 0) ?? candidateBalances[0];
  const fallbackCredit =
    (cached && Number.isFinite(cached.credit) ? cached.credit : undefined) ??
    (tradingState.account && Number.isFinite(tradingState.account.credit) ? tradingState.account.credit : undefined) ??
    (Number.isFinite(liveState.credit) ? liveState.credit : undefined);

  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(delta, {
    remainingOpenPositions: options.remainingOpenPositions,
    fallbackBalance,
    fallbackCredit,
  });

  if (tradingState.account || fallbackBalance !== undefined) {
    const baseBalance =
      tradingState.account && Number.isFinite(tradingState.account.balance) &&
      (tradingState.account.balance !== 0 || fallbackBalance === undefined)
        ? tradingState.account.balance
        : fallbackBalance;
    if (baseBalance !== undefined) {
      const nextBalance = Math.round((baseBalance + delta) * 100) / 100;
      const credit =
        tradingState.account && Number.isFinite(tradingState.account.credit)
          ? (tradingState.account.credit ?? 0)
          : (fallbackCredit ?? 0);
      const settledEquity = Math.round((nextBalance + credit) * 100) / 100;
      tradingState.setAccount({
        ...(tradingState.account ?? {}),
        balance: nextBalance,
        ...(isFlat ? {
          floating: 0,
          margin: 0,
          marginLevel: 0,
          equity: settledEquity,
          freeMargin: settledEquity,
        } : {}),
      });
    }
  }

  if (queryKey && cached) {
    const baseBalance =
      Number.isFinite(cached.balance) && (cached.balance !== 0 || fallbackBalance === undefined)
        ? cached.balance
        : fallbackBalance;
    if (baseBalance !== undefined) {
      const nextBalance = Math.round((baseBalance + delta) * 100) / 100;
      const credit = Number.isFinite(cached.credit) ? cached.credit : (fallbackCredit ?? 0);
      const settledEquity = Math.round((nextBalance + credit) * 100) / 100;
      appQueryClient.setQueryData<AccountSummary>(queryKey, {
        ...cached,
        balance: nextBalance,
        ...(isFlat ? {
          profit: 0,
          margin: 0,
          marginLevel: 0,
          equity: settledEquity,
          freeMargin: settledEquity,
        } : {}),
      });
    }
  }
}

// Immediately fetches the authoritative post-close account summary (Balance, Equity, Margin,
// Free Margin) from the backend without waiting for TanStack Query's 2s poll interval or
// being blocked by a stale publication_token.
export function syncAuthoritativeAccountSummaryAfterClose(
  provenance: ReturnType<typeof getActiveBrokerSessionProvenance>,
  accountLogin?: string | null,
): void {
  const login = (accountLogin ?? provenance.identity.accountLogin)?.trim();
  if (!login) return;
  const queryKey = getAccountSummaryQueryKey(provenance.cacheNamespace, login);
  const previous = appQueryClient.getQueryData<AccountSummary>(queryKey);
  void getAccountSummaryWithMetrics(login, previous, { forceAuthoritative: true })
    .then((freshSummary) => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      appQueryClient.setQueryData(queryKey, freshSummary);
    })
    .catch(() => {
      // Best-effort acceleration; query invalidation below remains the fallback.
    });
}

// Picks the best fallback close price (live Bid for BUY, Ask for SELL, then stored prices).
const resolveExecutableClosePrice = (
  position: PositionItem,
  quote: ExecutableQuoteInput | null | undefined,
): number | undefined => {
  const quotePrice = position.side === 'buy' ? quote?.bid : quote?.ask;
  if (typeof quotePrice === 'number' && Number.isFinite(quotePrice) && quotePrice > 0) {
    return quotePrice;
  }

  const currentPrice = Number(position.currentPrice);
  if (Number.isFinite(currentPrice) && currentPrice > 0) {
    return currentPrice;
  }

  const openPrice = Number(position.openPrice);

  return Number.isFinite(openPrice) && openPrice > 0 ? openPrice : undefined;
};

// Closes one position and waits for broker confirmation before recording closure and refreshing caches.
/** Chart controls retain the position while the existing API confirms closure. */
export async function closePositionConfirmed(position: PositionItem, options: Readonly<{
  quote: ExecutableQuoteInput | null | undefined;
}>): Promise<void> {
  // Validate that we have a fresh executable quote, a numeric ticket ID, and a live trading session.
  const availability = resolveSessionQuoteActionAvailability(options.quote, Date.now());
  if (!availability.allowed) throw new Error(quoteActionBlockMessage(availability));
  if (!isValidCloseTicket(position.id)) throw new Error('This position has no valid broker ticket.');
  const capture = captureActiveBrokerSession();
  if (!capture?.credentials.accessToken) throw new Error('Sign in before closing a position.');
  const provenance = getActiveBrokerSessionProvenance(capture.session);
  const fallbackClosePrice = resolveExecutableClosePrice(position, options.quote);

  // Hold the mutation barrier while closing so background position refreshes wait until this completes.
  const release = beginProtectedPositionsMutation();
  try {
    const response = await positionsApi.closePosition(position.id);

    // Ignore the response if the user switched accounts or logged out while waiting.
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    const state = usePositionsState.getState();
    state.recordClosedPosition(position, {
      closePrice: response?.price_close ?? response?.price ?? fallbackClosePrice,
      profit: response?.profit,
      closeTimeSeconds: response?.time,
      accountLogin: provenance.identity.accountLogin,
    });

    state.finishOptimisticClose(position.id);
    const remainingOpenPositions = usePositionsState
      .getState()
      .positions.filter((item) => isRenderablePositionSymbol(item.symbol)).length;
    const confirmedProfit = typeof response?.profit === 'number' && Number.isFinite(response.profit)
      ? response.profit + (Number.isFinite(position.swap) ? position.swap : 0) + (Number.isFinite(position.commission) ? (position.commission ?? 0) : 0)
      : resolveLivePositionPnl(position, toLivePnlQuote(options.quote));
    applyImmediateCloseBalanceDelta(confirmedProfit, {
      remainingOpenPositions,
      cacheNamespace: provenance.cacheNamespace,
      accountLogin: provenance.identity.accountLogin,
    });
    syncAuthoritativeAccountSummaryAfterClose(provenance, provenance.identity.accountLogin);

    // Invalidate related query caches now, and once more after a short delay for settled history rows.
    void invalidateSessionQueryRoots(appQueryClient, provenance.cacheNamespace, CLOSE_INVALIDATION_KEYS);
    globalThis.setTimeout?.(() => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      void invalidateSessionQueryRoots(appQueryClient, provenance.cacheNamespace, CLOSE_INVALIDATION_KEYS);
    }, 1200);
  } finally { release(); }
}

// Ensures the broker ticket identifier is a positive integer or a digits-only numeric string.
function isValidCloseTicket(value: unknown): value is string | number {
  return typeof value === 'number'
    ? Number.isInteger(value) && value > 0
    : typeof value === 'string' && /^\d+$/.test(value.trim());
}

// Caches that must refresh once a position actually closes so the History tab
// and account figures reflect the new state.
const CLOSE_INVALIDATION_KEYS = [
  'positionHistory',
  'accountDeals',
  'deals',
  'positions',
  'ordersByLogin',
  'accountSummary',
  'transactions',
];

/**
 * Closes a single open position right away without opening the Close Position
 * screen. Fire-and-forget: returns synchronously after the optimistic removal;
 * server confirmation and any rollback happen in the background.
 */
export function closePositionImmediately(
  position: PositionItem,
  options: Readonly<{
    quote: ExecutableQuoteInput | null | undefined;
    resolvedLogin?: string | null;
  }>,
): void {
  // Prompt demo users to authenticate first if this trade action requires an account sign-in.
  if (requestOrrnnDemoTradeAuth({
    kind: 'position-action',
    symbol: position.symbol,
    action: 'close',
  })) {
    return;
  }

  // Logged in with an investor (read-only) password: show the centered "User Password Required" popup.
  if (blockInvestorTradeAction()) {
    return;
  }

  // Block closing if market quotes are missing or stale so we do not submit blind.
  const quoteAvailability = resolveSessionQuoteActionAvailability(options.quote, Date.now());
  if (!quoteAvailability.allowed) {
    recordBlockedPriceAction('close_position_flow', quoteAvailability);
    const feedback = createFrontendTradingError(
      'Market Data Unavailable',
      quoteActionBlockMessage(quoteAvailability),
    );

    Alert.alert(feedback.title, feedback.message);

    return;
  }

  // Confirm the position already has a broker-assigned numeric ticket before sending a close request.
  const ticketId = position.id;
  if (!isValidCloseTicket(ticketId)) {
    const feedback = createFrontendTradingError(
      'Position Error',
      'The position ticket is still loading. Try again in a moment.',
    );

    Alert.alert(feedback.title, feedback.message);
    return;
  }

  // Confirm the local broker session still has an access token before mutating.
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture?.credentials.accessToken) {
    const feedback = createFrontendTradingError(
      'Authentication Error',
      'The app does not have a valid local trading session. Log in again before closing a position.',
    );

    Alert.alert(feedback.title, feedback.message);
    return;
  }

  const actionProvenance = getActiveBrokerSessionProvenance(sessionCapture.session);

  // Remove the row instantly; restore it if the broker rejects the close.
  const closeSnapshot = { ...position };
  const fallbackClosePrice = resolveExecutableClosePrice(position, options.quote);
  const estimatedRealizedPnl = resolveLivePositionPnl(closeSnapshot, toLivePnlQuote(options.quote));
  const effectiveLogin = options.resolvedLogin ?? actionProvenance.identity.accountLogin;
  const initialState = usePositionsState.getState();
  initialState.recordClosedPosition(closeSnapshot, {
    closePrice: fallbackClosePrice,
    profit: Number.isFinite(estimatedRealizedPnl) ? estimatedRealizedPnl : undefined,
    accountLogin: effectiveLogin,
  });

  initialState.beginOptimisticClose(ticketId);
  const remainingAfterOptimisticClose = usePositionsState
    .getState()
    .positions.filter((item) => isRenderablePositionSymbol(item.symbol)).length;
  applyImmediateCloseBalanceDelta(estimatedRealizedPnl, {
    remainingOpenPositions: remainingAfterOptimisticClose,
    cacheNamespace: actionProvenance.cacheNamespace,
    accountLogin: effectiveLogin,
  });

  // Send the actual broker close request in the background and reconcile success or failure.
  void positionsApi
    .closePosition(ticketId)
    .then((response) => {
      if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
      const state = usePositionsState.getState();
      state.recordClosedPosition(closeSnapshot, {
        closePrice: response?.price_close ?? response?.price ?? fallbackClosePrice,
        profit: response?.profit,
        closeTimeSeconds: response?.time,
        accountLogin: effectiveLogin,
      });

      state.finishOptimisticClose(ticketId);

      // Reconcile any penny delta between estimated and broker-reported profit immediately,
      // then fetch the authoritative settled account balance/equity/margin straight from backend.
      if (typeof response?.profit === 'number' && Number.isFinite(response.profit)) {
        const brokerSettledPnl =
          response.profit +
          (Number.isFinite(closeSnapshot.swap) ? closeSnapshot.swap : 0) +
          (Number.isFinite(closeSnapshot.commission) ? (closeSnapshot.commission ?? 0) : 0);
        const reconciliationDelta = brokerSettledPnl - (Number.isFinite(estimatedRealizedPnl) ? estimatedRealizedPnl : 0);
        if (Math.abs(reconciliationDelta) >= 0.005) {
          const remainingNow = usePositionsState
            .getState()
            .positions.filter((item) => isRenderablePositionSymbol(item.symbol)).length;
          applyImmediateCloseBalanceDelta(reconciliationDelta, {
            remainingOpenPositions: remainingNow,
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: effectiveLogin,
          });
        }
      }
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin);

      // Refresh account/history query caches immediately and again after a brief settlement delay.
      void invalidateSessionQueryRoots(
        appQueryClient,
        actionProvenance.cacheNamespace,
        CLOSE_INVALIDATION_KEYS,
      );

      setTimeout(() => {
        if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin);
        void invalidateSessionQueryRoots(
          appQueryClient,
          actionProvenance.cacheNamespace,
          CLOSE_INVALIDATION_KEYS,
        );
      }, 1200);

      if (options.resolvedLogin) {
        void state.refreshPositions(options.resolvedLogin);
      }
    })
    .catch((error: unknown) => {
      // On broker rejection, put the position back into the open list and revert optimistic balance delta.
      if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
      const feedback = classifyTradingError(error, { action: 'close-position' });
      usePositionsState.getState().rollbackOptimisticClose(closeSnapshot);
      const remainingAfterRollback = usePositionsState
        .getState()
        .positions.filter((item) => isRenderablePositionSymbol(item.symbol)).length;
      applyImmediateCloseBalanceDelta(-(Number.isFinite(estimatedRealizedPnl) ? estimatedRealizedPnl : 0), {
        remainingOpenPositions: remainingAfterRollback,
        cacheNamespace: actionProvenance.cacheNamespace,
        accountLogin: effectiveLogin,
      });
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin);
      Alert.alert(feedback.title, feedback.message);
    });
}

export type DirectBulkCloseMode = 'all' | 'profitable' | 'losing' | 'buy' | 'sell';

// Prevents overlapping direct bulk-close batches from firing twice on double tap.
let directBulkCloseInFlight = false;
let pendingBulkCloseInvalidationTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Executes a bulk close (`Close All`, `Close Profitable`, `Close Losing`,
 * `Close Buy`, `Close Sell`) directly in-place on the Trade screen without
 * redirecting to BulkOperationScreen. Uses the exact same optimistic removal,
 * quote integrity checks, investor read-only guard, session-ownership fencing,
 * and sequential `runBulkClose` rollback semantics as BulkOperationScreen.
 */
export function closeBulkPositionsImmediately(
  mode: DirectBulkCloseMode,
  options: Readonly<{
    quotes?: Record<string, Partial<QuoteItem> | undefined>;
    resolvedLogin?: string | null;
    translate?: (key: string) => string;
  }> = {},
): void {
  const t = options.translate ?? ((key: string) => key);

  // Guard 1: Prompt demo authentication first before touching quotes or APIs.
  if (requestOrrnnDemoTradeAuth({ kind: 'bulk-action', bulkMode: mode })) {
    return;
  }

  // Guard 2: Block investor read-only sessions cleanly before any API call.
  if (blockInvestorTradeAction(t)) {
    return;
  }

  if (directBulkCloseInFlight) {
    return;
  }

  const allPositions = usePositionsState
    .getState()
    .positions.filter((position) => isRenderablePositionSymbol(position.symbol));
  if (allPositions.length === 0) {
    return;
  }

  const allSymbols = Array.from(new Set(allPositions.map((position) => position.symbol)));
  const liveQuotes = options.quotes ?? getLatestLiveSymbolQuotes(allSymbols);
  const affectedPositions = filterPositionsForBulk(allPositions, mode, liveQuotes);

  if (affectedPositions.length === 0) {
    Alert.alert(t(bulkModeLabel(mode)), t('No matching open positions to close.'));
    return;
  }

  // Guard 3: Refuse blind execution if any affected symbol lacks a fresh executable quote.
  const now = Date.now();
  for (const position of affectedPositions) {
    const availability = resolveSessionQuoteActionAvailability(liveQuotes[position.symbol], now);
    if (!availability.allowed) {
      recordBlockedPriceAction('bulk_position_operation', availability);
      const feedback = createFrontendTradingError(
        t('Market Data Unavailable'),
        t(quoteActionBlockMessage(availability)),
      );
      Alert.alert(feedback.title, feedback.message);
      return;
    }
  }

  // Guard 4: Require an active authenticated broker session with a valid token.
  const sessionCapture = captureActiveBrokerSession();
  const actionProvenance = captureActiveBrokerSessionProvenance();
  if (!sessionCapture?.credentials.accessToken || !actionProvenance) {
    const feedback = createFrontendTradingError(
      t('Authentication Error'),
      t('The app does not have a valid local trading session. Log in again before closing positions.'),
    );
    Alert.alert(feedback.title, feedback.message);
    return;
  }

  directBulkCloseInFlight = true;

  // Step 1: Optimistically remove every matched position in one atomic store update
  // so both the Trade tab and Chart WebView remove all closed lines simultaneously.
  const snapshots = affectedPositions.map((position) => ({ ...position }));
  const loginString = options.resolvedLogin ?? actionProvenance.identity.accountLogin;
  const initialState = usePositionsState.getState();
  const estimatedPnlByTicket = new Map<string, number>();
  let totalEstimatedBatchPnl = 0;
  initialState.beginOptimisticCloseBatch(
    snapshots.map((position) => {
      const symbolQuote = liveQuotes[position.symbol];
      const liveClosePrice = resolveLivePositionPrice(position, symbolQuote);
      const liveClosePnl = resolveLivePositionPnl(position, symbolQuote);
      const safePnl = Number.isFinite(liveClosePnl) ? liveClosePnl : 0;
      estimatedPnlByTicket.set(String(position.id), safePnl);
      totalEstimatedBatchPnl += safePnl;
      return {
        position,
        details: {
          closePrice: Number.isFinite(liveClosePrice) && liveClosePrice > 0 ? liveClosePrice : undefined,
          profit: Number.isFinite(liveClosePnl) ? liveClosePnl : undefined,
          accountLogin: loginString,
        },
      };
    }),
  );

  // Immediately reflect the closed batch's realized P/L into Balance (and settled Equity/Free Margin if flat).
  const remainingAfterBatchClose = usePositionsState
    .getState()
    .positions.filter((item) => isRenderablePositionSymbol(item.symbol)).length;
  applyImmediateCloseBalanceDelta(totalEstimatedBatchPnl, {
    remainingOpenPositions: remainingAfterBatchClose,
    cacheNamespace: actionProvenance.cacheNamespace,
    accountLogin: loginString,
  });

  // Step 2: Hold the positions mutation barrier while closing so BrokerRealtimeService
  // and background polls coalesce instead of firing overlapping 7-9s history/account storms
  // right as the user switches to the Chart tab.
  const releaseBulkMutationBarrier = beginProtectedPositionsMutation();

  // Step 3: Run sequential close requests in the background with strict account fencing & rollback.
  void runBulkClose(
    snapshots,
    (position) => positionsApi.closePosition(position.id),
    {
      assertCurrent: () => {
        if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) {
          throw new StaleBrokerSessionError();
        }
      },
    },
  )
    .then((summary) => {
      if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) {
        return;
      }

      const latest = usePositionsState.getState();
      const fulfilledIds: (string | number)[] = [];
      const failedSnapshots: PositionItem[] = [];
      summary.results.forEach((result, index) => {
        const snapshot = snapshots[index];
        if (result.status === 'fulfilled') {
          fulfilledIds.push(snapshot.id);
        } else {
          failedSnapshots.push(snapshot);
        }
      });

      // Confirm all closed tickets in one zero-re-render pass instead of N separate store updates.
      if (fulfilledIds.length > 0) {
        latest.finishOptimisticCloseBatch(fulfilledIds);
      }
      let rollbackPnlDelta = 0;
      for (const failedSnapshot of failedSnapshots) {
        latest.rollbackOptimisticClose(failedSnapshot);
        rollbackPnlDelta -= estimatedPnlByTicket.get(String(failedSnapshot.id)) ?? 0;
      }
      if (Math.abs(rollbackPnlDelta) >= 0.005) {
        const remainingNow = usePositionsState
          .getState()
          .positions.filter((item) => isRenderablePositionSymbol(item.symbol)).length;
        applyImmediateCloseBalanceDelta(rollbackPnlDelta, {
          remainingOpenPositions: remainingNow,
          cacheNamespace: actionProvenance.cacheNamespace,
          accountLogin: loginString,
        });
      }

      // Immediately sync the exact broker-settled Balance/Equity/Free Margin from backend.
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, loginString);

      // Coalesce into one single settled query refresh instead of firing two back-to-back 7-query storms.
      if (pendingBulkCloseInvalidationTimer) {
        clearTimeout(pendingBulkCloseInvalidationTimer);
      }
      pendingBulkCloseInvalidationTimer = setTimeout(() => {
        pendingBulkCloseInvalidationTimer = null;
        if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) return;
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, loginString);
        void invalidateSessionQueryRoots(
          appQueryClient,
          actionProvenance.cacheNamespace,
          CLOSE_INVALIDATION_KEYS,
        );
        if (loginString) {
          void usePositionsState.getState().refreshPositions(loginString);
        }
      }, 450);

      const feedback = resolveBulkCloseFeedback(summary);
      if (feedback) {
        Alert.alert(t(feedback.title), t(feedback.message));
      }
    })
    .finally(() => {
      releaseBulkMutationBarrier();
      directBulkCloseInFlight = false;
    });
}
