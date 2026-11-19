// ============================================================================
// FILE: src/query/transactions.ts
// PURPOSE: TanStack Query hook (`useTransactions`) for fetching the session
//          account's balance transactions (`GET /accounts/{login}/history`),
//          such as deposits, withdrawals, credit operations, and adjustments,
//          scoped to the active broker session and account login.
//
// IN THE UI:
// - Powers balance/deposit/withdrawal rows and summary totals on the History
//   screen and account ledger views.
// ============================================================================

/**
 * Core module: transactions.ts
 *
 * GET /accounts/{login}/history (contract v3) for the session account.
 */

// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// Import the transactions fetcher, default page limit, and response page type.
import {
  DEFAULT_TRANSACTIONS_LIMIT,
  getTransactions,
  type TransactionsPage,
} from '../api/transactions';

// Import session-scoping helpers so transaction history never bleeds across broker sessions.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Root query key identifier for balance transactions cache entries.
export const TRANSACTIONS_KEY = 'transactions';

// Filter and pagination parameters accepted by `useTransactions`.
export type TransactionsFilter = Readonly<{
  type?: string;
  page?: number;
  limit?: number;

  /** Unix seconds. */
  from?: number;

  /** Unix seconds. */
  to?: number;
}>;

// Builds a session-scoped query key tuple for a given transaction filter and page.
export const getTransactionsQueryKey = (
  cacheNamespace: string,
  type: string | undefined,
  limit: number,
  page: number = 1,
  from?: number,
  to?: number,
) => [TRANSACTIONS_KEY, cacheNamespace, type, limit, page, from, to] as const;

/**
 * TanStack Query hook for the session account's balance transactions.
 */
export function useTransactions(filter: TransactionsFilter = {}) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Read the authenticated account login from the session.
  const login = session?.accountLogin;

  // Enable the query only when both an active session and an account login exist.
  const enabled = Boolean(session) && Boolean(login);

  // Extract filter and pagination fields with defaults.
  const type = filter.type;
  const limit = filter.limit ?? DEFAULT_TRANSACTIONS_LIMIT;
  const page = filter.page ?? 1;

  // Register and return the TanStack Query observer.
  return useQuery<TransactionsPage, Error>({
    queryKey: getTransactionsQueryKey(cacheNamespace, type, limit, page, filter.from, filter.to),
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => getTransactions({ login: login!, type, limit, page, from: filter.from, to: filter.to }),
    ),
    enabled,
    staleTime: 10000,     // 10 seconds before stale
    refetchInterval: enabled ? 30000 : false, // Re-poll every 30s for live updates
  });
}
