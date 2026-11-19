// ============================================================================
// FILE: src/domain/candles/rendering/customCandlestickSeries.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit test for custom candlestick transparency (opacity) resolution so
//   missing, non-numeric, or out-of-range inputs always fall back to a valid
//   opacity between 0 (invisible) and 1 (fully opaque).
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveRTX5CustomCandleOpacity } from './customCandleOpacity';

// Check that missing or non-finite opacity values default to 1 and valid numbers clamp to 0..1
test('custom candle opacity defaults safely and clamps finite values', () => {
  assert.equal(resolveRTX5CustomCandleOpacity(undefined), 1);
  assert.equal(resolveRTX5CustomCandleOpacity(null), 1);
  assert.equal(resolveRTX5CustomCandleOpacity(Number.NaN), 1);
  assert.equal(resolveRTX5CustomCandleOpacity(Number.POSITIVE_INFINITY), 1);
  assert.equal(resolveRTX5CustomCandleOpacity(-0.2), 0);
  assert.equal(resolveRTX5CustomCandleOpacity(0.72), 0.72);
  assert.equal(resolveRTX5CustomCandleOpacity(1.2), 1);
});
