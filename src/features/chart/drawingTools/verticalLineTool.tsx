// =============================================================================
// FILE: verticalLineTool.tsx
//
// Menu entry for the "Vertical Line" drawing tool. The user picks it in the Drawing Tools sheet on
// the chart screen, then taps the chart once. An up-and-down line is drawn through the whole chart
// at that time. This file only describes the entry: its name, its icon and its tool id. The real
// drawing code runs inside the chart WebView (a small built-in browser) and lives in the vertical
// line runtime file. The drawing tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvVerticalLine } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Vertical Line tool.
 * Used for marking specific points in time on the chart, such as economic events or session opens.
 */
export const verticalLineDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Vertical Line',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvVerticalLine color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Vertical Line',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'verticalLine',
};
