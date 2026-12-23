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
import { normalizeSymbol } from '../../../../domain/symbols';

/**
 * Input for the disabled check: is this the chart's current symbol, did the user accept one-click
 * trading, and is the price good enough to trade.
 */
export type ChartTradeActionAvailabilityInput = Readonly<{
  isCurrentChartSymbol: boolean;
  oneClickAccepted: boolean;
  quoteActionAllowed: boolean;

  // True when the chart session is confirmed closed (quotes/market closed).
  isMarketClosed?: boolean;

  // Backend `trade_open` flag: `false` means order execution is closed even
  // if quotes are still streaming (for example after-hours).
  tradeOpen?: boolean | null;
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
 * The handler rechecks these at tap time before submitting. A confirmed
 * market-closed session (or `trade_open === false`) also disables the
 * actions so a tap can never fire a doomed market-closed order; the tap-time
 * handler guard still emits the clear "Market Closed" reason for races.
 */
export function resolveChartTradeActionDisabled({
  isCurrentChartSymbol,

  // Not used any more; kept so existing callers can pass the same input.
  // Retained for callers using the existing availability input shape.
  oneClickAccepted: _oneClickAccepted,
  quoteActionAllowed,
  isMarketClosed = false,
  tradeOpen = null,
}: ChartTradeActionAvailabilityInput): boolean {
  // Disabled when the buttons are not for the chart's current symbol, the
  // price is not tradable, or the market/trade session is closed.
  return !isCurrentChartSymbol || !quoteActionAllowed || isMarketClosed || tradeOpen === false;
}

/**
 * True when the session evidence confirms trading is closed: the chart
 * market session is in its closed phase, or the backend says
 * `trade_open === false`. Unknown evidence fails open (`false`) so a missing
 * status payload never blocks trading by itself.
 */
export function resolveChartTradeMarketClosed(input: {
  isChartMarketClosed?: boolean | null;
  tradeOpen?: boolean | null;
}): boolean {
  return input.isChartMarketClosed === true || input.tradeOpen === false;
}

/**
 * Human "Market is closed for XAUUSD" reason, including the next opening
 * time when the backend supplied `session_open` (unix seconds, or ms).
 */
export function formatChartMarketClosedReason(
  symbol: string,
  sessionOpen?: number | null,
): string {
  const base = `Market is closed for ${symbol}`;
  const raw = Number(sessionOpen);
  if (!Number.isFinite(raw) || raw <= 0) return base;
  const ms = raw > 1_000_000_000_000 ? raw : raw * 1_000;
  const when = new Date(ms);
  if (Number.isNaN(when.getTime())) return base;
  return `${base}; next opening at ${when.toLocaleString()}`;
}

/**
 * True when the user holds at least one open SELL position on `symbol`
 * (symbol comparison is normalized, side must be exactly "sell").
 */
export function hasOpenSellPositionForSymbol(
  positions: readonly { symbol?: unknown; side?: unknown }[] | null | undefined,
  symbol: string,
): boolean {
  if (!positions || positions.length === 0 || !symbol) return false;
  const target = normalizeSymbol(symbol);
  return positions.some(
    (position) =>
      String(position?.side ?? '').trim().toLowerCase() === 'sell' &&
      normalizeSymbol(String(position?.symbol ?? '')) === target,
  );
}
