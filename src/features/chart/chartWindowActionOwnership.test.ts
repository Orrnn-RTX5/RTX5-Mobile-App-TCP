// =============================================================================
// FILE: chartWindowActionOwnership.test.ts
//
// Tests which chart pane "owns" a toolbar command when the screen is split into two charts. A
// toolbar command (like opening SL/TP, stop loss / take profit, or a drawing tool) can be for one
// pane or shared by both panes. If it belongs to one pane and the user moves to the other pane,
// the command must be released (closed).
//
// How it checks: it runs the real helper functions with sample pane settings and compares the
// answers.
// =============================================================================

// Test tools and the two helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveChartWindowCommandOwnerPaneId,
  shouldReleaseChartWindowOwnedAction,
} from './chartWindowActionOwnership';

// Rule: when the toolbar clearly targets one pane, that pane owns the command. The command stays
// while that pane is active and is released when another pane becomes active.
test('explicit pane confirmations own SL/TP and drawing commands', () => {
  assert.equal(resolveChartWindowCommandOwnerPaneId({
    mode: 'pane',
    toolbarTargetPaneId: 'chart-window-2',
    targetPaneIds: ['chart-window-2'],
  }), 'chart-window-2');

  assert.equal(shouldReleaseChartWindowOwnedAction('chart-window-2', 'chart-window-2'), false);
  assert.equal(shouldReleaseChartWindowOwnedAction('chart-window-2', 'chart-window-1'), true);
});

// Rule: a command for both panes has no owner (null), so switching panes never releases it.
test('untouched split commands remain shared across both panes', () => {
  assert.equal(resolveChartWindowCommandOwnerPaneId({
    mode: 'all',
    toolbarTargetPaneId: null,
    targetPaneIds: ['chart-window-1', 'chart-window-2'],
  }), null);

  assert.equal(shouldReleaseChartWindowOwnedAction(null, 'chart-window-1'), false);
  assert.equal(shouldReleaseChartWindowOwnedAction(null, 'chart-window-2'), false);
});

// Rule: if the named pane is not in the list of target panes, the data does not agree, so the
// command is treated as shared instead of being tied to a wrong pane.
test('an inconsistent pane confirmation fails closed to shared ownership', () => {
  assert.equal(resolveChartWindowCommandOwnerPaneId({
    mode: 'pane',
    toolbarTargetPaneId: 'chart-window-2',
    targetPaneIds: ['chart-window-1'],
  }), null);
});
