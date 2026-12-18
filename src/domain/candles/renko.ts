// =============================================================================
// FILE: src/domain/candles/renko.ts
//
// WHAT THIS FILE DOES (in simple words):
// Converts normal time-based OHLC candles into price-based Renko bricks. Unlike
// regular candlesticks (which draw a new bar every minute/hour), a Renko chart
// ignores time and only draws a new equal-sized "brick" whenever price moves up
// or down by a set box size — filtering out small sideways market noise.
//
// HOW IT WORKS:
// 1. Cleans, deduplicates, and sorts incoming candles chronologically.
// 2. Picks a brick size: either the caller's manual size, or an automatic size
//    calculated from recent volatility using Wilder's 14-period ATR (Average
//    True Range), rounded to the broker's minimum price step.
// 3. Walks closing prices using the classic 2-box reversal rule (1 brick move
//    continues the trend; 2 full bricks opposite are required to reverse).
// 4. Appends an optional live "projection" brick tracking the current price so
//    the chart's live price line always matches the latest tick.
// 5. Assigns strictly increasing synthetic timestamps so Lightweight Charts can
//    plot multiple bricks created by a single big candle.
//
// WORDS USED:
// - ATR (Average True Range): A standard measure of how far a symbol typically
//   moves per candle, including gaps between candles.
// - Projection brick: The final unfinished brick moving live with current price.
// =============================================================================

import { validateCandle } from './core/candleValidator';

/**
 * Converts chronological OHLC candles into price-driven Renko bricks.
 * `time` is made strictly increasing for Lightweight Charts, while
 * `sourceTime` preserves the candle timestamp that produced each brick.
 */
export const DEFAULT_RENKO_ATR_PERIOD = 14;
export const MAX_RENKO_BRICKS = 10_000;

const DEFAULT_RENKO_PRICE_FRACTION = 0.001;
const MIN_SYNTHETIC_TIME_STEP = 0.000001;
const PRICE_PRECISION_DIGITS = 15;
const MAX_WILDER_ATR_CACHE_ENTRIES = 16;
const MAX_RENKO_PREFIX_CACHE_ENTRIES = 4;

