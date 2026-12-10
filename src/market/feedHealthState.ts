// ============================================================================
// FILE: src/market/feedHealthState.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Defines the pure, deterministic state machine (`reduceFeedHealth`) and
//   decision helpers for market-data feed health under Backend Contract v3.
//
//   Core state-machine rules:
//     1. Live WebSocket ticks (`LOCAL_TICK` with `transport: 'websocket'`) are
//        the primary authority and always win over `/ws/feed/status`:
//          - A fresh, acceptable tick (within `FEED_LOCAL_TICK_STALE_AFTER_MS` = 8 s)
//            sets `status: 'healthy'` and `reasonCategory: 'live_ticks'`.
//          - 8 seconds without a fresh acceptable tick transitions the feed to
//            `status: 'stale_or_degraded'` (`reasonCategory: 'local_tick_stale'`).
//          - A WebSocket close (`SOCKET_CLOSED`) transitions the feed to
//            `status: 'reconnecting'` (`reasonCategory: 'transport_interrupted'`)
//            until the next valid websocket tick arrives.
//     2. On-demand `/ws/feed/status` readings (`SERVER_STATUS`) are diagnostic
//        only: they surface `'provider_down'` or `'stale_or_degraded'` only when
//        no fresh websocket tick exists, and they NEVER block opening the socket.
//     3. Every event is strictly scoped to `{ brokerId, accountLogin, sessionEpoch }`
//        (with case-insensitive `brokerId` matching).
//
// WHAT THIS DRIVES IN THE UI:
//   - `feedHealthAllowsPriceActions` / `feedHealthAllowsFreshQuoteFallback`:
//     Gates one-click/market trade execution when the feed is unavailable or stale.
//   - `areFeedHealthStatesEquivalent`: Prevents React `useSyncExternalStore`
//     subscribers from re-rendering on every 40Hz tick when only bookkeeping
//     timestamps (`lastLocalTickAt`, `lastSuccessAt`) advance.
// ============================================================================

/**
 * Market-data feed health (Backend Contract v3).
 *
 * Live websocket ticks are the primary signal and always win:
 *   - a fresh, acceptable tick (within the local stale window) => healthy;
 *   - 8 s without one => stale_or_degraded (prices greyed), socket kept open;
 *   - a socket close => reconnecting until the next tick.
 *
 * `/ws/feed/status` is only a diagnostic, probed on demand. Its verdict
 * (symbols_fresh + providers[].connected) is shown only while no fresh tick
 * exists, and it never stops the socket. The quote feed has no auth, so there
 * is no auth-failure latch here.
 */
import { isLowBandwidthNetwork } from '../utils/networkQuality';

// High-level health status of the active broker quote feed.
export type FeedHealthStatus =
  | 'disabled_unconfigured'
  | 'connecting'
  | 'healthy'
  | 'stale_or_degraded'
  | 'reconnecting'
  | 'auth_failed'
  | 'provider_down'
  | 'market_unavailable';

// Granular reason code explaining why the feed is in its current `FeedHealthStatus`.
export type FeedHealthReasonCategory =
  | 'session_unconfigured'
  | 'credentials_unavailable'
  | 'health_policy_unconfigured'
  | 'awaiting_server_health'
  | 'awaiting_live_tick'
  | 'live_ticks'
  | 'server_status_incomplete'
  | 'server_status_stale'
  | 'local_tick_stale'
  | 'server_degraded'
  | 'transport_interrupted'
  | 'authentication'
  | 'provider_connectivity'
  | 'market_service'
  | 'scheduled_market_closed';

// Session identity tuple that scopes all feed-health events to a single broker login epoch.
export type FeedHealthIdentity = Readonly<{
  brokerId: string;
  accountLogin: string;
  sessionEpoch: number;
}>;

/**
 * Optional aging policy. The v3 status endpoint publishes none, so the local
 * tick window falls back to FEED_LOCAL_TICK_STALE_AFTER_MS.
 */
// Optional custom staleness thresholds (ms) for local ticks and server status readings.
export type FeedHealthThresholds = Readonly<{
  localTickStaleAfterMs: number;
  serverStatusStaleAfterMs: number;
}>;

