// ============================================================================
// FILE: src/market/slTpTriggerReconcileMonitor.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Lightweight, platform-neutral (Android + iOS + Web, zero RN/Zustand imports)
//   live-tick Stop Loss / Take Profit crossing detector that triggers an
//   immediate authoritative REST positions reconciliation (`GET /positions/{login}`)
//   the moment any live quote tick pinpoints or crosses an open position's SL or
//   TP level — across ALL broker/superadmin-allowed symbols and ALL 9 chart
//   timeframes (`M1, M5, M15, M30, H1, H4, D1, W1, MN`), regardless of which tab
//   or timeframe is currently visible.
//
// WHY THIS EXISTS:
//   1. When a WebSocket `position_closed` / `sl.triggered` / `tp.triggered` frame
//      is delayed, dropped, or arrives out of band, background REST polling backs
//      off to 30 seconds while WS is connected — leaving SL/TP lines visible on
//      the chart long after exact pinpoint execution.
//   2. Newly opened positions carry `clientCreatedAt` for 60 seconds; passing
//      crossed ticket IDs via `bypassOptimisticPreserveIds` guarantees an
//      authoritative REST response immediately removes & vanishes any ticket
//      that hit a tight SL/TP within 60 seconds of entry.
//   3. Zero overhead when flat or when no open position has SL/TP set (a single
//      integer length check on the hot quote-tick path).
// ============================================================================

import type { PositionItem } from '../domain/tradingModels';
import { normalizeChartOverlaySymbol } from '../features/chart/chartOverlays/symbolUtils';

export interface SlTpMonitorTickInput {
  symbol: string;
  rawSymbol?: string;
  bid: number;
  ask: number;
  rawBid?: number;
  rawAsk?: number;
  stale?: boolean;
}

export interface SlTpReconcileRuntime {
  getAccountLogin: () => string | null;
  refreshPositionsForCrossedTickets: (
    accountLogin: string,
    crossedTicketIds: readonly string[],
  ) => Promise<void> | void;
}

export type SlTpCrossReason = 'sl' | 'tp';

export interface CrossedProtectionMatch {
  ticketId: string;
  reason: SlTpCrossReason;
}

// Per-ticket cooldown between immediate crossing-triggered REST refreshes (ms).
export const SL_TP_RECONCILE_COOLDOWN_MS = 2_000;

// Bounded trailing verification delays (ms) when a crossed ticket is still open
// immediately after the first refresh (covers 50-300ms broker engine lag without
// spamming REST if the broker rejects or market is halted).
export const SL_TP_TRAILING_VERIFY_DELAYS_MS: readonly number[] = [650, 1_600];

type WatchedProtectedPosition = Readonly<{
  id: string;
  symbolUpper: string;
  normalizedSymbol: string;
  side: 'buy' | 'sell';
  sl?: number;
  tp?: number;
}>;

const normalizeExactSymbol = (symbol: unknown): string =>
  String(symbol ?? '').trim().toUpperCase();

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

// Scale-aware floating-point tolerance (1e-11 relative, floor 1e-12) so IEEE-754
// rounding noise never misses a pinpoint SL/TP touch on any asset class
// (sub-cent crypto, 5-decimal Forex, 3-decimal JPY, 2-decimal Gold/Indices/BTC)
// while remaining orders of magnitude tighter than 1 broker point.
const resolvePinpointTolerance = (targetPrice: number): number =>
  Math.max(Math.abs(targetPrice) * 1e-11, 1e-12);

/**
 * Checks whether a live quote tick matches an open position's symbol using exact
 * broker symbol matching first, with a safe canonical-symbol fallback that keeps
 * distinct quote contracts (e.g. BTCUSD vs BTCUSDT, DOGEUSD vs DOGEUSDT) separate.
 */
export const matchTickToPositionSymbol = (
  tick: Pick<SlTpMonitorTickInput, 'symbol' | 'rawSymbol'>,
  positionSymbol: string,
): boolean => {
  const posExact = normalizeExactSymbol(positionSymbol);
  if (!posExact) return false;

  const tickExact = normalizeExactSymbol(tick.symbol);
  if (tickExact && tickExact === posExact) {
    return true;
  }

  const tickRawExact = normalizeExactSymbol(tick.rawSymbol);
  if (tickRawExact && tickRawExact === posExact) {
    return true;
  }

  const posCanonical = normalizeChartOverlaySymbol(posExact);
  if (!posCanonical) return false;

  if (tickExact && normalizeChartOverlaySymbol(tickExact) === posCanonical) {
    return true;
  }

  if (tickRawExact && normalizeChartOverlaySymbol(tickRawExact) === posCanonical) {
    return true;
  }

  return false;
};

