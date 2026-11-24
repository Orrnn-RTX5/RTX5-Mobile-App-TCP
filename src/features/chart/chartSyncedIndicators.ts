// =============================================================================
// FILE: src/features/chart/chartSyncedIndicators.ts
// PURPOSE: Pure TypeScript synced indicator evaluator & WebView bridge payload
//   builder for Mobile `ChartScreen.native.tsx` (`STEP-11`).
// DESIGN:
//   - Converts `WorkspaceIndicator` + `WorkspaceScript` records from
//     `workspaceSyncClient` and `sanitizedCandles` into `MobileIndicatorRenderInput`
//     series, markers, hlines, and heavy-primitive badges.
//   - Delegates 2,500-bar capping and `< 2_000_000` char WebView bridge clamping
//     to `prepareMobileWebViewIndicatorPayload`.
//   - ZERO React Native imports and ZERO hardcoded colors or fonts: fallback
//     visual colors come exclusively from `ThemeColors` passed by caller.
// =============================================================================

import {
  prepareMobileWebViewIndicatorPayload,
  resolveIndicatorPaneId,
  type WorkspaceSyncClient,
  type MobileIndicatorHLineInput,
  type MobileIndicatorMarkerInput,
  type MobileIndicatorPlotPoint,
  type MobileIndicatorPlotSeriesInput,
  type MobileIndicatorRenderInput,
  type MobileWebViewIndicatorsBridgePayload,
  type WorkspaceIndicator,
  type WorkspaceInvalidationStub,
  type WorkspaceScript,
  type WorkspaceSyncDelta,
} from '../../services/workspaceSyncClient';

export interface SyncedIndicatorCandle {
  readonly time: number | string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly tickVolume?: number;
}

export interface SyncedIndicatorPalette {
  readonly accent: string;
  readonly up: string;
  readonly down: string;
  readonly text: string;
  readonly textSub: string;
  readonly border: string;
  readonly forex: string;
  readonly crypto: string;
  readonly metal: string;
  readonly index: string;
  readonly commodity: string;
}

export interface SyncedIndicatorBuildOptions {
  readonly dataContextSig: string;
  readonly maxBars?: number;
  readonly maxBridgeChars?: number;
}

interface ParsedStyleLine {
  readonly key?: string;
  readonly color?: string;
  readonly width?: number;
  readonly style?: number;
}

const SUBPANE_CANONICAL_IDS = new Set<string>([
  'adx',
  'atr',
  'bearsPower',
  'bullsPower',
  'cci',
  'deMarker',
  'forceIndex',
  'macd',
  'momentum',
  'osma',
  'rsi',
  'rvi',
  'stochastic',
  'williamsR',
  'accumulationDistribution',
  'moneyFlowIndex',
  'onBalanceVolume',
  'standardDeviation',
  'acceleratorOscillator',
  'awesomeOscillator',
  'gatorOscillator',
  'marketFacilitationIndex',
  'volumes',
]);

const BUILTIN_ALIASES: Readonly<Record<string, { canonicalId: string; forcedMethod?: MaMethodKind }>> = {
  ma: { canonicalId: 'movingAverage' },
  sma: { canonicalId: 'movingAverage', forcedMethod: 'simple' },
  ema: { canonicalId: 'movingAverage', forcedMethod: 'exponential' },
  smma: { canonicalId: 'movingAverage', forcedMethod: 'smoothed' },
  rma: { canonicalId: 'movingAverage', forcedMethod: 'smoothed' },
  wma: { canonicalId: 'movingAverage', forcedMethod: 'linearWeighted' },
  lwma: { canonicalId: 'movingAverage', forcedMethod: 'linearWeighted' },
  movingaverage: { canonicalId: 'movingAverage' },
  moving_average: { canonicalId: 'movingAverage' },
  bb: { canonicalId: 'bollingerBands' },
  bollinger: { canonicalId: 'bollingerBands' },
  bollingerbands: { canonicalId: 'bollingerBands' },
  bollinger_bands: { canonicalId: 'bollingerBands' },
  envelopes: { canonicalId: 'envelopes' },
  ichimoku: { canonicalId: 'ichimoku' },
  psar: { canonicalId: 'parabolicSar' },
  sar: { canonicalId: 'parabolicSar' },
  parabolicsar: { canonicalId: 'parabolicSar' },
  parabolic_sar: { canonicalId: 'parabolicSar' },
  stddev: { canonicalId: 'standardDeviation' },
  stdev: { canonicalId: 'standardDeviation' },
  standarddeviation: { canonicalId: 'standardDeviation' },
  standard_deviation: { canonicalId: 'standardDeviation' },
  zigzag: { canonicalId: 'zigZag' },
  zig_zag: { canonicalId: 'zigZag' },
  adx: { canonicalId: 'adx' },
  atr: { canonicalId: 'atr' },
  bears: { canonicalId: 'bearsPower' },
  bearspower: { canonicalId: 'bearsPower' },
  bears_power: { canonicalId: 'bearsPower' },
  bulls: { canonicalId: 'bullsPower' },
  bullspower: { canonicalId: 'bullsPower' },
  bulls_power: { canonicalId: 'bullsPower' },
  cci: { canonicalId: 'cci' },
  demarker: { canonicalId: 'deMarker' },
  de_marker: { canonicalId: 'deMarker' },
  forceindex: { canonicalId: 'forceIndex' },
  force_index: { canonicalId: 'forceIndex' },
  macd: { canonicalId: 'macd' },
  momentum: { canonicalId: 'momentum' },
  osma: { canonicalId: 'osma' },
  rsi: { canonicalId: 'rsi' },
  rvi: { canonicalId: 'rvi' },
  stoch: { canonicalId: 'stochastic' },
  stochastic: { canonicalId: 'stochastic' },
  wpr: { canonicalId: 'williamsR' },
  williamsr: { canonicalId: 'williamsR' },
  williams_r: { canonicalId: 'williamsR' },
  ad: { canonicalId: 'accumulationDistribution' },
  accumulationdistribution: { canonicalId: 'accumulationDistribution' },
  accumulation_distribution: { canonicalId: 'accumulationDistribution' },
  marketprofile: { canonicalId: 'marketProfile' },
  market_profile: { canonicalId: 'marketProfile' },
  mfi: { canonicalId: 'moneyFlowIndex' },
  moneyflowindex: { canonicalId: 'moneyFlowIndex' },
  money_flow_index: { canonicalId: 'moneyFlowIndex' },
  obv: { canonicalId: 'onBalanceVolume' },
  onbalancevolume: { canonicalId: 'onBalanceVolume' },
  on_balance_volume: { canonicalId: 'onBalanceVolume' },
  volumes: { canonicalId: 'volumes' },
  volume: { canonicalId: 'volumes' },
  ac: { canonicalId: 'acceleratorOscillator' },
  acceleratoroscillator: { canonicalId: 'acceleratorOscillator' },
  accelerator_oscillator: { canonicalId: 'acceleratorOscillator' },
  alligator: { canonicalId: 'alligator' },
  ao: { canonicalId: 'awesomeOscillator' },
  awesome: { canonicalId: 'awesomeOscillator' },
  awesomeoscillator: { canonicalId: 'awesomeOscillator' },
  awesome_oscillator: { canonicalId: 'awesomeOscillator' },
  fractals: { canonicalId: 'fractals' },
  gator: { canonicalId: 'gatorOscillator' },
  gatoroscillator: { canonicalId: 'gatorOscillator' },
  gator_oscillator: { canonicalId: 'gatorOscillator' },
  bwmfi: { canonicalId: 'marketFacilitationIndex' },
  marketfacilitationindex: { canonicalId: 'marketFacilitationIndex' },
  market_facilitation_index: { canonicalId: 'marketFacilitationIndex' },
};

type MaMethodKind = 'simple' | 'exponential' | 'smoothed' | 'linearWeighted';
type ApplyToKind = 'close' | 'open' | 'high' | 'low' | 'median' | 'typical' | 'weighted';

const LINE_STYLE_MAP: Readonly<Record<string, number>> = {
  solid: 0,
  dotted: 1,
  dashed: 2,
  dashdot: 3,
  dashdotdot: 4,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asPositiveInt(value: unknown, fallback: number, min = 1, max = 5000): number {
  const num = Math.trunc(asFiniteNumber(value, fallback));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function resolveLineStyleNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(4, Math.trunc(value)));
  }
  if (typeof value === 'string') {
    const mapped = LINE_STYLE_MAP[value.trim().toLowerCase()];
    if (mapped !== undefined) return mapped;
  }
  return fallback;
}

function resolveApplyTo(inputs: Record<string, unknown>, fallback: ApplyToKind = 'close'): ApplyToKind {
  const raw = asString(inputs.applyTo ?? inputs.apply_to ?? inputs.source ?? inputs.price).toLowerCase();
  if (raw === 'open' || raw === 'high' || raw === 'low' || raw === 'close') return raw;
  if (raw === 'median' || raw === 'hl2' || raw === 'hl/2') return 'median';
  if (raw === 'typical' || raw === 'hlc3' || raw === 'hlc/3') return 'typical';
  if (raw === 'weighted' || raw === 'hlcc4' || raw === 'hlcc/4') return 'weighted';
  return fallback;
}

