// ============================================================================
// FILE: src/utils/exactBackendValue.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/exactBackendValue.ts`. It verifies that
//   `formatExactBackendValue` preserves full server-supplied decimal precision,
//   expands scientific notation (`1e-9`, `1.2300e+3`) into plain decimal strings,
//   and returns `--` for invalid or non-finite inputs.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { formatExactBackendValue } from './exactBackendValue';

// Verify exact precision preservation, scientific-notation expansion, and `--` fallback for invalid values.
test('backend execution numbers and decimal strings preserve precision', () => {
  assert.equal(formatExactBackendValue(81621.851234), '81621.851234');
  assert.equal(formatExactBackendValue('1.12345678901234567890'), '1.12345678901234567890');
  assert.equal(formatExactBackendValue(1e-9), '0.000000001');
  assert.equal(formatExactBackendValue('1.2300e+3'), '1230.0');
  for (const value of [undefined, null, NaN, Infinity, '', 'wrong']) assert.equal(formatExactBackendValue(value), '--');
});
