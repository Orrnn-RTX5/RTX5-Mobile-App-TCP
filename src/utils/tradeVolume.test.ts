// ============================================================================
// FILE: src/utils/tradeVolume.test.ts
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Unit tests for `isValidTradeVolume` in `src/utils/tradeVolume.ts`, verifying
//   that lot sizes are accepted only when they fall within `[minVolume, maxVolume]`
//   and align with `stepVolume` (even in the presence of IEEE-754 floating-point
//   noise).
//
// UI / RUNTIME SCOPE NOTE:
//   This is a Node.js unit test file (`node:test`) and does NOT directly work
//   on or render any UI components.
// ============================================================================

// Built-in Node test runner.
import { test } from 'node:test';

// Strict assertion helpers.
import assert from 'node:assert/strict';

// Import the lot-size validation helper under test.
import { isValidTradeVolume, sanitizeTradeVolumeDraft } from './tradeVolume';

// Standard MT5-style symbol volume constraints (min 0.01 lot, max 100 lots, step 0.01 lot).
const BOUNDS = { minVolume: 0.01, maxVolume: 100, stepVolume: 0.01 };

// Verify that valid numbers and numeric strings that are exact multiples of 0.01 within [0.01, 100] pass.
test('isValidTradeVolume accepts in-range step multiples', () => {
  // Minimum boundary lot size (0.01) is valid.
  assert.equal(isValidTradeVolume(0.01, BOUNDS), true);

  // 0.10 lot is a valid multiple of 0.01.
  assert.equal(isValidTradeVolume(0.1, BOUNDS), true);

  // 0.08 lot is a valid multiple of 0.01.
  assert.equal(isValidTradeVolume(0.08, BOUNDS), true);

  // Whole-number lot size (5.00) is valid.
  assert.equal(isValidTradeVolume(5, BOUNDS), true);

  // Numeric string ('0.50') from a text input is parsed and accepted.
  assert.equal(isValidTradeVolume('0.50', BOUNDS), true);

  // Maximum boundary lot size (100) is valid.
  assert.equal(isValidTradeVolume(100, BOUNDS), true);
});

// Verify that fractional lots that do not align with the 0.01 step size are rejected.
test('isValidTradeVolume rejects non-step values (MT5 flags these)', () => {
  // 0.075 is halfway between 0.07 and 0.08 -> invalid for 0.01 step.
  assert.equal(isValidTradeVolume(0.075, BOUNDS), false);

  // 0.005 is both below minVolume and off-step -> invalid.
  assert.equal(isValidTradeVolume(0.005, BOUNDS), false);

  // 0.123 has a thousandths digit not divisible by 0.01 -> invalid.
  assert.equal(isValidTradeVolume(0.123, BOUNDS), false);
});

// Verify that out-of-range numbers and non-numeric values are rejected.
test('isValidTradeVolume rejects out-of-range and non-numeric input', () => {
  // Zero is below `minVolume` (0.01).
  assert.equal(isValidTradeVolume(0, BOUNDS), false); // below min

  // 200 exceeds `maxVolume` (100).
  assert.equal(isValidTradeVolume(200, BOUNDS), false); // above max

  // Empty string from a cleared input box is invalid.
  assert.equal(isValidTradeVolume('', BOUNDS), false);

  // Alphabetic text is invalid.
  assert.equal(isValidTradeVolume('abc', BOUNDS), false);

  // `null` is invalid.
  assert.equal(isValidTradeVolume(null, BOUNDS), false);
});

// Verify that values known to suffer from binary floating-point representation imprecision still pass.
test('isValidTradeVolume tolerates floating-point step math', () => {
  // 0.01 + 6*0.01 = 0.07 with FP noise (`(0.07 - 0.01) / 0.01 = 6.000000000000001`) must still read as valid.
  assert.equal(isValidTradeVolume(0.07, BOUNDS), true);

  // `(0.29 - 0.01) / 0.01 = 28.000000000000004` in IEEE-754 float math must still read as valid.
  assert.equal(isValidTradeVolume(0.29, BOUNDS), true);
});

// Verify live numeric keypad sanitization normalizes decimal commas, supports grouped thousands, and truncates past a second separator.
test('sanitizeTradeVolumeDraft normalizes decimal commas, grouped thousands, and duplicate separators', () => {
  assert.equal(sanitizeTradeVolumeDraft('0,5'), '0.5');
  assert.equal(sanitizeTradeVolumeDraft('1,25'), '1.25');
  assert.equal(sanitizeTradeVolumeDraft('1,234.56'), '1234.56');
  assert.equal(sanitizeTradeVolumeDraft('1.234,56'), '1234.56');
  assert.equal(sanitizeTradeVolumeDraft('0,5.2'), '0.5');
  assert.equal(sanitizeTradeVolumeDraft('0,5,3'), '0.5');
  assert.equal(sanitizeTradeVolumeDraft('1.2.3'), '1.2');
  assert.equal(sanitizeTradeVolumeDraft('0.30'), '0.30');
  assert.equal(sanitizeTradeVolumeDraft('abc1.50xyz'), '1.50');
  assert.equal(sanitizeTradeVolumeDraft('.'), '.');
});