function resolveMaMethod(inputs: Record<string, unknown>, fallback: MaMethodKind = 'simple'): MaMethodKind {
  const raw = asString(inputs.method ?? inputs.maMethod ?? inputs.ma_method).toLowerCase();
  if (raw === 'exponential' || raw === 'ema') return 'exponential';
  if (raw === 'smoothed' || raw === 'smma' || raw === 'rma') return 'smoothed';
  if (raw === 'linearweighted' || raw === 'linear_weighted' || raw === 'lwma' || raw === 'wma') {
    return 'linearWeighted';
  }
  if (raw === 'simple' || raw === 'sma') return 'simple';
  return fallback;
}

export function normalizeBuiltinIndicatorId(
  rawId: string | null | undefined,
): { canonicalId: string; forcedMethod?: MaMethodKind } | null {
  if (!rawId) return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;
  const compact = trimmed.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (BUILTIN_ALIASES[compact]) {
    return BUILTIN_ALIASES[compact];
  }
  const noUnderscore = compact.replace(/_/g, '');
  if (BUILTIN_ALIASES[noUnderscore]) {
    return BUILTIN_ALIASES[noUnderscore];
  }
  return null;
}

export function isSubpaneIndicator(
  canonicalId: string | null,
  explicitPaneId?: string | null,
): boolean {
  const normalizedPane = asString(explicitPaneId).toLowerCase();
  if (normalizedPane === 'main' || normalizedPane === 'pane-0') {
    return false;
  }
  if (normalizedPane.startsWith('sub-') || normalizedPane.startsWith('pane-')) {
    return true;
  }
  return Boolean(canonicalId && SUBPANE_CANONICAL_IDS.has(canonicalId));
}

function normalizeBarTimeKey(time: number | string): number | string | null {
  if (typeof time === 'number') {
    return Number.isFinite(time) ? time : null;
  }
  if (typeof time === 'string' && time.trim()) {
    return time.trim();
  }
  return null;
}

function sanitizeCandleSeries(rawCandles: readonly SyncedIndicatorCandle[]): SyncedIndicatorCandle[] {
  const out: SyncedIndicatorCandle[] = [];
  let prevNumTime = -Infinity;
  let prevStrTime = '';

  for (const bar of rawCandles) {
    if (!bar) continue;
    const t = normalizeBarTimeKey(bar.time);
    if (t === null) continue;
    if (
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.close)
    ) {
      continue;
    }
    if (typeof t === 'number') {
      if (t <= prevNumTime) {
        if (t === prevNumTime && out.length > 0) {
          out[out.length - 1] = bar;
        }
        continue;
      }
      prevNumTime = t;
    } else {
      if (t === prevStrTime && out.length > 0) {
        out[out.length - 1] = bar;
        continue;
      }
      prevStrTime = t;
    }
    out.push(bar);
  }
  return out;
}

function selectPrices(candles: readonly SyncedIndicatorCandle[], applyTo: ApplyToKind): number[] {
  return candles.map((c) => {
    switch (applyTo) {
      case 'open':
        return c.open;
      case 'high':
        return c.high;
      case 'low':
        return c.low;
      case 'median':
        return (c.high + c.low) / 2;
      case 'typical':
        return (c.high + c.low + c.close) / 3;
      case 'weighted':
        return (c.high + c.low + c.close + c.close) / 4;
      case 'close':
      default:
        return c.close;
    }
  });
}

function calcSMA(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  const p = Math.max(1, period);
  let sum = 0;
  let count = 0;

  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
    if (i >= p) {
      const old = values[i - p];
      if (Number.isFinite(old)) {
        sum -= old;
        count -= 1;
      }
    }
    if (i >= p - 1 && count === p) {
      out[i] = sum / p;
    }
  }
  return out;
}

function calcEMA(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  const p = Math.max(1, period);
  const k = 2 / (p + 1);
  let ema = Number.NaN;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      seedSum = 0;
      seedCount = 0;
      ema = Number.NaN;
      continue;
    }
    if (!Number.isFinite(ema)) {
      seedSum += v;
      seedCount += 1;
      if (seedCount === p) {
        ema = seedSum / p;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

function calcSMMA(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  const p = Math.max(1, period);
  let smma = Number.NaN;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      seedSum = 0;
      seedCount = 0;
      smma = Number.NaN;
      continue;
    }
    if (!Number.isFinite(smma)) {
      seedSum += v;
      seedCount += 1;
      if (seedCount === p) {
        smma = seedSum / p;
        out[i] = smma;
      }
    } else {
      smma = (smma * (p - 1) + v) / p;
      out[i] = smma;
    }
  }
  return out;
}

function calcLWMA(values: readonly number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  const p = Math.max(1, period);
  const weightTotal = (p * (p + 1)) / 2;

  for (let i = p - 1; i < values.length; i += 1) {
    let weightedSum = 0;
    let valid = true;
    for (let j = 0; j < p; j += 1) {
      const v = values[i - p + 1 + j];
      if (!Number.isFinite(v)) {
        valid = false;
        break;
      }
      weightedSum += v * (j + 1);
    }
    if (valid) {
      out[i] = weightedSum / weightTotal;
    }
  }
  return out;
}

function calcMA(values: readonly number[], period: number, method: MaMethodKind): number[] {
  switch (method) {
    case 'exponential':
      return calcEMA(values, period);
    case 'smoothed':
      return calcSMMA(values, period);
    case 'linearWeighted':
      return calcLWMA(values, period);
    case 'simple':
    default:
      return calcSMA(values, period);
  }
}

