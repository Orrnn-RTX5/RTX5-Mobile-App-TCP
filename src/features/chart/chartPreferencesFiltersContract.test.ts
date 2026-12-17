// =============================================================================
// FILE: chartPreferencesFiltersContract.test.ts
//
// Source checks for the Chart Preferences screen and its display switches (ticker, OHLC row, quick
// trade buttons, price lines, grid, period separators, object descriptions, trade levels, trade
// history, buy/sell/SL-TP filters, auto scale, vertical movement, one-click panel). Every switch
// must really reach the chart on both iOS and Android, and the rows must not toggle by accident
// while the user scrolls the list. How it checks: it reads the settings screen, the native Chart
// screen, the WebView chart script, the drawing tools script and the overlay builder as text and
// searches them with regular expressions. Nothing is run.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Each display switch is listed in settings and used by the chart.
/**
 * Chart Preferences → SHOW ON CHART / scale / trading filters must apply on
 * both iOS and Android through the shared native chart path (no platform fork
 * that leaves a toggle dead on one OS).
 */
test('every Chart Preferences display filter is listed and wired into the native chart', () => {
  // The five source files this test reads.
  const settingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const nativeSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const drawingSource = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');
  const overlaySource = readSource('src/features/chart/chartOverlays/buildPayload.ts');

  // The names of all display switches.
  const displayKeys = [
    'showTicker',
    'showOHLC',
    'showQuickTradingButtons',
    'showLivePriceLine',
    'showLastPriceLine',
    'showGrid',
    'showTickVolumes',
    'showRealVolumes',
    'periodSeparators',
    'showObjectDescriptions',
    'showTradeLevels',
    'showTradeHistory',
  ] as const;

  // Each one must appear as a row in the settings screen.
  for (const key of displayKeys) {
    assert.match(
      settingsSource,
      new RegExp(`key: '${key}'`),
      `ChartSettingsScreen must expose filter ${key}`,
    );
  }

  // The native Chart screen reads each display setting.
  // Shared RN consumption (both platforms use ChartScreen.native).
  assert.match(nativeSource, /chartDisplay\.showTicker/);
  assert.match(nativeSource, /chartDisplay\.showOHLC/);
  assert.match(nativeSource, /chartDisplay\.showQuickTradingButtons/);
  assert.match(nativeSource, /chartDisplay\.showLivePriceLine/);
  assert.match(nativeSource, /chartDisplay\.showLastPriceLine/);
  assert.match(nativeSource, /chartDisplay\.showGrid/);
  assert.match(nativeSource, /chartDisplay\.showTickVolumes/);
  assert.match(nativeSource, /chartDisplay\.showRealVolumes/);
  assert.match(nativeSource, /setChartVolumeConfig\(/);
  assert.match(htmlSource, /function setChartVolumeConfig\(/);
  assert.match(nativeSource, /chartDisplay\.periodSeparators/);
  assert.match(nativeSource, /chartDisplay\.showObjectDescriptions/);
  assert.match(nativeSource, /setShowObjectDescriptions\(/);

  // The "object descriptions" setting is applied before saved drawings are replayed, in both
  // places where that happens, so labels on drawings appear or hide correctly from the start.
  assert.ok(
    (nativeSource.match(
      /setShowObjectDescriptions\(\$\{chartDisplay\.showObjectDescriptions === true\}\);[\s\S]{0,180}setSerializedDrawings\(/g,
    ) ?? []).length >= 2,
    'object-description visibility must be applied before both saved-drawing replay paths',
  );

  // The trade history switch and the "show on chart" settings are passed to the overlay builder.
  assert.match(nativeSource, /chartShowOnChart/);
  assert.match(nativeSource, /chartDisplay\.showTradeHistory/);
  assert.match(nativeSource, /buildChartOverlayPayload\([\s\S]*showOnChart: chartShowOnChart/);

  // The overlay builder uses the buy, sell and SL/TP filters.
  // Trade side filters (buy / sell / SL·TP).
  assert.match(settingsSource, /CHART_TRADE_VISIBILITY_ITEMS\.map/);
  assert.match(settingsSource, /CHART_SHOW_ON_CHART_ITEMS/);
  assert.match(overlaySource, /showOnChart\.buyTrade/);
  assert.match(overlaySource, /showOnChart\.sellTrade/);
  assert.match(overlaySource, /showOnChart\.slTpLevels/);

  // Auto scale and vertical movement switches exist in settings, the one-click panel bottom/top
  // toggle is removed from Chart Preferences, and the chart sends auto scale and vertical lock to the WebView.
  // Scale toggles applied through the shared WebView bridge.
  assert.match(settingsSource, /setChartAutoScaleEnabled/);
  assert.match(settingsSource, /handleToggleChartVerticalMovement/);
  assert.doesNotMatch(settingsSource, /setChartOneClickPanelAtBottom|One Click panel at the bottom/);
  assert.match(nativeSource, /setChartAutoScaleEnabled\(\$\{isChartAutoScaleEnabled\}\)/);
  assert.match(nativeSource, /setVerticalScrollingLocked\(\$\{isVerticalScrollingLocked\}\)/);
  assert.match(nativeSource, /autoScale: isChartAutoScaleEnabled/);

  // The WebView script and the drawing tools have a real function to show or hide drawing labels.
  // Drawing-label preference has a real WebView + manager API (iOS + Android).
  assert.match(htmlSource, /function setShowObjectDescriptions\(enabled\)/);
  assert.match(htmlSource, /window\.setShowObjectDescriptions = setShowObjectDescriptions/);
  assert.match(drawingSource, /setShowObjectDescriptions = function/);
  assert.match(drawingSource, /this\._showObjectDescriptions/);

  // No code that applies these settings only on iOS.
  // No iOS-only dead branch that skips applying preferences.
  assert.doesNotMatch(
    nativeSource,
    /Platform\.OS === 'ios'[\s\S]{0,80}showObjectDescriptions/,
  );

  assert.doesNotMatch(
    settingsSource,
    /Platform\.OS === 'ios'[\s\S]{0,80}handleToggleChartDisplaySetting/,
  );
});

// The rows react on release (a normal tap), not on first touch. Otherwise a finger that starts a
// scroll on a row would toggle it.
test('Chart Preferences filter rows wait for release so vertical scrolling cannot toggle them', () => {
  const settingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');

  // Find the start of each row component and cut out its code.
  const toggleRowStart = settingsSource.indexOf('function ToggleRow(');
  const preferenceToggleRowStart = settingsSource.indexOf('function PreferenceToggleRow(');
  const actionPreferenceRowStart = settingsSource.indexOf('function ActionPreferenceRow(');
  const navRowStart = settingsSource.indexOf('function NavRow(');
  const stylesStart = settingsSource.indexOf('function makeStyles(');
  const toggleRowSource = settingsSource.slice(toggleRowStart, preferenceToggleRowStart);
  const preferenceToggleRowSource = settingsSource.slice(
    preferenceToggleRowStart,
    actionPreferenceRowStart,
  );

  const actionPreferenceRowSource = settingsSource.slice(actionPreferenceRowStart, navRowStart);
  const navRowSource = settingsSource.slice(navRowStart, stylesStart);

  // Every boundary must be found.
  assert.notEqual(toggleRowStart, -1);
  assert.notEqual(preferenceToggleRowStart, -1);
  assert.notEqual(actionPreferenceRowStart, -1);
  assert.notEqual(navRowStart, -1);
  assert.notEqual(stylesStart, -1);

  // Both switch rows flip the value on press with no press delay; their switch ignores touches
  // itself, and they do not act on touch-down.
  assert.match(toggleRowSource, /onPress=\{\(\) => onValueChange\(!enabled\)\}/);
  assert.match(toggleRowSource, /unstable_pressDelay=\{0\}/);
  assert.match(toggleRowSource, /pointerEvents="none"/);
  assert.doesNotMatch(toggleRowSource, /activateOnPressIn|activateOnTouchStart/);
  assert.match(preferenceToggleRowSource, /onPress=\{\(\) => onValueChange\(!enabled\)\}/);
  assert.match(preferenceToggleRowSource, /unstable_pressDelay=\{0\}/);
  assert.match(preferenceToggleRowSource, /pointerEvents="none"/);
  assert.doesNotMatch(preferenceToggleRowSource, /activateOnPressIn|activateOnTouchStart/);

  // Action rows and navigation rows also act on press, not on touch-down.
  assert.match(actionPreferenceRowSource, /onPress=\{onPress\}/);
  assert.doesNotMatch(actionPreferenceRowSource, /activateOnPressIn|activateOnTouchStart/);
  assert.match(navRowSource, /onPress=\{onPress\}/);
  assert.match(navRowSource, /unstable_pressDelay=\{0\}/);
  assert.doesNotMatch(navRowSource, /activateOnPressIn|activateOnTouchStart/);

  // Switches set an iOS background color (the color of the off state on iOS).
  assert.match(settingsSource, /ios_backgroundColor=/);
});
