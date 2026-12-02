// ============================================================================
// FILE: src/api/brokerSignInAvailability.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module determines whether a broker server can accept sign-ins when its
// `/health` probe returns `503 Service Unavailable` with `{ status: 'degraded' }`
// (which happens when individual trading accounts are fenced on the backend
// while the broker itself is still online and serving healthy accounts).
//
// HOW THIS WORKS IN THE UI:
//   - Brokers Screen (`probeSelectedBrokerHealth`) & Login / Account Switch
//     (`checkBrokerServerHealth`):
//     Prevents the UI from falsely showing "Selected broker is unavailable"
//     when a user tries to log in to an active broker whose aggregate `/health`
//     is degraded by unrelated fenced accounts.
// ============================================================================

// Import helper that maps a broker service root URL to its `{root}/api/v2` REST base
import { ensureBrokerRestApiBase } from './brokerRouting';

// Minimal Response interface required by `confirmBrokerSignInAvailability`
export type BrokerAvailabilityResponse = Pick<Response, 'ok'> & Partial<Pick<Response, 'status' | 'json'>>;

// Function signature used to fetch `{apiBase}/broker/config` during degraded health verification
export type BrokerAvailabilityRequester = (url: string) => Promise<BrokerAvailabilityResponse>;

/**
 * Aggregate trading health can be degraded by individual fenced accounts while
 * the broker still accepts sign-in. Confirm its active public configuration on
 * the same approved server; account/trade requests retain their own checks.
 */
export async function confirmBrokerSignInAvailability(
  serverUrl: string,
  health: BrokerAvailabilityResponse,
  request: BrokerAvailabilityRequester,
): Promise<boolean> {
  // Fast path: if `/health` returned 2xx OK, the broker is immediately available
  if (health.ok) return true;

  // Only HTTP 503 with a JSON body can qualify for the degraded-but-active check
  if (health.status !== 503 || !health.json) return false;
  try {
    // Parse `/health` JSON body and require `status === 'degraded'`
    const status = await health.json();
    if (status?.status !== 'degraded') return false;

    // Derive the validated `{server_url}/api/v2` REST base on the same host
    const apiBase = ensureBrokerRestApiBase(serverUrl);
    if (!apiBase) return false;

    // Query `{apiBase}/broker/config` to confirm the broker tenant itself is active
    const response = await request(`${apiBase}/broker/config`);
    if (!response.ok || !response.json) return false;
    const payload = await response.json();
    const config = payload?.data ?? payload;

    // Confirm the broker has `status === 'active'`, valid identity, and no explicit disable flags.
    // Note: unauthenticated `GET /api/v2/broker/config` (`netting_demo_signup_tcp.go:1086-1107`)
    // omits `broker_id` while returning `broker_name` / `server_name`. Reject explicit empty `broker_id`,
    // and accept non-empty `broker_name`/`server_name` when `broker_id` is omitted.
    const hasExplicitBrokerId = config?.broker_id !== undefined;
    const hasValidIdentity = hasExplicitBrokerId
      ? typeof config.broker_id === 'string' && config.broker_id.trim().length > 0
      : (typeof config?.broker_name === 'string' && config.broker_name.trim().length > 0) ||
        (typeof config?.server_name === 'string' && config.server_name.trim().length > 0);

    return config?.status === 'active'
      && hasValidIdentity
      && config.enabled !== false && config.active !== false && config.license_active !== false;
  } catch {
    // Any network or JSON parse error fails closed
    return false;
  }
}
