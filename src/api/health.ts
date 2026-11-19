// ============================================================================
// FILE: src/api/health.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module checks the active broker session's live market-feed status
// endpoint (`capture.session.feedStatusUrl`) while verifying that the active
// broker session has not changed while the health probe is in flight.
//
// HOW THIS WORKS IN THE UI:
//   - Connection Status / Feed Health Monitoring:
//     Used by feed health monitors (`useHealth`) to verify whether the active
//     broker's quote stream service is healthy and responsive, updating live
//     connection status indicators in the UI.
// ============================================================================

/**
 * Active broker market-feed health service.
 *
 * The URL is supplied by the validated session manifest; this module never
 * derives `/health` or falls back to a global gateway.
 */

// Import active broker session capture and session-isolation verification helpers
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
} from '../state/activeBrokerSession';

// Import latency-instrumented fetch wrapper
import { timedFetch } from '../utils/apiLatency';

/** Broker-specific response from the exact feedStatusUrl. */
export interface HealthResponse {
  // Operational status string (e.g., 'ok', 'healthy')
  status: string;

  // Optional server timestamp
  timestamp?: number;

  // Optional service version string
  version?: string;

  // Additional broker-specific status fields
  [key: string]: unknown;
}

/**
 * Checks the active broker's configured market-feed status endpoint.
 */
export async function getHealth(): Promise<HealthResponse> {
  // Atomically capture the currently active broker session
  const capture = captureActiveBrokerSession();
  if (!capture) {
    throw new Error('No active broker session is available for the health check.');
  }

  // Extract the session identity (brokerId, accountLogin, sessionEpoch)
  const identity = getActiveBrokerSessionIdentity(capture.session);

  // Read the validated `feedStatusUrl` from the session manifest
  const statusUrl = capture.session.feedStatusUrl;

  // Execute a GET request to `statusUrl` with latency telemetry
  const response = await timedFetch(statusUrl, {
    headers: { accept: 'application/json' },
  }, {
    label: 'health.broker',
    method: 'GET',
    endpoint: new URL(statusUrl).pathname,
    source: 'broker',
  });

  // Reject if the user switched accounts or logged out while the request was in flight
  if (!isActiveBrokerSessionCurrent(identity)) {
    throw new Error('Broker session changed during the health check.');
  }

  // Reject on non-2xx HTTP status codes
  if (!response.ok) {
    throw new Error(`Gateway unhealthy: HTTP ${response.status}`);
  }

  // Parse the JSON health response body
  const body = await response.json() as HealthResponse;

  // Verify the session is still current after decoding the JSON body
  if (!isActiveBrokerSessionCurrent(identity)) {
    throw new Error('Broker session changed while reading the health response.');
  }

  return body;
}