/**
 * Pure pinpoint SL/TP trigger check following MT5/RTX5 closing-side rules:
 * - BUY positions close at Bid (`bid <= sl` or `bid >= tp`)
 * - SELL positions close at Ask (`ask >= sl` or `ask <= tp`)
 *
 * Checks both displayed (`bid`/`ask`) and raw feed (`rawBid`/`rawAsk`) quotes so
 * per-group spread shaping never delays reconciliation. Because this monitor only
 * schedules a read-only authoritative REST refresh (never locally closing a trade),
 * checking both sides has zero false-close risk.
 */
export const doesQuoteCrossPositionProtection = (
  position: Pick<PositionItem, 'side' | 'sl' | 'tp'>,
  tick: Pick<SlTpMonitorTickInput, 'bid' | 'ask' | 'rawBid' | 'rawAsk'>,
): SlTpCrossReason | null => {
  const sl = isPositiveFinite(position.sl) ? position.sl : undefined;
  const tp = isPositiveFinite(position.tp) ? position.tp : undefined;
  if (sl === undefined && tp === undefined) {
    return null;
  }

  if (position.side === 'buy') {
    const bidCandidates: number[] = [];
    if (isPositiveFinite(tick.bid)) bidCandidates.push(tick.bid);
    if (isPositiveFinite(tick.rawBid) && tick.rawBid !== tick.bid) {
      bidCandidates.push(tick.rawBid);
    }
    if (bidCandidates.length === 0) return null;

    if (sl !== undefined) {
      const eps = resolvePinpointTolerance(sl);
      for (let i = 0; i < bidCandidates.length; i += 1) {
        if (bidCandidates[i] <= sl + eps) {
          return 'sl';
        }
      }
    }

    if (tp !== undefined) {
      const eps = resolvePinpointTolerance(tp);
      for (let i = 0; i < bidCandidates.length; i += 1) {
        if (bidCandidates[i] >= tp - eps) {
          return 'tp';
        }
      }
    }

    return null;
  }

  // SELL position closes at Ask.
  const askCandidates: number[] = [];
  if (isPositiveFinite(tick.ask)) askCandidates.push(tick.ask);
  if (isPositiveFinite(tick.rawAsk) && tick.rawAsk !== tick.ask) {
    askCandidates.push(tick.rawAsk);
  }
  if (askCandidates.length === 0) return null;

  if (sl !== undefined) {
    const eps = resolvePinpointTolerance(sl);
    for (let i = 0; i < askCandidates.length; i += 1) {
      if (askCandidates[i] >= sl - eps) {
        return 'sl';
      }
    }
  }

  if (tp !== undefined) {
    const eps = resolvePinpointTolerance(tp);
    for (let i = 0; i < askCandidates.length; i += 1) {
      if (askCandidates[i] <= tp + eps) {
        return 'tp';
      }
    }
  }

  return null;
};

/**
 * Pure helper returning all open positions whose SL or TP was pinpointed or crossed
 * by `tick`. Works across all broker/superadmin symbols and all timeframes.
 */
export const findCrossedProtectionMatches = (
  positions: readonly Pick<PositionItem, 'id' | 'symbol' | 'side' | 'sl' | 'tp'>[],
  tick: SlTpMonitorTickInput,
): CrossedProtectionMatch[] => {
  if (!Array.isArray(positions) || positions.length === 0 || tick.stale === true) {
    return [];
  }

  const matches: CrossedProtectionMatch[] = [];
  for (let i = 0; i < positions.length; i += 1) {
    const pos = positions[i];
    if (!pos) continue;
    const id = String(pos.id ?? '').trim();
    if (!id) continue;
    if (!isPositiveFinite(pos.sl) && !isPositiveFinite(pos.tp)) continue;
    if (!matchTickToPositionSymbol(tick, pos.symbol)) continue;

    const reason = doesQuoteCrossPositionProtection(pos, tick);
    if (reason) {
      matches.push({ ticketId: id, reason });
    }
  }

  return matches;
};

export const findCrossedProtectionTicketIds = (
  positions: readonly Pick<PositionItem, 'id' | 'symbol' | 'side' | 'sl' | 'tp'>[],
  tick: SlTpMonitorTickInput,
): string[] => findCrossedProtectionMatches(positions, tick).map((match) => match.ticketId);

// ----------------------------------------------------------------------------
// Runtime singleton state (O(1) zero-allocation fast-path when no SL/TP open)
// ----------------------------------------------------------------------------

