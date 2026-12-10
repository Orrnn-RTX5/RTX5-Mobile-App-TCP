// ============================================================================
// FILE: src/utils/apiLatency.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/apiLatency.ts`. It verifies that:
//   1. `sanitizeApiLatencyEndpoint` strips hostnames, masks account logins,
//      and redacts sensitive query parameters (`token`, `password`, `sig`, etc.).
//   2. `recordApiLatency` redacts secrets from error messages and caps the
//      in-memory ring buffer at 120 samples (newest first).
//   3. `timedFetch` records status/duration for successful and failed requests
//      and aborts hung requests when `timeoutMs` expires.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  API_FETCH_TIMEOUT_MS,
  clearApiLatencySamples,
  getApiLatencySamples,
  isAbortOrLifecycleSuspensionError,
  recordApiLatency,
  sanitizeApiLatencyEndpoint,
  timedFetch,
} from './apiLatency';
import {
  __resetNetworkQualityForTests,
  getNetworkQualitySnapshot,
  updateNetworkQualityFromNetInfo,
} from './networkQuality';

// Helper that temporarily replaces `globalThis.fetch` for the duration of a test and clears recorded samples afterward.
function mockFetch(t: { after: (fn: () => void) => void }, implementation: typeof fetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => {
    globalThis.fetch = originalFetch;
    clearApiLatencySamples();
    __resetNetworkQualityForTests();
  });
}

// Verify endpoint sanitization removes origins, redacts query values, and replaces account login path segments with `:login`.
test('sanitizeApiLatencyEndpoint strips host and redacts sensitive query values', () => {
  assert.equal(
    sanitizeApiLatencyEndpoint('https://backend.orrnn.com/api/v2/auth/login?token=%5Bredacted-fixture%5D&symbol=BTCUSD'),
    '/api/v2/auth/login?token=[redacted]&symbol=[redacted]',
  );

  assert.equal(
    sanitizeApiLatencyEndpoint('/orders?password=1234&ticket=42'),
    '/orders?password=[redacted]&ticket=[redacted]',
  );

  assert.equal(
    sanitizeApiLatencyEndpoint('/feed?sig=backend-declared-secret&instrument=EURUSD'),
    '/feed?sig=[redacted]&instrument=[redacted]',
  );

  assert.equal(
    sanitizeApiLatencyEndpoint('/account/000200082'),
    '/account/:login',
  );

  assert.equal(
    sanitizeApiLatencyEndpoint('https://broker.example/api/v2/accounts/200082?token=secret'),
    '/api/v2/accounts/:login?token=[redacted]',
  );

  assert.equal(sanitizeApiLatencyEndpoint('/positions/000200082'), '/positions/:login');
  assert.equal(sanitizeApiLatencyEndpoint('/orders/200082'), '/orders/:login');
});

// Verify that error strings passed to `recordApiLatency` have WebSocket signatures and Bearer tokens scrubbed.
test('recordApiLatency redacts credential-bearing URLs from error messages', () => {
  clearApiLatencySamples();
  const sample = recordApiLatency({
    label: 'feed.failure',
    endpoint: '/feed?sig=secret-value',
    durationMs: 10,
    error: new Error('failed wss://services.example/ws/feed?sig=secret-value&symbol=XAUUSD Authorization: Bearer access-secret'),
  });

  assert.doesNotMatch(sample.endpoint, /secret-value/);
  assert.doesNotMatch(sample.error ?? '', /secret-value|access-secret|XAUUSD/);
  assert.match(sample.error ?? '', /sig=\[redacted\]/);
  assert.match(sample.error ?? '', /Authorization: \[redacted\]/);
});

// Verify that `recordApiLatency` prepends new samples and trims the buffer to 120 entries.
test('recordApiLatency stores newest samples first and caps the in-memory buffer', () => {
  clearApiLatencySamples();

  for (let index = 0; index < 125; index += 1) {
    recordApiLatency({
      label: `sample.${index}`,
      method: 'GET',
      endpoint: `/sample/${index}`,
      source: 'unknown',
      status: 200,
      ok: true,
      durationMs: index,
    });
  }

  const samples = getApiLatencySamples();
  assert.equal(samples.length, 120);
  assert.equal(samples[0].label, 'sample.124');
  assert.equal(samples[samples.length - 1].label, 'sample.5');
});

