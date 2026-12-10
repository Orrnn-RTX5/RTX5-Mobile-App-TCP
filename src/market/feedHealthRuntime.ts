// ============================================================================
// FILE: src/market/feedHealthRuntime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Hosts the live singleton state store and freshness timer for market-data
//   feed health (`reduceFeedHealth`).
//
//   Why it maintains TWO state references (`latestState` vs `snapshot`):
//     1. `latestState` (`getFeedHealthSnapshot()`): Updated on EVERY websocket
//        tick so imperative trade-execution guards and freshness timers always
//        see the exact latest `lastLocalTickAt` timestamp.
//     2. `snapshot` (`getFeedHealthRenderSnapshot()`): Exposed to React UI
//        components via `useSyncExternalStore`. It only updates when
//        `areFeedHealthStatesEquivalent(snapshot, next)` is `false` (i.e. when
//        the visible status, reason, or session changes), preventing 40Hz live
//        ticks from causing React re-renders across every screen.
//
//   Timer Coalescing (`scheduleFreshnessEvaluation`):
//     When the feed is `'healthy'`, a single timer is scheduled for
//     `lastLocalTickAt + localTickStaleAfterMs` (8 seconds by default). New
//     ticks that push the deadline later reuse the existing timer instead of
//     allocating a new native timer on every tick; when that timer wakes up,
//     it re-evaluates `latestState` and schedules the remaining window.
// ============================================================================

// Import pure state machine reducer, equivalence/identity helpers, and types from `feedHealthState`.
import {
  areFeedHealthStatesEquivalent,
  feedHealthCanSafelyRetry,
  initialFeedHealthState,
  reduceFeedHealth,
  resolveLocalTickStaleAfterMs,
  sameFeedHealthIdentity,
  type FeedHealthEvent,
  type FeedHealthIdentity,
  type FeedHealthState,
  type FeedHealthThresholds,
  type FeedServerStatus,
} from './feedHealthState';

// Import telemetry recorder to log `health_transition` events when the public snapshot changes.
import { recordMarketDataEvent } from './marketDataTelemetry';
import { registerMemoryPressureListener } from '../utils/memoryPressure';

// Callback signature for subscribers registered via `subscribeFeedHealth`.
type FeedHealthListener = () => void;

/**
 * Two views of one state machine:
 * - `latestState` always carries the newest reduction (tick/success timestamps
 *   included) and drives the reducer + freshness deadlines.
 * - `snapshot` is what React subscribers read. It only advances on meaningful
 *   transitions, so a 40Hz tick stream neither notifies every subscribed
 *   screen nor breaks useSyncExternalStore's stable-snapshot contract.
 */
// Notify-gated snapshot read by React `useSyncExternalStore` subscribers.
let snapshot: FeedHealthState = initialFeedHealthState;

// Always-current state (including per-tick timestamp updates) used by logic guards and timers.
let latestState: FeedHealthState = initialFeedHealthState;

// Zero-allocation scalar timestamp recording coalesced healthy websocket ticks
// within the 250ms throttle window; materialized lazily into `latestState` on read/transition.
let pendingHealthyTickAt = 0;

// Throttle window (ms) during which repeated healthy ticks record `pendingHealthyTickAt`
// instead of allocating frozen state snapshots in `reduceFeedHealth`.
const HEALTHY_TICK_REDUCER_COALESCE_MS = 250;

// Handle for the single active freshness evaluation timer, or `null` when none is armed.
let evaluationTimer: ReturnType<typeof setTimeout> | null = null;

// Epoch timestamp (ms) when `evaluationTimer` is currently scheduled to fire (`0` when disarmed).
let evaluationDeadline = 0;

// Session identity that owns the currently armed `evaluationTimer`, or `null` when disarmed.
let evaluationIdentity: FeedHealthIdentity | null = null;

// Set of active React / runtime listener callbacks.
const listeners = new Set<FeedHealthListener>();

