// ============================================================================
// FILE: src/query/accounts.ts
// PURPOSE: TanStack Query hook (`useAccountDetails`) for fetching detailed
//          information about a single trading account (`GET /account/{login}`)
//          scoped to the active broker session.
//
// IN THE UI:
// - Powers the account profile card on the Accounts screen, Settings screen,
//   and Sidebar drawer header (showing account holder name, leverage, server,
//   currency, balance, and account type badge).
// - Polls every 30 seconds while the consuming screen is focused and active,
//   and preserves previously cached server metrics if a response omits them.
// ============================================================================


// Import TanStack Query hooks for fetching and reading cached account state.
import { useQuery, useQueryClient } from '@tanstack/react-query';

// Import the single-account fetcher, domain model, and typed API error class.
import { getAccountById, TradingAccount, AccountsApiError } from '../api/accounts';

// Import market-order burst & protected position mutation guards so background account polls yield during trade bursts.
import { hasPendingMarketOrders, isMarketOrderBurstActive } from '../api/orders/marketOrderInFlight';
import { hasProtectedPositionsMutation } from '../state/positionsMutationBarrier';

// Import shared query retry guard so aborted, backgrounded, or stale-session queries never retry.
import { shouldRetryQuery } from './retryPolicy';

// Import session-scoping helpers so account details are isolated per broker session.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// ═══════════════════════════════════════════════════════════════════════════════
// TanStack Query hooks for Accounts API
//
//   useAccountDetails(login)   — GET /account/{login} (the session account)
//
// There is no list hook: `GET /accounts` returns 403 for traders (contract v3)
// and the user's account is the session `account_login`.
//
// Caching strategy:
//   Detail: staleTime 15s, polls every 30s — used for the active view
//   retry:  smart — retries transient errors (500/503/network), skips client
//           errors (401/403/404/422) since those won't resolve on retry
//   Server metrics missing from a response keep the last cached value and are
//   listed in `staleMetrics`.
// ═══════════════════════════════════════════════════════════════════════════════

// Root query key identifier for single-account detail cache entries.
export const ACCOUNT_DETAIL_KEY = 'accountDetail';

// Builds a session-scoped query key tuple for a specific numeric account login.
export const getAccountDetailQueryKey = (
  cacheNamespace: string,
  login?: number,
) => [ACCOUNT_DETAIL_KEY, cacheNamespace, login] as const;

/**
 * Determines whether a failed accounts request should be retried.
 *
 * Retries on:
 *   - Network errors (statusCode === 0)
 *   - Server errors (500, 502, 503, 504)
 *   - Rate limiting (429) — may succeed after backoff
 *
 * Does NOT retry on:
 *   - Client errors (401, 403, 404, 422) — won't resolve without user action
 */
export function shouldRetryAccounts(failureCount: number, error: Error): boolean {
  // Respect global abort, stale-session, background-suspend, OTA-quiesce, 4xx, and max-retry guards.
  if (!shouldRetryQuery(failureCount, error, 2)) {
    return false;
  }

  // Inspect typed HTTP status codes when the failure came from AccountsApiError.
  if (error instanceof AccountsApiError) {
    const { statusCode } = error;

    // Don't retry client errors — they won't resolve on retry
    if (statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 422) {
      return false;
    }

    // Retry 5xx server errors, 429 rate limits, or status 0 network failures.
    return true;
  }

  // Retry generic network/runtime errors up to the 2-attempt cap.
  return true;
}

/**
 * TanStack Query hook for a single account's details.
 *
 * GET /account/{login} — returns detailed account information for a
 * specific login number. Requires Bearer token.
 *
 * @param login   - The account login number (e.g. 200074).
 *                  Query is disabled if login is undefined or 0.
 * @param enabled - Optional override to control when the query fires.
 */
export function useAccountDetails(login?: number, enabled?: boolean) {
  // Access the QueryClient so we can pass previously cached account data for stale-metric fallback.
  const queryClient = useQueryClient();

  // Read the current authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the immutable cache namespace for this broker/account/epoch.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Enable the query only when a session exists, the caller enables it, and login is a non-zero number.
  const isEnabled = Boolean(session) && (enabled ?? true) && !!login;

  // Build the session-scoped query key for this account login.
  const queryKey = getAccountDetailQueryKey(cacheNamespace, login);

  // Register and return the TanStack Query observer.
  return useQuery<TradingAccount, Error>({
    // Key the cache entry by session namespace and login number.
    queryKey,

    // Run the request inside the session-bound guard, passing previous cache data for metric continuity.
    // Defer background refreshes while a market-order burst or protected mutation is active so
    // rapid trades never contend on bridge/backend sockets (cold loads always run immediately).
    queryFn: async () => {
      const previous = queryClient.getQueryData<TradingAccount>(queryKey);
      if (
        previous !== undefined &&
        (isMarketOrderBurstActive() || hasPendingMarketOrders() || hasProtectedPositionsMutation())
      ) {
        return previous;
      }

      return runSessionBoundQuery(
        cacheNamespace,
        () => getAccountById(login!, previous),
      );
    },

    // Gate execution on session, caller flag, and valid login.
    enabled: isEnabled,
    staleTime: 15 * 1000,        // 15 seconds — tighter for active account view
    refetchInterval: isEnabled ? 30 * 1000 : false,  // Poll every 30 seconds for near-real-time data

    // Use smart retry logic that skips permanent 4xx client errors.
    retry: shouldRetryAccounts,

    // Exponential backoff (1s, 2s, 4s...) capped at 10 seconds.
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  });
}
