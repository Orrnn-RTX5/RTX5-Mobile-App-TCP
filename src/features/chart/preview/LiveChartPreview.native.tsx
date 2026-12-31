// =============================================================================
// FILE: LiveChartPreview.native.tsx
//
// The phone (Android / iPhone) version of the live chart preview: a smaller chart of one symbol
// and timeframe drawn inside a WebView (a small built-in browser) with the Lightweight Charts
// library. Where it shows: each extra chart window when the chart screen is split into several
// windows, and sample charts. With "fullChartParity" on, a window behaves like the main chart
// (same scrolling, zoom, price scale, price axis labels, trade lines and drawings). It shows
// candles, bars, a line, an area or Renko bricks, optional volume bars, the live price line with a
// candle countdown, trade lines (positions / orders) and the window's drawings (read-only). Words:
// symbol = a traded instrument such as EURUSD; bid / ask = sell / buy price; Renko = equal size
// bricks instead of time-based candles.
//
// The file has two halves:
// A. A big HTML page kept as text. The app loads it into the WebView once. Lines inside that text
//    cannot hold comments (that would change the page), so here is a map of its script:
//    - Loaded first: the price formatting helper, the Lightweight Charts library, the app's custom
//      candle renderer and the enhanced drawing engine (for read-only drawings).
//    - Global state: the chart, the main series, the volume series, the drawing manager, price
//      lines, and the last data / colors / settings / chart type / data context.
//    - Helper scripts pasted in from other preview files: candle countdown, time axis labels,
//      visible range (viewport), price scale gestures, right price axis, axis divider lines and
//      the trade overlay.
//    - acceptPreviewDataContext: every call from the app carries a context key (account + symbol +
//      timeframe) and a generation number. Calls from an older generation, or for another symbol
//      in the same generation, are ignored, so late messages never paint the wrong chart.
//    - resizeChartToHost: fits the chart to the page size (watched by a ResizeObserver and the
//      window resize event). When the page grows from size 0 it also restores the recent view, and
//      it asks the axis, divider and trade overlay helpers to redraw.
//    - hexToRgba, getVolumeBarColor, buildVolumeDatum, syncLastVolumePoint, setVolumeSeriesData,
//      updateVolumeSeriesTick: volume bars. In full-chart mode a bar shows the candle body size
//      (close minus open) instead of volume.
//    - upsertLastChartDataPoint: keeps the stored data in step with live ticks.
//    - resetPriceLines: removes the drawn price lines.
//    - ensurePreviewDrawingManager / setPreviewSerializedDrawings: create the drawing engine and
//      show the window's saved drawings, always locked (they cannot be edited here).
//    - applyPreviewWindowCommand: "scroll to last bar", "reset vertical scale" or "reset view",
//      sent when the user picks those menu items for this window.
//    - initChart: (re)builds the chart from scratch: clears helpers, removes the old chart, stores
//      settings, creates the chart with UTC time labels, adds the right series for the chart type
//      and the volume series, loads the data, sets the view, installs the full-chart helpers,
//      shows drawings, then posts CHART_READY to the app (or ERROR with a message).
//    - isPreviewTailTickUpdate / updateChartData: new candle data. When only the newest candle
//      changed (or one new candle was added), it updates in place (fast). Otherwise it replaces
//      all data and keeps or restores the user's view (also after older history was added on the
//      left).
//    - applyPreviewColors: recolors the existing chart in place (fast path when only colors
//      change).
//    - updateTick: updates the newest candle with one live tick.
//    - setPriceLines: draws price lines (live price, trade lines). Lines the trade overlay can
//      draw itself are left to it. The series' own last-value label is hidden when any line is
//      shown.
//    - Pane taps: touchstart / touchend listeners turn a short, still touch into a tap.
//      emitPaneTap posts PANE_TAP, or PANE_DOUBLE_TAP when a second tap comes within 320 ms and 24
//      pixels, with the position and the price under the finger.
//    - At the end it exposes setPreviewCandleCountdown and posts READY to the app.
// B. The React component (below the HTML text): reads live candles and quotes, works out decimals,
//    colors and Renko brick size, and sends commands to the page with injectJavaScript (initChart,
//    applyPreviewColors, updateChartData, setPreviewSerializedDrawings, applyPreviewWindowCommand,
//    setPreviewCandleCountdown, setPriceLines). It listens to the page's messages (READY,
//    CHART_READY, PREVIEW_VISIBLE_CANDLES, PANE_TAP, PANE_DOUBLE_TAP).
// Used by the chart window pane component (AuxiliaryChartPane) and the preview index file.
// =============================================================================

// Bridge safety helpers (allow only the local page, read messages safely), the price formatting
// script for the page, React and native pieces, the WebView, live candle and quote hooks, user
// chart settings, a dev-only reload key, shared preview helpers, price color and decimals helpers,
// Renko and area helpers, the chart library as text, the broker session, symbol name helpers, the
// helper scripts pasted into the page, chart constants, the area history hook, the custom candle
// renderer script, the drawing engine script, and the window tap helper.
import { allowLocalChartNavigation, parseChartBridgeMessage } from '../chartWebViewBoundary';
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../../../utils/backendPrice';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import { useLiveCandles } from '../../../domain/candles/hooks/useLiveCandles';
import { isStructurallyValidCandle } from '../../../domain/candles/core/candles';
import { ChartColorsConfig, ChartDisplaySettings } from '../../../state/userPreferences';
import { useInstrumentMeta } from '../../../query/instruments';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { registerMemoryPressureListener } from '../../../utils/memoryPressure';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../../utils/devicePerformanceTier';
import { isIosScrollPaused, subscribeIosScrollPause } from '../../../utils/iosScrollPauseState';
import { hasLiveQuoteFeedData, useMarketData } from '../../../query/websocket';
import { getDevRefreshKey, hashDevRefreshSource } from '../../../dev/devRefreshKey';
import {
  LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET,
  mapPreviewCandles,
  sanitizePreviewCandles,
  type PreviewChartType,
  type PreviewSourceCandle,
} from './chartPreviewShared';
import { resolvePreviewLivePriceColor } from './liveChartPreviewPriceColor';
import { resolveChartDisplayDecimals } from '../chartPricePrecision';
import {
  resolveRenkoMinimumPriceIncrement,
} from '../../../domain/candles/renko';
import { resolveStableRenkoBrickSize } from '../renkoBrickSizeCache';
import {
  resolveAreaChartColor,
  resolveAreaChartDirection,
} from '../areaChartDirection';
import { LIGHTWEIGHT_CHARTS_JS } from '../rendering/lightweightChartsBundle';
import { compactInlineJs, compactWebViewHtml } from '../rendering/compactWebViewHtml';
import type { QuoteItem } from '../../../domain/tradingModels';
import {
  useActiveBrokerCredentialScopeKey,
  useActiveBrokerQuerySession,
} from '../../../query/authenticatedQueryScope';
import { ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE } from '../../../config/orrnnDemoPublicMarket';
import { normalizeSymbol, normalizeTimeframeStrict } from '../../../domain/candles/core/candles';
import { LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT } from './liveChartPreviewCountdownScript';
import { LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT } from './liveChartPreviewAxisDividerScript';
import { LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT } from './liveChartPreviewPriceScaleScript';
import { LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT } from './liveChartPreviewRightPriceAxisScript';
import { LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT } from './liveChartPreviewTimeAxisScript';
import { LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT } from './liveChartPreviewTradeOverlayScript';
import { LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT } from './liveChartPreviewViewportScript';
import {
  CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
  CHART_AREA_LINE_WIDTH,
  CHART_AREA_VISIBLE_BAR_MAX,
  CHART_AREA_VISIBLE_BAR_MIN,
  CHART_AXIS_DIVIDER_DARK_COLOR,
  CHART_AXIS_DIVIDER_LIGHT_COLOR,
  CHART_BEARISH_CANDLE_RENDER_OPACITY,
  CHART_CANDLE_RENDER_OPACITY,
  CHART_DEFAULT_TIME_SCALE_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET,
  CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
  CHART_TIME_SCALE_FIX_LEFT_EDGE,
  CHART_TIME_SCALE_FIX_RIGHT_EDGE,
} from '../ChartScreen.constants';
import { useAreaChartHistoryExpansion } from '../useAreaChartHistoryExpansion';
import { RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS } from '../../../domain/candles/rendering/customCandlestickSeriesWebView';
import { RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS } from '../../../domain/candles/rendering/customVolumeSeriesWebView';
import { ENHANCED_DRAWING_TOOLS_JS } from '../plugins/enhancedDrawingToolsString';
import type { PersistedChartDrawing } from '../drawingPersistence';
import {
  resolveChartWindowPaneGesture,
  type ChartWindowPaneGesture,
} from '../chartWindowRadialMenu';

// Strictly iOS WKWebView props. Passing a string `dataDetectorTypes` prop on Android
// Fabric crashes `RNCWebViewManagerDelegate.setProperty` with a fatal
// `ClassCastException: java.lang.String cannot be cast to com.facebook.react.bridge.ReadableArray`
// because `WebView.android.js` forwards unknown props straight to `RNCWebView` without
// normalizing strings into arrays like `WebView.ios.tsx` does.
const IOS_ONLY_PREVIEW_WEBVIEW_PROPS: Partial<WebViewProps> | undefined =
  Platform.OS === 'ios'
    ? {
        allowsLinkPreview: false,
        textInteractionEnabled: false,
        dataDetectorTypes: ['none'],
        incognito: true,
        automaticallyAdjustContentInsets: false,
        contentInsetAdjustmentBehavior: 'never',
        hideKeyboardAccessoryView: true,
        keyboardDisplayRequiresUserAction: true,
      }
    : undefined;


