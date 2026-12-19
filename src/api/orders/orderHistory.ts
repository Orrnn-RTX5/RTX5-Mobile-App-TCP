// =================================================================================================
// FILE: orderHistory.ts
//
// WHAT THIS FILE DOES (in simple words)
// It reads the list of past orders (the "order history") from the server, for the History and Chart
// screens. Different server endpoints send the rows with different field names, so this file also
// "normalizes" every row: it renames and cleans the fields so that all rows have the same shape
// (the LoginOrder shape from types.ts).
//
// THE THREE WAYS TO READ THE HISTORY
//   1. GET /orders/history/{login}?from=...&to=... the main way, used first
//   2. GET /account/orders?limit=1000&offset=... fallback; read page by page
//   3. GET /orders/{login}?limit=500 last fallback; at most 500 rows
//
// This file has no React Native imports, so it can be tested with plain Node.
// =================================================================================================

/**
 * Order history (backend contract v3, 6.4).
 *
 * Gateway history uses `GET /orders/history/{login}?from=...&to=...`.
 * The paginated legacy account-orders reader remains available separately.
 * Kept free of React Native imports so it is unit-testable in Node.
 */
// apiClient sends a request to the trading server. It adds the server address and the login token
// for us.
import { apiClient } from '../apiClient';

// The shape of one history row (see types.ts).
import type { LoginOrder } from './types';

// Turns many spellings of a side ("BUY", "Buy" and so on) into "buy" or "sell".
import { normalizeTradeSide } from '../../domain/tradeSide';

// Builds the normal app error from an HTTP status and an error body.
import { createTradingApiError } from '../tradingErrors';
import { captureActiveBrokerSessionProvenance } from '../../state/activeBrokerSession';
import {
  createLifecycleAbortError,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../../utils/apiLatency';
import {
  getMemoryBudgetScale,
  shouldConserveDeviceMemory,
} from '../../utils/devicePerformanceTier';

// Remember broker API bases where `GET /orders/history/{login}` returned 404/405
// (`broker-backend-v2-tcp-new` exposes `/account/orders` and `/orders/{login}` instead)
// so 10-second History polls never emit a guaranteed 404 on every single poll.
const orderHistoryUnsupportedBases = new Set<string>();

// One page of the account-orders endpoint has 1000 rows.
/** Contract 6.4: /account/orders pages with limit=1000&offset=N. */
export const ACCOUNT_ORDERS_PAGE_SIZE = 1000;

// Read at most 50 pages (50 000 rows). This stops an endless loop if the server keeps sending
// pages. On constrained cellular links, default fallback paging caps at 5 pages unless overridden.
export const ACCOUNT_ORDERS_MAX_PAGES = 50;
export const LOW_BANDWIDTH_ACCOUNT_ORDERS_MAX_PAGES = 5;

const isLowBandwidthOrderHistoryNetwork = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nq = require('../../utils/networkQuality') as { isLowBandwidthNetwork?: () => boolean };
    return Boolean(nq?.isLowBandwidthNetwork?.());
  } catch {
    return false;
  }
};

// Scales default order-history paging caps under memory conservation so <=4 GB
// devices do not materialize 50,000 order records into Hermes RAM at once.
const getDefaultAccountOrdersMaxPages = (lowBandwidth: boolean): number => {
  const conserving =
    typeof shouldConserveDeviceMemory === 'function' && shouldConserveDeviceMemory();
  if (conserving) {
    const scale =
      typeof getMemoryBudgetScale === 'function' ? getMemoryBudgetScale() : 0.5;
    const memoryCapped = Math.max(2, Math.round(10 * scale));
    return lowBandwidth
      ? Math.min(LOW_BANDWIDTH_ACCOUNT_ORDERS_MAX_PAGES, memoryCapped)
      : memoryCapped;
  }
  return lowBandwidth ? LOW_BANDWIDTH_ACCOUNT_ORDERS_MAX_PAGES : ACCOUNT_ORDERS_MAX_PAGES;
};

// A plain object whose fields are not known yet ("field name -> any value").
type UnknownRecord = Record<string, unknown>;

// Helper: go through the given field names in order and return the value of the first field that is
// set (not undefined and not null).
const firstDefined = (record: UnknownRecord, keys: readonly string[]): unknown => {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }

  return undefined;
};

// -------------------------------------------------------------------------------------------------
// Normalizing one history row
// -------------------------------------------------------------------------------------------------
// Makes every history row look the same, whatever endpoint it came from. When a row already has the
// standard field, that value is kept.
/**
 * Normalises an /account/orders row (`price`, `time_create`) into the
 * LoginOrder read model (`price_open`, `time_setup`, `time_done`) that the
 * History and Chart screens already render. Existing LoginOrder keys win.
 */
