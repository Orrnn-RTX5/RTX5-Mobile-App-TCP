// ============================================================================
// FILE: src/utils/afterVisualFrame.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/afterVisualFrame.ts`. It verifies that
//   `scheduleAfterVisualFrame` waits until after `requestAnimationFrame` + a
//   macrotask (`setTimeout(..., 0)`) before running work, respects cancellation
//   both before and after `rAF`, and still fires once via its bounded fallback
//   timer if the native animation frame queue stalls.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduleAfterVisualFrame } from './afterVisualFrame';

// Verify normal `rAF` + post-paint macrotask execution and cancellation at every stage.
test('after-paint work runs once, and cancellation works before and after rAF', async () => {
  // Save original `requestAnimationFrame` and `cancelAnimationFrame` globals.
  const originalFrame = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;

  // Stub `requestAnimationFrame` / `cancelAnimationFrame` with an in-memory map of frame callbacks.
  globalThis.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  globalThis.cancelAnimationFrame = key => { if (typeof key === 'number') frames.delete(key); };
  let calls = 0;
  const cancels: Array<() => void> = [];
  try {
    // 1. Schedule work and verify it does NOT run synchronously or during `rAF` (which runs before paint).
    cancels.push(scheduleAfterVisualFrame(() => calls++, 30));
    assert.equal(calls, 0);
    frames.get(1)?.(0);
    assert.equal(calls, 0, 'rAF runs before paint');

    // After the post-rAF `setTimeout(..., 0)` macrotask flushes, the action runs exactly once.
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(calls, 1);

    // 2. Schedule work and cancel it BEFORE `rAF` fires; the frame callback must be removed.
    const before = scheduleAfterVisualFrame(() => calls++, 30);
    cancels.push(before);
    before();
    assert.equal(frames.has(2), false);

    // 3. Schedule work, fire `rAF`, and cancel it BEFORE the post-rAF macrotask or fallback timer fires.
    const after = scheduleAfterVisualFrame(() => calls++, 30);
    cancels.push(after);
    frames.get(3)?.(0);
    after();
    await new Promise(resolve => setTimeout(resolve, 45));
    assert.equal(calls, 1, 'cancelled actions and completed fallbacks must not run');
  } finally {
    // Clean up any remaining timers and restore globals.
    cancels.forEach(cancel => cancel());
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');

    if (originalCancel) globalThis.cancelAnimationFrame = originalCancel;
    else Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
  }
});

// Verify that if `requestAnimationFrame` never fires, the fallback timeout runs the action once and suppresses late `rAF`.
test('a dropped native frame still completes once within the fallback window', async () => {
  const originalFrame = globalThis.requestAnimationFrame;
  let callback: FrameRequestCallback | undefined;

  // Capture the frame callback without invoking it, simulating a stalled native frame queue.
  globalThis.requestAnimationFrame = action => { callback = action; return 1; };
  let calls = 0;
  const cancel = scheduleAfterVisualFrame(() => calls++, 20);
  try {
    // Wait past the 20ms fallback window; the callback must have executed once.
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(calls, 1);

    // If the delayed `rAF` finally fires later, the action must NOT run a second time.
    callback?.(0);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(calls, 1);
  } finally {
    cancel();
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});
