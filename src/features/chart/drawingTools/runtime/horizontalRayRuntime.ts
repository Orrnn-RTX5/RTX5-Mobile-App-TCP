// =============================================================================
// FILE: horizontalRayRuntime.ts
//
// Drawing tool "Horizontal Ray" (tool id "horizontalRay"): a flat line at one price that starts at
// the tapped point and runs to the right edge of the chart. A label shows its price. Its default
// color is sky blue.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, createLinePrimitive, clonePoint, clonePoints, isFiniteNumber).
//
// How the user places it: one tap. The line is finished at once; there is no preview. Inside, the
// line still has 2 points: the tapped point and a second point a tiny bit later in time at the
// same price, so the line has a direction (to the right). Editing later: dragging the line or
// either end moves it to the new price; both points always keep the same price, and the second
// point always stays after the first in time. What is saved: the 2 points, the style (colors,
// width, line style, opacity, label colors) and an extend mode that is always "right".
//
// Main parts of the script, in order:
// - normalizeHorizontalRayStyle: fills in default style values (sky blue, 2 px, solid) and keeps
//   numbers inside safe limits. A draft (preview) is dashed and see-through.
// - createHorizontalRayPointPair: makes the 2 internal points from one tapped point.
// - buildHorizontalRayRecord: builds the object that is saved. It makes sure both points have the
//   same price and that the second point is later than the first.
// - createHorizontalRayPrimitive: builds the chart object with the shared createLinePrimitive,
//   with the price as label. Its buildEditPoints function decides how points change while the user
//   drags the line (keep one price, keep the order in time).
// - HorizontalRayTool: the tool class, built on the engine's BaseTool. _handleClick turns one tap
//   into a finished ray and hands it to the engine (_completeDrawing). remove stops listening to
//   the chart's click events.
// - registerEnhancedDrawingTool: registers the tool as "horizontalRay" with the default name
//   "Horizontal Ray" and 2 required points. createPrimitiveFromRecord redraws a saved ray.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Horizontal Ray drawing tool. It is collected by drawingTools/runtime/index.ts and
 * runs inside the chart WebView, not in the app itself.
 */
export const horizontalRayEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'horizontalRay',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizeHorizontalRayStyle(style, draft) {
    var source = style && typeof style === 'object' ? style : {};
    return {
      color: typeof source.color === 'string' ? source.color : '#0EA5E9',
      selectedColor: typeof source.selectedColor === 'string' ? source.selectedColor : '#0284C7',
      hoverColor: typeof source.hoverColor === 'string' ? source.hoverColor : '#38BDF8',
      width: isFiniteNumber(source.width) ? Math.max(1, Math.min(8, source.width)) : 2,
      lineStyle: draft ? 'dashed' : (source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid'),
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : (draft ? 0.72 : 1),
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : '#FFFFFF',
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(15, 23, 42, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#FFFFFF'
    };
  }

  function createHorizontalRayPointPair(point) {
    var first = clonePoint(point);
    var second = clonePoint(point);
    if (isFiniteNumber(second.time)) second.time += 1;
    if (isFiniteNumber(second.timestamp)) second.timestamp += 1;
    if (isFiniteNumber(second.dataIndex)) second.dataIndex += 1;
    second.price = first.price;
    return [first, second];
  }

  function buildHorizontalRayRecord(points, style) {
    var now = Date.now();
    var pair = clonePoints(points.slice(0, 2));
    if (pair.length === 1) {
      pair = createHorizontalRayPointPair(pair[0]);
    }
    if (pair.length >= 2) {
      pair[1].price = pair[0].price;
      if (isFiniteNumber(pair[0].time) && isFiniteNumber(pair[1].time) && pair[1].time <= pair[0].time) {
        pair[1].time = pair[0].time + 1;
      }
      if (isFiniteNumber(pair[0].timestamp) && isFiniteNumber(pair[1].timestamp) && pair[1].timestamp <= pair[0].timestamp) {
        pair[1].timestamp = pair[0].timestamp + 1;
      }
    }
    return {
      type: 'horizontalRay',
      paneId: 'main',
      points: pair,
      style: Object.assign({}, normalizeHorizontalRayStyle(style, false)),
      extendMode: 'right',
      locked: false,
      visible: true,
      selected: false,
      createdAt: now,
      updatedAt: now
    };
  }

  function createHorizontalRayPrimitive(pointA, pointB, record, draft) {
    var pair = buildHorizontalRayRecord([pointA, pointB || pointA], record && record.style).points;
    var style = normalizeHorizontalRayStyle(record && record.style, draft);
    var primitive = createLinePrimitive(pair[0], pair[1], {
      color: style.color,
      selectedColor: style.selectedColor,
      hoverColor: style.hoverColor,
      width: style.width,
      lineStyle: style.lineStyle,
      opacity: style.opacity,
      extendMode: 'right',
      singleHandle: 'p1',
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
      } else if (part === 'p1') {
        next[0].time = editPoint.time;
        if (editPoint.timestamp !== undefined) next[0].timestamp = editPoint.timestamp;
        else if (next[0].timestamp !== undefined && isFiniteNumber(editPoint.time)) next[0].timestamp = editPoint.time;
        if (editPoint.dataIndex !== undefined) next[0].dataIndex = editPoint.dataIndex;
        if (isFiniteNumber(next[0].time)) {
          next[1].time = next[0].time + 1;
          if (next[1].timestamp !== undefined) next[1].timestamp = next[1].time;
        }
        if (isFiniteNumber(next[0].dataIndex)) next[1].dataIndex = next[0].dataIndex + 1;
      } else if (part === 'p2') {
        next[1].time = editPoint.time;
        if (editPoint.timestamp !== undefined) next[1].timestamp = editPoint.timestamp;
        else if (next[1].timestamp !== undefined && isFiniteNumber(editPoint.time)) next[1].timestamp = editPoint.time;
        if (editPoint.dataIndex !== undefined) next[1].dataIndex = editPoint.dataIndex;
      }
      next[0].price = editPoint.price;
      next[1].price = editPoint.price;
      if (isFiniteNumber(next[0].time) && isFiniteNumber(next[1].time) && next[1].time <= next[0].time) {
        next[1].time = next[0].time + 1;
        if (next[1].timestamp !== undefined) next[1].timestamp = next[1].time;
      }
      return next;
    };
    return primitive;
  }

  function HorizontalRayTool(chart, series, manager) {
    BaseTool.call(this, 'horizontalRay', chart, series, manager);
    this._style = normalizeHorizontalRayStyle(null, false);
    this._handleClick = this._handleClick.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
    }
  }

  HorizontalRayTool.prototype = Object.create(BaseTool.prototype);
  HorizontalRayTool.prototype.constructor = HorizontalRayTool;
  HorizontalRayTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
  };
  HorizontalRayTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    var points = createHorizontalRayPointPair(point);
    var serialized = buildHorizontalRayRecord(points, this._style);
    this._completeDrawing(createHorizontalRayPrimitive(points[0], points[1], serialized, false), null, serialized);
  };
  HorizontalRayTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
    }
  };

  registerEnhancedDrawingTool({
    kind: 'horizontalRay',
    defaultLabel: 'Horizontal Ray',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new HorizontalRayTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createHorizontalRayPrimitive(points[0], points[1], record, false);
    }
  });
`,
};
