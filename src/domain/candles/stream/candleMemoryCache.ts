// =============================================================================
// FILE: src/domain/candles/stream/candleMemoryCache.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides a fast, bounded in-memory (RAM) cache of recently viewed or
// prefetched chart candle arrays, keyed by `(symbol, timeframe)`. When a user
// switches back to a chart they visited a moment ago, `LiveCandleStreamManager`
// reads from here synchronously so the chart paints on the very first frame.
//
// HOW IT WORKS:
// - Uses an LRU (least-recently-used) eviction policy via `updateSequence` so
//   memory stays capped at `maxEntries` charts and `maxCandlesPerEntry` bars.
// - Sanitizes candles on write and returns shallow clones on read so external
//   callers can never accidentally mutate cached bars.
// =============================================================================

import type { Candle, CandleStreamKey } from '../core/candleTypes';
import { createCandleStreamKey } from '../core/timeframeUtils';
import { sanitizeCandlesForChart } from '../normalization/chartAdapter';
import {
  MAX_CANDLE_CACHE_ENTRIES,
  MAX_CANDLE_SERIES_LENGTH,
} from '../core/candles';
import { registerMemoryPressureListener } from '../../../utils/memoryPressure';

// Internal record stored for each cached (symbol, timeframe) chart series.
type CacheEntry = {
  key: CandleStreamKey;
  candles: Candle[];
  updatedAt: number;
  hasCommittedHistory: boolean;
};

type CandleMemoryCacheWriteOptions = {
  hasCommittedHistory?: boolean;
};

const inferSeriesHasCommittedHistory = (candles: readonly Candle[]): boolean =>
  candles.length > 0 &&
  candles.some((candle) => {
    const record = candle as Record<string, unknown>;
    return (
      record.source !== 'live' &&
      record.source !== 'live_candle' &&
      record.closed !== false
    );
  });

// WeakSet tracking candle arrays already verified by `sanitizeCandlesForChart` so
// 60Hz live commits skip a duplicate O(N) sanitization pass when writing to RAM cache.
const preSanitizedCandleArrays = new WeakSet<readonly Candle[]>();

export function markCandlesPreSanitized(candles: readonly Candle[]): void {
  preSanitizedCandleArrays.add(candles);
}

// Bounded in-RAM LRU cache storing sanitized candle series per (symbol, timeframe).
export class CandleMemoryCache {
  private entries = new Map<CandleStreamKey, CacheEntry>();
  private updateSequence = 0;

  // Allow custom entry/candle caps in unit tests while defaulting to production limits.
  constructor(
    private readonly maxEntries = MAX_CANDLE_CACHE_ENTRIES,
    private readonly maxCandlesPerEntry = MAX_CANDLE_SERIES_LENGTH,
  ) {}

  // Returns shallow-cloned candles for a (symbol, timeframe) pair and marks the
  // entry as most-recently-used so active charts stay warm in memory.
  get(symbol: string, timeframe: string): Candle[] {
    const key = createCandleStreamKey(symbol, timeframe);
    const entry = this.entries.get(key);
    if (!entry) {
      return [];
    }

    entry.updatedAt = this.nextUpdatedAt();
    // Refresh Map insertion order so LRU eviction is O(1) without sorting.
    this.entries.delete(key);
    this.entries.set(key, entry);

    return entry.candles.map((candle) => ({ ...candle }));
  }

  // Returns shallow-cloned candles ONLY when the cached entry contains committed
  // backend REST/history bars (never live-tick-only 1-bar bootstrap data).
  getCommittedHistory(symbol: string, timeframe: string): Candle[] {
    const key = createCandleStreamKey(symbol, timeframe);
    const entry = this.entries.get(key);
    if (!entry || !entry.hasCommittedHistory || entry.candles.length === 0) {
      return [];
    }

    entry.updatedAt = this.nextUpdatedAt();
    this.entries.delete(key);
    this.entries.set(key, entry);

    return entry.candles.map((candle) => ({ ...candle }));
  }

