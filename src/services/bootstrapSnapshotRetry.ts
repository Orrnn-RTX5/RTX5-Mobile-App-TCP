// =============================================================================
// FILE: bootstrapSnapshotRetry.ts
//
// WHAT IT DOES
// Makes one first-load request and, when it fails for a SHORT-TERM reason,
// tries again ONE time after a short wait.
//
// RULES
//   - Only the four requests needed to start are retried:
//       /auth/me, /instruments, /account/<login>, /positions/<login>
//   - Retry only for temporary problems:
//       server error (5xx), timeout answer (408), network failure, timeout,
//       "too many requests" (429) - but only when the server says how long to
//       wait, and at most 5 seconds.
//   - Never retry: no access (401 / 403), not found, unreadable reply, an old
//     session, or a request the app cancelled on purpose.
//   - At most ONE retry. If it fails again, that failure is passed on.
//   - If the user logs out or switches account during the wait, stop and give
//     back null.
// =============================================================================

// The parts of a server answer this file needs: ok (success?), the status
// code, and "retryAfter" (how long the server asks us to wait).
type SnapshotResponse = { ok: boolean; status: number; retryAfter?: string | null };
// Inputs:
//   endpoint  = the web address
//   read      = the function that makes the request
//   isCurrent = "is the session still the same?"
//   wait, now = a timer and a clock (tests replace them with fakes)
type BootstrapSnapshotRead<T extends SnapshotResponse> = {
  endpoint: string;
  read: () => Promise<T>;
  isCurrent: () => boolean;
  wait?: (delayMs: number) => Promise<void>;
  now?: () => number;
};

// Wait half a second before the retry, for normal short-term problems.
const TRANSIENT_RETRY_DELAY_MS = 500;
// Never wait longer than 5 seconds, even if the server asks for longer.
const MAX_RETRY_AFTER_MS = 5_000;
// Only these addresses may be retried: /auth/me, /instruments,
// /account/<login> and /positions/<login>. (The pattern means: exactly one
// part after /account/ or /positions/.)
const supportsStartupRetry = (endpoint: string) =>
  endpoint === '/auth/me' || endpoint === '/instruments' || /^\/(?:account|positions)\/[^/?#]+$/.test(endpoint);

// For an error ANSWER: how long to wait before retrying, or null = no retry.
const responseRetryDelay = (status: number, retryAfter: unknown, now: number): number | null => {
  // 408 (timeout) or any 5xx (server error): retry after 500 ms.
  if (status === 408 || status >= 500 && status <= 599) return TRANSIENT_RETRY_DELAY_MS;
  // Any other code is not retried. A 429 ("too many requests") is retried only
  // when it says how long to wait.
  if (status !== 429 || typeof retryAfter !== 'string' || !retryAfter.trim()) return null;
  // The wait can be a number of seconds ("2") or a date. Turn it into
  // milliseconds from now.
  const text = retryAfter.trim();
  const delay = /^\d+(?:\.\d+)?$/.test(text)
    ? Number(text) * 1000
    : Date.parse(text) - now;
  // Never retry sooner than requested, or keep a startup request sleeping for
  // an unbounded server delay. Later foreground/query refreshes can recover it.
  // Use it only if it is a real number from 0 to 5 seconds.
  return Number.isFinite(delay) && delay >= 0 && delay <= MAX_RETRY_AFTER_MS ? delay : null;
};

// For a request that THREW an error (no answer at all): how long to wait
// before retrying, or null = no retry.
const errorRetryDelay = (error: unknown, now: number): number | null => {
  // Not an error object: no retry.
  if (!error || typeof error !== 'object') return null;
  const value = error as {
    name?: unknown; message?: unknown; status?: unknown; retryAfter?: unknown;
    response?: { status?: unknown; retryAfter?: unknown };
  };
  // Old session or unreadable reply: retrying can not help.
  if (value.name === 'StaleBrokerSessionError' || value.name === 'SyntaxError') return null;
  // Some errors carry an HTTP status code. If so, use the rules for answers.
  const status = value.status ?? value.response?.status;
  if (typeof status === 'number') {
    return responseRetryDelay(status, value.retryAfter ?? value.response?.retryAfter, now);
  }
  // Otherwise look at the error message.
  const message = typeof value.message === 'string' ? value.message : '';
  // timedFetch uses AbortError for its own timeout, but caller/session aborts
  // must never be replayed. Only a positively identified timeout is retriable.
  // Did the request time out?
  const timedOut = /request timed out|network request timed out/i.test(message);
  // A cancelled request is retried only if it was cancelled because of a
  // timeout. A cancel done on purpose (for example at logout) is never retried.
  if (value.name === 'AbortError') return timedOut ? TRANSIENT_RETRY_DELAY_MS : null;
  // Timeouts and typical "no network" messages: retry after 500 ms.
  // Everything else: no retry.
  return timedOut || /network request failed|failed to fetch|fetch failed|network error/i.test(message)
    ? TRANSIENT_RETRY_DELAY_MS
    : null;
};

// ---------------------------------------------------------------------------
// MAIN FUNCTION: the request, plus at most one retry.
// ---------------------------------------------------------------------------
// Gives back the answer, or null (the session changed), or throws the error.
/** One independent recovery attempt; successful snapshots are never re-read. */
export async function readBootstrapSnapshot<T extends SnapshotResponse>({
  endpoint, read, isCurrent,
  wait = delayMs => new Promise(resolve => setTimeout(resolve, delayMs)),
  now = Date.now,
}: BootstrapSnapshotRead<T>): Promise<T | null> {
  // The session already changed: do not even start.
  if (!isCurrent()) return null;
  // How long to wait before the retry (null = no retry).
  let retryDelay: number | null = null;
  let first: T;
  // FIRST TRY.
  try {
    first = await read();
    // Success, or an address that is never retried: give back the answer as it is.
    if (first.ok || !supportsStartupRetry(endpoint)) return first;
    // An error answer: should we retry, and after how long?
    retryDelay = responseRetryDelay(first.status, first.retryAfter, now());
    // No: give back the error answer.
    if (retryDelay === null) return first;
  // The request threw an error.
  } catch (error) {
    // An address that is never retried: pass the error on.
    if (!supportsStartupRetry(endpoint)) throw error;
    // Is this error worth a retry? If not, pass it on.
    retryDelay = errorRetryDelay(error, now());
    if (retryDelay === null) throw error;
  }
  // Before waiting: is the session still the same?
  if (!isCurrent()) return null;
  // Wait.
  await wait(retryDelay);
  // After waiting: check again (the user may have logged out meanwhile).
  if (!isCurrent()) return null;
  // No loop: another failure is returned/thrown to the existing fail-closed
  // bootstrap handler. Response provenance is still checked before any commit.
  // SECOND (LAST) TRY. Its answer or error is passed on as it is.
  return read();
}
