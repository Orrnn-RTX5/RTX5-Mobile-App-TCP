// =============================================================================
// FILE: src/domain/candles/rendering/chartVolume.ts
//
// WHAT THIS FILE DOES (in simple words):
// Central shared rules for Chart Volume (Tick Volumes & Real Volumes) so the
// mobile app matches the web terminal consistently across the main chart,
// split chart panes, previews, settings, and crosshair readouts:
// - Visibility rules (`shouldShowChartVolume`): shown only when
//   `(showTickVolumes || showRealVolumes)` is true AND `chartType !== 'area'`
//   (and not synthetic Renko bricks).
// - Value selection (`getDisplayVolume`): chooses `realVolume ?? 0` when only
//   Real Volumes is enabled, else `tickVolume ?? volume ?? realVolume ?? 0`.
// - Style selection (`resolveVolumeBarStyle`): `'columns'` (50% opacity) for
//   candlestick/hollow charts, `'spikes'` (100% solid thin lines) for bar/line
//   charts, `'hidden'` for area/renko.
// - Color & hollow-candle contrast resolution (`resolveVolumeBarColors`):
//   falls back to border/bar color and then chart foreground if candle fill
//   blends into the chart background (contrast ratio < 1.8).
// - Quick toggle helper (`toggleQuickChartVolume`) & integer formatting
//   (`formatVolumeValue`, e.g. `1,245`).
// =============================================================================

import type { ChartColorsConfig, ChartVisualType } from '../../../state/userPreferences/types';

export type ChartVolumeSettings = Readonly<{
  showTickVolumes: boolean;
  showRealVolumes: boolean;
}>;

export type ChartVolumeBarStyle = 'columns' | 'spikes' | 'hidden';

export type ChartVolumeCandleInput = Readonly<{
  open?: number | null;
  close?: number | null;
  volume?: number | null;
  tickVolume?: number | null;
  realVolume?: number | null;
}>;

export const CHART_VOLUME_SCALE_MARGINS = Object.freeze({
  top: 0.87,
  bottom: 0,
});

export const CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME = Object.freeze({
  top: 0.05,
  bottom: 0.28,
});

export const CHART_VOLUME_COLUMNS_OPACITY = 0.5;
export const CHART_VOLUME_SPIKES_OPACITY = 1;
export const CHART_VOLUME_MIN_CONTRAST_RATIO = 1.8;

const isNonNegativeFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * Returns true when volume should be rendered on the chart.
 * Hidden completely for Area charts (and synthetic Renko brick series).
 */
export const shouldShowChartVolume = (
  settings: Partial<ChartVolumeSettings> | null | undefined,
  chartType: ChartVisualType | string,
): boolean => {
  if (chartType === 'area' || chartType === 'renko') {
    return false;
  }

  return Boolean(settings?.showTickVolumes || settings?.showRealVolumes);
};

/**
 * Resolves the volume rendering style based on chart type:
 * - Candlestick / Hollow -> `'columns'` (wide 50%-opacity histogram bars)
 * - Bar / Line -> `'spikes'` (thin 100%-opacity vertical lines)
 * - Area / Renko -> `'hidden'`
 */
export const resolveVolumeBarStyle = (
  chartType: ChartVisualType | string,
): ChartVolumeBarStyle => {
  if (chartType === 'area' || chartType === 'renko') {
    return 'hidden';
  }

  if (chartType === 'bars' || chartType === 'line') {
    return 'spikes';
  }

  return 'columns';
};

/**
 * Selects the numeric volume to render for one candle based on active settings:
 * - If `showRealVolumes` is true and `showTickVolumes` is false: `candle.realVolume ?? 0`.
 * - Otherwise: `candle.tickVolume ?? candle.volume ?? candle.realVolume ?? 0` (finite & >= 0).
 */
export const getDisplayVolume = (
  candle: ChartVolumeCandleInput | null | undefined,
  settings: Partial<ChartVolumeSettings> | null | undefined,
): number => {
  if (!candle) {
    return 0;
  }

  const showTick = Boolean(settings?.showTickVolumes);
  const showReal = Boolean(settings?.showRealVolumes);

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
};

/**
 * Quick Volumes toggle: turns volume on/off by setting
 * `showTickVolumes = !(showTickVolumes || showRealVolumes)` and `showRealVolumes = false`.
 */
export const toggleQuickChartVolume = (
  settings: Partial<ChartVolumeSettings> | null | undefined,
): ChartVolumeSettings => ({
  showTickVolumes: !(Boolean(settings?.showTickVolumes) || Boolean(settings?.showRealVolumes)),
  showRealVolumes: false,
});

