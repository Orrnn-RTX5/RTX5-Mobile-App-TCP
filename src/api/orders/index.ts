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
  cancelPendingOrder,
  listPendingOrders,
  modifyPendingOrder,
} from './pendingOrders';
// Descriptions (types) of the two shapes an order-history row can have.
import type { AccountOrder, LoginOrder } from './types';
// Order-history helpers: the page size, read one page, read all pages, clean one row, and read the
// pending-order history.
import {
  ACCOUNT_ORDERS_PAGE_SIZE,
  fetchAccountOrdersPage,
  fetchAllAccountOrders,
  normalizeOrderHistoryRow,
  fetchPendingOrderHistory,
} from './orderHistory';

// Pass on the history helpers, so other files can import them from this folder directly.
export {
  ACCOUNT_ORDERS_MAX_PAGES,
  ACCOUNT_ORDERS_PAGE_SIZE,
  fetchAllAccountOrders,
  normalizeOrderHistoryRow,
} from './orderHistory';
// Pass on the type of a "read one page" function.
export type { AccountOrdersPageFetcher } from './orderHistory';

// Pass on the request and answer types of orders.
export type {
  AccountOrder,
  LoginOrder,
  OrderErrorResponse,
  PendingOrderType,
  PlacePendingOrderPayload,
  PlacePendingOrderResponse,
  PlaceOrderPayload,
  PlaceOrderResponse,
} from './types';
// Pass on the types used for pending orders.
export type {
  ModifyPendingOrderInput,
  PendingOrderMutationOptions,
  PendingOrderReadModel,
  PendingOrderReconciliationResult,
} from './pendingOrders';
// Pass on two pending-order helper functions.
export {
  buildModifyPendingOrderRequestBody,
  normalizePendingOrderDto,
} from './pendingOrders';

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
    limit = ACCOUNT_ORDERS_PAGE_SIZE,
    offset = 0,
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
};
