// ============================================================================
// FILE: src/query/equityHistory.ts
// PURPOSE: TanStack Query hook (`useEquityHistory`) for fetching historical
//          account equity curve data points (`GET /account/{login}/equity?from&to`)
//          scoped to the active broker session and account login.
//
// IN THE UI:
// - Powers equity performance charts and analytics views across selectable
//   lookback periods (`1d`, `7d`, `30d`, `90d`, `1y`).
// ============================================================================

/**
 * Core module: equityHistory.ts
 *
 * GET /account/{login}/equity?from&to (contract v3) for the session account.
 */

// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import the equity history fetcher, default period constant, and data point type.
import {
  DEFAULT_EQUITY_HISTORY_PERIOD,
  getEquityHistory,
  type EquityDataPoint,
} from '../api/equityHistory';

// Import session-scoping helpers so equity history never leaks across accounts.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Root query key identifier for equity history cache entries.
export const EQUITY_HISTORY_KEY = 'equityHistory';

// Builds a session-scoped query key tuple for a given lookback `period`.
export const getEquityHistoryQueryKey = (
  cacheNamespace: string,
  period: string,
) => [EQUITY_HISTORY_KEY, cacheNamespace, period] as const;

/**
 * TanStack Query hook for fetching equity curve data.
 *
 * @param period - '1d' (default, server default of 24 h) | '7d' | '30d' | '90d' | '1y'
 */
export function useEquityHistory(period: string = DEFAULT_EQUITY_HISTORY_PERIOD) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Read the authenticated account login from the session.
  const login = session?.accountLogin;

  // Enable the query only when both an active session and an account login exist.
  const enabled = Boolean(session) && Boolean(login);

  // Register and return the TanStack Query observer.
  return useQuery<EquityDataPoint[], Error>({
    // Key the cache entry by session namespace and lookback period.
    queryKey: getEquityHistoryQueryKey(cacheNamespace, period),

    // Execute the equity history request inside the session-bound provenance guard.
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => getEquityHistory(login!, period),
    ),

    // Gate network execution on session + login presence.
    enabled,
    staleTime: 60000,       // 1 minute before stale
    refetchInterval: enabled ? 60000 : false, // Re-poll every 60s
  });
}
