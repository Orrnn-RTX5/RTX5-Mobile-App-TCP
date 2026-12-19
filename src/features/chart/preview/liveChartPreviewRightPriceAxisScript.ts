// =============================================================================
// FILE: liveChartPreviewRightPriceAxisScript.ts
//
// Script for the live chart preview: draws the price labels on the right price axis itself, as
// plain HTML text, so they use exactly the same font size and font weight as the main chart.
// Lightweight Charts lets the app set the axis font size but not the font weight, so a small layer
// of our own is placed over the axis.
//
// The live chart preview (LiveChartPreview.native.tsx) is a second, smaller chart that runs in its
// own WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// The Chart screen uses it for the extra chart windows when the screen is split into several
// panes. That component pastes this script, and the other preview scripts, into its HTML page. So
// the script shares the page's globals and the price scale helpers of
// liveChartPreviewPriceScaleScript.ts (resolvePreviewPriceScaleHostMetrics,
// normalizePreviewPriceScaleRange, getPreviewRightPriceScaleApi).
//
// The layer never catches touches: the chart keeps full control of scaling gestures. It is redrawn
// at most once per animation frame. It works only in "full chart parity" mode (the preview should
// look exactly like the main chart) and only when candles are loaded.
//
// When it runs: the page calls installPreviewRightPriceAxis after it creates a chart (initChart)
// and clearPreviewRightPriceAxis before it rebuilds the chart; other code calls
// schedulePreviewRightPriceAxisRefresh when the price range may have changed.
//
// Main parts of the script, in order:
// - The shared price formatter (formatValueBasedPrice, pasted in from utils/backendPrice), the
//   label height / font size / font weight (from chartPriceScaleTypography), the wanted gap
//   between labels (30 px), the smallest and largest number of labels (7 and 30), and the state.
// - resolvePreviewRightPriceAxisColors: the chart background and text colors from the chart
//   options, so the labels match the theme.
// - resolvePreviewRightPriceAxisPlotMetrics: where the price axis starts, how wide it is, and how
//   tall the price area is (chart height minus the time axis). The axis divider script uses it
//   too.
// - resolvePreviewRightPriceAxisRange: the lowest and highest price that fit in the price area
//   (half a label away from the edges); falls back to the library's visible price range.
// - ensurePreviewRightPriceAxisLayer, clearPreviewRightPriceAxis: create the see-through layer
//   once; remove it together with its listeners and any pending redraw.
// - renderPreviewRightPriceAxis: paints a background block over the axis and then evenly spaced
//   price labels from the top price to the bottom price (reversed when the scale is upside down).
//   It reuses label elements and hides the ones not needed.
// - schedulePreviewRightPriceAxisRefresh: asks for one redraw on the next animation frame.
// - installPreviewRightPriceAxis: starts fresh, listens to finger / mouse moves, wheel and time
//   axis scrolling to redraw the labels, and draws them the first time.
// - The 4 main functions are also put on window so the page can call them.
// =============================================================================

// Imports: the price formatter script for WebViews, and the label sizes and font weight that the
// main chart's price axis uses.
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../../../utils/backendPrice';
import {
  CHART_PRICE_SCALE_LABEL_FONT_SIZE,
  CHART_PRICE_SCALE_LABEL_FONT_WEIGHT,
  CHART_PRICE_SCALE_LABEL_HEIGHT,
} from '../chartPriceScaleTypography';

// The script text (see the file header for its parts). String.raw keeps backslashes in the text as
// they are. The imported values are filled in once, when the app loads this file.
/**
 * Draws the divided chart's visible right-axis labels with the exact typography
 * used by the full chart. Lightweight Charts exposes axis font size, but not
 * font weight, so a small owned DOM layer is required for real visual parity.
 *
 * The host keeps ownership of scaling gestures. This layer never receives
 * pointer events and is refreshed through one requestAnimationFrame per change.
 */
