// =============================================================================
// FILE: crosshairRuntime.ts
//
// Chart-side code entry for the "Crosshair" tool (tool id "crosshair"). Every drawing tool has a
// runtime entry: a script that runs inside the chart WebView (a small built-in browser that draws
// the chart with the Lightweight Charts library). The crosshair needs no extra script, because the
// cross lines with price and time are built into the main drawing engine
// (plugins/enhancedDrawingToolsString.ts). So the script here is empty.
// drawingTools/runtime/index.ts lists this entry with all the others and skips empty scripts when
// it joins them.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Runtime entry for the crosshair tool, with no script of its own.
 */
export const crosshairEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Empty on purpose: the drawing engine already handles the crosshair.
  script: '',

  // Tool id, the same as in the crosshair menu entry.
  tool: 'crosshair',
};
