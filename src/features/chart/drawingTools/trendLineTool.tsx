// =============================================================================
// FILE: trendLineTool.tsx
//
// Menu entry for the "Trend Line" drawing tool (tool id "trendline"). The user picks it in the
// left drawing toolbar or the Drawing Tools sheet on the chart screen, then taps two points. A
// straight line is drawn between them. This file only describes the entry: its name, its icon and
// its tool id. The real drawing code runs inside the chart WebView (a small built-in browser) and
// lives in the trend line runtime file. The drawing tools index file collects this entry into the
// tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvTrendLine } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Trend Line tool.
 * Used for drawing diagonal lines to identify price trends and potential support/resistance levels.
 */
export const trendLineDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Trend Line',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvTrendLine color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Trend Line',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'trendline',
};
