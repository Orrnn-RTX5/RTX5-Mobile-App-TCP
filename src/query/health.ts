// ============================================================================
// FILE: src/query/health.ts
// PURPOSE: TanStack Query hook (`useHealth`) for polling the broker gateway's
//          health endpoint (`GET /health`) scoped to the active broker session.
//
// IN THE UI:
// - Powers the gateway connection/server status badge on the Accounts screen
//   while the screen is focused and active.
// ============================================================================


// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import the health check API fetcher and response DTO type.
import { getHealth, HealthResponse } from '../api/health';

// Import session-scoping helpers so health checks are isolated per broker session.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Import foreground lifecycle hook so backgrounded apps never poll `/health`.
import { useAppForeground } from '../hooks/useAppForeground';
import { createBoundedQueryRetry } from './retryPolicy';

// Root query key identifier for gateway health cache entries.
export const HEALTH_KEY = 'health';

// Builds a session-scoped query key tuple for the gateway health check.
export const getHealthQueryKey = (cacheNamespace: string) =>
  [HEALTH_KEY, cacheNamespace] as const;

/**
 * TanStack Query hook for gateway health check.
 * Polls every 30 seconds while the app is in the foreground to monitor connectivity.
 */
export function useHealth(enabled = true) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();
  const appForeground = useAppForeground();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable the query only when the caller allows it, an authenticated session is active,
  // and the app is in the foreground (never poll `/health` while backgrounded).
  const isEnabled = enabled && Boolean(session) && appForeground;

  // Register and return the TanStack Query observer.
  return useQuery<HealthResponse, Error>({
    // Scope the health cache entry to the active session namespace.
    queryKey: getHealthQueryKey(cacheNamespace),

    // Run the health check inside the session-bound provenance guard.
    queryFn: () => runSessionBoundQuery(cacheNamespace, getHealth),

    // Gate execution and polling on `isEnabled`.
    enabled: isEnabled,
    staleTime: 15000,       // 15s before stale
    refetchInterval: isEnabled ? 30000 : false, // Poll every 30s in foreground only
    retry: createBoundedQueryRetry(1), // Only 1 bounded retry for health checks
  });
}
