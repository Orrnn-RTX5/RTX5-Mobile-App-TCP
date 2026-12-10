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
import { Alert, unstable_batchedUpdates } from 'react-native';

import { positionsApi, type ClosePositionResponse } from '../../api/positions';
import { StaleBrokerSessionError } from '../../api/brokerApi';
import {
  classifyTradingError,
  createFrontendTradingError,
} from '../../api/tradingErrors';
import { appQueryClient } from '../../state/providers/AppProviders';
import { clearOptimisticCloseShield, useLiveAccountState } from '../../state/liveAccountState';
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
import {
  assertLiveOrdersAllowed,
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../bar-replay/liveOrderGuard';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';
import { resolveBulkCloseFeedback, runBulkClose } from './bulkClose';
import {
  resolveLivePositionMargin,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
  sumLivePositionPnl,
  type QuoteLike,
} from './livePositionMetrics';
import { bulkModeLabel, filterPositionsForBulk } from './tradeFlow';

// Runs multiple store/cache mutations in one React render commit when React Native batching is present.
const runBatchedUpdates = (fn: () => void): void => {
  if (typeof unstable_batchedUpdates === 'function') {
    unstable_batchedUpdates(fn);
  } else {
    fn();
  }
};

const roundMoney2 = (value: number): number => Math.round(value * 100) / 100;

const CLOSE_TIMEOUT_VERIFY_OPEN_TICKETS_MS = 8_000;

const isLowBandwidthNetworkSafe = (): boolean => {
  try {
    // Lazy require keeps VM-sandboxed unit tests isolated while Metro statically bundles the module.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../utils/networkQuality') as { isLowBandwidthNetwork?: () => boolean };
    return Boolean(mod?.isLowBandwidthNetwork?.());
  } catch {
    return false;
  }
};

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
  const status =
    typeof record.status === 'number'
      ? record.status
      : typeof record.statusCode === 'number'
        ? record.statusCode
        : typeof record.response?.status === 'number'
          ? record.response.status
          : undefined;
  if (status === 504) return true;
  return typeof record.message === 'string' && /timed out|timeout|\b504\b/i.test(record.message);
};

async function verifyTicketAlreadyClosedOnBroker(
  accountLogin: string | null | undefined,
  ticketId: string | number,
): Promise<boolean> {
  if (typeof positionsApi.getPositions !== 'function') return false;
  const numericLogin = Number(accountLogin);
  if (!Number.isSafeInteger(numericLogin) || numericLogin <= 0) return false;

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  try {
    const openPositionsPromise = positionsApi.getPositions(numericLogin);
    openPositionsPromise.catch(() => undefined);
    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutHandle = setTimeout(() => resolve(null), CLOSE_TIMEOUT_VERIFY_OPEN_TICKETS_MS);
    });
    const openPositions = await Promise.race([openPositionsPromise, timeoutPromise]);
    if (!Array.isArray(openPositions)) return false;

    const targetTicket = String(ticketId).trim();
    const stillOpen = openPositions.some((row) => {
      const record = row as unknown as Record<string, unknown>;
      const rowTicket = record?.ticket ?? record?.id ?? record?.position_ticket;
      return rowTicket !== undefined && rowTicket !== null && String(rowTicket).trim() === targetTicket;
    });
    return !stillOpen;
  } catch {
    return false;
  } finally {
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle);
    }
  }
}

// Resolves the best available account leverage for estimating freed margin on an optimistic close.
export function resolveCurrentAccountLeverage(
  cacheNamespace?: string,
  accountLogin?: string | null,
): number {
  const queryKey =
    cacheNamespace && accountLogin
      ? getAccountSummaryQueryKey(cacheNamespace, accountLogin)
      : null;
  const cached = queryKey ? appQueryClient.getQueryData<AccountSummary>(queryKey) : undefined;
  const tradingAccount = useTradingState.getState().account as { leverage?: number } | null | undefined;
  const liveState = useLiveAccountState.getState();

  const candidates = [cached?.leverage, tradingAccount?.leverage, liveState.leverage];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return candidate;
    }
  }

  return 100;
}