// The whole HTML page loaded into the WebView, with its script. See the map in the file header.
// Built lazily on first preview mount so importing the module does not pin a ~550KB HTML
// string in RAM before a split chart or settings preview is ever opened.
let cachedPreviewHtml: string | null = null;
let cachedLightweightPreviewHtml: string | null = null;
let cachedLazyDrawingToolsJs: string | null = null;
let activePreviewMountCount = 0;
registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning') {
    cachedPreviewHtml = null;
    cachedLightweightPreviewHtml = null;
    cachedLazyDrawingToolsJs = null;
    return;
  }
  if (reason === 'background' || reason === 'manual') {
    cachedPreviewHtml = null;
    cachedLightweightPreviewHtml = null;
    cachedLazyDrawingToolsJs = null;
  }
});
function buildPreviewHtml(includeDrawingTools: boolean): string {
  return `
<!DOCTYPE html>
<html>
<head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
    <script>(function(){try{if(typeof window.queueMicrotask!=='function'){window.queueMicrotask=function(fn){Promise.resolve().then(fn);};}}catch(_qmErr){}try{if(typeof String.prototype.padStart!=='function'){String.prototype.padStart=function(len,pad){var s=String(this);len=len>>0;if(s.length>=len)return s;pad=String(typeof pad!=='undefined'?pad:' ');if(!pad)return s;var needed=len-s.length;while(pad.length<needed){pad+=pad;}return pad.slice(0,needed)+s;};}}catch(_psErr){}try{window.__rtx5ConservePreviewMemory=false;var d=window.devicePixelRatio;var realDpr=(typeof d==='number'&&isFinite(d)&&d>0)?d:1;window.__rtx5RealDpr=realDpr;var MAX_CANVAS_BACKING_PIXELS=2400000;var CONSERVE_MAX_CANVAS_BACKING_PIXELS=700000;var computeEffectiveDpr=function(){var vw=Math.max(1,(window.innerWidth||0)||(document.documentElement&&document.documentElement.clientWidth)||390);var vh=Math.max(1,(window.innerHeight||0)||(document.documentElement&&document.documentElement.clientHeight)||720);var conserving=window.__rtx5ConservePreviewMemory===true;var pixelCap=conserving?CONSERVE_MAX_CANVAS_BACKING_PIXELS:MAX_CANVAS_BACKING_PIXELS;var maxDpr=conserving?Math.min(realDpr,1.5):realDpr;return Math.max(1,Math.min(maxDpr,Math.sqrt(pixelCap/Math.max(1,vw*vh))));};Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:computeEffectiveDpr});}catch(_dprErr){}try{var blockIosPageZoom=function(e){if(e&&typeof e.preventDefault==='function')e.preventDefault();};document.addEventListener('gesturestart',blockIosPageZoom,{passive:false});document.addEventListener('gesturechange',blockIosPageZoom,{passive:false});}catch(_gErr){}})();</script>
    <script>${VALUE_BASED_PRICE_WEBVIEW_JS}</script>
    <script>${LIGHTWEIGHT_CHARTS_JS}</script>
    <script>${RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS}</script>
    <script>${RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS}</script>
    ${includeDrawingTools ? `<script>${ENHANCED_DRAWING_TOOLS_JS}</script>` : ''}
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; touch-action: none !important; user-select: none; -webkit-user-select: none; }
      html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; touch-action: none !important; user-select: none; -webkit-user-select: none; }
      #chart { position: relative; width: 100%; height: 100%; touch-action: none !important; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
      #chart, #chart canvas { -webkit-touch-callout: none; }
    </style>
</head>
<body>
    <div id="chart"></div>
    <script>window.__RTX5_CUSTOM_CANDLE_GEOMETRY_DEBUG = ${__DEV__ ? 'true' : 'false'};</script>

    <script>
      var chart = null;
      var series = null;
      var volumeSeries = null;
      var previewDrawingManager = null;
      var priceLinesArr = [];
      var priceLineEntries = [];
      var previewLastValueVisible = null;
      var chartHost = document.getElementById('chart');
      window._displaySettings = {};
      window._customColors = {};
      window._lastChartData = [];
      window._lastVolumePoint = null;
      window._chartType = 'candles';
      window._previewDataContextKey = '';
      window._previewDataGeneration = 0;

      // Unified single-flight RAF dispatcher shared by right price axis, axis dividers,
      // and trade overlay layers so each scroll/pan/tick frame executes ONE RAF callback
      // with keyed dirty tasks instead of three competing requestAnimationFrame loops.
      (function() {
        var pendingTasks = Object.create(null);
        var pendingKeys = [];
        var activeFns = [];
        var frameId = 0;

        function flushPreviewFrame() {
          frameId = 0;
          if (typeof document !== 'undefined' && document.hidden) {
            pendingKeys.length = 0;
            pendingTasks = Object.create(null);
            return;
          }
          var count = pendingKeys.length;
          if (count === 0) return;
          activeFns.length = 0;
          for (var i = 0; i < count; i += 1) {
            var key = pendingKeys[i];
            var fn = pendingTasks[key];
            pendingTasks[key] = undefined;
            if (typeof fn === 'function') {
              activeFns.push(fn);
            }
          }
          pendingKeys.length = 0;
          for (var j = 0; j < activeFns.length; j += 1) {
            try { activeFns[j](); } catch (_previewFrameErr) {}
          }
          activeFns.length = 0;
        }

        window.__rtx5SchedulePreviewFrame = function(taskKey, fn) {
          if (!taskKey || typeof fn !== 'function') return;
          if (typeof document !== 'undefined' && document.hidden) return;
          if (pendingTasks[taskKey] === undefined) {
            pendingKeys.push(taskKey);
          }
          pendingTasks[taskKey] = fn;
          if (!frameId) {
            frameId = requestAnimationFrame(flushPreviewFrame);
          }
        };

        window.__rtx5CancelPreviewFrame = function(taskKey) {
          if (!taskKey) return;
          pendingTasks[taskKey] = undefined;
        };

        window.__rtx5CancelAllPreviewFrames = function() {
          if (frameId && typeof cancelAnimationFrame === 'function') {
            try { cancelAnimationFrame(frameId); } catch (_cafErr) {}
          }
          frameId = 0;
          pendingKeys.length = 0;
          pendingTasks = Object.create(null);
        };
      })();

${LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT}
${LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT}
${LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT}
${LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT}
${LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT}
      (function syncPreviewRightPriceAxisDisplayFlag() {
        if (typeof renderPreviewRightPriceAxis === 'function') {
          var _origRenderPreviewRightPriceAxis = renderPreviewRightPriceAxis;
          renderPreviewRightPriceAxis = function() {
            var rendered = _origRenderPreviewRightPriceAxis.apply(this, arguments);
            if (
              typeof previewRightPriceAxisLayer !== 'undefined' &&
              previewRightPriceAxisLayer &&
              previewRightPriceAxisLayer.style
            ) {
              previewRightPriceAxisLayer._rtx5Display =
                previewRightPriceAxisLayer.style.display || '';
            }
            return rendered;
          };
        }
        if (typeof clearPreviewRightPriceAxis === 'function') {
          var _origClearPreviewRightPriceAxis = clearPreviewRightPriceAxis;
          clearPreviewRightPriceAxis = function() {
            var cleared = _origClearPreviewRightPriceAxis.apply(this, arguments);
            if (
              typeof previewRightPriceAxisLayer !== 'undefined' &&
              previewRightPriceAxisLayer &&
              previewRightPriceAxisLayer.style
            ) {
              previewRightPriceAxisLayer._rtx5Display =
                previewRightPriceAxisLayer.style.display || '';
            }
            return cleared;
          };
        }
      })();
${LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT}
${LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT}

      function acceptPreviewDataContext(dataContextKey, dataGeneration) {
        var key = typeof dataContextKey === 'string' ? dataContextKey : '';
        var generation = Number(dataGeneration);
        if (!key || !Number.isFinite(generation) || generation < 1) return false;
        if (generation < window._previewDataGeneration) return false;
        if (
          generation === window._previewDataGeneration &&
          window._previewDataContextKey &&
          key !== window._previewDataContextKey
        ) {
          return false;
        }
        if (generation > window._previewDataGeneration || !window._previewDataContextKey) {
          var previewContextChanged =
            window._previewDataContextKey !== key ||
            window._previewDataGeneration !== generation;
          window._previewDataGeneration = generation;
          window._previewDataContextKey = key;
          if (previewContextChanged) resetPaneTapPairing();
        }
        return (
          window._previewDataGeneration === generation &&
          window._previewDataContextKey === key
        );
      }

      var lastChartHostWidth = 0;
      var lastChartHostHeight = 0;
      var lastAppliedPreviewChartWidth = 0;
      var lastAppliedPreviewChartHeight = 0;
      var lastAppliedPreviewChartDpr = 0;
      var hostPreferredWidth = 0;
      var hostPreferredHeight = 0;
      var isAndroidWebView = typeof navigator !== 'undefined' && !!navigator && /Android/i.test(navigator.userAgent || '');
      var _previewCollapsedForHiddenAndroid = false;
      var _collapsedPreviewW = 0;
      var _collapsedPreviewH = 0;
      var _collapsedPreviewRange = null;

      function resolvePreviewHostDimensions(preferredWidth, preferredHeight) {
        if (typeof preferredWidth === 'number' && isFinite(preferredWidth) && preferredWidth > 0) {
          hostPreferredWidth = Math.round(preferredWidth);
        }
        if (typeof preferredHeight === 'number' && isFinite(preferredHeight) && preferredHeight > 0) {
          hostPreferredHeight = Math.round(preferredHeight);
        }
        var clientW = chartHost ? Math.floor(chartHost.clientWidth || 0) : 0;
        var clientH = chartHost ? Math.floor(chartHost.clientHeight || 0) : 0;
        var winW = typeof window.innerWidth === 'number' && isFinite(window.innerWidth) ? Math.floor(window.innerWidth) : 0;
        var winH = typeof window.innerHeight === 'number' && isFinite(window.innerHeight) ? Math.floor(window.innerHeight) : 0;
        var rawWidth = clientW || winW || hostPreferredWidth || 0;
        var rawHeight = clientH || winH || hostPreferredHeight || 0;
        if (hostPreferredWidth > 0 && (rawWidth <= 0 || rawWidth < hostPreferredWidth * 0.92)) {
          rawWidth = hostPreferredWidth;
        }
        if (hostPreferredHeight > 0 && (rawHeight <= 0 || rawHeight < hostPreferredHeight * 0.92)) {
          rawHeight = hostPreferredHeight;
        }
        return { rawWidth: rawWidth, rawHeight: rawHeight };
      }

      var _pendingPreviewResizeOnResume = false;

      function resizeChartToHost(preferredWidth, preferredHeight) {
        if (typeof document !== 'undefined' && document.hidden) {
          _pendingPreviewResizeOnResume = true;
          return;
        }
        var dims = resolvePreviewHostDimensions(preferredWidth, preferredHeight);
        if (!chart || !chartHost) return;
        if (
          typeof _previewCollapsedForHiddenAndroid !== 'undefined' &&
          _previewCollapsedForHiddenAndroid &&
          (typeof document === 'undefined' || !document.hidden) &&
          typeof window.restoreHiddenAndroidPreviewCanvas === 'function'
        ) {
          window.restoreHiddenAndroidPreviewCanvas();
        }
        var rawWidth = dims.rawWidth;
        var rawHeight = dims.rawHeight;
        var width = Math.max(1, rawWidth);
        var height = Math.max(1, rawHeight);
        var recoveredFromZeroLayout =
          (lastChartHostWidth <= 1 || lastChartHostHeight <= 1) &&
          rawWidth > 1 &&
          rawHeight > 1;
        lastChartHostWidth = rawWidth;
        lastChartHostHeight = rawHeight;
        var appliedPreviewDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
        if (typeof lastAppliedPreviewChartWidth === 'undefined' || lastAppliedPreviewChartWidth !== width || lastAppliedPreviewChartHeight !== height || lastAppliedPreviewChartDpr !== appliedPreviewDpr) {
          try { chart.resize(width, height); } catch (_error) {}
          lastAppliedPreviewChartWidth = width;
          lastAppliedPreviewChartHeight = height;
          lastAppliedPreviewChartDpr = appliedPreviewDpr;
        }
        if (
          recoveredFromZeroLayout &&
          Array.isArray(window._lastChartData) &&
          window._lastChartData.length > 0 &&
          typeof applyPreviewRecentViewport === 'function'
        ) {
          if (!window._fullChartParity) {
            try { chart.timeScale().fitContent(); } catch (_error) {}
          }
          applyPreviewRecentViewport(window._lastChartData.length);
        }
        if (typeof notifyPreviewPriceScaleResized === 'function') {
          try { notifyPreviewPriceScaleResized(); } catch (_error) {}
        }
        if (typeof invalidatePreviewCountdownAxisMetricsCache === 'function') {
          try { invalidatePreviewCountdownAxisMetricsCache(); } catch (_error) {}
        }
        if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
          try { schedulePreviewRightPriceAxisRefresh(); } catch (_error) {}
        }
        if (typeof schedulePreviewAxisDividersRefresh === 'function') {
          try { schedulePreviewAxisDividersRefresh(); } catch (_error) {}
        }
        if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
          try { schedulePreviewTradeOverlayRefresh(); } catch (_error) {}
        }
        try { renderPreviewLivePriceBadge(); } catch (_error) {}
      }

      if (typeof ResizeObserver === 'function') {
        var chartResizeObserver = new ResizeObserver(function() {
          resizeChartToHost();
        });
        chartResizeObserver.observe(chartHost);
      } else {
        window.addEventListener('resize', resizeChartToHost);
      }

      function hexToRgba(color, alpha) {
        if (!color) return 'rgba(148, 163, 184, ' + alpha + ')';
        var trimmed = String(color).trim();

        if (trimmed.indexOf('rgba(') === 0) {
          var rgbaParts = trimmed.slice(5, -1).split(',').map(function(part) { return part.trim(); });
          if (rgbaParts.length >= 3) {
            return 'rgba(' + rgbaParts[0] + ', ' + rgbaParts[1] + ', ' + rgbaParts[2] + ', ' + alpha + ')';
          }
        }

        if (trimmed.indexOf('rgb(') === 0) {
          var rgbParts = trimmed.slice(4, -1).split(',').map(function(part) { return part.trim(); });
          if (rgbParts.length >= 3) {
            return 'rgba(' + rgbParts[0] + ', ' + rgbParts[1] + ', ' + rgbParts[2] + ', ' + alpha + ')';
          }
        }

        var hex = trimmed.replace('#', '');
        if (hex.length === 3) {
          hex = hex.split('').map(function(char) { return char + char; }).join('');
        }

        if (/^[0-9a-fA-F]{6}$/.test(hex)) {
          var r = parseInt(hex.slice(0, 2), 16);
          var g = parseInt(hex.slice(2, 4), 16);
          var b = parseInt(hex.slice(4, 6), 16);
          return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
        }

        return trimmed;
      }

      function resolvePreviewVolumePresentation() {
        var customCols = window._customColors || {};
        var palette = Object.assign({}, customCols, {
          background: window._previewBackgroundColor || customCols.background || '#000000',
          foreground: window._previewForegroundColor || customCols.foreground || '#D1D4DC',
        });
        if (window.RTX5VolumeUtils && typeof window.RTX5VolumeUtils.resolveVolumeBarColors === 'function') {
          return window.RTX5VolumeUtils.resolveVolumeBarColors(palette, window._chartType || 'candles');
        }
        return {
          upColor: customCols.candlesUptrend || '#2962FF',
          downColor: customCols.candlesDowntrend || '#EF5350',
          opacity: window._chartType === 'bars' || window._chartType === 'line' ? 1 : 0.5,
          style: window._chartType === 'bars' || window._chartType === 'line' ? 'spikes' : 'columns',
        };
      }

      function getPreviewVolumeConfig() {
        var displaySettings = window._displaySettings || {};
        var showTick = displaySettings.showTickVolumes === true;
        var showReal = displaySettings.showRealVolumes === true;
        if (!showTick && !showReal && window._fullChartParity && window._showVolumePane === true) {
          showTick = true;
        }
        return { showTickVolumes: showTick, showRealVolumes: showReal };
      }

      function buildVolumeDatum(item, cachedVolConfig, cachedPresentation) {
        var volConfig = cachedVolConfig || getPreviewVolumeConfig();
        var rawValue = window.RTX5VolumeUtils && typeof window.RTX5VolumeUtils.getDisplayVolume === 'function'
          ? window.RTX5VolumeUtils.getDisplayVolume(item, volConfig)
          : Math.max(Number(item && item.volume ? item.volume : 0), 0);
        if (!isFinite(rawValue) || rawValue <= 0) {
          return { time: item.time };
        }
        var presentation = cachedPresentation || resolvePreviewVolumePresentation();
        var open = typeof item.open === 'number' && isFinite(item.open) ? item.open : item.close;
        var close = typeof item.close === 'number' && isFinite(item.close) ? item.close : item.value;
        return {
          time: item.time,
          value: rawValue,
          color: close >= open ? presentation.upColor : presentation.downColor
        };
      }

      function syncLastVolumePoint(point) {
        window._lastVolumePoint = point && typeof point.value === 'number'
          ? { time: point.time, value: point.value }
          : null;
      }

      function upsertLastChartDataPoint(tick) {
        if (!tick || typeof tick.time !== 'number') return;
        if (!Array.isArray(window._lastChartData)) {
          window._lastChartData = [];
        }
        var data = window._lastChartData;
        if (data.length > 0 && data[data.length - 1].time === tick.time) {
          data[data.length - 1] = tick;
          return;
        }
        data.push(tick);
        if (data.length > 1500) {
          data.splice(0, data.length - 1200);
        }
      }

      window.setPreviewConserveMemory = function(enabled) {
        try {
          var nextConserve = enabled === true;
          var changed = window.__rtx5ConservePreviewMemory !== nextConserve;
          window.__rtx5ConservePreviewMemory = nextConserve;
          if (changed && nextConserve && typeof chart !== 'undefined' && chart && !(typeof _previewCollapsedForHiddenAndroid !== 'undefined' && _previewCollapsedForHiddenAndroid)) {
            if (typeof resizeChartToHost === 'function') {
              resizeChartToHost();
            }
          }
        } catch (_conservePreviewErr) {}
      };
      window.trimPreviewMemoryForBackground = function() {
        try {
          if (typeof resetPaneTapPairing === 'function') {
            resetPaneTapPairing();
          }
          var previewDocumentHidden = typeof document !== 'undefined' && !!document.hidden;
          if (previewDocumentHidden) {
            // While document.hidden is true (MainActivity.onStop / HardwareRenderer.setStopped),
            // do not call chart.resize(1,1) or series.setData, which enqueue Chromium DrawGL
            // texture work onto RenderThread during RenderProxy::setStopped (RTX5-MOBILE-3V).
            if (typeof window.__rtx5CancelAllPreviewFrames === 'function') {
              window.__rtx5CancelAllPreviewFrames();
            }
            return;
          }
          if (
            typeof chart !== 'undefined' &&
            chart &&
            !(typeof _previewCollapsedForHiddenAndroid !== 'undefined' && _previewCollapsedForHiddenAndroid)
          ) {
            var collapsedDims = { rawWidth: 0, rawHeight: 0 };
            try {
              if (typeof resolvePreviewHostDimensions === 'function') {
                collapsedDims = resolvePreviewHostDimensions(0, 0);
              }
            } catch (_collapsedDimsErr) {}
            if (collapsedDims && collapsedDims.rawWidth > 32) {
              _collapsedPreviewW = Math.round(collapsedDims.rawWidth);
            } else if (typeof lastChartHostWidth !== 'undefined' && lastChartHostWidth > 32) {
              _collapsedPreviewW = lastChartHostWidth;
            }
            if (collapsedDims && collapsedDims.rawHeight > 32) {
              _collapsedPreviewH = Math.round(collapsedDims.rawHeight);
            } else if (typeof lastChartHostHeight !== 'undefined' && lastChartHostHeight > 32) {
              _collapsedPreviewH = lastChartHostHeight;
            }
            try {
              if (typeof getPreviewVisibleLogicalRangeSnapshot === 'function') {
                _collapsedPreviewRange = getPreviewVisibleLogicalRangeSnapshot();
              }
            } catch (_collapsedRangeErr) {}
            _previewCollapsedForHiddenAndroid = true;
            try { chart.resize(1, 1); } catch (_collapseErr) {}
            lastAppliedPreviewChartWidth = 1;
            lastAppliedPreviewChartHeight = 1;
            lastAppliedPreviewChartDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
          }
          if (Array.isArray(window._lastChartData) && window._lastChartData.length > 600) {
            window._lastChartData.splice(0, window._lastChartData.length - 600);
            if (typeof series !== 'undefined' && series && typeof series.setData === 'function') {
              try { series.setData(window._lastChartData); } catch (_trimSeriesErr) {}
            }
            if (typeof setVolumeSeriesData === 'function') {
              try { setVolumeSeriesData(window._lastChartData); } catch (_trimVolErr) {}
            }
          }
        } catch (_trimErr) {}
      };
      window.restoreHiddenAndroidPreviewCanvas = function() {
        try {
          var wasPreviewCollapsed =
            typeof _previewCollapsedForHiddenAndroid !== 'undefined' && _previewCollapsedForHiddenAndroid;
          if (!wasPreviewCollapsed) return;
          _previewCollapsedForHiddenAndroid = false;
          if (typeof chart === 'undefined' || !chart) {
            _collapsedPreviewRange = null;
            return;
          }
          var savedCollapsedPreviewRange =
            typeof _collapsedPreviewRange !== 'undefined' && _collapsedPreviewRange ? _collapsedPreviewRange : null;
          _collapsedPreviewRange = null;
          var restoredDims = { rawWidth: 0, rawHeight: 0 };
          try {
            if (typeof resolvePreviewHostDimensions === 'function') {
              restoredDims = resolvePreviewHostDimensions(0, 0);
            }
          } catch (_restoredDimsErr) {}
          var restorePreviewW =
            restoredDims && restoredDims.rawWidth > 32
              ? Math.round(restoredDims.rawWidth)
              : typeof _collapsedPreviewW !== 'undefined' && _collapsedPreviewW > 32
                ? _collapsedPreviewW
                : typeof lastChartHostWidth !== 'undefined'
                  ? lastChartHostWidth
                  : 0;
          var restorePreviewH =
            restoredDims && restoredDims.rawHeight > 32
              ? Math.round(restoredDims.rawHeight)
              : typeof _collapsedPreviewH !== 'undefined' && _collapsedPreviewH > 32
                ? _collapsedPreviewH
                : typeof lastChartHostHeight !== 'undefined'
                  ? lastChartHostHeight
                  : 0;
          if (restorePreviewW > 1 && restorePreviewH > 1) {
            var restorePreviewDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
            if (typeof lastAppliedPreviewChartWidth === 'undefined' || lastAppliedPreviewChartWidth !== restorePreviewW || lastAppliedPreviewChartHeight !== restorePreviewH || lastAppliedPreviewChartDpr !== restorePreviewDpr) {
              try { chart.resize(restorePreviewW, restorePreviewH); } catch (_restoreResizeErr) {}
              lastAppliedPreviewChartWidth = restorePreviewW;
              lastAppliedPreviewChartHeight = restorePreviewH;
              lastAppliedPreviewChartDpr = restorePreviewDpr;
            }
            if (typeof lastChartHostWidth !== 'undefined') lastChartHostWidth = restorePreviewW;
            if (typeof lastChartHostHeight !== 'undefined') lastChartHostHeight = restorePreviewH;
            if (
              savedCollapsedPreviewRange &&
              savedCollapsedPreviewRange.to > savedCollapsedPreviewRange.from &&
              chart.timeScale &&
              typeof chart.timeScale().setVisibleLogicalRange === 'function'
            ) {
              try {
                chart.timeScale().setVisibleLogicalRange({
                  from: savedCollapsedPreviewRange.from,
                  to: savedCollapsedPreviewRange.to,
                });
              } catch (_restoreRangeErr) {}
            }
          }
          if (typeof notifyPreviewPriceScaleResized === 'function') {
            try { notifyPreviewPriceScaleResized(); } catch (_restoreNotifyErr) {}
          }
          if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
            try { schedulePreviewRightPriceAxisRefresh(); } catch (_restoreAxisErr) {}
          }
          if (typeof schedulePreviewAxisDividersRefresh === 'function') {
            try { schedulePreviewAxisDividersRefresh(); } catch (_restoreDividerErr) {}
          }
          if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
            try { schedulePreviewTradeOverlayRefresh(); } catch (_restoreOverlayErr) {}
          }
        } catch (_restorePreviewErr) {}
      };
      document.addEventListener('visibilitychange', function() {
        if (document.hidden && typeof window.trimPreviewMemoryForBackground === 'function') {
          window.trimPreviewMemoryForBackground();
        } else if (!document.hidden) {
          if (typeof window.restoreHiddenAndroidPreviewCanvas === 'function') {
            window.restoreHiddenAndroidPreviewCanvas();
          }
          if (_pendingPreviewResizeOnResume) {
            _pendingPreviewResizeOnResume = false;
            if (typeof resizeChartToHost === 'function') {
              resizeChartToHost();
            }
          }
        }
      });
      window.addEventListener('pagehide', function() {
        if (typeof window.trimPreviewMemoryForBackground === 'function') {
          window.trimPreviewMemoryForBackground();
        }
      });

      function setVolumeSeriesData(data) {
        if (!volumeSeries) return;
        var source = Array.isArray(data) ? data : [];
        var volConfig = getPreviewVolumeConfig();
        var presentation = resolvePreviewVolumePresentation();
        try {
          volumeSeries.applyOptions({
            volumeStyle: presentation.style === 'spikes' ? 'spikes' : 'columns',
            opacity: presentation.opacity,
            defaultColor: presentation.upColor,
            color: presentation.upColor,
          });
        } catch (_volOptErr) {}
        var volData = new Array(source.length);
        for (var i = 0; i < source.length; i += 1) {
          volData[i] = buildVolumeDatum(source[i], volConfig, presentation);
        }
        volumeSeries.setData(volData);
        syncLastVolumePoint(volData.length > 0 ? volData[volData.length - 1] : null);
      }

      function updateVolumeSeriesTick(tick) {
        if (!volumeSeries || !tick) return;
        var point = buildVolumeDatum(tick);
        volumeSeries.update(point);
        syncLastVolumePoint(point);
      }

      function resetPriceLines() {
        priceLinesArr.forEach(function(priceLine) {
          try { series.removePriceLine(priceLine); } catch (_error) {}
        });
        priceLinesArr = [];
        priceLineEntries = [];
        if (typeof setPreviewAskPriceBadge === 'function') {
          setPreviewAskPriceBadge(null, null);
        }
      }

      function ensurePreviewDrawingManager() {
        if (previewDrawingManager || !chart || !series || typeof window.DrawingToolsManager !== 'function') {
          return previewDrawingManager;
        }
        try {
          previewDrawingManager = new window.DrawingToolsManager(chart, series);
          previewDrawingManager.setDrawingsLocked(true);
        } catch (_error) {
          previewDrawingManager = null;
        }
        return previewDrawingManager;
      }

      function setPreviewSerializedDrawings(drawings, hidden, showDescriptions, dataContextKey, dataGeneration) {
        if (!acceptPreviewDataContext(dataContextKey, dataGeneration)) return;
        var manager = ensurePreviewDrawingManager();
        if (!manager) return;
        try {
          manager.setShowObjectDescriptions(showDescriptions !== false);
          manager.setDrawingsHidden(hidden === true);
          manager.setSerializedDrawings(Array.isArray(drawings) ? drawings : []);
          manager.setDrawingsLocked(true);
        } catch (_error) {}
      }

      function applyPreviewWindowCommand(commandType) {
        if (!chart) return;
        try {
          if (commandType === 'scrollToLastBar') {
            if (typeof window.__rtx5ScrollToLastBar === 'function') {
              window.__rtx5ScrollToLastBar();
            } else {
              chart.timeScale().scrollToRealTime();
            }
            return;
          }
          if (commandType === 'resetVerticalScale' || commandType === 'resetViewport') {
            if (typeof resetPreviewPriceScale === 'function') {
              resetPreviewPriceScale();
            } else {
              chart.priceScale('right').applyOptions({ autoScale: true });
            }
          }
          if (commandType === 'resetViewport') {
            if (!window._fullChartParity) {
              try { chart.timeScale().fitContent(); } catch (_error) {}
            }
            if (typeof applyPreviewRecentViewport === 'function') {
              applyPreviewRecentViewport(window._lastChartData.length);
            } else {
              chart.timeScale().fitContent();
            }
          }
          if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
            schedulePreviewTradeOverlayRefresh();
          }
        } catch (_error) {}
      }

      function computePreviewCandleLuminance(color) {
        if (typeof color !== 'string') return null;
        var s = color.trim().toLowerCase();
        if (s === 'white') return 1;
        if (s === 'black') return 0;
        var hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
        if (hex) {
          var v = hex[1];
          var r = v.length === 3 ? parseInt(v[0] + v[0], 16) : parseInt(v.slice(0, 2), 16);
          var g = v.length === 3 ? parseInt(v[1] + v[1], 16) : parseInt(v.slice(2, 4), 16);
          var b = v.length === 3 ? parseInt(v[2] + v[2], 16) : parseInt(v.slice(4, 6), 16);
          var a = v.length === 8 ? parseInt(v.slice(6, 8), 16) / 255 : 1;
          return a <= 0 ? null : (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        }
        var rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/);
        if (rgb) {
          var alpha = rgb[4] !== undefined ? Number(rgb[4]) : 1;
          return alpha <= 0 ? null : (0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3])) / 255;
        }
        return null;
      }

      function resolvePreviewCandleStrokeColor(candleColor, bgColor) {
        var cLum = computePreviewCandleLuminance(candleColor);
        var bLum = computePreviewCandleLuminance(bgColor);
        if (cLum === null || bLum === null) return candleColor;
        if (Math.abs(cLum - bLum) < 0.14) {
          return bLum < 0.5 ? '#94A3B8' : '#1E293B';
        }
        return candleColor;
      }

      function resolvePreviewNativeAxisLabelTextColor(bgColor) {
        var lum = computePreviewCandleLuminance(bgColor);
        if (lum === null) return '#FFFFFF';
        return lum > 0.62 ? '#0F172A' : '#FFFFFF';
      }

      function initChart(opts, chartType, data, displayDecimals, customColors, displaySettings, dataContextKey, dataGeneration, fullChartParity, autoScaleEnabled, verticalScrollingLocked, showVolumePane, drawings, drawingsHidden, showObjectDescriptions) {
        try {
          if (!acceptPreviewDataContext(dataContextKey, dataGeneration)) return;
          resetPreviewViewportBridgeState();
          if (typeof detachPreviewPriceScaleInteractions === 'function') {
            detachPreviewPriceScaleInteractions();
          }
          if (typeof clearPreviewRightPriceAxis === 'function') {
            clearPreviewRightPriceAxis();
          }
          if (typeof clearPreviewAxisDividers === 'function') {
            clearPreviewAxisDividers();
          }
          if (typeof clearPreviewTradeOverlayRenderer === 'function') {
            clearPreviewTradeOverlayRenderer();
          }
          if (typeof resetPreviewPriceScale === 'function') {
            resetPreviewPriceScale();
          }
          if (previewDrawingManager) {
            try { previewDrawingManager.remove(); } catch (_error) {}
            previewDrawingManager = null;
          }
          if (chart) {
            chart.remove();
          }

          chart = null;
          series = null;
          volumeSeries = null;
          priceLinesArr = [];
          priceLineEntries = [];
          previewLastValueVisible = null;
          lastChartHostWidth = 0;
          lastChartHostHeight = 0;
          lastAppliedPreviewChartWidth = 0;
          lastAppliedPreviewChartHeight = 0;
          lastAppliedPreviewChartDpr = 0;
          _previewCollapsedForHiddenAndroid = false;
          _collapsedPreviewW = 0;
          _collapsedPreviewH = 0;
          _collapsedPreviewRange = null;
          window._lastChartData = [];
          window._lastVolumePoint = null;
          window._chartType = chartType;
          window._customColors = customColors || {};
          window._displaySettings = displaySettings || {};
          window._fullChartParity = fullChartParity === true;
          window._showVolumePane = showVolumePane === true;
          window._previewDisplayDecimals = displayDecimals;
          window._previewBackgroundColor = (opts && opts.layout && opts.layout.background && opts.layout.background.color) || '#000000';
          window._previewForegroundColor = (opts && opts.layout && opts.layout.textColor) || '#D1D4DC';
          var areaViewportConfig = opts && opts.areaViewport ? opts.areaViewport : {};
          var requestedAreaVisibleBars = Number(areaViewportConfig.visibleBars);
          window._areaVisibleBarTarget =
            isFinite(requestedAreaVisibleBars) && requestedAreaVisibleBars > 0
              ? Math.min(
                  ${CHART_AREA_VISIBLE_BAR_MAX},
                  Math.max(${CHART_AREA_VISIBLE_BAR_MIN}, Math.round(requestedAreaVisibleBars))
                )
              : ${CHART_AREA_VISIBLE_BAR_MAX};
          if (opts && opts.areaViewport) delete opts.areaViewport;

          var showLastPriceLine = !!(window._displaySettings && window._displaySettings.showLastPriceLine);
          var previewVolConfig = getPreviewVolumeConfig();
          var showVolumes = window.RTX5VolumeUtils && typeof window.RTX5VolumeUtils.shouldShowChartVolume === 'function'
            ? window.RTX5VolumeUtils.shouldShowChartVolume(previewVolConfig, chartType)
            : chartType !== 'area' && chartType !== 'renko' && !!(previewVolConfig.showTickVolumes || previewVolConfig.showRealVolumes);
          var hasCustomQuoteLine = !!(window._displaySettings && (window._displaySettings.showLivePriceLine || window._displaySettings.showBidPriceLine));
          var showLastValueLabel = !hasCustomQuoteLine;
          var cUp = window._customColors.candlesUptrend || '#2962FF';
          var cDown = window._customColors.candlesDowntrend || '#EF5350';
          var cUpStroke = resolvePreviewCandleStrokeColor(cUp, window._previewBackgroundColor);
          var cDownStroke = resolvePreviewCandleStrokeColor(cDown, window._previewBackgroundColor);
          var hollowBody = window._customColors.hollowBody || 'transparent';
          var bUp = window._customColors.barsUptrend || '#2962FF';
          var bDown = window._customColors.barsDowntrend || '#EF5350';
          var lineColor = window._customColors.lineBody || '#2962FF';

          opts.layout.background = { type: 'solid', color: opts.layout.background.color };
          opts.grid.vertLines.style = LightweightCharts.LineStyle.SparseDotted;
          opts.grid.horzLines.style = LightweightCharts.LineStyle.SparseDotted;
          var hiddenCrosshairMode =
            LightweightCharts.CrosshairMode &&
            typeof LightweightCharts.CrosshairMode.Hidden === 'number'
              ? LightweightCharts.CrosshairMode.Hidden
              : 2;
          opts.crosshair = {
            mode: hiddenCrosshairMode,
            vertLine: {
              visible: false,
              labelVisible: false,
              color: 'transparent',
              width: 0,
              labelBackgroundColor: 'transparent',
            },
            horzLine: {
              visible: false,
              labelVisible: false,
              color: 'transparent',
              width: 0,
              labelBackgroundColor: 'transparent',
            },
          };
          opts.timeScale = Object.assign({}, opts.timeScale || {}, {
            tickMarkFormatter: formatPreviewChartTickMark
          });
          opts.localization = Object.assign({}, opts.localization || {}, {
            timeFormatter: formatPreviewChartTime
          });

          var initialDims = resolvePreviewHostDimensions();
          if (initialDims.rawWidth > 0) opts.width = initialDims.rawWidth;
          if (initialDims.rawHeight > 0) opts.height = initialDims.rawHeight;

          chart = LightweightCharts.createChart(chartHost, opts);
          resizeChartToHost();
          bindPreviewVisibleLogicalRangeClamp();
          if (window._fullChartParity) {
            if (typeof setPreviewChartAutoScaleEnabled === 'function') {
              setPreviewChartAutoScaleEnabled(autoScaleEnabled === true);
            }
            if (typeof setPreviewVerticalScrollingLocked === 'function') {
              setPreviewVerticalScrollingLocked(verticalScrollingLocked === true);
            }
          } else {
            if (typeof setPreviewVerticalScrollingLocked === 'function') {
              setPreviewVerticalScrollingLocked(false);
            }
          }
          if (typeof installPreviewPriceScaleInteractions === 'function') {
            installPreviewPriceScaleInteractions();
          }

          var safeDecimals = typeof displayDecimals === 'number' && isFinite(displayDecimals)
            ? Math.max(0, Math.min(10, Math.round(displayDecimals)))
            : 2;
          var priceFormatInfo = {
            type: 'custom',
            formatter: function(value) {
              var numeric = Number(value);
              return isFinite(numeric) ? numeric.toFixed(safeDecimals) : '--';
            },
            precision: safeDecimals,
            minMove: 1 / Math.pow(10, safeDecimals)
          };

          // Add custom volume series BEFORE the main price series so volume bars
          // render behind candlesticks, bars, and lines inside the bottom 13%.
          if (showVolumes && typeof window.addRTX5CustomVolumeSeries === 'function') {
            var volumeVisual = resolvePreviewVolumePresentation();
            volumeSeries = window.addRTX5CustomVolumeSeries(chart, {
              visible: true,
              volumeStyle: volumeVisual.style === 'spikes' ? 'spikes' : 'columns',
              opacity: volumeVisual.opacity,
              defaultColor: volumeVisual.upColor,
              color: volumeVisual.upColor,
            });
          } else {
            volumeSeries = null;
          }

          if (chartType === 'candles' || chartType === 'hollow' || chartType === 'renko') {
            // Split panes use the exact renderer and presentation constants as
            // the full chart. Renko reuses its bodies with wicks disabled.
            series = window.addRTX5CustomCandlestickSeries(chart, {
              candleOpacity: ${CHART_CANDLE_RENDER_OPACITY},
              bearishCandleOpacity: ${CHART_BEARISH_CANDLE_RENDER_OPACITY},
              bodyUpColor: chartType === 'hollow' ? hollowBody : cUp,
              bodyDownColor: chartType === 'hollow' ? hollowBody : cDown,
              borderUpColor: cUpStroke,
              borderDownColor: cDownStroke,
              wickUpColor: cUpStroke,
              wickDownColor: cDownStroke,
              borderVisible: true,
              wickVisible: chartType !== 'renko',
              color: cUp,
              lastValueVisible: showLastValueLabel,
              priceLineVisible: showLastPriceLine,
              priceFormat: priceFormatInfo,
            });
          } else if (chartType === 'bars') {
            series = chart.addSeries(LightweightCharts.BarSeries, {
              upColor: bUp,
              downColor: bDown,
              lastValueVisible: showLastValueLabel,
              priceLineVisible: showLastPriceLine,
              priceFormat: priceFormatInfo,
            });
          } else if (chartType === 'area') {
            // Area uses Line's close-price path, with a theme-colored gradient
            // added underneath so preview and main-chart styling stay equal.
            series = chart.addSeries(LightweightCharts.AreaSeries, {
              lineColor: lineColor,
              topColor: hexToRgba(lineColor, 0.32),
              bottomColor: hexToRgba(lineColor, 0.04),
              lineWidth: ${CHART_AREA_LINE_WIDTH},
              lineType: LightweightCharts.LineType.Simple,
              crosshairMarkerVisible: false,
              lastValueVisible: showLastValueLabel,
              priceLineVisible: showLastPriceLine,
              priceFormat: priceFormatInfo,
            });
          } else {
            series = chart.addSeries(LightweightCharts.LineSeries, {
              color: lineColor,
              lineWidth: 2,
              crosshairMarkerVisible: false,
              lastValueVisible: showLastValueLabel,
              priceLineVisible: showLastPriceLine,
              priceFormat: priceFormatInfo,
            });
          }

          if (data && data.length > 0) {
            window._lastChartData = data.slice();
            series.setData(data);
            setVolumeSeriesData(window._lastChartData);
            if (window._fullChartParity) {
              applyPreviewRecentViewport(window._lastChartData.length);
            } else {
              try { chart.timeScale().fitContent(); } catch (_error) {}
              applyPreviewRecentViewport(window._lastChartData.length);
            }
          }
          setPreviewCountdownSeriesContext(dataContextKey, dataGeneration, data);
          if (window._fullChartParity && typeof installPreviewRightPriceAxis === 'function') {
            installPreviewRightPriceAxis();
          }
          if (window._fullChartParity && typeof installPreviewAxisDividers === 'function') {
            installPreviewAxisDividers();
          }
          if (window._fullChartParity && typeof installPreviewTradeOverlayRenderer === 'function') {
            installPreviewTradeOverlayRenderer();
          }
          setPreviewSerializedDrawings(
            drawings,
            drawingsHidden,
            showObjectDescriptions,
            dataContextKey,
            dataGeneration
          );
          if (typeof publishPreviewVisibleCandleCount === 'function') {
            publishPreviewVisibleCandleCount();
          }
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(function() {
              try { resizeChartToHost(); } catch (_resizeErr) {}
            });
          }

          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_READY',
            dataContextKey: dataContextKey,
            dataGeneration: dataGeneration
          }));
        } catch (error) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ERROR', message: error.message }));
        }
      }

      function isPreviewTailTickUpdate(previousData, nextData) {
        if (
          window._chartType === 'renko' ||
          !Array.isArray(previousData) ||
          !Array.isArray(nextData) ||
          previousData.length === 0 ||
          nextData.length < previousData.length ||
          nextData.length - previousData.length > 1
        ) {
          return false;
        }
        var prevFirst = previousData[0] && previousData[0].time;
        var nextFirst = nextData[0] && nextData[0].time;
        if (typeof prevFirst !== 'number' || prevFirst !== nextFirst) {
          return false;
        }
        var checkIndex = Math.max(0, previousData.length - 2);
        var prevCheck = previousData[checkIndex] && previousData[checkIndex].time;
        var nextCheck = nextData[checkIndex] && nextData[checkIndex].time;
        return typeof prevCheck === 'number' && prevCheck === nextCheck;
      }

      function updateChartData(data, dataContextKey, dataGeneration, resetVisibleRange) {
        try {
          if (!acceptPreviewDataContext(dataContextKey, dataGeneration)) return;
          if (!series) return;
          if (
            typeof _previewCollapsedForHiddenAndroid !== 'undefined' &&
            _previewCollapsedForHiddenAndroid &&
            (typeof document === 'undefined' || !document.hidden) &&
            typeof window.restoreHiddenAndroidPreviewCanvas === 'function'
          ) {
            window.restoreHiddenAndroidPreviewCanvas();
          }
          var previousData = Array.isArray(window._lastChartData)
            ? window._lastChartData.slice()
            : [];
          var previousVisibleRange = getPreviewVisibleLogicalRangeSnapshot();
          var nextData = Array.isArray(data) ? data.slice() : [];
          var effectiveResetVisibleRange = Boolean(
            resetVisibleRange || (previousData.length === 0 && nextData.length > 0)
          );
          if (!effectiveResetVisibleRange && isPreviewTailTickUpdate(previousData, nextData)) {
            window._lastChartData = nextData;
            if (nextData.length === previousData.length + 1 && nextData.length >= 2) {
              var priorTick = nextData[nextData.length - 2];
              series.update(priorTick);
              updateVolumeSeriesTick(priorTick);
            }
            var latestTick = nextData[nextData.length - 1];
            series.update(latestTick);
            updateVolumeSeriesTick(latestTick);
            updatePreviewCountdownSeriesTick(latestTick, dataContextKey, dataGeneration);
            if (typeof publishPreviewVisibleCandleCount === 'function') {
              publishPreviewVisibleCandleCount();
            }
            if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
              schedulePreviewRightPriceAxisRefresh();
            }
            if (typeof schedulePreviewAxisDividersRefresh === 'function') {
              schedulePreviewAxisDividersRefresh();
            }
            if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
              schedulePreviewTradeOverlayRefresh();
            }
            return;
          }
          var expandAreaRecentViewport = shouldExpandPreviewAreaAfterPrepend(
            previousData,
            nextData,
            previousVisibleRange
          );
          window._lastChartData = nextData;
          series.setData(window._lastChartData);
          setVolumeSeriesData(window._lastChartData);
          setPreviewCountdownSeriesContext(
            dataContextKey,
            dataGeneration,
            window._lastChartData
          );
          if (chart && window._lastChartData.length > 0) {
            if (window._fullChartParity && (effectiveResetVisibleRange || expandAreaRecentViewport)) {
              applyPreviewRecentViewport(window._lastChartData.length);
            } else if (effectiveResetVisibleRange) {
              try { chart.timeScale().fitContent(); } catch (_error) {}
              applyPreviewRecentViewport(window._lastChartData.length);
            } else if (!expandAreaRecentViewport) {
              var restoredPrepended = restorePreviewPrependedHistoryViewport(
                previousData,
                window._lastChartData,
                previousVisibleRange
              );
              if (
                !restoredPrepended &&
                previousVisibleRange &&
                typeof chart.timeScale().setVisibleLogicalRange === 'function'
              ) {
                try {
                  chart.timeScale().setVisibleLogicalRange(previousVisibleRange);
                } catch (_error) {}
              }
            }
          }
          if (typeof publishPreviewVisibleCandleCount === 'function') {
            publishPreviewVisibleCandleCount();
          }
          if (typeof reapplyPreviewManualPriceScale === 'function') {
            reapplyPreviewManualPriceScale();
          }
          if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
            schedulePreviewRightPriceAxisRefresh();
          }
          if (typeof schedulePreviewAxisDividersRefresh === 'function') {
            schedulePreviewAxisDividersRefresh();
          }
          if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
            schedulePreviewTradeOverlayRefresh();
          }
        } catch (_error) {}
      }

      // Colors-only fast path: recolor the existing chart in place instead of
      // re-injecting the full candle history from the host (which took seconds).
      function applyPreviewColors(opts, customColors, dataContextKey, dataGeneration) {
        try {
          if (!acceptPreviewDataContext(dataContextKey, dataGeneration)) return;
          if (!chart || !series) return;
          window._customColors = customColors || {};
          var chartType = window._chartType;
          var nextPreviewBg = (opts && opts.layout && opts.layout.background && opts.layout.background.color) || window._previewBackgroundColor || '#121212';
          var cUp = window._customColors.candlesUptrend || '#2962FF';
          var cDown = window._customColors.candlesDowntrend || '#EF5350';
          var cUpStroke = resolvePreviewCandleStrokeColor(cUp, nextPreviewBg);
          var cDownStroke = resolvePreviewCandleStrokeColor(cDown, nextPreviewBg);
          var hollowBody = window._customColors.hollowBody || 'transparent';
          var bUp = window._customColors.barsUptrend || '#2962FF';
          var bDown = window._customColors.barsDowntrend || '#EF5350';
          var lineColor = window._customColors.lineBody || '#2962FF';

          if (opts && opts.layout && opts.layout.background) {
            window._previewBackgroundColor = opts.layout.background.color || window._previewBackgroundColor;
            window._previewForegroundColor = opts.layout.textColor || window._previewForegroundColor;
            opts.layout.background = { type: 'solid', color: opts.layout.background.color };
            if (opts.grid) {
              opts.grid.vertLines.style = LightweightCharts.LineStyle.SparseDotted;
              opts.grid.horzLines.style = LightweightCharts.LineStyle.SparseDotted;
            }
            chart.applyOptions(opts);
          }

          // Apply theme changes in place; recreating the retained preview would
          // reset its viewport and make divided charts visibly jump.
          if (chartType === 'candles' || chartType === 'hollow' || chartType === 'renko') {
            series.applyOptions({
              candleOpacity: ${CHART_CANDLE_RENDER_OPACITY},
              bearishCandleOpacity: ${CHART_BEARISH_CANDLE_RENDER_OPACITY},
              bodyUpColor: chartType === 'hollow' ? hollowBody : cUp,
              bodyDownColor: chartType === 'hollow' ? hollowBody : cDown,
              borderUpColor: cUpStroke,
              borderDownColor: cDownStroke,
              wickUpColor: cUpStroke,
              wickDownColor: cDownStroke,
              wickVisible: chartType !== 'renko',
              color: cUp
            });
          } else if (chartType === 'bars') {
            series.applyOptions({ upColor: bUp, downColor: bDown });
          } else if (chartType === 'area') {
            // Update both the Area stroke and fill from the shared line color.
            series.applyOptions({
              lineColor: lineColor,
              topColor: hexToRgba(lineColor, 0.32),
              bottomColor: hexToRgba(lineColor, 0.04),
            });
          } else {
            series.applyOptions({ color: lineColor });
          }

          setVolumeSeriesData(window._lastChartData);
          if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
            schedulePreviewRightPriceAxisRefresh();
          }
          if (typeof schedulePreviewAxisDividersRefresh === 'function') {
            schedulePreviewAxisDividersRefresh();
          }
          if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
            schedulePreviewTradeOverlayRefresh();
          }
        } catch (_error) {}
      }

      function updateTick(tick, dataContextKey, dataGeneration) {
        try {
          if (!acceptPreviewDataContext(dataContextKey, dataGeneration)) return;
          if (!series || !tick) return;
          upsertLastChartDataPoint(tick);
          series.update(tick);
          updateVolumeSeriesTick(tick);
          updatePreviewCountdownSeriesTick(tick, dataContextKey, dataGeneration);
          if (typeof schedulePreviewRightPriceAxisRefresh === 'function') {
            schedulePreviewRightPriceAxisRefresh();
          }
          if (typeof schedulePreviewTradeOverlayRefresh === 'function') {
            schedulePreviewTradeOverlayRefresh();
          }
        } catch (_error) {}
      }

      function setPriceLines(lines, dataContextKey, dataGeneration) {
        try {
          if (!acceptPreviewDataContext(dataContextKey, dataGeneration)) return;
          if (!series) return;
          var incomingLines = Array.isArray(lines) ? lines : [];
          if (typeof setPreviewTradeOverlayLines === 'function') {
            setPreviewTradeOverlayLines(lines || []);
          }
          var nativeLines = [];
          incomingLines.forEach(function(line) {
            if (
              typeof isPreviewTradeOverlayLine === 'function' &&
              isPreviewTradeOverlayLine(line)
            ) return;
            nativeLines.push(line);
          });

          // Fast path: update existing native price line(s) in place via applyOptions
          // instead of tearing down and recreating every line on every live quote tick.
          var canUpdateInPlace = nativeLines.length === priceLineEntries.length;
          if (canUpdateInPlace) {
            for (var checkIdx = 0; checkIdx < nativeLines.length; checkIdx += 1) {
              var nextLineKey = String(nativeLines[checkIdx].id || nativeLines[checkIdx].role || checkIdx);
              if (!priceLineEntries[checkIdx] || priceLineEntries[checkIdx].key !== nextLineKey) {
                canUpdateInPlace = false;
                break;
              }
            }
          }

          if (canUpdateInPlace) {
            for (var updateIdx = 0; updateIdx < nativeLines.length; updateIdx += 1) {
              var updateLine = nativeLines[updateIdx];
              var entry = priceLineEntries[updateIdx];
              var nextAxisLabelVisible =
                updateLine.axisLabelVisible !== false &&
                !(updateLine.role === 'live' && previewCountdownActive);
              var nextLineStyle =
                updateLine.lineStyle !== undefined
                  ? updateLine.lineStyle
                  : LightweightCharts.LineStyle.Solid;
              var nextLineWidth = updateLine.lineWidth || 1;
              var nextTitle = updateLine.title || '';
              if (
                entry.price !== updateLine.price ||
                entry.color !== updateLine.color ||
                entry.lineWidth !== nextLineWidth ||
                entry.lineStyle !== nextLineStyle ||
                entry.axisLabelVisible !== nextAxisLabelVisible ||
                entry.title !== nextTitle
              ) {
                try {
                  entry.api.applyOptions({
                    price: updateLine.price,
                    color: updateLine.color,
                    lineWidth: nextLineWidth,
                    lineStyle: nextLineStyle,
                    axisLabelVisible: nextAxisLabelVisible,
                    axisLabelColor: updateLine.color,
                    axisLabelTextColor: resolvePreviewNativeAxisLabelTextColor(updateLine.color),
                    title: nextTitle,
                  });
                  entry.price = updateLine.price;
                  entry.color = updateLine.color;
                  entry.lineWidth = nextLineWidth;
                  entry.lineStyle = nextLineStyle;
                  entry.axisLabelVisible = nextAxisLabelVisible;
                  entry.title = nextTitle;
                } catch (_applyErr) {
                  canUpdateInPlace = false;
                  break;
                }
              }
            }
          }

          if (!canUpdateInPlace) {
            resetPriceLines();
            nativeLines.forEach(function(line, lineIndex) {
              try {
                var axisLabelVisible =
                  line.axisLabelVisible !== false &&
                  !(line.role === 'live' && previewCountdownActive);
                var lineWidth = line.lineWidth || 1;
                var lineStyle =
                  line.lineStyle !== undefined
                    ? line.lineStyle
                    : LightweightCharts.LineStyle.Solid;
                var title = line.title || '';
                var priceLine = series.createPriceLine({
                  price: line.price,
                  color: line.color,
                  lineWidth: lineWidth,
                  lineStyle: lineStyle,
                  axisLabelVisible: axisLabelVisible,
                  axisLabelColor: line.color,
                  axisLabelTextColor: resolvePreviewNativeAxisLabelTextColor(line.color),
                  title: title,
                });
                priceLinesArr.push(priceLine);
                priceLineEntries.push({
                  key: String(line.id || line.role || lineIndex),
                  api: priceLine,
                  price: line.price,
                  color: line.color,
                  lineWidth: lineWidth,
                  lineStyle: lineStyle,
                  axisLabelVisible: axisLabelVisible,
                  title: title,
                });
              } catch (_error) {}
            });
          }

          var nextLastValueVisible = incomingLines.length === 0;
          if (previewLastValueVisible !== nextLastValueVisible) {
            previewLastValueVisible = nextLastValueVisible;
            try {
              series.applyOptions({ lastValueVisible: nextLastValueVisible });
            } catch (_error) {}
          }
          var activePreviewAskLine = null;
          for (var askIdx = 0; askIdx < nativeLines.length; askIdx += 1) {
            if (nativeLines[askIdx] && nativeLines[askIdx].id === 'live-ask') {
              activePreviewAskLine = nativeLines[askIdx];
              break;
            }
          }
          if (typeof setPreviewAskPriceBadge === 'function') {
            if (activePreviewAskLine && typeof activePreviewAskLine.price === 'number' && isFinite(activePreviewAskLine.price) && activePreviewAskLine.price > 0) {
              setPreviewAskPriceBadge(activePreviewAskLine.price, activePreviewAskLine.color || '#EF5350');
            } else {
              setPreviewAskPriceBadge(null, null);
            }
          }
          renderPreviewLivePriceBadge();
        } catch (_error) {}
      }

      // Keep pane-selection gestures inside the chart document so the native
      // wrapper never places a touch-stealing overlay above Lightweight Charts.
      // The native host holds PANE_TAP for the double-tap window and cancels it
      // if PANE_DOUBLE_TAP arrives, so the first tap cannot remount its target.
      var PREVIEW_PANE_DOUBLE_TAP_MAX_DELAY_MS = 320;
      var PREVIEW_PANE_DOUBLE_TAP_MAX_DISTANCE_PX = 24;
      var lastPaneTap = null;
      var paneTouchStart = null;
      function resetPaneTapPairing() {
        lastPaneTap = null;
      }
      function emitPaneTap(clientX, clientY) {
        var now = Date.now();
        var rect = chartHost && typeof chartHost.getBoundingClientRect === 'function'
          ? chartHost.getBoundingClientRect()
          : { left: 0, top: 0, width: 0, height: 0 };
        var width = Math.max(1, Number(rect.width) || Number(chartHost.clientWidth) || 1);
        var height = Math.max(1, Number(rect.height) || Number(chartHost.clientHeight) || 1);
        var x = Math.min(width, Math.max(0, Number(clientX) - (Number(rect.left) || 0)));
        var y = Math.min(height, Math.max(0, Number(clientY) - (Number(rect.top) || 0)));
        var dataContextKey = window._previewDataContextKey || '';
        var dataGeneration = Number(window._previewDataGeneration) || 0;
        var previousTap = lastPaneTap;
        var elapsed = previousTap ? now - previousTap.at : Infinity;
        var dx = previousTap ? x - previousTap.x : Infinity;
        var dy = previousTap ? y - previousTap.y : Infinity;
        var maxDistanceSquared =
          PREVIEW_PANE_DOUBLE_TAP_MAX_DISTANCE_PX * PREVIEW_PANE_DOUBLE_TAP_MAX_DISTANCE_PX;
        var isDoubleTap =
          !!previousTap &&
          previousTap.dataContextKey === dataContextKey &&
          previousTap.dataGeneration === dataGeneration &&
          elapsed >= 0 &&
          elapsed <= PREVIEW_PANE_DOUBLE_TAP_MAX_DELAY_MS &&
          dx * dx + dy * dy <= maxDistanceSquared;
        lastPaneTap = isDoubleTap
          ? null
          : { x: x, y: y, at: now, dataContextKey: dataContextKey, dataGeneration: dataGeneration };
        var price = null;
        if (series && typeof series.coordinateToPrice === 'function') {
          var resolvedPrice = series.coordinateToPrice(y);
          price = typeof resolvedPrice === 'number' && isFinite(resolvedPrice)
            ? resolvedPrice
            : null;
        }
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: isDoubleTap ? 'PANE_DOUBLE_TAP' : 'PANE_TAP',
          x: x,
          y: y,
          width: width,
          height: height,
          price: price,
          dataContextKey: dataContextKey,
          dataGeneration: dataGeneration
        }));
      }
      if (typeof window.PointerEvent === 'function') {
        chartHost.addEventListener('pointerdown', function(event) {
          if (event.isPrimary === false) {
            paneTouchStart = null;
            return;
          }
          if (typeof event.button === 'number' && event.button > 0) {
            paneTouchStart = null;
            return;
          }
          if (
            typeof shouldSuppressPreviewPaneTap === 'function' &&
            shouldSuppressPreviewPaneTap(event.clientX, event.clientY)
          ) {
            paneTouchStart = null;
            return;
          }
          paneTouchStart = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            at: Date.now()
          };
        }, { capture: true, passive: true });
        chartHost.addEventListener('pointerup', function(event) {
          if (!paneTouchStart) return;
          if (paneTouchStart.pointerId !== undefined && event.pointerId !== paneTouchStart.pointerId) {
            return;
          }
          var start = paneTouchStart;
          paneTouchStart = null;
          if (
            typeof shouldSuppressPreviewPaneTap === 'function' &&
            shouldSuppressPreviewPaneTap(event.clientX, event.clientY)
          ) {
            return;
          }
          var moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
          if (moved <= 14 && Date.now() - start.at <= 450) {
            emitPaneTap(event.clientX, event.clientY);
          }
        }, { capture: true, passive: true });
        chartHost.addEventListener('pointercancel', function(event) {
          if (paneTouchStart && (paneTouchStart.pointerId === undefined || event.pointerId === paneTouchStart.pointerId)) {
            paneTouchStart = null;
          }
        }, { capture: true, passive: true });
      } else {
        chartHost.addEventListener('touchstart', function(event) {
          var touch = event.touches && event.touches.length === 1 ? event.touches[0] : null;
          if (
            touch &&
            typeof shouldSuppressPreviewPaneTap === 'function' &&
            shouldSuppressPreviewPaneTap(touch.clientX, touch.clientY)
          ) {
            paneTouchStart = null;
            return;
          }
          paneTouchStart = touch ? { x: touch.clientX, y: touch.clientY, at: Date.now() } : null;
        }, { capture: true, passive: true });
        chartHost.addEventListener('touchend', function(event) {
          if (!paneTouchStart) return;
          var touch = event.changedTouches && event.changedTouches[0];
          var start = paneTouchStart;
          paneTouchStart = null;
          if (!touch) return;
          if (
            typeof shouldSuppressPreviewPaneTap === 'function' &&
            shouldSuppressPreviewPaneTap(touch.clientX, touch.clientY)
          ) {
            return;
          }
          var moved = Math.hypot(touch.clientX - start.x, touch.clientY - start.y);
          if (moved <= 14 && Date.now() - start.at <= 450) {
            emitPaneTap(touch.clientX, touch.clientY);
          }
        }, { capture: true, passive: true });
      }

      window.setPreviewCandleCountdown = setPreviewCandleCountdown;
      window.resizePreviewViewport = resizeChartToHost;

      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'READY' }));
    </script>
</body>
</html>
`;
}

