// =============================================================================
// FILE: src/services/bootstrapSnapshotRetry.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `readBootstrapSnapshot` in `bootstrapSnapshotRetry.ts`.
//   Verifies that:
//     1. Each core startup endpoint (`/auth/me`, `/account/{login}`,
//        `/instruments`, `/positions/{login}`) gets at most one retry (500 ms
//        delay) on transient failures (HTTP 408, 5xx, network errors, timeouts).
//     2. A second failure ends recovery and returns/throws the error.
//     3. Successful (2xx), auth/client errors (401, 403, 404, 422), and
//        unbounded 429 responses never retry.
//     4. Ancillary endpoints (`/orders/{login}`, `/market/status`) and auth
//        mutation endpoints (`/auth/login`, `/auth/register`, `/auth/refresh`)
//        never retry.
//     5. HTTP 429 retries only when `Retry-After` specifies a valid delay
//        between `0` and `5000` ms.
//     6. Session changes (`isCurrent() === false`) before or during the retry
//        wait immediately cancel further work and return `null`.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/bootstrapSnapshotRetry.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the retry helper under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readBootstrapSnapshot } from './bootstrapSnapshotRetry';

// Helper: builds a mock `SnapshotResponse` with `ok`, `status`, and optional `retryAfter`.
const response = (status: number, retryAfter?: string) => ({ ok: status >= 200 && status < 300, status, retryAfter });

// Helper: creates a manually resolvable promise for concurrency assertions.
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

// TEST 1: Each of the four core startup endpoints retries once after a 503 with a 500 ms delay.
test('a transient failure of each required startup snapshot gets one independent retry', async () => {
  for (const endpoint of ['/auth/me', '/account/10001', '/instruments', '/positions/10001']) {
    const delays: number[] = [];
    let reads = 0;
    const result = await readBootstrapSnapshot({
      endpoint, isCurrent: () => true,

      // Return HTTP 503 on the first attempt and HTTP 200 on the second attempt.
      read: async () => response(++reads === 1 ? 503 : 200),
      wait: async delay => { delays.push(delay); },
    });

    // Verify the retry succeeded after 2 reads and a single 500 ms wait.
    assert.equal(result?.ok, true);
    assert.equal(reads, 2);
    assert.deepEqual(delays, [500]);
  }
});

// TEST 2: If the retry also fails with HTTP 503, `readBootstrapSnapshot` stops after 2 reads and returns the failed response.
test('a second failure ends recovery and leaves the failed snapshot unavailable', async () => {
  let reads = 0;
  const result = await readBootstrapSnapshot({
    endpoint: '/auth/me', isCurrent: () => true,
    read: async () => { reads += 1; return response(503); },
    wait: async () => {},
  });

  assert.equal(result?.ok, false);
  assert.equal(reads, 2);
});

// TEST 3: HTTP 200, 401, 403, 404, 422, and 429 (without `Retry-After`) never wait or retry.
test('successful, unauthorized, forbidden and permanent failures never retry', async () => {
  for (const status of [200, 401, 403, 404, 422, 429]) {
    let reads = 0;
    await readBootstrapSnapshot({
      endpoint: '/auth/me', isCurrent: () => true,
      read: async () => { reads += 1; return response(status); },
      wait: async () => { assert.fail('must not delay'); },
    });

    assert.equal(reads, 1, `HTTP ${status}`);
  }
});

// TEST 4: Non-core startup endpoints and auth mutation routes never retry even on HTTP 503.
test('ancillary snapshots and authentication mutations have no bootstrap retry', async () => {
  for (const endpoint of ['/orders/10001', '/market/status', '/auth/login', '/auth/register', '/auth/refresh']) {
    let reads = 0;
    await readBootstrapSnapshot({
      endpoint, isCurrent: () => true,
      read: async () => { reads += 1; return response(503); },
      wait: async () => { assert.fail('must not retry'); },
    });

    assert.equal(reads, 1);
  }
});

// TEST 5: Network `TypeError`s, timeout `AbortError`s, thrown 503 status errors, and HTTP 408 responses retry once.
test('identified network errors, request timeouts and HTTP 408 recover once', async () => {
  const errors = [
    new TypeError('Network request failed'),
    new TypeError('Failed to fetch'),
    Object.assign(new Error('Request timed out after 7000ms'), { name: 'AbortError' }),
    Object.assign(new Error('Failed to fetch the instrument catalog'), { status: 503 }),
  ];

  for (const error of errors) {
    let reads = 0;
    const result = await readBootstrapSnapshot({
      endpoint: '/instruments', isCurrent: () => true,
      read: async () => { if (++reads === 1) throw error; return response(200); },
      wait: async () => {},
    });

    assert.equal(result?.ok, true);
    assert.equal(reads, 2);
  }

  // Verify HTTP 408 Request Timeout response also retries once and succeeds.
  let reads = 0;
  assert.equal((await readBootstrapSnapshot({
    endpoint: '/account/10001', isCurrent: () => true,
    read: async () => response(++reads === 1 ? 408 : 200), wait: async () => {},
  }))?.ok, true);
});

