// =============================================================================
// FILE: src/features/trade/priceDrag.ts
//
// WHAT THIS FILE DOES (in simple words):
// Pure math helper for vertical touch-dragging on a price stepper/handle:
// converts pixels dragged up or down (`deltaY`, 8 px per tick) into an exact
// tick-aligned price clamped safely between optional `min`/`max` bounds and
// always kept above zero.
// =============================================================================

// Number of vertical pixels a finger must travel to change the price by 1 broker tick.
export const PRICE_DRAG_PIXELS_PER_TICK = 8;

// Converts a vertical drag offset (`deltaY`, negative = upward) into a clamped, tick-snapped price.
/** Vertical movement changes a draft in exact broker ticks, never below zero. */
export function priceAfterVerticalDrag(start: number, deltaY: number, step: number, decimals: number, min?: number, max?: number): number {
  if (!Number.isFinite(start) || !Number.isFinite(deltaY) || !Number.isFinite(step) || step <= 0) return start;
  const digits = Number.isInteger(decimals) ? Math.max(0, Math.min(10, decimals)) : 8;

  // Dragging upward produces negative `deltaY`, which corresponds to adding positive ticks.
  const ticks = Math.trunc(-deltaY / PRICE_DRAG_PIXELS_PER_TICK);
  if (!ticks) return start;

  // Compute inclusive integer tick bounds so the result never drops to zero or exits [min, max].
  const minimumTick = Math.max(1, Math.ceil((Number.isFinite(min) ? min! : step) / step - 1e-8));
  const maximumTick = Number.isFinite(max) ? Math.floor(max! / step + 1e-8) : Infinity;
  if (maximumTick < minimumTick) return start;
  const nextTick = Math.min(maximumTick, Math.max(minimumTick, Math.round(start / step) + ticks));
  const next = Number((nextTick * step).toFixed(digits));

  return Number.isFinite(next) && next > 0 ? next : start;
}
