// =============================================================================
// FILE: patternPathRuntime.ts
//
// Drawing tool "Pattern Path" (tool id "patterns"): three points joined by straight lines, with a
// purple label "Pattern" plus the price change from the first to the last point.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, createPolylinePrimitive, clonePoints, formatDelta, isFiniteNumber).
//
// How the user places it: 3 taps, one per point. There is no preview line; the drawing appears
// when the third point is set. What is saved: the 3 points and the style (color, width, line
// style, opacity, label colors).
//
// Main parts of the script, in order:
// - normalizePatternPathStyle: fills in default style values (purple, thin solid line) and keeps
//   numbers inside safe limits.
// - PatternTool: the tool class, built on the engine's BaseTool. On phones the engine feeds taps
//   to it; otherwise it listens to the chart's own click events. startDrawing / stopDrawing clear
//   the collected points. _handleClick adds a point and, at the third point, builds the finished
//   path and hands it to the engine (_completeDrawing) with its label. remove stops listening.
// - registerEnhancedDrawingTool: registers the tool as "patterns" with the default name "Pattern"
//   and 3 required points. createPrimitiveFromRecord redraws a saved path with its label.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Pattern Path drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const patternPathEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'patterns',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizePatternPathStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    return {
      color: typeof source.color === 'string' ? source.color : '#A855F7',
      width: isFiniteNumber(source.width) ? Math.max(1, Math.min(8, source.width)) : 1.8,
      lineStyle: source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid',
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1,
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(88, 28, 135, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#F3E8FF'
    };
  }

  /**
   * Constructor function for the drawing tool class, initializing its state and event listeners.
   */
  function buildPatternPathLabel(points) {
    if (!Array.isArray(points) || points.length < 2) return '';
    return 'Pattern ' + formatDelta(points[points.length - 1].price - points[0].price);
  }

  function PatternTool(chart, series, manager) {
    BaseTool.call(this, 'patterns', chart, series, manager);
    this._points = [];
    this._handleClick = this._handleClick.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
    }
  }

  PatternTool.prototype = Object.create(BaseTool.prototype);
  PatternTool.prototype.constructor = PatternTool;
  /**
   * Initiates the drawing process for the tool.
   */
  PatternTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._points = [];
  };
  /**
   * Terminates the active drawing process and cleans up.
   */
  PatternTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._points = [];
  };
  PatternTool.prototype._resetDrawingSession = function () {
    this._points = [];
  };
  /**
   * Handles click events on the chart to process point placement for the drawing tool.
   */
  PatternTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._points.push(point);
    if (this._points.length >= 3) {
      var points = this._points.slice(0, 3);
      var patternLabel = buildPatternPathLabel(points);
      var style = normalizePatternPathStyle(null);
      this._completeDrawing(createPolylinePrimitive(points, {
        color: style.color,
        width: style.width,
        lineStyle: style.lineStyle,
        opacity: style.opacity,
        label: patternLabel,
        labelBuilder: buildPatternPathLabel,
        labelBackgroundColor: style.labelBackgroundColor,
        labelTextColor: style.labelTextColor
      }), patternLabel, {
        points: clonePoints(points),
        style: Object.assign({}, style)
      });
    }
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  PatternTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
    }
  };

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'patterns',
    defaultLabel: 'Pattern',
    requiredPointCount: 3,
    createTool: function (chart, series, manager) {
      return new PatternTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var style = normalizePatternPathStyle(record && record.style);
      return createPolylinePrimitive(points, {
        color: style.color,
        width: style.width,
        lineStyle: style.lineStyle,
        opacity: style.opacity,
        label: buildPatternPathLabel(points),
        labelBuilder: buildPatternPathLabel,
        labelBackgroundColor: style.labelBackgroundColor,
        labelTextColor: style.labelTextColor
      });
    }
  });
`,
};
