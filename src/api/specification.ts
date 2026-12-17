// ============================================================================
// FILE: src/api/specification.ts
// PURPOSE: Fetches detailed contract specifications for a single trading symbol
//          with a three-tier fallback strategy:
//            1. `GET /api/v2/instruments/{symbol}/specification`
//            2. `GET /api/v2/instruments?symbol={symbol}&include=specification`
//            3. `GET /api/v1/instruments?symbol={symbol}&include=specification`
//
// WHAT IT DOES IN THE UI:
//   - Powers the Symbol Specification Screen (`src/features/watchlist/SpecificationScreen`),
//     where traders inspect contract size, digits, min/max/step volume, stops
//     level, margin currency, profit currency, calculation mode, spread mode,
//     swap rates, and trading sessions for any Watchlist instrument.
// ============================================================================

// Import the authenticated broker HTTP client and single-flight catalog fetcher.
import { apiClient } from './apiClient';
import { fetchInstrumentCatalogResponse } from './instruments';
import { captureActiveBrokerSessionProvenance } from '../state/activeBrokerSession';

// Short-lived per-session cache of the full `/instruments` catalog so opening
// Specification on multiple symbols avoids guaranteed 404 probes and repeated
// uncached full-catalog downloads.
const SPEC_CATALOG_CACHE_TTL_MS = 60_000;
let cachedSpecCatalog: { cacheNamespace: string; payload: unknown; expiresAt: number } | null = null;

/**
 * Unwraps a single specification record from optional `{ data: {...} }` or `{ result: {...} }` envelopes.
 */
export const unwrapInstrumentSpecification = (payload: unknown): Record<string, unknown> | null => {
  // Reject null, primitive, or array payloads.
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;

  // Unwrap nested `data` or `result` object if present.
  for (const key of ['data', 'result'] as const) {
    const nested = record[key];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested as Record<string, unknown>;
    }
  }

  return record;
};

/**
 * Verifies that `record.symbol` (if present) matches `fallbackSymbol` case-insensitively
 * and returns a copy guaranteed to have a non-empty `symbol` property.
 */
export const withSpecificationSymbol = (
  record: Record<string, unknown>,
  fallbackSymbol: string,
): Record<string, unknown> | null => {
  const suppliedSymbol = String(record.symbol ?? '').trim();

  // Reject mismatched symbol records so a stale or wrong-symbol response is never shown in the Specification UI.
  if (suppliedSymbol && suppliedSymbol.toUpperCase() !== fallbackSymbol.toUpperCase()) return null;

  return {
    ...record,
    symbol: suppliedSymbol || fallbackSymbol,
  };
};

// Extract an array of instrument rows from top-level arrays or `{ instruments, symbols, data }` envelopes.
const extractInstrumentRows = (payload: unknown): unknown[] => {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const rec = payload as Record<string, unknown>;
  if (Array.isArray(rec.instruments)) return rec.instruments;
  if (Array.isArray(rec.symbols)) return rec.symbols;
  if (Array.isArray(rec.data)) return rec.data;
  if (rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data)) {
    const nested = rec.data as Record<string, unknown>;
    if (Array.isArray(nested.instruments)) return nested.instruments;
    if (Array.isArray(nested.symbols)) return nested.symbols;
  }

  return [];
};

// Find the exact row matching `normalizedSymbol` within an instrument list payload.
const findExactSymbolRow = (
  payload: unknown,
  normalizedSymbol: string,
): Record<string, unknown> | null => {
  const rows = extractInstrumentRows(payload);
  const match = rows.find((item): item is Record<string, unknown> => {
    if (!item || typeof item !== 'object') return false;
    const rec = item as Record<string, unknown>;

    return (
      String(rec.symbol ?? rec.name ?? rec.id ?? '')
        .trim()
        .toUpperCase() === normalizedSymbol
    );
  });

  return match ? withSpecificationSymbol(match, normalizedSymbol) : null;
};

