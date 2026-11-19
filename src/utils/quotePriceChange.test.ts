/**
 * ============================================================================
 * FILE: src/utils/quotePriceChange.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `hasQuotePriceChange` from `quotePriceChange.ts` to verify
 * that the live quote pipeline accurately detects when a symbol's price has
 * changed (first quote, bid change, ask change, or collapsed intra-frame
 * `bidHigh`/`bidLow` wick excursion) and ignores duplicate ticks where nothing
 * price-related changed.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the quote price change comparator under test.
import { hasQuotePriceChange } from './quotePriceChange.ts';

// Test 1: Verify the very first quote snapshot (`previous === undefined`) always counts as a change.
test('hasQuotePriceChange treats the first quote as a price change', () => {
  assert.equal(hasQuotePriceChange(undefined, { bid: 1.17121, ask: 1.17141 }), true);
});

// Test 2: Verify an identical bid/ask snapshot with flat intra-frame wicks returns `false`.
test('hasQuotePriceChange ignores duplicate quote snapshots', () => {
  assert.equal(
    hasQuotePriceChange(
      { bid: 1.17121, ask: 1.17141 },
      { bid: 1.17121, ask: 1.17141, bidHigh: 1.17121, bidLow: 1.17121 },
    ),
    false,
  );
});

// Test 3: Verify changes in `bid`, `ask`, or an intra-frame `bidHigh` excursion return `true`.
test('hasQuotePriceChange detects bid, ask, and collapsed intra-frame wick changes', () => {
  assert.equal(hasQuotePriceChange({ bid: 1.17121, ask: 1.17141 }, { bid: 1.17122, ask: 1.17141 }), true);
  assert.equal(hasQuotePriceChange({ bid: 1.17121, ask: 1.17141 }, { bid: 1.17121, ask: 1.17142 }), true);
  assert.equal(
    hasQuotePriceChange(
      { bid: 1.17121, ask: 1.17141 },
      { bid: 1.17121, ask: 1.17141, bidHigh: 1.17125, bidLow: 1.17121 },
    ),
    true,
  );
});
