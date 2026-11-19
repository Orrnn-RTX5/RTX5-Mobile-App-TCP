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
  clearApiLatencySamples,
  getApiLatencySamples,
  recordApiLatency,
  sanitizeApiLatencyEndpoint,
  timedFetch,
} from './apiLatency';

// Helper that temporarily replaces `globalThis.fetch` for the duration of a test and clears recorded samples afterward.
function mockFetch(t: { after: (fn: () => void) => void }, implementation: typeof fetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => {
    globalThis.fetch = originalFetch;
    clearApiLatencySamples();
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
    /Request timed out after 10ms/,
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
    /Request timed out after 10ms/,
  );

  const [sample] = getApiLatencySamples();
  assert.equal(sample.label, 'apiClient.GET');
  assert.equal(sample.status, null);
  assert.equal(sample.ok, false);
  assert.equal(sample.error, 'Request timed out after 10ms');
});
