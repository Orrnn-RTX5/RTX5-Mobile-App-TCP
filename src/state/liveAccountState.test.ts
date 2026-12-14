// ============================================================================
// FILE: src/state/liveAccountState.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `useLiveAccountState` in `src/state/liveAccountState.ts`.
//   Verifies that:
//     1. 1,000 identical account heartbeat snapshots preserve the exact store
//        state reference and `metricFlags` / `staleMetricFlags` identities,
//        emitting zero subscriber notifications.
//     2. `applyMetricsSnapshot` publishes changed financial values and
//        `staleMetricFlags` atomically in a single store notification.
//     3. Login-only updates (`{ login: 200082 }`) do not set `hasMetrics: true`
//        or mark financial `metricFlags` as ready.
//     4. Financial updates with `0` values (`{ balance: 0, equity: 0 }`) mark
//        `hasMetrics` and the corresponding `metricFlags` as `true`.
//     5. Switching `login` resets stale financial metrics and flags until new
//        metrics arrive for the new account.
//     6. Contract v3 snapshots that omit server-calculated fields (`equity`,
//        `margin`, `margin_free`, `margin_level`, `floating`) preserve their
//        last known numeric values and mark `staleMetricFlags` as `true`,
//        clearing each flag individually when a fresh value later arrives.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import the live account Zustand store under test.
import {
  clearAllOptimisticCloseShields,
  clearOptimisticCloseShield,
  hasActiveOptimisticCloseShield,
  markOptimisticCloseConfirmed,
  useLiveAccountState,
} from './liveAccountState.ts';
import { noteMarketOrderBurstActivity } from '../api/orders/marketOrderInFlight.ts';

// Test 1: Repeated identical snapshots are a complete no-op and notify zero subscribers.
test('1,000 identical account heartbeats preserve flag identities and publish no updates', () => {
  const data = { login: 200082, balance: 10000, equity: 10010, margin: 100, margin_free: 9910, margin_level: 10010, floating: 10 };

  // Reset store and apply the initial snapshot.
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot(data);
  const before = useLiveAccountState.getState();
  let notifications = 0;

  // Subscribe to count store updates during 1,000 identical heartbeats.
  const unsubscribe = useLiveAccountState.subscribe(() => notifications++);
  try {
    for (let index = 0; index < 1000; index++) useLiveAccountState.getState().applyMetricsSnapshot(data);
    assert.equal(notifications, 0);
    assert.equal(useLiveAccountState.getState(), before);
  } finally { unsubscribe(); }
});

// Test 2: `applyMetricsSnapshot` updates present fields and flags missing server-calculated fields atomically.
test('account snapshots publish changed values and missing-metric flags atomically', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({ login: 200082, balance: 10000, equity: 10010 });
  const snapshots: Array<{ balance: number; equityStale: boolean }> = [];

  // Record every state update emitted to subscribers.
  const unsubscribe = useLiveAccountState.subscribe(state => snapshots.push({ balance: state.balance, equityStale: state.staleMetricFlags.equity }));
  try {
    // Apply a snapshot that updates `balance` but omits `equity`.
    useLiveAccountState.getState().applyMetricsSnapshot({ login: 200082, balance: 10005 });
    assert.deepEqual(snapshots, [{ balance: 10005, equityStale: true }], 'consumers should receive one complete account update');
  } finally { unsubscribe(); }
});

// Test 3: Updating only `login` does not falsely mark zero-initialized financial metrics as ready.
test('login-only live account updates do not mark financial metrics as ready', () => {
  useLiveAccountState.getState().resetMetrics();

  useLiveAccountState.getState().updateMetrics({ login: 200082 });

  const state = useLiveAccountState.getState();
  assert.equal(state.login, 200082);
  assert.equal(state.balance, 0);
  assert.equal(state.hasMetrics, false);
  assert.equal(state.metricFlags.balance, false);
});

