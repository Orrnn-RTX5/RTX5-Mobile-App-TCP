// ============================================================================
// FILE: src/query/orders.ts
// PURPOSE: TanStack Query hooks for reading historical orders
//          (`useOrdersByLoginQuery`, `useAccountOrdersQuery`), tracking
//          in-flight market order sides (`usePendingMarketOrderSides`), and
//          submitting market orders (`usePlaceOrderMutation` and
//          `usePlaceOrderExecutor`).
//
// IN THE UI:
// - `useOrdersByLoginQuery` powers the "Orders" tab on the History screen and
//   order markers on the Chart.
// - `usePendingMarketOrderSides` drives the per-side busy state on the Chart
//   one-click Buy/Sell buttons so only the pressed side shows a busy indicator.
// - `usePlaceOrderExecutor` and `usePlaceOrderMutation` execute market Buy/Sell
//   orders from the Chart one-click buttons, Order Ticket screen, and Symbol
//   Details screen, then schedule a coalesced background refresh of
//   `accountSummary` and `transactions` while the API layer reconciles open
//   positions in the captured broker session.
// ============================================================================

/**
 * Contains:
 *  - useOrdersByLoginQuery  — order history via paged GET /api/v2/account/orders
 *                             (falls back to GET /api/v2/orders/{login}),
 *                             normalised to the LoginOrder field names
 *  - useAccountOrdersQuery  — fetches order history via GET /api/v2/account/orders
 *                             (JWT-resolved, no login param)
 *  - usePlaceOrderMutation  — submits new market orders via POST /api/v2/orders
 */

// Import React hooks for stable callbacks and subscribing to external in-flight order stores.
import { useCallback, useSyncExternalStore } from 'react';

// Import in-flight market order tracker to read which sides (`buy`/`sell`) are currently pending for a symbol.
import {
  hasPendingMarketOrders,
  isMarketOrderBurstActive,
  isMarketOrderPending,
  marketOrderRequests,
} from '../api/orders/marketOrderInFlight';
import { hasProtectedPositionsMutation } from '../state/positionsMutationBarrier';

// Import TanStack Query hooks and types.
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

// Import order API methods and request/response DTO types.
import {
  ordersApi,
  type AccountOrder,
  type LoginOrder,
  type PlaceOrderPayload,
  type PlaceOrderResponse,
} from '../api/orders';

// Import typed error thrown when a broker session changes while an order is in flight.
import { StaleBrokerSessionError } from '../api/brokerApi';

// Import redaction helper so opt-in diagnostic logs never print sensitive tokens or credentials.
import { redactDiagnosticValue } from '../utils/securityRedaction';

// Import active broker session owner stamp capture and verification utilities.
import {
  captureActiveBrokerSessionOwnerStamp,
  isActiveBrokerSessionOwnerStampCurrent,
  type ActiveBrokerSessionOwnerStamp,
} from '../state/activeBrokerSession';