let reconcileRuntime: SlTpReconcileRuntime | null = null;
let watchedAccountLogin: string | null = null;
let watchedProtectedPositions: WatchedProtectedPosition[] = [];
const watchedProtectedById = new Map<string, WatchedProtectedPosition>();
const lastTriggerAtByTicketId = new Map<string, number>();
const trailingAttemptCountByTicketId = new Map<string, number>();
const trailingTimerByTicketId = new Map<string, ReturnType<typeof setTimeout>>();

const clearTrailingTimerForTicket = (ticketId: string): void => {
  const handle = trailingTimerByTicketId.get(ticketId);
  if (handle !== undefined) {
    clearTimeout(handle);
    trailingTimerByTicketId.delete(ticketId);
  }
};

const clearAllTrailingTimers = (): void => {
  trailingTimerByTicketId.forEach((handle) => {
    clearTimeout(handle);
  });
  trailingTimerByTicketId.clear();
};

/**
 * Registers the positions-store reconciliation callback. Called once by
 * `positionsState.ts` so `tickProcessor.ts` never imports React Native or Zustand.
 */
export const registerSlTpReconcileRuntime = (runtime: SlTpReconcileRuntime | null): void => {
  reconcileRuntime = runtime;
};

/**
 * Updates the lightweight in-memory index of open positions carrying SL or TP.
 * Called synchronously whenever `positionsState.positions` changes.
 */
export const syncSlTpMonitorWatchedPositions = (
  positions: readonly PositionItem[],
  accountLogin?: string | null,
): void => {
  if (accountLogin !== undefined) {
    watchedAccountLogin = accountLogin ? String(accountLogin).trim() || null : null;
  }

  const nextWatched: WatchedProtectedPosition[] = [];
  const nextIds = new Set<string>();

  for (let i = 0; i < positions.length; i += 1) {
    const pos = positions[i];
    if (!pos) continue;
    const id = String(pos.id ?? '').trim();
    if (!id) continue;
    const sl = isPositiveFinite(pos.sl) ? pos.sl : undefined;
    const tp = isPositiveFinite(pos.tp) ? pos.tp : undefined;
    if (sl === undefined && tp === undefined) continue;

    const symbolUpper = normalizeExactSymbol(pos.symbol);
    if (!symbolUpper) continue;

    nextIds.add(id);
    nextWatched.push({
      id,
      symbolUpper,
      normalizedSymbol: normalizeChartOverlaySymbol(symbolUpper),
      side: pos.side === 'sell' ? 'sell' : 'buy',
      sl,
      tp,
    });
  }

  watchedProtectedPositions = nextWatched;
  watchedProtectedById.clear();
  for (let i = 0; i < nextWatched.length; i += 1) {
    watchedProtectedById.set(nextWatched[i].id, nextWatched[i]);
  }

  // Prune timers and cooldowns for tickets that closed or removed SL/TP.
  for (const ticketId of Array.from(trailingTimerByTicketId.keys())) {
    if (!nextIds.has(ticketId)) {
      clearTrailingTimerForTicket(ticketId);
      trailingAttemptCountByTicketId.delete(ticketId);
      lastTriggerAtByTicketId.delete(ticketId);
    }
  }
  for (const ticketId of Array.from(lastTriggerAtByTicketId.keys())) {
    if (!nextIds.has(ticketId)) {
      lastTriggerAtByTicketId.delete(ticketId);
      trailingAttemptCountByTicketId.delete(ticketId);
    }
  }
};

const scheduleTrailingVerification = (
  accountLogin: string,
  ticketId: string,
): void => {
  if (trailingTimerByTicketId.has(ticketId)) {
    return;
  }

  const attemptIndex = trailingAttemptCountByTicketId.get(ticketId) ?? 0;
  if (attemptIndex >= SL_TP_TRAILING_VERIFY_DELAYS_MS.length) {
    return;
  }

  const delayMs = SL_TP_TRAILING_VERIFY_DELAYS_MS[attemptIndex];
  trailingAttemptCountByTicketId.set(ticketId, attemptIndex + 1);

  const handle = setTimeout(() => {
    trailingTimerByTicketId.delete(ticketId);

    // Ticket already vanished (via WS or the immediate refresh): nothing left to do.
    if (!watchedProtectedById.has(ticketId) || !reconcileRuntime) {
      trailingAttemptCountByTicketId.delete(ticketId);
      return;
    }

    const activeLogin = reconcileRuntime.getAccountLogin() ?? watchedAccountLogin ?? accountLogin;
    if (!activeLogin || activeLogin !== accountLogin) {
      return;
    }

    try {
      const result = reconcileRuntime.refreshPositionsForCrossedTickets(activeLogin, [ticketId]);
      if (result && typeof (result as Promise<void>).then === 'function') {
        void (result as Promise<void>)
          .then(() => {
            if (watchedProtectedById.has(ticketId)) {
              scheduleTrailingVerification(activeLogin, ticketId);
            }
          })
          .catch(() => undefined);
      }
    } catch {
      // Best-effort reconciliation; never throw on timer tick.
    }
  }, delayMs);

  trailingTimerByTicketId.set(ticketId, handle);
};