function buildPlotPoints(
  candles: readonly SyncedIndicatorCandle[],
  values: readonly number[],
  shift = 0,
  colorResolver?: (value: number, prevValue: number | undefined, index: number) => string | undefined,
): MobileIndicatorPlotPoint[] {
  const points: MobileIndicatorPlotPoint[] = [];
  const intShift = Math.trunc(shift);

  for (let i = 0; i < candles.length; i += 1) {
    const targetIdx = i + intShift;
    if (targetIdx < 0 || targetIdx >= candles.length) continue;
    const v = values[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const prev = i > 0 ? values[i - 1] : undefined;
    const pointColor = colorResolver?.(v, Number.isFinite(prev) ? prev : undefined, i);
    points.push({
      time: candles[targetIdx].time,
      value: v,
      ...(pointColor ? { color: pointColor } : {}),
    });
  }
  return points;
}

function extractStyleLines(styleJson: Record<string, unknown>): ParsedStyleLine[] {
  const rawLines = Array.isArray(styleJson.lines) ? styleJson.lines : [];
  return rawLines
    .filter(isRecord)
    .map((line) => ({
      key: asString(line.key) || undefined,
      color: asString(line.color) || undefined,
      width: typeof line.width === 'number' && Number.isFinite(line.width) ? line.width : undefined,
      style: line.style !== undefined ? resolveLineStyleNumber(line.style) : undefined,
    }));
}

function pickLineStyle(
  lines: readonly ParsedStyleLine[],
  index: number,
  keyCandidates: readonly string[],
  fallbackColor: string,
  fallbackWidth = 2,
  fallbackStyle = 0,
): { color: string; lineWidth: number; lineStyle: number } {
  const matched =
    lines.find((line) => line.key && keyCandidates.includes(line.key)) ??
    lines[index];
  return {
    color: matched?.color || fallbackColor,
    lineWidth: matched?.width ?? fallbackWidth,
    lineStyle: matched?.style ?? fallbackStyle,
  };
}

function extractHLines(
  styleJson: Record<string, unknown>,
  fallbackColor: string,
  defaultLevels: readonly number[] = [],
): MobileIndicatorHLineInput[] {
  if (Array.isArray(styleJson.levels)) {
    return styleJson.levels
      .filter(isRecord)
      .map((lvl, idx) => ({
        id: asString(lvl.id) || `lvl-${idx}`,
        price: asFiniteNumber(lvl.value ?? lvl.price, Number.NaN),
        color: asString(lvl.color) || fallbackColor,
        lineWidth: asPositiveInt(lvl.width, 1, 1, 4),
        lineStyle: resolveLineStyleNumber(lvl.style, 2),
        title: asString(lvl.description ?? lvl.title) || undefined,
      }))
      .filter((lvl) => Number.isFinite(lvl.price));
  }
  if (Array.isArray(styleJson.hlines)) {
    return styleJson.hlines
      .filter(isRecord)
      .map((hl, idx) => ({
        id: asString(hl.id) || `hl-${idx}`,
        price: asFiniteNumber(hl.price ?? hl.value, Number.NaN),
        color: asString(hl.color) || fallbackColor,
        lineWidth: asPositiveInt(hl.lineWidth ?? hl.width, 1, 1, 4),
        lineStyle: resolveLineStyleNumber(hl.lineStyle ?? hl.style, 2),
        title: asString(hl.title) || undefined,
      }))
      .filter((hl) => Number.isFinite(hl.price));
  }
  return defaultLevels.map((price, idx) => ({
    id: `default-lvl-${idx}`,
    price,
    color: fallbackColor,
    lineWidth: 1,
    lineStyle: 2,
  }));
}

function paletteAt(palette: SyncedIndicatorPalette, idx: number): string {
  const ring = [
    palette.accent,
    palette.forex,
    palette.crypto,
    palette.metal,
    palette.index,
    palette.commodity,
  ];
  return ring[idx % ring.length];
}

function evaluateBuiltinIndicator(
  canonicalId: string,
  forcedMethod: MaMethodKind | undefined,
  inputs: Record<string, unknown>,
  styleLines: readonly ParsedStyleLine[],
  styleJson: Record<string, unknown>,
  candles: readonly SyncedIndicatorCandle[],
  palette: SyncedIndicatorPalette,
  instanceOrder: number,
): {
  plots: MobileIndicatorPlotSeriesInput[];
  hlines: MobileIndicatorHLineInput[];
  markers: MobileIndicatorMarkerInput[];
} {
  const defaultPrimary = paletteAt(palette, instanceOrder);
  const defaultSecondary = paletteAt(palette, instanceOrder + 2);
  const defaultTertiary = paletteAt(palette, instanceOrder + 4);
  const defaultLevelColor = palette.textSub;

  const plots: MobileIndicatorPlotSeriesInput[] = [];
  let markers: MobileIndicatorMarkerInput[] = [];
  let defaultLevels: number[] = [];

  if (candles.length === 0) {
    return {
      plots,
      hlines: extractHLines(styleJson, defaultLevelColor, []),
      markers,
    };
  }

  switch (canonicalId) {
    case 'movingAverage': {
      const period = asPositiveInt(inputs.period, 14, 1, 2000);
      const shift = asFiniteNumber(inputs.shift, 0);
      const method = resolveMaMethod(inputs, forcedMethod ?? 'simple');
      const applyTo = resolveApplyTo(inputs, 'close');
      const prices = selectPrices(candles, applyTo);
      const lineStyle = pickLineStyle(styleLines, 0, ['ma', 'main'], defaultPrimary);
      plots.push({
        plotId: 'main',
        title: `MA(${period})`,
        style: 'line',
        color: lineStyle.color,
        lineWidth: lineStyle.lineWidth,
        lineStyle: lineStyle.lineStyle,
        data: buildPlotPoints(candles, calcMA(prices, period, method), shift),
      });
      break;
    }

    case 'bollingerBands': {
      const period = asPositiveInt(inputs.period, 20, 2, 2000);
      const shift = asFiniteNumber(inputs.shift, 0);
      const deviations = asFiniteNumber(inputs.deviations ?? inputs.stdDev, 2);
      const applyTo = resolveApplyTo(inputs, 'close');
      const prices = selectPrices(candles, applyTo);
      const middle = calcSMA(prices, period);
      const upper = new Array<number>(prices.length).fill(Number.NaN);
      const lower = new Array<number>(prices.length).fill(Number.NaN);

      for (let i = period - 1; i < prices.length; i += 1) {
        const mean = middle[i];
        if (!Number.isFinite(mean)) continue;
        let sq = 0;
        for (let j = i - period + 1; j <= i; j += 1) {
          const diff = prices[j] - mean;
          sq += diff * diff;
        }
        const sd = Math.sqrt(sq / period);
        upper[i] = mean + deviations * sd;
        lower[i] = mean - deviations * sd;
      }

      const mainStyle = pickLineStyle(styleLines, 0, ['main', 'middle'], defaultPrimary);
      const upperStyle = pickLineStyle(styleLines, 1, ['upper'], defaultSecondary, 1);
      const lowerStyle = pickLineStyle(styleLines, 2, ['lower'], defaultSecondary, 1);
      plots.push(
        {
          plotId: 'main',
          title: 'Middle',
          style: 'line',
          ...mainStyle,
          data: buildPlotPoints(candles, middle, shift),
        },
        {
          plotId: 'upper',
          title: 'Upper',
          style: 'line',
          ...upperStyle,
          data: buildPlotPoints(candles, upper, shift),
        },
        {
          plotId: 'lower',
          title: 'Lower',
          style: 'line',
          ...lowerStyle,
          data: buildPlotPoints(candles, lower, shift),
        },
      );
      break;
    }

    case 'envelopes': {
      const period = asPositiveInt(inputs.period, 14, 1, 2000);
      const shift = asFiniteNumber(inputs.shift, 0);
      const deviation = asFiniteNumber(inputs.deviation, 0.1) / 100;
      const method = resolveMaMethod(inputs, 'simple');
      const applyTo = resolveApplyTo(inputs, 'close');
      const base = calcMA(selectPrices(candles, applyTo), period, method);
      const upper = base.map((v) => (Number.isFinite(v) ? v * (1 + deviation) : Number.NaN));
      const lower = base.map((v) => (Number.isFinite(v) ? v * (1 - deviation) : Number.NaN));
      const upperStyle = pickLineStyle(styleLines, 0, ['upper'], palette.up, 1);
      const lowerStyle = pickLineStyle(styleLines, 1, ['lower'], palette.down, 1);
      plots.push(
        { plotId: 'upper', title: 'Upper Band', style: 'line', ...upperStyle, data: buildPlotPoints(candles, upper, shift) },
        { plotId: 'lower', title: 'Lower Band', style: 'line', ...lowerStyle, data: buildPlotPoints(candles, lower, shift) },
      );
      break;
    }

    case 'rsi': {
      const period = asPositiveInt(inputs.period, 14, 1, 1000);
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'close'));
      const rsi = new Array<number>(prices.length).fill(Number.NaN);
      let avgGain = 0;
      let avgLoss = 0;

      for (let i = 1; i < prices.length; i += 1) {
        const diff = prices[i] - prices[i - 1];
        const gain = diff > 0 ? diff : 0;
        const loss = diff < 0 ? -diff : 0;
        if (i <= period) {
          avgGain += gain;
          avgLoss += loss;
          if (i === period) {
            avgGain /= period;
            avgLoss /= period;
            rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
          }
        } else {
          avgGain = (avgGain * (period - 1) + gain) / period;
          avgLoss = (avgLoss * (period - 1) + loss) / period;
          rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
        }
      }

      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      defaultLevels = [30, 70];
      plots.push({
        plotId: 'main',
        title: `RSI(${period})`,
        style: 'line',
        ...mainStyle,
        data: buildPlotPoints(candles, rsi),
      });
      break;
    }

    case 'macd':
    case 'osma': {
      const fast = asPositiveInt(inputs.fastEma ?? inputs.fast, 12, 1, 1000);
      const slow = asPositiveInt(inputs.slowEma ?? inputs.slow, 26, 2, 1000);
      const signalPeriod = asPositiveInt(
        canonicalId === 'osma'
          ? (inputs.signalSma ?? inputs.macdSma ?? inputs.signal)
          : (inputs.macdSma ?? inputs.signalSma ?? inputs.signal),
        9,
        1,
        500,
      );
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'close'));
      const fastEma = calcEMA(prices, fast);
      const slowEma = calcEMA(prices, slow);
      const macdLine = prices.map((_, i) =>
        Number.isFinite(fastEma[i]) && Number.isFinite(slowEma[i])
          ? fastEma[i] - slowEma[i]
          : Number.NaN,
      );
      const signalLine = calcSMA(macdLine, signalPeriod);
      const hist = macdLine.map((m, i) =>
        Number.isFinite(m) && Number.isFinite(signalLine[i]) ? m - signalLine[i] : Number.NaN,
      );

      if (canonicalId === 'osma') {
        const mainStyle = pickLineStyle(styleLines, 0, ['osma', 'main'], palette.accent, 2);
        plots.push({
          plotId: 'main',
          title: `OsMA(${fast},${slow},${signalPeriod})`,
          style: 'histogram',
          ...mainStyle,
          data: buildPlotPoints(candles, hist, 0, (v) => (v >= 0 ? palette.up : palette.down)),
        });
      } else {
        const mainStyle = pickLineStyle(styleLines, 0, ['macd', 'main'], defaultPrimary, 2);
        const sigStyle = pickLineStyle(styleLines, 1, ['signal'], palette.down, 1);
        plots.push(
          {
            plotId: 'hist',
            title: 'Histogram',
            style: 'histogram',
            color: mainStyle.color,
            lineWidth: mainStyle.lineWidth,
            data: buildPlotPoints(candles, hist, 0, (v) => (v >= 0 ? palette.up : palette.down)),
          },
          {
            plotId: 'main',
            title: 'MACD',
            style: 'line',
            ...mainStyle,
            data: buildPlotPoints(candles, macdLine),
          },
          {
            plotId: 'signal',
            title: 'Signal',
            style: 'line',
            ...sigStyle,
            data: buildPlotPoints(candles, signalLine),
          },
        );
      }
      break;
    }

    case 'atr': {
      const period = asPositiveInt(inputs.period, 14, 1, 1000);
      const tr = candles.map((c, i) => {
        if (i === 0) return c.high - c.low;
        const prevClose = candles[i - 1].close;
        return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
      });
      const atr = calcSMMA(tr, period);
      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      plots.push({
        plotId: 'main',
        title: `ATR(${period})`,
        style: 'line',
        ...mainStyle,
        data: buildPlotPoints(candles, atr),
      });
      break;
    }

    case 'cci': {
      const period = asPositiveInt(inputs.period, 14, 2, 1000);
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'typical'));
      const sma = calcSMA(prices, period);
      const cci = new Array<number>(prices.length).fill(Number.NaN);
      for (let i = period - 1; i < prices.length; i += 1) {
        const mean = sma[i];
        if (!Number.isFinite(mean)) continue;
        let devSum = 0;
        for (let j = i - period + 1; j <= i; j += 1) {
          devSum += Math.abs(prices[j] - mean);
        }
        const meanDev = devSum / period;
        cci[i] = meanDev === 0 ? 0 : (prices[i] - mean) / (0.015 * meanDev);
      }
      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      defaultLevels = [-100, 100];
      plots.push({
        plotId: 'main',
        title: `CCI(${period})`,
        style: 'line',
        ...mainStyle,
        data: buildPlotPoints(candles, cci),
      });
      break;
    }

    case 'momentum': {
      const period = asPositiveInt(inputs.period, 14, 1, 1000);
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'close'));
      const mom = prices.map((p, i) => {
        if (i < period) return Number.NaN;
        const base = prices[i - period];
        return base === 0 ? Number.NaN : (p / base) * 100;
      });
      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      defaultLevels = [100];
      plots.push({
        plotId: 'main',
        title: `Momentum(${period})`,
        style: 'line',
        ...mainStyle,
        data: buildPlotPoints(candles, mom),
      });
      break;
    }

    case 'standardDeviation': {
      const period = asPositiveInt(inputs.period, 20, 2, 1000);
      const shift = asFiniteNumber(inputs.shift, 0);
      const method = resolveMaMethod(inputs, 'simple');
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'close'));
      const ma = calcMA(prices, period, method);
      const stdev = new Array<number>(prices.length).fill(Number.NaN);
      for (let i = period - 1; i < prices.length; i += 1) {
        const mean = ma[i];
        if (!Number.isFinite(mean)) continue;
        let sq = 0;
        for (let j = i - period + 1; j <= i; j += 1) {
          const d = prices[j] - mean;
          sq += d * d;
        }
        stdev[i] = Math.sqrt(sq / period);
      }
      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      plots.push({
        plotId: 'main',
        title: `StdDev(${period})`,
        style: 'line',
        ...mainStyle,
        data: buildPlotPoints(candles, stdev, shift),
      });
      break;
    }

    case 'stochastic': {
      const kPeriod = asPositiveInt(inputs.kPeriod ?? inputs.k, 5, 1, 500);
      const dPeriod = asPositiveInt(inputs.dPeriod ?? inputs.d, 3, 1, 500);
      const slowing = asPositiveInt(inputs.slowing, 3, 1, 200);
      const priceField = asString(inputs.priceField).toLowerCase();
      const useCloseClose = priceField === 'closeclose' || priceField === 'close_close';
      const rawK = new Array<number>(candles.length).fill(Number.NaN);

      for (let i = kPeriod - 1; i < candles.length; i += 1) {
        let hh = -Infinity;
        let ll = Infinity;
        for (let j = i - kPeriod + 1; j <= i; j += 1) {
          const h = useCloseClose ? candles[j].close : candles[j].high;
          const l = useCloseClose ? candles[j].close : candles[j].low;
          if (h > hh) hh = h;
          if (l < ll) ll = l;
        }
        const range = hh - ll;
        rawK[i] = range === 0 ? 50 : ((candles[i].close - ll) / range) * 100;
      }

      const kValues = calcSMA(rawK, slowing);
      const dValues = calcSMA(kValues, dPeriod);
      const kStyle = pickLineStyle(styleLines, 0, ['k', 'main'], defaultPrimary);
      const dStyle = pickLineStyle(styleLines, 1, ['d', 'signal'], palette.down, 1, 2);
      defaultLevels = [20, 80];
      plots.push(
        { plotId: 'main', title: '%K', style: 'line', ...kStyle, data: buildPlotPoints(candles, kValues) },
        { plotId: 'signal', title: '%D', style: 'line', ...dStyle, data: buildPlotPoints(candles, dValues) },
      );
      break;
    }

    case 'williamsR': {
      const period = asPositiveInt(inputs.period, 14, 1, 1000);
      const wpr = new Array<number>(candles.length).fill(Number.NaN);
      for (let i = period - 1; i < candles.length; i += 1) {
        let hh = -Infinity;
        let ll = Infinity;
        for (let j = i - period + 1; j <= i; j += 1) {
          if (candles[j].high > hh) hh = candles[j].high;
          if (candles[j].low < ll) ll = candles[j].low;
        }
        const range = hh - ll;
        wpr[i] = range === 0 ? -50 : ((hh - candles[i].close) / range) * -100;
      }
      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      defaultLevels = [-20, -80];
      plots.push({
        plotId: 'main',
        title: `WPR(${period})`,
        style: 'line',
        ...mainStyle,
        data: buildPlotPoints(candles, wpr),
      });
      break;
    }

    case 'adx': {
      const period = asPositiveInt(inputs.period, 14, 2, 1000);
      const tr = new Array<number>(candles.length).fill(0);
      const plusDm = new Array<number>(candles.length).fill(0);
      const minusDm = new Array<number>(candles.length).fill(0);

      for (let i = 1; i < candles.length; i += 1) {
        const upMove = candles[i].high - candles[i - 1].high;
        const downMove = candles[i - 1].low - candles[i].low;
        plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
        minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
        const prevC = candles[i - 1].close;
        tr[i] = Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - prevC), Math.abs(candles[i].low - prevC));
      }

      const sTr = calcSMMA(tr, period);
      const sPlus = calcSMMA(plusDm, period);
      const sMinus = calcSMMA(minusDm, period);
      const plusDi = candles.map((_, i) => (sTr[i] > 0 ? (100 * sPlus[i]) / sTr[i] : Number.NaN));
      const minusDi = candles.map((_, i) => (sTr[i] > 0 ? (100 * sMinus[i]) / sTr[i] : Number.NaN));
      const dx = candles.map((_, i) => {
        const sum = plusDi[i] + minusDi[i];
        return Number.isFinite(sum) && sum > 0 ? (100 * Math.abs(plusDi[i] - minusDi[i])) / sum : Number.NaN;
      });
      const adx = calcSMMA(dx, period);

      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      const plusStyle = pickLineStyle(styleLines, 1, ['plusDi', 'plus_di'], palette.up, 1, 2);
      const minusStyle = pickLineStyle(styleLines, 2, ['minusDi', 'minus_di'], palette.down, 1, 2);
      defaultLevels = [25];
      plots.push(
        { plotId: 'main', title: `ADX(${period})`, style: 'line', ...mainStyle, data: buildPlotPoints(candles, adx) },
        { plotId: 'plusDi', title: '+DI', style: 'line', ...plusStyle, data: buildPlotPoints(candles, plusDi) },
        { plotId: 'minusDi', title: '-DI', style: 'line', ...minusStyle, data: buildPlotPoints(candles, minusDi) },
      );
      break;
    }

    case 'parabolicSar': {
      const step = Math.max(0.001, asFiniteNumber(inputs.step, 0.02));
      const maximum = Math.max(step, asFiniteNumber(inputs.maximum, 0.2));
      const sar = new Array<number>(candles.length).fill(Number.NaN);
      if (candles.length >= 2) {
        let isLong = candles[1].close >= candles[0].close;
        let af = step;
        let ep = isLong ? candles[0].high : candles[0].low;
        let currentSar = isLong ? candles[0].low : candles[0].high;
        sar[0] = currentSar;

        for (let i = 1; i < candles.length; i += 1) {
          const bar = candles[i];
          currentSar = currentSar + af * (ep - currentSar);
          if (isLong) {
            currentSar = Math.min(currentSar, candles[i - 1].low);
            if (i >= 2) currentSar = Math.min(currentSar, candles[i - 2].low);
            if (bar.low < currentSar) {
              isLong = false;
              currentSar = ep;
              ep = bar.low;
              af = step;
            } else if (bar.high > ep) {
              ep = bar.high;
              af = Math.min(maximum, af + step);
            }
          } else {
            currentSar = Math.max(currentSar, candles[i - 1].high);
            if (i >= 2) currentSar = Math.max(currentSar, candles[i - 2].high);
            if (bar.high > currentSar) {
              isLong = true;
              currentSar = ep;
              ep = bar.high;
              af = step;
            } else if (bar.low < ep) {
              ep = bar.low;
              af = Math.min(maximum, af + step);
            }
          }
          sar[i] = currentSar;
        }
      }
      const mainStyle = pickLineStyle(styleLines, 0, ['main'], defaultPrimary);
      plots.push({
        plotId: 'main',
        title: 'SAR',
        style: 'circles',
        ...mainStyle,
        data: buildPlotPoints(candles, sar),
      });
      break;
    }

    case 'ichimoku': {
      const tenkanP = asPositiveInt(inputs.tenkanSen ?? inputs.tenkan, 9, 1, 500);
      const kijunP = asPositiveInt(inputs.kijunSen ?? inputs.kijun, 26, 1, 500);
      const senkouBP = asPositiveInt(inputs.senkouSpanB ?? inputs.senkouB, 52, 1, 1000);
      const midpoint = (period: number, i: number) => {
        if (i < period - 1) return Number.NaN;
        let hh = -Infinity;
        let ll = Infinity;
        for (let j = i - period + 1; j <= i; j += 1) {
          if (candles[j].high > hh) hh = candles[j].high;
          if (candles[j].low < ll) ll = candles[j].low;
        }
        return (hh + ll) / 2;
      };
      const tenkan = candles.map((_, i) => midpoint(tenkanP, i));
      const kijun = candles.map((_, i) => midpoint(kijunP, i));
      const spanA = candles.map((_, i) =>
        Number.isFinite(tenkan[i]) && Number.isFinite(kijun[i]) ? (tenkan[i] + kijun[i]) / 2 : Number.NaN,
      );
      const spanB = candles.map((_, i) => midpoint(senkouBP, i));
      const chikou = candles.map((c) => c.close);

      const tenkanStyle = pickLineStyle(styleLines, 0, ['tenkan'], palette.down, 1);
      const kijunStyle = pickLineStyle(styleLines, 1, ['kijun'], palette.accent, 1);
      const spanAStyle = pickLineStyle(styleLines, 2, ['senkouA', 'spanA'], palette.up, 1, 2);
      const spanBStyle = pickLineStyle(styleLines, 3, ['senkouB', 'spanB'], palette.crypto, 1, 2);
      const chikouStyle = pickLineStyle(styleLines, 4, ['chikou'], palette.textSub, 1);
      plots.push(
        { plotId: 'tenkan', title: 'Tenkan', style: 'line', ...tenkanStyle, data: buildPlotPoints(candles, tenkan) },
        { plotId: 'kijun', title: 'Kijun', style: 'line', ...kijunStyle, data: buildPlotPoints(candles, kijun) },
        { plotId: 'spanA', title: 'Senkou A', style: 'line', ...spanAStyle, data: buildPlotPoints(candles, spanA, kijunP) },
        { plotId: 'spanB', title: 'Senkou B', style: 'line', ...spanBStyle, data: buildPlotPoints(candles, spanB, kijunP) },
        { plotId: 'chikou', title: 'Chikou', style: 'line', ...chikouStyle, data: buildPlotPoints(candles, chikou, -kijunP) },
      );
      break;
    }

    case 'alligator': {
      const jawsPeriod = asPositiveInt(inputs.jawsPeriod ?? inputs.jawPeriod, 13, 1, 500);
      const jawsShift = asFiniteNumber(inputs.jawsShift ?? inputs.jawShift, 8);
      const teethPeriod = asPositiveInt(inputs.teethPeriod, 8, 1, 500);
      const teethShift = asFiniteNumber(inputs.teethShift, 5);
      const lipsPeriod = asPositiveInt(inputs.lipsPeriod, 5, 1, 500);
      const lipsShift = asFiniteNumber(inputs.lipsShift, 3);
      const method = resolveMaMethod(inputs, 'smoothed');
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'median'));

      const jawStyle = pickLineStyle(styleLines, 0, ['jaws', 'jaw'], palette.accent);
      const teethStyle = pickLineStyle(styleLines, 1, ['teeth'], palette.down);
      const lipsStyle = pickLineStyle(styleLines, 2, ['lips'], palette.up);
      plots.push(
        { plotId: 'jaw', title: 'Jaws', style: 'line', ...jawStyle, data: buildPlotPoints(candles, calcMA(prices, jawsPeriod, method), jawsShift) },
        { plotId: 'teeth', title: 'Teeth', style: 'line', ...teethStyle, data: buildPlotPoints(candles, calcMA(prices, teethPeriod, method), teethShift) },
        { plotId: 'lips', title: 'Lips', style: 'line', ...lipsStyle, data: buildPlotPoints(candles, calcMA(prices, lipsPeriod, method), lipsShift) },
      );
      break;
    }

    case 'gatorOscillator': {
      const jawsPeriod = asPositiveInt(inputs.jawsPeriod ?? inputs.jawPeriod, 13, 1, 500);
      const jawsShift = asPositiveInt(inputs.jawsShift ?? inputs.jawShift, 8, 0, 100);
      const teethPeriod = asPositiveInt(inputs.teethPeriod, 8, 1, 500);
      const teethShift = asPositiveInt(inputs.teethShift, 5, 0, 100);
      const lipsPeriod = asPositiveInt(inputs.lipsPeriod, 5, 1, 500);
      const lipsShift = asPositiveInt(inputs.lipsShift, 3, 0, 100);
      const method = resolveMaMethod(inputs, 'smoothed');
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'median'));
      const jaw = calcMA(prices, jawsPeriod, method);
      const teeth = calcMA(prices, teethPeriod, method);
      const lips = calcMA(prices, lipsPeriod, method);

      const upper = candles.map((_, i) => {
        const jIdx = i - jawsShift;
        const tIdx = i - teethShift;
        if (jIdx < 0 || tIdx < 0 || !Number.isFinite(jaw[jIdx]) || !Number.isFinite(teeth[tIdx])) return Number.NaN;
        return Math.abs(jaw[jIdx] - teeth[tIdx]);
      });
      const lower = candles.map((_, i) => {
        const tIdx = i - teethShift;
        const lIdx = i - lipsShift;
        if (tIdx < 0 || lIdx < 0 || !Number.isFinite(teeth[tIdx]) || !Number.isFinite(lips[lIdx])) return Number.NaN;
        return -Math.abs(teeth[tIdx] - lips[lIdx]);
      });
      plots.push(
        {
          plotId: 'upper',
          title: 'Upper',
          style: 'histogram',
          color: palette.up,
          data: buildPlotPoints(candles, upper, 0, (v, prev) => (prev !== undefined && v < prev ? palette.down : palette.up)),
        },
        {
          plotId: 'lower',
          title: 'Lower',
          style: 'histogram',
          color: palette.down,
          data: buildPlotPoints(candles, lower, 0, (v, prev) => (prev !== undefined && Math.abs(v) < Math.abs(prev) ? palette.down : palette.up)),
        },
      );
      break;
    }

    case 'awesomeOscillator': {
      const median = selectPrices(candles, 'median');
      const fast = calcSMA(median, 5);
      const slow = calcSMA(median, 34);
      const ao = median.map((_, i) =>
        Number.isFinite(fast[i]) && Number.isFinite(slow[i]) ? fast[i] - slow[i] : Number.NaN,
      );
      plots.push({
        plotId: 'main',
        title: 'AO',
        style: 'histogram',
        color: palette.up,
        data: buildPlotPoints(candles, ao, 0, (v, prev) => (prev !== undefined && v < prev ? palette.down : palette.up)),
      });
      break;
    }

    case 'acceleratorOscillator': {
      const median = selectPrices(candles, 'median');
      const fast = calcSMA(median, 5);
      const slow = calcSMA(median, 34);
      const ao = median.map((_, i) =>
        Number.isFinite(fast[i]) && Number.isFinite(slow[i]) ? fast[i] - slow[i] : Number.NaN,
      );
      const aoSma = calcSMA(ao, 5);
      const ac = ao.map((v, i) => (Number.isFinite(v) && Number.isFinite(aoSma[i]) ? v - aoSma[i] : Number.NaN));
      plots.push({
        plotId: 'main',
        title: 'AC',
        style: 'histogram',
        color: palette.up,
        data: buildPlotPoints(candles, ac, 0, (v, prev) => (prev !== undefined && v < prev ? palette.down : palette.up)),
      });
      break;
    }

    case 'bearsPower':
    case 'bullsPower': {
      const period = asPositiveInt(inputs.period, 13, 1, 1000);
      const ema = calcEMA(selectPrices(candles, 'close'), period);
      const vals = candles.map((c, i) =>
        Number.isFinite(ema[i]) ? (canonicalId === 'bearsPower' ? c.low - ema[i] : c.high - ema[i]) : Number.NaN,
      );
      const style = pickLineStyle(styleLines, 0, ['main'], canonicalId === 'bearsPower' ? palette.down : palette.up);
      plots.push({
        plotId: 'main',
        title: canonicalId === 'bearsPower' ? `Bears(${period})` : `Bulls(${period})`,
        style: 'histogram',
        ...style,
        data: buildPlotPoints(candles, vals),
      });
      break;
    }

    case 'deMarker': {
      const period = asPositiveInt(inputs.period, 14, 1, 1000);
      const deMax = new Array<number>(candles.length).fill(0);
      const deMin = new Array<number>(candles.length).fill(0);
      for (let i = 1; i < candles.length; i += 1) {
        deMax[i] = Math.max(0, candles[i].high - candles[i - 1].high);
        deMin[i] = Math.max(0, candles[i - 1].low - candles[i].low);
      }
      const smaMax = calcSMA(deMax, period);
      const smaMin = calcSMA(deMin, period);
      const dem = candles.map((_, i) => {
        const denom = smaMax[i] + smaMin[i];
        return Number.isFinite(denom) ? (denom === 0 ? 0.5 : smaMax[i] / denom) : Number.NaN;
      });
      defaultLevels = [0.3, 0.7];
      plots.push({
        plotId: 'main',
        title: `DeM(${period})`,
        style: 'line',
        ...pickLineStyle(styleLines, 0, ['main'], defaultPrimary),
        data: buildPlotPoints(candles, dem),
      });
      break;
    }

    case 'forceIndex': {
      const period = asPositiveInt(inputs.period, 13, 1, 1000);
      const method = resolveMaMethod(inputs, 'simple');
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'close'));
      const raw = new Array<number>(candles.length).fill(Number.NaN);
      for (let i = 1; i < candles.length; i += 1) {
        const vol = candles[i].tickVolume ?? candles[i].volume ?? 1;
        raw[i] = (prices[i] - prices[i - 1]) * Math.max(1, vol);
      }
      const fi = calcMA(raw, period, method);
      plots.push({
        plotId: 'main',
        title: `Force(${period})`,
        style: 'line',
        ...pickLineStyle(styleLines, 0, ['main'], defaultPrimary),
        data: buildPlotPoints(candles, fi),
      });
      break;
    }

    case 'rvi': {
      const period = asPositiveInt(inputs.period, 10, 1, 1000);
      const num = candles.map((c, i) => {
        if (i < 3) return Number.NaN;
        const v0 = candles[i].close - candles[i].open;
        const v1 = candles[i - 1].close - candles[i - 1].open;
        const v2 = candles[i - 2].close - candles[i - 2].open;
        const v3 = candles[i - 3].close - candles[i - 3].open;
        return (v0 + 2 * v1 + 2 * v2 + v3) / 6;
      });
      const den = candles.map((c, i) => {
        if (i < 3) return Number.NaN;
        const r0 = candles[i].high - candles[i].low;
        const r1 = candles[i - 1].high - candles[i - 1].low;
        const r2 = candles[i - 2].high - candles[i - 2].low;
        const r3 = candles[i - 3].high - candles[i - 3].low;
        return (r0 + 2 * r1 + 2 * r2 + r3) / 6;
      });
      const sNum = calcSMA(num, period);
      const sDen = calcSMA(den, period);
      const rvi = candles.map((_, i) =>
        Number.isFinite(sNum[i]) && Number.isFinite(sDen[i]) && sDen[i] !== 0 ? sNum[i] / sDen[i] : Number.NaN,
      );
      const sig = candles.map((_, i) =>
        i >= 3 &&
        Number.isFinite(rvi[i]) &&
        Number.isFinite(rvi[i - 1]) &&
        Number.isFinite(rvi[i - 2]) &&
        Number.isFinite(rvi[i - 3])
          ? (rvi[i] + 2 * rvi[i - 1] + 2 * rvi[i - 2] + rvi[i - 3]) / 6
          : Number.NaN,
      );
      plots.push(
        { plotId: 'main', title: 'RVI', style: 'line', ...pickLineStyle(styleLines, 0, ['main'], palette.up), data: buildPlotPoints(candles, rvi) },
        { plotId: 'signal', title: 'Signal', style: 'line', ...pickLineStyle(styleLines, 1, ['signal'], palette.down, 1), data: buildPlotPoints(candles, sig) },
      );
      break;
    }

    case 'moneyFlowIndex': {
      const period = asPositiveInt(inputs.period, 14, 1, 1000);
      const tp = selectPrices(candles, 'typical');
      const pos = new Array<number>(candles.length).fill(0);
      const neg = new Array<number>(candles.length).fill(0);
      for (let i = 1; i < candles.length; i += 1) {
        const vol = Math.max(1, candles[i].volume ?? candles[i].tickVolume ?? 1);
        const rmf = tp[i] * vol;
        if (tp[i] > tp[i - 1]) pos[i] = rmf;
        else if (tp[i] < tp[i - 1]) neg[i] = rmf;
      }
      const mfi = new Array<number>(candles.length).fill(Number.NaN);
      for (let i = period; i < candles.length; i += 1) {
        let pSum = 0;
        let nSum = 0;
        for (let j = i - period + 1; j <= i; j += 1) {
          pSum += pos[j];
          nSum += neg[j];
        }
        mfi[i] = nSum === 0 ? 100 : 100 - 100 / (1 + pSum / nSum);
      }
      defaultLevels = [20, 80];
      plots.push({
        plotId: 'main',
        title: `MFI(${period})`,
        style: 'line',
        ...pickLineStyle(styleLines, 0, ['main'], defaultPrimary),
        data: buildPlotPoints(candles, mfi),
      });
      break;
    }

    case 'onBalanceVolume': {
      const obv = new Array<number>(candles.length).fill(0);
      const prices = selectPrices(candles, resolveApplyTo(inputs, 'close'));
      obv[0] = candles[0].volume ?? candles[0].tickVolume ?? 0;
      for (let i = 1; i < candles.length; i += 1) {
        const vol = candles[i].volume ?? candles[i].tickVolume ?? 1;
        if (prices[i] > prices[i - 1]) obv[i] = obv[i - 1] + vol;
        else if (prices[i] < prices[i - 1]) obv[i] = obv[i - 1] - vol;
        else obv[i] = obv[i - 1];
      }
      plots.push({
        plotId: 'main',
        title: 'OBV',
        style: 'line',
        ...pickLineStyle(styleLines, 0, ['main'], defaultPrimary),
        data: buildPlotPoints(candles, obv),
      });
      break;
    }

    case 'accumulationDistribution': {
      const ad = new Array<number>(candles.length).fill(0);
      let cumulative = 0;
      for (let i = 0; i < candles.length; i += 1) {
        const c = candles[i];
        const range = c.high - c.low;
        const mfm = range === 0 ? 0 : (c.close - c.low - (c.high - c.close)) / range;
        const vol = c.volume ?? c.tickVolume ?? 1;
        cumulative += mfm * Math.max(1, vol);
        ad[i] = cumulative;
      }
      plots.push({
        plotId: 'main',
        title: 'A/D',
        style: 'line',
        ...pickLineStyle(styleLines, 0, ['main'], defaultPrimary),
        data: buildPlotPoints(candles, ad),
      });
      break;
    }

    case 'marketFacilitationIndex': {
      const mfiVals = candles.map((c) => {
        const vol = Math.max(1, c.tickVolume ?? c.volume ?? 1);
        return (c.high - c.low) / vol;
      });
      plots.push({
        plotId: 'main',
        title: 'BW MFI',
        style: 'histogram',
        color: palette.up,
        data: buildPlotPoints(candles, mfiVals, 0, (v, prev) => (prev !== undefined && v < prev ? palette.down : palette.up)),
      });
      break;
    }

    case 'fractals': {
      const upColor = pickLineStyle(styleLines, 0, ['up', 'main'], palette.up).color;
      const downColor = pickLineStyle(styleLines, 1, ['down'], palette.down).color;
      const detectedMarkers: MobileIndicatorMarkerInput[] = [];
      for (let i = 2; i < candles.length - 2; i += 1) {
        const c = candles[i];
        if (
          c.high > candles[i - 1].high &&
          c.high > candles[i - 2].high &&
          c.high > candles[i + 1].high &&
          c.high > candles[i + 2].high
        ) {
          detectedMarkers.push({
            id: `fractal-up-${i}`,
            time: c.time,
            position: 'aboveBar',
            shape: 'arrowDown',
            color: downColor,
          });
        }
        if (
          c.low < candles[i - 1].low &&
          c.low < candles[i - 2].low &&
          c.low < candles[i + 1].low &&
          c.low < candles[i + 2].low
        ) {
          detectedMarkers.push({
            id: `fractal-dn-${i}`,
            time: c.time,
            position: 'belowBar',
            shape: 'arrowUp',
            color: upColor,
          });
        }
      }
      markers = detectedMarkers;
      break;
    }

    case 'zigZag': {
      const depth = asPositiveInt(inputs.depth, 12, 2, 500);
      const zigPts: MobileIndicatorPlotPoint[] = [];
      let lastDir = 0;
      let lastPivotIdx = -1;
      for (let i = depth; i < candles.length; i += 1) {
        let isHigh = true;
        let isLow = true;
        for (let j = i - depth; j <= i; j += 1) {
          if (candles[j].high > candles[i].high) isHigh = false;
          if (candles[j].low < candles[i].low) isLow = false;
        }
        if (isHigh && !isLow) {
          if (lastDir === 1 && zigPts.length > 0 && candles[i].high >= zigPts[zigPts.length - 1].value) {
            zigPts[zigPts.length - 1] = { time: candles[i].time, value: candles[i].high };
            lastPivotIdx = i;
          } else if (lastDir !== 1 && lastPivotIdx !== i) {
            zigPts.push({ time: candles[i].time, value: candles[i].high });
            lastDir = 1;
            lastPivotIdx = i;
          }
        } else if (isLow && !isHigh) {
          if (lastDir === -1 && zigPts.length > 0 && candles[i].low <= zigPts[zigPts.length - 1].value) {
            zigPts[zigPts.length - 1] = { time: candles[i].time, value: candles[i].low };
            lastPivotIdx = i;
          } else if (lastDir !== -1 && lastPivotIdx !== i) {
            zigPts.push({ time: candles[i].time, value: candles[i].low });
            lastDir = -1;
            lastPivotIdx = i;
          }
        }
      }
      plots.push({
        plotId: 'main',
        title: `ZigZag(${depth})`,
        style: 'line',
        ...pickLineStyle(styleLines, 0, ['main'], defaultTertiary),
        data: zigPts,
      });
      break;
    }

    case 'volumes': {
      // Built-in `Volumes` maps to chart display tick/real volume when desired;
      // if synced explicitly onto a sub-pane, render volume bars cleanly without
      // duplicating main-pane series.
      const vols = candles.map((c) => Math.max(0, c.tickVolume ?? c.volume ?? 0));
      plots.push({
        plotId: 'main',
        title: 'Volumes',
        style: 'histogram',
        color: palette.up,
        data: buildPlotPoints(candles, vols, 0, (_, __, idx) =>
          candles[idx].close >= candles[idx].open ? palette.up : palette.down,
        ),
      });
      break;
    }

    default:
      break;
  }

  return {
    plots,
    hlines: extractHLines(styleJson, defaultLevelColor, defaultLevels),
    markers,
  };
}

