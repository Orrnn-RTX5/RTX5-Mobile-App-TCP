// ============================================================================
// FILE: src/utils/apiLatency.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   This file wraps all REST HTTP requests (`timedFetch`), enforces a default
//   7-second client timeout via `AbortController` + `Promise.race`, sanitizes
//   endpoints and error strings to strip secrets/logins, and records a bounded
//   in-memory ring buffer of the 120 most recent API latency samples.
//   Note: This is a networking and telemetry utility and does not directly
//   render UI components (though its timeouts prevent UI spinners from hanging
//   indefinitely).
// ============================================================================

// Categories identifying which subsystem initiated an API call.
export type ApiLatencySource =
  | 'apiClient'
  | 'auth'
  | 'publicDemo'
  | 'register'
  | 'broker'
  | 'brokerDirectory'
  | 'trade'
  | 'candles'
  | 'positions'
  | 'marketHealth'
  | 'unknown';

// Shape of a single recorded API latency sample stored in the in-memory ring buffer.
export type ApiLatencySample = {
  id: string;
  label: string;
  method: string;
  endpoint: string;
  status: number | null;
  ok: boolean;
  durationMs: number;
  source: ApiLatencySource;
  recordedAtIso: string;
  error?: string;
};

// Input parameters accepted by `recordApiLatency`.
type ApiLatencyInput = {
  label: string;
  method?: string;
  endpoint?: string;
  source?: ApiLatencySource;
  status?: number | null;
  ok?: boolean;
  durationMs: number;
  error?: unknown;
};

// Metadata passed alongside `timedFetch` to label and configure request timeouts.
type TimedFetchMeta = {
  label: string;
  method?: string;
  endpoint?: string;
  source?: ApiLatencySource;
  timeoutMs?: number;
};

// Maximum number of latency samples retained in memory.
const API_LATENCY_SAMPLE_LIMIT = 120;

// Threshold (1000ms) above which a request is classified as 'warn' in dev logs.
const API_LATENCY_WARN_MS = 1000;

// Threshold (3000ms) above which a request is classified as 'slow' in dev logs.
const API_LATENCY_SLOW_MS = 3000;

// Default frontend HTTP timeout (7000ms unless overridden by `EXPO_PUBLIC_API_FETCH_TIMEOUT_MS`, minimum 1000ms).
export const API_FETCH_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.EXPO_PUBLIC_API_FETCH_TIMEOUT_MS) || 7000,
);

// Opt-in flag to also log fast ('ok') API responses in Metro when `EXPO_PUBLIC_DEBUG_API_LATENCY === 'true'`.
const API_LATENCY_LOG_OK_RESPONSES =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_API_LATENCY === 'true';

// In-memory ring buffer holding the newest latency samples first.
let samples: ApiLatencySample[] = [];

// Tracks every currently in-flight `timedFetch` controller so background suspension
// and pre-OTA reload quiesce can tear down all native HTTP tasks (including `timeoutMs: 0`
// candle loads and direct `timedFetch` callers outside `brokerApi`) cleanly.
type TrackedTimedFetchEntry = {
  controller: AbortController;
  source: ApiLatencySource;
};
const activeTimedFetches = new Set<TrackedTimedFetchEntry>();

// Lifecycle gates preventing post-background read leaks (`RTX5-MOBILE-6` / `RTX5-MOBILE-3`)
// and preventing new native `ExpoFetchModule` JSI HostObjects during OTA reload (`RTX5-MOBILE-4`).
let timedFetchBackgroundSuspended = false;
let timedFetchOtaReloadQuiesced = false;

const createLifecycleAbortError = (message: string): Error => {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
};

/** Marks whether the native app is currently suspended in OS background. */
export function setTimedFetchBackgroundSuspended(suspended: boolean): void {
  timedFetchBackgroundSuspended = suspended;
}

/** Returns true while the native app is suspended in OS background. */
export function isTimedFetchBackgroundSuspended(): boolean {
  return timedFetchBackgroundSuspended;
}

/** Marks whether an OTA `Updates.reloadAsync()` quiesce is actively tearing down the JS runtime. */
export function setTimedFetchOtaReloadQuiesced(quiesced: boolean): void {
  timedFetchOtaReloadQuiesced = quiesced;
}

/** Returns true while an OTA reload quiesce is active. */
export function isTimedFetchOtaReloadQuiesced(): boolean {
  return timedFetchOtaReloadQuiesced;
}

/** Returns true when an error came from an intentional AbortController / lifecycle suspension. */
export function isAbortOrLifecycleSuspensionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; message?: unknown };
  if (record.name === 'AbortError') return true;
  if (typeof record.message === 'string') {
    return (
      record.message.includes('suspended in background') ||
      record.message.includes('OTA update reload in progress')
    );
  }
  return false;
}

