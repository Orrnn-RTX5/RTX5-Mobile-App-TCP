// ============================================================================
// FILE: src/query/marketStatus.ts
// PURPOSE: TanStack Query hook (`useMarketStatus`) for querying whether a
//          specific trading symbol's market session is currently open or closed
//          (`GET /api/v2/market/status/{symbol}`), scoped to the active broker
//          session namespace.
//
// IN THE UI:
// - Powers the Market Open / Market Closed status badges and trade-availability
//   checks on the Chart screen, Order Ticket screen, and Symbol Specification
//   screen.
// - Supports a separate `pollingEnabled` flag so a pre-warmed Chart surface can
//   read or fetch market status once without polling every 30 seconds while
//   the Chart tab is hidden.
// ============================================================================

/**
 * TanStack Query hook for the market status API.
 *
 * Hook:
 *  useMarketStatus(symbol) — GET /api/v2/market/status/{symbol}
 *                             Polls every 30s to track session changes.
 */

// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import the API fetcher for `/api/v2/market/status/{symbol}`.
import { fetchMarketStatus, type MarketStatusDTO } from '../api/marketStatus';

// Import user preferences store to check whether the user is logged in.
import { useUserPreferences } from '../state/userPreferences';
import { registerMemoryPressureListener } from '../utils/memoryPressure';

// Import session-scoping helpers so market status never leaks across broker sessions.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { createBoundedQueryRetry } from './retryPolicy';

// Root query key identifier for symbol market-status cache entries.
export const MARKET_STATUS_KEY = 'market-status';

// Lightweight in-memory snapshot map populated from the bulk `/market/status`
// catalog fetch at startup so `useMarketStatus` gets instant initial data
// without eagerly allocating 200-1,000 individual TanStack Query instances.
let seededMarketStatusNamespace = '';
let seededMarketStatusUpdatedAt = 0;
const seededMarketStatusBySymbol = new Map<string, MarketStatusDTO>();

export function primeMarketStatusSnapshotCache(
  cacheNamespace: string,
  rows: readonly MarketStatusDTO[],
  updatedAt = Date.now(),
): void {
  if (!cacheNamespace) {
    return;
  }
  if (seededMarketStatusNamespace !== cacheNamespace) {
    seededMarketStatusBySymbol.clear();
    seededMarketStatusNamespace = cacheNamespace;
  }
  seededMarketStatusUpdatedAt = updatedAt;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const key = row?.symbol?.trim().toUpperCase();
    if (key) {
      seededMarketStatusBySymbol.set(key, row);
    }
  }
}

export function getSeededMarketStatusSnapshot(
  cacheNamespace: string,
  symbol: string,
): MarketStatusDTO | undefined {
  if (!cacheNamespace || seededMarketStatusNamespace !== cacheNamespace || !symbol) {
    return undefined;
  }
  return seededMarketStatusBySymbol.get(symbol.trim().toUpperCase());
}

export function clearMarketStatusSnapshotCache(): void {
  seededMarketStatusBySymbol.clear();
  seededMarketStatusNamespace = '';
  seededMarketStatusUpdatedAt = 0;
}

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning') {
    clearMarketStatusSnapshotCache();
  }
});

// Builds a session-scoped query key tuple for `symbol`'s market status.
export const getMarketStatusQueryKey = (
  cacheNamespace: string,
  symbol: string,
) => [MARKET_STATUS_KEY, cacheNamespace, symbol] as const;

/**
 * Queries and optionally polls the open/closed market session state for `symbol`.
 */
export function useMarketStatus(
  symbol: string,
  enabled = true,
  pollingEnabled = enabled,
) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Check the persisted login flag in user preferences.
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);

  // Enable initial fetching only when `enabled`, `isLoggedIn`, `session`, and `symbol` are all truthy.
  const isEnabled = enabled && isLoggedIn && Boolean(session) && !!symbol;

  // Enable background 30s polling and focus/reconnect refetches only when `pollingEnabled` is also true.
  const isPollingEnabled = isEnabled && pollingEnabled;

  // Register and return the TanStack Query observer.
  return useQuery({
    // Scope the cache entry to the active session namespace and symbol.
    queryKey: getMarketStatusQueryKey(cacheNamespace, symbol),

    // Run the market-status fetch inside the session-bound provenance guard.
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => fetchMarketStatus(symbol),
    ),

    // Gate query execution on `isEnabled`.
    enabled: isEnabled,

    // Seed instantaneously from the lightweight bulk catalog map without pinning
    // hundreds of eager TanStack Query instances at cold start.
    initialData: () => getSeededMarketStatusSnapshot(cacheNamespace, symbol),
    initialDataUpdatedAt: () =>
      getSeededMarketStatusSnapshot(cacheNamespace, symbol) !== undefined
        ? seededMarketStatusUpdatedAt
        : undefined,

    // Consider market status fresh for 25 seconds (just under the 30s poll interval).
    staleTime: 25_000,

    // Poll every 30 seconds only while `isPollingEnabled` is true.
    refetchInterval: isPollingEnabled ? 30_000 : false,

    // Refetch on window focus only when polling is enabled for this consumer.
    refetchOnWindowFocus: isPollingEnabled,

    // Refetch on network reconnect only when polling is enabled for this consumer.
    refetchOnReconnect: isPollingEnabled,

    // Retry once on transient failure (skipping 4xx/aborts/suspension).
    retry: createBoundedQueryRetry(1),
  });
}
