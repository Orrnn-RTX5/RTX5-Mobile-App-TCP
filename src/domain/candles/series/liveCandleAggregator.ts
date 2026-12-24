// =============================================================================
// FILE: src/domain/candles/series/liveCandleAggregator.ts
//
// WHAT THIS FILE DOES (in simple words):
// Maintains the currently forming live candle(s) inside a timestamp-keyed Map
// as real-time market data arrives from two sources:
// 1. `applyLiveCandleToCandleMap`: Applies full OHLC candle snapshots pushed by
//    the backend live candle stream.
// 2. `applyQuoteTickExtensionToCandleMap`: Extends (or opens) the live forming
//    candle on every incoming live Bid quote tick so the chart moves smoothly
//    between candle snapshots.
//
// HOW IT PROTECTS CHART ACCURACY:
// - Rejects bars at or older than `historyCutoffTime` so finalized history is
//   never mutated.
// - Rejects stale or out-of-order timestamps (or merges out-of-order extremes
//   safely without regressing the latest close price).
// - Refuses to invent synthetic tick volume or fake flat candles from unchanged
//   heartbeat quotes when a new timeframe bucket rolls over.
//
// WORDS USED:
// - Time bucket (`bucketStart`): The aligned start time of a candle (e.g., an
//   M5 candle for 10:07:23 belongs to the 10:05:00 bucket).
// - Quote tick: A single real-time price update (usually Bid price + timestamp).
// =============================================================================

import type { Candle, LiveCandle, MutableCandle } from '../core/candleTypes';
import {
  getBucketStart,
  getExpectedNextCandleTime,
  getTimeframeSeconds,
  normalizeTimeframe,
  normalizeTimestampToSeconds,
} from '../core/timeframeUtils';
import { validateCandle } from '../core/candleValidator';
import {
  areCandleValuesEqual,
  bucketCandle,
  toPublicCandle,
} from '../core/candleUtils';
import { isPriceCoherentWithCandle } from './priceCoherence';

// Options and return shapes for applying backend candle updates or quote ticks
// into a live candle Map, including whether the bar actually changed or why it was ignored.
export type ApplyCandleOptions = {
  historyCutoffTime?: number | null;
};

export type ApplyCandleResult = {
  candle: Candle | null;
  changed: boolean;
  ignored: boolean;
  reason?: string;
};

export type ApplyQuoteTickExtensionOptions = {
  historyCutoffTime?: number | null;
  latestHistoryCandle?: Pick<
    Candle,
    'time' | 'open' | 'high' | 'low' | 'close' | 'volume' | 'tickVolume' | 'realVolume' | 'closed'
  > | null;

  /** False when receipt-time fallback cannot prove that a flat boundary quote is fresh. */
  allowFlatNewBucket?: boolean;
};

export type ApplyQuoteTickExtensionResult = {
  candle: Candle | null;
  changed: boolean;
  ignored: boolean;
  reason?: string;
};

const getMapTailTime = (candleMap: Map<number, MutableCandle>): number | null => {
  let tail: number | null = null;
  for (const time of candleMap.keys()) {
    if (tail === null || time > tail) {
      tail = time;
    }
  }

  return tail;
};

const getLatestKnownBucket = (...times: Array<number | null>): number | null =>
  times
    .filter((time): time is number => typeof time === 'number' && Number.isFinite(time))
    .reduce<number | null>((latest, time) => (latest === null || time > latest ? time : latest), null);

const finiteOrNull = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const arePricesEffectivelyEqual = (left: number, right: number): boolean => {
  const tolerance = Math.max(Math.abs(left), Math.abs(right), 1) * 1e-12;
  return Math.abs(left - right) <= tolerance;
};

const getLastBackendUpdateTime = (candle: MutableCandle | undefined): number | null => {
  if (!candle) {
    return null;
  }

  return finiteOrNull(candle.lastBackendUpdateTime) ?? (
    candle.lastQuoteTime === undefined ? finiteOrNull(candle.lastUpdateTime) : null
  );
};

const getLastRealtimeUpdateTime = (candle: MutableCandle | undefined): number | null => {
  if (!candle) {
    return null;
  }

  const backendTime = getLastBackendUpdateTime(candle);
  const quoteTime = finiteOrNull(candle.lastQuoteTime);
  if (backendTime === null) {
    return quoteTime;
  }

  if (quoteTime === null) {
    return backendTime;
  }

  return Math.max(backendTime, quoteTime);
};

