// =============================================================================
// FILE: src/services/guestSessionReadiness.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `createGuestSessionReadiness` in `guestSessionReadiness.ts`.
//   Verifies that the fast guest broker selection shortcut (`tryPrepare`) is
//   permitted only when:
//     1. Secure storage has been proven empty (`markSecureAuthorityEmpty()`),
//        and each accepted call invokes `invalidate()` to bump the epoch.
//     2. Zero session mutations (`beginMutation()`) are currently queued or
//        running (and calling a mutation's finish callback twice is idempotent).
//     3. Neither an active in-memory session (`hasActiveSession`), authenticated
//        preferences (`hasAuthenticatedPreferences`), nor a new secure write
//        (`markSecureAuthorityPresent()`) is present.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/guestSessionReadiness.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the readiness factory under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createGuestSessionReadiness } from './guestSessionReadiness';

// TEST 1: `tryPrepare` returns `false` until `markSecureAuthorityEmpty()` is called, then returns `true` and runs `invalidate()`.
test('guest shortcut requires completed secure cleanup and synchronously invalidates old attempts', () => {
  const readiness = createGuestSessionReadiness();
  let epoch = 0;
  const input = { hasActiveSession: false, hasAuthenticatedPreferences: false, invalidate: () => { epoch += 1; } };

  // Before secure storage is proven empty, `tryPrepare` returns `false` without calling `invalidate`.
  assert.equal(readiness.tryPrepare(input), false, 'initial memory state is not proof that storage is empty');
  assert.equal(epoch, 0);

  // Once `markSecureAuthorityEmpty()` is called, `tryPrepare` returns `true` and increments `epoch` on every selection.
  readiness.markSecureAuthorityEmpty();
  assert.equal(readiness.tryPrepare(input), true);
  assert.equal(epoch, 1);
  assert.equal(readiness.tryPrepare(input), true);
  assert.equal(epoch, 2, 'each selection invalidates even an unqueued old login');
});

// TEST 2: Any pending mutation blocks `tryPrepare`, and calling a finish callback twice only decrements once.
test('a queued restore, logout or commit blocks the shortcut until every mutation completes', () => {
  const readiness = createGuestSessionReadiness();
  readiness.markSecureAuthorityEmpty();
  const input = { hasActiveSession: false, hasAuthenticatedPreferences: false, invalidate: () => {} };
  const finishFirst = readiness.beginMutation();
  const finishSecond = readiness.beginMutation();

  // Blocked while two mutations are pending.
  assert.equal(readiness.tryPrepare(input), false);

  // Calling `finishFirst()` twice only completes the first mutation; `finishSecond` is still pending.
  finishFirst();
  finishFirst();
  assert.equal(readiness.tryPrepare(input), false, 'finishing one mutation twice cannot hide another queued writer');

  // Completing `finishSecond()` unblocks `tryPrepare`.
  finishSecond();
  assert.equal(readiness.tryPrepare(input), true);
});

// TEST 3: Active sessions, authenticated preferences, or `markSecureAuthorityPresent()` all block the fast path.
test('new credential writes, active sessions or stale authenticated preferences require full cleanup', () => {
  const readiness = createGuestSessionReadiness();
  const input = { hasActiveSession: false, hasAuthenticatedPreferences: false, invalidate: () => assert.fail('must not take fast path') };
  readiness.markSecureAuthorityEmpty();
  assert.equal(readiness.tryPrepare({ ...input, hasActiveSession: true }), false);
  assert.equal(readiness.tryPrepare({ ...input, hasAuthenticatedPreferences: true }), false);
  readiness.markSecureAuthorityPresent();
  assert.equal(readiness.tryPrepare(input), false, 'a failed or pending replacement cannot reuse prior empty proof');
});
