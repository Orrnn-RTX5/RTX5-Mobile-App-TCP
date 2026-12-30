// ============================================================================
// FILE: src/api/brokerApi.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module defines `BrokerAPI` (and its singleton `brokerApi`), the core
// session-isolated HTTP & WebSocket transport engine for the entire app.
//
// Every authenticated API call in `src/api/*` goes through `BrokerAPI`. It:
//   1. Atomically captures the active broker session (`brokerId`, `accountLogin`,
//      `sessionEpoch`, `apiBase`, and credential owner stamp) before sending.
//   2. Automatically injects `Authorization: Bearer <accessToken>`, pre-refreshes
//      tokens within 60s of expiry (`TOKEN_REFRESH_SKEW_MS`), and shares a single
//      in-flight `/auth/refresh` rotation across concurrent callers.
//   3. Enforces pre-trade readiness checks (`assertTradingSession`,
//      `assertOrderReadiness`) and attaches `Idempotency-Key` headers on order
//      and position-close mutations.
//   4. Wraps `Response` body readers (`.json()`, `.text()`, etc.) in a `Proxy`
//      and provides `commitJsonResponse` so that if the user switches accounts
//      or credentials rotate while a response is in flight or decoding, it
//      immediately aborts and throws `StaleBrokerSessionError`, preventing
//      cross-account cache pollution.
//
// HOW THIS WORKS IN THE UI:
//   - All Authenticated Screens (Trade, Positions, Orders, Watchlist, Chart,
//     Account Summary, History, Alerts, Journal, Bug Reports):
//     Rely on `brokerApi` to keep requests bound to the currently selected
//     broker and account, transparently refreshing expired sessions or kicking
//     the user back to Login when a session is unrecoverable.
//   - Account Switching (`src/features/settings/AccountsScreen`):
//     When the user taps another account, `subscribeActiveBrokerSession` fires
//     a `'transition'` event, and `BrokerAPI` immediately aborts all in-flight
//     HTTP requests from the previous account so old data never flashes on screen.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Singleton: one shared instance of this API client used across the whole app.
// - In-flight: an HTTP request that has been sent and is still waiting for a reply.
// - Idempotency-Key: a unique ID sent on trade requests so network retries never
//   place the same order twice.
// - Session epoch / owner stamp: tags checked when a response arrives to make
//   sure the user has not switched accounts or logged out meanwhile.
// ============================================================================

// Import active broker session capture, ownership validation, and subscription utilities
import {
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionOwnerStampCurrent,
  subscribeActiveBrokerSession,
  updateActiveBrokerSessionCredentials,
  type ActiveBrokerSessionCapture,
  type ActiveBrokerSessionIdentity,
  type ActiveBrokerSessionOwnerStamp,
} from '../state/activeBrokerSession';

// Import type for encrypted credential storage bundles
import type { SecureAuthCredentialBundle } from '../state/secureCredentialBundle';

// Import default fetch timeout, lifecycle suspension gates, and latency-instrumented fetch wrapper
import {
  API_FETCH_TIMEOUT_MS,
  applyIosLoopbackConnectionCloseHeader,
  createLifecycleAbortError,
  isBackgroundSuspendableRequest,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
  timedFetch,
} from '../utils/apiLatency';

// Import URL builders that bind relative paths to the active broker's REST API base
import {
  buildApiUrl,
  buildVersionedBrokerApiUrl,
  type BrokerApiVersion,
} from './brokerRouting';

// Import helper to parse the `investor` read-only flag from auth payloads
import { readInvestorSessionFlag } from './investorSession';

// Tier-1 Bar Replay kill-switch: synchronously blocks all live order/position HTTP mutations during replay
import { assertLiveOrdersAllowed } from '../features/bar-replay/liveOrderGuard';

// Import trade idempotency key generator and route classifier
import { createTradeIdempotencyKey, getTradeIdempotencyAction } from './tradeIdempotency';

// Import trading access and order readiness guards
import { assertTradingSession, assertOrderReadiness } from '../services/tradingAccess';

// Import helper that normalizes positive integer account logins
import { positiveAccountLogin } from './guestAuthentication';

// Import telemetry helpers for recording auth refresh outcomes
import {
  fingerprintMarketDataHost,
  recordMarketDataEvent,
} from '../market/marketDataTelemetry';

// Proactive refresh window: refresh access credentials when within 60 seconds of expiry
const TOKEN_REFRESH_SKEW_MS = 60_000;

// Allow 18s for single-use `/auth/refresh` rotation on slow 2G/3G links so we do
// not abort right after the server rotates and invalidates the previous refresh token.
export const AUTH_REFRESH_TIMEOUT_MS = 18000;

const isOfflineBrokerApiNetwork = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nq = require('../utils/networkQuality') as { isOfflineNetwork?: () => boolean };
    return Boolean(nq?.isOfflineNetwork?.());
  } catch {
    return false;
  }
};

// Standard error message when a refresh rotation fails or expires
const AUTH_SESSION_EXPIRED_MESSAGE = 'Refresh token invalid or expired.';

// Standard error message when an authenticated call is made with no active session
const AUTH_SESSION_UNAVAILABLE_MESSAGE = 'No authenticated broker session available.';

// Set of Response body-reading methods guarded by Proxy ownership checks
const GUARDED_RESPONSE_BODY_READERS = new Set<PropertyKey>([
  'json',
  'text',
  'blob',
  'arrayBuffer',
  'formData',
  'bytes',
]);

// Extended RequestInit options accepted by `BrokerAPI.request` and `apiClient`
export type BrokerApiRequestInit = RequestInit & {
  // Internal flag preventing infinite 401 retry loops
  _retry?: boolean;

  // When true, omits the Authorization Bearer header
  skipAuth?: boolean;

  // When true, skips proactive pre-flight credential refresh
  skipRefresh?: boolean;

  /** Use a broker-owned REST version other than the active session default. */
  apiVersion?: BrokerApiVersion;

  /**
   * Client-side abort budget for this request. Defaults to the shared
   * API_FETCH_TIMEOUT_MS; pass 0 to wait indefinitely (chart candle history —
   * a slow backend must be awaited, not failed with a timeout error).
   */
  timeoutMs?: number;

  /**
   * Defaults to true for idempotent reads and backend-deduplicated mutations.
   * Existing-position SL/TP PUT has no replay contract, so it refreshes the
   * session after a 401 but returns that response without replaying the write.
   */
  replayAfterAuthRefresh?: boolean;

  /** Native upload byte progress. Used only for FormData requests. */
  onUploadProgress?: (progress: number) => void;
};

