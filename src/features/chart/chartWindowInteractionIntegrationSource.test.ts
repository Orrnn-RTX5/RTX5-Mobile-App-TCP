// =============================================================================
// FILE: chartWindowInteractionIntegrationSource.test.ts
//
// Tests that the split chart feature (two charts on one screen, called panes) is wired together
// correctly across many files. Each pane must keep its own drawings, its own menu commands, its
// own trade lines, and its own undo / redo, and a late tap must not undo a toolbar action.
//
// How it checks: it reads the source files as plain text and searches for the key calls and props
// that connect the parts. It does not run the screen.
//
// Files read: the native chart screen, the split layout, the second (auxiliary) pane, the live
// chart preview, the Objects screen, the split windows controller, and the drawing history.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text. Paths start from the project folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// All source files this test searches, read once.
const screenSource = readSource('src/features/chart/ChartScreen.native.tsx');
const layoutSource = readSource('src/features/chart/components/ChartWindowsLayout.tsx');
const auxiliarySource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
const objectsSource = readSource('src/features/chart/ObjectsScreen/ObjectsScreen.tsx');
const controllerSource = readSource('src/features/chart/useChartWindowsFeature.ts');
const historySource = readSource('src/features/chart/chartWindowDrawingHistory.ts');

// Rule: when the screen is split, drawings are copied per pane, and when it joins again they are
// merged back. The main chart shows only the active pane's drawings and ignores drawing messages
// from another pane. The second pane gets its own drawings and shows them locked (read-only).
test('pane-owned drawings are restored independently and rendered read-only in the inactive pane', () => {
  assert.match(screenSource, /expandChartDrawingsForSplitWindows\(/);
  assert.match(screenSource, /collapseChartDrawingsToSingleWindow\(/);
  assert.match(
    screenSource,
    /filterChartDrawingRecordsForCurrentChart\([\s\S]*chartWindows\.isSplit \? chartWindows\.activePane\.id : undefined/,
  );

  assert.match(screenSource, /replaceChartWindowPaneDrawings\(/);
  assert.match(
    screenSource,
    /chartWindows\.isSplit[\s\S]*msg\.chartWindowPaneId !== chartWindows\.activePane\.id/,
  );

  // The layout passes each second pane its own drawings (with a memoized empty fallback so
  // AuxiliaryChartPane never receives a fresh `[]` per render), and the preview draws them with
  // the drawing tools inside its WebView (a small built-in browser) with editing locked.
  assert.match(layoutSource, /const EMPTY_AUXILIARY_DRAWINGS: readonly PersistedChartDrawing\[\] = \[\];/);
  assert.match(layoutSource, /drawings=\{drawingsByPane\?\.\[auxiliaryPane\.id\] \?\? EMPTY_AUXILIARY_DRAWINGS\}/);
  assert.match(auxiliarySource, /drawings=\{drawings\}/);
  assert.match(previewSource, /new window\.DrawingToolsManager\(chart, series\)/);
  assert.match(previewSource, /setPreviewSerializedDrawings/);
  assert.match(previewSource, /manager\.setDrawingsLocked\(true\)/);
});

// Rule: the Objects screen (the list of drawings) knows which pane opened it. Its edits change
// only that pane's drawings and keep the other pane's drawings when saving.
test('Objects edits remain inside the pane that opened the More action', () => {
  assert.match(screenSource, /chartWindowPaneId,[\s\S]*chartWindowSplit: String\(chartWindows\.isSplit\)/);
  assert.match(objectsSource, /drawing\.chartWindowPaneId === chartWindowPaneId/);
  assert.match(objectsSource, /drawing\.chartWindowPaneId !== chartWindowPaneId/);
  assert.match(objectsSource, /setAllChartDrawingRecordsForSymbol\(symbol, \[\.\.\.retained, \.\.\.scopedNext\]\)/);
});

// Rule: menu commands like "scroll to last bar" or "reset view", and the SL/TP guide lines (stop
// loss / take profit), are sent to the right pane, and the preview knows these commands.
test('imperative More commands and protection guides reach the targeted preview panes', () => {
  assert.match(screenSource, /routeChartWindowViewportCommand/);
  assert.match(screenSource, /viewportCommandsByPane=\{chartWindowViewportCommands\}/);
  assert.match(screenSource, /overlayPriceLinesByPane=\{chartWindowProtectionPriceLinesByPane\}/);
  assert.match(layoutSource, /viewportCommand=\{viewportCommandsByPane\?\.\[auxiliaryPane\.id\]\}/);
  assert.match(layoutSource, /const EMPTY_AUXILIARY_OVERLAY_PRICE_LINES: readonly PreviewOverlayPriceLine\[\] = \[\];/);
  assert.match(layoutSource, /overlayPriceLines=\{overlayPriceLinesByPane\?\.\[auxiliaryPane\.id\] \?\? EMPTY_AUXILIARY_OVERLAY_PRICE_LINES\}/);
  assert.match(previewSource, /function applyPreviewWindowCommand\(commandType\)/);
  assert.match(previewSource, /commandType === 'scrollToLastBar'/);
  assert.match(previewSource, /commandType === 'resetViewport'/);
});

// Rule: open trades (positions) are passed down to every second pane. Each pane builds its trade
// lines from its own symbol and its own live bid/ask (sell/buy) prices, and shows them.
test('persisted positions reach every matching-symbol auxiliary pane with its local quote', () => {
  assert.match(screenSource, /<ChartWindowsLayout[\s\S]*positions=\{positions\}/);
  assert.match(layoutSource, /<AuxiliaryChartPane[\s\S]*positions=\{positions\}/);
  assert.match(auxiliarySource, /buildAuxiliaryChartTradeOverlayPriceLines\(\{/);
  assert.match(
    auxiliarySource,
    /symbol,[\s\S]*positions,[\s\S]*liveBid: bid,[\s\S]*liveAsk: ask,[\s\S]*showOnChart: chartShowOnChart/,
  );

  assert.match(
    auxiliarySource,
    /overlayPriceLines=\{combinedOverlayPriceLines\}/,
  );
});

// Rule: when the user moves to another pane that shows the same chart, the controller waits one
// screen frame before it confirms the toolbar target. This lets the new pane finish its update so
// the toolbar does not read old state.
test('same-context pane promotion waits one frame before reading pane-local menu state', () => {
  assert.match(controllerSource, /const confirmToolbarTargetAfterPaneCommit/);
  assert.match(
    controllerSource,
    /requestAnimationFrame\(\(\) => \{[\s\S]*confirmToolbarTarget\(confirmedPane, confirmedContext\)/,
  );
});

// Rule: a tap that selects the pane which is already active does nothing. Selecting a pane never
// closes the timeframe picker, the action menu or the trade panel. A repeated selection while a
// change is still waiting is ignored. So a late tap cannot cancel what the user just opened.
test('a delayed single tap cannot dismiss or replace an immediate toolbar action', () => {
  // Cut out the pane selection handler from the chart screen.
  const selectionStart = screenSource.indexOf(
    'const handleSelectChartWindowPane = useCallback',
  );

  const selectionEnd = screenSource.indexOf(
    'const cancelPendingChartWindowRadialMenu = useCallback',
    selectionStart,
  );

  const selectionSource = screenSource.slice(selectionStart, selectionEnd);

  assert.match(selectionSource, /currentState\.activePaneId === paneId/);
  assert.doesNotMatch(selectionSource, /hideChartTimeframePicker|hideActionSheet|snapTradeSheet/);
  assert.match(
    controllerSource,
    /pendingTransition\?\.targetPane\.id === paneId[\s\S]*pendingTransition\.kind === 'select-pane'[\s\S]*pendingTransition\.kind === 'update-toolbar-context'[\s\S]*return;/,
  );
});

// Rule: undo / redo use the per-pane drawing history, the zoom tool resets only the target pane,
// and the chart restores the chosen drawing tool after loading saved drawings.
test('split drawing undo redo zoom and tool restoration are pane aware', () => {
  assert.match(historySource, /getChartWindowDrawingHistoryKey/);
  assert.match(historySource, /undoChartWindowDrawingHistory/);
  assert.match(historySource, /redoChartWindowDrawingHistory/);
  assert.match(screenSource, /applyChartWindowDrawingHistoryAction\('undo'\)/);
  assert.match(screenSource, /applyChartWindowDrawingHistoryAction\('redo'\)/);
  assert.match(
    screenSource,
    /const handleZoomTool = useCallback[\s\S]*routeChartWindowViewportCommand\('resetViewport'\)/,
  );

  assert.match(
    screenSource,
    /setSerializedDrawings\([\s\S]*setDrawingTool\(\$\{JSON\.stringify\(bridgedTool\)\}/,
  );
});

// Rule: removing the symbol from favorites removes it on the phone, and also from the server
// watchlist when the user is logged in.
test('Remove from favorites updates both local and authenticated server state', () => {
  assert.match(screenSource, /removeQuoteSymbol\(chartSymbol\)/);
  assert.match(screenSource, /if \(isLoggedIn\) \{[\s\S]*removeServerWatchlistSymbol\(chartSymbol\)/);
});
