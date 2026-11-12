// =================================================================================================
// TEST FILE: marketOrderReconciliationCoordinator.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests marketOrderReconciliationCoordinator.ts (the code that groups many fast orders so that
// only ONE positions read is done after them). It checks that:
//   - 50 overlapping orders cause one shared positions read, and sending never waits for it,
//   - a newer order makes an older read "not current" and a second read is done,
//   - an order that was never sent opens its barrier at once,
//   - nothing is saved when the user leaves the account session, but all barriers still open.
//
// WORDS: "barrier" = a lock every order holds while it is handled. "release" = open the lock again.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test
//   src/api/orders/marketOrderReconciliationCoordinator.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';
// "test" registers one test case: a name and a function to run.
import test from 'node:test';
// The two functions that are being tested.
import {
  beginCoalescedMarketOrderReconciliation,
  resetMarketOrderReconciliationCoordinatorForTests,
} from './marketOrderReconciliationCoordinator.ts';

// Helper: wait two very small steps, so that promise callbacks which are already waiting get time
// to run.
const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

// After every test, clear all batches, so the tests do not affect each other.
test.afterEach(() => {
  resetMarketOrderReconciliationCoordinatorForTests();
});

// TEST 1: 50 orders that overlap must cause only ONE positions read, and the orders themselves must
// not wait for it.
test('50 overlapping order transports share one trailing reconciliation without delaying transport', async () => {
  // Counts how many times the positions read ran.
  let reconciliationCalls = 0;
  // A gate that keeps the fake positions read waiting until the test opens it.
  let releaseReconciliation: () => void = () => {};
  const reconciliationGate = new Promise<void>((resolve) => {
    releaseReconciliation = resolve;
  });
  // Records which barriers were opened, in order.
  const released: number[] = [];
  // 50 orders join the same batch (they use the same ownerKey).
  const handles = Array.from({ length: 50 }, (_, index) => (
    beginCoalescedMarketOrderReconciliation({
      ownerKey: 'broker:10001:g1',
      isOwnerCurrent: () => true,
      // The fake positions read: count the call, check that it got 50 answers and is the current
      // read, wait at the gate, then check that it is still the current read.
      reconcile: async (evidence, isBatchCurrent) => {
        reconciliationCalls += 1;
        assert.equal(evidence.length, 50);
        assert.equal(isBatchCurrent(), true);
        await reconciliationGate;
        assert.equal(isBatchCurrent(), true);
      },
      // Opening a barrier only records the order number (1 to 50).
      releaseBarrier: () => released.push(index + 1),
    })
  ));

  // All 50 orders are sent.
  handles.forEach((handle) => handle.markTransportStarted());
  // No positions read has run yet: sending never waits for a read.
  assert.equal(reconciliationCalls, 0, 'transport admission must not wait for reconciliation');
  // All 50 orders finish (with an unknown result).
  handles.forEach((handle) => handle.finish(null));
  // Let waiting callbacks run.
  await flushMicrotasks();

  // Exactly one shared positions read started.
  assert.equal(reconciliationCalls, 1);
  // The barriers are still closed while that read is running.
  assert.equal(released.length, 0, 'barriers remain held until the shared read settles');
  // Open the gate, so the read can finish.
  releaseReconciliation();
  await flushMicrotasks();

  // Now all 50 barriers were opened, in the order 1 to 50.
  assert.deepEqual(released, Array.from({ length: 50 }, (_, index) => index + 1));
});

