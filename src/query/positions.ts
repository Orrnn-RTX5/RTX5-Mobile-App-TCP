// ============================================================================
// FILE: src/query/positions.ts
// PURPOSE: TanStack Query hooks for fetching open positions (`usePositionsQuery`),
//          closed position history (`usePositionHistoryQuery`), and closing an
//          open position (`useClosePositionMutation`), all scoped to the active
//          broker session namespace.
//
// IN THE UI:
// - `usePositionsQuery` maps raw backend position DTOs into `PositionItem` rows
//   (computing net P/L as `profit + swap + commission`) using a module-stable
//   selector so unrelated parent renders never re-map unchanged rows.
// - `usePositionHistoryQuery` powers the "Positions" sub-tab on the History
//   screen, closed-trade markers on the Chart, and bounded history lookups in
//   the Server Journal. Streams partial time-window results into the UI via
//   `onProgress` and aborts superseded walks when a new close invalidates the
//   query.
// - `useClosePositionMutation` closes an open position by ticket ID and
//   invalidates positions, position history, deals, account summary, and
//   transactions for the active session.
// ============================================================================


// Import React `useCallback` to keep `placeholderData` callback identity stable across renders.
import { useCallback } from 'react';

// Import TanStack Query hooks for queries, mutations, and cache invalidation.
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

// Import the positions API client and raw DTO types.
import { positionsApi, Position, ClosedPosition } from '../api/positions';

// Import the UI-facing `PositionItem` domain model.
import { PositionItem } from '../domain/tradingModels';

