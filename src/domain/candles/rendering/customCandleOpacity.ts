// =============================================================================
// FILE: src/domain/candles/rendering/customCandleOpacity.ts
//
// WHAT THIS FILE DOES (in simple words):
// Safely clamps a candle opacity setting to the valid range `0` (invisible) to
// `1` (fully solid). If the input is missing or not a finite number, it falls
// back to `1` so chart candles never accidentally disappear.
// =============================================================================

export const resolveRTX5CustomCandleOpacity = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 1;
