// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/tickHelpers.ts
//
// WHAT THIS FILE DOES (in simple words):
// Pure math and validation helpers for the live Order Tick Execution Graph:
// validates incoming Bid/Ask ticks, maintains a fixed-size rolling history,
// clamps badge coordinates, and estimates a sensible minimum tick step when a
// symbol's market prices are flat.
// =============================================================================

/**
 * Pure helpers for tick-trace processing. No React dependencies — easy to
 * unit-test and reuse from the live hook.
 */
import type { TickPoint } from './types';

// Restricts `value` to stay between `min` and `max` (inclusive).
export const clampValue = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

// Rounds a numeric price to `priceDecimals` decimal places.
export const roundToDecimals = (value: number, priceDecimals: number) =>
  Number(value.toFixed(Math.max(0, priceDecimals)));

// Type guard confirming an unknown value is a usable finite JavaScript number.
export const isFiniteTickValue = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

// Type guard ensuring a tick has finite positive Bid/Ask prices with Ask >= Bid.
export const isValidTickPoint = (tick: TickPoint | null | undefined): tick is TickPoint =>
  Boolean(
    tick
      && isFiniteTickValue(tick.time)
      && isFiniteTickValue(tick.bid)
      && isFiniteTickValue(tick.ask)
      && tick.bid > 0
      && tick.ask > 0
      && tick.ask >= tick.bid,
  );

// Appends a new tick and trims oldest entries so the buffer never exceeds `maxTicks`.
export const appendTick = (ticks: TickPoint[], nextTick: TickPoint, maxTicks: number) => {
  const nextTicks = [...ticks, nextTick];
  return nextTicks.length > maxTicks ? nextTicks.slice(nextTicks.length - maxTicks) : nextTicks;
};

// Seeds a fresh tick history array with the first observed valid tick (never fabricates fake ticks).
export const createInitialTickHistory = (
  latestTick: TickPoint,
  _priceDecimals: number,
  _maxTicks: number,
): TickPoint[] => {
  if (!isValidTickPoint(latestTick)) {
    return [];
  }

  return [latestTick];
};

// Finds the smallest positive price difference across observed ticks (at least 10^-priceDecimals).
export const resolveFallbackTickSize = (ticks: TickPoint[], priceDecimals: number) => {
  const fallbackPoint = Math.pow(10, -Math.max(0, priceDecimals || 0));
  const values: number[] = [];
  for (let i = 0; i < ticks.length; i += 1) {
    const tick = ticks[i];
    if (Number.isFinite(tick.bid)) values.push(tick.bid);
    if (Number.isFinite(tick.ask)) values.push(tick.ask);
  }
  if (values.length < 2) {
    return fallbackPoint;
  }
  values.sort((left, right) => left - right);

  let minDiff = Number.POSITIVE_INFINITY;
  for (let index = 1; index < values.length; index += 1) {
    const diff = values[index] - values[index - 1];
    if (diff > 0 && diff < minDiff) {
      minDiff = diff;
    }
  }

  return Number.isFinite(minDiff) ? Math.max(fallbackPoint, minDiff) : fallbackPoint;
};

// Standard MT5 / TradingView price-scale step multipliers (1, 2, 2.5, 5 × 10^n).
const NICE_STEP_MULTIPLIERS = [1, 2, 2.5, 5, 10] as const;

// Rounds a raw price interval up to the next clean decimal scale step (1 / 2 / 2.5 / 5 × 10^n).
export const resolveNicePriceStep = (rawStep: number, minStep: number): number => {
  const safeMin = Number.isFinite(minStep) && minStep > 0 ? minStep : 0.00001;
  const target = Math.max(Number.isFinite(rawStep) ? rawStep : 0, safeMin);
  const exponent = Math.floor(Math.log10(target));
  const magnitude = Math.pow(10, exponent);
  const normalized = target / magnitude;

  for (let i = 0; i < NICE_STEP_MULTIPLIERS.length; i += 1) {
    if (normalized <= NICE_STEP_MULTIPLIERS[i] + 1e-9) {
      return Math.max(safeMin, NICE_STEP_MULTIPLIERS[i] * magnitude);
    }
  }

  return Math.max(safeMin, 10 * magnitude);
};

