// ============================================================================
// FILE: src/market/feedHealthPresentation.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `buildFeedHealthBannerModel` and `resolveCompactFeedStatusLabel`
//   in `feedHealthPresentation.ts`.
//   Verifies that:
//     1. Provider outage models are broker-scoped, marked `'critical'`, carry
//        the last successful tick time, allow retry, and keep `visible: false`
//        (since full banners are suppressed on surfaces in favor of compact
//        status and per-row STALE indicators).
//     2. Socket closes map to `'reconnecting'` (`'Prices Delayed'`, retryable),
//        never an authentication failure.
//     3. Healthy live ticks produce `'Live prices are streaming'` with `visible: false`.
//     4. Unconfigured feeds report `'Broker feed is not configured'` without
//        any legacy feed-token copy.
//     5. Compact status labels (`resolveCompactFeedStatusLabel`) accurately
//        distinguish `'Unavailable'`, `'Connecting...'`, `'Reconnecting...'`,
//        `'Delayed'`, and `'LIVE'`.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import the presentation helpers under test.
import {
  buildFeedHealthBannerModel,
  resolveCompactFeedStatusLabel,
} from './feedHealthPresentation';

// Import the pure feed-health state machine and initial state to construct test states.
import { initialFeedHealthState, reduceFeedHealth } from './feedHealthState';

// Sample broker session identity used across tests.
const identity = { brokerId: 'trivanta-markets', accountLogin: '200074', sessionEpoch: 7 } as const;

// Helper that returns a bound, configured, credential-approved feed health state for `identity`.
const bound = () => reduceFeedHealth(initialFeedHealthState, {
  type: 'BIND_SESSION',
  identity,
  transportConfigured: true,
  credentialApproved: true,
});

// Test 1: Provider outage after an earlier tick builds a critical, retryable diagnostic model.
test('provider outage presentation is broker-scoped, critical, and retryable', () => {
  // Record an initial valid websocket tick at `t = 1_000`.
  const withTick = reduceFeedHealth(bound(), {
    type: 'LOCAL_TICK',
    identity,
    receivedAt: 1_000,
    bid: 1,
    ask: 2,
    transport: 'websocket',
  });

  // Ticks have stopped (evaluated long after) and /ws/feed/status says down.
  const providerDown = reduceFeedHealth(withTick, {
    type: 'SERVER_STATUS',
    identity,
    health: { observedAt: 100_000, verdict: 'down', symbolsFresh: 0, providerConnected: false },
  });

  // Build the banner model for `'trivanta-markets'`.
  const providerBanner = buildFeedHealthBannerModel(providerDown, 'trivanta-markets');

  // UI banners are suppressed on all surfaces; model still carries copy for diagnostics.
  assert.equal(providerBanner.visible, false);

  // Outage tone is `'critical'`.
  assert.equal(providerBanner.tone, 'critical');

  // Title indicates market data is unavailable.
  assert.equal(providerBanner.title, 'Market Data Unavailable');

  // Broker ID `'trivanta-markets'` is formatted into title case `'Trivanta Markets'`.
  assert.equal(providerBanner.brokerLabel, 'Trivanta Markets');

  // Reason explains that the broker market-data provider is offline.
  assert.equal(providerBanner.reasonLabel, 'Broker market-data provider is offline');

  // Preserves the timestamp (`1_000`) of the last acceptable live tick.
  assert.equal(providerBanner.lastSuccessAt, 1_000);

  // Outage state allows user retry.
  assert.equal(providerBanner.canRetry, true);
});

// Test 2: Closing the socket transitions to `'reconnecting'` (`'Prices Delayed'`, retryable).
test('a socket close is a retryable reconnect, never an auth failure', () => {
  // Dispatch `SOCKET_CLOSED` on the bound session.
  const closed = reduceFeedHealth(bound(), { type: 'SOCKET_CLOSED', identity });

  // Build the presentation model.
  const banner = buildFeedHealthBannerModel(closed, 'trivanta-markets');

  // State status is `'reconnecting'`.
  assert.equal(closed.status, 'reconnecting');

  // Banner remains hidden (`visible: false`).
  assert.equal(banner.visible, false);

  // Title is `'Prices Delayed'` (warning tone, not unavailable).
  assert.equal(banner.title, 'Prices Delayed');

  // Reason explains that the live connection was interrupted.
  assert.equal(banner.reasonLabel, 'Live connection was interrupted');

  // Reconnecting state is retryable.
  assert.equal(banner.canRetry, true);
});

