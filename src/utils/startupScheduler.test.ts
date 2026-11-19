/**
 * ============================================================================
 * FILE: src/utils/startupScheduler.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `scheduleAfterFirstFrame` and `scheduleIdleWork` from
 * `startupScheduler.ts` to verify that:
 *   1. Multiple optional warmup jobs queued via `scheduleIdleWork` run one per
 *      idle/painted frame rather than all bursting in the same frame.
 *   2. If a native `requestIdleCallback` is dropped by the runtime, the bounded
 *      timeout timer recovers and executes the work exactly once (and honours
 *      shorter deadlines and cancellations).
 *   3. Dropped animation frames or exceptions thrown by one optional job never
 *      strand subsequent warmup jobs in the queue.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the frame and idle work schedulers under test.
import { scheduleAfterFirstFrame, scheduleIdleWork } from './startupScheduler';

// Helper that waits one 0ms macrotask turn so frame-scheduled callbacks settle.
const timerTurn = () => new Promise(resolve => setTimeout(resolve, 0));

// Test 1: Verify `scheduleIdleWork` runs at most one queued job per painted frame when `requestIdleCallback` is absent.
test('optional warmups yield between jobs rather than all starting in one painted frame', async () => {
  const originalFrame = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  const originalIdle = globalThis.requestIdleCallback;
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;

  // Stub `requestAnimationFrame` and remove `requestIdleCallback` to test the frame-by-frame fallback path.
  globalThis.requestAnimationFrame = callback => { frames.set(++nextId, callback); return nextId; };
  globalThis.cancelAnimationFrame = id => { if (typeof id === 'number') frames.delete(id); };
  Reflect.deleteProperty(globalThis, 'requestIdleCallback');
  const calls: number[] = [];
  const cancels: Array<() => void> = [];

  // Simulates one painted frame + macrotask turn.
  const paint = async () => {
    const callbacks = Array.from(frames.values());
    frames.clear();
    callbacks.forEach(callback => callback(0));
    await timerTurn();
  };

  try {
    // Queue 3 idle jobs at once; only 1 animation frame should be requested initially.
    cancels.push(scheduleIdleWork(() => { calls.push(1); }));
    cancels.push(scheduleIdleWork(() => { calls.push(2); }));
    cancels.push(scheduleIdleWork(() => { calls.push(3); }));
    assert.equal(frames.size, 1);

    // First paint executes only job 1.
    await paint();
    assert.deepEqual(calls, [1]);

    // Second paint executes job 2.
    await paint();
    assert.deepEqual(calls, [1, 2]);

    // Cancelling job 3 before the third paint cancels the pending animation frame.
    cancels[2]();
    assert.equal(frames.size, 0, 'cancelling the last job releases the scheduled callback');
    await paint();
    assert.deepEqual(calls, [1, 2]);
  } finally {
    cancels.forEach(cancel => cancel());
    globalThis.requestAnimationFrame = originalFrame;
    globalThis.cancelAnimationFrame = originalCancel;
    globalThis.requestIdleCallback = originalIdle;
  }
});

// Test 2: Verify `scheduleIdleWork` recovers via timeout when `requestIdleCallback` never fires, re-arms for shorter deadlines, and respects cancellation.
test('a lost native idle callback recovers once and honours shorter deadlines and cancellation', async () => {
  const originalIdle = globalThis.requestIdleCallback;
  const originalCancel = globalThis.cancelIdleCallback;
  const callbacks: IdleRequestCallback[] = [];

  // Stub `requestIdleCallback` to capture callbacks without invoking them.
  globalThis.requestIdleCallback = callback => { callbacks.push(callback); return callbacks.length; };
  globalThis.cancelIdleCallback = () => {};
  const calls: string[] = [];
  const cancels: Array<() => void> = [];
  try {
    // Queue a long-timeout job (10s) followed by a short-timeout job (20ms).
    cancels.push(scheduleIdleWork(() => { calls.push('first'); }, { timeoutMs: 10_000 }));
    cancels.push(scheduleIdleWork(() => { calls.push('second'); }, { timeoutMs: 20 }));

    // Wait 65ms so the shorter deadline triggers the idle turn and drains both jobs.
    await new Promise(resolve => setTimeout(resolve, 65));
    assert.deepEqual(calls, ['first', 'second']);

    // Firing the late idle callbacks afterward must not run the jobs a second time.
    callbacks.forEach(callback => callback({ didTimeout: true, timeRemaining: () => 0 }));
    assert.deepEqual(calls, ['first', 'second'], 'late idle callbacks cannot run work twice');

    // Verify cancelling a delayed job before its delay expires prevents it from running.
    const cancel = scheduleIdleWork(() => { calls.push('cancelled'); }, { delayMs: 10, timeoutMs: 10 });
    cancels.push(cancel);
    cancel();
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.deepEqual(calls, ['first', 'second']);
  } finally {
    cancels.forEach(cancel => cancel());
    globalThis.requestIdleCallback = originalIdle;
    globalThis.cancelIdleCallback = originalCancel;
  }
});

// Test 3: Verify sync and async errors thrown by scheduled jobs are caught and logged without blocking later jobs.
test('lost first frames and failing optional work cannot strand later warmups', async () => {
  const originalFrame = globalThis.requestAnimationFrame;
  const originalIdle = globalThis.requestIdleCallback;
  const originalError = console.error;

  // Stub RAF to never fire (forcing fallback timers) and remove requestIdleCallback.
  globalThis.requestAnimationFrame = () => 1;
  Reflect.deleteProperty(globalThis, 'requestIdleCallback');
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };
  let calls = 0;

  // Queue a first-frame job, a throwing sync idle job, a rejecting async idle job, and a healthy trailing idle job.
  const cancels = [
    scheduleAfterFirstFrame(() => { calls++; }),
    scheduleIdleWork(() => { throw new Error('optional work failed'); }),
    scheduleIdleWork(async () => { throw new Error('optional async work failed'); }),
    scheduleIdleWork(() => { calls++; }),
  ];

  try {
    // Wait for all fallback timers to complete.
    await new Promise(resolve => setTimeout(resolve, 360));

    // Both healthy jobs ran (`calls === 2`) and both errors were caught and logged (`errors.length === 2`).
    assert.equal(calls, 2);
    assert.equal(errors.length, 2);
  } finally {
    cancels.forEach(cancel => cancel());
    globalThis.requestAnimationFrame = originalFrame;
    globalThis.requestIdleCallback = originalIdle;
    console.error = originalError;
  }
});
