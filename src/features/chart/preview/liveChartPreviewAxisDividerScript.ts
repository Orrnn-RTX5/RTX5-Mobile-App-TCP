// =============================================================================
// FILE: liveChartPreviewAxisDividerScript.ts
//
// Script for the live chart preview: draws the thin frame lines around the price area of a chart
// window (a line at the top, a line at the right next to the price axis, and a line at the bottom
// above the time axis).
//
// The live chart preview (LiveChartPreview.native.tsx) is a second, smaller chart that runs in its
// own WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// The Chart screen uses it for the extra chart windows when the screen is split into several
// panes. That component pastes this script, and the other preview scripts, into its HTML page. So
// the script shares the page's globals (chart, chartHost, window._customColors, ...).
//
// Why it exists: in "full chart parity" mode (the preview should look exactly like the main chart)
// the library's own borders are turned off, because they cannot draw a top line and do not look
// like the main chart. This script draws the 3 lines itself as plain HTML elements.
//
// When it runs: the page calls installPreviewAxisDividers after it creates a chart (initChart),
// calls clearPreviewAxisDividers before it rebuilds the chart, and calls
// schedulePreviewAxisDividersRefresh after resizes, data changes and color changes. It does
// nothing when full chart parity is off.
//
// Main parts of the script, in order:
// - Settings and state: the line width and the dark / light default colors (copied in from
//   ChartScreen.constants), plus the layer element, the 3 line elements, the pending frame and the
//   "detach" function.
// - resolvePreviewAxisDividerColor: the user's custom divider color, otherwise the dark or light
//   theme color.
// - createPreviewAxisDividerLine, ensurePreviewAxisDividerLayer: create the see-through layer on
//   top of the chart (it never catches touches) and the 3 line elements, once.
// - clearPreviewAxisDividers: cancels a pending redraw, removes the listeners and removes the
//   layer.
// - applyPreviewAxisDividerLineStyle: places one line element (position, size, color).
// - renderPreviewAxisDividers: reads the price area size from the right price axis script
//   (resolvePreviewRightPriceAxisPlotMetrics) and places the top, right and bottom lines.
// - schedulePreviewAxisDividersRefresh: asks for one redraw on the next animation frame (several
//   requests in the same frame become one).
// - installPreviewAxisDividers: starts fresh, listens to finger / mouse moves, wheel and scrolling
//   of the time axis to redraw the lines, and draws them the first time.
// - The 4 main functions are also put on window so the page can call them.
// =============================================================================

// Sizes and colors for the divider lines, shared with the main chart so both look the same.
import {
  CHART_AXIS_DIVIDER_DARK_COLOR,
  CHART_AXIS_DIVIDER_LIGHT_COLOR,
  CHART_AXIS_DIVIDER_STROKE_WIDTH,
} from '../ChartScreen.constants';

// The script text (see the file header for its parts). String.raw keeps backslashes in the text as
// they are. The constant values placed into the text are filled in once, when the app loads this
// file.
/**
 * Recreates the full chart's owned three-line axis frame in divided panes.
 * Lightweight Charts' native borders stay disabled in full-parity mode because
 * they cannot draw the top boundary and do not match the retained chart.
 */
