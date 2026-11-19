// ============================================================================
// FILE: src/utils/actionLatency.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/actionLatency.ts`. It verifies that `runImmediateAction`
//   executes callbacks synchronously without allocating `requestAnimationFrame`
//   timers unless `EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS=true` is explicitly set.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { runImmediateAction, scheduleActionLatencyCheck } from './actionLatency';

// Verify that normal dev runs do not schedule frame callbacks unless action latency profiling is opted into.
test('ordinary actions execute immediately without allocating profiling callbacks', () => {
  // Capture original globals and environment variable so they can be restored in `finally`.
  const originalDev = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
  const originalRaf = globalThis.requestAnimationFrame;
  const originalSetting = process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS;
  let scheduledFrames = 0;

  // Stub `requestAnimationFrame` to count how many profiling frames get scheduled.
  globalThis.requestAnimationFrame = () => { scheduledFrames++; return scheduledFrames; };

  // Simulate a `__DEV__ = true` development environment with action latency logging disabled by default.
  Object.defineProperty(globalThis, '__DEV__', { configurable: true, value: true });
  delete process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS;
  try {
    const events: string[] = [];

    // Running an action should execute synchronously, return its result, and schedule 0 animation frames.
    assert.equal(runImmediateAction('sidebar.menu.help', () => { events.push('opened'); return 42; }), 42);
    assert.deepEqual(events, ['opened']);
    assert.equal(scheduledFrames, 0);

    // Throwing inside `runImmediateAction` should propagate the error without scheduling any frame callback.
    assert.throws(() => runImmediateAction('action.error', () => { throw new Error('original'); }), /original/);
    assert.equal(scheduledFrames, 0);

    // When `EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS` is explicitly set to 'true', frame profiling activates.
    process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS = 'true';
    scheduleActionLatencyCheck('test.action', performance.now());
    assert.equal(scheduledFrames, 1, 'profiling remains available when explicitly enabled');
  } finally {
    // Restore `__DEV__`, `requestAnimationFrame`, and environment variable after the test completes.
    if (originalDev) Object.defineProperty(globalThis, '__DEV__', originalDev);
    else Reflect.deleteProperty(globalThis, '__DEV__');

    if (originalRaf) globalThis.requestAnimationFrame = originalRaf;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');

    if (originalSetting === undefined) delete process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS;
    else process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS = originalSetting;
  }
});
