/**
 * ============================================================================
 * FILE: reconnectBackoff.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A WebSocket is a phone line that stays open between the app and the
 *   server. Sometimes that line drops (bad network, server restart, ...).
 *   When it drops the app must call again. This file holds the small maths
 *   helpers that answer three questions:
 *     1. How long should we wait before the next try?
 *     2. Have we already tried too many times?
 *     3. Is the new connection really healthy, so we may forget old failures?
 *
 * WHY WE NEED IT
 *   If every phone retried at the same moment, the server would be hit by a
 *   wave of connections and could fall over again. So each phone waits a
 *   random time, and the allowed waiting window grows after every failure.
 *   This idea is called "exponential backoff with full jitter".
 *
 * WHO USES THIS FILE
 *   - BrokerRealtimeService (the trading socket)
 *   - QuotesWebSocketService (the live price socket)
 *   - CandlesWebSocketService (the chart candle socket)
 *
 * IMPORTANT
 *   Nothing in this file opens a socket or starts a timer. These are pure
 *   functions: numbers go in, an answer comes out. That makes them easy to
 *   test (see the test file with the same name).
 *
 * WORDS YOU WILL SEE
 *   - attempt : the number of the retry (first retry, second retry, ...).
 *   - backoff : the waiting time before a retry.
 *   - jitter  : a random part of the waiting time, so phones do not retry
 *               together.
 *   - cap     : the biggest waiting window we ever allow.
 *   - ms      : milliseconds (1000 ms = 1 second).
 */

// ----------------------------------------------------------------------------
// SECTION 1: TYPES
// These only describe the shape of the data that each helper receives or
// returns. "Readonly" means nobody may change the values after creating them.
// ----------------------------------------------------------------------------

// The shortest wait we ever allow before a reconnect retry, in milliseconds.
// Full jitter can sample near zero inside the first window; without this floor
// a flapping socket (1006 churn) redials almost immediately, over and over.
export const RECONNECT_MIN_BACKOFF_MS = 500;

// The input of the function that calculates one waiting time.
export type FullJitterBackoffOptions = Readonly<{
  // Which retry this is, counted from zero (zero = the first retry).
  attempt: number;

  // The waiting window used for the very first retry, in milliseconds.
  baseMs: number;

  // The waiting window can never grow bigger than this, in milliseconds.
  capMs: number;

  // Optional: never wait less than this many milliseconds (default 500 ms).
  // The effective floor is clamped to the cap window for this attempt.
  minMs?: number;

  // Optional: a function that returns a random number from 0 up to 1.
  // Tests pass a fixed function here so the result is always the same.
  random?: () => number;
}>;

// The input of the function that checks if a connection is really healthy.
export type StableConnectionSuccessOptions = Readonly<{
  // The clock time (in ms) when the socket opened.
  connectedAt: number;

  // The clock time (in ms) right now.
  now: number;

  // How many good, valid messages arrived since the socket opened.
  acceptedPayloadCount: number;

  // How long (in ms) the socket must stay open before we call it stable.
  stableAfterMs: number;
}>;

// The input of the function that decides about the next retry.
export type NextReconnectAttemptOptions = Readonly<{
  // How many retries were already made.
  currentAttempt: number;

  // The largest number of retries we allow.
  maxAttempts: number;

  // The waiting window used for the very first retry, in milliseconds.
  baseMs: number;

  // The biggest waiting window allowed, in milliseconds.
  capMs: number;

  // Optional: shortest allowed wait in milliseconds (default RECONNECT_MIN_BACKOFF_MS).
  minMs?: number;

  // Optional random number function (same meaning as above).
  random?: () => number;
}>;

// The answer about the next retry. It is one of two shapes:
export type NextReconnectAttempt =
  // Shape 1: all allowed retries are used up, so stop trying.
  | Readonly<{ exhausted: true }>

  // Shape 2: try again. It gives the retry number and how long to wait first.
  | Readonly<{ exhausted: false; attempt: number; delayMs: number }>;

// ----------------------------------------------------------------------------
// SECTION 2: IS THE CONNECTION REALLY HEALTHY?
// A socket that only "opened" is not proof that things work. It may open and
// drop again one second later. We only trust it after it stayed open for a
// while AND delivered at least one valid message. Only then does the caller
// reset its retry counter back to zero.
// ----------------------------------------------------------------------------

/** A socket is healthy only after sustained time and at least one valid payload. */
export const hasStableConnectionSucceeded = ({
  connectedAt,
  now,
  acceptedPayloadCount,
  stableAfterMs,
}: StableConnectionSuccessOptions): boolean => Boolean(
  // Every check below must be true. If one is false the answer is false.
  // The open time must be a real number (not NaN, not Infinity).
  Number.isFinite(connectedAt) &&
  // The open time must be above zero. Zero means "the socket never opened".
  connectedAt > 0 &&
  // The current time must be a real number too.
  Number.isFinite(now) &&
  // The current time cannot be earlier than the open time.
  now >= connectedAt &&
  // The message counter must be a real number.
  Number.isFinite(acceptedPayloadCount) &&
  // At least one valid message must have arrived.
  acceptedPayloadCount > 0 &&
  // The socket must have been open for the required time (at least 1 ms).
  now - connectedAt >= Math.max(1, stableAfterMs),
);

