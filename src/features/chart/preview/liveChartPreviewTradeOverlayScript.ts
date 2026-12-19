// =============================================================================
// FILE: liveChartPreviewTradeOverlayScript.ts
//
// Script for the live chart preview: draws the trade lines of a chart window as plain HTML on top
// of the chart. These are the lines for open positions (open trades), pending orders (orders
// waiting for a price), SL / TP (stop loss / take profit) and the chart trade previews. Each line
// gets a horizontal line, a text label and a price box on the right price axis. The label is
// either one title, or two parts sent by the app: a side part (for example "BUY 0.03") and a value
// part (for example the P/L, profit or loss), shown as "side, value".
//
// The live chart preview (LiveChartPreview.native.tsx) is a second, smaller chart that runs in its
// own WebView (a small built-in browser that draws the chart with the Lightweight Charts library).
// The Chart screen uses it for the extra chart windows when the screen is split into several
// panes. That component pastes this script, and the other preview scripts, into its HTML page. So
// the script shares the page's globals (chart, series, chartHost, ...) and the helpers of the
// right price axis script (resolvePreviewRightPriceAxisPlotMetrics,
// resolvePreviewRightPriceAxisColors).
//
// Why HTML and not the library's price lines: library price lines take part in autoscale (they
// would stretch the price range) and can show only one plain title. This layer does not change the
// price range, and it can show the two-part label and the outlined price box like the main chart.
// Lines whose price is outside the visible price area are not drawn.
//
// When it runs: the page's setPriceLines passes every line to setPreviewTradeOverlayLines; lines
// this script handles are drawn here, the others still become normal library price lines. The page
// calls installPreviewTradeOverlayRenderer after it creates a chart (full chart parity mode) and
// clearPreviewTradeOverlayRenderer before it rebuilds the chart.
//
// Main parts of the script, in order:
// - The shared price formatter (formatValueBasedPrice), the state (lines, layer, one element per
//   key, pending frame, detach function) and the label / box sizes.
// - isPreviewTradeOverlayLine: decides if a line belongs here: a positive price and either an id
//   that starts with a trade prefix (open position, order entry, stop-limit, order SL / TP, SL /
//   TP, chart trade) or a label placed on the line.
// - isPreviewOpenPositionLine, isPreviewStopLossOrTakeProfitLine,
//   shouldRenderPreviewTradePriceBox: open positions get a thinner line and a centered label;
//   SL / TP labels align with open positions at the left lane; most trade lines also get a
//   price box on the axis.
// - resolvePreviewOpenPositionLabelLane: where the open position label sits (a lane up to 164 px
//   wide, a little in from the left).
// - ensurePreviewTradeOverlayLayer, upsertPreviewTradeOverlayNode, prunePreviewTradeOverlayNodes:
//   one see-through layer that never catches touches; one reused element per line / label / box
//   key; elements whose key is gone are removed.
// - resolvePreviewTradeOverlayMetrics: the price axis and price area size (with a guess when the
//   right price axis script cannot measure it).
// - applyPreviewTradeLabelText: writes a simple title, or the two-part label "side, value" with
//   its own colors (open positions get a small background behind the text).
// - renderPreviewTradeOverlays: finds the screen height of each line, stacks the labels of
//   non-position lines so they do not overlap and stay inside the chart, then draws each line,
//   label and price box, and removes leftovers.
// - schedulePreviewTradeOverlayRefresh: asks for one redraw on the next animation frame.
// - setPreviewTradeOverlayLines: keeps only the trade lines and asks for a redraw.
// - clearPreviewTradeOverlayRenderer, installPreviewTradeOverlayRenderer: remove everything; or
//   listen to finger / mouse moves, wheel and time axis scrolling so the lines follow the chart.
// - The main functions are also put on window so the page can call them.
// =============================================================================

// The price formatter script for WebViews, so prices look the same as on the main chart.
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../../../utils/backendPrice';

// The script text (see the file header for its parts). String.raw keeps backslashes in the text
// (for example in the id patterns) as they are. The formatter script is filled in once, when the
// app loads this file.
/**
 * Autoscale-safe trade overlays for divided panes.
 *
 * Lightweight Charts price lines participate in autoscale and expose only one
 * plain axis title. Persisted trades therefore use a keyed DOM layer, matching
 * the retained chart's split side/P&L label and outlined right-axis price box.
 */