// Computes exact remaining floating P/L across currently open positions using live quotes.
export function computeRemainingOpenFloating(
  remainingPositions: PositionItem[],
  quotesOverride?: Record<string, Partial<QuoteItem> | undefined>,
): number {
  if (remainingPositions.length === 0) return 0;
  const remainingSymbols = Array.from(new Set(remainingPositions.map((item) => item.symbol)));
  const latestQuotes = getLatestLiveSymbolQuotes(remainingSymbols);
  const mergedQuotes = quotesOverride ? { ...latestQuotes, ...quotesOverride } : latestQuotes;

  return sumLivePositionPnl(remainingPositions, mergedQuotes);
}

// Separates gross trade profit from swap & commission so closed-position/deal rows never double-count costs.
export function splitGrossTradeProfit(
  position: Pick<PositionItem, 'swap' | 'commission'>,
  estimatedNetPnl: number,
): Readonly<{ grossProfit: number | undefined; swap: number; commission: number }> {
  const swap = Number.isFinite(position.swap) ? position.swap : 0;
  const commission = Number.isFinite(position.commission) ? (position.commission ?? 0) : 0;
  const grossProfit = Number.isFinite(estimatedNetPnl)
    ? estimatedNetPnl - swap - commission
    : undefined;

  return { grossProfit, swap, commission };
}

// Extracts normalized close price, gross profit, costs, tickets, and settled net P/L from a broker close response.
export function extractConfirmedCloseMetrics(
  snapshot: PositionItem,
  response: ClosePositionResponse | null | undefined,
  fallbackClosePrice: number | undefined,
): Readonly<{
  closePrice: number | undefined;
  grossProfit: number | undefined;
  swap: number;
  commission: number;
  fee: number;
  settledNetPnl: number | undefined;
  closeTimeSeconds: number | undefined;
  dealTicket: number | string | undefined;
  orderTicket: number | string | undefined;
}> {
  const swap =
    typeof response?.swap === 'number' && Number.isFinite(response.swap)
      ? response.swap
      : (Number.isFinite(snapshot.swap) ? snapshot.swap : 0);
  const commission =
    typeof response?.commission === 'number' && Number.isFinite(response.commission)
      ? response.commission
      : (Number.isFinite(snapshot.commission) ? (snapshot.commission ?? 0) : 0);
  const fee =
    typeof response?.fee === 'number' && Number.isFinite(response.fee)
      ? response.fee
      : 0;
  const grossProfit =
    typeof response?.profit === 'number' && Number.isFinite(response.profit)
      ? response.profit
      : undefined;
  const settledNetPnl =
    grossProfit !== undefined ? grossProfit + swap + commission + fee : undefined;
  const closePrice =
    (typeof response?.price_close === 'number' && Number.isFinite(response.price_close) && response.price_close > 0
      ? response.price_close
      : undefined) ??
    (typeof response?.price === 'number' && Number.isFinite(response.price) && response.price > 0
      ? response.price
      : undefined) ??
    fallbackClosePrice;

  return {
    closePrice,
    grossProfit,
    swap,
    commission,
    fee,
    settledNetPnl,
    closeTimeSeconds: response?.time,
    dealTicket: response?.deal_ticket,
    orderTicket: response?.order_ticket,
  };
}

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