// Test 4: Explicit `0` values for `balance` and `equity` mark `hasMetrics` and their `metricFlags` as `true`.
test('financial live account updates mark metrics as ready even when balance is zero', () => {
  useLiveAccountState.getState().resetMetrics();

  useLiveAccountState.getState().updateMetrics({ login: 200082, balance: 0, equity: 0 });

  const state = useLiveAccountState.getState();
  assert.equal(state.login, 200082);
  assert.equal(state.balance, 0);
  assert.equal(state.equity, 0);
  assert.equal(state.hasMetrics, true);
  assert.equal(state.metricFlags.balance, true);
  assert.equal(state.metricFlags.equity, true);
});

// Test 5: Switching to a different `login` clears the previous account's financial metrics and readiness flags.
test('changing login clears stale financial metrics until new metrics arrive', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().updateMetrics({ login: 200082, balance: 119701.53 });

  // Switch to account `200083` without financial fields.
  useLiveAccountState.getState().updateMetrics({ login: 200083 });

  const state = useLiveAccountState.getState();
  assert.equal(state.login, 200083);
  assert.equal(state.balance, 0);
  assert.equal(state.hasMetrics, false);
  assert.equal(state.metricFlags.balance, false);
});

// Test 6: `metricFlags` tracks readiness individually per financial field (`equity: true`, `balance: false`).
test('metric readiness is tracked per financial field', () => {
  useLiveAccountState.getState().resetMetrics();

  useLiveAccountState.getState().updateMetrics({ login: 200082, equity: 1000 });

  const state = useLiveAccountState.getState();
  assert.equal(state.hasMetrics, true);
  assert.equal(state.metricFlags.balance, false);
  assert.equal(state.metricFlags.equity, true);
});

// Test 7: Contract v3 partial snapshot keeps last known server-calculated values and flags omitted fields stale.
test('contract v3: a snapshot missing server-calculated metrics keeps last values and flags them stale', () => {
  useLiveAccountState.getState().resetMetrics();

  // Seed a complete snapshot with all 6 financial metrics.
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200074,
    balance: 10000,
    equity: 10000.15,
    margin: 11.37,
    margin_free: 9988.78,
    margin_level: 87952.5,
    floating: 0.15,
  });

  let state = useLiveAccountState.getState();
  assert.equal(state.staleMetricFlags.equity, false);

  // Server calculation failed: equity/used_margin/free_margin/margin_level/floating_pnl omitted.
  useLiveAccountState.getState().applyMetricsSnapshot({ login: 200074, balance: 10005 });
  state = useLiveAccountState.getState();

  // `balance` updates to `10005`; omitted server-calculated metrics retain their previous values and are marked stale.
  assert.equal(state.balance, 10005);
  assert.equal(state.equity, 10000.15);
  assert.equal(state.margin, 11.37);
  assert.equal(state.margin_free, 9988.78);
  assert.equal(state.margin_level, 87952.5);
  assert.equal(state.floating, 0.15);
  assert.deepEqual(state.staleMetricFlags, {
    balance: false,
    equity: true,
    margin: true,
    margin_free: true,
    margin_level: true,
    floating: true,
  });

  // A fresh value clears only that metric's stale flag.
  useLiveAccountState.getState().updateMetrics({ equity: 10001 });
  state = useLiveAccountState.getState();
  assert.equal(state.staleMetricFlags.equity, false);
  assert.equal(state.staleMetricFlags.margin, true);

  // `resetMetrics()` clears all stale flags back to `false`.
  useLiveAccountState.getState().resetMetrics();
  assert.equal(useLiveAccountState.getState().staleMetricFlags.margin, false);
});

// Test 7: UI subscribers coalesce during an active market-order burst while synchronous `getState()` remains immediate.
test('account metric subscribers coalesce during active burst window while getState stays immediate', async () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({ login: 200082, balance: 10000, equity: 10000 });
  const seenBalances: number[] = [];
  const unsubscribe = useLiveAccountState.subscribe((state) => {
    seenBalances.push(state.balance);
  });

  noteMarketOrderBurstActivity(35);
  useLiveAccountState.getState().updateMetrics({ balance: 9998 });
  useLiveAccountState.getState().updateMetrics({ balance: 9996 });

  assert.equal(useLiveAccountState.getState().balance, 9996);
  assert.deepEqual(seenBalances, []);

  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.deepEqual(seenBalances, [9996]);
  unsubscribe();
});

