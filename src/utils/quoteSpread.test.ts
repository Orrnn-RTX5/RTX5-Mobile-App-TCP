/**
 * ============================================================================
 * FILE: src/utils/quoteSpread.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `resolveQuoteDisplayDigits` and `calculateQuoteSpreadPoints`
 * from `quoteSpread.ts` to verify that Market Watch spread points (`(ask - bid) * 10^digits`)
 * match the exact rounded bid/ask prices displayed in the Quotes UI and reject
 * crossed (`ask < bid`) or incomplete quotes.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the display digits resolver and spread point calculator under test.
import { calculateQuoteSpreadPoints, resolveQuoteDisplayDigits } from './quoteSpread.ts';

// Test 1: Verify `resolveQuoteDisplayDigits` resolves digits from explicit digits, point size, or symbol conventions (5 for EURUSD, 3 for JPY pairs).
test('EURUSD feed without digits uses forex point precision', () => {
  const digits = resolveQuoteDisplayDigits('EURUSD', 1.13736);
  assert.equal(digits, 5);
  assert.equal(calculateQuoteSpreadPoints(1.13736, 1.13751, digits), 15);
  assert.equal(resolveQuoteDisplayDigits('USDJPY.c', 151.123), 3);
  assert.equal(resolveQuoteDisplayDigits('EURUSD', 1.13736, undefined, 0.00001), 5);
  assert.equal(resolveQuoteDisplayDigits('EURUSD', 1.13736, 4), 4);
});

// Test 2: Verify `calculateQuoteSpreadPoints` converts `(ask - bid)` into integer display points at the given `digits`.
test('calculateQuoteSpreadPoints uses displayed bid ask precision', () => {
  assert.equal(calculateQuoteSpreadPoints(1.16345, 1.16365, 5), 20);
  assert.equal(calculateQuoteSpreadPoints(4475.11, 4475.34, 2), 23);
  assert.equal(calculateQuoteSpreadPoints(62257.56, 62287.23, 2), 2967);
});

// Test 3: Verify `calculateQuoteSpreadPoints` rounds both bid and ask to `digits` first so the spread matches what the user sees on screen.
test('calculateQuoteSpreadPoints rounds bid ask before comparing spread', () => {
  assert.equal(calculateQuoteSpreadPoints(1.163451, 1.163649, 5), 20);
  assert.equal(calculateQuoteSpreadPoints(4475.114, 4475.336, 2), 23);
});

// Test 4: Verify missing bid/ask/digits or crossed quotes (`ask < bid`) return `undefined`.
test('calculateQuoteSpreadPoints rejects unusable quote inputs', () => {
  assert.equal(calculateQuoteSpreadPoints(undefined, 1.2, 5), undefined);
  assert.equal(calculateQuoteSpreadPoints(1.2, 1.1, 5), undefined);
  assert.equal(calculateQuoteSpreadPoints(1.1, 1.2, undefined), undefined);
});
