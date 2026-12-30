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
  bodyTimeoutMs?: number;
};

// Maximum number of latency samples retained in memory.
const API_LATENCY_SAMPLE_LIMIT = 120;

// Threshold (1000ms) above which a request is classified as 'warn' in dev logs.
const API_LATENCY_WARN_MS = 1000;

// Threshold (3000ms) above which a request is classified as 'slow' in dev logs.
const API_LATENCY_SLOW_MS = 3000;

// Default frontend HTTP timeout (15000ms unless overridden by `EXPO_PUBLIC_API_FETCH_TIMEOUT_MS`, minimum 1000ms).
export const API_FETCH_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.EXPO_PUBLIC_API_FETCH_TIMEOUT_MS) || 15_000,
);

// Opt-in flag to also log fast ('ok') API responses in Metro when `EXPO_PUBLIC_DEBUG_API_LATENCY === 'true'`.
const API_LATENCY_LOG_OK_RESPONSES =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_API_LATENCY === 'true';

// Gate expensive per-request URL parsing, regex redaction, ISO timestamps, and ring-buffer
// retention in production release builds (`__DEV__ === false`), while keeping full capture in
// dev builds, opt-in latency debug runs, and Node unit tests (`typeof __DEV__ === 'undefined'`).
const isApiLatencyCaptureEnabled = (): boolean =>
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  typeof __DEV__ === 'undefined' ||
  (typeof process !== 'undefined' &&
    (process.env.EXPO_PUBLIC_DEBUG_API_LATENCY === 'true' ||
      process.env.NODE_ENV === 'test'));

// In-memory ring buffer holding the newest latency samples first.
let samples: ApiLatencySample[] = [];

// Tracks every currently in-flight `timedFetch` controller so background suspension
// and pre-OTA reload quiesce can tear down all native HTTP tasks (including `timeoutMs: 0`
// candle loads and direct `timedFetch` callers outside `brokerApi`) cleanly.
type TrackedTimedFetchEntry = {
  controller: AbortController;
  source: ApiLatencySource;
  method: string;
  endpoint: string;
};
const activeTimedFetches = new Set<TrackedTimedFetchEntry>();

// Non-mutating calculator preview POST endpoints (`/api/v2/calculate/margin`,
// `/api/v2/calculate/profit`) have zero trade side effects and must be gated/aborted
// alongside GET/HEAD when iOS enters `inactive -> background` (`RTX5-MOBILE-3`).
const READ_ONLY_CALCULATOR_POST_PATTERN =
  /(?:^|\/)calculate\/(?:margin|profit)(?:\/|\?|$)/i;

/**
 * Returns true for read-only requests (GET, HEAD, and stateless calculator preview POSTs)
 * that are safe to gate and abort on iOS `inactive` / background suspension without
 * interrupting user-submitted trade or auth mutations (`RTX5-MOBILE-3` / `RTX5-MOBILE-C`).
 */
export function isBackgroundSuspendableRequest(method: string, endpoint: string): boolean {
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD') {
    return true;
  }
  return upperMethod === 'POST' && READ_ONLY_CALCULATOR_POST_PATTERN.test(endpoint);
}

// Lifecycle gates preventing post-background read leaks (`RTX5-MOBILE-6` / `RTX5-MOBILE-3`)
// and preventing new native `ExpoFetchModule` JSI HostObjects during OTA reload (`RTX5-MOBILE-4`).
let timedFetchBackgroundSuspended = false;
let timedFetchOtaReloadQuiesced = false;
const timedFetchLifecycleListeners = new Set<() => void>();

const notifyTimedFetchLifecycleListeners = (): void => {
  timedFetchLifecycleListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // One lifecycle observer failure must never block other listeners.
    }
  });
};

/** Subscribes to changes in background-suspension or OTA-reload-quiesce state. */
export function subscribeTimedFetchLifecycle(listener: () => void): () => void {
  timedFetchLifecycleListeners.add(listener);
  return () => {
    timedFetchLifecycleListeners.delete(listener);
  };
}

export const createLifecycleAbortError = (message: string): Error => {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
};

const LOOPBACK_BRIDGE_HTTP_URL_PATTERN =
  /^https?:\/\/(?:127\.0\.0\.1|localhost):(?:18404|18414)(?:\/|\?|$)/i;

let cachedRuntimePlatformOs: string | null = null;