// Test 3: A fresh websocket tick keeps the feed `'healthy'` with `'Live prices are streaming'`.
test('healthy feed does not render an outage banner', () => {
  // Dispatch a fresh websocket tick at `Date.now()`.
  const healthy = reduceFeedHealth(bound(), {
    type: 'LOCAL_TICK',
    identity,
    receivedAt: Date.now(),
    bid: 1,
    ask: 2,
    transport: 'websocket',
  });

  // Status is `'healthy'` with reason `'live_ticks'`.
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.reasonCategory, 'live_ticks');

  // Build the banner model and verify it is hidden and carries the healthy reason label.
  const banner = buildFeedHealthBannerModel(healthy, 'trivanta-markets');
  assert.equal(banner.visible, false);
  assert.equal(banner.reasonLabel, 'Live prices are streaming');
});

// Test 4: Binding with `transportConfigured: false` reports `'Broker feed is not configured'`.
test('an unconfigured feed URL keeps a diagnostic reason and ignores legacy feed-auth input', () => {
  // Bind a session whose transport URL is not configured.
  const unconfigured = reduceFeedHealth(initialFeedHealthState, {
    type: 'BIND_SESSION',
    identity,
    transportConfigured: false,
    credentialApproved: true,
  });

  // Build the banner model.
  const banner = buildFeedHealthBannerModel(unconfigured, 'trivanta-markets');

  // Banner is hidden and reports `'Broker feed is not configured'`.
  assert.equal(banner.visible, false);
  assert.equal(banner.reasonLabel, 'Broker feed is not configured');

  // Verify legacy feed-token phrasing never appears.
  assert.doesNotMatch(banner.reasonLabel, /feed_auth_context|Feed token/);
});

// Test 5: A fresh websocket tick without any `thresholds` policy is immediately `'healthy'`.
test('ticks without any health_policy are healthy, not "policy awaiting approval"', () => {
  const withTick = reduceFeedHealth(bound(), {
    type: 'LOCAL_TICK',
    identity,
    receivedAt: Date.now(),
    bid: 1,
    ask: 2,
    transport: 'websocket',
  });

  assert.notEqual(withTick.reasonCategory, 'health_policy_unconfigured');
  assert.equal(withTick.status, 'healthy');
});

// Test 6: Terminal feed statuses always map to `'Unavailable'` in the compact status badge.
test('compact feed status reports terminal states instead of endless connecting', () => {
  assert.equal(resolveCompactFeedStatusLabel('disabled_unconfigured', false), 'Unavailable');
  assert.equal(resolveCompactFeedStatusLabel('disabled_unconfigured', true), 'Unavailable');
  assert.equal(resolveCompactFeedStatusLabel('auth_failed', false), 'Unavailable');
  assert.equal(resolveCompactFeedStatusLabel('provider_down', false), 'Unavailable');
  assert.equal(resolveCompactFeedStatusLabel('market_unavailable', false), 'Unavailable');
  assert.equal(resolveCompactFeedStatusLabel('connecting', false), 'Connecting...');
  assert.equal(resolveCompactFeedStatusLabel('healthy', true), 'LIVE');
});

// Test 7: Established feeds report `'Reconnecting...'` or `'Delayed'` rather than reverting to `'Connecting...'`.
test('an established feed reports reconnecting or delayed without reverting to initial connecting', () => {
  assert.equal(resolveCompactFeedStatusLabel('reconnecting', false), 'Reconnecting...');
  assert.equal(resolveCompactFeedStatusLabel('reconnecting', true), 'Reconnecting...');
  assert.equal(resolveCompactFeedStatusLabel('stale_or_degraded', false), 'Delayed');
  assert.equal(resolveCompactFeedStatusLabel('stale_or_degraded', true), 'Delayed');
  assert.equal(resolveCompactFeedStatusLabel('healthy', false), 'Delayed');
  assert.equal(resolveCompactFeedStatusLabel('healthy', true), 'LIVE');
});
