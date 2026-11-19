// =============================================================================
// FILE: highlightBoxTool.tsx
//
// Menu entry for the "Highlight Box" drawing tool (tool id "brush"). The user picks it in the
// Drawing Tools sheet on the chart screen, then marks an area of the chart. The chart covers that
// area with a soft colored box to make it stand out. This file only describes the entry: its name,
// its icon and its tool id. The real drawing code runs inside the chart WebView (a small built-in
// browser) and lives in the highlight box runtime file. The drawing tools index file collects this
// entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvBrush } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Highlight Box (Rectangle) tool.
 * Used for visually marking specific areas of interest or consolidation zones on the chart.
 */
export const highlightBoxDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Highlight Box',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvBrush color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Highlight',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'brush',
};
