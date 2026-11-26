// =============================================================================
// FILE: shortPositionRuntime.ts
//
// Drawing tool "Short Position" (tool id "shortPosition"). A short position is a planned sell
// trade: the trader gains when the price goes down. This is only a drawing; no order is sent.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers (BoxTool,
// formatDelta, isFiniteNumber) and createRiskRewardPositionPrimitive from the long position
// script.
//
// How the user places it: 2 points, using the engine's shared box tool. The first tap sets one
// corner and a faint red preview box follows the finger with a live label. The second tap (or
// lifting the finger after a drag) sets the other corner. The label reads "Short", the price drop
// from the first to the second point, and that drop in percent. A saved drawing is drawn again
// with the shared risk/reward position object (the same one the Long Position tool uses), in its
// "short" form. What is saved: the 2 points and the box style.
//
// Main parts of the script, in order:
// - buildShortPositionLabel: builds the label text. A fall in price shows as a positive number.
// - normalizeShortPositionStyle: fills in default style values (red/rose colors) and keeps numbers
//   inside safe limits. It also accepts older field names (color, width, lineStyle).
// - registerEnhancedDrawingTool: registers the tool as "shortPosition" with the default name
//   "Short Position" and 2 required points. createTool makes a shared BoxTool with red colors and
//   the label builder above. createPrimitiveFromRecord redraws a saved drawing with
//   createRiskRewardPositionPrimitive.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Short Position drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const shortPositionEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'shortPosition',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  /**
   * Helper function: buildShortPositionLabel.
   */
  function buildShortPositionLabel(p1, p2) {
    var delta = p1.price - p2.price;
    var pct = p1.price ? (delta / p1.price) * 100 : 0;
    return 'Short ' + formatDelta(delta) + ' (' + pct.toFixed(2) + '%)';
  }

  function normalizeShortPositionStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    var borderColor = typeof source.borderColor === 'string'
      ? source.borderColor
      : (typeof source.color === 'string' ? source.color : '#F43F5E');
    var borderStyle = source.borderStyle === 'dashed' || source.borderStyle === 'dotted'
      ? source.borderStyle
      : (source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid');
    return {
      fillColor: typeof source.fillColor === 'string' ? source.fillColor : 'rgba(244, 63, 94, 0.14)',
      rewardFillColor: typeof source.rewardFillColor === 'string' ? source.rewardFillColor : 'rgba(16, 185, 129, 0.16)',
      riskFillColor: typeof source.riskFillColor === 'string' ? source.riskFillColor : 'rgba(244, 63, 94, 0.16)',
      rewardEdgeColor: typeof source.rewardEdgeColor === 'string' ? source.rewardEdgeColor : '#10B981',
      riskEdgeColor: typeof source.riskEdgeColor === 'string' ? source.riskEdgeColor : '#F43F5E',
      borderColor: borderColor,
      borderWidth: isFiniteNumber(source.borderWidth || source.width) ? Math.max(1, Math.min(8, source.borderWidth || source.width)) : 1.4,
      borderStyle: borderStyle,
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1,
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(127, 29, 29, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#FFE4E6',
      rewardLabelBackgroundColor: typeof source.rewardLabelBackgroundColor === 'string' ? source.rewardLabelBackgroundColor : 'rgba(6, 95, 70, 0.92)',
      riskLabelBackgroundColor: typeof source.riskLabelBackgroundColor === 'string' ? source.riskLabelBackgroundColor : 'rgba(127, 29, 29, 0.92)',
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : borderColor,
      handleStrokeColor: typeof source.handleStrokeColor === 'string' ? source.handleStrokeColor : '#FFFFFF',
      handleRadius: isFiniteNumber(source.handleRadius) ? Math.max(3, Math.min(9, source.handleRadius)) : 4.5,
      selectedHandleRadius: isFiniteNumber(source.selectedHandleRadius) ? Math.max(5, Math.min(12, source.selectedHandleRadius)) : 6.5
    };
  }

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'shortPosition',
    defaultLabel: 'Short Position',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new BoxTool('shortPosition', chart, series, manager, {
        fillColor: 'rgba(244, 63, 94, 0.14)',
        previewFillColor: 'rgba(244, 63, 94, 0.08)',
        rewardFillColor: 'rgba(16, 185, 129, 0.16)',
        riskFillColor: 'rgba(244, 63, 94, 0.16)',
        borderColor: '#F43F5E',
        borderWidth: 1.4,
        borderStyle: 'solid',
        opacity: 1,
        labelBuilder: buildShortPositionLabel,
        labelBackgroundColor: 'rgba(127, 29, 29, 0.92)',
        labelTextColor: '#FFE4E6',
        positionDirection: 'short',
        createPositionPrimitive: function (p1, p2, style, preview) {
          var init = buildInitialRiskRewardPlan(p1, p2, 'short', series);
          var primitive = createRiskRewardPositionPrimitive(init.points, {
            style: style,
            position: init.position,
            draft: !!preview,
            selected: !!preview
          }, 'short');
          return {
            primitive: primitive,
            points: init.points,
            position: init.position
          };
        },
        updatePositionPreview: function (previewPrimitive, p1, p2) {
          if (!previewPrimitive) return;
          var init = buildInitialRiskRewardPlan(p1, p2, 'short', series);
          if (typeof previewPrimitive.updatePositionState === 'function') {
            previewPrimitive.updatePositionState(init.position);
          }
          previewPrimitive.updatePoints(init.points[0], init.points[1]);
        }
      });
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createRiskRewardPositionPrimitive(points, record, 'short');
    }
  });
`,
};
