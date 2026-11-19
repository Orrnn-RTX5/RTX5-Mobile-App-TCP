// =============================================================================
// FILE: src/services/bootstrapSnapshotRetry.ts
//
// WHAT THIS FILE DOES:
//   Provides a bounded single-retry wrapper (`readBootstrapSnapshot`) for the
//   four core startup snapshot endpoints:
//     - `/auth/me`
//     - `/instruments`
//     - `/account/{login}`
//     - `/positions/{login}`
//
//   RETRY POLICY:
//     - Retries at most ONCE on transient failures:
//         * HTTP 408 or HTTP 500-599 -> 500 ms delay
//         * Network errors or positively identified request timeouts -> 500 ms delay
//         * HTTP 429 with a valid `Retry-After` header in `[0, 5000]` ms -> exact
//           requested delay
//     - Never retries: 2xx responses, 401/403/404/422 responses, caller-aborted
//       requests, `StaleBrokerSessionError`, JSON `SyntaxError`, or non-core
//       endpoints (`/orders/{login}`, `/market/status`, `/auth/*`).
//     - Checks `isCurrent()` before starting, before waiting, and after waiting;
//       returns `null` immediately if the session changed.
// =============================================================================

// Minimal HTTP response shape inspected by `readBootstrapSnapshot`.
type SnapshotResponse = { ok: boolean; status: number; retryAfter?: string | null };

// Parameters accepted by `readBootstrapSnapshot`.
type BootstrapSnapshotRead<T extends SnapshotResponse> = {
  // Request path (e.g. `'/auth/me'`, `'/account/10001'`).
  endpoint: string;

  // Async function that performs one network read.
  read: () => Promise<T>;

  // Returns `true` while the originating broker session provenance is still current.
  isCurrent: () => boolean;

  // Optional delay function (defaults to `setTimeout`; overridden in unit tests).
  wait?: (delayMs: number) => Promise<void>;

  // Optional clock function returning epoch milliseconds (defaults to `Date.now`).
  now?: () => number;
};

// Default retry delay (500 ms) for HTTP 408/5xx, network failures, and request timeouts.
const TRANSIENT_RETRY_DELAY_MS = 500;

// Maximum `Retry-After` delay (5,000 ms) honored for HTTP 429 during startup bootstrap.
const MAX_RETRY_AFTER_MS = 5_000;

// Returns `true` only for the four core startup snapshot endpoints eligible for a single retry.
const supportsStartupRetry = (endpoint: string) =>
  endpoint === '/auth/me' || endpoint === '/instruments' || /^\/(?:account|positions)\/[^/?#]+$/.test(endpoint);

// Computes the retry delay in milliseconds for a non-OK HTTP status code, or returns `null` when not retriable.
const responseRetryDelay = (status: number, retryAfter: unknown, now: number): number | null => {
  // Retry HTTP 408 (Request Timeout) and HTTP 5xx (Server Errors) after `TRANSIENT_RETRY_DELAY_MS` (500 ms).
  if (status === 408 || status >= 500 && status <= 599) return TRANSIENT_RETRY_DELAY_MS;

  // Only HTTP 429 with a non-empty string `Retry-After` header can be retried beyond 408/5xx.
  if (status !== 429 || typeof retryAfter !== 'string' || !retryAfter.trim()) return null;

  // Parse `Retry-After` as either delta-seconds (e.g. `'2'`) or an HTTP-date string relative to `now`.
  const text = retryAfter.trim();
  const delay = /^\d+(?:\.\d+)?$/.test(text)
    ? Number(text) * 1000
    : Date.parse(text) - now;

  // Never retry sooner than requested, or keep a startup request sleeping for
  // an unbounded server delay. Later foreground/query refreshes can recover it.
  return Number.isFinite(delay) && delay >= 0 && delay <= MAX_RETRY_AFTER_MS ? delay : null;
};

// Computes the retry delay in milliseconds for a thrown request error, or returns `null` when not retriable.
const errorRetryDelay = (error: unknown, now: number): number | null => {
  // Reject non-object errors.
  if (!error || typeof error !== 'object') return null;
  const value = error as {
    name?: unknown; message?: unknown; status?: unknown; retryAfter?: unknown;
    response?: { status?: unknown; retryAfter?: unknown };
  };

  // Never retry stale-session errors or malformed JSON parse errors.
  if (value.name === 'StaleBrokerSessionError' || value.name === 'SyntaxError') return null;

  // If the thrown error carries an HTTP `status`, delegate to `responseRetryDelay`.
  const status = value.status ?? value.response?.status;
  if (typeof status === 'number') {
    return responseRetryDelay(status, value.retryAfter ?? value.response?.retryAfter, now);
  }

  // Extract the error message string for timeout and network-error pattern matching.
  const message = typeof value.message === 'string' ? value.message : '';

  // timedFetch uses AbortError for its own timeout, but caller/session aborts
  // must never be replayed. Only a positively identified timeout is retriable.
  const timedOut = /request timed out|network request timed out/i.test(message);

  // Only retry `AbortError` when its message confirms it was a request timeout rather than a caller/logout abort.
  if (value.name === 'AbortError') return timedOut ? TRANSIENT_RETRY_DELAY_MS : null;

  // Retry timeouts and standard fetch network failure messages after 500 ms; reject all other errors.
  return timedOut || /network request failed|failed to fetch|fetch failed|network error/i.test(message)
    ? TRANSIENT_RETRY_DELAY_MS
    : null;
};

/** One independent recovery attempt; successful snapshots are never re-read. */
export async function readBootstrapSnapshot<T extends SnapshotResponse>({
  endpoint, read, isCurrent,
  wait = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)),
  now = Date.now,
}: BootstrapSnapshotRead<T>): Promise<T | null> {
  // Abort before the first read if the session is already stale.
  if (!isCurrent()) return null;

  // Holds the computed wait duration before the single retry (`null` = do not retry).
  let retryDelay: number | null = null;
  let first: T;

  // Attempt 1: execute `read()`.
  try {
    first = await read();

    // Return immediately on success or if `endpoint` is not one of the four retry-eligible startup routes.
    if (first.ok || !supportsStartupRetry(endpoint)) return first;

    // Check whether the non-OK HTTP status qualifies for a retry.
    retryDelay = responseRetryDelay(first.status, first.retryAfter, now());

    // Return the non-OK response directly when it is not retriable.
    if (retryDelay === null) return first;
  } catch (error) {
    // Re-throw immediately if `endpoint` does not support startup retries.
    if (!supportsStartupRetry(endpoint)) throw error;

    // Check whether the thrown error qualifies for a retry; re-throw if not.
    retryDelay = errorRetryDelay(error, now());
    if (retryDelay === null) throw error;
  }

  // Verify the session is still current before starting the retry timer.
  if (!isCurrent()) return null;

  // Wait for `retryDelay` milliseconds.
  await wait(retryDelay);

  // Verify the session is still current after the retry timer resolves.
  if (!isCurrent()) return null;

  // No loop: another failure is returned/thrown to the existing fail-closed
  // bootstrap handler. Response provenance is still checked before any commit.
  return read();
}