// Cancels any armed freshness timer and resets its deadline and identity tracking fields.
const clearEvaluationTimer = (): void => {
  if (evaluationTimer) {
    clearTimeout(evaluationTimer);
    evaluationTimer = null;
  }

  evaluationDeadline = 0;
  evaluationIdentity = null;
};

// Schedules (or reuses) a single timer that will transition `'healthy'` -> `'stale_or_degraded'` once ticks stop.
const scheduleFreshnessEvaluation = (): void => {
  // Only a healthy (fresh-tick) state can age out on its own: 8 s after the
  // last accepted tick it turns stale so prices are greyed. The socket is not
  // touched; the quote service owns reconnect decisions.
  if (
    !latestState.identity ||
    latestState.status !== 'healthy' ||
    !latestState.lastLocalTickAt
  ) {
    clearEvaluationTimer();
    return;
  }

  // Compute the exact timestamp when the latest tick will become stale.
  const nextDeadline = latestState.lastLocalTickAt + resolveLocalTickStaleAfterMs(latestState);
  const now = Date.now();

  // If the deadline is invalid or already in the past, clear the timer and return.
  if (!Number.isFinite(nextDeadline) || nextDeadline <= now) {
    clearEvaluationTimer();
    return;
  }

  // A newer tick only moves the deadline later. Keep the existing wake-up
  // instead of crossing the native timer bridge on every tick; that wake-up
  // rechecks the newest state and schedules its remaining freshness window.
  // Earlier deadlines (policy changes) and session switches still rearm now.
  if (evaluationTimer && evaluationDeadline <= nextDeadline &&
      sameFeedHealthIdentity(evaluationIdentity, latestState.identity)) return;

  // Clear any prior timer before arming the new deadline.
  clearEvaluationTimer();
  const expectedIdentity = latestState.identity;
  evaluationDeadline = nextDeadline;
  evaluationIdentity = expectedIdentity;

  // Schedule `EVALUATE` to run at `nextDeadline`.
  evaluationTimer = setTimeout(() => {
    evaluationTimer = null;
    evaluationDeadline = 0;
    evaluationIdentity = null;
    dispatchFeedHealthEvent({
      type: 'EVALUATE',
      identity: expectedIdentity,
      now: Date.now(),
    });
  }, Math.max(0, nextDeadline - now));
};

// Commits `next` to `latestState`, updates `evaluationTimer`, and notifies React subscribers if visibly changed.
const publish = (next: FeedHealthState): void => {
  // Always save the newest state (including updated tick timestamps) in `latestState`.
  latestState = next;

  // Check whether `next` is visibly identical to `snapshot` (ignoring tick/status timestamps).
  if (areFeedHealthStatesEquivalent(snapshot, next)) {
    // Bookkeeping-only change (tick/success timestamps moved, nothing a
    // subscriber renders differently). Keep the public snapshot identity so
    // React neither re-renders every subscribed screen per tick nor fails
    // useSyncExternalStore consistency checks on an un-notified swap.
    scheduleFreshnessEvaluation();
    return;
  }

  // A meaningful state transition occurred: advance `snapshot` and record telemetry.
  const previous = snapshot;
  snapshot = next;
  recordMarketDataEvent('health_transition', {
    from: previous.status,
    to: next.status,
    reason: next.reasonCategory,
    brokerId: next.identity?.brokerId,
    sessionEpoch: next.identity?.sessionEpoch,
  });

  // Update the freshness timer for the new state.
  scheduleFreshnessEvaluation();

  // Notify a snapshot copy of all subscribed listeners.
  for (const listener of [...listeners]) {
    listener();
  }
};

