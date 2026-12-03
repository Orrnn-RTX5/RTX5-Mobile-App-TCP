// ============================================================================
// FILE: src/state/themeMode.test.ts
//
// WHAT THIS FILE DOES:
// Unit tests for the two-phase theme clock (`setImmediateThemeMode`,
// `scheduleAfterImmediateThemePaint`, `useThemeModeState`), verifying that:
// 1. An interrupted `requestAnimationFrame` still settles `retainedThemeMode`
//    via the fallback timer without running post-paint tasks twice.
// 2. Post-paint theme work settles `themeMode` and `retainedThemeMode` together.
// 3. Rapid Light -> Dark reversals during a single paint frame resolve cleanly
//    so retained screens never stay on a stale theme.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the theme clock functions and Zustand store under test.
import {
  scheduleAfterImmediateThemePaint,
  setImmediateThemeMode,
  useThemeModeState,
} from './themeMode';

// Helper that awaits a single macrotask turn (`setTimeout(..., 0)`).
const waitForTimerTurn = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

// Test 1: If `requestAnimationFrame` never fires (or fires late), the fallback timeout still settles `retainedThemeMode` and runs queued post-paint work exactly once.
test('an interrupted frame cannot strand retained themes or repeat preference work', async () => {
  // Save the original `requestAnimationFrame` implementation.
  const originalFrame = globalThis.requestAnimationFrame;
  let frame: FrameRequestCallback | undefined;

  // Stub `requestAnimationFrame` to capture the callback without invoking it immediately.
  globalThis.requestAnimationFrame = callback => { frame = callback; return 1; };
  let writes = 0;
  try {
    // Initialize both immediate and retained theme clocks to `'dark'`.
    setImmediateThemeMode('dark', { deferRetained: false });

    // Switch immediate theme to `'light'` with deferred retained clock update.
    setImmediateThemeMode('light');

    // Queue a post-paint task.
    scheduleAfterImmediateThemePaint(() => { writes++; });

    // Before the frame or fallback timer fires, `retainedThemeMode` is still `'dark'`.
    assert.equal(useThemeModeState.getState().retainedThemeMode, 'dark');

    // Wait past the fallback timeout window (130ms).
    await new Promise(resolve => setTimeout(resolve, 130));

    // Verify `retainedThemeMode` settled to `'light'` and the post-paint task ran once.
    assert.equal(useThemeModeState.getState().retainedThemeMode, 'light');
    assert.equal(writes, 1);

    // Fire the late `requestAnimationFrame` callback and verify the task does not run a second time.
    frame?.(0);
    await waitForTimerTurn();
    assert.equal(writes, 1);
  } finally {
    // Restore default `'dark'` state and `requestAnimationFrame`.
    setImmediateThemeMode('dark', { deferRetained: false });
    globalThis.requestAnimationFrame = originalFrame;
  }
});

// Test 2: Calling `setImmediateThemeMode('light')` inside a `scheduleAfterImmediateThemePaint` callback updates both `themeMode` and `retainedThemeMode` when the frame flushes.
test('post-paint theme work settles the latest immediate and retained modes together', async () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const frameCallbacks: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = (callback) => {
    frameCallbacks.push(callback);
    return frameCallbacks.length;
  };

  try {
    setImmediateThemeMode('dark', { deferRetained: false });
    scheduleAfterImmediateThemePaint(() => {
      setImmediateThemeMode('light');
    });

    // Both clocks remain `'dark'` before the animation frame fires.
    assert.deepEqual(
      {
        immediate: useThemeModeState.getState().themeMode,
        retained: useThemeModeState.getState().retainedThemeMode,
      },
      { immediate: 'dark', retained: 'dark' },
    );

    assert.ok(frameCallbacks.length >= 1);

    // Flush the queued animation frames (bench + visual-frame flush) and macrotask turn.
    frameCallbacks.splice(0).forEach((callback) => callback(0));
    await waitForTimerTurn();

    // Verify both immediate and retained clocks settled to `'light'`.
    assert.deepEqual(
      {
        immediate: useThemeModeState.getState().themeMode,
        retained: useThemeModeState.getState().retainedThemeMode,
      },
      { immediate: 'light', retained: 'light' },
    );
  } finally {
    setImmediateThemeMode('dark', { deferRetained: false });
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  }
});

// Test 3: Toggling to `'light'` and then reversing back to `'dark'` inside `scheduleAfterImmediateThemePaint` leaves both clocks on `'dark'`.
test('a rapid reversal cannot leave retained screens on the stale theme', async () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const frameCallbacks: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = (callback) => {
    frameCallbacks.push(callback);
    return frameCallbacks.length;
  };

  try {
    setImmediateThemeMode('dark', { deferRetained: false });
    setImmediateThemeMode('light');
    scheduleAfterImmediateThemePaint(() => {
      setImmediateThemeMode('dark');
    });

    // Immediate clock is `'light'` while retained clock is still `'dark'`.
    assert.equal(useThemeModeState.getState().themeMode, 'light');
    assert.equal(useThemeModeState.getState().retainedThemeMode, 'dark');
    assert.ok(frameCallbacks.length >= 1);

    // Flush the queued animation frames (bench + visual-frame flush) and macrotask turn.
    frameCallbacks.splice(0).forEach((callback) => callback(0));
    await waitForTimerTurn();

    // Confirm both clocks settled on `'dark'`.
    assert.deepEqual(
      {
        immediate: useThemeModeState.getState().themeMode,
        retained: useThemeModeState.getState().retainedThemeMode,
      },
      { immediate: 'dark', retained: 'dark' },
    );
  } finally {
    setImmediateThemeMode('dark', { deferRetained: false });
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  }
});
