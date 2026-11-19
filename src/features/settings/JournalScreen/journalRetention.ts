// =============================================================================
// FILE: src/features/settings/JournalScreen/journalRetention.ts
//
// WHAT THIS FILE DOES (in simple words):
// Contains pure date-and-time helper functions that enforce the local trade
// journal's "today only" retention window (keeping entries from local midnight
// today up to midnight tomorrow and filtering out older days).
//
// KEY PARTS:
// - `filterClosedHistoryByRange`: filters closed broker positions to a given
//   Unix-second `[from, to)` window, normalizing timestamps that arrive in
//   seconds, milliseconds, microseconds, or nanoseconds.
// - `advanceJournalSelectionForToday`: rolls a date picker forward to the new
//   today when the calendar day turns over at midnight.
// - `getJournalDayStartMs` / `getJournalNextDayStartMs`: compute local midnight
//   boundaries for "today".
// - `isJournalEntryWithinRetention` / `filterJournalEntriesByRetention`: keep
//   only `TradeJournalEntry` items whose timestamp falls inside today.
// =============================================================================

import type { ClosedPosition } from '../../../api/positions';
import type { TradeJournalEntry } from './types';

// Converts server timestamps sent in nanoseconds, microseconds, milliseconds, or seconds into whole Unix seconds.
function normalizeHistoryTimestampSeconds(value: unknown): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  if (numeric > 4.2e16) return Math.floor(numeric / 1_000_000_000);
  if (numeric > 4.2e13) return Math.floor(numeric / 1_000_000);
  if (numeric > 4.2e10) return Math.floor(numeric / 1_000);

  return Math.floor(numeric);
}

// Keeps closed positions whose close time falls inside the half-open Unix-second window [from, to).
// Records with no usable timestamp are kept so valid server rows are not silently dropped.
export function filterClosedHistoryByRange(
  records: ClosedPosition[],
  from: number,
  to: number,
): ClosedPosition[] {
  return records.filter((record) => {
    const closedAt = normalizeHistoryTimestampSeconds(record.time_close ?? record.time_update);
    return closedAt == null || (closedAt >= from && closedAt < to);
  });
}

// Advances the selected calendar date to the new today when midnight rolls over or if a future date was selected.
export function advanceJournalSelectionForToday(
  selectedDateIso: string,
  previousTodayDateIso: string,
  todayDateIso: string,
): string {
  return selectedDateIso === previousTodayDateIso || selectedDateIso > todayDateIso
    ? todayDateIso
    : selectedDateIso;
}

// Parses a journal entry's trade date (falling back to creation time, or 0 if invalid) into epoch milliseconds.
export function getJournalEntryTime(entry: TradeJournalEntry): number {
  const dateMs = Date.parse(entry.date);
  if (Number.isFinite(dateMs)) {
    return dateMs;
  }

  const createdMs = Date.parse(entry.createdAt);

  return Number.isFinite(createdMs) ? createdMs : 0;
}

// Returns the Unix millisecond timestamp for local midnight (00:00:00.000) of the given day.
export function getJournalDayStartMs(nowMs = Date.now()): number {
  const dayStart = new Date(nowMs);
  dayStart.setHours(0, 0, 0, 0);
  return dayStart.getTime();
}

// Returns the Unix millisecond timestamp for local midnight at the start of the next day.
export function getJournalNextDayStartMs(nowMs = Date.now()): number {
  const nextDayStart = new Date(nowMs);
  nextDayStart.setHours(24, 0, 0, 0);
  return nextDayStart.getTime();
}

// Checks whether a single journal entry occurred during today's local calendar window.
export function isJournalEntryWithinRetention(
  entry: TradeJournalEntry,
  nowMs = Date.now(),
): boolean {
  const entryTime = getJournalEntryTime(entry);
  return entryTime >= getJournalDayStartMs(nowMs) && entryTime < getJournalNextDayStartMs(nowMs);
}

// Filters a list of journal entries down to only those recorded today.
export function filterJournalEntriesByRetention(
  entries: TradeJournalEntry[],
  nowMs = Date.now(),
): TradeJournalEntry[] {
  return entries.filter((entry) => isJournalEntryWithinRetention(entry, nowMs));
}