// Test 8: Optimistic close balance settlement updates Balance immediately and pins settled Equity/Free Margin when flat.
test('applyOptimisticCloseBalanceDelta updates balance immediately and zeroes open-trade metrics when flat', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    equity: 9990,
    margin: 250,
    margin_free: 9740,
    margin_level: 3996,
    floating: -10,
    publication_token: '00000000000000000100',
  });

  // Closing the last trade with -10.25 realized P/L immediately settles Balance/Equity/Free Margin.
  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(-10.25, { remainingOpenPositions: 0 });
  let state = useLiveAccountState.getState();
  assert.equal(state.balance, 9989.75);
  assert.equal(state.equity, 9989.75);
  assert.equal(state.margin, 0);
  assert.equal(state.margin_free, 9989.75);
  assert.equal(state.margin_level, 0);
  assert.equal(state.floating, 0);

  // An authoritative post-close REST snapshot without publication_token still updates cleanly.
  useLiveAccountState.getState().applyMetricsSnapshot(
    { login: 200082, balance: 9989.70, equity: 9989.70, margin: 0, margin_free: 9989.70, margin_level: 0, floating: 0 },
    { forceAuthoritative: true },
  );
  state = useLiveAccountState.getState();
  assert.equal(state.balance, 9989.70);
  assert.equal(state.equity, 9989.70);

  // When liveAccountState has not hydrated yet (balance=0, metricFlags.balance=false),
  // closing a trade with no fallbackBalance never fabricates 0 + delta, and with fallbackBalance
  // preserves the full account balance/equity/free margin cleanly.
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(-7.80, { remainingOpenPositions: 0 });
  state = useLiveAccountState.getState();
  assert.equal(state.balance, 0);
  assert.equal(state.metricFlags.balance, false);

  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(-7.80, {
    remainingOpenPositions: 0,
    fallbackBalance: 243553.45,
  });
  state = useLiveAccountState.getState();
  assert.equal(state.balance, 243545.65);
  assert.equal(state.equity, 243545.65);
  assert.equal(state.margin_free, 243545.65);
  assert.equal(state.margin, 0);
  assert.equal(state.floating, 0);
});

// Test 9: Non-flat optimistic close updates balance, freed margin, remaining floating, equity, free margin, and margin level at 0ms.
test('applyOptimisticCloseBalanceDelta updates all 6 metrics at 0ms on non-flat close and flushes through active burst', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    credit: 100,
    equity: 10150,
    margin: 500,
    margin_free: 9650,
    margin_level: 2030,
    floating: 50,
    publication_token: '00000000000000000200',
  });

  const observed: Array<{ balance: number; margin: number; equity: number; free: number }> = [];
  const unsubscribe = useLiveAccountState.subscribe((state) => {
    observed.push({
      balance: state.balance,
      margin: state.margin,
      equity: state.equity,
      free: state.margin_free,
    });
  });

  try {
    // Even during an active burst window, optimistic close flushes subscribers synchronously on frame 0.
    noteMarketOrderBurstActivity(150);
    useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(30, {
      remainingOpenPositions: 1,
      freedMargin: 200,
      remainingFloating: 20,
      ticketIds: ['5001'],
    });

    const state = useLiveAccountState.getState();
    assert.equal(state.balance, 10030);
    assert.equal(state.margin, 300);
    assert.equal(state.floating, 20);
    assert.equal(state.equity, 10150);
    assert.equal(state.margin_free, 9850);
    assert.equal(state.margin_level, 3383.33);
    assert.equal(observed.length, 1, 'subscribers must receive the close settlement at 0ms without burst lag');
    assert.deepEqual(observed[0], { balance: 10030, margin: 300, equity: 10150, free: 9850 });
  } finally {
    unsubscribe();
    clearAllOptimisticCloseShields();
  }
});

