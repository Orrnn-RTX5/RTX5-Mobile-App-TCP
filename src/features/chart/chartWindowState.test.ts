// =============================================================================
// FILE: chartWindowState.test.ts
//
// Tests the state of the split chart screen (chart windows). The chart can show one chart or two
// charts (panes), one above the other or side by side. The state knows the panes, the symbol and
// timeframe of each pane, which pane is active, and which pane the toolbar acts on.
//
// Two ideas appear often:
// - Active pane: the pane the chart engine is working with.
// - Toolbar target: the pane the user tapped on purpose. Before any tap the toolbar acts on all
//   panes; after a tap it acts only on the tapped pane.
//
// How it checks: it runs the real state functions and the reducer (one function that applies named
// actions to the state) and compares the results. Many checks also make sure that an action that
// changes nothing returns the very same state object, so React does not redraw for nothing, and
// that the old state is never changed in place.
// =============================================================================

// Test tools and the chart window state helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHART_WINDOW_MAX_PANES,
  DEFAULT_CHART_WINDOW_LAYOUT,
  canOpenNewChartWindow,
  claimChartWindowToolbarTarget,
  chartWindowReducer,
  createInitialChartWindowState,
  getActiveChartWindowPane,
  getChartWindowToolbarTargetPaneIds,
  moveChartWindowPane,
  openNewChartWindow,
  removeChartWindowPane,
  selectChartWindowPane,
  selectChartWindowPaneFromTap,
  setChartWindowLayout,
  updateActiveChartWindowContext,
  updateToolbarTargetChartWindowContext,
} from './chartWindowState';

// Starting state for most tests: one chart showing EURUSD with one minute candles (M1).
const createState = () => createInitialChartWindowState({
  symbol: 'EURUSD',
  timeframe: 'M1',
});

// Rule: the screen starts with one active pane, the "horizontal" layout like MT5 (MetaTrader 5;
// when split, one chart sits above the other), no tapped pane, the toolbar acting on that single
// pane, and room for one more pane.
test('chart windows start with one active pane and MT5 horizontal layout', () => {
  const state = createState();

  assert.equal(state.layout, DEFAULT_CHART_WINDOW_LAYOUT);
  assert.equal(state.layout, 'horizontal');
  assert.equal(state.panes.length, 1);
  assert.equal(state.activePaneId, 'chart-window-1');
  assert.equal(state.toolbarTargetPaneId, null);
  assert.deepEqual(getChartWindowToolbarTargetPaneIds(state), ['chart-window-1']);
  assert.deepEqual(getActiveChartWindowPane(state), {
    id: 'chart-window-1',
    symbol: 'EURUSD',
    timeframe: 'M1',
  });

  assert.equal(canOpenNewChartWindow(state), true);
});

// Rule: "New Window" copies the current chart into a second pane and makes it active. A phone
// allows at most two panes, so a third request returns the same state. The old state object is not
// changed.
test('New Window duplicates and activates the current pane up to the phone limit', () => {
  const initial = createState();
  const split = openNewChartWindow(initial);

  assert.equal(CHART_WINDOW_MAX_PANES, 2);
  assert.equal(split.panes.length, 2);
  assert.deepEqual(split.panes[1], {
    id: 'chart-window-2',
    symbol: 'EURUSD',
    timeframe: 'M1',
  });

  assert.notEqual(split.panes[0], split.panes[1]);
  assert.equal(split.activePaneId, 'chart-window-2');
  assert.equal(split.toolbarTargetPaneId, null);

  // No pane was tapped yet, so the toolbar acts on both panes.
  assert.deepEqual(getChartWindowToolbarTargetPaneIds(split), [
    'chart-window-1',
    'chart-window-2',
  ]);

  // The limit is reached: no new window, and the same state comes back.
  assert.equal(canOpenNewChartWindow(split), false);
  assert.equal(openNewChartWindow(split), split, 'a third phone pane must be rejected without churn');
  assert.equal(initial.panes.length, 1, 'opening a window must not mutate the prior state');
});

// Rule: the engine can switch the active pane without making it the toolbar target. Selecting the
// pane that is already active, or a pane that does not exist, changes nothing.
test('pane selection accepts known IDs and ignores current or unknown IDs', () => {
  const split = openNewChartWindow(createState());
  const selected = selectChartWindowPane(split, 'chart-window-1');

  assert.equal(selected.activePaneId, 'chart-window-1');
  assert.equal(selected.toolbarTargetPaneId, null, 'engine activation must not imply a user tap');
  assert.equal(selectChartWindowPane(selected, 'chart-window-1'), selected);
  assert.equal(selectChartWindowPane(selected, 'missing-pane'), selected);
});

