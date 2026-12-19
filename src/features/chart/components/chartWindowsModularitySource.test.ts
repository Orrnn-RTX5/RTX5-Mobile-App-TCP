// =============================================================================
// FILE: chartWindowsModularitySource.test.ts
//
// Tests how the split chart feature (two charts on one screen, called panes) is built and wired.
// The main chart (a heavy WebView, a small built-in browser) stays mounted, and a lighter second
// chart (auxiliary pane) is added next to it. The tests make sure the split logic lives in its own
// files, the main chart is never rebuilt when panes swap, each pane has its own chart and trade
// row, and taps, double taps and trades go to the right pane.
//
// How it checks: it reads the native chart screen, the split windows controller, the split layout,
// the auxiliary pane, the pane trade row and the chart WebView page as plain text, and searches
// for the key code. It does not run anything.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// The chart folder, and the source files most tests search, read once.
const chartDirectory = path.resolve(__dirname, '..');
const screenSource = readFileSync(path.join(chartDirectory, 'ChartScreen.native.tsx'), 'utf8');
const controllerSource = readFileSync(path.join(chartDirectory, 'useChartWindowsFeature.ts'), 'utf8');
const layoutSource = readFileSync(path.join(__dirname, 'ChartWindowsLayout.tsx'), 'utf8');

const webViewHtmlSource = readFileSync(
  path.join(chartDirectory, 'rendering', 'ChartWebViewHtml.ts'),
  'utf8',
);

// Rule: the split logic is in its own controller hook and layout component, and the chart screen
// only imports and uses them. This keeps the very large chart screen file from growing.
test('chart-window feature logic stays outside the large ChartScreen', () => {
  assert.match(controllerSource, /export function useChartWindowsFeature/);
  assert.match(layoutSource, /export const ChartWindowsLayout/);
  assert.match(screenSource, /from '.\/useChartWindowsFeature'/);
  assert.match(screenSource, /from '.\/components\/ChartWindowsLayout'/);
  assert.match(screenSource, /<ChartWindowsLayout/);
  assert.match(screenSource, /<ChartWindowManagerOverlay/);
  assert.match(screenSource, /onOpenChartWindows=\{handleOpenChartWindows\}/);
});

