// =============================================================================
// FILE: bootstrapRequestCoordinator.ts
//
// WHAT IT DOES
// Stops the same first data load from running twice at the same time.
// If a load for the same session is already running, a second caller simply
// waits for that same load ("joins" it). When the load is finished, it is
// forgotten, so the next caller starts fresh requests. This is NOT a store
// of old results.
//
// A load has two stages, "ready" and "complete" (see bootstrapApp.ts), and
// each caller picks the stage it wants to wait for.
// =============================================================================

// One running load with its two stages:
//   ready    = the part needed before trading can start
//   complete = everything
export type BootstrapRun<T> = Readonly<{
  ready: Promise<T>;
  complete: Promise<T>;
}>;

// Makes one "join or start" helper. Each helper has its own list of
// running loads.
/** Shares current work without turning completed account snapshots into a cache. */
export function createBootstrapRequestCoordinator<T>() {
  // The loads that are running right now, stored by their label (key).
  const inFlight = new Map<string, BootstrapRun<T>>();

  // The helper itself:
  //   key     = label of the session
  //   waitFor = which stage the caller wants
  //   start   = a function that starts a new load
  return (
    key: string,
    waitFor: 'trading' | 'complete',
    start: () => BootstrapRun<T>,
  ): Promise<T> => {
    // Is a load with this label already running?
    let run = inFlight.get(key);
    // No: start a new one.
    if (!run) {
      // If starting fails straight away, report the error and remember nothing.
      try {
        run = start();
      } catch (error) {
        return Promise.reject(error);
      }
      // Remember it, so later callers can join.
      inFlight.set(key, run);
      // Helper: forget this load when it ends - but only if the list still points
      // to THIS load (a newer load may have taken its place).
      const ownedRun = run;
      const release = () => {
        if (inFlight.get(key) === ownedRun) inFlight.delete(key);
      };
      // A caller may await only one stage. Handle both branches without hiding
      // their original rejection from callers that do await that stage.
      // In plain words: avoid an "unhandled error" warning when nobody waits for
      // the "ready" stage.
      void run.ready.catch(() => undefined);
      // When everything is done (success or failure), forget the load.
      void run.complete.then(release, release);
    }

    // Give the caller the stage it asked for.
    return waitFor === 'trading' ? run.ready : run.complete;
  };
}
