// ============================================================================
// FILE: src/state/journalState.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Persisted Zustand store (`useJournalState`) for manually logged trading
//   journal entries (`manualEntries`), backed by `AsyncStorage` under key
//   `'tradeJournalEntries'`:
//     1. `addEntry(entry)`: Prepends a new `TradeJournalEntry` to `manualEntries`.
//     2. `removeEntry(id)`: Removes a manual entry by its `id`.
//     3. `pruneExpiredEntries(nowMs)`: Filters `manualEntries` through
//        `filterJournalEntriesByRetention` to drop entries older than the
//        retention window.
//     4. Corrupt-data tolerant `AsyncStorage` wrapper: validates JSON on read
//        and deletes unreadable blobs instead of throwing during hydration.
//
// WHAT THIS DOES IN THE UI:
//   - Powers manual trade note/journal entry persistence in the Journal feature
//     (`src/features/settings/JournalScreen`), where user-logged entries can be
//     added, deleted, and retained alongside derived closed-trade records.
// ============================================================================

/**
 * Persistent store for manually logged trading-journal entries.
 *
 * The Journal screen shows these merged with entries auto-derived from the
 * account's real closed-trade history; only the manual ones need persisting —
 * the derived ones are rebuilt from live backend data on every visit.
 */

// React Native AsyncStorage backend used to persist manual journal entries on disk.
import AsyncStorage from '@react-native-async-storage/async-storage';

// Zustand store factory.
import { create } from 'zustand';

// Zustand persistence middleware and deferred coalescing JSON storage adapter.
import { persist } from 'zustand/middleware';
import { createDeferredJsonStorage } from './deferredJsonStorage';

// Retention filter that prunes journal entries older than the retention window.
import { filterJournalEntriesByRetention } from '../features/settings/JournalScreen/journalRetention';

// Domain model for a single trading journal entry.
import type { TradeJournalEntry } from '../features/settings/JournalScreen/types';

// Shape of the `useJournalState` Zustand store.
type JournalState = {
  // UI: List of user-created manual journal entries (newest first).
  manualEntries: TradeJournalEntry[];

  // UI: Prepends a newly created manual journal entry to `manualEntries`.
  addEntry: (entry: TradeJournalEntry) => void;

  // UI: Deletes a manual journal entry by its `id`.
  removeEntry: (id: string) => void;

  // Removes manual entries that have aged past the retention cutoff.
  pruneExpiredEntries: (nowMs?: number) => void;
};

// Cap persisted manual journal notes so AsyncStorage never grows unbounded over months of trading.
const MAX_MANUAL_JOURNAL_ENTRIES = 300;

// Deferred, coalescing, corrupt-data tolerant AsyncStorage adapter (never stringifies synchronously on caller stack).
const journalPersistence = createDeferredJsonStorage<Pick<JournalState, 'manualEntries'>>(
  AsyncStorage,
  (error) => {
    console.error('[Journal] Persisted journal storage error', error);
  },
);

// Persisted Zustand store for manual trading journal entries.
export const useJournalState = create<JournalState>()(
  persist(
    (set) => ({
      // Start with an empty list before AsyncStorage rehydration.
      manualEntries: [],

      // Prepend `entry` so the newest manual note appears first (bounded to 300 entries).
      addEntry: (entry) =>
        set((state) => ({
          manualEntries: [entry, ...state.manualEntries].slice(0, MAX_MANUAL_JOURNAL_ENTRIES),
        })),

      // Filter out the entry matching `id`.
      removeEntry: (id) =>
        set((state) => {
          const next = state.manualEntries.filter((entry) => entry.id !== id);
          return next.length === state.manualEntries.length ? state : { manualEntries: next };
        }),

      // Prune entries older than the retention window relative to `nowMs`.
      pruneExpiredEntries: (nowMs = Date.now()) =>
        set((state) => {
          const next = filterJournalEntriesByRetention(state.manualEntries, nowMs);
          return next.length === state.manualEntries.length ? state : { manualEntries: next };
        }),
    }),
    {
      // AsyncStorage key under which manual journal entries are stored.
      name: 'tradeJournalEntries',

      // Deferred, coalescing, corrupt-data tolerant storage adapter.
      storage: journalPersistence.storage,

      // Persist only the `manualEntries` data array, excluding action functions.
      partialize: (state) => ({ manualEntries: state.manualEntries }),
    },
  ),
);