// Internal helper: performs a multipart FormData upload via XMLHttpRequest to report byte upload progress
const xhrUpload = (
  url: string,
  config: RequestInit,
  timeoutMs: number | undefined,
  onUploadProgress: (progress: number) => void,
): Promise<Response> => new Promise((resolve, reject) => {
  const method = (config.method ?? 'GET').toUpperCase();
  if (isTimedFetchOtaReloadQuiesced()) {
    reject(createLifecycleAbortError('Request aborted: OTA update reload in progress.'));
    return;
  }
  if (isTimedFetchBackgroundSuspended() && isBackgroundSuspendableRequest(method, url)) {
    reject(createLifecycleAbortError('Request aborted: app is suspended in background.'));
    return;
  }

  // Create native XMLHttpRequest instance
  const xhr = new XMLHttpRequest();
  let settled = false;

  const abortFromSignal = () => xhr.abort();
  const unsubscribeLifecycle = subscribeTimedFetchLifecycle(() => {
    if (
      isTimedFetchOtaReloadQuiesced() ||
      (isTimedFetchBackgroundSuspended() && isBackgroundSuspendableRequest(method, url))
    ) {
      try {
        xhr.abort();
      } catch {
        // Ignore abort cleanup errors.
      }
    }
  });

  // Detach caller abort and lifecycle listeners once request settles
  const cleanup = () => {
    config.signal?.removeEventListener('abort', abortFromSignal);
    unsubscribeLifecycle();
  };
  const finish = (callback: () => void) => {
    if (settled) return;
    settled = true;
    cleanup();
    callback();
  };

  // Open asynchronous XHR request and configure timeout and headers (including iOS loopback `Connection: close`)
  const normalizedConfig = applyIosLoopbackConnectionCloseHeader(url, config);
  xhr.open(method, url, true);
  xhr.timeout = timeoutMs === 0 ? 0 : (timeoutMs ?? API_FETCH_TIMEOUT_MS);
  new Headers(normalizedConfig?.headers ?? {}).forEach((value, key) => xhr.setRequestHeader(key, value));

  // Report normalized [0..1] byte upload progress to the caller's callback
  xhr.upload.onprogress = (event) => {
    if (event.lengthComputable && event.total > 0) {
      onUploadProgress(Math.min(1, Math.max(0, event.loaded / event.total)));
    }
  };

  // Convert completed XHR response into a standard Fetch `Response` object
  xhr.onload = () => finish(() => {
    if (xhr.status === 0) { reject(new TypeError('Network request failed')); return; }
    const responseHeaders = new Headers();
    xhr.getAllResponseHeaders().trim().split(/[\r\n]+/).forEach((line) => {
      const separator = line.indexOf(':');
      if (separator > 0) responseHeaders.append(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
    });

    resolve(new Response(xhr.responseText, {
      status: xhr.status,
      statusText: xhr.statusText,
      headers: responseHeaders,
    }));
  });

  xhr.onerror = () => finish(() => reject(new TypeError('Network request failed')));
  xhr.ontimeout = () => finish(() => reject(new Error('Network request timed out')));
  xhr.onabort = () => finish(() => {
    const error = new Error('The request was aborted.');
    error.name = 'AbortError';
    reject(error);
  });

  // Immediately reject if the caller's AbortSignal is already aborted
  if (config.signal?.aborted) {
    const error = new Error('The request was aborted.');
    error.name = 'AbortError';
    finish(() => reject(error));

    return;
  }

  config.signal?.addEventListener('abort', abortFromSignal, { once: true });
  onUploadProgress(0);
  xhr.send((config.body ?? null) as XMLHttpRequestBodyInit | null);
});

// Envelope returned by `getJsonResponse` carrying parsed data plus session provenance stamps
export type BrokerApiJsonResponse<T> = Readonly<{
  // Whether the HTTP status was 2xx
  ok: boolean;

  // Numeric HTTP status code
  status: number;

  // Parsed JSON body
  data: T;

  // Broker/account/epoch identity that owned the request
  identity: ActiveBrokerSessionIdentity;

  // Exact credential generation owner stamp that owned the request
  owner: ActiveBrokerSessionOwnerStamp;

  // Scoped cache namespace for the owning session
  cacheNamespace: string;
}>;

// Internal normalized shape of a `/auth/refresh` response payload
export type NormalizedAuthResponse = {
  // Newly issued JWT access credential
  accessToken: string;

  // Newly rotated refresh credential
  refreshToken: string;

  // ISO-8601 expiration timestamp for the new access credential
  expiresAt: string;

  /** Lower-cased: broker_id is compared ignoring case. */
  brokerId?: string;

  /** String form: account_login is a JSON number on the wire. */
  accountLogin?: string;

  /** Refresh `investor` (bool); absent when the response does not say. */
  investor?: boolean;
};

// Internal tracking entry for an active in-flight HTTP request
type InFlightRequest = {
  // AbortController used to cancel the request if the session transitions
  controller: AbortController;

  // Cleanup callback to remove the caller's AbortSignal listener
  removeCallerAbortListener: () => void;
};

// Internal pair of an access credential and the exact session owner stamp that produced it
type CredentialLease = Readonly<{
  accessToken: string;
  owner: ActiveBrokerSessionOwnerStamp;
}>;

// Mutable holder tracking the current owner stamp across preflight/401 refreshes for a single request
type RequestOwnership = {
  owner: ActiveBrokerSessionOwnerStamp;
};

// Internal wrapper pairing a raw Fetch `Response` with its verified session ownership
type OwnedResponse = Readonly<{
  response: Response;
  identity: ActiveBrokerSessionIdentity;
  owner: ActiveBrokerSessionOwnerStamp;
  cacheNamespace: string;
}>;

// Callback signature registered by the session coordinator to handle terminal auth invalidation
type SessionInvalidationHandler = (
  identity: ActiveBrokerSessionIdentity,
) => Promise<void>;

// Error thrown whenever an operation's owning broker session or credential generation is no longer current
export class StaleBrokerSessionError extends Error {
  // Machine-readable error code for stale session rejections
  public readonly code = 'STALE_BROKER_SESSION';

  constructor() {
    super('Broker session changed while the operation was in flight.');
    this.name = 'StaleBrokerSessionError';
  }
}

// Internal helper: returns true for HTTP statuses that indicate terminal refresh rejection (400, 401, 403)
const isAuthFailureStatus = (status: number): boolean =>
  status === 400 || status === 401 || status === 403;

// Internal helper: checks if an error represents an expired or unavailable auth session
const isAuthSessionError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error ?? '');

  return (
    message.includes(AUTH_SESSION_EXPIRED_MESSAGE) ||
    message.includes(AUTH_SESSION_UNAVAILABLE_MESSAGE) ||
    message.includes('No refresh token available')
  );
};