// Rule: the main chart and the second chart each have one fixed key, and the order on screen is
// swapped with reversed directions instead of reordering children. So switching panes never
// rebuilds the main chart WebView.
test('the full native chart retains one stable engine key during pane switches', () => {
  assert.match(layoutSource, /key="chart-window-active-engine"/);
  assert.match(layoutSource, /key="chart-window-auxiliary-engine"/);
  assert.match(layoutSource, /column-reverse/);
  assert.match(layoutSource, /row-reverse/);
  assert.doesNotMatch(layoutSource, /state\.panes\.map\([\s\S]*children/);
});

// Rule: split panes keep a see-through frame instead of a blue frame around the active pane, and
// the second pane has no active frame colour or active dot.
test('divided panes preserve their layout without blue selection frames', () => {
  const auxiliarySource = readFileSync(
    path.join(__dirname, 'AuxiliaryChartPane.tsx'),
    'utf8',
  );

  assert.match(layoutSource, /rendersAuxiliaryPane && styles\.transparentSplitFrame/);
  assert.match(layoutSource, /transparentSplitFrame:\s*\{[\s\S]*borderColor: 'transparent'/);
  assert.doesNotMatch(layoutSource, /borderColor: theme\.accent/);
  assert.match(auxiliarySource, /borderColor: 'transparent'/);
  assert.doesNotMatch(auxiliarySource, /active \? theme\.accent/);
  assert.doesNotMatch(auxiliarySource, /activeDot/);
});

// Rule: when the charts are stacked and the second pane ends up at the top (under the toolbar), a
// thin 1-pixel line is drawn at its top so the toolbar edge stays visible.
test('reversed stacked windows retain the toolbar boundary above the auxiliary pane', () => {
  assert.match(
    layoutSource,
    /const auxiliaryPaneTouchesToolbar =[\s\S]*rendersAuxiliaryPane[\s\S]*state\.layout === 'horizontal'[\s\S]*activeIndex > 0/,
  );

  assert.match(
    layoutSource,
    /\{auxiliaryPaneTouchesToolbar \? \([\s\S]*testID="chart-window-toolbar-separator"[\s\S]*GDark\.borderMedium : GLight\.borderMedium/,
  );

  assert.match(
    layoutSource,
    /toolbarBoundarySeparator:\s*\{[\s\S]*position: 'absolute',[\s\S]*top: 0,[\s\S]*left: 0,[\s\S]*right: 0,[\s\S]*height: 1/,
  );
});

// Rule: in full screen only the active pane is shown. The second pane is then not drawn, the
// layout uses a simple column, and the hidden pane is told it is not in focus so it stops its
// work.
test('fullscreen can maximize only the explicitly targeted production pane', () => {
  assert.match(layoutSource, /showOnlyActivePane\?: boolean/);
  assert.match(layoutSource, /const rendersAuxiliaryPane = isSplit && !showOnlyActivePane/);
  assert.match(layoutSource, /\{rendersAuxiliaryPane \? auxiliaryChart : null\}/);
  assert.match(
    layoutSource,
    /rendersAuxiliaryPane \? resolveDirection\(state, activeIndex\) : 'column'/,
  );

  assert.match(layoutSource, /isScreenFocused=\{isScreenFocused && rendersAuxiliaryPane\}/);
});

// Rule: a pane switch finishes only when the target is confirmed, or it is cancelled. There is no
// timer that could finish it later with the wrong saved chart settings.
test('pane handoff is confirmed without a timeout that can corrupt saved context', () => {
  assert.match(controllerSource, /targetConfirmed/);
  assert.match(controllerSource, /onCancelPendingContextRef\.current\(\)/);
  assert.doesNotMatch(controllerSource, /setTimeout/);
  assert.doesNotMatch(controllerSource, /CHART_WINDOW_CONTEXT_SWITCH_TIMEOUT/);
});

// Rule: the second pane gets its own symbol, timeframe, display settings, trade row and symbol
// picker. Its Buy and Sell buttons do not just select the pane; they trade through the pane's own
// trade row with its own trade permission check.
test('each auxiliary window receives its own symbol timeframe and trade row', () => {
  assert.match(layoutSource, /symbol=\{auxiliaryPane\.symbol\}/);
  assert.match(layoutSource, /timeframe=\{auxiliaryPane\.timeframe\}/);
  assert.match(
    layoutSource,
    /showTradeRow=\{[\s\S]*auxiliaryVisualPreferences\?\.chartDisplay\.showQuickTradingButtons[\s\S]*\?\? showTradeRow/,
  );

  assert.match(layoutSource, /visualPreferences=\{auxiliaryVisualPreferences\}/);
  assert.match(layoutSource, /renderTradeRow=\{renderAuxiliaryTradeRow\}/);
  assert.match(
    layoutSource,
    /const handleAuxiliarySymbolPress = useCallback\(\(\) => \{\s*if \(!auxiliaryPaneId\) return;\s*onOpenPaneSymbolPicker\?\.\(auxiliaryPaneId\);\s*\}, \[auxiliaryPaneId, onOpenPaneSymbolPicker\]\);/,
  );
  assert.match(layoutSource, /onSymbolPress=\{handleAuxiliarySymbolPress\}/);
  assert.match(layoutSource, /<ChartWindowTradeRow/);
  assert.match(
    layoutSource,
    /resolveExecutionOwnership=\{resolveAuxiliaryExecutionOwnership\}/,
  );

  assert.doesNotMatch(layoutSource, /onSell=\{\(\) => onSelectPane/);
  assert.doesNotMatch(layoutSource, /onBuy=\{\(\) => onSelectPane/);
});

// Rule: the layout reports where the second chart is on screen, together with its pane id, and the
// chart screen stores it. Menus for that pane are placed with it.
test('the layout forwards a measured frame with the auxiliary pane owner', () => {
  assert.match(layoutSource, /export type ChartWindowPaneFrame/);
  assert.match(layoutSource, /onAuxiliaryPaneFrameChange\?:/);
  assert.match(
    layoutSource,
    /onAuxiliaryPaneFrameChange\?\.\(\{ paneId: measuredPaneId, \.\.\.frame \}\)/,
  );

  assert.match(
    layoutSource,
    /onChartSurfaceFrameChange=\{handleAuxiliaryChartSurfaceFrameChange\}/,
  );

  assert.match(screenSource, /onAuxiliaryPaneFrameChange=\{setAuxiliaryChartPaneViewport\}/);
});

// Rule: a double tap on the second pane asks for the round tap menu (radial menu) for that pane.
// The chart screen first switches to the pane, checks that the pane, chart and login still match,
// cancels older waiting requests, and then places the menu at the matching point.
test('double-tapping either divided pane opens the radial menu for its confirmed context', () => {
  assert.match(layoutSource, /const handleAuxiliaryDoubleTap = useCallback/);
  assert.match(
    layoutSource,
    /onOpenPaneRadialMenu\(createChartWindowRadialMenuRequest\(currentPane, gesture\)\)/,
  );

  assert.match(layoutSource, /onDoublePress=\{handleAuxiliaryDoubleTap\}/);
  assert.match(screenSource, /chartWindows\.selectPaneFromTap\(request\.paneId, \(confirmedPane, confirmedContext\) =>/);
  assert.match(screenSource, /isChartWindowRadialMenuRequestConfirmed\([\s\S]*confirmedPane,[\s\S]*confirmedContext/);
  assert.match(screenSource, /request\.gesture\.ownerCredentialScopeKey !== getActiveBrokerCredentialScopeKey\(\)/);
  assert.match(screenSource, /cancelPendingChartWindowRadialMenu\(pending\.token\)/);
  assert.match(screenSource, /mapChartWindowGestureToMenuAnchor\([\s\S]*pending\.request\.gesture,[\s\S]*nextBounds/);
  assert.match(screenSource, /onOpenPaneRadialMenu=\{handleOpenChartWindowPaneRadialMenu\}/);
});

// Rule: inside the main chart WebView, a double tap opens the round menu only while the screen is
// split; otherwise it resets the auto scale as before. Double taps must come from the same chart
// data and split state. A single tap in split mode waits 430 ms before it selects the pane, so a
// double tap can cancel it. Both claim the toolbar for the main pane.
test('the full chart uses double-tap radial only while divided and keeps normal autoscale otherwise', () => {
  // Checks inside the WebView page script: split mode switch, double tap message, and data match.
  assert.match(webViewHtmlSource, /function setChartWindowSplitMode\(enabled\)/);
  assert.match(webViewHtmlSource, /type: 'CHART_DOUBLE_TAP'/);
  assert.match(webViewHtmlSource, /dataContextSig: lastInitDataContextSig \|\| ''/);
  assert.match(webViewHtmlSource, /previousTap\.dataContextSig === lastInitDataContextSig/);
  assert.match(webViewHtmlSource, /previousTap\.splitModeRevision === chartWindowSplitModeRevision/);
  assert.match(
    webViewHtmlSource,
    /if \(chartWindowSplitMode\) \{[\s\S]*emitChartDoubleTapAtPoint\(point\.x, point\.y\);[\s\S]*\} else \{[\s\S]*resetAutoScale\(\)/,
  );

  // Checks in the chart screen: it sets the split mode, ignores taps from old chart data, and
  // handles single and double taps in split mode.
  assert.match(screenSource, /typeof setChartWindowSplitMode === 'function'/);
  assert.match(screenSource, /msg\.dataContextSig !== chartDataContextSigRef\.current/);
  assert.match(
    screenSource,
    /msg\.type === 'CHART_TAP'[\s\S]*if \(chartWindows\.isSplit\) \{[\s\S]*scheduleFullPaneSelection\(msg\.dataContextSig\);[\s\S]*return;[\s\S]*msg\.type === 'CHART_DOUBLE_TAP'[\s\S]*cancelPendingFullPaneSelection\(\)/,
  );

  assert.match(
    screenSource,
    /CHART_WINDOW_FULL_PANE_SINGLE_TAP_DELAY_MS = 430[\s\S]*chartWindows\.claimToolbarTarget\(expectedPaneId\)[\s\S]*handleSelectChartWindowPane\(expectedPaneId\)/,
  );

  assert.match(
    screenSource,
    /msg\.type === 'CHART_DOUBLE_TAP'[\s\S]*cancelPendingFullPaneSelection\(\);[\s\S]*chartWindows\.claimToolbarTarget\([\s\S]*chartWindowsStateRef\.current\.activePaneId/,
    'full-pane radial actions must claim the same ownership as auxiliary radial actions',
  );

  assert.match(
    screenSource,
    /handleChartTapMenuDismiss[\s\S]*!chartWindowSplitModeRef\.current[\s\S]*openDrawingQuickActionsSheet\(\)/,
  );
});

// Rule: the toolbar target is claimed as soon as a finger touches either pane, before the tap is
// confirmed.
test('pointer-down ownership covers both divided window shells before tap confirmation', () => {
  assert.match(layoutSource, /onTouchStart=\{handleActivePaneTouchStart\}/);
  assert.match(layoutSource, /onPaneTouchStart=\{handleAuxiliaryPaneTouchStart\}/);
  assert.match(layoutSource, /onTapIntent=\{handleAuxiliaryPaneTouchStart\}/);
  assert.match(screenSource, /onClaimPane=\{chartWindows\.claimToolbarTarget\}/);
});

// Rule: the second pane may trade only while the chart screen is really in focus and not covered.
// The focus is kept in a box (a value kept between redraws without causing a redraw), so changes
// do not redraw the heavy chart screen.
test('secondary trade ownership requires immediate route focus and uncovered authentication without rerendering the heavy screen', () => {
  assert.match(screenSource, /const immediateFocusRef = useRef\(isScreenFocused && marketDemandAllowed\)/);
  assert.match(screenSource, /immediateFocusRef\.current = isScreenFocused && marketDemandAllowed/);
  assert.match(screenSource, /isTradeExecutionFocused=\{isTradeExecutionFocused\}/);
  assert.match(layoutSource, /focusResolver\(\) === true/);
  assert.match(layoutSource, /if \(!routeFocused \|\| !context\.paneId\) return false/);
});

// Rule: the trade permission function of the second pane is created once and reads the newest
// focus from a box. So fast price updates do not create a new function and redraw the trade row
// each time.
test('auxiliary quote cadence cannot recreate the production trade-row ownership callback', () => {
  const tradeRowSource = readFileSync(
    path.join(__dirname, 'ChartWindowTradeRow.tsx'),
    'utf8',
  );

  assert.match(
    layoutSource,
    /const resolveAuxiliaryExecutionOwnership = useCallback\([\s\S]*\}, \[\]\);/,
  );

  assert.match(layoutSource, /tradeExecutionFocusResolverRef\.current = isTradeExecutionFocused/);
  assert.doesNotMatch(layoutSource, /const isExecutionOwner = \(\) =>/);
  assert.match(
    tradeRowSource,
    /const isExecutionOwner = useCallback\([\s\S]*resolveExecutionOwnership\(context\)[\s\S]*\[context, resolveExecutionOwnership\]/,
  );

  assert.match(tradeRowSource, /isSymbolExecutionOwner=\{isExecutionOwner\}/);
});
