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
import {
  clearOptimisticCloseShield,
  hasActiveOptimisticCloseShield,
  markOptimisticCloseConfirmed,
  useLiveAccountState,
} from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { useTradingState } from '../../state/tradingState';
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
import { getAccountSummaryWithMetrics, type AccountSummary } from '../../api/account';
import { extractLiveAccountMetrics } from '../../api/ws/accountSocket.helpers';
import { getAccountSummaryQueryKey } from '../../query/account';
import { resolveAccountCurrencyDigits } from '../../utils/accountCurrency';
import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveClosePositionQuoteAvailability,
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
import {
  claimCloseTickets,
  isPendingCloseError,
  releaseCloseTickets,
  resolveBulkCloseFeedback,
  runBulkClose,
} from './bulkClose';
import {
  resolveLivePositionEquityPnl,
  resolveLivePositionMargin,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
  sumLivePositionEquityPnl,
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

const readPositiveEnvMs = (name: string, fallback: number): number => {
  try {
    const raw = typeof process !== 'undefined' ? process.env?.[name] : undefined;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Number(raw.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.floor(parsed);
      }
    }
  } catch {
    // Ignore env access errors in sandboxed test runtimes.
  }
  return fallback;
};

export const CLOSE_HISTORY_INVALIDATION_DELAY_MS = readPositiveEnvMs(
  'EXPO_PUBLIC_CLOSE_HISTORY_INVALIDATION_DELAY_MS',
  500,
);
export const CLOSE_FALLBACK_SYNC_DELAY_MS = readPositiveEnvMs(
  'EXPO_PUBLIC_CLOSE_FALLBACK_SYNC_DELAY_MS',
  1_200,
);
export const CLOSE_BULK_FALLBACK_SYNC_DELAY_MS = readPositiveEnvMs(
  'EXPO_PUBLIC_CLOSE_BULK_FALLBACK_SYNC_DELAY_MS',
  450,
);

const resolveActiveAccountMoneyDigits = (
  cached?: AccountSummary,
  tradingAccount?: { currency?: string } | null,
  liveState?: { currency?: string; currency_digits?: number | null },
): number =>
  resolveAccountCurrencyDigits(
    {
      currency: cached?.currency || liveState?.currency || tradingAccount?.currency,
      currency_digits: cached?.currencyDigits ?? liveState?.currency_digits,
    },
    cached?.currencyDigits ?? liveState?.currency_digits,
  ) ?? 2;

const roundAccountMoney = (value: number, digits: number): number => {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
};

export function resolveActiveCloseReconciliationThreshold(
  cacheNamespace?: string,
  accountLogin?: string | null,
): number {
  const queryKey =
    cacheNamespace && accountLogin
      ? getAccountSummaryQueryKey(cacheNamespace, accountLogin)
      : null;
  const cached = queryKey ? appQueryClient.getQueryData<AccountSummary>(queryKey) : undefined;
  const tradingAccount = useTradingState.getState().account;
  const liveState = useLiveAccountState.getState();
  const digits = resolveActiveAccountMoneyDigits(cached, tradingAccount, liveState);
  return 0.5 / Math.pow(10, digits);
}

