// ============================================================================
// FILE: src/market/feedHealthRuntime.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `feedHealthRuntime.ts` covering timer coalescing, React
//   render-snapshot stability (`getFeedHealthRenderSnapshot`), policy deadline
//   shortening, and session unbind/replacement cleanup.
//   Verifies that:
//     1. A high-frequency burst of 400 websocket ticks schedules only ONE
//        initial `setTimeout`, notifies subscribers only ONCE, keeps the
//        exact same `getFeedHealthRenderSnapshot()` object reference, and
//        rearms the timer only once when the initial deadline fires.
//     2. Shortening `localTickStaleAfterMs` on the same session immediately
//        rearms an earlier deadline.
//     3. Socket closes and session unbinds cancel pending freshness timers,
//        and a replacement session epoch owns its own freshness deadline.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner and `TestContext` type for mocked timers and spies.
import test, { type TestContext } from 'node:test';

// Import the runtime store functions under test.
import {
  __resetFeedHealthRuntimeForTests,
  bindFeedHealthSession,
  getFeedHealthRenderSnapshot,
  getFeedHealthSnapshot,
  reportFeedLocalTick,
  reportFeedSocketClosed,
  subscribeFeedHealth,
  unbindFeedHealthSession,
} from './feedHealthRuntime';

// Default test session identity.
const identity = { brokerId: 'test', accountLogin: '100', sessionEpoch: 1 };

// Fixed starting epoch timestamp (`1_800_000_000_000` ms) for mocked timers.
const start = 1_800_000_000_000;

// Helper that binds `session` with a configurable `staleAfterMs` window (default 8,000 ms).
const bind = (session = identity, staleAfterMs = 8_000) => bindFeedHealthSession({
  identity: session, transportConfigured: true, credentialApproved: true,
  thresholds: { localTickStaleAfterMs: staleAfterMs, serverStatusStaleAfterMs: 30_000 },
});

// Helper that dispatches a valid websocket tick at the current mocked `Date.now()`.
const tick = (session = identity) => reportFeedLocalTick(session, {
  receivedAt: Date.now(), bid: 1, ask: 2, transport: 'websocket',
});

// Sets up mocked `setTimeout` and `Date` clocks and binds the default session before each test.
function setup(t: TestContext) {
  // Reset runtime state and timers before starting.
  __resetFeedHealthRuntimeForTests();

  // Enable fake timers for `setTimeout` and `Date` starting at `start`.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });

  // Spy on `globalThis.setTimeout` to count how many native timers are scheduled.
  const scheduled = t.mock.method(globalThis, 'setTimeout');

  // Restore state, mocks, and timers after the test completes.
  t.after(() => { __resetFeedHealthRuntimeForTests(); t.mock.restoreAll(); t.mock.timers.reset(); });

  // Bind the initial test session.
  bind();

  return scheduled;
}

// Test 1: A 400-tick burst schedules 1 timer, notifies 1 time, and keeps a stable render snapshot.
test('a sustained tick burst keeps one freshness timer and one healthy render snapshot', t => {
  const scheduled = setup(t);
  let notifications = 0;

  // Count subscriber notifications.
  subscribeFeedHealth(() => notifications++);

  // First tick transitions from `'connecting'` -> `'healthy'`.
  tick();
  const renderSnapshot = getFeedHealthRenderSnapshot();

  // Simulate 400 ticks arriving every 10 ms (4,000 ms total).
  for (let i = 0; i < 400; i++) {
    t.mock.timers.tick(10);
    tick();
  }

  // Only 1 timer was scheduled on the first tick; later ticks coalesced into that timer.
  assert.equal(scheduled.mock.callCount(), 1);

  // Subscribers were notified only once (when entering `'healthy'`).
  assert.equal(notifications, 1);

  // Render snapshot reference did not change across all 400 bookkeeping tick updates.
  assert.equal(getFeedHealthRenderSnapshot(), renderSnapshot);

  // Decision snapshot (`getFeedHealthSnapshot`) has the exact latest tick timestamp (`start + 4_000`).
  assert.equal(getFeedHealthSnapshot().lastLocalTickAt, start + 4_000);

  // Advance another 4,000 ms (`start + 8_000`), firing the first timer.
  t.mock.timers.tick(4_000);

  // Still `'healthy'` because the last tick arrived at `start + 4_000`.
  assert.equal(getFeedHealthSnapshot().status, 'healthy');

  // The first timer wake-up re-armed a second timer for the remaining 4,000 ms window.
  assert.equal(scheduled.mock.callCount(), 2, 'the original deadline only rearms for the latest tick');

  // 1 ms before the remaining 4,000 ms expires, the feed is still `'healthy'`.
  t.mock.timers.tick(3_999);
  assert.equal(getFeedHealthSnapshot().status, 'healthy');

  // At the exact 8,000 ms mark after the last tick, the feed transitions to `'stale_or_degraded'`.
  t.mock.timers.tick(1);
  assert.equal(getFeedHealthSnapshot().status, 'stale_or_degraded');

  // Subscribers are notified a second time for the `'healthy' -> 'stale_or_degraded'` transition.
  assert.equal(notifications, 2);
});

// Test 2: Re-binding with a shorter `localTickStaleAfterMs` (2,000 ms) immediately schedules an earlier timer.
test('shortening the freshness policy re-arms an earlier exact deadline', t => {
  const scheduled = setup(t);

  // Tick at `start` (schedules an 8,000 ms timer).
  tick();

  // Advance 1,000 ms.
  t.mock.timers.tick(1_000);

  // Shorten policy to 2,000 ms -> remaining window is now 1,000 ms, so a new earlier timer is scheduled.
  bind(identity, 2_000);
  assert.equal(scheduled.mock.callCount(), 2);

  // 999 ms later (`start + 1_999`), still `'healthy'`.
  t.mock.timers.tick(999);
  assert.equal(getFeedHealthSnapshot().status, 'healthy');

  // 1 ms later (`start + 2_000`), transitions to `'stale_or_degraded'`.
  t.mock.timers.tick(1);
  assert.equal(getFeedHealthSnapshot().status, 'stale_or_degraded');
});

// Test 3: Closing the socket and unbinding cancel pending timers, and a new session epoch owns its own deadline.
test('closing and unbinding cancel pending work, and a replacement session owns its deadline', t => {
  const scheduled = setup(t);

  // Tick at `start`, then close socket -> cancels the freshness timer and enters `'reconnecting'`.
  tick();
  reportFeedSocketClosed(identity);
  t.mock.timers.tick(8_000);
  assert.equal(getFeedHealthSnapshot().status, 'reconnecting');
  assert.equal(scheduled.mock.callCount(), 1);

  // Tick again, then unbind session and bind `sessionEpoch: 2`.
  tick();
  unbindFeedHealthSession();
  const replacement = { ...identity, sessionEpoch: 2 };
  bind(replacement);
  t.mock.timers.tick(1_000);

  // Tick on the replacement session and verify its 8,000 ms freshness window belongs to `sessionEpoch: 2`.
  tick(replacement);
  t.mock.timers.tick(7_999);
  assert.equal(getFeedHealthSnapshot().status, 'healthy');
  assert.equal(getFeedHealthSnapshot().identity?.sessionEpoch, 2);
  t.mock.timers.tick(1);
  assert.equal(getFeedHealthSnapshot().status, 'stale_or_degraded');
});
