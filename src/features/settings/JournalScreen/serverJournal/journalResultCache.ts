// =============================================================================
// FILE: src/features/settings/JournalScreen/serverJournal/journalResultCache.ts
//
// WHAT THIS FILE DOES (in simple words):
// Creates a small, memory-safe in-memory cache (`createJournalResultCache`)
// that stores recent Server Journal filter responses so switching back and
// forth between filters feels instant without growing memory forever.
//
// HOW IT WORKS:
// Implements an LRU (Least Recently Used) eviction policy using a JavaScript
// `Map`: reading a key moves it to the most-recent position, and writing evicts
// the oldest cached filter responses whenever the cache exceeds 8 entries
// (`JOURNAL_CACHE_MAX_ENTRIES`) or 4,000 total rows (`JOURNAL_CACHE_MAX_ROWS`).
// Oversized single responses (>4,000 rows) are skipped from caching instead of
// being truncated so the screen always displays the complete response.
// =============================================================================

import type { JournalLogEntry } from './journalModel';
import { registerMemoryPressureListener } from '../../../../utils/memoryPressure';
import { getMemoryBudgetScale } from '../../../../utils/devicePerformanceTier';

// Safety caps keeping cached filter responses bounded in memory.
export const JOURNAL_CACHE_MAX_ENTRIES = 8;
export const JOURNAL_CACHE_MAX_ROWS = 4_000;

const getEffectiveJournalMaxEntries = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) return JOURNAL_CACHE_MAX_ENTRIES;
  return Math.min(
    JOURNAL_CACHE_MAX_ENTRIES,
    Math.max(2, Math.round(JOURNAL_CACHE_MAX_ENTRIES * scale)),
  );
};

const getEffectiveJournalMaxRows = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) return JOURNAL_CACHE_MAX_ROWS;
  return Math.min(
    JOURNAL_CACHE_MAX_ROWS,
    Math.max(1_000, Math.round(JOURNAL_CACHE_MAX_ROWS * scale)),
  );
};

type TrackedJournalCacheHandle = {
  clear: () => void;
  getStats: () => { entryCount: number; rowCount: number };
};

// Tracks only non-empty cache instances (added lazily on `set`, removed on `clear`)
// so discarded `useRef(createJournalResultCache())` shells never accumulate.
const activeJournalCaches = new Set<TrackedJournalCacheHandle>();

registerMemoryPressureListener((reason) => {
  if (reason === 'background' || reason === 'memoryWarning' || reason === 'manual') {
    for (const cache of Array.from(activeJournalCaches)) {
      cache.clear();
    }
  }
});

/** Returns aggregate read-only diagnostics across all active server journal caches. */
export function getJournalResultCacheStats(): {
  cacheInstances: number;
  entryCount: number;
  rowCount: number;
} {
  let entryCount = 0;
  let rowCount = 0;
  for (const cache of activeJournalCaches) {
    const stats = cache.getStats();
    entryCount += stats.entryCount;
    rowCount += stats.rowCount;
  }
  return {
    cacheInstances: activeJournalCaches.size,
    entryCount,
    rowCount,
  };
}

/** Retain recent filters without retaining every response from a long search session. */
export function createJournalResultCache() {
  const entries = new Map<string, JournalLogEntry[]>();
  let rowCount = 0;

  // Deletes one cached response and subtracts its rows from the running total.
  const remove = (key: string) => {
    const rows = entries.get(key);
    if (rows) rowCount -= rows.length;
    entries.delete(key);
  };

  const cache = {
    // Looks up cached rows and refreshes their recency so least-used entries get evicted first.
    get(key: string) {
      const rows = entries.get(key);
      if (rows) {
        entries.delete(key);
        entries.set(key, rows);
      }

      return rows;
    },

    // Stores a filter response and evicts the oldest entries until both entry and row limits are respected.
    set(key: string, rows: JournalLogEntry[]) {
      remove(key);

      // The active screen still renders the full response; only optional cached
      // copies are bounded. Never truncate journal results to fit the cache.
      const maxEntries = getEffectiveJournalMaxEntries();
      const maxRows = getEffectiveJournalMaxRows();
      if (rows.length > maxRows) {
        if (entries.size === 0) activeJournalCaches.delete(cache);
        return;
      }
      entries.set(key, rows);
      rowCount += rows.length;
      while (entries.size > maxEntries || rowCount > maxRows) {
        remove(entries.keys().next().value!);
      }
      if (entries.size > 0) {
        activeJournalCaches.add(cache);
      } else {
        activeJournalCaches.delete(cache);
      }
    },

    // Wipes all cached filter results and resets the row counter (used on account/session switch).
    clear() {
      entries.clear();
      rowCount = 0;
      activeJournalCaches.delete(cache);
    },

    /** Returns read-only diagnostics about the journal result cache. */
    getStats(): { entryCount: number; rowCount: number } {
      return { entryCount: entries.size, rowCount };
    },
  };

  return cache;
}
