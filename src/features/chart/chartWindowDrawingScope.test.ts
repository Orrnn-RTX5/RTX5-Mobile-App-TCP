// =============================================================================
// FILE: chartWindowDrawingScope.test.ts
//
// Tests how chart drawings are split between panes when the chart screen is divided into two
// charts (split windows), and joined back when it returns to one chart.
//
// How it checks: it runs the real helper functions with one sample drawing and two panes that show
// the same symbol and timeframe, and checks which pane owns each drawing afterwards. The rules
// protected here:
// 1. Splitting gives each pane its own copy of an old drawing.
// 2. Changing one pane's drawings leaves the other pane's drawings alone.
// 3. Going back to one chart keeps only the surviving pane's drawings, with no pane owner.
// 4. Clear removes drawings only from the chosen panes.
// =============================================================================

// Test tools, the saved drawing type, and the drawing scope helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { PersistedChartDrawing } from './drawingPersistence';
import {
  clearChartWindowTargetDrawings,
  collapseChartDrawingsToSingleWindow,
  expandChartDrawingsForSplitWindows,
  isChartDrawingForWindowPane,
  replaceChartWindowPaneDrawings,
} from './chartWindowDrawingScope';

// Builds one sample horizontal line on EURUSD, 5 minute candles (M5). It has no pane owner, like
// drawings saved before split windows existed.
const drawing = (id: string): PersistedChartDrawing => ({
  id,
  kind: 'horizontalLine',
  symbol: 'EURUSD',
  timeframe: 'M5',
  label: id,
  hidden: false,
  points: [{ time: 1, price: 1.1, paneId: 'main' }],
});

// Two split panes that show the same symbol and timeframe, so only the pane id tells them apart.
const panes = [
  { id: 'window-1', symbol: 'EURUSD', timeframe: 'M5' },
  { id: 'window-2', symbol: 'EURUSD', timeframe: 'M5' },
] as const;

// Rule: on split, an old drawing becomes two drawings, one per pane, each with its own id. This
// lets the user edit or delete a line in one pane without touching the other pane.
test('splitting clones legacy drawings into independently owned window records', () => {
  const next = expandChartDrawingsForSplitWindows([drawing('line-1')], panes, 'EURUSD');
  assert.equal(next.length, 2);
  assert.deepEqual(next.map((item) => item.chartWindowPaneId), ['window-1', 'window-2']);
  assert.notEqual(next[0]?.id, next[1]?.id);
});

// Rule: replacing the drawings of the first pane changes only that pane. The second pane still has
// its own copy, even though it shows the same symbol and timeframe.
test('replacing one pane preserves an identical-context sibling pane', () => {
  const expanded = expandChartDrawingsForSplitWindows([drawing('line-1')], panes, 'EURUSD');
  const replacement = { ...drawing('line-new'), points: [{ time: 2, price: 1.2 }] };
  const next = replaceChartWindowPaneDrawings(expanded, [replacement], panes[0]);

  assert.equal(next.filter((item) => item.chartWindowPaneId === 'window-1').length, 1);
  assert.equal(next.filter((item) => item.chartWindowPaneId === 'window-2').length, 1);
  assert.equal(
    next.find((item) => item.chartWindowPaneId === 'window-1')?.label,
    'line-new',
  );
});

// Rule: when the split is closed, only the drawing of the pane that stays is kept. Its pane owner
// is removed, so it shows on the single chart again.
test('collapsing retains only the surviving pane and removes the transient owner', () => {
  const expanded = expandChartDrawingsForSplitWindows([drawing('line-1')], panes, 'EURUSD');
  const next = collapseChartDrawingsToSingleWindow(expanded, 'window-2');
  assert.equal(next.length, 1);
  assert.equal(next[0]?.chartWindowPaneId, undefined);
  assert.equal(isChartDrawingForWindowPane(next[0]!, 'any-window'), true);
});

// Rule: clearing one pane removes only that pane's drawings. Clearing all panes removes all.
test('clear respects explicit and untouched all-pane targets', () => {
  const expanded = expandChartDrawingsForSplitWindows([drawing('line-1')], panes, 'EURUSD');
  const oneCleared = clearChartWindowTargetDrawings(expanded, panes, ['window-1']);
  assert.deepEqual(oneCleared.map((item) => item.chartWindowPaneId), ['window-2']);
  assert.deepEqual(clearChartWindowTargetDrawings(expanded, panes, panes.map((pane) => pane.id)), []);
});