export const LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT = String.raw`
      ${VALUE_BASED_PRICE_WEBVIEW_JS}
      var previewTradeOverlayLines = [];
      var previewTradeOverlayLayer = null;
      var previewTradeOverlayNodesByKey = Object.create(null);
      var previewTradeOverlayRaf = 0;
      var previewTradeOverlayDetach = null;
      var PREVIEW_TRADE_LABEL_HEIGHT = 13;
      var PREVIEW_TRADE_LABEL_GAP = 2;
      var PREVIEW_TRADE_PRICE_BOX_HEIGHT = 20;
      var PREVIEW_OPEN_POSITION_LABEL_LANE_WIDTH = 164;
      var PREVIEW_OPEN_POSITION_LABEL_LEFT = 8;
      var PREVIEW_OPEN_POSITION_LABEL_MAX_LEFT = 56;
      var PREVIEW_OPEN_POSITION_LABEL_LEFT_RATIO = 0.12;

      function isPreviewTradeOverlayLine(line) {
        if (!line || typeof line.price !== 'number' || !isFinite(line.price) || line.price <= 0) {
          return false;
        }
        return line.labelPlacement === 'line' || (
          typeof line.id === 'string' &&
          /^(open-|order-entry-|order-stop-limit-|order-sl-|order-tp-|sl-|tp-|chart-trade-)/.test(line.id)
        );
      }

      function isPreviewOpenPositionLine(line) {
        return !!(line && typeof line.id === 'string' && line.id.indexOf('open-') === 0);
      }

      function isPreviewStopLossOrTakeProfitLine(line) {
        return !!(
          line &&
          ((typeof line.id === 'string' &&
            /^(?:sl-|tp-|order-sl-|order-tp-|chart-trade-sl-preview|chart-trade-tp-preview)/.test(line.id)) ||
          (typeof line.dragKey === 'string' &&
            (line.dragKey === 'sl' ||
              line.dragKey === 'tp' ||
              /^position-stop:(?:sl|tp):/.test(line.dragKey))) ||
          (typeof line.labelSideText === 'string' &&
            /^(?:SL|TP)$/i.test(line.labelSideText.trim())))
        );
      }

      function snapPreviewOverlayLineY(rawY) {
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

      function shouldRenderPreviewTradePriceBox(line) {
        if (!line || typeof line.id !== 'string') return false;
        return /^(open-|order-entry-|order-stop-limit-|order-sl-|order-tp-|sl-|tp-)/.test(line.id) ||
          line.id === 'chart-trade-sl-preview' ||
          line.id === 'chart-trade-tp-preview';
      }

      function resolvePreviewOpenPositionLabelLane(axisLeft) {
        var paneWidth = Math.max(0, Math.round(Number(axisLeft) || 0));
        var laneWidth = Math.min(
          PREVIEW_OPEN_POSITION_LABEL_LANE_WIDTH,
          Math.max(0, paneWidth - PREVIEW_OPEN_POSITION_LABEL_LEFT * 2)
        );
        if (laneWidth < 80) {
          laneWidth = Math.min(80, paneWidth);
        }
        var remainingWidth = Math.max(0, paneWidth - laneWidth);
        var desiredLeftInset = Math.min(
          PREVIEW_OPEN_POSITION_LABEL_MAX_LEFT,
          Math.max(
            PREVIEW_OPEN_POSITION_LABEL_LEFT,
            Math.round(paneWidth * PREVIEW_OPEN_POSITION_LABEL_LEFT_RATIO)
          )
        );
        return {
          left: Math.min(
            desiredLeftInset,
            Math.max(0, remainingWidth - PREVIEW_OPEN_POSITION_LABEL_LEFT)
          ),
          width: laneWidth,
        };
      }

      function ensurePreviewTradeOverlayLayer() {
        if (!chartHost) return null;
        if (previewTradeOverlayLayer && previewTradeOverlayLayer.parentNode === chartHost) {
          return previewTradeOverlayLayer;
        }
        previewTradeOverlayNodesByKey = Object.create(null);
        previewTradeOverlayLayer = document.createElement('div');
        previewTradeOverlayLayer.className = 'rtx5-preview-trade-overlay-layer';
        previewTradeOverlayLayer.setAttribute('aria-hidden', 'true');
        previewTradeOverlayLayer.style.position = 'absolute';
        previewTradeOverlayLayer.style.top = '0px';
        previewTradeOverlayLayer.style.right = '0px';
        previewTradeOverlayLayer.style.bottom = '0px';
        previewTradeOverlayLayer.style.left = '0px';
        previewTradeOverlayLayer.style.overflow = 'hidden';
        previewTradeOverlayLayer.style.pointerEvents = 'none';
        previewTradeOverlayLayer.style.zIndex = '22';
        chartHost.appendChild(previewTradeOverlayLayer);
        return previewTradeOverlayLayer;
      }

      function upsertPreviewTradeOverlayNode(layer, key, className) {
        var node = previewTradeOverlayNodesByKey[key];
        if (node && node.parentNode === layer) return node;
        node = document.createElement('div');
        node.className = className;
        node.setAttribute('data-rtx5-preview-trade-key', key);
        layer.appendChild(node);
        previewTradeOverlayNodesByKey[key] = node;
        return node;
      }

      function prunePreviewTradeOverlayNodes(liveKeys) {
        var keep = Object.create(null);
        for (var i = 0; i < liveKeys.length; i += 1) keep[liveKeys[i]] = true;
        Object.keys(previewTradeOverlayNodesByKey).forEach(function(key) {
          if (keep[key]) return;
          var node = previewTradeOverlayNodesByKey[key];
          if (node && node.parentNode) {
            try { node.parentNode.removeChild(node); } catch (_error) {}
          }
          delete previewTradeOverlayNodesByKey[key];
        });
      }

      function resolvePreviewTradeOverlayMetrics() {
        var metrics = typeof resolvePreviewRightPriceAxisPlotMetrics === 'function'
          ? resolvePreviewRightPriceAxisPlotMetrics()
          : null;
        if (metrics) return metrics;
        if (!chartHost) return null;
        var width = Math.max(1, Number(chartHost.clientWidth) || 1);
        var height = Math.max(1, Number(chartHost.clientHeight) || 1);
        var axisWidth = Math.min(72, Math.max(50, Math.round(width * 0.17)));
        return {
          axisLeft: Math.max(0, width - axisWidth),
          axisWidth: axisWidth,
          chartWidth: width,
          plotTop: 0,
          plotHeight: height,
        };
      }

      function applyPreviewTradeLabelText(label, item, chartBackground) {
        var hasSplitLabel = !!(item.labelSideText && item.labelValueText);
        if (!hasSplitLabel) {
          var simpleText = item.title || '';
          var simpleColor = item.labelSideColor || item.color;
          if (label._rtx5SplitMode !== false || label._rtx5Text !== simpleText) {
            label._rtx5SplitMode = false;
            label._rtx5Text = simpleText;
            label.textContent = simpleText;
          }
          if (label._rtx5Color !== simpleColor) {
            label._rtx5Color = simpleColor;
            label.style.color = simpleColor;
          }
          return;
        }
        var side = label.childNodes[0];
        var separator = label.childNodes[1];
        var value = label.childNodes[2];
        var spansCreated = false;
        if (
          !side || side.nodeName !== 'SPAN' ||
          !separator || separator.nodeName !== 'SPAN' ||
          !value || value.nodeName !== 'SPAN' ||
          label.childNodes.length !== 3
        ) {
          while (label.firstChild) label.removeChild(label.firstChild);
          side = document.createElement('span');
          separator = document.createElement('span');
          value = document.createElement('span');
          label.appendChild(side);
          label.appendChild(separator);
          label.appendChild(value);
          spansCreated = true;
          label._rtx5SplitMode = true;
        }
        var isOpenPositionValue = isPreviewOpenPositionLine(item);
        var isPendingEntryValue = typeof item.id === 'string' && (item.id.indexOf('order-entry-') === 0 || item.id.indexOf('order-stop-limit-') === 0);
        var separatorText = isPendingEntryValue ? ' ' : ', ';
        var sideColor = item.labelSideColor || item.color;
        var valueColor = item.labelValueColor || item.color;
        var spanBg = isOpenPositionValue ? chartBackground : 'transparent';
        if (side._rtx5Text !== item.labelSideText) { side._rtx5Text = item.labelSideText; side.textContent = item.labelSideText; }
        if (side._rtx5Color !== sideColor) { side._rtx5Color = sideColor; side.style.color = sideColor; }
        if (separator._rtx5Text !== separatorText) { separator._rtx5Text = separatorText; separator.textContent = separatorText; }
        if (separator._rtx5Color !== sideColor) { separator._rtx5Color = sideColor; separator.style.color = sideColor; }
        if (value._rtx5Text !== item.labelValueText) { value._rtx5Text = item.labelValueText; value.textContent = item.labelValueText; }
        if (value._rtx5Color !== valueColor) { value._rtx5Color = valueColor; value.style.color = valueColor; }
        if (label._rtx5SpanBg !== spanBg || spansCreated) {
          label._rtx5SpanBg = spanBg;
          side.style.backgroundColor = separator.style.backgroundColor = value.style.backgroundColor = spanBg;
        }
        if (label._rtx5SpanIsOpenPos !== isOpenPositionValue || spansCreated) {
          label._rtx5SpanIsOpenPos = isOpenPositionValue;
          side.style.padding = isOpenPositionValue ? '0 2px' : '0';
          side.style.borderRadius = isOpenPositionValue ? '2px' : '0';
          side.style.fontVariantNumeric = 'tabular-nums';
          value.style.padding = isOpenPositionValue ? '0 2px' : '0';
          value.style.borderRadius = isOpenPositionValue ? '2px' : '0';
          value.style.fontVariantNumeric = 'tabular-nums';
          var tradeSpans = [side, separator, value];
          for (var tradeSpanIndex = 0; tradeSpanIndex < tradeSpans.length; tradeSpanIndex += 1) {
            tradeSpans[tradeSpanIndex].style.display = isOpenPositionValue ? 'block' : 'inline';
            tradeSpans[tradeSpanIndex].style.height = isOpenPositionValue ? '100%' : 'auto';
            tradeSpans[tradeSpanIndex].style.boxSizing = 'border-box';
          }
          side.style.flex = separator.style.flex = '0 0 auto';
          side.style.textAlign = isOpenPositionValue ? 'left' : 'inherit';
          value.style.flex = '0 1 auto';
          value.style.minWidth = '0';
          value.style.textAlign = isOpenPositionValue ? 'left' : 'inherit';
          value.style.overflow = isOpenPositionValue ? 'hidden' : 'visible';
          value.style.textOverflow = 'ellipsis';
        }
      }

      function renderPreviewTradeOverlays() {
        if (!series || typeof series.priceToCoordinate !== 'function') {
          prunePreviewTradeOverlayNodes([]);
          return;
        }
        var layer = ensurePreviewTradeOverlayLayer();
        var metrics = resolvePreviewTradeOverlayMetrics();
        if (!layer || !metrics) return;
        var plotTop = Number(metrics.plotTop) || 0;
        var plotBottom = plotTop + Math.max(1, Number(metrics.plotHeight) || 1);
        var rows = [];
        for (var i = 0; i < previewTradeOverlayLines.length; i += 1) {
          var line = previewTradeOverlayLines[i];
          if (!isPreviewTradeOverlayLine(line)) continue;
          var y = series.priceToCoordinate(line.price);
          if (typeof y !== 'number' || !isFinite(y)) continue;
          if (y < plotTop || y > plotBottom) continue;
          rows.push({
            isOpenPosition: isPreviewOpenPositionLine(line),
            line: line,
            rawY: y,
            top: Math.round(y - PREVIEW_TRADE_LABEL_HEIGHT / 2),
          });
        }
        rows.sort(function(left, right) { return left.rawY - right.rawY; });
        var step = PREVIEW_TRADE_LABEL_HEIGHT + PREVIEW_TRADE_LABEL_GAP;
        var stackedRows = [];
        var previousStackedTop = null;
        for (var rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
          if (rows[rowIndex].isOpenPosition) {
            continue;
          }
          var minTop = typeof rows[rowIndex].line.labelMinTop === 'number'
            ? rows[rowIndex].line.labelMinTop
            : plotTop;
          rows[rowIndex].top = Math.max(minTop, rows[rowIndex].top);
          if (previousStackedTop !== null) {
            rows[rowIndex].top = Math.max(rows[rowIndex].top, previousStackedTop + step);
          }
          previousStackedTop = rows[rowIndex].top;
          stackedRows.push(rows[rowIndex]);
        }
        if (stackedRows.length > 0) {
          var maxTop = Math.max(plotTop, plotBottom - PREVIEW_TRADE_PRICE_BOX_HEIGHT);
          var overflow = stackedRows[stackedRows.length - 1].top - maxTop;
          if (overflow > 0) {
            for (var shiftIndex = stackedRows.length - 1; shiftIndex >= 0; shiftIndex -= 1) {
              stackedRows[shiftIndex].top = Math.max(plotTop, stackedRows[shiftIndex].top - overflow);
            }
          }
        }

        var liveKeys = [];
        var labelLeft = Math.max(8, Math.min(280, Math.round(metrics.axisLeft * 0.29)));
        var labelWidth = Math.max(70, Math.round(metrics.axisLeft - labelLeft - 6));
        var openPositionLabelLane = resolvePreviewOpenPositionLabelLane(metrics.axisLeft);
        var colors = typeof resolvePreviewRightPriceAxisColors === 'function'
          ? resolvePreviewRightPriceAxisColors()
          : { background: '#FFFFFF', text: '#0F172A' };
        var decimals = Number(window._previewDisplayDecimals);
        decimals = isFinite(decimals) ? Math.max(0, Math.min(8, Math.round(decimals))) : 2;

        var lineWidthPx = Math.max(0, Math.round(metrics.axisLeft - 2)) + 'px';
        var boxLeftPx = Math.round(metrics.axisLeft) + 'px';
        var boxWidthPx = Math.max(0, Math.round(metrics.axisWidth)) + 'px';

        for (var renderIndex = 0; renderIndex < rows.length; renderIndex += 1) {
          var item = rows[renderIndex].line;
          var id = item.id || String(renderIndex) + ':' + String(item.price);
          var rowCenter = rows[renderIndex].top + PREVIEW_TRADE_LABEL_HEIGHT / 2;
          var lineKey = 'line:' + id;
          var labelKey = 'label:' + id;
          liveKeys.push(lineKey);
          var lineNode = upsertPreviewTradeOverlayNode(layer, lineKey, 'rtx5-preview-trade-line');
          if (!lineNode._rtx5StaticStyled) {
            lineNode._rtx5StaticStyled = true;
            lineNode.style.position = 'absolute';
            lineNode.style.left = '2px';
            lineNode.style.height = '0px';
            lineNode.style.transformOrigin = 'top left';
            lineNode.style.opacity = '0.9';
          }
          var nextLineY = rows[renderIndex].isOpenPosition ? rows[renderIndex].rawY : rowCenter;
          var nextLineTop = snapPreviewOverlayLineY(nextLineY) + 'px';
          var previewRealDpr =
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
                  : null);
          var isLowDprPreview = previewRealDpr !== null && previewRealDpr < 2;
          var nextLineTransform = isPreviewOpenPositionLine(item)
            ? (isLowDprPreview ? 'scaleY(1)' : 'scaleY(0.5)')
            : 'none';
          var nextBorderWidth = Math.max(1, Number(item.lineWidth) || 1) + 'px';
          var nextBorderStyle = item.lineStyle === 1 || item.lineStyle === 4
            ? 'dotted'
            : (item.lineStyle === 2 || item.lineStyle === 3 ? 'dashed' : 'solid');
          var nextBorderColor = item.color || '#2962FF';
          if (lineNode._rtx5Top !== nextLineTop) { lineNode._rtx5Top = nextLineTop; lineNode.style.top = nextLineTop; }
          if (lineNode._rtx5Width !== lineWidthPx) { lineNode._rtx5Width = lineWidthPx; lineNode.style.width = lineWidthPx; }
          if (lineNode._rtx5Transform !== nextLineTransform) { lineNode._rtx5Transform = nextLineTransform; lineNode.style.transform = nextLineTransform; }
          if (lineNode._rtx5BorderWidth !== nextBorderWidth) { lineNode._rtx5BorderWidth = nextBorderWidth; lineNode.style.borderTopWidth = nextBorderWidth; }
          if (lineNode._rtx5BorderStyle !== nextBorderStyle) { lineNode._rtx5BorderStyle = nextBorderStyle; lineNode.style.borderTopStyle = nextBorderStyle; }
          if (lineNode._rtx5BorderColor !== nextBorderColor) { lineNode._rtx5BorderColor = nextBorderColor; lineNode.style.borderTopColor = nextBorderColor; }

          if (item.title || item.labelSideText || item.labelValueText) {
            liveKeys.push(labelKey);
            var label = upsertPreviewTradeOverlayNode(layer, labelKey, 'rtx5-preview-trade-label');
            var isOpenPositionLabel = isPreviewOpenPositionLine(item);
            var isStopLossOrTakeProfitLabel = isPreviewStopLossOrTakeProfitLine(item);
            applyPreviewTradeLabelText(label, item, colors.background);
            if (!label._rtx5StaticStyled) {
              label._rtx5StaticStyled = true;
              label.style.position = 'absolute';
              label.style.alignItems = 'stretch';
              label.style.justifyContent = 'flex-start';
              label.style.height = PREVIEW_TRADE_LABEL_HEIGHT + 'px';
              label.style.lineHeight = PREVIEW_TRADE_LABEL_HEIGHT + 'px';
              label.style.fontFamily = "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, sans-serif";
              label.style.fontWeight = '500';
              label.style.whiteSpace = 'nowrap';
              label.style.overflow = 'hidden';
              label.style.textOverflow = 'ellipsis';
              label.style.pointerEvents = 'none';
            }
            var nextLabelDisplay = isOpenPositionLabel && item.labelSideText && item.labelValueText ? 'flex' : 'block';
            var nextLabelLeft = (isOpenPositionLabel || isStopLossOrTakeProfitLabel ? openPositionLabelLane.left : labelLeft) + 'px';
            var nextLabelTop = Math.round(rows[renderIndex].top) + 'px';
            var nextLabelWidth = (isStopLossOrTakeProfitLabel
              ? Math.min(Math.max(0, Math.round(metrics.axisLeft - openPositionLabelLane.left)), Math.max(70, Math.round(metrics.axisLeft - openPositionLabelLane.left - 6)))
              : (isOpenPositionLabel ? openPositionLabelLane.width : labelWidth)) + 'px';
            var nextLabelFontSize = item.labelSideText && item.labelValueText ? '9px' : '11px';
            var nextLabelAlign = isOpenPositionLabel ? 'center' : (isStopLossOrTakeProfitLabel ? 'left' : 'initial');
            if (label._rtx5Display !== nextLabelDisplay) { label._rtx5Display = nextLabelDisplay; label.style.display = nextLabelDisplay; }
            if (label._rtx5Left !== nextLabelLeft) { label._rtx5Left = nextLabelLeft; label.style.left = nextLabelLeft; }
            if (label._rtx5Top !== nextLabelTop) { label._rtx5Top = nextLabelTop; label.style.top = nextLabelTop; }
            if (label._rtx5Width !== nextLabelWidth) { label._rtx5Width = nextLabelWidth; label.style.width = nextLabelWidth; }
            if (label._rtx5FontSize !== nextLabelFontSize) { label._rtx5FontSize = nextLabelFontSize; label.style.fontSize = nextLabelFontSize; }
            if (label._rtx5TextAlign !== nextLabelAlign) { label._rtx5TextAlign = nextLabelAlign; label.style.textAlign = nextLabelAlign; }
          }

          if (shouldRenderPreviewTradePriceBox(item)) {
            var boxKey = 'box:' + id;
            liveKeys.push(boxKey);
            var box = upsertPreviewTradeOverlayNode(layer, boxKey, 'rtx5-preview-position-price-box');
            if (!box._rtx5StaticStyled) {
              box._rtx5StaticStyled = true;
              box.style.position = 'absolute';
              box.style.height = PREVIEW_TRADE_PRICE_BOX_HEIGHT + 'px';
              box.style.lineHeight = PREVIEW_TRADE_PRICE_BOX_HEIGHT + 'px';
              box.style.boxSizing = 'border-box';
              box.style.padding = '0 3px';
              box.style.borderRadius = '2px';
              box.style.fontSize = '11px';
              box.style.fontWeight = '700';
              box.style.fontVariantNumeric = 'tabular-nums';
              box.style.textAlign = 'right';
              box.style.whiteSpace = 'nowrap';
              box.style.overflow = 'hidden';
              box.style.pointerEvents = 'none';
            }
            var nextBoxText = formatValueBasedPrice(item.price);
            var nextBoxTop = Math.round(rowCenter - PREVIEW_TRADE_PRICE_BOX_HEIGHT / 2) + 'px';
            var nextBoxColor = item.color || colors.text;
            var nextBoxBorder = '1px solid ' + (item.color || '#2962FF');
            if (box._rtx5Text !== nextBoxText) { box._rtx5Text = nextBoxText; box.textContent = nextBoxText; }
            if (box._rtx5Left !== boxLeftPx) { box._rtx5Left = boxLeftPx; box.style.left = boxLeftPx; }
            if (box._rtx5Top !== nextBoxTop) { box._rtx5Top = nextBoxTop; box.style.top = nextBoxTop; }
            if (box._rtx5Width !== boxWidthPx) { box._rtx5Width = boxWidthPx; box.style.width = boxWidthPx; }
            if (box._rtx5Bg !== colors.background) { box._rtx5Bg = colors.background; box.style.background = colors.background; }
            if (box._rtx5Color !== nextBoxColor) { box._rtx5Color = nextBoxColor; box.style.color = nextBoxColor; }
            if (box._rtx5Border !== nextBoxBorder) { box._rtx5Border = nextBoxBorder; box.style.border = nextBoxBorder; }
          }
        }
        prunePreviewTradeOverlayNodes(liveKeys);
      }

      function schedulePreviewTradeOverlayRefresh() {
        if (typeof window.__rtx5SchedulePreviewFrame === 'function') {
          window.__rtx5SchedulePreviewFrame('tradeOverlay', renderPreviewTradeOverlays);
          return;
        }
        if (previewTradeOverlayRaf) return;
        previewTradeOverlayRaf = requestAnimationFrame(function() {
          previewTradeOverlayRaf = 0;
          renderPreviewTradeOverlays();
        });
      }

      function setPreviewTradeOverlayLines(lines) {
        previewTradeOverlayLines = Array.isArray(lines)
          ? lines.filter(isPreviewTradeOverlayLine)
          : [];
        schedulePreviewTradeOverlayRefresh();
      }

      function clearPreviewTradeOverlayRenderer() {
        if (typeof window.__rtx5CancelPreviewFrame === 'function') {
          try { window.__rtx5CancelPreviewFrame('tradeOverlay'); } catch (_error) {}
        }
        if (previewTradeOverlayRaf) {
          try { cancelAnimationFrame(previewTradeOverlayRaf); } catch (_error) {}
          previewTradeOverlayRaf = 0;
        }
        if (previewTradeOverlayDetach) {
          try { previewTradeOverlayDetach(); } catch (_error) {}
          previewTradeOverlayDetach = null;
        }
        if (previewTradeOverlayLayer && previewTradeOverlayLayer.parentNode) {
          try { previewTradeOverlayLayer.parentNode.removeChild(previewTradeOverlayLayer); } catch (_error) {}
        }
        previewTradeOverlayLayer = null;
        previewTradeOverlayNodesByKey = Object.create(null);
        previewTradeOverlayLines = [];
      }

      function installPreviewTradeOverlayRenderer() {
        if (!chartHost || !chart) return;
        if (previewTradeOverlayDetach) {
          try { previewTradeOverlayDetach(); } catch (_error) {}
        }
        var refresh = function() { schedulePreviewTradeOverlayRefresh(); };
        var usePointerEvents = typeof window.PointerEvent === 'function';
        if (usePointerEvents) {
          chartHost.addEventListener('pointermove', refresh, true);
          chartHost.addEventListener('pointerup', refresh, true);
        } else {
          chartHost.addEventListener('touchmove', refresh, { capture: true, passive: true });
          chartHost.addEventListener('touchend', refresh, { capture: true, passive: true });
        }
        chartHost.addEventListener('wheel', refresh, { capture: true, passive: true });
        var timeScaleApi = null;
        try {
          timeScaleApi = chart.timeScale();
          if (timeScaleApi && typeof timeScaleApi.subscribeVisibleLogicalRangeChange === 'function') {
            timeScaleApi.subscribeVisibleLogicalRangeChange(refresh);
          }
        } catch (_error) {}
        previewTradeOverlayDetach = function() {
          if (usePointerEvents) {
            chartHost.removeEventListener('pointermove', refresh, true);
            chartHost.removeEventListener('pointerup', refresh, true);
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
        schedulePreviewTradeOverlayRefresh();
      }

      window.setPreviewTradeOverlayLines = setPreviewTradeOverlayLines;
      window.renderPreviewTradeOverlays = renderPreviewTradeOverlays;
      window.schedulePreviewTradeOverlayRefresh = schedulePreviewTradeOverlayRefresh;
      window.clearPreviewTradeOverlayRenderer = clearPreviewTradeOverlayRenderer;
      window.installPreviewTradeOverlayRenderer = installPreviewTradeOverlayRenderer;
`;
