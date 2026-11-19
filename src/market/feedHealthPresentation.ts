// ============================================================================
// FILE: src/market/feedHealthPresentation.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Translates raw `FeedHealthState` and `FeedHealthStatus` values from the
//   feed-health state machine into human-readable UI strings and presentation
//   models:
//     1. `resolveCompactFeedStatusLabel(status, hasFreshTick)`: Returns the
//        short status badge label (`'LIVE'`, `'Connecting...'`,
//        `'Reconnecting...'`, `'Delayed'`, or `'Unavailable'`) used in compact
//        UI status headers.
//     2. `buildFeedHealthBannerModel(state, brokerName)`: Builds the structured
//        `FeedHealthBannerModel` (`visible`, `tone`, `title`, `brokerLabel`,
//        `reasonLabel`, `lastSuccessAt`, `canRetry`) consumed by
//        `BrokerFeedHealthBanner` and trade diagnostics.
//
// WHAT THIS DOES IN THE UI:
//   - Terminal statuses (`disabled_unconfigured`, `auth_failed`, `provider_down`,
//     `market_unavailable`) display `'Unavailable'` in compact status badges so
//     the UI never gets stuck showing `'Connecting...'` or falsely showing `'LIVE'`.
//   - Full amber/red outage banners keep `visible: false` so they do not clutter
//     Quotes, Chart, Trade, or Symbol Details screens, while still providing
//     complete diagnostic copy (`title`, `reasonLabel`, `lastSuccessAt`, `canRetry`).
// ============================================================================

// Import feed-health retry guard and state/status types from `feedHealthState`.
import {
  feedHealthCanSafelyRetry,
  type FeedHealthReasonCategory,
  type FeedHealthState,
  type FeedHealthStatus,
} from './feedHealthState';

// Visual severity tone for a feed-health banner: `'warning'` (amber) or `'critical'` (red).
export type FeedHealthBannerTone = 'warning' | 'critical';

// Immutable presentation model consumed by `<BrokerFeedHealthBanner />` and screen diagnostics.
export type FeedHealthBannerModel = Readonly<{
  // Whether the full banner component should render on screen (kept `false` across surfaces).
  visible: boolean;

  // Visual severity (`'warning'` for delayed/reconnecting, `'critical'` for unavailable/down).
  tone: FeedHealthBannerTone;

  // Short headline summarizing the feed issue.
  title: 'Prices Delayed' | 'Market Data Unavailable';

  // Formatted Title Case broker name (e.g. `'Trivanta Markets'`) or `'Selected broker'`.
  brokerLabel: string;

  // Human-readable sentence explaining the current `reasonCategory`.
  reasonLabel: string;

  // Epoch timestamp (ms) of the last acceptable websocket tick, if one was received in this session.
  lastSuccessAt?: number;

  // Whether the user can safely trigger a manual reconnect attempt right now.
  canRetry: boolean;
}>;

// Compact one-word/short-phrase status label shown in compact UI headers.
export type CompactFeedStatusLabel = 'LIVE' | 'Connecting...' | 'Reconnecting...' | 'Delayed' | 'Unavailable';

// Set of terminal statuses where the feed is unavailable rather than connecting or streaming.
const TERMINAL_FEED_STATUSES = new Set<FeedHealthStatus>([
  'disabled_unconfigured',
  'auth_failed',
  'provider_down',
  'market_unavailable',
]);

/**
 * Compact status used where full feed-health banners are intentionally hidden.
 * Terminal broker/auth states win over a retained tick from an older state so
 * the UI never describes an unavailable feed as LIVE or endlessly connecting.
 */