// TEST 2: when a newer order is sent while a positions read is running, the old read is not
// "current" any more, a second read runs, and the barriers open only after the second read.
test('a newer transport invalidates an older read and owns the final commit window', async () => {
  // Keeps the "is this read current?" check that every read was given.
  const currentChecks: Array<() => boolean> = [];
  // Keeps one function per read that lets that read finish.
  const resolvers: Array<() => void> = [];
  // Records the labels of the barriers that were opened.
  const released: string[] = [];
  // Helper: one order joins the batch. Its fake positions read saves the check function and then
  // waits.
  const createHandle = (label: string) => beginCoalescedMarketOrderReconciliation({
    ownerKey: 'broker:10001:g1',
    isOwnerCurrent: () => true,
    reconcile: async (_evidence, isBatchCurrent) => {
      currentChecks.push(isBatchCurrent);
      await new Promise<void>((resolve) => resolvers.push(resolve));
    },
    releaseBarrier: () => released.push(label),
  });

  // The first order: sent and finished.
  const first = createHandle('first');
  first.markTransportStarted();
  first.finish(null);
  // Let waiting callbacks run.
  await flushMicrotasks();
  // The first read started...
  assert.equal(currentChecks.length, 1);
  // ...and it is current.
  assert.equal(currentChecks[0](), true);

  // A second order joins and is sent while the first read is still running.
  const second = createHandle('second');
  second.markTransportStarted();
  // The first read is not current any more.
  assert.equal(currentChecks[0](), false, 'new transport must fence the older read');
  // The second order finishes.
  second.finish(null);
  // Let the first read end.
  resolvers[0]();
  await flushMicrotasks();

  // A second read started.
  assert.equal(currentChecks.length, 2);
  // No barrier was opened yet, because the first read was not the final one.
  assert.deepEqual(released, []);
  // The second read is current.
  assert.equal(currentChecks[1](), true);
  // Let the second read end.
  resolvers[1]();
  await flushMicrotasks();

  // Now both barriers were opened.
  assert.deepEqual(released, ['first', 'second']);
});

// TEST 3: an order that was never sent opens its barrier at once and causes no positions read.
test('an operation that never reaches transport releases immediately and does not reconcile', async () => {
  // Counts positions reads.
  let reconciliationCalls = 0;
  // Counts how often the barrier was opened.
  let releaseCalls = 0;
  // One order joins the batch.
  const handle = beginCoalescedMarketOrderReconciliation({
    ownerKey: 'broker:10001:g1',
    isOwnerCurrent: () => true,
    reconcile: async () => {
      reconciliationCalls += 1;
    },
    releaseBarrier: () => {
      releaseCalls += 1;
    },
  });

  // It finishes WITHOUT being sent ("markTransportStarted" was never called).
  handle.finish(null);
  await flushMicrotasks();

  // No positions read ran.
  assert.equal(reconciliationCalls, 0);
  // Its barrier was opened exactly once.
  assert.equal(releaseCalls, 1);
});

// TEST 4: when the user leaves the account session during the positions read, nothing is saved, and
// all barriers are still opened.
test('a stale broker owner cannot commit and releases every held barrier', async () => {
  // Says if the account session is still active. The test sets it to false later.
  let ownerCurrent = true;
  // Counts how many times the fake read would have saved its result.
  let commits = 0;
  // A gate that keeps the fake read waiting.
  let releaseRead: () => void = () => {};
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  // Records the barriers that were opened.
  const released: number[] = [];
  // 50 orders join the same batch.
  const handles = Array.from({ length: 50 }, (_, index) => (
    beginCoalescedMarketOrderReconciliation({
      ownerKey: 'broker:10001:g1',
      isOwnerCurrent: () => ownerCurrent,
      // The fake positions read waits at the gate, then saves only when it is still current.
      reconcile: async (_evidence, isBatchCurrent) => {
        await readGate;
        if (isBatchCurrent()) commits += 1;
      },
      releaseBarrier: () => released.push(index + 1),
    })
  ));

  // All 50 orders are sent and finished.
  handles.forEach((handle) => {
    handle.markTransportStarted();
    handle.finish(null);
  });
  // Let waiting callbacks run. The read is now waiting at the gate.
  await flushMicrotasks();
  // The user leaves the account session...
  ownerCurrent = false;
  // ...and only then the read is allowed to finish.
  releaseRead();
  await flushMicrotasks();

  // Nothing was saved.
  assert.equal(commits, 0);
  // All 50 barriers were opened anyway, so nothing stays locked.
  assert.equal(released.length, 50);
});
