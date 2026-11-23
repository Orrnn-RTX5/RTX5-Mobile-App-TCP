// =============================================================================
// FILE: chartPreviewShared.ts
//
// Shared helpers for the small live chart previews (the phone and web versions of
// LiveChartPreview). A preview is a small chart, for example a second chart window when the chart
// screen is split, or a sample chart in chart settings. It shows candles (or a line / area),
// volume bars and the live price. Pieces in order:
// - PreviewChartType and the right-side gap constant;
// - PreviewSourceCandle: one candle (time, open, high, low, close, volume);
// - withAlpha: makes a color see-through;
// - buildVolumeDatum: one volume bar, colored like its candle;
// - sanitizePreviewCandles: drops bad candles, removes doubles and sorts by time;
// - mapPreviewCandles: turns candles into the data each chart type needs (line, candles,
//   Renko...);
// - getLastPreviewCandleSignature: a short text that changes when the newest candle changes.
// =============================================================================

// Candle check, chart color settings and chart type, the custom candle data builder, and the Renko
// brick builder (Renko draws equal-size bricks instead of time-based candles).
import { isStructurallyValidCandle } from '../../../domain/candles/core/candles';
import { ChartColorsConfig, type ChartVisualType } from '../../../state/userPreferences';
import { mapCandlesToRTX5CustomCandlestickData } from '../../../domain/candles/rendering/customCandlestickSeries';
import {
  getDisplayVolume,
  resolveVolumeBarColors,
  type ChartVolumeSettings,
} from '../../../domain/candles/rendering/chartVolume';
import { buildRenkoBricks } from '../../../domain/candles/renko';

// The chart type of a preview: the same list the main chart uses (candles, hollow, line, area,
// Renko...).
// Preview consumes the production union directly, so a new type such as Area
// cannot silently disappear from settings or an auxiliary split-chart pane.
export type PreviewChartType = ChartVisualType;

// Empty space after the newest candle, in bars (about 52 pixels at the preview's bar width).
// Keep the forming candle clear of the right price scale in the compact
// Schema & Colors preview. With the preview's 13px bar spacing this reserves
// about 52px while the horizontal live-price line still reaches its axis label.
export const LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET = 4;

/**
 * One candle: time in seconds, open, high, low and close prices, and optional volume.
 */
export type PreviewSourceCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
  closed?: boolean;
};

/**
 * Returns the same color with the given see-through level (alpha 0 = invisible, 1 = solid), as
 * rgba text. Works for rgba, rgb, 3-digit and 6-digit hex colors.
 */