function getRuntimePlatformOs(): string {
  if (cachedRuntimePlatformOs !== null) {
    return cachedRuntimePlatformOs;
  }
  try {
    // Lazy require keeps this module pure-Node-safe for unit tests while resolving
    // `Platform.OS` cleanly in React Native / Metro bundles.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: unknown } } | null;
    cachedRuntimePlatformOs = typeof rn?.Platform?.OS === 'string' ? rn.Platform.OS : '';
  } catch {
    cachedRuntimePlatformOs = '';
  }
  return cachedRuntimePlatformOs;
}

function extractRequestUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string') {
    return input.url;
  }
  return '';
}

/**
 * Returns true when `input` targets the embedded mobile loopback HTTP bridge
 * (`http(s)://127.0.0.1:18404|18414` or `localhost:18404|18414`).
 */
export function isLoopbackBridgeHttpUrl(input: RequestInfo | URL): boolean {
  const url = extractRequestUrlString(input).trim();
  return url.length > 0 && LOOPBACK_BRIDGE_HTTP_URL_PATTERN.test(url);
}

/**
 * On iOS, adds `Connection: close` to HTTP requests targeting the embedded local
 * Go loopback bridge (`127.0.0.1:18404` / `18414`) unless the caller already set
 * a `Connection` header.
 *
 * Why (`RTX5-MOBILE-7` / `RTX5-MOBILE-3` / `RTX5-MOBILE-6`):
 * iOS reclaims idle BSD loopback sockets pooled by `NSURLSession` while the app
 * is suspended in background. Even on already-shipped App Store binaries (`#43`),
 * Go's `net/http.Server` honors `Connection: close` and closes the loopback fd
 * cleanly after each response (~0.08ms loopback reconnect cost), ensuring ZERO
 * idle loopback sockets survive into iOS suspension to trigger `SIGPIPE` on wake.
 */
export function applyIosLoopbackConnectionCloseHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  platformOs: string = getRuntimePlatformOs(),
): RequestInit | undefined {
  return applyIosConnectionCloseHeader(input, init, platformOs, isLoopbackBridgeHttpUrl(input));
}

// Matches the shared TCP status probe path on any origin, e.g.
// `https://webterminal.orrnn.com/api/tcp-client/status`.
const IOS_STATUS_PROBE_HTTP_URL_PATTERN =
  /\/api\/tcp-client\/status(?:[/?#]|$)/i;

/**
 * Returns true when `input` targets the `/api/tcp-client/status` probe
 * endpoint on any host (loopback bridge or external web terminal origin).
 */
export function isIosStatusProbeHttpUrl(input: RequestInfo | URL): boolean {
  const url = extractRequestUrlString(input).trim();
  return url.length > 0 && IOS_STATUS_PROBE_HTTP_URL_PATTERN.test(url);
}

/**
 * On iOS, adds `Connection: close` to status-probe requests (`/api/tcp-client/status`)
 * on ANY origin — including the external web-terminal HTTPS fallback — unless the
 * caller already set a `Connection` header. External probes otherwise reuse pooled
 * `NSURLSession` sockets that iOS may have reclaimed across background sleep
 * (`RTX5-MOBILE-3` on Build #43), so each probe dials a fresh, short-lived socket
 * instead of resurrecting a stale pooled connection on foreground resume.
 */
export function applyIosStatusProbeConnectionCloseHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  platformOs: string = getRuntimePlatformOs(),
): RequestInit | undefined {
  return applyIosConnectionCloseHeader(input, init, platformOs, isIosStatusProbeHttpUrl(input));
}

function hasAndroidBridgeLifecycleV2Sync(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: Record<string, { bridgeContractVersion?: unknown } | undefined>;
    } | null;
    const ver = Number(rn?.NativeModules?.Rtx5BridgeCapabilities?.bridgeContractVersion ?? 0);
    return Number.isFinite(ver) && ver >= 2;
  } catch {
    return false;
  }
}

/**
 * On legacy Android binaries lacking `Rtx5BridgeCapabilities.bridgeContractVersion >= 2`
 * (Play Store Build `#102` whose embedded `librtx5tcp.so` lacks `SuspendMobileBridge` /
 * `closeAllLoopbackConns`), adds `Connection: close` to local loopback requests so idle
 * keep-alive connections never sit in `net/http.(*conn).serve` across Android Doze /
 * background suspension (`RTX5-MOBILE-E` / `RTX5-MOBILE-13`).
 */