// Exact powers of 10 in IEEE-754 double precision (10^0 .. 10^22).
const POW10_TABLE: readonly number[] = [
  1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11,
  1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

const POW10_SIG_LOW = POW10_TABLE[PRICE_PRECISION_DIGITS - 1]; // 1e14
const POW10_SIG_HIGH = POW10_TABLE[PRICE_PRECISION_DIGITS]; // 1e15

// Input candle shape accepted by the Renko builder (standard OHLCV fields).
export type RenkoSourceCandle = Readonly<{
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}>;

export type RenkoBrick = {
  /** A Lightweight Charts-compatible, strictly increasing Unix-seconds key. */
  time: number;

  /** Timestamp of the source candle whose close produced this brick. */
  sourceTime: number;
  open: number;
  high: number;
  low: number;
  close: number;

  /** Kept for the shared OHLC data shape; Renko does not render a volume pane. */
  volume: number;

  /** True only for the final forming brick that follows the newest live close. */
  isProjection: boolean;
};

export type ResolveRenkoBrickSizeOptions = Readonly<{
  atrPeriod?: number;
  minimumPriceIncrement?: number;
}>;

export type RenkoBrickSizeResolution = Readonly<{
  brickSize: number;
  source: 'atr' | 'minimum_increment' | 'price_fraction' | 'unavailable';
}>;

export type BuildRenkoBricksOptions = ResolveRenkoBrickSizeOptions & Readonly<{
  brickSize?: number;
  includeProjection?: boolean;
}>;

type NormalizedRenkoSourceCandle = Required<RenkoSourceCandle>;

type DraftRenkoBrick = Omit<RenkoBrick, 'time'>;

type RenkoDirection = -1 | 0 | 1;

type CompletedRenkoRun = Readonly<{
  source: NormalizedRenkoSourceCandle;
  firstOpen: number;
  firstClose: number;
  direction: Exclude<RenkoDirection, 0>;
  count: number;
  finalClose: number;
}>;

const isPositiveFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

// Fast arithmetic rounding to `PRICE_PRECISION_DIGITS` (15) significant figures,
// avoiding per-brick `toPrecision()` string allocation + `Number.parseFloat()`.
const normalizePrice = (value: number): number => {
  if (value === 0) {
    return 0;
  }

  if (!Number.isFinite(value)) {
    return value;
  }

  const isNegative = value < 0;
  const abs = isNegative ? -value : value;
  const mag = Math.floor(Math.log10(abs));
  let shift = PRICE_PRECISION_DIGITS - 1 - mag;

  if (shift >= 0 && shift <= 22) {
    let factor = POW10_TABLE[shift];
    let scaled = abs * factor;

    // Correct any 1-ULP `Math.log10` boundary drift so `scaled` sits in [1e14, 1e15).
    if (scaled >= POW10_SIG_HIGH && shift > 0) {
      shift -= 1;
      factor = POW10_TABLE[shift];
      scaled = abs * factor;
    } else if (scaled < POW10_SIG_LOW && shift < 22) {
      shift += 1;
      factor = POW10_TABLE[shift];
      scaled = abs * factor;
    }

    if (scaled >= POW10_SIG_LOW && scaled < POW10_SIG_HIGH) {
      const rounded = Math.round(scaled) / factor;
      return isNegative ? -rounded : rounded;
    }
  } else if (shift < 0 && -shift <= 22) {
    const factor = POW10_TABLE[-shift];
    const scaled = abs / factor;
    if (scaled >= POW10_SIG_LOW && scaled < POW10_SIG_HIGH) {
      const rounded = Math.round(scaled) * factor;
      return isNegative ? -rounded : rounded;
    }
  }

  return Number.parseFloat(value.toPrecision(PRICE_PRECISION_DIGITS));
};

const normalizeAtrPeriod = (value: number | undefined): number => {
  if (!isPositiveFiniteNumber(value)) {
    return DEFAULT_RENKO_ATR_PERIOD;
  }

  return Math.max(1, Math.min(MAX_RENKO_BRICKS, Math.floor(value)));
};

const normalizeMinimumPriceIncrement = (value: number | undefined): number | null =>
  isPositiveFiniteNumber(value) ? normalizePrice(value) : null;

// Picks the broker's smallest tradable price step from candidate metadata fields,
// falling back to the chart's displayed decimal step if none are valid.
export const resolveRenkoMinimumPriceIncrement = (
  candidates: readonly unknown[],
  fallback: number,
): number => {
  // Broker payloads expose the same price grid under several field names.
  // Use the first valid value, then fall back to the displayed decimal step.
  for (const candidate of candidates) {
    if (
      (typeof candidate !== 'number' && typeof candidate !== 'string')
      || String(candidate).trim().length === 0
    ) {
      continue;
    }

    const numeric = Number(candidate);
    if (isPositiveFiniteNumber(numeric)) {
      return normalizePrice(numeric);
    }
  }

  return isPositiveFiniteNumber(fallback) ? normalizePrice(fallback) : 0;
};

// Snap an ATR/manual box size to the broker's tradable price grid and never
// let a valid result become smaller than one price increment.
const roundBrickSizeToIncrement = (
  value: number,
  minimumPriceIncrement: number | null,
): number => {
  if (!isPositiveFiniteNumber(value)) {
    return minimumPriceIncrement ?? 0;
  }

  if (minimumPriceIncrement === null) {
    return normalizePrice(value);
  }

  const incrementCount = Math.max(1, Math.round(value / minimumPriceIncrement));

  return normalizePrice(incrementCount * minimumPriceIncrement);
};

// Cleans incoming source candles: drops invalid OHLC entries, deduplicates by
// timestamp (keeping the latest), and returns them sorted oldest-to-newest.
const normalizeSourceCandles = (
  candles: readonly RenkoSourceCandle[],
): readonly NormalizedRenkoSourceCandle[] => {
  if (!Array.isArray(candles) || candles.length === 0) {
    return [];
  }

  // Fast path: live stream & history arrays are already valid, strictly sorted
  // chronologically, and carry finite non-negative volumes. Verify in a single
  // linear pass and return directly with zero Map/clone/sort allocations.
  let previousTime = Number.NEGATIVE_INFINITY;
  let allCanonical = true;
  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    if (
      !validateCandle(candle)
      || candle.time <= previousTime
      || typeof candle.volume !== 'number'
      || !Number.isFinite(candle.volume)
      || candle.volume < 0
    ) {
      allCanonical = false;
      break;
    }

    previousTime = candle.time;
  }

  if (allCanonical) {
    return candles as readonly NormalizedRenkoSourceCandle[];
  }

  // Drop malformed OHLC rows and keep only the newest row for each timestamp;
  // the brick builder must always receive one ordered canonical price path.
  const byTime = new Map<number, NormalizedRenkoSourceCandle>();
  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    if (!validateCandle(candle)) {
      continue;
    }

    byTime.set(candle.time, {
      time: candle.time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume:
        typeof candle.volume === 'number' && Number.isFinite(candle.volume) && candle.volume >= 0
          ? candle.volume
          : 0,
    });
  }

  return Array.from(byTime.values()).sort((left, right) => left.time - right.time);
};

