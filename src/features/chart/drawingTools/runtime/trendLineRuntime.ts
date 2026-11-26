// =============================================================================
// FILE: trendLineRuntime.ts
//
// Drawing tool "Trend Line" (tool id "trendline"): a straight line between two points on the
// chart. A finished line shows a small label with the price difference between its two ends (for
// example "+0.0012"). The line can be stretched past its ends to the left, right or both.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, createLinePrimitive, clonePoints, formatDelta, isFiniteNumber).
//
// How the user places it: 2 points. The first tap (or finger down) sets the first point. A dashed
// preview line follows the finger. A second tap, or lifting the finger after a drag, sets the
// second point. Both points at the same time and price are ignored. Editing later (cursor mode):
// drag either end to move that end, or drag the line to move it whole. The engine and the shared
// line object handle this; this file adds nothing for it. What is saved: the 2 points (time +
// price), the style (color, selected / hover color, width, line style, opacity, label colors) and
// extendMode (none / left / right / both).
//
// Main parts of the script, in order:
// - normalizeTrendLineExtendMode: keeps only the known extend values, otherwise "none".
// - normalizeTrendLineStyle: fills in default style values (blue, 2 px, solid) and keeps numbers
//   inside safe limits. A draft (the preview while drawing) is dashed and see-through.
// - buildTrendLinePrimitiveOptions: turns a record into the options of the shared line object,
//   including the price difference label (no label while drawing).
// - createTrendLinePrimitive: builds the chart object with the shared createLinePrimitive.
// - buildTrendLineRecord: builds the object that is saved for a finished line.
// - TrendLineTool (startDrawing, stopDrawing, _resetDrawingSession, _startPreview, _handleClick,
//   _handleMove, _completeTrendLine, remove): collects the 2 points, moves the preview, and hands
//   the finished line to the engine (_completeDrawing). Only the preview changes while the finger
//   moves; nothing is saved until the second point is set.
// - registerEnhancedDrawingTool: registers the tool as "trendline" with the default name "Trend
//   Line" and 2 required points. createPrimitiveFromRecord redraws a saved line.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Trend Line drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const trendLineEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'trendline',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  /**
   * Helper function: normalizeTrendLineExtendMode.
   */
  function normalizeTrendLineExtendMode(value) {
    return value === 'left' || value === 'right' || value === 'both' ? value : 'none';
  }

  /**
   * Normalizes the style configuration for the drawing tool, providing defaults for missing values.
   */
  function normalizeTrendLineStyle(style, draft) {
    var source = style && typeof style === 'object' ? style : {};
    return {
      color: typeof source.color === 'string' ? source.color : '#2962FF',
      selectedColor: typeof source.selectedColor === 'string' ? source.selectedColor : '#1D4ED8',
      hoverColor: typeof source.hoverColor === 'string' ? source.hoverColor : '#2563EB',
      width: isFiniteNumber(source.width) ? Math.max(1, Math.min(8, source.width)) : 2,
      lineStyle: draft ? 'dashed' : (source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid'),
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : (draft ? 0.72 : 1),
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : '#FFFFFF',
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(15, 23, 42, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#FFFFFF'
    };
  }

  /**
   * Helper function: buildTrendLinePrimitiveOptions.
   */
  function buildTrendLinePrimitiveOptions(pointA, pointB, record, draft) {
    var style = normalizeTrendLineStyle(record && record.style, draft);
    return {
      color: style.color,
      selectedColor: style.selectedColor,
      hoverColor: style.hoverColor,
      width: style.width,
      lineStyle: style.lineStyle,
      opacity: style.opacity,
      extendMode: normalizeTrendLineExtendMode(record && record.extendMode),
      showHandles: !!draft,
      selected: !!(record && record.selected),
      draft: !!draft,
      handleFillColor: style.handleFillColor,
      label: draft ? '' : formatDelta(pointB.price - pointA.price),
      labelBuilder: draft ? null : function (a, b) { return formatDelta(b.price - a.price); },
      labelBackgroundColor: style.labelBackgroundColor,
      labelTextColor: style.labelTextColor
    };
  }

  /**
   * Creates the visual primitive object that gets rendered on the chart canvas.
   */
  function createTrendLinePrimitive(pointA, pointB, record, draft) {
    return createLinePrimitive(
      pointA,
      pointB,
      buildTrendLinePrimitiveOptions(pointA, pointB, record || {}, draft)
    );
  }

  /**
   * Builds a serialized record object representing the current state of the drawing tool for persistence.
   */
  function buildTrendLineRecord(points, style, extendMode) {
    var now = Date.now();
    return {
      type: 'trendline',
      paneId: 'main',
      points: clonePoints(points.slice(0, 2)),
      style: Object.assign({}, normalizeTrendLineStyle(style, false)),
      extendMode: normalizeTrendLineExtendMode(extendMode),
      locked: false,
      visible: true,
      selected: false,
      createdAt: now,
      updatedAt: now
    };
  }

  /**
   * Constructor function for the drawing tool class, initializing its state and event listeners.
   */
  function TrendLineTool(chart, series, manager) {
    BaseTool.call(this, 'trendline', chart, series, manager);
    this._points = [];
    this._preview = null;
    this._style = normalizeTrendLineStyle(null, false);
    this._extendMode = 'none';
    this._handleClick = this._handleClick.bind(this);
    this._handleMove = this._handleMove.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
      this._chart.subscribeCrosshairMove(this._handleMove);
    }
  }

  TrendLineTool.prototype = Object.create(BaseTool.prototype);
  TrendLineTool.prototype.constructor = TrendLineTool;
  /**
   * Initiates the drawing process for the tool.
   */
  TrendLineTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._resetDrawingSession();
  };
  /**
   * Helper function: _resetDrawingSession.
   */
  TrendLineTool.prototype._resetDrawingSession = function () {
    this._points = [];
    this._removePreview();
  };
  /**
   * Terminates the active drawing process and cleans up.
   */
  TrendLineTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._resetDrawingSession();
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  TrendLineTool.prototype._removePreview = function () {
    if (this._preview) {
      try { this._series.detachPrimitive(this._preview); } catch (_error) {}
      this._preview = null;
    }
  };
  /**
   * Helper function: _sameLogicalPoint.
   */
  TrendLineTool.prototype._sameLogicalPoint = function (pointA, pointB) {
    return pointA && pointB && pointA.time === pointB.time && pointA.price === pointB.price;
  };
  /**
   * Helper function: _startPreview.
   */
  TrendLineTool.prototype._startPreview = function (point) {
    // Draft anchors use the same coordinate object as final drawings, so snapping and live coordinate math stay identical.
    this._preview = createTrendLinePrimitive(point, point, {
      style: this._style,
      extendMode: this._extendMode,
      selected: true
    }, true);
    this._series.attachPrimitive(this._preview);
  };
  /**
   * Helper function: _completeTrendLine.
   */
  TrendLineTool.prototype._completeTrendLine = function (secondPoint) {
    var firstPoint = this._points[0];
    if (!firstPoint || !secondPoint || this._sameLogicalPoint(firstPoint, secondPoint)) {
      return;
    }
    var points = [clonePoint(firstPoint), clonePoint(secondPoint)];
    this._removePreview();
    var serialized = buildTrendLineRecord(points, this._style, this._extendMode);
    this._completeDrawing(
      createTrendLinePrimitive(points[0], points[1], serialized, false),
      null,
      serialized
    );
  };
  /**
   * Handles click events on the chart to process point placement for the drawing tool.
   */
  TrendLineTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    if (this._points.length === 0) {
      this._points = [clonePoint(point)];
      this._startPreview(this._points[0]);
      return;
    }
    this._completeTrendLine(point);
  };
  /**
   * Helper function: _handleMove.
   */
  TrendLineTool.prototype._handleMove = function (param) {
    if (!this._drawing || !this._preview || this._points.length !== 1) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    // Only the lightweight primitive mutates during preview; React persistence waits until the second anchor is confirmed.
    this._preview.updatePoints(this._points[0], point);
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  TrendLineTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
      this._chart.unsubscribeCrosshairMove(this._handleMove);
    }
  };

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'trendline',
    defaultLabel: 'Trend Line',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new TrendLineTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createTrendLinePrimitive(points[0], points[1], record, false);
    }
  });
`,
};
