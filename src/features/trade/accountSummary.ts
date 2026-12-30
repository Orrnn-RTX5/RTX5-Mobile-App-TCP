// =============================================================================
// FILE: src/features/trade/accountSummary.ts
//
// WHAT THIS FILE DOES (in simple words):
// Combines live streaming account numbers (from WebSocket/TCP updates) with
// stored snapshot numbers (from REST API responses) and open-position live P/L
// to produce one clean, consistent account summary for the Trade screen header
// (Balance, Credit, Floating P/L, Equity, Margin, Free Margin, Margin Level).
//
// HOW IT WORKS:
// 1. `buildTradeAccountSummary` picks between live stream values and fallback
//    stored values while carefully ignoring stale metrics (and trusting `0`
//    when the broker explicitly marks a field as present).
// 2. `resolveTradeFloatingPnl` and `resolveTradeUsedMargin` compute live totals
//    from open positions once the active account's positions have finished
//    loading ("hydrating").
// 3. `resolveRenderableTradeAccountSummary` and `applyLivePositionProfit`
//    recalculate Equity and Free Margin so the header moves tick-by-tick with
//    market quotes without inventing a fake Margin Level if the backend did
//    not supply one.
//
// WORDS USED:
// - Balance: Settled cash in the account (does not move until a trade closes).
// - Credit: Bonus or temporary credit provided by the broker on top of Balance.
// - Floating P/L (Unrealized P/L): Live profit or loss on currently open trades.
// - Equity: Real-time account value = Balance + Credit + Floating P/L.
// - Margin (Used Margin): Cash locked as collateral to keep open trades alive.
// - Free Margin: Remaining money available to open new trades (Equity - Margin).
// - Margin Level: Safety ratio = (Equity / Margin) * 100%, shown as a percent.
// - Hydrated login: The account login whose open positions have finished loading
//   into app state (prevents mixing old account positions with a new account).
// - Blown account: An account whose Equity and Balance have dropped to 0 or less.
// =============================================================================

import type { LiveAccountData, LiveAccountMetricFlags } from '../../state/liveAccountState';
import type { AccountSummary } from '../../state/tradingState';
import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import { readBackendNumber, resolveAccountCurrencyDigits } from '../../utils/accountCurrency';
import {
  resolveTradeAccountMetrics,
  type TradeAccountMetrics,
} from '../../utils/accountMetrics';
import {
  readBackendPositionMargin,
  resolveLivePositionEquityPnl,
  resolveLivePositionMargin,
  resolveTradeProfit,
  sumLivePositionEquityPnl,
  sumLivePositionMargin,
} from './livePositionMetrics.ts';

export type { TradeAccountMetrics };
export { resolveTradeAccountMetrics };

// Shape of real-time streaming account metrics, including presence and staleness flags.
type TradeLiveAccountMetrics = Partial<LiveAccountData> & {
  metricFlags?: Partial<LiveAccountMetricFlags>;
  staleMetricFlags?: Partial<LiveAccountMetricFlags>;
};

// Shape of the stored REST snapshot metrics, with an optional list of stale field names.
type TradeStoredAccountMetrics = AccountSummary & {
  staleMetrics?: readonly string[];
  totalSwap?: number;
  total_swap?: number;
};

// Unified account summary rendered in the Trade screen header and summary cards.
export type TradeAccountSummary = {
  balance: number;
  credit: number;
  floating: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  currency: string;
  totalSwap?: number;
  staleMetricFlags?: Partial<LiveAccountMetricFlags>;
};

// Returns the value only if it is a usable finite number (filters out NaN, Infinity, null, etc.).
function toFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

