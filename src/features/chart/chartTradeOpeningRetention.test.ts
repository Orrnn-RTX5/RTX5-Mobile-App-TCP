// =============================================================================
// FILE: chartTradeOpeningRetention.test.ts
//
// Tests for the "opening retention" helper of the chart. On the chart, each open trade (position)
// shows a small arrow where it was opened. When the user closes the trade, the live position list
// loses it before the trade history has it, so the arrow could blink away for a moment. The helper
// remembers each opening for a while.
//
// How it checks: it runs the real helper with small sample positions and compares the result. The
// rules protected here:
// 1. An opening stays after its live position disappears.
// 2. Remembered openings never leak into another broker or account.
// 3. The memory has a size limit and keeps the newest openings.
// =============================================================================

// Node's built-in test runner and strict checks, plus the helper under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createChartTradeOpeningRetentionState,
  retainChartTradeOpenings,
} from './chartTradeOpeningRetention';

// Builds one sample opened buy trade (0.01 lot of gold, XAUUSD) with a given id. The price and the
// open time change a little with the id so each sample is different.
const opening = (id: string, symbol = 'XAUUSD') => ({
  id,
  symbol,
  side: 'buy' as const,
  volume: 0.01,
  openPrice: 4_588.06 + Number(id),
  openTime: `2026-08-21T16:4${id}:00.000Z`,
});

// Rule: after the trade is closed and the live list becomes empty, the helper still returns the
// same opening. This keeps the open arrow on the chart until the history catches up.
test('opening survives the live-position removal that follows a close', () => {
  const state = createChartTradeOpeningRetentionState();

  // First call: the trade is still open. Second call: the live list is empty (trade closed). The
  // text "broker-a:200156:7" is the session key (broker, account and session).
  const whileOpen = retainChartTradeOpenings(state, 'broker-a:200156:7', [opening('1')]);
  const afterClose = retainChartTradeOpenings(state, 'broker-a:200156:7', []);

  assert.equal(whileOpen.length, 1);
  assert.deepEqual(afterClose, whileOpen);
});

// Rule: openings remembered for one broker/account are dropped when the session key changes, and
// nothing is kept when there is no session key (for example while logged out). This stops arrows
// of one account from showing on another account's chart.
test('retained openings never cross broker/account session scope', () => {
  const state = createChartTradeOpeningRetentionState();
  retainChartTradeOpenings(state, 'broker-a:200156:7', [opening('1')]);

  // Another account: the old opening must not come back.
  assert.deepEqual(retainChartTradeOpenings(state, 'broker-b:300156:8', []), []);

  // No session at all: return nothing, even when positions are passed in.
  assert.deepEqual(retainChartTradeOpenings(state, '', [opening('2')]), []);
});

// Rule: the memory never grows past its limit (here 2) and drops the oldest openings first. This
// keeps memory use small in long app sessions.
test('retention remains bounded and keeps the newest observed openings', () => {
  const state = createChartTradeOpeningRetentionState();
  const retained = retainChartTradeOpenings(
    state,
    'broker-a:200156:7',
    [opening('1'), opening('2'), opening('3')],
    2,
  );

  // Only the two newest openings are left; the first one was dropped.
  assert.deepEqual(retained.map((position) => position.id), ['2', '3']);
});
