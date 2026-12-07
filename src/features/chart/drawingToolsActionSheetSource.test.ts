// =============================================================================
// FILE: drawingToolsActionSheetSource.test.ts
//
// Tests the Drawing Tools sheet of the chart: the list that slides up when the user opens drawing
// tools. It holds all tools (trend line, Fibonacci, rectangle, text and more), the undo / redo
// commands, and management commands (select, lock, hide, delete drawings). A shorter "quick" sheet
// opens on a double tap on an empty chart and holds only management commands.
//
// How it checks: mostly by reading the drawing tools list file, the single tool files and the
// native chart screen as plain text, cutting out parts, and searching for labels, conditions and
// wiring. The last test also runs the real "close the sheet first" helper with a fake action.
//
// The chart is drawn in a WebView (a small built-in browser); the app sends commands into it as
// small script calls, and the WebView sends messages back (for example a request to open a menu).
// =============================================================================

// Test tools, the file reading helpers, and the helper that closes the sheet before a tool is
// used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { dismissBeforeDrawingToolsSelection } from './drawingTools/actionSheetSelection';

// Reads a project file as text. Paths start from the project folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Rule: the sheet lists every supported tool with its expected label, starts with undo / redo,
// then all tools, then the utility commands. The magnet mode label follows its current state.
test('drawing tools action sheet exposes the full supported tool set', () => {
  // The main drawing tools list file and the single tool files whose labels are checked.
  const source = readSource('src/features/chart/drawingTools/index.ts');
  const arrowSource = readSource('src/features/chart/drawingTools/arrowMarkerTool.tsx');
  const ellipseSource = readSource('src/features/chart/drawingTools/ellipseTool.tsx');
  const extendedLineSource = readSource('src/features/chart/drawingTools/extendedLineTool.tsx');
  const fibExtensionSource = readSource('src/features/chart/drawingTools/fibExtensionTool.tsx');
  const fibSource = readSource('src/features/chart/drawingTools/fibZoneTool.tsx');
  const freehandSource = readSource('src/features/chart/drawingTools/freehandBrushTool.tsx');
  const horizontalRaySource = readSource('src/features/chart/drawingTools/horizontalRayTool.tsx');
  const measureSource = readSource('src/features/chart/drawingTools/measureRangeTool.tsx');
  const magnetSource = readSource('src/features/chart/drawingTools/magnetModeTool.tsx');
  const rectangleSource = readSource('src/features/chart/drawingTools/rectangleTool.tsx');
  const redoSource = readSource('src/features/chart/drawingTools/redoDrawingTool.tsx');
  const undoSource = readSource('src/features/chart/drawingTools/undoDrawingTool.tsx');

  // Cut the list file into parts: sheet tools, commands, toolbar tools, and the sheet builder.
  const sheetOptions = source.slice(
    source.indexOf('export const DRAWING_SHEET_OPTIONS'),
    source.indexOf('export const DRAWING_TOOL_COMMANDS'),
  );

  const commandOptions = source.slice(
    source.indexOf('export const DRAWING_TOOL_COMMANDS'),
    source.indexOf('export const DRAWING_TOOL_SIDEBAR_GROUPS'),
  );

  const toolbarOptions = source.slice(
    source.indexOf('export const DRAWING_TOOL_OPTIONS'),
    source.indexOf('export const DRAWING_SHEET_OPTIONS'),
  );

  const actionSheetFactory = source.slice(
    source.indexOf('export function createDrawingToolsActionSheetActions'),
  );

  // The toolbar tools include text, extended line and horizontal ray, and the sheet includes all
  // of them.
  assert.match(toolbarOptions, /\btextLabelDrawingTool\b/);
  assert.match(toolbarOptions, /\bextendedLineDrawingTool\b/);
  assert.match(toolbarOptions, /\bhorizontalRayDrawingTool\b/);
  assert.match(sheetOptions, /\.\.\.DRAWING_TOOL_OPTIONS/);

  // Each tool shows its expected name in the sheet.
  assert.match(arrowSource, /actionLabel:\s*'Arrow \/ Marker'/);
  assert.match(ellipseSource, /actionLabel:\s*'Circle \/ Ellipse'/);
  assert.match(extendedLineSource, /actionLabel:\s*'Extended Line'/);
  assert.match(fibSource, /actionLabel:\s*'Fibonacci Retracement'/);
  assert.match(fibExtensionSource, /actionLabel:\s*'Fibonacci Extension'/);
  assert.match(freehandSource, /actionLabel:\s*'Freehand Brush'/);
  assert.match(horizontalRaySource, /actionLabel:\s*'Horizontal Ray'/);
  assert.match(measureSource, /actionLabel:\s*'Scale'/);
  assert.match(rectangleSource, /actionLabel:\s*'Rectangle'/);
  assert.match(undoSource, /actionLabel:\s*'Undo Drawing'/);
  assert.match(redoSource, /actionLabel:\s*'Redo Drawing'/);

  // Undo comes before redo, both form the "history" group, and the sheet builds history, tools,
  // then utility commands in that order.
  assert.match(commandOptions, /undoDrawingToolAction[\s\S]*redoDrawingToolAction/);
  assert.match(source, /key:\s*'history'[\s\S]*undoDrawingToolAction[\s\S]*redoDrawingToolAction/);
  assert.match(actionSheetFactory, /const historyCommands = DRAWING_TOOL_COMMANDS\.filter/);
  assert.match(
    actionSheetFactory,
    /return \[\s*\.\.\.historyCommands\.map\(buildCommandAction\)[\s\S]*\.\.\.DRAWING_SHEET_OPTIONS\.map[\s\S]*\.\.\.utilityCommands\.map\(buildCommandAction\)/,
  );

  // The classic sheet keeps its original roster; selection-management rows are
  // double-tap-quick-menu-only.
  assert.doesNotMatch(actionSheetFactory.slice(0, actionSheetFactory.indexOf('export function createDrawingQuickActionsSheetActions')), /selectionCommands/);

  // Sheet rows do not fire on touch down (so scrolling the list does not pick a tool by mistake).
  assert.doesNotMatch(actionSheetFactory, /activateOnPressIn:\s*true/);
  assert.match(source, /\bmagnetModeDrawingToolAction\b/);
  assert.match(magnetSource, /actionLabel:\s*\(\{ drawingMagnetMode \}\)/);

  // These newer tools must all be in the sheet.
  for (const toolDefinition of [
    'horizontalLineDrawingTool',
    'verticalLineDrawingTool',
    'rayDrawingTool',
    'arrowMarkerDrawingTool',
    'parallelChannelDrawingTool',
    'fibExtensionDrawingTool',
    'rectangleDrawingTool',
    'ellipseDrawingTool',
    'freehandBrushDrawingTool',
    'highlightBoxDrawingTool',
    'patternPathDrawingTool',
    'pitchforkDrawingTool',
    'shortPositionDrawingTool',
    'stickerDrawingTool',
  ]) {
    assert.match(sheetOptions, new RegExp(`\\b${toolDefinition}\\b`));
  }
});

// Rule: management commands show or turn off based on the chart's drawings. Undo / redo need
// history, selected-drawing commands need a selection, bulk commands need drawings, and "Show All"
// / "Unlock All" only show when some drawings are hidden or locked one by one. The chart screen
// asks before deleting all drawings and sends the commands into the chart WebView.
test('drawing-management options stay conditional on chart drawing state', () => {
  // The list file, its command part, and every management command file.
  const source = readSource('src/features/chart/drawingTools/index.ts');
  const commandOptions = source.slice(
    source.indexOf('export const DRAWING_TOOL_COMMANDS'),
    source.indexOf('export const DRAWING_TOOL_SIDEBAR_GROUPS'),
  );

  const undoSource = readSource('src/features/chart/drawingTools/undoDrawingTool.tsx');
  const redoSource = readSource('src/features/chart/drawingTools/redoDrawingTool.tsx');
  const selectSource = readSource('src/features/chart/drawingTools/selectDrawingTool.tsx');
  const deleteSelectedSource = readSource('src/features/chart/drawingTools/deleteSelectedDrawingTool.tsx');
  const lockSelectedSource = readSource('src/features/chart/drawingTools/lockSelectedDrawingTool.tsx');
  const hideSelectedSource = readSource('src/features/chart/drawingTools/hideSelectedDrawingTool.tsx');
  const showAllSource = readSource('src/features/chart/drawingTools/showAllDrawingsTool.tsx');
  const unlockAllSource = readSource('src/features/chart/drawingTools/unlockAllDrawingsTool.tsx');
  const lockAllSource = readSource('src/features/chart/drawingTools/lockAllDrawingsTool.tsx');
  const hideAllSource = readSource('src/features/chart/drawingTools/hideAllDrawingsTool.tsx');
  const clearSource = readSource('src/features/chart/drawingTools/clearDrawingsTool.tsx');

  // Full command roster, in sheet order.
  assert.match(
    commandOptions,
    /undoDrawingToolAction[\s\S]*redoDrawingToolAction[\s\S]*selectDrawingToolAction[\s\S]*deleteSelectedDrawingToolAction[\s\S]*lockSelectedDrawingToolAction[\s\S]*hideSelectedDrawingToolAction[\s\S]*zoomToFitDrawingToolAction[\s\S]*lockAllDrawingsDrawingToolAction[\s\S]*unlockAllDrawingsToolAction[\s\S]*hideAllDrawingsDrawingToolAction[\s\S]*showAllDrawingsToolAction[\s\S]*clearDrawingsDrawingToolAction/,
  );

  // Undo/redo only enabled when their history stacks have entries.
  assert.match(undoSource, /isDisabled:\s*\(\{ canUndoDrawing \}\) => canUndoDrawing === false/);
  assert.match(redoSource, /isDisabled:\s*\(\{ canRedoDrawing \}\) => canRedoDrawing === false/);

  // Select shows only when there are drawings. Delete selected is red (danger), needs a selection,
  // and shows only with drawings. Lock and hide selected need a selection too.
  // Selection management rows require drawings; per-selection rows require a selection.
  assert.match(selectSource, /actionLabel:\s*'Select Drawing'/);
  assert.match(selectSource, /isVisible:\s*\(\{ hasDrawings \}\) => hasDrawings !== false/);
  assert.match(deleteSelectedSource, /actionLabel:\s*'Delete Selected Drawing'/);
  assert.match(deleteSelectedSource, /danger:\s*true/);
  assert.match(deleteSelectedSource, /isDisabled:\s*\(\{ hasSelectedDrawing \}\) => hasSelectedDrawing !== true/);
  assert.match(deleteSelectedSource, /isVisible:\s*\(\{ hasDrawings \}\) => hasDrawings !== false/);
  assert.match(
    lockSelectedSource,
    /selectedDrawingLocked \? 'Unlock Selected Drawing' : 'Lock Selected Drawing'/,
  );

  assert.match(lockSelectedSource, /isDisabled:\s*\(\{ hasSelectedDrawing \}\) => hasSelectedDrawing !== true/);
  assert.match(hideSelectedSource, /actionLabel:\s*'Hide Selected Drawing'/);
  assert.match(hideSelectedSource, /isDisabled:\s*\(\{ hasSelectedDrawing \}\) => hasSelectedDrawing !== true/);

  // The classic Drawing Tools sheet keeps its original fixed roster with
  // Delete All Drawings last; the conditional visibility below applies to the
  // double-tap quick menu.
  assert.match(
    source.slice(source.indexOf('const CLASSIC_UTILITY_COMMAND_KEYS'), source.indexOf('export function createDrawingToolsCommandHandlers')),
    /'zoomToFit',\s*'toggleMagnetMode',\s*'stayInDrawingMode',\s*'lockAllDrawings',\s*'hideAllDrawings',\s*'clearDrawings',/,
  );

  // Lock all and hide all show only with drawings.
  // Bulk rows hide with no drawings; Show All / Unlock All appear only for
  // individually hidden/locked drawings while the global toggles are off.
  assert.match(lockAllSource, /isVisible:\s*\(\{ hasDrawings \}\) => hasDrawings !== false/);
  assert.match(hideAllSource, /isVisible:\s*\(\{ hasDrawings \}\) => hasDrawings !== false/);
  assert.match(showAllSource, /hasDrawings !== false && !chartHideAll && hasHiddenDrawings === true/);
  assert.match(unlockAllSource, /hasDrawings !== false && !chartLockAll && hasLockedDrawings === true/);
  assert.match(clearSource, /actionLabel:\s*'Delete All Drawings'/);
  assert.match(clearSource, /isVisible:\s*\(\{ hasDrawings \}\) => hasDrawings !== false/);

  // Delete all asks with a red confirm alert first.
  // ChartScreen wiring: delete-all confirms first, selected-drawing commands
  // reach the WebView engine, and the engine's menu request opens the sheet.
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartSource, /onClearDrawings:\s*handleRequestDeleteAllDrawings/);
  assert.match(
    chartSource,
    /const handleRequestDeleteAllDrawings = useCallback\(\(\) => \{[\s\S]*?Alert\.alert\([\s\S]*?t\('Delete All Drawings'\)[\s\S]*?style: 'destructive'/,
  );

  // Selected-drawing commands are sent into the chart WebView, and a menu request message from the
  // WebView opens the sheet for the selected drawing with the current undo state.
  assert.match(chartSource, /injectChartScript\('removeSelectedDrawing\(\);'\)/);
  assert.match(chartSource, /injectChartScript\('setSelectedDrawingHidden\(true\);'\)/);
  assert.match(chartSource, /injectChartScript\('clearDrawingSelection\(\);'\)/);
  assert.match(chartSource, /injectChartScript\('unlockAllDrawings\(\);'\)/);
  assert.match(chartSource, /msg\.type === 'DRAWING_ACTION_MENU_REQUEST'/);
  assert.match(chartSource, /openSelectedDrawingActionSheet\(/);
  assert.match(chartSource, /msg\.selectedDrawingId/);
  assert.match(chartSource, /msg\.canUndo === true/);

  // Empty-chart double-tap shortcut: quick sheet carries only the management
  // commands, reuses the exact same handlers as the full sheet, and ONLY opens
  // when at least one drawing is visibly present on the chart.
  assert.match(chartSource, /msg\.type === 'DRAWING_QUICK_ACTIONS_REQUEST'/);
  assert.match(
    chartSource,
    /const hasVisibleChartDrawings = useMemo\([\s\S]*?!chartHideAll && chartDrawingRecords\.some\(\(record\) => record\.hidden !== true\)/,
  );
  assert.match(
    chartSource,
    /const openDrawingQuickActionsSheet = useCallback\(\(\) => \{[\s\S]*?if \(!hasChartDrawings\)[\s\S]*?if \(!hasVisibleChartDrawings\)[\s\S]*?createDrawingQuickActionsSheetActions\(/,
  );
  assert.match(
    chartSource,
    /const handleChartTapMenuDismiss = useCallback\(\(\) => \{[\s\S]*?hasChartDrawings[\s\S]*?hasVisibleChartDrawings[\s\S]*?openDrawingQuickActionsSheet\(\)/,
  );
  assert.match(
    chartSource,
    /msg\.type === 'DRAWING_QUICK_ACTIONS_REQUEST'[\s\S]*?reportedVisibleCount <= 0 \|\| !hasVisibleChartDrawings[\s\S]*?openDrawingQuickActionsSheet\(\)/,
  );
  // Radial dismiss double-tap shortcut must also require at least one drawing actually visible in
  // the WebView viewport when tap 1 opened the radial, clear its timestamp after an iOS stay-open
  // timeframe tap, and accept explicit user-initiated empty drawing syncs (`msg.allowEmptySync`).
  assert.match(
    chartSource,
    /const handleChartTapMenuDismiss = useCallback\(\(\) => \{[\s\S]*?const openedVisibleDrawingCount = chartTapMenuVisibleDrawingCountRef\.current;[\s\S]*?openedVisibleDrawingCount > 0[\s\S]*?openDrawingQuickActionsSheet\(\)/,
  );
  assert.match(
    chartSource,
    /msg\.type === 'CHART_TAP'[\s\S]*?chartTapMenuVisibleDrawingCountRef\.current =[\s\S]*?msg\.visibleDrawingCount[\s\S]*?chartTapMenuOpenedAtRef\.current = Date\.now\(\);/,
  );
  assert.match(
    chartSource,
    /msg\.allowEmptySync !== true/,
  );
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.match(
    htmlSource,
    /type: 'CHART_TAP'[\s\S]*?visibleDrawingCount: visibleDrawingCount/,
  );

  // The quick sheet uses only the allowed command keys and the same handlers as the full sheet.
  const quickFactory = source.slice(
    source.indexOf('export function createDrawingQuickActionsSheetActions'),
  );

  assert.match(
    quickFactory,
    /QUICK_ACTION_COMMAND_KEYS\.has\(definition\.key\)[\s\S]*onPress: commandHandlers\[definition\.key\]/,
  );

  // Every management command key must be in the quick sheet's allowed list.
  for (const quickKey of [
    "'undoDrawing'",
    "'redoDrawing'",
    "'selectDrawing'",
    "'deleteSelectedDrawing'",
    "'lockSelectedDrawing'",
    "'hideSelectedDrawing'",
    "'lockAllDrawings'",
    "'unlockAllDrawings'",
    "'hideAllDrawings'",
    "'showAllDrawings'",
    "'clearDrawings'",
  ]) {
    assert.ok(
      source
        .slice(source.indexOf('const QUICK_ACTION_COMMAND_KEYS'), source.indexOf('export function createDrawingQuickActionsSheetActions'))
        .includes(quickKey),
      `quick actions must include ${quickKey}`,
    );
  }
});

// Rule: each tool row in the sheet selects that tool on the chart. The sheet is searchable, large,
// shows up to 12 rows, opens at once with the MT5-style slide (MetaTrader 5), keeps full height
// when the keyboard opens, and runs the row action without waiting for the close. It is preloaded
// again each time it closes, and opens through a ready-made preview when possible, with no timers.
test('blank drawing search keeps every tool directly selectable on the chart', () => {
  // Cut out the sheet builder, the set-tool handler, the sheet settings, the open handler and the
  // preload code.
  const drawingSource = readSource('src/features/chart/drawingTools/index.ts');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const actionSheetFactory = drawingSource.slice(
    drawingSource.indexOf('export function createDrawingToolsActionSheetActions'),
  );

  const setToolHandler = chartSource.slice(
    chartSource.indexOf('const handleSetTool = useCallback'),
    chartSource.indexOf('const handleClearDrawings = useCallback'),
  );

  const drawingSheetConfig = chartSource.slice(
    chartSource.indexOf('const drawingToolsActionSheetConfig'),
    chartSource.indexOf('const handleOpenDrawingTools'),
  );

  const drawingSheetHandler = chartSource.slice(
    chartSource.indexOf('const handleOpenDrawingTools'),
    chartSource.indexOf('const handleOpenSettingsScreen'),
  );

  const drawingSheetPreload = chartSource.slice(
    chartSource.indexOf("preloadScopedActionSheet('chart', drawingToolsActionSheetConfig)"),
    chartSource.indexOf('const handleOpenDrawingTools'),
  );

  // A tool row calls the select-tool function with its tool, and the chart uses its set-tool
  // handler.
  assert.match(
    actionSheetFactory,
    /DRAWING_SHEET_OPTIONS\.map\(\(definition\) => \(\{[\s\S]*onPress:\s*\(\) => config\.onSelectTool\(definition\.tool\)/,
  );

  assert.match(chartSource, /onSelectTool:\s*handleSetTool/);

  // The set-tool handler saves the tool, turns drawing input on or off, and sends the tool to the
  // WebView.
  assert.match(setToolHandler, /setActiveTool\(tool\)/);
  assert.match(setToolHandler, /setChartDrawingInputActive\(nextDrawingInputActive\)/);
  assert.match(setToolHandler, /injectChartScript\(`setDrawingTool\(/);

  // Sheet settings: search, row count, size, instant open with the MT5 slide, keyboard and action
  // timing.
  assert.match(drawingSheetConfig, /searchable:\s*true/);
  assert.match(drawingSheetConfig, /maximumVisibleActionRows:\s*12/);
  assert.match(drawingSheetConfig, /detent:\s*'large'/);
  assert.match(drawingSheetConfig, /instantOpen:\s*true/);
  assert.match(drawingSheetConfig, /entryMotion:\s*'mt5Slide'/);
  assert.doesNotMatch(drawingSheetConfig, /entryMotion:\s*'instant'/);
  assert.match(drawingSheetConfig, /keepFullHeightOnKeyboard:\s*true/);
  assert.match(drawingSheetConfig, /runActionAfterClose:\s*false/);

  // When the chart sheet closes, the drawing sheet is preloaded again for the next open.
  assert.match(
    drawingSheetPreload,
    /useUIState\.subscribe\(\(state, previousState\) => \{[\s\S]*previousState\.scopedActionSheets\.chart !== null[\s\S]*state\.scopedActionSheets\.chart === null[\s\S]*preloadScopedActionSheet\('chart', drawingToolsActionSheetConfig\)/,
  );

  // Open: show the kept preview first; if it was accepted, take over the real sheet after the
  // first frame. If not, cancel the preview and open the sheet directly. Both close the tap menu
  // first.
  assert.match(
    drawingSheetHandler,
    /requestRetainedActionSheetPreview\(drawingToolsVisualKey\)[\s\S]*commitRetainedActionSheetPreview\([\s\S]*retainedRevision,[\s\S]*drawingToolsVisualKey,[\s\S]*\)[\s\S]*if \(retainedRevealAccepted\) \{[\s\S]*scheduleAfterFirstFrame\(adoptDrawingToolsSheet\)[\s\S]*return;/,
  );

  assert.match(
    drawingSheetHandler,
    /cancelRetainedActionSheetPreview\(retainedRevision\);[\s\S]*adoptDrawingToolsSheet\(\)/,
  );

  assert.match(
    drawingSheetHandler,
    /const adoptDrawingToolsSheet = \(\) => \{[\s\S]*closeChartTapMenu\(\);[\s\S]*showChartActionSheet\(drawingToolsActionSheetConfig\);[\s\S]*scheduleChartActionSheetContextReset\(\);/,
  );

  // No older smooth-open helper, no frame waits and no timers in the open handler.
  assert.doesNotMatch(drawingSheetHandler, /openChartActionSheetSmoothly/);
  assert.doesNotMatch(drawingSheetHandler, /requestAnimationFrame|setTimeout/);
});

// Rule: when the user picks a row, the sheet closes first and only then the tool is applied. This
// avoids the tool starting while the sheet still covers the chart.
test('every drawing action dismisses the sheet before applying its selection', () => {
  // Wrap one fake action and press it: "dismiss" must come before "apply".
  const calls: string[] = [];
  const [wrappedAction] = dismissBeforeDrawingToolsSelection(
    [{ label: 'Trend Line', onPress: () => calls.push('apply') }],
    () => calls.push('dismiss'),
  );

  wrappedAction.onPress?.();

  assert.deepEqual(calls, ['dismiss', 'apply']);

  // The chart screen wraps its sheet actions with this helper and closes the sheet with it.
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const drawingActions = chartSource.slice(
    chartSource.indexOf('const drawingToolsActions = useMemo'),
    chartSource.indexOf('const drawingToolsVisualKey'),
  );

  assert.match(
    drawingActions,
    /dismissBeforeDrawingToolsSelection\([\s\S]*createDrawingToolsActionSheetActions\([\s\S]*hideChartActionSheet/,
  );
});
