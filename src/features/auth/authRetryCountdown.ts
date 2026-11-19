// =============================================================================
// FILE: src/features/auth/authRetryCountdown.ts
//
// WHAT THIS FILE DOES (in simple words):
// Runs a lightweight once-per-second countdown after the broker rate-limits
// a login or demo-signup request ("Try again in X seconds"), stopping cleanly
// the instant the server's retry deadline passes or the screen closes.
//
// HOW IT WORKS:
// - Uses a self-rescheduling delay timer capped at the exact remaining time
//   (at most 1 second per step) so the countdown finishes on time without
//   wasting battery after the deadline expires.
// =============================================================================

/** Update a visible Retry-After label only until its authoritative deadline. */
export function scheduleAuthRetryCountdown(
  retryAt: number,
  publishNow: (now: number) => void,
): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Publish the current clock timestamp and schedule one more step only while
  // time still remains before the server's retry deadline.
  const tick = () => {
    if (!active) return;
    const now = Date.now();
    publishNow(now);
    const remaining = retryAt - now;
    if (remaining > 0) timer = setTimeout(tick, Math.min(remaining, 1000));
  };

  // Emit the first reading right away so the countdown text updates immediately.
  tick();

  // Return a cleanup function that cancels any pending delay timer on unmount.
  return () => {
    active = false;
    if (timer !== undefined) clearTimeout(timer);
  };
}
