// ============================================================================
// FILE: src/market/feedHealthState.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for the pure `reduceFeedHealth` state machine and guard functions
//   in `feedHealthState.ts` (Backend Contract v3).
//   Verifies that:
//     1. Health events are strictly scoped to `{ brokerId, accountLogin, sessionEpoch }`,
//        comparing `brokerId` case-insensitively (`"Orrnn"` == `"orrnn"`).
//     2. A single fresh websocket tick makes the feed `'healthy'` without
//        requiring any server `health_policy`.
//     3. 8 seconds (`FEED_LOCAL_TICK_STALE_AFTER_MS`) without a frame transitions
//        the feed to `'stale_or_degraded'` (`local_tick_stale`), blocking price
//        actions in the UI without blocking the WebSocket connection.
//     4. Ticks flagged `stale: true` or `degraded: true` become `'stale_or_degraded'`,
//        and `rest_snapshot` quotes never make the feed `'healthy'`.
//     5. Live websocket ticks always win over `'down'` or `'degraded'`
//        `/ws/feed/status` readings.
//     6. A `'down'` server status reading superseded by a newer live tick never
//        relabels a later quiet gap as `'provider_down'`.
//     7. Socket closes transition to `'reconnecting'` (`transport_interrupted`),
//        never `'auth_failed'`.
//     8. Only an unconfigured transport (`transportConfigured: false`) or
//        mismatched identity blocks opening the quote socket.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import constants, guards, reducer, and types from `feedHealthState`.
import {
  FEED_LOCAL_TICK_STALE_AFTER_MS,
  feedHealthAllowsFreshQuoteFallback,
  feedHealthAllowsPriceActions,
  feedHealthBlocksSocketConnection,
  feedHealthCanSafelyRetry,
  initialFeedHealthState,
  reduceFeedHealth,
  type FeedHealthIdentity,
  type FeedHealthState,
  type FeedServerStatus,
} from './feedHealthState';

// Helper to construct a `FeedHealthIdentity` tuple with sensible defaults.
const identity = (
  brokerId = 'Orrnn',
  accountLogin = '200074',
  sessionEpoch = 1,
): FeedHealthIdentity => ({ brokerId, accountLogin, sessionEpoch });

// Helper to construct a normalized `FeedServerStatus` reading for a given timestamp and verdict.
const serverStatus = (
  observedAt: number,
  verdict: FeedServerStatus['verdict'],
): FeedServerStatus => ({
  observedAt,
  verdict,
  symbolsFresh: verdict === 'healthy' ? 57 : 0,
  providerConnected: verdict !== 'down',
});

// Helper that binds `initialFeedHealthState` to `feedIdentity` with configured transport and approved credentials.
const bind = (feedIdentity = identity()): FeedHealthState => reduceFeedHealth(initialFeedHealthState, {
  type: 'BIND_SESSION',
  identity: feedIdentity,
  transportConfigured: true,
  credentialApproved: true,
});

// Helper that dispatches a `LOCAL_TICK` event onto `state`.
const tick = (
  state: FeedHealthState,
  receivedAt: number,
  changes: Partial<{ stale: boolean; degraded: boolean; transport: 'websocket' | 'rest_snapshot' }> = {},
  feedIdentity = identity(),
): FeedHealthState => reduceFeedHealth(state, {
  type: 'LOCAL_TICK',
  identity: feedIdentity,
  receivedAt,
  bid: 1.13736,
  ask: 1.13751,
  transport: changes.transport ?? 'websocket',
  stale: changes.stale,
  degraded: changes.degraded,
});

// Test 1: Events from another broker or older epoch are ignored; brokerId comparison is case-insensitive.
test('health is scoped to broker, account, and session epoch; broker id ignores case', () => {
  const active = bind();

  // Event for `'trivanta-markets'` is ignored while bound to `'Orrnn'`.
  const wrongBroker = reduceFeedHealth(active, {
    type: 'SERVER_STATUS',
    identity: identity('trivanta-markets'),
    health: serverStatus(1_000, 'down'),
  });

  // Event for `sessionEpoch: 0` is ignored while bound to `sessionEpoch: 1`.
  const oldEpoch = tick(active, 1_000, {}, identity('Orrnn', '200074', 0));

  assert.equal(wrongBroker, active);
  assert.equal(oldEpoch, active);

  // "Orrnn" from the session vs "orrnn" anywhere else is the same broker.
  assert.equal(tick(active, 1_000, {}, identity('orrnn')).lastLocalTickAt, 1_000);
});

// Test 2: A fresh websocket tick immediately makes the feed `'healthy'` and unlocks price actions.
test('a fresh websocket tick alone makes the feed healthy (no health_policy needed)', () => {
  const healthy = tick(bind(), 10_000);
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.reasonCategory, 'live_ticks');
  assert.equal(feedHealthAllowsPriceActions(healthy, 10_500), true);
  assert.equal(feedHealthAllowsFreshQuoteFallback(healthy, identity(), 10_500), true);
});