function readPrecomputedStylePlots(
  styleJson: Record<string, unknown>,
  fallbackColor: string,
): MobileIndicatorPlotSeriesInput[] {
  if (!Array.isArray(styleJson.plots)) return [];
  return styleJson.plots
    .filter(isRecord)
    .map((plot, idx) => ({
      plotId: asString(plot.plotId) || `plot-${idx}`,
      title: asString(plot.title) || undefined,
      style: asString(plot.style) || 'line',
      color: asString(plot.color) || fallbackColor,
      lineWidth: typeof plot.lineWidth === 'number' && Number.isFinite(plot.lineWidth) ? plot.lineWidth : undefined,
      lineStyle: plot.lineStyle !== undefined ? resolveLineStyleNumber(plot.lineStyle) : undefined,
      data: Array.isArray(plot.data)
        ? plot.data
            .filter(isRecord)
            .map((pt) => ({
              time: typeof pt.time === 'number' || typeof pt.time === 'string' ? pt.time : 0,
              value: asFiniteNumber(pt.value, Number.NaN),
              ...(asString(pt.color) ? { color: asString(pt.color) } : {}),
            }))
            .filter((pt) => Number.isFinite(pt.value) && (typeof pt.time === 'number' ? Number.isFinite(pt.time) : Boolean(pt.time)))
        : [],
    }));
}

