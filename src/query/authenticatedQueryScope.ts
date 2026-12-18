// ============================================================================
// FILE: src/query/authenticatedQueryScope.ts
// PURPOSE: Session-isolation foundation for all authenticated TanStack Query
//          hooks and live market-data subscriptions. Binds every query key,
//          in-flight network request, and cache invalidation to the immutable
//          active broker session namespace (`brokerId:accountLogin:epoch:nonce`)
//          so data from Account A can never bleed into Account B during an
//          account switch or logout.
// ============================================================================

// Import React's external store subscription hook to reactively track session changes.
import { useSyncExternalStore } from 'react';

// Import TanStack Query's QueryClient type for scoped cache invalidation helpers.
import type { QueryClient } from '@tanstack/react-query';

// Import the typed error thrown when an in-flight request's originating session is no longer current.
import { StaleBrokerSessionError } from '../api/brokerApi';

// Import low-level active broker session readers, provenance guards, and store subscription.
import {
  captureActiveBrokerSessionProvenance,
  getActiveBrokerSession,
  isActiveBrokerSessionProvenanceCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSession,
} from '../state/activeBrokerSession';

/**
 * A stable sentinel keeps disabled authenticated queries out of an empty/global
 * cache bucket. No request is allowed to execute with this namespace.
 */
export const NO_ACTIVE_BROKER_CACHE_NAMESPACE = '__no_active_broker_session__';

// Adapts `subscribeActiveBrokerSession` to the `() => void` listener signature required by `useSyncExternalStore`.
const subscribeSessionSnapshot = (onStoreChange: () => void) =>
  subscribeActiveBrokerSession(() => onStoreChange());

/** Reactively follows the immutable broker/account/epoch session snapshot. */
export function useActiveBrokerQuerySession(): ActiveBrokerSession | null {
  // Subscribe the component to active broker session transitions.
  return useSyncExternalStore(
    subscribeSessionSnapshot,
    getActiveBrokerSession,
    getActiveBrokerSession,
  );
}

// Builds a composite key that includes both the session cacheNamespace and the current token generation/identity.
export const getActiveBrokerCredentialScopeKey = (): string => {
  // Capture the current session provenance snapshot.
  const provenance = captureActiveBrokerSessionProvenance();

  // Fall back to the sentinel namespace when logged out.
  if (!provenance) return NO_ACTIVE_BROKER_CACHE_NAMESPACE;

  // Combine cacheNamespace, credentialGeneration, and credentialIdentity so token refreshes rotate this key.
  return [
    provenance.cacheNamespace,
    provenance.credentialGeneration,
    provenance.credentialIdentity,
  ].join(':');
};

/**
 * Market-data reads must rotate with credentials even when the authenticated
 * account/session cache namespace stays the same across token refresh.
 */
export function useActiveBrokerCredentialScopeKey(): string {
  // Reactively subscribe components to credential-scope changes.
  return useSyncExternalStore(
    subscribeSessionSnapshot,
    getActiveBrokerCredentialScopeKey,
    () => NO_ACTIVE_BROKER_CACHE_NAMESPACE,
  );
}

// Extracts the `cacheNamespace` from a session object, or returns the sentinel when `session` is null.
export const getSessionQueryCacheNamespace = (
  session: ActiveBrokerSession | null,
): string => session?.cacheNamespace ?? NO_ACTIVE_BROKER_CACHE_NAMESPACE;

// Synchronously reads the active session's `cacheNamespace`, or returns `null` when logged out.
export const getCurrentSessionQueryCacheNamespace = (): string | null =>
  captureActiveBrokerSessionProvenance()?.cacheNamespace ?? null;

// Checks whether a given `cacheNamespace` still matches the currently active broker session.
export const isSessionQueryCacheNamespaceCurrent = (
  cacheNamespace: string,
): boolean => {
  // Capture the live session provenance.
  const provenance = captureActiveBrokerSessionProvenance();

  // Verify that a session exists, its namespace matches, and its epoch/provenance has not been superseded.
  return Boolean(
    provenance &&
    provenance.cacheNamespace === cacheNamespace &&
    isActiveBrokerSessionProvenanceCurrent(provenance),
  );
};

/**
 * Runs an authenticated query against one captured broker/account/epoch and
 * rejects the result if the session changes while any response body is parsed.
 */
export async function runSessionBoundQuery<T>(
  expectedCacheNamespace: string,
  request: () => Promise<T>,
): Promise<T> {
  // Capture the session provenance before starting the async network request.
  const provenance = captureActiveBrokerSessionProvenance();

  // Abort immediately with StaleBrokerSessionError if the session already changed or does not match `expectedCacheNamespace`.
  if (
    !provenance ||
    provenance.cacheNamespace !== expectedCacheNamespace ||
    !isActiveBrokerSessionProvenanceCurrent(provenance)
  ) {
    throw new StaleBrokerSessionError();
  }

  // Await the caller's network/API request function.
  const value = await request();

  // Verify after the await that the same broker session provenance is still active before returning data to TanStack Query.
  if (!isActiveBrokerSessionProvenanceCurrent(provenance)) {
    throw new StaleBrokerSessionError();
  }

  // Return the validated response payload.
  return value;
}

/**
 * Invalidates only query prefixes owned by the still-current session. The
 * namespace occupies the second key slot across authenticated query modules.
 */
export async function invalidateSessionQueryRoots(
  queryClient: QueryClient,
  cacheNamespace: string,
  roots: readonly string[],
  options?: Readonly<{ refetchType?: 'active' | 'inactive' | 'all' | 'none' }>,
): Promise<void> {
  // Do nothing if the session that triggered the invalidation is no longer active.
  if (!isSessionQueryCacheNamespaceCurrent(cacheNamespace)) return;

  const refetchType = options?.refetchType ?? 'active';

  // Deduplicate the root names and invalidate `[root, cacheNamespace]` in parallel.
  await Promise.all(
    [...new Set(roots)].map((root) =>
      queryClient.invalidateQueries({
        queryKey: [root, cacheNamespace],
        refetchType,
      }),
    ),
  );
}

/**
 * Removes cached queries belonging to a specific broker session namespace
 * (used on account/broker switch so stale session caches are released immediately
 * without wiping unrelated public/global queries).
 */
export function removeSessionQueries(
  queryClient: QueryClient,
  cacheNamespace: string,
): void {
  if (!cacheNamespace) return;
  queryClient.removeQueries({
    predicate: (query) =>
      Array.isArray(query.queryKey) && query.queryKey[1] === cacheNamespace,
  });
}

/** Invalidates roots for the active session without ever using a global prefix. */
export async function invalidateCurrentSessionQueryRoots(
  queryClient: QueryClient,
  roots: readonly string[],
  options?: Readonly<{ refetchType?: 'active' | 'inactive' | 'all' | 'none' }>,
): Promise<void> {
  // Look up the current session's cache namespace.
  const cacheNamespace = getCurrentSessionQueryCacheNamespace();

  // Skip if no broker session is active.
  if (!cacheNamespace) return;

  // Delegate to `invalidateSessionQueryRoots` with the active namespace.
  await invalidateSessionQueryRoots(queryClient, cacheNamespace, roots, options);
}
