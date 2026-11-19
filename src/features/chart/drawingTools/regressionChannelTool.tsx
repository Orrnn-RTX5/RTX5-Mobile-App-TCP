// =============================================================================
// FILE: regressionChannelTool.tsx
//
// Menu entry for the "Regression Channel" drawing tool. The user picks it in the Drawing Tools
// sheet on the chart screen, then taps the start and end of a time range. The chart draws the
// best-fit straight line through the closing prices in that range, with bands above and below it
// based on how far prices spread from the line. This file only describes the entry: its name, its
// icon and its tool id. The real drawing code runs inside the chart WebView (a small built-in
// browser) and lives in the regression channel runtime file. The drawing tools index file collects
// this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvRegressionChannel } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Regression Channel tool.
 * Fits a linear regression line to the price closes across a selected range and
 * draws standard-deviation channel bands around it.
 */
export const regressionChannelDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Regression Channel',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvRegressionChannel color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Regression Channel',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'regressionChannel',
};