// Rule: a real tap on a pane makes it active and the only toolbar target. Tapping it again, or
// tapping a missing pane, changes nothing.
test('an explicit pane tap activates and isolates toolbar ownership', () => {
  const split = openNewChartWindow(createState());
  const firstTapped = selectChartWindowPaneFromTap(split, 'chart-window-1');

  assert.equal(firstTapped.activePaneId, 'chart-window-1');
  assert.equal(firstTapped.toolbarTargetPaneId, 'chart-window-1');
  assert.deepEqual(getChartWindowToolbarTargetPaneIds(firstTapped), ['chart-window-1']);
  assert.equal(
    selectChartWindowPaneFromTap(firstTapped, 'chart-window-1'),
    firstTapped,
    'repeated taps on the confirmed target must not churn immutable state',
  );

  assert.equal(selectChartWindowPaneFromTap(firstTapped, 'missing-pane'), firstTapped);

  // When the engine (not the user) later moves to the other pane, for example while opening the
  // round tap menu, the toolbar target stays on the pane the user tapped.
  const engineOnlySecond = selectChartWindowPane(firstTapped, 'chart-window-2');
  assert.equal(engineOnlySecond.activePaneId, 'chart-window-2');
  assert.equal(
    engineOnlySecond.toolbarTargetPaneId,
    'chart-window-1',
    'radial/action handoff must preserve the explicit toolbar target',
  );
});

// Rule: as soon as the finger touches a pane, that pane becomes the toolbar target, but the active
// pane does not change yet. Repeated touches change nothing. With only one chart there is nothing
// to claim.
test('pointer-down claims toolbar ownership before tap confirmation without moving the engine', () => {
  const split = openNewChartWindow(createState());
  const claimed = claimChartWindowToolbarTarget(split, 'chart-window-1');

  assert.equal(claimed.activePaneId, 'chart-window-2');
  assert.equal(claimed.toolbarTargetPaneId, 'chart-window-1');
  assert.deepEqual(getChartWindowToolbarTargetPaneIds(claimed), ['chart-window-1']);
  assert.equal(
    claimChartWindowToolbarTarget(claimed, 'chart-window-1'),
    claimed,
    'repeated touch events must not churn state during a double tap',
  );

  assert.equal(claimChartWindowToolbarTarget(claimed, 'missing-pane'), claimed);

  // A single chart: claiming returns the same state, the toolbar keeps acting on all panes.
  const undivided = createState();
  assert.equal(
    claimChartWindowToolbarTarget(undivided, 'chart-window-1'),
    undivided,
    'an undivided chart keeps implicit all-pane ownership',
  );
});

// Rule: changing the symbol or timeframe changes only the active pane; the other pane keeps its
// chart. An empty change returns the same state.
test('symbol and timeframe updates are isolated to the active pane', () => {
  const split = openNewChartWindow(createState());
  const firstActive = selectChartWindowPane(split, 'chart-window-1');
  const updated = updateActiveChartWindowContext(firstActive, {
    symbol: 'XAUUSD',
    timeframe: 'H1',
  });

  assert.deepEqual(updated.panes[0], {
    id: 'chart-window-1',
    symbol: 'XAUUSD',
    timeframe: 'H1',
  });

  assert.deepEqual(updated.panes[1], {
    id: 'chart-window-2',
    symbol: 'EURUSD',
    timeframe: 'M1',
  });

  assert.equal(updated.activePaneId, 'chart-window-1');
  assert.equal(updateActiveChartWindowContext(updated, {}), updated);
});

// Rule: before any pane is tapped, a toolbar change (here the timeframe) goes to both panes. After
// a pane is tapped, a toolbar change goes only to that pane.
test('toolbar context updates broadcast before a tap and isolate after a tap', () => {
  const split = openNewChartWindow(createState());
  const broadcast = updateToolbarTargetChartWindowContext(split, { timeframe: 'M5' });

  assert.deepEqual(broadcast.panes.map((pane) => pane.timeframe), ['M5', 'M5']);
  assert.equal(broadcast.activePaneId, split.activePaneId);
  assert.equal(broadcast.toolbarTargetPaneId, null);

  // The user taps the first pane, then changes symbol and timeframe from the toolbar.
  const firstTapped = selectChartWindowPaneFromTap(broadcast, 'chart-window-1');
  const isolated = updateToolbarTargetChartWindowContext(firstTapped, {
    symbol: 'XAUUSD',
    timeframe: 'H1',
  });

  assert.deepEqual(isolated.panes[0], {
    id: 'chart-window-1',
    symbol: 'XAUUSD',
    timeframe: 'H1',
  });

  assert.deepEqual(isolated.panes[1], {
    id: 'chart-window-2',
    symbol: 'EURUSD',
    timeframe: 'M5',
  });

  assert.equal(isolated.activePaneId, 'chart-window-1');
  assert.equal(isolated.toolbarTargetPaneId, 'chart-window-1');
  assert.equal(updateToolbarTargetChartWindowContext(isolated, {}), isolated);
});

