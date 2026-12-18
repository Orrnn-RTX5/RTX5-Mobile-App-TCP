// ============================================================================
// FILE: src/market/quoteIntegrity.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Validates whether a symbol's current quote is trustworthy and fresh enough
//   to execute a live price action (placing a Market Order, closing a position,
//   or modifying Stop Loss / Take Profit):
//     1. `resolveQuoteActionAvailability(quote, now)`: Checks quote-level
//        integrity (`stale !== true`, `degraded !== true`, `tradable !== false`,
//        active `marketState`, `transport === 'websocket'`, valid positive
//        `bid <= ask`, and either a fresh client receipt timestamp or a fresh
//        server `feedTickAt` within `MARKET_QUOTE_STALE_AFTER_MS` = 15 s).
//     2. `resolveSessionQuoteActionAvailability(quote, now)`: Layers active
//        broker session and `feedHealthRuntime` checks over `resolveQuoteActionAvailability`,
//        while still allowing a proven fresh websocket quote to proceed if
//        health bookkeeping is slightly behind.
//     3. `quoteActionBlockMessage(availability)`: Returns the clear, user-facing
//        explanation string shown in UI alerts/banners when a trade action is
//        blocked by an invalid or stale quote.
//     4. `recordBlockedPriceAction(action, availability)`: Emits a redacted
//        `trade_blocked` telemetry event with the action category and reason.
// ============================================================================

// Timestamp normalizer that converts Unix seconds, milliseconds, or microseconds to milliseconds.
import { normalizeQuoteTickTimestampToMs } from '../api/ws/quoteTimestamp';

// Quote staleness threshold (`15_000` ms = 15 seconds) and shared execution status policy.
import {
  isQuoteMarketStateExecutable,
  MARKET_QUOTE_FUTURE_SKEW_MS,
  MARKET_QUOTE_STALE_AFTER_MS,
} from './quotePolicy';

// Active broker session capture and identity extraction helpers.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
} from '../state/activeBrokerSession';

// Always-current feed-health state reader.
import { getFeedHealthSnapshot } from './feedHealthRuntime';

// Feed-health identity and price-action guard helpers.
import {
  feedHealthAllowsFreshQuoteFallback,
  feedHealthStateMatchesIdentity,
} from './feedHealthState';

// Telemetry recorder used to log `trade_blocked` events.
import { recordMarketDataEvent } from './marketDataTelemetry';

// Origin transport of a quote: live `'websocket'` stream vs one-time `'rest_snapshot'`.
export type QuoteTransport = 'websocket' | 'rest_snapshot';

// Shape of a quote object passed into `resolveQuoteActionAvailability`.
export type ExecutableQuoteInput = {
  bid?: unknown;
  ask?: unknown;
  lastReceivedAt?: unknown;
  lastTickAt?: unknown;
  feedTickAt?: unknown;
  ageMs?: unknown;
  ageSec?: unknown;
  transport?: QuoteTransport;
  stale?: boolean;
  tradable?: boolean;
  degraded?: boolean;
  sourceMismatch?: boolean;
  marketState?: string;
  /** True when the broker returned an explicit null/dead quote (e.g. bid: null, ask: null). */
  quoteUnavailable?: boolean;
};

// Discriminated result of checking whether a quote can be used for a trade action.
export type QuoteActionAvailability =
  | { allowed: true; bid: number; ask: number }
  | {
      allowed: false;
      reason:
        | 'missing_quote'
        | 'no_live_feed'
        | 'snapshot_only'
        | 'invalid_price'
        | 'stale_quote'
        | 'degraded_quote'
        | 'not_tradable'
        | 'feed_unavailable';
    };

// Coerces `value` to a finite positive number (`> 0`), or returns `undefined` if invalid.
const toFinitePositiveNumber = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** Normalize seconds/ms/us timestamps so freshness compares against Date.now(). */
// Normalizes a raw timestamp into positive epoch milliseconds, or `undefined`.
const toFreshnessMs = (value: unknown): number | undefined => {
  const ms = normalizeQuoteTickTimestampToMs(value);
  return ms != null && ms > 0 ? ms : undefined;
};

