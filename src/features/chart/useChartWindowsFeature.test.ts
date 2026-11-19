// =============================================================================
// FILE: useChartWindowsFeature.test.ts
//
// Tests the chart windows feature (useChartWindowsFeature.ts). The chart can be split into several
// chart windows (panes), each with its own symbol and timeframe. Only one pane is "active": the
// main chart engine shows its symbol and timeframe. Switching the engine to another symbol takes
// time, so some changes are first "planned" and only "committed" when the engine confirms it now
// shows the new symbol and timeframe.
//
// It protects: removing the active pane waits for the switch to the remaining pane, cancel keeps
// the panes as they were, a confirmed removal uses the newest pane order and layout, simple
// removals happen at once, and the controller keeps "toolbar target" (which pane toolbar buttons
// act on) separate from the engine switch, with correct handling of fast taps.
//
// How it checks: the first four tests run the real plan/commit functions on sample pane states.
// The rest read useChartWindowsFeature.ts as text and search for exact code patterns.
// =============================================================================

// Test tools, the pane state helpers, the removal functions under test, and file reading helpers.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createInitialChartWindowState,
  moveChartWindowPane,
  openNewChartWindow,
  selectChartWindowPane,
  setChartWindowLayout,
  updateActiveChartWindowContext,
  type ChartWindowState,
} from './chartWindowState';
import {
  commitConfirmedChartWindowPaneRemoval,
  planChartWindowPaneRemoval,
} from './useChartWindowsFeature';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Builds a split chart with two panes that show different charts: pane 1 is EURUSD M1 and pane 2
// is GBPUSD M5. Pane 1 is made active at the end.
const createDifferentContextSplit = (): ChartWindowState => {
  let state = createInitialChartWindowState({
    symbol: 'EURUSD',
    timeframe: 'M1',
  });

  state = openNewChartWindow(state);
  state = updateActiveChartWindowContext(state, {
    symbol: 'GBPUSD',
    timeframe: 'M5',
  });

  return selectChartWindowPane(state, 'chart-window-1');
};

// Removing the active pane 1 means the engine must switch to GBPUSD M5 first. The plan says a
// switch is needed, names pane 2 as the target, and does not change the original state yet.
test('active removal stays planned until the remaining pane context is confirmed', () => {
  const original = createDifferentContextSplit();
  const plan = planChartWindowPaneRemoval(
    original,
    ['chart-window-1'],
    { symbol: 'EURUSD', timeframe: 'M1' },
  );

  // The plan needs a switch, removes pane 1, and targets pane 2 (GBPUSD). The original state still
  // has two panes with pane 1 active.
  assert.equal(plan.requiresContextCommit, true);
  assert.deepEqual(plan.orderedRemovalIds, ['chart-window-1']);
  assert.equal(plan.targetPane.id, 'chart-window-2');
  assert.equal(plan.targetPane.symbol, 'GBPUSD');
  assert.equal(original.panes.length, 2);
  assert.equal(original.activePaneId, 'chart-window-1');
});

// If the switch is cancelled (the engine still shows EURUSD) or something else happens (USDJPY is
// shown), committing gives nothing, and both panes are still there.
test('cancel, blur, or an unrelated context leaves the pre-removal state intact', () => {
  const original = createDifferentContextSplit();
  const plan = planChartWindowPaneRemoval(
    original,
    ['chart-window-1'],
    { symbol: 'EURUSD', timeframe: 'M1' },
  );

  // The engine still shows EURUSD M1 (the switch was cancelled): no commit.
  assert.equal(
    commitConfirmedChartWindowPaneRemoval(
      original,
      plan,
      { symbol: 'EURUSD', timeframe: 'M1' },
    ),
    null,
  );

  // The engine shows a chart that has nothing to do with this removal: no commit.
  assert.equal(
    commitConfirmedChartWindowPaneRemoval(
      original,
      plan,
      { symbol: 'USDJPY', timeframe: 'H1' },
    ),
    null,
  );

  // Both panes are still there.
  assert.deepEqual(original.panes.map((pane) => pane.id), [
    'chart-window-1',
    'chart-window-2',
  ]);
});

