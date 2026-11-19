// =============================================================================
// FILE: elliottWaveTool.tsx
//
// Menu entry for the "Elliott Wave" drawing tool. The user picks it in the Drawing Tools sheet on
// the chart screen, then taps the start point and the five wave tops and bottoms (six taps). The
// chart draws a numbered zig-zag line through them. This file only describes the entry: its name,
// its icon and its tool id. The real drawing code runs inside the chart WebView (a small built-in
// browser) and lives in the Elliott wave runtime file. The drawing tools index file collects this
// entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvElliottWave } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Elliott Wave tool.
 * Plots a five-wave impulse sequence (pivots 1-5) as a numbered polyline.
 */
export const elliottWaveDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Elliott Wave',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvElliottWave color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Elliott Wave',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'elliottWave',
};