// Decides whether a live streaming metric is trustworthy enough to override the stored snapshot.
function hasLiveMetric(
  liveAccount: TradeLiveAccountMetrics,
  key: keyof LiveAccountMetricFlags,
  value: unknown,
  fallbackValue?: unknown,
): boolean {
  // Skip stale live fields whenever the stored snapshot has a usable fallback number.
  if (
    liveAccount.staleMetricFlags?.[key] === true &&
    toFiniteNumber(fallbackValue) !== undefined
  ) {
    return false;
  }

  // Zero can be a valid broker value, so metric flags decide whether a live
  // account field is present instead of treating 0 as "missing".
  if (liveAccount.metricFlags) {
    return liveAccount.metricFlags[key] === true && toFiniteNumber(value) !== undefined;
  }

  const numericValue = toFiniteNumber(value);

  return numericValue !== undefined && numericValue !== 0;
}

// Chooses the live value when trustworthy; otherwise falls back to the stored snapshot or 0.
function pickAccountMetric(
  liveAccount: TradeLiveAccountMetrics,
  key: keyof LiveAccountMetricFlags,
  liveValue: unknown,
  fallbackValue: unknown,
): number {
  if (hasLiveMetric(liveAccount, key, liveValue, fallbackValue)) {
    return toFiniteNumber(liveValue) ?? 0;
  }

  return toFiniteNumber(fallbackValue) ?? 0;
}

// Merges live streaming account metrics with stored REST snapshot metrics,
// ignoring stale fields while treating an explicit broker-sent 0 as valid.
export function buildTradeAccountSummary(
  liveAccount: TradeLiveAccountMetrics,
  tradingAccount: TradeStoredAccountMetrics | null | undefined,
): TradeAccountSummary {
  // REST retains old metrics when the latest snapshot omits them. Margin Level
  // must show only a received backend value, or zero when neither source has one.
  const liveMarginLevelStale = liveAccount.staleMetricFlags?.margin_level === true;
  const fallbackMarginLevel =
    tradingAccount?.staleMetrics?.includes('marginLevel') ||
      (liveMarginLevelStale && !tradingAccount?.staleMetrics)
      ? undefined
      : tradingAccount?.marginLevel;

  const marginLevel = !liveMarginLevelStale && hasLiveMetric(
    liveAccount, 'margin_level', liveAccount.margin_level, fallbackMarginLevel,
  )
    ? toFiniteNumber(liveAccount.margin_level) ?? 0
    : toFiniteNumber(fallbackMarginLevel) ?? 0;

  const liveFloatingOrEquityStale =
    liveAccount.staleMetricFlags?.floating === true ||
    liveAccount.staleMetricFlags?.equity === true;
  const totalSwap =
    (!liveFloatingOrEquityStale ? toFiniteNumber(liveAccount.total_swap) : undefined) ??
    toFiniteNumber(tradingAccount?.totalSwap) ??
    toFiniteNumber(tradingAccount?.total_swap);

  return {
    balance: pickAccountMetric(liveAccount, 'balance', liveAccount.balance, tradingAccount?.balance),
    credit: toFiniteNumber(liveAccount.credit) ?? toFiniteNumber(tradingAccount?.credit) ?? 0,
    floating: pickAccountMetric(liveAccount, 'floating', liveAccount.floating, tradingAccount?.floating),
    equity: pickAccountMetric(liveAccount, 'equity', liveAccount.equity, tradingAccount?.equity),
    margin: pickAccountMetric(liveAccount, 'margin', liveAccount.margin, tradingAccount?.margin),
    freeMargin: pickAccountMetric(liveAccount, 'margin_free', liveAccount.margin_free, tradingAccount?.freeMargin),
    marginLevel,
    currency: liveAccount.currency || tradingAccount?.currency || '',
    ...(totalSwap !== undefined ? { totalSwap } : {}),
    ...(liveAccount.staleMetricFlags ? { staleMetricFlags: liveAccount.staleMetricFlags } : {}),
  };
}

