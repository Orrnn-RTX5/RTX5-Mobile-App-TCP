// =============================================================================
// FILE: fibZoneTool.tsx
//
// Menu entry for the "Fibonacci Retracement" drawing tool (tool id "fib"). The file name says
// "zone", but the user sees and uses it as Fibonacci Retracement: they pick it in the left drawing
// toolbar or the Drawing Tools sheet on the chart screen, then tap two points of a price move. The
// chart draws the retracement levels (such as 38.2% and 61.8%) between them. This file only
// describes the entry: its name, its icon and its tool id. The real drawing code runs inside the
// chart WebView (a small built-in browser) and lives in the fib zone runtime file. The drawing
// tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvFib } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Fib Time Zone tool.
 * Used to identify potential reversal points based on Fibonacci time intervals.
 */
export const fibZoneDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Fibonacci Retracement',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvFib color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Fibonacci Retracement',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'fib',
};
