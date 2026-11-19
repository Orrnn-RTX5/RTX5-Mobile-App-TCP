// =============================================================================
// FILE: hideAllDrawingsTool.tsx
//
// Menu entry for the "Hide All Drawings" / "Show All Drawings" switch. A command runs once when
// tapped; it does not draw anything itself. This one switches all drawings between hidden and
// visible without deleting them. Its label and highlight follow the current state. It shows in the
// left drawing toolbar, at the bottom of the Drawing Tools sheet and in the quick actions sheet.
// The drawing tools index file links its key to the real handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvHide } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * Toggles the visibility of all drawings on the chart.
 * This is useful for quickly viewing the clean chart without deleting existing drawings.
 */
export const hideAllDrawingsDrawingToolAction: DrawingToolCommandDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: ({ chartHideAll }) => (chartHideAll ? 'Show All Drawings' : 'Hide All Drawings'),

  /**
   * Function to determine if this tool command is currently active based on state.
   * @param state The current state of drawing tools commands.
   * @returns true if the command is active, false otherwise.
   */
  isActive: ({ chartHideAll }) => chartHideAll,

  /** Only offered while at least one drawing exists on the chart. */
  isVisible: ({ hasDrawings }) => hasDrawings !== false,

  /** The unique key identifying this command action. */
  key: 'hideAllDrawings',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvHide color={color} />,
};