function getPreviewHtml(): string {
  if (cachedPreviewHtml !== null) {
    return cachedPreviewHtml;
  }
  cachedPreviewHtml = compactWebViewHtml(buildPreviewHtml(true));
  return cachedPreviewHtml;
}

function getLightweightPreviewHtml(): string {
  if (cachedLightweightPreviewHtml !== null) {
    return cachedLightweightPreviewHtml;
  }
  cachedLightweightPreviewHtml = compactWebViewHtml(buildPreviewHtml(false));
  return cachedLightweightPreviewHtml;
}

function getLazyDrawingToolsInjectionJs(): string {
  if (cachedLazyDrawingToolsJs !== null) {
    return cachedLazyDrawingToolsJs;
  }
  // In production builds, esbuild already minified ENHANCED_DRAWING_TOOLS_JS;
  // only compact in O(1)-detected unminified dev bundles.
  cachedLazyDrawingToolsJs = ENHANCED_DRAWING_TOOLS_JS.slice(0, 512).includes('\n  ')
    ? compactInlineJs(ENHANCED_DRAWING_TOOLS_JS)
    : ENHANCED_DRAWING_TOOLS_JS;
  return cachedLazyDrawingToolsJs;
}

// A key for the WebView. During development it changes when the HTML text changes, so a code
// reload also reloads the page; in release builds it stays fixed.
const PREVIEW_DEV_SOURCE_KEY = getDevRefreshKey(
  'chart-preview-webview',
  typeof __DEV__ !== 'undefined' && __DEV__ ? hashDevRefreshSource(getPreviewHtml()) : '',
);