// Computes clean, vertically centered Y-axis bounds across the full visual grid
// (`bottomGuidePriceLevel` up to `chartMax`) so the live trace fills the canvas
// cleanly without leaving dead empty bands at the bottom.
export const resolveTickPriceBoundsFromRange = (
  minPrice: number,
  maxPrice: number,
  hasTicks: boolean,
  priceDecimals: number,
  labelCount: number,
  fallbackTickSize: number,
): { chartMin: number; chartMax: number } => {
  const safeDecimals = Number.isInteger(priceDecimals) && priceDecimals >= 0 && priceDecimals <= 10
    ? priceDecimals
    : 5;
  const priceIntervals = Math.max(labelCount - 1, 1);
  const totalVisualIntervals = Math.max(labelCount, 1);
  const pointSize = Math.pow(10, -safeDecimals);

  if (!hasTicks) {
    return {
      chartMin: 0,
      chartMax: roundToDecimals(fallbackTickSize * priceIntervals, safeDecimals),
    };
  }

  const rawSpan = Math.max(0, maxPrice - minPrice);
  const pricePadding = Math.max(rawSpan * 0.12, fallbackTickSize * 1.2);
  const paddedSpan = rawSpan + pricePadding * 2;
  const midPrice = (minPrice + maxPrice) / 2;

  const tryCenteredBounds = (step: number): { chartMin: number; chartMax: number } | null => {
    const visualSpan = step * totalVisualIntervals;
    const edgeMargin = step * 0.16;
    const desiredBottom = midPrice - visualSpan / 2;
    const candidates = [
      roundToDecimals(Math.round(desiredBottom / step) * step, safeDecimals),
      roundToDecimals(Math.floor(desiredBottom / step) * step, safeDecimals),
      roundToDecimals(Math.ceil(desiredBottom / step) * step, safeDecimals),
    ].sort((a, b) => Math.abs(a - desiredBottom) - Math.abs(b - desiredBottom));

    for (let i = 0; i < candidates.length; i += 1) {
      const bottom = candidates[i];
      const top = roundToDecimals(bottom + visualSpan, safeDecimals);
      if (bottom <= minPrice - edgeMargin + 1e-9 && top >= maxPrice + edgeMargin - 1e-9) {
        const chartMin = roundToDecimals(bottom + step, safeDecimals);
        const chartMax = roundToDecimals(chartMin + step * priceIntervals, safeDecimals);
        if (chartMax > chartMin) {
          return { chartMin, chartMax };
        }
      }
    }

    return null;
  };

  let step = resolveNicePriceStep(paddedSpan / totalVisualIntervals, pointSize);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const bounds = tryCenteredBounds(step);
    if (bounds) {
      return bounds;
    }
    step = resolveNicePriceStep(step * 1.05, pointSize);
  }

  const fallbackBottom = roundToDecimals(
    Math.floor((minPrice - step * 0.25) / step) * step,
    safeDecimals,
  );
  const fallbackMin = roundToDecimals(fallbackBottom + step, safeDecimals);
  const fallbackMax = roundToDecimals(fallbackMin + step * priceIntervals, safeDecimals);

  return {
    chartMin: fallbackMin,
    chartMax: fallbackMax > fallbackMin
      ? fallbackMax
      : roundToDecimals(fallbackMin + Math.max(pointSize, fallbackTickSize) * priceIntervals, safeDecimals),
  };
};

export const resolveTickPriceBounds = (
  ticks: TickPoint[],
  priceDecimals: number,
  labelCount: number,
  fallbackTickSize: number,
): { chartMin: number; chartMax: number } => {
  if (ticks.length === 0) {
    return resolveTickPriceBoundsFromRange(0, 0, false, priceDecimals, labelCount, fallbackTickSize);
  }
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < ticks.length; i += 1) {
    const tick = ticks[i];
    if (tick.bid < minPrice) minPrice = tick.bid;
    if (tick.ask > maxPrice) maxPrice = tick.ask;
  }
  return resolveTickPriceBoundsFromRange(minPrice, maxPrice, true, priceDecimals, labelCount, fallbackTickSize);
};
