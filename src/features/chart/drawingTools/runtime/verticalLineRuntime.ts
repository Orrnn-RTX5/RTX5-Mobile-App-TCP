// =============================================================================
// FILE: verticalLineRuntime.ts
//
// Drawing tool "Vertical Line" (tool id "verticalLine"): an up-and-down line at one time that goes
// through the whole height of the chart. Its default color is indigo.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, createLinePrimitive, normalizePriceLineStyle, clonePoint, clonePoints).
//
// How the user places it: one tap. The line is finished at once; there is no preview. Inside, the
// line still has 2 points at the same time: the tapped point and a second point one price unit
// higher, so the line has a direction (up and down). Editing later: dragging the line or either
// end moves it to the new time; both points always keep the same time. What is saved: the 2
// points, the line style (colors, width, line style, opacity) and an extend mode that is always
// "both".
//
// Main parts of the script, in order:
// - createVerticalLinePointPair: makes the 2 internal points from one tapped point.
// - buildVerticalLineRecord: builds the object that is saved. It makes sure both points share the
//   same time and uses the shared price-line style with indigo as the default color.
// - createVerticalLinePrimitive: builds the chart object with the shared createLinePrimitive (no
//   label). Its buildEditPoints function decides how points change while the user drags the line:
//   the time follows the finger and both points keep that one time.
// - VerticalLineTool: the tool class, built on the engine's BaseTool. _handleClick turns one tap
//   into a finished line and hands it to the engine (_completeDrawing). remove stops listening to
//   the chart's click events.
// - registerEnhancedDrawingTool: registers the tool as "verticalLine" with the default name
//   "Vertical Line" and 2 required points. createPrimitiveFromRecord redraws a saved line.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Vertical Line drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const verticalLineEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'verticalLine',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  /**
   * Creates an initial pair of points required to form the base shape of the drawing.
   */
  function createVerticalLinePointPair(point) {
    var first = clonePoint(point);
    var second = clonePoint(point);
    second.price = point.price + 1;
    return [first, second];
  }

  /**
   * Builds a serialized record object representing the current state of the drawing tool for persistence.
   */
  function buildVerticalLineRecord(points, style) {
    var now = Date.now();
    var pair = clonePoints(points.slice(0, 2));
    if (pair.length === 1) {
      pair = createVerticalLinePointPair(pair[0]);
    }
    if (pair.length >= 2) {
      pair[1].time = pair[0].time;
    }
    return {
      type: 'verticalLine',
      paneId: 'main',
      points: pair,
      style: Object.assign({}, normalizePriceLineStyle(style, false, '#6366F1')),
      extendMode: 'both',
      locked: false,
      visible: true,
      selected: false,
      createdAt: now,
      updatedAt: now
    };
  }

  /**
   * Creates the visual primitive object that gets rendered on the chart canvas.
   */
  function createVerticalLinePrimitive(pointA, pointB, record, draft) {
    var pair = buildVerticalLineRecord([pointA, pointB || pointA], record && record.style).points;
    var style = normalizePriceLineStyle(record && record.style, draft, '#6366F1');
    var primitive = createLinePrimitive(pair[0], pair[1], {
      color: style.color,
      selectedColor: style.selectedColor,
      hoverColor: style.hoverColor,
      width: style.width,
      lineStyle: style.lineStyle,
      opacity: style.opacity,
      extendMode: 'both',
      singleHandle: 'center',
      showHandles: !!draft,
      selected: !!(record && record.selected),
      visible: !(record && record.hidden === true) && !(record && record.visible === false),
      draft: !!draft,
      handleFillColor: style.handleFillColor,
      label: '',
      labelBackgroundColor: style.labelBackgroundColor,
      labelTextColor: style.labelTextColor
    });
    primitive.buildEditPoints = function (part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || originalPoints.length < 2 || !editPoint) return null;
      var next = clonePoints(originalPoints.slice(0, 2));
      if (part === 'p1') next[0].price = editPoint.price;
      if (part === 'p2') next[1].price = editPoint.price;
      if (part === 'body') {
        var priceDelta = editPoint.price - startPoint.price;
        next.forEach(function (point) {
          point.price += priceDelta;
        });
      }
      next[0].time = editPoint.time;
      next[1].time = editPoint.time;
      if (editPoint.timestamp !== undefined) {
        next[0].timestamp = editPoint.timestamp;
        next[1].timestamp = editPoint.timestamp;
      } else if (isFiniteNumber(editPoint.time)) {
        if (next[0].timestamp !== undefined) next[0].timestamp = editPoint.time;
        if (next[1].timestamp !== undefined) next[1].timestamp = editPoint.time;
      }
      if (editPoint.dataIndex !== undefined) {
        next[0].dataIndex = editPoint.dataIndex;
        next[1].dataIndex = editPoint.dataIndex;
      }
      return next;
    };
    return primitive;
  }

  /**
   * Constructor function for the drawing tool class, initializing its state and event listeners.
   */
  function VerticalLineTool(chart, series, manager) {
    BaseTool.call(this, 'verticalLine', chart, series, manager);
    this._handleClick = this._handleClick.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
    }
  }

  VerticalLineTool.prototype = Object.create(BaseTool.prototype);
  VerticalLineTool.prototype.constructor = VerticalLineTool;
  /**
   * Initiates the drawing process for the tool.
   */
  VerticalLineTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
  };
  /**
   * Handles click events on the chart to process point placement for the drawing tool.
   */
  VerticalLineTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    var points = createVerticalLinePointPair(point);
    var serialized = buildVerticalLineRecord(points, null);
    this._completeDrawing(createVerticalLinePrimitive(points[0], points[1], serialized, false), null, serialized);
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  VerticalLineTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
    }
  };

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'verticalLine',
    defaultLabel: 'Vertical Line',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new VerticalLineTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createVerticalLinePrimitive(points[0], points[1], record, false);
    }
  });
`,
};
