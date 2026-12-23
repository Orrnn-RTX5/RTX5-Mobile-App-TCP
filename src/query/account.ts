// ============================================================================
// FILE: src/query/account.ts
// PURPOSE: TanStack Query hook for fetching the active trading account's
//          summary and financial metrics (balance, equity, margin, free margin,
//          margin level, profit/loss) scoped to the current broker session.
//
// IN THE UI:
// - Powers the Account Summary header and metric readouts on the Trade screen,
//   History tab summary footer, and account overview cards.
// - Automatically polls every 2 seconds while enabled and preserves the last
//   known cached metric values if a partial backend calculation omits a field,
//   flagging those preserved values as stale so the UI can style them safely.
// ============================================================================


// Import TanStack Query hooks for query execution and cache reading.
import { useQuery, useQueryClient } from '@tanstack/react-query';

// Import the API fetcher that retrieves account summary data and merges fallback metrics.
import { getAccountSummaryWithMetrics, AccountSummary } from '../api/account';

// Import active market-order and position-barrier checks so background polling yields during bursts.
import { hasPendingMarketOrders, isMarketOrderBurstActive } from '../api/orders/marketOrderInFlight';
import { hasProtectedPositionsMutation } from '../state/positionsMutationBarrier';

// Import session-scoping helpers so account data never leaks across broker sessions.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Root query key identifier for account summary cache entries.
export const ACCOUNT_SUMMARY_KEY = 'accountSummary';

// Builds a session-scoped query key tuple for a specific account login.
export const getAccountSummaryQueryKey = (
  cacheNamespace: string,
  login?: string,
) => [ACCOUNT_SUMMARY_KEY, cacheNamespace, login] as const;

// Options accepted by the account summary polling hook.
type PollingQueryOptions = {
  // Whether the query is allowed to execute network fetches.
  enabled?: boolean;

  // Custom polling interval in milliseconds, or `false` to disable polling.
  refetchInterval?: number | false;

  // Whether this component observer should subscribe to cache updates (false when hidden).
  subscribed?: boolean;
};

type DevicePerformanceTierModule = {
  shouldConserveDeviceMemory?: () => boolean;
};

let cachedDevicePerformanceTierModule: DevicePerformanceTierModule | null | undefined;
const readShouldConserveDeviceMemory = (): boolean => {
  if (cachedDevicePerformanceTierModule !== undefined) {
    return Boolean(cachedDevicePerformanceTierModule?.shouldConserveDeviceMemory?.());
  }
  try {
    // Lazy require preserves isolated VM sandbox tests that whitelist static imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedDevicePerformanceTierModule = require('../utils/devicePerformanceTier') as DevicePerformanceTierModule;
  } catch {
    cachedDevicePerformanceTierModule = null;
  }
  return Boolean(cachedDevicePerformanceTierModule?.shouldConserveDeviceMemory?.());
};

/**
 * Fetches and polls the active trading account summary and metrics.
 */
export function useAccountSummary(
  login?: string,
  options: PollingQueryOptions = {},
) {
  // Access the shared QueryClient so we can read the previous cached summary for metric fallback.
  const queryClient = useQueryClient();

  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for the current broker/account/epoch.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Only enable the query when a valid session and login exist and the caller has not disabled it.
  const enabled = Boolean(session) && !!login && (options.enabled ?? true);

  // Construct the session-bound query key for this login.
  const queryKey = getAccountSummaryQueryKey(cacheNamespace, login);
  const fallbackRefetchInterval = options.refetchInterval ?? 5_000;
  // On memory-conserving devices the fallback poll doubles (5s -> 10s) to cut
  // GC churn; an explicit caller interval still wins and WS updates are untouched.
  const configuredRefetchInterval = enabled
    ? (options.refetchInterval === undefined && readShouldConserveDeviceMemory()
      ? typeof fallbackRefetchInterval === 'number' ? fallbackRefetchInterval * 2 : fallbackRefetchInterval
      : fallbackRefetchInterval)
    : false;

  // Register and return the TanStack Query observer.
  return useQuery<AccountSummary, Error>({
    // Scope the cache entry to the active session namespace and login ID.
    queryKey,

    // Execute the network request inside the session-bound guard.
    queryFn: async () => {
      // Guard against an unexpected missing login string.
      if (!login) {
        throw new Error('Login ID is required to fetch account summary');
      }

      // Server metrics omitted by a failed calculation keep the last cached
      // values (same session namespace + login) and are marked stale.
      const previous = queryClient.getQueryData<AccountSummary>(queryKey);

      // Defer background account/metrics GETs while market orders or burst cooldowns are
      // active so rapid burst trades never contend for bridge or backend sockets. Post-trade
      // invalidation refreshes summary immediately once the burst drains.
      if (
        previous !== undefined &&
        (isMarketOrderBurstActive() || hasPendingMarketOrders() || hasProtectedPositionsMutation())
      ) {
        return previous;
      }

      // Run the API call and discard the result if the broker session changed in flight.
      return runSessionBoundQuery(
        cacheNamespace,
        () => getAccountSummaryWithMetrics(login, previous),
      );
    },

    // Gate network execution on session + login availability.
    enabled,

    // Forward explicit observer subscription control so hidden tabs can detach cleanly.
    subscribed: options.subscribed,

    // Poll on the configured cadence while enabled (post-trade invalidations and WS
    // events refresh immediately after market-order bursts without a 2 Hz spin timer).
    refetchInterval: configuredRefetchInterval,
    refetchIntervalInBackground: false,

    // Treat summary data as fresh for 2.5 seconds to cut redundant REST polls on 2G/3G.
    staleTime: 2_500,
  });
}