// Internal helper: synthesizes a local 401 Response when no valid session credential is available
const createUnauthenticatedResponse = (message = AUTH_SESSION_UNAVAILABLE_MESSAGE): Response =>
  new Response(JSON.stringify({ code: 'UNAUTHORIZED', message }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });

// Internal helper: parses an ISO date string or epoch seconds/milliseconds into epoch milliseconds
const parseExpiresAtMs = (expiresAt: string | undefined | null): number => {
  if (!expiresAt) return 0;
  const numeric = Number(expiresAt);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric > 1e12 ? numeric : numeric * 1000;
  }

  const parsed = Date.parse(expiresAt);

  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Normalizes a login/refresh body. `expires_at` is epoch seconds (ms values
 * are still accepted); without it `expires_in` seconds from now is used. The
 * rotated `refresh_token` is mandatory because the old one dies on use.
 */
export const normalizeBrokerRefreshResponse = (
  payload: unknown,
): NormalizedAuthResponse => {
  // Ensure the payload is a plain object
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Refresh response was not an object.');
  }

  const root = payload as Record<string, unknown>;

  // Read access credential and rotated refresh credential
  const accessToken = String(root.access_token ?? root.token ?? '').trim();
  const refreshToken = String(
    root.refresh_token ?? root.refreshToken ?? '',
  ).trim();

  const rawExpiresAt = root.expires_at ?? root.expiresAt;

  // Normalize expiration timestamp into an ISO-8601 string
  let expiresAt: string;
  if (typeof rawExpiresAt === 'string' && rawExpiresAt.trim()) {
    const raw = rawExpiresAt.trim();
    const ms = parseExpiresAtMs(raw);
    expiresAt = ms > 0 ? new Date(ms).toISOString() : raw;
  } else if (typeof rawExpiresAt === 'number' && rawExpiresAt > 0) {
    const ms = rawExpiresAt > 1e12 ? rawExpiresAt : rawExpiresAt * 1000;
    expiresAt = new Date(ms).toISOString();
  } else {
    const expiresIn = Number(root.expires_in);
    expiresAt = expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : '';
  }

  // Both access and rotated refresh credentials are required by contract v3
  if (!accessToken) {
    throw new Error('Refresh response did not include an access token.');
  }

  if (!refreshToken) {
    throw new Error('Refresh response did not include a rotated refresh token.');
  }

  // Extract optional broker_id and account_login for identity verification
  const brokerId = typeof root.broker_id === 'string'
    ? root.broker_id.trim()
    : typeof root.brokerId === 'string'
      ? root.brokerId.trim()
      : undefined;

  const accountLoginValue = root.account_login ?? root.accountLogin;
  const accountLogin =
    typeof accountLoginValue === 'string' || typeof accountLoginValue === 'number'
      ? positiveAccountLogin(accountLoginValue)
      : undefined;

  // Read optional investor read-only session flag
  const investor = readInvestorSessionFlag(root);

  return {
    accessToken,
    refreshToken,
    expiresAt,
    ...(brokerId ? { brokerId } : {}),
    ...(accountLogin ? { accountLogin } : {}),
    ...(investor !== undefined ? { investor } : {}),
  };
};

// Builds the RequestInit for `POST /auth/refresh` (sends only `refresh_token` in body, no Bearer header)
export const createBrokerRefreshRequestInit = (
  refreshToken: string,
  signal?: AbortSignal,
): RequestInit => ({
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    accept: 'application/json',
  },
  body: JSON.stringify({ refresh_token: refreshToken }),
  ...(signal ? { signal } : {}),
});

// Internal helper: compares two account logins for exact string or BigInt integer equality
const accountLoginsMatch = (a: string | number, b: string | number): boolean => {
  const left = String(a).trim();
  const right = String(b).trim();
  if (left === right) return true;

  return /^\d+$/.test(left) && /^\d+$/.test(right) && BigInt(left) === BigInt(right);
};

/**
 * Refresh identity checks: broker_id is compared case-insensitively (matching
 * SuperAdmin v1.4.16 case-insensitive IDs) and account_login numerically or as
 * a string. A field the response omits is not a mismatch.
 */
export const resolveRefreshIdentityMismatch = (
  normalized: Readonly<{ brokerId?: string; accountLogin?: string }>,
  session: Readonly<{ brokerId: string; accountLogin: string | number }>,
): 'broker_identity_mismatch' | 'account_identity_mismatch' | null => {
  // Check if the refresh response returned a different broker_id (case-insensitive)
  if (
    normalized.brokerId &&
    normalized.brokerId.trim().toLowerCase() !== String(session.brokerId).trim().toLowerCase()
  ) {
    return 'broker_identity_mismatch';
  }

  // Check if the refresh response returned a different account_login
  if (
    normalized.accountLogin &&
    !accountLoginsMatch(normalized.accountLogin, session.accountLogin)
  ) {
    return 'account_identity_mismatch';
  }

  return null;
};

// Internal helper: appends query parameters (such as `?token=...` on the trade WebSocket URL)
const appendQueryCredential = (
  baseUrl: string,
  params: ReadonlyArray<readonly [string, string]>,
): string => {
  const url = new URL(baseUrl);
  for (const [key, value] of params) {
    url.searchParams.set(key, value);
  }

  return url.toString();
};

