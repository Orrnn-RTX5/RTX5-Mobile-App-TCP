// =============================================================================
// FILE: gannFanTool.tsx
//
// Menu entry for the "Gann Fan" drawing tool. The user picks it in the Drawing Tools sheet on the
// chart screen, then taps two points. The chart draws a fan of lines at fixed Gann angles starting
// from the first point. This file only describes the entry: its name, its icon and its tool id.
// The real drawing code runs inside the chart WebView (a small built-in browser) and lives in the
// Gann fan runtime file. The drawing tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvGannFan } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Gann Fan tool.
 * Projects a fan of Gann angle rays (1x1, 2x1, 1x2, ...) from a pivot to gauge
 * support and resistance over time.
 */
export const gannFanDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Gann Fan',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvGannFan color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Gann Fan',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'gannFan',
};
