// =============================================================================
// FILE: shortPositionTool.tsx
//
// Menu entry for the "Short Position" drawing tool. A short position is a planned sell trade. The
// user picks the tool in the Drawing Tools sheet on the chart screen, then marks two points. The
// chart shows the trade zones with a label of the price move and percent. It is only a drawing: no
// real order is sent. This file only describes the entry: its name, its icon and its tool id. The
// real drawing code runs inside the chart WebView (a small built-in browser) and lives in the
// short position runtime file. The drawing tools index file collects this entry into the tool
// lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvShortPosition } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Short Position tool.
 * Used for planning and visualizing short trades, calculating risk/reward, take profit, and stop loss levels.
 */
export const shortPositionDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Short Position',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvShortPosition color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Short Position',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'shortPosition',
};
