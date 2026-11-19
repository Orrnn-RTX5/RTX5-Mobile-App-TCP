// =============================================================================
// FILE: pitchforkTool.tsx
//
// Menu entry for the "Pitchfork" drawing tool (Andrews' Pitchfork). The user picks it in the
// Drawing Tools sheet on the chart screen, then taps three points. The chart draws a middle line
// from the first point and two parallel side lines through the others. This file only describes
// the entry: its name, its icon and its tool id. The real drawing code runs inside the chart
// WebView (a small built-in browser) and lives in the pitchfork runtime file. The drawing tools
// index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvPitchfork } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Andrews' Pitchfork tool.
 * Used for identifying potential support and resistance levels based on three points.
 */
export const pitchforkDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Pitchfork',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvPitchfork color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Pitchfork',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'pitchfork',
};
