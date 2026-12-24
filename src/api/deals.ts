// ============================================================================
// FILE: src/api/deals.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module fetches, validates, paginates, and deduplicates atomic deal
// execution records (`GET /account/deals` and fallback `GET /deals/{login}`).
//
// Specifically, it:
//   1. Strictly validates every deal row (`validateDeal`, `readDealsPayload`),
//      ensuring finite numeric fields (`ticket`, `volume`, `price`, `profit`,
//      `swap`, `commission`, `fee`, `time`) and rejecting corrupt payloads
//      instead of silently displaying $0.00 history.
//   2. Walks paginated deal history (`fetchAccountDealHistory`,
//      `fetchAllAccountDeals`, `fetchDealsWithFallback`) in 1,000-row pages
//      with repeat-page detection and progressive UI callbacks (`onProgress`).
//
// HOW THIS WORKS IN THE UI:
//   - History Screen (`src/features/history/HistoryScreen`):
//     Uses `fetchAccountDealHistory` / `dealsApi` to populate the "Deals" and
//     closed "Positions" tabs, compute realized P&L summaries, and show an
//     incompleteness banner if the history hit a page cap or repeated page.
// ============================================================================

/**
 * Deal Execution History API (V2)
 * 
 * Retrieves individual atomic execution records (entries and exits)
 * that make up trading positions. Maps backend DTOs to UI models.
 */

