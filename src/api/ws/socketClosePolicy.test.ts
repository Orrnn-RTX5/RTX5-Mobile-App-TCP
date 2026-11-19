/**
 * ============================================================================
 * TEST FILE: socketClosePolicy.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the check in the file with the same name (without ".test").
 *   When a socket closes, the server gives a number called the close code.
 *   Only a few codes mean "the server rejected our login". For those codes
 *   the sockets stop retrying. For every other code they connect again.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The check under test.
import { isSocketAuthenticationFailure } from './socketClosePolicy';

// RULE: only the approved "login rejected" codes stop the reconnect.
// Normal network drops and a missing code must allow a reconnect.
test('only approved authentication close codes stop reconnect', () => {
  // 1008 (policy violation) means the login was rejected -> stop.
  assert.equal(isSocketAuthenticationFailure(1008), true);

  // 4001 (the app's "not authorised" code) -> stop.
  assert.equal(isSocketAuthenticationFailure(4001), true);

  // 1006 (connection lost without a proper close) is a network drop -> retry.
  assert.equal(isSocketAuthenticationFailure(1006), false);

  // No code at all -> retry.
  assert.equal(isSocketAuthenticationFailure(undefined), false);
});