// Import session-scoping helpers for query keys, fetches, and invalidations.
import {
  getSessionQueryCacheNamespace,
  invalidateSessionQueryRoots,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Import coalesced refresh scheduler so bursts of fills trigger a single summary invalidation pass.
import { createCoalescedSessionRefreshScheduler } from './coalescedSessionRefresh';

// Root query key for login-parameterized order history queries.
export const ORDERS_BY_LOGIN_KEY = 'ordersByLogin';

// Root query key for JWT-resolved account order history queries.
export const ACCOUNT_ORDERS_KEY = 'accountOrders';

// Returns a bitmask (`1` for buy, `2` for sell, `3` for both) of in-flight market orders for `symbol` in the active session.
export function usePendingMarketOrderSides(symbol: string): number {
  const session = useActiveBrokerQuerySession();
  const scope = getSessionQueryCacheNamespace(session);

  return useSyncExternalStore(marketOrderRequests.subscribe,
    () => (isMarketOrderPending(symbol, 'buy', scope) ? 1 : 0) | (isMarketOrderPending(symbol, 'sell', scope) ? 2 : 0),
    () => 0);
}

// Module-level coalesced scheduler for post-order summary and transaction cache invalidations.
// Defer while a multi-order burst is still active so background GETs do not starve pending orders.
const placeOrderCacheRefreshScheduler = createCoalescedSessionRefreshScheduler(75, {
  shouldDefer: () => isMarketOrderBurstActive() || hasPendingMarketOrders() || hasProtectedPositionsMutation(),
  subscribeWakeup: marketOrderRequests.subscribe,
});

/** Shared post-execution refresh; never holds up the order request or receipt. */
export function scheduleMarketOrderSummaryRefresh(queryClient: QueryClient, cacheNamespace: string): void {
  // Coalesce `accountSummary` and `transactions` invalidations for `cacheNamespace`.
  placeOrderCacheRefreshScheduler.schedule(
    queryClient,
    cacheNamespace,
    () => invalidateSessionQueryRoots(queryClient, cacheNamespace, [
      'accountSummary',
      'transactions',
    ]),
  );
}

// Builds the base session-scoped query key tuple for `useOrdersByLoginQuery`.
export const getOrdersByLoginQueryKey = (
  cacheNamespace: string,
  login?: number,
) => [ORDERS_BY_LOGIN_KEY, cacheNamespace, login] as const;

// Builds the session-scoped query key tuple for `useAccountOrdersQuery`.
export const getAccountOrdersQueryKey = (cacheNamespace: string) =>
  [ACCOUNT_ORDERS_KEY, cacheNamespace] as const;

// Options accepted by the order history query hooks.
type PollingQueryOptions = {
  from?: number;
  to?: number;
  enabled?: boolean;
  refetchInterval?: number | false;
  refetchOnMount?: boolean | 'always';
  staleTime?: number;
  subscribed?: boolean;
};

const LOW_BANDWIDTH_ORDERS_POLL_MS = 60_000;

type OrdersNetworkQualityModule = {
  isLinkDownNetwork?: () => boolean;
  isOfflineNetwork?: () => boolean;
  isLowBandwidthNetwork?: () => boolean;
};

let cachedOrdersNetworkQuality: OrdersNetworkQualityModule | null = null;
const readOrdersNetworkQuality = (): OrdersNetworkQualityModule | null => {
  if (cachedOrdersNetworkQuality) return cachedOrdersNetworkQuality;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedOrdersNetworkQuality = require('../utils/networkQuality') as OrdersNetworkQualityModule;
    return cachedOrdersNetworkQuality;
  } catch {
    return null;
  }
};

// Computes the effective polling interval when `enabled` is true, or `false` when disabled.
// Dynamically backs off to 60s on low-bandwidth links (and pauses while link-down) when no explicit override is set.
const resolvePollingRefetchInterval = (
  enabled: boolean,
  fallbackMs: number,
  override?: number | false,
): number | false | (() => number | false) => {
  if (!enabled) return false;
  if (override !== undefined) return override;
  return () => {
    const nq = readOrdersNetworkQuality();
    const isHardOffline =
      typeof nq?.isLinkDownNetwork === 'function'
        ? nq.isLinkDownNetwork()
        : Boolean(nq?.isOfflineNetwork?.());
    if (isHardOffline) return false;
    if (nq?.isLowBandwidthNetwork?.()) return Math.max(fallbackMs, LOW_BANDWIDTH_ORDERS_POLL_MS);
    return fallbackMs;
  };
};

// Reuses the previous order-history array reference when a focus or 30s refresh returns
// identical rows, preventing `structuralSharing: false` from remapping and blinking the
// History Orders list when nothing changed on the server.
export function reuseUnchangedLoginOrders(
  previous: LoginOrder[] | undefined,
  next: LoginOrder[],
): LoginOrder[] {
  if (!previous || previous.length !== next.length) return next;
  for (let i = 0; i < next.length; i += 1) {
    const a = previous[i];
    const b = next[i];
    if (a === b) continue;
    if (
      a.ticket !== b.ticket ||
      a.account_login !== b.account_login ||
      a.symbol !== b.symbol ||
      a.type !== b.type ||
      a.side !== b.side ||
      a.volume !== b.volume ||
      a.price_open !== b.price_open ||
      a.price_sl !== b.price_sl ||
      a.price_tp !== b.price_tp ||
      a.status !== b.status ||
      a.time_setup !== b.time_setup ||
      a.time_done !== b.time_done ||
      a.comment !== b.comment
    ) {
      return next;
    }
  }
  return previous;
}