// How long a single tap waits (in ms) for a possible second tap before it counts as a single tap.
// A bit longer than the page's own 320 ms double-tap check.
// Keep a bridge margin above the in-document 320 ms recognizer. Ownership is
// already claimed immediately through onTapIntent, so this delay only decides
// whether to promote the pane or open its double-tap radial menu.
const PREVIEW_PANE_DOUBLE_TAP_WINDOW_MS = 400;

/**
 * A horizontal price line drawn on the preview, for example a position's open price, SL or TP
 * (stop loss / take profit), or a pending order (an order waiting for a price). It has a price,
 * color, width, style, an optional axis label and title, a role, and optional label texts / colors
 * / placement and a drag key used by the trade overlay.
 */
export type PreviewOverlayPriceLine = Readonly<{
  id?: string;
  price: number;
  color: string;
  lineWidth?: number;
  lineStyle?: number;
  axisLabelVisible?: boolean;
  title?: string;
  role?: string;
  labelSideText?: string;
  labelValueText?: string;
  labelSideColor?: string;
  labelValueColor?: string;
  labelPlacement?: 'floating' | 'line';
  labelMinTop?: number;
  dragKey?: string;
}>;

/**
 * The phone live chart preview. Main inputs: symbol, timeframe, user colors and display settings,
 * bid or ask, dark mode and chart type. Others:
 * active: pause live data when false. commitIntervalMs: how often live candles are handed over.
 * maxCandles: keep only this many candles (split windows use it to save memory). onTapIntent /
 * onTap / onDoubleTap: tap callbacks for the window. liveQuoteOverride with
 * manageQuoteSubscription false: the caller supplies the quote instead of this component
 * subscribing. candleCountdownActive: show the time left in the current candle. fullChartParity,
 * autoScaleEnabled, verticalScrollingLocked, showVolumePane: behave like the main chart. drawings
 * / drawingsHidden / showObjectDescriptions: the window's drawings. viewportCommand: a numbered
 * command such as "scroll to last bar". overlayPriceLines: trade lines. onLatestCandleChange /
 * onVisibleCandleCountChange: report the newest candle and how many candles are visible.
 */