export const withAlpha = (color: string | undefined, alpha: number): string => {
  // No color: use a see-through grey.
  if (!color) {
    return `rgba(148, 163, 184, ${alpha})`;
  }

  const trimmed = color.trim();

  // rgba color: keep red, green and blue, replace the alpha.
  if (trimmed.startsWith('rgba(')) {
    const parts = trimmed.slice(5, -1).split(',').map((part) => part.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }

  // rgb color: add the alpha.
  if (trimmed.startsWith('rgb(')) {
    const parts = trimmed.slice(4, -1).split(',').map((part) => part.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }

  // Hex color: expand the short form (for example "f80" becomes "ff8800") and read the three
  // parts.
  let hex = trimmed.replace('#', '');
  if (hex.length === 3) {
    hex = hex.split('').map((char) => char + char).join('');
  }

  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);

    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // Any other color format (such as a color name) is returned unchanged, without alpha.
  return trimmed;
};

/**
 * Builds one volume bar in the user's rising-candle color for a rising candle and the
 * falling-candle color for a falling one. The active (newest) bar is stronger; others are faint.
 * minValue gives tiny volumes a minimum height so they stay visible.
 */
export const buildVolumeDatum = (
  candle: Pick<PreviewSourceCandle, 'time' | 'open' | 'close' | 'volume' | 'tickVolume' | 'realVolume'>,
  colors: Partial<ChartColorsConfig> & Pick<ChartColorsConfig, 'candlesUptrend' | 'candlesDowntrend'>,
  _isActive: boolean = false,
  minValue?: number,
  options?: {
    volumeSettings?: Partial<ChartVolumeSettings>;
    chartType?: PreviewChartType | string;
  },
) => {
  const rawValue = options?.volumeSettings
    ? getDisplayVolume(candle, options.volumeSettings)
    : getDisplayVolume(candle, { showTickVolumes: true, showRealVolumes: false });
  const value = typeof minValue === 'number' ? Math.max(minValue, rawValue) : rawValue;

  if (!Number.isFinite(value) || value <= 0) {
    return { time: candle.time } as { time: number; value?: number; color?: string };
  }

  const resolvedColors = resolveVolumeBarColors(colors, options?.chartType ?? 'candles');
  const baseColor =
    candle.close >= candle.open ? resolvedColors.upColor : resolvedColors.downColor;

  return {
    time: candle.time,
    value,
    color: baseColor,
  };
};

/**
 * Cleans a candle list: drops broken candles, keeps one candle per time (the later one in the list
 * wins), and sorts from oldest to newest.
 */
export const sanitizePreviewCandles = (candles: PreviewSourceCandle[]) => {
  const sanitized = candles.filter((candle) => isStructurallyValidCandle(candle));
  const uniqueData = Array.from(new Map(sanitized.map((item) => [item.time, item])).values());
  uniqueData.sort((a, b) => a.time - b.time);

  return uniqueData;
};

/**
 * Turns candles into the data the chosen chart type needs. Renko first turns candles into bricks
 * of the given size.
 */
export const mapPreviewCandles = (
  candles: PreviewSourceCandle[],
  chartType: PreviewChartType,
  colors: Pick<ChartColorsConfig, 'candlesUptrend' | 'candlesDowntrend'>
    & Partial<Pick<ChartColorsConfig, 'hollowBody'>>,
  renkoBrickSize?: number,
) => {
  // Preview data follows the same transformation as the main chart. This
  // prevents a settings or divided-pane preview from showing raw candles when
  // the selected mode is Renko.
  const renderedCandles = chartType === 'renko'
    ? buildRenkoBricks(candles, { brickSize: renkoBrickSize })
    : candles;

  // Line and area charts: one point per candle at the close price (open, close and volume are kept
  // for coloring).
  // Line and Area consume the same close-only points; each renderer decides
  // whether to draw only the stroke or add the translucent area fill.
  if (chartType === 'line' || chartType === 'area') {
    return renderedCandles.map((item) => ({
      time: item.time,
      value: item.close,
      open: item.open,
      high: item.high,
      low: item.low,
      close: item.close,
      volume: item.volume ?? 0,
      ...('tickVolume' in item && typeof item.tickVolume === 'number' && Number.isFinite(item.tickVolume)
        ? { tickVolume: item.tickVolume }
        : {}),
      ...('realVolume' in item && typeof item.realVolume === 'number' && Number.isFinite(item.realVolume)
        ? { realVolume: item.realVolume }
        : {}),
      ...('closed' in item && typeof item.closed === 'boolean' ? { closed: item.closed } : {}),
    }));
  }

  // Candles, hollow candles and Renko: candle data with a color per candle.
  // Candles, Hollow and Renko all reach the shared OHLC body renderer. Renko's
  // caller disables wicks, while Hollow replaces only the body fill color.
  if (chartType === 'candles' || chartType === 'hollow' || chartType === 'renko') {
    // Hollow candles: use the hollow body color for both rising and falling candles.
    // Per-item colors override series options in lightweight-charts, so hollow
    // charts must bake the hollow body fill here too — otherwise the baked
    // bull/bear colors defeat the hollow style in the native preview.
    const useHollowFill = chartType === 'hollow' && typeof colors.hollowBody === 'string';

    return mapCandlesToRTX5CustomCandlestickData({
      candles: renderedCandles,
      bullishColor: useHollowFill ? (colors.hollowBody as string) : colors.candlesUptrend,
      bearishColor: useHollowFill ? (colors.hollowBody as string) : colors.candlesDowntrend,
    });
  }

  // Other chart types (such as bars): the candles as they are.
  return renderedCandles;
};

/**
 * Returns a short text built from the newest candle's values (or "empty"). When it changes, the
 * newest candle changed and the preview must redraw it.
 */
export const getLastPreviewCandleSignature = (candles: PreviewSourceCandle[]) => {
  const last = candles[candles.length - 1];
  if (!last) return 'empty';

  return [
    last.time,
    last.open,
    last.high,
    last.low,
    last.close,
    last.volume ?? 0,
    last.tickVolume ?? '',
    last.realVolume ?? '',
  ].join('|');
};