function readPrecomputedMarkers(
  styleJson: Record<string, unknown>,
  fallbackColor: string,
): MobileIndicatorMarkerInput[] {
  if (!Array.isArray(styleJson.markers)) return [];
  return styleJson.markers
    .filter(isRecord)
    .filter((m) => (typeof m.time === 'number' && Number.isFinite(m.time)) || Boolean(asString(m.time)))
    .map((m, idx) => ({
      id: asString(m.id) || `marker-${idx}`,
      time: typeof m.time === 'number' ? m.time : asString(m.time),
      position: asString(m.position) || 'aboveBar',
      shape: asString(m.shape) || 'circle',
      color: asString(m.color) || fallbackColor,
      ...(asString(m.text) ? { text: asString(m.text) } : {}),
      ...(typeof m.size === 'number' && Number.isFinite(m.size) ? { size: m.size } : {}),
      ...(typeof m.price === 'number' && Number.isFinite(m.price) ? { price: m.price } : {}),
    }));
}

function resolveDesktopPrimitiveMetadata(
  styleJson: Record<string, unknown>,
): Pick<MobileIndicatorRenderInput, 'boxes' | 'tables' | 'lines' | 'labels' | 'desktopPrimitiveCounts'> {
  const boxes = Array.isArray(styleJson.boxes) ? styleJson.boxes : undefined;
  const tables = Array.isArray(styleJson.tables) ? styleJson.tables : undefined;
  const lines = Array.isArray(styleJson.drawingLines) ? styleJson.drawingLines : undefined;
  const labels = Array.isArray(styleJson.labels) ? styleJson.labels : undefined;
  const countsRec = isRecord(styleJson.desktopPrimitiveCounts) ? styleJson.desktopPrimitiveCounts : null;
  const desktopPrimitiveCounts = countsRec
    ? {
        boxes: asPositiveInt(countsRec.boxes, 0, 0, 100000),
        tables: asPositiveInt(countsRec.tables, 0, 0, 100000),
        lines: asPositiveInt(countsRec.lines, 0, 0, 100000),
        labels: asPositiveInt(countsRec.labels, 0, 0, 100000),
      }
    : undefined;
  return {
    ...(boxes ? { boxes } : {}),
    ...(tables ? { tables } : {}),
    ...(lines ? { lines } : {}),
    ...(labels ? { labels } : {}),
    ...(desktopPrimitiveCounts ? { desktopPrimitiveCounts } : {}),
  };
}

