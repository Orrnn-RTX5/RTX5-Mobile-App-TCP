// =============================================================================
// FILE: chartWindowSymbolPickerSource.test.ts
//
// Tests the symbol name tap on the second chart pane when the chart screen is split. Tapping the
// symbol name (EURUSD, XAUUSD...) on a pane must first make that pane active, wait until the
// switch is confirmed, and only then open the normal symbol picker. If the user leaves or does
// something else in between, the waiting picker open is thrown away.
//
// How it checks: it reads the chart screen, the split windows controller and the split layout as
// plain text and searches for the key code that links them.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// The chart folder, and the three source files read once as text.
const chartDirectory = path.resolve(__dirname);

const screenSource = readFileSync(
  path.join(chartDirectory, 'ChartScreen.native.tsx'),
  'utf8',
);

const controllerSource = readFileSync(
  path.join(chartDirectory, 'useChartWindowsFeature.ts'),
  'utf8',
);

const layoutSource = readFileSync(
  path.join(chartDirectory, 'components', 'ChartWindowsLayout.tsx'),
  'utf8',
);

// Rule: the layout sends the pane id when its symbol is tapped, the chart screen handles it, and
// the picker opens only after the pane switch is confirmed with the same pane, symbol and
// timeframe. The picker reads its latest settings at that moment, not old ones.
test('auxiliary symbol taps activate their pane before opening the existing picker', () => {
  assert.match(
    layoutSource,
    /onOpenPaneSymbolPicker\?: \(paneId: string\) => void/,
  );

  assert.match(
    layoutSource,
    /const handleAuxiliarySymbolPress = useCallback\(\(\) => \{\s*if \(!auxiliaryPaneId\) return;\s*onOpenPaneSymbolPicker\?\.\(auxiliaryPaneId\);\s*\}, \[auxiliaryPaneId, onOpenPaneSymbolPicker\]\);/,
  );

  assert.match(
    layoutSource,
    /onSymbolPress=\{handleAuxiliarySymbolPress\}/,
  );

  assert.match(
    screenSource,
    /onOpenPaneSymbolPicker=\{handleOpenChartWindowPaneSymbolPicker\}/,
  );

  // Cut out the chart screen's handler for this tap.
  const handlerStart = screenSource.indexOf(
    'const handleOpenChartWindowPaneSymbolPicker = useCallback',
  );

  const handlerEnd = screenSource.indexOf(
    'const handleOpenTimeframePicker = useCallback',
    handlerStart,
  );

  assert.notEqual(handlerStart, -1);
  assert.notEqual(handlerEnd, -1);
  const handlerSource = screenSource.slice(handlerStart, handlerEnd);

  // The handler selects the pane as a tap, checks the confirmed pane matches, then opens the
  // picker.
  assert.match(
    handlerSource,
    /chartWindows\.selectPaneFromTap\(paneId, \(confirmedPane\) => \{[\s\S]*confirmedPane\.id !== paneId[\s\S]*confirmedPane\.symbol !== chartSymbol[\s\S]*confirmedPane\.timeframe !== chartTimeframe[\s\S]*confirmedPaneSymbolPickerRef\.current\(\)/,
    'the picker must wait for pane-selection confirmation',
  );

  // The picker function is stored in a box that is refreshed on each redraw, so the confirmation
  // always calls the newest version.
  assert.match(
    screenSource,
    /confirmedPaneSymbolPickerRef\.current = openSymbolPickerForActivePane/,
    'confirmation must read the latest picker config after the context render',
  );
});

// Rule: the controller keeps one waiting pane switch with its "confirmed" callback. It calls the
// callback only after the target symbol and timeframe are really shown. Cancelling (screen blur or
// a newer tap) clears the waiting switch so the picker never opens late.
test('pane-selection confirmation is transactional and discarded on cancellation', () => {
  // The select function accepts an optional callback that gets the pane and its confirmed chart.
  assert.match(
    controllerSource,
    /selectPane: \([\s\S]*paneId: string,[\s\S]*onSelectionConfirmed\?: \([\s\S]*pane: ChartWindowPane,[\s\S]*confirmedContext: ChartWindowContextSnapshot,[\s\S]*\) => void,[\s\S]*\) => void/,
  );

  // The waiting switch is saved together with its target pane and callback.
  assert.match(
    controllerSource,
    /pendingTransitionRef\.current = \{[\s\S]*kind: 'select-pane'[\s\S]*targetPane: pane,[\s\S]*onSelectionConfirmed/,
  );

  // When the target is confirmed, the state is updated and then the callback runs.
  assert.match(
    controllerSource,
    /if \(targetConfirmed\)[\s\S]*commitState\(selectChartWindowPane\([\s\S]*pendingTransition\.onSelectionConfirmed\?\.\([\s\S]*pendingTransition\.targetPane,[\s\S]*\{ symbol, timeframe \}/,
    'the callback may run only after the target symbol and timeframe are confirmed',
  );

  // Cancel bumps a version number, clears the waiting switch and tells the screen.
  assert.match(
    controllerSource,
    /const cancelPendingTransition = useCallback\(\(\) => \{\s*toolbarConfirmationRevisionRef\.current \+= 1;\s*pendingTransitionRef\.current = null;\s*onCancelPendingContextRef\.current\(\)/,
    'blur or a superseding interaction must discard the pending picker open',
  );
});
