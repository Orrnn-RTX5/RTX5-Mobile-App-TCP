// =============================================================================
// FILE: unlockAllDrawingsTool.tsx
//
// Menu entry for the "Unlock All Drawings" command. A command runs once when tapped; it does not
// draw anything itself. This one unlocks every drawing, including drawings that were locked one by
// one. It shows in the quick actions sheet (opened by double-tapping empty chart space while
// drawings exist), and only when some drawing is locked on its own. The drawing tools index file
// links its key to the real handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvLock } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * Unlocks every drawing. Listed separately from the Lock All toggle so
 * individually locked drawings can be released even while lock-all is off.
 */
export const unlockAllDrawingsToolAction: DrawingToolCommandDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Unlock All Drawings',

  /**
   * Only offered when at least one drawing is individually locked while the
   * global lock-all toggle is off (that toggle already reads "Unlock All
   * Drawings" when it is on).
   */
  isVisible: ({ chartLockAll, hasDrawings, hasLockedDrawings }) =>
    hasDrawings !== false && !chartLockAll && hasLockedDrawings === true,

  /** The unique key identifying this command action. */
  key: 'unlockAllDrawings',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvLock color={color} />,
};
