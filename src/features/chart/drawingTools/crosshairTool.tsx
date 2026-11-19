// =============================================================================
// FILE: crosshairTool.tsx
//
// Menu entry for the "Crosshair" tool. It is the first button of the left drawing toolbar and the
// first row of the Drawing Tools sheet on the chart screen. When it is picked, touching the chart
// shows cross lines with the exact price and time under the finger. It draws nothing that stays on
// the chart. This file only describes the entry: its name, its icon and its tool id. The crosshair
// runtime file for the chart WebView is empty, because the crosshair is built into the main chart
// script. The drawing tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick.
import React from 'react';
import { TvCrosshair } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Enables the crosshair cursor for inspecting exact price and time values on the chart.
 * This tool does not create persistent drawings.
 */
export const crosshairDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Crosshair',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvCrosshair color={color} />,

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'crosshair',
};