/** Contract v3 watchdog: prices are stale after 8 s without a frame. */
// Default duration (8,000 ms = 8 seconds) before a quiet websocket feed is marked stale.
export const FEED_LOCAL_TICK_STALE_AFTER_MS = 8_000;

// Extended grace window (16,000 ms) active only at runtime when 2G/3G or high-RTT
// low-bandwidth conditions are detected so brief cellular retransmits don't lock trading.
export const FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS = 16_000;

// Market schedule phase tracked in feed-health state.
export type FeedMarketSchedule = 'unknown' | 'open' | 'scheduled_closed';

/** Verdict of one `/ws/feed/status` reading under the v3 rule. */
// 3-way classification produced by `normalizeFeedStatusVerdict`.
export type FeedServerVerdict = 'healthy' | 'degraded' | 'down';

// Internal server health verdict including `'unknown'` before any probe has run.
type ServerHealthVerdict = 'unknown' | FeedServerVerdict;

// Immutable state object managed by `reduceFeedHealth`.
export type FeedHealthState = Readonly<{
  // Bound session identity, or `null` when no session is bound.
  identity: FeedHealthIdentity | null;

  // Current high-level health status.
  status: FeedHealthStatus;

  // Current granular reason category.
  reasonCategory: FeedHealthReasonCategory;

  // Whether the session has a valid quote WebSocket URL configured.
  transportConfigured: boolean;

  // Whether session credentials are approved.
  credentialApproved: boolean;

  // Custom staleness thresholds, or `null` when using the default 8 s window.
  thresholds: FeedHealthThresholds | null;

  // Schedule phase (`'unknown'`, `'open'`, or `'scheduled_closed'`).
  marketSchedule: FeedMarketSchedule;

  // Latest diagnostic verdict from `/ws/feed/status` (`'unknown'` until probed).
  serverVerdict: ServerHealthVerdict;

  /** True after a socket close until the next accepted websocket tick. */
  transportInterrupted: boolean;

  // Epoch timestamp (ms) when the last `/ws/feed/status` reading was observed.
  lastServerStatusAt?: number;

  // Epoch timestamp (ms) when the last websocket tick (even if marked stale/degraded) arrived.
  lastLocalTickAt?: number;

  // Epoch timestamp (ms) when the last acceptable (non-stale, non-degraded) websocket tick arrived.
  lastSuccessAt?: number;

  // Whether the latest websocket tick was acceptable (`stale !== true && degraded !== true`).
  localTickAcceptable: boolean;
}>;

/**
 * Normalized `/ws/feed/status` reading (contract v3). Only `symbols_fresh` and
 * `providers[].connected` matter; `status`, `upstream_connected`,
 * `auth_accepted` and `market_available` are ignored.
 */
// Normalized payload passed in `SERVER_STATUS` events.
export type FeedServerStatus = Readonly<{
  observedAt: number;
  verdict: FeedServerVerdict;
  symbolsFresh: number | null;
  providerConnected: boolean;
}>;

// Discriminated union of all events accepted by `reduceFeedHealth`.
export type FeedHealthEvent =
  | {
      type: 'BIND_SESSION';
      identity: FeedHealthIdentity;
      transportConfigured: boolean;
      credentialApproved: boolean;

      /** undefined preserves an existing same-session policy; null clears it. */
      thresholds?: FeedHealthThresholds | null;
    }
  | { type: 'UNBIND_SESSION'; reasonCategory?: FeedHealthReasonCategory }
  | { type: 'CONNECTING'; identity: FeedHealthIdentity }
  | {
      type: 'LOCAL_TICK';
      identity: FeedHealthIdentity;
      receivedAt: number;
      bid: number;
      ask: number;
      transport: 'websocket' | 'rest_snapshot' | undefined;
      stale?: boolean;
      degraded?: boolean;
    }
  | { type: 'SERVER_STATUS'; identity: FeedHealthIdentity; health: FeedServerStatus }
  | { type: 'SOCKET_CLOSED'; identity: FeedHealthIdentity }
  | { type: 'CREDENTIALS_REFRESHED'; identity: FeedHealthIdentity }
  | { type: 'RETRY_REQUESTED'; identity: FeedHealthIdentity }
  | { type: 'EVALUATE'; identity: FeedHealthIdentity; now: number };

