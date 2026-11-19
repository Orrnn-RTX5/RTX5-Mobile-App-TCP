// =============================================================================
// FILE: extendedLineRuntime.ts
//
// Drawing tool "Extended Line" (tool id "extendedLine"): a straight line through two points that
// continues past both points to the edges of the chart. Its default color is purple.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, clonePoint, clonePoints) and the trend line script's createTrendLinePrimitive.
//
// How the user places it: 2 points. The first tap (or finger down) sets the first point and a
// dashed preview line appears. The preview follows the finger. A second tap, or lifting the finger
// after a drag, sets the second point. A second point at the same time and price as the first is
// ignored. Nothing is saved until the second point is set. What is saved: the 2 points (time +
// price), the style colors, and an extend mode that is always "both".
//
// Main parts of the script, in order:
// - buildExtendedLineRecord: builds the object that is saved for a finished line (purple colors
//   unless a style is given, extend mode "both", not locked, visible, not selected, times).
// - createExtendedLinePrimitive: makes the chart object. It reuses the trend line's drawing code
//   and forces the line to extend both ways.
// - ExtendedLineTool: the tool class, built on the engine's BaseTool. On phones the engine feeds
//   touches to it; otherwise it listens to the chart's own click and move events. startDrawing /
//   stopDrawing / _resetDrawingSession clear the points and the preview. _removePreview takes the
//   preview off the chart. _sameLogicalPoint tells if two points are equal. _startPreview shows
//   the dashed preview at the first point. _handleClick stores the first point or finishes the
//   line. _handleMove moves the preview end with the finger. _completeExtendedLine builds the
//   final line and hands it to the engine (_completeDrawing). remove stops listening.
// - registerEnhancedDrawingTool: registers the tool as "extendedLine" with the default name
//   "Extended Line" and 2 required points. createPrimitiveFromRecord redraws a saved line.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Extended Line drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const extendedLineEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'extendedLine',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function buildExtendedLineRecord(points, style) {
    var now = Date.now();
    return {
      type: 'extendedLine',
      paneId: 'main',
      points: clonePoints(points.slice(0, 2)),
      style: Object.assign({
        color: '#7C3AED',
        selectedColor: '#6D28D9',
        hoverColor: '#8B5CF6'
      }, style && typeof style === 'object' ? style : {}),
      extendMode: 'both',
      locked: false,
      visible: true,
      selected: false,
      createdAt: now,
      updatedAt: now
    };
  }

  function createExtendedLinePrimitive(pointA, pointB, record, draft) {
    var source = Object.assign({}, record || {}, { extendMode: 'both' });
    source.style = Object.assign({
      color: '#7C3AED',
      selectedColor: '#6D28D9',
      hoverColor: '#8B5CF6'
    }, source.style && typeof source.style === 'object' ? source.style : {});
    return createTrendLinePrimitive(pointA, pointB, source, draft);
  }

  function ExtendedLineTool(chart, series, manager) {
    BaseTool.call(this, 'extendedLine', chart, series, manager);
    this._points = [];
    this._preview = null;
    this._style = {
      color: '#7C3AED',
      selectedColor: '#6D28D9',
      hoverColor: '#8B5CF6'
    };
    this._handleClick = this._handleClick.bind(this);
    this._handleMove = this._handleMove.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
      this._chart.subscribeCrosshairMove(this._handleMove);
    }
  }

  ExtendedLineTool.prototype = Object.create(BaseTool.prototype);
  ExtendedLineTool.prototype.constructor = ExtendedLineTool;
  ExtendedLineTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._resetDrawingSession();
  };
  ExtendedLineTool.prototype._resetDrawingSession = function () {
    this._points = [];
    this._removePreview();
  };
  ExtendedLineTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._resetDrawingSession();
  };
  ExtendedLineTool.prototype._removePreview = function () {
    if (this._preview) {
      try { this._series.detachPrimitive(this._preview); } catch (_error) {}
      this._preview = null;
    }
  };
  ExtendedLineTool.prototype._sameLogicalPoint = function (pointA, pointB) {
    return pointA && pointB && pointA.time === pointB.time && pointA.price === pointB.price;
  };
  ExtendedLineTool.prototype._startPreview = function (point) {
    var serialized = buildExtendedLineRecord([point, point], this._style);
    this._preview = createExtendedLinePrimitive(point, point, Object.assign({}, serialized, { selected: true }), true);
    this._series.attachPrimitive(this._preview);
  };
  ExtendedLineTool.prototype._completeExtendedLine = function (secondPoint) {
    var firstPoint = this._points[0];
    if (!firstPoint || !secondPoint || this._sameLogicalPoint(firstPoint, secondPoint)) {
      return;
    }
    var points = [clonePoint(firstPoint), clonePoint(secondPoint)];
    this._removePreview();
    var serialized = buildExtendedLineRecord(points, this._style);
    this._completeDrawing(createExtendedLinePrimitive(points[0], points[1], serialized, false), null, serialized);
  };
  ExtendedLineTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    if (this._points.length === 0) {
      this._points = [clonePoint(point)];
      this._startPreview(this._points[0]);
      return;
    }
    this._completeExtendedLine(point);
  };
  ExtendedLineTool.prototype._handleMove = function (param) {
    if (!this._drawing || !this._preview || this._points.length !== 1) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._preview.updatePoints(this._points[0], point);
  };
  ExtendedLineTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
      this._chart.unsubscribeCrosshairMove(this._handleMove);
    }
  };

  registerEnhancedDrawingTool({
    kind: 'extendedLine',
    defaultLabel: 'Extended Line',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new ExtendedLineTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createExtendedLinePrimitive(points[0], points[1], record, false);
    }
  });
`,
};
