import { apiClient } from './apiClient';

export const unwrapInstrumentSpecification = (payload: unknown): Record<string, unknown> | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  for (const key of ['data', 'result'] as const) {
    const nested = record[key];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested as Record<string, unknown>;
    }
  }
  return record;
};

export const withSpecificationSymbol = (
  record: Record<string, unknown>,
  fallbackSymbol: string,
): Record<string, unknown> | null => {
  const suppliedSymbol = String(record.symbol ?? '').trim();
  if (suppliedSymbol && suppliedSymbol.toUpperCase() !== fallbackSymbol.toUpperCase()) return null;
  return {
    ...record,
    symbol: suppliedSymbol || fallbackSymbol,
  };
};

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

export const getInstrumentSpecification = async (
  symbol: string,
  accountLogin?: string | number | null,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> => {
  const normalizedSymbol = String(symbol ?? '').trim().toUpperCase();
  if (!normalizedSymbol) return null;

  const loginParam =
    accountLogin !== undefined && accountLogin !== null && String(accountLogin).trim() !== ''
      ? String(accountLogin).trim()
      : undefined;

  const directQuery = loginParam
    ? `?account_login=${encodeURIComponent(loginParam)}`
    : '';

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
      if (directRecord) {
        return withSpecificationSymbol(directRecord, normalizedSymbol);
      }
      return null;
    }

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

  const fallbackParams = [
    `symbol=${encodeURIComponent(normalizedSymbol)}`,
    'include=specification',
    ...(loginParam ? [`account_login=${encodeURIComponent(loginParam)}`] : []),
  ].join('&');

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
