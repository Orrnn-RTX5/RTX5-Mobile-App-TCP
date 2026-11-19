// =============================================================================
// FILE: calculatorInput.test.ts
//
// Tests for calculatorInput.ts, the logic behind the plus and minus buttons in the trade
// calculator on the chart (price and volume fields). How it checks: it runs the real functions
// with sample text and numbers and compares the text that would be put back in the field. Rules
// protected here:
// - the price step comes from the broker's tick size, then the point size, then the number of
//   digits;
// - pressing plus or minus moves by one step, keeps the right number of decimals and never goes
//   below the minimum or above the maximum;
// - text that is not a clean number gives no result, so a half-typed value is never sent.
// =============================================================================

// Test tools and the two functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCalculatorPriceStep, stepCalculatorInput } from './calculatorInput';

// Tick size wins over point; point is used when there is no tick size; with only "5 digits" the
// step is 0.00001; with no information there is no step.
test('calculator price buttons follow broker tick size and supported precision', () => {
  assert.equal(resolveCalculatorPriceStep({ tickSize: 0.25, point: 0.01, digits: 2 }), 0.25);
  assert.equal(resolveCalculatorPriceStep({ point: 0.001 }), 0.001);
  assert.equal(resolveCalculatorPriceStep({ digits: 5 }), 0.00001);
  assert.equal(resolveCalculatorPriceStep(undefined), undefined);

  // An empty field starts from the fallback price (2300.5) and adds one step.
  assert.equal(stepCalculatorInput('', 1, 0.25, 2300.5), '2300.75');

  // A comma is accepted as the decimal mark, and the five decimals are kept.
  assert.equal(stepCalculatorInput('1,25000', -1, 0.00001), '1.24999');

  // Adding 0.1 gives exactly 0.2, without floating point noise.
  assert.equal(stepCalculatorInput('0.1', 1, 0.1), '0.2');

  // Going down from the smallest step stops at that step and does not reach zero.
  assert.equal(stepCalculatorInput('0.01', -1, 0.01), '0.01');
});

// Volume (trade size in lots) must stay inside the broker's minimum and maximum.
test('volume buttons respect min/max limits and malformed input is not sent as a partial number', () => {
  // Already at the minimum: minus keeps the minimum. At the maximum (1): plus keeps 1.000.
  assert.equal(stepCalculatorInput('0.001', -1, 0.001, undefined, 0.001, 1), '0.001');
  assert.equal(stepCalculatorInput('1', 1, 0.001, undefined, 0.001, 1), '1.000');

  // Text with letters, "Infinity", or a missing step gives no result.
  assert.equal(stepCalculatorInput('1.25oops', 1, 0.01, 2), undefined);
  assert.equal(stepCalculatorInput('Infinity', 1, 0.01), undefined);
  assert.equal(stepCalculatorInput('', 1, undefined, 2), undefined);
});
