// =============================================================================
// FILE: liveChartPreviewCountdownScript.ts
//
// Script for the live chart preview: shows the live price badge on the right price axis with a
// candle countdown under it (the time left until the current candle closes, for example "04:59" on
// M5). The badge sits at the height of the live price and uses the live price color.
//
// The live chart preview (LiveChartPreview.native.tsx) is a second, smaller chart that runs in its
// own WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// The Chart screen uses it for the extra chart windows when the screen is split into several
// panes. That component pastes this script, and the other preview scripts, into its HTML page. So
// the script shares the page's globals (chart, series, chartHost, ...).
//
// Why it works this way: the one-second countdown runs inside the WebView. The app only sends
// changes (symbol / timeframe, on / off, live price); React never redraws a chart once per second.
// Two "contexts" are tracked: the one the app asked for, and the one whose candles are painted.
// The badge is shown only when both match (same data context key and generation number), so a
// candle left over from the old symbol can never drive the countdown of a newly chosen pane.
//
// When it runs: the app calls setPreviewCandleCountdown (put on window by the page) when the
// timeframe, the live price or the on / off setting changes. The page calls
// setPreviewCountdownSeriesContext after it loads candles and updatePreviewCountdownSeriesTick
// after each live candle update.
//
// Main parts of the script, in order:
// - The shared price formatter (formatValueBasedPrice, pasted in from utils/backendPrice), the
//   fixed length in seconds of each timeframe, the badge sizes, and the state variables.
// - normalizePreviewCandleCountdownTimeframe: turns many timeframe spellings ("5m", "M5", "5",
//   "5MIN", "1MO", ...) into one name such as M5 or MN; unknown names give no countdown.
// - normalizePreviewCountdownBarTimeSeconds: reads a candle time as whole seconds (also accepts
//   milliseconds).
// - resolvePreviewCountdownBucketStartSeconds, resolvePreviewCountdownCloseTimeMs: find when the
//   current candle started and when it closes (calendar month for MN, Monday start for W1, UTC day
//   for D1, fixed steps for the rest).
// - previewCountdownContextsMatch, getPreviewCandleCountdownRemainingSeconds: check that the asked
//   and painted contexts match, then compute the seconds left (never more than one candle).
// - padPreviewCountdownUnit, formatPreviewCandleCountdown: format the time left, as minutes and
//   seconds for short timeframes and H1, as hours:minutes:seconds for H4 and longer.
// - clearPreviewLivePriceBadge, resolvePreviewRightPriceScaleAxisMetrics,
//   renderPreviewLivePriceBadge: remove the badge; measure the right price axis; create or update
//   the badge (price row + countdown row) over the axis, kept inside the chart height. The badge
//   is removed when the countdown is off, there is no live price, or the context does not match.
// - stopPreviewCandleCountdownTicker, scheduleNextPreviewCandleCountdownTick: a timer that fires
//   just after each new second, redraws the badge (skipped while the page is hidden) and plans the
//   next tick; it stops by itself when the context changes.
// - setPreviewCountdownSeriesContext, updatePreviewCountdownSeriesTick: remember which candles are
//   painted and the time of the last candle.
// - setPreviewCandleCountdown: the entry point from the app: stores the new settings, restarts the
//   timer and redraws the badge. Returns whether the timeframe is supported.
// =============================================================================

// Imports: the price formatter script for WebViews, the fixed candle length per timeframe, and the
// smallest width of the right price axis (used when the axis width cannot be measured).
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../../../utils/backendPrice';
import { CHART_CANDLE_COUNTDOWN_FIXED_SECONDS } from '../chartCandleCountdown';
import { CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH } from '../ChartScreen.constants';
import {
  CHART_PRICE_SCALE_LABEL_FONT_SIZE,
  CHART_PRICE_SCALE_LABEL_FONT_WEIGHT,
} from '../chartPriceScaleTypography';

// The script text (see the file header for its parts). String.raw keeps backslashes in the text as
// they are. The imported values are filled in once, when the app loads this file.
/**
 * WebView-local split-chart countdown runtime.
 *
 * The auxiliary chart intentionally owns its one-second ticker inside the
 * WebView. React only sends context, activity, and quote changes; it never
 * rerenders either chart once per second. Requested and painted contexts are
 * tracked separately so a retained old-symbol candle can never provide the
 * countdown for a newly selected pane.
 */
