// ============================================================================
// FILE: src/market/quoteSnapshotReconcileRuntime.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit test for `quoteSnapshotReconcileRuntime.ts`.
//   Verifies that:
//     1. Subscribers registered with `subscribeQuoteSnapshotReconcile` receive
//        the exact `ActiveBrokerSessionIdentity` emitted by
//        `requestQuoteSnapshotReconcile`.
//     2. Calling the returned `unsubscribe()` function stops future notifications.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import the snapshot reconcile pub/sub helpers under test.
import {
  __resetQuoteSnapshotReconcileForTests,
  requestQuoteSnapshotReconcile,
  subscribeQuoteSnapshotReconcile,
} from './quoteSnapshotReconcileRuntime';

// Verify that listeners receive emitted session identities and stop receiving them after unsubscribing.
test('foreground snapshot reconciliation is identity-bound and unsubscribable', () => {
  // Clear any leftover listeners before starting.
  __resetQuoteSnapshotReconcileForTests();
  const received: unknown[] = [];

  // Subscribe a listener that pushes each received identity into `received`.
  const unsubscribe = subscribeQuoteSnapshotReconcile((identity) => received.push(identity));
  const identity = { brokerId: 'broker-a', accountLogin: '1001', sessionEpoch: 3 };

  // Emit a reconcile request while subscribed -> listener receives `identity`.
  requestQuoteSnapshotReconcile(identity);

  // Unsubscribe the listener.
  unsubscribe();

  // Emit a second reconcile request after unsubscribing -> listener does not receive it.
  requestQuoteSnapshotReconcile({ ...identity, sessionEpoch: 4 });

  // Verify only the first identity was recorded.
  assert.deepEqual(received, [identity]);
  __resetQuoteSnapshotReconcileForTests();
});