// Frozen initial state before any broker session is bound.
export const initialFeedHealthState: FeedHealthState = Object.freeze({
  identity: null,
  status: 'disabled_unconfigured',
  reasonCategory: 'session_unconfigured',
  transportConfigured: false,
  credentialApproved: false,
  thresholds: null,
  marketSchedule: 'unknown',
  serverVerdict: 'unknown',
  transportInterrupted: false,
  localTickAcceptable: false,
});

// Converts an identity field to a trimmed string.
const cleanIdentityPart = (value: unknown): string => String(value ?? '').trim();

// Normalizes a `FeedHealthIdentity` (lowercasing `brokerId`, trimming `accountLogin`, coercing `sessionEpoch`).
const normalizeIdentity = (identity: FeedHealthIdentity): FeedHealthIdentity => Object.freeze({
  brokerId: cleanIdentityPart(identity.brokerId).toLowerCase(),
  accountLogin: cleanIdentityPart(identity.accountLogin),
  sessionEpoch: Number(identity.sessionEpoch),
});

// Returns `true` when `identity` has non-empty `brokerId` and `accountLogin` plus a positive safe integer `sessionEpoch`.
export const isValidFeedHealthIdentity = (identity: FeedHealthIdentity): boolean => {
  const epoch = Number(identity.sessionEpoch);
  return Boolean(
    Number.isSafeInteger(epoch) &&
    epoch > 0 &&
    cleanIdentityPart(identity.brokerId) &&
    cleanIdentityPart(identity.accountLogin),
  );
};

/** broker_id is compared ignoring case ("Orrnn" vs "orrnn"). */
// Returns `true` when `left` and `right` represent the exact same normalized broker session identity.
export const sameFeedHealthIdentity = (
  left: FeedHealthIdentity | null | undefined,
  right: FeedHealthIdentity | null | undefined,
): boolean => {
  if (!left || !right) return false;
  if (left === right) return true;
  if (Number(left.sessionEpoch) !== Number(right.sessionEpoch)) return false;
  if (
    left.accountLogin !== right.accountLogin &&
    cleanIdentityPart(left.accountLogin) !== cleanIdentityPart(right.accountLogin)
  ) {
    return false;
  }
  if (left.brokerId === right.brokerId) return true;
  return cleanIdentityPart(left.brokerId).toLowerCase() === cleanIdentityPart(right.brokerId).toLowerCase();
};

// Validates and freezes custom `FeedHealthThresholds`, returning `null` if missing or non-positive.
const normalizeThresholds = (
  thresholds: FeedHealthThresholds | null | undefined,
): FeedHealthThresholds | null => {
  if (!thresholds) return null;
  const localTickStaleAfterMs = Number(thresholds.localTickStaleAfterMs);
  const serverStatusStaleAfterMs = Number(thresholds.serverStatusStaleAfterMs);
  if (
    !Number.isFinite(localTickStaleAfterMs) ||
    !Number.isFinite(serverStatusStaleAfterMs) ||
    localTickStaleAfterMs <= 0 ||
    serverStatusStaleAfterMs <= 0
  ) {
    return null;
  }

  return Object.freeze({ localTickStaleAfterMs, serverStatusStaleAfterMs });
};

// Coerces `value` to a positive finite number timestamp, or `null` if invalid.
const finiteTimestamp = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

/** Local tick window: an explicit policy if supplied, else 8 s (16 s on low bandwidth). */
// Returns the active local-tick staleness window in milliseconds (`thresholds.localTickStaleAfterMs`,
// or `16_000` when low-bandwidth cellular/high-RTT is observed, else `8_000`).
export const resolveLocalTickStaleAfterMs = (state: Pick<FeedHealthState, 'thresholds'>): number => {
  if (state.thresholds?.localTickStaleAfterMs !== undefined) {
    return state.thresholds.localTickStaleAfterMs;
  }
  return isLowBandwidthNetwork()
    ? Math.max(FEED_LOCAL_TICK_STALE_AFTER_MS, FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS)
    : FEED_LOCAL_TICK_STALE_AFTER_MS;
};

