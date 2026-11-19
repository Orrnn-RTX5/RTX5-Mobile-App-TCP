// =============================================================================
// FILE: src/services/guestSessionReadiness.ts
//
// WHAT THIS FILE DOES:
//   Tracks whether the app is proven to be in a clean, unauthenticated guest
//   state where selecting another broker can skip queuing a full logout
//   teardown (`tryPrepare`). Requires all four conditions to hold:
//     1. `secureAuthorityEmpty === true` (SecureStore credentials/manifest have
//        been explicitly erased and no new write has started).
//     2. `pendingMutations === 0` (no session login, restore, or logout task is
//        queued or running in `brokerSessionCoordinator`).
//     3. `input.hasActiveSession === false` (no in-memory broker session exists).
//     4. `input.hasAuthenticatedPreferences === false` (user preferences store
//        is logged out).
// =============================================================================

/** Proof used only to skip redundant logout when selecting another guest broker. */
export function createGuestSessionReadiness() {
  // Starts `false` until startup restore or logout explicitly proves SecureStore is empty.
  let secureAuthorityEmpty = false;

  // Count of currently queued or running session mutations in `brokerSessionCoordinator`.
  let pendingMutations = 0;

  return {
    // Increments `pendingMutations` and returns an idempotent completion callback that decrements it once.
    beginMutation() {
      pendingMutations += 1;
      let finished = false;

      return () => {
        if (finished) return;
        finished = true;
        pendingMutations -= 1;
      };
    },

    // Marks SecureStore session authority as proven empty after a successful erase.
    markSecureAuthorityEmpty() { secureAuthorityEmpty = true; },

    // Marks SecureStore session authority as present (or about to be written) before a login or restore.
    markSecureAuthorityPresent() { secureAuthorityEmpty = false; },

    // Checks all four guest-readiness conditions; if satisfied, runs `input.invalidate()` and returns `true`.
    tryPrepare(input: { hasActiveSession: boolean; hasAuthenticatedPreferences: boolean; invalidate: () => void }) {
      if (!secureAuthorityEmpty || pendingMutations !== 0 || input.hasActiveSession || input.hasAuthenticatedPreferences) return false;

      // Invalidates even an unqueued login authorized while already logged out.
      input.invalidate();
      return true;
    },
  };
}
