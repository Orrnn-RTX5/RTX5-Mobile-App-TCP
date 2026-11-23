// =============================================================================
// FILE: src/domain/candles/rendering/customVolumeSeries.ts
//
// WHAT THIS FILE DOES (in simple words):
// Implements our custom Chart Volume histogram renderer as a Lightweight Charts
// v5 custom series plugin (`RTX5CustomVolumeSeries`), matching the web terminal:
// - `columns` style (Candlestick / Hollow charts): wide bars matching each
//   candle's width minus a crisp 1px gap (gap dropped when zoomed far out),
//   50% opacity, with strict non-overlapping physical pixel spans so adjacent
//   semi-transparent bars NEVER create dark overlap seams.
// - `spikes` style (Bar / Line charts): thin solid (100% opacity) vertical
//   lines centered on each candle — 1px normally, 1.5px when barSpacing >= 18,
//   never wider than 25% of barSpacing, with 1px padding above the bottom edge.
// - Zoomed-out merging: when multiple bars share the same physical pixel column,
//   keeps `Math.max(v1, v2)` and the color of whichever bar had the bigger volume.
// - Zero / small values: skips `value <= 0` / invalid values and enforces at
//   least 1 physical pixel tall for any candle with `value > 0`.
// =============================================================================

import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type {
  CustomData,
  CustomSeriesOptions,
  CustomSeriesWhitespaceData,
  ICustomSeriesPaneRenderer,
  ICustomSeriesPaneView,
  PaneRendererCustomData,
  PriceToCoordinateConverter,
} from 'lightweight-charts';
import {
  getEffectiveBitmapBarSpacing,
  getOptimalCandlestickBodyWidth,
} from './candleGeometry';
import {
  CHART_VOLUME_COLUMNS_OPACITY,
  CHART_VOLUME_SPIKES_OPACITY,
} from './chartVolume';

export type RTX5CustomVolumeStyle = 'columns' | 'spikes';

export type RTX5CustomVolumeData = CustomData<any> & {
  time: number;
  value?: number;
  color?: string;
};

export type RTX5CustomVolumeSeriesOptions = CustomSeriesOptions & {
  volumeStyle: RTX5CustomVolumeStyle;
  opacity: number;
  defaultColor: string;
};

export type ComputedVolumeDrawRect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  value: number;
  color: string;
};

const DEFAULT_CUSTOM_VOLUME_OPTIONS: RTX5CustomVolumeSeriesOptions = {
  lastValueVisible: false,
  title: '',
  priceScaleId: '',
  visible: true,
  priceLineVisible: false,
  priceLineSource: 0 as CustomSeriesOptions['priceLineSource'],
  priceLineWidth: 1,
  priceLineColor: '',
  priceLineStyle: 2 as CustomSeriesOptions['priceLineStyle'],
  baseLineVisible: false,
  baseLineColor: '#B2B5BE',
  baseLineWidth: 1,
  baseLineStyle: 0 as CustomSeriesOptions['baseLineStyle'],
  hitTestTolerance: 0,
  priceFormat: { type: 'volume', precision: 0, minMove: 1 },
  volumeStyle: 'columns',
  opacity: CHART_VOLUME_COLUMNS_OPACITY,
  defaultColor: '#26a69a',
  color: '#26a69a',
};

export type VolumeLayoutInputBar = {
  x: number;
  value: number;
  color: string;
  topY: number;
};

/**
 * Pure bitmap-space layout and pixel-column merging pass for volume bars.
 * Exported so unit tests can verify non-overlap, zoomed-out max merging,
 * spikes width clamping, 1px bottom padding, and min 1px bar height directly.
 */
