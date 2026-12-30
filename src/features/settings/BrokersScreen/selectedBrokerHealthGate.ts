// =============================================================================
// FILE: src/features/settings/BrokersScreen/selectedBrokerHealthGate.ts
//
// WHAT THIS FILE DOES (in simple words):
// Runs a fast reachability check ("health gate") whenever a user taps a broker
// in the directory, making sure that broker's server is actually online before
// switching into its login flow. Also prevents rapid double-taps from starting
// two broker selections at the same time.
//
// HOW IT WORKS:
// - probeSelectedBrokerHealth calls the broker's `/health` endpoint (with a 3s
//   timeout and 1 retry on timeout), verifies sign-in availability, and caches
//   healthy results for 60 seconds (local dev loopback addresses pass immediately).
// - createSelectedBrokerHealthGate wraps the probe with a single-flight lock
//   (`pending`) shared across both the launch cover and the live BrokersScreen.
//
// WORDS USED:
// - Health gate: A quick yes/no check blocking navigation if a server is down.
// - Single-flight / serialize: Ensuring only one check runs at a time; extra
//   taps while a check is still running are safely ignored.
// - Loopback URL: Local developer addresses like localhost, 127.0.0.1, or
//   Android emulator's 10.0.2.2.
// =============================================================================

import { toBrokerServiceRoot } from '../../../api/brokerRouting';
import { timedFetch } from '../../../utils/apiLatency';
import { confirmBrokerSignInAvailability, type BrokerAvailabilityRequester } from '../../../api/brokerSignInAvailability';

export const SELECTED_BROKER_UNAVAILABLE_MESSAGE = 'Selected broker is unavailable';
export const SELECTED_BROKER_HEALTH_TIMEOUT_MS = 8_000;

export type SelectedBrokerHealthProbe = (serverUrl: string) => Promise<boolean>;

export type SelectedBrokerHealthGateRequest = Readonly<{
  serverUrl: string;
  onAvailable: () => void;
  onUnavailable: () => void;
}>;

export type SelectedBrokerHealthGateResult =
  | 'opened'
  | 'unavailable'
  | 'ignored';

export type SelectedBrokerHealthGate = Readonly<{
  isPending: () => boolean;
  run: (request: SelectedBrokerHealthGateRequest) => Promise<SelectedBrokerHealthGateResult>;
}>;

type SelectedBrokerHealthRequester = BrokerAvailabilityRequester;

/**
 * Builds only the health URL belonging to the selected directory record.
 * Health is always at the service root (`/health`), even when callers pass a
 * REST base that already includes `/api/v2`.
 */
export function buildSelectedBrokerHealthUrl(serverUrl: string): string {
  const serviceRoot = toBrokerServiceRoot(serverUrl);
  return serviceRoot ? `${serviceRoot}/health` : '';
}

const requestSelectedBrokerHealth: SelectedBrokerHealthRequester = (healthUrl) => (
  timedFetch(healthUrl, {
    method: 'GET',
    headers: { accept: 'application/json' },
  }, {
    label: healthUrl.endsWith('/broker/config') ? 'broker.selected.signInConfig' : 'broker.selected.health',
    method: 'GET',
    endpoint: healthUrl.endsWith('/broker/config') ? '/broker/config' : '/health',
    source: 'broker',
    timeoutMs: SELECTED_BROKER_HEALTH_TIMEOUT_MS,
  })
);

const isHealthProbeTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

const SELECTED_BROKER_HEALTH_CACHE_TTL_MS = 60_000;
const selectedBrokerHealthCache = new Map<string, number>();
const inFlightSelectedBrokerHealthProbes = new Map<string, Promise<boolean>>();

const isLoopbackHealthUrl = (healthUrl: string): boolean =>
  /^http:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2)(?::\d+)?\/health$/i.test(healthUrl);