// Materializes any pending coalesced healthy tick timestamp into `latestState`
// before imperative reads or non-coalesced state transitions.
const flushPendingHealthyTick = (): void => {
  if (pendingHealthyTickAt <= 0) {
    return;
  }
  const ts = pendingHealthyTickAt;
  pendingHealthyTickAt = 0;
  if (
    latestState.identity &&
    latestState.status === 'healthy' &&
    ts > (latestState.lastLocalTickAt ?? 0)
  ) {
    latestState = Object.freeze({
      ...latestState,
      lastLocalTickAt: ts,
      lastSuccessAt: ts,
    });
  }
};

// Runs `reduceFeedHealth(latestState, event)`, publishes the result, and returns `latestState`.
export const dispatchFeedHealthEvent = (event: FeedHealthEvent): FeedHealthState => {
  flushPendingHealthyTick();
  publish(reduceFeedHealth(latestState, event));
  return latestState;
};

/**
 * Always-fresh state for decision logic (trade gating, socket recovery).
 * Timestamps here move on every tick — never hand this to useSyncExternalStore.
 */
// Returns `latestState` with exact up-to-the-millisecond tick timestamps for imperative checks.
export const getFeedHealthSnapshot = (): FeedHealthState => {
  flushPendingHealthyTick();
  return latestState;
};

/**
 * Notify-gated state for React subscribers: identity only changes when
 * listeners are notified, which useSyncExternalStore requires. Renders that
 * need live freshness decisions must call the logic helpers (which read the
 * fresh snapshot) rather than compare these timestamps.
 */
// Returns the stable `snapshot` reference for React's `useSyncExternalStore`.
export const getFeedHealthRenderSnapshot = (): FeedHealthState => snapshot;

