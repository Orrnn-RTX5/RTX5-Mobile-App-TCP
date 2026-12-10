// ============================================================================
// FILE: src/utils/loopbackBridgeReady.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a bounded, pure-Node-safe readiness wait for the embedded mobile
//   loopback bridge (`127.0.0.1:18404`) when resuming from OS background.
//   After iOS/Android suspends the Go bridge listener, dialing WebSockets or
//   HTTP endpoints immediately can race `EnsureMobileBridgeActive()` and hit
//   `ECONNREFUSED`, triggering multi-second reconnect backoff. Polling
//   `http://127.0.0.1:18404/api/tcp-client/status` for up to ~500ms resolves
//   in ~2-50ms once the listener rebinds, and returns in 0ms for any remote
//   (non-loopback) URL.
// ============================================================================

import {
  applyIosLoopbackConnectionCloseHeader,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from './apiLatency';

const LOOPBACK_BRIDGE_READY_PROBE_URL = 'http://127.0.0.1:18404/api/tcp-client/status';
const LOOPBACK_BRIDGE_URL_PATTERN = /^(?:https?|wss?):\/\/127\.0\.0\.1:18404(?:\/|\?|$)/i;

const DEFAULT_MAX_WAIT_MS = 500;
const DEFAULT_POLL_INTERVAL_MS = 25;
const DEFAULT_PROBE_TIMEOUT_MS = 150;

export interface WaitForLoopbackBridgeReadyOptions {
  maxWaitMs?: number;
  pollIntervalMs?: number;
  probeTimeoutMs?: number;
  shouldContinue?: () => boolean;
}

/**
 * Returns `true` when `url` targets the embedded mobile loopback bridge
 * (`http(s)://127.0.0.1:18404` or `ws(s)://127.0.0.1:18404`).
 */
export function isLoopbackBridgeUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && LOOPBACK_BRIDGE_URL_PATTERN.test(url.trim());
}

/**
 * Waits briefly for the embedded loopback bridge (`127.0.0.1:18404`) to accept
 * connections after OS resume. Returns immediately (`0ms`) for non-loopback
 * URLs or runtimes without `fetch`.
 */
export async function waitForLoopbackBridgeReady(
  apiBaseOrUrl: string,
  options?: WaitForLoopbackBridgeReadyOptions,
): Promise<void> {
  if (
    !isLoopbackBridgeUrl(apiBaseOrUrl) ||
    typeof fetch !== 'function' ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced()
  ) {
    return;
  }

  const maxWaitMs = Math.max(0, options?.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);
  const pollIntervalMs = Math.max(1, options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
  const probeTimeoutMs = Math.max(25, options?.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
  const shouldContinue = options?.shouldContinue;

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (
      isTimedFetchBackgroundSuspended() ||
      isTimedFetchOtaReloadQuiesced() ||
      (shouldContinue && !shouldContinue())
    ) {
      return;
    }

    const remainingBeforeProbe = deadline - Date.now();
    if (remainingBeforeProbe <= 0) {
      return;
    }

    const clampedProbeTimeoutMs = Math.min(
      probeTimeoutMs,
      Math.max(25, remainingBeforeProbe),
    );

    let probeTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const controller =
        typeof AbortController === 'function' ? new AbortController() : undefined;
      if (controller) {
        probeTimer = setTimeout(() => controller.abort(), clampedProbeTimeoutMs);
      }
      const probeInit = applyIosLoopbackConnectionCloseHeader(LOOPBACK_BRIDGE_READY_PROBE_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      const response = await fetch(LOOPBACK_BRIDGE_READY_PROBE_URL, probeInit);
      if (probeTimer !== undefined) {
        clearTimeout(probeTimer);
        probeTimer = undefined;
      }
      if (response && response.status > 0) {
        return;
      }
    } catch {
      if (probeTimer !== undefined) {
        clearTimeout(probeTimer);
        probeTimer = undefined;
      }
    }

    if (shouldContinue && !shouldContinue()) {
      return;
    }

    const remainingAfterProbe = deadline - Date.now();
    if (remainingAfterProbe <= 0) {
      return;
    }

    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(pollIntervalMs, remainingAfterProbe)),
    );
  }
}
