// =============================================================================
// FILE: liveChartPreviewPriceScaleScript.ts
//
// Script for the live chart preview: the up / down behavior of the price scale, done the way MT5
// (the MetaTrader 5 trading app) does it. With it the user can:
// - drag up / down on the right price axis to stretch or squeeze the prices (the price under the
//   finger stays in place); double tap the axis to go back to automatic scaling;
// - drag the chart body up / down to move the prices (and left / right to scroll in time); a quick
//   flick keeps gliding and slows down by itself;
// - pinch with two fingers spread vertically to stretch or squeeze the prices.
// Each manual change turns off the library's auto-scale and keeps the chosen price range.
//
// The live chart preview (LiveChartPreview.native.tsx) is a second, smaller chart that runs in its
// own WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// The Chart screen uses it for the extra chart windows when the screen is split into several
// panes. That component pastes this script, and the other preview scripts, into its HTML page. So
// the script shares the page's globals (chart, series, chartHost, ...). The page still owns chart
// creation, candle data, the live price badge and the pane tap / double tap handling; this script
// owns only the touch handling and the manual price range. Every pane has its own WebView, so two
// panes can be moved and scaled on their own.
//
// How the page and the app use it: the page calls installPreviewPriceScaleInteractions after it
// creates a chart and detachPreviewPriceScaleInteractions / resetPreviewPriceScale before it
// rebuilds it. setPreviewChartAutoScaleEnabled and setPreviewVerticalScrollingLocked follow the
// app's "Auto-scale" and "lock vertical scrolling" settings: when either is on, the user cannot
// move the prices up / down. The page asks shouldSuppressPreviewPaneTap before it reports a pane
// tap, so a price-scale gesture is never also treated as "select this pane". Other preview scripts
// use normalizePreviewPriceScaleRange, getPreviewRightPriceScaleApi and
// resolvePreviewPriceScaleHostMetrics from here.
//
// Main parts of the script, in order:
// - Settings (from ChartScreen.constants and mt5PriceScaleGesture.ts): smallest axis width, how
//   strongly a drag zooms ("octaves" = doublings of the price range), drag and pan start
//   distances, double-tap time and distance, how long pane taps are ignored after a gesture, glide
//   speeds.
// - The shared MT5 drag formula (resolveMt5PriceScaleDragRange), pasted in from
//   mt5PriceScaleGesture.ts, then the state: auto-scale and lock flags, the manual range, the
//   running axis drag / body pan / glide / pinch, the last axis tap and the pointers on screen.
// - normalizePreviewPriceScaleRange, getPreviewRightPriceScaleApi,
//   resolvePreviewPriceScaleHostMetrics: clean a price range (low first), get the right price
//   scale, and measure the chart box and the axis position on the page.
// - isPreviewRightPriceScaleGesturePoint, suppressPreviewPriceScalePaneTap,
//   shouldSuppressPreviewPaneTap: is a finger on the price axis; block pane taps for a short time.
// - resolvePreviewPriceScaleStartRange: the price range to start from (manual range, else the
//   visible range, else measured from the screen).
// - refreshPreviewPriceScaleBadge: redraws the live price badge, the axis labels and the trade
//   lines after the price range changes.
// - rememberPreviewManualPriceScale, applyPreviewManualPriceScaleRange,
//   getPreviewManualPriceScaleSnapshot, restorePreviewManualPriceScale,
//   reapplyPreviewManualPriceScale: store, apply (auto-scale off), copy and re-apply the manual
//   range. The "reference span" remembers the original range size for the zoom limits.
// - stopPreviewPriceScaleGlide, applyPreviewPriceAutoScaleState, enablePreviewPriceAutoScale,
//   resetPreviewPriceScale: stop gliding; switch auto-scale; forget the manual range.
// - setPreviewChartAutoScaleEnabled, setPreviewVerticalScrollingLocked,
//   isPreviewVerticalPriceMovementBlocked: follow the app settings described above.
// - applyPreviewPriceScaleInteractionOptions: chart options: the library may scroll and zoom in
//   time, but never moves prices itself (this script does that).
// - resolvePreviewPriceScaleMinimumSpan: the smallest price range allowed, so the axis still shows
//   sensible steps at the instrument's smallest price step.
// - beginPreviewAxisPriceScaleGesture, movePreviewAxisPriceScaleGesture,
//   consumePreviewAxisDoubleTap, finishPreviewAxisPriceScaleGesture: the right-axis drag. Small
//   drags zoom gently and longer drags ramp up to full speed; a tap that is a double tap resets to
//   auto-scale.
// - beginPreviewBodyPricePan, movePreviewBodyPricePan, startPreviewPriceScaleGlide,
//   finishPreviewBodyPricePan: moving the chart body (prices up / down, time left / right), with
//   the finger speed measured for the glide after release.
// - stopPreviewPriceScaleEvent, resolvePreviewPriceScaleEventPoint, clearPreviewBodyPanPending:
//   small event helpers.
// - resolvePreviewActivePinchPair, beginPreviewMultiTouchVerticalScale,
//   movePreviewMultiTouchVerticalScale, beginPreviewPriceScalePinch: two-finger gestures. A pinch
//   that is mostly horizontal is left to the library (time zoom); a mostly vertical pinch scales
//   the prices around the point between the fingers.
// - isPreviewBottomTimeScaleGesturePoint: is a finger on the time axis (left to the library).
// - onPreviewPriceScaleInputStart, onPreviewPriceScaleInputMove, onPreviewPriceScaleInputEnd:
//   decide which gesture a touch starts (axis drag, body pan after 6 px of vertical movement,
//   pinch) and drive or finish it.
// - installPreviewPriceScaleInteractions, detachPreviewPriceScaleInteractions: add or remove the
//   pointer (or touch) listeners on the chart box and clear all gesture state.
// - notifyPreviewPriceScaleResized: after a resize, re-applies options and the manual range.
// - The public functions are also put on window so the page can call them.
// =============================================================================

// Imports: the smallest width of the right price axis, and the MT5 price-scale drag settings plus
// the drag formula script from mt5PriceScaleGesture.ts.
import { CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH } from '../ChartScreen.constants';
import {
  MT5_PRICE_SCALE_BOUND_OCTAVES,
  MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS,
  MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
  MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
  MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
} from '../mt5PriceScaleGesture';

// The script text (see the file header for its parts). String.raw keeps backslashes in the text as
// they are. The imported values and the formula script are filled in once, when the app loads this
// file.
/**
 * MT5-style vertical price-scale behavior for the lightweight auxiliary chart.
 *
 * The script intentionally owns only interaction and manual-range state. The
 * preview host continues to own chart creation, candle data, the live-price
 * badge, and pane tap/double-tap routing. All state is scoped to the WebView so
 * two divided panes can be moved and scaled independently.
 */
