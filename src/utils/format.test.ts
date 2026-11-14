// ============================================================================
// FILE: src/utils/format.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/format.ts`. It verifies `formatPrice` and `fmt`
//   helpers for broker-digit forex quotes, default 2-decimal money values,
//   comma-grouped decimal balances, and clamping of out-of-range decimal counts.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { fmt, formatPrice } from './format.ts';

// Verify `formatPrice` / `fmt.price` honor explicit 5-digit and 3-digit forex precision.
test('formatPrice keeps broker digits for forex quotes', () => {
  assert.equal(formatPrice(1.17121, 5), '1.17121');
  assert.equal(fmt.price(159.608, 3), '159.608');
});

// Verify `formatPrice` defaults to 2 decimal places when `decimals` is omitted.
test('formatPrice keeps the existing two-decimal default for money-style values', () => {
  assert.equal(formatPrice(76459.2), '76459.20');
});

// Verify `fmt.decimal` formats numbers with comma thousand separators and 2 fractional digits.
test('decimal money formatting preserves fractional account balances', () => {
  assert.equal(fmt.decimal(1233.73), '1,233.73');
  assert.equal(fmt.decimal(1233), '1,233.00');
});

// Verify `formatPrice` clamps decimal counts into the supported `[0, 8]` range.
test('formatPrice clamps unsupported decimal counts', () => {
  assert.equal(formatPrice(1.123456789, 20), '1.12345679');
  assert.equal(formatPrice(1.9, -2), '2');
});
