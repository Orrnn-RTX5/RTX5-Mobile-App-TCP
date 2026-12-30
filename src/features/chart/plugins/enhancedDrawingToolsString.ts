// =============================================================================
// FILE: enhancedDrawingToolsString.ts
//
// The drawing-tools engine of the chart, as one JavaScript script stored in a text string. The
// chart is drawn inside a WebView (a small built-in browser) with the Lightweight Charts library,
// and this script runs inside that WebView. It handles everything the user draws on the chart
// (trend lines, Fibonacci levels, boxes, text levels, ...), the crosshair / inspection cursor,
// touch gestures for drawing and editing, selection, lock / hide and undo / redo, and it reports
// the list of drawings back to the app so the app can save it.
//
// When it is sent: the text goes into a script tag of the chart page, both in the main chart
// (rendering/ChartWebViewHtml.ts) and in the live chart preview of split chart windows
// (preview/LiveChartPreview.native.tsx). The script runs inside its own function, so its helpers
// stay private; its only global result is window.DrawingToolsManager. The page creates one manager
// per chart from it, giving it the chart and its main price series. Two other scripts are pasted
// into the text: the price formatter (formatValueBasedPrice, from utils/backendPrice) at the top,
// and all per-tool scripts (drawingTools/runtime, joined by its index.ts) in the middle. Each tool
// script uses the helpers above it and registers its tool.
//
// How the app and the script talk:
// - App to script: the page calls public manager methods, such as setActiveTool,
//   setSerializedDrawings (load saved drawings), undoDrawingAction / redoDrawingAction,
//   removeSelectedDrawing, setSelectedDrawingLocked / Hidden, setDrawingsLocked / Hidden,
//   setStayInDrawingMode, removeAllDrawings, applyTextRecordEdit, setCrosshairConfig,
//   refreshCrosshairData, setShowObjectDescriptions and remove.
// - Script to app, through safeNotify (it adds the chart window pane id when one is set):
//   DRAWINGS_CHANGED (all drawings as plain data, can undo / redo, selected id),
//   TOOL_ACTIVE_CHANGED (which tool is armed), CHART_CROSSHAIR_CANDLE (open / high / low / close /
//   volume of the candle under the cursor), DRAWING_TEXT_EDIT_REQUEST (show the app's text box),
//   DRAWING_ACTION_MENU_REQUEST (double tap on a drawing) and DRAWING_QUICK_ACTIONS_REQUEST
//   (double tap on empty chart while drawings exist: undo / redo / lock / hide / delete).
// - The engine sets window.__rtx5SuppressChartTapUntil so the page ignores its own chart tap menu
//   for a moment after the engine used a tap.
//
// Main parts of the script, in order:
// 1. Small helpers: safeNotify, clampNumber, isFiniteNumber, distanceBetweenPoints,
//    distanceToSegment.
// 2. Time / screen helpers: getSeriesData, estimateNumericTimeStep, resolveTimeScaleIndex,
//    resolveLogicalFromTime, resolveCoordinateFromTime, resolveTimeFromCoordinate. They turn a
//    time into a screen x and back, also between candles and past the last candle (by guessing the
//    candle step), so drawings can sit in the empty space on the right.
// 3. Label formatting: formatCrosshairPrice, formatCrosshairTime, formatInspectionTime,
//    formatCrosshairPercent, formatCrosshairVolume, formatInspectionDuration, formatDelta,
//    roundRectPath (rounded box for canvas labels) and similar helpers.
// 4. Tool registry: registerEnhancedDrawingTool stores each tool spec (kind, default name,
//    required / maximum points, createTool, createPrimitiveFromRecord); defaultLabel makes names
//    such as "Trend Line 3"; clonePoint(s) / cloneSerializable copy data; hasTouchSupport.
// 5. PrimitiveBase: base of every drawn object ("primitive" = an object the library asks to paint
//    itself on the chart canvas).
// 6. Shared drawing objects: createLinePrimitive (line with optional extension, handles, label and
//    hit testing), createPolylinePrimitive, createBoxPrimitive, createPointLabelPrimitive (text
//    bubble) and createPitchforkPrimitive.
// 7. Base tools: BaseTool (start / stop drawing; _resolvePoint turns a tap into time and price,
//    with the magnet snap; _completeDrawing registers the finished drawing, then either stays
//    ready for the next one ("stay in drawing mode") or finishes the tool), BoxTool (generic
//    2-point box, used by the position and measure tools) and LabelTool (generic 1-tap label).
// 8. The per-tool scripts from drawingTools/runtime.
// 9. AdvancedDrawingToolsManager, the engine. The constructor sets up the state, makes one tool
//    object per registered tool, listens to chart cursor moves and clicks, keys and time axis
//    scrolling, and binds the touch bridge. Its methods, roughly in order:
//    - Pinch: _isPinchActive, _markPinch, _rollbackPinchStartedDrawing. When a second finger lands
//      (a zoom), what the first finger started is undone and the crosshair is not shown or locked.
//    - Touch bridge: _bindTouchBridge / _unbindTouchBridge listen on the chart box; pointer events
//      become touch-like events (_buildPointerTouchEvent, _handlePointerStart / Move / End).
//    - Crosshair overlay (HTML over the chart): _ensureCrosshairOverlay builds guide lines, axis
//      labels, OHLC tooltip, LOCK badge and ruler; _resolveNearestOhlcSnapPrice is the magnet snap
//      to open / high / low / close; _resolveCrosshairState works out one cursor position;
//      _renderCrosshairOverlay paints it (at most once per frame) and _notifyCrosshairCandle tells
//      the app. In the "regular inspector" (crosshair tool, not Area) the cursor starts in the
//      middle, moves relative to the finger and snaps to candle centers; a tap sets a ruler anchor
//      that measures price change, percent, bars and time, and the next tap leaves the crosshair
//      (_renderCrosshairRuler, _handleRegularCrosshairTap). On Area charts the cursor sits on the
//      nearest line point; otherwise a tap locks / unlocks it. Ctrl / Cmd / Alt turns the magnet
//      off for a moment, Escape leaves tools, Delete removes the selected drawing
//      (_handleKeyDown).
//    - Touch handling (_handleTouchStart / Move / End / Cancel): in crosshair mode a touch can
//      drag-edit a drawing, open a text edit, or move the cursor. With no tool drawing, a double
//      tap asks for the drawing menu or the quick actions. With a drawing tool armed, finger down
//      sets the first point, dragging moves the preview and lifting the finger sets the next
//      point; tools without a preview get one tap = one point. _buildSyntheticPointerParam turns a
//      finger position into chart time and price.
//    - Text editing: _commitTextRecordValue, _beginTextRecordEdit (the app's own text box on
//      phones, otherwise an input box over the label), _endTextRecordEdit, applyTextRecordEdit.
//    - _applyChartInteractionMode: while drawing, drag-editing or in crosshair mode, the library's
//      own scrolling and zooming is off so the chart does not move under the finger.
//    - Records (one record = one drawing plus its saved data): visibility, hover and selection
//      (_applyRecordPresentationVisibility, _setHoveredRecord, _selectRecord,
//      _removeSelectedRecord).
//    - Drag-editing: _hitTestEditableDrawingAtPoint asks each drawing (newest first) which part
//      was touched; _beginLineEdit, _buildEditedLinePoints (the tool's own buildEditPoints rule,
//      else move one end or the whole drawing), _updateLineEdit (one update per frame),
//      _endLineEdit (keep or undo, add an undo step). Locked drawings can be selected but not
//      moved.
//    - Saving and undo: _sanitizeSerializedRecord (drops unknown kinds or too few points),
//      _serializeRecordForHost, _pushUndoSnapshot / _pushRedoSnapshot (up to 50 steps),
//      _restoreRecordsFromSnapshot, undoDrawingAction, redoDrawingAction, _emitDrawingsChanged.
//    - Badges: small chips over selected or locked drawings (_refreshDrawingBadges).
//    - Public commands: registerDrawing (adds a finished drawing with the current symbol and
//      timeframe), setActiveTool, finishDrawingTool, the lock / hide / select commands,
//      setSerializedDrawings, removeAllDrawings, zoomToFit, remove, and setShowObjectDescriptions
//      (turn drawing labels on or off).
// 10. window.DrawingToolsManager is set to the manager class.
// =============================================================================

// Imports: all per-tool scripts joined into one text, and the price formatter script for WebViews.
// Both are pasted into the engine text below.
import { ENHANCED_DRAWING_TOOLS_RUNTIME_JS } from '../drawingTools/runtime';
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../../../utils/backendPrice';

/**
 * The drawing-tools engine script (see the file header for a map of its parts). It is sent to the
 * chart WebView inside a script tag by ChartWebViewHtml.ts and LiveChartPreview.native.tsx. The
 * two scripts placed into the text are filled in once, when the app loads this file.
 */
