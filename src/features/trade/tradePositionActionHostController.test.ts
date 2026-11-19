// ============================================================================
// FILE: src/features/trade/tradePositionActionHostController.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the controller that opens Modify/Close position sheets from
//   chart price chips (SL = Stop Loss, TP = Take Profit). Checks that huge
//   ticket IDs stay exact strings, stale hide tokens cannot close a newer
//   sheet, and subsequent actions reset any previously focused SL/TP field.
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { createTradePositionActionHostController } from './tradePositionActionHostController';

// Checks that chart chip actions keep exact ticket IDs and SL/TP focus while newer opens supersede stale hides
test('chart chips retain the exact ticket and selected protection field; subsequent actions reset the selection', () => {
  const host = createTradePositionActionHostController();
  const ticket = '9007199254740993123';
  const tpRevision = host.show('modify', ticket, 'tp');
  assert.equal(host.getSnapshot().positionId, ticket);
  assert.equal(host.getSnapshot().protectionLevel, 'tp');
  host.show('modify', '82', 'sl');
  assert.equal(host.hide(tpRevision), false);
  assert.equal(host.getSnapshot().protectionLevel, 'sl');
  assert.equal(host.getSnapshot().positionId, '82');
  host.hide();
  host.show('modify', ticket);
  assert.equal(host.getSnapshot().protectionLevel, null);
  host.show('close', ticket, 'tp');
  assert.equal(host.getSnapshot().protectionLevel, null);
});
