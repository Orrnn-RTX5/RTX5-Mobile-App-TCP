// ============================================================================
// FILE: src/state/positionsMutationBarrier.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/positionsMutationBarrier.ts`.
//   Verifies that:
//     1. Uncoordinated positions REST polls captured before or during a
//        protected position mutation (`beginProtectedPositionsMutation`)
//        cannot commit (`canCommitUncoordinatedPositionsRead === false`),
//        even after the mutation releases.
//     2. Only a new read barrier snapshot captured AFTER the mutation releases
//        is allowed to commit, and calling `release()` multiple times is
//        idempotent.
//     3. Nested/overlapping protected mutations keep the barrier closed until
//        every active mutation calls its `release()` function.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner and lifecycle hook.
import { beforeEach, test } from 'node:test';

// Import mutation barrier functions under test.
import {
  beginProtectedPositionsMutation,
  canCommitUncoordinatedPositionsRead,
  capturePositionsMutationBarrier,
  hasProtectedPositionsMutation,
  resetPositionsMutationBarrierForTests,
} from './positionsMutationBarrier';

// Reset the barrier generation and active mutation count before each test.
beforeEach(() => {
  resetPositionsMutationBarrierForTests();
});

// Test 1: Barrier snapshots captured before or during a mutation stay permanently invalidated after release.
test('reads captured before or during a protected mutation stay stale after release', () => {
  // Capture a snapshot before any mutation starts -> allowed to commit.
  const beforeMutation = capturePositionsMutationBarrier();
  assert.equal(canCommitUncoordinatedPositionsRead(beforeMutation), true);

  // Start a protected mutation -> invalidates `beforeMutation`.
  const release = beginProtectedPositionsMutation();
  assert.equal(hasProtectedPositionsMutation(), true);
  assert.equal(canCommitUncoordinatedPositionsRead(beforeMutation), false);

  // Capture a snapshot while the mutation is active -> disallowed while active and after release.
  const duringMutation = capturePositionsMutationBarrier();
  assert.equal(canCommitUncoordinatedPositionsRead(duringMutation), false);

  // Release the protected mutation -> increments generation again.
  release();
  assert.equal(hasProtectedPositionsMutation(), false);
  assert.equal(canCommitUncoordinatedPositionsRead(beforeMutation), false);
  assert.equal(canCommitUncoordinatedPositionsRead(duringMutation), false);

  // A fresh snapshot captured after `release()` is allowed to commit.
  const afterMutation = capturePositionsMutationBarrier();
  assert.equal(canCommitUncoordinatedPositionsRead(afterMutation), true);

  // Calling `release()` a second time is a safe no-op and does not invalidate `afterMutation`.
  release();
  assert.equal(
    canCommitUncoordinatedPositionsRead(afterMutation),
    true,
    'release must be idempotent',
  );
});

// Test 2: Overlapping protected mutations keep the barrier closed until the last one releases.
test('nested protected mutations keep the barrier closed until every job releases', () => {
  const releaseFirst = beginProtectedPositionsMutation();
  const afterFirstBegin = capturePositionsMutationBarrier();
  const releaseSecond = beginProtectedPositionsMutation();
  const afterSecondBegin = capturePositionsMutationBarrier();

  // Both mutations are active; neither snapshot may commit.
  assert.equal(hasProtectedPositionsMutation(), true);
  assert.equal(canCommitUncoordinatedPositionsRead(afterFirstBegin), false);
  assert.equal(canCommitUncoordinatedPositionsRead(afterSecondBegin), false);

  // Releasing the first mutation leaves the second active; barrier stays closed.
  releaseFirst();
  assert.equal(hasProtectedPositionsMutation(), true);
  assert.equal(
    canCommitUncoordinatedPositionsRead(capturePositionsMutationBarrier()),
    false,
  );

  // Releasing the second mutation closes all active jobs; only newly captured snapshots can commit.
  releaseSecond();
  assert.equal(hasProtectedPositionsMutation(), false);
  assert.equal(canCommitUncoordinatedPositionsRead(afterFirstBegin), false);
  assert.equal(canCommitUncoordinatedPositionsRead(afterSecondBegin), false);
  assert.equal(
    canCommitUncoordinatedPositionsRead(capturePositionsMutationBarrier()),
    true,
  );
});
