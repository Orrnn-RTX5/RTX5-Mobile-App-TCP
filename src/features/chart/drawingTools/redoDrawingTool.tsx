// =============================================================================
// FILE: redoDrawingTool.tsx
//
// Menu entry for the "Redo Drawing" command. A command runs once when tapped; it does not draw
// anything itself. This one brings back the drawing change that the user just undid. It shows in
// the left drawing toolbar, at the top of the Drawing Tools sheet and in the quick actions sheet.
// The drawing tools index file links its key to the real redo handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvRedo } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * The "Redo Drawing" command entry.
 */
export const redoDrawingToolAction: DrawingToolCommandDefinition = {
  // Name shown in the menus.
  actionLabel: 'Redo Drawing',

  // Greyed out only when the chart says there is nothing to redo. When the chart has not told us
  // yet, the row stays pressable.
  isDisabled: ({ canRedoDrawing }) => canRedoDrawing === false,

  // Key used to find the handler that runs when the row is pressed.
  key: 'redoDrawing',

  // Draws the redo arrow icon in the given color.
  renderIcon: (color) => <TvRedo color={color} />,
};
