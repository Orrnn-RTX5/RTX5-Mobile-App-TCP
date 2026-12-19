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
//   `http://127.0.0.1:18404/api/tcp-client/status` for up to ~1200ms resolves
//   in ~2-50ms once the listener rebinds, and returns in 0ms for any remote
//   (non-loopback) URL.
//
//   SIGPIPE hardening (`RTX5-MOBILE-P` / `RTX5-MOBILE-N` / `RTX5-MOBILE-H` /
//   `RTX5-MOBILE-C`): concurrent callers coalesce onto ONE probe loop, the
//   in-flight probe fetch AND retry sleep abort instantly when the timed-fetch
//   lifecycle suspends/quiesces, iOS `inactive`/`background` AppState skips
//   probing entirely, and the default poll cadence (80ms, progressive backoff
//   to 120ms/200ms once the listener answers `{ connected: false }`) never
//   hammers the loopback socket at 30 Hz while the app is being suspended.
// ============================================================================

import {
  applyIosLoopbackConnectionCloseHeader,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
} from './apiLatency';

const LOOPBACK_BRIDGE_READY_PROBE_URL = 'http://127.0.0.1:18404/api/tcp-client/status';
const LOOPBACK_BRIDGE_URL_PATTERN = /^(?:https?|wss?):\/\/127\.0\.0\.1:18404(?:\/|\?|$)/i;

const DEFAULT_MAX_WAIT_MS = 1200;
const DEFAULT_POLL_INTERVAL_MS = 80;
const DEFAULT_PROBE_TIMEOUT_MS = 150;
const DISCONNECTED_FIRST_BACKOFF_MS = 120;
const DISCONNECTED_STEADY_BACKOFF_MS = 200;
const DISCONNECTED_EXTENDED_BACKOFF_MS = 450;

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

// ----------------------------------------------------------------------------
// iOS AppState guard (lazy `react-native` require, pure-Node safe)
// ----------------------------------------------------------------------------

type ReactNativeRuntimeShape = {
  Platform?: { OS?: unknown };
  AppState?: { currentState?: unknown };
};

let cachedReactNativeRuntime: ReactNativeRuntimeShape | null | undefined;
let reactNativeRuntimeResolved = false;

function getReactNativeRuntime(): ReactNativeRuntimeShape | null {
  if (reactNativeRuntimeResolved) {
    return cachedReactNativeRuntime ?? null;
  }
  reactNativeRuntimeResolved = true;
  try {
    // Lazy require keeps this module pure-Node-safe for unit tests (where
    // `react-native` throws on Flow syntax) while resolving the real runtime
    // in React Native / Metro bundles, mirroring `apiLatency.ts`.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as ReactNativeRuntimeShape | null;
    cachedReactNativeRuntime = rn ?? null;
  } catch {
    cachedReactNativeRuntime = null;
  }
  return cachedReactNativeRuntime;
}

/**
 * Returns `true` only on a real iOS runtime whose AppState is not `'active'`
 * (`'inactive'` during the swipe-home / Face ID / banner window, or
 * `'background'`). Never true in Node test runs where `react-native` is
 * absent or AppState is unavailable, so unit tests stay deterministic.
 */
