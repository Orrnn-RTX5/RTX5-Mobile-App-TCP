// =============================================================================
// FILE: exactChartQuote.ts
//
// Keeps the exact Bid/Ask price pair that the chart screen shows (for example on its Buy/Sell
// buttons). Bid is the sell price and Ask is the buy price; Ask is never below Bid. The rule here:
// only show prices that the server really sent. Never calculate a missing side from the candle
// close, the spread or another broker's saved price. Each saved price ("snapshot") has a scope key
// (the broker data area plus the symbol, for example EURUSD) so a price from one symbol or broker
// is never shown for another. Main pieces, in order:
// - the snapshot type and the raw input type
// - captureExactChartQuote: checks a raw quote and makes a snapshot
// - readExactChartQuoteForScope: returns the saved snapshot only if it is for the same scope
// - isSameExactChartQuote: tells if two snapshots are the same
// - selectNewestExactChartQuote: keeps the newer of two snapshots
// Used by ChartScreen.native.tsx and chartLiveTickAccumulator.ts.
// =============================================================================

// Turns a quote time (seconds or milliseconds) into milliseconds.
import { normalizeQuoteTickTimestampToMs } from '../../api/ws/quoteTimestamp';

/**
 * One checked price pair for one scope. feedTickAt: when the price was made on the server.
 * receivedAt: when the phone got it. receiptMonotonicAt: phone time from a clock that never jumps
 * back, best for ordering. transport / source / authority: labels saying how and from where the
 * price came.
 */
export type ExactChartQuoteSnapshot = Readonly<{
  scopeKey: string;
  bid: number;
  ask: number;
  rawBid?: number;
  rawAsk?: number;
  feedTickAt?: number;
  receivedAt?: number;
  receiptMonotonicAt?: number;
  transport?: string;
  source?: string;
  authority?: string;
}>;

/**
 * A raw quote as it comes from the quote store or the live feed. Every field may be missing or of
 * the wrong type, and older formats use other names for the times.
 */
export type ExactChartQuoteInput = {
  bid?: unknown;
  ask?: unknown;
  rawBid?: unknown;
  rawAsk?: unknown;
  feedTickAt?: unknown;
  timestamp?: unknown;
  lastTickAt?: unknown;
  receivedAt?: unknown;
  lastReceivedAt?: unknown;
  receiptMonotonicAt?: unknown;
  transport?: unknown;
  source?: unknown;
  authority?: unknown;
};

// Returns the value only if it is a real number above zero.
const positiveFinite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

// Returns the text without outer spaces, or nothing when it is empty or not text.
const cleanString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

// Checks a raw quote and returns a snapshot for the given scope, or null when the quote cannot be
// shown.
/**
 * Capture an exact backend Bid/Ask pair for display. No side is calculated from
 * candle close, spread, symbol precision, or another broker's cached value.
 */
export const captureExactChartQuote = (
  scopeKey: string,
  quote: ExactChartQuoteInput | null | undefined,
): ExactChartQuoteSnapshot | null => {
  // No scope or no quote at all.
  if (!scopeKey || !quote) return null;

  // Both prices must be real numbers above zero, and Ask must not be below Bid.
  const bid = positiveFinite(quote.bid);
  const ask = positiveFinite(quote.ask);
  if (bid === undefined || ask === undefined || ask < bid) return null;

  const rawBid = positiveFinite(quote.rawBid);
  const rawAsk = positiveFinite(quote.rawAsk);

  // The server time can come under three names (new and older formats); use the first good one.
  const feedTickAt =
    positiveFinite(quote.feedTickAt) ??
    positiveFinite(quote.timestamp) ??
    positiveFinite(quote.lastTickAt);

  // The receive time can come under two names.
  const receivedAt =
    positiveFinite(quote.receivedAt) ?? positiveFinite(quote.lastReceivedAt);
  const receiptMonotonicAt = positiveFinite(quote.receiptMonotonicAt);

  // Build the snapshot. Optional fields are only added when they have a good value.
  return {
    scopeKey,
    bid,
    ask,
    ...(rawBid === undefined ? {} : { rawBid }),
    ...(rawAsk === undefined ? {} : { rawAsk }),
    ...(feedTickAt === undefined ? {} : { feedTickAt }),
    ...(receivedAt === undefined ? {} : { receivedAt }),
    ...(receiptMonotonicAt === undefined ? {} : { receiptMonotonicAt }),
    ...(cleanString(quote.transport) === undefined ? {} : { transport: cleanString(quote.transport) }),
    ...(cleanString(quote.source) === undefined ? {} : { source: cleanString(quote.source) }),
    ...(cleanString(quote.authority) === undefined ? {} : { authority: cleanString(quote.authority) }),
  };
};

