// =============================================================================
// FILE: src/domain/candles/series/candleSeriesMerger.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides the core utility functions for storing, merging, deduplicating,
// sorting, and exporting candle series backed by timestamp-keyed `Map`s. Used
// across history loading and live streaming whenever two candle updates arrive
// for the same time bucket.
//
// HOW IT WORKS:
// - Merging two candles at the same timestamp keeps the original `open`, expands
//   `high` / `low` to cover both, selects `close` and `volume` per options, and
//   replaces instead of merging if `areCandlePricesCoherent` flags a price-scale
//   mismatch.
// - `materializeCandleMap` converts an internal `Map<timestamp, MutableCandle>`
//   back into a sorted array of clean public `Candle` objects (optionally sliced
//   to the newest `limit` bars).
// =============================================================================

import type { Candle, MutableCandle } from '../core/candleTypes';
import { validateCandle } from '../core/candleValidator';
import {
  areCandleValuesEqual as areCandleValuesEqualBase,
  cloneCandle as cloneCandleBase,
} from '../core/candleUtils';
import { areCandlePricesCoherent } from './priceCoherence';

export const cloneCandle = cloneCandleBase;

export type CandleVolumeMergeStrategy = 'sum' | 'incoming' | 'existing' | 'max';

export type CandleMergeOptions = {
  closeSource?: 'incoming' | 'existing';
  volumeStrategy?: CandleVolumeMergeStrategy;
};

const hasFiniteVolume = (candle: Pick<Candle, 'volume'>): boolean =>
  Number.isFinite(candle.volume);

const resolveMergedVolume = (
  existing: Candle,
  incoming: Candle,
  strategy: CandleVolumeMergeStrategy,
): number => {
  const existingVolume = hasFiniteVolume(existing) ? existing.volume : 0;
  const incomingVolume = hasFiniteVolume(incoming) ? incoming.volume : 0;

  switch (strategy) {
    case 'incoming':
      return incomingVolume;
    case 'existing':
      return existingVolume;
    case 'max':
      return Math.max(existingVolume, incomingVolume);
    case 'sum':
    default:
      return existingVolume + incomingVolume;
  }
};

const resolveMergedOptionalVolume = (
  existing: number | undefined,
  incoming: number | undefined,
  strategy: CandleVolumeMergeStrategy,
): number | undefined => {
  const hasExisting = typeof existing === 'number' && Number.isFinite(existing);
  const hasIncoming = typeof incoming === 'number' && Number.isFinite(incoming);
  if (!hasExisting && !hasIncoming) {
    return undefined;
  }

  const existingValue = hasExisting ? existing! : 0;
  const incomingValue = hasIncoming ? incoming! : 0;

  switch (strategy) {
    case 'incoming':
      return hasIncoming ? incomingValue : existingValue;
    case 'existing':
      return hasExisting ? existingValue : incomingValue;
    case 'max':
      return Math.max(existingValue, incomingValue);
    case 'sum':
    default:
      return existingValue + incomingValue;
  }
};

export const areCandleValuesEqual = areCandleValuesEqualBase;

// Combines two candle snapshots sharing the same timestamp (keeps original open,
// takes max high / min low, and resolves close & volume according to options).
export const mergeCandleByTimestamp = <TCandle extends Candle>(
  existing: TCandle,
  incoming: Candle,
  options: CandleMergeOptions = {},
): TCandle => {
  const closeSource = options.closeSource ?? 'incoming';
  const volumeStrategy = options.volumeStrategy ?? 'sum';
  const mergedTickVolume = resolveMergedOptionalVolume(
    existing.tickVolume,
    incoming.tickVolume,
    volumeStrategy,
  );
  const mergedRealVolume = resolveMergedOptionalVolume(
    existing.realVolume,
    incoming.realVolume,
    volumeStrategy,
  );
  const next = {
    ...existing,
    ...incoming,
    time: existing.time,
    open: existing.open,
    high: Math.max(existing.high, incoming.high),
    low: Math.min(existing.low, incoming.low),
    close: closeSource === 'existing' ? existing.close : incoming.close,
    volume: resolveMergedVolume(existing, incoming, volumeStrategy),
    ...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {}),
    ...(mergedRealVolume !== undefined ? { realVolume: mergedRealVolume } : {}),
  };

  return next as TCandle;
};

// Validates and inserts or merges a single candle into a timestamp-keyed Map,
// preserving metadata fields (source, closed flag, update timestamps).
export const mergeCandleIntoMap = (
  candleMap: Map<number, MutableCandle>,
  candle: Candle,
  options: CandleMergeOptions & {
    source?: MutableCandle['source'];
    closed?: boolean;
    firstUpdateTime?: number;
    lastUpdateTime?: number;
  } = {},
): MutableCandle | null => {
  if (!validateCandle(candle)) {
    return null;
  }

  const existing = candleMap.get(candle.time);
  const next: MutableCandle = existing
    ? areCandlePricesCoherent(existing, candle)
      ? mergeCandleByTimestamp(existing, candle, options)
      : { ...candle }
    : {
        ...candle,
      };

  next.source = options.source ?? existing?.source;
  next.closed = options.closed ?? existing?.closed;
  next.firstUpdateTime = options.firstUpdateTime ?? existing?.firstUpdateTime;
  next.lastUpdateTime = options.lastUpdateTime ?? existing?.lastUpdateTime;
  next.lastBackendUpdateTime = existing?.lastBackendUpdateTime;
  next.lastQuoteTime = existing?.lastQuoteTime;

  if (!validateCandle(next)) {
    return null;
  }

  candleMap.set(candle.time, next);

  return next;
};

