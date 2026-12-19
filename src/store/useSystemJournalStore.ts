// ============================================================================
// FILE: src/store/useSystemJournalStore.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Defines an in-memory Zustand store (`useSystemJournalStore`) that maintains
//   a bounded, newest-first list of client-side system journal entries
//   (`SystemJournalEntry`):
//     1. Initial State: Seeds `entries` with a single `'init-1'` info record
//        (`"Welcome to the terminal"` / `"System initialized and ready for connection."`).
//     2. `addEntry(type, message, details, playAlert)`:
//        - Deduplication Gate: Suppresses rapid consecutive identical messages
//          when the newest entry (`state.entries[0]`) has the exact same
//          `message` and was recorded less than `DEDUPLICATION_WINDOW_MS`
//          (1,000 ms) ago.
//        - Bounded Prepend: Generates a unique `sys-<timestamp>-<random>` ID,
//          prepends the new entry to the front of `entries` (newest first), and
//          caps the array length at `MAX_SYSTEM_JOURNAL_ENTRIES` (200).
//     3. `clearEntries()`: Resets `entries` to an empty array (`[]`).
// ============================================================================

// Import `create` from Zustand to construct the reactive in-memory store.
import { create } from 'zustand';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import { getMemoryBudgetScale } from '../utils/devicePerformanceTier';

// Union type representing the allowed severity levels for a system journal entry.
export type SystemJournalEntryType = 'info' | 'success' | 'warning' | 'error';

// Data structure representing a single system journal record stored in `useSystemJournalStore`.
export interface SystemJournalEntry {
  // Unique string identifier for the entry (e.g., `'init-1'` or `'sys-<epochMs>-<rand>'`).
  id: string;

  // Creation timestamp in Unix epoch milliseconds (`Date.now()`).
  time: number; // Unix epoch ms

  // Severity classification of the log record (`'info'`, `'success'`, `'warning'`, or `'error'`).
  type: SystemJournalEntryType;

  // Primary human-readable log message (also used as the 1-second consecutive deduplication key).
  message: string;

  // Optional secondary diagnostic or descriptive text attached to the entry.
  details?: string;
}

// Shape of the state and actions exposed by `useSystemJournalStore`.
interface SystemJournalState {
  // Newest-first array of system journal entries, bounded to `MAX_SYSTEM_JOURNAL_ENTRIES` (200).
  entries: SystemJournalEntry[];

  // Appends a new system journal entry at index 0 unless deduplicated within `DEDUPLICATION_WINDOW_MS`.
  addEntry: (
    // Severity level for the new entry.
    type: SystemJournalEntryType,

    // Primary log message string.
    message: string,

    // Optional additional details string.
    details?: string,

    // Optional alert flag kept in the signature for web-terminal store API compatibility.
    playAlert?: boolean,
  ) => void;

  // Empties all stored entries back to `[]`.
  clearEntries: () => void;
}

// Hard cap on the number of entries held in memory; entries beyond index 199 are truncated.
const MAX_SYSTEM_JOURNAL_ENTRIES = 200;

// Cap applied when OS background trim fires; `memoryWarning` trims tighter to 40.
const PRESSURE_MAX_SYSTEM_JOURNAL_ENTRIES = 50;
const MEMORY_WARNING_MAX_SYSTEM_JOURNAL_ENTRIES = 40;

// Coalescing window in milliseconds (1,000 ms = 1 second) for suppressing consecutive identical messages.
const DEDUPLICATION_WINDOW_MS = 1_000;

// Create and export the in-memory Zustand store for system journal records.
export const useSystemJournalStore = create<SystemJournalState>((set) => ({
  // Initialize `entries` with a single bootstrap record when the module is first loaded.
  entries: [
    {
      // Static identifier for the initial startup record.
      id: 'init-1',

      // Capture the module initialization time in Unix epoch milliseconds.
      time: Date.now(),

      // Mark the startup record as informational.
      type: 'info',

      // Primary welcome message.
      message: 'Welcome to the terminal',

      // Secondary initialization status text.
      details: 'System initialized and ready for connection.',
    },
  ],

  // Action that validates, deduplicates, and prepends a new `SystemJournalEntry`.
  addEntry: (type, message, details) => {
    // Capture the current wall-clock timestamp in epoch milliseconds.
    const now = Date.now();

    // Run an atomic Zustand state updater function.
    set((state) => {
      // Read the newest existing entry at index 0 (if any).
      const latest = state.entries[0];

      // Check whether a newest entry exists, has the exact same `message`, and arrived within 1,000 ms.
      if (
        // Ensure the store is not empty.
        latest &&
        // Require exact string equality on the primary message.
        latest.message === message &&
        // Require the elapsed time since `latest.time` to be strictly less than `DEDUPLICATION_WINDOW_MS`.
        now - latest.time < DEDUPLICATION_WINDOW_MS
      ) {
        // Return the existing state reference unchanged to drop the duplicate and skip subscriber notifications.
        return state;
      }

      // Construct the new `SystemJournalEntry` object without conditional spread overhead.
      const nextEntry: SystemJournalEntry = {
        id: `sys-${now}-${Math.random().toString(36).slice(2, 8)}`,
        time: now,
        type,
        message,
      };
      if (details !== undefined) {
        nextEntry.details = details;
      }

      // Build the bounded newest-first array in a single allocation (avoids spread + slice).
      const keepCount = Math.min(state.entries.length, MAX_SYSTEM_JOURNAL_ENTRIES - 1);
      const nextEntries = new Array<SystemJournalEntry>(keepCount + 1);
      nextEntries[0] = nextEntry;
      for (let i = 0; i < keepCount; i += 1) {
        nextEntries[i + 1] = state.entries[i];
      }

      return {
        entries: nextEntries,
      };
    });
  },

  // Action that resets `entries` to an empty list.
  clearEntries: () => set({ entries: [] }),
}));

registerMemoryPressureListener((reason) => {
  if (useSystemJournalStore.getState().entries.length <= MEMORY_WARNING_MAX_SYSTEM_JOURNAL_ENTRIES) {
    return;
  }
  const maxKeep =
    reason === 'memoryWarning' || reason === 'manual'
      ? MEMORY_WARNING_MAX_SYSTEM_JOURNAL_ENTRIES
      : Math.max(
          MEMORY_WARNING_MAX_SYSTEM_JOURNAL_ENTRIES,
          Math.round(PRESSURE_MAX_SYSTEM_JOURNAL_ENTRIES * getMemoryBudgetScale()),
        );
  useSystemJournalStore.setState((state) => {
    if (state.entries.length <= maxKeep) {
      return state;
    }
    return { entries: state.entries.slice(0, maxKeep) };
  });
});
