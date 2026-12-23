// =============================================================================
// FILE: src/services/calendarStorage.ts
//
// Session-scoped local persistence for Calendar cold-start hydration & offline
// viewing (`syncToken`, cached month summaries, cached event entities, user
// calendars, and calendar preferences). Uses `@react-native-async-storage/async-storage`
// with safe lazy resolution so pure Node tests work with zero native dependencies.
// =============================================================================

import type {
  CalendarCollection,
  CalendarEventEntity,
  CalendarSummaryMap,
  CalendarUserSettings,
} from '../types/calendar';

export interface CalendarStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface PersistedCalendarSnapshot {
  readonly schemaVersion: 1;
  readonly updatedAtMs: number;
  readonly syncToken: string | null;
  readonly calendars: readonly CalendarCollection[];
  readonly settings: CalendarUserSettings | null;
  readonly summariesByMonth: Readonly<Record<string, CalendarSummaryMap>>;
  readonly eventsByMonth: Readonly<Record<string, readonly CalendarEventEntity[]>>;
}

const STORAGE_KEY_PREFIX = 'rtx5.calendar.cache.v1.';
const MAX_PERSISTED_MONTHS = 6;

const EMPTY_SNAPSHOT: PersistedCalendarSnapshot = Object.freeze({
  schemaVersion: 1,
  updatedAtMs: 0,
  syncToken: null,
  calendars: [],
  settings: null,
  summariesByMonth: {},
  eventsByMonth: {},
});

let cachedAsyncStorage: CalendarStorageAdapter | null | undefined;

function resolveDefaultStorage(): CalendarStorageAdapter | null {
  if (cachedAsyncStorage !== undefined) {
    return cachedAsyncStorage;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as {
      default?: CalendarStorageAdapter;
    } & Partial<CalendarStorageAdapter>;
    const candidate = mod?.default ?? mod;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function' &&
      typeof candidate.removeItem === 'function'
    ) {
      cachedAsyncStorage = candidate as CalendarStorageAdapter;
      return cachedAsyncStorage;
    }
  } catch {
    // Pure Node environment without RN AsyncStorage native module.
  }
  cachedAsyncStorage = null;
  return null;
}

function buildScopeStorageKey(scopeNamespace: string): string {
  const safeScope = scopeNamespace.trim().replace(/[^a-zA-Z0-9:_-]/g, '_') || 'default';
  return `${STORAGE_KEY_PREFIX}${safeScope}`;
}

function trimMonthRecord<TValue>(
  record: Readonly<Record<string, TValue>>,
  maxEntries: number,
): Record<string, TValue> {
  const keys = Object.keys(record).sort();
  if (keys.length <= maxEntries) {
    return { ...record };
  }
  const keep = keys.slice(keys.length - maxEntries);
  const trimmed: Record<string, TValue> = {};
  for (const key of keep) {
    trimmed[key] = record[key];
  }
  return trimmed;
}

export function createCalendarStorage(adapter?: CalendarStorageAdapter) {
  const getAdapter = (): CalendarStorageAdapter | null => adapter ?? resolveDefaultStorage();

  async function readSnapshot(scopeNamespace: string): Promise<PersistedCalendarSnapshot> {
    const store = getAdapter();
    if (!store) return EMPTY_SNAPSHOT;
    try {
      const raw = await store.getItem(buildScopeStorageKey(scopeNamespace));
      if (!raw) return EMPTY_SNAPSHOT;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return EMPTY_SNAPSHOT;
      const candidate = parsed as Partial<PersistedCalendarSnapshot>;
      if (candidate.schemaVersion !== 1) return EMPTY_SNAPSHOT;
      return {
        schemaVersion: 1,
        updatedAtMs: typeof candidate.updatedAtMs === 'number' ? candidate.updatedAtMs : 0,
        syncToken: typeof candidate.syncToken === 'string' ? candidate.syncToken : null,
        calendars: Array.isArray(candidate.calendars) ? candidate.calendars : [],
        settings: candidate.settings ?? null,
        summariesByMonth:
          candidate.summariesByMonth && typeof candidate.summariesByMonth === 'object'
            ? candidate.summariesByMonth
            : {},
        eventsByMonth:
          candidate.eventsByMonth && typeof candidate.eventsByMonth === 'object'
            ? candidate.eventsByMonth
            : {},
      };
    } catch {
      return EMPTY_SNAPSHOT;
    }
  }

  async function writeSnapshot(
    scopeNamespace: string,
    patch: Partial<Omit<PersistedCalendarSnapshot, 'schemaVersion'>>,
  ): Promise<PersistedCalendarSnapshot> {
    const existing = await readSnapshot(scopeNamespace);
    const next: PersistedCalendarSnapshot = {
      schemaVersion: 1,
      updatedAtMs: patch.updatedAtMs ?? Date.now(),
      syncToken: patch.syncToken !== undefined ? patch.syncToken : existing.syncToken,
      calendars: patch.calendars !== undefined ? patch.calendars : existing.calendars,
      settings: patch.settings !== undefined ? patch.settings : existing.settings,
      summariesByMonth: trimMonthRecord(
        patch.summariesByMonth !== undefined ? patch.summariesByMonth : existing.summariesByMonth,
        MAX_PERSISTED_MONTHS,
      ),
      eventsByMonth: trimMonthRecord(
        patch.eventsByMonth !== undefined ? patch.eventsByMonth : existing.eventsByMonth,
        MAX_PERSISTED_MONTHS,
      ),
    };
    const store = getAdapter();
    if (store) {
      try {
        await store.setItem(buildScopeStorageKey(scopeNamespace), JSON.stringify(next));
      } catch {
        // Ignore storage quota / I/O errors cleanly.
      }
    }
    return next;
  }

  async function saveSyncToken(scopeNamespace: string, syncToken: string | null): Promise<void> {
    await writeSnapshot(scopeNamespace, { syncToken });
  }

  async function saveMonthSummary(
    scopeNamespace: string,
    monthKey: string,
    summary: CalendarSummaryMap,
  ): Promise<void> {
    const existing = await readSnapshot(scopeNamespace);
    await writeSnapshot(scopeNamespace, {
      summariesByMonth: {
        ...existing.summariesByMonth,
        [monthKey]: summary,
      },
    });
  }

  async function saveMonthEvents(
    scopeNamespace: string,
    monthKey: string,
    events: readonly CalendarEventEntity[],
  ): Promise<void> {
    const existing = await readSnapshot(scopeNamespace);
    await writeSnapshot(scopeNamespace, {
      eventsByMonth: {
        ...existing.eventsByMonth,
        [monthKey]: events,
      },
    });
  }

  async function clearScope(scopeNamespace: string): Promise<void> {
    const store = getAdapter();
    if (!store) return;
    try {
      await store.removeItem(buildScopeStorageKey(scopeNamespace));
    } catch {
      // Ignore cleanup errors.
    }
  }

  return {
    readSnapshot,
    writeSnapshot,
    saveSyncToken,
    saveMonthSummary,
    saveMonthEvents,
    clearScope,
  };
}

export type CalendarStorage = ReturnType<typeof createCalendarStorage>;

export const calendarStorage: CalendarStorage = createCalendarStorage();
