// =============================================================================
// FILE: chartSpecificationCountdown.test.ts
//
// Tests for the countdown on the Chart Specification screen (opened from the Chart "More" menu).
// It shows the time left until the market session closes (or opens), as "hh:mm:ss", and "--:--:--"
// when there is nothing to count. How it checks: it reads ChartSpecificationScreen.tsx as text,
// cuts out the countdown formatter and the real countdown effect, compiles them and runs them with
// a fake host:
// a fake clock, fake timers and a fake app state (foreground / background). This avoids needing a
// phone to run the screen. Rules protected here:
// - it updates on each whole second and stops at the deadline;
// - it pauses in the background and is correct again at once on return;
// - a hidden screen does no timer work, and leaving the screen cancels everything;
// - a time already passed shows the placeholder and starts no timer.
// =============================================================================

// Test tools, file reading helpers and the TypeScript compiler.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

// Read the screen and cut out the countdown formatter and the countdown effect.
// Execute the actual React effect with deterministic lifecycle/clock hosts;
// importing the screen itself would require an Android/iOS native runtime.
const source = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartSpecificationScreen.tsx'), 'utf8');
const formatter = source.slice(source.indexOf('function fmtCountdown('), source.indexOf('export function ChartSpecificationScreen'));
const effectStart = source.indexOf('  useEffect(() => {', source.indexOf('const [countdown, setCountdown]'));
const effect = source.slice(effectStart, source.indexOf('\n  const volumeBounds', effectStart));

// The effect must rerun when focus or the target time changes.
assert.match(effect, /\[isScreenFocused, targetTs\]/);

// Compile both pieces and wrap them in a function that receives fake versions of everything.
const compiled = ts.transpileModule(formatter + effect, {
  compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText;

const runEffect = new Function('useEffect', 'AppState', 'targetTs', 'isScreenFocused', 'setCountdown', 'Date', 'setTimeout', 'clearTimeout', compiled);

// Helper: run the effect with a fake host. The clock starts at 10.25 seconds and the target is 13
// seconds, so about 3 seconds are left. It records every countdown text shown.
function createHost(focused = true, targetTs = 13) {
  let now = 10_250;
  let nextTimerId = 0;
  let cleanup: (() => void) | undefined;
  const updates: string[] = [];
  const timers = new Map<number, { due: number; run: () => void }>();
  const listeners = new Set<(state: string) => void>();

  // A fake app state that can switch between active and background and tell its listeners.
  const appState = {
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };

  // Run the effect: the fake "useEffect" runs it at once and keeps its clean-up function. Timers
  // are stored with their due time so the test can move time forward.
  runEffect(
    (effectCallback: () => (() => void) | undefined) => { cleanup = effectCallback(); },
    appState, targetTs, focused, (value: string) => updates.push(value), { now: () => now },
    (run: () => void, delay: number) => { const id = ++nextTimerId; timers.set(id, { due: now + delay, run }); return id; },
    (id: number) => timers.delete(id),
  );

  return {
    updates,
    timers,
    listeners,
    cleanup: () => cleanup?.(),

    // Change the app state and tell the listeners.
    setAppState: (state: string) => {
      appState.currentState = state;
      for (const listener of listeners) listener(state);
    },

    // Move the fake clock forward, running every timer that falls due on the way, in time order.
    advance: (ms: number) => {
      const until = now + ms;
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
        if (!next || next[1].due > until) break;
        timers.delete(next[0]);
        now = next[1].due;
        next[1].run();
      }

      now = until;
    },
  };
}

// It starts at 3 seconds, then shows 2, 1 and the placeholder at each whole second, then has no
// timer left. Much later nothing more happens.
test('specification countdown ticks on second boundaries and retires at the deadline', () => {
  const host = createHost();
  assert.deepEqual(host.updates, ['00:00:03']);
  host.advance(2_750);
  assert.deepEqual(host.updates, ['00:00:03', '00:00:02', '00:00:01', '--:--:--']);
  assert.equal(host.timers.size, 0);
  host.advance(60_000);
  assert.equal(host.updates.length, 4);
  host.cleanup();
});

// In the background no timer runs and nothing updates. Back in the foreground the right value (1
// second) shows at once, and the countdown then finishes normally.
test('specification countdown pauses in background and recomputes immediately on resume', () => {
  const host = createHost();
  host.advance(250);
  host.setAppState('background');
  assert.equal(host.timers.size, 0);
  host.advance(2_000);
  assert.deepEqual(host.updates, ['00:00:03']);
  host.setAppState('active');
  assert.equal(host.updates.at(-1), '00:00:01');
  host.advance(500);
  assert.equal(host.updates.at(-1), '--:--:--');
  assert.equal(host.timers.size, 0);
  host.cleanup();
});

// A screen that is not focused starts no timers, no listeners and no updates. A focused screen
// that is cleaned up (the user left) removes its timer and listener, and later events do nothing.
test('hidden specification screens do no timer work and blur cleanup cancels all pending work', () => {
  const hidden = createHost(false);
  assert.equal(hidden.timers.size, 0);
  assert.equal(hidden.listeners.size, 0);
  assert.equal(hidden.updates.length, 0);
  const visible = createHost();
  visible.cleanup();
  assert.equal(visible.timers.size, 0);
  assert.equal(visible.listeners.size, 0);
  visible.advance(10_000);
  visible.setAppState('active');
  assert.equal(visible.updates.length, 1);
});

// A target time already in the past shows the placeholder and starts no timer.
test('already expired targets render the existing placeholder without scheduling work', () => {
  const host = createHost(true, 9);
  assert.deepEqual(host.updates, ['--:--:--']);
  assert.equal(host.timers.size, 0);
  host.cleanup();
});