// While the switch was running, the user moved pane 2 to the front and changed the layout to
// vertical. When GBPUSD M5 is confirmed, the removal is applied to that newest state: the layout
// stays vertical and only pane 2 is left, and it is active.
test('target confirmation commits removal against the latest reorder and layout state', () => {
  const original = createDifferentContextSplit();
  const plan = planChartWindowPaneRemoval(
    original,
    ['chart-window-1'],
    { symbol: 'EURUSD', timeframe: 'M1' },
  );

  // The newest state: pane 2 moved to first place and a vertical layout.
  const latestState = setChartWindowLayout(
    moveChartWindowPane(original, 'chart-window-2', 0),
    'vertical',
  );

  // The engine confirms GBPUSD M5, so the removal is applied.
  const committed = commitConfirmedChartWindowPaneRemoval(
    latestState,
    plan,
    { symbol: 'GBPUSD', timeframe: 'M5' },
  );

  assert.ok(committed);
  assert.equal(committed.layout, 'vertical');
  assert.deepEqual(committed.panes, [{
    id: 'chart-window-2',
    symbol: 'GBPUSD',
    timeframe: 'M5',
  }]);

  assert.equal(committed.activePaneId, 'chart-window-2');
});

// No switch is needed when removing a pane that is not active, or when the remaining pane shows
// the same symbol and timeframe. Then the result is ready at once.
test('inactive or same-context active removal can commit immediately', () => {
  const differentContextSplit = createDifferentContextSplit();

  // Remove pane 2 while pane 1 is active: no switch needed.
  const inactivePlan = planChartWindowPaneRemoval(
    differentContextSplit,
    ['chart-window-2'],
    { symbol: 'EURUSD', timeframe: 'M1' },
  );

  assert.equal(inactivePlan.requiresContextCommit, false);
  assert.deepEqual(inactivePlan.nextState.panes.map((pane) => pane.id), [
    'chart-window-1',
  ]);

  // A split where both panes show EURUSD M1.
  const duplicateSplit = openNewChartWindow(createInitialChartWindowState({
    symbol: 'EURUSD',
    timeframe: 'M1',
  }));

  // Remove pane 2 when both show the same chart: no switch needed.
  const sameContextPlan = planChartWindowPaneRemoval(
    duplicateSplit,
    ['chart-window-2'],
    { symbol: 'EURUSD', timeframe: 'M1' },
  );

  assert.equal(sameContextPlan.requiresContextCommit, false);
  assert.deepEqual(sameContextPlan.nextState.panes.map((pane) => pane.id), [
    'chart-window-1',
  ]);
});

// When a pane selection is confirmed, the callback gets the exact pane and the symbol and
// timeframe that were confirmed, on every path that confirms a selection.
test('pane-selection confirmation carries the exact target and confirmed context', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/useChartWindowsFeature.ts'),
    'utf8',
  );

  // The three places that confirm a selection pass the pane and the confirmed chart.
  assert.match(
    source,
    /onSelectionConfirmed\?\.\(\s*pendingTransition\.targetPane,\s*\{ symbol, timeframe \},\s*\)/,
  );

  assert.match(source, /onSelectionConfirmed\?\.\(pane, currentContext\)/);
  assert.match(source, /onSelectionConfirmed\?\.\(pane, currentContextRef\.current\)/);
});

// The controller has separate parts for the toolbar target and for the engine. Only a real tap on
// a pane asks to also take the toolbar target. Other ways of activating a pane (for example from
// an action or the round tap menu) keep the current toolbar target.
test('controller separates explicit toolbar targeting from engine-only activation', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/useChartWindowsFeature.ts'),
    'utf8',
  );

  // The controller exposes the toolbar target pane, an "all panes" flag, and functions to select
  // from a tap, claim the target, run a command on the target, and update the target's chart.
  assert.match(source, /toolbarTargetPaneId: string \| null/);
  assert.match(source, /toolbarTargetsAllPanes: boolean/);
  assert.match(source, /selectPaneFromTap: \(/);
  assert.match(source, /claimToolbarTarget: \(paneId: string\) => void/);
  assert.match(source, /runOnToolbarTarget: \(/);
  assert.match(source, /updateToolbarTargetContext: \(patch: Partial<ChartWindowContext>\) => void/);

  // Only the tap path passes the extra "take the toolbar target" flag.
  assert.match(
    source,
    /requestPaneSelection\(pane, onSelectionConfirmed, true\)/,
    'a real pane tap must be the only selection path that requests explicit ownership',
  );

  assert.match(
    source,
    /const selectPane = useCallback[\s\S]*requestPaneSelection\(pane, onSelectionConfirmed\);/,
    'existing action/radial activation must preserve the toolbar target',
  );
});

