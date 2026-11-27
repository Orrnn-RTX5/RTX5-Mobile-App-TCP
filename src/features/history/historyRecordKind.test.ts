// =============================================================================
// FILE: historyRecordKind.test.ts
//
// What this test file protects:
// History tabs show one kind of record. Orders do not include closed positions or deals.
// Positions do not include orders or deals. Deals do not include orders or positions.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyHistoryRecord, selectHistoryRowsForTab } from './historyRecordKind.ts';

const order = { recordKind: 'order' as const, id: 'order' };
const position = { recordKind: 'closed-position' as const, id: 'position' };
const deal = { recordKind: 'deal' as const, id: 'deal' };
const mixed = [order, position, deal];

test('classifyHistoryRecord keeps market, limit and stop rows as orders', () => {
  assert.equal(classifyHistoryRecord({ type: 'market', status: 'filled', side: 'buy', price_open: 1.08 }, 'closed-position'), 'order');
  assert.equal(classifyHistoryRecord({ type: 'buy_limit', status: 'canceled' }, 'closed-position'), 'order');
  assert.equal(classifyHistoryRecord({ type: 'Sell Stop', status: 'expired' }, 'deal'), 'order');
  assert.equal(classifyHistoryRecord({ type: '4', status: 'placed' }, 'closed-position'), 'order');
  assert.equal(
    classifyHistoryRecord({ type: 'market', status: 'closed', price_close: 1.086, profit: 2.5 }, 'order'),
    'closed-position',
  );
});

test('classifyHistoryRecord treats a close price or a closed buy/sell row as a position', () => {
  assert.equal(
    classifyHistoryRecord({ type: 'buy', side: 'buy', price_close: 1.086, status: 'closed', profit: 2.5 }, 'order'),
    'closed-position',
  );
  assert.equal(
    classifyHistoryRecord({ side: 'sell', time_close: 1_700_000_000, profit: -1 }, 'order'),
    'closed-position',
  );
});

test('classifyHistoryRecord treats entry and deal actions as deals', () => {
  assert.equal(classifyHistoryRecord({ action: 'deal_buy', entry: 'entry_out', profit: 1.2 }, 'order'), 'deal');
  assert.equal(classifyHistoryRecord({ action: 'deal_balance', entry: 'entry_in' }, 'closed-position'), 'deal');
});

test('selectHistoryRowsForTab shows only the kind the tab names', () => {
  assert.deepEqual(selectHistoryRowsForTab('Orders', mixed).map((row) => row.id), ['order']);
  assert.deepEqual(selectHistoryRowsForTab('Positions', mixed).map((row) => row.id), ['position']);
  assert.deepEqual(selectHistoryRowsForTab('Deals', mixed).map((row) => row.id), ['deal']);
  assert.deepEqual(selectHistoryRowsForTab('Deals & Orders', mixed).map((row) => row.id), ['order', 'deal']);
});
