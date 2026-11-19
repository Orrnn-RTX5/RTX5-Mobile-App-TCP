// =============================================================================
// FILE: textLabelRuntime.ts
//
// Drawing tool "Text Label" (tool id "text"): a small blue tag with text pinned to one price and
// time on the chart. A new label shows the text "TXT".
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (LabelTool, createPointLabelPrimitive, isFiniteNumber).
//
// How the user places it: one tap, using the engine's shared label tool. The label appears at once
// where the user tapped. What is saved: the point, the text and the style (background, text and
// anchor colors, font size, opacity).
//
// Main parts of the script, in order:
// - normalizeTextLabelStyle: fills in default style values (blue background, white text, font size
//   11) and keeps numbers inside safe limits. It also accepts older field names (color for the
//   text color, anchorLineColor for the anchor color).
// - registerEnhancedDrawingTool: registers the tool as "text" with the default name "Text" and 1
//   required point. createTool makes a shared LabelTool with the "TXT" text and blue colors.
//   createPrimitiveFromRecord redraws a saved label; a missing text falls back to "TXT".
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Text Label drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const textLabelEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'text',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizeTextLabelStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    var textColor = typeof source.textColor === 'string'
      ? source.textColor
      : (typeof source.color === 'string' ? source.color : '#FFFFFF');
    return {
      backgroundColor: typeof source.backgroundColor === 'string' ? source.backgroundColor : 'rgba(37, 99, 235, 0.94)',
      textColor: textColor,
      anchorColor: typeof source.anchorColor === 'string'
        ? source.anchorColor
        : (typeof source.anchorLineColor === 'string' ? source.anchorLineColor : '#60A5FA'),
      fontSize: isFiniteNumber(source.fontSize) ? Math.max(8, Math.min(24, source.fontSize)) : 11,
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1
    };
  }

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'text',
    defaultLabel: 'Text',
    requiredPointCount: 1,
    createTool: function (chart, series, manager) {
      return new LabelTool('text', chart, series, manager, {
        text: 'TXT',
        backgroundColor: 'rgba(37, 99, 235, 0.94)',
        textColor: '#FFFFFF',
        anchorColor: '#60A5FA'
      });
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var style = normalizeTextLabelStyle(record && record.style);
      return createPointLabelPrimitive(points[0], {
        text: record.text || 'TXT',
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