// Core session-isolated HTTP & WebSocket client class
export class BrokerAPI {
  // Singleton instance reference
  private static instance: BrokerAPI | null = null;

  // Map of single-flight refresh promises keyed by session `cacheNamespace`
  private readonly refreshPromises = new Map<string, Promise<CredentialLease>>();

  // Map of active AbortControllers keyed by session `cacheNamespace`
  private readonly inFlight = new Map<string, Set<AbortController>>();

  // Unsubscribe function for active broker session transition events
  private readonly unsubscribeFromSession: () => void;

  // Optional callback invoked when a session's credentials are terminally invalidated
  private sessionInvalidationHandler: SessionInvalidationHandler | null = null;

  // Optional callback registered by the session coordinator to persist rotated credentials without dynamic imports
  private credentialReplacerHandler: ((input: {
    brokerId: string;
    accountLogin: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: string;
  }) => Promise<SecureAuthCredentialBundle>) | null = null;

  // Optional callback registered by the session coordinator to rebind feed health after token rotation
  private feedHealthRebindHandler: ((capture: ActiveBrokerSessionCapture) => void) | null = null;

  // Subscribe to session transitions on construction so in-flight requests abort immediately on switch/logout
  constructor() {
    this.unsubscribeFromSession = subscribeActiveBrokerSession((event) => {
      if (event.type === 'transition') {
        this.abortInFlightRequests();
        this.refreshPromises.clear();
      }
    });
  }

  // Returns the process-wide singleton BrokerAPI instance
  static getInstance(): BrokerAPI {
    if (!BrokerAPI.instance) {
      BrokerAPI.instance = new BrokerAPI();
    }

    return BrokerAPI.instance;
  }

  // Cleans up subscriptions and aborts all active requests (used in tests)
  dispose(): void {
    this.unsubscribeFromSession();
    this.abortInFlightRequests();
    this.refreshPromises.clear();
  }

  // Aborts every in-flight HTTP request across all session namespaces
  abortInFlightRequests(): void {
    for (const requests of this.inFlight.values()) {
      for (const controller of requests) controller.abort();
    }

    this.inFlight.clear();
  }

  /** Registered by the top-level coordinator to include sockets/caches/UI in auth invalidation. */
  setSessionInvalidationHandler(handler: SessionInvalidationHandler | null): void {
    this.sessionInvalidationHandler = handler;
  }

  /** Registered by the top-level coordinator to persist rotated credentials without dynamic imports. */
  setCredentialReplacerHandler(
    handler: ((input: {
      brokerId: string;
      accountLogin: string;
      accessToken: string;
      refreshToken: string;
      expiresAt: string;
    }) => Promise<SecureAuthCredentialBundle>) | null,
  ): void {
    this.credentialReplacerHandler = handler;
  }

  /** Registered by the top-level coordinator to rebind feed health after token rotation without dynamic imports. */
  setFeedHealthRebindHandler(handler: ((capture: ActiveBrokerSessionCapture) => void) | null): void {
    this.feedHealthRebindHandler = handler;
  }

  // Executes an HTTP request bound to the active broker session and guards its Response body readers
  async request(endpoint: string, options: BrokerApiRequestInit = {}): Promise<Response> {
    const capture = captureActiveBrokerSession();
    if (!capture) {
      return createUnauthenticatedResponse();
    }

    const owned = await this.executeRequest(endpoint, options, capture);

    return this.bindResponseBodyReaders(owned.response, owned.owner);
  }

  // Executes an HTTP request, parses JSON, and throws `{ response: { status, data } }` on non-2xx
  async getJson<T>(endpoint: string, options: BrokerApiRequestInit = {}): Promise<T> {
    const result = await this.getJsonResponse<T>(endpoint, options);
    if (!result.ok) {
      throw { response: { status: result.status, data: result.data } };
    }

    return result.data;
  }

  /**
   * Parses a response while bound to one broker/account/epoch. Callers that
   * write a cache after awaiting must use `commitJsonResponse` so a transition
   * between parse completion and the write is rejected as stale.
   */
  async getJsonResponse<T>(
    endpoint: string,
    options: BrokerApiRequestInit = {},
  ): Promise<BrokerApiJsonResponse<T>> {
    const capture = this.requireCapture();
    const owned = await this.executeRequest(endpoint, options, capture);
    const response = this.bindResponseBodyReaders(owned.response, owned.owner);
    this.assertOwnerCurrent(owned.owner);

    let data: T;
    try {
      data = await response.json() as T;
    } catch (error) {
      this.assertOwnerCurrent(owned.owner);
      if (response.ok) throw error;
      data = {} as T;
    }

    this.assertOwnerCurrent(owned.owner);

    return Object.freeze({
      ok: response.ok,
      status: response.status,
      data,
      identity: owned.identity,
      owner: owned.owner,
      cacheNamespace: owned.cacheNamespace,
    });
  }

  /** Performs a synchronous parse/cache commit only if provenance is current. */
  commitJsonResponse<T, R>(
    result: BrokerApiJsonResponse<T>,
    expectedCacheNamespace: string,
    commit: (data: T) => R,
  ): R {
    this.assertOwnerCurrent(result.owner);
    const capture = this.requireCurrentCapture(result.identity);
    if (
      !expectedCacheNamespace ||
      result.cacheNamespace !== expectedCacheNamespace ||
      capture.session.cacheNamespace !== expectedCacheNamespace
    ) {
      throw new StaleBrokerSessionError();
    }

    return commit(result.data);
  }

  // Returns a valid (and if necessary refreshed) access credential for the active session
  async getValidAccessToken(forceRefresh = false): Promise<string> {
    const capture = captureActiveBrokerSession();
    if (!capture) return '';
    const identity = getActiveBrokerSessionIdentity(capture.session);
    const lease = await this.getValidAccessTokenForCapture(capture, identity, forceRefresh);
    this.assertOwnerCurrent(lease.owner);

    return lease.accessToken;
  }