/**
 * Hot-path entry point called by `tickProcessor.ts` for every accepted live quote.
 * Costs a single array-length check (zero allocations) when no open position has SL/TP.
 */
export const notifyLiveTickForSlTpMonitor = (
  tick: SlTpMonitorTickInput,
  nowMs: number = Date.now(),
): string[] => {
  // O(1) fast-path when flat or no open positions carry SL/TP.
  if (watchedProtectedPositions.length === 0 || tick.stale === true) {
    return [];
  }

  const tickExact = normalizeExactSymbol(tick.symbol);
  const tickRawExact = normalizeExactSymbol(tick.rawSymbol);
  const tickCanonical = tickExact ? normalizeChartOverlaySymbol(tickExact) : '';
  const tickRawCanonical =
    tickRawExact && tickRawExact !== tickExact
      ? normalizeChartOverlaySymbol(tickRawExact)
      : '';

  const triggeredTicketIds: string[] = [];

  for (let i = 0; i < watchedProtectedPositions.length; i += 1) {
    const pos = watchedProtectedPositions[i];
    const symbolMatches =
      (tickExact.length > 0 && pos.symbolUpper === tickExact) ||
      (tickRawExact.length > 0 && pos.symbolUpper === tickRawExact) ||
      (tickCanonical.length > 0 && pos.normalizedSymbol === tickCanonical) ||
      (tickRawCanonical.length > 0 && pos.normalizedSymbol === tickRawCanonical);

    if (!symbolMatches) {
      continue;
    }

    const crossReason = doesQuoteCrossPositionProtection(pos, tick);
    if (!crossReason) {
      // Price moved cleanly back inside the SL/TP corridor: reset episode retry cap
      // so the next genuine pinpoint touch triggers immediately again.
      if (trailingAttemptCountByTicketId.has(pos.id)) {
        trailingAttemptCountByTicketId.delete(pos.id);
      }
      clearTrailingTimerForTicket(pos.id);
      continue;
    }

    const lastTriggeredAt = lastTriggerAtByTicketId.get(pos.id) ?? 0;
    if (nowMs - lastTriggeredAt < SL_TP_RECONCILE_COOLDOWN_MS) {
      continue;
    }

    lastTriggerAtByTicketId.set(pos.id, nowMs);
    triggeredTicketIds.push(pos.id);
  }

  if (triggeredTicketIds.length === 0 || !reconcileRuntime) {
    return triggeredTicketIds;
  }

  const accountLogin = reconcileRuntime.getAccountLogin() ?? watchedAccountLogin;
  if (!accountLogin) {
    return triggeredTicketIds;
  }

  try {
    const result = reconcileRuntime.refreshPositionsForCrossedTickets(accountLogin, triggeredTicketIds);
    const scheduleTrailing = () => {
      for (let i = 0; i < triggeredTicketIds.length; i += 1) {
        const ticketId = triggeredTicketIds[i];
        if (watchedProtectedById.has(ticketId)) {
          scheduleTrailingVerification(accountLogin, ticketId);
        }
      }
    };

    if (result && typeof (result as Promise<void>).then === 'function') {
      void (result as Promise<void>).then(scheduleTrailing, () => undefined);
    } else {
      scheduleTrailing();
    }
  } catch {
    // Best-effort reconciliation; never disrupt the live quote tick pipeline.
  }

  return triggeredTicketIds;
};

/** Clears all watched SL/TP state and pending timers (used on logout / session reset). */
export const resetSlTpTriggerReconcileMonitor = (): void => {
  clearAllTrailingTimers();
  watchedAccountLogin = null;
  watchedProtectedPositions = [];
  watchedProtectedById.clear();
  lastTriggerAtByTicketId.clear();
  trailingAttemptCountByTicketId.clear();
};

/** Test-only reset that also clears any registered runtime adapter. */
export const resetSlTpTriggerReconcileMonitorForTests = (): void => {
  resetSlTpTriggerReconcileMonitor();
  reconcileRuntime = null;
};
