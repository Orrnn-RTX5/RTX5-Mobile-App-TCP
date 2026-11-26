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
