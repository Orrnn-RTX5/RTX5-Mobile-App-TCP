// ============================================================================
// FILE: src/state/savedAccountCredentialQueue.ts
//
// WHAT THIS FILE DOES:
// Provides a lightweight per-key FIFO promise queue (`createSavedAccountCredentialQueue`)
// that serializes asynchronous SecureStore password reads, writes, and removals
// for the same saved trading account without blocking operations on other accounts.
// ============================================================================

/** Orders secure operations for one saved account without blocking other accounts. */
export function createSavedAccountCredentialQueue() {
  // Map tracking the tail settlement promise for each account credential key currently in flight.
  const pending = new Map<string, Promise<void>>();

  // Enqueues an async `operation` behind any pending work for `key` and returns its result promise.
  return function enqueue<T>(key: string, operation: () => Promise<T>): Promise<T> {
    // Look up the current tail promise for `key`, or start from a resolved promise if idle.
    const previous = pending.get(key) ?? Promise.resolve();

    // Chain `operation` to run after `previous` settles.
    const result = previous.then(operation);

    // A failed write must still allow a following forget or replacement to run.
    const settled = result.then(() => undefined, () => undefined);

    // Store `settled` as the new tail promise for `key`.
    pending.set(key, settled);

    // Once `settled` finishes, clean up the map entry if no newer operation was queued behind it.
    void settled.then(() => {
      if (pending.get(key) === settled) pending.delete(key);
    });

    // Return the typed result promise to the caller so errors/values propagate normally.
    return result;
  };
}
