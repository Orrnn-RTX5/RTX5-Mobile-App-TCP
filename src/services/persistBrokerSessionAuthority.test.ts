// =============================================================================
// FILE: src/services/persistBrokerSessionAuthority.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `persistBrokerSessionAuthority` in
//   `persistBrokerSessionAuthority.ts`. Verifies that:
//     1. `writeCredentials` and `writeManifest` start in parallel, and the
//        returned promise resolves only after BOTH writes have completed.
//     2. If one writer rejects early, `persistBrokerSessionAuthority` still
//        waits for the other in-flight writer to settle before rejecting (so
//        rollback never races a still-running SecureStore write).
//     3. Synchronous throws inside a writer are caught via `Promise.resolve().then(...)`
//        and still wait for the sibling writer to settle.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/persistBrokerSessionAuthority.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the persistence helper under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { persistBrokerSessionAuthority } from './persistBrokerSessionAuthority';

// Helper: creates a manually resolvable/rejectable promise.
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });

  return { promise, resolve, reject };
}

// TEST 1: Both writers start concurrently, and the returned promise resolves with the credentials value only after both finish.
test('secure writes start together and activation waits only for both authority records', async () => {
  const credentials = deferred<string>();
  const manifest = deferred();
  const started: string[] = [];
  let complete = false;
  const commit = persistBrokerSessionAuthority({
    writeCredentials: () => { started.push('credentials'); return credentials.promise; },
    writeManifest: () => { started.push('manifest'); return manifest.promise; },
  }).then(value => { complete = true; return value; });

  await Promise.resolve();

  // Both writers have started in parallel.
  assert.deepEqual(started, ['credentials', 'manifest']);

  // Resolving `credentials` alone does not complete `commit` while `manifest` is still pending.
  credentials.resolve('secure-credentials');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(complete, false, 'both credential bundle and routing manifest must be durable');

  // Resolving `manifest` completes `commit` and returns `'secure-credentials'`.
  manifest.resolve();
  assert.equal(await commit, 'secure-credentials');
});

// TEST 2: When `writeCredentials` rejects, the rejection is held until `writeManifest` also settles.
test('a failed write cannot trigger rollback while another secure writer is still running', async () => {
  const credentials = deferred<string>(); const manifest = deferred();
  const error = new Error('credential write failed');
  let rolledBack = false;
  const commit = persistBrokerSessionAuthority({
    writeCredentials: () => credentials.promise,
    writeManifest: () => manifest.promise,
  }).catch(reason => { rolledBack = true; assert.equal(reason, error); });

  // Reject `credentials` while `manifest` is still pending.
  credentials.reject(error);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rolledBack, false);

  // Once `manifest` resolves, `commit` rejects with `error`.
  manifest.resolve();
  await commit;
  assert.equal(rolledBack, true);
});

// TEST 3: A synchronous throw inside `writeCredentials` still waits for `writeManifest` to settle before rejecting.
test('synchronous native-call failures still wait for the remaining tasks', async () => {
  const manifest = deferred();
  let settled = false;
  const error = new Error('native storage unavailable');
  const commit = persistBrokerSessionAuthority({
    writeCredentials: () => { throw error; },
    writeManifest: () => manifest.promise,
  }).catch(reason => { settled = true; assert.equal(reason, error); });

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  manifest.resolve(); await commit;
  assert.equal(settled, true);
});
