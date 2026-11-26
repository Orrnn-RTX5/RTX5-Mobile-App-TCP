// =============================================================================
// FILE: selectedDrawingActionSheet.tsx
//
// Builds the menu for one drawing on the chart. The user opens it by double-tapping a drawing (or
// by selecting a drawing in selection mode). The menu has four rows: lock/unlock, hide, deselect
// and delete (red). Closing the menu without choosing leaves the drawing as it is. The chart
// screen calls this builder and passes in what each row should do; this file only decides the
// rows, their names and their icons.
// =============================================================================

// React is needed for the icons (written as JSX). The icons come from the chart toolbar icon set.
import React from 'react';
import {
  TvCrosshair,
  TvHide,
  TvLock,
  TvPencil,
  TvRadialSettings,
  TvSaveSquare,
  TvTrash,
} from '../components/ChartToolbarIcons';
import type { DrawingToolsActionSheetAction } from './types';

/**
 * What the chart screen gives this builder: icon colors, the drawing's lock state, and one
 * function for each row.
 */
export type SelectedDrawingActionSheetConfig = {
  // Optional colors for normal icons and for the red delete icon.
  dangerIconColor?: string;
  iconColor?: string;

  /** Current lock state of the selected drawing — flips the lock row label. */
  locked: boolean;

  // Optional rich edit actions (properties/levels, text edit, duplicate).
  onDuplicate?: () => void;
  onEditProperties?: () => void;
  onEditText?: () => void;

  // What to run for each row: delete, deselect, hide and lock/unlock.
  onDelete: () => void;
  onDeselect: () => void;
  onHide: () => void;
  onToggleLock: () => void;
};

// Returns the menu rows for the selected drawing.
/**
 * Contextual menu for one specific drawing, opened by double-tapping it on the
 * chart (or after selecting it in selection mode). Dismissing the sheet keeps
 * the drawing unchanged.
 */
export function createSelectedDrawingActionSheetActions(
  config: SelectedDrawingActionSheetConfig,
): DrawingToolsActionSheetAction[] {
  // Use grey icons and a red delete icon when the caller gives no colors.
  const iconColor = config.iconColor ?? '#64748B';
  const dangerIconColor = config.dangerIconColor ?? '#DC2626';

  const actions: DrawingToolsActionSheetAction[] = [];

  if (config.onEditProperties) {
    actions.push({
      icon: <TvRadialSettings color={iconColor} />,
      label: 'Edit Properties',
      onPress: config.onEditProperties,
    });
  }

  if (config.onEditText) {
    actions.push({
      icon: <TvPencil color={iconColor} />,
      label: 'Edit Text',
      onPress: config.onEditText,
    });
  }

  if (config.onDuplicate) {
    actions.push({
      icon: <TvSaveSquare color={iconColor} />,
      label: 'Duplicate Drawing',
      onPress: config.onDuplicate,
    });
  }

  actions.push(
    // Lock row. Its name says "Unlock" when the drawing is already locked.
    {
      icon: <TvLock color={iconColor} />,
      label: config.locked ? 'Unlock Drawing' : 'Lock Drawing',
      onPress: config.onToggleLock,
    },

    // Hide row: hides this drawing only.
    {
      icon: <TvHide color={iconColor} />,
      label: 'Hide Drawing',
      onPress: config.onHide,
    },

    // Deselect row: the drawing stays as it is but is no longer selected.
    {
      icon: <TvCrosshair color={iconColor} />,
      label: 'Deselect Drawing',
      onPress: config.onDeselect,
    },

    // Delete row, shown in red.
    {
      danger: true,
      icon: <TvTrash color={dangerIconColor} />,
      label: 'Delete Drawing',
      onPress: config.onDelete,
    },
  );

  return actions;
}
