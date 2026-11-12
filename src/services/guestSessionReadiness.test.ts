// =============================================================================
// TEST FILE for: guestSessionReadiness.ts
//
// RUN IT: node ./scripts/run-tsx-cli.js --test src/services/guestSessionReadiness.test.ts
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { createGuestSessionReadiness } from './guestSessionReadiness';

// TEST 1: not allowed before the erase is proven; afterwards allowed, and
// each use stops old logins (the counter goes up each time).
test('guest shortcut requires completed secure cleanup and synchronously invalidates old attempts', () => {
  const readiness = createGuestSessionReadiness();
  let epoch = 0;
  const input = { hasActiveSession: false, hasAuthenticatedPreferences: false, invalidate: () => { epoch += 1; } };
  assert.equal(readiness.tryPrepare(input), false, 'initial memory state is not proof that storage is empty');
  assert.equal(epoch, 0);
  readiness.markSecureAuthorityEmpty();
  assert.equal(readiness.tryPrepare(input), true);
  assert.equal(epoch, 1);
  assert.equal(readiness.tryPrepare(input), true);
  assert.equal(epoch, 2, 'each selection invalidates even an unqueued old login');
});

// TEST 2: while any session job is waiting, not allowed. Calling "finished"
// twice can not hide another waiting job.
test('a queued restore, logout or commit blocks the shortcut until every mutation completes', () => {
  const readiness = createGuestSessionReadiness();
  readiness.markSecureAuthorityEmpty();
  const input = { hasActiveSession: false, hasAuthenticatedPreferences: false, invalidate: () => {} };
  const finishFirst = readiness.beginMutation();
  const finishSecond = readiness.beginMutation();
  assert.equal(readiness.tryPrepare(input), false);
  finishFirst();
  finishFirst();
  assert.equal(readiness.tryPrepare(input), false, 'finishing one mutation twice cannot hide another queued writer');
  finishSecond();
  assert.equal(readiness.tryPrepare(input), true);
});

// TEST 3: an active session, "logged in" settings, or a new saved login all
// block the quick path.
test('new credential writes, active sessions or stale authenticated preferences require full cleanup', () => {
  const readiness = createGuestSessionReadiness();
  const input = { hasActiveSession: false, hasAuthenticatedPreferences: false, invalidate: () => assert.fail('must not take fast path') };
  readiness.markSecureAuthorityEmpty();
  assert.equal(readiness.tryPrepare({ ...input, hasActiveSession: true }), false);
  assert.equal(readiness.tryPrepare({ ...input, hasAuthenticatedPreferences: true }), false);
  readiness.markSecureAuthorityPresent();
  assert.equal(readiness.tryPrepare(input), false, 'a failed or pending replacement cannot reuse prior empty proof');
});