// Returns the account-level `total_swap` to add onto unhydrated `floating` only when
// backend `floating` genuinely excludes swap (matching `Equity = Balance + Credit + FloatingPnL + TotalSwap`).
// Avoids adding stale/unverified `total_swap` or double-adding when `floating` already folds swap in.
export function resolveUnhydratedTotalSwap(summary: TradeAccountSummary): number {
  if (
    summary.staleMetricFlags?.floating === true ||
    summary.staleMetricFlags?.equity === true
  ) {
    return 0;
  }

  const totalSwap = toFiniteNumber(summary.totalSwap);
  const balance = toFiniteNumber(summary.balance);
  const credit = toFiniteNumber(summary.credit);
  const floating = toFiniteNumber(summary.floating);
  const equity = toFiniteNumber(summary.equity);
  if (
    totalSwap === undefined ||
    totalSwap === 0 ||
    balance === undefined ||
    credit === undefined ||
    floating === undefined ||
    equity === undefined ||
    equity === 0
  ) {
    return 0;
  }

  const moneyDigits = resolveAccountCurrencyDigits({ currency: summary.currency }) ?? 2;
  const tolerance = 0.5 / Math.pow(10, moneyDigits);
  const diffWithoutSwap = Math.abs(balance + credit + floating - equity);
  const diffWithSwap = Math.abs(balance + credit + floating + totalSwap - equity);
  if (diffWithSwap < tolerance && diffWithSwap < diffWithoutSwap) {
    return totalSwap;
  }

  return 0;
}

// Returns total canonical floating P/L (`profit + swap`, excluding entry commission
// already debited from settled `balance` on open) across open positions once the active
// account's positions have finished hydrating; otherwise falls back to `summaryFloating + summaryTotalSwap`.
// Matches backend `CalcEquity` (`Balance + Credit + FloatingPnL + TotalSwap === Equity`).
export function resolveTradeFloatingPnl(
  summaryFloating: number,
  positions: PositionItem[],
  hydratedLogin: string | null,
  activeLogin: number | string | null | undefined,
  quotesBySymbol: Record<string, Partial<QuoteItem> | undefined> = {},
  summaryTotalSwap = 0,
  accountCurrency?: string | null,
): number {
  const unhydratedSwap = toFiniteNumber(summaryTotalSwap) ?? 0;
  // Wait until the positions store matches the active login so we never sum an old account's trades.
  if (activeLogin === null || activeLogin === undefined) {
    return Number.isFinite(summaryFloating) ? summaryFloating + unhydratedSwap : 0;
  }

  if (hydratedLogin !== String(activeLogin)) {
    return Number.isFinite(summaryFloating) ? summaryFloating + unhydratedSwap : 0;
  }

  return sumLivePositionEquityPnl(positions, quotesBySymbol, accountCurrency, quotesBySymbol);
}

// Returns equity-basis floating P/L (`profit + swap`, excluding entry commission
// already debited from settled `balance` on open) matching backend `CalcEquity`.
export function resolveTradeEquityFloatingPnl(
  summaryFloating: number,
  positions: PositionItem[],
  hydratedLogin: string | null,
  activeLogin: number | string | null | undefined,
  quotesBySymbol: Record<string, Partial<QuoteItem> | undefined> = {},
  summaryTotalSwap = 0,
  accountCurrency?: string | null,
): number {
  const unhydratedSwap = toFiniteNumber(summaryTotalSwap) ?? 0;
  if (activeLogin === null || activeLogin === undefined) {
    return Number.isFinite(summaryFloating) ? summaryFloating + unhydratedSwap : 0;
  }

  if (hydratedLogin !== String(activeLogin)) {
    return Number.isFinite(summaryFloating) ? summaryFloating + unhydratedSwap : 0;
  }

  return sumLivePositionEquityPnl(positions, quotesBySymbol, accountCurrency, quotesBySymbol);
}

