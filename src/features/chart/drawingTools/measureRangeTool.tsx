// =============================================================================
// FILE: measureRangeTool.tsx
//
// Menu entry for the measure tool, shown to the user as "Scale" (tool id "measure"). The user
// picks it in the left drawing toolbar or the Drawing Tools sheet on the chart screen, then marks
// two points. The chart draws a box between them with a label: price change, percent change,
// number of bars and the time between the points. This file only describes the entry: its name,
// its icon and its tool id. The real drawing code runs inside the chart WebView (a small built-in
// browser) and lives in the measure range runtime file. The drawing tools index file collects this
// entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvMeasure } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Measure Range tool.
 * Used for measuring the precise price and time differences between two points on the chart.
 */
export const measureRangeDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Scale',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvMeasure color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Scale',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'measure',
};
