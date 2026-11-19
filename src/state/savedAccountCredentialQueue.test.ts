// ============================================================================
// FILE: src/state/savedAccountCredentialQueue.test.ts
//
// WHAT THIS FILE DOES:
// Unit tests for `createSavedAccountCredentialQueue`, verifying that per-account
// SecureStore password reads, saves, replacements, and removals serialize in
// strict FIFO order per account key without blocking other accounts or wedging
// when an operation rejects or throws synchronously.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the credential queue factory under test.
import { createSavedAccountCredentialQueue } from './savedAccountCredentialQueue';

// Helper that creates an externally controllable Promise (`deferred`) for async ordering tests.
function deferred<T>() {
  // Placeholder for the promise resolver function.
  let resolve!: (value: T) => void;

  // Placeholder for the promise rejecter function.
  let reject!: (error: unknown) => void;

  // Construct the promise and capture its resolve/reject callbacks.
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  // Return the promise along with its external resolve and reject triggers.
  return { promise, resolve, reject };
}

// Test 1: A queued "forget password" operation must wait for an in-flight background save to finish.
test('forget waits for an earlier background save and leaves no saved password', async () => {
  // Create a fresh credential queue instance.
  const enqueue = createSavedAccountCredentialQueue();

  // Gate to hold the initial save operation open.
  const saveReady = deferred<void>();

  // Execution log to verify operation ordering.
  const calls: string[] = [];

  // Simulated stored password variable.
  let password: string | null = null;

  // Enqueue the slow background save operation for `broker.account`.
  const save = enqueue('broker.account', async () => {
    calls.push('save');
    await saveReady.promise;
    password = 'first password';
  });

  // Immediately enqueue a forget operation for the same `broker.account` key.
  const forget = enqueue('broker.account', async () => {
    calls.push('forget');
    password = null;
  });

  // Yield one microtask turn so the first queued operation starts.
  await Promise.resolve();

  // Verify only `save` has started and `forget` is still waiting.
  assert.deepEqual(calls, ['save']);

  // Release the save gate and await both operations.
  saveReady.resolve();
  await Promise.all([save, forget]);

  // Verify `forget` ran strictly after `save` and left the password cleared (`null`).
  assert.deepEqual(calls, ['save', 'forget']);
  assert.equal(password, null);
});

// Test 2: A newer password replacement must run after an older in-flight save so the new password wins.
test('replacement passwords cannot be overwritten by an older background save', async () => {
  // Create a fresh credential queue instance.
  const enqueue = createSavedAccountCredentialQueue();

  // Gate to delay the first save operation.
  const firstReady = deferred<void>();

  // Simulated stored password variable.
  let password: string | null = null;

  // Enqueue the older save that writes `'old password'` once `firstReady` resolves.
  const first = enqueue('broker.account', async () => {
    await firstReady.promise;
    password = 'old password';
  });

  // Enqueue the newer replacement save that writes `'new password'`.
  const replacement = enqueue('broker.account', async () => { password = 'new password'; });

  // Enqueue a read operation after the replacement.
  const read = enqueue('broker.account', async () => password);

  // Release the first save and await both writes.
  firstReady.resolve();
  await Promise.all([first, replacement]);

  // Verify the subsequent read observes `'new password'`.
  assert.equal(await read, 'new password');
});

// Test 3: A queued read must see the pending save's value before a later queued forget erases it.
test('a saved-account read waits for a pending save without letting a later forget overtake it', async () => {
  // Create a fresh credential queue instance.
  const enqueue = createSavedAccountCredentialQueue();

  // Gates for the save and read operations.
  const saveReady = deferred<void>();
  const readReady = deferred<void>();

  // Execution log to verify ordering.
  const calls: string[] = [];

  // Simulated stored password variable.
  let password: string | null = null;

  // 1. Enqueue a save operation.
  const save = enqueue('broker.account', async () => {
    await saveReady.promise;
    password = 'saved password';
  });

  // 2. Enqueue a read operation behind the save.
  const read = enqueue('broker.account', async () => {
    calls.push('read');
    await readReady.promise;
    return password;
  });

  // 3. Enqueue a forget operation behind the read.
  const forget = enqueue('broker.account', async () => {
    calls.push('forget');
    password = null;
  });

  // Yield one microtask; neither `read` nor `forget` should have started while `save` is blocked.
  await Promise.resolve();
  assert.deepEqual(calls, []);

  // Complete `save` and verify `read` starts next while `forget` still waits.
  saveReady.resolve();
  await save;
  await Promise.resolve();
  assert.deepEqual(calls, ['read']);

  // Complete `read` and verify it returns `'saved password'`, then `forget` clears the password.
  readReady.resolve();
  assert.equal(await read, 'saved password');
  await forget;
  assert.equal(password, null);
});

// Test 4: Operations on different broker/account keys must execute in parallel without blocking each other.
test('different account keys run independently while a secure operation is pending', async () => {
  // Create a fresh credential queue instance.
  const enqueue = createSavedAccountCredentialQueue();

  // Gate to keep `broker-one.account` blocked.
  const blocked = deferred<void>();

  // Start a blocked operation on `broker-one.account`.
  const first = enqueue('broker-one.account', () => blocked.promise);

  // Verify operations on `broker-two.account` and `broker-one.other-account` resolve immediately.
  assert.equal(await enqueue('broker-two.account', async () => 'other broker'), 'other broker');
  assert.equal(await enqueue('broker-one.other-account', async () => 'other account'), 'other account');

  // Unblock and clean up the first operation.
  blocked.resolve();
  await first;
});

// Test 5: An async rejection in a queued write must propagate to its caller while still unblocking subsequent queued operations.
test('a failed background save reaches its caller and does not block a queued forget or later save', async () => {
  // Create a fresh credential queue instance.
  const enqueue = createSavedAccountCredentialQueue();

  // Gate that will reject to simulate a SecureStore write failure.
  const failedWrite = deferred<void>();

  // Expect the first save promise to reject with `/write failed/`.
  const save = assert.rejects(enqueue('broker.account', () => failedWrite.promise), /write failed/);

  // Simulated stored password pre-populated with a previous value.
  let password: string | null = 'previous password';

  // Enqueue a forget operation behind the failing save.
  const forget = enqueue('broker.account', async () => { password = null; });

  // Trigger the rejection and await both the save assertion and the follow-up forget.
  failedWrite.reject(new Error('write failed'));
  await Promise.all([save, forget]);

  // Verify `forget` still ran and cleared `password`.
  assert.equal(password, null);

  // Verify subsequent saves and reads continue working normally.
  await enqueue('broker.account', async () => { password = 'retry password'; });
  assert.equal(await enqueue('broker.account', async () => password), 'retry password');
});

// Test 6: A synchronous throw inside the operation callback must also reject cleanly and release the queue.
test('a synchronously thrown storage error also releases the account queue', async () => {
  // Create a fresh credential queue instance.
  const enqueue = createSavedAccountCredentialQueue();

  // Enqueue an operation that throws synchronously and assert that it rejects.
  const failed = assert.rejects(enqueue('broker.account', () => { throw new Error('unavailable'); }), /unavailable/);

  // Enqueue a recovery operation on the same key.
  const next = enqueue('broker.account', async () => 'recovered');

  // Await the rejection and confirm the next operation still resolves to `'recovered'`.
  await failed;
  assert.equal(await next, 'recovered');
});
