// ============================================================================
// FILE: src/state/positionsState.helpers.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `isTerminalPositionUpdate` in `src/state/positionsState.helpers.ts`.
//   Verifies that:
//     1. Contract v3 `position_closed` and `position.closed` events are
//        recognized as terminal position updates (`true`).
//     2. Contract v3 rows carrying a terminal `close_reason` (`'sl'`, `'tp'`,
//        `'stop_out'`, `'netting_close'`, `'netting_reverse'`) are recognized
//        as terminal even when the outer `event`/`type` name is omitted.
//     3. Non-terminal Contract v3 position lifecycle events (`position_opened`,
//        `position_increased`, `position_decreased`, `position_reversed`,
//        `position_partial_close`, `position_modified`, `position_update`,
//        `swap_applied`, `margin_call`) and `close_reason: 'manual'` / `null`
//        remain non-terminal (`false`).
//     4. Legacy SL/TP trigger event names (`'sl.triggered'`, `'tp_triggered'`)
//        remain terminal (`true`).
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import the terminal position update predicate under test.
import { isTerminalPositionUpdate } from './positionsState.helpers.ts';

// Test 1: Contract v3 `position_closed` / `position.closed` event names return `true`.
test('contract v3 position_closed events are terminal', () => {
  assert.equal(isTerminalPositionUpdate({ ticket: 2002, type: 'position_closed' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 2002, event: 'position.closed' }), true);
});

// Test 2: Known terminal `close_reason` values return `true` even without an `event` or `type` field.
test('contract v3 close_reason marks a row terminal even without an event name', () => {
  for (const closeReason of ['sl', 'tp', 'stop_out', 'netting_close', 'netting_reverse', 'SL']) {
    assert.equal(
      isTerminalPositionUpdate({
        ticket: 2002,
        close_reason: closeReason,
        price_close: 1.13,
        profit: -7.45,
        swap: 0,
        deal_ticket: '5005',
        closed_at: 1790241600,
      }),
      true,
      closeReason,
    );
  }
});

// Test 3: Open/modify/partial-close events and `close_reason: 'manual'` / `null` return `false`.
test('non-terminal contract v3 position events stay live', () => {
  for (const type of [
    'position_opened',
    'position_increased',
    'position_decreased',
    'position_reversed',
    'position_partial_close',
    'position_modified',
    'position_update',
    'swap_applied',
    'margin_call',
  ]) {
    assert.equal(isTerminalPositionUpdate({ ticket: 2002, type }), false, type);
  }

  assert.equal(isTerminalPositionUpdate({ ticket: 2002, close_reason: 'manual' }), false);
  assert.equal(isTerminalPositionUpdate({ ticket: 2002, close_reason: null }), false);
});

// Test 4: Legacy `sl.triggered` and `tp_triggered` event names continue to return `true`.
test('legacy SL/TP trigger names remain terminal', () => {
  assert.equal(isTerminalPositionUpdate({ ticket: 1, event: 'sl.triggered' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 1, type: 'tp_triggered' }), true);
});