const mergeOptionalMaxVolume = (left?: number, right?: number): number | undefined => {
  const hasLeft = typeof left === 'number' && Number.isFinite(left);
  const hasRight = typeof right === 'number' && Number.isFinite(right);
  if (!hasLeft && !hasRight) {
    return undefined;
  }

  return Math.max(hasLeft ? left! : 0, hasRight ? right! : 0);
};

const closeEarlierFormingCandles = (
  candleMap: Map<number, MutableCandle>,
  newBucketTime: number,
): void => {
  for (const [time, candidate] of candleMap.entries()) {
    if (time < newBucketTime && candidate.closed !== true) {
      candleMap.set(time, {
        ...candidate,
        closed: true,
      });
    }
  }
};

const seedFromTick = (bucketStart: number, price: number): MutableCandle => ({
  time: bucketStart,
  open: price,
  high: price,
  low: price,
  close: price,
  volume: 0,
  tickVolume: 0,
  source: 'live_candle',
  closed: false,
});

const seedFromHistoryBucket = (
  bucketStart: number,
  historyCandle: Pick<
    Candle,
    'open' | 'high' | 'low' | 'close' | 'volume' | 'tickVolume' | 'realVolume'
  >,
  price: number,
): MutableCandle => ({
  time: bucketStart,
  open: historyCandle.open,
  high: Math.max(historyCandle.high, historyCandle.open, historyCandle.close, price),
  low: Math.min(historyCandle.low, historyCandle.open, historyCandle.close, price),
  close: price,
  volume: historyCandle.volume ?? 0,
  ...(typeof historyCandle.tickVolume === 'number' && Number.isFinite(historyCandle.tickVolume)
    ? { tickVolume: historyCandle.tickVolume }
    : {}),
  ...(typeof historyCandle.realVolume === 'number' && Number.isFinite(historyCandle.realVolume)
    ? { realVolume: historyCandle.realVolume }
    : {}),
  source: 'live_candle',
  closed: false,
});