  // Builds the authenticated trade WebSocket URL (`wss://<host>/ws/v2?token=<accessToken>`)
  async getWebSocketUrl(): Promise<string> {
    const capture = this.requireCapture();
    const identity = getActiveBrokerSessionIdentity(capture.session);
    if (!capture.session.tradeWsBase) {
      throw new Error('The active broker did not provide a validated trading WebSocket endpoint.');
    }

    const lease = await this.getValidAccessTokenForCapture(capture, identity, false);
    this.assertOwnerCurrent(lease.owner);
    if (!lease.accessToken) throw new Error(AUTH_SESSION_UNAVAILABLE_MESSAGE);
    const session = this.requireCurrentCapture(identity).session;

    return appendQueryCredential(session.tradeWsBase!, [['token', lease.accessToken]]);
  }

  /**
   * Authenticated quote feed URL (`wss://<host>/ws/feed?token=<accessToken>`).
   * Backend v1.35.63 reads the account JWT on authenticated `/ws/feed` connections
   * to apply per-group LP feed overrides (`lp_group_feed_selections`). Guest demo
   * market connections bypass this method and stay unauthenticated.
   */
  async getQuoteWebSocketUrl(): Promise<string> {
    const capture = this.requireCapture();
    const identity = getActiveBrokerSessionIdentity(capture.session);
    this.assertCurrent(identity);

    try {
      const lease = await this.getValidAccessTokenForCapture(capture, identity, false);
      this.assertOwnerCurrent(lease.owner);
      const session = this.requireCurrentCapture(identity).session;
      if (lease.accessToken) {
        return appendQueryCredential(session.feedWsBase, [['token', lease.accessToken]]);
      }
      return session.feedWsBase;
    } catch (error) {
      if (error instanceof StaleBrokerSessionError) {
        throw error;
      }
      // Fall back to the plain validated feed URL only if no access token lease is available.
      this.assertCurrent(identity);
      return capture.session.feedWsBase;
    }
  }

  // Internal wrapper that registers an in-flight request, runs `requestForCapture`, and verifies ownership
  private async executeRequest(
    endpoint: string,
    options: BrokerApiRequestInit,
    capture: ActiveBrokerSessionCapture,
  ): Promise<OwnedResponse> {
    const identity = getActiveBrokerSessionIdentity(capture.session);
    const ownership: RequestOwnership = {
      owner: this.requireCurrentOwnerStamp(identity),
    };

    const request = this.createInFlightRequest(capture, options.signal);
    try {
      const response = await this.requestForCapture(
        endpoint,
        options,
        capture,
        identity,
        ownership,
        request.controller.signal,
      );

      this.assertOwnerCurrent(ownership.owner);

      return Object.freeze({
        response,
        identity,
        owner: ownership.owner,
        cacheNamespace: ownership.owner.cacheNamespace,
      });
    } catch (error) {
      if (!isActiveBrokerSessionOwnerStampCurrent(ownership.owner)) {
        throw new StaleBrokerSessionError();
      }

      throw error;
    } finally {
      request.removeCallerAbortListener();
      this.unregisterInFlight(capture.session.cacheNamespace, request.controller);
    }
  }

  // Internal method that handles headers, preflight refresh, idempotency keys, order guards, and 401 retry
  private async requestForCapture(
    endpoint: string,
    options: BrokerApiRequestInit,
    capture: ActiveBrokerSessionCapture,
    identity: ActiveBrokerSessionIdentity,
    ownership: RequestOwnership,
    signal: AbortSignal,
  ): Promise<Response> {
    const method = (options.method ?? 'GET').toUpperCase();
    const headers = new Headers(options.headers ?? {});
    const tradeIdempotencyAction = getTradeIdempotencyAction(endpoint, method);
    const shouldAuthenticate = !options.skipAuth;
    let activeToken = capture.credentials.accessToken;
    let activeLease: CredentialLease = Object.freeze({
      accessToken: activeToken,
      owner: ownership.owner,
    });

    if (shouldAuthenticate && !activeToken) {
      return createUnauthenticatedResponse();
    }

    if (shouldAuthenticate && !options.skipRefresh) {
      try {
        const lease = this.getValidAccessTokenForCapture(capture, identity, false);
        activeLease = 'then' in lease ? await lease : lease;
        activeToken = activeLease.accessToken;
      } catch (error) {
        if (isAuthSessionError(error)) {
          return createUnauthenticatedResponse(AUTH_SESSION_EXPIRED_MESSAGE);
        }

        throw error;
      }
    }

    if (shouldAuthenticate) {
      if (!activeToken) return createUnauthenticatedResponse();
      headers.set('Authorization', `Bearer ${activeToken}`);
    }

    // Enforce trading session and order readiness checks on `/orders`, `/positions`, and `/accounts/.../close-all` mutations
    const mutationPath = /^https?:\/\//i.test(endpoint) ? new URL(endpoint).pathname : endpoint.split('?')[0];
    const isAccountCloseAll = method === 'POST' && /^\/(?:api\/v2\/)?accounts\/[^/]+\/close-all\/?$/i.test(mutationPath);
    const tradingMutation = method !== 'GET' && method !== 'HEAD' && (
      /^\/(?:api\/v2\/)?(?:orders|positions)(?:\/|$)/.test(mutationPath) || isAccountCloseAll
    );
    if (tradingMutation) {
      assertLiveOrdersAllowed(`http-rest:${method}:${mutationPath}`);
      assertTradingSession(capture.session.cacheNamespace);
      if (method === 'POST' && /^\/(?:api\/v2\/)?orders\/?$/.test(mutationPath)) {
        const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
        if (String(body?.account_login) !== capture.session.accountLogin) throw new Error('Order account does not match the current trading session.');
        assertOrderReadiness(capture.session.cacheNamespace, body);
      }
    }

    if (!headers.has('accept')) headers.set('accept', 'application/json');
    if (!headers.has('Content-Type') && (
      tradeIdempotencyAction || (options.body && !(options.body instanceof FormData))
    )) {
      headers.set('Content-Type', 'application/json');
    }

    // Attach an `Idempotency-Key` header for trade mutations (preferring `client_order_id` from body if present)
    if (tradeIdempotencyAction) {
      let bodyClientOrderId = '';
      if (typeof options.body === 'string' && options.body.includes('client_order_id')) {
        try {
          const parsedBody = JSON.parse(options.body) as { client_order_id?: unknown };
          if (typeof parsedBody?.client_order_id === 'string' && parsedBody.client_order_id.trim()) {
            bodyClientOrderId = parsedBody.client_order_id.trim();
          }
        } catch {
          // Non-JSON bodies fall back to the header logic below.
        }
      }

      if (bodyClientOrderId) {
        headers.set('Idempotency-Key', bodyClientOrderId);
      } else if (!headers.has('Idempotency-Key')) {
        headers.set('Idempotency-Key', createTradeIdempotencyKey(tradeIdempotencyAction));
      }
    }

    // Build full target URL against the session's `apiBase`
    const url = options.apiVersion
      ? buildVersionedBrokerApiUrl(endpoint, capture.session.apiBase, options.apiVersion)
      : buildApiUrl(endpoint, capture.session.apiBase);

    const {
      _retry: _ignoredRetry,
      skipAuth: _ignoredSkipAuth,
      skipRefresh: _ignoredSkipRefresh,
      apiVersion: _ignoredApiVersion,
      signal: _ignoredSignal,
      timeoutMs,
      replayAfterAuthRefresh: _ignoredReplayAfterAuthRefresh,
      onUploadProgress,
      ...fetchOptions
    } = options;

    const requestConfig: RequestInit = { ...fetchOptions, headers, signal };
    if (shouldAuthenticate) {
      // A successful preflight refresh owns the next request only when its
      // credential lease is still current immediately before the send.
      this.adoptCredentialLease(ownership, identity, activeLease);
    } else {
      this.assertOwnerCurrent(ownership.owner);
    }

    const sendRequest = (config: RequestInit) => (
      onUploadProgress && options.body instanceof FormData
        ? xhrUpload(url, config, timeoutMs, onUploadProgress)
        : timedFetch(url, config, {
          label: `apiClient.${method}`,
          method,
          endpoint,
          source: 'apiClient',
          timeoutMs,
        })
    );

    let response = await sendRequest(requestConfig);
    this.assertOwnerCurrent(ownership.owner);

    // If the server returned 401 Unauthorized, force-refresh credentials and replay once (when eligible)
    if (response.status === 401 && shouldAuthenticate && !options._retry) {
      let refreshedLease: CredentialLease;
      try {
        refreshedLease = await this.getValidAccessTokenForCapture(capture, identity, true);
      } catch (error) {
        if (isAuthSessionError(error)) {
          return createUnauthenticatedResponse(AUTH_SESSION_EXPIRED_MESSAGE);
        }

        throw error;
      }

      const refreshedToken = refreshedLease.accessToken;
      if (!refreshedToken) return response;
      if (
        options.replayAfterAuthRefresh === false ||
        refreshedToken === activeToken
      ) {
        // Narrow causal exception: this settled 401 triggered the credential
        // rotation. Rebind only to the exact lease returned by that refresh so
        // callers still receive the rejection without replaying the mutation.
        this.adoptCredentialLease(ownership, identity, refreshedLease);
        return response;
      }

      const retryHeaders = new Headers(headers);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);

      // Adopt only the refresh operation's exact owner immediately before the
      // replay. An unrelated credential rotation makes this lease stale.
      this.adoptCredentialLease(ownership, identity, refreshedLease);
      response = await sendRequest({ ...requestConfig, headers: retryHeaders });
      this.assertOwnerCurrent(ownership.owner);
    }