/**
 * A bounded reachability check for the exact selected broker server. Like the
 * login probe (checkBrokerServerHealth), a timeout is retried once: the first
 * request after idle pays a cold DNS + TCP + TLS handshake and can exceed the
 * budget while the broker is healthy. An explicit degraded 503 can still open
 * sign-in when the same broker's public config confirms it is active. Other
 * HTTP failures and network errors remain unavailable.
 */
export async function probeSelectedBrokerHealth(
  serverUrl: string,
  requester: SelectedBrokerHealthRequester = requestSelectedBrokerHealth,
): Promise<boolean> {
  const healthUrl = buildSelectedBrokerHealthUrl(serverUrl);
  if (!healthUrl) return false;

  const isDefaultRequester = requester === requestSelectedBrokerHealth;
  if (isDefaultRequester) {
    if (isLoopbackHealthUrl(healthUrl)) {
      return true;
    }

    const cachedUntil = selectedBrokerHealthCache.get(healthUrl);
    if (cachedUntil && cachedUntil > Date.now()) {
      return true;
    }

    // Deduplicate concurrent health probes (e.g. background prewarm + press-in
    // warm + press-up gate) so tapping a broker joins the already-running probe
    // instead of paying a duplicate cold HTTPS round-trip.
    const existingProbe = inFlightSelectedBrokerHealthProbes.get(healthUrl);
    if (existingProbe) {
      return existingProbe;
    }
  }

  const executeProbe = async (): Promise<boolean> => {
    try {
      const response = await requester(healthUrl);
      const available = await confirmBrokerSignInAvailability(serverUrl, response, requester);
      if (isDefaultRequester) {
        if (available) {
          selectedBrokerHealthCache.set(healthUrl, Date.now() + SELECTED_BROKER_HEALTH_CACHE_TTL_MS);
        } else {
          // Never negative-cache transient unavailability so immediate retry/tap recovers cleanly.
          selectedBrokerHealthCache.delete(healthUrl);
        }
      }

      return available;
    } catch (firstError) {
      if (!isHealthProbeTimeout(firstError)) {
        if (isDefaultRequester) {
          selectedBrokerHealthCache.delete(healthUrl);
        }
        return false;
      }
    }

    try {
      const response = await requester(healthUrl);
      const available = await confirmBrokerSignInAvailability(serverUrl, response, requester);
      if (isDefaultRequester) {
        if (available) {
          selectedBrokerHealthCache.set(healthUrl, Date.now() + SELECTED_BROKER_HEALTH_CACHE_TTL_MS);
        } else {
          selectedBrokerHealthCache.delete(healthUrl);
        }
      }

      return available;
    } catch {
      if (isDefaultRequester) {
        selectedBrokerHealthCache.delete(healthUrl);
      }
      return false;
    }
  };

  if (!isDefaultRequester) {
    return executeProbe();
  }

  const probePromise = executeProbe().finally(() => {
    if (inFlightSelectedBrokerHealthProbes.get(healthUrl) === probePromise) {
      inFlightSelectedBrokerHealthProbes.delete(healthUrl);
    }
  });
  inFlightSelectedBrokerHealthProbes.set(healthUrl, probePromise);
  return probePromise;
}

/**
 * Serializes broker selection while health is pending. This prevents a double
 * tap (including one split across retained and mounted picker layers) from
 * opening Broker Detail twice.
 */
export function createSelectedBrokerHealthGate(
  probe: SelectedBrokerHealthProbe = probeSelectedBrokerHealth,
): SelectedBrokerHealthGate {
  let pending = false;

  return Object.freeze({
    isPending: () => pending,
    run: async (request) => {
      if (pending) return 'ignored';
      pending = true;

      try {
        let available = false;
        try {
          available = await probe(request.serverUrl);
        } catch {
          available = false;
        }

        if (!available) {
          request.onUnavailable();
          return 'unavailable';
        }

        request.onAvailable();

        return 'opened';
      } finally {
        pending = false;
      }
    },
  });
}

/** One gate is shared by all simultaneously mounted broker-picker layers. */
export const selectedBrokerHealthGate = createSelectedBrokerHealthGate();
