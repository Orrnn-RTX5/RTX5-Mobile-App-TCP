// =============================================================================
// FILE: rayTool.tsx
//
// Menu entry for the "Ray" drawing tool. The user picks it in the Drawing Tools sheet on the chart
// screen, then taps two points. The line starts at the first point, goes through the second and
// continues to the chart edge. This file only describes the entry: its name, its icon and its tool
// id. The real drawing code runs inside the chart WebView (a small built-in browser) and lives in
// the ray runtime file. The drawing tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvRay } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Ray tool.
 * Used for drawing a line that starts at a specific point and extends infinitely in one direction.
 */
export const rayDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Ray',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvRay color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Ray',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'ray',
};
