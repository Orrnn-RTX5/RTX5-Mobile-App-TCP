// ============================================================================
// FILE: src/query/broker.ts
// PURPOSE: TanStack Query hooks for fetching broker-specific configuration
//          (`GET /broker/config`) and the public broker server directory
//          (used during login, registration, and broker search).
//
// IN THE UI:
// - `useBrokerConfig` powers broker branding, logos, leverage options, and
//   feature flags on the Accounts screen, Settings screen, and Sidebar drawer.
// - `useBrokerDirectory` and `useBrokerServers` power the Brokers search screen
//   ("Select Broker" list when adding an account or signing in) and server
//   dropdowns on the Login and Register screens.
// - `prefetchBrokerServers` warms the broker directory in the background so
//   tapping "+" on the Accounts screen reveals the broker list immediately.
// ============================================================================


// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import foreground lifecycle hook so directory/server polling pauses in background.
import { useAppForeground } from '../hooks/useAppForeground';

// Import broker API fetchers, response types, and typed error classes.
import {
  getBrokerConfig,
  getBrokerDirectory,
  BrokerConfigResponse,
  BrokerConfigError,
  BrokerDirectoryContractError,
  type BrokerDirectoryResult,
  type ValidatedBrokerServer,
} from '../api/broker';

// Import the singleton QueryClient used for background prefetching before route navigation.
import { appQueryClient } from '../state/providers/AppProviders';

// Import session-scoping helpers for authenticated broker config queries.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { shouldRetryQuery } from './retryPolicy';
import { syncBrokerTimezoneFromConfig } from '../utils/brokerTime';

// ═══════════════════════════════════════════════════════════════════════════════
// TanStack Query hook for GET /broker/config
//
// Fetches and caches broker configuration (branding, feature flags, leverage
// limits, supported currencies, etc.). The hook is enabled when a brokerId
// is provided OR the user is authenticated (Bearer token present).
//
// Caching strategy:
//   staleTime: 5 minutes — broker config rarely changes during a session
//   retry: smart — retries transient errors (500/503/network), skips client
//          errors (422/404) since those won't resolve on retry
// ═══════════════════════════════════════════════════════════════════════════════

// Root query key for authenticated per-session broker configuration.
export const BROKER_CONFIG_KEY = 'brokerConfig';

// Root query key for the public broker server directory.
export const BROKER_SERVERS_KEY = 'brokerServers';

// Schema/contract version for the broker directory cache key.
export const BROKER_DIRECTORY_QUERY_VERSION = 5;

// Builds the versioned query key tuple shared by `useBrokerDirectory`, `useBrokerServers`, and `prefetchBrokerServers`.
const getBrokerDirectoryQueryKey = () => [
  BROKER_SERVERS_KEY,
  BROKER_DIRECTORY_QUERY_VERSION,
] as const;

// Builds a session-scoped query key tuple for a broker's configuration.
export const getBrokerConfigQueryKey = (
  cacheNamespace: string,
  brokerId?: string,
) => [BROKER_CONFIG_KEY, cacheNamespace, brokerId] as const;

/**
 * Determines whether a failed broker config request should be retried.
 *
 * Retries on:
 *   - Network errors (statusCode === 0)
 *   - Server errors (500, 502, 503, 504)
 *   - Rate limiting (429) — may succeed after backoff
 *
 * Does NOT retry on:
 *   - Client errors (401, 403, 404, 422) — won't resolve without user action
 */
export function shouldRetryBrokerConfig(failureCount: number, error: Error): boolean {
  // Respect global abort, stale-session, background-suspend, OTA-quiesce, 4xx, and max-retry guards.
  if (!shouldRetryQuery(failureCount, error, 2)) {
    return false;
  }

  // Never retry a directory payload that violated the expected schema contract.
  if (error instanceof BrokerDirectoryContractError) {
    return false;
  }

  // Inspect HTTP status code on typed BrokerConfigError instances.
  if (error instanceof BrokerConfigError) {
    const { statusCode } = error;

    // Don't retry client errors — they won't resolve on retry
    if (statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 422) {
      return false;
    }

    // Retry transient server/network errors
    return true;
  }

  // Retry unknown errors (could be transient)
  return true;
}

