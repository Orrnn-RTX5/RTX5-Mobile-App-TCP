// =============================================================================
// FILE: src/domain/candles/series/priceCoherence.ts
//
// WHAT THIS FILE DOES (in simple words):
// Detects and filters out wildly inconsistent prices ("bad ticks", giant fake
// wicks, or candles from a mismatched price scale/feed) before they ruin the
// chart's Y-axis scale.
//
// HOW IT WORKS:
// - Compares a price against a candle's High-Low range using two tolerances:
//   up to 10x the candle's range OR a small percentage of the price (2% across
//   live/history sources; 20% for internal outliers and series regimes).
// - `filterCandlesByPriceContinuity` splits a series wherever consecutive bars
//   jump to an incoherent price regime and keeps the segments coherent with the
//   most recent data.
// - `filterIsolatedPriceOutliers` removes short glitches (up to 5 consecutive
//   bad bars) when price immediately returns to the surrounding level.
//
// WORDS USED:
// - Price coherence / price regime: Whether two prices plausibly belong to the
//   same real market scale (e.g., EURUSD around 1.08 vs. a glitch reading 108.0).
// =============================================================================

import type { Candle } from '../core/candleTypes';
import { getTimeframeSeconds } from '../core/timeframeUtils';

// Tolerance thresholds used to separate real market volatility from broken ticks:
// - Cross-source checks (live vs history) allow up to 10x bar range or 2% of price.
// - Internal candle & series-regime checks allow up to 10x bar range or 20% of price.
// - Two bars are treated as back-to-back ("contiguous") within 1.5x one timeframe interval.
// - Up to 5 consecutive glitch bars can be skipped as an isolated outlier run.
const CROSS_SOURCE_RANGE_MULTIPLE = 10;
const CROSS_SOURCE_RELATIVE_PRICE_TOLERANCE = 0.02;
const INTERNAL_OUTLIER_RANGE_MULTIPLE = 10;
const INTERNAL_OUTLIER_RELATIVE_PRICE_TOLERANCE = 0.2;
const SERIES_REGIME_RANGE_MULTIPLE = 10;
const SERIES_REGIME_RELATIVE_PRICE_TOLERANCE = 0.2;
const CONTIGUOUS_TIME_TOLERANCE_MULTIPLE = 1.5;
const MAX_ISOLATED_OUTLIER_RUN = 5;

// Returns the true highest and lowest price across a candle's Open/High/Low/Close values.
const getBounds = (candle: Pick<Candle, 'open' | 'high' | 'low' | 'close'>) => ({
  high: Math.max(candle.open, candle.high, candle.low, candle.close),
  low: Math.min(candle.open, candle.high, candle.low, candle.close),
});

// Picks a safe non-zero price magnitude (floored at 1) for percentage tolerance math.
const getReferencePrice = (candle: Pick<Candle, 'open' | 'high' | 'low' | 'close'>): number =>
  Math.max(Math.abs(candle.close), Math.abs(candle.open), 1);

// Core check: returns true if `price` sits inside the candle's high-low bounds
// or within the larger of (bar range * rangeMultiple) and (reference price * relative tolerance).
const isPriceCoherentWithCandleTolerance = (
  candle: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
  price: number,
  rangeMultiple: number,
  relativePriceTolerance: number,
): boolean => {
  if (!Number.isFinite(price)) {
    return false;
  }

  const bounds = getBounds(candle);
  if (price >= bounds.low && price <= bounds.high) {
    return true;
  }

  const range = Math.max(0, bounds.high - bounds.low);
  const distance = price < bounds.low ? bounds.low - price : price - bounds.high;
  const toleratedDistance = Math.max(
    range * rangeMultiple,
    getReferencePrice(candle) * relativePriceTolerance,
  );

  return distance <= toleratedDistance;
};

// Checks whether a single price sits within a plausible cross-source tolerance
// of a reference candle (used when merging live ticks/wicks with history).
export const isPriceCoherentWithCandle = (
  candle: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
  price: number,
): boolean => {
  return isPriceCoherentWithCandleTolerance(
    candle,
    price,
    CROSS_SOURCE_RANGE_MULTIPLE,
    CROSS_SOURCE_RELATIVE_PRICE_TOLERANCE,
  );
};

