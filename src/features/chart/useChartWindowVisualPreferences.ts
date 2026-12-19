// =============================================================================
// FILE: useChartWindowVisualPreferences.ts
//
// React hook that gives each chart window its own look settings when the chart screen is split.
// The app has only one real chart engine, and it always reads the saved user settings store (chart
// type, colors, display options...). This hook keeps a separate copy of those settings for each
// window. When the user switches to another window, the hook writes that window's copy back into
// the store, so the main chart shows that window's look. When the user changes a setting, the hook
// copies it into the window(s) the toolbar acts on. Main pieces, in order:
// - applyChartWindowVisualPreferences: writes one window's settings into the store
// - useChartWindowVisualPreferences: the hook itself; returns the settings for each window
// The pure helper functions live in chartWindowVisualPreferences.ts. The chart window state comes
// from chartWindowState.ts.
// =============================================================================

// React hooks, the shallow compare helper for the Zustand settings store, the store itself, and
// the per-window settings helpers.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/shallow';

import { useUserPreferences } from '../../state/userPreferences';
import type { ChartWindowState } from './chartWindowState';
import {
  buildChartWindowVisualPreferencesSignature,
  cloneChartWindowVisualPreferences,
  reconcileChartWindowVisualPreferences,
  syncChartWindowVisualPreferences,
  type ChartWindowVisualPreferences,
  type ChartWindowVisualPreferencesByPane,
} from './chartWindowVisualPreferences';

// Also offer the settings types from here, so other files can import them from the hook.
export type {
  ChartWindowVisualPreferences,
  ChartWindowVisualPreferencesByPane,
} from './chartWindowVisualPreferences';

