// ============================================================================
// FILE: src/market/marketDataTelemetry.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `marketDataTelemetry.ts`.
//   Verifies that:
//     1. Every telemetry event recorded via `recordMarketDataEvent` automatically
//        redacts sensitive values (such as URL query tokens and `Authorization`
//        headers) and caps the in-memory log at 200 events (`MAX_EVENTS`).
//     2. `fingerprintMarketDataHost` hashes URLs/hosts into a deterministic
//        8-character hex FNV-1a digest without leaking the hostname or secrets.
//     3. Operational metrics accurately track `liveQuoteSocketCount`,
//        `reconnectInProgress`, `completedReconnectCount`, and
//        `lastReconnectDurationMs`.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import telemetry functions under test.
import {
  fingerprintMarketDataHost,
  getMarketDataOperationalMetricsSnapshot,
  getMarketDataTelemetrySnapshot,
  recordMarketDataEvent,
  resetMarketDataTelemetryForTests,
  setLiveQuoteSocketConnected,
} from './marketDataTelemetry';

// Test 1: Event details are centrally redacted and the event buffer is capped at 200 items.
test('market-data telemetry is bounded and centrally redacts every event', () => {
  // Start from a clean telemetry buffer.
  resetMarketDataTelemetryForTests();

  // Record an event containing a secret query token and a Bearer authorization header.
  recordMarketDataEvent('socket_close', {
    url: 'wss://feed.example/ws?token=secret-token',
    Authorization: 'Bearer secret-access',
  });

  // Read the recorded event and serialize it to JSON.
  const first = getMarketDataTelemetrySnapshot()[0];
  const serialized = JSON.stringify(first);

  // Confirm neither secret appears in the snapshot and `[redacted]` is present instead.
  assert.doesNotMatch(serialized, /secret-token|secret-access/);
  assert.match(serialized, /\[redacted\]/);

  // Record 250 more events and verify the buffer retains at most 200 events.
  for (let index = 0; index < 250; index += 1) {
    recordMarketDataEvent('payload_dropped', { index });
  }

  assert.equal(getMarketDataTelemetrySnapshot().length, 200);
});

// Test 2: Host fingerprinting produces the same 8-char hex hash for the same host without exposing the hostname.
test('host fingerprints are stable and never expose the hostname', () => {
  const first = fingerprintMarketDataHost('wss://feed.example.test/ws/feed?token=secret');
  const second = fingerprintMarketDataHost('https://feed.example.test/status');

  // Both URLs share the hostname `feed.example.test`, so their fingerprints match.
  assert.equal(first, second);

  // Fingerprint never contains parts of the hostname or query secret.
  assert.doesNotMatch(first, /feed|example|secret/);

  // Fingerprint is an 8-character lowercase hexadecimal string.
  assert.match(first, /^[a-f0-9]{8}$/);
});

// Test 3: Operational metrics track reconnect start, socket open completion, and socket close.
test('operational metrics track socket count and reconnect completion', () => {
  resetMarketDataTelemetryForTests();

  // Scheduling a reconnect marks `reconnectInProgress: true`.
  recordMarketDataEvent('reconnect_scheduled', { delayMs: 1 });
  assert.equal(getMarketDataOperationalMetricsSnapshot().reconnectInProgress, true);

  // Opening the socket marks `liveQuoteSocketCount: 1`, clears `reconnectInProgress`, and increments `completedReconnectCount`.
  recordMarketDataEvent('socket_open', { transport: 'quotes_ws' });
  const connected = getMarketDataOperationalMetricsSnapshot();
  assert.equal(connected.liveQuoteSocketCount, 1);
  assert.equal(connected.reconnectInProgress, false);
  assert.equal(connected.completedReconnectCount, 1);
  assert.equal(typeof connected.lastReconnectDurationMs, 'number');

  // Closing the socket sets `liveQuoteSocketCount` back to `0`.
  recordMarketDataEvent('socket_close', { transport: 'quotes_ws' });
  assert.equal(getMarketDataOperationalMetricsSnapshot().liveQuoteSocketCount, 0);

  // Direct gauge helper `setLiveQuoteSocketConnected` also toggles `liveQuoteSocketCount` between `1` and `0`.
  setLiveQuoteSocketConnected(true);
  setLiveQuoteSocketConnected(false);
  assert.equal(getMarketDataOperationalMetricsSnapshot().liveQuoteSocketCount, 0);
});