// Immediately settles realized P/L, freed margin, and remaining floating P/L into Balance,
// Equity, Margin, Free Margin, Margin Level, and Floating P/L across liveAccountState,
// tradingState, and the cached accountSummary query in one batched frame at 0ms.
export function applyImmediateCloseBalanceDelta(
  delta: number,
  options: Readonly<{
    remainingOpenPositions?: number;
    freedMargin?: number;
    remainingFloating?: number;
    ticketIds?: readonly (string | number)[];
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

  const freedMargin =
    typeof options.freedMargin === 'number' && Number.isFinite(options.freedMargin) && options.freedMargin !== 0
      ? options.freedMargin
      : 0;
  const hasExplicitRemainingFloating =
    typeof options.remainingFloating === 'number' && Number.isFinite(options.remainingFloating);

  runBatchedUpdates(() => {
    useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(delta, {
      remainingOpenPositions: options.remainingOpenPositions,
      fallbackBalance,
      fallbackCredit,
      freedMargin: options.freedMargin,
      remainingFloating: options.remainingFloating,
      ticketIds: options.ticketIds,
    });

    if (tradingState.account || fallbackBalance !== undefined) {
      const baseBalance =
        tradingState.account && Number.isFinite(tradingState.account.balance) &&
        (tradingState.account.balance !== 0 || fallbackBalance === undefined)
          ? tradingState.account.balance
          : fallbackBalance;
      if (baseBalance !== undefined) {
        const nextBalance = roundMoney2(baseBalance + delta);
        const credit =
          tradingState.account && Number.isFinite(tradingState.account.credit)
            ? (tradingState.account.credit ?? 0)
            : (fallbackCredit ?? 0);
        const currentMargin =
          tradingState.account && Number.isFinite(tradingState.account.margin) && tradingState.account.margin > 0
            ? tradingState.account.margin
            : (Number.isFinite(liveState.margin) && liveState.margin > 0 ? liveState.margin : 0);
        const nextMargin = isFlat
          ? 0
          : freedMargin !== 0
            ? Math.max(0, roundMoney2(currentMargin - freedMargin))
            : currentMargin;
        const currentFloating =
          tradingState.account && Number.isFinite(tradingState.account.floating)
            ? tradingState.account.floating
            : (Number.isFinite(liveState.floating) ? liveState.floating : 0);
        const nextFloating = isFlat
          ? 0
          : hasExplicitRemainingFloating
            ? roundMoney2(options.remainingFloating!)
            : currentFloating;
        const nextEquity = roundMoney2(nextBalance + credit + nextFloating);
        const nextFreeMargin = roundMoney2(nextEquity - nextMargin);
        const currentMarginLevel =
          tradingState.account && Number.isFinite(tradingState.account.marginLevel)
            ? tradingState.account.marginLevel
            : liveState.margin_level;
        const nextMarginLevel =
          nextMargin > 0 && (currentMarginLevel > 0 || liveState.metricFlags.margin_level)
            ? roundMoney2((nextEquity / nextMargin) * 100)
            : 0;

        tradingState.setAccount({
          ...(tradingState.account ?? {}),
          balance: nextBalance,
          floating: nextFloating,
          margin: nextMargin,
          marginLevel: nextMarginLevel,
          equity: nextEquity,
          freeMargin: nextFreeMargin,
        });
      }
    }

    if (queryKey) {
      const baseSummary: AccountSummary | undefined = cached ?? (
        fallbackBalance !== undefined
          ? {
              balance: fallbackBalance,
              credit: fallbackCredit ?? 0,
              profit: Number.isFinite(liveState.floating) ? liveState.floating : 0,
              equity: Number.isFinite(liveState.equity) ? liveState.equity : fallbackBalance + (fallbackCredit ?? 0),
              margin: Number.isFinite(liveState.margin) ? liveState.margin : 0,
              freeMargin: Number.isFinite(liveState.margin_free) ? liveState.margin_free : fallbackBalance + (fallbackCredit ?? 0),
              marginLevel: Number.isFinite(liveState.margin_level) ? liveState.margin_level : 0,
              totalSwap: 0,
              leverage: Number.isFinite(liveState.leverage) && liveState.leverage ? liveState.leverage : 100,
              currency: liveState.currency || tradingState.account?.currency || 'USD',
              ...(liveState.currency_digits !== undefined ? { currencyDigits: liveState.currency_digits } : {}),
              staleMetrics: [],
            }
          : undefined
      );

      if (baseSummary) {
        const baseBalance =
          Number.isFinite(baseSummary.balance) && (baseSummary.balance !== 0 || fallbackBalance === undefined)
            ? baseSummary.balance
            : fallbackBalance;
        if (baseBalance !== undefined) {
          const nextBalance = roundMoney2(baseBalance + delta);
          const credit = Number.isFinite(baseSummary.credit) ? baseSummary.credit : (fallbackCredit ?? 0);
          const currentMargin = Number.isFinite(baseSummary.margin) && baseSummary.margin > 0 ? baseSummary.margin : 0;
          const nextMargin = isFlat
            ? 0
            : freedMargin !== 0
              ? Math.max(0, roundMoney2(currentMargin - freedMargin))
              : currentMargin;
          const currentFloating = Number.isFinite(baseSummary.profit) ? baseSummary.profit : 0;
          const nextFloating = isFlat
            ? 0
            : hasExplicitRemainingFloating
              ? roundMoney2(options.remainingFloating!)
              : currentFloating;
          const nextEquity = roundMoney2(nextBalance + credit + nextFloating);
          const nextFreeMargin = roundMoney2(nextEquity - nextMargin);
          const nextMarginLevel =
            nextMargin > 0 && (baseSummary.marginLevel > 0 || liveState.metricFlags.margin_level)
              ? roundMoney2((nextEquity / nextMargin) * 100)
              : 0;

          appQueryClient.setQueryData<AccountSummary>(queryKey, {
            ...baseSummary,
            balance: nextBalance,
            profit: nextFloating,
            margin: nextMargin,
            marginLevel: nextMarginLevel,
            equity: nextEquity,
            freeMargin: nextFreeMargin,
            staleMetrics: [],
          });
        }
      }
    }
  });
}

// Immediately fetches the authoritative post-close account summary (Balance, Equity, Margin,
// Free Margin) from the backend bypassing any in-flight pre-close poll or stale publication_token.
export function syncAuthoritativeAccountSummaryAfterClose(
  provenance: ReturnType<typeof getActiveBrokerSessionProvenance>,
  accountLogin?: string | null,
  options: Readonly<{
    bypassInFlight?: boolean;
    ticketIds?: readonly (string | number)[];
  }> = {},
): void {
  const login = (accountLogin ?? provenance.identity.accountLogin)?.trim();
  if (!login) return;
  const queryKey = getAccountSummaryQueryKey(provenance.cacheNamespace, login);
  const previous = appQueryClient.getQueryData<AccountSummary>(queryKey);
  void getAccountSummaryWithMetrics(login, previous, {
    forceAuthoritative: true,
    bypassInFlight: options.bypassInFlight ?? true,
  })
    .then((freshSummary) => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      appQueryClient.setQueryData(queryKey, freshSummary);
      if (options.ticketIds && options.ticketIds.length > 0) {
        clearOptimisticCloseShield(options.ticketIds);
      }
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
  assertLiveOrdersAllowed('ui:closePositionConfirmed');
  // Validate that we have a fresh executable quote, a numeric ticket ID, and a live trading session.
  const availability = resolveSessionQuoteActionAvailability(options.quote, Date.now());
  if (!availability.allowed) throw new Error(quoteActionBlockMessage(availability));
  if (!isValidCloseTicket(position.id)) throw new Error('This position has no valid broker ticket.');
  const capture = captureActiveBrokerSession();
  if (!capture?.credentials.accessToken) throw new Error('Sign in before closing a position.');
  const provenance = getActiveBrokerSessionProvenance(capture.session);
  const livePnlQuote = toLivePnlQuote(options.quote);
  const fallbackClosePrice = resolveExecutableClosePrice(position, options.quote);
  const leverage = resolveCurrentAccountLeverage(provenance.cacheNamespace, provenance.identity.accountLogin);
  const freedMargin = resolveLivePositionMargin(position, livePnlQuote, leverage);

  // Hold the mutation barrier while closing so background position refreshes wait until this completes.
  const release = beginProtectedPositionsMutation();
  let barrierReleased = false;
  const releaseBarrierOnce = () => {
    if (!barrierReleased) {
      barrierReleased = true;
      release();
    }
  };
  try {
    const response = await positionsApi.closePosition(position.id);

    // Ignore the response if the user switched accounts or logged out while waiting.
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    const confirmed = extractConfirmedCloseMetrics(position, response, fallbackClosePrice);
    const fallbackNetPnl = resolveLivePositionPnl(position, livePnlQuote);
    const { grossProfit: fallbackGrossProfit } = splitGrossTradeProfit(position, fallbackNetPnl);
    const confirmedNetPnl = confirmed.settledNetPnl ?? fallbackNetPnl;

    runBatchedUpdates(() => {
      const state = usePositionsState.getState();
      state.recordClosedPosition(position, {
        closePrice: confirmed.closePrice,
        profit: confirmed.grossProfit ?? fallbackGrossProfit,
        swap: confirmed.swap,
        commission: confirmed.commission,
        fee: confirmed.fee,
        dealTicket: confirmed.dealTicket,
        orderTicket: confirmed.orderTicket,
        closeTimeSeconds: confirmed.closeTimeSeconds,
        accountLogin: provenance.identity.accountLogin,
      });

      state.finishOptimisticClose(position.id);
      const remainingPositions = usePositionsState
        .getState()
        .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
      const remainingFloating = computeRemainingOpenFloating(remainingPositions);
      applyImmediateCloseBalanceDelta(confirmedNetPnl, {
        remainingOpenPositions: remainingPositions.length,
        freedMargin,
        remainingFloating,
        ticketIds: [position.id],
        cacheNamespace: provenance.cacheNamespace,
        accountLogin: provenance.identity.accountLogin,
      });
    });

    releaseBarrierOnce();
    syncAuthoritativeAccountSummaryAfterClose(provenance, provenance.identity.accountLogin, {
      bypassInFlight: true,
      ticketIds: [position.id],
    });

    // Invalidate related query caches now, and once more after a short delay for settled history rows.
    void invalidateSessionQueryRoots(appQueryClient, provenance.cacheNamespace, CLOSE_INVALIDATION_KEYS);
    globalThis.setTimeout?.(() => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      void invalidateSessionQueryRoots(appQueryClient, provenance.cacheNamespace, CLOSE_INVALIDATION_KEYS);
    }, 1200);
  } finally { releaseBarrierOnce(); }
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
const CLOSE_FAST_INVALIDATION_KEYS = ['positions', 'accountSummary'];
const CLOSE_HISTORY_INVALIDATION_KEYS = ['positionHistory', 'accountDeals', 'deals', 'ordersByLogin', 'transactions'];
let pendingSingleCloseHistoryInvalidationTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleCoalescedSingleCloseHistoryInvalidation(provenance: ReturnType<typeof getActiveBrokerSessionProvenance>, delayMs = 500): void {
  if (pendingSingleCloseHistoryInvalidationTimer) {
    clearTimeout(pendingSingleCloseHistoryInvalidationTimer);
  }
  pendingSingleCloseHistoryInvalidationTimer = setTimeout(() => {
    pendingSingleCloseHistoryInvalidationTimer = null;
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    void invalidateSessionQueryRoots(appQueryClient, provenance.cacheNamespace, CLOSE_HISTORY_INVALIDATION_KEYS);
  }, delayMs);
}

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

  // Block live closes while Bar Replay is active (before any optimistic state mutation).
  if (isLiveTradingBlockedByReplay()) {
    Alert.alert('Bar Replay Active', REPLAY_TRADING_DISABLED_TOOLTIP);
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
  const livePnlQuote = toLivePnlQuote(options.quote);
  const fallbackClosePrice = resolveExecutableClosePrice(position, options.quote);
  const estimatedRealizedPnl = resolveLivePositionPnl(closeSnapshot, livePnlQuote);
  const safeEstimatedPnl = Number.isFinite(estimatedRealizedPnl) ? estimatedRealizedPnl : 0;
  const { grossProfit: estimatedGrossProfit, swap: safeSwap, commission: safeCommission } =
    splitGrossTradeProfit(closeSnapshot, estimatedRealizedPnl);
  const effectiveLogin = options.resolvedLogin ?? actionProvenance.identity.accountLogin;
  const leverage = resolveCurrentAccountLeverage(actionProvenance.cacheNamespace, effectiveLogin);
  const freedMargin = resolveLivePositionMargin(closeSnapshot, livePnlQuote, leverage);

  runBatchedUpdates(() => {
    const initialState = usePositionsState.getState();
    initialState.recordClosedPosition(closeSnapshot, {
      closePrice: fallbackClosePrice,
      profit: estimatedGrossProfit,
      swap: safeSwap,
      commission: safeCommission,
      accountLogin: effectiveLogin,
    });

    initialState.beginOptimisticClose(ticketId);
    const remainingPositions = usePositionsState
      .getState()
      .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
    const remainingFloating = computeRemainingOpenFloating(remainingPositions);
    applyImmediateCloseBalanceDelta(safeEstimatedPnl, {
      remainingOpenPositions: remainingPositions.length,
      freedMargin,
      remainingFloating,
      ticketIds: [ticketId],
      cacheNamespace: actionProvenance.cacheNamespace,
      accountLogin: effectiveLogin,
    });
  });

  // Hold the positions mutation barrier while the broker close is in flight so
  // background polls cannot resurrect or overwrite local state mid-close.
  const releaseMutationBarrier = beginProtectedPositionsMutation();
  let barrierReleased = false;
  const releaseBarrierOnce = () => {
    if (!barrierReleased) {
      barrierReleased = true;
      releaseMutationBarrier();
    }
  };

  // Send the actual broker close request in the background and reconcile success or failure.
  void positionsApi
    .closePosition(ticketId)
    .then((response) => {
      if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
        releaseBarrierOnce();
        return;
      }

      const confirmed = extractConfirmedCloseMetrics(closeSnapshot, response, fallbackClosePrice);
      const state = usePositionsState.getState();
      state.recordClosedPosition(closeSnapshot, {
        closePrice: confirmed.closePrice,
        profit: confirmed.grossProfit ?? estimatedGrossProfit,
        swap: confirmed.swap,
        commission: confirmed.commission,
        fee: confirmed.fee,
        dealTicket: confirmed.dealTicket,
        orderTicket: confirmed.orderTicket,
        closeTimeSeconds: confirmed.closeTimeSeconds,
        accountLogin: effectiveLogin,
      });

      state.finishOptimisticClose(ticketId);

      // Reconcile any penny delta between estimated and broker-reported net profit immediately,
      // then release the barrier and fetch the authoritative settled summary bypassing in-flight polls.
      if (confirmed.settledNetPnl !== undefined) {
        const reconciliationDelta = confirmed.settledNetPnl - safeEstimatedPnl;
        if (Math.abs(reconciliationDelta) >= 0.005) {
          const remainingNow = usePositionsState
            .getState()
            .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
          applyImmediateCloseBalanceDelta(reconciliationDelta, {
            remainingOpenPositions: remainingNow.length,
            remainingFloating: computeRemainingOpenFloating(remainingNow),
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: effectiveLogin,
          });
        }
      }

      releaseBarrierOnce();
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
        bypassInFlight: true,
        ticketIds: [ticketId],
      });

      // Refresh account/history query caches immediately; on normal links also run a delayed
      // settlement refresh, but skip the redundant second 7-query burst on low-bandwidth networks.
      void invalidateSessionQueryRoots(
        appQueryClient,
        actionProvenance.cacheNamespace,
        CLOSE_FAST_INVALIDATION_KEYS,
      );
      scheduleCoalescedSingleCloseHistoryInvalidation(actionProvenance, 500);

      if (!isLowBandwidthNetworkSafe()) {
        setTimeout(() => {
          if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
          syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
            bypassInFlight: true,
            ticketIds: [ticketId],
          });
          scheduleCoalescedSingleCloseHistoryInvalidation(actionProvenance, 1200);
        }, 1200);
      }

      if (options.resolvedLogin) {
        void state.refreshPositions(options.resolvedLogin);
      }
    })
    .catch(async (error: unknown) => {
      if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
        releaseBarrierOnce();
        return;
      }

      // On a TimeoutError / 504, perform one bounded broker check before rolling back:
      // if the broker already closed the ticket on a slow 2G/3G link, finalize cleanly
      // instead of resurrecting a closed position and alerting a false failure.
      if (isAmbiguousCloseTimeoutError(error)) {
        const alreadyClosed = await verifyTicketAlreadyClosedOnBroker(effectiveLogin, ticketId);
        if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
          releaseBarrierOnce();
          return;
        }
        if (alreadyClosed) {
          usePositionsState.getState().finishOptimisticClose(ticketId);
          releaseBarrierOnce();
          syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
            bypassInFlight: true,
            ticketIds: [ticketId],
          });
          void invalidateSessionQueryRoots(
            appQueryClient,
            actionProvenance.cacheNamespace,
            CLOSE_INVALIDATION_KEYS,
          );
          if (options.resolvedLogin) {
            void usePositionsState.getState().refreshPositions(options.resolvedLogin);
          }
          return;
        }
      }

      releaseBarrierOnce();
      // On broker rejection, put the position back into the open list and revert optimistic balance/margin delta.
      if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
      const feedback = classifyTradingError(error, { action: 'close-position' });
      runBatchedUpdates(() => {
        clearOptimisticCloseShield([ticketId]);
        usePositionsState.getState().rollbackOptimisticClose(closeSnapshot);
        const remainingAfterRollback = usePositionsState
          .getState()
          .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
        applyImmediateCloseBalanceDelta(-safeEstimatedPnl, {
          remainingOpenPositions: remainingAfterRollback.length,
          freedMargin: -freedMargin,
          remainingFloating: computeRemainingOpenFloating(remainingAfterRollback),
          cacheNamespace: actionProvenance.cacheNamespace,
          accountLogin: effectiveLogin,
        });
      });
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
        bypassInFlight: true,
        ticketIds: [ticketId],
      });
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

  // Block bulk live closes while Bar Replay is active.
  if (isLiveTradingBlockedByReplay()) {
    Alert.alert('Bar Replay Active', REPLAY_TRADING_DISABLED_TOOLTIP);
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

  // Step 1: Optimistically remove every matched position and settle exact metrics in one batched frame
  // so the Trade tab, History, and Chart WebView update simultaneously at 0ms.
  const snapshots = affectedPositions.map((position) => ({ ...position }));
  const loginString = options.resolvedLogin ?? actionProvenance.identity.accountLogin;
  const leverage = resolveCurrentAccountLeverage(actionProvenance.cacheNamespace, loginString);
  const estimatedPnlByTicket = new Map<string, number>();
  const estimatedMarginByTicket = new Map<string, number>();
  const fallbackClosePriceByTicket = new Map<string, number | undefined>();
  const estimatedGrossProfitByTicket = new Map<string, number | undefined>();
  let totalEstimatedBatchPnl = 0;
  let totalFreedMargin = 0;

  const batchEntries = snapshots.map((position) => {
    const symbolQuote = liveQuotes[position.symbol];
    const liveClosePrice = resolveLivePositionPrice(position, symbolQuote);
    const liveClosePnl = resolveLivePositionPnl(position, symbolQuote);
    const safePnl = Number.isFinite(liveClosePnl) ? liveClosePnl : 0;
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
        accountLogin: loginString,
      },
    };
  });

  runBatchedUpdates(() => {
    usePositionsState.getState().beginOptimisticCloseBatch(batchEntries);
    const remainingPositions = usePositionsState
      .getState()
      .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
    const remainingFloating = computeRemainingOpenFloating(remainingPositions, liveQuotes);
    applyImmediateCloseBalanceDelta(totalEstimatedBatchPnl, {
      remainingOpenPositions: remainingPositions.length,
      freedMargin: totalFreedMargin,
      remainingFloating,
      ticketIds: snapshots.map((snapshot) => snapshot.id),
      cacheNamespace: actionProvenance.cacheNamespace,
      accountLogin: loginString,
    });
  });

  // Step 2: Hold the positions mutation barrier while closing so BrokerRealtimeService
  // and background polls coalesce instead of firing overlapping 7-9s history/account storms
  // right as the user switches to the Chart tab.
  const releaseBulkMutationBarrier = beginProtectedPositionsMutation();
  let bulkBarrierReleased = false;
  const releaseBulkBarrierOnce = () => {
    if (!bulkBarrierReleased) {
      bulkBarrierReleased = true;
      releaseBulkMutationBarrier();
    }
  };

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
        releaseBulkBarrierOnce();
        return;
      }

      const latest = usePositionsState.getState();
      const fulfilledIds: (string | number)[] = [];
      const failedSnapshots: PositionItem[] = [];
      let pennyDelta = 0;
      let rollbackPnlDelta = 0;
      let rollbackMarginDelta = 0;

      runBatchedUpdates(() => {
        const confirmedClosedBatch: Array<{ position: PositionItem; details: { closePrice?: number; profit?: number; swap: number; commission: number; fee: number; dealTicket?: number | string; orderTicket?: number | string; closeTimeSeconds?: number; accountLogin?: string } }> = [];
        summary.results.forEach((result, index) => {
          const snapshot = snapshots[index];
          const ticketKey = String(snapshot.id);
          if (result.status === 'fulfilled') {
            fulfilledIds.push(snapshot.id);
            const confirmed = extractConfirmedCloseMetrics(
              snapshot,
              result.value,
              fallbackClosePriceByTicket.get(ticketKey),
            );
            confirmedClosedBatch.push({
              position: snapshot,
              details: {
                closePrice: confirmed.closePrice,
                profit: confirmed.grossProfit ?? estimatedGrossProfitByTicket.get(ticketKey),
                swap: confirmed.swap,
                commission: confirmed.commission,
                fee: confirmed.fee,
                dealTicket: confirmed.dealTicket,
                orderTicket: confirmed.orderTicket,
                closeTimeSeconds: confirmed.closeTimeSeconds,
                accountLogin: loginString,
              },
            });
            if (confirmed.settledNetPnl !== undefined) {
              pennyDelta += confirmed.settledNetPnl - (estimatedPnlByTicket.get(ticketKey) ?? 0);
            }
          } else {
            failedSnapshots.push(snapshot);
          }
        });

        if (confirmedClosedBatch.length > 0) {
          if (typeof latest.recordClosedPositionsBatch === 'function') {
            latest.recordClosedPositionsBatch(confirmedClosedBatch);
          } else {
            confirmedClosedBatch.forEach((entry) => latest.recordClosedPosition(entry.position, entry.details));
          }
        }

        // Confirm all closed tickets in one zero-re-render pass instead of N separate store updates.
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

        const totalReconciliationDelta = pennyDelta + rollbackPnlDelta;
        if (Math.abs(totalReconciliationDelta) >= 0.005 || Math.abs(rollbackMarginDelta) >= 0.005) {
          const remainingNow = usePositionsState
            .getState()
            .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
          applyImmediateCloseBalanceDelta(totalReconciliationDelta, {
            remainingOpenPositions: remainingNow.length,
            freedMargin: rollbackMarginDelta !== 0 ? rollbackMarginDelta : undefined,
            remainingFloating: computeRemainingOpenFloating(remainingNow),
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: loginString,
          });
        }
      });

      // Release the barrier BEFORE syncing authoritative summary so post-close reads aren't suppressed.
      releaseBulkBarrierOnce();
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, loginString, {
        bypassInFlight: true,
        ticketIds: fulfilledIds,
      });

      // Coalesce into one single settled query refresh instead of firing two back-to-back 7-query storms.
      if (pendingBulkCloseInvalidationTimer) {
        clearTimeout(pendingBulkCloseInvalidationTimer);
      }
      pendingBulkCloseInvalidationTimer = setTimeout(() => {
        pendingBulkCloseInvalidationTimer = null;
        if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) return;
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, loginString, {
          bypassInFlight: true,
          ticketIds: fulfilledIds,
        });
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
      releaseBulkBarrierOnce();
      directBulkCloseInFlight = false;
      estimatedPnlByTicket.clear();
      estimatedMarginByTicket.clear();
      fallbackClosePriceByTicket.clear();
      estimatedGrossProfitByTicket.clear();
      snapshots.length = 0;
    });
}
