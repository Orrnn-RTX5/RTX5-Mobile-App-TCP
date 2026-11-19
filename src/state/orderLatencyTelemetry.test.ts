// ============================================================================
// FILE: src/state/orderLatencyTelemetry.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/orderLatencyTelemetry.ts` and
//   `src/state/journalSessionScope.ts`.
//   Verifies that:
//     1. The in-memory order latency ring buffer caps at
//        `ORDER_LATENCY_BUFFER_LIMIT` (200), drops the oldest samples first,
//        assigns monotonic `sequence` numbers, extracts the last 8 characters
//        of `clientOrderId` as `traceId` (or `'unknown'`), and returns a
//        defensive copy from `getOrderLatencySamples()`.
//     2. `subscribeOrderLatencySamples` notifies listeners asynchronously on
//        the next macrotask (`setTimeout(..., 0)`), never synchronously on the
//        order execution path.
//     3. `buildJournalSessionScopeKey` produces a normalized, token-free scope
//        key that stays identical across token rotations.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Journal session scope helpers under test.
import { buildJournalSessionScopeKey, journalServerUrlFromApiBase } from './journalSessionScope';

// Order latency telemetry ring buffer and subscription functions under test.
import {
  ORDER_LATENCY_BUFFER_LIMIT,
  getOrderLatencySamples,
  recordOrderLatencySample,
  resetOrderLatencyTelemetryForTests,
  subscribeOrderLatencySamples,
} from './orderLatencyTelemetry';

// Test 1: Buffer enforces the 200-sample cap, drops oldest first, derives `traceId`, and returns a shallow copy.
test('buffer is capped at 200, assigns sequences and trace ids, and returns copies', () => {
  resetOrderLatencyTelemetryForTests();

  // Record 205 samples into the 200-capacity buffer.
  for (let index = 0; index < ORDER_LATENCY_BUFFER_LIMIT + 5; index += 1) {
    recordOrderLatencySample({ phase: 'placement_terminal', transport: 'rest', clientOrderId: `order-${index}-abcdefgh` });
  }

  const samples = getOrderLatencySamples();

  // Buffer length is capped at 200, and the first 5 samples (sequences 1..5) were evicted.
  assert.equal(samples.length, ORDER_LATENCY_BUFFER_LIMIT);
  assert.equal(samples[0].sequence, 6, 'oldest samples are dropped first');

  // Last 8 characters of `clientOrderId` become `traceId`.
  assert.equal(samples.at(-1)?.traceId, 'abcdefgh');

  // Mutating the returned array does not mutate the internal ring buffer.
  samples.pop();
  assert.equal(getOrderLatencySamples().length, ORDER_LATENCY_BUFFER_LIMIT);

  // Missing `clientOrderId` resolves `traceId` to `'unknown'`.
  assert.equal(recordOrderLatencySample({ phase: 'x', transport: 'rest' }).traceId, 'unknown');
});

// Test 2: Subscribers are invoked on a subsequent timer turn, not synchronously inside `recordOrderLatencySample`.
test('subscribers are notified on the next task, never synchronously', async () => {
  resetOrderLatencyTelemetryForTests();
  const seen: number[] = [];
  const unsubscribe = subscribeOrderLatencySamples((sample) => seen.push(sample.sequence));
  recordOrderLatencySample({ phase: 'placement_terminal', transport: 'rest' });

  // Immediately after `recordOrderLatencySample`, `seen` is still empty.
  assert.deepEqual(seen, []);

  // After yielding one macrotask turn, the subscriber receives sequence `1`.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(seen, [1]);
  unsubscribe();
});

// Test 3: `buildJournalSessionScopeKey` normalizes broker/origin strings and ignores auth tokens.
test('session scope key: normalized, token-free, stable across token rotation', () => {
  const session = { accountLogin: 5001, brokerId: ' FXTrust/ ', apiBase: 'https://FXTrustBrokerBackend.orrnn.com/api/v2/' };
  assert.equal(
    buildJournalSessionScopeKey(session),
    'authenticated|5001|fxtrust|https://fxtrustbrokerbackend.orrnn.com',
  );

  assert.equal(buildJournalSessionScopeKey(null), 'anonymous|||');
  assert.equal(journalServerUrlFromApiBase('https://host/api/v2'), 'https://host');
  assert.equal(
    buildJournalSessionScopeKey({ ...session, accessToken: 'secret' } as typeof session),
    buildJournalSessionScopeKey(session),
  );
});
