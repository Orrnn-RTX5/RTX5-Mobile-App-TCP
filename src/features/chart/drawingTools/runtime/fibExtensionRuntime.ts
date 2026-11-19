// =============================================================================
// FILE: fibExtensionRuntime.ts
//
// Drawing tool "Fibonacci Extension" (tool id "fibExtension"): like the Fibonacci Retracement, but
// with levels that go past the second point: 0, 0.618, 1, 1.272, 1.414, 1.618, 2 and 2.618.
// Traders use it to guess where a price move may end. By default the levels are stretched to the
// right edge of the chart. The main levels (0, 1, 1.618, 2.618) are orange and a bit thicker.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, clonePoint, clonePoints) and the Fibonacci helpers of fibZoneRuntime.ts
// (createFibZonePrimitive, normalizeFibLevels, normalizeFibStyle, normalizeFibExtendMode).
//
// How the user places it: 2 points. The first tap (or finger down) sets the first point. A light
// preview with all levels follows the finger. A second tap, or lifting the finger after a drag,
// sets the second point. Both points at the same time and price are ignored. Level price = first
// price + (second price - first price) x ratio, the same formula as the retracement, so ratios
// above 1 land beyond the second point. Editing later (cursor mode): works like the retracement
// (drag a handle or the whole drawing). What is saved: the 2 points (time + price), the list of
// levels, the style and extendMode ("right" by default). Golden Pocket and OTE zones are saved as
// off.
//
// Main parts of the script, in order:
// - createDefaultFibExtensionLevels: the 8 default extension levels with their colors, line widths
//   and fills (levels above 1 get a light orange fill).
// - buildFibExtensionRecord: builds the object that is saved. It uses the default levels when none
//   are given.
// - createFibExtensionPrimitive: builds the chart object by cleaning the record and drawing it
//   with the shared Fibonacci object (createFibZonePrimitive).
// - FibExtensionTool (startDrawing, stopDrawing, _resetDrawingSession, _startPreview,
//   _handleClick, _handleMove, _completeFibExtension, remove): collects the 2 points, moves the
//   preview, and hands the finished drawing to the engine (_completeDrawing).
// - registerEnhancedDrawingTool: registers the tool as "fibExtension" with the default name
//   "Fibonacci Extension" and 2 required points. createPrimitiveFromRecord redraws a saved one.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Fibonacci Extension drawing tool. It is collected by
 * drawingTools/runtime/index.ts and runs inside the chart WebView, not in the app itself.
 */