// Drops invalid candles, merges duplicates sharing the same timestamp, and
// returns a fresh array sorted chronologically from oldest to newest.
export const sortAndDedupeCandles = <TCandle extends Candle>(candles: readonly TCandle[]): TCandle[] => {
  const byTime = new Map<number, TCandle>();

  for (const candle of candles) {
    if (!validateCandle(candle)) {
      continue;
    }

    const existing = byTime.get(candle.time);
    byTime.set(
      candle.time,
      existing
        ? areCandlePricesCoherent(existing, candle)
          ? mergeCandleByTimestamp(existing, candle)
          : cloneCandle(candle)
        : cloneCandle(candle),
    );
  }

  return Array.from(byTime.values()).sort((left, right) => left.time - right.time);
};

// Initializes a timestamp-keyed Map pre-populated with closed history candles.
export const createCandleMap = (candles: readonly Candle[] = []): Map<number, MutableCandle> => {
  const map = new Map<number, MutableCandle>();
  for (const candle of sortAndDedupeCandles(candles)) {
    map.set(candle.time, {
      ...candle,
      source: 'history',
      closed: true,
    });
  }

  return map;
};

export const mergeHistoryCandles = (historyCandles: readonly Candle[]): Candle[] =>
  sortAndDedupeCandles(historyCandles);

type MaterializeCandleMapOptions = {
  preserveMetadata?: boolean;
};

const materializeMapCandle = (
  candle: MutableCandle,
  options: MaterializeCandleMapOptions,
): Candle => {
  const publicCandle: Candle = {
    time: candle.time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume ?? 0,
    ...(typeof candle.tickVolume === 'number' && Number.isFinite(candle.tickVolume)
      ? { tickVolume: candle.tickVolume }
      : {}),
    ...(typeof candle.realVolume === 'number' && Number.isFinite(candle.realVolume)
      ? { realVolume: candle.realVolume }
      : {}),
  };

  if (!options.preserveMetadata) {
    return publicCandle;
  }

  const withMetadata = { ...publicCandle } as Candle & Partial<MutableCandle>;
  if (candle.source !== undefined) withMetadata.source = candle.source;
  if (candle.closed !== undefined) withMetadata.closed = candle.closed;
  if (candle.firstUpdateTime !== undefined) withMetadata.firstUpdateTime = candle.firstUpdateTime;
  if (candle.lastUpdateTime !== undefined) withMetadata.lastUpdateTime = candle.lastUpdateTime;
  if (candle.lastBackendUpdateTime !== undefined) withMetadata.lastBackendUpdateTime = candle.lastBackendUpdateTime;
  if (candle.lastQuoteTime !== undefined) withMetadata.lastQuoteTime = candle.lastQuoteTime;

  return withMetadata;
};

// Exports a timestamp-keyed Map as a sorted array of validated public candles,
// optionally trimming to the most recent `limit` bars.
export const materializeCandleMap = (
  candleMap: Map<number, MutableCandle>,
  limit?: number,
  options: MaterializeCandleMapOptions = {},
): Candle[] => {
  const candles = Array.from(candleMap.values())
    .filter(validateCandle)
    .map((candle) => materializeMapCandle(candle, options))
    .sort((left, right) => left.time - right.time);

  return typeof limit === 'number' && limit > 0 ? candles.slice(-limit) : candles;
};

import { getBucketStart } from '../core/timeframeUtils';

// Merges an array of closed history candles and an array of live candles into
// one timeframe-bucketed, chronologically sorted series.
export const mergeHistoryAndLiveMaps = (
  historyCandles: readonly Candle[],
  liveCandles: readonly Candle[],
  timeframe: string,
  limit?: number,
): Candle[] => {
  const map = new Map<number, MutableCandle>();
  
  for (const candle of sortAndDedupeCandles(historyCandles)) {
    const bucketStart = getBucketStart(candle.time, timeframe) ?? candle.time;
    map.set(bucketStart, {
      ...candle,
      source: 'history',
      closed: true,
    });
  }

  for (const candle of sortAndDedupeCandles(liveCandles)) {
    const bucketStart = getBucketStart(candle.time, timeframe) ?? candle.time;
    mergeCandleIntoMap(map, { ...candle, time: bucketStart }, {
      source: 'live_candle',
      closed: false,
      volumeStrategy: 'sum',
    });
  }

  return materializeCandleMap(map, limit);
};
