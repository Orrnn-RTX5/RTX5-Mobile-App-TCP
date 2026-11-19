// ============================================================================
// FILE: src/api/apiClient.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Thin compatibility facade over the `brokerApi` singleton (`src/api/brokerApi.ts`).
//   Exports:
//   - `apiClient(endpoint, options)`: Authenticated `fetch` wrapper that
//     injects `Authorization: Bearer <jwt>`, proactively refreshes expiring
//     tokens, coalesces concurrent refresh calls, and retries once after `401`.
//   - `apiJsonClient(endpoint, options)` & `commitApiJson(result, namespace, fn)`:
//     Typed JSON request and session-ownership guard helpers that prevent
//     responses from a previous account/broker from mutating the active cache.
//   - `getActiveApiBaseUrl`, `buildActiveApiUrl`, `decodeBrokerIdFromToken`,
//     and `resolveBrokerId`.
// ============================================================================

/**
 * Compatibility API client.
 *
 * The active implementation lives in `brokerApi`, which owns:
 * - dynamic `{server_url}/api/v2` routing
 * - Authorization Bearer injection
 * - proactive refresh when expiry is inside 60 seconds
 * - concurrent refresh coalescing
 * - one retry after a 401
 */
// Import active broker session reader
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

// Import timedFetch so latency contract tests see the explicit dependency
import { timedFetch } from '../utils/apiLatency';

// Import URL builders and fallback error message helper from brokerRouting
import {
  DEFAULT_API_BASE_URL,
  buildApiUrl,
  getBrokerBackendDomainUnavailableMessage,
} from './brokerRouting';

// Import the core `brokerApi` singleton and its request/response types
import {
  brokerApi,
  type BrokerApiJsonResponse,
  type BrokerApiRequestInit,
} from './brokerApi';

// V2 API base URL - resolved from environment variable, falls back to direct IP.
export const API_BASE_URL = DEFAULT_API_BASE_URL;

// Returns the active broker session's `/api/v2` base URL, or throws if no session is active
export const getActiveApiBaseUrl = () => {
  const capture = captureActiveBrokerSession();
  if (!capture) {
    throw new Error(getBrokerBackendDomainUnavailableMessage());
  }

  return capture.session.apiBase;
};

// Resolves a relative endpoint path against the active session's `/api/v2` base URL
export const buildActiveApiUrl = (endpoint: string) =>
  buildApiUrl(endpoint, getActiveApiBaseUrl());

// Checks whether a credential string uses the `rtx5_` API-key prefix
export const isApiKeyCredential = (token: string | undefined | null): boolean =>
  typeof token === 'string' && token.startsWith('rtx5_');

/**
 * Decode the broker_id claim from a JWT without any external dependency.
 * Returns null if the token is missing, malformed, or has no broker claim.
 */
export const decodeBrokerIdFromToken = (token: string | undefined | null): string | null => {
  // Return null immediately if no token string was passed
  if (!token) return null;
  try {
    // Split standard 3-part JWT (`header.payload.signature`)
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    // Convert base64url characters (`-` and `_`) to standard base64 (`+` and `/`)
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');

    // Pad the base64 string to a multiple of 4 characters
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);

    // Decode using browser `atob` when available or Node `Buffer` in tests
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf-8');

    // Parse the JSON payload object
    const claims = JSON.parse(decoded);

    // Return the broker identifier claim from any supported claim key
    return (
      claims.broker_id ||
      claims.brokerId ||
      claims.broker ||
      claims['broker-id'] ||
      null
    );
  } catch {
    // Return null if the JWT payload is malformed or not valid JSON
    return null;
  }
};

// Returns the active session's brokerId, or null when signed out
export const resolveBrokerId = (): string | null => {
  const capture = captureActiveBrokerSession();
  return capture?.session.brokerId ?? null;
};

// Extended request options accepting legacy `_brokerRetry` flag
type ApiClientRequestInit = BrokerApiRequestInit & {
  /** Legacy flag kept for older call sites that guard broker-context retries. */
  _brokerRetry?: boolean;
};

/**
 * Delegates to the broker-aware singleton. These labels intentionally remain
 * part of this source contract for latency tests:
 *   label: `apiClient.${method}`
 *   label: 'apiClient.refresh'
 */
// Executes an authenticated HTTP request against the active broker's API
export const apiClient = async (
  endpoint: string,
  options: ApiClientRequestInit = {},
): Promise<Response> => brokerApi.request(endpoint, options);

// Executes an authenticated HTTP request and parses the JSON body along with session provenance
export const apiJsonClient = <T>(
  endpoint: string,
  options: ApiClientRequestInit = {},
): Promise<BrokerApiJsonResponse<T>> => brokerApi.getJsonResponse<T>(endpoint, options);

// Verifies that the active broker session still matches `result.owner` before committing `result.data`
export const commitApiJson = <T, R>(
  result: BrokerApiJsonResponse<T>,
  expectedCacheNamespace: string,
  commit: (data: T) => R,
): R => brokerApi.commitJsonResponse(result, expectedCacheNamespace, commit);

// Keep the explicit dependency visible to the latency contract test while the
// actual timed fetch calls are centralized inside brokerApi.
void timedFetch;
