// ============================================================================
// FILE: src/features/trade/orderTicketBackendValues.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for formatting the required margin (collateral needed to open
//   a trade) on the Order Ticket. Ensures missing or invalid backend figures
//   show a placeholder ("--") instead of a guessed number, and valid backend
//   margins render with full unrounded precision and exact account currency.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { orderTicketMarginDisplay } from './orderTicketBackendValues';

// Check that missing, non-finite, negative margins or missing currency always display "--"
test('margin never invents a value or currency while backend data is missing', () => {
  for (const value of [undefined, null, NaN, Infinity, -1]) assert.equal(orderTicketMarginDisplay(value, 'USD'), '--');
  assert.equal(orderTicketMarginDisplay(8.16, undefined), '--');
});

// Check that valid USD and non-USD backend margins render immediately without rounding away decimals
test('the first backend margin replaces loading immediately without rounding the amount', () => {
  assert.equal(orderTicketMarginDisplay(undefined, 'USD'), '--');
  assert.equal(orderTicketMarginDisplay(8.16345678, 'USD'), '-$8.16345678');
  assert.equal(orderTicketMarginDisplay(0, 'USD'), '-$0');
  assert.equal(orderTicketMarginDisplay(12.3456, 'EUR'), '-12.3456 EUR');
});