export const normalizeOrderHistoryRow = (value: unknown): LoginOrder => {
  // The input as an object. If it is not an object, use an empty one.
  const record = (value && typeof value === 'object' ? value : {}) as UnknownRecord;

  // Start the result as a copy of all input fields.
  const normalized: UnknownRecord = { ...record };

  // The order price: "price_open" first, then "price".
  const priceOpen = firstDefined(record, ['price_open', 'price']);

  // When the order was created: the first time field that is set.
  const timeSetup = firstDefined(record, ['time_setup', 'created_at', 'time_create', 'time']);

  // When the order was finished (filled, cancelled, expired and so on): the first time field that
  // is set. A "time_done" of 0 or less counts as "not set".
  const timeDone = firstDefined({ ...record, time_done: Number(record.time_done) > 0 ? record.time_done : undefined }, ['time_done', 'filled_at', 'cancelled_at', 'expired_at', 'updated_at', 'time_close', 'time_update']);

  // Helper: turn a time into Unix seconds. A date text such as "2026-11-12T10:00:00Z" is converted.
  // A number, or text with only digits, is used as it is.
  const seconds = (value: unknown): number => typeof value === 'string' && !/^\d+(\.\d+)?$/.test(value)
    ? Math.floor(Date.parse(value) / 1000) : Number(value);

  // The order ID: "ticket", then "order_ticket", then "id".
  normalized.ticket = Number(record.ticket ?? record.order_ticket ?? record.id);

  // The size: "volume", then "requested_volume", otherwise 0.
  normalized.volume = Number(record.volume ?? record.requested_volume ?? 0);

  // The direction. If it cannot be read, guess it from the type: a type starting with "sell" means
  // sell, anything else means buy.
  normalized.side = normalizeTradeSide(record.side) ?? (String(record.type).toLowerCase().startsWith('sell') ? 'sell' : 'buy');

  // The status in lower-case. The spelling "canceled" becomes "cancelled", so the screens only need
  // to know one spelling.
  normalized.status = String(record.status ?? '').toLowerCase().replace(/^canceled$/, 'cancelled');

  // Stop Loss: the older name first, then the newer name.
  normalized.price_sl = record.price_sl ?? record.sl;

  // Take Profit: the older name first, then the newer name.
  normalized.price_tp = record.price_tp ?? record.tp;

  // The stop-limit price under any of its three names.
  normalized.price_limit = record.price_limit ?? record.price_stop_limit ?? record.stop_limit_price;

  // Store the open price as a number when present.
  if (priceOpen !== undefined) normalized.price_open = Number(priceOpen);

  // Store the setup time in Unix seconds when present.
  if (timeSetup !== undefined) normalized.time_setup = seconds(timeSetup);

  // Store the completion time in Unix seconds when present.
  if (timeDone !== undefined) normalized.time_done = seconds(timeDone);

  // Give back the cleaned row as a LoginOrder.
  return normalized as unknown as LoginOrder;
};

// The HTTP status codes that mean "this server does not support the main history endpoint". Only
// these allow the fallback ways.
const isOrderHistoryFallbackStatus = (status: number): boolean =>
  status === 400 || status === 404 || status === 405 || status === 501;

