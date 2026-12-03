// ============================================================================
// FILE: src/api/accountSnapshotRequests.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides single-flight request deduplication for `GET /account/{login}`
//   and `GET /account/{login}/metrics` within the same broker session and
//   credential generation.
//   - Overlapping callers (bootstrap, dashboard summary, account detail, and
//     environment check) share one in-flight network request.
//   - Once the request settles, it is removed from the map so the next refresh
//     always hits the server for fresh authoritative metrics.
//   - `fetchAccountWithMetricsSnapshot` runs both endpoints in parallel and
//     merges them using `mergeAccountMetricsSnapshots` (Publication Token Guard).
// ============================================================================

// Import authenticated JSON client and session-ownership commit guard
import { apiJsonClient, commitApiJson } from './apiClient';

// Import route builders for `/account/{login}` and `/account/{login}/metrics`
import { buildAccountDetailPath, buildAccountMetricsPath } from './accountsRoutes';

// Import stale-session error and response wrapper type
import { StaleBrokerSessionError, type BrokerApiJsonResponse } from './brokerApi';

// Import helper to capture current session namespace and credential generation
import { captureActiveBrokerSessionProvenance } from '../state/activeBrokerSession';

// Import publication-token-aware merger for combining account and metrics payloads
import { mergeAccountMetricsSnapshots } from '../utils/accountMetrics';

// Dashboard summary, account details, environment refresh and bootstrap all
// read the same endpoint. Share only overlapping reads, never a settled value:
// the next refresh must still reach the server for authoritative metrics.
const accountSnapshotRequests = new Map<string, Promise<BrokerApiJsonResponse<unknown>>>();

export type AccountSnapshotRequestOptions = Readonly<{
  /**
   * When true, bypass any in-flight deduplicated request for this endpoint so a
   * post-close authoritative sync never joins an older pre-close poll.
   */
  bypassInFlight?: boolean;
}>;

// Fetches `GET /account/{login}`, sharing any in-flight request for the exact same session + credentials + endpoint
export async function fetchAccountSnapshotResponse(
  login: number | string,
  options?: AccountSnapshotRequestOptions,
): Promise<BrokerApiJsonResponse<unknown>> {
  // Capture the active session's provenance (namespace + credential generation + credential identity)
  const provenance = captureActiveBrokerSessionProvenance();

  // Reject immediately if no active broker session exists
  if (!provenance) throw new StaleBrokerSessionError();

  // Build the `/account/{login}` path
  const endpoint = buildAccountDetailPath(login);

  // Build a composite key that isolates requests by session namespace, credential rotation, and login path
  const key = JSON.stringify([
    provenance.cacheNamespace,
    provenance.credentialGeneration,
    provenance.credentialIdentity,
    endpoint,
  ]);

  // Check if an identical request is already in flight (unless caller demands a fresh post-mutation read)
  let request = options?.bypassInFlight ? undefined : accountSnapshotRequests.get(key);
  if (!request) {
    // Start a new authenticated JSON request
    request = apiJsonClient<unknown>(endpoint);

    // Register the in-flight promise so concurrent callers can join it
    accountSnapshotRequests.set(key, request);
    const ownedRequest = request;

    // Remove the in-flight entry as soon as the promise settles (success or failure)
    const release = () => {
      if (accountSnapshotRequests.get(key) === ownedRequest) accountSnapshotRequests.delete(key);
    };

    void request.then(release, release);
  }

  // Wait for the shared or newly created request to finish
  const result = await request;

  // Sharing a promise never permits a result from an old account or credential
  // generation to cross into the current session. Callers also guard commits.
  return commitApiJson(result, provenance.cacheNamespace, () => result);
}