type CachedWilderAtrEntry = Readonly<{
  firstHigh: number;
  firstLow: number;
  midTime: number;
  midHigh: number;
  midLow: number;
  midClose: number;
  lastHigh: number;
  lastLow: number;
  atr: number;
}>;

const wilderAtrCache = new Map<string, CachedWilderAtrEntry>();

// Computes Wilder's ATR over `candles[0..completedCount - 1]` in a single pass
// with zero intermediate array allocations, caching by `(completedCount, period,
// firstTime, lastCompletedTime)` so live ticks on the forming candle hit O(1).
const calculateCompletedWilderAtr = (
  candles: readonly NormalizedRenkoSourceCandle[],
  completedCount: number,
  period: number,
): number => {
  if (completedCount <= 0) {
    return 0;
  }

  const first = candles[0];
  const lastCompleted = candles[completedCount - 1];
  const mid = candles[completedCount >> 1];
  const cacheKey = `${completedCount}:${period}:${first.time}:${lastCompleted.time}:${first.close}:${lastCompleted.close}`;
  const cached = wilderAtrCache.get(cacheKey);
  if (
    cached
    && cached.firstHigh === first.high
    && cached.firstLow === first.low
    && cached.midTime === mid.time
    && cached.midHigh === mid.high
    && cached.midLow === mid.low
    && cached.midClose === mid.close
    && cached.lastHigh === lastCompleted.high
    && cached.lastLow === lastCompleted.low
  ) {
    return cached.atr;
  }

  let previousClose: number | null = null;
  let validCount = 0;
  let initialSum = 0;
  let atr = 0;

  // True range includes overnight/session gaps from the prior close as well as
  // the candle's own high-low span, which keeps ATR sizing market-correct.
  for (let index = 0; index < completedCount; index += 1) {
    const candle = candles[index];
    const candleRange = candle.high - candle.low;
    const trueRange = previousClose === null
      ? candleRange
      : Math.max(
          candleRange,
          Math.abs(candle.high - previousClose),
          Math.abs(candle.low - previousClose),
        );

    previousClose = candle.close;
    if (!Number.isFinite(trueRange) || trueRange < 0) {
      continue;
    }

    validCount += 1;
    if (validCount <= period) {
      initialSum += trueRange;
      if (validCount === period) {
        atr = initialSum / period;
      }
    } else {
      atr = (atr * (period - 1) + trueRange) / period;
    }
  }

  const resolvedAtr = validCount === 0
    ? 0
    : validCount < period
      ? initialSum / validCount
      : atr;

  if (wilderAtrCache.size >= MAX_WILDER_ATR_CACHE_ENTRIES) {
    const oldestKey = wilderAtrCache.keys().next().value;
    if (oldestKey !== undefined) {
      wilderAtrCache.delete(oldestKey);
    }
  }

  wilderAtrCache.set(cacheKey, {
    firstHigh: first.high,
    firstLow: first.low,
    midTime: mid.time,
    midHigh: mid.high,
    midLow: mid.low,
    midClose: mid.close,
    lastHigh: lastCompleted.high,
    lastLow: lastCompleted.low,
    atr: resolvedAtr,
  });

  return resolvedAtr;
};

