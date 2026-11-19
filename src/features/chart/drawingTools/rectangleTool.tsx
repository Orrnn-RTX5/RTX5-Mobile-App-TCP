// =============================================================================
// FILE: rectangleTool.tsx
//
// Menu entry for the "Rectangle" drawing tool. The user picks it in the Drawing Tools sheet on the
// chart screen, then taps two corners on the chart to draw a box between them. This file only
// describes the entry: its name, its icon and its tool id. The real drawing code runs inside the
// chart WebView (a small built-in browser) and lives in the rectangle runtime file. The drawing
// tools index file collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvRectangle } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * The "Rectangle" tool entry.
 */
export const rectangleDrawingTool: SelectableDrawingToolDefinition = {
  // Name shown in the Drawing Tools list.
  actionLabel: 'Rectangle',

  // Draws the tool icon in the color the list asks for.
  renderIcon: (color) => <TvRectangle color={color} />,

  // Name the chart script gives drawings of this tool. Kept equal to the name in the runtime file.
  runtimeLabel: 'Rectangle',

  // Tool id sent to the chart script when the user picks this tool. It must match the id that the
  // runtime file registers.
  tool: 'rectangle',
};
