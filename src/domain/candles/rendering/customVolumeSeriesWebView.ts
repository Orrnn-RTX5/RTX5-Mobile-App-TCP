/**
 * WebView injection script for custom chart volume rendering (`columns` & `spikes`)
 * plus ES5-safe volume helpers (`getDisplayVolume`, contrast fallback, integer formatting).
 *
 * IMPORTANT: Plain ES5-safe JavaScript mirror of `customVolumeSeries.ts` and `chartVolume.ts`
 * so it evaluates cleanly inside iOS WKWebView and Android WebView alongside
 * `RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS`.
 */
export const RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS = String.raw`
(function () {
  var CHART_VOLUME_COLUMNS_OPACITY = 0.5;
  var CHART_VOLUME_SPIKES_OPACITY = 1;
  var CHART_VOLUME_MIN_CONTRAST_RATIO = 1.8;

  function clampBitmapWidth(width) {
    return Math.max(1, Math.floor(width));
  }

  function getEffectiveBitmapBarSpacing(barSpacing, conflationFactor) {
    var normalizedConflationFactor = Math.max(1, conflationFactor || 1);
    return Math.max((barSpacing || 0) * normalizedConflationFactor, 0);
  }

  function getOptimalCandlestickBodyWidth(barSpacing, pixelRatio) {
    var barSpacingSpecialCaseFrom = 2.5;
    var barSpacingSpecialCaseTo = 4;
    var barSpacingSpecialCaseCoeff = 3;

    if (barSpacing >= barSpacingSpecialCaseFrom && barSpacing <= barSpacingSpecialCaseTo) {
      return clampBitmapWidth(barSpacingSpecialCaseCoeff * pixelRatio);
    }

    var barSpacingReducingCoeff = 0.2;
    var coeff = 1 - (barSpacingReducingCoeff * Math.atan(Math.max(barSpacingSpecialCaseTo, barSpacing) - barSpacingSpecialCaseTo)) / (Math.PI * 0.5);
    var requestedWidth = Math.floor(barSpacing * coeff * pixelRatio);
    var scaledBarSpacing = Math.floor(barSpacing * pixelRatio);
    var optimalWidth = Math.min(requestedWidth, scaledBarSpacing);
    return Math.max(Math.floor(pixelRatio), optimalWidth);
  }

  function isNonNegativeFinite(value) {
    return typeof value === 'number' && isFinite(value) && value >= 0;
  }

  function resolveVolumeBarStyle(chartType) {
    if (chartType === 'area' || chartType === 'renko') {
      return 'hidden';
    }
    if (chartType === 'bars' || chartType === 'line') {
      return 'spikes';
    }
    return 'columns';
  }

  function shouldShowChartVolume(settings, chartType) {
    if (chartType === 'area' || chartType === 'renko') {
      return false;
    }
    if (!settings) {
      return false;
    }
    return !!(settings.showTickVolumes || settings.showRealVolumes);
  }

  function getDisplayVolume(candle, settings) {
    if (!candle) {
      return 0;
    }
    var showTick = !!(settings && settings.showTickVolumes);
    var showReal = !!(settings && settings.showRealVolumes);
    if (showReal && !showTick) {
      return isNonNegativeFinite(candle.realVolume) ? candle.realVolume : 0;
    }
    if (isNonNegativeFinite(candle.tickVolume)) {
      return candle.tickVolume;
    }
    if (isNonNegativeFinite(candle.volume)) {
      return candle.volume;
    }
    if (isNonNegativeFinite(candle.realVolume)) {
      return candle.realVolume;
    }
    return 0;
  }

  function formatVolumeValue(value) {
    if (typeof value !== 'number' || !isFinite(value) || value < 0) {
      return '0';
    }
    return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function parseCssColor(color) {
    if (typeof color !== 'string') return null;
    var trimmed = color.trim().toLowerCase();
    if (!trimmed || trimmed === 'transparent') {
      return { r: 0, g: 0, b: 0, a: 0 };
    }
    if (trimmed.charAt(0) === '#') {
      var hex = trimmed.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        var expanded = '';
        for (var i = 0; i < hex.length; i += 1) {
          expanded += hex.charAt(i) + hex.charAt(i);
        }
        hex = expanded;
      }
      if (hex.length === 6 || hex.length === 8) {
        var r = parseInt(hex.slice(0, 2), 16);
        var g = parseInt(hex.slice(2, 4), 16);
        var b = parseInt(hex.slice(4, 6), 16);
        var a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        if (isFinite(r) && isFinite(g) && isFinite(b) && isFinite(a)) {
          return { r: r, g: g, b: b, a: a };
        }
      }
      return null;
    }
    var match = trimmed.match(/^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/);
    if (match) {
      var mr = Math.min(255, Math.max(0, Number(match[1])));
      var mg = Math.min(255, Math.max(0, Number(match[2])));
      var mb = Math.min(255, Math.max(0, Number(match[3])));
      var ma = match[4] !== undefined ? Math.min(1, Math.max(0, Number(match[4]))) : 1;
      if (isFinite(mr) && isFinite(mg) && isFinite(mb) && isFinite(ma)) {
        return { r: mr, g: mg, b: mb, a: ma };
      }
    }
    return null;
  }

  function channelToLinear(channel) {
    var srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(rgb) {
    return 0.2126 * channelToLinear(rgb.r) + 0.7152 * channelToLinear(rgb.g) + 0.0722 * channelToLinear(rgb.b);
  }

  function computeColorContrastRatio(foregroundColor, backgroundColor) {
    var fg = parseCssColor(foregroundColor);
    var bg = parseCssColor(backgroundColor);
    if (!fg || !bg || fg.a <= 0.01) {
      return 1;
    }
    var blended = fg.a < 1
      ? {
          r: fg.r * fg.a + bg.r * (1 - fg.a),
          g: fg.g * fg.a + bg.g * (1 - fg.a),
          b: fg.b * fg.a + bg.b * (1 - fg.a),
        }
      : fg;
    var l1 = relativeLuminance(blended);
    var l2 = relativeLuminance(bg);
    var lighter = Math.max(l1, l2);
    var darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function pickContrastingVolumeColor(candidates, backgroundColor, fallbackColor) {
    for (var i = 0; i < candidates.length; i += 1) {
      var candidate = candidates[i];
      if (!candidate) continue;
      var parsed = parseCssColor(candidate);
      if (!parsed || parsed.a <= 0.01) continue;
      if (computeColorContrastRatio(candidate, backgroundColor) >= CHART_VOLUME_MIN_CONTRAST_RATIO) {
        return candidate;
      }
    }
    return fallbackColor;
  }

  function resolveVolumeBarColors(colors, chartType) {
    var safeColors = colors || {};
    var background = safeColors.background || '#000000';
    var foreground = safeColors.foreground || '#D1D4DC';
    var style = resolveVolumeBarStyle(chartType);
    var opacity = style === 'columns' ? CHART_VOLUME_COLUMNS_OPACITY : CHART_VOLUME_SPIKES_OPACITY;

    var upPrimary = chartType === 'hollow'
      ? safeColors.hollowBody
      : chartType === 'bars'
        ? (safeColors.barsUptrend || safeColors.candlesUptrend)
        : safeColors.candlesUptrend;
    var downPrimary = chartType === 'hollow'
      ? safeColors.hollowBody
      : chartType === 'bars'
        ? (safeColors.barsDowntrend || safeColors.candlesDowntrend)
        : safeColors.candlesDowntrend;

    var upColor = pickContrastingVolumeColor(
      [upPrimary, safeColors.barsUptrend, safeColors.candlesUptrend, foreground],
      background,
      foreground
    );
    var downColor = pickContrastingVolumeColor(
      [downPrimary, safeColors.barsDowntrend, safeColors.candlesDowntrend, foreground],
      background,
      foreground
    );

    return {
      upColor: upColor,
      downColor: downColor,
      opacity: opacity,
      style: style,
    };
  }

  function computeVolumeDrawRects(input) {
    var bars = input.bars;
    var horizontalPixelRatio = input.horizontalPixelRatio;
    var verticalPixelRatio = input.verticalPixelRatio;
    if (!bars || bars.length === 0 || !isFinite(horizontalPixelRatio) || !isFinite(verticalPixelRatio) || horizontalPixelRatio <= 0 || verticalPixelRatio <= 0) {
      return [];
    }

    var effectiveBarSpacing = getEffectiveBitmapBarSpacing(input.barSpacing || 0, input.conflationFactor || 1);
    var oneHorzCssPx = Math.max(1, Math.round(horizontalPixelRatio));
    var oneVertCssPx = Math.max(1, Math.round(verticalPixelRatio));
    var spacingBmp = effectiveBarSpacing * horizontalPixelRatio;
    var style = input.style === 'spikes' ? 'spikes' : 'columns';

    var clampedZeroY = Math.min(input.bitmapHeight, Math.max(1, Math.round(input.zeroBaselineY)));
    var bottomY = style === 'spikes' ? Math.max(1, clampedZeroY - oneVertCssPx) : clampedZeroY;

    var barWidthBmp;
    if (style === 'spikes') {
      var baseCssWidth = effectiveBarSpacing >= 18 ? 1.5 : 1;
      var maxCssWidth = effectiveBarSpacing > 0 ? effectiveBarSpacing * 0.25 : baseCssWidth;
      var effectiveCssWidth = Math.min(baseCssWidth, maxCssWidth);
      barWidthBmp = Math.max(1, Math.round(effectiveCssWidth * horizontalPixelRatio));
    } else {
      var candleWidthBmp = getOptimalCandlestickBodyWidth(effectiveBarSpacing, horizontalPixelRatio);
      var applyGap = spacingBmp >= oneHorzCssPx * 3;
      var gapBmp = applyGap ? oneHorzCssPx : 0;
      var maxNonOverlappingWidth = Math.max(1, Math.floor(spacingBmp) - gapBmp);
      barWidthBmp = Math.max(1, Math.min(candleWidthBmp, maxNonOverlappingWidth));
    }

    var merged = [];
    for (var i = 0; i < bars.length; i += 1) {
      var item = bars[i];
      if (!isFinite(item.value) || item.value <= 0 || !isFinite(item.topY)) {
        continue;
      }

      var rawTop = Math.round(item.topY);
      var barTop = Math.max(0, Math.min(rawTop, bottomY - 1));
      var barHeight = Math.max(1, bottomY - barTop);

      var centerX = Math.round(item.x * horizontalPixelRatio);
      var left = centerX - Math.floor(barWidthBmp / 2);
      var right = left + barWidthBmp - 1;

      if (merged.length > 0) {
        var prev = merged[merged.length - 1];
        if (left <= prev.right) {
          if (right <= prev.right || left === prev.left || barWidthBmp <= 1) {
            if (item.value > prev.value) {
              prev.value = item.value;
              prev.top = barTop;
              prev.height = barHeight;
              prev.color = item.color;
            }
            continue;
          }

          left = prev.right + 1;
          if (left > right) {
            if (item.value > prev.value) {
              prev.value = item.value;
              prev.top = barTop;
              prev.height = barHeight;
              prev.color = item.color;
            }
            continue;
          }
        }
      }

      merged.push({
        left: left,
        right: right,
        top: barTop,
        bottom: bottomY,
        width: right - left + 1,
        height: barHeight,
        value: item.value,
        color: item.color,
      });
    }

    return merged;
  }

  function CustomVolumeRenderer() {
    this._data = null;
    this._options = {
      volumeStyle: 'columns',
      opacity: CHART_VOLUME_COLUMNS_OPACITY,
      defaultColor: '#26a69a',
    };
  }

  CustomVolumeRenderer.prototype.update = function (data, options) {
    this._data = data;
    this._options = options || this._options;
  };

  CustomVolumeRenderer.prototype.draw = function (target, priceToCoordinate) {
    if (!this._data || !this._data.visibleRange || this._data.bars.length === 0) {
      return;
    }

    var self = this;
    var style = self._options && self._options.volumeStyle === 'spikes' ? 'spikes' : 'columns';
    var opacity =
      self._options && typeof self._options.opacity === 'number' && isFinite(self._options.opacity)
        ? Math.min(1, Math.max(0, self._options.opacity))
        : (style === 'columns' ? CHART_VOLUME_COLUMNS_OPACITY : CHART_VOLUME_SPIKES_OPACITY);

    target.useBitmapCoordinateSpace(function (scope) {
      var horizontalPixelRatio = scope.horizontalPixelRatio;
      var verticalPixelRatio = scope.verticalPixelRatio;
      if (!isFinite(horizontalPixelRatio) || !isFinite(verticalPixelRatio)) {
        return;
      }

      var context = scope.context;
      var bitmapHeight = scope.bitmapSize && isFinite(scope.bitmapSize.height) ? scope.bitmapSize.height : 0;
      var zeroCoordCss = priceToCoordinate(0);
      var zeroBaselineY = zeroCoordCss != null && isFinite(zeroCoordCss)
        ? zeroCoordCss * verticalPixelRatio
        : bitmapHeight;

      var visibleInputs = [];
      for (var index = self._data.visibleRange.from; index < self._data.visibleRange.to; index += 1) {
        var bar = self._data.bars[index];
        var original = bar && bar.originalData;
        var val = original ? original.value : null;
        if (typeof val !== 'number' || !isFinite(val) || val <= 0) {
          continue;
        }
        var topCoordCss = priceToCoordinate(val);
        if (topCoordCss == null || !isFinite(topCoordCss)) {
          continue;
        }
        // Lightweight Charts v5 strips color from originalData in
        // getCustomSeriesPlotRow and exposes it on the bar item as barColor.
        var barColor =
          (original && typeof original.color === 'string' && original.color) ||
          (typeof bar.barColor === 'string' && bar.barColor) ||
          (self._options && self._options.defaultColor) ||
          '#26a69a';
        visibleInputs.push({
          x: bar.x,
          value: val,
          color: barColor,
          topY: topCoordCss * verticalPixelRatio,
        });
      }

      if (visibleInputs.length === 0) {
        return;
      }

      var rects = computeVolumeDrawRects({
        bars: visibleInputs,
        barSpacing: self._data.barSpacing || 0,
        conflationFactor: self._data.conflationFactor || 1,
        horizontalPixelRatio: horizontalPixelRatio,
        verticalPixelRatio: verticalPixelRatio,
        zeroBaselineY: zeroBaselineY,
        bitmapHeight: bitmapHeight,
        style: style,
      });

      if (rects.length === 0) {
        return;
      }

      context.save();
      context.globalAlpha = opacity;
      var currentFill = '';
      for (var rIndex = 0; rIndex < rects.length; rIndex += 1) {
        var rect = rects[rIndex];
        if (rect.color !== currentFill) {
          currentFill = rect.color;
          context.fillStyle = currentFill;
        }
        context.fillRect(rect.left, rect.top, rect.width, rect.height);
      }
      context.restore();
    });
  };

  function CustomVolumePaneView() {
    this._renderer = new CustomVolumeRenderer();
  }

  CustomVolumePaneView.prototype.renderer = function () {
    return this._renderer;
  };

  CustomVolumePaneView.prototype.update = function (data, options) {
    this._renderer.update(data, options);
  };

  CustomVolumePaneView.prototype.priceValueBuilder = function (plotRow) {
    var val = plotRow && plotRow.value;
    if (typeof val !== 'number' || !isFinite(val) || val <= 0) {
      return [0];
    }
    return [0, val];
  };

  CustomVolumePaneView.prototype.isWhitespace = function (data) {
    var val = data && data.value;
    return typeof val !== 'number' || !isFinite(val) || val <= 0;
  };

  CustomVolumePaneView.prototype.defaultOptions = function () {
    return {
      color: '#26a69a',
      volumeStyle: 'columns',
      opacity: CHART_VOLUME_COLUMNS_OPACITY,
      defaultColor: '#26a69a',
      lastValueVisible: false,
      priceLineVisible: false,
    };
  };

  window.RTX5VolumeUtils = {
    resolveVolumeBarStyle: resolveVolumeBarStyle,
    shouldShowChartVolume: shouldShowChartVolume,
    getDisplayVolume: getDisplayVolume,
    formatVolumeValue: formatVolumeValue,
    computeColorContrastRatio: computeColorContrastRatio,
    resolveVolumeBarColors: resolveVolumeBarColors,
    computeVolumeDrawRects: computeVolumeDrawRects,
  };

  window.createRTX5CustomVolumePaneView = function () {
    return new CustomVolumePaneView();
  };

  window.addRTX5CustomVolumeSeries = function (chart, options) {
    var resolvedDefaultColor =
      (options && typeof options.defaultColor === 'string' && options.defaultColor) ||
      (options && typeof options.color === 'string' && options.color) ||
      '#26a69a';
    var safeOptions = Object.assign({
      priceScaleId: '',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
      volumeStyle: 'columns',
      opacity: CHART_VOLUME_COLUMNS_OPACITY,
      defaultColor: resolvedDefaultColor,
      color: resolvedDefaultColor,
      autoscaleInfoProvider: function (base) {
        var info = base();
        if (!info || !info.priceRange) {
          return info;
        }
        return Object.assign({}, info, {
          priceRange: {
            minValue: 0,
            maxValue: Math.max(info.priceRange.maxValue, 1),
          },
        });
      },
    }, options || {}, {
      defaultColor: resolvedDefaultColor,
      color: resolvedDefaultColor,
    });
    var volumeSeries = chart.addCustomSeries(window.createRTX5CustomVolumePaneView(), safeOptions);
    try {
      volumeSeries.priceScale().applyOptions({
        visible: false,
        ticksVisible: false,
        borderVisible: false,
        entireTextOnly: false,
        scaleMargins: { top: 0.87, bottom: 0 },
      });
    } catch (_scaleErr) {}
    return volumeSeries;
  };
})();
`;
