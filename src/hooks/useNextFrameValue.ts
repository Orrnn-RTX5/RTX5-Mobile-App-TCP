// ============================================================================
// FILE: useNextFrameValue.ts
//
// WHAT THIS FILE DOES (in simple words):
// Returns a copy of `value` that updates ONE visual screen frame later.
//
// WHY IT IS NEEDED:
// When the user taps a bottom tab (such as Quotes, Chart, Trade, History, or
// Settings), switching the tab and running all of the new screen's heavy
// "I am now active!" logic in the exact same frame can make the tap feel slow.
// With this hook:
//   - Frame 1 (right on tap): the tab switches immediately using the screen's
//     already-drawn content, so the tap feels instant.
//   - Frame 2 (the very next visual frame): this hook updates to the new
//     `value` and wakes up the screen's live subscriptions and heavy work.
// ============================================================================

// Bring in `useEffect` (to schedule the next-frame update) and `useState` (to hold the 1-frame-delayed value).
import { useEffect, useState } from 'react';

// Helper that runs a callback after the next visual frame, with a safety timeout if a native frame is dropped.
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

/**
 * Mirrors `value` one animation frame late. The giant tab screens (Chart,
 * Quotes) take their route-active boolean through this so a bottom-tab switch
 * commits the cheap navigator swap first — the screens become visible with
 * their last-rendered content — and the heavy active-state re-render lands on
 * the following frame, off the tap's critical path.
 */
// Generic hook `<T>`: works with booleans or any other value type `T`, returning the delayed copy of `value`.
export function useNextFrameValue<T>(value: T): T {
  // Store the delayed copy of `value`; on the very first render it starts equal to `value`.
  const [deferred, setDeferred] = useState(value);

  // Run whenever either the stored `deferred` value or the incoming `value` changes.
  useEffect(() => {
    // If `deferred` already equals the latest `value` (exact match via `Object.is`), nothing needs to update.
    if (Object.is(deferred, value)) {
      // Exit early with no scheduled frame or cleanup needed.
      return;
    }

    // If `requestAnimationFrame` is not available (for example, in a non-browser environment), update right away.
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      // Copy `value` straight into `deferred` without waiting for a frame.
      setDeferred(value);

      // Exit early since no async frame was scheduled.
      return;
    }

    // A suspended/dropped native frame must not leave the visible screen's
    // focus, live data and controls inactive indefinitely. Cleanup cancels
    // both the frame and its recovery timer when a newer focus wins.
    // Schedule `setDeferred(value)` to run after the next visual frame (or its ~100 ms fallback timer),
    // and return the cancel function so React cleans it up if `value` changes again or the screen unmounts.
    return scheduleAfterVisualFrame(() => setDeferred(value));

  // Watch both `deferred` and `value` so rapid back-and-forth changes cancel stale pending updates.
  }, [deferred, value]);

  // Return the 1-frame-delayed value for the component to use during this render.
  return deferred;
}
