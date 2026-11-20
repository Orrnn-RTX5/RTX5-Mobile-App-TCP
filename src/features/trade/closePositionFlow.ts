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
import { usePositionsState } from '../../state/positionsState';
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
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
import { resolveLivePositionPnl, resolveLivePositionPrice } from './livePositionMetrics';
import { bulkModeLabel, filterPositionsForBulk } from './tradeFlow';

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
  const initialState = usePositionsState.getState();
  initialState.recordClosedPosition(closeSnapshot, {
    closePrice: fallbackClosePrice,
    accountLogin: options.resolvedLogin ?? actionProvenance.identity.accountLogin,
  });

  initialState.beginOptimisticClose(ticketId);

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
        accountLogin: options.resolvedLogin ?? actionProvenance.identity.accountLogin,
      });

      state.finishOptimisticClose(ticketId);

      // Refresh account/history query caches immediately and again after a brief settlement delay.
      void invalidateSessionQueryRoots(
        appQueryClient,
        actionProvenance.cacheNamespace,
        CLOSE_INVALIDATION_KEYS,
      );

      setTimeout(() => {
        if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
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
      // On broker rejection, put the position back into the open list and alert the trader.
      if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
      const feedback = classifyTradingError(error, { action: 'close-position' });
      usePositionsState.getState().rollbackOptimisticClose(closeSnapshot);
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
  initialState.beginOptimisticCloseBatch(
    snapshots.map((position) => {
      const symbolQuote = liveQuotes[position.symbol];
      const liveClosePrice = resolveLivePositionPrice(position, symbolQuote);
      const liveClosePnl = resolveLivePositionPnl(position, symbolQuote);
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
      for (const failedSnapshot of failedSnapshots) {
        latest.rollbackOptimisticClose(failedSnapshot);
      }

      // Coalesce into one single settled query refresh instead of firing two back-to-back 7-query storms.
      if (pendingBulkCloseInvalidationTimer) {
        clearTimeout(pendingBulkCloseInvalidationTimer);
      }
      pendingBulkCloseInvalidationTimer = setTimeout(() => {
        pendingBulkCloseInvalidationTimer = null;
        if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) return;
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