// Import the authenticated session-isolated HTTP client wrapper
import { apiClient } from './apiClient';
import {
  createLifecycleAbortError,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../utils/apiLatency';
import {
  getMemoryBudgetScale,
  shouldConserveDeviceMemory,
} from '../utils/devicePerformanceTier';

// ─────────────────────────────────────────────────────────────────────────────
// Trading API — Deals
// Endpoint: GET /api/v2/deals/{login}
// Retrieves deal history for a trading account. Deals are individual
// executions (entries and exits) that make up positions and orders.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raw deal object returned by GET /api/v2/deals/{login}.
 * Each deal represents a single execution event (market entry or exit).
 */
export interface Deal {
  // Unique MT5 deal ticket number
  ticket: number;

  // Ticket number of the order that generated this deal
  order_ticket: number;

  /**
   * Not sent by the v3 gateway on either deals endpoint (contract 6.4). Kept
   * optional-at-runtime for older builds; derived history falls back to
   * per-symbol FIFO pairing when it is missing.
   */
  position_ticket?: number;

  // Numeric MT5 account login ID
  account_login: number;

  // Instrument symbol name (e.g., 'EURUSD')
  symbol: string;

  /** Deal action type — "deal_buy" or "deal_sell" */
  action: string;

  /** Deal entry direction — "entry_in" (open) or "entry_out" (close) */
  entry: string;

  // Executed volume in lots
  volume: number;

  // Execution price
  price: number;

  // Realized profit or loss in account currency
  profit: number;

  // Rollover swap charged or credited
  swap: number;

  // Broker commission charged
  commission: number;

  // Processing fee charged
  fee: number;

  // Expert Advisor (EA) magic number (0 for manual trades)
  magic: number;

  // Broker or user comment attached to the deal
  comment: string;

  /** Unix timestamp of deal execution */
  time: number;

  /** Optional position ID alias emitted by newer gateways (`deals.go`) */
  position_id?: number;

  /** Soft-cancel flags for admin-canceled deals (`historyMoney.ts:381` filters `canceled === true`) */
  canceled?: boolean;
  canceled_at?: number | string | null;

  /** Volume closed and opening position price on netting `entry_inout` reversal deals */
  volume_closed?: number;
  price_position?: number;

  /** Raw MT5 numeric entry code (`0` = in, `1` = out, `2` = in/out, `3` = out_by) */
  entry_code?: number;
}

// Error thrown when the deals endpoint returns malformed or non-numeric deal rows
export class InvalidDealsResponseError extends Error {
  constructor() { super('Invalid deal history response. Please retry.'); this.name = 'InvalidDealsResponseError'; }
}

/** Normalize finite JSON numbers only; never substitute zero for corrupt values. */
export function validateDeal(value: unknown): Deal {
  // Ensure `value` is a plain object
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InvalidDealsResponseError();
  const row = value as Record<string, unknown>;

  // Helper: parses a finite number (or returns `fallback` when the property is null/undefined)
  const number = (key: string, fallback?: number): number => {
    const raw = row[key];
    if (raw == null && fallback !== undefined) return fallback;
    const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(parsed)) throw new InvalidDealsResponseError();

    return parsed;
  };

  // Require non-empty string `symbol`, `action`, and `entry`
  if (typeof row.symbol !== 'string' || typeof row.action !== 'string' || !row.action || typeof row.entry !== 'string' || !row.entry) throw new InvalidDealsResponseError();

  // Require positive integer `ticket` and `account_login`, and positive `time`
  const ticket = number('ticket'), account_login = number('account_login'), time = number('time');
  if (!Number.isSafeInteger(ticket) || ticket <= 0 || !Number.isSafeInteger(account_login) || account_login <= 0 || time <= 0) throw new InvalidDealsResponseError();

  const optionalFinite = (key: string): number | undefined => {
    const raw = row[key];
    if (raw == null || raw === '') return undefined;
    const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const positionId = optionalFinite('position_id');
  const volumeClosed = optionalFinite('volume_closed');
  const pricePosition = optionalFinite('price_position');
  const entryCode = optionalFinite('entry_code');
  const resolvedPositionTicket =
    row.position_ticket != null
      ? number('position_ticket')
      : (positionId !== undefined && Number.isSafeInteger(positionId) && positionId > 0 ? positionId : undefined);

  // Return normalized Deal record (preserving canceled, position_id, and entry_inout metadata)
  return {
    ticket, account_login, time, symbol: row.symbol, action: row.action, entry: row.entry,
    order_ticket: number('order_ticket', 0),
    ...(resolvedPositionTicket === undefined ? {} : { position_ticket: resolvedPositionTicket }),
    ...(positionId === undefined ? {} : { position_id: positionId }),
    volume: number('volume'), price: number('price'), profit: number('profit'),
    swap: number('swap', 0), commission: number('commission', 0), fee: number('fee', 0), magic: number('magic', 0),
    comment: typeof row.comment === 'string' ? row.comment : '',
    ...(typeof row.canceled === 'boolean' ? { canceled: row.canceled } : {}),
    ...(row.canceled_at !== undefined ? { canceled_at: row.canceled_at as number | string | null } : {}),
    ...(volumeClosed === undefined ? {} : { volume_closed: volumeClosed }),
    ...(pricePosition === undefined ? {} : { price_position: pricePosition }),
    ...(entryCode === undefined ? {} : { entry_code: entryCode }),
  };
}

// Recursively unwraps deal arrays from top-level arrays or nested `{ data/deals/items/records/rows/result/history }` envelopes
export const readDealsPayload = (json: unknown, depth = 0): Deal[] => {
  if (Array.isArray(json)) return json.map(validateDeal);
  if (!json || typeof json !== 'object' || depth > 2) throw new InvalidDealsResponseError();
  const payload = json as Record<string, unknown>;
  for (const key of ['data', 'deals', 'items', 'records', 'rows', 'result', 'history']) {
    if (key in payload) return readDealsPayload(payload[key], depth + 1);
  }

  throw new InvalidDealsResponseError();
};

// Result object returned by `fetchAccountDealHistory` including completeness metadata for the UI
export type DealHistoryResult = {
  // All validated deals collected across pages
  deals: Deal[];

  // True if all pages were fetched until a short/empty page; false if truncated
  complete: boolean;

  // Reason why history is incomplete ('page-limit', 'repeated-page', 'legacy-fallback'), or null when complete
  reason: 'page-limit' | 'repeated-page' | 'legacy-fallback' | null;

  // Epoch milliseconds when the fetch completed
  fullFetchedAt: number;
};

/** Contract 6.4: /account/deals returns at most 1000 rows per page. */
export const ACCOUNT_DEALS_PAGE_SIZE = 1000;

/** Safety cap for one full-history walk (10k deals). */
export const ACCOUNT_DEALS_MAX_PAGES = 10;

// Function signature for fetching a single page of account deals
export type AccountDealsPageFetcher = (
  limit: number,
  offset: number,
  from?: number,
  to?: number,
) => Promise<Deal[]>;

// Internal helper: computes a compact deterministic FNV-1a signature for a page of deals to detect servers that ignore `offset`
const dealPageSignature = (deals: Deal[]): string => {
  let hash = 2166136261;
  const mixText = (text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 31;
    hash = Math.imul(hash, 16777619);
  };
  mixText(String(deals.length));
  for (const deal of deals) {
    mixText(`${deal.ticket}:${deal.time}:${deal.entry}:${deal.volume}`);
  }
  const firstTicket = deals.length > 0 ? deals[0].ticket : 0;
  const lastTicket = deals.length > 0 ? deals[deals.length - 1].ticket : 0;
  return `${deals.length}:${firstTicket}:${lastTicket}:${(hash >>> 0).toString(36)}`;
};

/**
 * Walks GET /account/deals with offset paging (limit=1000) until a short or
 * empty page. A repeated page (a server that ignores offset) stops the walk.
 */
export const fetchAccountDealHistory = async (
  options: Readonly<{
    from?: number;
    to?: number;
    maxPages?: number;
    /** Optional smaller first-page size (e.g. 60) so the first viewport paints immediately before bulk pages follow. */
    initialPageSize?: number;
    fetchPage?: AccountDealsPageFetcher;
    onProgress?: (partial: DealHistoryResult) => void;
  }> = {},
): Promise<DealHistoryResult> => {
  const customFetchPage = options.fetchPage;
  const defaultMaxPages = shouldConserveDeviceMemory()
    ? Math.max(2, Math.round(ACCOUNT_DEALS_MAX_PAGES * getMemoryBudgetScale()))
    : ACCOUNT_DEALS_MAX_PAGES;
  const requestedPages = options.maxPages ?? defaultMaxPages;
  const maxPages = Number.isFinite(requestedPages)
    ? Math.max(1, Math.min(ACCOUNT_DEALS_MAX_PAGES, Math.floor(requestedPages)))
    : defaultMaxPages;
  const firstPageLimit =
    typeof options.initialPageSize === 'number' &&
    Number.isFinite(options.initialPageSize) &&
    options.initialPageSize > 0
      ? Math.max(1, Math.min(ACCOUNT_DEALS_PAGE_SIZE, Math.floor(options.initialPageSize)))
      : ACCOUNT_DEALS_PAGE_SIZE;
  const useTicketDedup = firstPageLimit < ACCOUNT_DEALS_PAGE_SIZE;
  // When page 0 is a small fast-paint primer (e.g. 60 rows), do not let that primer consume
  // one of the full 1,000-row page slots (which would otherwise truncate 10,000-deal / 5,000-trade
  // accounts at 9,060 deals).
  const effectiveMaxPages = useTicketDedup && options.maxPages === undefined
    ? maxPages + 1
    : maxPages;
  const deals: Deal[] = [];
  const seenSignatures = new Set<string>();
  const seenTickets = useTicketDedup ? new Set<number>() : null;
  let offset = 0;
  const result = (
    complete: boolean,
    reason: DealHistoryResult['reason'] = null,
    copyForProgress = false,
  ): DealHistoryResult => ({
    deals: copyForProgress ? deals.slice() : deals,
    complete,
    reason,
    fullFetchedAt: Date.now(),
  });

  // Walk pages sequentially up to `effectiveMaxPages`
  for (let page = 0; page < effectiveMaxPages; page += 1) {
    // Halt immediately before launching another loopback page during iOS
    // inactive/background suspension or OTA reload quiesce (`RTX5-MOBILE-3`).
    if (isTimedFetchOtaReloadQuiesced()) {
      throw createLifecycleAbortError('Request aborted: OTA update reload in progress.');
    }
    if (isTimedFetchBackgroundSuspended()) {
      throw createLifecycleAbortError('Request aborted: app is suspended in background.');
    }

    const pageLimit = page === 0 ? firstPageLimit : ACCOUNT_DEALS_PAGE_SIZE;
    let rows: Deal[];
    let headerNextOffset: number | null = null;
    if (customFetchPage) {
      rows = readDealsPayload(await customFetchPage(pageLimit, offset, options.from, options.to));
    } else {
      const pageResult = await dealsApi.getAccountDealsPage(pageLimit, offset, options.from, options.to);
      rows = pageResult.deals;
      headerNextOffset = pageResult.nextOffset;
    }

    // An empty page means all deals have been read
    if (rows.length === 0) return result(true);

    // Stop if the server returned the exact same page again (ignored offset)
    const signature = dealPageSignature(rows);
    if (seenSignatures.has(signature)) return result(false, 'repeated-page');
    seenSignatures.add(signature);

    if (seenTickets) {
      let addedCount = 0;
      for (const row of rows) {
        if (Number.isFinite(row.ticket) && row.ticket > 0) {
          if (seenTickets.has(row.ticket)) continue;
          seenTickets.add(row.ticket);
        }
        deals.push(row);
        addedCount += 1;
      }
      // If a subsequent full page yielded zero unseen deals, the server ignored offset.
      if (page > 0 && addedCount === 0) return result(false, 'repeated-page');
    } else {
      deals.push(...rows);
    }

    // A page shorter than its requested limit is the final page
    if (rows.length < pageLimit) return result(true);

    // Emit progress after the fast first viewport page (and after the first full bulk page)
    // so the History UI renders immediately and updates smoothly while remaining pages stream.
    if (options.onProgress && (page === 0 || (useTicketDedup && page === 1))) {
      options.onProgress(result(false, null, true));
    }

    // Prefer gateway `X-Next-Offset` header when present because page-0 RAM overlay
    // can return extra rows while persisted DB offset advances by persisted count.
    offset = headerNextOffset !== null && headerNextOffset > offset
      ? headerNextOffset
      : offset + rows.length;
  }

  // Reached `maxPages` cap without encountering a short/empty page
  return result(false, 'page-limit');
};

/** Compatibility array API for callers that do not render completeness. */
export const fetchAllAccountDeals = async (options: Parameters<typeof fetchAccountDealHistory>[0] = {}): Promise<Deal[]> =>
  (await fetchAccountDealHistory(options)).deals;

// ─────────────────────────────────────────────────────────────────────────────
// Trading API — Account Deals (JWT-resolved, date-range aware)
// Endpoint: GET /api/v2/account/deals
// Like /deals/{login} but the account is resolved from the Bearer token — no
// login parameter needed. Supports optional from/to Unix timestamp filtering
// so the History screen can honour the date range the user selected.
// ─────────────────────────────────────────────────────────────────────────────

export const dealsApi = {
  /**
   * Fetch deal history for the authenticated user's trading account.
   *
   * GET /api/v2/account/deals?limit={limit}&offset={offset}[&from={from}&to={to}]
   *
   * Account is resolved server-side from the session JWT — no login param needed.
   * Optionally pass `from` and `to` as Unix timestamps (seconds) to restrict the
   * result to a specific date window (e.g. Last 6 months, custom calendar range).
   *
   * PRIMARY deals source (contract 6.4): offset paging works, max 1000 rows.
   * Use fetchAllAccountDeals() to walk every page.
   *
   * @param limit  - Max records to return (default and max: 1000)
   * @param offset - Pagination offset (default: 0)
   * @param from   - Range start as Unix seconds (optional)
   * @param to     - Range end as Unix seconds (optional, defaults to now on server)
   */
  getAccountDealsPage: async (
    limit = ACCOUNT_DEALS_PAGE_SIZE,
    offset = 0,
    from?: number,
    to?: number,
  ): Promise<{ deals: Deal[]; nextOffset: number | null }> => {
    // Build query parameters for limit, offset, and optional date range
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });

    if (from != null && Number.isFinite(from)) params.set('from', String(Math.floor(from)));
    if (to != null && Number.isFinite(to)) params.set('to', String(Math.floor(to)));

    // Request `/account/deals` via the authenticated apiClient
    const response = await apiClient(`/account/deals?${params.toString()}`);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw { response: { data: errorData, status: response.status } };
    }

    const rawNextOffset = response.headers?.get?.('x-next-offset');
    const parsedNextOffset = rawNextOffset != null && rawNextOffset.trim() !== '' ? Number(rawNextOffset) : NaN;
    const nextOffset = Number.isSafeInteger(parsedNextOffset) && parsedNextOffset > 0 ? parsedNextOffset : null;

    // Validate and return the parsed Deal array + optional server `X-Next-Offset` cursor
    return {
      deals: readDealsPayload(await response.json()),
      nextOffset,
    };
  },

  getAccountDeals: async (
    limit = ACCOUNT_DEALS_PAGE_SIZE,
    offset = 0,
    from?: number,
    to?: number,
  ): Promise<Deal[]> => (await dealsApi.getAccountDealsPage(limit, offset, from, to)).deals,

  /**
   * Fetch deal history for a trading account.
   *
   * GET /api/v2/deals/{login}?limit={limit}&offset={offset}[&from={from}&to={to}]
   *
   * FALLBACK ONLY (contract 6.4): the v3 gateway ignores paging here, caps
   * the result at 500 rows and sends no `position_ticket`. Prefer
   * fetchAllAccountDeals().
   *
   * Deals are the atomic execution records that compose positions.
   * Each deal has an `entry` field indicating whether it opened ("entry_in")
   * or closed ("entry_out") exposure, and an `action` field for direction.
   *
   * @param login   - The MT5 account login number (e.g. 200074)
   * @param limit   - Maximum number of deals to return (default: 50)
   * @param offset  - Pagination offset (default: 0)
   * @returns Array of Deal objects from the account's history
   */
  getDeals: async (login: number, limit = 1000, offset = 0, from?: number, to?: number): Promise<Deal[]> => {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });

    if (from != null && Number.isFinite(from)) params.set('from', String(Math.floor(from)));
    if (to != null && Number.isFinite(to)) params.set('to', String(Math.floor(to)));

    const response = await apiClient(`/deals/${login}?${params.toString()}`);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw { response: { data: errorData, status: response.status } };
    }

    return readDealsPayload(await response.json());
  },
};

