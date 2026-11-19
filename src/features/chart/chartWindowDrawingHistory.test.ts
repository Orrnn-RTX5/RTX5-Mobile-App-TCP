// =============================================================================
// FILE: chartWindowDrawingHistory.test.ts
//
// Tests the undo / redo history of chart drawings (lines, shapes and other objects the user draws
// on the chart). Each chart pane, symbol (EURUSD, XAUUSD...) and timeframe (M1, M5...) has its own
// history, so undo in one chart never removes a drawing from another chart.
//
// How it checks: it runs the real history helpers with small sample drawings and compares the
// results. The rules protected here:
// 1. Pane + symbol + timeframe give separate histories.
// 2. Undo and redo step back and forth between saved lists of drawings.
// 3. A change that came from outside (for example loaded from storage) resets the history.
// 4. Only selecting a drawing is not a change and adds no undo step.
// =============================================================================

// Test tools, the saved drawing type, and the history helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { PersistedChartDrawing } from './drawingPersistence';
import {
  createChartWindowDrawingHistory,
  getChartWindowDrawingHistoryAvailability,
  getChartWindowDrawingHistoryKey,
  reconcileChartWindowDrawingHistory,
  recordChartWindowDrawingChange,
  redoChartWindowDrawingHistory,
  undoChartWindowDrawingHistory,
} from './chartWindowDrawingHistory';

// Builds one sample trend line on EURUSD, one minute candles (M1), in the first chart pane.
const drawing = (id: string): PersistedChartDrawing => ({
  id,
  kind: 'trendline',
  label: id,
  hidden: false,
  points: [],
  symbol: 'EURUSD',
  timeframe: 'M1',
  chartWindowPaneId: 'chart-window-1',
});

// Rule: the history key differs when the pane differs or when the timeframe differs. So each chart
// keeps its own undo list.
test('pane, symbol, and timeframe form an isolated history scope', () => {
  assert.notEqual(
    getChartWindowDrawingHistoryKey('chart-window-1', 'EURUSD', 'M1'),
    getChartWindowDrawingHistoryKey('chart-window-2', 'EURUSD', 'M1'),
  );

  assert.notEqual(
    getChartWindowDrawingHistoryKey('chart-window-1', 'EURUSD', 'M1'),
    getChartWindowDrawingHistoryKey('chart-window-1', 'EURUSD', 'M5'),
  );
});

// Rule: after adding a drawing, undo brings back the old list and redo brings the new list back.
// The undo and redo buttons turn on and off at the right time.
test('undo and redo retain independent immutable drawing snapshots', () => {
  // Start with one drawing, then record a change that adds a second one.
  const initial = createChartWindowDrawingHistory([drawing('one')]);
  const changed = recordChartWindowDrawingChange(initial, [drawing('one'), drawing('two')]);

  // After the change: undo is possible, redo is not.
  assert.deepEqual(getChartWindowDrawingHistoryAvailability(changed), {
    canUndo: true,
    canRedo: false,
  });

  // Undo: only the first drawing is left, and now redo is possible.
  const undone = undoChartWindowDrawingHistory(changed);
  assert.equal(undone.changed, true);
  assert.deepEqual(undone.drawings.map((item) => item.id), ['one']);
  assert.deepEqual(getChartWindowDrawingHistoryAvailability(undone.history), {
    canUndo: false,
    canRedo: true,
  });

  // Redo: both drawings are back.
  const redone = redoChartWindowDrawingHistory(undone.history);
  assert.equal(redone.changed, true);
  assert.deepEqual(redone.drawings.map((item) => item.id), ['one', 'two']);
});

// Rule: when the saved drawings change from outside the history (another screen or a reload), that
// new list becomes the start point, with nothing to undo or redo. Undo must never bring back
// drawings the user removed elsewhere.
test('an external persistence change becomes a clean baseline', () => {
  const initial = createChartWindowDrawingHistory([drawing('one')]);
  const changed = recordChartWindowDrawingChange(initial, [drawing('one'), drawing('two')]);
  const reconciled = reconcileChartWindowDrawingHistory(changed, [drawing('external')]);

  assert.deepEqual(reconciled.present.map((item) => item.id), ['external']);
  assert.deepEqual(getChartWindowDrawingHistoryAvailability(reconciled), {
    canUndo: false,
    canRedo: false,
  });
});

// Rule: when the chart only reports that a drawing was selected, the history object stays the same
// and no undo step is added. Otherwise undo would seem to do nothing.
test('selection-only drawing messages do not create an undo step', () => {
  const initial = createChartWindowDrawingHistory([drawing('one')]);
  const selected = recordChartWindowDrawingChange(initial, [{
    ...drawing('one'),
    selected: true,
  }]);

  assert.equal(selected, initial);
  assert.deepEqual(getChartWindowDrawingHistoryAvailability(selected), {
    canUndo: false,
    canRedo: false,
  });
});
