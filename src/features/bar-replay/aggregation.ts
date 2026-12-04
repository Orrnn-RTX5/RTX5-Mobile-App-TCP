/**
 * Bar Replay validators, update-interval resolver, strict zero-future-leak clamping,
 * OHLC repair, full rebuild aggregation, and O(k) incremental aggregation.
 */

import { getTimeframePeriodSeconds, TIMEFRAME_SECONDS } from './timeframeBoundary';
import type {
  ReplayBaseTimeframe,
  ReplayCandle,
  ReplayTimeframe,
  ReplayUpdateInterval,
} from './types';

export const UPDATE_INTERVAL_SECONDS: Readonly<
  Record<Exclude<ReplayUpdateInterval, 'auto'>, number>
> = {
  M1: 60,
  M3: 180,
  M5: 300,
  M15: 900,
  M30: 1_800,
  H1: 3_600,
  H4: 14_400,
  D1: 86_400,
};

export const ORDERED_UPDATE_INTERVALS: readonly Exclude<ReplayUpdateInterval, 'auto'>[] = [
  'M1',
  'M3',
  'M5',
  'M15',
  'M30',
  'H1',
  'H4',
  'D1',
] as const;

const UNSUPPORTED_NON_TIME_CHART_TYPES = new Set<string>([
  'renko',
  'kagi',
  'point_and_figure',
  'pnf',
  'line_break',
  'range',
]);

// Supports both canonical WebTerminal names and mobile ChartVisualType aliases.
const SUPPORTED_CHART_TYPES = new Set<string>([
  'candlestick',
  'candles',
  'bar',
  'bars',
  'line',
  'area',
  'hollow_candlestick',
  'hollow',
  'heikin_ashi',
]);

const FORMULA_SYMBOL_PATTERN = /[+\-*/=()\s]/;
const VALID_SYMBOL_PATTERN = /^[A-Za-z0-9._#]+$/;

export function isChartTypeSupportedForReplay(chartType: string): boolean {
  if (typeof chartType !== 'string') return false;
  const normalized = chartType.trim().toLowerCase();
  if (!normalized || UNSUPPORTED_NON_TIME_CHART_TYPES.has(normalized)) {
    return false;
  }
  return SUPPORTED_CHART_TYPES.has(normalized);
}

export function isSymbolSupportedForReplay(symbol: string): boolean {
  if (typeof symbol !== 'string') return false;
  const trimmed = symbol.trim();
  if (trimmed.length < 1 || trimmed.length > 32) return false;
  if (FORMULA_SYMBOL_PATTERN.test(trimmed)) return false;
  return VALID_SYMBOL_PATTERN.test(trimmed);
}

export function isTimeframeSupportedForReplay(timeframe: string): timeframe is ReplayTimeframe {
  return (
    typeof timeframe === 'string' &&
    Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, timeframe)
  );
}

export function getReplayUnsupportedReason(params: {
  symbol: string;
  chartType: string;
  timeframe: string;
}): string | null {
  if (!isSymbolSupportedForReplay(params.symbol)) {
    return 'Bar Replay is unavailable for spread or formula symbols';
  }
  if (!isChartTypeSupportedForReplay(params.chartType)) {
    return 'Bar Replay is unavailable for this chart type';
  }
  if (!isTimeframeSupportedForReplay(params.timeframe)) {
    return 'Bar Replay is unavailable for this resolution';
  }
  return null;
}

export function getReplayBaseTimeframe(timeframe: ReplayTimeframe): ReplayBaseTimeframe {
  return timeframe === 'W1' || timeframe === 'MN' ? 'D1' : 'M1';
}

export function getSupportedUpdateIntervals(
  chartTimeframes: readonly ReplayTimeframe[],
): ReplayUpdateInterval[] {
  if (!chartTimeframes || chartTimeframes.length === 0) {
    return ['auto', 'M1'];
  }
  if (chartTimeframes.some((tf) => tf === 'W1' || tf === 'MN')) {
    return ['D1'];
  }

  let minTfSec = Number.POSITIVE_INFINITY;
  for (const tf of chartTimeframes) {
    const sec = TIMEFRAME_SECONDS[tf];
    if (sec < minTfSec) minTfSec = sec;
  }

  const validConcrete = ORDERED_UPDATE_INTERVALS.filter((interval) => {
    const intervalSec = UPDATE_INTERVAL_SECONDS[interval];
    if (intervalSec > minTfSec) return false;
    return chartTimeframes.every((tf) => TIMEFRAME_SECONDS[tf] % intervalSec === 0);
  });

  return ['auto', ...(validConcrete.length > 0 ? validConcrete : (['M1'] as const))];
}