/**
 * Returns the saved snapshot only when it belongs to this scope (same broker data and symbol).
 * Otherwise null, so the screen never shows another symbol's price.
 */
export const readExactChartQuoteForScope = (
  scopeKey: string,
  retained: ExactChartQuoteSnapshot | null | undefined,
): ExactChartQuoteSnapshot | null =>
  retained?.scopeKey === scopeKey ? retained : null;

/**
 * True when both snapshots have the same scope, prices and times (labels are ignored).
 */
export const isSameExactChartQuote = (
  left: ExactChartQuoteSnapshot | null | undefined,
  right: ExactChartQuoteSnapshot | null | undefined,
): boolean =>
  left?.scopeKey === right?.scopeKey &&
  left?.bid === right?.bid &&
  left?.ask === right?.ask &&
  left?.rawBid === right?.rawBid &&
  left?.rawAsk === right?.rawAsk &&
  left?.feedTickAt === right?.feedTickAt &&
  left?.receivedAt === right?.receivedAt &&
  left?.receiptMonotonicAt === right?.receiptMonotonicAt;

// Compares two times where either may be missing. A missing time counts as older. Returns 1 when
// left is newer, -1 when right is newer, 0 when equal.
const compareOptionalOrder = (left: number | null, right: number | null): number => {
  if (left === null && right === null) return 0;
  if (left === null) return -1;
  if (right === null) return 1;

  return left === right ? 0 : left > right ? 1 : -1;
};

// Picks the newer of the current snapshot and a new candidate. The times are checked in this
// order: phone monotonic time, phone receive time, server time. On a tie the current one is kept.
/**
 * Retain only a strictly newer quote snapshot. A delayed React/store observer
 * often replays the exact direct websocket tick hundreds of milliseconds
 * later; ties deliberately keep the current direct snapshot so that replay can
 * never rewind a newer Chart paint merely because its Bid/Ask differs.
 */
export const selectNewestExactChartQuote = (
  current: ExactChartQuoteSnapshot | null | undefined,
  candidate: ExactChartQuoteSnapshot | null | undefined,
): ExactChartQuoteSnapshot | null => {
  // No candidate: keep what we have.
  if (!candidate) return current ?? null;

  // Nothing saved yet, or the saved one is for another symbol or broker: take the candidate.
  if (!current || current.scopeKey !== candidate.scopeKey) return candidate;

  // First try the monotonic phone time. It is only used when both snapshots have it and differ.
  const monotonicComparison = compareOptionalOrder(
    positiveFinite(candidate.receiptMonotonicAt) ?? null,
    positiveFinite(current.receiptMonotonicAt) ?? null,
  );

  if (
    candidate.receiptMonotonicAt !== undefined &&
    current.receiptMonotonicAt !== undefined &&
    monotonicComparison !== 0
  ) {
    return monotonicComparison > 0 ? candidate : current;
  }

  // Next try the time the phone received the price.
  const receivedComparison = compareOptionalOrder(
    normalizeQuoteTickTimestampToMs(candidate.receivedAt),
    normalizeQuoteTickTimestampToMs(current.receivedAt),
  );

  if (receivedComparison !== 0) {
    return receivedComparison > 0 ? candidate : current;
  }

  // Last try the server time. The candidate wins only when it is strictly newer.
  const feedComparison = compareOptionalOrder(
    normalizeQuoteTickTimestampToMs(candidate.feedTickAt),
    normalizeQuoteTickTimestampToMs(current.feedTickAt),
  );

  return feedComparison > 0 ? candidate : current;
};
