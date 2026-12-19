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
import { getMemoryBudgetScale } from '../../../utils/devicePerformanceTier';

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

// WeakSet tracking arrays whose container AND every element candle are frozen
// (e.g. immutable series committed by `LiveCandleStreamManager.commit`), so reads
// can return the frozen series directly without cloning up to 2,500 candle objects.
const deepFrozenCandleArrays = new WeakSet<readonly Candle[]>();

export function markCandlesPreSanitized(candles: readonly Candle[]): void {
  preSanitizedCandleArrays.add(candles);
}

export function markCandlesDeepFrozen(candles: readonly Candle[]): void {
  preSanitizedCandleArrays.add(candles);
  deepFrozenCandleArrays.add(candles);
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

  private getEffectiveMaxEntries(): number {
    const scale = getMemoryBudgetScale();
    if (scale >= 1) {
      return this.maxEntries;
    }
    return Math.min(this.maxEntries, Math.max(3, Math.round(this.maxEntries * scale)));
  }

  private getEffectiveMaxCandlesPerEntry(): number {
    const scale = getMemoryBudgetScale();
    if (scale >= 1) {
      return this.maxCandlesPerEntry;
    }
    return Math.min(
      this.maxCandlesPerEntry,
      Math.max(500, Math.round(this.maxCandlesPerEntry * scale)),
    );
  }

  // Zero-allocation length check (does not clone cached candle arrays or touch LRU order).
  peekLength(symbol: string, timeframe: string): number {
    const entry = this.entries.get(createCandleStreamKey(symbol, timeframe));
    return entry ? Math.min(entry.candles.length, this.getEffectiveMaxCandlesPerEntry()) : 0;
  }

  // Zero-allocation committed-history length check for prefetch reuse.
  peekCommittedHistoryLength(symbol: string, timeframe: string): number {
    const entry = this.entries.get(createCandleStreamKey(symbol, timeframe));
    if (!entry || !entry.hasCommittedHistory) {
      return 0;
    }
    return Math.min(entry.candles.length, this.getEffectiveMaxCandlesPerEntry());
  }

  private readEntryCandles(entry: CacheEntry): Candle[] {
    const source = entry.candles;
    const effectiveMaxCandles = this.getEffectiveMaxCandlesPerEntry();
    const bounded =
      source.length > effectiveMaxCandles
        ? source.slice(-effectiveMaxCandles)
        : source;

    // Deep-frozen immutable arrays (committed by LiveCandleStreamManager) cannot
    // be mutated by callers, so return directly without cloning 2,500 objects.
    if (deepFrozenCandleArrays.has(source)) {
      return bounded as Candle[];
    }

    return bounded.map((candle) => ({ ...candle }));
  }

  // Returns candles for a (symbol, timeframe) pair (avoiding clones for frozen arrays)
  // and marks the entry as most-recently-used so active charts stay warm in memory.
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

    return this.readEntryCandles(entry);
  }

  // Returns candles ONLY when the cached entry contains committed backend REST/history
  // bars (never live-tick-only 1-bar bootstrap data).
  getCommittedHistory(symbol: string, timeframe: string): Candle[] {
    const key = createCandleStreamKey(symbol, timeframe);
    const entry = this.entries.get(key);
    if (!entry || !entry.hasCommittedHistory || entry.candles.length === 0) {
      return [];
    }

    entry.updatedAt = this.nextUpdatedAt();
    this.entries.delete(key);
    this.entries.set(key, entry);

    return this.readEntryCandles(entry);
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
    const effectiveMaxCandles = this.getEffectiveMaxCandlesPerEntry();
    const safeCandles = preSanitizedCandleArrays.has(candles)
      ? (candles as Candle[])
      : sanitizeCandlesForChart(candles, { timeframe }).slice(-effectiveMaxCandles);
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
  // already sanitized the candle array: stores the frozen series by reference
  // without a 2,500-ref `.slice(-2500)` copy on every tick (capping lazily on read).
  setSanitized(
    symbol: string,
    timeframe: string,
    sanitizedCandles: readonly Candle[],
    options?: CandleMemoryCacheWriteOptions,
  ): Candle[] {
    const key = createCandleStreamKey(symbol, timeframe);
    const stored = sanitizedCandles as Candle[];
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

  // Enforces the LRU memory cap by keeping only the capability-scaled most recently accessed charts.
  private trim(): void {
    this.trimToRecent(this.getEffectiveMaxEntries());
  }

  // Returns a strictly increasing sequence number for LRU ordering (more reliable
  // than millisecond wall-clock timestamps when multiple writes happen back-to-back).
  private nextUpdatedAt(): number {
    this.updateSequence += 1;
    return this.updateSequence;
  }

  /** Returns the current number of cached series without computing scaled caps. */
  getEntryCount(): number {
    return this.entries.size;
  }

  /** Returns read-only statistics about cached chart entries. */
  getStats(): { entryCount: number; maxEntries: number; totalCandles: number } {
    let totalCandles = 0;
    for (const entry of this.entries.values()) {
      totalCandles += entry.candles.length;
    }
    return {
      entryCount: this.entries.size,
      maxEntries: this.getEffectiveMaxEntries(),
      totalCandles,
    };
  }
}

// Shared singleton instance used across chart prefetching and live streams.
export const candleMemoryCache = new CandleMemoryCache();

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'manual') {
    candleMemoryCache.trimToRecent(1);
    return;
  }
  if (candleMemoryCache.getEntryCount() <= 1) {
    return;
  }
  const keepCount = Math.max(1, Math.round(2 * getMemoryBudgetScale()));
  candleMemoryCache.trimToRecent(keepCount);
});
