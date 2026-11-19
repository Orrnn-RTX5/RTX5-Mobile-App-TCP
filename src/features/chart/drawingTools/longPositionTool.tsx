// =============================================================================
// FILE: longPositionTool.tsx
//
// Menu entry for the "Long Position" drawing tool (tool id "prediction"). A long position is a
// planned buy trade. The user picks the tool in the left drawing toolbar or the Drawing Tools
// sheet on the chart screen, then marks it on the chart. The chart shows the entry, the take
// profit (TP) and stop loss (SL) zones and the risk/reward numbers. It is only a drawing:
// no real order is sent. This file only describes the entry: its name, its icon and its tool id.
// The real drawing code runs inside the chart WebView (a small built-in browser) and lives in the
// long position runtime file. The drawing tools index file collects this entry into the tool
// lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvPrediction } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Long Position tool.
 * Used for planning and visualizing long trades, calculating risk/reward, take profit, and stop loss levels.
 */
export const longPositionDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Long Position',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvPrediction color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Position',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'prediction',
};
