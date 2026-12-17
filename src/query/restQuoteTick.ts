// ============================================================================
// FILE: src/query/restQuoteTick.ts
// PURPOSE: Converts a one-shot REST `/quotes` snapshot object into a normalized
//          `QuoteTickEvent` tagged with `transport: 'rest_snapshot'`,
//          `tradable: false`, and `degraded: true`. Used by the bounded REST
//          fallback repair path in `src/query/websocket.ts` so closed-market
//          or silent symbols can display a last-known Bid/Ask price in the UI
//          without ever authorizing market-order execution on a non-WebSocket
//          quote.
// ============================================================================

// Import the shared quote tick payload normalizer and `QuoteTickEvent` type.
import {
  normalizeQuoteTickPayload,
  type QuoteTickEvent,
} from '../api/ws/quoteTickNormalizer';

// Import timestamp normalizer to convert mixed server timestamp formats into epoch milliseconds.
import { normalizeQuoteTickTimestampToMs } from '../api/ws/quoteTimestamp';
import { applyAccountSpreadMarkup, getAccountSpreadMarkup } from '../market/accountSpreadMarkup';
import { calculateQuoteSpreadPoints } from '../utils/quoteSpread';

/**
 * Normalizes a raw REST `/quotes` snapshot into a display-only (`tradable: false`) `QuoteTickEvent`.
 */
export const buildRestQuoteTickEvent = (
  requestedSymbol: string,
  snapshot: unknown,
  receivedAt = Date.now(),
): QuoteTickEvent | null => {
  // Coerce `snapshot` to a plain record if it is a non-array object, or `{}` otherwise.
  const record = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
    ? (snapshot as Record<string, unknown>)
    : {};

  // Run the shared quote payload normalizer, defaulting `symbol` to `requestedSymbol` if omitted by the payload.
  const normalized = normalizeQuoteTickPayload({ symbol: requestedSymbol, ...record }, receivedAt);

  // Reject snapshots that lack a usable positive bid/ask pair.
  if (!normalized.ok) {
    return null;
  }

  // Extract the validated quote update fields.
  const { update } = normalized;

  // Resolve the feed tick timestamp in milliseconds, falling back to `receivedAt`.
  const rawTimestamp = update.timestamp ?? receivedAt;
  const feedTickAt = normalizeQuoteTickTimestampToMs(rawTimestamp) ?? receivedAt;
  const timestamp = feedTickAt;

  // Apply authenticated per-group spread shaping (passes raw quotes through in Guest Mode).
  const quoteSymbolForMarkup = update.rawSymbol || update.symbol;
  const shapedPrices = applyAccountSpreadMarkup(quoteSymbolForMarkup, {
    bid: update.bid,
    ask: update.ask,
  });
  const shapedSpread = shapedPrices.bid !== update.bid || shapedPrices.ask !== update.ask
    ? calculateQuoteSpreadPoints(
      shapedPrices.bid,
      shapedPrices.ask,
      update.digits ?? getAccountSpreadMarkup(quoteSymbolForMarkup)?.digits,
    ) ?? update.spread
    : update.spread;

  // Return a `QuoteTickEvent` explicitly marked as a non-tradable, degraded REST snapshot.
  return {
    symbol: update.symbol,
    rawSymbol: update.rawSymbol,
    bid: shapedPrices.bid,
    ask: shapedPrices.ask,
    ...(shapedPrices.rawBid !== undefined ? { rawBid: shapedPrices.rawBid } : {}),
    ...(shapedPrices.rawAsk !== undefined ? { rawAsk: shapedPrices.rawAsk } : {}),
    ...(shapedPrices.spreadMarkup !== undefined ? { spreadMarkup: shapedPrices.spreadMarkup } : {}),
    last: update.last,
    high: update.high,
    low: update.low,
    open: update.open,
    dailyOpen: update.dailyOpen,
    previousClose: update.previousClose,
    changePct: update.changePct,
    spread: shapedSpread,
    volume: update.volume,
    digits: update.digits,
    point: update.point,
    tickSize: update.tickSize,
    transport: 'rest_snapshot',
    tradable: false,
    degraded: true,
    feedTickAt,
    receivedAt,
    timestamp,
  };
};