// Shallowly compares two plain preference records so unchanged nested objects keep their
// existing reference identity in the Zustand store and `useShallow` / `React.memo` consumers bail.
const areShallowEqualPreferenceRecords = <T extends object>(
  left: T,
  right: T,
): boolean => {
  if (left === right) {
    return true;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (let i = 0; i < leftKeys.length; i += 1) {
    const key = leftKeys[i];
    if (leftRecord[key] !== rightRecord[key]) {
      return false;
    }
  }
  return true;
};

type MutableChartWindowVisualPreferencesPatch = {
  -readonly [K in keyof ChartWindowVisualPreferences]?: ChartWindowVisualPreferences[K];
};

// Writes only the changed settings of one window into the saved settings store in one step.
// Nested objects are shallowly compared first so unchanged sub-objects preserve their identity,
// while changed sub-objects are copied so the store never shares an object with the window copy.
const applyChartWindowVisualPreferences = (
  preferences: ChartWindowVisualPreferences,
) => {
  const current = useUserPreferences.getState();
  const patch: MutableChartWindowVisualPreferencesPatch = {};
  let hasChanges = false;

  if (current.chartVisualType !== preferences.chartVisualType) {
    patch.chartVisualType = preferences.chartVisualType;
    hasChanges = true;
  }
  if (!areShallowEqualPreferenceRecords(current.chartColors, preferences.chartColors)) {
    patch.chartColors = { ...preferences.chartColors };
    hasChanges = true;
  }
  if (current.chartColorScheme !== preferences.chartColorScheme) {
    patch.chartColorScheme = preferences.chartColorScheme;
    hasChanges = true;
  }
  if (!areShallowEqualPreferenceRecords(current.chartDisplay, preferences.chartDisplay)) {
    patch.chartDisplay = { ...preferences.chartDisplay };
    hasChanges = true;
  }
  if (current.chartViewportShowVolumePane !== preferences.chartViewportShowVolumePane) {
    patch.chartViewportShowVolumePane = preferences.chartViewportShowVolumePane;
    hasChanges = true;
  }
  if (current.chartViewportShowDrawingToolbar !== preferences.chartViewportShowDrawingToolbar) {
    patch.chartViewportShowDrawingToolbar = preferences.chartViewportShowDrawingToolbar;
    hasChanges = true;
  }
  if (current.chartOneClickPanelAtBottom !== preferences.chartOneClickPanelAtBottom) {
    patch.chartOneClickPanelAtBottom = preferences.chartOneClickPanelAtBottom;
    hasChanges = true;
  }
  if (current.chartVerticalScrollingLocked !== preferences.chartVerticalScrollingLocked) {
    patch.chartVerticalScrollingLocked = preferences.chartVerticalScrollingLocked;
    hasChanges = true;
  }
  if (current.chartAutoScaleEnabled !== preferences.chartAutoScaleEnabled) {
    patch.chartAutoScaleEnabled = preferences.chartAutoScaleEnabled;
    hasChanges = true;
  }
  if (current.chartLockAll !== preferences.chartLockAll) {
    patch.chartLockAll = preferences.chartLockAll;
    hasChanges = true;
  }
  if (current.chartHideAll !== preferences.chartHideAll) {
    patch.chartHideAll = preferences.chartHideAll;
    hasChanges = true;
  }
  if (!areShallowEqualPreferenceRecords(current.chartShowOnChart, preferences.chartShowOnChart)) {
    patch.chartShowOnChart = { ...preferences.chartShowOnChart };
    hasChanges = true;
  }
  if (current.priceSource !== preferences.priceSource) {
    patch.priceSource = preferences.priceSource;
    hasChanges = true;
  }

  if (hasChanges) {
    useUserPreferences.setState(patch);
  }
};

// Keeps per-window look settings for the split chart and returns them, looked up by window id.
// Switching the active window loads that window's settings into the store; changing a setting
// updates the toolbar's target window(s).
/**
 * Keeps chart appearance transiently pane-local while the persisted preference
 * store continues to drive the one retained production engine. Activating a
 * pane restores its snapshot atomically; global preference edits are then
 * copied to either the confirmed pane or every untouched pane.
 */
export function useChartWindowVisualPreferences(
  state: ChartWindowState,
): ChartWindowVisualPreferencesByPane {
  // Read the current look settings from the store. useShallow means the screen only redraws when
  // one of these values really changes, not on every store update.
  const currentPreferences = useUserPreferences(
    useShallow((preferences) => ({
      chartVisualType: preferences.chartVisualType,
      chartColors: preferences.chartColors,
      chartColorScheme: preferences.chartColorScheme,
      chartDisplay: preferences.chartDisplay,
      chartViewportShowVolumePane: preferences.chartViewportShowVolumePane,
      chartViewportShowDrawingToolbar: preferences.chartViewportShowDrawingToolbar,
      chartOneClickPanelAtBottom: preferences.chartOneClickPanelAtBottom,
      chartVerticalScrollingLocked: preferences.chartVerticalScrollingLocked,
      chartAutoScaleEnabled: preferences.chartAutoScaleEnabled,
      chartLockAll: preferences.chartLockAll,
      chartHideAll: preferences.chartHideAll,
      chartShowOnChart: preferences.chartShowOnChart,
      priceSource: preferences.priceSource,
    })),
  );

  // useMemo remembers a calculated value and only recalculates when the listed inputs change.
  // Here: one text that sums up all current settings, for cheap comparison.
  const currentSignature = useMemo(
    () => buildChartWindowVisualPreferencesSignature(currentPreferences),
    [currentPreferences],
  );

  // The ids of all chart windows, in screen order.
  const paneIds = useMemo(
    () => state.panes.map((pane) => pane.id),
    [state.panes],
  );

  // useState is a value the hook remembers; changing it redraws the screen. At start every window
  // gets a frozen copy of the current settings.
  const [preferencesByPane, setPreferencesByPane] = useState<
    ChartWindowVisualPreferencesByPane
  >(() => Object.freeze(Object.fromEntries(
    paneIds.map((paneId) => [
      paneId,
      cloneChartWindowVisualPreferences(currentPreferences),
    ]),
  )));

  // useRef is a box that keeps a value between redraws without causing a redraw. These boxes hold:
  // the latest per-window map, the last active window id, and the last settings text seen in the
  // store.
  const preferencesByPaneRef = useRef(preferencesByPane);
  const activePaneIdRef = useRef(state.activePaneId);
  const lastGlobalSignatureRef = useRef(currentSignature);

  // Keep the box in step with the remembered map on every redraw.
  preferencesByPaneRef.current = preferencesByPane;

  // useLayoutEffect runs after a render but before the screen is painted, and again when the
  // listed values change. Running before paint avoids one frame with the wrong chart look.
  useLayoutEffect(() => {
    // First make sure every window has settings and closed windows are removed.
    let next = reconcileChartWindowVisualPreferences(
      preferencesByPaneRef.current,
      paneIds,
      currentPreferences,
    );

    // Did the user just switch to the other window?
    const activePaneChanged = activePaneIdRef.current !== state.activePaneId;

    // The user switched windows: load the new active window's settings into the store.
    if (activePaneChanged) {
      activePaneIdRef.current = state.activePaneId;

      // The new window's saved copy (or the current settings if it has none yet).
      const activePreferences = next[state.activePaneId]
        ?? cloneChartWindowVisualPreferences(currentPreferences);
      const activeSignature = buildChartWindowVisualPreferencesSignature(activePreferences);

      // Remember this as the latest store value, so the store write below is not seen as a user
      // change.
      lastGlobalSignatureRef.current = activeSignature;

      // Only write to the store when the window's settings differ from what the store has now.
      if (activeSignature !== currentSignature) {
        applyChartWindowVisualPreferences(activePreferences);
      }

    // Same window, but the store settings changed (the user changed a chart setting): copy the
    // change into the toolbar's target window(s).
    } else if (lastGlobalSignatureRef.current !== currentSignature) {
      next = syncChartWindowVisualPreferences(
        next,
        paneIds,
        state.toolbarTargetPaneId,
        currentPreferences,
      );

      lastGlobalSignatureRef.current = currentSignature;
    }

    // Save and redraw only when the per-window map really changed.
    if (next !== preferencesByPaneRef.current) {
      preferencesByPaneRef.current = next;
      setPreferencesByPane(next);
    }

  // Run again when the settings, the window list, the active window or the toolbar target change.
  }, [
    currentPreferences,
    currentSignature,
    paneIds,
    state.activePaneId,
    state.toolbarTargetPaneId,
  ]);

  // Give the per-window settings to the screen (used to draw the second window).
  return preferencesByPane;
}