const resolveRenkoBrickSizeFromNormalized = (
  candles: readonly NormalizedRenkoSourceCandle[],
  options: ResolveRenkoBrickSizeOptions,
): RenkoBrickSizeResolution => {
  if (candles.length === 0) {
    return { brickSize: 0, source: 'unavailable' };
  }

  const minimumPriceIncrement = normalizeMinimumPriceIncrement(options.minimumPriceIncrement);
  const period = normalizeAtrPeriod(options.atrPeriod);

  // The final source candle is the live/forming candle in the chart pipeline.
  // Excluding it keeps the automatic box size stable while its close changes.
  const completedCount = candles.length > 1 ? candles.length - 1 : candles.length;
  const averageTrueRange = calculateCompletedWilderAtr(candles, completedCount, period);

  if (isPositiveFiniteNumber(averageTrueRange)) {
    return {
      brickSize: roundBrickSizeToIncrement(averageTrueRange, minimumPriceIncrement),
      source: 'atr',
    };
  }

  // Flat or very short histories still need a usable automatic Renko scale.
  // Prefer the broker's minimum increment; otherwise use a deterministic
  // 0.1% price fallback rather than returning a zero-sized box.
  if (minimumPriceIncrement !== null) {
    return { brickSize: minimumPriceIncrement, source: 'minimum_increment' };
  }

  const latestPrice = Math.abs(candles[candles.length - 1].close);

  return isPositiveFiniteNumber(latestPrice)
    ? {
        brickSize: normalizePrice(latestPrice * DEFAULT_RENKO_PRICE_FRACTION),
        source: 'price_fraction',
      }
    : { brickSize: 0, source: 'unavailable' };
};

/**
 * Resolves one stable automatic box size from recent completed source candles.
 * ATR uses Wilder smoothing across completed true ranges (14 by default) and
 * rounds to the broker's minimum price increment when one is supplied.
 */
export const resolveRenkoBrickSize = (
  candles: readonly RenkoSourceCandle[],
  options: ResolveRenkoBrickSizeOptions = {},
): number => resolveRenkoBrickSizeDetails(candles, options).brickSize;

// Returns both the chosen automatic brick size and which method produced it
// (`'atr'`, `'minimum_increment'`, `'price_fraction'`, or `'unavailable'`).
export const resolveRenkoBrickSizeDetails = (
  candles: readonly RenkoSourceCandle[],
  options: ResolveRenkoBrickSizeOptions = {},
): RenkoBrickSizeResolution =>
  resolveRenkoBrickSizeFromNormalized(normalizeSourceCandles(candles), options);

// Normalize the box and derive high/low from its body edges. Source candle wicks
// are deliberately excluded because a Renko brick represents only price steps.
const makeDraftBrick = (
  source: NormalizedRenkoSourceCandle,
  open: number,
  close: number,
  isProjection: boolean,
): DraftRenkoBrick => {
  const normalizedOpen = normalizePrice(open);
  const normalizedClose = normalizePrice(close);

  return {
    sourceTime: source.time,
    open: normalizedOpen,
    high: Math.max(normalizedOpen, normalizedClose),
    low: Math.min(normalizedOpen, normalizedClose),
    close: normalizedClose,
    volume: source.volume,
    isProjection,
  };
};

const resolveProjectionOpen = (
  lastClose: number,
  direction: RenkoDirection,
  latestPrice: number,
  brickSize: number,
): number => {
  // The live projection follows the current price inside the active box. On a
  // possible reversal it starts one box away, but does not complete until the
  // traditional two-box reversal distance is reached.
  if (direction === 1 && latestPrice < lastClose) {
    const reversalOpen = normalizePrice(lastClose - brickSize);
    return latestPrice < reversalOpen ? reversalOpen : latestPrice;
  }

  if (direction === -1 && latestPrice > lastClose) {
    const reversalOpen = normalizePrice(lastClose + brickSize);
    return latestPrice > reversalOpen ? reversalOpen : latestPrice;
  }

  return lastClose;
};

const getStrictTimeStep = (time: number): number =>
  Math.max(MIN_SYNTHETIC_TIME_STEP, Math.abs(time) * Number.EPSILON * 4);