export function applyLegacyAndroidLoopbackConnectionCloseHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  options?: {
    platformOs?: string;
    hasBridgeLifecycleV2?: boolean;
  },
): RequestInit | undefined {
  const platformOs = options?.platformOs ?? getRuntimePlatformOs();
  if (platformOs !== 'android' || !isLoopbackBridgeHttpUrl(input)) {
    return init;
  }
  const hasV2 =
    options?.hasBridgeLifecycleV2 !== undefined
      ? options.hasBridgeLifecycleV2 === true
      : hasAndroidBridgeLifecycleV2Sync();
  if (hasV2) {
    return init;
  }
  return applyConnectionCloseHeader(init);
}

function applyConnectionCloseHeader(
  init: RequestInit | undefined,
): RequestInit | undefined {
  const existingHeaders = init?.headers;
  if (!existingHeaders) {
    return {
      ...init,
      headers: { Connection: 'close' },
    };
  }

  if (typeof Headers !== 'undefined' && existingHeaders instanceof Headers) {
    if (existingHeaders.has('connection')) {
      return init;
    }
    const nextHeaders = new Headers(existingHeaders);
    nextHeaders.set('Connection', 'close');
    return {
      ...init,
      headers: nextHeaders,
    };
  }

  if (Array.isArray(existingHeaders)) {
    const hasConnection = existingHeaders.some(
      (entry) => Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].toLowerCase() === 'connection',
    );
    if (hasConnection) {
      return init;
    }
    return {
      ...init,
      headers: [...existingHeaders, ['Connection', 'close']],
    };
  }

  const headerRecord = existingHeaders as Record<string, string>;
  const hasConnection = Object.keys(headerRecord).some((key) => key.toLowerCase() === 'connection');
  if (hasConnection) {
    return init;
  }

  return {
    ...init,
    headers: {
      ...headerRecord,
      Connection: 'close',
    },
  };
}

function applyIosConnectionCloseHeader(
  _input: RequestInfo | URL,
  init: RequestInit | undefined,
  platformOs: string,
  shouldApply: boolean,
): RequestInit | undefined {
  if (platformOs !== 'ios' || !shouldApply) {
    return init;
  }
  return applyConnectionCloseHeader(init);
}

/** Marks whether the native app is currently suspended in OS background. */
export function setTimedFetchBackgroundSuspended(suspended: boolean): void {
  if (timedFetchBackgroundSuspended === suspended) {
    return;
  }
  timedFetchBackgroundSuspended = suspended;
  notifyTimedFetchLifecycleListeners();
}

/** Returns true while the native app is suspended in OS background. */
export function isTimedFetchBackgroundSuspended(): boolean {
  return timedFetchBackgroundSuspended;
}

/** Marks whether an OTA `Updates.reloadAsync()` quiesce is actively tearing down the JS runtime. */
export function setTimedFetchOtaReloadQuiesced(quiesced: boolean): void {
  if (timedFetchOtaReloadQuiesced === quiesced) {
    return;
  }
  timedFetchOtaReloadQuiesced = quiesced;
  notifyTimedFetchLifecycleListeners();
}

/** Returns true while an OTA reload quiesce is active. */
export function isTimedFetchOtaReloadQuiesced(): boolean {
  return timedFetchOtaReloadQuiesced;
}

/** Returns true when an error came from an intentional AbortController / lifecycle suspension. */
export function isAbortOrLifecycleSuspensionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; message?: unknown; isTimeout?: unknown };
  if (record.isTimeout === true || record.name === 'TimeoutError') return false;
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

/**
 * Aborts ONLY currently in-flight non-mutating read/calculator `timedFetch` requests
 * (GET, HEAD, `/calculate/margin`, `/calculate/profit`) while leaving active trade/auth
 * mutations untouched. Called on iOS `inactive` so slow reads like `/api/v2/quotes`
 * never linger past the ~300ms swipe-home transition into `background` (`RTX5-MOBILE-C`).
 */