export function resolveUpdateIntervalSeconds(
  interval: ReplayUpdateInterval,
  chartTimeframe: ReplayTimeframe,
): number {
  if (chartTimeframe === 'W1' || chartTimeframe === 'MN') {
    return UPDATE_INTERVAL_SECONDS.D1;
  }
  const chartSec = TIMEFRAME_SECONDS[chartTimeframe];
  if (interval === 'auto') {
    return chartSec;
  }
  const candidate = UPDATE_INTERVAL_SECONDS[interval];
  if (!Number.isFinite(candidate) || candidate > chartSec || chartSec % candidate !== 0) {
    return chartSec;
  }
  return candidate;
}

export function formatUpdateIntervalLabel(
  interval: ReplayUpdateInterval,
  chartTimeframe: ReplayTimeframe,
): string {
  if (chartTimeframe === 'W1' || chartTimeframe === 'MN') {
    return '1D';
  }
  const effective = interval === 'auto' ? chartTimeframe : interval;
  switch (effective) {
    case 'M1':
      return '1m';
    case 'M3':
      return '3m';
    case 'M5':
      return '5m';
    case 'M15':
      return '15m';
    case 'M30':
      return '30m';
    case 'H1':
      return '1h';
    case 'H4':
      return '4h';
    case 'D1':
      return '1D';
    default:
      return effective;
  }
}

