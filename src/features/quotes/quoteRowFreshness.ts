// =============================================================================
// FILE: quoteRowFreshness.ts
//
// What this file does:
// Decides the status of one row in the Quotes list:
// - "live": the price is fresh and can be used to trade (no label shown).
// - "stale": the price is too old (the row shows a STALE label).
// - "delayed": the price is not old, but trading is not allowed for another reason, for example it
//   came from a REST snapshot instead of the live feed (the row shows a DELAYED label).
//
// It also works out when a row that is fresh now will become stale, so the screen can redraw that
// row at the right moment even if no new tick arrives.
//
// Trading words: bid = sell price, ask = buy price, tick = one price update. "Feed health" is the
// app's overall view of whether the live price connection is working.
//
// Used by: the Quotes screen.
// =============================================================================

// Imports: the shared "can this quote be traded" check, the 15-second stale limit, and the feed
// health reason type.
import {
  resolveQuoteActionAvailability,
  type ExecutableQuoteInput,
} from '../../market/quoteIntegrity';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../market/quotePolicy';
import type { FeedHealthReasonCategory } from '../../market/feedHealthState';

// The three possible row statuses.
export type QuoteRowFreshnessStatus = 'live' | 'stale' | 'delayed';

/**
 * The result for one row: its status, the label to show (none when live) and whether trading with
 * this price is allowed.
 */
export type QuoteRowFreshnessModel = Readonly<{
  status: QuoteRowFreshnessStatus;
  label: 'STALE' | 'DELAYED' | null;
  executable: boolean;
}>;

/**
 * What the row needs from the feed health: are trade actions allowed right now, and the reason
 * category when they are not.
 */
export type QuoteRowFeedHealth = Readonly<{
  actionsAllowed: boolean;
  reasonCategory?: FeedHealthReasonCategory;
}>;

// Feed health reasons that mean "prices are old" (no recent tick on the phone, or the server's
// status is old). These make rows show STALE.
const STALE_FEED_REASONS = new Set<FeedHealthReasonCategory>([
  'local_tick_stale',
  'server_status_stale',
]);

// Turns a value into a positive number, or null. Text numbers are accepted.
const positiveFiniteNumber = (value: unknown): number | null => {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
};

// True when the quote's own times show it is too old.
const quoteHasExpiredTimestamp = (
  quote: ExecutableQuoteInput | null | undefined,
  now: number,
): boolean => {
  // No quote at all is not "expired" (it is just missing).
  if (!quote) return false;

  // Read every time and age the quote carries: the receive time (or tick time), the server's tick
  // time, and the age the server reported in milliseconds or seconds.
  const receivedAt = positiveFiniteNumber(quote.lastReceivedAt ?? quote.lastTickAt);
  const feedTickAt = positiveFiniteNumber(quote.feedTickAt);
  const reportedAgeMs = positiveFiniteNumber(quote.ageMs) ?? 0;
  const reportedAgeSec = positiveFiniteNumber(quote.ageSec) ?? 0;

  // Expired when: the server flagged it stale; or the receive time or server time is in the future
  // (wrong clock) or older than 15 seconds; or the server reported an age above 15 seconds.
  return Boolean(
    quote.stale === true ||
    (receivedAt && (now < receivedAt || now - receivedAt > MARKET_QUOTE_STALE_AFTER_MS)) ||
    (feedTickAt && (now < feedTickAt || now - feedTickAt > MARKET_QUOTE_STALE_AFTER_MS)) ||
    reportedAgeMs > MARKET_QUOTE_STALE_AFTER_MS ||
    reportedAgeSec * 1_000 > MARKET_QUOTE_STALE_AFTER_MS
  );
};

/**
 * Returns the status, label and "can trade" flag for one quote row.
 */
export const resolveQuoteRowFreshness = (
  quote: ExecutableQuoteInput | null | undefined,
  feedHealth: QuoteRowFeedHealth,
  now = Date.now(),
): QuoteRowFreshnessModel => {
  // Ask the shared trade check whether this quote could be used for an order right now.
  const availability = resolveQuoteActionAvailability(quote, now);

  // Did the feed health say that prices are old?
  const feedExplicitlyStale = Boolean(
    feedHealth.reasonCategory && STALE_FEED_REASONS.has(feedHealth.reasonCategory),
  );

  // Tradable only when the quote passes the check, the feed health allows trade actions, and the
  // feed is not marked stale.
  const executable = availability.allowed && feedHealth.actionsAllowed && !feedExplicitlyStale;

  // Everything is fine: the row is live and shows no label.
  if (executable) {
    return Object.freeze({ status: 'live', label: null, executable: true });
  }

  // Not tradable. Decide between STALE and DELAYED: it is STALE when the quote's times are too
  // old, the trade check said "stale", or the feed is marked stale. Any other reason gives
  // DELAYED.
  const stale = quoteHasExpiredTimestamp(quote, now) ||
    (!availability.allowed && availability.reason === 'stale_quote') ||
    feedExplicitlyStale;

  // Return the read-only result for a non-tradable row.
  return Object.freeze({
    status: stale ? 'stale' : 'delayed',
    label: stale ? 'STALE' : 'DELAYED',
    executable: false,
  });
};

// Returns how many milliseconds from now the row should be redrawn so it turns STALE on time.
// Returns null when no timer is needed: there is no quote, it is already stale or too old, or its
// times can not be trusted.
/** Returns the one-shot delay needed to repaint a currently fresh row as stale. */
export const getQuoteRowFreshnessRefreshDelayMs = (
  quote: ExecutableQuoteInput | null | undefined,
  now = Date.now(),
): number | null => {
  // No quote, or already marked stale: no timer.
  if (!quote || quote.stale === true) return null;

  // When the price was received. Missing, or in the future: no timer.
  const receivedAt = positiveFiniteNumber(quote.lastReceivedAt ?? quote.lastTickAt);
  if (!receivedAt || now < receivedAt) return null;

  // A live websocket price without a usable server tick time (missing or in the future): no timer.
  const feedTickAt = positiveFiniteNumber(quote.feedTickAt);
  if (quote.transport === 'websocket' && (!feedTickAt || now < feedTickAt)) {
    return null;
  }

  // Time passed since the price arrived.
  const elapsedSinceReceipt = now - receivedAt;

  // The age the server reported when it sent the price (in ms, and in seconds turned into ms).
  const reportedAgeMs = positiveFiniteNumber(quote.ageMs) ?? 0;
  const reportedAgeSecMs = (positiveFiniteNumber(quote.ageSec) ?? 0) * 1_000;

  // The real age of the price now: the largest of the time since receipt, the time since the
  // server tick, and the server-reported age plus the time since receipt.
  const effectiveAgeMs = Math.max(
    elapsedSinceReceipt,
    feedTickAt ? now - feedTickAt : 0,
    reportedAgeMs + elapsedSinceReceipt,
    reportedAgeSecMs + elapsedSinceReceipt,
  );

  // Already older than 15 seconds (or the age can not be worked out): no timer.
  if (!Number.isFinite(effectiveAgeMs) || effectiveAgeMs > MARKET_QUOTE_STALE_AFTER_MS) {
    return null;
  }

  // Wait until just after the price passes 15 seconds old (at least 1 ms).
  return Math.max(1, MARKET_QUOTE_STALE_AFTER_MS - effectiveAgeMs + 1);
};
