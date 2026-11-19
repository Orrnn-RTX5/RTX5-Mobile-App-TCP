// ============================================================================
// FILE: src/ui/navigation/bottomTabPressGate.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Provides a lightweight per-button state machine (`createBottomTabPressGate`)
//   that deduplicates callbacks within a single press gesture without adding
//   any time-based cooldown between rapid consecutive tab taps:
//     - Native touch gestures activate on raw `onTouchStart` (`beginGesture()`
//       + `claimPressIn()`) so the subsequent finger-release `onPress`
//       (`claimPress(event)`) is ignored for that same gesture.
//     - Accessibility, keyboard, and web clicks that fire `onPress` directly
//       without a preceding `claimPressIn()` are still accepted by `claimPress`.
//     - If the app backgrounds/foregrounds mid-gesture (`getEpoch()` changes),
//       the gate automatically resets so the next interaction is never blocked.
// ============================================================================

/** Deduplicate one gesture without throttling separate, rapid tab taps. */
export function createBottomTabPressGate(getEpoch: () => number = () => 0) {
  // Tracks the current stage of the button's gesture lifecycle.
  let phase: 'idle' | 'pressed' | 'released' = 'idle';

  // Stores the last synthetic `onPress` event reference to ignore duplicate deliveries of the same release event.
  let lastReleaseEvent: object | null = null;

  // Snapshot of the interaction lifecycle epoch when the current gesture started.
  let epoch = getEpoch();

  // Resets the gate back to `'idle'` and syncs `epoch` with the current lifecycle epoch.
  const reset = () => {
    epoch = getEpoch();
    phase = 'idle';
    lastReleaseEvent = null;
  };

  // Resets the gate if an app suspend/resume occurred (`getEpoch()` changed) while a gesture was in progress.
  const recoverInterruptedGesture = () => {
    if (epoch !== getEpoch()) reset();
  };

  return {
    // Called on `onTouchStart` to start a fresh physical touch gesture.
    beginGesture() {
      reset();
    },

    // Called on touch-down to claim activation for this gesture; returns `true` once per gesture.
    claimPressIn() {
      recoverInterruptedGesture();
      if (phase === 'pressed') return false;
      phase = 'pressed';

      return true;
    },

    // Called on `onPress` (finger release or accessibility/web click); returns `true` only if touch-down did not already activate.
    claimPress(event: object) {
      recoverInterruptedGesture();
      if (event === lastReleaseEvent) return false;
      lastReleaseEvent = event;
      const alreadyActivated = phase === 'pressed';
      phase = 'released';

      // Accessibility and web clicks can arrive without touch-start/press-in.
      return !alreadyActivated;
    },
  };
}
