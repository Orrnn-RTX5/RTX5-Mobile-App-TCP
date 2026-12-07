/**
 * Pure geometry, monotone spline interpolation, and financial axis formatting
 * helpers for live Market News charts (`NewsEditorialArtwork`).
 *
 * Strictly zero synthetic data: every curve point passes through real broker
 * OHLCV closes, and Fritsch–Carlson monotone cubic interpolation guarantees
 * curves never overshoot local highs or lows.
 */

import type { NewsChartCandle } from './newsMarketChart';

export interface ChartPoint {
  x: number;
  y: number;
}

export interface PlottedNewsCandle {
  x: number;
  bodyY: number;
  bodyH: number;
  wickTop: number;
  wickBottom: number;
  isUp: boolean;
  volY: number;
  volH: number;
}

export interface NewsChartTimeTick {
  label: string;
  ratio: number;
}

export interface PlottedNewsChartGeometry {
  linePath: string;
  areaPath: string;
  baselineY: number;
  highY: number;
  midY: number;
  lowY: number;
  endX: number;
  endY: number;
  plotTop: number;
  plotBottom: number;
  minPrice: number;
  maxPrice: number;
  midPrice: number;
  lastClose: number;
  firstOpen: number;
  isFlat: boolean;
  hasVolume: boolean;
  slotWidth: number;
  candles: PlottedNewsCandle[];
}

