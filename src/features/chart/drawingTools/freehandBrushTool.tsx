// =============================================================================
// FILE: freehandBrushTool.tsx
//
// Menu entry for the "Freehand Brush" drawing tool. The user picks it in the Drawing Tools sheet
// on the chart screen, then drags a finger on the chart to draw a free line. This file only
// describes the entry: its name, its icon and its tool id. The real drawing code runs inside the
// chart WebView (a small built-in browser) and lives in the freehand brush runtime file. The
// drawing tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvFreehandBrush } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * The "Freehand Brush" tool entry.
 */
export const freehandBrushDrawingTool: SelectableDrawingToolDefinition = {
  // Name shown in the Drawing Tools list.
  actionLabel: 'Freehand Brush',

  // Draws the tool icon in the color the list asks for.
  renderIcon: (color) => <TvFreehandBrush color={color} />,

  // Name the chart script gives drawings of this tool. Kept equal to the name in the runtime file.
  runtimeLabel: 'Freehand Brush',

  // Tool id sent to the chart script when the user picks this tool. It must match the id that the
  // runtime file registers.
  tool: 'freehand',
};
