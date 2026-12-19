// ============================================================================
// FILE: src/query/deals.ts
// PURPOSE: TanStack Query hooks for fetching executed deal history from the
//          paged primary endpoint (`GET /api/v2/account/deals`) with automatic
//          fallback to the legacy login endpoint (`GET /api/v2/deals/{login}`).
//
// IN THE UI:
// - `useAccountDealsQuery` powers the "Deals" tab on the History screen,
//   applying the user's selected date filter (`historyRange` / `historyFromMs`
//   / `historyToMs`) and streaming partial pages into the UI as they arrive.
// - `useChartDealsQuery` powers the deal entry/exit markers drawn on the Chart
//   ("Show trade history" / deal arrows on candles), using an unfiltered
//   session-scoped cache entry so a narrow History tab date filter never hides
//   chart execution markers.
// - `useDealsQuery` powers bounded deal lookups for the Server Journal.
// ============================================================================

import { getChartDealsRefreshFrom, mergeChartDealHistory } from './chartDealRefresh';

/**
 * Contains:
 *  - useAccountDealsQuery  — deal history via GET /api/v2/account/deals
 *                            (JWT-resolved account, from/to date range)
 *  - useDealsQuery         — same source for a known login (Journal)
 *
 * Contract v3 (6.4): /account/deals is the PRIMARY source; it supports
 * limit=1000 + offset paging and every page is walked. /deals/{login} ignores
 * paging, caps at 500 rows and has no position_ticket, so it is used only as
 * a fallback when /account/deals fails. The two sources are no longer merged.
 */

// Import React hooks to keep `placeholderData` callback and derived result referentially stable across renders.
import { useCallback, useRef } from 'react';

// Import TanStack Query hooks for query execution and direct cache access.
import { useQuery, useQueryClient } from '@tanstack/react-query';

// Import deal API fetchers, error types, and response models.
import { dealsApi, fetchAccountDealHistory, InvalidDealsResponseError, type Deal, type DealHistoryResult } from '../api/deals';

// Import date-range resolver used by the History tab filter.
import { resolveEffectiveHistoryDateRange } from '../features/history/historyDateRange';

// Import hook that resolves the active MT5 account login number.
import { useResolvedTradingLogin } from '../state/tradingLogin';

// Import user preferences store for reading the History tab's selected date range.
import { useUserPreferences } from '../state/userPreferences';

// Import deal query key builder and range-filtering helpers.
import {
  buildAccountDealsQueryKey,
  filterDealsByTimeRange,
  shouldRetryDealsWithoutRange,
} from './dealsHistory';

// Import session-scoping helpers so deal caches never bleed across broker sessions.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Root query key for login-parameterized deal queries (`useDealsQuery`).
export const DEALS_KEY = 'deals';

// Root query key for account deal queries (`useAccountDealsQuery` and `useChartDealsQuery`).
export const ACCOUNT_DEALS_KEY = 'accountDeals';

/**
 * Chart history must not inherit the History screen's date filter. Keeping the
 * accountDeals root also means the existing realtime invalidation refreshes it.
 */
export const getChartDealsQueryKey = (
  cacheNamespace: string,
  login?: number,
) => [ACCOUNT_DEALS_KEY, cacheNamespace, login ?? 'session', 'chart-unfiltered'] as const;

// Builds a session-scoped query key for `useDealsQuery`, including optional `from`/`to` bounds when present.
export const getDealsQueryKey = (
  cacheNamespace: string,
  login?: number,
  from?: number,
  to?: number,
) => from === undefined && to === undefined
  ? [DEALS_KEY, cacheNamespace, login] as const
  : [DEALS_KEY, cacheNamespace, login, from ?? null, to ?? null] as const;

// Options accepted by `useAccountDealsQuery` and `useDealsQuery`.
type PollingQueryOptions = {
  enabled?: boolean;
  refetchInterval?: number | false;
  refetchOnMount?: boolean | 'always';
  staleTime?: number;
  subscribed?: boolean;
  from?: number;
  to?: number;
  login?: number;
};

// Options accepted by `useChartDealsQuery` (deliberately omits `from`, `to`, and `login`).
type ChartDealsQueryOptions = Omit<PollingQueryOptions, 'from' | 'to' | 'login'>;

