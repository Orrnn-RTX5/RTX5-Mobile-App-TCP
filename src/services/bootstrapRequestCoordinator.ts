// =============================================================================
// FILE: src/services/bootstrapRequestCoordinator.ts
//
// WHAT THIS FILE DOES:
//   Deduplicates concurrent `bootstrapApp` calls for the same session and
//   credential generation (`key`). While a bootstrap run is in flight:
//     - Callers requesting `waitFor: 'trading'` receive `run.ready` (which
//       resolves as soon as core trading snapshots are hydrated).
//     - Callers requesting `waitFor: 'complete'` receive `run.complete` (which
//       resolves when all startup snapshots finish).
//   As soon as `run.complete` settles (resolves or rejects), the entry is
//   removed from `inFlight` so future refresh calls start fresh network requests.
// =============================================================================

// Two-stage promise pair returned by a started bootstrap run.
export type BootstrapRun<T> = Readonly<{
  // Resolves when core trading snapshots (`/auth/me`, `/account/{login}`, `/instruments`) finish.
  ready: Promise<T>;

  // Resolves when all six startup snapshots finish.
  complete: Promise<T>;
}>;

/** Shares current work without turning completed account snapshots into a cache. */
export function createBootstrapRequestCoordinator<T>() {
  // Map of currently running bootstrap jobs keyed by `${cacheNamespace}:${credentialGeneration}`.
  const inFlight = new Map<string, BootstrapRun<T>>();

  // Coordinates a bootstrap request for `key`, returning either the `'trading'` or `'complete'` promise.
  return (
    key: string,
    waitFor: 'trading' | 'complete',
    start: () => BootstrapRun<T>,
  ): Promise<T> => {
    // Check whether a bootstrap run for `key` is already in flight.
    let run = inFlight.get(key);

    // Start a new bootstrap run only when none is currently active for `key`.
    if (!run) {
      // Catch synchronous startup errors and return a rejected promise without mutating `inFlight`.
      try {
        run = start();
      } catch (error) {
        return Promise.reject(error);
      }

      // Register the active run in `inFlight` so concurrent callers with the same `key` join it.
      inFlight.set(key, run);

      // Capture `run` reference so `release` only deletes its own entry from `inFlight`.
      const ownedRun = run;
      const release = () => {
        if (inFlight.get(key) === ownedRun) inFlight.delete(key);
      };

      // A caller may await only one stage. Handle both branches without hiding
      // their original rejection from callers that do await that stage.
      void run.ready.catch(() => undefined);

      // Release the `inFlight` entry once `complete` settles (whether resolved or rejected).
      void run.complete.then(release, release);
    }

    // Return the requested completion stage (`ready` for `'trading'`, `complete` for `'complete'`).
    return waitFor === 'trading' ? run.ready : run.complete;
  };
}
