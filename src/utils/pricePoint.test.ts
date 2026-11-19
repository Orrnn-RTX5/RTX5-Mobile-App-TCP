/**
 * ============================================================================
 * FILE: src/utils/pricePoint.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests the helpers in `pricePoint.ts` (`derivePointFromDigits`,
 * `resolveTradePositionPointValue`, and `formatPointSize`) to ensure that
 * instrument point sizes (e.g., `0.00001` for 5-digit FX pairs) are derived and
 * formatted accurately from authoritative broker metadata or backend digits,
 * and never guessed from unverified client-side digits.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the point size derivation, resolution, and formatting functions under test.
import { derivePointFromDigits, formatPointSize, resolveTradePositionPointValue } from './pricePoint';

// Test 1: Verify `derivePointFromDigits` computes `10^-digits` for valid integers 0..12 and returns `undefined` otherwise.
test('point size follows broker quote precision, including zero and fine digits', () => {
  for (const [digits, point] of [[0, 1], [2, 0.01], [3, 0.001], [5, 0.00001], [12, 1e-12]]) {
    assert.equal(derivePointFromDigits(digits), point);
  }

  for (const digits of [-1, 2.5, 13, NaN, Infinity, undefined]) {
    assert.equal(derivePointFromDigits(digits), undefined);
  }
});

// Test 2: Verify `resolveTradePositionPointValue` prioritizes `instrumentMeta.point`, then `liveQuote.point`, then backend `digits`.
test('position details prefer normalized broker metadata then explicit live point', () => {
  assert.equal(resolveTradePositionPointValue({ instrumentMeta: { point: 0.01 }, liveQuote: { point: 0.25 } }), 0.01);
  assert.equal(resolveTradePositionPointValue({ instrumentMeta: { point: NaN }, liveQuote: { point: 0.001 } }), 0.001);
  assert.equal(resolveTradePositionPointValue({ liveQuote: { digits: 5, digitsSource: 'backend' } }), 0.00001);
});

// Test 3: Verify `resolveTradePositionPointValue` returns `undefined` when point is missing/non-positive and digits are not from `'backend'`.
test('missing data never invents point size from a tick or estimated digits', () => {
  assert.equal(resolveTradePositionPointValue({}), undefined);
  assert.equal(resolveTradePositionPointValue({ liveQuote: { digits: 5 } }), undefined);
  assert.equal(resolveTradePositionPointValue({ liveQuote: { point: -0.01, digits: 5 } }), undefined);
});

// Test 4: Verify `formatPointSize` formats small decimals without scientific notation (`1e-12` -> `'0.000000000001'`) and returns `'--'` when unknown.
test('point sizes retain small decimal precision and unknown values stay unknown', () => {
  assert.equal(formatPointSize(0.00001), '0.00001');
  assert.equal(formatPointSize(0.001), '0.001');
  assert.equal(formatPointSize(0.25), '0.25');
  assert.equal(formatPointSize(1e-12), '0.000000000001');
  assert.equal(formatPointSize(1), '1');
  assert.equal(formatPointSize(undefined), '--');
  assert.equal(formatPointSize(0), '--');
});
