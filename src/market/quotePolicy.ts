// ============================================================================
// FILE: src/market/quotePolicy.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Defines the shared quote freshness threshold (`MARKET_QUOTE_STALE_AFTER_MS`
//   = 15,000 ms), the set of recognized RTX market-data hub source identifiers
//   (`RTX_MARKET_DATA_SOURCES`), and two pure policy helpers:
//     1. `isMarketQuoteStale(quote, now)`: Returns `true` when a quote is missing,
//        explicitly flagged `stale: true`, has a non-positive/non-finite
//        timestamp, or is older than 15 seconds (`now - timeMs > 15_000`).
//     2. `isRecognizedMarketDataSource(source)`: Returns `true` when `source`
//        matches one of the recognized RTX market-data hub names.
// ============================================================================

// Maximum age in milliseconds (15,000 ms = 15 seconds) before an individual symbol quote is considered stale.
export const MARKET_QUOTE_STALE_AFTER_MS = 15_000;

// Maximum forward clock skew tolerated between broker quote timestamps and device wall clock (5 seconds).
export const MARKET_QUOTE_FUTURE_SKEW_MS = 5_000;

// Lowercase hub `market_state` values that permit live order execution.
export const EXECUTABLE_QUOTE_MARKET_STATES = new Set([
  'open',
  'live',
  'quoting',
  'active',
]);

// Minimal status-flag shape checked by `isQuoteStatusExecutable`.
export type QuoteExecutionStatusInput = {
  stale?: boolean;
  degraded?: boolean;
  tradable?: boolean;
  sourceMismatch?: boolean;
  marketState?: string | null;
};

// Returns `true` when `marketState` is omitted or one of the executable live states.
export const isQuoteMarketStateExecutable = (marketState?: string | null): boolean => {
  if (!marketState) {
    return true;
  }
  return EXECUTABLE_QUOTE_MARKET_STATES.has(marketState.toLowerCase());
};

// Returns `true` when quote metadata does not mark the symbol stale, degraded, non-tradable,
// source-mismatched, or non-open.
export const isQuoteStatusExecutable = (
  quote: QuoteExecutionStatusInput | null | undefined,
): boolean =>
  Boolean(quote) &&
  quote?.stale !== true &&
  quote?.degraded !== true &&
  quote?.tradable !== false &&
  quote?.sourceMismatch !== true &&
  isQuoteMarketStateExecutable(quote?.marketState);

// Lowercase set of recognized RTX market-data hub / liquidity provider identifiers.
export const RTX_MARKET_DATA_SOURCES = new Set([
  'rtx_market_data',
  'rtxmd',
  'cserver',
  'equinix',
  't4b',
]);

// Minimal quote input shape checked by `isMarketQuoteStale`.
export type QuoteFreshnessInput = {
  // Quote timestamp in epoch milliseconds.
  timeMs?: number | null;

  // Optional explicit stale flag from the backend feed.
  stale?: boolean;
};

// Returns `true` when `quote` is missing, flagged `stale: true`, or older than `MARKET_QUOTE_STALE_AFTER_MS`.
export const isMarketQuoteStale = (
  quote: QuoteFreshnessInput | null | undefined,
  now = Date.now(),
): boolean => {
  // Missing quote or explicit `stale: true` is immediately stale.
  if (!quote || quote.stale === true) {
    return true;
  }

  // Coerce `timeMs` to a number and mark stale if non-finite, `<= 0`, or older than 15,000 ms.
  const timeMs = Number(quote.timeMs);
  return !Number.isFinite(timeMs) || timeMs <= 0 || now - timeMs > MARKET_QUOTE_STALE_AFTER_MS;
};

// Returns `true` if `source` (trimmed and lowercased) is in `RTX_MARKET_DATA_SOURCES`.
export const isRecognizedMarketDataSource = (source?: string | null): boolean =>
  RTX_MARKET_DATA_SOURCES.has(String(source ?? '').trim().toLowerCase());