// Import session-scoping helpers so position queries and mutations stay bound to the active session.
import {
  getSessionQueryCacheNamespace,
  invalidateSessionQueryRoots,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Root query key for open positions cache entries.
export const POSITIONS_KEY = 'positions';

// Root query key for closed position history cache entries.
export const POSITION_HISTORY_KEY = 'positionHistory';

/**
 * Safety-net poll for closed-position history. Closes already refresh it at
 * once: a trade-socket close event, a row that shows volume leaving a
 * position (how the gateway reports a partial close), and a position missing
 * from the open-positions reconciliation all invalidate this root. The poll
 * only covers a missed signal. It is kept slow on purpose: one load walks
 * several from/to windows, and the gateway (`GetPositionHistory`) writes a
 * "Position history loaded" row to the account journal for every request.
 * A fast poll fills the journal's 1000-row window with those rows and pushes
 * the trade rows, and the latency they carry, out of it.
 */
export const POSITION_HISTORY_FALLBACK_POLL_MS = 5 * 60_000;

/**
 * Poll cadence while the last load failed. A failed walk can leave only the
 * windows it had already read in the cache, so it is retried quickly instead
 * of waiting for the slow safety-net poll.
 */
export const POSITION_HISTORY_RETRY_POLL_MS = 30_000;

// Selects the 30-second retry cadence after a failed load, or the 5-minute safety-net poll when healthy.
export const resolvePositionHistoryPollMs = (lastLoadFailed: boolean): number =>
  lastLoadFailed ? POSITION_HISTORY_RETRY_POLL_MS : POSITION_HISTORY_FALLBACK_POLL_MS;

/**
 * The running load of each history query. A refetch that replaces a running
 * load (every invalidation after a close does) drops its result but cannot
 * stop its requests, so each load asks here whether it is still the latest
 * and stops itself once it is not.
 */
const runningPositionHistoryLoads = new Map<string, number>();
let positionHistoryLoadSequence = 0;

// Reuses the previous closed-position array reference when a focus or safety-net refresh
// returns identical rows, preventing `structuralSharing: false` from remapping and blinking
// the History list when nothing changed on the server.
export function reuseUnchangedClosedPositions(
  previous: ClosedPosition[] | undefined,
  next: ClosedPosition[],
): ClosedPosition[] {
  if (!previous || previous.length !== next.length) return next;
  for (let i = 0; i < next.length; i += 1) {
    const a = previous[i];
    const b = next[i];
    if (a === b) continue;
    if (
      a.ticket !== b.ticket ||
      a.account_login !== b.account_login ||
      a.symbol !== b.symbol ||
      a.side !== b.side ||
      a.volume !== b.volume ||
      a.price_open !== b.price_open ||
      a.price_close !== b.price_close ||
      a.price_current !== b.price_current ||
      a.price_sl !== b.price_sl ||
      a.price_tp !== b.price_tp ||
      a.profit !== b.profit ||
      a.swap !== b.swap ||
      a.commission !== b.commission ||
      a.time_create !== b.time_create ||
      a.time_update !== b.time_update ||
      a.time_close !== b.time_close ||
      a.comment !== b.comment
    ) {
      return next;
    }
  }
  return previous;
}

// Registers a new multi-window history load for `queryKey` and returns a handle to check or clean up its sequence ID.
const beginPositionHistoryLoad = (queryKey: readonly unknown[]) => {
  const key = JSON.stringify(queryKey);
  positionHistoryLoadSequence += 1;
  const load = positionHistoryLoadSequence;
  runningPositionHistoryLoads.set(key, load);

  return {
    // Returns true if a newer load has started for the same `queryKey`, signalling the window walker to stop early.
    isSuperseded: () => runningPositionHistoryLoads.get(key) !== load,

    // Removes this load from the tracking map when it finishes, if it was still the latest load.
    end: () => {
      if (runningPositionHistoryLoads.get(key) === load) runningPositionHistoryLoads.delete(key);
    },
  };
};

// Builds the session-scoped query key tuple for open positions.
export const getPositionsQueryKey = (
  cacheNamespace: string,
  login?: number,
) => [POSITIONS_KEY, cacheNamespace, login] as const;

// Builds the session-scoped query key tuple for closed position history (compact for all-time, extended when bounded).
export const getPositionHistoryQueryKey = (
  cacheNamespace: string,
  login?: number,
  pageLimit?: number,
  maxPages?: number,
  from?: number,
  to?: number,
) => pageLimit === undefined && maxPages === undefined && from === undefined && to === undefined
  ? [POSITION_HISTORY_KEY, cacheNamespace, login] as const
  : [
    POSITION_HISTORY_KEY,
    cacheNamespace,
    login,
    pageLimit ?? null,
    maxPages ?? null,
    from ?? null,
    to ?? null,
  ] as const;

// Options accepted by `usePositionsQuery` and `usePositionHistoryQuery`.
type PollingQueryOptions = {
  enabled?: boolean;
  refetchInterval?: number | false;
  refetchOnMount?: boolean | 'always';
  staleTime?: number;
  subscribed?: boolean;

  /**
   * @deprecated The v3 history endpoint ignores limit/offset. Kept only so
   * existing callers keep an isolated cache entry; it is not sent.
   */
  pageLimit?: number;

  /** Maximum number of from/to time windows to walk (see closedHistory.ts). */
  maxPages?: number;

  /** Optional history range in unix seconds. */
  from?: number;
  to?: number;
};

type DevicePerformanceTierModule = {
  shouldConserveDeviceMemory?: () => boolean;
};

let cachedDevicePerformanceTierModule: DevicePerformanceTierModule | null | undefined;
const readShouldConserveDeviceMemory = (): boolean => {
  if (cachedDevicePerformanceTierModule !== undefined) {
    return Boolean(cachedDevicePerformanceTierModule?.shouldConserveDeviceMemory?.());
  }
  try {
    // Lazy require preserves isolated VM sandbox tests that whitelist static imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedDevicePerformanceTierModule = require('../utils/devicePerformanceTier') as DevicePerformanceTierModule;
  } catch {
    cachedDevicePerformanceTierModule = null;
  }
  return Boolean(cachedDevicePerformanceTierModule?.shouldConserveDeviceMemory?.());
};

// Computes the effective polling interval when `enabled` is true, or `false` when disabled.
// On memory-conserving devices the fallback poll doubles (5s -> 10s) to cut GC churn;
// caller overrides and WebSocket real-time updates are untouched.
const resolvePollingRefetchInterval = (
  enabled: boolean,
  fallbackMs: number,
  override?: number | false,
) => {
  if (!enabled) return false;
  if (override !== undefined) return override;
  return readShouldConserveDeviceMemory() ? fallbackMs * 2 : fallbackMs;
};

type MarketOrderBurstModule = {
  hasPendingMarketOrders?: () => boolean;
  isMarketOrderBurstActive?: () => boolean;
};

type PositionsMutationBarrierModule = {
  hasProtectedPositionsMutation?: () => boolean;
};

let cachedMarketOrderBurstModule: MarketOrderBurstModule | null | undefined;
const readMarketOrderBurstModule = (): MarketOrderBurstModule | null => {
  if (cachedMarketOrderBurstModule !== undefined) return cachedMarketOrderBurstModule;
  try {
    // Lazy require preserves isolated VM sandbox tests that whitelist static imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedMarketOrderBurstModule = require('../api/orders/marketOrderInFlight') as MarketOrderBurstModule;
    return cachedMarketOrderBurstModule;
  } catch {
    cachedMarketOrderBurstModule = null;
    return null;
  }
};

let cachedPositionsBarrierModule: PositionsMutationBarrierModule | null | undefined;
const readPositionsBarrierModule = (): PositionsMutationBarrierModule | null => {
  if (cachedPositionsBarrierModule !== undefined) return cachedPositionsBarrierModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedPositionsBarrierModule = require('../state/positionsMutationBarrier') as PositionsMutationBarrierModule;
    return cachedPositionsBarrierModule;
  } catch {
    cachedPositionsBarrierModule = null;
    return null;
  }
};