export const computeVolumeDrawRects = (input: {
  bars: readonly VolumeLayoutInputBar[];
  barSpacing: number;
  conflationFactor?: number;
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
  zeroBaselineY: number;
  bitmapHeight: number;
  style: RTX5CustomVolumeStyle;
}): ComputedVolumeDrawRect[] => {
  const {
    bars,
    barSpacing,
    conflationFactor = 1,
    horizontalPixelRatio,
    verticalPixelRatio,
    zeroBaselineY,
    bitmapHeight,
    style,
  } = input;

  if (
    bars.length === 0 ||
    !Number.isFinite(horizontalPixelRatio) ||
    !Number.isFinite(verticalPixelRatio) ||
    horizontalPixelRatio <= 0 ||
    verticalPixelRatio <= 0
  ) {
    return [];
  }

  const effectiveBarSpacing = getEffectiveBitmapBarSpacing(barSpacing, conflationFactor);
  const oneHorzCssPx = Math.max(1, Math.round(horizontalPixelRatio));
  const oneVertCssPx = Math.max(1, Math.round(verticalPixelRatio));
  const spacingBmp = effectiveBarSpacing * horizontalPixelRatio;

  // Baseline sits at the bottom of the 13% volume strip; spikes leave 1px padding above bottom.
  const clampedZeroY = Math.min(bitmapHeight, Math.max(1, Math.round(zeroBaselineY)));
  const bottomY = style === 'spikes' ? Math.max(1, clampedZeroY - oneVertCssPx) : clampedZeroY;

  let barWidthBmp: number;
  let applyGap = false;
  if (style === 'spikes') {
    const baseCssWidth = effectiveBarSpacing >= 18 ? 1.5 : 1;
    const maxCssWidth = effectiveBarSpacing > 0 ? effectiveBarSpacing * 0.25 : baseCssWidth;
    const effectiveCssWidth = Math.min(baseCssWidth, maxCssWidth);
    barWidthBmp = Math.max(1, Math.round(effectiveCssWidth * horizontalPixelRatio));
  } else {
    // Columns: match candle width minus a clean 1px gap; drop gap when zoomed far out so bars remain visible.
    const candleWidthBmp = getOptimalCandlestickBodyWidth(
      effectiveBarSpacing,
      horizontalPixelRatio,
    );
    applyGap = spacingBmp >= oneHorzCssPx * 3;
    const gapBmp = applyGap ? oneHorzCssPx : 0;
    const maxNonOverlappingWidth = Math.max(1, Math.floor(spacingBmp) - gapBmp);
    barWidthBmp = Math.max(1, Math.min(candleWidthBmp, maxNonOverlappingWidth));
  }

  const merged: ComputedVolumeDrawRect[] = [];

  for (let index = 0; index < bars.length; index += 1) {
    const item = bars[index];
    if (!Number.isFinite(item.value) || item.value <= 0 || !Number.isFinite(item.topY)) {
      continue;
    }

    const rawTop = Math.round(item.topY);
    const barTop = Math.max(0, Math.min(rawTop, bottomY - 1));
    const barHeight = Math.max(1, bottomY - barTop);

    const centerX = Math.round(item.x * horizontalPixelRatio);
    let left = centerX - Math.floor(barWidthBmp / 2);
    const right = left + barWidthBmp - 1;

    if (merged.length > 0) {
      const prev = merged[merged.length - 1];

      // Same physical pixel column (or fully inside previous span): keep tallest spike and its color.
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

        // Partially overlapping adjacent bar due to subpixel rounding: shift left edge past previous bar
        // so two semi-transparent bars can NEVER double-darken a shared vertical seam.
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
      left,
      right,
      top: barTop,
      bottom: bottomY,
      width: right - left + 1,
      height: barHeight,
      value: item.value,
      color: item.color,
    });
  }

  return merged;
};

class RTX5CustomVolumeRenderer implements ICustomSeriesPaneRenderer {
  private data: PaneRendererCustomData<any, RTX5CustomVolumeData> | null = null;
  private options: RTX5CustomVolumeSeriesOptions = DEFAULT_CUSTOM_VOLUME_OPTIONS;

  public update(
    data: PaneRendererCustomData<any, RTX5CustomVolumeData>,
    options: RTX5CustomVolumeSeriesOptions,
  ) {
    this.data = data;
    this.options = options;
  }