// Determines total used margin: prefers positive summary margin, then fallback
// account margin, and finally sums individual open-position margins.
export function resolveTradeUsedMargin(
  summaryMargin: number,
  fallbackAccountMargin: number | undefined,
  positions: PositionItem[],
  hydratedLogin: string | null,
  activeLogin: number | string | null | undefined,
  quotesBySymbol: Record<string, Partial<QuoteItem> | undefined> = {},
  leverage?: number,
): number {
  // Prefer an already positive broker-reported margin figure when available.
  if (Number.isFinite(summaryMargin) && summaryMargin > 0) {
    return summaryMargin;
  }

  // With no open positions, no margin collateral can be locked.
  if (positions.length === 0) {
    return 0;
  }

  // Guard against reading another account's positions while switching accounts.
  if (
    activeLogin !== null &&
    activeLogin !== undefined &&
    hydratedLogin !== null &&
    hydratedLogin !== String(activeLogin)
  ) {
    return Number.isFinite(summaryMargin) ? summaryMargin : 0;
  }

  // Next, try the fallback account-level margin before summing individual trades.
  if (
    typeof fallbackAccountMargin === 'number' &&
    Number.isFinite(fallbackAccountMargin) &&
    fallbackAccountMargin > 0
  ) {
    return fallbackAccountMargin;
  }

  return sumLivePositionMargin(positions, quotesBySymbol, leverage);
}

/**
 * Combined single-pass resolver for Trade summary live metrics (`floating`, `equityFloating`,
 * `margin`). Replaces three separate O(N) traversals over `positions` (`resolveTradeFloatingPnl` +
 * `resolveTradeEquityFloatingPnl` + `resolveTradeUsedMargin`) with one pass while preserving exact
 * hydration, fallback-margin, and login-fencing semantics.
 */
export function resolveTradeLivePositionMetrics({
  summaryFloating,
  summaryMargin,
  fallbackAccountMargin,
  positions,
  hydratedLogin,
  activeLogin,
  quotesBySymbol = {},
  leverage,
  summaryTotalSwap = 0,
  accountCurrency,
}: {
  summaryFloating: number;
  summaryMargin: number;
  fallbackAccountMargin: number | undefined;
  positions: PositionItem[];
  hydratedLogin: string | null;
  activeLogin: number | string | null | undefined;
  quotesBySymbol?: Record<string, Partial<QuoteItem> | undefined>;
  leverage?: number;
  summaryTotalSwap?: number;
  accountCurrency?: string | null;
}): {
  floating: number;
  equityFloating: number;
  margin: number;
} {
  const hasLogin = activeLogin !== null && activeLogin !== undefined;
  const loginStr = hasLogin ? String(activeLogin) : null;
  const isHydratedForActive = hasLogin && hydratedLogin === loginStr;
  const unhydratedSwap = toFiniteNumber(summaryTotalSwap) ?? 0;
  const safeUnhydratedFloating = Number.isFinite(summaryFloating)
    ? summaryFloating + unhydratedSwap
    : 0;

  // Determine whether margin can be resolved in O(1) without summing per-position margins.
  let resolvedMargin: number | null = null;
  if (Number.isFinite(summaryMargin) && summaryMargin > 0) {
    resolvedMargin = summaryMargin;
  } else if (positions.length === 0) {
    resolvedMargin = 0;
  } else if (hasLogin && hydratedLogin !== null && hydratedLogin !== loginStr) {
    resolvedMargin = Number.isFinite(summaryMargin) ? summaryMargin : 0;
  } else if (
    typeof fallbackAccountMargin === 'number' &&
    Number.isFinite(fallbackAccountMargin) &&
    fallbackAccountMargin > 0
  ) {
    resolvedMargin = fallbackAccountMargin;
  }

  const needPnlSum = isHydratedForActive;
  const needMarginSum = resolvedMargin === null;

  if (!needPnlSum && !needMarginSum) {
    return {
      floating: safeUnhydratedFloating,
      equityFloating: safeUnhydratedFloating,
      margin: resolvedMargin!,
    };
  }

  let equityFloatingSum = 0;
  let marginSum = 0;
  const now = Date.now();
  for (let i = 0; i < positions.length; i += 1) {
    const position = positions[i];
    const quote = quotesBySymbol[position.symbol];
    if (needPnlSum) {
      equityFloatingSum += resolveLivePositionEquityPnl(
        position,
        quote,
        now,
        accountCurrency,
        quotesBySymbol,
      );
    }
    if (needMarginSum) {
      marginSum += resolveLivePositionMargin(position, quote, leverage);
    }
  }

  const finalFloating = needPnlSum ? equityFloatingSum : safeUnhydratedFloating;
  return {
    floating: finalFloating,
    equityFloating: finalFloating,
    margin: needMarginSum ? marginSum : resolvedMargin!,
  };
}