// Checks whether two candles overlap or sit close enough in price to be safely
// merged into the same time bucket.
export const areCandlePricesCoherent = (
  left: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
  right: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
): boolean => {
  const leftBounds = getBounds(left);
  const rightBounds = getBounds(right);

  if (leftBounds.low <= rightBounds.high && rightBounds.low <= leftBounds.high) {
    return true;
  }

  return (
    isPriceCoherentWithCandle(left, right.open) ||
    isPriceCoherentWithCandle(left, right.close) ||
    isPriceCoherentWithCandle(right, left.open) ||
    isPriceCoherentWithCandle(right, left.close)
  );
};

// Broader check (20% tolerance) used across adjacent candles in a series to
// detect sudden price-scale jumps between different feed regimes.
export const areCandlePriceRegimesCoherent = (
  left: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
  right: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
): boolean => {
  const leftBounds = getBounds(left);
  const rightBounds = getBounds(right);

  if (leftBounds.low <= rightBounds.high && rightBounds.low <= leftBounds.high) {
    return true;
  }

  return (
    isPriceCoherentWithCandleTolerance(
      left,
      right.open,
      SERIES_REGIME_RANGE_MULTIPLE,
      SERIES_REGIME_RELATIVE_PRICE_TOLERANCE,
    ) ||
    isPriceCoherentWithCandleTolerance(
      left,
      right.close,
      SERIES_REGIME_RANGE_MULTIPLE,
      SERIES_REGIME_RELATIVE_PRICE_TOLERANCE,
    ) ||
    isPriceCoherentWithCandleTolerance(
      right,
      left.open,
      SERIES_REGIME_RANGE_MULTIPLE,
      SERIES_REGIME_RELATIVE_PRICE_TOLERANCE,
    ) ||
    isPriceCoherentWithCandleTolerance(
      right,
      left.close,
      SERIES_REGIME_RANGE_MULTIPLE,
      SERIES_REGIME_RELATIVE_PRICE_TOLERANCE,
    )
  );
};

// Checks a single candle's own O/H/L/C values to catch malformed bars where one
// extreme (e.g., a corrupted High or Low) sits wildly far from the other three.
export const isCandleInternallyCoherent = (
  candle: Pick<Candle, 'open' | 'high' | 'low' | 'close'>,
): boolean => {
  const values = [candle.open, candle.high, candle.low, candle.close];
  if (!values.every(Number.isFinite)) {
    return false;
  }

  // Sort the 4 OHLC values ascending so sorted[3] is the highest extreme and
  // sorted[0] is the lowest extreme, then test whether either end is a wild spike.
  const sorted = [...values].sort((left, right) => left - right);
  const reference = Math.max(Math.abs(candle.close), Math.abs(candle.open), 1);

  // Check whether the top value sticks out far above the lower three values.
  const lowClusterRange = Math.max(0, sorted[2] - sorted[0]);
  const highOutlierDistance = Math.max(0, sorted[3] - sorted[2]);
  const highOutlierTolerance = Math.max(
    lowClusterRange * INTERNAL_OUTLIER_RANGE_MULTIPLE,
    reference * INTERNAL_OUTLIER_RELATIVE_PRICE_TOLERANCE,
  );

  if (highOutlierDistance > highOutlierTolerance) {
    return false;
  }

  // Check whether the bottom value drops far below the upper three values.
  const highClusterRange = Math.max(0, sorted[3] - sorted[1]);
  const lowOutlierDistance = Math.max(0, sorted[1] - sorted[0]);
  const lowOutlierTolerance = Math.max(
    highClusterRange * INTERNAL_OUTLIER_RANGE_MULTIPLE,
    reference * INTERNAL_OUTLIER_RELATIVE_PRICE_TOLERANCE,
  );

  return lowOutlierDistance <= lowOutlierTolerance;
};

// Estimates the candle interval in seconds by taking the median time gap
// between consecutive bars when the caller did not specify a timeframe string.
const inferExpectedCandleSeconds = (candles: readonly Pick<Candle, 'time'>[]): number | null => {
  const diffs: number[] = [];
  for (let index = 1; index < candles.length; index += 1) {
    const diff = candles[index].time - candles[index - 1].time;
    if (Number.isFinite(diff) && diff > 0) {
      diffs.push(diff);
    }
  }

  if (diffs.length < 2) {
    return null;
  }

  diffs.sort((left, right) => left - right);

  return diffs[Math.floor(diffs.length / 2)];
};