type PreviewDataHashCache = {
  len: number;
  h1Prefix: number;
  h2Prefix: number;
  first: PreviewSourceCandle | null;
  mid: PreviewSourceCandle | null;
  penultimate: PreviewSourceCandle | null;
};

function foldPreviewCandleHash(
  c: PreviewSourceCandle,
  h1: number,
  h2: number,
): [number, number] {
  const t = Math.trunc(c.time) | 0;
  const o = Math.round(c.open * 1e5) | 0;
  const hi = Math.round(c.high * 1e5) | 0;
  const lo = Math.round(c.low * 1e5) | 0;
  const cl = Math.round(c.close * 1e5) | 0;
  const v = Math.round((c.volume ?? 0) * 1e2) | 0;
  let nextH1 = Math.imul(h1 ^ t, 16777619) >>> 0;
  nextH1 = Math.imul(nextH1 ^ o, 16777619) >>> 0;
  nextH1 = Math.imul(nextH1 ^ hi, 16777619) >>> 0;
  let nextH2 = Math.imul(h2 ^ lo, 2246822519) >>> 0;
  nextH2 = Math.imul(nextH2 ^ cl, 2246822519) >>> 0;
  nextH2 = Math.imul(nextH2 ^ v, 2246822519) >>> 0;
  return [nextH1, nextH2];
}

// Fast allocation-free numeric fingerprint covering every bar in the preview candle series
// plus the Renko brick size. Reuses prefix hashes across replace-last / single-append ticks
// so 32 ms live commits run in O(1) while preserving bit-for-bit full-history equivalence.
function buildPreviewDataSignature(
  candles: readonly PreviewSourceCandle[],
  renkoBrickSize: number | null | undefined,
  cacheRef?: React.MutableRefObject<PreviewDataHashCache | null>,
): string {
  const len = candles.length;
  let h1 = 2166136261 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  let h1Prefix = h1;
  let h2Prefix = h2;

  const prev = cacheRef?.current ?? null;
  const midIdx = len > 2 ? (len >> 1) : 0;
  const canReuseReplaceLast =
    prev !== null &&
    len >= 2 &&
    prev.len === len &&
    candles[0] === prev.first &&
    candles[midIdx] === prev.mid &&
    candles[len - 2] === prev.penultimate;
  const prevMidIdx = prev && prev.len > 2 ? (prev.len >> 1) : 0;
  const canReuseSingleAppend =
    !canReuseReplaceLast &&
    prev !== null &&
    prev.len >= 2 &&
    len === prev.len + 1 &&
    candles[0] === prev.first &&
    candles[prevMidIdx] === prev.mid &&
    candles[prev.len - 2] === prev.penultimate;

  if (canReuseReplaceLast && prev) {
    h1Prefix = prev.h1Prefix;
    h2Prefix = prev.h2Prefix;
    [h1, h2] = foldPreviewCandleHash(candles[len - 1], h1Prefix, h2Prefix);
  } else if (canReuseSingleAppend && prev) {
    [h1Prefix, h2Prefix] = foldPreviewCandleHash(candles[len - 2], prev.h1Prefix, prev.h2Prefix);
    [h1, h2] = foldPreviewCandleHash(candles[len - 1], h1Prefix, h2Prefix);
  } else {
    for (let i = 0; i < len; i += 1) {
      if (i === len - 1) {
        h1Prefix = h1;
        h2Prefix = h2;
      }
      [h1, h2] = foldPreviewCandleHash(candles[i], h1, h2);
    }
  }

  if (cacheRef) {
    cacheRef.current = len >= 2
      ? {
          len,
          h1Prefix,
          h2Prefix,
          first: candles[0],
          mid: candles[midIdx],
          penultimate: candles[len - 2],
        }
      : null;
  }

  const last = len > 0 ? candles[len - 1] : null;
  const lastTail = last ? `${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume ?? 0}` : '';
  return `${len}:${h1.toString(36)}:${h2.toString(36)}:${lastTail}:${renkoBrickSize ?? 'null'}`;
}