/**
 * TanStack Query hook for broker configuration.
 *
 * @param brokerId - Optional broker ID. If provided, fetches config for that
 *                   specific broker. If omitted, relies on Bearer token to
 *                   resolve the broker automatically.
 * @param enabled  - Optional override to control when the query fires.
 *                   Defaults to true when brokerId is truthy.
 */
export function useBrokerConfig(brokerId?: string, enabled?: boolean) {
  // Read the active broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Register and return the TanStack Query observer for broker configuration.
  return useQuery<BrokerConfigResponse, Error>({
    // Scope the cache entry to the active session and requested brokerId.
    queryKey: getBrokerConfigQueryKey(cacheNamespace, brokerId),

    // Run the request inside `runSessionBoundQuery` so session switches discard stale responses.
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      async () => {
        const config = await getBrokerConfig(brokerId);
        syncBrokerTimezoneFromConfig(config, brokerId ?? config?.broker_id);
        return config;
      },
    ),

    // Enable only when an active session exists and `enabled` (or `Boolean(brokerId)`) is true.
    enabled: Boolean(session) && (enabled ?? !!brokerId),
    staleTime: 5 * 60 * 1000,  // 5 minutes — broker config changes rarely
    refetchIntervalInBackground: false,

    // Retry transient network or 5xx errors up to 2 times.
    retry: shouldRetryBrokerConfig,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000), // Exponential backoff: 1s, 2s, 4s... capped at 10s
  });
}

/**
 * TanStack Query hook for the broker server directory.
 *
 * Powers the Brokers screen search field: the user types a broker name and
 * we filter this list client-side. The directory rarely changes, so we cache
 * it for 5 minutes and re-use the same response across mounts.
 */
export function useBrokerDirectory(enabled: boolean = true) {
  const appForeground = useAppForeground();
  const isEnabled = enabled && appForeground;

  // Fetch and cache the full broker directory under the shared versioned key.
  // Broker lists rarely change; a 5-minute staleTime with no aggressive 5s
  // polling eliminates 216-864 MB/hr of mobile data & logo churn on 2G/3G.
  return useQuery<BrokerDirectoryResult, Error>({
    queryKey: getBrokerDirectoryQueryKey(),
    queryFn: () => getBrokerDirectory(),
    enabled: isEnabled,
    staleTime: 5 * 60 * 1000,
    refetchOnMount: true,
    refetchInterval: false,
    refetchIntervalInBackground: false,

    // Retry transient network blips so a single bad packet doesn't strand the
    // user on the "Failed to load brokers" screen.
    retry: shouldRetryBrokerConfig,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  });
}

// QueryObserver reuses the selected array while both data and selector stay
// unchanged. An inline selector rebuilt it on every credential/search render.
const selectBrokerServers = (directory: BrokerDirectoryResult): ValidatedBrokerServer[] =>
  [...directory.selectableServers];

/** Backwards-compatible view containing every validated selectable server. */
export function useBrokerServers(enabled: boolean = true) {
  const appForeground = useAppForeground();
  const isEnabled = enabled && appForeground;

  // Share the exact same cache entry as `useBrokerDirectory`, projecting `selectableServers` via stable selector.
  return useQuery<BrokerDirectoryResult, Error, ValidatedBrokerServer[]>({
    queryKey: getBrokerDirectoryQueryKey(),
    queryFn: () => getBrokerDirectory(),
    select: selectBrokerServers,
    enabled: isEnabled,
    staleTime: 5 * 60 * 1000,
    refetchOnMount: true,
    refetchInterval: false,
    refetchIntervalInBackground: false,
    retry: shouldRetryBrokerConfig,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  });
}

/** Starts the public broker directory request before the user taps Accounts +. */
export function prefetchBrokerServers() {
  // Warm the shared `appQueryClient` cache with the broker directory during idle startup warmup.
  return appQueryClient.prefetchQuery<BrokerDirectoryResult, Error>({
    queryKey: getBrokerDirectoryQueryKey(),
    queryFn: () => getBrokerDirectory(),
    staleTime: 30 * 1000,
    retry: shouldRetryBrokerConfig,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  });
}
