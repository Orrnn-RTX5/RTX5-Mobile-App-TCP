// =============================================================================
// FILE: liveChartPreviewViewportScript.ts
//
// Decides which candles a live chart preview window shows at first and keeps the view at the live
// (newest) edge. It follows the same rules as the main chart, so a split chart window shows about
// the same number of candles, with the same candle width, as the full Chart screen.
//
// The live chart preview (LiveChartPreview.native.tsx) is a second, smaller chart that runs in its
// own WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// The Chart screen uses it for the extra chart windows when the screen is split into several
// panes. Keeping this logic in its own file keeps the large main chart WebView code from growing.
//
// The file has two parts:
// 1. resolveLiveChartPreviewRecentViewport, normal TypeScript: the same math as the script, so
//    tests can check the numbers without a WebView.
// 2. LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT, a script in a text string. The preview component pastes
//    it into its HTML page, so it shares the page's globals (chart, chartHost,
//    window._lastChartData, window._chartType, ...).
//
// The rules: the number of candles shown depends on the chart width (about 8 px per candle for
// candles and bars, 42 to 88 candles; about 0.65 px per point for Area charts, 120 to 500 points),
// never more than the candles loaded. The newest candle sits at the right with a small empty gap
// after it. The user cannot scroll further right than that gap.
//
// Map of the script (part 2), in order:
// - State: the chart the range listener is bound to, a flag that stops the clamp from reacting to
//   its own change, the last count sent to the app, and the wanted Area width.
// - publishPreviewVisibleCandleCount: counts the candles on screen and posts the message
//   PREVIEW_VISIBLE_CANDLES (count, data context key, generation) to the app, only when the count
//   changed. The app passes it on (onVisibleCandleCountChange).
// - getPreviewChartViewportWidth: the chart box width (or the window width).
// - getPreviewRecentVisibleBars, resolvePreviewDefaultBarSpacing, getPreviewBoundedLiveRightEdge:
//   the rules above: how many candles, how wide each one is, and where the right edge is.
// - applyPreviewRecentViewport: applies the candle width and shows the newest candles (falls back
//   to "fit all" when the library cannot set a range), then reports the count. The page calls it
//   after loading candles.
// - clampPreviewVisibleLogicalRangeToLiveEdge: if the user scrolls past the live edge, moves the
//   view back so the newest candle stays at the right gap; keeps the zoom.
// - getPreviewVisibleLogicalRangeSnapshot: the current visible range, or nothing.
// - shouldExpandPreviewAreaAfterPrepend: when older history is added to an Area chart that still
//   shows the default number of recent points at the live edge, says the view should grow to the
//   new default instead of keeping the old range.
// - restorePreviewPrependedHistoryViewport: when older candles are added in front, shifts the
//   visible range by the number of added candles so the user keeps looking at the same candles.
// - bindPreviewVisibleLogicalRangeClamp: listens to time-axis scrolling once per chart: clamps at
//   the live edge, otherwise reports the visible candle count.
// - resetPreviewViewportBridgeState: clears this state; the page calls it before building a chart.
// =============================================================================

// Chart size rules shared with the main chart (candles per screen, candle width, right gap).
import {
  CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
  CHART_AREA_VISIBLE_BAR_MAX,
  CHART_AREA_VISIBLE_BAR_MIN,
  CHART_AREA_VISIBLE_BAR_TARGET_PX,
  CHART_DEFAULT_RESET_BAR_SPACING_MAX,
  CHART_DEFAULT_RESET_BAR_SPACING_MIN,
  CHART_DEFAULT_TIME_SCALE_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET,
  CHART_DEFAULT_VISIBLE_BAR_MAX,
  CHART_DEFAULT_VISIBLE_BAR_MIN,
  CHART_DEFAULT_VISIBLE_BAR_TARGET_PX,
  CHART_TIME_SCALE_FIX_LEFT_EDGE,
  CHART_TIME_SCALE_FIX_RIGHT_EDGE,
} from '../ChartScreen.constants';

/**
 * The first view of a preview window, as worked out by the function below. Readonly means the
 * values cannot be changed after they are made.
 */