// Reuses the previous AccountOrder array reference when a poll returns identical rows,
// compensating for `structuralSharing: false` on `useAccountOrdersQuery`.
export function reuseUnchangedAccountOrders(
  previous: AccountOrder[] | undefined,
  next: AccountOrder[],
): AccountOrder[] {
  if (!previous || previous.length !== next.length) return next;
  for (let i = 0; i < next.length; i += 1) {
    const a = previous[i];
    const b = next[i];
    if (a === b) continue;
    if (
      a.ticket !== b.ticket ||
      a.account_login !== b.account_login ||
      a.symbol !== b.symbol ||
      a.type !== b.type ||
      a.side !== b.side ||
      a.volume !== b.volume ||
      a.price !== b.price ||
      a.status !== b.status ||
      a.comment !== b.comment ||
      a.time_create !== b.time_create ||
      a.magic !== b.magic
    ) {
      return next;
    }
  }
  return previous;
}

// ─────────────────────────────────────────────────────────────────────────────
// TanStack Query hook for login-based order history.
// Uses GET /api/v2/orders/{login} — returns orders for a specific MT5 account.
// Real response uses price_open / time_setup / time_done (not the swagger names).
// Primary hook used by the History screen's "Orders" tab.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch order history for a specific MT5 account login.
 * Returns 404 from the server if the account is not owned by the session user.
 *
 * @param login - MT5 account login number (pass undefined to disable the query)
 */
export function useOrdersByLoginQuery(
  login: number | undefined,
  options: PollingQueryOptions = {},
) {
  // Access the shared QueryClient so ranged queries can fall back to the unfiltered orders cache as placeholderData.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable only when a session and login exist and the caller has not disabled the hook.
  const enabled = Boolean(session) && !!login && (options.enabled ?? true);

  // Keep `placeholderData` callback identity stable across renders so `structuralSharing: false`
  // + `subscribed` background flips never trigger React 19 `updateStoreInstance` loops (`RTX5-MOBILE-2`).
  const resolvePlaceholderData = useCallback(
    (
      previousData: Awaited<ReturnType<typeof ordersApi.getOrderHistory>> | undefined,
    ): Awaited<ReturnType<typeof ordersApi.getOrderHistory>> | undefined => {
      if (previousData) return previousData;

      return (
        queryClient.getQueryData?.<Awaited<ReturnType<typeof ordersApi.getOrderHistory>>>([
          ...getOrdersByLoginQueryKey(cacheNamespace, login),
          undefined,
          undefined,
        ]) ??
        queryClient.getQueryData?.<Awaited<ReturnType<typeof ordersApi.getOrderHistory>>>(
          getOrdersByLoginQueryKey(cacheNamespace, login),
        )
      );
    },
    [cacheNamespace, login, queryClient],
  );

  // Key the cache entry by session namespace, login, and optional `from`/`to` bounds.
  const queryKey = [...getOrdersByLoginQueryKey(cacheNamespace, login), options.from, options.to] as const;

  // Register and return the TanStack Query observer for order history.
  return useQuery({
    queryKey,
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      async () => {
        const existing = queryClient.getQueryData?.<LoginOrder[]>(queryKey);
        // Contract 6.4: paged /account/orders first, /orders/{login} fallback.
        const fetched = await ordersApi.getOrderHistory(login!, { from: options.from, to: options.to });
        return reuseUnchangedLoginOrders(existing, fetched);
      },
    ),

    // Seed initial render from `previousData` or from the pre-warmed unfiltered orders cache for the same session + login.
    placeholderData: resolvePlaceholderData,
    enabled,
    structuralSharing: false,
    subscribed: options.subscribed,
    refetchInterval: resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval),
    refetchIntervalInBackground: false,
    refetchOnMount: options.refetchOnMount,
    staleTime: options.staleTime ?? 30_000,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// TanStack Query hook for JWT-resolved order history (fallback / alternative).
// Uses GET /api/v2/account/orders — no login param needed.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch order history for the authenticated user's trading account.
 * Account is resolved server-side from the Bearer token — no login param needed.
 *
 * Polls every 10 seconds (orders change less frequently than positions/deals).
 */
export function useAccountOrdersQuery(options: PollingQueryOptions = {}) {
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable only when a session is active and the caller allows execution.
  const enabled = Boolean(session) && (options.enabled ?? true);
  const queryKey = getAccountOrdersQueryKey(cacheNamespace);

  // Register and return the TanStack Query observer.
  return useQuery({
    queryKey,
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      async () => {
        const existing = queryClient.getQueryData?.<AccountOrder[]>(queryKey);
        const fetched = await ordersApi.getAccountOrders();
        return reuseUnchangedAccountOrders(existing, fetched);
      },
    ),
    enabled,
    structuralSharing: false,
    subscribed: options.subscribed,
    staleTime: options.staleTime ?? 25_000,
    refetchInterval: resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval),
    refetchIntervalInBackground: false,
  });
}

