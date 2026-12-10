// ============================================================================
// FILE: src/utils/networkQuality.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS:
//   Pure-Node unit tests for `src/utils/networkQuality.ts`:
//   - Default initial snapshot and offline detection (`isOfflineNetwork`)
//   - NetInfo updates (2G/3G/4G/5G cellular generation, Wi-Fi switch, expensive links)
//   - Observed RTT classification (>=800ms, >=500ms when expensive)
//   - Sliding 60s timeout window + success decay
//   - Adaptive timeout scaling (`getAdaptiveTimeoutMs`, including 2G >=2.5x floor & cap)
//   - Listener subscription, deduplication, error isolation, and unsubscribe
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  __resetNetworkQualityForTests,
  getAdaptiveTimeoutMs,
  getNetworkQualitySnapshot,
  is2gCellularNetwork,
  isLinkDownNetwork,
  isLowBandwidthNetwork,
  isOfflineNetwork,
  reportNetworkSuccess,
  reportNetworkTimeout,
  reportObservedNetworkRttMs,
  subscribeNetworkQuality,
  updateNetworkQualityFromNetInfo,
  type NetworkQualitySnapshot,
} from './networkQuality';

test('default initial snapshot is online, non-lowBandwidth, and pure-Node safe', () => {
  __resetNetworkQualityForTests();
  const snap = getNetworkQualitySnapshot();
  assert.deepEqual(snap, {
    isOnline: true,
    isConnected: true,
    isInternetReachable: null,
    connectionType: 'unknown',
    cellularGeneration: null,
    isConnectionExpensive: false,
    observedRttMs: null,
    recentTimeoutCount: 0,
    lowBandwidth: false,
  });
  assert.equal(isOfflineNetwork(), false);
  assert.equal(isLowBandwidthNetwork(), false);
  assert.equal(is2gCellularNetwork(), false);
});

test('updateNetworkQualityFromNetInfo handles offline, cellular generations, Wi-Fi switch, and null states', () => {
  __resetNetworkQualityForTests();

  // Null/undefined input is a safe no-op.
  assert.equal(updateNetworkQualityFromNetInfo(null).isOnline, true);
  assert.equal(updateNetworkQualityFromNetInfo(undefined).isOnline, true);

  // Offline via isConnected === false.
  let snap = updateNetworkQualityFromNetInfo({
    isConnected: false,
    isInternetReachable: null,
    type: 'none',
    details: null,
  });
  assert.equal(snap.isOnline, false);
  assert.equal(isOfflineNetwork(), true);
  assert.equal(snap.connectionType, 'none');

  // Offline via isInternetReachable === false even if isConnected === true.
  snap = updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: false,
    type: 'wifi',
    details: { isConnectionExpensive: false },
  });
  assert.equal(snap.isOnline, false);
  assert.equal(isOfflineNetwork(), true);

  // Online when isConnected === true and isInternetReachable === null (indeterminate).
  snap = updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: null,
    type: 'cellular',
    details: { cellularGeneration: '2G', isConnectionExpensive: true },
  });
  assert.equal(snap.isOnline, true);
  assert.equal(isOfflineNetwork(), false);
  assert.equal(snap.cellularGeneration, '2g');
  assert.equal(snap.isConnectionExpensive, true);
  assert.equal(snap.lowBandwidth, true);
  assert.equal(isLowBandwidthNetwork(), true);
  assert.equal(is2gCellularNetwork(), true);

  // 3G is also lowBandwidth, but not 2G.
  snap = updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '3g', isConnectionExpensive: true },
  });
  assert.equal(snap.cellularGeneration, '3g');
  assert.equal(snap.lowBandwidth, true);
  assert.equal(is2gCellularNetwork(), false);

  // 4G and 5G without slow RTT/timeouts are normal bandwidth.
  snap = updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '4g', isConnectionExpensive: true },
  });
  assert.equal(snap.cellularGeneration, '4g');
  assert.equal(snap.lowBandwidth, false);

  snap = updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '5g', isConnectionExpensive: false },
  });
  assert.equal(snap.cellularGeneration, '5g');
  assert.equal(snap.lowBandwidth, false);

  // Switching to Wi-Fi clears cellularGeneration.
  snap = updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'wifi',
    details: { isConnectionExpensive: false },
  });
  assert.equal(snap.connectionType, 'wifi');
  assert.equal(snap.cellularGeneration, null);
  assert.equal(snap.isConnectionExpensive, false);
  assert.equal(snap.lowBandwidth, false);
});

