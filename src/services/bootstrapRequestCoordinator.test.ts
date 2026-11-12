// =============================================================================
// TEST FILE for: bootstrapRequestCoordinator.ts
//
// HOW IT WORKS
// Runs the real helper with fake loads. The test finishes (or fails) each
// fake load by hand, at the moment it wants, and then checks what callers got.
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/bootstrapRequestCoordinator.test.ts
// =============================================================================

// Test tools, and the helper being tested.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBootstrapRequestCoordinator } from './bootstrapRequestCoordinator';

// Helper: a promise the test can finish (resolve) or fail (reject) by hand.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

// TEST 1: a caller waiting for "trading" gets its answer while the rest is
// still loading, and a second caller joins the same load.
test('trading readiness resolves while ancillary bootstrap requests remain pending', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const ready = deferred<string>();
  const complete = deferred<string>();
  let starts = 0;
  // A fake load starter that counts how often it is called.
  const start = () => {
    starts += 1;
    return { ready: ready.promise, complete: complete.promise };
  };
  // Two callers with the same label: one waits for "trading", one for
  // "complete".
  const trading = coordinate('account:1:credentials:1', 'trading', start);
  let allFinished = false;
  const full = coordinate('account:1:credentials:1', 'complete', start);
  void full.then(() => { allFinished = true; });

  // Finish the "ready" stage: the trading caller gets its answer, the complete
  // caller is still waiting, and only one load was started.
  ready.resolve('policy and symbols ready');
  assert.equal(await trading, 'policy and symbols ready');
  assert.equal(allFinished, false);
  assert.equal(starts, 1);

  // Finish everything: the complete caller gets its answer.
  complete.resolve('all snapshots ready');
  assert.equal(await full, 'all snapshots ready');
});

// TEST 2: a caller that arrives after "ready" still joins the same load.
test('complete callers arriving after trading readiness join the original run', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const ready = deferred<string>();
  const complete = deferred<string>();
  let starts = 0;
  const start = () => {
    starts += 1;
    return { ready: ready.promise, complete: complete.promise };
  };
  const trading = coordinate('account:1:credentials:1', 'trading', start);
  ready.resolve('ready');
  await trading;

  // Late callers get the very same promises; nothing new is started.
  const full = coordinate('account:1:credentials:1', 'complete', start);
  assert.equal(full, complete.promise);
  assert.equal(coordinate('account:1:credentials:1', 'trading', start), ready.promise);
  assert.equal(starts, 1);
  complete.resolve('complete');
  await full;
});

// TEST 3: different accounts or different login tokens never share a load.
test('account namespaces and credential generations cannot join another run', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const keys = ['broker-a:account-1:generation-1', 'broker-a:account-1:generation-2', 'broker-b:account-1:generation-1'];
  const pending = keys.map(() => ({ ready: deferred<string>(), complete: deferred<string>() }));
  let starts = 0;
  // Three different labels give three separate loads.
  const calls = keys.map((key, index) => coordinate(key, 'trading', () => {
    starts += 1;
    return { ready: pending[index].ready.promise, complete: pending[index].complete.promise };
  }));

  pending.forEach((run, index) => {
    run.ready.resolve(keys[index]);
    run.complete.resolve(keys[index]);
  });
  assert.deepEqual(await Promise.all(calls), keys);
  assert.equal(starts, 3);
});

// TEST 4: a finished load is forgotten; the next call starts a new load.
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

// TEST 5: a failure in the background is handled, and the next call can
// start a new load.
test('a rejected background completion is handled and does not prevent retry', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  const complete = deferred<string>();
  const trading = coordinate('account:1:credentials:1', 'trading', () => ({
    ready: Promise.resolve('ready'), complete: complete.promise,
  }));
  assert.equal(await trading, 'ready');

  // The background stage fails.
  complete.reject(new Error('ancillary request failed'));
  // Flush the completion handler, without creating a consumer of that stage.
  await Promise.resolve();
  // A new caller starts a fresh load, exactly once.
  let starts = 0;
  const retried = coordinate('account:1:credentials:1', 'complete', () => {
    starts += 1;
    return { ready: Promise.resolve('ready again'), complete: Promise.resolve('retried') };
  });
  assert.equal(await retried, 'retried');
  assert.equal(starts, 1);
});

// TEST 6: a failure in "ready" reaches both kinds of caller; afterwards a new
// load can start.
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

  // A fresh load works again.
  assert.equal(await coordinate('account:1:credentials:1', 'trading', () => ({
    ready: Promise.resolve('recovered'), complete: Promise.resolve('recovered'),
  })), 'recovered');
});

// TEST 7: if "ready" fails but nobody waits for it, there is no
// "unhandled error" warning.
test('a complete-only caller does not leave a readiness rejection unhandled', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  assert.equal(await coordinate('account:1:credentials:1', 'complete', () => ({
    ready: Promise.reject(new Error('readiness failed')),
    complete: Promise.resolve('completed with failed snapshot'),
  })), 'completed with failed snapshot');
});

// TEST 8: if starting a load throws an error straight away, nothing is
// remembered and the next call can start a load.
test('synchronous startup errors do not leave an in-flight entry', async () => {
  const coordinate = createBootstrapRequestCoordinator<string>();
  await assert.rejects(coordinate('account:1:credentials:1', 'trading', () => {
    throw new Error('startup failed');
  }), /startup failed/);
  assert.equal(await coordinate('account:1:credentials:1', 'complete', () => ({
    ready: Promise.resolve('ready'), complete: Promise.resolve('retry completed'),
  })), 'retry completed');
});
