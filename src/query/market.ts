// ============================================================================
// FILE: src/query/market.ts
// PURPOSE: TanStack Query hook (`useMarketSymbols`) for loading the complete
//          list of tradable symbols from the broker's instrument catalog
//          (or from the public ORRNN demo market catalog when browsing in
//          logged-out demo mode).
//
// IN THE UI:
// - Powers the "Add Asset" / symbol search picker on the Quotes screen and the
//   "Select Symbol" dropdown sheet on the Chart screen.
// - Also primes the in-memory instrument metadata cache (`useInstrumentMeta`)
//   from the catalog response so Symbol Properties and Order Ticket screens
//   have contract specs ready immediately.
// ============================================================================


// Import `useSyncExternalStore` to observe public guest broker selection changes.
import { useSyncExternalStore } from 'react';

// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import the session-guarded JSON commit helper.
import { commitApiJson } from '../api/apiClient';

// Import the full instrument catalog fetcher and metadata cache primer.
import { fetchInstrumentCatalogResponse, primeInstrumentMetaCacheFromCatalogPayload } from '../api/instruments';

// Import the extractor that pulls symbol strings out of any catalog payload shape.
import { extractMarketSymbols } from '../domain/marketSymbols';

// Import session-scoping helpers for authenticated broker sessions.
import {
  getSessionQueryCacheNamespace,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { createBoundedQueryRetry } from './retryPolicy';

// Import user preferences store to check login state and selected broker ID.
import { useUserPreferences } from '../state/userPreferences';

// Import public guest broker context store subscription and getter.
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../state/publicBrokerContext';

// Import public demo market catalog fetcher, selection predicate, and namespace constant.
import {
  getOrrnnDemoPublicMarketCatalog,
  isOrrnnDemoPublicMarketSelection,
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
} from '../api/orrnnDemoPublicMarket';

/**
 * Fetches and caches the list of available market symbols for the active session or public demo market.
 */
export function useMarketSymbols(enabled = true) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Check whether the user is currently logged in.
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);

  // Read the selected broker ID from user preferences.
  const selectedBrokerId = useUserPreferences((state) => state.brokerId);

  // Subscribe to guest public broker context updates so switching guest brokers re-evaluates `isPublicDemoMarket`.
  useSyncExternalStore(
    subscribePublicBrokerContext,
    getPublicBrokerContext,
    getPublicBrokerContext,
  );

  // Determine whether the app is currently in tokenless ORRNN public demo market mode.
  const isPublicDemoMarket = isOrrnnDemoPublicMarketSelection({
    brokerId: selectedBrokerId,
    isLoggedIn,
  });

  // Resolve the authenticated session's cache namespace.
  const authenticatedCacheNamespace = getSessionQueryCacheNamespace(session);

  // Choose either the public demo namespace or the authenticated session namespace.
  const cacheNamespace = isPublicDemoMarket
    ? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE
    : authenticatedCacheNamespace;

  // Enable the query when `enabled` is true and either public demo mode or an authenticated session is active.
  const isEnabled = enabled && (isPublicDemoMarket || Boolean(session));

  // Register and return the TanStack Query observer for the symbol catalog.
  return useQuery({
    // Scope the catalog cache entry by `cacheNamespace` and schema version `instrument-catalog-v3`.
    queryKey: ['market', cacheNamespace, 'symbols', 'instrument-catalog-v3'],
    queryFn: async () => {
      // In logged-out public demo mode, load the public demo symbol catalog.
      if (isPublicDemoMarket) {
        const catalog = await getOrrnnDemoPublicMarketCatalog();
        return catalog.symbols;
      }

      // Use the broker's full instrument catalog instead of the WS feed
      // status. The feed-status endpoint only reports currently subscribed
      // symbols (i.e. the user's existing watchlist), which made the Add
      // Asset picker show only symbols that were already added.
      const result = await fetchInstrumentCatalogResponse(authenticatedCacheNamespace);

      // Verify the originating session is still active, prime per-symbol metadata, and return the symbol list.
      return commitApiJson(result, authenticatedCacheNamespace, (data) => {
        primeInstrumentMetaCacheFromCatalogPayload(data, authenticatedCacheNamespace);
        return extractMarketSymbols(data);
      });
    },
    enabled: isEnabled,

    // Retry transient cold-start bridge / 4G/5G handshake errors up to 3 times
    // (still skipping 4xx, stale-session, and lifecycle-abort errors cleanly).
    retry: createBoundedQueryRetry(3),
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 6000),

    // Cache the symbol catalog for 5 minutes.
    staleTime: 1000 * 60 * 5,
  });
}