// Recomputes live Equity and Free Margin from the latest floating P/L and
// margin while reusing the same object reference when nothing meaningfully changed.
export function resolveRenderableTradeAccountSummary(
  summary: TradeAccountSummary,
  floating: number,
  resolvedMargin = summary.margin,
  equityFloating = floating,
): TradeAccountSummary {
  if (!Number.isFinite(floating)) {
    return summary;
  }

  const margin =
    Number.isFinite(resolvedMargin) && resolvedMargin > 0
      ? resolvedMargin
      : summary.margin;

  // Balance is settled cash (entry commissions already debited at open).
  // `effectiveEquityFloating` already includes swap (per-position swap when hydrated,
  // or `total_swap` via `resolveUnhydratedTotalSwap` when unhydrated), matching backend `CalcEquity`.
  const moneyDigits = resolveAccountCurrencyDigits({ currency: summary.currency }) ?? 2;
  const moneyThreshold = 0.5 / Math.pow(10, moneyDigits);
  const effectiveEquityFloating = Number.isFinite(equityFloating) ? equityFloating : floating;
  const floatingChanged = Math.abs(floating - summary.floating) >= moneyThreshold;
  const marginChanged =
    Number.isFinite(margin) &&
    (!Number.isFinite(summary.margin) || Math.abs(margin - summary.margin) >= moneyThreshold);

  const equity = summary.balance + summary.credit + effectiveEquityFloating;
  const freeMargin = equity - margin;

  // Keep Margin Level synchronized with live Equity and Margin on every tick
  // (`marginLevel = margin > 0 ? (equity / margin) * 100 : 0`), matching WebTerminal
  // and MT5 so Equity, Free Margin, and Margin Level never drift apart.
  const marginLevel =
    Number.isFinite(margin) && margin > 0 && Number.isFinite(equity)
      ? (equity / margin) * 100
      : 0;
  const equityChanged =
    Number.isFinite(equity) &&
    (!Number.isFinite(summary.equity) || Math.abs(equity - summary.equity) >= moneyThreshold);

  const freeMarginChanged =
    Number.isFinite(freeMargin) &&
    (!Number.isFinite(summary.freeMargin) || Math.abs(freeMargin - summary.freeMargin) >= moneyThreshold);

  const marginLevelChanged =
    Number.isFinite(marginLevel) &&
    (!Number.isFinite(summary.marginLevel) || Math.abs(marginLevel - summary.marginLevel) >= 0.005);

  // Reuse the previous summary object if no displayed metric changed meaningfully (saves re-renders).
  if (
    !floatingChanged &&
    !marginChanged &&
    !equityChanged &&
    !freeMarginChanged &&
    !marginLevelChanged
  ) {
    return summary;
  }

  return {
    ...summary,
    floating,
    margin: Number.isFinite(margin) ? margin : summary.margin,
    equity: Number.isFinite(equity) ? equity : summary.equity,
    freeMargin: Number.isFinite(freeMargin) ? freeMargin : summary.freeMargin,
    marginLevel: Number.isFinite(marginLevel) ? marginLevel : summary.marginLevel,
  };
}

