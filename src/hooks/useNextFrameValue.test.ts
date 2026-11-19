// ============================================================================
// TEST FILE for useNextFrameValue.ts
//
// WHAT THIS FILE DOES (in simple words):
// Tests `useNextFrameValue` to make sure its 1-frame delay behaves safely in
// tricky real-world phone situations.
//
// THE TWO MAIN IDEAS BEING TESTED:
// 1. Stuck frame recovery: if the phone drops or pauses an animation frame,
//    the backup timer still activates the screen (~100 ms later), and if that
//    late frame finally arrives afterwards, it does NOT activate a second time.
// 2. Rapid tab switching & unmount safety: if the user switches tabs quickly
//    (`false -> true -> false`) or closes the screen before the next frame
//    arrives, cancelled frames and timers NEVER update the hidden/closed screen.
// ============================================================================

// Node's strict assertion helper for checking expected vs actual test values.
import assert from 'node:assert/strict';

// Reads a source file from disk as text so the test can compile the hook on the fly.
import { readFileSync } from 'node:fs';

// Builds a full file path from the project's current working directory.
import { resolve } from 'node:path';

// Node's built-in test runner function.
import test from 'node:test';

// Runs compiled JavaScript inside a clean, isolated virtual machine context.
import { runInNewContext } from 'node:vm';

// The TypeScript compiler API, used here to convert `useNextFrameValue.ts` into runnable JS.
import ts from 'typescript';

// The real frame-scheduling helper used by `useNextFrameValue`.
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

// Mini test harness that simulates mounting `useNextFrameValue` inside React without needing a full DOM.
function mountHook(initial: boolean) {
  // Holds the hook's current `useState` value, starting at `initial`.
  let state = initial;

  // Counts how many times `setDeferred` (`useState` setter) was called.
  let writes = 0;

  // Remembers the dependency array (`[deferred, value]`) from the previous `useEffect` run.
  let previousDeps: unknown[] | undefined;

  // Stores the cleanup function returned by the latest `useEffect` run, if any.
  let cleanup: (() => void) | undefined;

  // Object that receives the exported `useNextFrameValue` function when the compiled file runs.
  const exports: Record<string, (value: boolean) => boolean> = {};

  // Lightweight fake `react` module providing just `useState` and `useEffect`.
  const react = {
    // Fake `useState`: returns `[currentState, setter]` and increments `writes` on every state update.
    useState: () => [state, (value: boolean) => { state = value; writes++; }],

    // Fake `useEffect`: re-runs `effect` only when `deps` changed compared to `previousDeps`.
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      // If `previousDeps` exists and every item matches the new `deps` with `Object.is`, skip re-running.
      if (previousDeps && deps.every((value, index) => Object.is(value, previousDeps![index]))) return;

      // Dependencies changed: run the previous effect's cleanup function first (just like React does).
      cleanup?.();

      // Save the new dependencies for the next render comparison.
      previousDeps = deps;

      // Run the new effect and save its returned cleanup function (if any).
      cleanup = effect();
    },
  };

  // Read `useNextFrameValue.ts`, compile TypeScript -> CommonJS JS, and execute it inside a fresh VM context.
  runInNewContext(ts.transpileModule(readFileSync(resolve(process.cwd(), 'src/hooks/useNextFrameValue.ts'), 'utf8'), {
    // Compile using CommonJS `require`/`exports` targeting modern ES2020 JavaScript.
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },

  // Pass `exports`, `globalThis` (so fake `requestAnimationFrame` is visible), and a custom `require` into the VM.
  }).outputText, {
    exports, globalThis,

    // Return our fake `react` when `'react'` is required, or `{ scheduleAfterVisualFrame }` for the local helper.
    require: (name: string) => name === 'react' ? react : { scheduleAfterVisualFrame },
  });

  // Return simple controls so each test can render, unmount, and inspect state writes.
  return {
    // Simulates rendering the component with a new `value` and returns what the hook returns.
    render: (value: boolean) => exports.useNextFrameValue(value),

    // Simulates unmounting the component by running the active `useEffect` cleanup function.
    unmount: () => cleanup?.(),

    // Exposes the live `writes` counter as a read-only getter property.
    get writes() { return writes; },
  };
}