/**
 * Aborts all currently tracked in-flight `timedFetch` requests (optionally excluding
 * specific sources such as `'auth'`), returning the number of controllers aborted.
 */
export function abortAllInFlightTimedFetches(options?: {
  excludeSources?: readonly ApiLatencySource[];
}): number {
  const excluded = options?.excludeSources ? new Set(options.excludeSources) : null;
  let abortedCount = 0;
  for (const entry of Array.from(activeTimedFetches)) {
    if (excluded?.has(entry.source)) {
      continue;
    }
    abortedCount += 1;
    try {
      entry.controller.abort();
    } catch {
      // Ignore abort listener errors during bulk teardown.
    }
  }
  return abortedCount;
}

// Returns a high-resolution monotonic timestamp in milliseconds.
export const getApiLatencyNow = () =>
  typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();

// Generates a unique sample ID combining wall-clock time and a random base-36 suffix.
const createSampleId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Slow-API monitor rule (dev builds only, never production):
 * - >= API_LATENCY_SLOW_MS (3s, includes timeouts): slow severity;
 * - >= API_LATENCY_WARN_MS (1s): console.log to Metro only;
 * - faster: silent unless EXPO_PUBLIC_DEBUG_API_LATENCY=true (console.log).
 * Fast failures (offline, 4xx) are expected and handled by callers, so they
 * never warn here.
 */
const shouldLogApiLatency = (severity: 'ok' | 'warn' | 'slow') =>
  typeof __DEV__ !== 'undefined' &&
  __DEV__ &&
  (severity !== 'ok' || API_LATENCY_LOG_OK_RESPONSES);

// Converts an unknown error into a redacted string safe for logs and telemetry.
function normalizeError(error: unknown): string | undefined {
  if (!error) return undefined;
  return redactSensitiveString(error instanceof Error ? error.message : String(error));
}

// Strips the URL origin, masks account login IDs in paths, and redacts query parameter values.
export function sanitizeApiLatencyEndpoint(endpoint: string | undefined): string {
  if (!endpoint) return 'unknown';

  // Replaces account/position/order/deal path IDs (e.g. `/account/000200082`) with `:login`.
  const maskAccountLogin = (value: string) =>
    value.replace(
      /(\/(?:api\/v\d+\/)?(?:accounts?|positions|orders|deals)\/)[^/?#]+/gi,
      '$1:login',
    );

  try {
    const parsed = new URL(endpoint);
    return redactSensitiveString(maskAccountLogin(`${parsed.pathname}${parsed.search}`));
  } catch (_error) {
    return redactSensitiveString(maskAccountLogin(endpoint));
  }
}

// Records a sanitized API latency sample into the ring buffer and logs slow calls in dev mode.
export function recordApiLatency(input: ApiLatencyInput): ApiLatencySample {
  const sample: ApiLatencySample = {
    id: createSampleId(),
    label: input.label,
    method: (input.method ?? 'GET').toUpperCase(),
    endpoint: sanitizeApiLatencyEndpoint(input.endpoint),
    status: input.status ?? null,
    ok: input.ok ?? false,
    durationMs: Math.round(input.durationMs),
    source: input.source ?? 'unknown',
    recordedAtIso: new Date().toISOString(),
    error: normalizeError(input.error),
  };

  // Prepend newest sample and cap buffer length at `API_LATENCY_SAMPLE_LIMIT`.
  samples = [sample, ...samples].slice(0, API_LATENCY_SAMPLE_LIMIT);

  // Classify duration into 'slow' (>=3s), 'warn' (>=1s), or 'ok' (<1s).
  const severity = sample.durationMs >= API_LATENCY_SLOW_MS
    ? 'slow'
    : sample.durationMs >= API_LATENCY_WARN_MS
      ? 'warn'
      : 'ok';

  if (shouldLogApiLatency(severity)) {
    const message =
      `[API ${severity}] ${sample.method} ${sample.endpoint} ${sample.status ?? 'ERR'} ` +
      `${sample.durationMs}ms (${sample.label})`;

    // Cold TLS connections on mobile data routinely take 3s+ and are not
    // actionable, so a LogBox toast is reserved for requests that reached the
    // fetch timeout (a stuck request). Everything else stays in Metro logs.
    if (sample.durationMs >= API_FETCH_TIMEOUT_MS) {
      console.warn(message);
    } else {
      console.log(message);
    }
  }

  return sample;
}

// Returns the current in-memory array of recorded API latency samples.
export function getApiLatencySamples(): ApiLatencySample[] {
  return samples;
}

// Resets the in-memory API latency sample buffer (used in tests).
export function clearApiLatencySamples() {
  samples = [];
}

// Builds an `AbortError` describing the client timeout duration.
const createTimeoutError = (timeoutMs: number) => {
  const error = new Error(`Request timed out after ${timeoutMs}ms`);
  error.name = 'AbortError';
  return error;
};

// Wraps a `RequestInit` with a linked `AbortController` (tracked in `activeTimedFetches`)
// and an optional client timeout timer so caller aborts, lifecycle aborts, and timeouts all work.
function createTimedFetchInit(
  init: RequestInit | undefined,
  timeoutMs: number,
  hasClientTimeout: boolean,
  source: ApiLatencySource,
) {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const state = { didTimeout: false };

  // Promise that rejects after `timeoutMs` and triggers the abort callback.
  const createTimeoutPromise = (abort: () => void) =>
    new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        state.didTimeout = true;
        abort();
        reject(createTimeoutError(timeoutMs));
      }, timeoutMs);
    });

  // Fallback when `AbortController` is unavailable in the runtime.
  if (typeof AbortController === 'undefined') {
    return {
      init,
      state,
      timeoutPromise: hasClientTimeout ? createTimeoutPromise(() => undefined) : null,
      cleanup: () => {
        if (timeout) clearTimeout(timeout);
      },
    };
  }

  // Forward any caller-provided `AbortSignal` into our local `AbortController`.
  const existingSignal = init?.signal;
  const controller = new AbortController();
  const trackedEntry: TrackedTimedFetchEntry = { controller, source };
  activeTimedFetches.add(trackedEntry);
  const abortFromCaller = () => controller.abort();

  if (existingSignal?.aborted) {
    controller.abort();
  } else {
    existingSignal?.addEventListener('abort', abortFromCaller, { once: true });
  }

  return {
    init: {
      ...init,
      signal: controller.signal,
    },
    state,
    timeoutPromise: hasClientTimeout ? createTimeoutPromise(() => controller.abort()) : null,
    cleanup: () => {
      if (timeout) clearTimeout(timeout);
      existingSignal?.removeEventListener('abort', abortFromCaller);
      activeTimedFetches.delete(trackedEntry);
    },
  };
}