// Test 10: Optimistic-close shield blocks stale WS and non-authoritative REST snapshots until forceAuthoritative arrives.
test('optimistic-close shield protects metrics from pre-close WS and non-authoritative snapshots until authoritative sync lands', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    equity: 10040,
    margin: 250,
    margin_free: 9790,
    margin_level: 4016,
    floating: 40,
    publication_token: '00000000000000000300',
  });

  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(40, {
    remainingOpenPositions: 0,
    freedMargin: 250,
    remainingFloating: 0,
    ticketIds: ['9001'],
  });
  assert.equal(hasActiveOptimisticCloseShield(), true);

  // Stale pre-close WS `metrics_update` (even with higher publication_token) cannot snap Balance or Margin back.
  useLiveAccountState.getState().updateMetrics({
    login: 200082,
    balance: 10000,
    equity: 10040,
    margin: 250,
    margin_free: 9790,
    margin_level: 4016,
    floating: 40,
    publication_token: '00000000000000000301',
  });
  let state = useLiveAccountState.getState();
  assert.equal(state.balance, 10040);
  assert.equal(state.margin, 0);
  assert.equal(state.equity, 10040);
  assert.equal(state.margin_free, 10040);

  // Non-authoritative REST snapshot is also shielded.
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    equity: 10040,
    margin: 250,
    margin_free: 9790,
    margin_level: 4016,
    floating: 40,
    publication_token: '00000000000000000302',
  });
  state = useLiveAccountState.getState();
  assert.equal(state.balance, 10040);
  assert.equal(state.margin, 0);

  // Authoritative post-close REST snapshot clears the shield and commits broker-settled figures.
  useLiveAccountState.getState().applyMetricsSnapshot(
    {
      login: 200082,
      balance: 10039.85,
      equity: 10039.85,
      margin: 0,
      margin_free: 10039.85,
      margin_level: 0,
      floating: 0,
    },
    { forceAuthoritative: true },
  );
  assert.equal(hasActiveOptimisticCloseShield(), false);
  state = useLiveAccountState.getState();
  assert.equal(state.balance, 10039.85);
  assert.equal(state.equity, 10039.85);

  // Explicit per-ticket shield clearing works cleanly on rollback.
  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(-10, {
    remainingOpenPositions: 0,
    ticketIds: ['9002'],
  });
  assert.equal(hasActiveOptimisticCloseShield(), true);
  clearOptimisticCloseShield(['9002']);
  assert.equal(hasActiveOptimisticCloseShield(), false);
});

// Test 11: Broker-confirmed close accepts an immediately following post-close tokenized WS
// `metrics_update` (and flushes through active burst) while rejecting stale pre-close margin frames.
test('confirmed close accepts post-close tokenized WS metrics immediately and flushes authoritative snapshots', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    equity: 10040,
    margin: 250,
    margin_free: 9790,
    margin_level: 4016,
    floating: 40,
    publication_token: '00000000000000000400',
  });

  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(40, {
    remainingOpenPositions: 0,
    freedMargin: 250,
    remainingFloating: 0,
    ticketIds: ['9101'],
  });
  markOptimisticCloseConfirmed(['9101'], { expectedFlat: true });
  assert.equal(hasActiveOptimisticCloseShield(), true);

  // Even after confirmation, a pre-close tick-reprice frame with margin > 0 is rejected when flat.
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    equity: 10041,
    margin: 250,
    margin_free: 9791,
    margin_level: 4016.4,
    floating: 41,
    publication_token: '00000000000000000401',
  });
  assert.equal(hasActiveOptimisticCloseShield(), true);
  assert.equal(useLiveAccountState.getState().balance, 10040);
  assert.equal(useLiveAccountState.getState().margin, 0);

  // The true post-close tokenized WS frame (margin=0, floating=0) clears the shield and flushes immediately.
  const observed: number[] = [];
  const unsubscribe = useLiveAccountState.subscribe((state) => {
    observed.push(state.balance);
  });
  try {
    noteMarketOrderBurstActivity(150);
    useLiveAccountState.getState().applyMetricsSnapshot({
      login: 200082,
      balance: 10040.12,
      equity: 10040.12,
      margin: 0,
      margin_free: 10040.12,
      margin_level: 0,
      floating: 0,
      publication_token: '00000000000000000402',
    });

    assert.equal(hasActiveOptimisticCloseShield(), false);
    assert.equal(useLiveAccountState.getState().balance, 10040.12);
    assert.deepEqual(observed, [10040.12]);

    // Authoritative forced snapshot also flushes immediately during an active burst.
    useLiveAccountState.getState().applyMetricsSnapshot(
      {
        login: 200082,
        balance: 10040.15,
        equity: 10040.15,
        margin: 0,
        margin_free: 10040.15,
        margin_level: 0,
        floating: 0,
      },
      { forceAuthoritative: true },
    );
    assert.deepEqual(observed, [10040.12, 10040.15]);
  } finally {
    unsubscribe();
    clearAllOptimisticCloseShields();
  }
});