// Opt-in flag enabling redacted trade payload/response diagnostics in development.
const ORDER_DIAGNOSTICS_ENABLED =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_CHART_TRADE === 'true';

// Logs diagnostic arguments after redacting any sensitive strings/tokens when `ORDER_DIAGNOSTICS_ENABLED` is true.
const logOrderDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (ORDER_DIAGNOSTICS_ENABLED) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

// Logs the outgoing market order payload (side, symbol, volume, priceSource) when trade diagnostics are enabled.
const logPlaceOrderPayload = (payload: PlaceOrderPayload) => {
  logOrderDiagnostic('[TRADE-PAYLOAD]', {
    symbol: payload.symbol,
    side: payload.side,
    action: payload.side,
    orderType: 'market',
    command: payload.side,
    tradeType: 'market',
    volume: payload.volume,
    priceSource: payload.side === 'buy' ? 'ask' : 'bid',
    rawPayload: payload,
  });
};

// Validates that the originating session owner is still current, logs the response, and schedules summary invalidation.
const handlePlaceOrderSuccess = (
  queryClient: QueryClient,
  data: PlaceOrderResponse,
  variables: PlaceOrderPayload,
  owner: ActiveBrokerSessionOwnerStamp,
) => {
  if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
    throw new StaleBrokerSessionError();
  }

  const cacheNamespace = owner.cacheNamespace;
  logOrderDiagnostic('[TRADE-RESPONSE]', {
    requestSide: variables.side,
    result: data?.status ?? 'success',
    backendSide: data?.side ?? null,
    rawResponse: data,
  });

  // The API layer owns captured-owner coalesced reconciliation from before
  // POST until broker convergence. This success path only refreshes
  // query-backed summaries; it must not start a competing positions read.
  scheduleMarketOrderSummaryRefresh(queryClient, cacheNamespace);
};

// Lifecycle callbacks accepted by `usePlaceOrderExecutor`.
type PlaceOrderExecutorOptions = {
  onSuccess?: (data: PlaceOrderResponse) => void;
  onError?: (error: unknown) => void;

  /** Always fires after transport settles, even when a broker epoch changed. */
  onSettled?: () => void;
};