// Applies authoritative account metrics directly when the broker close response already carries them.
export function applyAuthoritativeCloseResponseMetrics(
  response: unknown,
  options: Readonly<{
    cacheNamespace?: string;
    accountLogin?: string | null;
    ticketIds?: readonly (string | number)[];
  }> = {},
): boolean {
  if (!response || typeof response !== 'object') return false;
  const extracted = extractLiveAccountMetrics(response);
  if (!extracted || extracted.balance === undefined) {
    return false;
  }

  const queryKey =
    options.cacheNamespace && options.accountLogin
      ? getAccountSummaryQueryKey(options.cacheNamespace, options.accountLogin)
      : null;
  const cached = queryKey ? appQueryClient.getQueryData<AccountSummary>(queryKey) : undefined;
  const tradingState = useTradingState.getState();

  runBatchedUpdates(() => {
    useLiveAccountState.getState().applyMetricsSnapshot(extracted, { forceAuthoritative: true });

    tradingState.setAccount({
      ...(tradingState.account ?? {}),
      ...(extracted.balance !== undefined ? { balance: extracted.balance } : {}),
      ...(extracted.credit !== undefined ? { credit: extracted.credit } : {}),
      ...(extracted.equity !== undefined ? { equity: extracted.equity } : {}),
      ...(extracted.margin !== undefined ? { margin: extracted.margin } : {}),
      ...(extracted.margin_free !== undefined ? { freeMargin: extracted.margin_free } : {}),
      ...(extracted.margin_level !== undefined ? { marginLevel: extracted.margin_level } : {}),
      ...(extracted.floating !== undefined ? { floating: extracted.floating } : {}),
      ...(extracted.currency ? { currency: extracted.currency } : {}),
    });

    if (queryKey && cached) {
      appQueryClient.setQueryData<AccountSummary>(queryKey, {
        ...cached,
        ...(extracted.balance !== undefined ? { balance: extracted.balance } : {}),
        ...(extracted.credit !== undefined ? { credit: extracted.credit } : {}),
        ...(extracted.equity !== undefined ? { equity: extracted.equity } : {}),
        ...(extracted.margin !== undefined ? { margin: extracted.margin } : {}),
        ...(extracted.margin_free !== undefined ? { freeMargin: extracted.margin_free } : {}),
        ...(extracted.margin_level !== undefined ? { marginLevel: extracted.margin_level } : {}),
        ...(extracted.floating !== undefined ? { profit: extracted.floating } : {}),
        ...(extracted.currency ? { currency: extracted.currency } : {}),
        ...(typeof extracted.currency_digits === 'number' ? { currencyDigits: extracted.currency_digits } : {}),
        ...(extracted.publication_token ? { publicationToken: extracted.publication_token } : {}),
        staleMetrics: [],
      });
    }

    if (options.ticketIds && options.ticketIds.length > 0) {
      clearOptimisticCloseShield(options.ticketIds);
    }
  });

  return true;
}

const CLOSE_TIMEOUT_VERIFY_OPEN_TICKETS_MS = readPositiveEnvMs(
  'EXPO_PUBLIC_CLOSE_TIMEOUT_VERIFY_MS',
  8_000,
);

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

const isAmbiguousCloseTimeoutError = (error: unknown): boolean => isPendingCloseError(error);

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

// Resolves the backend-supplied account leverage for estimating freed margin on an optimistic close.
// Returns `undefined` when the broker has not supplied leverage (never fabricates a hardcoded default).
export function resolveCurrentAccountLeverage(
  cacheNamespace?: string,
  accountLogin?: string | null,
): number | undefined {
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

  return undefined;
}

// Resolves the freshest open PositionItem snapshot from the live positions store so
// quick-close actions never compute 0ms deltas from a stale FlatList row prop.
function resolveFreshestClosePosition(position: PositionItem): PositionItem {
  const state = usePositionsState.getState() as {
    positions?: PositionItem[];
    positionSnapshots?: Record<string, PositionItem | undefined>;
  };
  const targetId = String(position.id);
  const liveMatch = Array.isArray(state?.positions)
    ? state.positions.find((item) => String(item.id) === targetId)
    : undefined;

  return liveMatch ?? state?.positionSnapshots?.[targetId] ?? position;
}

// Picks the fresher quote across the live socket store, tradingState quotes (exact or
// normalized symbol), and the caller's React snapshot so close previews never miss a tick.
function resolveFreshestCloseQuote(
  symbol: string,
  fallbackQuote: ExecutableQuoteInput | null | undefined,
): ExecutableQuoteInput | null | undefined {
  const latestMap = getLatestLiveSymbolQuotes([symbol]);
  let latest: ExecutableQuoteInput | undefined = latestMap?.[symbol];

  if (!latest) {
    const storeQuotes = useTradingState.getState().quotes;
    if (storeQuotes) {
      latest = storeQuotes[symbol];
      if (!latest) {
        const cleaned = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        for (const [key, candidate] of Object.entries(storeQuotes)) {
          if (!candidate) continue;
          if (key.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') === cleaned) {
            latest = candidate;
            break;
          }
        }
      }
    }
  }

  if (!latest) return fallbackQuote;
  if (!fallbackQuote) return latest;

  const latestTs = Number(latest.lastReceivedAt ?? latest.lastTickAt ?? 0);
  const fallbackTs = Number(fallbackQuote.lastReceivedAt ?? fallbackQuote.lastTickAt ?? 0);
  return Number.isFinite(latestTs) && latestTs >= (Number.isFinite(fallbackTs) ? fallbackTs : 0)
    ? latest
    : fallbackQuote;
}

