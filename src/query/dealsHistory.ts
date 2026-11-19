// ============================================================================
// FILE: src/query/dealsHistory.ts
// PURPOSE: Pure helper utilities for deal history queries: builds session-scoped
//          `accountDeals` query keys, deduplicates deal arrays across primary
//          and fallback sources, detects whether a 400/422 error was caused by
//          unsupported `from`/`to` range parameters, and filters deals by Unix
//          second time windows across mixed timestamp units (s/ms/us/ns).
// ============================================================================

// Import the Deal DTO type from the deals API module.
import type { Deal } from '../api/deals';

// Import timestamp unit normalizer that converts seconds, ms, microseconds, or nanoseconds to ms.
import { coerceTimestampToMs } from '../features/history/historyDateRange';

// Computes a deterministic deduplication key for a Deal record.
const dealIdentity = (deal: Deal) => {
  // Prefer the positive numeric deal ticket when present.
  const ticket = Number(deal.ticket);
  if (Number.isFinite(ticket) && ticket > 0) return `ticket:${ticket}`;

  // Fall back to a composite key of deal attributes if `ticket` is missing or 0.
  return [
    'deal',
    deal.account_login ?? '',
    deal.order_ticket ?? '',
    deal.position_ticket ?? '',
    deal.symbol ?? '',
    deal.entry ?? '',
    deal.action ?? '',
    deal.time ?? '',
    deal.volume ?? '',
    deal.price ?? '',
  ].join(':');
};

// Builds the session- and range-scoped query key tuple for `useAccountDealsQuery`.
export const buildAccountDealsQueryKey = (
  cacheNamespace: string,
  login: number | undefined,
  from?: number,
  to?: number,
) => ['accountDeals', cacheNamespace, login ?? 'session', from ?? null, to ?? null] as const;

// Merges primary `accountDeals` with fallback `loginDeals`, keeping `accountDeals` authoritative on duplicates.
export const mergeDealHistorySources = (
  accountDeals: Deal[],
  loginDeals: Deal[],
): Deal[] => {
  const seen = new Set<string>();
  const merged: Deal[] = [];

  // Record and append all deals from the primary `/account/deals` source first.
  for (const deal of accountDeals) {
    seen.add(dealIdentity(deal));
    merged.push(deal);
  }

  // Append any deal from the fallback `/deals/{login}` source whose identity has not been seen yet.
  for (const deal of loginDeals) {
    const key = dealIdentity(deal);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(deal);
    }
  }

  return merged;
};

// Extracts and concatenates lowercased error message fields from a thrown API error object.
const getRangeErrorText = (error: unknown): string => {
  if (!error || typeof error !== 'object') return '';
  const record = error as Record<string, unknown>;
  const response = record.response && typeof record.response === 'object'
    ? record.response as Record<string, unknown>
    : undefined;

  const data = record.data ?? response?.data;
  const dataRecord = data && typeof data === 'object'
    ? data as Record<string, unknown>
    : undefined;

  return [
    record.message,
    dataRecord?.message,
    dataRecord?.error,
    dataRecord?.detail,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
};

/** Retry only when the backend explicitly rejects the optional range fields. */
export const shouldRetryDealsWithoutRange = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  const response = record.response && typeof record.response === 'object'
    ? record.response as Record<string, unknown>
    : undefined;

  const status = typeof record.status === 'number'
    ? record.status
    : response?.status;

  // Only 400 Bad Request or 422 Unprocessable Entity can indicate an unsupported query parameter.
  if (status !== 400 && status !== 422) return false;

  // Require the error text to both name a range parameter (`from`/`to`/`date range`/`time range`)
  // and state that the parameter is unsupported or unexpected.
  const text = getRangeErrorText(error);
  const namesRangeField = /\b(from|to|date range|time range)\b/.test(text);
  const rejectsField = /\b(unsupported|not supported|unknown|unexpected|unrecognized|extra|not permitted|not allowed|invalid parameter)\b/.test(text);

  return namesRangeField && rejectsField;
};

// Normalizes a deal timestamp of any unit (seconds, ms, us, ns, or ISO string) into Unix seconds.
const normalizeDealTimeSeconds = (time: unknown) => {
  const ms = coerceTimestampToMs(time);
  return ms == null ? undefined : ms / 1000;
};

// Filters an array of deals to the half-open Unix second interval `[from, to)`.
export const filterDealsByTimeRange = (
  deals: Deal[],
  from?: number,
  to?: number,
) => {
  // Fast path: return the original array when no range bounds are specified.
  if (from == null && to == null) return deals;

  return deals.filter((deal) => {
    const seconds = normalizeDealTimeSeconds(deal.time);

    // Keep deals with unparseable timestamps rather than silently dropping records.
    if (seconds == null) return true;

    // Enforce inclusive lower bound `from`.
    if (from != null && seconds < from) return false;

    // Enforce exclusive upper bound `to`.
    if (to != null && seconds >= to) return false;

    return true;
  });
};