const LOW_BANDWIDTH_DEALS_POLL_MS = 60_000;

type DealsNetworkQualityModule = {
  isLinkDownNetwork?: () => boolean;
  isOfflineNetwork?: () => boolean;
  isLowBandwidthNetwork?: () => boolean;
};

let cachedDealsNetworkQuality: DealsNetworkQualityModule | null = null;
const readDealsNetworkQuality = (): DealsNetworkQualityModule | null => {
  if (cachedDealsNetworkQuality) return cachedDealsNetworkQuality;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedDealsNetworkQuality = require('../utils/networkQuality') as DealsNetworkQualityModule;
    return cachedDealsNetworkQuality;
  } catch {
    return null;
  }
};

// Computes the effective polling interval when `enabled` is true, or `false` when disabled.
// Dynamically backs off to 60s on low-bandwidth links (and pauses while link-down) when no explicit override is set.
const resolvePollingRefetchInterval = (
  enabled: boolean,
  fallbackMs: number,
  override?: number | false,
): number | false | (() => number | false) => {
  if (!enabled) return false;
  if (override !== undefined) return override;
  return () => {
    const nq = readDealsNetworkQuality();
    const isHardOffline =
      typeof nq?.isLinkDownNetwork === 'function'
        ? nq.isLinkDownNetwork()
        : Boolean(nq?.isOfflineNetwork?.());
    if (isHardOffline) return false;
    if (nq?.isLowBandwidthNetwork?.()) return Math.max(fallbackMs, LOW_BANDWIDTH_DEALS_POLL_MS);
    return fallbackMs;
  };
};

// Calls the fallback `/deals/{login}` endpoint and retries without `from`/`to` if the server rejects range params.
const getLoginDealsWithRangeFallback = async (
  login: number,
  from?: number,
  to?: number,
) => {
  try {
    // Request up to 1000 deals for `login` with optional `from` and `to` timestamps.
    return await dealsApi.getDeals(login, 1000, 0, from, to);
  } catch (error) {
    // If no range parameters were sent, or the error is unrelated to range parameters, rethrow.
    if (from == null && to == null) throw error;
    if (!shouldRetryDealsWithoutRange(error)) throw error;

    // Retry without server-side range parameters and filter the returned deals client-side.
    return filterDealsByTimeRange(
      await dealsApi.getDeals(login, 1000, 0),
      from,
      to,
    );
  }
};

// Small first-page size for progressive History loads so the visible viewport paints
// from a ~15 KB payload instead of blocking on a 1,000-row (~375 KB) first response.
const VIEWPORT_FIRST_DEALS_PAGE_SIZE = 60;

// Tracks the latest in-flight paged deal walk per query key so a superseded focus/poll
// fetch can never emit out-of-order `onProgress` partial slices over newer cache data.
const runningAccountDealsLoads = new Map<string, number>();
let accountDealsLoadSequence = 0;

const beginAccountDealsLoad = (queryKey: readonly unknown[]) => {
  const key = JSON.stringify(queryKey);
  accountDealsLoadSequence += 1;
  const load = accountDealsLoadSequence;
  runningAccountDealsLoads.set(key, load);
  return {
    isSuperseded: () => runningAccountDealsLoads.get(key) !== load,
    end: () => {
      if (runningAccountDealsLoads.get(key) === load) runningAccountDealsLoads.delete(key);
    },
  };
};

// Reuses the previous `DealHistoryResult` reference when a background refetch returns
// identical deals and completeness metadata, preventing `structuralSharing: false` from
// triggering full History list remaps and iOS visual blinks on unchanged 30s/focus polls.
export function reuseUnchangedDealHistoryResult(
  previous: DealHistoryResult | undefined,
  next: DealHistoryResult,
): DealHistoryResult {
  if (!previous) return next;
  if (
    previous.complete !== next.complete ||
    previous.reason !== next.reason ||
    previous.deals.length !== next.deals.length
  ) {
    return next;
  }
  for (let i = 0; i < next.deals.length; i += 1) {
    const a = previous.deals[i];
    const b = next.deals[i];
    if (a === b) continue;
    if (
      a.ticket !== b.ticket ||
      a.order_ticket !== b.order_ticket ||
      a.position_ticket !== b.position_ticket ||
      a.symbol !== b.symbol ||
      a.action !== b.action ||
      a.entry !== b.entry ||
      a.volume !== b.volume ||
      a.price !== b.price ||
      a.profit !== b.profit ||
      a.swap !== b.swap ||
      a.commission !== b.commission ||
      a.fee !== b.fee ||
      a.time !== b.time ||
      a.comment !== b.comment ||
      a.canceled !== b.canceled
    ) {
      return next;
    }
  }
  return previous;
}