// Clones and freezes `state` with updated `status`, `reasonCategory`, and any optional `changes`.
const withStatus = (
  state: FeedHealthState,
  status: FeedHealthStatus,
  reasonCategory: FeedHealthReasonCategory,
  changes?: Partial<FeedHealthState>,
): FeedHealthState => {
  if (!changes && state.status === status && state.reasonCategory === reasonCategory) {
    return state;
  }
  return Object.freeze(changes ? { ...state, ...changes, status, reasonCategory } : { ...state, status, reasonCategory });
};

// Returns `true` if `state` has an acceptable websocket tick on an uninterrupted socket within the freshness window.
const hasFreshAcceptableTick = (state: FeedHealthState, now: number): boolean => Boolean(
  state.lastLocalTickAt &&
  state.localTickAcceptable &&
  !state.transportInterrupted &&
  now - state.lastLocalTickAt < resolveLocalTickStaleAfterMs(state),
);

// Evaluates the derived `status` and `reasonCategory` of a bound `state` at timestamp `now`.
const evaluateBoundHealth = (state: FeedHealthState, now: number): FeedHealthState => {
  // Missing identity or transport URL -> `'disabled_unconfigured'`.
  if (!state.identity || !state.transportConfigured) {
    return withStatus(state, 'disabled_unconfigured', 'session_unconfigured');
  }

  // Unapproved credentials -> `'auth_failed'`.
  if (!state.credentialApproved) {
    return withStatus(state, 'auth_failed', 'credentials_unavailable');
  }

  // Resolve evaluation timestamp (`now` if valid, otherwise `Date.now()`).
  const evaluatedAt = finiteTimestamp(now) ?? Date.now();

  // Live ticks always win over the status endpoint.
  if (hasFreshAcceptableTick(state, evaluatedAt)) {
    return withStatus(state, 'healthy', 'live_ticks');
  }

  // A 'down' reading describes the feed only until live ticks prove otherwise.
  // Once an acceptable tick arrives after it, a later gap is staleness or a
  // reconnect, not "provider down" (shown as "Unavailable" while prices flow).
  // Price actions are unaffected: they still require a fresh acceptable tick.
  const serverVerdictIsCurrent = state.lastServerStatusAt !== undefined
    && (state.lastSuccessAt === undefined || state.lastServerStatusAt >= state.lastSuccessAt);
  if (state.serverVerdict === 'down' && serverVerdictIsCurrent) {
    return withStatus(state, 'provider_down', 'provider_connectivity');
  }

  // If the socket closed and has not yet delivered a new tick, report `'reconnecting'`.
  if (state.transportInterrupted) {
    return withStatus(state, 'reconnecting', 'transport_interrupted');
  }

  // If ticks arrived previously in this session but have now aged out (or were flagged stale/degraded), report `'stale_or_degraded'`.
  if (state.lastLocalTickAt) {
    // Ticks arrived before but stopped (or were marked stale by the hub).
    return withStatus(state, 'stale_or_degraded', 'local_tick_stale');
  }

  // If no ticks have arrived and `/ws/feed/status` reported `'degraded'`, surface `'stale_or_degraded'`.
  if (state.serverVerdict === 'degraded') {
    return withStatus(state, 'stale_or_degraded', 'server_degraded');
  }

  // If `/ws/feed/status` is `'healthy'` (or `'unknown'`) while waiting for the first tick, stay in `'connecting'`.
  if (state.serverVerdict === 'healthy') {
    return withStatus(state, 'connecting', 'awaiting_live_tick');
  }

  return withStatus(state, 'connecting', 'awaiting_live_tick');
};