// Test 12: Non-flat close uses `remainingEquityFloating` (excluding entry commissions) for Equity and Free Margin.
test('applyOptimisticCloseBalanceDelta uses remainingEquityFloating for equity and free margin', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200082,
    balance: 10000,
    credit: 0,
    equity: 10070,
    margin: 400,
    margin_free: 9670,
    margin_level: 2517.5,
    floating: 60, // includes -10 entry commissions across open positions
  });

  // Closing one trade with +50 equity P/L leaves 1 trade with display floating +15 (profit+swap +20, entry comm -5).
  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(50, {
    remainingOpenPositions: 1,
    freedMargin: 200,
    remainingFloating: 15,
    remainingEquityFloating: 20,
    ticketIds: ['9201'],
  });

  const state = useLiveAccountState.getState();
  assert.equal(state.balance, 10050);
  assert.equal(state.floating, 15);
  assert.equal(state.equity, 10070);
  assert.equal(state.margin, 200);
  assert.equal(state.margin_free, 9870);
  clearAllOptimisticCloseShields();
});

// Test 13: Currency precision (e.g. 0-decimal JPY or 3-decimal KWD) is derived from backend account
// metadata/ISO-4217 currency instead of hardcoding 2 decimal places or a 0.005 epsilon.
test('applyOptimisticCloseBalanceDelta and flat shield use dynamic account currency precision', () => {
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200099,
    balance: 1_000_000,
    equity: 1_000_250,
    margin: 50_000,
    margin_free: 950_250,
    margin_level: 2000.5,
    floating: 250,
    currency: 'JPY',
    currency_digits: 0,
    publication_token: '00000000000000000500',
  });

  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(250.4, {
    remainingOpenPositions: 0,
    freedMargin: 50_000,
    remainingFloating: 0,
    ticketIds: ['9301'],
  });
  let state = useLiveAccountState.getState();
  assert.equal(state.balance, 1_000_250);
  assert.equal(state.equity, 1_000_250);
  assert.equal(state.margin_free, 1_000_250);

  // Confirmed flat JPY close rejects a pre-close frame with floating=1 (above 0.5 JPY half-unit)
  // and accepts a flat post-close frame with floating=0.
  markOptimisticCloseConfirmed(['9301'], { expectedFlat: true });
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200099,
    balance: 1_000_000,
    equity: 1_000_001,
    margin: 0,
    margin_free: 1_000_001,
    floating: 1,
    publication_token: '00000000000000000501',
  });
  assert.equal(hasActiveOptimisticCloseShield(), true);

  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200099,
    balance: 1_000_251,
    equity: 1_000_251,
    margin: 0,
    margin_free: 1_000_251,
    margin_level: 0,
    floating: 0,
    publication_token: '00000000000000000502',
  });
  assert.equal(hasActiveOptimisticCloseShield(), false);
  assert.equal(useLiveAccountState.getState().balance, 1_000_251);

  // 3-decimal ISO-4217 currency (KWD) retains 3 decimal places without truncating to 2.
  useLiveAccountState.getState().resetMetrics();
  useLiveAccountState.getState().applyMetricsSnapshot({
    login: 200100,
    balance: 1000,
    equity: 1000.125,
    margin: 50,
    margin_free: 950.125,
    floating: 0.125,
    currency: 'KWD',
  });
  useLiveAccountState.getState().applyOptimisticCloseBalanceDelta(0.125, {
    remainingOpenPositions: 0,
    freedMargin: 50,
    remainingFloating: 0,
  });
  state = useLiveAccountState.getState();
  assert.equal(state.balance, 1000.125);
  assert.equal(state.equity, 1000.125);
  clearAllOptimisticCloseShields();
});
