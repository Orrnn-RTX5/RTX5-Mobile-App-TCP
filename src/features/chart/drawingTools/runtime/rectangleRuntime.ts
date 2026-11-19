// =============================================================================
// FILE: rectangleRuntime.ts
//
// Drawing tool "Rectangle" (tool id "rectangle"): a plain box between two opposite corners, with a
// grey border and a light grey fill. No label and no price range by default. It reuses the box
// drawing code of the Highlight tool (createHighlightBoxPrimitive in highlightBoxRuntime.ts), only
// with its own default style.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, clonePoints, isFiniteNumber) and the Highlight helpers.
//
// How the user places it: 2 points = 2 opposite corners. The first tap (or finger down) sets one
// corner. A light preview box follows the finger. A second tap, or lifting the finger after a
// drag, sets the other corner. Both points at the same time and price are ignored. Editing later
// works like the Highlight box: drag a handle to resize, drag the body to move. What is saved: the
// 2 corner points (time + price), the style (fill, border color / width / style, opacity, corner
// radius, label settings, handle settings) and extendMode (stretch the box to the left / right
// chart edge). The finished box always gets the name "Rectangle".
//
// Main parts of the script, in order:
// - normalizeRectangleStyle: fills in default style values (slate grey border 1.5 px, light fill,
//   square corners, label off, price range always off) and keeps numbers inside safe limits. A
//   draft (the preview while drawing) is lighter.
// - normalizeRectangleRecord: cleans a saved record (style, extend mode, flags) before drawing.
// - buildRectangleRecord: builds the object that is saved for a finished rectangle.
// - RectangleTool (startDrawing, stopDrawing, _resetDrawingSession, _startPreview, _handleClick,
//   _handleMove, _completeRectangle, remove): collects the 2 corners, moves the preview, and hands
//   the finished box to the engine (_completeDrawing).
// - registerEnhancedDrawingTool: registers the tool as "rectangle" with the default name
//   "Rectangle" and 2 required points. createPrimitiveFromRecord redraws a saved rectangle with
//   the rectangle style applied first.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Rectangle drawing tool. It is collected by drawingTools/runtime/index.ts and runs
 * inside the chart WebView, not in the app itself.
 */