// TEST 1: Even if `requestAnimationFrame` never fires, the fallback timer activates the screen once (and never twice).
test('screen activation recovers when the native frame callback never arrives', async () => {
  // Save whatever `requestAnimationFrame` existed before this test so we can restore it afterwards.
  const originalFrame = globalThis.requestAnimationFrame;

  // Variable to capture the animation-frame callback without running it automatically.
  let frame: FrameRequestCallback | undefined;

  // Replace `requestAnimationFrame` with a fake that captures `callback` and returns dummy frame ID `1`.
  globalThis.requestAnimationFrame = callback => { frame = callback; return 1; };

  // Mount the hook starting with `initial = false` (screen starts unfocused).
  const hook = mountHook(false);

  // Use `try / finally` so cleanup and restoring `requestAnimationFrame` always happen even if an assertion fails.
  try {
    // Rendering with `false` keeps the returned value `false`.
    assert.equal(hook.render(false), false);

    // Rendering with `true` still returns `false` on this immediate frame because activation is deferred.
    assert.equal(hook.render(true), false);

    // Wait 130 ms — longer than `scheduleAfterVisualFrame`'s 100 ms fallback recovery timer.
    await new Promise(resolve => setTimeout(resolve, 130));

    // Re-rendering with `true` must now return `true` because the fallback timer updated the state.
    assert.equal(hook.render(true), true, 'an interrupted frame must not leave the visible screen inactive');

    // Now manually fire the stalled animation frame late, passing timestamp `0`.
    frame?.(0);

    // Yield one macrotask tick (`0` ms) to let any scheduled follow-up timer run if it wasn't cancelled.
    await new Promise(resolve => setTimeout(resolve, 0));

    // Verify state was written only ONCE total — the late animation frame was ignored after fallback ran.
    assert.equal(hook.writes, 1, 'a late frame must not activate twice');
  } finally {
    // Run hook unmount cleanup.
    hook.unmount();

    // Restore the original `requestAnimationFrame` if one existed before this test.
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;

    // Otherwise remove our fake `requestAnimationFrame` property from `globalThis`.
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});

// TEST 2: Quick focus changes (`false -> true -> false`) or unmounting must cancel pending frames and fallback timers.
test('rapid focus changes and unmount cancel obsolete screen activation', async () => {
  // Save the original `requestAnimationFrame` so we can restore it in `finally`.
  const originalFrame = globalThis.requestAnimationFrame;

  // Array to collect every scheduled animation-frame callback in order.
  const frames: FrameRequestCallback[] = [];

  // Replace `requestAnimationFrame` with a fake that records each callback in `frames` and returns a unique ID.
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };

  // Mount the hook starting with `initial = false`.
  const hook = mountHook(false);

  // Ensure cleanup runs no matter what happens inside the test.
  try {
    // Initial render with `false` (screen is hidden).
    hook.render(false);

    // Focus turns `true` briefly -> schedules `frames[0]` and its 100 ms fallback timer.
    hook.render(true);

    // Focus immediately turns back to `false` -> effect cleanup cancels `frames[0]` and its fallback timer.
    hook.render(false);

    // Try firing the cancelled `frames[0]` callback anyway.
    frames[0]?.(0);

    // Wait 130 ms past the 100 ms fallback window to prove the fallback timer was cancelled too.
    await new Promise(resolve => setTimeout(resolve, 130));

    // The hook must still return `false`.
    assert.equal(hook.render(false), false);

    // Zero state writes should have happened.
    assert.equal(hook.writes, 0);

    // Now focus turns `true` again -> schedules a second callback (`frames[1]`).
    hook.render(true);

    // Immediately unmount the screen before `frames[1]` or its fallback timer can fire.
    hook.unmount();

    // Try firing the late `frames[1]` callback after unmount.
    frames[1]?.(0);

    // Wait 130 ms past the fallback window again.
    await new Promise(resolve => setTimeout(resolve, 130));

    // Still zero state writes — neither the late frame nor the fallback timer touched the unmounted screen.
    assert.equal(hook.writes, 0, 'cancelled fallback and late callbacks must not update a hidden/unmounted screen');
  } finally {
    // Ensure the hook is unmounted cleanly.
    hook.unmount();

    // Put back the original `requestAnimationFrame` if there was one.
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;

    // Otherwise delete our temporary `requestAnimationFrame` mock from `globalThis`.
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});
