// =============================================================================
// FILE: fibExtensionTool.tsx
//
// Menu entry for the "Fibonacci Extension" drawing tool. The user picks it in the Drawing Tools
// sheet on the chart screen, then marks a price move on the chart. The chart draws Fibonacci
// levels beyond that move, where traders expect the price may stop. This file only describes the
// entry: its name, its icon and its tool id. The real drawing code runs inside the chart WebView
// (a small built-in browser) and lives in the Fibonacci extension runtime file. The drawing tools
// index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvFibExtension } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Trend-Based Fib Extension tool.
 * Used to predict future areas of support or resistance based on a previous trend.
 */
export const fibExtensionDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Fibonacci Extension',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvFibExtension color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Fibonacci Extension',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'fibExtension',
};