function LiveChartPreviewNativeImpl({
  symbol,
  timeframe,
  colors,
  display,
  priceSource,
  isDark,
  chartType = 'candles',
  active = true,
  commitIntervalMs = 0,
  maxCandles,
  onTapIntent,
  onTap,
  onDoubleTap,
  liveQuoteOverride,
  manageQuoteSubscription = true,
  candleCountdownActive = false,
  fullChartParity = false,
  autoScaleEnabled = false,
  verticalScrollingLocked = false,
  showVolumePane,
  drawings = [],
  drawingsHidden = false,
  showObjectDescriptions = true,
  viewportCommand,
  overlayPriceLines = [],
  onLatestCandleChange,
  onVisibleCandleCountChange,
}: {
  symbol: string;
  timeframe: string;
  colors: ChartColorsConfig;
  display: ChartDisplaySettings;
  priceSource: 'bid' | 'ask';
  isDark: boolean;
  chartType?: PreviewChartType;
  active?: boolean;
  commitIntervalMs?: number;
  maxCandles?: number;
  onTapIntent?: (gesture: ChartWindowPaneGesture) => void;
  onTap?: (gesture: ChartWindowPaneGesture) => void;
  onDoubleTap?: (gesture: ChartWindowPaneGesture) => void;
  liveQuoteOverride?: Partial<QuoteItem>;
  manageQuoteSubscription?: boolean;
  candleCountdownActive?: boolean;

  /** Enables the normal ChartScreen viewport and price-scale behavior. */
  fullChartParity?: boolean;
  autoScaleEnabled?: boolean;
  verticalScrollingLocked?: boolean;
  showVolumePane?: boolean;

  /** Window-owned drawings rendered read-only while this pane is inactive. */
  drawings?: readonly PersistedChartDrawing[];
  drawingsHidden?: boolean;
  showObjectDescriptions?: boolean;
  viewportCommand?: Readonly<{
    revision: number;
    type: 'scrollToLastBar' | 'resetVerticalScale' | 'resetViewport';
  }>;
  overlayPriceLines?: readonly PreviewOverlayPriceLine[];
  onLatestCandleChange?: (payload: Readonly<{
    symbol: string;
    timeframe: string;
    candle: PreviewSourceCandle | null;
  }>) => void;
  onVisibleCandleCountChange?: (count: number) => void;
}) {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here: the WebView,
  // so the app can send it commands.
  const webViewRef = useRef<WebView>(null);

  // useState = a value the screen remembers; changing it redraws. Here: has the page said READY?
  const [webViewReady, setWebViewReady] = useState(false);

  // Remount generation incremented ONLY when iOS/Android terminates the WebView content process.
  // On iOS WKWebView loaded via `source={{ html, baseUrl: 'about:blank' }}`, calling `reload()`
  // reloads an empty `about:blank` forever; remounting cleanly re-injects the inline HTML.
  const [webViewGeneration, setWebViewGeneration] = useState(0);
  const [remountingAndroidPreview, setRemountingAndroidPreview] = useState(false);
  const androidPreviewRemountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProcessRecoveryRef = useRef(false);

  const scheduleAndroidStaggeredPreviewRemount = useCallback(() => {
    if (androidPreviewRemountTimerRef.current !== null) {
      clearTimeout(androidPreviewRemountTimerRef.current);
      androidPreviewRemountTimerRef.current = null;
    }
    try { webViewRef.current?.stopLoading?.(); } catch {}
    setRemountingAndroidPreview(true);
    androidPreviewRemountTimerRef.current = setTimeout(() => {
      androidPreviewRemountTimerRef.current = null;
      // Never instantiate a brand-new Android RNCWebView while backgrounded/paused
      // (AwContents AutofillManager Binder sync -> Background ANR, RTX5-MOBILE-3S).
      if (AppState.currentState !== 'active') {
        pendingProcessRecoveryRef.current = true;
        return;
      }
      setWebViewGeneration((generation) => generation + 1);
      setRemountingAndroidPreview(false);
    }, 120);
  }, []);

  useEffect(() => () => {
    if (androidPreviewRemountTimerRef.current !== null) {
      clearTimeout(androidPreviewRemountTimerRef.current);
      androidPreviewRemountTimerRef.current = null;
    }
  }, []);
  // Skip parsing/JIT-compiling the ~303 KB drawing tools bundle at WebView boot.
  // Always boot the lightweight preview HTML and lazy-inject ENHANCED_DRAWING_TOOLS_JS
  // via injectJavaScript ONCE per webViewGeneration when drawings are actually present,
  // avoiding a full 703 KB WebView reload when `needsDrawingTools` flips false -> true.
  const needsDrawingTools = drawings.length > 0;
  const drawingToolsInjectedForGenRef = useRef<number>(-1);
  // Latch the resolved `{ html, baseUrl }` object in a ref so clearing module-level
  // caches on `memoryWarning` or toggling `needsDrawingTools` never triggers a redundant
  // compaction or reloads the `<WebView source>` identity on re-render.
  const mountedPreviewSourceRef = useRef<{
    devSourceKey: string;
    source: { html: string; baseUrl: string };
  } | null>(null);
  if (
    !mountedPreviewSourceRef.current ||
    mountedPreviewSourceRef.current.devSourceKey !== PREVIEW_DEV_SOURCE_KEY
  ) {
    mountedPreviewSourceRef.current = {
      devSourceKey: PREVIEW_DEV_SOURCE_KEY,
      source: {
        html: getLightweightPreviewHtml(),
        baseUrl: Platform.OS === 'android' ? 'https://localhost/' : 'about:blank',
      },
    };
  }
  const previewSource = mountedPreviewSourceRef.current.source;

  // Track active mounts; HTML caches stay warm across tab/panel toggles and are
  // released on memory pressure / backgrounding via registerMemoryPressureListener above.
  useEffect(() => {
    activePreviewMountCount += 1;
    return () => {
      activePreviewMountCount = Math.max(0, activePreviewMountCount - 1);
    };
  }, []);

  // Which account is logged in (a key) and its query session.
  const brokerCredentialScopeKey = useActiveBrokerCredentialScopeKey();
  const activeBrokerQuerySession = useActiveBrokerQuerySession();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the data context key "account:symbol:timeframe". Every command to the page carries it.
  const previewDataContextKey = useMemo(() => (
    `${brokerCredentialScopeKey}:${normalizeSymbol(symbol)}:${normalizeTimeframeStrict(timeframe) ?? timeframe}`
  ), [brokerCredentialScopeKey, symbol, timeframe]);

  // Pause all subscriptions, timers, and WebView injections while the app is backgrounded.
  const appForeground = useAppForeground();
  // Defer first Android RNCWebView instantiation while backgrounded/paused so AwContents
  // AutofillManager Binder lookup cannot cause a Background ANR (`RTX5-MOBILE-3S` / `4D`). Once
  // mounted, stay latched so backgrounding never unmounts an existing Android WebView.
  const [androidImmediatePreviewActive, setAndroidImmediatePreviewActive] = useState(
    () => Platform.OS !== 'android' || AppState.currentState === 'active',
  );
  const androidInitialPreviewMountedRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android' || androidInitialPreviewMountedRef.current) {
      return undefined;
    }
    const syncActive = (nextState: string) => {
      setAndroidImmediatePreviewActive(nextState === 'active');
    };
    syncActive(AppState.currentState);
    const sub = AppState.addEventListener('change', syncActive);
    return () => sub.remove();
  }, [androidImmediatePreviewActive]);
  const deferAndroidInitialPreviewMount =
    Platform.OS === 'android'
    && !androidInitialPreviewMountedRef.current
    && (!androidImmediatePreviewActive || (!appForeground || AppState.currentState !== 'active'));
  if (
    Platform.OS === 'android'
    && !remountingAndroidPreview
    && !deferAndroidInitialPreviewMount
  ) {
    androidInitialPreviewMountedRef.current = true;
  }
  const conserveDeviceMemory = React.useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const runtimeActive = active && appForeground;
  const runtimeActiveRef = useRef(runtimeActive);
  runtimeActiveRef.current = runtimeActive;

  // Live candles for this symbol and timeframe (handed over at most every commitIntervalMs),
  // whether history arrived, loading state, and a function to load older candles.
  const {
    candles,
    hasHistoryCandles,
    loading: historyLoading,
    paginate,
  } = useLiveCandles(symbol, timeframe, runtimeActive, commitIntervalMs);

  // For the area chart: how many bars to show. The hook loads more history once when needed.
  const areaVisibleBarTarget = useAreaChartHistoryExpansion({
    active: runtimeActive,
    chartType,
    symbol,
    timeframe,
    cacheScopeKey: brokerCredentialScopeKey,
    candleCount: candles.length,
    hasHistoryCandles,
    historyLoading,
    paginate,
    renderLimit: maxCandles,
  });

  // The live quote: from our own subscription, or from the caller when it manages quotes itself.
  const liveQuotes = useMarketData([symbol], runtimeActive && manageQuoteSubscription);
  const liveQuote = manageQuoteSubscription ? liveQuotes[symbol] : liveQuoteOverride;

  // Symbol details (digits, point, tick size), whether the quote's digits came from the server,
  // and whether a real live quote exists.
  const { data: instrumentMeta } = useInstrumentMeta(symbol, runtimeActive);
  const liveQuoteDigitsSource = (liveQuote as { digitsSource?: string } | undefined)?.digitsSource;
  const hasLivePreviewQuote = hasLiveQuoteFeedData(liveQuote);

  // Volume is visible when tick or real volumes (or split-pane volume flag) are active,
  // and hidden completely for Area and synthetic Renko charts.
  const previewShowsVolumePane =
    chartType !== 'area'
    && chartType !== 'renko'
    && (
      Boolean(display.showTickVolumes || display.showRealVolumes)
      || (fullChartParity && showVolumePane === true)
    );

  // Text "fingerprints" of what the page shows now (look, data), used to send only what changed.
  const chartSignatureRef = useRef('');
  const lastRenderedDataSignatureRef = useRef('');
  const lastSentPreviewDataMetaRef = useRef<{
    contextKey: string;
    generation: number;
    chartType: PreviewChartType;
    length: number;
    firstTime: number | null;
    lastTime: number | null;
    penultimateBar: PreviewSourceCandle | null;
  } | null>(null);

  // The current data context and its generation number.
  const previewBridgeContextRef = useRef({
    key: previewDataContextKey,
    generation: 1,
  });

  // The account, symbol or timeframe changed: start a new generation, so the page ignores late
  // messages for the old one, and forget what was shown.
  if (previewBridgeContextRef.current.key !== previewDataContextKey) {
    previewBridgeContextRef.current = {
      key: previewDataContextKey,
      generation: previewBridgeContextRef.current.generation + 1,
    };

    chartSignatureRef.current = '';
    lastRenderedDataSignatureRef.current = '';
    lastSentPreviewDataMetaRef.current = null;
  }

  // The generation number sent with every command.
  const previewDataGeneration = previewBridgeContextRef.current.generation;

  // Chart options sent to the page: colors, grid, crosshair, time axis, scrolling and zoom, price
  // axis.
  const chartOptions = useMemo(() => ({
    layout: {
      background: { color: colors.background },
      textColor: colors.foreground,
      attributionLogo: false,
      fontSize: 11,
    },
    grid: {
      vertLines: { color: display.showGrid ? colors.grid : 'transparent' },
      horzLines: { color: display.showGrid ? colors.grid : 'transparent' },
    },

    // Hide the library's default crosshair in all preview surfaces (Chart Schema & Colors and
    // divided panes) so the preview chart does not show unsolicited crosshair lines or axis badges.
    crosshair: {
      mode: 2,
      vertLine: {
        visible: false,
        labelVisible: false,
        color: 'transparent',
        width: 0,
        labelBackgroundColor: 'transparent',
      },
      horzLine: {
        visible: false,
        labelVisible: false,
        color: 'transparent',
        width: 0,
        labelBackgroundColor: 'transparent',
      },
    },

    // Time axis: times without seconds, a gap after the newest bar, follow new bars. Full-chart
    // windows use the main chart's bar spacing and edge rules; small previews use 13-pixel bars.
    timeScale: {
      borderVisible: !fullChartParity,
      borderColor: fullChartParity
        ? 'transparent'
        : (display.showGrid ? colors.grid : 'transparent'),
      timeVisible: true,
      secondsVisible: false,
      rightOffset: fullChartParity
        ? CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET
        : LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET,
      shiftVisibleRangeOnNewBar: true,
      barSpacing: fullChartParity ? CHART_DEFAULT_TIME_SCALE_BAR_SPACING : 13,
      minBarSpacing: chartType === 'area'
        ? CHART_AREA_TIME_SCALE_MIN_BAR_SPACING
        : CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
      maxBarSpacing: CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
      fixLeftEdge: fullChartParity ? CHART_TIME_SCALE_FIX_LEFT_EDGE : undefined,
      fixRightEdge: fullChartParity ? CHART_TIME_SCALE_FIX_RIGHT_EDGE : undefined,
    },

    // Full-chart windows: drag sideways and pinch to zoom like the main chart; the library's own
    // up/down drag is off. Small previews keep the library defaults.
    handleScroll: fullChartParity ? {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    } : undefined,
    handleScale: fullChartParity ? {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: { time: true, price: false },
    } : undefined,
    trackingMode: fullChartParity ? { exitMode: 0 } : undefined,
    leftPriceScale: fullChartParity ? {
      visible: false,
    } : undefined,

    // Price axis: always visible, auto-scaled (in full-chart mode only when auto scale is on),
    // with a minimum width, and room at the bottom for volume bars when shown.
    rightPriceScale: {
      visible: true,
      borderVisible: !fullChartParity,
      borderColor: fullChartParity
        ? 'transparent'
        : (display.showGrid ? colors.grid : 'transparent'),
      autoScale: fullChartParity ? autoScaleEnabled : true,
      entireTextOnly: false,
      minimumWidth: CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
      scaleMargins: {
        top: previewShowsVolumePane ? 0.05 : (fullChartParity ? 0 : 0.08),
        bottom: previewShowsVolumePane ? 0.28 : (fullChartParity ? 0 : 0.08),
      },
    },

    // For the area chart: how many bars the page should show (removed again by the page before it
    // creates the chart).
    areaViewport: {
      visibleBars: areaVisibleBarTarget,
    },
  }), [
    areaVisibleBarTarget,
    autoScaleEnabled,
    chartType,
    colors,
    display,
    fullChartParity,
    previewShowsVolumePane,
  ]);

  // The cleaned candles to show, limited to maxCandles when set (Renko keeps all, see below).
  // Incremental O(1) tail fast path for replace-last / single-append live commits so 32 ms
  // updates avoid full-history filter + Map-dedupe + sort passes.
  const sanitizeCacheRef = useRef<{
    rawCandles: PreviewSourceCandle[];
    result: PreviewSourceCandle[];
    chartType: PreviewChartType;
    safeLimit: number | null;
  } | null>(null);

  const previewCandles = useMemo(
    () => {
      const safeLimit = typeof maxCandles === 'number' && Number.isFinite(maxCandles)
        ? Math.max(1, Math.floor(maxCandles))
        : null;
      const prev = sanitizeCacheRef.current;

      if (
        chartType !== 'renko' &&
        prev !== null &&
        prev.chartType === chartType &&
        prev.safeLimit === safeLimit &&
        candles.length > 0 &&
        prev.rawCandles.length > 0 &&
        prev.result.length > 0
      ) {
        const prevRaw = prev.rawCandles;
        const len = candles.length;
        const prevLen = prevRaw.length;
        const prevResult = prev.result;
        const prevLast = prevResult[prevResult.length - 1];
        const nextLast = candles[len - 1];

        if (
          len === prevLen &&
          len >= 2 &&
          candles[0] === prevRaw[0] &&
          candles[len >> 1] === prevRaw[len >> 1] &&
          candles[len - 2] === prevRaw[len - 2] &&
          isStructurallyValidCandle(nextLast) &&
          nextLast.time === prevLast.time
        ) {
          if (nextLast === prevRaw[len - 1]) {
            sanitizeCacheRef.current = { rawCandles: candles, result: prevResult, chartType, safeLimit };
            return prevResult;
          }
          const next = prevResult.slice();
          next[next.length - 1] = nextLast;
          sanitizeCacheRef.current = { rawCandles: candles, result: next, chartType, safeLimit };
          return next;
        }

        if (
          len === prevLen + 1 &&
          prevLen >= 2 &&
          candles[0] === prevRaw[0] &&
          candles[prevLen >> 1] === prevRaw[prevLen >> 1] &&
          candles[prevLen - 2] === prevRaw[prevLen - 2] &&
          isStructurallyValidCandle(candles[len - 2]) &&
          candles[len - 2].time === prevLast.time &&
          isStructurallyValidCandle(nextLast) &&
          nextLast.time > prevLast.time
        ) {
          const next = prevResult.slice();
          next[next.length - 1] = candles[len - 2];
          next.push(nextLast);
          const bounded = safeLimit !== null && next.length > safeLimit
            ? next.slice(next.length - safeLimit)
            : next;
          sanitizeCacheRef.current = { rawCandles: candles, result: bounded, chartType, safeLimit };
          return bounded;
        }
      }

      const sanitized = sanitizePreviewCandles(candles);

      // Renko is path-dependent: always transform the same full canonical
      // history as the main chart, then limit the rendered brick tail below.
      const result = safeLimit === null || chartType === 'renko'
        ? sanitized
        : sanitized.slice(-safeLimit);
      sanitizeCacheRef.current = { rawCandles: candles, result, chartType, safeLimit };
      return result;
    },
    [candles, chartType, maxCandles],
  );

  // Area chart color: rising or falling over the shown period.
  const areaChartDirection = useMemo(
    () => resolveAreaChartDirection(previewCandles),
    [previewCandles],
  );

  const areaChartColor = useMemo(
    () => resolveAreaChartColor(areaChartDirection, colors),
    [areaChartDirection, colors],
  );

  // Colors sent to the page: the user's colors, the area color as the line color (so area recolors
  // in place), and the axis divider color for dark or light mode.
  const previewCustomColors = useMemo(() => ({
    ...colors,

    // The retained preview already has an in-place colors bridge. Overriding
    // only Area's line token lets live terminal crossings recolor without init.
    lineBody: chartType === 'area' ? areaChartColor : colors.lineBody,
    axisDivider: isDark
      ? CHART_AXIS_DIVIDER_DARK_COLOR
      : CHART_AXIS_DIVIDER_LIGHT_COLOR,
  }), [areaChartColor, chartType, colors, isDark]);

  // The newest candle; the caller is told whenever it changes.
  const latestPreviewCandle = previewCandles[previewCandles.length - 1] ?? null;

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here: report the newest candle to the caller.
  useEffect(() => {
    onLatestCandleChange?.({ symbol, timeframe, candle: latestPreviewCandle });
  }, [latestPreviewCandle, onLatestCandleChange, symbol, timeframe]);

  // The newest candle's prices, used to guess decimals when nothing else tells them.
  const latestPreviewPrecisionPrices = useMemo(() => {
    const latest = previewCandles[previewCandles.length - 1];
    return latest ? [latest.open, latest.high, latest.low, latest.close] : [];
  }, [previewCandles]);

  // How many decimals prices show, from the symbol details, the live quote or the candles.
  const displayDecimals = useMemo(() => {
    return resolveChartDisplayDecimals({
      instrumentDigits: instrumentMeta?.digits,
      instrumentPoint: instrumentMeta?.point,
      instrumentTickSize: instrumentMeta?.tickSize,
      liveQuoteDigits: liveQuote?.digits,
      liveQuoteDigitsFromBackend: hasLivePreviewQuote && liveQuoteDigitsSource === 'backend',
      liveQuotePoint: liveQuote?.point,
      liveQuoteTickSize: liveQuote?.tickSize,
      liveQuoteBid: liveQuote?.bid,
      liveQuoteAsk: liveQuote?.ask,
      liveQuoteLast: liveQuote?.close,
      candlePrices: latestPreviewPrecisionPrices,
    });
  }, [
    hasLivePreviewQuote,
    instrumentMeta?.digits,
    instrumentMeta?.point,
    instrumentMeta?.tickSize,
    liveQuote?.ask,
    liveQuote?.bid,
    liveQuote?.close,
    liveQuote?.digits,
    liveQuote?.point,
    liveQuote?.tickSize,
    liveQuoteDigitsSource,
    latestPreviewPrecisionPrices,
  ]);

  // Smallest price step for Renko bricks (first known value wins; the fallback is one unit of the
  // last decimal).
  // Resolve the broker's real price grid before ATR rounding so preview bricks
  // use exactly the same box size as the main chart for this account/symbol.
  const renkoExplicitInstrumentTickSize = (
    instrumentMeta as (Record<string, unknown> & { tick_size?: unknown }) | undefined
  )?.tick_size;

  const renkoMinimumPriceIncrement = useMemo(
    () => resolveRenkoMinimumPriceIncrement(
      [
        renkoExplicitInstrumentTickSize,
        liveQuote?.tickSize,
        instrumentMeta?.tickSize,
        instrumentMeta?.point,
        liveQuote?.point,
      ],
      1 / Math.pow(10, displayDecimals),
    ),
    [
      displayDecimals,
      instrumentMeta?.point,
      instrumentMeta?.tickSize,
      liveQuote?.point,
      liveQuote?.tickSize,
      renkoExplicitInstrumentTickSize,
    ],
  );

  // Renko brick size, shared through a cache with the main chart so both draw the same bricks. No
  // size for other chart types.
  const renkoBrickSize = useMemo(() => {
    if (chartType !== 'renko') {
      return undefined;
    }

    return resolveStableRenkoBrickSize({
      scopeKey: activeBrokerQuerySession?.cacheNamespace ?? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
      symbol,
      timeframe,
      displayDecimals,
      minimumPriceIncrement: renkoMinimumPriceIncrement,
      candles: previewCandles,
    });
  }, [
    activeBrokerQuerySession?.cacheNamespace,
    chartType,
    displayDecimals,
    previewCandles,
    renkoMinimumPriceIncrement,
    symbol,
    timeframe,
  ]);

  // The data in the form the chart type needs (see the shared preview helpers).
  // Reuses the mapped prefix across replace-last / single-append live commits so
  // 32 ms updates map only the 1-2 changed tail candles instead of the full history.
  const mappedCacheRef = useRef<{
    candles: PreviewSourceCandle[];
    mapped: ReturnType<typeof mapPreviewCandles>;
    chartType: PreviewChartType;
    colors: ChartColorsConfig;
    maxCandles: number | undefined;
  } | null>(null);

  const mappedPreviewData = useMemo(
    () => {
      const prev = mappedCacheRef.current;
      if (
        chartType !== 'renko' &&
        prev !== null &&
        prev.chartType === chartType &&
        prev.colors === colors &&
        prev.maxCandles === maxCandles &&
        previewCandles.length > 0 &&
        prev.candles.length > 0 &&
        prev.mapped.length === prev.candles.length
      ) {
        const prevCandles = prev.candles;
        const len = previewCandles.length;
        const prevLen = prevCandles.length;

        if (
          len === prevLen &&
          len >= 2 &&
          previewCandles[0] === prevCandles[0] &&
          previewCandles[len >> 1] === prevCandles[len >> 1] &&
          previewCandles[len - 2] === prevCandles[len - 2]
        ) {
          if (previewCandles[len - 1] === prevCandles[len - 1]) {
            mappedCacheRef.current = { candles: previewCandles, mapped: prev.mapped, chartType, colors, maxCandles };
            return prev.mapped;
          }
          const tailMapped = mapPreviewCandles([previewCandles[len - 1]], chartType, colors);
          if (tailMapped.length === 1) {
            const nextMapped = prev.mapped.slice() as typeof prev.mapped;
            (nextMapped as unknown[])[nextMapped.length - 1] = tailMapped[0];
            mappedCacheRef.current = { candles: previewCandles, mapped: nextMapped, chartType, colors, maxCandles };
            return nextMapped;
          }
        } else if (
          len === prevLen + 1 &&
          prevLen >= 2 &&
          previewCandles[0] === prevCandles[0] &&
          previewCandles[prevLen >> 1] === prevCandles[prevLen >> 1] &&
          previewCandles[prevLen - 2] === prevCandles[prevLen - 2]
        ) {
          const tailMapped = mapPreviewCandles(
            [previewCandles[len - 2], previewCandles[len - 1]],
            chartType,
            colors,
          );
          if (tailMapped.length === 2) {
            const nextMapped = prev.mapped.slice() as unknown[];
            nextMapped[nextMapped.length - 1] = tailMapped[0];
            nextMapped.push(tailMapped[1]);
            const typedNext = nextMapped as ReturnType<typeof mapPreviewCandles>;
            mappedCacheRef.current = { candles: previewCandles, mapped: typedNext, chartType, colors, maxCandles };
            return typedNext;
          }
        } else if (
          len === prevLen &&
          len >= 3 &&
          previewCandles[0] === prevCandles[1] &&
          previewCandles[len - 3] === prevCandles[len - 2]
        ) {
          // Bounded-tail sliding window shifted forward by 1 candle at maxCandles.
          const tailMapped = mapPreviewCandles(
            [previewCandles[len - 2], previewCandles[len - 1]],
            chartType,
            colors,
          );
          if (tailMapped.length === 2) {
            const nextMapped = (prev.mapped.slice(1) as unknown[]);
            nextMapped[nextMapped.length - 1] = tailMapped[0];
            nextMapped.push(tailMapped[1]);
            const typedNext = nextMapped as ReturnType<typeof mapPreviewCandles>;
            mappedCacheRef.current = { candles: previewCandles, mapped: typedNext, chartType, colors, maxCandles };
            return typedNext;
          }
        }
      }

      const mapped = mapPreviewCandles(previewCandles, chartType, colors, renkoBrickSize);

      // With a candle limit and Renko: build bricks from all candles first, then keep only the
      // newest bricks.
      const safeLimit = typeof maxCandles === 'number' && Number.isFinite(maxCandles)
        ? Math.max(1, Math.floor(maxCandles))
        : null;

      // Build Renko from full canonical history first, then limit bricks. Slicing
      // source candles first would change the starting price and every box.
      const result = chartType === 'renko' && safeLimit !== null
        ? mapped.slice(-safeLimit)
        : mapped;
      mappedCacheRef.current = { candles: previewCandles, mapped: result, chartType, colors, maxCandles };
      return result;
    },
    [previewCandles, chartType, colors, maxCandles, renkoBrickSize],
  );

  const previewDataHashCacheRef = useRef<PreviewDataHashCache | null>(null);

  // Fingerprint of the data: the candles plus (for Renko) the brick size. When it changes, new
  // data is sent to the page. Computed via allocation-free hashing over the full candle series.
  const previewDataSignature = useMemo(
    () => buildPreviewDataSignature(
      previewCandles,
      chartType === 'renko' ? renkoBrickSize : null,
      previewDataHashCacheRef,
    ),
    [chartType, previewCandles, renkoBrickSize],
  );

  const serializedChartOptions = useMemo(() => JSON.stringify(chartOptions), [chartOptions]);
  const serializedPreviewCustomColors = useMemo(() => JSON.stringify(previewCustomColors), [previewCustomColors]);
  const serializedDisplay = useMemo(() => JSON.stringify(display), [display]);

  // Fingerprint of the whole look (options, colors, settings, type, decimals).
  const chartSignature = useMemo(
    () => `${serializedChartOptions}|${serializedPreviewCustomColors}|${serializedDisplay}|${chartType}|${displayDecimals}`,
    [serializedChartOptions, serializedPreviewCustomColors, serializedDisplay, chartType, displayDecimals],
  );

  // Fingerprint of what needs a full rebuild: context, generation, chart type, display settings,
  // decimals, full-chart mode and the volume pane. Colors are not part of it on purpose.
  // Colors are excluded here on purpose: a color-only change recolors the
  // existing chart in place (applyPreviewColors) instead of paying the full
  // candle-history re-injection that made Done feel seconds late.
  const structuralSignature = useMemo(
    () => `${previewDataContextKey}|${previewDataGeneration}|${chartType}|${serializedDisplay}|${displayDecimals}|${fullChartParity ? '1' : '0'}|${previewShowsVolumePane ? '1' : '0'}`,
    [
      chartType,
      serializedDisplay,
      displayDecimals,
      fullChartParity,
      previewDataContextKey,
      previewDataGeneration,
      previewShowsVolumePane,
    ],
  );

  const serializedDrawings = useMemo(() => JSON.stringify(drawings), [drawings]);
  const drawingSignature = useMemo(
    () => `${serializedDrawings}|${drawingsHidden ? '1' : '0'}|${showObjectDescriptions ? '1' : '0'}|${previewDataContextKey}|${previewDataGeneration}`,
    [
      serializedDrawings,
      drawingsHidden,
      showObjectDescriptions,
      previewDataContextKey,
      previewDataGeneration,
    ],
  );

  // What was sent last (structure, drawings), the last live price and its direction (for the price
  // line color), the pending single-tap timer, and the last viewport command number handled.
  const structuralSignatureRef = useRef('');
  const drawingSignatureRef = useRef('');
  const lastPreviewLinePriceRef = useRef<number | null>(null);
  const lastPreviewAskPriceRef = useRef<number | null>(null);
  const lastPreviewLineDirectionRef = useRef<'up' | 'down'>('up');
  const paneSingleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastViewportCommandRevisionRef = useRef(0);
  const hostViewportSizeRef = useRef<{ width: number; height: number } | null>(null);
  const lastInjectedViewportSizeRef = useRef<{ width: number; height: number } | null>(null);

  // useCallback = keeps the same function between redraws so effects do not rerun for nothing.
  // Cancels a single tap that is still waiting for a possible second tap.
  const clearPendingPaneSingleTap = useCallback(() => {
    if (!paneSingleTapTimerRef.current) return;
    clearTimeout(paneSingleTapTimerRef.current);
    paneSingleTapTimerRef.current = null;
  }, []);

  // Forget everything about the page: not ready, nothing sent, no live price memory. Used when the
  // page starts loading again.
  const resetWebViewBridgeState = useCallback(() => {
    clearPendingPaneSingleTap();
    setWebViewReady(false);
    drawingToolsInjectedForGenRef.current = -1;
    chartSignatureRef.current = '';
    structuralSignatureRef.current = '';
    drawingSignatureRef.current = '';
    lastRenderedDataSignatureRef.current = '';
    lastSentPreviewDataMetaRef.current = null;
    lastInjectedViewportSizeRef.current = null;
    lastPreviewLinePriceRef.current = null;
    lastPreviewAskPriceRef.current = null;
    lastPreviewLineDirectionRef.current = 'up';
  }, [clearPendingPaneSingleTap]);

  const ensureDrawingToolsInjected = useCallback(() => {
    if (!webViewRef.current || AppState.currentState !== 'active') return false;
    if (drawingToolsInjectedForGenRef.current === webViewGeneration) {
      return true;
    }
    drawingToolsInjectedForGenRef.current = webViewGeneration;
    const drawingToolsScript = getLazyDrawingToolsInjectionJs();
    webViewRef.current.injectJavaScript(
      `if (typeof window.DrawingToolsManager !== 'function') {\n${drawingToolsScript}\n}\nif (typeof ensurePreviewDrawingManager === 'function') { ensurePreviewDrawingManager(); }\ntrue;`,
    );
    return true;
  }, [webViewGeneration]);

  // The WebView's browser process died (the system can kill it to free memory): reset and remount
  // the WebView cleanly (deferred until foreground/active so background memory pressure never
  // triggers a remount loop, staggered on Android so old and new WebViews never collide in one
  // Fabric commit, and avoiding `reload()` which reloads empty `about:blank` on iOS).
  const recoverWebViewProcess = useCallback(() => {
    resetWebViewBridgeState();
    if (!runtimeActiveRef.current) {
      pendingProcessRecoveryRef.current = true;
      return;
    }
    pendingProcessRecoveryRef.current = false;
    if (Platform.OS === 'android') {
      scheduleAndroidStaggeredPreviewRemount();
      return;
    }
    try { webViewRef.current?.stopLoading?.(); } catch {}
    setWebViewGeneration((generation) => generation + 1);
  }, [resetWebViewBridgeState, scheduleAndroidStaggeredPreviewRemount]);

  useEffect(() => {
    if (!webViewReady || !appForeground || !conserveDeviceMemory) {
      return;
    }
    try {
      webViewRef.current?.injectJavaScript(
        'if (typeof window.setPreviewConserveMemory === "function") { window.setPreviewConserveMemory(true); } true;',
      );
    } catch (_conserveInjectErr) {}
  }, [appForeground, conserveDeviceMemory, webViewReady]);

  useEffect(() => {
    if (!runtimeActive) {
      // Only inject while foregrounded (e.g. tab switch); on true backgrounding (`!appForeground`)
      // skip native->JS IPC so iOS WKWebView XPC is not woken -- the in-document
      // visibilitychange/pagehide listeners call `trimPreviewMemoryForBackground()` natively.
      if (appForeground) {
        try {
          webViewRef.current?.injectJavaScript(`
            if (typeof window.trimPreviewMemoryForBackground === 'function') {
              window.trimPreviewMemoryForBackground();
            }
            true;
          `);
        } catch (_trimErr) {}
      }
      return;
    }
    if (!pendingProcessRecoveryRef.current) return;
    pendingProcessRecoveryRef.current = false;
    if (Platform.OS === 'android') {
      scheduleAndroidStaggeredPreviewRemount();
      return;
    }
    setWebViewGeneration((generation) => generation + 1);
  }, [appForeground, runtimeActive, scheduleAndroidStaggeredPreviewRemount]);

  // A tap arrived: wait a short time; if no double tap comes, report it as a single tap.
  const schedulePaneSingleTap = useCallback((gesture: ChartWindowPaneGesture) => {
    clearPendingPaneSingleTap();
    if (!onTap) return;
    paneSingleTapTimerRef.current = setTimeout(() => {
      paneSingleTapTimerRef.current = null;
      onTap(gesture);
    }, PREVIEW_PANE_DOUBLE_TAP_WINDOW_MS);
  }, [clearPendingPaneSingleTap, onTap]);

  // A double tap arrived: cancel the waiting single tap and report the double tap.
  const commitPaneDoubleTap = useCallback((gesture: ChartWindowPaneGesture) => {
    clearPendingPaneSingleTap();
    onDoubleTap?.(gesture);
  }, [clearPendingPaneSingleTap, onDoubleTap]);

  // A new account, symbol or timeframe drops any waiting single tap (also when the component
  // closes).
  useEffect(() => {
    clearPendingPaneSingleTap();
    return clearPendingPaneSingleTap;
  }, [brokerCredentialScopeKey, clearPendingPaneSingleTap, symbol, timeframe]);

  // A new account or symbol starts the live price direction fresh ("up"), because the WebView
  // stays the same.
  useEffect(() => {
    // The WebView intentionally survives symbol/timeframe changes, so reset
    // direction memory explicitly. Session changes must also start neutral.
    lastPreviewLinePriceRef.current = null;
    lastPreviewAskPriceRef.current = null;
    lastPreviewLineDirectionRef.current = 'up';
  }, [brokerCredentialScopeKey, symbol]);

  // Main sync with the page: decides between a full rebuild, a recolor and a data update.
  useEffect(() => {
    // The page is not ready yet or the app is backgrounded: wait.
    if (!runtimeActive || !webViewReady || !webViewRef.current) return;

    // A full rebuild is needed when the structure changed; a recolor when only the look changed.
    const shouldInit = structuralSignatureRef.current !== structuralSignature;
    const anythingChanged = chartSignatureRef.current !== chartSignature;

    // Full rebuild: send the options, type, data, decimals, colors, settings, context, mode flags
    // and drawings in one initChart call, then remember what was sent.
    if (shouldInit) {
      if (needsDrawingTools) {
        ensureDrawingToolsInjected();
      }
      webViewRef.current.injectJavaScript(
        `initChart(${serializedChartOptions}, ${JSON.stringify(chartType)}, ${JSON.stringify(mappedPreviewData)}, ${displayDecimals}, ${serializedPreviewCustomColors}, ${serializedDisplay}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}, ${fullChartParity}, ${autoScaleEnabled}, ${verticalScrollingLocked}, ${previewShowsVolumePane}, ${serializedDrawings}, ${drawingsHidden}, ${showObjectDescriptions}); true;`,
      );

      structuralSignatureRef.current = structuralSignature;
      chartSignatureRef.current = chartSignature;
      drawingSignatureRef.current = drawingSignature;
      lastRenderedDataSignatureRef.current = previewDataSignature;
      lastSentPreviewDataMetaRef.current = {
        contextKey: previewDataContextKey,
        generation: previewDataGeneration,
        chartType,
        length: mappedPreviewData.length,
        firstTime: mappedPreviewData.length > 0 ? Number(mappedPreviewData[0]?.time) : null,
        lastTime: mappedPreviewData.length > 0 ? Number(mappedPreviewData[mappedPreviewData.length - 1]?.time) : null,
        penultimateBar: previewCandles.length >= 2 ? previewCandles[previewCandles.length - 2] : null,
      };

      return;
    }

    // Only colors or look changed: recolor in place (fast, no data sent).
    if (anythingChanged) {
      // Colors-only change -- instant in-place recolor, no data payload.
      webViewRef.current.injectJavaScript(
        `if (typeof applyPreviewColors === 'function') applyPreviewColors(${serializedChartOptions}, ${serializedPreviewCustomColors}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}); true;`,
      );

      chartSignatureRef.current = chartSignature;
    }

    // The data changed: when only the latest candle updated (or 1 new candle appended) on the
    // same context, inject a tiny updateTick payload instead of serializing the entire history.
    if (lastRenderedDataSignatureRef.current !== previewDataSignature) {
      const prevMeta = lastSentPreviewDataMetaRef.current;
      const nextLength = mappedPreviewData.length;
      const nextFirstTime = nextLength > 0 ? Number(mappedPreviewData[0]?.time) : null;
      const nextLastBar = nextLength > 0 ? mappedPreviewData[nextLength - 1] : null;
      const nextLastTime = nextLastBar ? Number(nextLastBar.time) : null;
      const nextPrevBar = nextLength >= 2 ? mappedPreviewData[nextLength - 2] : null;
      const nextPrevLastTime = nextPrevBar ? Number(nextPrevBar.time) : null;
      const nextPenultimateCandle = previewCandles.length >= 2 ? previewCandles[previewCandles.length - 2] : null;
      const prevPenultimateCandle = prevMeta?.penultimateBar ?? null;
      const penultimateBarMatches =
        (prevPenultimateCandle === null && nextPenultimateCandle === null) ||
        (prevPenultimateCandle !== null &&
          nextPenultimateCandle !== null &&
          prevPenultimateCandle.time === nextPenultimateCandle.time &&
          prevPenultimateCandle.open === nextPenultimateCandle.open &&
          prevPenultimateCandle.high === nextPenultimateCandle.high &&
          prevPenultimateCandle.low === nextPenultimateCandle.low &&
          prevPenultimateCandle.close === nextPenultimateCandle.close &&
          (prevPenultimateCandle.volume ?? 0) === (nextPenultimateCandle.volume ?? 0) &&
          prevPenultimateCandle.tickVolume === nextPenultimateCandle.tickVolume &&
          prevPenultimateCandle.realVolume === nextPenultimateCandle.realVolume);

      const isSameTailUpdate =
        chartType !== 'renko' &&
        prevMeta !== null &&
        prevMeta.contextKey === previewDataContextKey &&
        prevMeta.generation === previewDataGeneration &&
        prevMeta.chartType === chartType &&
        prevMeta.length > 0 &&
        prevMeta.firstTime !== null &&
        prevMeta.firstTime === nextFirstTime &&
        nextLastBar !== null &&
        nextLength === prevMeta.length &&
        prevMeta.lastTime === nextLastTime &&
        penultimateBarMatches;

      const isSingleAppendUpdate =
        chartType !== 'renko' &&
        prevMeta !== null &&
        prevMeta.contextKey === previewDataContextKey &&
        prevMeta.generation === previewDataGeneration &&
        prevMeta.chartType === chartType &&
        prevMeta.length > 0 &&
        prevMeta.firstTime !== null &&
        prevMeta.firstTime === nextFirstTime &&
        nextLastBar !== null &&
        nextPrevBar !== null &&
        nextLength === prevMeta.length + 1 &&
        prevMeta.lastTime === nextPrevLastTime;

      if (isSameTailUpdate) {
        webViewRef.current.injectJavaScript(
          `if (typeof updateTick === 'function') updateTick(${JSON.stringify(nextLastBar)}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}); true;`,
        );
      } else if (isSingleAppendUpdate) {
        webViewRef.current.injectJavaScript(
          `if (typeof updateTick === 'function') { updateTick(${JSON.stringify(nextPrevBar)}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}); updateTick(${JSON.stringify(nextLastBar)}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}); } true;`,
        );
      } else {
        webViewRef.current.injectJavaScript(
          `updateChartData(${JSON.stringify(mappedPreviewData)}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}, false); true;`,
        );
      }

      lastRenderedDataSignatureRef.current = previewDataSignature;
      lastSentPreviewDataMetaRef.current = {
        contextKey: previewDataContextKey,
        generation: previewDataGeneration,
        chartType,
        length: nextLength,
        firstTime: nextFirstTime,
        lastTime: nextLastTime,
        penultimateBar: nextPenultimateCandle,
      };
    }
  }, [
    runtimeActive,
    webViewReady,
    previewCandles,
    mappedPreviewData,
    serializedChartOptions,
    serializedPreviewCustomColors,
    serializedDisplay,
    serializedDrawings,
    drawingSignature,
    chartSignature,
    structuralSignature,
    previewDataContextKey,
    previewDataGeneration,
    previewDataSignature,
    chartType,
    displayDecimals,
    fullChartParity,
    autoScaleEnabled,
    verticalScrollingLocked,
    previewShowsVolumePane,
    drawingsHidden,
    showObjectDescriptions,
    needsDrawingTools,
    ensureDrawingToolsInjected,
  ]);

  // Send the window's drawings when they, their hidden state or their label setting change.
  useEffect(() => {
    if (!runtimeActive || !webViewReady || !webViewRef.current) return;

    // Same as last sent: nothing to do.
    if (drawingSignatureRef.current === drawingSignature) return;
    if (!needsDrawingTools && drawingToolsInjectedForGenRef.current !== webViewGeneration) {
      drawingSignatureRef.current = drawingSignature;
      return;
    }
    if (needsDrawingTools) {
      ensureDrawingToolsInjected();
    }
    webViewRef.current.injectJavaScript(
      `if (typeof setPreviewSerializedDrawings === 'function') setPreviewSerializedDrawings(${serializedDrawings}, ${drawingsHidden}, ${showObjectDescriptions}, ${JSON.stringify(previewDataContextKey)}, ${previewDataGeneration}); true;`,
    );

    drawingSignatureRef.current = drawingSignature;
  }, [
    drawingSignature,
    serializedDrawings,
    drawingsHidden,
    previewDataContextKey,
    previewDataGeneration,
    runtimeActive,
    showObjectDescriptions,
    webViewReady,
    needsDrawingTools,
    webViewGeneration,
    ensureDrawingToolsInjected,
  ]);

  // Viewport commands ("scroll to last bar", "reset scale", "reset view"): each new command number
  // is sent once.
  useEffect(() => {
    if (
      !runtimeActive
      || !viewportCommand
      || viewportCommand.revision <= lastViewportCommandRevisionRef.current
      || !webViewReady
      || !webViewRef.current
    ) {
      return;
    }

    // Remember the number so the same command is never sent twice.
    lastViewportCommandRevisionRef.current = viewportCommand.revision;
    webViewRef.current.injectJavaScript(
      `if (typeof applyPreviewWindowCommand === 'function') applyPreviewWindowCommand(${JSON.stringify(viewportCommand.type)}); true;`,
    );
  }, [runtimeActive, viewportCommand, webViewReady]);

  // Full-chart windows: pass on the auto scale and vertical scroll lock settings when they change.
  useEffect(() => {
    if (!runtimeActive || !fullChartParity || !webViewReady || !webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `
        if (typeof setPreviewChartAutoScaleEnabled === 'function') {
          setPreviewChartAutoScaleEnabled(${autoScaleEnabled});
        }
        if (typeof setPreviewVerticalScrollingLocked === 'function') {
          setPreviewVerticalScrollingLocked(${verticalScrollingLocked});
        }
        true;
      `,
    );
  }, [autoScaleEnabled, fullChartParity, runtimeActive, verticalScrollingLocked, webViewReady]);

  // Divided panes follow the full chart's active-candle direction. Standalone
  // settings previews retain their historical last-tick presentation.

  const lastIosPriceLineInjectAtRef = useRef(0);
  const pendingIosPriceLineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingIosPriceLineScrollUnsubRef = useRef<(() => void) | null>(null);
  const latestFlushPriceLinesRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    latestFlushPriceLinesRef.current = null;
    if (pendingIosPriceLineTimerRef.current !== null) {
      clearTimeout(pendingIosPriceLineTimerRef.current);
      pendingIosPriceLineTimerRef.current = null;
    }
    if (pendingIosPriceLineScrollUnsubRef.current !== null) {
      pendingIosPriceLineScrollUnsubRef.current();
      pendingIosPriceLineScrollUnsubRef.current = null;
    }
  }, []);

  // Price lines and the candle countdown: build the list of lines (trade lines plus the live price
  // line) and send it with the countdown settings. Runs on every new bid / ask, throttled on iOS
  // so high-frequency live ticks do not saturate WKWebView XPC IPC.
  useEffect(() => {
    if (!webViewReady || !webViewRef.current) return;

    // When hidden while app is foregrounded, explicitly stop the WebView's 1Hz
    // countdown timer so backgrounded/hidden previews do not tick forever.
    // (Skip injecting during true background so iOS WKWebView XPC is not woken.)
    if (!runtimeActive) {
      latestFlushPriceLinesRef.current = null;
      if (pendingIosPriceLineTimerRef.current !== null) {
        clearTimeout(pendingIosPriceLineTimerRef.current);
        pendingIosPriceLineTimerRef.current = null;
      }
      if (pendingIosPriceLineScrollUnsubRef.current !== null) {
        pendingIosPriceLineScrollUnsubRef.current();
        pendingIosPriceLineScrollUnsubRef.current = null;
      }
      if (appForeground) {
        webViewRef.current.injectJavaScript(
          'window.setPreviewCandleCountdown && window.setPreviewCandleCountdown(null, false); true;',
        );
      }
      return;
    }

    const flushPriceLinesScript = () => {
      if (!runtimeActiveRef.current || !webViewRef.current) return;
      if (Platform.OS === 'ios' && isIosScrollPaused()) {
        if (pendingIosPriceLineScrollUnsubRef.current === null) {
          const unsubscribe = subscribeIosScrollPause((paused) => {
            if (paused) return;
            unsubscribe();
            if (pendingIosPriceLineScrollUnsubRef.current === unsubscribe) {
              pendingIosPriceLineScrollUnsubRef.current = null;
            }
            latestFlushPriceLinesRef.current?.();
          });
          pendingIosPriceLineScrollUnsubRef.current = unsubscribe;
        }
        return;
      }
      if (pendingIosPriceLineScrollUnsubRef.current !== null) {
        pendingIosPriceLineScrollUnsubRef.current();
        pendingIosPriceLineScrollUnsubRef.current = null;
      }

      // Start with the caller's trade lines.
      const lines: PreviewOverlayPriceLine[] = [...overlayPriceLines];

      // Show the live price line when live/bid line display is on. Its price follows the selected
      // price source (bid or ask).
      const shouldShowSelectedPriceLine =
        display.showLivePriceLine || display.showBidPriceLine;
      const selectedPrice = priceSource === 'bid' ? liveQuote?.bid : liveQuote?.ask;
      const hasSelectedPrice = typeof selectedPrice === 'number' && selectedPrice > 0;
      const directLiveAskPrice =
        typeof liveQuote?.ask === 'number' && Number.isFinite(liveQuote.ask) && liveQuote.ask > 0
          ? liveQuote.ask
          : null;
      if (directLiveAskPrice !== null) {
        lastPreviewAskPriceRef.current = directLiveAskPrice;
      }
      const liveAskPrice = directLiveAskPrice ?? lastPreviewAskPriceRef.current;
      const shouldShowSeparateAskLine =
        display.showAskPriceLine &&
        liveAskPrice !== null &&
        !(shouldShowSelectedPriceLine && priceSource === 'ask');

      // Remember whether the price went up or down since the last one (for the line color).
      if (shouldShowSelectedPriceLine && hasSelectedPrice) {
        const previousPrice = lastPreviewLinePriceRef.current;
        if (previousPrice !== null && selectedPrice !== previousPrice) {
          lastPreviewLineDirectionRef.current = selectedPrice > previousPrice ? 'up' : 'down';
        }

        lastPreviewLinePriceRef.current = selectedPrice;
      }

      // Line color: from the newest candle in full-chart mode, otherwise from the last price move.
      const liveColor = resolvePreviewLivePriceColor({
        fullChartParity,
        latestCandle: latestPreviewCandle,
        fallbackDirection: lastPreviewLineDirectionRef.current,
        colors,
      });

      // Add the live price line: thin, solid, with its axis label.
      if (shouldShowSelectedPriceLine && hasSelectedPrice) {
        lines.push({
          price: selectedPrice,
          color: liveColor,
          lineWidth: 1,
          lineStyle: 0,
          axisLabelVisible: true,
          title: '',
          role: 'live',
        });
      }

      // Add an independent MT5-style solid 1px red Ask price line when "Show Ask line" is on.
      if (shouldShowSeparateAskLine) {
        lines.push({
          id: 'live-ask',
          price: liveAskPrice,
          color: colors.candlesDowntrend || '#EF5350',
          lineWidth: 1,
          lineStyle: 0,
          axisLabelVisible: false,
          title: '',
        });
      }

      if (!webViewRef.current || AppState.currentState !== 'active') {
        return;
      }
      lastIosPriceLineInjectAtRef.current = Date.now();

      // Send the countdown settings (timeframe, on/off, price, color, decimals) and the price lines.
      webViewRef.current.injectJavaScript(
        `
          if (typeof setPreviewCandleCountdown === 'function') {
            setPreviewCandleCountdown(
              ${JSON.stringify(timeframe)},
              ${candleCountdownActive && runtimeActive},
              ${JSON.stringify(
                typeof selectedPrice === 'number' && selectedPrice > 0 ? selectedPrice : null,
              )},
              ${JSON.stringify(liveColor)},
              ${displayDecimals},
              ${JSON.stringify(previewDataContextKey)},
              ${previewDataGeneration}
            );
          }
          if (typeof setPriceLines === 'function') {
            setPriceLines(
              ${JSON.stringify(lines)},
              ${JSON.stringify(previewDataContextKey)},
              ${previewDataGeneration}
            );
          }
          true;
        `,
      );
    };

    latestFlushPriceLinesRef.current = flushPriceLinesScript;

    // Throttle price-line + countdown injections to >=33 ms on both iOS and Android
    // so high-frequency live quotes never flood the WebView JS bridge.
    const PREVIEW_PRICE_LINE_MIN_INTERVAL_MS = 33;
    const elapsed = Date.now() - lastIosPriceLineInjectAtRef.current;
    if (elapsed < PREVIEW_PRICE_LINE_MIN_INTERVAL_MS) {
      if (pendingIosPriceLineTimerRef.current !== null) {
        clearTimeout(pendingIosPriceLineTimerRef.current);
      }
      pendingIosPriceLineTimerRef.current = setTimeout(() => {
        pendingIosPriceLineTimerRef.current = null;
        flushPriceLinesScript();
      }, PREVIEW_PRICE_LINE_MIN_INTERVAL_MS - elapsed);
      return;
    }

    if (pendingIosPriceLineTimerRef.current !== null) {
      clearTimeout(pendingIosPriceLineTimerRef.current);
      pendingIosPriceLineTimerRef.current = null;
    }
    flushPriceLinesScript();
  }, [
    candleCountdownActive,
    colors.candlesDowntrend,
    colors.candlesUptrend,
    display.showAskPriceLine,
    display.showBidPriceLine,
    display.showLivePriceLine,
    displayDecimals,
    fullChartParity,
    latestPreviewCandle,
    liveQuote?.ask,
    liveQuote?.bid,
    overlayPriceLines,
    priceSource,
    previewDataContextKey,
    previewDataGeneration,
    runtimeActive,
    timeframe,
    webViewReady,
  ]);

  // Sync the React Native container's measured dimensions into the WebView so iOS WKWebView and
  // Android WebView always span 100% width with the right price scale flush to the right edge.
  const syncHostViewportToWebView = useCallback((width: number, height: number) => {
    const nextWidth = Math.round(width);
    const nextHeight = Math.round(height);
    if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight) || nextWidth <= 0 || nextHeight <= 0) {
      return;
    }
    const prev = hostViewportSizeRef.current;
    const prevInjected = lastInjectedViewportSizeRef.current;
    if (
      prev !== null &&
      prev.width === nextWidth &&
      prev.height === nextHeight &&
      prevInjected !== null &&
      prevInjected.width === nextWidth &&
      prevInjected.height === nextHeight
    ) {
      return;
    }
    hostViewportSizeRef.current = { width: nextWidth, height: nextHeight };
    if (!webViewReady || !runtimeActive || !webViewRef.current || AppState.currentState !== 'active') return;
    lastInjectedViewportSizeRef.current = { width: nextWidth, height: nextHeight };
    webViewRef.current.injectJavaScript(
      `if (typeof window.resizePreviewViewport === 'function') { window.resizePreviewViewport(${nextWidth}, ${nextHeight}); } true;`,
    );
  }, [runtimeActive, webViewReady]);

  useEffect(() => {
    const measured = hostViewportSizeRef.current;
    if (!measured || !webViewReady || !runtimeActive || !webViewRef.current || AppState.currentState !== 'active') return;
    const prevInjected = lastInjectedViewportSizeRef.current;
    if (
      prevInjected !== null &&
      prevInjected.width === measured.width &&
      prevInjected.height === measured.height
    ) {
      return;
    }
    lastInjectedViewportSizeRef.current = { width: measured.width, height: measured.height };
    webViewRef.current.injectJavaScript(
      `if (typeof window.resizePreviewViewport === 'function') { window.resizePreviewViewport(${measured.width}, ${measured.height}); } true;`,
    );
  }, [runtimeActive, webViewReady]);

  // The preview: a view with the chart background holding the WebView.
  return (
    <View
      style={{ flex: 1, backgroundColor: colors.background }}
      onLayout={({ nativeEvent }) => {
        syncHostViewportToWebView(nativeEvent.layout.width, nativeEvent.layout.height);
      }}
    >
      {/* The WebView that shows the chart page. Fragment key remounts cleanly only after OS process termination. */}
      {!remountingAndroidPreview && !deferAndroidInitialPreviewMount ? (
      <React.Fragment key={webViewGeneration}>
      <WebView

        // Reload the page when the dev key changes (development only).
        key={PREVIEW_DEV_SOURCE_KEY}
        ref={webViewRef}

        // Load the HTML text directly, as a blank local page.
        source={previewSource}
        originWhitelist={['*']}
        style={{ flex: 1, backgroundColor: 'transparent' }}

        // Block the page from opening any other web address.
        onShouldStartLoadWithRequest={allowLocalChartNavigation}
        {...IOS_ONLY_PREVIEW_WEBVIEW_PROPS}

        // Messages from the page.
        onMessage={(event) => {
          try {
            // Read the message safely; unknown or broken messages are ignored.
            const data = parseChartBridgeMessage(event.nativeEvent.data);
            if (!data) return;

            // The page loaded: start sending it commands.
            if (data.type === 'READY') {
              setWebViewReady(true);

            // The chart was built for the current context: mark ready (messages for an old context
            // are ignored).
            } else if (
              data.type === 'CHART_READY' &&
              data.dataContextKey === previewDataContextKey &&
              data.dataGeneration === previewDataGeneration
            ) {
              setWebViewReady(true);

            // The page reports how many candles are visible (current context only): pass it to the
            // caller.
            } else if (
              data.type === 'PREVIEW_VISIBLE_CANDLES' &&
              data.dataContextKey === previewDataContextKey &&
              data.dataGeneration === previewDataGeneration &&
              typeof data.count === 'number' &&
              Number.isFinite(data.count)
            ) {
              onVisibleCandleCountChange?.(Math.max(0, Math.round(data.count)));

            // A single tap on the chart: check it belongs to the current context, report the tap
            // intent at once, and wait to see if a double tap follows.
            } else if (data.type === 'PANE_TAP') {
              const gesture = resolveChartWindowPaneGesture(
                data,
                previewDataContextKey,
                previewDataGeneration,
                brokerCredentialScopeKey,
              );

              if (gesture) {
                onTapIntent?.(gesture);
                schedulePaneSingleTap(gesture);
              }

            // A double tap on the chart: report it (for example to open the window's radial menu).
            } else if (data.type === 'PANE_DOUBLE_TAP') {
              const gesture = resolveChartWindowPaneGesture(
                data,
                previewDataContextKey,
                previewDataGeneration,
                brokerCredentialScopeKey,
              );

              if (gesture) commitPaneDoubleTap(gesture);
            }
          } catch (_error) {}
        }}

        // The page starts loading (again): forget the old page state.
        onLoadStart={resetWebViewBridgeState}
        onLoadEnd={() => {
          cachedPreviewHtml = null;
          cachedLightweightPreviewHtml = null;
          cachedLazyDrawingToolsJs = null;
        }}

        // iPhone / Android: the browser process died; reload the page.
        onContentProcessDidTerminate={recoverWebViewProcess}
        onRenderProcessGone={recoverWebViewProcess}

        // The WebView itself never scrolls or bounces; the chart handles touches.
        scrollEnabled={false}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}

        // Avoid stale WebView cache and 15-45 MB Android Chromium disk bloat (all HTML is local inline);
        // iOS also uses nonPersistentDataStore via IOS_ONLY_PREVIEW_WEBVIEW_PROPS.
        cacheEnabled={false}
        cacheMode={Platform.OS === 'android' ? 'LOAD_NO_CACHE' : undefined}
        domStorageEnabled={false}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        saveFormDataDisabled={true}
        // Always keep View.LAYER_TYPE_NONE on Android so Chromium uses HWUI's direct DrawGL
        // GPU path without extra offscreen FBO allocation or `glDeleteTextures` teardown races.
        androidLayerType="none"
        textZoom={Platform.OS === 'android' ? 100 : undefined}
      />
      </React.Fragment>
      ) : null}
    </View>
  );
}

const LiveChartPreviewNative = React.memo(LiveChartPreviewNativeImpl);
LiveChartPreviewNative.displayName = 'LiveChartPreviewNative';

export default LiveChartPreviewNative;
