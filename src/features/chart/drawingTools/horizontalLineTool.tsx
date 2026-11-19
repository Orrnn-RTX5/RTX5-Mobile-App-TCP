// =============================================================================
// FILE: horizontalLineTool.tsx
//
// Menu entry for the "Horizontal Line" drawing tool. The user picks it in the Drawing Tools sheet
// on the chart screen, then taps the chart. A flat line is drawn across the whole chart at that
// price. This file only describes the entry: its name, its icon and its tool id. The real drawing
// code runs inside the chart WebView (a small built-in browser) and lives in the horizontal line
// runtime file. The drawing tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvHorizontalLine } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Horizontal Line tool.
 * Used for marking specific price levels, such as support and resistance.
 */
export const horizontalLineDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Horizontal Line',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvHorizontalLine color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Horizontal Line',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'horizontalLine',
};
