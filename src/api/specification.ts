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

// Import the authenticated broker HTTP client.
import { apiClient } from './apiClient';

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

/**
 * Fetches the contract specification record for `symbol` to display on the Specification Screen.
 * Tries the dedicated v2 specification endpoint first, then falls back to v2/v1 `/instruments` query routes
 * when the backend returns 404 or 405.
 */
export const getInstrumentSpecification = async (
  symbol: string,
  accountLogin?: string | number | null,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> => {
  // Normalize the requested symbol to uppercase and return null if empty.
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  if (!normalizedSymbol) return null;

  // Include optional `account_login` query parameter when provided by the caller.
  const loginParam =
    accountLogin !== undefined && accountLogin !== null && String(accountLogin).trim() !== ''
      ? String(accountLogin).trim()
      : undefined;

  const directQuery = loginParam
    ? `?account_login=${encodeURIComponent(loginParam)}`
    : '';

  try {
    // Tier 1: Query `/api/v2/instruments/{symbol}/specification`.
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
      if (directRecord) {
        return withSpecificationSymbol(directRecord, normalizedSymbol);
      }

      return null;
    }

    // Only fall back to `/instruments` list routes on HTTP 404 (Not Found) or 405 (Method Not Allowed).
    if (response.status !== 404 && response.status !== 405) {
      throw Object.assign(new Error(`HTTP Error: ${response.status}`), {
        status: response.status,
      });
    }
  } catch (error: unknown) {
    if (signal?.aborted) throw error;
    const status = (error as { status?: number })?.status;
    if (status !== 404 && status !== 405) throw error;
  }

  // Build query parameters for the `/instruments?symbol=...&include=specification` fallback.
  const fallbackParams = [
    `symbol=${encodeURIComponent(normalizedSymbol)}`,
    'include=specification',
    ...(loginParam ? [`account_login=${encodeURIComponent(loginParam)}`] : []),
  ].join('&');

  // Tier 2: Query `/api/v2/instruments?symbol=...&include=specification`.
  const fallbackResponse = await apiClient(`/instruments?${fallbackParams}`, {
    method: 'GET',
    apiVersion: 'v2',
    cache: 'no-store',
    signal,
  });

  if (fallbackResponse.ok) {
    const fallbackPayload: unknown = await fallbackResponse.json();
    return findExactSymbolRow(fallbackPayload, normalizedSymbol);
  }

  // Tier 3: Fall back to default (v1) `/instruments` route if v2 also returned 404 or 405.
  if (fallbackResponse.status === 404 || fallbackResponse.status === 405) {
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

    return findExactSymbolRow(v1Payload, normalizedSymbol);
  }

  throw Object.assign(new Error(`HTTP Error: ${fallbackResponse.status}`), {
    status: fallbackResponse.status,
  });
};