test('reportObservedNetworkRttMs classifies >=800ms and >=500ms on expensive links as lowBandwidth', () => {
  __resetNetworkQualityForTests();

  // Normal non-expensive link: 600ms is NOT lowBandwidth, 800ms IS lowBandwidth.
  let snap = reportObservedNetworkRttMs(600);
  assert.equal(snap.observedRttMs, 600);
  assert.equal(snap.lowBandwidth, false);

  snap = reportObservedNetworkRttMs(800);
  assert.equal(snap.observedRttMs, 800);
  assert.equal(snap.lowBandwidth, true);

  // Invalid values do not corrupt state.
  assert.equal(reportObservedNetworkRttMs(undefined).observedRttMs, 800);
  assert.equal(reportObservedNetworkRttMs(Number.NaN).observedRttMs, 800);
  assert.equal(reportObservedNetworkRttMs(-5).observedRttMs, 800);

  // Null resets observedRttMs.
  snap = reportObservedNetworkRttMs(null);
  assert.equal(snap.observedRttMs, null);
  assert.equal(snap.lowBandwidth, false);

  // Metered / expensive 4G link triggers lowBandwidth at >=500ms.
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '4g', isConnectionExpensive: true },
  });
  assert.equal(reportObservedNetworkRttMs(499).lowBandwidth, false);
  assert.equal(reportObservedNetworkRttMs(500).lowBandwidth, true);
  assert.equal(reportObservedNetworkRttMs(180).lowBandwidth, false);
});

test('timeout sliding window triggers lowBandwidth at 2 timeouts, decays on success, and expires after 60s', (t) => {
  __resetNetworkQualityForTests();
  const originalDateNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  t.after(() => {
    Date.now = originalDateNow;
    __resetNetworkQualityForTests();
  });

  // 1 timeout does not trigger lowBandwidth yet.
  let snap = reportNetworkTimeout();
  assert.equal(snap.recentTimeoutCount, 1);
  assert.equal(snap.lowBandwidth, false);

  // 2nd timeout within 60s triggers lowBandwidth.
  now += 5_000;
  snap = reportNetworkTimeout();
  assert.equal(snap.recentTimeoutCount, 2);
  assert.equal(snap.lowBandwidth, true);

  // 1 success decays recentTimeoutCount by 1 -> drops below threshold.
  snap = reportNetworkSuccess();
  assert.equal(snap.recentTimeoutCount, 1);
  assert.equal(snap.lowBandwidth, false);

  // Another timeout brings count back to 2 -> lowBandwidth again.
  now += 5_000;
  snap = reportNetworkTimeout();
  assert.equal(snap.recentTimeoutCount, 2);
  assert.equal(snap.lowBandwidth, true);

  // Advancing 60s expires both timestamps automatically.
  now += 60_000;
  assert.equal(isLowBandwidthNetwork(), false);
  assert.equal(getNetworkQualitySnapshot().recentTimeoutCount, 0);
});

test('getAdaptiveTimeoutMs scales timeouts on slow/2G networks and respects baseMs<=0 and maxMs cap', () => {
  __resetNetworkQualityForTests();

  // Normal network returns baseMs unchanged.
  assert.equal(getAdaptiveTimeoutMs(15_000), 15_000);
  assert.equal(getAdaptiveTimeoutMs(0), 0);
  assert.equal(getAdaptiveTimeoutMs(-100), -100);

  // 3G network uses slowMultiplier (default 2) capped at maxMs (default 45_000).
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '3g', isConnectionExpensive: true },
  });
  assert.equal(getAdaptiveTimeoutMs(15_000), 30_000);
  assert.equal(getAdaptiveTimeoutMs(15_000, 1.75, 45_000), 26_250);
  assert.equal(getAdaptiveTimeoutMs(30_000, 2, 45_000), 45_000);
  assert.equal(getAdaptiveTimeoutMs(0), 0);

  // 2G network enforces at least 2.5x multiplier (still capped at maxMs).
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: true,
    type: 'cellular',
    details: { cellularGeneration: '2g', isConnectionExpensive: true },
  });
  assert.equal(getAdaptiveTimeoutMs(10_000, 1.75, 45_000), 25_000);
  assert.equal(getAdaptiveTimeoutMs(10_000, 3, 45_000), 30_000);
  assert.equal(getAdaptiveTimeoutMs(25_000, 2, 45_000), 45_000);
});

test('subscribeNetworkQuality emits on state transitions, skips identical updates, isolates errors, and unsubscribes', () => {
  __resetNetworkQualityForTests();
  const received: NetworkQualitySnapshot[] = [];
  const unsubThrowing = subscribeNetworkQuality(() => {
    throw new Error('listener boom');
  });
  const unsub = subscribeNetworkQuality((snap) => {
    received.push(snap);
  });

  try {
    updateNetworkQualityFromNetInfo({
      isConnected: true,
      isInternetReachable: true,
      type: 'cellular',
      details: { cellularGeneration: '3g', isConnectionExpensive: true },
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].lowBandwidth, true);

    // Identical NetInfo update should not spam duplicate notifications.
    updateNetworkQualityFromNetInfo({
      isConnected: true,
      isInternetReachable: true,
      type: 'cellular',
      details: { cellularGeneration: '3g', isConnectionExpensive: true },
    });
    assert.equal(received.length, 1);

    reportObservedNetworkRttMs(950);
    assert.equal(received.length, 2);
    assert.equal(received[1].observedRttMs, 950);

    unsub();
    reportObservedNetworkRttMs(120);
    assert.equal(received.length, 2);
  } finally {
    unsubThrowing();
    unsub();
    __resetNetworkQualityForTests();
  }
});