export const rectangleEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'rectangle',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizeRectangleStyle(style, draft) {
    var source = style && typeof style === 'object' ? style : {};
    var borderColor = typeof source.borderColor === 'string'
      ? source.borderColor
      : (typeof source.color === 'string' ? source.color : '#64748B');
    var opacity = isFiniteNumber(source.opacity) ? Math.max(0.08, Math.min(1, source.opacity)) : (draft ? 0.72 : 1);
    return {
      fillColor: typeof source.fillColor === 'string' ? source.fillColor : (draft ? 'rgba(100, 116, 139, 0.06)' : 'rgba(100, 116, 139, 0.12)'),
      borderColor: borderColor,
      selectedBorderColor: typeof source.selectedBorderColor === 'string' ? source.selectedBorderColor : '#475569',
      hoverBorderColor: typeof source.hoverBorderColor === 'string' ? source.hoverBorderColor : '#94A3B8',
      borderWidth: isFiniteNumber(source.borderWidth) ? Math.max(1, Math.min(6, source.borderWidth)) : (isFiniteNumber(source.width) ? Math.max(1, Math.min(6, source.width)) : 1.5),
      borderStyle: normalizeHighlightLineStyle(source.borderStyle || source.lineStyle),
      opacity: opacity,
      cornerRadius: isFiniteNumber(source.cornerRadius) ? Math.max(0, Math.min(12, source.cornerRadius)) : 0,
      showLabel: source.showLabel === true,
      label: typeof source.label === 'string' ? source.label : 'Rectangle',
      labelPosition: source.labelPosition === 'bottomLeft' || source.labelPosition === 'topRight' || source.labelPosition === 'bottomRight' ? source.labelPosition : 'topLeft',
      fontSize: isFiniteNumber(source.fontSize) ? Math.max(9, Math.min(15, source.fontSize)) : 11,
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(15, 23, 42, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#F8FAFC',
      showPriceRange: false,
      showHandles: source.showHandles === false ? false : true,
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : '#FFFFFF',
      handleStrokeColor: typeof source.handleStrokeColor === 'string' ? source.handleStrokeColor : borderColor,
      handleRadius: isFiniteNumber(source.handleRadius) ? Math.max(3, Math.min(9, source.handleRadius)) : 4,
      selectedHandleRadius: isFiniteNumber(source.selectedHandleRadius) ? Math.max(4, Math.min(12, source.selectedHandleRadius)) : 5
    };
  }

  function normalizeRectangleRecord(record, draft) {
    var source = record && typeof record === 'object' ? record : {};
    return {
      type: 'rectangle',
      paneId: typeof source.paneId === 'string' ? source.paneId : 'main',
      style: normalizeRectangleStyle(source.style, draft),
      extendMode: normalizeHighlightExtendMode(source.extendMode),
      locked: !!source.locked,
      visible: source.visible === false || source.hidden === true ? false : true,
      selected: !!source.selected,
      hovered: !!source.hovered,
      draft: !!draft
    };
  }

  function buildRectangleRecord(points, style, extendMode) {
    var now = Date.now();
    return {
      type: 'rectangle',
      paneId: 'main',
      points: clonePoints(points.slice(0, 2)),
      style: normalizeRectangleStyle(style, false),
      extendMode: normalizeHighlightExtendMode(extendMode),
      locked: false,
      visible: true,
      selected: false,
      createdAt: now,
      updatedAt: now
    };
  }

  function RectangleTool(chart, series, manager) {
    BaseTool.call(this, 'rectangle', chart, series, manager);
    this._points = [];
    this._preview = null;
    this._style = normalizeRectangleStyle(null, false);
    this._extendMode = 'none';
    this._handleClick = this._handleClick.bind(this);
    this._handleMove = this._handleMove.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
      this._chart.subscribeCrosshairMove(this._handleMove);
    }
  }

  RectangleTool.prototype = Object.create(BaseTool.prototype);
  RectangleTool.prototype.constructor = RectangleTool;
  RectangleTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._resetDrawingSession();
  };
  RectangleTool.prototype._resetDrawingSession = function () {
    this._points = [];
    this._removePreview();
  };
  RectangleTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._resetDrawingSession();
  };
  RectangleTool.prototype._removePreview = function () {
    if (this._preview) {
      try { this._series.detachPrimitive(this._preview); } catch (_error) {}
      this._preview = null;
    }
  };
  RectangleTool.prototype._sameLogicalPoint = function (pointA, pointB) {
    return pointA && pointB && pointA.time === pointB.time && pointA.price === pointB.price;
  };
  RectangleTool.prototype._startPreview = function (point) {
    var record = buildRectangleRecord([point, point], this._style, this._extendMode);
    this._preview = createHighlightBoxPrimitive(point, point, record, true);
    this._series.attachPrimitive(this._preview);
  };
  RectangleTool.prototype._completeRectangle = function (secondPoint) {
    var firstPoint = this._points[0];
    if (!firstPoint || !secondPoint || this._sameLogicalPoint(firstPoint, secondPoint)) {
      return;
    }
    var points = [clonePoint(firstPoint), clonePoint(secondPoint)];
    this._removePreview();
    var serialized = buildRectangleRecord(points, this._style, this._extendMode);
    this._completeDrawing(createHighlightBoxPrimitive(points[0], points[1], serialized, false), 'Rectangle', serialized);
  };
  RectangleTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    if (this._points.length === 0) {
      this._points = [clonePoint(point)];
      this._startPreview(this._points[0]);
      return;
    }
    this._completeRectangle(point);
  };
  RectangleTool.prototype._handleMove = function (param) {
    if (!this._drawing || !this._preview || this._points.length !== 1) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._preview.updatePoints(this._points[0], point);
  };
  RectangleTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
      this._chart.unsubscribeCrosshairMove(this._handleMove);
    }
  };

  registerEnhancedDrawingTool({
    kind: 'rectangle',
    defaultLabel: 'Rectangle',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new RectangleTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var normalized = normalizeRectangleRecord(record, false);
      return createHighlightBoxPrimitive(points[0], points[1], Object.assign({}, record, normalized), false);
    }
  });
`,
};
