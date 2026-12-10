// =============================================================================
// FILE: longPositionRuntime.ts
//
// Drawing tool "Position" for a long (buy) trade idea (tool id "prediction"). It plans a trade on
// the chart: an entry price, a target price (take profit) and a stop price (stop loss). This file
// also holds the shared risk / reward drawing used by the long and the short position tools
// (createRiskRewardPositionPrimitive; the short tool lives in shortPositionRuntime.ts).
//
// What a saved position looks like: a green "reward" zone from the entry to the target, a red
// "risk" zone from the entry to the stop, a solid entry line, and 3 small labels:
// "Long RR 2.00" on the entry line (reward divided by risk), "Target <price> (<change>)" and "Stop
// <price> (<change>)". If no stop price is saved, the stop is placed at the same distance from the
// entry as the target, on the other side (a 1:1 plan).
//
// This file is only a JavaScript script stored in a text string. The script runs inside the chart
// WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// drawingTools/runtime/index.ts joins all tool scripts, and plugins/enhancedDrawingToolsString.ts
// pastes them into the drawing engine. So the script can use the engine's shared helpers
// (BaseTool, BoxTool, PrimitiveBase, clonePoints, formatDelta, formatCrosshairPrice, ...).
//
// How the user places it: 2 points, with the engine's general box tool (BoxTool). The first tap
// (or finger down) is the entry, the second tap (or lifting the finger after a drag) is the
// target. While drawing, a green box with the label "Long +0.0050 (0.45%)" (price change and
// percent from entry to target) follows the finger. Note: the object created right after drawing
// is that simple box; the risk / reward look above is used when a saved position is drawn again
// from its record (createPrimitiveFromRecord). Editing later (cursor mode): drag the entry or the
// target handle to move that point; drag the zones to move the whole position. What is saved: the
// 2 points (entry, target) and the style. A record may also hold a "position" plan: stopPrice,
// accountSize and riskPercent (set elsewhere in the app).
//
// Main parts of the script, in order:
// - buildLongPositionLabel: the "Long <change> (<percent>)" text used while drawing.
// - normalizeLongPositionStyle: fills in default style values (green fill and border, dark green
//   label) and keeps numbers inside safe limits.
// - resolvePositionPlanConfig: reads the saved plan (stop price, account size, risk percent) and
//   drops values that are missing or not positive.
// - resolvePositionPlanStop: the stop price to use: the saved one, or the 1:1 mirror of the
//   target.
// - resolvePositionPlanRiskReward: reward divided by risk; empty when the risk is not positive.
// - formatPositionPlanPrice, distanceToPositionPoint: format a price for a label, and measure
//   finger distance.
// - createRiskRewardPositionPrimitive: builds the shared risk / reward chart object for "long" or
//   "short". Inside it: positionLabelText builds the "Long RR x" / "Short RR x" text;
//   drawPositionBubble draws one rounded label; PositionPaneRenderer.draw paints both zones, the
//   entry line, the 3 labels and (when selected or hovered) the 2 handles; PositionPaneView.update
//   turns entry, target and stop into screen pixels; RiskRewardPositionPrimitive keeps the points
//   and state (setVisible, setSelected, setHovered, setPoints, updatePoints, getPoints,
//   getGeometry), finds what the finger touches (hitTest:
//   entry, target or the zone area) and moves one point while it is dragged (buildEditPoints).
// - registerEnhancedDrawingTool: registers the tool as "prediction" with the default name
//   "Position" and 2 required points. createTool makes a green BoxTool with the long label;
//   createPrimitiveFromRecord redraws a saved position as a long risk / reward plan.
// =============================================================================

// The shape every tool script follows: a tool id plus the script text.
import type { EnhancedDrawingToolRuntime } from '../types';

/**
 * Script for the long Position drawing tool, plus the risk / reward drawing that the short
 * position tool reuses. It is collected by drawingTools/runtime/index.ts and runs inside the chart
 * WebView, not in the app itself.
 */
