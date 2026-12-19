// ============================================================================
// FILE: src/query/watchlist.ts
// PURPOSE: TanStack Query hooks for reading and mutating the user's server-side
//          symbol watchlist (`/api/v2/watchlist`), scoped to the active broker
//          session namespace.
//
// IN THE UI:
// - `useWatchlistQuery` runs when the Quotes screen is active and logged in to
//   hydrate the user's saved watchlist symbols from the server.
// - `useAddToWatchlistMutation`, `useRemoveWatchlistMutation`, and
//   `useReplaceWatchlistMutation` sync user symbol additions (Add Asset sheet),
//   deletions, and drag-and-drop reordering on the Quotes screen back to the
//   server in the background while local Zustand state (`quoteSymbols`) updates
//   instantly in the UI.
// ============================================================================

/**
 * TanStack Query hooks for the watchlist API.
 *
 * Design: local Zustand state (quoteSymbols) is the UI source of truth for
 * instant reactivity. Server calls are fire-and-forget mutations that run
 * alongside the local state update. On app start, the server watchlist is
 * fetched and used to hydrate local state if the server has data.
 *
 * Hooks:
 *  useWatchlistQuery          — GET  /api/v2/watchlist
 *  useAddToWatchlistMutation  — POST /api/v2/watchlist/{symbol}
 *  useRemoveWatchlistMutation — DELETE /api/v2/watchlist/{symbol}
 *  useReplaceWatchlistMutation — PUT  /api/v2/watchlist
 */

// Import TanStack Query hooks for queries, mutations, and cache invalidation.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

// Import the underlying watchlist REST API client.
import { watchlistApi } from '../api/watchlist';

// Import session-scoping helpers so watchlist caches and mutations stay isolated per broker session.
import {
  getSessionQueryCacheNamespace,
  invalidateSessionQueryRoots,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { createBoundedQueryRetry } from './retryPolicy';

// Root query key identifier for server watchlist cache entries.
export const WATCHLIST_KEY = 'watchlist';

// Builds a session-scoped query key tuple for the user's watchlist.
export const getWatchlistQueryKey = (cacheNamespace: string) =>
  [WATCHLIST_KEY, cacheNamespace] as const;

// ─────────────────────────────────────────────────────────────────────────────
// GET — fetch server watchlist
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch the user's server-side watchlist.
 * Used on app start to hydrate local quoteSymbols state.
 * Stale after 60s; re-fetches on window focus.
 */
export function useWatchlistQuery(enabled = true) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable the query only when a session is active and the caller allows execution.
  const isEnabled = Boolean(session) && enabled;

  // Register and return the TanStack Query observer.
  return useQuery({
    queryKey: getWatchlistQueryKey(cacheNamespace),
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => watchlistApi.getWatchlist(),
    ),
    enabled: isEnabled,
    staleTime: 60_000,
    retry: createBoundedQueryRetry(2),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// POST — add a symbol
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Add a single symbol to the server-side watchlist.
 * Invalidates the watchlist cache on success so it stays consistent.
 * 400 responses (symbol already added) are silently ignored.
 */
export function useAddToWatchlistMutation() {
  // Access the shared QueryClient to invalidate the session's watchlist cache after adding a symbol.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Return the mutation hook for adding a symbol.
  return useMutation({
    mutationFn: (symbol: string) => runSessionBoundQuery(
      cacheNamespace,
      () => watchlistApi.addSymbol(symbol),
    ),
    onSuccess: () => {
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [WATCHLIST_KEY]);
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// DELETE — remove a symbol
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Remove a single symbol from the server-side watchlist.
 * Invalidates the watchlist cache on success.
 */
export function useRemoveWatchlistMutation() {
  // Access the shared QueryClient to invalidate the session's watchlist cache after removing a symbol.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Return the mutation hook for removing a symbol.
  return useMutation({
    mutationFn: (symbol: string) => runSessionBoundQuery(
      cacheNamespace,
      () => watchlistApi.removeSymbol(symbol),
    ),
    onSuccess: () => {
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [WATCHLIST_KEY]);
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PUT — replace entire watchlist (reorder or bulk sync)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Replace the entire server watchlist.
 * Called after reordering symbols (drag-and-drop) or bulk operations.
 * The sort_order is derived from array index (0 = first).
 */
export function useReplaceWatchlistMutation() {
  // Access the shared QueryClient to invalidate the session's watchlist cache after replacing the list.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Return the mutation hook for replacing the full watchlist order.
  return useMutation({
    mutationFn: (symbols: string[]) => runSessionBoundQuery(
      cacheNamespace,
      () => watchlistApi.replaceWatchlist(symbols),
    ),
    onSuccess: () => {
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [WATCHLIST_KEY]);
    },
  });
}
