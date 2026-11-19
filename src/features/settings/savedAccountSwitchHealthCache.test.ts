// ============================================================================
// TEST FILE for savedAccountSwitchHealthCache.ts
//
// It checks the five rules of the health cache:
// 1. two requests at the same time share one server call,
// 2. a good answer is reused only until the TTL time is over,
// 3. a failed check is forgotten, so the next try checks again,
// 4. different servers never share an answer,
// 5. after clear(), an old check that finishes late is ignored.
//
// "async / await" = the test waits for a Promise to finish before going on.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Node's test function.
import test from 'node:test';

// The function that we want to test.
import { createSavedAccountSwitchHealthCache } from './savedAccountSwitchHealthCache';

// Helper: makes a Promise that the test can finish by hand, at the moment it wants.
// This lets a test "pause" a health check in the middle.
const createDeferred = () => {
  // "resolve" will finish the Promise with success. ("!" tells TypeScript it is set later.)
  let resolve!: () => void;

  // "reject" will finish the Promise with an error.
  let reject!: (error: unknown) => void;

  // Create the Promise and keep its two finish functions in the variables above.
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  // Give the Promise and both finish functions to the test.
  return { promise, resolve, reject };
};

// TEST 1: two requests for the same server share one running check.
test('saved-account switch reuses an in-flight exact-server health warm-up', async () => {
  // A check that we can pause.
  const deferred = createDeferred();

  // Every server URL that the fake check was asked for is written here.
  const requestedUrls: string[] = [];

  // Create a cache with a fake health check.
  const cache = createSavedAccountSwitchHealthCache({
    checkHealth: async (serverUrl) => {
      // Write down which URL was requested.
      requestedUrls.push(serverUrl);

      // Stay "running" until the test finishes the paused Promise.
      await deferred.promise;
    },

    // Good answers stay valid for 30 seconds.
    ttlMs: 30_000,
  });

  // First request (like opening the row).
  const warmup = cache.ensureHealthy('https://broker.example');

  // Second request for the same server while the first is still running.
  const switchVerification = cache.ensureHealthy('https://broker.example');

  // Let the waiting small tasks run once.
  await Promise.resolve();

  // Only ONE real check was started.
  assert.deepEqual(requestedUrls, ['https://broker.example']);

  // Now let the paused check finish.
  deferred.resolve();

  // Both requests finish together.
  await Promise.all([warmup, switchVerification]);

  // Still only one real check happened.
  assert.deepEqual(requestedUrls, ['https://broker.example']);
});

// TEST 2: a good answer is reused only inside the TTL time.
test('successful saved-account health is reused only within its TTL', async () => {
  // A fake clock that starts at time 1000.
  let now = 1_000;

  // Counts how many real checks happened.
  let calls = 0;
  const cache = createSavedAccountSwitchHealthCache({
    // Each real check adds 1 to the counter.
    checkHealth: async () => { calls += 1; },
    ttlMs: 30_000,

    // Use the fake clock instead of the real time.
    now: () => now,
  });

  // First check at time 1000 -> a real check runs.
  await cache.ensureHealthy('https://broker.example');

  // Move the clock to 30999. That is 29999 ms later, still inside the 30000 ms TTL.
  now = 30_999;

  // Ask again -> the saved answer is reused.
  await cache.ensureHealthy('https://broker.example');

  // So there was still only 1 real check.
  assert.equal(calls, 1);

  // Move the clock to 31000. That is exactly 30000 ms later, so the TTL is over.
  now = 31_000;

  // Ask again -> a new real check runs.
  await cache.ensureHealthy('https://broker.example');

  // Now there were 2 real checks.
  assert.equal(calls, 2);
});

// TEST 3: a failed check is not remembered.
test('failed saved-account health is evicted so the next switch retries', async () => {
  let calls = 0;
  const cache = createSavedAccountSwitchHealthCache({
    // The fake check fails the first time and passes after that.
    checkHealth: async () => {
      calls += 1;

      // First call: throw the error "offline".
      if (calls === 1) throw new Error('offline');
    },
    ttlMs: 30_000,
  });

  // The first request must fail with the "offline" error.
  await assert.rejects(cache.ensureHealthy('https://broker.example'), /offline/);

  // The second request tries again and passes.
  await cache.ensureHealthy('https://broker.example');

  // So the real check ran 2 times. The failure was not kept.
  assert.equal(calls, 2);
});

// TEST 4: answers of different servers are never mixed.
test('saved-account health warm-ups never cross broker server URLs', async () => {
  const requestedUrls: string[] = [];
  const cache = createSavedAccountSwitchHealthCache({
    // Write down each requested URL.
    checkHealth: async (serverUrl) => { requestedUrls.push(serverUrl); },
    ttlMs: 30_000,
  });

  // Ask for two different servers at the same time.
  await Promise.all([
    cache.ensureHealthy('https://broker-a.example'),
    cache.ensureHealthy('https://broker-b.example'),
  ]);

  // Each server must have been checked itself. sort() makes the order fixed.
  assert.deepEqual(requestedUrls.sort(), [
    'https://broker-a.example',
    'https://broker-b.example',
  ]);
});

// TEST 5: after clear(), an old check that finishes late must be ignored.
test('clearing saved-account health ignores late warm-up completions', async () => {
  // A check that we can pause.
  const deferred = createDeferred();
  let calls = 0;
  const cache = createSavedAccountSwitchHealthCache({
    checkHealth: async () => {
      // Count this check.
      calls += 1;

      // Only the first check waits on the paused Promise. Later checks finish at once.
      if (calls === 1) await deferred.promise;
    },
    ttlMs: 30_000,
  });

  // Start the first check. It is now paused.
  const staleWarmup = cache.ensureHealthy('https://broker.example');

  // Let the waiting small tasks run once.
  await Promise.resolve();

  // Clear the cache while that check is still running.
  cache.clear();

  // Now let the old check finish.
  deferred.resolve();

  // Wait for it to end.
  await staleWarmup;

  // Ask again. The old result must NOT have been saved, so a new real check runs.
  await cache.ensureHealthy('https://broker.example');

  // That makes 2 real checks in total.
  assert.equal(calls, 2);
});