// Checks whether two bars are immediately adjacent in time (within 1.5x one
// bar interval). Large gaps like weekends are not treated as contiguous, so
// legitimate Monday opening price gaps are never discarded as glitches.
const isContiguousCandlePair = (
  left: Pick<Candle, 'time'>,
  right: Pick<Candle, 'time'>,
  expectedSeconds: number | null,
): boolean => {
  const delta = right.time - left.time;
  if (!Number.isFinite(delta) || delta <= 0) {
    return false;
  }

  if (expectedSeconds === null || expectedSeconds <= 0) {
    return false;
  }

  return delta <= expectedSeconds * CONTIGUOUS_TIME_TOLERANCE_MULTIPLE;
};

// Optional chart timeframe hint (for example "M5" or "H1") used to determine expected bar spacing.
export type PriceContinuityOptions = {
  timeframe?: string;
};

// Splits a chronological series at incoherent price-regime breaks and keeps only
// the segments consistent with the newest segment.
export const filterCandlesByPriceContinuity = <TCandle extends Candle>(
  candles: readonly TCandle[],
  options: PriceContinuityOptions = {},
): TCandle[] => {
  if (candles.length <= 1) {
    return [...candles];
  }

  const expectedSeconds = options.timeframe
    ? getTimeframeSeconds(options.timeframe)
    : inferExpectedCandleSeconds(candles);

  // Step 1: Partition the series into contiguous segments wherever two adjacent
  // candles jump abruptly into an incompatible price scale.
  const segments: TCandle[][] = [];
  let currentSegment: TCandle[] = [];

  for (const candle of candles) {
    const previous = currentSegment[currentSegment.length - 1];
    if (
      previous &&
      isContiguousCandlePair(previous, candle, expectedSeconds) &&
      !areCandlePriceRegimesCoherent(previous, candle)
    ) {
      segments.push(currentSegment);
      currentSegment = [candle];
      continue;
    }

    currentSegment.push(candle);
  }

  if (currentSegment.length > 0) {
    segments.push(currentSegment);
  }

  if (segments.length <= 1) {
    return [...candles];
  }

  // Step 2: Anchor on the newest (rightmost) segment and walk backward, keeping
  // only earlier segments whose prices match the newest regime.
  const keptSegments: TCandle[][] = [segments[segments.length - 1]];
  for (let index = segments.length - 2; index >= 0; index -= 1) {
    const candidate = segments[index];
    const candidateTail = candidate[candidate.length - 1];
    const keptHead = keptSegments[0][0];
    if (candidateTail && keptHead && areCandlePriceRegimesCoherent(candidateTail, keptHead)) {
      keptSegments.unshift(candidate);
    }
  }

  return keptSegments.flat();
};

// Strips short isolated bursts of 1-5 glitch candles when price returns to the
// previous coherent regime right afterward.
export const filterIsolatedPriceOutliers = <TCandle extends Candle>(
  candles: readonly TCandle[],
  options: PriceContinuityOptions = {},
): TCandle[] => {
  if (candles.length <= 2) {
    return [...candles];
  }

  const expectedSeconds = options.timeframe
    ? getTimeframeSeconds(options.timeframe)
    : inferExpectedCandleSeconds(candles);

  if (expectedSeconds === null || expectedSeconds <= 0) {
    return [...candles];
  }

  const filtered: TCandle[] = [candles[0]];
  let index = 1;

  // Walk through the series; whenever an adjacent bar suddenly jumps off-scale,
  // peek up to MAX_ISOLATED_OUTLIER_RUN bars ahead to see if price snaps back.
  while (index < candles.length) {
    const previousKept = filtered[filtered.length - 1];
    const current = candles[index];

    if (
      previousKept &&
      isContiguousCandlePair(previousKept, current, expectedSeconds) &&
      !areCandlePriceRegimesCoherent(previousKept, current)
    ) {
      const maxAnchorIndex = Math.min(candles.length - 1, index + MAX_ISOLATED_OUTLIER_RUN);
      let contiguousRun = true;
      let foundAnchor = false;

      // Scan ahead for a coherent "anchor" bar; if found, drop the bad bars between them.
      for (let anchorIndex = index + 1; anchorIndex <= maxAnchorIndex; anchorIndex += 1) {
        const prior = candles[anchorIndex - 1];
        const candidateAnchor = candles[anchorIndex];
        contiguousRun =
          contiguousRun &&
          isContiguousCandlePair(prior, candidateAnchor, expectedSeconds);

        if (!contiguousRun) {
          break;
        }

        if (areCandlePriceRegimesCoherent(previousKept, candidateAnchor)) {
          filtered.push(candidateAnchor);
          index = anchorIndex + 1;
          foundAnchor = true;
          break;
        }
      }

      if (foundAnchor) {
        continue;
      }
    }

    filtered.push(current);
    index += 1;
  }

  return filtered;
};