const shouldDeferPositionsPollForTradeBurst = (): boolean => {
  const burstMod = readMarketOrderBurstModule();
  if (burstMod?.isMarketOrderBurstActive?.() || burstMod?.hasPendingMarketOrders?.()) {
    return true;
  }
  const barrierMod = readPositionsBarrierModule();
  return Boolean(barrierMod?.hasProtectedPositionsMutation?.());
};

// ─────────────────────────────────────────────────────────────────────────────
// TanStack Query hooks for the Positions API.
// These hooks wrap the positionsApi functions and provide:
//   • Automatic caching & background refetch
//   • Optimistic cache invalidation on mutations
//   • Consistent query key namespacing for cross-component cache sharing
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Maps a raw Position DTO from the API into the app's PositionItem model.
 * Centralizes the DTO → UI transformation so all consumers get consistent data.
 */
function mapPositionToItem(dto: Position): PositionItem {
  const openTimeMs = Number(dto.time_create) * 1000;
  const openDate = Number.isFinite(openTimeMs) ? new Date(openTimeMs) : null;
  const openTime = openDate && Number.isFinite(openDate.getTime()) ? openDate.toISOString() : '';

  return {
    id: String(dto.ticket),
    symbol: dto.symbol,
    side: dto.side,
    volume: dto.volume,
    openPrice: dto.price_open,
    currentPrice: dto.price_current,

    // Backend `profit` is price profit. The row P/L shown to users is net P/L,
    // so swap and commission must be included exactly once. The v3 gateway
    // does not send `commission`; a missing value means 0.
    pnl: dto.profit + (dto.swap || 0) + (dto.commission || 0),
    swap: dto.swap || 0,
    commission: dto.commission || 0,
    openTime,
    sl: dto.price_sl || 0,
    tp: dto.price_tp || 0,
  };
}

// QueryObserver reuses its selected result when both data and selector are
// unchanged. A render-local callback defeats that reuse on every parent render.
const selectPositionItems = (data: Position[]): PositionItem[] => data.map(mapPositionToItem);

/**
 * Fetch open positions for a trading account.
 * Auto-refreshes every 5 seconds while the component is mounted.
 *
 * @param login - MT5 account login number (pass undefined to disable the query)
 */
export function usePositionsQuery(
  login: number | undefined,
  options: PollingQueryOptions = {},
) {
  const queryClient = typeof useQueryClient === 'function' ? useQueryClient() : undefined;

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable only when a session and login exist and the caller allows execution.
  const enabled = Boolean(session) && !!login && (options.enabled ?? true);
  const queryKey = getPositionsQueryKey(cacheNamespace, login);

  // Register and return the TanStack Query observer for open positions.
  return useQuery({
    queryKey,
    queryFn: async () => {
      const previous = queryClient?.getQueryData?.<Position[]>(queryKey);
      // Defer background open-positions polls while a market-order burst or protected
      // position mutation is active so rapid trade taps never contend on bridge sockets.
      // Cold loads (`previous === undefined`) and post-trade refreshes run immediately.
      if (previous !== undefined && shouldDeferPositionsPollForTradeBurst()) {
        return previous;
      }

      return runSessionBoundQuery(
        cacheNamespace,
        () => positionsApi.getPositions(login!),
      );
    },
    enabled,
    staleTime: options.staleTime ?? 4_000,
    refetchInterval: resolvePollingRefetchInterval(enabled, 5000, options.refetchInterval),
    refetchIntervalInBackground: false,
    select: selectPositionItems,
  });
}