// Remember which specification endpoint tier responded on a given account so
// brokers that only expose Tier 2/3 never waste 1-2 extra 404 round-trips per symbol.
type SpecificationEndpointTier = 'v2-direct' | 'catalog' | 'v2-query' | 'v1-query';
const TIER_MEMORY_TTL_MS = 10 * 60_000;
const workingTierByAccount = new Map<string, { tier: SpecificationEndpointTier; expiresAt: number }>();

const getRememberedSpecificationTier = (key: string): SpecificationEndpointTier | null => {
  const entry = workingTierByAccount.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    workingTierByAccount.delete(key);
    return null;
  }
  return entry.tier;
};

const rememberSpecificationTier = (key: string, tier: SpecificationEndpointTier) => {
  if (workingTierByAccount.size > 32) {
    workingTierByAccount.clear();
  }
  workingTierByAccount.set(key, { tier, expiresAt: Date.now() + TIER_MEMORY_TTL_MS });
};

/** @internal Test seam to clear remembered specification tiers and catalog cache between tests. */
export const __resetSpecificationFetchCacheForTests = (): void => {
  cachedSpecCatalog = null;
  workingTierByAccount.clear();
};

/**
 * Fetches the contract specification record for `symbol` to display on the Properties / Specification screen.
 * Tries the dedicated `GET /api/v2/instruments/{symbol}/specification` endpoint first (which returns full
 * MT5 specification fields including sessions, swaps, stops level, margin rates, trade/execution/expiration/order
 * flags, and broker metadata). Falls back to the cached `/api/v2/instruments` catalog or legacy query routes
 * only when a broker returns 404 or 405. Remembers the working tier per session/account to avoid repeated 404 probes.
 */
