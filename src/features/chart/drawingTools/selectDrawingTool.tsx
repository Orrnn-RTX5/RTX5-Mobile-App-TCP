// =============================================================================
// FILE: selectDrawingTool.tsx
//
// Menu entry for the "Select Drawing" command. A command runs once when tapped; it does not draw
// anything itself. This one puts the chart in selection mode, so the user's next tap on a drawing
// selects it. Then the user can lock, hide or delete that drawing. It shows in the quick actions
// sheet (opened by double-tapping empty chart space while drawings exist). The drawing tools index
// file links its key to the real handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvCrosshair } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * Enters drawing-selection mode (crosshair) so the user can tap a specific
 * drawing on the chart to select it, then lock, hide, or delete it.
 */
export const selectDrawingToolAction: DrawingToolCommandDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Select Drawing',

  /** Only offered while at least one drawing exists on the chart. */
  isVisible: ({ hasDrawings }) => hasDrawings !== false,

  /** The unique key identifying this command action. */
  key: 'selectDrawing',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvCrosshair color={color} />,
};