export const LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT = String.raw`
      ${VALUE_BASED_PRICE_WEBVIEW_JS}
      var PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT = ${CHART_PRICE_SCALE_LABEL_HEIGHT};
      var PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_SIZE = ${CHART_PRICE_SCALE_LABEL_FONT_SIZE};
      var PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_WEIGHT = '${CHART_PRICE_SCALE_LABEL_FONT_WEIGHT}';
      var PREVIEW_RIGHT_PRICE_AXIS_TARGET_LABEL_GAP_PX = 30;
      var PREVIEW_RIGHT_PRICE_AXIS_MIN_LABELS = 7;
      var PREVIEW_RIGHT_PRICE_AXIS_MAX_LABELS = 30;
      var previewRightPriceAxisLayer = null;
      var previewRightPriceAxisBackground = null;
      var previewRightPriceAxisLabels = [];
      var previewRightPriceAxisRaf = 0;
      var previewRightPriceAxisDetach = null;

      function resolvePreviewRightPriceAxisColors() {
        var layout = null;
        try {
          var options = chart && typeof chart.options === 'function' ? chart.options() : null;
          layout = options && options.layout ? options.layout : null;
        } catch (_error) {}
        var background = layout && layout.background;
        var backgroundColor = background && typeof background.color === 'string'
          ? background.color
          : (typeof background === 'string' ? background : '#FFFFFF');
        var textColor = layout && typeof layout.textColor === 'string'
          ? layout.textColor
          : '#0F172A';
        return { background: backgroundColor, text: textColor };
      }

      function resolvePreviewRightPriceAxisPlotMetrics() {
        var hostMetrics = typeof resolvePreviewPriceScaleHostMetrics === 'function'
          ? resolvePreviewPriceScaleHostMetrics()
          : null;
        if (!hostMetrics || !(hostMetrics.width > 0) || !(hostMetrics.height > 0)) return null;
        var timeAxisHeight = 0;
        try {
          var timeScaleApi = chart && typeof chart.timeScale === 'function' ? chart.timeScale() : null;
          timeAxisHeight = timeScaleApi && typeof timeScaleApi.height === 'function'
            ? Number(timeScaleApi.height())
            : 0;
        } catch (_error) {
          timeAxisHeight = 0;
        }
        if (!isFinite(timeAxisHeight) || timeAxisHeight < 0 || timeAxisHeight >= hostMetrics.height) {
          timeAxisHeight = 0;
        }
        var plotHeight = Math.max(1, hostMetrics.height - timeAxisHeight);
        return {
          axisLeft: Math.max(0, hostMetrics.width - hostMetrics.axisWidth),
          axisWidth: hostMetrics.axisWidth,
          chartWidth: hostMetrics.width,
          plotTop: 0,
          plotHeight: plotHeight,
        };
      }

      function resolvePreviewRightPriceAxisRange(metrics) {
        if (!metrics || !series || typeof series.coordinateToPrice !== 'function') return null;
        try {
          var labelInset = PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT / 2;
          var topPrice = series.coordinateToPrice(metrics.plotTop + labelInset);
          var bottomPrice = series.coordinateToPrice(
            metrics.plotTop + metrics.plotHeight - labelInset
          );
          var normalized = typeof normalizePreviewPriceScaleRange === 'function'
            ? normalizePreviewPriceScaleRange({ from: topPrice, to: bottomPrice })
            : null;
          if (normalized) return normalized;
        } catch (_error) {}
        try {
          var priceScaleApi = typeof getPreviewRightPriceScaleApi === 'function'
            ? getPreviewRightPriceScaleApi()
            : null;
          var visibleRange = priceScaleApi && typeof priceScaleApi.getVisibleRange === 'function'
            ? priceScaleApi.getVisibleRange()
            : null;
          return typeof normalizePreviewPriceScaleRange === 'function'
            ? normalizePreviewPriceScaleRange(visibleRange)
            : null;
        } catch (_error) {
          return null;
        }
      }

      function ensurePreviewRightPriceAxisLayer() {
        if (!chartHost) return null;
        if (previewRightPriceAxisLayer && previewRightPriceAxisLayer.parentNode === chartHost) {
          return previewRightPriceAxisLayer;
        }
        previewRightPriceAxisLayer = document.createElement('div');
        previewRightPriceAxisLayer.className = 'rtx5-preview-right-price-axis';
        previewRightPriceAxisLayer.setAttribute('aria-hidden', 'true');
        previewRightPriceAxisLayer.style.position = 'absolute';
        previewRightPriceAxisLayer.style.top = '0px';
        previewRightPriceAxisLayer.style.right = '0px';
        previewRightPriceAxisLayer.style.bottom = '0px';
        previewRightPriceAxisLayer.style.left = '0px';
        previewRightPriceAxisLayer.style.pointerEvents = 'none';
        previewRightPriceAxisLayer.style.overflow = 'hidden';
        previewRightPriceAxisLayer.style.zIndex = '10';
        chartHost.appendChild(previewRightPriceAxisLayer);
        return previewRightPriceAxisLayer;
      }

      function clearPreviewRightPriceAxis() {
        if (typeof window.__rtx5CancelPreviewFrame === 'function') {
          try { window.__rtx5CancelPreviewFrame('rightPriceAxis'); } catch (_error) {}
        }
        if (previewRightPriceAxisRaf) {
          try { cancelAnimationFrame(previewRightPriceAxisRaf); } catch (_error) {}
          previewRightPriceAxisRaf = 0;
        }
        if (previewRightPriceAxisDetach) {
          try { previewRightPriceAxisDetach(); } catch (_error) {}
          previewRightPriceAxisDetach = null;
        }
        if (previewRightPriceAxisLayer && previewRightPriceAxisLayer.parentNode) {
          try { previewRightPriceAxisLayer.parentNode.removeChild(previewRightPriceAxisLayer); } catch (_error) {}
        }
        previewRightPriceAxisLayer = null;
        previewRightPriceAxisBackground = null;
        previewRightPriceAxisLabels = [];
      }

      function renderPreviewRightPriceAxis() {
        if (!window._fullChartParity || !chart || !series || !window._lastChartData || window._lastChartData.length === 0) {
          if (previewRightPriceAxisLayer) previewRightPriceAxisLayer.style.display = 'none';
          return false;
        }
        var metrics = resolvePreviewRightPriceAxisPlotMetrics();
        var range = resolvePreviewRightPriceAxisRange(metrics);
        if (!metrics || !range || !(range.to > range.from)) return false;
        var layer = ensurePreviewRightPriceAxisLayer();
        if (!layer) return false;
        var colors = resolvePreviewRightPriceAxisColors();
        var plotTop = metrics.plotTop;
        var plotBottom = plotTop + metrics.plotHeight;
        var labelTop = plotTop + PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT / 2;
        var labelBottom = plotBottom - PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT / 2;
        if (!(labelBottom > labelTop)) return false;
        var priceScaleApi = typeof getPreviewRightPriceScaleApi === 'function'
          ? getPreviewRightPriceScaleApi()
          : null;
        var priceScaleOptions = priceScaleApi && typeof priceScaleApi.options === 'function'
          ? priceScaleApi.options()
          : null;
        var invertScale = priceScaleOptions && priceScaleOptions.invertScale === true;
        var topPrice = invertScale ? range.from : range.to;
        var bottomPrice = invertScale ? range.to : range.from;
        var decimals = Number(window._previewDisplayDecimals);
        decimals = isFinite(decimals) ? Math.max(0, Math.min(8, Math.round(decimals))) : 2;
        var estimatedLabels = Math.floor(metrics.plotHeight / PREVIEW_RIGHT_PRICE_AXIS_TARGET_LABEL_GAP_PX) + 1;
        var labelCount = Math.max(
          PREVIEW_RIGHT_PRICE_AXIS_MIN_LABELS,
          Math.min(PREVIEW_RIGHT_PRICE_AXIS_MAX_LABELS, estimatedLabels)
        );
        var intervals = Math.max(1, labelCount - 1);
        var span = Math.abs(topPrice - bottomPrice);
        var rawStep = span / intervals;
        var axisDecimals = rawStep > 0 && rawStep < 0.01
          ? Math.max(2, Math.min(8, Math.ceil(-Math.log(rawStep) / Math.LN10 - 1e-9)))
          : 2;

        if (layer._rtx5Display !== 'block') {
          layer._rtx5Display = 'block';
          layer.style.display = 'block';
        }
        if (!previewRightPriceAxisBackground || previewRightPriceAxisBackground.parentNode !== layer) {
          previewRightPriceAxisBackground = document.createElement('div');
          previewRightPriceAxisBackground.className = 'rtx5-preview-right-price-axis-background';
          previewRightPriceAxisBackground.style.position = 'absolute';
          previewRightPriceAxisBackground.style.pointerEvents = 'none';
          layer.insertBefore(previewRightPriceAxisBackground, layer.firstChild);
        }
        var background = previewRightPriceAxisBackground;
        var bgLeft = Math.round(metrics.axisLeft) + 'px';
        var bgTop = Math.round(plotTop) + 'px';
        var bgWidth = Math.round(metrics.axisWidth) + 'px';
        var bgHeight = Math.round(metrics.plotHeight) + 'px';
        if (background._rtx5Left !== bgLeft) { background._rtx5Left = bgLeft; background.style.left = bgLeft; }
        if (background._rtx5Top !== bgTop) { background._rtx5Top = bgTop; background.style.top = bgTop; }
        if (background._rtx5Width !== bgWidth) { background._rtx5Width = bgWidth; background.style.width = bgWidth; }
        if (background._rtx5Height !== bgHeight) { background._rtx5Height = bgHeight; background.style.height = bgHeight; }
        if (background._rtx5Bg !== colors.background) { background._rtx5Bg = colors.background; background.style.background = colors.background; }

        var sharedLabelLeft = Math.round(metrics.axisLeft + 3) + 'px';
        var sharedLabelWidth = Math.max(0, Math.round(metrics.axisWidth - 4)) + 'px';
        for (var index = 0; index < labelCount; index += 1) {
          var label = previewRightPriceAxisLabels[index];
          if (!label || label.parentNode !== layer) {
            label = document.createElement('div');
            label.className = 'rtx5-preview-right-price-axis-label';
            label.setAttribute('data-rtx5-role', 'right-price-scale-label');
            label.style.position = 'absolute';
            label.style.boxSizing = 'border-box';
            label.style.height = PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT + 'px';
            label.style.padding = '0 6px 0 2px';
            label.style.overflow = 'hidden';
            label.style.whiteSpace = 'nowrap';
            label.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif";
            label.style.fontSize = PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_SIZE + 'px';
            label.style.fontWeight = PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_WEIGHT;
            label.style.lineHeight = PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT + 'px';
            label.style.textAlign = 'right';
            label.style.fontVariantNumeric = 'tabular-nums';
            label.style.fontFeatureSettings = '"tnum" 1, "lnum" 1';
            label.style.letterSpacing = '0px';
            label.style.webkitTextSizeAdjust = '100%';
            label.style.textSizeAdjust = '100%';
            label.style.textShadow = 'none';
            label.style.pointerEvents = 'none';
            previewRightPriceAxisLabels[index] = label;
            layer.appendChild(label);
          }
          var ratio = index / intervals;
          var price = topPrice + (bottomPrice - topPrice) * ratio;
          var y = labelTop + (labelBottom - labelTop) * ratio;
          var nextText = formatValueBasedPrice(price, '--', axisDecimals);
          var nextTop = Math.round(y - PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT / 2) + 'px';
          if (label._rtx5Text !== nextText) { label._rtx5Text = nextText; label.textContent = nextText; }
          if (label._rtx5Left !== sharedLabelLeft) { label._rtx5Left = sharedLabelLeft; label.style.left = sharedLabelLeft; }
          if (label._rtx5Top !== nextTop) { label._rtx5Top = nextTop; label.style.top = nextTop; }
          if (label._rtx5Width !== sharedLabelWidth) { label._rtx5Width = sharedLabelWidth; label.style.width = sharedLabelWidth; }
          if (label._rtx5Color !== colors.text) { label._rtx5Color = colors.text; label.style.color = colors.text; }
          if (label._rtx5Display !== 'block') { label._rtx5Display = 'block'; label.style.display = 'block'; }
        }
        for (var hiddenIndex = labelCount; hiddenIndex < previewRightPriceAxisLabels.length; hiddenIndex += 1) {
          var hiddenLabel = previewRightPriceAxisLabels[hiddenIndex];
          if (hiddenLabel && hiddenLabel._rtx5Display !== 'none') {
            hiddenLabel._rtx5Display = 'none';
            hiddenLabel.style.display = 'none';
          }
        }
        return true;
      }

      function schedulePreviewRightPriceAxisRefresh() {
        if (!window._fullChartParity) return;
        if (typeof window.__rtx5SchedulePreviewFrame === 'function') {
          window.__rtx5SchedulePreviewFrame('rightPriceAxis', renderPreviewRightPriceAxis);
          return;
        }
        if (previewRightPriceAxisRaf) return;
        previewRightPriceAxisRaf = requestAnimationFrame(function() {
          previewRightPriceAxisRaf = 0;
          renderPreviewRightPriceAxis();
        });
      }

      function installPreviewRightPriceAxis() {
        clearPreviewRightPriceAxis();
        if (!window._fullChartParity || !chartHost || !chart) return;
        var refresh = function() { schedulePreviewRightPriceAxisRefresh(); };
        var usePointerEvents = typeof window.PointerEvent === 'function';
        if (usePointerEvents) {
          chartHost.addEventListener('pointermove', refresh, true);
          chartHost.addEventListener('pointerup', refresh, true);
          chartHost.addEventListener('pointercancel', refresh, true);
        } else {
          chartHost.addEventListener('touchmove', refresh, { capture: true, passive: true });
          chartHost.addEventListener('touchend', refresh, { capture: true, passive: true });
        }
        chartHost.addEventListener('wheel', refresh, { capture: true, passive: true });
        var timeScaleApi = null;
        try {
          timeScaleApi = typeof chart.timeScale === 'function' ? chart.timeScale() : null;
          if (timeScaleApi && typeof timeScaleApi.subscribeVisibleLogicalRangeChange === 'function') {
            timeScaleApi.subscribeVisibleLogicalRangeChange(refresh);
          }
        } catch (_error) {}
        previewRightPriceAxisDetach = function() {
          if (usePointerEvents) {
            chartHost.removeEventListener('pointermove', refresh, true);
            chartHost.removeEventListener('pointerup', refresh, true);
            chartHost.removeEventListener('pointercancel', refresh, true);
          } else {
            chartHost.removeEventListener('touchmove', refresh, true);
            chartHost.removeEventListener('touchend', refresh, true);
          }
          chartHost.removeEventListener('wheel', refresh, true);
          try {
            if (timeScaleApi && typeof timeScaleApi.unsubscribeVisibleLogicalRangeChange === 'function') {
              timeScaleApi.unsubscribeVisibleLogicalRangeChange(refresh);
            }
          } catch (_error) {}
        };
        schedulePreviewRightPriceAxisRefresh();
      }

      window.installPreviewRightPriceAxis = installPreviewRightPriceAxis;
      window.clearPreviewRightPriceAxis = clearPreviewRightPriceAxis;
      window.renderPreviewRightPriceAxis = renderPreviewRightPriceAxis;
      window.schedulePreviewRightPriceAxisRefresh = schedulePreviewRightPriceAxisRefresh;
`;