export const longPositionEnhancedDrawingToolRuntime: EnhancedDrawingToolRuntime = {
  // Tool id. It is the same id the script registers, and the id saved with each drawing.
  tool: 'prediction',

  // The JavaScript text sent to the WebView. Lines inside the text cannot hold comments (that
  // would change what is sent), so the file header above explains its parts.
  script: `
  function buildLongPositionLabel(p1, p2) {
    var delta = p2.price - p1.price;
    var pct = p1.price ? (delta / p1.price) * 100 : 0;
    return 'Long ' + formatDelta(delta) + ' (' + pct.toFixed(2) + '%)';
  }

  function normalizeLongPositionStyle(style) {
    var source = style && typeof style === 'object' ? style : {};
    var borderColor = typeof source.borderColor === 'string'
      ? source.borderColor
      : (typeof source.color === 'string' ? source.color : '#10B981');
    var borderStyle = source.borderStyle === 'dashed' || source.borderStyle === 'dotted'
      ? source.borderStyle
      : (source.lineStyle === 'dashed' || source.lineStyle === 'dotted' ? source.lineStyle : 'solid');
    return {
      fillColor: typeof source.fillColor === 'string' ? source.fillColor : 'rgba(16, 185, 129, 0.15)',
      rewardFillColor: typeof source.rewardFillColor === 'string' ? source.rewardFillColor : 'rgba(16, 185, 129, 0.16)',
      riskFillColor: typeof source.riskFillColor === 'string' ? source.riskFillColor : 'rgba(244, 63, 94, 0.16)',
      rewardEdgeColor: typeof source.rewardEdgeColor === 'string' ? source.rewardEdgeColor : '#10B981',
      riskEdgeColor: typeof source.riskEdgeColor === 'string' ? source.riskEdgeColor : '#F43F5E',
      borderColor: borderColor,
      borderWidth: isFiniteNumber(source.borderWidth || source.width) ? Math.max(1, Math.min(8, source.borderWidth || source.width)) : 1.4,
      borderStyle: borderStyle,
      opacity: isFiniteNumber(source.opacity) ? Math.max(0.1, Math.min(1, source.opacity)) : 1,
      labelBackgroundColor: typeof source.labelBackgroundColor === 'string' ? source.labelBackgroundColor : 'rgba(6, 95, 70, 0.92)',
      labelTextColor: typeof source.labelTextColor === 'string' ? source.labelTextColor : '#D1FAE5',
      rewardLabelBackgroundColor: typeof source.rewardLabelBackgroundColor === 'string' ? source.rewardLabelBackgroundColor : 'rgba(6, 95, 70, 0.92)',
      riskLabelBackgroundColor: typeof source.riskLabelBackgroundColor === 'string' ? source.riskLabelBackgroundColor : 'rgba(127, 29, 29, 0.92)',
      handleFillColor: typeof source.handleFillColor === 'string' ? source.handleFillColor : borderColor,
      handleStrokeColor: typeof source.handleStrokeColor === 'string' ? source.handleStrokeColor : '#FFFFFF',
      handleRadius: isFiniteNumber(source.handleRadius) ? Math.max(3, Math.min(9, source.handleRadius)) : 4.5,
      selectedHandleRadius: isFiniteNumber(source.selectedHandleRadius) ? Math.max(5, Math.min(12, source.selectedHandleRadius)) : 6.5
    };
  }

  /**
   * Normalizes a record's persisted risk-reward plan (stop price + sizing inputs).
   */
  function resolvePositionPlanConfig(record) {
    var plan = record && record.position && typeof record.position === 'object' ? record.position : {};
    return {
      stopPrice: isFiniteNumber(plan.stopPrice) && plan.stopPrice > 0 ? plan.stopPrice : null,
      accountSize: isFiniteNumber(plan.accountSize) && plan.accountSize > 0 ? plan.accountSize : null,
      riskPercent: isFiniteNumber(plan.riskPercent) && plan.riskPercent > 0 ? plan.riskPercent : null
    };
  }

  function resolvePositionMinPriceGap(series, refPrice) {
    try {
      var opts = series && typeof series.options === 'function' ? series.options() : null;
      var minMove = opts && opts.priceFormat && opts.priceFormat.minMove;
      if (isFiniteNumber(minMove) && minMove > 0) return minMove;
    } catch (_error) {}
    return Math.max(0.00001, Math.abs(refPrice || 0) * 0.00001);
  }

  /**
   * Effective stop price: the persisted stop when set, otherwise the 1:1
   * mirror of the target distance on the opposite side of the entry.
   */
  function resolvePositionPlanStop(entryPrice, targetPrice, stopPrice, direction) {
    if (isFiniteNumber(stopPrice) && stopPrice > 0) return stopPrice;
    if (!isFiniteNumber(entryPrice) || !isFiniteNumber(targetPrice)) return null;
    return direction === 'short'
      ? entryPrice + (entryPrice - targetPrice)
      : entryPrice - (targetPrice - entryPrice);
  }

  /**
   * Builds normalized creation points and an initialized 1:1 stop-loss plan
   * guaranteed to satisfy Long (sl < entry < tp) or Short (tp < entry < sl).
   */
  function buildInitialRiskRewardPlan(pointA, pointB, direction, series) {
    var entryPoint = clonePoint(pointA);
    var targetPoint = clonePoint(pointB || pointA);
    if (isFiniteNumber(entryPoint.time) && isFiniteNumber(targetPoint.time) && targetPoint.time < entryPoint.time) {
      var tmpTime = entryPoint.time;
      entryPoint.time = targetPoint.time;
      targetPoint.time = tmpTime;
      var tmpTimestamp = entryPoint.timestamp;
      entryPoint.timestamp = targetPoint.timestamp;
      targetPoint.timestamp = tmpTimestamp;
      var tmpDataIndex = entryPoint.dataIndex;
      entryPoint.dataIndex = targetPoint.dataIndex;
      targetPoint.dataIndex = tmpDataIndex;
    }
    var entryPrice = entryPoint.price;
    var rawTargetPrice = targetPoint.price;
    var gap = resolvePositionMinPriceGap(series, entryPrice);
    var fallbackDist = Math.max(gap * 10, Math.abs(entryPrice) * 0.005, 0.01);
    var targetPrice = rawTargetPrice;
    var stopPrice;
    if (direction === 'short') {
      if (rawTargetPrice < entryPrice) {
        var shortDist = entryPrice - rawTargetPrice;
        targetPrice = rawTargetPrice;
        stopPrice = entryPrice + shortDist;
      } else if (rawTargetPrice > entryPrice) {
        stopPrice = rawTargetPrice;
        var shortReverseDist = Math.max(gap, stopPrice - entryPrice);
        targetPrice = entryPrice > gap * 2 ? Math.max(gap, entryPrice - shortReverseDist) : (entryPrice - shortReverseDist);
      } else {
        targetPrice = entryPrice > gap * 2 ? Math.max(gap, entryPrice - fallbackDist) : (entryPrice - fallbackDist);
        stopPrice = entryPrice + fallbackDist;
      }
      if (!(targetPrice < entryPrice)) targetPrice = entryPrice - gap;
      if (!(stopPrice > entryPrice)) stopPrice = entryPrice + gap;
    } else {
      if (rawTargetPrice > entryPrice) {
        var longDist = rawTargetPrice - entryPrice;
        targetPrice = rawTargetPrice;
        stopPrice = entryPrice > gap * 2 ? Math.max(gap, entryPrice - longDist) : (entryPrice - longDist);
      } else if (rawTargetPrice < entryPrice) {
        stopPrice = entryPrice > gap * 2 ? Math.max(gap, Math.min(entryPrice - gap, rawTargetPrice)) : Math.min(entryPrice - gap, rawTargetPrice);
        var longReverseDist = Math.max(gap, entryPrice - stopPrice);
        targetPrice = entryPrice + longReverseDist;
      } else {
        targetPrice = entryPrice + fallbackDist;
        stopPrice = entryPrice > gap * 2 ? Math.max(gap, entryPrice - fallbackDist) : (entryPrice - fallbackDist);
      }
      if (!(targetPrice > entryPrice)) targetPrice = entryPrice + gap;
      if (!(stopPrice < entryPrice)) stopPrice = entryPrice - gap;
    }
    entryPoint.price = entryPrice;
    targetPoint.price = targetPrice;
    return {
      points: [entryPoint, targetPoint],
      position: {
        stopPrice: stopPrice,
        accountSize: null,
        riskPercent: null
      }
    };
  }

  /**
   * Reward-to-risk multiple for the plan, or null when the risk side is not positive.
   */
  function resolvePositionPlanRiskReward(entryPrice, targetPrice, stopPrice, direction) {
    if (!isFiniteNumber(entryPrice) || !isFiniteNumber(targetPrice) || !isFiniteNumber(stopPrice)) return null;
    var reward = direction === 'short' ? entryPrice - targetPrice : targetPrice - entryPrice;
    var risk = direction === 'short' ? stopPrice - entryPrice : entryPrice - stopPrice;
    if (risk <= 0) return null;
    return reward / risk;
  }

  function formatPositionPlanPrice(value, series) {
    if (!isFiniteNumber(value)) return '';
    if (series && typeof formatCrosshairPrice === 'function') {
      return formatCrosshairPrice(series, value);
    }
    return String(Number(value.toFixed(5)));
  }

  function distanceToPositionPoint(a, b) {
    if (!a || !b || !isFiniteNumber(a.x) || !isFiniteNumber(a.y) || !isFiniteNumber(b.x) || !isFiniteNumber(b.y)) {
      return Number.POSITIVE_INFINITY;
    }
    var dx = a.x - b.x;
    var dy = a.y - b.y;
    return Math.sqrt((dx * dx) + (dy * dy));
  }

  function applyPositionPointTime(target, source) {
    if (!target || !source) return;
    target.time = source.time;
    if (source.timestamp !== undefined) target.timestamp = source.timestamp;
    else if (target.timestamp !== undefined && isFiniteNumber(source.time)) target.timestamp = source.time;
    if (source.dataIndex !== undefined) target.dataIndex = source.dataIndex;
  }

  /**
   * Shared risk-reward position primitive for the long and short position
   * tools: reward zone (entry to target), risk zone (entry to stop), entry
   * line, 5 independent mobile handles, and RR / target / stop labels.
   */
  function createRiskRewardPositionPrimitive(pointList, record, direction) {
    var style = direction === 'short'
      ? normalizeShortPositionStyle(record && record.style)
      : normalizeLongPositionStyle(record && record.style);

    function positionLabelText(source) {
      var points = source._points;
      if (!points[0] || !points[1]) return '';
      var stop = resolvePositionPlanStop(points[0].price, points[1].price, source._options.plan.stopPrice, direction);
      var riskReward = resolvePositionPlanRiskReward(points[0].price, points[1].price, stop, direction);
      var prefix = direction === 'short' ? 'Short' : 'Long';
      return prefix + ' RR ' + (riskReward === null ? '\\u2014' : riskReward.toFixed(2));
    }

    function drawPositionBubble(ctx, x, y, text, backgroundColor, textColor, ratioX) {
      if (!text) return;
      var fontSize = Math.round(11 * ratioX);
      ctx.font = '600 ' + fontSize + 'px Arial';
      var textWidth = ctx.measureText(text).width;
      var padding = 4 * ratioX;
      var boxWidth = textWidth + padding * 2;
      var boxHeight = fontSize + padding * 1.4;
      roundRectPath(ctx, x, y - boxHeight / 2, boxWidth, boxHeight, 4 * ratioX);
      ctx.fillStyle = backgroundColor;
      ctx.fill();
      ctx.fillStyle = textColor;
      ctx.fillText(text, x + padding, y + boxHeight / 2 - padding * 1.2);
    }

    function drawPositionHandle(ctx, x, y, radius, fillColor, ratioX) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2.2 * ratioX);
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, radius + 1.2 * ratioX, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1, 1 * ratioX);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.stroke();
      ctx.restore();
    }

    function resolvePositionHandles(coords, opts) {
      if (!coords || !isFiniteNumber(coords.entryX) || !isFiniteNumber(coords.entryY) ||
          !isFiniteNumber(coords.targetX) || !isFiniteNumber(coords.targetY)) {
        return [];
      }
      var leftX = Math.min(coords.entryX, coords.targetX);
      var rightX = Math.max(coords.entryX, coords.targetX);
      var midX = (leftX + rightX) / 2;
      var handles = [
        { part: 'p1', x: coords.entryX, y: coords.entryY, fill: opts.borderColor },
        { part: 'entry', x: midX, y: coords.entryY, fill: opts.borderColor },
        { part: 'tp', x: midX, y: coords.targetY, fill: opts.rewardEdgeColor },
        { part: 'right', x: coords.targetX, y: coords.entryY, fill: opts.borderColor }
      ];
      if (isFiniteNumber(coords.stopY)) {
        handles.splice(3, 0, { part: 'sl', x: midX, y: coords.stopY, fill: opts.riskEdgeColor });
      }
      return handles;
    }

    function PositionPaneRenderer(source, coords) {
      this._source = source;
      this._coords = coords;
    }

    PositionPaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      var coords = this._coords;
      if (!source._options.visible || !coords) return;
      if (!isFiniteNumber(coords.entryX) || !isFiniteNumber(coords.entryY) ||
          !isFiniteNumber(coords.targetX) || !isFiniteNumber(coords.targetY) ||
          !isFiniteNumber(coords.stopY)) {
        return;
      }
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var ratioX = scope.horizontalPixelRatio || 1;
        var ratioY = scope.verticalPixelRatio || 1;
        var opts = source._options;
        var left = Math.min(coords.entryX, coords.targetX) * ratioX;
        var right = Math.max(coords.entryX, coords.targetX) * ratioX;
        var width = Math.max(1, right - left);
        var entryY = coords.entryY * ratioY;
        var targetY = coords.targetY * ratioY;
        var stopY = coords.stopY * ratioY;

        ctx.save();
        ctx.globalAlpha = opts.opacity;

        [
          { fromY: entryY, toY: targetY, fill: opts.rewardFillColor, edge: opts.rewardEdgeColor },
          { fromY: entryY, toY: stopY, fill: opts.riskFillColor, edge: opts.riskEdgeColor }
        ].forEach(function (zone) {
          var top = Math.min(zone.fromY, zone.toY);
          var height = Math.max(1, Math.abs(zone.toY - zone.fromY));
          ctx.beginPath();
          ctx.moveTo(left, top);
          ctx.lineTo(left + width, top);
          ctx.lineTo(left + width, top + height);
          ctx.lineTo(left, top + height);
          ctx.lineTo(left, top);
          ctx.fillStyle = zone.fill;
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(left, zone.toY);
          ctx.lineTo(left + width, zone.toY);
          ctx.strokeStyle = zone.edge;
          ctx.lineWidth = Math.max(1, ratioX);
          if (ctx.setLineDash) ctx.setLineDash([4 * ratioX, 3 * ratioX]);
          ctx.stroke();
          if (ctx.setLineDash) ctx.setLineDash([]);
        });

        ctx.beginPath();
        ctx.moveTo(left, entryY);
        ctx.lineTo(left + width, entryY);
        ctx.strokeStyle = opts.borderColor;
        ctx.lineWidth = Math.max(1, opts.borderWidth * ratioX);
        ctx.stroke();
        ctx.globalAlpha = 1;

        if (shouldRenderObjectDescriptions(source)) {
          var points = source._points;
          var reward = direction === 'short' ? points[0].price - points[1].price : points[1].price - points[0].price;
          var stopPrice = coords.stopPrice;
          var risk = direction === 'short' ? stopPrice - points[0].price : points[0].price - stopPrice;
          var labelX = left + 6 * ratioX;
          drawPositionBubble(ctx, labelX, entryY, positionLabelText(source), opts.labelBackgroundColor, opts.labelTextColor, ratioX);
          drawPositionBubble(
            ctx,
            labelX,
            (entryY + targetY) / 2,
            'Target ' + formatPositionPlanPrice(points[1].price, source.series) + ' (' + formatDelta(reward) + ')',
            opts.rewardLabelBackgroundColor,
            '#D1FAE5',
            ratioX
          );
          drawPositionBubble(
            ctx,
            labelX,
            (entryY + stopY) / 2,
            'Stop ' + formatPositionPlanPrice(stopPrice, source.series) + ' (' + formatDelta(-risk) + ')',
            opts.riskLabelBackgroundColor,
            '#FFE4E6',
            ratioX
          );
        }

        if (opts.selected || opts.hovered || opts.draft) {
          var radius = (opts.selected ? opts.selectedHandleRadius : opts.handleRadius) * ratioX;
          var handles = resolvePositionHandles(coords, opts);
          handles.forEach(function (handle) {
            drawPositionHandle(ctx, handle.x * ratioX, handle.y * ratioY, radius, handle.fill, ratioX);
          });
        }
        ctx.restore();
      });
    };

    function PositionPaneView(source) {
      this._source = source;
      this._coords = null;
    }

    PositionPaneView.prototype.update = function () {
      var source = this._source;
      var series = source.series;
      var chart = source.chart;
      var points = source._points;
      if (!points[0] || !points[1]) {
        this._coords = null;
        source._coords = null;
        return;
      }
      var stopPrice = resolvePositionPlanStop(points[0].price, points[1].price, source._options.plan.stopPrice, direction);
      this._coords = {
        entryX: resolveCoordinateFromTime(chart, series, points[0].time),
        entryY: series.priceToCoordinate(points[0].price),
        targetX: resolveCoordinateFromTime(chart, series, points[1].time),
        targetY: series.priceToCoordinate(points[1].price),
        stopY: isFiniteNumber(stopPrice) ? series.priceToCoordinate(stopPrice) : null,
        stopPrice: stopPrice
      };
      source._coords = this._coords;
    };

    PositionPaneView.prototype.renderer = function () {
      return new PositionPaneRenderer(this._source, this._coords);
    };

    function RiskRewardPositionPrimitive(points, opts) {
      PrimitiveBase.call(this);
      this._points = clonePoints(points);
      this._direction = direction;
      this._editSnapshot = null;
      var source = opts && typeof opts === 'object' ? opts : {};
      this._options = {
        draft: !!source.draft,
        hovered: !!source.hovered,
        selected: !!source.selected,
        visible: source.visible === false || source.hidden === true ? false : true,
        fillColor: style.fillColor,
        borderColor: style.borderColor,
        borderWidth: style.borderWidth,
        borderStyle: style.borderStyle,
        opacity: style.opacity,
        labelBackgroundColor: style.labelBackgroundColor,
        labelTextColor: style.labelTextColor,
        rewardFillColor: style.rewardFillColor,
        riskFillColor: style.riskFillColor,
        rewardEdgeColor: style.rewardEdgeColor,
        riskEdgeColor: style.riskEdgeColor,
        rewardLabelBackgroundColor: style.rewardLabelBackgroundColor,
        riskLabelBackgroundColor: style.riskLabelBackgroundColor,
        handleFillColor: style.handleFillColor,
        handleStrokeColor: style.handleStrokeColor,
        handleRadius: style.handleRadius,
        selectedHandleRadius: style.selectedHandleRadius,
        plan: resolvePositionPlanConfig(source),
        label: ''
      };
      this._options.label = positionLabelText(this);
      this._coords = null;
      this._paneViews = [new PositionPaneView(this)];
    }

    RiskRewardPositionPrimitive.prototype = Object.create(PrimitiveBase.prototype);
    RiskRewardPositionPrimitive.prototype.constructor = RiskRewardPositionPrimitive;
    RiskRewardPositionPrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    RiskRewardPositionPrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    RiskRewardPositionPrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.setDraft = function (draft) {
      this._options.draft = !!draft;
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.updatePositionState = function (plan) {
      this._options.plan = resolvePositionPlanConfig({ position: plan });
      this._options.label = positionLabelText(this);
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.setPoints = function (points) {
      this._points = clonePoints(points);
      this._options.label = positionLabelText(this);
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.updatePoints = function () {
      var args = Array.prototype.slice.call(arguments);
      if (args.length === 1 && Array.isArray(args[0])) {
        this._points = clonePoints(args[0]);
      } else if (args.length > 0) {
        this._points = clonePoints(args);
      }
      this._options.label = positionLabelText(this);
      this.requestUpdate();
    };
    RiskRewardPositionPrimitive.prototype.getPoints = function () {
      return clonePoints(this._points);
    };
    RiskRewardPositionPrimitive.prototype.getHandleCoordinates = function () {
      this.updateAllViews();
      return resolvePositionHandles(this._coords, this._options);
    };
    RiskRewardPositionPrimitive.prototype.getGeometry = function () {
      this.updateAllViews();
      return {
        coords: this._coords ? [this._coords] : [],
        handles: resolvePositionHandles(this._coords, this._options)
      };
    };
    RiskRewardPositionPrimitive.prototype.beginEdit = function () {
      var entryPrice = this._points[0] ? this._points[0].price : null;
      var targetPrice = this._points[1] ? this._points[1].price : null;
      var resolvedStop = resolvePositionPlanStop(entryPrice, targetPrice, this._options.plan.stopPrice, direction);
      this._editSnapshot = {
        plan: cloneSerializable(this._options.plan, { stopPrice: null, accountSize: null, riskPercent: null }),
        resolvedStop: resolvedStop
      };
    };
    RiskRewardPositionPrimitive.prototype.endEdit = function (commit) {
      if (this._editSnapshot && !commit) {
        this._options.plan = resolvePositionPlanConfig({ position: this._editSnapshot.plan });
        this._options.label = positionLabelText(this);
        this.requestUpdate();
      }
      this._editSnapshot = null;
    };
    RiskRewardPositionPrimitive.prototype.getSerializableState = function () {
      return {
        position: cloneSerializable(this._options.plan, undefined)
      };
    };
    RiskRewardPositionPrimitive.prototype.hitTest = function (point, context) {
      if (!this._options.visible || !point) return null;
      this.updateAllViews();
      var coords = this._coords;
      if (!coords || !isFiniteNumber(coords.entryX) || !isFiniteNumber(coords.entryY) ||
          !isFiniteNumber(coords.targetX) || !isFiniteNumber(coords.targetY)) {
        return null;
      }
      var isTouch = context && context.isTouch;
      var handleThreshold = isTouch ? 28 : 14;
      var bodyPadding = isTouch ? 10 : 5;
      var left = Math.min(coords.entryX, coords.targetX);
      var right = Math.max(coords.entryX, coords.targetX);
      var rewardTop = Math.min(coords.entryY, coords.targetY);
      var rewardBottom = Math.max(coords.entryY, coords.targetY);
      var hasStop = isFiniteNumber(coords.stopY);
      var riskTop = hasStop ? Math.min(coords.entryY, coords.stopY) : coords.entryY;
      var riskBottom = hasStop ? Math.max(coords.entryY, coords.stopY) : coords.entryY;
      var outerTop = Math.min(rewardTop, riskTop);
      var outerBottom = Math.max(rewardBottom, riskBottom);
      var strictlyInsideX = point.x > left && point.x < right;
      var strictlyInsideReward = strictlyInsideX && point.y > rewardTop && point.y < rewardBottom;
      var strictlyInsideRisk = hasStop && strictlyInsideX && point.y > riskTop && point.y < riskBottom;
      var effectiveHandleLimit = handleThreshold;
      if (strictlyInsideReward || strictlyInsideRisk) {
        var zoneHeight = strictlyInsideRisk ? (riskBottom - riskTop) : (rewardBottom - rewardTop);
        if (zoneHeight > 0 && zoneHeight < handleThreshold * 2) {
          effectiveHandleLimit = Math.min(handleThreshold, Math.max(isTouch ? 12 : 6, zoneHeight * 0.42));
        }
      }
      var candidates = resolvePositionHandles(coords, this._options);
      candidates.push({ part: 'p2', x: coords.targetX, y: coords.targetY, secondary: true });
      var bestPart = null;
      var bestDist = Number.POSITIVE_INFINITY;
      for (var i = 0; i < candidates.length; i += 1) {
        var dist = distanceToPositionPoint(point, candidates[i]);
        if (dist <= effectiveHandleLimit) {
          if (dist < bestDist - 0.001 || (Math.abs(dist - bestDist) <= 0.001 && !candidates[i].secondary)) {
            bestDist = dist;
            bestPart = candidates[i].part;
          }
        }
      }
      if (bestPart) {
        return { part: bestPart };
      }
      var inReward = point.x >= left - bodyPadding && point.x <= right + bodyPadding &&
        point.y >= rewardTop - bodyPadding && point.y <= rewardBottom + bodyPadding;
      var inRisk = hasStop && point.x >= left - bodyPadding && point.x <= right + bodyPadding &&
        point.y >= riskTop - bodyPadding && point.y <= riskBottom + bodyPadding;
      if (inReward || inRisk) {
        return { part: 'body' };
      }
      if (point.x >= left - bodyPadding && point.x <= right + bodyPadding &&
          point.y >= outerTop - bodyPadding && point.y <= outerBottom + bodyPadding) {
        return { part: 'body' };
      }
      return null;
    };
    RiskRewardPositionPrimitive.prototype.buildEditPoints = function (part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || originalPoints.length < 2 || !editPoint) return null;
      var next = clonePoints(originalPoints.slice(0, 2));
      var entryPrice = next[0].price;
      var targetPrice = next[1].price;
      var baseStop = this._editSnapshot && isFiniteNumber(this._editSnapshot.resolvedStop)
        ? this._editSnapshot.resolvedStop
        : resolvePositionPlanStop(entryPrice, targetPrice, this._options.plan.stopPrice, direction);
      var gap = resolvePositionMinPriceGap(this.series, entryPrice);
      var nextStop = isFiniteNumber(baseStop) ? baseStop : resolvePositionPlanStop(entryPrice, targetPrice, null, direction);

      if (part === 'entry' || part === 'p1') {
        if (part === 'p1') {
          applyPositionPointTime(next[0], editPoint);
        }
        var lowerBound = direction === 'short' ? targetPrice + gap : nextStop + gap;
        var upperBound = direction === 'short' ? nextStop - gap : targetPrice - gap;
        if (lowerBound < upperBound) {
          next[0].price = Math.max(lowerBound, Math.min(upperBound, editPoint.price));
        } else {
          next[0].price = (targetPrice + nextStop) / 2;
        }
      } else if (part === 'tp' || part === 'p2') {
        if (part === 'p2') {
          applyPositionPointTime(next[1], editPoint);
        }
        if (direction === 'short') {
          var minShortTp = entryPrice > gap * 2 ? gap : Number.NEGATIVE_INFINITY;
          next[1].price = Math.max(minShortTp, Math.min(entryPrice - gap, editPoint.price));
        } else {
          next[1].price = Math.max(entryPrice + gap, editPoint.price);
        }
      } else if (part === 'sl') {
        if (direction === 'short') {
          nextStop = Math.max(entryPrice + gap, editPoint.price);
        } else {
          var minLongSl = entryPrice > gap * 2 ? gap : Number.NEGATIVE_INFINITY;
          nextStop = Math.max(minLongSl, Math.min(entryPrice - gap, editPoint.price));
        }
      } else if (part === 'right') {
        applyPositionPointTime(next[1], editPoint);
      } else if (part === 'body') {
        if (!startPoint) return null;
        var priceDelta = editPoint.price - startPoint.price;
        var minOriginalPrice = Math.min(entryPrice, targetPrice, isFiniteNumber(nextStop) ? nextStop : entryPrice);
        if (minOriginalPrice > gap && minOriginalPrice + priceDelta <= gap) {
          priceDelta = gap - minOriginalPrice;
        }
        var timeDelta = isFiniteNumber(editPoint.time) && isFiniteNumber(startPoint.time)
          ? editPoint.time - startPoint.time
          : 0;
        var dataIndexDelta = isFiniteNumber(editPoint.dataIndex) && isFiniteNumber(startPoint.dataIndex)
          ? editPoint.dataIndex - startPoint.dataIndex
          : null;
        next.forEach(function (pt) {
          if (isFiniteNumber(pt.time)) pt.time += timeDelta;
          if (isFiniteNumber(pt.timestamp)) pt.timestamp += timeDelta;
          if (dataIndexDelta !== null && isFiniteNumber(pt.dataIndex)) pt.dataIndex += dataIndexDelta;
          pt.price += priceDelta;
        });
        if (isFiniteNumber(nextStop)) {
          nextStop += priceDelta;
        }
      } else {
        return null;
      }

      if (isFiniteNumber(nextStop) && nextStop > 0) {
        this._options.plan = Object.assign({}, this._options.plan, { stopPrice: nextStop });
      }
      this._options.label = positionLabelText({ _points: next, _options: this._options });
      this.requestUpdate();
      return next;
    };
    return new RiskRewardPositionPrimitive(pointList, record);
  }

  /**
   * Registers this drawing tool with the global drawing manager so it can be instantiated by the chart.
   */
  registerEnhancedDrawingTool({
    kind: 'prediction',
    defaultLabel: 'Position',
    requiredPointCount: 2,
    createTool: function (chart, series, manager) {
      return new BoxTool('prediction', chart, series, manager, {
        fillColor: 'rgba(16, 185, 129, 0.15)',
        previewFillColor: 'rgba(16, 185, 129, 0.08)',
        rewardFillColor: 'rgba(16, 185, 129, 0.16)',
        riskFillColor: 'rgba(244, 63, 94, 0.16)',
        borderColor: '#10B981',
        borderWidth: 1.4,
        borderStyle: 'solid',
        opacity: 1,
        labelBuilder: buildLongPositionLabel,
        labelBackgroundColor: 'rgba(6, 95, 70, 0.92)',
        labelTextColor: '#D1FAE5',
        positionDirection: 'long',
        createPositionPrimitive: function (p1, p2, style, preview) {
          var init = buildInitialRiskRewardPlan(p1, p2, 'long', series);
          var primitive = createRiskRewardPositionPrimitive(init.points, {
            style: style,
            position: init.position,
            draft: !!preview,
            selected: !!preview
          }, 'long');
          return {
            primitive: primitive,
            points: init.points,
            position: init.position
          };
        },
        updatePositionPreview: function (previewPrimitive, p1, p2) {
          if (!previewPrimitive) return;
          var init = buildInitialRiskRewardPlan(p1, p2, 'long', series);
          if (typeof previewPrimitive.updatePositionState === 'function') {
            previewPrimitive.updatePositionState(init.position);
          }
          previewPrimitive.updatePoints(init.points[0], init.points[1]);
        }
      });
    },
    createPrimitiveFromRecord: function (record) {
      var points = record.points || [];
      return createRiskRewardPositionPrimitive(points, record, 'long');
    }
  });
`,
};
