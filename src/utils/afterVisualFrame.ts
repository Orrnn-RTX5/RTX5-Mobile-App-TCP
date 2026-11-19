// ============================================================================
// FILE: src/utils/afterVisualFrame.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   This file schedules deferred callbacks to run *after* one or more visual
//   frames have painted (`requestAnimationFrame` followed by `setTimeout(..., 0)`),
//   with a bounded fallback timer (`fallbackMs = 100`) in case the native frame
//   queue stalls.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used across navigation controllers (bottom tabs, sidebar destinations,
//     Brokers/Broker Detail/Register launch hosts, and deferred route mounts)
//     so optimistic native layer reveals paint on screen FIRST before heavy
//     React navigation commits or data fetches run.
// ============================================================================

/** Yield past paint, with a bounded fallback if the native frame queue stalls. */
export function scheduleAfterVisualFrame(action: () => void, fallbackMs = 100): () => void {
  // Delegate to the multi-frame helper with `frameCount = 1`.
  return scheduleAfterVisualFrames(action, 1, fallbackMs);
}

/** Keep multi-frame visual handoffs bounded even if either frame is dropped. */
export function scheduleAfterVisualFrames(action: () => void, frameCount = 2, fallbackMs = 100): () => void {
  // Guard flag ensuring `action()` runs at most once and cannot run after cancellation.
  let finished = false;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;

  // Cancels any pending animation frame, post-frame macrotask timer, and fallback timeout.
  const cancel = () => {
    finished = true;
    if (frame !== undefined) globalThis.cancelAnimationFrame?.(frame);
    if (timer !== undefined) clearTimeout(timer);
    if (fallback !== undefined) clearTimeout(fallback);
  };

  // Executes `action()` once and cleans up all timers/frame handles.
  const run = () => {
    if (finished) return;
    cancel();
    action();
  };

  // When `requestAnimationFrame` is available, count down `frameCount` frames and then yield one macrotask past paint.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    fallback = setTimeout(run, fallbackMs);
    let remainingFrames = Math.max(1, frameCount);
    const requestNextFrame = () => {
      frame = globalThis.requestAnimationFrame(() => {
        frame = undefined;
        if (finished) return;
        if (--remainingFrames > 0) requestNextFrame();
        else timer = setTimeout(run, 0);
      });
    };

    requestNextFrame();
  } else {
    // Fallback for environments without `requestAnimationFrame` (e.g., headless tests).
    timer = setTimeout(run, 0);
  }

  return cancel;
}
