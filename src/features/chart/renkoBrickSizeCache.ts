// =============================================================================
// FILE: renkoBrickSizeCache.ts
//
// Remembers the Renko brick size for each symbol and timeframe while the app runs. Renko is a
// chart type made of equal-size "bricks" instead of time candles. A new brick is drawn only when
// the price moves by one brick size. The brick size is worked out from ATR (Average True Range,
// the typical size of a candle's move) over recent candles. If the size was worked out again on
// every update, the bricks would jump around. So the first good ATR size is stored and reused by
// the main chart and all small chart previews. The store is only in memory (not saved): after an
// app restart the size is worked out again from fresh candles. It keeps at most 64 entries and
// drops the least recently used one. Used by ChartScreen (native and web) and LiveChartPreview
// (native and web).
// =============================================================================

// Renko helpers: the default ATR period, the brick size calculation and the candle type it uses.
import {
  DEFAULT_RENKO_ATR_PERIOD,
  resolveRenkoBrickSizeDetails,
  type RenkoSourceCandle,
} from '../../domain/candles/renko';

// The most brick sizes kept at once.
const MAX_STABLE_RENKO_SIZE_ENTRIES = 64;

// The stored brick sizes, by key. A Map remembers the order in which keys were added.
// Intentionally runtime-only: restart recomputes the derived ATR grid from
// canonical candles instead of persisting potentially stale synthetic state.
const stableRenkoBrickSizes = new Map<string, number>();

// What is needed: the broker/session scope, symbol, timeframe, number of decimals shown, the
// smallest price step, and the candles to measure.
type ResolveStableRenkoBrickSizeInput = Readonly<{
  scopeKey: string;
  symbol: string;
  timeframe: string;
  displayDecimals: number;
  minimumPriceIncrement: number;
  candles: readonly RenkoSourceCandle[];
}>;

// Builds the lookup key from the scope, symbol, timeframe (both upper case), decimals and the
// smallest price step. Candles are not part of the key.
const buildStableRenkoBrickSizeKey = ({
  scopeKey,
  symbol,
  timeframe,
  displayDecimals,
  minimumPriceIncrement,
}: Omit<ResolveStableRenkoBrickSizeInput, 'candles'>): string => [
  // Broker/session scope prevents one account's price grid from leaking into
  // another account that happens to expose the same symbol name.
  scopeKey || 'no-session',
  symbol.trim().toUpperCase(),
  timeframe.trim().toUpperCase(),
  displayDecimals,
  minimumPriceIncrement,
].join(':');

// Returns the Renko brick size for this chart. A stored size is reused; otherwise a new one is
// worked out, and stored only when it is a real ATR size.
/**
 * Shares one session-scoped ATR grid across the main chart and every preview.
 * Flat/short fallback sizes are deliberately not retained: the first real
 * completed range must be allowed to replace them when trading resumes.
 */
export const resolveStableRenkoBrickSize = (
  input: ResolveStableRenkoBrickSizeInput,
): number => {
  // Look for a stored size.
  const key = buildStableRenkoBrickSizeKey(input);
  const cached = stableRenkoBrickSizes.get(key);

  // A good stored size exists: use it.
  if (typeof cached === 'number' && Number.isFinite(cached) && cached > 0) {
    // Promote the entry so the bounded map behaves as a tiny LRU cache.
    stableRenkoBrickSizes.delete(key);
    stableRenkoBrickSizes.set(key, cached);
    return cached;
  }

  // No stored size: work it out from the candles.
  const resolution = resolveRenkoBrickSizeDetails(input.candles, {
    minimumPriceIncrement: input.minimumPriceIncrement,
  });

  // Store it only when there were more candles than the ATR period and the size really came from
  // ATR (not from a fallback used when there is too little or flat data).
  if (
    input.candles.length > DEFAULT_RENKO_ATR_PERIOD
    && resolution.source === 'atr'
    && Number.isFinite(resolution.brickSize)
    && resolution.brickSize > 0
  ) {
    stableRenkoBrickSizes.set(key, resolution.brickSize);

    // Too many stored sizes: remove the oldest ones (the first keys in the Map).
    while (stableRenkoBrickSizes.size > MAX_STABLE_RENKO_SIZE_ENTRIES) {
      const oldestKey = stableRenkoBrickSizes.keys().next().value;
      if (typeof oldestKey !== 'string') break;
      stableRenkoBrickSizes.delete(oldestKey);
    }
  }

  // Return the new size (stored or not).
  return resolution.brickSize;
};
