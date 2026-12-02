// =============================================================================
// FILE: ChartWebViewHtml.ts
//
// WHAT THIS FILE IS The complete web page that draws the trading chart on the Chart screen, kept
// as one long text constant (CH_HTML). ChartScreen.native.tsx gives it to a WebView (a small
// built-in browser) as its HTML source. Almost everything between the backticks is HTML, CSS and
// JavaScript that runs INSIDE the WebView, not in the app. The chart is drawn by the Lightweight
// Charts library. Lines inside the text cannot hold comments without changing the page, so this
// header is the guide to it. The only TypeScript here is the imports and the constant. When this
// module loads, every gap in the text is filled once: whole scripts are pasted in and shared
// numbers are copied in. Tests read this file as text and look for exact function names and code,
// so renaming things inside the page can break them.
//
// WORDS USED BELOW symbol: a market such as EURUSD. timeframe: candle size (M1, H1...). Bid: the
// sell price; the chart shows one live Bid line and no Ask (buy price) line. position: an open
// trade. pending order: an order waiting for a price. SL / TP: stop loss / take profit. P/L:
// profit or loss. MT5: MetaTrader 5, whose chart behaviour this page copies. data context: a text
// key for broker + account + symbol + timeframe; most commands and messages carry it, so a late
// message for an old symbol is ignored.
//
// HOW THE APP AND THE PAGE TALK (the "bridge")
// - App to page: the app runs small scripts with injectJavaScript that call global functions of
//   the page (initChart, updateLiveTick...). The page has no message listener.
// - Page to app: the page posts a JSON message with a "type" field through the WebView bridge.
//   ChartScreen.native.tsx reads it in onMessage after chartWebViewBoundary.ts checks it.
//
// PAGE LAYOUT, TOP TO BOTTOM
// 1. Head: four pasted scripts: the price formatter (formatValueBasedPrice), the Lightweight
//    Charts library (global LightweightCharts), the RTX5 custom candle series
//    (addRTX5CustomCandlestickSeries) and the drawing tools (DrawingToolsManager). Then CSS for
//    dashed and dotted trade lines, trade labels, price axis labels and SVG layers.
// 2. Body: the chart div where the library draws, and three SVG layers: the moving grid, the
//    period separators and the axis divider lines.
// 3. One big script with all the logic. Its main parts, in order:
//
// a. Start check and shared state. If the library did not load, it sends ERROR at once. Then
//    variables (chart, series, last prices, gesture flags, timers) and tuning numbers. The MT5
//    price-axis drag math (resolveMt5PriceScaleDragRange) is pasted in here.
// b. Pane size and background: resolvePrimaryPaneMetrics measures the candle area and axes;
//    updateChartPaneBackgroundLayer paints the colour behind the candles.
// c. Right price axis labels. The page paints its own HTML price labels over the library's axis;
//    these are what the user normally sees (the code calls them "fallback").
//    resolveRightPriceScaleFallbackTicks picks round prices about 30 px apart and
//    renderFallbackRightPriceScaleLabels draws them. getRightPriceScaleNativeLabelHealth reads
//    canvas pixels to check the library's axis; recoverRightPriceScaleLayout repairs it.
//    postChartReadyWhenPriceScaleHealthy sends CHART_READY once the axis looks right (or after a
//    few tries).
// d. SVG grid and lines: updateMovingVerticalGrid (grid that moves with the candles),
//    setPeriodSeparators and updatePeriodSeparators (dotted day or session borders),
//    updateChartAxisDividers (lines between plot and axes). During a gesture only a transform is
//    shifted (the TransformOnly functions) to stay fast.
// e. Vertical price range. resolvePriceRangeFromBars, resolveRobustVisiblePriceRange (ignores a
//    few wild bars) and buildOverlayAwareAutoscaleInfo (the library's autoscale hook) choose the
//    visible prices. healCollapsedPriceScaleRange and schedulePriceScaleHealthCheck repair a
//    squashed or stale range. A range the user set by hand is "manual":
//    rememberManualVerticalPanRange, applyManualVerticalPanLockedRange, restoreManualPriceScale,
//    clearManualPriceScaleState. resetChartVerticalScale returns to autoscale;
//    setChartAutoScaleEnabled is the Auto-scale switch from Chart Preferences.
// f. Messages to the app: postReady, postChartReady, postChartDataPainted,
//    postChartContextActivated, postChartGeometry (plot area and price range), postChartTap and
//    postChartDoubleTap (with the price under the finger), postChartTouchState (finger down or
//    up). suspendChartTouchInteractions / restoreChartTouchInteractions switch the library's own
//    scroll and zoom off and on.
// g. Gesture deferral. While a finger moves, heavy work waits (deferHorizontalGestureDomWork,
//    deferVerticalGestureDomWork, scheduleOverlayDomRefresh). scheduleVisibleRangeIdleWork does
//    one full update when scrolling stops and asks for older history near the left end.
// h. Touch handling. bindChartTapListeners adds pointer and touch listeners. onPointerDown,
//    onPointerMove, onPointerUp and onPointerCancel decide what a touch is:
//    - tap, or double tap (resets autoscale; in split-window mode it goes to the app instead),
//    - horizontal scroll (left to the library),
//    - vertical pan of the candles (beginVerticalPan, applyVerticalPanAt, endVerticalPan;
//      startVerticalPanGlide keeps it moving after a fling),
//    - drag on the right price axis to zoom prices (beginRightPriceScaleGesture,
//      applyRightPriceScaleGestureAt; a double tap on the axis resets it),
//    - two-finger vertical pinch (beginMultiTouchVerticalPriceScale),
//    - drag of an SL, TP or pending order line (beginTradeLineDrag, continueTradeLineDrag,
//      finishTradeLineDrag).
// i. Errors and logs: postError sends ERROR, postWebViewOverlayLog sends OVERLAY_LOG.
// j. Time axis and live edge. applyRecentViewport shows the latest bars at the default zoom,
//    resetTimeScaleDefaults restores spacing, followLiveRightEdge keeps the newest candle in view,
//    restorePrependedHistoryViewport keeps the view still when older bars are added.
//    requestHistoryPaginationForVisibleRange sends ON_PAGINATE_HISTORY near the oldest bar (at
//    most once per 0.8 s). Some helpers are also globals with an __rtx5 prefix.
// k. Prices, dates, theme. makePriceFormat and setDisplayDecimals set decimals per symbol;
//    formatChartTickMark writes time axis text from the backend candle time; applyChartVisualTheme
//    changes light or dark colours without a rebuild. The area chart colour follows the selected
//    period's performance (resolveAreaSeriesDirection, setAreaDirectionOverride,
//    refreshAreaSeriesDirection).
// l. Building the chart. initChart runs once per symbol, timeframe or chart type change. It waits
//    one frame, then the inner build function retries while the WebView has no size, removes the
//    old chart, creates a new one, adds the series (line, area, bars, or the RTX5 custom candles
//    for candles, hollow candles and Renko), loads data, adds the lower pane and the drawing tools
//    manager, re-applies trade overlays and the live line, and reports CHART_READY.
//    resizeChartViewport and a ResizeObserver resize it. recoverChartSurface repaints or rebuilds
//    a chart that went blank (for example after returning from background).
// m. Lower "move bars" pane: each bar is as tall as its candle body (open to close); it is not
//    traded volume. ensureMoveBarsSeries, removeMoveBarsSeries, setVolumePaneVisible.
// n. Candle data. mapForSeries and sanitizeSeriesData clean and sort candles. updateChartData
//    replaces the whole history and answers CHART_DATA_PAINTED for a paint token. During a
//    rebuild, queuePendingChartDataReplacement keeps the newest one for later. The last 16
//    symbol/timeframe data sets stay cached (rememberCachedChartContextSnapshot), so
//    activateCachedChartContext can show a symbol at once on a switch; it answers
//    CHART_CONTEXT_ACTIVATED.
// o. Live ticks. updateLiveTick is the main path: one candle plus the live Bid line, applied
//    together with a revision number so old ticks are dropped. updateTick is an older narrow path.
//    Only the newest tick is kept; flushPendingTick applies it on the next frame
//    (schedulePendingTickFlush adds a 64 ms timer in case no frame comes). applyTickUpdate updates
//    the forming bar.
// p. Live price line and badges. setLivePriceLine and setLivePriceLineForContext draw the Bid
//    line; refreshDirectionPriceLine tints lines by candle direction. The right-axis badges are
//    HTML: renderMarketPriceScaleBadges (live price plus countdown) and
//    renderMoveDirectionOverlayBadge (value for the lower pane).
// q. Candle countdown (time left in the current candle, under the live price):
//    setCandleCountdownTimeframe, setCandleCountdownActive (off for Renko),
//    setCandleCountdownLiveDataActive, getCandleCountdownRemainingSeconds. It freezes when no
//    live tick came for 3.5 s.
// r. Drawing tool commands (setDrawingTool, clearDrawings, undo, redo, setSerializedDrawings,
//    lock, hide, magnet, text edit) only forward to the drawing tools manager, which sends its own
//    messages (for example DRAWINGS_CHANGED).
// s. Trade overlays ("Position / Trade Level Lines"). setChartOverlays receives price lines
//    (entry, SL, TP, pending orders), markers and trade history segments. applyOverlayPayload
//    recreates library lines and markers only when the set of lines changed, else it only
//    refreshes labels. refreshOverlayDomLabels draws HTML labels, dotted lines and right-axis
//    price boxes, reusing nodes by key (upsertOverlayDomNode) so nothing blinks on ticks.
//    repositionTradeOverlayDomNodes only moves nodes while scrolling. renderTradeHistorySegmentDom
//    joins an opening and a closing deal with a line and thin arrows. Fast paths:
//    updateOverlayTradeLabelValues (P/L text only), updateOverlayTradeLabels. Older entry points:
//    setPriceLines, updatePositionLines.
// t. Dragging SL, TP and pending lines. postChartTradeLineDrag sends CHART_TRADE_LINE_DRAG with a
//    phase (start, move, end, cancel); moves go out about every 96 ms at most. The magnifier
//    (renderTradeLineMagnifier) is a round zoom lens beside the finger.
//    renderPendingOrderDraftAdornment draws the ring handle on a pending line. Tapping a pending
//    order label sends CHART_PENDING_ORDER_ACTION.
// u. Position controls: the script from positionControlsScript.ts is pasted here. It holds helpers
//    for a per-position action bar and updatePositionControlState, which the app calls with the
//    result of a position action. The SL/TP drag message reuses its request counter.
// v. Watchdog and timers. startOverlayResync runs every 4 s: if gesture flags stayed set over 3 s
//    with no finger down (a lost touch-up event), it clears them and redraws overlays; it also
//    re-applies overlays when the line count on the chart does not match the payload.
//    setChartRuntimeActive and the page visibility event start and stop this timer and the
//    countdown timer, so a hidden chart does no work.
// w. The end puts every command on the global window object (the full list of commands the app may
//    call) and calls postReady, which sends READY so the app may call initChart.
//
// MESSAGES THE PAGE SENDS (type field) READY, CHART_READY, CHART_DATA_PAINTED,
// CHART_CONTEXT_ACTIVATED, CHART_GEOMETRY, CHART_TAP, CHART_DOUBLE_TAP, CHART_TOUCH_STATE,
// ON_PAGINATE_HISTORY, CHART_TRADE_LINE_DRAG, CHART_PENDING_ORDER_ACTION, CHART_POSITION_ACTION
// (position controls), ERROR, OVERLAY_LOG. Drawing messages come from the pasted drawing tools
// script.
// =============================================================================

// Every import below is used only to fill gaps in the page text. Most of them are plain JavaScript
// stored as text, pasted into the page so it runs inside the WebView. This one is the script for
// the action bar and status of each open position on the chart.
import { POSITION_CONTROLS_WEBVIEW_JS } from './positionControlsScript';

// Small price formatter script, so prices in the page are written like in the rest of the app.
import { VALUE_BASED_PRICE_WEBVIEW_JS } from "../../../utils/backendPrice";

// The whole Lightweight Charts library as one text string (made by a build script). Pasting it in
// means the page loads nothing from the internet.
import { LIGHTWEIGHT_CHARTS_JS } from "./lightweightChartsBundle";

// Our own candle drawing code, so wicks and bodies stay sharp and centred on phone screens.
import { RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS } from "../../../domain/candles/rendering/customCandlestickSeriesWebView";

// Our own chart volume renderer (`columns` 50% opacity for candles, `spikes` 100% solid for bar/line).
import { RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS } from "../../../domain/candles/rendering/customVolumeSeriesWebView";

// The drawing tools (trend lines, Fibonacci, text and more) and their manager.
import { ENHANCED_DRAWING_TOOLS_JS } from "../plugins/enhancedDrawingToolsString";

// Shared chart numbers: area line width, how many bars to show, bar spacing, grid spacing, axis
// widths, candle opacity and magnet distance. They are copied into the page as numbers, so the app
// and the page use the same values.
import { CHART_AREA_LINE_WIDTH, CHART_AREA_TIME_SCALE_MIN_BAR_SPACING, CHART_AREA_VISIBLE_BAR_MAX, CHART_AREA_VISIBLE_BAR_MIN, CHART_AREA_VISIBLE_BAR_TARGET_PX, CHART_AXIS_DIVIDER_STROKE_WIDTH, CHART_BEARISH_CANDLE_RENDER_OPACITY, CHART_CANDLE_RENDER_OPACITY, CHART_DEFAULT_VISIBLE_BAR_MAX, CHART_DEFAULT_VISIBLE_BAR_TARGET_PX, CHART_DEFAULT_VISIBLE_BAR_MIN, CHART_DEFAULT_TIME_SCALE_BAR_SPACING, CHART_DEFAULT_RESET_BAR_SPACING_MAX, CHART_DEFAULT_RESET_BAR_SPACING_MIN, CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET, CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING, CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING, CHART_DRAWING_MAGNET_THRESHOLD_PX, CHART_GRID_DASH_PATTERN, CHART_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET, CHART_GRID_HORIZONTAL_LINE_COUNT, CHART_GRID_HORIZONTAL_SPACING, CHART_GRID_STROKE_WIDTH, CHART_GRID_VERTICAL_SPACING, CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH, CHART_TIME_SCALE_FIX_LEFT_EDGE, CHART_TIME_SCALE_FIX_RIGHT_EDGE } from "../ChartScreen.constants";

// Length of one candle in seconds for each timeframe, used by the countdown under the live price.
import { CHART_CANDLE_COUNTDOWN_FIXED_SECONDS } from "../chartCandleCountdown";

// Numbers and a small script for the MT5-style price axis drag (zooming prices by dragging the
// right axis up or down).
import {
  MT5_PRICE_SCALE_BOUND_OCTAVES,
  MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
  MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
  MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
  MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS,
} from "../mt5PriceScaleGesture";

// Height, font size and weight of the right price axis labels, shared with other chart code.
import {
  CHART_PRICE_SCALE_LABEL_FONT_SIZE,
  CHART_PRICE_SCALE_LABEL_FONT_WEIGHT,
  CHART_PRICE_SCALE_LABEL_HEIGHT,
} from "../chartPriceScaleTypography";

/**
 * The full HTML page for the chart WebView, built once when this module loads.
 * ChartScreen.native.tsx uses it as the WebView source. See the file header for a map of the page.
 */
export const CH_HTML = `
<!DOCTYPE html>
<html>
<head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
    <meta name="color-scheme" content="light dark">
    <script>(function(){try{var d=window.devicePixelRatio;if(typeof d==='number'&&d>2){Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:function(){return 2;}});}}catch(_dprErr){}try{var blockIosPageZoom=function(e){if(e&&typeof e.preventDefault==='function')e.preventDefault();};document.addEventListener('gesturestart',blockIosPageZoom,{passive:false});document.addEventListener('gesturechange',blockIosPageZoom,{passive:false});}catch(_gErr){}})();</script>
    <script>${VALUE_BASED_PRICE_WEBVIEW_JS}</script>
    <script>${LIGHTWEIGHT_CHARTS_JS}</script>
    <script>${RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS}</script>
    <script>${RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS}</script>

    <script>${ENHANCED_DRAWING_TOOLS_JS}</script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; position: relative; font-family: -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
      #chart { width: 100%; height: 100%; position: relative; z-index: 1; background: transparent; touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
      #chart canvas { touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
      #chart .tv-lightweight-charts, #chart table, #chart td { touch-action: none; }
      [data-trade-stop-drag-key] { touch-action: none; user-select: none; -webkit-user-select: none; cursor: ns-resize; }
      [data-trade-stop-drag-key]::before { content: ''; position: absolute; top: -12px; right: 0; bottom: -12px; left: 0; }
      [data-pending-order] { touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; }
      [data-pending-order]::before { content: ''; position: absolute; top: -12px; right: -6px; bottom: -12px; left: -6px; }
      .rtx5-anchored-trade-line[data-rtx5-line-style="dashed"] {
        border-top-width: 0px !important;
        border-top-color: transparent !important;
        box-sizing: content-box !important;
        height: 1px !important;
        background-origin: border-box !important;
        background-clip: border-box !important;
        background-repeat: repeat-x !important;
        background-size: 8px 1px !important;
        transform-origin: top left !important;
        transform: scaleY(0.55) !important;
      }
      .rtx5-anchored-trade-line[data-rtx5-line-style="dotted"] {
        border-top-width: 0px !important;
        border-top-color: transparent !important;
        box-sizing: content-box !important;
        height: 2px !important;
        background-origin: border-box !important;
        background-clip: border-box !important;
        background-repeat: repeat-x !important;
        background-size: 6px 2px !important;
        transform-origin: center left !important;
        transform: scaleY(0.85) !important;
      }
      .rtx5-overlay-trade-label {
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeSpeed;
      }
      .rtx5-position-price-scale-box {
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeSpeed;
      }
      .rtx5-chart-pane-background {
        position: absolute;
        pointer-events: none;
        z-index: 0;
      }
      .rtx5-right-price-scale-fallback {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        left: 0;
        pointer-events: none;
        overflow: hidden;
        z-index: 30;
      }
      .rtx5-right-price-scale-fallback-axis {
        position: absolute;
        /* This is the visible price-axis surface, so let it own input before
           Lightweight Charts or Android's parent scroller can cancel it. */
        pointer-events: auto;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        z-index: 0;
      }
      .rtx5-right-price-scale-fallback-label {
        position: absolute;
        box-sizing: border-box;
        height: ${CHART_PRICE_SCALE_LABEL_HEIGHT}px;
        line-height: ${CHART_PRICE_SCALE_LABEL_HEIGHT}px;
        font-size: ${CHART_PRICE_SCALE_LABEL_FONT_SIZE}px;
        font-weight: ${CHART_PRICE_SCALE_LABEL_FONT_WEIGHT};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: clip;
        padding: 0 6px 0 2px;
        text-align: right;
        font-variant-numeric: tabular-nums;
        font-feature-settings: 'tnum' 1, 'lnum' 1;
        z-index: 2;
      }
      #rtx5-moving-vertical-grid {
        position: absolute;
        left: 0;
        top: 0;
        width: 0;
        height: 0;
        pointer-events: none;
        overflow: visible;
        z-index: 0;
      }
      #rtx5-period-separators {
        position: absolute;
        left: 0;
        top: 0;
        width: 0;
        height: 0;
        pointer-events: none;
        overflow: hidden;
        z-index: 0;
        shape-rendering: crispEdges;
      }
      #rtx5-axis-dividers {
        position: absolute;
        left: 0;
        top: 0;
        width: 0;
        height: 0;
        pointer-events: none;
        overflow: visible;
        z-index: 2;
        shape-rendering: crispEdges;
      }
    </style>
</head>
<body>
    <div id="chart"></div>
    <svg id="rtx5-moving-vertical-grid" aria-hidden="true"></svg>
    <svg id="rtx5-period-separators" aria-hidden="true"></svg>
    <svg id="rtx5-axis-dividers" aria-hidden="true"></svg>
    <script>
      // ─────────────────────────────────────────────────────────────────
      //   Minimal, fresh candle pipeline
      //
      //   Contract with the React Native host:
      //     • host calls initChart(opts, chartType, candles, displayDecimals)
      //         once per (symbol, timeframe, type) change
      //     • host calls updateChartData(candles) whenever the canonical
      //         history+live candle array changes
      //     • host may still call updateTick(candle) for narrow live patches,
      //         but the chart no longer depends on a second websocket delta
      //         bridge to stay in sync
      //     • host calls setLivePriceLine(price) for the single live Bid line
      //
      //   Native candlesticks use the RTX5 custom series so wick/body
      //   geometry stays centered and stable on mobile WebView pixel grids.
      //   Line and OHLC bars still use the standard lightweight-charts
      //   series implementations. Pre-existing gaps in the data stay visible.
      // ─────────────────────────────────────────────────────────────────
      // Diagnostic: verify library loaded
      if (typeof LightweightCharts === 'undefined') {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'ERROR',
            message: 'FATAL: LightweightCharts library did not load. typeof=' + typeof LightweightCharts
          }));
        } catch(_) {}
      }

      var chart = null;
      var series = null;
      var bidPriceLine = null;
      var askPriceLine = null;
      var marketPriceLineRefs = [];
      var marketPriceLinesVisible = false;
      var marketLiveColor = '#2962FF';
      // Dedicated horizontal line at the live close. We own this instance
      // so we can retint it blue (up candle) / red (down candle) and shift
      // its price on every tick WITHOUT calling applyOptions on the main
      // candle series (which internally forces a full data redraw and was
      // causing history to blank on bucket updates).
      var directionPriceLine = null;
      var directionPriceLineVisible = true;
      // Same idea on the move-bars pane — horizontal line at the live bar's
      // move magnitude, tinted blue / red in lockstep with the candle.
      var moveDirectionPriceLine = null;
      var lastBarTime = 0;
      var seriesType = 'candles';
      var pendingTick = null;
      var tickFlushHandle = 0;
      var tickFlushFallbackHandle = 0;
      var LIVE_TICK_FLUSH_FALLBACK_MS = 64;
      var LIVE_TICK_LINE_RETRY_LIMIT = 3;
      var lastAppliedLiveTickRevision = 0;
      var lastAppliedChartDataPaintRevision = 0;
      var lastAppliedChartDataPaintToken = '';
      // Keep the last 16 successfully painted symbol/timeframe datasets in this
      // WebView. Revisiting one can display it immediately while fresh history
      // loads in the background. Remounting the WebView starts with an empty cache.
      var CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY = 16;
      var isIosWebView = (function() {
        try {
          var ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
          var platform = typeof navigator !== 'undefined' && navigator.platform ? navigator.platform : '';
          var touchPoints = typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;
          return /iP(hone|ad|od)/i.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
        } catch (_iosDetectErr) {
          return false;
        }
      })();
      var resetChartTapGestureState = null;
      var cachedChartContextSnapshots = Object.create(null);
      var cachedChartContextLru = [];
      // Full-series replacements can arrive while a visual-shell rebuild has
      // temporarily removed the Lightweight Charts series. Keep only the
      // newest replacement and replay it after the current init completes.
      var pendingChartDataReplacement = null;
      var chartInitRequestGeneration = 0;
      var currentSeriesLength = 0;
      var areaRecentVisibleBarTarget = ${CHART_AREA_VISIBLE_BAR_MAX};
      var lastDisplayDecimals = 2;
      var lastRawSeriesData = [];
      var shouldShowLowerPane = true;
      var lastInitHostOptions = null;
      var lastInitChartType = 'candles';
      var lastInitShowLowerPane = true;
      var lastInitSignature = '';
      var lastInitConfigSig = '';
      var lastInitDataContextSig = '';
      // Unlike lastInitDataContextSig (the latest requested bridge identity),
      // this advances only after a chart instance has actually been rebuilt.
      // Comparing against the applied identity keeps an old symbol's numeric
      // price window from leaking into a newer init request.
      var appliedChartDataContextSig = '';
      var lastRequestedDisplayDecimals = 2;
      var lastLivePrice = null;
      var lastBidPrice = null;
      var lastAskPrice = null;
      var candleCountdownTimeframe = null;
      var candleCountdownRequestedContextSig = '';
      var candleCountdownSeriesContextSig = '';
      var candleCountdownActive = false;
      var candleCountdownLiveDataActive = false;
      var candleCountdownTimer = null;
      var LIVE_COUNTDOWN_STALE_MS = 15000;
      var lastLiveTickWallClockMs = 0;
      var frozenCandleCountdownRemainingSeconds = null;
      var CANDLE_COUNTDOWN_FIXED_SECONDS = ${JSON.stringify(CHART_CANDLE_COUNTDOWN_FIXED_SECONDS)};
      // Built-in chart volume series rendered behind candlesticks/bars/line in
      // the bottom 13% of the chart area using its own hidden auto-scaled Y-axis.
      var volumeSeries = null;
      var volumeUpColor = '#26a69a';
      var volumeDownColor = '#ef5350';
      var volumeBarStyle = 'columns';
      var volumeBarOpacity = 0.5;
      var volumeConfig = { showTickVolumes: false, showRealVolumes: false };
      var lastVolumeCustomColors = null;
      var moveBarsSeries = null; // Legacy alias kept null; volumeSeries owns the lower strip.
      // Captured from the active candle series so the bid line + last-price
      // line can tint themselves to match the live candle's direction.
      var barUpColor = '#2962FF';
      var barDownColor = '#ef5350';
      // Area colour represents the performance of the selected chart period,
      // not the direction of only the forming candle. Native owns the selected
      // range (including the Quotes daily move for Auto/1 Day) and sends only a
      // direction override, so recolouring never rebuilds the retained chart.
      var areaNeutralColor = '#10B981';
      var areaDirectionBaselinePrice = null;
      var areaDirectionDataContextSig = '';
      var areaDirectionOverride = null;
      var areaDirectionOverrideRangeKey = 'auto';
      var areaDirectionOverrideDataContextSig = '';
      var lastAreaDirection = 'unknown';
      var detachChartTapListeners = null;
      var lastPostedChartTap = { x: NaN, y: NaN, at: 0 };
      var chartWindowSplitMode = false;
      var chartWindowSplitModeRevision = 0;
      var pendingPointerTap = null;
      var suppressChartTapUntil = 0;
      var lastPriceLineDirection = null; // 'up' | 'down' — last colour applied
      var overlayRefreshRaf = 0;
      var marketPriceScaleDomRefreshRaf = 0;
      var marketPriceScaleDomRefreshFallbackHandle = 0;
      var marketPriceScaleDomPending = false;
      var MARKET_PRICE_SCALE_DOM_FALLBACK_MS = 64;
      var overlayPriceScaleLockRaf = 0;
      var overlayPriceScaleLockForceAutoScale = false;
      var pendingHorizontalOverlayApply = false;
      var pendingVerticalOverlayApply = false;
      var verticalGestureDomWorkPending = false;
      var priceScaleHealthRaf = 0;
      var rightPriceScaleLayoutRecoveryRaf = 0;
      var chartPaneBackgroundLayer = null;
      var rightPriceScaleFallbackLayer = null;
      var rightPriceScaleFallbackBackgroundNode = null;
      var rightPriceScaleFallbackLabelNodes = [];
      var syntheticRightPriceScaleFallbackRange = null;
      var _lastSyncedRightScaleCoordRangeKey = '';
      var rightPriceScaleFallbackRaf = 0;
      var gestureRightPriceScaleFallbackTimer = null;
      var gestureRightPriceScaleFallbackFrame = 0;
      var lastGestureRightPriceScaleFallbackAt = 0;
      var chartReadyPostGeneration = 0;
      var lastChartBackgroundColor = '#FFFFFF';
      var lastChartAxisBackgroundColor = '#FFFFFF';
      var lastChartTextColor = '#131722';
      var activeScrollPriceScaleRaf = 0;
      var lastActiveScrollPriceScaleCheckAt = 0;
      var activeHorizontalScrollGesture = false;
      var horizontalScrollMotionActive = false;
      var activeHorizontalScrollGestureUntil = 0;
      var visibleRangeIdleTimer = null;
      var visibleRangeIdlePendingAfterGesture = false;
      // Trade-marker position-only refresh (style.top writes on existing DOM
      // nodes). Runs on every visible-range change, including active gesture
      // frames, so open-trade markers never drift off their real price.
      var tradeOverlayRepositionRaf = 0;
      // Last time any gesture-deferral bookkeeping ran. The overlay resync
      // watchdog uses this to detect stranded gesture flags (missed
      // pointerup/pointercancel) that would otherwise freeze overlay DOM
      // work forever.
      var lastOverlayGestureDeferralActivityAt = 0;
      var OVERLAY_GESTURE_DEFERRAL_STALL_MS = 3000;
      var liveRightEdgeClampActive = false;
      var lastHistoryPaginationPostAt = 0;
      var movingVerticalGridRaf = 0;
      var movingVerticalGridTransformOnlyPending = false;
      var movingVerticalGridColor = 'transparent';
      var movingVerticalGridVisible = false;
      var movingGridVerticalLines = [];
      var movingGridHorizontalLines = [];
      var movingGridVerticalGroup = null;
      var movingGridHorizontalGroup = null;
      var movingGridLayerSignature = '';
      var movingGridVerticalSignature = '';
      var movingGridHorizontalSignature = '';
      var periodSeparatorsRaf = 0;
      var periodSeparatorsVisible = true;
      var periodSeparatorColor = 'rgba(120, 120, 120, 0.45)';
      var periodSeparatorWidth = 1;
      var periodSeparatorDashPattern = '1 5';
      var periodSeparatorData = [];
      var periodSeparatorLines = [];
      var periodSeparatorGroup = null;
      var periodSeparatorMotionAnchorCoordinate = null;
      var periodSeparatorsTransformOnlyPending = false;
      var periodSeparatorSignature = '';
      var chartAxisDividerRaf = 0;
      var chartAxisDividerColor = 'transparent';
      var chartAxisDividerVisible = false;
      var chartAxisDividerSignature = '';
      var MOVING_GRID_HORIZONTAL_LINE_COUNT = ${CHART_GRID_HORIZONTAL_LINE_COUNT};
      var MOVING_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET = ${CHART_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET};
      var MOVING_GRID_HORIZONTAL_SPACING = ${CHART_GRID_HORIZONTAL_SPACING};
      var MOVING_GRID_STROKE_WIDTH = ${CHART_GRID_STROKE_WIDTH};
      var MOVING_VERTICAL_GRID_SPACING = ${CHART_GRID_VERTICAL_SPACING};
      var MOVING_VERTICAL_GRID_DASH_PATTERN = '${CHART_GRID_DASH_PATTERN}';
      var AXIS_DIVIDER_STROKE_WIDTH = ${CHART_AXIS_DIVIDER_STROKE_WIDTH};
      var manualPriceScaleRangeActive = false;
      var verticalPricePanGestureActive = false;
      var vertPanGlideActive = false;
      var manualVerticalAutoScaleDisabled = false;
      // Set by the gesture layer; lets module-level resets (auto-scale toggle,
      // series replacement, manual-range clears) stop an in-flight kinetic
      // vertical glide.
      var stopVerticalPanGlideHook = null;
      var chartScaleGestureActive = false;
      var verticalScrollingLocked = false;
      var chartAutoScaleEnabled = false;
      // Temporary auto-scale hold active while the user presses and holds on an
      // open trade line to stop vertical chart movement and drag SL/TP. Always
      // resets to false on release so auto-scale returns OFF and vertical chart
      // movement resumes immediately.
      var openPositionHoldAutoScaleActive = false;
      var activeOpenPositionHold = null;
      var pendingOpenPositionHold = null;
      var suppressedHoldStopRole = null;
      var OPEN_POSITION_HOLD_DELAY_MS = 220;
      var OPEN_POSITION_HOLD_MOVE_CANCEL_PX = 10;
      var OPEN_POSITION_HOLD_DRAG_THRESHOLD_PX = 6;
      var manualVerticalPanRangeActive = false;
      var manualVerticalPanLockedRange = null;
      var manualPriceScaleReferenceSpan = null;
      var manualVerticalPanPreserveUntil = 0;
      var freshSeriesVerticalCenterRaf = 0;
      var freshSeriesVerticalCenterActive = false;
      var freshSeriesCenteredPriceRange = null;
      var overlayVisibleCandleScaleRecoveryRaf = 0;
      var MANUAL_VERTICAL_PAN_PRESERVE_MS = 900;
      var chartTouchInteractionSuspendDepth = 0;
      var lastPostedChartTouchActive = false;
      var lastRealPointerEventAt = 0;
      var isChartPointerLockStrandedHook = null;
      var OVERLAY_LABEL_LINE_HEIGHT = 14;
      var OVERLAY_LABEL_HEIGHT = 18;
      var OVERLAY_LABEL_GAP = 4;
      var OVERLAY_LABEL_LINE_GAP = 2;
      var OVERLAY_POSITION_BOX_HEIGHT = 18;
      var OVERLAY_ANCHORED_LABEL_LEFT = 6;
      var OVERLAY_ANCHORED_LABEL_LANE_WIDTH = 190;
      var OVERLAY_ANCHORED_LABEL_RIGHT_PADDING = 16;
      var OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT = 6;
      var OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO = 0;
      var MARKET_PRICE_SCALE_EXTENSION_HEIGHT = 1;
      var MARKET_PRICE_SCALE_BADGE_HEIGHT = 22;
      var MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT = 18;
      var MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT = 14;
      var MARKET_LIVE_PRICE_BADGE_HEIGHT =
        MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT + MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT;
      var MARKET_PRICE_SCALE_BADGE_MIN_WIDTH = 56;
      var MARKET_PRICE_SCALE_BADGE_PADDING_X = 4;
      var MARKET_PRICE_SCALE_BADGE_GAP = 1;
      var MARKET_PRICE_BADGE_RECOVERY_BUFFER_RATIO = 0.035;
      var RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT = ${CHART_PRICE_SCALE_LABEL_HEIGHT};
      var RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE = ${CHART_PRICE_SCALE_LABEL_FONT_SIZE};
      var RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT = '${CHART_PRICE_SCALE_LABEL_FONT_WEIGHT}';
      var RIGHT_PRICE_SCALE_FALLBACK_LABEL_OPACITY = '1';
      var RIGHT_PRICE_SCALE_FALLBACK_DARK_LABEL_COLOR = '#E2E8F0';
      var RIGHT_PRICE_SCALE_FALLBACK_LIGHT_LABEL_COLOR = '#0F172A';
      var RIGHT_PRICE_SCALE_FALLBACK_MIN_LABELS = 7;
      var RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS = 30;
      var GESTURE_RIGHT_PRICE_SCALE_REFRESH_INTERVAL_MS = 16;
      var MT5_PRICE_SCALE_OCTAVES_PER_PLOT = ${MT5_PRICE_SCALE_OCTAVES_PER_PLOT};
      var MT5_PRICE_SCALE_BOUND_OCTAVES = ${MT5_PRICE_SCALE_BOUND_OCTAVES};
      var MT5_PRICE_SCALE_MAX_DRAG_OCTAVES = ${MT5_PRICE_SCALE_MAX_DRAG_OCTAVES};
      var MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS = ${MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS};
      ${MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS}
      // Keep the normal price scale at the requested dense 30px cadence.
      // Dragging the right axis still zooms down to one configured symbol
      // precision unit between adjacent rows (for example 4000.01, 4000.02).
      var RIGHT_PRICE_SCALE_FALLBACK_TARGET_LABEL_GAP_PX = 30;
      var RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS = [1, 2, 2.5, 5, 10];
      var RIGHT_PRICE_SCALE_CANVAS_LABEL_MIN_CLUSTERS = 2;
      var RIGHT_PRICE_SCALE_CANVAS_LABEL_MIN_FOREGROUND_PIXELS = 24;
      var CHART_DEBUG_LOGS = false;
      var PRICE_SCALE_HEALTH_SPAN_MULTIPLE = 30;
      var PRICE_SCALE_CANDLE_COMPRESSION_SPAN_MULTIPLE = 6;
      var PRICE_SCALE_HEALTH_MIN_DATA_OVERLAP_RATIO = 0.2;
      var PRICE_SCALE_HEALTH_MIN_VISIBLE_PIXEL_SPAN = 28;
      var PRICE_SCALE_HEALTH_MIN_VISIBLE_PIXEL_RATIO = 0.16;
      var PRICE_SCALE_ROBUST_CLUSTER_MIN_BARS = 4;
      var PRICE_SCALE_ROBUST_CLUSTER_KEEP_RATIO = 0.55;
      var PRICE_SCALE_ROBUST_CLUSTER_RELATIVE_TOLERANCE = 0.006;
      var PRICE_SCALE_ROBUST_CLUSTER_SPAN_MULTIPLE = 5;
      var PRICE_SCALE_ROBUST_MARKET_CLUSTER_MIN_BARS = 1;
      var PRICE_SCALE_ROBUST_MARKET_CLUSTER_RELATIVE_TOLERANCE = 0.006;
      var PRICE_SCALE_ROBUST_MARKET_CLUSTER_SPAN_MULTIPLE = 3;
      var PRICE_SCALE_ROBUST_TRIM_MIN_VALUES = 12;
      var PRICE_SCALE_ROBUST_TRIM_RATIO = 0.08;
      var PRICE_SCALE_ROBUST_TRIM_SPAN_MULTIPLE = 5;
      var FRESH_SERIES_VERTICAL_CENTER_PADDING_RATIO = 0.04;
      var FRESH_SERIES_ANCHOR_EDGE_MARGIN_RATIO = 0.12;
      var RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS = 6;
      var ACTIVE_SCROLL_PRICE_SCALE_CHECK_INTERVAL_MS = 48;
      var ACTIVE_SCROLL_PRICE_SCALE_SPAN_MULTIPLE = 8;
      var ACTIVE_SCROLL_PRICE_SCALE_GESTURE_GRACE_MS = 160;
      var HISTORY_PAGINATION_MIN_LEFT_BARS = 50;
      var HISTORY_PAGINATION_MAX_LEFT_BARS = 500;
      var HISTORY_PAGINATION_VIEWPORT_MULTIPLIER = 3;
      var HISTORY_PAGINATION_DEBOUNCE_MS = 800;

      function chartDebugLog() {
        if (!CHART_DEBUG_LOGS || typeof console === 'undefined' || typeof console.log !== 'function') {
          return;
        }
        try {
          console.log.apply(console, arguments);
        } catch (_e) {}
      }

      function getRightPriceScaleApi() {
        return chart && typeof chart.priceScale === 'function'
          ? chart.priceScale('right')
          : null;
      }

      var _framePrimaryPaneMetricsCache = null;

      function beginFramePrimaryPaneMetricsCache() {
        _framePrimaryPaneMetricsCache = null;
        _framePrimaryPaneMetricsCache = resolvePrimaryPaneMetrics();
        return _framePrimaryPaneMetricsCache;
      }

      function endFramePrimaryPaneMetricsCache() {
        _framePrimaryPaneMetricsCache = null;
      }

      function resolvePrimaryPaneMetrics() {
        if (_framePrimaryPaneMetricsCache) {
          return _framePrimaryPaneMetricsCache;
        }
        var chartElement = document.getElementById('chart');
        var paneSize = chart && typeof chart.paneSize === 'function' ? chart.paneSize(0) : null;
        var timeScaleApi =
          chart && typeof chart.timeScale === 'function'
            ? chart.timeScale()
            : null;
        var rightPriceScaleApi = getRightPriceScaleApi();
        var leftPriceScaleApi =
          chart && typeof chart.priceScale === 'function'
            ? chart.priceScale('left')
            : null;
        var rightAxisWidth =
          rightPriceScaleApi && typeof rightPriceScaleApi.width === 'function'
            ? rightPriceScaleApi.width()
            : 0;
        var leftAxisWidth =
          leftPriceScaleApi && typeof leftPriceScaleApi.width === 'function'
            ? leftPriceScaleApi.width()
            : 0;
        var timeScaleHeight =
          timeScaleApi && typeof timeScaleApi.height === 'function'
            ? timeScaleApi.height()
            : 0;
        // Prefer the cached host viewport dimensions (updated on init/resize) before touching
        // chartElement.clientWidth/clientHeight so per-frame draw() repositioning never triggers
        // a forced synchronous DOM layout recalculation inside WebKit on iPhone.
        var cachedHostWidth =
          typeof lastHostViewportSize !== 'undefined' && lastHostViewportSize && lastHostViewportSize.width > 0
            ? lastHostViewportSize.width
            : 0;
        var cachedHostHeight =
          typeof lastHostViewportSize !== 'undefined' && lastHostViewportSize && lastHostViewportSize.height > 0
            ? lastHostViewportSize.height
            : 0;
        var resolvedElementWidth =
          cachedHostWidth > 0
            ? cachedHostWidth
            : (chartElement && chartElement.clientWidth ? chartElement.clientWidth : 0);
        var resolvedElementHeight =
          cachedHostHeight > 0
            ? cachedHostHeight
            : (chartElement && chartElement.clientHeight ? chartElement.clientHeight : 0);
        var paneWidth =
          paneSize && typeof paneSize.width === 'number' && isFinite(paneSize.width) && paneSize.width > 0
            ? paneSize.width
            : Math.max(
                0,
                resolvedElementWidth - leftAxisWidth - rightAxisWidth
              );
        var paneHeight =
          paneSize && typeof paneSize.height === 'number' && isFinite(paneSize.height) && paneSize.height > 0
            ? paneSize.height
            : Math.max(
                0,
                resolvedElementHeight - timeScaleHeight
              );
        var priceScaleOptions =
          rightPriceScaleApi && typeof rightPriceScaleApi.options === 'function'
            ? rightPriceScaleApi.options()
            : null;
        var scaleMargins = priceScaleOptions && priceScaleOptions.scaleMargins
          ? priceScaleOptions.scaleMargins
          : null;
        var topMargin = scaleMargins && typeof scaleMargins.top === 'number' && isFinite(scaleMargins.top)
          ? Math.max(0, Math.min(0.95, scaleMargins.top))
          : 0;
        var bottomMargin = scaleMargins && typeof scaleMargins.bottom === 'number' && isFinite(scaleMargins.bottom)
          ? Math.max(0, Math.min(0.95, scaleMargins.bottom))
          : 0;
        var plotTop = Math.max(0, Math.round(paneHeight * topMargin));
        var plotBottom = Math.max(plotTop + 1, Math.round(paneHeight * (1 - bottomMargin)));

        return {
          chartWidth: resolvedElementWidth > 0 ? resolvedElementWidth : leftAxisWidth + paneWidth + rightAxisWidth,
          chartHeight: resolvedElementHeight > 0 ? resolvedElementHeight : paneHeight + timeScaleHeight,
          leftAxisWidth: leftAxisWidth,
          rightAxisWidth: rightAxisWidth,
          paneWidth: paneWidth,
          paneHeight: paneHeight,
          plotTop: plotTop,
          plotHeight: Math.max(0, plotBottom - plotTop),
        };
      }

      // The right price-scale labels fill the FULL pane height (candles plus
      // the move/volume overlay region at the bottom), not just the candle
      // plot area (top ~66%). The primary metrics reserve the bottom 0.34 as
      // scaleMargin for the move bars, which would stop the symbol price labels
      // partway down and let the native scale leak a second, mismatched column.
      // Overriding plotTop/plotHeight to the whole pane makes the fallback emit
      // one continuous symbol price scale top-to-bottom.
      function resolveFallbackPlotMetrics() {
        var metrics = resolvePrimaryPaneMetrics();
        var fullHeight = Math.max(0, Math.round(metrics.paneHeight || metrics.plotHeight || 0));
        return Object.assign({}, metrics, {
          plotTop: 0,
          plotHeight: fullHeight,
        });
      }

      function resolveChartElementSize() {
        var chartElement = document.getElementById('chart');
        if (!chartElement) {
          return { width: 0, height: 0 };
        }
        var rect = null;
        try {
          rect = typeof chartElement.getBoundingClientRect === 'function'
            ? chartElement.getBoundingClientRect()
            : null;
        } catch (_e) {}
        var width = Math.round(
          chartElement.clientWidth ||
          (rect && typeof rect.width === 'number' ? rect.width : 0)
        );
        var height = Math.round(
          chartElement.clientHeight ||
          (rect && typeof rect.height === 'number' ? rect.height : 0)
        );
        return {
          width: isFinite(width) && width > 0 ? width : 0,
          height: isFinite(height) && height > 0 ? height : 0,
        };
      }

      function resolveChartAxisBackgroundColor(opts, fallbackColor) {
        try {
          var customColors = opts && opts.customColors ? opts.customColors : null;
          if (customColors && typeof customColors.axisBackground === 'string' && customColors.axisBackground.length > 0) {
            return customColors.axisBackground;
          }
        } catch (_e) {}
        return fallbackColor || '#FFFFFF';
      }

      function clearChartPaneBackgroundLayer() {
        if (chartPaneBackgroundLayer && chartPaneBackgroundLayer.parentNode) {
          try { chartPaneBackgroundLayer.parentNode.removeChild(chartPaneBackgroundLayer); } catch (_removeErr) {}
        }
        chartPaneBackgroundLayer = null;
      }

      function promoteChartDomAbovePaneBackground(chartElement) {
        try {
          if (!chartElement || !chartElement.children) {
            return;
          }
          for (var i = 0; i < chartElement.children.length; i += 1) {
            var child = chartElement.children[i];
            if (!child || child === chartPaneBackgroundLayer || child === rightPriceScaleFallbackLayer) {
              continue;
            }
            if (child.style) {
              if (!child.style.position || child.style.position === 'static') {
                child.style.position = 'relative';
              }
              child.style.zIndex = '1';
            }
          }
        } catch (_e) {}
      }

      function ensureChartPaneBackgroundLayer() {
        var chartElement = document.getElementById('chart');
        if (!chartElement) {
          return null;
        }
        if (chartPaneBackgroundLayer && chartPaneBackgroundLayer.parentNode === chartElement) {
          promoteChartDomAbovePaneBackground(chartElement);
          return chartPaneBackgroundLayer;
        }
        chartPaneBackgroundLayer = document.createElement('div');
        chartPaneBackgroundLayer.className = 'rtx5-chart-pane-background';
        chartPaneBackgroundLayer.setAttribute('aria-hidden', 'true');
        chartElement.style.position = 'relative';
        chartElement.insertBefore(chartPaneBackgroundLayer, chartElement.firstChild);
        promoteChartDomAbovePaneBackground(chartElement);
        return chartPaneBackgroundLayer;
      }

      function updateChartPaneBackgroundLayer() {
        try {
          // GitHub's chart layering keeps #chart transparent so the moving
          // grid SVG behind it can show through the Lightweight Charts canvas.
          // Clearing this older pane layer prevents it from covering the grid
          // and the right-axis trade price boxes.
          clearChartPaneBackgroundLayer();
          return false;
        } catch (_e) {
          return false;
        }
      }

      function applyRightPriceScaleLayoutOptions() {
        var layoutOptions = {
          visible: true,
          entireTextOnly: false,
          minimumWidth: ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH},
          scaleMargins: resolvePrimaryPriceScaleMargins(shouldUseMoveBarsPane()),
        };
        var priceScaleApi = getRightPriceScaleApi();
        try {
          if (chart && typeof chart.applyOptions === 'function') {
            chart.applyOptions({ rightPriceScale: layoutOptions });
          }
        } catch (_chartOptionsErr) {}
        try {
          if (priceScaleApi && typeof priceScaleApi.applyOptions === 'function') {
            priceScaleApi.applyOptions(layoutOptions);
          }
        } catch (_scaleOptionsErr) {}
        updateChartPaneBackgroundLayer();
      }

      function isCustomRightPriceScaleOverlayNode(node) {
        try {
          if (!node) {
            return false;
          }
          if (
            (_overlayLabelLayer && typeof _overlayLabelLayer.contains === 'function' && _overlayLabelLayer.contains(node)) ||
            (rightPriceScaleFallbackLayer && typeof rightPriceScaleFallbackLayer.contains === 'function' && rightPriceScaleFallbackLayer.contains(node))
          ) {
            return true;
          }
          if (typeof node.closest !== 'function') {
            return false;
          }
          return Boolean(
            node.closest('.rtx5-overlay-label-layer') ||
            node.closest('.rtx5-position-price-scale-box') ||
            node.closest('.rtx5-market-price-scale-extension') ||
            node.closest('.rtx5-market-price-scale-badge') ||
            node.closest('.rtx5-right-price-scale-fallback')
          );
        } catch (_e) {
          return false;
        }
      }

      function getRightPriceScaleNativeDomLabelStatus(metrics) {
        var emptyStatus = {
          labelCount: 0,
          collapsedCount: 0,
          healthyCount: 0,
        };
        try {
          var chartElement = document.getElementById('chart');
          if (!chartElement || typeof chartElement.querySelectorAll !== 'function') {
            return emptyStatus;
          }
          var chartRect = typeof chartElement.getBoundingClientRect === 'function'
            ? chartElement.getBoundingClientRect()
            : null;
          if (!chartRect || !(chartRect.width > 0) || !(chartRect.height > 0)) {
            return emptyStatus;
          }
          var axisLeft = chartRect.left + Math.round((metrics.leftAxisWidth || 0) + (metrics.paneWidth || 0));
          var axisRight = Math.min(
            chartRect.right,
            axisLeft + Math.max(0, Math.round(metrics.rightAxisWidth || 0))
          );
          var plotTop = chartRect.top + Math.max(0, Math.round(metrics.plotTop || 0));
          var plotBottom = plotTop + Math.max(0, Math.round(metrics.plotHeight || metrics.paneHeight || 0));
          var nodes = chartElement.querySelectorAll('span, div');
          var labelCount = 0;
          var collapsedCount = 0;
          var healthyCount = 0;
          for (var i = 0; i < nodes.length; i += 1) {
            var node = nodes[i];
            if (node === chartElement || isCustomRightPriceScaleOverlayNode(node)) {
              continue;
            }
            var text = node && typeof node.textContent === 'string' ? node.textContent.trim() : '';
            if (!/^[\\u2212-]?\\d+(?:\\.\\d+)?$/.test(text) && !/^[\\u2212-]?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?$/.test(text)) {
              continue;
            }
            var rect = typeof node.getBoundingClientRect === 'function'
              ? node.getBoundingClientRect()
              : null;
            if (!rect || rect.right < axisLeft - 3 || rect.left > axisRight + 3) {
              continue;
            }
            labelCount += 1;
            if (
              rect.width < 1 ||
              rect.height < 1 ||
              rect.bottom <= plotTop + 2 ||
              rect.top >= plotBottom - 2 ||
              rect.bottom <= chartRect.top + 2 ||
              rect.top <= chartRect.top + 2
            ) {
              collapsedCount += 1;
            } else {
              healthyCount += 1;
            }
          }
          return {
            labelCount: labelCount,
            collapsedCount: collapsedCount,
            healthyCount: healthyCount,
          };
        } catch (_e) {
          return emptyStatus;
        }
      }

      function hasCollapsedRightPriceScaleDomLabels(metrics) {
        var nativeLabelStatus = getRightPriceScaleNativeDomLabelStatus(metrics);
        return nativeLabelStatus.labelCount >= 2 &&
          nativeLabelStatus.healthyCount === 0 &&
          nativeLabelStatus.collapsedCount >= nativeLabelStatus.labelCount;
      }

      function isRightPriceScaleNativeDomLabelStatusHealthy(nativeLabelStatus) {
        return Boolean(
          nativeLabelStatus &&
          nativeLabelStatus.healthyCount >= 2 &&
          nativeLabelStatus.healthyCount >= Math.min(nativeLabelStatus.labelCount, 2)
        );
      }

      function parseCanvasRgbColor(color) {
        if (typeof color !== 'string' || color.length === 0) {
          return null;
        }
        var normalized = color.toLowerCase().split(' ').join('');
        try {
          if (normalized.charAt(0) === '#') {
            var hex = normalized.slice(1);
            if (hex.length === 3) {
              hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
            }
            if (hex.length !== 6) {
              return null;
            }
            var r = parseInt(hex.slice(0, 2), 16);
            var g = parseInt(hex.slice(2, 4), 16);
            var b = parseInt(hex.slice(4, 6), 16);
            return isFinite(r) && isFinite(g) && isFinite(b) ? { r: r, g: g, b: b } : null;
          }
          var rgbMatch = normalized.match(/^rgba?\\((\\d+),(\\d+),(\\d+)(?:,[^)]+)?\\)$/);
          if (rgbMatch) {
            return {
              r: Math.max(0, Math.min(255, Number(rgbMatch[1]))),
              g: Math.max(0, Math.min(255, Number(rgbMatch[2]))),
              b: Math.max(0, Math.min(255, Number(rgbMatch[3]))),
            };
          }
        } catch (_e) {}
        return null;
      }

      function getCanvasPerceivedBrightness(rgb) {
        if (!rgb) {
          return null;
        }
        return (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000;
      }

      function resolveReadableRightPriceScaleFallbackTextColor(textColor) {
        var axisBrightness = getCanvasPerceivedBrightness(
          parseCanvasRgbColor(lastChartAxisBackgroundColor || lastChartBackgroundColor || '#FFFFFF')
        );
        var textBrightness = getCanvasPerceivedBrightness(parseCanvasRgbColor(textColor));
        if (
          axisBrightness !== null &&
          axisBrightness < 80 &&
          (textBrightness === null || textBrightness < 190)
        ) {
          return RIGHT_PRICE_SCALE_FALLBACK_DARK_LABEL_COLOR;
        }
        if (
          axisBrightness !== null &&
          axisBrightness > 175 &&
          (textBrightness === null || textBrightness > 110)
        ) {
          return RIGHT_PRICE_SCALE_FALLBACK_LIGHT_LABEL_COLOR;
        }
        return textColor;
      }

      function getCanvasColorDistance(left, right) {
        if (!left || !right) {
          return Number.POSITIVE_INFINITY;
        }
        var dr = left.r - right.r;
        var dg = left.g - right.g;
        var db = left.b - right.b;
        return Math.sqrt(dr * dr + dg * dg + db * db);
      }

      function getCanvasColorLuma(color) {
        if (!color) {
          return 0;
        }
        return color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
      }

      function isRightPriceScaleCanvasPixelForegroundLike(r, g, b, a, textRgb, backgroundRgb) {
        if (!(a > 20)) {
          return false;
        }
        var pixelRgb = { r: r, g: g, b: b };
        if (backgroundRgb && getCanvasColorDistance(pixelRgb, backgroundRgb) < 30) {
          return false;
        }
        if (textRgb && getCanvasColorDistance(pixelRgb, textRgb) < 145) {
          return true;
        }
        var pixelLuma = getCanvasColorLuma(pixelRgb);
        if (backgroundRgb) {
          return Math.abs(pixelLuma - getCanvasColorLuma(backgroundRgb)) > 45;
        }
        return pixelLuma < 115 || pixelLuma > 170;
      }

      function getRightPriceScaleNativeCanvasLabelStatus(metrics) {
        var emptyStatus = {
          sampled: false,
          canvasCount: 0,
          foregroundPixelCount: 0,
          clusterCount: 0,
          healthy: false,
        };
        try {
          var resolvedMetrics = metrics || resolvePrimaryPaneMetrics();
          var chartElement = document.getElementById('chart');
          if (!chartElement || typeof chartElement.querySelectorAll !== 'function' || !resolvedMetrics) {
            return emptyStatus;
          }
          var chartRect = typeof chartElement.getBoundingClientRect === 'function'
            ? chartElement.getBoundingClientRect()
            : null;
          if (!chartRect || !(chartRect.width > 0) || !(chartRect.height > 0)) {
            return emptyStatus;
          }
          var axisWidth = Math.max(0, Math.round(resolvedMetrics.rightAxisWidth || 0));
          var axisLeft = chartRect.left + Math.round((resolvedMetrics.leftAxisWidth || 0) + (resolvedMetrics.paneWidth || 0));
          var axisRight = Math.min(chartRect.right, axisLeft + axisWidth);
          var plotTop = chartRect.top + Math.max(0, Math.round(resolvedMetrics.plotTop || 0));
          var plotBottom = Math.min(
            chartRect.bottom,
            plotTop + Math.max(0, Math.round(resolvedMetrics.plotHeight || resolvedMetrics.paneHeight || 0))
          );
          if (!(axisWidth > 0) || !(axisRight - axisLeft > 8) || !(plotBottom - plotTop > 16)) {
            return emptyStatus;
          }

          var canvases = chartElement.querySelectorAll('canvas');
          var textRgb = parseCanvasRgbColor(resolveRightPriceScaleFallbackTextColor());
          var backgroundRgb = parseCanvasRgbColor(lastChartAxisBackgroundColor || lastChartBackgroundColor || '#FFFFFF');
          var sampled = false;
          var canvasCount = 0;
          var totalForegroundPixelCount = 0;
          var bestClusterCount = 0;

          for (var canvasIndex = 0; canvasIndex < canvases.length; canvasIndex += 1) {
            var canvas = canvases[canvasIndex];
            if (!canvas || isCustomRightPriceScaleOverlayNode(canvas)) {
              continue;
            }
            var canvasRect = typeof canvas.getBoundingClientRect === 'function'
              ? canvas.getBoundingClientRect()
              : null;
            if (!canvasRect || !(canvasRect.width > 0) || !(canvasRect.height > 0)) {
              continue;
            }
            var cssLeft = Math.max(axisLeft, canvasRect.left);
            var cssRight = Math.min(axisRight, canvasRect.right);
            var cssTop = Math.max(plotTop, canvasRect.top);
            var cssBottom = Math.min(plotBottom, canvasRect.bottom);
            if (!(cssRight - cssLeft > 8) || !(cssBottom - cssTop > 16)) {
              continue;
            }
            var scaleX = canvas.width / canvasRect.width;
            var scaleY = canvas.height / canvasRect.height;
            if (!(scaleX > 0) || !(scaleY > 0)) {
              continue;
            }
            var sampleX = Math.max(0, Math.floor((cssLeft - canvasRect.left) * scaleX));
            var sampleY = Math.max(0, Math.floor((cssTop - canvasRect.top) * scaleY));
            var sampleW = Math.min(canvas.width - sampleX, Math.ceil((cssRight - cssLeft) * scaleX));
            var sampleH = Math.min(canvas.height - sampleY, Math.ceil((cssBottom - cssTop) * scaleY));
            if (!(sampleW > 8) || !(sampleH > 16)) {
              continue;
            }
            var context = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
            if (!context || typeof context.getImageData !== 'function') {
              continue;
            }
            var imageData = null;
            try {
              imageData = context.getImageData(sampleX, sampleY, sampleW, sampleH);
            } catch (_imageErr) {
              continue;
            }
            if (!imageData || !imageData.data) {
              continue;
            }

            sampled = true;
            canvasCount += 1;
            var data = imageData.data;
            var step = Math.max(1, Math.floor(Math.max(sampleW, sampleH) / 700));
            var minRowForegroundPixels = Math.max(2, Math.floor(sampleW / (step * 22)));
            var minClusterRows = 2;
            var minClusterWidth = Math.max(5, Math.floor(sampleW * 0.08));
            var maxClusterWidth = Math.max(minClusterWidth + 1, Math.floor(sampleW * 0.94));
            var foregroundPixelCount = 0;
            var clusterCount = 0;
            var clusterRows = 0;
            var clusterMinCol = sampleW;
            var clusterMaxCol = 0;
            var clusterMaxRowCount = 0;
            var finishCluster = function() {
              if (clusterRows > 0) {
                var clusterWidth = clusterMaxCol - clusterMinCol + 1;
                if (
                  clusterRows >= minClusterRows &&
                  clusterWidth >= minClusterWidth &&
                  clusterWidth <= maxClusterWidth &&
                  clusterMaxRowCount >= minRowForegroundPixels
                ) {
                  clusterCount += 1;
                }
              }
              clusterRows = 0;
              clusterMinCol = sampleW;
              clusterMaxCol = 0;
              clusterMaxRowCount = 0;
            };

            for (var y = 0; y < sampleH; y += step) {
              var rowForegroundCount = 0;
              var rowMinCol = sampleW;
              var rowMaxCol = 0;
              for (var x = 0; x < sampleW; x += step) {
                var pixelIndex = ((y * sampleW) + x) * 4;
                if (
                  isRightPriceScaleCanvasPixelForegroundLike(
                    data[pixelIndex],
                    data[pixelIndex + 1],
                    data[pixelIndex + 2],
                    data[pixelIndex + 3],
                    textRgb,
                    backgroundRgb
                  )
                ) {
                  rowForegroundCount += 1;
                  foregroundPixelCount += 1;
                  if (x < rowMinCol) rowMinCol = x;
                  if (x > rowMaxCol) rowMaxCol = x;
                }
              }
              if (rowForegroundCount >= minRowForegroundPixels) {
                clusterRows += 1;
                clusterMinCol = Math.min(clusterMinCol, rowMinCol);
                clusterMaxCol = Math.max(clusterMaxCol, rowMaxCol);
                clusterMaxRowCount = Math.max(clusterMaxRowCount, rowForegroundCount);
              } else {
                finishCluster();
              }
            }
            finishCluster();

            totalForegroundPixelCount += foregroundPixelCount;
            bestClusterCount = Math.max(bestClusterCount, clusterCount);
            if (
              clusterCount >= RIGHT_PRICE_SCALE_CANVAS_LABEL_MIN_CLUSTERS &&
              foregroundPixelCount >= RIGHT_PRICE_SCALE_CANVAS_LABEL_MIN_FOREGROUND_PIXELS
            ) {
              return {
                sampled: true,
                canvasCount: canvasCount,
                foregroundPixelCount: totalForegroundPixelCount,
                clusterCount: clusterCount,
                healthy: true,
              };
            }
          }

          return {
            sampled: sampled,
            canvasCount: canvasCount,
            foregroundPixelCount: totalForegroundPixelCount,
            clusterCount: bestClusterCount,
            healthy: false,
          };
        } catch (_e) {
          return emptyStatus;
        }
      }

      function isRightPriceScaleNativeCanvasLabelStatusHealthy(nativeCanvasStatus) {
        return Boolean(
          nativeCanvasStatus &&
          nativeCanvasStatus.sampled === true &&
          nativeCanvasStatus.healthy === true &&
          nativeCanvasStatus.clusterCount >= RIGHT_PRICE_SCALE_CANVAS_LABEL_MIN_CLUSTERS &&
          nativeCanvasStatus.foregroundPixelCount >= RIGHT_PRICE_SCALE_CANVAS_LABEL_MIN_FOREGROUND_PIXELS
        );
      }

      function hasHealthyRightPriceScaleNativeCanvasLabels(metrics) {
        var nativeCanvasStatus = getRightPriceScaleNativeCanvasLabelStatus(metrics || resolvePrimaryPaneMetrics());
        return isRightPriceScaleNativeCanvasLabelStatusHealthy(nativeCanvasStatus);
      }

      function getRightPriceScaleNativeLabelHealth(metrics) {
        var resolvedMetrics = metrics || resolvePrimaryPaneMetrics();
        var nativeLabelStatus = getRightPriceScaleNativeDomLabelStatus(resolvedMetrics);
        if (isRightPriceScaleNativeDomLabelStatusHealthy(nativeLabelStatus)) {
          return {
            healthy: true,
            source: 'dom',
            domStatus: nativeLabelStatus,
            canvasStatus: null,
          };
        }
        var nativeCanvasStatus = getRightPriceScaleNativeCanvasLabelStatus(resolvedMetrics);
        if (isRightPriceScaleNativeCanvasLabelStatusHealthy(nativeCanvasStatus)) {
          return {
            healthy: true,
            source: 'canvas',
            domStatus: nativeLabelStatus,
            canvasStatus: nativeCanvasStatus,
          };
        }
        return {
          healthy: false,
          source: 'missing',
          domStatus: nativeLabelStatus,
          canvasStatus: nativeCanvasStatus,
        };
      }

      function hasHealthyRightPriceScaleNativeDomLabels(metrics) {
        var nativeLabelStatus = getRightPriceScaleNativeDomLabelStatus(metrics || resolvePrimaryPaneMetrics());
        return isRightPriceScaleNativeDomLabelStatusHealthy(nativeLabelStatus);
      }

      function hasHealthyRightPriceScaleNativeLabels(metrics) {
        return getRightPriceScaleNativeLabelHealth(metrics || resolvePrimaryPaneMetrics()).healthy === true;
      }

      function isRightPriceScaleLayoutHealthy() {
        if (!chart) {
          return false;
        }
        var metrics = resolvePrimaryPaneMetrics();
        if (
          !metrics ||
          !(metrics.chartWidth > 0) ||
          !(metrics.chartHeight > 0) ||
          !(metrics.paneWidth > 0) ||
          !(metrics.paneHeight > 0) ||
          metrics.rightAxisWidth < ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH} - 2
        ) {
          return false;
        }
        if (metrics.leftAxisWidth + metrics.paneWidth + metrics.rightAxisWidth > metrics.chartWidth + 2) {
          return false;
        }
        var priceScaleApi = getRightPriceScaleApi();
        var priceScaleOptions =
          priceScaleApi && typeof priceScaleApi.options === 'function'
            ? priceScaleApi.options()
            : null;
        if (priceScaleOptions && priceScaleOptions.visible === false) {
          return false;
        }
        if (priceScaleOptions && priceScaleOptions.entireTextOnly === true) {
          return false;
        }
        return true;
      }

      function clearRightPriceScaleFallbackLabels() {
        if (!rightPriceScaleFallbackLayer) {
          return;
        }
        try { rightPriceScaleFallbackLayer.style.display = 'none'; } catch (_styleErr) {}
        while (rightPriceScaleFallbackLayer.firstChild) {
          rightPriceScaleFallbackLayer.removeChild(rightPriceScaleFallbackLayer.firstChild);
        }
        rightPriceScaleFallbackBackgroundNode = null;
        rightPriceScaleFallbackLabelNodes = [];
        _lastSyncedRightScaleCoordRangeKey = '';
      }

      function clearRightPriceScaleFallbackLayer() {
        if (rightPriceScaleFallbackRaf) {
          try { cancelAnimationFrame(rightPriceScaleFallbackRaf); } catch (_e) {}
          rightPriceScaleFallbackRaf = 0;
        }
        if (rightPriceScaleFallbackLayer && rightPriceScaleFallbackLayer.parentNode) {
          try { rightPriceScaleFallbackLayer.parentNode.removeChild(rightPriceScaleFallbackLayer); } catch (_removeErr) {}
        }
        rightPriceScaleFallbackLayer = null;
        rightPriceScaleFallbackBackgroundNode = null;
        rightPriceScaleFallbackLabelNodes = [];
        syntheticRightPriceScaleFallbackRange = null;
        _lastSyncedRightScaleCoordRangeKey = '';
      }

      function ensureRightPriceScaleFallbackLayer() {
        var chartElement = document.getElementById('chart');
        if (!chartElement) {
          return null;
        }
        if (rightPriceScaleFallbackLayer && rightPriceScaleFallbackLayer.parentNode === chartElement) {
          return rightPriceScaleFallbackLayer;
        }
        rightPriceScaleFallbackLayer = document.createElement('div');
        rightPriceScaleFallbackLayer.className = 'rtx5-right-price-scale-fallback';
        rightPriceScaleFallbackLayer.setAttribute('aria-hidden', 'true');
        chartElement.style.position = 'relative';
        chartElement.appendChild(rightPriceScaleFallbackLayer);
        return rightPriceScaleFallbackLayer;
      }

      function resolveChartTextColor(opts) {
        try {
          var textColor = opts && opts.layout ? opts.layout.textColor : null;
          if (typeof textColor === 'string' && textColor.length > 0) {
            return textColor;
          }
        } catch (_e) {}
        return '#131722';
      }

      function resolveRightPriceScaleFallbackTextColor() {
        try {
          var options = chart && typeof chart.options === 'function' ? chart.options() : null;
          var textColor = options && options.layout ? options.layout.textColor : null;
          if (typeof textColor === 'string' && textColor.length > 0) {
            return resolveReadableRightPriceScaleFallbackTextColor(textColor);
          }
        } catch (_e) {}
        return resolveReadableRightPriceScaleFallbackTextColor(lastChartTextColor || '#131722');
      }

      function resolveRightPriceScaleFallbackFontFamily() {
        try {
          var options = chart && typeof chart.options === 'function' ? chart.options() : null;
          var fontFamily = options && options.layout ? options.layout.fontFamily : null;
          if (typeof fontFamily === 'string' && fontFamily.length > 0) {
            return fontFamily;
          }
        } catch (_e) {}
        return "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
      }

      function resolveRightPriceScaleCoordinateRange() {
        try {
          if (!series || typeof series.coordinateToPrice !== 'function') {
            return null;
          }
          var metrics = resolveFallbackPlotMetrics();
          if (!metrics || !(metrics.plotHeight > 0)) {
            return null;
          }
          var plotTop = Math.max(0, Math.round(metrics.plotTop || 0));
          var plotBottom = plotTop + Math.max(0, Math.round(metrics.plotHeight || 0));
          var topPrice = series.coordinateToPrice(plotTop + RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2);
          var bottomPrice = series.coordinateToPrice(plotBottom - RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2);
          if (typeof topPrice !== 'number' || !isFinite(topPrice) || typeof bottomPrice !== 'number' || !isFinite(bottomPrice)) {
            return null;
          }
          return normalizePriceRange({
            from: Math.min(topPrice, bottomPrice),
            to: Math.max(topPrice, bottomPrice),
          });
        } catch (_coordinateRangeErr) {}
        return null;
      }

      function resolveRightPriceScaleVisibleRange() {
        try {
          var priceScaleApi = getRightPriceScaleApi();
          var visibleRange =
            priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function'
              ? priceScaleApi.getVisibleRange()
              : null;
          if (isValidPriceRange(visibleRange)) {
            return normalizePriceRange(visibleRange);
          }
        } catch (_visibleRangeErr) {}
        return null;
      }

      function resolveRightPriceScaleFallbackRange() {
        if (isValidPriceRange(syntheticRightPriceScaleFallbackRange)) {
          return normalizePriceRange(syntheticRightPriceScaleFallbackRange);
        }
        // Prefer the COORDINATE range — it is the exact inverse of the
        // series.priceToCoordinate() mapping used to POSITION the labels, so the
        // generated label range always matches where labels actually land and
        // the axis fills top-to-bottom. getVisibleRange() is the scale's logical
        // range, which can report a NARROWER band than the rendered plot when a
        // wide bid/ask price line or autoscale margin stretches the view (e.g. a
        // stale 2+ point spread right after a symbol switch). Using it as the
        // primary source clustered the labels and left the reported blank band,
        // so it is now only a fallback when the coordinate range is unavailable.
        var coordinateRange = resolveRightPriceScaleCoordinateRange();
        if (isValidPriceRange(coordinateRange)) {
          return normalizePriceRange(coordinateRange);
        }
        var visibleScaleRange = resolveRightPriceScaleVisibleRange();
        if (isValidPriceRange(visibleScaleRange)) {
          return normalizePriceRange(visibleScaleRange);
        }
        var visibleDataRange = resolvePriceRangeFromVisibleData(true);
        if (isValidPriceRange(visibleDataRange)) {
          return normalizePriceRange(visibleDataRange);
        }
        return null;
      }

      function countRightPriceScaleFallbackDecimalPlaces(value) {
        if (typeof value !== 'number' || !isFinite(value)) {
          return 0;
        }
        var text = String(value).toLowerCase();
        var exponentIndex = text.indexOf('e');
        if (exponentIndex >= 0) {
          var mantissa = text.slice(0, exponentIndex);
          var exponent = Number(text.slice(exponentIndex + 1));
          var mantissaDecimalIndex = mantissa.indexOf('.');
          var mantissaDecimals = mantissaDecimalIndex >= 0 ? mantissa.length - mantissaDecimalIndex - 1 : 0;
          return Math.max(0, mantissaDecimals - (isFinite(exponent) ? exponent : 0));
        }
        var decimalIndex = text.indexOf('.');
        return decimalIndex >= 0 ? Math.max(0, text.length - decimalIndex - 1) : 0;
      }

      var rightPriceScaleFallbackDataDecimalsCache = { signature: '', value: 0 };
      function resolveRightPriceScaleFallbackDataDecimals() {
        if (!lastRawSeriesData || lastRawSeriesData.length === 0) {
          return 0;
        }
        // Memoize per data-state: this scan runs once per label otherwise, and
        // the price scale re-renders every frame. The signature changes whenever
        // the series grows or the latest bar updates, so it rescans exactly once
        // per real data change instead of ~30x per render.
        var lastBar = lastRawSeriesData[lastRawSeriesData.length - 1];
        var signature = lastRawSeriesData.length + '|' + (lastBar
          ? (lastBar.close + ',' + lastBar.high + ',' + lastBar.low + ',' + lastBar.open + ',' + lastBar.value)
          : 'none');
        if (rightPriceScaleFallbackDataDecimalsCache.signature === signature) {
          return rightPriceScaleFallbackDataDecimalsCache.value;
        }
        var maxDecimals = 0;
        var startIndex = Math.max(0, lastRawSeriesData.length - 260);
        for (var i = startIndex; i < lastRawSeriesData.length; i += 1) {
          var bar = lastRawSeriesData[i];
          if (!bar) {
            continue;
          }
          var candidates = [bar.open, bar.high, bar.low, bar.close, bar.value];
          for (var p = 0; p < candidates.length; p += 1) {
            maxDecimals = Math.max(maxDecimals, countRightPriceScaleFallbackDecimalPlaces(candidates[p]));
            if (maxDecimals >= 8) {
              rightPriceScaleFallbackDataDecimalsCache = { signature: signature, value: 8 };
              return 8;
            }
          }
        }
        var resolvedDataDecimals = Math.max(0, Math.min(8, maxDecimals));
        rightPriceScaleFallbackDataDecimalsCache = { signature: signature, value: resolvedDataDecimals };
        return resolvedDataDecimals;
      }

      function resolveRightPriceScaleFallbackConfiguredDecimals() {
        return typeof lastDisplayDecimals === 'number' && isFinite(lastDisplayDecimals) && lastDisplayDecimals >= 0
          ? Math.max(0, Math.min(10, Math.round(lastDisplayDecimals)))
          : null;
      }

      function resolveRightPriceScaleFallbackDecimals(minimumDecimals) {
        var configuredDecimals = resolveRightPriceScaleFallbackConfiguredDecimals();
        if (configuredDecimals !== null) {
          return configuredDecimals;
        }
        var safeMinimum =
          typeof minimumDecimals === 'number' && isFinite(minimumDecimals)
            ? Math.max(0, Math.min(8, Math.round(minimumDecimals)))
            : 0;
        // With no configured display metadata, preserve real backend precision.
        return Math.max(
          2,
          resolveRightPriceScaleFallbackDataDecimals(),
          safeMinimum
        );
      }

      function roundRightPriceScaleFallbackPrice(price, decimals) {
        if (typeof price !== 'number' || !isFinite(price)) {
          return NaN;
        }
        var safeDecimals =
          typeof decimals === 'number' && isFinite(decimals)
            ? Math.max(0, Math.min(8, Math.round(decimals)))
            : resolveRightPriceScaleFallbackDecimals();
        var factor = Math.pow(10, safeDecimals);
        return Math.round(price * factor) / factor;
      }

      function resolveRightPriceScaleFallbackLabelDecimals(rawStep) {
        if (typeof rawStep !== 'number' || !isFinite(rawStep) || rawStep <= 0) {
          return 2;
        }
        if (rawStep >= 0.01) {
          return 2;
        }
        var neededDecimals = Math.ceil(-Math.log(rawStep) / Math.LN10 - 1e-9);
        return Math.max(2, Math.min(8, neededDecimals));
      }

      function formatRightPriceScaleFallbackLabel(price, decimals) {
        var numeric = Number(price);
        if (!isFinite(numeric)) {
          return '--';
        }
        var brokerDecimals =
          typeof lastDisplayDecimals === 'number' && isFinite(lastDisplayDecimals) && lastDisplayDecimals >= 0
            ? Math.max(0, Math.min(10, Math.round(lastDisplayDecimals)))
            : 2;
        var resolvedDecimals =
          typeof decimals === 'number' && isFinite(decimals)
            ? Math.max(brokerDecimals, Math.min(8, Math.round(decimals)))
            : brokerDecimals;
        if (resolvedDecimals === brokerDecimals) {
          return formatChartBrokerPrice(numeric);
        }
        return numeric.toFixed(resolvedDecimals);
      }

      function resolveRightPriceScaleFallbackStepDecimals(step) {
        var configuredDecimals = resolveRightPriceScaleFallbackConfiguredDecimals();
        if (configuredDecimals !== null) {
          return configuredDecimals;
        }
        // Honor the backend data precision as a floor here too, so the per-tick
        // step rounding/formatting never drops decimals the backend provided.
        return Math.max(
          resolveRightPriceScaleFallbackDataDecimals(),
          countRightPriceScaleFallbackDecimalPlaces(step)
        );
      }

      function resolveRightPriceScaleFallbackLabelCount(metrics) {
        var plotHeight = metrics && typeof metrics.plotHeight === 'number' ? metrics.plotHeight : 0;
        var targetGap =
          RIGHT_PRICE_SCALE_FALLBACK_TARGET_LABEL_GAP_PX > 0
            ? RIGHT_PRICE_SCALE_FALLBACK_TARGET_LABEL_GAP_PX
            : 56;
        var estimated = Math.floor(plotHeight / targetGap) + 1;
        return Math.max(
          RIGHT_PRICE_SCALE_FALLBACK_MIN_LABELS,
          Math.min(RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS, estimated)
        );
      }

      function resolveRightPriceScaleFallbackAxisMetrics(metrics) {
        var chartWidth = Math.max(0, Math.round(metrics.chartWidth || 0));
        var reportedAxisWidth = Math.max(0, Math.round(metrics.rightAxisWidth || 0));
        var axisWidth = Math.max(reportedAxisWidth, ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH});
        axisWidth = Math.min(axisWidth, chartWidth);
        var axisLeft = reportedAxisWidth > 0
          ? Math.round((metrics.leftAxisWidth || 0) + (metrics.paneWidth || 0))
          : Math.max(0, chartWidth - axisWidth);
        if (chartWidth > 0 && axisLeft + axisWidth > chartWidth) {
          axisWidth = Math.max(0, chartWidth - axisLeft);
        }
        return {
          axisLeft: axisLeft,
          axisWidth: axisWidth,
          chartWidth: chartWidth,
        };
      }

      function resolveRightPriceScaleFallbackTargetLabelGap() {
        return RIGHT_PRICE_SCALE_FALLBACK_TARGET_LABEL_GAP_PX > 0
          ? RIGHT_PRICE_SCALE_FALLBACK_TARGET_LABEL_GAP_PX
            : 56;
      }

      function resolveRightPriceScaleFallbackNiceStepFromRaw(rawStep, preferDense) {
        if (!(rawStep > 0)) {
          return 0;
        }
        var exponent = Math.floor(Math.log(rawStep) / Math.LN10);
        var magnitude = Math.pow(10, exponent);
        var fraction = rawStep / magnitude;
        var niceFraction = preferDense
          ? RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS[0]
          : RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS[RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS.length - 1];
        for (var i = 0; i < RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS.length; i += 1) {
          var candidate = RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS[i];
          if (preferDense) {
            if (fraction >= candidate) {
              niceFraction = candidate;
            } else {
              break;
            }
          } else if (fraction <= candidate) {
            niceFraction = candidate;
            break;
          }
        }
        var step = niceFraction * magnitude;
        var decimals = resolveRightPriceScaleFallbackStepDecimals(step);
        var minimumStep = decimals > 0 ? Math.pow(10, -decimals) : 1;
        return Math.max(step, minimumStep);
      }

      function resolveRightPriceScaleFallbackNiceStep(span, targetIntervals, preferDense) {
        if (!(span > 0)) {
          return 0;
        }
        var intervals =
          typeof targetIntervals === 'number' && isFinite(targetIntervals)
            ? Math.max(1, Math.round(targetIntervals))
            : RIGHT_PRICE_SCALE_FALLBACK_MIN_LABELS;
        var rawStep = span / intervals;
        return resolveRightPriceScaleFallbackNiceStepFromRaw(rawStep, preferDense === true);
      }

      // Snap an exact "ideal" step to the NEAREST nice step (1/2/2.5/5/10 ×10ⁿ),
      // measuring distance in log space. The nice fractions jump by up to ×2, so
      // "pick the coarsest step ≥ ideal" (the old approach) lands the label gap
      // anywhere from ~0.6× to ~2× the target depending on where a symbol's price
      // span happens to fall between two steps — cramped for some symbols, sparse
      // for others. Nearest-in-log instead keeps the rendered gap within ~×1.41
      // of the target for EVERY symbol and zoom, so the scale is uniformly
      // professional (never too close, never too wide) without per-symbol tuning.
      function resolveRightPriceScaleFallbackNearestNiceStep(idealStep) {
        if (!(idealStep > 0)) {
          return 0;
        }
        var exponent = Math.floor(Math.log(idealStep) / Math.LN10);
        var targetLog = Math.log(idealStep);
        var best = 0;
        var bestDist = Infinity;
        for (var e = exponent - 1; e <= exponent + 1; e += 1) {
          var magnitude = Math.pow(10, e);
          for (var i = 0; i < RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS.length; i += 1) {
            var candidate = RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS[i] * magnitude;
            if (!(candidate > 0)) {
              continue;
            }
            var dist = Math.abs(Math.log(candidate) - targetLog);
            if (dist < bestDist) {
              bestDist = dist;
              best = candidate;
            }
          }
        }
        if (!(best > 0)) {
          return 0;
        }
        var decimals = resolveRightPriceScaleFallbackStepDecimals(best);
        var minimumStep = decimals > 0 ? Math.pow(10, -decimals) : 1;
        return Math.max(best, minimumStep);
      }

      function resolveRightPriceScaleFallbackTicks() {
        if (!series || !lastRawSeriesData || lastRawSeriesData.length === 0) {
          return [];
        }
        var metrics = resolveFallbackPlotMetrics();
        if (
          !metrics ||
          !(metrics.chartWidth > 0) ||
          !(metrics.paneWidth > 0) ||
          !(metrics.plotHeight > 0)
        ) {
          return [];
        }
        var range = resolveRightPriceScaleFallbackRange();
        if (!isValidPriceRange(range)) {
          var fallbackBar = lastRawSeriesData[lastRawSeriesData.length - 1];
          var fallbackCenter = fallbackBar
            ? Number(
                typeof fallbackBar.close === 'number'
                  ? fallbackBar.close
                  : (typeof fallbackBar.value === 'number' ? fallbackBar.value : fallbackBar.open)
              )
            : NaN;
          if (!isFinite(fallbackCenter)) {
            return [];
          }
          var fallbackConfigured = resolveRightPriceScaleFallbackDecimals();
          var fallbackMinPad = Math.pow(10, -Math.max(2, Math.min(8, fallbackConfigured))) * 10;
          var fallbackPad = Math.max(Math.abs(fallbackCenter) * 0.0005, fallbackMinPad, 0.01);
          range = { from: fallbackCenter - fallbackPad, to: fallbackCenter + fallbackPad };
        }
        range = normalizePriceRange(range);
        var span = getPriceRangeSpan(range);
        if (!(span > 0)) {
          var centerPrice = range && isFinite(range.from) ? range.from : NaN;
          if (!isFinite(centerPrice)) {
            return [];
          }
          var zeroSpanPad = Math.max(Math.abs(centerPrice) * 0.0005, 0.01);
          range = { from: centerPrice - zeroSpanPad, to: centerPrice + zeroSpanPad };
          span = getPriceRangeSpan(range);
        }
        var labelCount = resolveRightPriceScaleFallbackLabelCount(metrics);
        var priceScaleApi = getRightPriceScaleApi();
        var priceScaleOptions =
          priceScaleApi && typeof priceScaleApi.options === 'function'
            ? priceScaleApi.options()
            : null;
        var invertScale = priceScaleOptions && priceScaleOptions.invertScale === true;
        var plotTop = Math.max(0, Math.round(metrics.plotTop || 0));
        var plotBottom = plotTop + Math.max(0, Math.round(metrics.plotHeight || 0));
        var labelTop = plotTop + RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2;
        var labelBottom = plotBottom - RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2;
        if (!(labelBottom > labelTop)) {
          return [];
        }
        var ticks = [];
        var seenLabels = Object.create(null);
        var decimals = resolveRightPriceScaleFallbackDecimals();
        var intervals = Math.max(1, labelCount - 1);
        var rawStep = span / intervals;
        var labelDecimals = resolveRightPriceScaleFallbackLabelDecimals(rawStep);
        if (labelDecimals > decimals) {
          decimals = labelDecimals;
        }
        var topPrice = invertScale ? range.from : range.to;
        var bottomPrice = invertScale ? range.to : range.from;
        var appendInterpolatedTick = function(price, y) {
          if (typeof price !== 'number' || !isFinite(price) || typeof y !== 'number' || !isFinite(y)) {
            return false;
          }
          var text = formatRightPriceScaleFallbackLabel(price, labelDecimals);
          if (seenLabels[text]) {
            return false;
          }
          seenLabels[text] = true;
          ticks.push({
            price: price,
            text: text,
            y: y,
          });
          return true;
        };
        // MT5 parity: the price-scale strip stays fixed, while the whole
        // visible range is interpolated through it. Avoid fixed round-number
        // ticks here; otherwise only the top/bottom endpoint labels change
        // during vertical movement and the middle of the scale looks frozen.
        var minMove = decimals > 0 ? Math.pow(10, -decimals) : 1;
        var stepDirection = bottomPrice < topPrice ? -1 : 1;
        var isAutoScaleDefaultCap =
          !manualPriceScaleRangeActive &&
          !isManualVerticalPanRangeLocked() &&
          !verticalPricePanGestureActive &&
          rawStep >= DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP * 0.96 &&
          rawStep <= DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP * 1.08;
        if (rawStep <= minMove * 1.06) {
          var midIndex = Math.floor(intervals / 2);
          var midTickPrice = roundRightPriceScaleFallbackPrice((topPrice + bottomPrice) / 2, decimals);
          var firstMinTickPrice = roundRightPriceScaleFallbackPrice(
            midTickPrice - stepDirection * midIndex * minMove,
            decimals
          );
          for (var minScaleIndex = 0; minScaleIndex <= intervals && ticks.length < RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS; minScaleIndex += 1) {
            var minRatio = minScaleIndex / intervals;
            var minPrice = roundRightPriceScaleFallbackPrice(
              firstMinTickPrice + stepDirection * minScaleIndex * minMove,
              decimals
            );
            var minY = labelTop + (labelBottom - labelTop) * minRatio;
            appendInterpolatedTick(minPrice, minY);
          }
        } else if (isAutoScaleDefaultCap) {
          var cappedStep = DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP;
          var snappedStartPrice = Math.round(topPrice / cappedStep) * cappedStep;
          for (var capScaleIndex = 0; capScaleIndex <= intervals && ticks.length < RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS; capScaleIndex += 1) {
            var capRatio = capScaleIndex / intervals;
            var capPrice = roundRightPriceScaleFallbackPrice(
              snappedStartPrice + stepDirection * capScaleIndex * cappedStep,
              decimals
            );
            var capY = labelTop + (labelBottom - labelTop) * capRatio;
            appendInterpolatedTick(capPrice, capY);
          }
        } else {
          for (var scaleIndex = 0; scaleIndex <= intervals && ticks.length < RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS; scaleIndex += 1) {
            var ratio = scaleIndex / intervals;
            var price = topPrice + (bottomPrice - topPrice) * ratio;
            var y = labelTop + (labelBottom - labelTop) * ratio;
            appendInterpolatedTick(roundRightPriceScaleFallbackPrice(price, decimals), y);
          }
        }
        ticks.sort(function(left, right) { return left.y - right.y || String(left.id || '').localeCompare(String(right.id || '')); });
        return ticks;
        var plotHeightPx = Math.max(1, metrics.plotHeight || 1);
        var targetLabelGap = resolveRightPriceScaleFallbackTargetLabelGap();
        // Dynamic, symbol-agnostic step: derive the exact step that would place
        // labels exactly targetLabelGap px apart for THIS symbol's price span and
        // pane height, then snap it to the nearest nice step. This bounds the
        // rendered gap to ~×1.41 of the target for every symbol — no per-symbol
        // tuning, never cramped, never sparse.
        var idealStep = (span * targetLabelGap) / plotHeightPx;
        var step = resolveRightPriceScaleFallbackNearestNiceStep(idealStep);
        if (!(step > 0)) {
          step = resolveRightPriceScaleFallbackNiceStep(span, Math.max(1, labelCount - 1));
        }
        if (!(step > 0)) {
          return [];
        }
        // Guarantee the step is coarse enough that EVERY label across the full
        // range fits under the hard cap. Otherwise the generation loop fills the
        // cap from the top and stops, leaving the bottom of the axis blank (the
        // reported gap). Coarsen until the whole range is covered top-to-bottom.
        var projectedLabelCount = Math.floor(span / step) + 1;
        if (projectedLabelCount > RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS) {
          var fittedStep = resolveRightPriceScaleFallbackNiceStep(
            span,
            Math.max(1, RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS - 1)
          );
          if (fittedStep > step) {
            step = fittedStep;
          }
        }
        var priceScaleApi = getRightPriceScaleApi();
        var priceScaleOptions =
          priceScaleApi && typeof priceScaleApi.options === 'function'
            ? priceScaleApi.options()
            : null;
        var invertScale = priceScaleOptions && priceScaleOptions.invertScale === true;
        var plotTop = Math.max(0, Math.round(metrics.plotTop || 0));
        var plotBottom = plotTop + Math.max(0, Math.round(metrics.plotHeight || 0));
        var ticks = [];
        var seenLabels = Object.create(null);
        var decimals = resolveRightPriceScaleFallbackStepDecimals(step);
        var minTickGap = RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT + 4;
        var appendTick = function(price, forcedY, forceEdge) {
          if (typeof price !== 'number' || !isFinite(price)) {
            return false;
          }
          var y = typeof forcedY === 'number' && isFinite(forcedY) ? forcedY : null;
          if (y === null) {
            try {
              y = typeof series.priceToCoordinate === 'function' ? series.priceToCoordinate(price) : null;
            } catch (_coordErr) {
              y = null;
            }
          }
          if (typeof y !== 'number' || !isFinite(y)) {
            var ratio = span > 0
              ? (invertScale ? (price - range.from) / span : (range.to - price) / span)
              : 0.5;
            y = plotTop + ratio * Math.max(1, metrics.plotHeight || 1);
          }
          y = Math.max(
            plotTop + RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2,
            Math.min(plotBottom - RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2, y)
          );
          var text = formatRightPriceScaleFallbackLabel(price, decimals);
          if (seenLabels[text]) {
            return false;
          }
          if (forceEdge === true) {
            for (var edgeIndex = ticks.length - 1; edgeIndex >= 0; edgeIndex -= 1) {
              if (Math.abs(ticks[edgeIndex].y - y) < minTickGap) {
                seenLabels[ticks[edgeIndex].text] = false;
                ticks.splice(edgeIndex, 1);
              }
            }
          } else {
            for (var existingIndex = 0; existingIndex < ticks.length; existingIndex += 1) {
              if (Math.abs(ticks[existingIndex].y - y) < minTickGap) {
                return false;
              }
            }
          }
          seenLabels[text] = true;
          ticks.push({
            price: price,
            text: text,
            y: y,
          });
          return true;
        };
        appendTick(
          invertScale ? range.from : range.to,
          plotTop + RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2,
          true
        );
        var startPrice = Math.ceil(range.from / step) * step;
        var endPrice = Math.floor(range.to / step) * step;
        var epsilon = Math.max(step * 0.000001, Math.pow(10, -Math.max(decimals, 1)) * 0.000001);
        if (endPrice < startPrice) {
          startPrice = range.from;
          endPrice = range.to;
        }
        var prices = [];
        for (var priceTick = endPrice; priceTick >= startPrice - epsilon; priceTick -= step) {
          prices.push(roundRightPriceScaleFallbackPrice(priceTick, decimals));
          if (prices.length > RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS * 3) {
            break;
          }
        }
        if (prices.length === 0) {
          prices = [
            roundRightPriceScaleFallbackPrice(range.to, decimals),
            roundRightPriceScaleFallbackPrice(range.from + span / 2, decimals),
            roundRightPriceScaleFallbackPrice(range.from, decimals),
          ];
        }
        if (invertScale) {
          prices.reverse();
        }
        for (var i = 0; i < prices.length && ticks.length < RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS; i += 1) {
          appendTick(prices[i], null, false);
        }
        // Bottom boundary label must YIELD to round-number labels, not cull them.
        // forceEdge=true here used to delete the nearest round label within
        // minTickGap to seat the exact range.from value — but that boundary label
        // sits behind the live-price tag and is invisible, so as the live range
        // drifted it intermittently erased a real round label (e.g. 0.70755) and
        // left a visible gap. forceEdge=false keeps the round label and only adds
        // the boundary label when there is genuinely room for it.
        appendTick(
          invertScale ? range.to : range.from,
          plotBottom - RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2,
          false
        );
        ticks.sort(function(left, right) { return left.y - right.y || String(left.id || '').localeCompare(String(right.id || '')); });
        return ticks;
      }

      function renderFallbackRightPriceScaleLabels() {
        try {
          if (!series || !lastRawSeriesData || lastRawSeriesData.length === 0) {
            clearRightPriceScaleFallbackLabels();
            return false;
          }
          var metrics = resolveFallbackPlotMetrics();
          var layer = ensureRightPriceScaleFallbackLayer();
          if (!layer) {
            return false;
          }
          var axisMetrics = resolveRightPriceScaleFallbackAxisMetrics(metrics);
          if (!(axisMetrics.chartWidth > 0) || !(axisMetrics.axisWidth > 0)) {
            return false;
          }
          var ticks = resolveRightPriceScaleFallbackTicks();
          if (ticks.length === 0) {
            return false;
          }
          var textColor = resolveRightPriceScaleFallbackTextColor();
          var fontFamily = resolveRightPriceScaleFallbackFontFamily();
          var labelLeft = Math.max(0, Math.round(axisMetrics.axisLeft + 3));
          var labelWidth = Math.max(0, Math.round(Math.min(axisMetrics.axisWidth - 4, axisMetrics.chartWidth - labelLeft - 1)));
          if (!layer._rtx5StaticStyled) {
            layer._rtx5StaticStyled = true;
            layer.style.position = 'absolute';
            layer.style.left = '0px';
            layer.style.top = '0px';
            layer.style.right = '0px';
            layer.style.bottom = '0px';
            layer.style.pointerEvents = 'none';
            layer.style.overflow = 'hidden';
            layer.style.zIndex = '30';
            layer.style.contain = 'layout style';
          }
          if (layer._rtx5Display !== 'block') {
            layer._rtx5Display = 'block';
            layer.style.display = 'block';
          }
          // metrics here comes from resolveFallbackPlotMetrics(), whose
          // plotTop/plotHeight already span the FULL pane height (candles plus
          // the move/volume region), so this background masks the native scale's
          // tick labels across the whole axis and the fallback paints one
          // continuous symbol price scale top-to-bottom.
          var axisBackground = rightPriceScaleFallbackBackgroundNode;
          if (!axisBackground || axisBackground.parentNode !== layer) {
            axisBackground = document.createElement('div');
            axisBackground.className = 'rtx5-right-price-scale-fallback-axis';
            rightPriceScaleFallbackBackgroundNode = axisBackground;
            layer.insertBefore(axisBackground, layer.firstChild);
          }
          var axisBgGeomKey =
            Math.max(0, Math.round(axisMetrics.axisLeft)) + ':' +
            Math.max(0, Math.round(metrics.plotTop || 0)) + ':' +
            Math.max(0, Math.round(axisMetrics.axisWidth)) + ':' +
            Math.max(0, Math.round(metrics.plotHeight || metrics.paneHeight || 0));
          var nextBgColor = lastChartAxisBackgroundColor || lastChartBackgroundColor || '#FFFFFF';
          if (axisBackground._rtx5GeomKey !== axisBgGeomKey) {
            axisBackground._rtx5GeomKey = axisBgGeomKey;
            axisBackground.style.left = Math.max(0, Math.round(axisMetrics.axisLeft)) + 'px';
            axisBackground.style.top = Math.max(0, Math.round(metrics.plotTop || 0)) + 'px';
            axisBackground.style.width = Math.max(0, Math.round(axisMetrics.axisWidth)) + 'px';
            axisBackground.style.height = Math.max(0, Math.round(metrics.plotHeight || metrics.paneHeight || 0)) + 'px';
          }
          if (axisBackground._rtx5Bg !== nextBgColor) {
            axisBackground._rtx5Bg = nextBgColor;
            axisBackground.style.background = lastChartAxisBackgroundColor || lastChartBackgroundColor || '#FFFFFF';
          }
          if (axisBackground._rtx5Display !== 'block') { axisBackground._rtx5Display = 'block'; axisBackground.style.display = 'block'; }
          var labelLeftPx = labelLeft + 'px';
          var labelWidthPx = labelWidth + 'px';
          for (var i = 0; i < ticks.length; i += 1) {
            var tick = ticks[i];
            var label = rightPriceScaleFallbackLabelNodes[i];
            if (!label || label.parentNode !== layer) {
              label = document.createElement('div');
              label.className = 'rtx5-right-price-scale-fallback-label';
              label.setAttribute('data-rtx5-role', 'right-price-scale-fallback-label');
              rightPriceScaleFallbackLabelNodes[i] = label;
              layer.appendChild(label);
            }
            if (label._rtx5StaticFontFamily !== fontFamily) {
              label._rtx5StaticFontFamily = fontFamily;
              label.style.fontFamily = fontFamily;
              label.style.fontSize = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE + 'px';
              label.style.lineHeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT + 'px';
              label.style.textAlign = 'right';
              label.style.fontWeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT;
              label.style.letterSpacing = '0px';
              label.style.fontVariantNumeric = 'tabular-nums';
              label.style.fontFeatureSettings = '"tnum" 1, "lnum" 1';
              label.style.webkitTextSizeAdjust = '100%';
              label.style.textSizeAdjust = '100%';
              label.style.opacity = RIGHT_PRICE_SCALE_FALLBACK_LABEL_OPACITY;
              label.style.textShadow = 'none';
              label.style.boxSizing = 'border-box';
              label.style.whiteSpace = 'nowrap';
              label.style.overflow = 'hidden';
              label.style.pointerEvents = 'none';
            }
            var nextTopPx = Math.round(tick.y - RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT / 2) + 'px';
            if (label._rtx5Text !== tick.text) { label._rtx5Text = tick.text; label.textContent = tick.text; }
            if (label._rtx5Left !== labelLeftPx) { label._rtx5Left = labelLeftPx; label.style.left = labelLeftPx; }
            if (label._rtx5Top !== nextTopPx) { label._rtx5Top = nextTopPx; label.style.top = nextTopPx; }
            if (label._rtx5Width !== labelWidthPx) { label._rtx5Width = labelWidthPx; label.style.width = labelWidthPx; }
            if (label._rtx5Color !== textColor) { label._rtx5Color = textColor; label.style.color = textColor; }
            if (label._rtx5Display !== 'block') { label._rtx5Display = 'block'; label.style.display = 'block'; }
          }
          for (var unusedIndex = ticks.length; unusedIndex < rightPriceScaleFallbackLabelNodes.length; unusedIndex += 1) {
            var unusedLabel = rightPriceScaleFallbackLabelNodes[unusedIndex];
            if (unusedLabel && unusedLabel._rtx5Display !== 'none') {
              unusedLabel._rtx5Display = 'none';
              unusedLabel.style.display = 'none';
            }
          }
          var syncedCoordRange = typeof resolveRightPriceScaleCoordinateRange === 'function'
            ? resolveRightPriceScaleCoordinateRange()
            : null;
          if (syncedCoordRange && isFinite(syncedCoordRange.from) && isFinite(syncedCoordRange.to)) {
            _lastSyncedRightScaleCoordRangeKey =
              syncedCoordRange.from.toFixed(6) + ':' + syncedCoordRange.to.toFixed(6);
          }
          return true;
        } catch (fallbackErr) {
          postError('renderFallbackRightPriceScaleLabels', fallbackErr);
          return false;
        }
      }

      function scheduleRightPriceScaleFallbackRefresh() {
        if (rightPriceScaleFallbackRaf) {
          return;
        }
        rightPriceScaleFallbackRaf = requestAnimationFrame(function() {
          rightPriceScaleFallbackRaf = 0;
          renderFallbackRightPriceScaleLabels();
        });
      }

      function flushGestureRightPriceScaleFallbackRefresh() {
        gestureRightPriceScaleFallbackTimer = null;
        gestureRightPriceScaleFallbackFrame = 0;
        lastGestureRightPriceScaleFallbackAt = Date.now();
        var didBeginCache = false;
        try {
          if (typeof beginFramePrimaryPaneMetricsCache === 'function') {
            beginFramePrimaryPaneMetricsCache();
            didBeginCache = true;
          }
          renderFallbackRightPriceScaleLabels();
          refreshMarketPriceScaleDom();
        } finally {
          if (didBeginCache && typeof endFramePrimaryPaneMetricsCache === 'function') {
            endFramePrimaryPaneMetricsCache();
          }
        }
      }

      function cancelGestureRightPriceScaleFallbackRefresh() {
        if (gestureRightPriceScaleFallbackTimer !== null) {
          try { clearTimeout(gestureRightPriceScaleFallbackTimer); } catch (_e) {}
          gestureRightPriceScaleFallbackTimer = null;
        }
        if (gestureRightPriceScaleFallbackFrame) {
          try { cancelAnimationFrame(gestureRightPriceScaleFallbackFrame); } catch (_frameErr) {}
          gestureRightPriceScaleFallbackFrame = 0;
        }
        if (rightPriceScaleFallbackRaf) {
          try { cancelAnimationFrame(rightPriceScaleFallbackRaf); } catch (_rafErr) {}
          rightPriceScaleFallbackRaf = 0;
        }
      }

      function scheduleGestureRightPriceScaleFallbackRefresh() {
        if (
          rightPriceScaleFallbackRaf ||
          gestureRightPriceScaleFallbackTimer !== null ||
          gestureRightPriceScaleFallbackFrame
        ) {
          return;
        }
        var now = Date.now();
        var delay = Math.max(
          0,
          GESTURE_RIGHT_PRICE_SCALE_REFRESH_INTERVAL_MS - (now - lastGestureRightPriceScaleFallbackAt)
        );
        var scheduleFrame = function() {
          gestureRightPriceScaleFallbackTimer = null;
          gestureRightPriceScaleFallbackFrame = requestAnimationFrame(flushGestureRightPriceScaleFallbackRefresh);
        };
        // During active vertical panning, right-axis scaling, and kinetic vertical glide,
        // lock right-axis labels & Bid/Ask badges directly onto hardware VSync (120Hz ProMotion
        // / 60Hz) instead of inserting a setTimeout hop that lags behind moving candles.
        if (!verticalPricePanGestureActive && !vertPanGlideActive && delay > 0) {
          gestureRightPriceScaleFallbackTimer = setTimeout(scheduleFrame, delay);
          return;
        }
        scheduleFrame();
      }

      function recoverRightPriceScaleLayout(reason) {
        try {
          if (!chart) {
            return;
          }
          applyRightPriceScaleLayoutOptions();
          var size = resolveChartElementSize();
          if (
            size.width > 0 &&
            size.height > 0 &&
            typeof chart.resize === 'function'
          ) {
            chart.resize(size.width, size.height);
          }
          scheduleOverlayDomRefresh();
          scheduleRightPriceScaleFallbackRefresh();
          postChartGeometry();
          chartDebugLog('[WEBVIEW-CANDLE] recover_right_price_scale_layout', {
            reason: reason || 'unknown',
            width: size.width,
            height: size.height,
          });
        } catch (_e) {}
      }

      function scheduleRightPriceScaleLayoutRecovery(reason, attempts) {
        if (rightPriceScaleLayoutRecoveryRaf) {
          cancelAnimationFrame(rightPriceScaleLayoutRecoveryRaf);
        }
        var remainingAttempts =
          typeof attempts === 'number' && isFinite(attempts)
            ? Math.max(1, Math.round(attempts))
            : RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS;
        rightPriceScaleLayoutRecoveryRaf = requestAnimationFrame(function() {
          rightPriceScaleLayoutRecoveryRaf = 0;
          if (isRightPriceScaleLayoutHealthy()) {
            renderFallbackRightPriceScaleLabels();
            postChartGeometry();
            return;
          }
          recoverRightPriceScaleLayout(reason);
          if (remainingAttempts > 1 && !isRightPriceScaleLayoutHealthy()) {
            scheduleRightPriceScaleLayoutRecovery(reason, remainingAttempts - 1);
          }
        });
      }

      function postChartReadyWhenPriceScaleHealthy(
        reason,
        attempt,
        generation,
        initSignature,
        configSig,
        dataContextSig
      ) {
        if (typeof generation === 'number' && generation !== chartReadyPostGeneration) {
          return;
        }
        var currentAttempt =
          typeof attempt === 'number' && isFinite(attempt)
            ? Math.max(0, Math.round(attempt))
            : 0;
        if (isRightPriceScaleLayoutHealthy()) {
          if (!lastRawSeriesData || lastRawSeriesData.length === 0 || renderFallbackRightPriceScaleLabels()) {
            postChartGeometry();
            postChartReady(initSignature, configSig, dataContextSig);
            return;
          }
        }
        recoverRightPriceScaleLayout(reason || 'chart_ready');
        if (!lastRawSeriesData || lastRawSeriesData.length === 0 || renderFallbackRightPriceScaleLabels()) {
          postChartGeometry();
          postChartReady(initSignature, configSig, dataContextSig);
          return;
        }
        if (currentAttempt >= RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS) {
          scheduleRightPriceScaleFallbackRefresh();
          scheduleRightPriceScaleLayoutRecovery(reason || 'chart_ready', 2);
          postChartGeometry();
          postChartReady(initSignature, configSig, dataContextSig);
          return;
        }
        var retryDispatched = false;
        var runPriceScaleHealthRetry = function() {
          if (retryDispatched) {
            return;
          }
          retryDispatched = true;
          postChartReadyWhenPriceScaleHealthy(
            reason,
            currentAttempt + 1,
            generation,
            initSignature,
            configSig,
            dataContextSig
          );
        };
        requestAnimationFrame(runPriceScaleHealthRetry);
        setTimeout(runPriceScaleHealthRetry, 16);
      }

      function isTransparentChartColor(color) {
        if (typeof color !== 'string' || color.length === 0) {
          return true;
        }
        var normalized = color.toLowerCase().split(' ').join('');
        if (normalized === 'transparent') {
          return true;
        }
        if (normalized.indexOf('rgba(') === 0 && normalized.lastIndexOf(')') === normalized.length - 1) {
          var parts = normalized.slice(5, -1).split(',');
          if (parts.length >= 4) {
            var alpha = Number(parts[3]);
            return isFinite(alpha) && alpha <= 0;
          }
        }
        return false;
      }

      function getMovingVerticalGridLayer() {
        return document.getElementById('rtx5-moving-vertical-grid');
      }

      function clearMovingVerticalGrid() {
        if (movingVerticalGridRaf) {
          try { cancelAnimationFrame(movingVerticalGridRaf); } catch (_e) {}
          movingVerticalGridRaf = 0;
        }
        movingVerticalGridTransformOnlyPending = false;
        var layer = getMovingVerticalGridLayer();
        if (!layer) {
          return;
        }
        layer.textContent = '';
        layer.style.display = 'none';
        movingGridVerticalLines = [];
        movingGridHorizontalLines = [];
        movingGridVerticalGroup = null;
        movingGridHorizontalGroup = null;
        movingGridLayerSignature = '';
        movingGridVerticalSignature = '';
        movingGridHorizontalSignature = '';
      }

      function getChartAxisDividerLayer() {
        return document.getElementById('rtx5-axis-dividers');
      }

      function clearChartAxisDividers() {
        if (chartAxisDividerRaf) {
          try { cancelAnimationFrame(chartAxisDividerRaf); } catch (_e) {}
          chartAxisDividerRaf = 0;
        }
        var layer = getChartAxisDividerLayer();
        if (!layer) {
          return;
        }
        layer.textContent = '';
        layer.style.display = 'none';
        chartAxisDividerSignature = '';
      }

      function applyChartAxisDividerColor(color) {
        chartAxisDividerColor = typeof color === 'string' ? color : 'transparent';
        chartAxisDividerVisible = !isTransparentChartColor(chartAxisDividerColor);
        if (!chartAxisDividerVisible) {
          clearChartAxisDividers();
          return;
        }
        scheduleChartAxisDividersUpdate();
      }

      function scheduleChartAxisDividersUpdate() {
        if (chartAxisDividerRaf) {
          return;
        }
        chartAxisDividerRaf = requestAnimationFrame(function() {
          chartAxisDividerRaf = 0;
          updateChartAxisDividers();
        });
      }

      function createAxisDividerLine(layer, namespace, id) {
        var line = document.getElementById(id);
        if (!line || line.parentNode !== layer) {
          line = document.createElementNS(namespace, 'line');
          line.setAttribute('id', id);
          layer.appendChild(line);
        }
        line.setAttribute('stroke', chartAxisDividerColor);
        line.setAttribute('stroke-width', String(AXIS_DIVIDER_STROKE_WIDTH));
        line.setAttribute('stroke-linecap', 'square');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        line.style.display = 'block';
        return line;
      }

      function updateChartAxisDividers() {
        var layer = getChartAxisDividerLayer();
        if (!layer || !chart || !chartAxisDividerVisible) {
          clearChartAxisDividers();
          return;
        }

        try {
          var metrics = resolvePrimaryPaneMetrics();
          if (!(metrics.chartWidth > 0) || !(metrics.chartHeight > 0) || !(metrics.paneWidth > 0) || !(metrics.paneHeight > 0)) {
            clearChartAxisDividers();
            return;
          }

          var left = Math.round(metrics.leftAxisWidth);
          var paneRight = Math.round(metrics.leftAxisWidth + metrics.paneWidth);
          var paneBottom = Math.round(metrics.paneHeight);
          var dividerInset = Math.max(1, AXIS_DIVIDER_STROKE_WIDTH);
          var topDividerY = dividerInset;
          var bottomDividerY = Math.max(topDividerY, paneBottom - dividerInset);
          var layerSignature = [
            metrics.chartWidth,
            metrics.chartHeight,
            left,
            paneRight,
            paneBottom,
            topDividerY,
            bottomDividerY,
            AXIS_DIVIDER_STROKE_WIDTH,
            chartAxisDividerColor
          ].join('|');
          if (layerSignature === chartAxisDividerSignature) {
            return;
          }

          layer.style.display = 'block';
          layer.style.left = '0px';
          layer.style.top = '0px';
          layer.style.width = metrics.chartWidth + 'px';
          layer.style.height = metrics.chartHeight + 'px';
          layer.setAttribute('width', String(metrics.chartWidth));
          layer.setAttribute('height', String(metrics.chartHeight));
          layer.setAttribute('viewBox', '0 0 ' + metrics.chartWidth + ' ' + metrics.chartHeight);

          var namespace = 'http://www.w3.org/2000/svg';
          var verticalLine = createAxisDividerLine(layer, namespace, 'rtx5-axis-divider-right');
          verticalLine.setAttribute('x1', String(paneRight));
          verticalLine.setAttribute('y1', String(topDividerY));
          verticalLine.setAttribute('x2', String(paneRight));
          verticalLine.setAttribute('y2', String(bottomDividerY));

          var topLine = createAxisDividerLine(layer, namespace, 'rtx5-axis-divider-top');
          topLine.setAttribute('x1', String(left));
          topLine.setAttribute('y1', String(topDividerY));
          topLine.setAttribute('x2', String(paneRight));
          topLine.setAttribute('y2', String(topDividerY));

          var bottomLine = createAxisDividerLine(layer, namespace, 'rtx5-axis-divider-bottom');
          bottomLine.setAttribute('x1', String(left));
          bottomLine.setAttribute('y1', String(bottomDividerY));
          bottomLine.setAttribute('x2', String(paneRight));
          bottomLine.setAttribute('y2', String(bottomDividerY));

          chartAxisDividerSignature = layerSignature;
        } catch (_e) {
          clearChartAxisDividers();
        }
      }

      function applyMovingVerticalGridColor(color) {
        movingVerticalGridColor = typeof color === 'string' ? color : 'transparent';
        movingVerticalGridVisible = !isTransparentChartColor(movingVerticalGridColor);
        if (!movingVerticalGridVisible) {
          clearMovingVerticalGrid();
          return;
        }
        scheduleMovingVerticalGridUpdate();
      }

      function updateMovingVerticalGridTransformOnly() {
        try {
          if (!movingVerticalGridVisible || !chart || !movingGridVerticalGroup) {
            return false;
          }
          var layer = getMovingVerticalGridLayer();
          if (!layer || movingGridVerticalGroup.parentNode !== layer) {
            return false;
          }
          var timeScaleApi = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
          if (!timeScaleApi) {
            return false;
          }
          var visualSpacing = Math.max(12, MOVING_VERTICAL_GRID_SPACING);
          var range =
            typeof timeScaleApi.getVisibleLogicalRange === 'function'
              ? timeScaleApi.getVisibleLogicalRange()
              : null;
          var options =
            typeof timeScaleApi.options === 'function'
              ? timeScaleApi.options()
              : null;
          var barSpacing =
            options && typeof options.barSpacing === 'number' && isFinite(options.barSpacing) && options.barSpacing > 0
              ? options.barSpacing
              : ${CHART_DEFAULT_TIME_SCALE_BAR_SPACING};
          if (
            !range ||
            typeof range.from !== 'number' ||
            !isFinite(range.from)
          ) {
            return false;
          }
          var anchorCoordinate =
            typeof timeScaleApi.logicalToCoordinate === 'function'
              ? timeScaleApi.logicalToCoordinate(0)
              : null;
          if (typeof anchorCoordinate !== 'number' || !isFinite(anchorCoordinate)) {
            anchorCoordinate = -(range.from * barSpacing);
          }
          var firstCoordinate = anchorCoordinate % visualSpacing;
          while (firstCoordinate > 0) {
            firstCoordinate -= visualSpacing;
          }
          while (firstCoordinate < -visualSpacing) {
            firstCoordinate += visualSpacing;
          }
          setMovingGridGroupTransform(movingGridVerticalGroup, firstCoordinate);
          return true;
        } catch (_e) {
          return false;
        }
      }

      function scheduleMovingVerticalGridUpdate(preferTransformOnly) {
        var transformOnly =
          preferTransformOnly === true ||
          (preferTransformOnly !== false && (isHorizontalScrollMotionActive() || (typeof chartScaleGestureActive !== 'undefined' && chartScaleGestureActive)));
        if (!movingVerticalGridRaf) {
          movingVerticalGridTransformOnlyPending = transformOnly;
        } else if (!transformOnly) {
          movingVerticalGridTransformOnlyPending = false;
        }
        if (movingVerticalGridRaf) {
          return;
        }
        movingVerticalGridRaf = requestAnimationFrame(function() {
          movingVerticalGridRaf = 0;
          var shouldTransformOnly = movingVerticalGridTransformOnlyPending;
          movingVerticalGridTransformOnlyPending = false;
          // During a live horizontal pan, the SVG grid already exists. Only
          // move that group instead of recalculating every grid line.
          if (shouldTransformOnly) {
            updateMovingVerticalGridTransformOnly();
            return;
          }
          updateMovingVerticalGrid();
        });
      }

      function applyMovingGridLineStyle(line) {
        var styleSignature = [
          movingVerticalGridColor,
          MOVING_GRID_STROKE_WIDTH,
          MOVING_VERTICAL_GRID_DASH_PATTERN
        ].join('|');
        if (line.__rtx5GridStyleSignature !== styleSignature) {
          line.setAttribute('stroke', movingVerticalGridColor);
          line.setAttribute('stroke-width', String(MOVING_GRID_STROKE_WIDTH));
          line.setAttribute('stroke-linecap', 'round');
          if (MOVING_VERTICAL_GRID_DASH_PATTERN) {
            line.setAttribute('stroke-dasharray', MOVING_VERTICAL_GRID_DASH_PATTERN);
          } else {
            line.removeAttribute('stroke-dasharray');
          }
          line.setAttribute('vector-effect', 'non-scaling-stroke');
          line.__rtx5GridStyleSignature = styleSignature;
        }
        if (line.style.display !== 'block') {
          line.style.display = 'block';
        }
      }

      function setMovingGridAttribute(line, name, value) {
        var nextValue = String(value);
        if (line.getAttribute(name) !== nextValue) {
          line.setAttribute(name, nextValue);
        }
      }

      function resolveMovingGridGroup(layer, namespace, id) {
        var group = id === 'vertical' ? movingGridVerticalGroup : movingGridHorizontalGroup;
        if (!group || group.parentNode !== layer) {
          group = document.createElementNS(namespace, 'g');
          if (id === 'vertical' && group.style) {
            group.style.willChange = 'transform';
          }
          group.__rtx5TransformX = null;
          layer.appendChild(group);
          if (id === 'vertical') {
            movingGridVerticalGroup = group;
          } else {
            movingGridHorizontalGroup = group;
          }
        }
        return group;
      }

      function setMovingGridGroupTransform(group, x) {
        if (!group) return;
        var roundedX = Math.round(x);
        if (group.__rtx5TransformX === roundedX) return;
        group.__rtx5TransformX = roundedX;
        var nextTransform = 'translate3d(' + roundedX + 'px, 0, 0)';
        if (group.style) {
          group.style.transform = nextTransform;
        }
      }

      function resolveMovingGridLine(pool, layer, namespace, index) {
        var line = pool[index];
        if (!line || line.parentNode !== layer) {
          line = document.createElementNS(namespace, 'line');
          layer.appendChild(line);
          pool[index] = line;
        }
        applyMovingGridLineStyle(line);
        return line;
      }

      function hideUnusedMovingGridLines(pool, startIndex) {
        for (var index = startIndex; index < pool.length; index += 1) {
          if (pool[index]) {
            pool[index].style.display = 'none';
          }
        }
      }

      function resolveMovingVerticalGridXPositions(metrics) {
        var positions = [];
        var timeScaleApi = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
        if (!timeScaleApi) {
          return positions;
        }

        var range =
          typeof timeScaleApi.getVisibleLogicalRange === 'function'
            ? timeScaleApi.getVisibleLogicalRange()
            : null;
        var options =
          typeof timeScaleApi.options === 'function'
            ? timeScaleApi.options()
            : null;
        var barSpacing =
          options && typeof options.barSpacing === 'number' && isFinite(options.barSpacing) && options.barSpacing > 0
            ? options.barSpacing
            : ${CHART_DEFAULT_TIME_SCALE_BAR_SPACING};
        var visualSpacing = Math.max(12, MOVING_VERTICAL_GRID_SPACING);

        if (
          range &&
          typeof range.from === 'number' &&
          typeof range.to === 'number' &&
          isFinite(range.from) &&
          isFinite(range.to) &&
          typeof timeScaleApi.logicalToCoordinate === 'function'
        ) {
          var anchorCoordinate = timeScaleApi.logicalToCoordinate(0);
          if (typeof anchorCoordinate !== 'number' || !isFinite(anchorCoordinate)) {
            anchorCoordinate = -(range.from * barSpacing);
          }
          var firstCoordinate = anchorCoordinate % visualSpacing;
          while (firstCoordinate > 0) {
            firstCoordinate -= visualSpacing;
          }
          while (firstCoordinate < -visualSpacing) {
            firstCoordinate += visualSpacing;
          }
          for (var x = firstCoordinate; x <= metrics.paneWidth + 1; x += visualSpacing) {
            if (x >= -1) {
              positions.push(Math.round(x));
            }
          }
          if (positions.length > 0) {
            return positions;
          }
        }

        var fallbackX = 0;
        if (range && typeof range.from === 'number' && isFinite(range.from)) {
          fallbackX = -((range.from * barSpacing) % visualSpacing);
          while (fallbackX > 0) {
            fallbackX -= visualSpacing;
          }
          while (fallbackX < -visualSpacing) {
            fallbackX += visualSpacing;
          }
        }
        for (; fallbackX <= metrics.paneWidth + 1; fallbackX += visualSpacing) {
          if (fallbackX >= -1) {
            positions.push(Math.round(fallbackX));
          }
        }
        return positions;
      }

      function resolveMovingGridYPositions(metrics) {
        var positions = [];
        var spacing = Math.max(20, MOVING_GRID_HORIZONTAL_SPACING);
        var firstInteriorLine = MOVING_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET;
        var dynamicCount = Math.ceil(Math.max(0, metrics.paneHeight - firstInteriorLine) / spacing) + 1;
        var lineCount = Math.max(1, Math.round(MOVING_GRID_HORIZONTAL_LINE_COUNT), dynamicCount);
        for (var index = 0; index < lineCount; index++) {
          var y = firstInteriorLine + index * spacing;
          if (y > 0 && y < metrics.paneHeight - 1) {
            positions.push(Math.round(y));
          }
        }
        return positions;
      }

      function updateMovingVerticalGrid() {
        var layer = getMovingVerticalGridLayer();
        if (!layer || !chart || !movingVerticalGridVisible) {
          clearMovingVerticalGrid();
          return;
        }
        try {
          var metrics = resolvePrimaryPaneMetrics();
          if (!(metrics.paneWidth > 0) || !(metrics.paneHeight > 0)) {
            clearMovingVerticalGrid();
            return;
          }

          var xPositions = resolveMovingVerticalGridXPositions(metrics);
          var yPositions = resolveMovingGridYPositions(metrics);
          if (!xPositions.length && !yPositions.length) {
            clearMovingVerticalGrid();
            return;
          }

          layer.style.display = 'block';
          var layerSignature = [
            metrics.leftAxisWidth,
            metrics.paneWidth,
            metrics.paneHeight
          ].join('|');
          if (layerSignature !== movingGridLayerSignature) {
            layer.style.left = metrics.leftAxisWidth + 'px';
            layer.style.top = '0px';
            layer.style.width = metrics.paneWidth + 'px';
            layer.style.height = metrics.paneHeight + 'px';
            layer.setAttribute('width', String(metrics.paneWidth));
            layer.setAttribute('height', String(metrics.paneHeight));
            layer.setAttribute('viewBox', '0 0 ' + metrics.paneWidth + ' ' + metrics.paneHeight);
            movingGridLayerSignature = layerSignature;
            movingGridHorizontalSignature = '';
          }
          var namespace = 'http://www.w3.org/2000/svg';
          var verticalGroup = resolveMovingGridGroup(layer, namespace, 'vertical');
          var horizontalGroup = resolveMovingGridGroup(layer, namespace, 'horizontal');
          var visualSpacing = Math.max(12, MOVING_VERTICAL_GRID_SPACING);
          var verticalOffset = xPositions.length ? xPositions[0] : 0;
          var verticalSignature = [
            xPositions.length,
            metrics.paneHeight,
            movingVerticalGridColor,
            MOVING_GRID_STROKE_WIDTH,
            MOVING_VERTICAL_GRID_DASH_PATTERN,
            visualSpacing
          ].join('|');
          if (verticalSignature !== movingGridVerticalSignature) {
          for (var index = 0; index < xPositions.length; index++) {
            var x = index * visualSpacing;
            var line = resolveMovingGridLine(movingGridVerticalLines, verticalGroup, namespace, index);
            setMovingGridAttribute(line, 'x1', x);
            setMovingGridAttribute(line, 'y1', 0);
            setMovingGridAttribute(line, 'x2', x);
            setMovingGridAttribute(line, 'y2', metrics.paneHeight);
          }
          hideUnusedMovingGridLines(movingGridVerticalLines, xPositions.length);
            movingGridVerticalSignature = verticalSignature;
          }
          setMovingGridGroupTransform(verticalGroup, verticalOffset);
          var horizontalSignature = [
            metrics.paneWidth,
            metrics.paneHeight,
            movingVerticalGridColor,
            MOVING_GRID_STROKE_WIDTH,
            MOVING_VERTICAL_GRID_DASH_PATTERN,
            yPositions.join(',')
          ].join('|');
          if (horizontalSignature !== movingGridHorizontalSignature) {
            for (var yIndex = 0; yIndex < yPositions.length; yIndex++) {
              var y = yPositions[yIndex];
              var horizontalLine = resolveMovingGridLine(movingGridHorizontalLines, horizontalGroup, namespace, yIndex);
              setMovingGridAttribute(horizontalLine, 'x1', 0);
              setMovingGridAttribute(horizontalLine, 'y1', y);
              setMovingGridAttribute(horizontalLine, 'x2', metrics.paneWidth);
              setMovingGridAttribute(horizontalLine, 'y2', y);
            }
            hideUnusedMovingGridLines(movingGridHorizontalLines, yPositions.length);
            movingGridHorizontalSignature = horizontalSignature;
          }
        } catch (_e) {
          clearMovingVerticalGrid();
        }
      }

      function getPeriodSeparatorLayer() {
        return document.getElementById('rtx5-period-separators');
      }

      function clearPeriodSeparatorLayer() {
        if (periodSeparatorsRaf) {
          try { cancelAnimationFrame(periodSeparatorsRaf); } catch (_e) {}
          periodSeparatorsRaf = 0;
        }
        periodSeparatorsTransformOnlyPending = false;
        var layer = getPeriodSeparatorLayer();
        periodSeparatorLines = [];
        periodSeparatorGroup = null;
        periodSeparatorMotionAnchorCoordinate = null;
        periodSeparatorSignature = '';
        if (!layer) {
          return;
        }
        layer.textContent = '';
        layer.style.display = 'none';
      }

      function sanitizePeriodSeparatorData(separators) {
        if (!Array.isArray(separators) || separators.length === 0) {
          return [];
        }
        var sanitized = [];
        var seen = {};
        for (var index = 0; index < separators.length; index += 1) {
          var item = separators[index];
          if (!item || typeof item.time !== 'number' || !isFinite(item.time) || item.time <= 0) {
            continue;
          }
          var separatorIndex =
            typeof item.index === 'number' && isFinite(item.index) && item.index >= 0
              ? Math.floor(item.index)
              : -1;
          var key = separatorIndex >= 0 ? 'i:' + separatorIndex : 't:' + item.time;
          if (seen[key]) {
            continue;
          }
          seen[key] = true;
          sanitized.push({
            time: item.time,
            index: separatorIndex,
            type: typeof item.type === 'string' ? item.type : 'day',
          });
        }
        return sanitized;
      }

      function applyPeriodSeparatorOptions(options) {
        var nextOptions = options && typeof options === 'object' ? options : {};
        periodSeparatorsVisible = nextOptions.enabled !== false;
        periodSeparatorColor =
          typeof nextOptions.color === 'string' && nextOptions.color.length > 0
            ? nextOptions.color
            : 'rgba(120, 120, 120, 0.45)';
        periodSeparatorWidth =
          typeof nextOptions.width === 'number' && isFinite(nextOptions.width) && nextOptions.width > 0
            ? Math.max(0.5, Math.min(2, nextOptions.width))
            : 1;
        periodSeparatorDashPattern =
          typeof nextOptions.dashPattern === 'string' && nextOptions.dashPattern.length > 0
            ? nextOptions.dashPattern
            : '1 5';
        if (!periodSeparatorsVisible) {
          clearPeriodSeparatorLayer();
        }
      }

      function setPeriodSeparators(separators, options) {
        // Native sends Renko an empty, disabled payload: these lines mark
        // calendar/session time, while Renko positions are price-driven.
        periodSeparatorData = sanitizePeriodSeparatorData(separators);
        applyPeriodSeparatorOptions(options);
        schedulePeriodSeparatorsUpdate();
      }

      function schedulePeriodSeparatorsUpdate(preferTransformOnly) {
        var transformOnly =
          preferTransformOnly === true ||
          (preferTransformOnly !== false && (isHorizontalScrollMotionActive() || (typeof chartScaleGestureActive !== 'undefined' && chartScaleGestureActive)));
        if (!periodSeparatorsRaf) {
          periodSeparatorsTransformOnlyPending = transformOnly;
        } else if (!transformOnly) {
          // A settle/full request must upgrade an already queued motion frame.
          periodSeparatorsTransformOnlyPending = false;
        }
        if (periodSeparatorsRaf) {
          return;
        }
        periodSeparatorsRaf = requestAnimationFrame(function() {
          periodSeparatorsRaf = 0;
          var shouldTransformOnly = periodSeparatorsTransformOnlyPending;
          periodSeparatorsTransformOnlyPending = false;
          if (shouldTransformOnly) {
            updatePeriodSeparatorsTransformOnly();
            return;
          }
          updatePeriodSeparators();
        });
      }

      function resolvePeriodSeparatorGroup(layer, namespace) {
        if (!periodSeparatorGroup || periodSeparatorGroup.parentNode !== layer) {
          periodSeparatorGroup = document.createElementNS(namespace, 'g');
          if (periodSeparatorGroup.style) {
            periodSeparatorGroup.style.willChange = 'transform';
          }
          periodSeparatorGroup.__rtx5TransformX = null;
          layer.appendChild(periodSeparatorGroup);
        }
        return periodSeparatorGroup;
      }

      function setPeriodSeparatorGroupTransform(group, x) {
        if (!group) return;
        var roundedX = Math.round(x);
        if (group.__rtx5TransformX === roundedX) return;
        group.__rtx5TransformX = roundedX;
        var nextTransform = 'translate3d(' + roundedX + 'px, 0, 0)';
        if (group.style) {
          group.style.transform = nextTransform;
        }
      }

      function resolvePeriodSeparatorX(separator, timeScaleApi) {
        var coordinate = null;
        if (
          separator &&
          typeof separator.index === 'number' &&
          separator.index >= 0 &&
          typeof timeScaleApi.logicalToCoordinate === 'function'
        ) {
          coordinate = timeScaleApi.logicalToCoordinate(separator.index);
        }
        if (
          (typeof coordinate !== 'number' || !isFinite(coordinate)) &&
          separator &&
          typeof timeScaleApi.timeToCoordinate === 'function'
        ) {
          coordinate = timeScaleApi.timeToCoordinate(separator.time);
        }
        return typeof coordinate === 'number' && isFinite(coordinate) ? coordinate : null;
      }

      function updatePeriodSeparatorsTransformOnly() {
        try {
          if (
            !periodSeparatorsVisible ||
            !chart ||
            !periodSeparatorGroup ||
            typeof periodSeparatorMotionAnchorCoordinate !== 'number' ||
            !isFinite(periodSeparatorMotionAnchorCoordinate)
          ) {
            return false;
          }
          var timeScaleApi = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
          if (!timeScaleApi || typeof timeScaleApi.logicalToCoordinate !== 'function') {
            return false;
          }
          var nextAnchorCoordinate = timeScaleApi.logicalToCoordinate(0);
          if (typeof nextAnchorCoordinate !== 'number' || !isFinite(nextAnchorCoordinate)) {
            return false;
          }
          setPeriodSeparatorGroupTransform(
            periodSeparatorGroup,
            nextAnchorCoordinate - periodSeparatorMotionAnchorCoordinate
          );
          return true;
        } catch (_e) {
          return false;
        }
      }

      function applyPeriodSeparatorLineStyle(line) {
        var styleSignature = [
          periodSeparatorColor,
          periodSeparatorWidth,
          periodSeparatorDashPattern
        ].join('|');
        if (line.__rtx5PeriodSeparatorStyleSignature !== styleSignature) {
          line.setAttribute('stroke', periodSeparatorColor);
          line.setAttribute('stroke-width', String(periodSeparatorWidth));
          line.setAttribute('stroke-linecap', 'round');
          if (periodSeparatorDashPattern) {
            line.setAttribute('stroke-dasharray', periodSeparatorDashPattern);
          } else {
            line.removeAttribute('stroke-dasharray');
          }
          line.setAttribute('vector-effect', 'non-scaling-stroke');
          line.__rtx5PeriodSeparatorStyleSignature = styleSignature;
        }
        line.style.pointerEvents = 'none';
        line.style.display = 'block';
      }

      function resolvePeriodSeparatorLine(layer, namespace, index) {
        var line = periodSeparatorLines[index];
        if (!line || line.parentNode !== layer) {
          line = document.createElementNS(namespace, 'line');
          layer.appendChild(line);
          periodSeparatorLines[index] = line;
        }
        applyPeriodSeparatorLineStyle(line);
        return line;
      }

      function hideUnusedPeriodSeparatorLines(startIndex) {
        for (var index = startIndex; index < periodSeparatorLines.length; index += 1) {
          if (periodSeparatorLines[index]) {
            periodSeparatorLines[index].style.display = 'none';
          }
        }
      }

      function updatePeriodSeparators() {
        var layer = getPeriodSeparatorLayer();
        if (!layer || !chart || !periodSeparatorsVisible || !periodSeparatorData.length) {
          clearPeriodSeparatorLayer();
          return;
        }
        try {
          var metrics = resolvePrimaryPaneMetrics();
          var timeScaleApi = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
          if (!timeScaleApi || !(metrics.paneWidth > 0) || !(metrics.paneHeight > 0)) {
            clearPeriodSeparatorLayer();
            return;
          }
          var namespace = 'http://www.w3.org/2000/svg';
          var separatorGroup = resolvePeriodSeparatorGroup(layer, namespace);
          setPeriodSeparatorGroupTransform(separatorGroup, 0);
          var nextMotionAnchorCoordinate =
            typeof timeScaleApi.logicalToCoordinate === 'function'
              ? timeScaleApi.logicalToCoordinate(0)
              : null;
          periodSeparatorMotionAnchorCoordinate =
            typeof nextMotionAnchorCoordinate === 'number' && isFinite(nextMotionAnchorCoordinate)
              ? nextMotionAnchorCoordinate
              : null;

          var visible = [];
          // Cache one extra pane on each side so a fast fling can translate
          // separators into view without rebuilding the SVG group mid-motion.
          var horizontalMotionBuffer = metrics.paneWidth;
          for (var index = 0; index < periodSeparatorData.length; index += 1) {
            var separator = periodSeparatorData[index];
            var coordinate = resolvePeriodSeparatorX(separator, timeScaleApi);
            if (typeof coordinate !== 'number' || !isFinite(coordinate)) {
              continue;
            }
            var x = Math.round(coordinate);
            if (
              x >= -horizontalMotionBuffer - 1 &&
              x <= metrics.paneWidth + horizontalMotionBuffer + 1
            ) {
              visible.push({ x: x, type: separator.type });
            }
          }

          if (!visible.length) {
            hideUnusedPeriodSeparatorLines(0);
            periodSeparatorSignature = '';
            layer.style.display = 'none';
            return;
          }

          layer.style.display = 'block';
          layer.style.left = metrics.leftAxisWidth + 'px';
          layer.style.top = '0px';
          layer.style.width = metrics.paneWidth + 'px';
          layer.style.height = metrics.paneHeight + 'px';
          layer.setAttribute('width', String(metrics.paneWidth));
          layer.setAttribute('height', String(metrics.paneHeight));
          layer.setAttribute('viewBox', '0 0 ' + metrics.paneWidth + ' ' + metrics.paneHeight);

          var signature = [
            metrics.leftAxisWidth,
            metrics.paneWidth,
            metrics.paneHeight,
            periodSeparatorColor,
            periodSeparatorWidth,
            periodSeparatorDashPattern,
            visible.map(function(item) { return item.x + ':' + item.type; }).join(',')
          ].join('|');
          if (signature === periodSeparatorSignature) {
            return;
          }

          for (var lineIndex = 0; lineIndex < visible.length; lineIndex += 1) {
            var line = resolvePeriodSeparatorLine(separatorGroup, namespace, lineIndex);
            var xPosition = visible[lineIndex].x;
            setMovingGridAttribute(line, 'x1', xPosition);
            setMovingGridAttribute(line, 'y1', 0);
            setMovingGridAttribute(line, 'x2', xPosition);
            setMovingGridAttribute(line, 'y2', metrics.paneHeight);
            line.setAttribute('data-separator-type', visible[lineIndex].type);
          }
          hideUnusedPeriodSeparatorLines(visible.length);
          periodSeparatorSignature = signature;
        } catch (_e) {
          clearPeriodSeparatorLayer();
        }
      }

      function isValidPriceRange(range) {
        return Boolean(
          range &&
          typeof range.from === 'number' &&
          typeof range.to === 'number' &&
          isFinite(range.from) &&
          isFinite(range.to) &&
          range.from !== range.to
        );
      }

      function normalizePriceRange(range) {
        if (!isValidPriceRange(range)) {
          return null;
        }
        return {
          from: Math.min(range.from, range.to),
          to: Math.max(range.from, range.to),
        };
      }

      function getPriceRangeSpan(range) {
        var normalized = normalizePriceRange(range);
        return normalized ? normalized.to - normalized.from : 0;
      }

      function getPriceRangeOverlapRatio(currentRange, dataRange) {
        var current = normalizePriceRange(currentRange);
        var data = normalizePriceRange(dataRange);
        if (!current || !data) {
          return 0;
        }
        var dataSpan = getPriceRangeSpan(data);
        if (!(dataSpan > 0)) {
          return 0;
        }
        var overlapFrom = Math.max(current.from, data.from);
        var overlapTo = Math.min(current.to, data.to);
        var overlapSpan = Math.max(0, overlapTo - overlapFrom);
        return overlapSpan / dataSpan;
      }

      function resolvePriceRangePixelCompression(range) {
        var normalized = normalizePriceRange(range);
        if (!normalized || !series || typeof series.priceToCoordinate !== 'function') {
          return null;
        }
        var fromCoordinate = series.priceToCoordinate(normalized.from);
        var toCoordinate = series.priceToCoordinate(normalized.to);
        if (
          typeof fromCoordinate !== 'number' ||
          typeof toCoordinate !== 'number' ||
          !isFinite(fromCoordinate) ||
          !isFinite(toCoordinate)
        ) {
          return null;
        }
        var metrics = resolvePrimaryPaneMetrics();
        var plotHeight =
          metrics && typeof metrics.plotHeight === 'number' && isFinite(metrics.plotHeight) && metrics.plotHeight > 0
            ? metrics.plotHeight
            : 0;
        if (!(plotHeight > 0)) {
          return null;
        }
        var pixelSpan = Math.abs(toCoordinate - fromCoordinate);
        var minPixelSpan = Math.max(
          PRICE_SCALE_HEALTH_MIN_VISIBLE_PIXEL_SPAN,
          plotHeight * PRICE_SCALE_HEALTH_MIN_VISIBLE_PIXEL_RATIO
        );
        return {
          pixelSpan: pixelSpan,
          minPixelSpan: minPixelSpan,
          collapsed: pixelSpan < minPixelSpan,
        };
      }

      function getBarPriceCenter(bar) {
        if (!bar) return NaN;
        if (typeof bar.close === 'number' && isFinite(bar.close)) return bar.close;
        if (typeof bar.value === 'number' && isFinite(bar.value)) return bar.value;
        if (typeof bar.open === 'number' && isFinite(bar.open)) return bar.open;
        return NaN;
      }

      function makePaddedPriceRange(minPrice, maxPrice) {
        if (!isFinite(minPrice) || !isFinite(maxPrice)) {
          return null;
        }
        var span = maxPrice - minPrice;
        // MT5-parity tight fit. The old 8% pad left a wide empty band above/
        // below the candles, so an old trade entry sitting just outside the
        // candle lows stayed inside the pane and looked glued to the bottom
        // edge. MT5 auto-scales tight to the candles, which pushes such
        // markers fully off-pane (hidden) until the user scrolls to them.
        var padding = Math.max(span * 0.02, Math.abs(maxPrice || 1) * 0.0002);
        if (!(padding > 0)) padding = 1;
        return {
          from: minPrice - padding,
          to: maxPrice + padding,
        };
      }

      function resolveTradeOverlayPaddingRatio(overlayCount) {
        var count = Math.max(1, Math.min(8, Math.floor(overlayCount || 1)));
        return Math.min(0.32, 0.12 + count * 0.025);
      }

      function makeTradeOverlayPaddedPriceRange(minPrice, maxPrice, overlayCount) {
        if (!isFinite(minPrice) || !isFinite(maxPrice)) {
          return null;
        }
        var span = maxPrice - minPrice;
        if (!(span > 0)) {
          span = Math.max(Math.abs(maxPrice || minPrice || 1) * 0.0002, 1);
        }
        var padding = Math.max(
          span * resolveTradeOverlayPaddingRatio(overlayCount),
          Math.abs(maxPrice || minPrice || 1) * 0.0002
        );
        if (!(padding > 0)) padding = 1;
        return normalizePriceRange({
          from: minPrice - padding,
          to: maxPrice + padding,
        });
      }

      function collectFiniteBarPrices(bars) {
        var prices = [];
        if (!bars || bars.length === 0) {
          return prices;
        }
        for (var i = 0; i < bars.length; i += 1) {
          var bar = bars[i];
          if (!bar) continue;
          var candidates = [
            bar.open,
            bar.high,
            bar.low,
            bar.close,
            bar.value,
          ];
          for (var p = 0; p < candidates.length; p += 1) {
            var price = candidates[p];
            if (typeof price === 'number' && isFinite(price)) {
              prices.push(price);
            }
          }
        }
        return prices;
      }

      function resolveTrimmedPriceRangeFromBars(bars) {
        var prices = collectFiniteBarPrices(bars);
        if (prices.length < PRICE_SCALE_ROBUST_TRIM_MIN_VALUES) {
          return null;
        }
        prices.sort(function(left, right) { return left - right; });
        var trimCount = Math.max(1, Math.floor(prices.length * PRICE_SCALE_ROBUST_TRIM_RATIO));
        if (prices.length - trimCount * 2 < Math.floor(PRICE_SCALE_ROBUST_TRIM_MIN_VALUES / 2)) {
          return null;
        }
        var minPrice = prices[trimCount];
        var maxPrice = prices[prices.length - 1 - trimCount];
        if (!(maxPrice > minPrice)) {
          return null;
        }
        return makePaddedPriceRange(minPrice, maxPrice);
      }

      function resolvePriceRangeFromBars(bars) {
        if (!bars || bars.length === 0) {
          return null;
        }

        var minPrice = Infinity;
        var maxPrice = -Infinity;
        for (var i = 0; i < bars.length; i += 1) {
          var bar = bars[i];
          if (!bar) continue;
          var high = typeof bar.high === 'number' ? bar.high : (typeof bar.value === 'number' ? bar.value : NaN);
          var low = typeof bar.low === 'number' ? bar.low : (typeof bar.value === 'number' ? bar.value : NaN);
          var open = typeof bar.open === 'number' ? bar.open : high;
          var close = typeof bar.close === 'number' ? bar.close : high;
          if (isFinite(high)) maxPrice = Math.max(maxPrice, high);
          if (isFinite(low)) minPrice = Math.min(minPrice, low);
          if (isFinite(open)) {
            minPrice = Math.min(minPrice, open);
            maxPrice = Math.max(maxPrice, open);
          }
          if (isFinite(close)) {
            minPrice = Math.min(minPrice, close);
            maxPrice = Math.max(maxPrice, close);
          }
        }

        if (!isFinite(minPrice) || !isFinite(maxPrice)) {
          return null;
        }

        return makePaddedPriceRange(minPrice, maxPrice);
      }

      function getMarketPriceBadgeValues() {
        var prices = [];
        if (typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0) {
          prices.push(lastLivePrice);
        }
        return prices;
      }

      function isMarketPriceNearRange(price, range) {
        var normalized = normalizePriceRange(range);
        if (!normalized || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return false;
        }
        if (price >= normalized.from && price <= normalized.to) {
          return true;
        }
        var span = getPriceRangeSpan(normalized);
        if (!(span > 0)) {
          return false;
        }
        var distance = price < normalized.from
          ? normalized.from - price
          : price - normalized.to;
        return distance <= span * 4;
      }

      function isTradeOverlayScaleLine(line) {
        if (!line || typeof line.id !== 'string') {
          return false;
        }
        return /^(open-|order-entry-|order-stop-limit-|order-sl-|order-tp-|sl-|tp-|chart-trade-)/.test(line.id);
      }

      function isPendingOrderDraftLine(line) {
        return !!line && (
          line.id === 'chart-trade-entry-preview' ||
          line.id === 'chart-trade-stop-limit-preview'
        );
      }

      function shouldRenderRightAxisTradePriceBox(line) {
        if (!line || typeof line.id !== 'string') {
          return false;
        }
        if (/^(open-|order-entry-|order-stop-limit-|order-sl-|order-tp-|sl-|tp-)/.test(line.id)) {
          return true;
        }
        return isPendingOrderDraftLine(line) ||
          line.id === 'chart-trade-sl-preview' || line.id === 'chart-trade-tp-preview';
      }

      function isTradeOverlayNearScaleRange(price, range) {
        var normalized = normalizePriceRange(range);
        if (!normalized || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return false;
        }
        if (price >= normalized.from && price <= normalized.to) {
          return true;
        }
        var span = getPriceRangeSpan(normalized);
        if (!(span > 0)) {
          return false;
        }
        var referencePrice = Math.max(
          Math.abs(price),
          Math.abs(normalized.from),
          Math.abs(normalized.to),
          1
        );
        var distance = price < normalized.from
          ? normalized.from - price
          : price - normalized.to;
        var maxDistance = Math.max(span * 4, referencePrice * 0.005);
        return distance <= maxDistance;
      }

      function getTradeOverlayPriceValues() {
        var overlayLines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
          ? _overlayPayload.priceLines
          : [];
        var prices = [];
        for (var i = 0; i < overlayLines.length; i += 1) {
          var line = overlayLines[i];
          if (!isTradeOverlayScaleLine(line)) continue;
          var price = Number(line.price);
          if (isFinite(price) && price > 0) {
            prices.push(price);
          }
        }
        return prices;
      }

      function getTradeOverlayPriceValuesForScale(range) {
        var overlayPrices = getTradeOverlayPriceValues();
        var normalized = normalizePriceRange(range);
        if (!normalized) {
          return overlayPrices;
        }
        var prices = [];
        for (var i = 0; i < overlayPrices.length; i += 1) {
          if (isTradeOverlayNearScaleRange(overlayPrices[i], normalized)) {
            prices.push(overlayPrices[i]);
          }
        }
        return prices;
      }

      function shouldCreateOverlayNativePriceLine(line) {
        if (!line || typeof line.price !== 'number' || !isFinite(line.price) || line.price <= 0 || !line.id) {
          return false;
        }
        // Trade entries are drawn by the custom DOM overlay so their labels and
        // dotted lines stay attached to the chart without stretching candle
        // autoscale when an entry sits far away from the active price.
        if (
          isTradeOverlayScaleLine(line) ||
          line.labelPlacement === 'line' ||
          (typeof line.dragKey === 'string' && line.dragKey)
        ) {
          return false;
        }
        return true;
      }

      function countOverlayNativePriceLines(lines) {
        var overlayLines = Array.isArray(lines) ? lines : [];
        var count = 0;
        for (var i = 0; i < overlayLines.length; i += 1) {
          if (shouldCreateOverlayNativePriceLine(overlayLines[i])) {
            count += 1;
          }
        }
        return count;
      }

      function isTradeOverlayNearRangeEdge(price, minPrice, maxPrice) {
        if (typeof price !== 'number' || !isFinite(price)) {
          return false;
        }
        var span = maxPrice - minPrice;
        if (!(span > 0)) {
          return true;
        }
        var edgeDistance = Math.max(span * 0.12, Math.abs(maxPrice || minPrice || 1) * 0.0002);
        return price - minPrice <= edgeDistance || maxPrice - price <= edgeDistance;
      }

      function expandPriceRangeForTradeOverlays(range) {
        var normalized = normalizePriceRange(range);
        var overlayPrices = getTradeOverlayPriceValuesForScale(normalized);
        if (overlayPrices.length === 0) {
          return normalized || range;
        }
        var minPrice = normalized ? normalized.from : overlayPrices[0];
        var maxPrice = normalized ? normalized.to : overlayPrices[0];
        var expanded = !normalized;
        for (var i = 0; i < overlayPrices.length; i += 1) {
          var price = overlayPrices[i];
          if (price < minPrice) {
            minPrice = price;
            expanded = true;
          } else if (price > maxPrice) {
            maxPrice = price;
            expanded = true;
          }
        }
        var overlayNearEdge = false;
        for (var edgeIndex = 0; edgeIndex < overlayPrices.length; edgeIndex += 1) {
          if (isTradeOverlayNearRangeEdge(overlayPrices[edgeIndex], minPrice, maxPrice)) {
            overlayNearEdge = true;
            break;
          }
        }
        return expanded || overlayNearEdge || overlayPrices.length > 1
          ? makeTradeOverlayPaddedPriceRange(minPrice, maxPrice, overlayPrices.length)
          : normalized;
      }

      function rangeContainsTradeOverlays(range) {
        var normalized = normalizePriceRange(range);
        if (!normalized) {
          return true;
        }
        var overlayPrices = getTradeOverlayPriceValues();
        if (overlayPrices.length === 0) {
          return true;
        }
        var buffer = resolveMarketPriceBadgeRecoveryBuffer(normalized);
        for (var i = 0; i < overlayPrices.length; i += 1) {
          var price = overlayPrices[i];
          if (!isTradeOverlayNearScaleRange(price, normalized)) {
            continue;
          }
          if (price < normalized.from - buffer || price > normalized.to + buffer) {
            return false;
          }
        }
        return true;
      }

      function buildOverlayAwareAutoscaleInfo(baseImplementation) {
        var baseInfo = null;
        try {
          baseInfo = typeof baseImplementation === 'function' ? baseImplementation() : null;
        } catch (_baseScaleErr) {
          baseInfo = null;
        }
        var implementationRange = baseInfo && baseInfo.priceRange
          ? { from: baseInfo.priceRange.minValue, to: baseInfo.priceRange.maxValue }
          : null;
        var visibleCandleRange = resolveVisibleCandleDataPriceRange();
        var baseRange = isValidPriceRange(visibleCandleRange)
          ? visibleCandleRange
          : implementationRange;
        var expandedRange = capDefaultPriceRangeToMaxLabelGap(
          expandPriceRangeForMarketPriceBadges(baseRange)
        );
        if (!isValidPriceRange(expandedRange)) {
          return baseInfo;
        }
        var nextInfo = baseInfo && typeof baseInfo === 'object' ? Object.assign({}, baseInfo) : {};
        nextInfo.priceRange = {
          minValue: expandedRange.from,
          maxValue: expandedRange.to,
        };
        // FIX (Chart Shrinking Up/Down - Part 1):
        // When trade markers (createSeriesMarkers) are attached to the series,
        // Lightweight Charts adds extra top/bottom pixel margins inside baseImplementation().
        // Zeroing nextInfo.margins ensures autoscale and setVisibleRange use the exact
        // same vertical pixel height so candles never shrink or jump when overlays update.
        nextInfo.margins = {
          above: 0,
          below: 0,
        };
        return nextInfo;
      }
      var DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP = 5;
      // Cache the last capped default price range so small live tick fluctuations
      // do not re-snap the vertical window on every tick and make the chart bounce.
      var lastCappedDefaultPriceRange = null;
      var lastCappedDefaultMaxVisibleSpan = 0;

      function resolveRightPriceScaleMarginFractions() {
        var priceScaleApi = getRightPriceScaleApi();
        var priceScaleOptions =
          priceScaleApi && typeof priceScaleApi.options === 'function'
            ? priceScaleApi.options()
            : null;
        var fallbackMargins =
          typeof shouldUseMoveBarsPane === 'function' && typeof resolvePrimaryPriceScaleMargins === 'function'
            ? resolvePrimaryPriceScaleMargins(shouldUseMoveBarsPane())
            : { top: 0.16, bottom: 0.24 };
        var scaleMargins =
          priceScaleOptions && priceScaleOptions.scaleMargins
            ? priceScaleOptions.scaleMargins
            : fallbackMargins;
        var topMargin =
          scaleMargins && typeof scaleMargins.top === 'number' && isFinite(scaleMargins.top)
            ? Math.max(0, Math.min(0.95, scaleMargins.top))
            : 0;
        var bottomMargin =
          scaleMargins && typeof scaleMargins.bottom === 'number' && isFinite(scaleMargins.bottom)
            ? Math.max(0, Math.min(0.95, scaleMargins.bottom))
            : 0;
        return {
          top: topMargin,
          bottom: bottomMargin,
          candleHeightRatio: Math.max(0.05, 1 - topMargin - bottomMargin),
        };
      }

      function resolveRightPriceScaleCoordinateProjectionRatio(metrics) {
        var resolvedMetrics = metrics || resolveFallbackPlotMetrics();
        var plotHeight = Math.max(
          1,
          Number(resolvedMetrics && (resolvedMetrics.plotHeight || resolvedMetrics.paneHeight)) || 480
        );
        var labelSpanPx = Math.max(1, plotHeight - RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT);
        var margins = resolveRightPriceScaleMarginFractions();
        var candlePlotHeightPx = Math.max(1, plotHeight * margins.candleHeightRatio);
        return labelSpanPx / candlePlotHeightPx;
      }

      function resolveDefaultPriceScaleAnchorPrice(normalizedRange, visibleBars) {
        var bars = Array.isArray(visibleBars) && visibleBars.length > 0
          ? visibleBars
          : getVisibleBackendCandleBars();
        var lastBar = bars && bars.length > 0
          ? bars[bars.length - 1]
          : (lastRawSeriesData && lastRawSeriesData.length > 0
            ? lastRawSeriesData[lastRawSeriesData.length - 1]
            : null);
        var lastBarPrice = lastBar
          ? (typeof lastBar.close === 'number' && isFinite(lastBar.close)
            ? lastBar.close
            : getBarPriceCenter(lastBar))
          : NaN;
        if (
          typeof lastLivePrice === 'number' &&
          isFinite(lastLivePrice) &&
          lastLivePrice > 0 &&
          (!normalizedRange || isMarketPriceNearRange(lastLivePrice, normalizedRange))
        ) {
          return lastLivePrice;
        }
        if (isFinite(lastBarPrice) && lastBarPrice > 0) {
          return lastBarPrice;
        }
        return normalizedRange ? (normalizedRange.from + normalizedRange.to) / 2 : NaN;
      }

      function capDefaultPriceRangeToMaxLabelGap(range, visibleBars) {
        var normalized = normalizePriceRange(range);
        if (!normalized) {
          return range;
        }
        var currentSpan = getPriceRangeSpan(normalized);
        if (!(currentSpan > 0)) {
          return normalized;
        }
        var metrics = resolveFallbackPlotMetrics();
        var intervals = Math.max(1, resolveRightPriceScaleFallbackLabelCount(metrics) - 1);
        var projectionRatio = resolveRightPriceScaleCoordinateProjectionRatio(metrics);
        if (!(projectionRatio > 0) || !isFinite(projectionRatio)) {
          projectionRatio = 1;
        }
        var maxCoordinateSpan = DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP * intervals;
        var maxVisibleSpan = maxCoordinateSpan / projectionRatio;
        var anchorPrice = resolveDefaultPriceScaleAnchorPrice(normalized, visibleBars);
        if (typeof anchorPrice !== 'number' || !isFinite(anchorPrice)) {
          anchorPrice = (normalized.from + normalized.to) / 2;
        }
        var actualCandleRange = null;
        if (Array.isArray(visibleBars) && visibleBars.length > 0) {
          var barMin = Infinity;
          var barMax = -Infinity;
          for (var bIdx = 0; bIdx < visibleBars.length; bIdx += 1) {
            var bar = visibleBars[bIdx];
            if (!bar) continue;
            var lowVal = typeof bar.low === 'number' && isFinite(bar.low) ? bar.low : (typeof bar.value === 'number' && isFinite(bar.value) ? bar.value : bar.close);
            var highVal = typeof bar.high === 'number' && isFinite(bar.high) ? bar.high : (typeof bar.value === 'number' && isFinite(bar.value) ? bar.value : bar.close);
            if (typeof lowVal === 'number' && isFinite(lowVal) && lowVal < barMin) barMin = lowVal;
            if (typeof highVal === 'number' && isFinite(highVal) && highVal > barMax) barMax = highVal;
          }
          if (isFinite(barMin) && isFinite(barMax) && barMax > barMin) {
            actualCandleRange = { from: barMin, to: barMax };
          }
        } else if (typeof resolveVisibleCandleDataPriceRange === 'function') {
          actualCandleRange = resolveVisibleCandleDataPriceRange();
        }
        var actualCandleSpan = isValidPriceRange(actualCandleRange)
          ? getPriceRangeSpan(actualCandleRange)
          : 0;
        // High-priced instruments (e.g. BTCUSD ~55k-100k, US30, NAS100) and wide
        // multi-hour/daily candle spans naturally exceed the 5-unit right-axis tick cap.
        // Never crush their visible candle range down to 5/tick.
        var isHighPricedInstrument =
          typeof anchorPrice === 'number' && isFinite(anchorPrice) && anchorPrice > 6000;
        var visibleCandlesExceedCap =
          actualCandleSpan > 0 && maxVisibleSpan > 0 && actualCandleSpan * 1.15 > maxVisibleSpan;
        if (isHighPricedInstrument || visibleCandlesExceedCap) {
          lastCappedDefaultPriceRange = {
            from: normalized.from,
            to: normalized.to,
          };
          lastCappedDefaultMaxVisibleSpan = currentSpan;
          return normalized;
        }
        var needsSpanCap = maxVisibleSpan > 0 && currentSpan > maxVisibleSpan;
        var rawTargetSpan = needsSpanCap ? maxVisibleSpan : currentSpan;
        // Keep the vertical price span stable during live ticks as long as the raw span
        // stays within 12% of the cached span so candles never shrink or stretch on ticks.
        var effectiveSpan = rawTargetSpan;
        if (
          lastCappedDefaultMaxVisibleSpan > 0 &&
          Math.abs(rawTargetSpan - lastCappedDefaultMaxVisibleSpan) <= lastCappedDefaultMaxVisibleSpan * 0.12
        ) {
          effectiveSpan = needsSpanCap
            ? lastCappedDefaultMaxVisibleSpan
            : Math.max(currentSpan, lastCappedDefaultMaxVisibleSpan);
        }
        var liveBadgePrice =
          typeof lastLivePrice === 'number' &&
          isFinite(lastLivePrice) &&
          lastLivePrice > 0 &&
          isMarketPriceNearRange(lastLivePrice, normalized)
            ? lastLivePrice
            : anchorPrice;
        // Frame all visible candles cleanly from left to right inside the primary candle
        // band (between the top OHLC header margin and the bottom volume-clearance margin).
        // Never shift [from, to] around liveBadgePrice in a way that pushes real visible
        // candles down into the volume histogram or up into the OHLC header.
        if (isValidPriceRange(lastCappedDefaultPriceRange)) {
          var cachedSpan = getPriceRangeSpan(lastCappedDefaultPriceRange);
          var candlesFitCachedRange = needsSpanCap
            ? (
                !isValidPriceRange(actualCandleRange) ||
                (
                  actualCandleRange.from >= lastCappedDefaultPriceRange.from &&
                  actualCandleRange.to <= lastCappedDefaultPriceRange.to
                )
              )
            : (
                normalized.from >= lastCappedDefaultPriceRange.from &&
                normalized.to <= lastCappedDefaultPriceRange.to
              );
          if (
            cachedSpan > 0 &&
            Math.abs(rawTargetSpan - cachedSpan) <= cachedSpan * 0.12 &&
            candlesFitCachedRange &&
            liveBadgePrice >= lastCappedDefaultPriceRange.from &&
            liveBadgePrice <= lastCappedDefaultPriceRange.to
          ) {
            return {
              from: lastCappedDefaultPriceRange.from,
              to: lastCappedDefaultPriceRange.to,
            };
          }
        }
        var from;
        var to;
        if (!needsSpanCap) {
          var visibleCenter = (normalized.from + normalized.to) / 2;
          from = visibleCenter - effectiveSpan / 2;
          to = visibleCenter + effectiveSpan / 2;
          if (from > normalized.from) {
            var shiftDown = from - normalized.from;
            from -= shiftDown;
            to -= shiftDown;
          }
          if (to < normalized.to) {
            var shiftUp = normalized.to - to;
            from += shiftUp;
            to += shiftUp;
          }
        } else {
          var capCenter = isValidPriceRange(actualCandleRange)
            ? (actualCandleRange.from + actualCandleRange.to) / 2
            : liveBadgePrice;
          from = capCenter - effectiveSpan / 2;
          to = capCenter + effectiveSpan / 2;
          var liveGuard = effectiveSpan * 0.15;
          if (liveBadgePrice > to - liveGuard) {
            var raiseBy = liveBadgePrice - (to - liveGuard);
            from += raiseBy;
            to += raiseBy;
          } else if (liveBadgePrice < from + liveGuard) {
            var lowerBy = (from + liveGuard) - liveBadgePrice;
            from -= lowerBy;
            to -= lowerBy;
          }
        }
        var cappedRange = normalizePriceRange({ from: from, to: to });
        if (isValidPriceRange(cappedRange)) {
          lastCappedDefaultPriceRange = {
            from: cappedRange.from,
            to: cappedRange.to,
          };
          lastCappedDefaultMaxVisibleSpan = effectiveSpan;
        }
        return cappedRange;
      }

      function expandPriceRangeForMarketPriceBadges(range) {
        var normalized = normalizePriceRange(range);
        if (!normalized) {
          return range;
        }
        var marketPrices = getMarketPriceBadgeValues();
        if (marketPrices.length === 0) {
          return capDefaultPriceRangeToMaxLabelGap(normalized);
        }
        var minPrice = normalized.from;
        var maxPrice = normalized.to;
        var span = getPriceRangeSpan(normalized);
        var maxQuoteDistance = span * 4;
        var expanded = false;
        for (var i = 0; i < marketPrices.length; i += 1) {
          var price = marketPrices[i];
          if (price < minPrice && minPrice - price <= maxQuoteDistance) {
            minPrice = price;
            expanded = true;
          } else if (price > maxPrice && price - maxPrice <= maxQuoteDistance) {
            maxPrice = price;
            expanded = true;
          }
        }
        return expanded ? makePaddedPriceRange(minPrice, maxPrice) : capDefaultPriceRangeToMaxLabelGap(normalized);
      }

      function resolveMarketPriceBadgeRecoveryBuffer(range) {
        var normalized = normalizePriceRange(range);
        if (!normalized) {
          return 0;
        }
        var span = getPriceRangeSpan(normalized);
        if (!(span > 0)) {
          return 0;
        }
        var configuredDecimals = resolveRightPriceScaleFallbackConfiguredDecimals();
        var minimumStep =
          typeof configuredDecimals === 'number' && isFinite(configuredDecimals)
            ? (configuredDecimals > 0 ? Math.pow(10, -configuredDecimals) : 1)
            : 0;
        return Math.max(minimumStep * 2, span * MARKET_PRICE_BADGE_RECOVERY_BUFFER_RATIO);
      }

      function rangeContainsMarketPriceBadges(range, referenceRange) {
        var normalized = normalizePriceRange(range);
        if (!normalized) {
          return true;
        }
        var reference = normalizePriceRange(referenceRange);
        var marketPrices = getMarketPriceBadgeValues();
        var recoveryBuffer = resolveMarketPriceBadgeRecoveryBuffer(reference || normalized);
        for (var i = 0; i < marketPrices.length; i += 1) {
          var price = marketPrices[i];
          if (reference && !isMarketPriceNearRange(price, reference)) {
            continue;
          }
          if (price < normalized.from - recoveryBuffer || price > normalized.to + recoveryBuffer) {
            return false;
          }
        }
        return true;
      }

      function resolveMarketAnchoredVisiblePriceRange(visibleBars, rawRange) {
        if (!visibleBars || visibleBars.length === 0 || !isValidPriceRange(rawRange)) {
          return null;
        }
        var rawSpan = getPriceRangeSpan(rawRange);
        if (!(rawSpan > 0)) {
          return null;
        }
        var marketPrices = getMarketPriceBadgeValues();
        if (marketPrices.length === 0) {
          return null;
        }

        var bestBars = [];
        for (var marketIndex = 0; marketIndex < marketPrices.length; marketIndex += 1) {
          var marketPrice = marketPrices[marketIndex];
          var tolerance = Math.max(
            Math.abs(marketPrice) * PRICE_SCALE_ROBUST_MARKET_CLUSTER_RELATIVE_TOLERANCE,
            1e-9
          );
          var candidateBars = [];
          for (var barIndex = 0; barIndex < visibleBars.length; barIndex += 1) {
            var bar = visibleBars[barIndex];
            var center = getBarPriceCenter(bar);
            if (isFinite(center) && Math.abs(center - marketPrice) <= tolerance) {
              candidateBars.push(bar);
            }
          }
          if (candidateBars.length > bestBars.length) {
            bestBars = candidateBars;
          }
        }

        if (bestBars.length < PRICE_SCALE_ROBUST_MARKET_CLUSTER_MIN_BARS) {
          return null;
        }

        var marketRange = resolvePriceRangeFromBars(bestBars);
        if (!isValidPriceRange(marketRange)) {
          return null;
        }
        var marketSpan = getPriceRangeSpan(marketRange);
        return rawSpan > marketSpan * PRICE_SCALE_ROBUST_MARKET_CLUSTER_SPAN_MULTIPLE
          ? marketRange
          : null;
      }

      function includeLatestBarInPriceRange(candidateRange, visibleBars) {
        if (!isValidPriceRange(candidateRange) || !visibleBars || visibleBars.length === 0) {
          return candidateRange;
        }
        var lastBar = visibleBars[visibleBars.length - 1];
        var minPrice = candidateRange.from;
        var maxPrice = candidateRange.to;
        if (lastBar) {
          var lastLow = typeof lastBar.low === 'number' && isFinite(lastBar.low) && lastBar.low > 0
            ? lastBar.low
            : (typeof lastBar.close === 'number' && isFinite(lastBar.close) && lastBar.close > 0 ? lastBar.close : null);
          var lastHigh = typeof lastBar.high === 'number' && isFinite(lastBar.high) && lastBar.high > 0
            ? lastBar.high
            : (typeof lastBar.close === 'number' && isFinite(lastBar.close) && lastBar.close > 0 ? lastBar.close : null);
          var lastClose = typeof lastBar.close === 'number' && isFinite(lastBar.close) && lastBar.close > 0
            ? lastBar.close
            : null;
          if (lastLow !== null) minPrice = Math.min(minPrice, lastLow);
          if (lastHigh !== null) maxPrice = Math.max(maxPrice, lastHigh);
          if (lastClose !== null) {
            minPrice = Math.min(minPrice, lastClose);
            maxPrice = Math.max(maxPrice, lastClose);
          }
        }
        if (marketPriceLinesVisible && typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0) {
          minPrice = Math.min(minPrice, lastLivePrice);
          maxPrice = Math.max(maxPrice, lastLivePrice);
        }
        return normalizePriceRange({ from: minPrice, to: maxPrice }) || candidateRange;
      }

      function resolveRobustVisiblePriceRange(visibleBars, rawRange) {
        if (!visibleBars || visibleBars.length === 0 || !isValidPriceRange(rawRange)) {
          return rawRange;
        }
        var rawSpan = getPriceRangeSpan(rawRange);

        var marketAnchoredRange = resolveMarketAnchoredVisiblePriceRange(visibleBars, rawRange);
        if (marketAnchoredRange) {
          return includeLatestBarInPriceRange(marketAnchoredRange, visibleBars);
        }

        var trimmedRange = resolveTrimmedPriceRangeFromBars(visibleBars);
        var trimmedSpan = getPriceRangeSpan(trimmedRange);
        if (trimmedRange && trimmedSpan > 0 && rawSpan > trimmedSpan * PRICE_SCALE_ROBUST_TRIM_SPAN_MULTIPLE) {
          return includeLatestBarInPriceRange(trimmedRange, visibleBars);
        }

        if (visibleBars.length < PRICE_SCALE_ROBUST_CLUSTER_MIN_BARS) {
          return rawRange;
        }

        var centers = [];
        for (var i = 0; i < visibleBars.length; i += 1) {
          var center = getBarPriceCenter(visibleBars[i]);
          if (isFinite(center) && center > 0) {
            centers.push(center);
          }
        }
        if (centers.length < PRICE_SCALE_ROBUST_CLUSTER_MIN_BARS) {
          return rawRange;
        }

        centers.sort(function(left, right) { return left - right; });
        var bestStart = 0;
        var bestEnd = 0;
        var start = 0;
        for (var end = 0; end < centers.length; end += 1) {
          while (
            start < end &&
            centers[end] - centers[start] >
              Math.max(Math.abs(centers[start]) * PRICE_SCALE_ROBUST_CLUSTER_RELATIVE_TOLERANCE, 1e-9)
          ) {
            start += 1;
          }
          if (end - start > bestEnd - bestStart) {
            bestStart = start;
            bestEnd = end;
          }
        }

        var keepCount = bestEnd - bestStart + 1;
        if (keepCount < PRICE_SCALE_ROBUST_CLUSTER_MIN_BARS) {
          return rawRange;
        }
        if (keepCount / centers.length < PRICE_SCALE_ROBUST_CLUSTER_KEEP_RATIO) {
          return rawRange;
        }

        var clusterMin = centers[bestStart];
        var clusterMax = centers[bestEnd];
        var clusterBars = [];
        for (var barIndex = 0; barIndex < visibleBars.length; barIndex += 1) {
          var barCenter = getBarPriceCenter(visibleBars[barIndex]);
          if (isFinite(barCenter) && barCenter >= clusterMin && barCenter <= clusterMax) {
            clusterBars.push(visibleBars[barIndex]);
          }
        }

        var clusterRange = resolvePriceRangeFromBars(clusterBars);
        if (!isValidPriceRange(clusterRange)) {
          return rawRange;
        }

        var clusterTrimmedRange = resolveTrimmedPriceRangeFromBars(clusterBars);
        var clusterTrimmedSpan = getPriceRangeSpan(clusterTrimmedRange);
        if (
          clusterTrimmedRange &&
          clusterTrimmedSpan > 0 &&
          rawSpan > clusterTrimmedSpan * PRICE_SCALE_ROBUST_TRIM_SPAN_MULTIPLE
        ) {
          return includeLatestBarInPriceRange(clusterTrimmedRange, visibleBars);
        }

        var clusterSpan = getPriceRangeSpan(clusterRange);
        return rawSpan > clusterSpan * PRICE_SCALE_ROBUST_CLUSTER_SPAN_MULTIPLE
          ? includeLatestBarInPriceRange(clusterRange, visibleBars)
          : rawRange;
      }

      function getVisibleBackendCandleBars() {
        if (!lastRawSeriesData || lastRawSeriesData.length === 0) {
          return [];
        }

        var fromIndex = 0;
        var toIndex = lastRawSeriesData.length - 1;
        try {
          var logicalRange =
            chart && typeof chart.timeScale === 'function' &&
            chart.timeScale() &&
            typeof chart.timeScale().getVisibleLogicalRange === 'function'
              ? chart.timeScale().getVisibleLogicalRange()
              : null;
          if (
            logicalRange &&
            typeof logicalRange.from === 'number' &&
            typeof logicalRange.to === 'number' &&
            isFinite(logicalRange.from) &&
            isFinite(logicalRange.to)
          ) {
            fromIndex = Math.max(0, Math.floor(logicalRange.from));
            toIndex = Math.min(lastRawSeriesData.length - 1, Math.ceil(logicalRange.to));
          }
        } catch (_e) {}

        if (toIndex < fromIndex) {
          var fallbackCount = Math.max(1, getRecentVisibleBars(lastRawSeriesData.length) || 40);
          if (logicalRange && typeof logicalRange.from === 'number' && logicalRange.from > lastRawSeriesData.length - 1) {
            fromIndex = Math.max(0, lastRawSeriesData.length - fallbackCount);
            toIndex = lastRawSeriesData.length - 1;
          } else {
            fromIndex = 0;
            toIndex = Math.min(lastRawSeriesData.length - 1, fallbackCount - 1);
          }
        }

        var visibleBars = [];
        for (var i = fromIndex; i <= toIndex; i += 1) {
          var bar = lastRawSeriesData[i];
          if (bar) {
            visibleBars.push(bar);
          }
        }
        return visibleBars;
      }

      function resolveVisibleCandleDataPriceRange() {
        var visibleBars = getVisibleBackendCandleBars();
        if (!visibleBars || visibleBars.length === 0) {
          return null;
        }
        var rawRange = resolvePriceRangeFromBars(visibleBars);
        return resolveRobustVisiblePriceRange(visibleBars, rawRange);
      }

      function resolvePriceRangeFromVisibleData(includeMarketPriceBadges) {
        var robustRange = resolveVisibleCandleDataPriceRange();
        return capDefaultPriceRangeToMaxLabelGap(
          includeMarketPriceBadges === false
            ? robustRange
            : expandPriceRangeForMarketPriceBadges(robustRange)
        );
      }

      function resolveVerticalPanStartPriceRange() {
        var priceScaleApi = getRightPriceScaleApi();
        var currentRange =
          priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function'
            ? priceScaleApi.getVisibleRange()
            : null;
        if (isValidPriceRange(currentRange)) {
          return currentRange;
        }
        return resolvePriceRangeFromVisibleData(false);
      }

      function enableRightPriceAutoScale() {
        clearManualPriceScaleState();
        var priceScaleApi = getRightPriceScaleApi();
        if (!priceScaleApi) {
          return;
        }
        applyRightPriceScaleLayoutOptions();
        try {
          if (typeof priceScaleApi.applyOptions === 'function') {
            priceScaleApi.applyOptions({ autoScale: true });
          }
        } catch (_e1) {}
        try {
          if (typeof priceScaleApi.setAutoScale === 'function') {
            priceScaleApi.setAutoScale(true);
          }
        } catch (_e2) {}
      }

      function disableRightPriceAutoScaleForCurrentRange(preferredRange) {
        var priceScaleApi = getRightPriceScaleApi();
        if (!priceScaleApi) {
          return;
        }
        var targetRange = normalizePriceRange(preferredRange);
        if (!targetRange && typeof priceScaleApi.getVisibleRange === 'function') {
          try {
            targetRange = normalizePriceRange(priceScaleApi.getVisibleRange());
          } catch (_getRangeErr) {}
        }
        if (!targetRange) {
          targetRange = normalizePriceRange(
            capDefaultPriceRangeToMaxLabelGap(
              expandPriceRangeForMarketPriceBadges(resolvePriceRangeFromVisibleData(false))
            )
          );
        }
        applyRightPriceScaleLayoutOptions();
        try {
          if (typeof priceScaleApi.applyOptions === 'function') {
            priceScaleApi.applyOptions({ autoScale: false });
          }
        } catch (_e1) {}
        try {
          if (typeof priceScaleApi.setAutoScale === 'function') {
            priceScaleApi.setAutoScale(false);
          }
        } catch (_e2) {}
        if (targetRange && typeof priceScaleApi.setVisibleRange === 'function') {
          try {
            priceScaleApi.setVisibleRange({ from: targetRange.from, to: targetRange.to });
          } catch (_e3) {}
        }
      }

      function syncRightPriceAutoScalePreference(preferredRange) {
        if (chartAutoScaleEnabled === true) {
          enableRightPriceAutoScale();
          return;
        }
        disableRightPriceAutoScaleForCurrentRange(preferredRange);
      }

      function setRecoveredRightPriceRange(range) {
        var recoveredRange = normalizePriceRange(range);
        if (!recoveredRange) {
          return;
        }
        var priceScaleApi = getRightPriceScaleApi();
        if (!priceScaleApi) {
          return;
        }
        manualPriceScaleRangeActive = false;
        clearManualVerticalPanRange();
        // Frame the recovered candle range and honor the user's Auto-scale
        // preference (OFF by default on first app open, ON only when enabled).
        var shouldKeepAutoScale = chartAutoScaleEnabled === true;
        try {
          if (typeof priceScaleApi.setVisibleRange === 'function') {
            priceScaleApi.setVisibleRange({ from: recoveredRange.from, to: recoveredRange.to });
          }
          if (typeof priceScaleApi.applyOptions === 'function') {
            priceScaleApi.applyOptions({ autoScale: shouldKeepAutoScale });
          }
          if (typeof priceScaleApi.setAutoScale === 'function') {
            priceScaleApi.setAutoScale(shouldKeepAutoScale);
          }
        } catch (_e) {}
      }

      function clearFreshSeriesVerticalCenterState() {
        if (freshSeriesVerticalCenterRaf) {
          try { cancelAnimationFrame(freshSeriesVerticalCenterRaf); } catch (_e) {}
          freshSeriesVerticalCenterRaf = 0;
        }
        freshSeriesVerticalCenterActive = false;
        freshSeriesCenteredPriceRange = null;
      }

      function beginFreshSeriesVerticalCenter() {
        clearFreshSeriesVerticalCenterState();
        freshSeriesVerticalCenterActive = true;
        freshSeriesCenteredPriceRange = null;
      }

      function cancelFreshSeriesVerticalCenter() {
        var hadFreshCenter =
          freshSeriesVerticalCenterActive ||
          isValidPriceRange(freshSeriesCenteredPriceRange);
        clearFreshSeriesVerticalCenterState();
        if (!hadFreshCenter) {
          return;
        }
        syntheticRightPriceScaleFallbackRange = null;
        enableRightPriceAutoScale();
        scheduleOverlayDomRefresh();
      }

      function shouldAllowFreshSeriesVerticalCenter() {
        return Boolean(
          freshSeriesVerticalCenterActive &&
          series &&
          lastRawSeriesData &&
          lastRawSeriesData.length > 0 &&
          !verticalPricePanGestureActive &&
          !manualPriceScaleRangeActive &&
          !activeTradeLineDrag &&
          !isHorizontalScrollMotionActive() &&
          Date.now() > activeHorizontalScrollGestureUntil
        );
      }

      function makeFreshSeriesCenteredPriceRange(dataRange, anchorPrice) {
        var normalizedRange = normalizePriceRange(dataRange);
        if (!normalizedRange || typeof anchorPrice !== 'number' || !isFinite(anchorPrice)) {
          return null;
        }
        // Show the visible DATA range with normal padding and only extend it
        // when the live price would hug an edge. The old behavior mirrored the
        // anchor's distance to the FAR data edge on both sides, which after any
        // trend (live price near one extreme) nearly doubled the span and
        // squashed all candles into half the pane on every fresh-series reload
        // (the "chart shrinks when returning to the chart" bug).
        var dataSpan = getPriceRangeSpan(normalizedRange);
        if (!(dataSpan > 0)) {
          dataSpan = Math.max(Math.abs(anchorPrice || 1) * 0.0008, 1);
        }
        var padding = Math.max(
          dataSpan * FRESH_SERIES_VERTICAL_CENTER_PADDING_RATIO,
          Math.abs(anchorPrice || 1) * 0.0002
        );
        var from = normalizedRange.from - padding;
        var to = normalizedRange.to + padding;
        var edgeMargin = (to - from) * FRESH_SERIES_ANCHOR_EDGE_MARGIN_RATIO;
        if (anchorPrice > to - edgeMargin) {
          to = anchorPrice + edgeMargin;
        }
        if (anchorPrice < from + edgeMargin) {
          from = anchorPrice - edgeMargin;
        }
        if (!(to > from)) {
          return null;
        }
        return capDefaultPriceRangeToMaxLabelGap(normalizePriceRange({
          from: from,
          to: to,
        }));
      }

      function centerVisiblePriceScaleForFreshSeries(reason, forceRecompute) {
        try {
          if (!shouldAllowFreshSeriesVerticalCenter()) {
            return false;
          }
          var priceScaleApi = getRightPriceScaleApi();
          if (!priceScaleApi || typeof priceScaleApi.setVisibleRange !== 'function') {
            return false;
          }
          var centeredRange =
            forceRecompute !== true && isValidPriceRange(freshSeriesCenteredPriceRange)
              ? normalizePriceRange(freshSeriesCenteredPriceRange)
              : null;
          if (!centeredRange) {
            var visibleDataRange = resolvePriceRangeFromVisibleData(true);
            var anchorPrice = getBarPriceCenter(lastRawSeriesData[lastRawSeriesData.length - 1]);
            centeredRange = makeFreshSeriesCenteredPriceRange(visibleDataRange, anchorPrice);
          }
          if (!isValidPriceRange(centeredRange)) {
            return false;
          }
          centeredRange = normalizePriceRange(centeredRange);
          try {
            if (typeof priceScaleApi.setAutoScale === 'function') {
              priceScaleApi.setAutoScale(false);
            }
          } catch (_autoScaleErr) {}
          priceScaleApi.setVisibleRange({ from: centeredRange.from, to: centeredRange.to });
          freshSeriesCenteredPriceRange = centeredRange;
          syntheticRightPriceScaleFallbackRange = centeredRange;
          chartDebugLog('[WEBVIEW-CANDLE] center_fresh_series_price_scale', {
            reason: reason || 'fresh_series_center',
            from: centeredRange.from,
            to: centeredRange.to,
          });
          scheduleGestureRightPriceScaleFallbackRefresh();
          scheduleOverlayDomRefresh();
          postChartGeometry();
          return true;
        } catch (_e) {
          return false;
        }
      }

      function scheduleFreshSeriesVerticalCenter(reason, forceRecompute) {
        if (!freshSeriesVerticalCenterActive) {
          return;
        }
        if (freshSeriesVerticalCenterRaf) {
          try { cancelAnimationFrame(freshSeriesVerticalCenterRaf); } catch (_e) {}
          freshSeriesVerticalCenterRaf = 0;
        }
        freshSeriesVerticalCenterRaf = requestAnimationFrame(function() {
          freshSeriesVerticalCenterRaf = 0;
          centerVisiblePriceScaleForFreshSeries(reason || 'fresh_series_center', forceRecompute === true);
        });
      }

      function healCollapsedPriceScaleRange(reason, allowManualReset) {
        try {
          void allowManualReset;
          // Check at execution time too: a recovery RAF may have been queued
          // before the finger went down. No layout/scale repair owns that frame.
          if (lastPostedChartTouchActive || isHorizontalScrollMotionActive()
            || verticalPricePanGestureActive || chartScaleGestureActive || activeTradeLineDrag) {
            return;
          }
          if (!isRightPriceScaleLayoutHealthy()) {
            recoverRightPriceScaleLayout(reason || 'price_scale_health');
          }
          // Automatic health checks may repair an unowned/collapsed axis, but
          // they must never pull an MT5-style user-owned window back to live
          // candles. Only an explicit reset or Auto-scale preference can clear it.
          if (
            verticalPricePanGestureActive ||
            isManualVerticalPanRangePreserved() ||
            isManualVerticalPanRangeLocked() ||
            manualPriceScaleRangeActive
          ) {
            return;
          }
          var priceScaleApi = getRightPriceScaleApi();
          var currentRange =
            priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function'
              ? priceScaleApi.getVisibleRange()
              : null;
          if (!isValidPriceRange(currentRange)) {
            enableRightPriceAutoScale();
            return;
          }
          currentRange = normalizePriceRange(currentRange);

          var candleDataRange = resolvePriceRangeFromVisibleData(false);
          var dataRange = capDefaultPriceRangeToMaxLabelGap(
            expandPriceRangeForMarketPriceBadges(candleDataRange)
          );
          if (!isValidPriceRange(dataRange)) {
            return;
          }
          dataRange = normalizePriceRange(dataRange);
          candleDataRange = normalizePriceRange(candleDataRange);

          var scaleSpan = getPriceRangeSpan(currentRange);
          var dataSpan = getPriceRangeSpan(dataRange);
          var candleSpan = getPriceRangeSpan(candleDataRange);
          if (!(scaleSpan > 0) || !(dataSpan > 0) || !(candleSpan > 0)) {
            return;
          }
          var dataOverlapRatio = getPriceRangeOverlapRatio(currentRange, dataRange);
          var pixelCompression = resolvePriceRangePixelCompression(dataRange);
          var candlePixelCompression = resolvePriceRangePixelCompression(candleDataRange);
          var dataVisuallyCollapsed = Boolean(pixelCompression && pixelCompression.collapsed);
          var candleDataVisuallyCollapsed = Boolean(
            candlePixelCompression &&
            candlePixelCompression.collapsed &&
            scaleSpan > dataSpan * 1.35
          );
          var candleScaleTooWide =
            scaleSpan > candleSpan * PRICE_SCALE_CANDLE_COMPRESSION_SPAN_MULTIPLE;
          var marketPriceBadgesOutOfRange = !rangeContainsMarketPriceBadges(currentRange, candleDataRange);

          // A stale manual price range can be many times wider than the
          // visible OHLC range, or shifted away from it after horizontal
          // navigation. A smaller stale span can still flatten candles on
          // mobile, so also heal when the visible candle range occupies only
          // a tiny vertical pixel band.
          // Heal only the axis; never rewrite candle data.
          if (
            scaleSpan > dataSpan * PRICE_SCALE_HEALTH_SPAN_MULTIPLE ||
            dataSpan > scaleSpan * PRICE_SCALE_HEALTH_SPAN_MULTIPLE ||
            dataOverlapRatio < PRICE_SCALE_HEALTH_MIN_DATA_OVERLAP_RATIO ||
            marketPriceBadgesOutOfRange ||
            dataVisuallyCollapsed ||
            candleDataVisuallyCollapsed ||
            candleScaleTooWide
          ) {
            chartDebugLog('[WEBVIEW-CANDLE] heal_price_scale', {
              reason: reason || 'unknown',
              scaleSpan: scaleSpan,
              dataSpan: dataSpan,
              candleSpan: candleSpan,
              dataOverlapRatio: dataOverlapRatio,
              dataPixelSpan: pixelCompression ? pixelCompression.pixelSpan : null,
              candlePixelSpan: candlePixelCompression ? candlePixelCompression.pixelSpan : null,
              minDataPixelSpan: pixelCompression ? pixelCompression.minPixelSpan : null,
              minCandlePixelSpan: candlePixelCompression ? candlePixelCompression.minPixelSpan : null,
            });
            enableRightPriceAutoScale();
            setRecoveredRightPriceRange(dataRange);
            scheduleOverlayDomRefresh();
            postChartGeometry();
          }
        } catch (_e) {}
      }

      function schedulePriceScaleHealthCheck(reason, allowManualReset, attempts) {
        if (priceScaleHealthRaf) {
          cancelAnimationFrame(priceScaleHealthRaf);
        }
        var remainingAttempts =
          typeof attempts === 'number' && isFinite(attempts)
            ? Math.max(1, Math.round(attempts))
            : 1;
        priceScaleHealthRaf = requestAnimationFrame(function() {
          priceScaleHealthRaf = 0;
          healCollapsedPriceScaleRange(reason, allowManualReset);
          if (remainingAttempts > 1) {
            schedulePriceScaleHealthCheck(reason, allowManualReset, remainingAttempts - 1);
          }
        });
      }

      function recoverOverlayVisibleCandleScale(reason) {
        if (
          activeTradeLineDrag ||
          verticalPricePanGestureActive ||
          isHorizontalScrollMotionActive() ||
          isManualVerticalPanRangePreserved() ||
          isManualVerticalPanRangeLocked() ||
          manualPriceScaleRangeActive
        ) {
          return;
        }
        var candleRange = resolveVisibleCandleDataPriceRange();
        if (!isValidPriceRange(candleRange)) {
          return;
        }
        var visibleRange = capDefaultPriceRangeToMaxLabelGap(
          expandPriceRangeForMarketPriceBadges(candleRange)
        );
        if (!isValidPriceRange(visibleRange)) {
          return;
        }
        visibleRange = normalizePriceRange(visibleRange);
        setRecoveredRightPriceRange(visibleRange);
        syntheticRightPriceScaleFallbackRange = visibleRange;
        chartDebugLog('[WEBVIEW-CANDLE] recover_overlay_visible_candle_scale', {
          reason: reason || 'overlay',
          from: visibleRange.from,
          to: visibleRange.to,
        });
        scheduleGestureRightPriceScaleFallbackRefresh();
        scheduleOverlayDomRefresh();
        postChartGeometry();
      }

      function scheduleOverlayVisibleCandleScaleRecovery(reason) {
        if (overlayVisibleCandleScaleRecoveryRaf) {
          cancelAnimationFrame(overlayVisibleCandleScaleRecoveryRaf);
        }
        overlayVisibleCandleScaleRecoveryRaf = requestAnimationFrame(function() {
          overlayVisibleCandleScaleRecoveryRaf = 0;
          recoverOverlayVisibleCandleScale(reason || 'overlay_update');
        });
      }

      function isChartScaleGestureSuppressed() {
        return Date.now() <= suppressChartTapUntil;
      }

      function preserveManualVerticalPanRange() {
        manualVerticalPanPreserveUntil = Date.now() + MANUAL_VERTICAL_PAN_PRESERVE_MS;
      }

      function isManualVerticalPanRangePreserved() {
        return Date.now() <= manualVerticalPanPreserveUntil;
      }

      function clearManualVerticalPanRange() {
        if (stopVerticalPanGlideHook) {
          try { stopVerticalPanGlideHook(); } catch (_glideStopErr) {}
        }
        manualVerticalPanRangeActive = false;
        manualVerticalPanLockedRange = null;
        manualPriceScaleReferenceSpan = null;
        manualVerticalPanPreserveUntil = 0;
        syntheticRightPriceScaleFallbackRange = null;
        lastCappedDefaultPriceRange = null;
        lastCappedDefaultMaxVisibleSpan = 0;
      }

      function clearManualPriceScaleState() {
        manualPriceScaleRangeActive = false;
        verticalPricePanGestureActive = false;
        manualVerticalAutoScaleDisabled = false;
        clearManualVerticalPanRange();
        syntheticRightPriceScaleFallbackRange = null;
        lastCappedDefaultPriceRange = null;
        lastCappedDefaultMaxVisibleSpan = 0;
      }

      function resetVisiblePriceScaleForFreshSeries(reason) {
        // Frame the initial candle range cleanly, then honor the user's
        // Auto-scale setting (OFF by default on first app open).
        clearFreshSeriesVerticalCenterState();
        clearManualPriceScaleState();
        if (chartAutoScaleEnabled === true) {
          enableRightPriceAutoScale();
          scheduleOverlayPriceScaleLock(true);
        } else {
          var initialRange = normalizePriceRange(
            capDefaultPriceRangeToMaxLabelGap(
              expandPriceRangeForMarketPriceBadges(resolvePriceRangeFromVisibleData(false))
            )
          );
          if (initialRange) {
            setRecoveredRightPriceRange(initialRange);
          } else {
            disableRightPriceAutoScaleForCurrentRange();
          }
          scheduleOverlayPriceScaleLock(false);
        }
        schedulePriceScaleHealthCheck(reason || 'fresh_series', true, 5);
      }

      function resetVisiblePriceScaleForStableReplacement(reason) {
        void reason;
        clearFreshSeriesVerticalCenterState();
        clearManualPriceScaleState();
        if (chartAutoScaleEnabled === true) {
          enableRightPriceAutoScale();
        } else {
          disableRightPriceAutoScaleForCurrentRange();
        }
      }

      function isCrosshairInteractionActive() {
        var manager = window._drawingManager;
        return !!manager && typeof manager.getActiveTool === 'function' && manager.getActiveTool() === 'crosshair';
      }

      function isDrawingToolInteractionActive() {
        // While a drawing tool is armed (or an existing drawing is being
        // drag-edited), the finger owns the drawing point — the chart body
        // must not vertically pan underneath it, otherwise the price under
        // the finger never changes and every dragged line comes out flat.
        try {
          var manager = window._drawingManager;
          if (!manager) return false;
          if (isCrosshairInteractionActive()) return true;
          if (manager._lineEditState) return true;
          var activeTouchGestureMode = manager._touchGestureMode;
          var isPassiveBrowseTouch =
            activeTouchGestureMode === 'idle' ||
            activeTouchGestureMode === 'browse-tap-drawing' ||
            activeTouchGestureMode === 'browse-tap-empty';
          if (
            !isPassiveBrowseTouch &&
            manager._activeTouchId !== null &&
            manager._activeTouchId !== undefined
          ) {
            return true;
          }
          if (manager._activeDragState || manager._draggingDrawing) return true;
          if (typeof manager.isActivelyInteracting === 'function' && manager.isActivelyInteracting()) return true;
          return (
            typeof manager._isDrawingToolActive === 'function' &&
            manager._isDrawingToolActive()
          );
        } catch (_e) {
          return false;
        }
      }

      function shouldYieldPointerDownToDrawingManager(event) {
        try {
          if (isDrawingToolInteractionActive()) return true;
          var manager = window._drawingManager;
          if (!manager || typeof manager.shouldClaimPointerDownAtClientPoint !== 'function') {
            return false;
          }
          var clientX = null;
          var clientY = null;
          if (event && typeof event.clientX === 'number' && typeof event.clientY === 'number') {
            clientX = event.clientX;
            clientY = event.clientY;
          } else if (event && event.touches && event.touches[0]) {
            clientX = event.touches[0].clientX;
            clientY = event.touches[0].clientY;
          } else if (event && event.changedTouches && event.changedTouches[0]) {
            clientX = event.changedTouches[0].clientX;
            clientY = event.changedTouches[0].clientY;
          }
          if (
            typeof clientX !== 'number' ||
            typeof clientY !== 'number' ||
            !isFinite(clientX) ||
            !isFinite(clientY)
          ) {
            return false;
          }
          return manager.shouldClaimPointerDownAtClientPoint(clientX, clientY) === true;
        } catch (_e) {
          return isDrawingToolInteractionActive();
        }
      }

      function isPointOverAnyDrawingAtClientPoint(clientX, clientY) {
        try {
          var manager = window._drawingManager;
          if (
            manager &&
            typeof manager.isPointOverAnyDrawing === 'function' &&
            typeof clientX === 'number' &&
            typeof clientY === 'number' &&
            isFinite(clientX) &&
            isFinite(clientY)
          ) {
            return manager.isPointOverAnyDrawing(clientX, clientY) === true;
          }
        } catch (_e) {}
        return false;
      }

      function isDrawingTapSuppressedNow() {
        try {
          return (
            typeof window.__rtx5SuppressChartTapUntil === 'number' &&
            Date.now() <= window.__rtx5SuppressChartTapUntil
          );
        } catch (_e) {
          return false;
        }
      }

      function isVerticalChartMovementBlocked() {
        return verticalScrollingLocked || chartAutoScaleEnabled || openPositionHoldAutoScaleActive || isDrawingToolInteractionActive();
      }

      function resetChartVerticalScale() {
        clearFreshSeriesVerticalCenterState();
        clearManualPriceScaleState();
        enableRightPriceAutoScale();
        var resetRange = normalizePriceRange(
          capDefaultPriceRangeToMaxLabelGap(
            expandPriceRangeForMarketPriceBadges(resolvePriceRangeFromVisibleData(false))
          )
        );
        if (resetRange) {
          setRecoveredRightPriceRange(resetRange);
          syntheticRightPriceScaleFallbackRange = resetRange;
          renderFallbackRightPriceScaleLabels();
        }
        scheduleOverlayPriceScaleLock(true);
        schedulePriceScaleHealthCheck('manual_vertical_scale_reset', true, 3);
        scheduleOverlayDomRefresh();
        postChartGeometry();
      }

      function setChartAutoScaleEnabled(enabled) {
        chartAutoScaleEnabled = enabled === true;
        if (chartAutoScaleEnabled) {
          resetChartVerticalScale();
        } else {
          disableRightPriceAutoScaleForCurrentRange();
          scheduleOverlayDomRefresh();
          postChartGeometry();
        }
      }

      function rememberManualVerticalPanRange(range) {
        var normalizedRange = normalizePriceRange(range);
        if (!normalizedRange) {
          return false;
        }
        manualPriceScaleRangeActive = true;
        manualVerticalPanRangeActive = true;
        manualVerticalPanLockedRange = {
          from: normalizedRange.from,
          to: normalizedRange.to,
        };
        preserveManualVerticalPanRange();
        return true;
      }

      function isManualVerticalPanRangeLocked() {
        return manualVerticalPanRangeActive && isValidPriceRange(manualVerticalPanLockedRange);
      }

      function applyManualVerticalPanLockedRange() {
        var lockedRange = normalizePriceRange(manualVerticalPanLockedRange);
        if (!lockedRange) {
          clearManualVerticalPanRange();
          return false;
        }
        var priceScaleApi = getRightPriceScaleApi();
        if (!priceScaleApi || typeof priceScaleApi.setVisibleRange !== 'function') {
          return false;
        }
        manualPriceScaleRangeActive = true;
        // The logical range excludes Lightweight Charts' configured scale
        // margins. Let coordinateToPrice() derive the full rendered axis range
        // instead of publishing the narrower logical range as fallback labels.
        syntheticRightPriceScaleFallbackRange = null;
        try {
          if (typeof priceScaleApi.setAutoScale === 'function') {
            priceScaleApi.setAutoScale(false);
          }
        } catch (_autoScaleErr) {}
        try {
          priceScaleApi.setVisibleRange({ from: lockedRange.from, to: lockedRange.to });
        } catch (_rangeErr) {
          return false;
        }
        scheduleGestureRightPriceScaleFallbackRefresh();
        scheduleOverlayDomRefresh();
        return true;
      }

      function restoreManualPriceScale(snapshot) {
        var restoredRange = normalizePriceRange(snapshot);
        if (!restoredRange) {
          return false;
        }
        var restoredReferenceSpan =
          snapshot &&
          typeof snapshot.referenceSpan === 'number' &&
          isFinite(snapshot.referenceSpan) &&
          snapshot.referenceSpan > 0
            ? snapshot.referenceSpan
            : restoredRange.to - restoredRange.from;
        clearFreshSeriesVerticalCenterState();
        manualPriceScaleReferenceSpan = restoredReferenceSpan;
        rememberManualVerticalPanRange(restoredRange);
        syntheticRightPriceScaleFallbackRange = null;
        if (chart) {
          applyManualVerticalPanLockedRange();
          postChartGeometry();
        }
        return true;
      }

      function isHorizontalScrollMotionActive() {
        return activeHorizontalScrollGesture || horizontalScrollMotionActive;
      }

      function markHorizontalScrollGestureActive() {
        if (activeHorizontalScrollGesture) {
          return;
        }
        cancelFreshSeriesVerticalCenter();
        if (typeof isManualVerticalPanRangeLocked === 'function' && !isManualVerticalPanRangeLocked()) {
          syntheticRightPriceScaleFallbackRange = null;
        }
        deferHorizontalGestureDomWork();
        lastCappedDefaultPriceRange = null;
        lastCappedDefaultMaxVisibleSpan = 0;
        activeHorizontalScrollGesture = true;
        horizontalScrollMotionActive = true;
        activeHorizontalScrollGestureUntil = Date.now() + ACTIVE_SCROLL_PRICE_SCALE_GESTURE_GRACE_MS;
      }

      function finishHorizontalScrollGesture() {
        var shouldSettleHorizontalGesture =
          horizontalScrollMotionActive ||
          visibleRangeIdlePendingAfterGesture ||
          pendingHorizontalOverlayApply;
        activeHorizontalScrollGesture = false;
        activeHorizontalScrollGestureUntil = Date.now() + ACTIVE_SCROLL_PRICE_SCALE_GESTURE_GRACE_MS;
        if (shouldSettleHorizontalGesture) {
          // Lightweight Charts continues with kinetic touch scrolling after
          // pointer-up. Wait for the logical range to become idle before full
          // SVG/DOM, price-scale, overlay, or history work is allowed again.
          visibleRangeIdlePendingAfterGesture = true;
          scheduleVisibleRangeIdleWork();
        }
      }

      function isHorizontalScrollGesturePriceScaleRecoveryEligible() {
        return activeHorizontalScrollGesture || Date.now() <= activeHorizontalScrollGestureUntil;
      }

      function clearActiveScrollPriceScaleRecovery() {
        if (activeScrollPriceScaleRaf) {
          try { cancelAnimationFrame(activeScrollPriceScaleRaf); } catch (_) {}
          activeScrollPriceScaleRaf = 0;
        }
        lastActiveScrollPriceScaleCheckAt = 0;
        activeHorizontalScrollGesture = false;
        horizontalScrollMotionActive = false;
        chartScaleGestureActive = false;
        activeHorizontalScrollGestureUntil = 0;
        visibleRangeIdlePendingAfterGesture = false;
      }

      function preserveManualPriceScaleForHorizontalPan() {
        if (isManualVerticalPanRangeLocked()) {
          applyManualVerticalPanLockedRange();
        }
      }

      function healVisiblePriceScaleDuringActiveScroll(reason) {
        try {
          if (
            lastPostedChartTouchActive ||
            isHorizontalScrollMotionActive() ||
            verticalPricePanGestureActive ||
            isManualVerticalPanRangePreserved() ||
            activeTradeLineDrag ||
            manualPriceScaleRangeActive ||
            isChartScaleGestureSuppressed() ||
            !isHorizontalScrollGesturePriceScaleRecoveryEligible()
          ) {
            return;
          }
          var priceScaleApi = getRightPriceScaleApi();
          var currentRange =
            priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function'
              ? priceScaleApi.getVisibleRange()
              : null;
          if (!isValidPriceRange(currentRange)) {
            return;
          }
          currentRange = normalizePriceRange(currentRange);

          var candleDataRange = normalizePriceRange(resolvePriceRangeFromVisibleData(false));
          if (!isValidPriceRange(candleDataRange)) {
            return;
          }
          var scaleSpan = getPriceRangeSpan(currentRange);
          var dataSpan = getPriceRangeSpan(candleDataRange);
          if (!(scaleSpan > 0) || !(dataSpan > 0)) {
            return;
          }

          var dataOverlapRatio = getPriceRangeOverlapRatio(currentRange, candleDataRange);
          var pixelCompression = resolvePriceRangePixelCompression(candleDataRange);
          var shouldRecover =
            scaleSpan > dataSpan * ACTIVE_SCROLL_PRICE_SCALE_SPAN_MULTIPLE ||
            dataSpan > scaleSpan * ACTIVE_SCROLL_PRICE_SCALE_SPAN_MULTIPLE ||
            dataOverlapRatio < PRICE_SCALE_HEALTH_MIN_DATA_OVERLAP_RATIO ||
            Boolean(pixelCompression && pixelCompression.collapsed);

          if (!shouldRecover) {
            return;
          }

          chartDebugLog('[WEBVIEW-CANDLE] heal_price_scale_active_scroll', {
            reason: reason || 'visible_range_active',
            scaleSpan: scaleSpan,
            dataSpan: dataSpan,
            dataOverlapRatio: dataOverlapRatio,
            dataPixelSpan: pixelCompression ? pixelCompression.pixelSpan : null,
            minDataPixelSpan: pixelCompression ? pixelCompression.minPixelSpan : null,
          });
          enableRightPriceAutoScale();
          setRecoveredRightPriceRange(candleDataRange);
          scheduleOverlayDomRefresh();
          postChartGeometry();
        } catch (_e) {}
      }

      function scheduleActiveScrollPriceScaleRecovery(reason) {
        if (activeScrollPriceScaleRaf) {
          return;
        }
        if (isHorizontalScrollMotionActive()) {
          // Let Lightweight Charts own active horizontal motion. Price-scale
          // healing can run after touch momentum reaches the idle window.
          return;
        }
        if (isChartScaleGestureSuppressed() || !isHorizontalScrollGesturePriceScaleRecoveryEligible()) {
          return;
        }
        var now = Date.now();
        if (now - lastActiveScrollPriceScaleCheckAt < ACTIVE_SCROLL_PRICE_SCALE_CHECK_INTERVAL_MS) {
          return;
        }
        activeScrollPriceScaleRaf = requestAnimationFrame(function() {
          activeScrollPriceScaleRaf = 0;
          lastActiveScrollPriceScaleCheckAt = Date.now();
          if (!isChartScaleGestureSuppressed()) {
            healVisiblePriceScaleDuringActiveScroll(reason || 'visible_range_active');
          }
        });
      }

      function ensureMarketPriceBadgesVisible() {
        try {
          if (
            verticalPricePanGestureActive ||
            activeTradeLineDrag ||
            manualPriceScaleRangeActive ||
            isManualVerticalPanRangePreserved() ||
            isManualVerticalPanRangeLocked() ||
            isHorizontalScrollMotionActive()
          ) {
            return;
          }
          var currentRange = null;
          var priceScaleApi = getRightPriceScaleApi();
          if (priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function') {
            currentRange = priceScaleApi.getVisibleRange();
          }
          var candleRange = resolvePriceRangeFromVisibleData(false);
          // FIX (Chart Shrinking Up/Down - Part 4 & Live Price Line Centered in Middle):
          // Always cap and center the expanded badge range around the live market price
          // so the green/red live price highlight badge stays in the exact vertical middle
          // of the right-side price scale while keeping the vertical span constant.
          var expandedRange = capDefaultPriceRangeToMaxLabelGap(
            expandPriceRangeForMarketPriceBadges(candleRange)
          );
          if (!isValidPriceRange(expandedRange)) {
            return;
          }
          if (
            isValidPriceRange(currentRange) &&
            Math.abs(currentRange.from - expandedRange.from) <= 1e-6 &&
            Math.abs(currentRange.to - expandedRange.to) <= 1e-6
          ) {
            return;
          }
          freshSeriesCenteredPriceRange = expandedRange;
          syntheticRightPriceScaleFallbackRange = expandedRange;
          setRecoveredRightPriceRange(expandedRange);
          renderFallbackRightPriceScaleLabels();
          scheduleOverlayDomRefresh();
          postChartGeometry();
        } catch (_e) {}
      }

      function lockVisiblePriceScaleRange(forceAutoScale, attempt) {
        // Previously this function snapshot the current visible price range
        // and called setAutoScale(false) + setVisibleRange(snapshot) — i.e.
        // it FROZE the price axis. That was fine for the initial bootstrap
        // but became a real bug for horizontal panning: scrolling left
        // exposes older bars at different prices, but the frozen range
        // can't accommodate them, so they appear squashed at the edge of
        // the viewport (the "thin line floating in a 50,000-point empty
        // range" symptom the user reported on left-scroll).
        //
        // Normal horizontal pans / zooms keep autoScale enabled so
        // lightweight-charts fits the visible bars. A user-driven vertical
        // candle drag is the exception: it temporarily owns the price range.
        void attempt;
        try {
          if (lastPostedChartTouchActive || isHorizontalScrollMotionActive() || chartScaleGestureActive) return;
          if (isManualVerticalPanRangeLocked() && forceAutoScale !== true) {
            applyManualVerticalPanLockedRange();
            postChartGeometry();
            return;
          }
          if (verticalPricePanGestureActive || (manualPriceScaleRangeActive && forceAutoScale !== true)) {
            scheduleOverlayDomRefresh();
            postChartGeometry();
            return;
          }
          if (forceAutoScale !== true && centerVisiblePriceScaleForFreshSeries('overlay_lock', false)) {
            return;
          }
          if (chartAutoScaleEnabled === true) {
            enableRightPriceAutoScale();
          } else {
            disableRightPriceAutoScaleForCurrentRange();
          }
          scheduleOverlayDomRefresh();
          postChartGeometry();
        } catch (_e) {}
      }

      function scheduleOverlayPriceScaleLock(forceAutoScale) {
        if (forceAutoScale === true) {
          overlayPriceScaleLockForceAutoScale = true;
        }
        if (overlayPriceScaleLockRaf) {
          return;
        }
        overlayPriceScaleLockRaf = requestAnimationFrame(function() {
          overlayPriceScaleLockRaf = 0;
          var shouldForceAutoScale = overlayPriceScaleLockForceAutoScale;
          overlayPriceScaleLockForceAutoScale = false;
          lockVisiblePriceScaleRange(shouldForceAutoScale, 0);
        });
      }

      function postReady() {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'READY' }));
        } catch (_e) {}
      }

      function postChartReady(initSignature, configSig, dataContextSig) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_READY',
            initSignature: initSignature || '',
            configSig: configSig || '',
            dataContextSig: dataContextSig || '',
          }));
        } catch (_e) {}
      }

      function postChartDataPainted(dataContextSig, paintToken) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_DATA_PAINTED',
            dataContextSig: dataContextSig || '',
            paintToken: paintToken || '',
          }));
        } catch (_e) {}
      }

      function postChartContextActivated(requestId, dataContextSig, paintToken, hit) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_CONTEXT_ACTIVATED',
            requestId:
              typeof requestId === 'string' || typeof requestId === 'number'
                ? requestId
                : null,
            dataContextSig: dataContextSig || '',
            paintToken: paintToken || '',
            hit: hit === true,
          }));
        } catch (_e) {}
      }

      function retryChartDataPaintAcknowledgement(dataContextSig, paintToken) {
        var requestedDataContextSig =
          typeof dataContextSig === 'string' ? dataContextSig : '';
        var requestedPaintToken = typeof paintToken === 'string' ? paintToken : '';
        if (
          !series ||
          currentSeriesLength <= 0 ||
          !requestedDataContextSig ||
          requestedDataContextSig !== lastInitDataContextSig ||
          !requestedPaintToken ||
          requestedPaintToken !== lastAppliedChartDataPaintToken
        ) {
          return false;
        }
        postChartDataPainted(requestedDataContextSig, requestedPaintToken);
        return true;
      }

      function postChartGeometry() {
        if (!chart) {
          return;
        }
        try {
          var metrics = resolvePrimaryPaneMetrics();
          var visiblePriceRange = resolveRightPriceScaleFallbackRange();
          var manualPriceRange = isManualVerticalPanRangeLocked()
            ? normalizePriceRange(manualVerticalPanLockedRange)
            : null;
          var manualReferenceSpan =
            typeof manualPriceScaleReferenceSpan === 'number' &&
            isFinite(manualPriceScaleReferenceSpan) &&
            manualPriceScaleReferenceSpan > 0
              ? manualPriceScaleReferenceSpan
              : (isValidPriceRange(manualPriceRange)
                ? manualPriceRange.to - manualPriceRange.from
                : null);
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_GEOMETRY',
            dataContextSig: lastInitDataContextSig || '',
            plotArea: {
              left: metrics.leftAxisWidth,
              top: metrics.plotTop,
              width: metrics.paneWidth,
              height: metrics.plotHeight,
            },
            priceRange: isValidPriceRange(visiblePriceRange)
              ? { from: visiblePriceRange.from, to: visiblePriceRange.to }
              : null,
            manualPriceScale: isValidPriceRange(manualPriceRange)
              ? {
                from: manualPriceRange.from,
                to: manualPriceRange.to,
                referenceSpan: manualReferenceSpan,
              }
              : null,
          }));
          scheduleMovingVerticalGridUpdate();
          scheduleChartAxisDividersUpdate();
        } catch (_e) {}
      }

      function postChartTap(x, y, price) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_TAP',
            dataContextSig: lastInitDataContextSig || '',
            x: x,
            y: y,
            price: typeof price === 'number' && isFinite(price) ? price : null,
          }));
        } catch (_e) {}
      }

      function postChartDoubleTap(x, y, price) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_DOUBLE_TAP',
            dataContextSig: lastInitDataContextSig || '',
            x: x,
            y: y,
            price: typeof price === 'number' && isFinite(price) ? price : null,
          }));
        } catch (_e) {}
      }

      function setChartWindowSplitMode(enabled) {
        var nextEnabled = enabled === true;
        if (chartWindowSplitMode !== nextEnabled) {
          chartWindowSplitMode = nextEnabled;
          chartWindowSplitModeRevision += 1;
        }
      }

      function postChartTouchState(active) {
        var nextActive = !!active;
        if (lastPostedChartTouchActive === nextActive) {
          return;
        }
        lastPostedChartTouchActive = nextActive;
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_TOUCH_STATE',
            active: nextActive,
          }));
        } catch (_e) {}
      }

      function resolveChartTouchInteractionOptions(enabled) {
        var handleScroll = cloneSerializableValue(
          (lastInitHostOptions && lastInitHostOptions.handleScroll) || {},
          {}
        );
        var handleScale = cloneSerializableValue(
          (lastInitHostOptions && lastInitHostOptions.handleScale) || {},
          {}
        );

        if (!enabled || isDrawingToolInteractionActive()) {
          handleScroll.mouseWheel = false;
          handleScroll.pressedMouseMove = false;
          handleScroll.horzTouchDrag = false;
          handleScroll.vertTouchDrag = false;
          handleScale.mouseWheel = false;
          handleScale.pinch = false;
          handleScale.axisPressedMouseMove = false;
        }
        // RTX5 owns chart-body vertical panning so it can keep the final
        // user-owned price range stable. The touchmove path itself stays
        // lightweight and defers custom DOM labels until release.
        handleScroll.vertTouchDrag = false;

        return {
          handleScroll: handleScroll,
          handleScale: handleScale,
        };
      }

      function applyChartTouchInteractionState(enabled) {
        if (!chart || typeof chart.applyOptions !== 'function') {
          return;
        }
        try {
          chart.applyOptions(resolveChartTouchInteractionOptions(enabled));
        } catch (_e) {}
      }

      function suspendChartTouchInteractions() {
        chartTouchInteractionSuspendDepth += 1;
        if (chartTouchInteractionSuspendDepth === 1) {
          applyChartTouchInteractionState(false);
        }
      }

      function restoreChartTouchInteractions() {
        if (chartTouchInteractionSuspendDepth <= 0) {
          chartTouchInteractionSuspendDepth = 0;
          applyChartTouchInteractionState(true);
          return;
        }
        chartTouchInteractionSuspendDepth -= 1;
        if (chartTouchInteractionSuspendDepth === 0) {
          applyChartTouchInteractionState(true);
        }
      }

      function postDistinctChartTap(x, y, price) {
        if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) {
          return;
        }
        var now = Date.now();
        if (now <= suppressChartTapUntil) {
          return;
        }
        try {
          if (typeof window.__rtx5SuppressChartTapUntil === 'number' && now <= window.__rtx5SuppressChartTapUntil) {
            return;
          }
        } catch (_suppressCrosshairTapErr) {}
        if (
          isFinite(lastPostedChartTap.x) &&
          isFinite(lastPostedChartTap.y) &&
          Math.abs(lastPostedChartTap.x - x) <= 8 &&
          Math.abs(lastPostedChartTap.y - y) <= 8 &&
          now - lastPostedChartTap.at <= 250
        ) {
          return;
        }
        lastPostedChartTap = { x: x, y: y, at: now };
        postChartTap(x, y, price);
      }

      function emitChartTapAtPoint(x, y) {
        if (!series || typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) {
          return;
        }
        var price = null;
        if (typeof series.coordinateToPrice === 'function') {
          var nextPrice = series.coordinateToPrice(y);
          if (typeof nextPrice === 'number' && isFinite(nextPrice)) {
            price = nextPrice;
          }
        }
        postDistinctChartTap(x, y, price);
      }

      function emitChartDoubleTapAtPoint(x, y) {
        if (!series || typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) {
          return;
        }
        var price = null;
        if (typeof series.coordinateToPrice === 'function') {
          var nextPrice = series.coordinateToPrice(y);
          if (typeof nextPrice === 'number' && isFinite(nextPrice)) {
            price = nextPrice;
          }
        }
        postChartDoubleTap(x, y, price);
      }

      function cancelOverlayDomRefreshFrame() {
        if (overlayRefreshRaf) {
          try { cancelAnimationFrame(overlayRefreshRaf); } catch (_e) {}
          overlayRefreshRaf = 0;
        }
        // Gesture deferral cancels scheduled DOM writes, but leaves the latest
        // market-price request pending for the settle pass.
        cancelMarketPriceScaleDomRefreshSchedule();
      }

      function deferHorizontalGestureDomWork() {
        lastOverlayGestureDeferralActivityAt = Date.now();
        visibleRangeIdlePendingAfterGesture = true;
        cancelOverlayDomRefreshFrame();
        if (!verticalPricePanGestureActive) {
          cancelGestureRightPriceScaleFallbackRefresh();
        }
        // Full DOM rebuilds wait for gesture idle, but trade markers must not
        // drift off their real prices meanwhile — keep positions glued.
        scheduleTradeOverlayReposition();
      }

      function deferVerticalGestureDomWork() {
        lastOverlayGestureDeferralActivityAt = Date.now();
        verticalGestureDomWorkPending = true;
        cancelOverlayDomRefreshFrame();
        scheduleGestureRightPriceScaleFallbackRefresh();
        // Right-price-scale drags reach here on every pointermove; the
        // position-only pass keeps trade markers tracking the moving scale.
        scheduleTradeOverlayReposition();
      }

      function refreshVerticalGestureOverlayPositions() {
        // Every rendered vertical-pan frame is real gesture activity, including
        // the post-release kinetic glide. Stamping it here keeps the 3s
        // stranded-gesture watchdog from firing a full overlay rebuild in the
        // middle of a long drag or a long glide.
        lastOverlayGestureDeferralActivityAt = Date.now();
        verticalGestureDomWorkPending = true;
        cancelOverlayDomRefreshFrame();
        scheduleGestureRightPriceScaleFallbackRefresh();
        // A dense position set can contain hundreds of keyed DOM nodes once
        // SL/TP levels are included. Rebuild none of them on pointermove:
        // coalesce the existing nodes into one position-only animation frame,
        // then let the gesture-settle path perform one complete refresh.
        scheduleTradeOverlayReposition();
      }

      function refreshOverlayDomLabelsWhenIdle(payload) {
        if (isHorizontalScrollMotionActive()) {
          deferHorizontalGestureDomWork();
          return;
        }
        if (verticalPricePanGestureActive) {
          deferVerticalGestureDomWork();
          return;
        }
        refreshOverlayDomLabels(payload);
      }

      function applyDeferredHorizontalOverlayPayload() {
        if (!pendingHorizontalOverlayApply) {
          return;
        }
        pendingHorizontalOverlayApply = false;
        applyOverlayPayload(_overlayPayload);
      }

      function applyDeferredVerticalOverlayPayload() {
        if (!pendingVerticalOverlayApply) {
          return;
        }
        pendingVerticalOverlayApply = false;
        applyOverlayPayload(_overlayPayload);
      }

      function scheduleOverlayDomRefresh() {
        // Full overlay work also settles any exact Bid badge deferred by a
        // gesture or a stranded animation frame.
        scheduleMarketPriceScaleDomOnly();
        if (isHorizontalScrollMotionActive()) {
          deferHorizontalGestureDomWork();
          return;
        }
        if (verticalPricePanGestureActive) {
          deferVerticalGestureDomWork();
          return;
        }
        if (overlayRefreshRaf) {
          return;
        }
        overlayRefreshRaf = requestAnimationFrame(function() {
          overlayRefreshRaf = 0;
          refreshOverlayDomLabels(_overlayPayload);
        });
      }

      function scheduleVisibleRangeIdleWork() {
        lastOverlayGestureDeferralActivityAt = Date.now();
        if (activeHorizontalScrollGesture) {
          visibleRangeIdlePendingAfterGesture = true;
          return;
        }
        if (verticalPricePanGestureActive) {
          deferVerticalGestureDomWork();
          return;
        }
        if (visibleRangeIdleTimer !== null) {
          clearTimeout(visibleRangeIdleTimer);
        }
        visibleRangeIdleTimer = setTimeout(function() {
          visibleRangeIdleTimer = null;
          if (
            lastPostedChartTouchActive ||
            activeHorizontalScrollGesture ||
            verticalPricePanGestureActive ||
            chartScaleGestureActive ||
            activeTradeLineDrag
          ) {
            visibleRangeIdlePendingAfterGesture = true;
            return;
          }
          var wasHorizontalMotionActive = horizontalScrollMotionActive;
          horizontalScrollMotionActive = false;
          visibleRangeIdlePendingAfterGesture = false;
          if (wasHorizontalMotionActive) {
            activeHorizontalScrollGestureUntil = Date.now() + ACTIVE_SCROLL_PRICE_SCALE_GESTURE_GRACE_MS;
          }
          // Correct the live-side boundary once motion is idle. Rewriting the
          // range inside every drag callback fights the library's scroll origin
          // and kinetic animation, repeatedly snapping/blanking the canvas.
          clampVisibleLogicalRangeToLiveEdge(getVisibleLogicalRangeSnapshot());
          applyDeferredHorizontalOverlayPayload();
          scheduleMovingVerticalGridUpdate(false);
          schedulePeriodSeparatorsUpdate(false);
          scheduleActiveScrollPriceScaleRecovery('visible_range_idle');
          scheduleOverlayPriceScaleLock(false);
          schedulePriceScaleHealthCheck('visible_range_change', true);
          scheduleOverlayDomRefresh();
          requestHistoryPaginationForVisibleRange(getVisibleLogicalRangeSnapshot());
        }, 96);
      }

      var chartTradeLineDragDomRefreshTimer = null;
      var chartTradeLineDragDomRefreshFrame = null;
      var lastChartTradeLineDragDomRefreshAt = 0;

      function flushTradeLineDragDomRefresh() {
        chartTradeLineDragDomRefreshTimer = null;
        chartTradeLineDragDomRefreshFrame = null;
        lastChartTradeLineDragDomRefreshAt = Date.now();
        refreshOverlayDomLabels(_overlayPayload);
        renderTradeLineMagnifier();
      }

      function scheduleTradeLineDragDomRefresh() {
        if (chartTradeLineDragDomRefreshTimer !== null || chartTradeLineDragDomRefreshFrame !== null) {
          return;
        }
        var now = Date.now();
        var delay = Math.max(
          0,
          CHART_TRADE_LINE_DRAG_DOM_REFRESH_INTERVAL_MS - (now - lastChartTradeLineDragDomRefreshAt)
        );
        var scheduleFrame = function() {
          chartTradeLineDragDomRefreshTimer = null;
          chartTradeLineDragDomRefreshFrame = requestAnimationFrame(flushTradeLineDragDomRefresh);
        };
        if (delay > 0) {
          chartTradeLineDragDomRefreshTimer = setTimeout(scheduleFrame, delay);
          return;
        }
        scheduleFrame();
      }

      function bindChartTapListeners(el) {
        if (!el) return;
        if (typeof detachChartTapListeners === 'function') {
          try { detachChartTapListeners(); } catch (_e) {}
        }

        var getClientPoint = function(event) {
          if (!event) return null;
          if (typeof event.clientX === 'number' && typeof event.clientY === 'number') {
            return { x: event.clientX, y: event.clientY };
          }
          var touch =
            (event.changedTouches && event.changedTouches[0]) ||
            (event.touches && event.touches[0]);
          if (touch && typeof touch.clientX === 'number' && typeof touch.clientY === 'number') {
            return { x: touch.clientX, y: touch.clientY };
          }
          return null;
        };

        var cachedChartElRect = null;
        var cachedChartElRectAt = 0;
        var getChartElRect = function(forceRefresh) {
          var now = Date.now();
          if (!forceRefresh && cachedChartElRect && now - cachedChartElRectAt < 250) {
            return cachedChartElRect;
          }
          cachedChartElRect = el.getBoundingClientRect();
          cachedChartElRectAt = now;
          return cachedChartElRect;
        };

        var getRelativePoint = function(clientX, clientY) {
          var rect = typeof getChartElRect === 'function' ? getChartElRect(false) : el.getBoundingClientRect();
          var x = clientX - rect.left;
          var y = clientY - rect.top;
          if (!isFinite(x) || !isFinite(y)) return null;
          if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
          return { x: x, y: y };
        };

        // Same as getRelativePoint but clamps to the chart viewport instead
        // of returning null when the finger crosses an edge. Used during
        // active drags so the line keeps following the finger smoothly even
        // when dragged past the top/bottom of the plot area.
        var getClampedRelativePoint = function(clientX, clientY) {
          var rect = typeof getChartElRect === 'function' ? getChartElRect(false) : el.getBoundingClientRect();
          if (!isFinite(clientX) || !isFinite(clientY)) return null;
          var x = Math.max(0, Math.min(rect.width, clientX - rect.left));
          var y = Math.max(0, Math.min(rect.height, clientY - rect.top));
          return { x: x, y: y };
        };

        var getTradeLineDragPoint = function(clientX, clientY) {
          var rect = typeof getChartElRect === 'function' ? getChartElRect(false) : el.getBoundingClientRect();
          if (!isFinite(clientX) || !isFinite(clientY)) return null;
          var maxVerticalOverscroll = Math.max(1, rect.height || 1);
          var x = Math.max(0, Math.min(rect.width, clientX - rect.left));
          var y = Math.max(-maxVerticalOverscroll, Math.min((rect.height || 0) + maxVerticalOverscroll, clientY - rect.top));
          return { x: x, y: y };
        };

        var resolveTradeLineDragPrice = function(point, dragState) {
          if (!point || !series || typeof series.coordinateToPrice !== 'function') {
            return null;
          }
          var drag = dragState || activeTradeLineDrag;
          var pointerOffset = drag && typeof drag.pointerOffsetY === 'number' && isFinite(drag.pointerOffsetY) ? drag.pointerOffsetY : 0;
          var lineY = point.y - pointerOffset;
          var coordinatePrice = sanitizeOverlayDragPrice(series.coordinateToPrice(lineY));
          if (typeof coordinatePrice === 'number' && isFinite(coordinatePrice) && coordinatePrice > 0) {
            return coordinatePrice;
          }
          var lock = drag && drag.priceScaleRangeLock;
          if (!isValidPriceRange(lock)) {
            return null;
          }
          var metrics = resolvePrimaryPaneMetrics();
          var plotHeight = metrics && typeof metrics.plotHeight === 'number' && metrics.plotHeight > 0 ? metrics.plotHeight : 0;
          if (!plotHeight) {
            return null;
          }
          var plotTop = metrics.plotTop || 0;
          var normalizedY = (lineY - plotTop) / plotHeight;
          var price = lock.to - normalizedY * (lock.to - lock.from);
          return sanitizeOverlayDragPrice(price);
        };

        var stopChartEvent = function(event) {
          if (!event) return;
          if (typeof event.preventDefault === 'function') {
            event.preventDefault();
          }
          if (typeof event.stopPropagation === 'function') {
            event.stopPropagation();
          }
        };

        var suppressingSyntheticLwcTouchCancel = false;
        var cancelLightweightChartsActiveTouch = function() {
          if (typeof Event !== 'function' || !document || !document.documentElement) {
            return;
          }
          suppressingSyntheticLwcTouchCancel = true;
          try { window.__rtx5SuppressSyntheticTouchCancel = true; } catch (_flagErr) {}
          try {
            document.documentElement.dispatchEvent(new Event('touchcancel', { bubbles: true, cancelable: false }));
            if (el && typeof el.querySelectorAll === 'function') {
              var lwcTargets = el.querySelectorAll('table, td, canvas');
              for (var lwcIdx = 0; lwcIdx < lwcTargets.length; lwcIdx += 1) {
                try {
                  lwcTargets[lwcIdx].dispatchEvent(new Event('touchcancel', { bubbles: false, cancelable: false }));
                } catch (_targetCancelErr) {}
              }
            }
          } catch (_lwcCancelErr) {}
          suppressingSyntheticLwcTouchCancel = false;
          try { window.__rtx5SuppressSyntheticTouchCancel = false; } catch (_flagClearErr) {}
        };

        var touchEndOrphanRecoveryTimer = null;
        var cancelTouchEndOrphanRecovery = function() {
          if (touchEndOrphanRecoveryTimer !== null) {
            clearTimeout(touchEndOrphanRecoveryTimer);
            touchEndOrphanRecoveryTimer = null;
          }
        };
        var scheduleTouchEndOrphanRecovery = function() {
          cancelTouchEndOrphanRecovery();
          touchEndOrphanRecoveryTimer = setTimeout(function() {
            touchEndOrphanRecoveryTimer = null;
            if (
              activePointerCount > 0 ||
              vertPanState ||
              rightPriceScaleGestureActive ||
              activeTradeLineDrag ||
              activeOpenPositionHold ||
              chartTouchInteractionSuspendDepth > 0 ||
              openPositionHoldAutoScaleActive
            ) {
              clearStrandedPointerGestureState();
            }
          }, 90);
        };

        // ── Vertical candle panning state ──
        // When the user drags vertically on the chart area, we disable
        // auto-scale and shift the visible price range. This makes the
        // candles move up/down while the chart container stays fixed.
        var supportsPointerEvents = typeof window.PointerEvent === 'function';
        var activePointerIds = {};
        var activePointerPositions = {};
        var activePointerCount = 0;
        var multiTouchPriceScaleState = null;
        var CHART_SCALE_TAP_SUPPRESSION_MS = 1200;
        // Set when ≥2 fingers are ever down in a single gesture; cleared when
        // all fingers lift. Prevents a tap firing after a slow pinch-zoom where
        // the time-based suppression window already expired.
        var gestureHadMultitouch = false;

        var countActivePointers = function() {
          var count = 0;
          for (var key in activePointerIds) {
            if (Object.prototype.hasOwnProperty.call(activePointerIds, key)) {
              count += 1;
            }
          }
          return count;
        };

        var rememberPointerDown = function(event) {
          if (!supportsPointerEvents || !event || event.pointerId === undefined || event.pointerId === null) {
            return;
          }
          var pointerKey = String(event.pointerId);
          // iOS WKWebView can drop pointerup/pointercancel on Home-indicator peek, Control Center,
          // or backgrounding, leaving a stale pointerId that makes every future single-finger touch
          // look like a 2-finger pinch (freezing pan/tap/drag permanently). Prune stale entries
          // whenever a fresh primary single-finger pointer starts.
          if (event.isPrimary === true && !activePointerIds[pointerKey] && getTouchCount(event) <= 1) {
            activePointerIds = {};
            activePointerPositions = {};
            activePointerCount = 0;
            multiTouchPriceScaleState = null;
            gestureHadMultitouch = false;
            chartScaleGestureActive = false;
          }
          activePointerIds[pointerKey] = true;
          var point = getClientPoint(event);
          if (point) {
            activePointerPositions[pointerKey] = { x: point.x, y: point.y };
          }
          activePointerCount = countActivePointers();
          if (activePointerCount >= 2) {
            gestureHadMultitouch = true;
          }
        };

        var releasePointer = function(event) {
          if (!supportsPointerEvents || !event || event.pointerId === undefined || event.pointerId === null) {
            activePointerCount = 0;
            activePointerPositions = {};
            multiTouchPriceScaleState = null;
            return;
          }
          var pointerKey = String(event.pointerId);
          delete activePointerIds[pointerKey];
          delete activePointerPositions[pointerKey];
          activePointerCount = countActivePointers();
          if (activePointerCount < 2) {
            multiTouchPriceScaleState = null;
          }
        };

        var resolveActiveMultiTouchPair = function(event) {
          if (event && event.touches && event.touches.length >= 2) {
            var t0 = event.touches[0];
            var t1 = event.touches[1];
            if (t0 && t1 && isFinite(t0.clientX) && isFinite(t0.clientY) && isFinite(t1.clientX) && isFinite(t1.clientY)) {
              return {
                p1: { x: Number(t0.clientX), y: Number(t0.clientY) },
                p2: { x: Number(t1.clientX), y: Number(t1.clientY) },
              };
            }
          }
          if (supportsPointerEvents && event && event.pointerId !== undefined && event.pointerId !== null) {
            var movePoint = getClientPoint(event);
            if (movePoint && activePointerIds[String(event.pointerId)]) {
              activePointerPositions[String(event.pointerId)] = { x: movePoint.x, y: movePoint.y };
            }
          }
          var points = [];
          for (var key in activePointerPositions) {
            if (Object.prototype.hasOwnProperty.call(activePointerPositions, key) && activePointerPositions[key]) {
              points.push(activePointerPositions[key]);
              if (points.length >= 2) break;
            }
          }
          return points.length >= 2 ? { p1: points[0], p2: points[1] } : null;
        };

        var getTouchCount = function(event) {
          if (!event) return 0;
          if (event.touches && typeof event.touches.length === 'number') {
            return event.touches.length;
          }
          if (event.targetTouches && typeof event.targetTouches.length === 'number') {
            return event.targetTouches.length;
          }
          return 0;
        };

        var isScaleGestureEvent = function(event) {
          return (
            getTouchCount(event) > 1 ||
            activePointerCount > 1 ||
            (supportsPointerEvents && event && event.isPrimary === false)
          );
        };

        var suppressChartTapAfterScale = function() {
          suppressChartTapUntil = Date.now() + CHART_SCALE_TAP_SUPPRESSION_MS;
          pendingPointerTap = null;
          vertPanPending = null;
        };

        var nowHiResMs = function() {
          return (typeof performance !== 'undefined' && typeof performance.now === 'function')
            ? performance.now()
            : Date.now();
        };
        var vertPanState = null; // { startY, startRange, latestRange, pricePerPixel, lastMoveY, lastMoveAt, velocityPxMs }
        var VERT_PAN_THRESHOLD = 4; // px before we commit to a vertical pan (crisp 12px on 3x Retina iPhones)
        var VERT_PAN_PRICE_DELTA_MULTIPLIER = 1;
        // MT5-style kinetic vertical glide tuned for native iOS UIScrollView ProMotion smoothness.
        // Hardware-vsync timestamped decay gives identical silky deceleration on 60Hz and 120Hz iPhones.
        var VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS = 0.16;
        var VERT_PAN_GLIDE_MAX_VELOCITY_PX_MS = 6;
        var VERT_PAN_GLIDE_DECAY_PER_FRAME = 0.968;
        var VERT_PAN_GLIDE_STOP_VELOCITY_PX_MS = 0.015;
        var VERT_PAN_VEL_BUFFER_SIZE = 8;
        var vertPanGlide = null; // { vy, vx, lastAt, pricePerPixel, logicalPerPixel, range, logicalRange, raf }
        var vertPanPending = null; // { startX, startY } - waiting for threshold
        var rightPriceScaleGestureActive = false;
        var rightPriceScaleGestureState = null; // { startX, startY, startRange, latestRange, anchorRatio, referenceSpan, plotHeight, minMove, moved, pointerId, previousTouchAction }
        var RIGHT_PRICE_SCALE_DRAG_THRESHOLD_PX = 3;
        var lastCompletedChartTap = null;
        var lastCompletedRightPriceScaleTap = null;
        var CHART_DOUBLE_TAP_MAX_DELAY_MS = 350;
        var CHART_DOUBLE_TAP_MAX_DISTANCE_PX = 24;

        var clearCompletedChartTap = function() {
          lastCompletedChartTap = null;
        };

        var consumeCompletedChartTap = function(point, completedAt) {
          if (
            !point ||
            typeof point.x !== 'number' ||
            typeof point.y !== 'number' ||
            !isFinite(point.x) ||
            !isFinite(point.y) ||
            typeof completedAt !== 'number' ||
            !isFinite(completedAt)
          ) {
            clearCompletedChartTap();
            return false;
          }
          var previousTap = lastCompletedChartTap;
          var elapsed = previousTap ? completedAt - previousTap.at : Infinity;
          var dx = previousTap ? point.x - previousTap.x : Infinity;
          var dy = previousTap ? point.y - previousTap.y : Infinity;
          var maxDistanceSquared =
            CHART_DOUBLE_TAP_MAX_DISTANCE_PX * CHART_DOUBLE_TAP_MAX_DISTANCE_PX;
          var isDoubleTap =
            !!previousTap &&
            previousTap.splitMode === chartWindowSplitMode &&
            previousTap.splitModeRevision === chartWindowSplitModeRevision &&
            previousTap.dataContextSig === lastInitDataContextSig &&
            elapsed >= 0 &&
            elapsed <= CHART_DOUBLE_TAP_MAX_DELAY_MS &&
            dx * dx + dy * dy <= maxDistanceSquared;
          lastCompletedChartTap = isDoubleTap
            ? null
            : {
              x: point.x,
              y: point.y,
              at: completedAt,
              splitMode: chartWindowSplitMode,
              splitModeRevision: chartWindowSplitModeRevision,
              dataContextSig: lastInitDataContextSig
            };
          return isDoubleTap;
        };

        var clearCompletedRightPriceScaleTap = function() {
          lastCompletedRightPriceScaleTap = null;
        };

        var consumeCompletedRightPriceScaleTap = function(point, completedAt) {
          if (
            !point ||
            typeof point.x !== 'number' ||
            typeof point.y !== 'number' ||
            !isFinite(point.x) ||
            !isFinite(point.y) ||
            typeof completedAt !== 'number' ||
            !isFinite(completedAt)
          ) {
            clearCompletedRightPriceScaleTap();
            return false;
          }
          var previousTap = lastCompletedRightPriceScaleTap;
          var elapsed = previousTap ? completedAt - previousTap.at : Infinity;
          var dx = previousTap ? point.x - previousTap.x : Infinity;
          var dy = previousTap ? point.y - previousTap.y : Infinity;
          var maxDistanceSquared =
            CHART_DOUBLE_TAP_MAX_DISTANCE_PX * CHART_DOUBLE_TAP_MAX_DISTANCE_PX;
          var isDoubleTap =
            !!previousTap &&
            elapsed >= 0 &&
            elapsed <= CHART_DOUBLE_TAP_MAX_DELAY_MS &&
            dx * dx + dy * dy <= maxDistanceSquared;
          lastCompletedRightPriceScaleTap = isDoubleTap
            ? null
            : { x: point.x, y: point.y, at: completedAt };
          return isDoubleTap;
        };

        var isRightPriceScaleGesturePoint = function(clientX, clientY) {
          var point = getRelativePoint(clientX, clientY);
          if (!point) return false;
          // The owned/custom price labels span the full pane, including the
          // visual area reserved below candles for move bars.
          var metrics = resolveFallbackPlotMetrics();
          // Use the exact same fallback geometry that paints the visible axis.
          // On Android Lightweight Charts can report rightAxisWidth=0 while
          // RTX5 still renders its owned 62px strip at the right edge. Using
          // leftAxisWidth + paneWidth in that state places the hit target at
          // chartWidth (offscreen), so every visible axis swipe is missed.
          var axisMetrics = resolveRightPriceScaleFallbackAxisMetrics(metrics);
          var chartWidth = Math.max(0, axisMetrics.chartWidth || el.clientWidth || 0);
          var axisLeft = Math.max(0, Math.min(chartWidth, axisMetrics.axisLeft || 0));
          var axisWidth = Math.max(0, Math.round(axisMetrics.axisWidth || 0));
          var axisRight = Math.min(chartWidth, axisLeft + axisWidth);
          var plotTop = Math.max(0, Math.round(metrics.plotTop || 0));
          var plotBottom = Math.max(
            plotTop + 1,
            Math.round(plotTop + (metrics.plotHeight || metrics.paneHeight || el.clientHeight || 0))
          );
          return point.x >= axisLeft - 6 && point.x <= axisRight + 4 && point.y >= plotTop && point.y <= plotBottom;
        };

        var beginRightPriceScaleGesture = function(event, clientX, clientY) {
          if (isVerticalChartMovementBlocked()) return false;
          var relativePoint = getRelativePoint(clientX, clientY);
          if (!relativePoint) return false;
          var range = normalizePriceRange(resolveVerticalPanStartPriceRange());
          if (!range) return false;
          var startSpan = range.to - range.from;
          if (!(startSpan > 0)) return false;
          var metrics = resolveFallbackPlotMetrics();
          var plotTop = Math.max(0, Number(metrics.plotTop) || 0);
          var plotHeight = Math.max(1, Number(metrics.plotHeight || metrics.paneHeight) || 0);
          var precision = resolveRightPriceScaleFallbackDecimals();
          var minMove = 1 / Math.pow(10, precision);
          var referenceSpan =
            typeof manualPriceScaleReferenceSpan === 'number' && manualPriceScaleReferenceSpan > 0
              ? manualPriceScaleReferenceSpan
              : startSpan;
          // The owned axis interpolates a height-derived number of labels over
          // the full coordinate range. Project that rendered range back into
          // Lightweight Charts' logical range so maximum zoom is exactly one
          // displayed decimal unit between every neighboring label. This also
          // accounts for candle/volume scale margins and short/tall panes.
          var coordinateRange = normalizePriceRange(resolveRightPriceScaleCoordinateRange());
          var coordinateSpan = coordinateRange ? coordinateRange.to - coordinateRange.from : 0;
          var fallbackLabelIntervals = Math.max(
            1,
            resolveRightPriceScaleFallbackLabelCount(metrics) - 1
          );
          var marginProjection = resolveRightPriceScaleCoordinateProjectionRatio(metrics);
          var priceScaleProjection =
            marginProjection > 0 && isFinite(marginProjection)
              ? marginProjection
              : (coordinateSpan > 0 && startSpan > 0 ? coordinateSpan / startSpan : 0);
          var minimumSpan =
            priceScaleProjection > 0 && isFinite(priceScaleProjection)
              ? (minMove * fallbackLabelIntervals) / priceScaleProjection
              : minMove * MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS;
          var octavesToMinimum =
            startSpan > minimumSpan && minimumSpan > 0
              ? Math.log(startSpan / minimumSpan) / Math.LN2
              : MT5_PRICE_SCALE_OCTAVES_PER_PLOT;
          var gestureOctavesPerPlot = Math.max(
            MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
            Math.ceil((octavesToMinimum / 0.55) * 100) / 100
          );
          var gestureMaxDragOctaves = Math.max(
            MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
            Math.ceil(octavesToMinimum) + 4
          );
          var anchorPrice =
            series && typeof series.coordinateToPrice === 'function'
              ? series.coordinateToPrice(relativePoint.y)
              : null;
          var anchorRatio =
            typeof anchorPrice === 'number' && isFinite(anchorPrice)
              ? (range.to - anchorPrice) / startSpan
              : (relativePoint.y - plotTop) / plotHeight;

          clearFreshSeriesVerticalCenterState();
          clearCompletedChartTap();
          if (overlayPriceScaleLockRaf) {
            cancelAnimationFrame(overlayPriceScaleLockRaf);
            overlayPriceScaleLockRaf = 0;
          }
          overlayPriceScaleLockForceAutoScale = false;
          if (priceScaleHealthRaf) {
            cancelAnimationFrame(priceScaleHealthRaf);
            priceScaleHealthRaf = 0;
          }
          var capturedPointerId = null;
          if (
            event &&
            typeof event.pointerId === 'number' &&
            typeof el.setPointerCapture === 'function'
          ) {
            try {
              el.setPointerCapture(event.pointerId);
              capturedPointerId = event.pointerId;
            } catch (_captureErr) {}
          }
          var previousTouchAction = el.style.touchAction;
          el.style.touchAction = 'none';
          rightPriceScaleGestureState = {
            startX: clientX,
            startY: clientY,
            startRange: { from: range.from, to: range.to },
            latestRange: { from: range.from, to: range.to },
            anchorRatio: anchorRatio,
            minMove: minMove,
            minimumSpan: minimumSpan,
            octavesPerPlot: gestureOctavesPerPlot,
            maxDragOctaves: gestureMaxDragOctaves,
            plotHeight: plotHeight,
            referenceSpan: referenceSpan,
            moved: false,
            pointerId: capturedPointerId,
            previousTouchAction: previousTouchAction,
          };
          rightPriceScaleGestureActive = true;
          verticalPricePanGestureActive = true;
          manualVerticalAutoScaleDisabled = false;
          pendingPointerTap = null;
          vertPanState = null;
          vertPanPending = null;
          cancelLightweightChartsActiveTouch();
          deferVerticalGestureDomWork();
          return true;
        };

        var lastVertPanClientX = null;

        var beginVerticalPan = function(clientY) {
          if (isVerticalChartMovementBlocked()) return false;
          if (!chart || !series) return false;
          var priceScaleApi = getRightPriceScaleApi();
          if (!priceScaleApi) return false;
          var range = resolveVerticalPanStartPriceRange();
          if (!isValidPriceRange(range)) return false;
          var metrics = resolvePrimaryPaneMetrics();
          var chartElement = document.getElementById('chart');
          // Cache the drawable candle-pane height once per gesture. Measuring
          // the DOM on every move was a big part of the vertical stutter.
          var chartHeight =
            metrics && typeof metrics.plotHeight === 'number' && metrics.plotHeight > 0
              ? metrics.plotHeight
              : (chartElement ? chartElement.clientHeight : window.innerHeight);
          if (!(chartHeight > 0)) return false;
          clearFreshSeriesVerticalCenterState();
          verticalPricePanGestureActive = true;
          clearCompletedChartTap();
          deferVerticalGestureDomWork();
          rememberManualVerticalPanRange(range);
          if (overlayPriceScaleLockRaf) {
            cancelAnimationFrame(overlayPriceScaleLockRaf);
            overlayPriceScaleLockRaf = 0;
          }
          // A cancelled forced-lock frame must not leak into the next normal
          // lock request and reset this user-owned range after finger-up.
          overlayPriceScaleLockForceAutoScale = false;
          if (priceScaleHealthRaf) {
            cancelAnimationFrame(priceScaleHealthRaf);
            priceScaleHealthRaf = 0;
          }
          if (visibleRangeIdleTimer !== null) {
            clearTimeout(visibleRangeIdleTimer);
            visibleRangeIdleTimer = null;
          }
          var chartPlotWidth =
            metrics && typeof metrics.paneWidth === 'number' && metrics.paneWidth > 0
              ? metrics.paneWidth
              : (chartElement ? Math.max(1, chartElement.clientWidth - 62) : Math.max(1, window.innerWidth - 62));
          var startLogicalRange = getVisibleLogicalRangeSnapshot();
          var logicalSpan =
            startLogicalRange &&
            typeof startLogicalRange.from === 'number' &&
            typeof startLogicalRange.to === 'number' &&
            isFinite(startLogicalRange.from) &&
            isFinite(startLogicalRange.to) &&
            startLogicalRange.to > startLogicalRange.from
              ? startLogicalRange.to - startLogicalRange.from
              : 0;
          var startClientX =
            vertPanPending && typeof vertPanPending.startX === 'number' && isFinite(vertPanPending.startX)
              ? vertPanPending.startX
              : (typeof lastVertPanClientX === 'number' && isFinite(lastVertPanClientX) ? lastVertPanClientX : null);
          var rangeSpan = range.to - range.from;
          var panStartHiRes = nowHiResMs();
          var velYBuf = new Array(VERT_PAN_VEL_BUFFER_SIZE);
          var velXBuf = new Array(VERT_PAN_VEL_BUFFER_SIZE);
          var velTBuf = new Array(VERT_PAN_VEL_BUFFER_SIZE);
          velYBuf[0] = clientY;
          velXBuf[0] = startClientX !== null ? startClientX : 0;
          velTBuf[0] = panStartHiRes;
          vertPanState = {
            startX: startClientX,
            startY: clientY,
            lastMoveX: startClientX,
            startAt: panStartHiRes,
            startRange: { from: range.from, to: range.to },
            latestRange: { from: range.from, to: range.to },
            pricePerPixel: rangeSpan / chartHeight,
            startLogicalRange: logicalSpan > 0 ? { from: startLogicalRange.from, to: startLogicalRange.to } : null,
            latestLogicalRange: logicalSpan > 0 ? { from: startLogicalRange.from, to: startLogicalRange.to } : null,
            logicalPerPixel: logicalSpan > 0 && chartPlotWidth > 0 ? logicalSpan / chartPlotWidth : 0,
            horizontalMoved: false,
            velY: velYBuf,
            velX: velXBuf,
            velT: velTBuf,
            velHead: 1,
            velCount: 1,
          };
          vertPanPending = null;
          syntheticRightPriceScaleFallbackRange = null;
          // Disable auto-scale once at gesture start so per-frame moves skip redundant option churn.
          manualVerticalAutoScaleDisabled = false;
          if (typeof priceScaleApi.setAutoScale === 'function') {
            try {
              priceScaleApi.setAutoScale(false);
              manualVerticalAutoScaleDisabled = true;
            } catch (_beginAutoScaleErr) {}
          }
          if (typeof priceScaleApi.setVisibleRange === 'function') {
            priceScaleApi.setVisibleRange({ from: range.from, to: range.to });
          }
          // Release Lightweight Charts' active touch & 240ms long-tap timer right
          // away because our vertical pan owns touchmove/pointermove from here on.
          cancelLightweightChartsActiveTouch();
          return true;
        };

        var recordVerticalPanVelocitySample = function(clientY, clientX) {
          if (!vertPanState || typeof clientY !== 'number' || !isFinite(clientY)) return;
          var t = nowHiResMs();
          var head = vertPanState.velHead % VERT_PAN_VEL_BUFFER_SIZE;
          vertPanState.velY[head] = clientY;
          vertPanState.velX[head] = (typeof clientX === 'number' && isFinite(clientX))
            ? clientX
            : (vertPanState.lastMoveX !== null ? vertPanState.lastMoveX : 0);
          vertPanState.velT[head] = t;
          vertPanState.velHead = (head + 1) % VERT_PAN_VEL_BUFFER_SIZE;
          if (vertPanState.velCount < VERT_PAN_VEL_BUFFER_SIZE) {
            vertPanState.velCount += 1;
          }
        };

        var resolveVerticalPanReleaseVelocity = function(state) {
          if (!state || !(state.velCount >= 2)) {
            return { vy: 0, vx: 0 };
          }
          var now = nowHiResMs();
          var newestIdx = (state.velHead - 1 + VERT_PAN_VEL_BUFFER_SIZE) % VERT_PAN_VEL_BUFFER_SIZE;
          var newestT = state.velT[newestIdx];
          if (typeof newestT !== 'number' || now - newestT > 95) {
            // The finger paused on the glass before lifting — settle cleanly without a fling.
            return { vy: 0, vx: 0 };
          }
          var newestY = state.velY[newestIdx];
          var newestX = state.velX[newestIdx];
          // Walk backwards across the last ~80ms window so a tiny finger-lift micro-stall on iOS
          // never crushes genuine flick velocity.
          var anchorIdx = newestIdx;
          for (var offset = 1; offset < state.velCount; offset += 1) {
            var idx = (state.velHead - 1 - offset + VERT_PAN_VEL_BUFFER_SIZE) % VERT_PAN_VEL_BUFFER_SIZE;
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
            return { vy: 0, vx: 0 };
          }
          return {
            vy: (newestY - state.velY[anchorIdx]) / spanMs,
            vx: state.horizontalMoved ? (newestX - state.velX[anchorIdx]) / spanMs : 0,
          };
        };

        var renderVerticalPanRange = function(nextRange) {
          if (!isValidPriceRange(nextRange)) return false;
          var priceScaleApi = getRightPriceScaleApi();
          if (!priceScaleApi || typeof priceScaleApi.setVisibleRange !== 'function') return false;
          syntheticRightPriceScaleFallbackRange = null;
          rememberManualVerticalPanRange(nextRange);
          if (!manualVerticalAutoScaleDisabled && typeof priceScaleApi.setAutoScale === 'function') {
            try {
              priceScaleApi.setAutoScale(false);
              manualVerticalAutoScaleDisabled = true;
            } catch (_autoScaleErr) {}
          }
          priceScaleApi.setVisibleRange(nextRange);
          // MT5 parity: the price line moves with the visible range, and its
          // label/right-axis price box must follow during the active drag.
          refreshVerticalGestureOverlayPositions();
          return true;
        };

        var applyRightPriceScaleGestureAt = function(clientY) {
          var state = rightPriceScaleGestureState;
          if (!state || typeof clientY !== 'number' || !isFinite(clientY)) return false;
          var deltaY = clientY - state.startY;
          if (!state.moved && Math.abs(deltaY) < RIGHT_PRICE_SCALE_DRAG_THRESHOLD_PX) {
            return false;
          }
          if (!(typeof manualPriceScaleReferenceSpan === 'number' && manualPriceScaleReferenceSpan > 0)) {
            manualPriceScaleReferenceSpan = state.referenceSpan;
          }
          clearCompletedRightPriceScaleTap();
          // FIX (Smooth Vertical Scale Gesture Ramp):
          // Start with a gentle scaling speed for small finger movements so the chart does not
          // suddenly shrink on a light touch, and smoothly ramp up sensitivity on longer drags
          // so a full finger stretch can still reach the finest 0.01 / 0.1 price step.
          var targetOctavesPerPlot = state.octavesPerPlot || MT5_PRICE_SCALE_OCTAVES_PER_PLOT;
          var rampRatio = Math.min(
            1,
            Math.max(0, (Math.abs(deltaY) - 20) / Math.max(1, (state.plotHeight || 300) * 0.35))
          );
          var effectiveOctavesPerPlot =
            MT5_PRICE_SCALE_OCTAVES_PER_PLOT +
            (targetOctavesPerPlot - MT5_PRICE_SCALE_OCTAVES_PER_PLOT) * rampRatio;
          var nextRange = resolveMt5PriceScaleDragRange({
            startFrom: state.startRange.from,
            startTo: state.startRange.to,
            referenceSpan: state.referenceSpan,
            anchorRatio: state.anchorRatio,
            deltaY: deltaY,
            plotHeight: state.plotHeight,
            minMove: state.minMove,
            minimumSpan: state.minimumSpan,
            octavesPerPlot: effectiveOctavesPerPlot,
            boundOctaves: MT5_PRICE_SCALE_BOUND_OCTAVES,
            maxDragOctaves: state.maxDragOctaves || MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
            minVisibleTickIntervals: MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
          });
          if (!nextRange || !isValidPriceRange(nextRange)) return false;
          state.moved = true;
          state.latestRange = { from: nextRange.from, to: nextRange.to };
          suppressChartTapAfterScale();
          return renderVerticalPanRange(state.latestRange);
        };

        var beginMultiTouchVerticalPriceScale = function(event) {
          if (isVerticalChartMovementBlocked()) return null;
          var pair = resolveActiveMultiTouchPair(event);
          if (!pair || !pair.p1 || !pair.p2) return null;
          var range = normalizePriceRange(resolveVerticalPanStartPriceRange());
          if (!range) return null;
          var startSpan = range.to - range.from;
          if (!(startSpan > 0)) return null;
          var metrics = resolveFallbackPlotMetrics();
          var plotTop = Math.max(0, Number(metrics.plotTop) || 0);
          var plotHeight = Math.max(1, Number(metrics.plotHeight || metrics.paneHeight) || 0);
          var precision = resolveRightPriceScaleFallbackDecimals();
          var minMove = 1 / Math.pow(10, precision);
          var referenceSpan =
            typeof manualPriceScaleReferenceSpan === 'number' && manualPriceScaleReferenceSpan > 0
              ? manualPriceScaleReferenceSpan
              : startSpan;
          var fallbackLabelIntervals = Math.max(
            1,
            resolveRightPriceScaleFallbackLabelCount(metrics) - 1
          );
          var priceScaleProjection = resolveRightPriceScaleCoordinateProjectionRatio(metrics);
          var minimumSpan =
            priceScaleProjection > 0 && isFinite(priceScaleProjection)
              ? (minMove * fallbackLabelIntervals) / priceScaleProjection
              : minMove * MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS;
          var octavesToMinimum =
            startSpan > minimumSpan && minimumSpan > 0
              ? Math.log(startSpan / minimumSpan) / Math.LN2
              : MT5_PRICE_SCALE_OCTAVES_PER_PLOT;
          var centerX = (pair.p1.x + pair.p2.x) / 2;
          var centerY = (pair.p1.y + pair.p2.y) / 2;
          var relativeCenter = getRelativePoint(centerX, centerY);
          var anchorPrice =
            relativeCenter && series && typeof series.coordinateToPrice === 'function'
              ? series.coordinateToPrice(relativeCenter.y)
              : null;
          var anchorRatio =
            typeof anchorPrice === 'number' && isFinite(anchorPrice)
              ? (range.to - anchorPrice) / startSpan
              : (relativeCenter ? (relativeCenter.y - plotTop) / plotHeight : 0.5);
          multiTouchPriceScaleState = {
            startDx: Math.abs(pair.p2.x - pair.p1.x),
            startDy: Math.abs(pair.p2.y - pair.p1.y),
            startRange: { from: range.from, to: range.to },
            anchorRatio: anchorRatio,
            minMove: minMove,
            minimumSpan: minimumSpan,
            octavesPerPlot: Math.max(
              MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
              Math.ceil((octavesToMinimum / 0.45) * 100) / 100
            ),
            maxDragOctaves: Math.max(
              MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
              Math.ceil(octavesToMinimum) + 4
            ),
            plotHeight: plotHeight,
            referenceSpan: referenceSpan,
            onRightAxis:
              isRightPriceScaleGesturePoint(pair.p1.x, pair.p1.y) ||
              isRightPriceScaleGesturePoint(pair.p2.x, pair.p2.y),
            committedVertical: false,
            committedHorizontal: false,
          };
          return multiTouchPriceScaleState;
        };

        var applyMultiTouchVerticalPriceScale = function(event) {
          if (isVerticalChartMovementBlocked()) return false;
          var pair = resolveActiveMultiTouchPair(event);
          if (!pair || !pair.p1 || !pair.p2) return false;
          var state = multiTouchPriceScaleState || beginMultiTouchVerticalPriceScale(event);
          if (!state || state.committedHorizontal) return false;
          var currentDx = Math.abs(pair.p2.x - pair.p1.x);
          var currentDy = Math.abs(pair.p2.y - pair.p1.y);
          var spreadDeltaX = Math.abs(currentDx - state.startDx);
          var spreadDeltaY = currentDy - state.startDy;
          var absSpreadDeltaY = Math.abs(spreadDeltaY);
          // FIX (Two-Finger Pinch Isolation):
          // Only trigger vertical price-scale pinch on the chart body when the fingers move
          // predominantly vertically (dy > 18px and dy > 1.8x dx), preventing normal horizontal
          // candle zoom pinches from accidentally shrinking the vertical price scale.
          if (!state.committedVertical && !state.onRightAxis) {
            if (spreadDeltaX > 6 && spreadDeltaX >= absSpreadDeltaY * 0.85) {
              state.committedHorizontal = true;
              return false;
            }
            if (absSpreadDeltaY < 18 || absSpreadDeltaY <= spreadDeltaX * 1.8) {
              return false;
            }
          } else if (absSpreadDeltaY < 2) {
            return false;
          }
          state.committedVertical = true;
          if (!(typeof manualPriceScaleReferenceSpan === 'number' && manualPriceScaleReferenceSpan > 0)) {
            manualPriceScaleReferenceSpan = state.referenceSpan;
          }
          var targetOctavesPerPlot = state.octavesPerPlot || MT5_PRICE_SCALE_OCTAVES_PER_PLOT;
          var rampRatio = Math.min(
            1,
            Math.max(0, (absSpreadDeltaY - 20) / Math.max(1, (state.plotHeight || 300) * 0.35))
          );
          var effectiveOctavesPerPlot =
            MT5_PRICE_SCALE_OCTAVES_PER_PLOT +
            (targetOctavesPerPlot - MT5_PRICE_SCALE_OCTAVES_PER_PLOT) * rampRatio;
          var nextRange = resolveMt5PriceScaleDragRange({
            startFrom: state.startRange.from,
            startTo: state.startRange.to,
            referenceSpan: state.referenceSpan,
            anchorRatio: state.anchorRatio,
            deltaY: -spreadDeltaY,
            plotHeight: state.plotHeight,
            minMove: state.minMove,
            minimumSpan: state.minimumSpan,
            octavesPerPlot: effectiveOctavesPerPlot,
            boundOctaves: MT5_PRICE_SCALE_BOUND_OCTAVES,
            maxDragOctaves: state.maxDragOctaves,
            minVisibleTickIntervals: MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
          });
          if (!nextRange || !isValidPriceRange(nextRange)) return false;
          return renderVerticalPanRange(nextRange);
        };

        var applyVerticalPanAt = function(clientY) {
          if (!vertPanState || !chart || !series) return;
          // Track high-res frame timestamps for 60Hz/120Hz ProMotion smoothness.
          var moveNow = nowHiResMs();
          if (typeof vertPanState.lastMoveAt === 'number') {
            var moveDt = moveNow - vertPanState.lastMoveAt;
            if (moveDt > 0 && moveDt < 120) {
              var instantVelocity = (clientY - vertPanState.lastMoveY) / moveDt;
              vertPanState.velocityPxMs =
                typeof vertPanState.velocityPxMs === 'number'
                  ? 0.55 * instantVelocity + 0.45 * vertPanState.velocityPxMs
                  : instantVelocity;
            } else if (moveDt >= 120) {
              // The finger paused — a lift now is a place, not a fling.
              vertPanState.velocityPxMs = 0;
            }
          }
          vertPanState.lastMoveY = clientY;
          vertPanState.lastMoveAt = moveNow;
          var currentClientX =
            typeof lastVertPanClientX === 'number' && isFinite(lastVertPanClientX)
              ? lastVertPanClientX
              : vertPanState.lastMoveX;
          if (
            typeof currentClientX === 'number' &&
            isFinite(currentClientX) &&
            typeof vertPanState.startX === 'number' &&
            isFinite(vertPanState.startX) &&
            vertPanState.startLogicalRange &&
            vertPanState.logicalPerPixel > 0
          ) {
            var deltaX = currentClientX - vertPanState.startX;
            vertPanState.lastMoveX = currentClientX;
            if (Math.abs(deltaX) > 0.5 || vertPanState.horizontalMoved) {
              vertPanState.horizontalMoved = true;
              markHorizontalScrollGestureActive();
              var logicalSpan = vertPanState.startLogicalRange.to - vertPanState.startLogicalRange.from;
              var logicalDelta = -deltaX * vertPanState.logicalPerPixel;
              var nextFrom = vertPanState.startLogicalRange.from + logicalDelta;
              var nextTo = vertPanState.startLogicalRange.to + logicalDelta;
              var maxRight = getBoundedLiveRightEdge();
              if (maxRight !== null && nextTo > maxRight) {
                nextTo = maxRight;
                nextFrom = maxRight - logicalSpan;
              }
              if (nextFrom < -0.5) {
                nextFrom = -0.5;
                nextTo = nextFrom + logicalSpan;
              }
              if (
                isFinite(nextFrom) &&
                isFinite(nextTo) &&
                nextTo > nextFrom &&
                chart.timeScale &&
                typeof chart.timeScale === 'function' &&
                typeof chart.timeScale().setVisibleLogicalRange === 'function'
              ) {
                var nextLogicalRange = { from: nextFrom, to: nextTo };
                vertPanState.latestLogicalRange = nextLogicalRange;
                try {
                  chart.timeScale().setVisibleLogicalRange(nextLogicalRange);
                } catch (_horzErr) {}
              }
            }
          }
          // Calculate how much the finger moved in pixels.
          var deltaPixels = clientY - vertPanState.startY;
          // Convert pixel delta to price delta. Dragging up lowers the visible
          // range values; dragging down raises them, matching MT5's chart-body
          // vertical pan direction.
          var priceDelta = deltaPixels * vertPanState.pricePerPixel * VERT_PAN_PRICE_DELTA_MULTIPLIER;
          var nextRange = {
            from: vertPanState.startRange.from + priceDelta,
            to: vertPanState.startRange.to + priceDelta,
          };
          vertPanState.latestRange = nextRange;
          // Apply the range directly without smoothing lag.
          renderVerticalPanRange(nextRange);
        };

        var stopVerticalPanGlide = function() {
          if (vertPanGlide) {
            if (vertPanGlide.raf) {
              try { cancelAnimationFrame(vertPanGlide.raf); } catch (_e) {}
            }
            vertPanGlide = null;
            vertPanGlideActive = false;
            if (activePointerCount <= 0) {
              if (activeHorizontalScrollGesture || horizontalScrollMotionActive) {
                finishHorizontalScrollGesture();
              }
              postChartTouchState(false);
            }
          }
        };
        stopVerticalPanGlideHook = stopVerticalPanGlide;

        // Kinetic continuation of a vertical/2D fling locked to WebKit CADisplayLink
        // hardware VSync timestamps so 60Hz and 120Hz ProMotion iPhones glide without jitter.
        var startVerticalPanGlide = function(
          velocityPxMs,
          pricePerPixel,
          startRange,
          velocityXPxMs,
          logicalPerPixel,
          startLogicalRange
        ) {
          stopVerticalPanGlide();
          if (!isValidPriceRange(startRange) || !(pricePerPixel > 0)) return;
          if (typeof velocityPxMs !== 'number' || !isFinite(velocityPxMs)) return;
          var clampedVelocityY = Math.max(
            -VERT_PAN_GLIDE_MAX_VELOCITY_PX_MS,
            Math.min(VERT_PAN_GLIDE_MAX_VELOCITY_PX_MS, velocityPxMs)
          );
          var clampedVelocityX =
            typeof velocityXPxMs === 'number' &&
            isFinite(velocityXPxMs) &&
            typeof logicalPerPixel === 'number' &&
            logicalPerPixel > 0 &&
            startLogicalRange &&
            startLogicalRange.to > startLogicalRange.from
              ? Math.max(
                  -VERT_PAN_GLIDE_MAX_VELOCITY_PX_MS,
                  Math.min(VERT_PAN_GLIDE_MAX_VELOCITY_PX_MS, velocityXPxMs)
                )
              : 0;
          if (Math.abs(clampedVelocityX) < VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS) {
            clampedVelocityX = 0;
          }
          if (Math.abs(clampedVelocityY) < VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS) return;
          if (isVerticalChartMovementBlocked()) return;
          var state = {
            v: clampedVelocityY,
            vx: clampedVelocityX,
            lastAt: 0,
            pricePerPixel: pricePerPixel,
            logicalPerPixel: logicalPerPixel > 0 ? logicalPerPixel : 0,
            range: { from: startRange.from, to: startRange.to },
            logicalRange: clampedVelocityX !== 0
              ? { from: startLogicalRange.from, to: startLogicalRange.to }
              : null,
            raf: 0,
          };
          vertPanGlide = state;
          vertPanGlideActive = true;
          var step = function(frameTs) {
            if (vertPanGlide !== state) return;
            state.raf = 0;
            if (isVerticalChartMovementBlocked() || !chart || !series) {
              vertPanGlide = null;
              vertPanGlideActive = false;
              if (activePointerCount <= 0) {
                if (activeHorizontalScrollGesture || horizontalScrollMotionActive) {
                  finishHorizontalScrollGesture();
                }
                postChartTouchState(false);
              }
              return;
            }
            var now = (typeof frameTs === 'number' && isFinite(frameTs) && frameTs > 0)
              ? frameTs
              : nowHiResMs();
            var dt = state.lastAt > 0
              ? Math.max(1, Math.min(34, now - state.lastAt))
              : 16.6667;
            state.lastAt = now;
            if (
              state.vx !== 0 &&
              state.logicalRange &&
              state.logicalPerPixel > 0 &&
              chart.timeScale &&
              typeof chart.timeScale === 'function' &&
              typeof chart.timeScale().setVisibleLogicalRange === 'function'
            ) {
              var lSpan = state.logicalRange.to - state.logicalRange.from;
              var lShift = -state.vx * dt * state.logicalPerPixel;
              var nextLFrom = state.logicalRange.from + lShift;
              var nextLTo = state.logicalRange.to + lShift;
              var maxGlideRight = getBoundedLiveRightEdge();
              if (maxGlideRight !== null && nextLTo > maxGlideRight) {
                nextLTo = maxGlideRight;
                nextLFrom = maxGlideRight - lSpan;
                state.vx = 0;
              }
              if (nextLFrom < -0.5) {
                nextLFrom = -0.5;
                nextLTo = nextLFrom + lSpan;
                state.vx = 0;
              }
              if (isFinite(nextLFrom) && isFinite(nextLTo) && nextLTo > nextLFrom) {
                state.logicalRange = { from: nextLFrom, to: nextLTo };
                // Keep post-release glide on the lightweight horizontal motion
                // flag without re-arming activeHorizontalScrollGesture (which
                // represents a finger still down and would block idle settle).
                horizontalScrollMotionActive = true;
                lastOverlayGestureDeferralActivityAt = Date.now();
                try {
                  chart.timeScale().setVisibleLogicalRange(state.logicalRange);
                } catch (_glideHorzErr) {}
              }
            }
            var priceShift = state.v * dt * state.pricePerPixel * VERT_PAN_PRICE_DELTA_MULTIPLIER;
            state.range = {
              from: state.range.from + priceShift,
              to: state.range.to + priceShift,
            };
            renderVerticalPanRange(state.range);
            var decay = Math.pow(VERT_PAN_GLIDE_DECAY_PER_FRAME, dt / 16.6667);
            state.v *= decay;
            state.vx *= decay;
            if (Math.abs(state.vx) <= VERT_PAN_GLIDE_STOP_VELOCITY_PX_MS) {
              state.vx = 0;
            }
            if (Math.abs(state.v) <= VERT_PAN_GLIDE_STOP_VELOCITY_PX_MS) {
              var settledRange = { from: state.range.from, to: state.range.to };
              vertPanGlide = null;
              vertPanGlideActive = false;
              rememberManualVerticalPanRange(settledRange);
              syntheticRightPriceScaleFallbackRange = settledRange;
              applyManualVerticalPanLockedRange();
              if (activePointerCount <= 0) {
                activeHorizontalScrollGesture = false;
                postChartTouchState(false);
              }
              settleVerticalPriceGestureDomWork();
              return;
            }
            state.raf = requestAnimationFrame(step);
          };
          state.raf = requestAnimationFrame(step);
        };

        var vertPanFlushRaf = 0;
        var vertPanLatestY = null;
        var vertPanLatestX = null;

        var cancelQueuedVerticalPanFrame = function() {
          if (vertPanFlushRaf) {
            try { cancelAnimationFrame(vertPanFlushRaf); } catch (_e) {}
            vertPanFlushRaf = 0;
          }
          vertPanLatestY = null;
          vertPanLatestX = null;
        };

        var continueVerticalPan = function(clientY) {
          if (typeof clientY !== 'number' || !isFinite(clientY)) return;
          // Capture every raw touch sample into the high-res velocity ring buffer
          // before VSync coalescing so iOS ProMotion flings retain exact release speed.
          recordVerticalPanVelocitySample(clientY, lastVertPanClientX);
          // Android WebView can postpone requestAnimationFrame callbacks while
          // a long touch stream is active. Write immediately on the first move
          // (0ms initial response) or if rAF is delayed >=24ms, and coalesce
          // continuous moves directly onto every hardware VSync frame (8.33ms on
          // 120Hz ProMotion iPhones, 16.67ms on 60Hz) for zero beat-frequency judder.
          var now = nowHiResMs();
          var lastAppliedAt =
            vertPanState && typeof vertPanState.lastMoveAt === 'number'
              ? vertPanState.lastMoveAt
              : 0;
          if (!lastAppliedAt || now - lastAppliedAt >= 24) {
            cancelQueuedVerticalPanFrame();
            applyVerticalPanAt(clientY);
            return;
          }
          vertPanLatestY = clientY;
          vertPanLatestX = lastVertPanClientX;
          if (vertPanFlushRaf) return;
          vertPanFlushRaf = requestAnimationFrame(function() {
            vertPanFlushRaf = 0;
            var nextY = vertPanLatestY;
            var nextX = vertPanLatestX;
            vertPanLatestY = null;
            vertPanLatestX = null;
            if (typeof nextX === 'number' && isFinite(nextX)) {
              lastVertPanClientX = nextX;
            }
            if (vertPanState && typeof nextY === 'number' && isFinite(nextY)) {
              applyVerticalPanAt(nextY);
            }
          });
        };

        var endVerticalPan = function() {
          if (vertPanFlushRaf) {
            var flushedY = vertPanLatestY;
            var flushedX = vertPanLatestX;
            cancelQueuedVerticalPanFrame();
            if (typeof flushedX === 'number' && isFinite(flushedX)) {
              lastVertPanClientX = flushedX;
            }
            if (vertPanState && typeof flushedY === 'number' && isFinite(flushedY)) {
              applyVerticalPanAt(flushedY);
            }
          }
          var finalRange =
            vertPanState && isValidPriceRange(vertPanState.latestRange)
              ? normalizePriceRange(vertPanState.latestRange)
              : null;
          var releaseVel = resolveVerticalPanReleaseVelocity(vertPanState);
          var flingVelocityPxMs = releaseVel.vy;
          var flingVelocityXPxMs = releaseVel.vx;
          var nowEnd = nowHiResMs();
          if (
            Math.abs(flingVelocityPxMs) < VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS &&
            vertPanState &&
            typeof vertPanState.velocityPxMs === 'number' &&
            isFinite(vertPanState.velocityPxMs) &&
            typeof vertPanState.lastMoveAt === 'number' &&
            nowEnd - vertPanState.lastMoveAt < 95
          ) {
            flingVelocityPxMs = vertPanState.velocityPxMs;
          }
          // A busy JS thread can coalesce a fast fling into one or two move
          // events, leaving per-move velocity unset. Fall back to the whole
          // gesture's displacement/duration for short, fast strokes so a
          // genuine fling still glides.
          if (
            Math.abs(flingVelocityPxMs) < VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS &&
            vertPanState &&
            typeof vertPanState.startAt === 'number' &&
            typeof vertPanState.lastMoveAt === 'number' &&
            typeof vertPanState.lastMoveY === 'number' &&
            nowEnd - vertPanState.lastMoveAt < 120
          ) {
            var gestureDurationMs = vertPanState.lastMoveAt - vertPanState.startAt;
            var gestureDisplacementPx = vertPanState.lastMoveY - vertPanState.startY;
            if (
              gestureDurationMs > 0 &&
              gestureDurationMs <= 350 &&
              Math.abs(gestureDisplacementPx) >= 120
            ) {
              flingVelocityPxMs = gestureDisplacementPx / gestureDurationMs;
            }
          }
          var flingPricePerPixel = vertPanState ? vertPanState.pricePerPixel : 0;
          var flingLogicalPerPixel = vertPanState ? vertPanState.logicalPerPixel : 0;
          var flingLogicalRange = vertPanState && vertPanState.horizontalMoved
            ? vertPanState.latestLogicalRange
            : null;
          if (finalRange) {
            renderVerticalPanRange(finalRange);
          }
          verticalPricePanGestureActive = false;
          if (finalRange) {
            rememberManualVerticalPanRange(finalRange);
            syntheticRightPriceScaleFallbackRange = {
              from: finalRange.from,
              to: finalRange.to,
            };
            applyManualVerticalPanLockedRange();
          }
          vertPanState = null;
          vertPanPending = null;
          if (finalRange && Math.abs(flingVelocityPxMs) >= VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS) {
            // Hand the pan over to the hardware-vsync kinetic glide for MT5-style reach.
            startVerticalPanGlide(
              flingVelocityPxMs,
              flingPricePerPixel,
              finalRange,
              flingVelocityXPxMs,
              flingLogicalPerPixel,
              flingLogicalRange
            );
          }
          if (!vertPanGlide && (verticalGestureDomWorkPending || pendingVerticalOverlayApply)) {
            verticalGestureDomWorkPending = false;
            applyDeferredVerticalOverlayPayload();
          }
          scheduleGestureRightPriceScaleFallbackRefresh();
          if (!vertPanGlide) {
            scheduleOverlayDomRefresh();
            if (horizontalScrollMotionActive) {
              scheduleVisibleRangeIdleWork();
            }
          }
        };

        var settleVerticalPriceGestureDomWork = function() {
          if (verticalGestureDomWorkPending || pendingVerticalOverlayApply) {
            verticalGestureDomWorkPending = false;
            applyDeferredVerticalOverlayPayload();
          }
          scheduleGestureRightPriceScaleFallbackRefresh();
          scheduleOverlayDomRefresh();
          postChartGeometry();
          if (horizontalScrollMotionActive) {
            scheduleVisibleRangeIdleWork();
          }
        };

        var finishRightPriceScaleGesture = function(cancelled) {
          if (!rightPriceScaleGestureActive) {
            return false;
          }
          var gestureState = rightPriceScaleGestureState;
          var finalRange =
            gestureState && gestureState.moved && isValidPriceRange(gestureState.latestRange)
              ? normalizePriceRange(gestureState.latestRange)
              : null;
          if (
            gestureState &&
            gestureState.pointerId !== null &&
            gestureState.pointerId !== undefined &&
            typeof el.releasePointerCapture === 'function'
          ) {
            try { el.releasePointerCapture(gestureState.pointerId); } catch (_releaseErr) {}
          }
          el.style.touchAction =
            gestureState && typeof gestureState.previousTouchAction === 'string'
              ? gestureState.previousTouchAction
              : '';
          rightPriceScaleGestureActive = false;
          rightPriceScaleGestureState = null;
          verticalPricePanGestureActive = false;
          if (isValidPriceRange(finalRange)) {
            clearCompletedRightPriceScaleTap();
            rememberManualVerticalPanRange(finalRange);
            syntheticRightPriceScaleFallbackRange = {
              from: finalRange.from,
              to: finalRange.to,
            };
            applyManualVerticalPanLockedRange();
          } else if (
            cancelled !== true &&
            gestureState &&
            consumeCompletedRightPriceScaleTap(
              { x: gestureState.startX, y: gestureState.startY },
              Date.now()
            )
          ) {
            suppressNextChartClickUntil = Date.now() + 350;
            resetChartVerticalScale();
          }
          settleVerticalPriceGestureDomWork();
          return true;
        };

        var resetAutoScale = function() {
          // Aggressively re-enable autoScale on the right price axis. Use
          // applyOptions({autoScale: true}) AND setAutoScale(true) — the
          // first forces lightweight-charts to reset its internal pinch /
          // pan price-range cache; the second is the older API that some
          // chart builds still respond to. Without both, a previous pinch
          // can leave the visible price range stuck at a 50,000-point
          // span, squashing all candles into a thin horizontal line.
          clearManualPriceScaleState();
          enableRightPriceAutoScale();
          scheduleOverlayDomRefresh();
          postChartGeometry();
        };

        var settlePinchPriceScale = function() {
          if (isDrawingToolInteractionActive()) return;
          // Pinch owns the time scale, not an already user-owned vertical
          // window. Reassert that window after the library's pinch handler;
          // only an explicit reset/double-tap or Auto-scale may clear it.
          if (isManualVerticalPanRangeLocked()) {
            applyManualVerticalPanLockedRange();
            scheduleOverlayDomRefresh();
            postChartGeometry();
            return;
          }
          if (chartAutoScaleEnabled !== true) {
            disableRightPriceAutoScaleForCurrentRange();
            scheduleOverlayDomRefresh();
            postChartGeometry();
            return;
          }
          resetAutoScale();
        };

        var captureTradeLineDragPriceScaleLock = function() {
          var priceScaleApi = getRightPriceScaleApi();
          if (!priceScaleApi || typeof priceScaleApi.getVisibleRange !== 'function') {
            return null;
          }
          var lock = priceScaleApi.getVisibleRange();
          if (!isValidPriceRange(lock)) {
            lock = resolveVerticalPanStartPriceRange();
          }
          if (!isValidPriceRange(lock)) {
            return null;
          }
          if (typeof priceScaleApi.setAutoScale === 'function') {
            try { priceScaleApi.setAutoScale(false); } catch (_e1) {}
          }
          if (typeof priceScaleApi.setVisibleRange === 'function') {
            try { priceScaleApi.setVisibleRange({ from: lock.from, to: lock.to }); } catch (_e2) {}
          }
          return { from: lock.from, to: lock.to };
        };

        var keepTradeLineDragPriceScaleLocked = function(lock) {
          if (!isValidPriceRange(lock)) {
            return;
          }
          var priceScaleApi = getRightPriceScaleApi();
          if (!priceScaleApi) {
            return;
          }
          if (typeof priceScaleApi.setAutoScale === 'function') {
            try { priceScaleApi.setAutoScale(false); } catch (_e1) {}
          }
          if (typeof priceScaleApi.setVisibleRange === 'function') {
            try { priceScaleApi.setVisibleRange({ from: lock.from, to: lock.to }); } catch (_e2) {}
          }
        };

        var resolveTradeLineDragHitFromEvent = function(event) {
          var pointFromEvent = getClientPoint(event);
          if (!pointFromEvent) return null;
          var point = getClampedRelativePoint(pointFromEvent.x, pointFromEvent.y);
          if (!point) return null;
          var handle = event.target && typeof event.target.closest === 'function'
            ? event.target.closest('[data-trade-stop-drag-key]') : null;
          var handleKey = handle && handle.getAttribute('data-trade-stop-drag-key');
          var handleLine = handleKey && resolveDraggableOverlayPriceLines().find(function(line) { return line.dragKey === handleKey; });
          var hit = handleLine ? { dragKey: handleLine.dragKey, price: handleLine.price, y: series.priceToCoordinate(handleLine.price) }
            : pickDraggableOverlayLineAtY(point.y);
          if (!hit || !hit.dragKey) return null;
          return {
            hit: hit,
            pointFromEvent: pointFromEvent,
            handle: !!handleLine,
          };
        };

        var beginTradeLineDrag = function(event, initialHit) {
          var hit = initialHit || null;
          if (!hit) {
            var resolvedHit = resolveTradeLineDragHitFromEvent(event);
            hit = resolvedHit && resolvedHit.hit;
          }
          if (!hit || !hit.dragKey) return false;
          var positionDragLine = ((_overlayPayload && _overlayPayload.priceLines) || []).find(function(line) { return line.dragKey === hit.dragKey; });
          var positionDragControl = positionDragLine && positionDragLine.positionControl;
          if (positionDragControl && (positionControlPending[positionDragControl.positionKey]
            || positionControlModifyPending[positionDragControl.positionKey] || positionControlMutationPending[positionDragControl.positionKey])) return false;
          var startPrice = sanitizeOverlayDragPrice(hit.price);
          cancelChartTradeLineDragMove();
          // Capture the pointer so subsequent move/up events route to us
          // even when the finger leaves the chart bounds. Disable the chart
          // element's default touch-action panning so the page doesn't
          // scroll while the user is dragging the line vertically.
          var capturedPointerId = null;
          if (event && typeof event.pointerId === 'number' && typeof el.setPointerCapture === 'function') {
            try {
              el.setPointerCapture(event.pointerId);
              capturedPointerId = event.pointerId;
            } catch (_e) {}
          }
          var prevTouchAction = el.style.touchAction;
          el.style.touchAction = 'none';
          var startPointFromEvent = getClientPoint(event);
          var startPoint = startPointFromEvent
            ? getTradeLineDragPoint(startPointFromEvent.x, startPointFromEvent.y)
            : null;
          var manualRangeBeforeDrag = isManualVerticalPanRangeLocked()
            ? normalizePriceRange(manualVerticalPanLockedRange)
            : null;
          var manualReferenceSpanBeforeDrag =
            typeof manualPriceScaleReferenceSpan === 'number' &&
            isFinite(manualPriceScaleReferenceSpan) &&
            manualPriceScaleReferenceSpan > 0
              ? manualPriceScaleReferenceSpan
              : null;
          activeTradeLineDrag = {
            dragKey: hit.dragKey,
            startPrice: typeof startPrice === 'number' && isFinite(startPrice) ? startPrice : hit.price,
            lastPrice: typeof startPrice === 'number' && isFinite(startPrice) ? startPrice : hit.price,
            pointerX: startPoint && typeof startPoint.x === 'number' ? startPoint.x : null,
            pointerY: startPoint && typeof startPoint.y === 'number' ? startPoint.y : hit.y,
            pointerOffsetY: startPoint && typeof startPoint.y === 'number' && typeof hit.y === 'number' ? startPoint.y - hit.y : 0,
            pointerId: capturedPointerId,
            prevTouchAction: prevTouchAction,
            priceScaleRangeLock: captureTradeLineDragPriceScaleLock(),
            logicalRangeLock: getVisibleLogicalRangeSnapshot(),
            manualRangeBeforeDrag: manualRangeBeforeDrag,
            manualReferenceSpanBeforeDrag: manualReferenceSpanBeforeDrag,
          };
          prepareTradeLineMagnifierSources();
          suspendChartTouchInteractions();
          cancelLightweightChartsActiveTouch();
          // Reapplying the current range also stops the chart's kinetic scroll.
          keepTradeLineDragTimeScaleLocked(true);
          pendingPointerTap = null;
          vertPanState = null;
          vertPanPending = null;
          suppressNextChartClickUntil = Date.now() + 350;
          updateDraggedOverlayLinePreview(activeTradeLineDrag.dragKey, activeTradeLineDrag.lastPrice);
          postChartTradeLineDrag(
            'start',
            activeTradeLineDrag.dragKey,
            roundOverlayDragPrice(activeTradeLineDrag.lastPrice) || activeTradeLineDrag.lastPrice
          );
          scheduleOverlayDomRefresh();
          if (event && typeof event.stopImmediatePropagation === 'function') {
            event.stopImmediatePropagation();
          }
          stopChartEvent(event);
          return true;
        };

        var pendingPositionStopHold = null;
        var cancelPositionStopHold = function() {
          if (pendingPositionStopHold) clearTimeout(pendingPositionStopHold.timer);
          pendingPositionStopHold = null;
        };
        var beginTradeLineDragFromHit = function(event, resolvedHit) {
          if (!resolvedHit || !resolvedHit.hit || !resolvedHit.hit.dragKey) {
            return false;
          }
          // Existing-position SL/TP lines and draft levels both use direct manipulation.
          return beginTradeLineDrag(event, resolvedHit.hit);
        };

        var continueTradeLineDrag = function(event) {
          if (!activeTradeLineDrag) return false;
          keepTradeLineDragTimeScaleLocked(false);
          keepTradeLineDragPriceScaleLocked(activeTradeLineDrag.priceScaleRangeLock);
          var pointFromEvent = getClientPoint(event);
          if (!pointFromEvent) {
            stopChartEvent(event);
            return true;
          }
          var point = getTradeLineDragPoint(pointFromEvent.x, pointFromEvent.y);
          if (!point) {
            stopChartEvent(event);
            return true;
          }
          activeTradeLineDrag.pointerX = point.x;
          activeTradeLineDrag.pointerY = point.y;
          // The pointer can move while a rounded/edge-clamped price stays the
          // same. Refresh the loupe independently so it never lags the finger.
          scheduleTradeLineDragDomRefresh();
          var nextPrice = resolveTradeLineDragPrice(point);
          if (typeof nextPrice === 'number' && isFinite(nextPrice) && nextPrice > 0) {
            if (activeTradeLineDrag.lastPrice !== nextPrice) {
              activeTradeLineDrag.lastPrice = nextPrice;
              updateDraggedOverlayLinePreview(activeTradeLineDrag.dragKey, nextPrice);
              var nativeMovePrice = roundOverlayDragPrice(nextPrice);
              if (typeof nativeMovePrice === 'number' && isFinite(nativeMovePrice) && nativeMovePrice > 0) {
                scheduleChartTradeLineDragMove(activeTradeLineDrag.dragKey, nativeMovePrice);
              }
            } else {
              updateDraggedOverlayLinePreview(activeTradeLineDrag.dragKey, nextPrice);
            }
          }
          keepTradeLineDragPriceScaleLocked(activeTradeLineDrag.priceScaleRangeLock);
          stopChartEvent(event);
          return true;
        };

        var finishTradeLineDrag = function(event, cancelled) {
          if (!activeTradeLineDrag) return false;
          keepTradeLineDragTimeScaleLocked(false);
          var drag = activeTradeLineDrag;
          activeTradeLineDrag = null;
          hideTradeLineMagnifier();
          discardTradeLineMagnifierSources();
          // Release the pointer capture and restore the original touch
          // action so the chart resumes its normal pan/scroll behaviour.
          if (drag.pointerId !== null && drag.pointerId !== undefined && typeof el.releasePointerCapture === 'function') {
            try { el.releasePointerCapture(drag.pointerId); } catch (_e) {}
          }
          el.style.touchAction = drag.prevTouchAction || '';
          restoreChartTouchInteractions();
          suppressNextChartClickUntil = Date.now() + 350;

          if (!cancelled) {
            var pointFromEvent = getClientPoint(event);
            var point = pointFromEvent ? getTradeLineDragPoint(pointFromEvent.x, pointFromEvent.y) : null;
            if (point) {
              var finalPrice = resolveTradeLineDragPrice(point, drag);
              if (typeof finalPrice === 'number' && isFinite(finalPrice) && finalPrice > 0) {
                drag.lastPrice = finalPrice;
                updateDraggedOverlayLinePreview(drag.dragKey, finalPrice);
              }
            }
          } else if (typeof drag.startPrice === 'number' && isFinite(drag.startPrice) && drag.startPrice > 0) {
            drag.lastPrice = drag.startPrice;
            updateDraggedOverlayLinePreview(drag.dragKey, drag.startPrice);
          }

          var committedDragPrice = roundOverlayDragPrice(drag.lastPrice) || drag.lastPrice;
          if (
            !cancelled &&
            typeof isWrongSidePositionStopDrag === 'function' &&
            isWrongSidePositionStopDrag(drag.dragKey, committedDragPrice) &&
            typeof drag.startPrice === 'number' &&
            isFinite(drag.startPrice) &&
            drag.startPrice > 0
          ) {
            // Immediately snap the WebView line back to its valid pre-drag price so the
            // SL/TP line never stays rendered on the wrong side while the error popup shows.
            updateDraggedOverlayLinePreview(drag.dragKey, drag.startPrice);
          }

          cancelChartTradeLineDragMove();
          keepTradeLineDragPriceScaleLocked(drag.priceScaleRangeLock);
          if (isValidPriceRange(drag.manualRangeBeforeDrag)) {
            rememberManualVerticalPanRange(drag.manualRangeBeforeDrag);
            manualPriceScaleReferenceSpan = drag.manualReferenceSpanBeforeDrag ||
              (drag.manualRangeBeforeDrag.to - drag.manualRangeBeforeDrag.from);
            applyManualVerticalPanLockedRange();
          } else if (chartAutoScaleEnabled === true) {
            // Restore auto-scale only when the user explicitly enabled Auto-scale.
            enableRightPriceAutoScale();
          } else {
            // Keep Auto-scale OFF after release so vertical chart movement resumes.
            disableRightPriceAutoScaleForCurrentRange();
          }
          postChartTradeLineDrag(cancelled ? 'cancel' : 'end', drag.dragKey, committedDragPrice);
          pendingPointerTap = null;
          scheduleTradeLineDragDomRefresh();
          stopChartEvent(event);
          return true;
        };

        var applyHeldOpenPositionVisual = function(openId, highlighted) {
          if (!openId) return;
          var labelNode = _overlayDomNodesByKey['label:anchored:' + openId];
          if (labelNode && labelNode.style) {
            labelNode.style.outline = highlighted ? '1px solid currentColor' : 'none';
            labelNode.style.borderRadius = highlighted ? '3px' : '0';
            labelNode.style.padding = highlighted ? '0 3px' : '0';
          }
        };

        var cancelPendingOpenPositionHold = function() {
          if (pendingOpenPositionHold && pendingOpenPositionHold.timer !== null) {
            clearTimeout(pendingOpenPositionHold.timer);
          }
          pendingOpenPositionHold = null;
        };

        var restoreSyntheticHoldStopLine = function(hold, dragKey) {
          if (!hold || !dragKey) return;
          var roleMatch = /^position-stop:(sl|tp):(.+)$/.exec(dragKey);
          var role = roleMatch ? roleMatch[1] : null;
          var lineId = roleMatch ? (roleMatch[1] + '-' + roleMatch[2]) : null;
          var hasInitialSnapshot = Boolean(
            role &&
            hold.initialStopLinesByRole &&
            Object.prototype.hasOwnProperty.call(hold.initialStopLinesByRole, role)
          );
          var hadOriginal = hold.originalLinesByDragKey && Object.prototype.hasOwnProperty.call(hold.originalLinesByDragKey, dragKey);
          var originalLine = hasInitialSnapshot
            ? hold.initialStopLinesByRole[role]
            : (hadOriginal ? hold.originalLinesByDragKey[dragKey] : null);
          var restoreFromPayload = function(payload) {
            if (!payload || !Array.isArray(payload.priceLines)) return payload;
            var nextLines = [];
            var restored = false;
            for (var i = 0; i < payload.priceLines.length; i++) {
              var ln = payload.priceLines[i];
              if (ln && (ln.dragKey === dragKey || (lineId && ln.id === lineId))) {
                if (originalLine && !restored) {
                  nextLines.push(originalLine);
                  restored = true;
                }
                continue;
              }
              nextLines.push(ln);
            }
            if (originalLine && !restored) {
              nextLines.push(originalLine);
            }
            return Object.assign({}, payload, { priceLines: nextLines });
          };
          _overlayPayload = restoreFromPayload(_overlayPayload);
          _appliedOverlayPayload = restoreFromPayload(_appliedOverlayPayload);
          var nativeEntry = _overlayPriceLinesByDragKey ? _overlayPriceLinesByDragKey[dragKey] : null;
          var nativeApi = nativeEntry && (nativeEntry.api || nativeEntry.handle);
          if (originalLine && typeof originalLine.price === 'number' && isFinite(originalLine.price) && originalLine.price > 0) {
            if (nativeEntry && nativeEntry.line) {
              nativeEntry.line.price = originalLine.price;
            }
            if (nativeApi && typeof nativeApi.applyOptions === 'function') {
              try { nativeApi.applyOptions({ price: originalLine.price, axisLabelVisible: false, title: '' }); } catch (_restoreApplyErr) {}
            }
          } else {
            if (nativeApi && series && typeof series.removePriceLine === 'function') {
              try { series.removePriceLine(nativeApi); } catch (_restoreRemoveErr) {}
            }
            if (nativeApi && typeof _positionLinesArr !== 'undefined' && Array.isArray(_positionLinesArr)) {
              _positionLinesArr = _positionLinesArr.filter(function(item) { return item !== nativeApi; });
            }
            if (_overlayPriceLinesByDragKey && Object.prototype.hasOwnProperty.call(_overlayPriceLinesByDragKey, dragKey)) {
              delete _overlayPriceLinesByDragKey[dragKey];
            }
          }
          if (hold.originalLinesByDragKey) {
            delete hold.originalLinesByDragKey[dragKey];
          }
        };

        var upsertSyntheticHoldStopLine = function(hold, role, price) {
          if (!hold || (role !== 'sl' && role !== 'tp')) return null;
          var dragKey = 'position-stop:' + role + ':' + hold.positionId;
          var lineId = role + '-' + hold.positionId;
          var color = role === 'tp'
            ? (hold.tpColor || '#4597FF')
            : (hold.slColor || '#F23645');
          var roleText = role.toUpperCase();
          var formattedPrice = formatChartBrokerPrice(price);
          var existingLines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
            ? _overlayPayload.priceLines
            : [];
          var existingLine = null;
          for (var i = 0; i < existingLines.length; i++) {
            var candidate = existingLines[i];
            if (candidate && (candidate.dragKey === dragKey || candidate.id === lineId)) {
              existingLine = candidate;
              break;
            }
          }
          if (!hold.originalLinesByDragKey) {
            hold.originalLinesByDragKey = Object.create(null);
          }
          if (!Object.prototype.hasOwnProperty.call(hold.originalLinesByDragKey, dragKey)) {
            hold.originalLinesByDragKey[dragKey] = existingLine ? Object.assign({}, existingLine) : null;
          }
          var syntheticLine = existingLine
            ? withDraggedOverlayLinePrice(
                Object.assign({}, existingLine, {
                  dragKey: dragKey,
                  positionControl: existingLine.positionControl || hold.positionControl,
                }),
                price
              )
            : {
                id: lineId,
                price: price,
                color: color,
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: false,
                title: roleText + ' ' + formattedPrice,
                labelSideText: roleText,
                labelValueText: formattedPrice,
                labelSideColor: color,
                labelValueColor: color,
                labelPlacement: 'line',
                dragKey: dragKey,
                positionControl: hold.positionControl,
              };
          var applyToPayload = function(payload) {
            if (!payload || !Array.isArray(payload.priceLines)) return payload;
            var replaced = false;
            var nextLines = payload.priceLines.map(function(ln) {
              if (ln && (ln.dragKey === dragKey || ln.id === lineId)) {
                replaced = true;
                return syntheticLine;
              }
              return ln;
            });
            if (!replaced) {
              nextLines.push(syntheticLine);
            }
            return Object.assign({}, payload, { priceLines: nextLines });
          };
          _overlayPayload = applyToPayload(_overlayPayload);
          _appliedOverlayPayload = applyToPayload(_appliedOverlayPayload);
          return syntheticLine;
        };

        var activateOpenPositionHold = function(pending) {
          if (!pending || !pending.openLine) return;
          pendingOpenPositionHold = null;
          if (activeTradeLineDrag || activeOpenPositionHold || rightPriceScaleGestureActive) {
            return;
          }
          var openLine = pending.openLine;
          var openId = String(openLine.id || '');
          var positionId = openId.indexOf('open-') === 0 ? openId.slice(5) : openId;
          if (!positionId) return;

          // Engage temporary auto-scale and immediately stop vertical/horizontal
          // chart movement while the user holds the trade.
          openPositionHoldAutoScaleActive = true;
          pendingPointerTap = null;
          clearCompletedChartTap();
          vertPanPending = null;
          if (vertPanState) {
            vertPanState = null;
            verticalPricePanGestureActive = false;
          }
          stopVerticalPanGlide();

          var capturedPointerId = null;
          if (pending.pointerId !== null && pending.pointerId !== undefined && typeof el.setPointerCapture === 'function') {
            try {
              el.setPointerCapture(pending.pointerId);
              capturedPointerId = pending.pointerId;
            } catch (_e) {}
          }
          var prevTouchAction = el.style.touchAction;
          el.style.touchAction = 'none';
          suspendChartTouchInteractions();
          cancelLightweightChartsActiveTouch();
          keepTradeLineDragTimeScaleLocked(true);

          var wasAutoScaleEnabled = chartAutoScaleEnabled === true;
          var manualRangeBeforeHold = isManualVerticalPanRangeLocked()
            ? normalizePriceRange(manualVerticalPanLockedRange)
            : null;
          var manualReferenceSpanBeforeHold =
            typeof manualPriceScaleReferenceSpan === 'number' &&
            isFinite(manualPriceScaleReferenceSpan) &&
            manualPriceScaleReferenceSpan > 0
              ? manualPriceScaleReferenceSpan
              : null;

          // Enable auto-scale while holding the trade so vertical chart movement
          // stays stopped and candles remain cleanly framed.
          enableRightPriceAutoScale();
          suppressNextChartClickUntil = Date.now() + 450;

          var parsedMeta = parseOverlayOpenPositionSideAndLot(
            openLine.labelSideText,
            openLine.positionSide,
            openLine.positionVolume
          );
          var positionSide = parsedMeta.side === 'SELL' ? 'sell' : 'buy';
          var positionControl = openLine.positionControl || null;
          var controlBusy = Boolean(
            positionControl && (
              positionControlPending[positionControl.positionKey] ||
              positionControlModifyPending[positionControl.positionKey] ||
              positionControlMutationPending[positionControl.positionKey]
            )
          );
          var allowStopDrag = Boolean(
            openLine.allowHoldStopDrag !== false &&
            positionControl &&
            !positionControl.modifyDisabledReason &&
            !positionControl.tradingDisabledReason &&
            !controlBusy
          );

          var preHoldLines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
            ? _overlayPayload.priceLines
            : [];
          var initialSlLine = null;
          var initialTpLine = null;
          var slDragKeyInit = 'position-stop:sl:' + positionId;
          var tpDragKeyInit = 'position-stop:tp:' + positionId;
          var slIdInit = 'sl-' + positionId;
          var tpIdInit = 'tp-' + positionId;
          for (var initIdx = 0; initIdx < preHoldLines.length; initIdx++) {
            var initLn = preHoldLines[initIdx];
            if (!initLn) continue;
            if (!initialSlLine && (initLn.dragKey === slDragKeyInit || initLn.id === slIdInit)) {
              initialSlLine = Object.assign({}, initLn);
            } else if (!initialTpLine && (initLn.dragKey === tpDragKeyInit || initLn.id === tpIdInit)) {
              initialTpLine = Object.assign({}, initLn);
            }
          }

          suppressedHoldStopRole = null;
          activeOpenPositionHold = {
            openId: openId,
            positionId: positionId,
            positionSide: positionSide,
            entryPrice: openLine.price,
            positionControl: positionControl,
            tpColor: openLine.positionTpColor || '#4597FF',
            slColor: openLine.positionSlColor || '#F23645',
            allowStopDrag: allowStopDrag,
            pointerId: capturedPointerId,
            prevTouchAction: prevTouchAction,
            startX: pending.startX,
            startY: pending.startY,
            wasAutoScaleEnabled: wasAutoScaleEnabled,
            manualRangeBeforeHold: manualRangeBeforeHold,
            manualReferenceSpanBeforeHold: manualReferenceSpanBeforeHold,
            logicalRangeLock: getVisibleLogicalRangeSnapshot(),
            activeRole: null,
            activeDragKey: null,
            lastPrice: null,
            initialStopLinesByRole: {
              sl: initialSlLine,
              tp: initialTpLine,
            },
            originalLinesByDragKey: Object.create(null),
          };
          applyHeldOpenPositionVisual(openId, true);
          scheduleOverlayDomRefresh();
        };

        var beginOpenPositionHoldTimer = function(event, clientPoint, openLine) {
          cancelPendingOpenPositionHold();
          if (!clientPoint || !openLine || !openLine.id) return false;
          var pointerId = event && typeof event.pointerId === 'number' ? event.pointerId : null;
          var pending = {
            startX: clientPoint.x,
            startY: clientPoint.y,
            pointerId: pointerId,
            openLine: openLine,
            timer: null,
          };
          pending.timer = setTimeout(function() {
            if (pendingOpenPositionHold === pending) {
              activateOpenPositionHold(pending);
            }
          }, OPEN_POSITION_HOLD_DELAY_MS);
          pendingOpenPositionHold = pending;
          return true;
        };

        var continueOpenPositionHold = function(event) {
          if (!activeOpenPositionHold) return false;
          var hold = activeOpenPositionHold;
          keepTradeLineDragTimeScaleLocked(false);
          var pointFromEvent = getClientPoint(event);
          if (!pointFromEvent) {
            stopChartEvent(event);
            return true;
          }
          var point = getTradeLineDragPoint(pointFromEvent.x, pointFromEvent.y);
          if (!point) {
            stopChartEvent(event);
            return true;
          }
          if (!hold.allowStopDrag) {
            stopChartEvent(event);
            return true;
          }

          var movedY = Math.abs(pointFromEvent.y - hold.startY);
          if (!hold.activeRole && movedY < OPEN_POSITION_HOLD_DRAG_THRESHOLD_PX) {
            stopChartEvent(event);
            return true;
          }

          var rawPrice = series && typeof series.coordinateToPrice === 'function'
            ? sanitizeOverlayDragPrice(series.coordinateToPrice(point.y))
            : null;
          if (!(typeof rawPrice === 'number' && isFinite(rawPrice) && rawPrice > 0)) {
            stopChartEvent(event);
            return true;
          }

          var referencePrice = resolveOpenPositionHoldReferencePrice(hold.positionSide, hold.entryPrice);
          var nextRole = resolveHoldStopRoleForPrice(
            hold.positionSide,
            rawPrice,
            referencePrice,
            hold.entryPrice
          );
          if (!nextRole) {
            stopChartEvent(event);
            return true;
          }

          var nextDragKey = 'position-stop:' + nextRole + ':' + hold.positionId;
          if (hold.activeRole !== nextRole) {
            // Crossing the live price flips cleanly between TP and SL.
            if (hold.activeDragKey) {
              cancelChartTradeLineDragMove();
              var prevRole = hold.activeRole;
              var prevOriginal = hold.originalLinesByDragKey && hold.originalLinesByDragKey[hold.activeDragKey];
              var cancelPrice = prevOriginal && typeof prevOriginal.price === 'number' && isFinite(prevOriginal.price) && prevOriginal.price > 0
                ? prevOriginal.price
                : (hold.lastPrice || hold.entryPrice);
              if (prevRole === 'sl' || prevRole === 'tp') {
                suppressedHoldStopRole = {
                  positionId: hold.positionId,
                  role: prevRole,
                  until: Date.now() + 450,
                  initialLine: hold.initialStopLinesByRole ? hold.initialStopLinesByRole[prevRole] : null,
                };
              }
              postChartTradeLineDrag('cancel', hold.activeDragKey, roundOverlayDragPrice(cancelPrice) || cancelPrice, hold.positionControl);
              restoreSyntheticHoldStopLine(hold, hold.activeDragKey);
            }
            if (
              suppressedHoldStopRole &&
              suppressedHoldStopRole.positionId === hold.positionId &&
              suppressedHoldStopRole.role === nextRole
            ) {
              suppressedHoldStopRole = null;
            }

            var syntheticLine = upsertSyntheticHoldStopLine(hold, nextRole, rawPrice);
            hold.activeRole = nextRole;
            hold.activeDragKey = nextDragKey;
            hold.lastPrice = rawPrice;

            activeTradeLineDrag = {
              dragKey: nextDragKey,
              startPrice: rawPrice,
              lastPrice: rawPrice,
              pointerX: point.x,
              pointerY: point.y,
              pointerOffsetY: 0,
              pointerId: hold.pointerId,
              prevTouchAction: hold.prevTouchAction,
              priceScaleRangeLock: null,
              logicalRangeLock: hold.logicalRangeLock,
              manualRangeBeforeDrag: hold.manualRangeBeforeHold,
              manualReferenceSpanBeforeDrag: hold.manualReferenceSpanBeforeHold,
              fromOpenPositionHold: true,
              syntheticLine: syntheticLine,
              positionControl: hold.positionControl,
            };
            prepareTradeLineMagnifierSources();
            postChartTradeLineDrag(
              'start',
              nextDragKey,
              roundOverlayDragPrice(rawPrice) || rawPrice,
              hold.positionControl
            );
            scheduleTradeLineDragDomRefresh();
            stopChartEvent(event);
            return true;
          }

          hold.lastPrice = rawPrice;
          if (activeTradeLineDrag && activeTradeLineDrag.dragKey === nextDragKey) {
            activeTradeLineDrag.pointerX = point.x;
            activeTradeLineDrag.pointerY = point.y;
            activeTradeLineDrag.lastPrice = rawPrice;
            if (activeTradeLineDrag.syntheticLine) {
              activeTradeLineDrag.syntheticLine = withDraggedOverlayLinePrice(activeTradeLineDrag.syntheticLine, rawPrice);
            }
          }
          updateDraggedOverlayLinePreview(nextDragKey, rawPrice);
          var nativeMovePrice = roundOverlayDragPrice(rawPrice);
          if (typeof nativeMovePrice === 'number' && isFinite(nativeMovePrice) && nativeMovePrice > 0) {
            scheduleChartTradeLineDragMove(nextDragKey, nativeMovePrice);
          }
          scheduleTradeLineDragDomRefresh();
          stopChartEvent(event);
          return true;
        };

        var finishOpenPositionHold = function(event, cancelled) {
          cancelPendingOpenPositionHold();
          if (!activeOpenPositionHold) return false;
          var hold = activeOpenPositionHold;
          activeOpenPositionHold = null;

          applyHeldOpenPositionVisual(hold.openId, false);
          keepTradeLineDragTimeScaleLocked(false);

          var committedDragKey = hold.activeDragKey;
          var finalPrice = hold.lastPrice;
          if (committedDragKey && !cancelled) {
            var pointFromEvent = getClientPoint(event);
            var point = pointFromEvent ? getTradeLineDragPoint(pointFromEvent.x, pointFromEvent.y) : null;
            if (point && series && typeof series.coordinateToPrice === 'function') {
              var resolvedFinal = sanitizeOverlayDragPrice(series.coordinateToPrice(point.y));
              if (typeof resolvedFinal === 'number' && isFinite(resolvedFinal) && resolvedFinal > 0) {
                var finalRef = resolveOpenPositionHoldReferencePrice(hold.positionSide, hold.entryPrice);
                var finalRole = resolveHoldStopRoleForPrice(hold.positionSide, resolvedFinal, finalRef, hold.entryPrice);
                if (finalRole === hold.activeRole) {
                  finalPrice = resolvedFinal;
                  updateDraggedOverlayLinePreview(committedDragKey, finalPrice);
                }
              }
            }
          }

          cancelChartTradeLineDragMove();
          if (activeTradeLineDrag && activeTradeLineDrag.fromOpenPositionHold) {
            activeTradeLineDrag = null;
          }
          hideTradeLineMagnifier();
          discardTradeLineMagnifierSources();

          if (hold.pointerId !== null && hold.pointerId !== undefined && typeof el.releasePointerCapture === 'function') {
            try { el.releasePointerCapture(hold.pointerId); } catch (_e) {}
          }
          el.style.touchAction = hold.prevTouchAction || '';
          restoreChartTouchInteractions();
          suppressNextChartClickUntil = Date.now() + 350;

          if (committedDragKey) {
            if (cancelled) {
              var origLine = hold.originalLinesByDragKey && hold.originalLinesByDragKey[committedDragKey];
              var cancelPrice = origLine && typeof origLine.price === 'number' && isFinite(origLine.price) && origLine.price > 0
                ? origLine.price
                : (finalPrice || hold.entryPrice);
              restoreSyntheticHoldStopLine(hold, committedDragKey);
              postChartTradeLineDrag('cancel', committedDragKey, roundOverlayDragPrice(cancelPrice) || cancelPrice, hold.positionControl);
            } else if (typeof finalPrice === 'number' && isFinite(finalPrice) && finalPrice > 0) {
              postChartTradeLineDrag('end', committedDragKey, roundOverlayDragPrice(finalPrice) || finalPrice, hold.positionControl);
            }
          }

          // Release temporary hold auto-scale so auto-scale returns OFF and
          // vertical chart movement immediately works again.
          openPositionHoldAutoScaleActive = false;
          if (chartAutoScaleEnabled === true) {
            enableRightPriceAutoScale();
          } else {
            disableRightPriceAutoScaleForCurrentRange();
          }

          if (hold.activeRole === 'sl' || hold.activeRole === 'tp') {
            var inactiveRole = hold.activeRole === 'tp' ? 'sl' : 'tp';
            restoreSyntheticHoldStopLine(hold, 'position-stop:' + inactiveRole + ':' + hold.positionId);
            var roleToSuppress = cancelled ? hold.activeRole : inactiveRole;
            suppressedHoldStopRole = {
              positionId: hold.positionId,
              role: roleToSuppress,
              until: Date.now() + 450,
              initialLine: hold.initialStopLinesByRole ? hold.initialStopLinesByRole[roleToSuppress] : null,
            };
          }
          pendingPointerTap = null;
          vertPanPending = null;
          if (_overlayPayload && typeof applyOverlayPayload === 'function') {
            applyOverlayPayload(_overlayPayload);
          } else {
            scheduleOverlayDomRefresh();
          }
          postChartGeometry();
          stopChartEvent(event);
          return true;
        };

        var onPointerDown = function(event) {
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('[data-pending-order]')) return;
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('.rtx5-overlay-trade-label button')) return;
          lastRealPointerEventAt = Date.now();
          cancelTouchEndOrphanRecovery();
          if (typeof getChartElRect === 'function') getChartElRect(true);
          var isFreshPrimarySingleTouch =
            (
              supportsPointerEvents &&
              event &&
              event.isPrimary === true &&
              event.pointerId !== undefined &&
              event.pointerId !== null &&
              !activePointerIds[String(event.pointerId)] &&
              getTouchCount(event) <= 1
            ) ||
            (!supportsPointerEvents && getTouchCount(event) <= 1);
          if (isFreshPrimarySingleTouch) {
            // Self-heal any gesture lock stranded by a dropped iOS pointerup/pointercancel
            // before starting the new touch so horizontal/vertical scroll can never deadlock.
            if (activeOpenPositionHold) {
              try { finishOpenPositionHold(null, true); } catch (_staleHoldErr) {}
            }
            if (activeTradeLineDrag) {
              try { finishTradeLineDrag(null, true); } catch (_staleDragErr) {}
            }
            if (vertPanState) {
              try { endVerticalPan(); } catch (_staleVertErr) {}
            }
            if (chartTouchInteractionSuspendDepth > 0 || openPositionHoldAutoScaleActive) {
              openPositionHoldAutoScaleActive = false;
              chartTouchInteractionSuspendDepth = 0;
              el.style.touchAction = 'none';
              applyChartTouchInteractionState(true);
            }
          }
          rememberPointerDown(event);
          cancelFreshSeriesVerticalCenter();
          // Touching the chart catches an in-flight kinetic vertical glide,
          // exactly like grabbing a scrolling list.
          stopVerticalPanGlide();
          postChartTouchState(true);
          if (horizontalScrollMotionActive && visibleRangeIdleTimer !== null) {
            clearTimeout(visibleRangeIdleTimer);
            visibleRangeIdleTimer = null;
            visibleRangeIdlePendingAfterGesture = true;
          }
          activeHorizontalScrollGesture = false;
          activeHorizontalScrollGestureUntil = 0;
          if (rightPriceScaleGestureActive) {
            finishRightPriceScaleGesture(true);
          }
          if (isDrawingToolInteractionActive()) {
            pendingPointerTap = null;
            vertPanPending = null;
            clearCompletedChartTap();
            return;
          }
          if (isScaleGestureEvent(event)) {
            finishOpenPositionHold(event, true);
            finishTradeLineDrag(event, true);
            if (vertPanState) {
              endVerticalPan();
            }
            vertPanPending = null;
            horizontalScrollMotionActive = false;
            chartScaleGestureActive = true;
            if (typeof beginMultiTouchVerticalPriceScale === 'function') {
              beginMultiTouchVerticalPriceScale(event);
            }
            clearCompletedChartTap();
            clearCompletedRightPriceScaleTap();
            suppressChartTapAfterScale();
            return;
          }
          if (shouldYieldPointerDownToDrawingManager(event)) {
            pendingPointerTap = null;
            vertPanPending = null;
            clearCompletedChartTap();
            return;
          }
          var point = getClientPoint(event);
          if (!point) return;
          lastVertPanClientX = point.x;
          // A labelled SL/TP handle owns its exact level, including on the axis.
          // Bare axis touches retain their normal price-scale gesture.
          var stopHandleHit = resolveTradeLineDragHitFromEvent(event);
          if (stopHandleHit && stopHandleHit.handle) {
            beginTradeLineDragFromHit(event, stopHandleHit);
            clearCompletedChartTap();
            if (event && typeof event.stopImmediatePropagation === 'function') {
              event.stopImmediatePropagation();
            }
            stopChartEvent(event);
            return;
          }
          if (isRightPriceScaleGesturePoint(point.x, point.y)) {
            if (isVerticalChartMovementBlocked()) {
              pendingPointerTap = null;
              vertPanPending = null;
              stopChartEvent(event);
              return;
            }
            if (beginRightPriceScaleGesture(event, point.x, point.y)) {
              stopChartEvent(event);
            }
            return;
          }
          // Axis ownership is resolved before the Y-only trade-line hit test;
          // an SL/TP crossing the same row must not steal a price-axis drag.
          clearCompletedRightPriceScaleTap();
          var tradeLineHit = stopHandleHit;
          if (beginTradeLineDragFromHit(event, tradeLineHit)) {
            clearCompletedChartTap();
            return;
          }
          // Check if the user started pressing on an open trade line/label:
          // arm a short hold timer (220ms) that engages temporary auto-scale
          // (stopping vertical chart movement) and allows dragging SL/TP for
          // BUY or SELL directly from the trade line. Moving quickly cancels
          // the timer so normal chart scrolling/panning stays effortless.
          var relativeDownPoint = getClampedRelativePoint(point.x, point.y);
          var openLineHoldTarget = relativeDownPoint
            ? pickOpenPositionOverlayLineAtY(relativeDownPoint.y)
            : null;
          if (openLineHoldTarget) {
            beginOpenPositionHoldTimer(event, point, openLineHoldTarget);
          }
          var now = Date.now();
          pendingPointerTap = {
            x: point.x,
            y: point.y,
            at: now,
          };
          // Start tracking for potential vertical pan
          vertPanPending = { startX: point.x, startY: point.y };
        };

        var onPointerMove = function(event) {
          lastRealPointerEventAt = Date.now();
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('[data-pending-order]')) return;
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('.rtx5-overlay-trade-label button')) return;
          if (pendingPositionStopHold) {
            var holdPoint = getClientPoint(event);
            if (!holdPoint || isScaleGestureEvent(event) || Math.hypot(holdPoint.x - pendingPositionStopHold.x, holdPoint.y - pendingPositionStopHold.y) > 8) cancelPositionStopHold();
          }
          if (pendingOpenPositionHold) {
            var openHoldPoint = getClientPoint(event);
            if (
              !openHoldPoint ||
              isScaleGestureEvent(event) ||
              Math.hypot(openHoldPoint.x - pendingOpenPositionHold.startX, openHoldPoint.y - pendingOpenPositionHold.startY) > OPEN_POSITION_HOLD_MOVE_CANCEL_PX
            ) {
              cancelPendingOpenPositionHold();
            }
          }
          if (isDrawingToolInteractionActive()) return;
          if (isScaleGestureEvent(event)) {
            finishOpenPositionHold(event, true);
            if (vertPanState) {
              endVerticalPan();
            }
            vertPanPending = null;
            horizontalScrollMotionActive = false;
            chartScaleGestureActive = true;
            suppressChartTapAfterScale();
            if (typeof applyMultiTouchVerticalPriceScale === 'function') {
              applyMultiTouchVerticalPriceScale(event);
            }
            // Keep pinch/scale gestures light. Rebuilding every custom overlay
            // on each move drops the WebView far below MT5-like frame cadence.
            scheduleGestureRightPriceScaleFallbackRefresh();
            // Position-only trade-marker tracking is cheap enough to run per
            // pinch frame — markers stay pinned to their real prices while
            // the scale changes under them.
            scheduleTradeOverlayReposition();
            return;
          }
          if (continueOpenPositionHold(event)) {
            return;
          }
          if (continueTradeLineDrag(event)) {
            return;
          }
          if (rightPriceScaleGestureActive) {
            var rightScalePoint = getClientPoint(event);
            if (!rightScalePoint || !applyRightPriceScaleGestureAt(rightScalePoint.y)) {
              deferVerticalGestureDomWork();
            }
            // The custom MT5-style axis owns the whole gesture, including the
            // few threshold pixels before scaling begins.
            stopChartEvent(event);
            return;
          }
          // Check if we should start or continue a vertical / 2D pan
          var point = getClientPoint(event);
          if (point) {
            lastVertPanClientX = point.x;
          }
          if (point && vertPanState) {
            // Already in a vertical/2D pan — continue it
            continueVerticalPan(point.y);
            stopChartEvent(event);
            return;
          }
          if (point && vertPanPending && !vertPanState) {
            var dx = Math.abs(point.x - vertPanPending.startX);
            var dy = Math.abs(point.y - vertPanPending.startY);
            // If vertical movement exceeds threshold and is more than horizontal,
            // commit to a vertical pan (candle up/down movement).
            if (dy > VERT_PAN_THRESHOLD && dy > dx * 1.2) {
              pendingPointerTap = null;
              if (isVerticalChartMovementBlocked()) {
                clearCompletedChartTap();
                vertPanPending = null;
                stopChartEvent(event);
                return;
              }
              if (beginVerticalPan(vertPanPending.startY)) {
                continueVerticalPan(point.y);
                stopChartEvent(event);
                return;
              }
            } else if (!activeHorizontalScrollGesture && dy > VERT_PAN_THRESHOLD * 2 && dy >= dx * 0.75) {
              // Natural diagonal thumb swipe: seamlessly enter 2D pan without dead-zone stall.
              pendingPointerTap = null;
              if (isVerticalChartMovementBlocked()) {
                clearCompletedChartTap();
                vertPanPending = null;
                stopChartEvent(event);
                return;
              }
              if (beginVerticalPan(vertPanPending.startY)) {
                continueVerticalPan(point.y);
                stopChartEvent(event);
                return;
              }
            } else if (!activeHorizontalScrollGesture && dx > VERT_PAN_THRESHOLD && dx > dy * 1.2) {
              // Committed to a HORIZONTAL pan / scroll. Lightweight-charts
              // handles the actual time movement. Keep a user-owned vertical
              // window fixed; the guarded idle health pass may fit visible
              // bars only when no manual price-scale ownership exists.
              try {
                preserveManualPriceScaleForHorizontalPan();
              } catch (_e) {}
              clearCompletedChartTap();
              markHorizontalScrollGestureActive();
              scheduleActiveScrollPriceScaleRecovery('horizontal_pan_active');
              pendingPointerTap = null;
              // Clear pending vertical pan once the gesture commits to horizontal scrolling
              // so natural up/down finger drift during a horizontal swipe cannot hijack vertical scale.
              vertPanPending = null;
            } else if (activeHorizontalScrollGesture) {
              vertPanPending = null;
            }
          }
          if (activeHorizontalScrollGesture) {
            // Lightweight Charts owns the drag once it is classified. Keep
            // this capture listener off the per-move hot path entirely.
            return;
          }
          if (point && vertPanPending) {
            // Horizontal pans are handled by Lightweight Charts. Avoid forcing a
            // heavy DOM overlay rebuild on every move; idle work will settle it.
            deferHorizontalGestureDomWork();
            return;
          }
          scheduleOverlayDomRefresh();
        };

        var onPointerUp = function(event) {
          cancelTouchEndOrphanRecovery();
          lastRealPointerEventAt = Date.now();
          cancelPendingOpenPositionHold();
          if (
            event.target &&
            typeof event.target.closest === 'function' &&
            (event.target.closest('[data-pending-order]') || event.target.closest('.rtx5-overlay-trade-label button'))
          ) {
            releasePointer(event);
            pendingPointerTap = null;
            vertPanPending = null;
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              finishHorizontalScrollGesture();
              postChartTouchState(false);
            }
            return;
          }
          cancelPositionStopHold();
          if (isDrawingToolInteractionActive()) {
            releasePointer(event);
            pendingPointerTap = null;
            vertPanPending = null;
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          var isActualScaleGesture = isScaleGestureEvent(event) || gestureHadMultitouch || chartScaleGestureActive;
          var wasScaleGesture = isActualScaleGesture || Date.now() <= suppressChartTapUntil;
          if (isActualScaleGesture) {
            chartScaleGestureActive = true;
          }
          if (finishOpenPositionHold(event, false)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishTradeLineDrag(event, false)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          releasePointer(event);
          if (finishRightPriceScaleGesture(false)) {
            stopChartEvent(event);
            if (activePointerCount <= 0) {
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (vertPanState) {
            endVerticalPan();
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              chartScaleGestureActive = false;
              if (!vertPanGlide) {
                postChartTouchState(false);
              }
            }
            return;
          }
          finishHorizontalScrollGesture();
          if (wasScaleGesture) {
            suppressChartTapAfterScale();
            if (activePointerCount <= 0) {
              // Pinch / multi-touch gesture has fully ended. Lightweight-
              // charts' built-in pinch handler can disturb the price scale.
              // Restore a user-owned manual window; otherwise return the
              // unowned scale to a healthy auto-fit.
              settlePinchPriceScale();
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
              scheduleVisibleRangeIdleWork();
            }
            return;
          }
          vertPanPending = null;
          if (!event || !pendingPointerTap) {
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          var pointFromEvent = getClientPoint(event);
          if (!pointFromEvent) {
            pendingPointerTap = null;
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          var elapsed = Date.now() - pendingPointerTap.at;
          var dx = pointFromEvent.x - pendingPointerTap.x;
          var dy = pointFromEvent.y - pendingPointerTap.y;
          pendingPointerTap = null;
          if (elapsed > 450 || Math.abs(dx) > 12 || Math.abs(dy) > 12) {
            clearCompletedChartTap();
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          var point = getRelativePoint(pointFromEvent.x, pointFromEvent.y);
          if (!point) {
            clearCompletedChartTap();
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          if (isDrawingTapSuppressedNow() || isPointOverAnyDrawingAtClientPoint(pointFromEvent.x, pointFromEvent.y)) {
            clearCompletedChartTap();
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          if (consumeCompletedChartTap(point, Date.now())) {
            suppressNextChartClickUntil = Date.now() + 350;
            if (chartWindowSplitMode) {
              emitChartDoubleTapAtPoint(point.x, point.y);
            } else {
              resetAutoScale();
            }
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          scheduleOverlayDomRefresh();
          emitChartTapAtPoint(point.x, point.y);
          if (activePointerCount <= 0) postChartTouchState(false);
        };

        var onPointerCancel = function(event) {
          if (suppressingSyntheticLwcTouchCancel) {
            return;
          }
          cancelTouchEndOrphanRecovery();
          cancelPositionStopHold();
          cancelPendingOpenPositionHold();
          clearCompletedChartTap();
          if (isDrawingToolInteractionActive()) {
            releasePointer(event);
            pendingPointerTap = null;
            vertPanPending = null;
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishOpenPositionHold(event, true)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishTradeLineDrag(event, true)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          releasePointer(event);
          if (finishRightPriceScaleGesture(true)) {
            if (!event || event.type !== 'touchcancel') {
              stopChartEvent(event);
            }
            if (activePointerCount <= 0) {
              if (gestureHadMultitouch) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (vertPanState) {
            endVerticalPan();
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              if (gestureHadMultitouch) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          finishHorizontalScrollGesture();
          if (Date.now() <= suppressChartTapUntil) {
            if (activePointerCount <= 0) {
              // Same manual-window restore / unowned auto-fit when a pinch
              // is cancelled — see onPointerUp for the full rationale.
              if (gestureHadMultitouch) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          vertPanPending = null;
          pendingPointerTap = null;
          if (gestureHadMultitouch) {
            settlePinchPriceScale();
          }
          gestureHadMultitouch = false;
          chartScaleGestureActive = false;
          scheduleOverlayDomRefresh();
          if (activePointerCount <= 0) postChartTouchState(false);
        };

        var onClick = function(event) {
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('[data-pending-order]')) return;
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('.rtx5-overlay-trade-label button')) return;
          if (isDrawingToolInteractionActive()) return;
          if (
            Date.now() <= suppressNextChartClickUntil ||
            Date.now() <= suppressChartTapUntil ||
            isDrawingTapSuppressedNow()
          ) {
            return;
          }
          var pointFromEvent = getClientPoint(event);
          if (!pointFromEvent) return;
          if (isPointOverAnyDrawingAtClientPoint(pointFromEvent.x, pointFromEvent.y)) {
            return;
          }
          var point = getRelativePoint(pointFromEvent.x, pointFromEvent.y);
          if (!point) return;
          scheduleOverlayDomRefresh();
          emitChartTapAtPoint(point.x, point.y);
        };

        var onWindowPointerMove = function(event) {
          lastRealPointerEventAt = Date.now();
          // Avoid dual PointerEvent + TouchEvent collisions on iOS WKWebView and modern Android:
          // when PointerEvents are supported, ignore TouchEvent moves here except to block
          // LWC's native touch pan while our custom vertical pan / axis scale / trade drag is active.
          if (supportsPointerEvents && event && event.type === 'touchmove') {
            if (
              vertPanState ||
              rightPriceScaleGestureActive ||
              activeTradeLineDrag ||
              activeOpenPositionHold
            ) {
              stopChartEvent(event);
            } else if (
              vertPanPending &&
              !isVerticalChartMovementBlocked() &&
              (!event.touches || event.touches.length <= 1)
            ) {
              var pendingTouchPt = getClientPoint(event);
              if (pendingTouchPt) {
                var pendingDx = Math.abs(pendingTouchPt.x - vertPanPending.startX);
                var pendingDy = Math.abs(pendingTouchPt.y - vertPanPending.startY);
                if (
                  (pendingDy > VERT_PAN_THRESHOLD && pendingDy > pendingDx * 1.2) ||
                  (pendingDy > VERT_PAN_THRESHOLD * 2 && pendingDy >= pendingDx * 0.75)
                ) {
                  stopChartEvent(event);
                }
              }
            }
            return;
          }
          if (pendingPositionStopHold) {
            var holdPoint = getClientPoint(event);
            if (!holdPoint || isScaleGestureEvent(event) || Math.hypot(holdPoint.x - pendingPositionStopHold.x, holdPoint.y - pendingPositionStopHold.y) > 8) cancelPositionStopHold();
          }
          if (pendingOpenPositionHold) {
            var winOpenHoldPoint = getClientPoint(event);
            if (
              !winOpenHoldPoint ||
              isScaleGestureEvent(event) ||
              Math.hypot(winOpenHoldPoint.x - pendingOpenPositionHold.startX, winOpenHoldPoint.y - pendingOpenPositionHold.startY) > OPEN_POSITION_HOLD_MOVE_CANCEL_PX
            ) {
              cancelPendingOpenPositionHold();
            }
          }
          if (continueOpenPositionHold(event)) {
            return;
          }
          if (activeTradeLineDrag) {
            continueTradeLineDrag(event);
            return;
          }
          if (rightPriceScaleGestureActive) {
            var rightScalePoint = getClientPoint(event);
            if (!rightScalePoint || !applyRightPriceScaleGestureAt(rightScalePoint.y)) {
              deferVerticalGestureDomWork();
            }
            stopChartEvent(event);
            return;
          }
          if (vertPanState) {
            if (isScaleGestureEvent(event)) {
              endVerticalPan();
              return;
            }
            var vertPanPoint = getClientPoint(event);
            if (vertPanPoint) {
              lastVertPanClientX = vertPanPoint.x;
              if (
                vertPanPoint.x !== vertPanState.lastMoveX ||
                vertPanPoint.y !== vertPanState.lastMoveY
              ) {
                continueVerticalPan(vertPanPoint.y);
              }
            }
            stopChartEvent(event);
          }
        };

        var onWindowPointerUp = function(event) {
          if (supportsPointerEvents && event && event.type === 'touchend') {
            // iOS WKWebView can occasionally deliver touchend without a matching
            // pointerup when a gesture finishes near the screen edge or under a
            // system transition. Arm a short orphan-recovery check if no fingers remain.
            if (
              getTouchCount(event) === 0 &&
              (
                activePointerCount > 0 ||
                vertPanState ||
                rightPriceScaleGestureActive ||
                activeTradeLineDrag ||
                activeOpenPositionHold ||
                chartTouchInteractionSuspendDepth > 0 ||
                openPositionHoldAutoScaleActive
              )
            ) {
              scheduleTouchEndOrphanRecovery();
            }
            return;
          }
          cancelTouchEndOrphanRecovery();
          lastRealPointerEventAt = Date.now();
          cancelPositionStopHold();
          if (finishOpenPositionHold(event, false)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishTradeLineDrag(event, false)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishRightPriceScaleGesture(false)) {
            releasePointer(event);
            stopChartEvent(event);
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (vertPanState) {
            releasePointer(event);
            endVerticalPan();
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              if (!vertPanGlide) {
                postChartTouchState(false);
              }
            }
            return;
          }
          // Fix stranded gesture lock when lifting a finger outside #chart:
          // el's capture pointerup will not fire for outside targets, so clear
          // pointer tracking, horizontal scroll state, and touch lock here.
          var targetInsideChart = Boolean(
            event && event.target && el && typeof el.contains === 'function' && el.contains(event.target)
          );
          if (!targetInsideChart) {
            releasePointer(event);
            pendingPointerTap = null;
            vertPanPending = null;
            if (activePointerCount <= 0) {
              activePointerIds = {};
              activePointerPositions = {};
              activePointerCount = 0;
              if (gestureHadMultitouch || chartScaleGestureActive) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              finishHorizontalScrollGesture();
              postChartTouchState(false);
            }
          }
        };

        var onWindowPointerCancel = function(event) {
          if (suppressingSyntheticLwcTouchCancel) {
            return;
          }
          var isTouchCancelWithPointerSupport = Boolean(
            supportsPointerEvents && event && event.type === 'touchcancel'
          );
          if (isTouchCancelWithPointerSupport && getTouchCount(event) > 0) {
            return;
          }
          cancelTouchEndOrphanRecovery();
          cancelPositionStopHold();
          cancelPendingOpenPositionHold();
          if (finishOpenPositionHold(event, true)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishTradeLineDrag(event, true)) {
            releasePointer(event);
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (finishRightPriceScaleGesture(true)) {
            releasePointer(event);
            if (!isTouchCancelWithPointerSupport) {
              stopChartEvent(event);
            }
            if (activePointerCount <= 0) {
              if (gestureHadMultitouch) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          if (vertPanState) {
            releasePointer(event);
            endVerticalPan();
            finishHorizontalScrollGesture();
            if (activePointerCount <= 0) {
              if (gestureHadMultitouch) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          var targetInsideChart = Boolean(
            event && event.target && el && typeof el.contains === 'function' && el.contains(event.target)
          );
          // On iOS WKWebView, a browser touchcancel can fire without a matching
          // pointercancel even when the target is inside #chart. Always clear
          // pointer/gesture locks when 0 touches remain so scroll never stalls.
          if (!targetInsideChart || isTouchCancelWithPointerSupport) {
            releasePointer(event);
            pendingPointerTap = null;
            vertPanPending = null;
            if (activePointerCount <= 0 || isTouchCancelWithPointerSupport) {
              activePointerIds = {};
              activePointerPositions = {};
              activePointerCount = 0;
              multiTouchPriceScaleState = null;
              if (gestureHadMultitouch || chartScaleGestureActive) {
                settlePinchPriceScale();
              }
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              finishHorizontalScrollGesture();
              postChartTouchState(false);
            }
          }
        };

        // Non-passive listeners: required so preventDefault() inside the
        // drag handlers can stop the page from scrolling while the user is
        // moving an SL/TP/entry line vertically. Passive listeners would
        // ignore preventDefault on mobile.
        var listenerOptions = { capture: true, passive: false };
        if (supportsPointerEvents) {
          el.addEventListener('pointerdown', onPointerDown, listenerOptions);
          el.addEventListener('pointermove', onPointerMove, listenerOptions);
          el.addEventListener('pointerup', onPointerUp, listenerOptions);
          el.addEventListener('pointercancel', onPointerCancel, listenerOptions);
        } else {
          el.addEventListener('touchstart', onPointerDown, listenerOptions);
          el.addEventListener('touchmove', onPointerMove, listenerOptions);
          el.addEventListener('touchend', onPointerUp, listenerOptions);
          el.addEventListener('touchcancel', onPointerCancel, listenerOptions);
        }
        window.addEventListener('pointermove', onWindowPointerMove, listenerOptions);
        window.addEventListener('pointerup', onWindowPointerUp, listenerOptions);
        window.addEventListener('pointercancel', onWindowPointerCancel, listenerOptions);
        window.addEventListener('touchmove', onWindowPointerMove, listenerOptions);
        window.addEventListener('touchend', onWindowPointerUp, listenerOptions);
        window.addEventListener('touchcancel', onWindowPointerCancel, listenerOptions);
        el.addEventListener('click', onClick, true);
        var clearStrandedPointerGestureState = function() {
          cancelTouchEndOrphanRecovery();
          cancelQueuedVerticalPanFrame();
          cancelPositionStopHold();
          cancelPendingOpenPositionHold();
          if (activeOpenPositionHold) {
            try { finishOpenPositionHold(null, true); } catch (_e) {}
          }
          if (activeTradeLineDrag) {
            try { finishTradeLineDrag(null, true); } catch (_e) {}
          }
          if (rightPriceScaleGestureActive) {
            try { finishRightPriceScaleGesture(true); } catch (_e) {}
          }
          if (vertPanState) {
            try { endVerticalPan(); } catch (_e) {}
          }
          if (typeof stopVerticalPanGlide === 'function') {
            try { stopVerticalPanGlide(); } catch (_e) {}
          }
          activePointerIds = {};
          activePointerPositions = {};
          activePointerCount = 0;
          multiTouchPriceScaleState = null;
          pendingPointerTap = null;
          vertPanPending = null;
          gestureHadMultitouch = false;
          chartScaleGestureActive = false;
          activeHorizontalScrollGesture = false;
          horizontalScrollMotionActive = false;
          activeHorizontalScrollGestureUntil = 0;
          verticalPricePanGestureActive = false;
          verticalGestureDomWorkPending = false;
          visibleRangeIdlePendingAfterGesture = false;
          openPositionHoldAutoScaleActive = false;
          chartTouchInteractionSuspendDepth = 0;
          try { el.style.touchAction = 'none'; } catch (_touchActionErr) {}
          applyChartTouchInteractionState(true);
          cancelLightweightChartsActiveTouch();
          if (drawingManager && typeof drawingManager._resetPointerTouchState === 'function') {
            try { drawingManager._resetPointerTouchState(); } catch (_e) {}
          }
          postChartTouchState(false);
        };
        var isChartPointerLockStranded = function() {
          return Boolean(
            lastPostedChartTouchActive ||
            activePointerCount > 0 ||
            vertPanState ||
            rightPriceScaleGestureActive ||
            activeTradeLineDrag ||
            activeOpenPositionHold ||
            chartTouchInteractionSuspendDepth > 0 ||
            openPositionHoldAutoScaleActive
          );
        };
        isChartPointerLockStrandedHook = isChartPointerLockStranded;
        resetChartTapGestureState = clearStrandedPointerGestureState;
        window.addEventListener('blur', clearStrandedPointerGestureState);
        window.addEventListener('pagehide', clearStrandedPointerGestureState);
        detachChartTapListeners = function() {
          cancelTouchEndOrphanRecovery();
          if (isChartPointerLockStrandedHook === isChartPointerLockStranded) {
            isChartPointerLockStrandedHook = null;
          }
          if (resetChartTapGestureState === clearStrandedPointerGestureState) {
            resetChartTapGestureState = null;
          }
          window.removeEventListener('blur', clearStrandedPointerGestureState);
          window.removeEventListener('pagehide', clearStrandedPointerGestureState);
          cancelQueuedVerticalPanFrame();
          cachedChartElRect = null;
          cancelPositionStopHold();
          cancelPendingOpenPositionHold();
          if (supportsPointerEvents) {
            el.removeEventListener('pointerdown', onPointerDown, listenerOptions);
            el.removeEventListener('pointermove', onPointerMove, listenerOptions);
            el.removeEventListener('pointerup', onPointerUp, listenerOptions);
            el.removeEventListener('pointercancel', onPointerCancel, listenerOptions);
          } else {
            el.removeEventListener('touchstart', onPointerDown, listenerOptions);
            el.removeEventListener('touchmove', onPointerMove, listenerOptions);
            el.removeEventListener('touchend', onPointerUp, listenerOptions);
            el.removeEventListener('touchcancel', onPointerCancel, listenerOptions);
          }
          window.removeEventListener('pointermove', onWindowPointerMove, listenerOptions);
          window.removeEventListener('pointerup', onWindowPointerUp, listenerOptions);
          window.removeEventListener('pointercancel', onWindowPointerCancel, listenerOptions);
          window.removeEventListener('touchmove', onWindowPointerMove, listenerOptions);
          window.removeEventListener('touchend', onWindowPointerUp, listenerOptions);
          window.removeEventListener('touchcancel', onWindowPointerCancel, listenerOptions);
          el.removeEventListener('click', onClick, true);
          pendingPointerTap = null;
          activePointerIds = {};
          activePointerCount = 0;
          gestureHadMultitouch = false;
          chartScaleGestureActive = false;
          clearCompletedChartTap();
          clearCompletedRightPriceScaleTap();
          activeHorizontalScrollGesture = false;
          horizontalScrollMotionActive = false;
          activeHorizontalScrollGestureUntil = 0;
          verticalPricePanGestureActive = false;
          syntheticRightPriceScaleFallbackRange = null;
          rightPriceScaleGestureActive = false;
          rightPriceScaleGestureState = null;
          activeTradeLineDrag = null;
          activeOpenPositionHold = null;
          openPositionHoldAutoScaleActive = false;
          hideTradeLineMagnifier();
          discardTradeLineMagnifierSources();
          suppressNextChartClickUntil = 0;
          suppressChartTapUntil = 0;
          chartTouchInteractionSuspendDepth = 0;
          postChartTouchState(false);
        };
      }

      function postError(where, err) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'ERROR',
            message: where + ': ' + (err && err.message ? err.message : String(err))
          }));
        } catch (_e) {}
      }

      function postWebViewOverlayLog(message, data) {
        if (!CHART_DEBUG_LOGS) return;
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'OVERLAY_LOG',
            message: message,
            data: data || null,
          }));
        } catch (_e) {}
      }

      function getChartViewportWidth() {
        try {
          var chartElement = document.getElementById('chart');
          if (chartElement && typeof chartElement.clientWidth === 'number' && chartElement.clientWidth > 0) {
            return chartElement.clientWidth;
          }
        } catch (_e) {}
        return typeof window.innerWidth === 'number' && isFinite(window.innerWidth) ? window.innerWidth : 0;
      }

      function getRecentVisibleBars(length) {
        if (typeof length !== 'number' || !isFinite(length) || length <= 0) return 0;
        var isAreaSeries = seriesType === 'area';
        var visibleBarMax = isAreaSeries
          ? Math.min(
              ${CHART_AREA_VISIBLE_BAR_MAX},
              Math.max(
                ${CHART_AREA_VISIBLE_BAR_MIN},
                Math.round(areaRecentVisibleBarTarget)
              )
            )
          : ${CHART_DEFAULT_VISIBLE_BAR_MAX};
        var visibleBarTargetPx = isAreaSeries
          ? ${CHART_AREA_VISIBLE_BAR_TARGET_PX}
          : ${CHART_DEFAULT_VISIBLE_BAR_TARGET_PX};
        var visibleBarMin = isAreaSeries
          ? ${CHART_AREA_VISIBLE_BAR_MIN}
          : ${CHART_DEFAULT_VISIBLE_BAR_MIN};
        var viewportWidth = getChartViewportWidth();
        if (!(viewportWidth > 0)) {
          return Math.min(
            Math.round(length),
            visibleBarMax,
          );
        }
        var usableWidth = Math.max(
          viewportWidth - 28,
          visibleBarTargetPx,
        );
        var targetVisibleBars = Math.round(usableWidth / visibleBarTargetPx);
        return Math.min(
          Math.round(length),
          Math.max(
            visibleBarMin,
            Math.min(visibleBarMax, targetVisibleBars),
          ),
        );
      }

      function resolveDefaultBarSpacing(lengthOverride) {
        var visibleBars = getRecentVisibleBars(lengthOverride);
        var viewportWidth = getChartViewportWidth();
        if (!(viewportWidth > 0) || !(visibleBars > 0)) {
          return ${CHART_DEFAULT_TIME_SCALE_BAR_SPACING};
        }
        var usableWidth = Math.max(
          viewportWidth - 28,
          seriesType === 'area' ? ${CHART_AREA_VISIBLE_BAR_TARGET_PX} : visibleBars
        );
        var minimumBarSpacing = seriesType === 'area'
          ? ${CHART_AREA_TIME_SCALE_MIN_BAR_SPACING}
          : ${CHART_DEFAULT_RESET_BAR_SPACING_MIN};
        return Math.min(
          ${CHART_DEFAULT_RESET_BAR_SPACING_MAX},
          Math.max(
            minimumBarSpacing,
            usableWidth / visibleBars,
          ),
        );
      }

      function resetTimeScaleDefaults(lengthOverride) {
        try {
          if (!chart || !chart.timeScale || typeof chart.timeScale().applyOptions !== 'function') return;
          chart.timeScale().applyOptions({
            rightOffset: ${CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET},
            barSpacing: resolveDefaultBarSpacing(lengthOverride),
            minBarSpacing: seriesType === 'area'
              ? ${CHART_AREA_TIME_SCALE_MIN_BAR_SPACING}
              : ${CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING},
            maxBarSpacing: ${CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING},
            fixLeftEdge: ${CHART_TIME_SCALE_FIX_LEFT_EDGE},
            fixRightEdge: ${CHART_TIME_SCALE_FIX_RIGHT_EDGE},
          });
        } catch (_e) {}
      }

      function getBoundedLiveRightEdge(lengthOverride) {
        var dataLength =
          (typeof lengthOverride === 'number' && isFinite(lengthOverride) && lengthOverride > 0)
            ? Math.round(lengthOverride)
            : currentSeriesLength;
        if (!(dataLength > 0)) return null;
        return Math.max(0.5, dataLength - 0.5) + ${CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET};
      }

      function clampVisibleLogicalRangeToLiveEdge(range) {
        // Free horizontal panning: allow the user to pull the chart freely to
        // the left (including past the live candle or completely off-screen)
        // and stay right where they left it without snapping back. Pulling
        // rightward smoothly brings the candles back into view.
        void range;
        return false;
      }

      function applyRecentViewport(lengthOverride) {
        try {
          if (!chart || !chart.timeScale) return;
          var dataLength =
            (typeof lengthOverride === 'number' && isFinite(lengthOverride) && lengthOverride > 0)
              ? Math.round(lengthOverride)
              : currentSeriesLength;
          if (!(dataLength > 0)) return;
          resetTimeScaleDefaults(dataLength);
          if (typeof chart.timeScale().setVisibleLogicalRange === 'function') {
            var visibleBars = getRecentVisibleBars(dataLength);
            var lastVisibleBar = getBoundedLiveRightEdge(dataLength);
            if (lastVisibleBar === null) return;
            chart.timeScale().setVisibleLogicalRange({
              from: Math.max(-0.5, lastVisibleBar - visibleBars),
              to: lastVisibleBar,
            });
          } else {
            chart.timeScale().fitContent();
            if (typeof chart.timeScale().scrollToRealTime === 'function') {
              chart.timeScale().scrollToRealTime();
            }
          }
          // Respect a user-driven vertical pan: if manualPriceScaleRangeActive
          // is set, this call leaves the manual range in place. A pinch or
          // bootstrap with manualPriceScaleRangeActive=false still recovers
          // autoScale, which is what the original "force" was guarding.
          scheduleOverlayPriceScaleLock(false);
          schedulePriceScaleHealthCheck('recent_viewport', false);
          refreshOverlayDomLabels(_overlayPayload);
        } catch (_e) {}
      }

      function scrollChartToLastBar() {
        try {
          if (!chart || !chart.timeScale) return;
          var timeScale = chart.timeScale();
          if (timeScale && typeof timeScale.scrollToRealTime === 'function') {
            timeScale.scrollToRealTime();
          } else {
            applyRecentViewport(currentSeriesLength);
          }
          scheduleOverlayPriceScaleLock(chartAutoScaleEnabled === true);
          schedulePriceScaleHealthCheck('scroll_to_last_bar', chartAutoScaleEnabled === true, 2);
          refreshOverlayDomLabels(_overlayPayload);
          postChartGeometry();
        } catch (_e) {}
      }

      function getVisibleLogicalRangeSnapshot() {
        try {
          if (
            chart &&
            chart.timeScale &&
            typeof chart.timeScale === 'function' &&
            typeof chart.timeScale().getVisibleLogicalRange === 'function'
          ) {
            var range = chart.timeScale().getVisibleLogicalRange();
            if (
              range &&
              typeof range.from === 'number' &&
              isFinite(range.from) &&
              typeof range.to === 'number' &&
              isFinite(range.to)
            ) {
              return { from: range.from, to: range.to };
            }
          }
        } catch (_e) {}
        return null;
      }

      function keepTradeLineDragTimeScaleLocked(force) {
        var lock = activeTradeLineDrag && activeTradeLineDrag.logicalRangeLock;
        if (!lock || tradeLineTimeScaleLockActive || !chart || !chart.timeScale ||
            !isFinite(lock.from) || !isFinite(lock.to) || lock.to <= lock.from) return false;
        var current = getVisibleLogicalRangeSnapshot();
        if (!force && current && Math.abs(current.from - lock.from) < 0.000001 &&
            Math.abs(current.to - lock.to) < 0.000001) return false;
        var timeScaleApi = chart.timeScale();
        if (!timeScaleApi || typeof timeScaleApi.setVisibleLogicalRange !== 'function') return false;
        tradeLineTimeScaleLockActive = true;
        try {
          timeScaleApi.setVisibleLogicalRange({ from: lock.from, to: lock.to });
          return true;
        } catch (_dragRangeErr) {
          return false;
        } finally {
          tradeLineTimeScaleLockActive = false;
        }
      }

      function shouldFollowLiveRightEdge(range, lengthOverride) {
        try {
          if (activeTradeLineDrag) return false;
          if (
            !range ||
            typeof range.from !== 'number' ||
            typeof range.to !== 'number' ||
            !isFinite(range.from) ||
            !isFinite(range.to)
          ) {
            return false;
          }
          if (isHorizontalScrollMotionActive() || Date.now() <= activeHorizontalScrollGestureUntil) {
            return false;
          }
          var previousMaxRight = getBoundedLiveRightEdge(lengthOverride);
          if (previousMaxRight === null) {
            return false;
          }
          var followTolerance = Math.max(1.25, ${CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET} + 0.25);
          // Only auto-follow when the user is parked near the live right edge.
          // If the user pulled the chart left into future space (even off-screen),
          // keep their exact position undisturbed when new bars arrive.
          return (
            range.to >= previousMaxRight - followTolerance &&
            range.to <= previousMaxRight + 1.5
          );
        } catch (_e) {}
        return false;
      }

      function followLiveRightEdge(previousRange, lengthOverride) {
        try {
          if (activeTradeLineDrag) return false;
          if (
            !previousRange ||
            typeof previousRange.from !== 'number' ||
            typeof previousRange.to !== 'number' ||
            !isFinite(previousRange.from) ||
            !isFinite(previousRange.to)
          ) {
            return false;
          }
          if (!chart || !chart.timeScale || typeof chart.timeScale().setVisibleLogicalRange !== 'function') {
            return false;
          }
          var nextRight = getBoundedLiveRightEdge(lengthOverride);
          if (nextRight === null) {
            return false;
          }
          var span = Math.max(1, previousRange.to - previousRange.from);
          var nextFrom = nextRight - span;
          if (!isFinite(nextFrom)) {
            return false;
          }
          liveRightEdgeClampActive = true;
          chart.timeScale().setVisibleLogicalRange({
            from: nextFrom,
            to: nextRight,
          });
          setTimeout(function() {
            liveRightEdgeClampActive = false;
          }, 0);
          return true;
        } catch (_e) {
          liveRightEdgeClampActive = false;
          return false;
        }
      }

      function findRawSeriesTimeIndex(data, time) {
        if (!data || typeof time !== 'number' || !isFinite(time)) return -1;
        for (var i = 0; i < data.length; i += 1) {
          if (data[i] && data[i].time === time) return i;
        }
        return -1;
      }

      function clampSeriesIndex(index, length) {
        if (!(length > 0)) return 0;
        return Math.max(0, Math.min(length - 1, index));
      }

      function shouldExpandAreaRecentViewportAfterPrepend(previousData, nextData, previousRange) {
        try {
          if (
            seriesType !== 'area' ||
            !previousRange ||
            !previousData ||
            !nextData ||
            previousData.length === 0 ||
            nextData.length <= previousData.length
          ) {
            return false;
          }
          var previousFirst = previousData[0] && previousData[0].time;
          var nextFirst = nextData[0] && nextData[0].time;
          if (
            typeof previousFirst !== 'number' ||
            typeof nextFirst !== 'number' ||
            !(nextFirst < previousFirst) ||
            !shouldFollowLiveRightEdge(previousRange, previousData.length)
          ) {
            return false;
          }

          var previousDefaultVisibleBars = getRecentVisibleBars(previousData.length);
          var nextDefaultVisibleBars = getRecentVisibleBars(nextData.length);
          var previousVisibleSpan = previousRange.to - previousRange.from;
          var spanTolerance = Math.max(2, previousDefaultVisibleBars * 0.03);
          return (
            nextDefaultVisibleBars > previousDefaultVisibleBars &&
            Math.abs(previousVisibleSpan - previousDefaultVisibleBars) <= spanTolerance
          );
        } catch (_e) {}
        return false;
      }

      function restorePrependedHistoryViewport(previousData, nextData, previousRange) {
        try {
          if (!chart || !chart.timeScale || !previousRange) return false;
          if (!previousData || !nextData || previousData.length === 0 || nextData.length === 0) return false;

          var previousFirst = previousData[0] && previousData[0].time;
          var nextFirst = nextData[0] && nextData[0].time;
          if (
            typeof previousFirst !== 'number' ||
            typeof nextFirst !== 'number' ||
            !(nextFirst < previousFirst)
          ) {
            return false;
          }

          var previousVisibleFromIndex = clampSeriesIndex(Math.floor(previousRange.from), previousData.length);
          var previousVisibleToIndex = clampSeriesIndex(Math.ceil(previousRange.to), previousData.length);
          var previousVisibleFromTime = previousData[previousVisibleFromIndex] && previousData[previousVisibleFromIndex].time;
          var previousVisibleToTime = previousData[previousVisibleToIndex] && previousData[previousVisibleToIndex].time;
          var nextVisibleFromIndex = findRawSeriesTimeIndex(nextData, previousVisibleFromTime);
          var nextVisibleToIndex = findRawSeriesTimeIndex(nextData, previousVisibleToTime);
          var shiftedBy = nextVisibleFromIndex - previousVisibleFromIndex;
          if (
            typeof previousVisibleFromTime !== 'number' ||
            typeof previousVisibleToTime !== 'number' ||
            !(shiftedBy > 0) ||
            nextVisibleToIndex < nextVisibleFromIndex
          ) {
            return false;
          }

          if (typeof chart.timeScale().setVisibleLogicalRange === 'function') {
            chart.timeScale().setVisibleLogicalRange({
              from: previousRange.from + shiftedBy,
              to: previousRange.to + shiftedBy,
            });
            return true;
          }

          if (typeof chart.timeScale().setVisibleRange === 'function') {
            if (previousVisibleFromTime <= previousVisibleToTime) {
              chart.timeScale().setVisibleRange({ from: previousVisibleFromTime, to: previousVisibleToTime });
              return true;
            }
          }
        } catch (_e) {}
        return false;
      }

      function shouldResetViewportForSeriesReplacement(previousData, nextData) {
        if (!previousData || !nextData || previousData.length === 0 || nextData.length === 0) {
          return false;
        }
        var previousFirst = previousData[0] && previousData[0].time;
        var previousLast = previousData[previousData.length - 1] && previousData[previousData.length - 1].time;
        var nextFirst = nextData[0] && nextData[0].time;
        var nextLast = nextData[nextData.length - 1] && nextData[nextData.length - 1].time;
        if (
          typeof previousFirst !== 'number' ||
          typeof previousLast !== 'number' ||
          typeof nextFirst !== 'number' ||
          typeof nextLast !== 'number'
        ) {
          return false;
        }
        return nextData.length < previousData.length || nextFirst !== previousFirst || nextLast < previousLast;
      }

      function shouldPaginateForVisibleLogicalRange(range) {
        if (!range || typeof range.from !== 'number' || !isFinite(range.from)) return false;
        var visibleSpan =
          typeof range.to === 'number' && isFinite(range.to)
            ? Math.max(1, range.to - range.from)
            : getRecentVisibleBars(currentSeriesLength);
        var leftPrefetchBars = Math.max(
          HISTORY_PAGINATION_MIN_LEFT_BARS,
          Math.min(
            HISTORY_PAGINATION_MAX_LEFT_BARS,
            Math.ceil(visibleSpan * HISTORY_PAGINATION_VIEWPORT_MULTIPLIER),
          ),
        );
        return range.from <= leftPrefetchBars;
      }

      function requestHistoryPaginationForVisibleRange(range) {
        if (!shouldPaginateForVisibleLogicalRange(range)) {
          return;
        }
        var now = Date.now();
        if (now - lastHistoryPaginationPostAt <= HISTORY_PAGINATION_DEBOUNCE_MS) {
          return;
        }
        lastHistoryPaginationPostAt = now;
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ON_PAGINATE_HISTORY' }));
        } catch (e) {}
      }

      window.__rtx5ApplyRecentViewport = applyRecentViewport;
      window.__rtx5ScrollToLastBar = scrollChartToLastBar;
      window.__rtx5ResetTimeScale = resetTimeScaleDefaults;
      window.__rtx5ClampLiveRightEdge = clampVisibleLogicalRangeToLiveEdge;
      window.__rtx5ResetPriceScale = function() {
        resetChartVerticalScale();
      };
      window.__rtx5RestoreManualPriceScale = restoreManualPriceScale;

      function formatChartBrokerPrice(value) {
        var price = Number(value);
        return isFinite(price) ? price.toFixed(Math.max(0, Math.min(10, lastDisplayDecimals))) : '--';
      }

      var lastBrokerPriceStep = 0;
      function setBrokerPriceStep(step) {
        lastBrokerPriceStep = typeof step === 'number' && isFinite(step) && step > 0 ? step : 0;
        setDisplayDecimals(lastDisplayDecimals);
      }
      function makePriceFormat(displayDecimals) {
        var decimals = (typeof displayDecimals === 'number' && displayDecimals >= 0) ? displayDecimals : 2;
        return {
          type: 'custom',
          formatter: formatChartBrokerPrice,
          precision: decimals,
          minMove: lastBrokerPriceStep > 0 ? lastBrokerPriceStep : 1 / Math.pow(10, decimals)
        };
      }

      function setDisplayDecimals(displayDecimals) {
        try {
          var decimals =
            typeof displayDecimals === 'number' && isFinite(displayDecimals) && displayDecimals >= 0
              ? Math.max(0, Math.min(10, Math.round(displayDecimals)))
              : lastDisplayDecimals;
          lastRequestedDisplayDecimals = decimals;
          lastDisplayDecimals = decimals;
          var priceFormat = makePriceFormat(decimals);
          if (series && typeof series.applyOptions === 'function') {
            try { series.applyOptions({ priceFormat: priceFormat }); } catch (_seriesFormatErr) {}
          }
          syncVolumeSeriesPresentation();
          if (isManualVerticalPanRangeLocked()) {
            applyManualVerticalPanLockedRange();
          }
          refreshMarketPriceScaleDom();
          refreshOverlayDomLabelsWhenIdle(_overlayPayload);
        } catch (e) {
          postError('setDisplayDecimals', e);
        }
      }

      function resolveTickDateValue(value) {
        if (typeof value === 'string') {
          var trimmed = value.trim();
          if (!trimmed) {
            return null;
          }
          var numeric = Number(trimmed);
          if (isFinite(numeric)) {
            value = numeric;
          } else {
            var parsedStringDate = new Date(trimmed);
            return isFinite(parsedStringDate.getTime()) ? parsedStringDate : null;
          }
        }

        if (typeof value === 'number' && isFinite(value)) {
          var absValue = Math.abs(value);
          if (absValue > 4.2e16) {
            return new Date(Math.floor(value / 1000000));
          }
          if (absValue > 4.2e13) {
            return new Date(Math.floor(value / 1000));
          }
          if (absValue > 4.2e10) {
            return new Date(value);
          }
          return new Date(value * 1000);
        }

        return null;
      }

      function resolveTickDate(time) {
        var directDate = resolveTickDateValue(time);
        if (directDate) {
          return directDate;
        }

        if (time && typeof time === 'object') {
          var timestampDate = resolveTickDateValue(time.timestamp);
          if (timestampDate) {
            return timestampDate;
          }

          var timeDate = resolveTickDateValue(time.time);
          if (timeDate) {
            return timeDate;
          }

          if (
            typeof time.year === 'number' &&
            typeof time.month === 'number' &&
            typeof time.day === 'number'
          ) {
            return new Date(Date.UTC(time.year, time.month - 1, time.day));
          }

          if (
            time.businessDay &&
            typeof time.businessDay === 'object' &&
            typeof time.businessDay.year === 'number' &&
            typeof time.businessDay.month === 'number' &&
            typeof time.businessDay.day === 'number'
          ) {
            return new Date(Date.UTC(time.businessDay.year, time.businessDay.month - 1, time.businessDay.day));
          }
        }

        return null;
      }

      function formatChartTickMark(time, tickMarkType, _locale) {
        try {
          var resolveSource = time;
          var date = resolveTickDate(resolveSource);
          if (!date || !isFinite(date.getTime())) {
            return null;
          }

          var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          var day = String(date.getUTCDate()).padStart(2, '0');
          var month = months[date.getUTCMonth()] || '';
          var hours = String(date.getUTCHours()).padStart(2, '0');
          var minutes = String(date.getUTCMinutes()).padStart(2, '0');

          if (tickMarkType === 3 || tickMarkType === 4) {
            return day + ' ' + month + ' ' + hours + ':' + minutes;
          }

          if (tickMarkType === 2) {
            return day + ' ' + month;
          }

          if (tickMarkType === 1) {
            return month + ' ' + String(date.getUTCFullYear());
          }

          if (tickMarkType === 0) {
            return String(date.getUTCFullYear());
          }

          return day + ' ' + month;
        } catch (_e) {
          return null;
        }
      }

      function applyChartLayout(opts) {
        // Flatten host-supplied opts (background may be { color }) into the
        // shape lightweight-charts expects.
        try {
          if (opts && opts.layout && opts.layout.background && typeof opts.layout.background.color === 'string') {
            opts.layout.background = { type: 'solid', color: opts.layout.background.color };
          }
        } catch (_e) {}
        if (!opts) {
          opts = {};
        }
        opts.rightPriceScale = Object.assign({}, opts.rightPriceScale || {}, {
          visible: true,
          entireTextOnly: false,
          minimumWidth: ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH},
        });
        return opts || {};
      }

      function resolveChartBackgroundColor(opts) {
        try {
          var background = opts && opts.layout ? opts.layout.background : null;
          if (background && typeof background.color === 'string') {
            return background.color;
          }
          if (typeof background === 'string') {
            return background;
          }
        } catch (_e) {}
        return '#FFFFFF';
      }

      function makeChartCanvasBackgroundTransparent(opts) {
        if (!opts) {
          opts = {};
        }
        if (!opts.layout) {
          opts.layout = {};
        }
        opts.layout.background = { type: 'solid', color: 'transparent' };
        return opts;
      }

      function getHiddenCrosshairOptions() {
        var hiddenMode = 2;
        try {
          if (
            typeof LightweightCharts !== 'undefined' &&
            LightweightCharts.CrosshairMode &&
            typeof LightweightCharts.CrosshairMode.Hidden === 'number'
          ) {
            hiddenMode = LightweightCharts.CrosshairMode.Hidden;
          }
        } catch (_e) {}

        return {
          mode: hiddenMode,
          vertLine: { visible: false, labelVisible: false, color: 'transparent', width: 0 },
          horzLine: { visible: false, labelVisible: false, color: 'transparent', width: 0 },
        };
      }

      function hideChartCrosshairOptions(opts) {
        if (!opts) {
          opts = {};
        }

        var hidden = getHiddenCrosshairOptions();
        var current = opts.crosshair || {};
        opts.crosshair = {
          mode: hidden.mode,
          vertLine: Object.assign({}, current.vertLine || {}, hidden.vertLine),
          horzLine: Object.assign({}, current.horzLine || {}, hidden.horzLine),
        };
        return opts;
      }

      function cloneSerializableValue(value, fallback) {
        try {
          return JSON.parse(JSON.stringify(value));
        } catch (_e) {
          return fallback;
        }
      }

      function applyChartVisualTheme(opts) {
        try {
          var safeOpts = applyChartLayout(cloneSerializableValue(opts || {}, {}));
          var chartBackgroundColor = resolveChartBackgroundColor(safeOpts);
          var chartTextColor = resolveChartTextColor(safeOpts);
          var customColors = safeOpts.customColors || {};
          var chartElement = document.getElementById('chart');

          lastChartBackgroundColor = chartBackgroundColor;
          lastChartAxisBackgroundColor = resolveChartAxisBackgroundColor(safeOpts, chartBackgroundColor);
          lastChartTextColor = chartTextColor;
          if (lastInitHostOptions && typeof lastInitHostOptions === 'object') {
            lastInitHostOptions.layout = Object.assign({}, lastInitHostOptions.layout || {}, {
              background: { color: chartBackgroundColor },
              textColor: chartTextColor,
            });
            lastInitHostOptions.customColors = Object.assign({}, lastInitHostOptions.customColors || {}, customColors);
            if (safeOpts.periodSeparators) {
              lastInitHostOptions.periodSeparators = Object.assign({}, lastInitHostOptions.periodSeparators || {}, safeOpts.periodSeparators);
            }
          }

          if (document.documentElement) {
            document.documentElement.style.background = chartBackgroundColor;
          }
          if (document.body) {
            document.body.style.background = chartBackgroundColor;
          }
          if (chartElement) {
            chartElement.style.background = 'transparent';
          }

          if (chart && typeof chart.applyOptions === 'function') {
            chart.applyOptions({
              layout: {
                background: { type: 'solid', color: 'transparent' },
                textColor: chartTextColor,
              },
            });
          }

          applyMovingVerticalGridColor(customColors.grid);
          applyChartAxisDividerColor(customColors.axisDivider);
          applyPeriodSeparatorOptions(safeOpts.periodSeparators || {});
          if (customColors && typeof customColors === 'object') {
            lastVolumeCustomColors = Object.assign({}, lastVolumeCustomColors || {}, customColors);
          }
          syncVolumeSeriesPresentation();
          updateChartPaneBackgroundLayer();

          // Recolor the mounted SVG and fallback nodes in this task. The
          // scheduled helpers reconcile their geometry on the next frame.
          var gridLayer = getMovingVerticalGridLayer();
          if (gridLayer && typeof gridLayer.querySelectorAll === 'function') {
            var gridLines = gridLayer.querySelectorAll('line');
            for (var gridIndex = 0; gridIndex < gridLines.length; gridIndex += 1) {
              gridLines[gridIndex].setAttribute('stroke', movingVerticalGridColor);
              gridLines[gridIndex].__rtx5GridStyleSignature = '';
            }
          }
          var dividerLayer = getChartAxisDividerLayer();
          if (dividerLayer && typeof dividerLayer.querySelectorAll === 'function') {
            var dividerLines = dividerLayer.querySelectorAll('line');
            for (var dividerIndex = 0; dividerIndex < dividerLines.length; dividerIndex += 1) {
              dividerLines[dividerIndex].setAttribute('stroke', chartAxisDividerColor);
            }
            chartAxisDividerSignature = '';
          }
          var separatorLayer = getPeriodSeparatorLayer();
          if (separatorLayer && typeof separatorLayer.querySelectorAll === 'function') {
            var separatorLines = separatorLayer.querySelectorAll('line');
            for (var separatorIndex = 0; separatorIndex < separatorLines.length; separatorIndex += 1) {
              separatorLines[separatorIndex].setAttribute('stroke', periodSeparatorColor);
              separatorLines[separatorIndex].__rtx5PeriodSeparatorStyleSignature = '';
            }
          }
          if (rightPriceScaleFallbackBackgroundNode) {
            rightPriceScaleFallbackBackgroundNode._rtx5Bg = lastChartAxisBackgroundColor;
            rightPriceScaleFallbackBackgroundNode.style.background = lastChartAxisBackgroundColor;
          }
          var fallbackTextColor = resolveReadableRightPriceScaleFallbackTextColor(chartTextColor);
          for (var labelIndex = 0; labelIndex < rightPriceScaleFallbackLabelNodes.length; labelIndex += 1) {
            if (rightPriceScaleFallbackLabelNodes[labelIndex]) {
              rightPriceScaleFallbackLabelNodes[labelIndex]._rtx5Color = fallbackTextColor;
              rightPriceScaleFallbackLabelNodes[labelIndex].style.color = fallbackTextColor;
            }
          }

          scheduleRightPriceScaleFallbackRefresh();
          scheduleMovingVerticalGridUpdate(false);
          scheduleChartAxisDividersUpdate();
          schedulePeriodSeparatorsUpdate();
          return true;
        } catch (error) {
          postError('applyChartVisualTheme', error);
          return false;
        }
      }

      function pickSeriesColors(opts, chartType) {
        var c = (opts && opts.customColors) || {};
        var up = c.candlesUptrend || '#2962FF';
        var down = c.candlesDowntrend || '#EF5350';
        var hollowBody = c.hollowBody || 'rgba(0,0,0,0)';
        if (chartType === 'hollow') {
          return { up: up, down: down, bodyUp: hollowBody, bodyDown: hollowBody };
        }
        return { up: up, down: down, bodyUp: up, bodyDown: down };
      }

      function readAreaDirectionValue(point) {
        if (!point || typeof point !== 'object') return null;
        if (typeof point.value === 'number' && isFinite(point.value)) return point.value;
        if (typeof point.close === 'number' && isFinite(point.close)) return point.close;
        return null;
      }

      function resetAreaDirectionForContext(dataContextSig) {
        var nextContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        if (areaDirectionDataContextSig === nextContextSig) return;
        areaDirectionDataContextSig = nextContextSig;
        areaDirectionBaselinePrice = null;
        lastAreaDirection = 'unknown';
        if (areaDirectionOverrideDataContextSig !== nextContextSig) {
          areaDirectionOverride = null;
          areaDirectionOverrideRangeKey = 'auto';
          areaDirectionOverrideDataContextSig = '';
        }
      }

      function resolveAreaSeriesDirection(data) {
        if (areaDirectionOverride === 'up' || areaDirectionOverride === 'down') {
          return areaDirectionOverride;
        }
        if (!Array.isArray(data) || data.length < 2) return 'unknown';

        // A missing daily percentage may fall back to candles for Auto. Match
        // the default recent viewport instead of arbitrary prepended history.
        if (areaDirectionOverrideRangeKey !== 'auto') return 'unknown';
        var visibleBars = getRecentVisibleBars(data.length);
        var scopedData = visibleBars > 0
          ? data.slice(Math.max(0, data.length - visibleBars))
          : data;
        var baseline = null;
        var terminal = null;
        var usableCount = 0;
        for (var i = 0; i < scopedData.length; i += 1) {
          var value = readAreaDirectionValue(scopedData[i]);
          if (value === null) continue;
          if (baseline === null) baseline = value;
          terminal = value;
          usableCount += 1;
        }
        areaDirectionBaselinePrice = baseline;
        if (usableCount < 2 || baseline === null || terminal === null) {
          return 'unknown';
        }
        return terminal >= baseline ? 'up' : 'down';
      }

      function setAreaDirectionOverride(dataContextSig, rangeKey, direction) {
        var nextContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var nextRangeKey = typeof rangeKey === 'string' && rangeKey ? rangeKey : 'auto';
        var nextDirection = direction === 'up' || direction === 'down' ? direction : null;
        var didChange =
          areaDirectionOverrideDataContextSig !== nextContextSig ||
          areaDirectionOverrideRangeKey !== nextRangeKey ||
          areaDirectionOverride !== nextDirection;
        areaDirectionOverrideDataContextSig = nextContextSig;
        areaDirectionOverrideRangeKey = nextRangeKey;
        areaDirectionOverride = nextDirection;
        if (!didChange) return lastAreaDirection;
        areaDirectionBaselinePrice = null;
        lastAreaDirection = 'unknown';
        if (
          areaDirectionDataContextSig &&
          nextContextSig &&
          areaDirectionDataContextSig !== nextContextSig
        ) {
          // Keep the retained old-context chart visually stable while native
          // warms the new symbol/timeframe. initChart consumes this override
          // after the matching data context is installed.
          return lastAreaDirection;
        }
        return refreshAreaSeriesDirection(true);
      }

      function pickAreaSeriesColor(direction) {
        if (direction === 'down') return barDownColor;
        if (direction === 'up') return barUpColor;
        return areaNeutralColor;
      }

      function refreshAreaSeriesDirection(force) {
        if (
          seriesType !== 'area' ||
          !series ||
          typeof series.applyOptions !== 'function'
        ) {
          return 'unknown';
        }
        var direction = resolveAreaSeriesDirection(lastRawSeriesData);
        if (!force && direction === lastAreaDirection) return direction;
        var color = pickAreaSeriesColor(direction);
        try {
          // Repaint only the Area style. setData/initChart would reset the
          // viewport and briefly flash the loading surface on a live sign flip.
          series.applyOptions({
            lineColor: color,
            topColor: hexToRgba(color, 0.32),
            bottomColor: hexToRgba(color, 0.04),
          });
          lastAreaDirection = direction;
          // TradingView treats the Area stroke, live guide, and price badge as
          // one performance-colored series. Keep our custom Bid overlay in
          // that same color whenever history or a range override flips Area.
          refreshBidPriceLineColor();
          scheduleMarketPriceScaleDomOnly();
        } catch (_areaDirectionApplyError) {}
        return direction;
      }

      // Pending init args — stored so the ResizeObserver or rAF retry
      // can re-run chart creation if the container had zero dimensions
      // on the first attempt (common on Android light theme first load).
      var _pendingInit = null;
      var _pendingInitRaf = null;
      var _pendingInitRetryCount = 0;
      var MAX_PENDING_INIT_RAF_RETRIES = 60;
      var lastHostViewportSize = { width: 0, height: 0 };

      function normalizePositiveViewportSize(width, height) {
        var w = Math.round(Number(width));
        var h = Math.round(Number(height));
        return {
          width: isFinite(w) && w > 0 ? w : 0,
          height: isFinite(h) && h > 0 ? h : 0,
        };
      }

      function rememberHostViewportSize(width, height) {
        var size = normalizePositiveViewportSize(width, height);
        if (size.width > 0 && size.height > 0) {
          lastHostViewportSize = size;
        }
        return size;
      }

      function resolveChartViewportSize(preferredWidth, preferredHeight) {
        var chartElement = document.getElementById('chart');
        var preferred = normalizePositiveViewportSize(preferredWidth, preferredHeight);
        var elementWidth = chartElement && chartElement.clientWidth ? chartElement.clientWidth : 0;
        var elementHeight = chartElement && chartElement.clientHeight ? chartElement.clientHeight : 0;
        var windowWidth = typeof window.innerWidth === 'number' && isFinite(window.innerWidth) ? window.innerWidth : 0;
        var windowHeight = typeof window.innerHeight === 'number' && isFinite(window.innerHeight) ? window.innerHeight : 0;
        var hostWidth = lastHostViewportSize.width || 0;
        var hostHeight = lastHostViewportSize.height || 0;
        var resolvedWidth = preferred.width || elementWidth || windowWidth || hostWidth || 0;
        var resolvedHeight = preferred.height || elementHeight || windowHeight || hostHeight || 0;

        if (hostWidth > 0 && (resolvedWidth <= 0 || resolvedWidth < hostWidth * 0.92)) {
          resolvedWidth = hostWidth;
        }
        if (hostHeight > 0 && (resolvedHeight <= 0 || resolvedHeight < hostHeight * 0.92)) {
          resolvedHeight = hostHeight;
        }

        return normalizePositiveViewportSize(resolvedWidth, resolvedHeight);
      }

      function _doInitChart(
        opts,
        chartType,
        data,
        displayDecimals,
        showLowerPane,
        initSignature,
        configSig,
        dataContextSig,
        initRequestGeneration
      ) {
        var resolvedInitSignature = typeof initSignature === 'string' ? initSignature : '';
        var resolvedConfigSig = typeof configSig === 'string' ? configSig : '';
        var resolvedDataContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var resolvedInitRequestGeneration = Number(initRequestGeneration);
        if (
          !isFinite(resolvedInitRequestGeneration) ||
          resolvedInitRequestGeneration !== chartInitRequestGeneration
        ) {
          return false;
        }
        var isNewDataContext =
          !!appliedChartDataContextSig &&
          !!resolvedDataContextSig &&
          appliedChartDataContextSig !== resolvedDataContextSig;
        var el = document.getElementById('chart');
        var viewportSize = resolveChartViewportSize();
        var w = viewportSize.width;
        var h = viewportSize.height;

        // If the container has zero dimensions, the browser hasn't laid out
        // the WebView yet. Defer to the next animation frame — the
        // ResizeObserver will also catch it as a fallback.
        if (w === 0 || h === 0) {
          if (!_pendingInit) {
            _pendingInitRetryCount = 0;
          }
          _pendingInit = {
            opts: opts,
            chartType: chartType,
            data: data,
            displayDecimals: displayDecimals,
            showLowerPane: showLowerPane,
            initSignature: resolvedInitSignature,
            configSig: resolvedConfigSig,
            dataContextSig: resolvedDataContextSig,
            initRequestGeneration: resolvedInitRequestGeneration,
          };
          // Keep this single-flight and bounded. A hidden/zero-sized Android
          // WebView previously created an endless animation-frame recursion
          // that could starve React Navigation and continuously allocate.
          if (_pendingInitRaf === null && _pendingInitRetryCount < MAX_PENDING_INIT_RAF_RETRIES) {
            _pendingInitRetryCount += 1;
            var pendingInitDispatched = false;
            var flushPendingInit = function() {
              if (pendingInitDispatched) {
                return;
              }
              pendingInitDispatched = true;
              if (_pendingInitRaf !== null) {
                cancelAnimationFrame(_pendingInitRaf);
                _pendingInitRaf = null;
              }
              if (_pendingInit) {
                var pending = _pendingInit;
                _doInitChart(
                  pending.opts,
                  pending.chartType,
                  pending.data,
                  pending.displayDecimals,
                  pending.showLowerPane,
                  pending.initSignature,
                  pending.configSig,
                  pending.dataContextSig,
                  pending.initRequestGeneration
                );
              }
            };
            _pendingInitRaf = requestAnimationFrame(flushPendingInit);
            setTimeout(flushPendingInit, 16);
          }
          return;
        }
        if (_pendingInitRaf !== null) {
          cancelAnimationFrame(_pendingInitRaf);
          _pendingInitRaf = null;
        }
        _pendingInit = null;
        _pendingInitRetryCount = 0;

        if (window._drawingManager) {
          try { window._drawingManager.remove(); } catch (_e) {}
          window._drawingManager = null;
        }
        // A rebuild replaces the Lightweight Charts instance, but it is not a
        // user request to reset the vertical axis. Retain the exact numeric
        // MT5-style window (and its original zoom envelope) across that swap.
        var retainedManualPriceScaleRange = !isNewDataContext && isManualVerticalPanRangeLocked()
          ? normalizePriceRange(manualVerticalPanLockedRange)
          : null;
        var retainedManualPriceScaleReferenceSpan =
          !isNewDataContext &&
          typeof manualPriceScaleReferenceSpan === 'number' &&
          isFinite(manualPriceScaleReferenceSpan) &&
          manualPriceScaleReferenceSpan > 0
            ? manualPriceScaleReferenceSpan
            : null;
        chartTouchInteractionSuspendDepth = 0;
        lastPostedChartTouchActive = false;
        if (isNewDataContext) {
          lastLiveTickWallClockMs = 0;
          frozenCandleCountdownRemainingSeconds = null;
        }
        clearManualPriceScaleState();
        if (isValidPriceRange(retainedManualPriceScaleRange)) {
          manualPriceScaleReferenceSpan = retainedManualPriceScaleReferenceSpan ||
            (retainedManualPriceScaleRange.to - retainedManualPriceScaleRange.from);
        }
        clearMovingVerticalGrid();
        clearChartAxisDividers();
        if (chart) {
          // Series-marker primitives survive setData, but a full chart rebuild
          // destroys their owner. Detach while the old series is still valid so
          // its handle can never be mistaken for the replacement series.
          clearOverlayMarkers();
          try { chart.remove(); } catch (_e) {}
          chart = null;
          series = null;
          volumeSeries = null;
          moveBarsSeries = null;
          bidPriceLine = null;
          askPriceLine = null;
          marketPriceLineRefs = [];
          marketPriceLinesVisible = false;
          directionPriceLine = null;
          moveDirectionPriceLine = null;
          _positionLinesArr = [];
        }
        discardTradeLineMagnifier();
        if (_overlayLabelLayer && _overlayLabelLayer.parentNode) {
          try { _overlayLabelLayer.parentNode.removeChild(_overlayLabelLayer); } catch (_e) {}
          _overlayLabelLayer = null;
          _overlayDomNodesByKey = Object.create(null);
        }
        if (typeof detachChartTapListeners === 'function') {
          try { detachChartTapListeners(); } catch (_e) {}
          detachChartTapListeners = null;
        }
        cancelPendingTickFlush();
        cancelMarketPriceScaleDomRefreshSchedule();
        marketPriceScaleDomPending = false;
        if (overlayPriceScaleLockRaf) {
          try { cancelAnimationFrame(overlayPriceScaleLockRaf); } catch (_) {}
          overlayPriceScaleLockRaf = 0;
        }
        overlayPriceScaleLockForceAutoScale = false;
        if (priceScaleHealthRaf) {
          try { cancelAnimationFrame(priceScaleHealthRaf); } catch (_) {}
          priceScaleHealthRaf = 0;
        }
        if (rightPriceScaleLayoutRecoveryRaf) {
          try { cancelAnimationFrame(rightPriceScaleLayoutRecoveryRaf); } catch (_) {}
          rightPriceScaleLayoutRecoveryRaf = 0;
        }
        clearChartPaneBackgroundLayer();
        clearRightPriceScaleFallbackLayer();
        clearFreshSeriesVerticalCenterState();
        clearActiveScrollPriceScaleRecovery();
        if (visibleRangeIdleTimer !== null) {
          try { clearTimeout(visibleRangeIdleTimer); } catch (_) {}
          visibleRangeIdleTimer = null;
        }
        pendingTick = null;
        lastAppliedLiveTickRevision = 0;
        if (isNewDataContext) {
          // Never restore the previous broker/account/symbol/timeframe marker
          // while the new context is initializing. Native will attach the new
          // context's projected close after the matching candle data is seeded.
          lastLivePrice = null;
          lastBidPrice = null;
          lastAskPrice = null;
        }
        lastBarTime = 0;
        _liveBar = null;
        _liveBarHasObservedRealtimeUpdate = false;
        seriesType = chartType || 'candles';
        shouldShowLowerPane = showLowerPane !== false;
        lastInitSignature = resolvedInitSignature;
        lastInitConfigSig = resolvedConfigSig;
        lastInitDataContextSig = resolvedDataContextSig;
        candleCountdownSeriesContextSig = resolvedDataContextSig;
        lastDisplayDecimals =
          typeof displayDecimals === 'number' && isFinite(displayDecimals) && displayDecimals >= 0
            ? displayDecimals
            : 2;
        resetAreaDirectionForContext(resolvedDataContextSig);
        lastRawSeriesData = sanitizeSeriesData(data);
        chartReadyPostGeneration += 1;
        var readyGeneration = chartReadyPostGeneration;
        var readyInitSignature = lastInitSignature;
        var readyConfigSig = lastInitConfigSig;
        var readyDataContextSig = lastInitDataContextSig;

        var safeOpts = applyChartLayout(cloneSerializableValue(opts || {}, {}));
        if (
          safeOpts &&
          safeOpts.rightPriceScale &&
          typeof safeOpts.rightPriceScale.autoScale === 'boolean'
        ) {
          chartAutoScaleEnabled = safeOpts.rightPriceScale.autoScale === true;
        }
        var customAreaViewportConfig = safeOpts.areaViewport || {};
        var requestedAreaVisibleBars = Number(customAreaViewportConfig.visibleBars);
        areaRecentVisibleBarTarget =
          isFinite(requestedAreaVisibleBars) && requestedAreaVisibleBars > 0
            ? Math.min(
                ${CHART_AREA_VISIBLE_BAR_MAX},
                Math.max(${CHART_AREA_VISIBLE_BAR_MIN}, Math.round(requestedAreaVisibleBars))
              )
            : ${CHART_AREA_VISIBLE_BAR_MAX};
        var chartBackgroundColor = resolveChartBackgroundColor(safeOpts);
        lastChartBackgroundColor = chartBackgroundColor;
        lastChartAxisBackgroundColor = chartBackgroundColor;
        lastChartTextColor = resolveChartTextColor(safeOpts);
        try {
          document.body.style.background = chartBackgroundColor;
          el.style.background = 'transparent';
        } catch (_bgErr) {}
        safeOpts = hideChartCrosshairOptions(makeChartCanvasBackgroundTransparent(safeOpts));
        var customCols = safeOpts.customColors;
        var customCrosshairConfig = safeOpts.customCrosshair || {};
        var customPeriodSeparatorConfig = safeOpts.periodSeparators || {};
        var customVolumeConfig = safeOpts.volumeConfig;
        if (customVolumeConfig && typeof customVolumeConfig === 'object') {
          volumeConfig = {
            showTickVolumes: customVolumeConfig.showTickVolumes === true,
            showRealVolumes: customVolumeConfig.showRealVolumes === true,
          };
        } else {
          volumeConfig = {
            showTickVolumes: shouldShowLowerPane === true,
            showRealVolumes: false,
          };
        }
        shouldShowLowerPane = !!(volumeConfig.showTickVolumes || volumeConfig.showRealVolumes);
        lastVolumeCustomColors = customCols ? Object.assign({}, customCols) : {};
        applyMovingVerticalGridColor(customCols && customCols.grid);
        applyChartAxisDividerColor(customCols && customCols.axisDivider);
        applyPeriodSeparatorOptions(customPeriodSeparatorConfig);
        if (safeOpts.customColors) { delete safeOpts.customColors; }
        if (safeOpts.customCrosshair) { delete safeOpts.customCrosshair; }
        if (safeOpts.areaViewport) { delete safeOpts.areaViewport; }
        if (safeOpts.periodSeparators) { delete safeOpts.periodSeparators; }
        if (safeOpts.volumeConfig) { delete safeOpts.volumeConfig; }
        if (!safeOpts.timeScale) {
          safeOpts.timeScale = {};
        }
        safeOpts.timeScale.fixLeftEdge = ${CHART_TIME_SCALE_FIX_LEFT_EDGE};
        safeOpts.timeScale.fixRightEdge = ${CHART_TIME_SCALE_FIX_RIGHT_EDGE};
        safeOpts.timeScale.minBarSpacing = seriesType === 'area'
          ? ${CHART_AREA_TIME_SCALE_MIN_BAR_SPACING}
          : ${CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING};
        safeOpts.timeScale.maxBarSpacing = ${CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING};
        safeOpts.timeScale.tickMarkFormatter = formatChartTickMark;
        // Crosshair / tooltip formatter uses the backend candle timestamp
        // that the host sends to the series.
        if (!safeOpts.localization) safeOpts.localization = {};
        safeOpts.localization.timeFormatter = function(time) {
          try {
            var resolveSource = time;
            var date = resolveTickDate(resolveSource);
            if (!date || !isFinite(date.getTime())) return '';
            var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
            var d = String(date.getUTCDate()).padStart(2, '0');
            var m = months[date.getUTCMonth()] || '';
            var hh = String(date.getUTCHours()).padStart(2, '0');
            var mm = String(date.getUTCMinutes()).padStart(2, '0');
            return d + ' ' + m + ' ' + hh + ':' + mm;
          } catch (_e) {
            return '';
          }
        };

        // Force explicit pixel dimensions so the chart never renders at 0x0
        safeOpts.width = w;
        safeOpts.height = h;
        // Never allow Lightweight Charts' hidden built-in crosshair to stay locked
        // in OnNextTap tracking mode after a >240ms vertical pan or long press:
        // OnNextTap silently intercepts every subsequent horizontal drag!
        safeOpts.trackingMode = Object.assign({}, safeOpts.trackingMode || {}, {
          exitMode: 0,
        });

        chart = LightweightCharts.createChart(el, safeOpts);
        try {
          chart.applyOptions({ crosshair: getHiddenCrosshairOptions() });
        } catch (_hideCrosshairErr) {}
        bindChartTapListeners(el);
        try {
          if (
            chart &&
            chart.timeScale &&
            typeof chart.timeScale === 'function' &&
            typeof chart.timeScale().subscribeVisibleLogicalRangeChange === 'function'
          ) {
            chart.timeScale().subscribeVisibleLogicalRangeChange(function(range) {
              if (keepTradeLineDragTimeScaleLocked(false)) return;
              if (clampVisibleLogicalRangeToLiveEdge(range)) {
                return;
              }
              // Any visible-range change (pan, momentum, zoom, autoscroll
              // follow, history load) can shift the autoscaled price range —
              // recompute trade-marker positions from their real prices every
              // time so markers never drift or stick at stale pixels.
              scheduleTradeOverlayReposition();
              var isLightweightHorizontalMotion = isHorizontalScrollMotionActive();
              scheduleMovingVerticalGridUpdate(isLightweightHorizontalMotion);
              schedulePeriodSeparatorsUpdate(isLightweightHorizontalMotion);
              if (isLightweightHorizontalMotion) {
                // Keep both finger drag and post-release kinetic scrolling on
                // transform-only SVG work. The idle timer is reset by every
                // momentum frame and performs one full settle at the end.
                lastOverlayGestureDeferralActivityAt = Date.now();
                visibleRangeIdlePendingAfterGesture = true;
                scheduleVisibleRangeIdleWork();
                return;
              }
              if (chartScaleGestureActive) {
                // Keep pinch-zoom on the same transform-only fast path so
                // full SVG rebuilds, scale recovery, and history pagination
                // never fire mid-pinch.
                lastOverlayGestureDeferralActivityAt = Date.now();
                visibleRangeIdlePendingAfterGesture = true;
                scheduleVisibleRangeIdleWork();
                return;
              }
              scheduleActiveScrollPriceScaleRecovery('visible_range_active');
              scheduleVisibleRangeIdleWork();
              requestHistoryPaginationForVisibleRange(range);
            });
          }
        } catch (_overlayLabelSubErr) {}

        var priceFormat = makePriceFormat(displayDecimals);
        var colors = pickSeriesColors({ customColors: customCols }, seriesType);
        barUpColor = colors.up;
        barDownColor = colors.down;
        areaNeutralColor = (customCols && customCols.lineBody) || colors.up;
        lastPriceLineDirection = null;
        resolveActiveVolumePresentation();
        setPrimaryPriceScaleMargins(shouldUseVolumeSeries());
        updateChartPaneBackgroundLayer();

        // Add the custom volume series BEFORE the main price series so volume
        // always renders behind candlesticks, bars, and lines (even when toggled
        // on later without rebuilding the chart). Hidden completely on Area/Renko.
        if (
          seriesType !== 'area' &&
          seriesType !== 'renko' &&
          typeof window.addRTX5CustomVolumeSeries === 'function'
        ) {
          try {
            volumeSeries = window.addRTX5CustomVolumeSeries(chart, {
              visible: shouldUseVolumeSeries(),
              volumeStyle: volumeBarStyle === 'spikes' ? 'spikes' : 'columns',
              opacity: volumeBarOpacity,
              defaultColor: volumeUpColor,
              color: volumeUpColor,
            });
          } catch (_volInitErr) {
            volumeSeries = null;
          }
        } else {
          volumeSeries = null;
        }

        // We render our own direction-coloured price line via
        // directionPriceLine (created post-data-load), so the series'
        // built-in last-price line is suppressed (priceLineVisible: false).
        // lastValueVisible: false removes its right-axis label too —
        // otherwise the axis showed two labels stacked at the same price.
        if (seriesType === 'line') {
          series = chart.addSeries(LightweightCharts.LineSeries, {
            color: (customCols && customCols.lineBody) || colors.up,
            lineWidth: 2,
            priceFormat: priceFormat,
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            autoscaleInfoProvider: buildOverlayAwareAutoscaleInfo,
          });
        } else if (seriesType === 'area') {
          // Area uses Line's close-price path, but its tone belongs to the
          // selected performance range supplied by native. The shared custom
          // price overlay still owns the live axis label.
          var initialAreaDirection = resolveAreaSeriesDirection(lastRawSeriesData);
          var areaLineColor = pickAreaSeriesColor(initialAreaDirection);
          lastAreaDirection = initialAreaDirection;
          series = chart.addSeries(LightweightCharts.AreaSeries, {
            lineColor: areaLineColor,
            topColor: hexToRgba(areaLineColor, 0.32),
            bottomColor: hexToRgba(areaLineColor, 0.04),
            lineWidth: ${CHART_AREA_LINE_WIDTH},
            lineType: LightweightCharts.LineType.Simple,
            priceFormat: priceFormat,
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            autoscaleInfoProvider: buildOverlayAwareAutoscaleInfo,
          });
        } else if (seriesType === 'bars') {
          series = chart.addSeries(LightweightCharts.BarSeries, {
            upColor: (customCols && customCols.barsUptrend) || colors.up,
            downColor: (customCols && customCols.barsDowntrend) || colors.down,
            priceFormat: priceFormat,
            lastValueVisible: false,
            priceLineVisible: false,
            autoscaleInfoProvider: buildOverlayAwareAutoscaleInfo,
          });
        } else {
          // Use the RTX5 custom candle renderer on mobile so dense zoomed-out
          // candles collapse into a single continuous high-low stroke instead
          // of splitting wick/body pixels into broken-looking fragments.
          series = window.addRTX5CustomCandlestickSeries(chart, {
            candleOpacity: ${CHART_CANDLE_RENDER_OPACITY},
            bearishCandleOpacity: ${CHART_BEARISH_CANDLE_RENDER_OPACITY},
            upColor: colors.bodyUp,
            downColor: colors.bodyDown,
            bodyUpColor: colors.bodyUp,
            bodyDownColor: colors.bodyDown,
            borderUpColor: colors.up,
            borderDownColor: colors.down,
            wickUpColor: colors.up,
            wickDownColor: colors.down,
            borderVisible: true,
            // Renko reuses the OHLC body renderer, but each price brick is a
            // solid open-to-close box and must not inherit candle wicks.
            wickVisible: seriesType !== 'renko',
            priceFormat: priceFormat,
            lastValueVisible: false,
            priceLineVisible: false,
            autoscaleInfoProvider: buildOverlayAwareAutoscaleInfo,
          });
        }

        attachTradeOverlayFrameSyncPrimitive(series);
        syncVolumeSeriesPresentation();
        if (isValidPriceRange(retainedManualPriceScaleRange)) {
          rememberManualVerticalPanRange(retainedManualPriceScaleRange);
          manualPriceScaleReferenceSpan = retainedManualPriceScaleReferenceSpan ||
            (retainedManualPriceScaleRange.to - retainedManualPriceScaleRange.from);
          applyManualVerticalPanLockedRange();
        }

        if (lastRawSeriesData.length > 0) {
          var mapped = mapForSeries(lastRawSeriesData, true);
          series.setData(mapped);
          detachMarketPriceLineRefsAfterSeriesReset();
          currentSeriesLength = mapped.length;
          if (mapped.length > 0) {
            try {
              rememberCachedChartContextSnapshot(
                resolvedDataContextSig,
                seriesType,
                lastRawSeriesData,
                lastDisplayDecimals
              );
            } catch (_contextCacheInitError) {}
          }
          lastBarTime = mapped[mapped.length - 1].time;
          if (isValidPriceRange(retainedManualPriceScaleRange)) {
            rememberManualVerticalPanRange(retainedManualPriceScaleRange);
            manualPriceScaleReferenceSpan = retainedManualPriceScaleReferenceSpan ||
              (retainedManualPriceScaleRange.to - retainedManualPriceScaleRange.from);
            applyManualVerticalPanLockedRange();
          } else {
            resetVisiblePriceScaleForFreshSeries('init_data');
          }
          // Only OHLC-shaped series seed the live-bar accumulator. Line/Area
          // accept one close value and are updated through their value path.
          if (seriesType !== 'line' && seriesType !== 'area') {
            var lastSeed = lastRawSeriesData[lastRawSeriesData.length - 1];
            _liveBar = {
              time: lastSeed.time,
              open: lastSeed.open,
              high: lastSeed.high,
              low: lastSeed.low,
              close: lastSeed.close,
              volume: lastSeed.volume,
              tickVolume: lastSeed.tickVolume,
              realVolume: lastSeed.realVolume,
              closed: lastSeed.closed,
            };
            _liveBarHasObservedRealtimeUpdate = false;
          }
          syncVolumeSeriesPresentation();
          applyRecentViewport(currentSeriesLength);
          scheduleOverlayPriceScaleLock(!isValidPriceRange(retainedManualPriceScaleRange));
          if (!isValidPriceRange(retainedManualPriceScaleRange)) {
            scheduleFreshSeriesVerticalCenter('init_data', true);
          }
          ensureDirectionPriceLine();
        }

        // Initialize the drawing tools manager — this wires up all
        // toolbar tools (trendline, fib, brush, text, pitchfork, etc.)
        // to real canvas-level drawing primitives via the enhanced bundle.
        try {
          if (typeof window.DrawingToolsManager === 'function') {
            window._drawingManager = new window.DrawingToolsManager(chart, series);
            if (window._drawingManager && typeof window._drawingManager.setCrosshairConfig === 'function') {
              window._drawingManager.setCrosshairConfig(Object.assign({}, customCrosshairConfig, {
                upColor: colors.up,
                downColor: colors.down,
              }));
            }
            // Restore Chart Preferences → object descriptions before first paint.
            if (
              window._drawingManager &&
              typeof window._drawingManager.setShowObjectDescriptions === 'function'
            ) {
              window._drawingManager.setShowObjectDescriptions(
                window.__rtx5ShowObjectDescriptions !== false
              );
            }
          }
        } catch (_dtErr) {}

        try {
          if (chart && typeof chart.subscribeClick === 'function') {
            chart.subscribeClick(function(param) {
              try {
                if (!param || !param.point) return;
                if (isDrawingToolInteractionActive()) return;
                if (
                  Date.now() <= suppressNextChartClickUntil ||
                  Date.now() <= suppressChartTapUntil ||
                  isDrawingTapSuppressedNow()
                ) {
                  return;
                }
                if (
                  param.sourceEvent &&
                  typeof param.sourceEvent.clientX === 'number' &&
                  typeof param.sourceEvent.clientY === 'number' &&
                  isPointOverAnyDrawingAtClientPoint(param.sourceEvent.clientX, param.sourceEvent.clientY)
                ) {
                  return;
                }
                emitChartTapAtPoint(param.point.x, param.point.y);
              } catch (_tapErr) {}
            });
          }
        } catch (_chartTapErr) {}

        appliedChartDataContextSig = resolvedDataContextSig;
        applyOverlayPayload(_overlayPayload);
        setLivePriceLine(lastLivePrice);
        if (isValidPriceRange(retainedManualPriceScaleRange)) {
          rememberManualVerticalPanRange(retainedManualPriceScaleRange);
          manualPriceScaleReferenceSpan = retainedManualPriceScaleReferenceSpan ||
            (retainedManualPriceScaleRange.to - retainedManualPriceScaleRange.from);
          applyManualVerticalPanLockedRange();
        }
        schedulePeriodSeparatorsUpdate();
        replayPendingChartDataReplacement(resolvedDataContextSig);
        postChartGeometry();
        postChartReadyWhenPriceScaleHealthy(
          'init_ready',
          0,
          readyGeneration,
          readyInitSignature,
          readyConfigSig,
          readyDataContextSig
        );
      }

      function initChart(
        opts,
        chartType,
        data,
        displayDecimals,
        showLowerPane,
        initSignature,
        configSig,
        dataContextSig
      ) {
        try {
          var requestHostOptions = cloneSerializableValue(opts || {}, {});
          var requestChartType = chartType || 'candles';
          var requestShowLowerPane = showLowerPane !== false;
          var requestDisplayDecimals = lastRequestedDisplayDecimals;
          var requestInitSignature = typeof initSignature === 'string' ? initSignature : '';
          var requestConfigSig = typeof configSig === 'string' ? configSig : '';
          var requestDataContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
          chartInitRequestGeneration += 1;
          var requestInitGeneration = chartInitRequestGeneration;
          discardPendingChartDataReplacementOutsideContext(requestDataContextSig);
          lastInitHostOptions = requestHostOptions;
          lastInitChartType = requestChartType;
          lastInitShowLowerPane = requestShowLowerPane;
          lastInitSignature = requestInitSignature;
          lastInitConfigSig = requestConfigSig;
          lastInitDataContextSig = requestDataContextSig;
          if (typeof displayDecimals === 'number' && isFinite(displayDecimals) && displayDecimals >= 0) {
            requestDisplayDecimals = displayDecimals;
            lastRequestedDisplayDecimals = displayDecimals;
          }

          // Match the GitHub renderer: the body owns the chart background and
          // #chart stays transparent so the SVG grid layer remains visible.
          try {
            var bg = (opts && opts.layout && opts.layout.background && opts.layout.background.color) || '#000';
            document.body.style.background = bg;
            document.getElementById('chart').style.background = 'transparent';
          } catch(_) {}

          // Defer to requestAnimationFrame so the browser completes layout
          // before we measure the container. This is the core fix for the
          // "light theme first load" bug — on Android, the WebView container
          // has 0x0 dimensions until the first paint cycle completes.
          var initDispatched = false;
          var runDeferredInitChart = function() {
            if (initDispatched) {
              return;
            }
            initDispatched = true;
            try {
              if (requestInitGeneration !== chartInitRequestGeneration) {
                return;
              }
              _doInitChart(
                requestHostOptions,
                requestChartType,
                Array.isArray(data) ? data.slice() : [],
                requestDisplayDecimals,
                requestShowLowerPane,
                requestInitSignature,
                requestConfigSig,
                requestDataContextSig,
                requestInitGeneration
              );
            } catch(e) {
              postError('initChart', e);
            }
          };
          requestAnimationFrame(runDeferredInitChart);
          setTimeout(runDeferredInitChart, 16);
        } catch (e) {
          postError('initChart', e);
        }
      }

      function resizeChartViewport(width, height) {
        try {
          var hostSize = rememberHostViewportSize(width, height);
          var viewportSize = resolveChartViewportSize(hostSize.width, hostSize.height);
          var w = viewportSize.width;
          var h = viewportSize.height;
          if (w <= 0 || h <= 0) return;

          var chartElement = document.getElementById('chart');
          if (chartElement) {
            // Keep the host element container-fill based instead of pinning it
            // to one explicit pixel size. During fullscreen exit the native
            // viewport can report a transient intermediate layout; if the DOM
            // stays stuck on that width for even one frame, the right price
            // scale visibly shifts left before the final resize arrives.
            chartElement.style.width = '100%';
            chartElement.style.height = '100%';
          }

          if (_pendingInit) {
            _doInitChart(
              _pendingInit.opts,
              _pendingInit.chartType,
              _pendingInit.data,
              _pendingInit.displayDecimals,
              _pendingInit.showLowerPane,
              _pendingInit.initSignature,
              _pendingInit.configSig,
              _pendingInit.dataContextSig,
              _pendingInit.initRequestGeneration
            );
            return;
          }

          if (chart) {
            chart.resize(w, h);
            updateChartPaneBackgroundLayer();
            syncVolumeSeriesPresentation(true);
            schedulePeriodSeparatorsUpdate();
            schedulePriceScaleHealthCheck('resize', false);
            scheduleRightPriceScaleLayoutRecovery('resize', 4);
            refreshOverlayDomLabels(_overlayPayload);
            postChartGeometry();
          }
        } catch (e) {
          postError('resizeChartViewport', e);
        }
      }

      function recoverChartSurface(width, height) {
        try {
          var chartElement = document.getElementById('chart');
          if (!chartElement) return;

          chartElement.style.width = '100%';
          chartElement.style.height = '100%';

          var hostSize = rememberHostViewportSize(width, height);
          var viewportSize = resolveChartViewportSize(hostSize.width, hostSize.height);
          var w = viewportSize.width;
          var h = viewportSize.height;
          if (w <= 0 || h <= 0) return;

          if (_pendingInit) {
            _doInitChart(
              _pendingInit.opts,
              _pendingInit.chartType,
              _pendingInit.data,
              _pendingInit.displayDecimals,
              _pendingInit.showLowerPane,
              _pendingInit.initSignature,
              _pendingInit.configSig,
              _pendingInit.dataContextSig,
              _pendingInit.initRequestGeneration
            );
            return;
          }

          if (!chart || !series) {
            if (lastInitHostOptions && lastRawSeriesData && lastRawSeriesData.length > 0) {
              _doInitChart(
                cloneSerializableValue(lastInitHostOptions, {}),
                lastInitChartType,
                lastRawSeriesData.slice(),
                lastRequestedDisplayDecimals,
                lastInitShowLowerPane,
                lastInitSignature,
                lastInitConfigSig,
                lastInitDataContextSig,
                chartInitRequestGeneration
              );
            }
            return;
          }

          chart.resize(w, h);
          updateChartPaneBackgroundLayer();
          syncVolumeSeriesPresentation();
          var recoveryManualRange = isManualVerticalPanRangeLocked()
            ? normalizePriceRange(manualVerticalPanLockedRange)
            : null;

          if (lastRawSeriesData && lastRawSeriesData.length > 0) {
            var mapped = mapForSeries(lastRawSeriesData);
            if (mapped && mapped.length > 0) {
              clearMarketPriceLineRefs();
              series.setData(mapped);
              if (isValidPriceRange(recoveryManualRange)) {
                rememberManualVerticalPanRange(recoveryManualRange);
                applyManualVerticalPanLockedRange();
              }
              currentSeriesLength = mapped.length;
              lastBarTime = mapped[mapped.length - 1].time;
              schedulePriceScaleHealthCheck('recover_data', false);

              // Rebuild the OHLC live accumulator after surface recovery;
              // close-only Line/Area intentionally have no such object.
              if (seriesType !== 'line' && seriesType !== 'area') {
                var lastSeed = lastRawSeriesData[lastRawSeriesData.length - 1];
                _liveBar = {
                  time: lastSeed.time,
                  open: lastSeed.open,
                  high: lastSeed.high,
                  low: lastSeed.low,
                  close: lastSeed.close,
                  volume: lastSeed.volume,
                  tickVolume: lastSeed.tickVolume,
                  realVolume: lastSeed.realVolume,
                  closed: lastSeed.closed,
                };
                _liveBarHasObservedRealtimeUpdate = false;
              }
            }

            syncVolumeSeriesPresentation();
          }

          // Same series: its trade lines survive setData, so take them off before the rebuild
          // below draws them again (otherwise untracked copies stay behind).
          for (var recoveredLineIndex = 0; recoveredLineIndex < _positionLinesArr.length; recoveredLineIndex++) {
            try { series.removePriceLine(_positionLinesArr[recoveredLineIndex]); } catch (_recoveredLineError) {}
          }
          _positionLinesArr = [];
          // Lightweight Charts keeps the marker primitive attached across a
          // same-series setData. Retain its handle so the next changed/empty
          // payload can update or detach it instead of leaving ghost arrows.
          applyOverlayPayload(_overlayPayload);
          setLivePriceLine(lastLivePrice);
          ensureDirectionPriceLine();
          refreshDirectionPriceLine();
          schedulePeriodSeparatorsUpdate();
          if (isValidPriceRange(recoveryManualRange)) {
            rememberManualVerticalPanRange(recoveryManualRange);
            applyManualVerticalPanLockedRange();
          }
          // Preserve a user-owned manual vertical range during delayed
          // focus/surface recovery. Auto-scale may force a refit only when the
          // preference itself is enabled.
          scheduleOverlayPriceScaleLock(chartAutoScaleEnabled === true);
          scheduleRightPriceScaleLayoutRecovery('recover_surface', RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS);
          postChartGeometry();
        } catch (e) {
          postError('recoverChartSurface', e);
        }
      }

      // ResizeObserver — auto-resize the chart when the WebView container
      // dimensions change (orientation, tab switch, delayed layout).
      // Also catches the zero-dimension → real-dimension transition.
      try {
        if (typeof ResizeObserver === 'function') {
          var _resizeObserver = new ResizeObserver(function(entries) {
          var entry = entries[0];
          if (!entry) return;
          var viewportSize = resolveChartViewportSize(entry.contentRect.width, entry.contentRect.height);
          var w = viewportSize.width;
          var h = viewportSize.height;
          if (w > 0 && h > 0) {
            if (_pendingInit) {
              // Container just got real dimensions — run the deferred init.
              _doInitChart(
                _pendingInit.opts,
                _pendingInit.chartType,
                _pendingInit.data,
                _pendingInit.displayDecimals,
                _pendingInit.showLowerPane,
                _pendingInit.initSignature,
                _pendingInit.configSig,
                _pendingInit.dataContextSig,
                _pendingInit.initRequestGeneration
              );
            } else if (chart) {
              // Chart exists — just resize it to match.
              try {
                chart.resize(w, h);
                updateChartPaneBackgroundLayer();
                syncVolumeSeriesPresentation();
                schedulePeriodSeparatorsUpdate();
                schedulePriceScaleHealthCheck('resize_observer', false);
                scheduleRightPriceScaleLayoutRecovery('resize_observer', 4);
                refreshOverlayDomLabels(_overlayPayload);
                postChartGeometry();
              } catch(_) {}
            }
          }
        });
        var chartElForResize = document.getElementById('chart');
        if (chartElForResize) _resizeObserver.observe(chartElForResize);
        }
      } catch(_) {
        // ResizeObserver not available on very old WebViews — the rAF
        // fallback in _doInitChart handles it.
      }

      function hexToRgba(hex, alpha) {
        try {
          var h = hex.replace('#', '');
          if (h.length === 3) { h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2]; }
          var r = parseInt(h.substring(0, 2), 16);
          var g = parseInt(h.substring(2, 4), 16);
          var b = parseInt(h.substring(4, 6), 16);
          if (isNaN(r) || isNaN(g) || isNaN(b)) throw new Error('bad hex');
          return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
        } catch (_e) {
          return alpha >= 0.9 ? hex : 'rgba(128,128,128,' + alpha + ')';
        }
      }

      function resolveActiveVolumePresentation() {
        var palette = Object.assign({}, lastVolumeCustomColors || {}, {
          background: lastChartBackgroundColor,
          foreground: lastChartTextColor,
        });
        if (window.RTX5VolumeUtils && typeof window.RTX5VolumeUtils.resolveVolumeBarColors === 'function') {
          var resolved = window.RTX5VolumeUtils.resolveVolumeBarColors(palette, seriesType);
          volumeUpColor = resolved.upColor;
          volumeDownColor = resolved.downColor;
          volumeBarStyle = resolved.style;
          volumeBarOpacity = resolved.opacity;
          return resolved;
        }
        volumeUpColor = barUpColor;
        volumeDownColor = barDownColor;
        volumeBarStyle = seriesType === 'bars' || seriesType === 'line' ? 'spikes' : (seriesType === 'area' || seriesType === 'renko' ? 'hidden' : 'columns');
        volumeBarOpacity = volumeBarStyle === 'columns' ? 0.5 : 1;
        return {
          upColor: volumeUpColor,
          downColor: volumeDownColor,
          style: volumeBarStyle,
          opacity: volumeBarOpacity,
        };
      }

      function shouldUseVolumeSeries() {
        if (window.RTX5VolumeUtils && typeof window.RTX5VolumeUtils.shouldShowChartVolume === 'function') {
          return window.RTX5VolumeUtils.shouldShowChartVolume(volumeConfig, seriesType);
        }
        return !!(volumeConfig.showTickVolumes || volumeConfig.showRealVolumes)
          && seriesType !== 'area'
          && seriesType !== 'renko';
      }

      function shouldUseMoveBarsPane() {
        return shouldUseVolumeSeries();
      }

      function resolvePrimaryPriceScaleMargins(hasLowerPane) {
        return {
          top: hasLowerPane ? 0.16 : 0.14,
          bottom: hasLowerPane ? 0.24 : 0.12,
        };
      }

      function setPrimaryPriceScaleMargins(hasLowerPane) {
        if (!chart || typeof chart.priceScale !== 'function') return;
        try {
          chart.priceScale('right').applyOptions({
            visible: true,
            entireTextOnly: false,
            minimumWidth: ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH},
            scaleMargins: resolvePrimaryPriceScaleMargins(hasLowerPane),
          });
        } catch (_e) {}
        updateChartPaneBackgroundLayer();
      }

      function syncVolumeSeriesPresentation(skipDataSync) {
        if (!chart) return false;
        resolveActiveVolumePresentation();
        var visible = shouldUseVolumeSeries();
        if (volumeSeries) {
          try {
            volumeSeries.applyOptions({
              visible: visible,
              volumeStyle: volumeBarStyle === 'spikes' ? 'spikes' : 'columns',
              opacity: volumeBarOpacity,
              defaultColor: volumeUpColor,
              color: volumeUpColor,
              lastValueVisible: false,
              priceLineVisible: false,
            });
          } catch (_volOptErr) {}
          try {
            volumeSeries.priceScale().applyOptions({
              visible: false,
              ticksVisible: false,
              borderVisible: false,
              entireTextOnly: false,
              scaleMargins: { top: 0.87, bottom: 0 },
            });
          } catch (_volScaleErr) {}
          if (!skipDataSync) {
            try {
              if (visible && lastRawSeriesData && lastRawSeriesData.length > 0) {
                volumeSeries.setData(mapVolumeSeriesData(lastRawSeriesData));
              } else {
                volumeSeries.setData([]);
              }
            } catch (_volDataErr) {}
          }
        }
        setPrimaryPriceScaleMargins(visible);
        return visible;
      }

      function setChartVolumeConfig(config) {
        var nextShowTick = !!(config && config.showTickVolumes === true);
        var nextShowReal = !!(config && config.showRealVolumes === true);
        volumeConfig = {
          showTickVolumes: nextShowTick,
          showRealVolumes: nextShowReal,
        };
        shouldShowLowerPane = !!(nextShowTick || nextShowReal);
        lastInitShowLowerPane = shouldShowLowerPane;
        if (lastInitHostOptions && typeof lastInitHostOptions === 'object') {
          lastInitHostOptions.volumeConfig = {
            showTickVolumes: nextShowTick,
            showRealVolumes: nextShowReal,
          };
        }
        if (!chart) return false;
        syncVolumeSeriesPresentation();
        scheduleRightPriceScaleFallbackRefresh();
        scheduleOverlayDomRefresh();
        scheduleMarketPriceScaleDomOnly();
        postChartGeometry();
        return true;
      }

      function setVolumePaneVisible(visible) {
        return setChartVolumeConfig({
          showTickVolumes: visible !== false,
          showRealVolumes: false,
        });
      }

      function mapForSeries(data, alreadySanitized) {
        if (!alreadySanitized) {
          data = sanitizeSeriesData(data);
        }
        if (!data || data.length === 0) return [];
        // Line and Area share an identical close-value series shape. Area's
        // difference is only the gradient chosen when the series is created.
        if (seriesType === 'line' || seriesType === 'area') {
          var out = new Array(data.length);
          for (var i = 0; i < data.length; i++) {
            var c = data[i];
            out[i] = { time: c.time, value: typeof c.value === 'number' ? c.value : c.close };
          }
          return out;
        }
        // Renko is already transformed by native. Preserve its fractional
        // synthetic time and OHLC box here; this layer only adapts the common
        // candle/hollow/Renko/bar series shape.
        var arr = new Array(data.length);
        for (var j = 0; j < data.length; j++) {
          var d = data[j];
          arr[j] = {
            time: d.time,
            open: d.open,
            high: d.high,
            low: d.low,
            close: d.close,
          };
        }
        return arr;
      }

      function isFiniteNumber(value) {
        return typeof value === 'number' && isFinite(value);
      }

      var RAW_SERIES_SAME_BUCKET_RANGE_MULTIPLE = 10;
      var RAW_SERIES_SAME_BUCKET_RELATIVE_TOLERANCE = 0.02;

      function getRawSeriesBounds(item) {
        return {
          high: Math.max(item.open, item.high, item.low, item.close),
          low: Math.min(item.open, item.high, item.low, item.close),
        };
      }

      function getRawSeriesReferencePrice(item) {
        return Math.max(Math.abs(item.close), Math.abs(item.open), 1);
      }

      function isPriceCoherentWithRawSeriesDatum(item, price, rangeMultiple, relativeTolerance) {
        if (!isFiniteNumber(price)) {
          return false;
        }

        var bounds = getRawSeriesBounds(item);
        if (price >= bounds.low && price <= bounds.high) {
          return true;
        }

        var range = Math.max(0, bounds.high - bounds.low);
        var distance = price < bounds.low ? bounds.low - price : price - bounds.high;
        var toleratedDistance = Math.max(range * rangeMultiple, getRawSeriesReferencePrice(item) * relativeTolerance);
        return distance <= toleratedDistance;
      }

      function areRawSeriesDataPriceCoherent(left, right, rangeMultiple, relativeTolerance) {
        var leftBounds = getRawSeriesBounds(left);
        var rightBounds = getRawSeriesBounds(right);
        if (leftBounds.low <= rightBounds.high && rightBounds.low <= leftBounds.high) {
          return true;
        }

        return (
          isPriceCoherentWithRawSeriesDatum(left, right.open, rangeMultiple, relativeTolerance) ||
          isPriceCoherentWithRawSeriesDatum(left, right.close, rangeMultiple, relativeTolerance) ||
          isPriceCoherentWithRawSeriesDatum(right, left.open, rangeMultiple, relativeTolerance) ||
          isPriceCoherentWithRawSeriesDatum(right, left.close, rangeMultiple, relativeTolerance)
        );
      }

      function areRawSeriesDataSameBucketCoherent(left, right) {
        return areRawSeriesDataPriceCoherent(
          left,
          right,
          RAW_SERIES_SAME_BUCKET_RANGE_MULTIPLE,
          RAW_SERIES_SAME_BUCKET_RELATIVE_TOLERANCE
        );
      }

      function normalizeRawSeriesDatum(item) {
        if (!item || !isFiniteNumber(item.time) || item.time <= 0) {
          return null;
        }

        // Do not round the time. Several Renko bricks can originate from one
        // source candle and use fractional synthetic seconds to remain ordered.
        var time = item.time;
        var volume = isFiniteNumber(item.volume) && item.volume >= 0 ? item.volume : 0;
        var hasTickVolume = isFiniteNumber(item.tickVolume) && item.tickVolume >= 0;
        var hasRealVolume = isFiniteNumber(item.realVolume) && item.realVolume >= 0;
        var hasClosed = typeof item.closed === 'boolean';
        // Normalize Line/Area to their rendered close value. Preserve any
        // supplied OHLC and volume fields so Line volume spikes and crosshair
        // readouts retain candle direction and tick/real volume values.
        if (seriesType === 'line' || seriesType === 'area') {
          var value = isFiniteNumber(item.value) ? item.value : item.close;
          if (!isFiniteNumber(value)) {
            return null;
          }
          var normalized = {
            time: time,
            value: value,
            open: isFiniteNumber(item.open) ? item.open : value,
            high: isFiniteNumber(item.high) ? item.high : value,
            low: isFiniteNumber(item.low) ? item.low : value,
            close: isFiniteNumber(item.close) ? item.close : value,
            volume: volume,
          };
          if (hasTickVolume) normalized.tickVolume = item.tickVolume;
          if (hasRealVolume) normalized.realVolume = item.realVolume;
          if (hasClosed) normalized.closed = item.closed;
          return normalized;
        }

        var open = item.open;
        var rawHigh = item.high;
        var rawLow = item.low;
        var close = item.close;

        if (
          !isFiniteNumber(open) ||
          !isFiniteNumber(rawHigh) ||
          !isFiniteNumber(rawLow) ||
          !isFiniteNumber(close)
        ) {
          return null;
        }

        if (
          rawHigh < open ||
          rawHigh < close ||
          rawHigh < rawLow ||
          rawLow > open ||
          rawLow > close ||
          rawLow > rawHigh
        ) {
          return null;
        }

        var normalized = {
          time: time,
          open: open,
          high: rawHigh,
          low: rawLow,
          close: close,
          volume: volume,
        };
        if (hasTickVolume) normalized.tickVolume = item.tickVolume;
        if (hasRealVolume) normalized.realVolume = item.realVolume;
        if (hasClosed) normalized.closed = item.closed;
        return normalized;
      }

      function mergeRawSeriesDatum(existing, incoming) {
        if (!existing) {
          return incoming;
        }
        if (!areRawSeriesDataSameBucketCoherent(existing, incoming)) {
          return incoming;
        }
        var close = typeof incoming.close === 'number'
          ? incoming.close
          : (typeof incoming.value === 'number' ? incoming.value : existing.close);
        var incomingClosed = incoming.closed === true;
        var mergedVolume = incomingClosed
          ? (isFiniteNumber(incoming.volume) ? incoming.volume : (isFiniteNumber(existing.volume) ? existing.volume : 0))
          : Math.max(
              isFiniteNumber(existing.volume) ? existing.volume : 0,
              isFiniteNumber(incoming.volume) ? incoming.volume : 0
            );
        // The host candle stream is already canonical. A duplicate timestamp
        // reaching the WebView should not stitch two OHLC regimes into one
        // giant wick; keep the incoming backend/live bar authoritative.
        var merged = {
          time: existing.time,
          open: typeof incoming.open === 'number' ? incoming.open : existing.open,
          high: typeof incoming.high === 'number' ? incoming.high : Math.max(incoming.open, close),
          low: typeof incoming.low === 'number' ? incoming.low : Math.min(incoming.open, close),
          close: close,
          volume: mergedVolume,
        };
        if (isFiniteNumber(existing.tickVolume) || isFiniteNumber(incoming.tickVolume)) {
          merged.tickVolume = incomingClosed
            ? (isFiniteNumber(incoming.tickVolume) ? incoming.tickVolume : existing.tickVolume)
            : Math.max(
                isFiniteNumber(existing.tickVolume) ? existing.tickVolume : 0,
                isFiniteNumber(incoming.tickVolume) ? incoming.tickVolume : 0
              );
        }
        if (isFiniteNumber(existing.realVolume) || isFiniteNumber(incoming.realVolume)) {
          merged.realVolume = incomingClosed
            ? (isFiniteNumber(incoming.realVolume) ? incoming.realVolume : existing.realVolume)
            : Math.max(
                isFiniteNumber(existing.realVolume) ? existing.realVolume : 0,
                isFiniteNumber(incoming.realVolume) ? incoming.realVolume : 0
              );
        }
        if (typeof incoming.closed === 'boolean' || typeof existing.closed === 'boolean') {
          merged.closed = incomingClosed || existing.closed === true;
        }
        // Duplicate-time merges must keep the visible Line/Area value equal to
        // the same accepted close stored in the retained raw data.
        if (seriesType === 'line' || seriesType === 'area') {
          merged.value = close;
        }
        return normalizeRawSeriesDatum(merged);
      }

      function sanitizeSeriesData(data) {
        if (!Array.isArray(data) || data.length === 0) {
          return [];
        }

        // Fast O(N) path when input candles are already strictly ascending (99% of
        // loads from Hermes candleMemoryCache): avoids allocating a 4,500-key string
        // dictionary and O(N log N) sort on every chart load/switch.
        var fastOut = new Array(data.length);
        var fastCount = 0;
        var prevTime = -Infinity;
        var needsMergeSort = false;
        for (var f = 0; f < data.length; f++) {
          var normFast = normalizeRawSeriesDatum(data[f]);
          if (!normFast) continue;
          if (normFast.time <= prevTime) {
            needsMergeSort = true;
            break;
          }
          prevTime = normFast.time;
          fastOut[fastCount++] = normFast;
        }
        if (!needsMergeSort) {
          fastOut.length = fastCount;
          return fastOut;
        }

        // String keys preserve distinct fractional Renko timestamps; converting
        // them to integer candle seconds would collapse valid sibling bricks.
        var byTime = {};
        for (var i = 0; i < data.length; i++) {
          var normalized = normalizeRawSeriesDatum(data[i]);
          if (normalized) {
            var key = String(normalized.time);
            byTime[key] = mergeRawSeriesDatum(byTime[key], normalized);
          }
        }

        return Object.keys(byTime)
          .map(function(key) { return byTime[key]; })
          .sort(function(left, right) { return left.time - right.time; });
      }

      function cloneCachedChartContextSeriesData(data) {
        if (!Array.isArray(data) || data.length === 0) {
          return [];
        }
        // Cap cached background context snapshots to the newest 1,500 bars (>10 viewports)
        // so switching symbols/timeframes does not pin multiple 4,500-bar clones in WebView RAM.
        var startIdx = data.length > 1500 ? data.length - 1500 : 0;
        var len = data.length - startIdx;
        var cloned = new Array(len);
        for (var i = 0; i < len; i++) {
          var item = data[startIdx + i];
          if (!item || typeof item !== 'object') {
            return [];
          }
          cloned[i] = Object.assign({}, item);
        }
        return cloned;
      }

      function touchCachedChartContext(dataContextSig) {
        var existingIndex = cachedChartContextLru.indexOf(dataContextSig);
        if (existingIndex >= 0) {
          cachedChartContextLru.splice(existingIndex, 1);
        }
        cachedChartContextLru.push(dataContextSig);
      }

      function rememberCachedChartContextSnapshot(
        dataContextSig,
        cachedSeriesType,
        rawSeriesData,
        displayDecimals
      ) {
        var contextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var contextSeriesType =
          typeof cachedSeriesType === 'string' ? cachedSeriesType : '';
        var cachedData = cloneCachedChartContextSeriesData(rawSeriesData);
        if (!contextSig || !contextSeriesType || cachedData.length === 0) {
          return false;
        }

        var cachedDisplayDecimals =
          typeof displayDecimals === 'number' &&
          isFinite(displayDecimals) &&
          displayDecimals >= 0
            ? Math.max(0, Math.min(10, Math.round(displayDecimals)))
            : null;
        cachedChartContextSnapshots[contextSig] = {
          dataContextSig: contextSig,
          seriesType: contextSeriesType,
          data: cachedData,
          displayDecimals: cachedDisplayDecimals,
        };
        touchCachedChartContext(contextSig);

        var isAndroidWebView = (function() {
          try {
            var ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
            return /Android/i.test(ua);
          } catch (_androidDetectErr) {
            return false;
          }
        })();
        var effectiveSnapshotCapacity = (typeof isIosWebView !== 'undefined' && isIosWebView)
          ? Math.min(2, CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY)
          : isAndroidWebView
            ? Math.min(4, CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY)
            : CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY;
        while (cachedChartContextLru.length > effectiveSnapshotCapacity) {
          var evictedContextSig = cachedChartContextLru.shift();
          if (evictedContextSig) {
            delete cachedChartContextSnapshots[evictedContextSig];
          }
        }
        return true;
      }

      function readCachedChartContextSnapshot(dataContextSig, requestedSeriesType) {
        var contextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var contextSeriesType =
          typeof requestedSeriesType === 'string' ? requestedSeriesType : '';
        var cached = contextSig ? cachedChartContextSnapshots[contextSig] : null;
        if (
          !cached ||
          cached.seriesType !== contextSeriesType ||
          !Array.isArray(cached.data) ||
          cached.data.length === 0
        ) {
          return null;
        }

        var clonedData = cloneCachedChartContextSeriesData(cached.data);
        if (clonedData.length === 0) {
          return null;
        }
        touchCachedChartContext(contextSig);
        return {
          dataContextSig: contextSig,
          seriesType: cached.seriesType,
          data: clonedData,
          displayDecimals: cached.displayDecimals,
        };
      }

      function updateCachedChartContextSnapshotWithDatum(
        dataContextSig,
        cachedSeriesType,
        datum,
        displayDecimals
      ) {
        var contextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var cached = contextSig ? cachedChartContextSnapshots[contextSig] : null;
        if (
          !cached ||
          cached.seriesType !== cachedSeriesType ||
          !datum ||
          typeof datum !== 'object' ||
          !Array.isArray(cached.data) ||
          cached.data.length === 0
        ) {
          return false;
        }

        var cachedLastIndex = cached.data.length - 1;
        var cachedLast = cached.data[cachedLastIndex];
        if (
          !cachedLast ||
          typeof cachedLast.time !== 'number' ||
          typeof datum.time !== 'number' ||
          datum.time < cachedLast.time
        ) {
          return false;
        }
        var cachedDatum = Object.assign({}, datum);
        if (datum.time === cachedLast.time) {
          cached.data[cachedLastIndex] = cachedDatum;
        } else {
          cached.data.push(cachedDatum);
          if (cached.data.length > 2600) {
            cached.data.splice(0, cached.data.length - 2500);
          }
        }
        if (
          typeof displayDecimals === 'number' &&
          isFinite(displayDecimals) &&
          displayDecimals >= 0
        ) {
          cached.displayDecimals = Math.max(
            0,
            Math.min(10, Math.round(displayDecimals))
          );
        }
        touchCachedChartContext(contextSig);
        return true;
      }

      function upsertRawSeriesDatum(tick) {
        var normalized = normalizeRawSeriesDatum(tick);
        if (!normalized) {
          return null;
        }
        if (!Array.isArray(lastRawSeriesData)) {
          lastRawSeriesData = [];
        }

        var lastIndex = lastRawSeriesData.length - 1;
        if (lastIndex >= 0) {
          var last = lastRawSeriesData[lastIndex];
          if (normalized.time < last.time) {
            return null;
          }
          if (normalized.time === last.time) {
            lastRawSeriesData[lastIndex] = normalized;
            updateCachedChartContextSnapshotWithDatum(
              lastInitDataContextSig,
              seriesType,
              normalized,
              lastDisplayDecimals
            );
            return normalized;
          }
        }

        lastRawSeriesData.push(normalized);
        if (lastRawSeriesData.length > 4500) {
          lastRawSeriesData.splice(0, lastRawSeriesData.length - 4000);
        }
        updateCachedChartContextSnapshotWithDatum(
          lastInitDataContextSig,
          seriesType,
          normalized,
          lastDisplayDecimals
        );
        return normalized;
      }

      function getRawSeriesCandleByTime(time) {
        if (!Array.isArray(lastRawSeriesData) || lastRawSeriesData.length === 0 || !isFiniteNumber(time)) {
          return null;
        }
        // Binary search on ascending candle timestamps.
        var low = 0;
        var high = lastRawSeriesData.length - 1;
        while (low <= high) {
          var mid = (low + high) >> 1;
          var candidate = lastRawSeriesData[mid];
          if (!candidate) return null;
          if (candidate.time === time) return candidate;
          if (candidate.time < time) {
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }
        return null;
      }

      // One volume bar point per candle using active tick/real volume settings.
      // Candles with volume <= 0 emit whitespace { time } so no fake bar renders.
      function makeVolumeBarPoint(bar) {
        var displayVolume =
          window.RTX5VolumeUtils && typeof window.RTX5VolumeUtils.getDisplayVolume === 'function'
            ? window.RTX5VolumeUtils.getDisplayVolume(bar, volumeConfig)
            : (isFiniteNumber(bar && bar.volume) && bar.volume > 0 ? bar.volume : 0);
        if (!isFiniteNumber(displayVolume) || displayVolume <= 0) {
          return { time: bar.time };
        }
        var open = isFiniteNumber(bar.open) ? bar.open : bar.close;
        var close = isFiniteNumber(bar.close) ? bar.close : (isFiniteNumber(bar.value) ? bar.value : open);
        var up = close >= open;
        return {
          time: bar.time,
          value: displayVolume,
          color: up ? volumeUpColor : volumeDownColor,
        };
      }

      function mapVolumeSeriesData(data) {
        if (!data || data.length === 0) return [];
        var out = new Array(data.length);
        for (var i = 0; i < data.length; i++) {
          out[i] = makeVolumeBarPoint(data[i]);
        }
        return out;
      }

      function readChartDataReplacementContext(options) {
        return options && typeof options.dataContextSig === 'string'
          ? options.dataContextSig
          : '';
      }

      function discardPendingChartDataReplacementOutsideContext(dataContextSig) {
        if (!pendingChartDataReplacement) return;
        var requestedContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var pendingContextSig = pendingChartDataReplacement.dataContextSig || '';
        if (
          requestedContextSig &&
          pendingContextSig &&
          pendingContextSig !== requestedContextSig
        ) {
          pendingChartDataReplacement = null;
        }
      }

      function queuePendingChartDataReplacement(data, options) {
        var replacementOptions = options && typeof options === 'object'
          ? Object.assign({}, options)
          : {};
        var replacementContextSig = readChartDataReplacementContext(replacementOptions);
        if (
          replacementContextSig &&
          lastInitDataContextSig &&
          replacementContextSig !== lastInitDataContextSig
        ) {
          return false;
        }
        pendingChartDataReplacement = {
          data: Array.isArray(data) ? data.slice() : [],
          options: replacementOptions,
          dataContextSig: replacementContextSig,
        };
        return true;
      }

      function replayPendingChartDataReplacement(dataContextSig) {
        if (!pendingChartDataReplacement || !series || _pendingInit) {
          return false;
        }
        var expectedContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var pending = pendingChartDataReplacement;
        if (
          pending.dataContextSig &&
          expectedContextSig &&
          pending.dataContextSig !== expectedContextSig
        ) {
          pendingChartDataReplacement = null;
          return false;
        }
        pendingChartDataReplacement = null;
        return updateChartData(pending.data, pending.options) === true;
      }

      function updateChartData(data, options) {
        try {
          if (!series || _pendingInit) {
            var queuedReplacement = queuePendingChartDataReplacement(data, options);
            if (!series && !_pendingInit) {
              // Keep the payload for the recovery init, but also wake the
              // native bridge immediately instead of waiting for its watchdog.
              postError('updateChartData', new Error('series not initialized; replacement queued'));
            }
            // Queued is not the same as synchronously applied. Callers that
            // require a paint certificate must wait for replay + acknowledgement.
            return false;
          }
          var updateOptions = options && typeof options === 'object' ? options : {};
          var preserveVisibleLogicalSpan = updateOptions.preserveVisibleLogicalSpan === true;
          var resetVisibleRange = updateOptions.resetVisibleRange === true;
          var suppressContextOverlayRebuild =
            updateOptions.suppressContextOverlayRebuild === true;
          var paintedDataContextSig =
            typeof updateOptions.dataContextSig === 'string' ? updateOptions.dataContextSig : '';
          var paintToken =
            typeof updateOptions.paintToken === 'string' ? updateOptions.paintToken : '';
          var paintRevision = null;
          if (paintToken) {
            var paintRevisionSeparator = paintToken.lastIndexOf(':');
            var parsedPaintRevision = Number(
              paintRevisionSeparator >= 0
                ? paintToken.slice(paintRevisionSeparator + 1)
                : ''
            );
            if (isFinite(parsedPaintRevision) && parsedPaintRevision > 0) {
              paintRevision = parsedPaintRevision;
            }
          }
          if (
            paintRevision !== null &&
            (
              paintRevision < lastAppliedChartDataPaintRevision ||
              (
                paintRevision === lastAppliedChartDataPaintRevision &&
                lastAppliedChartDataPaintToken &&
                paintToken !== lastAppliedChartDataPaintToken
              )
            )
          ) {
            return false;
          }
          if (
            paintedDataContextSig &&
            lastInitDataContextSig &&
            paintedDataContextSig !== lastInitDataContextSig &&
            paintRevision === null
          ) {
            return false;
          }
          cancelPendingTickFlush();
          pendingTick = null;
          lastAppliedLiveTickRevision = 0;
          var previousRawSeriesData = lastRawSeriesData && lastRawSeriesData.length > 0
            ? lastRawSeriesData.slice()
            : [];
          var previousVisibleLogicalRange = getVisibleLogicalRangeSnapshot();
          var manualRangeBeforeUpdate = isManualVerticalPanRangeLocked()
            ? normalizePriceRange(manualVerticalPanLockedRange)
            : null;
          // Manual vertical ownership is scoped to the current symbol and
          // timeframe. An explicit reset (used for context replacement) must
          // win over an old numeric window or the new series can be painted
          // entirely outside the visible axis.
          var shouldPreserveManualPriceScale =
            !resetVisibleRange && isValidPriceRange(manualRangeBeforeUpdate);
          if (resetVisibleRange) {
            clearManualPriceScaleState();
          }
          // Capture the user-owned numeric window before setData; chart data
          // replacement is allowed to change candles, never this manual range.
          if (paintedDataContextSig) {
            resetAreaDirectionForContext(paintedDataContextSig);
          }
          lastRawSeriesData = sanitizeSeriesData(data);
          try {
            chartDebugLog('[WEBVIEW-CANDLE] updateChartData', {
              count: lastRawSeriesData.length,
              firstTime: lastRawSeriesData[0] ? lastRawSeriesData[0].time : null,
              lastTime: lastRawSeriesData[lastRawSeriesData.length - 1] ? lastRawSeriesData[lastRawSeriesData.length - 1].time : null,
            });
          } catch (_logErr) {}
          var mapped = mapForSeries(lastRawSeriesData, true);
          currentSeriesLength = mapped.length;
          clearMarketPriceLineRefs();
          series.setData(mapped);
          if (paintRevision !== null) {
            lastAppliedChartDataPaintRevision = paintRevision;
            lastAppliedChartDataPaintToken = paintToken;
          }
          candleCountdownSeriesContextSig = paintedDataContextSig;
          if (paintedDataContextSig) {
            lastInitDataContextSig = paintedDataContextSig;
            // Symbol/timeframe switches normally replace data on the retained
            // chart instead of rebuilding it. Record that successful paint as
            // the applied context so a later same-context shell rebuild keeps
            // this context's legitimate manual price window.
            appliedChartDataContextSig = paintedDataContextSig;
          }
          if (mapped.length > 0 && paintedDataContextSig) {
            try {
              rememberCachedChartContextSnapshot(
                paintedDataContextSig,
                seriesType,
                lastRawSeriesData,
                lastDisplayDecimals
              );
            } catch (_contextCacheUpdateError) {}
          }
          if (mapped.length > 0 && paintedDataContextSig && paintToken) {
            // Native keeps this WebView fully transparent until it receives the
            // acknowledgement. Android may defer visual frame callbacks for a
            // transparent hardware WebView, so waiting for one creates a
            // circular wait that is only broken by the 3 s native watchdog.
            // setData() has completed synchronously at this point; acknowledge
            // the applied, non-empty, tokenized series now so cached A -> B -> A
            // revisits can reveal the replacement immediately.
            postChartDataPainted(paintedDataContextSig, paintToken);
          }
          // Area direction is presentation-only. Keep it downstream from the
          // successful data-paint acknowledgement and contain any unexpected
          // failure so style refresh work can never strand native loading.
          try {
            refreshAreaSeriesDirection(true);
          } catch (_areaDirectionRefreshError) {}
          if (window._drawingManager && typeof window._drawingManager.refreshCrosshairData === 'function') {
            try { window._drawingManager.refreshCrosshairData(); } catch (_crosshairRefreshErr) {}
          }
          var didPrependHistory =
            !resetVisibleRange &&
            previousRawSeriesData.length > 0 &&
            lastRawSeriesData.length > 0 &&
            lastRawSeriesData[0] &&
            previousRawSeriesData[0] &&
            typeof lastRawSeriesData[0].time === 'number' &&
            typeof previousRawSeriesData[0].time === 'number' &&
            lastRawSeriesData[0].time < previousRawSeriesData[0].time;
          var didReplaceVisibleSeries =
            !didPrependHistory &&
            (resetVisibleRange || shouldResetViewportForSeriesReplacement(previousRawSeriesData, lastRawSeriesData));
          // Manual price-window ownership survives same-context history
          // replacements. Symbol/timeframe changes arrive with an explicit
          // reset so unrelated price regimes can never remain off-screen.
          var priceScaleReason = didPrependHistory
            ? 'update_data_prepend_history'
            : (didReplaceVisibleSeries ? 'update_data_replace_series' : 'update_data');
          // The first Area paint is intentionally lightweight. When its one
          // bounded history page arrives, expand only an untouched live-edge
          // viewport; a trader-owned pan or zoom keeps the normal prepend
          // restoration path below.
          var expandedAreaRecentViewport =
            !resetVisibleRange &&
            didPrependHistory &&
            shouldExpandAreaRecentViewportAfterPrepend(
              previousRawSeriesData,
              lastRawSeriesData,
              previousVisibleLogicalRange
            );
          if (expandedAreaRecentViewport) {
            applyRecentViewport(mapped.length);
          }
          var restoredPrependedViewport =
            !expandedAreaRecentViewport &&
            !resetVisibleRange &&
            restorePrependedHistoryViewport(
              previousRawSeriesData,
              lastRawSeriesData,
              previousVisibleLogicalRange
            );
          var restoredStableReplacementViewport = false;
          if (
            !restoredPrependedViewport &&
            !resetVisibleRange &&
            preserveVisibleLogicalSpan &&
            didReplaceVisibleSeries &&
            mapped.length > 0
          ) {
            restoredStableReplacementViewport = followLiveRightEdge(previousVisibleLogicalRange, mapped.length);
          }
          if (
            !shouldPreserveManualPriceScale &&
            (previousRawSeriesData.length === 0 || didReplaceVisibleSeries)
          ) {
            if (restoredStableReplacementViewport) {
              resetVisiblePriceScaleForStableReplacement(priceScaleReason);
            } else {
              resetVisiblePriceScaleForFreshSeries(priceScaleReason);
            }
          }
          if (restoredStableReplacementViewport && !shouldPreserveManualPriceScale) {
            healCollapsedPriceScaleRange(priceScaleReason, true);
          }
          if (shouldPreserveManualPriceScale) {
            // setData can disturb the fixed scale — reassert the user's
            // locked price range and reposition trade markers against it.
            applyManualVerticalPanLockedRange();
            scheduleOverlayDomRefresh();
          }
          if (
            !restoredPrependedViewport &&
            !restoredStableReplacementViewport &&
            mapped.length > 0 &&
            (previousRawSeriesData.length === 0 || didReplaceVisibleSeries)
          ) {
            applyRecentViewport(mapped.length);
            if (!shouldPreserveManualPriceScale) {
              scheduleFreshSeriesVerticalCenter(priceScaleReason, true);
            }
          }
          if (!restoredStableReplacementViewport && !shouldPreserveManualPriceScale) {
            schedulePriceScaleHealthCheck(
              priceScaleReason,
              didPrependHistory || didReplaceVisibleSeries,
              didPrependHistory || didReplaceVisibleSeries ? 5 : 1
            );
          }
          scheduleRightPriceScaleFallbackRefresh();
          scheduleRightPriceScaleLayoutRecovery(
            priceScaleReason,
            didPrependHistory || didReplaceVisibleSeries ? RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS : 3
          );
          syncVolumeSeriesPresentation();

          // Rebuild the trade overlay lines right after the new data. Lightweight Charts 5 keeps
          // price lines through setData, so the lines drawn so far are taken off the series first:
          // only forgetting them would leave untracked copies behind (a ghost line that stays
          // after its position closes or its SL/TP moves).
          if (series) {
            for (var staleLineIndex = 0; staleLineIndex < _positionLinesArr.length; staleLineIndex++) {
              try { series.removePriceLine(_positionLinesArr[staleLineIndex]); } catch (_staleLineError) {}
            }
          }
          _positionLinesArr = [];
          // Do not drop the live marker handle here: setData preserves the
          // primitive and dropping only our reference would make it impossible
          // to detach before attaching the next history payload.
          if (!suppressContextOverlayRebuild && _overlayPayload) {
            applyOverlayPayload(_overlayPayload);
          }
          setLivePriceLine(lastLivePrice);
          if (shouldPreserveManualPriceScale) {
            rememberManualVerticalPanRange(manualRangeBeforeUpdate);
            applyManualVerticalPanLockedRange();
            postChartGeometry();
          }
          schedulePeriodSeparatorsUpdate();

          if (mapped.length > 0) {
            lastBarTime = mapped[mapped.length - 1].time;
            frozenCandleCountdownRemainingSeconds = null;
            // A full replacement resets the OHLC accumulator from its final
            // displayed candle/brick; Line and Area remain value-only.
            if (seriesType !== 'line' && seriesType !== 'area') {
              var lastSeed = lastRawSeriesData[lastRawSeriesData.length - 1];
              _liveBar = {
                time: lastSeed.time,
                open: lastSeed.open,
                high: lastSeed.high,
                low: lastSeed.low,
                close: lastSeed.close,
                volume: lastSeed.volume,
                tickVolume: lastSeed.tickVolume,
                realVolume: lastSeed.realVolume,
                closed: lastSeed.closed,
              };
              _liveBarHasObservedRealtimeUpdate = false;
            }
            refreshDirectionPriceLine();
          } else {
            lastBarTime = 0;
            _liveBar = null;
            _liveBarHasObservedRealtimeUpdate = false;
            if (volumeSeries) {
              try { volumeSeries.setData([]); } catch (_volClearErr) {}
            }
          }
          scheduleMarketPriceScaleDomOnly();
          return true;
        } catch (e) {
          postError('updateChartData', e);
          return false;
        }
      }

      function clearChartContextPresentationForActivation() {
        // A cached candle swap happens before native commits the target symbol's
        // overlays and drawings. Remove every old-context decoration first so
        // B's positions, Bid badge, volume bars, or drawings can never flash on A.
        if (volumeSeries) {
          try { volumeSeries.setData([]); } catch (_volContextClearErr) {}
        }
        lastLivePrice = null;
        lastBidPrice = null;
        lastAskPrice = null;
        lastLiveTickWallClockMs = 0;
        frozenCandleCountdownRemainingSeconds = null;
        marketPriceLinesVisible = false;
        pendingHorizontalOverlayApply = false;
        pendingVerticalOverlayApply = false;
        verticalGestureDomWorkPending = false;
        clearMarketPriceLineRefs();

        var emptyOverlayPayload = { priceLines: [], markers: [], tradeHistorySegments: [] };
        _overlayPayload = emptyOverlayPayload;
        _appliedOverlayPayload = emptyOverlayPayload;
        clearOverlayPriceLines();
        clearOverlayMarkers();
        try { refreshOverlayDomLabels(emptyOverlayPayload); } catch (_overlayClearError) {}

        // DrawingToolsManager.setSerializedDrawings is the non-publishing
        // replacement path. Publishing clear APIs could send an empty history
        // back to native and incorrectly erase the target symbol bucket.
        if (
          window._drawingManager &&
          typeof window._drawingManager.setSerializedDrawings === 'function'
        ) {
          try {
            window._drawingManager.setSerializedDrawings([]);
          } catch (_drawingContextClearError) {}
        }
      }

      // The account and symbol part of a context key ("account:symbol:timeframe"). The timeframe
      // is always the last part, so everything before the last ':' names the account and symbol.
      function chartContextSymbolScope(dataContextSig) {
        var contextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        var separator = contextSig.lastIndexOf(':');
        return separator > 0 ? contextSig.slice(0, separator) : '';
      }

      // Cached timeframe change on the same account and symbol (for example M1 to M5). Positions,
      // pending orders, SL/TP lines and the live price are prices, true on every timeframe, so
      // they stay on screen through the swap instead of blinking off until native sends them
      // again: updateChartData draws the kept lines again right after setData. Only what is tied
      // to bar times (trade markers and trade-history arrows) and the drawings (native filters
      // them per timeframe) are removed; native sends the new timeframe's set after the switch.
      function clearChartTimeframePresentationForActivation() {
        // Immediately clear stale volume bars before switching timeframes so old
        // timeframe volume never flashes on the incoming chart.
        if (typeof volumeSeries !== 'undefined' && volumeSeries) {
          try { volumeSeries.setData([]); } catch (_volTfClearErr) {}
        }
        frozenCandleCountdownRemainingSeconds = null;
        pendingHorizontalOverlayApply = false;
        pendingVerticalOverlayApply = false;
        verticalGestureDomWorkPending = false;
        var keptPriceLines =
          _overlayPayload && Array.isArray(_overlayPayload.priceLines)
            ? _overlayPayload.priceLines
            : [];
        var clearedTimeframePayload = { priceLines: keptPriceLines, markers: [], tradeHistorySegments: [] };
        _overlayPayload = clearedTimeframePayload;
        if (typeof _appliedOverlayPayload !== 'undefined') {
          _appliedOverlayPayload = clearedTimeframePayload;
        }
        if (typeof _lastAppliedOverlayNativeSignature !== 'undefined') {
          _lastAppliedOverlayNativeSignature = '';
        }
        clearOverlayMarkers();
        if (typeof requestTradeHistoryCanvasRedraw === 'function') {
          requestTradeHistoryCanvasRedraw();
        }
        if (
          window._drawingManager &&
          typeof window._drawingManager.setSerializedDrawings === 'function'
        ) {
          try {
            window._drawingManager.setSerializedDrawings([]);
          } catch (_drawingTimeframeClearError) {}
        }
      }

      // Warm symbol switch: remove the old symbol's overlays, apply the target
      // symbol's cached candles and price precision, then report success only
      // after setData succeeds. Native changes the selected symbol after this reply.
      function activateCachedChartContext(
        dataContextSig,
        paintToken,
        displayDecimals,
        requestId,
        preparedData
      ) {
        var requestedDataContextSig =
          typeof dataContextSig === 'string' ? dataContextSig : '';
        var requestedPaintToken = typeof paintToken === 'string' ? paintToken : '';
        try {
          if (
            !requestedDataContextSig ||
            !requestedPaintToken ||
            !series ||
            _pendingInit
          ) {
            postChartContextActivated(
              requestId,
              requestedDataContextSig,
              requestedPaintToken,
              false
            );
            return false;
          }

          // Native may prepare an exact timeframe's REST history while the
          // confirmed chart stays visible. Use the same guarded activation
          // transaction for its first visit as for a warm revisit.
          if (Array.isArray(preparedData) && preparedData.length > 0) {
            rememberCachedChartContextSnapshot(
              requestedDataContextSig, seriesType, preparedData, displayDecimals
            );
          }
          var cachedSnapshot = readCachedChartContextSnapshot(
            requestedDataContextSig,
            seriesType
          );
          if (!cachedSnapshot || cachedSnapshot.data.length === 0) {
            postChartContextActivated(
              requestId,
              requestedDataContextSig,
              requestedPaintToken,
              false
            );
            return false;
          }

          // Precision is part of the cached symbol snapshot. The caller's value
          // may still describe B while this command activates A, so use it only
          // for a legacy/future entry that has no cached precision.
          var cachedDisplayDecimals = cachedSnapshot.displayDecimals;
          var requestedDisplayDecimals =
            typeof displayDecimals === 'number' &&
            isFinite(displayDecimals) &&
            displayDecimals >= 0
              ? displayDecimals
              : lastDisplayDecimals;
          var targetDisplayDecimals =
            typeof cachedDisplayDecimals === 'number' &&
            isFinite(cachedDisplayDecimals) &&
            cachedDisplayDecimals >= 0
              ? cachedDisplayDecimals
              : requestedDisplayDecimals;

          // Only the timeframe changes (same account and symbol): keep the price lines on screen.
          // Any other switch first removes every decoration of the outgoing context.
          var requestedSymbolScope = chartContextSymbolScope(requestedDataContextSig);
          var keepSymbolPresentation =
            requestedSymbolScope !== '' &&
            requestedSymbolScope === chartContextSymbolScope(lastInitDataContextSig);
          if (keepSymbolPresentation) {
            clearChartTimeframePresentationForActivation();
          } else {
            clearChartContextPresentationForActivation();
          }
          setDisplayDecimals(targetDisplayDecimals);
          var didApplyCachedSnapshot = updateChartData(cachedSnapshot.data, {
            preserveVisibleLogicalSpan: false,
            resetVisibleRange: true,
            // A timeframe-only switch draws its kept price lines again right after setData.
            suppressContextOverlayRebuild: !keepSymbolPresentation,
            dataContextSig: requestedDataContextSig,
            paintToken: requestedPaintToken,
          });
          if (didApplyCachedSnapshot !== true) {
            postChartContextActivated(
              requestId,
              requestedDataContextSig,
              requestedPaintToken,
              false
            );
            return false;
          }

          postChartContextActivated(
            requestId,
            requestedDataContextSig,
            requestedPaintToken,
            true
          );
          return true;
        } catch (_cachedContextActivationError) {
          postChartContextActivated(
            requestId,
            requestedDataContextSig,
            requestedPaintToken,
            false
          );
          return false;
        }
      }

      // Background timeframe preload: store a prepared context in the snapshot
      // cache WITHOUT showing it, so a later switch to it is a plain cache hit
      // in activateCachedChartContext. The context on screen is never written
      // here: its own snapshot follows the live chart after every paint.
      function cacheChartContextSnapshot(dataContextSig, displayDecimals, preparedData) {
        try {
          var contextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
          if (
            !contextSig ||
            contextSig === lastInitDataContextSig ||
            !series ||
            _pendingInit ||
            !Array.isArray(preparedData) ||
            preparedData.length === 0
          ) {
            return false;
          }
          return rememberCachedChartContextSnapshot(
            contextSig, seriesType, preparedData, displayDecimals
          );
        } catch (_contextPreloadError) {
          return false;
        }
      }

      // Backend OHLC patch state mirrored inside the WebView.
      var _liveBar = null; // { time, open, high, low, close }
      var _liveBarHasObservedRealtimeUpdate = false;

      function applyTickUpdate(tick) {
        if (!series || !tick || typeof tick.time !== 'number') return false;
        if (tick.time < lastBarTime) {
          try {
            chartDebugLog('[WEBVIEW-CANDLE] applyTickUpdate_rejected', {
              reason: 'stale_tick',
              tickTime: tick.time,
              lastBarTime: lastBarTime,
            });
          } catch (_logErr) {}
          return false;
        }
        var previousSeriesLength = currentSeriesLength;
        var previousVisibleRange = getVisibleLogicalRangeSnapshot();
        var normalizedTick = upsertRawSeriesDatum(tick);
        if (!normalizedTick) {
          try {
            chartDebugLog('[WEBVIEW-CANDLE] applyTickUpdate_rejected', {
              reason: 'invalid_or_old_tick',
              tickTime: tick.time,
              lastBarTime: lastBarTime,
            });
          } catch (_logErr) {}
          return false;
        }
        var appendedNewBar = currentSeriesLength === 0 || normalizedTick.time > lastBarTime;
        var shouldFollowLiveEdge = appendedNewBar && shouldFollowLiveRightEdge(previousVisibleRange, previousSeriesLength);
        // The host has already transformed Renko into displayed OHLC bricks.
        // This path updates one final brick; multi-brick path changes arrive via
        // updateChartData/setData so the complete synthetic sequence is replaced.
        var bar;
        if (seriesType === 'line' || seriesType === 'area') {
          bar = { time: normalizedTick.time, value: typeof normalizedTick.value === 'number' ? normalizedTick.value : normalizedTick.close };
        } else {
          bar = {
            time: normalizedTick.time,
            open: normalizedTick.open,
            high: normalizedTick.high,
            low: normalizedTick.low,
            close: normalizedTick.close,
          };
        }
        // Sync internal accumulator with full OHLCV from host
        _liveBar = {
          time: normalizedTick.time,
          open: normalizedTick.open,
          high: normalizedTick.high,
          low: normalizedTick.low,
          close: normalizedTick.close,
          volume: normalizedTick.volume,
          tickVolume: normalizedTick.tickVolume,
          realVolume: normalizedTick.realVolume,
          closed: normalizedTick.closed,
        };
        _liveBarHasObservedRealtimeUpdate = true;
        lastLiveTickWallClockMs = Date.now();
        candleCountdownLiveDataActive = true;
        frozenCandleCountdownRemainingSeconds = null;
        if (candleCountdownActive && candleCountdownTimeframe && candleCountdownTimer === null) {
          scheduleNextCandleCountdownTick();
        }
        try {
          chartDebugLog('[WEBVIEW-CANDLE] applyTickUpdate', {
            time: normalizedTick.time,
            appended: appendedNewBar,
            count: lastRawSeriesData.length,
          });
        } catch (_logErr) {}
        series.update(bar);
        // New bars can shift the time scale even with touch scrolling disabled.
        keepTradeLineDragTimeScaleLocked(false);
        refreshAreaSeriesDirection(false);
        if (window._drawingManager && typeof window._drawingManager.refreshCrosshairData === 'function') {
          try { window._drawingManager.refreshCrosshairData(); } catch (_crosshairRefreshErr) {}
        }
        var isChartMotionActive =
          isHorizontalScrollMotionActive() ||
          chartScaleGestureActive ||
          verticalPricePanGestureActive;
        if (!isChartMotionActive) {
          schedulePriceScaleHealthCheck('tick_update', false);
        }
        currentSeriesLength = lastRawSeriesData.length;
        if (!isChartMotionActive) {
          schedulePeriodSeparatorsUpdate();
        }
        if (shouldFollowLiveEdge) {
          followLiveRightEdge(previousVisibleRange, currentSeriesLength);
        }
        if (normalizedTick.time >= lastBarTime) {
          lastBarTime = normalizedTick.time;
        }
        scheduleMarketPriceScaleDomOnly();
        // Incrementally update live volume bar for candlestick, hollow, bar, and line charts.
        if (volumeSeries && shouldUseVolumeSeries()) {
          try { volumeSeries.update(makeVolumeBarPoint(normalizedTick)); } catch (_volTickErr) {}
        }
        refreshBidPriceLineColor();
        refreshDirectionPriceLine();
        if (!isChartMotionActive) {
          refreshOverlayDomLabelsWhenIdle(_overlayPayload);
        }
        return true;
      }

      function cancelPendingTickFlush() {
        if (tickFlushHandle) {
          try { cancelAnimationFrame(tickFlushHandle); } catch (_) {}
          tickFlushHandle = 0;
        }
        if (tickFlushFallbackHandle) {
          try { clearTimeout(tickFlushFallbackHandle); } catch (_) {}
          tickFlushFallbackHandle = 0;
        }
      }

      function schedulePendingTickFlush() {
        if (tickFlushHandle || tickFlushFallbackHandle) return;
        // Android WebView can postpone or drop a requested animation frame
        // during tab/background transitions. Keep rAF as the fast paint path,
        // but guarantee that the newest coalesced candle+Bid transaction cannot
        // leave a non-zero handle blocking every later quote indefinitely.
        tickFlushFallbackHandle = setTimeout(
          flushPendingTick,
          LIVE_TICK_FLUSH_FALLBACK_MS
        );
        try {
          tickFlushHandle = requestAnimationFrame(flushPendingTick);
        } catch (_) {
          tickFlushHandle = 0;
        }
      }

      function flushPendingTick() {
        try {
          // Whichever scheduler won cancels the other. A callback that was
          // already queued may still run, but pendingTick will then be empty.
          cancelPendingTickFlush();
          var pending = pendingTick;
          pendingTick = null;
          if (!pending) return;
          var tick = pending.tick || pending;
          var revision = typeof pending.revision === 'number' && isFinite(pending.revision)
            ? pending.revision
            : null;
          var pendingDataContextSig =
            typeof pending.dataContextSig === 'string' ? pending.dataContextSig : '';
          if (
            pendingDataContextSig &&
            pendingDataContextSig !== lastInitDataContextSig
          ) return;
          if (revision !== null && revision <= lastAppliedLiveTickRevision) return;
          // FIX (Atomic Tick & Live Price Sync):
          // Update lastLivePrice before applyTickUpdate(tick) runs series.update(bar).
          // That way Lightweight Charts' synchronous autoscale callback immediately sees the
          // newest live price and does not compute a mismatched intermediate range.
          var preSyncedLivePrice = normalizeMarketPriceLinePrice(pending.livePrice);
          if (preSyncedLivePrice !== null) {
            lastLivePrice = preSyncedLivePrice;
            lastBidPrice = preSyncedLivePrice;
          }
          if (typeof pending.liveAsk === 'number' && isFinite(pending.liveAsk) && pending.liveAsk > 0) {
            lastAskPrice = pending.liveAsk;
          }
          var applied = false;
          var tickApplyError = null;
          try {
            applied = applyTickUpdate(tick);
          } catch (applyError) {
            tickApplyError = applyError;
          }
          var synchronizedLivePriceLine = false;
          if (applied && pending.syncLivePriceLine === true) {
            synchronizedLivePriceLine = setLivePriceLine(
              pending.showLivePriceLine === true ? pending.livePrice : null
            ) === true;
          }
          // This revision is atomic: a rejected/stale candle must not advance
          // its marker independently. The accepted candle close/value and the
          // existing single Bid line always represent one live generation.
          if (revision !== null && applied && synchronizedLivePriceLine) {
            lastAppliedLiveTickRevision = revision;
          } else if (revision !== null && applied && pending.syncLivePriceLine === true) {
            var lineRetryCount = typeof pending.lineRetryCount === 'number'
              ? pending.lineRetryCount
              : 0;
            if (lineRetryCount < LIVE_TICK_LINE_RETRY_LIMIT) {
              pending.lineRetryCount = lineRetryCount + 1;
              if (
                !pendingTick ||
                typeof pendingTick.revision !== 'number' ||
                pendingTick.revision <= revision
              ) {
                pendingTick = pending;
                schedulePendingTickFlush();
              }
            }
          }
          if (tickApplyError) {
            throw tickApplyError;
          }
        } catch (e) {
          if (typeof e.message === 'string' && e.message.indexOf('Cannot update oldest data') >= 0) {
            return; // benign race
          }
          postError('flushPendingTick', e);
        }
      }

      function updateTick(tick) {
        if (!tick || typeof tick.time !== 'number') return;
        try {
          chartDebugLog('[WEBVIEW-CANDLE] updateTick_queued', { time: tick.time });
        } catch (_logErr) {}
        pendingTick = { tick: tick };
        schedulePendingTickFlush();
      }

      /**
       * IMPORTANT — DO NOT SEPARATE OR BYPASS THIS ATOMIC WEBVIEW TRANSACTION.
       * Native has already placed the latest backend Bid into the forming
       * candle's close. This function deliberately reads the ONE live Bid line
       * from that accepted candle, then queues the candle and line together.
       * As the backend Bid rises or falls, both must move up or down in the same
       * rendered revision. Updating either one through a separate path can make
       * the line freeze or display a price that does not match the live candle.
       */
      function updateLiveTick(update) {
        if (!update || !update.candle || typeof update.candle.time !== 'number') return;
        var updateDataContextSig =
          typeof update.dataContextSig === 'string' ? update.dataContextSig : '';
        if (!updateDataContextSig || updateDataContextSig !== lastInitDataContextSig) return;
        var revision = Number(update.revision);
        if (!isFinite(revision) || revision <= lastAppliedLiveTickRevision) return;
        // Close-only series expose their accepted live price as value; all
        // OHLC types, including transformed Renko, expose it as close.
        var acceptedCandlePrice = seriesType === 'line' || seriesType === 'area'
          ? Number(update.candle.value)
          : Number(update.candle.close);
        if (!isFinite(acceptedCandlePrice) || acceptedCandlePrice <= 0) return;
        if (
          pendingTick &&
          typeof pendingTick.revision === 'number' &&
          pendingTick.revision >= revision
        ) {
          return;
        }
        var incomingLiveAsk =
          typeof update.liveAsk === 'number' && isFinite(update.liveAsk) && update.liveAsk > 0
            ? update.liveAsk
            : null;
        if (incomingLiveAsk !== null) {
          lastAskPrice = incomingLiveAsk;
        }
        pendingTick = {
          tick: update.candle,
          livePrice: acceptedCandlePrice,
          liveAsk: incomingLiveAsk,
          showLivePriceLine: update.showLivePriceLine === true,
          syncLivePriceLine: true,
          dataContextSig: updateDataContextSig,
          revision: revision,
          lineRetryCount: 0,
        };
        lastLiveTickWallClockMs = Date.now();
        candleCountdownLiveDataActive = true;
        frozenCandleCountdownRemainingSeconds = null;
        if (candleCountdownActive && candleCountdownTimeframe && candleCountdownTimer === null) {
          scheduleNextCandleCountdownTick();
        }
        if (!document.hidden) {
          schedulePendingTickFlush();
        }
      }

      // Area owns one performance color across its stroke, live guide, and
      // right-axis badge. Other chart types retain the forming-candle color.
      function pickLivePriceColor() {
        if (seriesType === 'area') {
          var areaDirection = lastAreaDirection === 'up' || lastAreaDirection === 'down'
            ? lastAreaDirection
            : resolveAreaSeriesDirection(lastRawSeriesData);
          return pickAreaSeriesColor(areaDirection);
        }
        if (!_liveBar || typeof _liveBar.close !== 'number' || typeof _liveBar.open !== 'number') {
          return barUpColor;
        }
        return _liveBar.close >= _liveBar.open ? barUpColor : barDownColor;
      }

      // Create the dedicated direction-coloured price line at the live close
      // if it doesn't exist yet. Safe to call repeatedly — no-ops once the
      // instance is bound.
      function ensureDirectionPriceLine() {
        try {
          if (!directionPriceLineVisible) return;
          if (marketPriceLinesVisible) return;
          if (directionPriceLine || !series) return;
          if (!_liveBar || typeof _liveBar.close !== 'number') return;
          directionPriceLine = series.createPriceLine({
            price: _liveBar.close,
            color: pickLivePriceColor(),
            lineWidth: 1,
            lineStyle: LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Solid : 0,
            axisLabelVisible: false,
          });
        } catch (_e) {
          directionPriceLine = null;
        }
      }

      // Re-price and re-tint the direction line on every tick. Only calls
      // applyOptions on the price-line instance we own — never on the main
      // series — so it can't trigger a history redraw. If applyOptions
      // fails (e.g. the series was torn down underneath) we null the ref
      // so the next tick recreates a fresh instance on the live series.
      function refreshDirectionPriceLine() {
        if (!_liveBar || typeof _liveBar.close !== 'number') return;
        if (!directionPriceLineVisible || marketPriceLinesVisible) {
          if (directionPriceLine && series) {
            try { series.removePriceLine(directionPriceLine); } catch (_e) {}
            directionPriceLine = null;
          }
          return;
        }
        if (!directionPriceLine) {
          ensureDirectionPriceLine();
          return;
        }
        var color = pickLivePriceColor();
        try {
          directionPriceLine.applyOptions({ price: _liveBar.close, color: color });
        } catch (_e) {
          directionPriceLine = null;
        }
      }

      function setLastPriceLineVisible(visible) {
        directionPriceLineVisible = visible !== false;
        refreshDirectionPriceLine();
      }

      // Current move magnitude for the active bar (|close − open|). This is
      // the y-value the move-bars pane plots, and where its direction line
      // should sit.
      function pickLiveMoveValue() {
        if (!_liveBar || typeof _liveBar.close !== 'number' || typeof _liveBar.open !== 'number') {
          return 0;
        }
        return Math.abs(_liveBar.close - _liveBar.open);
      }

      function pickLiveSignedMoveValue() {
        if (!_liveBar || typeof _liveBar.close !== 'number' || typeof _liveBar.open !== 'number') {
          return 0;
        }
        return _liveBar.close - _liveBar.open;
      }

      function makeMoveDirectionPriceLineOptions() {
        var color = pickLivePriceColor();
        return {
          price: pickLiveMoveValue(),
          color: color,
          lineWidth: 1,
          lineStyle: LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Solid : 0,
          axisLabelVisible: false,
          title: '',
        };
      }

      // Volume uses its own hidden Y-axis with NO horizontal price line and NO
      // right-side axis value badge.
      function ensureMoveDirectionPriceLine() {
        moveDirectionPriceLine = null;
      }

      function refreshMoveDirectionPriceLine() {
        moveDirectionPriceLine = null;
      }

      function trackMarketPriceLine(line) {
        if (line && marketPriceLineRefs.indexOf(line) === -1) {
          marketPriceLineRefs.push(line);
        }
        return line;
      }

      function forgetMarketPriceLine(line) {
... [truncated for diff preview]