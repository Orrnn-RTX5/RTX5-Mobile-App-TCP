// =============================================================================
// FILE: chartWindowManagerUiState.test.ts
//
// Tests the small helpers behind the "Charts" window manager panel (where the user adds, removes
// and reorders chart panes). They decide if New Window is allowed, which panes Remove should get,
// and where a pane goes when its reorder handle is tapped.
//
// How it checks: it runs the real helpers with two sample panes and compares the results.
// =============================================================================

// Test tools and the three helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canOpenChartWindowFromManager,
  resolveChartWindowMoveTargetIndex,
  resolveChartWindowRemovalIds,
} from './chartWindowManagerUiState';

// Two sample panes, in the order shown on screen.
const panes = [
  { id: 'pane-a' },
  { id: 'pane-b' },
] as const;

// Rule: New Window is on only with one pane (a phone allows two), and only when the chart screen
// also allows it and has not reached its limit.
test('New Window is enabled only below the phone limit and while the parent permits it', () => {
  assert.equal(canOpenChartWindowFromManager({ paneCount: 1 }), true);
  assert.equal(canOpenChartWindowFromManager({ paneCount: 2 }), false);
  assert.equal(canOpenChartWindowFromManager({ paneCount: 1, canOpen: false }), false);
  assert.equal(canOpenChartWindowFromManager({ paneCount: 1, maxReached: true }), false);
});

// Rule: Remove gets the selected panes that still exist, without repeats, in screen order. Old ids
// are dropped. An empty selection gives an empty list.
test('Remove receives only live selected panes in their visible order', () => {
  assert.deepEqual(
    resolveChartWindowRemovalIds(panes, ['pane-b', 'stale-pane', 'pane-a', 'pane-b']),
    ['pane-a', 'pane-b'],
  );

  assert.deepEqual(resolveChartWindowRemovalIds(panes, new Set()), []);
});

// Rule: tapping the handle moves the first pane to second place and the second to first. A missing
// pane or a single pane gives no move.
test('a reorder-handle tap swaps either of the two supported panes', () => {
  assert.equal(resolveChartWindowMoveTargetIndex(panes, 'pane-a'), 1);
  assert.equal(resolveChartWindowMoveTargetIndex(panes, 'pane-b'), 0);
  assert.equal(resolveChartWindowMoveTargetIndex(panes, 'missing'), null);
  assert.equal(resolveChartWindowMoveTargetIndex([panes[0]], 'pane-a'), null);
});