export const ENHANCED_DRAWING_TOOLS_JS = `
(function () {
  ${VALUE_BASED_PRICE_WEBVIEW_JS}
  function safeNotify(type, payload) {
    try {
      if (!window.ReactNativeWebView || typeof window.ReactNativeWebView.postMessage !== 'function') return;
      var message = payload && typeof payload === 'object'
        ? Object.assign({ type: type }, payload)
        : { type: type };
      if (typeof window.__rtx5ChartWindowPaneId === 'string' && window.__rtx5ChartWindowPaneId) {
        message.chartWindowPaneId = window.__rtx5ChartWindowPaneId;
      }
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    } catch (_error) {}
  }

  function clampNumber(value, fallback) {
    return typeof value === 'number' && isFinite(value) ? value : fallback;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function distanceBetweenPoints(a, b) {
    if (!a || !b || !isFiniteNumber(a.x) || !isFiniteNumber(a.y) || !isFiniteNumber(b.x) || !isFiniteNumber(b.y)) {
      return Number.POSITIVE_INFINITY;
    }
    var dx = a.x - b.x;
    var dy = a.y - b.y;
    return Math.sqrt((dx * dx) + (dy * dy));
  }

  function distanceToSegment(point, a, b) {
    if (!point || !a || !b) return Number.POSITIVE_INFINITY;
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var lengthSquared = (dx * dx) + (dy * dy);
    if (lengthSquared <= 0.0001) return distanceBetweenPoints(point, a);
    var t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
    t = Math.max(0, Math.min(1, t));
    return distanceBetweenPoints(point, {
      x: a.x + (dx * t),
      y: a.y + (dy * t)
    });
  }

  function getSeriesData(series) {
    try {
      return series && typeof series.data === 'function' ? series.data() : [];
    } catch (_error) {
      return [];
    }
  }

  function getPointTimeValue(point) {
    return point && isFiniteNumber(point.time) ? point.time : null;
  }

  function estimateNumericTimeStep(data) {
    if (!Array.isArray(data) || data.length < 2) {
      return 60;
    }

    // Scan up to the last 24 consecutive positive bar intervals and pick the smallest
    // positive step so weekend/holiday session gaps (e.g. Fri -> Sun) never inflate
    // cross-timeframe anchor extrapolation.
    var minStep = Number.POSITIVE_INFINITY;
    var checked = 0;
    for (var i = data.length - 1; i > 0 && checked < 24; i -= 1) {
      var current = getPointTimeValue(data[i]);
      var previous = getPointTimeValue(data[i - 1]);
      if (current !== null && previous !== null && current > previous) {
        var delta = current - previous;
        if (delta < minStep) {
          minStep = delta;
        }
        checked += 1;
      }
    }

    return isFiniteNumber(minStep) && minStep > 0 ? minStep : 60;
  }

  function resolveTimeScaleIndex(timeScale, time, fallback) {
    if (!timeScale || typeof timeScale.timeToIndex !== 'function') {
      return fallback;
    }

    try {
      var index = timeScale.timeToIndex(time, true);
      return isFiniteNumber(index) ? index : fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function resolveLogicalFromTime(timeScale, series, time) {
    if (!timeScale) {
      return null;
    }

    var directIndex = resolveTimeScaleIndex(timeScale, time, null);
    var data = getSeriesData(series);
    if (!Array.isArray(data) || data.length === 0) {
      return directIndex;
    }

    var first = data[0];
    var last = data[data.length - 1];
    var firstTime = getPointTimeValue(first);
    var lastTime = getPointTimeValue(last);
    if (firstTime === null || lastTime === null || !isFiniteNumber(time)) {
      return directIndex;
    }

    var firstLogical = resolveTimeScaleIndex(timeScale, first.time, 0);
    var lastLogical = resolveTimeScaleIndex(timeScale, last.time, firstLogical + data.length - 1);
    var step = estimateNumericTimeStep(data);
    if (!isFiniteNumber(step) || step <= 0) {
      step = 60;
    }

    if (time <= firstTime) {
      return firstLogical + ((time - firstTime) / step);
    }

    if (time >= lastTime) {
      return lastLogical + ((time - lastTime) / step);
    }

    // O(log N) binary search over strictly time-ordered candles (up to 375x faster
    // than linear scan across 4,500 bars for 512-point freehand brush strokes).
    var lo = 0;
    var hi = data.length - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      var midTime = getPointTimeValue(data[mid]);
      if (midTime === null) {
        break;
      }
      if (midTime <= time) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    var previous = data[lo];
    var current = data[hi];
    var previousTime = getPointTimeValue(previous);
    var currentTime = getPointTimeValue(current);
    if (
      previousTime !== null &&
      currentTime !== null &&
      currentTime > previousTime &&
      time >= previousTime &&
      time <= currentTime
    ) {
      var previousLogical = resolveTimeScaleIndex(timeScale, previous.time, firstLogical + lo);
      var currentLogical = resolveTimeScaleIndex(timeScale, current.time, previousLogical + 1);
      var ratio = (time - previousTime) / (currentTime - previousTime);
      return previousLogical + ((currentLogical - previousLogical) * ratio);
    }

    // Fallback scan only if sparse null timestamps broke binary search.
    for (var i = 1; i < data.length; i += 1) {
      var fbPrev = data[i - 1];
      var fbCurr = data[i];
      var fbPrevTime = getPointTimeValue(fbPrev);
      var fbCurrTime = getPointTimeValue(fbCurr);
      if (fbPrevTime === null || fbCurrTime === null || fbCurrTime <= fbPrevTime) {
        continue;
      }
      if (time >= fbPrevTime && time <= fbCurrTime) {
        var fbPrevLogical = resolveTimeScaleIndex(timeScale, fbPrev.time, firstLogical + i - 1);
        var fbCurrLogical = resolveTimeScaleIndex(timeScale, fbCurr.time, fbPrevLogical + 1);
        var fbRatio = (time - fbPrevTime) / (fbCurrTime - fbPrevTime);
        return fbPrevLogical + ((fbCurrLogical - fbPrevLogical) * fbRatio);
      }
    }

    return directIndex;
  }

  function resolveCoordinateFromTime(chart, series, time) {
    if (!chart || typeof chart.timeScale !== 'function') {
      return null;
    }

    var timeScale = chart.timeScale();
    if (!timeScale) {
      return null;
    }

    if (typeof timeScale.timeToCoordinate === 'function') {
      try {
        var direct = timeScale.timeToCoordinate(time);
        if (isFiniteNumber(direct)) {
          return direct;
        }
      } catch (_error) {}
    }

    if (typeof timeScale.logicalToCoordinate === 'function') {
      var logical = resolveLogicalFromTime(timeScale, series, time);
      if (isFiniteNumber(logical)) {
        try {
          var fallback = timeScale.logicalToCoordinate(logical);
          if (isFiniteNumber(fallback)) {
            return fallback;
          }
        } catch (_error) {}
      }
    }

    return null;
  }

  function resolveTimeFromCoordinate(timeScale, series, x) {
    if (!timeScale) {
      return null;
    }

    if (typeof timeScale.coordinateToTime === 'function') {
      try {
        var direct = timeScale.coordinateToTime(x);
        if (direct !== null && direct !== undefined) {
          return direct;
        }
      } catch (_error) {}
    }

    if (typeof timeScale.coordinateToLogical !== 'function') {
      return null;
    }

    var logical = null;
    try {
      logical = timeScale.coordinateToLogical(x);
    } catch (_logicalError) {
      logical = null;
    }

    if (!isFiniteNumber(logical)) {
      return null;
    }

    var data = getSeriesData(series);
    if (!Array.isArray(data) || data.length === 0) {
      return null;
    }

    var first = data[0];
    var last = data[data.length - 1];
    var firstTime = getPointTimeValue(first);
    var lastTime = getPointTimeValue(last);
    if (firstTime === null || lastTime === null) {
      var nearestIndex = Math.max(0, Math.min(data.length - 1, Math.round(logical)));
      return data[nearestIndex] ? data[nearestIndex].time : null;
    }

    var firstLogical = resolveTimeScaleIndex(timeScale, first.time, 0);
    var lastLogical = resolveTimeScaleIndex(timeScale, last.time, firstLogical + data.length - 1);
    var step = estimateNumericTimeStep(data);
    if (!isFiniteNumber(step) || step <= 0) {
      step = 60;
    }

    if (logical <= firstLogical) {
      return Math.round(firstTime + ((logical - firstLogical) * step));
    }

    if (logical >= lastLogical) {
      return Math.round(lastTime + ((logical - lastLogical) * step));
    }

    var offset = logical - firstLogical;
    var lowerIndex = Math.max(0, Math.min(data.length - 1, Math.floor(offset)));
    var upperIndex = Math.max(0, Math.min(data.length - 1, Math.ceil(offset)));
    var lower = data[lowerIndex];
    var upper = data[upperIndex];
    var lowerTime = getPointTimeValue(lower);
    var upperTime = getPointTimeValue(upper);
    if (lowerTime === null || upperTime === null) {
      return lower ? lower.time : null;
    }

    var ratio = offset - lowerIndex;
    return Math.round(lowerTime + ((upperTime - lowerTime) * ratio));
  }

  function formatCrosshairCoordinatePrice(series, price) {
    var precision = 5;
    try {
      var options = series && typeof series.options === 'function' ? series.options() : null;
      var nextPrecision = options && options.priceFormat && options.priceFormat.precision;
      if (typeof nextPrecision === 'number' && isFinite(nextPrecision) && nextPrecision >= 0) {
        precision = Math.min(8, Math.round(nextPrecision));
      }
    } catch (_error) {}
    return isFiniteNumber(price) ? price.toFixed(precision) : '';
  }

  function formatCrosshairPrice(series, price) {
    return isFiniteNumber(price) ? formatValueBasedPrice(price) : '';
  }

  function normalizeCrosshairTimeframe(timeframe) {
    return String(timeframe || '').trim().toUpperCase();
  }

  function formatCrosshairTime(time, timeframe) {
    if (isFiniteNumber(time)) {
      var date = new Date(time * 1000);
      if (isFinite(date.getTime())) {
        var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        var day = String(date.getUTCDate()).padStart(2, '0');
        var hour = String(date.getUTCHours()).padStart(2, '0');
        var minute = String(date.getUTCMinutes()).padStart(2, '0');
        var month = months[date.getUTCMonth()];
        var year = date.getUTCFullYear();
        var tf = normalizeCrosshairTimeframe(timeframe);
        if (tf === '1D' || tf === 'D' || tf === 'DAY') {
          return day + ' ' + month + ' ' + year;
        }
        if (tf === '1W' || tf === 'W' || tf === 'WEEK') {
          return day + ' ' + month + ' ' + year;
        }
        if (tf === '1M' || tf === 'MN' || tf === 'MONTH') {
          return month + ' ' + year;
        }
        if (tf === '1H' || tf === 'H1' || tf === '4H' || tf === 'H4') {
          return day + ' ' + month + ' ' + hour + ':00';
        }
        return day + ' ' + month + ' ' + hour + ':' + minute;
      }
    }

    if (time && typeof time === 'object' && time.year && time.month && time.day) {
      var businessMonth = String(time.month).padStart(2, '0');
      var businessDay = String(time.day).padStart(2, '0');
      var businessFrame = normalizeCrosshairTimeframe(timeframe);
      if (businessFrame === '1M' || businessFrame === 'MN' || businessFrame === 'MONTH') {
        return String(time.year) + '-' + businessMonth;
      }
      return String(time.year) + '-' + businessMonth + '-' + businessDay;
    }

    return String(time || '');
  }

  function formatInspectionTime(time, timeframe) {
    var date = isFiniteNumber(time) ? new Date(time * 1000) : null;
    if (!date && time && typeof time === 'object' && time.year && time.month && time.day) {
      date = new Date(Date.UTC(Number(time.year), Number(time.month) - 1, Number(time.day)));
    }
    if (!date || !isFinite(date.getTime())) return formatCrosshairTime(time, timeframe);
    var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var text = weekdays[date.getUTCDay()] + ' ' + date.getUTCDate() + ' ' + months[date.getUTCMonth()]
      + " '" + String(date.getUTCFullYear()).slice(-2);
    var frame = normalizeCrosshairTimeframe(timeframe);
    if (/^(?:1D|D1|D|DAY|1W|W1|W|WEEK|1M|MN1|MN|MONTH)$/.test(frame)) return text;
    return text + ' ' + String(date.getUTCHours()).padStart(2, '0') + ':' + String(date.getUTCMinutes()).padStart(2, '0');
  }

  function timeToComparableValue(time) {
    if (isFiniteNumber(time)) {
      return time;
    }
    if (time && typeof time === 'object' && time.year && time.month && time.day) {
      return (Number(time.year) * 10000) + (Number(time.month) * 100) + Number(time.day);
    }
    return null;
  }

  function formatCrosshairPercent(value) {
    return (value >= 0 ? '+' : '') + value.toFixed(2) + '%';
  }

  function formatCrosshairVolume(value) {
    if (!isFiniteNumber(value) || value < 0) {
      return '';
    }
    return String(Math.round(value)).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
  }

  function resolveCrosshairDisplayVolume(candle, config) {
    if (!candle) {
      return null;
    }
    var showTick = !!(config && config.showTickVolumes);
    var showReal = !!(config && config.showRealVolumes);
    if (showReal && !showTick) {
      return isFiniteNumber(candle.realVolume) && candle.realVolume >= 0 ? candle.realVolume : 0;
    }
    if (isFiniteNumber(candle.tickVolume) && candle.tickVolume >= 0) {
      return candle.tickVolume;
    }
    if (isFiniteNumber(candle.volume) && candle.volume >= 0) {
      return candle.volume;
    }
    if (isFiniteNumber(candle.realVolume) && candle.realVolume >= 0) {
      return candle.realVolume;
    }
    return null;
  }

  function roundRectPath(ctx, x, y, width, height, radius) {
    var r = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, width, height, r);
      return;
    }
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
  }

  function formatDuration(seconds) {
    var safe = Math.max(0, Math.round(clampNumber(seconds, 0)));
    if (safe >= 86400) return Math.round(safe / 86400) + 'd';
    if (safe >= 3600) return Math.round(safe / 3600) + 'h';
    if (safe >= 60) return Math.max(1, Math.round(safe / 60)) + 'm';
    return safe + 's';
  }

  function formatInspectionDuration(seconds) {
    var safe = Math.max(0, Math.round(clampNumber(seconds, 0)));
    if (safe < 60) return safe === 0 ? '0m' : safe + 's';
    var minutes = Math.floor(safe / 60);
    var days = Math.floor(minutes / 1440);
    var hours = Math.floor((minutes % 1440) / 60);
    var remainingMinutes = minutes % 60;
    var parts = [];
    if (days) parts.push(days + 'd');
    if (hours) parts.push(hours + 'h');
    if (remainingMinutes) parts.push(remainingMinutes + 'm');
    return parts.join(' ');
  }

  function formatDelta(value) {
    var safe = clampNumber(value, 0);
    var abs = Math.abs(safe);
    var digits = abs >= 100 ? 2 : abs >= 1 ? 4 : 5;
    return (safe >= 0 ? '+' : '') + safe.toFixed(digits);
  }

  var ENHANCED_DRAWING_TOOL_SPECS = [];
  var ENHANCED_DRAWING_TOOL_SPECS_BY_KIND = {};

  function registerEnhancedDrawingTool(spec) {
    if (!spec || !spec.kind) return;
    ENHANCED_DRAWING_TOOL_SPECS.push(spec);
    ENHANCED_DRAWING_TOOL_SPECS_BY_KIND[spec.kind] = spec;
  }

  function defaultLabel(kind, index) {
    var spec = ENHANCED_DRAWING_TOOL_SPECS_BY_KIND[kind];
    var name = spec && spec.defaultLabel ? spec.defaultLabel : 'Object';
    return name + ' ' + index;
  }

  function clonePoint(point) {
    var next = {
      time: point.time,
      price: point.price
    };
    if (point.timestamp !== undefined) next.timestamp = point.timestamp;
    if (point.dataIndex !== undefined) next.dataIndex = point.dataIndex;
    if (point.paneId !== undefined) next.paneId = point.paneId;
    return next;
  }

  function clonePoints(points) {
    return Array.isArray(points)
      ? points.map(function (point) { return clonePoint(point); })
      : [];
  }

  function cloneSerializable(value, fallback) {
    if (value === undefined || value === null) return fallback;
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_error) {
      return fallback;
    }
  }

  function hasTouchSupport() {
    try {
      return typeof window !== 'undefined' && (
        'ontouchstart' in window ||
        (typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0)
      );
    } catch (_error) {
      return false;
    }
  }

  var objectDescriptionsVisibleByDefault = true;

  var TEXT_WIDTH_CACHE_MAX = 512;
  var textWidthCache = typeof Map === 'function' ? new Map() : null;
  var textWidthCacheObj = {};
  var textWidthCacheObjCount = 0;

  function measureTextWidthCached(ctx, text) {
    var safeText = text === null || text === undefined ? '' : String(text);
    if (!safeText) return 0;
    var font = (ctx && typeof ctx.font === 'string') ? ctx.font : '';
    var key = font + '|' + safeText;
    if (textWidthCache) {
      var cached = textWidthCache.get(key);
      if (cached !== undefined) return cached;
      var measured = ctx && typeof ctx.measureText === 'function' ? ctx.measureText(safeText).width : safeText.length * 7;
      if (textWidthCache.size >= TEXT_WIDTH_CACHE_MAX) {
        var firstKey = textWidthCache.keys().next().value;
        if (firstKey !== undefined) textWidthCache.delete(firstKey);
      }
      textWidthCache.set(key, measured);
      return measured;
    }
    if (Object.prototype.hasOwnProperty.call(textWidthCacheObj, key)) {
      return textWidthCacheObj[key];
    }
    var fallbackMeasured = ctx && typeof ctx.measureText === 'function' ? ctx.measureText(safeText).width : safeText.length * 7;
    if (textWidthCacheObjCount >= TEXT_WIDTH_CACHE_MAX) {
      textWidthCacheObj = {};
      textWidthCacheObjCount = 0;
    }
    textWidthCacheObj[key] = fallbackMeasured;
    textWidthCacheObjCount += 1;
    return fallbackMeasured;
  }

  function resolvePrimitivePaneSize(chart) {
    var paneW = 0;
    var paneH = 0;
    try {
      if (chart && typeof chart.paneSize === 'function') {
        var ps = chart.paneSize(0);
        if (ps) {
          if (isFiniteNumber(ps.width) && ps.width > 0) paneW = ps.width;
          if (isFiniteNumber(ps.height) && ps.height > 0) paneH = ps.height;
        }
      }
    } catch (_psErr) {}
    if (!(paneW > 0) || !(paneH > 0)) {
      try {
        if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
          var hostEl = document.getElementById('chart');
          if (hostEl) {
            if (!(paneW > 0) && isFiniteNumber(hostEl.clientWidth) && hostEl.clientWidth > 0) paneW = hostEl.clientWidth;
            if (!(paneH > 0) && isFiniteNumber(hostEl.clientHeight) && hostEl.clientHeight > 0) paneH = hostEl.clientHeight;
          }
        }
      } catch (_hostSizeErr) {}
    }
    return { width: paneW, height: paneH };
  }

  function resolvePrimitiveViewportSignature(chart, series, precomputedPane) {
    if (!chart || !series) return '';
    var timeScale = typeof chart.timeScale === 'function' ? chart.timeScale() : null;
    var barSpacing = '';
    var firstLogical = '';
    var lastLogical = '';
    var pane = precomputedPane || resolvePrimitivePaneSize(chart);
    var paneW = pane.width;
    var paneH = pane.height;

    if (timeScale) {
      try {
        if (typeof timeScale.options === 'function') {
          var tsOpts = timeScale.options();
          if (tsOpts && isFiniteNumber(tsOpts.barSpacing)) {
            barSpacing = Math.round(tsOpts.barSpacing * 1000) / 1000;
          }
        }
      } catch (_tsOptErr) {}
      try {
        if (typeof timeScale.getVisibleLogicalRange === 'function') {
          var lr = timeScale.getVisibleLogicalRange();
          if (lr && isFiniteNumber(lr.from) && isFiniteNumber(lr.to)) {
            firstLogical = Math.round(lr.from * 1000) / 1000;
            lastLogical = Math.round(lr.to * 1000) / 1000;
          }
        }
      } catch (_lrErr) {}
      if (firstLogical === '' && typeof timeScale.coordinateToLogical === 'function') {
        try {
          var f0 = timeScale.coordinateToLogical(0);
          var f1 = timeScale.coordinateToLogical(paneW > 0 ? paneW : 360);
          if (isFiniteNumber(f0)) firstLogical = Math.round(f0 * 1000) / 1000;
          if (isFiniteNumber(f1)) lastLogical = Math.round(f1 * 1000) / 1000;
        } catch (_c2lErr) {}
      }
      if (barSpacing === '' && typeof timeScale.logicalToCoordinate === 'function') {
        try {
          var x0 = timeScale.logicalToCoordinate(0);
          var x1 = timeScale.logicalToCoordinate(1);
          if (isFiniteNumber(x0) && isFiniteNumber(x1)) {
            barSpacing = Math.round((x1 - x0) * 1000) / 1000;
          }
        } catch (_l2cErr) {}
      }
    }

    var pTop = '';
    var pBot = '';
    try {
      if (typeof series.coordinateToPrice === 'function') {
        var topPrice = series.coordinateToPrice(0);
        var botPrice = series.coordinateToPrice(paneH > 0 ? paneH : 320);
        if (isFiniteNumber(topPrice)) pTop = topPrice;
        if (isFiniteNumber(botPrice)) pBot = botPrice;
      }
    } catch (_pRangeErr) {}

    return barSpacing + '|' + firstLogical + '|' + lastLogical + '|' + paneW + '|' + paneH + '|' + pTop + '|' + pBot;
  }

  function isBBoxOutsidePane(bbox, paneW, paneH) {
    if (!bbox || !(paneW > 0) || !(paneH > 0)) return false;
    return bbox.maxX < 0 || bbox.minX > paneW || bbox.maxY < 0 || bbox.minY > paneH;
  }

  function shouldRenderObjectDescriptions(source) {
    return !source || source._objectDescriptionsVisible !== false;
  }

  function PrimitiveBase() {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._objectDescriptionsVisible = objectDescriptionsVisibleByDefault;
    this._geometryCacheSig = '';
    this._cachedScreenBBox = null;
    this._geometryCacheVersion = 0;
  }

  PrimitiveBase.prototype._invalidateGeometryCache = function () {
    this._geometryCacheSig = '';
    this._cachedScreenBBox = null;
    this._geometryCacheVersion = (this._geometryCacheVersion || 0) + 1;
  };

  PrimitiveBase.prototype.getCachedScreenBBox = function () {
    return this._cachedScreenBBox || null;
  };

  PrimitiveBase.prototype.isGeometryCacheValid = function () {
    if (!this._geometryCacheSig || !this._chart || !this._series) return false;
    return this._geometryCacheSig === resolvePrimitiveViewportSignature(this._chart, this._series);
  };

  PrimitiveBase.prototype.attached = function (param) {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
    this._invalidateGeometryCache();
    if (typeof this.updateAllViews === 'function') {
      this.updateAllViews();
    }
  };

  PrimitiveBase.prototype.detached = function () {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._invalidateGeometryCache();
  };

  PrimitiveBase.prototype.requestUpdate = function () {
    if (typeof this._requestUpdate === 'function') {
      this._requestUpdate();
    }
  };

  PrimitiveBase.prototype.setObjectDescriptionsVisible = function (visible) {
    this._objectDescriptionsVisible = visible !== false;
    this.requestUpdate();
  };

  Object.defineProperty(PrimitiveBase.prototype, 'chart', {
    get: function () { return this._chart; }
  });

  Object.defineProperty(PrimitiveBase.prototype, 'series', {
    get: function () { return this._series; }
  });

  function createLinePrimitive(p1, p2, options) {
    function resolveLineStyleDash(style, ratio) {
      var px = Math.max(1, ratio || 1);
      if (style === 'dashed') return [8 * px, 5 * px];
      if (style === 'dotted') return [2 * px, 5 * px];
      return [];
    }

    function resolveDegenerateOrientation(a, b) {
      if (!a || !b) return null;
      if (isFiniteNumber(a.price) && isFiniteNumber(b.price) && a.price === b.price) return 'horizontal';
      if (a.time !== undefined && b.time !== undefined && a.time === b.time) return 'vertical';
      return null;
    }

    function extendLineSegment(x1, y1, x2, y2, width, height, mode, degenerateOrientation) {
      var start = { x: x1, y: y1 };
      var end = { x: x2, y: y2 };
      var dx = x2 - x1;
      var dy = y2 - y1;
      var extendMode = mode || 'none';
      if (extendMode === 'none' || (!isFiniteNumber(dx)) || (!isFiniteNumber(dy))) {
        return { start: start, end: end };
      }
      if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
        // Both anchors landed on the same pixel (level tools encode their
        // direction as a +1s / +1 price offset which can be sub-pixel on a
        // real time scale). Fall back to the logical orientation so the
        // level still extends instead of collapsing to a dot.
        if (degenerateOrientation === 'horizontal') {
          if (extendMode === 'left' || extendMode === 'both') start = { x: 0, y: y1 };
          if (extendMode === 'right' || extendMode === 'both') end = { x: width, y: y1 };
        } else if (degenerateOrientation === 'vertical') {
          if (extendMode === 'left' || extendMode === 'both') start = { x: x1, y: 0 };
          if (extendMode === 'right' || extendMode === 'both') end = { x: x1, y: height };
        }
        return { start: start, end: end };
      }

      if (Math.abs(dx) < 0.001) {
        if (extendMode === 'left' || extendMode === 'both') {
          if (y1 <= y2) start = { x: x1, y: 0 };
          else end = { x: x2, y: 0 };
        }
        if (extendMode === 'right' || extendMode === 'both') {
          if (y1 <= y2) end = { x: x2, y: height };
          else start = { x: x1, y: height };
        }
        return { start: start, end: end };
      }

      function pointAtX(targetX) {
        var ratio = (targetX - x1) / dx;
        return { x: targetX, y: y1 + (dy * ratio) };
      }

      if (extendMode === 'left' || extendMode === 'both') {
        if (x1 <= x2) start = pointAtX(0);
        else end = pointAtX(0);
      }
      if (extendMode === 'right' || extendMode === 'both') {
        if (x1 <= x2) end = pointAtX(width);
        else start = pointAtX(width);
      }
      return { start: start, end: end };
    }

    function LinePaneRenderer(source, points) {
      this._source = source;
      this._points = points;
    }

    LinePaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      var p1p = this._points.p1;
      var p2p = this._points.p2;
      if (!source._options.visible || p1p.x === null || p1p.y === null || p2p.x === null || p2p.y === null) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var horizontalRatio = scope.horizontalPixelRatio || 1;
        var verticalRatio = scope.verticalPixelRatio || 1;
        var x1 = Math.round(p1p.x * horizontalRatio);
        var y1 = Math.round(p1p.y * verticalRatio);
        var x2 = Math.round(p2p.x * horizontalRatio);
        var y2 = Math.round(p2p.y * verticalRatio);
        var bitmapWidth = scope.bitmapSize && isFiniteNumber(scope.bitmapSize.width) ? scope.bitmapSize.width : Math.max(x1, x2, 1);
        var bitmapHeight = scope.bitmapSize && isFiniteNumber(scope.bitmapSize.height) ? scope.bitmapSize.height : Math.max(y1, y2, 1);
        var lineColor = source._options.selected
          ? source._options.selectedColor
          : (source._options.hovered ? source._options.hoverColor : source._options.color);
        var extended = extendLineSegment(
          x1,
          y1,
          x2,
          y2,
          bitmapWidth,
          bitmapHeight,
          source._options.extendMode,
          resolveDegenerateOrientation(source._p1, source._p2)
        );
        var dash = resolveLineStyleDash(source._options.lineStyle, horizontalRatio);
        ctx.save();
        ctx.globalAlpha = source._options.opacity;
        ctx.lineWidth = source._options.width * horizontalRatio;
        ctx.strokeStyle = lineColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (ctx.setLineDash) ctx.setLineDash(dash);
        // Render-time extension changes only the pixels; logical anchors stay stable for pan/zoom/live candle updates.
        ctx.beginPath();
        ctx.moveTo(extended.start.x, extended.start.y);
        ctx.lineTo(extended.end.x, extended.end.y);
        ctx.stroke();

        if (ctx.setLineDash) ctx.setLineDash([]);
        if (source._options.showHandles || source._options.selected || source._options.hovered || source._options.draft) {
          var handleRadius = (source._options.selected ? source._options.selectedHandleRadius : source._options.handleRadius) * horizontalRatio;
          var handleFill = source._options.selected ? lineColor : source._options.handleFillColor;
          var handleStroke = source._options.selected ? '#FFFFFF' : lineColor;
          var handlePoints = [];
          if (source._options.singleHandle === 'center') {
            var degenerate = resolveDegenerateOrientation(source._p1, source._p2);
            if (degenerate === 'horizontal') {
              handlePoints.push({ x: Math.round(bitmapWidth / 2), y: y1 });
            } else if (degenerate === 'vertical') {
              handlePoints.push({ x: x1, y: Math.round(bitmapHeight / 2) });
            } else {
              handlePoints.push({ x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) });
            }
          } else if (source._options.singleHandle === 'p1') {
            handlePoints.push({ x: x1, y: y1 });
          } else {
            handlePoints.push({ x: x1, y: y1 }, { x: x2, y: y2 });
          }
          ctx.fillStyle = handleFill;
          ctx.strokeStyle = handleStroke;
          ctx.lineWidth = Math.max(1.5, source._options.handleBorderWidth * horizontalRatio);
          handlePoints.forEach(function (hp) {
            ctx.beginPath();
            ctx.arc(hp.x, hp.y, handleRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
        }
        var labelText = source._options.labelIsPrice && source.series
          ? formatCrosshairPrice(source.series, source._p1.price)
          : source._options.label;
        if (shouldRenderObjectDescriptions(source) && labelText) {
          var fontSize = Math.round(source._options.fontSize * horizontalRatio);
          ctx.font = '600 ' + fontSize + 'px Arial';
          var padding = 6 * horizontalRatio;
          var textWidth = measureTextWidthCached(ctx, labelText);
          var lx = x2 + padding;
          var ly = y2 - (source._options.fontSize + padding * 0.35);
          roundRectPath(ctx, lx - padding * 0.65, ly - padding * 0.85, textWidth + padding * 1.3, source._options.fontSize + padding * 1.2, 6 * horizontalRatio);
          ctx.fillStyle = source._options.labelBackgroundColor;
          ctx.fill();
          ctx.fillStyle = source._options.labelTextColor;
          ctx.fillText(labelText, lx, ly + source._options.fontSize * 0.65);
        }
        ctx.restore();
      });
    };

    function LinePaneView(source) {
      this._source = source;
      this._points = { p1: { x: null, y: null }, p2: { x: null, y: null } };
      this._renderer = new LinePaneRenderer(source, this._points);
      this._cacheSig = '';
      this._cacheVersion = -1;
      this._culled = false;
    }

    LinePaneView.prototype.update = function () {
      var source = this._source;
      var chart = source.chart;
      var series = source.series;
      if (!chart || !series) return;
      var pane = resolvePrimitivePaneSize(chart);
      var sig = resolvePrimitiveViewportSignature(chart, series, pane);
      var ver = source._geometryCacheVersion || 0;
      if (sig && sig === this._cacheSig && ver === this._cacheVersion) {
        return;
      }
      var a = source._p1;
      var b = source._p2;
      var p1x = resolveCoordinateFromTime(chart, series, a.time);
      var p2x;
      var isHorizontalLevelPair =
        isFiniteNumber(a.price) && isFiniteNumber(b.price) && a.price === b.price &&
        isFiniteNumber(a.time) && isFiniteNumber(b.time) && Math.abs(b.time - a.time) <= 1;
      if (isHorizontalLevelPair || (isFiniteNumber(a.time) && a.time === b.time)) {
        // Level tools encode their direction as a synthetic +1s (or same-time)
        // helper point. That time is never bar-aligned, and time scales resolve
        // it inconsistently (null, interpolated, or a bogus 0) -- pin it to the
        // anchor and let extendLineSegment's orientation fallback extend it.
        p2x = p1x;
      } else {
        p2x = resolveCoordinateFromTime(chart, series, b.time);
      }
      var p1y = series.priceToCoordinate(a.price);
      var p2y = series.priceToCoordinate(b.price);
      this._points.p1.x = p1x;
      this._points.p1.y = p1y;
      this._points.p2.x = p2x;
      this._points.p2.y = p2y;

      var bbox = null;
      if (isFiniteNumber(p1x) && isFiniteNumber(p1y) && isFiniteNumber(p2x) && isFiniteNumber(p2y)) {
        var extendMode = source._options.extendMode || 'none';
        var pad = source._options.label || source._options.labelIsPrice ? 140 : 36;
        if (extendMode === 'none') {
          bbox = {
            minX: Math.min(p1x, p2x) - 36,
            minY: Math.min(p1y, p2y) - 36,
            maxX: Math.max(p1x, p2x) + pad,
            maxY: Math.max(p1y, p2y) + 36
          };
        } else {
          var degenerate = resolveDegenerateOrientation(a, b);
          if (degenerate === 'horizontal') {
            bbox = {
              minX: (extendMode === 'left' || extendMode === 'both') ? Number.NEGATIVE_INFINITY : Math.min(p1x, p2x) - 36,
              minY: Math.min(p1y, p2y) - 36,
              maxX: (extendMode === 'right' || extendMode === 'both') ? Number.POSITIVE_INFINITY : Math.max(p1x, p2x) + pad,
              maxY: Math.max(p1y, p2y) + 36
            };
          } else if (degenerate === 'vertical') {
            bbox = {
              minX: Math.min(p1x, p2x) - 36,
              minY: (extendMode === 'left' || extendMode === 'both') ? Number.NEGATIVE_INFINITY : Math.min(p1y, p2y) - 36,
              maxX: Math.max(p1x, p2x) + pad,
              maxY: (extendMode === 'right' || extendMode === 'both') ? Number.POSITIVE_INFINITY : Math.max(p1y, p2y) + 36
            };
          } else if (pane.width > 0 && pane.height > 0) {
            var ext = extendLineSegment(p1x, p1y, p2x, p2y, pane.width, pane.height, extendMode, degenerate);
            bbox = {
              minX: Math.min(p1x, p2x, ext.start.x, ext.end.x) - 36,
              minY: Math.min(p1y, p2y, ext.start.y, ext.end.y) - 36,
              maxX: Math.max(p1x, p2x, ext.start.x, ext.end.x) + pad,
              maxY: Math.max(p1y, p2y, ext.start.y, ext.end.y) + 36
            };
          }
        }
      }
      source._cachedScreenBBox = bbox;
      source._geometryCacheSig = sig;
      this._cacheSig = sig;
      this._cacheVersion = ver;
      this._culled = isBBoxOutsidePane(bbox, pane.width, pane.height);
    };

    LinePaneView.prototype.renderer = function () {
      if (this._culled) return null;
      return this._renderer;
    };

    function LinePrimitive(pointA, pointB, opts) {
      PrimitiveBase.call(this);
      this._p1 = pointA;
      this._p2 = pointB;
      this._options = Object.assign({
        color: '#3B82F6',
        selectedColor: '#1D4ED8',
        hoverColor: '#2563EB',
        width: 2,
        visible: true,
        selected: false,
        hovered: false,
        draft: false,
        opacity: 1,
        lineStyle: 'solid',
        extendMode: 'none',
        showHandles: false,
        singleHandle: null,
        handleRadius: 4.5,
        selectedHandleRadius: 6.5,
        handleBorderWidth: 2,
        handleFillColor: '#FFFFFF',
        label: '',
        labelBuilder: null,
        fontSize: 11,
        labelBackgroundColor: 'rgba(15, 23, 42, 0.92)',
        labelTextColor: '#FFFFFF'
      }, opts || {});
      this._paneViews = [new LinePaneView(this)];
    }

    LinePrimitive.prototype = Object.create(PrimitiveBase.prototype);
    LinePrimitive.prototype.constructor = LinePrimitive;
    LinePrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    LinePrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    LinePrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    LinePrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    LinePrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    LinePrimitive.prototype.setDraft = function (draft) {
      this._options.draft = !!draft;
      this.requestUpdate();
    };
    LinePrimitive.prototype.setOptions = function (options) {
      if (!options || typeof options !== 'object') return;
      this._options = Object.assign({}, this._options, options);
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    LinePrimitive.prototype.updatePoints = function (pointA, pointB) {
      this._p1 = pointA;
      this._p2 = pointB;
      if (!this._options.draft && typeof this._options.labelBuilder === 'function' && this._p1 && this._p2) {
        this._options.label = this._options.labelBuilder(this._p1, this._p2);
      }
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    LinePrimitive.prototype.getPoints = function () {
      return clonePoints([this._p1, this._p2]);
    };
    LinePrimitive.prototype.getGeometry = function () {
      if (!this.isGeometryCacheValid()) {
        this.updateAllViews();
      }
      var view = this._paneViews[0];
      return view && view._points
        ? {
            p1: { x: view._points.p1.x, y: view._points.p1.y },
            p2: { x: view._points.p2.x, y: view._points.p2.y }
          }
        : null;
    };
    LinePrimitive.prototype._distanceToPoint = function (a, b) {
      if (!a || !b || !isFiniteNumber(a.x) || !isFiniteNumber(a.y) || !isFiniteNumber(b.x) || !isFiniteNumber(b.y)) {
        return Number.POSITIVE_INFINITY;
      }
      var dx = a.x - b.x;
      var dy = a.y - b.y;
      return Math.sqrt((dx * dx) + (dy * dy));
    };
    LinePrimitive.prototype._distanceToSegment = function (point, a, b) {
      if (!point || !a || !b) return Number.POSITIVE_INFINITY;
      var dx = b.x - a.x;
      var dy = b.y - a.y;
      var lengthSquared = (dx * dx) + (dy * dy);
      if (lengthSquared <= 0.0001) return this._distanceToPoint(point, a);
      var t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
      t = Math.max(0, Math.min(1, t));
      return this._distanceToPoint(point, {
        x: a.x + (dx * t),
        y: a.y + (dy * t)
      });
    };
    LinePrimitive.prototype._distanceToRenderedLine = function (point, geometry) {
      var extendMode = this._options.extendMode || 'none';
      if (extendMode === 'none') {
        return this._distanceToSegment(point, geometry.p1, geometry.p2);
      }
      var hitWidth = Math.max(geometry.p1.x, geometry.p2.x, point.x, 1);
      var hitHeight = Math.max(geometry.p1.y, geometry.p2.y, point.y, 1);
      var extended = extendLineSegment(
        geometry.p1.x,
        geometry.p1.y,
        geometry.p2.x,
        geometry.p2.y,
        hitWidth,
        hitHeight,
        extendMode,
        resolveDegenerateOrientation(this._p1, this._p2)
      );
      return this._distanceToSegment(point, extended.start, extended.end);
    };
    LinePrimitive.prototype.hitTest = function (point, context) {
      var geometry = this.getGeometry();
      if (!geometry || !geometry.p1 || !geometry.p2 || !isFiniteNumber(geometry.p1.x) || !isFiniteNumber(geometry.p1.y) || !isFiniteNumber(geometry.p2.x) || !isFiniteNumber(geometry.p2.y)) {
        return null;
      }
      var isTouch = context && context.isTouch;
      var handleThreshold = isTouch ? 28 : 12;
      var lineThreshold = isTouch ? 18 : 9;
      if (this._options.singleHandle === 'center') {
        if (this._distanceToRenderedLine(point, geometry) <= lineThreshold) return { part: 'body' };
        return null;
      }
      if (this._options.singleHandle === 'p1') {
        if (this._distanceToPoint(point, geometry.p1) <= handleThreshold) return { part: 'p1' };
        if (this._distanceToRenderedLine(point, geometry) <= lineThreshold) return { part: 'body' };
        return null;
      }
      var d1 = this._distanceToPoint(point, geometry.p1);
      var d2 = this._distanceToPoint(point, geometry.p2);
      if (d1 <= handleThreshold || d2 <= handleThreshold) {
        return { part: d1 <= d2 ? 'p1' : 'p2' };
      }
      if (this._distanceToRenderedLine(point, geometry) <= lineThreshold) return { part: 'body' };
      return null;
    };
    return new LinePrimitive(p1, p2, options);
  }

  function createPolylinePrimitive(points, options) {
    function resolvePolylineLineStyleDash(style, ratio) {
      var px = Math.max(1, ratio || 1);
      if (style === 'dashed') return [8 * px, 5 * px];
      if (style === 'dotted') return [2 * px, 5 * px];
      return [];
    }

    function PolylinePaneRenderer(source, coords) {
      this._source = source;
      this._coords = coords;
    }

    PolylinePaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      var coords = this._coords.filter(function (item) {
        return item.x !== null && item.y !== null;
      });
      if (!source._options.visible || coords.length < 2) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var horizontalRatio = scope.horizontalPixelRatio || 1;
        var verticalRatio = scope.verticalPixelRatio || 1;
        ctx.save();
        ctx.globalAlpha = source._options.opacity;
        ctx.strokeStyle = source._options.color;
        ctx.lineWidth = source._options.width * horizontalRatio;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (ctx.setLineDash) ctx.setLineDash(resolvePolylineLineStyleDash(source._options.lineStyle, horizontalRatio));
        ctx.beginPath();
        coords.forEach(function (coord, index) {
          var x = coord.x * horizontalRatio;
          var y = coord.y * verticalRatio;
          if (index === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);

        var vertexRadius = (source._options.selected ? 6.5 : 2.8) * horizontalRatio;
        ctx.fillStyle = source._options.color;
        ctx.strokeStyle = source._options.selected ? '#FFFFFF' : source._options.color;
        ctx.lineWidth = Math.max(1.5, 2 * horizontalRatio);
        coords.forEach(function (coord) {
          ctx.beginPath();
          ctx.arc(
            coord.x * horizontalRatio,
            coord.y * verticalRatio,
            vertexRadius,
            0,
            Math.PI * 2
          );
          ctx.fill();
          if (source._options.selected) {
            ctx.stroke();
          }
        });

        if (shouldRenderObjectDescriptions(source) && source._options.label) {
          var last = coords[coords.length - 1];
          ctx.font = '600 ' + Math.round(source._options.fontSize * horizontalRatio) + 'px Arial';
          var padding = 6 * horizontalRatio;
          var textWidth = measureTextWidthCached(ctx, source._options.label);
          var lx = last.x * horizontalRatio + padding;
          var ly = last.y * verticalRatio - (source._options.fontSize + padding * 0.35);
          roundRectPath(
            ctx,
            lx - padding * 0.65,
            ly - padding * 0.85,
            textWidth + padding * 1.3,
            source._options.fontSize + padding * 1.2,
            6 * horizontalRatio
          );
          ctx.fillStyle = source._options.labelBackgroundColor;
          ctx.fill();
          ctx.fillStyle = source._options.labelTextColor;
          ctx.fillText(source._options.label, lx, ly + source._options.fontSize * 0.65);
        }

        ctx.restore();
      });
    };

    function PolylinePaneView(source) {
      this._source = source;
      this._coords = [];
      this._renderer = new PolylinePaneRenderer(source, this._coords);
      this._cacheSig = '';
      this._cacheVersion = -1;
      this._culled = false;
    }

    PolylinePaneView.prototype.update = function () {
      var source = this._source;
      var chart = source.chart;
      var series = source.series;
      if (!chart || !series) return;
      var pane = resolvePrimitivePaneSize(chart);
      var sig = resolvePrimitiveViewportSignature(chart, series, pane);
      var ver = source._geometryCacheVersion || 0;
      if (sig && sig === this._cacheSig && ver === this._cacheVersion) {
        return;
      }
      var pts = source._points;
      var coords = this._coords;
      coords.length = pts.length;
      var minX = Number.POSITIVE_INFINITY;
      var minY = Number.POSITIVE_INFINITY;
      var maxX = Number.NEGATIVE_INFINITY;
      var maxY = Number.NEGATIVE_INFINITY;
      var hasFinite = false;
      for (var i = 0; i < pts.length; i += 1) {
        var point = pts[i];
        var cx = resolveCoordinateFromTime(chart, series, point.time);
        var cy = series.priceToCoordinate(point.price);
        if (coords[i]) {
          coords[i].x = cx;
          coords[i].y = cy;
        } else {
          coords[i] = { x: cx, y: cy };
        }
        if (isFiniteNumber(cx) && isFiniteNumber(cy)) {
          hasFinite = true;
          if (cx < minX) minX = cx;
          if (cy < minY) minY = cy;
          if (cx > maxX) maxX = cx;
          if (cy > maxY) maxY = cy;
        }
      }
      var padRight = source._options.label ? 140 : 36;
      var bbox = hasFinite
        ? { minX: minX - 36, minY: minY - 36, maxX: maxX + padRight, maxY: maxY + 36 }
        : null;
      source._cachedScreenBBox = bbox;
      source._geometryCacheSig = sig;
      this._cacheSig = sig;
      this._cacheVersion = ver;
      this._culled = isBBoxOutsidePane(bbox, pane.width, pane.height);
    };

    PolylinePaneView.prototype.renderer = function () {
      if (this._culled) return null;
      return this._renderer;
    };

    function PolylinePrimitive(pointList, opts) {
      PrimitiveBase.call(this);
      this._points = pointList.slice();
      this._options = Object.assign({
        color: '#A855F7',
        width: 1.8,
        visible: true,
        opacity: 1,
        lineStyle: 'solid',
        label: '',
        fontSize: 11,
        labelBackgroundColor: 'rgba(88, 28, 135, 0.92)',
        labelTextColor: '#F3E8FF'
      }, opts || {});
      this._paneViews = [new PolylinePaneView(this)];
    }

    PolylinePrimitive.prototype = Object.create(PrimitiveBase.prototype);
    PolylinePrimitive.prototype.constructor = PolylinePrimitive;
    PolylinePrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    PolylinePrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    PolylinePrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    PolylinePrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    PolylinePrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    PolylinePrimitive.prototype.updatePoints = function () {
      var args = Array.prototype.slice.call(arguments);
      var raw = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
      this._points = raw.filter(function (point) {
        return point && typeof point === 'object';
      });
      if (typeof this._options.labelBuilder === 'function') {
        this._options.label = this._options.labelBuilder(this._points);
      }
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    PolylinePrimitive.prototype.hitTest = function (point, context) {
      if (!this._options.visible || !point) return null;
      if (!this.isGeometryCacheValid()) {
        this.updateAllViews();
      }
      var coords = (this._paneViews[0] && this._paneViews[0]._coords) || [];
      if (!coords.length) return null;
      var isTouch = context && context.isTouch;
      var handleThreshold = isTouch ? 28 : 12;
      var lineThreshold = isTouch ? 18 : 9;
      var bestIdx = -1;
      var bestDist = Number.POSITIVE_INFINITY;
      for (var i = 0; i < coords.length; i += 1) {
        var coord = coords[i];
        if (!coord || !isFiniteNumber(coord.x) || !isFiniteNumber(coord.y)) continue;
        var dist = distanceBetweenPoints(point, coord);
        if (dist <= handleThreshold && dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        return { part: 'p' + (bestIdx + 1) };
      }
      var valid = coords.filter(function (item) {
        return item && isFiniteNumber(item.x) && isFiniteNumber(item.y);
      });
      for (var j = 0; j < valid.length - 1; j += 1) {
        if (distanceToSegment(point, valid[j], valid[j + 1]) <= lineThreshold) {
          return { part: 'body' };
        }
      }
      return null;
    };
    PolylinePrimitive.prototype.buildEditPoints = function (part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || !editPoint) return null;
      var match = typeof part === 'string' ? part.match(/^p(\\d+)$/) : null;
      if (!match) return null;
      var idx = parseInt(match[1], 10) - 1;
      if (idx < 0 || idx >= originalPoints.length) return null;
      var next = clonePoints(originalPoints);
      next[idx] = clonePoint(editPoint);
      return next;
    };
    return new PolylinePrimitive(points, options);
  }

  function createBoxPrimitive(p1, p2, options) {
    function resolveBoxLineStyleDash(style, ratio) {
      var px = Math.max(1, ratio || 1);
      if (style === 'dashed') return [8 * px, 5 * px];
      if (style === 'dotted') return [2 * px, 5 * px];
      return [];
    }

    function BoxPaneRenderer(source, points) {
      this._source = source;
      this._points = points;
    }

    BoxPaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      var p1p = this._points.p1;
      var p2p = this._points.p2;
      if (!source._options.visible || p1p.x === null || p1p.y === null || p2p.x === null || p2p.y === null) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var horizontalRatio = scope.horizontalPixelRatio || 1;
        var verticalRatio = scope.verticalPixelRatio || 1;
        var left = Math.min(p1p.x, p2p.x) * horizontalRatio;
        var top = Math.min(p1p.y, p2p.y) * verticalRatio;
        var width = Math.max(1, Math.abs(p2p.x - p1p.x) * horizontalRatio);
        var height = Math.max(1, Math.abs(p2p.y - p1p.y) * verticalRatio);
        ctx.save();
        ctx.globalAlpha = source._options.opacity;
        ctx.fillStyle = source._options.fillColor;
        ctx.strokeStyle = source._options.borderColor;
        ctx.lineWidth = source._options.borderWidth * horizontalRatio;
        if (ctx.setLineDash) ctx.setLineDash(resolveBoxLineStyleDash(source._options.borderStyle, horizontalRatio));
        roundRectPath(ctx, left, top, width, height, 6 * horizontalRatio);
        ctx.fill();
        ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        if (shouldRenderObjectDescriptions(source) && source._options.label) {
          ctx.font = '600 ' + Math.round(source._options.fontSize * horizontalRatio) + 'px Arial';
          var padding = 6 * horizontalRatio;
          var textWidth = measureTextWidthCached(ctx, source._options.label);
          var labelWidth = textWidth + padding * 1.4;
          var labelHeight = source._options.fontSize + padding;
          var labelX = left + padding;
          var labelY = top + padding;
          roundRectPath(ctx, labelX, labelY, labelWidth, labelHeight, 5 * horizontalRatio);
          ctx.fillStyle = source._options.labelBackgroundColor;
          ctx.fill();
          ctx.fillStyle = source._options.labelTextColor;
          ctx.fillText(source._options.label, labelX + padding * 0.7, labelY + labelHeight - padding * 0.5);
        }
        if (source._options.selected || source._options.hovered) {
          var handleRadius = (source._options.selected ? 6.5 : 4.5) * horizontalRatio;
          [p1p, p2p].forEach(function (corner) {
            ctx.beginPath();
            ctx.arc(corner.x * horizontalRatio, corner.y * verticalRatio, handleRadius, 0, Math.PI * 2);
            ctx.fillStyle = source._options.selected ? source._options.borderColor : '#FFFFFF';
            ctx.fill();
            ctx.strokeStyle = source._options.selected ? '#FFFFFF' : source._options.borderColor;
            ctx.lineWidth = Math.max(1.5, 2 * horizontalRatio);
            ctx.stroke();
          });
        }
        ctx.restore();
      });
    };

    function BoxPaneView(source) {
      this._source = source;
      this._points = { p1: { x: null, y: null }, p2: { x: null, y: null } };
      this._renderer = new BoxPaneRenderer(source, this._points);
      this._cacheSig = '';
      this._cacheVersion = -1;
      this._culled = false;
    }

    BoxPaneView.prototype.update = function () {
      var source = this._source;
      var chart = source.chart;
      var series = source.series;
      if (!chart || !series) return;
      var pane = resolvePrimitivePaneSize(chart);
      var sig = resolvePrimitiveViewportSignature(chart, series, pane);
      var ver = source._geometryCacheVersion || 0;
      if (sig && sig === this._cacheSig && ver === this._cacheVersion) {
        return;
      }
      var x1 = resolveCoordinateFromTime(chart, series, source._p1.time);
      var y1 = series.priceToCoordinate(source._p1.price);
      var x2 = resolveCoordinateFromTime(chart, series, source._p2.time);
      var y2 = series.priceToCoordinate(source._p2.price);
      this._points.p1.x = x1;
      this._points.p1.y = y1;
      this._points.p2.x = x2;
      this._points.p2.y = y2;
      var bbox = null;
      if (isFiniteNumber(x1) && isFiniteNumber(y1) && isFiniteNumber(x2) && isFiniteNumber(y2)) {
        var padRight = source._options.label ? 140 : 36;
        bbox = {
          minX: Math.min(x1, x2) - 36,
          minY: Math.min(y1, y2) - 36,
          maxX: Math.max(x1, x2) + padRight,
          maxY: Math.max(y1, y2) + 36
        };
      }
      source._cachedScreenBBox = bbox;
      source._geometryCacheSig = sig;
      this._cacheSig = sig;
      this._cacheVersion = ver;
      this._culled = isBBoxOutsidePane(bbox, pane.width, pane.height);
    };

    BoxPaneView.prototype.renderer = function () {
      if (this._culled) return null;
      return this._renderer;
    };

    function BoxPrimitive(pointA, pointB, opts) {
      PrimitiveBase.call(this);
      this._p1 = pointA;
      this._p2 = pointB;
      this._options = Object.assign({
        fillColor: 'rgba(59, 130, 246, 0.16)',
        borderColor: '#3B82F6',
        borderWidth: 1.5,
        borderStyle: 'solid',
        opacity: 1,
        visible: true,
        label: '',
        fontSize: 11,
        labelBackgroundColor: 'rgba(15, 23, 42, 0.92)',
        labelTextColor: '#FFFFFF'
      }, opts || {});
      this._paneViews = [new BoxPaneView(this)];
    }

    BoxPrimitive.prototype = Object.create(PrimitiveBase.prototype);
    BoxPrimitive.prototype.constructor = BoxPrimitive;
    BoxPrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    BoxPrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    BoxPrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    BoxPrimitive.prototype.updatePoints = function (pointA, pointB) {
      this._p1 = pointA;
      this._p2 = pointB;
      if (typeof this._options.labelBuilder === 'function' && this._p1 && this._p2) {
        this._options.label = this._options.labelBuilder(this._p1, this._p2);
      }
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    BoxPrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    BoxPrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    BoxPrimitive.prototype.hitTest = function (point, context) {
      if (!this._options.visible || !point) return null;
      if (!this.isGeometryCacheValid()) {
        this.updateAllViews();
      }
      var view = this._paneViews[0];
      var corners = view && view._points ? view._points : null;
      if (
        !corners ||
        !isFiniteNumber(corners.p1.x) || !isFiniteNumber(corners.p1.y) ||
        !isFiniteNumber(corners.p2.x) || !isFiniteNumber(corners.p2.y)
      ) {
        return null;
      }
      var isTouch = context && context.isTouch;
      var handleThreshold = isTouch ? 28 : 12;
      var edgeThreshold = isTouch ? 14 : 8;
      var d1 = distanceBetweenPoints(point, corners.p1);
      var d2 = distanceBetweenPoints(point, corners.p2);
      if (d1 <= handleThreshold || d2 <= handleThreshold) {
        return { part: d1 <= d2 ? 'p1' : 'p2' };
      }
      var left = Math.min(corners.p1.x, corners.p2.x) - edgeThreshold;
      var right = Math.max(corners.p1.x, corners.p2.x) + edgeThreshold;
      var top = Math.min(corners.p1.y, corners.p2.y) - edgeThreshold;
      var bottom = Math.max(corners.p1.y, corners.p2.y) + edgeThreshold;
      if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) {
        return { part: 'body' };
      }
      return null;
    };
    return new BoxPrimitive(p1, p2, options);
  }

  function createPointLabelPrimitive(point, options) {
    function LabelPaneRenderer(source, coords) {
      this._source = source;
      this._coords = coords;
    }

    LabelPaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      if (!source._options.visible || this._coords.x === null || this._coords.y === null) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var x = Math.round(source._coords.x * scope.horizontalPixelRatio);
        var y = Math.round(source._coords.y * scope.verticalPixelRatio);
        var fontSize = Math.round(source._options.fontSize * scope.horizontalPixelRatio);
        var padding = 6 * scope.horizontalPixelRatio;
        ctx.save();
        ctx.globalAlpha = source._options.opacity;
        ctx.font = '700 ' + fontSize + 'px Arial';
        var textWidth = measureTextWidthCached(ctx, source._options.text);
        var bubbleWidth = textWidth + padding * 1.8;
        var bubbleHeight = fontSize + padding * 1.4;
        var bubbleX = x + 10 * scope.horizontalPixelRatio;
        var bubbleY = y - bubbleHeight - 8 * scope.verticalPixelRatio;
        ctx.fillStyle = source._options.anchorColor;
        ctx.beginPath();
        ctx.arc(x, y, (source._options.selected ? 6.5 : 3) * scope.horizontalPixelRatio, 0, Math.PI * 2);
        ctx.fill();
        if (source._options.selected) {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2 * scope.horizontalPixelRatio;
          ctx.stroke();
        }
        roundRectPath(ctx, bubbleX, bubbleY, bubbleWidth, bubbleHeight, 6 * scope.horizontalPixelRatio);
        ctx.fillStyle = source._options.backgroundColor;
        ctx.fill();
        if (source._options.selected) {
          roundRectPath(ctx, bubbleX, bubbleY, bubbleWidth, bubbleHeight, 6 * scope.horizontalPixelRatio);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.4 * scope.horizontalPixelRatio;
          ctx.stroke();
        }
        ctx.fillStyle = source._options.textColor;
        ctx.fillText(source._options.text, bubbleX + padding * 0.9, bubbleY + bubbleHeight - padding * 0.55);
        ctx.restore();
      });
    };

    function LabelPaneView(source) {
      this._source = source;
      this._coords = { x: null, y: null };
      this._renderer = new LabelPaneRenderer(source, this._coords);
      this._cacheSig = '';
      this._cacheVersion = -1;
      this._culled = false;
    }

    LabelPaneView.prototype.update = function () {
      var source = this._source;
      var chart = source.chart;
      var series = source.series;
      if (!chart || !series) return;
      var pane = resolvePrimitivePaneSize(chart);
      var sig = resolvePrimitiveViewportSignature(chart, series, pane);
      var ver = source._geometryCacheVersion || 0;
      if (sig && sig === this._cacheSig && ver === this._cacheVersion) {
        return;
      }
      var cx = resolveCoordinateFromTime(chart, series, source._point.time);
      var cy = series.priceToCoordinate(source._point.price);
      this._coords.x = cx;
      this._coords.y = cy;
      source._coords = this._coords;
      var bbox = null;
      if (isFiniteNumber(cx) && isFiniteNumber(cy)) {
        var fontSize = source._options.fontSize || 11;
        var textLen = typeof source._options.text === 'string' ? source._options.text.length : 0;
        var estBubbleW = Math.max(48, textLen * fontSize * 0.72 + 28);
        var estBubbleH = Math.max(28, fontSize + 22);
        bbox = {
          minX: cx - 32,
          minY: cy - estBubbleH - 24,
          maxX: cx + estBubbleW + 24,
          maxY: cy + 32
        };
      }
      source._cachedScreenBBox = bbox;
      source._geometryCacheSig = sig;
      this._cacheSig = sig;
      this._cacheVersion = ver;
      this._culled = isBBoxOutsidePane(bbox, pane.width, pane.height);
    };

    LabelPaneView.prototype.renderer = function () {
      if (this._culled) return null;
      return this._renderer;
    };

    function PointLabelPrimitive(pointValue, opts) {
      PrimitiveBase.call(this);
      this._point = pointValue;
      this._coords = { x: null, y: null };
      this._options = Object.assign({
        text: 'TXT',
        visible: true,
        fontSize: 11,
        backgroundColor: 'rgba(37, 99, 235, 0.94)',
        textColor: '#FFFFFF',
        anchorColor: '#60A5FA',
        opacity: 1
      }, opts || {});
      this._paneViews = [new LabelPaneView(this)];
    }

    PointLabelPrimitive.prototype = Object.create(PrimitiveBase.prototype);
    PointLabelPrimitive.prototype.constructor = PointLabelPrimitive;
    PointLabelPrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    PointLabelPrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    PointLabelPrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    PointLabelPrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    PointLabelPrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    PointLabelPrimitive.prototype.updatePoints = function (pointValue) {
      if (pointValue && typeof pointValue === 'object') {
        this._point = pointValue;
        this._invalidateGeometryCache();
        this.requestUpdate();
      }
    };
    PointLabelPrimitive.prototype.updateText = function (text) {
      if (typeof text === 'string' && text.trim()) {
        this._options.text = text.trim();
        this._invalidateGeometryCache();
        this.requestUpdate();
      }
    };
    PointLabelPrimitive.prototype.buildEditPoints = function (_part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || originalPoints.length < 1 || !startPoint || !editPoint) {
        return null;
      }
      var next = clonePoint(originalPoints[0]);
      var priceDelta = editPoint.price - startPoint.price;
      var timeDelta = isFiniteNumber(editPoint.time) && isFiniteNumber(startPoint.time)
        ? editPoint.time - startPoint.time
        : 0;
      var dataIndexDelta = isFiniteNumber(editPoint.dataIndex) && isFiniteNumber(startPoint.dataIndex)
        ? editPoint.dataIndex - startPoint.dataIndex
        : null;
      if (isFiniteNumber(next.time)) next.time += timeDelta;
      if (isFiniteNumber(next.timestamp)) next.timestamp += timeDelta;
      if (dataIndexDelta !== null && isFiniteNumber(next.dataIndex)) next.dataIndex += dataIndexDelta;
      next.price = originalPoints[0].price + priceDelta;
      return [next];
    };
    PointLabelPrimitive.prototype.getSerializableState = function () {
      return { text: this._options.text };
    };
    PointLabelPrimitive.prototype._resolveBubbleBox = function () {
      var coords = this._coords;
      if (!coords || !isFiniteNumber(coords.x) || !isFiniteNumber(coords.y)) return null;
      var fontSize = this._options.fontSize || 11;
      var padding = 6;
      var text = typeof this._options.text === 'string' ? this._options.text : '';
      var bubbleWidth = Math.max(36, text.length * fontSize * 0.62 + padding * 1.8);
      var bubbleHeight = Math.max(22, fontSize + padding * 1.4);
      var bubbleX = coords.x + 10;
      var bubbleY = coords.y - bubbleHeight - 8;
      return {
        left: bubbleX,
        top: bubbleY,
        right: bubbleX + bubbleWidth,
        bottom: bubbleY + bubbleHeight,
        width: bubbleWidth,
        height: bubbleHeight
      };
    };
    PointLabelPrimitive.prototype.getTextEditGeometry = function () {
      if (!this.isGeometryCacheValid()) {
        this.updateAllViews();
      }
      var labelBox = this._resolveBubbleBox();
      if (!labelBox) return null;
      return {
        anchor: { x: this._coords.x, y: this._coords.y },
        labelBox: labelBox
      };
    };
    PointLabelPrimitive.prototype.getTextEditStyle = function () {
      var fontSize = this._options.fontSize || 11;
      return {
        background: this._options.backgroundColor || 'rgba(37, 99, 235, 0.94)',
        border: '1px solid #FFFFFF',
        borderRadius: '6px',
        color: this._options.textColor || '#FFFFFF',
        font: '700 ' + fontSize + 'px Arial, sans-serif',
        lineHeight: Math.max(16, fontSize + 4) + 'px',
        padding: '3px 6px',
        textAlign: 'left'
      };
    };
    PointLabelPrimitive.prototype.hitTest = function (point, context) {
      if (!this._options.visible || !point) return null;
      if (!this.isGeometryCacheValid()) {
        this.updateAllViews();
      }
      var coords = this._coords;
      if (!coords || !isFiniteNumber(coords.x) || !isFiniteNumber(coords.y)) return null;
      var isTouch = context && context.isTouch;
      var anchorThreshold = isTouch ? 24 : 12;
      var bubble = this._resolveBubbleBox();
      var slack = isTouch ? 12 : 5;
      if (
        bubble &&
        point.x >= bubble.left - slack && point.x <= bubble.right + slack &&
        point.y >= bubble.top - slack && point.y <= bubble.bottom + slack
      ) {
        return { part: 'label' };
      }
      if (distanceBetweenPoints(point, coords) <= anchorThreshold) return { part: 'body' };
      return null;
    };
    return new PointLabelPrimitive(point, options);
  }

  function createPitchforkPrimitive(p1, p2, p3, options) {
    function resolvePitchforkLineStyleDash(style, ratio) {
      var px = Math.max(1, ratio || 1);
      if (style === 'dashed') return [8 * px, 5 * px];
      if (style === 'dotted') return [2 * px, 5 * px];
      return [];
    }

    function resolvePitchforkForwardSegment(origin, direction, paneWidth, paneHeight) {
      var epsilon = 0.0001;
      if (!origin || !direction || !isFiniteNumber(origin.x) || !isFiniteNumber(origin.y) || !isFiniteNumber(direction.x) || !isFiniteNumber(direction.y)) {
        return null;
      }
      var dx = direction.x;
      var dy = direction.y;
      if (Math.abs(dx) < epsilon && Math.abs(dy) < epsilon) {
        return null;
      }

      var candidates = [];
      function addCandidate(t) {
        if (!isFiniteNumber(t) || t < -epsilon) return;
        var x = origin.x + dx * t;
        var y = origin.y + dy * t;
        if (x < -epsilon || x > paneWidth + epsilon || y < -epsilon || y > paneHeight + epsilon) {
          return;
        }
        x = Math.max(0, Math.min(paneWidth, x));
        y = Math.max(0, Math.min(paneHeight, y));
        var duplicate = candidates.some(function (candidate) {
          return Math.abs(candidate.x - x) < 0.01 && Math.abs(candidate.y - y) < 0.01;
        });
        if (!duplicate) candidates.push({ x: x, y: y, t: Math.max(0, t) });
      }

      addCandidate(0);
      if (Math.abs(dx) >= epsilon) {
        addCandidate((0 - origin.x) / dx);
        addCandidate((paneWidth - origin.x) / dx);
      }
      if (Math.abs(dy) >= epsilon) {
        addCandidate((0 - origin.y) / dy);
        addCandidate((paneHeight - origin.y) / dy);
      }

      candidates.sort(function (a, b) { return a.t - b.t; });
      if (candidates.length < 2) {
        return null;
      }
      return {
        start: candidates[0],
        end: candidates[candidates.length - 1]
      };
    }

    function resolvePitchforkDirection(c1, c2, c3) {
      var midpoint = {
        x: (c2.x + c3.x) / 2,
        y: (c2.y + c3.y) / 2
      };
      var direction = {
        x: midpoint.x - c1.x,
        y: midpoint.y - c1.y
      };
      if (Math.abs(direction.x) < 0.0001 && Math.abs(direction.y) < 0.0001) {
        direction = {
          x: c3.x - c2.x,
          y: c3.y - c2.y
        };
      }
      return direction;
    }

    function drawPitchforkSegment(ctx, segment, ratioX, ratioY) {
      if (!segment) return;
      ctx.moveTo(segment.start.x * ratioX, segment.start.y * ratioY);
      ctx.lineTo(segment.end.x * ratioX, segment.end.y * ratioY);
    }

    function PitchforkPaneRenderer(source, coords) {
      this._source = source;
      this._coords = coords;
    }

    PitchforkPaneRenderer.prototype.draw = function (target) {
      var source = this._source;
      var c1 = this._coords.p1;
      var c2 = this._coords.p2;
      var c3 = this._coords.p3;
      if (!source._options.visible || c1.x === null || c1.y === null || c2.x === null || c2.y === null || c3.x === null || c3.y === null) return;
      target.useBitmapCoordinateSpace(function (scope) {
        var ctx = scope.context;
        var ratioX = scope.horizontalPixelRatio || 1;
        var ratioY = scope.verticalPixelRatio || 1;
        var paneWidth = ((scope.bitmapSize && scope.bitmapSize.width) || Math.max(c1.x, c2.x, c3.x, 1)) / ratioX;
        var paneHeight = ((scope.bitmapSize && scope.bitmapSize.height) || Math.max(c1.y, c2.y, c3.y, 1)) / ratioY;
        var direction = resolvePitchforkDirection(c1, c2, c3);
        var median = resolvePitchforkForwardSegment(c1, direction, paneWidth, paneHeight);
        var upperRail = resolvePitchforkForwardSegment(c2, direction, paneWidth, paneHeight);
        var lowerRail = resolvePitchforkForwardSegment(c3, direction, paneWidth, paneHeight);
        source._renderedRays = {
          paneWidth: paneWidth,
          paneHeight: paneHeight,
          median: median,
          upperRail: upperRail,
          lowerRail: lowerRail
        };
        ctx.save();
        ctx.globalAlpha = source._options.opacity;
        ctx.strokeStyle = source._options.color;
        ctx.lineWidth = source._options.width * ratioX;
        ctx.lineCap = 'round';
        if (ctx.setLineDash) ctx.setLineDash(resolvePitchforkLineStyleDash(source._options.lineStyle, ratioX));
        ctx.beginPath();
        drawPitchforkSegment(ctx, median, ratioX, ratioY);
        drawPitchforkSegment(ctx, upperRail, ratioX, ratioY);
        drawPitchforkSegment(ctx, lowerRail, ratioX, ratioY);
        ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        var anchorRadius = (source._options.selected ? 6.5 : 3) * ratioX;
        ctx.fillStyle = source._options.color;
        ctx.strokeStyle = source._options.selected ? '#FFFFFF' : source._options.color;
        ctx.lineWidth = Math.max(1.5, 2 * ratioX);
        [ [c1.x * ratioX, c1.y * ratioY], [c2.x * ratioX, c2.y * ratioY], [c3.x * ratioX, c3.y * ratioY] ].forEach(function (pair) {
          ctx.beginPath();
          ctx.arc(pair[0], pair[1], anchorRadius, 0, Math.PI * 2);
          ctx.fill();
          if (source._options.selected) {
            ctx.stroke();
          }
        });
        ctx.restore();
      });
    };

    function PitchforkPaneView(source) {
      this._source = source;
      this._coords = { p1: { x: null, y: null }, p2: { x: null, y: null }, p3: { x: null, y: null } };
      this._renderer = new PitchforkPaneRenderer(source, this._coords);
      this._cacheSig = '';
      this._cacheVersion = -1;
      this._culled = false;
    }

    PitchforkPaneView.prototype.update = function () {
      var source = this._source;
      var chart = source.chart;
      var series = source.series;
      if (!chart || !series) return;
      var pane = resolvePrimitivePaneSize(chart);
      var sig = resolvePrimitiveViewportSignature(chart, series, pane);
      var ver = source._geometryCacheVersion || 0;
      if (sig && sig === this._cacheSig && ver === this._cacheVersion) {
        return;
      }
      var x1 = resolveCoordinateFromTime(chart, series, source._p1.time);
      var y1 = series.priceToCoordinate(source._p1.price);
      var x2 = resolveCoordinateFromTime(chart, series, source._p2.time);
      var y2 = series.priceToCoordinate(source._p2.price);
      var x3 = resolveCoordinateFromTime(chart, series, source._p3.time);
      var y3 = series.priceToCoordinate(source._p3.price);
      this._coords.p1.x = x1;
      this._coords.p1.y = y1;
      this._coords.p2.x = x2;
      this._coords.p2.y = y2;
      this._coords.p3.x = x3;
      this._coords.p3.y = y3;
      var bbox = null;
      if (
        isFiniteNumber(x1) && isFiniteNumber(y1) &&
        isFiniteNumber(x2) && isFiniteNumber(y2) &&
        isFiniteNumber(x3) && isFiniteNumber(y3)
      ) {
        var minX = Math.min(x1, x2, x3);
        var minY = Math.min(y1, y2, y3);
        var maxX = Math.max(x1, x2, x3);
        var maxY = Math.max(y1, y2, y3);
        if (pane.width > 0 && pane.height > 0) {
          var dir = resolvePitchforkDirection(this._coords.p1, this._coords.p2, this._coords.p3);
          var rays = [
            resolvePitchforkForwardSegment(this._coords.p1, dir, pane.width, pane.height),
            resolvePitchforkForwardSegment(this._coords.p2, dir, pane.width, pane.height),
            resolvePitchforkForwardSegment(this._coords.p3, dir, pane.width, pane.height)
          ];
          for (var r = 0; r < rays.length; r += 1) {
            if (!rays[r]) continue;
            minX = Math.min(minX, rays[r].start.x, rays[r].end.x);
            minY = Math.min(minY, rays[r].start.y, rays[r].end.y);
            maxX = Math.max(maxX, rays[r].start.x, rays[r].end.x);
            maxY = Math.max(maxY, rays[r].start.y, rays[r].end.y);
          }
        }
        bbox = { minX: minX - 36, minY: minY - 36, maxX: maxX + 36, maxY: maxY + 36 };
      }
      source._cachedScreenBBox = bbox;
      source._geometryCacheSig = sig;
      this._cacheSig = sig;
      this._cacheVersion = ver;
      this._culled = isBBoxOutsidePane(bbox, pane.width, pane.height);
    };

    PitchforkPaneView.prototype.renderer = function () {
      if (this._culled) return null;
      return this._renderer;
    };

    function PitchforkPrimitive(pointA, pointB, pointC, opts) {
      PrimitiveBase.call(this);
      this._p1 = pointA;
      this._p2 = pointB;
      this._p3 = pointC;
      this._options = Object.assign({ color: '#8B5CF6', width: 1.6, lineStyle: 'solid', opacity: 1, visible: true }, opts || {});
      this._paneViews = [new PitchforkPaneView(this)];
    }

    PitchforkPrimitive.prototype = Object.create(PrimitiveBase.prototype);
    PitchforkPrimitive.prototype.constructor = PitchforkPrimitive;
    PitchforkPrimitive.prototype.updateAllViews = function () {
      this._paneViews.forEach(function (view) { view.update(); });
    };
    PitchforkPrimitive.prototype.paneViews = function () {
      return this._paneViews;
    };
    PitchforkPrimitive.prototype.setVisible = function (visible) {
      this._options.visible = !!visible;
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    PitchforkPrimitive.prototype.setSelected = function (selected) {
      this._options.selected = !!selected;
      this.requestUpdate();
    };
    PitchforkPrimitive.prototype.setHovered = function (hovered) {
      this._options.hovered = !!hovered;
      this.requestUpdate();
    };
    PitchforkPrimitive.prototype.updatePoints = function (pointA, pointB, pointC) {
      if (pointA) this._p1 = pointA;
      if (pointB) this._p2 = pointB;
      if (pointC) this._p3 = pointC;
      this._invalidateGeometryCache();
      this.requestUpdate();
    };
    PitchforkPrimitive.prototype.hitTest = function (point, context) {
      if (!this._options.visible || !point) return null;
      if (!this.isGeometryCacheValid()) {
        this.updateAllViews();
      }
      var view = this._paneViews[0];
      var coords = view && view._coords ? view._coords : null;
      if (!coords) return null;
      var anchorPairs = [
        { part: 'p1', pt: coords.p1 },
        { part: 'p2', pt: coords.p2 },
        { part: 'p3', pt: coords.p3 }
      ];
      var isTouch = context && context.isTouch;
      var handleThreshold = isTouch ? 28 : 12;
      var lineThreshold = isTouch ? 18 : 9;
      var bestPart = null;
      var bestDist = Number.POSITIVE_INFINITY;
      for (var i = 0; i < anchorPairs.length; i += 1) {
        var pt = anchorPairs[i].pt;
        if (!pt || !isFiniteNumber(pt.x) || !isFiniteNumber(pt.y)) continue;
        var dist = distanceBetweenPoints(point, pt);
        if (dist <= handleThreshold && dist < bestDist) {
          bestDist = dist;
          bestPart = anchorPairs[i].part;
        }
      }
      if (bestPart) {
        return { part: bestPart };
      }
      if (!coords.p1 || !coords.p2 || !coords.p3 ||
          !isFiniteNumber(coords.p1.x) || !isFiniteNumber(coords.p1.y) ||
          !isFiniteNumber(coords.p2.x) || !isFiniteNumber(coords.p2.y) ||
          !isFiniteNumber(coords.p3.x) || !isFiniteNumber(coords.p3.y)) {
        return null;
      }
      var paneWidth = (this._renderedRays && this._renderedRays.paneWidth) || Math.max(coords.p1.x, coords.p2.x, coords.p3.x, point.x, 360);
      var paneHeight = (this._renderedRays && this._renderedRays.paneHeight) || Math.max(coords.p1.y, coords.p2.y, coords.p3.y, point.y, 320);
      var direction = resolvePitchforkDirection(coords.p1, coords.p2, coords.p3);
      var rays = [
        resolvePitchforkForwardSegment(coords.p1, direction, paneWidth, paneHeight),
        resolvePitchforkForwardSegment(coords.p2, direction, paneWidth, paneHeight),
        resolvePitchforkForwardSegment(coords.p3, direction, paneWidth, paneHeight)
      ];
      for (var r = 0; r < rays.length; r += 1) {
        if (rays[r] && distanceToSegment(point, rays[r].start, rays[r].end) <= lineThreshold) {
          return { part: 'body' };
        }
      }
      return null;
    };
    PitchforkPrimitive.prototype.buildEditPoints = function (part, originalPoints, startPoint, editPoint) {
      if (!Array.isArray(originalPoints) || originalPoints.length < 3 || !editPoint) return null;
      if (part !== 'p1' && part !== 'p2' && part !== 'p3') return null;
      var next = clonePoints(originalPoints.slice(0, 3));
      if (part === 'p1') next[0] = clonePoint(editPoint);
      if (part === 'p2') next[1] = clonePoint(editPoint);
      if (part === 'p3') next[2] = clonePoint(editPoint);
      return next;
    };
    return new PitchforkPrimitive(p1, p2, p3, options);
  }

  function BaseTool(kind, chart, series, manager) {
    this._kind = kind;
    this._chart = chart;
    this._series = series;
    this._manager = manager;
    this._drawing = false;
  }

  BaseTool.prototype.startDrawing = function () {
    if (this._manager.isLocked()) return;
    this._drawing = true;
  };

  BaseTool.prototype.stopDrawing = function () {
    this._drawing = false;
  };

  BaseTool.prototype.isDrawing = function () {
    return this._drawing;
  };

  BaseTool.prototype._resolvePoint = function (param) {
    if (!param || !param.point || !param.time) return null;
    if (this._manager && typeof this._manager._resolveCrosshairState === 'function') {
      var state = this._manager._resolveCrosshairState(param);
      if (state && state.time !== null && state.time !== undefined && isFiniteNumber(state.price)) {
        var resolved = { time: state.time, price: state.price };
        if (state.timestamp !== undefined) resolved.timestamp = state.timestamp;
        if (state.dataIndex !== undefined) resolved.dataIndex = state.dataIndex;
        if (state.paneId !== undefined) resolved.paneId = state.paneId;
        return resolved;
      }
    }
    var price = this._series.coordinateToPrice(param.point.y);
    if (price === null || price === undefined) return null;
    return { time: param.time, price: price };
  };

  BaseTool.prototype._completeDrawing = function (primitive, explicitLabel, serializedData) {
    if (!primitive) return;
    var createdRecord = this._manager.registerDrawing(this._kind, primitive, explicitLabel, serializedData);
    this._manager._ignoreCrosshairClickUntil = Date.now() + 120;
    if (this._manager.isStickyMode()) {
      this._drawing = true;
      if (typeof this._resetDrawingSession === 'function') this._resetDrawingSession();
    } else {
      this.stopDrawing();
      this._manager.finishDrawingTool(this._kind, createdRecord ? createdRecord.id : null);
    }
  };

  function BoxTool(kind, chart, series, manager, options) {
    BaseTool.call(this, kind, chart, series, manager);
    this._points = [];
    this._preview = null;
    this._options = options || {};
    this._handleClick = this._handleClick.bind(this);
    this._handleMove = this._handleMove.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
      this._chart.subscribeCrosshairMove(this._handleMove);
    }
  }

  BoxTool.prototype = Object.create(BaseTool.prototype);
  BoxTool.prototype.constructor = BoxTool;
  BoxTool.prototype._buildLabel = function (p1, p2) {
    if (typeof this._options.labelBuilder === 'function') {
      return this._options.labelBuilder(p1, p2);
    }
    return this._options.label || '';
  };
  BoxTool.prototype._buildOptions = function (p1, p2, preview) {
    return {
      fillColor: preview ? this._options.previewFillColor : this._options.fillColor,
      borderColor: this._options.borderColor,
      borderWidth: this._options.borderWidth,
      borderStyle: this._options.borderStyle || 'solid',
      opacity: isFiniteNumber(this._options.opacity) ? this._options.opacity : 1,
      label: this._buildLabel(p1, p2),
      labelBuilder: typeof this._options.labelBuilder === 'function' ? this._options.labelBuilder : null,
      labelBackgroundColor: this._options.labelBackgroundColor,
      labelTextColor: this._options.labelTextColor,
      fontSize: this._options.fontSize || 11
    };
  };
  BoxTool.prototype._buildStyle = function () {
    var style = {
      fillColor: this._options.fillColor,
      borderColor: this._options.borderColor,
      borderWidth: this._options.borderWidth,
      borderStyle: this._options.borderStyle || 'solid',
      opacity: isFiniteNumber(this._options.opacity) ? this._options.opacity : 1,
      labelBackgroundColor: this._options.labelBackgroundColor,
      labelTextColor: this._options.labelTextColor
    };
    if (typeof this._options.rewardFillColor === 'string') style.rewardFillColor = this._options.rewardFillColor;
    if (typeof this._options.riskFillColor === 'string') style.riskFillColor = this._options.riskFillColor;
    return style;
  };
  BoxTool.prototype.startDrawing = function () {
    BaseTool.prototype.startDrawing.call(this);
    this._resetDrawingSession();
  };
  BoxTool.prototype._resetDrawingSession = function () {
    this._points = [];
    this._removePreview();
  };
  BoxTool.prototype.stopDrawing = function () {
    BaseTool.prototype.stopDrawing.call(this);
    this._resetDrawingSession();
  };
  BoxTool.prototype._removePreview = function () {
    if (this._preview) {
      try { this._series.detachPrimitive(this._preview); } catch (_error) {}
      this._preview = null;
    }
  };
  BoxTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._points.push(point);
    if (this._points.length === 1) {
      if (typeof this._options.createPositionPrimitive === 'function') {
        var previewResult = this._options.createPositionPrimitive(point, point, this._buildStyle(), true);
        this._preview = previewResult && previewResult.primitive ? previewResult.primitive : null;
      } else {
        this._preview = createBoxPrimitive(point, point, this._buildOptions(point, point, true));
      }
      if (this._preview) {
        this._series.attachPrimitive(this._preview);
      }
      return;
    }
    if (this._points.length >= 2) {
      var p1 = this._points[0];
      var p2 = this._points[1];
      this._removePreview();
      if (typeof this._options.createPositionPrimitive === 'function') {
        var created = this._options.createPositionPrimitive(p1, p2, this._buildStyle(), false);
        if (created && created.primitive) {
          this._completeDrawing(created.primitive, null, {
            points: clonePoints(created.points),
            style: this._buildStyle(),
            position: cloneSerializable(created.position, undefined)
          });
        }
        return;
      }
      this._completeDrawing(createBoxPrimitive(p1, p2, this._buildOptions(p1, p2, false)), null, {
        points: clonePoints([p1, p2]),
        style: this._buildStyle()
      });
    }
  };
  BoxTool.prototype._handleMove = function (param) {
    if (!this._drawing || !this._preview || this._points.length !== 1) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    if (typeof this._options.updatePositionPreview === 'function') {
      this._options.updatePositionPreview(this._preview, this._points[0], point);
      return;
    }
    this._preview.updatePoints(this._points[0], point);
    this._preview._options.label = this._buildLabel(this._points[0], point);
    this._preview.requestUpdate();
  };
  BoxTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
      this._chart.unsubscribeCrosshairMove(this._handleMove);
    }
  };

  function LabelTool(kind, chart, series, manager, options) {
    BaseTool.call(this, kind, chart, series, manager);
    this._options = options || {};
    this._handleClick = this._handleClick.bind(this);
    this._usesNativeChartInput = !manager.shouldUseDirectTouchInput();
    if (this._usesNativeChartInput) {
      this._chart.subscribeClick(this._handleClick);
    }
  }

  LabelTool.prototype = Object.create(BaseTool.prototype);
  LabelTool.prototype.constructor = LabelTool;
  LabelTool.prototype._buildStyle = function () {
    return {
      color: this._options.textColor,
      backgroundColor: this._options.backgroundColor,
      textColor: this._options.textColor,
      anchorColor: this._options.anchorColor,
      anchorLineColor: this._options.anchorColor,
      fontSize: this._options.fontSize || 11,
      opacity: isFiniteNumber(this._options.opacity) ? this._options.opacity : 1
    };
  };
  LabelTool.prototype._handleClick = function (param) {
    if (!this._drawing) return;
    var point = this._resolvePoint(param);
    if (!point) return;
    this._completeDrawing(createPointLabelPrimitive(point, {
      text: this._options.text,
      backgroundColor: this._options.backgroundColor,
      textColor: this._options.textColor,
      anchorColor: this._options.anchorColor,
      opacity: isFiniteNumber(this._options.opacity) ? this._options.opacity : 1,
      fontSize: this._options.fontSize || 11
    }), null, {
      points: clonePoints([point]),
      text: this._options.text,
      style: this._buildStyle()
    });
  };
  LabelTool.prototype.remove = function () {
    this.stopDrawing();
    if (this._usesNativeChartInput) {
      this._chart.unsubscribeClick(this._handleClick);
    }
  };

  ${ENHANCED_DRAWING_TOOLS_RUNTIME_JS}

  function AdvancedDrawingToolsManager(chart, series) {
    this._chart = chart;
    this._series = series;
    this._activeTool = 'none';
    this._hidden = false;
    this._locked = false;
    this._sticky = false;
    // Chart Preferences -> "Show object descriptions". When false, drawing
    // price/text labels stay off on both iOS and Android.
    this._showObjectDescriptions = true;
    this._crosshairLocked = false;
    this._crosshairVisible = false;
    // True once a touch gesture has ever had >=2 fingers down (a pinch/zoom).
    // Stays true until every finger lifts, so the whole gesture is treated as a
    // zoom and never shows/locks the crosshair -- even though a real pinch puts
    // one finger down a frame before the second.
    this._gestureHadMultitouch = false;
    // Time-based suppression window. Lightweight-charts drives the crosshair via
    // its own subscribeCrosshairMove/subscribeClick events, and its trailing
    // click fires on touchend AFTER our touch handlers have already cleared
    // _gestureHadMultitouch. A short window that outlives the gesture keeps the
    // pinch from showing/locking the crosshair through that path too.
    this._multiTouchSuppressUntil = 0;
    // Tracks whether the active drawing tool acted on the first finger of the
    // current gesture, plus the drawings count before it did, so a pinch that
    // follows can roll back anything that first finger started/committed.
    this._gestureToolActed = false;
    this._gestureDrawingBaseline = 0;
    this._gestureUndoDepthBaseline = 0;
    this._gestureRedoDepthBaseline = 0;
    this._crosshairRaf = 0;
    this._crosshairConfig = {
      symbol: '',
      timeframe: '',
      lineColor: 'rgba(148, 163, 184, 0.68)',
      labelBackground: 'rgba(15, 23, 42, 0.96)',
      labelText: '#FFFFFF',
      tooltipBackground: 'rgba(15, 23, 42, 0.94)',
      tooltipBorder: 'rgba(148, 163, 184, 0.28)',
      tooltipText: '#E5E7EB',
      tooltipMuted: '#94A3B8',
      upColor: '#2962FF',
      downColor: '#EF5350',
      areaSeriesInspector: false,
      pointSize: null,
      snapEnabled: false,
      snapType: 'ohlc-nearest',
      snapThresholdPx: 18
    };
    this._lastCrosshairParam = null;
    this._lastCrosshairState = null;
    this._pendingCrosshairState = null;
    this._areaInspectorSeedPending = false;
    this._regularCrosshairSeedPending = false;
    this._crosshairRulerAnchor = null;
    this._regularCrosshairGestureOrigin = null;
    this._lastNotifiedCrosshairSignature = '';
    this._ignoreCrosshairClickUntil = 0;
    this._drawingCounter = {};
    this._records = [];
    this._undoSnapshots = [];
    this._redoSnapshots = [];
    this._undoSnapshotBytes = 0;
    this._redoSnapshotBytes = 0;
    this._historyRestoreInProgress = false;
    this._chartHost = null;
    this._cachedHostRect = null;
    this._cachedHostRectHost = null;
    this._cachedHostRectAt = 0;
    this._seriesDataCache = null;
    this._hoverHitTestRaf = 0;
    this._hoverHitTestPoint = null;
    this._lastDrawingBadgesSig = '';
    this._activeTouchId = null;
    this._activePointerTouches = {};
    this._activePointerTouchCount = 0;
    this._singlePointerTouch = null;
    this._singlePointerTouchArray = [null];
    this._emptyTouchArray = [];
    this._changedTouchArray = [null];
    this._capturedPointerId = null;
    this._lastTouchParam = null;
    this._touchGestureMode = 'idle';
    this._browseTapRecordId = null;
    this._touchDidMove = false;
    this._touchStartX = 0;
    this._touchStartY = 0;
    this._lastTextEditTap = null;
    this._lastDrawingTap = null;
    this._lastEmptyChartTap = null;
    this._selectedRecordId = null;
    this._hoveredRecordId = null;
    this._drawingBadgesOverlay = null;
    this._drawingBadgeElements = {};
    this._drawingBadgesRangeHandler = null;
    this._drawingBadgesRaf = 0;
    this._drawingBadgesSettleTimer = 0;
    this._cachedHostSize = null;
    this._lineEditState = null;
    this._lineEditPendingFrame = 0;
    this._lineEditPendingPoints = null;
    this._textEditState = null;
    this._snapBypassActive = false;
    this._crosshairOverlay = null;
    this._handlePointerStart = this._handlePointerStart.bind(this);
    this._handlePointerMove = this._handlePointerMove.bind(this);
    this._handlePointerEnd = this._handlePointerEnd.bind(this);
    this._handlePointerCancel = this._handlePointerCancel.bind(this);
    this._handlePointerTouchGuard = this._handlePointerTouchGuard.bind(this);
    this._handlePointerTouchCancelFallback = this._handlePointerTouchCancelFallback.bind(this);
    this._handleWindowLifecycleReset = this._handleWindowLifecycleReset.bind(this);
    this._handleVisibilityReset = this._handleVisibilityReset.bind(this);
    this._handleTouchStart = this._handleTouchStart.bind(this);
    this._handleTouchMove = this._handleTouchMove.bind(this);
    this._handleTouchEnd = this._handleTouchEnd.bind(this);
    this._handleTouchCancel = this._handleTouchCancel.bind(this);
    this._handleHostDoubleClick = this._handleHostDoubleClick.bind(this);
    this._handleTextEditDocumentPointer = this._handleTextEditDocumentPointer.bind(this);
    this._handleCrosshairMove = this._handleCrosshairMove.bind(this);
    this._handleCrosshairClick = this._handleCrosshairClick.bind(this);
    this._handleKeyDown = this._handleKeyDown.bind(this);
    this._handleKeyUp = this._handleKeyUp.bind(this);
    this._tools = {};
    ENHANCED_DRAWING_TOOL_SPECS.forEach(function (spec) {
      if (!spec || !spec.kind || typeof spec.createTool !== 'function') return;
      var tool = spec.createTool(chart, series, this);
      if (
        tool &&
        typeof tool.startDrawing === 'function' &&
        typeof tool.stopDrawing === 'function' &&
        typeof tool.remove === 'function'
      ) {
        this._tools[spec.kind] = tool;
      }
    }, this);
    try {
      if (this._chart && typeof this._chart.subscribeCrosshairMove === 'function') {
        this._chart.subscribeCrosshairMove(this._handleCrosshairMove);
      }
    } catch (_subscribeMoveError) {}
    try {
      if (this._chart && typeof this._chart.subscribeClick === 'function') {
        this._chart.subscribeClick(this._handleCrosshairClick);
      }
    } catch (_subscribeClickError) {}
    try {
      if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
        document.addEventListener('keydown', this._handleKeyDown, true);
        document.addEventListener('keyup', this._handleKeyUp, true);
      }
    } catch (_keyError) {}
    try {
      if (this._chart && typeof this._chart.timeScale === 'function') {
        var badgeTimeScale = this._chart.timeScale();
        if (badgeTimeScale && typeof badgeTimeScale.subscribeVisibleLogicalRangeChange === 'function') {
          var badgeManager = this;
          this._drawingBadgesRangeHandler = function () { badgeManager._scheduleDrawingBadgesRefresh(); };
          badgeTimeScale.subscribeVisibleLogicalRangeChange(this._drawingBadgesRangeHandler);
        }
      }
    } catch (_badgeSubscribeError) {}
    this._bindTouchBridge();
    this._emitDrawingsChanged();
    this._applyChartInteractionMode();
  }

  AdvancedDrawingToolsManager.prototype._stopAllTools = function () {
    Object.keys(this._tools).forEach(function (key) {
      var tool = this._tools[key];
      if (tool && typeof tool.stopDrawing === 'function') {
        tool.stopDrawing();
      }
    }, this);
  };

  AdvancedDrawingToolsManager.prototype._isDrawingToolActive = function () {
    var tool = this._tools[this._activeTool];
    return !this._locked && !!tool && (typeof tool.isDrawing !== 'function' || tool.isDrawing());
  };

  AdvancedDrawingToolsManager.prototype.shouldUseDirectTouchInput = function () {
    return hasTouchSupport();
  };

  AdvancedDrawingToolsManager.prototype._isRegularCrosshairInspector = function () {
    return this._activeTool === 'crosshair' && this._crosshairConfig.areaSeriesInspector !== true;
  };

  // A pinch/zoom is in progress, or just ended within the suppression window.
  AdvancedDrawingToolsManager.prototype._isPinchActive = function () {
    return this._gestureHadMultitouch || Date.now() < this._multiTouchSuppressUntil;
  };

  // Mark the current gesture as a pinch and (re)arm the trailing suppression
  // window so the lightweight-charts crosshair/click events fired on touchend
  // are ignored too.
  AdvancedDrawingToolsManager.prototype._markPinch = function () {
    this._gestureHadMultitouch = true;
    this._multiTouchSuppressUntil = Date.now() + 450;
    this._activeTouchId = null;
    this._touchDidMove = false;
    this._regularCrosshairGestureOrigin = null;
    this._rollbackPinchStartedDrawing();
  };

  // Undo anything the first finger of a now-confirmed pinch started on the active
  // drawing tool: an uncommitted in-progress preview (2-point tools) and/or a
  // drawing the first tap committed (single-tap tools like Level/Label). Runs
  // only when that first finger actually acted, so normal single-finger drawing
  // is untouched.
  AdvancedDrawingToolsManager.prototype._rollbackPinchStartedDrawing = function () {
    if (!this._gestureToolActed) {
      return;
    }
    this._gestureToolActed = false;
    var activeTool = this._tools[this._activeTool];
    if (activeTool && activeTool._drawing) {
      if (typeof activeTool._resetDrawingSession === 'function') {
        try { activeTool._resetDrawingSession(); } catch (_resetErr) {}
      } else if (typeof activeTool.stopDrawing === 'function' && typeof activeTool.startDrawing === 'function') {
        try { activeTool.stopDrawing(); activeTool.startDrawing(); } catch (_restartErr) {}
      }
    }
    if (typeof this._gestureDrawingBaseline === 'number') {
      var removed = false;
      while (this._records.length > this._gestureDrawingBaseline) {
        var rec = this._records.pop();
        try { this._detachRecord(rec); } catch (_detachErr) {}
        if (rec && this._selectedRecordId === rec.id) {
          this._selectedRecordId = null;
        }
        removed = true;
      }
      if (removed) {
        if (
          typeof this._gestureUndoDepthBaseline === 'number' &&
          Array.isArray(this._undoSnapshots) &&
          this._undoSnapshots.length > this._gestureUndoDepthBaseline
        ) {
          this._undoSnapshots.length = this._gestureUndoDepthBaseline;
        }
        if (
          typeof this._gestureRedoDepthBaseline === 'number' &&
          Array.isArray(this._redoSnapshots) &&
          this._redoSnapshots.length > this._gestureRedoDepthBaseline
        ) {
          this._redoSnapshots.length = this._gestureRedoDepthBaseline;
        }
        this._emitDrawingsChanged();
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._bindTouchBridge = function () {
    if (typeof document === 'undefined') {
      return;
    }

    var host = document.getElementById('chart');
    if (!host || host === this._chartHost) {
      return;
    }

    this._unbindTouchBridge();
    this._chartHost = host;
    host.addEventListener('dblclick', this._handleHostDoubleClick, true);
    if (this.shouldUseDirectTouchInput()) {
      if (this._supportsPointerTouchBridge()) {
        host.addEventListener('pointerdown', this._handlePointerStart, { capture: true, passive: false });
        host.addEventListener('pointermove', this._handlePointerMove, { capture: true, passive: false });
        host.addEventListener('pointerup', this._handlePointerEnd, { capture: true, passive: false });
        host.addEventListener('pointercancel', this._handlePointerCancel, { capture: true, passive: false });
        // iOS WKWebView (all iPhones & iPads): preventDefault on PointerEvents does NOT stop
        // WebKit's native scroll/callout recognizers or Lightweight Charts' canvas touch handlers.
        // Suppress raw single-finger touchstart/touchmove ONLY while drawing or drag-editing.
        host.addEventListener('touchstart', this._handlePointerTouchGuard, { capture: true, passive: false });
        host.addEventListener('touchmove', this._handlePointerTouchGuard, { capture: true, passive: false });
        // iOS WKWebView can emit touchcancel without a matching pointercancel;
        // reset stranded pointer-touch bookkeeping passively without consuming it.
        host.addEventListener('touchcancel', this._handlePointerTouchCancelFallback, { capture: true, passive: true });
      } else {
        host.addEventListener('touchstart', this._handleTouchStart, { capture: true, passive: false });
        host.addEventListener('touchmove', this._handleTouchMove, { capture: true, passive: false });
        host.addEventListener('touchend', this._handleTouchEnd, { capture: true, passive: false });
        host.addEventListener('touchcancel', this._handleTouchCancel, { capture: true, passive: false });
      }
      try {
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('blur', this._handleWindowLifecycleReset);
          window.addEventListener('pagehide', this._handleWindowLifecycleReset);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', this._handleVisibilityReset);
        }
      } catch (_lifecycleBindError) {}
    }
  };

  AdvancedDrawingToolsManager.prototype._resetPointerTouchState = function () {
    if (this._lineEditState) {
      try { this._endLineEdit(false); } catch (_endEditErr) {}
    }
    this._releaseCapturedPointer();
    this._activeTouchId = null;
    this._activePointerTouches = {};
    this._activePointerTouchCount = 0;
    this._singlePointerTouch = null;
    this._capturedPointerId = null;
    this._gestureHadMultitouch = false;
    this._touchGestureMode = 'idle';
    this._browseTapRecordId = null;
    this._touchDidMove = false;
  };

  AdvancedDrawingToolsManager.prototype._handleWindowLifecycleReset = function () {
    this._resetPointerTouchState();
  };

  AdvancedDrawingToolsManager.prototype._handleVisibilityReset = function () {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      return;
    }
    this._resetPointerTouchState();
  };

  AdvancedDrawingToolsManager.prototype._unbindTouchBridge = function () {
    if (!this._chartHost) {
      return;
    }

    this._releaseCapturedPointer();
    this._chartHost.removeEventListener('dblclick', this._handleHostDoubleClick, true);
    this._chartHost.removeEventListener('pointerdown', this._handlePointerStart, true);
    this._chartHost.removeEventListener('pointermove', this._handlePointerMove, true);
    this._chartHost.removeEventListener('pointerup', this._handlePointerEnd, true);
    this._chartHost.removeEventListener('pointercancel', this._handlePointerCancel, true);
    this._chartHost.removeEventListener('touchstart', this._handlePointerTouchGuard, true);
    this._chartHost.removeEventListener('touchmove', this._handlePointerTouchGuard, true);
    this._chartHost.removeEventListener('touchcancel', this._handlePointerTouchCancelFallback, true);
    this._chartHost.removeEventListener('touchstart', this._handleTouchStart, true);
    this._chartHost.removeEventListener('touchmove', this._handleTouchMove, true);
    this._chartHost.removeEventListener('touchend', this._handleTouchEnd, true);
    this._chartHost.removeEventListener('touchcancel', this._handleTouchCancel, true);
    try {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('blur', this._handleWindowLifecycleReset);
        window.removeEventListener('pagehide', this._handleWindowLifecycleReset);
      }
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', this._handleVisibilityReset);
      }
    } catch (_lifecycleUnbindError) {}

    try {
      this._chartHost.style.touchAction = '';
      this._chartHost.style.userSelect = '';
      this._chartHost.style.webkitUserSelect = '';
      this._chartHost.style.webkitTouchCallout = '';
    } catch (_error) {}

    this._chartHost = null;
    this._cachedHostRect = null;
    this._cachedHostRectHost = null;
    this._cachedHostRectAt = 0;
    this._seriesDataCache = null;
    this._cancelHoverHitTest();
    this._activeTouchId = null;
    this._activePointerTouches = {};
    this._activePointerTouchCount = 0;
    this._singlePointerTouch = null;
    this._capturedPointerId = null;
    this._lastTouchParam = null;
    this._touchGestureMode = 'idle';
    this._browseTapRecordId = null;
    this._touchDidMove = false;
    this._cachedHostSize = null;
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
  };

  AdvancedDrawingToolsManager.prototype._applyElementStyles = function (element, styles) {
    if (!element || !element.style || !styles) {
      return;
    }

    Object.keys(styles).forEach(function (key) {
      element.style[key] = styles[key];
    });
  };

  AdvancedDrawingToolsManager.prototype._ensureCrosshairOverlay = function () {
    if (!this._chartHost) {
      this._bindTouchBridge();
    }
    if (!this._chartHost && typeof document !== 'undefined') {
      try {
        this._chartHost = document.getElementById('chart');
      } catch (_hostError) {
        this._chartHost = null;
      }
    }
    if (!this._chartHost || typeof document === 'undefined') {
      return null;
    }
    if (this._crosshairOverlay && this._crosshairOverlay.root) {
      return this._crosshairOverlay;
    }

    var root = document.createElement('div');
    var vertical = document.createElement('div');
    var horizontal = document.createElement('div');
    var priceLabel = document.createElement('div');
    var timeLabel = document.createElement('div');
    var center = document.createElement('div');
    var tooltip = document.createElement('div');
    var lockBadge = document.createElement('div');
    var rulerRectangle = document.createElement('div');
    var rulerAnchor = document.createElement('div');
    var rulerPriceLabel = document.createElement('div');
    var rulerTimeLabel = document.createElement('div');
    var rulerLabel = document.createElement('div');
    var rulerVertical = document.createElement('div');
    var rulerHorizontal = document.createElement('div');
    var centerArms = [];

    root.setAttribute('data-rtx5-crosshair-overlay', 'true');
    this._applyElementStyles(root, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      overflow: 'hidden',
      display: 'none',
      zIndex: '45'
    });
    this._applyElementStyles(vertical, {
      position: 'absolute',
      top: '0',
      width: '0',
      height: '0',
      borderLeft: '1px dashed rgba(148, 163, 184, 0.68)'
    });
    this._applyElementStyles(horizontal, {
      position: 'absolute',
      left: '0',
      height: '0',
      width: '0',
      borderTop: '1px dashed rgba(148, 163, 184, 0.68)'
    });
    this._applyElementStyles(priceLabel, {
      position: 'absolute',
      right: '0',
      minWidth: '60px',
      padding: '3px 7px',
      borderRadius: '4px',
      background: 'rgba(15, 23, 42, 0.96)',
      color: '#FFFFFF',
      font: '700 11px Arial, sans-serif',
      lineHeight: '14px',
      textAlign: 'center',
      whiteSpace: 'nowrap',
      boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
      transform: 'translateY(-50%)'
    });
    this._applyElementStyles(timeLabel, {
      position: 'absolute',
      top: '0',
      padding: '3px 8px',
      borderRadius: '4px',
      background: 'rgba(15, 23, 42, 0.96)',
      color: '#FFFFFF',
      font: '700 11px Arial, sans-serif',
      lineHeight: '14px',
      whiteSpace: 'nowrap',
      boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
      transform: 'translateX(-50%)'
    });
    this._applyElementStyles(center, {
      position: 'absolute',
      width: '6px',
      height: '6px',
      marginLeft: '-3px',
      marginTop: '-3px',
      borderRadius: '999px',
      border: '1px solid rgba(148, 163, 184, 0.9)',
      background: 'rgba(255, 255, 255, 0.92)'
    });
    [
      { left: '10.4px', top: '0', width: '1.2px', height: '8px' },
      { left: '10.4px', top: '14px', width: '1.2px', height: '8px' },
      { left: '0', top: '10.4px', width: '8px', height: '1.2px' },
      { left: '14px', top: '10.4px', width: '8px', height: '1.2px' }
    ].forEach(function (geometry) {
      var arm = document.createElement('div');
      this._applyElementStyles(arm, Object.assign({
        position: 'absolute', display: 'none', background: '#2962FF'
      }, geometry));
      center.appendChild(arm);
      centerArms.push(arm);
    }, this);
    this._applyElementStyles(tooltip, {
      position: 'absolute',
      minWidth: '148px',
      maxWidth: '190px',
      padding: '8px 9px',
      borderRadius: '6px',
      border: '1px solid rgba(148, 163, 184, 0.28)',
      background: 'rgba(15, 23, 42, 0.94)',
      color: '#E5E7EB',
      font: '600 11px Arial, sans-serif',
      lineHeight: '15px',
      boxShadow: '0 8px 22px rgba(0, 0, 0, 0.28)',
      whiteSpace: 'normal'
    });
    this._applyElementStyles(lockBadge, {
      position: 'absolute',
      display: 'none',
      padding: '2px 5px',
      borderRadius: '999px',
      background: 'rgba(37, 99, 235, 0.95)',
      color: '#FFFFFF',
      font: '700 9px Arial, sans-serif',
      lineHeight: '11px',
      letterSpacing: '0'
    });
    this._applyElementStyles(rulerRectangle, {
      position: 'absolute',
      display: 'none',
      boxSizing: 'border-box',
      border: '0',
      background: 'rgba(0, 122, 204, 0.20)',
      zIndex: '0'
    });
    this._applyElementStyles(rulerAnchor, {
      position: 'absolute',
      display: 'none',
      width: '8px',
      height: '8px',
      marginLeft: '-4px',
      marginTop: '-4px',
      boxSizing: 'border-box',
      border: '1.5px solid #D3D3D3',
      borderRadius: '999px',
      background: 'transparent',
      zIndex: '2'
    });
    this._applyElementStyles(rulerPriceLabel, {
      position: 'absolute',
      display: 'none',
      right: '0',
      minWidth: '60px',
      padding: '3px 7px',
      borderRadius: '4px',
      font: '700 11px Arial, sans-serif',
      lineHeight: '14px',
      textAlign: 'center',
      whiteSpace: 'nowrap',
      transform: 'translateY(-50%)',
      zIndex: '2'
    });
    this._applyElementStyles(rulerTimeLabel, {
      position: 'absolute',
      display: 'none',
      padding: '3px 8px',
      borderRadius: '4px',
      font: '700 11px Arial, sans-serif',
      lineHeight: '14px',
      whiteSpace: 'nowrap',
      transform: 'translateX(-50%)',
      zIndex: '2'
    });
    this._applyElementStyles(rulerLabel, {
      position: 'absolute',
      display: 'none',
      font: '400 13px Arial, sans-serif',
      lineHeight: '15px',
      padding: '1px 3px',
      background: '#D3D3D3',
      color: '#000000',
      textAlign: 'left',
      whiteSpace: 'pre',
      zIndex: '2'
    });
    this._applyElementStyles(rulerVertical, {
      position: 'absolute', display: 'none', top: '0', width: '0',
      borderLeft: '1px dashed #D3D3D3'
    });
    this._applyElementStyles(rulerHorizontal, {
      position: 'absolute', display: 'none', left: '0', height: '0',
      borderTop: '1px dashed #D3D3D3'
    });

    root.appendChild(vertical);
    root.appendChild(horizontal);
    root.appendChild(priceLabel);
    root.appendChild(timeLabel);
    root.appendChild(center);
    root.appendChild(tooltip);
    root.appendChild(lockBadge);
    root.appendChild(rulerRectangle);
    root.appendChild(rulerAnchor);
    root.appendChild(rulerPriceLabel);
    root.appendChild(rulerTimeLabel);
    root.appendChild(rulerLabel);
    root.appendChild(rulerVertical);
    root.appendChild(rulerHorizontal);
    this._chartHost.appendChild(root);
    this._crosshairOverlay = {
      root: root,
      vertical: vertical,
      horizontal: horizontal,
      priceLabel: priceLabel,
      timeLabel: timeLabel,
      center: center,
      centerArms: centerArms,
      tooltip: tooltip,
      tooltipDom: null,
      tooltipActiveMode: '',
      lastTooltipSig: '',
      cachedTooltipWidth: 0,
      cachedTooltipHeight: 0,
      lastTimeLabelSig: '',
      cachedTimeLabelWidth: 0,
      lastRulerTimeSig: '',
      cachedRulerTimeWidth: 0,
      lastRulerLabelText: '',
      cachedRulerLabelWidth: 0,
      cachedRulerLabelHeight: 0,
      lockBadge: lockBadge,
      rulerRectangle: rulerRectangle,
      rulerAnchor: rulerAnchor,
      rulerPriceLabel: rulerPriceLabel,
      rulerTimeLabel: rulerTimeLabel,
      rulerLabel: rulerLabel,
      rulerVertical: rulerVertical,
      rulerHorizontal: rulerHorizontal
    };

    return this._crosshairOverlay;
  };

  AdvancedDrawingToolsManager.prototype._hideCrosshairOverlay = function () {
    this._crosshairVisible = false;
    this._lastCrosshairParam = null;
    // A render queued before a toolbar toggle or drawing replay must not
    // resurrect the old cursor on the next animation frame.
    this._pendingCrosshairState = null;
    this._regularCrosshairSeedPending = false;
    this._crosshairRulerAnchor = null;
    this._regularCrosshairGestureOrigin = null;
    if (this._crosshairOverlay && this._crosshairOverlay.root) {
      this._crosshairOverlay.root.style.display = 'none';
    }
    this._notifyCrosshairCandle(null);
  };

  AdvancedDrawingToolsManager.prototype._destroyCrosshairOverlay = function () {
    this._cancelHoverHitTest();
    if (this._crosshairRaf) {
      try {
        var cancelRaf = (typeof window !== 'undefined' && window.cancelAnimationFrame) || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);
        if (cancelRaf) cancelRaf(this._crosshairRaf);
      } catch (_cancelError) {}
      this._crosshairRaf = 0;
    }
    if (this._crosshairOverlay && this._crosshairOverlay.root && this._crosshairOverlay.root.parentNode) {
      try { this._crosshairOverlay.root.parentNode.removeChild(this._crosshairOverlay.root); } catch (_error) {}
    }
    this._crosshairOverlay = null;
    this._crosshairVisible = false;
    this._lastCrosshairParam = null;
    this._lastCrosshairState = null;
    this._pendingCrosshairState = null;
    this._regularCrosshairSeedPending = false;
    this._crosshairRulerAnchor = null;
    this._regularCrosshairGestureOrigin = null;
    this._notifyCrosshairCandle(null);
  };

  AdvancedDrawingToolsManager.prototype._getHostBoundingClientRectCached = function () {
    if (!this._chartHost || typeof this._chartHost.getBoundingClientRect !== 'function') {
      return null;
    }
    var now = Date.now();
    if (
      this._cachedHostRect &&
      this._cachedHostRectHost === this._chartHost &&
      (now - this._cachedHostRectAt) < 250
    ) {
      return this._cachedHostRect;
    }
    try {
      var rect = this._chartHost.getBoundingClientRect();
      if (rect && isFiniteNumber(rect.width) && isFiniteNumber(rect.height)) {
        this._cachedHostRect = rect;
        this._cachedHostRectHost = this._chartHost;
        this._cachedHostRectAt = now;
        return rect;
      }
      return rect;
    } catch (_rectError) {
      return null;
    }
  };

  AdvancedDrawingToolsManager.prototype._getCachedSeriesDataInfo = function () {
    var now = Date.now();
    var cached = this._seriesDataCache;
    if (cached && cached.length > 0 && (now - cached.cachedAt) < 250) {
      return cached;
    }
    var data = getSeriesData(this._series);
    if (!Array.isArray(data) || data.length === 0) {
      this._seriesDataCache = null;
      return { data: [], length: 0, lastBar: null, cachedAt: now };
    }
    var next = {
      data: data,
      length: data.length,
      lastBar: data[data.length - 1] || null,
      cachedAt: now
    };
    this._seriesDataCache = next;
    return next;
  };

  AdvancedDrawingToolsManager.prototype._getCrosshairMetrics = function () {
    var width = 0;
    var height = 0;
    try {
      var rect = this._getHostBoundingClientRectCached();
      width = rect && isFiniteNumber(rect.width) ? rect.width : 0;
      height = rect && isFiniteNumber(rect.height) ? rect.height : 0;
    } catch (_rectError) {}
    if (!(width > 0)) {
      width = this._chartHost && isFiniteNumber(this._chartHost.clientWidth) ? this._chartHost.clientWidth : 0;
    }
    if (!(height > 0)) {
      height = this._chartHost && isFiniteNumber(this._chartHost.clientHeight) ? this._chartHost.clientHeight : 0;
    }

    var rightAxisWidth = 64;
    var timeAxisHeight = 24;
    try {
      var rightPriceScale = this._chart && typeof this._chart.priceScale === 'function' ? this._chart.priceScale('right') : null;
      if (rightPriceScale && typeof rightPriceScale.width === 'function') {
        var measuredRightAxis = rightPriceScale.width();
        if (isFiniteNumber(measuredRightAxis) && measuredRightAxis >= 0) {
          rightAxisWidth = Math.max(48, measuredRightAxis);
        }
      }
    } catch (_rightAxisError) {}
    try {
      var timeScale = this._chart && typeof this._chart.timeScale === 'function' ? this._chart.timeScale() : null;
      if (timeScale && typeof timeScale.height === 'function') {
        var measuredTimeAxis = timeScale.height();
        if (isFiniteNumber(measuredTimeAxis) && measuredTimeAxis >= 0) {
          timeAxisHeight = Math.max(18, measuredTimeAxis);
        }
      }
    } catch (_timeAxisError) {}

    var paneWidth = Math.max(1, width - rightAxisWidth);
    var paneHeight = Math.max(1, height - timeAxisHeight);
    try {
      var paneSize = this._chart && typeof this._chart.paneSize === 'function' ? this._chart.paneSize(0) : null;
      if (paneSize && isFiniteNumber(paneSize.width) && paneSize.width > 0) {
        paneWidth = Math.min(width, paneSize.width);
      }
      if (paneSize && isFiniteNumber(paneSize.height) && paneSize.height > 0) {
        paneHeight = Math.min(height, paneSize.height);
      }
    } catch (_paneError) {}

    return {
      width: Math.max(1, width),
      height: Math.max(1, height),
      paneWidth: Math.max(1, paneWidth),
      paneHeight: Math.max(1, paneHeight),
      rightAxisWidth: Math.max(0, rightAxisWidth),
      timeAxisHeight: Math.max(0, timeAxisHeight)
    };
  };

  AdvancedDrawingToolsManager.prototype._resolveNearestCandle = function (time, x) {
    var seriesInfo = this._getCachedSeriesDataInfo();
    var data = seriesInfo.data;
    if (!Array.isArray(data) || seriesInfo.length === 0) {
      return { candle: null, index: null };
    }

    var index = null;
    var timeScale = this._chart && typeof this._chart.timeScale === 'function' ? this._chart.timeScale() : null;
    try {
      if (timeScale && typeof timeScale.coordinateToLogical === 'function' && isFiniteNumber(x)) {
        var logical = timeScale.coordinateToLogical(x);
        if (isFiniteNumber(logical)) {
          var firstLogical = resolveTimeScaleIndex(timeScale, data[0].time, 0);
          var resolvedIndex = Math.round(logical - firstLogical);
          if (isFiniteNumber(resolvedIndex)) {
            index = Math.max(0, Math.min(data.length - 1, resolvedIndex));
          }
        }
      }
    } catch (_logicalError) {}

    if (index === null) {
      var targetComparable = timeToComparableValue(time);
      var bestDistance = Number.POSITIVE_INFINITY;
      for (var i = 0; i < data.length; i += 1) {
        var candidateComparable = timeToComparableValue(data[i] && data[i].time);
        if (targetComparable === null || candidateComparable === null) {
          continue;
        }
        var distance = Math.abs(candidateComparable - targetComparable);
        if (distance < bestDistance) {
          bestDistance = distance;
          index = i;
        }
      }
    }

    if (index === null) {
      index = Math.max(0, Math.min(data.length - 1, Math.round(data.length - 1)));
    }

    var resolvedCandle = data[index] || null;
    if (
      resolvedCandle &&
      typeof window !== 'undefined' &&
      typeof window.__rtx5GetRawSeriesCandleByTime === 'function'
    ) {
      try {
        var rawCandle = window.__rtx5GetRawSeriesCandleByTime(resolvedCandle.time);
        if (rawCandle && typeof rawCandle === 'object') {
          resolvedCandle = Object.assign({}, rawCandle, resolvedCandle, {
            open: isFiniteNumber(resolvedCandle.open) ? resolvedCandle.open : rawCandle.open,
            high: isFiniteNumber(resolvedCandle.high) ? resolvedCandle.high : rawCandle.high,
            low: isFiniteNumber(resolvedCandle.low) ? resolvedCandle.low : rawCandle.low,
            close: isFiniteNumber(resolvedCandle.close) ? resolvedCandle.close : rawCandle.close,
            volume: isFiniteNumber(rawCandle.volume) ? rawCandle.volume : resolvedCandle.volume,
            tickVolume: isFiniteNumber(rawCandle.tickVolume) ? rawCandle.tickVolume : resolvedCandle.tickVolume,
            realVolume: isFiniteNumber(rawCandle.realVolume) ? rawCandle.realVolume : resolvedCandle.realVolume
          });
        }
      } catch (_rawLookupError) {}
    }

    return {
      candle: resolvedCandle,
      index: index
    };
  };

  AdvancedDrawingToolsManager.prototype._isSnapBypassActive = function () {
    return !!this._snapBypassActive;
  };

  AdvancedDrawingToolsManager.prototype._isMagnetSnapEnabled = function () {
    return (
      this._crosshairConfig &&
      this._crosshairConfig.snapEnabled === true &&
      this._crosshairConfig.snapType !== 'none' &&
      !this._isSnapBypassActive()
    );
  };

  AdvancedDrawingToolsManager.prototype._resolveNearestOhlcSnapPrice = function (candle, rawY) {
    if (!this._isMagnetSnapEnabled() || !candle || !this._series || !isFiniteNumber(rawY)) {
      return null;
    }

    var threshold = isFiniteNumber(this._crosshairConfig.snapThresholdPx)
      ? Math.max(0, this._crosshairConfig.snapThresholdPx)
      : 18;
    var candidates = [];
    ['open', 'high', 'low', 'close', 'value'].forEach(function (key) {
      var price = candle[key];
      if (!isFiniteNumber(price)) {
        return;
      }
      if (candidates.some(function (candidate) { return candidate.price === price; })) {
        return;
      }
      candidates.push({ key: key, price: price });
    });

    var best = null;
    candidates.forEach(function (candidate) {
      var y = null;
      try {
        y = typeof this._series.priceToCoordinate === 'function'
          ? this._series.priceToCoordinate(candidate.price)
          : null;
      } catch (_coordinateError) {
        y = null;
      }
      if (y === null || y === undefined || !isFinite(y)) {
        return;
      }
      var distance = Math.abs(y - rawY);
      if (distance <= threshold && (!best || distance < best.distance)) {
        best = { price: candidate.price, distance: distance };
      }
    }, this);

    return best ? best.price : null;
  };

  AdvancedDrawingToolsManager.prototype._resolveCrosshairPrice = function (rawPrice, candle, rawY) {
    var snapped = this._resolveNearestOhlcSnapPrice(candle, rawY);
    if (snapped !== null) {
      return snapped;
    }
    return rawPrice;
  };

  AdvancedDrawingToolsManager.prototype._resolveCrosshairState = function (param, options) {
    if (!param || !param.point || !this._series) {
      return null;
    }
    var metrics = this._getCrosshairMetrics();
    var regularCrosshairInspector = this._isRegularCrosshairInspector()
      && !(options && options.areaSeriesInspector === false);
    var inset = regularCrosshairInspector ? 2 : 0;
    var rawX = clampNumber(param.point.x, 0);
    var rawY = clampNumber(param.point.y, 0);
    if (metrics.paneWidth > 1) {
      rawX = Math.max(inset, Math.min(metrics.paneWidth - inset, rawX));
    }
    if (metrics.paneHeight > 1) {
      rawY = Math.max(inset, Math.min(metrics.paneHeight - inset, rawY));
    }

    var timeScale = this._chart && typeof this._chart.timeScale === 'function' ? this._chart.timeScale() : null;
    var x = rawX;
    if (regularCrosshairInspector && timeScale) {
      try {
        var pointerLogical = typeof timeScale.coordinateToLogical === 'function'
          ? timeScale.coordinateToLogical(rawX) : null;
        if (isFiniteNumber(pointerLogical) && typeof timeScale.logicalToCoordinate === 'function') {
          var snappedLogical = Math.round(pointerLogical);
          var firstVisible = timeScale.coordinateToLogical(inset);
          var lastVisible = timeScale.coordinateToLogical(metrics.paneWidth - inset);
          if (isFiniteNumber(firstVisible) && isFiniteNumber(lastVisible)
            && Math.ceil(firstVisible) <= Math.floor(lastVisible)) {
            snappedLogical = Math.max(Math.ceil(firstVisible), Math.min(Math.floor(lastVisible), snappedLogical));
          }
          var snappedX = timeScale.logicalToCoordinate(snappedLogical);
          if (isFiniteNumber(snappedX)) x = Math.max(0, Math.min(metrics.paneWidth, snappedX));
        }
      } catch (_inspectionSnapError) {}
    }
    var time = regularCrosshairInspector && timeScale
      ? resolveTimeFromCoordinate(timeScale, this._series, x)
      : param.time;
    if ((time === null || time === undefined) && timeScale) {
      time = resolveTimeFromCoordinate(timeScale, this._series, x);
    }
    if (time === null || time === undefined) {
      return null;
    }

    var price = typeof this._series.coordinateToPrice === 'function'
      ? this._series.coordinateToPrice(rawY)
      : null;
    if (price === null || price === undefined || !isFinite(price)) {
      return null;
    }

    var nearest = this._resolveNearestCandle(time, x);
    var candle = nearest.candle;
    var dataIndex = nearest.index;
    var areaSeriesInspector = !!(
      !(options && options.areaSeriesInspector === false) &&
      this._activeTool === 'crosshair' &&
      this._crosshairConfig.areaSeriesInspector === true &&
      candle &&
      isFiniteNumber(candle.value)
    );

    // Area points own both axes. The pointer only chooses the nearest point;
    // the inspector then sits exactly on that point instead of reporting an
    // invented price from the finger's vertical position.
    if (areaSeriesInspector) {
      time = candle.time;
      price = candle.value;
      var areaX = resolveCoordinateFromTime(this._chart, this._series, time);
      if (isFiniteNumber(areaX)) {
        x = Math.max(0, Math.min(metrics.paneWidth, areaX));
      }
    } else if (regularCrosshairInspector) {
      // The axis value is the inspected price. Ruler statistics use these
      // same digit-rounded values instead of an invisible sub-point price.
      price = Number(formatCrosshairCoordinatePrice(this._series, price));
    } else if (!(options && options.snap === false)) {
      price = this._resolveCrosshairPrice(price, candle, rawY);
    }

    var y = rawY;
    if (typeof this._series.priceToCoordinate === 'function') {
      var priceY = this._series.priceToCoordinate(price);
      if (priceY !== null && priceY !== undefined && isFinite(priceY)) {
        y = Math.max(0, Math.min(metrics.paneHeight, priceY));
      }
    }
    var logicalIndex = null;
    try {
      logicalIndex = timeScale && typeof timeScale.coordinateToLogical === 'function'
        ? timeScale.coordinateToLogical(x)
        : null;
    } catch (_crosshairLogicalError) {}

    return {
      visible: true,
      locked: this._crosshairLocked,
      rawX: rawX,
      rawY: rawY,
      x: x,
      y: y,
      metrics: metrics,
      time: time,
      price: price,
      timestamp: isFiniteNumber(time) ? time : undefined,
      paneId: 'main',
      priceLabel: formatCrosshairPrice(this._series, price),
      timeLabel: regularCrosshairInspector
        ? formatInspectionTime(time, this._crosshairConfig.timeframe)
        : formatCrosshairTime(time, this._crosshairConfig.timeframe),
      candle: candle,
      dataIndex: dataIndex,
      logicalIndex: isFiniteNumber(logicalIndex) ? logicalIndex : null,
      areaSeriesInspector: areaSeriesInspector
    };
  };

  AdvancedDrawingToolsManager.prototype._ensureTooltipDom = function (overlay) {
    if (overlay.tooltipDom) {
      return overlay.tooltipDom;
    }
    if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') {
      return null;
    }
    var areaBox = document.createElement('div');
    var areaPrice = document.createElement('div');
    this._applyElementStyles(areaPrice, {
      fontSize: '13px',
      fontWeight: '800',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap'
    });
    var areaTime = document.createElement('div');
    this._applyElementStyles(areaTime, {
      fontSize: '10px',
      fontWeight: '600',
      whiteSpace: 'nowrap'
    });
    areaBox.appendChild(areaPrice);
    areaBox.appendChild(areaTime);

    var ohlcBox = document.createElement('div');
    var headerRow = document.createElement('div');
    this._applyElementStyles(headerRow, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: '5px'
    });
    var headerTime = document.createElement('span');
    this._applyElementStyles(headerTime, { fontWeight: '700', marginRight: '10px' });
    var headerPct = document.createElement('span');
    this._applyElementStyles(headerPct, { fontWeight: '800' });
    headerRow.appendChild(headerTime);
    headerRow.appendChild(headerPct);
    ohlcBox.appendChild(headerRow);

    var rowDefs = ['O', 'H', 'L', 'C', 'Vol'];
    var rows = [];
    for (var i = 0; i < rowDefs.length; i += 1) {
      var rowEl = document.createElement('div');
      this._applyElementStyles(rowEl, { display: 'flex', justifyContent: 'space-between' });
      var keySpan = document.createElement('span');
      this._applyElementStyles(keySpan, { marginRight: '12px' });
      keySpan.textContent = rowDefs[i];
      var valSpan = document.createElement('span');
      this._applyElementStyles(valSpan, { fontVariantNumeric: 'tabular-nums' });
      rowEl.appendChild(keySpan);
      rowEl.appendChild(valSpan);
      ohlcBox.appendChild(rowEl);
      rows.push({ row: rowEl, keyEl: keySpan, valEl: valSpan });
    }

    var chgRow = document.createElement('div');
    this._applyElementStyles(chgRow, { display: 'flex', justifyContent: 'space-between', marginTop: '3px' });
    var chgKey = document.createElement('span');
    this._applyElementStyles(chgKey, { marginRight: '12px' });
    chgKey.textContent = 'Chg';
    var chgVal = document.createElement('span');
    this._applyElementStyles(chgVal, { fontVariantNumeric: 'tabular-nums' });
    chgRow.appendChild(chgKey);
    chgRow.appendChild(chgVal);
    ohlcBox.appendChild(chgRow);

    overlay.tooltipDom = {
      areaBox: areaBox,
      areaPrice: areaPrice,
      areaTime: areaTime,
      ohlcBox: ohlcBox,
      headerTime: headerTime,
      headerPct: headerPct,
      rows: rows,
      chgKey: chgKey,
      chgVal: chgVal
    };
    return overlay.tooltipDom;
  };

  AdvancedDrawingToolsManager.prototype._detachTooltipDom = function (overlay) {
    if (!overlay || !overlay.tooltip || !overlay.tooltipDom) return;
    var dom = overlay.tooltipDom;
    if (dom.areaBox && dom.areaBox.parentNode === overlay.tooltip) {
      try { overlay.tooltip.removeChild(dom.areaBox); } catch (_errA) {}
    }
    if (dom.ohlcBox && dom.ohlcBox.parentNode === overlay.tooltip) {
      try { overlay.tooltip.removeChild(dom.ohlcBox); } catch (_errB) {}
    }
    overlay.tooltipActiveMode = '';
  };

  AdvancedDrawingToolsManager.prototype._syncTooltipContent = function (overlay, state, regularCrosshairInspector) {
    if (!overlay || !overlay.tooltip) return false;
    if (regularCrosshairInspector || !state || !state.candle) {
      if (overlay.tooltipActiveMode !== '' || overlay.lastTooltipSig !== '') {
        this._detachTooltipDom(overlay);
        overlay.lastTooltipSig = '';
      }
      return false;
    }

    var dom = this._ensureTooltipDom(overlay);
    if (!dom) return false;
    var candle = state.candle;
    var mutedColor = this._crosshairConfig.tooltipMuted;
    if (state.areaSeriesInspector && isFiniteNumber(candle.value)) {
      var areaSig = 'area|' + state.priceLabel + '|' + state.timeLabel + '|' + mutedColor;
      if (areaSig === overlay.lastTooltipSig && overlay.tooltipActiveMode === 'area') {
        return false;
      }
      if (overlay.tooltipActiveMode !== 'area') {
        this._detachTooltipDom(overlay);
        overlay.tooltip.appendChild(dom.areaBox);
        overlay.tooltipActiveMode = 'area';
      }
      dom.areaPrice.textContent = state.priceLabel;
      dom.areaTime.style.color = mutedColor;
      dom.areaTime.textContent = state.timeLabel;
      overlay.lastTooltipSig = areaSig;
      return true;
    }

    var open = isFiniteNumber(candle.open) ? candle.open : (isFiniteNumber(candle.value) ? candle.value : state.price);
    var high = isFiniteNumber(candle.high) ? candle.high : open;
    var low = isFiniteNumber(candle.low) ? candle.low : open;
    var close = isFiniteNumber(candle.close) ? candle.close : (isFiniteNumber(candle.value) ? candle.value : open);
    var change = close - open;
    var changePct = open !== 0 ? (change / open) * 100 : 0;
    var changeColor = change >= 0 ? this._crosshairConfig.upColor : this._crosshairConfig.downColor;
    var openText = formatCrosshairPrice(this._series, open);
    var highText = formatCrosshairPrice(this._series, high);
    var lowText = formatCrosshairPrice(this._series, low);
    var closeText = formatCrosshairPrice(this._series, close);
    var displayVolume = resolveCrosshairDisplayVolume(candle, this._crosshairConfig);
    var volumeText = displayVolume !== null ? formatCrosshairVolume(displayVolume) : '';
    var pctText = formatCrosshairPercent(changePct);
    var chgText = formatDelta(change);
    var ohlcSig = 'ohlc|' + state.timeLabel + '|' + pctText + '|' + openText + '|' + highText + '|' + lowText + '|' + closeText + '|' + volumeText + '|' + chgText + '|' + changeColor + '|' + mutedColor;
    if (ohlcSig === overlay.lastTooltipSig && overlay.tooltipActiveMode === 'ohlc') {
      return false;
    }
    if (overlay.tooltipActiveMode !== 'ohlc') {
      this._detachTooltipDom(overlay);
      overlay.tooltip.appendChild(dom.ohlcBox);
      overlay.tooltipActiveMode = 'ohlc';
    }
    dom.headerTime.style.color = mutedColor;
    dom.headerTime.textContent = state.timeLabel;
    dom.headerPct.style.color = changeColor;
    dom.headerPct.textContent = pctText;
    var vals = [openText, highText, lowText, closeText, volumeText];
    for (var r = 0; r < dom.rows.length; r += 1) {
      dom.rows[r].keyEl.style.color = mutedColor;
      if (r === 4) {
        dom.rows[r].row.style.display = volumeText ? 'flex' : 'none';
      }
      dom.rows[r].valEl.textContent = vals[r];
    }
    dom.chgKey.style.color = mutedColor;
    dom.chgVal.style.color = changeColor;
    dom.chgVal.textContent = chgText;
    overlay.lastTooltipSig = ohlcSig;
    return true;
  };

  AdvancedDrawingToolsManager.prototype._notifyCrosshairCandle = function (state) {
    if (!state || !state.candle) {
      if (this._lastNotifiedCrosshairSignature !== '') {
        this._lastNotifiedCrosshairSignature = '';
        safeNotify('CHART_CROSSHAIR_CANDLE', { active: false });
      }
      return;
    }

    var candle = state.candle;
    var displayVolume = resolveCrosshairDisplayVolume(candle, this._crosshairConfig);
    var payloadCandle = {
      time: isFiniteNumber(candle.time) ? candle.time : null,
      open: isFiniteNumber(candle.open) ? candle.open : (isFiniteNumber(candle.value) ? candle.value : null),
      high: isFiniteNumber(candle.high) ? candle.high : (isFiniteNumber(candle.value) ? candle.value : null),
      low: isFiniteNumber(candle.low) ? candle.low : (isFiniteNumber(candle.value) ? candle.value : null),
      close: isFiniteNumber(candle.close) ? candle.close : (isFiniteNumber(candle.value) ? candle.value : null),
      volume: displayVolume !== null ? displayVolume : (isFiniteNumber(candle.volume) ? candle.volume : null)
    };
    if (isFiniteNumber(candle.tickVolume)) {
      payloadCandle.tickVolume = candle.tickVolume;
    }
    if (isFiniteNumber(candle.realVolume)) {
      payloadCandle.realVolume = candle.realVolume;
    }
    var signature = [
      state.dataIndex,
      payloadCandle.time,
      payloadCandle.open,
      payloadCandle.high,
      payloadCandle.low,
      payloadCandle.close,
      payloadCandle.volume,
      payloadCandle.tickVolume === undefined ? '' : payloadCandle.tickVolume,
      payloadCandle.realVolume === undefined ? '' : payloadCandle.realVolume,
      state.locked ? 'locked' : 'free'
    ].join('|');
    if (signature === this._lastNotifiedCrosshairSignature) {
      return;
    }
    this._lastNotifiedCrosshairSignature = signature;
    safeNotify('CHART_CROSSHAIR_CANDLE', {
      active: true,
      locked: !!state.locked,
      dataIndex: state.dataIndex,
      timeLabel: state.timeLabel,
      candle: payloadCandle
    });
  };

  AdvancedDrawingToolsManager.prototype._styleCrosshairAxisLabel = function (element, regularInspector, isTime) {
    element.style.background = regularInspector ? '#D3D3D3' : this._crosshairConfig.labelBackground;
    element.style.color = regularInspector ? '#000000' : this._crosshairConfig.labelText;
    element.style.font = regularInspector ? '400 13px Arial, sans-serif' : '700 11px Arial, sans-serif';
    element.style.lineHeight = regularInspector ? '15px' : '14px';
    element.style.padding = regularInspector ? '0 3px' : (isTime ? '3px 8px' : '3px 7px');
    element.style.borderRadius = regularInspector ? '0' : '4px';
    element.style.boxShadow = regularInspector ? 'none' : '0 2px 8px rgba(0, 0, 0, 0.25)';
    if (!isTime) element.style.minWidth = regularInspector ? '0' : '60px';
  };

  AdvancedDrawingToolsManager.prototype._styleCrosshairGuide = function (element, vertical, regularInspector, color, solid) {
    var ratio = 1;
    try {
      if (typeof window !== 'undefined') {
        var realRatio =
          isFiniteNumber(window.__rtx5RealDpr) && window.__rtx5RealDpr > 0
            ? window.__rtx5RealDpr
            : window.devicePixelRatio;
        if (isFiniteNumber(realRatio) && realRatio > 0) {
          ratio = realRatio;
        }
      }
    } catch (_guideRatioError) {}
    element.style.borderLeft = '0';
    element.style.borderTop = '0';
    element.style.marginLeft = '0';
    element.style.marginTop = '0';
    element.style.background = 'none';
    if (regularInspector) {
      var thickness = 2 / ratio;
      var dash = 12 / ratio;
      var period = 21 / ratio;
      element.style[vertical ? 'width' : 'height'] = thickness + 'px';
      element.style[vertical ? 'marginLeft' : 'marginTop'] = (-thickness / 2) + 'px';
      element.style.background = 'repeating-linear-gradient(to ' + (vertical ? 'bottom' : 'right')
        + ', ' + color + ' 0px, ' + color + ' ' + dash + 'px, transparent ' + dash + 'px, transparent ' + period + 'px)';
      return;
    }
    element.style[vertical ? 'width' : 'height'] = '0';
    element.style[vertical ? 'borderLeft' : 'borderTop'] = '1px ' + (solid ? 'solid ' : 'dashed ') + color;
  };

  AdvancedDrawingToolsManager.prototype._resolveCrosshairBackground = function () {
    var opaque = function (color) {
      if (typeof color !== 'string' || !color.trim() || /^(transparent|none)$/i.test(color.trim())) return null;
      var alpha = color.match(/^rgba\\([^,]+,[^,]+,[^,]+,\\s*([\\d.]+)\\s*\\)$/i);
      if (alpha && Number(alpha[1]) < 1) return null;
      if (/^#[0-9a-f]{8}$/i.test(color) && color.slice(-2).toLowerCase() !== 'ff') return null;
      return color;
    };
    try {
      var options = this._chart && typeof this._chart.options === 'function' ? this._chart.options() : null;
      var background = options && options.layout && options.layout.background;
      var chartColor = opaque(background && background.color);
      if (chartColor) return chartColor;
    } catch (_chartBackgroundError) {}
    try {
      var computed = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' && this._chartHost
        ? window.getComputedStyle(this._chartHost) : null;
      var hostColor = opaque(computed && computed.backgroundColor);
      if (hostColor) return hostColor;
    } catch (_hostBackgroundError) {}
    return '#000000';
  };

  AdvancedDrawingToolsManager.prototype._renderCrosshairOverlay = function (state) {
    var overlay = this._ensureCrosshairOverlay();
    if (!overlay || !state) {
      return;
    }

    var metrics = state.metrics;
    var areaSeriesInspector = state.areaSeriesInspector === true;
    var regularCrosshairInspector = this._isRegularCrosshairInspector();
    var lineColor = regularCrosshairInspector ? '#D3D3D3' : this._crosshairConfig.lineColor;
    overlay.root.style.display = 'block';
    overlay.vertical.style.display = 'block';
    this._styleCrosshairGuide(overlay.vertical, true, regularCrosshairInspector, lineColor, areaSeriesInspector);
    overlay.horizontal.style.display = areaSeriesInspector ? 'none' : 'block';
    this._styleCrosshairGuide(overlay.horizontal, false, regularCrosshairInspector, lineColor, false);
    overlay.vertical.style.left = Math.round(state.x) + 'px';
    overlay.vertical.style.top = '0px';
    overlay.vertical.style.height = Math.round(metrics.paneHeight) + 'px';
    overlay.horizontal.style.left = '0px';
    overlay.horizontal.style.top = Math.round(state.y) + 'px';
    overlay.horizontal.style.width = Math.round(metrics.paneWidth) + 'px';
    overlay.vertical.style.zIndex = regularCrosshairInspector ? '1' : '';
    overlay.horizontal.style.zIndex = regularCrosshairInspector ? '1' : '';
    overlay.center.style.left = Math.round(state.x) + 'px';
    overlay.center.style.top = Math.round(state.y) + 'px';
    overlay.center.style.display = 'block';
    overlay.centerArms.forEach(function (arm) { arm.style.display = regularCrosshairInspector ? 'block' : 'none'; });
    overlay.center.style.width = regularCrosshairInspector ? '22px' : '6px';
    overlay.center.style.height = regularCrosshairInspector ? '22px' : '6px';
    overlay.center.style.marginLeft = regularCrosshairInspector ? '-11px' : '-3px';
    overlay.center.style.marginTop = regularCrosshairInspector ? '-11px' : '-3px';
    overlay.center.style.borderRadius = regularCrosshairInspector ? '0' : '999px';
    overlay.center.style.border = regularCrosshairInspector ? '0' : '1px solid ' + (areaSeriesInspector ? lineColor : 'rgba(148, 163, 184, 0.9)');
    overlay.center.style.background = regularCrosshairInspector ? 'transparent' : (areaSeriesInspector ? lineColor : 'rgba(255, 255, 255, 0.92)');
    overlay.center.style.color = '#2962FF';
    overlay.center.style.font = '400 26px Arial, sans-serif';
    overlay.center.style.lineHeight = '22px';
    overlay.center.style.textAlign = 'center';
    overlay.center.style.zIndex = '3';

    overlay.priceLabel.textContent = state.priceLabel;
    overlay.priceLabel.style.display = areaSeriesInspector ? 'none' : 'block';
    this._styleCrosshairAxisLabel(overlay.priceLabel, regularCrosshairInspector, false);
    overlay.priceLabel.style.top = Math.round(Math.max(10, Math.min(metrics.paneHeight - 10, state.y))) + 'px';

    var timeLabelSig = (regularCrosshairInspector ? 'R|' : 'N|') + state.timeLabel;
    if (overlay.lastTimeLabelSig !== timeLabelSig) {
      overlay.timeLabel.textContent = state.timeLabel;
    }
    overlay.timeLabel.style.display = areaSeriesInspector ? 'none' : 'block';
    this._styleCrosshairAxisLabel(overlay.timeLabel, regularCrosshairInspector, true);
    overlay.timeLabel.style.top = Math.round(metrics.paneHeight) + 'px';
    if (overlay.lastTimeLabelSig !== timeLabelSig || !(overlay.cachedTimeLabelWidth > 0)) {
      overlay.lastTimeLabelSig = timeLabelSig;
      overlay.cachedTimeLabelWidth = overlay.timeLabel.offsetWidth || Math.max(68, state.timeLabel.length * 7 + 18);
    }
    var timeLabelWidth = overlay.cachedTimeLabelWidth;
    var clampedTimeX = Math.max(timeLabelWidth / 2 + 2, Math.min(metrics.paneWidth - timeLabelWidth / 2 - 2, state.x));
    overlay.timeLabel.style.left = Math.round(clampedTimeX) + 'px';

    overlay.tooltip.style.display = regularCrosshairInspector ? 'none' : 'block';
    var tooltipChanged = this._syncTooltipContent(overlay, state, regularCrosshairInspector);
    overlay.tooltip.style.background = this._crosshairConfig.tooltipBackground;
    overlay.tooltip.style.borderColor = this._crosshairConfig.tooltipBorder;
    overlay.tooltip.style.color = this._crosshairConfig.tooltipText;
    overlay.tooltip.style.minWidth = areaSeriesInspector ? '104px' : '148px';
    overlay.tooltip.style.maxWidth = areaSeriesInspector ? '156px' : '190px';
    var tooltipWidth = overlay.cachedTooltipWidth;
    var tooltipHeight = overlay.cachedTooltipHeight;
    if (!regularCrosshairInspector) {
      if (tooltipChanged || !(tooltipWidth > 0) || !(tooltipHeight > 0)) {
        tooltipWidth = overlay.tooltip.offsetWidth || (areaSeriesInspector ? 124 : 164);
        tooltipHeight = overlay.tooltip.offsetHeight || (areaSeriesInspector ? 48 : 112);
        overlay.cachedTooltipWidth = tooltipWidth;
        overlay.cachedTooltipHeight = tooltipHeight;
      }
      var tooltipLeft = state.x + 14;
      if (tooltipLeft + tooltipWidth > metrics.paneWidth - 6) {
        tooltipLeft = state.x - tooltipWidth - 14;
      }
      tooltipLeft = Math.max(6, Math.min(metrics.paneWidth - tooltipWidth - 6, tooltipLeft));
      var tooltipTop = state.y + 14;
      if (tooltipTop + tooltipHeight > metrics.paneHeight - 6) {
        tooltipTop = state.y - tooltipHeight - 14;
      }
      tooltipTop = Math.max(6, Math.min(metrics.paneHeight - tooltipHeight - 6, tooltipTop));
      overlay.tooltip.style.left = Math.round(tooltipLeft) + 'px';
      overlay.tooltip.style.top = Math.round(tooltipTop) + 'px';
    }

    overlay.lockBadge.style.display = !regularCrosshairInspector && state.locked ? 'block' : 'none';
    overlay.lockBadge.textContent = regularCrosshairInspector ? '' : 'LOCK';
    overlay.lockBadge.style.left = Math.round(Math.max(4, Math.min(metrics.paneWidth - 36, state.x + 8))) + 'px';
    overlay.lockBadge.style.top = Math.round(Math.max(4, Math.min(metrics.paneHeight - 18, state.y - 18))) + 'px';
    this._renderCrosshairRuler(overlay, state);
    this._notifyCrosshairCandle(state);
  };

  AdvancedDrawingToolsManager.prototype._resolveCrosshairPointSize = function () {
    if (isFiniteNumber(this._crosshairConfig.pointSize) && this._crosshairConfig.pointSize > 0) {
      return this._crosshairConfig.pointSize;
    }
    try {
      var options = this._series && typeof this._series.options === 'function' ? this._series.options() : null;
      var format = options && options.priceFormat;
      if (format && isFiniteNumber(format.precision) && format.precision >= 0 && format.precision <= 12) {
        return Math.pow(10, -Math.round(format.precision));
      }
    } catch (_pointSizeError) {}
    return null;
  };

  AdvancedDrawingToolsManager.prototype._buildCrosshairRulerLabel = function (anchor, endpoint) {
    var delta = endpoint.price - anchor.price;
    var pointSize = this._resolveCrosshairPointSize();
    var amount = pointSize ? Math.round(Math.abs(delta) / pointSize) + ' points' : 'Price change';
    var deltaLabel = (delta >= 0 ? '+' : '') + formatCrosshairPrice(this._series, delta);
    var values = [];
    if (anchor.price !== 0) {
      values.push((delta > 0 ? '+' : '') + ((delta / Math.abs(anchor.price)) * 100).toFixed(2) + '%');
    }
    values.push(deltaLabel);
    var firstLine = amount + ' (' + values.join(', ') + ')';
    var secondLine = '';
    var anchorIndex = isFiniteNumber(anchor.logicalIndex) ? anchor.logicalIndex : anchor.dataIndex;
    var endpointIndex = isFiniteNumber(endpoint.logicalIndex) ? endpoint.logicalIndex : endpoint.dataIndex;
    if (isFiniteNumber(anchorIndex) && isFiniteNumber(endpointIndex)) {
      secondLine = Math.abs(Math.round(endpointIndex - anchorIndex)) + ' bars';
    }
    // Broker candle timestamps own elapsed time; bar counts must not invent it
    // across weekends, session breaks, or a sparse historical series.
    if (isFiniteNumber(anchor.time) && isFiniteNumber(endpoint.time)) {
      var elapsed = Math.abs(endpoint.time - anchor.time);
      secondLine += (secondLine ? ', ' : '') + formatInspectionDuration(elapsed);
    }
    return firstLine + (secondLine ? '\\n' + secondLine : '');
  };

  AdvancedDrawingToolsManager.prototype._renderCrosshairRuler = function (overlay, endpoint) {
    var anchor = this._isRegularCrosshairInspector() ? this._crosshairRulerAnchor : null;
    var nodes = [overlay.rulerRectangle, overlay.rulerAnchor, overlay.rulerPriceLabel, overlay.rulerTimeLabel, overlay.rulerLabel, overlay.rulerVertical, overlay.rulerHorizontal];
    nodes.forEach(function (node) { node.style.display = anchor ? 'block' : 'none'; });
    if (!anchor) return;

    var metrics = endpoint.metrics;
    var negative = endpoint.price < anchor.price;
    var left = Math.min(anchor.x, endpoint.x);
    var top = Math.min(anchor.y, endpoint.y);
    var width = Math.abs(endpoint.x - anchor.x);
    var height = Math.abs(endpoint.y - anchor.y);
    overlay.rulerRectangle.style.left = Math.round(left) + 'px';
    overlay.rulerRectangle.style.top = Math.round(top) + 'px';
    overlay.rulerRectangle.style.width = Math.round(width) + 'px';
    overlay.rulerRectangle.style.height = Math.round(height) + 'px';
    overlay.rulerRectangle.style.background = negative ? 'rgba(244, 67, 54, 0.20)' : 'rgba(33, 150, 243, 0.20)';
    overlay.rulerAnchor.style.background = this._resolveCrosshairBackground();
    overlay.rulerAnchor.style.left = Math.round(anchor.x) + 'px';
    overlay.rulerAnchor.style.top = Math.round(anchor.y) + 'px';
    this._styleCrosshairGuide(overlay.rulerVertical, true, true, '#D3D3D3', false);
    this._styleCrosshairGuide(overlay.rulerHorizontal, false, true, '#D3D3D3', false);
    overlay.rulerVertical.style.left = Math.round(anchor.x) + 'px';
    overlay.rulerVertical.style.height = Math.round(metrics.paneHeight) + 'px';
    overlay.rulerVertical.style.zIndex = '1';
    overlay.rulerHorizontal.style.top = Math.round(anchor.y) + 'px';
    overlay.rulerHorizontal.style.width = Math.round(metrics.paneWidth) + 'px';
    overlay.rulerHorizontal.style.zIndex = '1';

    overlay.rulerPriceLabel.textContent = anchor.priceLabel;
    this._styleCrosshairAxisLabel(overlay.rulerPriceLabel, true, false);
    overlay.rulerPriceLabel.style.top = Math.round(Math.max(10, Math.min(metrics.paneHeight - 10, anchor.y))) + 'px';
    if (overlay.lastRulerTimeSig !== anchor.timeLabel) {
      overlay.rulerTimeLabel.textContent = anchor.timeLabel;
    }
    this._styleCrosshairAxisLabel(overlay.rulerTimeLabel, true, true);
    overlay.rulerTimeLabel.style.top = Math.round(metrics.paneHeight) + 'px';
    if (overlay.lastRulerTimeSig !== anchor.timeLabel || !(overlay.cachedRulerTimeWidth > 0)) {
      overlay.lastRulerTimeSig = anchor.timeLabel;
      overlay.cachedRulerTimeWidth = overlay.rulerTimeLabel.offsetWidth || Math.max(68, anchor.timeLabel.length * 7 + 18);
    }
    var timeWidth = overlay.cachedRulerTimeWidth;
    overlay.rulerTimeLabel.style.left = Math.round(Math.max(timeWidth / 2 + 2, Math.min(metrics.paneWidth - timeWidth / 2 - 2, anchor.x))) + 'px';

    var rulerText = this._buildCrosshairRulerLabel(anchor, endpoint);
    if (overlay.lastRulerLabelText !== rulerText || !(overlay.cachedRulerLabelWidth > 0) || !(overlay.cachedRulerLabelHeight > 0)) {
      overlay.rulerLabel.textContent = rulerText;
      overlay.lastRulerLabelText = rulerText;
      var lines = rulerText.split('\\n');
      overlay.cachedRulerLabelWidth = overlay.rulerLabel.offsetWidth || Math.max.apply(Math, lines.map(function (line) { return line.length * 6.5 + 6; }));
      overlay.cachedRulerLabelHeight = overlay.rulerLabel.offsetHeight || lines.length * 15 + 2;
    }
    var labelWidth = overlay.cachedRulerLabelWidth;
    var labelHeight = overlay.cachedRulerLabelHeight;
    var gap = 4;
    var labelLeft = endpoint.x + gap;
    if (labelLeft + labelWidth > metrics.paneWidth - 4) labelLeft = endpoint.x - labelWidth - gap;
    var positive = endpoint.price > anchor.price;
    var labelTop = positive ? endpoint.y - labelHeight - gap : endpoint.y + gap;
    if (labelTop < 4) labelTop = endpoint.y + gap;
    if (labelTop + labelHeight > metrics.paneHeight - 4) labelTop = endpoint.y - labelHeight - gap;
    overlay.rulerLabel.style.left = Math.round(Math.max(4, Math.min(metrics.paneWidth - labelWidth - 4, labelLeft))) + 'px';
    overlay.rulerLabel.style.top = Math.round(Math.max(4, Math.min(metrics.paneHeight - labelHeight - 4, labelTop))) + 'px';
  };

  AdvancedDrawingToolsManager.prototype._handleRegularCrosshairTap = function (param, origin) {
    if (this._crosshairRulerAnchor) {
      this.setActiveTool('none');
      return;
    }
    var anchor = origin || this._resolveCrosshairState(this._lastCrosshairParam);
    if (!anchor || !this._resolveCrosshairState(param)) return;
    this._crosshairRulerAnchor = anchor;
    this._updateCrosshairOverlay(param, true);
  };

  AdvancedDrawingToolsManager.prototype._buildRegularCrosshairDragParam = function (touch) {
    var origin = this._regularCrosshairGestureOrigin;
    if (!origin || !touch) return null;
    var param = {
      point: {
        x: origin.x + touch.clientX - (isFiniteNumber(origin.dragClientX) ? origin.dragClientX : this._touchStartX),
        y: origin.y + touch.clientY - (isFiniteNumber(origin.dragClientY) ? origin.dragClientY : this._touchStartY)
      },
      time: null
    };
    // At a pane edge discard outward overshoot so reversing the finger moves
    // the visible cursor immediately. Away from edges retain the full delta;
    // rebasing every bar snap would lose slow sub-bar motion.
    var metrics = this._getCrosshairMetrics();
    var clippedX = param.point.x < 2 || param.point.x > metrics.paneWidth - 2;
    var clippedY = param.point.y < 2 || param.point.y > metrics.paneHeight - 2;
    if (clippedX || clippedY) {
      var clippedState = this._resolveCrosshairState(param);
      if (clippedState) {
        if (clippedX) {
          origin.x = clippedState.x;
          origin.dragClientX = touch.clientX;
        }
        if (clippedY) {
          origin.y = clippedState.y;
          origin.dragClientY = touch.clientY;
        }
      }
    }
    return param;
  };

  AdvancedDrawingToolsManager.prototype._scheduleCrosshairRender = function (state) {
    this._pendingCrosshairState = state;
    if (this._crosshairRaf) {
      return;
    }
    var self = this;
    var raf = null;
    try {
      raf = (typeof window !== 'undefined' && window.requestAnimationFrame) || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    } catch (_rafError) {
      raf = null;
    }
    var render = function () {
      self._crosshairRaf = 0;
      var nextState = self._pendingCrosshairState;
      self._pendingCrosshairState = null;
      if (nextState) {
        self._lastCrosshairState = nextState;
        self._crosshairVisible = true;
        self._renderCrosshairOverlay(nextState);
      }
    };
    this._crosshairRaf = raf ? raf(render) : 0;
    if (!raf) {
      render();
    }
  };

  AdvancedDrawingToolsManager.prototype._updateCrosshairOverlay = function (param, force) {
    if (this._crosshairLocked && !force) {
      return false;
    }
    var state = this._resolveCrosshairState(param);
    if (!state) {
      if (!this._crosshairLocked && !this._isRegularCrosshairInspector()) {
        this._hideCrosshairOverlay();
      }
      return false;
    }
    this._lastCrosshairParam = {
      point: this._isRegularCrosshairInspector()
        ? { x: state.x, y: state.y }
        : { x: state.rawX, y: state.rawY },
      time: state.time
    };
    this._scheduleCrosshairRender(state);
    return true;
  };

  AdvancedDrawingToolsManager.prototype._cancelHoverHitTest = function () {
    if (this._hoverHitTestRaf) {
      try {
        var cancelRaf = (typeof window !== 'undefined' && window.cancelAnimationFrame) || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);
        if (cancelRaf) cancelRaf(this._hoverHitTestRaf);
      } catch (_cancelHoverErr) {}
      this._hoverHitTestRaf = 0;
    }
    this._hoverHitTestPoint = null;
  };

  AdvancedDrawingToolsManager.prototype._scheduleHoverHitTest = function (point) {
    if (!point || this._locked || !this._records.length) {
      this._cancelHoverHitTest();
      this._setHoveredRecord(null);
      return;
    }
    this._hoverHitTestPoint = { x: point.x, y: point.y };
    if (this._hoverHitTestRaf) {
      return;
    }
    var self = this;
    var raf = null;
    try {
      raf = (typeof window !== 'undefined' && window.requestAnimationFrame) || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    } catch (_hoverRafErr) {
      raf = null;
    }
    var run = function () {
      self._hoverHitTestRaf = 0;
      var pt = self._hoverHitTestPoint;
      self._hoverHitTestPoint = null;
      if (!pt || self._activeTool !== 'crosshair' || self._lineEditState || self._locked) {
        self._setHoveredRecord(null);
        return;
      }
      var hoverHit = self._hitTestEditableDrawingAtPoint(pt);
      self._setHoveredRecord(hoverHit && hoverHit.record ? hoverHit.record.id : null);
    };
    if (raf) {
      this._hoverHitTestRaf = raf(run);
    } else {
      run();
    }
  };

  AdvancedDrawingToolsManager.prototype._handleCrosshairMove = function (param) {
    // The direct bridge owns mobile relative movement. Library hover events
    // contain absolute finger coordinates and must not jump this cursor.
    if (this._isRegularCrosshairInspector() && this.shouldUseDirectTouchInput()) return;
    if (this._isPinchActive()) {
      // Pinch/zoom: lightweight-charts still emits crosshairMove for the moving
      // fingers. Do not show the crosshair overlay from a zoom gesture.
      this._cancelHoverHitTest();
      if (!this._crosshairLocked && !this._isRegularCrosshairInspector()) {
        this._hideCrosshairOverlay();
      }
      return;
    }
    if (!param || !param.point) {
      this._cancelHoverHitTest();
      if (!this._crosshairLocked && !this._isRegularCrosshairInspector()) {
        this._hideCrosshairOverlay();
      }
      this._setHoveredRecord(null);
      return;
    }
    var drawingMode = this._isDrawingToolActive();
    if (this._activeTool === 'none' || (this._activeTool !== 'crosshair' && !drawingMode)) {
      this._cancelHoverHitTest();
      if (!this._crosshairLocked) {
        this._hideCrosshairOverlay();
      }
      this._setHoveredRecord(null);
      return;
    }
    if (this._activeTool === 'crosshair' && !this._lineEditState) {
      this._scheduleHoverHitTest(param.point);
    } else {
      this._cancelHoverHitTest();
      this._setHoveredRecord(null);
    }
    this._updateCrosshairOverlay(param, drawingMode);
  };

  AdvancedDrawingToolsManager.prototype._handleCrosshairClick = function (param) {
    if (!param || !param.point) {
      return;
    }
    if (this._isPinchActive()) {
      // Trailing click that lightweight-charts fires when a pinch ends -- must not
      // toggle/lock the crosshair.
      return;
    }
    if (this._activeTool !== 'crosshair') {
      if (this._isDrawingToolActive() || this.shouldUseDirectTouchInput()) {
        return;
      }
      if (this._ignoreCrosshairClickUntil && Date.now() <= this._ignoreCrosshairClickUntil) {
        return;
      }
      var browseClickHit = this._hitTestEditableDrawingAtPoint(param.point);
      if (browseClickHit && browseClickHit.record) {
        this._suppressHostTapMenu();
        this._selectRecord(browseClickHit.record.id);
        return;
      }
      if (this._selectedRecordId) {
        this._suppressHostTapMenu();
        this._selectRecord(null);
      }
      return;
    }
    this._suppressHostTapMenu();
    if (this._ignoreCrosshairClickUntil && Date.now() <= this._ignoreCrosshairClickUntil) {
      return;
    }
    var drawingHit = this._hitTestEditableDrawingAtPoint(param.point);
    if (drawingHit && drawingHit.record) {
      this._crosshairLocked = false;
      this._hideCrosshairOverlay();
      this._selectRecord(drawingHit.record.id);
      return;
    }
    if (this._selectedRecordId) {
      this._selectRecord(null);
      return;
    }
    if (this._isRegularCrosshairInspector()) {
      this._crosshairLocked = false;
      this._handleRegularCrosshairTap(param);
      return;
    }
    if (this._crosshairLocked) {
      this._crosshairLocked = false;
      this._hideCrosshairOverlay();
      return;
    }
    this._crosshairLocked = true;
    this._updateCrosshairOverlay(param, true);
  };

  AdvancedDrawingToolsManager.prototype._handleKeyDown = function (event) {
    var key = event && typeof event.key === 'string' ? event.key : '';
    if (this._textEditState) {
      if (key === 'Enter') {
        this._consumeTouchEvent(event);
        this._endTextRecordEdit(true);
      } else if (key === 'Escape' || key === 'Esc') {
        this._consumeTouchEvent(event);
        this._endTextRecordEdit(false);
      }
      return;
    }
    if (key === 'Control' || key === 'Meta' || key === 'Alt') {
      this._snapBypassActive = true;
    }
    if (key === 'Escape' || key === 'Esc') {
      this._crosshairLocked = false;
      this._hideCrosshairOverlay();
      this._endLineEdit(false);
      if (this._selectedRecordId) {
        this._selectRecord(null);
      }
      if (this._activeTool !== 'none') {
        this.setActiveTool('none');
      }
      return;
    }
    if ((key === 'Delete' || key === 'Backspace') && this._selectedRecordId) {
      this._removeSelectedRecord();
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      return;
    }
    if ((key === 'Control' || key === 'Meta') && this._lastCrosshairParam) {
      this._updateCrosshairOverlay(this._lastCrosshairParam, true);
    }
  };

  AdvancedDrawingToolsManager.prototype._handleKeyUp = function (event) {
    var key = event && typeof event.key === 'string' ? event.key : '';
    if (key === 'Control' || key === 'Meta' || key === 'Alt') {
      this._snapBypassActive = false;
      if (this._lastCrosshairParam) {
        this._updateCrosshairOverlay(this._lastCrosshairParam, true);
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._suppressHostTapMenu = function () {
    try {
      if (typeof window !== 'undefined') {
        window.__rtx5SuppressChartTapUntil = Date.now() + 550;
      }
    } catch (_error) {}
  };

  AdvancedDrawingToolsManager.prototype._hasBadgeCandidateRecords = function () {
    if (this._hidden || !this._records.length) return false;
    if (this._selectedRecordId || this._locked) {
      for (var i = 0; i < this._records.length; i += 1) {
        if (this._isRecordPresentationVisible(this._records[i])) return true;
      }
      return false;
    }
    for (var j = 0; j < this._records.length; j += 1) {
      var rec = this._records[j];
      if (rec && rec.locked && this._isRecordPresentationVisible(rec)) return true;
    }
    return false;
  };

  AdvancedDrawingToolsManager.prototype.refreshForDataUpdate = function () {
    // Full candle data replacement (for example switching timeframe M1 -> M15 -> H1 -> MN):
    // invalidate cached series data and re-project every attached drawing primitive onto the
    // new timeframe's time scale immediately.
    this._seriesDataCache = null;
    if (Array.isArray(this._records)) {
      for (var i = 0; i < this._records.length; i += 1) {
        var record = this._records[i];
        if (record && record.primitive && typeof record.primitive.requestUpdate === 'function') {
          try { record.primitive.requestUpdate(); } catch (_primitiveRefreshErr) {}
        }
      }
    }
    if (this._preview && typeof this._preview.requestUpdate === 'function') {
      try { this._preview.requestUpdate(); } catch (_previewRefreshErr) {}
    }
    this.refreshCrosshairData();
  };

  AdvancedDrawingToolsManager.prototype.refreshCrosshairData = function () {
    // Live data changed -> invalidate cached series data snapshot.
    this._seriesDataCache = null;

    var hasBadgeCandidates = this._hasBadgeCandidateRecords();
    var pendingRegularCursor = this._isRegularCrosshairInspector() && !!this._pendingCrosshairState;
    var needsSeed = this._regularCrosshairSeedPending || (
      this._areaInspectorSeedPending === true &&
      this._activeTool === 'crosshair' &&
      this._crosshairConfig.areaSeriesInspector === true
    );
    var crosshairActive = !!this._lastCrosshairParam && (this._crosshairVisible || this._crosshairLocked || pendingRegularCursor);

    // Fast path: when crosshair is hidden/inactive, no seed is pending, and no
    // locked/selected chips exist, skip all DOM and coordinate work on ticks.
    if (!hasBadgeCandidates && !this._drawingBadgesOverlay && !needsSeed && !crosshairActive) {
      return;
    }

    if (hasBadgeCandidates || this._drawingBadgesOverlay) {
      this._refreshDrawingBadges(true);
    }
    if (this._regularCrosshairSeedPending && this._showCenteredCrosshair()) {
      return;
    }
    if (
      this._areaInspectorSeedPending === true &&
      this._activeTool === 'crosshair' &&
      this._crosshairConfig.areaSeriesInspector === true &&
      this._showLatestAreaSeriesPoint()
    ) {
      return;
    }
    if (!crosshairActive) {
      return;
    }
    if (this._isRegularCrosshairInspector()) {
      // Regular inspection retains screen positions. Resolve both ruler ends
      // against the current scale so live autoscale cannot detach a label or
      // measurement from the price/time drawn under its guide.
      if (this._crosshairRulerAnchor) {
        var anchor = this._crosshairRulerAnchor;
        var refreshedAnchor = this._resolveCrosshairState({
          point: { x: anchor.x, y: anchor.y }, time: null
        });
        if (refreshedAnchor) this._crosshairRulerAnchor = refreshedAnchor;
      }
      this._updateCrosshairOverlay({ point: this._lastCrosshairParam.point, time: null }, true);
      return;
    }
    this._updateCrosshairOverlay(this._lastCrosshairParam, true);
  };

  AdvancedDrawingToolsManager.prototype._showCenteredCrosshair = function () {
    this._seriesDataCache = null;
    if (!this._isRegularCrosshairInspector()) {
      this._regularCrosshairSeedPending = false;
      return false;
    }
    var data = getSeriesData(this._series);
    var metrics = this._getCrosshairMetrics();
    if (!Array.isArray(data) || data.length === 0 || metrics.paneWidth <= 1 || metrics.paneHeight <= 1) {
      this._regularCrosshairSeedPending = true;
      return false;
    }
    var shown = this._updateCrosshairOverlay({
      point: { x: metrics.paneWidth / 2, y: metrics.paneHeight / 2 },
      time: null
    }, true);
    this._regularCrosshairSeedPending = !shown;
    return shown;
  };

  AdvancedDrawingToolsManager.prototype._showLatestAreaSeriesPoint = function () {
    this._seriesDataCache = null;
    if (this._activeTool !== 'crosshair' || this._crosshairConfig.areaSeriesInspector !== true) {
      this._areaInspectorSeedPending = false;
      return false;
    }
    var data = getSeriesData(this._series);
    if (!Array.isArray(data) || data.length === 0) {
      this._areaInspectorSeedPending = true;
      return false;
    }
    var latest = null;
    for (var i = data.length - 1; i >= 0; i -= 1) {
      if (data[i] && data[i].time !== null && data[i].time !== undefined && isFiniteNumber(data[i].value)) {
        latest = data[i];
        break;
      }
    }
    if (!latest) {
      this._areaInspectorSeedPending = true;
      return false;
    }
    var x = resolveCoordinateFromTime(this._chart, this._series, latest.time);
    var y = null;
    try {
      y = typeof this._series.priceToCoordinate === 'function'
        ? this._series.priceToCoordinate(latest.value)
        : null;
    } catch (_priceCoordinateError) {
      y = null;
    }
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
      this._areaInspectorSeedPending = true;
      return false;
    }
    this._areaInspectorSeedPending = false;
    this._updateCrosshairOverlay({
      point: { x: x, y: y },
      time: latest.time
    }, true);
    return true;
  };

  AdvancedDrawingToolsManager.prototype.setCrosshairConfig = function (config) {
    if (!config || typeof config !== 'object') {
      return;
    }
    this._seriesDataCache = null;
    var snap = config.snap && typeof config.snap === 'object' ? config.snap : null;
    var snapEnabled = snap && typeof snap.enabled === 'boolean'
      ? snap.enabled
      : (typeof config.snapEnabled === 'boolean' ? config.snapEnabled : this._crosshairConfig.snapEnabled);
    var snapType = snap && typeof snap.type === 'string'
      ? snap.type
      : (typeof config.snapType === 'string' ? config.snapType : this._crosshairConfig.snapType);
    if (snap && snap.enabled === true && (!snap.type || snapType === 'none')) {
      snapType = 'ohlc-nearest';
    }
    if (snap && snap.enabled === false) {
      snapType = 'none';
    }
    var hasPointSize = Object.prototype.hasOwnProperty.call(config, 'pointSize');
    var nextPointSize = hasPointSize
      ? (isFiniteNumber(config.pointSize) && config.pointSize > 0 ? config.pointSize : null)
      : this._crosshairConfig.pointSize;
    if (!hasPointSize && typeof config.symbol === 'string' && config.symbol !== this._crosshairConfig.symbol) {
      nextPointSize = null;
    }
    this._crosshairConfig = Object.assign({}, this._crosshairConfig, {
      symbol: typeof config.symbol === 'string' ? config.symbol : this._crosshairConfig.symbol,
      timeframe: typeof config.timeframe === 'string' ? config.timeframe : this._crosshairConfig.timeframe,
      lineColor: typeof config.lineColor === 'string' ? config.lineColor : this._crosshairConfig.lineColor,
      labelBackground: typeof config.labelBackground === 'string' ? config.labelBackground : this._crosshairConfig.labelBackground,
      labelText: typeof config.labelText === 'string' ? config.labelText : this._crosshairConfig.labelText,
      tooltipBackground: typeof config.tooltipBackground === 'string' ? config.tooltipBackground : this._crosshairConfig.tooltipBackground,
      tooltipBorder: typeof config.tooltipBorder === 'string' ? config.tooltipBorder : this._crosshairConfig.tooltipBorder,
      tooltipText: typeof config.tooltipText === 'string' ? config.tooltipText : this._crosshairConfig.tooltipText,
      tooltipMuted: typeof config.tooltipMuted === 'string' ? config.tooltipMuted : this._crosshairConfig.tooltipMuted,
      upColor: typeof config.upColor === 'string' ? config.upColor : this._crosshairConfig.upColor,
      downColor: typeof config.downColor === 'string' ? config.downColor : this._crosshairConfig.downColor,
      areaSeriesInspector: typeof config.areaSeriesInspector === 'boolean' ? config.areaSeriesInspector : this._crosshairConfig.areaSeriesInspector,
      showTickVolumes: typeof config.showTickVolumes === 'boolean' ? config.showTickVolumes : this._crosshairConfig.showTickVolumes,
      showRealVolumes: typeof config.showRealVolumes === 'boolean' ? config.showRealVolumes : this._crosshairConfig.showRealVolumes,
      pointSize: nextPointSize,
      snapEnabled: snapEnabled === true,
      snapType: snapType,
      snapThresholdPx: snap && isFiniteNumber(snap.thresholdPx) ? snap.thresholdPx : (isFiniteNumber(config.snapThresholdPx) ? config.snapThresholdPx : this._crosshairConfig.snapThresholdPx)
    });
    if (this._crosshairConfig.areaSeriesInspector !== true) {
      this._areaInspectorSeedPending = false;
      if (this._isRegularCrosshairInspector()) this._crosshairLocked = false;
    } else {
      this._crosshairRulerAnchor = null;
      this._regularCrosshairGestureOrigin = null;
      this._regularCrosshairSeedPending = false;
    }
    if (
      this._activeTool === 'crosshair' &&
      this._crosshairConfig.areaSeriesInspector === true &&
      this._showLatestAreaSeriesPoint()
    ) {
      return;
    }
    this.refreshCrosshairData();
  };

  AdvancedDrawingToolsManager.prototype._supportsPointerTouchBridge = function () {
    try {
      return typeof window !== 'undefined' && typeof window.PointerEvent === 'function';
    } catch (_error) {
      return false;
    }
  };

  AdvancedDrawingToolsManager.prototype._isTouchPointerEvent = function (event, phase) {
    if (!event) return false;
    if (!event.pointerType) return true;
    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      return true;
    }
    // iPad trackpad/mouse (and iOS Simulator mouse) fire pointerType='mouse' even though
    // hasTouchSupport() routes drawing tools through the direct touch/pointer bridge.
    if (event.pointerType === 'mouse') {
      var pointerKey = String(event.pointerId === undefined || event.pointerId === null ? 1 : event.pointerId);
      if (phase === 'start') {
        return event.button === undefined || event.button === null || event.button === 0;
      }
      if (phase === 'move') {
        var primaryDown = typeof event.buttons === 'number' && (event.buttons & 1) !== 0;
        return primaryDown || Boolean(this._activePointerTouches && this._activePointerTouches[pointerKey]);
      }
      return Boolean(this._activePointerTouches && this._activePointerTouches[pointerKey]);
    }
    return false;
  };

  AdvancedDrawingToolsManager.prototype._makeTouchLikeFromPointerEvent = function (event, phase) {
    if (!this._isTouchPointerEvent(event, phase)) {
      return null;
    }
    if (!isFiniteNumber(event.clientX) || !isFiniteNumber(event.clientY)) {
      return null;
    }
    var pointerId = event.pointerId;
    return {
      identifier: pointerId === undefined || pointerId === null ? 1 : pointerId,
      clientX: event.clientX,
      clientY: event.clientY
    };
  };

  AdvancedDrawingToolsManager.prototype._activePointerTouchList = function () {
    var count = this._activePointerTouchCount || 0;
    if (count === 0) {
      return this._emptyTouchArray;
    }
    if (count === 1 && this._singlePointerTouch) {
      this._singlePointerTouchArray[0] = this._singlePointerTouch;
      return this._singlePointerTouchArray;
    }
    var touches = [];
    var map = this._activePointerTouches || {};
    for (var key in map) {
      if (Object.prototype.hasOwnProperty.call(map, key) && map[key]) {
        touches.push(map[key]);
      }
    }
    return touches;
  };

  AdvancedDrawingToolsManager.prototype._buildPointerTouchEvent = function (event, phase) {
    var touch = this._makeTouchLikeFromPointerEvent(event, phase);
    if (!touch) {
      return null;
    }
    var key = String(touch.identifier);
    var map = this._activePointerTouches || (this._activePointerTouches = {});
    if (phase === 'start' || phase === 'move') {
      // On iOS WKWebView, a dropped pointerup/pointercancel can leave a stale
      // pointerId in _activePointerTouches. When a new primary pointer starts
      // (event.isPrimary === true) with a different id, clear stale leaked entries
      // so single-finger drawing/tapping is never permanently treated as multitouch.
      if (phase === 'start' && event && event.isPrimary === true && !Object.prototype.hasOwnProperty.call(map, key)) {
        map = {};
        this._activePointerTouches = map;
        this._activePointerTouchCount = 0;
        this._singlePointerTouch = null;
      }
      var existed = Object.prototype.hasOwnProperty.call(map, key);
      map[key] = touch;
      if (!existed) {
        this._activePointerTouchCount = (this._activePointerTouchCount || 0) + 1;
      }
      if (this._activePointerTouchCount === 1) {
        this._singlePointerTouch = touch;
      } else {
        this._singlePointerTouch = null;
      }
    }
    if (phase === 'end' || phase === 'cancel') {
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        delete map[key];
        this._activePointerTouchCount = Math.max(0, (this._activePointerTouchCount || 1) - 1);
      }
      if (this._activePointerTouchCount === 0) {
        this._singlePointerTouch = null;
      } else if (this._activePointerTouchCount === 1) {
        this._singlePointerTouch = null;
        for (var remainingKey in map) {
          if (Object.prototype.hasOwnProperty.call(map, remainingKey) && map[remainingKey]) {
            this._singlePointerTouch = map[remainingKey];
            break;
          }
        }
      }
    }
    var touches = this._activePointerTouchList();
    this._changedTouchArray[0] = touch;
    var changedTouches = this._changedTouchArray;
    return {
      touches: touches,
      targetTouches: touches,
      changedTouches: changedTouches,
      preventDefault: function () {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
      },
      stopPropagation: function () {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
      },
      stopImmediatePropagation: function () {
        if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      }
    };
  };

  AdvancedDrawingToolsManager.prototype._clientPointToChartPoint = function (clientX, clientY) {
    if (!isFiniteNumber(clientX) || !isFiniteNumber(clientY)) {
      return null;
    }
    if (!this._chartHost) {
      this._bindTouchBridge();
    }
    if (!this._chartHost || typeof this._chartHost.getBoundingClientRect !== 'function') {
      return null;
    }
    var rect = this._chartHost.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) {
      return null;
    }
    var x = clientX - rect.left;
    var y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
      return null;
    }
    return { x: x, y: y };
  };

  AdvancedDrawingToolsManager.prototype.isPointOverAnyDrawing = function (clientX, clientY) {
    if (!this._records || !this._records.length || this._hidden) {
      return false;
    }
    var point = this._clientPointToChartPoint(clientX, clientY);
    if (!point) {
      return false;
    }
    return !!this._hitTestEditableDrawingAtPoint(point);
  };

  var FILLED_SHAPE_DRAWING_KINDS = {
    ellipse: true,
    rectangle: true,
    highlight: true,
    fibZone: true,
    fibExtension: true,
    regressionChannel: true,
  };

  AdvancedDrawingToolsManager.prototype._isFilledShapeBodyHit = function (hit) {
    if (!hit || !hit.record) return false;
    return !!(FILLED_SHAPE_DRAWING_KINDS[hit.record.kind] && hit.part === 'body');
  };

  AdvancedDrawingToolsManager.prototype.shouldClaimPointerDownAtClientPoint = function (clientX, clientY) {
    if (this._isDrawingToolActive() || this._activeTool === 'crosshair' || !!this._lineEditState) {
      return true;
    }
    if (this._locked || this._hidden || !this._selectedRecordId) {
      return false;
    }
    var selectedRecord = this._findRecordById(this._selectedRecordId);
    if (!selectedRecord || selectedRecord.locked || !this._isRecordPresentationVisible(selectedRecord)) {
      return false;
    }
    var point = this._clientPointToChartPoint(clientX, clientY);
    if (!point) {
      return false;
    }
    var hit = this._hitTestRecordAtPoint(selectedRecord, point, this.shouldUseDirectTouchInput());
    if (!hit || this._isFilledShapeBodyHit(hit)) {
      return false;
    }
    return true;
  };

  AdvancedDrawingToolsManager.prototype._capturePointerIfDrawing = function (event) {
    if (!event || !this._chartHost || typeof this._chartHost.setPointerCapture !== 'function') {
      return;
    }
    if (event.pointerId === undefined || event.pointerId === null) {
      return;
    }
    if (this._activePointerTouchList().length > 1 || this._gestureHadMultitouch) {
      this._releaseCapturedPointer();
      return;
    }
    if (!this._isDrawingToolActive() && !this._lineEditState) {
      return;
    }
    try {
      this._chartHost.setPointerCapture(event.pointerId);
      this._capturedPointerId = event.pointerId;
    } catch (_captureError) {}
  };

  AdvancedDrawingToolsManager.prototype._releaseCapturedPointer = function (pointerId) {
    var targetId = pointerId !== undefined && pointerId !== null ? pointerId : this._capturedPointerId;
    if (targetId === undefined || targetId === null) {
      return;
    }
    if (this._chartHost && typeof this._chartHost.releasePointerCapture === 'function') {
      try {
        this._chartHost.releasePointerCapture(targetId);
      } catch (_releaseError) {}
    }
    if (this._capturedPointerId === targetId || pointerId === undefined || pointerId === null) {
      this._capturedPointerId = null;
    }
  };

  AdvancedDrawingToolsManager.prototype._handlePointerTouchGuard = function (event) {
    if (!event) {
      return;
    }
    var touchCount = (event.touches && typeof event.touches.length === 'number') ? event.touches.length : 1;
    if (touchCount >= 2 || this._gestureHadMultitouch) {
      return;
    }
    var shouldClaim = this._isDrawingToolActive() || !!this._lineEditState || this._activeTool === 'crosshair';
    if (!shouldClaim) {
      var guardTouch = this._findTrackedTouch(event.changedTouches || event.touches);
      if (guardTouch && isFiniteNumber(guardTouch.clientX) && isFiniteNumber(guardTouch.clientY)) {
        shouldClaim = this.shouldClaimPointerDownAtClientPoint(guardTouch.clientX, guardTouch.clientY);
      }
    }
    if (shouldClaim) {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      if (typeof event.stopPropagation === 'function') {
        event.stopPropagation();
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._handlePointerTouchCancelFallback = function (event) {
    try {
      if (typeof window !== 'undefined' && window.__rtx5SuppressSyntheticTouchCancel) {
        return;
      }
    } catch (_suppressErr) {}
    var remaining = (event && event.touches && typeof event.touches.length === 'number') ? event.touches.length : 0;
    if (remaining > 0) {
      return;
    }
    this._resetPointerTouchState();
  };

  AdvancedDrawingToolsManager.prototype._handlePointerStart = function (event) {
    var touchEvent = this._buildPointerTouchEvent(event, 'start');
    if (!touchEvent) {
      return;
    }
    this._handleTouchStart(touchEvent);
    this._capturePointerIfDrawing(event);
  };

  AdvancedDrawingToolsManager.prototype._handlePointerMove = function (event) {
    var touchEvent = this._buildPointerTouchEvent(event, 'move');
    if (!touchEvent) {
      return;
    }
    this._handleTouchMove(touchEvent);
  };

  AdvancedDrawingToolsManager.prototype._handlePointerEnd = function (event) {
    var touchEvent = this._buildPointerTouchEvent(event, 'end');
    if (!touchEvent) {
      return;
    }
    this._releaseCapturedPointer(event && event.pointerId);
    this._handleTouchEnd(touchEvent);
  };

  AdvancedDrawingToolsManager.prototype._handlePointerCancel = function (event) {
    var touchEvent = this._buildPointerTouchEvent(event, 'cancel');
    if (!touchEvent) {
      return;
    }
    this._releaseCapturedPointer(event && event.pointerId);
    this._handleTouchCancel(touchEvent);
  };

  AdvancedDrawingToolsManager.prototype._getActiveTouchTool = function () {
    if (!this._isDrawingToolActive()) {
      return null;
    }

    var tool = this._tools[this._activeTool];
    if (!tool || typeof tool.isDrawing !== 'function' || !tool.isDrawing()) {
      return null;
    }

    return tool;
  };

  AdvancedDrawingToolsManager.prototype._findTrackedTouch = function (touchList) {
    if (!touchList || typeof touchList.length !== 'number') {
      return null;
    }

    var fallback = null;
    for (var i = 0; i < touchList.length; i++) {
      var touch = typeof touchList.item === 'function' ? touchList.item(i) : touchList[i];
      if (!touch) continue;
      if (!fallback) {
        fallback = touch;
      }
      if (this._activeTouchId === null || this._activeTouchId === undefined || touch.identifier === this._activeTouchId) {
        return touch;
      }
    }

    return fallback;
  };

  AdvancedDrawingToolsManager.prototype._snapPriceToSeriesBar = function (timeScale, time, price, x, rawY) {
    var nearest = this._resolveNearestCandle(time, x);
    return this._resolveNearestOhlcSnapPrice(nearest.candle, rawY);
  };

  AdvancedDrawingToolsManager.prototype._buildSyntheticPointerParam = function (touch, options) {
    if (!touch || !this._chartHost || !this._chart || !this._series) {
      return null;
    }

    var rect = this._getHostBoundingClientRectCached();
    if (!rect || !rect.width || !rect.height) {
      return null;
    }

    var x = clampNumber(touch.clientX - rect.left, 0);
    var y = clampNumber(touch.clientY - rect.top, 0);
    x = Math.max(0, Math.min(rect.width, x));
    y = Math.max(0, Math.min(rect.height, y));

    var timeScale = typeof this._chart.timeScale === 'function' ? this._chart.timeScale() : null;
    if (!timeScale || typeof timeScale.coordinateToTime !== 'function') {
      return null;
    }

    var time = resolveTimeFromCoordinate(timeScale, this._series, x);
    if ((time === null || time === undefined) && rect.width > 2) {
      var clampedPaneX = Math.max(0, Math.min(rect.width - 2, x));
      if (typeof this._chart.priceScale === 'function') {
        try {
          var rightScale = this._chart.priceScale('right');
          var rightWidth = rightScale && typeof rightScale.width === 'function' ? rightScale.width() : 0;
          if (isFiniteNumber(rightWidth) && rightWidth > 0 && rightWidth < rect.width - 2) {
            clampedPaneX = Math.max(0, Math.min(rect.width - rightWidth - 1, x));
          }
        } catch (_scaleWidthError) {}
      }
      x = clampedPaneX;
      time = resolveTimeFromCoordinate(timeScale, this._series, x);
    }
    if (time === null || time === undefined) {
      return null;
    }

    var price = typeof this._series.coordinateToPrice === 'function'
      ? this._series.coordinateToPrice(y)
      : null;
    if (price === null || price === undefined || !isFinite(price)) {
      return null;
    }

    var snappedPrice = options && options.snap === false
      ? null
      : this._snapPriceToSeriesBar(timeScale, time, price, x, y);
    if (snappedPrice !== null) {
      price = snappedPrice;
      if (typeof this._series.priceToCoordinate === 'function') {
        var snappedY = this._series.priceToCoordinate(price);
        if (snappedY !== null && snappedY !== undefined && isFinite(snappedY)) {
          y = snappedY;
        }
      }
    }

    return {
      point: { x: x, y: y },
      time: time
    };
  };

  AdvancedDrawingToolsManager.prototype._consumeTouchEvent = function (event) {
    if (!event) {
      return;
    }

    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    if (typeof event.stopPropagation === 'function') {
      event.stopPropagation();
    }
    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }
  };

  AdvancedDrawingToolsManager.prototype._resolveHostEventPoint = function (event) {
    if (!event || !this._chartHost || typeof this._chartHost.getBoundingClientRect !== 'function') {
      return null;
    }
    var rect = this._getHostBoundingClientRectCached();
    if (!rect) {
      return null;
    }
    var clientX = isFiniteNumber(event.clientX) ? event.clientX : null;
    var clientY = isFiniteNumber(event.clientY) ? event.clientY : null;
    if (clientX === null || clientY === null) {
      return null;
    }
    return {
      x: Math.max(0, Math.min(rect.width || 0, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height || 0, clientY - rect.top))
    };
  };

  AdvancedDrawingToolsManager.prototype._sanitizeTextRecordValue = function (value) {
    var text = typeof value === 'string' ? value : '';
    // Canvas draws plain text only, but we still strip HTML brackets/control chars before persisting.
    text = text.replace(/<[^>]*>/g, '').replace(/[\\u0000-\\u001F\\u007F]/g, ' ').replace(/[<>]/g, '').replace(/\\s+/g, ' ').trim();
    if (text.length > 120) {
      text = text.slice(0, 120);
    }
    return text;
  };

  AdvancedDrawingToolsManager.prototype._commitTextRecordValue = function (record, value) {
    if (!record) {
      return false;
    }
    var nextText = this._sanitizeTextRecordValue(value);
    if (!nextText) {
      nextText = record.kind === 'text' ? 'TXT' : (record.kind === 'smiley' ? ':)' : 'Level');
    }
    var changed = record.text !== nextText || record.label !== nextText;
    if (changed) {
      this._pushUndoSnapshot();
    }
    record.text = nextText;
    record.label = nextText;
    record.updatedAt = Date.now();
    if (record.primitive && typeof record.primitive.updateText === 'function') {
      record.primitive.updateText(nextText);
    }
    if (changed) {
      this._emitDrawingsChanged();
      if (this._selectedRecordId === record.id) {
        this._emitSelectionChanged();
      }
    }
    return true;
  };

  AdvancedDrawingToolsManager.prototype._shouldUseNativeTextEditor = function () {
    return this.shouldUseDirectTouchInput() &&
      typeof window !== 'undefined' &&
      window.ReactNativeWebView &&
      typeof window.ReactNativeWebView.postMessage === 'function';
  };

  AdvancedDrawingToolsManager.prototype._beginNativeTextRecordEdit = function (record, geometry) {
    if (!this._shouldUseNativeTextEditor()) {
      return false;
    }
    var box = geometry && geometry.labelBox ? geometry.labelBox : null;
    this._textEditState = {
      recordId: record.id,
      input: null,
      native: true,
      originalText: record.text || record.label || 'Level'
    };
    safeNotify('DRAWING_TEXT_EDIT_REQUEST', {
      recordId: record.id,
      kind: record.kind,
      text: this._sanitizeTextRecordValue(record.text || record.label || 'Level'),
      label: record.label || 'Level',
      x: box ? Math.round(box.left) : undefined,
      y: box ? Math.round(box.top) : undefined,
      width: box ? Math.max(56, Math.round(box.width)) : undefined,
      height: box ? Math.max(24, Math.round(box.height)) : undefined
    });
    return true;
  };

  AdvancedDrawingToolsManager.prototype._isTextRecordEditable = function (record) {
    return !!record &&
      !!record.primitive &&
      (record.kind === 'textLevel' || typeof record.primitive.getTextEditGeometry === 'function') &&
      !record.locked &&
      !this._locked;
  };

  AdvancedDrawingToolsManager.prototype._registerDrawingDoubleTap = function (touch, recordId) {
    if (!touch || !recordId) return false;
    var now = Date.now();
    var last = this._lastDrawingTap;
    var dx = last ? touch.clientX - last.x : 0;
    var dy = last ? touch.clientY - last.y : 0;
    var isDoubleTap = !!last && last.recordId === recordId && now - last.time <= 420 && (dx * dx + dy * dy) <= 900;
    if (isDoubleTap) {
      this._lastDrawingTap = null;
      return true;
    }
    this._lastDrawingTap = { recordId: recordId, x: touch.clientX, y: touch.clientY, time: now };
    return false;
  };

  AdvancedDrawingToolsManager.prototype._registerEmptyChartDoubleTap = function (touch) {
    if (!touch) return false;
    var now = Date.now();
    var last = this._lastEmptyChartTap;
    var dx = last ? touch.clientX - last.x : 0;
    var dy = last ? touch.clientY - last.y : 0;
    var isDoubleTap = !!last && now - last.time <= 420 && (dx * dx + dy * dy) <= 900;
    if (isDoubleTap) {
      this._lastEmptyChartTap = null;
      return true;
    }
    this._lastEmptyChartTap = { x: touch.clientX, y: touch.clientY, time: now };
    return false;
  };

  AdvancedDrawingToolsManager.prototype._notifyDrawingActionMenu = function (record) {
    if (!record) return;
    safeNotify('DRAWING_ACTION_MENU_REQUEST', {
      recordId: record.id,
      kind: record.kind,
      label: record.label || record.kind,
      locked: !!record.locked,
      hidden: !record.visible
    });
  };

  AdvancedDrawingToolsManager.prototype._getChartHostViewportSize = function () {
    var host = this._chartHost;
    if (!host && typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
      try { host = document.getElementById('chart'); } catch (_hostErr) { host = null; }
    }
    if (host && isFiniteNumber(host.clientWidth) && host.clientWidth > 0 && isFiniteNumber(host.clientHeight) && host.clientHeight > 0) {
      this._cachedHostSize = { width: host.clientWidth, height: host.clientHeight };
      return this._cachedHostSize;
    }
    if (host && typeof host.getBoundingClientRect === 'function') {
      try {
        var rect = host.getBoundingClientRect();
        if (rect && isFiniteNumber(rect.width) && rect.width > 0 && isFiniteNumber(rect.height) && rect.height > 0) {
          this._cachedHostSize = { width: rect.width, height: rect.height };
          return this._cachedHostSize;
        }
      } catch (_rectErr) {}
    }
    if (this._cachedHostSize && this._cachedHostSize.width > 0 && this._cachedHostSize.height > 0) {
      return this._cachedHostSize;
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._lineIntersectsViewport = function (
    x1, y1, x2, y2, minX, minY, maxX, maxY, extendLeft, extendRight
  ) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    if (dx === 0 && dy === 0) {
      return x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY;
    }
    var t0 = extendLeft ? -Infinity : 0;
    var t1 = extendRight ? Infinity : 1;
    var edges = [
      [-dx, x1 - minX],
      [dx, maxX - x1],
      [-dy, y1 - minY],
      [dy, maxY - y1]
    ];
    for (var i = 0; i < 4; i += 1) {
      var p = edges[i][0];
      var q = edges[i][1];
      if (p === 0) {
        if (q < 0) return false;
      } else {
        var r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return t0 <= t1;
  };

  AdvancedDrawingToolsManager.prototype._isRecordInVisibleViewport = function (record) {
    if (!this._isRecordPresentationVisible(record) || !record.primitive || !Array.isArray(record.points) || record.points.length === 0) {
      return false;
    }
    var self = this;
    var resolveY = function (price) {
      if (!isFiniteNumber(price) || !self._series || typeof self._series.priceToCoordinate !== 'function') {
        return null;
      }
      try {
        var coord = self._series.priceToCoordinate(price);
        return isFiniteNumber(coord) ? coord : null;
      } catch (_priceErr) {
        return null;
      }
    };
    var resolveX = function (time) {
      if (time === null || time === undefined) return null;
      var coord = resolveCoordinateFromTime(self._chart, self._series, time);
      return isFiniteNumber(coord) ? coord : null;
    };

    var viewport = this._getChartHostViewportSize();
    var kind = record.kind;
    if (!viewport) {
      for (var fi = 0; fi < record.points.length; fi += 1) {
        var fpt = record.points[fi];
        if (!fpt) continue;
        if (kind === 'verticalLine') {
          if (resolveX(fpt.time) !== null) return true;
        } else if (resolveY(fpt.price) !== null) {
          return true;
        }
      }
      return false;
    }

    var margin = 24;
    var vxMin = -margin;
    var vxMax = viewport.width + margin;
    var vyMin = -margin;
    var vyMax = viewport.height + margin;

    if (kind === 'horizontalLine' || kind === 'textLevel') {
      var hy = resolveY(record.points[0].price);
      return hy !== null && hy >= vyMin && hy <= vyMax;
    }
    if (kind === 'horizontalRay') {
      var hrx = resolveX(record.points[0].time);
      var hry = resolveY(record.points[0].price);
      return hry !== null && hry >= vyMin && hry <= vyMax && hrx !== null && hrx <= vxMax;
    }
    if (kind === 'verticalLine') {
      var vx = resolveX(record.points[0].time);
      return vx !== null && vx >= vxMin && vx <= vxMax;
    }
    if ((kind === 'extendedLine' || kind === 'ray' || kind === 'trendline') && record.points.length >= 2) {
      var lx1 = resolveX(record.points[0].time);
      var ly1 = resolveY(record.points[0].price);
      var lx2 = resolveX(record.points[1].time);
      var ly2 = resolveY(record.points[1].price);
      if (lx1 !== null && ly1 !== null && lx2 !== null && ly2 !== null) {
        var extLeft = kind === 'extendedLine' || record.extendMode === 'left' || record.extendMode === 'both';
        var extRight = kind === 'extendedLine' || kind === 'ray' || record.extendMode === 'right' || record.extendMode === 'both';
        return this._lineIntersectsViewport(lx1, ly1, lx2, ly2, vxMin, vyMin, vxMax, vyMax, extLeft, extRight);
      }
      return false;
    }

    var minX = Infinity;
    var maxX = -Infinity;
    var minY = Infinity;
    var maxY = -Infinity;
    for (var pi = 0; pi < record.points.length; pi += 1) {
      var pt = record.points[pi];
      if (!pt) continue;
      var px = resolveX(pt.time);
      var py = resolveY(pt.price);
      if (px !== null) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
      }
      if (py !== null) {
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    if ((kind === 'prediction' || kind === 'shortPosition') && record.position && isFiniteNumber(record.position.stopPrice)) {
      var stopY = resolveY(record.position.stopPrice);
      if (stopY !== null) {
        if (stopY < minY) minY = stopY;
        if (stopY > maxY) maxY = stopY;
      }
    }
    if ((kind === 'fib' || kind === 'fibExtension') && Array.isArray(record.levels) && record.points.length >= 2) {
      var fp0 = record.points[0].price;
      var fp1 = record.points[1].price;
      var fBase = kind === 'fibExtension' && record.points.length >= 3 && isFiniteNumber(record.points[2].price) ? record.points[2].price : fp1;
      if (isFiniteNumber(fp0) && isFiniteNumber(fp1)) {
        var fSpan = fp1 - fp0;
        for (var li = 0; li < record.levels.length; li += 1) {
          var lvl = record.levels[li];
          if (!lvl || lvl.visible === false || !isFiniteNumber(lvl.value)) continue;
          var fyA = resolveY(record.reverse ? (fp0 + fSpan * lvl.value) : (fBase - fSpan * lvl.value));
          var fyB = resolveY(fp0 + fSpan * lvl.value);
          if (fyA !== null) {
            if (fyA < minY) minY = fyA;
            if (fyA > maxY) maxY = fyA;
          }
          if (fyB !== null) {
            if (fyB < minY) minY = fyB;
            if (fyB > maxY) maxY = fyB;
          }
        }
      }
    }
    if (minX === Infinity || minY === Infinity) {
      return false;
    }
    if (record.extendMode === 'left' || record.extendMode === 'both') {
      minX = Math.min(minX, 0);
    }
    if (record.extendMode === 'right' || record.extendMode === 'both') {
      maxX = Math.max(maxX, viewport.width);
    }
    if (kind === 'rectangle' && record.extendUntil && record.extendUntil !== 'none' && minX <= vxMax) {
      maxX = Math.max(maxX, viewport.width);
    }
    if ((kind === 'gannFan' || kind === 'pitchfork') && record.points.length >= 2) {
      var gx0 = resolveX(record.points[0].time);
      var gx1 = resolveX(record.points[1].time);
      if (gx0 !== null && gx1 !== null) {
        if (gx1 >= gx0 && minX <= vxMax) maxX = Math.max(maxX, viewport.width);
        if (gx1 < gx0 && maxX >= vxMin) minX = Math.min(minX, 0);
      }
    }
    return maxX >= vxMin && minX <= vxMax && maxY >= vyMin && minY <= vyMax;
  };

  AdvancedDrawingToolsManager.prototype._getVisibleDrawingCount = function () {
    if (this._hidden || !Array.isArray(this._records) || this._records.length === 0) {
      return 0;
    }
    var visibleCount = 0;
    for (var i = 0; i < this._records.length; i += 1) {
      if (this._isRecordInVisibleViewport(this._records[i])) {
        visibleCount += 1;
      }
    }
    return visibleCount;
  };

  AdvancedDrawingToolsManager.prototype._notifyDrawingQuickActions = function () {
    var visibleCount = this._getVisibleDrawingCount();
    if (visibleCount <= 0) {
      return;
    }
    safeNotify('DRAWING_QUICK_ACTIONS_REQUEST', {
      drawingCount: this._records.length,
      visibleDrawingCount: visibleCount
    });
  };

  AdvancedDrawingToolsManager.prototype._handleHostDoubleClick = function (event) {
    var point = this._resolveHostEventPoint(event);
    if (!point) {
      return;
    }
    var hit = this._hitTestEditableDrawingAtPoint(point);
    if (!hit || !hit.record) {
      if (this._getVisibleDrawingCount() > 0) {
        this._consumeTouchEvent(event);
        this._suppressHostTapMenu();
        this._notifyDrawingQuickActions();
      }
      return;
    }
    this._consumeTouchEvent(event);
    this._selectRecord(hit.record.id);
    if (this._isTextRecordEditable(hit.record)) {
      this._beginTextRecordEdit(hit.record);
      return;
    }
    this._notifyDrawingActionMenu(hit.record);
  };

  AdvancedDrawingToolsManager.prototype._handleTextEditDocumentPointer = function (event) {
    var state = this._textEditState;
    if (!state || !state.input) {
      return;
    }
    if (event && event.target === state.input) {
      return;
    }
    this._endTextRecordEdit(true);
  };

  AdvancedDrawingToolsManager.prototype._beginTextRecordEdit = function (record) {
    if (!this._isTextRecordEditable(record) || typeof document === 'undefined') {
      return false;
    }
    if (!this._chartHost) {
      this._bindTouchBridge();
    }
    if (!this._chartHost) {
      return false;
    }
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    if (record.primitive && typeof record.primitive.updateAllViews === 'function') {
      record.primitive.updateAllViews();
    }
    if (
      record.primitive &&
      typeof record.primitive.setFallbackPaneSize === 'function'
    ) {
      try {
        var metrics = this._getCrosshairMetrics();
        record.primitive.setFallbackPaneSize(metrics.paneWidth, metrics.paneHeight);
      } catch (_metricsError) {}
    }
    var geometry = record.primitive && typeof record.primitive.getTextEditGeometry === 'function'
      ? record.primitive.getTextEditGeometry()
      : null;
    if (!geometry || !geometry.labelBox) {
      return false;
    }
    if (this._beginNativeTextRecordEdit(record, geometry)) {
      return true;
    }
    var style = record.primitive && typeof record.primitive.getTextEditStyle === 'function'
      ? record.primitive.getTextEditStyle()
      : {};
    var box = geometry.labelBox;
    var input = document.createElement('input');
    if (!input || typeof input.addEventListener !== 'function') {
      return false;
    }
    input.type = 'text';
    input.inputMode = 'text';
    input.autocapitalize = 'off';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 120;
    input.value = this._sanitizeTextRecordValue(record.text || record.label || 'Level');
    this._applyElementStyles(input, {
      position: 'absolute',
      left: Math.round(box.left) + 'px',
      top: Math.round(box.top) + 'px',
      width: Math.max(56, Math.round(box.width)) + 'px',
      height: Math.max(24, Math.round(box.height)) + 'px',
      zIndex: '70',
      boxSizing: 'border-box',
      padding: style.padding || '3px 6px',
      border: style.border || '1px solid #5B9DFF',
      borderRadius: style.borderRadius || '4px',
      outline: 'none',
      background: style.background || 'rgba(15, 23, 42, 0.96)',
      color: style.color || '#FFFFFF',
      font: style.font || '700 12px Arial, sans-serif',
      lineHeight: style.lineHeight || '16px',
      textAlign: style.textAlign || 'left',
      pointerEvents: 'auto',
      boxShadow: '0 6px 16px rgba(0, 0, 0, 0.28)'
    });
    var manager = this;
    var keyHandler = function (keyboardEvent) {
      var key = keyboardEvent && typeof keyboardEvent.key === 'string' ? keyboardEvent.key : '';
      if (key === 'Enter') {
        manager._consumeTouchEvent(keyboardEvent);
        manager._endTextRecordEdit(true);
        return;
      }
      if (key === 'Escape' || key === 'Esc') {
        manager._consumeTouchEvent(keyboardEvent);
        manager._endTextRecordEdit(false);
        return;
      }
      if (keyboardEvent && typeof keyboardEvent.stopPropagation === 'function') {
        keyboardEvent.stopPropagation();
      }
    };
    var blurHandler = function () {
      manager._endTextRecordEdit(true);
    };
    input.addEventListener('keydown', keyHandler, true);
    input.addEventListener('blur', blurHandler, false);
    this._textEditState = {
      recordId: record.id,
      input: input,
      originalText: record.text || '',
      keyHandler: keyHandler,
      blurHandler: blurHandler
    };
    this._chartHost.appendChild(input);
    try {
      document.addEventListener('mousedown', this._handleTextEditDocumentPointer, true);
      document.addEventListener('touchstart', this._handleTextEditDocumentPointer, true);
    } catch (_listenerError) {}
    // Android WebView only opens the keyboard reliably when focus happens in the
    // same user-gesture call stack. The timeout below is just a safety refocus.
    try {
      input.focus();
      input.select();
    } catch (_immediateFocusError) {}
    setTimeout(function () {
      try {
        input.focus();
        input.select();
      } catch (_focusError) {}
    }, 0);
    return true;
  };

  AdvancedDrawingToolsManager.prototype._endTextRecordEdit = function (commit) {
    var state = this._textEditState;
    if (!state) {
      return;
    }
    this._textEditState = null;
    try {
      if (typeof document !== 'undefined') {
        document.removeEventListener('mousedown', this._handleTextEditDocumentPointer, true);
        document.removeEventListener('touchstart', this._handleTextEditDocumentPointer, true);
      }
    } catch (_listenerError) {}
    var input = state.input;
    if (input) {
      try { input.removeEventListener('keydown', state.keyHandler, true); } catch (_keyError) {}
      try { input.removeEventListener('blur', state.blurHandler, false); } catch (_blurError) {}
      try {
        if (input.parentNode) input.parentNode.removeChild(input);
      } catch (_removeError) {}
    }
    var record = this._findRecordById(state.recordId);
    if (!record) {
      return;
    }
    var nextText = commit ? this._sanitizeTextRecordValue(input ? input.value : state.originalText) : state.originalText;
    if (!nextText) {
      nextText = state.originalText || 'Level';
    }
    this._commitTextRecordValue(record, nextText);
  };

  AdvancedDrawingToolsManager.prototype.applyTextRecordEdit = function (recordId, value) {
    var record = this._findRecordById(recordId);
    if (!this._isTextRecordEditable(record)) {
      return false;
    }
    this._textEditState = null;
    return this._commitTextRecordValue(record, value);
  };

  AdvancedDrawingToolsManager.prototype.cancelTextRecordEdit = function (recordId) {
    if (this._textEditState && (!recordId || this._textEditState.recordId === recordId)) {
      this._endTextRecordEdit(false);
    }
  };

  AdvancedDrawingToolsManager.prototype._handleTouchStart = function (event) {
    var activeTouchCount = (event.touches && typeof event.touches.length === 'number') ? event.touches.length : 1;
    if (activeTouchCount >= 2) {
      // A second finger landed -> this gesture is a pinch/zoom. Mark it and undo
      // any crosshair the first finger transiently showed (unless the user had
      // already locked it on purpose). Kept true until all fingers lift.
      this._markPinch();
      if (!this._crosshairLocked && !this._isRegularCrosshairInspector()) {
        this._hideCrosshairOverlay();
      }
    } else {
      // Genuine fresh single-finger gesture (only one finger on screen).
      this._gestureHadMultitouch = false;
      this._gestureToolActed = false;
    }

    if (this._activeTool === 'crosshair' && this.shouldUseDirectTouchInput()) {
      if (this._gestureHadMultitouch || (event.touches && event.touches.length > 1)) {
        this._activeTouchId = null;
        return;
      }
      var crosshairTouch = this._findTrackedTouch(event.changedTouches || event.touches);
      if (!crosshairTouch) {
        return;
      }
      this._ignoreCrosshairClickUntil = Date.now() + 650;
      this._suppressHostTapMenu();
      this._activeTouchId = crosshairTouch.identifier;
      this._touchDidMove = false;
      this._touchStartX = crosshairTouch.clientX;
      this._touchStartY = crosshairTouch.clientY;
      var crosshairHitParam = this._buildSyntheticPointerParam(crosshairTouch, { snap: false });
      var crosshairParam = this._buildSyntheticPointerParam(crosshairTouch);
      if (crosshairHitParam) {
        var textHit = this._hitTestEditableDrawingAtPoint(crosshairHitParam.point);
        if (textHit && textHit.part === 'label' && this._isTextRecordEditable(textHit.record)) {
          var now = Date.now();
          var lastTap = this._lastTextEditTap;
          var sameRecord = lastTap && lastTap.recordId === textHit.record.id;
          var dx = lastTap ? crosshairTouch.clientX - lastTap.x : 0;
          var dy = lastTap ? crosshairTouch.clientY - lastTap.y : 0;
          var isDoubleTap = sameRecord && now - lastTap.time <= 420 && (dx * dx + dy * dy) <= 900;
          if (isDoubleTap) {
            this._lastTextEditTap = null;
            this._touchGestureMode = 'text-edit';
            this._lastTouchParam = crosshairHitParam;
            this._crosshairLocked = false;
            this._hideCrosshairOverlay();
            this._selectRecord(textHit.record.id);
            this._beginTextRecordEdit(textHit.record);
            this._consumeTouchEvent(event);
            return;
          }
          this._lastTextEditTap = {
            recordId: textHit.record.id,
            x: crosshairTouch.clientX,
            y: crosshairTouch.clientY,
            time: now
          };
        } else {
          this._lastTextEditTap = null;
        }
        if (textHit && textHit.record && this._registerDrawingDoubleTap(crosshairTouch, textHit.record.id)) {
          this._lastTouchParam = crosshairHitParam;
          this._crosshairLocked = false;
          this._hideCrosshairOverlay();
          this._selectRecord(textHit.record.id);
          this._notifyDrawingActionMenu(textHit.record);
          this._consumeTouchEvent(event);
          return;
        }
        if (!textHit) {
          this._lastDrawingTap = null;
        }
      }
      if (crosshairHitParam && this._beginLineEdit(crosshairHitParam)) {
        this._touchGestureMode = this._lineEditState ? 'line-edit' : 'idle';
        this._lastTouchParam = crosshairHitParam;
        this._crosshairLocked = false;
        this._hideCrosshairOverlay();
        this._consumeTouchEvent(event);
        return;
      }
      if (this._isRegularCrosshairInspector()) {
        if (!this._lastCrosshairParam) this._showCenteredCrosshair();
        this._regularCrosshairGestureOrigin = this._lastCrosshairParam
          ? this._resolveCrosshairState({ point: this._lastCrosshairParam.point, time: null })
          : null;
        this._lastTouchParam = this._lastCrosshairParam;
        return;
      }
      if (crosshairParam) {
        this._lastTouchParam = crosshairParam;
        this._updateCrosshairOverlay(crosshairParam, true);
      }
      return;
    }

    if (
      // Browse-like state: 'none' AND armed-but-idle tools (after a non-sticky
      // drawing commits, the engine exits to 'none' with the new drawing selected
      // so users can immediately drag handles/body or tap outside to deselect).
      this._activeTool !== 'crosshair' &&
      !this._isDrawingToolActive() &&
      this.shouldUseDirectTouchInput() &&
      !this._gestureHadMultitouch &&
      !(event.touches && event.touches.length > 1)
    ) {
      var browseTouch = this._findTrackedTouch(event.changedTouches || event.touches);
      if (browseTouch) {
        this._activeTouchId = browseTouch.identifier;
        this._touchDidMove = false;
        this._touchStartX = browseTouch.clientX;
        this._touchStartY = browseTouch.clientY;
        this._browseTapRecordId = null;
        var browseParam = this._buildSyntheticPointerParam(browseTouch, { snap: false });
        var browseHit = browseParam ? this._hitTestEditableDrawingAtPoint(browseParam.point) : null;
        if (browseHit && browseHit.record) {
          this._lastEmptyChartTap = null;
          // Suppress host tap radial immediately on any hit so tapping a drawing
          // never pops up the chart's radial menu or swallows a double-tap.
          this._suppressHostTapMenu();
          if (this._registerDrawingDoubleTap(browseTouch, browseHit.record.id)) {
            this._touchGestureMode = 'idle';
            this._selectRecord(browseHit.record.id);
            this._notifyDrawingActionMenu(browseHit.record);
            this._consumeTouchEvent(event);
            return;
          }
          // Touch-down on a handle (or non-filled-shape body) of the currently selected unlocked
          // drawing immediately enters live drag-edit and locks chart panning. Panning over the
          // interior of an ellipse/rectangle/channel leaves chart scrolling unblocked so ordinary
          // pans never accidentally drag the shape.
          if (
            browseHit.record.id === this._selectedRecordId &&
            !browseHit.record.locked &&
            !this._locked &&
            !this._isFilledShapeBodyHit(browseHit) &&
            this._beginLineEdit(browseParam, browseHit)
          ) {
            this._touchGestureMode = this._lineEditState ? 'line-edit' : 'idle';
            this._lastTouchParam = browseParam;
            this._consumeTouchEvent(event);
            return;
          }
          // Touch-down on an unselected (or locked) drawing: leave chart pan
          // unblocked if the user drags, and select it on a clean short tap.
          this._touchGestureMode = 'browse-tap-drawing';
          this._browseTapRecordId = browseHit.record.id;
          return;
        } else {
          this._lastDrawingTap = null;
          if (this._getVisibleDrawingCount() > 0) {
            if (this._registerEmptyChartDoubleTap(browseTouch)) {
              this._touchGestureMode = 'idle';
              this._suppressHostTapMenu();
              this._notifyDrawingQuickActions();
              this._consumeTouchEvent(event);
              return;
            }
          } else {
            this._lastEmptyChartTap = null;
          }
          if (this._selectedRecordId) {
            // Leave chart pan unblocked if the user drags; deselect on a clean tap.
            this._touchGestureMode = 'browse-tap-empty';
          } else {
            this._touchGestureMode = 'idle';
            this._activeTouchId = null;
          }
          return;
        }
      }
    }

    var tool = this._getActiveTouchTool();
    if (!tool || !this.shouldUseDirectTouchInput()) {
      return;
    }

    if (this._gestureHadMultitouch || (event.touches && event.touches.length > 1)) {
      this._activeTouchId = null;
      return;
    }

    var touch = this._findTrackedTouch(event.changedTouches || event.touches);
    if (!touch) {
      return;
    }

    this._suppressHostTapMenu();
    this._activeTouchId = touch.identifier;
    // Snapshot before the tool acts so a pinch that follows this first finger can
    // roll back whatever it started/committed (e.g. a single-tap Level).
    this._gestureDrawingBaseline = this._records.length;
    this._gestureUndoDepthBaseline = Array.isArray(this._undoSnapshots) ? this._undoSnapshots.length : 0;
    this._gestureRedoDepthBaseline = Array.isArray(this._redoSnapshots) ? this._redoSnapshots.length : 0;
    this._gestureToolActed = true;
    var param = this._buildSyntheticPointerParam(touch);
    this._touchDidMove = false;
    var hasPreviewHandler = typeof tool._handleMove === 'function';
    var existingPointCount = Array.isArray(tool._points) ? tool._points.length : 0;
    if (hasPreviewHandler && existingPointCount === 0) {
      this._touchGestureMode = 'drag-from-first-anchor';
    } else if (hasPreviewHandler && existingPointCount === 1) {
      this._touchGestureMode = 'commit-second-anchor';
    } else {
      this._touchGestureMode = 'click';
    }

    if (param) {
      this._lastTouchParam = param;
      this._updateCrosshairOverlay(param, true);
      if (this._touchGestureMode === 'drag-from-first-anchor') {
        if (typeof tool._handleClick === 'function') {
          tool._handleClick(param);
        }
      } else if (this._touchGestureMode === 'commit-second-anchor' && hasPreviewHandler) {
        tool._handleMove(param);
      } else if (typeof tool._handleClick === 'function') {
        tool._handleClick(param);
      }
    }
    this._consumeTouchEvent(event);
  };

  AdvancedDrawingToolsManager.prototype._handleTouchMove = function (event) {
    if (this._gestureHadMultitouch || (event.touches && event.touches.length > 1)) {
      // Pinch/zoom in progress -- never drive the crosshair or a drawing from it.
      this._markPinch();
      return;
    }

    if (this._lineEditState && this.shouldUseDirectTouchInput()) {
      var editTouch = this._findTrackedTouch(event.touches || event.changedTouches);
      if (!editTouch) {
        return;
      }
      var isHandleDrag = this._lineEditState.part !== 'body' &&
        this._lineEditState.part !== 'border' &&
        this._lineEditState.part !== 'label';
      var editParam = this._buildSyntheticPointerParam(editTouch, { snap: isHandleDrag });
      if (editParam) {
        this._lastTouchParam = editParam;
        this._touchDidMove = true;
        this._lastDrawingTap = null;
        this._lastTextEditTap = null;
        this._updateLineEdit(editParam, { snap: isHandleDrag });
      }
      this._consumeTouchEvent(event);
      return;
    }

    if (
      (this._touchGestureMode === 'browse-tap-drawing' || this._touchGestureMode === 'browse-tap-empty') &&
      this.shouldUseDirectTouchInput()
    ) {
      var browseMoveTouch = this._findTrackedTouch(event.touches || event.changedTouches);
      if (browseMoveTouch) {
        var bdx = browseMoveTouch.clientX - this._touchStartX;
        var bdy = browseMoveTouch.clientY - this._touchStartY;
        if ((bdx * bdx + bdy * bdy) > 64) {
          this._touchDidMove = true;
          this._browseTapRecordId = null;
          this._touchGestureMode = 'idle';
        }
      }
      return;
    }

    if (this._activeTool === 'crosshair' && this.shouldUseDirectTouchInput()) {
      var crosshairTouch = this._findTrackedTouch(event.touches || event.changedTouches);
      if (!crosshairTouch) {
        return;
      }
      if (this._isRegularCrosshairInspector()) {
        var relativeDx = crosshairTouch.clientX - this._touchStartX;
        var relativeDy = crosshairTouch.clientY - this._touchStartY;
        if (relativeDx * relativeDx + relativeDy * relativeDy > 36) this._touchDidMove = true;
        var relativeParam = this._buildRegularCrosshairDragParam(crosshairTouch);
        if (relativeParam) {
          this._lastTouchParam = relativeParam;
          this._updateCrosshairOverlay(relativeParam, true);
        }
        return;
      }
      var crosshairParam = this._buildSyntheticPointerParam(crosshairTouch);
      if (crosshairParam) {
        var dx = crosshairTouch.clientX - this._touchStartX;
        var dy = crosshairTouch.clientY - this._touchStartY;
        if ((dx * dx + dy * dy) > 144) {
          this._touchDidMove = true;
        }
        if (!this._touchDidMove) {
          return;
        }
        this._lastTouchParam = crosshairParam;
        this._updateCrosshairOverlay(crosshairParam, true);
      }
      return;
    }

    var tool = this._getActiveTouchTool();
    if (!tool || !this.shouldUseDirectTouchInput()) {
      return;
    }

    var touch = this._findTrackedTouch(event.touches || event.changedTouches);
    if (!touch) {
      return;
    }

    var param = this._buildSyntheticPointerParam(touch);
    if (param && typeof tool._handleMove === 'function') {
      this._lastTouchParam = param;
      this._touchDidMove = true;
      this._updateCrosshairOverlay(param, true);
      tool._handleMove(param);
    }
    this._consumeTouchEvent(event);
  };

  AdvancedDrawingToolsManager.prototype._handleTouchEnd = function (event) {
    var remainingTouches = (event.touches && typeof event.touches.length === 'number') ? event.touches.length : 0;
    if (this._gestureHadMultitouch) {
      // A finger lifted from a pinch/zoom. Do NOT treat it as a crosshair tap
      // (which would toggle the LOCK overlay on). Just clear transient state.
      this._activeTouchId = null;
      this._lastTouchParam = null;
      this._touchDidMove = false;
      this._touchGestureMode = 'idle';
      if (this._activeTool === 'crosshair' && !this._crosshairLocked && !this._isRegularCrosshairInspector()) {
        this._hideCrosshairOverlay();
      }
      if (remainingTouches === 0) {
        // Whole gesture finished -- arm the next one as a fresh single touch.
        this._gestureHadMultitouch = false;
        this._gestureToolActed = false;
      }
      return;
    }

    // A clean (non-pinch) gesture is ending. Once the last finger lifts, the tool
    // action is committed and final -- clear the rollback arm so a later
    // simultaneous two-finger pinch can never undo this finished drawing.
    if (remainingTouches === 0) {
      this._gestureToolActed = false;
    }

    if (this._touchGestureMode === 'text-edit') {
      this._touchGestureMode = 'idle';
      this._touchDidMove = false;
      this._activeTouchId = null;
      this._lastTouchParam = null;
      this._consumeTouchEvent(event);
      return;
    }

    if (this._lineEditState && this.shouldUseDirectTouchInput()) {
      var completedEditState = this._lineEditState;
      var editTouch = this._findTrackedTouch(event.changedTouches || event.touches);
      var isHandleEndDrag = completedEditState &&
        completedEditState.part !== 'body' &&
        completedEditState.part !== 'border' &&
        completedEditState.part !== 'label';
      var editParam = editTouch
        ? this._buildSyntheticPointerParam(editTouch, { snap: isHandleEndDrag })
        : this._lastTouchParam;
      if (editParam && this._touchDidMove) {
        this._updateLineEdit(editParam, { snap: isHandleEndDrag });
      }
      var editRecord = completedEditState ? this._findRecordById(completedEditState.recordId) : null;
      var shouldOpenTextEditor = completedEditState &&
        completedEditState.part === 'label' &&
        !completedEditState.moved &&
        !this._touchDidMove &&
        this._isTextRecordEditable(editRecord);
      this._endLineEdit(true);
      this._touchGestureMode = 'idle';
      this._browseTapRecordId = null;
      this._touchDidMove = false;
      this._activeTouchId = null;
      this._lastTouchParam = null;
      if (shouldOpenTextEditor && editRecord) {
        this._lastTextEditTap = null;
        this._selectRecord(editRecord.id);
        this._beginTextRecordEdit(editRecord);
      }
      this._consumeTouchEvent(event);
      return;
    }

    if (
      (this._touchGestureMode === 'browse-tap-drawing' || this._touchGestureMode === 'browse-tap-empty') &&
      this.shouldUseDirectTouchInput()
    ) {
      var browseEndMode = this._touchGestureMode;
      var browseTapRecordId = this._browseTapRecordId;
      var browseEndTouch = this._findTrackedTouch(event.changedTouches || event.touches);
      var browseMoved = this._touchDidMove;
      if (!browseMoved && browseEndTouch) {
        var bedx = browseEndTouch.clientX - this._touchStartX;
        var bedy = browseEndTouch.clientY - this._touchStartY;
        if ((bedx * bedx + bedy * bedy) > 64) {
          browseMoved = true;
        }
      }
      this._touchGestureMode = 'idle';
      this._browseTapRecordId = null;
      this._touchDidMove = false;
      this._activeTouchId = null;
      this._lastTouchParam = null;
      if (!browseMoved) {
        if (browseEndMode === 'browse-tap-drawing' && browseTapRecordId) {
          this._suppressHostTapMenu();
          this._selectRecord(browseTapRecordId);
        } else if (browseEndMode === 'browse-tap-empty' && this._selectedRecordId) {
          this._suppressHostTapMenu();
          this.clearSelection();
        }
      }
      return;
    }

    if (this._activeTool === 'crosshair' && this.shouldUseDirectTouchInput()) {
      var crosshairTouch = this._findTrackedTouch(event.changedTouches || event.touches);
      var crosshairParam = crosshairTouch ? this._buildSyntheticPointerParam(crosshairTouch) : this._lastTouchParam;
      if (this._isRegularCrosshairInspector()) {
        this._ignoreCrosshairClickUntil = Date.now() + 650;
        this._suppressHostTapMenu();
        if (crosshairTouch) {
          var endDx = crosshairTouch.clientX - this._touchStartX;
          var endDy = crosshairTouch.clientY - this._touchStartY;
          if (endDx * endDx + endDy * endDy > 36) this._touchDidMove = true;
        }
        if (this._touchDidMove) {
          var endParam = crosshairTouch ? this._buildRegularCrosshairDragParam(crosshairTouch) : this._lastTouchParam;
          if (endParam) this._updateCrosshairOverlay(endParam, true);
        } else if (crosshairParam) {
          var tapParam = crosshairTouch
            ? this._buildSyntheticPointerParam(crosshairTouch, { snap: false })
            : crosshairParam;
          this._handleRegularCrosshairTap(tapParam, this._regularCrosshairGestureOrigin);
        }
        this._activeTouchId = null;
        this._lastTouchParam = null;
        this._touchDidMove = false;
        this._regularCrosshairGestureOrigin = null;
        return;
      }
      if (crosshairParam) {
        this._lastTouchParam = crosshairParam;
        this._updateCrosshairOverlay(crosshairParam, true);
      }
      if (!this._touchDidMove) {
        this._ignoreCrosshairClickUntil = Date.now() + 650;
        this._suppressHostTapMenu();
        this._crosshairLocked = !this._crosshairLocked;
        if (this._crosshairLocked && crosshairParam) {
          this._updateCrosshairOverlay(crosshairParam, true);
        } else {
          this._hideCrosshairOverlay();
        }
      } else if (!this._crosshairLocked) {
        this._hideCrosshairOverlay();
      }
      this._activeTouchId = null;
      this._lastTouchParam = null;
      this._touchDidMove = false;
      return;
    }

    var tool = this._getActiveTouchTool();
    if (!tool || !this.shouldUseDirectTouchInput()) {
      this._touchGestureMode = 'idle';
      this._touchDidMove = false;
      this._activeTouchId = null;
      this._lastTouchParam = null;
      return;
    }

    var touch = this._findTrackedTouch(event.changedTouches || event.touches);
    var param = touch ? this._buildSyntheticPointerParam(touch) : this._lastTouchParam;
    if (!param) {
      this._activeTouchId = null;
      return;
    }

    var shouldCommitOnRelease = (
      this._touchGestureMode === 'commit-second-anchor' ||
      (this._touchGestureMode === 'drag-from-first-anchor' && this._touchDidMove)
    );
    if (shouldCommitOnRelease && param && typeof tool._handleClick === 'function') {
      this._updateCrosshairOverlay(param, true);
      tool._handleClick(param);
    }

    this._touchGestureMode = 'idle';
    this._touchDidMove = false;
    this._activeTouchId = null;
    this._lastTouchParam = null;
    this._regularCrosshairGestureOrigin = null;
    this._consumeTouchEvent(event);
  };

  AdvancedDrawingToolsManager.prototype._handleTouchCancel = function (event) {
    var ownedByDrawingOrEdit = Boolean(
      this._lineEditState ||
      this._isDrawingToolActive() ||
      this._touchGestureMode === 'text-edit' ||
      this._touchGestureMode === 'line-edit' ||
      this._touchGestureMode === 'drag-from-first-anchor' ||
      this._touchGestureMode === 'commit-second-anchor'
    );
    if (this._lineEditState) {
      this._endLineEdit(false);
    }
    this._touchGestureMode = 'idle';
    this._browseTapRecordId = null;
    this._touchDidMove = false;
    this._activeTouchId = null;
    this._lastTouchParam = null;
    this._lastTextEditTap = null;
    var cancelRemaining = (event && event.touches && typeof event.touches.length === 'number') ? event.touches.length : 0;
    if (cancelRemaining === 0) {
      this._gestureHadMultitouch = false;
      this._gestureToolActed = false;
    }
    if (this._activeTool === 'crosshair') {
      if (!this._crosshairLocked && !this._isRegularCrosshairInspector()) {
        this._hideCrosshairOverlay();
      }
      return;
    }
    // Never swallow browser touchcancel during normal chart scrolling/browsing so
    // Lightweight Charts and the host scroll handlers can always unwind touch locks.
    if (ownedByDrawingOrEdit) {
      this._consumeTouchEvent(event);
    }
  };

  AdvancedDrawingToolsManager.prototype._applyChartInteractionMode = function () {
    if (!this._chart || typeof this._chart.applyOptions !== 'function') {
      return;
    }

    this._bindTouchBridge();
    // An in-progress drag-edit of an existing drawing owns the gesture just
    // like drawing-tool creation does -- the chart must not pan beneath it.
    var drawingMode = this._isDrawingToolActive() || !!this._lineEditState;
    var interactionLocked = drawingMode || this._activeTool === 'crosshair';

    if (this._chartHost && !this._lineEditState) {
      // Never rewrite touch-action while a drag-edit gesture is live: the
      // browser cancels the active pointer stream when the value flips,
      // which aborts the edit. Crosshair mode needs 'none' as well -- with
      // 'manipulation' the WebView claims drawing drag-edits as a native
      // gesture and fires pointercancel mid-drag.
      try {
        var lockedTouchMode = interactionLocked;
        // RTX5 owns both the normal chart-body pan stream and drawing drags.
        // Keeping touch-action at "none" before pointerdown prevents Android
        // WebView from claiming a vertical gesture and firing pointercancel
        // after only the first few pixels. Lightweight Charts still receives
        // the JavaScript touch stream for horizontal movement and pinch zoom.
        this._chartHost.style.touchAction = 'none';
        this._chartHost.style.userSelect = lockedTouchMode ? 'none' : '';
        this._chartHost.style.webkitUserSelect = lockedTouchMode ? 'none' : '';
        this._chartHost.style.webkitTouchCallout = 'none';
      } catch (_error) {}
    }

    try {
      this._chart.applyOptions({
        handleScroll: interactionLocked
          ? {
              mouseWheel: false,
              pressedMouseMove: false,
              horzTouchDrag: false,
              vertTouchDrag: false
            }
          : {
              mouseWheel: true,
              pressedMouseMove: true,
              horzTouchDrag: true,
              // RTX5's own gesture handler owns chart-body vertical panning
              // (and enforces the Auto-scale toggle); lightweight-charts'
              // native vertical touch drag must stay off or it pans the pane
              // through the parallel touch-event stream with stale axis labels.
              vertTouchDrag: false
            },
        handleScale: interactionLocked
          ? {
              mouseWheel: false,
              pinch: false,
              axisPressedMouseMove: false
            }
          : {
              mouseWheel: true,
              pinch: true,
              axisPressedMouseMove: {
                time: true,
                price: false
              }
            }
      });
    } catch (_error) {}
  };

  AdvancedDrawingToolsManager.prototype._nextLabel = function (kind) {
    var next = (this._drawingCounter[kind] || 0) + 1;
    this._drawingCounter[kind] = next;
    return defaultLabel(kind, next);
  };

  AdvancedDrawingToolsManager.prototype._requiredPointCount = function (kind) {
    var spec = ENHANCED_DRAWING_TOOL_SPECS_BY_KIND[kind];
    return spec && typeof spec.requiredPointCount === 'number' ? spec.requiredPointCount : 0;
  };

  AdvancedDrawingToolsManager.prototype._maxPointCount = function (kind) {
    var spec = ENHANCED_DRAWING_TOOL_SPECS_BY_KIND[kind];
    var requiredPointCount = this._requiredPointCount(kind);
    return spec && typeof spec.maxPointCount === 'number' && spec.maxPointCount >= requiredPointCount
      ? spec.maxPointCount
      : requiredPointCount;
  };

  AdvancedDrawingToolsManager.prototype._detachRecord = function (record) {
    if (!record || !record.primitive) return;
    try { this._series.detachPrimitive(record.primitive); } catch (_error) {}
  };

  AdvancedDrawingToolsManager.prototype._findRecordById = function (id) {
    if (!id) return null;
    for (var i = 0; i < this._records.length; i += 1) {
      if (this._records[i].id === id) return this._records[i];
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._isRecordPresentationVisible = function (record) {
    // TradingView parity: completed drawings stay visible no matter which
    // tool is armed (or none at all). Only the explicit hide-all toggle and
    // the per-record visible flag control presentation.
    return !!(record && record.visible && !this._hidden);
  };

  AdvancedDrawingToolsManager.prototype._applyRecordPresentationVisibility = function (record) {
    if (!record || !record.primitive) return false;
    var visible = this._isRecordPresentationVisible(record);
    record.displayVisible = visible;
    if (typeof record.primitive.setVisible === 'function') {
      record.primitive.setVisible(visible);
    }
    if (!visible) {
      if (typeof record.primitive.setHovered === 'function') {
        record.primitive.setHovered(false);
      }
      if (typeof record.primitive.setSelected === 'function') {
        record.primitive.setSelected(false);
      }
    } else if (typeof record.primitive.setSelected === 'function') {
      record.primitive.setSelected(!!record.selected);
    }
    return visible;
  };

  AdvancedDrawingToolsManager.prototype._refreshRecordPresentationVisibility = function () {
    var selectedStillVisible = false;
    this._records.forEach(function (record) {
      var visible = this._applyRecordPresentationVisibility(record);
      if (visible && record.id === this._selectedRecordId) {
        selectedStillVisible = true;
      }
    }, this);
    if (this._selectedRecordId && !selectedStillVisible) {
      this._selectedRecordId = null;
    }
  };

  AdvancedDrawingToolsManager.prototype._setHoveredRecord = function (id) {
    var nextId = id || null;
    if (this._hoveredRecordId === nextId) return;
    var prevId = this._hoveredRecordId;
    this._hoveredRecordId = nextId;
    if (prevId) {
      var prevRecord = this._findRecordById(prevId);
      if (prevRecord && prevRecord.primitive && typeof prevRecord.primitive.setHovered === 'function') {
        prevRecord.primitive.setHovered(false);
      }
    }
    if (nextId) {
      var nextRecord = this._findRecordById(nextId);
      if (nextRecord && nextRecord.primitive && typeof nextRecord.primitive.setHovered === 'function') {
        nextRecord.primitive.setHovered(this._isRecordPresentationVisible(nextRecord));
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._emitSelectionChanged = function () {
    var record = this._selectedRecordId ? this._findRecordById(this._selectedRecordId) : null;
    safeNotify('DRAWING_SELECTION_CHANGED', {
      selectedDrawingId: record ? record.id : null,
      drawing: record ? this._serializeRecordForHost(record) : null
    });
  };

  AdvancedDrawingToolsManager.prototype._selectRecord = function (id) {
    var prevId = this._selectedRecordId;
    var requested = id ? this._findRecordById(id) : null;
    var selectedId = requested && this._isRecordPresentationVisible(requested) ? id : null;
    var changed = prevId !== selectedId;
    this._selectedRecordId = selectedId;
    if (prevId && prevId !== selectedId) {
      var prevRecord = this._findRecordById(prevId);
      if (prevRecord) {
        if (prevRecord.selected) changed = true;
        prevRecord.selected = false;
        if (prevRecord.primitive && typeof prevRecord.primitive.setSelected === 'function') {
          prevRecord.primitive.setSelected(false);
        }
      }
    }
    if (selectedId && requested) {
      if (!requested.selected) changed = true;
      requested.selected = true;
      if (requested.primitive && typeof requested.primitive.setSelected === 'function') {
        requested.primitive.setSelected(true);
      }
    }
    for (var i = 0; i < this._records.length; i += 1) {
      var rec = this._records[i];
      if (rec.id !== selectedId && rec.selected) {
        changed = true;
        rec.selected = false;
        if (rec.primitive && typeof rec.primitive.setSelected === 'function') {
          rec.primitive.setSelected(false);
        }
      }
    }
    if (changed) {
      this._emitDrawingsChanged();
      this._emitSelectionChanged();
    }
  };

  AdvancedDrawingToolsManager.prototype._removeSelectedRecord = function () {
    var selectedId = this._selectedRecordId;
    if (!selectedId) return;
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    var removed = false;
    this._records = this._records.filter(function (record) {
      if (record.id !== selectedId) return true;
      if (!removed) {
        this._pushUndoSnapshot();
      }
      this._detachRecord(record);
      removed = true;
      return false;
    }, this);
    this._selectedRecordId = null;
    if (removed) {
      if (this._getVisibleDrawingCount() === 0) {
        this._lastEmptyChartTap = null;
        this._lastDrawingTap = null;
      }
      this._emitDrawingsChanged({ allowEmptySync: true });
      this._emitSelectionChanged();
    }
  };

  AdvancedDrawingToolsManager.prototype._distanceToPoint = function (a, b) {
    if (!a || !b || !isFiniteNumber(a.x) || !isFiniteNumber(a.y) || !isFiniteNumber(b.x) || !isFiniteNumber(b.y)) {
      return Number.POSITIVE_INFINITY;
    }
    var dx = a.x - b.x;
    var dy = a.y - b.y;
    return Math.sqrt((dx * dx) + (dy * dy));
  };

  AdvancedDrawingToolsManager.prototype._distanceToSegment = function (point, a, b) {
    if (!point || !a || !b) return Number.POSITIVE_INFINITY;
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var lengthSquared = (dx * dx) + (dy * dy);
    if (lengthSquared <= 0.0001) {
      return this._distanceToPoint(point, a);
    }
    var t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared;
    t = Math.max(0, Math.min(1, t));
    return this._distanceToPoint(point, {
      x: a.x + (t * dx),
      y: a.y + (t * dy)
    });
  };

  AdvancedDrawingToolsManager.prototype._hitTestTrendLineRecordAtPoint = function (record, point) {
    if (!record || !point || this._locked) return null;
    // Locked records stay hit-testable so the user can select them and unlock
    // from the Drawing Tools sheet; _beginLineEdit blocks the actual drag.
    if (record.kind !== 'trendline' || !this._isRecordPresentationVisible(record) || !record.primitive || typeof record.primitive.getGeometry !== 'function') {
      return null;
    }
    var handleThreshold = this.shouldUseDirectTouchInput() ? 28 : 12;
    var lineThreshold = this.shouldUseDirectTouchInput() ? 18 : 9;
    var geometry = record.primitive.getGeometry();
    if (!geometry || !geometry.p1 || !geometry.p2 || !isFiniteNumber(geometry.p1.x) || !isFiniteNumber(geometry.p1.y) || !isFiniteNumber(geometry.p2.x) || !isFiniteNumber(geometry.p2.y)) {
      return null;
    }
    var touchPoint = { x: point.x, y: point.y };
    if (this._distanceToPoint(touchPoint, geometry.p1) <= handleThreshold) {
      return { record: record, part: 'p1' };
    }
    if (this._distanceToPoint(touchPoint, geometry.p2) <= handleThreshold) {
      return { record: record, part: 'p2' };
    }
    if (this._distanceToSegment(touchPoint, geometry.p1, geometry.p2) <= lineThreshold) {
      return { record: record, part: 'body' };
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._hitTestTrendLineAtPoint = function (point) {
    if (!point || this._locked) return null;
    for (var i = this._records.length - 1; i >= 0; i -= 1) {
      var record = this._records[i];
      var lineHit = this._hitTestTrendLineRecordAtPoint(record, point);
      if (lineHit) return lineHit;
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._hitTestRecordAtPoint = function (record, point, isTouch) {
    if (!record || !point || !this._isRecordPresentationVisible(record) || !record.primitive) {
      return null;
    }
    if (
      typeof record.primitive.getCachedScreenBBox === 'function' &&
      typeof record.primitive.isGeometryCacheValid === 'function' &&
      record.primitive.isGeometryCacheValid()
    ) {
      var bbox = record.primitive.getCachedScreenBBox();
      if (bbox) {
        var pad = isTouch ? 32 : 16;
        if (
          point.x < bbox.minX - pad ||
          point.x > bbox.maxX + pad ||
          point.y < bbox.minY - pad ||
          point.y > bbox.maxY + pad
        ) {
          return null;
        }
      }
    }
    if (record.primitive && typeof record.primitive.hitTest === 'function') {
      var primitiveHit = record.primitive.hitTest(point, { isTouch: isTouch, manager: this, record: record });
      if (primitiveHit) {
        return {
          record: record,
          part: primitiveHit.part || 'body'
        };
      }
    }
    if (record.kind === 'trendline') {
      return this._hitTestTrendLineRecordAtPoint(record, point);
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._hitTestEditableDrawingAtPoint = function (point) {
    if (!point) return null;
    var isTouch = this.shouldUseDirectTouchInput();
    if (this._selectedRecordId) {
      var selectedRecord = this._findRecordById(this._selectedRecordId);
      var selectedHit = this._hitTestRecordAtPoint(selectedRecord, point, isTouch);
      if (selectedHit && selectedHit.part !== 'body' && selectedHit.part !== 'border') {
        return selectedHit;
      }
    }
    for (var i = this._records.length - 1; i >= 0; i -= 1) {
      var record = this._records[i];
      var hit = this._hitTestRecordAtPoint(record, point, isTouch);
      if (hit) return hit;
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._resolveLineEditPoint = function (param, options) {
    // Editing an existing drawing remains free-form even on an Area chart; the
    // series-point snap belongs only to the Area inspection cursor.
    var state = this._resolveCrosshairState(param, {
      areaSeriesInspector: false,
      snap: !(options && options.snap === false)
    });
    if (state && state.time !== null && state.time !== undefined && isFiniteNumber(state.price)) {
      var point = { time: state.time, price: state.price };
      if (state.timestamp !== undefined) point.timestamp = state.timestamp;
      if (state.dataIndex !== undefined) point.dataIndex = state.dataIndex;
      if (state.paneId !== undefined) point.paneId = state.paneId;
      return point;
    }
    return null;
  };

  AdvancedDrawingToolsManager.prototype._beginLineEdit = function (param, precomputedHit) {
    if (!param || !param.point || this._locked) return false;
    this._endTextRecordEdit(true);
    var hit = precomputedHit || this._hitTestEditableDrawingAtPoint(param.point);
    if (!hit || !hit.record) {
      if (this._selectedRecordId) {
        this._selectRecord(null);
        return true;
      }
      return false;
    }
    if (hit.record.locked) {
      this._selectRecord(hit.record.id);
      return true;
    }
    var editPoint = this._resolveLineEditPoint(param, { snap: false });
    if (!editPoint) {
      this._selectRecord(hit.record.id);
      return true;
    }
    this._selectRecord(hit.record.id);
    this._lineEditState = {
      recordId: hit.record.id,
      part: hit.part,
      startPoint: clonePoint(editPoint),
      originalPoints: clonePoints(hit.record.points),
      originalPosition: cloneSerializable(hit.record.position, undefined),
      originalLabelOffset: cloneSerializable(hit.record.labelOffset, undefined),
      originalText: hit.record.text,
      originalStyle: cloneSerializable(hit.record.style, undefined),
      originalExtendMode: hit.record.extendMode,
      originalAlertMetadata: cloneSerializable(hit.record.alertMetadata, undefined),
      moved: false
    };
    if (hit.record.primitive && typeof hit.record.primitive.beginEdit === 'function') {
      hit.record.primitive.beginEdit(hit.part, editPoint);
    }
    this._applyChartInteractionMode();
    return true;
  };

  AdvancedDrawingToolsManager.prototype._buildEditedLinePoints = function (editPoint) {
    var state = this._lineEditState;
    if (!state || !editPoint || !Array.isArray(state.originalPoints)) {
      return null;
    }

    var record = this._findRecordById(state.recordId);
    var requiredPointCount = record ? this._requiredPointCount(record.kind) : 2;
    var maxPointCount = record ? this._maxPointCount(record.kind) : requiredPointCount;
    if (record && record.primitive && typeof record.primitive.buildEditPoints === 'function') {
      var customPoints = record.primitive.buildEditPoints(state.part, state.originalPoints, state.startPoint, editPoint);
      if (Array.isArray(customPoints) && customPoints.length >= requiredPointCount) {
        return clonePoints(customPoints.slice(0, maxPointCount));
      }
    }

    if (state.originalPoints.length < 2) {
      return requiredPointCount === 1 ? clonePoints([editPoint]) : null;
    }

    var points = clonePoints(state.originalPoints);
    var pointMatch = typeof state.part === 'string' ? state.part.match(/^p(\\d+)$/) : null;
    if (pointMatch) {
      var targetIdx = parseInt(pointMatch[1], 10) - 1;
      if (targetIdx >= 0 && targetIdx < points.length) {
        points[targetIdx] = clonePoint(editPoint);
        return points;
      }
    }

    var priceDelta = editPoint.price - state.startPoint.price;
    var timeDelta = isFiniteNumber(editPoint.time) && isFiniteNumber(state.startPoint.time)
      ? editPoint.time - state.startPoint.time
      : 0;
    var dataIndexDelta = isFiniteNumber(editPoint.dataIndex) && isFiniteNumber(state.startPoint.dataIndex)
      ? editPoint.dataIndex - state.startPoint.dataIndex
      : null;

    return points.map(function (point) {
      var next = clonePoint(point);
      if (isFiniteNumber(next.time)) next.time += timeDelta;
      if (isFiniteNumber(next.timestamp)) next.timestamp += timeDelta;
      if (dataIndexDelta !== null && isFiniteNumber(next.dataIndex)) next.dataIndex += dataIndexDelta;
      next.price = point.price + priceDelta;
      return next;
    });
  };

  AdvancedDrawingToolsManager.prototype._applyLineEditPoints = function (record, points) {
    if (!record || !Array.isArray(points)) return;
    var requiredPointCount = Math.max(1, this._requiredPointCount(record.kind) || points.length);
    var maxPointCount = Math.max(requiredPointCount, this._maxPointCount(record.kind) || points.length);
    if (points.length < requiredPointCount) return;
    record.points = clonePoints(points.slice(0, maxPointCount));
    if (record.primitive && typeof record.primitive.updatePoints === 'function') {
      record.primitive.updatePoints.apply(record.primitive, record.points);
    }
    if (record.primitive && typeof record.primitive.getSerializableState === 'function') {
      var state = record.primitive.getSerializableState();
      if (state && typeof state === 'object') {
        [
          'text',
          'style',
          'levelLine',
          'labelPosition',
          'labelOffset',
          'showPrice',
          'showPriceAxisLabel',
          'levelType',
          'followLastPrice',
          'position',
          'alertMetadata'
        ].forEach(function (key) {
          if (state[key] !== undefined) {
            record[key] = cloneSerializable(state[key], state[key]);
          }
        });
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._flushLineEditFrame = function () {
    this._lineEditPendingFrame = 0;
    var pending = this._lineEditPendingPoints;
    this._lineEditPendingPoints = null;
    if (!pending || !this._lineEditState) return;
    var record = this._findRecordById(this._lineEditState.recordId);
    this._applyLineEditPoints(record, pending);
  };

  AdvancedDrawingToolsManager.prototype._queueLineEditPoints = function (points) {
    this._lineEditPendingPoints = points;
    if (this._lineEditPendingFrame) return;
    var manager = this;
    if (typeof requestAnimationFrame === 'function') {
      this._lineEditPendingFrame = requestAnimationFrame(function () {
        manager._flushLineEditFrame();
      });
    } else {
      this._flushLineEditFrame();
    }
  };

  AdvancedDrawingToolsManager.prototype._updateLineEdit = function (param, options) {
    if (!this._lineEditState || !param) return false;
    var isHandleDrag = this._lineEditState.part !== 'body' &&
      this._lineEditState.part !== 'border' &&
      this._lineEditState.part !== 'label';
    var useSnap = options && typeof options.snap === 'boolean' ? options.snap : isHandleDrag;
    var editPoint = this._resolveLineEditPoint(param, { snap: useSnap });
    if (!editPoint) return true;
    var points = this._buildEditedLinePoints(editPoint);
    if (!points) return true;
    this._lineEditState.moved = true;
    this._queueLineEditPoints(points);
    return true;
  };

  AdvancedDrawingToolsManager.prototype._endLineEdit = function (commit) {
    var state = this._lineEditState;
    if (this._lineEditPendingFrame && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(this._lineEditPendingFrame); } catch (_error) {}
    }
    this._lineEditPendingFrame = 0;
    if (this._lineEditPendingPoints) {
      this._flushLineEditFrame();
    }
    this._lineEditState = null;
    this._lineEditPendingPoints = null;
    if (state) {
      this._applyChartInteractionMode();
    }
    if (!state) return;
    var record = this._findRecordById(state.recordId);
    if (!record) return;
    if (!commit) {
      if (record.primitive && typeof record.primitive.endEdit === 'function') {
        record.primitive.endEdit(false);
      }
      record.position = cloneSerializable(state.originalPosition, undefined);
      record.labelOffset = cloneSerializable(state.originalLabelOffset, undefined);
      record.alertMetadata = cloneSerializable(state.originalAlertMetadata, undefined);
      this._applyLineEditPoints(record, state.originalPoints);
      return;
    }
    if (record.primitive && typeof record.primitive.endEdit === 'function') {
      record.primitive.endEdit(true);
    }
    if (state.moved) {
      this._lastDrawingTap = null;
      this._lastTextEditTap = null;
      var previousSnapshot = this._createRecordsSnapshot().map(function (item) {
        if (item && item.id === state.recordId) {
          return Object.assign({}, item, {
            points: clonePoints(state.originalPoints),
            position: cloneSerializable(state.originalPosition, undefined),
            labelOffset: cloneSerializable(state.originalLabelOffset, undefined),
            text: state.originalText,
            style: cloneSerializable(state.originalStyle, undefined),
            extendMode: state.originalExtendMode,
            alertMetadata: cloneSerializable(state.originalAlertMetadata, undefined)
          });
        }
        return item;
      });
      this._pushUndoSnapshot(previousSnapshot);
      record.updatedAt = Date.now();
      this._emitDrawingsChanged();
      if (this._selectedRecordId === record.id) {
        this._emitSelectionChanged();
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._recountDrawingCounters = function () {
    this._drawingCounter = {};
    this._records.forEach(function (record) {
      this._drawingCounter[record.kind] = (this._drawingCounter[record.kind] || 0) + 1;
    }, this);
  };

  AdvancedDrawingToolsManager.prototype._sanitizeSerializedRecord = function (record, index) {
    if (!record || typeof record !== 'object' || !record.kind || !this._tools[record.kind]) {
      return null;
    }

    var requiredPointCount = this._requiredPointCount(record.kind);
    var maxPointCount = this._maxPointCount(record.kind);
    var points = Array.isArray(record.points)
      ? record.points
        .map(function (point) {
          if (!point || typeof point !== 'object' || point.time === undefined || typeof point.price !== 'number' || !isFinite(point.price)) {
            return null;
          }
          return clonePoint(point);
        })
        .filter(function (point) { return point !== null; })
        .slice(0, maxPointCount)
      : [];

    if (points.length < requiredPointCount) {
      return null;
    }

    var recordVisible = typeof record.visible === 'boolean' ? record.visible : !record.hidden;

    return {
      id: typeof record.id === 'string' && record.id ? record.id : record.kind + '_restored_' + (index + 1),
      kind: record.kind,
      type: typeof record.type === 'string' ? record.type : record.kind,
      symbol: typeof record.symbol === 'string' ? record.symbol : undefined,
      timeframe: typeof record.timeframe === 'string' ? record.timeframe : undefined,
      paneId: typeof record.paneId === 'string' ? record.paneId : undefined,
      label: typeof record.label === 'string' && record.label ? record.label : defaultLabel(record.kind, index + 1),
      hidden: !recordVisible,
      visible: recordVisible,
      points: points,
      text: typeof record.text === 'string' ? record.text : undefined,
      style: record.style && typeof record.style === 'object' ? Object.assign({}, record.style) : undefined,
      levelLine: record.levelLine && typeof record.levelLine === 'object' ? cloneSerializable(record.levelLine, undefined) : undefined,
      labelPosition: typeof record.labelPosition === 'string' ? record.labelPosition : undefined,
      labelOffset: record.labelOffset && typeof record.labelOffset === 'object' ? cloneSerializable(record.labelOffset, undefined) : undefined,
      showPrice: typeof record.showPrice === 'boolean' ? record.showPrice : undefined,
      showPriceAxisLabel: typeof record.showPriceAxisLabel === 'boolean' ? record.showPriceAxisLabel : undefined,
      levelType: typeof record.levelType === 'string' ? record.levelType : undefined,
      followLastPrice: !!record.followLastPrice,
      levels: Array.isArray(record.levels) ? cloneSerializable(record.levels, []) : undefined,
      waves: Array.isArray(record.waves) ? cloneSerializable(record.waves, []) : undefined,
      ratios: Array.isArray(record.ratios) ? cloneSerializable(record.ratios, []) : undefined,
      position: record.position && typeof record.position === 'object' ? cloneSerializable(record.position, undefined) : undefined,
      extendMode: typeof record.extendMode === 'string' ? record.extendMode : undefined,
      zoneType: typeof record.zoneType === 'string' ? record.zoneType : undefined,
      extendUntil: typeof record.extendUntil === 'string' ? record.extendUntil : undefined,
      alertMetadata: record.alertMetadata && typeof record.alertMetadata === 'object' ? cloneSerializable(record.alertMetadata, undefined) : undefined,
      meta: record.meta && typeof record.meta === 'object' && !Array.isArray(record.meta) ? cloneSerializable(record.meta, undefined) : undefined,
      reverse: !!record.reverse,
      goldenPocket: record.goldenPocket && typeof record.goldenPocket === 'object' ? cloneSerializable(record.goldenPocket, undefined) : undefined,
      oteZone: record.oteZone && typeof record.oteZone === 'object' ? cloneSerializable(record.oteZone, undefined) : undefined,
      locked: !!record.locked,
      selected: !!record.selected,
      createdAt: isFiniteNumber(record.createdAt) ? record.createdAt : undefined,
      updatedAt: isFiniteNumber(record.updatedAt) ? record.updatedAt : undefined
    };
  };

  AdvancedDrawingToolsManager.prototype._createPrimitiveForRecord = function (record) {
    var spec = ENHANCED_DRAWING_TOOL_SPECS_BY_KIND[record.kind];
    return spec && typeof spec.createPrimitiveFromRecord === 'function'
      ? spec.createPrimitiveFromRecord(record)
      : null;
  };

  AdvancedDrawingToolsManager.prototype._serializeRecordForHost = function (record) {
    if (!record) return null;
    return {
      id: record.id,
      kind: record.kind,
      label: record.label,
      hidden: !record.visible,
      points: clonePoints(record.points),
      text: record.text,
      type: record.type,
      symbol: record.symbol,
      timeframe: record.timeframe,
      paneId: record.paneId,
      style: record.style && typeof record.style === 'object' ? cloneSerializable(record.style, undefined) : undefined,
      levelLine: record.levelLine && typeof record.levelLine === 'object' ? cloneSerializable(record.levelLine, undefined) : undefined,
      labelPosition: record.labelPosition,
      labelOffset: record.labelOffset && typeof record.labelOffset === 'object' ? cloneSerializable(record.labelOffset, undefined) : undefined,
      showPrice: record.showPrice,
      showPriceAxisLabel: record.showPriceAxisLabel,
      levelType: record.levelType,
      followLastPrice: !!record.followLastPrice,
      levels: Array.isArray(record.levels) ? cloneSerializable(record.levels, []) : undefined,
      waves: Array.isArray(record.waves) ? cloneSerializable(record.waves, []) : undefined,
      ratios: Array.isArray(record.ratios) ? cloneSerializable(record.ratios, []) : undefined,
      position: record.position && typeof record.position === 'object' ? cloneSerializable(record.position, undefined) : undefined,
      extendMode: record.extendMode,
      zoneType: record.zoneType,
      extendUntil: record.extendUntil,
      alertMetadata: record.alertMetadata && typeof record.alertMetadata === 'object' ? cloneSerializable(record.alertMetadata, undefined) : undefined,
      meta: record.meta && typeof record.meta === 'object' && !Array.isArray(record.meta) ? cloneSerializable(record.meta, undefined) : undefined,
      reverse: !!record.reverse,
      goldenPocket: record.goldenPocket && typeof record.goldenPocket === 'object' ? cloneSerializable(record.goldenPocket, undefined) : undefined,
      oteZone: record.oteZone && typeof record.oteZone === 'object' ? cloneSerializable(record.oteZone, undefined) : undefined,
      locked: !!record.locked,
      selected: !!record.selected,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt
    };
  };

  var MAX_UNDO_SNAPSHOT_BYTES = 262144;
  var MAX_DRAWING_RECORDS = 200;

  AdvancedDrawingToolsManager.prototype._compactRecordForSnapshot = function (record) {
    var serialized = this._serializeRecordForHost(record);
    if (!serialized) return null;
    var compact = {};
    var keys = Object.keys(serialized);
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      var val = serialized[key];
      if (val === undefined) continue;
      if ((key === 'hidden' || key === 'locked' || key === 'selected' || key === 'followLastPrice' || key === 'reverse') && val === false) {
        continue;
      }
      compact[key] = val;
    }
    return compact;
  };

  AdvancedDrawingToolsManager.prototype._createRecordsSnapshot = function () {
    var out = [];
    for (var i = 0; i < this._records.length; i += 1) {
      var compact = this._compactRecordForSnapshot(this._records[i]);
      if (compact !== null) out.push(compact);
    }
    return out;
  };

  AdvancedDrawingToolsManager.prototype._encodeSnapshotEntry = function (snapshot) {
    var raw = Array.isArray(snapshot) ? snapshot : this._createRecordsSnapshot();
    try {
      var json = JSON.stringify(raw);
      return { json: json, bytes: json.length };
    } catch (_encodeErr) {
      return { json: '[]', bytes: 2 };
    }
  };

  AdvancedDrawingToolsManager.prototype._decodeSnapshotEntry = function (entry) {
    if (Array.isArray(entry)) return entry;
    if (entry && typeof entry.json === 'string') {
      try {
        var parsed = JSON.parse(entry.json);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_decodeErr) {
        return [];
      }
    }
    return [];
  };

  AdvancedDrawingToolsManager.prototype._measureSnapshotStackBytes = function (stack) {
    var total = 0;
    if (!Array.isArray(stack)) return 0;
    for (var i = 0; i < stack.length; i += 1) {
      var item = stack[i];
      if (item && typeof item.bytes === 'number') {
        total += item.bytes;
      }
    }
    return total;
  };

  AdvancedDrawingToolsManager.prototype._pushUndoEntry = function (entry) {
    this._undoSnapshots.push(entry);
    this._undoSnapshotBytes = this._measureSnapshotStackBytes(this._undoSnapshots);
    while (
      this._undoSnapshots.length > 1 &&
      (this._undoSnapshots.length > 20 || this._undoSnapshotBytes > MAX_UNDO_SNAPSHOT_BYTES)
    ) {
      var evicted = this._undoSnapshots.shift();
      this._undoSnapshotBytes = Math.max(0, this._undoSnapshotBytes - (evicted && evicted.bytes ? evicted.bytes : 0));
    }
  };

  AdvancedDrawingToolsManager.prototype._pushUndoSnapshot = function (snapshot) {
    if (this._historyRestoreInProgress) return;
    var entry = this._encodeSnapshotEntry(snapshot);
    this._pushUndoEntry(entry);
    this._redoSnapshots = [];
    this._redoSnapshotBytes = 0;
  };

  AdvancedDrawingToolsManager.prototype._pushRedoSnapshot = function (snapshot) {
    var entry = this._encodeSnapshotEntry(snapshot);
    this._redoSnapshots.push(entry);
    this._redoSnapshotBytes = this._measureSnapshotStackBytes(this._redoSnapshots);
    while (
      this._redoSnapshots.length > 1 &&
      (this._redoSnapshots.length > 20 || this._redoSnapshotBytes > MAX_UNDO_SNAPSHOT_BYTES)
    ) {
      var evicted = this._redoSnapshots.shift();
      this._redoSnapshotBytes = Math.max(0, this._redoSnapshotBytes - (evicted && evicted.bytes ? evicted.bytes : 0));
    }
  };

  AdvancedDrawingToolsManager.prototype._enforceRecordsSoftCap = function () {
    while (this._records.length > MAX_DRAWING_RECORDS) {
      var evictIndex = -1;
      for (var i = 0; i < this._records.length; i += 1) {
        if (!this._records[i].locked && this._records[i].id !== this._selectedRecordId) {
          evictIndex = i;
          break;
        }
      }
      if (evictIndex < 0) evictIndex = 0;
      var evicted = this._records.splice(evictIndex, 1)[0];
      if (evicted) {
        this._detachRecord(evicted);
        if (this._selectedRecordId === evicted.id) this._selectedRecordId = null;
        if (this._hoveredRecordId === evicted.id) this._hoveredRecordId = null;
      }
    }
  };

  AdvancedDrawingToolsManager.prototype._restoreRecordsFromSnapshot = function (snapshot) {
    var nextRecords = Array.isArray(snapshot)
      ? snapshot
        .map(function (record, index) {
          return this._sanitizeSerializedRecord(record, index);
        }, this)
        .filter(function (record) { return record !== null; })
      : [];

    this._historyRestoreInProgress = true;
    try {
      this._stopAllTools();
      this._endLineEdit(false);
      this._endTextRecordEdit(false);
      this._crosshairLocked = false;
      this._pendingCrosshairState = null;
      this._lastCrosshairState = null;
      this._hideCrosshairOverlay();
      this._selectedRecordId = null;
      this._records.forEach(function (record) {
        this._detachRecord(record);
      }, this);
      this._records = [];

      this._hidden = nextRecords.length > 0 && nextRecords.every(function (record) {
        return !!record.hidden;
      });

      nextRecords.forEach(function (record) {
        var primitive = this._createPrimitiveForRecord(record);
        if (!primitive) return;
        record.primitive = primitive;
        this._applyObjectDescriptionVisibility(record);
        record.hidden = !!record.hidden;
        record.visible = !record.hidden;
        if (record.selected && this._isRecordPresentationVisible(record)) {
          this._selectedRecordId = record.id;
        }
        this._applyRecordPresentationVisibility(record);
        this._series.attachPrimitive(primitive);
        this._records.push(record);
      }, this);

      this._recountDrawingCounters();
      this._refreshRecordPresentationVisibility();
      if (this._getVisibleDrawingCount() === 0) {
        this._lastEmptyChartTap = null;
        this._lastDrawingTap = null;
      }
      this._emitDrawingsChanged({ allowEmptySync: true });
      this._emitSelectionChanged();
    } finally {
      this._historyRestoreInProgress = false;
    }
  };

  AdvancedDrawingToolsManager.prototype.undoDrawingAction = function () {
    if (!this._undoSnapshots.length) {
      return false;
    }
    var currentSnapshot = this._createRecordsSnapshot();
    var previousEntry = this._undoSnapshots.pop();
    this._undoSnapshotBytes = Math.max(0, this._undoSnapshotBytes - (previousEntry && previousEntry.bytes ? previousEntry.bytes : 0));
    this._pushRedoSnapshot(currentSnapshot);
    this._restoreRecordsFromSnapshot(this._decodeSnapshotEntry(previousEntry));
    return true;
  };

  AdvancedDrawingToolsManager.prototype.redoDrawingAction = function () {
    if (!this._redoSnapshots.length) {
      return false;
    }
    var currentSnapshot = this._createRecordsSnapshot();
    var nextEntry = this._redoSnapshots.pop();
    this._redoSnapshotBytes = Math.max(0, this._redoSnapshotBytes - (nextEntry && nextEntry.bytes ? nextEntry.bytes : 0));
    this._pushUndoEntry(this._encodeSnapshotEntry(currentSnapshot));
    this._restoreRecordsFromSnapshot(this._decodeSnapshotEntry(nextEntry));
    return true;
  };

  AdvancedDrawingToolsManager.prototype._emitDrawingsChanged = function (options) {
    safeNotify('DRAWINGS_CHANGED', {
      drawings: this._records
        .map(function (record) { return this._serializeRecordForHost(record); }, this)
        .filter(function (record) { return record !== null; }),
      canUndo: this._undoSnapshots.length > 0,
      canRedo: this._redoSnapshots.length > 0,
      selectedDrawingId: this._selectedRecordId || null,
      visibleDrawingCount: this._getVisibleDrawingCount(),
      allowEmptySync: !!(options && options.allowEmptySync)
    });
    this._refreshDrawingBadges();
  };

  AdvancedDrawingToolsManager.prototype._ensureDrawingBadgesOverlay = function () {
    if (this._drawingBadgesOverlay) {
      return this._drawingBadgesOverlay;
    }
    if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') {
      return null;
    }
    if (!this._chartHost) {
      this._bindTouchBridge();
    }
    if (!this._chartHost) {
      try {
        this._chartHost = document.getElementById('chart');
      } catch (_hostError) {
        this._chartHost = null;
      }
    }
    if (!this._chartHost || typeof this._chartHost.appendChild !== 'function') {
      return null;
    }
    var overlay = document.createElement('div');
    overlay.setAttribute('data-rtx5-drawing-badges', 'true');
    this._applyElementStyles(overlay, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      overflow: 'hidden',
      zIndex: '44'
    });
    this._chartHost.appendChild(overlay);
    this._drawingBadgesOverlay = overlay;
    this._drawingBadgeElements = {};
    return overlay;
  };

  AdvancedDrawingToolsManager.prototype._destroyDrawingBadgesOverlay = function () {
    if (this._drawingBadgesRaf) {
      try {
        var cancelRaf = (typeof window !== 'undefined' && window.cancelAnimationFrame) || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);
        if (cancelRaf) cancelRaf(this._drawingBadgesRaf);
      } catch (_cancelRafErr) {}
      this._drawingBadgesRaf = 0;
    }
    if (this._drawingBadgesSettleTimer) {
      try { clearTimeout(this._drawingBadgesSettleTimer); } catch (_cancelTimerErr) {}
      this._drawingBadgesSettleTimer = 0;
    }
    var overlay = this._drawingBadgesOverlay;
    this._drawingBadgesOverlay = null;
    this._drawingBadgeElements = {};
    this._lastDrawingBadgesSig = '';
    if (overlay && overlay.parentNode && typeof overlay.parentNode.removeChild === 'function') {
      try { overlay.parentNode.removeChild(overlay); } catch (_removeError) {}
    }
  };

  AdvancedDrawingToolsManager.prototype._scheduleDrawingBadgesRefresh = function () {
    if (this._drawingBadgesRaf) {
      return;
    }
    var self = this;
    var raf = null;
    try {
      raf = (typeof window !== 'undefined' && window.requestAnimationFrame) || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    } catch (_rafError) {
      raf = null;
    }
    var run = function () {
      self._drawingBadgesRaf = 0;
      var scrolling = false;
      try {
        scrolling = typeof window !== 'undefined' &&
          typeof window.__rtx5IsHorizontalScrollMotionActive === 'function' &&
          !!window.__rtx5IsHorizontalScrollMotionActive();
      } catch (_scrollCheckErr) {
        scrolling = false;
      }
      if (scrolling) {
        if (!self._drawingBadgesSettleTimer) {
          self._drawingBadgesSettleTimer = setTimeout(function () {
            self._drawingBadgesSettleTimer = 0;
            self._refreshDrawingBadges(true);
          }, 80);
        }
        return;
      }
      self._refreshDrawingBadges(true);
    };
    if (raf) {
      this._drawingBadgesRaf = raf(run);
    } else {
      run();
    }
  };

  AdvancedDrawingToolsManager.prototype._resolveDrawingBadgeAnchor = function (record) {
    if (!record || !Array.isArray(record.points)) return null;
    for (var i = 0; i < record.points.length; i += 1) {
      var recordPoint = record.points[i];
      if (!recordPoint) continue;
      var x = resolveCoordinateFromTime(this._chart, this._series, recordPoint.time);
      var y = null;
      try { y = this._series.priceToCoordinate(recordPoint.price); } catch (_priceError) {}
      if (isFiniteNumber(y)) {
        // Level tools use non-bar-aligned helper times that resolve to bogus
        // coordinates; pin those badges to the left edge at the record price.
        return { x: isFiniteNumber(x) && x > 0 ? x : 8, y: y };
      }
    }
    return null;
  };

  // Small floating chips over locked / selected drawings so the user always
  // sees which drawing is selected and which ones are locked.
  AdvancedDrawingToolsManager.prototype._refreshDrawingBadges = function (avoidLayoutRead) {
    var badgeRecords = [];
    var badgeKeyParts = [];
    for (var i = 0; i < this._records.length; i += 1) {
      var record = this._records[i];
      if (!this._isRecordPresentationVisible(record)) continue;
      var selected = record.id === this._selectedRecordId;
      var locked = !!record.locked || this._locked;
      if (selected || locked) {
        badgeRecords.push({ record: record, selected: selected, locked: locked });
        var firstPt = Array.isArray(record.points) && record.points.length > 0 ? record.points[0] : null;
        badgeKeyParts.push(
          record.id + ':' + (selected ? '1' : '0') + (locked ? '1' : '0') + ':' +
          (record.label || record.kind || '') + ':' +
          (firstPt ? firstPt.time + ',' + firstPt.price : '')
        );
      }
    }
    if (!badgeRecords.length) {
      this._lastDrawingBadgesSig = '';
      if (this._drawingBadgesOverlay) {
        this._destroyDrawingBadgesOverlay();
      }
      return;
    }
    var hostWidth = 0;
    var hostHeight = 0;
    if (this._chartHost && isFiniteNumber(this._chartHost.clientWidth) && this._chartHost.clientWidth > 0) {
      hostWidth = this._chartHost.clientWidth;
      hostHeight = isFiniteNumber(this._chartHost.clientHeight) ? this._chartHost.clientHeight : 0;
      this._cachedHostSize = { width: hostWidth, height: hostHeight };
    } else if (avoidLayoutRead && this._cachedHostSize) {
      hostWidth = this._cachedHostSize.width;
      hostHeight = this._cachedHostSize.height;
    } else {
      var hostRect = this._getHostBoundingClientRectCached();
      if (hostRect) {
        hostWidth = isFiniteNumber(hostRect.width) ? hostRect.width : 0;
        hostHeight = isFiniteNumber(hostRect.height) ? hostRect.height : 0;
        if (hostWidth > 0 || hostHeight > 0) {
          this._cachedHostSize = { width: hostWidth, height: hostHeight };
        }
      }
    }
    var rangeSig = resolvePrimitiveViewportSignature(this._chart, this._series);
    var fullBadgeSig = rangeSig + '#' + Math.round(hostWidth) + 'x' + Math.round(hostHeight) + '#' + badgeKeyParts.join(';');
    if (this._drawingBadgesOverlay && fullBadgeSig === this._lastDrawingBadgesSig) {
      return;
    }
    var overlay = this._ensureDrawingBadgesOverlay();
    if (!overlay) return;
    this._lastDrawingBadgesSig = fullBadgeSig;
    var seenIds = {};
    badgeRecords.forEach(function (entry) {
      var anchor = this._resolveDrawingBadgeAnchor(entry.record);
      if (!anchor) return;
      seenIds[entry.record.id] = true;
      var chip = this._drawingBadgeElements[entry.record.id];
      if (!chip) {
        chip = document.createElement('div');
        this._applyElementStyles(chip, {
          position: 'absolute',
          padding: '2px 7px',
          borderRadius: '9px',
          fontFamily: 'Arial, sans-serif',
          fontSize: '10px',
          fontWeight: '700',
          lineHeight: '14px',
          whiteSpace: 'nowrap',
          pointerEvents: 'none'
        });
        overlay.appendChild(chip);
        this._drawingBadgeElements[entry.record.id] = chip;
      }
      var text = '';
      if (entry.locked) {
        text = '\\uD83D\\uDD12';
      }
      if (entry.selected) {
        text = text
          ? text + ' ' + (entry.record.label || entry.record.kind)
          : (entry.record.label || entry.record.kind);
      }
      chip.textContent = text;
      this._applyElementStyles(chip, {
        backgroundColor: entry.selected ? 'rgba(37, 99, 235, 0.94)' : 'rgba(15, 23, 42, 0.85)',
        color: '#FFFFFF',
        border: entry.selected ? '1px solid rgba(255, 255, 255, 0.85)' : '1px solid rgba(148, 163, 184, 0.5)'
      });
      var left = anchor.x + 8;
      var top = anchor.y - 26;
      if (hostWidth > 0) {
        left = Math.max(2, Math.min(left, hostWidth - 40));
      } else {
        left = Math.max(2, left);
      }
      if (hostHeight > 0) {
        top = Math.max(2, Math.min(top, hostHeight - 20));
      } else {
        top = Math.max(2, top);
      }
      chip.style.left = Math.round(left) + 'px';
      chip.style.top = Math.round(top) + 'px';
      chip.style.display = 'block';
    }, this);
    Object.keys(this._drawingBadgeElements).forEach(function (id) {
      if (seenIds[id]) return;
      var staleChip = this._drawingBadgeElements[id];
      delete this._drawingBadgeElements[id];
      if (staleChip && staleChip.parentNode && typeof staleChip.parentNode.removeChild === 'function') {
        try { staleChip.parentNode.removeChild(staleChip); } catch (_staleError) {}
      }
    }, this);
  };

  AdvancedDrawingToolsManager.prototype.getSelectedDrawingId = function () {
    return this._selectedRecordId || null;
  };

  AdvancedDrawingToolsManager.prototype.clearDrawingSelection = function () {
    this._selectRecord(null);
  };

  AdvancedDrawingToolsManager.prototype.clearSelection = function () {
    this.clearDrawingSelection();
  };

  AdvancedDrawingToolsManager.prototype.removeSelectedDrawing = function () {
    this._removeSelectedRecord();
  };

  AdvancedDrawingToolsManager.prototype.setSelectedDrawingLocked = function (locked) {
    var record = this._findRecordById(this._selectedRecordId);
    if (!record) return false;
    var nextLocked = !!locked;
    if (!!record.locked === nextLocked) return true;
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    this._pushUndoSnapshot();
    record.locked = nextLocked;
    record.updatedAt = Date.now();
    this._emitDrawingsChanged();
    this._emitSelectionChanged();
    return true;
  };

  AdvancedDrawingToolsManager.prototype.setSelectedDrawingHidden = function (hidden) {
    var record = this._findRecordById(this._selectedRecordId);
    if (!record) return false;
    var nextHidden = !!hidden;
    if (!!record.hidden === nextHidden) return true;
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    this._pushUndoSnapshot();
    record.hidden = nextHidden;
    record.visible = !nextHidden;
    record.updatedAt = Date.now();
    if (nextHidden) { this._lastEmptyChartTap = null; }
    if (nextHidden && this._selectedRecordId === record.id) {
      this._selectedRecordId = null;
      record.selected = false;
    }
    this._applyRecordPresentationVisibility(record);
    this._emitDrawingsChanged();
    this._emitSelectionChanged();
    return true;
  };

  AdvancedDrawingToolsManager.prototype.updateDrawingById = function (id, patch) {
    var record = this._findRecordById(id);
    if (!record || !patch || typeof patch !== 'object') {
      return false;
    }
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    this._pushUndoSnapshot();

    var requiredPointCount = Math.max(1, this._requiredPointCount(record.kind) || 1);
    var maxPointCount = Math.max(requiredPointCount, this._maxPointCount(record.kind) || requiredPointCount);
    if (Array.isArray(patch.points) && patch.points.length >= requiredPointCount) {
      record.points = clonePoints(patch.points.slice(0, maxPointCount));
    }
    if (patch.style && typeof patch.style === 'object') {
      record.style = Object.assign({}, record.style || {}, cloneSerializable(patch.style, {}));
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'position')) {
      if (patch.position === null || patch.position === undefined) {
        record.position = undefined;
      } else if (typeof patch.position === 'object') {
        record.position = Object.assign({}, record.position || {}, cloneSerializable(patch.position, {}));
      }
    }
    if (typeof patch.extendMode === 'string') {
      record.extendMode = patch.extendMode;
    }
    if (typeof patch.text === 'string') {
      var sanitizedText = this._sanitizeTextRecordValue(patch.text);
      if (sanitizedText) {
        record.text = sanitizedText;
        if (record.kind === 'textLevel' || record.kind === 'text' || record.kind === 'smiley') {
          if (typeof patch.label !== 'string') record.label = sanitizedText;
        }
      }
    }
    if (typeof patch.label === 'string' && patch.label.trim()) {
      record.label = patch.label.trim();
    }
    if (typeof patch.locked === 'boolean') {
      record.locked = patch.locked;
    }
    if (typeof patch.hidden === 'boolean') {
      record.hidden = patch.hidden;
      record.visible = !patch.hidden;
      if (record.hidden && this._selectedRecordId === record.id) {
        this._selectedRecordId = null;
        record.selected = false;
      }
    }
    if (patch.levelLine && typeof patch.levelLine === 'object') {
      record.levelLine = Object.assign({}, record.levelLine || {}, cloneSerializable(patch.levelLine, {}));
    }
    if (typeof patch.labelPosition === 'string') record.labelPosition = patch.labelPosition;
    if (patch.labelOffset && typeof patch.labelOffset === 'object') record.labelOffset = cloneSerializable(patch.labelOffset, record.labelOffset);
    if (typeof patch.showPrice === 'boolean') record.showPrice = patch.showPrice;
    if (typeof patch.showPriceAxisLabel === 'boolean') record.showPriceAxisLabel = patch.showPriceAxisLabel;
    if (typeof patch.levelType === 'string') record.levelType = patch.levelType;
    if (typeof patch.followLastPrice === 'boolean') record.followLastPrice = patch.followLastPrice;
    if (Array.isArray(patch.levels)) record.levels = cloneSerializable(patch.levels, record.levels);
    if (Array.isArray(patch.waves)) record.waves = cloneSerializable(patch.waves, record.waves);
    if (Array.isArray(patch.ratios)) record.ratios = cloneSerializable(patch.ratios, record.ratios);
    if (typeof patch.zoneType === 'string') record.zoneType = patch.zoneType;
    if (typeof patch.extendUntil === 'string') record.extendUntil = patch.extendUntil;
    if (patch.alertMetadata && typeof patch.alertMetadata === 'object') record.alertMetadata = cloneSerializable(patch.alertMetadata, record.alertMetadata);
    if (typeof patch.reverse === 'boolean') record.reverse = patch.reverse;
    if (patch.goldenPocket && typeof patch.goldenPocket === 'object') record.goldenPocket = cloneSerializable(patch.goldenPocket, record.goldenPocket);
    if (patch.oteZone && typeof patch.oteZone === 'object') record.oteZone = cloneSerializable(patch.oteZone, record.oteZone);

    record.updatedAt = Date.now();
    var nextPrimitive = this._createPrimitiveForRecord(record);
    if (nextPrimitive) {
      this._detachRecord(record);
      record.primitive = nextPrimitive;
      if (typeof nextPrimitive.getSerializableState === 'function') {
        var rebuiltState = nextPrimitive.getSerializableState();
        if (rebuiltState && typeof rebuiltState === 'object') {
          ['position', 'alertMetadata', 'text'].forEach(function (key) {
            if (rebuiltState[key] !== undefined) {
              record[key] = cloneSerializable(rebuiltState[key], rebuiltState[key]);
            }
          });
        }
      }
      if (this._selectedRecordId === record.id && typeof nextPrimitive.setSelected === 'function') {
        nextPrimitive.setSelected(true);
      }
      this._applyObjectDescriptionVisibility(record);
      this._applyRecordPresentationVisibility(record);
      this._series.attachPrimitive(nextPrimitive);
    } else {
      this._applyRecordPresentationVisibility(record);
    }
    this._emitDrawingsChanged();
    if (this._selectedRecordId === record.id || record.hidden) {
      this._emitSelectionChanged();
    }
    return true;
  };

  AdvancedDrawingToolsManager.prototype.updateSelectedDrawing = function (patch) {
    if (!this._selectedRecordId) return false;
    return this.updateDrawingById(this._selectedRecordId, patch);
  };

  AdvancedDrawingToolsManager.prototype.duplicateSelectedDrawing = function () {
    var source = this._findRecordById(this._selectedRecordId);
    if (!source || this._locked) return null;
    this._endLineEdit(false);
    this._endTextRecordEdit(false);

    var serialized = this._serializeRecordForHost(source);
    if (!serialized || !Array.isArray(serialized.points) || !serialized.points.length) {
      return null;
    }

    var data = getSeriesData(this._series);
    var timeStep = estimateNumericTimeStep(data);
    var timeOffset = isFiniteNumber(timeStep) && timeStep > 0 ? timeStep * 2 : 2;
    var firstPrice = serialized.points[0].price;
    var priceOffset = Math.max(Math.abs(firstPrice) * 0.005, 0.01);
    if (
      this._series &&
      typeof this._series.priceToCoordinate === 'function' &&
      typeof this._series.coordinateToPrice === 'function'
    ) {
      try {
        var baseY = this._series.priceToCoordinate(firstPrice);
        if (isFiniteNumber(baseY)) {
          var shiftedPrice = this._series.coordinateToPrice(baseY + 14);
          if (isFiniteNumber(shiftedPrice) && shiftedPrice !== firstPrice) {
            priceOffset = shiftedPrice - firstPrice;
          }
        }
      } catch (_offsetErr) {}
    }

    var clonedPoints = serialized.points.map(function (pt) {
      var next = clonePoint(pt);
      if (isFiniteNumber(next.time)) next.time += timeOffset;
      if (isFiniteNumber(next.timestamp)) next.timestamp += timeOffset;
      if (isFiniteNumber(next.dataIndex)) next.dataIndex += 2;
      next.price = pt.price + priceOffset;
      return next;
    });
    serialized.points = clonedPoints;
    if (serialized.position && isFiniteNumber(serialized.position.stopPrice)) {
      var nextStop = serialized.position.stopPrice + priceOffset;
      if (nextStop > 0) {
        serialized.position.stopPrice = nextStop;
      }
    }

    var now = Date.now();
    serialized.id = source.kind + '_' + now + '_' + (this._records.length + 1);
    serialized.label = this._nextLabel(source.kind);
    serialized.locked = false;
    serialized.hidden = !!this._hidden;
    serialized.visible = !this._hidden;
    serialized.selected = !this._hidden;
    serialized.createdAt = now;
    serialized.updatedAt = now;

    var record = this._sanitizeSerializedRecord(serialized, this._records.length);
    if (!record) return null;
    var primitive = this._createPrimitiveForRecord(record);
    if (!primitive) return null;

    this._pushUndoSnapshot();
    this._records.forEach(function (existing) {
      if (!existing.selected) return;
      existing.selected = false;
      if (existing.primitive && typeof existing.primitive.setSelected === 'function') {
        existing.primitive.setSelected(false);
      }
    });
    record.primitive = primitive;
    record.hidden = !!this._hidden;
    record.visible = !this._hidden;
    record.selected = !this._hidden;
    this._selectedRecordId = record.selected ? record.id : null;
    this._applyObjectDescriptionVisibility(record);
    this._applyRecordPresentationVisibility(record);
    this._series.attachPrimitive(primitive);
    this._records.push(record);
    this._enforceRecordsSoftCap();
    this._emitDrawingsChanged();
    this._emitSelectionChanged();
    return record.id;
  };

  AdvancedDrawingToolsManager.prototype.unlockAllDrawings = function () {
    this._locked = false;
    var hadRecordLocks = this._records.some(function (record) { return !!record.locked; });
    if (hadRecordLocks) {
      this._pushUndoSnapshot();
      this._records.forEach(function (record) {
        record.locked = false;
        record.updatedAt = Date.now();
      });
    }
    this._emitDrawingsChanged();
    if (this._selectedRecordId) {
      this._emitSelectionChanged();
    }
  };

  AdvancedDrawingToolsManager.prototype.publishDrawingsToHost = function () {
    this._emitDrawingsChanged();
  };

  AdvancedDrawingToolsManager.prototype.isLocked = function () {
    return this._locked;
  };

  AdvancedDrawingToolsManager.prototype.isStickyMode = function () {
    return this._sticky;
  };

  AdvancedDrawingToolsManager.prototype.registerDrawing = function (kind, primitive, label, serializedData) {
    var nextLabel = label || this._nextLabel(kind);
    var currentSymbol = this._crosshairConfig && typeof this._crosshairConfig.symbol === 'string' ? this._crosshairConfig.symbol : '';
    var currentTimeframe = this._crosshairConfig && typeof this._crosshairConfig.timeframe === 'string' ? this._crosshairConfig.timeframe : '';
    this._pushUndoSnapshot();
    var record = {
      id: kind + '_' + Date.now() + '_' + (this._records.length + 1),
      kind: kind,
      label: nextLabel,
      primitive: primitive,
      hidden: !!this._hidden,
      visible: !this._hidden,
      points: clonePoints(serializedData && Array.isArray(serializedData.points) ? serializedData.points : []),
      text: serializedData && typeof serializedData.text === 'string' ? serializedData.text : undefined,
      type: serializedData && typeof serializedData.type === 'string' ? serializedData.type : kind,
      symbol: serializedData && typeof serializedData.symbol === 'string' ? serializedData.symbol : (currentSymbol || undefined),
      timeframe: serializedData && typeof serializedData.timeframe === 'string' ? serializedData.timeframe : (currentTimeframe || undefined),
      paneId: serializedData && typeof serializedData.paneId === 'string' ? serializedData.paneId : undefined,
      style: serializedData && serializedData.style && typeof serializedData.style === 'object' ? Object.assign({}, serializedData.style) : undefined,
      levelLine: serializedData && serializedData.levelLine && typeof serializedData.levelLine === 'object' ? cloneSerializable(serializedData.levelLine, undefined) : undefined,
      labelPosition: serializedData && typeof serializedData.labelPosition === 'string' ? serializedData.labelPosition : undefined,
      labelOffset: serializedData && serializedData.labelOffset && typeof serializedData.labelOffset === 'object' ? cloneSerializable(serializedData.labelOffset, undefined) : undefined,
      showPrice: serializedData && typeof serializedData.showPrice === 'boolean' ? serializedData.showPrice : undefined,
      showPriceAxisLabel: serializedData && typeof serializedData.showPriceAxisLabel === 'boolean' ? serializedData.showPriceAxisLabel : undefined,
      levelType: serializedData && typeof serializedData.levelType === 'string' ? serializedData.levelType : undefined,
      followLastPrice: !!(serializedData && serializedData.followLastPrice),
      levels: serializedData && Array.isArray(serializedData.levels) ? cloneSerializable(serializedData.levels, []) : undefined,
      waves: serializedData && Array.isArray(serializedData.waves) ? cloneSerializable(serializedData.waves, []) : undefined,
      ratios: serializedData && Array.isArray(serializedData.ratios) ? cloneSerializable(serializedData.ratios, []) : undefined,
      position: serializedData && serializedData.position && typeof serializedData.position === 'object' ? cloneSerializable(serializedData.position, undefined) : undefined,
      extendMode: serializedData && typeof serializedData.extendMode === 'string' ? serializedData.extendMode : undefined,
      zoneType: serializedData && typeof serializedData.zoneType === 'string' ? serializedData.zoneType : undefined,
      extendUntil: serializedData && typeof serializedData.extendUntil === 'string' ? serializedData.extendUntil : undefined,
      alertMetadata: serializedData && serializedData.alertMetadata && typeof serializedData.alertMetadata === 'object' ? cloneSerializable(serializedData.alertMetadata, undefined) : undefined,
      reverse: !!(serializedData && serializedData.reverse),
      goldenPocket: serializedData && serializedData.goldenPocket && typeof serializedData.goldenPocket === 'object' ? cloneSerializable(serializedData.goldenPocket, undefined) : undefined,
      oteZone: serializedData && serializedData.oteZone && typeof serializedData.oteZone === 'object' ? cloneSerializable(serializedData.oteZone, undefined) : undefined,
      locked: !!(serializedData && serializedData.locked),
      selected: !!(serializedData && serializedData.selected),
      createdAt: serializedData && isFiniteNumber(serializedData.createdAt) ? serializedData.createdAt : Date.now(),
      updatedAt: serializedData && isFiniteNumber(serializedData.updatedAt) ? serializedData.updatedAt : Date.now()
    };
    this._records.push(record);
    this._applyObjectDescriptionVisibility(record);
    if (record.selected && this._isRecordPresentationVisible(record)) {
      this._selectedRecordId = record.id;
    }
    this._applyRecordPresentationVisibility(record);
    this._series.attachPrimitive(primitive);
    this._enforceRecordsSoftCap();
    this._emitDrawingsChanged();
    if (serializedData && serializedData.editAfterCreate && this._isTextRecordEditable(record)) {
      var manager = this;
      setTimeout(function () {
        manager._selectRecord(record.id);
        manager._beginTextRecordEdit(record);
      }, 0);
    }
    return record;
  };

  AdvancedDrawingToolsManager.prototype.setActiveTool = function (tool, silent, options) {
    this._seriesDataCache = null;
    this._cancelHoverHitTest();
    this._stopAllTools();
    var shouldStartDrawing = !(options && options.startDrawing === false);
    if (tool === 'none' || !tool) {
      this._activeTool = 'none';
    } else if (tool === 'crosshair') {
      this._activeTool = 'crosshair';
    } else if (this._locked) {
      this._activeTool = 'none';
    } else if (this._tools[tool] && typeof this._tools[tool].startDrawing === 'function') {
      this._activeTool = tool;
      if (shouldStartDrawing) {
        this._tools[tool].startDrawing();
      }
    } else {
      this._activeTool = 'none';
    }
    if (this._activeTool !== 'crosshair') {
      this._crosshairLocked = false;
      this._regularCrosshairSeedPending = false;
      this._hideCrosshairOverlay();
    }
    this._refreshRecordPresentationVisibility();
    this._applyChartInteractionMode();
    if (this._activeTool === 'crosshair' && this._crosshairConfig.areaSeriesInspector === true) {
      this._regularCrosshairSeedPending = false;
      this._showLatestAreaSeriesPoint();
    } else {
      this._areaInspectorSeedPending = false;
      if (this._isRegularCrosshairInspector()) {
        this._crosshairLocked = false;
        if (!this._lastCrosshairParam) {
          this._showCenteredCrosshair();
        }
      }
    }
    if (!silent) {
      safeNotify('TOOL_ACTIVE_CHANGED', { tool: this._activeTool, drawingActive: this._isDrawingToolActive() });
    }
  };

  AdvancedDrawingToolsManager.prototype.finishDrawingTool = function (_tool, createdRecordId) {
    this._activeTool = 'none';
    this._crosshairLocked = false;
    this._hideCrosshairOverlay();
    this._refreshRecordPresentationVisibility();
    if (createdRecordId) {
      this._selectRecord(createdRecordId);
    }
    this._applyChartInteractionMode();
    safeNotify('TOOL_ACTIVE_CHANGED', { tool: 'none', drawingActive: false });
  };

  AdvancedDrawingToolsManager.prototype.getActiveTool = function () {
    return this._activeTool;
  };

  AdvancedDrawingToolsManager.prototype.setDrawingsHidden = function (hidden) {
    var nextHidden = !!hidden;
    var hasVisibleChange = this._records.some(function (record) {
      return !!record.hidden !== nextHidden || !!record.visible === nextHidden;
    });
    if (hasVisibleChange) {
      this._pushUndoSnapshot();
    }
    this._hidden = nextHidden;
    if (this._hidden) {
      this._lastEmptyChartTap = null;
      this._endLineEdit(false);
      this._endTextRecordEdit(false);
      this._selectRecord(null);
    }
    this._records.forEach(function (record) {
      record.hidden = !!this._hidden;
      record.visible = !this._hidden;
      this._applyRecordPresentationVisibility(record);
    }, this);
    this._emitDrawingsChanged();
  };

  AdvancedDrawingToolsManager.prototype.setDrawingsLocked = function (locked) {
    this._locked = !!locked;
    if (this._locked) {
      this._endLineEdit(false);
      this._endTextRecordEdit(false);
      this._selectRecord(null);
      this.setActiveTool('none');
    }
    this._refreshRecordPresentationVisibility();
  };

  AdvancedDrawingToolsManager.prototype.setStayInDrawingMode = function (sticky) {
    this._sticky = !!sticky;
  };

  AdvancedDrawingToolsManager.prototype.zoomToFit = function () {
    try {
      this._chart.priceScale('right').applyOptions({ autoScale: true });
      this._chart.timeScale().fitContent();
      this._chart.timeScale().scrollToRealTime();
    } catch (_error) {}
  };

  AdvancedDrawingToolsManager.prototype.setSerializedDrawings = function (drawings) {
    var nextRecords = Array.isArray(drawings)
      ? drawings
        .map(function (record, index) {
          return this._sanitizeSerializedRecord(record, index);
        }, this)
        .filter(function (record) { return record !== null; })
      : [];

    this._seriesDataCache = null;
    this._stopAllTools();
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    this._undoSnapshots = [];
    this._redoSnapshots = [];
    this._undoSnapshotBytes = 0;
    this._redoSnapshotBytes = 0;
    this._lastEmptyChartTap = null;
    this._lastDrawingTap = null;
    this._crosshairLocked = false;
    this._pendingCrosshairState = null;
    this._lastCrosshairState = null;
    this._hideCrosshairOverlay();
    this._selectedRecordId = null;
    this._records.forEach(function (record) {
      this._detachRecord(record);
    }, this);
    this._records = [];

    nextRecords.forEach(function (record) {
      var primitive = this._createPrimitiveForRecord(record);
      if (!primitive) return;
      record.primitive = primitive;
      this._applyObjectDescriptionVisibility(record);
      record.hidden = this._hidden ? true : !!record.hidden;
      record.visible = !record.hidden;
      if (record.selected && this._isRecordPresentationVisible(record)) {
        this._selectedRecordId = record.id;
      }
      this._applyRecordPresentationVisibility(record);
      this._series.attachPrimitive(primitive);
      this._records.push(record);
    }, this);

    this._recountDrawingCounters();
    this._emitDrawingsChanged();
    this._emitSelectionChanged();
  };

  AdvancedDrawingToolsManager.prototype.removeAllDrawings = function () {
    this._stopAllTools();
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    if (this._records.length > 0) {
      this._pushUndoSnapshot();
    }
    this._records.forEach(function (record) {
      this._detachRecord(record);
    }, this);
    this._records = [];
    this._drawingCounter = {};
    this._selectedRecordId = null;
    this._lastEmptyChartTap = null;
    this._lastDrawingTap = null;
    this.setActiveTool('none');
    this._emitDrawingsChanged({ allowEmptySync: true });
    this._emitSelectionChanged();
  };

  AdvancedDrawingToolsManager.prototype.remove = function () {
    try {
      if (this._chart && typeof this._chart.unsubscribeCrosshairMove === 'function') {
        this._chart.unsubscribeCrosshairMove(this._handleCrosshairMove);
      }
    } catch (_unsubscribeMoveError) {}
    try {
      if (this._chart && typeof this._chart.unsubscribeClick === 'function') {
        this._chart.unsubscribeClick(this._handleCrosshairClick);
      }
    } catch (_unsubscribeClickError) {}
    try {
      if (this._drawingBadgesRangeHandler && this._chart && typeof this._chart.timeScale === 'function') {
        var badgeTimeScale = this._chart.timeScale();
        if (badgeTimeScale && typeof badgeTimeScale.unsubscribeVisibleLogicalRangeChange === 'function') {
          badgeTimeScale.unsubscribeVisibleLogicalRangeChange(this._drawingBadgesRangeHandler);
        }
      }
      this._drawingBadgesRangeHandler = null;
    } catch (_badgeUnsubscribeError) {}
    this._destroyDrawingBadgesOverlay();
    try {
      if (typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', this._handleKeyDown, true);
        document.removeEventListener('keyup', this._handleKeyUp, true);
      }
    } catch (_keyError) {}
    this._stopAllTools();
    this._endLineEdit(false);
    this._endTextRecordEdit(false);
    this._records.forEach(function (record) {
      this._detachRecord(record);
    }, this);
    this._records = [];
    this._drawingCounter = {};
    this._undoSnapshots = [];
    this._redoSnapshots = [];
    this._undoSnapshotBytes = 0;
    this._redoSnapshotBytes = 0;
    this._selectedRecordId = null;
    this._activeTool = 'none';
    this._unbindTouchBridge();
    this._destroyCrosshairOverlay();
    Object.keys(this._tools).forEach(function (key) {
      var tool = this._tools[key];
      if (tool && typeof tool.remove === 'function') {
        tool.remove();
      }
    }, this);
  };

  /**
   * Apply Chart Preferences -> Show object descriptions to every live drawing.
   * Safe to call repeatedly from the RN bridge on both platforms.
   */
  AdvancedDrawingToolsManager.prototype._applyObjectDescriptionVisibilityToPrimitive = function (primitive) {
    if (!primitive) return;
    var show = this._showObjectDescriptions !== false;
    try {
      if (typeof primitive.setObjectDescriptionsVisible === 'function') {
        primitive.setObjectDescriptionsVisible(show);
      } else {
        primitive._objectDescriptionsVisible = show;
        if (typeof primitive.requestUpdate === 'function') {
          primitive.requestUpdate();
        }
      }
    } catch (_applyError) {}
  };

  AdvancedDrawingToolsManager.prototype._applyObjectDescriptionVisibility = function (record) {
    if (!record) return;
    this._applyObjectDescriptionVisibilityToPrimitive(record.primitive);
  };

  AdvancedDrawingToolsManager.prototype.setShowObjectDescriptions = function (enabled) {
    this._showObjectDescriptions = enabled !== false;
    objectDescriptionsVisibleByDefault = this._showObjectDescriptions;
    (this._records || []).forEach(function (record) {
      this._applyObjectDescriptionVisibility(record);
    }, this);
    Object.keys(this._tools || {}).forEach(function (key) {
      var tool = this._tools[key];
      if (tool && tool._preview) {
        this._applyObjectDescriptionVisibilityToPrimitive(tool._preview);
      }
    }, this);
  };

  AdvancedDrawingToolsManager.prototype.getShowObjectDescriptions = function () {
    return this._showObjectDescriptions !== false;
  };

  window.DrawingToolsManager = AdvancedDrawingToolsManager;
})();
`;