export function isIosAppStateNotActive(): boolean {
  try {
    const rn = getReactNativeRuntime();
    if (!rn || rn.Platform?.OS !== 'ios') {
      return false;
    }
    const currentState = rn.AppState?.currentState;
    return typeof currentState === 'string' && currentState !== 'active';
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------------------
// Single-flight probe tracking + lifecycle abort
// ----------------------------------------------------------------------------

type ActiveProbeRecord = {
  controller: AbortController | null;
  wakeSleep: (() => void) | null;
  aborted: boolean;
};

const activeProbeRecords = new Set<ActiveProbeRecord>();
let coalescibleProbePromise: Promise<void> | null = null;
let lifecycleSubscriptionInstalled = false;

/**
 * Aborts every in-flight `/api/tcp-client/status` probe fetch and wakes any
 * pending retry sleep immediately, returning how many probe loops were
 * aborted. Called from the timed-fetch lifecycle subscription (suspend /
 * OTA quiesce) and directly from iOS `inactive` handlers in `app/_layout.tsx`
 * and `AppProviders.tsx` so no loopback probe socket survives into iOS
 * suspension (`RTX5-MOBILE-P` / `RTX5-MOBILE-N`).
 */
export function abortInFlightLoopbackBridgeReadyProbe(): number {
  let abortedCount = 0;
  for (const record of Array.from(activeProbeRecords)) {
    if (record.aborted) {
      continue;
    }
    record.aborted = true;
    abortedCount += 1;
    try {
      record.controller?.abort();
    } catch {
      // Ignore abort listener errors during lifecycle teardown.
    }
    try {
      record.wakeSleep?.();
    } catch {
      // Ignore sleep-wake errors during lifecycle teardown.
    }
  }
  return abortedCount;
}

function ensureTimedFetchLifecycleSubscription(): void {
  if (lifecycleSubscriptionInstalled) {
    return;
  }
  lifecycleSubscriptionInstalled = true;
  subscribeTimedFetchLifecycle(() => {
    if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
      abortInFlightLoopbackBridgeReadyProbe();
    }
  });
}

/**
 * Parses `/api/tcp-client/status` JSON when present to detect whether the local
 * listener is up while the upstream Binary TCP mux tunnel is still redialing
 * (`{ "connected": false }`). Non-JSON or unreadable responses fail open so we
 * never hang when the listener is reachable.
 */
async function isBridgeTunnelExplicitlyDisconnected(response: Response): Promise<boolean> {
  try {
    let parsed: unknown = null;
    if (typeof response.json === 'function') {
      parsed = await response.json();
    } else if (typeof response.text === 'function') {
      const raw = await response.text();
      parsed = raw ? JSON.parse(raw) : null;
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return (parsed as { connected?: unknown }).connected === false;
    }
  } catch {
    // Non-JSON or body-less test response: treat listener reachability as ready.
  }
  return false;
}

type ResolvedProbeOptions = {
  maxWaitMs: number;
  pollIntervalMs: number;
  hasExplicitPollInterval: boolean;
  probeTimeoutMs: number;
  shouldContinue?: () => boolean;
};

function shouldProbeLoopStop(record: ActiveProbeRecord, options: ResolvedProbeOptions): boolean {
  return (
    record.aborted ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced() ||
    isIosAppStateNotActive() ||
    (options.shouldContinue !== undefined && !options.shouldContinue())
  );
}

function abortableSleep(record: ActiveProbeRecord, delayMs: number): Promise<void> {
  if (delayMs <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolveSleep) => {
    const timer = setTimeout(() => {
      if (record.wakeSleep === wake) {
        record.wakeSleep = null;
      }
      resolveSleep();
    }, delayMs);
    const wake = (): void => {
      clearTimeout(timer);
      if (record.wakeSleep === wake) {
        record.wakeSleep = null;
      }
      resolveSleep();
    };
    record.wakeSleep = wake;
  });
}