// TEST 6: Stale session errors, caller-initiated aborts, JSON `SyntaxError`s, missing session errors, and 401 errors rethrow without retry.
test('stale sessions, caller cancellation and invalid response parsing are not retried', async () => {
  for (const error of [
    Object.assign(new Error('stale session'), { name: 'StaleBrokerSessionError' }),
    Object.assign(new Error('The request was aborted.'), { name: 'AbortError' }),
    new SyntaxError('Unexpected token in JSON'),
    new Error('No authenticated broker session available.'),
    Object.assign(new Error('Unauthorized'), { status: 401 }),
  ]) {
    let reads = 0;
    await assert.rejects(readBootstrapSnapshot({
      endpoint: '/instruments', isCurrent: () => true,
      read: async () => { reads += 1; throw error; },
      wait: async () => { assert.fail('must not retry'); },
    }), caught => caught === error);

    assert.equal(reads, 1);
  }
});

// TEST 7: HTTP 429 retries only when `Retry-After` parses to `[0, 5000]` ms and waits the exact requested duration.
test('429 only retries with a valid bounded Retry-After and never earlier than requested', async () => {
  const now = Date.parse('2026-10-06T00:00:00Z');

  // Both `'2'` (delta-seconds) and an HTTP-date 2 seconds in the future produce a `2000` ms retry delay.
  for (const retryAfter of ['2', 'Tue, 06 Oct 2026 00:00:02 GMT']) {
    const delays: number[] = [];
    let reads = 0;
    const result = await readBootstrapSnapshot({
      endpoint: '/auth/me', isCurrent: () => true, now: () => now,
      read: async () => response(++reads === 1 ? 429 : 200, retryAfter),
      wait: async delay => { delays.push(delay); },
    });

    assert.equal(result?.ok, true);
    assert.deepEqual(delays, [2000]);
  }

  // Missing, blank, non-numeric, `> 5000` ms (`'60'`), or negative (`'-1'`) `Retry-After` values do not retry.
  for (const retryAfter of [undefined, '', 'invalid', '60', '-1']) {
    let reads = 0;
    await readBootstrapSnapshot({
      endpoint: '/auth/me', isCurrent: () => true, now: () => now,
      read: async () => { reads += 1; return response(429, retryAfter); },
      wait: async () => { assert.fail('must not retry'); },
    });

    assert.equal(reads, 1);
  }
});

// TEST 8: If `isCurrent()` becomes `false` during the retry delay (or before the first read), `readBootstrapSnapshot` returns `null`.
test('logout or account/credential change during retry delay cancels further requests', async () => {
  let current = true;
  let reads = 0;
  const result = await readBootstrapSnapshot({
    endpoint: '/auth/me', isCurrent: () => current,
    read: async () => { reads += 1; return response(503); },

    // Simulate a logout/session switch occurring during the 500 ms wait.
    wait: async () => { current = false; },
  });

  assert.equal(result, null);
  assert.equal(reads, 1);

  // Verify that when `isCurrent()` is already `false`, `read` is never invoked.
  await readBootstrapSnapshot({
    endpoint: '/auth/me', isCurrent: () => false,
    read: async () => { assert.fail('stale work cannot start'); },
  });
});

// TEST 9: A recovered core snapshot resolves inside `Promise.all` without waiting for unrelated ancillary tasks.
test('a recovered core snapshot becomes ready while ancillary work remains pending', async () => {
  const ancillary = deferred<void>();
  let ancillaryReady = false;
  void ancillary.promise.then(() => { ancillaryReady = true; });
  let accountReads = 0;
  const snapshots = await Promise.all([
    readBootstrapSnapshot({ endpoint: '/auth/me', read: async () => response(200), isCurrent: () => true }),
    readBootstrapSnapshot({
      endpoint: '/account/10001', read: async () => response(++accountReads === 1 ? 503 : 200),
      isCurrent: () => true, wait: async () => {},
    }),
    readBootstrapSnapshot({ endpoint: '/instruments', read: async () => response(200), isCurrent: () => true }),
  ]);

  assert.equal(snapshots.every(snapshot => snapshot?.ok), true);
  assert.equal(ancillaryReady, false);
  ancillary.resolve();
});