// Subscribes `listener` to meaningful feed-health transitions and returns an unsubscribe function.
export const subscribeFeedHealth = (listener: FeedHealthListener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Input payload for binding `feedHealthRuntime` to an active broker session.
export type BindFeedHealthSessionInput = Readonly<{
  // Active `{ brokerId, accountLogin, sessionEpoch }` session identity.
  identity: FeedHealthIdentity;

  // Whether the session has a valid WebSocket feed URL configured.
  transportConfigured: boolean;

  // Whether session credentials are valid/approved.
  credentialApproved: boolean;

  /**
   * Omit to preserve a previously approved policy for this exact identity.
   * Pass null only when the contract is explicitly absent/revoked.
   */
  thresholds?: FeedHealthThresholds | null;
}>;

// Binds the runtime to a broker session identity and transport/credential flags.
export const bindFeedHealthSession = (input: BindFeedHealthSessionInput): FeedHealthState =>
  dispatchFeedHealthEvent({ type: 'BIND_SESSION', ...input });

// Resets the runtime back to `initialFeedHealthState` when signing out or clearing the session.
export const unbindFeedHealthSession = (): FeedHealthState =>
  dispatchFeedHealthEvent({ type: 'UNBIND_SESSION' });

// Reports that the quotes WebSocket is initiating a connection for `identity`.
export const reportFeedConnecting = (identity: FeedHealthIdentity): FeedHealthState =>
  dispatchFeedHealthEvent({ type: 'CONNECTING', identity });

// Reports an incoming quote update so the state machine can mark the feed `'healthy'` (or `'stale_or_degraded'`).
export const reportFeedLocalTick = (
  identity: FeedHealthIdentity,
  tick: Readonly<{
    receivedAt: number;
    bid: number;
    ask: number;
    transport: 'websocket' | 'rest_snapshot' | undefined;
    stale?: boolean;
    degraded?: boolean;
  }>,
): FeedHealthState => {
  // Fast path: when already healthy on the matching session and a valid live
  // websocket tick arrives within 250ms of the last reduced state, record its
  // exact timestamp as a scalar without allocating reducer/frozen objects.
  if (
    latestState.status === 'healthy' &&
    latestState.identity !== null &&
    tick.transport === 'websocket' &&
    tick.stale !== true &&
    tick.degraded !== true &&
    Number.isFinite(tick.bid) &&
    tick.bid > 0 &&
    Number.isFinite(tick.ask) &&
    tick.ask > 0 &&
    Number.isFinite(tick.receivedAt) &&
    tick.receivedAt > 0 &&
    sameFeedHealthIdentity(latestState.identity, identity)
  ) {
    const committedTickAt = latestState.lastLocalTickAt ?? 0;
    const latestTickAt = pendingHealthyTickAt > committedTickAt ? pendingHealthyTickAt : committedTickAt;
    const staleWindowMs = resolveLocalTickStaleAfterMs(latestState);
    if (
      tick.receivedAt >= latestTickAt &&
      tick.receivedAt - latestTickAt < staleWindowMs &&
      tick.receivedAt - committedTickAt < HEALTHY_TICK_REDUCER_COALESCE_MS
    ) {
      pendingHealthyTickAt = tick.receivedAt;
      if (evaluationTimer === null) {
        flushPendingHealthyTick();
        scheduleFreshnessEvaluation();
      }
      return latestState;
    }
  }

  return dispatchFeedHealthEvent({ type: 'LOCAL_TICK', identity, ...tick });
};

/** Diagnostic /ws/feed/status verdict. Live ticks still win over it. */
// Reports an on-demand `/ws/feed/status` probe result for `identity`.
export const reportFeedServerStatus = (
  identity: FeedHealthIdentity,
  health: FeedServerStatus,
): FeedHealthState => dispatchFeedHealthEvent({ type: 'SERVER_STATUS', identity, health });

/** Transport close. The quote feed has no auth, so there is no auth latch. */
// Reports that the quotes WebSocket closed, transitioning the feed to `'reconnecting'` until the next tick.
export const reportFeedSocketClosed = (
  identity: FeedHealthIdentity,
): FeedHealthState => dispatchFeedHealthEvent({ type: 'SOCKET_CLOSED', identity });

/** Re-evaluate freshness now (used by the quote watchdog after silence). */
// Forces an immediate freshness evaluation at `now` for `identity`.
export const reportFeedSilence = (
  identity: FeedHealthIdentity,
  now: number = Date.now(),
): FeedHealthState => dispatchFeedHealthEvent({ type: 'EVALUATE', identity, now });

/** Must be called only after an approved credential refresh has committed. */
// Clears prior tick proof when session credentials refresh so the next tick re-proves liveness.
export const reportFeedCredentialsRefreshed = (
  identity: FeedHealthIdentity,
): FeedHealthState => dispatchFeedHealthEvent({ type: 'CREDENTIALS_REFRESHED', identity });

/**
 * Returns true only once the exact active identity has entered a retriable
 * state. The caller owns one bounded reconnect attempt; this module never
 * creates a second endpoint or recovery loop.
 */
// Validates whether `identity` can safely retry right now and dispatches `RETRY_REQUESTED`.
export const requestFeedHealthRetry = (identity: FeedHealthIdentity): boolean => {
  flushPendingHealthyTick();
  // Reject retry if `identity` does not match the active session or if the current state is not retryable.
  if (!sameFeedHealthIdentity(latestState.identity, identity) || !feedHealthCanSafelyRetry(latestState)) {
    return false;
  }

  // The reducer deliberately preserves the truthful outage state until the
  // transport's one bounded server-health probe succeeds.
  dispatchFeedHealthEvent({ type: 'RETRY_REQUESTED', identity });
  return true;
};

// Disarm the 8s freshness timer when entering background so no wake-up timer fires
// while the app is suspended in background.
registerMemoryPressureListener((reason) => {
  if (reason === 'background') {
    clearEvaluationTimer();
  }
});

// Test-only helper that clears timers, resets state to `initialFeedHealthState`, and removes all listeners.
export const __resetFeedHealthRuntimeForTests = (): void => {
  clearEvaluationTimer();
  pendingHealthyTickAt = 0;
  snapshot = initialFeedHealthState;
  latestState = initialFeedHealthState;
  listeners.clear();
};
