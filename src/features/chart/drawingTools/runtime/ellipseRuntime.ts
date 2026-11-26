// =============================================================================
// FILE: ellipseRuntime.ts
//
// Drawing tool "Circle / Ellipse" (tool id "ellipse"): an oval that fits inside the box between
// two opposite corners, with a purple border and a light purple fill. Use it to circle an area of
// the chart. A label is possible but off by default.
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, PrimitiveBase, clonePoints, roundRectPath) and some Highlight helpers from
// highlightBoxRuntime.ts (normalizeHighlightLineStyle, highlightDashPattern, drawHighlightHandle,
// distanceToHighlightPoint).
//
// How the user places it: 2 points = 2 opposite corners of the box around the oval. The first tap
// (or finger down) sets one corner. A light preview oval follows the finger. A second tap, or
// lifting the finger after a drag, sets the other corner. Both points at the same time and price
// are ignored. Editing later (cursor mode): dragging one of the 8 round handles (corners and side
// middles of the box) resizes the oval; dragging inside it or its border moves the whole oval.
// What is saved: the 2 corner points (time + price) and the style (fill, border color / width /
// style, opacity, label settings, handle settings). The finished oval always gets the name "Circle
// / Ellipse".
//
// Main parts of the script, in order:
// - normalizeEllipseStyle: fills in default style values (purple, 1.5 px border, label off,
//   handles on) and keeps numbers inside safe limits. A draft (the preview) is lighter.
// - normalizeEllipseRecord: cleans a saved record (style, flags) before drawing; never extended.
// - resolveEllipseRenderBox: the box on screen between the 2 corner pixels.
// - drawEllipsePath: draws the oval shape; falls back to a circle when the browser has no ellipse
//   drawing function.
// - buildEllipseLabel: the label text, only when the label is turned on.
// - createEllipsePrimitive: builds the chart object. Inside it:
//   EllipsePaneRenderer.draw paints the fill, border, optional label and handles (clipped to the
//   chart area); EllipsePaneView.update turns time / price into screen pixels;
//   EllipsePrimitive keeps the 2 points and state (setVisible, setSelected, setHovered,
//   updatePoints, getPoints, getLogicalBounds, getHandleCoordinates, getGeometry), finds what the
//   finger touches using the oval shape (hitTest: a handle, the border or the inside), and
//   computes resized corners when a handle is dragged (buildEditPoints).
// - buildEllipseRecord: builds the object that is saved for a finished oval.
// - EllipseTool (startDrawing, stopDrawing, _resetDrawingSession, _startPreview, _handleClick,
//   _handleMove, _completeEllipse, remove): collects the 2 corners, moves the preview, and hands
//   the finished oval to the engine (_completeDrawing).
// - registerEnhancedDrawingTool: registers the tool as "ellipse" with the default name "Circle /
//   Ellipse" and 2 required points. createPrimitiveFromRecord redraws a saved oval.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the Circle / Ellipse drawing tool. It is collected by drawingTools/runtime/index.ts
 * and runs inside the chart WebView, not in the app itself.
 */