/**
 * Converts active synced `WorkspaceIndicator` records + candles into
 * `MobileIndicatorRenderInput[]` ready for `prepareMobileWebViewIndicatorPayload`.
 */
export function buildSyncedIndicatorRenderInputs(
  indicators: readonly WorkspaceIndicator[],
  scripts: readonly WorkspaceScript[],
  rawCandles: readonly SyncedIndicatorCandle[],
  palette: SyncedIndicatorPalette,
): MobileIndicatorRenderInput[] {
  const candles = sanitizeCandleSeries(rawCandles);
  const scriptById = new Map<string, WorkspaceScript>();
  for (const script of scripts) {
    if (script && !script.deleted_at) {
      scriptById.set(script.script_id, script);
    }
  }

  return indicators
    .filter((indicator) => indicator && !indicator.deleted_at)
    .map((indicator, idx) => {
      const resolvedBuiltin = normalizeBuiltinIndicatorId(indicator.builtin_id);
      const matchedScript = indicator.script_id ? scriptById.get(indicator.script_id) : undefined;
      const inputs = isRecord(indicator.inputs_json) ? indicator.inputs_json : {};
      const styleJson = isRecord(indicator.style_json) ? indicator.style_json : {};
      const styleLines = extractStyleLines(styleJson);
      const canonicalId = resolvedBuiltin?.canonicalId ?? null;
      const subpane = isSubpaneIndicator(canonicalId, indicator.pane_id);
      const paneId = subpane
        ? (asString(indicator.pane_id) && asString(indicator.pane_id) !== 'main' && asString(indicator.pane_id) !== 'pane-0'
            ? asString(indicator.pane_id)
            : resolveIndicatorPaneId(canonicalId || indicator.instance_id, false))
        : 'main';

      const defaultTitle =
        asString(styleJson.title) ||
        matchedScript?.name ||
        indicator.builtin_id ||
        canonicalId ||
        'Indicator';
      const fallbackColor = paletteAt(palette, idx);

      let plots: MobileIndicatorPlotSeriesInput[] = [];
      let hlines: MobileIndicatorHLineInput[] = [];
      let markers: MobileIndicatorMarkerInput[] = [];

      if (canonicalId) {
        const evaluated = evaluateBuiltinIndicator(
          canonicalId,
          resolvedBuiltin?.forcedMethod,
          inputs,
          styleLines,
          styleJson,
          candles,
          palette,
          idx,
        );
        plots = evaluated.plots;
        hlines = evaluated.hlines;
        markers = evaluated.markers;
      }

      const explicitPlots = readPrecomputedStylePlots(styleJson, fallbackColor);
      if (explicitPlots.length > 0) {
        plots = explicitPlots;
      }
      if (hlines.length === 0) {
        hlines = extractHLines(styleJson, palette.textSub, []);
      }
      const explicitMarkers = readPrecomputedMarkers(styleJson, palette.accent);
      if (explicitMarkers.length > 0) {
        markers = explicitMarkers;
      }

      const stretchFactor =
        typeof styleJson.stretchFactor === 'number' && Number.isFinite(styleJson.stretchFactor)
          ? styleJson.stretchFactor
          : undefined;

      return {
        instanceId: indicator.instance_id,
        title: defaultTitle,
        builtinId: indicator.builtin_id ?? null,
        scriptId: indicator.script_id ?? null,
        paneId,
        overlay: !subpane,
        visible: indicator.visible !== false,
        ...(stretchFactor !== undefined ? { stretchFactor } : {}),
        plots,
        hlines,
        markers,
        ...resolveDesktopPrimitiveMetadata(styleJson),
      };
    });
}