export interface BuildNewsChartGeometryOptions {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  volumeBandHeight?: number;
  volumeGap?: number;
  maxVisibleCandles?: number;
  /** Scales Fritsch–Carlson tangents in (0, 1] to preserve sharp financial moves. */
  splineTension?: number;
  /** Uses only close prices for Y-scaling (ideal for clean micro sparklines). */
  scaleByCloseOnly?: boolean;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Builds a smooth SVG path through `(x, y)` points using Fritsch–Carlson
 * monotone cubic Hermite interpolation so curves never overshoot highs/lows.
 */
export function buildSmoothMonotonePath(
  points: readonly ChartPoint[],
  tension: number = 0.78,
): string {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M ${round2(points[0].x)} ${round2(points[0].y)}`;
  if (n === 2) {
    return `M ${round2(points[0].x)} ${round2(points[0].y)} L ${round2(points[1].x)} ${round2(points[1].y)}`;
  }

  const clampedTension = Math.max(0, Math.min(1, tension));
  const dx = new Array<number>(n - 1);
  const slopes = new Array<number>(n - 1);

  for (let i = 0; i < n - 1; i += 1) {
    const deltaX = points[i + 1].x - points[i].x;
    dx[i] = deltaX;
    slopes[i] = deltaX > 1e-9 ? (points[i + 1].y - points[i].y) / deltaX : 0;
  }

  const tangents = new Array<number>(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    const prev = slopes[i - 1];
    const next = slopes[i];
    if (prev * next <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangents[i] = (w1 + w2) / (w1 / prev + w2 / next);
    }
  }

  // Fritsch–Carlson monotonicity radius-3 clamp
  for (let i = 0; i < n - 1; i += 1) {
    const slope = slopes[i];
    if (Math.abs(slope) < 1e-12) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const alpha = tangents[i] / slope;
    const beta = tangents[i + 1] / slope;
    const magSq = alpha * alpha + beta * beta;
    if (magSq > 9) {
      const scale = 3 / Math.sqrt(magSq);
      tangents[i] = scale * alpha * slope;
      tangents[i + 1] = scale * beta * slope;
    }
  }

  if (clampedTension < 1) {
    for (let i = 0; i < n; i += 1) {
      tangents[i] *= clampedTension;
    }
  }

  const parts: string[] = [`M ${round2(points[0].x)} ${round2(points[0].y)}`];
  for (let i = 0; i < n - 1; i += 1) {
    const step = dx[i];
    const p0 = points[i];
    const p1 = points[i + 1];
    if (step <= 1e-9) {
      parts.push(`L ${round2(p1.x)} ${round2(p1.y)}`);
      continue;
    }
    const minY = Math.min(p0.y, p1.y);
    const maxY = Math.max(p0.y, p1.y);
    const cp1x = round2(p0.x + step / 3);
    const cp1y = round2(Math.max(minY, Math.min(maxY, p0.y + (tangents[i] * step) / 3)));
    const cp2x = round2(p1.x - step / 3);
    const cp2y = round2(Math.max(minY, Math.min(maxY, p1.y - (tangents[i + 1] * step) / 3)));
    parts.push(`C ${cp1x} ${cp1y} ${cp2x} ${cp2y} ${round2(p1.x)} ${round2(p1.y)}`);
  }

  return parts.join(' ');
}

/**
 * Computes pixel-accurate OHLCV candlestick, volume band, baseline, price rail,
 * and monotone spline curve geometry strictly from real broker candles.
 */
export function buildNewsChartGeometry(
  rawCandles: readonly NewsChartCandle[],
  options: BuildNewsChartGeometryOptions,
): PlottedNewsChartGeometry {
  const {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    volumeBandHeight = 0,
    volumeGap = 5,
    maxVisibleCandles,
    splineTension = 0.78,
    scaleByCloseOnly = false,
  } = options;

  const candles =
    maxVisibleCandles && rawCandles.length > maxVisibleCandles
      ? rawCandles.slice(rawCandles.length - maxVisibleCandles)
      : rawCandles;

  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let maxVol = 0;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const lo = scaleByCloseOnly ? c.close : c.low;
    const hi = scaleByCloseOnly ? c.close : c.high;
    if (lo < minPrice) minPrice = lo;
    if (hi > maxPrice) maxPrice = hi;
    if (c.volume > maxVol) maxVol = c.volume;
  }

  const firstOpen = candles[0].open;
  const lastClose = candles[candles.length - 1].close;

  // Include baseline `firstOpen` in close-only sparklines so the dashed open line stays on-canvas.
  if (scaleByCloseOnly) {
    if (firstOpen < minPrice) minPrice = firstOpen;
    if (firstOpen > maxPrice) maxPrice = firstOpen;
  }

  const rawSpan = maxPrice - minPrice;
  const isFlat = rawSpan <= 1e-12;
  const pricePad = !isFlat
    ? rawSpan * 0.1
    : Math.max(Math.abs(maxPrice) * 0.001, 1e-6);
  const scaleMin = minPrice - pricePad;
  const scaleMax = maxPrice + pricePad;
  const scaleSpan = Math.max(scaleMax - scaleMin, 1e-9);

  const hasVolume = volumeBandHeight > 0 && maxVol > 0;
  const effectivePadBottom = hasVolume
    ? Math.max(padBottom, volumeBandHeight + volumeGap)
    : padBottom;
  const plotTop = padTop;
  const plotBottom = Math.max(plotTop + 1, height - effectivePadBottom);
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, plotBottom - plotTop);

  const n = candles.length;
  const stepX = plotW / Math.max(1, n - 1);

  const toY = (price: number): number =>
    round2(plotTop + (1 - (price - scaleMin) / scaleSpan) * plotH);

  const closePts: ChartPoint[] = candles.map((c, idx) => ({
    x: round2(padLeft + idx * stepX),
    y: toY(c.close),
  }));

  const linePath = buildSmoothMonotonePath(closePts, splineTension);
  const areaFloor = round2(height);
  const areaPath = `${linePath} L ${closePts[n - 1].x} ${areaFloor} L ${closePts[0].x} ${areaFloor} Z`;

  const plotted: PlottedNewsCandle[] = candles.map((c, idx) => {
    const openY = toY(c.open);
    const closeY = closePts[idx].y;
    const bodyY = round2(Math.min(openY, closeY));
    const bodyH = round2(Math.max(1.4, Math.abs(closeY - openY)));
    const volRatio = hasVolume ? Math.min(1, c.volume / maxVol) : 0;
    const volH = volRatio > 0 ? round2(Math.max(1.5, volumeBandHeight * volRatio)) : 0;

    return {
      x: closePts[idx].x,
      bodyY,
      bodyH,
      wickTop: toY(c.high),
      wickBottom: toY(c.low),
      isUp: c.close >= c.open,
      volY: round2(height - volH),
      volH,
    };
  });

  const midPrice = (minPrice + maxPrice) / 2;

  return {
    linePath,
    areaPath,
    baselineY: toY(firstOpen),
    highY: toY(maxPrice),
    midY: toY(midPrice),
    lowY: toY(minPrice),
    endX: closePts[n - 1].x,
    endY: closePts[n - 1].y,
    plotTop,
    plotBottom,
    minPrice,
    maxPrice,
    midPrice,
    lastClose,
    firstOpen,
    isFlat,
    hasVolume,
    slotWidth: stepX,
    candles: plotted,
  };
}

function addThousandsCommas(integerPart: string): string {
  if (integerPart.length <= 3) return integerPart;
  return integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function hasNonZeroDigitAt(value: number, place: number): boolean {
  const fixed = Math.abs(value).toFixed(place);
  return fixed.charAt(fixed.length - 1) !== '0';
}

/**
 * Infers crisp, compact financial decimal precision directly from real OHLC prices.
 */
export function inferNewsChartDecimals(
  candles: readonly NewsChartCandle[],
): number {
  if (candles.length === 0) return 2;
  let minP = Number.POSITIVE_INFINITY;
  let maxP = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  const ref = Math.abs(candles[candles.length - 1].close);
  const span = Math.max(0, maxP - minP);

  if (ref >= 10_000) return span > 0 && span < 5 ? 2 : 1;
  if (ref >= 500) return 2;
  if (ref >= 20) {
    // JPY pairs & indices: use 3 decimals when live feed supplies non-zero fractional pips
    const hasThird = candles.some((c) => hasNonZeroDigitAt(c.close, 3));
    return hasThird || (span > 0 && span < 0.25) ? 3 : 2;
  }
  if (ref >= 0.01) {
    return span > 0 && span < 0.0008 ? 5 : 4;
  }
  return 6;
}

/**
 * Fast, locale-independent tabular price formatter for compact chart axes and badges.
 */
export function formatNewsChartPrice(price: number, decimals: number): string {
  if (!Number.isFinite(price)) return '';
  const safeDecimals = Math.max(0, Math.min(6, Math.round(decimals)));
  const sign = price < 0 ? '-' : '';
  const fixed = Math.abs(price).toFixed(safeDecimals);
  const dotIdx = fixed.indexOf('.');
  if (dotIdx === -1) {
    return `${sign}${addThousandsCommas(fixed)}`;
  }
  const intPart = fixed.slice(0, dotIdx);
  const fracPart = fixed.slice(dotIdx + 1);
  return `${sign}${addThousandsCommas(intPart)}.${fracPart}`;
}

export function formatNewsChartChangePct(changePct: number | null): string | null {
  if (changePct === null || !Number.isFinite(changePct)) return null;
  const rounded = Math.abs(changePct) < 0.005 ? 0 : changePct;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(2)}%`;
}

/**
 * Derives a concise window tag (e.g. `24H`, `4H`, `7D`, `1H`) from real candle timestamps.
 */
export function inferNewsChartWindowLabel(
  candles: readonly NewsChartCandle[],
): string {
  if (candles.length < 2) return '';
  const first = candles[0].time;
  const last = candles[candles.length - 1].time;
  if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first) {
    return '1H';
  }
  const totalSec = last - first;
  const avgStepSec = totalSec / (candles.length - 1);

