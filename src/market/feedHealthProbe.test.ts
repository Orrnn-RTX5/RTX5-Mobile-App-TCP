// ============================================================================
// FILE: src/market/feedHealthProbe.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit and source-contract tests for `feedHealthProbe.ts` (Backend Contract v3,
//   section 5.2 `/ws/feed/status` probe).
//   Verifies that:
//     1. `healthy` = `symbols_fresh > 0` AND at least one provider has `connected: true`.
//     2. `status: "upstream_disconnected"` and `upstream_connected: false` (e.g.
//        Orrnn live readings) are ignored when `symbols_fresh > 0` and a provider
//        is connected.
//     3. Legacy `auth_accepted` and `market_available` fields are ignored.
//     4. `degraded` = `symbols_fresh == 0` with a connected provider, OR
//        `symbols_fresh > 0` with no connected provider.
//     5. `down` = `symbols_fresh == 0` AND no connected provider.
//     6. Payloads missing both `symbols_fresh` and `providers` (or with invalid
//        `observedAt`) return `null`.
//     7. A `'down'` verdict is purely diagnostic and never blocks the quote socket.
//     8. The HTTP probe is on-demand, tokenless, uses a 10 s timeout, and never
//        polls on an interval.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Synchronous file reader used to inspect `feedHealthProbe.ts` source text.
import { readFileSync } from 'node:fs';

// Path resolver used to locate `src/market/feedHealthProbe.ts`.
import { resolve } from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Import probe timeout constant and payload classifier from `feedHealthProbe`.
import {
  FEED_STATUS_PROBE_TIMEOUT_MS,
  normalizeFeedStatusVerdict,
} from './feedHealthProbe';

// Import state reducer and socket-blocking guard to verify a `'down'` verdict never blocks the socket.
import {
  feedHealthBlocksSocketConnection,
  initialFeedHealthState,
  reduceFeedHealth,
} from './feedHealthState';

// Live readings from Backend Contract v3, section 5.2 (trimmed).
const TRIVANTA_STATUS = {
  broker_id: 'trivanta-markets',
  status: 'healthy',
  upstream_connected: true,
  upstream_mode: 'fix',
  symbols_total: 61,
  symbols_fresh: 59,
  symbols_stale: 2,
  providers: [{ id: 'rtx_market_data', connected: true }],
};

// Live reading from Orrnn where `status` is `'upstream_disconnected'` while `symbols_fresh` is 57.
const ORRNN_STATUS = {
  broker_id: 'Orrnn',
  status: 'upstream_disconnected',
  upstream_connected: false,
  upstream_mode: 'none',
  symbols_total: 62,
  symbols_fresh: 57,
  symbols_stale: 5,
  providers: [{ id: 'rtx_market_data', connected: true }],
};

// Test 1: Trivanta reading (`symbols_fresh: 59`, `connected: true`) classifies as `'healthy'`.
test('healthy = symbols_fresh > 0 and a connected provider (Trivanta live reading)', () => {
  assert.deepEqual(normalizeFeedStatusVerdict(TRIVANTA_STATUS, 1_000), {
    observedAt: 1_000,
    verdict: 'healthy',
    symbolsFresh: 59,
    providerConnected: true,
  });
});

// Test 2: Orrnn reading (`upstream_disconnected`, `symbols_fresh: 57`, `connected: true`) still classifies as `'healthy'`.
test('Orrnn upstream_disconnected / upstream_connected:false is ignored while symbols are fresh', () => {
  const verdict = normalizeFeedStatusVerdict(ORRNN_STATUS, 1_000);
  assert.equal(verdict?.verdict, 'healthy');
  assert.equal(verdict?.symbolsFresh, 57);
});

// Test 3: Legacy v2 keys (`auth_accepted`, `market_available`) never alter the v3 classification rule.
test('a missing auth_accepted / market_available never degrades the verdict', () => {
  // Neither key exists in v3. Present or absent, they do not change the rule.
  assert.equal(normalizeFeedStatusVerdict({ ...TRIVANTA_STATUS, auth_accepted: false }, 1)?.verdict, 'healthy');
  assert.equal(normalizeFeedStatusVerdict({ ...TRIVANTA_STATUS, market_available: false }, 1)?.verdict, 'healthy');
});

// Test 4: `symbols_fresh: 0` with a connected provider classifies as `'degraded'`.
test('degraded = symbols_fresh == 0 while a provider is connected', () => {
  assert.equal(
    normalizeFeedStatusVerdict({ ...TRIVANTA_STATUS, symbols_fresh: 0 }, 1)?.verdict,
    'degraded',
  );
});

// Test 5: `symbols_fresh: 0` with no connected provider classifies as `'down'`.
test('down = no provider connected and symbols_fresh == 0', () => {
  const down = normalizeFeedStatusVerdict({
    ...TRIVANTA_STATUS,
    symbols_fresh: 0,
    providers: [{ id: 'rtx_market_data', connected: false }],
  }, 1);

  assert.equal(down?.verdict, 'down');
  assert.equal(down?.providerConnected, false);

  // Empty `providers: []` with `symbols_fresh: 0` also classifies as `'down'`.
  assert.equal(
    normalizeFeedStatusVerdict({ symbols_fresh: 0, providers: [] }, 1)?.verdict,
    'down',
  );
});

// Test 6: `symbols_fresh > 0` without any connected provider classifies as `'degraded'`, not `'down'`.
test('fresh symbols without a connected provider are degraded, not down', () => {
  assert.equal(
    normalizeFeedStatusVerdict({ symbols_fresh: 3, providers: [{ id: 'x', connected: false }] }, 1)?.verdict,
    'degraded',
  );
});

// Test 7: Malformed payloads or non-positive timestamps return `null`.
test('payloads without symbols_fresh or providers are not a verdict', () => {
  assert.equal(normalizeFeedStatusVerdict({ status: 'healthy' }, 1), null);
  assert.equal(normalizeFeedStatusVerdict(null, 1), null);
  assert.equal(normalizeFeedStatusVerdict(TRIVANTA_STATUS, 0), null);
});

// Test 8: Recording a `'down'` server status sets `status: 'provider_down'` for diagnostics without blocking the socket.
test('a "down" verdict is diagnostic only and never blocks the quote socket', () => {
  const identity = { brokerId: 'Orrnn', accountLogin: '200074', sessionEpoch: 1 };
  const bound = reduceFeedHealth(initialFeedHealthState, {
    type: 'BIND_SESSION',
    identity,
    transportConfigured: true,
    credentialApproved: true,
  });

  const down = normalizeFeedStatusVerdict({ symbols_fresh: 0, providers: [] }, 5_000)!;
  const afterStatus = reduceFeedHealth(bound, { type: 'SERVER_STATUS', identity, health: down });
  assert.equal(afterStatus.status, 'provider_down');
  assert.equal(feedHealthBlocksSocketConnection(afterStatus, identity), false);
});

// Test 9: Source-code contract verifying 10 s timeout, exact `feedStatusUrl`, no query/token injection, and no interval timer.
test('probe is on demand, tokenless, and bounded by a 10 s timeout', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/market/feedHealthProbe.ts'), 'utf8');
  assert.equal(FEED_STATUS_PROBE_TIMEOUT_MS, 10_000);
  assert.match(source, /timeoutMs: FEED_STATUS_PROBE_TIMEOUT_MS/);
  assert.match(source, /const statusUrl = cleanString\(capture\.session\.feedStatusUrl\)/);
  assert.doesNotMatch(source, /searchParams\.set|feedToken|feedAuth|accessToken/);
  assert.doesNotMatch(source, /setInterval\s*\(/);
});