// Applies one backend live OHLC candle snapshot into `candleMap`, ignoring stale
// or already-closed bars and safely folding out-of-order same-bucket snapshots.
export const applyLiveCandleToCandleMap = (
  candleMap: Map<number, MutableCandle>,
  liveCandle: LiveCandle,
  timeframe?: string,
  options: ApplyCandleOptions = {},
): ApplyCandleResult => {
  const incoming = bucketCandle(liveCandle, timeframe);
  if (!incoming) {
    return { candle: null, changed: false, ignored: true, reason: 'invalid_live_candle' };
  }

  const historyCutoff = options.historyCutoffTime;
  if (typeof historyCutoff === 'number' && incoming.time <= historyCutoff) {
    return { candle: null, changed: false, ignored: true, reason: 'older_than_history_cutoff' };
  }

  const existing = candleMap.get(incoming.time);
  const isClosingSnapshot = liveCandle.closed === true;
  if (existing?.source === 'live_candle' && existing.closed === true && !isClosingSnapshot) {
    return { candle: toPublicCandle(existing), changed: false, ignored: true, reason: 'closed_live_candle' };
  }

  const explicitUpdateTime = finiteOrNull(liveCandle.updateTime);
  const eventTime =
    explicitUpdateTime ??
    normalizeTimestampToSeconds(liveCandle.time) ??
    incoming.time;

  const lastQuoteUpdateTime = finiteOrNull(existing?.lastQuoteTime);
  if (
    existing?.source === 'live_candle' &&
    lastQuoteUpdateTime !== null &&
    eventTime < lastQuoteUpdateTime &&
    !(isClosingSnapshot && explicitUpdateTime === null)
  ) {
    return {
      candle: toPublicCandle(existing),
      changed: false,
      ignored: true,
      reason: 'stale_server_candle_after_quote',
    };
  }

  if (existing && areCandleValuesEqual(toPublicCandle(existing), incoming)) {
    const next: MutableCandle = {
      ...existing,
      source: 'live_candle',
      closed: liveCandle.closed ?? existing.closed ?? false,
      firstUpdateTime: existing.firstUpdateTime ?? eventTime,
      lastUpdateTime: Math.max(existing.lastUpdateTime ?? eventTime, eventTime),
      lastBackendUpdateTime: Math.max(existing.lastBackendUpdateTime ?? eventTime, eventTime),
      lastQuoteTime: existing.lastQuoteTime,
    };

    candleMap.set(incoming.time, next);

    return {
      candle: toPublicCandle(next),
      changed:
        existing.source !== next.source ||
        existing.closed !== next.closed ||
        existing.firstUpdateTime !== next.firstUpdateTime ||
        existing.lastUpdateTime !== next.lastUpdateTime ||
        existing.lastBackendUpdateTime !== next.lastBackendUpdateTime,
      ignored: false,
    };
  }

  const lastBackendUpdateTime = getLastBackendUpdateTime(existing);
  const outOfOrderSameBucket =
    existing?.source === 'live_candle' &&
    lastBackendUpdateTime !== null &&
    eventTime < lastBackendUpdateTime;

  let next: MutableCandle;
  if (!existing || existing.source === 'history' || isClosingSnapshot) {
    const commitTime =
      isClosingSnapshot && explicitUpdateTime === null && lastQuoteUpdateTime !== null
        ? Math.max(eventTime, lastQuoteUpdateTime)
        : eventTime;
    next = {
      ...incoming,
      source: 'live_candle',
      closed: liveCandle.closed ?? false,
      firstUpdateTime: existing?.firstUpdateTime ?? eventTime,
      lastUpdateTime: commitTime,
      lastBackendUpdateTime: commitTime,
      lastQuoteTime: existing?.lastQuoteTime,
    };
  } else if (outOfOrderSameBucket) {
    const mergedTickVolume = mergeOptionalMaxVolume(existing.tickVolume, incoming.tickVolume);
    const mergedRealVolume = mergeOptionalMaxVolume(existing.realVolume, incoming.realVolume);
    next = {
      time: incoming.time,
      open: existing.open,
      high: Math.max(existing.high, incoming.high, incoming.open, incoming.close, existing.open, existing.close),
      low: Math.min(existing.low, incoming.low, incoming.open, incoming.close, existing.open, existing.close),
      close: existing.close,
      volume: Math.max(existing.volume ?? 0, incoming.volume ?? 0),
      ...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {}),
      ...(mergedRealVolume !== undefined ? { realVolume: mergedRealVolume } : {}),
      source: 'live_candle',
      closed: existing.closed ?? false,
      firstUpdateTime: Math.min(existing.firstUpdateTime ?? eventTime, eventTime),
      lastUpdateTime: existing.lastUpdateTime,
      lastBackendUpdateTime: existing.lastBackendUpdateTime,
      lastQuoteTime: existing.lastQuoteTime,
    };
  } else {
    // While the candle is still forming (not closed), never let a delayed or
    // partial server update shrink the accumulated volume.
    const mergedTickVolume = mergeOptionalMaxVolume(existing.tickVolume, incoming.tickVolume);
    const mergedRealVolume = mergeOptionalMaxVolume(existing.realVolume, incoming.realVolume);
    next = {
      ...incoming,
      volume: Math.max(existing.volume ?? 0, incoming.volume ?? 0),
      ...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {}),
      ...(mergedRealVolume !== undefined ? { realVolume: mergedRealVolume } : {}),
      source: 'live_candle',
      closed: false,
      firstUpdateTime: Math.min(existing.firstUpdateTime ?? eventTime, eventTime),
      lastUpdateTime: eventTime,
      lastBackendUpdateTime: eventTime,
      lastQuoteTime: existing.lastQuoteTime,
    };
  }

  if (!validateCandle(next)) {
    return { candle: null, changed: false, ignored: true, reason: 'invalid_ohlc_after_live_candle' };
  }

  if (!existing) {
    closeEarlierFormingCandles(candleMap, incoming.time);
  }

  candleMap.set(incoming.time, next);
  const result: ApplyCandleResult = {
    candle: toPublicCandle(next),
    changed: !existing || !areCandleValuesEqual(toPublicCandle(existing), toPublicCandle(next)),
    ignored: false,
  };

  if (outOfOrderSameBucket) {
    result.reason = 'merged_out_of_order_live_candle';
  }

  return result;
};

