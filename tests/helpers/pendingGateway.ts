// ============================================================================
// FILE: tests/helpers/pendingGateway.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Builds a self-contained, in-memory pending-order integration test harness
//   (`makePendingGatewayHarness`) that connects the real production pending
//   order state stores and API modules to a simulated Broker Gateway server:
//     1. Session Ownership & Account Switching (`ownerFor`, `owner`, `isCurrent`,
//        `switchAccount`):
//        Creates frozen `ActiveBrokerSessionOwnerStamp` snapshots (defaulting
//        to account `200019`) and lets tests switch accounts mid-flight to
//        verify that stale reads, late callbacks, or wrong-account writes are
//        rejected (`StaleBrokerSessionError`).
//     2. Isolated Production Stores (`store`, `notifications`):
//        Loads fresh sandboxed instances of `src/state/pendingOrdersState.ts`
//        (`usePendingOrdersState`, `publishPendingOrdersSnapshot`,
//        `upsertPendingOrder`, `removePendingOrder`) and
//        `src/state/pendingOrderNotifications.ts` (`usePendingOrderNotifications`,
//        `notifyPendingOrder`, `dismissPendingOrderNotification`).
//     3. Simulated Broker Gateway HTTP Server (`apiClient`):
//        Implements the backend v3 pending-order contract in memory:
//          - `GET /orders/pending/{login}`: Returns active `'PENDING'` rows for
//            `login` (intentionally omitting `account_login` per the Gateway
//            contract) and supports pausing responses via `holdNextList()`.
//          - `GET /orders/history/{login}`: Returns cancelled/historical rows
//            for `login`.
//          - `POST /orders/pending`: Validates UUID v4 `client_order_id`,
//            idempotency conflicts (`409 IDEMPOTENCY_CONFLICT`), `account_login`,
//            `side`, and symbol availability (`400 SYMBOL_NOT_FOUND`), then
//            assigns a monotonic `ticket` (`++sequence`) and stores the order.
//          - `PUT /orders/pending/{ticket}`: Validates allowed modify keys and
//            ensures cleared `sl`/`tp` are sent as `null` (never `0`), then
//            updates the stored row in place.
//          - `DELETE /orders/pending/{ticket}`: Validates `account_login` query
//            and body keys (`['account_login', 'client_order_id']`), deletes
//            the active row, and appends a `'CANCELLED'` record to `history`.
//     4. Real Production Order Modules (`mutations`, `placement`, `historyApi`):
//        Loads `src/api/orders/pendingOrders.ts`,
//        `src/api/orders/placePendingOrder.ts`, and
//        `src/api/orders/orderHistory.ts` wired to `apiClient` so integration
//        tests exercise the real production code paths end-to-end.
//
//   Note: This file is an in-memory Node.js test harness (logical test
//   infrastructure) and does not directly render UI components.
// ============================================================================

// Node's strict assertion module used to enforce Gateway wire-contract invariants inside `apiClient`.
import assert from 'node:assert/strict';

// Zustand store factory injected into the sandboxed pending-order state modules.
import { create } from 'zustand';

// VM sandbox loader that executes production TypeScript modules with injected dependencies.
import { loadProductionModule } from './productionModule';

// Production pending-order payload builder, type normalizer, and payload validation error class.
import { buildPendingOrderRequestBody, normalizePendingOrderReadType, PendingOrderPayloadError } from '../../src/api/orders/pendingOrderPayload';

// Production idempotency key and RFC 4122 UUID v4 generators.
import { createTradeIdempotencyKey, createUuidV4 } from '../../src/api/tradeIdempotency';

// Production factory for structured HTTP trading API errors.
import { createTradingApiError } from '../../src/api/tradingErrors';

// Production validator ensuring a trade side is `'buy'` or `'sell'`.
import { assertTradeSide } from '../../src/domain/tradeSide';

// Production helper computing Unix-seconds expiration timestamps and time-in-force codes.
import { ORDER_TIME_SPECIFIED_DAY, pendingExpiry, pendingTimeTypeCode } from '../../src/domain/pendingOrders';