// Rule: switching between "horizontal" (one chart above the other) and "vertical" (side by side)
// keeps the panes and the active pane. Choosing the layout that is already set returns the same
// state.
test('horizontal and vertical layout changes preserve pane state and no-op identity', () => {
  const split = openNewChartWindow(createState());
  const vertical = setChartWindowLayout(split, 'vertical');

  assert.equal(vertical.layout, 'vertical');
  assert.equal(vertical.panes, split.panes, 'layout changes may reuse the immutable pane collection');
  assert.equal(vertical.activePaneId, split.activePaneId);
  assert.equal(setChartWindowLayout(vertical, 'vertical'), vertical);

  const horizontal = setChartWindowLayout(vertical, 'horizontal');
  assert.equal(horizontal.layout, 'horizontal');
});

// Rule: the last pane can never be removed. Removing a pane keeps the other one active, and if the
// removed pane was the toolbar target, the target goes back to "all panes".
test('removing panes never removes the last and updates active ownership deterministically', () => {
  const initial = createState();
  assert.equal(removeChartWindowPane(initial), initial);

  // Remove the active (second) pane: the first pane is left and becomes active.
  const split = openNewChartWindow(initial);
  const removedActive = removeChartWindowPane(split);
  assert.deepEqual(removedActive.panes.map((pane) => pane.id), ['chart-window-1']);
  assert.equal(removedActive.activePaneId, 'chart-window-1');

  // Split again (the new pane gets the next id) and remove the pane that is not active. Removing a
  // missing pane changes nothing.
  const splitAgain = openNewChartWindow(removedActive);
  const firstActive = selectChartWindowPane(splitAgain, 'chart-window-1');
  const removedInactive = removeChartWindowPane(firstActive, 'chart-window-3');
  assert.deepEqual(removedInactive.panes.map((pane) => pane.id), ['chart-window-1']);
  assert.equal(removedInactive.activePaneId, 'chart-window-1');
  assert.equal(removeChartWindowPane(removedInactive, 'missing-pane'), removedInactive);

  // Split again, tap the new pane, then remove it: the toolbar target is cleared.
  const splitWithTarget = selectChartWindowPaneFromTap(
    openNewChartWindow(removedInactive),
    'chart-window-4',
  );

  const removedTarget = removeChartWindowPane(splitWithTarget, 'chart-window-4');
  assert.equal(removedTarget.toolbarTargetPaneId, null);
  assert.deepEqual(getChartWindowToolbarTargetPaneIds(removedTarget), ['chart-window-1']);
});

// Rule: moving a pane to another place keeps its id and keeps it active. A move to a bad place, a
// missing pane or a place that is not a number changes nothing.
test('pane reordering preserves IDs, contexts, and the active pane', () => {
  const split = openNewChartWindow(createState());
  const reordered = moveChartWindowPane(split, 'chart-window-2', 0);

  assert.deepEqual(reordered.panes.map((pane) => pane.id), [
    'chart-window-2',
    'chart-window-1',
  ]);

  assert.equal(reordered.activePaneId, 'chart-window-2');
  assert.equal(moveChartWindowPane(reordered, 'chart-window-2', -20), reordered);
  assert.equal(moveChartWindowPane(reordered, 'missing-pane', 1), reordered);
  assert.equal(moveChartWindowPane(reordered, 'chart-window-2', Number.NaN), reordered);
});

// Rule: the reducer understands every action name the screen sends: new window, claim target, tap
// select, toolbar update, active pane update, layout change, move and remove. The screen uses it
// with React's reducer hook (a state value changed by actions).
test('chartWindowReducer exposes every transition for direct useReducer integration', () => {
  // Run a full user story: split, touch and tap the first pane, set M15, set BTCUSD, switch to the
  // vertical layout, and move the first pane to second place.
  let state = createState();
  state = chartWindowReducer(state, { type: 'new-window' });
  state = chartWindowReducer(state, { type: 'claim-toolbar-target', paneId: 'chart-window-1' });
  state = chartWindowReducer(state, { type: 'select-pane-from-tap', paneId: 'chart-window-1' });
  state = chartWindowReducer(state, {
    type: 'update-toolbar-target',
    patch: { timeframe: 'M15' },
  });

  state = chartWindowReducer(state, {
    type: 'update-active-pane',
    patch: { symbol: 'BTCUSD' },
  });

  state = chartWindowReducer(state, { type: 'set-layout', layout: 'vertical' });
  state = chartWindowReducer(state, {
    type: 'move-pane',
    paneId: 'chart-window-1',
    toIndex: 1,
  });

  // After the story: vertical layout, first pane active and targeted, panes swapped, and the
  // active pane shows BTCUSD on M15.
  assert.equal(state.layout, 'vertical');
  assert.equal(state.activePaneId, 'chart-window-1');
  assert.equal(state.toolbarTargetPaneId, 'chart-window-1');
  assert.deepEqual(state.panes.map((pane) => pane.id), [
    'chart-window-2',
    'chart-window-1',
  ]);

  assert.deepEqual(getActiveChartWindowPane(state), {
    id: 'chart-window-1',
    symbol: 'BTCUSD',
    timeframe: 'M15',
  });

  // Removing the active pane leaves only the other pane, which becomes active.
  state = chartWindowReducer(state, { type: 'remove-pane' });
  assert.equal(state.panes.length, 1);
  assert.equal(state.activePaneId, 'chart-window-2');
});