// -------------------------------------------------------------------------------------------------
// Reading the history of one account (the main entry point)
// -------------------------------------------------------------------------------------------------
// Inputs: the account number ("login") and an optional time range in Unix seconds ("from" and
// "to").
/** Gateway pending-order history, always addressed to the selected account. */
export async function fetchPendingOrderHistory(
  login: number,
  range: { from?: number; to?: number; maxPages?: number; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<LoginOrder[]> {
  // The account number must be a whole number above 0.
  if (!Number.isSafeInteger(login) || login <= 0) throw new Error('Invalid order-history account login.');

  // The start of the range. Default: 0 (the very beginning).
  const from = Math.floor(range.from ?? 0);

  // The end of the range. Default: now (in seconds).
  const to = Math.floor(range.to ?? Date.now() / 1000);

  // Check the range: whole numbers, not negative, "to" not before "from", and "to" in seconds (a
  // number of 1e11 or more would be milliseconds by mistake).
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to >= 1e11) {
    throw new Error('Order-history dates must be Unix seconds in ascending order.');
  }

  const activeApiBase = captureActiveBrokerSessionProvenance()?.apiBase ?? '';
  const skipLegacyHistoryProbe = Boolean(activeApiBase && orderHistoryUnsupportedBases.has(activeApiBase));
  const fallbackMaxPages = range.maxPages !== undefined && Number.isFinite(range.maxPages)
    ? Math.max(1, Math.floor(range.maxPages))
    : getDefaultAccountOrdersMaxPages(isLowBandwidthOrderHistoryNetwork());
  const conservingMemory =
    typeof shouldConserveDeviceMemory === 'function' && shouldConserveDeviceMemory();
  const legacyOrdersLimit =
    fallbackMaxPages === 1
      ? 200
      : conservingMemory
        ? Math.max(
            200,
            Math.round(
              1000 * (typeof getMemoryBudgetScale === 'function' ? getMemoryBudgetScale() : 0.5),
            ),
          )
        : 1000;

  const requestOptions =
    range.signal || Number.isFinite(range.timeoutMs)
      ? {
          ...(range.signal ? { signal: range.signal } : {}),
          ...(Number.isFinite(range.timeoutMs) ? { timeoutMs: range.timeoutMs } : {}),
        }
      : undefined;

  const fetchViaAccountOrdersFallback = async (): Promise<LoginOrder[] | null> => {
    try {
      // WAY 2: read bounded pages of the account-orders endpoint (`/api/v2/account/orders`)...
      const accountOrders = await fetchAllAccountOrders({
        maxPages: fallbackMaxPages,
        ...(range.signal ? { signal: range.signal } : {}),
        ...(Number.isFinite(range.timeoutMs) ? { timeoutMs: range.timeoutMs } : {}),
      });

      // ...and keep only the rows of this account (a row without an account number is kept too).
      return accountOrders.filter(
        (order) => order.account_login == null || Number(order.account_login) === login,
      );
    } catch {
      if (range.signal?.aborted) {
        const abortError = new Error('Order history request aborted.');
        abortError.name = 'AbortError';
        throw abortError;
      }
      // WAY 2 failed. WAY 3: ask `/orders/{login}?limit=...` (includes RAM overlay on gateway).
      const fallbackResp = await apiClient(
        `/orders/${login}?limit=${legacyOrdersLimit}`,
        requestOptions,
      );

      if (fallbackResp.ok) {
        const fallbackJson = await fallbackResp.json().catch(() => []);
        const fallbackRows = Array.isArray(fallbackJson)
          ? fallbackJson
          : Array.isArray(fallbackJson?.data)
            ? fallbackJson.data
            : [];
        return fallbackRows.map((row: UnknownRecord) =>
          normalizeOrderHistoryRow({ ...row, account_login: login }),
        );
      }
      return null;
    }
  };

  if (skipLegacyHistoryProbe) {
    const fallbackOrders = await fetchViaAccountOrdersFallback();
    if (fallbackOrders !== null) return fallbackOrders;
  }

  // WAY 1: ask the main history endpoint (skipped on subsequent polls once 404/405 is observed).
  const response = await apiClient(`/orders/history/${login}?from=${from}&to=${to}`, requestOptions);

  // The request failed...
  if (!response.ok) {
    // ...because the endpoint is not supported. Remember for this broker base and use fallback:
    if (isOrderHistoryFallbackStatus(response.status)) {
      if (activeApiBase) {
        if (orderHistoryUnsupportedBases.size >= 16) orderHistoryUnsupportedBases.clear();
        orderHistoryUnsupportedBases.add(activeApiBase);
      }
      const fallbackOrders = await fetchViaAccountOrdersFallback();
      if (fallbackOrders !== null) return fallbackOrders;
    }

    // Every way failed, or the error was a real error: throw the server error.
    throw createTradingApiError(response.status, await response.json().catch(() => ({})));
  }

  // The main endpoint worked. Read the body.
  const json = await response.json();

  // Accept a plain list or a list inside "data".
  const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : null;

  // Any other shape is an error.
  if (!rows) throw createTradingApiError(502, { message: 'Order history must be an array.' });

  // Check and normalize every row.
  return rows.map((row: UnknownRecord) => {
    // Safety check: a row of ANOTHER account means the answer is wrong, so stop with an error.
    if (row.account_login != null && Number(row.account_login) !== login) {
      throw createTradingApiError(502, { message: 'Order history returned a row for another account.' });
    }

    // Normalize the row and set this account number on it.
    return normalizeOrderHistoryRow({ ...row, account_login: login });
  });
}

// -------------------------------------------------------------------------------------------------
// Reading one page of the account-orders endpoint
// -------------------------------------------------------------------------------------------------
// "limit" = how many rows, "offset" = how many rows to skip first. The account is taken from the
// login token, so no account number is needed.
/** GET /account/orders?limit={limit}&offset={offset} (account from the JWT). */
export const fetchAccountOrdersPage = async (
  limit: number = ACCOUNT_ORDERS_PAGE_SIZE,
  offset = 0,
  requestOptions?: Readonly<{ signal?: AbortSignal; timeoutMs?: number }>,
): Promise<unknown[]> => {
  // Ask for one page.
  const response = await apiClient(
    `/account/orders?limit=${limit}&offset=${offset}`,
    requestOptions,
  );

  // On an error status: read the error body (an empty object when it is not JSON) and throw it
  // together with the status.
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw { response: { data: errorData, status: response.status } };
  }

  // Read the body.
  const json = await response.json();

  // Accept a plain list...
  if (Array.isArray(json)) return json;

  // ...or a list inside "data".
  if (Array.isArray(json?.data)) return json.data;

  // Any other shape: an empty page.
  return [];
};