// Assigns unique, strictly increasing `time` keys to draft bricks so multiple
// bricks generated from one candle can coexist on Lightweight Charts' time axis.
const assignSyntheticTimesFrom = (
  drafts: readonly DraftRenkoBrick[],
  initialPreviousTime: number,
  target: RenkoBrick[],
): number => {
  if (drafts.length === 0) {
    return initialPreviousTime;
  }

  let previousTime = initialPreviousTime;
  let groupStart = 0;

  while (groupStart < drafts.length) {
    const sourceTime = drafts[groupStart].sourceTime;
    let groupEnd = groupStart + 1;
    while (groupEnd < drafts.length && drafts[groupEnd].sourceTime === sourceTime) {
      groupEnd += 1;
    }

    const count = groupEnd - groupStart;

    // Lightweight Charts requires every brick to have a unique increasing
    // time. Keep the first brick on the real candle timestamp so time-axis
    // labels remain meaningful, then give same-candle bricks tiny fixed
    // offsets so their identities do not shift when another box completes.
    const fixedStep = getStrictTimeStep(sourceTime);

    for (let index = 0; index < count; index += 1) {
      const draft = drafts[groupStart + index];
      const proposedTime = sourceTime + fixedStep * index;
      const strictStep = getStrictTimeStep(previousTime);
      const time = Number.isFinite(previousTime)
        ? Math.max(proposedTime, previousTime + strictStep)
        : proposedTime;

      target.push({
        time,
        sourceTime: draft.sourceTime,
        open: draft.open,
        high: draft.high,
        low: draft.low,
        close: draft.close,
        volume: draft.volume,
        isProjection: draft.isProjection,
      });
      previousTime = time;
    }

    groupStart = groupEnd;
  }

  return previousTime;
};

const assignSyntheticTimes = (drafts: readonly DraftRenkoBrick[]): RenkoBrick[] => {
  if (drafts.length === 0) {
    return [];
  }

  const result: RenkoBrick[] = [];
  assignSyntheticTimesFrom(drafts, Number.NEGATIVE_INFINITY, result);
  return result;
};

type RenkoPrefixCacheEntry = {
  brickSize: number;
  priceTolerance: number;
  prefixCandles: readonly NormalizedRenkoSourceCandle[];
  prefixCount: number;
  lastClose: number;
  direction: RenkoDirection;
  completedRuns: CompletedRenkoRun[];
  totalCompletedBricks: number;
  prefixBricks: RenkoBrick[] | null;
  lastPrefixBrickTime: number;
};

const renkoPrefixCache: RenkoPrefixCacheEntry[] = [];

const doesRenkoPrefixMatch = (
  sourceCandles: readonly NormalizedRenkoSourceCandle[],
  cached: RenkoPrefixCacheEntry,
  brickSize: number,
  priceTolerance: number,
): boolean => {
  const prefixCount = cached.prefixCount;
  if (
    cached.brickSize !== brickSize
    || cached.priceTolerance !== priceTolerance
    || prefixCount <= 0
    || prefixCount >= sourceCandles.length
  ) {
    return false;
  }

  const cachedCandles = cached.prefixCandles;

  // Quick O(1) rejection at boundaries and midpoint before full verification.
  const lastIndex = prefixCount - 1;
  const midIndex = prefixCount >> 1;
  const s0 = sourceCandles[0];
  const c0 = cachedCandles[0];
  if (s0 !== c0 && (s0.time !== c0.time || s0.close !== c0.close || s0.volume !== c0.volume)) {
    return false;
  }

  const sLast = sourceCandles[lastIndex];
  const cLast = cachedCandles[lastIndex];
  if (
    sLast !== cLast
    && (sLast.time !== cLast.time || sLast.close !== cLast.close || sLast.volume !== cLast.volume)
  ) {
    return false;
  }

  const sMid = sourceCandles[midIndex];
  const cMid = cachedCandles[midIndex];
  if (
    sMid !== cMid
    && (sMid.time !== cMid.time || sMid.close !== cMid.close || sMid.volume !== cMid.volume)
  ) {
    return false;
  }

  for (let index = 1; index < lastIndex; index += 1) {
    const source = sourceCandles[index];
    const cachedCandle = cachedCandles[index];
    if (source === cachedCandle) {
      continue;
    }

    if (
      source.time !== cachedCandle.time
      || source.close !== cachedCandle.close
      || source.volume !== cachedCandle.volume
    ) {
      return false;
    }
  }

  return true;
};

const materializeRunsToDrafts = (
  runs: readonly CompletedRenkoRun[],
  startRunIndex: number,
  brickSize: number,
  target: DraftRenkoBrick[],
): void => {
  for (let runIndex = startRunIndex; runIndex < runs.length; runIndex += 1) {
    const run = runs[runIndex];
    for (let index = 0; index < run.count; index += 1) {
      const stepsFromEnd = run.count - 1 - index;
      const close = normalizePrice(
        run.finalClose - run.direction * brickSize * stepsFromEnd,
      );

      const open = index === 0
        ? run.firstOpen
        : normalizePrice(close - run.direction * brickSize);

      target.push(makeDraftBrick(run.source, open, close, false));
    }
  }
};

