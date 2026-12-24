// =============================================================================
// FILE: pitchforkRuntime.ts
//
// Drawing tool "Pitchfork" (Andrews' Pitchfork, tool id "pitchfork"): a middle line and two side
// lines built from three points. Its default color is violet.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, createPitchforkPrimitive, clonePoints, isFiniteNumber).
//
// How the user places it: 3 taps, one per point. There is no preview; the pitchfork appears when
// the third point is set. What is saved: the 3 points and the style (color, width, line style,
// opacity).
//
// Main parts of the script, in order:
// - normalizePitchforkStyle: fills in default style values (violet, thin solid lines) and keeps
//   numbers inside safe limits.
// - PitchforkTool: the tool class, built on the engine's BaseTool. On phones the engine feeds taps
//   to it; otherwise it listens to the chart's own click events. startDrawing / stopDrawing clear
//   the collected points. _handleClick adds a point and, at the third point, builds the pitchfork
//   with the shared createPitchforkPrimitive and hands it to the engine (_completeDrawing). remove
//   stops listening.
// - registerEnhancedDrawingTool: registers the tool as "pitchfork" with the default name
//   "Pitchfork" and 3 required points. createPrimitiveFromRecord redraws a saved pitchfork.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Pitchfork drawing tool. It is collected by drawingTools/runtime/index.ts and runs
 * inside the chart WebView, not in the app itself.
 */
export const pitchforkEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'pitchfork',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizePitchforkStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    return {
      color: typeof source.color === 'string' ? source.color : '#8B5CF6',
      width: isFiniteNumber(source.width) ? Math.max(1, Math.min(8, source.width)) : 1.6,
      lineStyle: source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid',
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1
    };
  }

  /**
   * Constructor function for the drawing tool class, initializing its state and event listeners.
   */
  function PitchforkTool(chart, series, manager) {
    BaseTool.call(this, 'pitchfork', chart, series, manager);
    this._points = [];
    this._handleClick = this._handleClick.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
    }
  }

  PitchforkTool.prototype = Object.create(BaseTool.prototype);
  PitchforkTool.prototype.constructor = PitchforkTool;
  /**
   * Initiates the drawing process for the tool.
   */
  PitchforkTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._points = [];
  };
  /**
   * Terminates the active drawing process and cleans up.
   */
  PitchforkTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._points = [];
  };
  PitchforkTool.prototype._resetDrawingSession = function () {
    this._points = [];
  };
  /**
   * Handles click events on the chart to process point placement for the drawing tool.
   */
  PitchforkTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._points.push(point);
    if (this._points.length >= 3) {
      var points = this._points.slice(0, 3);
      var style = normalizePitchforkStyle(null);
      this._completeDrawing(createPitchforkPrimitive(this._points[0], this._points[1], this._points[2], {
        color: style.color,
        width: style.width,
        lineStyle: style.lineStyle,
        opacity: style.opacity
      }), null, {
        points: clonePoints(points),
        style: Object.assign({}, style)
      });
    }
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  PitchforkTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
    }
  };

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'pitchfork',
    defaultLabel: 'Pitchfork',
    requiredPointCount: 3,
    createTool: function (chart, series, manager) {
      return new PitchforkTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var style = normalizePitchforkStyle(record && record.style);
      return createPitchforkPrimitive(points[0], points[1], points[2], {
        color: style.color,
        width: style.width,
        lineStyle: style.lineStyle,
        opacity: style.opacity
      });
    }
  });
`,
};
