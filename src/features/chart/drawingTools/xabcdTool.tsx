// =============================================================================
// FILE: xabcdTool.tsx
//
// Menu entry for the "XABCD Harmonic" drawing tool. The user picks it in the Drawing Tools sheet
// on the chart screen, then taps five points named X, A, B, C and D. The chart joins them and
// writes the Fibonacci ratio of each leg, which traders use to spot harmonic patterns. This file
// only describes the entry: its name, its icon and its tool id. The real drawing code runs inside
// the chart WebView (a small built-in browser) and lives in the XABCD runtime file. The drawing
// tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvXabcd } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the XABCD Harmonic pattern tool.
 * Plots the X-A-B-C-D pivots and annotates each leg with its Fibonacci
 * retracement ratio for harmonic pattern analysis.
 */
export const xabcdDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'XABCD Harmonic',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvXabcd color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'XABCD Harmonic',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'xabcd',
};