// Returns `true` if `timestampMs` is within `[-MARKET_QUOTE_FUTURE_SKEW_MS, MARKET_QUOTE_STALE_AFTER_MS]` of `now`.
const isFreshTimestampMs = (timestampMs: number | undefined, now: number): boolean => {
  if (timestampMs === undefined) return false;
  const ageMs = now - timestampMs;

  // Allow a small future skew from broker clocks; reject ancient or absurd values.
  return ageMs >= -MARKET_QUOTE_FUTURE_SKEW_MS && ageMs <= MARKET_QUOTE_STALE_AFTER_MS;
};

/** Live bid/ask freshness never overrides explicit stale, degraded or non-tradable flags. */
// Evaluates whether `quote` alone is valid, live, and fresh enough for a price action at `now`.
export const resolveQuoteActionAvailability = (
  quote: ExecutableQuoteInput | null | undefined,
  now = Date.now(),
): QuoteActionAvailability => {
  // Missing quote object -> `'missing_quote'`.
  if (!quote) {
    return { allowed: false, reason: 'missing_quote' };
  }

  // Broker explicitly returned null/dead bid & ask (e.g. symbol enabled with tradeMode="full"
  // while the upstream LP feed is disconnected) -> `'no_live_feed'`.
  if (quote.quoteUnavailable === true) {
    return { allowed: false, reason: 'no_live_feed' };
  }

  // Explicit `stale: true` flag -> `'stale_quote'`.
  if (quote.stale === true) return { allowed: false, reason: 'stale_quote' };

  // Explicit `degraded: true` flag -> `'degraded_quote'`.
  if (quote.degraded === true) return { allowed: false, reason: 'degraded_quote' };

  // Explicit `tradable: false`, `source_mismatch: true`, or non-open `marketState` -> `'not_tradable'`.
  if (
    quote.tradable === false ||
    quote.sourceMismatch === true ||
    !isQuoteMarketStateExecutable(quote.marketState)
  ) {
    return { allowed: false, reason: 'not_tradable' };
  }

  // Only live `'websocket'` quotes can execute trades; REST snapshots fail closed as `'snapshot_only'`.
  if (quote.transport !== 'websocket') {
    return { allowed: false, reason: 'snapshot_only' };
  }

  // Validate positive finite `bid` and `ask` with `ask >= bid`.
  const bid = toFinitePositiveNumber(quote.bid);
  const ask = toFinitePositiveNumber(quote.ask);
  if (bid === undefined || ask === undefined || ask < bid) {
    return { allowed: false, reason: 'invalid_price' };
  }

  // Normalize client receipt timestamp (`lastReceivedAt` or `lastTickAt`) and broker source timestamp (`feedTickAt`).
  const receivedAt = toFreshnessMs(quote.lastReceivedAt ?? quote.lastTickAt);
  const feedTickAt = toFreshnessMs(quote.feedTickAt);
  const receiptFresh = isFreshTimestampMs(receivedAt, now);
  const sourceFresh = isFreshTimestampMs(feedTickAt, now);

  // Fresh WS receipt or fresh source clock is enough. Do not fail closed solely
  // because feedTickAt is missing, ancient, or wrong, and do not let ageMs /
  // ageSec override a live receipt — those fields are often wrong on real
  // brokers while bid/ask keep updating (SL/TP modify, close, order ticket).
  if (!receiptFresh && !sourceFresh) {
    // Broker `stale` without any fresh anchor is also non-executable.
    return { allowed: false, reason: 'stale_quote' };
  }

  // Quote passed all checks: return `{ allowed: true, bid, ask }`.
  return { allowed: true, bid, ask };
};