// Maps `(status, hasFreshTick)` to the compact status badge text displayed in the UI.
export const resolveCompactFeedStatusLabel = (
  // Current state-machine status of the quote feed.
  status: FeedHealthStatus,

  // Whether the caller has observed a fresh live tick within its local window.
  hasFreshTick: boolean,
): CompactFeedStatusLabel => {
  // Terminal outage/unconfigured states always show `'Unavailable'`.
  if (TERMINAL_FEED_STATUSES.has(status)) {
    return 'Unavailable';
  }

  // Socket interruption while reconnecting shows `'Reconnecting...'`.
  if (status === 'reconnecting') {
    return 'Reconnecting...';
  }

  // Aged-out ticks or server-degraded status shows `'Delayed'`.
  if (status === 'stale_or_degraded') {
    return 'Delayed';
  }

  // A proven connection can be quiet while the header's narrower tick sample
  // is warming. It has not returned to an initial connection attempt.
  if (status === 'healthy' && !hasFreshTick) {
    return 'Delayed';
  }

  // Otherwise show `'LIVE'` when a fresh tick is present, or `'Connecting...'` during initial startup.
  return hasFreshTick ? 'LIVE' : 'Connecting...';
};

// Lookup table mapping every internal `FeedHealthReasonCategory` to its user-facing description string.
const reasonLabels: Record<FeedHealthReasonCategory, string> = {
  session_unconfigured: 'Broker feed is not configured',
  credentials_unavailable: 'Feed credentials are unavailable',
  health_policy_unconfigured: 'Feed health policy is awaiting approval',
  awaiting_server_health: 'Waiting for broker feed health',
  awaiting_live_tick: 'Waiting for a live market tick',
  live_ticks: 'Live prices are streaming',
  server_status_incomplete: 'Broker health response is incomplete',
  server_status_stale: 'Broker health status is outdated',
  local_tick_stale: 'Live prices have stopped updating',
  server_degraded: 'Broker feed reports degraded data',
  transport_interrupted: 'Live connection was interrupted',
  authentication: 'Broker rejected feed authentication',
  provider_connectivity: 'Broker market-data provider is offline',
  market_service: 'Broker market-data service is unavailable',
  scheduled_market_closed: 'Market is closed on schedule',
};

// Formats a slug/identifier like `'trivanta-markets'` into `'Trivanta Markets'`, or `'Selected broker'` if blank.
const cleanBrokerLabel = (brokerName: string): string => {
  // Coerce to string and trim surrounding whitespace.
  const value = String(brokerName ?? '').trim();

  // Fall back to generic `'Selected broker'` if no broker name is available.
  if (!value) return 'Selected broker';

  // Split on hyphens, underscores, or spaces, capitalize each word, and join with spaces.
  return value
    .split(/[-_\s]+/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
};

// Builds a frozen `FeedHealthBannerModel` from the current `FeedHealthState` and broker name.
export const buildFeedHealthBannerModel = (
  // Current feed-health state snapshot.
  state: FeedHealthState,

  // Raw broker name or broker ID to format for display.
  brokerName: string,
): FeedHealthBannerModel => {
  // Check whether `state.status` is one of the four critical unavailable states.
  const unavailable =
    state.status === 'disabled_unconfigured' ||
    state.status === 'auth_failed' ||
    state.status === 'provider_down' ||
    state.status === 'market_unavailable';

  // Feed health still drives trade action guards and STALE row state, but the
  // amber/red "Prices Delayed / Market Data Unavailable" banners are removed
  // from Quotes, Chart, Trade, Symbol Details, and any other surface that uses
  // this model. Operators diagnose via Status/Speed and per-row STALE instead.
  return Object.freeze({
    // Keep banner hidden across UI surfaces while retaining full diagnostic properties.
    visible: false,

    // Use `'critical'` (red) for unavailable states, or `'warning'` (amber) for delayed/reconnecting states.
    tone: unavailable ? 'critical' : 'warning',

    // Headline matching the severity category.
    title: unavailable ? 'Market Data Unavailable' : 'Prices Delayed',

    // Human-friendly Title Case broker name.
    brokerLabel: cleanBrokerLabel(brokerName),

    // User-facing reason string mapped from `state.reasonCategory`.
    reasonLabel: reasonLabels[state.reasonCategory],

    // Include `lastSuccessAt` only when at least one valid websocket tick has been recorded.
    ...(state.lastSuccessAt ? { lastSuccessAt: state.lastSuccessAt } : {}),

    // Whether the Retry action is permitted for this state.
    canRetry: feedHealthCanSafelyRetry(state),
  });
};
