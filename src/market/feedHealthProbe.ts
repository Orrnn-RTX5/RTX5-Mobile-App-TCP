// ============================================================================
// FILE: src/market/feedHealthProbe.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Implements the on-demand HTTP probe for `/ws/feed/status` (Backend Contract v3,
//   Section 5.2):
//     1. `normalizeFeedStatusVerdict(payload, observedAt)`: Classifies a raw
//        status JSON response into `'healthy'`, `'degraded'`, or `'down'` using
//        only `symbols_fresh` and `providers[].connected`.
//     2. `probeActiveFeedHealth(expectedOwner)`: Performs a single GET request
//        (bounded by a 10-second timeout) to the active session's `feedStatusUrl`,
//        validates that the broker session owner stamp has not changed while
//        the request was in flight, and reports the diagnostic verdict to
//        `feedHealthRuntime`.
//     3. `cancelActiveFeedHealthProbe()`: Aborts any in-flight status probe
//        when the app backgrounds or the session disconnects.
// ============================================================================

/**
 * On-demand `/ws/feed/status` probe (Backend Contract v3, section 5.2).
 *
 * - The endpoint needs no credentials and reads no query parameters, so the
 *   exact `feed_status_https_url` is requested as-is.
 * - It is called only on demand (diagnostics, or after 60 s of socket silence)
 *   with a 10 s timeout; there is no background polling.
 * - Health rule: healthy = symbols_fresh > 0 and a provider connected;
 *   degraded = symbols_fresh == 0 while a provider is connected;
 *   down = no provider connected and symbols_fresh == 0.
 *   `status`, `upstream_connected`, `auth_accepted` and `market_available`
 *   are ignored (Orrnn reports upstream_disconnected while ticks flow).
 * - The verdict is diagnostic only. Live ticks win and the socket is never
 *   stopped because of it.
 */
// Active broker session capture and owner-stamp fencing helpers to prevent stale cross-session status writes.
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionOwnerStampCurrent,
  type ActiveBrokerSessionOwnerStamp,
} from '../state/activeBrokerSession';

// Latency-instrumented fetch wrapper with built-in timeout support.
import { timedFetch } from '../utils/apiLatency';

// Runtime dispatcher that records a normalized `/ws/feed/status` reading in `feedHealthRuntime`.
import { reportFeedServerStatus } from './feedHealthRuntime';

// Types representing a normalized server status reading and its 3-way verdict.
import type {
  FeedServerStatus,
  FeedServerVerdict,
} from './feedHealthState';

// Maximum time (10,000 ms = 10 seconds) allowed for a single `/ws/feed/status` HTTP probe.
export const FEED_STATUS_PROBE_TIMEOUT_MS = 10_000;

// Narrowing helper: returns `value` as a plain key-value object if it is a non-null, non-array object, else `null`.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

// Returns a trimmed string if `value` is a string, or `''` otherwise.
const cleanString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

// Parses `value` into a non-negative integer (`>= 0`), or returns `null` if invalid/negative.
const nonNegativeInteger = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
};

// Extracts all valid object rows from `record.providers`, or returns an empty array `[]`.
const readProviders = (record: Record<string, unknown>): Record<string, unknown>[] =>
  Array.isArray(record.providers)
    ? record.providers.map(asRecord).filter((provider): provider is Record<string, unknown> => Boolean(provider))
    : [];

/**
 * Classify one `/ws/feed/status` payload under the v3 rule. Returns null for a
 * payload that carries neither `symbols_fresh` nor `providers`.
 */
// Pure classifier that converts raw `/ws/feed/status` JSON and `observedAt` into a frozen `FeedServerStatus` or `null`.
export const normalizeFeedStatusVerdict = (
  // Raw parsed JSON body from `/ws/feed/status`.
  payload: unknown,

  // Wall-clock timestamp (ms) when the status reading was observed.
  observedAt: number,
): FeedServerStatus | null => {
  // Ensure `payload` is a plain object and `observedAt` is a positive finite timestamp.
  const record = asRecord(payload);
  if (!record || !Number.isFinite(observedAt) || observedAt <= 0) return null;

  // Read the `providers` array and `symbols_fresh` (or camelCase `symbolsFresh`) count.
  const providers = readProviders(record);
  const symbolsFresh = nonNegativeInteger(record.symbols_fresh ?? record.symbolsFresh);

  // Reject payloads that contain neither `symbols_fresh` nor any `providers` entries.
  if (symbolsFresh === null && providers.length === 0) return null;

  // Check if at least one provider entry explicitly reports `connected: true`.
  const providerConnected = providers.some((provider) => provider.connected === true);

  // Check if at least one symbol is currently fresh (`symbols_fresh > 0`).
  const hasFreshSymbols = (symbolsFresh ?? 0) > 0;

  // Determine the 3-way verdict (`healthy`, `down`, or `degraded`).
  let verdict: FeedServerVerdict;
  if (hasFreshSymbols && providerConnected) {
    // Both fresh symbols and a connected provider -> `'healthy'`.
    verdict = 'healthy';
  } else if (!hasFreshSymbols && !providerConnected) {
    // Zero fresh symbols and no connected provider -> `'down'`.
    verdict = 'down';
  } else {
    // symbols_fresh == 0 with a connected provider, or fresh symbols while no
    // provider row reports connected: data is not trustworthy either way.
    verdict = 'degraded';
  }

  // Return the immutable normalized server status reading.
  return Object.freeze({ observedAt, verdict, symbolsFresh, providerConnected });
};