async function runProbeLoop(record: ActiveProbeRecord, options: ResolvedProbeOptions): Promise<void> {
  const deadline = Date.now() + options.maxWaitMs;
  let disconnectedStreak = 0;

  while (Date.now() < deadline) {
    if (shouldProbeLoopStop(record, options)) {
      return;
    }

    const remainingBeforeProbe = deadline - Date.now();
    if (remainingBeforeProbe <= 0) {
      return;
    }

    const clampedProbeTimeoutMs = Math.min(
      options.probeTimeoutMs,
      Math.max(25, remainingBeforeProbe),
    );

    let tunnelDisconnected = false;
    let probeTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const controller =
        typeof AbortController === 'function' ? new AbortController() : undefined;
      if (controller) {
        record.controller = controller;
        probeTimer = setTimeout(() => {
          try {
            controller.abort();
          } catch {
            // Ignore timeout abort errors on already-settled sockets.
          }
        }, clampedProbeTimeoutMs);
      }
      const probeInit = applyIosLoopbackConnectionCloseHeader(LOOPBACK_BRIDGE_READY_PROBE_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      const response = await fetch(LOOPBACK_BRIDGE_READY_PROBE_URL, probeInit);
      if (response && response.status > 0) {
        tunnelDisconnected = await isBridgeTunnelExplicitlyDisconnected(response);
        if (!tunnelDisconnected) {
          return;
        }
      }
    } catch {
      // Listener still binding, probe timed out, or lifecycle aborted the
      // fetch; the stop checks below decide whether to retry or exit.
    } finally {
      if (probeTimer !== undefined) {
        clearTimeout(probeTimer);
        probeTimer = undefined;
      }
      record.controller = null;
    }

    if (shouldProbeLoopStop(record, options)) {
      return;
    }

    const remainingAfterProbe = deadline - Date.now();
    if (remainingAfterProbe <= 0) {
      return;
    }

    let sleepMs: number;
    if (tunnelDisconnected) {
      disconnectedStreak += 1;
      // Listener is alive but its upstream tunnel is redialing: back off
      // progressively instead of hammering at the raw poll cadence. An
      // explicit caller `pollIntervalMs` is always honored exactly.
      sleepMs = options.hasExplicitPollInterval
        ? options.pollIntervalMs
        : disconnectedStreak === 1
          ? Math.max(options.pollIntervalMs, DISCONNECTED_FIRST_BACKOFF_MS)
          : disconnectedStreak === 2
            ? DISCONNECTED_STEADY_BACKOFF_MS
            : DISCONNECTED_EXTENDED_BACKOFF_MS;
    } else {
      sleepMs = options.pollIntervalMs;
    }

    await abortableSleep(record, Math.min(sleepMs, remainingAfterProbe));
  }
}

/**
 * Waits briefly for the embedded loopback bridge (`127.0.0.1:18404`) to accept
 * connections AND re-establish its upstream Binary TCP mux tunnel after OS
 * resume. Returns immediately (`0ms`) for non-loopback URLs, runtimes without
 * `fetch`, background/OTA-quiesced lifecycle states, and iOS while AppState
 * is not `'active'`.
 *
 * Concurrent default-timing callers coalesce onto a single probe loop
 * (single-flight) instead of multiplying parallel probe storms; callers with
 * explicit custom timing options always run their own loop honoring those
 * exact options.
 */
export async function waitForLoopbackBridgeReady(
  apiBaseOrUrl: string,
  options?: WaitForLoopbackBridgeReadyOptions,
): Promise<void> {
  if (
    !isLoopbackBridgeUrl(apiBaseOrUrl) ||
    typeof fetch !== 'function' ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced() ||
    isIosAppStateNotActive()
  ) {
    return;
  }

  const shouldContinue = options?.shouldContinue;
  if (shouldContinue && !shouldContinue()) {
    return;
  }

  ensureTimedFetchLifecycleSubscription();

  const resolved: ResolvedProbeOptions = {
    maxWaitMs: Math.max(0, options?.maxWaitMs ?? DEFAULT_MAX_WAIT_MS),
    pollIntervalMs: Math.max(1, options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS),
    hasExplicitPollInterval: options?.pollIntervalMs !== undefined,
    probeTimeoutMs: Math.max(25, options?.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS),
    shouldContinue,
  };

  const isDefaultTiming =
    options?.maxWaitMs === undefined &&
    options?.pollIntervalMs === undefined &&
    options?.probeTimeoutMs === undefined;

  // Single-flight coalescing: join the already-running default probe loop
  // instead of starting a parallel 30 Hz storm. The joined caller still
  // re-checks its own `shouldContinue` after the shared wait resolves
  // (all WebSocket callers already do this before dialing).
  if (isDefaultTiming && coalescibleProbePromise) {
    return coalescibleProbePromise;
  }

  const record: ActiveProbeRecord = { controller: null, wakeSleep: null, aborted: false };
  activeProbeRecords.add(record);
  const promise = runProbeLoop(record, resolved).finally(() => {
    activeProbeRecords.delete(record);
    if (coalescibleProbePromise === promise) {
      coalescibleProbePromise = null;
    }
  });
  if (isDefaultTiming) {
    coalescibleProbePromise = promise;
  }
  return promise;
}