export const getInstrumentSpecification = async (
  symbol: string,
  accountLogin?: string | number | null,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> => {
  // Normalize the requested symbol to uppercase and return null if empty.
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  if (!normalizedSymbol) return null;

  const activeProvenance = captureActiveBrokerSessionProvenance();

  // Include optional `account_login` query parameter when provided by the caller.
  const loginParam =
    accountLogin !== undefined && accountLogin !== null && String(accountLogin).trim() !== ''
      ? String(accountLogin).trim()
      : undefined;

  const tierKey = activeProvenance?.cacheNamespace ?? loginParam ?? '__default__';
  const rememberedTier = getRememberedSpecificationTier(tierKey);

  const directQuery = loginParam
    ? `?account_login=${encodeURIComponent(loginParam)}`
    : '';

  const fallbackParams = [
    `symbol=${encodeURIComponent(normalizedSymbol)}`,
    'include=specification',
    ...(loginParam ? [`account_login=${encodeURIComponent(loginParam)}`] : []),
  ].join('&');

  const queryCachedCatalog = async (): Promise<Record<string, unknown> | null> => {
    if (!activeProvenance) return null;
    const now = Date.now();
    if (
      cachedSpecCatalog &&
      cachedSpecCatalog.cacheNamespace === activeProvenance.cacheNamespace &&
      now < cachedSpecCatalog.expiresAt
    ) {
      const cachedRow = findExactSymbolRow(cachedSpecCatalog.payload, normalizedSymbol);
      if (cachedRow) return cachedRow;
    }

    try {
      const catalogResp = await fetchInstrumentCatalogResponse(activeProvenance.cacheNamespace);
      if (signal?.aborted) throw new Error('Aborted');
      if (catalogResp.ok && catalogResp.data !== undefined) {
        cachedSpecCatalog = {
          cacheNamespace: activeProvenance.cacheNamespace,
          payload: catalogResp.data,
          expiresAt: Date.now() + SPEC_CATALOG_CACHE_TTL_MS,
        };
        const row = findExactSymbolRow(catalogResp.data, normalizedSymbol);
        if (row) {
          rememberSpecificationTier(tierKey, 'catalog');
          return row;
        }
      }
    } catch (error: unknown) {
      if (signal?.aborted) throw error;
    }

    return null;
  };

  const queryDirectV2 = async (): Promise<{ status: number; record: Record<string, unknown> | null } | null> => {
    try {
      const response = await apiClient(
        `/instruments/${encodeURIComponent(normalizedSymbol)}/specification${directQuery}`,
        {
          method: 'GET',
          apiVersion: 'v2',
          cache: 'no-store',
          signal,
        },
      );

      if (response.ok) {
        const payload: unknown = await response.json();
        const directRecord = unwrapInstrumentSpecification(payload);
        rememberSpecificationTier(tierKey, 'v2-direct');
        return {
          status: response.status,
          record: directRecord ? withSpecificationSymbol(directRecord, normalizedSymbol) : null,
        };
      }

      if (response.status !== 404 && response.status !== 405) {
        throw Object.assign(new Error(`HTTP Error: ${response.status}`), {
          status: response.status,
        });
      }

      return null;
    } catch (error: unknown) {
      if (signal?.aborted) throw error;
      const status = (error as { status?: number })?.status;
      if (status !== 404 && status !== 405) throw error;
      return null;
    }
  };

  const queryFallbackV2 = async (): Promise<{ status: number; record: Record<string, unknown> | null } | null> => {
    const fallbackResponse = await apiClient(`/instruments?${fallbackParams}`, {
      method: 'GET',
      apiVersion: 'v2',
      cache: 'no-store',
      signal,
    });

    if (fallbackResponse.ok) {
      const fallbackPayload: unknown = await fallbackResponse.json();
      rememberSpecificationTier(tierKey, 'v2-query');
      return {
        status: fallbackResponse.status,
        record: findExactSymbolRow(fallbackPayload, normalizedSymbol),
      };
    }

    if (fallbackResponse.status === 404 || fallbackResponse.status === 405) {
      return null;
    }

    throw Object.assign(new Error(`HTTP Error: ${fallbackResponse.status}`), {
      status: fallbackResponse.status,
    });
  };

  const queryFallbackV1 = async (): Promise<Record<string, unknown> | null> => {
    const v1FallbackResponse = await apiClient(`/instruments?${fallbackParams}`, {
      method: 'GET',
      cache: 'no-store',
      signal,
    });

    if (!v1FallbackResponse.ok) {
      throw Object.assign(new Error(`HTTP Error: ${v1FallbackResponse.status}`), {
        status: v1FallbackResponse.status,
      });
    }

    const v1Payload: unknown = await v1FallbackResponse.json();
    rememberSpecificationTier(tierKey, 'v1-query');
    return findExactSymbolRow(v1Payload, normalizedSymbol);
  };

  // Fast path: jump straight to a previously proven fallback tier for older brokers
  // that returned 404/405 for `/instruments/{symbol}/specification`.
  if (rememberedTier === 'catalog') {
    const row = await queryCachedCatalog();
    if (row) return row;
    workingTierByAccount.delete(tierKey);
  } else if (rememberedTier === 'v2-query') {
    const hit = await queryFallbackV2();
    if (hit) return hit.record;
    workingTierByAccount.delete(tierKey);
  } else if (rememberedTier === 'v1-query') {
    try {
      return await queryFallbackV1();
    } catch (error: unknown) {
      if (signal?.aborted) throw error;
      workingTierByAccount.delete(tierKey);
    }
  }

  // Tier 1: Query `/api/v2/instruments/{symbol}/specification` (authoritative full MT5 spec).
  const tier1 = await queryDirectV2();
  if (tier1) return tier1.record;

  // Tier 1b: For legacy brokers without `/specification`, reuse the session's cached `/instruments` catalog.
  const catalogFallbackRow = await queryCachedCatalog();
  if (catalogFallbackRow) return catalogFallbackRow;

  // Tier 2: Query `/api/v2/instruments?symbol=...&include=specification`.
  const tier2 = await queryFallbackV2();
  if (tier2) return tier2.record;

  // Tier 3: Fall back to default (v1) `/instruments` route.
  return queryFallbackV1();
};
