// ============================================================================
// FILE: src/utils/winRate.test.ts
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Unit tests for `calculateWinRatePercentFromCounts` and
//   `calculateWinRatePercentFromPnl` in `src/utils/winRate.ts`, verifying that
//   win-rate percentages ignore breakeven (`0`) and non-finite trades and clamp
//   invalid counts.
//
// UI / RUNTIME SCOPE NOTE:
//   This is a Node.js unit test file (`node:test`) and does NOT directly work
//   on or render any UI components.
// ============================================================================

// Built-in Node test runner.
import test from 'node:test';

// Strict assertion helpers.
import assert from 'node:assert/strict';

// Import the win-rate calculation helpers under test.
import {
  calculateWinRatePercentFromCounts,
  calculateWinRatePercentFromPnl,
} from './winRate';

// Verify that 2 winning trades (`10`, `7`), 1 losing trade (`-5`), and 1 breakeven trade (`0`) yield `round(2 / 3 * 100) = 67%`.
test('calculateWinRatePercentFromPnl uses wins divided by decisive closed trades', () => {
  assert.equal(calculateWinRatePercentFromPnl([10, -5, 0, 7]), 67);
});

// Verify that an array with only breakeven (`0`), `NaN`, and `Infinity` values returns `0%` without dividing by zero.
test('calculateWinRatePercentFromPnl ignores breakeven and non-finite values', () => {
  assert.equal(calculateWinRatePercentFromPnl([0, Number.NaN, Number.POSITIVE_INFINITY]), 0);
});

// Verify that fractional win counts are truncated (`2.9 -> 2`) and negative loss counts are clamped (`-1 -> 0`), yielding `100%`.
test('calculateWinRatePercentFromCounts clamps invalid counts before calculating', () => {
  assert.equal(calculateWinRatePercentFromCounts({ wins: 2.9, losses: -1 }), 100);
});