// Applies live open-position profits, swaps, commissions, and backend margins
// onto a `TradeAccountMetrics` object so summary cards stay synchronized.
export const applyLivePositionProfit = (
  metrics: TradeAccountMetrics,
  positions: readonly any[] | null | undefined,
  contractSizesBySymbol?: ReadonlyMap<string, number>,
): TradeAccountMetrics => {
  if (!Array.isArray(positions)) return metrics;

  // When there are zero open positions, floating/unrealized P/L drops to 0.
  if (positions.length === 0) {
    return {
      ...metrics,
      floatingPnL: metrics.floatingPnL === null ? null : 0,
      unrealizedPL: metrics.unrealizedPL === null ? null : 0,
    };
  }

  // Sum backend-reported used margin across every position; abort total if any position omits it.
  let positionsMargin: number | null = 0;
  for (const position of positions) {
    const positionMargin = readBackendPositionMargin(position);
    if (positionMargin === null) {
      positionsMargin = null;
      break;
    }

    positionsMargin += positionMargin;
  }

  // Prefer positive account-level margin, falling back to summed per-position margin.
  const margin =
    metrics.margin !== null && metrics.margin > 0
      ? metrics.margin
      : positionsMargin !== null && positionsMargin > 0
        ? positionsMargin
        : (metrics.margin ?? positionsMargin);

  // Sum each position's canonical equity-basis floating P/L (`grossProfit + swap`,
  // excluding entry commission already debited from settled `balance`).
  // Guard against double-counting swap/commission when callers pass already-mapped
  // `PositionItem` objects (whose `pnl` includes `swap + commission`) vs raw backend DTOs
  // (whose `profit` is gross profit only).
  let floatingPnL = 0;
  let allProfitsAvailable = true;
  for (const position of positions) {
    const resolved = resolveTradeProfit(position, contractSizesBySymbol);
    if (resolved.value === null) {
      allProfitsAvailable = false;
      break;
    }

    const swap = readBackendNumber(position?.swap ?? position?.storage) ?? 0;
    const commission = readBackendNumber(position?.commission) ?? 0;
    const isMappedPositionItem =
      position?.profit === undefined &&
      position?.unrealizedPnL === undefined &&
      position?.unrealized_pnl === undefined &&
      position?.unrealized_pl === undefined &&
      position?.pnl !== undefined;
    floatingPnL += isMappedPositionItem
      ? resolved.value - commission
      : resolved.value + swap;
  }

  // If any trade lacks a trustworthy profit value, avoid overriding equity with partial math.
  if (!allProfitsAvailable) {
    return margin === metrics.margin ? metrics : { ...metrics, margin };
  }

  // Recalculate live Equity, Free Margin, and Margin Level % from the combined floating P/L.
  const liveEquity =
    metrics.balance !== null
      ? metrics.balance + (metrics.credit ?? 0) + floatingPnL
      : metrics.equity;

  const hasBackendPositionTotals = positionsMargin !== null;
  const equity =
    (metrics.equity === null && !hasBackendPositionTotals) || liveEquity === null
      ? null
      : liveEquity;

  const freeMargin =
    (metrics.freeMargin === null && !hasBackendPositionTotals) ||
      equity === null ||
      margin === null
      ? metrics.freeMargin
      : equity - margin;

  const marginLevel =
    (metrics.marginLevel === null && !hasBackendPositionTotals) ||
      equity === null ||
      margin === null
      ? metrics.marginLevel
      : margin <= 0
        ? metrics.marginLevel !== null && metrics.marginLevel > 0
          ? metrics.marginLevel
          : null
        : (equity / margin) * 100;

  const resolvedFloating =
    metrics.floatingPnL === null && !hasBackendPositionTotals ? null : floatingPnL;
  const resolvedUnrealized =
    metrics.unrealizedPL === null && !hasBackendPositionTotals ? null : floatingPnL;

  return {
    ...metrics,
    equity,
    margin,
    freeMargin,
    marginLevel,
    floatingPnL: resolvedFloating,
    unrealizedPL: resolvedUnrealized,
  };
};

// Returns true when an account has no funds left (both Equity and Balance <= 0).
export const isAccountBlown = (
  metricsOrAccount:
    | Pick<TradeAccountMetrics, 'balance' | 'equity'>
    | { balance?: number | null; equity?: number | null }
    | null
    | undefined,
): boolean => {
  if (!metricsOrAccount) return false;
  const equity = readBackendNumber(metricsOrAccount.equity) ?? null;
  const balance = readBackendNumber(metricsOrAccount.balance) ?? null;

  return equity !== null && equity <= 0 && (balance ?? 0) <= 0;
};
