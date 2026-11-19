// =============================================================================
// FILE: extendedLineTool.tsx
//
// Menu entry for the "Extended Line" drawing tool. The user picks it in the left drawing toolbar
// or the Drawing Tools sheet on the chart screen, then taps two points. The line goes through both
// points and continues to both chart edges. This file only describes the entry: its name, its icon
// and its tool id. The real drawing code runs inside the chart WebView (a small built-in browser)
// and lives in the extended line runtime file. The drawing tools index file collects this entry
// into the tool lists.
// =============================================================================

// React is needed because the icon is written as JSX. The icon comes from the chart toolbar icon
// set, and the type describes a tool the user can pick and then draw with.
import React from 'react';
import { TvExtendedLine } from '../components/ChartToolbarIcons';
import type { SelectableDrawingToolDefinition } from './types';

/**
 * The "Extended Line" tool entry.
 */
export const extendedLineDrawingTool: SelectableDrawingToolDefinition = {
  // Name shown in the Drawing Tools list.
  actionLabel: 'Extended Line',

  // Draws the tool icon in the color the list asks for (for example blue when the tool is active).
  renderIcon: (color) => <TvExtendedLine color={color} />,

  // Name the chart script gives drawings of this tool. Kept equal to the name in the runtime file.
  runtimeLabel: 'Extended Line',

  // Tool id sent to the chart script when the user picks this tool. It must match the id that the
  // runtime file registers.
  tool: 'extendedLine',
};