// Verify that `timedFetch` records HTTP status, method, endpoint, and source when a request succeeds.
test('timedFetch records status, method, endpoint, and source for successful responses', async (t) => {
  clearApiLatencySamples();
  mockFetch(t, (async () => new Response(JSON.stringify({ ok: true }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  })) as typeof fetch);

  const response = await timedFetch('https://backend.orrnn.com/api/v2/orders', {
    method: 'POST',
  }, {
    label: 'trade.placeMarketOrder.buy',
    method: 'POST',
    endpoint: '/orders',
    source: 'trade',
  });

  assert.equal(response.status, 201);
  const [sample] = getApiLatencySamples();
  assert.equal(sample.label, 'trade.placeMarketOrder.buy');
  assert.equal(sample.method, 'POST');
  assert.equal(sample.endpoint, '/orders');
  assert.equal(sample.source, 'trade');
  assert.equal(sample.status, 201);
  assert.equal(sample.ok, true);
  assert.equal(typeof sample.durationMs, 'number');
});

// Verify that `timedFetch` records a failed latency sample with `status: null` and `ok: false` before rethrowing network errors.
test('timedFetch records rejected network calls before rethrowing', async (t) => {
  clearApiLatencySamples();
  mockFetch(t, (async () => {
    throw new Error('network down');
  }) as typeof fetch);

  await assert.rejects(
    () => timedFetch('https://backend.orrnn.com/api/v2/auth/register', {
      method: 'POST',
    }, {
      label: 'auth.register',
      method: 'POST',
      endpoint: '/auth/register',
      source: 'register',
    }),
    /network down/,
  );

  const [sample] = getApiLatencySamples();
  assert.equal(sample.label, 'auth.register');
  assert.equal(sample.status, null);
  assert.equal(sample.ok, false);
  assert.equal(sample.error, 'network down');
});

// Verify that `timedFetch` aborts slow requests via `AbortController` and records a timeout error sample.
test('timedFetch aborts requests that exceed the frontend timeout', async (t) => {
  clearApiLatencySamples();
  mockFetch(t, (((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as typeof fetch));

  await assert.rejects(
    () => timedFetch('https://backend.orrnn.com/api/v2/account/200082', {
      method: 'GET',
    }, {
      label: 'apiClient.GET',
      method: 'GET',
      endpoint: '/account/200082',
      source: 'apiClient',
      timeoutMs: 10,
    }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.name, 'TimeoutError');
      assert.equal((err as Error & { isTimeout?: boolean }).isTimeout, true);
      assert.match(err.message, /Request timed out after 10ms/);
      assert.equal(isAbortOrLifecycleSuspensionError(err), false);
      return true;
    },
  );

  const [sample] = getApiLatencySamples();
  assert.equal(sample.label, 'apiClient.GET');
  assert.equal(sample.status, null);
  assert.equal(sample.ok, false);
  assert.equal(sample.error, 'Request timed out after 10ms');
});

// Verify that `Promise.race` rejects on timeout even if the underlying `fetch` implementation ignores `AbortSignal`.
test('timedFetch rejects on timeout even when native fetch ignores abort', async (t) => {
  clearApiLatencySamples();
  mockFetch(t, (() => new Promise<Response>(() => undefined)) as typeof fetch);

  await assert.rejects(
    () => timedFetch('https://backend.orrnn.com/api/v2/watchlist', undefined, {
      label: 'apiClient.GET',
      method: 'GET',
      endpoint: '/watchlist',
      source: 'apiClient',
      timeoutMs: 10,
    }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.name, 'TimeoutError');
      assert.equal((err as Error & { isTimeout?: boolean }).isTimeout, true);
      assert.match(err.message, /Request timed out after 10ms/);
      return true;
    },
  );

  const [sample] = getApiLatencySamples();
  assert.equal(sample.label, 'apiClient.GET');
  assert.equal(sample.status, null);
  assert.equal(sample.ok, false);
  assert.equal(sample.error, 'Request timed out after 10ms');
});

