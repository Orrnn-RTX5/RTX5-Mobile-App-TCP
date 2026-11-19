// =============================================================================
// FILE: textLabelTool.tsx
//
// Menu entry for the "Text Label" drawing tool (tool id "text"). The user picks it in the left
// drawing toolbar or the Drawing Tools sheet on the chart screen, then taps the chart once. A
// small text tag is pinned to that price and time. This file only describes the entry: its name,
// its icon and its tool id. The real drawing code runs inside the chart WebView (a small built-in
// browser) and lives in the text label runtime file. The drawing tools index file collects this
// entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvText } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Text Label tool.
 * Used for adding text annotations that are anchored to a specific point on the chart.
 */
export const textLabelDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Text Label',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvText color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Text',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'text',
};
