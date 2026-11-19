// =============================================================================
// FILE: src/services/bootstrapRequestCoordinator.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `createBootstrapRequestCoordinator` in
//   `bootstrapRequestCoordinator.ts`. Uses controllable `deferred` promises to
//   verify that:
//     1. `'trading'` callers resolve as soon as `ready` settles while `'complete'`
//        callers continue awaiting `complete` on the same run.
//     2. Late `'complete'` or `'trading'` callers join the still-running entry
//        without starting duplicate network requests.
//     3. Different session namespaces or credential generations stay isolated.
//     4. Completed or rejected runs are removed from `inFlight` so subsequent
//        refreshes start fresh requests.
//     5. Unawaited `ready` or `complete` rejections never cause unhandled
//        promise rejection warnings.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/bootstrapRequestCoordinator.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the coordinator factory under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBootstrapRequestCoordinator } from './bootstrapRequestCoordinator';

// Helper: creates a manually controllable promise with exposed `resolve` and `reject` functions.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

// TEST 1: A `'trading'` caller resolves as soon as `ready` resolves while `'complete'` remains pending on the single shared run.
test('trading readiness resolves while ancillary bootstrap requests remain pending', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const ready = deferred<string>();
  const complete = deferred<string>();
  let starts = 0;

  // Starter function that increments `starts` and returns the controlled `{ ready, complete }` promises.
  const start = () => {
    starts += 1;
    return { ready: ready.promise, complete: complete.promise };
  };

  // First caller requests `'trading'` readiness; second caller with the same key requests `'complete'`.
  const trading = coordinate('account:1:credentials:1', 'trading', start);
  let allFinished = false;
  const full = coordinate('account:1:credentials:1', 'complete', start);
  void full.then(() => { allFinished = true; });

  // Resolve `ready`: `trading` finishes immediately, `full` is still pending, and `start` was called only once.
  ready.resolve('policy and symbols ready');
  assert.equal(await trading, 'policy and symbols ready');
  assert.equal(allFinished, false);
  assert.equal(starts, 1);

  // Resolve `complete`: `full` now resolves with the complete value.
  complete.resolve('all snapshots ready');
  assert.equal(await full, 'all snapshots ready');
});

// TEST 2: Callers arriving after `ready` has resolved (while `complete` is still in flight) join the existing run.
test('complete callers arriving after trading readiness join the original run', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const ready = deferred<string>();
  const complete = deferred<string>();
  let starts = 0;
  const start = () => {
    starts += 1;
    return { ready: ready.promise, complete: complete.promise };
  };

  // Start with a `'trading'` caller and resolve `ready`.
  const trading = coordinate('account:1:credentials:1', 'trading', start);
  ready.resolve('ready');
  await trading;

  // Subsequent `'complete'` and `'trading'` callers receive the exact same promises without invoking `start` again.
  const full = coordinate('account:1:credentials:1', 'complete', start);
  assert.equal(full, complete.promise);
  assert.equal(coordinate('account:1:credentials:1', 'trading', start), ready.promise);
  assert.equal(starts, 1);
  complete.resolve('complete');
  await full;
});

// TEST 3: Distinct session keys (different credential generations or brokers) never share an in-flight run.
test('account namespaces and credential generations cannot join another run', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const keys = ['broker-a:account-1:generation-1', 'broker-a:account-1:generation-2', 'broker-b:account-1:generation-1'];
  const pending = keys.map(() => ({ ready: deferred<string>(), complete: deferred<string>() }));
  let starts = 0;

  // Coordinate three distinct keys concurrently.
  const calls = keys.map((key, index) => coordinate(key, 'trading', () => {
    starts += 1;
    return { ready: pending[index].ready.promise, complete: pending[index].complete.promise };
  }));

  // Resolve each run with its own key and verify 3 independent starts occurred.
  pending.forEach((run, index) => {
    run.ready.resolve(keys[index]);
    run.complete.resolve(keys[index]);
  });

  assert.deepEqual(await Promise.all(calls), keys);
  assert.equal(starts, 3);
});

// TEST 4: Once `complete` settles, the entry is released so a subsequent call starts a fresh run.
test('completed work is released so a later refresh starts new requests', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  let starts = 0;
  const start = () => {
    starts += 1;
    return { ready: Promise.resolve('ready'), complete: Promise.resolve(`complete-${starts}`) };
  };

  assert.equal(await coordinate('account:1:credentials:1', 'complete', start), 'complete-1');
  assert.equal(await coordinate('account:1:credentials:1', 'complete', start), 'complete-2');
  assert.equal(starts, 2);
});

// TEST 5: If a caller only awaits `'trading'` and `complete` rejects in the background, the rejection is
// swallowed safely and the entry is released for future retries.
test('a rejected background completion is handled and does not prevent retry', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const complete = deferred<string>();
  const trading = coordinate('account:1:credentials:1', 'trading', () => ({
    ready: Promise.resolve('ready'), complete: complete.promise,
  }));

  assert.equal(await trading, 'ready');

  // Reject the background `complete` promise when no caller is awaiting it.
  complete.reject(new Error('ancillary request failed'));

  // Flush the microtask queue so the coordinator's `.then(release, release)` handler runs.
  await Promise.resolve();

  // Verify a subsequent call starts a new run cleanly.
  let starts = 0;
  const retried = coordinate('account:1:credentials:1', 'complete', () => {
    starts += 1;
    return { ready: Promise.resolve('ready again'), complete: Promise.resolve('retried') };
  });

  assert.equal(await retried, 'retried');
  assert.equal(starts, 1);
});

// TEST 6: Rejections propagate to callers awaiting that stage, and the run is released once settled.
test('readiness failures reach callers and are released when the run finishes', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const ready = deferred<string>();
  const complete = deferred<string>();
  const run = { ready: ready.promise, complete: complete.promise };
  const tradingFailure = assert.rejects(coordinate('account:1:credentials:1', 'trading', () => run), /policy unavailable/);
  const completeFailure = assert.rejects(coordinate('account:1:credentials:1', 'complete', () => run), /policy unavailable/);
  ready.reject(new Error('policy unavailable'));
  complete.reject(new Error('policy unavailable'));
  await Promise.all([tradingFailure, completeFailure]);

  // Verify the next call after failure starts a fresh run and succeeds.
  assert.equal(await coordinate('account:1:credentials:1', 'trading', () => ({
    ready: Promise.resolve('recovered'), complete: Promise.resolve('recovered'),
  })), 'recovered');
});

// TEST 7: When a caller only awaits `'complete'` and `ready` rejects, `ready`'s rejection is attached
// internally so Node/React Native never emits an unhandled rejection warning.
test('a complete-only caller does not leave a readiness rejection unhandled', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  assert.equal(await coordinate('account:1:credentials:1', 'complete', () => ({
    ready: Promise.reject(new Error('readiness failed')),
    complete: Promise.resolve('completed with failed snapshot'),
  })), 'completed with failed snapshot');
});

// TEST 8: If `start()` throws synchronously, no stale entry is left in `inFlight` and the error is returned as a rejected promise.
test('synchronous startup errors do not leave an in-flight entry', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  await assert.rejects(coordinate('account:1:credentials:1', 'trading', () => {
    throw new Error('startup failed');
  }), /startup failed/);

  assert.equal(await coordinate('account:1:credentials:1', 'complete', () => ({
    ready: Promise.resolve('ready'), complete: Promise.resolve('retry completed'),
  })), 'retry completed');
});
