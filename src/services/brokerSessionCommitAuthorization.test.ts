// =============================================================================
// FILE: src/services/brokerSessionCommitAuthorization.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for the one-shot login commit authorization tickets in
//   `brokerSessionCommitAuthorization.ts`. Verifies that:
//     1. When multiple login attempts are issued concurrently, only the newest
//        authorization can be consumed, and consuming it a second time throws
//        `StaleBrokerSessionCommitError`.
//     2. If the active session epoch advances (e.g., due to logout or another
//        completed transition), a pending authorization is rejected.
//     3. Cancelling a pending authorization (e.g., on screen unmount) prevents
//        a late response from committing.
//     4. Cancelling an already-superseded authorization does not invalidate the
//        newer active authorization.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/brokerSessionCommitAuthorization.test.ts
// =============================================================================

// Import strict assertion helpers and Node's built-in test runner.
import assert from 'node:assert/strict';
import test from 'node:test';

// Import the authorization lifecycle functions and error class under test.
import {
  __resetBrokerSessionCommitAuthorizationForTests,
  cancelBrokerSessionCommitAuthorization,
  consumeBrokerSessionCommitAuthorization,
  issueBrokerSessionCommitAuthorization,
  StaleBrokerSessionCommitError,
} from './brokerSessionCommitAuthorization';

// Reset module-level sequence counters before each test case.
test.beforeEach(() => __resetBrokerSessionCommitAuthorizationForTests());

// TEST 1: Issuing a second authorization supersedes the first, and the winning authorization is single-use.
test('only the newest concurrent login attempt can commit', () => {
  // Issue two consecutive tickets at session epoch `4`.
  const older = issueBrokerSessionCommitAuthorization(4);
  const newer = issueBrokerSessionCommitAuthorization(4);

  // Consuming `older` throws `StaleBrokerSessionCommitError` because `newer` superseded it.
  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(older, 4),
    StaleBrokerSessionCommitError,
  );

  // Consuming `newer` at matching epoch `4` succeeds once.
  assert.doesNotThrow(() => consumeBrokerSessionCommitAuthorization(newer, 4));

  // Re-consuming `newer` throws `StaleBrokerSessionCommitError` because tickets are one-shot.
  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(newer, 4),
    StaleBrokerSessionCommitError,
  );
});

// TEST 2: Advancing the session epoch (`7 -> 8`) invalidates a pending authorization ticket.
test('logout or another transition invalidates a pending login response', () => {
  // Issue a ticket when the session epoch is `7`.
  const pending = issueBrokerSessionCommitAuthorization(7);

  // Attempting to consume it when the current session epoch is `8` throws `StaleBrokerSessionCommitError`.
  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(pending, 8),
    StaleBrokerSessionCommitError,
  );
});

// TEST 3: Explicitly cancelling a pending ticket prevents it from being consumed later.
test('unmount cancellation prevents a late response from committing', () => {
  // Issue a ticket at epoch `2` and cancel it (simulating screen unmount).
  const pending = issueBrokerSessionCommitAuthorization(2);
  cancelBrokerSessionCommitAuthorization(pending);

  // Attempting to consume the cancelled ticket throws `StaleBrokerSessionCommitError`.
  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(pending, 2),
    StaleBrokerSessionCommitError,
  );
});

// TEST 4: Cancelling an older, already-superseded ticket leaves the newer active ticket intact.
test('cancelling an older attempt cannot cancel the newer authorization', () => {
  // Issue `older`, then supersede it with `newer`, then cancel `older`.
  const older = issueBrokerSessionCommitAuthorization(3);
  const newer = issueBrokerSessionCommitAuthorization(3);
  cancelBrokerSessionCommitAuthorization(older);

  // `newer` remains valid and can still be consumed at epoch `3`.
  assert.doesNotThrow(() => consumeBrokerSessionCommitAuthorization(newer, 3));
});
