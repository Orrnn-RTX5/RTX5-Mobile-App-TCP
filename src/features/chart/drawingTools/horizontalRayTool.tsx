// =============================================================================
// FILE: horizontalRayTool.tsx
//
// Menu entry for the "Horizontal Ray" drawing tool. The user picks it in the left drawing toolbar
// or the Drawing Tools sheet on the chart screen, then taps one point. A flat line starts at that
// point and runs to the right edge, showing its price. This file only describes the entry: its
// name, its icon and its tool id. The real drawing code runs inside the chart WebView (a small
// built-in browser) and lives in the horizontal ray runtime file. The drawing tools index file
// collects this entry into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvHorizontalRay } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * The "Horizontal Ray" tool entry.
 */
export const horizontalRayDrawingTool: SelectableDrawingToolDefinition = {
  // Name shown in the Drawing Tools list.
  actionLabel: 'Horizontal Ray',

  // Draws the tool icon in the color the list asks for (for example blue when the tool is active).
  renderIcon: (color) => <TvHorizontalRay color={color} />,

  // Name the chart script gives drawings of this tool. Kept equal to the name in the runtime file.
  runtimeLabel: 'Horizontal Ray',

  // Tool id sent to the chart script when the user picks this tool. It must match the id that the
  // runtime file registers.
  tool: 'horizontalRay',
};
