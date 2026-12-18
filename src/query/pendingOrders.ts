// ============================================================================
// FILE: src/query/pendingOrders.ts
// PURPOSE: TanStack Query hook (`usePendingOrdersQuery`) for polling active
//          pending limit/stop orders (`listPendingOrders`) and projecting the
//          session-scoped pending orders array from `usePendingOrdersState`.
//
// IN THE UI:
// - Powers the Pending Orders section on the Trade screen and the pending
//   order price-level lines displayed on the Chart.
// - Polls every 10 seconds while enabled and returns `EMPTY_PENDING_ORDERS`
//   immediately if the Zustand store's namespace does not match the active
//   broker session.
// ============================================================================

// Import TanStack Query's `useQuery` and `useQueryClient` hooks.
import { useQuery, useQueryClient } from '@tanstack/react-query';

// Import the API fetcher that retrieves active pending orders and syncs `usePendingOrdersState`.
import { listPendingOrders } from '../api/orders/pendingOrders';

// Import active market-order and position-barrier checks so background polling yields during bursts.
import { hasPendingMarketOrders } from '../api/orders/marketOrderInFlight';
import { hasProtectedPositionsMutation } from '../state/positionsMutationBarrier';

// Import the Zustand pending orders store and frozen empty fallback array.
import { EMPTY_PENDING_ORDERS, usePendingOrdersState } from '../state/pendingOrdersState';

// Import session-scoping helpers so pending orders are isolated per broker session.
import { getSessionQueryCacheNamespace, runSessionBoundQuery, useActiveBrokerQuerySession } from './authenticatedQueryScope';

// Root query key identifier for pending orders cache entries.
export const PENDING_ORDERS_QUERY_KEY = 'pendingOrders';

/**
 * Polls active pending orders for the current session and returns the session-matched store slice.
 */
export function usePendingOrdersQuery(enabled = true) {
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const namespace = getSessionQueryCacheNamespace(session);
  const queryKey = [PENDING_ORDERS_QUERY_KEY, namespace] as const;

  // Run the background TanStack Query that fetches pending orders and updates `usePendingOrdersState`.
  const query = useQuery({
    queryKey,
    queryFn: () => {
      const previous = queryClient.getQueryData<Awaited<ReturnType<typeof listPendingOrders>>>(queryKey);

      // Defer background pending-order polls while market orders are actively executing;
      // post-trade invalidation and WS lifecycle events refresh immediately after drain.
      if (previous !== undefined && (hasPendingMarketOrders() || hasProtectedPositionsMutation())) {
        return previous;
      }

      return runSessionBoundQuery(namespace, listPendingOrders);
    },
    enabled: Boolean(session) && enabled,
    staleTime: 9_000,
    refetchInterval: enabled && session
      ? () => (
          hasPendingMarketOrders() || hasProtectedPositionsMutation()
            ? 500
            : 10_000
        )
      : false,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  // Read the authoritative pending orders list from `usePendingOrdersState` only when its `cacheNamespace` matches `namespace`.
  const orders = usePendingOrdersState(state => state.cacheNamespace === namespace ? state.orders : EMPTY_PENDING_ORDERS);

  // Return the query status merged with the session-isolated `orders` array as `data`.
  return { ...query, data: orders };
}
