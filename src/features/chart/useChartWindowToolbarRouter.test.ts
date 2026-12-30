// =============================================================================
// FILE: useChartWindowToolbarRouter.test.ts
//
// Tests the chart window toolbar router (useChartWindowToolbarRouter.ts) and how the chart screen
// uses it. The chart can be split into several chart windows (panes). There is one shared toolbar
// at the top. When the user taps a toolbar button, the router first confirms which pane (or all
// panes) the command is for, then runs the command for that target.
//
// It protects: every toolbar command goes through the router, the router always runs the newest
// handler, timeframe and fullscreen behave correctly with panes, and SL/TP and drawing modes stay
// with the pane that started them.
//
// How it checks: it reads the router and the chart screen source as text and searches for exact
// code patterns. Nothing is run.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The source text of the router and of the chart screen.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/useChartWindowToolbarRouter.ts'),
  'utf8',
);

const screenSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
  'utf8',
);

// The router knows every command: crosshair, timeframe, SL/TP, one-click trading, drawings,
// settings and more.
test('shared chart toolbar enumerates every pane-routed command', () => {
  for (const command of ['crosshair', 'timeframe', 'pending', 'sltp', 'oneClick', 'replay', 'drawings', 'settings', 'indicators', 'more']) {
    assert.match(source, new RegExp(`'${command}'`));
  }
});

// The router keeps the newest handlers in a ref (a box that keeps a value between redraws) and
// calls the handler from it after the target is confirmed. Otherwise a handler made during an
// older redraw could run with old values. The confirmation says "all panes" or "one pane" and
// lists the target pane ids.
test('confirmed pane handoff executes the latest handler instead of a stale closure', () => {
  assert.match(source, /const handlersRef = useRef\(handlers\)/);
  assert.match(source, /handlersRef\.current = handlers/);
  assert.match(
    source,
    /runOnToolbarTarget\(\(confirmation\) => \{[\s\S]*handlersRef\.current\[action\]\(confirmation\)/,
  );

  assert.match(source, /mode: 'all' \| 'pane'/);
  assert.match(source, /targetPaneIds: readonly string\[\]/);
});

// Every button in the compact top toolbar calls the router with its command name, and the screen
// connects the router to the chart windows' target picker.
test('every shared top-toolbar control routes through confirmed window ownership', () => {
  // Cut out the toolbar drawing part (pinned right More + 2-page scrollable controls) of the chart screen source.
  const toolbarSource = screenSource.slice(
    screenSource.indexOf('const renderCompactHeaderPinnedMoreButton'),
    screenSource.indexOf('const renderChartTradeSheetTopHeader'),
  );

  // Each toolbar command must be sent through the router by name.
  for (const command of ['more', 'crosshair', 'timeframe', 'pending', 'oneClick', 'replay', 'drawings', 'settings', 'indicators']) {
    assert.match(
      toolbarSource,
      new RegExp(`routeChartWindowToolbarAction\\('${command}'\\)`),
    );
  }

  assert.match(
    screenSource,
    /useChartWindowToolbarRouter\([\s\S]*chartWindows\.runOnToolbarTarget/,
  );
});

// Fullscreen lives in the "More" menu (there is no separate fullscreen button). Before a pane is
// picked, a new timeframe is applied to all panes. In fullscreen with a picked pane, only that
// pane is shown.
test('timeframe broadcasts before selection and fullscreen isolates after selection', () => {
  // The fullscreen item in the More menu closes the sheet, then switches fullscreen.
  assert.match(
    screenSource,
    /const chartMoreActions = useMemo\([\s\S]*label: t\(isChartExpanded \? 'Exit fullscreen' : 'Fullscreen'\)[\s\S]*hideChartActionSheet\(\);\s*handleToggleChartExpanded\(\);/,
  );

  assert.doesNotMatch(screenSource, /accessibilityLabel="Toggle Fullscreen"/);

  // With no pane picked, the new timeframe goes to every pane.
  assert.match(
    screenSource,
    /chartWindows\.toolbarTargetPaneId === null[\s\S]*chartWindows\.state\.panes[\s\S]*chartWindows\.updateToolbarTargetContext\(\{ timeframe: nextTimeframe \}\)/,
  );

  // Fullscreen shows only the picked pane.
  assert.match(
    screenSource,
    /showOnlyActivePane=\{[\s\S]*isChartExpanded && chartWindows\.toolbarTargetPaneId !== null/,
  );
});

// Direct SL/TP mode and drawing tools remember which pane started them. When the user moves to
// another pane, the SL/TP draft is cleared and the drawing tool is turned off, so an action never
// lands on the wrong chart.
test('pane-scoped SL/TP and drawing modes retain the confirmed owner only', () => {
  // SL/TP mode and drawing tools save the pane that confirmed them, and the router uses them.
  assert.match(
    screenSource,
    /const handleActivateDirectChartProtection = useCallback\(\([\s\S]*confirmation: ChartWindowToolbarTargetConfirmation[\s\S]*chartDirectProtectionOwnerPaneIdRef\.current =[\s\S]*resolveChartWindowCommandOwnerPaneId\(confirmation\)[\s\S]*runImmediateAction\('chart\.sltp\.direct'/,
  );

  assert.match(
    screenSource,
    /const handleOpenDrawingTools = useCallback\(\([\s\S]*confirmation: ChartWindowToolbarTargetConfirmation[\s\S]*chartDrawingToolOwnerPaneIdRef\.current =[\s\S]*resolveChartWindowCommandOwnerPaneId\(confirmation\)[\s\S]*runImmediateAction\('chart\.drawingTools\.open'/,
  );

  assert.match(
    screenSource,
    /useChartWindowToolbarRouter\([\s\S]*sltp: handleActivateDirectChartProtection[\s\S]*drawings: handleOpenDrawingTools/,
  );

  // When the active pane changes away from the owner pane, the mode is released.
  assert.match(
    screenSource,
    /shouldReleaseChartWindowOwnedAction\(protectionOwnerPaneId, activePaneId\)[\s\S]*clearChartDirectProtectionDraft\(\)/,
  );

  assert.match(
    screenSource,
    /shouldReleaseChartWindowOwnedAction\(drawingOwnerPaneId, activePaneId\)[\s\S]*setActiveTool\(CHART_NO_DRAWING_TOOL\)/,
  );
});
