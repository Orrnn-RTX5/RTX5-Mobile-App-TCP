// ============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/tickHelpers.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the Order Ticket mini tick graph helpers. Verifies that
//   invalid zero-price quotes are rejected and that the starting tick history
//   only contains the real quote received from the broker (no fabricated points).
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createInitialTickHistory,
  isValidTickPoint,
  resolveFallbackTickSize,
  resolveTickPriceBounds,
  roundToDecimals,
} from './tickHelpers';

// Checks that ticks with zero Bid/Ask prices are rejected while real positive quotes pass
test('order execution graph ignores zero-price seed ticks', () => {
  assert.equal(isValidTickPoint({ time: Date.now(), bid: 0, ask: 0.00015 }), false);
  assert.equal(isValidTickPoint({ time: Date.now(), bid: 1.3444, ask: 1.3445 }), true);
});

// Checks that initial tick history holds only the single real broker quote without inventing older bars
test('order execution graph seeds only the observed broker tick', () => {
  const latest = { time: 100000, bid: 1.3444, ask: 1.3445 };
  const history = createInitialTickHistory(latest, 5, 100);

  assert.deepEqual(history, [latest]);
  assert.ok(history.every(isValidTickPoint));
});

// Checks that Y-axis auto-scaling uses the full visual range cleanly without wasting half the canvas
test('order execution graph centers XAUUSD tick ranges tightly across all visual grid intervals', () => {
  const ticks = [
    { time: 1000, bid: 3635.75, ask: 3635.88 },
    { time: 2000, bid: 3636.79, ask: 3636.92 },
    { time: 3000, bid: 3637.77, ask: 3637.90 },
  ];
  const fallbackStep = resolveFallbackTickSize(ticks, 2);
  const { chartMin, chartMax } = resolveTickPriceBounds(ticks, 2, 7, fallbackStep);
  const step = (chartMax - chartMin) / 6;
  const bottomGuide = chartMin - step;

  assert.equal(step, 0.5);
  assert.equal(bottomGuide, 3635);
  assert.equal(chartMax, 3638.5);
  assert.ok(bottomGuide < 3635.75 && chartMax > 3637.90);
});

// Checks that a lone seed tick centers cleanly with a sensible step instead of collapsing or over-zooming
test('order execution graph frames a single real seed tick cleanly', () => {
  const ticks = [{ time: 1000, bid: 3636.79, ask: 3636.92 }];
  const fallbackStep = resolveFallbackTickSize(ticks, 2);
  const { chartMin, chartMax } = resolveTickPriceBounds(ticks, 2, 7, fallbackStep);
  const step = roundToDecimals((chartMax - chartMin) / 6, 2);
  const bottomGuide = roundToDecimals(chartMin - step, 2);

  assert.equal(step, 0.1);
  assert.ok(bottomGuide < 3636.79 && chartMax > 3636.92);
});
