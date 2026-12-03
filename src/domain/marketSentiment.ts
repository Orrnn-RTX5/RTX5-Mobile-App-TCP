// =============================================================================
// FILE: src/domain/marketSentiment.ts
//
// WHAT THIS FILE DOES (in simple words):
// Computes the "Buy vs. Sell" market sentiment percentages displayed on symbol
// cards and trade screens. It measures where the current live mid-price
// (midpoint between Bid and Ask) sits inside today's price range from day Low
// to day High: closer to the day's High means higher Buy %, closer to the day's
// Low means higher Sell %, and missing/flat ranges default to 50/50.
//
// WORDS USED:
// - Bid / Ask: Bid is the current price you can sell at; Ask is the current
//   price you can buy at. The mid-price is `(bid + ask) / 2`.
// =============================================================================

export type MarketSentimentQuoteSource = {
  bid?: number | null;
  ask?: number | null;
  high?: number | null;
  low?: number | null;
};

export type MarketSentimentDailyRangeSource = {
  high?: number | null;
  low?: number | null;
};

export type MarketSentimentSnapshot = {
  dayHigh: number;
  dayLow: number;
  rangePositionPct: number;
  buyPct: number;
  sellPct: number;
};

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

const toFiniteNumber = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const resolveMidPrice = (quote: MarketSentimentQuoteSource): number | null => {
  const bid = toFiniteNumber(quote.bid);
  const ask = toFiniteNumber(quote.ask);

  if (bid !== null && ask !== null) {
    return (bid + ask) / 2;
  }

  return bid ?? ask;
};

// Combines the daily range metadata with the latest live Bid so today's
// High and Low stay strictly bid-based without mixing Ask into Bid High.
export function resolveQuoteDayRange(
  quote: MarketSentimentQuoteSource,
  dailyRange?: MarketSentimentDailyRangeSource | null,
): { dayHigh: number; dayLow: number } {
  const baseHigh = toFiniteNumber(dailyRange?.high) ?? toFiniteNumber(quote.high);
  const baseLow = toFiniteNumber(dailyRange?.low) ?? toFiniteNumber(quote.low);
  const bid = toFiniteNumber(quote.bid);

  const highCandidates = [baseHigh, bid].filter(
    (value): value is number => value !== null && value > 0,
  );
  const lowCandidates = [baseLow, bid].filter(
    (value): value is number => value !== null && value > 0,
  );
  const dayHigh = highCandidates.length > 0 ? Math.max(...highCandidates) : 0;
  const dayLow = lowCandidates.length > 0 ? Math.min(...lowCandidates) : Infinity;

  return { dayHigh, dayLow };
}

// Produces the final Buy/Sell percentage breakdown (summing to 100%) from a
// symbol's live quote and optional daily high/low range.
export function calculateMarketSentiment(
  quote: MarketSentimentQuoteSource,
  dailyRange?: MarketSentimentDailyRangeSource | null,
): MarketSentimentSnapshot {
  const { dayHigh, dayLow } = resolveQuoteDayRange(quote, dailyRange);
  const midPrice = resolveMidPrice(quote);
  const range = dayHigh - dayLow;
  const rangePositionPct =
    midPrice === null || !Number.isFinite(dayLow) || range <= 0
      ? 50
      : clampPercent(((midPrice - dayLow) / range) * 100);

  const buyPct = Math.round(rangePositionPct);

  return {
    dayHigh,
    dayLow,
    rangePositionPct,
    buyPct,
    sellPct: 100 - buyPct,
  };
}
