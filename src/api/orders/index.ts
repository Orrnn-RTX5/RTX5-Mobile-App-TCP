// =================================================================================================
// FILE: index.ts (the "front door" of the orders folder)
//
// WHAT THIS FILE DOES (in simple words)
// Other parts of the app import from this one file instead of importing from many small files. It
// does two jobs:
//   1. It passes on ("re-exports") the types and helper functions that live in the other files of
//      this folder.
//   2. It builds "ordersApi": one object that holds every order action:
//        - read the order history
//        - place a market order (buy or sell now)
//        - place a pending order (buy or sell later, at a chosen price)
//        - list, change and cancel pending orders
//
// This file has almost no logic of its own. The real work is done in the files it imports.
// =================================================================================================

/**
 * Market Order Execution API (V2).
 *
 * Covers:
 *  GET  /api/v2/account/orders       — order history via JWT, limit=1000&offset paging (preferred)
 *  GET  /api/v2/orders/{login}       — order history by login (fallback; no paging, max 500)
 *  POST /api/v2/orders               — place a new market order
 *
 * Originally a single 547-line file; split for the 500-line ceiling into:
 *   - `types.ts`            — request/response shapes
 *   - `symbolResolver.ts`   — instrument-catalog symbol matching
 *   - `placeMarketOrder.ts` — POST /orders body
 *   - `placePendingOrder.ts` — POST /orders/pending body
 */
// apiClient sends a request to the trading server. It adds the server address and the login token
// for us.
import { apiClient } from '../apiClient';

// The function that places a market order (buy or sell right now).
import { placeMarketOrder } from './placeMarketOrder';

// The function that places a pending order (buy or sell later, at a chosen price).
import { placePendingOrder } from './placePendingOrder';

// The functions that cancel, list and change pending orders.
import {
  // Cancels (deletes) an active pending order on the trading server.
  cancelPendingOrder,

  // Fetches the current list of pending orders for the active session.
  listPendingOrders,

  // Modifies the trigger price, limit price, SL/TP, or expiry of a pending order.
  modifyPendingOrder,
} from './pendingOrders';

// Request Execution (two-step quote request and confirmation).
import {
  confirmRequestQuote,
  requestQuote,
} from './requestQuote';

// Descriptions (types) of the two shapes an order-history row can have.
import type { AccountOrder, LoginOrder } from './types';

// Order-history helpers: the page size, read one page, read all pages, clean one row, and read the
// pending-order history.
import {
  // Default number of rows per page (1000) for `/account/orders`.
  ACCOUNT_ORDERS_PAGE_SIZE,

  // Fetches a single page of `/account/orders` using `limit` and `offset`.
  fetchAccountOrdersPage,

  // Walks all pages of `/account/orders` and normalizes every row.
  fetchAllAccountOrders,

  // Normalizes any raw order-history row into the `LoginOrder` shape.
  normalizeOrderHistoryRow,

  // Fetches order history for a specific account login and date range.
  fetchPendingOrderHistory,
} from './orderHistory';

// Pass on the history helpers, so other files can import them from this folder directly.
export {
  // Maximum number of `/account/orders` pages to walk (50 pages).
  ACCOUNT_ORDERS_MAX_PAGES,

  // Default page size (1000 rows) for `/account/orders`.
  ACCOUNT_ORDERS_PAGE_SIZE,

  // Helper that fetches and normalizes all `/account/orders` pages.
  fetchAllAccountOrders,

  // Helper that normalizes a raw history row into `LoginOrder`.
  normalizeOrderHistoryRow,
} from './orderHistory';

// Pass on the type of a "read one page" function.
export type { AccountOrdersPageFetcher } from './orderHistory';

// Pass on the request and answer types of orders.
export type {
  // Historical order row returned by `GET /account/orders`.
  AccountOrder,

  // Historical order row returned by `GET /orders/{login}` and used by screens.
  LoginOrder,

  // Standard error response envelope from order endpoints.
  OrderErrorResponse,

  // Union of the six supported pending order types.
  PendingOrderType,

  // Input payload for placing a new pending order.
  PlacePendingOrderPayload,

  // Server response returned when a pending order is placed.
  PlacePendingOrderResponse,

  // Input payload for placing a new market order.
  PlaceOrderPayload,

  // Server response returned when a market order is filled.
  PlaceOrderResponse,
} from './types';

// Pass on the types used for pending orders.
export type {
  // Input fields allowed when modifying an existing pending order.
  ModifyPendingOrderInput,

  // Optional idempotency, abort signal, and retry settings for pending mutations.
  PendingOrderMutationOptions,

  // Normalized pending order row stored in the frontend state.
  PendingOrderReadModel,

  // Outcome returned after modifying or cancelling a pending order.
  PendingOrderReconciliationResult,
} from './pendingOrders';

