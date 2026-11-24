// =============================================================================
// FILE: horizontalLineRuntime.ts
//
// Drawing tool "Horizontal Line" (tool id "horizontalLine"): a flat line at one price that runs
// across the whole chart, from the left edge to the right edge. A finished line shows its price in
// a small label. Traders use it to mark support / resistance levels.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, createLinePrimitive, clonePoint, clonePoints, isFiniteNumber).
//
// How the user places it: 1 tap. The tap sets the price; the line is finished at once (there is no
// preview step). Inside, the line still has 2 points: the tapped point and a helper point one
// second later at the same price. This gives the shared line object a direction to extend in.
// Editing later (cursor mode): dragging the line or an end moves the price; the 2 points always
// keep the same price, so the line stays flat. What is saved: the 2 points (time + price, same
// price), the style (color, width, line style, opacity, label colors) and extendMode, which is
// always "both".
//
// Main parts of the script, in order:
// - normalizePriceLineStyle: fills in default style values (teal, 1.8 px, solid) and keeps numbers
//   inside safe limits. A draft is dashed and see-through. Takes the default color as an input, so
//   other price-line tools can reuse it.
// - offsetPriceLinePoint: copies a point and moves it by a time step and a price step.
// - createHorizontalLinePointPair: builds the tapped point plus the helper point described above.
// - buildHorizontalLineRecord: builds the object that is saved. It adds the helper point when only
//   one point is given and forces both points to the same price.
// - createHorizontalLinePrimitive: builds the chart object with the shared line object, extended
//   both ways, with the price label. It also adds buildEditPoints, which keeps the line flat while
//   it is dragged.
// - HorizontalLineTool (startDrawing, _handleClick, remove): one tap creates and finishes the line
//   and hands it to the engine (_completeDrawing).
// - registerEnhancedDrawingTool: registers the tool as "horizontalLine" with the default name
//   "Horizontal Line" and 2 required points (the helper point counts). createPrimitiveFromRecord
//   redraws a saved line.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Horizontal Line drawing tool. It is collected by drawingTools/runtime/index.ts
 * and runs inside the chart WebView, not in the app itself.
 */
