// =============================================================================
// FILE: chartWindowVisualPreferences.ts
//
// Per-window look settings for the split chart screen (two chart windows at once). The app saves
// one set of chart look settings (chart type, colors, grid, volume pane, price source and so on).
// When the chart is split, each window ("pane") should keep its own copy of these settings, so
// changing the colors of one window does not change the other one. Main pieces, in order:
// - ChartWindowVisualPreferences: the settings one window keeps
// - cloneChartWindowVisualPreferences: a frozen (read-only) copy of those settings
// - buildChartWindowVisualPreferencesSignature: one text string that changes when any setting
//   changes, used to compare settings cheaply
// - reconcileChartWindowVisualPreferences: adds settings for new windows, drops closed windows
// - syncChartWindowVisualPreferences: copies a settings change to the right window(s)
// Used by useChartWindowVisualPreferences.ts and ChartWindowsLayout.tsx.
// =============================================================================

// Types only: the saved chart setting types and the "show on chart" options type.
import type {
  ChartColorScheme,
  ChartColorsConfig,
  ChartDisplaySettings,
  ChartVisualType,
} from '../../state/userPreferences/types';
import type { ChartShowOnChartSettings } from './chartShowOnChart';

/**
 * The look settings one chart window keeps: chart type (candles, line, area, Renko...), colors,
 * color theme, display options, which panels and toolbars show, scroll and zoom locks, lock or
 * hide all drawings, what extra items show on the chart, and whether prices use the bid (sell) or
 * ask (buy) price.
 */
export type ChartWindowVisualPreferences = Readonly<{
  chartVisualType: ChartVisualType;
  chartColors: ChartColorsConfig;
  chartColorScheme: ChartColorScheme;
  chartDisplay: ChartDisplaySettings;
  chartViewportShowVolumePane: boolean;
  chartViewportShowDrawingToolbar: boolean;
  chartOneClickPanelAtBottom: boolean;
  chartVerticalScrollingLocked: boolean;
  chartAutoScaleEnabled: boolean;
  chartLockAll: boolean;
  chartHideAll: boolean;
  chartShowOnChart: ChartShowOnChartSettings;
  priceSource: 'bid' | 'ask';
}>;

/**
 * Settings for each window, looked up by window id.
 */
export type ChartWindowVisualPreferencesByPane = Readonly<
  Record<string, ChartWindowVisualPreferences>
>;

/**
 * Makes a frozen copy of the settings. The nested objects (colors, display, show on chart) are
 * copied too, so a later change to the saved settings cannot change this window's copy.
 */
export const cloneChartWindowVisualPreferences = (
  preferences: ChartWindowVisualPreferences,
): ChartWindowVisualPreferences => Object.freeze({
  ...preferences,
  chartColors: Object.freeze({ ...preferences.chartColors }),
  chartDisplay: Object.freeze({ ...preferences.chartDisplay }),
  chartShowOnChart: Object.freeze({ ...preferences.chartShowOnChart }),
});

/**
 * Turns all settings into one JSON text. Two equal texts mean the settings are the same, which is
 * easier than comparing every field one by one.
 */
export const buildChartWindowVisualPreferencesSignature = (
  preferences: ChartWindowVisualPreferences,
): string => JSON.stringify([
  // Visual type is pane-local. Including it forces the auxiliary renderer to
  // repaint when that pane switches to Area or Renko.
  preferences.chartVisualType,
  preferences.chartColors,
  preferences.chartColorScheme,
  preferences.chartDisplay,
  preferences.chartViewportShowVolumePane,
  preferences.chartViewportShowDrawingToolbar,
  preferences.chartOneClickPanelAtBottom,
  preferences.chartVerticalScrollingLocked,
  preferences.chartAutoScaleEnabled,
  preferences.chartLockAll,
  preferences.chartHideAll,
  preferences.chartShowOnChart,
  preferences.priceSource,
]);

/**
 * Makes the per-window settings match the current window list. A new window gets a copy of the
 * fallback settings; a closed window's settings are dropped. Returns the same object when the list
 * already matches.
 */
export function reconcileChartWindowVisualPreferences(
  current: ChartWindowVisualPreferencesByPane,
  paneIds: readonly string[],
  fallback: ChartWindowVisualPreferences,
): ChartWindowVisualPreferencesByPane {
  // Check if any window has no settings yet, or if settings exist for a window that is gone.
  const paneIdSet = new Set(paneIds);
  const currentIds = Object.keys(current);
  const missingPane = paneIds.some((paneId) => !current[paneId]);
  const stalePane = currentIds.some((paneId) => !paneIdSet.has(paneId));

  // Everything already matches: keep the same object so nothing redraws.
  if (!missingPane && !stalePane) return current;

  // Build a fresh map: keep existing settings, give new windows a copy of the fallback.
  const next: Record<string, ChartWindowVisualPreferences> = {};
  paneIds.forEach((paneId) => {
    next[paneId] = current[paneId]
      ?? cloneChartWindowVisualPreferences(fallback);
  });

  return Object.freeze(next);
}

// Copies new settings (the user just changed a chart setting) into the windows that the toolbar
// acts on: every window when there is no toolbar target, or only the target window. Windows that
// already have the same settings are left alone.
/**
 * A null toolbar target is the untouched/broadcast state. Once a pane owns the
 * toolbar, only that pane receives later visual preference changes.
 */
export function syncChartWindowVisualPreferences(
  current: ChartWindowVisualPreferencesByPane,
  paneIds: readonly string[],
  toolbarTargetPaneId: string | null,
  preferences: ChartWindowVisualPreferences,
): ChartWindowVisualPreferencesByPane {
  // A frozen copy of the new settings and its comparison text.
  const nextPreferences = cloneChartWindowVisualPreferences(preferences);
  const nextSignature = buildChartWindowVisualPreferencesSignature(nextPreferences);

  // Which windows should receive the change.
  const targetIds = toolbarTargetPaneId === null
    ? paneIds
    : paneIds.filter((paneId) => paneId === toolbarTargetPaneId);

  // The toolbar target window no longer exists: change nothing.
  if (targetIds.length === 0) return current;

  // Start from a copy of the current map and remember if any window was updated.
  let changed = false;
  const next = { ...current };

  // For each target window, skip it when its settings are already the same as the new ones.
  targetIds.forEach((paneId) => {
    const previous = current[paneId];
    if (
      previous
      && buildChartWindowVisualPreferencesSignature(previous) === nextSignature
    ) {
      return;
    }

    // Otherwise give it the new settings.
    next[paneId] = nextPreferences;
    changed = true;
  });

  // Return a new frozen map only when something changed.
  return changed ? Object.freeze(next) : current;
}