// Pass on two pending-order helper functions.
export {
  // Validates and builds the JSON request body for `PUT /orders/pending/{ticket}`.
  buildModifyPendingOrderRequestBody,

  // Validates and normalizes a raw pending order DTO into `PendingOrderReadModel`.
  normalizePendingOrderDto,
} from './pendingOrders';

// Pass on Request Execution helpers, constants, error class, and types.
export {
  REQUEST_QUOTE_DEFAULT_TIMEOUT_MS,
  REQUEST_QUOTE_HTTP_TIMEOUT_MS,
  REQUEST_QUOTE_MAX_TIMEOUT_MS,
  REQUEST_QUOTE_MIN_TIMEOUT_MS,
  RequestQuoteApiError,
  clampRequestQuoteTimeoutMs,
  confirmRequestQuote,
  requestQuote,
} from './requestQuote';
export type {
  ConfirmRequestQuotePayload,
  ConfirmRequestQuoteResponse,
  QuoteRequestRecord,
  RequestQuoteClientOptions,
  RequestQuotePayload,
  RequestQuoteRequester,
  RequestQuoteSide,
  RequestQuoteState,
} from './requestQuote';

// -------------------------------------------------------------------------------------------------
// ordersApi - every order action in one object
// -------------------------------------------------------------------------------------------------
// This is the main object the rest of the app uses. Each property below is one action.
export const ordersApi = {
  // ACTION 1: read the order history of one account by its login number. This is the older way; it
  // has no paging.
  /**
   * Fetch order history for a specific MT5 account login.
   *
   * GET /api/v2/orders/{login}?limit={limit}
   *
   * Only returns orders for accounts owned by the authenticated user —
   * the server returns 404 if the login belongs to another user.
   *
   * NOTE: Real field names differ from Swagger — use `LoginOrder` (not `AccountOrder`).
   */
  getOrdersByLogin: async (login: number, limit = 500): Promise<LoginOrder[]> => {
    // Ask the server for up to "limit" orders of this account.
    const response = await apiClient(`/orders/${login}?limit=${limit}`);

    // If the server answered with an error status...
    if (!response.ok) {
      // ...read the error details from the body. If the body is not valid JSON, use an empty
      // object...
      const errorData = await response.json().catch(() => ({}));

      // ...and stop by throwing an object that holds the error details and the status code.
      throw { response: { data: errorData, status: response.status } };
    }

    // Read the answer body as JSON.
    const json = await response.json();

    // The server may send the list directly...
    if (Array.isArray(json)) return json;

    // ...or wrapped inside a "data" field. Both forms are accepted.
    if (Array.isArray(json?.data)) return json.data;

    // Any other shape: return an empty list.
    return [];
  },

  // ACTION 2: read ONE PAGE of the order history of the logged-in account. "limit" is how many rows
  // to read, "offset" is how many rows to skip first. The real work is done in orderHistory.ts.
  /**
   * Fetch order history for the authenticated user's trading account.
   *
   * GET /api/v2/account/orders?limit={limit}&offset={offset}
   *
   * The account is resolved from the session JWT — no `login` parameter needed.
   */
  getAccountOrders: async (
    // Maximum number of rows to fetch in this page (defaults to 1000).
    limit = ACCOUNT_ORDERS_PAGE_SIZE,

    // Number of rows to skip before starting this page (defaults to 0).
    offset = 0,

    // Delegate to `fetchAccountOrdersPage` and cast the result to `AccountOrder[]`.
  ): Promise<AccountOrder[]> => fetchAccountOrdersPage(limit, offset) as Promise<AccountOrder[]>,

  // ACTION 3: read the order history used by the History and Chart screens. The real work is done
  // in orderHistory.ts.
  /**
   * Order history for the History/Chart screens (contract 6.4): paged
   * /account/orders is preferred; /orders/{login} (no paging, max 500 rows)
   * is used only if the account endpoint fails.
   */
  getOrderHistory: fetchPendingOrderHistory,

  // ACTIONS 4 to 8 come straight from the other files of this folder.
  // Place a market order (buy or sell right now).
  placeMarketOrder,

  // Place a pending order.
  placePendingOrder,

  // Read the list of pending orders.
  listPendingOrders,

  // Change a pending order (price, Stop Loss, Take Profit, expiry).
  modifyPendingOrder,

  // Cancel a pending order.
  cancelPendingOrder,

  // Request a live executable quote for Request Execution symbols.
  requestQuote,

  // Confirm an active Request Execution quote.
  confirmRequestQuote,
};