// Primary fetcher: walks `/account/deals` pages first, falling back to `/deals/{login}` only when `/account/deals` fails with a non-schema error.
const fetchAccountDealsWithLoginFallback = async (
  login: number | undefined,
  from?: number,
  to?: number,
  onProgress?: (partial: DealHistoryResult) => void,
): Promise<DealHistoryResult> => {
  try {
    // Walk the paged `/account/deals` endpoint, using a compact viewport-first page 0 when streaming progress.
    const result = onProgress
      ? await fetchAccountDealHistory({ from, to, initialPageSize: VIEWPORT_FIRST_DEALS_PAGE_SIZE, onProgress })
      : await fetchAccountDealHistory({ from, to });

    // Enforce the requested `[from, to)` window client-side in case the server ignored range params.
    return { ...result, deals: filterDealsByTimeRange(result.deals, from, to) };
  } catch (accountError) {
    // Corrupt successful responses must not be disguised by a limited fallback.
    if (login == null || accountError instanceof InvalidDealsResponseError) throw accountError;
    try {
      // Fall back to `/deals/{login}` and mark the result as incomplete (`legacy-fallback`).
      return {
        deals: filterDealsByTimeRange(await getLoginDealsWithRangeFallback(login, from, to), from, to),
        complete: false, reason: 'legacy-fallback', fullFetchedAt: Date.now(),
      };
    } catch { throw accountError; }
  }
};


// ─────────────────────────────────────────────────────────────────────────────
// TanStack Query hook for account deal history (JWT-resolved, date-range aware).
// Used by the History screen's "Deals" tab — respects the date range the user
// selected in HistoryFilterScreen (stored as historyFromMs / historyToMs).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch deal history for the authenticated user's account.
 * Reads `historyFromMs` / `historyToMs` from user preferences and converts them
 * to Unix second timestamps for the `from` / `to` query parameters.
 *
 * Polls every 10 seconds (deals change less often than live positions).
 */
