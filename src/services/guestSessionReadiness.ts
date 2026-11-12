// =============================================================================
// FILE: guestSessionReadiness.ts
//
// WHAT IT DOES
// Decides when a LOGGED-OUT user may pick another broker the QUICK way
// (without running a full logout clean-up first). This is allowed only when
// ALL of these are true:
//   - the saved login is known to be erased (proven by a finished erase,
//     not just assumed)
//   - no login / logout / restore job is waiting or running
//   - no session is active
//   - the settings do not say that someone is logged in
// =============================================================================

/** Proof used only to skip redundant logout when selecting another guest broker. */
// Creates the tracker.
export function createGuestSessionReadiness() {
  // true only after an erase of the saved login really finished. It starts as
  // false, because at app start we do not know yet.
  let secureAuthorityEmpty = false;
  // How many queued session jobs are not finished yet.
  let pendingMutations = 0;
  return {
    // A session job was queued: count it. Gives back a "finished" function;
    // calling that function twice still counts only once.
    beginMutation() {
      pendingMutations += 1;
      let finished = false;
      return () => {
        if (finished) return;
        finished = true;
        pendingMutations -= 1;
      };
    },
    // Called when the saved login has been erased.
    markSecureAuthorityEmpty() { secureAuthorityEmpty = true; },
    // Called when a login is saved (or is about to be saved).
    markSecureAuthorityPresent() { secureAuthorityEmpty = false; },
    // Is the quick path allowed? If yes, run "invalidate" (it stops any
    // half-finished login) and give back true.
    tryPrepare(input: { hasActiveSession: boolean; hasAuthenticatedPreferences: boolean; invalidate: () => void }) {
      // Any condition not met: not allowed.
      if (!secureAuthorityEmpty || pendingMutations !== 0 || input.hasActiveSession || input.hasAuthenticatedPreferences) return false;
      // Invalidates even an unqueued login authorized while already logged out.
      input.invalidate();
      return true;
    },
  };
}
