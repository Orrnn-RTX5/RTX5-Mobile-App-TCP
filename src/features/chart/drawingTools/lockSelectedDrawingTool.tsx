// =============================================================================
// FILE: lockSelectedDrawingTool.tsx
//
// Menu entry for the "Lock Selected Drawing" / "Unlock Selected Drawing" switch. A command runs
// once when tapped; it does not draw anything itself. This one locks or unlocks only the drawing
// the user has selected. Its label and highlight follow that drawing's lock state. It shows in the
// quick actions sheet (opened by double-tapping empty chart space while drawings exist). The
// drawing tools index file links its key to the real handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvLock } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * Locks or unlocks only the currently selected drawing. A locked drawing stays
 * visible but cannot be moved, resized, or edited by chart gestures.
 */
export const lockSelectedDrawingToolAction: DrawingToolCommandDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: ({ selectedDrawingLocked }) =>
    (selectedDrawingLocked ? 'Unlock Selected Drawing' : 'Lock Selected Drawing'),

  /**
   * Function to determine if this tool command is currently active based on state.
   * @param state The current state of drawing tools commands.
   * @returns true if the command is active, false otherwise.
   */
  isActive: ({ selectedDrawingLocked }) => selectedDrawingLocked === true,

  /** Pressable only while a drawing is actually selected. */
  isDisabled: ({ hasSelectedDrawing }) => hasSelectedDrawing !== true,

  /** Only offered while at least one drawing exists on the chart. */
  isVisible: ({ hasDrawings }) => hasDrawings !== false,

  /** The unique key identifying this command action. */
  key: 'lockSelectedDrawing',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvLock color={color} />,
};