const evaluateCloseQuoteAvailability = (
  quote: ExecutableQuoteInput | null | undefined,
  now = Date.now(),
) =>
  typeof resolveClosePositionQuoteAvailability === 'function'
    ? resolveClosePositionQuoteAvailability(quote, now)
    : resolveSessionQuoteActionAvailability(quote, now);

// Computes exact remaining canonical floating P/L (`profit + swap`, matching Equity & Top Header)
// across currently open positions using live quotes.
export function computeRemainingOpenFloating(
  remainingPositions: PositionItem[],
  quotesOverride?: Record<string, Partial<QuoteItem> | undefined>,
): number {
  if (remainingPositions.length === 0) return 0;
  const remainingSymbols = Array.from(new Set(remainingPositions.map((item) => item.symbol)));
  const latestQuotes = getLatestLiveSymbolQuotes(remainingSymbols);
  const mergedQuotes = quotesOverride ? { ...latestQuotes, ...quotesOverride } : latestQuotes;

  return sumLivePositionEquityPnl(remainingPositions, mergedQuotes);
}

// Computes remaining equity-basis floating P/L (`profit + swap`, excluding entry commission
// already debited from settled balance at open) matching backend `CalcEquity`.
export function computeRemainingOpenEquityFloating(
  remainingPositions: PositionItem[],
  quotesOverride?: Record<string, Partial<QuoteItem> | undefined>,
): number {
  if (remainingPositions.length === 0) return 0;
  const remainingSymbols = Array.from(new Set(remainingPositions.map((item) => item.symbol)));
  const latestQuotes = getLatestLiveSymbolQuotes(remainingSymbols);
  const mergedQuotes = quotesOverride ? { ...latestQuotes, ...quotesOverride } : latestQuotes;

  return sumLivePositionEquityPnl(remainingPositions, mergedQuotes);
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
  // Backend contract (`ram_mt5_engine.go:4345,4741,4797`): entry commission (`snapshot.commission`)
  // was already debited from settled balance when the position opened, so `response.commission`
  // carries the exit-leg commission only (0 on entry-only accounts). Never fall back to
  // `snapshot.commission` when calculating `settledNetPnl` or entry commission gets double-deducted.
  const exitCommission =
    typeof response?.commission === 'number' && Number.isFinite(response.commission)
      ? response.commission
      : 0;
  // On entry-only commission accounts, `response.commission` is `0` while entry
  // commission lives on `snapshot.commission`; retain `snapshot.commission` for
  // closed-position History summary continuity (avoiding a 0.00 -> -entry flash
  // before `/positions/{login}/history` syncs) while keeping `exitCommission` on
  // `settledNetPnl` so Balance never double-deducts entry commission.
  const entryCommission = Number.isFinite(snapshot.commission) ? (snapshot.commission ?? 0) : 0;
  const commission =
    typeof response?.commission === 'number' &&
    Number.isFinite(response.commission) &&
    response.commission !== 0
      ? response.commission
      : entryCommission;
  const rawFee =
    typeof response?.fee === 'number' && Number.isFinite(response.fee)
      ? response.fee
      : 0;
  // Normalize raw positive gateway fee debits (`+fee`) to negative MT5 display sign (`-fee`).
  const fee = rawFee > 0 ? -rawFee : rawFee;
  const grossProfit =
    typeof response?.profit === 'number' && Number.isFinite(response.profit)
      ? response.profit
      : undefined;
  const settledNetPnl =
    grossProfit !== undefined ? grossProfit + swap + exitCommission + fee : undefined;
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
    remainingEquityFloating?: number;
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
  const hasExplicitRemainingEquityFloating =
    typeof options.remainingEquityFloating === 'number' && Number.isFinite(options.remainingEquityFloating);

  const moneyDigits = resolveActiveAccountMoneyDigits(cached, tradingState.account, liveState);

  runBatchedUpdates(() => {
    useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(delta, {
      remainingOpenPositions: options.remainingOpenPositions,
      fallbackBalance,
      fallbackCredit,
      freedMargin: options.freedMargin,
      remainingFloating: options.remainingFloating,
      remainingEquityFloating: options.remainingEquityFloating,
      ticketIds: options.ticketIds,
    });

    if (tradingState.account || fallbackBalance !== undefined) {
      const baseBalance =
        tradingState.account && Number.isFinite(tradingState.account.balance) &&
        (tradingState.account.balance !== 0 || fallbackBalance === undefined)
          ? tradingState.account.balance
          : fallbackBalance;
      if (baseBalance !== undefined) {
        const nextBalance = roundAccountMoney(baseBalance + delta, moneyDigits);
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
            ? Math.max(0, roundAccountMoney(currentMargin - freedMargin, moneyDigits))
            : currentMargin;
        const currentFloating =
          tradingState.account && Number.isFinite(tradingState.account.floating)
            ? tradingState.account.floating
            : (Number.isFinite(liveState.floating) ? liveState.floating : 0);
        const nextFloating = isFlat
          ? 0
          : hasExplicitRemainingFloating
            ? roundAccountMoney(options.remainingFloating!, moneyDigits)
            : currentFloating;
        const nextEquityFloating = isFlat
          ? 0
          : hasExplicitRemainingEquityFloating
            ? roundAccountMoney(options.remainingEquityFloating!, moneyDigits)
            : nextFloating;
        const nextEquity = roundAccountMoney(nextBalance + credit + nextEquityFloating, moneyDigits);
        const nextFreeMargin = roundAccountMoney(nextEquity - nextMargin, moneyDigits);
        const currentMarginLevel =
          tradingState.account && Number.isFinite(tradingState.account.marginLevel)
            ? tradingState.account.marginLevel
            : liveState.margin_level;
        const nextMarginLevel =
          nextMargin > 0 && (currentMarginLevel > 0 || liveState.metricFlags.margin_level)
            ? roundAccountMoney((nextEquity / nextMargin) * 100, 2)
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
              leverage: Number.isFinite(liveState.leverage) && liveState.leverage ? liveState.leverage : 0,
              currency: liveState.currency || tradingState.account?.currency || '',
              ...(typeof liveState.currency_digits === 'number' ? { currencyDigits: liveState.currency_digits } : {}),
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
          const nextBalance = roundAccountMoney(baseBalance + delta, moneyDigits);
          const credit = Number.isFinite(baseSummary.credit) ? baseSummary.credit : (fallbackCredit ?? 0);
          const currentMargin = Number.isFinite(baseSummary.margin) && baseSummary.margin > 0 ? baseSummary.margin : 0;
          const nextMargin = isFlat
            ? 0
            : freedMargin !== 0
              ? Math.max(0, roundAccountMoney(currentMargin - freedMargin, moneyDigits))
              : currentMargin;
          const currentFloating = Number.isFinite(baseSummary.profit) ? baseSummary.profit : 0;
          const nextFloating = isFlat
            ? 0
            : hasExplicitRemainingFloating
              ? roundAccountMoney(options.remainingFloating!, moneyDigits)
              : currentFloating;
          const nextEquityFloating = isFlat
            ? 0
            : hasExplicitRemainingEquityFloating
              ? roundAccountMoney(options.remainingEquityFloating!, moneyDigits)
              : nextFloating;
          const nextEquity = roundAccountMoney(nextBalance + credit + nextEquityFloating, moneyDigits);
          const nextFreeMargin = roundAccountMoney(nextEquity - nextMargin, moneyDigits);
          const nextMarginLevel =
            nextMargin > 0 && (baseSummary.marginLevel > 0 || liveState.metricFlags.margin_level)
              ? roundAccountMoney((nextEquity / nextMargin) * 100, 2)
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
      runBatchedUpdates(() => {
        appQueryClient.setQueryData(queryKey, freshSummary);
        if (options.ticketIds && options.ticketIds.length > 0) {
          clearOptimisticCloseShield(options.ticketIds);
        }
      });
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
  const freshPosition = resolveFreshestClosePosition(position);
  const effectiveQuote = resolveFreshestCloseQuote(freshPosition.symbol, options.quote);
  // Risk-reducing closes are never blocked by transient client quote gaps; only block
  // unauthenticated sessions or explicitly closed/halted markets.
  const availability = evaluateCloseQuoteAvailability(effectiveQuote, Date.now());
  if (!availability.allowed) throw new Error(quoteActionBlockMessage(availability));
  if (!isValidCloseTicket(freshPosition.id)) throw new Error('This position has no valid broker ticket.');
  const capture = captureActiveBrokerSession();
  if (!capture?.credentials.accessToken) throw new Error('Sign in before closing a position.');
  const provenance = getActiveBrokerSessionProvenance(capture.session);
  const livePnlQuote = toLivePnlQuote(effectiveQuote);
  const fallbackClosePrice = resolveExecutableClosePrice(freshPosition, effectiveQuote);
  const leverage = resolveCurrentAccountLeverage(provenance.cacheNamespace, provenance.identity.accountLogin);
  const freedMargin = resolveLivePositionMargin(freshPosition, livePnlQuote, leverage);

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
    const response = await positionsApi.closePosition(freshPosition.id);

    // Ignore the response if the user switched accounts or logged out while waiting.
    if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
    const confirmed = extractConfirmedCloseMetrics(freshPosition, response, fallbackClosePrice);
    const fallbackNetPnl = resolveLivePositionPnl(freshPosition, livePnlQuote);
    const fallbackBalanceDelta = resolveLivePositionEquityPnl(freshPosition, livePnlQuote);
    const { grossProfit: fallbackGrossProfit } = splitGrossTradeProfit(freshPosition, fallbackNetPnl);
    const confirmedBalanceDelta = confirmed.settledNetPnl ?? fallbackBalanceDelta;
    let remainingOpenCount = 0;

    let appliedDirectResponseMetrics = false;
    runBatchedUpdates(() => {
      const state = usePositionsState.getState();
      state.recordClosedPosition(freshPosition, {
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

      state.finishOptimisticClose(freshPosition.id);
      const remainingPositions = usePositionsState
        .getState()
        .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
      remainingOpenCount = remainingPositions.length;
      appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(response, {
        cacheNamespace: provenance.cacheNamespace,
        accountLogin: provenance.identity.accountLogin,
        ticketIds: [freshPosition.id],
      });
      if (!appliedDirectResponseMetrics) {
        const remainingFloating = computeRemainingOpenFloating(remainingPositions);
        const remainingEquityFloating = computeRemainingOpenEquityFloating(remainingPositions);
        applyImmediateCloseBalanceDelta(confirmedBalanceDelta, {
          remainingOpenPositions: remainingPositions.length,
          freedMargin,
          remainingFloating,
          remainingEquityFloating,
          ticketIds: [freshPosition.id],
          cacheNamespace: provenance.cacheNamespace,
          accountLogin: provenance.identity.accountLogin,
        });
        markOptimisticCloseConfirmed?.([freshPosition.id], {
          expectedFlat: remainingOpenCount === 0,
        });
      }
    });

    releaseBarrierOnce();
    if (!appliedDirectResponseMetrics) {
      syncAuthoritativeAccountSummaryAfterClose(provenance, provenance.identity.accountLogin, {
        bypassInFlight: true,
        ticketIds: [freshPosition.id],
      });
    }

    // Invalidate related query caches now (skip duplicate accountSummary since authoritative sync is in flight),
    // and once more after a short delay for settled history rows.
    void invalidateSessionQueryRoots(
      appQueryClient,
      provenance.cacheNamespace,
      CLOSE_CONFIRMED_INVALIDATION_KEYS,
    );
    globalThis.setTimeout?.(() => {
      if (!isActiveBrokerSessionProvenanceCurrent(provenance)) return;
      if (!appliedDirectResponseMetrics && hasActiveOptimisticCloseShield?.() !== false) {
        syncAuthoritativeAccountSummaryAfterClose(provenance, provenance.identity.accountLogin, {
          bypassInFlight: true,
          ticketIds: [freshPosition.id],
        });
      }
      void invalidateSessionQueryRoots(
        appQueryClient,
        provenance.cacheNamespace,
        CLOSE_HISTORY_INVALIDATION_KEYS,
      );
    }, CLOSE_FALLBACK_SYNC_DELAY_MS);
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
const CLOSE_CONFIRMED_INVALIDATION_KEYS = [
  'positionHistory',
  'accountDeals',
  'deals',
  'positions',
  'ordersByLogin',
  'transactions',
];
const CLOSE_FAST_INVALIDATION_KEYS = ['positions'];
const CLOSE_HISTORY_INVALIDATION_KEYS = ['positionHistory', 'accountDeals', 'deals', 'ordersByLogin', 'transactions'];
let pendingSingleCloseHistoryInvalidationTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleCoalescedSingleCloseHistoryInvalidation(
  provenance: ReturnType<typeof getActiveBrokerSessionProvenance>,
  delayMs = CLOSE_HISTORY_INVALIDATION_DELAY_MS,
): void {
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

  const freshPosition = resolveFreshestClosePosition(position);
  const effectiveQuote = resolveFreshestCloseQuote(freshPosition.symbol, options.quote);

  // Risk-reducing closes are never blocked by transient client quote gaps; only block
  // unauthenticated sessions or explicitly closed/halted markets.
  const quoteAvailability = evaluateCloseQuoteAvailability(effectiveQuote, Date.now());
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
  const ticketId = freshPosition.id;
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
  const ticketLockScope = actionProvenance.cacheNamespace;
  if (claimCloseTickets(ticketLockScope, [ticketId]).length === 0) {
    return;
  }

  // Remove the row instantly; restore it if the broker rejects the close.
  const closeSnapshot = { ...freshPosition };
  const livePnlQuote = toLivePnlQuote(effectiveQuote);
  const accountCurrency = useLiveAccountState.getState().currency || undefined;
  const fallbackClosePrice = resolveExecutableClosePrice(closeSnapshot, effectiveQuote);
  const estimatedLiveNetPnl = resolveLivePositionPnl(closeSnapshot, livePnlQuote, Date.now(), accountCurrency);
  const estimatedBalanceDelta = resolveLivePositionEquityPnl(closeSnapshot, livePnlQuote, Date.now(), accountCurrency);
  const safeEstimatedPnl = Number.isFinite(estimatedBalanceDelta) ? estimatedBalanceDelta : 0;
  const { grossProfit: estimatedGrossProfit, swap: safeSwap, commission: safeCommission } =
    splitGrossTradeProfit(closeSnapshot, estimatedLiveNetPnl);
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
    const remainingEquityFloating = computeRemainingOpenEquityFloating(remainingPositions);
    applyImmediateCloseBalanceDelta(safeEstimatedPnl, {
      remainingOpenPositions: remainingPositions.length,
      freedMargin,
      remainingFloating,
      remainingEquityFloating,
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
      let remainingOpenCount = 0;
      let appliedDirectResponseMetrics = false;
      runBatchedUpdates(() => {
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
        const remainingNow = usePositionsState
          .getState()
          .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
        remainingOpenCount = remainingNow.length;

        appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(response, {
          cacheNamespace: actionProvenance.cacheNamespace,
          accountLogin: effectiveLogin,
          ticketIds: [ticketId],
        });
        if (!appliedDirectResponseMetrics) {
          // Reconcile any fractional delta between estimated and broker-reported net profit immediately,
          // then mark confirmed so an instant post-close WS metrics_update can clear the shield.
          const reconciliationThreshold = resolveActiveCloseReconciliationThreshold(
            actionProvenance.cacheNamespace,
            effectiveLogin,
          );
          if (confirmed.settledNetPnl !== undefined) {
            const reconciliationDelta = confirmed.settledNetPnl - safeEstimatedPnl;
            if (Math.abs(reconciliationDelta) >= reconciliationThreshold) {
              applyImmediateCloseBalanceDelta(reconciliationDelta, {
                remainingOpenPositions: remainingNow.length,
                remainingFloating: computeRemainingOpenFloating(remainingNow),
                remainingEquityFloating: computeRemainingOpenEquityFloating(remainingNow),
                cacheNamespace: actionProvenance.cacheNamespace,
                accountLogin: effectiveLogin,
              });
            }
          }

          markOptimisticCloseConfirmed?.([ticketId], {
            expectedFlat: remainingOpenCount === 0,
          });
        }
      });

      releaseBarrierOnce();
      if (!appliedDirectResponseMetrics) {
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
          bypassInFlight: true,
          ticketIds: [ticketId],
        });
      }

      // Refresh positions immediately and history coalesced; only fire the fallback
      // account sync if neither direct response, post-close WS, nor initial sync settled yet.
      void invalidateSessionQueryRoots(
        appQueryClient,
        actionProvenance.cacheNamespace,
        CLOSE_FAST_INVALIDATION_KEYS,
      );
      scheduleCoalescedSingleCloseHistoryInvalidation(
        actionProvenance,
        CLOSE_HISTORY_INVALIDATION_DELAY_MS,
      );

      if (!isLowBandwidthNetworkSafe()) {
        setTimeout(() => {
          if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) return;
          if (!appliedDirectResponseMetrics && hasActiveOptimisticCloseShield?.() !== false) {
            syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
              bypassInFlight: true,
              ticketIds: [ticketId],
            });
          }
          scheduleCoalescedSingleCloseHistoryInvalidation(
            actionProvenance,
            CLOSE_FALLBACK_SYNC_DELAY_MS,
          );
        }, CLOSE_FALLBACK_SYNC_DELAY_MS);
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
          remainingEquityFloating: computeRemainingOpenEquityFloating(remainingAfterRollback),
          cacheNamespace: actionProvenance.cacheNamespace,
          accountLogin: effectiveLogin,
        });
      });
      syncAuthoritativeAccountSummaryAfterClose(actionProvenance, effectiveLogin, {
        bypassInFlight: true,
        ticketIds: [ticketId],
      });
      Alert.alert(feedback.title, feedback.message);
    })
    .finally(() => {
      releaseCloseTickets(ticketLockScope, [ticketId]);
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

  // Guard 3: Risk-reducing bulk closes only block on unauthenticated sessions or
  // explicitly closed/halted markets — never on transient local quote blips.
  const now = Date.now();
  for (const position of affectedPositions) {
    const availability = evaluateCloseQuoteAvailability(liveQuotes[position.symbol], now);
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

  // Step 1: Claim cross-screen per-ticket locks so rapid taps or BulkOperationScreen
  // re-entry cannot double-close any ticket already in flight.
  const bulkLockScope = actionProvenance.cacheNamespace;
  const claimedTicketSet = new Set(
    claimCloseTickets(
      bulkLockScope,
      affectedPositions.map((position) => position.id),
    ).map((id) => String(id)),
  );
  const unlockedPositions = affectedPositions.filter((position) =>
    claimedTicketSet.has(String(position.id)),
  );
  if (unlockedPositions.length === 0) {
    return;
  }

  directBulkCloseInFlight = true;

  // Step 1b: Optimistically remove every matched position and settle exact metrics in one batched frame
  // so the Trade tab, History, and Chart WebView update simultaneously at 0ms.
  const snapshots = unlockedPositions.map((position) => ({ ...position }));
  const loginString = options.resolvedLogin ?? actionProvenance.identity.accountLogin;
  const bulkAccountCurrency = useLiveAccountState.getState().currency || undefined;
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
    const liveClosePnl = resolveLivePositionPnl(position, symbolQuote, now, bulkAccountCurrency);
    const liveBalanceDelta = resolveLivePositionEquityPnl(position, symbolQuote, now, bulkAccountCurrency);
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
    const remainingEquityFloating = computeRemainingOpenEquityFloating(remainingPositions, liveQuotes);
    applyImmediateCloseBalanceDelta(totalEstimatedBatchPnl, {
      remainingOpenPositions: remainingPositions.length,
      freedMargin: totalFreedMargin,
      remainingFloating,
      remainingEquityFloating,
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
      let lastFulfilledResponse: unknown = undefined;
      let appliedDirectResponseMetrics = false;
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
            lastFulfilledResponse = result.value;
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

        const remainingNow = usePositionsState
          .getState()
          .positions.filter((item) => isRenderablePositionSymbol(item.symbol));
        if (failedSnapshots.length === 0 && lastFulfilledResponse !== undefined) {
          appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(lastFulfilledResponse, {
            cacheNamespace: actionProvenance.cacheNamespace,
            accountLogin: loginString,
            ticketIds: fulfilledIds,
          });
        }
        if (!appliedDirectResponseMetrics) {
          const reconciliationThreshold = resolveActiveCloseReconciliationThreshold(
            actionProvenance.cacheNamespace,
            loginString,
          );
          const totalReconciliationDelta = pennyDelta + rollbackPnlDelta;
          if (
            Math.abs(totalReconciliationDelta) >= reconciliationThreshold ||
            Math.abs(rollbackMarginDelta) >= reconciliationThreshold
          ) {
            applyImmediateCloseBalanceDelta(totalReconciliationDelta, {
              remainingOpenPositions: remainingNow.length,
              freedMargin: rollbackMarginDelta !== 0 ? rollbackMarginDelta : undefined,
              remainingFloating: computeRemainingOpenFloating(remainingNow),
              remainingEquityFloating: computeRemainingOpenEquityFloating(remainingNow),
              cacheNamespace: actionProvenance.cacheNamespace,
              accountLogin: loginString,
            });
          }
          if (fulfilledIds.length > 0) {
            markOptimisticCloseConfirmed?.(fulfilledIds, {
              expectedFlat: remainingNow.length === 0,
            });
          }
        }
      });

      // Release the barrier BEFORE syncing authoritative summary so post-close reads aren't suppressed.
      releaseBulkBarrierOnce();
      if (!appliedDirectResponseMetrics) {
        syncAuthoritativeAccountSummaryAfterClose(actionProvenance, loginString, {
          bypassInFlight: true,
          ticketIds: fulfilledIds,
        });
      }

      // Coalesce into one single settled query refresh instead of firing two back-to-back 7-query storms.
      if (pendingBulkCloseInvalidationTimer) {
        clearTimeout(pendingBulkCloseInvalidationTimer);
      }
      pendingBulkCloseInvalidationTimer = setTimeout(() => {
        pendingBulkCloseInvalidationTimer = null;
        if (!isActiveBrokerSessionCurrent(actionProvenance.identity)) return;
        if (!appliedDirectResponseMetrics && hasActiveOptimisticCloseShield?.() !== false) {
          syncAuthoritativeAccountSummaryAfterClose(actionProvenance, loginString, {
            bypassInFlight: true,
            ticketIds: fulfilledIds,
          });
        }
        void invalidateSessionQueryRoots(
          appQueryClient,
          actionProvenance.cacheNamespace,
          CLOSE_CONFIRMED_INVALIDATION_KEYS,
        );
        if (loginString) {
          void usePositionsState.getState().refreshPositions(loginString);
        }
      }, CLOSE_BULK_FALLBACK_SYNC_DELAY_MS);

      const feedback = resolveBulkCloseFeedback(summary);
      if (feedback) {
        Alert.alert(t(feedback.title), t(feedback.message));
      }
    })
    .finally(() => {
      releaseBulkBarrierOnce();
      releaseCloseTickets(
        bulkLockScope,
        snapshots.map((snapshot) => snapshot.id),
      );
      directBulkCloseInFlight = false;
      estimatedPnlByTicket.clear();
      estimatedMarginByTicket.clear();
      fallbackClosePriceByTicket.clear();
      estimatedGrossProfitByTicket.clear();
      snapshots.length = 0;
    });
}
