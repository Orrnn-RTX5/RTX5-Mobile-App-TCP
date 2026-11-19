// ============================================================================
// FILE: useDeferredActiveFlag.ts
//
// WHAT THIS FILE DOES (in simple words):
// Turns an `active` true/false flag into a "turn ON after a short wait, turn
// OFF right away" flag.
//
// - When `active` becomes `true` (for example, the user opens a screen or
//   drawer), this hook waits `delayMs` milliseconds (180 ms by default) PLUS
//   one animation frame before returning `true`.
// - When `active` becomes `false` (the user leaves the screen), it returns
//   `false` immediately and cancels any waiting timer or frame.
//
// WHY IT IS NEEDED:
// Waiting a tiny moment lets screen-transition animations finish smoothly
// before starting heavy network requests or mounting heavy views. If the user
// quickly taps through a tab without staying on it, the heavy work never runs.
// ============================================================================

// Bring in `useEffect` (for timers and cleanup) and `useState` (to store whether the wait has finished).
import { useEffect, useState } from 'react';

// Custom hook: `active` says whether the caller wants this on; `delayMs` is how long to wait (default 180 ms).
export function useDeferredActiveFlag(active: boolean, delayMs = 180) {
  // `ready` remembers whether the delay has finished; it starts with the initial `active` value.
  const [ready, setReady] = useState(active);

  // Run this side-effect whenever `active` or `delayMs` changes.
  useEffect(() => {
    // If `active` is false, turn `ready` off right away and do not start any timer.
    if (!active) {
      // Mark `ready` as false so the next activation will wait for the full delay again.
      setReady(false);

      // No cleanup function is needed when inactive.
      return undefined;
    }

    // Track whether this effect was cancelled before the timer or animation frame finished.
    let cancelled = false;

    // Hold the animation-frame ID (if one gets scheduled) so cleanup can cancel it if needed.
    let frameId: number | null = null;

    // Start a countdown timer for `delayMs` milliseconds before enabling `ready`.
    const timerId = setTimeout(() => {
      // Check if the runtime supports `requestAnimationFrame` (normal on phones and browsers).
      if (typeof globalThis.requestAnimationFrame === 'function') {
        // Wait one more animation frame so the UI finishes painting before `ready` flips to `true`.
        frameId = globalThis.requestAnimationFrame(() => {
          // Only update React state if the component is still active and mounted.
          if (!cancelled) {
            // Delay + animation frame both finished: mark `ready` as true.
            setReady(true);
          }
        });

        // Stop here because the animation-frame callback above will call `setReady(true)`.
        return;
      }

      // Fallback for environments without `requestAnimationFrame` (such as simple test runners): turn `ready` on now.
      setReady(true);
    }, delayMs);

    // Cleanup function: runs if `active` turns false, `delayMs` changes, or the component unmounts.
    return () => {
      // Mark this run as cancelled so no late callback updates state.
      cancelled = true;

      // Stop the `setTimeout` countdown if it has not fired yet.
      clearTimeout(timerId);

      // If an animation frame was scheduled, cancel it too.
      if (frameId !== null) {
        // Safely call `cancelAnimationFrame` if the environment provides it.
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };

  // Re-run the effect only when `active` or `delayMs` changes.
  }, [active, delayMs]);

  // Return `true` only when BOTH `active` is currently true AND the wait (`ready`) has completed.
  // Checking `active` directly ensures this returns `false` on the very same render `active` turns false.
  return active && ready;
}
