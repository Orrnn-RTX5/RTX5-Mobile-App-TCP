// =============================================================================
// FILE: chartContextScopedCandles.ts
//
// What this file does:
// Chooses which candles the chart draws right after the user switches symbol or timeframe. The
// chart screen stays mounted and keeps a saved copy of candles as a fallback. That copy is used
// only if it belongs to the exact same symbol and timeframe (the "context"). Otherwise the chart
// starts empty, so it never shows old prices for a new symbol.
//
// Main piece: resolveContextScopedChartCandles. Used by the chart screen on the phone.
// =============================================================================

// The type of one candle (one price bar with open, high, low and close).
import type { Candle } from '../../domain/candles/core/candleTypes';

/**
 * Saved candles plus the key of the symbol and timeframe they belong to.
 */
export type ContextScopedChartCandles = Readonly<{
  contextKey: string;
  candles: readonly Candle[];
}>;

/**
 * A retained chart surface may outlive several symbol/timeframe selections.
 * Only reuse its fallback candles when they were captured for the exact active
 * market-data context; otherwise the new context must begin empty.
 */
export const resolveContextScopedChartCandles = (
  activeContextKey: string,
  canonicalCandles: readonly Candle[],
  retained: ContextScopedChartCandles,
): readonly Candle[] => {
  // The main candle store already has candles for the current choice: always use them.
  if (canonicalCandles.length > 0) {
    return canonicalCandles;
  }

  // Otherwise use the saved copy only when it is for the same symbol and timeframe, else nothing.
  return retained.contextKey === activeContextKey ? retained.candles : [];
};
