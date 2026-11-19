// =============================================================================
// FILE: chartPendingEntryPrice.test.ts
//
// Tests for the function that picks the starting entry price of a new pending order drawn on the
// chart. A pending order is an order that waits until the price reaches a chosen level. The
// starting level is the middle of the price range the user can currently see, rounded to the
// instrument's price step. How it checks: it runs the real function with sample visible price
// ranges and rounding functions and compares the price it returns (or null when it cannot decide).
// =============================================================================

// Test tools and the function under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveVisiblePendingEntryPrice } from './ChartScreen.constants';

// Helper: round to 5 decimals, like most currency pair prices.
const roundForexPrice = (value: number) => Number(value.toFixed(5));

// The start price is the middle of the visible range, whichever end is given first.
test('pending entry starts at the visible plot midpoint regardless of range direction', () => {
  const from = 1.12212;
  const to = 1.12366;
  assert.equal(resolveVisiblePendingEntryPrice({ from, to }, roundForexPrice), 1.12289);
  assert.equal(resolveVisiblePendingEntryPrice({ from: to, to: from }, roundForexPrice), 1.12289);
});

// When the user moves or zooms the chart, the visible range changes and so does the middle.
test('pending entry follows the current viewport when the chart is moved or rescaled', () => {
  assert.equal(
    resolveVisiblePendingEntryPrice({ from: 1.12212, to: 1.12366 }, roundForexPrice),
    1.12289,
  );

  assert.equal(
    resolveVisiblePendingEntryPrice({ from: 1.125, to: 1.127 }, roundForexPrice),
    1.126,
  );
});

// The rounding of the instrument is used: here prices move in steps of 0.25.
test('pending entry uses the instrument rounding function for the visible midpoint', () => {
  const roundToQuarter = (value: number) => Math.round(value / 0.25) * 0.25;
  assert.equal(
    resolveVisiblePendingEntryPrice({ from: 2401.1, to: 2402.2 }, roundToQuarter),
    2401.75,
  );
});

// When the visible range is missing or not usable, the function returns nothing, so the app can
// use its other default (based on the live bid/ask).
test('missing or unusable viewport geometry leaves quote-based defaults available', () => {
  // Bad ranges: no range, a range with no height, a range that is not a real number, and ranges
  // with zero or negative prices.
  for (const range of [
    null,
    undefined,
    { from: 1, to: 1 },
    { from: NaN, to: 2 },
    { from: 1, to: Infinity },
    { from: -2, to: -1 },
    { from: -1, to: 1 },
  ]) {
    assert.equal(resolveVisiblePendingEntryPrice(range, roundForexPrice), null);
  }

  // A rounding function that gives a bad price or zero also leads to no result.
  assert.equal(resolveVisiblePendingEntryPrice({ from: 1, to: 2 }, () => NaN), null);
  assert.equal(resolveVisiblePendingEntryPrice({ from: 1, to: 2 }, () => 0), null);
});
