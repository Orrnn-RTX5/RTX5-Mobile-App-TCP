// =============================================================================
// FILE: parallelChannelTool.tsx
//
// Menu entry for the "Parallel Channel" drawing tool. The user picks it in the Drawing Tools sheet
// on the chart screen, then taps three points: two for the first line and one more for the
// distance of the second, parallel line. This file only describes the entry: its name, its icon
// and its tool id. The real drawing code runs inside the chart WebView (a small built-in browser)
// and lives in the parallel channel runtime file. The drawing tools index file collects this entry
// into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvParallelChannel } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Parallel Channel tool.
 * Used for drawing two parallel trend lines to identify upward, downward, or horizontal price channels.
 */
export const parallelChannelDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Parallel Channel',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvParallelChannel color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Parallel Channel',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'parallelChannel',
};
