// ============================================================================
// FILE: src/api/brokerDirectoryReadCache.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module provides a lightweight, short-lived in-memory cache and single-flight
// deduplicator (`createBrokerDirectoryReadCache`) for reading public broker
// directory origins in `src/api/broker.ts`.
//
// NOTE: This is an internal logical caching utility and does not directly render UI.
// ============================================================================

/** A short-lived process cache of successful reads from approved directory origins. */
export function createBrokerDirectoryReadCache<T>(ttlMs: number, now = Date.now) {
  // Map storing the last successful value and timestamp per origin key
  const successful = new Map<string, { value: T; readAt: number }>();

  // Map storing any currently executing promise per origin key for single-flight sharing
  const inFlight = new Map<string, Promise<T>>();

  // Reads the cached value for `key` (unless `forceRefresh` is true or expired) or joins/starts `load()`
  const read = (key: string, load: () => Promise<T>, forceRefresh = false): Promise<T> => {
    // If a request for `key` is already in flight, share that promise
    const pending = inFlight.get(key);
    if (pending) return pending;

    // Check if a fresh, valid cached value exists when `forceRefresh` is false
    const cached = successful.get(key);
    const age = cached ? now() - cached.readAt : Infinity;
    if (!forceRefresh && cached && age >= 0 && age < ttlMs) {
      return Promise.resolve(cached.value);
    }

    // Evict any expired or bypassed cached entry before starting a new read
    successful.delete(key);

    // Start the loader and store the result on success
    const request = Promise.resolve().then(load).then((value) => {
      successful.set(key, { value, readAt: now() });
      return value;
    });

    // Register the in-flight promise so concurrent callers join it
    inFlight.set(key, request);

    // Remove the in-flight entry once the promise settles (resolved or rejected)
    const release = () => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    };

    void request.then(release, release);

    return request;
  };

  // Synchronously returns the cached value when present and within TTL, or null if cold/expired
  const peek = (key: string): T | null => {
    const cached = successful.get(key);
    const age = cached ? now() - cached.readAt : Infinity;
    if (cached && age >= 0 && age < ttlMs) {
      return cached.value;
    }

    return null;
  };

  // Return `read`, `peek`, and `clear` helpers
  return { read, peek, clear: () => successful.clear() };
}