// Extends the active forming candle (or opens the next timeframe bucket) from a
// single live quote tick so the chart's rightmost bar updates on every price move.
export const applyQuoteTickExtensionToCandleMap = (
  candleMap: Map<number, MutableCandle>,
  tick: {
    price: number;
    time: unknown;
    volume?: number | null;
    high?: number | null;
    low?: number | null;
  },
  timeframe: string,
  options: ApplyQuoteTickExtensionOptions = {},
): ApplyQuoteTickExtensionResult => {
  if (!Number.isFinite(tick.price) || tick.price <= 0) {
    return { candle: null, changed: false, ignored: true, reason: 'invalid_price' };
  }

  const tickTime = normalizeTimestampToSeconds(tick.time);
  if (tickTime === null) {
    return { candle: null, changed: false, ignored: true, reason: 'invalid_timestamp' };
  }

  const tickHigh = Number.isFinite(tick.high) && (tick.high as number) > 0
    ? Math.max(tick.price, tick.high as number)
    : tick.price;

  const tickLow = Number.isFinite(tick.low) && (tick.low as number) > 0
    ? Math.min(tick.price, tick.low as number)
    : tick.price;

  let bucketStart = getBucketStart(tickTime, timeframe);
  if (bucketStart === null) {
    return { candle: null, changed: false, ignored: true, reason: 'invalid_bucket' };
  }

  const historyCutoff = options.historyCutoffTime;
  const maxBrokerClockOffsetSeconds = 14 * 60 * 60;
  const timeframeSeconds = getTimeframeSeconds(timeframe);
  const maxAheadAllowanceSeconds = Math.max(
    60,
    Math.min(timeframeSeconds, maxBrokerClockOffsetSeconds),
  );
  const resolveAlignedEnd = (candleTimeSec: number): number => {
    if (normalizeTimeframe(timeframe) === 'MN') {
      const nextUtcMonth = getExpectedNextCandleTime(candleTimeSec, 'MN');
      if (nextUtcMonth - candleTimeSec <= maxBrokerClockOffsetSeconds) {
        return getExpectedNextCandleTime(nextUtcMonth, 'MN');
      }
      return nextUtcMonth;
    }
    return candleTimeSec + timeframeSeconds;
  };

  // Preserve broker-aligned forming bars (e.g. Sunday-open W1, UTC+2/UTC+3 D1/H4/MN)
  // so live ticks extend the active broker bar instead of being dropped or spawning
  // a bogus synthetic Monday/midnight candle.
  const liveTailForAlign = getMapTailTime(candleMap);
  const liveTailCandle = liveTailForAlign !== null ? candleMap.get(liveTailForAlign) : undefined;
  const restTailForAlign = options.latestHistoryCandle ?? null;
  const alignCandidate =
    liveTailCandle && liveTailCandle.closed !== true
      ? liveTailCandle
      : restTailForAlign &&
          restTailForAlign.closed !== true &&
          (typeof historyCutoff !== 'number' || restTailForAlign.time > historyCutoff)
        ? restTailForAlign
        : null;

  if (alignCandidate) {
    const insideActiveBrokerBar =
      tickTime >= alignCandidate.time && tickTime < resolveAlignedEnd(alignCandidate.time);
    const brokerAheadWithinOffset =
      alignCandidate.time > bucketStart &&
      alignCandidate.time - tickTime <= maxAheadAllowanceSeconds;
    if (insideActiveBrokerBar || brokerAheadWithinOffset) {
      bucketStart = alignCandidate.time;
    }
  }

  if (typeof historyCutoff === 'number' && bucketStart <= historyCutoff) {
    return { candle: null, changed: false, ignored: true, reason: 'older_than_history_cutoff' };
  }

  const hadExistingBucket = candleMap.has(bucketStart);
  let existing = candleMap.get(bucketStart);
  if (existing?.closed === true) {
    return { candle: toPublicCandle(existing), changed: false, ignored: true, reason: 'closed_live_candle' };
  }

  const hasPositiveTickVolume =
    typeof tick.volume === 'number' && Number.isFinite(tick.volume) && tick.volume > 0;
  const lastRealtimeUpdateTime = getLastRealtimeUpdateTime(existing);

  // Same-second quote bursts must still update OHLC. Only reject strictly older
  // feed clocks so the forming candle does not freeze into a flat line.
  if (
    existing?.source === 'live_candle' &&
    lastRealtimeUpdateTime !== null &&
    tickTime < lastRealtimeUpdateTime
  ) {
    return { candle: toPublicCandle(existing), changed: false, ignored: true, reason: 'stale_quote_tick' };
  }

  if (!existing) {
    const restTail = options.latestHistoryCandle ?? null;
    const restTailBucket = restTail ? (getBucketStart(restTail.time, timeframe) ?? restTail.time) : null;
    const liveTailTime = getMapTailTime(candleMap);
    const latestKnownBucket = getLatestKnownBucket(restTailBucket, liveTailTime);
    const latestKnownCandle =
      liveTailTime !== null && liveTailTime === latestKnownBucket
        ? candleMap.get(liveTailTime)
        : restTailBucket !== null && restTailBucket === latestKnownBucket
          ? restTail
          : null;

    if (
      options.allowFlatNewBucket === false &&
      latestKnownBucket !== null &&
      bucketStart > latestKnownBucket &&
      latestKnownCandle &&
      !hasPositiveTickVolume &&
      arePricesEffectivelyEqual(latestKnownCandle.close, tick.price) &&
      arePricesEffectivelyEqual(latestKnownCandle.high, tickHigh) &&
      arePricesEffectivelyEqual(latestKnownCandle.low, tickLow)
    ) {
      return {
        candle: toPublicCandle(latestKnownCandle),
        changed: false,
        ignored: true,
        reason: 'untrusted_flat_quote_after_tail',
      };
    }

    if (restTail && (restTail.time === bucketStart || restTailBucket === bucketStart)) {
      if (!isPriceCoherentWithCandle(restTail, tick.price)) {
        existing = seedFromTick(bucketStart, tick.price);
      } else {
        existing = seedFromHistoryBucket(bucketStart, restTail, tick.price);
      }

      existing = {
        ...existing,
        high: Math.max(existing.high, tickHigh),
        low: Math.min(existing.low, tickLow),
        close: tick.price,
      };
    } else if (latestKnownBucket !== null && bucketStart < latestKnownBucket) {
      return {
        candle: null,
        changed: false,
        ignored: true,
        reason: restTailBucket !== null && restTailBucket > bucketStart
          ? 'tick_older_than_history'
          : 'tick_older_than_live_tail',
      };
    } else if (latestKnownBucket !== null && bucketStart === getExpectedNextCandleTime(latestKnownBucket, timeframe)) {
      // New candle rollover: mark any previous forming candle closed and start
      // the new bucket at the first accepted tick's price.
      closeEarlierFormingCandles(candleMap, bucketStart);
      existing = seedFromTick(bucketStart, tick.price);
      existing = {
        ...existing,
        high: Math.max(existing.high, tickHigh),
        low: Math.min(existing.low, tickLow),
        close: tick.price,
      };
    } else if (latestKnownBucket === null) {
      existing = {
        ...seedFromTick(bucketStart, tick.price),
        high: tickHigh,
        low: tickLow,
      };
    } else {
      // Rollover past one or more buckets: mark earlier forming candles closed
      // and open only the current tick bucket so backend gaps are preserved.
      closeEarlierFormingCandles(candleMap, bucketStart);
      existing = {
        ...seedFromTick(bucketStart, tick.price),
        high: tickHigh,
        low: tickLow,
      };
    }
  }

  // Every valid live price tick on the active forming candle increments both
  // `volume` and `tickVolume` by +1 (or by explicit positive tick volume if provided).
  const volumeContribution = hasPositiveTickVolume ? (tick.volume as number) : 1;
  const baseVolume = existing.volume ?? 0;
  const baseTickVolume =
    typeof existing.tickVolume === 'number' && Number.isFinite(existing.tickVolume)
      ? existing.tickVolume
      : baseVolume;

  const next: MutableCandle = {
    ...existing,
    high: Math.max(existing.high, tickHigh, tick.price),
    low: Math.min(existing.low, tickLow, tick.price),
    close: tick.price,
    volume: baseVolume + volumeContribution,
    tickVolume: baseTickVolume + volumeContribution,
    source: 'live_candle',
    closed: false,
    firstUpdateTime:
      existing.firstUpdateTime === undefined
        ? tickTime
        : Math.min(existing.firstUpdateTime, tickTime),
    lastUpdateTime: Math.max(existing.lastUpdateTime ?? tickTime, tickTime),
    lastQuoteTime: Math.max(existing.lastQuoteTime ?? tickTime, tickTime),
  };

  if (!validateCandle(next)) {
    return { candle: null, changed: false, ignored: true, reason: 'invalid_ohlc_after_tick' };
  }

  candleMap.set(bucketStart, next);

  return {
    candle: toPublicCandle(next),
    changed: !hadExistingBucket ||
      next.high !== existing.high ||
      next.low !== existing.low ||
      next.close !== existing.close ||
      next.volume !== existing.volume ||
      next.tickVolume !== existing.tickVolume,
    ignored: false,
  };
};
