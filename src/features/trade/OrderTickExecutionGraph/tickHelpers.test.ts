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

import { createInitialTickHistory, isValidTickPoint } from './tickHelpers';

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