/**
 * Builds the clamped, `< 2_000_000`-char `SET_SYNCED_INDICATORS` bridge payload
 * consumed by `window.setSyncedIndicators(...)` inside the chart WebView.
 */
export function buildSyncedIndicatorsBridgePayload(
  indicators: readonly WorkspaceIndicator[],
  scripts: readonly WorkspaceScript[],
  candles: readonly SyncedIndicatorCandle[],
  palette: SyncedIndicatorPalette,
  options: SyncedIndicatorBuildOptions,
): MobileWebViewIndicatorsBridgePayload {
  const inputs = buildSyncedIndicatorRenderInputs(indicators, scripts, candles, palette);
  return prepareMobileWebViewIndicatorPayload(inputs, {
    dataContextSig: options.dataContextSig,
    maxBars: options.maxBars,
    maxBridgeChars: options.maxBridgeChars,
  });
}

/**
 * Extracts a normalized workspace sync payload object from an incoming
 * `BinaryTradeEventSubscriber` `EventKind = 8` message (or returns `null` for
 * unrelated trade/account channels).
 */
export function extractWorkspaceSyncEventPayload(
  rawMessage: Record<string, unknown> | null | undefined,
): WorkspaceSyncDelta | WorkspaceInvalidationStub | null {
  if (!rawMessage || typeof rawMessage !== 'object') return null;
  const channel = asString(rawMessage.channel).toLowerCase();
  const inner = isRecord(rawMessage.data) ? rawMessage.data : rawMessage;

  if (channel.startsWith('workspace_sync.') || channel.startsWith('rtx5.workspace.')) {
    return inner as unknown as WorkspaceSyncDelta | WorkspaceInvalidationStub;
  }

  const kind = asString(inner.kind).toLowerCase();
  const entityType = asString(inner.entity_type).toLowerCase();
  if (
    kind === 'workspace_invalidation' ||
    kind === 'workspace_delta' ||
    entityType === 'indicator' ||
    entityType === 'script'
  ) {
    return inner as unknown as WorkspaceSyncDelta | WorkspaceInvalidationStub;
  }

  return null;
}

export type SyncedLineStyleName = 'solid' | 'dashed' | 'dotted' | 'dashdot' | 'dashdotdot';

export interface IndicatorEditMetaLike {
  readonly id: string;
  readonly parameters: ReadonlyArray<{
    readonly key: string;
    readonly default: number | string | boolean;
  }>;
  readonly styles: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly color: string;
    readonly width: number;
    readonly style: SyncedLineStyleName;
  }>;
  readonly defaultLevels?: readonly number[];
}

export interface HydratedIndicatorLevel {
  id: string;
  value: number;
  color: string;
  width: number;
  style: SyncedLineStyleName;
  description: string;
}

export interface HydratedIndicatorStyleLine {
  key: string;
  name: string;
  color: string;
  width: number;
  style: SyncedLineStyleName;
}

export interface HydratedIndicatorVisualization {
  showInDataWindow: boolean;
  allTimeframes: boolean;
  fixedMinEnabled: boolean;
  fixedMin: number;
  fixedMaxEnabled: boolean;
  fixedMax: number;
}