// Fetches `GET /account/{login}/metrics`, sharing any in-flight request for the same session + credentials + endpoint
export async function fetchAccountMetricsSnapshotResponse(
  login: number | string,
  options?: AccountSnapshotRequestOptions,
): Promise<BrokerApiJsonResponse<unknown>> {
  // Capture the active session's provenance
  const provenance = captureActiveBrokerSessionProvenance();

  // Reject immediately if no active broker session exists
  if (!provenance) throw new StaleBrokerSessionError();

  // Build the `/account/{login}/metrics` path
  const endpoint = buildAccountMetricsPath(login);

  // Build a composite deduplication key
  const key = JSON.stringify([
    provenance.cacheNamespace,
    provenance.credentialGeneration,
    provenance.credentialIdentity,
    endpoint,
  ]);

  // Reuse an in-flight request if one is already running (unless caller demands a fresh post-mutation read)
  let request = options?.bypassInFlight ? undefined : accountSnapshotRequests.get(key);
  if (!request) {
    // Issue a new authenticated JSON request
    request = apiJsonClient<unknown>(endpoint);
    accountSnapshotRequests.set(key, request);
    const ownedRequest = request;

    // Release the map entry once settled
    const release = () => {
      if (accountSnapshotRequests.get(key) === ownedRequest) accountSnapshotRequests.delete(key);
    };

    void request.then(release, release);
  }

  // Await the response and verify session ownership before returning
  const result = await request;

  return commitApiJson(result, provenance.cacheNamespace, () => result);
}

// Checks whether `/account/{login}` already returned complete live financial metrics
// (`broker-backend-v2-tcp-new/accounts.go:392` computes the exact same metrics as `/metrics`).
const hasCompleteAccountMetricsPayload = (data: unknown): boolean => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const record = data as Record<string, unknown>;
  const hasBalance = record.balance !== undefined || record.balance_amount !== undefined;
  const hasEquity = record.equity !== undefined || record.equity_amount !== undefined;
  const hasMargin =
    record.used_margin !== undefined ||
    record.margin !== undefined ||
    record.margin_used !== undefined;
  const hasFreeMargin =
    record.free_margin !== undefined ||
    record.margin_free !== undefined ||
    record.free_margin_amount !== undefined;
  return hasBalance && hasEquity && hasMargin && hasFreeMargin;
};

// Fetches `/account/{login}` and only falls back to `/account/{login}/metrics` when needed,
// halving REST polling overhead on gateways whose `/account/{login}` already runs `computeAccountMetrics`.
export async function fetchAccountWithMetricsSnapshot(
  login: number | string,
  options?: AccountSnapshotRequestOptions,
): Promise<BrokerApiJsonResponse<unknown>> {
  let accountResponse: BrokerApiJsonResponse<unknown> | null = null;
  let accountError: unknown = null;

  try {
    accountResponse = await fetchAccountSnapshotResponse(login, options);
  } catch (error) {
    accountError = error;
  }

  // Fast path: `/account/{login}` succeeded and already includes complete live metrics.
  if (accountResponse?.ok && hasCompleteAccountMetricsPayload(accountResponse.data)) {
    return accountResponse;
  }

  // Fallback path: `/account/{login}` failed or omitted calculated metrics (legacy/degraded gateway).
  let metricsResponse: BrokerApiJsonResponse<unknown> | null = null;
  let metricsError: unknown = null;
  try {
    metricsResponse = await fetchAccountMetricsSnapshotResponse(login, options);
  } catch (error) {
    metricsError = error;
  }

  if (accountError && metricsError) {
    throw accountError;
  }

  // When both endpoints succeeded with 2xx, merge their payloads using the Publication Token Guard
  if (accountResponse?.ok && metricsResponse?.ok) {
    const mergedFirst = mergeAccountMetricsSnapshots(
      null,
      accountResponse.data,
      { activeLogin: login },
    );

    const mergedBoth = mergeAccountMetricsSnapshots(
      mergedFirst,
      metricsResponse.data,
      { activeLogin: login },
    );

    return {
      ...accountResponse,
      data: mergedBoth ?? accountResponse.data,
    };
  }

  if (accountResponse?.ok) return accountResponse;
  if (metricsResponse?.ok) return metricsResponse;

  if (accountResponse) return accountResponse;
  if (metricsResponse) return metricsResponse;
  throw accountError ?? metricsError;
}
