// =============================================================================
// FILE: quoteFallback.ts
//
// Picks which bid / ask prices the chart Buy / Sell buttons use (bid = sell price, ask = buy
// price). There are two rules:
// - For trading (one-click SL / TP checks and the order itself): only live prices from the
//   server's live price stream (websocket). Never an older price from candles or a snapshot.
// - For showing on the buttons: live prices first, but when they are not there yet, the chart's
//   last known prices, so the buttons do not show "---" while the live price is warming up.
// A missing price becomes 0. Used by ChartTradeButtons. SL / TP = stop loss / take profit.
// =============================================================================

// Returns the value only when it is a real number above zero; anything else becomes "no value".
const toPositiveFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  return value;
};

/**
 * The live bid / ask and the fallback (last known) bid / ask. Any of them may be missing.
 */
export type ChartTradeButtonQuoteInput = {
  liveBid?: unknown;
  liveAsk?: unknown;
  fallbackBid?: unknown;
  fallbackAsk?: unknown;
};

// Prices for trading: live prices only.
/**
 * Prices eligible for one-click SL/TP validation and execution context.
 * Live websocket bid/ask only — never candle/snapshot fallbacks.
 */
export function resolveChartTradeButtonQuote(
  input?: ChartTradeButtonQuoteInput | null,
): { bid: number; ask: number } {
  // Use only the live prices; 0 means "no usable price".
  // Guard null/undefined so a missing live quote never crashes the chart tree
  // (object destructure of undefined was the OTA ErrorBoundary failure).
  const liveBid = input?.liveBid;
  const liveAsk = input?.liveAsk;

  return {
    bid: toPositiveFiniteNumber(liveBid) ?? 0,
    ask: toPositiveFiniteNumber(liveAsk) ?? 0,
  };
}

// Prices to show on the buttons: live prices, or the last known ones as a backup.
/**
 * Prices shown on the Buy/Sell tiles. Prefer live ticks; fall back to the
 * chart's last known bid/ask so the tiles stay bright instead of "---" while
 * the quote integrity gate is still warming. Execution remains fail-closed
 * via resolveSessionQuoteActionAvailability in the trade handler.
 */
export function resolveChartTradeButtonDisplayQuote(
  input?: ChartTradeButtonQuoteInput | null,
): { bid: number; ask: number } {
  const liveBid = input?.liveBid;
  const liveAsk = input?.liveAsk;
  const fallbackBid = input?.fallbackBid;
  const fallbackAsk = input?.fallbackAsk;

  // Live price first, then the fallback price, then 0.
  return {
    bid: toPositiveFiniteNumber(liveBid) ?? toPositiveFiniteNumber(fallbackBid) ?? 0,
    ask: toPositiveFiniteNumber(liveAsk) ?? toPositiveFiniteNumber(fallbackAsk) ?? 0,
  };
}