export const fibExtensionEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'fibExtension',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  /**
   * Helper function: createDefaultFibExtensionLevels.
   */
  function createDefaultFibExtensionLevels() {
    var values = [
      [0, '0', '0%'],
      [0.618, '0.618', '61.8%'],
      [1, '1', '100%'],
      [1.272, '1.272', '127.2%'],
      [1.414, '1.414', '141.4%'],
      [1.618, '1.618', '161.8%'],
      [2, '2', '200%'],
      [2.618, '2.618', '261.8%']
    ];
    return values.map(function (entry) {
      var value = entry[0];
      var isMajor = value === 0 || value === 1 || value === 1.618 || value === 2.618;
      return {
        id: 'fib_ext_' + String(value).replace('-', 'neg_').replace('.', '_'),
        value: value,
        visible: true,
        label: entry[1],
        color: isMajor ? '#F59E0B' : '#64748B',
        lineColor: isMajor ? '#F59E0B' : '#64748B',
        lineWidth: isMajor ? 1.4 : 1,
        lineStyle: 'solid',
        fillColor: value > 1 ? 'rgba(245, 158, 11, 0.08)' : 'rgba(100, 116, 139, 0.05)',
        fillOpacity: 0.1,
        showPrice: true,
        showPercent: true
      };
    });
  }

  /**
   * Builds a serialized record object representing the current state of the drawing tool for persistence.
   */
  function buildFibExtensionRecord(points, style, levels, extendMode) {
    var now = Date.now();
    return {
      type: 'fibExtension',
      paneId: 'main',
      points: clonePoints(points.slice(0, 2)),
      levels: normalizeFibLevels(levels && levels.length ? levels : createDefaultFibExtensionLevels()),
      style: normalizeFibStyle(style, false),
      extendMode: normalizeFibExtendMode(extendMode || 'right'),
      reverse: false,
      locked: false,
      visible: true,
      selected: false,
      goldenPocket: { enabled: false, from: 0.618, to: 0.65 },
      oteZone: { enabled: false, from: 0.62, to: 0.79 },
      createdAt: now,
      updatedAt: now
    };
  }

  /**
   * Creates the visual primitive object that gets rendered on the chart canvas.
   */
  function createFibExtensionPrimitive(pointA, pointB, record, draft) {
    var normalized = buildFibExtensionRecord(
      [pointA, pointB],
      record && record.style,
      record && Array.isArray(record.levels) ? record.levels : createDefaultFibExtensionLevels(),
      record && record.extendMode
    );
    normalized.visible = !(record && record.hidden === true) && !(record && record.visible === false);
    normalized.selected = !!(record && record.selected);
    return createFibZonePrimitive(pointA, pointB, normalized, draft);
  }

  /**
   * Constructor function for the drawing tool class, initializing its state and event listeners.
   */
  function FibExtensionTool(chart, series, manager) {
    BaseTool.call(this, 'fibExtension', chart, series, manager);
    this._points = [];
    this._preview = null;
    this._style = normalizeFibStyle(null, false);
    this._levels = createDefaultFibExtensionLevels();
    this._extendMode = 'right';
    this._handleClick = this._handleClick.bind(this);
    this._handleMove = this._handleMove.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
      this._chart.subscribeCrosshairMove(this._handleMove);
    }
  }

  FibExtensionTool.prototype = Object.create(BaseTool.prototype);
  FibExtensionTool.prototype.constructor = FibExtensionTool;
  /**
   * Initiates the drawing process for the tool.
   */
  FibExtensionTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._resetDrawingSession();
  };
  /**
   * Helper function: _resetDrawingSession.
   */
  FibExtensionTool.prototype._resetDrawingSession = function () {
    this._points = [];
    this._removePreview();
  };
  /**
   * Terminates the active drawing process and cleans up.
   */
  FibExtensionTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._resetDrawingSession();
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  FibExtensionTool.prototype._removePreview = function () {
    if (this._preview) {
      try { this._series.detachPrimitive(this._preview); } catch (_error) {}
      this._preview = null;
    }
  };
  /**
   * Helper function: _sameLogicalPoint.
   */
  FibExtensionTool.prototype._sameLogicalPoint = function (pointA, pointB) {
    return pointA && pointB && pointA.time === pointB.time && pointA.price === pointB.price;
  };
  /**
   * Helper function: _startPreview.
   */
  FibExtensionTool.prototype._startPreview = function (point) {
    var serialized = buildFibExtensionRecord([point, point], this._style, this._levels, this._extendMode);
    this._preview = createFibExtensionPrimitive(point, point, Object.assign({}, serialized, { selected: true }), true);
    this._series.attachPrimitive(this._preview);
  };
  /**
   * Helper function: _completeFibExtension.
   */
  FibExtensionTool.prototype._completeFibExtension = function (secondPoint) {
    var firstPoint = this._points[0];
    if (!firstPoint || !secondPoint || this._sameLogicalPoint(firstPoint, secondPoint)) {
      return;
    }
    var points = [clonePoint(firstPoint), clonePoint(secondPoint)];
    this._removePreview();
    var serialized = buildFibExtensionRecord(points, this._style, this._levels, this._extendMode);
    this._completeDrawing(createFibExtensionPrimitive(points[0], points[1], serialized, false), null, serialized);
  };
  /**
   * Handles click events on the chart to process point placement for the drawing tool.
   */
  FibExtensionTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    if (this._points.length === 0) {
      this._points = [clonePoint(point)];
      this._startPreview(this._points[0]);
      return;
    }
    this._completeFibExtension(point);
  };
  /**
   * Helper function: _handleMove.
   */
  FibExtensionTool.prototype._handleMove = function (param) {
    if (!this._drawing || !this._preview || this._points.length !== 1) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._preview.updatePoints(this._points[0], point);
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  FibExtensionTool.prototype.remove = function () {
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
    kind: 'fibExtension',
    defaultLabel: 'Fibonacci Extension',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new FibExtensionTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createFibExtensionPrimitive(points[0], points[1], record, false);
    }
  });
`,
};