// ----------------------------------------------------------------------------
// SECTION 3: HOW LONG TO WAIT BEFORE ONE RETRY
// Example with a base of 1000 ms and a cap of 15000 ms:
//   retry 0 -> wait a random time between 500 ms (the floor) and 1000 ms
//   retry 1 -> wait a random time between 500 ms and 2000 ms
//   retry 2 -> wait a random time between 500 ms and 4000 ms
//   retry 3 -> wait a random time between 500 ms and 8000 ms
//   retry 4 and later -> between 500 ms and 15000 ms (the cap stops the growth)
// ----------------------------------------------------------------------------

/**
 * Exponential backoff with "full jitter". Attempt zero is bounded by the
 * base delay; every subsequent attempt doubles that bound up to the cap, then
 * samples uniformly inside it. The injectable RNG keeps the policy testable.
 */
export function resolveFullJitterBackoffMs({
  attempt,
  baseMs,
  capMs,
  minMs,

  // If the caller gives no random function, use the normal built-in one.
  random = Math.random,
}: FullJitterBackoffOptions): number {
  // Clean the retry number: make it a whole number, never below 0 and never
  // above 30 (a bigger number would make the doubling below overflow).
  const safeAttempt = Math.max(0, Math.min(30, Math.floor(attempt)));

  // Clean the base window: a whole number that is at least 1 ms.
  const safeBase = Math.max(1, Math.floor(baseMs));

  // Clean the cap: a whole number that is never smaller than the base.
  const safeCap = Math.max(safeBase, Math.floor(capMs));

  // The biggest wait allowed for this retry: the base doubled once for every
  // earlier retry, but never bigger than the cap.
  const upperBound = Math.min(safeCap, safeBase * 2 ** safeAttempt);

  // Take a random number and force it to stay from 0 up to just under 1.
  // A broken random function (NaN, negative, too big) is made safe here.
  const sample = Math.max(0, Math.min(0.999999999, Number(random()) || 0));

  // Pick a point inside the window and round down to whole milliseconds.
  const jitteredMs = Math.floor(sample * upperBound);

  // Enforce the minimum-wait floor: full jitter may sample ~0 ms, which turns
  // a flapping socket into an immediate-redial loop. The floor never exceeds
  // this attempt's window, so small custom windows stay safe.
  const requestedFloor = minMs === undefined ? RECONNECT_MIN_BACKOFF_MS : Math.floor(minMs);
  const safeFloor = Number.isFinite(requestedFloor)
    ? Math.min(safeCap, Math.max(0, requestedFloor))
    : RECONNECT_MIN_BACKOFF_MS;
  return Math.max(safeFloor, jitteredMs);
}

// ----------------------------------------------------------------------------
// SECTION 4: DECIDE ABOUT THE NEXT RETRY
// This joins the two ideas: count the retry, stop when the limit is reached,
// otherwise say how long to wait.
// ----------------------------------------------------------------------------

/** Advances one capped attempt before deriving its full-jitter delay. */
export function resolveNextReconnectAttempt({
  currentAttempt,
  maxAttempts,
  baseMs,
  capMs,
  minMs,
  random,
}: NextReconnectAttemptOptions): NextReconnectAttempt {
  // Clean the "retries already made" number: whole, and 0 if it is invalid.
  const safeCurrentAttempt = Math.max(0, Math.floor(Number(currentAttempt) || 0));

  // Clean the limit: whole, and at least 1 so one retry is always possible.
  const safeMaxAttempts = Math.max(1, Math.floor(Number(maxAttempts) || 1));

  // Did we already use every allowed retry?
  if (safeCurrentAttempt >= safeMaxAttempts) {
    // Yes: tell the caller to stop. "freeze" makes the answer unchangeable.
    return Object.freeze({ exhausted: true });
  }

  // No: this will be the next retry number (first retry is number 1).
  const attempt = safeCurrentAttempt + 1;

  // Build the answer and freeze it so nobody can change it later.
  return Object.freeze({
    // There are still retries left.
    exhausted: false,

    // The number of this retry. The caller stores it as its new counter.
    attempt,

    // How long to wait before this retry.
    delayMs: resolveFullJitterBackoffMs({
      // The delay helper counts from zero, so retry number 1 is passed as 0.
      attempt: attempt - 1,

      // Pass the remaining settings through unchanged.
      baseMs,
      capMs,
      minMs,
      random,
    }),
  });
}