test('API_FETCH_TIMEOUT_MS defaults to 15000ms, distinguishes TimeoutError from AbortError, and reports network quality', async (t) => {
  __resetNetworkQualityForTests();
  if (!process.env.EXPO_PUBLIC_API_FETCH_TIMEOUT_MS) {
    assert.equal(API_FETCH_TIMEOUT_MS, 15_000);
  }

  const realAbort = new Error('cancelled by user');
  realAbort.name = 'AbortError';
  assert.equal(isAbortOrLifecycleSuspensionError(realAbort), true);

  let mode: 'timeout' | 'ok' = 'timeout';
  mockFetch(t, ((_input: RequestInfo | URL, init?: RequestInit) => {
    if (mode === 'ok') {
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    });
  }) as typeof fetch);

  // Two timeouts raise recentTimeoutCount to 2 and activate lowBandwidth; a success decays it.
  await assert.rejects(() =>
    timedFetch('https://backend.orrnn.com/api/v2/positions', undefined, {
      label: 'positions.GET',
      endpoint: '/positions',
      timeoutMs: 15,
    }),
  );
  assert.equal(getNetworkQualitySnapshot().recentTimeoutCount, 1);

  await assert.rejects(() =>
    timedFetch('https://backend.orrnn.com/api/v2/positions', undefined, {
      label: 'positions.GET',
      endpoint: '/positions',
      timeoutMs: 15,
    }),
  );
  assert.equal(getNetworkQualitySnapshot().recentTimeoutCount, 2);
  assert.equal(getNetworkQualitySnapshot().lowBandwidth, true);

  mode = 'ok';
  const okResp = await timedFetch('https://backend.orrnn.com/api/v2/positions', undefined, {
    label: 'positions.GET',
    endpoint: '/positions',
    timeoutMs: 15,
  });
  assert.equal(okResp.ok, true);
  assert.equal(getNetworkQualitySnapshot().recentTimeoutCount, 1);
  assert.equal(getNetworkQualitySnapshot().lowBandwidth, false);
});

test('timedFetch guards stalled response body reads and preserves Response properties/clone', async (t) => {
  __resetNetworkQualityForTests();
  let aborted = false;

  mockFetch(t, ((_input: RequestInfo | URL, init?: RequestInit) => {
    init?.signal?.addEventListener('abort', () => {
      aborted = true;
    });
    const fakeStalledResponse = {
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: () => new Promise<unknown>(() => undefined),
      text: () => new Promise<string>(() => undefined),
      arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined),
      clone() {
        return fakeStalledResponse;
      },
    } as unknown as Response;
    return Promise.resolve(fakeStalledResponse);
  }) as typeof fetch);

  const response = await timedFetch('https://backend.orrnn.com/api/v2/account/200082', undefined, {
    label: 'apiClient.GET',
    endpoint: '/account/200082',
    timeoutMs: 1000,
    bodyTimeoutMs: 20,
  });

  assert.equal(response.ok, true);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'application/json');

  const cloned = response.clone();
  await assert.rejects(
    () => cloned.json(),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.name, 'TimeoutError');
      assert.equal((err as Error & { isTimeout?: boolean }).isTimeout, true);
      assert.match(err.message, /Request timed out after 20ms/);
      return true;
    },
  );
  assert.equal(aborted, true, 'stalled body read must abort underlying AbortController');
});

test('timedFetch boosts timeouts above 1500ms on low-bandwidth networks', async (t) => {
  __resetNetworkQualityForTests();
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '3g', isConnectionExpensive: true },
  });

  const originalSetTimeout = globalThis.setTimeout;
  const scheduledDelays: number[] = [];
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (typeof delay === 'number') scheduledDelays.push(delay);
    return originalSetTimeout(fn, delay, ...args);
  }) as typeof setTimeout;

  t.after(() => {
    globalThis.setTimeout = originalSetTimeout;
  });

  mockFetch(t, (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch);

  const res = await timedFetch('https://backend.orrnn.com/api/v2/account/200082', undefined, {
    label: 'apiClient.GET',
    endpoint: '/account/200082',
    timeoutMs: 10_000,
  });
  assert.equal(res.status, 200);
  assert.ok(
    scheduledDelays.includes(17_500),
    `expected 10_000ms timeout to boost to 17_500ms on 3G, got ${JSON.stringify(scheduledDelays)}`,
  );
});
