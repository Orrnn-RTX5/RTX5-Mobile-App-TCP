// =============================================================================
// FILE: textLevelTool.tsx
//
// Menu entry for the "Text Level" drawing tool. The user picks it in the left drawing toolbar or
// the Drawing Tools sheet on the chart screen, then taps the chart once. A text note is placed on
// a flat price line at that level. The user can then type the note's text in the text level edit
// box (see the text level edit overlay file). This file only describes the entry: its name, its
// icon and its tool id. The real drawing code runs inside the chart WebView (a small built-in
// browser) and lives in the text level runtime file. The drawing tools index file collects this
// entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvText } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * Defines the Text Level tool.
 * Used for adding a horizontal text annotation at a specific price level, similar to a horizontal line with text.
 */
export const textLevelDrawingTool: SelectableDrawingToolDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Text Level',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvText color={color} />,

  /** Optional label used specifically within the chart runtime environment. */
  runtimeLabel: 'Text Level',

  /** The internal string identifier for this drawing tool used by the chart engine. */
  tool: 'textLevel',
};
