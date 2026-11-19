// ============================================================================
// FILE: src/query/positionHistoryRefresh.ts
// PURPOSE: Stale-aware closed-position history refresh helper
//          (`refetchStalePositionHistory` and `useRefetchStalePositionHistory`).
//          Refetches active `positionHistory` queries in the current session
//          only when they are marked stale (e.g., invalidated by a position
//          close, failed on the last attempt, or older than the 5-minute
//          safety window), and joins any already-running history walk instead
//          of restarting it.
// ============================================================================

// Import `useCallback` to memoize the session-bound refresh function.
import { useCallback } from 'react';

// Import `useQueryClient` and `QueryClient` type from TanStack Query.
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

// Import session-scoping helpers for reading the active broker session's cache namespace.
import {
  getSessionQueryCacheNamespace,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Import the closed-position history query root key.
import { POSITION_HISTORY_KEY } from './positions';

/**
 * Reloads the session's on-screen closed-position history only when it may be
 * out of date: a close invalidated it, its last load failed, or it is older
 * than its stale window. A load that is already running is joined, not
 * restarted.
 *
 * Screens use this for "make sure it is current" moments such as focus or a
 * finished order. A forced refetch there repeats the multi-request history
 * walk after every entry, and the gateway writes a "Position history loaded"
 * row to the account journal for each request.
 */
export function refetchStalePositionHistory(
  queryClient: QueryClient,
  cacheNamespace: string,
): Promise<void> {
  // Refetch only active, stale `positionHistory` queries in `cacheNamespace`, without cancelling in-flight walks.
  return queryClient.refetchQueries(
    { queryKey: [POSITION_HISTORY_KEY, cacheNamespace], type: 'active', stale: true },
    { cancelRefetch: false },
  );
}

/** Stable `refetchStalePositionHistory` bound to the active broker session. */
export function useRefetchStalePositionHistory(): () => Promise<void> {
  // Access the shared QueryClient instance.
  const queryClient = useQueryClient();

  // Resolve the active broker session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(useActiveBrokerQuerySession());

  // Return a memoized zero-arg callback that triggers `refetchStalePositionHistory` for the active session.
  return useCallback(
    () => refetchStalePositionHistory(queryClient, cacheNamespace),
    [cacheNamespace, queryClient],
  );
}
