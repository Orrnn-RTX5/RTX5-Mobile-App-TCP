// ============================================================================
// FILE: src/query/coalescedSessionRefresh.test.ts
// PURPOSE: Unit tests for `createCoalescedSessionRefreshScheduler`. Verifies
//          that burst refresh requests collapse into a single execution,
//          requests arriving mid-flight schedule at most one trailing refresh,
//          different owners/namespaces stay isolated, cancellation aborts
//          pending timers, and rejected refreshes do not wedge future batches.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { createCoalescedSessionRefreshScheduler } from './coalescedSessionRefresh.ts';

// Helper that polls `condition()` every 1ms until it becomes true or `timeoutMs` elapses.
const waitUntil = async (condition: () => boolean, timeoutMs = 1_000) => {
  const startedAt = Date.now();
  while (!condition()) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error('Timed out waiting for coalesced refresh');
    }

    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
};

// Verify that 50 synchronous `schedule` calls for the same owner + namespace coalesce into 1 execution.
test('50 refresh requests in one burst collapse into one refresh', async () => {
  const scheduler = createCoalescedSessionRefreshScheduler(0);
  const owner = {};
  let refreshCalls = 0;

  for (let index = 0; index < 50; index += 1) {
    scheduler.schedule(owner, 'session-a', () => {
      refreshCalls += 1;
    });
  }

  await waitUntil(() => refreshCalls === 1);
  await new Promise<void>((resolve) => setTimeout(resolve, 5));
  assert.equal(refreshCalls, 1);
});

// Verify that 50 requests arriving while the first refresh is still in flight produce exactly 1 trailing refresh.
test('requests arriving during a refresh produce only one trailing refresh', async () => {
  const scheduler = createCoalescedSessionRefreshScheduler(0);
  const owner = {};
  let refreshCalls = 0;
  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  // Start the first refresh and hold it open on `firstGate`.
  scheduler.schedule(owner, 'session-a', async () => {
    refreshCalls += 1;
    await firstGate;
  });

  await waitUntil(() => refreshCalls === 1);

  // Enqueue 50 more requests while the first refresh is in flight.
  for (let index = 0; index < 50; index += 1) {
    scheduler.schedule(owner, 'session-a', () => {
      refreshCalls += 1;
    });
  }

  assert.equal(refreshCalls, 1);

  // Release the first refresh and confirm exactly one trailing refresh runs.
  releaseFirst();

  await waitUntil(() => refreshCalls === 2);
  await new Promise<void>((resolve) => setTimeout(resolve, 5));
  assert.equal(refreshCalls, 2);
});

// Verify that distinct `(owner, namespace)` pairs each run their own independent refresh task.
test('different owners and namespaces never share a refresh batch', async () => {
  const scheduler = createCoalescedSessionRefreshScheduler(0);
  const ownerA = {};
  const ownerB = {};
  const calls: string[] = [];

  scheduler.schedule(ownerA, 'session-a', () => calls.push('a'));
  scheduler.schedule(ownerA, 'session-b', () => calls.push('b'));
  scheduler.schedule(ownerB, 'session-a', () => calls.push('c'));

  await waitUntil(() => calls.length === 3);
  assert.deepEqual([...calls].sort(), ['a', 'b', 'c']);
});

// Verify that `cancel(owner, namespace)` clears the pending timer before the refresh callback fires.
test('cancel removes a pending refresh before it can run', async () => {
  const scheduler = createCoalescedSessionRefreshScheduler(5);
  const owner = {};
  let refreshCalls = 0;

  scheduler.schedule(owner, 'session-a', () => {
    refreshCalls += 1;
  });

  scheduler.cancel(owner, 'session-a');
  await new Promise<void>((resolve) => setTimeout(resolve, 15));

  assert.equal(refreshCalls, 0);
});

// Verify that a throwing refresh task invokes `onError` and clears `inFlight` so subsequent schedules still run.
test('a rejected refresh is contained and a later batch can still run', async () => {
  const scheduler = createCoalescedSessionRefreshScheduler(0);
  const owner = {};
  let errors = 0;
  let successfulCalls = 0;

  scheduler.schedule(
    owner,
    'session-a',
    async () => {
      throw new Error('refresh failed');
    },
    () => {
      errors += 1;
    },
  );

  await waitUntil(() => errors === 1);
  scheduler.schedule(owner, 'session-a', () => {
    successfulCalls += 1;
  });

  await waitUntil(() => successfulCalls === 1);

  assert.equal(errors, 1);
});

test('deferred refresh waits until busy gate clears and runs one coalesced refresh via wakeup listener', async () => {
  let busy = true;
  const listeners = new Set<() => void>();
  const scheduler = createCoalescedSessionRefreshScheduler(0, {
    shouldDefer: () => busy,
    deferRetryMs: 5_000,
    subscribeWakeup: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  });

  const owner = {};
  let refreshes = 0;

  for (let i = 0; i < 10; i += 1) {
    scheduler.schedule(owner, 'session-a', () => { refreshes += 1; });
  }

  await new Promise<void>((resolve) => setTimeout(resolve, 15));
  assert.equal(refreshes, 0, 'background refreshes must stay deferred while burst orders are active');

  busy = false;
  listeners.forEach((listener) => listener());
  await waitUntil(() => refreshes === 1);
  assert.equal(refreshes, 1);
});