export type LiveChartPreviewRecentViewport = Readonly<{
  // Width of one candle in pixels.
  barSpacing: number;

  // Left edge of the view as a candle number (logical index; 0 is the oldest candle).
  from: number;

  // Right edge of the view: just after the newest candle plus the empty gap.
  rightEdge: number;

  // Same as the right edge.
  to: number;

  // How many candles fit on the screen.
  visibleBars: number;
}>;

/**
 * Works out the first view of a preview window: how many candles to show, how wide each candle is,
 * and where the view starts and ends. Same math as the script below; tests use this copy. Returns
 * null when there are no candles.
 */
export function resolveLiveChartPreviewRecentViewport(input: Readonly<{
  // Area charts only: how many points the user wants to see (optional).
  areaVisibleBarTarget?: number;

  // Chart type, for example "candles", "bars", "line" or "area".
  chartType?: string;

  // Number of candles loaded.
  dataLength: number;

  // Chart width in pixels.
  viewportWidth: number;
}>): LiveChartPreviewRecentViewport | null {
  // Number of candles as a whole number, never negative.
  const dataLength = Number.isFinite(input.dataLength)
    ? Math.max(0, Math.round(input.dataLength))
    : 0;

  // No candles loaded yet: there is nothing to show.
  if (dataLength <= 0) return null;

  // Chart width; a bad value counts as 0 (unknown width).
  const viewportWidth = Number.isFinite(input.viewportWidth)
    ? Math.max(0, input.viewportWidth)
    : 0;

  // The wanted number of Area points, or the Area maximum when none is given.
  const requestedAreaVisibleBars = Number.isFinite(input.areaVisibleBarTarget)
    ? Math.round(input.areaVisibleBarTarget as number)
    : CHART_AREA_VISIBLE_BAR_MAX;

  // Most candles on screen: for Area the wanted number kept between the Area limits, otherwise the
  // normal maximum.
  const visibleBarMax = input.chartType === 'area'
    ? Math.min(
      CHART_AREA_VISIBLE_BAR_MAX,
      Math.max(CHART_AREA_VISIBLE_BAR_MIN, requestedAreaVisibleBars),
    )
    : CHART_DEFAULT_VISIBLE_BAR_MAX;

  // Fewest candles on screen for this chart type.
  const visibleBarMin = input.chartType === 'area'
    ? CHART_AREA_VISIBLE_BAR_MIN
    : CHART_DEFAULT_VISIBLE_BAR_MIN;

  // Wanted width of one candle (or Area point) in pixels.
  const visibleBarTargetPx = input.chartType === 'area'
    ? CHART_AREA_VISIBLE_BAR_TARGET_PX
    : CHART_DEFAULT_VISIBLE_BAR_TARGET_PX;

  // How many candles fit: the usable width divided by the wanted candle width, kept between the
  // minimum and maximum, and never more than the candles loaded. 28 px of the width are left out,
  // as on the main chart.
  const visibleBars = viewportWidth > 0
    ? Math.min(
      dataLength,
      Math.max(
        visibleBarMin,
        Math.min(
          visibleBarMax,
          Math.round(
            Math.max(
              viewportWidth - 28,
              visibleBarTargetPx,
            ) / visibleBarTargetPx,
          ),
        ),
      ),
    )

    // Width not known yet: show the maximum (or all candles when there are fewer).
    : Math.min(dataLength, visibleBarMax);

  // Width used for the candle width math (chart width minus the same 28 px).
  const usableWidth = viewportWidth > 0
    ? Math.max(
      viewportWidth - 28,
      input.chartType === 'area' ? CHART_AREA_VISIBLE_BAR_TARGET_PX : visibleBars,
    )
    : 0;

  // Candle width: usable width divided by the candle count, kept between the allowed limits. Falls
  // back to the default candle width when the width is unknown.
  const barSpacing = usableWidth > 0 && visibleBars > 0
    ? Math.min(
      CHART_DEFAULT_RESET_BAR_SPACING_MAX,
      Math.max(
        input.chartType === 'area'
          ? CHART_AREA_TIME_SCALE_MIN_BAR_SPACING
          : CHART_DEFAULT_RESET_BAR_SPACING_MIN,
        usableWidth / visibleBars,
      ),
    )
    : CHART_DEFAULT_TIME_SCALE_BAR_SPACING;

  // Right edge: half a candle after the newest one, plus the fixed empty gap on the right.
  const rightEdge = Math.max(0.5, dataLength - 0.5)
    + CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET;

  // Return the result as a frozen (read-only) object.
  return Object.freeze({
    barSpacing,

    // Left edge: the visible candle count before the right edge, but not before the first candle.
    from: Math.max(-0.5, rightEdge - visibleBars),
    rightEdge,
    to: rightEdge,
    visibleBars,
  });
}