export const LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT = String.raw`
      var PREVIEW_AXIS_DIVIDER_STROKE_WIDTH = ${CHART_AXIS_DIVIDER_STROKE_WIDTH};
      var PREVIEW_AXIS_DIVIDER_DARK_COLOR = '${CHART_AXIS_DIVIDER_DARK_COLOR}';
      var PREVIEW_AXIS_DIVIDER_LIGHT_COLOR = '${CHART_AXIS_DIVIDER_LIGHT_COLOR}';
      var previewAxisDividerLayer = null;
      var previewAxisDividerTop = null;
      var previewAxisDividerRight = null;
      var previewAxisDividerBottom = null;
      var previewAxisDividerRaf = 0;
      var previewAxisDividerDetach = null;
      var previewAxisDividerSignature = '';

      function resolvePreviewAxisDividerColor() {
        var color = window._customColors && window._customColors.axisDivider;
        if (typeof color === 'string' && color.length > 0) return color;
        return window._previewIsDark
          ? PREVIEW_AXIS_DIVIDER_DARK_COLOR
          : PREVIEW_AXIS_DIVIDER_LIGHT_COLOR;
      }

      function createPreviewAxisDividerLine(className) {
        var line = document.createElement('div');
        line.className = className;
        line.setAttribute('aria-hidden', 'true');
        line.style.position = 'absolute';
        line.style.pointerEvents = 'none';
        return line;
      }

      function ensurePreviewAxisDividerLayer() {
        if (!chartHost) return null;
        if (previewAxisDividerLayer && previewAxisDividerLayer.parentNode === chartHost) {
          return previewAxisDividerLayer;
        }

        previewAxisDividerLayer = document.createElement('div');
        previewAxisDividerLayer.className = 'rtx5-preview-axis-dividers';
        previewAxisDividerLayer.setAttribute('aria-hidden', 'true');
        previewAxisDividerLayer.style.position = 'absolute';
        previewAxisDividerLayer.style.top = '0px';
        previewAxisDividerLayer.style.right = '0px';
        previewAxisDividerLayer.style.bottom = '0px';
        previewAxisDividerLayer.style.left = '0px';
        previewAxisDividerLayer.style.pointerEvents = 'none';
        previewAxisDividerLayer.style.overflow = 'hidden';
        previewAxisDividerLayer.style.zIndex = '11';

        previewAxisDividerTop = createPreviewAxisDividerLine(
          'rtx5-preview-axis-divider-top'
        );
        previewAxisDividerRight = createPreviewAxisDividerLine(
          'rtx5-preview-axis-divider-right'
        );
        previewAxisDividerBottom = createPreviewAxisDividerLine(
          'rtx5-preview-axis-divider-bottom'
        );
        previewAxisDividerLayer.appendChild(previewAxisDividerTop);
        previewAxisDividerLayer.appendChild(previewAxisDividerRight);
        previewAxisDividerLayer.appendChild(previewAxisDividerBottom);
        chartHost.appendChild(previewAxisDividerLayer);
        return previewAxisDividerLayer;
      }

      function clearPreviewAxisDividers() {
        if (typeof window.__rtx5CancelPreviewFrame === 'function') {
          try { window.__rtx5CancelPreviewFrame('axisDividers'); } catch (_error) {}
        }
        if (previewAxisDividerRaf) {
          try { cancelAnimationFrame(previewAxisDividerRaf); } catch (_error) {}
          previewAxisDividerRaf = 0;
        }
        if (previewAxisDividerDetach) {
          try { previewAxisDividerDetach(); } catch (_error) {}
          previewAxisDividerDetach = null;
        }
        if (previewAxisDividerLayer && previewAxisDividerLayer.parentNode) {
          try {
            previewAxisDividerLayer.parentNode.removeChild(previewAxisDividerLayer);
          } catch (_error) {}
        }
        previewAxisDividerLayer = null;
        previewAxisDividerTop = null;
        previewAxisDividerRight = null;
        previewAxisDividerBottom = null;
        previewAxisDividerSignature = '';
      }

      function applyPreviewAxisDividerLineStyle(line, left, top, width, height, color) {
        if (!line) return;
        var nextLeft = Math.round(left) + 'px';
        var nextTop = Math.round(top) + 'px';
        var nextWidth = Math.max(0, Math.round(width)) + 'px';
        var nextHeight = Math.max(0, Math.round(height)) + 'px';
        if (line._rtx5LastLeft !== nextLeft) {
          line._rtx5LastLeft = nextLeft;
          line.style.left = nextLeft;
        }
        if (line._rtx5LastTop !== nextTop) {
          line._rtx5LastTop = nextTop;
          line.style.top = nextTop;
        }
        if (line._rtx5LastWidth !== nextWidth) {
          line._rtx5LastWidth = nextWidth;
          line.style.width = nextWidth;
        }
        if (line._rtx5LastHeight !== nextHeight) {
          line._rtx5LastHeight = nextHeight;
          line.style.height = nextHeight;
        }
        if (line._rtx5LastBg !== color) {
          line._rtx5LastBg = color;
          line.style.backgroundColor = color;
        }
      }

      function renderPreviewAxisDividers() {
        if (!window._fullChartParity || !chart || !chartHost) {
          if (previewAxisDividerLayer && previewAxisDividerLayer._rtx5Display !== 'none') {
            previewAxisDividerLayer._rtx5Display = 'none';
            previewAxisDividerLayer.style.display = 'none';
          }
          previewAxisDividerSignature = '';
          return false;
        }
        var metrics = typeof resolvePreviewRightPriceAxisPlotMetrics === 'function'
          ? resolvePreviewRightPriceAxisPlotMetrics()
          : null;
        if (!metrics || !(metrics.axisLeft > 0) || !(metrics.plotHeight > 0)) {
          return false;
        }
        var layer = ensurePreviewAxisDividerLayer();
        if (!layer) return false;

        var plotLeft = 0;
        var paneRight = Math.round(metrics.axisLeft);
        var paneBottom = Math.round(
          (Number(metrics.plotTop) || 0) + Number(metrics.plotHeight)
        );
        var dividerInset = Math.max(1, PREVIEW_AXIS_DIVIDER_STROKE_WIDTH);
        var topDividerY = (Number(metrics.plotTop) || 0) + dividerInset;
        var bottomDividerY = Math.max(topDividerY, paneBottom - dividerInset);
        var color = resolvePreviewAxisDividerColor();
        var nextSignature = [paneRight, paneBottom, topDividerY, bottomDividerY, color].join('|');
        if (nextSignature === previewAxisDividerSignature && layer._rtx5Display === 'block') {
          return true;
        }
        previewAxisDividerSignature = nextSignature;

        if (layer._rtx5Display !== 'block') {
          layer._rtx5Display = 'block';
          layer.style.display = 'block';
        }
        applyPreviewAxisDividerLineStyle(
          previewAxisDividerTop,
          plotLeft,
          topDividerY,
          paneRight - plotLeft,
          PREVIEW_AXIS_DIVIDER_STROKE_WIDTH,
          color
        );
        applyPreviewAxisDividerLineStyle(
          previewAxisDividerRight,
          paneRight,
          topDividerY,
          PREVIEW_AXIS_DIVIDER_STROKE_WIDTH,
          bottomDividerY - topDividerY,
          color
        );
        applyPreviewAxisDividerLineStyle(
          previewAxisDividerBottom,
          plotLeft,
          bottomDividerY,
          paneRight - plotLeft,
          PREVIEW_AXIS_DIVIDER_STROKE_WIDTH,
          color
        );
        return true;
      }

      function schedulePreviewAxisDividersRefresh() {
        if (!window._fullChartParity) return;
        if (typeof window.__rtx5SchedulePreviewFrame === 'function') {
          window.__rtx5SchedulePreviewFrame('axisDividers', renderPreviewAxisDividers);
          return;
        }
        if (previewAxisDividerRaf) return;
        previewAxisDividerRaf = requestAnimationFrame(function() {
          previewAxisDividerRaf = 0;
          renderPreviewAxisDividers();
        });
      }

      function installPreviewAxisDividers() {
        clearPreviewAxisDividers();
        if (!window._fullChartParity || !chartHost || !chart) return;
        // Static axis dividers only depend on layout dimensions and theme color.
        // Do NOT bind pointermove/touchmove/wheel/visible-range scroll listeners
        // that would call getBoundingClientRect() and rewrite DOM on every scroll frame;
        // resizeChartToHost() and applyPreviewColors() call schedulePreviewAxisDividersRefresh().
        schedulePreviewAxisDividersRefresh();
      }

      window.installPreviewAxisDividers = installPreviewAxisDividers;
      window.clearPreviewAxisDividers = clearPreviewAxisDividers;
      window.renderPreviewAxisDividers = renderPreviewAxisDividers;
      window.schedulePreviewAxisDividersRefresh = schedulePreviewAxisDividersRefresh;
`;