function finiteVolume(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

export function repairCandleOhlc(candle: ReplayCandle): ReplayCandle {
  const open = candle.open;
  const close = candle.close;
  const high = Math.max(open, candle.high, candle.low, close);
  const low = Math.min(open, candle.high, candle.low, close);
  return {
    time: Math.floor(candle.time),
    open,
    high,
    low,
    close,
    volume: finiteVolume(candle.volume),
    ...(candle.tickVolume !== undefined ? { tickVolume: finiteVolume(candle.tickVolume) } : {}),
    ...(candle.realVolume !== undefined ? { realVolume: finiteVolume(candle.realVolume) } : {}),
    ...(candle.closed !== undefined ? { closed: candle.closed } : {}),
  };
}

function isValidOhlcBar(bar: ReplayCandle | null | undefined): bar is ReplayCandle {
  return (
    Boolean(bar) &&
    Number.isFinite(bar!.time) &&
    Number.isFinite(bar!.open) &&
    Number.isFinite(bar!.high) &&
    Number.isFinite(bar!.low) &&
    Number.isFinite(bar!.close)
  );
}

/**
 * Strictly drops any bar with `bar.time > cursorSec`, sorts ascending by timestamp,
 * deduplicates identical timestamps keeping the latest entry, and repairs OHLC bounds.
 */
export function clampCandlesToCursor(
  candles: readonly ReplayCandle[],
  cursorSec: number,
  countBack?: number,
): ReplayCandle[] {
  if (!Array.isArray(candles) || candles.length === 0 || !Number.isFinite(cursorSec)) {
    return [];
  }
  const safeCursor = Math.floor(cursorSec);
  const byTime = new Map<number, ReplayCandle>();

  for (let i = 0; i < candles.length; i += 1) {
    const raw = candles[i];
    if (!isValidOhlcBar(raw)) continue;
    const t = Math.floor(raw.time);
    if (t > safeCursor) continue;
    byTime.set(t, repairCandleOhlc({ ...raw, time: t }));
  }

  const deduped = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  if (countBack !== undefined && Number.isFinite(countBack) && countBack > 0) {
    const cap = Math.floor(countBack);
    if (deduped.length > cap) {
      return deduped.slice(deduped.length - cap);
    }
  }
  return deduped;
}

/**
 * Full rebuild aggregation from base bars (`M1` or `D1`) up to `cursorSec`.
 * Zero future leak: every base bar with `time > cursorSec` is strictly excluded.
 */
export function aggregateBaseBarsUpToCursor(
  baseBars: readonly ReplayCandle[],
  targetTimeframe: ReplayTimeframe,
  cursorSec: number,
  boundaryOffsetSeconds = 0,
): ReplayCandle[] {
  const safeCursor = Math.floor(cursorSec);
  const clamped = clampCandlesToCursor(baseBars, safeCursor);
  if (clamped.length === 0) return [];

  if (targetTimeframe === 'M1') {
    return clamped.map((bar) => ({
      ...bar,
      closed: bar.time < safeCursor,
    }));
  }

  const buckets = new Map<number, ReplayCandle>();
  for (let i = 0; i < clamped.length; i += 1) {
    const bar = clamped[i];
    const period = getTimeframePeriodSeconds(bar.time, targetTimeframe, boundaryOffsetSeconds);
    const isClosed = period.closeTime <= safeCursor;
    const existing = buckets.get(period.startTime);

    if (!existing) {
      buckets.set(period.startTime, {
        time: period.startTime,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: finiteVolume(bar.volume),
        ...(bar.tickVolume !== undefined ? { tickVolume: finiteVolume(bar.tickVolume) } : {}),
        ...(bar.realVolume !== undefined ? { realVolume: finiteVolume(bar.realVolume) } : {}),
        closed: isClosed,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume = finiteVolume(existing.volume) + finiteVolume(bar.volume);
      if (bar.tickVolume !== undefined) {
        existing.tickVolume = finiteVolume(existing.tickVolume) + finiteVolume(bar.tickVolume);
      }
      if (bar.realVolume !== undefined) {
        existing.realVolume = finiteVolume(existing.realVolume) + finiteVolume(bar.realVolume);
      }
      existing.closed = isClosed;
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.time - b.time)
    .map(repairCandleOhlc);
}

export interface IncrementalAggregationResult {
  candles: ReplayCandle[];
  changedBars: ReplayCandle[];
  appended: boolean;
}

/**
 * O(k) forward incremental aggregation mutating `targetCandles` in place to avoid
 * cloning thousands of historical bars on every high-speed (10x/30x) playback tick.
 * Closes the previous bar automatically on timeframe bucket rollover.
 */
export function applyIncrementalBaseBarsInPlace(
  targetCandles: ReplayCandle[],
  stepBaseBars: readonly ReplayCandle[],
  targetTimeframe: ReplayTimeframe,
  cursorSec: number,
  boundaryOffsetSeconds = 0,
): IncrementalAggregationResult {
  const safeCursor = Math.floor(cursorSec);
  const clampedStep = clampCandlesToCursor(stepBaseBars, safeCursor);
  if (clampedStep.length === 0) {
    return {
      candles: targetCandles,
      changedBars: [],
      appended: false,
    };
  }

  const changedByTime = new Map<number, ReplayCandle>();
  let appended = false;

  for (let i = 0; i < clampedStep.length; i += 1) {
    const bar = clampedStep[i];
    const period =
      targetTimeframe === 'M1'
        ? null
        : getTimeframePeriodSeconds(bar.time, targetTimeframe, boundaryOffsetSeconds);
    const bucketTime = period ? period.startTime : bar.time;
    const isClosed = period ? period.closeTime <= safeCursor : bar.time < safeCursor;

    const lastIdx = targetCandles.length - 1;
    const lastBar = lastIdx >= 0 ? targetCandles[lastIdx] : null;

    if (lastBar && lastBar.time === bucketTime) {
      const merged = repairCandleOhlc({
        ...lastBar,
        high: Math.max(lastBar.high, bar.high),
        low: Math.min(lastBar.low, bar.low),
        close: bar.close,
        volume: finiteVolume(lastBar.volume) + finiteVolume(bar.volume),
        ...(lastBar.tickVolume !== undefined || bar.tickVolume !== undefined
          ? {
              tickVolume: finiteVolume(lastBar.tickVolume) + finiteVolume(bar.tickVolume),
            }
          : {}),
        ...(lastBar.realVolume !== undefined || bar.realVolume !== undefined
          ? {
              realVolume: finiteVolume(lastBar.realVolume) + finiteVolume(bar.realVolume),
            }
          : {}),
        closed: isClosed,
      });
      targetCandles[lastIdx] = merged;
      changedByTime.set(bucketTime, merged);
    } else if (!lastBar || bucketTime > lastBar.time) {
      if (lastBar && !lastBar.closed) {
        const sealedPrev: ReplayCandle = { ...lastBar, closed: true };
        targetCandles[lastIdx] = sealedPrev;
        changedByTime.set(sealedPrev.time, sealedPrev);
      }
      const created = repairCandleOhlc({
        time: bucketTime,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: finiteVolume(bar.volume),
        ...(bar.tickVolume !== undefined ? { tickVolume: finiteVolume(bar.tickVolume) } : {}),
        ...(bar.realVolume !== undefined ? { realVolume: finiteVolume(bar.realVolume) } : {}),
        closed: isClosed,
      });
      targetCandles.push(created);
      changedByTime.set(bucketTime, created);
      appended = true;
    }
  }

  return {
    candles: targetCandles,
    changedBars: Array.from(changedByTime.values()).sort((a, b) => a.time - b.time),
    appended,
  };
}

/**
 * Pure O(k) forward incremental aggregation for stepping or playing forward.
 * Closes the previous bar automatically on timeframe bucket rollover.
 */
export function applyIncrementalBaseBars(
  existingChartBars: readonly ReplayCandle[],
  stepBaseBars: readonly ReplayCandle[],
  targetTimeframe: ReplayTimeframe,
  cursorSec: number,
  boundaryOffsetSeconds = 0,
): IncrementalAggregationResult {
  return applyIncrementalBaseBarsInPlace(
    existingChartBars.slice(),
    stepBaseBars,
    targetTimeframe,
    cursorSec,
    boundaryOffsetSeconds,
  );
}