  public draw(
    target: CanvasRenderingTarget2D,
    priceToCoordinate: PriceToCoordinateConverter,
  ) {
    if (this.data === null || this.data.visibleRange === null || this.data.bars.length === 0) {
      return;
    }

    const data = this.data;
    const visibleRange = data.visibleRange;
    if (!visibleRange) {
      return;
    }

    const rangeFrom = visibleRange.from;
    const rangeTo = visibleRange.to;
    const options = this.options;
    const style: RTX5CustomVolumeStyle = options.volumeStyle === 'spikes' ? 'spikes' : 'columns';
    const opacity =
      typeof options.opacity === 'number' && Number.isFinite(options.opacity)
        ? Math.min(1, Math.max(0, options.opacity))
        : style === 'columns'
          ? CHART_VOLUME_COLUMNS_OPACITY
          : CHART_VOLUME_SPIKES_OPACITY;

    target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
      if (!Number.isFinite(horizontalPixelRatio) || !Number.isFinite(verticalPixelRatio)) {
        return;
      }

      const zeroCoordCss = priceToCoordinate(0);
      const zeroBaselineY =
        zeroCoordCss !== null && Number.isFinite(zeroCoordCss)
          ? zeroCoordCss * verticalPixelRatio
          : bitmapSize.height;

      const visibleInputs: VolumeLayoutInputBar[] = [];
      for (let index = rangeFrom; index < rangeTo; index += 1) {
        const bar = data.bars[index];
        const original = bar.originalData;
        const val = original?.value;
        if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
          continue;
        }

        const topCoordCss = priceToCoordinate(val);
        if (topCoordCss === null || !Number.isFinite(topCoordCss)) {
          continue;
        }

        // Lightweight Charts v5 strips `color` from `originalData` in
        // `getCustomSeriesPlotRow` and exposes it on the bar item as `bar.barColor`.
        const barColor =
          (typeof original.color === 'string' && original.color) ||
          (typeof bar.barColor === 'string' && bar.barColor) ||
          options.defaultColor ||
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

      const rects = computeVolumeDrawRects({
        bars: visibleInputs,
        barSpacing: data.barSpacing,
        conflationFactor: data.conflationFactor,
        horizontalPixelRatio,
        verticalPixelRatio,
        zeroBaselineY,
        bitmapHeight: bitmapSize.height,
        style,
      });

      if (rects.length === 0) {
        return;
      }

      context.save();
      context.globalAlpha = opacity;
      let currentFill = '';
      for (let index = 0; index < rects.length; index += 1) {
        const rect = rects[index];
        if (rect.color !== currentFill) {
          currentFill = rect.color;
          context.fillStyle = currentFill;
        }
        context.fillRect(rect.left, rect.top, rect.width, rect.height);
      }
      context.restore();
    });
  }
}

class RTX5CustomVolumePaneView
  implements ICustomSeriesPaneView<any, RTX5CustomVolumeData, RTX5CustomVolumeSeriesOptions>
{
  private readonly rendererInstance = new RTX5CustomVolumeRenderer();

  public renderer() {
    return this.rendererInstance;
  }

  public update(
    data: PaneRendererCustomData<any, RTX5CustomVolumeData>,
    seriesOptions: RTX5CustomVolumeSeriesOptions,
  ) {
    this.rendererInstance.update(data, seriesOptions);
  }

  public priceValueBuilder(plotRow: RTX5CustomVolumeData) {
    const val = plotRow.value;
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
      return [0];
    }

    return [0, val];
  }

  public isWhitespace(
    data: RTX5CustomVolumeData | CustomSeriesWhitespaceData<any>,
  ): data is CustomSeriesWhitespaceData<any> {
    const val = (data as RTX5CustomVolumeData).value;
    return typeof val !== 'number' || !Number.isFinite(val) || val <= 0;
  }

  public defaultOptions() {
    return DEFAULT_CUSTOM_VOLUME_OPTIONS;
  }
}

export const buildRTX5CustomVolumeSeriesOptions = (args: {
  volumeStyle: RTX5CustomVolumeStyle;
  opacity?: number;
  defaultColor?: string;
  visible?: boolean;
}): Partial<RTX5CustomVolumeSeriesOptions> => {
  const style = args.volumeStyle === 'spikes' ? 'spikes' : 'columns';
  const opacity =
    typeof args.opacity === 'number' && Number.isFinite(args.opacity)
      ? args.opacity
      : style === 'columns'
        ? CHART_VOLUME_COLUMNS_OPACITY
        : CHART_VOLUME_SPIKES_OPACITY;

  return {
    ...DEFAULT_CUSTOM_VOLUME_OPTIONS,
    priceScaleId: '',
    priceFormat: { type: 'volume', precision: 0, minMove: 1 },
    lastValueVisible: false,
    priceLineVisible: false,
    visible: args.visible !== false,
    volumeStyle: style,
    opacity,
    defaultColor: args.defaultColor || '#26a69a',
    color: args.defaultColor || '#26a69a',
    autoscaleInfoProvider: (base: () => any) => {
      const info = base();
      if (!info || !info.priceRange) {
        return info;
      }

      return {
        ...info,
        priceRange: {
          minValue: 0,
          maxValue: Math.max(info.priceRange.maxValue, 1),
        },
      };
    },
  };
};

export const createRTX5CustomVolumePaneView = () => new RTX5CustomVolumePaneView();