/** Active-session guard layered over the quote-local freshness checks. */
// Evaluates both quote-level availability and active broker session / feed-health state.
export const resolveSessionQuoteActionAvailability = (
  quote: ExecutableQuoteInput | null | undefined,
  now = Date.now(),
): QuoteActionAvailability => {
  // Run quote-local integrity checks first.
  const availability = resolveQuoteActionAvailability(quote, now);
  if (!availability.allowed) return availability;

  // Require an active signed-in broker session.
  const capture = captureActiveBrokerSession();
  if (!capture) return { allowed: false, reason: 'feed_unavailable' };
  const identity = getActiveBrokerSessionIdentity(capture.session);
  const health = getFeedHealthSnapshot();
  const healthAllowsActions = feedHealthAllowsFreshQuoteFallback(health, identity, now);
  if (
    !feedHealthStateMatchesIdentity(health, identity) ||
    !healthAllowsActions
  ) {
    // A live, quote-local-fresh websocket tick already proved bid/ask. Do not
    // block SL/TP/close/order solely because the optional health_policy / tick
    // bookkeeping is lagging — that resurfaced as "stale" UX on Modify Position.
    const receivedAt = toFreshnessMs(quote?.lastReceivedAt ?? quote?.lastTickAt);
    const feedTickAt = toFreshnessMs(quote?.feedTickAt);
    if (
      quote?.transport === 'websocket'
      && (isFreshTimestampMs(receivedAt, now) || isFreshTimestampMs(feedTickAt, now))
    ) {
      return availability;
    }

    return { allowed: false, reason: 'feed_unavailable' };
  }

  return availability;
};

/**
 * Risk-reducing close-position quote gate.
 *
 * Closing an already-open position (`POST /positions/{ticket}/close`, binary close,
 * bulk close, or close-by) executes authoritatively on the trading server at the
 * broker's live market price without sending a client execution price. Transient
 * local quote gaps (`missing_quote`, `snapshot_only`, `stale_quote`, `degraded_quote`,
 * or lagging local feed-health bookkeeping) must NEVER trap a trader inside an open
 * position; only an unauthenticated session or an explicitly closed/halted market
 * state should block client-side before hitting the server.
 */
export const resolveClosePositionQuoteAvailability = (
  quote: ExecutableQuoteInput | null | undefined,
  _now = Date.now(),
): QuoteActionAvailability => {
  const capture = captureActiveBrokerSession();
  if (!capture) {
    return { allowed: false, reason: 'feed_unavailable' };
  }

  if (quote && !isQuoteMarketStateExecutable(quote.marketState)) {
    return { allowed: false, reason: 'not_tradable' };
  }

  const bid = toFinitePositiveNumber(quote?.bid) ?? 0;
  const ask = toFinitePositiveNumber(quote?.ask) ?? 0;
  return { allowed: true, bid, ask };
};

// Maps a blocked `QuoteActionAvailability` reason to a clear user-facing error message for the UI.
export const quoteActionBlockMessage = (availability: QuoteActionAvailability): string => {
  // Allowed quotes need no error message.
  if (availability.allowed) {
    return '';
  }

  // Return the specific user-facing message explaining why the trade action cannot proceed.
  switch (availability.reason) {
    case 'no_live_feed':
      return 'No live price feed is currently available for this symbol from the broker.';
    case 'snapshot_only':
      return 'A delayed market snapshot is available, but a live tradable quote is required.';
    case 'stale_quote':
      return 'The live quote is stale. Wait for the market feed to recover and try again.';
    case 'degraded_quote':
      return 'The market feed is degraded. Wait for a complete live quote and try again.';
    case 'not_tradable':
      return 'This instrument is currently marked non-tradable by the market feed.';
    case 'invalid_price':
      return 'The live bid/ask is invalid. Wait for the next quote and try again.';
    case 'feed_unavailable':
      return 'Market data is unavailable or delayed. Wait for broker feed health to recover.';
    default:
      return 'A live tradable quote is required before placing this order.';
  }
};

/** Records only the action category and fail-closed reason, never prices or symbols. */
// Records a `trade_blocked` telemetry event when a price action is rejected by `availability`.
export const recordBlockedPriceAction = (
  action: string,
  availability: QuoteActionAvailability,
): void => {
  if (availability.allowed) return;
  const capture = captureActiveBrokerSession();
  recordMarketDataEvent('trade_blocked', {
    action,
    reason: availability.reason,
    brokerId: capture?.session.brokerId,
    sessionEpoch: capture?.session.sessionEpoch,
  });
};