// When the finger first touches a pane, the toolbar target moves to that pane at once, but the
// engine does not switch symbol yet. Any pending switch is cancelled first.
test('pointer-down intent claims ownership without prematurely moving the full engine', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/useChartWindowsFeature.ts'),
    'utf8',
  );

  // Cut out only the claim function from the source text.
  const claimStart = source.indexOf('const claimToolbarTarget = useCallback');
  const claimEnd = source.indexOf('const selectPane = useCallback', claimStart);
  const claimSource = source.slice(claimStart, claimEnd);

  // The claim moves the toolbar target in the state and saves it, and never asks the engine to
  // switch.
  assert.ok(claimStart >= 0 && claimEnd > claimStart);
  assert.match(claimSource, /claimChartWindowToolbarTarget\(currentState, paneId\)/);
  assert.match(claimSource, /cancelPendingTransition\(\);[\s\S]*commitState\(nextState\)/);
  assert.doesNotMatch(claimSource, /onCommitContextRef\.current/);
});

// If the user taps a pane with another symbol and quickly presses a toolbar button, the button
// must wait for that tap's switch and then act on the tapped pane. It joins the pending
// confirmation instead of cancelling it.
test('an immediate toolbar press waits for a pending cross-context pane tap', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/useChartWindowsFeature.ts'),
    'utf8',
  );

  // Cut out only the run-on-target function. The pending tap must be checked before the current
  // state is read.
  const runStart = source.indexOf('const runOnToolbarTarget = useCallback');
  const updateStart = source.indexOf('const updateToolbarTargetContext = useCallback', runStart);
  const runSource = source.slice(runStart, updateStart);

  assert.ok(runStart >= 0 && updateStart > runStart);
  assert.ok(
    runSource.indexOf('const pendingToolbarTarget = pendingTransitionRef.current')
      < runSource.indexOf('const currentState = stateRef.current'),
    'pending tap intent must be checked before null/all broadcast state',
  );

  // A pending pane tap is detected, and the toolbar command is added to that tap's confirmation.
  assert.match(
    runSource,
    /pendingToolbarTarget\?\.kind === 'select-pane'[\s\S]*pendingToolbarTarget\.selectFromTap/,
  );

  assert.match(
    runSource,
    /pendingTransitionRef\.current = Object\.freeze\(\{[\s\S]*onSelectionConfirmed:[\s\S]*confirmToolbarTarget/,
    'the toolbar callback must join the pending confirmation instead of cancelling it',
  );
});

// A toolbar change (for example a new timeframe) for the target pane is saved only after the
// engine confirms the new chart. Quick changes in a row are merged into one change, so the pending
// tap target is not lost.
test('toolbar context updates commit only after the target global context confirms', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/useChartWindowsFeature.ts'),
    'utf8',
  );

  // Cut out only the context update function.
  const updateStart = source.indexOf('const updateToolbarTargetContext = useCallback');
  const updateEnd = source.indexOf('const toggleRemoval = useCallback', updateStart);
  const updateSource = source.slice(updateStart, updateEnd);

  // A pending tap selection is kept, quick changes are merged, the pending step records which pane
  // it is for, and the engine is asked to show the target pane's chart.
  assert.ok(updateStart >= 0 && updateEnd > updateStart);
  assert.match(updateSource, /pendingTapSelection[\s\S]*selectChartWindowPaneFromTap/);
  assert.match(
    updateSource,
    /const cumulativePatch = Object\.freeze[\s\S]*pendingToolbarUpdate\?\.toolbarContextPatch[\s\S]*updateToolbarTargetChartWindowContext\([\s\S]*toolbarTargetState,[\s\S]*cumulativePatch/,
    'rapid toolbar context changes must merge instead of losing the pending tap target',
  );

  assert.match(updateSource, /kind: 'update-toolbar-context'/);
  assert.match(updateSource, /expectedToolbarTargetPaneId: currentState\.toolbarTargetPaneId/);
  assert.match(updateSource, /toolbarTargetPaneIdToCommit/);
  assert.match(updateSource, /onCommitContextRef\.current\(targetPane\.symbol, targetPane\.timeframe\)/);

  // The new state is saved only when the confirmed step was a toolbar context update.
  assert.match(
    source,
    /if \(targetConfirmed\)[\s\S]*pendingTransition\.kind === 'update-toolbar-context'[\s\S]*commitState\(nextState\)/,
  );
});