// Holds the `AbortController` for the currently running probe so overlapping or cancelled probes abort cleanly.
let activeProbeController: AbortController | null = null;

/**
 * One bounded on-demand probe of the exact active `feed_status_https_url`.
 * Resolves the classified verdict (or null on failure) and records it in the
 * health runtime. It never touches the quote socket.
 */
// Executes one on-demand HTTP GET against the active session's `feedStatusUrl`.
export const probeActiveFeedHealth = async (
  // Optional owner stamp captured by the caller to verify session continuity before starting.
  expectedOwner?: ActiveBrokerSessionOwnerStamp,
): Promise<FeedServerStatus | null> => {
  // Snapshot the active broker session and its credential/epoch owner stamp.
  const capture = captureActiveBrokerSession();
  const owner = captureActiveBrokerSessionOwnerStamp();

  // If no session is signed in, do not probe.
  if (!capture || !owner) return null;

  // Read the exact `feedStatusUrl` from the active session.
  const statusUrl = cleanString(capture.session.feedStatusUrl);

  // If the broker session has no status URL configured, exit early.
  if (!statusUrl) return null;

  // Derive the `{ brokerId, accountLogin, sessionEpoch }` identity for reporting the result.
  const identity = getActiveBrokerSessionIdentity(capture.session);

  // If the caller supplied an `expectedOwner` and any field no longer matches the current session, abort.
  if (
    expectedOwner &&
    (
      expectedOwner.brokerId !== owner.brokerId ||
      expectedOwner.accountLogin !== owner.accountLogin ||
      expectedOwner.sessionEpoch !== owner.sessionEpoch ||
      expectedOwner.credentialGeneration !== owner.credentialGeneration ||
      expectedOwner.credentialIdentity !== owner.credentialIdentity
    )
  ) {
    return null;
  }

  // Cancel any earlier in-flight probe before starting this new one.
  activeProbeController?.abort();

  // Create a fresh `AbortController` for this request.
  const controller = new AbortController();
  activeProbeController = controller;
  try {
    // Issue the GET request to `statusUrl` with a 10-second timeout and latency tracking.
    const response = await timedFetch(statusUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'Cache-Control': 'no-store',
      },
      signal: controller.signal,
    }, {
      label: 'market.feedHealth',
      method: 'GET',
      endpoint: '/ws/feed/status',
      source: 'marketHealth',
      timeoutMs: FEED_STATUS_PROBE_TIMEOUT_MS,
    });

    // Discard non-2xx responses or responses that arrived after the session owner changed.
    if (!response.ok || !isActiveBrokerSessionOwnerStampCurrent(owner)) return null;

    // Parse the JSON body and classify the status reading at `Date.now()`.
    const verdict = normalizeFeedStatusVerdict(await response.json(), Date.now());

    // Discard unrecognizable payloads or payloads whose session changed during JSON parsing.
    if (!verdict || !isActiveBrokerSessionOwnerStampCurrent(owner)) return null;

    // Record the validated diagnostic verdict in `feedHealthRuntime`.
    reportFeedServerStatus(identity, verdict);

    return verdict;
  } catch {
    // Network errors, timeouts, or aborts resolve quietly to `null`.
    return null;
  } finally {
    // Clear `activeProbeController` if it still points to this request's controller.
    if (activeProbeController === controller) activeProbeController = null;
  }
};

// Aborts any currently in-flight `/ws/feed/status` HTTP request and clears the controller reference.
export const cancelActiveFeedHealthProbe = (): void => {
  activeProbeController?.abort();
  activeProbeController = null;
};