export const LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT = String.raw`
      var PREVIEW_PRICE_SCALE_MINIMUM_WIDTH = ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH};
      var PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT = ${MT5_PRICE_SCALE_OCTAVES_PER_PLOT};
      var PREVIEW_PRICE_SCALE_BOUND_OCTAVES = ${MT5_PRICE_SCALE_BOUND_OCTAVES};
      var PREVIEW_PRICE_SCALE_MAX_DRAG_OCTAVES = ${MT5_PRICE_SCALE_MAX_DRAG_OCTAVES};
      var PREVIEW_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS = ${MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS};
      var PREVIEW_PRICE_SCALE_AXIS_DRAG_THRESHOLD_PX = 3;
      var PREVIEW_PRICE_SCALE_BODY_PAN_THRESHOLD_PX = 4;
      var PREVIEW_PRICE_SCALE_AXIS_DOUBLE_TAP_MS = 350;
      var PREVIEW_PRICE_SCALE_AXIS_DOUBLE_TAP_DISTANCE_PX = 24;
      var PREVIEW_PRICE_SCALE_PANE_TAP_SUPPRESSION_MS = 450;
      var PREVIEW_PRICE_SCALE_LABEL_TARGET_GAP_PX = 30;
      var PREVIEW_PRICE_SCALE_GLIDE_MIN_VELOCITY_PX_MS = 0.16;
      var PREVIEW_PRICE_SCALE_GLIDE_MAX_VELOCITY_PX_MS = 6;
      var PREVIEW_PRICE_SCALE_GLIDE_DECAY_PER_FRAME = 0.968;
      var PREVIEW_PRICE_SCALE_GLIDE_STOP_VELOCITY_PX_MS = 0.015;
      var PREVIEW_PRICE_SCALE_EMA_TAU_MS = 20.87;
      var PREVIEW_PRICE_SCALE_GLIDE_REF_MS = 1000 / 60;
      var PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE = 32;

      function nowPreviewHiResMs() {
        return (typeof performance !== 'undefined' && typeof performance.now === 'function')
          ? performance.now()
          : Date.now();
      }

      ${MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS}

      var previewPriceScaleAutoScaleEnabled = false;
      var previewPriceScaleManualAutoScaleDisabled = false;
      var previewPriceScaleVerticalScrollingLocked = false;
      var previewPriceScaleManualRange = null;
      var previewPriceScaleReferenceSpan = null;
      var previewPriceScaleAxisGesture = null;
      var previewPriceScaleBodyPanPending = null;
      var previewPriceScaleBodyPan = null;
      var previewPriceScaleGlide = null;
      var previewPriceScaleLastAxisTap = null;
      var previewPriceScaleTapSuppressedUntil = 0;
      var previewPriceScaleDetachListeners = null;
      var previewPriceScaleActivePointerIds = Object.create(null);
      var previewPriceScaleActivePointerCoords = Object.create(null);
      var previewPriceScalePinchActive = false;
      var previewPriceScaleMultiTouchState = null;
      var previewPriceScaleHostRectCache = null;
      var previewPriceScaleHostRectCacheHost = null;
      var previewPriceScaleHostRectCacheAt = 0;
      var PREVIEW_PRICE_SCALE_HOST_RECT_TTL_MS = 250;

      function invalidatePreviewPriceScaleHostRectCache() {
        previewPriceScaleHostRectCache = null;
        previewPriceScaleHostRectCacheHost = null;
        previewPriceScaleHostRectCacheAt = 0;
      }

      function normalizePreviewPriceScaleRange(range) {
        if (!range) return null;
        var from = Number(range.from);
        var to = Number(range.to);
        if (!isFinite(from) || !isFinite(to) || from === to) return null;
        return from < to ? { from: from, to: to } : { from: to, to: from };
      }

      function getPreviewRightPriceScaleApi() {
        try {
          return chart && typeof chart.priceScale === 'function'
            ? chart.priceScale('right')
            : null;
        } catch (_error) {
          return null;
        }
      }

      function resolvePreviewPriceScaleHostMetrics() {
        if (!chartHost) return null;
        var now = Date.now();
        var rect = null;
        if (
          previewPriceScaleHostRectCache &&
          previewPriceScaleHostRectCacheHost === chartHost &&
          (now - previewPriceScaleHostRectCacheAt) < PREVIEW_PRICE_SCALE_HOST_RECT_TTL_MS
        ) {
          rect = previewPriceScaleHostRectCache;
        } else {
          rect = typeof chartHost.getBoundingClientRect === 'function'
            ? chartHost.getBoundingClientRect()
            : null;
          if (rect) {
            previewPriceScaleHostRectCache = rect;
            previewPriceScaleHostRectCacheHost = chartHost;
            previewPriceScaleHostRectCacheAt = now;
          }
        }
        var width = Math.max(
          0,
          Number(rect && rect.width) || Number(chartHost.clientWidth) || 0
        );
        var height = Math.max(
          0,
          Number(rect && rect.height) || Number(chartHost.clientHeight) || 0
        );
        if (!(width > 0) || !(height > 0)) return null;
        var left = Number(rect && rect.left) || 0;
        var top = Number(rect && rect.top) || 0;
        var measuredAxisWidth = 0;
        try {
          var priceScaleApi = getPreviewRightPriceScaleApi();
          measuredAxisWidth = priceScaleApi && typeof priceScaleApi.width === 'function'
            ? Number(priceScaleApi.width())
            : 0;
        } catch (_error) {
          measuredAxisWidth = 0;
        }
        var axisWidth = Math.min(
          width,
          Math.max(
            PREVIEW_PRICE_SCALE_MINIMUM_WIDTH,
            isFinite(measuredAxisWidth) && measuredAxisWidth > 0 ? measuredAxisWidth : 0
          )
        );
        return {
          axisLeft: left + width - axisWidth,
          axisRight: left + width,
          axisWidth: axisWidth,
          height: height,
          left: left,
          top: top,
          width: width
        };
      }

      function isPreviewRightPriceScaleGesturePoint(clientX, clientY) {
        var x = Number(clientX);
        var y = Number(clientY);
        var metrics = resolvePreviewPriceScaleHostMetrics();
        if (!metrics || !isFinite(x) || !isFinite(y)) return false;
        return (
          x >= metrics.axisLeft - 6 &&
          x <= metrics.axisRight + 4 &&
          y >= metrics.top &&
          y <= metrics.top + metrics.height
        );
      }

      function suppressPreviewPriceScalePaneTap() {
        previewPriceScaleTapSuppressedUntil =
          Date.now() + PREVIEW_PRICE_SCALE_PANE_TAP_SUPPRESSION_MS;
      }

      function shouldSuppressPreviewPaneTap(clientX, clientY) {
        return (
          isPreviewRightPriceScaleGesturePoint(clientX, clientY) ||
          previewPriceScaleAxisGesture !== null ||
          previewPriceScaleBodyPan !== null ||
          previewPriceScalePinchActive ||
          Date.now() <= previewPriceScaleTapSuppressedUntil
        );
      }

      function resolvePreviewPriceScaleStartRange() {
        var manualRange = normalizePreviewPriceScaleRange(previewPriceScaleManualRange);
        if (manualRange) return manualRange;
        try {
          var priceScaleApi = getPreviewRightPriceScaleApi();
          var visibleRange = priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function'
            ? priceScaleApi.getVisibleRange()
            : null;
          visibleRange = normalizePreviewPriceScaleRange(visibleRange);
          if (visibleRange) return visibleRange;
        } catch (_error) {}
        try {
          var metrics = resolvePreviewPriceScaleHostMetrics();
          if (!metrics || !series || typeof series.coordinateToPrice !== 'function') return null;
          var topPrice = series.coordinateToPrice(0);
          var bottomPrice = series.coordinateToPrice(metrics.height);
          return normalizePreviewPriceScaleRange({ from: topPrice, to: bottomPrice });
        } catch (_error) {
          return null;
        }
      }

      function refreshPreviewPriceScaleBadge() {
        try {
          if (typeof renderPreviewLivePriceBadge === 'function') {
            renderPreviewLivePriceBadge();
          }
        } catch (_error) {}
        try {
          if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
            schedulePreviewRightPriceAxisRefresh();
          }
        } catch (_error) {}
        try {
          if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
            schedulePreviewTradeOverlayRefresh();
          }
        } catch (_error) {}
      }

      function rememberPreviewManualPriceScale(range, referenceSpan) {
        var normalized = normalizePreviewPriceScaleRange(range);
        if (!normalized) return false;
        previewPriceScaleManualRange = normalized;
        var resolvedReferenceSpan = Number(referenceSpan);
        if (isFinite(resolvedReferenceSpan) && resolvedReferenceSpan > 0) {
          previewPriceScaleReferenceSpan = resolvedReferenceSpan;
        } else if (!(previewPriceScaleReferenceSpan > 0)) {
          previewPriceScaleReferenceSpan = normalized.to - normalized.from;
        }
        return true;
      }

      function applyPreviewManualPriceScaleRange(range, referenceSpan) {
        var normalized = normalizePreviewPriceScaleRange(range);
        var priceScaleApi = getPreviewRightPriceScaleApi();
        if (!normalized || !priceScaleApi || typeof priceScaleApi.setVisibleRange !== 'function') {
          return false;
        }
        rememberPreviewManualPriceScale(normalized, referenceSpan);
        try {
          if (!previewPriceScaleManualAutoScaleDisabled) {
            if (typeof priceScaleApi.setAutoScale === 'function') {
              priceScaleApi.setAutoScale(false);
            } else if (typeof priceScaleApi.applyOptions === 'function') {
              priceScaleApi.applyOptions({ autoScale: false });
            }
            previewPriceScaleManualAutoScaleDisabled = true;
          }
        } catch (_error) {}
        try {
          priceScaleApi.setVisibleRange({ from: normalized.from, to: normalized.to });
        } catch (_error) {
          return false;
        }
        refreshPreviewPriceScaleBadge();
        return true;
      }

      function getPreviewManualPriceScaleSnapshot() {
        var range = normalizePreviewPriceScaleRange(previewPriceScaleManualRange);
        if (!range) return null;
        var span = range.to - range.from;
        return {
          from: range.from,
          to: range.to,
          referenceSpan:
            typeof previewPriceScaleReferenceSpan === 'number' &&
            isFinite(previewPriceScaleReferenceSpan) &&
            previewPriceScaleReferenceSpan > 0
              ? previewPriceScaleReferenceSpan
              : span
        };
      }

      function restorePreviewManualPriceScale(snapshot) {
        if (previewPriceScaleAutoScaleEnabled) return false;
        var range = normalizePreviewPriceScaleRange(snapshot);
        if (!range) return false;
        previewPriceScaleManualAutoScaleDisabled = false;
        var referenceSpan = Number(snapshot && snapshot.referenceSpan);
        return applyPreviewManualPriceScaleRange(
          range,
          isFinite(referenceSpan) && referenceSpan > 0
            ? referenceSpan
            : range.to - range.from
        );
      }

      function reapplyPreviewManualPriceScale() {
        var snapshot = getPreviewManualPriceScaleSnapshot();
        return snapshot ? restorePreviewManualPriceScale(snapshot) : false;
      }

      function stopPreviewPriceScaleGlide() {
        if (!previewPriceScaleGlide) return;
        if (previewPriceScaleGlide.raf) {
          try { cancelAnimationFrame(previewPriceScaleGlide.raf); } catch (_error) {}
        }
        previewPriceScaleGlide = null;
      }

      function applyPreviewPriceAutoScaleState(enabled) {
        var priceScaleApi = getPreviewRightPriceScaleApi();
        if (!priceScaleApi) return false;
        var applied = false;
        try {
          if (typeof priceScaleApi.applyOptions === 'function') {
            priceScaleApi.applyOptions({ autoScale: enabled === true });
            applied = true;
          }
          if (typeof priceScaleApi.setAutoScale === 'function') {
            priceScaleApi.setAutoScale(enabled === true);
            applied = true;
          }
          previewPriceScaleManualAutoScaleDisabled = enabled !== true;
        } catch (_error) {
          return false;
        }
        refreshPreviewPriceScaleBadge();
        return applied;
      }

      function enablePreviewPriceAutoScale() {
        previewPriceScaleManualAutoScaleDisabled = false;
        return applyPreviewPriceAutoScaleState(true);
      }

      function resetPreviewPriceScale() {
        stopPreviewPriceScaleGlide();
        previewPriceScaleManualRange = null;
        previewPriceScaleReferenceSpan = null;
        previewPriceScaleAxisGesture = null;
        previewPriceScaleBodyPan = null;
        previewPriceScaleBodyPanPending = null;
        previewPriceScaleLastAxisTap = null;
        suppressPreviewPriceScalePaneTap();
        return enablePreviewPriceAutoScale();
      }

      function setPreviewChartAutoScaleEnabled(enabled) {
        previewPriceScaleAutoScaleEnabled = enabled === true;
        if (previewPriceScaleAutoScaleEnabled) {
          resetPreviewPriceScale();
        } else {
          applyPreviewPriceAutoScaleState(false);
          reapplyPreviewManualPriceScale();
        }
        return previewPriceScaleAutoScaleEnabled;
      }

      function setPreviewVerticalScrollingLocked(locked) {
        previewPriceScaleVerticalScrollingLocked = locked === true;
        if (previewPriceScaleVerticalScrollingLocked) {
          stopPreviewPriceScaleGlide();
          previewPriceScaleAxisGesture = null;
          previewPriceScaleBodyPan = null;
          previewPriceScaleBodyPanPending = null;
          reapplyPreviewManualPriceScale();
        }
        return previewPriceScaleVerticalScrollingLocked;
      }

      function isPreviewVerticalPriceMovementBlocked() {
        return previewPriceScaleVerticalScrollingLocked || previewPriceScaleAutoScaleEnabled;
      }

      function applyPreviewPriceScaleInteractionOptions() {
        try {
          if (!chart || typeof chart.applyOptions !== 'function') return false;
          chart.applyOptions({
            handleScroll: {
              mouseWheel: true,
              pressedMouseMove: true,
              horzTouchDrag: true,
              vertTouchDrag: false
            },
            handleScale: {
              mouseWheel: true,
              pinch: true,
              axisPressedMouseMove: { time: true, price: false }
            },
            rightPriceScale: {
              visible: true,
              entireTextOnly: false,
              minimumWidth: PREVIEW_PRICE_SCALE_MINIMUM_WIDTH
            }
          });
          return true;
        } catch (_error) {
          return false;
        }
      }

      function resolvePreviewPriceScaleMinimumSpan(startSpan, plotHeight, minMove) {
        var labelCount = Math.max(
          7,
          Math.min(30, Math.floor(plotHeight / PREVIEW_PRICE_SCALE_LABEL_TARGET_GAP_PX) + 1)
        );
        var intervals = Math.max(1, labelCount - 1);
        var coordinateSpan = 0;
        try {
          if (series && typeof series.coordinateToPrice === 'function') {
            var topPrice = Number(series.coordinateToPrice(8.5));
            var bottomPrice = Number(series.coordinateToPrice(Math.max(8.5, plotHeight - 8.5)));
            if (isFinite(topPrice) && isFinite(bottomPrice)) {
              coordinateSpan = Math.abs(topPrice - bottomPrice);
            }
          }
        } catch (_error) {
          coordinateSpan = 0;
        }
        var projection = coordinateSpan > 0 && startSpan > 0
          ? coordinateSpan / startSpan
          : 0;
        return projection > 0 && isFinite(projection)
          ? (minMove * intervals) / projection
          : minMove * PREVIEW_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS;
      }

      function beginPreviewAxisPriceScaleGesture(event, clientX, clientY) {
        if (isPreviewVerticalPriceMovementBlocked()) return false;
        var range = resolvePreviewPriceScaleStartRange();
        var metrics = resolvePreviewPriceScaleHostMetrics();
        if (!range || !metrics) return false;
        var startSpan = range.to - range.from;
        if (!(startSpan > 0)) return false;
        var localY = Number(clientY) - metrics.top;
        var anchorPrice = null;
        try {
          anchorPrice = series && typeof series.coordinateToPrice === 'function'
            ? Number(series.coordinateToPrice(localY))
            : null;
        } catch (_error) {
          anchorPrice = null;
        }
        var anchorRatio = typeof anchorPrice === 'number' && isFinite(anchorPrice)
          ? (range.to - anchorPrice) / startSpan
          : localY / metrics.height;
        var decimals = Number(window._previewDisplayDecimals);
        decimals = isFinite(decimals) ? Math.max(0, Math.min(10, Math.round(decimals))) : 2;
        var minMove = 1 / Math.pow(10, decimals);
        var referenceSpan =
          typeof previewPriceScaleReferenceSpan === 'number' &&
          isFinite(previewPriceScaleReferenceSpan) &&
          previewPriceScaleReferenceSpan > 0
            ? previewPriceScaleReferenceSpan
            : startSpan;
        var capturedPointerId = null;
        if (
          event &&
          typeof event.pointerId === 'number' &&
          chartHost &&
          typeof chartHost.setPointerCapture === 'function'
        ) {
          try {
            chartHost.setPointerCapture(event.pointerId);
            capturedPointerId = event.pointerId;
          } catch (_error) {}
        }
        var minimumSpan = resolvePreviewPriceScaleMinimumSpan(startSpan, metrics.height, minMove);
        var octavesToMin =
          startSpan > minimumSpan && minimumSpan > 0
            ? Math.log(startSpan / minimumSpan) / Math.LN2
            : PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT;
        previewPriceScaleAxisGesture = {
          anchorRatio: anchorRatio,
          maxDragOctaves: Math.max(
            PREVIEW_PRICE_SCALE_MAX_DRAG_OCTAVES,
            Math.ceil(octavesToMin) + 4
          ),
          minimumSpan: minimumSpan,
          minMove: minMove,
          moved: false,
          octavesPerPlot: Math.max(
            PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT,
            Math.ceil((octavesToMin / 0.55) * 100) / 100
          ),
          plotHeight: metrics.height,
          pointerId: capturedPointerId,
          referenceSpan: referenceSpan,
          startFrom: range.from,
          startTo: range.to,
          startX: Number(clientX),
          startY: Number(clientY)
        };
        previewPriceScaleBodyPan = null;
        previewPriceScaleBodyPanPending = null;
        stopPreviewPriceScaleGlide();
        suppressPreviewPriceScalePaneTap();
        return true;
      }

      function movePreviewAxisPriceScaleGesture(clientY) {
        var state = previewPriceScaleAxisGesture;
        var y = Number(clientY);
        if (!state || !isFinite(y)) return false;
        var deltaY = y - state.startY;
        if (!state.moved && Math.abs(deltaY) < PREVIEW_PRICE_SCALE_AXIS_DRAG_THRESHOLD_PX) {
          return false;
        }
        // FIX (Preview Price Scale Smooth Drag Ramp):
        // Use a gentle initial sensitivity for small finger drags and smoothly ramp up
        // to targetOctavesPerPlot on longer drags so the preview chart scales smoothly
        // without sudden vertical shrinking while still reaching the finest price step.
        var targetOctavesPerPlot = window._fullChartParity
          ? (state.octavesPerPlot || PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT)
          : PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT;
        var rampRatio = Math.min(
          1,
          Math.max(0, (Math.abs(deltaY) - 20) / Math.max(1, (state.plotHeight || 300) * 0.35))
        );
        var effectiveOctavesPerPlot =
          PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT +
          (targetOctavesPerPlot - PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT) * rampRatio;
        var nextRange = resolveMt5PriceScaleDragRange({
          anchorRatio: state.anchorRatio,
          boundOctaves: PREVIEW_PRICE_SCALE_BOUND_OCTAVES,
          deltaY: deltaY,
          maxDragOctaves: state.maxDragOctaves || PREVIEW_PRICE_SCALE_MAX_DRAG_OCTAVES,
          minMove: state.minMove,
          minimumSpan: state.minimumSpan,
          minVisibleTickIntervals: PREVIEW_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
          octavesPerPlot: effectiveOctavesPerPlot,
          plotHeight: state.plotHeight,
          referenceSpan: state.referenceSpan,
          startFrom: state.startFrom,
          startTo: state.startTo
        });
        if (!nextRange) return false;
        state.moved = true;
        suppressPreviewPriceScalePaneTap();
        return applyPreviewManualPriceScaleRange(nextRange, state.referenceSpan);
      }

      function consumePreviewAxisDoubleTap(state) {
        if (!state) return false;
        var now = Date.now();
        var previous = previewPriceScaleLastAxisTap;
        var dx = previous ? state.startX - previous.x : Infinity;
        var dy = previous ? state.startY - previous.y : Infinity;
        var maxDistanceSquared =
          PREVIEW_PRICE_SCALE_AXIS_DOUBLE_TAP_DISTANCE_PX *
          PREVIEW_PRICE_SCALE_AXIS_DOUBLE_TAP_DISTANCE_PX;
        var isDoubleTap = !!previous &&
          now - previous.at >= 0 &&
          now - previous.at <= PREVIEW_PRICE_SCALE_AXIS_DOUBLE_TAP_MS &&
          dx * dx + dy * dy <= maxDistanceSquared;
        previewPriceScaleLastAxisTap = isDoubleTap
          ? null
          : { at: now, x: state.startX, y: state.startY };
        return isDoubleTap;
      }

      function finishPreviewAxisPriceScaleGesture(cancelled) {
        var state = previewPriceScaleAxisGesture;
        if (!state) return false;
        previewPriceScaleAxisGesture = null;
        if (
          state.pointerId !== null &&
          state.pointerId !== undefined &&
          chartHost &&
          typeof chartHost.releasePointerCapture === 'function'
        ) {
          try { chartHost.releasePointerCapture(state.pointerId); } catch (_error) {}
        }
        if (state.moved) {
          reapplyPreviewManualPriceScale();
          previewPriceScaleLastAxisTap = null;
        } else if (cancelled !== true && consumePreviewAxisDoubleTap(state)) {
          resetPreviewPriceScale();
        }
        suppressPreviewPriceScalePaneTap();
        refreshPreviewPriceScaleBadge();
        return true;
      }

      function beginPreviewBodyPricePan(clientX, clientY) {
        if (isPreviewVerticalPriceMovementBlocked()) return false;
        var range = resolvePreviewPriceScaleStartRange();
        var metrics = resolvePreviewPriceScaleHostMetrics();
        if (!range || !metrics) return false;
        var span = range.to - range.from;
        if (!(span > 0)) return false;
        var timeScaleApi =
          chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
        var startLogicalRange =
          timeScaleApi && typeof timeScaleApi.getVisibleLogicalRange === 'function'
            ? timeScaleApi.getVisibleLogicalRange()
            : null;
        var logicalSpan =
          startLogicalRange &&
          typeof startLogicalRange.from === 'number' &&
          typeof startLogicalRange.to === 'number' &&
          isFinite(startLogicalRange.from) &&
          isFinite(startLogicalRange.to) &&
          startLogicalRange.to > startLogicalRange.from
            ? startLogicalRange.to - startLogicalRange.from
            : 0;
        var plotWidth = Math.max(1, (metrics.width || 0) - (metrics.axisWidth || 0));
        var panStartNow = nowPreviewHiResMs();
        var velYBuf = new Array(PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE);
        var velXBuf = new Array(PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE);
        var velTBuf = new Array(PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE);
        velYBuf[0] = Number(clientY);
        velXBuf[0] = Number(clientX);
        velTBuf[0] = panStartNow;
        previewPriceScaleBodyPan = {
          horizontalMoved: false,
          latestLogicalRange:
            logicalSpan > 0
              ? { from: startLogicalRange.from, to: startLogicalRange.to }
              : null,
          latestRange: { from: range.from, to: range.to },
          lastMoveAt: null,
          lastMoveX: Number(clientX),
          lastMoveY: Number(clientY),
          logicalPerPixel: logicalSpan > 0 && plotWidth > 0 ? logicalSpan / plotWidth : 0,
          pricePerPixel: span / metrics.height,
          referenceSpan:
            typeof previewPriceScaleReferenceSpan === 'number' && previewPriceScaleReferenceSpan > 0
              ? previewPriceScaleReferenceSpan
              : span,
          startAt: panStartNow,
          startFrom: range.from,
          startLogicalRange:
            logicalSpan > 0
              ? { from: startLogicalRange.from, to: startLogicalRange.to }
              : null,
          startTo: range.to,
          startX: Number(clientX),
          startY: Number(clientY),
          velCount: 1,
          velHead: 1,
          velT: velTBuf,
          velX: velXBuf,
          velY: velYBuf,
          velocityPxMs: 0
        };
        stopPreviewPriceScaleGlide();
        suppressPreviewPriceScalePaneTap();
        previewPriceScaleManualAutoScaleDisabled = false;
        return applyPreviewManualPriceScaleRange(range, previewPriceScaleBodyPan.referenceSpan);
      }

      function resolvePreviewBodyPanReleaseVelocity(state) {
        if (!state || !(state.velCount >= 2)) {
          return { vx: 0, vy: state && isFinite(state.velocityPxMs) ? state.velocityPxMs : 0 };
        }
        var now = nowPreviewHiResMs();
        var newestIdx = (state.velHead - 1 + PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE) % PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE;
        var newestT = state.velT[newestIdx];
        if (typeof newestT !== 'number' || now - newestT > 95) {
          return { vx: 0, vy: 0 };
        }
        var newestY = state.velY[newestIdx];
        var newestX = state.velX[newestIdx];
        var anchorIdx = newestIdx;
        for (var offset = 1; offset < state.velCount; offset += 1) {
          var idx = (state.velHead - 1 - offset + PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE) % PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE;
          var dtWindow = newestT - state.velT[idx];
          if (dtWindow > 90 && anchorIdx !== newestIdx) {
            break;
          }
          anchorIdx = idx;
          if (dtWindow >= 42) {
            break;
          }
        }
        var spanMs = newestT - state.velT[anchorIdx];
        if (!(spanMs >= 4)) {
          return { vx: 0, vy: state && isFinite(state.velocityPxMs) ? state.velocityPxMs : 0 };
        }
        return {
          vx: state.horizontalMoved ? (newestX - state.velX[anchorIdx]) / spanMs : 0,
          vy: (newestY - state.velY[anchorIdx]) / spanMs
        };
      }

      function movePreviewBodyPricePan(clientY, clientX) {
        var state = previewPriceScaleBodyPan;
        var y = Number(clientY);
        if (!state || !isFinite(y)) return false;
        var now = nowPreviewHiResMs();
        var x = Number(clientX);
        var head = state.velHead % PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE;
        state.velY[head] = y;
        state.velX[head] = isFinite(x) ? x : state.lastMoveX;
        state.velT[head] = now;
        state.velHead = (head + 1) % PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE;
        if (state.velCount < PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE) {
          state.velCount += 1;
        }
        if (typeof state.lastMoveAt === 'number') {
          var elapsed = now - state.lastMoveAt;
          if (elapsed > 0 && elapsed < 120) {
            var instantVelocity = (y - state.lastMoveY) / elapsed;
            var emaAlpha = 1 - Math.exp(-Math.max(1, elapsed) / PREVIEW_PRICE_SCALE_EMA_TAU_MS);
            state.velocityPxMs = emaAlpha * instantVelocity + (1 - emaAlpha) * state.velocityPxMs;
          } else if (elapsed >= 120) {
            state.velocityPxMs = 0;
          }
        }
        state.lastMoveAt = now;
        state.lastMoveY = y;
        if (
          isFinite(x) &&
          isFinite(state.startX) &&
          state.startLogicalRange &&
          state.logicalPerPixel > 0 &&
          chart &&
          typeof chart.timeScale === 'function'
        ) {
          state.lastMoveX = x;
          var deltaX = x - state.startX;
          if (Math.abs(deltaX) > 0.5 || state.horizontalMoved) {
            state.horizontalMoved = true;
            var logicalDelta = -deltaX * state.logicalPerPixel;
            var nextFrom = state.startLogicalRange.from + logicalDelta;
            var nextTo = state.startLogicalRange.to + logicalDelta;
            var timeScaleApi = chart.timeScale();
            if (
              timeScaleApi &&
              typeof timeScaleApi.setVisibleLogicalRange === 'function' &&
              isFinite(nextFrom) &&
              isFinite(nextTo) &&
              nextTo > nextFrom
            ) {
              state.latestLogicalRange = { from: nextFrom, to: nextTo };
              try {
                timeScaleApi.setVisibleLogicalRange(state.latestLogicalRange);
              } catch (_error) {}
            }
          }
        }
        var priceDelta = (y - state.startY) * state.pricePerPixel;
        state.latestRange = {
          from: state.startFrom + priceDelta,
          to: state.startTo + priceDelta
        };
        suppressPreviewPriceScalePaneTap();
        return applyPreviewManualPriceScaleRange(state.latestRange, state.referenceSpan);
      }

      function startPreviewPriceScaleGlide(
        velocityPxMs,
        pricePerPixel,
        startRange,
        referenceSpan,
        velocityXPxMs,
        logicalPerPixel,
        startLogicalRange
      ) {
        stopPreviewPriceScaleGlide();
        var range = normalizePreviewPriceScaleRange(startRange);
        var velocity = Number(velocityPxMs);
        if (
          !range ||
          !(pricePerPixel > 0) ||
          !isFinite(velocity) ||
          Math.abs(velocity) < PREVIEW_PRICE_SCALE_GLIDE_MIN_VELOCITY_PX_MS ||
          isPreviewVerticalPriceMovementBlocked()
        ) return false;
        velocity = Math.max(
          -PREVIEW_PRICE_SCALE_GLIDE_MAX_VELOCITY_PX_MS,
          Math.min(PREVIEW_PRICE_SCALE_GLIDE_MAX_VELOCITY_PX_MS, velocity)
        );
        var velocityX =
          typeof velocityXPxMs === 'number' &&
          isFinite(velocityXPxMs) &&
          typeof logicalPerPixel === 'number' &&
          logicalPerPixel > 0 &&
          startLogicalRange &&
          startLogicalRange.to > startLogicalRange.from
            ? Math.max(
                -PREVIEW_PRICE_SCALE_GLIDE_MAX_VELOCITY_PX_MS,
                Math.min(PREVIEW_PRICE_SCALE_GLIDE_MAX_VELOCITY_PX_MS, velocityXPxMs)
              )
            : 0;
        if (Math.abs(velocityX) < PREVIEW_PRICE_SCALE_GLIDE_MIN_VELOCITY_PX_MS) {
          velocityX = 0;
        }
        var glide = {
          lastAt: nowPreviewHiResMs(),
          logicalPerPixel: logicalPerPixel > 0 ? logicalPerPixel : 0,
          logicalRange: velocityX !== 0
            ? { from: startLogicalRange.from, to: startLogicalRange.to }
            : null,
          pricePerPixel: pricePerPixel,
          range: range,
          referenceSpan: referenceSpan,
          velocity: velocity,
          velocityX: velocityX,
          raf: 0
        };
        previewPriceScaleGlide = glide;
        var step = function(frameTs) {
          if (previewPriceScaleGlide !== glide) return;
          glide.raf = 0;
          if (isPreviewVerticalPriceMovementBlocked()) {
            previewPriceScaleGlide = null;
            return;
          }
          var hasValidFrameTs =
            typeof frameTs === 'number' &&
            isFinite(frameTs) &&
            frameTs > 0 &&
            frameTs > glide.lastAt &&
            (frameTs - glide.lastAt) < 1000;
          var now = hasValidFrameTs ? frameTs : nowPreviewHiResMs();
          var elapsed = Math.max(1, Math.min(34, now - glide.lastAt));
          glide.lastAt = now;
          if (
            glide.velocityX !== 0 &&
            glide.logicalRange &&
            glide.logicalPerPixel > 0 &&
            chart &&
            typeof chart.timeScale === 'function'
          ) {
            var timeScaleApi = chart.timeScale();
            if (timeScaleApi && typeof timeScaleApi.setVisibleLogicalRange === 'function') {
              var lShift = -glide.velocityX * elapsed * glide.logicalPerPixel;
              var nextLFrom = glide.logicalRange.from + lShift;
              var nextLTo = glide.logicalRange.to + lShift;
              if (isFinite(nextLFrom) && isFinite(nextLTo) && nextLTo > nextLFrom) {
                glide.logicalRange = { from: nextLFrom, to: nextLTo };
                try {
                  timeScaleApi.setVisibleLogicalRange(glide.logicalRange);
                } catch (_glideHorzErr) {}
              }
            }
          }
          var priceShift = glide.velocity * elapsed * glide.pricePerPixel;
          glide.range = {
            from: glide.range.from + priceShift,
            to: glide.range.to + priceShift
          };
          applyPreviewManualPriceScaleRange(glide.range, glide.referenceSpan);
          var decay = Math.pow(
            PREVIEW_PRICE_SCALE_GLIDE_DECAY_PER_FRAME,
            elapsed / PREVIEW_PRICE_SCALE_GLIDE_REF_MS
          );
          glide.velocity *= decay;
          glide.velocityX *= decay;
          if (Math.abs(glide.velocityX) <= PREVIEW_PRICE_SCALE_GLIDE_STOP_VELOCITY_PX_MS) {
            glide.velocityX = 0;
          }
          if (Math.abs(glide.velocity) <= PREVIEW_PRICE_SCALE_GLIDE_STOP_VELOCITY_PX_MS) {
            previewPriceScaleGlide = null;
            reapplyPreviewManualPriceScale();
            return;
          }
          glide.raf = requestAnimationFrame(step);
        };
        glide.raf = requestAnimationFrame(step);
        return true;
      }

      function finishPreviewBodyPricePan(cancelled) {
        var state = previewPriceScaleBodyPan;
        if (!state) return false;
        previewPriceScaleBodyPan = null;
        var finalRange = normalizePreviewPriceScaleRange(state.latestRange);
        if (finalRange) {
          applyPreviewManualPriceScaleRange(finalRange, state.referenceSpan);
        }
        if (cancelled !== true && finalRange) {
          var releaseVel = resolvePreviewBodyPanReleaseVelocity(state);
          startPreviewPriceScaleGlide(
            releaseVel.vy,
            state.pricePerPixel,
            finalRange,
            state.referenceSpan,
            releaseVel.vx,
            state.logicalPerPixel,
            state.horizontalMoved ? state.latestLogicalRange : null
          );
        }
        suppressPreviewPriceScalePaneTap();
        return true;
      }

      function stopPreviewPriceScaleEvent(event) {
        if (!event) return;
        try { if (event.cancelable !== false) event.preventDefault(); } catch (_error) {}
        try { event.stopPropagation(); } catch (_error) {}
      }

      function resolvePreviewPriceScaleEventPoint(event, useChangedTouches) {
        if (!event) return null;
        var collection = useChangedTouches ? event.changedTouches : event.touches;
        var touch = collection && collection.length > 0 ? collection[0] : null;
        var source = touch || event;
        var x = Number(source.clientX);
        var y = Number(source.clientY);
        return isFinite(x) && isFinite(y) ? { x: x, y: y } : null;
      }

      function clearPreviewBodyPanPending() {
        previewPriceScaleBodyPanPending = null;
      }

      function resolvePreviewActivePinchPair(event) {
        if (event && event.touches && event.touches.length >= 2) {
          var t0 = event.touches[0];
          var t1 = event.touches[1];
          if (
            t0 &&
            t1 &&
            isFinite(Number(t0.clientX)) &&
            isFinite(Number(t0.clientY)) &&
            isFinite(Number(t1.clientX)) &&
            isFinite(Number(t1.clientY))
          ) {
            return [
              { x: Number(t0.clientX), y: Number(t0.clientY) },
              { x: Number(t1.clientX), y: Number(t1.clientY) }
            ];
          }
        }
        var ids = Object.keys(previewPriceScaleActivePointerIds);
        if (ids.length < 2) return null;
        var p0 = previewPriceScaleActivePointerCoords[ids[0]];
        var p1 = previewPriceScaleActivePointerCoords[ids[1]];
        if (!p0 || !p1 || !isFinite(p0.x) || !isFinite(p0.y) || !isFinite(p1.x) || !isFinite(p1.y)) {
          return null;
        }
        return [p0, p1];
      }

      function beginPreviewMultiTouchVerticalScale(event) {
        if (isPreviewVerticalPriceMovementBlocked()) return null;
        var pair = resolvePreviewActivePinchPair(event);
        var range = resolvePreviewPriceScaleStartRange();
        var metrics = resolvePreviewPriceScaleHostMetrics();
        if (!pair || !range || !metrics) return null;
        var startSpan = range.to - range.from;
        if (!(startSpan > 0)) return null;
        var midY = (pair[0].y + pair[1].y) * 0.5 - metrics.top;
        var anchorPrice = null;
        try {
          anchorPrice = series && typeof series.coordinateToPrice === 'function'
            ? Number(series.coordinateToPrice(midY))
            : null;
        } catch (_error) {
          anchorPrice = null;
        }
        var anchorRatio = typeof anchorPrice === 'number' && isFinite(anchorPrice)
          ? (range.to - anchorPrice) / startSpan
          : midY / metrics.height;
        var decimals = Number(window._previewDisplayDecimals);
        decimals = isFinite(decimals) ? Math.max(0, Math.min(10, Math.round(decimals))) : 2;
        var minMove = 1 / Math.pow(10, decimals);
        var referenceSpan =
          typeof previewPriceScaleReferenceSpan === 'number' &&
          isFinite(previewPriceScaleReferenceSpan) &&
          previewPriceScaleReferenceSpan > 0
            ? previewPriceScaleReferenceSpan
            : startSpan;
        var minimumSpan = resolvePreviewPriceScaleMinimumSpan(startSpan, metrics.height, minMove);
        var octavesToMin =
          startSpan > minimumSpan && minimumSpan > 0
            ? Math.log(startSpan / minimumSpan) / Math.LN2
            : PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT;
        previewPriceScaleMultiTouchState = {
          anchorRatio: anchorRatio,
          committedHorizontal: false,
          committedVertical: false,
          maxDragOctaves: Math.max(
            PREVIEW_PRICE_SCALE_MAX_DRAG_OCTAVES,
            Math.ceil(octavesToMin) + 4
          ),
          minimumSpan: minimumSpan,
          minMove: minMove,
          octavesPerPlot: Math.max(
            PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT,
            Math.ceil((octavesToMin / 0.55) * 100) / 100
          ),
          plotHeight: metrics.height,
          referenceSpan: referenceSpan,
          startDx: Math.abs(pair[1].x - pair[0].x),
          startDy: Math.abs(pair[1].y - pair[0].y),
          startFrom: range.from,
          startTo: range.to
        };
        return previewPriceScaleMultiTouchState;
      }

      function movePreviewMultiTouchVerticalScale(event) {
        if (isPreviewVerticalPriceMovementBlocked()) return false;
        var pair = resolvePreviewActivePinchPair(event);
        if (!pair) return false;
        var state = previewPriceScaleMultiTouchState || beginPreviewMultiTouchVerticalScale(event);
        if (!state || state.committedHorizontal) return false;
        var currentDx = Math.abs(pair[1].x - pair[0].x);
        var currentDy = Math.abs(pair[1].y - pair[0].y);
        var spreadDeltaX = Math.abs(currentDx - state.startDx);
        var spreadDeltaY = currentDy - state.startDy;
        var absSpreadDeltaY = Math.abs(spreadDeltaY);
        if (!state.committedVertical) {
          if (spreadDeltaX > 6 && spreadDeltaX >= absSpreadDeltaY * 0.85) {
            state.committedHorizontal = true;
            return false;
          }
          if (absSpreadDeltaY < 14 || absSpreadDeltaY <= spreadDeltaX * 1.4) {
            return false;
          }
        } else if (absSpreadDeltaY < 2) {
          return false;
        }
        state.committedVertical = true;
        var targetOctavesPerPlot = state.octavesPerPlot || PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT;
        var rampRatio = Math.min(
          1,
          Math.max(0, (absSpreadDeltaY - 20) / Math.max(1, (state.plotHeight || 300) * 0.35))
        );
        var effectiveOctavesPerPlot =
          PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT +
          (targetOctavesPerPlot - PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT) * rampRatio;
        var nextRange = resolveMt5PriceScaleDragRange({
          anchorRatio: state.anchorRatio,
          boundOctaves: PREVIEW_PRICE_SCALE_BOUND_OCTAVES,
          deltaY: -spreadDeltaY,
          maxDragOctaves: state.maxDragOctaves || PREVIEW_PRICE_SCALE_MAX_DRAG_OCTAVES,
          minMove: state.minMove,
          minimumSpan: state.minimumSpan,
          minVisibleTickIntervals: PREVIEW_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
          octavesPerPlot: effectiveOctavesPerPlot,
          plotHeight: state.plotHeight,
          referenceSpan: state.referenceSpan,
          startFrom: state.startFrom,
          startTo: state.startTo
        });
        if (!nextRange) return false;
        suppressPreviewPriceScalePaneTap();
        return applyPreviewManualPriceScaleRange(nextRange, state.referenceSpan);
      }

      function beginPreviewPriceScalePinch(event) {
        stopPreviewPriceScaleGlide();
        if (previewPriceScaleAxisGesture) {
          finishPreviewAxisPriceScaleGesture(true);
        } else if (previewPriceScaleBodyPan) {
          finishPreviewBodyPricePan(true);
        }
        clearPreviewBodyPanPending();
        previewPriceScaleLastAxisTap = null;
        if (!previewPriceScalePinchActive) {
          previewPriceScalePinchActive = true;
          beginPreviewMultiTouchVerticalScale(event);
        }
        suppressPreviewPriceScalePaneTap();
      }

      function isPreviewBottomTimeScaleGesturePoint(clientX, clientY) {
        var x = Number(clientX);
        var y = Number(clientY);
        var metrics = resolvePreviewPriceScaleHostMetrics();
        if (!metrics || !isFinite(x) || !isFinite(y)) return false;
        var timeAxisHeight = 26;
        try {
          var timeScaleApi = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
          var measuredHeight = timeScaleApi && typeof timeScaleApi.height === 'function'
            ? Number(timeScaleApi.height())
            : 0;
          if (isFinite(measuredHeight) && measuredHeight > 0) {
            timeAxisHeight = Math.min(40, Math.max(20, measuredHeight));
          }
        } catch (_error) {}
        return (
          x >= metrics.left &&
          x < metrics.axisLeft - 6 &&
          y >= metrics.top + metrics.height - timeAxisHeight &&
          y <= metrics.top + metrics.height
        );
      }

      function onPreviewPriceScaleInputStart(event) {
        stopPreviewPriceScaleGlide();
        var touchCount = event && event.touches ? event.touches.length : 0;
        if (touchCount > 1) {
          beginPreviewPriceScalePinch(event);
          return;
        }
        var point = resolvePreviewPriceScaleEventPoint(event, false);
        if (!point) return;
        if (isPreviewRightPriceScaleGesturePoint(point.x, point.y)) {
          suppressPreviewPriceScalePaneTap();
          clearPreviewBodyPanPending();
          if (beginPreviewAxisPriceScaleGesture(event, point.x, point.y)) {
            stopPreviewPriceScaleEvent(event);
          }
          return;
        }
        if (isPreviewBottomTimeScaleGesturePoint(point.x, point.y)) {
          suppressPreviewPriceScalePaneTap();
          clearPreviewBodyPanPending();
          return;
        }
        previewPriceScaleLastAxisTap = null;
        previewPriceScaleBodyPanPending = {
          startX: point.x,
          startY: point.y
        };
      }

      function onPreviewPriceScaleInputMove(event) {
        if (event && event.touches && event.touches.length > 1) {
          beginPreviewPriceScalePinch(event);
          movePreviewMultiTouchVerticalScale(event);
          return;
        }
        if (previewPriceScalePinchActive) {
          return;
        }
        var point = resolvePreviewPriceScaleEventPoint(event, false);
        if (!point) return;
        if (previewPriceScaleAxisGesture) {
          movePreviewAxisPriceScaleGesture(point.y);
          stopPreviewPriceScaleEvent(event);
          return;
        }
        if (previewPriceScaleBodyPan) {
          movePreviewBodyPricePan(point.y, point.x);
          stopPreviewPriceScaleEvent(event);
          return;
        }
        var pending = previewPriceScaleBodyPanPending;
        if (!pending) return;
        var dx = Math.abs(point.x - pending.startX);
        var dy = Math.abs(point.y - pending.startY);
        if (dy > PREVIEW_PRICE_SCALE_BODY_PAN_THRESHOLD_PX) {
          if (beginPreviewBodyPricePan(pending.startX, pending.startY)) {
            clearPreviewBodyPanPending();
            movePreviewBodyPricePan(point.y, point.x);
            stopPreviewPriceScaleEvent(event);
          } else {
            clearPreviewBodyPanPending();
          }
        } else if (dx > PREVIEW_PRICE_SCALE_BODY_PAN_THRESHOLD_PX && dx > dy * 1.2) {
          if (isPreviewVerticalPriceMovementBlocked()) {
            clearPreviewBodyPanPending();
          } else {
            pending.startX = point.x;
          }
        }
      }

      function onPreviewPriceScaleInputEnd(event, cancelled, remainingInputCount) {
        var point = resolvePreviewPriceScaleEventPoint(event, true);
        var handled = false;
        if (previewPriceScaleAxisGesture) {
          handled = finishPreviewAxisPriceScaleGesture(cancelled === true);
        } else if (previewPriceScaleBodyPan) {
          handled = finishPreviewBodyPricePan(cancelled === true);
        }
        clearPreviewBodyPanPending();
        var remainingTouches = typeof remainingInputCount === 'number'
          ? Math.max(0, remainingInputCount)
          : event && event.touches
            ? event.touches.length
            : 0;
        if (previewPriceScalePinchActive && remainingTouches === 0) {
          previewPriceScalePinchActive = false;
          previewPriceScaleMultiTouchState = null;
          if (!reapplyPreviewManualPriceScale() && previewPriceScaleAutoScaleEnabled) {
            enablePreviewPriceAutoScale();
          }
          suppressPreviewPriceScalePaneTap();
        }
        if (handled || (point && isPreviewRightPriceScaleGesturePoint(point.x, point.y))) {
          stopPreviewPriceScaleEvent(event);
        }
      }

      function installPreviewPriceScaleInteractions() {
        if (!chartHost || typeof chartHost.addEventListener !== 'function') return false;
        if (typeof previewPriceScaleDetachListeners === 'function') {
          previewPriceScaleDetachListeners();
        }
        applyPreviewPriceScaleInteractionOptions();
        var usePointerEvents = typeof window.PointerEvent === 'function';
        var startEvent = usePointerEvents ? 'pointerdown' : 'touchstart';
        var moveEvent = usePointerEvents ? 'pointermove' : 'touchmove';
        var endEvent = usePointerEvents ? 'pointerup' : 'touchend';
        var cancelEvent = usePointerEvents ? 'pointercancel' : 'touchcancel';
        var onStart = function(event) {
          if (usePointerEvents && typeof event.pointerId === 'number') {
            var startKey = String(event.pointerId);
            // Prune stale iOS WKWebView pointerIds dropped across system gestures so a single-finger
            // vertical pan in split-chart mode is never misclassified as a 2-finger pinch.
            if (event.isPrimary === true && !previewPriceScaleActivePointerIds[startKey]) {
              previewPriceScaleActivePointerIds = Object.create(null);
              previewPriceScaleActivePointerCoords = Object.create(null);
              previewPriceScalePinchActive = false;
              previewPriceScaleMultiTouchState = null;
            }
            previewPriceScaleActivePointerIds[startKey] = true;
            var startPt = resolvePreviewPriceScaleEventPoint(event, false);
            if (startPt) {
              previewPriceScaleActivePointerCoords[startKey] = startPt;
            }
            if (Object.keys(previewPriceScaleActivePointerIds).length > 1) {
              beginPreviewPriceScalePinch(event);
              return;
            }
          }
          onPreviewPriceScaleInputStart(event);
        };
        var onMove = function(event) {
          if (usePointerEvents && typeof event.pointerId === 'number') {
            var moveKey = String(event.pointerId);
            var movePt = resolvePreviewPriceScaleEventPoint(event, false);
            if (movePt && previewPriceScaleActivePointerIds[moveKey]) {
              previewPriceScaleActivePointerCoords[moveKey] = movePt;
            }
          }
          if (
            usePointerEvents &&
            Object.keys(previewPriceScaleActivePointerIds).length > 1
          ) {
            beginPreviewPriceScalePinch(event);
            movePreviewMultiTouchVerticalScale(event);
            return;
          }
          onPreviewPriceScaleInputMove(event);
        };
        var onEnd = function(event) {
          if (usePointerEvents && typeof event.pointerId === 'number') {
            var endKey = String(event.pointerId);
            delete previewPriceScaleActivePointerIds[endKey];
            delete previewPriceScaleActivePointerCoords[endKey];
          }
          var remainingPointers = usePointerEvents
            ? Object.keys(previewPriceScaleActivePointerIds).length
            : undefined;
          onPreviewPriceScaleInputEnd(event, false, remainingPointers);
        };
        var onCancel = function(event) {
          if (usePointerEvents && typeof event.pointerId === 'number') {
            var cancelKey = String(event.pointerId);
            delete previewPriceScaleActivePointerIds[cancelKey];
            delete previewPriceScaleActivePointerCoords[cancelKey];
          }
          var remainingPointers = usePointerEvents
            ? Object.keys(previewPriceScaleActivePointerIds).length
            : undefined;
          onPreviewPriceScaleInputEnd(event, true, remainingPointers);
        };
        var onTouchMoveGuard = function(event) {
          // On iOS WKWebView, PointerEvents and TouchEvents fire in parallel.
          // Lightweight Charts listens to touchmove, so explicitly block single-finger
          // touchmove while our custom 2D body pan or right-axis drag owns (or is committing) the gesture.
          if (event && (!event.touches || event.touches.length <= 1)) {
            if (previewPriceScaleAxisGesture || previewPriceScaleBodyPan) {
              stopPreviewPriceScaleEvent(event);
            } else if (previewPriceScaleBodyPanPending && !isPreviewVerticalPriceMovementBlocked()) {
              var guardPt = resolvePreviewPriceScaleEventPoint(event, false);
              if (guardPt && Math.abs(guardPt.y - previewPriceScaleBodyPanPending.startY) > PREVIEW_PRICE_SCALE_BODY_PAN_THRESHOLD_PX) {
                stopPreviewPriceScaleEvent(event);
              }
            }
          }
        };
        var resetPreviewPriceScaleGestureState = function() {
          previewPriceScaleActivePointerIds = Object.create(null);
          previewPriceScaleActivePointerCoords = Object.create(null);
          previewPriceScalePinchActive = false;
          previewPriceScaleMultiTouchState = null;
          previewPriceScaleAxisGesture = null;
          previewPriceScaleBodyPan = null;
          previewPriceScaleBodyPanPending = null;
          stopPreviewPriceScaleGlide();
          applyPreviewPriceScaleInteractionOptions();
        };
        var onWindowPointerRelease = function(event) {
          if (usePointerEvents && event && typeof event.pointerId === 'number') {
            var winKey = String(event.pointerId);
            if (!previewPriceScaleActivePointerIds[winKey]) {
              return;
            }
            delete previewPriceScaleActivePointerIds[winKey];
            delete previewPriceScaleActivePointerCoords[winKey];
          }
          var remaining = usePointerEvents
            ? Object.keys(previewPriceScaleActivePointerIds).length
            : 0;
          onPreviewPriceScaleInputEnd(event, event && event.type === cancelEvent, remaining);
        };
        var onLifecycleReset = function() {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            return;
          }
          resetPreviewPriceScaleGestureState();
        };
        var onWindowBlurReset = function() {
          resetPreviewPriceScaleGestureState();
        };
        var listenerOptions = { capture: true, passive: false };
        chartHost.addEventListener(startEvent, onStart, listenerOptions);
        chartHost.addEventListener(moveEvent, onMove, listenerOptions);
        chartHost.addEventListener(endEvent, onEnd, listenerOptions);
        chartHost.addEventListener(cancelEvent, onCancel, listenerOptions);
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener(endEvent, onWindowPointerRelease, true);
          window.addEventListener(cancelEvent, onWindowPointerRelease, true);
          window.addEventListener('blur', onWindowBlurReset);
          window.addEventListener('pagehide', onWindowBlurReset);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onLifecycleReset);
        }
        if (usePointerEvents) {
          chartHost.addEventListener('touchmove', onTouchMoveGuard, listenerOptions);
        }
        previewPriceScaleDetachListeners = function() {
          try { chartHost.removeEventListener(startEvent, onStart, listenerOptions); } catch (_error) {}
          try { chartHost.removeEventListener(moveEvent, onMove, listenerOptions); } catch (_error) {}
          try { chartHost.removeEventListener(endEvent, onEnd, listenerOptions); } catch (_error) {}
          try { chartHost.removeEventListener(cancelEvent, onCancel, listenerOptions); } catch (_error) {}
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            try { window.removeEventListener(endEvent, onWindowPointerRelease, true); } catch (_error) {}
            try { window.removeEventListener(cancelEvent, onWindowPointerRelease, true); } catch (_error) {}
            try { window.removeEventListener('blur', onWindowBlurReset); } catch (_error) {}
            try { window.removeEventListener('pagehide', onWindowBlurReset); } catch (_error) {}
          }
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            try { document.removeEventListener('visibilitychange', onLifecycleReset); } catch (_error) {}
          }
          if (usePointerEvents) {
            try { chartHost.removeEventListener('touchmove', onTouchMoveGuard, listenerOptions); } catch (_error) {}
          }
          previewPriceScaleDetachListeners = null;
          previewPriceScaleActivePointerIds = Object.create(null);
          previewPriceScaleActivePointerCoords = Object.create(null);
          previewPriceScalePinchActive = false;
          previewPriceScaleMultiTouchState = null;
          previewPriceScaleAxisGesture = null;
          previewPriceScaleBodyPan = null;
          previewPriceScaleBodyPanPending = null;
          stopPreviewPriceScaleGlide();
        };
        return true;
      }

      function detachPreviewPriceScaleInteractions() {
        if (typeof previewPriceScaleDetachListeners === 'function') {
          previewPriceScaleDetachListeners();
          return true;
        }
        return false;
      }

      function notifyPreviewPriceScaleResized() {
        invalidatePreviewPriceScaleHostRectCache();
        applyPreviewPriceScaleInteractionOptions();
        reapplyPreviewManualPriceScale();
        refreshPreviewPriceScaleBadge();
      }

      window.applyPreviewPriceScaleInteractionOptions = applyPreviewPriceScaleInteractionOptions;
      window.detachPreviewPriceScaleInteractions = detachPreviewPriceScaleInteractions;
      window.getPreviewManualPriceScaleSnapshot = getPreviewManualPriceScaleSnapshot;
      window.installPreviewPriceScaleInteractions = installPreviewPriceScaleInteractions;
      window.isPreviewRightPriceScaleGesturePoint = isPreviewRightPriceScaleGesturePoint;
      window.notifyPreviewPriceScaleResized = notifyPreviewPriceScaleResized;
      window.reapplyPreviewManualPriceScale = reapplyPreviewManualPriceScale;
      window.resetPreviewPriceScale = resetPreviewPriceScale;
      window.restorePreviewManualPriceScale = restorePreviewManualPriceScale;
      window.setPreviewChartAutoScaleEnabled = setPreviewChartAutoScaleEnabled;
      window.setPreviewVerticalScrollingLocked = setPreviewVerticalScrollingLocked;
      window.shouldSuppressPreviewPaneTap = shouldSuppressPreviewPaneTap;
`;