// Executes `fetch` with automatic latency recording and an optional client-side timeout.
export async function timedFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  meta: TimedFetchMeta,
): Promise<Response> {
  const startedAtMs = getApiLatencyNow();
  const method = (meta.method ?? init?.method ?? 'GET').toUpperCase();
  const endpoint = meta.endpoint ?? String(input);
  const source: ApiLatencySource = meta.source ?? 'unknown';
  const timeoutMs = meta.timeoutMs ?? API_FETCH_TIMEOUT_MS;

  // Reject brand-new native HTTP requests while an OTA reload is actively tearing down the
  // old Hermes runtime (`RTX5-MOBILE-4`) or while read/polling requests fire after iOS/Android
  // enters OS background (`RTX5-MOBILE-6` / `RTX5-MOBILE-3`).
  if (timedFetchOtaReloadQuiesced) {
    throw createLifecycleAbortError('Request aborted: OTA update reload in progress.');
  }
  if (timedFetchBackgroundSuspended && (method === 'GET' || method === 'HEAD')) {
    throw createLifecycleAbortError('Request aborted: app is suspended in background.');
  }

  // timeoutMs <= 0 (or non-finite) disables the client-side abort entirely.
  // Chart candle history uses this: a slow backend must be awaited, not failed
  // with "Request timed out". The caller's own AbortSignal and lifecycle aborts still cancel.
  const hasClientTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  const timedRequest = createTimedFetchInit(init, timeoutMs, hasClientTimeout, source);

  try {
    const fetchPromise = fetch(input, timedRequest.init);

    // Attach a no-op `.catch` so late rejections after `Promise.race` timeout never trigger unhandled rejection warnings.
    fetchPromise.catch(() => undefined);
    const response = timedRequest.timeoutPromise
      ? await Promise.race([fetchPromise, timedRequest.timeoutPromise])
      : await fetchPromise;

    // Record latency for completed HTTP responses.
    recordApiLatency({
      label: meta.label,
      method,
      endpoint,
      source: meta.source,
      status: response.status,
      ok: response.ok,
      durationMs: getApiLatencyNow() - startedAtMs,
    });

    return response;
  } catch (error) {
    // Normalize timeout aborts to our standard `Request timed out after ${timeoutMs}ms` error before recording and rethrowing.
    const resolvedError = timedRequest.state.didTimeout ? createTimeoutError(timeoutMs) : error;
    recordApiLatency({
      label: meta.label,
      method,
      endpoint,
      source: meta.source,
      status: null,
      ok: false,
      durationMs: getApiLatencyNow() - startedAtMs,
      error: resolvedError,
    });

    throw resolvedError;
  } finally {
    // Always clear the timeout timer, unregister the controller, and detach caller signal listeners.
    timedRequest.cleanup();
  }
}

import { redactSensitiveString } from './securityRedaction';