// Submits a market order in the captured session and runs `handlePlaceOrderSuccess` if the session remains current.
const submitPlaceOrderWithCacheUpdate = async (
  queryClient: QueryClient,
  payload: PlaceOrderPayload,
  cacheNamespace: string,
  owner: ActiveBrokerSessionOwnerStamp,
) => {
  // Reject before sending if the captured owner stamp no longer matches the hook's `cacheNamespace`.
  if (
    owner.cacheNamespace !== cacheNamespace ||
    !isActiveBrokerSessionOwnerStampCurrent(owner)
  ) {
    throw new StaleBrokerSessionError();
  }

  logPlaceOrderPayload(payload);

  // Market transport can causally refresh credentials before sending. The API
  // owns that strong response fence; adopt only the still-current owner for
  // the same immutable account/session after it returns.
  const data = await ordersApi.placeMarketOrder(payload);
  const settledOwner = captureActiveBrokerSessionOwnerStamp();
  if (
    !settledOwner ||
    settledOwner.cacheNamespace !== cacheNamespace ||
    !isActiveBrokerSessionOwnerStampCurrent(settledOwner)
  ) {
    throw new StaleBrokerSessionError();
  }

  handlePlaceOrderSuccess(
    queryClient,
    data,
    payload,
    settledOwner,
  );

  return Object.freeze({ data, owner: settledOwner });
};

// ─────────────────────────────────────────────────────────────────────────────
// TanStack Query mutation hook for placing market orders.
// On success, refreshes summary caches while the API-owned reconciliation
// publishes the authoritative positions ledger.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mutation to place a market order via POST /api/v2/orders.
 * Refreshes account summary caches on success. Positions are committed by the
 * API-owned, captured-session reconciliation worker.
 */
export const usePlaceOrderMutation = () => {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  return useMutation({
    // Non-idempotent market order placement: never retry automatically.
    retry: false,
    mutationFn: (payload: PlaceOrderPayload) => {
      logPlaceOrderPayload(payload);

      // placeMarketOrder owns the mutation-specific strong response fence and
      // can adopt a causal preflight credential refresh for this same session.
      return ordersApi.placeMarketOrder(payload);
    },
    onMutate: () => {
      // Capture and verify the active broker session owner stamp before dispatching the order.
      const owner = captureActiveBrokerSessionOwnerStamp();
      if (!owner || owner.cacheNamespace !== cacheNamespace) {
        throw new StaleBrokerSessionError();
      }

      return owner;
    },
    onSuccess: (data, variables, owner) => {
      // Shared success handling invalidates query-backed summaries. The API
      // call itself already owns captured-session position reconciliation.
      const settledOwner = captureActiveBrokerSessionOwnerStamp();
      if (!settledOwner || settledOwner.cacheNamespace !== owner.cacheNamespace) {
        return;
      }

      try {
        handlePlaceOrderSuccess(
          queryClient,
          data,
          variables,
          settledOwner,
        );
      } catch {
        // Stale session is ignored here; the mutation already completed on the broker.
      }
    },
  });
};

/**
 * Direct, synchronous-dispatch market order executor used by one-click Chart
 * trade buttons and the Order Ticket screen so tapping Buy/Sell starts the HTTP
 * request in the same tick without waiting for a mutation observer render turn.
 */
export const usePlaceOrderExecutor = () => {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  return useCallback((payload: PlaceOrderPayload, options: PlaceOrderExecutorOptions = {}) => {
    const callOnError = (error: unknown) => {
      try {
        options.onError?.(error);
      } catch {
        // Presentation callbacks must never alter mutation settlement.
      }
    };

    const callOnSettled = () => {
      try {
        options.onSettled?.();
      } catch {
        // Presentation callbacks must never create an unhandled rejection.
      }
    };

    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!owner || owner.cacheNamespace !== cacheNamespace) {
      callOnError(new StaleBrokerSessionError());
      callOnSettled();
      return;
    }

    void submitPlaceOrderWithCacheUpdate(
      queryClient,
      payload,
      cacheNamespace,
      owner,
    )
      .then(({ data, owner: settledOwner }) => {
        const currentOwner = captureActiveBrokerSessionOwnerStamp();
        if (
          !currentOwner ||
          currentOwner.cacheNamespace !== settledOwner.cacheNamespace
        ) return;

        try {
          options.onSuccess?.(data);
        } catch {
          // A UI callback failure must not be reclassified as a broker error.
        }
      }, (error) => {
        const currentOwner = captureActiveBrokerSessionOwnerStamp();
        if (!currentOwner || currentOwner.cacheNamespace !== cacheNamespace) return;
        callOnError(error);
      })
      .finally(() => {
        callOnSettled();
      });
  }, [cacheNamespace, queryClient]);
};
