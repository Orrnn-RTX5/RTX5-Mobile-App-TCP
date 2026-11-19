// =============================================================================
// FILE: magnetModeTool.tsx
//
// Menu entry for the "Enable Magnet" / "Disable Magnet" switch. A command runs once when tapped;
// it does not draw anything itself. When magnet mode is on, the points the user taps while drawing
// jump to the nearest open, high, low or close price of a candle. Its label and highlight follow
// the current state. It shows in the left drawing toolbar and at the bottom of the Drawing Tools
// sheet. The drawing tools index file links its key to the real handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvMagnet } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * Toggles the Magnet mode for drawing tools.
 * When active, drawing anchors automatically snap to the nearest price bars (Open, High, Low, Close).
 */
export const magnetModeDrawingToolAction: DrawingToolCommandDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: ({ drawingMagnetMode }) => (drawingMagnetMode ? 'Disable Magnet' : 'Enable Magnet'),

  /**
   * Function to determine if this tool command is currently active based on state.
   * @param state The current state of drawing tools commands.
   * @returns true if the command is active, false otherwise.
   */
  isActive: ({ drawingMagnetMode }) => drawingMagnetMode,

  /** The unique key identifying this command action. */
  key: 'toggleMagnetMode',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvMagnet color={color} />,
};
