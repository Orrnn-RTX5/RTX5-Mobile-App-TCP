// ============================================================================
// FILE: src/query/alerts.ts
// PURPOSE: TanStack Query hooks for reading, creating, and deleting server-side
//          price alerts (`/api/v2/alerts`), isolated by the active broker
//          session cache namespace.
//
// IN THE UI:
// - Powers the Price Alerts screen (opened from Chart Settings -> "Price Alerts")
//   and the alert levels displayed on the Chart.
// - `useAlertsQuery` fetches the user's price alerts and polls every 30 seconds
//   while the Price Alerts screen is focused so triggered alerts update live.
// - `useCreateAlertMutation` and `useDeleteAlertMutation` add or remove alerts
//   when the user submits the Create Alert form or swipes/taps Delete on an
//   alert row, then invalidate the session's alerts cache root.
// ============================================================================

/**
 * TanStack Query hooks for the price alerts API.
 *
 * Hooks:
 *  useAlertsQuery         — GET  /api/v2/alerts (polls every 30s)
 *  useCreateAlertMutation — POST /api/v2/alerts
 *  useDeleteAlertMutation — DELETE /api/v2/alerts/{id}
 */

// Import TanStack Query hooks for queries, mutations, and cache invalidation.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

// Import the underlying REST client methods and payload type for price alerts.
import { alertsApi, type CreateAlertPayload } from '../api/alerts';

// Import user preferences store to verify the user is currently logged in.
import { useUserPreferences } from '../state/userPreferences';
import { useAppForeground } from '../hooks/useAppForeground';

// Import session-scoping utilities to isolate alert caches and mutations per broker session.
import {
  getSessionQueryCacheNamespace,
  invalidateSessionQueryRoots,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Root query key identifier for price alerts cache entries.
export const ALERTS_KEY = 'alerts';

// Builds a session-scoped query key tuple for the alerts list.
export const getAlertsQueryKey = (cacheNamespace: string) =>
  [ALERTS_KEY, cacheNamespace] as const;

// Options accepted by the alerts polling query hook.
type PollingQueryOptions = {
  // Whether the query should actively fetch and poll (e.g., only when the screen is focused).
  enabled?: boolean;

  // Optional override for the polling interval in milliseconds, or `false` to disable polling.
  refetchInterval?: number | false;
};

// Computes the effective polling interval: returns `false` when disabled, otherwise the caller override or fallback.
const resolvePollingRefetchInterval = (
  enabled: boolean,
  fallbackMs: number,
  override?: number | false,
) => (enabled ? (override ?? fallbackMs) : false);

// ─────────────────────────────────────────────────────────────────────────────
// GET — list alerts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch all price alerts for the authenticated user.
 * Polls every 30 seconds to pick up newly triggered alerts.
 */
export function useAlertsQuery(options: PollingQueryOptions = {}) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for the active session.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Check the persisted login flag and foreground state so backgrounded apps never poll alerts.
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const appForeground = useAppForeground();

  // Enable the query only when a session is active, foregrounded, the caller allows it, and the user is logged in.
  const enabled = Boolean(session) && (options.enabled ?? true) && isLoggedIn && appForeground;

  // Register and return the TanStack Query observer for the alerts list.
  return useQuery({
    // Store the alerts list under the session-scoped query key.
    queryKey: getAlertsQueryKey(cacheNamespace),

    // Execute the GET request inside the session-bound provenance guard.
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => alertsApi.getAlerts(),
    ),

    // Gate network activity on the computed `enabled` flag.
    enabled,

    // Keep fetched alerts fresh just under the 30s poll cadence to avoid redundant mount refetches.
    staleTime: 25_000,

    // Poll every 30 seconds while enabled (unless overridden by the caller).
    refetchInterval: resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval),
    refetchIntervalInBackground: false,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// POST — create alert
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a new price alert.
 * Invalidates the alerts cache on success so the list refreshes immediately.
 */
export function useCreateAlertMutation() {
  // Access the shared QueryClient to invalidate the session's alerts cache after creation.
  const queryClient = useQueryClient();

  // Capture the active broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session cache namespace at the time the hook renders.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Return the mutation hook for creating a price alert.
  return useMutation({
    // Non-idempotent POST: never retry automatically.
    retry: false,

    // Run the POST request inside the session-bound guard so a mid-flight account switch rejects stale writes.
    mutationFn: (payload: CreateAlertPayload) => runSessionBoundQuery(
      cacheNamespace,
      () => alertsApi.createAlert(payload),
    ),

    // When the alert is created, invalidate only the captured session's alerts cache root.
    onSuccess: () => {
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [ALERTS_KEY]);
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// DELETE — delete alert
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Delete a price alert by ID.
 * Optimistically removes the alert from cache before the server responds,
 * then re-fetches to confirm.
 */
export function useDeleteAlertMutation() {
  // Access the shared QueryClient to invalidate the session's alerts cache after deletion.
  const queryClient = useQueryClient();

  // Capture the active broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session cache namespace at the time the hook renders.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Return the mutation hook for deleting a price alert by numeric ID.
  return useMutation({
    // Non-idempotent DELETE: never retry automatically.
    retry: false,

    // Run the DELETE request inside the session-bound guard.
    mutationFn: (id: number) => runSessionBoundQuery(
      cacheNamespace,
      () => alertsApi.deleteAlert(id),
    ),

    // When the alert is deleted, invalidate only the captured session's alerts cache root.
    onSuccess: () => {
      void invalidateSessionQueryRoots(queryClient, cacheNamespace, [ALERTS_KEY]);
    },
  });
}