// Production fill-policy codes for binary TCP pending order placement.
import { ORDER_FILL_POLICY_CODES } from '../../src/features/trade/fillPolicy';
import { canEncodeBinaryOrderComment, canEncodeBinaryOrderTrailing } from '../../src/api/binaryTcpOrderClient';

// Production validator that checks positive safe integers for URL path segments and numeric IDs.
import { normalizePositiveSafeIntegerPathSegment } from '../../src/api/positions/modifyPositionWire';

// Production helpers for building ordered symbol-spelling candidates and session-scoped cache keys.
import { buildMarketOrderSymbolCandidates, getAcceptedSymbolCacheKey } from '../../src/api/orders/placeMarketOrderCandidates';

// Production in-flight request deduplication registry factory.
import { createOrderRequestRegistry } from '../../src/api/orders/marketOrderInFlight';

// Creates an isolated in-memory pending-order Gateway test harness with real production stores and API modules.
export function makePendingGatewayHarness() {
  // Builds an immutable `ActiveBrokerSessionOwnerStamp` snapshot for the given account `login` number.
  const ownerFor = (login: number) => Object.freeze({
    // Simulated broker identifier, stringified account login, and v2 REST API base URL.
    brokerId: 'test-broker', accountLogin: String(login), apiBase: 'https://broker.example.invalid/api/v2',

    // Per-account cache namespace, session epoch, credential generation counter, and lease identity.
    cacheNamespace: `test-account-${login}`, sessionEpoch: login, credentialGeneration: 1, credentialIdentity: 'test-lease',
  });

  // Active session owner stamp for the harness, initialized to default test account `200019`.
  let owner = ownerFor(200019);

  // Session-currency predicate returning `true` only when `candidate` is the exact active `owner` reference.
  const isCurrent = (candidate: unknown) => candidate === owner;

  // Load a fresh sandboxed instance of `pendingOrdersState.ts` wired to Zustand `create` and `isCurrent`.
  const store = loadProductionModule<typeof import('../../src/state/pendingOrdersState')>('src/state/pendingOrdersState.ts', {
    // Inject the Zustand store creator and active session owner-stamp check.
    create, isActiveBrokerSessionOwnerStampCurrent: isCurrent,
  });

  // Load a fresh sandboxed instance of `pendingOrderNotifications.ts` with a no-op `setTimeout` so auto-dismiss timers do not hang tests.
  const notifications = loadProductionModule<typeof import('../../src/state/pendingOrderNotifications')>('src/state/pendingOrderNotifications.ts', {
    // Inject Zustand `create`, the active session check, and a stubbed timer returning `0`.
    create, isActiveBrokerSessionOwnerStampCurrent: isCurrent, setTimeout: () => 0,
  });

  // In-memory Gateway table of active pending orders keyed by numeric broker `ticket`.
  const rows = new Map<number, Record<string, any>>();

  // In-memory Gateway list of historical (e.g. cancelled) order rows.
  const history: Record<string, any>[] = [];

  // Chronological audit log of every HTTP request received by the simulated `apiClient`.
  const calls: { method: string; endpoint: string; body?: Record<string, any>; idempotencyKey?: string }[] = [];

  // Map of seen `client_order_id -> serializedBody` used to detect idempotency conflicts and UUID reuse.
  const ids = new Map<string, string>();

  // Set of symbol strings that the simulated Gateway will reject with `400 SYMBOL_NOT_FOUND`.
  const symbolMisses = new Set<string>();

  // Map of `callerSymbol -> catalogSymbol` returned by the simulated broker instrument catalog resolver.
  const catalogSymbols = new Map<string, string>();

  // Monotonic counter used to allocate unique broker ticket numbers starting at `1001`.
  let sequence = 1000;

  // One-shot fault-injection flags to simulate transport failures on the next write or GET read.
  const failures = { nextWrite: false, nextRead: false };

  // Optional barrier used by `holdNextList()` to pause the next `GET /orders/pending/{login}` response in flight.
  let heldRead: { wait: Promise<void>; release: () => void } | null = null;

  // Helper that wraps `data` and `status` into a minimal fetch-like `Response` object.
  const response = (data: unknown, status = 200) => ({ status, ok: status === 200, json: async () => data, headers: new Headers() });

  // Simulated HTTP transport client replacing `src/api/apiClient.ts` for all loaded production modules.
  const apiClient = async (endpoint: string, options: any = {}) => {
    // Default the HTTP method to `'GET'` when not specified in `options`.
    const method = options.method ?? 'GET';

    // Parse the JSON request body if present, or leave `undefined` for bodyless requests.
    const body = options.body ? JSON.parse(options.body) : undefined;

    // Record the call's method, endpoint, parsed body, and optional `Idempotency-Key` header for test assertions.
    calls.push({ method, endpoint, body, idempotencyKey: options.headers?.['Idempotency-Key'] });

    // Parse `endpoint` against a dummy origin to inspect `pathname` and `searchParams`.
    const url = new URL(endpoint, 'https://broker.example.invalid');

    // If `failures.nextRead` is armed for a GET request, consume the flag and throw a read transport error.
    if (method === 'GET' && failures.nextRead) { failures.nextRead = false; throw new Error('Read connection lost'); }

    // Handle `GET /orders/pending/{login}`: return all active pending orders for `login`.
    if (method === 'GET' && url.pathname.startsWith('/orders/pending/')) {
      // Extract the numeric account login from the last segment of the URL path.
      const login = Number(url.pathname.split('/').at(-1));

      // The supplied Gateway list contract intentionally omits account_login.
      // Filter active `'PENDING'` rows for `login` and strip `account_login` from each returned row copy.
      const result = [...rows.values()].filter(row => row.account_login === login && row.status === 'PENDING')
        .map(({ account_login: _login, ...row }) => ({ ...row }));

      // Capture and clear any armed `heldRead` barrier so only this single list read is paused.
      const hold = heldRead; heldRead = null;

      // If `holdNextList()` was called before this GET, wait until the test invokes `release()`.
      if (hold) await hold.wait;

      // Return the snapshot of pending orders with HTTP 200.
      return response(result);
    }

    // Handle `GET /orders/history/{login}`: return historical order rows belonging to `login`.
    if (method === 'GET' && url.pathname.startsWith('/orders/history/')) {
      // Extract the numeric account login from the last segment of the URL path.
      const login = Number(url.pathname.split('/').at(-1));

      // Return only history entries matching `login` with HTTP 200.
      return response(history.filter(row => row.account_login === login));
    }

    // If `failures.nextWrite` is armed for a mutation (`POST`, `PUT`, or `DELETE`), consume the flag and throw a write transport error.
    if (failures.nextWrite) { failures.nextWrite = false; throw new Error('Network connection lost after send'); }

    // Enforce that every write request carries a valid RFC 4122 UUID v4 in `body.client_order_id`.
    assert.match(body?.client_order_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

    // Serialize the request body to compare against any prior request that used the same `client_order_id`.
    const serializedBody = JSON.stringify(body);

    // Look up whether this `client_order_id` was already seen by the Gateway.
    const previousBody = ids.get(body.client_order_id);

    // If the same `client_order_id` was already used with a different payload, return HTTP 409 `IDEMPOTENCY_CONFLICT`.
    if (previousBody && previousBody !== serializedBody) {
      return response({ error: 'IDEMPOTENCY_CONFLICT', message: 'Request ID already used for a different body.' }, 409);
    }

    // Assert that each new write mutation in these tests uses a fresh, previously unseen UUID.
    assert.equal(previousBody, undefined, 'every new mutation gets a fresh UUID');

    // Record the `client_order_id` and its serialized body in `ids`.
    ids.set(body.client_order_id, serializedBody);

    // Assert that the mutation payload's `account_login` matches the currently active `owner.accountLogin`.
    assert.equal(body.account_login, Number(owner.accountLogin));

    // Handle `POST /orders/pending`: create a new pending order.
    if (method === 'POST') {
      // Verify the exact placement route path.
      assert.equal(url.pathname, '/orders/pending');

      // Verify the normalized wire `side` is uppercase `'BUY'` or `'SELL'`.
      assert.ok(['BUY', 'SELL'].includes(body.side));

      // If the requested symbol is in `symbolMisses`, simulate a `400 SYMBOL_NOT_FOUND` rejection.
      if (symbolMisses.has(body.symbol)) {
        return response({ error: 'SYMBOL_NOT_FOUND', message: 'Symbol not found.' }, 400);
      }

      // Allocate the next sequential broker ticket number.
      const ticket = ++sequence;

      // Construct the stored Gateway row with defaults (`0` for unset `price_limit`/`sl`/`tp`, `'PENDING'` status, and ISO timestamp).
      const row = { ...body, id: String(ticket), ticket, price_limit: body.price_limit ?? 0, sl: body.sl ?? 0, tp: body.tp ?? 0,
        status: 'PENDING', created_at: new Date().toISOString() };

      // Save the new pending order row in the in-memory `rows` map.
      rows.set(ticket, row);

      // Return a shallow copy of the created row with HTTP 200.
      return response({ ...row });
    }

    // For `PUT` and `DELETE`, extract the target order `ticket` from the last URL path segment.
    const ticket = Number(url.pathname.split('/').at(-1));

    // Look up the existing pending order in `rows`.
    const row = rows.get(ticket);

    // Assert that the target ticket exists in the active pending orders table.
    assert.ok(row, 'mutation targets an existing broker ticket');

    // Handle `PUT /orders/pending/{ticket}`: modify an existing pending order.
    if (method === 'PUT') {
      // Whitelist of body fields permitted by the Gateway modify-pending-order contract.
      const allowed = new Set(['client_order_id', 'account_login', 'price', 'price_limit', 'sl', 'tp', 'time_in_force', 'expiry']);

      // Assert that no forbidden or unknown fields (such as `volume`, `symbol`, or `side`) were sent.
      for (const key of Object.keys(body)) assert.ok(allowed.has(key), `unknown modify key ${key}`);

      // Assert that cleared SL/TP values are sent as `null`, never numeric `0`.
      assert.notEqual(body.sl, 0); assert.notEqual(body.tp, 0);

      // Merge the modified fields into the stored pending order row.
      Object.assign(row, body);

      // Return the partial modify acknowledgement `{ ticket, status: 'modified' }`.
      return response({ ticket, status: 'modified' });
    }

    // Remaining mutation method must be `DELETE /orders/pending/{ticket}`.
    assert.equal(method, 'DELETE');

    // Verify that the `account_login` query parameter matches the active session's `accountLogin`.
    assert.equal(url.searchParams.get('account_login'), owner.accountLogin);

    // Verify that the DELETE body contains strictly `account_login` and `client_order_id`.
    assert.deepEqual(Object.keys(body).sort(), ['account_login', 'client_order_id']);

    // Remove the cancelled pending order from the active `rows` map.
    rows.delete(ticket);

    // Append a `'CANCELLED'` record with `cancelled_at` timestamp to the in-memory `history` array.
    history.push({ ...row, status: 'CANCELLED', cancelled_at: new Date().toISOString() });

    // Return the cancellation acknowledgement `{ ticket, status: 'CANCELLED' }`.
    return response({ ticket, status: 'CANCELLED' });
  };

  // Minimal `StaleBrokerSessionError` class injected into the sandboxed modules for session-change aborts.
  class StaleBrokerSessionError extends Error { constructor() { super('Stale broker session'); } }

  // Shared dependency scope injected into both `pendingOrders.ts` and `placePendingOrder.ts`.
  const common = {
    // Session owner-stamp capture and currency check bound to the harness's mutable `owner` variable.
    captureActiveBrokerSessionOwnerStamp: () => owner, isActiveBrokerSessionOwnerStampCurrent: isCurrent,

    // Stale-session error class, simulated HTTP client, and permissive SL/TP & replay capability guards.
    StaleBrokerSessionError, apiClient, assertActivePendingProtectionAllowed: () => {}, assertLiveOrdersAllowed: () => {},

    // Real idempotency, error, path-segment, type-normalization, expiry, and Zustand store helpers.
    createTradeIdempotencyKey, createUuidV4, createTradingApiError, normalizePositiveSafeIntegerPathSegment,
    normalizePendingOrderReadType, ORDER_TIME_SPECIFIED_DAY, pendingExpiry, pendingTimeTypeCode, ORDER_FILL_POLICY_CODES, ...store,

    // Binary TCP action and flag constants required by `pendingOrders.ts` and `placePendingOrder.ts`.
    BIN_ACTION_PLACE_PENDING: 2, BIN_ACTION_MODIFY_PENDING: 5, BIN_ACTION_CANCEL_PENDING: 6,
    BIN_FLAG_CLEAR_SL: 4, BIN_FLAG_CLEAR_TP: 8,

    // Stub binary sub-type encoder and return `null` from binary TCP transport so all calls fall back to `apiClient`.
    encodePendingOrderSubType: () => 2,
    canEncodeBinaryOrderComment,
    canEncodeBinaryOrderTrailing,

    // Return `null` so `placePendingOrder`, `modifyPendingOrder`, and `cancelPendingOrder` use HTTPS `apiClient`.
    executeBinaryOrderAsHttpResponse: async () => null,
  };

  // Load the real `src/api/orders/pendingOrders.ts` module (list, modify, cancel, normalize) into the harness.
  const mutations = loadProductionModule<typeof import('../../src/api/orders/pendingOrders')>('src/api/orders/pendingOrders.ts', common);

  // Load the real `src/api/orders/placePendingOrder.ts` module into the harness with symbol resolution wired to `catalogSymbols`.
  const placement = loadProductionModule<typeof import('../../src/api/orders/placePendingOrder')>('src/api/orders/placePendingOrder.ts', {
    // Spread shared dependencies, pending-order list/normalize functions, and in-flight request deduplication registry.
    ...common, ...mutations, createOrderRequestRegistry, PENDING_ORDER_PLACEMENT_AVAILABLE: true, PENDING_ORDER_PREVIEW_MESSAGE: '',

    // Inject real payload builders, symbol candidate builders, and an empty initial symbol cache lookup.
    assertTradeSide, PendingOrderPayloadError, buildPendingOrderRequestBody, buildMarketOrderSymbolCandidates,
    getAcceptedSymbolCacheKey, resolveBrokerSymbolFromCache: () => null,

    // Resolve unknown symbols against the test harness's `catalogSymbols` map.
    resolveBrokerSymbol: async (symbol: string) => catalogSymbols.get(symbol) ?? null,

    // Provide clock, no-op latency recorder, and identity diagnostic redactor.
    getApiLatencyNow: () => Date.now(), recordApiLatency: () => {}, redactDiagnosticValue: (value: unknown) => value,
  });

  // Load the real `src/api/orders/orderHistory.ts` module wired to the simulated `apiClient`.
  const historyApi = loadProductionModule<typeof import('../../src/api/orders/orderHistory')>('src/api/orders/orderHistory.ts', {
    // Inject `apiClient`, error factory, session provenance stub, and trade-side normalizer.
    apiClient, createTradingApiError,
    captureActiveBrokerSessionProvenance: () => ({ apiBase: '' }),
    normalizeTradeSide: (value: unknown) => String(value).toLowerCase() === 'sell' ? 'sell' : 'buy',
  });

  // Return all loaded production functions, stores, in-memory Gateway tables, and test control helpers.
  return {
    // Expose pending-order list/modify/cancel, placement, state store, notifications store, history API, and Gateway inspection state.
    ...mutations, ...placement, ...store, ...notifications, historyApi, rows, history, calls, failures, symbolMisses, catalogSymbols,

    // Getter returning the currently active `ActiveBrokerSessionOwnerStamp` (`owner`) and the `isCurrent` check.
    get owner() { return owner; }, isCurrent,

    // Switches the active session owner to `login`, invalidating any in-flight operations captured under the previous owner.
    switchAccount(login: number) { owner = ownerFor(login); return owner; },

    // Arms a one-shot barrier that pauses the next `GET /orders/pending/{login}` call until the returned `release` function is called.
    holdNextList() {
      // Placeholder release callback overwritten when the `wait` Promise is constructed.
      let release = () => {};

      // Promise that stays pending until `release()` is invoked by the test.
      const wait = new Promise<void>(resolve => { release = resolve; });

      // Store the barrier so the next pending-orders GET awaits `wait`.
      heldRead = { wait, release };

      // Return `release` so the caller can resume the paused GET at the exact desired moment.
      return release;
    },
  };
}
