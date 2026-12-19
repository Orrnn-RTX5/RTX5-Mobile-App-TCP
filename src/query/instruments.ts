// ============================================================================
// FILE: src/query/instruments.ts
// PURPOSE: TanStack Query hook (`useInstrumentMeta`) for fetching detailed
//          contract specifications for a trading symbol (digits, contract size,
//          min/max/step volume, stops level, margin rate, swap rates, trading
//          sessions) scoped to the active broker session namespace.
//
// IN THE UI:
// - Powers the Symbol Specification / Properties screen (`SymbolDetailsScreen`
//   and `ChartSpecificationScreen`), lot step/min/max validation on the Order
//   Ticket and Chart trade buttons, and SL/TP stops-level distance checks.
// - Immediately seeds `placeholderData` from the in-memory instrument metadata
//   cache (which is pre-primed when the full symbol catalog loads) so opening
//   Symbol Properties or the Order Ticket renders contract specs with zero lag.
// ============================================================================

// Import React `useCallback` to keep `placeholderData` callback identity stable across renders.
import { useCallback } from 'react';

// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import the instrument metadata fetcher and synchronous in-memory cache reader.
import { fetchInstrumentMeta, getCachedInstrumentMeta, InstrumentMetaDTO } from '../api/instruments';

// Import symbol normalizer so query keys use canonical uppercase symbol identifiers.
import { normalizeSymbol } from '../domain/symbols';

// Import session-scoping helpers so contract specs are isolated per broker session.
import {
  getSessionQueryCacheNamespace,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { createBoundedQueryRetry } from './retryPolicy';

// Version tag for the instrument metadata query key schema.
export const INSTRUMENT_META_QUERY_VERSION = 'instrument-meta-v4';

/**
 * Fetches and caches contract specification metadata for `symbol` in the active session.
 */
export function useInstrumentMeta(symbol: string, enabled = true) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Normalize the symbol name for consistent cache key indexing.
  const normalizedSymbol = normalizeSymbol(symbol);

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable the query only when `enabled` is true, a session is active, and `normalizedSymbol` is non-empty.
  const isEnabled = enabled && Boolean(session) && !!normalizedSymbol;

  // Keep `placeholderData` callback identity stable across renders.
  const resolvePlaceholderData = useCallback(
    () => getCachedInstrumentMeta(normalizedSymbol || symbol, cacheNamespace),
    [cacheNamespace, normalizedSymbol, symbol],
  );

  // Register and return the TanStack Query observer for this symbol's metadata.
  return useQuery({
    // Scope the cache entry by session namespace, schema version, and normalized symbol.
    queryKey: ['instrument', cacheNamespace, INSTRUMENT_META_QUERY_VERSION, normalizedSymbol],

    // Fetch metadata from `/instruments/{symbol}` (or catalog fallback) bound to `cacheNamespace`.
    queryFn: () => fetchInstrumentMeta(symbol, cacheNamespace),

    // Gate network execution on `isEnabled`.
    enabled: isEnabled,

    // Seed immediately from the catalog-primed in-memory metadata cache when available.
    placeholderData: resolvePlaceholderData,
    staleTime: 1000 * 60 * 60, // Cache for 1 hour, specs rarely change
    retry: createBoundedQueryRetry(1), // Don't retry aggressively if backend doesn't support the endpoint yet
  });
}