// The type of a "read one page" function. Tests pass a fake one.
export type AccountOrdersPageFetcher = (
  limit: number,
  offset: number,
  requestOptions?: Readonly<{ signal?: AbortSignal; timeoutMs?: number }>,
) => Promise<unknown[]>;

// -------------------------------------------------------------------------------------------------
// Reading ALL pages of the account-orders endpoint
// -------------------------------------------------------------------------------------------------
// Reads page after page until a page is empty, shorter than a full page, or the same as a page that
// was already read (some servers ignore the offset and send the same page again).
/** Walks /account/orders pages until a short, empty, or repeated page. */
export const fetchAllAccountOrders = async (
  options: Readonly<{
    maxPages?: number;
    fetchPage?: AccountOrdersPageFetcher;
    signal?: AbortSignal;
    timeoutMs?: number;
  }> = {},
): Promise<LoginOrder[]> => {
  // Use the given page reader (tests), or the real one.
  const fetchPage: AccountOrdersPageFetcher =
    options.fetchPage ?? fetchAccountOrdersPage;
  const pageRequestOptions =
    options.signal || Number.isFinite(options.timeoutMs)
      ? {
          ...(options.signal ? { signal: options.signal } : {}),
          ...(Number.isFinite(options.timeoutMs) ? { timeoutMs: options.timeoutMs } : {}),
        }
      : undefined;

  // The page limit: the given value or capability-scaled default, at least 1.
  const defaultMaxPages = getDefaultAccountOrdersMaxPages(false);
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? defaultMaxPages));

  // All rows collected so far.
  const orders: LoginOrder[] = [];

  // The "fingerprints" of the pages that were already read.
  const seen = new Set<string>();

  // How many rows to skip; it starts at 0.
  let offset = 0;

  // Read at most "maxPages" pages.
  for (let page = 0; page < maxPages; page += 1) {
    if (options.signal?.aborted) {
      const abortError = new Error('Account orders request aborted.');
      abortError.name = 'AbortError';
      throw abortError;
    }
    // Stop immediately before launching another 1,000-row loopback page during
    // iOS inactive/background suspension or OTA reload quiesce (`RTX5-MOBILE-3`).
    if (isTimedFetchOtaReloadQuiesced()) {
      throw createLifecycleAbortError('Request aborted: OTA update reload in progress.');
    }
    if (isTimedFetchBackgroundSuspended()) {
      throw createLifecycleAbortError('Request aborted: app is suspended in background.');
    }

    // Read the next page.
    const rows = pageRequestOptions
      ? await fetchPage(ACCOUNT_ORDERS_PAGE_SIZE, offset, pageRequestOptions)
      : await fetchPage(ACCOUNT_ORDERS_PAGE_SIZE, offset);

    // An empty page: the end.
    if (rows.length === 0) break;

    // The fingerprint of the page: the list of its tickets.
    const signature = JSON.stringify(rows.map((row) => (row as UnknownRecord)?.ticket ?? null));

    // The same page came back again: stop, so the loop cannot run forever.
    if (seen.has(signature)) break;

    // Remember this page.
    seen.add(signature);

    // Normalize the rows and add them to the result.
    orders.push(...rows.map(normalizeOrderHistoryRow));

    // A page shorter than 1000 rows is the last page.
    if (rows.length < ACCOUNT_ORDERS_PAGE_SIZE) break;

    // Skip the rows that were already read.
    offset += rows.length;
  }

  // All rows.
  return orders;
};
