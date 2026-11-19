// =============================================================================
// FILE: ChartSymbolPickerSheet.tsx
//
// The bottom sheet where the user picks a symbol (EURUSD, XAUUSD...) for the chart. This component
// is the "host": it is placed once at the top of the app (next to the global action sheet host in
// the tabs layout) and stays mounted all the time, hidden. The Chart screen does not draw it.
// Instead it calls the symbol picker controller (chartSymbolPickerSheetController) to preload the
// rows, show or hide the sheet. This host listens to that controller and draws the shared
// ActionSheet with its settings. Keeping it mounted and outside the Chart screen means it opens at
// once and does not redraw every time the chart redraws.
// =============================================================================

// Imports: React, the shared bottom sheet, and the controller functions that own the sheet state.
import React, { memo, useEffect, useSyncExternalStore } from 'react';

import { ActionSheet } from '../../../ui/components/ActionSheet/ActionSheet';
import {
  disposeChartSymbolPickerSheet,
  getChartSymbolPickerSheetSnapshot,
  hideChartSymbolPickerSheet,
  subscribeChartSymbolPickerSheet,
  type ChartSymbolPickerSheetConfig,
} from '../chartSymbolPickerSheetController';

// Settings used before any symbol list was loaded: no rows and a placeholder name.
// The host remains mounted before preload; this no-row config keeps that first
// hidden render valid without inventing a real symbol-picker identity.
const emptyConfig: ChartSymbolPickerSheetConfig = Object.freeze({
  actions: [],
  visualKey: 'chart.symbolPicker.uninitialized',
});

// The always-mounted symbol picker sheet (see the file note above). memo = skip redrawing when the
// props did not change (this host has no props).
/** Dedicated top-level host: Symbol Picker stays pre-mounted outside ChartScreen renders. */
export const ChartSymbolPickerSheetHost = memo(function ChartSymbolPickerSheetHost() {
  // Read the controller state (rows, visible or not, host number) and redraw when it changes.
  // useSyncExternalStore = a React hook that reads a value kept outside React and redraws on
  // change.
  const current = useSyncExternalStore(
    subscribeChartSymbolPickerSheet,
    getChartSymbolPickerSheetSnapshot,
    getChartSymbolPickerSheetSnapshot,
  );

  // Use the empty settings until the Chart screen preloads the real symbol list.
  const config = current.config ?? emptyConfig;

  // Dispose only when the dedicated host truly leaves the tree, not whenever
  // ChartScreen rerenders or hides the retained sheet.
  useEffect(() => () => disposeChartSymbolPickerSheet(), []);

  // The bottom sheet. Defaults: full height and opening at once, unless the settings say
  // otherwise.
  return (
    <ActionSheet

      // The controller raises this number after each real open and close. A new key makes React
      // build a fresh sheet, so the next open starts clean (Android could otherwise reuse the old
      // final position).
      key={`chart-symbol-picker-host:${current.hostEpoch}`}
      {...config}
      detent={config.detent ?? 'large'}
      instantOpen={config.instantOpen ?? true}
      visible={current.visible}

      // Closing (swipe down, back button, tap outside) tells the controller to hide the sheet.
      onClose={hideChartSymbolPickerSheet}
    />
  );
});

// Also export the settings type for files that use this host.
export type { ChartSymbolPickerSheetConfig };