// Test 3: After 8,000 ms without a new tick, `EVALUATE` marks the feed `'stale_or_degraded'`.
test('8 s of silence marks prices stale without any socket-level verdict', () => {
  assert.equal(FEED_LOCAL_TICK_STALE_AFTER_MS, 8_000);
  const healthy = tick(bind(), 10_000);

  // At 7,999 ms after the tick (`17_999`), the feed is still `'healthy'`.
  const stillFresh = reduceFeedHealth(healthy, { type: 'EVALUATE', identity: identity(), now: 17_999 });
  assert.equal(stillFresh.status, 'healthy');

  // At 8,000 ms after the tick (`18_000`), the feed becomes `'stale_or_degraded'`.
  const stale = reduceFeedHealth(healthy, { type: 'EVALUATE', identity: identity(), now: 18_000 });
  assert.equal(stale.status, 'stale_or_degraded');
  assert.equal(stale.reasonCategory, 'local_tick_stale');
  assert.equal(feedHealthAllowsPriceActions(stale, 18_000), false);

  // Silence never blocks the socket.
  assert.equal(feedHealthBlocksSocketConnection(stale, identity()), false);

  // A new tick at `20_000` restores `'healthy'` status immediately.
  assert.equal(tick(stale, 20_000).status, 'healthy');
});

// Test 4: Ticks with `stale: true` or `degraded: true` transition to `'stale_or_degraded'`.
test('stale:true and degraded ticks keep prices greyed', () => {
  const staleTick = tick(bind(), 10_000, { stale: true });
  assert.equal(staleTick.status, 'stale_or_degraded');
  assert.equal(feedHealthAllowsPriceActions(staleTick, 10_000), false);
  assert.equal(tick(bind(), 10_000, { degraded: true }).status, 'stale_or_degraded');
});

// Test 5: REST snapshot quotes are ignored by `LOCAL_TICK` and cannot mark the feed `'healthy'`.
test('REST snapshots cannot make the feed healthy', () => {
  const afterSnapshot = tick(bind(), 20_100, { transport: 'rest_snapshot' });
  assert.equal(afterSnapshot.status, 'connecting');
  assert.equal(feedHealthAllowsPriceActions(afterSnapshot, 20_100), false);
});

// Test 6: While a live websocket tick is still fresh, `'down'` or `'degraded'` server status readings do not override `'healthy'`.
test('live ticks win over a "down" or "degraded" status reading', () => {
  const healthy = tick(bind(), 30_000);
  for (const verdict of ['down', 'degraded'] as const) {
    const withStatus = reduceFeedHealth(healthy, {
      type: 'SERVER_STATUS',
      identity: identity(),
      health: serverStatus(30_500, verdict),
    });

    assert.equal(withStatus.status, 'healthy', verdict);
    assert.equal(feedHealthAllowsPriceActions(withStatus, 30_600), true, verdict);
    assert.equal(feedHealthBlocksSocketConnection(withStatus, identity()), false, verdict);
  }
});

// Test 7: Before any ticks arrive, `SERVER_STATUS` surfaces `'provider_down'`, `'stale_or_degraded'`, or `'connecting'`.
test('without ticks the status verdict is shown, but never blocks the socket', () => {
  // `'down'` verdict without ticks -> `'provider_down'` (`provider_connectivity`).
  const down = reduceFeedHealth(bind(), {
    type: 'SERVER_STATUS',
    identity: identity(),
    health: serverStatus(40_000, 'down'),
  });

  assert.equal(down.status, 'provider_down');
  assert.equal(down.reasonCategory, 'provider_connectivity');
  assert.equal(feedHealthBlocksSocketConnection(down, identity()), false);

  // `'degraded'` verdict without ticks -> `'stale_or_degraded'` (`server_degraded`).
  const degraded = reduceFeedHealth(bind(), {
    type: 'SERVER_STATUS',
    identity: identity(),
    health: serverStatus(40_000, 'degraded'),
  });

  assert.equal(degraded.status, 'stale_or_degraded');
  assert.equal(degraded.reasonCategory, 'server_degraded');

  // `'healthy'` verdict without ticks -> stays `'connecting'` (`awaiting_live_tick`).
  const healthyStatus = reduceFeedHealth(bind(), {
    type: 'SERVER_STATUS',
    identity: identity(),
    health: serverStatus(40_000, 'healthy'),
  });

  assert.equal(healthyStatus.status, 'connecting');
  assert.equal(healthyStatus.reasonCategory, 'awaiting_live_tick');
  assert.equal(feedHealthAllowsPriceActions(healthyStatus, 40_000), false);
});

