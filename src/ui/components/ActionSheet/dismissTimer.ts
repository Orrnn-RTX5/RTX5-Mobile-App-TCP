// =============================================================================
// FILE: src/ui/components/ActionSheet/dismissTimer.ts
//
// What this file does in the UI (in simple words):
// Schedules UI callbacks to run 1 or 2 display frames (`requestAnimationFrame`)
// after an ActionSheet begins closing:
//
// 1. `scheduleDismissSettledAction` (1 frame):
//    When `runActionAfterClose` is enabled, defers the tapped button's action
//    by 1 animation frame so the sheet's close transition starts immediately
//    without stalling on heavy route/state work in the same touch frame.
// 2. `scheduleActionSheetVisualHandoffCloseCommit` (2 frames):
//    When handing off from the ActionSheet to a pre-mounted retained screen
//    (where the native sheet host is hidden synchronously via `setNativeProps`),
//    waits 2 visual frames so the new destination screen paints first before
//    React runs the heavier `onClose()` state cleanup.
// =============================================================================

/**
 * Schedule a callback after the action sheet has started the closed render
 * path. One frame keeps route work out of the opening/closing gesture frame
 * without adding a visible delay.
 */
// Number of display frames (1) to wait before firing a post-dismiss action callback.
const ACTION_SHEET_DISMISS_SETTLE_FRAMES = 1;

// Number of display frames (2) to wait before committing React close state after a synchronous visual handoff.
const ACTION_SHEET_VISUAL_HANDOFF_CLOSE_FRAMES = 2;

// Fallback delay in milliseconds (~60fps = 16ms) used only when `requestAnimationFrame` is unavailable.
const ACTION_SHEET_FRAME_FALLBACK_MS = 16;

// Internal helper that counts down `frameCount` animation frames before invoking `callback`, and returns a cancel function.
function scheduleAfterFrames(callback: () => void, frameCount: number): () => void {
  // Tracks whether the caller cancelled this scheduled callback before it fired.
  let cancelled = false;

  // Holds the fallback `setTimeout` ID if `requestAnimationFrame` is not present.
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  // Holds the active `requestAnimationFrame` ID so we can cancel it on cleanup.
  let frameHandle: number | null = null;

  // Counter tracking how many visual frames remain before we execute `callback()`.
  let framesRemaining = frameCount;

  // Advances the countdown by one animation frame on each tick.
  const step = () => {
    // Do nothing if the timer was already cancelled.
    if (cancelled) {
      return;
    }

    // Once all requested visual frames have elapsed, run the target callback.
    if (framesRemaining <= 0) {
      callback();
      return;
    }

    // Decrement the remaining frame counter by one.
    framesRemaining -= 1;

    // Schedule the next tick on the browser/React Native display vsync via `requestAnimationFrame`.
    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameHandle = globalThis.requestAnimationFrame(step);
      return;
    }

    // Fallback to a 16ms timer in non-UI environments where `requestAnimationFrame` is not defined.
    timeoutHandle = setTimeout(step, ACTION_SHEET_FRAME_FALLBACK_MS);
  };

  // Start the frame countdown immediately.
  step();

  // Return a cleanup function that cancels any pending animation frame or timeout.
  return () => {
    cancelled = true;

    if (frameHandle !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(frameHandle);
    }

    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  };
}

// Schedules `callback` to run after 1 visual frame so the ActionSheet close transition starts without frame drops.
export function scheduleDismissSettledAction(callback: () => void): () => void {
  return scheduleAfterFrames(callback, ACTION_SHEET_DISMISS_SETTLE_FRAMES);
}

/**
 * A route-shaped retained shell must paint before closing the React-owned
 * ActionSheet state. The native sheet host is already hidden synchronously;
 * these two frames only postpone its heavier reconciliation cleanup.
 */
// Schedules `callback` (typically `onClose()`) after 2 visual frames so a retained destination screen paints before React unmounts/cleans up sheet state.
export function scheduleActionSheetVisualHandoffCloseCommit(
  callback: () => void,
): () => void {
  return scheduleAfterFrames(callback, ACTION_SHEET_VISUAL_HANDOFF_CLOSE_FRAMES);
}