  if (totalSec >= 48 * 3600) {
    const days = Math.max(2, Math.round(totalSec / 86_400));
    return `${days}D`;
  }
  if (avgStepSec >= 3000 && avgStepSec <= 4200) {
    const hours = Math.max(1, Math.round(totalSec / 3600));
    return hours >= 20 && hours <= 26 ? '24H' : `${hours}H`;
  }
  if (totalSec >= 3600) {
    const hours = Math.max(1, Math.round(totalSec / 3600));
    return `${hours}H`;
  }
  const mins = Math.max(1, Math.round(totalSec / 60));
  return `${mins}M`;
}

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Formats evenly spaced bottom time-axis labels directly from real candle epochs.
 */
export function buildNewsChartTimeTicks(
  candles: readonly NewsChartCandle[],
  count: number = 4,
): NewsChartTimeTick[] {
  const n = candles.length;
  if (n < 2 || count < 2) return [];

  const spanSec = Math.max(0, candles[n - 1].time - candles[0].time);
  const useDates = spanSec > 36 * 3600;
  const slotCount = Math.min(count, n);
  const ticks: NewsChartTimeTick[] = [];
  const seenLabels = new Set<string>();

  for (let i = 0; i < slotCount; i += 1) {
    const ratio = slotCount === 1 ? 0 : i / (slotCount - 1);
    const idx = Math.round(ratio * (n - 1));
    const epochSec = candles[idx]?.time;
    if (!Number.isFinite(epochSec) || epochSec <= 0) continue;
    const d = new Date(epochSec * 1000);
    if (!Number.isFinite(d.getTime())) continue;

    const label = useDates
      ? `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`
      : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

    if (seenLabels.has(label)) continue;
    seenLabels.add(label);
    ticks.push({ label, ratio });
  }

  return ticks;
}