// Handles `BIND_SESSION`: initializes a new session state or updates transport/credential/threshold flags on the same session.
const bindSession = (
  state: FeedHealthState,
  event: Extract<FeedHealthEvent, { type: 'BIND_SESSION' }>,
): FeedHealthState => {
  // Invalid identity resets back to `initialFeedHealthState`.
  if (!isValidFeedHealthIdentity(event.identity)) {
    return initialFeedHealthState;
  }

  // Normalize identity and check if we are re-binding the exact same session.
  const identity = normalizeIdentity(event.identity);
  const sameSession = sameFeedHealthIdentity(state.identity, identity);

  // Preserve existing thresholds when re-binding the same session with `thresholds: undefined`.
  const thresholds = event.thresholds === undefined && sameSession
    ? state.thresholds
    : normalizeThresholds(event.thresholds);

  // Build the base state (preserving tick/status history if `sameSession` is true, else starting fresh).
  const base: FeedHealthState = sameSession
    ? Object.freeze({
        ...state,
        identity,
        transportConfigured: event.transportConfigured,
        credentialApproved: event.credentialApproved,
        thresholds,
      })
    : Object.freeze({
        identity,
        status: 'connecting',
        reasonCategory: 'awaiting_live_tick',
        transportConfigured: event.transportConfigured,
        credentialApproved: event.credentialApproved,
        thresholds,
        marketSchedule: 'unknown',
        serverVerdict: 'unknown',
        transportInterrupted: false,
        localTickAcceptable: false,
      });

  // Evaluate derived status at `Date.now()`.
  return evaluateBoundHealth(base, Date.now());
};

// Handles `SERVER_STATUS`: records the diagnostic verdict and `observedAt`, then re-evaluates bound health.
const serverStatusState = (
  state: FeedHealthState,
  health: FeedServerStatus,
): FeedHealthState => {
  const observedAt = finiteTimestamp(health.observedAt);
  if (!observedAt) {
    return state;
  }

  const verdict: ServerHealthVerdict =
    health.verdict === 'healthy' || health.verdict === 'degraded' || health.verdict === 'down'
      ? health.verdict
      : 'unknown';

  return evaluateBoundHealth(
    Object.freeze({ ...state, serverVerdict: verdict, lastServerStatusAt: observedAt }),
    observedAt,
  );
};

// Pure state-machine reducer mapping `(state, event)` to the next `FeedHealthState`.
export const reduceFeedHealth = (
  state: FeedHealthState,
  event: FeedHealthEvent,
): FeedHealthState => {
  // Handle session binding.
  if (event.type === 'BIND_SESSION') {
    return bindSession(state, event);
  }

  // Handle session unbinding (logout / clear).
  if (event.type === 'UNBIND_SESSION') {
    return event.reasonCategory
      ? Object.freeze({ ...initialFeedHealthState, reasonCategory: event.reasonCategory })
      : initialFeedHealthState;
  }

  // Ignore all other events if no session is bound or if `event.identity` does not match `state.identity`.
  if (!state.identity || !sameFeedHealthIdentity(state.identity, event.identity)) {
    return state;
  }

  switch (event.type) {
    case 'CONNECTING':
      // A (re)connect keeps a still-fresh tick healthy; otherwise it is
      // "connecting" until the first tick proves the socket.
      return evaluateBoundHealth(state, Date.now());
    case 'LOCAL_TICK': {
      // Require a positive finite `receivedAt`, positive finite `bid` & `ask`, and `transport === 'websocket'`.
      const receivedAt = finiteTimestamp(event.receivedAt);
      const validPrices = Number.isFinite(event.bid) && event.bid > 0 &&
        Number.isFinite(event.ask) && event.ask > 0;
      if (!receivedAt || !validPrices || event.transport !== 'websocket') {
        return state;
      }

      // A tick is acceptable only when neither `stale` nor `degraded` is `true`.
      const localTickAcceptable = event.stale !== true && event.degraded !== true;

      return evaluateBoundHealth(Object.freeze({
        ...state,
        lastLocalTickAt: receivedAt,
        ...(localTickAcceptable ? { lastSuccessAt: receivedAt } : {}),
        localTickAcceptable,
        transportInterrupted: false,
      }), receivedAt);
    }
    case 'SERVER_STATUS':
      return serverStatusState(state, event.health);
    case 'SOCKET_CLOSED':
      // Mark transport interrupted and re-evaluate (transitions to `'reconnecting'`).
      return evaluateBoundHealth(
        Object.freeze({ ...state, transportInterrupted: true }),
        Date.now(),
      );
    case 'CREDENTIALS_REFRESHED':
      // Drop previous tick proof so the refreshed session waits for a new live tick.
      return state.credentialApproved
        ? evaluateBoundHealth(Object.freeze({
            ...state,
            serverVerdict: 'unknown',
            lastServerStatusAt: undefined,
            lastLocalTickAt: undefined,
            localTickAcceptable: false,
            transportInterrupted: false,
          }), Date.now())
        : state;
    case 'RETRY_REQUESTED':
      // The visible outage stays until the retried socket delivers a tick.
      return state;
    case 'EVALUATE':
      return evaluateBoundHealth(state, event.now);
  }
};