export interface HydratedIndicatorEditSnapshot {
  values: Record<string, number | string | boolean>;
  styleLines: HydratedIndicatorStyleLine[];
  levels: HydratedIndicatorLevel[];
  visualization: HydratedIndicatorVisualization;
}

const REVERSE_LINE_STYLE_NAMES: Readonly<Record<number, SyncedLineStyleName>> = {
  0: 'solid',
  1: 'dotted',
  2: 'dashed',
  3: 'dashdot',
  4: 'dashdotdot',
};

function resolveLineStyleName(value: unknown, fallback: SyncedLineStyleName): SyncedLineStyleName {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return REVERSE_LINE_STYLE_NAMES[Math.trunc(value)] ?? fallback;
  }
  if (typeof value === 'string') {
    const clean = value.trim().toLowerCase();
    if (
      clean === 'solid' ||
      clean === 'dashed' ||
      clean === 'dotted' ||
      clean === 'dashdot' ||
      clean === 'dashdotdot'
    ) {
      return clean;
    }
  }
  return fallback;
}

const INPUT_ALIAS_BY_META_KEY: Readonly<Record<string, readonly string[]>> = {
  fastEma: ['fastEma', 'fast'],
  slowEma: ['slowEma', 'slow'],
  macdSma: ['macdSma', 'signalSma', 'signal'],
  signalSma: ['signalSma', 'macdSma', 'signal'],
  deviations: ['deviations', 'stdDev'],
  kPeriod: ['kPeriod', 'k'],
  dPeriod: ['dPeriod', 'd'],
  jawsPeriod: ['jawsPeriod', 'jawPeriod'],
  jawsShift: ['jawsShift', 'jawShift'],
  tenkan: ['tenkan', 'tenkanSen'],
  kijun: ['kijun', 'kijunSen'],
  senkouB: ['senkouB', 'senkouSpanB'],
  applyTo: ['applyTo', 'apply_to', 'source', 'price'],
  method: ['method', 'maMethod', 'ma_method'],
};

/**
 * Resolves navigation params when editing an active/synced indicator so
 * desktop/web builtin aliases map to their registry ID and custom `.rx5`
 * script indicators preserve `scriptId` without falling back to `'ma'`.
 */
export function buildIndicatorConfigRouteParams(indicator: WorkspaceIndicator): {
  id?: string;
  instanceId: string;
  scriptId?: string;
} {
  const rawBuiltin = typeof indicator.builtin_id === 'string' ? indicator.builtin_id.trim() : '';
  const canonicalId = rawBuiltin ? (normalizeBuiltinIndicatorId(rawBuiltin)?.canonicalId ?? rawBuiltin) : '';
  const rawScript = typeof indicator.script_id === 'string' ? indicator.script_id.trim() : '';

  return {
    ...(canonicalId ? { id: canonicalId } : {}),
    instanceId: indicator.instance_id,
    ...(rawScript ? { scriptId: rawScript } : {}),
  };
}

/**
 * Hydrates `IndicatorConfigScreen` edit state from an existing synced
 * `WorkspaceIndicator` (`inputs_json`, `style_json`, `scope_mode`, and alias
 * method/parameter names) so tapping Done never overwrites synced config with defaults.
 */
export function buildHydratedIndicatorEditSnapshot(
  meta: IndicatorEditMetaLike,
  existing: WorkspaceIndicator | null | undefined,
  rawBuiltinId: string | undefined,
  fallbackLevelColor: string,
): HydratedIndicatorEditSnapshot {
  const inputs = existing && isRecord(existing.inputs_json) ? existing.inputs_json : {};
  const styleJson = existing && isRecord(existing.style_json) ? existing.style_json : {};
  const aliasInfo = normalizeBuiltinIndicatorId(existing?.builtin_id ?? rawBuiltinId ?? meta.id);

  const values: Record<string, number | string | boolean> = {};
  for (const param of meta.parameters) {
    const candidates = INPUT_ALIAS_BY_META_KEY[param.key] ?? [param.key];
    let resolved: unknown;
    for (const candidate of candidates) {
      if (inputs[candidate] !== undefined && inputs[candidate] !== null) {
        resolved = inputs[candidate];
        break;
      }
    }

    if (param.key === 'method' && resolved === undefined && meta.id === 'movingAverage' && aliasInfo?.forcedMethod) {
      resolved = aliasInfo.forcedMethod;
    }

    if (typeof param.default === 'number') {
      values[param.key] = asFiniteNumber(resolved, param.default);
    } else if (typeof param.default === 'boolean') {
      if (typeof resolved === 'boolean') values[param.key] = resolved;
      else if (resolved === 'true') values[param.key] = true;
      else if (resolved === 'false') values[param.key] = false;
      else values[param.key] = param.default;
    } else {
      let strVal = asString(resolved);
      if (param.key === 'priceField' && strVal.toLowerCase() === 'close_close') {
        strVal = 'closeClose';
      } else if (param.key === 'priceField' && strVal.toLowerCase() === 'low_high') {
        strVal = 'lowHigh';
      } else if (param.key === 'method' && strVal) {
        strVal = resolveMaMethod({ method: strVal }, param.default as MaMethodKind);
      } else if (param.key === 'applyTo' && strVal) {
        strVal = resolveApplyTo({ applyTo: strVal }, param.default as ApplyToKind);
      }
      values[param.key] = strVal || param.default;
    }
  }

  const rawStyleLines = Array.isArray(styleJson.lines) ? styleJson.lines.filter(isRecord) : [];
  const styleLines: HydratedIndicatorStyleLine[] = meta.styles.map((baseLine, idx) => {
    const matched =
      rawStyleLines.find((entry) => asString(entry.key) === baseLine.key) ??
      rawStyleLines[idx];
    if (!matched) {
      return { ...baseLine };
    }
    return {
      key: baseLine.key,
      name: asString(matched.name ?? matched.label) || baseLine.name,
      color: asString(matched.color) || baseLine.color,
      width: asPositiveInt(matched.width, baseLine.width, 1, 5),
      style: resolveLineStyleName(matched.style, baseLine.style),
    };
  });

  const rawLevels = Array.isArray(styleJson.levels) ? styleJson.levels.filter(isRecord) : null;
  const levels: HydratedIndicatorLevel[] = rawLevels
    ? rawLevels
        .map((lvl, idx) => ({
          id: asString(lvl.id) || `lvl-${idx}-${Date.now()}`,
          value: asFiniteNumber(lvl.value ?? lvl.price, Number.NaN),
          color: asString(lvl.color) || fallbackLevelColor,
          width: asPositiveInt(lvl.width, 1, 1, 5),
          style: resolveLineStyleName(lvl.style, 'dotted'),
          description: asString(lvl.description ?? lvl.title),
        }))
        .filter((lvl) => Number.isFinite(lvl.value))
    : (meta.defaultLevels ?? []).map((value, idx) => ({
        id: `lvl-def-${idx}-${Date.now()}`,
        value,
        color: fallbackLevelColor,
        width: 1,
        style: 'dotted' as const,
        description: '',
      }));

  const rawViz = isRecord(styleJson.visualization) ? styleJson.visualization : {};
  const visualization: HydratedIndicatorVisualization = {
    showInDataWindow: typeof rawViz.showInDataWindow === 'boolean' ? rawViz.showInDataWindow : true,
    allTimeframes:
      existing?.scope_mode === 'symbol_all_tf'
        ? true
        : typeof rawViz.allTimeframes === 'boolean'
          ? rawViz.allTimeframes
          : true,
    fixedMinEnabled: typeof rawViz.fixedMinEnabled === 'boolean' ? rawViz.fixedMinEnabled : false,
    fixedMin: asFiniteNumber(rawViz.fixedMin, 0),
    fixedMaxEnabled: typeof rawViz.fixedMaxEnabled === 'boolean' ? rawViz.fixedMaxEnabled : false,
    fixedMax: asFiniteNumber(rawViz.fixedMax, 100),
  };

  return {
    values,
    styleLines,
    levels,
    visualization,
  };
}

/**
 * Ensures toggling built-in `Volumes` never creates duplicate `sub-volumes`
 * indicator instances for the same `(symbol, timeframe)` scope.
 */
export async function ensureSingleVolumesIndicatorInstance(
  client: Pick<WorkspaceSyncClient, 'getActiveIndicators' | 'upsertIndicator'>,
  params: {
    readonly symbol: string;
    readonly timeframe: string;
  },
): Promise<{ readonly action: 'reused' | 'upserted'; readonly indicator: WorkspaceIndicator }> {
  const existing = client
    .getActiveIndicators({ symbol: params.symbol, timeframe: params.timeframe })
    .find(
      (ind) =>
        (ind.builtin_id ?? '').trim().toLowerCase() === 'volumes' ||
        ind.pane_id.trim().toLowerCase() === 'sub-volumes',
    );

  if (existing && existing.visible !== false) {
    return { action: 'reused', indicator: existing };
  }

  const indicator = await client.upsertIndicator({
    ...(existing
      ? {
          instanceId: existing.instance_id,
          baseEntityRev: existing.entity_rev,
          scopeMode: existing.scope_mode,
          paneId: existing.pane_id || 'sub-volumes',
        }
      : {
          scopeMode: 'symbol_tf',
          paneId: 'sub-volumes',
        }),
    symbol: params.symbol,
    timeframe: params.timeframe,
    builtinId: 'volumes',
    visible: true,
  });

  return { action: 'upserted', indicator };
}