export const ellipseEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'ellipse',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function normalizeEllipseStyle(style, draft) {
    var source = style && typeof style === 'object' ? style : {};
    var borderColor = typeof source.borderColor === 'string'
      ? source.borderColor
      : (typeof source.color === 'string' ? source.color : '#8B5CF6');
    var opacity = isFiniteNumber(source.opacity) ? Math.max(0.08, Math.min(1, source.opacity)) : (draft ? 0.72 : 1);
    return {
      fillColor: typeof source.fillColor === 'string' ? source.fillColor : (draft ? 'rgba(139, 92, 246, 0.06)' : 'rgba(139, 92, 246, 0.12)'),
      borderColor: borderColor,
      selectedBorderColor: typeof source.selectedBorderColor === 'string' ? source.selectedBorderColor : '#7C3AED',
      hoverBorderColor: typeof source.hoverBorderColor === 'string' ? source.hoverBorderColor : '#A78BFA',
      borderWidth: isFiniteNumber(source.borderWidth) ? Math.max(1, Math.min(6, source.borderWidth)) : (isFiniteNumber(source.width) ? Math.max(1, Math.min(6, source.width)) : 1.5),
      borderStyle: normalizeHighlightLineStyle(source.borderStyle || source.lineStyle),
      opacity: opacity,
      showLabel: source.showLabel === true,
      label: typeof source.label === 'string' ? source.label : 'Circle / Ellipse',
      labelPosition: source.labelPosition === 'bottomLeft' || source.labelPosition === 'topRight' || source.labelPosition === 'bottomRight' ? source.labelPosition : 'topLeft',
      fontSize: isFiniteNumber(source.fontSize) ? Math.max(9, Math.min(15, source.fontSize)) : 11,
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(15, 23, 42, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#F8FAFC',
      showHandles: source.showHandles === true,
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : '#FFFFFF',
      handleStrokeColor: typeof source.handleStrokeColor === 'string' ? source.handleStrokeColor : borderColor,
      handleRadius: isFiniteNumber(source.handleRadius) ? Math.max(3, Math.min(9, source.handleRadius)) : 4.5,
      selectedHandleRadius: isFiniteNumber(source.selectedHandleRadius) ? Math.max(5, Math.min(12, source.selectedHandleRadius)) : 6.5
    };
  }

  function normalizeEllipseRecord(record, draft) {
    var source = record && typeof record === 'object' ? record : {};
    return {
      type: 'ellipse',
      paneId: typeof source.paneId === 'string' ? source.paneId : 'main',
      style: normalizeEllipseStyle(source.style, draft),
      extendMode: 'none',
      locked: !!source.locked,
      visible: source.visible === false || source.hidden === true ? false : true,
      selected: !!source.selected,
      hovered: !!source.hovered,
      draft: !!draft
    };
  }

  function resolveEllipseRenderBox(p1, p2) {
    var left = Math.min(p1.x, p2.x);
    var right = Math.max(p1.x, p2.x);
    var top = Math.min(p1.y, p2.y);
    var bottom = Math.max(p1.y, p2.y);
    return {
      left: left,
      right: Math.max(left + 1, right),
      top: top,
      bottom: Math.max(top + 1, bottom)
    };
  }

  function drawEllipsePath(ctx, centerX, centerY, radiusX, radiusY) {
    ctx.beginPath();
    if (typeof ctx.ellipse === 'function') {
      ctx.ellipse(centerX, centerY, Math.max(1, radiusX), Math.max(1, radiusY), 0, 0, Math.PI * 2);
      return;
    }
    ctx.arc(centerX, centerY, Math.max(1, Math.min(radiusX, radiusY)), 0, Math.PI * 2);
  }

  function buildEllipseLabel(source) {
    var style = source._options.style;
    return style.showLabel ? style.label : '';
  }

  function createEllipsePrimitive(pointA, pointB, record, draft) {
    function EllipsePaneRenderer(source, geometry) {
      this._source = source;
      this._geometry = geometry;
    }

    EllipsePaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      var geometry = this._geometry;
      if (!source._options.visible || !geometry || !geometry.p1 || !geometry.p2 || !isFiniteNumber(geometry.p1.x) || !isFiniteNumber(geometry.p1.y) || !isFiniteNumber(geometry.p2.x) || !isFiniteNumber(geometry.p2.y)) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var ratioX = scope.horizontalPixelRatio || 1;
        var ratioY = scope.verticalPixelRatio || 1;
        var paneWidth = ((scope.bitmapSize && scope.bitmapSize.width) || Math.max(geometry.p1.x, geometry.p2.x, 1)) / ratioX;
        var paneHeight = ((scope.bitmapSize && scope.bitmapSize.height) || Math.max(geometry.p1.y, geometry.p2.y, 1)) / ratioY;
        var box = resolveEllipseRenderBox(geometry.p1, geometry.p2);
        source._geometry = Object.assign({}, geometry, { box: box });

        var style = source._options.style;
        var left = Math.max(0, box.left) * ratioX;
        var top = Math.max(0, box.top) * ratioY;
        var width = Math.max(1, (Math.min(paneWidth, box.right) - Math.max(0, box.left)) * ratioX);
        var height = Math.max(1, (Math.min(paneHeight, box.bottom) - Math.max(0, box.top)) * ratioY);
        var centerX = left + (width / 2);
        var centerY = top + (height / 2);
        var radiusX = width / 2;
        var radiusY = height / 2;
        var borderColor = source._options.selected
          ? style.selectedBorderColor
          : (source._options.hovered ? style.hoverBorderColor : style.borderColor);

        ctx.save();
        if (ctx.rect && ctx.clip) {
          ctx.beginPath();
          ctx.rect(0, 0, Math.max(1, paneWidth * ratioX), Math.max(1, paneHeight * ratioY));
          ctx.clip();
        }
        ctx.globalAlpha = style.opacity;
        drawEllipsePath(ctx, centerX, centerY, radiusX, radiusY);
        ctx.fillStyle = style.fillColor;
        ctx.fill();
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = Math.max(1, style.borderWidth * ratioX);
        if (ctx.setLineDash) ctx.setLineDash(highlightDashPattern(style.borderStyle, ratioX));
        ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);

        var label = buildEllipseLabel(source);
        if (shouldRenderObjectDescriptions(source) && label) {
          var fontSize = Math.round(style.fontSize * ratioX);
          var padding = 6 * ratioX;
          ctx.font = '700 ' + fontSize + 'px Arial';
          var textWidth = ctx.measureText(label).width;
          var labelWidth = Math.min(textWidth + padding * 1.8, Math.max(20 * ratioX, width - padding));
          var labelHeight = fontSize + padding * 1.4;
          var labelX = left + padding;
          var labelY = top + padding;
          if (style.labelPosition === 'topRight' || style.labelPosition === 'bottomRight') {
            labelX = left + width - labelWidth - padding;
          }
          if (style.labelPosition === 'bottomLeft' || style.labelPosition === 'bottomRight') {
            labelY = top + height - labelHeight - padding;
          }
          labelX = Math.max(2 * ratioX, Math.min((paneWidth * ratioX) - labelWidth - 2 * ratioX, labelX));
          labelY = Math.max(2 * ratioY, Math.min((paneHeight * ratioY) - labelHeight - 2 * ratioY, labelY));
          roundRectPath(ctx, labelX, labelY, labelWidth, labelHeight, 5 * ratioX);
          ctx.fillStyle = style.labelBackgroundColor;
          ctx.fill();
          ctx.fillStyle = style.labelTextColor;
          ctx.fillText(label, labelX + padding * 0.9, labelY + labelHeight - padding * 0.6, Math.max(10, labelWidth - padding * 1.6));
        }

        if (source._options.selected || source._options.hovered || source._options.draft || style.showHandles) {
          var radius = (source._options.selected ? style.selectedHandleRadius : style.handleRadius) * ratioX;
          var handleStroke = source._options.selected ? style.selectedBorderColor : style.handleStrokeColor;
          var handles = source.getHandleCoordinates();
          handles.forEach(function (handle) {
            drawHighlightHandle(ctx, handle.x * ratioX, handle.y * ratioY, radius, style.handleFillColor, handleStroke, ratioX, source._options.selected);
          });
        }
        ctx.restore();
      });
    };

    function EllipsePaneView(source) {
      this._source = source;
      this._geometry = { p1: null, p2: null, box: null };
    }

    EllipsePaneView.prototype.update = function () {
      var series = this._source.series;
      var p1 = {
        x: resolveCoordinateFromTime(this._source.chart, series, this._source._p1.time),
        y: series.priceToCoordinate(this._source._p1.price)
      };
      var p2 = {
        x: resolveCoordinateFromTime(this._source.chart, series, this._source._p2.time),
        y: series.priceToCoordinate(this._source._p2.price)
      };
      this._geometry = { p1: p1, p2: p2, box: this._source._geometry ? this._source._geometry.box : null };
      this._source._geometry = this._geometry;
    };

    EllipsePaneView.prototype.renderer = function () {
      return new EllipsePaneRenderer(this._source, this._geometry);
    };

    function EllipsePrimitive(anchorA, anchorB, opts) {
      PrimitiveBase.call(this);
      this._p1 = clonePoint(anchorA);
      this._p2 = clonePoint(anchorB);
      this._options = Object.assign(normalizeEllipseRecord(opts, draft), {
        draft: !!draft
      });
      this._geometry = null;
      this._paneViews = [new EllipsePaneView(this)];
    }

    EllipsePrimitive.prototype = Object.create(PrimitiveBase.prototype);
    EllipsePrimitive.prototype.constructor = EllipsePrimitive;
    EllipsePrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    EllipsePrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    EllipsePrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this.requestUpdate();
    };
    EllipsePrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    EllipsePrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    EllipsePrimitive.prototype.updatePoints = function (pointA, pointB) {
      this._p1 = clonePoint(pointA);
      this._p2 = clonePoint(pointB);
      this.requestUpdate();
    };
    EllipsePrimitive.prototype.getPoints = function () {
      return clonePoints([this._p1, this._p2]);
    };
    EllipsePrimitive.prototype.getLogicalBounds = function () {
      return resolveHighlightBounds(this._p1, this._p2);
    };
    EllipsePrimitive.prototype.getHandleCoordinates = function () {
      this.updateAllViews();
      var geometry = this._geometry;
      if (!geometry || !geometry.p1 || !geometry.p2 || !isFiniteNumber(geometry.p1.x) || !isFiniteNumber(geometry.p1.y) || !isFiniteNumber(geometry.p2.x) || !isFiniteNumber(geometry.p2.y)) {
        return [];
      }
      var left = Math.min(geometry.p1.x, geometry.p2.x);
      var right = Math.max(geometry.p1.x, geometry.p2.x);
      var top = Math.min(geometry.p1.y, geometry.p2.y);
      var bottom = Math.max(geometry.p1.y, geometry.p2.y);
      var midX = left + ((right - left) / 2);
      var midY = top + ((bottom - top) / 2);
      return [
        { part: 'top-left', x: left, y: top },
        { part: 'top', x: midX, y: top },
        { part: 'top-right', x: right, y: top },
        { part: 'right', x: right, y: midY },
        { part: 'bottom-right', x: right, y: bottom },
        { part: 'bottom', x: midX, y: bottom },
        { part: 'bottom-left', x: left, y: bottom },
        { part: 'left', x: left, y: midY }
      ];
    };
    EllipsePrimitive.prototype.getGeometry = function () {
      this.updateAllViews();
      var geometry = this._geometry;
      if (!geometry || !geometry.p1 || !geometry.p2 || !isFiniteNumber(geometry.p1.x) || !isFiniteNumber(geometry.p1.y) || !isFiniteNumber(geometry.p2.x) || !isFiniteNumber(geometry.p2.y)) {
        return null;
      }
      var box = geometry.box || resolveEllipseRenderBox(geometry.p1, geometry.p2);
      return {
        p1: { x: geometry.p1.x, y: geometry.p1.y },
        p2: { x: geometry.p2.x, y: geometry.p2.y },
        anchorRect: {
          anchorLeft: Math.min(geometry.p1.x, geometry.p2.x),
          anchorRight: Math.max(geometry.p1.x, geometry.p2.x),
          top: Math.min(geometry.p1.y, geometry.p2.y),
          bottom: Math.max(geometry.p1.y, geometry.p2.y)
        },
        visibleRect: {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom
        }
      };
    };
    EllipsePrimitive.prototype.hitTest = function (point, context) {
      this.updateAllViews();
      var geometry = this._geometry;
      if (!geometry || !geometry.p1 || !geometry.p2 || !isFiniteNumber(geometry.p1.x) || !isFiniteNumber(geometry.p1.y) || !isFiniteNumber(geometry.p2.x) || !isFiniteNumber(geometry.p2.y)) {
        return null;
      }
      var isTouch = context && context.isTouch;
      var handleThreshold = isTouch ? 28 : 12;
      var edgeThreshold = isTouch ? 14 : 7;
      var handles = this.getHandleCoordinates();
      var box = geometry.box || resolveEllipseRenderBox(geometry.p1, geometry.p2);
      var minDim = Math.min(box.right - box.left, box.bottom - box.top);
      var strictlyInside = point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
      var effectiveHandleLimit = strictlyInside && minDim > 0 && minDim < handleThreshold * 2
        ? Math.min(handleThreshold, Math.max(isTouch ? 12 : 6, minDim * 0.4))
        : handleThreshold;
      var bestHandle = null;
      var bestHandleDist = Number.POSITIVE_INFINITY;
      for (var i = 0; i < handles.length; i += 1) {
        var dist = distanceToHighlightPoint(point, handles[i]);
        if (dist <= effectiveHandleLimit && dist < bestHandleDist) {
          bestHandleDist = dist;
          bestHandle = handles[i].part;
        }
      }
      if (bestHandle) {
        return { part: bestHandle };
      }
      var radiusX = Math.max(1, (box.right - box.left) / 2);
      var radiusY = Math.max(1, (box.bottom - box.top) / 2);
      var centerX = box.left + radiusX;
      var centerY = box.top + radiusY;
      var dx = (point.x - centerX) / radiusX;
      var dy = (point.y - centerY) / radiusY;
      var normalized = (dx * dx) + (dy * dy);
      var edgeBand = edgeThreshold / Math.max(1, Math.min(radiusX, radiusY));
      if (normalized <= 1 + edgeBand) {
        return { part: Math.abs(normalized - 1) <= edgeBand ? 'border' : 'body' };
      }
      return null;
    };
    EllipsePrimitive.prototype.buildEditPoints = function (part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || originalPoints.length < 2 || !editPoint) return null;
      if (part === 'body' || part === 'border') return null;
      var next = clonePoints(originalPoints.slice(0, 2));
      var time0 = timeToComparableValue(next[0].time);
      var time1 = timeToComparableValue(next[1].time);
      var leftIndex = time0 !== null && time1 !== null && time0 <= time1 ? 0 : 1;
      var rightIndex = leftIndex === 0 ? 1 : 0;
      var topIndex = next[0].price >= next[1].price ? 0 : 1;
      var bottomIndex = topIndex === 0 ? 1 : 0;
      function applyTimeMetadata(targetPoint, sourcePoint) {
        targetPoint.time = sourcePoint.time;
        if (sourcePoint.timestamp !== undefined) targetPoint.timestamp = sourcePoint.timestamp;
        else if (targetPoint.timestamp !== undefined && isFiniteNumber(sourcePoint.time)) targetPoint.timestamp = sourcePoint.time;
        if (sourcePoint.dataIndex !== undefined) targetPoint.dataIndex = sourcePoint.dataIndex;
      }
      if (part === 'top-left' || part === 'left' || part === 'bottom-left') applyTimeMetadata(next[leftIndex], editPoint);
      if (part === 'top-right' || part === 'right' || part === 'bottom-right') applyTimeMetadata(next[rightIndex], editPoint);
      if (part === 'top-left' || part === 'top' || part === 'top-right') next[topIndex].price = editPoint.price;
      if (part === 'bottom-left' || part === 'bottom' || part === 'bottom-right') next[bottomIndex].price = editPoint.price;
      return next;
    };
    return new EllipsePrimitive(pointA, pointB, record, draft);
  }

  function buildEllipseRecord(points, style) {
    var now = Date.now();
    return {
      type: 'ellipse',
      paneId: 'main',
      points: clonePoints(points.slice(0, 2)),
      style: normalizeEllipseStyle(style, false),
      extendMode: 'none',
      locked: false,
      visible: true,
      selected: false,
      createdAt: now,
      updatedAt: now
    };
  }

  function EllipseTool(chart, series, manager) {
    BaseTool.call(this, 'ellipse', chart, series, manager);
    this._points = [];
    this._preview = null;
    this._style = normalizeEllipseStyle(null, false);
    this._handleClick = this._handleClick.bind(this);
    this._handleMove = this._handleMove.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
      this._chart.subscribeCrosshairMove(this._handleMove);
    }
  }

  EllipseTool.prototype = Object.create(BaseTool.prototype);
  EllipseTool.prototype.constructor = EllipseTool;
  EllipseTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._resetDrawingSession();
  };
  EllipseTool.prototype._resetDrawingSession = function () {
    this._points = [];
    this._removePreview();
  };
  EllipseTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._resetDrawingSession();
  };
  EllipseTool.prototype._removePreview = function () {
    if (this._preview) {
      try { this._series.detachPrimitive(this._preview); } catch (_error) {}
      this._preview = null;
    }
  };
  EllipseTool.prototype._sameLogicalPoint = function (pointA, pointB) {
    return pointA && pointB && pointA.time === pointB.time && pointA.price === pointB.price;
  };
  EllipseTool.prototype._startPreview = function (point) {
    var record = buildEllipseRecord([point, point], this._style);
    this._preview = createEllipsePrimitive(point, point, record, true);
    this._series.attachPrimitive(this._preview);
  };
  EllipseTool.prototype._completeEllipse = function (secondPoint) {
    var firstPoint = this._points[0];
    if (!firstPoint || !secondPoint || this._sameLogicalPoint(firstPoint, secondPoint)) {
      return;
    }
    var points = [clonePoint(firstPoint), clonePoint(secondPoint)];
    this._removePreview();
    var serialized = buildEllipseRecord(points, this._style);
    this._completeDrawing(createEllipsePrimitive(points[0], points[1], serialized, false), 'Circle / Ellipse', serialized);
  };
  EllipseTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    if (this._points.length === 0) {
      this._points = [clonePoint(point)];
      this._startPreview(this._points[0]);
      return;
    }
    this._completeEllipse(point);
  };
  EllipseTool.prototype._handleMove = function (param) {
    if (!this._drawing || !this._preview || this._points.length !== 1) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._preview.updatePoints(this._points[0], point);
  };
  EllipseTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
      this._chart.unsubscribeCrosshairMove(this._handleMove);
    }
  };

  registerEnhancedDrawingTool({
    kind: 'ellipse',
    defaultLabel: 'Circle / Ellipse',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new EllipseTool(chart, series, manager);
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      var normalized = normalizeEllipseRecord(record, false);
      return createEllipsePrimitive(points[0], points[1], Object.assign({}, record, normalized), false);
    }
  });
`,
};