    return response;
  }

  // Checks whether the current access credential is still valid or needs a refresh rotation
  private getValidAccessTokenForCapture(
    capture: ActiveBrokerSessionCapture,
    identity: ActiveBrokerSessionIdentity,
    forceRefresh: boolean,
  ): CredentialLease | Promise<CredentialLease> {
    const current = this.requireCurrentCapture(identity);
    const owner = this.requireCurrentOwnerStamp(identity);
    if (!current.credentials.accessToken) {
      return Object.freeze({ accessToken: '', owner });
    }

    const expiresAtMs = parseExpiresAtMs(current.credentials.expiresAt);
    if (expiresAtMs > 0 && expiresAtMs <= Date.now() && !current.credentials.refreshToken) {
      return this.invalidateAuthSession(identity).then(() => Object.freeze({ accessToken: '', owner }));
    }

    const shouldRefresh = forceRefresh || (
      Boolean(current.credentials.refreshToken) &&
      expiresAtMs > 0 &&
      expiresAtMs - Date.now() < TOKEN_REFRESH_SKEW_MS &&
      !(isOfflineBrokerApiNetwork() && expiresAtMs > Date.now())
    );

    if (!shouldRefresh) {
      return Object.freeze({
        accessToken: current.credentials.accessToken,
        owner,
      });
    }

    return this.refreshToken(capture, identity);
  }

  // Awaits any in-flight `/auth/refresh` token rotations so OTA reload never kills a mid-flight single-use rotation
  public async waitForPendingRefreshes(): Promise<void> {
    if (this.refreshPromises.size === 0) return;
    await Promise.allSettled(Array.from(this.refreshPromises.values()));
  }

  // Deduplicates concurrent credential refresh calls per session `cacheNamespace`
  private refreshToken(
    capture: ActiveBrokerSessionCapture,
    identity: ActiveBrokerSessionIdentity,
  ): Promise<CredentialLease> {
    this.assertOwnerCurrent(this.requireCurrentOwnerStamp(identity));
    const namespace = capture.session.cacheNamespace;
    const existing = this.refreshPromises.get(namespace);
    if (existing) return existing;

    const promise = this.performRefresh(identity).finally(() => {
      if (this.refreshPromises.get(namespace) === promise) {
        this.refreshPromises.delete(namespace);
      }
    });

    this.refreshPromises.set(namespace, promise);

    return promise;
  }

  // Executes `POST /auth/refresh`, verifies identity, persists rotated tokens, and updates active session state
  private async performRefresh(identity: ActiveBrokerSessionIdentity): Promise<CredentialLease> {
    const capture = this.requireCurrentCapture(identity);
    const refreshOwner = this.requireCurrentOwnerStamp(identity);
    const { session, credentials } = capture;
    let refreshOutcomeRecorded = false;
    const recordRefreshOutcome = (
      outcome: string,
      extra: Record<string, unknown> = {},
    ) => {
      refreshOutcomeRecorded = true;
      recordMarketDataEvent('refresh_outcome', {
        outcome,
        brokerId: session.brokerId,
        sessionEpoch: identity.sessionEpoch,
        apiHostFingerprint: fingerprintMarketDataHost(session.apiBase),
        ...extra,
      });
    };

    const commitRotatedCredentials = async (
      normalized: NormalizedAuthResponse,
      outcome: string,
      status?: number,
    ): Promise<CredentialLease> => {
      const identityMismatch = resolveRefreshIdentityMismatch(normalized, session);
      if (identityMismatch) {
        recordRefreshOutcome(identityMismatch);
        await this.invalidateAuthSession(identity);
        throw new Error(AUTH_SESSION_EXPIRED_MESSAGE);
      }

      // The current-owner check and queued secure replacement are invoked in
      // the same turn. A subsequent broker commit queues behind this write.
      this.assertOwnerCurrent(refreshOwner);
      let storedCredentials: SecureAuthCredentialBundle;
      try {
        const replaceCredentials =
          this.credentialReplacerHandler ??
          (await import('../state/brokerSessionStorage')).replaceAuthSessionCredentials;
        this.assertOwnerCurrent(refreshOwner);
        storedCredentials = await replaceCredentials({
          brokerId: session.brokerId,
          accountLogin: session.accountLogin,
          accessToken: normalized.accessToken,
          refreshToken: normalized.refreshToken,
          expiresAt: normalized.expiresAt,
        });

        this.assertOwnerCurrent(refreshOwner);
      } catch (error) {
        recordRefreshOutcome('secure_storage_failed');
        if (isActiveBrokerSessionOwnerStampCurrent(refreshOwner)) {
          await this.invalidateAuthSession(identity);
        }

        throw error;
      }

      this.assertOwnerCurrent(refreshOwner);

      // Token-rotation signal: this emits `credentials_updated` through
      // subscribeActiveBrokerSession and bumps the owner-stamp
      // credentialGeneration. The trade socket must reconnect on it.
      const updated = updateActiveBrokerSessionCredentials(identity, {
        accessToken: storedCredentials.accessToken,
        refreshToken: storedCredentials.refreshToken,
        expiresAt: storedCredentials.expiresAt,
      }, normalized.investor !== undefined ? { investor: normalized.investor } : undefined);

      if (!updated) throw new StaleBrokerSessionError();
      const owner = this.requireCurrentOwnerStamp(identity);
      const current = this.requireCurrentCapture(identity);
      if (current.credentials.accessToken !== normalized.accessToken) {
        throw new StaleBrokerSessionError();
      }

      // Note: `userPreferences` and `binaryTcpOrderClient` synchronize rotated tokens
      // automatically via `subscribeActiveBrokerSession` on `credentials_updated`.

      this.assertOwnerCurrent(owner);
      const refreshedCapture = this.requireCurrentCapture(identity);
      if (this.feedHealthRebindHandler) {
        this.feedHealthRebindHandler(refreshedCapture);
      } else {
        void import('../services/brokerSessionCoordinator')
          .then(({ rebindActiveBrokerFeedHealthSession }) => {
            rebindActiveBrokerFeedHealthSession(refreshedCapture);
          })
          .catch(() => undefined);
      }
      recordRefreshOutcome(outcome, status !== undefined ? { status } : {});

      return Object.freeze({
        accessToken: normalized.accessToken,
        owner,
      });
    };

    const trySilentSavedReauth = async (
      signal?: AbortSignal,
    ): Promise<CredentialLease | null> => {
      try {
        const { attemptSilentSavedCredentialReauth } =
          await import('../services/silentSessionReauth');
        const reauthed = await attemptSilentSavedCredentialReauth(
          {
            brokerId: session.brokerId,
            accountLogin: session.accountLogin,
            apiBase: session.apiBase,
          },
          signal,
        );
        if (!reauthed) return null;
        this.assertOwnerCurrent(refreshOwner);
        return await commitRotatedCredentials(reauthed, 'silent_saved_reauth_accepted', 200);
      } catch (reauthError) {
        if (reauthError instanceof StaleBrokerSessionError) {
          throw reauthError;
        }
        return null;
      }
    };

    if (!credentials.refreshToken) {
      const recovered = await trySilentSavedReauth();
      if (recovered) return recovered;
      recordRefreshOutcome('missing_refresh_credential');
      await this.invalidateAuthSession(identity);
      throw new Error(AUTH_SESSION_EXPIRED_MESSAGE);
    }

    const request = this.createInFlightRequest(capture);
    let response: Response | null = null;
    try {
      response = await timedFetch(`${session.apiBase}/auth/refresh`, createBrokerRefreshRequestInit(
        credentials.refreshToken,
        request.controller.signal,
      ), {
        label: 'apiClient.refresh',
        method: 'POST',
        endpoint: '/auth/refresh',
        source: 'auth',
        timeoutMs: AUTH_REFRESH_TIMEOUT_MS,
      });

      this.assertOwnerCurrent(refreshOwner);

      if (!response.ok) {
        recordRefreshOutcome('rejected', { status: response.status });
        if (isAuthFailureStatus(response.status)) {
          const recovered = await trySilentSavedReauth(request.controller.signal);
          if (recovered) return recovered;
          await this.invalidateAuthSession(identity);
          throw new Error(AUTH_SESSION_EXPIRED_MESSAGE);
        }

        throw new Error(`Token refresh failed with status ${response.status}.`);
      }

      const payload = await response.json() as Record<string, unknown>;
      this.assertOwnerCurrent(refreshOwner);
      let normalized: NormalizedAuthResponse;
      try {
        normalized = normalizeBrokerRefreshResponse(payload);
      } catch {
        const recovered = await trySilentSavedReauth(request.controller.signal);
        if (recovered) return recovered;
        recordRefreshOutcome('invalid_rotation_payload');
        await this.invalidateAuthSession(identity);
        throw new Error(AUTH_SESSION_EXPIRED_MESSAGE);
      }

      return await commitRotatedCredentials(normalized, 'accepted', response.status);
    } catch (error) {
      // Single-use refresh token rotation guard: if `POST /auth/refresh` failed due to a
      // network/timeout error (`!response`), NEVER wipe SecureStore or log out the user;
      // preserve tokens intact so `foregroundSessionRecovery` can retry on reconnect.
      if (!response) {
        if (!refreshOutcomeRecorded) {
          recordRefreshOutcome(
            error instanceof StaleBrokerSessionError ? 'stale_session' : 'request_failed',
          );
        }
        if (!isActiveBrokerSessionOwnerStampCurrent(refreshOwner)) {
          throw new StaleBrokerSessionError();
        }
        throw error;
      }

      if (!refreshOutcomeRecorded) {
        recordRefreshOutcome(
          error instanceof StaleBrokerSessionError ? 'stale_session' : 'request_failed',
        );
      }

      if (
        !isActiveBrokerSessionOwnerStampCurrent(refreshOwner) &&
        !(error instanceof Error && isAuthSessionError(error))
      ) {
        throw new StaleBrokerSessionError();
      }

      throw error;
    } finally {
      request.removeCallerAbortListener();
      this.unregisterInFlight(capture.session.cacheNamespace, request.controller);
    }
  }

  // Terminally invalidates the active session and clears stored tokens when refresh fails
  private async invalidateAuthSession(identity: ActiveBrokerSessionIdentity): Promise<void> {
    if (!isActiveBrokerSessionCurrent(identity)) return;
    if (this.sessionInvalidationHandler) {
      await this.sessionInvalidationHandler(identity);
      return;
    }

    beginActiveBrokerSessionTransition();
    try {
      const { clearAuthSessionTokens } = await import('../state/brokerSessionStorage');
      await clearAuthSessionTokens();
    } catch {
      // The epoch was already advanced and memory credentials were erased.
      // Secure-storage failures stay fail-closed and are handled by re-login.
    }
  }

  // Returns the current session capture or throws if no session is active
  private requireCapture(): ActiveBrokerSessionCapture {
    const capture = captureActiveBrokerSession();
    if (!capture) throw new Error(AUTH_SESSION_UNAVAILABLE_MESSAGE);
    return capture;
  }

  // Returns the current session capture only if `identity` is still the active session
  private requireCurrentCapture(
    identity: ActiveBrokerSessionIdentity,
  ): ActiveBrokerSessionCapture {
    this.assertCurrent(identity);
    const capture = captureActiveBrokerSession();
    if (!capture) throw new StaleBrokerSessionError();

    return capture;
  }

  // Throws `StaleBrokerSessionError` if `identity` is no longer the active broker session
  private assertCurrent(identity: ActiveBrokerSessionIdentity): void {
    if (!isActiveBrokerSessionCurrent(identity)) {
      throw new StaleBrokerSessionError();
    }
  }

  // Captures and verifies the current owner stamp for `identity`, or throws `StaleBrokerSessionError`
  private requireCurrentOwnerStamp(
    identity: ActiveBrokerSessionIdentity,
  ): ActiveBrokerSessionOwnerStamp {
    this.assertCurrent(identity);
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (
      !owner ||
      owner.brokerId !== identity.brokerId ||
      owner.accountLogin !== identity.accountLogin ||
      owner.sessionEpoch !== identity.sessionEpoch ||
      !isActiveBrokerSessionOwnerStampCurrent(owner)
    ) {
      throw new StaleBrokerSessionError();
    }

    return owner;
  }

  // Throws `StaleBrokerSessionError` if `owner` (including credential generation) is no longer current
  private assertOwnerCurrent(owner: ActiveBrokerSessionOwnerStamp): void {
    if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
      throw new StaleBrokerSessionError();
    }
  }

  // Adopts a refreshed credential lease into `ownership` after verifying its owner stamp is still current
  private adoptCredentialLease(
    ownership: RequestOwnership,
    identity: ActiveBrokerSessionIdentity,
    lease: CredentialLease,
  ): void {
    this.assertOwnerCurrent(lease.owner);
    const current = this.requireCurrentCapture(identity);
    if (current.credentials.accessToken !== lease.accessToken) {
      throw new StaleBrokerSessionError();
    }

    ownership.owner = lease.owner;
  }

  /**
   * A fetch can finish while its body is still being decoded. Bind all standard
   * body readers to the credential owner so legacy `apiClient(...).json()` call
   * sites cannot parse an old response after a session or credential rotation.
   */
  private bindResponseBodyReaders(
    response: Response,
    owner: ActiveBrokerSessionOwnerStamp,
  ): Response {
    return new Proxy(response, {
      get: (target, property) => {
        if (property === 'clone' && typeof target.clone === 'function') {
          return () => {
            this.assertOwnerCurrent(owner);
            const clone = target.clone();
            this.assertOwnerCurrent(owner);

            return this.bindResponseBodyReaders(clone, owner);
          };
        }

        const value = Reflect.get(target, property, target);
        if (GUARDED_RESPONSE_BODY_READERS.has(property) && typeof value === 'function') {
          return async (...args: unknown[]) => {
            this.assertOwnerCurrent(owner);
            try {
              const body = await Reflect.apply(value, target, args);
              this.assertOwnerCurrent(owner);
              return body;
            } catch (error) {
              this.assertOwnerCurrent(owner);
              throw error;
            }
          };
        }

        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  // Registers an AbortController for an in-flight request under the session's `cacheNamespace`
  private createInFlightRequest(
    capture: ActiveBrokerSessionCapture,
    callerSignal?: AbortSignal | null,
  ): InFlightRequest {
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort();
    if (callerSignal?.aborted) controller.abort();
    else callerSignal?.addEventListener('abort', abortFromCaller, { once: true });

    const namespace = capture.session.cacheNamespace;
    const requests = this.inFlight.get(namespace) ?? new Set<AbortController>();
    requests.add(controller);
    this.inFlight.set(namespace, requests);

    return {
      controller,
      removeCallerAbortListener: () => callerSignal?.removeEventListener('abort', abortFromCaller),
    };
  }

  // Removes a completed request's AbortController from the session's in-flight set
  private unregisterInFlight(namespace: string, controller: AbortController): void {
    const requests = this.inFlight.get(namespace);
    if (!requests) return;
    requests.delete(controller);
    if (requests.size === 0) this.inFlight.delete(namespace);
  }

}

// Process-wide singleton instance of BrokerAPI used by `apiClient` and realtime services
export const brokerApi = BrokerAPI.getInstance();