/**
 * Builds close-based traditional Renko bricks with a two-box reversal rule.
 * Completed bricks are exactly one box tall. A final projection brick is kept
 * by default so its close—and therefore the chart's live price—always equals
 * the newest source close.
 */
export const buildRenkoBricks = (
  candles: readonly RenkoSourceCandle[],
  options: BuildRenkoBricksOptions = {},
): RenkoBrick[] => {
  const sourceCandles = normalizeSourceCandles(candles);
  if (sourceCandles.length === 0) {
    return [];
  }

  const minimumPriceIncrement = normalizeMinimumPriceIncrement(options.minimumPriceIncrement);
  const requestedBrickSize = isPositiveFiniteNumber(options.brickSize)
    ? options.brickSize
    : resolveRenkoBrickSizeFromNormalized(sourceCandles, options).brickSize;

  const brickSize = roundBrickSizeToIncrement(requestedBrickSize, minimumPriceIncrement);
  if (!isPositiveFiniteNumber(brickSize)) {
    return [];
  }

  const includeProjection = options.includeProjection !== false;
  const completedBrickLimit = Math.max(0, MAX_RENKO_BRICKS - (includeProjection ? 1 : 0));
  const firstClose = normalizePrice(sourceCandles[0].close);

  // Floating-point prices can land microscopically below an exact box edge.
  // This tolerance accepts the intended threshold without inventing a box.
  const priceTolerance = Math.max(
    brickSize * 1e-10,
    Math.abs(firstClose) * Number.EPSILON * 8,
    Number.EPSILON,
  );

  const resolveCompletedBoxCount = (distance: number): number => {
    if (!(distance + priceTolerance >= brickSize)) {
      return 0;
    }

    const rawCount = Math.floor((distance + priceTolerance) / brickSize);
    if (!Number.isFinite(rawCount)) {
      return Number.MAX_SAFE_INTEGER;
    }

    return Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, rawCount));
  };

  // Attempt incremental prefix reuse over the completed prefix `0..length - 2`.
  // When only the live forming candle changed (or a new bar appended), we skip
  // recomputing and re-materializing all earlier completed history bricks.
  const prefixTargetCount = sourceCandles.length - 1;
  let matchedCacheIndex = -1;
  if (prefixTargetCount >= 1) {
    for (let index = 0; index < renkoPrefixCache.length; index += 1) {
      if (doesRenkoPrefixMatch(sourceCandles, renkoPrefixCache[index], brickSize, priceTolerance)) {
        matchedCacheIndex = index;
        break;
      }
    }
  }

  let matchedEntry: RenkoPrefixCacheEntry | null = null;
  if (matchedCacheIndex >= 0) {
    matchedEntry = renkoPrefixCache[matchedCacheIndex];
    if (matchedCacheIndex > 0) {
      renkoPrefixCache.splice(matchedCacheIndex, 1);
      renkoPrefixCache.unshift(matchedEntry);
    }
  }

  let lastClose = matchedEntry ? matchedEntry.lastClose : firstClose;
  let direction: RenkoDirection = matchedEntry ? matchedEntry.direction : 0;
  let prefixRuns: CompletedRenkoRun[];
  let prefixTotalCompletedBricks: number;
  let prefixBricks: RenkoBrick[] | null;
  let lastPrefixBrickTime: number;
  let prefixStartIndex: number;

  if (matchedEntry) {
    prefixRuns = matchedEntry.completedRuns;
    prefixTotalCompletedBricks = matchedEntry.totalCompletedBricks;
    prefixBricks = matchedEntry.prefixBricks;
    lastPrefixBrickTime = matchedEntry.lastPrefixBrickTime;
    prefixStartIndex = matchedEntry.prefixCount;
  } else {
    prefixRuns = [];
    prefixTotalCompletedBricks = 0;
    prefixBricks = null;
    lastPrefixBrickTime = Number.NEGATIVE_INFINITY;
    prefixStartIndex = 1;
  }

  const processCandleIntoRuns = (
    source: NormalizedRenkoSourceCandle,
    runsTarget: CompletedRenkoRun[],
  ): number => {
    const price = source.close;
    let addedCount = 0;

    const pushRun = (
      firstOpen: number,
      firstCloseValue: number,
      nextDirection: Exclude<RenkoDirection, 0>,
      count: number,
    ): void => {
      if (count <= 0) {
        return;
      }

      // Store long same-direction moves as compact runs first. Materializing
      // individual boxes later lets us enforce the global output limit safely.
      const rawFinalClose = firstCloseValue + nextDirection * brickSize * (count - 1);
      const finalClose = normalizePrice(
        Number.isFinite(rawFinalClose) ? rawFinalClose : price,
      );

      runsTarget.push({
        source,
        firstOpen: normalizePrice(firstOpen),
        firstClose: normalizePrice(firstCloseValue),
        direction: nextDirection,
        count,
        finalClose,
      });

      lastClose = finalClose;
      direction = nextDirection;
      addedCount = count;
    };

    if (direction === 0) {
      const upwardCount = resolveCompletedBoxCount(price - lastClose);
      if (upwardCount > 0) {
        pushRun(lastClose, lastClose + brickSize, 1, upwardCount);
        return addedCount;
      }

      const downwardCount = resolveCompletedBoxCount(lastClose - price);
      if (downwardCount > 0) {
        pushRun(lastClose, lastClose - brickSize, -1, downwardCount);
      }

      return addedCount;
    }

    if (direction === 1) {
      const continuationCount = resolveCompletedBoxCount(price - lastClose);
      if (continuationCount > 0) {
        pushRun(lastClose, lastClose + brickSize, 1, continuationCount);
        return addedCount;
      }

      const reversalCount = resolveCompletedBoxCount(lastClose - price) - 1;
      if (reversalCount > 0) {
        // A traditional reversal skips the previous brick's body. The first
        // opposite brick is still exactly one box tall, but it opens one box
        // away from the last close and requires a full two-box move to close.
        pushRun(lastClose - brickSize, lastClose - 2 * brickSize, -1, reversalCount);
      }

      return addedCount;
    }

    const continuationCount = resolveCompletedBoxCount(lastClose - price);
    if (continuationCount > 0) {
      pushRun(lastClose, lastClose - brickSize, -1, continuationCount);
      return addedCount;
    }

    const reversalCount = resolveCompletedBoxCount(price - lastClose) - 1;
    if (reversalCount > 0) {
      pushRun(lastClose + brickSize, lastClose + 2 * brickSize, 1, reversalCount);
    }

    return addedCount;
  };

  // Advance completed prefix `prefixStartIndex .. prefixTargetCount - 1`.
  const initialPrefixRunCount = prefixRuns.length;
  for (let candleIndex = prefixStartIndex; candleIndex < prefixTargetCount; candleIndex += 1) {
    const added = processCandleIntoRuns(sourceCandles[candleIndex], prefixRuns);
    if (added > 0) {
      prefixTotalCompletedBricks = Math.min(
        Number.MAX_SAFE_INTEGER,
        prefixTotalCompletedBricks + added,
      );
    }
  }

  // Materialize & cache completed prefix bricks when within the safety cap so
  // subsequent live ticks only materialize the final forming candle's tail.
  if (prefixTargetCount >= 1) {
    if (prefixTotalCompletedBricks <= MAX_RENKO_BRICKS) {
      if (prefixBricks === null) {
        const prefixDrafts: DraftRenkoBrick[] = [];
        materializeRunsToDrafts(prefixRuns, 0, brickSize, prefixDrafts);
        prefixBricks = [];
        lastPrefixBrickTime = assignSyntheticTimesFrom(
          prefixDrafts,
          Number.NEGATIVE_INFINITY,
          prefixBricks,
        );
      } else if (prefixRuns.length > initialPrefixRunCount) {
        const addedPrefixDrafts: DraftRenkoBrick[] = [];
        materializeRunsToDrafts(prefixRuns, initialPrefixRunCount, brickSize, addedPrefixDrafts);
        lastPrefixBrickTime = assignSyntheticTimesFrom(
          addedPrefixDrafts,
          lastPrefixBrickTime,
          prefixBricks,
        );
      }
    } else {
      prefixBricks = null;
      lastPrefixBrickTime = Number.NEGATIVE_INFINITY;
    }

    if (matchedEntry) {
      if (matchedEntry.prefixCount !== prefixTargetCount) {
        matchedEntry.prefixCandles = sourceCandles.slice(0, prefixTargetCount);
        matchedEntry.prefixCount = prefixTargetCount;
        matchedEntry.lastClose = lastClose;
        matchedEntry.direction = direction;
        matchedEntry.totalCompletedBricks = prefixTotalCompletedBricks;
        matchedEntry.prefixBricks = prefixBricks;
        matchedEntry.lastPrefixBrickTime = lastPrefixBrickTime;
      }
    } else {
      renkoPrefixCache.unshift({
        brickSize,
        priceTolerance,
        prefixCandles: sourceCandles.slice(0, prefixTargetCount),
        prefixCount: prefixTargetCount,
        lastClose,
        direction,
        completedRuns: prefixRuns,
        totalCompletedBricks: prefixTotalCompletedBricks,
        prefixBricks,
        lastPrefixBrickTime,
      });

      if (renkoPrefixCache.length > MAX_RENKO_PREFIX_CACHE_ENTRIES) {
        renkoPrefixCache.pop();
      }
    }
  }

  // Process the final (live/forming) candle into a separate tail runs list so
  // the cached completed prefix remains immutable across live close updates.
  const tailRuns: CompletedRenkoRun[] = [];
  let tailCompletedBricks = 0;
  if (sourceCandles.length > 1) {
    tailCompletedBricks = processCandleIntoRuns(
      sourceCandles[sourceCandles.length - 1],
      tailRuns,
    );
  }

  const totalCompletedBricks = Math.min(
    Number.MAX_SAFE_INTEGER,
    prefixTotalCompletedBricks + tailCompletedBricks,
  );

  // Fast path: cached prefix bricks + tail fit within `completedBrickLimit`.
  if (prefixBricks !== null && totalCompletedBricks <= completedBrickLimit) {
    const tailDrafts: DraftRenkoBrick[] = [];
    if (tailRuns.length > 0) {
      materializeRunsToDrafts(tailRuns, 0, brickSize, tailDrafts);
    }

    if (includeProjection) {
      // Keep one forming box whose close equals the newest market price. This is
      // what keeps the Renko chart and its live price line visually synchronized.
      const latestSource = sourceCandles[sourceCandles.length - 1];
      tailDrafts.push(makeDraftBrick(
        latestSource,
        resolveProjectionOpen(lastClose, direction, latestSource.close, brickSize),
        latestSource.close,
        true,
      ));
    }

    const result = prefixBricks.slice();
    if (tailDrafts.length > 0) {
      assignSyntheticTimesFrom(tailDrafts, lastPrefixBrickTime, result);
    }

    return result;
  }

  // Fallback path (single-candle series or extreme move exceeding MAX_RENKO_BRICKS):
  // Retain the newest completed boxes while reserving one slot for the projection.
  const drafts: DraftRenkoBrick[] = [];
  const retainedRuns: Array<Readonly<{ run: CompletedRenkoRun; startIndex: number }>> = [];
  let remainingCompletedCapacity = completedBrickLimit;

  for (let runIndex = tailRuns.length - 1; runIndex >= 0 && remainingCompletedCapacity > 0; runIndex -= 1) {
    const run = tailRuns[runIndex];
    const retainedCount = Math.min(run.count, remainingCompletedCapacity);
    retainedRuns.push({ run, startIndex: run.count - retainedCount });
    remainingCompletedCapacity -= retainedCount;
  }

  for (let runIndex = prefixRuns.length - 1; runIndex >= 0 && remainingCompletedCapacity > 0; runIndex -= 1) {
    const run = prefixRuns[runIndex];
    const retainedCount = Math.min(run.count, remainingCompletedCapacity);
    retainedRuns.push({ run, startIndex: run.count - retainedCount });
    remainingCompletedCapacity -= retainedCount;
  }

  retainedRuns.reverse();

  for (const { run, startIndex } of retainedRuns) {
    for (let index = startIndex; index < run.count; index += 1) {
      const stepsFromEnd = run.count - 1 - index;
      const close = normalizePrice(
        run.finalClose - run.direction * brickSize * stepsFromEnd,
      );

      const open = index === 0
        ? run.firstOpen
        : normalizePrice(close - run.direction * brickSize);

      drafts.push(makeDraftBrick(run.source, open, close, false));
    }
  }

  if (includeProjection) {
    // Keep one forming box whose close equals the newest market price. This is
    // what keeps the Renko chart and its live price line visually synchronized.
    const latestSource = sourceCandles[sourceCandles.length - 1];
    drafts.push(makeDraftBrick(
      latestSource,
      resolveProjectionOpen(lastClose, direction, latestSource.close, brickSize),
      latestSource.close,
      true,
    ));
  }

  return assignSyntheticTimes(drafts);
};
