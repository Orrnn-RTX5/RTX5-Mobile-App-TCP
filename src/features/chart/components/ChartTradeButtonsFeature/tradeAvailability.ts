// =============================================================================
// FILE: tradeAvailability.ts
//
// Decides whether the chart Buy / Sell buttons may trade right now.
// - resolveChartTradeQuoteAvailability: checks that the live price (quote) for the symbol is fresh
//   and healthy. It is stricter than the general check: a price the server marks as old ("stale")
//   or unreliable ("degraded") always blocks trading.
// - resolveChartTradeActionDisabled: whether the buttons are fully disabled (dimmed, no tap).
// Used by ChartTradeButtons and the web Chart screen. The trade handler checks again at tap time.
// Quote = the current bid (sell) and ask (buy) price of a symbol.
// =============================================================================

// Imports: the shared price health checks and the "price is too old" time limit.
import {
  resolveQuoteActionAvailability,
  resolveSessionQuoteActionAvailability,
  type ExecutableQuoteInput,
  type QuoteActionAvailability,
} from '../../../../market/quoteIntegrity';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../../../market/quotePolicy';

/**
 * Input for the disabled check: is this the chart's current symbol, did the user accept one-click
 * trading, and is the price good enough to trade.
 */
export type ChartTradeActionAvailabilityInput = Readonly<{
  isCurrentChartSymbol: boolean;
  oneClickAccepted: boolean;
  quoteActionAllowed: boolean;
}>;

/**
 * Input for the price check: the live price, whether this is the public demo (not logged in)
 * sign-in prompt, and the current time (can be set by tests).
 */
export type ChartTradeQuoteAvailabilityInput = Readonly<{
  quote: ExecutableQuoteInput | null | undefined;
  isPublicDemoTradePrompt: boolean;
  now?: number;
}>;

// Age of the price as reported by the server, in milliseconds. The server may send it in
// milliseconds or seconds; use the larger of the two.
const toReportedAgeMs = (quote: ExecutableQuoteInput): number => {
  const ageMs = Number(quote.ageMs);
  const ageSec = Number(quote.ageSec);

  return Math.max(
    Number.isFinite(ageMs) && ageMs > 0 ? ageMs : 0,
    Number.isFinite(ageSec) && ageSec > 0 ? ageSec * 1_000 : 0,
  );
};

// Answers "may the chart trade with this price now?", with a reason when the answer is no.
/**
 * Chart Buy/Sell uses a deliberately strict per-symbol policy. Some feeds
 * repeat an old quote payload over a live socket, which refreshes the local
 * receipt timestamp even though the payload itself says stale/degraded or
 * carries an expired age. Those repeats must never keep a chart trade enabled.
 *
 * Public demo controls use quote-local evidence so a fresh quote can still
 * open the sign-in prompt. Authenticated controls additionally require the
 * active broker-session health checks.
 */
export function resolveChartTradeQuoteAvailability({
  quote,
  isPublicDemoTradePrompt,
  now = Date.now(),
}: ChartTradeQuoteAvailabilityInput): QuoteActionAvailability {
  // Basic check first. The public demo only checks the price itself; a logged-in user also needs a
  // healthy broker connection.
  const availability = isPublicDemoTradePrompt
    ? resolveQuoteActionAvailability(quote, now)
    : resolveSessionQuoteActionAvailability(quote, now);

  // The basic check already failed, or there is no price: return its answer as it is.
  if (!availability.allowed || !quote) {
    return availability;
  }

  // The server says the price is old, or its age is past the limit: block trading.
  if (quote.stale === true || toReportedAgeMs(quote) > MARKET_QUOTE_STALE_AFTER_MS) {
    return { allowed: false, reason: 'stale_quote' };
  }

  // The server says the price feed is unreliable: block trading.
  if (quote.degraded === true) {
    return { allowed: false, reason: 'degraded_quote' };
  }

  return availability;
}

// Answers "should Buy and Sell be fully disabled?".
/**
 * Controls whether Buy/Sell are hard-disabled (no press, dimmed chrome).
 *
 * Direct market orders require a current symbol and an executable quote.
 * The handler rechecks these at tap time before submitting.
 */
export function resolveChartTradeActionDisabled({
  isCurrentChartSymbol,

  // Not used any more; kept so existing callers can pass the same input.
  // Retained for callers using the existing availability input shape.
  oneClickAccepted: _oneClickAccepted,
  quoteActionAllowed,
}: ChartTradeActionAvailabilityInput): boolean {
  // Disabled when the buttons are not for the chart's current symbol or the price is not tradable.
  return !isCurrentChartSymbol || !quoteActionAllowed;
}
