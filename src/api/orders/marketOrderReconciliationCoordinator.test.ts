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
  // Registers a market order in the owner's coalesced reconciliation batch.
  beginCoalescedMarketOrderReconciliation,

  // Clears all active reconciliation batches between tests.
  resetMarketOrderReconciliationCoordinatorForTests,
} from './marketOrderReconciliationCoordinator.ts';

// Helper: wait two very small steps, so that promise callbacks which are already waiting get time
// to run.
const flushMicrotasks = async () => {
  // Yield once to the microtask queue.
  await Promise.resolve();

  // Yield a second time so chained promise callbacks also settle.
  await Promise.resolve();
};

// After every test, clear all batches, so the tests do not affect each other.
test.afterEach(() => {
  // Cancel and remove any remaining reconciliation batches.
  resetMarketOrderReconciliationCoordinatorForTests();
});

// TEST 1: 50 orders that overlap must cause only ONE positions read, and the orders themselves must
// not wait for it.
test('50 overlapping order transports share one trailing reconciliation without delaying transport', async () => {
  // Counts how many times the positions read ran.
  let reconciliationCalls = 0;

  // A gate that keeps the fake positions read waiting until the test opens it.
  let releaseReconciliation: () => void = () => {};

  // Create the promise that the fake reconciliation awaits until `releaseReconciliation()` is called.
  const reconciliationGate = new Promise<void>((resolve) => {
    // Capture the resolve callback so the test can open the gate manually.
    releaseReconciliation = resolve;
  });

  // Records which barriers were opened, in order.
  const released: number[] = [];

  // 50 orders join the same batch (they use the same ownerKey).
  const handles = Array.from({ length: 50 }, (_, index) => (
    // Register one order handle in the shared batch for `broker:10001:g1`.
    beginCoalescedMarketOrderReconciliation({
      // Shared session namespace key for all 50 orders.
      ownerKey: 'broker:10001:g1',

      // Session remains active throughout this test.
      isOwnerCurrent: () => true,

      // The fake positions read: count the call, check that it got 50 answers and is the current
      // read, wait at the gate, then check that it is still the current read.
      reconcile: async (evidence, isBatchCurrent) => {
        // Increment the number of reconciliation runs.
        reconciliationCalls += 1;

        // All 50 order outcomes must be passed into this single reconciliation run.
        assert.equal(evidence.length, 50);

        // The batch must be current before awaiting the gate.
        assert.equal(isBatchCurrent(), true);

        // Pause until the test opens the gate.
        await reconciliationGate;

        // The batch must still be current when the gate opens.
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

  // Flush microtasks so the reconciliation loop finishes and releases barriers.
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
    // Shared owner key for both orders.
    ownerKey: 'broker:10001:g1',

    // Session remains active throughout this test.
    isOwnerCurrent: () => true,

    // Fake reconciliation that records `isBatchCurrent` and waits until resolved by the test.
    reconcile: async (_evidence, isBatchCurrent) => {
      // Save the batch currency check for inspection.
      currentChecks.push(isBatchCurrent);

      // Wait until the test calls the corresponding resolver.
      await new Promise<void>((resolve) => resolvers.push(resolve));
    },

    // Record the handle label when its barrier is released.
    releaseBarrier: () => released.push(label),
  });

  // Create the first order handle.
  const first = createHandle('first');

  // Mark the first order transport as started.
  first.markTransportStarted();

  // Finish the first order transport.
  first.finish(null);

  // Let waiting callbacks run.
  await flushMicrotasks();

  // The first read started...
  assert.equal(currentChecks.length, 1);

  // ...and it is current.
  assert.equal(currentChecks[0](), true);

  // A second order joins the batch while the first read is still running.
  const second = createHandle('second');

  // Mark the second order transport as started (which increments the batch version).
  second.markTransportStarted();

  // The first read is not current any more.
  assert.equal(currentChecks[0](), false, 'new transport must fence the older read');

  // The second order finishes.
  second.finish(null);

  // Let the first read end.
  resolvers[0]();

  // Flush microtasks so the coordinator starts the second read.
  await flushMicrotasks();

  // A second read started.
  assert.equal(currentChecks.length, 2);

  // No barrier was opened yet, because the first read was not the final one.
  assert.deepEqual(released, []);

  // The second read is current.
  assert.equal(currentChecks[1](), true);

  // Let the second read end.
  resolvers[1]();

  // Flush microtasks so the second read completes and releases both barriers.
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
    // Owner key for this test batch.
    ownerKey: 'broker:10001:g1',

    // Session is active.
    isOwnerCurrent: () => true,

    // Fake reconciliation that increments `reconciliationCalls` if called.
    reconcile: async () => {
      // Count any unexpected reconciliation call.
      reconciliationCalls += 1;
    },

    // Fake barrier release that increments `releaseCalls`.
    releaseBarrier: () => {
      // Count when the barrier is released.
      releaseCalls += 1;
    },
  });

  // It finishes WITHOUT being sent ("markTransportStarted" was never called).
  handle.finish(null);

  // Flush microtasks to verify no background read starts.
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

  // Promise that holds the reconciliation read until `releaseRead()` is called.
  const readGate = new Promise<void>((resolve) => {
    // Capture the resolve callback for `readGate`.
    releaseRead = resolve;
  });

  // Records the barriers that were opened.
  const released: number[] = [];

  // 50 orders join the same batch.
  const handles = Array.from({ length: 50 }, (_, index) => (
    // Register each of the 50 orders under the same owner key.
    beginCoalescedMarketOrderReconciliation({
      // Shared owner key.
      ownerKey: 'broker:10001:g1',

      // Returns whether the owner is still current.
      isOwnerCurrent: () => ownerCurrent,

      // The fake positions read waits at the gate, then saves only when it is still current.
      reconcile: async (_evidence, isBatchCurrent) => {
        // Wait until the test opens `readGate`.
        await readGate;

        // Only increment `commits` if the batch is still considered current.
        if (isBatchCurrent()) commits += 1;
      },

      // Record the 1-based index when this order's barrier is released.
      releaseBarrier: () => released.push(index + 1),
    })
  ));

  // All 50 orders are sent and finished.
  handles.forEach((handle) => {
    // Mark transport as started.
    handle.markTransportStarted();

    // Finish transport with an unknown outcome.
    handle.finish(null);
  });

  // Let waiting callbacks run. The read is now waiting at the gate.
  await flushMicrotasks();

  // The user leaves the account session...
  ownerCurrent = false;

  // ...and only then the read is allowed to finish.
  releaseRead();

  // Flush microtasks so the read loop finishes and cleans up barriers.
  await flushMicrotasks();

  // Nothing was saved.
  assert.equal(commits, 0);

  // All 50 barriers were opened anyway, so nothing stays locked.
  assert.equal(released.length, 50);
});
