// =============================================================================
// FILE: useChartWindowVisualPreferences.test.ts
//
// Tests the per-pane look settings of split charts (chartWindowVisualPreferences.ts and the hook
// useChartWindowVisualPreferences.ts). The chart can be split into several chart windows (panes).
// Each pane keeps its own copy ("snapshot") of the look settings: chart type, colors, grid, price
// lines and so on. A change made with no pane picked goes to all panes; a change made after a pane
// was picked (confirmed) goes only to that pane.
//
// How it checks: the first three tests run the real functions on sample settings. The last test
// reads the hook, the chart screen, the split layout and the extra pane source files as text and
// searches for exact code patterns.
// =============================================================================

// Test tools, file reading helpers, and the functions under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import type { ChartWindowVisualPreferences } from './chartWindowVisualPreferences';
import {
  reconcileChartWindowVisualPreferences,
  syncChartWindowVisualPreferences,
} from './chartWindowVisualPreferences';

// Makes a full set of sample look settings. Only the grid switch and the chart type can be chosen;
// everything else is fixed.
const createPreferences = (
  showGrid: boolean,
  chartVisualType: ChartWindowVisualPreferences['chartVisualType'] = 'candles',
): ChartWindowVisualPreferences => ({
  // Chart type, the colors of every chart part, and the color scheme name.
  chartVisualType,
  chartColors: {
    background: '#000000',
    foreground: '#ffffff',
    grid: '#333333',
    candlesUptrend: '#00ff00',
    candlesDowntrend: '#ff0000',
    hollowBody: '#000000',
    barsUptrend: '#00ff00',
    barsDowntrend: '#ff0000',
    lineBody: '#00ff00',
  },
  chartColorScheme: 'green_on_black',

  // Which items show on the chart (ticker, price lines, grid, volumes, trade levels...).
  chartDisplay: {
    showTicker: true,
    showOHLC: true,
    showQuickTradingButtons: true,
    showLivePriceLine: true,
    showBidPriceLine: true,
    showAskPriceLine: false,
    showLastPriceLine: false,
    showGrid,
    periodSeparators: false,
    showTickVolumes: false,
    showRealVolumes: false,
    showObjectDescriptions: true,
    showTradeLevels: true,
    showTradeHistory: true,
    movableSymbolHeader: false,
  },

  // Other view switches: volume pane, drawing toolbar, one-click panel place, scroll lock,
  // auto-scale, lock/hide all drawings, which trades show, and which price the chart uses.
  chartViewportShowVolumePane: false,
  chartViewportShowDrawingToolbar: false,
  chartOneClickPanelAtBottom: false,
  chartVerticalScrollingLocked: false,
  chartAutoScaleEnabled: true,
  chartLockAll: false,
  chartHideAll: false,
  chartShowOnChart: { buyTrade: true, sellTrade: true, slTpLevels: true },
  priceSource: 'bid',
});

// With no pane picked, turning the grid off and switching to a line chart changes both panes.
test('untouched visual changes broadcast to both divided panes', () => {
  const initial = createPreferences(true);

  // Give both panes a starting copy, then apply the new settings with no picked pane.
  const split = reconcileChartWindowVisualPreferences(
    {},
    ['chart-window-1', 'chart-window-2'],
    initial,
  );

  const updated = syncChartWindowVisualPreferences(
    split,
    ['chart-window-1', 'chart-window-2'],
    null,
    createPreferences(false, 'line'),
  );

  // Both panes now have no grid and a line chart.
  assert.equal(updated['chart-window-1'].chartDisplay.showGrid, false);
  assert.equal(updated['chart-window-2'].chartDisplay.showGrid, false);
  assert.equal(updated['chart-window-1'].chartVisualType, 'line');
  assert.equal(updated['chart-window-2'].chartVisualType, 'line');
});

// With pane 1 picked, the new settings change pane 1 only. Pane 2 keeps its grid and candles.
test('confirmed visual changes update only the selected pane snapshot', () => {
  const initial = createPreferences(true);
  const split = reconcileChartWindowVisualPreferences(
    {},
    ['chart-window-1', 'chart-window-2'],
    initial,
  );

  // Apply the new settings with pane 1 picked.
  const updated = syncChartWindowVisualPreferences(
    split,
    ['chart-window-1', 'chart-window-2'],
    'chart-window-1',
    createPreferences(false, 'line'),
  );

  assert.equal(updated['chart-window-1'].chartDisplay.showGrid, false);
  assert.equal(updated['chart-window-1'].chartVisualType, 'line');
  assert.equal(updated['chart-window-2'].chartDisplay.showGrid, true);
  assert.equal(updated['chart-window-2'].chartVisualType, 'candles');
});

// When a pane is added, only the new pane gets the current settings; the old pane keeps its own.
// When a pane is closed, its settings are thrown away.
test('reconciliation removes closed panes and seeds only new panes', () => {
  const initial = createPreferences(true);
  const first = reconcileChartWindowVisualPreferences(
    {},
    ['chart-window-1'],
    initial,
  );

  // Open pane 2 while the grid is off: only pane 2 starts with the grid off.
  const split = reconcileChartWindowVisualPreferences(
    first,
    ['chart-window-1', 'chart-window-2'],
    createPreferences(false),
  );

  // Close pane 1: only pane 2's settings remain.
  const closed = reconcileChartWindowVisualPreferences(
    split,
    ['chart-window-2'],
    createPreferences(false),
  );

  assert.equal(split['chart-window-1'].chartDisplay.showGrid, true);
  assert.equal(split['chart-window-2'].chartDisplay.showGrid, false);
  assert.deepEqual(Object.keys(closed), ['chart-window-2']);
});

// When the active pane changes, the hook loads that pane's settings into the main chart. Changes
// are saved to the toolbar target pane. The chart screen passes the per-pane settings to the split
// layout, which gives the extra pane its own settings; the extra pane falls back to the global
// settings when it has none.
test('native split layout restores the active snapshot and overrides the auxiliary pane', () => {
  // The source text of the hook, the chart screen, the split layout and the extra pane.
  const hookSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/useChartWindowVisualPreferences.ts'),
    'utf8',
  );

  const screenSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );

  const layoutSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/components/ChartWindowsLayout.tsx'),
    'utf8',
  );

  const paneSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/components/AuxiliaryChartPane.tsx'),
    'utf8',
  );

  // Hook: when the active pane changes, its saved settings are applied to the main chart.
  assert.match(
    hookSource,
    /activePaneChanged[\s\S]*activePreferences[\s\S]*applyChartWindowVisualPreferences\(activePreferences\)/,
  );

  // Hook: changes are saved to the toolbar target pane (or to all panes when there is none).
  assert.match(
    hookSource,
    /syncChartWindowVisualPreferences\([\s\S]*state\.toolbarTargetPaneId,[\s\S]*currentPreferences/,
  );

  // Screen, layout and extra pane: the per-pane settings are passed down and used, with the global
  // settings as a fallback.
  assert.match(
    screenSource,
    /useChartWindowVisualPreferences\(chartWindows\.state\)[\s\S]*visualPreferencesByPane=\{chartWindowVisualPreferences\}/,
  );

  assert.match(layoutSource, /visualPreferences=\{auxiliaryVisualPreferences\}/);
  assert.match(paneSource, /visualPreferences \?\? globalVisualPreferences/);
});
