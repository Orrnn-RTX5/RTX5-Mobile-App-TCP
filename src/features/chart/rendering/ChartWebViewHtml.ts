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

// Cross-platform memory-pressure bus so the compatibility `CH_HTML` getter can
// release its cached string on backgrounding / memory warnings.
import { registerMemoryPressureListener } from "../../../utils/memoryPressure";

let cachedChartWebViewHtml: string | null = null;

export type BuildChartWebViewHtmlOptions = {
  deferDrawingTools?: boolean;
  conserveMemory?: boolean;
};

/**
 * Builds the full HTML page for the chart WebView on demand so callers can
 * construct the document without pinning a second permanent copy in Hermes RAM.
 * See the file header for a map of the page.
 */
export function buildChartWebViewHtml(options?: BuildChartWebViewHtmlOptions): string {
  const deferDrawingTools = options?.deferDrawingTools === true;
  const conserveMemory = options?.conserveMemory === true;
  return `
<!DOCTYPE html>
<html>
<head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
    <meta name="color-scheme" content="light dark">
    <script>(function(){try{if(typeof window.queueMicrotask!=='function'){window.queueMicrotask=function(fn){Promise.resolve().then(fn);};}}catch(_qmErr){}try{if(typeof String.prototype.padStart!=='function'){String.prototype.padStart=function(len,pad){var s=String(this);len=len>>0;if(s.length>=len)return s;pad=String(typeof pad!=='undefined'?pad:' ');if(!pad)return s;var needed=len-s.length;while(pad.length<needed){pad+=pad;}return pad.slice(0,needed)+s;};}}catch(_psErr){}try{window.__rtx5ConserveChartMemory=${conserveMemory ? 'true' : 'false'};var d=window.devicePixelRatio;var realDpr=(typeof d==='number'&&isFinite(d)&&d>0)?d:1;window.__rtx5RealDpr=realDpr;var hairlineScale=Math.max(0.5,Math.min(1,1/realDpr));var dottedScale=Math.max(0.5,Math.min(1,0.5+0.5*hairlineScale));if(document.documentElement){if(document.documentElement.style&&typeof document.documentElement.style.setProperty==='function'){document.documentElement.style.setProperty('--rtx5-hairline-scale',hairlineScale.toFixed(4));document.documentElement.style.setProperty('--rtx5-dotted-hairline-scale',dottedScale.toFixed(4));}if(realDpr<2){document.documentElement.className=(document.documentElement.className?document.documentElement.className+' ':'')+'rtx5-low-dpr';}}var MAX_CANVAS_BACKING_PIXELS=2400000;var CONSERVE_MAX_CANVAS_BACKING_PIXELS=700000;var computeEffectiveDpr=function(){var vw=Math.max(1,(window.innerWidth||0)||(document.documentElement&&document.documentElement.clientWidth)||390);var vh=Math.max(1,(window.innerHeight||0)||(document.documentElement&&document.documentElement.clientHeight)||720);var conserving=window.__rtx5ConserveChartMemory===true;var pixelCap=conserving?CONSERVE_MAX_CANVAS_BACKING_PIXELS:MAX_CANVAS_BACKING_PIXELS;var maxDpr=conserving?Math.min(realDpr,1.5):realDpr;var rawEff=Math.max(1,Math.min(maxDpr,Math.sqrt(pixelCap/Math.max(1,vw*vh))));return Math.round(rawEff*4)/4;};Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:computeEffectiveDpr});}catch(_dprErr){}try{var blockIosPageZoom=function(e){if(e&&typeof e.preventDefault==='function')e.preventDefault();};document.addEventListener('gesturestart',blockIosPageZoom,{passive:false});document.addEventListener('gesturechange',blockIosPageZoom,{passive:false});}catch(_gErr){}})();</script>
    <script>${VALUE_BASED_PRICE_WEBVIEW_JS}</script>
    <script>${LIGHTWEIGHT_CHARTS_JS}</script>
    <script>${RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS}</script>
    <script>${RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS}</script>

    ${deferDrawingTools ? '' : `<script>${ENHANCED_DRAWING_TOOLS_JS}</script>`}
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; position: relative; font-family: -apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
      #chart { width: 100%; height: 100%; position: relative; z-index: 1; background: transparent; touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
      #chart canvas { touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
      #chart .tv-lightweight-charts, #chart table, #chart td { touch-action: none; }
      [data-trade-stop-drag-key] { touch-action: none; user-select: none; -webkit-user-select: none; cursor: ns-resize; }
      [data-trade-stop-drag-key]::before { content: ''; position: absolute; top: -12px; right: 0; bottom: -12px; left: 0; }
      [data-pending-order] { touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; }
      [data-pending-order]::before { content: ''; position: absolute; top: -12px; right: -6px; bottom: -12px; left: -6px; }
      [data-rtx5-line-cancel] { touch-action: manipulation; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; }
      [data-rtx5-line-cancel]::before { content: ''; position: absolute; top: -12px; right: -4px; bottom: -12px; left: -4px; }
      .rtx5-anchored-trade-line[data-rtx5-line-style="solid"] {
        border-top-width: 0px !important;
        border-top-color: transparent !important;
        box-sizing: content-box !important;
        height: 1.2px !important;
        background-image: none !important;
        transform-origin: center left !important;
        transform: none !important;
      }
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
        transform: scaleY(var(--rtx5-hairline-scale, 0.55)) !important;
      }
      .rtx5-anchored-trade-line[data-rtx5-open-position="true"][data-rtx5-line-style="dashed"] {
        height: 1px !important;
        background-size: 10px 1px !important;
        transform-origin: top left !important;
        transform: scaleY(0.55) !important;
        transform: scaleY(var(--rtx5-hairline-scale, 0.55)) !important;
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
        transform: scaleY(var(--rtx5-dotted-hairline-scale, 0.85)) !important;
      }
      html.rtx5-low-dpr .rtx5-anchored-trade-line[data-rtx5-line-style="dashed"],
      html.rtx5-low-dpr .rtx5-anchored-trade-line[data-rtx5-open-position="true"][data-rtx5-line-style="dashed"],
      html.rtx5-low-dpr .rtx5-anchored-trade-line[data-rtx5-line-style="dotted"] {
        transform: scaleY(var(--rtx5-hairline-scale, 1)) !important;
      }
      .rtx5-overlay-trade-label {
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeSpeed;
      }
      .rtx5-overlay-trade-label[data-rtx5-open-label="true"] > span {
        text-shadow:
          1px 0 0 var(--rtx5-open-label-halo, #FFFFFF),
          -1px 0 0 var(--rtx5-open-label-halo, #FFFFFF),
          0 1px 0 var(--rtx5-open-label-halo, #FFFFFF),
          0 -1px 0 var(--rtx5-open-label-halo, #FFFFFF),
          0 0 2px var(--rtx5-open-label-halo, #FFFFFF);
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
      // -----------------------------------------------------------------
      //   Minimal, fresh candle pipeline
      //
      //   Contract with the React Native host:
      //     - host calls initChart(opts, chartType, candles, displayDecimals)
      //         once per (symbol, timeframe, type) change
      //     - host calls updateChartData(candles) whenever the canonical
      //         history+live candle array changes
      //     - host may still call updateTick(candle) for narrow live patches,
      //         but the chart no longer depends on a second websocket delta
      //         bridge to stay in sync
      //     - host calls setLivePriceLine(price) for the single live Bid line
      //
      //   Native candlesticks use the RTX5 custom series so wick/body
      //   geometry stays centered and stable on mobile WebView pixel grids.
      //   Line and OHLC bars still use the standard lightweight-charts
      //   series implementations. Pre-existing gaps in the data stay visible.
      // -----------------------------------------------------------------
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
      // Same idea on the move-bars pane -- horizontal line at the live bar's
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
      var isAndroidWebView = (function() {
        try {
          var ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
          return /Android/i.test(ua);
        } catch (_androidDetectErr) {
          return false;
        }
      })();
      var _pendingResizeOnResume = false;
      var _collapsedChartWidth = 0;
      var _collapsedChartHeight = 0;
      var _collapsedVisibleLogicalRange = null;
      var _chartCollapsedForHiddenAndroid = false;
      var lastAppliedChartWidth = 0;
      var lastAppliedChartHeight = 0;
      var lastAppliedChartDpr = 0;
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
      var appliedChartDataDisplayDecimals = null;
      var appliedInitSignature = '';
      var appliedInitConfigSig = '';
      var appliedInitChartType = '';
      var appliedInitDisplayDecimals = null;
      var appliedInitShowLowerPane = null;
      var _cachedChartEl = null;
      function getChartEl() {
        if (_cachedChartEl && _cachedChartEl.isConnected !== false) {
          return _cachedChartEl;
        }
        _cachedChartEl = document.getElementById('chart');
        return _cachedChartEl;
      }
      var previousDisplayDecimalsBeforeChange = null;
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
      var tapCandidate = null;
      var suppressChartTapUntil = 0;
      var lastPriceLineDirection = null; // 'up' | 'down' -- last colour applied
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
      var CHART_TOUCH_STATE_ACTIVE_JSON = '{"type":"CHART_TOUCH_STATE","active":true}';
      var CHART_TOUCH_STATE_IDLE_JSON = '{"type":"CHART_TOUCH_STATE","active":false}';
      var lastPostedChartGeometrySig = '';
      var _backgroundHiddenTrimDone = false;
      var lastRealPointerEventAt = 0;
      var isChartPointerLockStrandedHook = null;
      var OVERLAY_LABEL_LINE_HEIGHT = 14;
      var OVERLAY_LABEL_HEIGHT = 18;
      var OVERLAY_LABEL_GAP = 4;
      var OVERLAY_LABEL_LINE_GAP = 2;
      var OVERLAY_POSITION_BOX_HEIGHT = 18;
      var OVERLAY_ANCHORED_LABEL_LEFT = 6;
      var OVERLAY_ANCHORED_LABEL_LANE_WIDTH = 260;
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
      var RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MIN_MS = 120;
      var PRICE_SCALE_HEALTH_CHECK_MIN_MS = 100;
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
        var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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

      function getCachedHostViewportWidth(fallbackEl) {
        if (typeof lastHostViewportSize !== 'undefined' && lastHostViewportSize && lastHostViewportSize.width > 0) {
          return lastHostViewportSize.width;
        }
        return fallbackEl && fallbackEl.clientWidth ? fallbackEl.clientWidth : 0;
      }

      function getCachedHostViewportHeight(fallbackEl) {
        if (typeof lastHostViewportSize !== 'undefined' && lastHostViewportSize && lastHostViewportSize.height > 0) {
          return lastHostViewportSize.height;
        }
        return fallbackEl && fallbackEl.clientHeight ? fallbackEl.clientHeight : 0;
      }

      function resolveChartElementSize() {
        var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
        var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
        try {
          rightPriceScaleFallbackLayer._rtx5Display = 'none';
          rightPriceScaleFallbackLayer.style.display = 'none';
        } catch (_styleErr) {}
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
        var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
        // Prefer the COORDINATE range -- it is the exact inverse of the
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

      // Snap an exact "ideal" step to the NEAREST nice step (1/2/2.5/5/10 x10^n),
      // measuring distance in log space. The nice fractions jump by up to x2, so
      // "pick the coarsest step >= ideal" (the old approach) lands the label gap
      // anywhere from ~0.6x to ~2x the target depending on where a symbol's price
      // span happens to fall between two steps -- cramped for some symbols, sparse
      // for others. Nearest-in-log instead keeps the rendered gap within ~x1.41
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
        var hasSeriesData = Boolean(lastRawSeriesData && lastRawSeriesData.length > 0);
        var bootstrapLivePrice = !hasSeriesData ? (typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0 ? lastLivePrice : (typeof lastBidPrice === 'number' && isFinite(lastBidPrice) && lastBidPrice > 0 ? lastBidPrice : null)) : null;
        if (!series || (!hasSeriesData && bootstrapLivePrice === null)) {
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
        var range;
        if (!hasSeriesData && bootstrapLivePrice !== null) {
          var bootstrapDecimals = resolveRightPriceScaleFallbackDecimals();
          var bootstrapMinPad = Math.pow(10, -Math.max(2, Math.min(8, bootstrapDecimals))) * 10;
          var bootstrapPad = Math.max(Math.abs(bootstrapLivePrice) * 0.0005, bootstrapMinPad, 0.01);
          range = { from: bootstrapLivePrice - bootstrapPad, to: bootstrapLivePrice + bootstrapPad };
        } else {
          range = resolveRightPriceScaleFallbackRange();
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
        // rendered gap to ~x1.41 of the target for every symbol -- no per-symbol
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
        // minTickGap to seat the exact range.from value -- but that boundary label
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
          // An empty series used to stop at !series || !lastRawSeriesData || lastRawSeriesData.length === 0; a live quote can now bootstrap the scale instead.
          var hasSeriesData = Boolean(lastRawSeriesData && lastRawSeriesData.length > 0);
          var bootstrapLivePrice =
            !hasSeriesData
              ? (typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0
                ? lastLivePrice
                : (typeof lastBidPrice === 'number' && isFinite(lastBidPrice) && lastBidPrice > 0 ? lastBidPrice : null))
              : null;
          if (!series || (!hasSeriesData && bootstrapLivePrice === null)) {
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

      var chartReadyPriceScaleRetryRaf = 0;
      var chartReadyPriceScaleRetryTimer = null;

      function clearChartReadyPriceScaleRetryTimers() {
        if (chartReadyPriceScaleRetryRaf) {
          cancelAnimationFrame(chartReadyPriceScaleRetryRaf);
          chartReadyPriceScaleRetryRaf = 0;
        }
        if (chartReadyPriceScaleRetryTimer !== null) {
          clearTimeout(chartReadyPriceScaleRetryTimer);
          chartReadyPriceScaleRetryTimer = null;
        }
      }

      function scheduleRightPriceScaleLayoutRecovery(reason, attempts, deadlineAt) {
        if (rightPriceScaleLayoutRecoveryRaf) {
          cancelAnimationFrame(rightPriceScaleLayoutRecoveryRaf);
          rightPriceScaleLayoutRecoveryRaf = 0;
        }
        var remainingAttempts =
          typeof attempts === 'number' && isFinite(attempts)
            ? Math.max(1, Math.round(attempts))
            : RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS;
        var hasExplicitDeadline = typeof deadlineAt === 'number' && isFinite(deadlineAt) && deadlineAt > 0;
        var resolvedDeadline = hasExplicitDeadline
          ? deadlineAt
          : (Date.now() + (remainingAttempts > 1 ? Math.max(RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MIN_MS, remainingAttempts * 20) : 0));
        rightPriceScaleLayoutRecoveryRaf = requestAnimationFrame(function() {
          rightPriceScaleLayoutRecoveryRaf = 0;
          if (isRightPriceScaleLayoutHealthy()) {
            renderFallbackRightPriceScaleLabels();
            postChartGeometry();
            return;
          }
          recoverRightPriceScaleLayout(reason);
          var withinBudget = remainingAttempts > 1 || Date.now() < resolvedDeadline;
          if (withinBudget && !isRightPriceScaleLayoutHealthy()) {
            scheduleRightPriceScaleLayoutRecovery(reason, Math.max(1, remainingAttempts - 1), resolvedDeadline);
          }
        });
      }

      function postChartReadyWhenPriceScaleHealthy(
        reason,
        attempt,
        generation,
        initSignature,
        configSig,
        dataContextSig,
        startedAt
      ) {
        if (typeof generation === 'number' && generation !== chartReadyPostGeneration) {
          return;
        }
        clearChartReadyPriceScaleRetryTimers();
        var currentAttempt =
          typeof attempt === 'number' && isFinite(attempt)
            ? Math.max(0, Math.round(attempt))
            : 0;
        var startedAtMs =
          typeof startedAt === 'number' && isFinite(startedAt) && startedAt > 0
            ? startedAt
            : Date.now();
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
        if (
          currentAttempt >= RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MAX_ATTEMPTS &&
          Date.now() - startedAtMs >= RIGHT_PRICE_SCALE_LAYOUT_RECOVERY_MIN_MS
        ) {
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
          clearChartReadyPriceScaleRetryTimers();
          postChartReadyWhenPriceScaleHealthy(
            reason,
            currentAttempt + 1,
            generation,
            initSignature,
            configSig,
            dataContextSig,
            startedAtMs
          );
        };
        chartReadyPriceScaleRetryRaf = requestAnimationFrame(runPriceScaleHealthRetry);
        chartReadyPriceScaleRetryTimer = setTimeout(runPriceScaleHealthRetry, 16);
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
        var askSpec = typeof resolveActiveOverlayAskLineSpec === 'function'
          ? resolveActiveOverlayAskLineSpec()
          : null;
        if (askSpec && typeof askSpec.price === 'number' && isFinite(askSpec.price) && askSpec.price > 0) {
          prices.push(askSpec.price);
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
        var activeAskSpec = typeof resolveActiveOverlayAskLineSpec === 'function'
          ? resolveActiveOverlayAskLineSpec()
          : null;
        var askBadgePrice =
          activeAskSpec &&
          typeof activeAskSpec.price === 'number' &&
          isFinite(activeAskSpec.price) &&
          activeAskSpec.price > 0 &&
          (
            isMarketPriceNearRange(activeAskSpec.price, normalized) ||
            (
              typeof liveBadgePrice === 'number' &&
              isFinite(liveBadgePrice) &&
              liveBadgePrice > 0 &&
              Math.abs(activeAskSpec.price - liveBadgePrice) <= Math.max(effectiveSpan, Math.abs(liveBadgePrice) * 0.05)
            )
          )
            ? activeAskSpec.price
            : null;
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
          var askFitsCachedRange =
            askBadgePrice === null ||
            (
              askBadgePrice >= lastCappedDefaultPriceRange.from &&
              askBadgePrice <= lastCappedDefaultPriceRange.to
            );
          if (
            cachedSpan > 0 &&
            Math.abs(rawTargetSpan - cachedSpan) <= cachedSpan * 0.12 &&
            candlesFitCachedRange &&
            askFitsCachedRange &&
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
        if (
          askBadgePrice !== null &&
          askBadgePrice > to &&
          (
            !(typeof liveBadgePrice === 'number' && isFinite(liveBadgePrice)) ||
            askBadgePrice - liveBadgePrice < effectiveSpan * 0.9
          )
        ) {
          var askPad = effectiveSpan * 0.08;
          var raiseForAsk = (askBadgePrice + askPad) - to;
          if (
            !(typeof liveBadgePrice === 'number' && isFinite(liveBadgePrice)) ||
            from + raiseForAsk <= liveBadgePrice - effectiveSpan * 0.05
          ) {
            from += raiseForAsk;
            to += raiseForAsk;
          } else {
            to = askBadgePrice + askPad;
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
        var referencePrice = Math.max(Math.abs(minPrice), Math.abs(maxPrice), 1);
        var hasNearLiveBid =
          typeof lastLivePrice === 'number' &&
          isFinite(lastLivePrice) &&
          lastLivePrice > 0 &&
          isMarketPriceNearRange(lastLivePrice, normalized);
        var expanded = false;
        for (var i = 0; i < marketPrices.length; i += 1) {
          var price = marketPrices[i];
          // On quiet/low-range charts (e.g. M1 flat candles whose span is smaller than the
          // live Bid/Ask spread), allow Ask to expand the range cleanly up to a bounded spread
          // envelope so the Ask line is never cropped off the top edge of the pane.
          var spreadBound = hasNearLiveBid
            ? Math.min(referencePrice * 0.05, Math.abs(price - lastLivePrice) * 1.5)
            : 0;
          var maxQuoteDistance = Math.max(span * 4, spreadBound);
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
        var previousRange = normalizePriceRange(freshSeriesCenteredPriceRange);
        clearFreshSeriesVerticalCenterState();
        if (!hadFreshCenter) {
          return;
        }
        syntheticRightPriceScaleFallbackRange = null;
        syncRightPriceAutoScalePreference(previousRange);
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
          priceScaleHealthRaf = 0;
        }
        var remainingAttempts =
          typeof attempts === 'number' && isFinite(attempts)
            ? Math.max(1, Math.round(attempts))
            : 1;
        var minBudgetMs = typeof PRICE_SCALE_HEALTH_CHECK_MIN_MS === 'number'
          ? PRICE_SCALE_HEALTH_CHECK_MIN_MS
          : 100;
        if (!schedulePriceScaleHealthCheck._inRetry) {
          schedulePriceScaleHealthCheck._deadlineAt =
            Date.now() + (remainingAttempts > 1 ? Math.max(minBudgetMs, remainingAttempts * 20) : 0);
        }
        var deadlineAt = schedulePriceScaleHealthCheck._deadlineAt || 0;
        priceScaleHealthRaf = requestAnimationFrame(function() {
          priceScaleHealthRaf = 0;
          healCollapsedPriceScaleRange(reason, allowManualReset);
          if (remainingAttempts > 1) {
            schedulePriceScaleHealthCheck._inRetry = true;
            try {
              schedulePriceScaleHealthCheck(reason, allowManualReset, remainingAttempts - 1);
            } finally {
              schedulePriceScaleHealthCheck._inRetry = false;
            }
          } else if (deadlineAt > 0 && Date.now() < deadlineAt) {
            schedulePriceScaleHealthCheck._inRetry = true;
            try {
              schedulePriceScaleHealthCheck(reason, allowManualReset, 1);
            } finally {
              schedulePriceScaleHealthCheck._inRetry = false;
            }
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
        // drag-edited), the finger owns the drawing point -- the chart body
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
        // and called setAutoScale(false) + setVisibleRange(snapshot) -- i.e.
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
        if (!chart || _chartCollapsedForHiddenAndroid || (typeof document !== 'undefined' && document.hidden)) {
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
          var geometryContextSig = lastInitDataContextSig || '';
          var geometryPlotArea = {
            left: metrics.leftAxisWidth,
            top: metrics.plotTop,
            width: metrics.paneWidth,
            height: metrics.plotHeight,
          };
          var geometryPriceRange = isValidPriceRange(visiblePriceRange)
            ? { from: visiblePriceRange.from, to: visiblePriceRange.to }
            : null;
          var geometryManualPriceScale = isValidPriceRange(manualPriceRange)
            ? {
              from: manualPriceRange.from,
              to: manualPriceRange.to,
              referenceSpan: manualReferenceSpan,
            }
            : null;
          var nextGeometrySig =
            geometryContextSig + '|' +
            Math.round(geometryPlotArea.left) + ',' +
            Math.round(geometryPlotArea.top) + ',' +
            Math.round(geometryPlotArea.width) + ',' +
            Math.round(geometryPlotArea.height) + '|' +
            (geometryPriceRange ? (geometryPriceRange.from + ',' + geometryPriceRange.to) : '') + '|' +
            (geometryManualPriceScale
              ? (geometryManualPriceScale.from + ',' + geometryManualPriceScale.to + ',' + geometryManualPriceScale.referenceSpan)
              : '');
          if (typeof lastPostedChartGeometrySig !== 'string' || lastPostedChartGeometrySig !== nextGeometrySig) {
            if (typeof lastPostedChartGeometrySig === 'string') {
              lastPostedChartGeometrySig = nextGeometrySig;
            }
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'CHART_GEOMETRY',
              dataContextSig: lastInitDataContextSig || '',
              plotArea: geometryPlotArea,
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
          }
          scheduleMovingVerticalGridUpdate();
          scheduleChartAxisDividersUpdate();
        } catch (_e) {}
      }

      var replayModeActive = false;
      var replayCutPickMode = false;

      function resolveChartTimeAtCoordinate(x) {
        if (!chart || typeof x !== 'number' || !isFinite(x)) return null;
        try {
          var ts = chart.timeScale();
          if (ts && typeof ts.coordinateToTime === 'function') {
            var direct = ts.coordinateToTime(x);
            if (typeof direct === 'number' && isFinite(direct) && direct > 0) {
              return Math.floor(direct);
            }
          }
          if (ts && typeof ts.coordinateToLogical === 'function' && lastRawSeriesData && lastRawSeriesData.length > 0) {
            var logical = ts.coordinateToLogical(x);
            if (typeof logical === 'number' && isFinite(logical)) {
              var idx = Math.max(0, Math.min(lastRawSeriesData.length - 1, Math.round(logical)));
              var bar = lastRawSeriesData[idx];
              if (bar && typeof bar.time === 'number' && isFinite(bar.time) && bar.time > 0) {
                return Math.floor(bar.time);
              }
            }
          }
        } catch (_coordTimeErr) {}
        return null;
      }

      function postChartTap(x, y, price, timeSec) {
        try {
          if (replayCutPickMode === true) {
            var replayTapPayload = {
              type: 'REPLAY_START_BAR_SELECTED',
              dataContextSig: lastInitDataContextSig || '',
              x: x,
              y: y,
              time: typeof timeSec === 'number' && isFinite(timeSec) ? Math.floor(timeSec) : null,
            };
            if (typeof price === 'number' && isFinite(price)) {
              replayTapPayload.price = price;
            }
            window.ReactNativeWebView.postMessage(JSON.stringify(replayTapPayload));
            return;
          }
          var visibleDrawingCount =
            window._drawingManager &&
            typeof window._drawingManager._getVisibleDrawingCount === 'function'
              ? window._drawingManager._getVisibleDrawingCount()
              : 0;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_TAP',
            dataContextSig: lastInitDataContextSig || '',
            x: x,
            y: y,
            time: typeof timeSec === 'number' && isFinite(timeSec) ? Math.floor(timeSec) : null,
            price: typeof price === 'number' && isFinite(price) ? price : null,
            visibleDrawingCount: visibleDrawingCount,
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
          window.ReactNativeWebView.postMessage(
            nextActive
              ? (typeof CHART_TOUCH_STATE_ACTIVE_JSON === 'string'
                ? CHART_TOUCH_STATE_ACTIVE_JSON
                : JSON.stringify({ type: 'CHART_TOUCH_STATE', active: true }))
              : (typeof CHART_TOUCH_STATE_IDLE_JSON === 'string'
                ? CHART_TOUCH_STATE_IDLE_JSON
                : JSON.stringify({ type: 'CHART_TOUCH_STATE', active: false }))
          );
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

      function postDistinctChartTap(x, y, price, timeSec) {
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
        suppressNextChartClickUntil = now + 650;
        postChartTap(x, y, price, timeSec);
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
        var barTime = resolveChartTimeAtCoordinate(x);
        postDistinctChartTap(x, y, price, barTime);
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
        // drift off their real prices meanwhile -- keep positions glued.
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

        var _pointerMovePointScratch = { x: 0, y: 0 };
        var _lastPointerMoveTarget = null;
        var _lastPointerMoveIgnored = false;
        var getClientPointInto = function(event, out) {
          if (!event) return null;
          if (typeof event.clientX === 'number' && typeof event.clientY === 'number') {
            out.x = event.clientX;
            out.y = event.clientY;
            return out;
          }
          var touch =
            (event.changedTouches && event.changedTouches[0]) ||
            (event.touches && event.touches[0]);
          if (touch && typeof touch.clientX === 'number' && typeof touch.clientY === 'number') {
            out.x = touch.clientX;
            out.y = touch.clientY;
            return out;
          }
          return null;
        };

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

        // -- Vertical candle panning state --
        // When the user drags vertically on the chart area, we disable
        // auto-scale and shift the visible price range. This makes the
        // candles move up/down while the chart container stays fixed.
        var supportsPointerEvents = typeof window.PointerEvent === 'function';
        var activePointerIds = {};
        var activePointerPositions = {};
        var activePointerCount = 0;
        var multiTouchPriceScaleState = null;
        var CHART_SCALE_TAP_SUPPRESSION_MS = 380;
        var CHART_TAP_MICRO_JITTER_PX = 10;
        var CHART_TAP_MICRO_JITTER_MAX_MS = 280;
        // Set when >=2 fingers are ever down in a single gesture; cleared when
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
          tapCandidate = null;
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
        var VERT_PAN_EMA_TAU_MS = 20.87;
        var VERT_PAN_GLIDE_REF_MS = 1000 / 60;
        var VERT_PAN_VEL_BUFFER_SIZE = 32;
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
          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
          // Cache the drawable candle-pane height once per gesture. Measuring
          // the DOM on every move was a big part of the vertical stutter.
          var chartHeight =
            metrics && typeof metrics.plotHeight === 'number' && metrics.plotHeight > 0
              ? metrics.plotHeight
              : (chartElement ? chartElement.clientHeight : window.innerHeight);
          if (!(chartHeight > 0)) return false;
          clearFreshSeriesVerticalCenterState();
          var hadManualLockBeforePan = isManualVerticalPanRangeLocked();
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
            hadManualLock: hadManualLockBeforePan,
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
            // The finger paused on the glass before lifting -- settle cleanly without a fling.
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
              var emaTauMs = typeof VERT_PAN_EMA_TAU_MS === 'number' ? VERT_PAN_EMA_TAU_MS : 20.87;
              var emaAlpha = 1 - Math.exp(-Math.max(1, moveDt) / emaTauMs);
              vertPanState.velocityPxMs =
                typeof vertPanState.velocityPxMs === 'number'
                  ? emaAlpha * instantVelocity + (1 - emaAlpha) * vertPanState.velocityPxMs
                  : instantVelocity;
            } else if (moveDt >= 120) {
              // The finger paused -- a lift now is a place, not a fling.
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
            lastAt: nowHiResMs(),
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
            var hasValidFrameTs =
              typeof frameTs === 'number' &&
              isFinite(frameTs) &&
              frameTs > 0 &&
              frameTs > state.lastAt &&
              (frameTs - state.lastAt) < 1000;
            var now = hasValidFrameTs ? frameTs : nowHiResMs();
            var dt = Math.max(1, Math.min(34, now - state.lastAt));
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
            var decay = Math.pow(VERT_PAN_GLIDE_DECAY_PER_FRAME, dt / VERT_PAN_GLIDE_REF_MS);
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
          var cancelled = arguments.length > 0 && arguments[0] === true;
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
          if (cancelled !== true && finalRange && Math.abs(flingVelocityPxMs) >= VERT_PAN_GLIDE_MIN_VELOCITY_PX_MS) {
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
          // applyOptions({autoScale: true}) AND setAutoScale(true) -- the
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
            startPointerY: startPoint && typeof startPoint.y === 'number' ? startPoint.y : hit.y,
            pointerOffsetY: startPoint && typeof startPoint.y === 'number' && typeof hit.y === 'number' ? startPoint.y - hit.y : 0,
            pointerId: capturedPointerId,
            captureTarget: el,
            prevTouchAction: prevTouchAction,
            priceScaleRangeLock: captureTradeLineDragPriceScaleLock(),
            logicalRangeLock: getVisibleLogicalRangeSnapshot(),
            manualRangeBeforeDrag: manualRangeBeforeDrag,
            manualReferenceSpanBeforeDrag: manualReferenceSpanBeforeDrag,
            magnifierArmed: false,
            magnifierHoldTimer: null,
          };
          if (typeof setTimeout === 'function') {
            var dragRefForMagnifier = activeTradeLineDrag;
            dragRefForMagnifier.magnifierHoldTimer = setTimeout(function() {
              dragRefForMagnifier.magnifierHoldTimer = null;
              if (activeTradeLineDrag !== dragRefForMagnifier) return;
              dragRefForMagnifier.magnifierArmed = true;
              scheduleTradeLineDragDomRefresh();
            }, 160);
          }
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
          if (
            activeTradeLineDrag.magnifierArmed === false &&
            typeof activeTradeLineDrag.startPointerY === 'number' &&
            Math.abs(point.y - activeTradeLineDrag.startPointerY) >= 4
          ) {
            if (activeTradeLineDrag.magnifierHoldTimer) {
              try { clearTimeout(activeTradeLineDrag.magnifierHoldTimer); } catch (_mhtErr) {}
              activeTradeLineDrag.magnifierHoldTimer = null;
            }
            activeTradeLineDrag.magnifierArmed = true;
          }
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
          if (drag.magnifierHoldTimer) {
            try { clearTimeout(drag.magnifierHoldTimer); } catch (_mhtClearErr) {}
            drag.magnifierHoldTimer = null;
          }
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
                if (typeof syncOverlayPayloadDragLinePrice === 'function') {
                  syncOverlayPayloadDragLinePrice(drag.dragKey, finalPrice, true);
                }
              }
            }
          } else if (typeof drag.startPrice === 'number' && isFinite(drag.startPrice) && drag.startPrice > 0) {
            drag.lastPrice = drag.startPrice;
            updateDraggedOverlayLinePreview(drag.dragKey, drag.startPrice);
            if (typeof syncOverlayPayloadDragLinePrice === 'function') {
              syncOverlayPayloadDragLinePrice(drag.dragKey, drag.startPrice, true);
            }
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
            if (typeof syncOverlayPayloadDragLinePrice === 'function') {
              syncOverlayPayloadDragLinePrice(drag.dragKey, drag.startPrice, true);
            }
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
            : withDraggedOverlayLinePrice({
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
                dragPnlFactor: hold.dragPnlFactor,
                dragEntryPrice: hold.entryPrice,
                dragPositionSide: hold.positionSide,
                dragPointSize: hold.dragPointSize,
                dragCurrency: hold.dragCurrency,
                dragReferencePrice: hold.dragReferencePrice,
                dragSelfConverted: hold.dragSelfConverted,
                positionControl: hold.positionControl,
              }, price);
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
            dragPnlFactor: openLine.dragPnlFactor,
            dragPointSize: openLine.dragPointSize,
            dragCurrency: openLine.dragCurrency,
            dragReferencePrice: openLine.dragReferencePrice,
            dragSelfConverted: openLine.dragSelfConverted,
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
              captureTarget: el,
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

        var activeLineCancelTap = null;
        var suppressChartTapForLineCancel = function() {
          var until = Date.now() + 850;
          if (typeof suppressNextChartClickUntil === 'number') {
            suppressNextChartClickUntil = Math.max(suppressNextChartClickUntil, until);
          }
          if (typeof suppressChartTapUntil === 'number') {
            suppressChartTapUntil = Math.max(suppressChartTapUntil, until);
          }
          if (typeof window !== 'undefined') {
            window.__rtx5SuppressChartTapUntil = Math.max(
              typeof window.__rtx5SuppressChartTapUntil === 'number' ? window.__rtx5SuppressChartTapUntil : 0,
              until
            );
          }
        };
        var resolveLineCancelButtonFromEvent = function(event) {
          var directBtn =
            event && event.target && typeof event.target.closest === 'function'
              ? event.target.closest('[data-rtx5-line-cancel]')
              : null;
          if (directBtn && directBtn._rtx5CancelPayload && directBtn.style && directBtn.style.visibility !== 'hidden') {
            return directBtn;
          }
          var pt = getClientPoint(event);
          if (!pt || typeof _overlayDomNodesByKey !== 'object' || !_overlayDomNodesByKey) {
            return null;
          }
          var tappedPendingLabel = Boolean(
            event &&
            event.target &&
            typeof event.target.closest === 'function' &&
            event.target.closest('[data-pending-order]')
          );
          var bestBtn = null;
          var bestDist = Infinity;
          for (var domKey in _overlayDomNodesByKey) {
            if (domKey.indexOf('cancel:') !== 0) continue;
            var candidate = _overlayDomNodesByKey[domKey];
            if (!candidate || !candidate._rtx5CancelPayload || !candidate.parentNode) continue;
            if (candidate.style && candidate.style.visibility === 'hidden') continue;
            if (typeof candidate.getBoundingClientRect !== 'function') continue;
            var rect = candidate.getBoundingClientRect();
            if (!(rect.width > 0) || !(rect.height > 0)) continue;
            var isPendingCancel =
              candidate._rtx5CancelPayload.type === 'CHART_PENDING_ORDER_CANCEL' ||
              candidate._rtx5CancelPayload.type === 'CHART_PENDING_ORDER_CANCEL_STOP';
            var rightPad = tappedPendingLabel && isPendingCancel ? 2 : (isPendingCancel ? 6 : 10);
            if (
              pt.x >= rect.left - 10 &&
              pt.x <= rect.right + rightPad &&
              pt.y >= rect.top - 14 &&
              pt.y <= rect.bottom + 14
            ) {
              var cx = (rect.left + rect.right) / 2;
              var cy = (rect.top + rect.bottom) / 2;
              var dist = Math.hypot(pt.x - cx, pt.y - cy);
              if (dist < bestDist) {
                bestDist = dist;
                bestBtn = candidate;
              }
            }
          }
          return bestBtn;
        };
        var clearActiveLineCancelTap = function(restoreVisual) {
          if (!activeLineCancelTap) return;
          var btn = activeLineCancelTap.btn;
          activeLineCancelTap = null;
          if (btn && btn.style) {
            btn.style.transform = '';
            if (restoreVisual) {
              btn.style.opacity = '1';
            }
          }
        };

        var onPointerDown = function(event) {
          if (typeof _lastPointerMoveTarget !== 'undefined') { _lastPointerMoveTarget = null; _lastPointerMoveIgnored = false; }
          if (typeof resolveLineCancelButtonFromEvent === 'function') {
            var cancelBtn = resolveLineCancelButtonFromEvent(event);
            if (cancelBtn) {
              var cancelDownPt = getClientPoint(event);
              activeLineCancelTap = {
                btn: cancelBtn,
                startX: cancelDownPt ? cancelDownPt.x : 0,
                startY: cancelDownPt ? cancelDownPt.y : 0,
                moved: false,
                dispatched: false,
              };
              pendingPointerTap = null;
              tapCandidate = null;
              vertPanPending = null;
              clearCompletedChartTap();
              suppressChartTapForLineCancel();
              if (cancelBtn.style) {
                cancelBtn.style.opacity = '0.55';
                cancelBtn.style.transform = 'scale(0.92)';
              }
              if (event && typeof event.stopImmediatePropagation === 'function') {
                event.stopImmediatePropagation();
              }
              stopChartEvent(event);
              return;
            }
          }
          if (event.target && typeof event.target.closest === 'function' && (event.target.closest('[data-pending-order]') || event.target.closest('[data-rtx5-line-cancel]'))) {
            pendingPointerTap = null;
            tapCandidate = null;
            vertPanPending = null;
            clearCompletedChartTap();
            if (typeof suppressChartTapForLineCancel === 'function') {
              suppressChartTapForLineCancel();
            }
            return;
          }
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
            tapCandidate = null;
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
            tapCandidate = null;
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
            tapCandidate = null;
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
            tapCandidate = null;
            beginTradeLineDragFromHit(event, stopHandleHit);
            clearCompletedChartTap();
            if (event && typeof event.stopImmediatePropagation === 'function') {
              event.stopImmediatePropagation();
            }
            stopChartEvent(event);
            return;
          }
          if (isRightPriceScaleGesturePoint(point.x, point.y)) {
            tapCandidate = null;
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
            tapCandidate = null;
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
          tapCandidate = {
            x: point.x,
            y: point.y,
            at: now,
            maxMove: 0,
          };
          // Start tracking for potential vertical pan
          vertPanPending = { startX: point.x, startY: point.y };
        };

        var onPointerMove = function(event) {
          lastRealPointerEventAt = Date.now();
          if (activeLineCancelTap) {
            var cancelMovePt = getClientPoint(event);
            if (
              cancelMovePt &&
              Math.hypot(cancelMovePt.x - activeLineCancelTap.startX, cancelMovePt.y - activeLineCancelTap.startY) > 16
            ) {
              activeLineCancelTap.moved = true;
              if (activeLineCancelTap.btn && activeLineCancelTap.btn.style) {
                activeLineCancelTap.btn.style.opacity = '1';
                activeLineCancelTap.btn.style.transform = '';
              }
            }
            stopChartEvent(event);
            return;
          }
          var moveTarget = event && event.target;
          if (moveTarget) {
            if (typeof _lastPointerMoveTarget !== 'undefined' && moveTarget === _lastPointerMoveTarget) {
              if (_lastPointerMoveIgnored) return;
            } else {
              var moveTargetIgnored = typeof moveTarget.closest === 'function' && Boolean(moveTarget.closest('[data-pending-order]') || moveTarget.closest('[data-rtx5-line-cancel]') || moveTarget.closest('.rtx5-overlay-trade-label button'));
              if (typeof _lastPointerMoveTarget !== 'undefined') { _lastPointerMoveTarget = moveTarget; _lastPointerMoveIgnored = moveTargetIgnored; }
              if (moveTargetIgnored) return;
            }
          }
          var point = null;
          if (pendingPositionStopHold) {
            point = typeof getClientPointInto === 'function'
              ? getClientPointInto(event, _pointerMovePointScratch)
              : getClientPoint(event);
            if (!point || isScaleGestureEvent(event) || Math.hypot(point.x - pendingPositionStopHold.x, point.y - pendingPositionStopHold.y) > 8) cancelPositionStopHold();
          }
          if (pendingOpenPositionHold) {
            if (!point) {
              point = typeof getClientPointInto === 'function'
                ? getClientPointInto(event, _pointerMovePointScratch)
                : getClientPoint(event);
            }
            if (
              !point ||
              isScaleGestureEvent(event) ||
              Math.hypot(point.x - pendingOpenPositionHold.startX, point.y - pendingOpenPositionHold.startY) > OPEN_POSITION_HOLD_MOVE_CANCEL_PX
            ) {
              cancelPendingOpenPositionHold();
            }
          }
          if (isDrawingToolInteractionActive()) return;
          if (isScaleGestureEvent(event)) {
            tapCandidate = null;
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
            // pinch frame -- markers stay pinned to their real prices while
            // the scale changes under them.
            scheduleTradeOverlayReposition();
            return;
          }
          if (continueOpenPositionHold(event)) {
            tapCandidate = null;
            return;
          }
          if (continueTradeLineDrag(event)) {
            tapCandidate = null;
            return;
          }
          if (rightPriceScaleGestureActive) {
            tapCandidate = null;
            if (!point) {
              point = typeof getClientPointInto === 'function'
                ? getClientPointInto(event, _pointerMovePointScratch)
                : getClientPoint(event);
            }
            if (!point || !applyRightPriceScaleGestureAt(point.y)) {
              deferVerticalGestureDomWork();
            }
            // The custom MT5-style axis owns the whole gesture, including the
            // few threshold pixels before scaling begins.
            stopChartEvent(event);
            return;
          }
          // Check if we should start or continue a vertical / 2D pan
          if (!point) {
            point = typeof getClientPointInto === 'function'
              ? getClientPointInto(event, _pointerMovePointScratch)
              : getClientPoint(event);
          }
          if (point) {
            lastVertPanClientX = point.x;
            if (tapCandidate) {
              var candidateMove = Math.hypot(point.x - tapCandidate.x, point.y - tapCandidate.y);
              if (candidateMove > tapCandidate.maxMove) {
                tapCandidate.maxMove = candidateMove;
              }
              if (
                tapCandidate.maxMove > CHART_TAP_MICRO_JITTER_PX ||
                Date.now() - tapCandidate.at > CHART_TAP_MICRO_JITTER_MAX_MS
              ) {
                tapCandidate = null;
              }
            }
          }
          if (point && vertPanState) {
            // Already in a vertical/2D pan -- continue it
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
          if (typeof _lastPointerMoveTarget !== 'undefined') { _lastPointerMoveTarget = null; _lastPointerMoveIgnored = false; }
          cancelTouchEndOrphanRecovery();
          lastRealPointerEventAt = Date.now();
          cancelPendingOpenPositionHold();
          if (activeLineCancelTap) {
            var pendingCancel = activeLineCancelTap;
            activeLineCancelTap = null;
            suppressChartTapForLineCancel();
            if (pendingCancel.btn && pendingCancel.btn.style) {
              pendingCancel.btn.style.transform = '';
            }
            var cancelUpPt = getClientPoint(event);
            var movedTooFar = pendingCancel.moved || Boolean(
              cancelUpPt &&
              Math.hypot(cancelUpPt.x - pendingCancel.startX, cancelUpPt.y - pendingCancel.startY) > 16
            );
            if (!movedTooFar && !pendingCancel.dispatched && pendingCancel.btn && typeof pendingCancel.btn._rtx5DispatchLineCancel === 'function') {
              pendingCancel.dispatched = true;
              pendingCancel.btn._rtx5DispatchLineCancel(event, true);
            } else if (pendingCancel.btn && pendingCancel.btn.style) {
              pendingCancel.btn.style.opacity = '1';
            }
            releasePointer(event);
            pendingPointerTap = null;
            tapCandidate = null;
            vertPanPending = null;
            clearCompletedChartTap();
            if (event && typeof event.stopImmediatePropagation === 'function') {
              event.stopImmediatePropagation();
            }
            stopChartEvent(event);
            return;
          }
          if (
            event.target &&
            typeof event.target.closest === 'function' &&
            (event.target.closest('[data-pending-order]') || event.target.closest('[data-rtx5-line-cancel]') || event.target.closest('.rtx5-overlay-trade-label button'))
          ) {
            suppressChartTapForLineCancel();
            releasePointer(event);
            pendingPointerTap = null;
            tapCandidate = null;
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
            tapCandidate = null;
            vertPanPending = null;
            if (activePointerCount <= 0) {
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          var activeTapCandidate = tapCandidate;
          tapCandidate = null;
          var isActualScaleGesture = isScaleGestureEvent(event) || gestureHadMultitouch || chartScaleGestureActive;
          var wasScaleGesture = isActualScaleGesture || Date.now() <= suppressChartTapUntil;
          if (isActualScaleGesture) {
            chartScaleGestureActive = true;
          }
          if (finishOpenPositionHold(event, false)) {
            releasePointer(event);
            suppressNextChartClickUntil = Date.now() + 450;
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
            suppressNextChartClickUntil = Date.now() + 450;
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
            suppressNextChartClickUntil = Date.now() + 450;
            stopChartEvent(event);
            if (activePointerCount <= 0) {
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          var upPointForCandidate = getClientPoint(event);
          var isQuickMicroJitterTap = Boolean(
            !wasScaleGesture &&
            activeTapCandidate &&
            upPointForCandidate &&
            Date.now() - activeTapCandidate.at <= CHART_TAP_MICRO_JITTER_MAX_MS &&
            activeTapCandidate.maxMove <= CHART_TAP_MICRO_JITTER_PX &&
            Math.hypot(
              upPointForCandidate.x - activeTapCandidate.x,
              upPointForCandidate.y - activeTapCandidate.y
            ) <= CHART_TAP_MICRO_JITTER_PX
          );
          if (vertPanState) {
            if (isQuickMicroJitterTap) {
              var microPanStartRange = vertPanState.startRange;
              var microPanHadManualLock = vertPanState.hadManualLock === true;
              endVerticalPan(true);
              if (!microPanHadManualLock && chartAutoScaleEnabled === true) {
                clearManualPriceScaleState();
                enableRightPriceAutoScale();
              } else if (isValidPriceRange(microPanStartRange)) {
                renderVerticalPanRange(microPanStartRange);
                rememberManualVerticalPanRange(microPanStartRange);
              }
              finishHorizontalScrollGesture();
              pendingPointerTap = activeTapCandidate;
            } else {
              endVerticalPan();
              finishHorizontalScrollGesture();
              suppressNextChartClickUntil = Date.now() + 450;
              if (activePointerCount <= 0) {
                chartScaleGestureActive = false;
                if (!vertPanGlide) {
                  postChartTouchState(false);
                }
              }
              return;
            }
          }
          var hadRealHorizontalScroll = Boolean(activeHorizontalScrollGesture && !isQuickMicroJitterTap);
          finishHorizontalScrollGesture();
          if (wasScaleGesture) {
            // Only re-arm tap suppression and settle pinch scale when an actual
            // multi-touch/scale gesture just ended. Extending suppression on ordinary
            // single taps within the cooldown window trapped impatient taps forever.
            if (isActualScaleGesture) {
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
            } else if (activePointerCount <= 0) {
              suppressNextChartClickUntil = Date.now() + 450;
              gestureHadMultitouch = false;
              chartScaleGestureActive = false;
              postChartTouchState(false);
            }
            return;
          }
          vertPanPending = null;
          if (!pendingPointerTap && isQuickMicroJitterTap) {
            pendingPointerTap = activeTapCandidate;
          }
          if (!event || !pendingPointerTap) {
            if (hadRealHorizontalScroll) {
              suppressNextChartClickUntil = Date.now() + 450;
            }
            if (activePointerCount <= 0 && !vertPanGlide) postChartTouchState(false);
            return;
          }
          var pointFromEvent = upPointForCandidate || getClientPoint(event);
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
            suppressNextChartClickUntil = Date.now() + 450;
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
              if (chartAutoScaleEnabled === true) {
                resetAutoScale();
              } else {
                resetChartVerticalScale();
              }
            }
            if (activePointerCount <= 0) postChartTouchState(false);
            return;
          }
          emitChartTapAtPoint(point.x, point.y);
          scheduleOverlayDomRefresh();
          if (activePointerCount <= 0) postChartTouchState(false);
        };

        var onPointerCancel = function(event) {
          if (suppressingSyntheticLwcTouchCancel) {
            return;
          }
          if (typeof _lastPointerMoveTarget !== 'undefined') {
            _lastPointerMoveTarget = null;
            _lastPointerMoveIgnored = false;
          }
          cancelTouchEndOrphanRecovery();
          cancelPositionStopHold();
          cancelPendingOpenPositionHold();
          if (activeLineCancelTap) {
            suppressChartTapForLineCancel();
            clearActiveLineCancelTap(true);
            releasePointer(event);
            return;
          }
          clearCompletedChartTap();
          tapCandidate = null;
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
            endVerticalPan(true);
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
              // is cancelled -- see onPointerUp for the full rationale.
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
          tapCandidate = null;
          if (gestureHadMultitouch) {
            settlePinchPriceScale();
          }
          gestureHadMultitouch = false;
          chartScaleGestureActive = false;
          scheduleOverlayDomRefresh();
          if (activePointerCount <= 0) postChartTouchState(false);
        };

        var onClick = function(event) {
          if (event.target && typeof event.target.closest === 'function' && (event.target.closest('[data-pending-order]') || event.target.closest('[data-rtx5-line-cancel]'))) return;
          if (event.target && typeof event.target.closest === 'function' && event.target.closest('.rtx5-overlay-trade-label button')) return;
          if (isDrawingToolInteractionActive()) return;
          if (
            Date.now() <= suppressNextChartClickUntil ||
            Date.now() <= suppressChartTapUntil ||
            (typeof window !== 'undefined' && typeof window.__rtx5SuppressChartTapUntil === 'number' && Date.now() <= window.__rtx5SuppressChartTapUntil) ||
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
          emitChartTapAtPoint(point.x, point.y);
          scheduleOverlayDomRefresh();
        };

        var onWindowPointerMove = function(event) {
          lastRealPointerEventAt = Date.now();
          if (activeLineCancelTap) {
            var winCancelMovePt = getClientPoint(event);
            if (
              winCancelMovePt &&
              Math.hypot(winCancelMovePt.x - activeLineCancelTap.startX, winCancelMovePt.y - activeLineCancelTap.startY) > 16
            ) {
              activeLineCancelTap.moved = true;
              if (activeLineCancelTap.btn && activeLineCancelTap.btn.style) {
                activeLineCancelTap.btn.style.opacity = '1';
                activeLineCancelTap.btn.style.transform = '';
              }
            }
            stopChartEvent(event);
            return;
          }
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
              endVerticalPan(true);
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
          if (activeLineCancelTap) {
            var winPendingCancel = activeLineCancelTap;
            activeLineCancelTap = null;
            suppressChartTapForLineCancel();
            if (winPendingCancel.btn && winPendingCancel.btn.style) {
              winPendingCancel.btn.style.transform = '';
            }
            var winCancelUpPt = getClientPoint(event);
            var winMovedTooFar = winPendingCancel.moved || Boolean(
              winCancelUpPt &&
              Math.hypot(winCancelUpPt.x - winPendingCancel.startX, winCancelUpPt.y - winPendingCancel.startY) > 16
            );
            if (!winMovedTooFar && !winPendingCancel.dispatched && winPendingCancel.btn && typeof winPendingCancel.btn._rtx5DispatchLineCancel === 'function') {
              winPendingCancel.dispatched = true;
              winPendingCancel.btn._rtx5DispatchLineCancel(event, true);
            } else if (winPendingCancel.btn && winPendingCancel.btn.style) {
              winPendingCancel.btn.style.opacity = '1';
            }
            releasePointer(event);
            pendingPointerTap = null;
            tapCandidate = null;
            vertPanPending = null;
            clearCompletedChartTap();
            stopChartEvent(event);
            return;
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
            stopChartEvent(event);
            endVerticalPan(false);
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
            tapCandidate = null;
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
          if (activeLineCancelTap) {
            suppressChartTapForLineCancel();
            clearActiveLineCancelTap(true);
            releasePointer(event);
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
            endVerticalPan(true);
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
            tapCandidate = null;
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
          clearActiveLineCancelTap(true);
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
          tapCandidate = null;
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
          _lastPointerMoveTarget = null;
          _lastPointerMoveIgnored = false;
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
          tapCandidate = null;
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
          clearActiveLineCancelTap(false);
          if (activeTradeLineDrag && activeTradeLineDrag.magnifierHoldTimer) {
            try { clearTimeout(activeTradeLineDrag.magnifierHoldTimer); } catch (_detachMagTimerErr) {}
            activeTradeLineDrag.magnifierHoldTimer = null;
          }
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
          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
            visibleBarMax
          );
        }
        var usableWidth = Math.max(
          viewportWidth - 28,
          visibleBarTargetPx
        );
        var targetVisibleBars = Math.round(usableWidth / visibleBarTargetPx);
        return Math.min(
          Math.round(length),
          Math.max(
            visibleBarMin,
            Math.min(visibleBarMax, targetVisibleBars)
          )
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
            usableWidth / visibleBars
          )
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
            Math.ceil(visibleSpan * HISTORY_PAGINATION_VIEWPORT_MULTIPLIER)
          )
        );
        return range.from <= leftPrefetchBars;
      }

      function requestHistoryPaginationForVisibleRange(range) {
        if (_chartCollapsedForHiddenAndroid || !shouldPaginateForVisibleLogicalRange(range)) {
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
          if (decimals !== lastDisplayDecimals) {
            previousDisplayDecimalsBeforeChange = lastDisplayDecimals;
          }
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
          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');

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

      function computeCandleLuminance(color) {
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

      function resolveMarketPriceBadgeTextColor(bgColor) {
        var lum = computeCandleLuminance(bgColor);
        if (lum === null) return '#FFFFFF';
        return lum > 0.62 ? '#0F172A' : '#FFFFFF';
      }

      function resolveMarketPriceBadgeBoxShadow(role, badgeColor, chartBgColor) {
        var parts = [];
        if (role === 'live') {
          parts.push('0 -1px 0 ' + (chartBgColor || '#0D1117'));
        }
        var cLum = computeCandleLuminance(badgeColor);
        var bLum = computeCandleLuminance(chartBgColor);
        if (cLum !== null && bLum !== null && Math.abs(cLum - bLum) < 0.14) {
          parts.push(
            bLum < 0.5
              ? 'inset 0 0 0 1px rgba(148,163,184,0.48)'
              : 'inset 0 0 0 1px rgba(15,23,42,0.28)'
          );
        }
        return parts.length > 0 ? parts.join(', ') : 'none';
      }

      function resolveChartCandleStrokeColor(candleColor, bgColor) {
        var cLum = computeCandleLuminance(candleColor);
        var bLum = computeCandleLuminance(bgColor);
        if (cLum === null || bLum === null) return candleColor;
        if (Math.abs(cLum - bLum) < 0.14) {
          return bLum < 0.5 ? '#94A3B8' : '#1E293B';
        }
        return candleColor;
      }

      function pickSeriesColors(opts, chartType) {
        var c = (opts && opts.customColors) || {};
        var bg = c.background || lastChartBackgroundColor || '#121212';
        var up = c.candlesUptrend || '#2962FF';
        var down = c.candlesDowntrend || '#EF5350';
        var strokeUp = resolveChartCandleStrokeColor(up, bg);
        var strokeDown = resolveChartCandleStrokeColor(down, bg);
        var hollowBody = c.hollowBody || 'rgba(0,0,0,0)';
        if (chartType === 'hollow') {
          return {
            up: up,
            down: down,
            strokeUp: strokeUp,
            strokeDown: strokeDown,
            bodyUp: hollowBody,
            bodyDown: hollowBody,
          };
        }
        return {
          up: up,
          down: down,
          strokeUp: strokeUp,
          strokeDown: strokeDown,
          bodyUp: up,
          bodyDown: down,
        };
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

      // Pending init args -- stored so the ResizeObserver or rAF retry
      // can re-run chart creation if the container had zero dimensions
      // on the first attempt (common on Android light theme first load).
      var _pendingInit = null;
      var _pendingInitRaf = null;
      var _pendingInitTimer = null;
      var _pendingInitRetryCount = 0;
      var _pendingInitStartedAt = 0;
      var MAX_PENDING_INIT_RAF_RETRIES = 60;
      var MAX_PENDING_INIT_MS = 1200;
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
        var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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

      var customCrosshairConfig = {};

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
        var el = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
        var viewportSize = resolveChartViewportSize();
        var w = viewportSize.width;
        var h = viewportSize.height;

        // If the container has zero dimensions, the browser hasn't laid out
        // the WebView yet. Defer to the next animation frame -- the
        // ResizeObserver will also catch it as a fallback.
        if (w === 0 || h === 0) {
          if (!_pendingInit) {
            _pendingInitRetryCount = 0;
            _pendingInitStartedAt = Date.now();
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
          var pendingInitElapsedMs = _pendingInitStartedAt > 0 ? (Date.now() - _pendingInitStartedAt) : 0;
          var withinPendingInitTimeBudget = pendingInitElapsedMs < MAX_PENDING_INIT_MS;
          if (withinPendingInitTimeBudget && _pendingInitRetryCount >= MAX_PENDING_INIT_RAF_RETRIES) {
            _pendingInitRetryCount = MAX_PENDING_INIT_RAF_RETRIES - 1;
          }
          // Keep this single-flight and wall-clock bounded (1200ms) so 120/144/165Hz
          // displays never expire early while hidden/zero-sized WebViews stay bounded.
          if (_pendingInitRaf === null && _pendingInitRetryCount < MAX_PENDING_INIT_RAF_RETRIES) {
            if (withinPendingInitTimeBudget) {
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
                if (_pendingInitTimer !== null) {
                  clearTimeout(_pendingInitTimer);
                  _pendingInitTimer = null;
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
              _pendingInitTimer = setTimeout(flushPendingInit, 16);
            }
          }
          return;
        }
        if (_pendingInitTimer !== null) {
          clearTimeout(_pendingInitTimer);
          _pendingInitTimer = null;
        }
        if (_pendingInitRaf !== null) {
          cancelAnimationFrame(_pendingInitRaf);
          _pendingInitRaf = null;
        }
        _pendingInit = null;
        _pendingInitRetryCount = 0;
        _pendingInitStartedAt = 0;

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
        _chartCollapsedForHiddenAndroid = false;
        lastAppliedChartWidth = 0;
        lastAppliedChartHeight = 0;
        lastAppliedChartDpr = 0;
        _collapsedVisibleLogicalRange = null;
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
          _overlayLiveAskPriceLine = null;
          _overlayLiveAskColor = null;
          _overlayLiveAskPrice = null;
          _overlayLiveAskNativeLineHidden = false;
          _lastAppliedOverlayNativeSignature = '';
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
        clearChartReadyPriceScaleRetryTimers();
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
        if (typeof lastPostedChartGeometrySig === 'string') {
          lastPostedChartGeometrySig = '';
        }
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
        customCrosshairConfig = safeOpts.customCrosshair || {};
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
              if (_chartCollapsedForHiddenAndroid) return;
              if (keepTradeLineDragTimeScaleLocked(false)) return;
              if (clampVisibleLogicalRangeToLiveEdge(range)) {
                return;
              }
              // Any visible-range change (pan, momentum, zoom, autoscroll
              // follow, history load) can shift the autoscaled price range --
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
        // lastValueVisible: false removes its right-axis label too --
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
            borderUpColor: colors.strokeUp || colors.up,
            borderDownColor: colors.strokeDown || colors.down,
            wickUpColor: colors.strokeUp || colors.up,
            wickDownColor: colors.strokeDown || colors.down,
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
          renderFallbackRightPriceScaleLabels();
          scheduleOverlayPriceScaleLock(!isValidPriceRange(retainedManualPriceScaleRange));
          if (!isValidPriceRange(retainedManualPriceScaleRange)) {
            scheduleFreshSeriesVerticalCenter('init_data', true);
          }
          ensureDirectionPriceLine();
        }

        // Initialize the drawing tools manager -- this wires up all
        // toolbar tools (trendline, fib, brush, text, pitchfork, etc.)
        // to real canvas-level drawing primitives via the enhanced bundle.
        window.__rtx5DrawingManagerUpColor = colors.up;
        window.__rtx5DrawingManagerDownColor = colors.down;
        if (window.DrawingToolsManager) {
          window._drawingManager = new window.DrawingToolsManager(chart, series);
          if (typeof window._drawingManager.setChartColors === 'function') {
            window._drawingManager.setChartColors(colors.up, colors.down);
          }
          if (window._pendingSerializedDrawings) {
            var initPendingDrawings = window._pendingSerializedDrawings;
            window._pendingSerializedDrawings = null;
            if (typeof window._drawingManager.setSerializedDrawings === 'function') {
              window._drawingManager.setSerializedDrawings(initPendingDrawings);
            }
          }
          if (window._pendingDrawingsLocked) {
            if (typeof window._drawingManager.setDrawingsLocked === 'function') {
              window._drawingManager.setDrawingsLocked(true);
            }
          }
          if (window._pendingDrawingsHidden) {
            if (typeof window._drawingManager.setDrawingsHidden === 'function') {
              window._drawingManager.setDrawingsHidden(true);
            }
          }
          if (window._pendingStayInDrawingMode) {
            if (typeof window._drawingManager.setStayInDrawingMode === 'function') {
              window._drawingManager.setStayInDrawingMode(true);
            }
          }
        }

        try {
          if (chart && typeof chart.subscribeClick === 'function') {
            chart.subscribeClick(function(param) {
              try {
                if (!param || !param.point) return;
                if (isDrawingToolInteractionActive()) return;
                if (
                  Date.now() <= suppressNextChartClickUntil ||
                  Date.now() <= suppressChartTapUntil ||
                  (typeof window !== 'undefined' && typeof window.__rtx5SuppressChartTapUntil === 'number' && Date.now() <= window.__rtx5SuppressChartTapUntil) ||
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
        appliedChartDataDisplayDecimals = lastDisplayDecimals;
        appliedInitSignature = resolvedInitSignature;
        appliedInitConfigSig = resolvedConfigSig;
        appliedInitChartType = seriesType;
        appliedInitDisplayDecimals = lastDisplayDecimals;
        appliedInitShowLowerPane = shouldShowLowerPane;
        applyOverlayPayload(_overlayPayload);
        setLivePriceLine(lastLivePrice);
        if (lastLivePrice > 0) {
          renderFallbackRightPriceScaleLabels();
          refreshMarketPriceScaleDom();
        }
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
        dataContextSig,
        force
      ) {
        try {
          var requestHostOptions = cloneSerializableValue(opts || {}, {});
          var requestChartType = chartType || 'candles';
          var requestShowLowerPane = showLowerPane !== false;
          var requestDisplayDecimals = lastRequestedDisplayDecimals;
          if (typeof displayDecimals === 'number' && isFinite(displayDecimals) && displayDecimals >= 0) {
            requestDisplayDecimals = displayDecimals;
          }
          var requestInitSignature = typeof initSignature === 'string' ? initSignature : '';
          var requestConfigSig = typeof configSig === 'string' ? configSig : '';
          var requestDataContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
          var forceRebuild = force === true;
          var hasMatchingAppliedInit =
            !forceRebuild &&
            !!chart &&
            !!series &&
            !_pendingInit &&
            requestInitSignature !== '' &&
            requestConfigSig !== '' &&
            requestDataContextSig !== '' &&
            requestInitSignature === appliedInitSignature &&
            requestConfigSig === appliedInitConfigSig &&
            requestDataContextSig === appliedChartDataContextSig &&
            requestChartType === appliedInitChartType &&
            requestDisplayDecimals === appliedInitDisplayDecimals &&
            requestShowLowerPane === appliedInitShowLowerPane;
          if (hasMatchingAppliedInit) {
            lastInitHostOptions = requestHostOptions;
            lastRequestedDisplayDecimals = requestDisplayDecimals;
            if (Array.isArray(data) && data.length > 0 && typeof updateChartData === 'function') {
              updateChartData(data, {
                dataContextSig: requestDataContextSig,
                preserveVisibleLogicalSpan: true,
              });
            }
            chartReadyPostGeneration += 1;
            postChartReadyWhenPriceScaleHealthy(
              'init_short_circuit',
              0,
              chartReadyPostGeneration,
              requestInitSignature,
              requestConfigSig,
              requestDataContextSig
            );
            return;
          }
          chartInitRequestGeneration += 1;
          var requestInitGeneration = chartInitRequestGeneration;
          discardPendingChartDataReplacementOutsideContext(requestDataContextSig);
          lastInitHostOptions = requestHostOptions;
          lastInitChartType = requestChartType;
          lastInitShowLowerPane = requestShowLowerPane;
          lastInitSignature = requestInitSignature;
          lastInitConfigSig = requestConfigSig;
          lastInitDataContextSig = requestDataContextSig;
          if (typeof lastPostedChartGeometrySig === 'string') {
            lastPostedChartGeometrySig = '';
          }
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
          // "light theme first load" bug -- on Android, the WebView container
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

          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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
            var appliedDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
            if (typeof lastAppliedChartWidth === 'undefined' || lastAppliedChartWidth !== w || lastAppliedChartHeight !== h || lastAppliedChartDpr !== appliedDpr) {
              chart.resize(w, h);
              lastAppliedChartWidth = w;
              lastAppliedChartHeight = h;
              lastAppliedChartDpr = appliedDpr;
            }
            discardTradeLineMagnifierSources();
            updateChartPaneBackgroundLayer();
            syncVolumeSeriesPresentation(true);
            schedulePeriodSeparatorsUpdate();
            schedulePriceScaleHealthCheck('resize', false);
            scheduleRightPriceScaleLayoutRecovery('resize', 4);
            refreshOverlayDomLabels(_overlayPayload);
            if (activeTradeLineDrag && typeof renderTradeLineMagnifier === 'function') {
              renderTradeLineMagnifier();
            }
            postChartGeometry();
          }
        } catch (e) {
          postError('resizeChartViewport', e);
        }
      }

      function recoverChartSurface(width, height) {
        try {
          var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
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

          var recoverAppliedDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
          if (typeof lastAppliedChartWidth === 'undefined' || lastAppliedChartWidth !== w || lastAppliedChartHeight !== h || lastAppliedChartDpr !== recoverAppliedDpr) {
            chart.resize(w, h);
            lastAppliedChartWidth = w;
            lastAppliedChartHeight = h;
            lastAppliedChartDpr = recoverAppliedDpr;
          }
          discardTradeLineMagnifierSources();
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
          _overlayLiveAskPriceLine = null;
          _overlayLiveAskColor = null;
          _overlayLiveAskPrice = null;
          _overlayLiveAskNativeLineHidden = false;
          _lastAppliedOverlayNativeSignature = '';
          // Lightweight Charts keeps the marker primitive attached across a
          // same-series setData. Retain its handle so the next changed/empty
          // payload can update or detach it instead of leaving ghost arrows.
          applyOverlayPayload(_overlayPayload);
          if (replayModeActive && lastRawSeriesData.length > 0) {
            var replayLastBar = lastRawSeriesData[lastRawSeriesData.length - 1];
            var replayLastClose = replayLastBar
              ? (seriesType === 'line' || seriesType === 'area'
                ? Number(typeof replayLastBar.value === 'number' ? replayLastBar.value : replayLastBar.close)
                : Number(replayLastBar.close))
              : NaN;
            if (isFinite(replayLastClose) && replayLastClose > 0) {
              lastLivePrice = replayLastClose;
              lastBidPrice = replayLastClose;
            } else {
              lastLivePrice = null;
              lastBidPrice = null;
            }
            lastAskPrice = null;
            candleCountdownActive = false;
            candleCountdownLiveDataActive = false;
          }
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

      // ResizeObserver -- auto-resize the chart when the WebView container
      // dimensions change (orientation, tab switch, delayed layout).
      // Also catches the zero-dimension -> real-dimension transition.
      try {
        if (typeof ResizeObserver === 'function') {
          var _resizeObserver = new ResizeObserver(function(entries) {
          var docHidden = typeof document !== 'undefined' && !!document.hidden;
          if (docHidden || (!chartRuntimeActive && !_pendingInit)) {
            _pendingResizeOnResume = true;
            return;
          }
          var entry = entries[0];
          if (!entry) return;
          if (
            chartRuntimeActive &&
            !_chartCollapsedForHiddenAndroid &&
            entry.contentRect.width > 32 &&
            entry.contentRect.height > 32
          ) {
            rememberHostViewportSize(entry.contentRect.width, entry.contentRect.height);
          }
          var viewportSize = resolveChartViewportSize(entry.contentRect.width, entry.contentRect.height);
          var w = viewportSize.width;
          var h = viewportSize.height;
          if (w > 0 && h > 0) {
            if (_pendingInit) {
              // Container just got real dimensions -- run the deferred init.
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
              // Chart exists -- just resize it to match.
              try {
                var observerAppliedDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
                if (typeof lastAppliedChartWidth === 'undefined' || lastAppliedChartWidth !== w || lastAppliedChartHeight !== h || lastAppliedChartDpr !== observerAppliedDpr) {
                  chart.resize(w, h);
                  lastAppliedChartWidth = w;
                  lastAppliedChartHeight = h;
                  lastAppliedChartDpr = observerAppliedDpr;
                }
                discardTradeLineMagnifierSources();
                updateChartPaneBackgroundLayer();
                syncVolumeSeriesPresentation();
                schedulePeriodSeparatorsUpdate();
                schedulePriceScaleHealthCheck('resize_observer', false);
                scheduleRightPriceScaleLayoutRecovery('resize_observer', 4);
                refreshOverlayDomLabels(_overlayPayload);
                if (activeTradeLineDrag && typeof renderTradeLineMagnifier === 'function') {
                  renderTradeLineMagnifier();
                }
                postChartGeometry();
              } catch(_) {}
            }
          }
        });
        var chartElForResize = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
        if (chartElForResize) _resizeObserver.observe(chartElForResize);
        } else {
          window.addEventListener('resize', function() {
            var docHidden = typeof document !== 'undefined' && !!document.hidden;
            if (docHidden || (!chartRuntimeActive && !_pendingInit)) {
              _pendingResizeOnResume = true;
              return;
            }
            var chartElForWindowResize = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
            var rawW = (chartElForWindowResize && chartElForWindowResize.clientWidth) || window.innerWidth || 0;
            var rawH = (chartElForWindowResize && chartElForWindowResize.clientHeight) || window.innerHeight || 0;
            if (chartRuntimeActive && !_chartCollapsedForHiddenAndroid && rawW > 32 && rawH > 32) {
              rememberHostViewportSize(rawW, rawH);
            }
            var viewportSize = resolveChartViewportSize(rawW, rawH);
            var w = viewportSize.width;
            var h = viewportSize.height;
            if (w > 0 && h > 0) {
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
              } else if (chart) {
                try {
                  var windowAppliedDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
                  if (typeof lastAppliedChartWidth === 'undefined' || lastAppliedChartWidth !== w || lastAppliedChartHeight !== h || lastAppliedChartDpr !== windowAppliedDpr) {
                    chart.resize(w, h);
                    lastAppliedChartWidth = w;
                    lastAppliedChartHeight = h;
                    lastAppliedChartDpr = windowAppliedDpr;
                  }
                  updateChartPaneBackgroundLayer();
                  syncVolumeSeriesPresentation();
                  schedulePeriodSeparatorsUpdate();
                  schedulePriceScaleHealthCheck('window_resize', false);
                  scheduleRightPriceScaleLayoutRecovery('window_resize', 4);
                  refreshOverlayDomLabels(_overlayPayload);
                  postChartGeometry();
                } catch (_) {}
              }
            }
          });
        }
        window.addEventListener('orientationchange', function() {
          discardTradeLineMagnifierSources();
          if (activeTradeLineDrag && typeof scheduleTradeLineDragDomRefresh === 'function') {
            scheduleTradeLineDragDomRefresh();
          }
        });
      } catch(_) {
        // ResizeObserver not available on very old WebViews -- the rAF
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
        if (typeof window !== 'undefined' && window && window.__rtx5ConserveChartMemory === true) {
          cachedChartContextSnapshots = Object.create(null);
          cachedChartContextLru = [];
          return false;
        }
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
            ? Math.min(2, CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY)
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
            if (!replayModeActive) {
              updateCachedChartContextSnapshotWithDatum(
                lastInitDataContextSig,
                seriesType,
                normalized,
                lastDisplayDecimals
              );
            }
            return normalized;
          }
        }

        lastRawSeriesData.push(normalized);
        if (lastRawSeriesData.length > 4500) {
          lastRawSeriesData.splice(0, lastRawSeriesData.length - 4000);
        }
        if (!replayModeActive) {
          updateCachedChartContextSnapshotWithDatum(
            lastInitDataContextSig,
            seriesType,
            normalized,
            lastDisplayDecimals
          );
        }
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
          var updateOptions = options && typeof options === 'object' ? options : {};
          if (replayModeActive && updateOptions.replayMode !== true) {
            return false;
          }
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
          var previousDataContextSig = appliedChartDataContextSig || lastInitDataContextSig || '';
          var previousDisplayDecimals =
            typeof appliedChartDataDisplayDecimals === 'number' && isFinite(appliedChartDataDisplayDecimals)
              ? appliedChartDataDisplayDecimals
              : (typeof previousDisplayDecimalsBeforeChange === 'number' && isFinite(previousDisplayDecimalsBeforeChange)
                ? previousDisplayDecimalsBeforeChange
                : lastDisplayDecimals);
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
            if (mapped.length > 0) {
              appliedChartDataDisplayDecimals = lastDisplayDecimals;
            } else if (previousDataContextSig !== paintedDataContextSig) {
              appliedChartDataDisplayDecimals = null;
            }
          }
          if (paintedDataContextSig && !replayModeActive && updateOptions.replayMode !== true) {
            try {
              // Cache the outgoing context when switching away (including iOS cold-switch
              // clears where mapped.length === 0) instead of duplicating the currently active
              // context (already held in lastRawSeriesData), preserving LRU slots for inactive
              // contexts.
              var hasIncomingReplacementData = mapped.length > 0 && paintedDataContextSig;
              if (
                previousDataContextSig &&
                previousDataContextSig !== paintedDataContextSig &&
                previousRawSeriesData.length > 0
              ) {
                rememberCachedChartContextSnapshot(
                  previousDataContextSig,
                  seriesType,
                  previousRawSeriesData,
                  typeof previousDisplayDecimals === 'number'
                    ? previousDisplayDecimals
                    : lastDisplayDecimals
                );
              }
              if (hasIncomingReplacementData && cachedChartContextSnapshots[paintedDataContextSig]) {
                delete cachedChartContextSnapshots[paintedDataContextSig];
                var activeLruIdx = cachedChartContextLru.indexOf(paintedDataContextSig);
                if (activeLruIdx >= 0) {
                  cachedChartContextLru.splice(activeLruIdx, 1);
                }
              }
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
            if (_chartCollapsedForHiddenAndroid) {
              _collapsedVisibleLogicalRange = null;
            }
            postChartDataPainted(paintedDataContextSig, paintToken);
          }
          // Area direction is presentation-only. Keep it downstream from the
          // successful data-paint acknowledgement and contain any unexpected
          // failure so style refresh work can never strand native loading.
          try {
            refreshAreaSeriesDirection(true);
          } catch (_areaDirectionRefreshError) {}
          if (window._drawingManager && typeof window._drawingManager.refreshForDataUpdate === 'function') {
            try { window._drawingManager.refreshForDataUpdate(); } catch (_drawingDataRefreshErr) {}
          } else if (window._drawingManager && typeof window._drawingManager.refreshCrosshairData === 'function') {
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
            // setData can disturb the fixed scale -- reassert the user's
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
          if (mapped.length > 0) {
            renderFallbackRightPriceScaleLabels();
            refreshMarketPriceScaleDom();
          } else {
            renderFallbackRightPriceScaleLabels();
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
          _overlayLiveAskPriceLine = null;
          _overlayLiveAskColor = null;
          _overlayLiveAskPrice = null;
          _overlayLiveAskNativeLineHidden = false;
          _lastAppliedOverlayNativeSignature = '';
          // Do not drop the live marker handle here: setData preserves the
          // primitive and dropping only our reference would make it impossible
          // to detach before attaching the next history payload.
          if (!suppressContextOverlayRebuild && _overlayPayload) {
            applyOverlayPayload(_overlayPayload);
          }
          if ((replayModeActive || (updateOptions && updateOptions.replayMode === true)) && lastRawSeriesData.length > 0) {
            var replayLastBar = lastRawSeriesData[lastRawSeriesData.length - 1];
            var replayLastClose = replayLastBar
              ? (seriesType === 'line' || seriesType === 'area'
                ? Number(typeof replayLastBar.value === 'number' ? replayLastBar.value : replayLastBar.close)
                : Number(replayLastBar.close))
              : NaN;
            if (isFinite(replayLastClose) && replayLastClose > 0) {
              lastLivePrice = replayLastClose;
              lastBidPrice = replayLastClose;
            } else {
              lastLivePrice = null;
              lastBidPrice = null;
            }
            lastAskPrice = null;
            candleCountdownActive = false;
            candleCountdownLiveDataActive = false;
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
          if (window._drawingManager && typeof window._drawingManager.refreshForDataUpdate === 'function') {
            try { window._drawingManager.refreshForDataUpdate(); } catch (_drawingPostDataRefreshErr) {}
          }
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
        activeHorizontalScrollGesture = false;
        horizontalScrollMotionActive = false;
        verticalPricePanGestureActive = false;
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
      // pending orders, SL/TP lines, drawings (shared across all 9 timeframes of the same symbol),
      // and the live price stay on screen through the swap instead of blinking off: updateChartData
      // redraws kept price lines and re-projects drawing anchors right after setData. Only bar-time
      // execution markers and trade-history arrows are cleared until native sends the new set.
      function clearChartTimeframePresentationForActivation() {
        // Immediately clear stale volume bars before switching timeframes so old
        // timeframe volume never flashes on the incoming chart.
        if (typeof volumeSeries !== 'undefined' && volumeSeries) {
          try { volumeSeries.setData([]); } catch (_volTfClearErr) {}
        }
        frozenCandleCountdownRemainingSeconds = null;
        activeHorizontalScrollGesture = false;
        horizontalScrollMotionActive = false;
        verticalPricePanGestureActive = false;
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
        // Keep persisted symbol drawings across timeframe switches (M1..MN), only stopping
        // any unfinished in-progress drawing gesture so anchors re-project cleanly on setData.
        if (
          window._drawingManager &&
          typeof window._drawingManager._stopAllTools === 'function'
        ) {
          try {
            window._drawingManager._stopAllTools();
          } catch (_drawingTimeframeStopError) {}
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
      var lastTickPriceScaleHealthCheckAt = 0;
      var lastTickOverlayDomRefreshAt = 0;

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
        var tickNowMs = Date.now();
        if (!isChartMotionActive && (appendedNewBar || tickNowMs - lastTickPriceScaleHealthCheckAt >= 1500)) {
          lastTickPriceScaleHealthCheckAt = tickNowMs;
          schedulePriceScaleHealthCheck('tick_update', false);
        }
        currentSeriesLength = lastRawSeriesData.length;
        // Period separator X coordinates only shift when a new bar appends or the viewport pans;
        // skipping redundant SVG + getBoundingClientRect passes on in-bar ticks eliminates per-tick jank.
        if (!isChartMotionActive && appendedNewBar) {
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
          var hasTickOverlayNodes = Boolean(
            _overlayPayload && (
              (_overlayPayload.priceLines && _overlayPayload.priceLines.length > 0) ||
              (_overlayPayload.tradeHistorySegments && _overlayPayload.tradeHistorySegments.length > 0) ||
              (_overlayPayload.markers && _overlayPayload.markers.length > 0)
            )
          );
          if (hasTickOverlayNodes && (appendedNewBar || tickNowMs - lastTickOverlayDomRefreshAt >= 120)) {
            lastTickOverlayDomRefreshAt = tickNowMs;
            refreshOverlayDomLabelsWhenIdle(_overlayPayload);
          }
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
        // Retained behind another tab on Android, document.hidden can stay
        // false while chartRuntimeActive is false. Never schedule rAF or
        // fallback repaint work then; the newest pending tick is kept and
        // flushed by syncChartRuntimeTimers when the chart becomes active.
        if (!chartRuntimeActive || document.hidden) return;
        if (tickFlushHandle || tickFlushFallbackHandle) return;
        // Android WebView can postpone or drop a requested animation frame
        // during tab/background transitions. Keep rAF as the fast paint path,
        // but guarantee that the newest coalesced candle+Bid transaction cannot
        // leave a non-zero handle blocking every later quote indefinitely.
        tickFlushFallbackHandle = setTimeout(
          flushPendingTick,
          LIVE_TICK_FLUSH_FALLBACK_MS
        );
        // Under low-RAM Android memory conservation, skip arming 60Hz Chromium
        // Choreographer rAF callbacks on every tick so ExternalBeginFrameSourceAndroid
        // doFrame JNI exits do not stall on ART GC safepoints (RTX5-MOBILE-3Q);
        // the bounded LIVE_TICK_FLUSH_FALLBACK_MS timer flushes the coalesced tick.
        if (isAndroidWebView && window.__rtx5ConserveChartMemory === true) {
          return;
        }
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
          // A frame/timer queued just before a tab switch fired late: keep the
          // newest pending tick for the clean flush on chart reactivation.
          if (!chartRuntimeActive || document.hidden) return;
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
          var askLineUpdated = false;
          if (typeof pending.liveAsk === 'number' && isFinite(pending.liveAsk) && pending.liveAsk > 0) {
            lastAskPrice = pending.liveAsk;
            if (_overlayLiveAskPriceLine) {
              if (pending.hasShowAskPriceLineFlag === true && pending.showAskPriceLine === false) {
                if (typeof removeOverlayLiveAskPriceLine === 'function') {
                  removeOverlayLiveAskPriceLine();
                  askLineUpdated = true;
                }
              } else {
                _overlayLiveAskPrice = pending.liveAsk;
                try {
                  _overlayLiveAskPriceLine.applyOptions({ price: pending.liveAsk });
                  askLineUpdated = true;
                } catch (_askPriceLineErr) {}
              }
            } else if (
              pending.showAskPriceLine === true &&
              typeof ensureOverlayLiveAskPriceLine === 'function'
            ) {
              askLineUpdated = ensureOverlayLiveAskPriceLine(pending.liveAsk, pending.askLineColor) === true;
            }
          } else if (
            pending.hasShowAskPriceLineFlag === true &&
            pending.showAskPriceLine === false &&
            _overlayLiveAskPriceLine &&
            typeof removeOverlayLiveAskPriceLine === 'function'
          ) {
            removeOverlayLiveAskPriceLine();
            askLineUpdated = true;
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
          } else if (askLineUpdated && typeof scheduleMarketPriceScaleDomOnly === 'function') {
            scheduleMarketPriceScaleDomOnly();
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
        if (replayModeActive) return;
        if (!tick || typeof tick.time !== 'number') return;
        try {
          chartDebugLog('[WEBVIEW-CANDLE] updateTick_queued', { time: tick.time });
        } catch (_logErr) {}
        pendingTick = { tick: tick };
        schedulePendingTickFlush();
      }

      /**
       * IMPORTANT -- DO NOT SEPARATE OR BYPASS THIS ATOMIC WEBVIEW TRANSACTION.
       * Native has already placed the latest backend Bid into the forming
       * candle's close. This function deliberately reads the ONE live Bid line
       * from that accepted candle, then queues the candle and line together.
       * As the backend Bid rises or falls, both must move up or down in the same
       * rendered revision. Updating either one through a separate path can make
       * the line freeze or display a price that does not match the live candle.
       */
      function updateLiveTick(update) {
        if (replayModeActive) return;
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
          hasShowAskPriceLineFlag: typeof update.showAskPriceLine === 'boolean',
          showAskPriceLine: update.showAskPriceLine === true,
          askLineColor: typeof update.askLineColor === 'string' && update.askLineColor ? update.askLineColor : null,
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
        if (!chartRuntimeActive || document.hidden) {
          // Deferred while this retained chart is behind another tab (or the
          // app is backgrounded). pendingTick above stays queued and is
          // flushed when setChartRuntimeActive(true) resyncs the timers.
        } else {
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
      // if it doesn't exist yet. Safe to call repeatedly -- no-ops once the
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
      // applyOptions on the price-line instance we own -- never on the main
      // series -- so it can't trigger a history redraw. If applyOptions
      // fails (e.g. the series was torn down underneath) we null the ref
      // so the next tick recreates a fresh instance on the live series.
      function refreshDirectionPriceLine() {
        if (!directionPriceLineVisible || marketPriceLinesVisible) {
          if (directionPriceLine && series) {
            try { series.removePriceLine(directionPriceLine); } catch (_e) {}
            directionPriceLine = null;
          }
          return;
        }
        if (!_liveBar || typeof _liveBar.close !== 'number') return;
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

      // Current move magnitude for the active bar (|close - open|). This is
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
        if (!line || marketPriceLineRefs.length === 0) return;
        var next = [];
        for (var i = 0; i < marketPriceLineRefs.length; i++) {
          if (marketPriceLineRefs[i] !== line) {
            next.push(marketPriceLineRefs[i]);
          }
        }
        marketPriceLineRefs = next;
      }

      function removeMarketPriceLine(line) {
        if (!line) return null;
        if (series) {
          try { series.removePriceLine(line); } catch (_e) {}
        }
        forgetMarketPriceLine(line);
        return null;
      }

      function clearMarketPriceLineRefs() {
        if (series) {
          for (var i = 0; i < marketPriceLineRefs.length; i++) {
            try { series.removePriceLine(marketPriceLineRefs[i]); } catch (_e) {}
          }
        }
        marketPriceLineRefs = [];
        bidPriceLine = null;
        askPriceLine = null;
      }

      function detachMarketPriceLineRefsAfterSeriesReset() {
        marketPriceLineRefs = [];
        bidPriceLine = null;
        askPriceLine = null;
      }

      function makeMarketPriceLineOptions(price, color) {
        return {
          price: price,
          color: color,
          lineWidth: 1,
          lineStyle: LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Solid : 0,
          lineVisible: true,
          axisLabelVisible: false,
          title: '',
        };
      }

      function createMarketPriceLine(price, color) {
        if (!series) return null;
        return trackMarketPriceLine(series.createPriceLine(makeMarketPriceLineOptions(price, color)));
      }

      function normalizeMarketPriceLinePrice(price) {
        if (typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return null;
        }
        // Keep the exact Bid for the line coordinate so sub-display-precision
        // ticks move with the forming candle. The right badge still formats
        // this raw value through formatMarketPriceScaleBadgeLabel().
        return price;
      }

      function normalizeCandleCountdownTimeframe(timeframe) {
        var raw = String(timeframe == null ? '' : timeframe).trim();
        if (!raw) return null;
        var caseSensitiveAliases = {
          '1m': 'M1',
          '5m': 'M5',
          '15m': 'M15',
          '30m': 'M30',
          '1h': 'H1',
          '4h': 'H4',
          '1d': 'D1',
          '1w': 'W1',
          '1M': 'MN',
        };
        if (caseSensitiveAliases[raw]) return caseSensitiveAliases[raw];

        var aliases = {
          '1': 'M1',
          '5': 'M5',
          '15': 'M15',
          '30': 'M30',
          '60': 'H1',
          '240': 'H4',
          'M1': 'M1',
          'M5': 'M5',
          'M15': 'M15',
          'M30': 'M30',
          'H1': 'H1',
          'H4': 'H4',
          'D1': 'D1',
          'W1': 'W1',
          'MN': 'MN',
          'MN1': 'MN',
          'MONTH': 'MN',
          'MONTHLY': 'MN',
          '1MIN': 'M1',
          '5MIN': 'M5',
          '15MIN': 'M15',
          '30MIN': 'M30',
          '1H': 'H1',
          '4H': 'H4',
          '1D': 'D1',
          '1W': 'W1',
          '1MO': 'MN',
        };
        var normalized = aliases[raw.toUpperCase()] || null;
        return normalized && Object.prototype.hasOwnProperty.call(CANDLE_COUNTDOWN_FIXED_SECONDS, normalized)
          ? normalized
          : null;
      }

      function normalizeCandleCountdownBarTimeSeconds(value) {
        var numeric = Number(value);
        if (!isFinite(numeric) || numeric <= 0) return null;
        if (numeric > 4.2e10) numeric = numeric / 1000;
        return Math.floor(numeric);
      }

      function resolveCandleCountdownBucketStartSeconds(barTime, timeframe) {
        var normalizedTimeframe = normalizeCandleCountdownTimeframe(timeframe);
        var barTimeSeconds = normalizeCandleCountdownBarTimeSeconds(barTime);
        if (!normalizedTimeframe || barTimeSeconds === null) return null;

        var barDate = new Date(barTimeSeconds * 1000);
        if (normalizedTimeframe === 'MN') {
          return Math.floor(Date.UTC(barDate.getUTCFullYear(), barDate.getUTCMonth(), 1) / 1000);
        }
        if (normalizedTimeframe === 'D1' || normalizedTimeframe === 'W1') {
          var dayStartSeconds = Math.floor(Date.UTC(
            barDate.getUTCFullYear(),
            barDate.getUTCMonth(),
            barDate.getUTCDate()
          ) / 1000);
          if (normalizedTimeframe === 'W1') {
            var daysSinceMonday = (barDate.getUTCDay() + 6) % 7;
            return dayStartSeconds - daysSinceMonday * 24 * 60 * 60;
          }
          return dayStartSeconds;
        }

        var intervalSeconds = CANDLE_COUNTDOWN_FIXED_SECONDS[normalizedTimeframe];
        if (typeof intervalSeconds !== 'number' || !isFinite(intervalSeconds) || intervalSeconds <= 0) {
          return null;
        }
        return Math.floor(barTimeSeconds / intervalSeconds) * intervalSeconds;
      }

      function resolveCandleCountdownCloseTimeMs(barTime, timeframe) {
        var normalizedTimeframe = normalizeCandleCountdownTimeframe(timeframe);
        var bucketStartSeconds = resolveCandleCountdownBucketStartSeconds(barTime, normalizedTimeframe);
        if (!normalizedTimeframe || bucketStartSeconds === null) return null;

        if (normalizedTimeframe === 'MN') {
          var barDate = new Date(bucketStartSeconds * 1000);
          return Date.UTC(barDate.getUTCFullYear(), barDate.getUTCMonth() + 1, 1);
        }

        var intervalSeconds = CANDLE_COUNTDOWN_FIXED_SECONDS[normalizedTimeframe];
        if (typeof intervalSeconds !== 'number' || !isFinite(intervalSeconds) || intervalSeconds <= 0) {
          return null;
        }
        return (bucketStartSeconds + intervalSeconds) * 1000;
      }

      function isCandleCountdownLiveFeedFlowing(nowMs) {
        if (!candleCountdownLiveDataActive || lastLiveTickWallClockMs <= 0) {
          return false;
        }
        var currentTimeMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
        return (currentTimeMs - lastLiveTickWallClockMs) <= LIVE_COUNTDOWN_STALE_MS;
      }

      function getCandleCountdownRemainingSeconds(nowMs) {
        var normalizedTimeframe = normalizeCandleCountdownTimeframe(candleCountdownTimeframe);
        var barTimeSeconds = normalizeCandleCountdownBarTimeSeconds(lastBarTime);
        if (
          !normalizedTimeframe ||
          barTimeSeconds === null ||
          !candleCountdownRequestedContextSig ||
          candleCountdownRequestedContextSig !== candleCountdownSeriesContextSig
        ) return null;
        var bucketStartSeconds = resolveCandleCountdownBucketStartSeconds(
          barTimeSeconds,
          normalizedTimeframe
        );
        if (bucketStartSeconds === null) return null;
        var closeTimeMs = resolveCandleCountdownCloseTimeMs(barTimeSeconds, normalizedTimeframe);
        if (closeTimeMs === null) return null;
        var currentTimeMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
        var bucketDurationSeconds = Math.max(0, Math.round(closeTimeMs / 1000 - bucketStartSeconds));
        var remainingSeconds = Math.max(0, Math.ceil((closeTimeMs - currentTimeMs) / 1000));
        var computedRemaining = Math.min(bucketDurationSeconds, remainingSeconds);
        if (isCandleCountdownLiveFeedFlowing(currentTimeMs)) {
          frozenCandleCountdownRemainingSeconds = computedRemaining;
          return computedRemaining;
        }
        if (
          typeof frozenCandleCountdownRemainingSeconds !== 'number' ||
          !isFinite(frozenCandleCountdownRemainingSeconds)
        ) {
          frozenCandleCountdownRemainingSeconds = computedRemaining;
        }
        return frozenCandleCountdownRemainingSeconds;
      }

      function padCandleCountdownUnit(value) {
        return String(value).padStart(2, '0');
      }

      function formatCandleCountdownLabel(remainingSeconds) {
        if (typeof remainingSeconds !== 'number' || !isFinite(remainingSeconds) || remainingSeconds < 0) {
          return null;
        }
        var totalSeconds = Math.floor(remainingSeconds);
        var seconds = totalSeconds % 60;
        var totalMinutes = Math.floor(totalSeconds / 60);
        var minutes = totalMinutes % 60;
        var totalHours = Math.floor(totalMinutes / 60);
        var hours = totalHours % 24;
        var days = Math.floor(totalHours / 24);
        if (candleCountdownTimeframe === 'H1') {
          return padCandleCountdownUnit(totalMinutes) + ':' + padCandleCountdownUnit(seconds);
        }
        if (candleCountdownTimeframe === 'H4') {
          return padCandleCountdownUnit(totalHours) + ':' +
            padCandleCountdownUnit(minutes) + ':' + padCandleCountdownUnit(seconds);
        }
        if (candleCountdownTimeframe === 'D1') {
          return padCandleCountdownUnit(totalHours) + ':' +
            padCandleCountdownUnit(minutes) + ':' + padCandleCountdownUnit(seconds);
        }
        if (candleCountdownTimeframe === 'W1' || candleCountdownTimeframe === 'MN') {
          return padCandleCountdownUnit(totalHours) + ':' +
            padCandleCountdownUnit(minutes) + ':' + padCandleCountdownUnit(seconds);
        }
        if (days > 0) {
          return days + 'd ' + padCandleCountdownUnit(hours) + ':' +
            padCandleCountdownUnit(minutes) + ':' + padCandleCountdownUnit(seconds);
        }
        if (totalHours > 0) {
          return padCandleCountdownUnit(totalHours) + ':' +
            padCandleCountdownUnit(minutes) + ':' + padCandleCountdownUnit(seconds);
        }
        return padCandleCountdownUnit(totalMinutes) + ':' + padCandleCountdownUnit(seconds);
      }

      function resolveCandleCountdownLabel() {
        if (!candleCountdownActive) {
          return null;
        }
        return formatCandleCountdownLabel(getCandleCountdownRemainingSeconds(Date.now()));
      }

      function stopCandleCountdownTicker() {
        if (candleCountdownTimer !== null) {
          try { clearTimeout(candleCountdownTimer); } catch (_error) {}
          candleCountdownTimer = null;
        }
      }

      function scheduleNextCandleCountdownTick() {
        if (
          !chartRuntimeActive ||
          document.hidden ||
          !candleCountdownActive ||
          !candleCountdownTimeframe ||
          !isCandleCountdownLiveFeedFlowing(Date.now()) ||
          candleCountdownTimer !== null
        ) return;
        var delay = Math.max(50, 1000 - (Date.now() % 1000) + 16);
        candleCountdownTimer = setTimeout(function() {
          candleCountdownTimer = null;
          if (!chartRuntimeActive || document.hidden) {
            // Paused while retained behind another tab: no DOM repaint work.
          } else {
            scheduleMarketPriceScaleDomOnly();
          }
          scheduleNextCandleCountdownTick();
        }, delay);
      }

      function setCandleCountdownTimeframe(timeframe, dataContextSig) {
        candleCountdownTimeframe = normalizeCandleCountdownTimeframe(timeframe);
        candleCountdownRequestedContextSig =
          typeof dataContextSig === 'string' ? dataContextSig : '';
        frozenCandleCountdownRemainingSeconds = null;
        stopCandleCountdownTicker();
        if (candleCountdownActive && candleCountdownTimeframe) {
          scheduleNextCandleCountdownTick();
        }
        scheduleMarketPriceScaleDomOnly();
        return candleCountdownTimeframe !== null;
      }

      function setCandleCountdownActive(active) {
        // Native passes false for Renko because a price-threshold brick has no
        // timeframe close. This removes the time row below the live price line.
        candleCountdownActive = active === true;
        stopCandleCountdownTicker();
        if (candleCountdownActive && candleCountdownTimeframe) {
          scheduleNextCandleCountdownTick();
        }
        // Repaint on both transitions so a retained closed-market chart removes
        // a stale 00:00 row immediately instead of waiting for another quote.
        scheduleMarketPriceScaleDomOnly();
      }

      function setCandleCountdownLiveDataActive(active) {
        candleCountdownLiveDataActive = active === true;
        if (!candleCountdownLiveDataActive) {
          stopCandleCountdownTicker();
        } else if (candleCountdownActive && candleCountdownTimeframe) {
          scheduleNextCandleCountdownTick();
        }
        scheduleMarketPriceScaleDomOnly();
      }

      function cancelMarketPriceScaleDomRefreshSchedule() {
        if (marketPriceScaleDomRefreshRaf) {
          try { cancelAnimationFrame(marketPriceScaleDomRefreshRaf); } catch (_) {}
          marketPriceScaleDomRefreshRaf = 0;
        }
        if (marketPriceScaleDomRefreshFallbackHandle) {
          try { clearTimeout(marketPriceScaleDomRefreshFallbackHandle); } catch (_) {}
          marketPriceScaleDomRefreshFallbackHandle = 0;
        }
      }

      function flushMarketPriceScaleDomRefresh() {
        cancelMarketPriceScaleDomRefreshSchedule();
        if (!marketPriceScaleDomPending) return;
        if (isHorizontalScrollMotionActive() || verticalPricePanGestureActive) {
          // Keep the newest Bid pending; scheduleOverlayDomRefresh() is called
          // again by both horizontal and vertical gesture settlement.
          return;
        }
        marketPriceScaleDomPending = false;
        try {
          refreshMarketPriceScaleDom();
          var layer = ensureOverlayLabelLayer();
          if (layer) {
            renderMoveDirectionOverlayBadge(layer, null);
          }
        } catch (_e) {}
      }

      function scheduleMarketPriceScaleDomOnly() {
        // Quote ticks only need the live price badge/extension. Rebuilding the
        // entire trade-label layer every tick was residual chart flicker even
        // after in-place upserts (layout thrash on the overlay layer).
        marketPriceScaleDomPending = true;
        if (isHorizontalScrollMotionActive() || verticalPricePanGestureActive) {
          return;
        }
        if (marketPriceScaleDomRefreshRaf || marketPriceScaleDomRefreshFallbackHandle) {
          return;
        }
        // This badge is custom DOM and has its own paint step after the chart
        // price line moves. Guard that rAF independently so a dropped Android
        // WebView frame cannot leave the right-axis marker permanently stale.
        marketPriceScaleDomRefreshFallbackHandle = setTimeout(
          flushMarketPriceScaleDomRefresh,
          MARKET_PRICE_SCALE_DOM_FALLBACK_MS
        );
        try {
          marketPriceScaleDomRefreshRaf = requestAnimationFrame(
            flushMarketPriceScaleDomRefresh
          );
        } catch (_) {
          marketPriceScaleDomRefreshRaf = 0;
        }
      }

      function setLivePriceLine(price, shouldScheduleRefresh) {
        try {
          var normalizedPrice = normalizeMarketPriceLinePrice(price);
          var previousLivePrice = lastLivePrice;
          var liveColor = pickLivePriceColor();
          marketLiveColor = liveColor;
          lastLivePrice = normalizedPrice;
          lastBidPrice = normalizedPrice;
          if (
            normalizedPrice === null &&
            !_overlayLiveAskPriceLine &&
            !(typeof resolveActiveOverlayAskLineSpec === 'function' && resolveActiveOverlayAskLineSpec())
          ) {
            lastAskPrice = null;
          }
          marketPriceLinesVisible = lastLivePrice !== null;
          if (!series) return false;
          if (normalizedPrice === null) {
            bidPriceLine = removeMarketPriceLine(bidPriceLine);
            askPriceLine = removeMarketPriceLine(askPriceLine);
            ensureMarketPriceBadgesVisible();
            if (shouldScheduleRefresh !== false) scheduleMarketPriceScaleDomOnly();
            return true;
          }
          askPriceLine = removeMarketPriceLine(askPriceLine);
          if (bidPriceLine) {
            try {
              bidPriceLine.applyOptions(makeMarketPriceLineOptions(normalizedPrice, liveColor));
              ensureMarketPriceBadgesVisible();
              if ((!lastRawSeriesData || lastRawSeriesData.length === 0) && normalizedPrice !== null) {
                renderFallbackRightPriceScaleLabels();
              }
              if (shouldScheduleRefresh !== false) scheduleMarketPriceScaleDomOnly();
              return true;
            } catch (_e) {
              bidPriceLine = removeMarketPriceLine(bidPriceLine);
            }
          }
          bidPriceLine = removeMarketPriceLine(bidPriceLine);
          bidPriceLine = createMarketPriceLine(normalizedPrice, liveColor);
          if (!bidPriceLine) {
            return false;
          }
          ensureMarketPriceBadgesVisible();
          if ((!lastRawSeriesData || lastRawSeriesData.length === 0) && normalizedPrice !== null) {
            renderFallbackRightPriceScaleLabels();
          }
          if (shouldScheduleRefresh !== false) scheduleMarketPriceScaleDomOnly();
          return true;
        } catch (e) {
          postError('setLivePriceLine', e);
          return false;
        }
      }

      // Reject a delayed native command after a symbol, timeframe, broker, or
      // account switch. Closed markets have no future tick to heal a stale
      // ordering mistake, so the context check is part of the bridge contract.
      function setLivePriceLineForContext(
        price,
        dataContextSig,
        revision,
        shouldScheduleRefresh,
        retryCount
      ) {
        var requestedContextSig = typeof dataContextSig === 'string' ? dataContextSig : '';
        if (!requestedContextSig || requestedContextSig !== lastInitDataContextSig) {
          return false;
        }
        var requestedRevision = Number(revision);
        var hasRequestedRevision = isFinite(requestedRevision) && requestedRevision > 0;
        if (hasRequestedRevision && requestedRevision < lastAppliedLiveTickRevision) {
          return false;
        }
        if (hasRequestedRevision && requestedRevision === lastAppliedLiveTickRevision) {
          return normalizeMarketPriceLinePrice(price) === lastLivePrice;
        }
        var synchronized = setLivePriceLine(price, shouldScheduleRefresh) === true;
        if (synchronized && hasRequestedRevision) {
          lastAppliedLiveTickRevision = requestedRevision;
        } else if (!synchronized && hasRequestedRevision) {
          var contextLineRetryCount = typeof retryCount === 'number' ? retryCount : 0;
          if (contextLineRetryCount < LIVE_TICK_LINE_RETRY_LIMIT) {
            setTimeout(function() {
              setLivePriceLineForContext(
                price,
                requestedContextSig,
                requestedRevision,
                shouldScheduleRefresh,
                contextLineRetryCount + 1
              );
            }, LIVE_TICK_FLUSH_FALLBACK_MS);
          }
        }
        return synchronized;
      }

      function setBidPriceLine(price, shouldScheduleRefresh) {
        setLivePriceLine(price, shouldScheduleRefresh);
      }

      function setAskPriceLine(price, shouldScheduleRefresh) {
        lastAskPrice = null;
        if (series) {
          askPriceLine = removeMarketPriceLine(askPriceLine);
        }
        if (shouldScheduleRefresh !== false) {
          ensureMarketPriceBadgesVisible();
          scheduleOverlayDomRefresh();
        }
      }

      function setMarketPriceLines(bid, ask) {
        if (typeof ask === 'number' && isFinite(ask) && ask > 0) {
          lastAskPrice = ask;
        }
        setLivePriceLine(bid);
      }

      function clearMarketPriceLines() {
        lastLivePrice = null;
        lastBidPrice = null;
        lastAskPrice = null;
        lastLiveTickWallClockMs = 0;
        frozenCandleCountdownRemainingSeconds = null;
        marketPriceLinesVisible = false;
        if (series) {
          bidPriceLine = removeMarketPriceLine(bidPriceLine);
          askPriceLine = removeMarketPriceLine(askPriceLine);
        }
        ensureMarketPriceBadgesVisible();
        scheduleOverlayDomRefresh();
      }

      // Re-tint the live price line in place when the active candle flips
      // direction mid-bucket. Uses the current bull/bear candle colors.
      // We intentionally don't touch the candle series' or move-bars' own
      // options -- applyOptions on the main series can cause a full redraw
      // of the data, which was blanking history on some rebuilds.
      function refreshBidPriceLineColor() {
        if (!bidPriceLine) return;
        var liveColor = pickLivePriceColor();
        if (marketLiveColor === liveColor) return;
        marketLiveColor = liveColor;
        try {
          bidPriceLine.applyOptions({
            color: liveColor,
            axisLabelColor: liveColor,
            axisLabelVisible: false,
          });
        } catch (_e) {}
      }

      function ensureDrawingToolsManagerInitialized() {
        try {
          if (window._drawingManager || !chart || !series) {
            return Boolean(window._drawingManager);
          }
          if (typeof window.DrawingToolsManager === 'function') {
            window._drawingManager = new window.DrawingToolsManager(chart, series);
            if (window._drawingManager && typeof window._drawingManager.setCrosshairConfig === 'function') {
              window._drawingManager.setCrosshairConfig(Object.assign({}, customCrosshairConfig || {}, {
                upColor: window.__rtx5DrawingManagerUpColor,
                downColor: window.__rtx5DrawingManagerDownColor,
              }));
            }
            if (
              window._drawingManager &&
              typeof window._drawingManager.setShowObjectDescriptions === 'function'
            ) {
              window._drawingManager.setShowObjectDescriptions(
                window.__rtx5ShowObjectDescriptions !== false
              );
            }
            return true;
          }
        } catch (_dtErr) {}
        return false;
      }
      function setDrawingTool(tool, options) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setActiveTool === 'function') {
          window._drawingManager.setActiveTool(tool, false, options);
          if (isDrawingToolInteractionActive() && stopVerticalPanGlideHook) {
            stopVerticalPanGlideHook();
          }
        }
      }
      function clearDrawings() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.removeAllDrawings === 'function') {
          window._drawingManager.removeAllDrawings();
        }
      }
      function undoDrawingAction() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.undoDrawingAction === 'function') {
          window._drawingManager.undoDrawingAction();
        }
      }
      function redoDrawingAction() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.redoDrawingAction === 'function') {
          window._drawingManager.redoDrawingAction();
        }
      }
      function setSerializedDrawings(drawings) {
        if (Array.isArray(drawings) && drawings.length > 0) {
          ensureDrawingToolsManagerInitialized();
        }
        if (window._drawingManager && typeof window._drawingManager.setSerializedDrawings === 'function') {
          window._drawingManager.setSerializedDrawings(drawings);
        }
      }
      function publishSerializedDrawings() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.publishDrawingsToHost === 'function') {
          window._drawingManager.publishDrawingsToHost();
        }
      }
      function applyDrawingTextEdit(recordId, text) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.applyTextRecordEdit === 'function') {
          window._drawingManager.applyTextRecordEdit(recordId, text);
        }
      }
      function cancelDrawingTextEdit(recordId) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.cancelTextRecordEdit === 'function') {
          window._drawingManager.cancelTextRecordEdit(recordId);
        }
      }
      function setDrawingsLocked(locked) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setDrawingsLocked === 'function') {
          window._drawingManager.setDrawingsLocked(locked);
        }
      }
      function setDrawingsHidden(hidden) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setDrawingsHidden === 'function') {
          window._drawingManager.setDrawingsHidden(hidden);
        }
      }
      function updateDrawingById(drawingId, patch) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.updateDrawingById === 'function') {
          return window._drawingManager.updateDrawingById(drawingId, patch);
        }
        return false;
      }
      function updateSelectedDrawing(patch) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.updateSelectedDrawing === 'function') {
          return window._drawingManager.updateSelectedDrawing(patch);
        }
        return false;
      }
      function duplicateSelectedDrawing() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.duplicateSelectedDrawing === 'function') {
          return window._drawingManager.duplicateSelectedDrawing();
        }
        return false;
      }
      function removeSelectedDrawing() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.removeSelectedDrawing === 'function') {
          window._drawingManager.removeSelectedDrawing();
        }
      }
      function clearDrawingSelection() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.clearDrawingSelection === 'function') {
          window._drawingManager.clearDrawingSelection();
        }
      }
      function setSelectedDrawingLocked(locked) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setSelectedDrawingLocked === 'function') {
          window._drawingManager.setSelectedDrawingLocked(locked);
        }
      }
      function setSelectedDrawingHidden(hidden) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setSelectedDrawingHidden === 'function') {
          window._drawingManager.setSelectedDrawingHidden(hidden);
        }
      }
      function unlockAllDrawings() {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.unlockAllDrawings === 'function') {
          window._drawingManager.unlockAllDrawings();
        }
      }
      function setShowObjectDescriptions(enabled) {
        window.__rtx5ShowObjectDescriptions = enabled !== false;
        if (
          window._drawingManager &&
          typeof window._drawingManager.setShowObjectDescriptions === 'function'
        ) {
          window._drawingManager.setShowObjectDescriptions(window.__rtx5ShowObjectDescriptions);
        }
      }
      function setStayInDrawingMode(sticky) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setStayInDrawingMode === 'function') {
          window._drawingManager.setStayInDrawingMode(sticky);
        }
      }
      function setDrawingMagnetMode(enabled) {
        ensureDrawingToolsManagerInitialized();
        if (window._drawingManager && typeof window._drawingManager.setCrosshairConfig === 'function') {
          window._drawingManager.setCrosshairConfig({
            snap: {
              enabled: enabled === true,
              type: enabled === true ? 'ohlc-nearest' : 'none',
              thresholdPx: ${CHART_DRAWING_MAGNET_THRESHOLD_PX}
            }
          });
        }
      }
      function setVerticalScrollingLocked(locked) {
        verticalScrollingLocked = locked === true;
      }
      function zoomChart() {
        if (window._drawingManager && typeof window._drawingManager.zoomToFit === 'function') {
          window._drawingManager.zoomToFit();
        }
      }
      // -- Position / Trade Level Lines ------------------------------
      // Manages entry price, TP, and SL horizontal lines on the chart.
      // Called from React Native whenever positions change or the user
      // toggles the "Show Trade Levels" setting.
      var _positionLinesArr = [];
      var _overlayLiveAskPriceLine = null;
      var _overlayLiveAskColor = null;
      var _overlayLiveAskPrice = null;
      var _overlayLiveAskNativeLineHidden = false;

      function resolveActiveOverlayAskLineSpec() {
        var fallbackPayloadAskLine = null;
        if (!_overlayLiveAskPriceLine) {
          var payloadLines =
            typeof _overlayPayload === 'object' &&
            _overlayPayload &&
            Array.isArray(_overlayPayload.priceLines)
              ? _overlayPayload.priceLines
              : null;
          if (payloadLines) {
            for (var pIdx = 0; pIdx < payloadLines.length; pIdx += 1) {
              var candidate = payloadLines[pIdx];
              if (candidate && candidate.id === 'live-ask') {
                fallbackPayloadAskLine = candidate;
                break;
              }
            }
          }
          if (!fallbackPayloadAskLine) {
            return null;
          }
        }
        var fallbackPrice =
          fallbackPayloadAskLine &&
          typeof fallbackPayloadAskLine.price === 'number' &&
          isFinite(fallbackPayloadAskLine.price) &&
          fallbackPayloadAskLine.price > 0
            ? fallbackPayloadAskLine.price
            : null;
        var effectiveAsk =
          typeof lastAskPrice === 'number' && isFinite(lastAskPrice) && lastAskPrice > 0
            ? lastAskPrice
            : (typeof _overlayLiveAskPrice === 'number' && isFinite(_overlayLiveAskPrice) && _overlayLiveAskPrice > 0
              ? _overlayLiveAskPrice
              : fallbackPrice);
        if (effectiveAsk === null) {
          return null;
        }
        var fallbackColor =
          fallbackPayloadAskLine && typeof fallbackPayloadAskLine.color === 'string' && fallbackPayloadAskLine.color
            ? fallbackPayloadAskLine.color
            : null;
        return {
          price: effectiveAsk,
          color:
            _overlayLiveAskColor ||
            fallbackColor ||
            (typeof barDownColor === 'string' && barDownColor) ||
            '#EF5350',
        };
      }

      function isMarketAskLineAtMaxMinimization() {
        if (
          typeof manualPriceScaleRangeActive !== 'boolean' ||
          !manualPriceScaleRangeActive ||
          typeof manualVerticalPanLockedRange !== 'object' ||
          !manualVerticalPanLockedRange ||
          typeof manualPriceScaleReferenceSpan !== 'number' ||
          !isFinite(manualPriceScaleReferenceSpan) ||
          manualPriceScaleReferenceSpan <= 0
        ) {
          return false;
        }
        var lockedFrom = Number(manualVerticalPanLockedRange.from);
        var lockedTo = Number(manualVerticalPanLockedRange.to);
        if (!isFinite(lockedFrom) || !isFinite(lockedTo)) {
          return false;
        }
        var currentSpan = Math.abs(lockedTo - lockedFrom);
        if (!(currentSpan > 0)) {
          return false;
        }
        var boundOctaves =
          typeof MT5_PRICE_SCALE_BOUND_OCTAVES === 'number' && isFinite(MT5_PRICE_SCALE_BOUND_OCTAVES)
            ? MT5_PRICE_SCALE_BOUND_OCTAVES
            : 4;
        var maxSpan = manualPriceScaleReferenceSpan * Math.pow(2, boundOctaves);
        if (!(maxSpan > 0) || currentSpan < maxSpan * 0.99) {
          return false;
        }
        // Only suppress Ask at max minimization when Bid and Ask have actually
        // collapsed together vertically (< 2px). A low starting referenceSpan
        // (e.g. quiet M1 chart or restored stretched range) must never hide a
        // clearly separated Ask line.
        var askSpec = typeof resolveActiveOverlayAskLineSpec === 'function'
          ? resolveActiveOverlayAskLineSpec()
          : null;
        if (
          askSpec &&
          typeof lastLivePrice === 'number' &&
          isFinite(lastLivePrice) &&
          lastLivePrice > 0 &&
          typeof series === 'object' &&
          series &&
          typeof series.priceToCoordinate === 'function'
        ) {
          var bidCoord = series.priceToCoordinate(lastLivePrice);
          var askCoord = series.priceToCoordinate(askSpec.price);
          if (
            typeof bidCoord === 'number' &&
            isFinite(bidCoord) &&
            typeof askCoord === 'number' &&
            isFinite(askCoord) &&
            Math.abs(bidCoord - askCoord) >= 2
          ) {
            return false;
          }
        }
        return true;
      }

      function syncOverlayLiveAskNativeLineVisibility(hidden) {
        var nextHidden = hidden === true;
        if (!_overlayLiveAskPriceLine) {
          _overlayLiveAskNativeLineHidden = false;
          return;
        }
        if (_overlayLiveAskNativeLineHidden === nextHidden) {
          return;
        }
        _overlayLiveAskNativeLineHidden = nextHidden;
        try {
          _overlayLiveAskPriceLine.applyOptions({ lineVisible: !nextHidden });
        } catch (_askVisErr) {}
      }

      function ensureOverlayLiveAskPriceLine(askPrice, askColor) {
        if (!series || typeof askPrice !== 'number' || !isFinite(askPrice) || askPrice <= 0) {
          return false;
        }
        var resolvedColor =
          (typeof askColor === 'string' && askColor) ||
          _overlayLiveAskColor ||
          (typeof barDownColor === 'string' && barDownColor) ||
          '#EF5350';
        if (_overlayLiveAskPriceLine) {
          var colorChanged = _overlayLiveAskColor !== resolvedColor;
          _overlayLiveAskPrice = askPrice;
          _overlayLiveAskColor = resolvedColor;
          try {
            if (colorChanged) {
              _overlayLiveAskPriceLine.applyOptions({ price: askPrice, color: resolvedColor });
            } else {
              _overlayLiveAskPriceLine.applyOptions({ price: askPrice });
            }
          } catch (_ensureAskMoveErr) {
            return false;
          }
          var suppressedExisting =
            typeof isMarketAskLineAtMaxMinimization === 'function' &&
            isMarketAskLineAtMaxMinimization();
          syncOverlayLiveAskNativeLineVisibility(suppressedExisting);
          return true;
        }
        try {
          var createdAskLine = series.createPriceLine({
            price: askPrice,
            color: resolvedColor,
            lineWidth: 1,
            lineStyle: typeof LightweightCharts !== 'undefined' && LightweightCharts.LineStyle
              ? LightweightCharts.LineStyle.Solid
              : 0,
            lineVisible: true,
            axisLabelVisible: false,
            title: '',
          });
          _positionLinesArr.push(createdAskLine);
          _overlayLiveAskPriceLine = createdAskLine;
          _overlayLiveAskColor = resolvedColor;
          _overlayLiveAskPrice = askPrice;
          _overlayLiveAskNativeLineHidden = false;
          if (_overlayPayload && Array.isArray(_overlayPayload.priceLines)) {
            var foundOverlayAsk = false;
            for (var oIdx = 0; oIdx < _overlayPayload.priceLines.length; oIdx += 1) {
              var oLine = _overlayPayload.priceLines[oIdx];
              if (oLine && oLine.id === 'live-ask') {
                oLine.price = askPrice;
                oLine.color = resolvedColor;
                foundOverlayAsk = true;
                break;
              }
            }
            if (!foundOverlayAsk) {
              _overlayPayload.priceLines.push({
                id: 'live-ask',
                price: askPrice,
                color: resolvedColor,
                lineWidth: 1,
                lineStyle: 0,
                axisLabelVisible: false,
                title: '',
              });
              _lastAppliedOverlayNativeSignature = '';
            }
          }
          if (
            typeof isMarketAskLineAtMaxMinimization === 'function' &&
            isMarketAskLineAtMaxMinimization()
          ) {
            syncOverlayLiveAskNativeLineVisibility(true);
          }
          return true;
        } catch (_ensureAskCreateErr) {
          return false;
        }
      }

      function removeOverlayLiveAskPriceLine() {
        if (!_overlayLiveAskPriceLine) {
          return false;
        }
        var handleToRemove = _overlayLiveAskPriceLine;
        _overlayLiveAskPriceLine = null;
        _overlayLiveAskColor = null;
        _overlayLiveAskPrice = null;
        _overlayLiveAskNativeLineHidden = false;
        if (series) {
          try { series.removePriceLine(handleToRemove); } catch (_rmAskErr) {}
        }
        if (Array.isArray(_positionLinesArr)) {
          var handleIdx = _positionLinesArr.indexOf(handleToRemove);
          if (handleIdx !== -1) {
            _positionLinesArr.splice(handleIdx, 1);
          }
        }
        if (_overlayPayload && Array.isArray(_overlayPayload.priceLines)) {
          _overlayPayload.priceLines = _overlayPayload.priceLines.filter(function(ln) {
            return !ln || ln.id !== 'live-ask';
          });
        }
        _lastAppliedOverlayNativeSignature = '';
        return true;
      }

      function resolveMarketAskBadgeTop(askY, bidY, hasVisibleBid, bidPriceRowHeight, bidBadgeHeight) {
        var askBounds = arguments.length > 5 ? arguments[5] : null;
        var askRowHeight =
          typeof MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT === 'number'
            ? MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT
            : 18;
        var gap =
          typeof MARKET_PRICE_SCALE_BADGE_GAP === 'number'
            ? MARKET_PRICE_SCALE_BADGE_GAP
            : 1;
        var askDesiredTop = Math.round(askY - askRowHeight / 2);
        var resolvedTop = askDesiredTop;
        if (hasVisibleBid && typeof bidY === 'number' && isFinite(bidY)) {
          var effectiveBidRowHeight =
            typeof bidPriceRowHeight === 'number' && isFinite(bidPriceRowHeight) && bidPriceRowHeight > 0
              ? bidPriceRowHeight
              : askRowHeight;
          var effectiveBidBadgeHeight =
            typeof bidBadgeHeight === 'number' && isFinite(bidBadgeHeight) && bidBadgeHeight > 0
              ? bidBadgeHeight
              : effectiveBidRowHeight;
          var bidTop = Math.round(bidY - effectiveBidRowHeight / 2);
          if (askY <= bidY) {
            resolvedTop = Math.min(askDesiredTop, bidTop - askRowHeight - gap);
          } else {
            resolvedTop = Math.max(askDesiredTop, bidTop + effectiveBidBadgeHeight + gap);
          }
        }
        if (askBounds && typeof askBounds === 'object') {
          var minTop = typeof askBounds.top === 'number' && isFinite(askBounds.top)
            ? Math.round(askBounds.top)
            : 0;
          var maxTop = typeof askBounds.bottom === 'number' && isFinite(askBounds.bottom)
            ? Math.max(minTop, Math.round(askBounds.bottom - askRowHeight))
            : Infinity;
          if (resolvedTop < minTop) {
            resolvedTop = minTop;
          } else if (resolvedTop > maxTop) {
            resolvedTop = maxTop;
          }
        }
        return resolvedTop;
      }
      var _overlayPriceLinesByDragKey = Object.create(null);
      var _overlayMarkers = null;
      var _overlayMarkerSource = [];
      var _lastTradeHistoryMarkerScaleKey = '';
      var _overlayPayload = { priceLines: [], markers: [], tradeHistorySegments: [] };
      var _appliedOverlayPayload = { priceLines: [], markers: [], tradeHistorySegments: [] };
      var _overlayResyncTimer = null;
      var chartRuntimeActive = false;
      var _overlayLabelLayer = null;
      var _tradeHistoryPlotLayer = null;
      var _tradeHistoryCanvasPrimitiveSeries = null;
      var _tradeHistoryCanvasRequestUpdate = null;
      // Stable DOM nodes for trade labels/lines/boxes. Never wipe the whole
      // overlay layer on quote ticks -- that was the visible horizontal blink
      // (open-trade lines are DOM-only with native lineVisible:false).
      var _overlayDomNodesByKey = Object.create(null);
      var activeTradeLineDrag = null;
      var tradeLineTimeScaleLockActive = false;
      var suppressNextChartClickUntil = 0;
      var TRADE_LINE_DRAG_HIT_SLOP = 30;
      var CHART_TRADE_LINE_DRAG_NATIVE_MOVE_INTERVAL_MS = 96;
      // The dragged price line itself moves every pointermove (lightweight-charts
      // coalesces its own paints to one frame), while the custom anchored line
      // is redrawn by refreshOverlayDomLabels. Its text and price value remain
      // hidden until the drag finishes.
      // scheduleTradeLineDragDomRefresh already coalesces through requestAnimationFrame,
      // so this can never rebuild more than once per frame -- lowering the floor to
      // one frame (~60fps) keeps the visible horizontal guide tracking the finger.
      var CHART_TRADE_LINE_DRAG_DOM_REFRESH_INTERVAL_MS = 16;
      var TRADE_LINE_MAGNIFIER_SIZE = 120;
      var TRADE_LINE_MAGNIFIER_ZOOM = 2.25;
      var TRADE_LINE_MAGNIFIER_GAP = 22;
      var TRADE_LINE_MAGNIFIER_EDGE_PADDING = 8;
      var _tradeLineMagnifier = null;
      var _tradeLineMagnifierCanvas = null;
      var _tradeLineDragPill = null;
      var _tradeLineMagnifierSourceCanvases = [];
      var _tradeLineMagnifierChartRect = null;

      function clearOverlayPriceLines() {
        if (series) {
          for (var i = 0; i < _positionLinesArr.length; i++) {
            try { series.removePriceLine(_positionLinesArr[i]); } catch (_e) {}
          }
        }
        _positionLinesArr = [];
        _overlayLiveAskPriceLine = null;
        _overlayLiveAskColor = null;
        _overlayLiveAskPrice = null;
        _overlayLiveAskNativeLineHidden = false;
        _overlayPriceLinesByDragKey = Object.create(null);
        // Force a full native recreate after clear so a later same-signature
        // payload cannot skip recreation against an empty canvas.
        _lastAppliedOverlayNativeSignature = '';
        var clearedDrag = activeTradeLineDrag;
        var clearedHold = activeOpenPositionHold;
        var clearedAutoScale = openPositionHoldAutoScaleActive;
        if (typeof cancelChartTradeLineDragMove === 'function') {
          cancelChartTradeLineDragMove();
        }
        if (clearedDrag && clearedDrag.magnifierHoldTimer) {
          try { clearTimeout(clearedDrag.magnifierHoldTimer); } catch (_clearMagTimerErr) {}
          clearedDrag.magnifierHoldTimer = null;
        }
        hideTradeLineMagnifier();
        discardTradeLineMagnifierSources();
        if (clearedDrag || clearedHold) {
          if (typeof keepTradeLineDragTimeScaleLocked === 'function') {
            try { keepTradeLineDragTimeScaleLocked(false); } catch (_clearUnlockErr) {}
          }
          var clearCaptureTarget = (clearedDrag && clearedDrag.captureTarget) || document.getElementById('chart');
          if (
            clearedDrag &&
            clearedDrag.pointerId !== null &&
            clearedDrag.pointerId !== undefined &&
            clearCaptureTarget &&
            typeof clearCaptureTarget.releasePointerCapture === 'function'
          ) {
            try { clearCaptureTarget.releasePointerCapture(clearedDrag.pointerId); } catch (_clearReleaseErr) {}
          }
          if (
            clearedDrag &&
            clearCaptureTarget &&
            clearCaptureTarget.style &&
            Object.prototype.hasOwnProperty.call(clearedDrag, 'prevTouchAction')
          ) {
            try { clearCaptureTarget.style.touchAction = clearedDrag.prevTouchAction || ''; } catch (_clearTouchErr) {}
          }
          var clearHoldTarget = document.getElementById('chart');
          if (
            clearedHold &&
            clearedHold.pointerId !== null &&
            clearedHold.pointerId !== undefined &&
            clearHoldTarget &&
            typeof clearHoldTarget.releasePointerCapture === 'function'
          ) {
            try { clearHoldTarget.releasePointerCapture(clearedHold.pointerId); } catch (_clearHoldReleaseErr) {}
          }
          if (
            clearedHold &&
            clearHoldTarget &&
            clearHoldTarget.style &&
            Object.prototype.hasOwnProperty.call(clearedHold, 'prevTouchAction')
          ) {
            try { clearHoldTarget.style.touchAction = clearedHold.prevTouchAction || ''; } catch (_clearHoldTouchErr) {}
          }
          if (typeof restoreChartTouchInteractions === 'function') {
            restoreChartTouchInteractions();
          }
        }
        if (pendingOpenPositionHold && pendingOpenPositionHold.timer !== null) {
          try { clearTimeout(pendingOpenPositionHold.timer); } catch (_clearPendingHoldErr) {}
        }
        pendingOpenPositionHold = null;
        if (clearedHold && clearedHold.openId) {
          var clearHeldLabelNode = _overlayDomNodesByKey['label:anchored:' + clearedHold.openId];
          if (clearHeldLabelNode && clearHeldLabelNode.style) {
            clearHeldLabelNode.style.outline = 'none';
            clearHeldLabelNode.style.borderRadius = '0';
            clearHeldLabelNode.style.padding = '0';
          }
        }
        activeTradeLineDrag = null;
        activeOpenPositionHold = null;
        openPositionHoldAutoScaleActive = false;
        if (clearedHold || clearedAutoScale) {
          if (chartAutoScaleEnabled === true) {
            enableRightPriceAutoScale();
          } else {
            disableRightPriceAutoScaleForCurrentRange();
          }
        }
        chartTouchInteractionSuspendDepth = 0;
      }

      function clearOverlayMarkers() {
        if (_overlayMarkers && typeof _overlayMarkers.detach === 'function') {
          try { _overlayMarkers.detach(); } catch (_e) {}
        }
        _overlayMarkers = null;
        _overlayMarkerSource = [];
        _lastTradeHistoryMarkerScaleKey = '';
        // A rebuilt chart can receive the same marker geometry as its previous
        // series. Force the next payload to attach it to the new series.
        _lastAppliedOverlayNativeSignature = '';
      }

      function resolveTradeHistoryMarkerScale() {
        var barSpacing = ${CHART_DEFAULT_TIME_SCALE_BAR_SPACING};
        try {
          var timeScale = chart && typeof chart.timeScale === 'function'
            ? chart.timeScale()
            : null;
          var options = timeScale && typeof timeScale.options === 'function'
            ? timeScale.options()
            : null;
          if (
            options &&
            typeof options.barSpacing === 'number' &&
            isFinite(options.barSpacing) &&
            options.barSpacing > 0
          ) {
            barSpacing = options.barSpacing;
          }
        } catch (_tradeHistorySpacingErr) {}

        // Lightweight Charts internally clamps its marker base to 12..30 and
        // rounds that base down to an even pixel. Compensate only history
        // arrows so their drawn size follows candle width at every normal zoom
        // level while their tip remains within one pixel of the exact price.
        var clampedBase = Math.max(12, Math.min(30, barSpacing));
        // Match Lightweight Charts 5.1 exactly: its first helper applies its
        // ceil-to-odd adjustment, then the marker-position helper adjusts that
        // result once more to an even integer. The
        // effective unscaled placement height is therefore 10..28, not 12..30.
        var oddBaseHeight = Math.ceil(clampedBase);
        if (oddBaseHeight % 2 === 0) oddBaseHeight -= 1;
        var baseHeight = Math.ceil(oddBaseHeight);
        if (baseHeight % 2 !== 0) baseHeight -= 1;
        var desiredHeight = Math.max(12, Math.min(30, Math.round(barSpacing + 10)));
        return {
          key: desiredHeight + ':' + baseHeight,
          size: desiredHeight / baseHeight,
        };
      }

      function scaleTradeHistoryMarkers(markers, scale) {
        if (!Array.isArray(markers) || markers.length === 0) return [];
        return markers.map(function(marker) {
          if (
            !marker ||
            typeof marker.id !== 'string' ||
            marker.id.indexOf('trade-history-') !== 0
          ) {
            return marker;
          }
          return Object.assign({}, marker, { size: scale.size });
        });
      }

      function isTradeHistoryArrowMarker(marker) {
        return Boolean(
          marker &&
          typeof marker.id === 'string' &&
          marker.id.indexOf('trade-history-') === 0 &&
          (marker.shape === 'arrowUp' || marker.shape === 'arrowDown')
        );
      }

      // Trade-history arrows are drawn as thin DOM arrows (see
      // renderTradeHistoryArrowNode); every other marker stays a native
      // Lightweight Charts series marker.
      function selectNativeOverlayMarkers(markers) {
        if (!Array.isArray(markers) || markers.length === 0) return [];
        var nativeMarkers = [];
        for (var i = 0; i < markers.length; i++) {
          if (!isTradeHistoryArrowMarker(markers[i])) nativeMarkers.push(markers[i]);
        }
        return nativeMarkers;
      }

      function hasTradeHistoryArrowMarkers(payload) {
        var markers = payload && Array.isArray(payload.markers) ? payload.markers : [];
        for (var i = 0; i < markers.length; i++) {
          if (isTradeHistoryArrowMarker(markers[i])) return true;
        }
        return false;
      }

      var TRADE_HISTORY_ARROW_SVG_NS = 'http://www.w3.org/2000/svg';

      // Professional MT5-style filled execution arrow with crisp contrasting outline.
      // Scales cleanly with candle width from compact zoomed-out pointers up to
      // sharp institutional arrowheads when zoomed in.
      function resolveTradeHistoryArrowSize(timeScale) {
        var barSpacing = ${CHART_DEFAULT_TIME_SCALE_BAR_SPACING};
        try {
          var options = timeScale && typeof timeScale.options === 'function'
            ? timeScale.options()
            : null;
          if (
            options &&
            typeof options.barSpacing === 'number' &&
            isFinite(options.barSpacing) &&
            options.barSpacing > 0
          ) {
            barSpacing = options.barSpacing;
          }
        } catch (_tradeArrowSpacingErr) {}
        var height = Math.max(10, Math.min(16, Math.round(barSpacing * 0.45 + 9)));
        var width = Math.max(9, Math.round(height * 0.88));
        return { width: width, height: height, stroke: height >= 14 ? 1.4 : 1.15 };
      }

      // Draws the filled institutional arrow once per direction/color/size; repositioning
      // during pan and zoom only moves the node. Tip anchors directly on the execution price (no extra dot).
      function renderTradeHistoryArrowNode(node, up, color, size) {
        var signature =
          (up ? 'up' : 'down') + '|' + color + '|' + size.width + 'x' + size.height + '|' + size.stroke;
        if (node.getAttribute('data-rtx5-arrow') === signature) return;
        node.setAttribute('data-rtx5-arrow', signature);
        while (node.firstChild) node.removeChild(node.firstChild);
        var w = size.width;
        var h = size.height;
        var mid = w / 2;
        var tipY = 0;
        var headY = h * 0.54;
        var baseY = h;
        var halfW = w * 0.48;
        var stemHalfW = Math.max(1.5, w * 0.21);
        var svg = document.createElementNS(TRADE_HISTORY_ARROW_SVG_NS, 'svg');
        svg.setAttribute('width', String(w));
        svg.setAttribute('height', String(h));
        svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        svg.style.display = 'block';
        svg.style.overflow = 'visible';
        // Sell arrows mirror vertically so the arrow tip sits at the exact execution price from above.
        if (!up) svg.style.transform = 'scaleY(-1)';
        var path = document.createElementNS(TRADE_HISTORY_ARROW_SVG_NS, 'path');
        path.setAttribute(
          'd',
          'M' + mid + ' ' + tipY +
            'L' + (mid - halfW) + ' ' + headY +
            'H' + (mid - stemHalfW) +
            'V' + baseY +
            'H' + (mid + stemHalfW) +
            'V' + headY +
            'H' + (mid + halfW) + 'Z'
        );
        path.setAttribute('fill', color);
        path.setAttribute('stroke', '#FFFFFF');
        path.setAttribute('stroke-width', String(size.stroke));
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('paint-order', 'stroke fill');
        svg.appendChild(path);
        node.appendChild(svg);
      }

      function refreshTradeHistoryMarkerScale(force) {
        if (
          !_overlayMarkers ||
          typeof _overlayMarkers.setMarkers !== 'function' ||
          !_overlayMarkerSource.length
        ) {
          return;
        }
        if (
          typeof _overlayMarkers.getSeries === 'function' &&
          _overlayMarkers.getSeries() !== series
        ) {
          return;
        }
        var scale = resolveTradeHistoryMarkerScale();
        if (force !== true && scale.key === _lastTradeHistoryMarkerScaleKey) return;
        try {
          _overlayMarkers.setMarkers(scaleTradeHistoryMarkers(_overlayMarkerSource, scale));
          _lastTradeHistoryMarkerScaleKey = scale.key;
        } catch (_tradeHistoryMarkerScaleErr) {}
      }

      function ensureOverlayLabelLayer() {
        var el = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
        if (!el) return null;
        if (_overlayLabelLayer && _overlayLabelLayer.parentNode === el) {
          syncOverlayLabelLayerPaneClip(_overlayLabelLayer);
          return _overlayLabelLayer;
        }
        // Layer was recreated (chart re-init) -- drop stale node refs.
        _overlayDomNodesByKey = Object.create(null);
        el.style.position = 'relative';
        _overlayLabelLayer = document.createElement('div');
        _overlayLabelLayer.className = 'rtx5-overlay-label-layer';
        _overlayLabelLayer.style.position = 'absolute';
        _overlayLabelLayer.style.left = '0';
        _overlayLabelLayer.style.top = '0';
        _overlayLabelLayer.style.right = '0';
        _overlayLabelLayer.style.pointerEvents = 'none';
        _overlayLabelLayer.style.zIndex = '40';
        _overlayLabelLayer.style.contain = 'layout style';
        el.appendChild(_overlayLabelLayer);
        syncOverlayLabelLayerPaneClip(_overlayLabelLayer);
        return _overlayLabelLayer;
      }

      function clearOverlayDomLabels() {
        if (!_overlayLabelLayer) {
          _overlayDomNodesByKey = Object.create(null);
          discardTradeLineMagnifier();
          return;
        }
        while (_overlayLabelLayer.firstChild) {
          _overlayLabelLayer.removeChild(_overlayLabelLayer.firstChild);
        }
        _overlayDomNodesByKey = Object.create(null);
        _tradeLineMagnifier = null;
        _tradeLineMagnifierCanvas = null;
        _tradeLineDragPill = null;
        discardTradeLineMagnifierSources();
        requestTradeHistoryCanvasRedraw();
      }

      function upsertOverlayDomNode(layer, key, className) {
        if (!layer || !key) return null;
        var el = _overlayDomNodesByKey[key];
        if (el && el.parentNode === layer) {
          if (className && el.className !== className) {
            el.className = className;
          }
          return el;
        }
        el = document.createElement('div');
        el.className = className || '';
        el.setAttribute('data-rtx5-key', key);
        layer.appendChild(el);
        _overlayDomNodesByKey[key] = el;
        return el;
      }

      function pruneOverlayDomNodes(liveKeys) {
        var live = Object.create(null);
        if (Array.isArray(liveKeys)) {
          for (var i = 0; i < liveKeys.length; i++) {
            if (liveKeys[i]) live[liveKeys[i]] = true;
          }
        }
        var keys = Object.keys(_overlayDomNodesByKey);
        for (var k = 0; k < keys.length; k++) {
          var key = keys[k];
          // Market-price badges/extensions manage their own lifecycle via class queries.
          if (
            key.indexOf('label:') !== 0 &&
            key.indexOf('line:') !== 0 &&
            key.indexOf('box:') !== 0 &&
            key.indexOf('cancel:') !== 0 &&
            key.indexOf('history-segment:') !== 0 &&
            key.indexOf('history-arrow:') !== 0 &&
            key !== 'move-badge'
          ) {
            continue;
          }
          if (live[key]) continue;
          var el = _overlayDomNodesByKey[key];
          if (el && el.parentNode) {
            try { el.parentNode.removeChild(el); } catch (_e) {}
          }
          delete _overlayDomNodesByKey[key];
        }
      }

      // The full chart pane's vertical pixel bounds, ending at the separator
      // above the date/time scale. Price-scale margins reserve space inside
      // this pane; they are not the pane boundary. Trade markers whose real
      // price maps outside these bounds are CLIPPED (visibility:hidden), never
      // removed -- MT5 parity: an open trade may be off-viewport while the
      // market is far from its entry, and must reappear at its exact entry
      // price as soon as panning/zooming brings that price back on screen.
      function resolveTradeOverlayPaneBounds() {
        var metrics = resolvePrimaryPaneMetrics();
        var paneHeight = Math.max(0, Math.round(metrics.paneHeight || 0));
        if (!(paneHeight > 4)) {
          // Metrics unavailable (layout still settling) -- never hide markers
          // on bad data.
          return null;
        }
        return { top: 0, bottom: paneHeight };
      }

      // Collision stacking can move a visible trade row below its raw price
      // coordinate. Clip the shared DOM layer at the pane separator so labels,
      // connector lines, and price boxes cannot paint over the date/time scale.
      function syncOverlayLabelLayerPaneClip(layer) {
        if (!layer) return;
        var bounds = resolveTradeOverlayPaneBounds();
        if (!bounds) {
          // Fail open while chart metrics settle. The next ensure/refresh will
          // install the exact pane clip without destroying keyed overlay nodes.
          if (layer._rtx5ClipHeight !== 'auto') {
            layer._rtx5ClipHeight = 'auto';
            layer.style.bottom = '0';
            layer.style.height = 'auto';
            layer.style.overflow = 'visible';
          }
          return;
        }
        var nextClipHeight = Math.max(0, Math.round(bounds.bottom)) + 'px';
        if (layer._rtx5ClipHeight !== nextClipHeight) {
          layer._rtx5ClipHeight = nextClipHeight;
          layer.style.bottom = 'auto';
          layer.style.height = Math.max(0, Math.round(bounds.bottom)) + 'px';
          layer.style.overflow = 'hidden';
        }
      }

      function isTradeOverlayYInsidePane(y, bounds) {
        if (!bounds) return true;
        return y >= bounds.top && y <= bounds.bottom;
      }

      function pruneTradeHistorySegmentDomNodes(liveKeys) {
        var live = Object.create(null);
        if (Array.isArray(liveKeys)) {
          for (var i = 0; i < liveKeys.length; i++) {
            if (liveKeys[i]) live[liveKeys[i]] = true;
          }
        }
        var keys = Object.keys(_overlayDomNodesByKey);
        for (var k = 0; k < keys.length; k++) {
          var key = keys[k];
          if (
            (key.indexOf('history-segment:') !== 0 && key.indexOf('history-arrow:') !== 0) ||
            live[key]
          ) continue;
          var node = _overlayDomNodesByKey[key];
          if (node && node.parentNode) {
            try { node.parentNode.removeChild(node); } catch (_e) {}
          }
          delete _overlayDomNodesByKey[key];
        }
      }

      // Trade-history arrows and connectors belong to the candle plot, so they
      // live in their own child layer clipped to the plot area. A trade whose
      // candle scrolls past the right edge is cut at the price scale, like the
      // candles themselves, instead of being drawn over the price labels. (The
      // parent overlay layer must span the price axis for the right-axis trade
      // boxes, so it cannot be clipped horizontally itself.)
      function ensureTradeHistoryPlotLayer(parentLayer) {
        if (!parentLayer) return null;
        var plotLayer = _tradeHistoryPlotLayer;
        if (!plotLayer || plotLayer.parentNode !== parentLayer) {
          // Drop history nodes attached anywhere else; the caller's render
          // pass recreates every live one inside the new plot layer.
          pruneTradeHistorySegmentDomNodes([]);
          plotLayer = document.createElement('div');
          plotLayer.className = 'rtx5-trade-history-plot-layer';
          plotLayer.setAttribute('aria-hidden', 'true');
          plotLayer.style.position = 'absolute';
          plotLayer.style.top = '0';
          plotLayer.style.bottom = '0';
          plotLayer.style.overflow = 'hidden';
          plotLayer.style.pointerEvents = 'none';
          plotLayer.style.zIndex = '7';
          parentLayer.insertBefore(plotLayer, parentLayer.firstChild);
          _tradeHistoryPlotLayer = plotLayer;
        }
        var metrics = resolvePrimaryPaneMetrics();
        var plotLeft = Math.max(0, Math.round(metrics.leftAxisWidth || 0));
        var axisMetrics = resolveMarketPriceScaleAxisMetrics(parentLayer);
        var plotRight = axisMetrics
          ? Math.round(axisMetrics.axisLeft)
          : plotLeft + Math.max(0, Math.round(metrics.paneWidth || 0));
        var plotWidth = Math.max(0, plotRight - plotLeft);
        var nextPlotSig = plotWidth > 4 ? (plotLeft + ':' + plotWidth) : 'full';
        if (plotLayer._rtx5PlotClipSig !== nextPlotSig) {
          plotLayer._rtx5PlotClipSig = nextPlotSig;
          if (plotWidth > 4) {
            plotLayer.style.left = plotLeft + 'px';
            plotLayer.style.right = 'auto';
            plotLayer.style.width = plotWidth + 'px';
          } else {
            // Metrics still settling: fail open to the parent layer.
            plotLayer.style.left = '0';
            plotLayer.style.right = '0';
            plotLayer.style.width = 'auto';
          }
        }
        return plotLayer;
      }

      // Closed-trade connectors are DOM lines because Lightweight Charts
      // series markers cannot join two exact time/price coordinates. The line
      // starts at the opening deal and ends at the closing deal, while the
      // shared overlay layer clips it to the visible price pane.
      function renderTradeHistorySegmentDom(layer, payload, liveOverlayKeys, pruneHistoryOnly) {
        var liveHistoryKeys = [];
        try {
          if (
            !layer ||
            !chart ||
            !series ||
            typeof chart.timeScale !== 'function' ||
            typeof series.priceToCoordinate !== 'function'
          ) {
            if (pruneHistoryOnly === true) {
              pruneTradeHistorySegmentDomNodes(liveHistoryKeys);
            }
            return;
          }
          // When the Lightweight Charts canvas primitive is attached to the active series,
          // open/close arrows and solid connectors paint directly onto the candle
          // canvas in the exact same draw frame (zero lag, zero layer separation). Skip
          // creating duplicate DOM nodes and prune any legacy ones cleanly.
          if (
            typeof _tradeHistoryCanvasPrimitiveSeries !== 'undefined' &&
            _tradeHistoryCanvasPrimitiveSeries === series
          ) {
            if (pruneHistoryOnly === true) {
              if (_tradeHistoryPlotLayer) {
                pruneTradeHistorySegmentDomNodes(liveHistoryKeys);
              }
            } else if (typeof requestTradeHistoryCanvasRedraw === 'function') {
              requestTradeHistoryCanvasRedraw();
            }
            return;
          }
          syncOverlayLabelLayerPaneClip(layer);
          // Arrows and connectors render into the plot-clipped child layer.
          layer = ensureTradeHistoryPlotLayer(layer) || layer;
          var timeScale = chart.timeScale();
          if (!timeScale || typeof timeScale.timeToCoordinate !== 'function') {
            if (pruneHistoryOnly === true) {
              pruneTradeHistorySegmentDomNodes(liveHistoryKeys);
            }
            return;
          }
          var segments = payload && Array.isArray(payload.tradeHistorySegments)
            ? payload.tradeHistorySegments
            : [];
          var historyPaneMetrics = typeof resolvePrimaryPaneMetrics === 'function'
            ? resolvePrimaryPaneMetrics()
            : null;
          var historyPaneWidth = Math.max(
            0,
            Math.round((historyPaneMetrics && historyPaneMetrics.paneWidth) || (layer && layer.clientWidth) || 0)
          );
          var historyMinX = -24;
          var historyMaxX = historyPaneWidth > 0 ? historyPaneWidth + 24 : Infinity;
          var MAX_RENDERED_HISTORY_SEGMENTS = 80;
          var TRADE_HISTORY_SEGMENT_OVERLAP_PX = 8;
          var renderedSegmentCount = 0;
          var drawnDomSegments = [];
          for (var i = segments.length - 1; i >= 0 && renderedSegmentCount < MAX_RENDERED_HISTORY_SEGMENTS; i--) {
            var segment = segments[i];
            if (!segment || typeof segment.id !== 'string' || !segment.id) continue;
            if (
              typeof segment.fromTime !== 'number' || !isFinite(segment.fromTime) ||
              typeof segment.fromPrice !== 'number' || !isFinite(segment.fromPrice) ||
              typeof segment.toTime !== 'number' || !isFinite(segment.toTime) ||
              typeof segment.toPrice !== 'number' || !isFinite(segment.toPrice)
            ) {
              continue;
            }

            var fromX = timeScale.timeToCoordinate(segment.fromTime);
            var toX = timeScale.timeToCoordinate(segment.toTime);
            if (
              typeof fromX !== 'number' || !isFinite(fromX) ||
              typeof toX !== 'number' || !isFinite(toX)
            ) {
              continue;
            }
            if (
              (fromX < historyMinX && toX < historyMinX) ||
              (fromX > historyMaxX && toX > historyMaxX)
            ) {
              continue;
            }
            var fromY = series.priceToCoordinate(segment.fromPrice);
            var toY = series.priceToCoordinate(segment.toPrice);
            if (
              typeof fromY !== 'number' || !isFinite(fromY) ||
              typeof toY !== 'number' || !isFinite(toY)
            ) {
              continue;
            }
            var color = typeof segment.color === 'string' && segment.color
              ? segment.color
              : '#2962FF';
            var overlapsExistingSegment = false;
            for (var ds = 0; ds < drawnDomSegments.length; ds++) {
              var prevDomSeg = drawnDomSegments[ds];
              if (
                prevDomSeg.color === color &&
                Math.abs(fromX - prevDomSeg.fromX) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX &&
                Math.abs(fromY - prevDomSeg.fromY) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX &&
                Math.abs(toX - prevDomSeg.toX) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX &&
                Math.abs(toY - prevDomSeg.toY) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX
              ) {
                overlapsExistingSegment = true;
                break;
              }
            }
            if (overlapsExistingSegment) continue;
            drawnDomSegments.push({ fromX: fromX, fromY: fromY, toX: toX, toY: toY, color: color });
            renderedSegmentCount += 1;

            var deltaX = toX - fromX;
            var deltaY = toY - fromY;
            var length = Math.hypot(deltaX, deltaY);
            var angle = Math.atan2(deltaY, deltaX);
            if (!isFinite(length) || !isFinite(angle)) continue;

            var key = 'history-segment:' + segment.id;
            var line = upsertOverlayDomNode(layer, key, 'rtx5-trade-history-segment');
            if (!line) continue;
            liveHistoryKeys.push(key);
            if (Array.isArray(liveOverlayKeys)) liveOverlayKeys.push(key);

            var lineWidth =
              typeof segment.lineWidth === 'number' && isFinite(segment.lineWidth)
                ? Math.max(0.4, Math.min(4, segment.lineWidth))
                : 0.55;
            var baseLineHeight = lineWidth < 1 ? 1 : lineWidth;
            var verticalScale = lineWidth < 1 ? lineWidth : 1;
            if (!line._rtx5StaticStyled) {
              line._rtx5StaticStyled = true;
              line.setAttribute('data-rtx5-role', 'trade-history-segment');
              line.setAttribute('data-rtx5-line-style', 'dashed');
              line.setAttribute('aria-hidden', 'true');
              line.style.position = 'absolute';
              line.style.boxSizing = 'border-box';
              line.style.borderTopStyle = 'none';
              line.style.borderTopWidth = '0px';
              line.style.backgroundColor = 'transparent';
              line.style.backgroundRepeat = 'repeat-x';
              line.style.borderRadius = '0px';
              line.style.transformOrigin = '0 50%';
              line.style.opacity = '0.9';
              line.style.pointerEvents = 'none';
              line.style.zIndex = '7';
              line.style.visibility = 'visible';
            }
            var segLeft = fromX + 'px';
            var segTop = (fromY - baseLineHeight / 2) + 'px';
            var segWidth = length + 'px';
            var segHeight = baseLineHeight + 'px';
            var segBgSize = '8px ' + baseLineHeight + 'px';
            var segTransform = verticalScale < 1
              ? 'rotate(' + angle + 'rad) scaleY(' + verticalScale + ')'
              : 'rotate(' + angle + 'rad)';
            if (line._rtx5Left !== segLeft) { line._rtx5Left = segLeft; line.style.left = segLeft; }
            if (line._rtx5Top !== segTop) { line._rtx5Top = segTop; line.style.top = segTop; }
            if (line._rtx5Width !== segWidth) { line._rtx5Width = segWidth; line.style.width = length + 'px'; }
            if (line._rtx5Height !== segHeight) { line._rtx5Height = segHeight; line.style.height = segHeight; }
            if (line._rtx5BgSize !== segBgSize) { line._rtx5BgSize = segBgSize; line.style.backgroundSize = segBgSize; }
            if (line._rtx5Color !== color) {
              line._rtx5Color = color;
              line.style.backgroundImage =
                'repeating-linear-gradient(to right, ' + color + ' 0px, ' + color + ' 4px, transparent 4px, transparent 8px)';
            }
            if (line._rtx5Transform !== segTransform) {
              line._rtx5Transform = segTransform;
              line.style.transform = segTransform;
            }
          }

          // Deal arrows: the tip sits exactly on the deal price at its candle
          // (buy points up from below, sell points down from above).
          var arrowMarkers = payload && Array.isArray(payload.markers) ? payload.markers : [];
          var arrowSize = null;
          var MAX_RENDERED_HISTORY_ARROWS = 160;
          var TRADE_HISTORY_ARROW_OVERLAP_PX = 8;
          var renderedArrowCount = 0;
          var drawnDomArrows = [];
          for (var m = arrowMarkers.length - 1; m >= 0 && renderedArrowCount < MAX_RENDERED_HISTORY_ARROWS; m--) {
            var arrowMarker = arrowMarkers[m];
            if (!isTradeHistoryArrowMarker(arrowMarker)) continue;
            if (
              typeof arrowMarker.time !== 'number' || !isFinite(arrowMarker.time) ||
              typeof arrowMarker.price !== 'number' || !isFinite(arrowMarker.price)
            ) {
              continue;
            }
            var arrowX = timeScale.timeToCoordinate(arrowMarker.time);
            if (
              typeof arrowX !== 'number' || !isFinite(arrowX) ||
              arrowX < historyMinX || arrowX > historyMaxX
            ) {
              continue;
            }
            var arrowY = series.priceToCoordinate(arrowMarker.price);
            if (
              typeof arrowY !== 'number' || !isFinite(arrowY)
            ) {
              continue;
            }
            var arrowUp = arrowMarker.shape === 'arrowUp';
            var arrowColor = typeof arrowMarker.color === 'string' && arrowMarker.color
              ? arrowMarker.color
              : '#2962FF';
            var overlapsExistingArrow = false;
            for (var da = 0; da < drawnDomArrows.length; da++) {
              var prevDomArrow = drawnDomArrows[da];
              if (
                prevDomArrow.up === arrowUp &&
                prevDomArrow.color === arrowColor &&
                Math.abs(arrowX - prevDomArrow.x) <= TRADE_HISTORY_ARROW_OVERLAP_PX &&
                Math.abs(arrowY - prevDomArrow.y) <= TRADE_HISTORY_ARROW_OVERLAP_PX
              ) {
                overlapsExistingArrow = true;
                break;
              }
            }
            if (overlapsExistingArrow) continue;
            drawnDomArrows.push({ x: arrowX, y: arrowY, up: arrowUp, color: arrowColor });
            renderedArrowCount += 1;
            if (!arrowSize) arrowSize = resolveTradeHistoryArrowSize(timeScale);
            var arrowKey = 'history-arrow:' + arrowMarker.id;
            var arrowNode = upsertOverlayDomNode(layer, arrowKey, 'rtx5-trade-history-arrow');
            if (!arrowNode) continue;
            liveHistoryKeys.push(arrowKey);
            if (Array.isArray(liveOverlayKeys)) liveOverlayKeys.push(arrowKey);
            renderTradeHistoryArrowNode(arrowNode, arrowUp, arrowColor, arrowSize);
            if (!arrowNode._rtx5StaticStyled) {
              arrowNode._rtx5StaticStyled = true;
              arrowNode.setAttribute('data-rtx5-role', 'trade-history-arrow');
              arrowNode.setAttribute('aria-hidden', 'true');
              arrowNode.style.position = 'absolute';
              arrowNode.style.pointerEvents = 'none';
              arrowNode.style.zIndex = '8';
              arrowNode.style.visibility = 'visible';
            }
            var nextArrowLeft = (arrowX - arrowSize.width / 2) + 'px';
            var nextArrowTop = (arrowUp
              ? arrowY
              : arrowY - arrowSize.height) + 'px';
            var nextArrowWidth = arrowSize.width + 'px';
            var nextArrowHeight = arrowSize.height + 'px';
            if (arrowNode._rtx5Left !== nextArrowLeft) { arrowNode._rtx5Left = nextArrowLeft; arrowNode.style.left = (arrowX - arrowSize.width / 2) + 'px'; }
            if (arrowNode._rtx5Top !== nextArrowTop) {
              arrowNode._rtx5Top = nextArrowTop;
              arrowNode.style.top = (arrowUp
                ? arrowY
                : arrowY - arrowSize.height) + 'px';
            }
            if (arrowNode._rtx5Width !== nextArrowWidth) { arrowNode._rtx5Width = nextArrowWidth; arrowNode.style.width = nextArrowWidth; }
            if (arrowNode._rtx5Height !== nextArrowHeight) { arrowNode._rtx5Height = nextArrowHeight; arrowNode.style.height = nextArrowHeight; }
          }
        } catch (_tradeHistorySegmentRenderError) {}
        if (pruneHistoryOnly === true) {
          pruneTradeHistorySegmentDomNodes(liveHistoryKeys);
        }
      }

      function requestTradeHistoryCanvasRedraw() {
        if (typeof _tradeHistoryCanvasRequestUpdate === 'function') {
          try { _tradeHistoryCanvasRequestUpdate(); } catch (_redrawErr) {}
        }
      }

      // Draws open/close trade arrows and ultra-thin dotted open-to-close connector lines
      // directly onto Lightweight Charts' own 2D candle canvas inside paneViews().renderer().draw().
      // Because they share the exact same bitmap frame as the candles, they move 100% locked
      // with the chart on every pan, scroll, fling, and pinch frame (zero lag / zero drift).
      function drawTradeHistoryOnCanvas(target) {
        if (
          !target ||
          typeof target.useBitmapCoordinateSpace !== 'function' ||
          !chart ||
          !series ||
          typeof chart.timeScale !== 'function' ||
          typeof series.priceToCoordinate !== 'function'
        ) {
          return;
        }
        var overlayHasHistory =
          _overlayPayload &&
          (
            (Array.isArray(_overlayPayload.tradeHistorySegments) &&
              _overlayPayload.tradeHistorySegments.length > 0) ||
            hasTradeHistoryArrowMarkers(_overlayPayload)
          );
        var payload = overlayHasHistory ? _overlayPayload : (_appliedOverlayPayload || _overlayPayload);
        if (!payload) return;
        var segments = Array.isArray(payload.tradeHistorySegments) ? payload.tradeHistorySegments : [];
        var arrowMarkers = Array.isArray(payload.markers) ? payload.markers : [];
        if (segments.length === 0 && !hasTradeHistoryArrowMarkers(payload)) return;
        var timeScale = chart.timeScale();
        if (!timeScale || typeof timeScale.timeToCoordinate !== 'function') return;

        target.useBitmapCoordinateSpace(function(scope) {
          var ctx = scope && scope.context;
          if (!ctx) return;
          var hpr = scope.horizontalPixelRatio || 1;
          var vpr = scope.verticalPixelRatio || 1;
          var mediaWidth =
            scope.mediaSize && typeof scope.mediaSize.width === 'number' && scope.mediaSize.width > 0
              ? scope.mediaSize.width
              : (scope.bitmapSize && scope.bitmapSize.width > 0 ? scope.bitmapSize.width / hpr : Infinity);
          var minX = -24;
          var maxX = isFinite(mediaWidth) ? mediaWidth + 24 : Infinity;
          var MAX_RENDERED_HISTORY_SEGMENTS = 80;
          var MAX_RENDERED_HISTORY_ARROWS = 160;
          var TRADE_HISTORY_SEGMENT_OVERLAP_PX = 8;
          var TRADE_HISTORY_ARROW_OVERLAP_PX = 8;

          ctx.save();
          try {
            // 1. Crisp DASHED connector lines matching the exact open trade line style (4px dash / 4px gap, 0.55 CSS px, opacity 0.9).
            //    Deduplicate visually overlapping same-side connectors (e.g., 50 bulk trades from 45000 -> 46000) into one crisp line.
            var dashPx = Math.max(2, Math.round(4 * hpr));
            var gapPx = Math.max(2, Math.round(4 * hpr));
            ctx.setLineDash([dashPx, gapPx]);
            var renderedSegments = 0;
            var drawnCanvasSegments = [];
            for (var i = segments.length - 1; i >= 0 && renderedSegments < MAX_RENDERED_HISTORY_SEGMENTS; i--) {
              var segment = segments[i];
              if (!segment || typeof segment.id !== 'string' || !segment.id) continue;
              if (
                typeof segment.fromTime !== 'number' || !isFinite(segment.fromTime) ||
                typeof segment.fromPrice !== 'number' || !isFinite(segment.fromPrice) ||
                typeof segment.toTime !== 'number' || !isFinite(segment.toTime) ||
                typeof segment.toPrice !== 'number' || !isFinite(segment.toPrice)
              ) {
                continue;
              }
              var fromX = timeScale.timeToCoordinate(segment.fromTime);
              var toX = timeScale.timeToCoordinate(segment.toTime);
              if (
                typeof fromX !== 'number' || !isFinite(fromX) ||
                typeof toX !== 'number' || !isFinite(toX)
              ) {
                continue;
              }
              if ((fromX < minX && toX < minX) || (fromX > maxX && toX > maxX)) {
                continue;
              }
              var fromY = series.priceToCoordinate(segment.fromPrice);
              var toY = series.priceToCoordinate(segment.toPrice);
              if (
                typeof fromY !== 'number' || !isFinite(fromY) ||
                typeof toY !== 'number' || !isFinite(toY)
              ) {
                continue;
              }
              var color = typeof segment.color === 'string' && segment.color ? segment.color : '#2962FF';
              var overlapsCanvasSegment = false;
              for (var cs = 0; cs < drawnCanvasSegments.length; cs++) {
                var prevCanvasSeg = drawnCanvasSegments[cs];
                if (
                  prevCanvasSeg.color === color &&
                  Math.abs(fromX - prevCanvasSeg.fromX) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX &&
                  Math.abs(fromY - prevCanvasSeg.fromY) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX &&
                  Math.abs(toX - prevCanvasSeg.toX) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX &&
                  Math.abs(toY - prevCanvasSeg.toY) <= TRADE_HISTORY_SEGMENT_OVERLAP_PX
                ) {
                  overlapsCanvasSegment = true;
                  break;
                }
              }
              if (overlapsCanvasSegment) continue;
              drawnCanvasSegments.push({ fromX: fromX, fromY: fromY, toX: toX, toY: toY, color: color });
              renderedSegments += 1;
              var lineWidth =
                typeof segment.lineWidth === 'number' && isFinite(segment.lineWidth)
                  ? Math.max(0.4, Math.min(4, segment.lineWidth))
                  : 0.55;
              var x1 = fromX * hpr;
              var y1 = fromY * vpr;
              var x2 = toX * hpr;
              var y2 = toY * vpr;
              // Crisp thin dashed connecting line matching the open trade line style (no bulky outer halo).
              ctx.beginPath();
              ctx.strokeStyle = color;
              ctx.globalAlpha = 0.9;
              ctx.lineWidth = Math.max(0.85, lineWidth * vpr);
              ctx.lineCap = 'butt';
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.stroke();
            }

            // 2. Professional MT5-style filled open/close arrows anchored directly at exact (time, price) with no extra dot.
            //    Deduplicate visually overlapping arrows of the same shape & color into one crisp arrow.
            ctx.setLineDash([]);
            var arrowSize = null;
            var renderedArrows = 0;
            var drawnCanvasArrows = [];
            for (var m = arrowMarkers.length - 1; m >= 0 && renderedArrows < MAX_RENDERED_HISTORY_ARROWS; m--) {
              var arrowMarker = arrowMarkers[m];
              if (!isTradeHistoryArrowMarker(arrowMarker)) continue;
              if (
                typeof arrowMarker.time !== 'number' || !isFinite(arrowMarker.time) ||
                typeof arrowMarker.price !== 'number' || !isFinite(arrowMarker.price)
              ) {
                continue;
              }
              var arrowX = timeScale.timeToCoordinate(arrowMarker.time);
              if (
                typeof arrowX !== 'number' || !isFinite(arrowX) ||
                arrowX < minX || arrowX > maxX
              ) {
                continue;
              }
              var arrowY = series.priceToCoordinate(arrowMarker.price);
              if (typeof arrowY !== 'number' || !isFinite(arrowY)) {
                continue;
              }
              var arrowUp = arrowMarker.shape === 'arrowUp';
              var arrowColor = typeof arrowMarker.color === 'string' && arrowMarker.color
                ? arrowMarker.color
                : '#2962FF';
              var overlapsCanvasArrow = false;
              for (var ca = 0; ca < drawnCanvasArrows.length; ca++) {
                var prevCanvasArrow = drawnCanvasArrows[ca];
                if (
                  prevCanvasArrow.up === arrowUp &&
                  prevCanvasArrow.color === arrowColor &&
                  Math.abs(arrowX - prevCanvasArrow.x) <= TRADE_HISTORY_ARROW_OVERLAP_PX &&
                  Math.abs(arrowY - prevCanvasArrow.y) <= TRADE_HISTORY_ARROW_OVERLAP_PX
                ) {
                  overlapsCanvasArrow = true;
                  break;
                }
              }
              if (overlapsCanvasArrow) continue;
              drawnCanvasArrows.push({ x: arrowX, y: arrowY, up: arrowUp, color: arrowColor });
              renderedArrows += 1;
              if (!arrowSize) arrowSize = resolveTradeHistoryArrowSize(timeScale);
              var w = arrowSize.width;
              var h = arrowSize.height;
              var dir = arrowUp ? 1 : -1;
              var tipX = Math.round(arrowX * hpr);
              var tipY = Math.round(arrowY * vpr);
              var headY = tipY + dir * Math.round(h * 0.54 * vpr);
              var baseY = tipY + dir * Math.round(h * vpr);
              var halfW = Math.max(3, Math.round(w * 0.48 * hpr));
              var stemHalfW = Math.max(1.5, Math.round(w * 0.21 * hpr));

              // Filled institutional arrowhead + compact sturdy stem pointing directly at exact execution price (no dot).
              ctx.beginPath();
              ctx.moveTo(tipX, tipY);
              ctx.lineTo(tipX - halfW, headY);
              ctx.lineTo(tipX - stemHalfW, headY);
              ctx.lineTo(tipX - stemHalfW, baseY);
              ctx.lineTo(tipX + stemHalfW, baseY);
              ctx.lineTo(tipX + stemHalfW, headY);
              ctx.lineTo(tipX + halfW, headY);
              ctx.closePath();
              ctx.globalAlpha = 1;
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = Math.max(1.6, arrowSize.stroke * 2 * hpr);
              ctx.lineJoin = 'round';
              ctx.miterLimit = 2;
              ctx.stroke();
              ctx.fillStyle = arrowColor;
              ctx.fill();
            }
          } finally {
            ctx.restore();
          }
        });
      }

      var _lastDrawRepositionedAtMs = 0;

      // Lightweight Charts series primitive that paints trade history (open/close arrows and
      // very-thin dotted connector lines) directly onto the candle canvas and synchronizes
      // open-trade horizontal lines in the exact same render pass as the candles.
      function attachTradeOverlayFrameSyncPrimitive(targetSeries) {
        if (!targetSeries || typeof targetSeries.attachPrimitive !== 'function') return;
        if (targetSeries._rtx5OverlayFrameSyncAttached) return;
        targetSeries._rtx5OverlayFrameSyncAttached = true;
        var paneView = {
          zOrder: function() {
            return 'top';
          },
          renderer: function() {
            return {
              draw: function(target) {
                if (!series || series !== targetSeries) return;
                drawTradeHistoryOnCanvas(target);
                if (typeof repositionTradeOverlayDomNodes === 'function') {
                  repositionTradeOverlayDomNodes();
                  _lastDrawRepositionedAtMs = Date.now();
                }
              },
            };
          },
        };
        try {
          targetSeries.attachPrimitive({
            attached: function(param) {
              _tradeHistoryCanvasPrimitiveSeries = targetSeries;
              _tradeHistoryCanvasRequestUpdate =
                param && typeof param.requestUpdate === 'function' ? param.requestUpdate : null;
            },
            detached: function() {
              if (_tradeHistoryCanvasPrimitiveSeries === targetSeries) {
                _tradeHistoryCanvasPrimitiveSeries = null;
                _tradeHistoryCanvasRequestUpdate = null;
              }
            },
            updateAllViews: function() {
              // Coordinates are computed live inside draw(target) on every canvas frame.
            },
            paneViews: function() {
              return [paneView];
            },
          });
        } catch (_overlaySyncPrimitiveErr) {
          targetSeries._rtx5OverlayFrameSyncAttached = false;
        }
      }

      // Position-only frame-sync pass for the right-axis live price highlight
      // badge, its right-axis connector extension, and the fallback right price
      // scale labels. Runs inside repositionTradeOverlayDomNodes() on LWC's
      // exact canvas paint frame (including active horizontal pan, kinetic
      // momentum, vertical pan, and pinch-zoom) so the right-side highlight
      // stays frame-locked to moving candles and the live price line.
      function repositionMarketPriceScaleDomNodes(layer) {
        if (!series || typeof series.priceToCoordinate !== 'function') return;

        var coordRangeChanged = false;
        if (typeof resolveRightPriceScaleCoordinateRange === 'function') {
          var coordRange = resolveRightPriceScaleCoordinateRange();
          if (coordRange && isFinite(coordRange.from) && isFinite(coordRange.to)) {
            var nextCoordRangeKey =
              coordRange.from.toFixed(6) + ':' + coordRange.to.toFixed(6);
            if (nextCoordRangeKey !== _lastSyncedRightScaleCoordRangeKey) {
              coordRangeChanged = true;
              _lastSyncedRightScaleCoordRangeKey = nextCoordRangeKey;
              if (
                typeof isManualVerticalPanRangeLocked === 'function' &&
                !isManualVerticalPanRangeLocked() &&
                !verticalPricePanGestureActive
              ) {
                syntheticRightPriceScaleFallbackRange = null;
              }
              if (typeof renderFallbackRightPriceScaleLabels === 'function') {
                renderFallbackRightPriceScaleLabels();
              }
            }
          }
        }

        if (!layer) return;
        var hasValidLivePrice =
          typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0;
        var askSpec =
          typeof resolveActiveOverlayAskLineSpec === 'function'
            ? resolveActiveOverlayAskLineSpec()
            : null;
        if (!hasValidLivePrice && !askSpec) {
          return;
        }
        var bounds = typeof resolveTradeOverlayPaneBounds === 'function'
          ? resolveTradeOverlayPaneBounds()
          : null;
        var axisMetrics = coordRangeChanged && typeof resolveMarketPriceScaleAxisMetrics === 'function'
          ? resolveMarketPriceScaleAxisMetrics(layer)
          : null;

        var liveY = null;
        var liveVis = 'hidden';
        var liveColor = marketLiveColor || '#2962FF';
        var livePriceRowHeight = MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT;
        var liveBadgeHeight =
          typeof MARKET_LIVE_PRICE_BADGE_HEIGHT === 'number'
            ? MARKET_LIVE_PRICE_BADGE_HEIGHT
            : 32;

        if (hasValidLivePrice) {
          var y = series.priceToCoordinate(lastLivePrice);
          if (typeof y === 'number' && isFinite(y)) {
            liveY = y;
            var visibility = typeof isTradeOverlayYInsidePane === 'function'
              ? (isTradeOverlayYInsidePane(y, bounds) ? 'visible' : 'hidden')
              : 'visible';
            liveVis = visibility;

            var extension = layer._rtx5MarketExtensionNode;
            if ((!extension || extension.parentNode !== layer) && typeof layer.querySelector === 'function') {
              extension = layer.querySelector('.rtx5-market-price-scale-extension:not(.rtx5-market-price-scale-extension-ask)');
              if (!extension) {
                extension = layer.querySelector('.rtx5-market-price-scale-extension');
              }
              if (extension) {
                layer._rtx5MarketExtensionNode = extension;
              }
            }
            if (extension) {
              var nextExtTop = Math.round(y) + 'px';
              if (extension._rtx5Top !== nextExtTop) {
                extension._rtx5Top = nextExtTop;
                extension.style.top = nextExtTop;
              }
              if (axisMetrics) {
                var nextExtLeft = axisMetrics.axisLeft + 'px';
                var nextExtWidth = axisMetrics.axisWidth + 'px';
                if (extension._rtx5Left !== nextExtLeft) {
                  extension._rtx5Left = nextExtLeft;
                  extension.style.left = nextExtLeft;
                }
                if (extension._rtx5Width !== nextExtWidth) {
                  extension._rtx5Width = nextExtWidth;
                  extension.style.width = nextExtWidth;
                }
              }
              if (extension._rtx5Bg !== liveColor) {
                extension._rtx5Bg = liveColor;
                extension.style.background = liveColor;
              }
              if (extension._rtx5LastVis !== visibility) {
                extension._rtx5LastVis = visibility;
                extension.style.visibility = visibility;
              }
            }

            var badgeCache = layer._rtx5MarketBadgesByRole;
            var liveBadge = badgeCache ? badgeCache['rtx5-market-price-scale-badge-live'] : null;
            if ((!liveBadge || liveBadge.parentNode !== layer) && typeof layer.querySelector === 'function') {
              liveBadge = layer.querySelector('.rtx5-market-price-scale-badge.rtx5-market-price-scale-badge-live');
              if (liveBadge) {
                if (!badgeCache) {
                  badgeCache = Object.create(null);
                  layer._rtx5MarketBadgesByRole = badgeCache;
                }
                badgeCache['rtx5-market-price-scale-badge-live'] = liveBadge;
              }
            }
            if (liveBadge) {
              var countdownRow = liveBadge._rtx5CountdownRow ||
                (typeof liveBadge.querySelector === 'function'
                  ? liveBadge.querySelector('.rtx5-market-price-scale-badge-countdown')
                  : null);
              var hasCountdown = Boolean(
                countdownRow &&
                (countdownRow._rtx5Display === 'block' || (countdownRow.style && countdownRow.style.display === 'block'))
              );
              var priceRowHeight = hasCountdown
                ? MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT
                : MARKET_PRICE_SCALE_BADGE_HEIGHT;
              livePriceRowHeight = priceRowHeight;
              liveBadgeHeight = hasCountdown
                ? (typeof MARKET_LIVE_PRICE_BADGE_HEIGHT === 'number' ? MARKET_LIVE_PRICE_BADGE_HEIGHT : 32)
                : MARKET_PRICE_SCALE_BADGE_HEIGHT;
              var nextBadgeTop = Math.round(y - priceRowHeight / 2) + 'px';
              if (liveBadge._rtx5Top !== nextBadgeTop) {
                liveBadge._rtx5Top = nextBadgeTop;
                liveBadge.style.top = nextBadgeTop;
              }
              if (axisMetrics) {
                var nextBadgeLeft = axisMetrics.axisLeft + 'px';
                var nextBadgeWidth = axisMetrics.axisWidth + 'px';
                if (liveBadge._rtx5Left !== nextBadgeLeft) {
                  liveBadge._rtx5Left = nextBadgeLeft;
                  liveBadge.style.left = nextBadgeLeft;
                }
                if (liveBadge._rtx5Width !== nextBadgeWidth) {
                  liveBadge._rtx5Width = nextBadgeWidth;
                  liveBadge.style.width = nextBadgeWidth;
                }
              }
              if (liveBadge._rtx5Bg !== liveColor) {
                liveBadge._rtx5Bg = liveColor;
                liveBadge.style.background = liveColor;
              }
              var nextLiveBadgeTextColor =
                typeof resolveMarketPriceBadgeTextColor === 'function'
                  ? resolveMarketPriceBadgeTextColor(liveColor)
                  : '#FFFFFF';
              if (liveBadge._rtx5Color !== nextLiveBadgeTextColor) {
                liveBadge._rtx5Color = nextLiveBadgeTextColor;
                liveBadge.style.color = nextLiveBadgeTextColor;
              }
              var nextLiveBadgeShadow =
                typeof resolveMarketPriceBadgeBoxShadow === 'function'
                  ? resolveMarketPriceBadgeBoxShadow(
                      'live',
                      liveColor,
                      lastChartBackgroundColor || '#0D1117'
                    )
                  : '0 -1px 0 ' + (lastChartBackgroundColor || '#0D1117') + ', 0 1px 4px rgba(0,0,0,0.34)';
              if (liveBadge._rtx5BoxShadow !== nextLiveBadgeShadow) {
                liveBadge._rtx5BoxShadow = nextLiveBadgeShadow;
                liveBadge.style.boxShadow = nextLiveBadgeShadow;
              }
              if (liveBadge._rtx5LastVis !== visibility) {
                liveBadge._rtx5LastVis = visibility;
                liveBadge.style.visibility = visibility;
              }
              var priceRow = liveBadge._rtx5PriceRow ||
                (typeof liveBadge.querySelector === 'function'
                  ? liveBadge.querySelector('.rtx5-market-price-scale-badge-price')
                  : null);
              if (priceRow && typeof formatMarketPriceScaleBadgeLabel === 'function') {
                var nextPriceText = formatMarketPriceScaleBadgeLabel(lastLivePrice);
                if (priceRow._rtx5Text !== nextPriceText) {
                  priceRow._rtx5Text = nextPriceText;
                  priceRow.textContent = nextPriceText;
                }
              }
            }
          }
        }

        if (askSpec) {
          var askSuppressed =
            typeof isMarketAskLineAtMaxMinimization === 'function' &&
            isMarketAskLineAtMaxMinimization();
          if (typeof syncOverlayLiveAskNativeLineVisibility === 'function') {
            syncOverlayLiveAskNativeLineVisibility(askSuppressed);
          }
          var askY = series.priceToCoordinate(askSpec.price);
          if (typeof askY === 'number' && isFinite(askY)) {
            var askInsidePane = typeof isTradeOverlayYInsidePane === 'function'
              ? (
                  isTradeOverlayYInsidePane(askY, bounds) ||
                  (
                    bounds &&
                    typeof bounds.top === 'number' &&
                    typeof bounds.bottom === 'number' &&
                    askY >= bounds.top - 2 &&
                    askY <= bounds.bottom + 2
                  )
                )
              : true;
            var askVis = askSuppressed
              ? 'hidden'
              : (askInsidePane ? 'visible' : 'hidden');
            var askColor = askSpec.color || (typeof barDownColor === 'string' && barDownColor) || '#EF5350';
            var askRowHeight = MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT;
            var askStackedTopPx =
              typeof resolveMarketAskBadgeTop === 'function'
                ? resolveMarketAskBadgeTop(
                    askY,
                    liveY,
                    liveVis === 'visible',
                    livePriceRowHeight,
                    liveBadgeHeight,
                    bounds
                  )
                : Math.round(askY - askRowHeight / 2);

            var askExtension = layer._rtx5MarketAskExtensionNode;
            if ((!askExtension || askExtension.parentNode !== layer) && typeof layer.querySelector === 'function') {
              askExtension = layer.querySelector('.rtx5-market-price-scale-extension-ask');
              if (askExtension) {
                layer._rtx5MarketAskExtensionNode = askExtension;
              }
            }
            var askBadgeCache = layer._rtx5MarketBadgesByRole;
            var askBadge = askBadgeCache ? askBadgeCache['rtx5-market-price-scale-badge-ask'] : null;
            if ((!askBadge || askBadge.parentNode !== layer) && typeof layer.querySelector === 'function') {
              askBadge = layer.querySelector('.rtx5-market-price-scale-badge.rtx5-market-price-scale-badge-ask');
              if (askBadge) {
                if (!askBadgeCache) {
                  askBadgeCache = Object.create(null);
                  layer._rtx5MarketBadgesByRole = askBadgeCache;
                }
                askBadgeCache['rtx5-market-price-scale-badge-ask'] = askBadge;
              }
            }
            // If a drag started before Ask DOM nodes were materialized (e.g. right after
            // chart data refresh or symbol switch), create them lazily once so Ask stays visible.
            if (!askBadge && typeof renderMarketPriceScaleBadges === 'function') {
              renderMarketPriceScaleBadges(layer);
              askBadgeCache = layer._rtx5MarketBadgesByRole;
              askBadge = askBadgeCache ? askBadgeCache['rtx5-market-price-scale-badge-ask'] : null;
            }
            if (!askExtension && typeof renderMarketPriceScaleExtensions === 'function') {
              renderMarketPriceScaleExtensions(layer);
              askExtension = layer._rtx5MarketAskExtensionNode;
            }
            if (askExtension) {
              var nextAskExtTop = Math.round(askStackedTopPx + askRowHeight / 2) + 'px';
              if (askExtension._rtx5Top !== nextAskExtTop) {
                askExtension._rtx5Top = nextAskExtTop;
                askExtension.style.top = nextAskExtTop;
              }
              if (axisMetrics) {
                var nextAskExtLeft = axisMetrics.axisLeft + 'px';
                var nextAskExtWidth = axisMetrics.axisWidth + 'px';
                if (askExtension._rtx5Left !== nextAskExtLeft) {
                  askExtension._rtx5Left = nextAskExtLeft;
                  askExtension.style.left = nextAskExtLeft;
                }
                if (askExtension._rtx5Width !== nextAskExtWidth) {
                  askExtension._rtx5Width = nextAskExtWidth;
                  askExtension.style.width = nextAskExtWidth;
                }
              }
              if (askExtension._rtx5Bg !== askColor) {
                askExtension._rtx5Bg = askColor;
                askExtension.style.background = askColor;
              }
              if (askExtension._rtx5LastVis !== askVis) {
                askExtension._rtx5LastVis = askVis;
                askExtension.style.visibility = askVis;
              }
            }
            if (askBadge) {
              var nextAskBadgeTop = askStackedTopPx + 'px';
              if (askBadge._rtx5Top !== nextAskBadgeTop) {
                askBadge._rtx5Top = nextAskBadgeTop;
                askBadge.style.top = nextAskBadgeTop;
              }
              if (axisMetrics) {
                var nextAskBadgeLeft = axisMetrics.axisLeft + 'px';
                var nextAskBadgeWidth = axisMetrics.axisWidth + 'px';
                if (askBadge._rtx5Left !== nextAskBadgeLeft) {
                  askBadge._rtx5Left = nextAskBadgeLeft;
                  askBadge.style.left = nextAskBadgeLeft;
                }
                if (askBadge._rtx5Width !== nextAskBadgeWidth) {
                  askBadge._rtx5Width = nextAskBadgeWidth;
                  askBadge.style.width = nextAskBadgeWidth;
                }
              }
              if (askBadge._rtx5Bg !== askColor) {
                askBadge._rtx5Bg = askColor;
                askBadge.style.background = askColor;
              }
              var nextAskBadgeTextColor =
                typeof resolveMarketPriceBadgeTextColor === 'function'
                  ? resolveMarketPriceBadgeTextColor(askColor)
                  : '#FFFFFF';
              if (askBadge._rtx5Color !== nextAskBadgeTextColor) {
                askBadge._rtx5Color = nextAskBadgeTextColor;
                askBadge.style.color = nextAskBadgeTextColor;
              }
              var nextAskBadgeShadow =
                typeof resolveMarketPriceBadgeBoxShadow === 'function'
                  ? resolveMarketPriceBadgeBoxShadow(
                      'ask',
                      askColor,
                      lastChartBackgroundColor || '#0D1117'
                    )
                  : '0 1px 3px rgba(0,0,0,0.28)';
              if (askBadge._rtx5BoxShadow !== nextAskBadgeShadow) {
                askBadge._rtx5BoxShadow = nextAskBadgeShadow;
                askBadge.style.boxShadow = nextAskBadgeShadow;
              }
              if (askBadge._rtx5LastVis !== askVis) {
                askBadge._rtx5LastVis = askVis;
                askBadge.style.visibility = askVis;
              }
              var askPriceRow = askBadge._rtx5PriceRow ||
                (typeof askBadge.querySelector === 'function'
                  ? askBadge.querySelector('.rtx5-market-price-scale-badge-price')
                  : null);
              if (askPriceRow && typeof formatMarketPriceScaleBadgeLabel === 'function') {
                var nextAskPriceText = formatMarketPriceScaleBadgeLabel(askSpec.price);
                if (askPriceRow._rtx5Text !== nextAskPriceText) {
                  askPriceRow._rtx5Text = nextAskPriceText;
                  askPriceRow.textContent = nextAskPriceText;
                }
              }
            }

            if (
              !askSuppressed &&
              hasValidLivePrice &&
              typeof liveY === 'number' &&
              isFinite(liveY) &&
              typeof renderMarketSeparatedSpreadLines === 'function'
            ) {
              renderMarketSeparatedSpreadLines(layer, liveY, liveColor, askY, askColor, bounds);
            } else if (typeof hideMarketSeparatedSpreadLines === 'function') {
              hideMarketSeparatedSpreadLines(layer);
            }
          } else if (typeof hideMarketSeparatedSpreadLines === 'function') {
            hideMarketSeparatedSpreadLines(layer);
          }
        } else {
          if (typeof syncOverlayLiveAskNativeLineVisibility === 'function') {
            syncOverlayLiveAskNativeLineVisibility(false);
          }
          if (typeof clearMarketSeparatedSpreadLines === 'function') {
            clearMarketSeparatedSpreadLines(layer);
          }
        }
      }

      // Position-only pass over the trade-anchored overlay DOM (entry/SL/TP
      // dotted lines, their BUY/SELL labels, right-axis price boxes). It
      // recomputes each node's y from the trade's REAL price via
      // series.priceToCoordinate on every visible-range change -- including
      // active pan / pinch / momentum frames -- so markers stay glued to their
      // price while the chart moves. The position action bars use the same
      // price projection as their entry lines and axis boxes. Price-line nodes are never rebuilt here;
      // keyed closed-trade connectors are recalculated from their two exact
      // coordinates and pruned independently when history changes.
      function repositionTradeOverlayDomNodes() {
        if (repositionTradeOverlayDomNodes._running) return;
        repositionTradeOverlayDomNodes._running = true;
        var didBeginMetricsCache = false;
        try {
          if (!series || typeof series.priceToCoordinate !== 'function') return;
          if (typeof beginFramePrimaryPaneMetricsCache === 'function') {
            beginFramePrimaryPaneMetricsCache();
            didBeginMetricsCache = true;
          }
          var appliedHasDomGeometry =
            _appliedOverlayPayload &&
            (
              (Array.isArray(_appliedOverlayPayload.priceLines) &&
                _appliedOverlayPayload.priceLines.length > 0) ||
              (Array.isArray(_appliedOverlayPayload.tradeHistorySegments) &&
                _appliedOverlayPayload.tradeHistorySegments.length > 0) ||
              hasTradeHistoryArrowMarkers(_appliedOverlayPayload)
            );
          var payload =
            appliedHasDomGeometry
              ? _appliedOverlayPayload
              : _overlayPayload;
          // Always keep open/close arrows and dotted connectors frame-locked to
          // the candles during horizontal pan, momentum glide, vertical pan, and pinch-zoom.
          var historyLayer = ensureOverlayLabelLayer();
          if (historyLayer) {
            renderTradeHistorySegmentDom(historyLayer, payload, null, true);
          }
          if (typeof repositionMarketPriceScaleDomNodes === 'function') {
            repositionMarketPriceScaleDomNodes(historyLayer);
          }
          var lines = payload && Array.isArray(payload.priceLines) ? payload.priceLines : [];
          if (lines.length === 0) return;
          var bounds = resolveTradeOverlayPaneBounds();
          var anchoredLabelRecords = [];
          var anchoredLabelLane = resolveAnchoredOverlayLabelLane(_overlayLabelLayer, false);
          var openPositionLabelLane = resolveAnchoredOverlayLabelLane(_overlayLabelLayer, true);
          var repositionPaneMetrics = typeof resolvePrimaryPaneMetrics === 'function'
            ? resolvePrimaryPaneMetrics()
            : null;
          var repositionAxisMetrics = typeof resolveMarketPriceScaleAxisMetrics === 'function'
            ? resolveMarketPriceScaleAxisMetrics(_overlayLabelLayer)
            : null;
          var repositionLineLeft = repositionPaneMetrics
            ? Math.max(0, Math.round(repositionPaneMetrics.leftAxisWidth || 0))
            : null;
          var repositionLineWidth =
            repositionLineLeft !== null
              ? (
                  repositionAxisMetrics &&
                  typeof repositionAxisMetrics.axisLeft === 'number' &&
                  isFinite(repositionAxisMetrics.axisLeft) &&
                  repositionAxisMetrics.axisLeft > repositionLineLeft
                    ? Math.max(0, Math.round(repositionAxisMetrics.axisLeft - repositionLineLeft))
                    : Math.max(0, Math.round((repositionPaneMetrics && repositionPaneMetrics.paneWidth) || 0))
                )
              : 0;
          var repositionLineLeftStr = repositionLineLeft !== null ? (repositionLineLeft + 'px') : null;
          var repositionLineWidthStr = repositionLineWidth > 0 ? (repositionLineWidth + 'px') : null;
          var repositionBoxLeftStr =
            repositionAxisMetrics && typeof repositionAxisMetrics.axisLeft === 'number' && isFinite(repositionAxisMetrics.axisLeft)
              ? (Math.round(repositionAxisMetrics.axisLeft) + 'px')
              : null;
          var repositionBoxWidthStr =
            repositionAxisMetrics && typeof repositionAxisMetrics.axisWidth === 'number' && isFinite(repositionAxisMetrics.axisWidth) && repositionAxisMetrics.axisWidth > 0
              ? (Math.round(repositionAxisMetrics.axisWidth) + 'px')
              : null;
          var repositionCancelLeft = (repositionLineLeft !== null ? repositionLineLeft : 0) + 4;
          var repositionCancelLeftStr = repositionCancelLeft + 'px';
          for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (!ln || !ln.id || typeof ln.price !== 'number' || !isFinite(ln.price)) continue;
            var lineNode = _overlayDomNodesByKey['line:' + ln.id];
            var labelNode = _overlayDomNodesByKey['label:anchored:' + ln.id];
            var boxNode = _overlayDomNodesByKey['box:' + ln.id];
            var cancelNode = _overlayDomNodesByKey['cancel:' + ln.id];
            if (!lineNode && !labelNode && !boxNode && !cancelNode) continue;
            var y = series.priceToCoordinate(ln.price);
            if (typeof y !== 'number' || !isFinite(y)) continue;
            renderPendingOrderDraftAdornment(_overlayLabelLayer, ln, y, bounds, null);
            var visibility = isTradeOverlayYInsidePane(y, bounds) ? 'visible' : 'hidden';
            var isOpenPosition = isOpenPositionOverlayLine(ln);
            if (lineNode) {
              if (!isOpenPosition) {
                var nextNonOpenLineY = typeof snapOverlayLineY === 'function'
                  ? snapOverlayLineY(y)
                  : Math.round(y);
                var nextNonOpenLineTop = nextNonOpenLineY + 'px';
                if (lineNode._rtx5LastTop !== nextNonOpenLineTop) {
                  lineNode._rtx5LastTop = nextNonOpenLineTop;
                  if (typeof snapOverlayLineY === 'function') {
                    lineNode.style.top = nextNonOpenLineTop;
                  } else {
                    lineNode.style.top = Math.round(y) + 'px';
                  }
                }
                if (lineNode._rtx5LastVis !== visibility) {
                  lineNode._rtx5LastVis = visibility;
                  lineNode.style.visibility = visibility;
                }
                if (repositionLineLeftStr && lineNode._rtx5LastLeft !== repositionLineLeftStr) {
                  lineNode._rtx5LastLeft = repositionLineLeftStr;
                  lineNode.style.left = repositionLineLeftStr;
                }
                if (repositionLineWidthStr && lineNode._rtx5LastWidth !== repositionLineWidthStr) {
                  lineNode._rtx5LastWidth = repositionLineWidthStr;
                  lineNode.style.width = repositionLineWidthStr;
                }
              }
            }
            if (labelNode) {
              var isPendingDraftOrEntry = isPendingOrderDraftLine(ln) || ln.id.indexOf('order-entry-') === 0 || ln.id.indexOf('order-stop-limit-') === 0;
              if (isPendingDraftOrEntry) {
                applyPendingOrderDraftLabelLayout(labelNode);
              } else {
                var isStopLossOrTakeProfit = typeof isStopLossOrTakeProfitOverlayLine === 'function'
                  ? isStopLossOrTakeProfitOverlayLine(ln)
                  : !!(ln && typeof ln.id === 'string' && /^(?:sl-|tp-|order-sl-|order-tp-|chart-trade-sl-preview|chart-trade-tp-preview)/.test(ln.id));
                var isLeftAnchored = isOpenPosition || isStopLossOrTakeProfit;
                applyAnchoredOverlayLabelLane(
                  labelNode,
                  isLeftAnchored ? openPositionLabelLane : anchoredLabelLane,
                  isLeftAnchored ? 'left' : 'center'
                );
              }
              if (cancelNode) {
                var offsetLabelLeftStr = (repositionCancelLeft + 24) + 'px';
                if (labelNode.style.left !== offsetLabelLeftStr) {
                  labelNode.style.left = offsetLabelLeftStr;
                  labelNode._rtx5LastLaneKey = '';
                  labelNode._rtx5LastDraftLayoutKey = '';
                }
              }
              if (!isOpenPosition && labelNode._rtx5LastVis !== visibility) {
                labelNode._rtx5LastVis = visibility;
                labelNode.style.visibility = visibility;
              }
            }
            if (labelNode || isOpenPosition) {
              anchoredLabelRecords.push({
                boxNode: boxNode,
                positionControl: ln.positionControl,
                positionSide: ln.positionSide,
                positionVolume: typeof ln.positionVolume === 'number' && isFinite(ln.positionVolume) ? ln.positionVolume : null,
                positionProfitColor: typeof ln.positionProfitColor === 'string' && ln.positionProfitColor ? ln.positionProfitColor : '',
                positionLossColor: typeof ln.positionLossColor === 'string' && ln.positionLossColor ? ln.positionLossColor : '',
                labelSideText: ln.labelSideText,
                labelSideColor: ln.labelSideColor,
                labelValueText: ln.labelValueText,
                labelValueColor: ln.labelValueColor,
                color: ln.color,
                id: ln.id,
                isOpenPosition: isOpenPosition,
                labelMinTop: typeof ln.labelMinTop === 'number' && isFinite(ln.labelMinTop)
                  ? ln.labelMinTop
                  : null,
                node: labelNode,
                lineNode: lineNode,
                paneVisible: visibility === 'visible',
                y: y,
              });
            }
            if (boxNode) {
              if (!isOpenPosition) {
                var boxHeight = OVERLAY_POSITION_BOX_HEIGHT;
                var nextNonOpenBoxTop = Math.round(y - boxHeight / 2) + 'px';
                if (boxNode._rtx5LastTop !== nextNonOpenBoxTop) {
                  boxNode._rtx5LastTop = nextNonOpenBoxTop;
                  boxNode.style.top = nextNonOpenBoxTop;
                }
                if (boxNode._rtx5LastVis !== visibility) {
                  boxNode._rtx5LastVis = visibility;
                  boxNode.style.visibility = visibility;
                }
                if (repositionBoxLeftStr && boxNode._rtx5LastBoxLeft !== repositionBoxLeftStr) {
                  boxNode._rtx5LastBoxLeft = repositionBoxLeftStr;
                  boxNode.style.left = repositionBoxLeftStr;
                }
                if (repositionBoxWidthStr && boxNode._rtx5LastBoxWidth !== repositionBoxWidthStr) {
                  boxNode._rtx5LastBoxWidth = repositionBoxWidthStr;
                  boxNode.style.width = repositionBoxWidthStr;
                }
              }
            }
            if (cancelNode) {
              var nextCancelTopStr = Math.round(y - 10) + 'px';
              if (cancelNode._rtx5LastTop !== nextCancelTopStr) {
                cancelNode._rtx5LastTop = nextCancelTopStr;
                cancelNode.style.top = nextCancelTopStr;
              }
              if (cancelNode._rtx5LastVis !== visibility) {
                cancelNode._rtx5LastVis = visibility;
                cancelNode.style.visibility = visibility;
              }
              if (repositionCancelLeftStr && cancelNode._rtx5LastLeft !== repositionCancelLeftStr) {
                cancelNode._rtx5LastLeft = repositionCancelLeftStr;
                cancelNode.style.left = repositionCancelLeftStr;
              }
            }
          }
          anchoredLabelRecords.sort(function(left, right) {
            if (left.y !== right.y) return left.y - right.y;
            var lid = String(left.id || '');
            var rid = String(right.id || '');
            return lid < rid ? -1 : lid > rid ? 1 : 0;
          });
          var anchoredLabelTops = resolveAnchoredOverlayLabelTops(anchoredLabelRecords);
          var repositionOverlap = resolveOpenPositionOverlapClusters(anchoredLabelRecords, anchoredLabelTops, bounds);
          var repositionActiveDraftYs = [];
          for (var draftYIdx = 0; draftYIdx < anchoredLabelRecords.length; draftYIdx++) {
            var draftRec = anchoredLabelRecords[draftYIdx];
            if (
              draftRec &&
              draftRec.paneVisible &&
              typeof draftRec.id === 'string' &&
              (
                draftRec.id === 'chart-trade-entry-preview' ||
                draftRec.id === 'chart-trade-stop-limit-preview' ||
                draftRec.id === 'chart-trade-sl-preview' ||
                draftRec.id === 'chart-trade-tp-preview'
              )
            ) {
              repositionActiveDraftYs.push(draftRec.y);
            }
          }
          var lastVisiblePersistedStopY = null;
          var lastVisibleRepositionBoxTop = null;
          for (var labelIndex = 0; labelIndex < anchoredLabelRecords.length; labelIndex++) {
            var record = anchoredLabelRecords[labelIndex];
            var overlapState = record.isOpenPosition ? repositionOverlap[labelIndex] : null;
            var labelTop =
              overlapState && typeof overlapState.resolvedTop === 'number' && isFinite(overlapState.resolvedTop)
                ? overlapState.resolvedTop
                : anchoredLabelTops[labelIndex];
            var recordId = typeof record.id === 'string' ? record.id : '';
            var isPersistedStopRec =
              recordId.indexOf('sl-') === 0 ||
              recordId.indexOf('tp-') === 0 ||
              recordId.indexOf('order-sl-') === 0 ||
              recordId.indexOf('order-tp-') === 0;
            var stopOccluded = false;
            if (isPersistedStopRec && record.paneVisible) {
              for (var dCheckIdx = 0; dCheckIdx < repositionActiveDraftYs.length; dCheckIdx++) {
                if (Math.abs(repositionActiveDraftYs[dCheckIdx] - record.y) <= 18) {
                  stopOccluded = true;
                  break;
                }
              }
              if (!stopOccluded && lastVisiblePersistedStopY !== null && Math.abs(record.y - lastVisiblePersistedStopY) <= 14) {
                stopOccluded = true;
              }
              if (!stopOccluded) {
                lastVisiblePersistedStopY = record.y;
              }
            }
            if (isPersistedStopRec) {
              var stopVis = record.paneVisible && !stopOccluded ? 'visible' : 'hidden';
              if (record.node && record.node._rtx5LastVis !== stopVis) {
                record.node._rtx5LastVis = stopVis;
                record.node.style.visibility = stopVis;
              }
              var stopCancelNode = _overlayDomNodesByKey['cancel:' + recordId];
              if (stopCancelNode && stopCancelNode._rtx5LastVis !== stopVis) {
                stopCancelNode._rtx5LastVis = stopVis;
                stopCancelNode.style.visibility = stopVis;
              }
            }
            var hiddenByHeader = false;
            if (record.isOpenPosition && record.paneVisible && (!overlapState || overlapState.occludedLabel !== true) && typeof resolveOpenPositionHeaderSafeLabel === 'function') {
              var nextVisibleOpenTop = null;
              for (var nextIdx = labelIndex + 1; nextIdx < anchoredLabelRecords.length; nextIdx++) {
                var nextRec = anchoredLabelRecords[nextIdx];
                if (!nextRec || !nextRec.isOpenPosition || !nextRec.paneVisible) continue;
                var nextOv = repositionOverlap[nextIdx];
                if (nextOv && nextOv.occludedLabel === true) continue;
                nextVisibleOpenTop =
                  nextOv && typeof nextOv.resolvedTop === 'number' && isFinite(nextOv.resolvedTop)
                    ? nextOv.resolvedTop
                    : anchoredLabelTops[nextIdx];
                break;
              }
              var headerSafeReposition = resolveOpenPositionHeaderSafeLabel(
                labelTop,
                record.y,
                record.labelMinTop,
                nextVisibleOpenTop
              );
              labelTop = headerSafeReposition.top;
              hiddenByHeader = headerSafeReposition.hiddenByHeader === true;
            }
            if (record.node) {
              var nextLabelTopStr = labelTop + 'px';
              if (record.node._rtx5LastTop !== nextLabelTopStr) {
                record.node._rtx5LastTop = nextLabelTopStr;
                record.node.style.top = labelTop + 'px';
              }
              if (record.isOpenPosition) {
                var effectiveRepositionColor =
                  (overlapState && overlapState.isCluster && overlapState.clusterColor)
                    ? overlapState.clusterColor
                    : (record.labelSideColor || record.color || '#2962FF');
                var nextSideText = (overlapState && overlapState.isCluster && overlapState.clusterSideText)
                  ? overlapState.clusterSideText
                  : (overlapState && overlapState.resolvedSideText ? overlapState.resolvedSideText : record.labelSideText);
                var nextValueText = (overlapState && overlapState.isCluster && overlapState.clusterValueText)
                  ? overlapState.clusterValueText
                  : record.labelValueText;
                var nextValueColor = (overlapState && overlapState.isCluster)
                  ? (overlapState.clusterValueColor || effectiveRepositionColor)
                  : (record.labelValueColor || effectiveRepositionColor);
                if (overlapState && overlapState.isCluster) {
                  record.node._rtx5ClusterMemberIds = overlapState.memberIds;
                  record.node._rtx5ClusterCurrency = overlapState.clusterCurrency || '';
                  record.node._rtx5ClusterProfitColor = overlapState.clusterProfitColor || '#2962FF';
                  record.node._rtx5ClusterLossColor = overlapState.clusterLossColor || '#DC2626';
                } else {
                  record.node._rtx5ClusterMemberIds = null;
                  record.node._rtx5ClusterCurrency = '';
                  record.node._rtx5ClusterProfitColor = '';
                  record.node._rtx5ClusterLossColor = '';
                }
                if (record.node.childNodes && record.node.childNodes.length === 3) {
                  if (nextSideText && record.node._rtx5LastSideText !== nextSideText) {
                    record.node._rtx5LastSideText = nextSideText;
                    record.node.childNodes[0].textContent = nextSideText;
                  }
                  if (nextValueText && record.node._rtx5LastValText !== nextValueText) {
                    record.node._rtx5LastValText = nextValueText;
                    record.node.childNodes[2].textContent = nextValueText;
                  }
                  if (record.node._rtx5LastColor !== effectiveRepositionColor) {
                    record.node.childNodes[0].style.color = effectiveRepositionColor;
                    record.node.childNodes[1].style.color = effectiveRepositionColor;
                    record.node.style.color = effectiveRepositionColor;
                    record.node._rtx5LastColor = effectiveRepositionColor;
                  }
                  if (record.node._rtx5LastValColor !== nextValueColor) {
                    record.node.childNodes[2].style.color = nextValueColor;
                    record.node._rtx5LastValColor = nextValueColor;
                  }
                } else if (record.node._rtx5LastColor !== effectiveRepositionColor) {
                  record.node._rtx5LastColor = effectiveRepositionColor;
                  record.node.style.color = effectiveRepositionColor;
                }
                applyOpenPositionLabelBadgeChrome(record.node, effectiveRepositionColor);
                var nextNodeVis =
                  record.paneVisible && !hiddenByHeader && (!overlapState || overlapState.occludedLabel !== true)
                    ? 'visible'
                    : 'hidden';
                if (record.node._rtx5LastVis !== nextNodeVis) {
                  record.node._rtx5LastVis = nextNodeVis;
                  record.node.style.visibility = nextNodeVis;
                }
                var nextNodeDisp = nextNodeVis === 'visible'
                  ? (record.node._rtx5OpenBadgeChromeApplied ? 'inline-flex' : 'block')
                  : 'none';
                if (record.node._rtx5LastDisplay !== nextNodeDisp) {
                  record.node._rtx5LastDisplay = nextNodeDisp;
                  record.node.style.display = nextNodeDisp;
                }
              }
            }
            if (record.isOpenPosition) {
              var rowY = record.y;
              rowY = typeof snapOverlayLineY === 'function'
                ? snapOverlayLineY(rowY)
                : Math.round(rowY);
              var rowOutcomeColor =
                (overlapState && overlapState.isCluster && overlapState.clusterColor)
                  ? overlapState.clusterColor
                  : (record.labelSideColor || record.color || '#5CA8FF');
              if (record.lineNode) {
                var rowYStr = rowY + 'px';
                if (record.lineNode._rtx5LastTop !== rowYStr) {
                  record.lineNode._rtx5LastTop = rowYStr;
                  record.lineNode.style.top = rowY + 'px';
                }
                if (repositionLineLeftStr && record.lineNode._rtx5LastLeft !== repositionLineLeftStr) {
                  record.lineNode._rtx5LastLeft = repositionLineLeftStr;
                  record.lineNode.style.left = repositionLineLeftStr;
                }
                if (repositionLineWidthStr && record.lineNode._rtx5LastWidth !== repositionLineWidthStr) {
                  record.lineNode._rtx5LastWidth = repositionLineWidthStr;
                  record.lineNode.style.width = repositionLineWidthStr;
                }
                if (typeof applyOpenPositionLineStroke === 'function') {
                  applyOpenPositionLineStroke(record.lineNode, rowOutcomeColor);
                } else if (record.lineNode._rtx5LastLineColor !== rowOutcomeColor) {
                  record.lineNode._rtx5LastLineColor = rowOutcomeColor;
                  record.lineNode.style.borderTop = '1px dashed ' + rowOutcomeColor;
                  record.lineNode.style.backgroundImage =
                    'repeating-linear-gradient(to right, ' + rowOutcomeColor + ' 0px, ' + rowOutcomeColor + ' 6px, transparent 6px, transparent 10px)';
                }
                var nextLineVis =
                  record.paneVisible && (!overlapState || overlapState.occludedLine !== true)
                    ? 'visible'
                    : 'hidden';
                if (record.lineNode._rtx5LastVis !== nextLineVis) {
                  record.lineNode._rtx5LastVis = nextLineVis;
                  record.lineNode.style.visibility = nextLineVis;
                }
                var nextLineDisp = nextLineVis === 'visible' ? 'block' : 'none';
                if (record.lineNode._rtx5LastDisplay !== nextLineDisp) {
                  record.lineNode._rtx5LastDisplay = nextLineDisp;
                  record.lineNode.style.display = nextLineDisp;
                }
                var nextLineOpacity =
                  overlapState && typeof overlapState.lineOpacity === 'string'
                    ? overlapState.lineOpacity
                    : '1';
                if (record.lineNode._rtx5LastOpacity !== nextLineOpacity) {
                  record.lineNode._rtx5LastOpacity = nextLineOpacity;
                  record.lineNode.style.opacity = nextLineOpacity;
                }
              }
              if (record.boxNode) {
                var boxTop = Math.round(rowY - OVERLAY_POSITION_BOX_HEIGHT / 2);
                var boxTopStr = boxTop + 'px';
                if (record.boxNode._rtx5LastTop !== boxTopStr) {
                  record.boxNode._rtx5LastTop = boxTopStr;
                  record.boxNode.style.top = Math.round(rowY - OVERLAY_POSITION_BOX_HEIGHT / 2) + 'px';
                }
                if (repositionBoxLeftStr && record.boxNode._rtx5LastBoxLeft !== repositionBoxLeftStr) {
                  record.boxNode._rtx5LastBoxLeft = repositionBoxLeftStr;
                  record.boxNode.style.left = repositionBoxLeftStr;
                }
                if (repositionBoxWidthStr && record.boxNode._rtx5LastBoxWidth !== repositionBoxWidthStr) {
                  record.boxNode._rtx5LastBoxWidth = repositionBoxWidthStr;
                  record.boxNode.style.width = repositionBoxWidthStr;
                }
                if (record.boxNode._rtx5LastBoxColor !== rowOutcomeColor) {
                  record.boxNode._rtx5LastBoxColor = rowOutcomeColor;
                  record.boxNode._rtx5LastFg = rowOutcomeColor;
                  record.boxNode.style.color = rowOutcomeColor;
                  record.boxNode.style.border = '1px solid ' + rowOutcomeColor;
                }
                var boxOccluded = Boolean(overlapState && overlapState.occludedLine === true);
                if (record.paneVisible && !boxOccluded) {
                  if (
                    lastVisibleRepositionBoxTop !== null &&
                    Math.abs(boxTop - lastVisibleRepositionBoxTop) < OVERLAY_POSITION_BOX_HEIGHT + 2
                  ) {
                    boxOccluded = true;
                  } else {
                    lastVisibleRepositionBoxTop = boxTop;
                  }
                }
                var nextBoxVis = record.paneVisible && !boxOccluded ? 'visible' : 'hidden';
                if (record.boxNode._rtx5LastVis !== nextBoxVis) {
                  record.boxNode._rtx5LastVis = nextBoxVis;
                  record.boxNode.style.visibility = nextBoxVis;
                }
                var nextBoxDisp = nextBoxVis === 'visible' ? 'block' : 'none';
                if (record.boxNode._rtx5LastDisplay !== nextBoxDisp) {
                  record.boxNode._rtx5LastDisplay = nextBoxDisp;
                  record.boxNode.style.display = nextBoxDisp;
                }
              }
            }
          }
        } catch (_repositionTradeOverlayErr) {
        } finally {
          repositionTradeOverlayDomNodes._running = false;
          if (didBeginMetricsCache && typeof endFramePrimaryPaneMetricsCache === 'function') {
            endFramePrimaryPaneMetricsCache();
          }
        }
      }

      function scheduleTradeOverlayReposition() {
        // When the canvas primitive is attached, paneView.renderer().draw() moves both the
        // canvas trade-history layer and DOM trade lines on LWC's exact canvas paint frame;
        // otherwise reposition immediately so fallback environments stay responsive too.
        if (typeof _tradeHistoryCanvasPrimitiveSeries === 'undefined' || _tradeHistoryCanvasPrimitiveSeries !== series) {
          repositionTradeOverlayDomNodes();
        }
        if (tradeOverlayRepositionRaf) return;
        try {
          tradeOverlayRepositionRaf = requestAnimationFrame(function() {
            tradeOverlayRepositionRaf = 0;
            refreshTradeHistoryMarkerScale(false);
            if (Date.now() - _lastDrawRepositionedAtMs >= 14) {
              repositionTradeOverlayDomNodes();
            }
          });
        } catch (_scheduleTradeRepositionErr) {
          tradeOverlayRepositionRaf = 0;
          refreshTradeHistoryMarkerScale(false);
          repositionTradeOverlayDomNodes();
        }
      }

      function resolveOverlayDisplayDecimals() {
        return typeof lastRequestedDisplayDecimals === 'number' && isFinite(lastRequestedDisplayDecimals)
          ? Math.max(0, Math.min(10, Math.round(lastRequestedDisplayDecimals)))
          : resolveRightPriceScaleFallbackDecimals();
      }

      function roundOverlayDragPrice(price) {
        if (typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return null;
        }
        var decimals = resolveOverlayDisplayDecimals();
        return Number(price.toFixed(decimals));
      }

      function sanitizeOverlayDragPrice(price) {
        if (typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return null;
        }
        return price;
      }

      function getOverlayAxisLabelPriceKey(price) {
        var decimals = resolveOverlayDisplayDecimals();
        return Number(price).toFixed(decimals);
      }

      var positionStopDragRequestId = 0;
      function postChartTradeLineDrag(phase, dragKey, price, controlOverride) {
        if (!dragKey) return;
        try {
          var lines = (_overlayPayload && _overlayPayload.priceLines) || [];
          var dragLine = lines.find(function(line) { return line.dragKey === dragKey; });
          var control = (dragLine && dragLine.positionControl) || controlOverride || null;
          if (control && phase === 'start') positionStopDragRequestId = ++positionControlRequestId;
          window.ReactNativeWebView.postMessage(JSON.stringify(Object.assign({}, control || {}, {
            dataContextSig: lastInitDataContextSig,
            requestId: control ? positionStopDragRequestId : undefined,
            levelRole: dragKey.indexOf('position-stop:sl:') === 0 ? 'sl' : 'tp',
            type: 'CHART_TRADE_LINE_DRAG',
            phase: phase,
            dragKey: dragKey,
            price: typeof price === 'number' && isFinite(price) ? price : undefined,
          })));
        } catch (_e) {}
      }

      var pendingChartTradeLineDragMove = null;
      var chartTradeLineDragMoveFrame = null;
      var chartTradeLineDragMoveTimer = null;
      var lastChartTradeLineDragNativeMoveAt = 0;

      function cancelChartTradeLineDragMove() {
        if (chartTradeLineDragMoveFrame !== null) {
          try {
            cancelAnimationFrame(chartTradeLineDragMoveFrame);
          } catch (_e) {}
          chartTradeLineDragMoveFrame = null;
        }
        if (chartTradeLineDragMoveTimer !== null) {
          try {
            clearTimeout(chartTradeLineDragMoveTimer);
          } catch (_e) {}
          chartTradeLineDragMoveTimer = null;
        }
        pendingChartTradeLineDragMove = null;
      }

      function flushChartTradeLineDragMove() {
        chartTradeLineDragMoveFrame = null;
        if (!activeTradeLineDrag) {
          cancelChartTradeLineDragMove();
          return;
        }
        var pending = pendingChartTradeLineDragMove;
        if (!pending || !pending.dragKey) return;
        var now = Date.now();
        var delay = CHART_TRADE_LINE_DRAG_NATIVE_MOVE_INTERVAL_MS - (now - lastChartTradeLineDragNativeMoveAt);
        if (delay > 0) {
          chartTradeLineDragMoveTimer = setTimeout(function() {
            chartTradeLineDragMoveTimer = null;
            chartTradeLineDragMoveFrame = requestAnimationFrame(flushChartTradeLineDragMove);
          }, delay);
          return;
        }
        pendingChartTradeLineDragMove = null;
        lastChartTradeLineDragNativeMoveAt = now;
        postChartTradeLineDrag('move', pending.dragKey, pending.price);
      }

      function scheduleChartTradeLineDragMove(dragKey, price) {
        if (!dragKey || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return;
        }
        pendingChartTradeLineDragMove = { dragKey: dragKey, price: price };
        if (chartTradeLineDragMoveFrame !== null || chartTradeLineDragMoveTimer !== null) {
          return;
        }
        try {
          chartTradeLineDragMoveFrame = requestAnimationFrame(flushChartTradeLineDragMove);
        } catch (_e) {
          flushChartTradeLineDragMove();
        }
      }

      function resolveDraggableOverlayPriceLines() {
        var lines = Array.isArray(_overlayPayload && _overlayPayload.priceLines) ? _overlayPayload.priceLines : [];
        var draggable = [];
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i];
          if (!ln || typeof ln.dragKey !== 'string' || !ln.dragKey) continue;
          if (typeof ln.price !== 'number' || !isFinite(ln.price) || ln.price <= 0) continue;
          draggable.push(ln);
        }
        return draggable;
      }

      function pickDraggableOverlayLineAtY(y) {
        if (!series || typeof y !== 'number' || !isFinite(y)) {
          return null;
        }
        var draggableLines = resolveDraggableOverlayPriceLines();
        var hasActiveTradeDraft = false;
        for (var di = 0; di < draggableLines.length; di++) {
          var dLine = draggableLines[di];
          if (
            dLine && (
              dLine.dragKey === 'entry' ||
              dLine.dragKey === 'stopLimit' ||
              dLine.dragKey === 'sl' ||
              dLine.dragKey === 'tp'
            )
          ) {
            hasActiveTradeDraft = true;
            break;
          }
        }
        var closest = null;
        var closestDistance = Infinity;
        for (var i = 0; i < draggableLines.length; i++) {
          var line = draggableLines[i];
          if (
            hasActiveTradeDraft &&
            typeof line.dragKey === 'string' &&
            line.dragKey.indexOf('position-stop:') === 0
          ) {
            continue;
          }
          if (typeof series.priceToCoordinate !== 'function') {
            continue;
          }
          var coordinate = series.priceToCoordinate(line.price);
          if (typeof coordinate !== 'number' || !isFinite(coordinate)) {
            continue;
          }
          var distance = Math.abs(coordinate - y);
          if (distance <= TRADE_LINE_DRAG_HIT_SLOP && distance < closestDistance) {
            closest = {
              dragKey: line.dragKey,
              price: line.price,
              y: coordinate,
            };
            closestDistance = distance;
          }
        }
        return closest;
      }

      function syncOverlayPayloadDragLinePrice(dragKey, price) {
        if (!dragKey || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return;
        }
        var rebuildCopy = arguments[2] === true;
        var resolveAutoFlippedPendingEntryMeta = function(line, nextEntryPrice) {
          if (!line || line.id !== 'chart-trade-entry-preview' || typeof line.title !== 'string') {
            return null;
          }
          var bidRef = typeof lastBidPrice === 'number' && isFinite(lastBidPrice) && lastBidPrice > 0
            ? lastBidPrice
            : (typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0 ? lastLivePrice : null);
          var askRef = typeof lastAskPrice === 'number' && isFinite(lastAskPrice) && lastAskPrice > 0
            ? lastAskPrice
            : bidRef;
          if (bidRef === null || askRef === null) return null;
          var lowerEdge = Math.min(bidRef, askRef);
          var upperEdge = Math.max(bidRef, askRef);
          var isAbove = nextEntryPrice > upperEdge;
          var isBelow = nextEntryPrice < lowerEdge;
          if (!isAbove && !isBelow) return null;

          var titleText = line.title;
          var match = /^(BUY|SELL)\s+(STOP LIMIT|LIMIT|STOP)(.*)$/i.exec(titleText.trim());
          if (!match) return null;
          var currentSide = match[1].toUpperCase();
          var family = match[2].toUpperCase();
          var suffix = match[3] || '';
          var nextSide = family === 'LIMIT'
            ? (isAbove ? 'SELL' : 'BUY')
            : (isAbove ? 'BUY' : 'SELL');
          if (nextSide === currentSide) {
            return { side: nextSide.toLowerCase(), changed: false };
          }
          var nextColor = nextSide === 'SELL'
            ? (line.dragSellColor || '#EA4C4C')
            : (line.dragBuyColor || '#3183FF');
          return {
            side: nextSide.toLowerCase(),
            changed: true,
            title: nextSide + ' ' + family + suffix,
            color: nextColor,
          };
        };
        var mutateLineInPlace = function(line) {
          if (!line) return;
          line.price = price;
          if (line.dragKey === 'entry') {
            var flippedMeta = resolveAutoFlippedPendingEntryMeta(line, price);
            if (flippedMeta && flippedMeta.changed) {
              line.title = flippedMeta.title;
              line.color = flippedMeta.color;
              var entryPriceLine = _overlayPriceLinesByDragKey['entry'];
              if (entryPriceLine && entryPriceLine.api && typeof entryPriceLine.api.applyOptions === 'function') {
                try { entryPriceLine.api.applyOptions({ color: flippedMeta.color }); } catch (_flipColorErr) {}
              }
            }
          }
          if (!isTradeStopDragKey(line.dragKey)) return;
          var role = line.dragKey === 'sl' || /^position-stop:sl:/.test(line.dragKey) ? 'SL' : 'TP';
          var projection = typeof computeDraggedStopProjection === 'function'
            ? computeDraggedStopProjection(line, price)
            : null;
          if (projection) {
            line.title = role + ', ' + projection.valueLabel;
            line.labelSideText = role;
            line.labelValueText = projection.valueLabel;
            return;
          }
          if (typeof line.labelValueText === 'string' && line.labelValueText.indexOf('points') !== -1) {
            line.labelSideText = role;
            return;
          }
          var value = formatChartBrokerPrice(price);
          line.title = role + ' ' + value;
          line.labelSideText = role;
          line.labelValueText = value;
        };
        var updatePendingDraftStopProjections = function(targetLines) {
          if (!Array.isArray(targetLines) || (dragKey !== 'entry' && dragKey !== 'stopLimit')) {
            return;
          }
          var hasStopLimitLine = false;
          var flippedSide = null;
          for (var slCheck = 0; slCheck < targetLines.length; slCheck++) {
            var checkLine = targetLines[slCheck];
            if (checkLine && checkLine.id === 'chart-trade-stop-limit-preview') {
              hasStopLimitLine = true;
            }
            if (dragKey === 'entry' && checkLine && checkLine.id === 'chart-trade-entry-preview') {
              var entryFlip = resolveAutoFlippedPendingEntryMeta(checkLine, price);
              if (entryFlip && entryFlip.side) {
                flippedSide = entryFlip.side;
              }
            }
          }
          var activeEntryDragKey = hasStopLimitLine ? 'stopLimit' : 'entry';
          var sideChangedOnStopLimitTrigger = hasStopLimitLine && dragKey === 'entry' && flippedSide !== null;
          if (dragKey !== activeEntryDragKey && !sideChangedOnStopLimitTrigger) {
            return;
          }
          for (var si = 0; si < targetLines.length; si++) {
            var stopLine = targetLines[si];
            if (!stopLine || (stopLine.id !== 'chart-trade-sl-preview' && stopLine.id !== 'chart-trade-tp-preview')) {
              continue;
            }
            if (dragKey === activeEntryDragKey) {
              stopLine.dragEntryPrice = price;
            }
            if (flippedSide) {
              stopLine.dragPositionSide = flippedSide;
            }
            var stopRole = stopLine.id === 'chart-trade-sl-preview' ? 'SL' : 'TP';
            var stopProjection = typeof computeDraggedStopProjection === 'function'
              ? computeDraggedStopProjection(stopLine, stopLine.price)
              : null;
            if (stopProjection) {
              stopLine.title = stopRole + ', ' + stopProjection.valueLabel;
              stopLine.labelSideText = stopRole;
              stopLine.labelValueText = stopProjection.valueLabel;
              var stopLabelNode = _overlayDomNodesByKey['label:anchored:' + stopLine.id];
              if (stopLabelNode && stopLabelNode.childNodes && stopLabelNode.childNodes.length === 3) {
                var stopValSpan = stopLabelNode.childNodes[2];
                if (stopValSpan && stopLabelNode._rtx5LastValText !== stopProjection.valueLabel) {
                  stopLabelNode._rtx5LastValText = stopProjection.valueLabel;
                  stopValSpan.textContent = stopProjection.valueLabel;
                }
              }
            }
          }
        };
        if (rebuildCopy === true) {
          var linesCopySrc = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
            ? _overlayPayload.priceLines
            : [];
          var nextLines = linesCopySrc.map(function(line) {
            if (line && line.dragKey === dragKey) {
              return withDraggedOverlayLinePrice(line, price);
            }
            return line;
          });
          updatePendingDraftStopProjections(nextLines);
          _overlayPayload = Object.assign({}, _overlayPayload || {}, { priceLines: nextLines });
          if (_appliedOverlayPayload && Array.isArray(_appliedOverlayPayload.priceLines)) {
            var nextAppliedLines = _appliedOverlayPayload.priceLines.map(function(line) {
              if (line && line.dragKey === dragKey) {
                return withDraggedOverlayLinePrice(line, price);
              }
              return line;
            });
            updatePendingDraftStopProjections(nextAppliedLines);
            _appliedOverlayPayload = Object.assign({}, _appliedOverlayPayload, {
              priceLines: nextAppliedLines,
            });
          }
        } else {
          var mutatedRef = null;
          var lines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
            ? _overlayPayload.priceLines
            : null;
          if (lines) {
            for (var i = 0; i < lines.length; i++) {
              var line = lines[i];
              if (line && line.dragKey === dragKey) {
                mutateLineInPlace(line);
                mutatedRef = line;
              }
            }
            updatePendingDraftStopProjections(lines);
          }
          var appliedLines = Array.isArray(_appliedOverlayPayload && _appliedOverlayPayload.priceLines)
            ? _appliedOverlayPayload.priceLines
            : null;
          if (appliedLines) {
            for (var j = 0; j < appliedLines.length; j++) {
              var appliedLine = appliedLines[j];
              if (appliedLine && appliedLine.dragKey === dragKey && appliedLine !== mutatedRef) {
                mutateLineInPlace(appliedLine);
              }
            }
            if (appliedLines !== lines) {
              updatePendingDraftStopProjections(appliedLines);
            }
          }
        }
        var entry = _overlayPriceLinesByDragKey[dragKey];
        if (entry && entry.line) {
          entry.line.price = price;
        }
      }

      function resolveHoldStopRoleForPrice(side, dragPrice, referencePrice, entryPrice) {
        var ref = typeof referencePrice === 'number' && isFinite(referencePrice) && referencePrice > 0
          ? referencePrice
          : entryPrice;
        if (
          !(typeof dragPrice === 'number' && isFinite(dragPrice) && dragPrice > 0) ||
          !(typeof ref === 'number' && isFinite(ref) && ref > 0) ||
          dragPrice === ref
        ) {
          return null;
        }
        var isSell = side === 'sell' || side === 'SELL';
        if (isSell) {
          // SELL trade: price below live Ask/entry is Take Profit, above is Stop Loss.
          return dragPrice < ref ? 'tp' : 'sl';
        }
        // BUY trade: price above live Bid/entry is Take Profit, below is Stop Loss.
        return dragPrice > ref ? 'tp' : 'sl';
      }

      function resolveOpenPositionHoldReferencePrice(side, entryPrice) {
        var isSell = side === 'sell' || side === 'SELL';
        var lines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
          ? _overlayPayload.priceLines
          : [];
        if (isSell) {
          // Backend rules_modify.go validates SELL SL/TP strictly against live Ask
          // (allowing SELL SL both above AND below entry price whenever Ask < entry).
          if (typeof lastAskPrice === 'number' && isFinite(lastAskPrice) && lastAskPrice > 0) {
            return lastAskPrice;
          }
          for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (ln && ln.id === 'live-ask' && typeof ln.price === 'number' && isFinite(ln.price) && ln.price > 0) {
              return ln.price;
            }
          }
          for (var ai = 0; ai < lines.length; ai++) {
            var askLn = lines[ai];
            if (askLn && typeof askLn.positionLiveAsk === 'number' && isFinite(askLn.positionLiveAsk) && askLn.positionLiveAsk > 0) {
              return askLn.positionLiveAsk;
            }
          }
        }
        if (typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0) {
          return lastLivePrice;
        }
        if (!isSell) {
          for (var bi = 0; bi < lines.length; bi++) {
            var bidLn = lines[bi];
            if (bidLn && typeof bidLn.positionLiveBid === 'number' && isFinite(bidLn.positionLiveBid) && bidLn.positionLiveBid > 0) {
              return bidLn.positionLiveBid;
            }
          }
        }
        return entryPrice;
      }

      function isWrongSidePositionStopDrag(dragKey, price) {
        if (typeof dragKey !== 'string' || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return false;
        }
        var match = /^position-stop:(sl|tp):(.+)$/.exec(dragKey);
        if (!match) {
          return false;
        }
        var role = match[1];
        var positionId = match[2];
        var lines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
          ? _overlayPayload.priceLines
          : (Array.isArray(_appliedOverlayPayload && _appliedOverlayPayload.priceLines)
            ? _appliedOverlayPayload.priceLines
            : []);
        var openLine = null;
        var openId = 'open-' + positionId;
        for (var i = 0; i < lines.length; i++) {
          if (lines[i] && lines[i].id === openId) {
            openLine = lines[i];
            break;
          }
        }
        if (!openLine) {
          return false;
        }
        var isSell =
          openLine.positionSide === 'sell' ||
          openLine.positionSide === 'SELL' ||
          /^SELL\\b/i.test(String(openLine.labelSideText || ''));
        var referencePrice = null;
        if (isSell) {
          if (typeof lastAskPrice === 'number' && isFinite(lastAskPrice) && lastAskPrice > 0) {
            referencePrice = lastAskPrice;
          } else {
            for (var a = 0; a < lines.length; a++) {
              var askCandidate = lines[a];
              if (askCandidate && askCandidate.id === 'live-ask' && typeof askCandidate.price === 'number' && isFinite(askCandidate.price) && askCandidate.price > 0) {
                referencePrice = askCandidate.price;
                break;
              }
            }
            if (!(referencePrice > 0) && typeof openLine.positionLiveAsk === 'number' && isFinite(openLine.positionLiveAsk) && openLine.positionLiveAsk > 0) {
              referencePrice = openLine.positionLiveAsk;
            }
          }
        }
        if (!(referencePrice > 0) && typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0) {
          referencePrice = lastLivePrice;
        }
        if (!(referencePrice > 0) && !isSell && typeof openLine.positionLiveBid === 'number' && isFinite(openLine.positionLiveBid) && openLine.positionLiveBid > 0) {
          referencePrice = openLine.positionLiveBid;
        }
        if (!(referencePrice > 0) && typeof openLine.price === 'number' && isFinite(openLine.price) && openLine.price > 0) {
          referencePrice = openLine.price;
        }
        if (!(referencePrice > 0)) {
          return false;
        }
        if (isSell) {
          return role === 'sl' ? price <= referencePrice : price >= referencePrice;
        }
        return role === 'sl' ? price >= referencePrice : price <= referencePrice;
      }

      function revertOverlayPositionStopDragLine(dragKey, fallbackPrice) {
        if (typeof dragKey !== 'string' || !dragKey) {
          return false;
        }
        var revertedDrag = (activeTradeLineDrag && activeTradeLineDrag.dragKey === dragKey)
          ? activeTradeLineDrag
          : null;
        var revertedHold = (
          activeOpenPositionHold &&
          (activeOpenPositionHold.activeDragKey === dragKey ||
            (revertedDrag && revertedDrag.fromOpenPositionHold))
        ) ? activeOpenPositionHold : null;
        if (revertedDrag) {
          cancelChartTradeLineDragMove();
          if (typeof keepTradeLineDragTimeScaleLocked === 'function') {
            try { keepTradeLineDragTimeScaleLocked(false); } catch (_unlockErr) {}
          }
          hideTradeLineMagnifier();
          var captureTarget = revertedDrag.captureTarget || document.getElementById('chart');
          if (
            revertedDrag.pointerId !== null &&
            revertedDrag.pointerId !== undefined &&
            captureTarget &&
            typeof captureTarget.releasePointerCapture === 'function'
          ) {
            try { captureTarget.releasePointerCapture(revertedDrag.pointerId); } catch (_releaseErr) {}
          }
          if (
            captureTarget &&
            captureTarget.style &&
            Object.prototype.hasOwnProperty.call(revertedDrag, 'prevTouchAction')
          ) {
            try { captureTarget.style.touchAction = revertedDrag.prevTouchAction || ''; } catch (_touchErr) {}
          }
          if (typeof restoreChartTouchInteractions === 'function') {
            restoreChartTouchInteractions();
          }
          if (revertedDrag.magnifierHoldTimer) {
            try { clearTimeout(revertedDrag.magnifierHoldTimer); } catch (_revertMagTimerErr) {}
            revertedDrag.magnifierHoldTimer = null;
          }
          activeTradeLineDrag = null;
        } else if (!activeTradeLineDrag) {
          cancelChartTradeLineDragMove();
          hideTradeLineMagnifier();
        }
        if (revertedHold) {
          if (pendingOpenPositionHold && pendingOpenPositionHold.timer !== null) {
            try { clearTimeout(pendingOpenPositionHold.timer); } catch (_pendingHoldErr) {}
          }
          pendingOpenPositionHold = null;
          activeOpenPositionHold = null;
          if (revertedHold.openId) {
            var heldLabelNode = _overlayDomNodesByKey['label:anchored:' + revertedHold.openId];
            if (heldLabelNode && heldLabelNode.style) {
              heldLabelNode.style.outline = 'none';
              heldLabelNode.style.borderRadius = '0';
              heldLabelNode.style.padding = '0';
            }
          }
          if (!revertedDrag) {
            if (typeof keepTradeLineDragTimeScaleLocked === 'function') {
              try { keepTradeLineDragTimeScaleLocked(false); } catch (_holdUnlockErr) {}
            }
            var holdCaptureTarget = document.getElementById('chart');
            if (
              revertedHold.pointerId !== null &&
              revertedHold.pointerId !== undefined &&
              holdCaptureTarget &&
              typeof holdCaptureTarget.releasePointerCapture === 'function'
            ) {
              try { holdCaptureTarget.releasePointerCapture(revertedHold.pointerId); } catch (_holdReleaseErr) {}
            }
            if (
              holdCaptureTarget &&
              holdCaptureTarget.style &&
              Object.prototype.hasOwnProperty.call(revertedHold, 'prevTouchAction')
            ) {
              try { holdCaptureTarget.style.touchAction = revertedHold.prevTouchAction || ''; } catch (_holdTouchErr) {}
            }
            if (typeof restoreChartTouchInteractions === 'function') {
              restoreChartTouchInteractions();
            }
          }
          openPositionHoldAutoScaleActive = false;
          if (chartAutoScaleEnabled === true) {
            enableRightPriceAutoScale();
          } else {
            disableRightPriceAutoScaleForCurrentRange();
          }
        }
        var hasValidFallback =
          typeof fallbackPrice === 'number' && isFinite(fallbackPrice) && fallbackPrice > 0;
        var entry = _overlayPriceLinesByDragKey ? _overlayPriceLinesByDragKey[dragKey] : null;
        var entryApi = entry && (entry.api || entry.handle);
        var roleMatch = /^position-stop:(sl|tp):(.+)$/.exec(dragKey);
        var lineId = roleMatch ? (roleMatch[1] + '-' + roleMatch[2]) : null;
        if (hasValidFallback) {
          if (typeof syncOverlayPayloadDragLinePrice === 'function') {
            syncOverlayPayloadDragLinePrice(dragKey, fallbackPrice);
          }
          if (entry && entry.line) {
            entry.line.price = fallbackPrice;
          }
          if (entryApi && typeof entryApi.applyOptions === 'function') {
            try { entryApi.applyOptions({ price: fallbackPrice, axisLabelVisible: false, title: '' }); } catch (_revertApplyErr) {}
          }
        } else {
          if (_overlayPayload && Array.isArray(_overlayPayload.priceLines)) {
            _overlayPayload = Object.assign({}, _overlayPayload, {
              priceLines: _overlayPayload.priceLines.filter(function(ln) {
                return !(ln && (ln.dragKey === dragKey || (lineId && ln.id === lineId)));
              }),
            });
          }
          if (_appliedOverlayPayload && Array.isArray(_appliedOverlayPayload.priceLines)) {
            _appliedOverlayPayload = Object.assign({}, _appliedOverlayPayload, {
              priceLines: _appliedOverlayPayload.priceLines.filter(function(ln) {
                return !(ln && (ln.dragKey === dragKey || (lineId && ln.id === lineId)));
              }),
            });
          }
          if (entryApi && series && typeof series.removePriceLine === 'function') {
            try { series.removePriceLine(entryApi); } catch (_revertRemoveErr) {}
          }
          if (entryApi && typeof _positionLinesArr !== 'undefined' && Array.isArray(_positionLinesArr)) {
            _positionLinesArr = _positionLinesArr.filter(function(handle) {
              return handle !== entryApi;
            });
          }
          if (_overlayPriceLinesByDragKey && Object.prototype.hasOwnProperty.call(_overlayPriceLinesByDragKey, dragKey)) {
            delete _overlayPriceLinesByDragKey[dragKey];
          }
        }
        if (typeof refreshOverlayDomLabels === 'function') {
          refreshOverlayDomLabels(_overlayPayload);
        }
        return true;
      }

      function pickOpenPositionOverlayLineAtY(y) {
        if (!series || typeof y !== 'number' || !isFinite(y) || typeof series.priceToCoordinate !== 'function') {
          return null;
        }
        var lines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
          ? _overlayPayload.priceLines
          : [];
        var closestLine = null;
        var closestDistance = Infinity;
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i];
          if (!isOpenPositionOverlayLine(line)) continue;
          if (typeof line.price !== 'number' || !isFinite(line.price) || line.price <= 0) continue;
          var coord = series.priceToCoordinate(line.price);
          if (typeof coord !== 'number' || !isFinite(coord)) continue;
          // Open trade labels sit directly above the dashed line (coord - 16px),
          // so check distance to both the line coordinate and the label band.
          var labelCenterY = coord - (OVERLAY_LABEL_LINE_HEIGHT / 2 + OVERLAY_LABEL_LINE_GAP);
          var distToLine = Math.abs(coord - y);
          var distToLabel = Math.abs(labelCenterY - y);
          var distance = Math.min(distToLine, distToLabel);
          if (distance <= TRADE_LINE_DRAG_HIT_SLOP && distance < closestDistance) {
            closestLine = line;
            closestDistance = distance;
          }
        }
        return closestLine;
      }

      function preserveActiveTradeLineDragPayload(payload) {
        if (!payload || !Array.isArray(payload.priceLines)) {
          return payload;
        }
        var activeSuppressedHold = null;
        if (typeof suppressedHoldStopRole !== 'undefined' && suppressedHoldStopRole) {
          if (Date.now() < suppressedHoldStopRole.until) {
            activeSuppressedHold = suppressedHoldStopRole;
          } else {
            suppressedHoldStopRole = null;
          }
        }
        if (!activeTradeLineDrag && !activeOpenPositionHold && !activeSuppressedHold) {
          return payload;
        }
        // Build live position membership from the authoritative payload (open, sl, tp, or
        // position-stop dragKey) so a genuinely closed ticket's synthetic/hold SL/TP line can
        // NEVER be resurrected while still preserving drags when stop lines are present.
        var liveOpenPositionIds = Object.create(null);
        for (var oi = 0; oi < payload.priceLines.length; oi++) {
          var oln = payload.priceLines[oi];
          if (!oln) continue;
          if (typeof oln.id === 'string') {
            if (oln.id.indexOf('open-') === 0) liveOpenPositionIds[oln.id.slice(5)] = true;
            else if (oln.id.indexOf('sl-') === 0) liveOpenPositionIds[oln.id.slice(3)] = true;
            else if (oln.id.indexOf('tp-') === 0) liveOpenPositionIds[oln.id.slice(3)] = true;
          }
          if (typeof oln.dragKey === 'string' && oln.dragKey) {
            var lineDragMatch = /^position-stop:(?:sl|tp):(.+)$/.exec(oln.dragKey);
            if (lineDragMatch) liveOpenPositionIds[lineDragMatch[1]] = true;
          }
        }
        if (activeTradeLineDrag) {
          var activeDragMatch = /^position-stop:(?:sl|tp):(.+)$/.exec(String(activeTradeLineDrag.dragKey || ''));
          var dragPositionId = activeDragMatch ? activeDragMatch[1] : null;
          if (dragPositionId && !liveOpenPositionIds[dragPositionId]) {
            if (activeTradeLineDrag.magnifierHoldTimer) {
              try { clearTimeout(activeTradeLineDrag.magnifierHoldTimer); } catch (_preserveMagTimerErr) {}
              activeTradeLineDrag.magnifierHoldTimer = null;
            }
            activeTradeLineDrag = null;
            if (typeof hideTradeLineMagnifier === 'function') {
              hideTradeLineMagnifier();
            }
          }
        }
        if (activeOpenPositionHold && activeOpenPositionHold.positionId && !liveOpenPositionIds[String(activeOpenPositionHold.positionId)]) {
          activeOpenPositionHold = null;
        }
        if (activeSuppressedHold && activeSuppressedHold.positionId && !liveOpenPositionIds[String(activeSuppressedHold.positionId)]) {
          suppressedHoldStopRole = null;
          activeSuppressedHold = null;
        }
        if (!activeTradeLineDrag && !activeOpenPositionHold && !activeSuppressedHold) {
          return payload;
        }
        var hold = activeOpenPositionHold;
        var inactiveHoldRole = hold && (hold.activeRole === 'sl' || hold.activeRole === 'tp')
          ? (hold.activeRole === 'tp' ? 'sl' : 'tp')
          : (activeSuppressedHold ? activeSuppressedHold.role : null);
        var inactiveHoldPositionId = hold && hold.positionId
          ? hold.positionId
          : (activeSuppressedHold ? activeSuppressedHold.positionId : null);
        var inactiveHoldDragKey = inactiveHoldRole && inactiveHoldPositionId
          ? ('position-stop:' + inactiveHoldRole + ':' + inactiveHoldPositionId)
          : null;
        var inactiveHoldLineId = inactiveHoldRole && inactiveHoldPositionId
          ? (inactiveHoldRole + '-' + inactiveHoldPositionId)
          : null;
        var inactiveHoldInitialLine = hold && (hold.activeRole === 'sl' || hold.activeRole === 'tp') && hold.initialStopLinesByRole
          ? hold.initialStopLinesByRole[inactiveHoldRole]
          : (activeSuppressedHold ? activeSuppressedHold.initialLine : null);
        var foundDragLine = false;
        var restoredInactiveHoldLine = false;
        var nextLines = [];
        for (var i = 0; i < payload.priceLines.length; i++) {
          var line = payload.priceLines[i];
          if (activeTradeLineDrag && line && line.dragKey === activeTradeLineDrag.dragKey) {
            foundDragLine = true;
            nextLines.push(withDraggedOverlayLinePrice(line, activeTradeLineDrag.lastPrice));
            continue;
          }
          // During an open-position hold-to-drag, an in-flight setChartOverlays from RN (especially
          // across iOS WKWebView async XPC) can still carry the previously dragged opposite side.
          // Never let that stale preview resurrect the opposite SL/TP line alongside the active drag.
          if (
            inactiveHoldDragKey &&
            line &&
            (line.dragKey === inactiveHoldDragKey || (inactiveHoldLineId && line.id === inactiveHoldLineId))
          ) {
            if (inactiveHoldInitialLine && !restoredInactiveHoldLine) {
              nextLines.push(Object.assign({}, inactiveHoldInitialLine));
              restoredInactiveHoldLine = true;
            }
            continue;
          }
          nextLines.push(line);
        }
        if (inactiveHoldInitialLine && !restoredInactiveHoldLine) {
          nextLines.push(Object.assign({}, inactiveHoldInitialLine));
        }
        if (activeTradeLineDrag && !foundDragLine && activeTradeLineDrag.syntheticLine) {
          nextLines.push(withDraggedOverlayLinePrice(activeTradeLineDrag.syntheticLine, activeTradeLineDrag.lastPrice));
        }
        return Object.assign({}, payload, {
          priceLines: nextLines,
        });
      }

      function isTradeStopDragKey(dragKey) {
        return dragKey === 'sl' || dragKey === 'tp' || /^position-stop:(?:sl|tp):/.test(dragKey || '');
      }

      function computeDraggedStopProjection(line, price) {
        if (!line || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return null;
        }
        var factor = Number(line.dragPnlFactor);
        var entry = Number(line.dragEntryPrice);
        var pointSize = Number(line.dragPointSize);
        if (
          !isFinite(entry) ||
          entry <= 0 ||
          !isFinite(pointSize) ||
          pointSize <= 0
        ) {
          return null;
        }
        var side = line.dragPositionSide === 'sell' ? 'sell' : 'buy';
        var dir = side === 'sell' ? -1 : 1;
        var effectiveFactor = factor;
        var refPrice = Number(line.dragReferencePrice);
        if (line.dragSelfConverted && isFinite(refPrice) && refPrice > 0) {
          effectiveFactor = factor * (refPrice / price);
        }
        var currency =
          typeof line.dragCurrency === 'string' && line.dragCurrency.trim()
            ? line.dragCurrency.trim().toUpperCase()
            : '';
        var canComputeCurrencyPnl =
          line.dragConverted !== false &&
          Boolean(currency) &&
          isFinite(factor) &&
          factor > 0;
        var pnl = canComputeCurrencyPnl ? (price - entry) * dir * effectiveFactor : null;
        if (pnl !== null && !isFinite(pnl)) {
          pnl = null;
        }
        var points = Math.max(1, Math.round(Math.abs(price - entry) / pointSize));
        if (pnl === null) {
          return {
            pnl: null,
            currency: '',
            pnlText: '',
            points: points,
            valueLabel: points + ' points',
          };
        }
        var normalizedPnl = Object.is(pnl, -0) ? 0 : pnl;
        var sign = normalizedPnl > 0 ? '+' : (normalizedPnl < 0 ? '-' : '');
        var pnlText = sign + Math.abs(normalizedPnl).toFixed(2) + ' ' + currency;
        return {
          pnl: normalizedPnl,
          currency: currency,
          pnlText: pnlText,
          points: points,
          valueLabel: pnlText + ', ' + points + ' points',
        };
      }

      function withDraggedOverlayLinePrice(line, price) {
        if (!isTradeStopDragKey(line.dragKey)) return Object.assign({}, line, { price: price });
        var role = line.dragKey === 'sl' || /^position-stop:sl:/.test(line.dragKey) ? 'SL' : 'TP';
        var projection = typeof computeDraggedStopProjection === 'function'
          ? computeDraggedStopProjection(line, price)
          : null;
        if (projection) {
          return Object.assign({}, line, {
            price: price,
            title: role + ', ' + projection.valueLabel,
            labelSideText: role,
            labelValueText: projection.valueLabel,
          });
        }
        var value = formatChartBrokerPrice(price);
        return Object.assign({}, line, { price: price, title: role + ' ' + value, labelSideText: role, labelValueText: value });
      }

      function configureTradeStopDragHandle(node, line) {
        var enabled = isTradeStopDragKey(line && line.dragKey);
        if (enabled) {
          node.setAttribute('data-trade-stop-drag-key', line.dragKey);
          node.setAttribute('aria-label', (line.dragKey === 'sl' || /^position-stop:sl:/.test(line.dragKey) ? 'Stop loss' : 'Take profit')
            + ' ' + formatChartBrokerPrice(line.price) + '. Drag vertically to change price.');
          node.style.pointerEvents = 'auto';
          node.style.overflow = 'visible';
          node.style.touchAction = 'none';
        } else {
          node.removeAttribute('data-trade-stop-drag-key');
          node.removeAttribute('aria-label');
          node.style.touchAction = '';
        }
      }

      function isActiveSltpDragLine(line) {
        if (
          !activeTradeLineDrag ||
          !line ||
          typeof line.dragKey !== 'string' ||
          line.dragKey !== activeTradeLineDrag.dragKey
        ) {
          return false;
        }
        return line.dragKey === 'sl' ||
          line.dragKey === 'tp' ||
          /^position-stop:(?:sl|tp):/.test(line.dragKey);
      }

      function resolveActiveTradeLineMagnifierLine() {
        if (!activeTradeLineDrag) return null;
        var lines = Array.isArray(_overlayPayload && _overlayPayload.priceLines)
          ? _overlayPayload.priceLines
          : [];
        for (var i = 0; i < lines.length; i++) {
          if (isActiveSltpDragLine(lines[i]) || (
            isPendingOrderDraftLine(lines[i]) &&
            lines[i].dragKey === activeTradeLineDrag.dragKey
          )) {
            return lines[i];
          }
        }
        return null;
      }

      function discardTradeLineMagnifierSources() {
        _tradeLineMagnifierSourceCanvases = [];
        _tradeLineMagnifierChartRect = null;
      }

      function hideTradeLineMagnifier() {
        if (_tradeLineMagnifier) {
          _tradeLineMagnifier.style.display = 'none';
        }
        if (_tradeLineDragPill) {
          _tradeLineDragPill.style.display = 'none';
        }
        if (_tradeLineMagnifierCanvas && (_tradeLineMagnifierCanvas.width !== 0 || _tradeLineMagnifierCanvas.height !== 0)) {
          try {
            _tradeLineMagnifierCanvas.width = 0;
            _tradeLineMagnifierCanvas.height = 0;
          } catch (_canvasErr) {}
        }
        discardTradeLineMagnifierSources();
      }

      function discardTradeLineMagnifier() {
        hideTradeLineMagnifier();
        if (_tradeLineMagnifierCanvas) {
          try {
            _tradeLineMagnifierCanvas.width = 0;
            _tradeLineMagnifierCanvas.height = 0;
          } catch (_canvasErr) {}
        }
        if (_tradeLineMagnifier && _tradeLineMagnifier.parentNode) {
          try {
            _tradeLineMagnifier.parentNode.removeChild(_tradeLineMagnifier);
          } catch (_e) {}
        }
        if (_tradeLineDragPill && _tradeLineDragPill.parentNode) {
          try {
            _tradeLineDragPill.parentNode.removeChild(_tradeLineDragPill);
          } catch (_e) {}
        }
        _tradeLineMagnifier = null;
        _tradeLineMagnifierCanvas = null;
        _tradeLineDragPill = null;
        discardTradeLineMagnifierSources();
      }

      function ensureTradeLineDragPill(layer) {
        if (!layer) return null;
        if (_tradeLineDragPill && _tradeLineDragPill.parentNode === layer) {
          return _tradeLineDragPill;
        }
        var pill = document.createElement('div');
        pill.className = 'rtx5-trade-line-drag-pill';
        pill.setAttribute('data-rtx5-role', 'trade-line-drag-pill');
        pill.setAttribute('aria-hidden', 'true');
        pill.style.position = 'absolute';
        pill.style.left = '0';
        pill.style.top = '0';
        pill.style.display = 'none';
        pill.style.alignItems = 'center';
        pill.style.gap = '6px';
        pill.style.padding = '5px 10px';
        pill.style.borderRadius = '999px';
        pill.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Roboto', 'Segoe UI', Helvetica, Arial, sans-serif";
        pill.style.fontSize = '12px';
        pill.style.fontWeight = '600';
        pill.style.lineHeight = '16px';
        pill.style.whiteSpace = 'nowrap';
        pill.style.overflow = 'hidden';
        pill.style.textOverflow = 'ellipsis';
        pill.style.textAlign = 'center';
        pill.style.fontVariantNumeric = 'tabular-nums';
        pill.style.fontFeatureSettings = '"tnum" 1, "lnum" 1';
        pill.style.pointerEvents = 'none';
        pill.style.zIndex = '72';
        pill.style.willChange = 'transform';
        pill.style.boxSizing = 'border-box';
        layer.appendChild(pill);
        _tradeLineDragPill = pill;
        return pill;
      }

      function renderTradeLineDragPill(layer, geometry, activeLine) {
        var pill = ensureTradeLineDragPill(layer);
        if (!pill || !geometry || !activeLine || !activeTradeLineDrag) return;
        var price = activeTradeLineDrag.lastPrice;
        if (typeof price !== 'number' || !isFinite(price) || price <= 0) {
          pill.style.display = 'none';
          return;
        }
        var isDarkTheme = isChartCanvasDarkTheme();
        var accentColor = activeLine.color || '#2962FF';
        var formattedPrice = formatChartBrokerPrice(price);
        var isStopLine = isTradeStopDragKey(activeLine.dragKey);
        var roleLabel = isStopLine
          ? (activeLine.dragKey === 'sl' || /^position-stop:sl:/.test(activeLine.dragKey) ? 'SL' : 'TP')
          : (typeof activeLine.labelSideText === 'string' && activeLine.labelSideText.trim()
              ? activeLine.labelSideText.trim()
              : (typeof activeLine.title === 'string' && activeLine.title.trim() ? activeLine.title.trim() : 'PRICE'));
        var projection = isStopLine ? computeDraggedStopProjection(activeLine, price) : null;

        var parts = [roleLabel + ' ' + formattedPrice];
        if (projection) {
          if (projection.pnlText) {
            parts.push(projection.pnlText);
          }
          if (typeof projection.points === 'number' && isFinite(projection.points) && projection.points > 0) {
            parts.push(projection.points + ' pts');
          }
        }
        var pillText = parts.join('  |  ');
        if (pill.textContent !== pillText) {
          pill.textContent = pillText;
        }
        var pillPadding = TRADE_LINE_MAGNIFIER_EDGE_PADDING;
        var plotLeft = geometry.plotLeft;
        var plotRight = geometry.plotRight;
        var plotTop = geometry.plotTop;
        var plotBottom = geometry.plotBottom;
        var innerLeft = plotLeft + pillPadding;
        var innerRight = Math.max(innerLeft, plotRight - pillPadding);
        var innerTop = plotTop + pillPadding;
        var innerBottom = Math.max(innerTop, plotBottom - pillPadding);
        var maxPillWidth = Math.max(80, plotRight - plotLeft - pillPadding * 2);

        pill.style.background = isDarkTheme ? 'rgba(18, 22, 30, 0.94)' : 'rgba(255, 255, 255, 0.96)';
        pill.style.color = isDarkTheme ? '#F8FAFC' : '#0F172A';
        pill.style.border = '1.5px solid ' + accentColor;
        pill.style.boxShadow = isDarkTheme
          ? '0 4px 14px rgba(0, 0, 0, 0.48)'
          : '0 4px 12px rgba(15, 23, 42, 0.18)';
        pill.style.maxWidth = maxPillWidth + 'px';
        pill.style.overflow = 'hidden';
        pill.style.textOverflow = 'ellipsis';
        pill.style.whiteSpace = 'nowrap';
        pill.style.display = 'block';

        var pillWidth = Math.min(
          maxPillWidth,
          pill.offsetWidth || Math.min(260, Math.max(110, pillText.length * 7.2 + 22))
        );
        var pillHeight = pill.offsetHeight || 28;
        var maxPillLeft = Math.max(innerLeft, innerRight - pillWidth);
        var maxPillTop = Math.max(innerTop, innerBottom - pillHeight);
        var fingerY =
          typeof geometry.pointerY === 'number' && isFinite(geometry.pointerY)
            ? geometry.pointerY
            : (typeof activeTradeLineDrag.pointerY === 'number' && isFinite(activeTradeLineDrag.pointerY)
                ? activeTradeLineDrag.pointerY
                : geometry.sampleY);
        var rawLineY =
          typeof geometry.lineY === 'number' && isFinite(geometry.lineY)
            ? geometry.lineY
            : geometry.sampleY;
        var pillGap = 8;
        var pillLeft;
        var pillTop;

        if (!geometry.showLoupe || !(geometry.size > 0)) {
          pillLeft = clampTradeLineMagnifierValue(geometry.sampleX - pillWidth / 2, innerLeft, maxPillLeft);
          var avoidTopY = Math.min(rawLineY, fingerY);
          var avoidBottomY = Math.max(rawLineY, fingerY);
          var pillAboveLineTop = avoidTopY - pillHeight - pillGap;
          var pillBelowLineTop = avoidBottomY + pillGap;
          if (pillAboveLineTop >= innerTop) {
            pillTop = pillAboveLineTop;
          } else if (pillBelowLineTop + pillHeight <= innerBottom) {
            pillTop = pillBelowLineTop;
          } else {
            var topDist = Math.abs((innerTop + pillHeight / 2) - fingerY);
            var bottomDist = Math.abs((maxPillTop + pillHeight / 2) - fingerY);
            pillTop = topDist >= bottomDist ? innerTop : maxPillTop;
          }
        } else {
          var centeredLeft = geometry.left + (geometry.size - pillWidth) / 2;
          // Place the pill cleanly clear of both the circular loupe and the user's finger:
          // prefer directly above the loupe; if near the top edge, place below the loupe.
          // On short/landscape panes where neither fits without overlapping the loupe,
          // shift horizontally to the opposite side of the loupe clear of the finger.
          var clearsAvoidBand = function(topY) {
            var bottomY = topY + pillHeight;
            return (bottomY + pillGap <= fingerY || topY >= fingerY + pillGap) &&
              (bottomY + pillGap <= rawLineY || topY >= rawLineY + pillGap);
          };
          var aboveLoupeTop = geometry.top - pillHeight - pillGap;
          var belowLoupeTop = geometry.top + geometry.size + pillGap;
          var fitsAbove = aboveLoupeTop >= innerTop && clearsAvoidBand(aboveLoupeTop);
          var fitsBelow = belowLoupeTop + pillHeight <= innerBottom && clearsAvoidBand(belowLoupeTop);
          if (fitsAbove) {
            pillLeft = clampTradeLineMagnifierValue(centeredLeft, innerLeft, maxPillLeft);
            pillTop = aboveLoupeTop;
          } else if (fitsBelow) {
            pillLeft = clampTradeLineMagnifierValue(centeredLeft, innerLeft, maxPillLeft);
            pillTop = belowLoupeTop;
          } else {
            var loupeLeft = geometry.left;
            var loupeRight = geometry.left + geometry.size;
            var loupeCenterX = loupeLeft + geometry.size / 2;
            var plotCenterX = (plotLeft + plotRight) / 2;
            var spaceLeft = (loupeLeft - pillGap) - innerLeft;
            var spaceRight = innerRight - (loupeRight + pillGap);
            var preferLeftSide = loupeCenterX >= plotCenterX;
            var useLeftSide = preferLeftSide;
            if (useLeftSide && spaceLeft < pillWidth && spaceRight > spaceLeft) {
              useLeftSide = false;
            } else if (!useLeftSide && spaceRight < pillWidth && spaceLeft > spaceRight) {
              useLeftSide = true;
            }
            var sideSpace = useLeftSide ? spaceLeft : spaceRight;
            if (sideSpace >= 80 && sideSpace < pillWidth) {
              var constrainedMaxWidth = Math.max(80, Math.floor(sideSpace));
              pill.style.maxWidth = constrainedMaxWidth + 'px';
              pillWidth = Math.min(constrainedMaxWidth, pill.offsetWidth || constrainedMaxWidth);
              pillHeight = pill.offsetHeight || pillHeight;
              maxPillLeft = Math.max(innerLeft, innerRight - pillWidth);
              maxPillTop = Math.max(innerTop, innerBottom - pillHeight);
            }
            pillLeft = useLeftSide
              ? clampTradeLineMagnifierValue(loupeLeft - pillGap - pillWidth, innerLeft, maxPillLeft)
              : clampTradeLineMagnifierValue(loupeRight + pillGap, innerLeft, maxPillLeft);
            var minPillTop = innerTop;
            var topMidY = minPillTop + pillHeight / 2;
            var bottomMidY = maxPillTop + pillHeight / 2;
            var distTopClear = Math.min(Math.abs(topMidY - fingerY), Math.abs(topMidY - rawLineY));
            var distBottomClear = Math.min(Math.abs(bottomMidY - fingerY), Math.abs(bottomMidY - rawLineY));
            if (sideSpace < 80) {
              var loupeTop = geometry.top;
              var loupeBottom = geometry.top + geometry.size;
              var getLoupeVerticalClearance = function(topY) {
                var bottomY = topY + pillHeight;
                if (bottomY <= loupeTop) return loupeTop - bottomY;
                if (topY >= loupeBottom) return topY - loupeBottom;
                return -(Math.min(bottomY, loupeBottom) - Math.max(topY, loupeTop));
              };
              var topLoupeClear = getLoupeVerticalClearance(minPillTop);
              var bottomLoupeClear = getLoupeVerticalClearance(maxPillTop);
              if (topLoupeClear !== bottomLoupeClear) {
                pillTop = bottomLoupeClear > topLoupeClear ? maxPillTop : minPillTop;
              } else {
                pillTop = distTopClear >= distBottomClear ? minPillTop : maxPillTop;
              }
            } else {
              pillTop = distTopClear >= distBottomClear ? minPillTop : maxPillTop;
            }
          }
        }
        pillLeft = clampTradeLineMagnifierValue(pillLeft, innerLeft, maxPillLeft);
        pillTop = clampTradeLineMagnifierValue(pillTop, innerTop, maxPillTop);
        pill.style.transform = 'translate3d(' + Math.round(pillLeft) + 'px,' + Math.round(pillTop) + 'px,0)';
      }

      function ensureTradeLineMagnifier(layer) {
        if (!layer) return null;
        if (
          _tradeLineMagnifier &&
          _tradeLineMagnifierCanvas &&
          _tradeLineMagnifier.parentNode === layer
        ) {
          return _tradeLineMagnifier;
        }
        _tradeLineMagnifier = document.createElement('div');
        _tradeLineMagnifier.className = 'rtx5-trade-line-magnifier';
        _tradeLineMagnifier.setAttribute('data-rtx5-role', 'trade-line-magnifier');
        _tradeLineMagnifier.setAttribute('aria-hidden', 'true');
        _tradeLineMagnifier.style.position = 'absolute';
        _tradeLineMagnifier.style.left = '0';
        _tradeLineMagnifier.style.top = '0';
        _tradeLineMagnifier.style.width = TRADE_LINE_MAGNIFIER_SIZE + 'px';
        _tradeLineMagnifier.style.height = TRADE_LINE_MAGNIFIER_SIZE + 'px';
        _tradeLineMagnifier.style.boxSizing = 'border-box';
        _tradeLineMagnifier.style.border = '2px solid #2962FF';
        _tradeLineMagnifier.style.borderRadius = '50%';
        _tradeLineMagnifier.style.overflow = 'hidden';
        _tradeLineMagnifier.style.background = lastChartBackgroundColor || '#FFFFFF';
        _tradeLineMagnifier.style.boxShadow = '0 4px 14px rgba(15, 23, 42, 0.28)';
        _tradeLineMagnifier.style.pointerEvents = 'none';
        _tradeLineMagnifier.style.zIndex = '70';
        _tradeLineMagnifier.style.willChange = 'transform';
        _tradeLineMagnifier.style.display = 'none';

        _tradeLineMagnifierCanvas = document.createElement('canvas');
        _tradeLineMagnifierCanvas.className = 'rtx5-trade-line-magnifier-canvas';
        _tradeLineMagnifierCanvas.setAttribute('aria-hidden', 'true');
        _tradeLineMagnifierCanvas.style.position = 'absolute';
        _tradeLineMagnifierCanvas.style.left = '0';
        _tradeLineMagnifierCanvas.style.top = '0';
        _tradeLineMagnifierCanvas.style.width = '100%';
        _tradeLineMagnifierCanvas.style.height = '100%';
        _tradeLineMagnifierCanvas.style.borderRadius = '50%';
        _tradeLineMagnifierCanvas.style.pointerEvents = 'none';
        _tradeLineMagnifier.appendChild(_tradeLineMagnifierCanvas);
        layer.appendChild(_tradeLineMagnifier);
        return _tradeLineMagnifier;
      }

      function prepareTradeLineMagnifierSources() {
        discardTradeLineMagnifierSources();
        if (!resolveActiveTradeLineMagnifierLine()) {
          hideTradeLineMagnifier();
          return;
        }
        var chartElement = typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart');
        if (!chartElement || typeof chartElement.querySelectorAll !== 'function') return;
        var chartRect = typeof chartElement.getBoundingClientRect === 'function'
          ? chartElement.getBoundingClientRect()
          : null;
        if (!chartRect || !(chartRect.width > 0) || !(chartRect.height > 0)) return;
        var paneMetrics = resolvePrimaryPaneMetrics();
        var plotLeftOffset = Math.max(0, Math.round(paneMetrics && paneMetrics.leftAxisWidth ? paneMetrics.leftAxisWidth : 0));
        var reportedRightAxisWidth = Math.max(0, Math.round(paneMetrics && paneMetrics.rightAxisWidth ? paneMetrics.rightAxisWidth : 0));
        var safeRightAxisWidth = Math.min(
          Math.max(0, chartRect.width - plotLeftOffset),
          Math.max(reportedRightAxisWidth, ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH})
        );
        var maxPlotRightOffset = Math.max(plotLeftOffset, Math.round(chartRect.width - safeRightAxisWidth));
        var reportedPaneWidth =
          paneMetrics && typeof paneMetrics.paneWidth === 'number' && isFinite(paneMetrics.paneWidth) && paneMetrics.paneWidth > 0
            ? Math.round(paneMetrics.paneWidth)
            : (chartRect.width - plotLeftOffset - safeRightAxisWidth);
        var plotRightOffset = Math.max(
          plotLeftOffset,
          Math.min(maxPlotRightOffset, plotLeftOffset + reportedPaneWidth)
        );
        var plotRightScreen = chartRect.left + plotRightOffset;
        var timeScaleApiForMagnifier =
          chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
        var reportedTimeScaleHeight =
          timeScaleApiForMagnifier && typeof timeScaleApiForMagnifier.height === 'function'
            ? Math.max(0, Math.round(timeScaleApiForMagnifier.height() || 0))
            : 0;
        var reportedPaneHeight =
          paneMetrics && typeof paneMetrics.paneHeight === 'number' && isFinite(paneMetrics.paneHeight) && paneMetrics.paneHeight > 0
            ? Math.round(paneMetrics.paneHeight)
            : 0;
        var plotBottomOffset = reportedPaneHeight > 0
          ? Math.min(chartRect.height, reportedPaneHeight)
          : Math.max(0, Math.round(chartRect.height - reportedTimeScaleHeight));
        if (reportedTimeScaleHeight > 0) {
          plotBottomOffset = Math.min(plotBottomOffset, Math.max(0, Math.round(chartRect.height - reportedTimeScaleHeight)));
        }
        var plotBottomScreen = chartRect.top + plotBottomOffset;
        _tradeLineMagnifierChartRect = {
          left: chartRect.left,
          top: chartRect.top,
          right: chartRect.right,
          bottom: chartRect.bottom,
          width: chartRect.width,
          height: chartRect.height,
          plotLeftScreen: chartRect.left + plotLeftOffset,
          plotRightScreen: plotRightScreen,
          plotBottomScreen: plotBottomScreen,
        };
        var canvases = chartElement.querySelectorAll('canvas');
        for (var canvasIndex = 0; canvasIndex < canvases.length; canvasIndex++) {
          var sourceCanvas = canvases[canvasIndex];
          if (
            !sourceCanvas ||
            sourceCanvas === _tradeLineMagnifierCanvas ||
            isCustomRightPriceScaleOverlayNode(sourceCanvas)
          ) {
            continue;
          }
          var sourceRect = typeof sourceCanvas.getBoundingClientRect === 'function'
            ? sourceCanvas.getBoundingClientRect()
            : null;
          if (
            !sourceRect ||
            !(sourceRect.width > 0) ||
            !(sourceRect.height > 0) ||
            !(sourceCanvas.width > 0) ||
            !(sourceCanvas.height > 0)
          ) {
            continue;
          }
          // Never sample Lightweight Charts' right price-axis canvas into the circular
          // loupe; otherwise dragging near the right edge clips digits into "2." / "2.0".
          if (plotRightScreen > chartRect.left && sourceRect.left >= plotRightScreen - 2) {
            continue;
          }
          // Never sample the bottom time-axis canvas into the circular loupe.
          if (plotBottomScreen > chartRect.top && sourceRect.top >= plotBottomScreen - 2) {
            continue;
          }
          _tradeLineMagnifierSourceCanvases.push({
            canvas: sourceCanvas,
            left: sourceRect.left,
            top: sourceRect.top,
            right: plotRightScreen > chartRect.left ? Math.min(sourceRect.right, plotRightScreen) : sourceRect.right,
            bottom: plotBottomScreen > chartRect.top ? Math.min(sourceRect.bottom, plotBottomScreen) : sourceRect.bottom,
            scaleX: sourceCanvas.width / sourceRect.width,
            scaleY: sourceCanvas.height / sourceRect.height,
          });
        }
      }

      function clampTradeLineMagnifierValue(value, minimum, maximum) {
        return Math.max(minimum, Math.min(maximum, value));
      }

      function resolveTradeLineMagnifierGeometry(layer, lineY) {
        if (!layer || !activeTradeLineDrag) return null;
        var chartWidth = Math.max(
          0,
          typeof getCachedHostViewportWidth === 'function'
            ? getCachedHostViewportWidth(layer)
            : (layer.clientWidth || 0)
        );
        var chartHeight = Math.max(
          0,
          typeof getCachedHostViewportHeight === 'function'
            ? getCachedHostViewportHeight(layer)
            : (layer.clientHeight || 0)
        );
        var padding = TRADE_LINE_MAGNIFIER_EDGE_PADDING;
        if (chartWidth < padding * 2 + 40 || chartHeight < padding * 2 + 28) return null;

        var metrics = resolvePrimaryPaneMetrics();
        var plotLeft = clampTradeLineMagnifierValue(
          Math.round(metrics && metrics.leftAxisWidth ? metrics.leftAxisWidth : 0),
          0,
          chartWidth
        );
        var reportedRightAxisWidth = Math.max(0, Math.round(metrics && metrics.rightAxisWidth ? metrics.rightAxisWidth : 0));
        var safeRightAxisWidth = Math.min(
          Math.max(0, chartWidth - plotLeft),
          Math.max(reportedRightAxisWidth, ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH})
        );
        var maxPlotRight = Math.max(plotLeft, chartWidth - safeRightAxisWidth);
        var reportedPaneWidth =
          metrics && typeof metrics.paneWidth === 'number' && isFinite(metrics.paneWidth) && metrics.paneWidth > 0
            ? Math.round(metrics.paneWidth)
            : (chartWidth - plotLeft - safeRightAxisWidth);
        var plotRight = clampTradeLineMagnifierValue(
          plotLeft + reportedPaneWidth,
          plotLeft,
          maxPlotRight
        );
        // Use the full pane height above the bottom time scale (not scaleMargins-cropped
        // plotTop/plotHeight) so the loupe and pill stay aligned across the entire chart pane.
        var timeScaleApiForGeometry =
          chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
        var reportedTimeScaleHeight =
          timeScaleApiForGeometry && typeof timeScaleApiForGeometry.height === 'function'
            ? Math.max(0, Math.round(timeScaleApiForGeometry.height() || 0))
            : 0;
        var reportedPaneHeight =
          metrics && typeof metrics.paneHeight === 'number' && isFinite(metrics.paneHeight) && metrics.paneHeight > 0
            ? Math.round(metrics.paneHeight)
            : 0;
        var isLayerClippedToPane =
          typeof layer._rtx5ClipHeight === 'string' &&
          layer._rtx5ClipHeight !== '' &&
          layer._rtx5ClipHeight !== 'auto';
        var plotTop = 0;
        var plotBottom = reportedPaneHeight > 0
          ? clampTradeLineMagnifierValue(reportedPaneHeight, 0, chartHeight)
          : (isLayerClippedToPane
              ? chartHeight
              : clampTradeLineMagnifierValue(chartHeight - reportedTimeScaleHeight, 0, chartHeight));
        if (!isLayerClippedToPane && reportedTimeScaleHeight > 0) {
          plotBottom = Math.min(plotBottom, Math.max(0, chartHeight - reportedTimeScaleHeight));
        }
        var plotWidth = Math.max(0, plotRight - plotLeft);
        var plotHeight = Math.max(0, plotBottom - plotTop);
        if (plotWidth < padding * 2 + 40 || plotHeight < padding * 2 + 28) return null;

        var minCompactLoupeSize = 72;
        var maxFittingLoupeSize = Math.min(
          TRADE_LINE_MAGNIFIER_SIZE,
          Math.floor(Math.min(plotWidth, plotHeight) - padding * 2)
        );
        var showLoupe = maxFittingLoupeSize >= minCompactLoupeSize;
        var size = showLoupe ? maxFittingLoupeSize : 0;

        var pointerX = typeof activeTradeLineDrag.pointerX === 'number' && isFinite(activeTradeLineDrag.pointerX)
          ? activeTradeLineDrag.pointerX
          : (plotLeft + plotRight) / 2;
        var pointerY = typeof activeTradeLineDrag.pointerY === 'number' && isFinite(activeTradeLineDrag.pointerY)
          ? activeTradeLineDrag.pointerY
          : lineY;
        // Keep the magnified source window strictly inside the candle plot area so
        // the lens never extends into the right price axis or clips price digits.
        var halfSourceSpan = (size / TRADE_LINE_MAGNIFIER_ZOOM) / 2;
        var minSampleX = plotLeft + halfSourceSpan;
        var maxSampleX = plotRight - halfSourceSpan - 2;
        var sampleX = maxSampleX > minSampleX
          ? clampTradeLineMagnifierValue(pointerX, minSampleX, maxSampleX)
          : (plotLeft + plotRight) / 2;
        var minSampleY = plotTop + halfSourceSpan;
        var maxSampleY = plotBottom - halfSourceSpan;
        var sampleY = maxSampleY > minSampleY
          ? clampTradeLineMagnifierValue(lineY, minSampleY, maxSampleY)
          : (plotTop + plotBottom) / 2;
        if (!showLoupe) {
          return {
            showLoupe: false,
            left: Math.round((plotLeft + plotRight) / 2),
            top: Math.round((plotTop + plotBottom) / 2),
            sampleX: sampleX,
            sampleY: sampleY,
            lineY: lineY,
            pointerY: pointerY,
            size: 0,
            plotLeft: plotLeft,
            plotRight: plotRight,
            plotTop: plotTop,
            plotBottom: plotBottom,
          };
        }

        var minLeft = plotLeft + padding;
        var maxLeft = Math.max(minLeft, plotRight - size - padding);
        var minTop = plotTop + padding;
        var maxTop = Math.max(minTop, plotBottom - size - padding);

        var preferredLeft = sampleX + TRADE_LINE_MAGNIFIER_GAP;
        if (preferredLeft + size > plotRight - padding) {
          preferredLeft = sampleX - size - TRADE_LINE_MAGNIFIER_GAP;
        }
        var avoidTopY = Math.min(lineY, pointerY);
        var avoidBottomY = Math.max(lineY, pointerY);
        var preferredTop = avoidTopY - size - TRADE_LINE_MAGNIFIER_GAP;
        var belowCandidateTop = avoidBottomY + TRADE_LINE_MAGNIFIER_GAP;
        if (preferredTop < minTop) {
          if (belowCandidateTop <= maxTop) {
            preferredTop = belowCandidateTop;
          } else {
            var topClearance = Math.min(
              Math.abs((minTop + size / 2) - lineY),
              Math.abs((minTop + size / 2) - pointerY)
            );
            var bottomClearance = Math.min(
              Math.abs((maxTop + size / 2) - lineY),
              Math.abs((maxTop + size / 2) - pointerY)
            );
            preferredTop = topClearance >= bottomClearance ? minTop : maxTop;
            var loupeCenterY = preferredTop + size / 2;
            var overlapsFingerVertically =
              Math.abs(loupeCenterY - pointerY) < size / 2 + 12 ||
              Math.abs(loupeCenterY - lineY) < size / 2 + 8;
            if (overlapsFingerVertically) {
              var sideGap = TRADE_LINE_MAGNIFIER_GAP + 14;
              var rightOfFinger = pointerX + sideGap;
              var leftOfFinger = pointerX - size - sideGap;
              if (rightOfFinger <= maxLeft) {
                preferredLeft = rightOfFinger;
              } else if (leftOfFinger >= minLeft) {
                preferredLeft = leftOfFinger;
              }
            }
          }
        }
        return {
          showLoupe: true,
          left: clampTradeLineMagnifierValue(preferredLeft, minLeft, maxLeft),
          top: clampTradeLineMagnifierValue(preferredTop, minTop, maxTop),
          sampleX: sampleX,
          sampleY: sampleY,
          lineY: lineY,
          pointerY: pointerY,
          size: size,
          plotLeft: plotLeft,
          plotRight: plotRight,
          plotTop: plotTop,
          plotBottom: plotBottom,
        };
      }

      function drawTradeLineMagnifierChartContent(canvas, geometry, activeLine) {
        if (!canvas || !geometry || !activeLine || !_tradeLineMagnifierChartRect) return false;
        var context = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (!context) return false;
        var cssSize = geometry.size;
        var realDpr =
          typeof window !== 'undefined' &&
          typeof window.__rtx5RealDpr === 'number' &&
          isFinite(window.__rtx5RealDpr) &&
          window.__rtx5RealDpr > 0
            ? window.__rtx5RealDpr
            : (window.devicePixelRatio || 1);
        var rawPixelRatio = Math.max(1, Math.min(3, realDpr));
        var backingSize = Math.max(1, Math.round(cssSize * rawPixelRatio));
        if (canvas.width !== backingSize || canvas.height !== backingSize) {
          canvas.width = backingSize;
          canvas.height = backingSize;
        }
        var pixelRatio = cssSize > 0 ? backingSize / cssSize : rawPixelRatio;
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.imageSmoothingEnabled = true;
        try { context.imageSmoothingQuality = 'high'; } catch (_e) {}
        context.save();
        context.beginPath();
        context.arc(cssSize / 2, cssSize / 2, cssSize / 2 - 2, 0, Math.PI * 2);
        context.clip();
        context.fillStyle = lastChartBackgroundColor || '#FFFFFF';
        context.fillRect(0, 0, cssSize, cssSize);

        var sourceSpan = cssSize / TRADE_LINE_MAGNIFIER_ZOOM;
        var sourceLeft = _tradeLineMagnifierChartRect.left + geometry.sampleX - sourceSpan / 2;
        var sourceTop = _tradeLineMagnifierChartRect.top + geometry.sampleY - sourceSpan / 2;
        var sourceRight = sourceLeft + sourceSpan;
        var sourceBottom = sourceTop + sourceSpan;
        for (var sourceIndex = 0; sourceIndex < _tradeLineMagnifierSourceCanvases.length; sourceIndex++) {
          var source = _tradeLineMagnifierSourceCanvases[sourceIndex];
          if (!source || !source.canvas || source.canvas === canvas || !source.canvas.parentNode) continue;
          var intersectionLeft = Math.max(sourceLeft, source.left);
          var intersectionTop = Math.max(sourceTop, source.top);
          var intersectionRight = Math.min(sourceRight, source.right);
          var intersectionBottom = Math.min(sourceBottom, source.bottom);
          if (!(intersectionRight > intersectionLeft) || !(intersectionBottom > intersectionTop)) continue;
          var sourceX = (intersectionLeft - source.left) * source.scaleX;
          var sourceY = (intersectionTop - source.top) * source.scaleY;
          var sourceWidth = (intersectionRight - intersectionLeft) * source.scaleX;
          var sourceHeight = (intersectionBottom - intersectionTop) * source.scaleY;
          var destinationX = (intersectionLeft - sourceLeft) * TRADE_LINE_MAGNIFIER_ZOOM;
          var destinationY = (intersectionTop - sourceTop) * TRADE_LINE_MAGNIFIER_ZOOM;
          var destinationWidth = (intersectionRight - intersectionLeft) * TRADE_LINE_MAGNIFIER_ZOOM;
          var destinationHeight = (intersectionBottom - intersectionTop) * TRADE_LINE_MAGNIFIER_ZOOM;
          try {
            context.drawImage(
              source.canvas,
              sourceX,
              sourceY,
              sourceWidth,
              sourceHeight,
              destinationX,
              destinationY,
              destinationWidth,
              destinationHeight
            );
          } catch (_drawErr) {}
        }

        // The active trade guide is DOM-owned, so it is not present in the
        // Lightweight Charts canvases. Paint only that line in the lens;
        // its label/value deliberately remain hidden for the whole drag.
        var rawLineY =
          typeof geometry.lineY === 'number' && isFinite(geometry.lineY)
            ? geometry.lineY
            : geometry.sampleY;
        var guideY = clampTradeLineMagnifierValue(
          cssSize / 2 + (rawLineY - geometry.sampleY) * TRADE_LINE_MAGNIFIER_ZOOM,
          2,
          cssSize - 2
        );
        var guideColor = activeLine.color || '#2962FF';
        var guideWidth = Math.max(2, (Number(activeLine.lineWidth) || 1) * TRADE_LINE_MAGNIFIER_ZOOM);
        var guideStyle = resolveOverlayDomLineBorderStyle(activeLine.lineStyle);
        context.setLineDash(guideStyle === 'dotted' ? [2, 3] : (guideStyle === 'dashed' ? [7, 5] : []));
        context.lineWidth = guideWidth;
        context.strokeStyle = guideColor;
        context.beginPath();
        context.moveTo(0, guideY);
        context.lineTo(cssSize, guideY);
        context.stroke();
        context.setLineDash([]);
        context.fillStyle = guideColor;
        context.beginPath();
        context.arc(cssSize / 2, guideY, 3, 0, Math.PI * 2);
        context.fill();
        context.restore();
        return true;
      }

      function renderTradeLineMagnifier() {
        try {
          var activeLine = resolveActiveTradeLineMagnifierLine();
          if (!activeLine || !series || typeof series.priceToCoordinate !== 'function') {
            hideTradeLineMagnifier();
            return;
          }
          if (activeTradeLineDrag && activeTradeLineDrag.magnifierArmed === false) {
            hideTradeLineMagnifier();
            return;
          }
          if (_tradeLineMagnifierSourceCanvases.length === 0 || !_tradeLineMagnifierChartRect) {
            prepareTradeLineMagnifierSources();
          }
          var lineY = series.priceToCoordinate(activeTradeLineDrag.lastPrice);
          if (typeof lineY !== 'number' || !isFinite(lineY)) {
            lineY = activeTradeLineDrag.pointerY;
          }
          if (typeof lineY !== 'number' || !isFinite(lineY)) {
            hideTradeLineMagnifier();
            return;
          }
          var layer = ensureOverlayLabelLayer();
          var geometry = resolveTradeLineMagnifierGeometry(layer, lineY);
          if (!geometry) {
            hideTradeLineMagnifier();
            return;
          }
          if (!geometry.showLoupe) {
            if (_tradeLineMagnifier) {
              _tradeLineMagnifier.style.display = 'none';
            }
            if (_tradeLineMagnifierCanvas && (_tradeLineMagnifierCanvas.width !== 0 || _tradeLineMagnifierCanvas.height !== 0)) {
              try {
                _tradeLineMagnifierCanvas.width = 0;
                _tradeLineMagnifierCanvas.height = 0;
              } catch (_hideCanvasErr) {}
            }
            renderTradeLineDragPill(layer, geometry, activeLine);
            return;
          }
          var magnifier = ensureTradeLineMagnifier(layer);
          if (
            !magnifier ||
            !drawTradeLineMagnifierChartContent(_tradeLineMagnifierCanvas, geometry, activeLine)
          ) {
            if (_tradeLineMagnifier) {
              _tradeLineMagnifier.style.display = 'none';
            }
            renderTradeLineDragPill(layer, geometry, activeLine);
            return;
          }
          magnifier.style.width = geometry.size + 'px';
          magnifier.style.height = geometry.size + 'px';
          magnifier.style.background = lastChartBackgroundColor || '#FFFFFF';
          magnifier.style.borderColor = activeLine.color || '#2962FF';
          magnifier.style.transform = 'translate3d(' + Math.round(geometry.left) + 'px,' + Math.round(geometry.top) + 'px,0)';
          magnifier.style.display = 'block';
          if (typeof renderTradeLineDragPill === 'function') {
            renderTradeLineDragPill(layer, geometry, activeLine);
          }
        } catch (_magnifierErr) {
          hideTradeLineMagnifier();
        }
      }

      function updateDraggedOverlayLinePreview(dragKey, price) {
        if (!dragKey || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return;
        }
        syncOverlayPayloadDragLinePrice(dragKey, price);
        var entry = _overlayPriceLinesByDragKey[dragKey];
        if (!entry || !entry.api || !entry.line) {
          scheduleTradeLineDragDomRefresh();
          return;
        }
        entry.line.price = price;
        try {
          entry.api.applyOptions({
            price: price,
            axisLabelVisible: false,
            title: '',
          });
        } catch (_e) {}
        scheduleTradeLineDragDomRefresh();
      }

      function resolveOverlayDomLineBorderStyle(lineStyle) {
        if (lineStyle === 1 || lineStyle === 4) return 'dotted';
        if (lineStyle === 2 || lineStyle === 3) return 'dashed';
        return 'solid';
      }

      function resolvePositionBoxGap(boxCount) {
        return boxCount > 1 ? 4 : 2;
      }

      function isOpenPositionOverlayLine(line) {
        return !!(line && typeof line.id === 'string' && line.id.indexOf('open-') === 0);
      }

      function isStopLossOrTakeProfitOverlayLine(line) {
        return !!(
          line &&
          ((typeof line.id === 'string' &&
            /^(?:sl-|tp-|order-sl-|order-tp-|chart-trade-sl-preview|chart-trade-tp-preview)/.test(line.id)) ||
            (typeof line.dragKey === 'string' &&
              (line.dragKey === 'sl' || line.dragKey === 'tp' || /^position-stop:(?:sl|tp):/.test(line.dragKey))) ||
            (typeof line.labelSideText === 'string' && /^(?:SL|TP)$/i.test(line.labelSideText.trim())))
        );
      }

      function parseOverlayHexOrRgb(color) {
        if (typeof color !== 'string') return null;
        var trimmed = color.trim();
        var lower = trimmed.toLowerCase();
        if (lower === 'black') return [0, 0, 0];
        if (lower === 'white') return [255, 255, 255];
        var hex = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
        if (hex) {
          var raw = hex[1];
          if (raw.length === 3) {
            return [
              parseInt(raw[0] + raw[0], 16),
              parseInt(raw[1] + raw[1], 16),
              parseInt(raw[2] + raw[2], 16),
            ];
          }
          return [
            parseInt(raw.slice(0, 2), 16),
            parseInt(raw.slice(2, 4), 16),
            parseInt(raw.slice(4, 6), 16),
          ];
        }
        var rgb = trimmed.match(/^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)/i);
        if (rgb) {
          return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
        }
        return null;
      }

      function isChartCanvasDarkTheme() {
        var bg = parseOverlayHexOrRgb(lastChartBackgroundColor || '#121212');
        if (!bg) return true;
        var brightness = (bg[0] * 299 + bg[1] * 587 + bg[2] * 114) / 1000;
        return brightness < 140;
      }

      function toOverlayAlphaColor(color, alpha) {
        var rgb = parseOverlayHexOrRgb(color);
        if (!rgb) return color;
        return 'rgba(' + Math.round(rgb[0]) + ', ' + Math.round(rgb[1]) + ', ' + Math.round(rgb[2]) + ', ' + alpha + ')';
      }

      function applyOpenPositionLabelBadgeChrome(label, outcomeColor) {
        if (!label || !label.style) return;
        if (label.style.width !== 'auto') {
          label.style.width = 'auto';
        }
        if (label.style.textAlign !== 'left') {
          label.style.textAlign = 'left';
        }
        var haloColor =
          (typeof lastChartBackgroundColor === 'string' && lastChartBackgroundColor.trim())
            ? lastChartBackgroundColor.trim()
            : (isChartCanvasDarkTheme() ? '#121212' : '#FFFFFF');
        if (label._rtx5OpenLabelHalo !== haloColor) {
          label._rtx5OpenLabelHalo = haloColor;
          if (typeof label.style.setProperty === 'function') {
            label.style.setProperty('--rtx5-open-label-halo', haloColor);
          }
        }
        if (label._rtx5OpenBadgeChromeApplied) return;
        label._rtx5OpenBadgeChromeApplied = true;
        if (typeof label.setAttribute === 'function') {
          label.setAttribute('data-rtx5-open-label', 'true');
        }
        label.style.display = 'inline-flex';
        label.style.width = 'auto';
        label.style.alignItems = 'center';
        label.style.flexWrap = 'nowrap';
        label.style.textAlign = 'left';
        label.style.height = OVERLAY_LABEL_LINE_HEIGHT + 'px';
        label.style.lineHeight = OVERLAY_LABEL_LINE_HEIGHT + 'px';
        label.style.marginTop = '-1px';
        label.style.backgroundColor = 'transparent';
        label.style.border = 'none';
        label.style.borderLeft = 'none';
        label.style.borderRadius = '0';
        label.style.padding = '1px 2px';
        label.style.boxSizing = 'content-box';
      }

      function applyOpenPositionLineStroke(lineNode, strokeColor) {
        if (!lineNode || !lineNode.style || !strokeColor) return;
        if (lineNode._rtx5LastLineColor === strokeColor) return;
        lineNode._rtx5LastLineColor = strokeColor;
        lineNode.style.borderTop = '1px dashed ' + strokeColor;
        lineNode.style.backgroundImage =
          'repeating-linear-gradient(to right, ' + strokeColor + ' 0px, ' + strokeColor + ' 6px, transparent 6px, transparent 10px)';
        lineNode.style.boxShadow = 'none';
      }

      function resolveAnchoredOverlayLabelLane(layer, leftBiased) {
        var metrics = resolvePrimaryPaneMetrics();
        var cachedHostWidth =
          typeof lastHostViewportSize !== 'undefined' && lastHostViewportSize && lastHostViewportSize.width > 0
            ? lastHostViewportSize.width
            : 0;
        var layerWidth = Math.max(0, Math.round(metrics.chartWidth || cachedHostWidth || (layer && layer.clientWidth) || 0));
        var paneLeft = Math.max(0, Math.min(layerWidth, Math.round(metrics.leftAxisWidth || 0)));
        var axisMetrics = resolveMarketPriceScaleAxisMetrics(layer);
        var paneRight = axisMetrics
          ? Math.round(axisMetrics.axisLeft)
          : paneLeft + Math.max(0, Math.round(metrics.paneWidth || 0));
        paneRight = Math.max(paneLeft, Math.min(layerWidth, paneRight));
        var paneWidth = Math.max(0, paneRight - paneLeft);
        var availablePaneWidth = Math.max(0, paneWidth - OVERLAY_ANCHORED_LABEL_LEFT * 2);
        var laneWidth = leftBiased === true
          ? availablePaneWidth
          : Math.min(OVERLAY_ANCHORED_LABEL_LANE_WIDTH, availablePaneWidth);
        if (laneWidth < 80) {
          laneWidth = Math.min(80, paneWidth);
        }
        var remainingWidth = Math.max(0, paneWidth - laneWidth);
        var desiredLeftInset = Math.min(
          OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT,
          Math.max(
            OVERLAY_ANCHORED_LABEL_LEFT,
            Math.round(paneWidth * OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO)
          )
        );
        var maxLeftInset = Math.max(0, remainingWidth - OVERLAY_ANCHORED_LABEL_LEFT);
        var laneInset = leftBiased === true
          ? Math.min(desiredLeftInset, maxLeftInset)
          : remainingWidth / 2;
        return {
          left: Math.round(paneLeft + laneInset),
          width: laneWidth,
        };
      }

      function applyAnchoredOverlayLabelLane(label, lane, textAlign) {
        if (!label || !lane) return;
        var nextLeft = Math.round(lane.left);
        var nextWidth = Math.max(0, Math.round(lane.width));
        var nextTextAlign = textAlign === 'left' ? 'left' : 'center';
        var laneKey = nextLeft + ':' + nextWidth + ':' + nextTextAlign;
        if (label._rtx5LastLaneKey === laneKey) return;
        label._rtx5LastLaneKey = laneKey;
        label._rtx5LastDraftLayoutKey = '';
        label.style.left = Math.round(lane.left) + 'px';
        label.style.width = nextWidth + 'px';
        label.style.maxWidth = nextWidth + 'px';
        label.style.textAlign = nextTextAlign;
      }

      function applyPendingOrderDraftLabelLayout(label) {
        var metrics = resolvePrimaryPaneMetrics();
        var nextLeft = Math.max(0, Math.round(metrics.leftAxisWidth || 0)) + 4;
        var nextMaxWidth = Math.max(0, Math.round(metrics.paneWidth || 0) - 8);
        var draftKey = nextLeft + ':' + nextMaxWidth;
        if (label._rtx5LastDraftLayoutKey === draftKey) return;
        label._rtx5LastDraftLayoutKey = draftKey;
        label._rtx5LastLaneKey = '';
        label.style.left = nextLeft + 'px';
        label.style.width = 'auto';
        label.style.maxWidth = nextMaxWidth + 'px';
        label.style.textAlign = 'left';
      }

      function renderPendingOrderDraftAdornment(layer, line, y, bounds, liveKeys) {
        var isTradePreviewStopLine = !!line && (
          line.id === 'chart-trade-sl-preview' ||
          line.id === 'chart-trade-tp-preview'
        );
        if (!layer || (!isPendingOrderDraftLine(line) && !isTradePreviewStopLine) || typeof y !== 'number' || !isFinite(y)) return;
        var metrics = resolvePrimaryPaneMetrics();
        var paneLeft = Math.max(0, Math.round(metrics.leftAxisWidth || 0));
        var paneWidth = Math.max(0, Math.round(metrics.paneWidth || 0));
        if (!(paneWidth > 0)) return;
        var visible = isTradeOverlayYInsidePane(y, bounds);
        var ringKey = 'line:pending-handle:' + line.id;
        if (liveKeys) liveKeys.push(ringKey);
        var ring = upsertOverlayDomNode(layer, ringKey, 'rtx5-pending-order-drag-handle');
        if (ring) {
          var ringFillBg =
            typeof lastChartBackgroundColor === 'string' && lastChartBackgroundColor
              ? lastChartBackgroundColor
              : '#0D1117';
          var ringCenterY = typeof snapOverlayLineY === 'function'
            ? snapOverlayLineY(y)
            : y;
          ring.style.position = 'absolute';
          ring.style.left = (paneLeft + paneWidth / 2 - 5) + 'px';
          ring.style.top = (ringCenterY - 4.5) + 'px';
          ring.style.width = '10px';
          ring.style.height = '10px';
          ring.style.boxSizing = 'border-box';
          ring.style.border = '2px solid ' + (line.color || '#3183FF');
          ring.style.borderRadius = '50%';
          ring.style.background = ringFillBg;
          ring.style.pointerEvents = 'none';
          ring.style.zIndex = '19';
          ring.style.visibility = visible ? 'visible' : 'hidden';
        }
        if (line.id !== 'chart-trade-stop-limit-preview') return;
        var edgeKey = 'label:pending-edge:' + line.id;
        if (liveKeys) liveKeys.push(edgeKey);
        var edge = upsertOverlayDomNode(layer, edgeKey, 'rtx5-pending-order-edge-label');
        if (!edge) return;
        var above = !bounds || y < bounds.top;
        edge.textContent = (line.title || 'STOP LIMIT PRICE') + (above ? ' ' + String.fromCharCode(0x25B2) : ' ' + String.fromCharCode(0x25BC));
        edge.style.position = 'absolute';
        edge.style.left = paneLeft + 'px';
        edge.style.width = Math.max(0, paneWidth - 3) + 'px';
        edge.style.top = (bounds ? (above ? bounds.top + 2 : bounds.bottom - 16) : 2) + 'px';
        edge.style.color = line.color || '#000000';
        edge.style.fontSize = '12px';
        edge.style.fontWeight = '400';
        edge.style.height = '14px';
        edge.style.lineHeight = '14px';
        edge.style.textAlign = 'right';
        edge.style.whiteSpace = 'nowrap';
        edge.style.pointerEvents = 'none';
        edge.style.zIndex = '19';
        edge.style.visibility = visible || !bounds ? 'hidden' : 'visible';
      }

      function resolveAnchoredOverlayLabelTops(labels) {
        var tops = [];
        var anchoredStep = Math.max(
          OVERLAY_LABEL_LINE_HEIGHT + OVERLAY_LABEL_LINE_GAP,
          OVERLAY_POSITION_BOX_HEIGHT + resolvePositionBoxGap(labels.length)
        );
        var previousVisibleTop = null;
        for (var i = 0; i < labels.length; i++) {
          var item = labels[i];
          var isTradeDraftStop = !!item && (
            item.id === 'chart-trade-sl-preview' ||
            item.id === 'chart-trade-tp-preview'
          );
          var isStopLine = typeof isStopLossOrTakeProfitOverlayLine === 'function'
            ? isStopLossOrTakeProfitOverlayLine(item)
            : (isTradeDraftStop || (typeof item.id === 'string' && /^(?:sl-|tp-|order-sl-|order-tp-)/.test(item.id)));
          var top = Math.round(item.y - OVERLAY_LABEL_LINE_HEIGHT - OVERLAY_LABEL_LINE_GAP);
          if (isPendingOrderDraftLine(item) || isTradeDraftStop) top = Math.round(item.y - OVERLAY_LABEL_LINE_HEIGHT - 2);
          var isPendingEntry = typeof item.id === 'string' && (item.id.indexOf('order-entry-') === 0 || item.id.indexOf('order-stop-limit-') === 0);
          // Open-position lines, pending entries/drafts, and SL/TP labels always stay directly
          // ABOVE their own horizontal price line (never pushed below the line to avoid showing
          // colliding SL/TP text on both sides of the same line).
          if (!isOpenPositionOverlayLine(item) && !isPendingOrderDraftLine(item) && !isPendingEntry && !isStopLine && item.paneVisible !== false) {
            if (typeof item.labelMinTop === 'number' && isFinite(item.labelMinTop)) {
              top = Math.max(top, Math.round(item.labelMinTop));
            }
            if (previousVisibleTop !== null) {
              top = Math.max(top, previousVisibleTop + anchoredStep);
            }
            previousVisibleTop = top;
          } else if (isStopLine && item.paneVisible !== false) {
            if (typeof item.labelMinTop === 'number' && isFinite(item.labelMinTop)) {
              top = Math.max(top, Math.round(item.labelMinTop));
            }
          }
          tops[i] = top;
        }
        return tops;
      }

      function resolveAnchoredOverlayRowY(labelTop) {
        return Math.round(labelTop + OVERLAY_LABEL_LINE_HEIGHT + OVERLAY_LABEL_LINE_GAP);
      }

      // Snaps a horizontal trade line's CSS top coordinate to the nearest exact
      // physical device pixel (Android 2x/2.5x/2.75x/3x/3.5x and iOS 2x/3x) so
      // thin scaleY(0.55) dashed lines never straddle half-pixel boundaries and
      // refreshOverlayDomLabels() and repositionTradeOverlayDomNodes() always
      // write the exact same top coordinate without tick-to-tick jumping.
      function snapOverlayLineY(rawY) {
        if (typeof rawY !== 'number' || !isFinite(rawY)) return 0;
        var rawDpr =
          typeof window !== 'undefined' &&
          typeof window.__rtx5RealDpr === 'number' &&
          isFinite(window.__rtx5RealDpr) &&
          window.__rtx5RealDpr > 0
            ? window.__rtx5RealDpr
            : (typeof window !== 'undefined' &&
              typeof window.devicePixelRatio === 'number' &&
              isFinite(window.devicePixelRatio) &&
              window.devicePixelRatio > 0
                ? window.devicePixelRatio
                : 1);
        var dpr = Math.min(4, rawDpr);
        var snapped = Math.round(rawY * dpr) / dpr;
        return snapped === 0 ? 0 : snapped;
      }

      var OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX = OVERLAY_LABEL_LINE_HEIGHT + 8;
      var OVERLAY_OPEN_POSITION_STACK_STEP_PX = OVERLAY_LABEL_LINE_HEIGHT + 4;

      // Keeps an open-position text label from colliding with the top ticker / OHLC header
      // without ever shifting the actual horizontal dashed trade line off its entry price.
      // When the dashed line itself sits below the header, flips the label cleanly below the
      // line (unless the next visible open-position label sits right underneath); otherwise
      // hides only the text label until scrolled clear of the header.
      function resolveOpenPositionHeaderSafeLabel(labelTop, rowY, labelMinTop, nextVisibleLabelTop) {
        if (
          typeof labelMinTop !== 'number' ||
          !isFinite(labelMinTop) ||
          labelMinTop <= 0 ||
          labelTop >= labelMinTop
        ) {
          return { top: labelTop, hiddenByHeader: false };
        }
        var lineGap = typeof OVERLAY_LABEL_LINE_GAP === 'number' && isFinite(OVERLAY_LABEL_LINE_GAP)
          ? OVERLAY_LABEL_LINE_GAP
          : 2;
        var belowTop = Math.round(rowY + lineGap + 1);
        var clearOfNext =
          typeof nextVisibleLabelTop !== 'number' ||
          !isFinite(nextVisibleLabelTop) ||
          belowTop + OVERLAY_LABEL_LINE_HEIGHT + 2 <= nextVisibleLabelTop;
        if (belowTop >= labelMinTop && clearOfNext) {
          return { top: belowTop, hiddenByHeader: false };
        }
        return { top: labelTop, hiddenByHeader: true };
      }

      function parseOverlayOpenPositionSideAndLot(sideText, explicitSide, explicitVolume) {
        var text = String(sideText || '').trim();
        var match = /^(BUY|SELL)\\s+([0-9]+(?:\\.[0-9]+)?)/i.exec(text);
        var parsedSide = match ? match[1].toUpperCase() : '';
        if (!parsedSide) {
          var sideOnlyMatch = /^(BUY|SELL)\\b/i.exec(text);
          if (sideOnlyMatch) parsedSide = sideOnlyMatch[1].toUpperCase();
        }
        var parsedLots = match ? parseFloat(match[2]) : 0;
        var resolvedSide =
          explicitSide === 'buy' || explicitSide === 'BUY'
            ? 'BUY'
            : (explicitSide === 'sell' || explicitSide === 'SELL' ? 'SELL' : parsedSide);
        var resolvedLots =
          typeof explicitVolume === 'number' && isFinite(explicitVolume) && explicitVolume > 0
            ? explicitVolume
            : (isFinite(parsedLots) && parsedLots > 0 ? parsedLots : 0);
        return {
          side: resolvedSide,
          lots: resolvedLots,
        };
      }

      function parseOverlayOpenPositionPnl(valueText) {
        var text = String(valueText || '').trim().replace(/\\u2212/g, '-').replace(/,/g, '');
        var match = /^([+-]?\\d+(?:\\.\\d+)?)(?:\\s+([A-Za-z]{2,6}))?$/.exec(text);
        if (!match) {
          return { amount: 0, valid: false, currency: '' };
        }
        var amount = parseFloat(match[1]);
        if (!isFinite(amount)) {
          return { amount: 0, valid: false, currency: '' };
        }
        return {
          amount: amount,
          valid: true,
          currency: match[2] || '',
        };
      }

      function formatOverlayClusterLots(totalLots) {
        var safe = typeof totalLots === 'number' && isFinite(totalLots) && totalLots > 0 ? totalLots : 0;
        if (!(safe > 0)) {
          return '0.00';
        }
        var rounded = Math.round(safe * 1e8) / 1e8;
        var fixed2 = rounded.toFixed(2);
        if (Math.abs(rounded - parseFloat(fixed2)) < 1e-8) {
          return fixed2;
        }
        return rounded.toFixed(8).replace(/0+$/, '').replace(/\\.$/, '');
      }

      function formatOverlayClusterPnl(totalPnl, currency) {
        var safe = typeof totalPnl === 'number' && isFinite(totalPnl) ? totalPnl : 0;
        var normalized = Math.abs(safe) < 0.005 ? 0 : safe;
        var sign = normalized > 0 ? '+' : '';
        var formatted = sign + normalized.toFixed(2);
        return currency ? (formatted + ' ' + currency) : formatted;
      }

      function buildSingleOpenPositionSideText(item, parsedSide) {
        var existing = typeof item.labelSideText === 'string' ? item.labelSideText.trim() : '';
        if (parsedSide && parsedSide.lots > 0) {
          var hasLotDigits = /[0-9]+(?:\\.[0-9]+)?/.test(existing);
          if (!existing || !hasLotDigits) {
            var lotStr = formatOverlayClusterLots(parsedSide.lots);
            return parsedSide.side ? (parsedSide.side + ' ' + lotStr) : lotStr;
          }
        }
        return existing || null;
      }

      // Groups tightly overlapping visible open-position overlays ONLY when they
      // share the SAME side (BUY/SELL) and SAME individual lot size so a huge stack
      // (e.g. 50 x BUY 0.01 at one level) stays clean as "BUY 0.50 (x50)".
      // Trades with DIFFERENT lot sizes (or opposite sides) at the same price stay
      // distinct, keep their own lot sizes visible, and receive non-overlapping
      // vertical label offsets (resolvedTop) so labels never collide or hide.
      function resolveOpenPositionOverlapClusters(items, tops, paneBounds) {
        var result = new Array(items.length);
        var visibleOpenIndices = [];
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          if (isOpenPositionOverlayLine(item) && item.paneVisible !== false) {
            visibleOpenIndices.push(i);
          }
        }
        var visibleLeaderIndices = [];
        var clusterStart = 0;
        while (clusterStart < visibleOpenIndices.length) {
          var anchorIdx = visibleOpenIndices[clusterStart];
          var anchorTop = tops[anchorIdx];
          var bandIndices = [anchorIdx];
          var cursor = clusterStart + 1;
          while (cursor < visibleOpenIndices.length) {
            var candidateIdx = visibleOpenIndices[cursor];
            if (Math.abs(tops[candidateIdx] - anchorTop) < OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX) {
              bandIndices.push(candidateIdx);
              cursor += 1;
            } else {
              break;
            }
          }

          // Partition overlapping trades in this price band by (side, individualLotSize).
          var bucketOrder = [];
          var bucketsByKey = Object.create(null);
          for (var bi = 0; bi < bandIndices.length; bi++) {
            var bMemberIdx = bandIndices[bi];
            var bMember = items[bMemberIdx];
            var bParsed = parseOverlayOpenPositionSideAndLot(
              bMember.labelSideText,
              bMember.positionSide,
              bMember.positionVolume
            );
            var bSideKey = bParsed.side || 'OPEN';
            var bLotKey = bParsed.lots > 0 ? formatOverlayClusterLots(bParsed.lots) : '0.00';
            var bucketKey = bSideKey + '|' + bLotKey;
            if (!bucketsByKey[bucketKey]) {
              bucketsByKey[bucketKey] = {
                side: bParsed.side,
                lotKey: bLotKey,
                indices: [],
              };
              bucketOrder.push(bucketKey);
            }
            bucketsByKey[bucketKey].indices.push(bMemberIdx);
          }

          for (var bk = 0; bk < bucketOrder.length; bk++) {
            var bucket = bucketsByKey[bucketOrder[bk]];
            var bucketIndices = bucket.indices;
            if (bucketIndices.length === 1) {
              var soloIdx = bucketIndices[0];
              var soloItem = items[soloIdx];
              var soloParsed = parseOverlayOpenPositionSideAndLot(
                soloItem.labelSideText,
                soloItem.positionSide,
                soloItem.positionVolume
              );
              result[soloIdx] = {
                isCluster: false,
                occludedLabel: false,
                occludedLine: false,
                lineOpacity: '1',
                memberIds: null,
                resolvedSideText: buildSingleOpenPositionSideText(soloItem, soloParsed),
                resolvedTop: tops[soloIdx],
                clusterSideText: null,
                clusterValueText: null,
                clusterCurrency: '',
                clusterColor: null,
                clusterValueColor: null,
                clusterProfitColor: '',
                clusterLossColor: '',
              };
              visibleLeaderIndices.push(soloIdx);
            } else {
              var leaderIdx = bucketIndices[0];
              var allBuy = true;
              var allSell = true;
              var totalLots = 0;
              var totalPnl = 0;
              var validPnlCount = 0;
              var currency = '';
              var profitColor = '';
              var lossColor = '';
              var memberIds = [];
              for (var c = 0; c < bucketIndices.length; c++) {
                var memberIdx = bucketIndices[c];
                var member = items[memberIdx];
                if (member && member.id) {
                  memberIds.push(member.id);
                }
                if (!profitColor && member && typeof member.positionProfitColor === 'string' && member.positionProfitColor) {
                  profitColor = member.positionProfitColor;
                }
                if (!lossColor && member && typeof member.positionLossColor === 'string' && member.positionLossColor) {
                  lossColor = member.positionLossColor;
                }
                var parsedSide = parseOverlayOpenPositionSideAndLot(
                  member.labelSideText,
                  member.positionSide,
                  member.positionVolume
                );
                if (parsedSide.side !== 'BUY') allBuy = false;
                if (parsedSide.side !== 'SELL') allSell = false;
                totalLots += parsedSide.lots;
                var parsedPnl = parseOverlayOpenPositionPnl(member.labelValueText);
                if (parsedPnl.valid) {
                  totalPnl += parsedPnl.amount;
                  validPnlCount += 1;
                  if (!currency && parsedPnl.currency) {
                    currency = parsedPnl.currency;
                  }
                }
              }
              if (!profitColor) profitColor = '#2962FF';
              if (!lossColor) lossColor = '#DC2626';
              var count = bucketIndices.length;
              var lotLabel = formatOverlayClusterLots(totalLots);
              var sideHeader = allBuy
                ? ('BUY ' + lotLabel + ' (\\u00D7' + count + ')')
                : (allSell
                  ? ('SELL ' + lotLabel + ' (\\u00D7' + count + ')')
                  : (totalLots > 0 ? (lotLabel + ' (\\u00D7' + count + ')') : ('(\\u00D7' + count + ')')));
              var valueText = validPnlCount > 0
                ? formatOverlayClusterPnl(totalPnl, currency)
                : (items[leaderIdx].labelValueText || '');
              var clusterSideColor = allBuy
                ? profitColor
                : (allSell
                  ? lossColor
                  : (items[leaderIdx].labelSideColor || items[leaderIdx].color || (totalPnl < 0 ? lossColor : profitColor)));
              var clusterValueColor = validPnlCount > 0
                ? (totalPnl < 0 ? lossColor : profitColor)
                : (items[leaderIdx].labelValueColor || clusterSideColor);
              // A same-lot group shows ONE line: the leader's line with the "(xN)"
              // label. Every other duplicate same-lot trade in the group hides both
              // its label and its line so no shadow lines pile up. Different lot
              // sizes stay in their own buckets and render separately with clean
              // non-overlapping vertical label spacing below.
              for (var m = 0; m < bucketIndices.length; m++) {
                var idx = bucketIndices[m];
                if (idx === leaderIdx) {
                  result[idx] = {
                    isCluster: true,
                    occludedLabel: false,
                    occludedLine: false,
                    lineOpacity: '1',
                    memberIds: memberIds,
                    resolvedSideText: sideHeader,
                    resolvedTop: tops[idx],
                    clusterSideText: sideHeader,
                    clusterValueText: valueText,
                    clusterCurrency: currency,
                    clusterColor: clusterSideColor,
                    clusterValueColor: clusterValueColor,
                    clusterProfitColor: profitColor,
                    clusterLossColor: lossColor,
                  };
                  visibleLeaderIndices.push(idx);
                } else {
                  result[idx] = {
                    isCluster: false,
                    occludedLabel: true,
                    occludedLine: true,
                    lineOpacity: '1',
                    memberIds: null,
                    resolvedSideText: null,
                    resolvedTop: tops[idx],
                    clusterSideText: null,
                    clusterValueText: null,
                    clusterCurrency: '',
                    clusterColor: null,
                    clusterValueColor: null,
                    clusterProfitColor: '',
                    clusterLossColor: '',
                  };
                }
              }
            }
          }
          clusterStart = cursor;
        }

        // Guarantee non-overlapping vertical label spacing across every visible
        // open-position leader (e.g. different lot sizes or BUY + SELL at the
        // exact same entry price).
        if (visibleLeaderIndices.length > 1) {
          var prevLeaderTop = null;
          for (var vl = 0; vl < visibleLeaderIndices.length; vl++) {
            var leaderIndex = visibleLeaderIndices[vl];
            var entry = result[leaderIndex];
            if (!entry) continue;
            var desiredTop = tops[leaderIndex];
            if (prevLeaderTop !== null && desiredTop < prevLeaderTop + OVERLAY_OPEN_POSITION_STACK_STEP_PX) {
              desiredTop = prevLeaderTop + OVERLAY_OPEN_POSITION_STACK_STEP_PX;
            }
            entry.resolvedTop = desiredTop;
            prevLeaderTop = desiredTop;
          }
          // If stacking near the bottom of the pane pushes labels past paneBounds.bottom,
          // pull the stack upward while preserving non-overlapping vertical separation.
          if (
            paneBounds &&
            typeof paneBounds.bottom === 'number' &&
            isFinite(paneBounds.bottom) &&
            typeof paneBounds.top === 'number' &&
            isFinite(paneBounds.top)
          ) {
            var maxLabelTop = Math.floor(paneBounds.bottom - OVERLAY_LABEL_LINE_HEIGHT - 2);
            var minLabelTop = Math.ceil(paneBounds.top + 2);
            var lastEntry = result[visibleLeaderIndices[visibleLeaderIndices.length - 1]];
            if (lastEntry && lastEntry.resolvedTop > maxLabelTop) {
              lastEntry.resolvedTop = Math.max(minLabelTop, maxLabelTop);
              for (var rev = visibleLeaderIndices.length - 2; rev >= 0; rev--) {
                var currEntry = result[visibleLeaderIndices[rev]];
                var nextEntry = result[visibleLeaderIndices[rev + 1]];
                if (!currEntry || !nextEntry) continue;
                var maxAllowedTop = nextEntry.resolvedTop - OVERLAY_OPEN_POSITION_STACK_STEP_PX;
                if (currEntry.resolvedTop > maxAllowedTop) {
                  currEntry.resolvedTop = Math.max(minLabelTop, maxAllowedTop);
                }
              }
            }
          }
        }
        return result;
      }

      function computeClusterLiveMetrics(memberIds, currency, profitColor, lossColor, prebuiltLineById) {
        var payload = _overlayPayload || _appliedOverlayPayload;
        var lines = payload && Array.isArray(payload.priceLines) ? payload.priceLines : [];
        if (!Array.isArray(memberIds) || memberIds.length === 0 || lines.length === 0) {
          return null;
        }
        var lineById = prebuiltLineById;
        if (!lineById) {
          lineById = Object.create(null);
          for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (ln && ln.id) lineById[ln.id] = ln;
          }
        }
        var totalPnl = 0;
        var validCount = 0;
        var resolvedCurrency = currency || '';
        var resolvedProfitColor = profitColor || '';
        var resolvedLossColor = lossColor || '';
        for (var m = 0; m < memberIds.length; m++) {
          var memberLine = lineById[memberIds[m]];
          if (!memberLine) continue;
          if (!resolvedProfitColor && typeof memberLine.positionProfitColor === 'string' && memberLine.positionProfitColor) {
            resolvedProfitColor = memberLine.positionProfitColor;
          }
          if (!resolvedLossColor && typeof memberLine.positionLossColor === 'string' && memberLine.positionLossColor) {
            resolvedLossColor = memberLine.positionLossColor;
          }
          var parsed = parseOverlayOpenPositionPnl(memberLine.labelValueText);
          if (parsed.valid) {
            totalPnl += parsed.amount;
            validCount += 1;
            if (!resolvedCurrency && parsed.currency) {
              resolvedCurrency = parsed.currency;
            }
          }
        }
        if (validCount <= 0) {
          return null;
        }
        return {
          text: formatOverlayClusterPnl(totalPnl, resolvedCurrency),
          amount: totalPnl,
          color: totalPnl < 0 ? (resolvedLossColor || '#DC2626') : (resolvedProfitColor || '#2962FF'),
        };
      }

      function computeClusterLiveValueText(memberIds, currency) {
        var metrics = computeClusterLiveMetrics(memberIds, currency);
        return metrics ? metrics.text : null;
      }

      function applyOpenPositionBoxOverlapVisibility(openPositionBoxes) {
        if (!Array.isArray(openPositionBoxes) || openPositionBoxes.length === 0) {
          return;
        }
        var sortedVisible = [];
        for (var i = 0; i < openPositionBoxes.length; i++) {
          var box = openPositionBoxes[i];
          if (box && box.paneVisible !== false) {
            sortedVisible.push(box);
          }
        }
        // Match repositionTradeOverlayDomNodes() exact float-y sort order so
        // full refresh and frame-sync reposition always elect the same visible
        // box winner for tightly overlapping positions (prevents 1-frame blink).
        sortedVisible.sort(function(left, right) {
          var leftY = typeof left.y === 'number' && isFinite(left.y) ? left.y : left.top;
          var rightY = typeof right.y === 'number' && isFinite(right.y) ? right.y : right.top;
          return leftY - rightY || String(left.id || '').localeCompare(String(right.id || ''));
        });
        var lastVisibleTop = null;
        for (var j = 0; j < sortedVisible.length; j++) {
          var candidate = sortedVisible[j];
          if (lastVisibleTop !== null && Math.abs(candidate.top - lastVisibleTop) < OVERLAY_POSITION_BOX_HEIGHT + 2) {
            candidate.occludedByOverlap = true;
          } else {
            candidate.occludedByOverlap = false;
            lastVisibleTop = candidate.top;
          }
        }
      }

      function renderAnchoredTradeLine(layer, item, nodeKey, displayY) {
        if (!layer || !item || item.drawAnchoredTradeLine !== true) {
          return;
        }
        if (typeof item.y !== 'number' || !isFinite(item.y)) {
          return;
        }
        var metrics = resolvePrimaryPaneMetrics();
        var lineLeft = Math.max(0, Math.round(metrics.leftAxisWidth || 0));
        var lineAxisMetrics = typeof resolveMarketPriceScaleAxisMetrics === 'function'
          ? resolveMarketPriceScaleAxisMetrics(layer)
          : null;
        var paneWidth =
          lineAxisMetrics &&
          typeof lineAxisMetrics.axisLeft === 'number' &&
          isFinite(lineAxisMetrics.axisLeft) &&
          lineAxisMetrics.axisLeft > lineLeft
            ? Math.max(0, Math.round(lineAxisMetrics.axisLeft - lineLeft))
            : Math.max(0, Math.round(metrics.paneWidth || 0));
        if (paneWidth <= 0) {
          return;
        }

        // Keep the visible open-trade line locked to the same payload and
        // coordinate as the live BUY/SELL lot + P/L text label.
        // Upsert in place -- never destroy/recreate the line on every quote tick
        // (that blanked the horizontal trade line and caused the chart blink).
        var lineKey = nodeKey || ('line:' + (item.id || item.y));
        var line = upsertOverlayDomNode(layer, lineKey, 'rtx5-anchored-trade-line');
        if (!line) return;
        if (!line._rtx5AnchoredStaticStyled) {
          line._rtx5AnchoredStaticStyled = true;
          line.setAttribute('data-rtx5-role', 'anchored-trade-line');
          line.style.position = 'absolute';
          line.style.height = '0px';
          line.style.transformOrigin = 'top left';
          line.style.pointerEvents = 'none';
        }
        var nextLineLeft = Math.max(0, Math.round(metrics.leftAxisWidth || 0)) + 'px';
        if (line._rtx5LastLeft !== nextLineLeft) {
          line.style.left = Math.max(0, Math.round(metrics.leftAxisWidth || 0)) + 'px';
          line._rtx5LastLeft = line.style.left;
        }
        var lineY = typeof displayY === 'number' && isFinite(displayY) ? displayY : item.y;
        var snappedLineY = typeof snapOverlayLineY === 'function'
          ? snapOverlayLineY(lineY)
          : Math.round(lineY);
        var nextLineTop = snappedLineY + 'px';
        if (line._rtx5LastTop !== nextLineTop) {
          line.style.top = nextLineTop;
          line._rtx5LastTop = line.style.top;
        }
        // Viewport clipping + dense-overlap line deduplication -- off-pane or
        // pixel-identical duplicate lines stay in the DOM at their true
        // coordinate and reappear automatically when scrolled/zoomed apart.
        var lineInsidePane = isTradeOverlayYInsidePane(item.y, resolveTradeOverlayPaneBounds());
        var nextLineVis = lineInsidePane && item._overlapLineOccluded !== true
          ? 'visible'
          : 'hidden';
        if (line._rtx5LastVis !== nextLineVis) {
          line.style.visibility = lineInsidePane && item._overlapLineOccluded !== true
            ? 'visible'
            : 'hidden';
          line._rtx5LastVis = line.style.visibility;
        }
        if (isOpenPositionOverlayLine(item)) {
          var nextAnchoredLineDisp = nextLineVis === 'visible' ? 'block' : 'none';
          if (line._rtx5LastDisplay !== nextAnchoredLineDisp) {
            line._rtx5LastDisplay = nextAnchoredLineDisp;
            line.style.display = nextAnchoredLineDisp;
          }
        }
        var nextLineWidth = paneWidth + 'px';
        if (line._rtx5LastWidth !== nextLineWidth) {
          line.style.width = paneWidth + 'px';
          line._rtx5LastWidth = line.style.width;
        }
        // Render crisp solid continuous strokes for interactive pending/SL/TP draft lines,
        // dotted strokes for placed pending entries, and thin dashed strokes for placed open/SL/TP levels.
        var lineColor = item.color || '#2962FF';
        var isPendingDraft = isPendingOrderDraftLine(item);
        var isTradeDraftStop = !!item && (
          item.id === 'chart-trade-sl-preview' ||
          item.id === 'chart-trade-tp-preview'
        );
        var isInteractiveTradeDraft = isPendingDraft || isTradeDraftStop;
        var isPlacedPendingEntry = typeof item.id === 'string' && /^(?:order-entry-|order-stop-limit-)/.test(item.id);
        var borderStyle = isInteractiveTradeDraft
          ? 'solid'
          : isPlacedPendingEntry
            ? 'dotted'
            : (
              isOpenPositionOverlayLine(item) ||
              item.lineStyle === 2 ||
              item.lineStyle === 3 ||
              (typeof item.id === 'string' && /^(?:sl-|tp-|order-sl-|order-tp-)/.test(item.id))
            )
              ? 'dashed'
              : resolveOverlayDomLineBorderStyle(item.lineStyle);
        var isOpenLine = isOpenPositionOverlayLine(item);
        if (line._rtx5LastBorderStyle !== borderStyle) {
          line._rtx5LastBorderStyle = borderStyle;
          line.setAttribute('data-rtx5-line-style', borderStyle);
        }
        var openPositionAttr = isOpenLine ? 'true' : 'false';
        if (line._rtx5LastOpenAttr !== openPositionAttr) {
          line._rtx5LastOpenAttr = openPositionAttr;
          line.setAttribute('data-rtx5-open-position', openPositionAttr);
        }
        if (isOpenLine && borderStyle === 'dashed') {
          if (line._rtx5LastTransform !== 'scaleY(0.55)') {
            line._rtx5LastTransform = 'scaleY(0.55)';
            line.style.transform = 'scaleY(0.55)';
          }
          if (line.style.backgroundColor !== 'transparent') {
            line.style.backgroundColor = 'transparent';
          }
          if (typeof applyOpenPositionLineStroke === 'function') {
            applyOpenPositionLineStroke(line, lineColor);
          } else if (line._rtx5LastLineColor !== lineColor) {
            line._rtx5LastLineColor = lineColor;
            line.style.borderTop = '1px dashed ' + lineColor;
            line.style.backgroundImage =
              'repeating-linear-gradient(to right, ' + lineColor + ' 0px, ' + lineColor + ' 6px, transparent 6px, transparent 10px)';
          }
        } else {
          // Scale trade lines continuously from --rtx5-hairline-scale (1 / realDpr clamped to [0.5, 1]);
          // interactive solid draft lines stay unscaled via [data-rtx5-line-style="solid"] CSS.
          var nextNonOpenTransform = 'scaleY(var(--rtx5-hairline-scale, ' + (borderStyle === 'dashed' ? '0.55' : '0.65') + '))';
          if (line._rtx5LastTransform !== nextNonOpenTransform) {
            line._rtx5LastTransform = nextNonOpenTransform;
            line.style.transform = nextNonOpenTransform;
          }
          var effectiveLineWidth = 1;
          var nonOpenStrokeKey = borderStyle + '|' + lineColor;
          if (line._rtx5LastNonOpenStrokeKey !== nonOpenStrokeKey) {
            line._rtx5LastNonOpenStrokeKey = nonOpenStrokeKey;
            line.style.borderTop =
              effectiveLineWidth + 'px ' +
              borderStyle + ' ' +
              lineColor;
            var dashedStrokeColor = lineColor;
            line.style.backgroundImage = borderStyle === 'dashed'
              ? 'repeating-linear-gradient(to right, ' + dashedStrokeColor + ' 0px, ' + dashedStrokeColor + ' 4px, transparent 4px, transparent 8px)'
              : (borderStyle === 'dotted'
                ? 'repeating-linear-gradient(to right, ' + dashedStrokeColor + ' 0px, ' + dashedStrokeColor + ' 2.4px, transparent 2.4px, transparent 6px)'
                : 'none');
            line.style.backgroundColor = borderStyle === 'solid' ? lineColor : 'transparent';
            line.style.boxShadow = 'none';
            line._rtx5LastLineColor = lineColor;
          }
        }
        var nextLineOpacity = typeof item._overlapLineOpacity === 'string'
          ? item._overlapLineOpacity
          : '1';
        if (line._rtx5LastOpacity !== nextLineOpacity) {
          line.style.opacity = nextLineOpacity;
          line._rtx5LastOpacity = line.style.opacity;
        }
        var nextLineZIndex = isOpenLine ? '8' : '7';
        if (line._rtx5LastZIndex !== nextLineZIndex) {
          line._rtx5LastZIndex = nextLineZIndex;
          line.style.zIndex = nextLineZIndex;
        }
      }

      function clearMarketSeparatedSpreadLines(layer) {
        if (!layer) {
          return;
        }
        var bidSep = layer._rtx5MarketBidSeparatedLineNode;
        layer._rtx5MarketBidSeparatedLineNode = null;
        if (bidSep && bidSep.parentNode) {
          bidSep.parentNode.removeChild(bidSep);
        }
        var askSep = layer._rtx5MarketAskSeparatedLineNode;
        layer._rtx5MarketAskSeparatedLineNode = null;
        if (askSep && askSep.parentNode) {
          askSep.parentNode.removeChild(askSep);
        }
        if (typeof layer.querySelectorAll === 'function') {
          var sepLines = layer.querySelectorAll('.rtx5-market-separated-spread-line');
          for (var i = 0; i < sepLines.length; i++) {
            if (sepLines[i] && sepLines[i].parentNode) {
              sepLines[i].parentNode.removeChild(sepLines[i]);
            }
          }
        }
      }

      function hideMarketSeparatedSpreadLines(layer) {
        if (!layer) {
          return;
        }
        var bidSep = layer._rtx5MarketBidSeparatedLineNode;
        if (bidSep && bidSep._rtx5LastVis !== 'hidden') {
          bidSep._rtx5LastVis = 'hidden';
          bidSep.style.visibility = 'hidden';
        }
        var askSep = layer._rtx5MarketAskSeparatedLineNode;
        if (askSep && askSep._rtx5LastVis !== 'hidden') {
          askSep._rtx5LastVis = 'hidden';
          askSep.style.visibility = 'hidden';
        }
      }

      function renderMarketSeparatedSpreadLines(layer, bidY, bidColor, askY, askColor, bounds) {
        if (!layer) {
          return;
        }
        var hasValidCoords =
          typeof bidY === 'number' && isFinite(bidY) &&
          typeof askY === 'number' && isFinite(askY);
        if (!hasValidCoords) {
          clearMarketSeparatedSpreadLines(layer);
          return;
        }
        var bidInside = typeof isTradeOverlayYInsidePane === 'function'
          ? isTradeOverlayYInsidePane(bidY, bounds)
          : true;
        var askInside = typeof isTradeOverlayYInsidePane === 'function'
          ? (
              isTradeOverlayYInsidePane(askY, bounds) ||
              (
                bounds &&
                typeof bounds.top === 'number' &&
                typeof bounds.bottom === 'number' &&
                askY >= bounds.top - 2 &&
                askY <= bounds.bottom + 2
              )
            )
          : true;
        // Separate tight spreads (< 3px, not just < 1px) so subpixel anti-aliasing
        // and same-color bearish red Bid/Ask lines never fuse into one line.
        if (!bidInside || !askInside || Math.abs(bidY - askY) >= 3) {
          hideMarketSeparatedSpreadLines(layer);
          return;
        }
        var metrics = typeof resolvePrimaryPaneMetrics === 'function'
          ? resolvePrimaryPaneMetrics()
          : null;
        if (!metrics) {
          hideMarketSeparatedSpreadLines(layer);
          return;
        }
        var plotLeft = Math.max(0, Math.round(metrics.leftAxisWidth || 0));
        var plotWidth = Math.max(0, Math.round(metrics.paneWidth || 0));
        if (plotWidth <= 0) {
          hideMarketSeparatedSpreadLines(layer);
          return;
        }
        var baseBidY = Math.round(bidY);
        var sepAskY = askY <= bidY ? baseBidY - 2 : baseBidY + 2;
        var gapBgColor = (typeof lastChartBackgroundColor === 'string' && lastChartBackgroundColor) || '#0D1117';
        var askGapShadow = (askY <= bidY ? '0 1px 0 ' : '0 -1px 0 ') + gapBgColor;
        var specs = [
          {
            cacheKey: '_rtx5MarketBidSeparatedLineNode',
            className: 'rtx5-market-separated-spread-line rtx5-market-bid-separated-line',
            selector: '.rtx5-market-bid-separated-line',
            top: baseBidY,
            color: bidColor || '#2962FF',
            shadow: 'none',
          },
          {
            cacheKey: '_rtx5MarketAskSeparatedLineNode',
            className: 'rtx5-market-separated-spread-line rtx5-market-ask-separated-line',
            selector: '.rtx5-market-ask-separated-line',
            top: sepAskY,
            color: askColor || (typeof barDownColor === 'string' && barDownColor) || '#EF5350',
            shadow: askGapShadow,
          },
        ];
        for (var s = 0; s < specs.length; s++) {
          var spec = specs[s];
          var node = layer[spec.cacheKey];
          if (!node || node.parentNode !== layer) {
            node = typeof layer.querySelector === 'function'
              ? layer.querySelector(spec.selector)
              : null;
            if (!node) {
              node = document.createElement('div');
              node.className = spec.className;
              layer.appendChild(node);
            }
            layer[spec.cacheKey] = node;
          }
          if (!node._rtx5StaticStyled) {
            node._rtx5StaticStyled = true;
            node.style.position = 'absolute';
            node.style.height = '1px';
            node.style.pointerEvents = 'none';
            node.style.zIndex = '6';
          }
          var nextLeft = plotLeft + 'px';
          var nextWidth = plotWidth + 'px';
          var nextTop = spec.top + 'px';
          if (node._rtx5Left !== nextLeft) { node._rtx5Left = nextLeft; node.style.left = nextLeft; }
          if (node._rtx5Width !== nextWidth) { node._rtx5Width = nextWidth; node.style.width = nextWidth; }
          if (node._rtx5Top !== nextTop) { node._rtx5Top = nextTop; node.style.top = nextTop; }
          if (node._rtx5Bg !== spec.color) { node._rtx5Bg = spec.color; node.style.background = spec.color; }
          if (node._rtx5Shadow !== spec.shadow) { node._rtx5Shadow = spec.shadow; node.style.boxShadow = spec.shadow; }
          if (node._rtx5LastVis !== 'visible') { node._rtx5LastVis = 'visible'; node.style.visibility = 'visible'; }
        }
      }

      function clearMarketPriceScaleExtensions(layer) {
        if (!layer) {
          return;
        }
        clearMarketSeparatedSpreadLines(layer);
        var cachedExt = layer._rtx5MarketExtensionNode;
        layer._rtx5MarketExtensionNode = null;
        if (cachedExt && cachedExt.parentNode) {
          cachedExt.parentNode.removeChild(cachedExt);
        }
        var cachedAskExt = layer._rtx5MarketAskExtensionNode;
        layer._rtx5MarketAskExtensionNode = null;
        if (cachedAskExt && cachedAskExt.parentNode) {
          cachedAskExt.parentNode.removeChild(cachedAskExt);
        }
        if (typeof layer.querySelectorAll !== 'function') {
          return;
        }
        var extensions = layer.querySelectorAll('.rtx5-market-price-scale-extension');
        for (var i = 0; i < extensions.length; i++) {
          var extension = extensions[i];
          if (extension && extension.parentNode) {
            extension.parentNode.removeChild(extension);
          }
        }
      }

      function removeMarketPriceScaleExtensionRole(layer, role) {
        if (!layer) return;
        var isAskRole = role === 'ask';
        var node = isAskRole ? layer._rtx5MarketAskExtensionNode : layer._rtx5MarketExtensionNode;
        if (isAskRole) {
          layer._rtx5MarketAskExtensionNode = null;
        } else {
          layer._rtx5MarketExtensionNode = null;
        }
        if (node && node.parentNode) {
          node.parentNode.removeChild(node);
          return;
        }
        if (typeof layer.querySelector === 'function') {
          var fallbackNode = isAskRole
            ? layer.querySelector('.rtx5-market-price-scale-extension-ask')
            : layer.querySelector('.rtx5-market-price-scale-extension:not(.rtx5-market-price-scale-extension-ask)');
          if (fallbackNode && fallbackNode.parentNode) {
            fallbackNode.parentNode.removeChild(fallbackNode);
          }
        }
      }

      function renderMarketPriceScaleExtension(layer, price, color, role, forceHidden) {
        if (!layer || !series || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return;
        }
        if (typeof series.priceToCoordinate !== 'function') {
          return;
        }
        var y = series.priceToCoordinate(price);
        if (typeof y !== 'number' || !isFinite(y)) {
          return;
        }
        var metrics = resolvePrimaryPaneMetrics();
        var axisLeft = Math.round((metrics.leftAxisWidth || 0) + (metrics.paneWidth || 0));
        var axisWidth = Math.max(0, Math.round(metrics.rightAxisWidth || 0));
        var chartWidth = Math.max(
          0,
          Math.round(
            metrics.chartWidth ||
            (typeof getCachedHostViewportWidth === 'function' ? getCachedHostViewportWidth(layer) : (layer.clientWidth || 0)) ||
            0
          )
        );
        if (axisWidth <= 0 || chartWidth <= axisLeft) {
          return;
        }

        // Reuse the cached extension node so live-price ticks do not querySelector or flash.
        var isAskExt = role === 'ask';
        var extension = isAskExt ? layer._rtx5MarketAskExtensionNode : layer._rtx5MarketExtensionNode;
        if (!extension || extension.parentNode !== layer) {
          extension = layer.querySelector
            ? layer.querySelector(
                isAskExt
                  ? '.rtx5-market-price-scale-extension-ask'
                  : '.rtx5-market-price-scale-extension:not(.rtx5-market-price-scale-extension-ask)'
              )
            : null;
          if (!extension) {
            extension = document.createElement('div');
            extension.className = 'rtx5-market-price-scale-extension';
            if (isAskExt) {
              extension.className = 'rtx5-market-price-scale-extension rtx5-market-price-scale-extension-ask';
            }
            layer.appendChild(extension);
          }
          if (isAskExt) {
            layer._rtx5MarketAskExtensionNode = extension;
          } else {
            layer._rtx5MarketExtensionNode = extension;
          }
        }
        if (!extension._rtx5StaticStyled) {
          extension._rtx5StaticStyled = true;
          extension.style.position = 'absolute';
          extension.style.height = MARKET_PRICE_SCALE_EXTENSION_HEIGHT + 'px';
          extension.style.pointerEvents = 'none';
          extension.style.zIndex = isAskExt ? '7' : '8';
        }
        var extBounds = typeof resolveTradeOverlayPaneBounds === 'function' ? resolveTradeOverlayPaneBounds() : null;
        var extY = Math.round(y);
        if (
          isAskExt &&
          typeof resolveMarketAskBadgeTop === 'function' &&
          typeof lastLivePrice === 'number' &&
          isFinite(lastLivePrice) &&
          lastLivePrice > 0
        ) {
          var liveBidCoord = series.priceToCoordinate(lastLivePrice);
          var liveBidVisible =
            typeof liveBidCoord === 'number' &&
            isFinite(liveBidCoord) &&
            (typeof isTradeOverlayYInsidePane === 'function'
              ? isTradeOverlayYInsidePane(liveBidCoord, extBounds)
              : true);
          if (liveBidVisible) {
            var liveCountdown = typeof resolveCandleCountdownLabel === 'function'
              ? resolveCandleCountdownLabel()
              : null;
            var liveHasCountdown = typeof liveCountdown === 'string' && liveCountdown.length > 0;
            var liveRowH = liveHasCountdown
              ? MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT
              : MARKET_PRICE_SCALE_BADGE_HEIGHT;
            var liveBadgeH = liveHasCountdown
              ? MARKET_LIVE_PRICE_BADGE_HEIGHT
              : MARKET_PRICE_SCALE_BADGE_HEIGHT;
            var askRowH = MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT;
            var stackedAskTop = resolveMarketAskBadgeTop(y, liveBidCoord, true, liveRowH, liveBadgeH, extBounds);
            extY = Math.round(stackedAskTop + askRowH / 2);
          } else {
            var askRowHAlone = MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT;
            var clampedAskTop = resolveMarketAskBadgeTop(y, null, false, null, null, extBounds);
            extY = Math.round(clampedAskTop + askRowHAlone / 2);
          }
        }
        var nextExtLeft = axisLeft + 'px';
        var nextExtTop = extY + 'px';
        var nextExtWidth = Math.min(axisWidth, Math.max(0, chartWidth - axisLeft)) + 'px';
        var nextExtBg = color || '#2962FF';
        var extInsidePane = typeof isTradeOverlayYInsidePane === 'function'
          ? (
              isTradeOverlayYInsidePane(y, extBounds) ||
              (
                isAskExt &&
                extBounds &&
                typeof extBounds.top === 'number' &&
                typeof extBounds.bottom === 'number' &&
                y >= extBounds.top - 2 &&
                y <= extBounds.bottom + 2
              )
            )
          : true;
        var nextExtVis = forceHidden
          ? 'hidden'
          : (extInsidePane ? 'visible' : 'hidden');
        if (extension._rtx5Left !== nextExtLeft) { extension._rtx5Left = nextExtLeft; extension.style.left = axisLeft + 'px'; }
        if (extension._rtx5Top !== nextExtTop) { extension._rtx5Top = nextExtTop; extension.style.top = nextExtTop; }
        if (extension._rtx5Width !== nextExtWidth) { extension._rtx5Width = nextExtWidth; extension.style.width = Math.min(axisWidth, Math.max(0, chartWidth - axisLeft)) + 'px'; }
        if (extension._rtx5Bg !== nextExtBg) { extension._rtx5Bg = nextExtBg; extension.style.background = nextExtBg; }
        if (extension._rtx5LastVis !== nextExtVis) { extension._rtx5LastVis = nextExtVis; extension.style.visibility = nextExtVis; }
      }

      function renderMarketPriceScaleExtensions(layer) {
        var hasLivePrice =
          lastLivePrice !== null && typeof lastLivePrice === 'number' && isFinite(lastLivePrice) && lastLivePrice > 0;
        var askSpec =
          typeof resolveActiveOverlayAskLineSpec === 'function'
            ? resolveActiveOverlayAskLineSpec()
            : null;
        var askSuppressed =
          Boolean(askSpec) &&
          typeof isMarketAskLineAtMaxMinimization === 'function' &&
          isMarketAskLineAtMaxMinimization();
        if (typeof syncOverlayLiveAskNativeLineVisibility === 'function') {
          syncOverlayLiveAskNativeLineVisibility(askSuppressed);
        }
        if (!hasLivePrice && !askSpec) {
          clearMarketPriceScaleExtensions(layer);
          return;
        }
        if (hasLivePrice) {
          renderMarketPriceScaleExtension(layer, lastLivePrice, marketLiveColor);
        } else {
          removeMarketPriceScaleExtensionRole(layer, 'live');
        }
        if (askSpec) {
          renderMarketPriceScaleExtension(layer, askSpec.price, askSpec.color, 'ask', askSuppressed);
        } else {
          removeMarketPriceScaleExtensionRole(layer, 'ask');
        }
        if (hasLivePrice && askSpec && !askSuppressed && series && typeof series.priceToCoordinate === 'function') {
          var sepBidY = series.priceToCoordinate(lastLivePrice);
          var sepAskY = series.priceToCoordinate(askSpec.price);
          var sepBounds = typeof resolveTradeOverlayPaneBounds === 'function' ? resolveTradeOverlayPaneBounds() : null;
          renderMarketSeparatedSpreadLines(layer, sepBidY, marketLiveColor, sepAskY, askSpec.color, sepBounds);
        } else if (hasLivePrice && askSpec && askSuppressed) {
          hideMarketSeparatedSpreadLines(layer);
        } else {
          clearMarketSeparatedSpreadLines(layer);
        }
      }

      function clearMarketPriceScaleBadges(layer) {
        if (!layer) {
          return;
        }
        if (layer._rtx5MarketBadgesByRole) {
          for (var roleKey in layer._rtx5MarketBadgesByRole) {
            if (Object.prototype.hasOwnProperty.call(layer._rtx5MarketBadgesByRole, roleKey)) {
              var cachedBadge = layer._rtx5MarketBadgesByRole[roleKey];
              if (cachedBadge && cachedBadge.parentNode) {
                cachedBadge.parentNode.removeChild(cachedBadge);
              }
            }
          }
          layer._rtx5MarketBadgesByRole = null;
        }
        if (typeof layer.querySelectorAll !== 'function') {
          return;
        }
        var badges = layer.querySelectorAll('.rtx5-market-price-scale-badge');
        for (var i = 0; i < badges.length; i++) {
          var badge = badges[i];
          if (badge && badge.parentNode) {
            badge.parentNode.removeChild(badge);
          }
        }
      }

      function resolveMarketPriceScaleAxisMetrics(layer) {
        var metrics = resolvePrimaryPaneMetrics();
        var chartWidth = Math.max(
          0,
          Math.round(
            metrics.chartWidth ||
            (typeof getCachedHostViewportWidth === 'function' ? getCachedHostViewportWidth(layer) : (layer && layer.clientWidth)) ||
            0
          )
        );
        var axisMetrics = resolveRightPriceScaleFallbackAxisMetrics(Object.assign({}, metrics, {
          chartWidth: chartWidth,
        }));
        var axisLeft = Math.max(0, Math.round(axisMetrics.axisLeft || 0));
        var axisWidth = Math.max(MARKET_PRICE_SCALE_BADGE_MIN_WIDTH, Math.round(axisMetrics.axisWidth || 0));
        if (chartWidth > 0 && axisLeft + axisWidth > chartWidth) {
          axisWidth = Math.max(0, chartWidth - axisLeft);
        }
        if (axisWidth <= 0 || chartWidth <= axisLeft) {
          return null;
        }
        var plotTop = Math.max(0, Math.round(metrics.plotTop || 0));
        var plotHeight = Math.max(0, Math.round(metrics.plotHeight || metrics.paneHeight || 0));
        return {
          axisLeft: axisLeft,
          axisWidth: axisWidth,
          chartWidth: chartWidth,
          plotTop: plotTop,
          plotBottom: plotTop + plotHeight,
          plotHeight: plotHeight,
        };
      }

      function formatMarketPriceScaleBadgeLabel(price) {
        return formatChartBrokerPrice(price);
      }

      function collectMarketPriceScaleBadge(layer, axisMetrics, price, color, role) {
        if (!layer || !axisMetrics || !series || typeof price !== 'number' || !isFinite(price) || price <= 0) {
          return null;
        }
        if (typeof series.priceToCoordinate !== 'function') {
          return null;
        }
        var y = series.priceToCoordinate(price);
        if ((!lastRawSeriesData || lastRawSeriesData.length === 0) && axisMetrics) {
          var emptyPlotTop = axisMetrics.plotTop || 0;
          var emptyPlotHeight =
            typeof axisMetrics.plotHeight === 'number' && axisMetrics.plotHeight > 0
              ? axisMetrics.plotHeight
              : (typeof axisMetrics.plotBottom === 'number' && axisMetrics.plotBottom > emptyPlotTop
                ? (axisMetrics.plotBottom - emptyPlotTop)
                : 0);
          if (emptyPlotHeight > 0) {
            y = Math.round(emptyPlotTop + emptyPlotHeight / 2);
          }
        }
        if (typeof y !== 'number' || !isFinite(y)) {
          return null;
        }
        var countdownLabel = role === 'live' ? resolveCandleCountdownLabel() : null;
        var hasCountdown = typeof countdownLabel === 'string' && countdownLabel.length > 0;
        var isAskBadge = role === 'ask';
        var badgeHeight = hasCountdown
          ? MARKET_LIVE_PRICE_BADGE_HEIGHT
          : (isAskBadge ? MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT : MARKET_PRICE_SCALE_BADGE_HEIGHT);
        var priceRowHeight = hasCountdown || isAskBadge
          ? MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT
          : MARKET_PRICE_SCALE_BADGE_HEIGHT;
        var desiredTop = Math.round(y - priceRowHeight / 2);
        return {
          badgeHeight: badgeHeight,
          color: color || '#2962FF',
          countdownLabel: countdownLabel,
          desiredTop: desiredTop,
          price: price,
          priceRowHeight: priceRowHeight,
          role: role,
          top: desiredTop,
          y: y,
        };
      }

      function renderMarketPriceScaleBadge(layer, badge, axisMetrics) {
        if (!layer || !badge || !axisMetrics) {
          return;
        }
        var roleClass = 'rtx5-market-price-scale-badge-' + badge.role;
        var badgeCache = layer._rtx5MarketBadgesByRole;
        if (!badgeCache) {
          badgeCache = Object.create(null);
          layer._rtx5MarketBadgesByRole = badgeCache;
        }
        var el = badgeCache[roleClass];
        if (!el || el.parentNode !== layer) {
          el = layer.querySelector
            ? layer.querySelector('.rtx5-market-price-scale-badge.' + roleClass)
            : null;
          if (!el) {
            el = document.createElement('div');
            el.className = 'rtx5-market-price-scale-badge ' + roleClass;
            el.setAttribute('data-rtx5-role', 'market-price-scale-' + badge.role);
            layer.appendChild(el);
          }
          badgeCache[roleClass] = el;
        }
        var priceRow = el._rtx5PriceRow;
        var countdownRow = el._rtx5CountdownRow;
        if (!priceRow || priceRow.parentNode !== el || !countdownRow || countdownRow.parentNode !== el) {
          priceRow = el.querySelector
            ? el.querySelector('.rtx5-market-price-scale-badge-price')
            : null;
          countdownRow = el.querySelector
            ? el.querySelector('.rtx5-market-price-scale-badge-countdown')
            : null;
          if (!priceRow || !countdownRow) {
            el.textContent = '';
            priceRow = document.createElement('span');
            priceRow.className = 'rtx5-market-price-scale-badge-price';
            countdownRow = document.createElement('span');
            countdownRow.className = 'rtx5-market-price-scale-badge-countdown';
            countdownRow.setAttribute('data-rtx5-role', 'candle-countdown');
            el.appendChild(priceRow);
            el.appendChild(countdownRow);
          }
          el._rtx5PriceRow = priceRow;
          el._rtx5CountdownRow = countdownRow;
          el._rtx5StaticFontFamily = null;
        }
        var badgeFontFamily = resolveRightPriceScaleFallbackFontFamily();
        var nextPriceText = formatMarketPriceScaleBadgeLabel(badge.price);
        var nextCountdownText = badge.countdownLabel || '';
        if (priceRow._rtx5Text !== nextPriceText) {
          priceRow._rtx5Text = nextPriceText;
          priceRow.textContent = formatMarketPriceScaleBadgeLabel(badge.price);
        }
        if (countdownRow._rtx5Text !== nextCountdownText) {
          countdownRow._rtx5Text = nextCountdownText;
          countdownRow.textContent = badge.countdownLabel || '';
        }
        var nextLeft = axisMetrics.axisLeft + 'px';
        var nextTop = Math.round(badge.top) + 'px';
        var nextWidth = axisMetrics.axisWidth + 'px';
        var nextHeight = badge.badgeHeight + 'px';
        var badgeBounds = typeof resolveTradeOverlayPaneBounds === 'function' ? resolveTradeOverlayPaneBounds() : null;
        var badgeInsidePane = typeof isTradeOverlayYInsidePane === 'function'
          ? (
              isTradeOverlayYInsidePane(badge.y, badgeBounds) ||
              (
                badge.role === 'ask' &&
                badgeBounds &&
                typeof badgeBounds.top === 'number' &&
                typeof badgeBounds.bottom === 'number' &&
                badge.y >= badgeBounds.top - 2 &&
                badge.y <= badgeBounds.bottom + 2
              )
            )
          : true;
        var nextBadgeVis = badge.hidden
          ? 'hidden'
          : (badgeInsidePane ? 'visible' : 'hidden');
        if (el._rtx5Left !== nextLeft) { el._rtx5Left = nextLeft; el.style.left = axisMetrics.axisLeft + 'px'; }
        if (el._rtx5Top !== nextTop) { el._rtx5Top = nextTop; el.style.top = nextTop; }
        if (el._rtx5Width !== nextWidth) { el._rtx5Width = nextWidth; el.style.width = axisMetrics.axisWidth + 'px'; }
        if (el._rtx5Height !== nextHeight) { el._rtx5Height = nextHeight; el.style.height = nextHeight; }
        if (el._rtx5Bg !== badge.color) { el._rtx5Bg = badge.color; el.style.background = badge.color; }
        var nextBadgeTextColor =
          typeof resolveMarketPriceBadgeTextColor === 'function'
            ? resolveMarketPriceBadgeTextColor(badge.color)
            : '#FFFFFF';
        if (el._rtx5Color !== nextBadgeTextColor) { el._rtx5Color = nextBadgeTextColor; el.style.color = nextBadgeTextColor; }
        if (el._rtx5LastVis !== nextBadgeVis) { el._rtx5LastVis = nextBadgeVis; el.style.visibility = nextBadgeVis; }
        var nextBadgeZIndex = badge.role === 'ask' ? '17' : '18';
        if (el._rtx5ZIndex !== nextBadgeZIndex) {
          el._rtx5ZIndex = nextBadgeZIndex;
          el.style.zIndex = nextBadgeZIndex;
        }
        var nextBadgeShadow =
          typeof resolveMarketPriceBadgeBoxShadow === 'function'
            ? resolveMarketPriceBadgeBoxShadow(
                badge.role,
                badge.color,
                lastChartBackgroundColor || '#0D1117'
              )
            : (badge.role === 'live'
                ? ('0 -1px 0 ' + (lastChartBackgroundColor || '#0D1117') + ', 0 1px 4px rgba(0,0,0,0.34)')
                : '0 1px 3px rgba(0,0,0,0.28)');
        if (el._rtx5BoxShadow !== nextBadgeShadow) {
          el._rtx5BoxShadow = nextBadgeShadow;
          el.style.boxShadow = nextBadgeShadow;
        }
        if (el._rtx5StaticFontFamily !== badgeFontFamily) {
          el._rtx5StaticFontFamily = badgeFontFamily;
          el.style.position = 'absolute';
          el.style.boxSizing = 'border-box';
          el.style.padding = '0 ' + MARKET_PRICE_SCALE_BADGE_PADDING_X + 'px';
          el.style.borderRadius = '2px';
          el.style.fontFamily = badgeFontFamily;
          el.style.fontSize = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE + 'px';
          el.style.fontWeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT;
          el.style.letterSpacing = '0px';
          el.style.fontVariantNumeric = 'tabular-nums';
          el.style.fontFeatureSettings = '"tnum" 1, "lnum" 1';
          el.style.webkitTextSizeAdjust = '100%';
          el.style.textSizeAdjust = '100%';
          el.style.textAlign = 'right';
          el.style.whiteSpace = 'nowrap';
          el.style.overflow = 'hidden';
          el.style.pointerEvents = 'none';
          el.style.display = 'flex';
          el.style.flexDirection = 'column';
          el.style.alignItems = 'stretch';
          priceRow.style.display = 'block';
          priceRow.style.fontFamily = badgeFontFamily;
          priceRow.style.fontSize = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE + 'px';
          priceRow.style.fontWeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT;
          priceRow.style.letterSpacing = '0px';
          // FIX (Center Price & Countdown Time Inside Right-Side Live Price Badge):
          // Center both the live price text and the candle countdown timer horizontally
          // inside the green/red right-axis highlight box so the time sits directly in the middle.
          priceRow.style.textAlign = 'center';
          countdownRow.style.height = MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT + 'px';
          countdownRow.style.lineHeight = MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT + 'px';
          countdownRow.style.fontFamily = badgeFontFamily;
          countdownRow.style.fontWeight = RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT;
          countdownRow.style.letterSpacing = '0px';
          countdownRow.style.textAlign = 'center';
        }
        var nextPriceRowHeight = badge.priceRowHeight + 'px';
        if (priceRow._rtx5Height !== nextPriceRowHeight) {
          priceRow._rtx5Height = nextPriceRowHeight;
          priceRow.style.height = nextPriceRowHeight;
          priceRow.style.lineHeight = nextPriceRowHeight;
        }
        var nextCountdownDisplay = badge.countdownLabel ? 'block' : 'none';
        if (countdownRow._rtx5Display !== nextCountdownDisplay) {
          countdownRow._rtx5Display = nextCountdownDisplay;
          countdownRow.style.display = nextCountdownDisplay;
        }
        var nextCountdownFontSize = badge.countdownLabel && badge.countdownLabel.length > 11 ? '8px' : '10px';
        if (countdownRow._rtx5FontSize !== nextCountdownFontSize) {
          countdownRow._rtx5FontSize = nextCountdownFontSize;
          countdownRow.style.fontSize = nextCountdownFontSize;
        }
      }

      function renderMarketPriceScaleBadges(layer) {
        var axisMetrics = resolveMarketPriceScaleAxisMetrics(layer);
        if (!axisMetrics) {
          clearMarketPriceScaleBadges(layer);
          return;
        }
        var askSpec =
          typeof resolveActiveOverlayAskLineSpec === 'function'
            ? resolveActiveOverlayAskLineSpec()
            : null;
        var badges = [
          collectMarketPriceScaleBadge(layer, axisMetrics, lastLivePrice, marketLiveColor, 'live'),
          askSpec
            ? collectMarketPriceScaleBadge(layer, axisMetrics, askSpec.price, askSpec.color, 'ask')
            : null,
        ].filter(Boolean);
        if (badges.length === 0) {
          clearMarketPriceScaleBadges(layer);
          return;
        }
        var activeRoleClasses = Object.create(null);
        for (var activeIdx = 0; activeIdx < badges.length; activeIdx++) {
          activeRoleClasses['rtx5-market-price-scale-badge-' + badges[activeIdx].role] = true;
        }
        if (layer._rtx5MarketBadgesByRole) {
          for (var cachedRoleKey in layer._rtx5MarketBadgesByRole) {
            if (
              Object.prototype.hasOwnProperty.call(layer._rtx5MarketBadgesByRole, cachedRoleKey) &&
              !activeRoleClasses[cachedRoleKey]
            ) {
              var staleBadgeNode = layer._rtx5MarketBadgesByRole[cachedRoleKey];
              if (staleBadgeNode && staleBadgeNode.parentNode) {
                staleBadgeNode.parentNode.removeChild(staleBadgeNode);
              }
              delete layer._rtx5MarketBadgesByRole[cachedRoleKey];
            }
          }
        }
        var askSuppressed =
          Boolean(askSpec) &&
          typeof isMarketAskLineAtMaxMinimization === 'function' &&
          isMarketAskLineAtMaxMinimization();
        var badgeBounds = typeof resolveTradeOverlayPaneBounds === 'function'
          ? resolveTradeOverlayPaneBounds()
          : null;
        var liveBadgeItem = null;
        var askBadgeItem = null;
        for (var roleScan = 0; roleScan < badges.length; roleScan++) {
          if (badges[roleScan].role === 'live') {
            liveBadgeItem = badges[roleScan];
          } else if (badges[roleScan].role === 'ask') {
            askBadgeItem = badges[roleScan];
          }
        }
        badges.sort(function(left, right) { return left.desiredTop - right.desiredTop; });
        for (var i = 0; i < badges.length; i++) {
          var nextTop = badges[i].desiredTop;
          if (
            i > 0 &&
            !(
              (badges[i].role === 'live' && badges[i - 1].role === 'ask') ||
              (badges[i].role === 'ask' && badges[i - 1].role === 'live')
            )
          ) {
            nextTop = Math.max(
              nextTop,
              badges[i - 1].top + badges[i - 1].badgeHeight + MARKET_PRICE_SCALE_BADGE_GAP
            );
          }
          badges[i].top = nextTop;
        }
        // Keep Bid pinned to its exact price coordinate and stack Ask cleanly
        // directly above Bid (with a 1px gap) whenever compressed, so Ask never
        // hides behind Bid -- except at the hard max-minimization limit where
        // Ask is suppressed cleanly.
        if (askBadgeItem) {
          askBadgeItem.hidden = askSuppressed;
          var liveIsVisible = Boolean(
            liveBadgeItem &&
            (typeof isTradeOverlayYInsidePane === 'function'
              ? isTradeOverlayYInsidePane(liveBadgeItem.y, badgeBounds)
              : true)
          );
          if (typeof resolveMarketAskBadgeTop === 'function') {
            askBadgeItem.top = resolveMarketAskBadgeTop(
              askBadgeItem.y,
              liveBadgeItem ? liveBadgeItem.y : null,
              liveIsVisible,
              liveBadgeItem ? liveBadgeItem.priceRowHeight : null,
              liveBadgeItem ? liveBadgeItem.badgeHeight : null,
              badgeBounds
            );
          }
        }
        // Update live badge(s) in place -- do not wipe then recreate (tick flash).
        for (var badgeIndex = 0; badgeIndex < badges.length; badgeIndex++) {
          renderMarketPriceScaleBadge(layer, badges[badgeIndex], axisMetrics);
        }
      }

      function refreshMarketPriceScaleDom() {
        try {
          if (!series) {
            return;
          }
          var layer = ensureOverlayLabelLayer();
          if (!layer) return;
          renderMarketPriceScaleExtensions(layer);
          renderMarketPriceScaleBadges(layer);
        } catch (marketPriceScaleErr) {
          postError('refreshMarketPriceScaleDom', marketPriceScaleErr);
        }
      }

      function formatMoveDirectionOverlayBadgeLabel(value) {
        var rounded = Number(value).toFixed(2);
        if (value > 0) {
          return '+' + rounded;
        }
        return rounded;
      }

      function renderMoveDirectionOverlayBadge(layer, liveKeys) {
        // Volume uses a hidden Y-axis with no right-side value badge. Ensure
        // any stale legacy node is removed.
        if (_overlayDomNodesByKey && _overlayDomNodesByKey['move-badge']) {
          var staleMoveBadge = _overlayDomNodesByKey['move-badge'];
          if (staleMoveBadge.parentNode) {
            try { staleMoveBadge.parentNode.removeChild(staleMoveBadge); } catch (_rmb) {}
          }
          delete _overlayDomNodesByKey['move-badge'];
        }
      }

      ${POSITION_CONTROLS_WEBVIEW_JS}

      function refreshOverlayDomLabels(payload) {
        try {
          // NEVER wipe the whole overlay layer on routine refreshes.
          // Open-trade horizontal lines are DOM-only (native lineVisible:false).
          // clearOverlayDomLabels() + rebuild on every quote tick blanked those
          // lines for a frame -- the clear horizontal chart blink after place-order.
          if (!series) {
            clearOverlayDomLabels();
            clearRightPriceScaleFallbackLabels();
            return;
          }
          renderFallbackRightPriceScaleLabels();
          var layer = ensureOverlayLabelLayer();
          if (!layer) return;
          var liveOverlayKeys = [];
          renderTradeHistorySegmentDom(layer, payload, liveOverlayKeys, false);
          refreshMarketPriceScaleDom();
          renderMoveDirectionOverlayBadge(layer, liveOverlayKeys);
          var lines = Array.isArray(payload && payload.priceLines) ? payload.priceLines : [];
          if (typeof pruneClosedPositionControlStates === 'function') {
            pruneClosedPositionControlStates(lines);
          }
          var floatingLabels = [];
          var anchoredLabels = [];
          var tradeOverlayPaneBounds = resolveTradeOverlayPaneBounds();
          for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (!ln || !ln.title || typeof ln.price !== 'number' || !isFinite(ln.price)) continue;
            if (typeof series.priceToCoordinate !== 'function') continue;
            var y = series.priceToCoordinate(ln.price);
            if (typeof y !== 'number' || !isFinite(y)) continue;
            renderPendingOrderDraftAdornment(layer, ln, y, tradeOverlayPaneBounds, liveOverlayKeys);
            var labelRecord = {
              paneVisible: isTradeOverlayYInsidePane(y, tradeOverlayPaneBounds),
              color: ln.color || '#2962FF',
              drawAnchoredTradeLine: ln.labelPlacement === 'line' || isPendingOrderDraftLine(ln),
              price: ln.price,
              dragKey: typeof ln.dragKey === 'string' ? ln.dragKey : '',
              id: ln.id || '',
              positionSide: ln.positionSide,
              positionVolume: typeof ln.positionVolume === 'number' && isFinite(ln.positionVolume) ? ln.positionVolume : null,
              positionProfitColor: typeof ln.positionProfitColor === 'string' && ln.positionProfitColor ? ln.positionProfitColor : '',
              positionLossColor: typeof ln.positionLossColor === 'string' && ln.positionLossColor ? ln.positionLossColor : '',
              positionControl: ln.positionControl,
              pendingOrderControl: ln.pendingOrderControl,
              labelSideColor: typeof ln.labelSideColor === 'string' && ln.labelSideColor ? ln.labelSideColor : '',
              labelSideText: typeof ln.labelSideText === 'string' ? ln.labelSideText : '',
              labelValueColor: typeof ln.labelValueColor === 'string' && ln.labelValueColor ? ln.labelValueColor : '',
              labelValueText: typeof ln.labelValueText === 'string' ? ln.labelValueText : '',
              labelMinTop: typeof ln.labelMinTop === 'number' && isFinite(ln.labelMinTop) ? ln.labelMinTop : null,
              lineStyle: typeof ln.lineStyle === 'number' ? ln.lineStyle : 0,
              lineWidth: typeof ln.lineWidth === 'number' ? ln.lineWidth : 1,
              text: String(ln.title),
              y: y,
            };
            if ((typeof ln.dragKey === 'string' && ln.dragKey) || ln.labelPlacement === 'line') {
              anchoredLabels.push(labelRecord);
            } else {
              floatingLabels.push(labelRecord);
            }
          }
          floatingLabels.sort(function(left, right) { return left.y - right.y || String(left.id || '').localeCompare(String(right.id || '')); });
          var step = OVERLAY_LABEL_HEIGHT + OVERLAY_LABEL_GAP;
          var tops = [];
          for (var j = 0; j < floatingLabels.length; j++) {
            var desiredTop = Math.round(floatingLabels[j].y - OVERLAY_LABEL_HEIGHT / 2);
            if (j > 0) {
              desiredTop = Math.max(desiredTop, tops[j - 1] + step);
            }
            tops[j] = desiredTop;
          }
          anchoredLabels.sort(function(left, right) { return left.y - right.y || String(left.id || '').localeCompare(String(right.id || '')); });
          var anchoredTops = resolveAnchoredOverlayLabelTops(anchoredLabels);
          var anchoredOverlapPresentation = resolveOpenPositionOverlapClusters(anchoredLabels, anchoredTops, tradeOverlayPaneBounds);
          var anchoredLabelLane = resolveAnchoredOverlayLabelLane(layer, false);
          var openPositionLabelLane = resolveAnchoredOverlayLabelLane(layer, true);
          var openPositionRowYById = Object.create(null);
          var openPositionClusterColorById = Object.create(null);
          var openPositionOccludedLineById = Object.create(null);
          for (var anchoredRowIndex = 0; anchoredRowIndex < anchoredLabels.length; anchoredRowIndex++) {
            var anchoredRowItem = anchoredLabels[anchoredRowIndex];
            if (isOpenPositionOverlayLine(anchoredRowItem)) {
              openPositionRowYById[anchoredRowItem.id] = resolveAnchoredOverlayRowY(
                anchoredTops[anchoredRowIndex]
              );
              if (typeof snapOverlayLineY === 'function') {
                openPositionRowYById[anchoredRowItem.id] = snapOverlayLineY(anchoredRowItem.y);
              }
              var rowOverlap = anchoredOverlapPresentation[anchoredRowIndex];
              if (rowOverlap) {
                anchoredRowItem._overlapPresentation = rowOverlap;
                anchoredRowItem._overlapLineOccluded = rowOverlap.occludedLine === true;
                if (rowOverlap.occludedLine === true) {
                  openPositionOccludedLineById[anchoredRowItem.id] = true;
                }
                anchoredRowItem._overlapLineOpacity = rowOverlap.lineOpacity || '1';
                if (rowOverlap.isCluster && rowOverlap.clusterColor) {
                  anchoredRowItem.color = rowOverlap.clusterColor;
                  openPositionClusterColorById[anchoredRowItem.id] = rowOverlap.clusterColor;
                }
              } else {
                anchoredRowItem._overlapPresentation = null;
                anchoredRowItem._overlapLineOccluded = false;
                anchoredRowItem._overlapLineOpacity = '1';
              }
            }
          }

          var cachedOverlayLayerWidth =
            typeof getCachedHostViewportWidth === 'function'
              ? getCachedHostViewportWidth(layer)
              : ((layer && layer.clientWidth) || 0);
          var renderLabel = function(item, top, labelKey) {
            var key = labelKey || ('label:' + (item.id || item.text || top));
            liveOverlayKeys.push(key);
            var label = upsertOverlayDomNode(layer, key, 'rtx5-overlay-trade-label');
            if (!label) return;
            var hasSplitTradeLabel = !!(item.labelSideText && item.labelValueText);
            var isAnchoredTradeLabel = item.drawAnchoredTradeLine === true;
            var isOpenPositionTradeLabel = isOpenPositionOverlayLine(item);
            var isStopLossOrTakeProfitTradeLabel = typeof isStopLossOrTakeProfitOverlayLine === 'function'
              ? isStopLossOrTakeProfitOverlayLine(item)
              : !!(item && typeof item.id === 'string' && /^(?:sl-|tp-|order-sl-|order-tp-|chart-trade-sl-preview|chart-trade-tp-preview)/.test(item.id));
            var isLeftAnchoredTradeLabel = isOpenPositionTradeLabel || isStopLossOrTakeProfitTradeLabel;
            var isPendingDraftLabel = isPendingOrderDraftLine(item);
            var isPendingEntryLabel = typeof item.id === 'string' && (item.id.indexOf('order-entry-') === 0 || item.id.indexOf('order-stop-limit-') === 0);
            var activeAnchoredLabelLane = isLeftAnchoredTradeLabel
              ? openPositionLabelLane
              : anchoredLabelLane;
            var labelLeft = isAnchoredTradeLabel
              ? activeAnchoredLabelLane.left
              : OVERLAY_ANCHORED_LABEL_LEFT;
            var labelMaxWidth = isAnchoredTradeLabel
              ? activeAnchoredLabelLane.width
              : Math.max(
                  80,
                  cachedOverlayLayerWidth - labelLeft - OVERLAY_ANCHORED_LABEL_RIGHT_PADDING
                );
            if (hasSplitTradeLabel) {
              var sideSpan = label.childNodes[0];
              var separatorSpan = label.childNodes[1];
              var valueSpan = label.childNodes[2];
              if (
                !sideSpan || sideSpan.nodeName !== 'SPAN' ||
                !separatorSpan || separatorSpan.nodeName !== 'SPAN' ||
                !valueSpan || valueSpan.nodeName !== 'SPAN' ||
                label.childNodes.length !== 3
              ) {
                while (label.firstChild) {
                  label.removeChild(label.firstChild);
                }
                sideSpan = document.createElement('span');
                separatorSpan = document.createElement('span');
                valueSpan = document.createElement('span');
                label.appendChild(sideSpan);
                label.appendChild(separatorSpan);
                label.appendChild(valueSpan);
                label._rtx5SplitSpansStyled = false;
                label._rtx5LastSideText = '';
                label._rtx5LastSepText = '';
                label._rtx5LastValText = '';
                label._rtx5LastColor = '';
                label._rtx5LastValColor = '';
              }
              var overlapMeta = item._overlapPresentation || null;
              label._rtx5ClusterMemberIds =
                overlapMeta && overlapMeta.isCluster && Array.isArray(overlapMeta.memberIds)
                  ? overlapMeta.memberIds
                  : null;
              label._rtx5ClusterCurrency =
                overlapMeta && overlapMeta.isCluster ? (overlapMeta.clusterCurrency || '') : '';
              label._rtx5ClusterProfitColor =
                overlapMeta && overlapMeta.isCluster ? (overlapMeta.clusterProfitColor || '#2962FF') : '';
              label._rtx5ClusterLossColor =
                overlapMeta && overlapMeta.isCluster ? (overlapMeta.clusterLossColor || '#DC2626') : '';
              // Trade line & side tag keep side color (BUY=blue, SELL=red),
              // while the live P/L value uses blue (profit >= 0) / red (loss < 0).
              var resolvedSideText = (overlapMeta && overlapMeta.isCluster && overlapMeta.clusterSideText)
                ? overlapMeta.clusterSideText
                : (overlapMeta && overlapMeta.resolvedSideText ? overlapMeta.resolvedSideText : item.labelSideText);
              var resolvedValueText = (overlapMeta && overlapMeta.isCluster && overlapMeta.clusterValueText)
                ? overlapMeta.clusterValueText
                : item.labelValueText;
              var resolvedSideColor = (overlapMeta && overlapMeta.isCluster && overlapMeta.clusterColor)
                ? overlapMeta.clusterColor
                : (item.labelSideColor || item.color);
              var resolvedValueColor = (overlapMeta && overlapMeta.isCluster && (overlapMeta.clusterValueColor || overlapMeta.clusterColor))
                ? (overlapMeta.clusterValueColor || overlapMeta.clusterColor)
                : (item.labelValueColor || item.color);
              var resolvedSepText = isPendingEntryLabel ? ' ' : ', ';
              if (label._rtx5LastSideText !== resolvedSideText || sideSpan.textContent !== resolvedSideText) {
                sideSpan.textContent = resolvedSideText;
                label._rtx5LastSideText = resolvedSideText;
              }
              if (label._rtx5LastSepText !== resolvedSepText || separatorSpan.textContent !== resolvedSepText) {
                separatorSpan.textContent = isPendingEntryLabel ? ' ' : ', ';
                label._rtx5LastSepText = resolvedSepText;
              }
              if (label._rtx5LastValText !== resolvedValueText || valueSpan.textContent !== resolvedValueText) {
                if (overlapMeta && overlapMeta.isCluster && overlapMeta.clusterValueText) {
                  valueSpan.textContent = overlapMeta.clusterValueText;
                } else {
                  valueSpan.textContent = item.labelValueText;
                }
                label._rtx5LastValText = resolvedValueText;
              }
              if (label._rtx5LastColor !== resolvedSideColor || sideSpan.style.color !== resolvedSideColor) {
                sideSpan.style.color = resolvedSideColor;
                separatorSpan.style.color = resolvedSideColor;
                label._rtx5LastColor = resolvedSideColor;
              }
              if (label._rtx5LastValColor !== resolvedValueColor || valueSpan.style.color !== resolvedValueColor) {
                if (overlapMeta && overlapMeta.isCluster && (overlapMeta.clusterValueColor || overlapMeta.clusterColor)) {
                  valueSpan.style.color = overlapMeta.clusterValueColor || overlapMeta.clusterColor;
                } else {
                  valueSpan.style.color = item.labelValueColor || item.color;
                }
                label._rtx5LastValColor = resolvedValueColor;
              }
              if (!label._rtx5SplitSpansStyled || label._rtx5SplitSpansOpen !== isOpenPositionTradeLabel) {
                label._rtx5SplitSpansStyled = true;
                label._rtx5SplitSpansOpen = isOpenPositionTradeLabel;
                sideSpan.style.fontWeight = '500';
                separatorSpan.style.fontWeight = '500';
                separatorSpan.style.opacity = isOpenPositionTradeLabel ? '0.78' : '1';
                valueSpan.style.fontWeight = '500';
                valueSpan.style.marginLeft = isOpenPositionTradeLabel ? '3px' : '0';
                // Keep the text transparent without a dark/black background box.
                sideSpan.style.backgroundColor = separatorSpan.style.backgroundColor = 'transparent';
                sideSpan.style.padding = isOpenPositionTradeLabel ? '0 0 0 1px' : '0';
                sideSpan.style.borderRadius = '0';
                sideSpan.style.fontVariantNumeric = 'tabular-nums';
                valueSpan.style.backgroundColor = 'transparent';
                valueSpan.style.padding = isOpenPositionTradeLabel ? '0 2px 0 0' : '0';
                valueSpan.style.borderRadius = '0';
                valueSpan.style.fontVariantNumeric = 'tabular-nums';
                var tradeSpans = [sideSpan, separatorSpan, valueSpan];
                for (var tradeSpanIndex = 0; tradeSpanIndex < tradeSpans.length; tradeSpanIndex++) {
                  tradeSpans[tradeSpanIndex].style.display = isOpenPositionTradeLabel ? 'block' : 'inline';
                  tradeSpans[tradeSpanIndex].style.height = isOpenPositionTradeLabel ? '100%' : 'auto';
                  tradeSpans[tradeSpanIndex].style.boxSizing = 'border-box';
                  tradeSpans[tradeSpanIndex].style.whiteSpace = 'nowrap';
                }
                sideSpan.style.flex = separatorSpan.style.flex = '0 0 auto';
                sideSpan.style.textAlign = isOpenPositionTradeLabel ? 'left' : 'inherit';
                valueSpan.style.flex = isOpenPositionTradeLabel ? '0 0 auto' : '0 1 auto';
                valueSpan.style.minWidth = isOpenPositionTradeLabel ? 'auto' : '0';
                valueSpan.style.textAlign = isOpenPositionTradeLabel ? 'left' : 'inherit';
                valueSpan.style.overflow = 'visible';
                valueSpan.style.textOverflow = isOpenPositionTradeLabel ? 'clip' : 'ellipsis';
              }
            } else {
              if (label.childNodes.length !== 1 || label.firstChild.nodeType !== 3) {
                label.textContent = item.text;
              } else if (label.textContent !== item.text) {
                label.textContent = item.text;
              }
            }
            var keepOpenBadgeChrome = isOpenPositionTradeLabel && hasSplitTradeLabel && label._rtx5OpenBadgeChromeApplied === true;
            if (!label._rtx5LabelStaticStyled) {
              label._rtx5LabelStaticStyled = true;
              label.style.position = 'absolute';
              label.style.justifyContent = 'flex-start';
              label.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Roboto', 'Segoe UI', Helvetica, Arial, sans-serif";
              label.style.whiteSpace = 'nowrap';
              label.style.textOverflow = 'ellipsis';
              label.style.textShadow = 'none';
            }
            if (!keepOpenBadgeChrome) {
              label.style.display = isOpenPositionTradeLabel && hasSplitTradeLabel ? 'flex' : 'block';
              label.style.alignItems = 'stretch';
            }
            if (isAnchoredTradeLabel) {
              applyAnchoredOverlayLabelLane(
                label,
                activeAnchoredLabelLane,
                isLeftAnchoredTradeLabel ? 'left' : 'center'
              );
            } else {
              label.style.left = labelLeft + 'px';
              label.style.width = 'auto';
              label.style.maxWidth = labelMaxWidth + 'px';
              label.style.textAlign = 'left';
            }
            if (isPendingDraftLabel || isPendingEntryLabel) applyPendingOrderDraftLabelLayout(label);
            var nextLabelTopStr = top + 'px';
            if (label._rtx5LastTop !== nextLabelTopStr) {
              label.style.top = nextLabelTopStr;
              label._rtx5LastTop = nextLabelTopStr;
            }
            var nextLabelColor =
              (item._overlapPresentation && item._overlapPresentation.isCluster && item._overlapPresentation.clusterColor)
                ? item._overlapPresentation.clusterColor
                : (item.labelSideColor || item.color);
            if (label.style.color !== nextLabelColor) {
              label.style.color =
                (item._overlapPresentation && item._overlapPresentation.isCluster && item._overlapPresentation.clusterColor)
                  ? item._overlapPresentation.clusterColor
                  : (item.labelSideColor || item.color);
            }
            if (!hasSplitTradeLabel) {
              label._rtx5LastColor = label.style.color;
            }
            var nextFontSize = isPendingEntryLabel ? '11px' : hasSplitTradeLabel ? '11.5px' : '11.5px';
            if (label.style.fontSize !== nextFontSize) {
              label.style.fontSize = isPendingEntryLabel ? '11px' : hasSplitTradeLabel ? '11.5px' : '11.5px';
            }
            if (label.style.fontWeight !== '500') label.style.fontWeight = '500';
            var nextLetterSpacing = isOpenPositionTradeLabel ? '0.15px' : '0.1px';
            if (label.style.letterSpacing !== nextLetterSpacing) label.style.letterSpacing = nextLetterSpacing;
            if (!keepOpenBadgeChrome) {
              label.style.height = OVERLAY_LABEL_LINE_HEIGHT + 'px';
              label.style.lineHeight = OVERLAY_LABEL_LINE_HEIGHT + 'px';
              label.style.boxSizing = isStopLossOrTakeProfitTradeLabel ? 'border-box' : 'content-box';
              label.style.backgroundColor = 'transparent';
              label.style.border = 'none';
              label.style.borderRadius = '0';
              label.style.padding = isStopLossOrTakeProfitTradeLabel ? '0 2px 0 3px' : '0';
              label.style.marginTop = '0';
              label._rtx5OpenBadgeChromeApplied = false;
              label._rtx5OpenBadgeChromeKey = '';
            }
            if (isOpenPositionTradeLabel && hasSplitTradeLabel) {
              var badgeAccentColor =
                (item._overlapPresentation && item._overlapPresentation.isCluster && item._overlapPresentation.clusterColor)
                  ? item._overlapPresentation.clusterColor
                  : (item.labelSideColor || item.color);
              applyOpenPositionLabelBadgeChrome(label, badgeAccentColor);
            }
            if (isPendingEntryLabel) {
              label.setAttribute('aria-label', item.text);
              label.setAttribute('title', item.text);
            }
            var nextOverflow = (item.pendingOrderControl || isOpenPositionTradeLabel) ? 'visible' : 'hidden';
            if (label.style.overflow !== nextOverflow) label.style.overflow = nextOverflow;
            var nextLabelZIndex =
              (item.id === 'chart-trade-sl-preview' || item.id === 'chart-trade-tp-preview')
                ? '22'
                : (isAnchoredTradeLabel ? '18' : '11');
            if (label.style.zIndex !== nextLabelZIndex) label.style.zIndex = nextLabelZIndex;
            var nextPointerEvents = item.pendingOrderControl ? 'auto' : 'none';
            if (label.style.pointerEvents !== nextPointerEvents) label.style.pointerEvents = nextPointerEvents;
            if (item.pendingOrderControl) {
              label.setAttribute('data-pending-order', String(item.pendingOrderControl.ticket));
              label.style.cursor = 'pointer';
              label._rtx5PendingOrderControl = item.pendingOrderControl;
              var dispatchPendingOrderAction = function(event, fromPointerUp) {
                var control = label._rtx5PendingOrderControl;
                if (!control) return;
                if (event) {
                  if (typeof event.preventDefault === 'function') event.preventDefault();
                  if (typeof event.stopPropagation === 'function') event.stopPropagation();
                }
                var nowTs = Date.now();
                if (!fromPointerUp && label._rtx5LastPendingTapAt && nowTs - label._rtx5LastPendingTapAt < 350) {
                  return;
                }
                if (fromPointerUp) {
                  label._rtx5LastPendingTapAt = nowTs;
                }
                if (typeof suppressNextChartClickUntil === 'number') {
                  suppressNextChartClickUntil = Math.max(suppressNextChartClickUntil, nowTs + 650);
                }
                if (typeof suppressChartTapUntil === 'number') {
                  suppressChartTapUntil = Math.max(suppressChartTapUntil, nowTs + 650);
                }
                if (typeof window !== 'undefined') {
                  window.__rtx5SuppressChartTapUntil = Math.max(
                    typeof window.__rtx5SuppressChartTapUntil === 'number' ? window.__rtx5SuppressChartTapUntil : 0,
                    nowTs + 650
                  );
                }
                if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
                  window.ReactNativeWebView.postMessage(JSON.stringify(Object.assign({}, control, { type: 'CHART_PENDING_ORDER_ACTION' })));
                }
              };
              if (!label._rtx5PendingTapBound && typeof label.addEventListener === 'function') {
                label._rtx5PendingTapBound = true;
                var pendingTapStart = null;
                label.addEventListener('pointerdown', function(event) {
                  if (!label._rtx5PendingOrderControl) return;
                  pendingTapStart = { x: event.clientX, y: event.clientY };
                  if (typeof event.stopPropagation === 'function') event.stopPropagation();
                });
                label.addEventListener('pointerup', function(event) {
                  var start = pendingTapStart;
                  pendingTapStart = null;
                  if (!label._rtx5PendingOrderControl) return;
                  if (typeof event.stopPropagation === 'function') event.stopPropagation();
                  if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
                  dispatchPendingOrderAction(event, true);
                });
                label.addEventListener('pointercancel', function() { pendingTapStart = null; });
                label.addEventListener('touchstart', function(event) {
                  if (!label._rtx5PendingOrderControl) return;
                  if (typeof event.stopPropagation === 'function') event.stopPropagation();
                }, { passive: true });
                label.addEventListener('touchend', function(event) {
                  if (!label._rtx5PendingOrderControl) return;
                  if (typeof event.stopPropagation === 'function') event.stopPropagation();
                }, { passive: true });
              }
              label.onclick = function(event) {
                dispatchPendingOrderAction(event, false);
              };
            } else {
              label._rtx5PendingOrderControl = null;
              label.removeAttribute('data-pending-order');
              label.onclick = null;
            }
            configureTradeStopDragHandle(label, item);
            if (item.positionControl) {
              label._positionControl = item.positionControl;
              label._controlsSignature = null;
              var posCtrlKey = item.positionControl.positionKey;
              var isPosCtrlBusy = Boolean(
                posCtrlKey && (
                  (typeof positionControlPending === 'object' && positionControlPending && positionControlPending[posCtrlKey]) ||
                  (typeof positionControlModifyPending === 'object' && positionControlModifyPending && positionControlModifyPending[posCtrlKey]) ||
                  (typeof positionControlMutationPending === 'object' && positionControlMutationPending && positionControlMutationPending[posCtrlKey])
                )
              );
              var nextPosOpacity = isPosCtrlBusy ? '0.65' : '1';
              if (label.style.opacity !== nextPosOpacity) {
                label.style.opacity = nextPosOpacity;
              }
            } else {
              label._positionControl = null;
              if (label.style.opacity && label.style.opacity !== '1') {
                label.style.opacity = '1';
              }
            }
            if (isAnchoredTradeLabel) {
              // Clip labels of off-pane trades or tightly occluded cluster members
              // instead of deleting them; nodes stay keyed and reappear cleanly
              // as soon as the user scrolls or zooms the price scale apart.
              // Also toggle display:none on hidden open-position labels so Chromium
              // and WebKit drop LayoutObjects/PaintLayers for occluded trade stacks.
              var isOccludedByCluster = !!(item._overlapPresentation && item._overlapPresentation.occludedLabel === true);
              var isHiddenByHeader = item._hiddenByHeader === true;
              var isOccludedStop = item._occludedStop === true;
              label.style.visibility = item.paneVisible === false || isOccludedByCluster || isHiddenByHeader || isOccludedStop ? 'hidden' : 'visible';
              label._rtx5LastVis = label.style.visibility;
              if (isOpenPositionTradeLabel) {
                var nextLabelDisp = label._rtx5LastVis === 'visible'
                  ? (hasSplitTradeLabel ? 'inline-flex' : 'block')
                  : 'none';
                if (label._rtx5LastDisplay !== nextLabelDisp) {
                  label._rtx5LastDisplay = nextLabelDisp;
                  label.style.display = nextLabelDisp;
                }
              }
            }
          };

          for (var labelIndex = 0; labelIndex < floatingLabels.length; labelIndex++) {
            var floatingItem = floatingLabels[labelIndex];
            var floatingTop = tops[labelIndex];
            renderLabel(floatingItem, floatingTop, 'label:float:' + (floatingItem.id || labelIndex));
          }

          var cancelPaneMetrics =
            typeof resolvePrimaryPaneMetrics === 'function'
              ? resolvePrimaryPaneMetrics()
              : null;
          var cancelBtnLeft =
            Math.max(0, Math.round((cancelPaneMetrics && cancelPaneMetrics.leftAxisWidth) || 0)) + 4;
          var cancelDarkCanvas =
            typeof isChartCanvasDarkTheme === 'function'
              ? isChartCanvasDarkTheme()
              : (!lastChartBackgroundColor || !/^#(?:fff(?:fff)?|f[0-9a-f]{5})$/i.test(lastChartBackgroundColor));
          var cancelBtnBg = cancelDarkCanvas ? 'rgba(18, 22, 31, 0.92)' : 'rgba(255, 255, 255, 0.94)';

          var renderLineCancelButton = function(item, lineY, labelKey) {
            if (!item || typeof lineY !== 'number' || !isFinite(lineY)) return;
            var itemId = typeof item.id === 'string' ? item.id : '';
            if (!itemId || isPendingOrderDraftLine(item)) return;
            var cancelPayload = null;
            var cancelAriaLabel = '';
            if (itemId.indexOf('order-entry-') === 0 && item.pendingOrderControl) {
              cancelPayload = Object.assign({}, item.pendingOrderControl, {
                type: 'CHART_PENDING_ORDER_CANCEL',
              });
              cancelAriaLabel = 'Cancel pending order ' + String(item.pendingOrderControl.ticket || '');
            } else if (
              (itemId.indexOf('order-sl-') === 0 || itemId.indexOf('order-tp-') === 0) &&
              item.pendingOrderControl
            ) {
              var pendingStopRole = itemId.indexOf('order-sl-') === 0 ? 'sl' : 'tp';
              cancelPayload = Object.assign({}, item.pendingOrderControl, {
                levelRole: pendingStopRole,
                type: 'CHART_PENDING_ORDER_CANCEL_STOP',
              });
              cancelAriaLabel =
                pendingStopRole === 'sl'
                  ? 'Cancel pending order Stop Loss'
                  : 'Cancel pending order Take Profit';
            } else if (
              (itemId.indexOf('sl-') === 0 || itemId.indexOf('tp-') === 0) &&
              item.positionControl &&
              !item.positionControl.modifyDisabledReason &&
              !item.positionControl.tradingDisabledReason
            ) {
              var positionStopRole = itemId.indexOf('sl-') === 0 ? 'sl' : 'tp';
              cancelPayload = Object.assign({}, item.positionControl, {
                levelRole: positionStopRole,
                type: 'CHART_POSITION_CANCEL_STOP',
              });
              cancelAriaLabel =
                positionStopRole === 'sl' ? 'Cancel Stop Loss' : 'Cancel Take Profit';
            }
            if (!cancelPayload) return;

            var cancelKey = 'cancel:' + itemId;
            liveOverlayKeys.push(cancelKey);
            var btn = upsertOverlayDomNode(layer, cancelKey, 'rtx5-overlay-line-cancel');
            if (!btn) return;
            var pairedLabel = labelKey ? _overlayDomNodesByKey[labelKey] : null;
            if (pairedLabel && pairedLabel.style) {
              var shiftedLabelLeft = (cancelBtnLeft + 24) + 'px';
              if (pairedLabel.style.left !== shiftedLabelLeft) {
                pairedLabel.style.left = shiftedLabelLeft;
                pairedLabel._rtx5LastLaneKey = '';
                pairedLabel._rtx5LastDraftLayoutKey = '';
              }
            }
            var accentColor = item.labelSideColor || item.color || '#EF4444';
            var nextTopStr = Math.round(lineY - 10) + 'px';
            var nextLeftStr = cancelBtnLeft + 'px';
            var nextVis = item.paneVisible === false || item._occludedStop === true ? 'hidden' : 'visible';
            if (!btn._rtx5CancelStaticStyled) {
              btn._rtx5CancelStaticStyled = true;
              btn.setAttribute('data-rtx5-line-cancel', 'true');
              btn.setAttribute('role', 'button');
              btn.textContent = String.fromCharCode(0x00D7);
              btn.style.position = 'absolute';
              btn.style.width = '20px';
              btn.style.height = '20px';
              btn.style.borderRadius = '10px';
              btn.style.display = 'flex';
              btn.style.alignItems = 'center';
              btn.style.justifyContent = 'center';
              btn.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Roboto', 'Segoe UI', Helvetica, Arial, sans-serif";
              btn.style.fontSize = '13px';
              btn.style.fontWeight = '700';
              btn.style.lineHeight = '18px';
              btn.style.textAlign = 'center';
              btn.style.boxSizing = 'border-box';
              btn.style.padding = '0';
              btn.style.overflow = 'visible';
              btn.style.pointerEvents = 'auto';
              btn.style.cursor = 'pointer';
              btn.style.zIndex = '24';
            }
            btn.setAttribute('aria-label', cancelAriaLabel);
            btn.setAttribute('title', cancelAriaLabel);
            btn._rtx5CancelPayload = cancelPayload;
            if (btn._rtx5LastTop !== nextTopStr) {
              btn._rtx5LastTop = nextTopStr;
              btn.style.top = nextTopStr;
            }
            if (btn._rtx5LastLeft !== nextLeftStr) {
              btn._rtx5LastLeft = nextLeftStr;
              btn.style.left = nextLeftStr;
            }
            if (btn._rtx5LastVis !== nextVis) {
              btn._rtx5LastVis = nextVis;
              btn.style.visibility = nextVis;
            }
            if (btn._rtx5LastAccent !== accentColor || btn._rtx5LastBg !== cancelBtnBg) {
              btn._rtx5LastAccent = accentColor;
              btn._rtx5LastBg = cancelBtnBg;
              btn.style.color = accentColor;
              btn.style.border = '1px solid ' + accentColor;
              btn.style.backgroundColor = cancelBtnBg;
            }
            btn.style.opacity = '1';

            if (!btn._rtx5CancelTapBound && typeof btn.addEventListener === 'function') {
              btn._rtx5CancelTapBound = true;
              var cancelTapStart = null;
              var dispatchLineCancel = function(event, fromPointerUp) {
                var payloadToSend = btn._rtx5CancelPayload;
                if (!payloadToSend) return;
                if (event) {
                  if (typeof event.preventDefault === 'function') event.preventDefault();
                  if (typeof event.stopPropagation === 'function') event.stopPropagation();
                }
                var nowTs = Date.now();
                if (typeof suppressNextChartClickUntil === 'number') {
                  suppressNextChartClickUntil = Math.max(suppressNextChartClickUntil, nowTs + 850);
                }
                if (typeof suppressChartTapUntil === 'number') {
                  suppressChartTapUntil = Math.max(suppressChartTapUntil, nowTs + 850);
                }
                if (typeof window !== 'undefined') {
                  window.__rtx5SuppressChartTapUntil = Math.max(
                    typeof window.__rtx5SuppressChartTapUntil === 'number' ? window.__rtx5SuppressChartTapUntil : 0,
                    nowTs + 850
                  );
                }
                if (!fromPointerUp && btn._rtx5LastCancelTapAt && nowTs - btn._rtx5LastCancelTapAt < 450) {
                  return;
                }
                if (fromPointerUp && btn._rtx5LastCancelTapAt && nowTs - btn._rtx5LastCancelTapAt < 250) {
                  return;
                }
                btn._rtx5LastCancelTapAt = nowTs;
                btn.style.opacity = '0.45';
                if (btn._rtx5CancelResetTimer) {
                  try { clearTimeout(btn._rtx5CancelResetTimer); } catch (_ctErr) {}
                }
                if (typeof setTimeout === 'function') {
                  btn._rtx5CancelResetTimer = setTimeout(function() {
                    btn._rtx5CancelResetTimer = null;
                    if (btn && btn.parentNode && _overlayDomNodesByKey[cancelKey] === btn) {
                      btn.style.opacity = '1';
                    }
                  }, 2500);
                }
                if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
                  window.ReactNativeWebView.postMessage(JSON.stringify(payloadToSend));
                }
              };
              btn._rtx5DispatchLineCancel = dispatchLineCancel;
              btn.addEventListener('pointerdown', function(event) {
                if (!btn._rtx5CancelPayload) return;
                cancelTapStart = { x: event.clientX, y: event.clientY };
                if (typeof event.stopPropagation === 'function') event.stopPropagation();
              });
              btn.addEventListener('pointerup', function(event) {
                var start = cancelTapStart;
                cancelTapStart = null;
                if (!btn._rtx5CancelPayload) return;
                if (typeof event.stopPropagation === 'function') event.stopPropagation();
                if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
                dispatchLineCancel(event, true);
              });
              btn.addEventListener('pointercancel', function() { cancelTapStart = null; });
              btn.addEventListener('touchstart', function(event) {
                if (!btn._rtx5CancelPayload) return;
                if (typeof event.stopPropagation === 'function') event.stopPropagation();
              }, { passive: true });
              btn.addEventListener('touchend', function(event) {
                if (!btn._rtx5CancelPayload) return;
                if (typeof event.stopPropagation === 'function') event.stopPropagation();
              }, { passive: true });
              btn.onclick = function(event) {
                dispatchLineCancel(event, false);
              };
            }
          };

          var activeDraftStopOverlapYs = [];
          for (var draftCheckIndex = 0; draftCheckIndex < anchoredLabels.length; draftCheckIndex++) {
            var draftCheckItem = anchoredLabels[draftCheckIndex];
            if (
              draftCheckItem &&
              draftCheckItem.paneVisible !== false &&
              typeof draftCheckItem.id === 'string' &&
              (
                draftCheckItem.id === 'chart-trade-entry-preview' ||
                draftCheckItem.id === 'chart-trade-stop-limit-preview' ||
                draftCheckItem.id === 'chart-trade-sl-preview' ||
                draftCheckItem.id === 'chart-trade-tp-preview'
              )
            ) {
              activeDraftStopOverlapYs.push(draftCheckItem.y);
            }
          }
          var lastVisibleAnchoredPersistedStopY = null;
          for (var stopOccIndex = 0; stopOccIndex < anchoredLabels.length; stopOccIndex++) {
            var stopOccItem = anchoredLabels[stopOccIndex];
            var stopOccId = stopOccItem && typeof stopOccItem.id === 'string' ? stopOccItem.id : '';
            var isPersistedStopItem =
              stopOccId.indexOf('sl-') === 0 ||
              stopOccId.indexOf('tp-') === 0 ||
              stopOccId.indexOf('order-sl-') === 0 ||
              stopOccId.indexOf('order-tp-') === 0;
            if (!isPersistedStopItem) continue;
            var occludedStop = false;
            if (stopOccItem.paneVisible !== false) {
              for (var dIdx = 0; dIdx < activeDraftStopOverlapYs.length; dIdx++) {
                if (Math.abs(activeDraftStopOverlapYs[dIdx] - stopOccItem.y) <= 18) {
                  occludedStop = true;
                  break;
                }
              }
              if (!occludedStop && lastVisibleAnchoredPersistedStopY !== null && Math.abs(stopOccItem.y - lastVisibleAnchoredPersistedStopY) <= 14) {
                occludedStop = true;
              }
              if (!occludedStop) {
                lastVisibleAnchoredPersistedStopY = stopOccItem.y;
              }
            }
            stopOccItem._occludedStop = occludedStop;
          }

          for (var anchoredIndex = 0; anchoredIndex < anchoredLabels.length; anchoredIndex++) {
            var anchoredItem = anchoredLabels[anchoredIndex];
            var anchoredOverlap = anchoredItem._overlapPresentation || null;
            var anchoredTop =
              anchoredOverlap && typeof anchoredOverlap.resolvedTop === 'number' && isFinite(anchoredOverlap.resolvedTop)
                ? anchoredOverlap.resolvedTop
                : anchoredTops[anchoredIndex];
            var lineKey = 'line:' + (anchoredItem.id || anchoredIndex);
            liveOverlayKeys.push(lineKey);
            renderAnchoredTradeLine(
              layer,
              anchoredItem,
              lineKey,
              isOpenPositionOverlayLine(anchoredItem)
                ? openPositionRowYById[anchoredItem.id]
                : anchoredItem.y
            );
            anchoredItem._hiddenByHeader = false;
            if (
              isOpenPositionOverlayLine(anchoredItem) &&
              anchoredItem.paneVisible !== false &&
              !(anchoredItem._overlapPresentation && anchoredItem._overlapPresentation.occludedLabel === true) &&
              typeof resolveOpenPositionHeaderSafeLabel === 'function'
            ) {
              var nextVisibleRenderTop = null;
              for (var nextRenderIdx = anchoredIndex + 1; nextRenderIdx < anchoredLabels.length; nextRenderIdx++) {
                var nextRenderItem = anchoredLabels[nextRenderIdx];
                if (!nextRenderItem || !isOpenPositionOverlayLine(nextRenderItem) || nextRenderItem.paneVisible === false) continue;
                if (nextRenderItem._overlapPresentation && nextRenderItem._overlapPresentation.occludedLabel === true) continue;
                var nextRenderOverlap = nextRenderItem._overlapPresentation || null;
                nextVisibleRenderTop =
                  nextRenderOverlap && typeof nextRenderOverlap.resolvedTop === 'number' && isFinite(nextRenderOverlap.resolvedTop)
                    ? nextRenderOverlap.resolvedTop
                    : anchoredTops[nextRenderIdx];
                break;
              }
              var headerSafeRender = resolveOpenPositionHeaderSafeLabel(
                anchoredTop,
                anchoredItem.y,
                anchoredItem.labelMinTop,
                nextVisibleRenderTop
              );
              anchoredTop = headerSafeRender.top;
              anchoredItem._hiddenByHeader = headerSafeRender.hiddenByHeader === true;
            }
            var anchoredLabelKey = 'label:anchored:' + (anchoredItem.id || anchoredIndex);
            renderLabel(anchoredItem, anchoredTop, anchoredLabelKey);
            renderLineCancelButton(anchoredItem, anchoredItem.y, anchoredLabelKey);
          }

          // MT5-parity: render OUTLINED right-axis price box for every
          // displayed position / pending order / SL / TP price level, including
          // direct Market Execution SL/TP drafts. Native
          // axis labels stay hidden; these DOM boxes carry the entry price on
          // the right scale. Every open position keeps its own box, including
          // ten trades at the same displayed price, and shares the exact raw
          // price row used by its label and horizontal connector line. Close
          // prices intentionally overlap until the user zooms the scale.
          var boxDecimals =
            typeof lastDisplayDecimals === 'number' && isFinite(lastDisplayDecimals)
              ? Math.max(0, Math.min(10, Math.round(lastDisplayDecimals)))
              : 2;
          var seenBoxLevels = Object.create(null);
          var openPositionBoxes = [];
          var positionBoxes = [];
          var positionBoxMetrics = resolveMarketPriceScaleAxisMetrics(layer);
          var POSITION_BOX_HEIGHT = OVERLAY_POSITION_BOX_HEIGHT;
          for (var pi = 0; pi < lines.length; pi++) {
            var pln = lines[pi];
            if (!shouldRenderRightAxisTradePriceBox(pln)) continue;
            if (typeof pln.price !== 'number' || !isFinite(pln.price)) continue;
            if (typeof series.priceToCoordinate !== 'function') continue;
            var isOpenPositionBox = isOpenPositionOverlayLine(pln);
            var isPendingDraftBox = isPendingOrderDraftLine(pln);
            var boxKey = Number(pln.price).toFixed(boxDecimals);
            if (!isOpenPositionBox && !isPendingDraftBox && seenBoxLevels[boxKey]) continue;
            var ry = series.priceToCoordinate(pln.price);
            if (typeof ry !== 'number' || !isFinite(ry)) continue;
            if (!isOpenPositionBox && !isPendingDraftBox) {
              seenBoxLevels[boxKey] = true;
            }
            var sharedRowY = isOpenPositionBox && typeof openPositionRowYById[pln.id] === 'number'
              ? openPositionRowYById[pln.id]
              : ry;
            var desiredBoxTop = Math.round(sharedRowY - POSITION_BOX_HEIGHT / 2);
            var positionBox = {
              y: ry,
              desiredTop: desiredBoxTop,
              top: desiredBoxTop,
              color: (isOpenPositionBox && openPositionClusterColorById[pln.id]) || pln.labelSideColor || pln.color || '#2962FF',
              price: pln.price,
              text: formatChartBrokerPrice(pln.price),
              id: pln.id,
              pendingDraft: isPendingDraftBox,
              pendingEntry: typeof pln.id === 'string' && (pln.id.indexOf('order-entry-') === 0 || pln.id.indexOf('order-stop-limit-') === 0),
              dragKey: isTradeStopDragKey(pln.dragKey) ? pln.dragKey : undefined,
            };
            if (isOpenPositionBox) {
              positionBox.occludedByOverlap = Boolean(openPositionOccludedLineById[pln.id]);
              positionBox.paneVisible =
                isTradeOverlayYInsidePane(ry, tradeOverlayPaneBounds) &&
                !positionBox.occludedByOverlap;
              openPositionBoxes.push(positionBox);
            } else {
              positionBoxes.push(positionBox);
            }
          }
          applyOpenPositionBoxOverlapVisibility(openPositionBoxes);
          positionBoxes.sort(function(left, right) { return left.desiredTop - right.desiredTop; });
          var positionBoxStep = POSITION_BOX_HEIGHT + resolvePositionBoxGap(positionBoxes.length);
          for (var boxLayoutIndex = 0; boxLayoutIndex < positionBoxes.length; boxLayoutIndex++) {
            var nextBoxTop = positionBoxes[boxLayoutIndex].desiredTop;
            if (boxLayoutIndex > 0 && !positionBoxes[boxLayoutIndex].pendingDraft && !positionBoxes[boxLayoutIndex].pendingEntry) {
              nextBoxTop = Math.max(nextBoxTop, positionBoxes[boxLayoutIndex - 1].top + positionBoxStep);
            }
            positionBoxes[boxLayoutIndex].top = nextBoxTop;
          }
          positionBoxes = openPositionBoxes.concat(positionBoxes);
          positionBoxes.sort(function(left, right) { return left.top - right.top; });
          for (var bi = 0; bi < positionBoxes.length; bi++) {
            var box = positionBoxes[bi];
            var isTradeDraftBox = box.pendingDraft || box.id === 'chart-trade-sl-preview' || box.id === 'chart-trade-tp-preview';
            var renderedBoxHeight = POSITION_BOX_HEIGHT;
            var boxNodeKey = 'box:' + (box.id || box.text);
            liveOverlayKeys.push(boxNodeKey);
            var boxEl = upsertOverlayDomNode(layer, boxNodeKey, 'rtx5-position-price-scale-box');
            if (!boxEl) continue;
            if (!boxEl._rtx5BoxStaticStyled) {
              boxEl._rtx5BoxStaticStyled = true;
              boxEl.style.position = 'absolute';
              boxEl.style.borderRadius = '2px';
              boxEl.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Roboto', 'Segoe UI', Helvetica, Arial, sans-serif";
              boxEl.style.letterSpacing = '0.15px';
              boxEl.style.padding = '0 4px';
              boxEl.style.boxSizing = 'border-box';
              boxEl.style.textAlign = 'right';
              boxEl.style.whiteSpace = 'nowrap';
              boxEl.style.overflow = 'hidden';
              boxEl.style.pointerEvents = 'none';
              boxEl.style.fontVariantNumeric = 'tabular-nums';
              boxEl.style.fontFeatureSettings = '"tnum" 1, "lnum" 1';
            }
            if (boxEl._rtx5LastText !== box.text) {
              boxEl._rtx5LastText = box.text;
              boxEl.textContent = box.text;
            }
            // Right-axis price boxes stay locked to the measured price scale strip
            // so chart panning never detaches them.
            var nextBoxLeft = (positionBoxMetrics ? positionBoxMetrics.axisLeft : Math.max(0, cachedOverlayLayerWidth - 72)) + 'px';
            if (boxEl._rtx5LastBoxLeft !== nextBoxLeft) {
              boxEl.style.left = nextBoxLeft;
              boxEl._rtx5LastBoxLeft = boxEl.style.left;
            }
            var nextBoxTop = Math.round(isTradeDraftBox ? box.y - renderedBoxHeight / 2 : box.top) + 'px';
            if (boxEl._rtx5LastTop !== nextBoxTop) {
              boxEl._rtx5LastTop = nextBoxTop;
              boxEl.style.top = nextBoxTop;
            }
            var nextBoxWidth = (positionBoxMetrics ? positionBoxMetrics.axisWidth : Math.min(72, cachedOverlayLayerWidth || 72)) + 'px';
            if (boxEl._rtx5LastBoxWidth !== nextBoxWidth) {
              boxEl.style.width = nextBoxWidth;
              boxEl._rtx5LastBoxWidth = boxEl.style.width;
            }
            var isActivelyDraggedBox = Boolean(
              activeTradeLineDrag &&
              box.dragKey &&
              box.dragKey === activeTradeLineDrag.dragKey
            );
            var nextBoxHeightStr = renderedBoxHeight + 'px';
            if (boxEl._rtx5LastHeight !== nextBoxHeightStr) {
              boxEl._rtx5LastHeight = nextBoxHeightStr;
              boxEl.style.height = nextBoxHeightStr;
              boxEl.style.lineHeight = Math.max(12, renderedBoxHeight - 2) + 'px';
            }
            var nextBoxFontSize = '11.5px';
            if (boxEl._rtx5LastFontSize !== nextBoxFontSize) {
              boxEl._rtx5LastFontSize = nextBoxFontSize;
              boxEl.style.fontSize = nextBoxFontSize;
            }
            var nextBoxBg = isActivelyDraggedBox ? box.color : (lastChartBackgroundColor || '#FFFFFF');
            var nextBoxFg = isActivelyDraggedBox ? '#FFFFFF' : box.color;
            var nextBoxWeight = isActivelyDraggedBox ? '700' : '600';
            var nextBoxZ = isActivelyDraggedBox ? '26' : (box.pendingDraft ? '20' : '16');
            if (boxEl._rtx5LastBg !== nextBoxBg) {
              boxEl._rtx5LastBg = nextBoxBg;
              boxEl.style.background = nextBoxBg;
            }
            if (boxEl._rtx5LastBoxColor !== box.color || boxEl._rtx5LastFg !== nextBoxFg) {
              boxEl._rtx5LastBoxColor = box.color;
              boxEl._rtx5LastFg = nextBoxFg;
              boxEl.style.color = nextBoxFg;
              boxEl.style.border = '1px solid ' + box.color;
            }
            if (boxEl._rtx5LastWeight !== nextBoxWeight) {
              boxEl._rtx5LastWeight = nextBoxWeight;
              boxEl.style.fontWeight = nextBoxWeight;
            }
            if (boxEl._rtx5LastZ !== nextBoxZ) {
              boxEl._rtx5LastZ = nextBoxZ;
              boxEl.style.zIndex = nextBoxZ;
            }
            var nextBoxShadow = isChartCanvasDarkTheme()
              ? '0 1px 3px rgba(0, 0, 0, 0.45)'
              : '0 1px 2px rgba(15, 23, 42, 0.08)';
            if (boxEl._rtx5LastShadow !== nextBoxShadow) {
              boxEl._rtx5LastShadow = nextBoxShadow;
              boxEl.style.boxShadow = nextBoxShadow;
            }
            // Same clip-don't-delete rule as the trade line itself: gate on
            // the RAW price coordinate and dense-overlap de-cluttering so
            // stacked boxes stay crisp until the user zooms prices apart.
            boxEl.style.visibility =
              isTradeOverlayYInsidePane(box.y, tradeOverlayPaneBounds) &&
              (isActivelyDraggedBox || box.occludedByOverlap !== true)
                ? 'visible'
                : 'hidden';
            boxEl._rtx5LastVis = boxEl.style.visibility;
            if (isOpenPositionOverlayLine(box)) {
              var nextBoxDisp = boxEl._rtx5LastVis === 'visible' ? 'block' : 'none';
              if (boxEl._rtx5LastDisplay !== nextBoxDisp) {
                boxEl._rtx5LastDisplay = nextBoxDisp;
                boxEl.style.display = nextBoxDisp;
              }
            }
          }
          // Drop closed/stale trade nodes only -- never blank the whole layer.
          pruneOverlayDomNodes(liveOverlayKeys);
        } catch (labelErr) {
          postError('refreshOverlayDomLabels', labelErr);
        }
      }

      // Native price-line geometry only. Label/P/L text lives in DOM and can
      // update every tick without tearing down the lines (avoids blink).
      function buildOverlayNativeLineSignature(payload) {
        var lines = payload && Array.isArray(payload.priceLines) ? payload.priceLines : [];
        var parts = [];
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i];
          if (!shouldCreateOverlayNativePriceLine(ln)) continue;
          parts.push([
            String(ln.id || ''),
            String(ln.price || ''),
            String(ln.color || ''),
            String(ln.lineWidth || 1),
            String(typeof ln.lineStyle === 'number' ? ln.lineStyle : 0),
            String(ln.labelPlacement || ''),
            String(ln.dragKey || ''),
          ].join(':'));
        }
        var markers = selectNativeOverlayMarkers(payload && payload.markers);
        var markerParts = [];
        for (var m = 0; m < markers.length; m++) {
          var mk = markers[m] || {};
          markerParts.push([
            String(mk.id || ''),
            String(mk.time || ''),
            String(mk.price || ''),
            String(mk.position || ''),
            String(mk.color || ''),
            String(mk.shape || ''),
            String(mk.size || ''),
            String(mk.text || ''),
          ].join(':'));
        }
        var canvasOwnsHistory =
          typeof _tradeHistoryCanvasPrimitiveSeries !== 'undefined' &&
          _tradeHistoryCanvasPrimitiveSeries === series;
        var historyParts = [];
        if (!canvasOwnsHistory) {
          var historySegments = payload && Array.isArray(payload.tradeHistorySegments)
            ? payload.tradeHistorySegments
            : [];
          for (var h = 0; h < historySegments.length; h++) {
            var segment = historySegments[h] || {};
            historyParts.push([
              String(segment.id || ''),
              String(segment.fromTime || ''),
              String(segment.fromPrice || ''),
              String(segment.toTime || ''),
              String(segment.toPrice || ''),
              String(segment.color || ''),
              String(segment.lineWidth || 1),
            ].join(':'));
          }
        }
        return parts.join('|') + '##' + markerParts.join('|') + '##' + historyParts.join('|');
      }

      var _lastAppliedOverlayNativeSignature = '';

      function isChartOverlayWriteContextCurrent(dataContextSig) {
        var requestedDataContextSig =
          typeof dataContextSig === 'string' ? dataContextSig : '';
        // Internal same-document calls may omit a context. Native bridge writes
        // always provide one so a delayed B payload cannot decorate activated A.
        return !requestedDataContextSig || requestedDataContextSig === lastInitDataContextSig;
      }

      // A closed ticket is closed across ALL 9 timeframes (M1..MN) of the same broker/account/symbol.
      // Allow removeClosedPositionOverlays even during a warm timeframe switch before RN's
      // chartDataContextSig catches up to WebView's newly activated lastInitDataContextSig.
      function isChartOverlaySymbolScopeCurrent(dataContextSig) {
        if (isChartOverlayWriteContextCurrent(dataContextSig)) return true;
        var req = typeof dataContextSig === 'string' ? dataContextSig : '';
        var cur = typeof lastInitDataContextSig === 'string' ? lastInitDataContextSig : '';
        if (!req || !cur) return false;
        var reqLastColon = req.lastIndexOf(':');
        var curLastColon = cur.lastIndexOf(':');
        if (reqLastColon <= 0 || curLastColon <= 0) return false;
        return req.slice(0, reqLastColon) === cur.slice(0, curLastColon);
      }

      // Prefer label-only updates when native line geometry is unchanged.
      // Full nuke/recreate remains the path when lines are added/removed
      // (new trade, close, SL/TP change) so we never leave ghost lines.
      function applyOverlayPayload(payload) {
        try {
          if (!payload || typeof payload !== 'object') {
            payload = { priceLines: [], markers: [], tradeHistorySegments: [] };
          }
          if (!series) return;
          if (isHorizontalScrollMotionActive() || verticalPricePanGestureActive) {
            _overlayPayload = payload;
            if (isHorizontalScrollMotionActive()) {
              pendingHorizontalOverlayApply = true;
              deferHorizontalGestureDomWork();
            }
            if (verticalPricePanGestureActive) {
              pendingVerticalOverlayApply = true;
              deferVerticalGestureDomWork();
            }
            // If updateChartData/recoverChartSurface cleared native price lines mid-gesture
            // (or live-ask was newly added while other lines exist), recreate ONLY the single
            // lightweight native Ask line immediately so Ask never flashes or vanishes while
            // dragging the price scale or scrolling.
            if (!_overlayLiveAskPriceLine && Array.isArray(payload.priceLines)) {
              for (var deferAskIdx = 0; deferAskIdx < payload.priceLines.length; deferAskIdx += 1) {
                var deferAskLn = payload.priceLines[deferAskIdx];
                if (!deferAskLn || deferAskLn.id !== 'live-ask' || !shouldCreateOverlayNativePriceLine(deferAskLn)) {
                  continue;
                }
                try {
                  var deferAskPrice =
                    typeof lastAskPrice === 'number' && isFinite(lastAskPrice) && lastAskPrice > 0
                      ? lastAskPrice
                      : deferAskLn.price;
                  var deferAskPriceLine = series.createPriceLine({
                    price: deferAskPrice,
                    color: deferAskLn.color || (typeof barDownColor === 'string' && barDownColor) || '#EF5350',
                    lineWidth: deferAskLn.lineWidth || 1,
                    lineStyle: typeof deferAskLn.lineStyle === 'number'
                      ? deferAskLn.lineStyle
                      : (LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Solid : 0),
                    lineVisible: true,
                    axisLabelVisible: false,
                    title: '',
                  });
                  _positionLinesArr.push(deferAskPriceLine);
                  _overlayLiveAskPriceLine = deferAskPriceLine;
                  _overlayLiveAskColor =
                    deferAskLn.color || (typeof barDownColor === 'string' && barDownColor) || '#EF5350';
                  _overlayLiveAskPrice = deferAskPrice;
                  _overlayLiveAskNativeLineHidden = false;
                  if (
                    typeof isMarketAskLineAtMaxMinimization === 'function' &&
                    isMarketAskLineAtMaxMinimization() &&
                    typeof syncOverlayLiveAskNativeLineVisibility === 'function'
                  ) {
                    syncOverlayLiveAskNativeLineVisibility(true);
                  }
                } catch (_deferAskErr) {}
                break;
              }
            }
            return;
          }

          var nextNativeSignature = buildOverlayNativeLineSignature(payload);
          var expectedMarkers = selectNativeOverlayMarkers(payload.markers);
          var markersAttachedToCurrentSeries = expectedMarkers.length === 0
            ? _overlayMarkers === null
            : Boolean(
                _overlayMarkers &&
                (
                  typeof _overlayMarkers.getSeries !== 'function' ||
                  _overlayMarkers.getSeries() === series
                )
              );
          var payloadHasLiveAsk = false;
          var sigCheckLines = Array.isArray(payload.priceLines) ? payload.priceLines : [];
          for (var sigAskIdx = 0; sigAskIdx < sigCheckLines.length; sigAskIdx += 1) {
            if (sigCheckLines[sigAskIdx] && sigCheckLines[sigAskIdx].id === 'live-ask') {
              payloadHasLiveAsk = true;
              break;
            }
          }
          var liveAskHandleMatches = payloadHasLiveAsk
            ? Boolean(_overlayLiveAskPriceLine)
            : !_overlayLiveAskPriceLine;
          var nativeGeometryUnchanged =
            nextNativeSignature === _lastAppliedOverlayNativeSignature &&
            _positionLinesArr.length === countOverlayNativePriceLines(payload.priceLines) &&
            liveAskHandleMatches &&
            markersAttachedToCurrentSeries;

          if (nativeGeometryUnchanged) {
            // Tick P/L label & canvas-arrow refresh only -- avoid tearing down
            // native series price lines or markers on every newly opened trade.
            if (
              _overlayLiveAskPriceLine &&
              typeof lastAskPrice === 'number' &&
              isFinite(lastAskPrice) &&
              lastAskPrice > 0 &&
              _overlayLiveAskPrice !== lastAskPrice
            ) {
              _overlayLiveAskPrice = lastAskPrice;
              try { _overlayLiveAskPriceLine.applyOptions({ price: lastAskPrice }); } catch (_noopAskSyncErr) {}
            }
            _appliedOverlayPayload = payload;
            requestTradeHistoryCanvasRedraw();
            refreshOverlayDomLabels(_appliedOverlayPayload);
            return;
          }

          // Step 1: Remove ALL existing price lines (clean slate)
          clearOverlayPriceLines();

          // Step 2: Create ALL price lines from scratch
          var lines = Array.isArray(payload.priceLines) ? payload.priceLines : [];
          if (typeof pruneClosedPositionControlStates === 'function') {
            pruneClosedPositionControlStates(lines);
          }
          var created = 0;
          for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (!shouldCreateOverlayNativePriceLine(ln)) continue;
            try {
              var effectiveLinePrice =
                ln.id === 'live-ask' &&
                typeof lastAskPrice === 'number' &&
                isFinite(lastAskPrice) &&
                lastAskPrice > 0
                  ? lastAskPrice
                  : ln.price;
              var priceLine = series.createPriceLine({
                price: effectiveLinePrice,
                color: ln.color || '#2962FF',
                lineWidth: ln.lineWidth || 1,
                lineStyle: typeof ln.lineStyle === 'number' ? ln.lineStyle : (LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Solid : 0),
                lineVisible: ln.labelPlacement === 'line' ? false : true,
                axisLabelVisible: false,
                title: '',
              });
              _positionLinesArr.push(priceLine);
              if (ln.id === 'live-ask') {
                _overlayLiveAskPriceLine = priceLine;
                _overlayLiveAskColor =
                  ln.color || (typeof barDownColor === 'string' && barDownColor) || '#EF5350';
                _overlayLiveAskPrice = effectiveLinePrice;
                _overlayLiveAskNativeLineHidden = false;
                if (
                  typeof isMarketAskLineAtMaxMinimization === 'function' &&
                  isMarketAskLineAtMaxMinimization() &&
                  typeof syncOverlayLiveAskNativeLineVisibility === 'function'
                ) {
                  syncOverlayLiveAskNativeLineVisibility(true);
                }
              }
              if (typeof ln.dragKey === 'string' && ln.dragKey) {
                _overlayPriceLinesByDragKey[ln.dragKey] = {
                  api: priceLine,
                  line: ln,
                };
              }
              created++;
            } catch (lineErr) {
              postError('createPriceLine[' + ln.id + ']', lineErr);
            }
          }

          // Step 3: Handle markers (also nuke and recreate). The host sends an
          // empty marker list for Renko because its fractional brick times do
          // not match canonical candle-time trade/alert markers.
          clearOverlayMarkers();
          var markers = Array.isArray(payload.markers) ? payload.markers : [];
          var tradeHistorySegments = Array.isArray(payload.tradeHistorySegments)
            ? payload.tradeHistorySegments
            : [];
          if (lines.length === 0 && markers.length === 0 && tradeHistorySegments.length === 0) {
            postWebViewOverlayLog('emptyPayloadClearConfirmed: empty payload cleared stale price lines, markers, and trade history');
          }
          // Trade-history deal arrows render as thin DOM arrows with the
          // connectors (renderTradeHistorySegmentDom); only other markers use
          // the library's series markers.
          var nativeMarkers = selectNativeOverlayMarkers(markers);
          if (
            nativeMarkers.length > 0 &&
            typeof LightweightCharts !== 'undefined' &&
            typeof LightweightCharts.createSeriesMarkers === 'function'
          ) {
            try {
              _overlayMarkerSource = nativeMarkers.slice();
              var markerScale = resolveTradeHistoryMarkerScale();
              _overlayMarkers = LightweightCharts.createSeriesMarkers(
                series,
                scaleTradeHistoryMarkers(_overlayMarkerSource, markerScale)
              );
              _lastTradeHistoryMarkerScaleKey = markerScale.key;
            } catch (markerErr) {
              _overlayMarkers = null;
              _overlayMarkerSource = [];
              _lastTradeHistoryMarkerScaleKey = '';
              postError('createSeriesMarkers', markerErr);
            }
          }
          _appliedOverlayPayload = payload;
          _lastAppliedOverlayNativeSignature = nextNativeSignature;
          requestTradeHistoryCanvasRedraw();
          refreshOverlayDomLabels(_appliedOverlayPayload);
        } catch (e) {
          postError('applyOverlayPayload', e);
        }
      }

      function setChartOverlays(payload) {
        if (!isChartOverlayWriteContextCurrent(arguments[1])) {
          return false;
        }
        var nextOverlayPayload = payload && typeof payload === 'object'
          ? payload
          : { priceLines: [], markers: [], tradeHistorySegments: [] };
        if (CHART_DEBUG_LOGS) {
          postWebViewOverlayLog('setChartOverlays received', {
            priceLines: Array.isArray(nextOverlayPayload.priceLines) ? nextOverlayPayload.priceLines.length : 0,
            markers: Array.isArray(nextOverlayPayload.markers) ? nextOverlayPayload.markers.length : 0,
            tradeHistorySegments: Array.isArray(nextOverlayPayload.tradeHistorySegments)
              ? nextOverlayPayload.tradeHistorySegments.length
              : 0,
          });
        }
        nextOverlayPayload = preserveActiveTradeLineDragPayload(nextOverlayPayload);
        _overlayPayload = nextOverlayPayload;
        var ensureDeferredLiveAskLine = function() {
          if (
            _overlayLiveAskPriceLine ||
            !Array.isArray(nextOverlayPayload.priceLines) ||
            typeof ensureOverlayLiveAskPriceLine !== 'function'
          ) {
            return;
          }
          for (var deferredAskIdx = 0; deferredAskIdx < nextOverlayPayload.priceLines.length; deferredAskIdx += 1) {
            var deferredAskLn = nextOverlayPayload.priceLines[deferredAskIdx];
            if (deferredAskLn && deferredAskLn.id === 'live-ask') {
              var deferredAskPrice =
                typeof lastAskPrice === 'number' && isFinite(lastAskPrice) && lastAskPrice > 0
                  ? lastAskPrice
                  : deferredAskLn.price;
              ensureOverlayLiveAskPriceLine(deferredAskPrice, deferredAskLn.color);
              break;
            }
          }
        };
        if (isHorizontalScrollMotionActive()) {
          pendingHorizontalOverlayApply = true;
          ensureDeferredLiveAskLine();
          deferHorizontalGestureDomWork();
          requestTradeHistoryCanvasRedraw();
          return;
        }
        if (verticalPricePanGestureActive) {
          pendingVerticalOverlayApply = true;
          ensureDeferredLiveAskLine();
          deferVerticalGestureDomWork();
          requestTradeHistoryCanvasRedraw();
          return;
        }
        if (activeTradeLineDrag) {
          ensureDeferredLiveAskLine();
          scheduleTradeLineDragDomRefresh();
          return;
        }
        // Apply trade/overlay lines without re-fitting the candle price scale.
        // Re-running scale recovery on every place-order refresh made the
        // horizontal chart blink and look like it was shrinking (iOS + Android).
        applyOverlayPayload(_overlayPayload);
        // Heal only if the axis collapsed; never force a full visible-range
        // recovery on routine trade-line updates.
        schedulePriceScaleHealthCheck('overlay_update', false, 1);
      }

      function patchOverlayTradeLabelPayload(payload, patchById) {
        if (!payload || typeof payload !== 'object') return payload;
        var lines = Array.isArray(payload.priceLines) ? payload.priceLines : [];
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i];
          if (!line) continue;
          var patch = patchById[String(line.id || '')];
          if (!patch) continue;
          var nextColor = typeof patch.color === 'string' && patch.color ? patch.color : line.color;
          var nextSideColor = typeof patch.labelSideColor === 'string' && patch.labelSideColor
            ? patch.labelSideColor
            : line.labelSideColor;
          if (
            line.title === patch.title &&
            line.color === nextColor &&
            line.labelSideColor === nextSideColor &&
            line.labelValueText === patch.labelValueText &&
            line.labelValueColor === patch.labelValueColor
          ) {
            continue;
          }
          // Zero-allocation in-place patch: mutate the live line directly and
          // return the same payload object. Cloning every line and the whole
          // payload on each tick allocated thousands of objects per second.
          line.title = patch.title;
          line.color = nextColor;
          line.labelSideColor = nextSideColor;
          line.labelValueText = patch.labelValueText;
          line.labelValueColor = patch.labelValueColor;
        }
        return payload;
      }

      // Tick-fast open-position P/L patch. Updates the live P/L text and the
      // P/L-driven profit (blue) / loss (red) color across the label, dashed
      // trade line, and right-axis price box in place without rebuilding DOM.
      function updateOverlayTradeLabelValues(patches) {
        try {
          if (!isChartOverlayWriteContextCurrent(arguments[1])) return false;
          if (!Array.isArray(patches) || patches.length === 0) return;
          var patchById = Object.create(null);
          for (var i = 0; i < patches.length; i++) {
            var patch = patches[i];
            if (!patch || typeof patch.id !== 'string' || !patch.id) continue;
            patchById[patch.id] = patch;
          }
          if (_overlayPayload === _appliedOverlayPayload) {
            _overlayPayload = patchOverlayTradeLabelPayload(_overlayPayload, patchById);
            _appliedOverlayPayload = _overlayPayload;
          } else {
            _overlayPayload = patchOverlayTradeLabelPayload(_overlayPayload, patchById);
            _appliedOverlayPayload = patchOverlayTradeLabelPayload(_appliedOverlayPayload, patchById);
          }

          var scaleGestureActive = typeof chartScaleGestureActive !== 'undefined' && chartScaleGestureActive;
          if (isHorizontalScrollMotionActive() || verticalPricePanGestureActive || scaleGestureActive) {
            if (isHorizontalScrollMotionActive() || scaleGestureActive) {
              visibleRangeIdlePendingAfterGesture = true;
            }
            return;
          }

          var applyTradeLineAndBoxColor = function(lineId, outcomeColor) {
            if (!outcomeColor || !lineId) return;
            var lineNode = _overlayDomNodesByKey['line:' + lineId];
            if (lineNode && lineNode.style && lineNode._rtx5LastVis !== 'hidden') {
              if (typeof applyOpenPositionLineStroke === 'function') {
                applyOpenPositionLineStroke(lineNode, outcomeColor);
              } else if (lineNode._rtx5LastLineColor !== outcomeColor) {
                lineNode._rtx5LastLineColor = outcomeColor;
                var strokeColor = outcomeColor;
                lineNode.style.borderTop = '1px dashed ' + outcomeColor;
                lineNode.style.backgroundImage =
                  'repeating-linear-gradient(to right, ' + strokeColor + ' 0px, ' + strokeColor + ' 6px, transparent 6px, transparent 10px)';
              }
            }
            var boxNode = _overlayDomNodesByKey['box:' + lineId];
            if (boxNode && boxNode.style && boxNode._rtx5LastVis !== 'hidden' && boxNode._rtx5LastBoxColor !== outcomeColor) {
              boxNode._rtx5LastBoxColor = outcomeColor;
              boxNode.style.color = outcomeColor;
              boxNode.style.border = '1px solid ' + outcomeColor;
            }
          };

          var applyOpenLabelAccent = function(labelNode, outcomeColor) {
            if (!labelNode || !labelNode.style || !outcomeColor) return;
            if (typeof applyOpenPositionLabelBadgeChrome === 'function') {
              applyOpenPositionLabelBadgeChrome(labelNode, outcomeColor);
            }
          };

          for (var id in patchById) {
            if (!Object.prototype.hasOwnProperty.call(patchById, id)) continue;
            var nextPatch = patchById[id];
            var nextTradeColor =
              (typeof nextPatch.labelSideColor === 'string' && nextPatch.labelSideColor) ||
              (typeof nextPatch.color === 'string' && nextPatch.color) ||
              '';
            var label = _overlayDomNodesByKey['label:anchored:' + id];
            if (label && Array.isArray(label._rtx5ClusterMemberIds) && label._rtx5ClusterMemberIds.length > 1) {
              continue;
            }
            if (label && label._rtx5LastVis === 'hidden') {
              continue;
            }
            if (label && label._rtx5ValueSpan) {
              if (label._positionControl && label._positionControl.groupPositionIds && label._positionControl.groupPositionIds.length > 1) continue;
              label._rtx5ValueSpan.textContent = nextPatch.labelValueText;
              label._rtx5ValueSpan.style.color = nextPatch.labelValueColor;
              if (nextTradeColor) {
                if (label._rtx5SideSpan && label._rtx5SideSpan.style) {
                  label._rtx5SideSpan.style.color = nextTradeColor;
                }
                applyTradeLineAndBoxColor(id, nextTradeColor);
              }
              continue;
            }
            if (!label || label.childNodes.length !== 3) {
              if (nextTradeColor) {
                applyTradeLineAndBoxColor(id, nextTradeColor);
              }
              continue;
            }
            var valueSpan = label.childNodes[2];
            if (!valueSpan || valueSpan.nodeName !== 'SPAN') continue;
            if (label._rtx5LastValText !== nextPatch.labelValueText) {
              label._rtx5LastValText = nextPatch.labelValueText;
              valueSpan.textContent = nextPatch.labelValueText;
            }
            if (label._rtx5LastValColor !== nextPatch.labelValueColor) {
              label._rtx5LastValColor = nextPatch.labelValueColor;
              valueSpan.style.color = nextPatch.labelValueColor;
            }
            if (nextTradeColor) {
              if (label._rtx5LastColor !== nextTradeColor) {
                label._rtx5LastColor = nextTradeColor;
                if (label.childNodes[0] && label.childNodes[0].style) {
                  label.childNodes[0].style.color = nextTradeColor;
                }
                if (label.childNodes[1] && label.childNodes[1].style) {
                  label.childNodes[1].style.color = nextTradeColor;
                }
                if (label.style) {
                  label.style.color = nextTradeColor;
                }
              }
              applyOpenLabelAccent(label, nextTradeColor);
              applyTradeLineAndBoxColor(id, nextTradeColor);
            }
          }

          // Live-update any clustered open-position leader labels, lines, and
          // right-axis boxes whose member trades received a tick P/L patch so
          // overlapping stacks stream both live P/L and blue/red outcome color.
          var sharedClusterLineById = null;
          for (var domKey in _overlayDomNodesByKey) {
            if (!Object.prototype.hasOwnProperty.call(_overlayDomNodesByKey, domKey)) continue;
            if (domKey.indexOf('label:anchored:open-') !== 0) continue;
            var clusterLabel = _overlayDomNodesByKey[domKey];
            if (!clusterLabel || !Array.isArray(clusterLabel._rtx5ClusterMemberIds) || clusterLabel._rtx5ClusterMemberIds.length <= 1) {
              continue;
            }
            var touchesCluster = false;
            for (var cm = 0; cm < clusterLabel._rtx5ClusterMemberIds.length; cm++) {
              if (Object.prototype.hasOwnProperty.call(patchById, clusterLabel._rtx5ClusterMemberIds[cm])) {
                touchesCluster = true;
                break;
              }
            }
            if (!touchesCluster) continue;
            if (!sharedClusterLineById) {
              sharedClusterLineById = Object.create(null);
              var clusterSourcePayload = _overlayPayload || _appliedOverlayPayload;
              var clusterSourceLines = clusterSourcePayload && Array.isArray(clusterSourcePayload.priceLines)
                ? clusterSourcePayload.priceLines
                : [];
              for (var cli = 0; cli < clusterSourceLines.length; cli++) {
                var cln = clusterSourceLines[cli];
                if (cln && cln.id) sharedClusterLineById[cln.id] = cln;
              }
            }
            var clusterMetrics = typeof computeClusterLiveMetrics === 'function'
              ? computeClusterLiveMetrics(
                  clusterLabel._rtx5ClusterMemberIds,
                  clusterLabel._rtx5ClusterCurrency,
                  clusterLabel._rtx5ClusterProfitColor,
                  clusterLabel._rtx5ClusterLossColor,
                  sharedClusterLineById
                )
              : null;
            if (clusterMetrics && clusterLabel.childNodes && clusterLabel.childNodes.length === 3) {
              var clusterValueSpan = clusterLabel.childNodes[2];
              if (clusterValueSpan && clusterValueSpan.nodeName === 'SPAN') {
                clusterValueSpan.textContent = clusterMetrics.text;
                clusterLabel._rtx5LastValText = clusterMetrics.text;
                if (clusterMetrics.color && clusterValueSpan.style) {
                  clusterValueSpan.style.color = clusterMetrics.color;
                  clusterLabel._rtx5LastValColor = clusterMetrics.color;
                }
              }
            }
          }
        } catch (e) {
          postError('updateOverlayTradeLabelValues', e);
        }
      }

      // Immediate removal path for closed positions (Close All, Close Profit, Close Loss,
      // swipe-close, SL/TP pinpoint hit, WebTerminal close). Runs across all 9 timeframes
      // and even while the Chart tab is hidden behind Trade so zero stale trade lines ever remain.
      function removeClosedPositionOverlays(closedPositionIds) {
        try {
          if (!isChartOverlaySymbolScopeCurrent(arguments[1])) return false;
          if (!Array.isArray(closedPositionIds) || closedPositionIds.length === 0) return false;
          var closedLineIds = Object.create(null);
          var closedRawIds = Object.create(null);
          for (var i = 0; i < closedPositionIds.length; i++) {
            var rawId = String(closedPositionIds[i] || '').trim();
            if (!rawId) continue;
            closedRawIds[rawId] = true;
            closedLineIds['open-' + rawId] = true;
            closedLineIds['sl-' + rawId] = true;
            closedLineIds['tp-' + rawId] = true;
          }

          // Clear any active SL/TP drag, hold, magnifier, or suppressed-hold state belonging
          // to a closed ticket so it can never resurrect stale SL/TP lines on the next frame.
          if (activeTradeLineDrag) {
            var activeDragMatch = /^position-stop:(?:sl|tp):(.+)$/.exec(String(activeTradeLineDrag.dragKey || ''));
            var activeDragPosId = activeDragMatch ? activeDragMatch[1] : null;
            if (activeDragPosId && closedRawIds[activeDragPosId]) {
              activeTradeLineDrag = null;
              if (typeof hideTradeLineMagnifier === 'function') {
                hideTradeLineMagnifier();
              }
            }
          }
          if (activeOpenPositionHold && activeOpenPositionHold.positionId && closedRawIds[String(activeOpenPositionHold.positionId)]) {
            activeOpenPositionHold = null;
          }
          if (typeof pendingOpenPositionHold !== 'undefined' && pendingOpenPositionHold && pendingOpenPositionHold.positionId && closedRawIds[String(pendingOpenPositionHold.positionId)]) {
            if (pendingOpenPositionHold.timer !== null) {
              try { clearTimeout(pendingOpenPositionHold.timer); } catch (_pendingHoldErr) {}
            }
            pendingOpenPositionHold = null;
          }
          if (typeof suppressedHoldStopRole !== 'undefined' && suppressedHoldStopRole && suppressedHoldStopRole.positionId && closedRawIds[String(suppressedHoldStopRole.positionId)]) {
            suppressedHoldStopRole = null;
          }

          var filterPayload = function(payload) {
            if (!payload || typeof payload !== 'object' || !Array.isArray(payload.priceLines)) {
              return { payload: payload, removed: false };
            }
            var nextLines = [];
            var removed = false;
            var remainingOpenCount = 0;
            for (var li = 0; li < payload.priceLines.length; li++) {
              var ln = payload.priceLines[li];
              if (ln && ln.id && closedLineIds[String(ln.id)]) {
                removed = true;
                continue;
              }
              if (ln && typeof ln.id === 'string' && ln.id.indexOf('open-') === 0) {
                remainingOpenCount++;
              }
              nextLines.push(ln);
            }
            // When the last open position closed, also strip potential-stop-out.
            if (removed && remainingOpenCount === 0) {
              var withoutStopOut = [];
              for (var si = 0; si < nextLines.length; si++) {
                var sln = nextLines[si];
                if (sln && sln.id === 'potential-stop-out') {
                  closedLineIds['potential-stop-out'] = true;
                  continue;
                }
                withoutStopOut.push(sln);
              }
              nextLines = withoutStopOut;
            }
            if (!removed) return { payload: payload, removed: false };
            var copy = {};
            for (var key in payload) {
              if (Object.prototype.hasOwnProperty.call(payload, key)) {
                copy[key] = payload[key];
              }
            }
            copy.priceLines = nextLines;
            return { payload: copy, removed: true };
          };

          var filteredOverlay = filterPayload(_overlayPayload);
          var filteredApplied = filterPayload(_appliedOverlayPayload);
          if (filteredOverlay.removed) _overlayPayload = filteredOverlay.payload;
          if (filteredApplied.removed) _appliedOverlayPayload = filteredApplied.payload;

          // Immediately drop closed DOM nodes even if a gesture is temporarily active.
          for (var closedId in closedLineIds) {
            if (!Object.prototype.hasOwnProperty.call(closedLineIds, closedId)) continue;
            var domKeys = ['line:' + closedId, 'label:anchored:' + closedId, 'label:float:' + closedId, 'box:' + closedId, 'cancel:' + closedId, 'label:anchored:' + closedId + ':connector', 'label:float:' + closedId + ':connector'];
            for (var dk = 0; dk < domKeys.length; dk++) {
              var domNode = _overlayDomNodesByKey[domKeys[dk]];
              if (domNode && domNode.parentNode) {
                try { domNode.parentNode.removeChild(domNode); } catch (_rmErr) {}
              }
              delete _overlayDomNodesByKey[domKeys[dk]];
            }
          }

          // Purge closed tickets from the position control maps so closed
          // ticket ids never accumulate in WebView JS memory.
          var purgeClosedFromMap = function(map) {
            for (var mapKey in map) {
              if (!Object.prototype.hasOwnProperty.call(map, mapKey)) continue;
              var purgeEntry = map[mapKey];
              if (purgeEntry && typeof purgeEntry === 'object') {
                if (purgeEntry.positionId && closedRawIds[String(purgeEntry.positionId || '')]) {
                  delete map[mapKey];
                  continue;
                }
                if (purgeEntry.positionKey) {
                  var purgeEntryKey = String(purgeEntry.positionKey);
                  for (var closedCheck in closedRawIds) {
                    if (!Object.prototype.hasOwnProperty.call(closedRawIds, closedCheck)) continue;
                    if (closedRawIds[closedCheck] && (purgeEntryKey.indexOf(':' + closedCheck) !== -1 || purgeEntryKey.indexOf('"' + closedCheck + '"') !== -1)) {
                      delete map[mapKey];
                      break;
                    }
                  }
                  continue;
                }
              }
              for (var closedKeyCheck in closedRawIds) {
                if (!Object.prototype.hasOwnProperty.call(closedRawIds, closedKeyCheck)) continue;
                if (closedRawIds[closedKeyCheck] && (mapKey.indexOf(':' + closedKeyCheck) !== -1 || mapKey.indexOf('"' + closedKeyCheck + '"') !== -1)) {
                  delete map[mapKey];
                  break;
                }
              }
            }
          };
          if (typeof positionControlPending === 'object' && positionControlPending) purgeClosedFromMap(positionControlPending);
          if (typeof positionControlModifyPending === 'object' && positionControlModifyPending) purgeClosedFromMap(positionControlModifyPending);
          if (typeof positionControlMutationPending === 'object' && positionControlMutationPending) purgeClosedFromMap(positionControlMutationPending);
          if (typeof positionControlScopedStates === 'object' && positionControlScopedStates) purgeClosedFromMap(positionControlScopedStates);

          // Fast surgical removal: detach any closed native SL/TP price lines directly
          // without tearing down and rebuilding unrelated history markers/DOM nodes.
          var removedNativeLine = false;
          if (series && _overlayPriceLinesByDragKey) {
            for (var dkKey in _overlayPriceLinesByDragKey) {
              if (!Object.prototype.hasOwnProperty.call(_overlayPriceLinesByDragKey, dkKey)) continue;
              var entry = _overlayPriceLinesByDragKey[dkKey];
              if (!entry || !entry.line || !closedLineIds[String(entry.line.id || '')]) continue;
              try { if (entry.api) series.removePriceLine(entry.api); } catch (_rmLineErr) {}
              if (Array.isArray(_positionLinesArr) && entry.api) {
                var arrIdx = _positionLinesArr.indexOf(entry.api);
                if (arrIdx !== -1) _positionLinesArr.splice(arrIdx, 1);
              }
              delete _overlayPriceLinesByDragKey[dkKey];
              removedNativeLine = true;
            }
          }

          if (filteredOverlay.removed || filteredApplied.removed || removedNativeLine) {
            var nextActivePayload = _overlayPayload || { priceLines: [], markers: [], tradeHistorySegments: [] };
            _appliedOverlayPayload = nextActivePayload;
            if (typeof buildOverlayNativeLineSignature === 'function') {
              _lastAppliedOverlayNativeSignature = buildOverlayNativeLineSignature(nextActivePayload);
            }
            var remainingLines = Array.isArray(nextActivePayload.priceLines)
              ? nextActivePayload.priceLines
              : [];
            var hasRemainingOpenPositions = false;
            for (var ri = 0; ri < remainingLines.length; ri++) {
              if (remainingLines[ri] && typeof remainingLines[ri].id === 'string' && remainingLines[ri].id.indexOf('open-') === 0) {
                hasRemainingOpenPositions = true;
                break;
              }
            }
            if (isHorizontalScrollMotionActive()) {
              pendingHorizontalOverlayApply = true;
              deferHorizontalGestureDomWork();
            } else if (verticalPricePanGestureActive) {
              pendingVerticalOverlayApply = true;
              deferVerticalGestureDomWork();
            } else if (hasRemainingOpenPositions && typeof repositionTradeOverlayDomNodes === 'function') {
              repositionTradeOverlayDomNodes();
            } else if (typeof refreshOverlayDomLabels === 'function') {
              refreshOverlayDomLabels(nextActivePayload);
            }
            if (remainingLines.length === 0 && nextActivePayload && typeof nextActivePayload === 'object') {
              var remainingMarkers = Array.isArray(nextActivePayload.markers) ? nextActivePayload.markers : [];
              var remainingSegments = Array.isArray(nextActivePayload.tradeHistorySegments) ? nextActivePayload.tradeHistorySegments : [];
              if (remainingMarkers.length === 0 && remainingSegments.length === 0) {
                _lastAppliedOverlayNativeSignature = '';
                _appliedOverlayPayload = nextActivePayload;
              }
            }
          }
          return true;
        } catch (removeErr) {
          postError('removeClosedPositionOverlays', removeErr);
          return false;
        }
      }

      // Fallback/full-label sync. Never recreates matching native price lines
      // or re-fits scale, but may re-run DOM layout for structural changes.
      function updateOverlayTradeLabels(payload) {
        try {
          if (!isChartOverlayWriteContextCurrent(arguments[1])) return false;
          var nextPayload = payload && typeof payload === 'object'
            ? payload
            : { priceLines: [], markers: [], tradeHistorySegments: [] };
          nextPayload = preserveActiveTradeLineDragPayload(nextPayload);
          _overlayPayload = nextPayload;
          if (activeTradeLineDrag) {
            scheduleTradeLineDragDomRefresh();
            return;
          }
          if (isHorizontalScrollMotionActive()) {
            pendingHorizontalOverlayApply = true;
            deferHorizontalGestureDomWork();
            return;
          }
          if (verticalPricePanGestureActive) {
            pendingVerticalOverlayApply = true;
            deferVerticalGestureDomWork();
            return;
          }
          // Prefer DOM text update only when geometry already matches (including live-ask handle).
          var nextNativeSignature = buildOverlayNativeLineSignature(nextPayload);
          var labelPayloadHasLiveAsk = false;
          var labelPayloadLines = Array.isArray(nextPayload.priceLines) ? nextPayload.priceLines : [];
          for (var lblAskIdx = 0; lblAskIdx < labelPayloadLines.length; lblAskIdx += 1) {
            if (labelPayloadLines[lblAskIdx] && labelPayloadLines[lblAskIdx].id === 'live-ask') {
              labelPayloadHasLiveAsk = true;
              break;
            }
          }
          var labelLiveAskMatches = labelPayloadHasLiveAsk
            ? Boolean(_overlayLiveAskPriceLine)
            : !_overlayLiveAskPriceLine;
          if (
            nextNativeSignature === _lastAppliedOverlayNativeSignature &&
            _positionLinesArr.length === countOverlayNativePriceLines(nextPayload.priceLines) &&
            labelLiveAskMatches
          ) {
            _appliedOverlayPayload = nextPayload;
            refreshOverlayDomLabels(_appliedOverlayPayload);
            return;
          }
          // Geometry drifted (new trade race) -- full apply once.
          applyOverlayPayload(nextPayload);
        } catch (e) {
          postError('updateOverlayTradeLabels', e);
        }
      }

      function setPriceLines(lines) {
        try {
          setChartOverlays({
            priceLines: Array.isArray(lines) ? lines : [],
            markers: Array.isArray(_overlayPayload.markers) ? _overlayPayload.markers : [],
            tradeHistorySegments: Array.isArray(_overlayPayload.tradeHistorySegments)
              ? _overlayPayload.tradeHistorySegments
              : [],
          });
        } catch (e) { postError('setPriceLines', e); }
      }

      function updatePositionLines() {
        if (activeTradeLineDrag) {
          return;
        }
        applyOverlayPayload(_overlayPayload);
      }

      // -- Self-healing overlay resync ------------------------------
      // Every 4 seconds, re-apply the cached overlay payload. This
      // guarantees that even if a setChartOverlays call races with
      // initChart's requestAnimationFrame (series=null at call time),
      // the lines self-heal within a few seconds.
      function stopOverlayResync() {
        if (_overlayResyncTimer !== null) clearInterval(_overlayResyncTimer);
        _overlayResyncTimer = null;
      }

      function startOverlayResync() {
        if (!chartRuntimeActive || document.hidden || _overlayResyncTimer !== null) return;
        _overlayResyncTimer = setInterval(function() {
          if (!chartRuntimeActive || document.hidden) return;
          // Stranded-gesture watchdog. A dropped pointerup/pointercancel
          // (Android WebView can tear down a touch stream mid-gesture) leaves
          // the gesture flags that defer overlay DOM work set forever. Every
          // overlay apply -- quote ticks, the native 5s resync, Chart
          // Preferences toggles -- then early-returns, freezing open-trade
          // markers at stale pixel positions until they drift out of the
          // viewport and never come back. If deferral state is still active
          // long after both touch input and range-change activity stopped,
          // force one settle pass so markers always recover.
          var nowWatchdog = Date.now();
          var pointerIdleMs = lastRealPointerEventAt > 0
            ? nowWatchdog - lastRealPointerEventAt
            : nowWatchdog - lastOverlayGestureDeferralActivityAt;
          var hasStrandedLock =
            typeof isChartPointerLockStrandedHook === 'function'
              ? isChartPointerLockStrandedHook()
              : Boolean(
                  lastPostedChartTouchActive ||
                  chartTouchInteractionSuspendDepth > 0 ||
                  openPositionHoldAutoScaleActive
                );
          var touchLockStranded =
            !vertPanGlideActive &&
            hasStrandedLock &&
            pointerIdleMs > 3500;
          if (touchLockStranded && typeof resetChartTapGestureState === 'function') {
            resetChartTapGestureState();
          }
          var overlayDeferralStranded =
            !lastPostedChartTouchActive &&
            !activeTradeLineDrag &&
            (
              activeHorizontalScrollGesture ||
              horizontalScrollMotionActive ||
              verticalPricePanGestureActive ||
              chartScaleGestureActive ||
              pendingHorizontalOverlayApply ||
              pendingVerticalOverlayApply ||
              verticalGestureDomWorkPending ||
              visibleRangeIdlePendingAfterGesture
            ) &&
            Date.now() - lastOverlayGestureDeferralActivityAt > OVERLAY_GESTURE_DEFERRAL_STALL_MS;
          if (overlayDeferralStranded) {
            activeHorizontalScrollGesture = false;
            horizontalScrollMotionActive = false;
            activeHorizontalScrollGestureUntil = 0;
            verticalPricePanGestureActive = false;
            chartScaleGestureActive = false;
            verticalGestureDomWorkPending = false;
            visibleRangeIdlePendingAfterGesture = false;
            applyDeferredHorizontalOverlayPayload();
            applyDeferredVerticalOverlayPayload();
            if (series) {
              refreshOverlayDomLabels(_appliedOverlayPayload || _overlayPayload);
            }
          }
          if (
            !activeTradeLineDrag &&
            series &&
            _overlayPayload &&
            Array.isArray(_overlayPayload.priceLines)
          ) {
            // Only resync if the native line count on canvas does not match the payload,
            // live-ask handle presence drifted out of sync with the payload,
            // OR if any orphan DOM open/SL/TP trade node outlived its closed position.
            var watchdogHasLiveAsk = false;
            for (var waIdx = 0; waIdx < _overlayPayload.priceLines.length; waIdx += 1) {
              if (_overlayPayload.priceLines[waIdx] && _overlayPayload.priceLines[waIdx].id === 'live-ask') {
                watchdogHasLiveAsk = true;
                break;
              }
            }
            var watchdogAskDrifted = watchdogHasLiveAsk
              ? !_overlayLiveAskPriceLine
              : Boolean(_overlayLiveAskPriceLine);
            if (
              _positionLinesArr.length !== countOverlayNativePriceLines(_overlayPayload.priceLines) ||
              watchdogAskDrifted
            ) {
              applyOverlayPayload(_overlayPayload);
              if (_overlayPayload.priceLines.length > 0) {
                schedulePriceScaleHealthCheck('overlay_resync', true, 3);
                scheduleOverlayVisibleCandleScaleRecovery('overlay_resync');
              }
            } else if (typeof _overlayDomNodesByKey === 'object' && _overlayDomNodesByKey) {
              var expectedLineIds = Object.create(null);
              for (var ei = 0; ei < _overlayPayload.priceLines.length; ei++) {
                var eln = _overlayPayload.priceLines[ei];
                if (eln && eln.id) expectedLineIds[String(eln.id)] = true;
              }
              var hasOrphanTradeDom = false;
              for (var domKey in _overlayDomNodesByKey) {
                if (!Object.prototype.hasOwnProperty.call(_overlayDomNodesByKey, domKey)) continue;
                var tradeIdMatch = /^(?:line|box|cancel|label:anchored|label:float):((?:open|sl|tp|order-entry|order-stop-limit|order-sl|order-tp)-[^:]+|potential-stop-out)(?::connector)?$/.exec(domKey);
                if (tradeIdMatch && !expectedLineIds[tradeIdMatch[1]]) {
                  hasOrphanTradeDom = true;
                  break;
                }
              }
              if (hasOrphanTradeDom && typeof refreshOverlayDomLabels === 'function') {
                _appliedOverlayPayload = _overlayPayload;
                refreshOverlayDomLabels(_overlayPayload);
              }
            }
          }
        }, 4000);
      }
      function setChartConserveMemory(enabled) {
        try {
          var nextConserve = enabled === true;
          var changed = window.__rtx5ConserveChartMemory !== nextConserve;
          window.__rtx5ConserveChartMemory = nextConserve;
          if (nextConserve) {
            cachedChartContextSnapshots = Object.create(null);
            cachedChartContextLru = [];
            if (changed && chart && !_chartCollapsedForHiddenAndroid && chartRuntimeActive && !document.hidden) {
              var currentSize = resolveChartViewportSize(0, 0);
              if (currentSize.width > 32 && currentSize.height > 32) {
                var savedRange = getVisibleLogicalRangeSnapshot();
                chart.resize(currentSize.width, currentSize.height);
                if (
                  savedRange &&
                  isFinite(savedRange.from) &&
                  isFinite(savedRange.to) &&
                  savedRange.to > savedRange.from &&
                  chart.timeScale &&
                  typeof chart.timeScale().setVisibleLogicalRange === 'function'
                ) {
                  try {
                    chart.timeScale().setVisibleLogicalRange({
                      from: savedRange.from,
                      to: savedRange.to,
                    });
                  } catch (_conserveRangeErr) {}
                }
              }
            }
          }
        } catch (_conserveMemErr) {}
      }
      function trimChartMemoryForBackground(aggressive) {
        try {
          if (arguments.length > 1 && arguments[1] === true && typeof window !== 'undefined' && window) {
            window.__rtx5ConserveChartMemory = true;
          }
          if (typeof resetChartTapGestureState === 'function') {
            resetChartTapGestureState();
          }
          if (typeof hideTradeLineMagnifier === 'function') {
            hideTradeLineMagnifier();
          }
          if (typeof discardTradeLineMagnifier === 'function') {
            discardTradeLineMagnifier();
          } else if (typeof discardTradeLineMagnifierSources === 'function') {
            discardTradeLineMagnifierSources();
          }
          pendingChartDataReplacement = null;
          if (window._drawingManager) {
            if (Array.isArray(window._drawingManager._undoSnapshots) && window._drawingManager._undoSnapshots.length > 5) {
              window._drawingManager._undoSnapshots.splice(0, window._drawingManager._undoSnapshots.length - 5);
            }
            if (Array.isArray(window._drawingManager._redoSnapshots)) {
              window._drawingManager._redoSnapshots = [];
            }
          }
          var keepSig = appliedChartDataContextSig || lastInitDataContextSig || '';
          var liveOpenPositionIds = Object.create(null);
          var livePositionKeys = Object.create(null);
          var hasLiveOverlayPayload = false;
          if (_overlayPayload && typeof _overlayPayload === 'object' && Array.isArray(_overlayPayload.priceLines)) {
            hasLiveOverlayPayload = true;
            for (var liveIdx = 0; liveIdx < _overlayPayload.priceLines.length; liveIdx++) {
              var liveLine = _overlayPayload.priceLines[liveIdx];
              if (!liveLine || typeof liveLine.id !== 'string') continue;
              if (liveLine.id.indexOf('open-') === 0) {
                var liveRawId = liveLine.id.slice(5);
                if (liveRawId) liveOpenPositionIds[liveRawId] = true;
              }
              if (liveLine.positionControl && liveLine.positionControl.positionKey) {
                livePositionKeys[String(liveLine.positionControl.positionKey)] = true;
                if (liveLine.positionControl.positionId) {
                  liveOpenPositionIds[String(liveLine.positionControl.positionId)] = true;
                }
              }
            }
          }
          var isLivePositionKey = function(key) {
            if (!key) return false;
            var keyText = String(key);
            if (livePositionKeys[keyText]) return true;
            for (var liveIdKey in liveOpenPositionIds) {
              if (!Object.prototype.hasOwnProperty.call(liveOpenPositionIds, liveIdKey)) continue;
              if (!liveOpenPositionIds[liveIdKey]) continue;
              if (keyText.indexOf('"' + liveIdKey + '"') !== -1 || keyText.indexOf(':' + liveIdKey) !== -1) return true;
              if (keyText.indexOf('\\"' + liveIdKey + '\\"') !== -1) return true;
            }
            return false;
          };
          var pruneStalePendingMap = function(map) {
            for (var pendingKey in map) {
              if (!Object.prototype.hasOwnProperty.call(map, pendingKey)) continue;
              if (isLivePositionKey(pendingKey)) continue;
              if (!map[pendingKey] || aggressive === true) {
                delete map[pendingKey];
              }
            }
          };
          if (hasLiveOverlayPayload) {
            if (typeof positionControlPending === 'object' && positionControlPending) pruneStalePendingMap(positionControlPending);
            if (typeof positionControlModifyPending === 'object' && positionControlModifyPending) pruneStalePendingMap(positionControlModifyPending);
            if (typeof positionControlMutationPending === 'object' && positionControlMutationPending) pruneStalePendingMap(positionControlMutationPending);
          }
          if (typeof positionControlScopedStates === 'object' && positionControlScopedStates) {
            for (var posStateKey in positionControlScopedStates) {
              var posState = positionControlScopedStates[posStateKey];
              var posStateIsLive = false;
              if (posState) {
                if (posState.positionId && liveOpenPositionIds[String(posState.positionId || '')]) {
                  posStateIsLive = true;
                } else if (posState.positionKey && isLivePositionKey(posState.positionKey)) {
                  posStateIsLive = true;
                } else if (isLivePositionKey(posStateKey)) {
                  posStateIsLive = true;
                }
              }
              if (!posState || (keepSig && posState.dataContextSig !== keepSig) || (hasLiveOverlayPayload && !posStateIsLive)) {
                delete positionControlScopedStates[posStateKey];
              }
            }
          }
          // Active chart data is already held in lastRawSeriesData + LWC series;
          // release redundant context snapshot clones on background/memoryWarning,
          // while preserving the bounded LRU across normal foreground tab switches.
          if (aggressive === true) {
            cachedChartContextSnapshots = Object.create(null);
            cachedChartContextLru = [];
          }
          // Skip GPU canvas trim while document.hidden (RTX5-MOBILE-3V).
          var isDocumentHiddenForTrim = typeof document !== 'undefined' && !!document.hidden;
          if (aggressive === true && !chartRuntimeActive && !isDocumentHiddenForTrim) {
            if (typeof collapseHiddenAndroidChartCanvases === 'function') {
              collapseHiddenAndroidChartCanvases();
            }
            // Trim lastRawSeriesData to keep only last 1200 bars when off-screen,
            // resyncing LWC series, currentSeriesLength, and right-edge-relative
            // visible logical range in lockstep so returning never teleports into the past.
            if (
              Array.isArray(lastRawSeriesData) &&
              lastRawSeriesData.length > 1200 &&
              series &&
              typeof series.setData === 'function'
            ) {
              var previousLengthBeforeTrim = lastRawSeriesData.length;
              var visibleRangeBeforeTrim =
                (_chartCollapsedForHiddenAndroid && _collapsedVisibleLogicalRange)
                  ? _collapsedVisibleLogicalRange
                  : getVisibleLogicalRangeSnapshot();
              var trimmedRawSeries = lastRawSeriesData.slice(-1200);
              var trimmedMapped = mapForSeries(trimmedRawSeries, true);
              if (trimmedMapped.length > 0) {
                lastRawSeriesData = trimmedRawSeries;
                series.setData(trimmedMapped);
                currentSeriesLength = lastRawSeriesData.length;
                if (typeof syncVolumeSeriesPresentation === 'function') {
                  try { syncVolumeSeriesPresentation(true); } catch (_volTrimErr) {}
                }
                if (window._drawingManager && typeof window._drawingManager.refreshCrosshairData === 'function') {
                  try { window._drawingManager.refreshCrosshairData(); } catch (_trimCrosshairErr) {}
                }
                var droppedBarCount = previousLengthBeforeTrim - lastRawSeriesData.length;
                if (
                  visibleRangeBeforeTrim &&
                  droppedBarCount > 0 &&
                  chart &&
                  chart.timeScale &&
                  typeof chart.timeScale().setVisibleLogicalRange === 'function'
                ) {
                  var nextFrom = visibleRangeBeforeTrim.from - droppedBarCount;
                  var nextTo = visibleRangeBeforeTrim.to - droppedBarCount;
                  if (nextTo <= 0) {
                    var preservedSpan = Math.max(1, visibleRangeBeforeTrim.to - visibleRangeBeforeTrim.from);
                    nextFrom = 0;
                    nextTo = preservedSpan;
                  }
                  if (isFinite(nextFrom) && isFinite(nextTo) && nextTo > nextFrom) {
                    if (_chartCollapsedForHiddenAndroid) {
                      _collapsedVisibleLogicalRange = { from: nextFrom, to: nextTo };
                    } else {
                      try {
                        chart.timeScale().setVisibleLogicalRange({
                          from: nextFrom,
                          to: nextTo,
                        });
                      } catch (_trimRangeErr) {}
                    }
                  }
                }
              }
            }
            // Trim undo snapshots to max 2 when aggressively trimming
            if (window._drawingManager && Array.isArray(window._drawingManager._undoSnapshots)) {
              if (window._drawingManager._undoSnapshots.length > 2) {
                window._drawingManager._undoSnapshots.splice(0, window._drawingManager._undoSnapshots.length - 2);
              }
            }
            // Trim oversized overlay history so hidden Chromium V8 can free the
            // large old marker and segment copies instead of holding them all.
            var didTrimOverlayHistory = false;
            if (_overlayPayload && Array.isArray(_overlayPayload.markers) && _overlayPayload.markers.length > 200) {
              _overlayPayload.markers = _overlayPayload.markers.slice(-200);
              didTrimOverlayHistory = true;
            }
            if (_overlayPayload && Array.isArray(_overlayPayload.tradeHistorySegments) && _overlayPayload.tradeHistorySegments.length > 100) {
              _overlayPayload.tradeHistorySegments = _overlayPayload.tradeHistorySegments.slice(-100);
              didTrimOverlayHistory = true;
            }
            if (didTrimOverlayHistory) {
              _appliedOverlayPayload = _overlayPayload;
              _lastAppliedOverlayNativeSignature = '';
            }
          }
        } catch (_trimErr) {}
      }

      // Post WebView memory statistics for diagnostics
      window.postRtx5ChartWebViewMemoryStats = function () {
        try {
          var perfMem = window.performance && window.performance.memory ? window.performance.memory : null;
          var usedJSHeapSize = perfMem && typeof perfMem.usedJSHeapSize === 'number' ? perfMem.usedJSHeapSize : null;
          var totalJSHeapSize = perfMem && typeof perfMem.totalJSHeapSize === 'number' ? perfMem.totalJSHeapSize : null;
          var jsHeapSizeLimit = perfMem && typeof perfMem.jsHeapSizeLimit === 'number' ? perfMem.jsHeapSizeLimit : null;

          // Count canvas elements and sum their bitmap sizes
          var canvasCount = 0;
          var canvasBitmapBytes = 0;
          var canvases = document.getElementsByTagName('canvas');
          for (var i = 0; i < canvases.length; i++) {
            canvasCount++;
            canvasBitmapBytes += (canvases[i].width || 0) * (canvases[i].height || 0) * 4;
          }

          var rawCandlesCount = Array.isArray(lastRawSeriesData) ? lastRawSeriesData.length : 0;
          var snapshotCacheCount = Array.isArray(cachedChartContextLru) ? cachedChartContextLru.length : 0;
          var domNodeCount = document.getElementsByTagName('*').length;
          var drawingCount = (window._drawingManager && Array.isArray(window._drawingManager._records)) ? window._drawingManager._records.length : 0;
          var undoSnapshotCount = (window._drawingManager && Array.isArray(window._drawingManager._undoSnapshots)) ? window._drawingManager._undoSnapshots.length : 0;
          var dpr =
            typeof window.__rtx5RealDpr === 'number' && isFinite(window.__rtx5RealDpr) && window.__rtx5RealDpr > 0
              ? window.__rtx5RealDpr
              : (typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : null);

          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'WEBVIEW_MEMORY_STATS',
            sampledAtMs: Date.now(),
            usedJSHeapSize: usedJSHeapSize,
            totalJSHeapSize: totalJSHeapSize,
            jsHeapSizeLimit: jsHeapSizeLimit,
            canvasCount: canvasCount,
            canvasBitmapBytes: canvasBitmapBytes,
            rawCandlesCount: rawCandlesCount,
            snapshotCacheCount: snapshotCacheCount,
            domNodeCount: domNodeCount,
            drawingCount: drawingCount,
            undoSnapshotCount: undoSnapshotCount,
            dpr: dpr,
          }));
        } catch (_e) {}
      };

      function cancelPendingChartAnimationFrames() {
        if (typeof cancelAnimationFrame !== 'function') return;
        if (overlayRefreshRaf) { cancelAnimationFrame(overlayRefreshRaf); overlayRefreshRaf = 0; }
        if (marketPriceScaleDomRefreshRaf) { cancelAnimationFrame(marketPriceScaleDomRefreshRaf); marketPriceScaleDomRefreshRaf = 0; }
        if (overlayPriceScaleLockRaf) { cancelAnimationFrame(overlayPriceScaleLockRaf); overlayPriceScaleLockRaf = 0; }
        if (priceScaleHealthRaf) { cancelAnimationFrame(priceScaleHealthRaf); priceScaleHealthRaf = 0; }
        if (rightPriceScaleLayoutRecoveryRaf) { cancelAnimationFrame(rightPriceScaleLayoutRecoveryRaf); rightPriceScaleLayoutRecoveryRaf = 0; }
        if (rightPriceScaleFallbackRaf) { cancelAnimationFrame(rightPriceScaleFallbackRaf); rightPriceScaleFallbackRaf = 0; }
        if (activeScrollPriceScaleRaf) { cancelAnimationFrame(activeScrollPriceScaleRaf); activeScrollPriceScaleRaf = 0; }
        if (tradeOverlayRepositionRaf) { cancelAnimationFrame(tradeOverlayRepositionRaf); tradeOverlayRepositionRaf = 0; }
        if (movingVerticalGridRaf) { cancelAnimationFrame(movingVerticalGridRaf); movingVerticalGridRaf = 0; }
        if (periodSeparatorsRaf) { cancelAnimationFrame(periodSeparatorsRaf); periodSeparatorsRaf = 0; }
        if (chartAxisDividerRaf) { cancelAnimationFrame(chartAxisDividerRaf); chartAxisDividerRaf = 0; }
        if (freshSeriesVerticalCenterRaf) { cancelAnimationFrame(freshSeriesVerticalCenterRaf); freshSeriesVerticalCenterRaf = 0; }
        if (overlayVisibleCandleScaleRecoveryRaf) { cancelAnimationFrame(overlayVisibleCandleScaleRecoveryRaf); overlayVisibleCandleScaleRecoveryRaf = 0; }
        if (chartReadyPriceScaleRetryRaf) { cancelAnimationFrame(chartReadyPriceScaleRetryRaf); chartReadyPriceScaleRetryRaf = 0; }
        if (vertPanFlushRaf) { cancelAnimationFrame(vertPanFlushRaf); vertPanFlushRaf = 0; }
        if (_pendingInitRaf !== null) { cancelAnimationFrame(_pendingInitRaf); _pendingInitRaf = null; }
      }

      function syncChartRuntimeTimers() {
        stopOverlayResync();
        stopCandleCountdownTicker();
        if (!chartRuntimeActive || document.hidden) {
          cancelPendingChartAnimationFrames();
          if (typeof resetChartTapGestureState === 'function') {
            resetChartTapGestureState();
          }
          return;
        }
        startOverlayResync();
        scheduleNextCandleCountdownTick();
        if (pendingTick) {
          schedulePendingTickFlush();
        }
      }

      function collapseHiddenAndroidChartCanvases() {
        // Keep full-size canvases on non-conserving Android devices to avoid
        // repeated GLES texture deletion cycles on mobile GPU drivers (RTX5-MOBILE-Z).
        if (isAndroidWebView && window.__rtx5ConserveChartMemory !== true) {
          return;
        }
        if ((chartRuntimeActive && !document.hidden) || !chart || _chartCollapsedForHiddenAndroid) {
          return;
        }
        try {
          var currentSize = resolveChartViewportSize(0, 0);
          if (currentSize.width > 32 && currentSize.height > 32) {
            _collapsedChartWidth = currentSize.width;
            _collapsedChartHeight = currentSize.height;
          }
          _collapsedVisibleLogicalRange = getVisibleLogicalRangeSnapshot();
          _chartCollapsedForHiddenAndroid = true;
          chart.resize(1, 1);
          lastAppliedChartWidth = 1;
          lastAppliedChartHeight = 1;
          lastAppliedChartDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
        } catch (_collapseErr) {
          _chartCollapsedForHiddenAndroid = false;
        }
      }

      function restoreHiddenAndroidChartCanvases() {
        if (!chart) {
          _chartCollapsedForHiddenAndroid = false;
          _collapsedVisibleLogicalRange = null;
          return;
        }
        var wasCollapsed = _chartCollapsedForHiddenAndroid;
        var needsRestore = wasCollapsed || _pendingResizeOnResume;
        if (!needsRestore) {
          return;
        }
        _chartCollapsedForHiddenAndroid = false;
        _pendingResizeOnResume = false;
        var savedRange = _collapsedVisibleLogicalRange;
        _collapsedVisibleLogicalRange = null;
        try {
          var liveSize = resolveChartViewportSize(0, 0);
          var w = liveSize.width > 32 ? liveSize.width : _collapsedChartWidth;
          var h = liveSize.height > 32 ? liveSize.height : _collapsedChartHeight;
          if (w > 32 && h > 32) {
            var restoreAppliedDpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && isFinite(window.devicePixelRatio)) ? window.devicePixelRatio : 1;
            if (typeof lastAppliedChartWidth === 'undefined' || lastAppliedChartWidth !== w || lastAppliedChartHeight !== h || lastAppliedChartDpr !== restoreAppliedDpr) {
              chart.resize(w, h);
              lastAppliedChartWidth = w;
              lastAppliedChartHeight = h;
              lastAppliedChartDpr = restoreAppliedDpr;
            }
            if (
              wasCollapsed &&
              savedRange &&
              isFinite(savedRange.from) &&
              isFinite(savedRange.to) &&
              savedRange.to > savedRange.from &&
              chart.timeScale &&
              typeof chart.timeScale().setVisibleLogicalRange === 'function'
            ) {
              try {
                chart.timeScale().setVisibleLogicalRange({
                  from: savedRange.from,
                  to: savedRange.to,
                });
              } catch (_restoreRangeErr) {}
            }
            if (isManualVerticalPanRangeLocked()) {
              applyManualVerticalPanLockedRange();
            }
            updateChartPaneBackgroundLayer();
            renderFallbackRightPriceScaleLabels();
            refreshMarketPriceScaleDom();
            syncVolumeSeriesPresentation();
            schedulePeriodSeparatorsUpdate();
            schedulePriceScaleHealthCheck('resume_restore', false);
            scheduleRightPriceScaleLayoutRecovery('resume_restore', 4);
            refreshOverlayDomLabels(_overlayPayload);
            if (typeof lastPostedChartGeometrySig === 'string') {
              lastPostedChartGeometrySig = '';
            }
            postChartGeometry();
          }
        } catch (_restoreErr) {}
      }

      function setChartRuntimeActive(active) {
        var nextActive = active === true;
        if (chartRuntimeActive === nextActive) return;
        chartRuntimeActive = nextActive;
        if (nextActive) {
          if (typeof restoreHiddenAndroidChartCanvases === 'function') {
            restoreHiddenAndroidChartCanvases();
          }
        }
        syncChartRuntimeTimers();
        // Flush a tick deferred while this chart was retained behind another
        // tab. No canvas collapse happens here on foreground tab switches:
        // collapse stays reserved for true background trims, so the intact
        // canvas can paint the latest tick on the very first frame back.
        if (
          nextActive &&
          typeof schedulePendingTickFlush === 'function' &&
          typeof pendingTick !== 'undefined' &&
          pendingTick &&
          typeof document !== 'undefined' &&
          !document.hidden
        ) {
          schedulePendingTickFlush();
        }
      }
      document.addEventListener('visibilitychange', function() {
        syncChartRuntimeTimers();
        if (document.hidden) {
          if (!_backgroundHiddenTrimDone) {
            _backgroundHiddenTrimDone = true;
            if (typeof trimChartMemoryForBackground === 'function') {
              trimChartMemoryForBackground(true);
            }
          }
        } else {
          _backgroundHiddenTrimDone = false;
          if (chartRuntimeActive && typeof restoreHiddenAndroidChartCanvases === 'function') {
            restoreHiddenAndroidChartCanvases();
          }
        }
      });
      window.addEventListener('pagehide', function() {
        if (!_backgroundHiddenTrimDone) {
          _backgroundHiddenTrimDone = true;
          if (typeof trimChartMemoryForBackground === 'function') {
            trimChartMemoryForBackground(true);
          }
        }
      });

      var _preReplayCandleCountdownActive = null;
      var _preReplayCandleCountdownLiveDataActive = null;

      function setReplayModeActive(enabled) {
        var nextActive = enabled === true;
        if (nextActive && !replayModeActive) {
          _preReplayCandleCountdownActive = candleCountdownActive;
          _preReplayCandleCountdownLiveDataActive = candleCountdownLiveDataActive;
        }
        replayModeActive = nextActive;
        if (replayModeActive) {
          candleCountdownActive = false;
          candleCountdownLiveDataActive = false;
        } else if (_preReplayCandleCountdownActive !== null) {
          candleCountdownActive = _preReplayCandleCountdownActive;
          candleCountdownLiveDataActive = _preReplayCandleCountdownLiveDataActive === true;
          _preReplayCandleCountdownActive = null;
          _preReplayCandleCountdownLiveDataActive = null;
          if (typeof scheduleNextCandleCountdownTick === 'function') {
            scheduleNextCandleCountdownTick();
          }
        }
      }

      function setReplayCutPickMode(enabled) {
        replayCutPickMode = enabled === true;
      }

      var _lastReplaySeparatorSyncMs = 0;

      function queryReplayTimeAtX(x, requestId, commit) {
        try {
          var timeSec = resolveChartTimeAtCoordinate(x);
          var container = (typeof getChartEl === 'function' ? getChartEl() : document.getElementById('chart')) || document.getElementById('chart-container');
          var plotWidth = container ? container.clientWidth : window.innerWidth || 0;
          var plotHeight = container ? container.clientHeight : window.innerHeight || 0;
          if (commit === true && typeof timeSec === 'number' && isFinite(timeSec) && timeSec > 0) {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'REPLAY_START_BAR_SELECTED',
              dataContextSig: lastInitDataContextSig || '',
              x: x,
              y: 0,
              time: Math.floor(timeSec),
            }));
            return;
          }
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'REPLAY_CUT_TIME_AT_X',
            dataContextSig: lastInitDataContextSig || '',
            x: x,
            time: timeSec,
            requestId: requestId || 0,
            plotWidth: plotWidth,
            plotHeight: plotHeight,
          }));
        } catch (_e) {}
      }

      function requestChartVisibleRange() {
        try {
          if (!chart || !chart.timeScale) return;
          var range = chart.timeScale().getVisibleRange();
          if (range && typeof range.from === 'number' && typeof range.to === 'number') {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'CHART_VISIBLE_RANGE_SNAPSHOT',
              from: Math.floor(range.from),
              to: Math.floor(range.to),
            }));
          }
        } catch (_e) {}
      }

      function restoreChartVisibleRange(fromSec, toSec) {
        try {
          if (!chart || !chart.timeScale) return;
          if (typeof fromSec === 'number' && typeof toSec === 'number' && isFinite(fromSec) && isFinite(toSec) && toSec > fromSec) {
            chart.timeScale().setVisibleRange({ from: Math.floor(fromSec), to: Math.floor(toSec) });
          }
        } catch (_e) {}
      }

      function updateReplayBatch(batch) {
        if (!series || !batch || !Array.isArray(batch.candles) || batch.candles.length === 0) return;
        try {
          var previousSeriesLength = currentSeriesLength;
          var previousVisibleRange = getVisibleLogicalRangeSnapshot();
          var shouldFollowEdge = shouldFollowLiveRightEdge(previousVisibleRange, previousSeriesLength);
          if (!shouldFollowEdge && chart && chart.timeScale && typeof chart.timeScale().scrollPosition === 'function') {
            var scrollPos = chart.timeScale().scrollPosition();
            if (
              typeof scrollPos === 'number' &&
              isFinite(scrollPos) &&
              scrollPos >= -4 &&
              !isHorizontalScrollMotionActive() &&
              Date.now() > activeHorizontalScrollGestureUntil
            ) {
              shouldFollowEdge = true;
            }
          }

          var appendedAnyBar = false;
          var appliedAny = false;
          var lastNormalized = null;
          var isLineLike = seriesType === 'line' || seriesType === 'area';
          var hasVolume = Boolean(volumeSeries && shouldUseVolumeSeries());

          for (var i = 0; i < batch.candles.length; i++) {
            var raw = batch.candles[i];
            if (!raw || typeof raw.time !== 'number') continue;
            if (raw.time < lastBarTime) continue;

            var normalized = upsertRawSeriesDatum(raw);
            if (!normalized) continue;

            var isNew = currentSeriesLength === 0 || normalized.time > lastBarTime;
            if (isNew) {
              appendedAnyBar = true;
            }

            var barPoint = isLineLike
              ? {
                  time: normalized.time,
                  value: typeof normalized.value === 'number' ? normalized.value : normalized.close,
                }
              : {
                  time: normalized.time,
                  open: normalized.open,
                  high: normalized.high,
                  low: normalized.low,
                  close: normalized.close,
                };

            series.update(barPoint);
            if (hasVolume) {
              try { volumeSeries.update(makeVolumeBarPoint(normalized)); } catch (_volBatchErr) {}
            }
            if (normalized.time >= lastBarTime) {
              lastBarTime = normalized.time;
            }
            currentSeriesLength = lastRawSeriesData.length;
            lastNormalized = normalized;
            appliedAny = true;
          }

          if (!appliedAny || !lastNormalized) {
            // Even if no candle bar changed in this replay tick, still apply overlay updates
            // so SL/TP hits and closed-position vanishes are never dropped silently.
            if (batch.overlayPayload && typeof setChartOverlays === 'function') {
              setChartOverlays(batch.overlayPayload, batch.dataContextSig || lastInitDataContextSig || '');
            } else if (
              Array.isArray(batch.overlayPatches) &&
              batch.overlayPatches.length > 0 &&
              typeof updateOverlayTradeLabelValues === 'function'
            ) {
              updateOverlayTradeLabelValues(batch.overlayPatches, batch.dataContextSig || lastInitDataContextSig || '');
            }
            return;
          }

          _liveBar = {
            time: lastNormalized.time,
            open: lastNormalized.open,
            high: lastNormalized.high,
            low: lastNormalized.low,
            close: lastNormalized.close,
            volume: lastNormalized.volume,
            tickVolume: lastNormalized.tickVolume,
            realVolume: lastNormalized.realVolume,
            closed: lastNormalized.closed,
          };
          _liveBarHasObservedRealtimeUpdate = true;
          candleCountdownActive = false;
          candleCountdownLiveDataActive = false;
          frozenCandleCountdownRemainingSeconds = null;

          var priceVal =
            typeof batch.livePrice === 'number' && isFinite(batch.livePrice) && batch.livePrice > 0
              ? batch.livePrice
              : (isLineLike
                ? Number(typeof lastNormalized.value === 'number' ? lastNormalized.value : lastNormalized.close)
                : Number(lastNormalized.close));
          if (isFinite(priceVal) && priceVal > 0) {
            lastLivePrice = priceVal;
            lastBidPrice = priceVal;
          }
          if (typeof batch.liveAsk === 'number' && isFinite(batch.liveAsk) && batch.liveAsk > 0) {
            lastAskPrice = batch.liveAsk;
            if (_overlayLiveAskPriceLine) {
              _overlayLiveAskPrice = batch.liveAsk;
              try {
                _overlayLiveAskPriceLine.applyOptions({ price: batch.liveAsk });
              } catch (_replayAskLineErr) {}
            }
          }

          if (batch.showLivePriceLine === true && isFinite(priceVal) && priceVal > 0) {
            setLivePriceLine(priceVal);
          }

          if (seriesType === 'area') {
            refreshAreaSeriesDirection(false);
          }

          if (appendedAnyBar && shouldFollowEdge) {
            followLiveRightEdge(previousVisibleRange, currentSeriesLength);
          }

          var nowMs = Date.now();
          if (nowMs - _lastReplaySeparatorSyncMs >= 250) {
            _lastReplaySeparatorSyncMs = nowMs;
            if (!isHorizontalScrollMotionActive() && !chartScaleGestureActive && !verticalPricePanGestureActive) {
              schedulePeriodSeparatorsUpdate();
            }
          }

          scheduleMarketPriceScaleDomOnly();
          refreshBidPriceLineColor();
          refreshDirectionPriceLine();

          if (batch.overlayPayload && typeof setChartOverlays === 'function') {
            setChartOverlays(batch.overlayPayload, batch.dataContextSig || lastInitDataContextSig || '');
          } else if (
            Array.isArray(batch.overlayPatches) &&
            batch.overlayPatches.length > 0 &&
            typeof updateOverlayTradeLabelValues === 'function'
          ) {
            updateOverlayTradeLabelValues(batch.overlayPatches, batch.dataContextSig || lastInitDataContextSig || '');
          }

          var hasOverlays = Boolean(
            _overlayPayload && (
              (_overlayPayload.priceLines && _overlayPayload.priceLines.length > 0) ||
              (_overlayPayload.tradeHistorySegments && _overlayPayload.tradeHistorySegments.length > 0) ||
              (_overlayPayload.markers && _overlayPayload.markers.length > 0)
            )
          );
          if (hasOverlays) {
            if (typeof requestTradeHistoryCanvasRedraw === 'function') {
              requestTradeHistoryCanvasRedraw();
            }
            if (typeof repositionTradeOverlayDomNodes === 'function') {
              repositionTradeOverlayDomNodes();
            }
          }
        } catch (_replayBatchErr) {}
      }

      function updateReplayTick(update) {
        if (!update || !update.candle || typeof update.candle.time !== 'number') return;
        updateReplayBatch({
          candles: [update.candle],
          dataContextSig: update.dataContextSig,
          livePrice: update.livePrice,
          liveAsk: update.liveAsk,
          showLivePriceLine: update.showLivePriceLine,
        });
      }

      window.initChart = initChart;
      window.setReplayModeActive = setReplayModeActive;
      window.setReplayCutPickMode = setReplayCutPickMode;
      window.queryReplayTimeAtX = queryReplayTimeAtX;
      window.requestChartVisibleRange = requestChartVisibleRange;
      window.restoreChartVisibleRange = restoreChartVisibleRange;
      window.updateReplayBatch = updateReplayBatch;
      window.updateReplayTick = updateReplayTick;
      window.setChartRuntimeActive = setChartRuntimeActive;
      window.setChartConserveMemory = setChartConserveMemory;
      window.collapseHiddenAndroidChartCanvases = collapseHiddenAndroidChartCanvases;
      window.restoreHiddenAndroidChartCanvases = restoreHiddenAndroidChartCanvases;
      window.ensureDrawingToolsManagerInitialized = ensureDrawingToolsManagerInitialized;
      window.trimChartMemoryForBackground = trimChartMemoryForBackground;
      window.applyChartVisualTheme = applyChartVisualTheme;
      window.__rtx5SetAreaDirectionOverride = setAreaDirectionOverride;
      window.refreshAreaSeriesDirection = refreshAreaSeriesDirection;
      window.updateChartData = updateChartData;
      window.activateCachedChartContext = activateCachedChartContext;
      window.cacheChartContextSnapshot = cacheChartContextSnapshot;
      window.updateTick = updateTick;
      window.updateLiveTick = updateLiveTick;
      window.setDisplayDecimals = setDisplayDecimals;
      window.setPeriodSeparators = setPeriodSeparators;
      window.setLivePriceLine = setLivePriceLine;
      window.setLivePriceLineForContext = setLivePriceLineForContext;
      window.setBidPriceLine = setBidPriceLine;
      window.setAskPriceLine = setAskPriceLine;
      window.setMarketPriceLines = setMarketPriceLines;
      window.setCandleCountdownTimeframe = setCandleCountdownTimeframe;
      window.setCandleCountdownActive = setCandleCountdownActive;
      window.setCandleCountdownLiveDataActive = setCandleCountdownLiveDataActive;
      window.setVolumePaneVisible = setVolumePaneVisible;
      window.setChartVolumeConfig = setChartVolumeConfig;
      window.__rtx5GetRawSeriesCandleByTime = getRawSeriesCandleByTime;
      window.__rtx5IsHorizontalScrollMotionActive = isHorizontalScrollMotionActive;
      window.setChartWindowSplitMode = setChartWindowSplitMode;
      window.setLastPriceLineVisible = setLastPriceLineVisible;
      window.setDrawingTool = setDrawingTool;
      window.clearDrawings = clearDrawings;
      window.undoDrawingAction = undoDrawingAction;
      window.redoDrawingAction = redoDrawingAction;
      window.setSerializedDrawings = setSerializedDrawings;
      window.publishSerializedDrawings = publishSerializedDrawings;
      window.applyDrawingTextEdit = applyDrawingTextEdit;
      window.cancelDrawingTextEdit = cancelDrawingTextEdit;
      window.setDrawingsLocked = setDrawingsLocked;
      window.setDrawingsHidden = setDrawingsHidden;
      window.updateDrawingById = updateDrawingById;
      window.updateSelectedDrawing = updateSelectedDrawing;
      window.duplicateSelectedDrawing = duplicateSelectedDrawing;
      window.removeSelectedDrawing = removeSelectedDrawing;
      window.clearDrawingSelection = clearDrawingSelection;
      window.setSelectedDrawingLocked = setSelectedDrawingLocked;
      window.setSelectedDrawingHidden = setSelectedDrawingHidden;
      window.unlockAllDrawings = unlockAllDrawings;
      window.setShowObjectDescriptions = setShowObjectDescriptions;
      window.setStayInDrawingMode = setStayInDrawingMode;
      window.setDrawingMagnetMode = setDrawingMagnetMode;
      window.setVerticalScrollingLocked = setVerticalScrollingLocked;
      window.setChartAutoScaleEnabled = setChartAutoScaleEnabled;
      window.zoomChart = zoomChart;
      window.setChartOverlays = setChartOverlays;
      window.removeClosedPositionOverlays = removeClosedPositionOverlays;
      window.revertOverlayPositionStopDragLine = revertOverlayPositionStopDragLine;
      window.updateOverlayTradeLabelValues = updateOverlayTradeLabelValues;
      window.updateOverlayTradeLabels = updateOverlayTradeLabels;
      window.setPriceLines = setPriceLines;
      window.updatePositionLines = updatePositionLines;
      window.resizeChartViewport = resizeChartViewport;
      window.recoverChartSurface = recoverChartSurface;

      postReady();
    </script>
</body>
</html>
`;
}

/**
 * Releases the lazily populated `CH_HTML` compatibility cache so Hermes can
 * reclaim the string after backgrounding or OS memory warnings.
 */
export function releaseCachedChartWebViewHtml(): void {
  cachedChartWebViewHtml = null;
}

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'background') {
    cachedChartWebViewHtml = null;
  }
});

/**
 * Backwards-compatible lazy getter for the full chart WebView HTML.
 * Constructs the HTML on first read instead of pinning an extra ~1.5 MB copy
 * eagerly at module evaluation time.
 */
export declare const CH_HTML: string;

const chartWebViewHtmlExports =
  typeof module !== 'undefined' && module && module.exports
    ? module.exports
    : typeof exports !== 'undefined' && exports
      ? exports
      : null;

if (chartWebViewHtmlExports) {
  Object.defineProperty(chartWebViewHtmlExports, 'CH_HTML', {
    enumerable: true,
    configurable: true,
    get(): string {
      if (cachedChartWebViewHtml === null) {
        cachedChartWebViewHtml = buildChartWebViewHtml();
      }
      return cachedChartWebViewHtml;
    },
  });
}
