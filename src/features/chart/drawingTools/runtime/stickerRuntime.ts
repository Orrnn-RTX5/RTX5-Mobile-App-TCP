// =============================================================================
// FILE: stickerRuntime.ts
//
// Drawing tool "Sticker" (tool id "smiley"): a small amber tag with a smiley ":)" pinned to one
// price and time on the chart.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (LabelTool, createPointLabelPrimitive, isFiniteNumber).
//
// How the user places it: one tap, using the engine's shared label tool. The sticker appears at
// once where the user tapped. What is saved: the point, the text and the style (background, text
// and anchor colors, font size, opacity).
//
// Main parts of the script, in order:
// - normalizeStickerStyle: fills in default style values (amber background, dark text, font size
//   11) and keeps numbers inside safe limits. It also accepts the older field anchorLineColor.
// - registerEnhancedDrawingTool: registers the tool as "smiley" with the default name "Sticker"
//   and 1 required point. createTool makes a shared LabelTool with the ":)" text and amber colors.
//   createPrimitiveFromRecord redraws a saved sticker; a missing text falls back to ":)".
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Sticker drawing tool. It is collected by drawingTools/runtime/index.ts and runs
 * inside the chart WebView, not in the app itself.
 */
export const stickerEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'smiley',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizeStickerStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    var primaryColor = typeof source.color === 'string' ? source.color : '#F59E0B';
    return {
      backgroundColor: typeof source.backgroundColor === 'string' ? source.backgroundColor : primaryColor,
      textColor: typeof source.textColor === 'string' ? source.textColor : '#0F172A',
      anchorColor: typeof source.anchorColor === 'string'
        ? source.anchorColor
        : (typeof source.anchorLineColor === 'string' ? source.anchorLineColor : primaryColor),
      fontSize: isFiniteNumber(source.fontSize) ? Math.max(8, Math.min(24, source.fontSize)) : 11,
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1
    };
  }

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'smiley',
    defaultLabel: 'Sticker',
    requiredPointCount: 1,
    createTool: function (chart, series, manager) {
      return new LabelTool('smiley', chart, series, manager, {
        text: ':)',
        backgroundColor: 'rgba(245, 158, 11, 0.94)',
        textColor: '#0F172A',
        anchorColor: '#F59E0B'
      });
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var style = normalizeStickerStyle(record && record.style);
      return createPointLabelPrimitive(points[0], {
        text: record.text || ':)',
        backgroundColor: style.backgroundColor,
        textColor: style.textColor,
        anchorColor: style.anchorColor,
        fontSize: style.fontSize,
        opacity: style.opacity
      });
    }
  });
`,
};