test('isLinkDownNetwork distinguishes genuine link-down from flaky isInternetReachable === false', () => {
  __resetNetworkQualityForTests();
  assert.equal(isLinkDownNetwork(), false);
  assert.equal(isOfflineNetwork(), false);

  // Flaky reachability probe while link is still up: UI offline banner may show,
  // but WebSockets must NOT treat the link as hard-down.
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: false,
    type: 'wifi',
    details: { isConnectionExpensive: false },
  });
  assert.equal(isOfflineNetwork(), true);
  assert.equal(isLinkDownNetwork(), false);

  // Genuine OS link-down / airplane mode (`isConnected === false`).
  updateNetworkQualityFromNetInfo({
    isConnected: false,
    isInternetReachable: null,
    type: 'none',
    details: null,
  });
  assert.equal(isOfflineNetwork(), true);
  assert.equal(isLinkDownNetwork(), true);

  // Link comes back even while reachability is still indeterminate or false.
  updateNetworkQualityFromNetInfo({
    isConnected: true,
    isInternetReachable: false,
    type: 'cellular',
    details: { cellularGeneration: '4g', isConnectionExpensive: true },
  });
  assert.equal(isLinkDownNetwork(), false);
  __resetNetworkQualityForTests();
});

test('reportNetworkSuccess heals stale offline and link-down state and notifies subscribers', () => {
  __resetNetworkQualityForTests();
  const received: NetworkQualitySnapshot[] = [];
  const unsub = subscribeNetworkQuality((snap) => {
    received.push(snap);
  });

  try {
    // Stale false-offline via isInternetReachable === false.
    updateNetworkQualityFromNetInfo({
      isConnected: true,
      isInternetReachable: false,
      type: 'wifi',
    });
    assert.equal(isOfflineNetwork(), true);
    assert.equal(isLinkDownNetwork(), false);

    const healedFromReachability = reportNetworkSuccess();
    assert.equal(healedFromReachability.isOnline, true);
    assert.equal(healedFromReachability.isConnected, true);
    assert.equal(healedFromReachability.isInternetReachable, true);
    assert.equal(isOfflineNetwork(), false);
    assert.equal(received.at(-1)?.isOnline, true);

    // Stale link-down via isConnected === false.
    updateNetworkQualityFromNetInfo({
      isConnected: false,
      isInternetReachable: false,
      type: 'none',
    });
    assert.equal(isOfflineNetwork(), true);
    assert.equal(isLinkDownNetwork(), true);

    const healedFromLinkDown = reportNetworkSuccess();
    assert.equal(healedFromLinkDown.isOnline, true);
    assert.equal(healedFromLinkDown.isConnected, true);
    assert.equal(healedFromLinkDown.isInternetReachable, true);
    assert.equal(isLinkDownNetwork(), false);
    assert.equal(isOfflineNetwork(), false);
    assert.equal(received.at(-1)?.isOnline, true);
  } finally {
    unsub();
    __resetNetworkQualityForTests();
  }
});

test('reportObservedNetworkRttMs suppresses minor RTT jitter unless >=100ms shift or lowBandwidth transition occurs', () => {
  __resetNetworkQualityForTests();
  const received: NetworkQualitySnapshot[] = [];
  const unsub = subscribeNetworkQuality((snap) => {
    received.push(snap);
  });

  try {
    // Initial null -> 200ms notifies once.
    reportObservedNetworkRttMs(200);
    assert.equal(received.length, 1);
    assert.equal(received[0].observedRttMs, 200);

    // Minor jitter (<100ms from last emitted 200ms, no lowBandwidth transition) does not notify.
    reportObservedNetworkRttMs(205);
    reportObservedNetworkRttMs(245);
    reportObservedNetworkRttMs(299);
    assert.equal(received.length, 1);
    assert.equal(getNetworkQualitySnapshot().observedRttMs, 299);

    // Crossing >=100ms delta from last emitted (200 -> 300) notifies.
    reportObservedNetworkRttMs(300);
    assert.equal(received.length, 2);
    assert.equal(received[1].observedRttMs, 300);

    // Move close to threshold (300 -> 795, delta >=100ms -> notifies).
    reportObservedNetworkRttMs(795);
    assert.equal(received.length, 3);
    assert.equal(received[2].lowBandwidth, false);

    // Small 5ms step that crosses lowBandwidth threshold (795 -> 800) notifies immediately.
    reportObservedNetworkRttMs(800);
    assert.equal(received.length, 4);
    assert.equal(received[3].lowBandwidth, true);
  } finally {
    unsub();
    __resetNetworkQualityForTests();
  }
});