/**
 * Formats volume as a rounded integer with thousands separators (e.g., `1,245`).
 */
export const formatVolumeValue = (value: number | null | undefined): string => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return '0';
  }

  const rounded = Math.round(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

type ParsedRgba = { r: number; g: number; b: number; a: number };

const parseCssColor = (color: string | undefined | null): ParsedRgba | null => {
  if (typeof color !== 'string') return null;
  const trimmed = color.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  if (trimmed.startsWith('#')) {
    let hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].every(Number.isFinite)) {
        return { r, g, b, a };
      }
    }
    return null;
  }

  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/,
  );
  if (rgbaMatch) {
    const r = Math.min(255, Math.max(0, Number(rgbaMatch[1])));
    const g = Math.min(255, Math.max(0, Number(rgbaMatch[2])));
    const b = Math.min(255, Math.max(0, Number(rgbaMatch[3])));
    const a = rgbaMatch[4] !== undefined ? Math.min(1, Math.max(0, Number(rgbaMatch[4]))) : 1;
    if ([r, g, b, a].every(Number.isFinite)) {
      return { r, g, b, a };
    }
  }

  return null;
};

const channelToLinear = (channel: number): number => {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
};

const relativeLuminance = (rgb: { r: number; g: number; b: number }): number =>
  0.2126 * channelToLinear(rgb.r) +
  0.7152 * channelToLinear(rgb.g) +
  0.0722 * channelToLinear(rgb.b);

/**
 * Computes WCAG contrast ratio between `foregroundColor` (composited onto `backgroundColor`
 * if semi-transparent) and `backgroundColor`. Returns `1` if transparent or unparseable.
 */
export const computeColorContrastRatio = (
  foregroundColor: string | undefined | null,
  backgroundColor: string | undefined | null,
): number => {
  const fg = parseCssColor(foregroundColor);
  const bg = parseCssColor(backgroundColor);
  if (!fg || !bg || fg.a <= 0.01) {
    return 1;
  }

  const blended =
    fg.a < 1
      ? {
          r: fg.r * fg.a + bg.r * (1 - fg.a),
          g: fg.g * fg.a + bg.g * (1 - fg.a),
          b: fg.b * fg.a + bg.b * (1 - fg.a),
        }
      : fg;

  const l1 = relativeLuminance(blended);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
};

const pickContrastingVolumeColor = (
  candidates: Array<string | undefined | null>,
  backgroundColor: string,
  fallbackColor: string,
): string => {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = parseCssColor(candidate);
    if (!parsed || parsed.a <= 0.01) continue;
    if (computeColorContrastRatio(candidate, backgroundColor) >= CHART_VOLUME_MIN_CONTRAST_RATIO) {
      return candidate;
    }
  }

  return fallbackColor;
};

/**
 * Resolves the solid base up/down colors for volume bars, applying the `< 1.8`
 * background-contrast fallback chain:
 *   candle body fill -> candle border / bar color (`barUp`/`barDown`) -> chart foreground.
 * Opacity (`0.5` for columns, `1` for spikes) is applied cleanly by the volume renderer.
 */
export const resolveVolumeBarColors = (
  colors: Partial<
    Pick<
      ChartColorsConfig,
      | 'background'
      | 'foreground'
      | 'candlesUptrend'
      | 'candlesDowntrend'
      | 'hollowBody'
      | 'barsUptrend'
      | 'barsDowntrend'
    >
  >,
  chartType: ChartVisualType | string,
): { upColor: string; downColor: string; opacity: number; style: ChartVolumeBarStyle } => {
  const background = colors.background || '#000000';
  const foreground = colors.foreground || '#D1D4DC';
  const style = resolveVolumeBarStyle(chartType);
  const opacity =
    style === 'columns' ? CHART_VOLUME_COLUMNS_OPACITY : CHART_VOLUME_SPIKES_OPACITY;

  const upPrimary =
    chartType === 'hollow'
      ? colors.hollowBody
      : chartType === 'bars'
        ? colors.barsUptrend || colors.candlesUptrend
        : colors.candlesUptrend;
  const downPrimary =
    chartType === 'hollow'
      ? colors.hollowBody
      : chartType === 'bars'
        ? colors.barsDowntrend || colors.candlesDowntrend
        : colors.candlesDowntrend;

  const upColor = pickContrastingVolumeColor(
    [upPrimary, colors.barsUptrend, colors.candlesUptrend, foreground],
    background,
    foreground,
  );
  const downColor = pickContrastingVolumeColor(
    [downPrimary, colors.barsDowntrend, colors.candlesDowntrend, foreground],
    background,
    foreground,
  );

  return { upColor, downColor, opacity, style };
};
