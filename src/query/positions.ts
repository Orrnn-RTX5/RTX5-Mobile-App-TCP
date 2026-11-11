/**
 * Core module: positions.ts
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { positionsApi, Position, ClosedPosition } from '../api/positions';
import { PositionItem } from '../domain/tradingModels';
import {
  getSessionQueryCacheNamespace,
  invalidateSessionQueryRoots,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

export const POSITIONS_KEY = 'positions';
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

const beginPositionHistoryLoad = (queryKey: readonly unknown[]) => {
  const key = JSON.stringify(queryKey);
  positionHistoryLoadSequence += 1;
  const load = positionHistoryLoadSequence;
  runningPositionHistoryLoads.set(key, load);
  return {
    isSuperseded: () => runningPositionHistoryLoads.get(key) !== load,
    end: () => {
      if (runningPositionHistoryLoads.get(key) === load) runningPositionHistoryLoads.delete(key);
    },
  };
};

export const getPositionsQueryKey = (
  cacheNamespace: string,
  login?: number,
) => [POSITIONS_KEY, cacheNamespace, login] as const;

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

const resolvePollingRefetchInterval = (
  enabled: boolean,
  fallbackMs: number,
  override?: number | false,
) => (enabled ? (override ?? fallbackMs) : false);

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
    openTime: new Date(dto.time_create * 1000).toISOString(),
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
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);
  const enabled = Boolean(session) && !!login && (options.enabled ?? true);
  return useQuery({
    queryKey: getPositionsQueryKey(cacheNamespace, login),
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => positionsApi.getPositions(login!),
    ),
    enabled,
    refetchInterval: resolvePollingRefetchInterval(enabled, 5000, options.refetchInterval),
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
  return useQuery({
    queryKey,
    queryFn: () => {
      const load = beginPositionHistoryLoad(queryKey);
      return runSessionBoundQuery(
        cacheNamespace,
        () => positionsApi.getPositionHistory(login!, {
          maxWindows: options.maxPages,
          from: options.from,
          to: options.to,
          isSuperseded: load.isSuperseded,
          onProgress: (partial) => {
            if (partial.length > 0) {
              queryClient.setQueryData?.(queryKey, partial);
            }
          },
        }),
      ).finally(load.end);
    },
    placeholderData: (previousData) => {
      if (previousData) return previousData;
      if (options.pageLimit !== undefined || options.maxPages !== undefined) return undefined;
      return queryClient.getQueryData?.<ClosedPosition[]>(
        getPositionHistoryQueryKey(cacheNamespace, login),
      );
    },
    enabled,
    refetchInterval: enabled
      ? options.refetchInterval
        ?? ((query) => resolvePositionHistoryPollMs(query.state.status === 'error'))
      : false,
    refetchOnMount: options.refetchOnMount,
    // An invalidation always marks the data stale, so a close is never served
    // from cache. Without one, re-entering a screen must not repeat the walk.
    staleTime: options.staleTime ?? POSITION_HISTORY_FALLBACK_POLL_MS,
    subscribed: options.subscribed,
  });
}

/**
 * Mutation to close an open position by its ticket ID.
 * On success, invalidates positions, account summary, exposure, and transactions caches.
 */
export function useClosePositionMutation() {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  return useMutation({
    mutationFn: (ticketId: string | number) => runSessionBoundQuery(
      cacheNamespace,
      () => positionsApi.closePosition(ticketId),
    ),
    onSuccess: () => {
      // Invalidate all caches that could be affected by closing a position
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [
        POSITIONS_KEY,
        POSITION_HISTORY_KEY,
        'deals',
        'accountDeals',
        'accountSummary',
        'transactions',
      ]);
    },
  });
}