// Default page chunk size for `fetchDealsWithFallback`
export const DEALS_HISTORY_CHUNK_SIZE = 500;

// Maximum number of deal rows collected by `fetchDealsWithFallback`
export const DEALS_HISTORY_MAX_ROWS = 25_000;

// Deduplicates an array of deal objects by their `ticket` / `deal` / `id` key while preserving order
export function deduplicateDeals<T extends Record<string, any>>(deals: readonly T[]): T[] {
  const byId = new Map<string, T>();
  const result: T[] = [];

  for (const deal of deals) {
    if (!deal || typeof deal !== 'object') continue;
    const rawKey = deal.ticket ?? deal.deal ?? deal.id;
    const key =
      rawKey !== undefined && rawKey !== null && String(rawKey).trim() !== ''
        ? String(rawKey).trim()
        : null;

    if (key === null) {
      result.push(deal);
      continue;
    }

    if (!byId.has(key)) {
      byId.set(key, deal);
      result.push(deal);
    }
  }

  return result;
}

// Internal helper: returns true if an error status is 404 or 501 (indicating `/account/deals` is not implemented)
const isDealEndpointFallbackStatus = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, any>;
  const status = Number(record.status ?? record.response?.status);

  return status === 404 || status === 501;
};

// Paginates `/account/deals` and automatically falls back to `/deals/{login}` on 404/501
export async function fetchDealsWithFallback(options: {
  login?: number | string;
  from?: number;
  to?: number;
  pageSize?: number;
  maxRows?: number;
  fetchAccountPage?: AccountDealsPageFetcher;
  fetchLoginPage?: (
    login: number,
    limit: number,
    offset: number,
    from?: number,
    to?: number,
  ) => Promise<Deal[]>;
}): Promise<Deal[]> {
  const pageSize = options.pageSize ?? DEALS_HISTORY_CHUNK_SIZE;
  const defaultMaxRows = shouldConserveDeviceMemory()
    ? Math.max(2_500, Math.round(10_000 * getMemoryBudgetScale()))
    : DEALS_HISTORY_MAX_ROWS;
  const maxRows = options.maxRows ?? defaultMaxRows;
  const fetchAccountPage = options.fetchAccountPage ?? dealsApi.getAccountDeals;
  const fetchLoginPage = options.fetchLoginPage ?? dealsApi.getDeals;
  const loginNum = options.login !== undefined ? Number(options.login) : NaN;

  const collected: Deal[] = [];
  const seenSignatures = new Set<string>();
  let offset = 0;
  let useLoginFallback = false;

  while (collected.length < maxRows) {
    let page: Deal[];
    if (!useLoginFallback) {
      try {
        page = await fetchAccountPage(pageSize, offset, options.from, options.to);
      } catch (err) {
        if (
          isDealEndpointFallbackStatus(err) &&
          Number.isFinite(loginNum) &&
          loginNum > 0
        ) {
          useLoginFallback = true;
          page = await fetchLoginPage(loginNum, pageSize, offset, options.from, options.to);
        } else {
          throw err;
        }
      }
    } else {
      page = await fetchLoginPage(loginNum, pageSize, offset, options.from, options.to);
    }

    if (!Array.isArray(page) || page.length === 0) {
      break;
    }

    const sig = dealPageSignature(page);
    if (seenSignatures.has(sig)) {
      break;
    }

    seenSignatures.add(sig);

    collected.push(...page);
    if (page.length < pageSize) {
      break;
    }

    offset += pageSize;
  }

  return deduplicateDeals(collected).slice(0, maxRows);
}
