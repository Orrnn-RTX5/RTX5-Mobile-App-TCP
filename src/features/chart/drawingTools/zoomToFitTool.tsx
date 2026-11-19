// =============================================================================
// FILE: zoomToFitTool.tsx
//
// Menu entry for the "Zoom To Fit" command. A command runs once when tapped; it does not draw
// anything itself. This one changes the chart zoom so that the data and drawings fit on the
// screen. It shows in the left drawing toolbar and at the bottom of the Drawing Tools sheet. The
// drawing tools index file links its key to the real handler.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a one-tap command.
import React from 'react';
import { TvZoom } from '../components/ChartToolbarIcons';
import type { DrawingToolCommandDefinition } from './types';

/**
 * Action to adjust the chart viewport.
 * Zooms and scales the chart to ensure all data and drawings are visible on the screen.
 */
export const zoomToFitDrawingToolAction: DrawingToolCommandDefinition = {
  /** The label displayed for this action in the UI, such as in menus or action sheets. */
  actionLabel: 'Zoom To Fit',

  /** The unique key identifying this command action. */
  key: 'zoomToFit',

  /**
   * Function to render the icon for this tool.
   * @param color The theme color to apply to the icon.
   * @returns A React component representing the icon.
   */
  renderIcon: (color) => <TvZoom color={color} />,
};