export const horizontalLineEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'horizontalLine',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  /**
   * Normalizes the style configuration for the drawing tool, providing defaults for missing values.
   */
  function normalizePriceLineStyle(style, draft, fallbackColor) {
    var source = style && typeof style === 'object' ? style : {};
    return {
      color: typeof source.color === 'string' ? source.color : fallbackColor,
      selectedColor: typeof source.selectedColor === 'string' ? source.selectedColor : '#0F766E',
      hoverColor: typeof source.hoverColor === 'string' ? source.hoverColor : '#14B8A6',
      width: isFiniteNumber(source.width) ? Math.max(1, Math.min(8, source.width)) : 1.8,
      lineStyle: draft ? 'dashed' : (source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid'),
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : (draft ? 0.72 : 1),
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : '#FFFFFF',
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(15, 23, 42, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#FFFFFF'
    };
  }

  /**
   * Calculates and returns a new point offset from the given point by time and price steps.
   */
  function offsetPriceLinePoint(point, timeStep, priceStep) {
    var next = clonePoint(point);
    if (isFiniteNumber(next.time)) next.time += timeStep;
    if (isFiniteNumber(next.timestamp)) next.timestamp += timeStep;
    if (isFiniteNumber(next.dataIndex)) next.dataIndex += timeStep >= 0 ? 1 : -1;
    next.price += priceStep;
    return next;
  }

  /**
   * Creates an initial pair of points required to form the base shape of the drawing.
   */
  function createHorizontalLinePointPair(point) {
    var first = clonePoint(point);
    var second = offsetPriceLinePoint(point, 1, 0);
    second.price = first.price;
    return [first, second];
  }

  /**
   * Builds a serialized record object representing the current state of the drawing tool for persistence.
   */
  function buildHorizontalLineRecord(points, style) {
    var now = Date.now();
    var pair = clonePoints(points.slice(0, 2));
    if (pair.length === 1) {
      pair = createHorizontalLinePointPair(pair[0]);
    }
    if (pair.length >= 2) {
      pair[1].price = pair[0].price;
    }
    return {
      type: 'horizontalLine',
      paneId: 'main',
      points: pair,
      style: Object.assign({}, normalizePriceLineStyle(style, false, '#14B8A6')),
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
  function createHorizontalLinePrimitive(pointA, pointB, record, draft) {
    var pair = buildHorizontalLineRecord([pointA, pointB || pointA], record && record.style, false).points;
    var style = normalizePriceLineStyle(record && record.style, draft, '#14B8A6');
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
      label: draft ? '' : String(pair[0].price),
      labelIsPrice: !draft,
      labelBackgroundColor: style.labelBackgroundColor,
      labelTextColor: style.labelTextColor
    });
    primitive.buildEditPoints = function (part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || originalPoints.length < 2 || !editPoint) return null;
      var next = clonePoints(originalPoints.slice(0, 2));
      if (part === 'p1') {
        next[0].time = editPoint.time;
        if (editPoint.timestamp !== undefined) next[0].timestamp = editPoint.timestamp;
        else if (next[0].timestamp !== undefined && isFiniteNumber(editPoint.time)) next[0].timestamp = editPoint.time;
        if (editPoint.dataIndex !== undefined) next[0].dataIndex = editPoint.dataIndex;
      }
      if (part === 'p2') {
        next[1].time = editPoint.time;
        if (editPoint.timestamp !== undefined) next[1].timestamp = editPoint.timestamp;
        else if (next[1].timestamp !== undefined && isFiniteNumber(editPoint.time)) next[1].timestamp = editPoint.time;
        if (editPoint.dataIndex !== undefined) next[1].dataIndex = editPoint.dataIndex;
      }
      if (part === 'body') {
        var timeDelta = isFiniteNumber(editPoint.time) && isFiniteNumber(startPoint.time) ? editPoint.time - startPoint.time : 0;
        var dataIndexDelta = isFiniteNumber(editPoint.dataIndex) && isFiniteNumber(startPoint.dataIndex)
          ? editPoint.dataIndex - startPoint.dataIndex
          : null;
        next.forEach(function (point) {
          if (isFiniteNumber(point.time)) point.time += timeDelta;
          if (isFiniteNumber(point.timestamp)) point.timestamp += timeDelta;
          if (dataIndexDelta !== null && isFiniteNumber(point.dataIndex)) point.dataIndex += dataIndexDelta;
        });
      }
      next[0].price = editPoint.price;
      next[1].price = editPoint.price;
      return next;
    };
    return primitive;
  }

  /**
   * Constructor function for the drawing tool class, initializing its state and event listeners.
   */
  function HorizontalLineTool(chart, series, manager) {
    BaseTool.call(this, 'horizontalLine', chart, series, manager);
    this._handleClick = this._handleClick.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
    }
  }

  HorizontalLineTool.prototype = Object.create(BaseTool.prototype);
  HorizontalLineTool.prototype.constructor = HorizontalLineTool;
  /**
   * Initiates the drawing process for the tool.
   */
  HorizontalLineTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
  };
  /**
   * Handles click events on the chart to process point placement for the drawing tool.
   */
  HorizontalLineTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    var points = createHorizontalLinePointPair(point);
    var serialized = buildHorizontalLineRecord(points, null);
    this._completeDrawing(createHorizontalLinePrimitive(points[0], points[1], serialized, false), null, serialized);
  };
  /**
   * Removes the tool and cleans up associated event listeners.
   */
  HorizontalLineTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
    }
  };

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'horizontalLine',
    defaultLabel: 'Horizontal Line',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new HorizontalLineTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createHorizontalLinePrimitive(points[0], points[1], record, false);
    }
  });
`,
};