export function abortInFlightSuspendableTimedFetches(): number {
  let abortedCount = 0;
  for (const entry of Array.from(activeTimedFetches)) {
    if (!isBackgroundSuspendableRequest(entry.method, entry.endpoint)) {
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
  const durationMs = Math.round(input.durationMs);

  // Fast-path in production release builds: skip `new URL()`, regex redaction, ISO formatting,
  // random ID allocation, and ring-buffer array copies on every HTTP request.
  if (!isApiLatencyCaptureEnabled()) {
    return {
      id: '',
      label: input.label,
      method: (input.method ?? 'GET').toUpperCase(),
      endpoint: input.endpoint ?? 'unknown',
      status: input.status ?? null,
      ok: input.ok ?? false,
      durationMs,
      source: input.source ?? 'unknown',
      recordedAtIso: '',
    };
  }

  const sample: ApiLatencySample = {
    id: createSampleId(),
    label: input.label,
    method: (input.method ?? 'GET').toUpperCase(),
    endpoint: sanitizeApiLatencyEndpoint(input.endpoint),
    status: input.status ?? null,
    ok: input.ok ?? false,
    durationMs,
    source: input.source ?? 'unknown',
    recordedAtIso: new Date().toISOString(),
    error: normalizeError(input.error),
  };

  // Prepend newest sample in-place and cap buffer length at `API_LATENCY_SAMPLE_LIMIT`
  // without allocating two full O(120) array copies on every request.
  samples.unshift(sample);
  if (samples.length > API_LATENCY_SAMPLE_LIMIT) {
    samples.length = API_LATENCY_SAMPLE_LIMIT;
  }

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

export type ApiTimeoutError = Error & { isTimeout?: boolean };

// Builds a `TimeoutError` describing the client timeout duration so timeout
// failures remain distinguishable from caller/lifecycle `AbortError` cancellations.
const createTimeoutError = (timeoutMs: number): ApiTimeoutError => {
  const error = new Error(`Request timed out after ${timeoutMs}ms`) as ApiTimeoutError;
  error.name = 'TimeoutError';
  error.isTimeout = true;
  return error;
};

const GUARDED_BODY_TIMEOUT_METHODS = new Set<PropertyKey>([
  'json',
  'text',
  'arrayBuffer',
  'blob',
  'bytes',
]);

// Wraps a `Response` via `Proxy` so body-reading calls (`.json()`, `.text()`,
// `.arrayBuffer()`, etc.) remain bounded on stalled 2G/3G sockets after HTTP
// headers have arrived, without breaking prototype getters (`ok`, `status`,
// `headers`, `clone()`) or raw streaming `response.body` consumers.
function wrapResponseWithBodyTimeout(
  response: Response,
  controller: AbortController,
  bodyTimeoutMs: number,
  source: ApiLatencySource,
  shouldReportNetworkQuality: boolean,
  method: string,
  endpoint: string,
): Response {
  if (typeof Proxy === 'undefined' || !response || typeof response !== 'object') {
    return response;
  }

  return new Proxy(response, {
    get(target, property) {
      if (property === 'clone' && typeof target.clone === 'function') {
        return () =>
          wrapResponseWithBodyTimeout(
            target.clone(),
            controller,
            bodyTimeoutMs,
            source,
            shouldReportNetworkQuality,
            method,
            endpoint,
          );
      }

      const value = Reflect.get(target, property, target);
      if (GUARDED_BODY_TIMEOUT_METHODS.has(property) && typeof value === 'function') {
        return async (...args: unknown[]) => {
          const trackedEntry: TrackedTimedFetchEntry = { controller, source, method, endpoint };
          activeTimedFetches.add(trackedEntry);
          let bodyTimer: ReturnType<typeof setTimeout> | null = null;
          let bodyTimedOut = false;

          const readPromise = Promise.resolve().then(() => Reflect.apply(value, target, args));
          // Prevent late unhandled rejections if the body timeout rejects first.
          readPromise.catch(() => undefined);

          const bodyTimeoutPromise = new Promise<never>((_resolve, reject) => {
            bodyTimer = setTimeout(() => {
              bodyTimedOut = true;
              try {
                controller.abort();
              } catch {
                // Ignore abort errors on already-settled sockets.
              }
              if (shouldReportNetworkQuality) {
                reportNetworkTimeout();
              }
              reject(createTimeoutError(bodyTimeoutMs));
            }, bodyTimeoutMs);
          });

          try {
            return await Promise.race([readPromise, bodyTimeoutPromise]);
          } catch (error) {
            if (bodyTimedOut) {
              throw createTimeoutError(bodyTimeoutMs);
            }
            throw error;
          } finally {
            if (bodyTimer !== null) {
              clearTimeout(bodyTimer);
            }
            activeTimedFetches.delete(trackedEntry);
          }
        };
      }

      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

// Wraps a `RequestInit` with a linked `AbortController` (tracked in `activeTimedFetches`)
// and an optional client timeout timer so caller aborts, lifecycle aborts, and timeouts all work.
function createTimedFetchInit(
  init: RequestInit | undefined,
  timeoutMs: number,
  hasClientTimeout: boolean,
  source: ApiLatencySource,
  method: string,
  endpoint: string,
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
      controller: null as AbortController | null,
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
  const trackedEntry: TrackedTimedFetchEntry = { controller, source, method, endpoint };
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
    controller,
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
  const captureEnabled = isApiLatencyCaptureEnabled();
  const startedAtMs = captureEnabled ? getApiLatencyNow() : 0;
  const method = (meta.method ?? init?.method ?? 'GET').toUpperCase();
  const endpoint = meta.endpoint ?? String(input);
  const source: ApiLatencySource = meta.source ?? 'unknown';
  const requestedTimeoutMs = meta.timeoutMs ?? API_FETCH_TIMEOUT_MS;

  // Reject brand-new native HTTP requests while an OTA reload is actively tearing down the
  // old Hermes runtime (`RTX5-MOBILE-4`) or while read/polling requests fire after iOS/Android
  // enters OS background (`RTX5-MOBILE-6` / `RTX5-MOBILE-3`).
  if (timedFetchOtaReloadQuiesced) {
    throw createLifecycleAbortError('Request aborted: OTA update reload in progress.');
  }
  if (timedFetchBackgroundSuspended && isBackgroundSuspendableRequest(method, endpoint)) {
    throw createLifecycleAbortError('Request aborted: app is suspended in background.');
  }

  // timeoutMs <= 0 (or non-finite) disables the client-side abort entirely.
  // Chart candle history uses this: a slow backend must be awaited, not failed
  // with "Request timed out". The caller's own AbortSignal and lifecycle aborts still cancel.
  const hasClientTimeout = Number.isFinite(requestedTimeoutMs) && requestedTimeoutMs > 0;
  const effectiveTimeoutMs =
    hasClientTimeout && requestedTimeoutMs > 1_500 && isLowBandwidthNetwork()
      ? getAdaptiveTimeoutMs(requestedTimeoutMs, 1.75, 45_000)
      : requestedTimeoutMs;
  const shouldReportNetworkQuality =
    !endpoint.includes('/api/tcp-client/status') && meta.label !== 'tcp.status';
  const normalizedInit = applyLegacyAndroidLoopbackConnectionCloseHeader(
    input,
    applyIosLoopbackConnectionCloseHeader(input, init),
  );
  const timedRequest = createTimedFetchInit(
    normalizedInit,
    effectiveTimeoutMs,
    hasClientTimeout,
    source,
    method,
    endpoint,
  );

  try {
    const fetchPromise = fetch(input, timedRequest.init);

    // Attach a no-op `.catch` so late rejections after `Promise.race` timeout never trigger unhandled rejection warnings.
    fetchPromise.catch(() => undefined);
    const response = timedRequest.timeoutPromise
      ? await Promise.race([fetchPromise, timedRequest.timeoutPromise])
      : await fetchPromise;

    if (shouldReportNetworkQuality && response.ok) {
      reportNetworkSuccess();
    }

    // Record latency for completed HTTP responses when capture is enabled.
    if (captureEnabled) {
      recordApiLatency({
        label: meta.label,
        method,
        endpoint,
        source: meta.source,
        status: response.status,
        ok: response.ok,
        durationMs: getApiLatencyNow() - startedAtMs,
      });
    }

    const bodyTimeoutMs =
      meta.bodyTimeoutMs !== undefined &&
      Number.isFinite(meta.bodyTimeoutMs) &&
      meta.bodyTimeoutMs > 0
        ? meta.bodyTimeoutMs
        : Math.max(effectiveTimeoutMs, 15_000);

    return hasClientTimeout && timedRequest.controller
      ? wrapResponseWithBodyTimeout(
          response,
          timedRequest.controller,
          bodyTimeoutMs,
          source,
          shouldReportNetworkQuality,
          method,
          endpoint,
        )
      : response;
  } catch (error) {
    if (timedRequest.state.didTimeout && shouldReportNetworkQuality) {
      reportNetworkTimeout();
    }

    // Normalize timeout aborts to our standard `Request timed out after ${effectiveTimeoutMs}ms` error before recording and rethrowing.
    const resolvedError = timedRequest.state.didTimeout
      ? createTimeoutError(effectiveTimeoutMs)
      : error;
    if (captureEnabled) {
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
    }

    throw resolvedError;
  } finally {
    // Always clear the timeout timer, unregister the controller, and detach caller signal listeners.
    timedRequest.cleanup();
  }
}

import {
  getAdaptiveTimeoutMs,
  isLowBandwidthNetwork,
  reportNetworkSuccess,
  reportNetworkTimeout,
} from './networkQuality';
import { redactSensitiveString } from './securityRedaction';
