// =============================================================================
// TEST FILE for: brokerSessionCommitAuthorization.ts
//
// HOW IT WORKS
// Hands out, cancels and uses real tickets and checks which ones are accepted.
// "throws" = the ticket was refused; "doesNotThrow" = it was accepted.
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/brokerSessionCommitAuthorization.test.ts
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  __resetBrokerSessionCommitAuthorizationForTests,
  cancelBrokerSessionCommitAuthorization,
  consumeBrokerSessionCommitAuthorization,
  issueBrokerSessionCommitAuthorization,
  StaleBrokerSessionCommitError,
} from './brokerSessionCommitAuthorization';

// Before each test, reset the counters.
test.beforeEach(() => __resetBrokerSessionCommitAuthorizationForTests());

// TEST 1: of two tickets only the newer one works, and it works only once.
test('only the newest concurrent login attempt can commit', () => {
  const older = issueBrokerSessionCommitAuthorization(4);
  const newer = issueBrokerSessionCommitAuthorization(4);

  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(older, 4),
    StaleBrokerSessionCommitError,
  );
  assert.doesNotThrow(() => consumeBrokerSessionCommitAuthorization(newer, 4));
  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(newer, 4),
    StaleBrokerSessionCommitError,
  );
});

// TEST 2: if the session counter changed (7 to 8), the ticket is refused.
test('logout or another transition invalidates a pending login response', () => {
  const pending = issueBrokerSessionCommitAuthorization(7);

  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(pending, 8),
    StaleBrokerSessionCommitError,
  );
});

// TEST 3: a cancelled ticket is refused.
test('unmount cancellation prevents a late response from committing', () => {
  const pending = issueBrokerSessionCommitAuthorization(2);
  cancelBrokerSessionCommitAuthorization(pending);

  assert.throws(
    () => consumeBrokerSessionCommitAuthorization(pending, 2),
    StaleBrokerSessionCommitError,
  );
});

// TEST 4: cancelling an older ticket does not hurt the newer one.
test('cancelling an older attempt cannot cancel the newer authorization', () => {
  const older = issueBrokerSessionCommitAuthorization(3);
  const newer = issueBrokerSessionCommitAuthorization(3);
  cancelBrokerSessionCommitAuthorization(older);

  assert.doesNotThrow(() => consumeBrokerSessionCommitAuthorization(newer, 3));
});
