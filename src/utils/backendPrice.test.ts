// ============================================================================
// FILE: src/utils/backendPrice.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/backendPrice.ts`. Verifies that market prices
//   preserve exact backend/LP precision (both with explicit instrument `digits`
//   and without `digits`, stripping IEEE-754 floating-point noise), expand
//   scientific notation cleanly, return placeholders for invalid inputs, and
//   keep 100% parity with `VALUE_BASED_PRICE_WEBVIEW_JS`.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { formatBackendPrice, VALUE_BASED_PRICE_WEBVIEW_JS } from './backendPrice';
import vm from 'node:vm';
import { fmt } from './format';

test('explicit instrument digits preserve exact broker/LP decimals including trailing zeros', () => {
  assert.equal(formatBackendPrice(1.11854, '--', 5), '1.11854');
  assert.equal(formatBackendPrice(1.1185, '--', 5), '1.11850');
  assert.equal(formatBackendPrice(1.1, '--', 5), '1.10000');
  assert.equal(formatBackendPrice(159.053, '--', 3), '159.053');
  assert.equal(formatBackendPrice(159.05, '--', 3), '159.050');
  assert.equal(formatBackendPrice(3621.34, '--', 2), '3621.34');
  assert.equal(formatBackendPrice(50685, '--', 1), '50685.0');
  assert.equal(formatBackendPrice(123, '--', 0), '123');
});

test('without explicit digits, backend numbers preserve LP decimals without IEEE-754 noise', () => {
  const cases: [unknown, string][] = [
    [1.11854, '1.11854'],
    [1.1184800000000001, '1.11848'],
    [9.87656, '9.87656'],
    [0.2501, '0.2501'],
    [0.5, '0.5'],
    [1, '1'],
    [0, '0'],
    [-1.23456789, '-1.23456789'],
    [176.985, '176.985'],
    [114.252, '114.252'],
    [158.23899999999998, '158.239'],
    [4122.237, '4122.237'],
    [58.870999999999995, '58.871'],
    [82535.65000000001, '82535.65'],
    [82558.15000000001, '82558.15'],
    ['  1.10540  ', '1.10540'],
    ['158.23000', '158.23000'],
    ['00123.456', '123.456'],
    ['.5', '0.5'],
    ['42', '42'],
    ['1.20e5', '120000'],
    [1.2e-9, '0.0000000012'],
  ];

  for (const [value, expected] of cases) assert.equal(formatBackendPrice(value), expected);

  assert.equal(formatBackendPrice(1.23456789e21), '1234567890000000000000');
  for (const price of [Number.MAX_VALUE, 1e21]) {
    assert.equal(Number(formatBackendPrice(price)), price);
    assert.doesNotMatch(formatBackendPrice(price), /e/i);
  }
});

test('unavailable prices keep placeholders and never manufacture zero', () => {
  for (const value of [undefined, null, NaN, Infinity, -Infinity, '', ' ', 'NaN', 'Infinity', '0x10', {}, true]) {
    assert.equal(formatBackendPrice(value), '--');
    assert.equal(formatBackendPrice(value, '---'), '---');
    assert.equal(formatBackendPrice(value, '---', 5), '---');
  }
});

test('readout rules leave fixed 2-decimal P/L formatting unchanged', () => {
  assert.equal(formatBackendPrice(1.11854, '--', 5), '1.11854');
  assert.equal(fmt.price(1.11854, 5), '1.11854');
  assert.equal(fmt.pnl(1.11854), '+1.12');
  assert.equal(fmt.pnlPrecise(-1.7042), '-1.70');
});

test('Android WebView labels match formatBackendPrice both with and without digits', () => {
  const formatWebViewPrice = vm.runInNewContext(VALUE_BASED_PRICE_WEBVIEW_JS + '\nformatValueBasedPrice;');
  for (const value of [1.1, 1.11854, 1.1184800000000001, 0.5, 10.1, 158.23899999999998, 1000.1, 82535.65000000001,
    82558.15000000001, -1.2, -100.1, 1.23456789e21, Number.MAX_VALUE,
    '1.10540', '100.1', '  42  ', '0x10', '', null, undefined, NaN, Infinity]) {
    assert.equal(formatWebViewPrice(value), formatBackendPrice(value));
    assert.equal(formatWebViewPrice(value, '--', 5), formatBackendPrice(value, '--', 5));
    assert.equal(formatWebViewPrice(value, '--', 2), formatBackendPrice(value, '--', 2));
  }

  assert.equal(formatWebViewPrice(1.1054, '--', 5), '1.10540');
  assert.equal(formatWebViewPrice(159.053, '--', 3), '159.053');
});