/**
 * Fetch closed position history for a trading account.
 *
 * @param login - MT5 account login number (pass undefined to disable the query)
 */
export function usePositionHistoryQuery(
  login: number | undefined,
  options: PollingQueryOptions = {},
) {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);
  const enabled = Boolean(session) && !!login && (options.enabled ?? true);
  const queryKey = getPositionHistoryQueryKey(
    cacheNamespace,
    login,
    options.pageLimit,
    options.maxPages,
    options.from,
    options.to,
  );

  // Keep `placeholderData` callback identity stable across renders so `structuralSharing: false`
  // + `subscribed` background flips never trigger React 19 `updateStoreInstance` loops (`RTX5-MOBILE-2`).
  const resolvePlaceholderData = useCallback(
    (previousData: ClosedPosition[] | undefined): ClosedPosition[] | undefined => {
      if (previousData) return previousData;
      if (options.pageLimit !== undefined || options.maxPages !== undefined) return undefined;

      return queryClient.getQueryData?.<ClosedPosition[]>(
        getPositionHistoryQueryKey(cacheNamespace, login),
      );
    },
    [cacheNamespace, login, options.maxPages, options.pageLimit, queryClient],
  );

  return useQuery({
    queryKey,
    queryFn: () => {
      const load = beginPositionHistoryLoad(queryKey);
      const existingForKey = queryClient.getQueryData?.<ClosedPosition[]>(queryKey);
      const existingUpdatedAt = queryClient.getQueryState?.(queryKey)?.dataUpdatedAt ?? 0;
      const hasLiveCachedRows = Boolean(
        existingForKey && existingForKey.length > 0 && existingUpdatedAt > 0,
      );

      return runSessionBoundQuery(
        cacheNamespace,
        async () => {
          const fetched = await positionsApi.getPositionHistory(login!, {
            maxWindows: options.maxPages,
            from: options.from,
            to: options.to,
            dedupScope: cacheNamespace,
            isSuperseded: load.isSuperseded,
            onProgress: (partial) => {
              // Stream progressive multi-window snapshots only on cold loads (or when expanding
              // a disk-hydrated stub without shrinking it). Never truncate an already-loaded
              // live multi-window cache down to Window 1 during a focus or safety-net refresh.
              if (partial.length === 0 || load.isSuperseded() || hasLiveCachedRows) return;
              if (existingForKey && partial.length < existingForKey.length) return;
              queryClient.setQueryData?.(queryKey, partial);
            },
          });
          return reuseUnchangedClosedPositions(existingForKey, fetched);
        },
      ).finally(load.end);
    },
    placeholderData: resolvePlaceholderData,
    enabled,
    structuralSharing: false,
    refetchInterval: enabled
      ? options.refetchInterval
        ?? ((query) => resolvePositionHistoryPollMs(query.state.status === 'error'))
      : false,
    refetchIntervalInBackground: false,
    refetchOnMount: options.refetchOnMount,

    // An invalidation always marks the data stale, so a close is never served
    // from cache. Without one, re-entering a screen must not repeat the walk.
    staleTime: options.staleTime ?? POSITION_HISTORY_FALLBACK_POLL_MS,
    subscribed: options.subscribed,
  });
}

/**
 * Mutation to close an open position by its ticket ID.
 * On success, invalidates positions, account summary, and transactions caches.
 */
export function useClosePositionMutation() {
  // Access the shared QueryClient to invalidate affected caches after a position is closed.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Register and return the mutation hook.
  return useMutation({
    // Non-idempotent position close: never retry automatically.
    retry: false,
    mutationFn: (ticketId: string | number) => runSessionBoundQuery(
      cacheNamespace,
      () => positionsApi.closePosition(ticketId),
    ),
    onSuccess: () => {
      // Immediately refresh active Trade/Account summary caches, and mark bulky historical
      // roots stale lazily (`refetchType: 'none'`) so closing a position never triggers a
      // 6-endpoint background history waterfall while the user is still on the Trade screen.
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [
        POSITIONS_KEY,
        'accountSummary',
      ]);
      void invalidateSessionQueryRoots(
        queryClient,
        cacheNamespace,
        [POSITION_HISTORY_KEY, 'deals', 'accountDeals', 'transactions'],
        { refetchType: 'none' },
      );
    },
  });
}