export const LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT = String.raw`
      ${VALUE_BASED_PRICE_WEBVIEW_JS}
      var PREVIEW_CANDLE_COUNTDOWN_FIXED_SECONDS = ${JSON.stringify(CHART_CANDLE_COUNTDOWN_FIXED_SECONDS)};
      var PREVIEW_PRICE_BADGE_PRICE_ROW_HEIGHT = 18;
      var PREVIEW_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT = 14;
      var PREVIEW_PRICE_BADGE_HEIGHT =
        PREVIEW_PRICE_BADGE_PRICE_ROW_HEIGHT + PREVIEW_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT;
      var PREVIEW_PRICE_BADGE_MIN_WIDTH = ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH};
      var PREVIEW_PRICE_BADGE_FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
      var PREVIEW_PRICE_BADGE_FONT_SIZE = ${CHART_PRICE_SCALE_LABEL_FONT_SIZE};
      var PREVIEW_PRICE_BADGE_FONT_WEIGHT = '${CHART_PRICE_SCALE_LABEL_FONT_WEIGHT}';
      var previewCountdownRequestedContextKey = '';
      var previewCountdownRequestedGeneration = 0;
      var previewCountdownSeriesContextKey = '';
      var previewCountdownSeriesGeneration = 0;
      var previewCountdownTimeframe = null;
      var previewCountdownActive = false;
      var previewCountdownLivePrice = null;
      var previewCountdownLiveColor = '#2962FF';
      var previewCountdownDisplayDecimals = 2;
      var previewCountdownLastBarTime = null;
      var previewCountdownTimer = null;
      var previewCountdownVisibilityHandler = null;
      var previewLivePriceBadgeNode = null;
      var previewLivePriceRowNode = null;
      var previewLiveCountdownRowNode = null;

      function normalizePreviewCandleCountdownTimeframe(timeframe) {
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
          '1M': 'MN'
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
          '1MO': 'MN'
        };
        var normalized = aliases[raw.toUpperCase()] || null;
        return normalized && Object.prototype.hasOwnProperty.call(
          PREVIEW_CANDLE_COUNTDOWN_FIXED_SECONDS,
          normalized
        ) ? normalized : null;
      }

      function normalizePreviewCountdownBarTimeSeconds(value) {
        var numeric = Number(value);
        if (!isFinite(numeric) || numeric <= 0) return null;
        if (numeric > 4.2e10) numeric = numeric / 1000;
        return Math.floor(numeric);
      }

      function resolvePreviewCountdownBucketStartSeconds(barTime, timeframe) {
        var normalizedTimeframe = normalizePreviewCandleCountdownTimeframe(timeframe);
        var barTimeSeconds = normalizePreviewCountdownBarTimeSeconds(barTime);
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

        var intervalSeconds = PREVIEW_CANDLE_COUNTDOWN_FIXED_SECONDS[normalizedTimeframe];
        if (typeof intervalSeconds !== 'number' || !isFinite(intervalSeconds) || intervalSeconds <= 0) {
          return null;
        }
        return Math.floor(barTimeSeconds / intervalSeconds) * intervalSeconds;
      }

      function resolvePreviewCountdownCloseTimeMs(barTime, timeframe) {
        var normalizedTimeframe = normalizePreviewCandleCountdownTimeframe(timeframe);
        var bucketStartSeconds = resolvePreviewCountdownBucketStartSeconds(barTime, normalizedTimeframe);
        if (!normalizedTimeframe || bucketStartSeconds === null) return null;
        if (normalizedTimeframe === 'MN') {
          var barDate = new Date(bucketStartSeconds * 1000);
          return Date.UTC(barDate.getUTCFullYear(), barDate.getUTCMonth() + 1, 1);
        }
        var intervalSeconds = PREVIEW_CANDLE_COUNTDOWN_FIXED_SECONDS[normalizedTimeframe];
        return typeof intervalSeconds === 'number' && isFinite(intervalSeconds) && intervalSeconds > 0
          ? (bucketStartSeconds + intervalSeconds) * 1000
          : null;
      }

      function previewCountdownContextsMatch() {
        return !!previewCountdownRequestedContextKey &&
          previewCountdownRequestedContextKey === previewCountdownSeriesContextKey &&
          previewCountdownRequestedGeneration > 0 &&
          previewCountdownRequestedGeneration === previewCountdownSeriesGeneration;
      }

      function getPreviewCandleCountdownRemainingSeconds(nowMs) {
        if (!previewCountdownContextsMatch()) return null;
        var normalizedTimeframe = normalizePreviewCandleCountdownTimeframe(previewCountdownTimeframe);
        var barTimeSeconds = normalizePreviewCountdownBarTimeSeconds(previewCountdownLastBarTime);
        if (!normalizedTimeframe || barTimeSeconds === null) return null;
        var bucketStartSeconds = resolvePreviewCountdownBucketStartSeconds(
          barTimeSeconds,
          normalizedTimeframe
        );
        var closeTimeMs = resolvePreviewCountdownCloseTimeMs(barTimeSeconds, normalizedTimeframe);
        if (bucketStartSeconds === null || closeTimeMs === null) return null;
        var currentTimeMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
        var bucketDurationSeconds = Math.max(0, Math.round(closeTimeMs / 1000 - bucketStartSeconds));
        var remainingSeconds = Math.max(0, Math.ceil((closeTimeMs - currentTimeMs) / 1000));
        return Math.min(bucketDurationSeconds, remainingSeconds);
      }

      function padPreviewCountdownUnit(value) {
        return String(value).padStart(2, '0');
      }

      function formatPreviewCandleCountdown(remainingSeconds) {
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
        if (previewCountdownTimeframe === 'H1') {
          return padPreviewCountdownUnit(totalMinutes) + ':' + padPreviewCountdownUnit(seconds);
        }
        if (
          previewCountdownTimeframe === 'H4' ||
          previewCountdownTimeframe === 'D1' ||
          previewCountdownTimeframe === 'W1' ||
          previewCountdownTimeframe === 'MN'
        ) {
          return padPreviewCountdownUnit(totalHours) + ':' +
            padPreviewCountdownUnit(minutes) + ':' + padPreviewCountdownUnit(seconds);
        }
        if (days > 0) {
          return days + 'd ' + padPreviewCountdownUnit(hours) + ':' +
            padPreviewCountdownUnit(minutes) + ':' + padPreviewCountdownUnit(seconds);
        }
        if (totalHours > 0) {
          return padPreviewCountdownUnit(totalHours) + ':' +
            padPreviewCountdownUnit(minutes) + ':' + padPreviewCountdownUnit(seconds);
        }
        return padPreviewCountdownUnit(totalMinutes) + ':' + padPreviewCountdownUnit(seconds);
      }

      function clearPreviewLivePriceBadge() {
        var badge = previewLivePriceBadgeNode;
        previewLivePriceBadgeNode = null;
        previewLivePriceRowNode = null;
        previewLiveCountdownRowNode = null;
        if (!badge && chartHost && typeof chartHost.querySelector === 'function') {
          badge = chartHost.querySelector('.rtx5-preview-live-price-badge');
        }
        if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
      }

      var previewCountdownAxisMetricsCache = null;
      var previewCountdownAxisMetricsChart = null;
      var previewCountdownAxisMetricsHost = null;
      var previewCountdownAxisMetricsAt = 0;
      var PREVIEW_COUNTDOWN_AXIS_METRICS_TTL_MS = 250;

      function invalidatePreviewCountdownAxisMetricsCache() {
        previewCountdownAxisMetricsCache = null;
        previewCountdownAxisMetricsChart = null;
        previewCountdownAxisMetricsHost = null;
        previewCountdownAxisMetricsAt = 0;
      }

      function resolvePreviewRightPriceScaleAxisMetrics() {
        var now = Date.now();
        if (
          previewCountdownAxisMetricsCache &&
          previewCountdownAxisMetricsChart === chart &&
          previewCountdownAxisMetricsHost === chartHost &&
          (now - previewCountdownAxisMetricsAt) < PREVIEW_COUNTDOWN_AXIS_METRICS_TTL_MS
        ) {
          return previewCountdownAxisMetricsCache;
        }
        var hostWidth = Math.max(0, Math.floor(chartHost && chartHost.clientWidth || 0));
        if (hostWidth <= 0) {
          invalidatePreviewCountdownAxisMetricsCache();
          return null;
        }
        var hostHeight = Math.max(0, Math.floor(chartHost && chartHost.clientHeight || 0));
        var measuredAxisWidth = 0;
        try {
          var rightPriceScale = chart && typeof chart.priceScale === 'function'
            ? chart.priceScale('right')
            : null;
          measuredAxisWidth = rightPriceScale && typeof rightPriceScale.width === 'function'
            ? Number(rightPriceScale.width())
            : 0;
        } catch (_error) {
          measuredAxisWidth = 0;
        }
        var axisWidth = typeof measuredAxisWidth === 'number' && isFinite(measuredAxisWidth) && measuredAxisWidth > 0
          ? Math.min(hostWidth, Math.max(1, Math.ceil(measuredAxisWidth)))
          : Math.min(hostWidth, PREVIEW_PRICE_BADGE_MIN_WIDTH);
        var metrics = {
          axisLeft: Math.max(0, hostWidth - axisWidth),
          axisWidth: axisWidth,
          hostHeight: hostHeight
        };
        previewCountdownAxisMetricsCache = metrics;
        previewCountdownAxisMetricsChart = chart;
        previewCountdownAxisMetricsHost = chartHost;
        previewCountdownAxisMetricsAt = now;
        return metrics;
      }

      function renderPreviewLivePriceBadge() {
        var remainingSeconds = previewCountdownActive
          ? getPreviewCandleCountdownRemainingSeconds(Date.now())
          : null;
        var countdownLabel = formatPreviewCandleCountdown(remainingSeconds);
        if (
          !previewCountdownActive ||
          !countdownLabel ||
          !series ||
          !chartHost ||
          typeof series.priceToCoordinate !== 'function' ||
          typeof previewCountdownLivePrice !== 'number' ||
          !isFinite(previewCountdownLivePrice) ||
          previewCountdownLivePrice <= 0
        ) {
          clearPreviewLivePriceBadge();
          return;
        }
        var coordinate = series.priceToCoordinate(previewCountdownLivePrice);
        if (typeof coordinate !== 'number' || !isFinite(coordinate)) {
          clearPreviewLivePriceBadge();
          return;
        }

        var badge = previewLivePriceBadgeNode && previewLivePriceBadgeNode.parentNode === chartHost
          ? previewLivePriceBadgeNode
          : null;
        var priceRow = badge ? previewLivePriceRowNode : null;
        var countdownRow = badge ? previewLiveCountdownRowNode : null;
        if (!badge || !priceRow || !countdownRow) {
          if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
          badge = document.createElement('div');
          badge.className = 'rtx5-preview-live-price-badge';
          priceRow = document.createElement('span');
          priceRow.className = 'rtx5-preview-live-price-badge-price';
          countdownRow = document.createElement('span');
          countdownRow.className = 'rtx5-preview-live-price-badge-countdown';
          countdownRow.setAttribute('data-rtx5-role', 'candle-countdown');
          badge.appendChild(priceRow);
          badge.appendChild(countdownRow);
          chartHost.appendChild(badge);
          previewLivePriceBadgeNode = badge;
          previewLivePriceRowNode = priceRow;
          previewLiveCountdownRowNode = countdownRow;
        }

        var axisMetrics = resolvePreviewRightPriceScaleAxisMetrics();
        if (!axisMetrics) {
          clearPreviewLivePriceBadge();
          return;
        }
        var hostHeight = typeof axisMetrics.hostHeight === 'number' && isFinite(axisMetrics.hostHeight) && axisMetrics.hostHeight > 0
          ? axisMetrics.hostHeight
          : Math.max(0, Math.floor(chartHost.clientHeight || 0));
        var maxTop = Math.max(0, hostHeight - PREVIEW_PRICE_BADGE_HEIGHT);
        var top = Math.max(
          0,
          Math.min(maxTop, Math.round(coordinate - PREVIEW_PRICE_BADGE_PRICE_ROW_HEIGHT / 2))
        );
        var decimals = Math.max(0, Math.min(10, Math.floor(previewCountdownDisplayDecimals || 0)));

        var nextPriceText = formatValueBasedPrice(previewCountdownLivePrice);
        if (priceRow._rtx5Text !== nextPriceText) {
          priceRow._rtx5Text = nextPriceText;
          priceRow.textContent = nextPriceText;
        }
        if (countdownRow._rtx5Text !== countdownLabel) {
          countdownRow._rtx5Text = countdownLabel;
          countdownRow.textContent = countdownLabel;
        }
        var nextLeft = axisMetrics.axisLeft + 'px';
        if (badge._rtx5Left !== nextLeft) {
          badge._rtx5Left = nextLeft;
          badge.style.left = axisMetrics.axisLeft + 'px';
        }
        if (!badge._rtx5StaticStyled) {
          badge._rtx5StaticStyled = true;
          badge.style.position = 'absolute';
          badge.style.right = 'auto';
          badge.style.height = PREVIEW_PRICE_BADGE_HEIGHT + 'px';
          badge.style.boxSizing = 'border-box';
          badge.style.padding = '0 4px';
          badge.style.color = '#FFFFFF';
          badge.style.borderRadius = '2px';
          badge.style.fontFamily = PREVIEW_PRICE_BADGE_FONT_FAMILY;
          badge.style.fontSize = PREVIEW_PRICE_BADGE_FONT_SIZE + 'px';
          badge.style.fontWeight = PREVIEW_PRICE_BADGE_FONT_WEIGHT;
          badge.style.letterSpacing = '0px';
          badge.style.fontVariantNumeric = 'tabular-nums';
          badge.style.fontFeatureSettings = '"tnum" 1, "lnum" 1';
          badge.style.webkitTextSizeAdjust = '100%';
          badge.style.textSizeAdjust = '100%';
          badge.style.textAlign = 'right';
          badge.style.whiteSpace = 'nowrap';
          badge.style.overflow = 'hidden';
          badge.style.pointerEvents = 'none';
          badge.style.zIndex = '20';
          badge.style.display = 'flex';
          badge.style.flexDirection = 'column';
          badge.style.alignItems = 'stretch';
          priceRow.style.display = 'block';
          priceRow.style.height = PREVIEW_PRICE_BADGE_PRICE_ROW_HEIGHT + 'px';
          priceRow.style.lineHeight = PREVIEW_PRICE_BADGE_PRICE_ROW_HEIGHT + 'px';
          priceRow.style.fontFamily = PREVIEW_PRICE_BADGE_FONT_FAMILY;
          priceRow.style.fontSize = PREVIEW_PRICE_BADGE_FONT_SIZE + 'px';
          priceRow.style.fontWeight = PREVIEW_PRICE_BADGE_FONT_WEIGHT;
          priceRow.style.letterSpacing = '0px';
          priceRow.style.textAlign = 'center';
          countdownRow.style.display = 'block';
          countdownRow.style.height = PREVIEW_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT + 'px';
          countdownRow.style.lineHeight = PREVIEW_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT + 'px';
          countdownRow.style.fontFamily = PREVIEW_PRICE_BADGE_FONT_FAMILY;
          countdownRow.style.fontWeight = PREVIEW_PRICE_BADGE_FONT_WEIGHT;
          countdownRow.style.letterSpacing = '0px';
          countdownRow.style.textAlign = 'center';
        }
        var nextTop = top + 'px';
        var nextWidth = axisMetrics.axisWidth + 'px';
        var nextBg = previewCountdownLiveColor || '#2962FF';
        var nextCountdownFontSize = countdownLabel.length > 11 ? '8px' : '10px';
        if (badge._rtx5Top !== nextTop) {
          badge._rtx5Top = nextTop;
          badge.style.top = nextTop;
        }
        if (badge._rtx5Width !== nextWidth) {
          badge._rtx5Width = nextWidth;
          badge.style.width = axisMetrics.axisWidth + 'px';
        }
        if (badge._rtx5Bg !== nextBg) {
          badge._rtx5Bg = nextBg;
          badge.style.background = nextBg;
        }
        if (countdownRow._rtx5FontSize !== nextCountdownFontSize) {
          countdownRow._rtx5FontSize = nextCountdownFontSize;
          countdownRow.style.fontSize = nextCountdownFontSize;
        }
      }

      function detachPreviewCountdownVisibilityListener() {
        if (
          previewCountdownVisibilityHandler &&
          typeof document !== 'undefined' &&
          typeof document.removeEventListener === 'function'
        ) {
          document.removeEventListener('visibilitychange', previewCountdownVisibilityHandler);
        }
        previewCountdownVisibilityHandler = null;
      }

      function ensurePreviewCountdownVisibilityListener() {
        if (
          previewCountdownVisibilityHandler ||
          typeof document === 'undefined' ||
          typeof document.addEventListener !== 'function'
        ) {
          return;
        }
        previewCountdownVisibilityHandler = function() {
          if (document.hidden) {
            stopPreviewCandleCountdownTicker(true);
            return;
          }
          if (previewCountdownActive && previewCountdownTimeframe) {
            renderPreviewLivePriceBadge();
            scheduleNextPreviewCandleCountdownTick();
          }
        };
        document.addEventListener('visibilitychange', previewCountdownVisibilityHandler);
      }

      function stopPreviewCandleCountdownTicker(keepVisibilityListener) {
        if (previewCountdownTimer !== null) {
          try { clearTimeout(previewCountdownTimer); } catch (_error) {}
          previewCountdownTimer = null;
        }
        if (!keepVisibilityListener) {
          detachPreviewCountdownVisibilityListener();
        }
      }

      function scheduleNextPreviewCandleCountdownTick() {
        if (!previewCountdownActive || !previewCountdownTimeframe || previewCountdownTimer !== null) return;
        ensurePreviewCountdownVisibilityListener();
        if (typeof document !== 'undefined' && document.hidden) return;
        var requestedKey = previewCountdownRequestedContextKey;
        var requestedGeneration = previewCountdownRequestedGeneration;
        var delay = Math.max(50, 1000 - (Date.now() % 1000) + 16);
        previewCountdownTimer = setTimeout(function() {
          previewCountdownTimer = null;
          if (
            requestedKey !== previewCountdownRequestedContextKey ||
            requestedGeneration !== previewCountdownRequestedGeneration
          ) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          renderPreviewLivePriceBadge();
          scheduleNextPreviewCandleCountdownTick();
        }, delay);
      }

      function setPreviewCountdownSeriesContext(dataContextKey, dataGeneration, data) {
        previewCountdownSeriesContextKey = typeof dataContextKey === 'string' ? dataContextKey : '';
        previewCountdownSeriesGeneration = Number(dataGeneration) || 0;
        var source = Array.isArray(data) ? data : [];
        var last = source.length > 0 ? source[source.length - 1] : null;
        previewCountdownLastBarTime = last ? last.time : null;
        renderPreviewLivePriceBadge();
      }

      function updatePreviewCountdownSeriesTick(tick, dataContextKey, dataGeneration) {
        if (
          previewCountdownSeriesContextKey !== dataContextKey ||
          previewCountdownSeriesGeneration !== Number(dataGeneration) ||
          !tick
        ) return;
        previewCountdownLastBarTime = tick.time;
        renderPreviewLivePriceBadge();
      }

      function setPreviewCandleCountdown(
        timeframe,
        active,
        livePrice,
        liveColor,
        displayDecimals,
        dataContextKey,
        dataGeneration
      ) {
        var nextContextKey = typeof dataContextKey === 'string' ? dataContextKey : '';
        var nextGeneration = Number(dataGeneration) || 0;
        var contextChanged =
          previewCountdownRequestedContextKey !== nextContextKey ||
          previewCountdownRequestedGeneration !== nextGeneration;
        previewCountdownRequestedContextKey = nextContextKey;
        previewCountdownRequestedGeneration = nextGeneration;
        previewCountdownTimeframe = normalizePreviewCandleCountdownTimeframe(timeframe);
        previewCountdownActive = active === true;
        previewCountdownLivePrice =
          typeof livePrice === 'number' && isFinite(livePrice) && livePrice > 0 ? livePrice : null;
        previewCountdownLiveColor = typeof liveColor === 'string' ? liveColor : '#2962FF';
        previewCountdownDisplayDecimals = Number(displayDecimals) || 0;
        stopPreviewCandleCountdownTicker();
        if (contextChanged || !previewCountdownActive) clearPreviewLivePriceBadge();
        if (previewCountdownActive && previewCountdownTimeframe) {
          scheduleNextPreviewCandleCountdownTick();
        }
        renderPreviewLivePriceBadge();
        return previewCountdownTimeframe !== null;
      }
`;
