import { create } from 'zustand';

export type SystemJournalEntryType = 'info' | 'success' | 'warning' | 'error';

export interface SystemJournalEntry {
  id: string;
  time: number; // Unix epoch ms
  type: SystemJournalEntryType;
  message: string;
  details?: string;
}

interface SystemJournalState {
  entries: SystemJournalEntry[];
  addEntry: (
    type: SystemJournalEntryType,
    message: string,
    details?: string,
    playAlert?: boolean,
  ) => void;
  clearEntries: () => void;
}

const MAX_SYSTEM_JOURNAL_ENTRIES = 200;
const DEDUPLICATION_WINDOW_MS = 1_000;

export const useSystemJournalStore = create<SystemJournalState>((set) => ({
  entries: [
    {
      id: 'init-1',
      time: Date.now(),
      type: 'info',
      message: 'Welcome to the terminal',
      details: 'System initialized and ready for connection.',
    },
  ],
  addEntry: (type, message, details) => {
    const now = Date.now();
    set((state) => {
      const latest = state.entries[0];
      if (
        latest &&
        latest.message === message &&
        now - latest.time < DEDUPLICATION_WINDOW_MS
      ) {
        return state;
      }

      const nextEntry: SystemJournalEntry = {
        id: `sys-${now}-${Math.random().toString(36).slice(2, 8)}`,
        time: now,
        type,
        message,
        ...(details !== undefined ? { details } : {}),
      };

      return {
        entries: [nextEntry, ...state.entries].slice(0, MAX_SYSTEM_JOURNAL_ENTRIES),
      };
    });
  },
  clearEntries: () => set({ entries: [] }),
}));