// Test 8: Once a live tick arrives after a `'down'` status reading, a later quiet gap becomes `'stale_or_degraded'`, not `'provider_down'`.
test('a "down" reading superseded by live ticks does not relabel a later gap as provider down', () => {
  const down = reduceFeedHealth(bind(), {
    type: 'SERVER_STATUS',
    identity: identity(),
    health: serverStatus(40_000, 'down'),
  });

  // Live tick arrives at `41_000` (after `40_000`), proving the feed is live.
  const provedLive = tick(down, 41_000);
  assert.equal(provedLive.status, 'healthy');

  // When the tick ages out at `49_001`, status is `'stale_or_degraded'` (`local_tick_stale`), NOT `'provider_down'`.
  const gapAt = 41_000 + FEED_LOCAL_TICK_STALE_AFTER_MS + 1;
  const quiet = reduceFeedHealth(provedLive, { type: 'EVALUATE', identity: identity(), now: gapAt });
  assert.equal(quiet.status, 'stale_or_degraded');
  assert.equal(quiet.reasonCategory, 'local_tick_stale');
  assert.equal(feedHealthAllowsPriceActions(quiet, gapAt), false);

  // Closing the socket transitions to `'reconnecting'`.
  const closed = reduceFeedHealth(provedLive, { type: 'SOCKET_CLOSED', identity: identity() });
  assert.equal(closed.status, 'reconnecting');

  // A newer "down" reading after the last tick is current again.
  const downAgain = reduceFeedHealth(quiet, {
    type: 'SERVER_STATUS',
    identity: identity(),
    health: serverStatus(gapAt + 1, 'down'),
  });

  assert.equal(downAgain.status, 'provider_down');
});

// Test 9: `SOCKET_CLOSED` transitions to `'reconnecting'` (`transport_interrupted`) and clears on the next tick.
test('a socket close is a transport interruption until the next tick; there is no auth latch', () => {
  const healthy = tick(bind(), 50_000);
  const closed = reduceFeedHealth(healthy, { type: 'SOCKET_CLOSED', identity: identity() });
  assert.equal(closed.status, 'reconnecting');
  assert.equal(closed.reasonCategory, 'transport_interrupted');
  assert.notEqual(closed.status, 'auth_failed');
  assert.equal(feedHealthAllowsPriceActions(closed, 50_001), false);
  assert.equal(feedHealthBlocksSocketConnection(closed, identity()), false);
  assert.equal(feedHealthCanSafelyRetry(closed), true);

  // Next websocket tick clears `transportInterrupted` and restores `'healthy'`.
  const recovered = tick(closed, 51_000);
  assert.equal(recovered.status, 'healthy');
  assert.equal(recovered.transportInterrupted, false);
});

// Test 10: `CREDENTIALS_REFRESHED` clears `lastLocalTickAt` and returns to `'connecting'` until a new tick arrives.
test('credential refresh drops the old tick proof and waits for a new tick', () => {
  const healthy = tick(bind(), Date.now());
  const refreshed = reduceFeedHealth(healthy, { type: 'CREDENTIALS_REFRESHED', identity: identity() });
  assert.equal(refreshed.status, 'connecting');
  assert.equal(refreshed.serverVerdict, 'unknown');
  assert.equal(refreshed.lastLocalTickAt, undefined);
});

// Test 11: `feedHealthBlocksSocketConnection` returns `true` only when transport is unconfigured or identity mismatches.
test('an unconfigured feed URL is the only socket-blocking state', () => {
  const unconfigured = reduceFeedHealth(initialFeedHealthState, {
    type: 'BIND_SESSION',
    identity: identity(),
    transportConfigured: false,
    credentialApproved: true,
  });

  assert.equal(unconfigured.status, 'disabled_unconfigured');
  assert.equal(feedHealthBlocksSocketConnection(unconfigured, identity()), true);
  assert.equal(feedHealthBlocksSocketConnection(bind(), identity()), false);
  assert.equal(feedHealthBlocksSocketConnection(bind(), identity('trivanta-markets')), true);
});

// Test 12: `RETRY_REQUESTED` preserves the visible outage state until a real tick arrives.
test('safe retry keeps the visible outage until the retried socket delivers a tick', () => {
  const providerDown = reduceFeedHealth(bind(), {
    type: 'SERVER_STATUS',
    identity: identity(),
    health: serverStatus(70_000, 'down'),
  });

  const retryRequested = reduceFeedHealth(providerDown, {
    type: 'RETRY_REQUESTED',
    identity: identity(),
  });

  assert.equal(retryRequested, providerDown);
  assert.equal(retryRequested.status, 'provider_down');
  assert.equal(feedHealthCanSafelyRetry(retryRequested), true);
});
