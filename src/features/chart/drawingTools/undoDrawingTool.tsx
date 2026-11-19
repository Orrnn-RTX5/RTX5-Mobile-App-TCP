// =============================================================================
// FILE: undoDrawingTool.tsx
//
// Menu entry for the "Undo Drawing" command. A command runs once when tapped; it does not draw
// anything itself. This one takes back the last drawing change on the chart (for example removes
// the line the user just drew). It shows in the left drawing toolbar, at the top of the Drawing
// Tools sheet and in the quick actions sheet. The drawing tools index file links its key to the
// real undo handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvUndo } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * The "Undo Drawing" command entry.
 */
export const undoDrawingToolAction: DrawingToolCommandDefinition = {
  // Name shown in the menus.
  actionLabel: 'Undo Drawing',

  // Greyed out only when the chart says there is nothing to undo. When the chart has not told us
  // yet, the row stays pressable.
  isDisabled: ({ canUndoDrawing }) => canUndoDrawing === false,

  // Key used to find the handler that runs when the row is pressed.
  key: 'undoDrawing',

  // Draws the undo arrow icon in the given color.
  renderIcon: (color) => <TvUndo color={color} />,
};
