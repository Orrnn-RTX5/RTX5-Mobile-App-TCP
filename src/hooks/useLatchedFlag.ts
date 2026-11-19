// ============================================================================
// FILE: useLatchedFlag.ts
//
// WHAT THIS FILE DOES (in simple words):
// Works like a one-way lock ("latch") for a `true` / `false` value:
// - Before `value` has ever been `true`, this hook returns `false`.
// - The very first time `value` becomes `true`, it locks onto `true` and keeps
//   returning `true` for as long as the component stays mounted — even if
//   `value` later goes back to `false`.
//
// WHY IT IS NEEDED:
// Heavy screens like the Chart WebView are expensive to create. We wait until
// the user first opens the Chart tab (`value` turns `true`) to mount it, and
// then keep it mounted in memory (`true` from then on) so switching away and
// coming back is instant instead of rebuilding the whole WebView every time.
// ============================================================================

// Bring in `useRef` so we can remember a value across renders without causing extra re-renders.
import { useRef } from 'react';

/**
 * Latches a boolean: once `value` has been true, keeps returning true for the
 * rest of the component's lifetime. Used to keep expensive surfaces (e.g. the
 * chart WebView) mounted after their first deferred activation instead of
 * tearing them down and rebuilding them on every tab refocus.
 */
// Custom hook that takes a live boolean `value` and returns the latched (permanently-true-once-true) boolean.
export function useLatchedFlag(value: boolean): boolean {
  // Create a persistent box (`latchedRef`) starting at the initial `value` (`true` or `false`).
  const latchedRef = useRef(value);

  // Whenever `value` is `true` on the current render, lock the stored value to `true`.
  if (value) {
    // Flip the ref to `true`; nothing ever sets it back to `false` while mounted.
    latchedRef.current = true;
  }

  // Return `true` if `value` is `true` now OR was ever `true` on any earlier render; otherwise `false`.
  return latchedRef.current;
}
