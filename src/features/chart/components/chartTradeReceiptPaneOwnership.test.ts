// =============================================================================
// FILE: chartTradeReceiptPaneOwnership.test.ts
//
// Tests that trade receipts stay in the chart pane that sent the trade, when the chart screen is
// split into two charts (panes). A receipt is the small bar that shows a trade's progress and
// result. Each pane shows only its own receipts.
//
// How it checks: it runs the real receipt stack functions with sample trade events, then asks for
// the receipts of each pane and compares them. Rules protected:
// 1. Trades on different symbols in two panes stay in their own panes.
// 2. Trades on the same symbol in two panes are still split by pane, not by symbol.
// 3. A later result for a trade cannot move its receipt to another pane.
// =============================================================================

// Test tools, the receipt stack functions and their types.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  reduceChartTradeReceiptStack,
  selectChartTradeReceiptSnapshotForPane,
  type ChartTradeQueueEvent,
  type ChartTradeReceiptSnapshot,
} from './chartTradeReceiptStackController';

// Builds a "pending" event: a 0.03 lot buy just sent from the given pane on the given symbol.
const pendingEvent = (
  queueId: number,
  chartWindowPaneId: string,
  symbol: string,
): ChartTradeQueueEvent => ({
  queueId,
  status: 'pending',
  side: 'buy',
  symbol,
  volume: 0.03,
  chartWindowPaneId,
});

// Applies a list of events one by one to an empty receipt list and returns the final list.
const applyEvents = (
  events: readonly ChartTradeQueueEvent[],
): ChartTradeReceiptSnapshot => events.reduce<ChartTradeReceiptSnapshot>(
  (snapshot, event) => reduceChartTradeReceiptStack(snapshot, event),
  [],
);

// Rule: a gold (XAUUSD) trade from pane 1 and a Bitcoin (BTCUSD) trade from pane 2 each show only
// in their own pane, as the same event objects.
test('simultaneous different-symbol receipts remain in their originating panes', () => {
  const xauusd = pendingEvent(1, 'chart-window-1', 'XAUUSD');
  const btcusd = pendingEvent(2, 'chart-window-2', 'BTCUSD');
  const snapshot = applyEvents([xauusd, btcusd]);

  const firstPane = selectChartTradeReceiptSnapshotForPane(
    snapshot,
    'chart-window-1',
  );

  const secondPane = selectChartTradeReceiptSnapshotForPane(
    snapshot,
    'chart-window-2',
  );

  assert.deepEqual(firstPane.map((event) => event.symbol), ['XAUUSD']);
  assert.deepEqual(secondPane.map((event) => event.symbol), ['BTCUSD']);
  assert.equal(firstPane[0], xauusd);
  assert.equal(secondPane[0], btcusd);
});

// Rule: two XAUUSD trades from two panes show one in each pane. The pane decides, not the symbol.
test('pane ownership, rather than symbol identity, separates same-symbol receipts', () => {
  const firstPaneXauusd = pendingEvent(11, 'chart-window-1', 'XAUUSD');
  const secondPaneXauusd = pendingEvent(12, 'chart-window-2', 'XAUUSD');
  const snapshot = applyEvents([firstPaneXauusd, secondPaneXauusd]);

  assert.deepEqual(
    selectChartTradeReceiptSnapshotForPane(snapshot, 'chart-window-1').map(
      (event) => event.queueId,
    ),
    [11],
  );

  assert.deepEqual(
    selectChartTradeReceiptSnapshotForPane(snapshot, 'chart-window-2').map(
      (event) => event.queueId,
    ),
    [12],
  );
});

// Rule: when the final "confirmed" result arrives, the receipt updates its status and ticket but
// keeps the pane of its first (pending) event, even if the result names another pane. This stops a
// receipt from jumping between panes.
test('a terminal event cannot migrate a receipt away from its pending-event owner', () => {
  const pending = pendingEvent(21, 'chart-window-1', 'XAUUSD');
  const pendingSnapshot = reduceChartTradeReceiptStack([], pending);

  // The confirmed result names pane 2 by mistake and carries the success details and ticket.
  const confirmedSnapshot = reduceChartTradeReceiptStack(pendingSnapshot, {
    ...pending,
    status: 'confirmed',
    chartWindowPaneId: 'chart-window-2',
    feedback: {
      visible: true,
      type: 'success',
      side: 'buy',
      symbol: 'XAUUSD',
      ticket: 'xauusd-ticket-21',
      volume: 0.03,
      executionConfirmed: true,
    },
  });

  // Status and ticket are updated, the pane stays pane 1, and pane 2 shows nothing.
  assert.equal(confirmedSnapshot[0]?.status, 'confirmed');
  assert.equal(confirmedSnapshot[0]?.feedback?.ticket, 'xauusd-ticket-21');
  assert.equal(confirmedSnapshot[0]?.chartWindowPaneId, 'chart-window-1');
  assert.deepEqual(
    selectChartTradeReceiptSnapshotForPane(
      confirmedSnapshot,
      'chart-window-1',
    ).map((event) => event.queueId),
    [21],
  );

  assert.deepEqual(
    selectChartTradeReceiptSnapshotForPane(
      confirmedSnapshot,
      'chart-window-2',
    ),
    [],
  );
});
