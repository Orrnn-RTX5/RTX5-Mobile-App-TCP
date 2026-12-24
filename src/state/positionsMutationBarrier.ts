// ============================================================================
// FILE: src/state/positionsMutationBarrier.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Concurrency barrier (`PositionsMutationBarrierSnapshot`) that prevents
//   uncoordinated background REST position polls from overwriting newer
//   structural WebSocket updates or in-flight protected position mutations
//   (such as Modify Position SL/TP reconciliation):
//     1. `invalidatePendingPositionsReads()` increments `generation` whenever
//        a confirmed structural WebSocket position event arrives so any
//        already-in-flight REST `GET /positions/{login}` response is dropped.
//     2. `beginProtectedPositionsMutation()` increments `generation` and
//        `activeProtectedMutations`, returning an idempotent `release()`
//        callback that decrements `activeProtectedMutations` and increments
//        `generation` again when the mutation finishes.
//     3. `canCommitUncoordinatedPositionsRead(snapshot)` returns `true` only
//        when `activeProtectedMutations === 0` and `snapshot.generation` still
//        equals the current `generation`.
// ============================================================================

// Frozen snapshot of the mutation barrier generation captured before starting an uncoordinated REST read.
export type PositionsMutationBarrierSnapshot = Readonly<{
  generation: number;
}>;

// Monotonically increasing counter bumped on structural socket events and mutation start/end.
let generation = 0;

// Count of currently active protected position mutations.
let activeProtectedMutations = 0;

// Listeners notified whenever protected mutations start or finish (used by OTA safety gate).
const protectedMutationListeners = new Set<() => void>();
const notifyProtectedMutationListeners = (): void => {
  protectedMutationListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Listener errors must never disrupt trade mutation barrier release.
    }
  });
};

/** Subscribes to transitions in active protected position mutations. */
export const subscribeProtectedPositionsMutation = (listener: () => void): (() => void) => {
  protectedMutationListeners.add(listener);
  return () => {
    protectedMutationListeners.delete(listener);
  };
};

/** A confirmed structural socket update supersedes earlier in-flight REST reads. */
export const invalidatePendingPositionsReads = (): void => { generation += 1; };

/**
 * Prevents an unrelated positions poll that started before/during a protected
 * mutation from committing after the coordinator's eligible reconciliation.
 */
export const beginProtectedPositionsMutation = (): (() => void) => {
  // Bump generation on start so reads started before this mutation cannot commit.
  generation += 1;
  activeProtectedMutations += 1;
  notifyProtectedMutationListeners();
  let released = false;

  // Return an idempotent release function that closes this mutation scope and bumps generation again.
  return () => {
    if (released) return;
    released = true;
    activeProtectedMutations = Math.max(0, activeProtectedMutations - 1);
    generation += 1;
    notifyProtectedMutationListeners();
  };
};

// Captures the current barrier `generation` before starting a background REST positions fetch.
export const capturePositionsMutationBarrier = (): PositionsMutationBarrierSnapshot =>
  Object.freeze({ generation });

// Returns `true` only if no protected mutation is active and `snapshot.generation` has not been superseded.
export const canCommitUncoordinatedPositionsRead = (
  snapshot: PositionsMutationBarrierSnapshot,
): boolean => (
  activeProtectedMutations === 0 &&
  snapshot.generation === generation
);

// Returns `true` while at least one protected position mutation is in flight.
export const hasProtectedPositionsMutation = (): boolean =>
  activeProtectedMutations > 0;

// Resets `generation` and `activeProtectedMutations` back to `0` (for unit tests only).
export const resetPositionsMutationBarrierForTests = (): void => {
  generation = 0;
  activeProtectedMutations = 0;
};