// Returns `true` when `state` belongs to a configured, credential-approved session in a retryable outage/delayed status.
export const feedHealthCanSafelyRetry = (state: FeedHealthState): boolean =>
  Boolean(
    state.identity &&
    state.transportConfigured &&
    state.credentialApproved &&
    (
      state.status === 'stale_or_degraded' ||
      state.status === 'reconnecting' ||
      state.status === 'provider_down' ||
      state.status === 'market_unavailable'
    ),
  );

/**
 * Session-level states that must never be followed by a socket open. The
 * status endpoint never blocks the socket (contract v3): only a missing
 * session/transport does.
 */
// Returns `true` only when `identity` mismatches or the session lacks transport/credential configuration.
export const feedHealthBlocksSocketConnection = (
  state: FeedHealthState,
  identity: FeedHealthIdentity,
): boolean => Boolean(
  !sameFeedHealthIdentity(state.identity, identity) ||
  !state.transportConfigured ||
  !state.credentialApproved ||
  state.status === 'disabled_unconfigured',
);

/**
 * Price actions need a fresh, acceptable websocket tick for this exact
 * session. The status endpoint cannot unlock or lock them on its own.
 */
// Returns `true` when `state` matches `identity` and has a fresh acceptable websocket tick at `now`.
export const feedHealthAllowsFreshQuoteFallback = (
  state: FeedHealthState,
  identity: FeedHealthIdentity,
  now: number = Date.now(),
): boolean => Boolean(
  sameFeedHealthIdentity(state.identity, identity) &&
  feedHealthAllowsPriceActions(state, now),
);

// Returns `true` when the bound session is configured, open, and has a fresh acceptable websocket tick at `now`.
export const feedHealthAllowsPriceActions = (
  state: FeedHealthState,
  now: number = Date.now(),
): boolean => {
  if (
    !state.identity ||
    !state.transportConfigured ||
    !state.credentialApproved ||
    state.marketSchedule === 'scheduled_closed'
  ) {
    return false;
  }

  const evaluatedAt = finiteTimestamp(now);
  return Boolean(evaluatedAt && hasFreshAcceptableTick(state, evaluatedAt));
};

/** Useful for tests and UI guards that must not display another broker's state. */
// Returns `true` when `state.identity` matches `identity`.
export const feedHealthStateMatchesIdentity = (
  state: FeedHealthState,
  identity: FeedHealthIdentity,
): boolean => sameFeedHealthIdentity(state.identity, identity);

/**
 * Internal equality helper used by the runtime to avoid redundant subscriber
 * notifications. Deliberately ignores the bookkeeping timestamps
 * (lastServerStatusAt / lastLocalTickAt / lastSuccessAt): they move on every
 * websocket tick. Staleness still surfaces as a status transition through the
 * runtime's scheduled EVALUATE events.
 */
// Compares all render-meaningful fields of `left` and `right` while ignoring high-frequency tick timestamps.
export const areFeedHealthStatesEquivalent = (
  left: FeedHealthState,
  right: FeedHealthState,
): boolean =>
  left === right || (
    sameFeedHealthIdentity(left.identity, right.identity) &&
    left.status === right.status &&
    left.reasonCategory === right.reasonCategory &&
    left.transportConfigured === right.transportConfigured &&
    left.credentialApproved === right.credentialApproved &&
    left.marketSchedule === right.marketSchedule &&
    left.serverVerdict === right.serverVerdict &&
    left.transportInterrupted === right.transportInterrupted &&
    left.localTickAcceptable === right.localTickAcceptable &&
    left.thresholds?.localTickStaleAfterMs === right.thresholds?.localTickStaleAfterMs &&
    left.thresholds?.serverStatusStaleAfterMs === right.thresholds?.serverStatusStaleAfterMs
  );
