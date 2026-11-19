/**
 * ============================================================================
 * FILE: src/utils/startupWorkQueue.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `allowsStartupBackgroundWork` and `createStartupWorkQueue`
 * from `startupWorkQueue.ts` to verify that:
 *   1. Each idle turn evaluates at most one warmup task.
 *   2. Pausing eligibility (`canRun() === false` or `setActive(false)`) cancels
 *      pending callbacks and ignores stale already-dispatched callbacks.
 *   3. An in-flight async task finishes once, and the next task waits until
 *      eligibility resumes.
 *   4. Unmounting and remounting resumes from the next unfinished task without
 *      repeating already-completed tasks.
 *   5. Failed optional tasks report their error to `onError` without blocking
 *      subsequent tasks.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the startup background work predicate and queue factory under test.
import { allowsStartupBackgroundWork, createStartupWorkQueue } from './startupWorkQueue';

// Helper that yields one immediate turn to flush microtasks/Promises.
const flushPromises = () => new Promise<void>(resolve => setImmediate(resolve));

// Helper that constructs a controllable `createStartupWorkQueue` test fixture.
function fixture(tasks: Array<() => void | Promise<unknown>>) {
  let allowed = true;
  let serial = 0;
  const callbacks = new Map<number, () => void>();
  const errors: unknown[] = [];
  const queue = createStartupWorkQueue({
    tasks,
    canRun: () => allowed,
    schedule: (callback) => {
      const id = ++serial;
      callbacks.set(id, callback);
      return () => { callbacks.delete(id); };
    },
    onError: error => errors.push(error),
  });

  return {
    queue, callbacks, errors,
    setAllowed(value: boolean) { allowed = value; queue.refresh(); },
    runIdleTurn() {
      const entry = callbacks.entries().next().value;
      assert.ok(entry, 'an idle callback should be pending');
      callbacks.delete(entry[0]);
      entry[1]();
    },
  };
}

// Test 1: Verify tasks execute one by one across consecutive idle turns.
test('module warmup evaluates only one module in each idle turn', async () => {
  const loaded: number[] = [];
  const f = fixture([0, 1, 2].map(index => () => { loaded.push(index); }));
  f.queue.setActive(true);
  assert.equal(f.callbacks.size, 1);
  assert.deepEqual(loaded, []);
  f.runIdleTurn();
  await flushPromises();
  assert.deepEqual(loaded, [0]);
  assert.equal(f.callbacks.size, 1);
  f.runIdleTurn();
  await flushPromises();
  assert.deepEqual(loaded, [0, 1]);
  f.runIdleTurn();
  await flushPromises();
  assert.deepEqual(loaded, [0, 1, 2]);
  assert.equal(f.callbacks.size, 0);
});

// Test 2: Verify `setAllowed(false)` cancels scheduled callbacks and invalidates stale callbacks via generation counter.
test('auth/background pause cancels queued work and rejects an already-dispatched stale callback', async () => {
  let loads = 0;
  const f = fixture([() => { loads += 1; }]);
  f.queue.setActive(true);
  const staleCallback = f.callbacks.values().next().value!;
  f.setAllowed(false);
  assert.equal(f.callbacks.size, 0);
  staleCallback();
  await flushPromises();
  assert.equal(loads, 0);
  f.setAllowed(true);
  f.runIdleTurn();
  await flushPromises();
  assert.equal(loads, 1);
});

// Test 3: Verify an in-flight async task completes, while the next task waits until `allowed` becomes `true` again.
test('an in-flight import finishes once but its successor waits for eligibility to resume', async () => {
  const loaded: number[] = [];
  let finish!: () => void;
  const f = fixture([
    () => { loaded.push(0); return new Promise<void>(resolve => { finish = resolve; }); },
    () => { loaded.push(1); },
  ]);

  f.queue.setActive(true);
  f.runIdleTurn();
  f.setAllowed(false);
  finish();
  await flushPromises();
  assert.deepEqual(loaded, [0]);
  assert.equal(f.callbacks.size, 0);
  f.setAllowed(true);
  f.runIdleTurn();
  await flushPromises();
  assert.deepEqual(loaded, [0, 1]);
});

// Test 4: Verify toggling `setActive(false)` then `setActive(true)` resumes from `nextIndex` without re-running finished tasks.
test('unmount and remount resume unfinished modules without repeating completed modules', async () => {
  const loaded: number[] = [];
  const f = fixture([0, 1].map(index => () => { loaded.push(index); }));
  f.queue.setActive(true);
  f.runIdleTurn();
  await flushPromises();
  f.queue.setActive(false);
  assert.equal(f.callbacks.size, 0);
  f.queue.setActive(true);
  f.queue.setActive(true);
  assert.equal(f.callbacks.size, 1);
  f.runIdleTurn();
  await flushPromises();
  assert.deepEqual(loaded, [0, 1]);
});

// Test 5: Verify a throwing task invokes `onError` and still advances `nextIndex` to run subsequent tasks.
test('failed optional imports cannot block later warmups', async () => {
  const failure = new Error('optional module unavailable');
  let laterLoaded = false;
  const f = fixture([() => { throw failure; }, () => { laterLoaded = true; }]);
  f.queue.setActive(true);
  f.runIdleTurn();
  await flushPromises();
  f.runIdleTurn();
  await flushPromises();
  assert.deepEqual(f.errors, [failure]);
  assert.equal(laterLoaded, true);
});

// Test 6: Verify `allowsStartupBackgroundWork` returns `true` only when `appState` is `'active'`/`null`, `authScreen` is `'guest'`/`'ready'`, and `hasVerifiedBroker` is `true`.
test('startup prewarming only runs outside authentication with verified broker and foreground demand', () => {
  for (const screen of ['guest', 'ready']) {
    assert.equal(allowsStartupBackgroundWork('active', screen, true), true);
    assert.equal(allowsStartupBackgroundWork(null, screen, true), true);
    assert.equal(allowsStartupBackgroundWork('background', screen, true), false);
    assert.equal(allowsStartupBackgroundWork('inactive', screen, true), false);
    assert.equal(allowsStartupBackgroundWork('active', screen, false), false);
  }

  for (const screen of ['choice', 'login', 'demo', 'submitting', 'hydrating', 'recoverable-error']) {
    assert.equal(allowsStartupBackgroundWork('active', screen, true), false);
  }
});