export function useAccountDealsQuery(options: PollingQueryOptions = {}) {
  // Access the shared QueryClient for incremental refresh and progressive page updates.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for this session.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Resolve the active MT5 account login number.
  const resolvedLogin = useResolvedTradingLogin();
  const login = options.login ?? resolvedLogin;

  // Read the user's selected History tab date preset and custom millisecond bounds.
  const historyRange = useUserPreferences((s) => s.historyRange);
  const historyFromMs = useUserPreferences((s) => s.historyFromMs);
  const historyToMs = useUserPreferences((s) => s.historyToMs);

  // Compute the effective `[fromMs, toMs]` window from the preset or custom dates.
  const { fromMs, toMs } = resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs);

  // Convert ms to Unix seconds for the API (null means omit the param).
  // Gateway `GET /account/deals` applies inclusive `time <= to`, whereas local
  // `filterDealsByTimeRange` uses an exclusive upper bound (`time < toExclusive`).
  const from = fromMs != null ? Math.floor(fromMs / 1000) : undefined;
  const to = toMs != null ? Math.floor(toMs / 1000) : undefined;
  const toExclusive = to != null ? to + 1 : undefined;

  // Enable only when a broker session is active and the caller has not disabled the hook.
  const enabled = Boolean(session) && (options.enabled ?? true);

  // Build the session- and range-scoped query key.
  const queryKey = buildAccountDealsQueryKey(cacheNamespace, login, from, to);

  // Cache the derived placeholder snapshot by `(source, from, toExclusive)` and keep the
  // `placeholderData` callback identity stable via `useCallback`. Because this query sets
  // `structuralSharing: false`, returning a freshly allocated `{ ...cachedChartDeals, deals }`
  // object on every call causes TanStack Query `observer.updateResult()` / React 19
  // `useSyncExternalStore` (`updateStoreInstance`) to loop infinitely (`Maximum update depth
  // exceeded`) when `subscribed` flips `true -> false` on app backgrounding (`RTX5-MOBILE-2`).
  const placeholderCacheRef = useRef<{
    source: DealHistoryResult;
    from: number | undefined;
    toExclusive: number | undefined;
    result: DealHistoryResult;
  } | null>(null);

  const resolvePlaceholderData = useCallback(
    (previousData: DealHistoryResult | undefined): DealHistoryResult | undefined => {
      if (previousData) return previousData;
      const cachedChartDeals = queryClient.getQueryData?.<DealHistoryResult>(
        getChartDealsQueryKey(cacheNamespace, login),
      );

      if (!cachedChartDeals) return undefined;

      const cached = placeholderCacheRef.current;
      if (
        cached &&
        cached.source === cachedChartDeals &&
        cached.from === from &&
        cached.toExclusive === toExclusive
      ) {
        return cached.result;
      }

      const filteredDeals = filterDealsByTimeRange(cachedChartDeals.deals, from, toExclusive);
      const nextResult: DealHistoryResult =
        filteredDeals === cachedChartDeals.deals
          ? cachedChartDeals
          : {
            ...cachedChartDeals,
            deals: filteredDeals,
          };
      placeholderCacheRef.current = {
        source: cachedChartDeals,
        from,
        toExclusive,
        result: nextResult,
      };
      return nextResult;
    },
    [cacheNamespace, from, login, queryClient, toExclusive],
  );

  // Register the TanStack Query observer for account deals.
  const query = useQuery({
    queryKey,
    queryFn: () => {
      const load = beginAccountDealsLoad(queryKey);
      return runSessionBoundQuery(
        cacheNamespace,
        async () => {
          const existingForKey = queryClient.getQueryData?.<DealHistoryResult>(queryKey);
          const chartDealsKey = getChartDealsQueryKey(cacheNamespace, login);

          // When fetching all-time deals (`from` and `to` undefined), try an incremental delta refresh first.
          if (from === undefined && to === undefined) {
            const previous =
              existingForKey ??
              queryClient.getQueryData?.<DealHistoryResult>(chartDealsKey);

            const refreshFrom = getChartDealsRefreshFrom(previous);
            if (refreshFrom !== undefined && previous) {
              const incoming = await fetchAccountDealsWithLoginFallback(login, refreshFrom);
              const merged = mergeChartDealHistory(previous, incoming);
              const stableMerged = reuseUnchangedDealHistoryResult(existingForKey, merged);

              // Keep the chart's unfiltered deals cache synchronized only when its deals actually changed.
              const existingChartDeals = queryClient.getQueryData?.<DealHistoryResult>(chartDealsKey);
              const nextChartDeals = reuseUnchangedDealHistoryResult(existingChartDeals, stableMerged);
              if (nextChartDeals !== existingChartDeals) {
                queryClient.setQueryData?.(chartDealsKey, nextChartDeals);
              }

              return stableMerged;
            }
          }

          // Stream compact page-0 `onProgress` snapshots ONLY on a genuine cold load (no deals
          // cached for this key yet). Refreshing an already-populated cache must fetch offscreen
          // and commit atomically so focus/30s refetches never truncate a full list down to 60
          // deals (`complete: false`) and blink History totals/rows on iOS & Android.
          const hasCachedDeals = Boolean(existingForKey && existingForKey.deals.length > 0);
          const onColdProgress = hasCachedDeals
            ? undefined
            : (partial: DealHistoryResult) => {
              if (load.isSuperseded() || partial.deals.length === 0) return;
              queryClient.setQueryData?.(queryKey, {
                ...partial,
                deals: filterDealsByTimeRange(partial.deals, from, toExclusive),
              });
            };

          const result = await fetchAccountDealsWithLoginFallback(login, from, to, onColdProgress);
          const stableResult = reuseUnchangedDealHistoryResult(existingForKey, result);

          // If this was an unfiltered all-time fetch, also seed the chart's unfiltered deals cache when changed.
          if (from === undefined && to === undefined && stableResult.deals.length > 0) {
            const existingChartDeals = queryClient.getQueryData?.<DealHistoryResult>(chartDealsKey);
            const nextChartDeals = reuseUnchangedDealHistoryResult(existingChartDeals, stableResult);
            if (nextChartDeals !== existingChartDeals) {
              queryClient.setQueryData?.(chartDealsKey, nextChartDeals);
            }
          }

          return stableResult;
        },
      ).finally(load.end);
    },

    // Seed placeholder data from `previousData` or by memoized filtering of cached chart deals.
    placeholderData: resolvePlaceholderData,
    enabled,
    structuralSharing: false,
    refetchInterval: resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval),
    refetchIntervalInBackground: false,
    refetchOnMount: options.refetchOnMount,
    staleTime: options.staleTime ?? 30_000,
    subscribed: options.subscribed,
  });

  // Unwrap `deals`, `complete`, and `reason` onto the returned query result for consumers.
  return { ...query, data: query.data?.deals, historyComplete: query.data?.complete, historyIncompleteReason: query.data?.reason };
}