  // Sanitizes and caps the candle list to the newest bars, saves it into RAM,
  // and evicts the least-recently-used chart if the cache exceeds `maxEntries`.
  set(
    symbol: string,
    timeframe: string,
    candles: readonly Candle[],
    options?: CandleMemoryCacheWriteOptions,
  ): Candle[] {
    const key = createCandleStreamKey(symbol, timeframe);
    const safeCandles = preSanitizedCandleArrays.has(candles)
      ? (candles.length > this.maxCandlesPerEntry
          ? candles.slice(-this.maxCandlesPerEntry)
          : (candles as Candle[]))
      : sanitizeCandlesForChart(candles, { timeframe }).slice(-this.maxCandlesPerEntry);
    const hasCommittedHistory =
      options?.hasCommittedHistory ?? inferSeriesHasCommittedHistory(safeCandles);
    this.entries.delete(key);
    this.entries.set(key, {
      key,
      candles: safeCandles,
      updatedAt: this.nextUpdatedAt(),
      hasCommittedHistory,
    });

    this.trim();

    return safeCandles;
  }

  // Fast path for callers (such as `LiveCandleStreamManager.commit`) that have
  // already sanitized and capped the candle array, avoiding duplicate O(N) scans
  // and object allocations on every live tick.
  setSanitized(
    symbol: string,
    timeframe: string,
    sanitizedCandles: readonly Candle[],
    options?: CandleMemoryCacheWriteOptions,
  ): Candle[] {
    const key = createCandleStreamKey(symbol, timeframe);
    const stored = sanitizedCandles.length > this.maxCandlesPerEntry
      ? sanitizedCandles.slice(-this.maxCandlesPerEntry)
      : (sanitizedCandles as Candle[]);
    const hasCommittedHistory =
      options?.hasCommittedHistory ?? inferSeriesHasCommittedHistory(stored);
    this.entries.delete(key);
    this.entries.set(key, {
      key,
      candles: stored,
      updatedAt: this.nextUpdatedAt(),
      hasCommittedHistory,
    });

    this.trim();

    return stored;
  }

  // Drops older cached contexts under OS memory pressure or backgrounding while
  // preserving the `maxKeep` most recently used charts for instant resume.
  trimToRecent(maxKeep = 2): void {
    const limit = Math.max(0, maxKeep);
    if (this.entries.size <= limit) {
      return;
    }

    if (limit === 0) {
      this.entries.clear();
      return;
    }

    // `this.entries` is maintained in oldest-to-newest LRU insertion order.
    while (this.entries.size > limit) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  // Removes one (symbol, timeframe) series from RAM (for example after a forced refresh).
  delete(symbol: string, timeframe: string): void {
    this.entries.delete(createCandleStreamKey(symbol, timeframe));
  }

  // Drops every cached chart series (used on account switch, broker switch, or logout).
  clear(): void {
    this.entries.clear();
  }

  // Enforces the LRU memory cap by keeping only the `maxEntries` most recently accessed charts.
  private trim(): void {
    this.trimToRecent(this.maxEntries);
  }

  // Returns a strictly increasing sequence number for LRU ordering (more reliable
  // than millisecond wall-clock timestamps when multiple writes happen back-to-back).
  private nextUpdatedAt(): number {
    this.updateSequence += 1;
    return this.updateSequence;
  }

  /** Returns read-only statistics about cached chart entries. */
  getStats(): { entryCount: number; maxEntries: number; totalCandles: number } {
    let totalCandles = 0;
    for (const entry of this.entries.values()) {
      totalCandles += entry.candles.length;
    }
    return {
      entryCount: this.entries.size,
      maxEntries: this.maxEntries,
      totalCandles,
    };
  }
}

// Shared singleton instance used across chart prefetching and live streams.
export const candleMemoryCache = new CandleMemoryCache();

registerMemoryPressureListener((reason) => {
  candleMemoryCache.trimToRecent(reason === 'memoryWarning' || reason === 'manual' ? 1 : 2);
});
