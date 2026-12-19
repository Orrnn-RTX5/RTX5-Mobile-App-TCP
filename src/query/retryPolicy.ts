// =============================================================================
// FILE: src/query/retryPolicy.ts
//
// Shared bounded TanStack Query retry policy that respects HTTP 4xx errors,
// AbortError, StaleBrokerSessionError, background suspension, and OTA reload
// quiescence so per-query retry overrides never spin on permanent failures or
// suspended lifecycle transitions.
// =============================================================================

import {
  isAbortOrLifecycleSuspensionError,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../utils/apiLatency';

/** Extracts a numeric HTTP status code from an unknown error object, if present. */
export function getQueryErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const record = error as Record<string, unknown>;

  if (typeof record.status === 'number') {
    return record.status;
  }

  if (typeof record.statusCode === 'number') {
    return record.statusCode;
  }

  const response = record.response;
  if (response && typeof response === 'object') {
    const responseStatus = (response as Record<string, unknown>).status;
    return typeof responseStatus === 'number' ? responseStatus : undefined;
  }

  return undefined;
}

function isStaleBrokerSessionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const record = error as { name?: unknown; code?: unknown };
  return (
    record.name === 'StaleBrokerSessionError' ||
    record.code === 'STALE_BROKER_SESSION'
  );
}

/**
 * Decides whether a failed TanStack Query request should retry up to `maxRetries` times.
 * Never retries intentional aborts, stale broker sessions, background-suspended or
 * OTA-quiesced transitions, or permanent 4xx errors (except 408 and 429).
 */
export function shouldRetryQuery(
  failureCount: number,
  error: unknown,
  maxRetries = 1,
): boolean {
  if (
    isAbortOrLifecycleSuspensionError(error) ||
    isStaleBrokerSessionError(error) ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced()
  ) {
    return false;
  }

  const status = getQueryErrorStatus(error);
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }

  const boundedMax = Number.isFinite(maxRetries) ? Math.max(0, Math.floor(maxRetries)) : 1;
  return failureCount < boundedMax;
}

/**
 * Creates a TanStack Query `retry` predicate bounded to `maxRetries` while
 * enforcing `shouldRetryQuery` lifecycle and 4xx guards.
 */
export function createBoundedQueryRetry(
  maxRetries: number,
): (failureCount: number, error: unknown) => boolean {
  return (failureCount: number, error: unknown) =>
    shouldRetryQuery(failureCount, error, maxRetries);
}