// ─────────────────────────────────────────────────────────────────────────────
// TanStack Query hook for login-based deal history.
// Kept for cases where the MT5 login is known but no JWT-based account is set
// (e.g. admin viewing another account's deals).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Load all available executions for chart entry/exit markers from the paged
 * /account/deals source (login endpoint only as a fallback). This
 * deliberately has no from/to options and never reads the History date filter.
 */
export function useChartDealsQuery(
  login: number | undefined,
  options: ChartDealsQueryOptions = {},
) {
  // Access the shared QueryClient to read the previous snapshot for incremental delta refresh.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for this session.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable only when a broker session is active and the caller allows execution.
  const enabled = Boolean(session) && (options.enabled ?? true);

  // Build the unfiltered chart deals query key under the `accountDeals` root.
  const queryKey = getChartDealsQueryKey(cacheNamespace, login);
  const query = useQuery({
    queryKey,
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      async () => {
        const previous = queryClient.getQueryData<DealHistoryResult>(queryKey);

        // Periodic full reconciliation covers backdated or corrected executions.
        const from = getChartDealsRefreshFrom(previous);
        if (from === undefined || !previous) {
          const fetched = await fetchAccountDealsWithLoginFallback(login);
          return reuseUnchangedDealHistoryResult(previous, fetched);
        }

        const incoming = await fetchAccountDealsWithLoginFallback(login, from);

        return reuseUnchangedDealHistoryResult(previous, mergeChartDealHistory(previous, incoming));
      },
    ),
    enabled,
    structuralSharing: false,
    refetchInterval: resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval),
    refetchIntervalInBackground: false,
    refetchOnMount: options.refetchOnMount,
    staleTime: options.staleTime ?? 30_000,
    subscribed: options.subscribed,
  });

  return { ...query, data: query.data?.deals, historyComplete: query.data?.complete, historyIncompleteReason: query.data?.reason };
}

/**
 * Fetch deal history for a specific MT5 account login.
 *
 * @param login - MT5 account login number (pass undefined to disable the query)
 */
export function useDealsQuery(
  login: number | undefined,
  options: PollingQueryOptions = {},
) {
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for this session.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable only when a session and login are present and the caller allows execution.
  const enabled = Boolean(session) && !!login && (options.enabled ?? true);

  // Read optional explicit Unix second bounds passed by callers such as the Journal screen.
  const from = options.from;
  const to = options.to;
  const queryKey = getDealsQueryKey(cacheNamespace, login, from, to);
  const query = useQuery({
    queryKey,
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      async () => {
        const existing = queryClient.getQueryData?.<DealHistoryResult>(queryKey);
        const fetched = await fetchAccountDealsWithLoginFallback(login, from, to);
        return reuseUnchangedDealHistoryResult(existing, fetched);
      },
    ),
    enabled,
    structuralSharing: false,
    refetchInterval: resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval),
    refetchIntervalInBackground: false,
    refetchOnMount: options.refetchOnMount,
    staleTime: options.staleTime ?? 25_000,
    subscribed: options.subscribed,
  });

  return { ...query, data: query.data?.deals, historyComplete: query.data?.complete, historyIncompleteReason: query.data?.reason };
}
