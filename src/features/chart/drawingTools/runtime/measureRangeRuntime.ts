// =============================================================================
// FILE: measureRangeRuntime.ts
//
// Drawing tool "Scale", the measure tool (tool id "measure"): a light grey box between two points
// with a label that shows how far the price moved and how long it took, for example "+12.5000
// (+0.42%) / 8 bars / 2h".
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers (BoxTool,
// createBoxPrimitive, formatDelta, formatDuration, formatCrosshairPercent, isFiniteNumber).
//
// How the user places it: 2 points, using the engine's shared box tool. The first tap sets one
// corner and a fainter preview box follows the finger, with a live label. The second tap (or
// lifting the finger after a drag) sets the other corner. What is saved: the 2 points and the box
// style (fill, border, opacity, label colors).
//
// Main parts of the script, in order:
// - formatMeasurePercent: the price change in percent of the first price. Empty when a price is
//   missing or the first price is 0 (cannot divide by 0).
// - formatMeasureBars: how many candles (bars) lie between the two points, for example "8 bars".
//   Empty when the bar positions are not known.
// - formatMeasureLabel: joins the parts into one label: price change, percent, bars and time.
// - normalizeMeasureRangeStyle: fills in default style values (grey, thin solid border) and keeps
//   numbers inside safe limits. It also accepts older field names (color, width, lineStyle).
// - registerEnhancedDrawingTool: registers the tool as "measure" with the default name "Scale" and
//   2 required points. createTool makes a shared BoxTool with grey colors and the label builder
//   above. createPrimitiveFromRecord redraws a saved box with its label.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the measure ("Scale") drawing tool. It is collected by drawingTools/runtime/index.ts
 * and runs inside the chart WebView, not in the app itself.
 */
export const measureRangeEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'measure',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  /**
   * Helper function: formatMeasurePercent.
   */
  function formatMeasurePercent(p1, p2) {
    if (!p1 || !p2 || !isFiniteNumber(p1.price) || !isFiniteNumber(p2.price) || p1.price === 0) {
      return '';
    }
    return formatCrosshairPercent(((p2.price - p1.price) / Math.abs(p1.price)) * 100);
  }

  /**
   * Helper function: formatMeasureBars.
   */
  function formatMeasureBars(p1, p2) {
    if (!p1 || !p2 || !isFiniteNumber(p1.dataIndex) || !isFiniteNumber(p2.dataIndex)) {
      return '';
    }
    var bars = Math.abs(Math.round(p2.dataIndex - p1.dataIndex));
    return bars + ' bar' + (bars === 1 ? '' : 's');
  }

  /**
   * Helper function: formatMeasureLabel.
   */
  function formatMeasureLabel(p1, p2) {
    var parts = [formatDelta(p2.price - p1.price)];
    var percent = formatMeasurePercent(p1, p2);
    if (percent) parts.push('(' + percent + ')');
    var bars = formatMeasureBars(p1, p2);
    if (bars) parts.push('/ ' + bars);
    parts.push('/ ' + formatDuration(Math.abs(Number(p2.time) - Number(p1.time))));
    return parts.join(' ');
  }

  function normalizeMeasureRangeStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    var borderColor = typeof source.borderColor === 'string'
      ? source.borderColor
      : (typeof source.color === 'string' ? source.color : '#94A3B8');
    var borderStyle = source.borderStyle === 'dashed' || source.borderStyle === 'dotted'
      ? source.borderStyle
      : (source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid');
    return {
      fillColor: typeof source.fillColor === 'string' ? source.fillColor : 'rgba(148, 163, 184, 0.08)',
      borderColor: borderColor,
      borderWidth: isFiniteNumber(source.borderWidth || source.width) ? Math.max(1, Math.min(8, source.borderWidth || source.width)) : 1.1,
      borderStyle: borderStyle,
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1,
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(15, 23, 42, 0.9)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#E2E8F0'
    };
  }

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'measure',
    defaultLabel: 'Scale',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new BoxTool('measure', chart, series, manager, {
        fillColor: 'rgba(148, 163, 184, 0.08)',
        previewFillColor: 'rgba(148, 163, 184, 0.04)',
        borderColor: '#94A3B8',
        borderWidth: 1.1,
        borderStyle: 'solid',
        opacity: 1,
        labelBuilder: function (p1, p2) {
          return formatMeasureLabel(p1, p2);
        },
        labelBackgroundColor: 'rgba(15, 23, 42, 0.9)',
        labelTextColor: '#E2E8F0'
      });
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var style = normalizeMeasureRangeStyle(record && record.style);
      return createBoxPrimitive(points[0], points[1], {
        fillColor: style.fillColor,
        borderColor: style.borderColor,
        borderWidth: style.borderWidth,
        borderStyle: style.borderStyle,
        opacity: style.opacity,
        label: formatMeasureLabel(points[0], points[1]),
        labelBuilder: formatMeasureLabel,
        labelBackgroundColor: style.labelBackgroundColor,
        labelTextColor: style.labelTextColor,
        fontSize: 11
      });
    }
  });
`,
};