// The script text (see the file header for its map). The chart constants placed into the text are
// filled in once, when the app loads this file.
/**
 * The auxiliary window keeps its own Lightweight Charts instance, but its
 * initial/live-edge time viewport must follow the same contract as the full
 * ChartScreen engine. Keeping this bridge isolated avoids growing the already
 * large ChartScreen WebView source.
 */
export const LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT = `
var previewViewportBoundChart = null;
var previewLiveEdgeClampActive = false;
var lastPublishedPreviewVisibleSignature = '';
window._areaVisibleBarTarget = ${CHART_AREA_VISIBLE_BAR_MAX};

function publishPreviewVisibleCandleCount(rangeOverride) {
  try {
    if (!window.ReactNativeWebView || typeof window.ReactNativeWebView.postMessage !== 'function') {
      return;
    }
    var dataLength = Array.isArray(window._lastChartData) ? window._lastChartData.length : 0;
    var count = 0;
    if (dataLength > 0) {
      var range = rangeOverride || getPreviewVisibleLogicalRangeSnapshot();
      if (
        range &&
        typeof range.from === 'number' &&
        isFinite(range.from) &&
        typeof range.to === 'number' &&
        isFinite(range.to)
      ) {
        var firstVisible = Math.max(0, Math.ceil(range.from - 0.5));
        var lastVisible = Math.min(dataLength - 1, Math.floor(range.to + 0.5));
        count = lastVisible >= firstVisible
          ? Math.min(dataLength, lastVisible - firstVisible + 1)
          : Math.min(dataLength, Math.max(1, Math.round(range.to - range.from)));
      } else {
        count = getPreviewRecentVisibleBars(dataLength);
      }
    }
    var contextKey = typeof window._previewDataContextKey === 'string' ? window._previewDataContextKey : '';
    var generation = Number(window._previewDataGeneration) || 0;
    if (!contextKey || !(generation > 0)) return;
    var signature = contextKey + ':' + generation + ':' + count;
    if (signature === lastPublishedPreviewVisibleSignature) return;
    lastPublishedPreviewVisibleSignature = signature;
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'PREVIEW_VISIBLE_CANDLES',
      count: count,
      dataContextKey: contextKey,
      dataGeneration: generation
    }));
  } catch (_error) {}
}

function getPreviewChartViewportWidth() {
  try {
    if (chartHost && typeof chartHost.clientWidth === 'number' && chartHost.clientWidth > 0) {
      return chartHost.clientWidth;
    }
  } catch (_error) {}
  return typeof window.innerWidth === 'number' && isFinite(window.innerWidth)
    ? window.innerWidth
    : 0;
}

function getPreviewRecentVisibleBars(length) {
  if (typeof length !== 'number' || !isFinite(length) || length <= 0) return 0;
  var isAreaSeries = window._chartType === 'area';
  var visibleBarMax = isAreaSeries
    ? Math.min(
        ${CHART_AREA_VISIBLE_BAR_MAX},
        Math.max(
          ${CHART_AREA_VISIBLE_BAR_MIN},
          Math.round(window._areaVisibleBarTarget || ${CHART_AREA_VISIBLE_BAR_MAX})
        )
      )
    : ${CHART_DEFAULT_VISIBLE_BAR_MAX};
  var visibleBarTargetPx = isAreaSeries
    ? ${CHART_AREA_VISIBLE_BAR_TARGET_PX}
    : ${CHART_DEFAULT_VISIBLE_BAR_TARGET_PX};
  var visibleBarMin = isAreaSeries
    ? ${CHART_AREA_VISIBLE_BAR_MIN}
    : ${CHART_DEFAULT_VISIBLE_BAR_MIN};
  var viewportWidth = getPreviewChartViewportWidth();
  if (!(viewportWidth > 0)) {
    return Math.min(Math.round(length), visibleBarMax);
  }
  var usableWidth = Math.max(
    viewportWidth - 28,
    visibleBarTargetPx
  );
  var targetVisibleBars = Math.round(
    usableWidth / visibleBarTargetPx
  );
  return Math.min(
    Math.round(length),
    Math.max(
      visibleBarMin,
      Math.min(visibleBarMax, targetVisibleBars)
    )
  );
}

function resolvePreviewDefaultBarSpacing(lengthOverride) {
  var visibleBars = getPreviewRecentVisibleBars(lengthOverride);
  var viewportWidth = getPreviewChartViewportWidth();
  if (!(viewportWidth > 0) || !(visibleBars > 0)) {
    return ${CHART_DEFAULT_TIME_SCALE_BAR_SPACING};
  }
  var usableWidth = Math.max(
    viewportWidth - 28,
    window._chartType === 'area' ? ${CHART_AREA_VISIBLE_BAR_TARGET_PX} : visibleBars
  );
  var minimumBarSpacing = window._chartType === 'area'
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

function getPreviewBoundedLiveRightEdge(lengthOverride) {
  var dataLength =
    typeof lengthOverride === 'number' && isFinite(lengthOverride) && lengthOverride > 0
      ? Math.round(lengthOverride)
      : (Array.isArray(window._lastChartData) ? window._lastChartData.length : 0);
  if (!(dataLength > 0)) return null;
  return Math.max(0.5, dataLength - 0.5) + ${CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET};
}

function applyPreviewRecentViewport(lengthOverride) {
  try {
    if (!chart || !chart.timeScale) return false;
    var dataLength =
      typeof lengthOverride === 'number' && isFinite(lengthOverride) && lengthOverride > 0
        ? Math.round(lengthOverride)
        : (Array.isArray(window._lastChartData) ? window._lastChartData.length : 0);
    if (!(dataLength > 0)) return false;
    var timeScale = chart.timeScale();
    if (typeof timeScale.applyOptions === 'function') {
      timeScale.applyOptions({
        rightOffset: ${CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET},
        barSpacing: resolvePreviewDefaultBarSpacing(dataLength),
        minBarSpacing: window._chartType === 'area'
          ? ${CHART_AREA_TIME_SCALE_MIN_BAR_SPACING}
          : ${CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING},
        fixLeftEdge: ${CHART_TIME_SCALE_FIX_LEFT_EDGE},
        fixRightEdge: ${CHART_TIME_SCALE_FIX_RIGHT_EDGE}
      });
    }
    if (typeof timeScale.setVisibleLogicalRange === 'function') {
      var visibleBars = getPreviewRecentVisibleBars(dataLength);
      var rightEdge = getPreviewBoundedLiveRightEdge(dataLength);
      if (rightEdge === null) return false;
      timeScale.setVisibleLogicalRange({
        from: Math.max(-0.5, rightEdge - visibleBars),
        to: rightEdge
      });
      publishPreviewVisibleCandleCount();
      return true;
    }
    if (typeof timeScale.fitContent === 'function') {
      timeScale.fitContent();
      if (typeof timeScale.scrollToRealTime === 'function') {
        timeScale.scrollToRealTime();
      }
      publishPreviewVisibleCandleCount();
      return true;
    }
  } catch (_error) {}
  return false;
}

function clampPreviewVisibleLogicalRangeToLiveEdge(range) {
  try {
    if (previewLiveEdgeClampActive || !chart || !chart.timeScale) return false;
    if (
      !range ||
      typeof range.from !== 'number' ||
      !isFinite(range.from) ||
      typeof range.to !== 'number' ||
      !isFinite(range.to)
    ) {
      return false;
    }
    var rightEdge = getPreviewBoundedLiveRightEdge();
    if (rightEdge === null || range.to <= rightEdge + 0.001) return false;
    var span = Math.max(1, range.to - range.from);
    previewLiveEdgeClampActive = true;
    chart.timeScale().setVisibleLogicalRange({
      from: rightEdge - span,
      to: rightEdge
    });
    setTimeout(function() { previewLiveEdgeClampActive = false; }, 0);
    return true;
  } catch (_error) {
    previewLiveEdgeClampActive = false;
    return false;
  }
}

function getPreviewVisibleLogicalRangeSnapshot() {
  try {
    if (!chart || !chart.timeScale) return null;
    var timeScale = chart.timeScale();
    if (typeof timeScale.getVisibleLogicalRange !== 'function') return null;
    var range = timeScale.getVisibleLogicalRange();
    if (
      !range ||
      typeof range.from !== 'number' ||
      !isFinite(range.from) ||
      typeof range.to !== 'number' ||
      !isFinite(range.to)
    ) {
      return null;
    }
    return { from: range.from, to: range.to };
  } catch (_error) {}
  return null;
}

function shouldExpandPreviewAreaAfterPrepend(previousData, nextData, previousRange) {
  try {
    if (
      window._chartType !== 'area' ||
      !previousRange ||
      !Array.isArray(previousData) ||
      !Array.isArray(nextData) ||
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
      !(nextFirst < previousFirst)
    ) {
      return false;
    }

    var previousRightEdge = getPreviewBoundedLiveRightEdge(previousData.length);
    if (previousRightEdge === null || previousRange.to < previousRightEdge - 1.25) {
      return false;
    }
    var previousDefaultVisibleBars = getPreviewRecentVisibleBars(previousData.length);
    var nextDefaultVisibleBars = getPreviewRecentVisibleBars(nextData.length);
    var previousSpan = previousRange.to - previousRange.from;
    var tolerance = Math.max(2, previousDefaultVisibleBars * 0.03);
    return (
      nextDefaultVisibleBars > previousDefaultVisibleBars &&
      Math.abs(previousSpan - previousDefaultVisibleBars) <= tolerance
    );
  } catch (_error) {}
  return false;
}

function restorePreviewPrependedHistoryViewport(previousData, nextData, previousRange) {
  try {
    if (
      !chart ||
      !chart.timeScale ||
      !previousRange ||
      !Array.isArray(previousData) ||
      !Array.isArray(nextData) ||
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
      !(nextFirst < previousFirst)
    ) {
      return false;
    }
    var shiftedBy = -1;
    for (var index = 0; index < nextData.length; index += 1) {
      if (nextData[index] && nextData[index].time === previousFirst) {
        shiftedBy = index;
        break;
      }
    }
    if (!(shiftedBy > 0) || typeof chart.timeScale().setVisibleLogicalRange !== 'function') {
      return false;
    }
    chart.timeScale().setVisibleLogicalRange({
      from: previousRange.from + shiftedBy,
      to: previousRange.to + shiftedBy
    });
    return true;
  } catch (_error) {}
  return false;
}

function bindPreviewVisibleLogicalRangeClamp() {
  try {
    if (!chart || previewViewportBoundChart === chart || !chart.timeScale) return;
    var timeScale = chart.timeScale();
    if (typeof timeScale.subscribeVisibleLogicalRangeChange !== 'function') return;
    previewViewportBoundChart = chart;
    timeScale.subscribeVisibleLogicalRangeChange(function(range) {
      if (!clampPreviewVisibleLogicalRangeToLiveEdge(range)) {
        publishPreviewVisibleCandleCount(range);
      }
    });
  } catch (_error) {}
}

function resetPreviewViewportBridgeState() {
  previewViewportBoundChart = null;
  previewLiveEdgeClampActive = false;
  lastPublishedPreviewVisibleSignature = '';
  window._areaVisibleBarTarget = ${CHART_AREA_VISIBLE_BAR_MAX};
}
`;
