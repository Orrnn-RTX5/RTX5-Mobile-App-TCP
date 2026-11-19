// ============================================================================
// FILE: savedAccountSwitchHealthCache.ts
//
// WHAT THIS FILE DOES (in simple words):
// Before the app switches to a saved account, it first asks the broker server
// "are you alive?". That question is called a HEALTH CHECK.
//
// The user can open a row, press the Switch button and then switch, all in one
// second. Without this file the app would ask the same server three times.
// This file remembers the answer for a short time so the server is asked once.
//
// THE RULES:
// - A check for the same server is already running -> reuse it.
// - A check passed a short time ago (inside the TTL) -> trust it, skip the check.
// - A check failed -> forget it, so the next try checks again.
// - Each server URL has its own answer. One server never answers for another.
//
// USED BY: AccountsScreen.tsx (saved account switch).
// ============================================================================
//
// The type of the function that really checks a server. It gets the server URL.
// It finishes normally when the server is healthy and throws an error when not.
export type SavedAccountBrokerHealthCheck = (serverUrl: string) => Promise<void>;

// The shape of the cache object this file creates. Readonly = it cannot be changed.
export type SavedAccountSwitchHealthCache = Readonly<{
  // ensureHealthy = "make sure this server is healthy" (uses the memory when it can).
  ensureHealthy: (serverUrl: string) => Promise<void>;

  // clear = forget everything (used when the screen closes).
  clear: () => void;
}>;

// The settings needed to create a cache.
type SavedAccountSwitchHealthCacheOptions = Readonly<{
  // checkHealth = the real function that calls the server.
  checkHealth: SavedAccountBrokerHealthCheck;

  // ttlMs = how long (in milliseconds) a good answer stays valid. TTL = "time to live".
  ttlMs: number;

  // now = optional clock. Tests pass a fake clock here. The app uses the real time.
  now?: () => number;
}>;

// ---- createSavedAccountSwitchHealthCache -----------------------------------
// Builds and returns one cache object.
/**
 * Shares one exact-server health preflight between row expansion, touch-down,
 * and the eventual account-switch request. Only successful checks receive a
 * TTL; failures are evicted so the next attempt still fails closed and retries.
 */
export function createSavedAccountSwitchHealthCache({
  checkHealth,
  ttlMs,

  // If no clock is given, use the real clock (Date.now).
  now = Date.now,
}: SavedAccountSwitchHealthCacheOptions): SavedAccountSwitchHealthCache {
  // Memory 1: WHEN each server last passed the check. Key = server URL, value = time.
  const verifiedAtByServer = new Map<string, number>();

  // Memory 2: checks that are running right now. Key = server URL, value = the running check.
  const inFlightByServer = new Map<string, Promise<void>>();

  // A counter that goes up each time clear() is called. It lets us ignore old
  // checks that finish after a clear.
  let generation = 0;

  // ensureHealthy: the main function. Give it a server URL.
  const ensureHealthy = (serverUrl: string): Promise<void> => {
    // STEP 1: is a check for this server already running?
    const existingRequest = inFlightByServer.get(serverUrl);

    // Yes: give back the same running check, so only one request goes to the server.
    if (existingRequest) {
      return existingRequest;
    }

    // STEP 2: when did this server last pass the check?
    const verifiedAt = verifiedAtByServer.get(serverUrl);

    // If it passed before AND that was less than ttlMs ago, the answer is still fresh.
    if (verifiedAt !== undefined && now() - verifiedAt < ttlMs) {
      // Fresh answer: finish right away without calling the server.
      return Promise.resolve();
    }

    // So remove the old time first.
    // An expired success must not survive a failed refresh.
    verifiedAtByServer.delete(serverUrl);

    // Remember the counter value at the moment this check starts.
    const requestGeneration = generation;

    // STEP 3: start a new check. Starting from Promise.resolve() makes sure any error
    // from checkHealth becomes a failed Promise instead of crashing here.
    const request = Promise.resolve()

      // Call the real health check for this server.
      .then(() => checkHealth(serverUrl))

      // This part runs when the check PASSES.
      .then(() => {
        // Save the result only if clear() was NOT called while we were waiting.
        if (requestGeneration === generation) {
          // Save the time of this success.
          verifiedAtByServer.set(serverUrl, now());
        }
      })

      // This part runs when the check FAILS.
      .catch((error) => {
        // Make sure no "healthy" time is kept for this server.
        verifiedAtByServer.delete(serverUrl);

        // Pass the same error on to whoever asked.
        throw error;
      })

      // This part runs at the end, pass or fail.
      .finally(() => {
        // If the running check stored for this server is still this one,
        if (inFlightByServer.get(serverUrl) === request) {
          // remove it from the "running" memory because it is finished.
          inFlightByServer.delete(serverUrl);
        }
      });

    // Store this check as "running" so other callers can reuse it.
    inFlightByServer.set(serverUrl, request);

    // Give the running check back to the caller.
    return request;
  };

  // Return the cache object. Object.freeze makes it read-only.
  return Object.freeze({
    // Share the ensureHealthy function.
    ensureHealthy,

    // clear: forget everything.
    clear: () => {
      // Raise the counter so old running checks cannot save their result later.
      generation += 1;

      // Forget all saved success times.
      verifiedAtByServer.clear();

      // Forget all running checks.
      inFlightByServer.clear();
    },
  });
}
