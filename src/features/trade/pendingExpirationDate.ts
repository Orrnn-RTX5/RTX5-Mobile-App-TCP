// =============================================================================
// FILE: src/features/trade/pendingExpirationDate.ts
//
// WHAT THIS FILE DOES (in simple words):
// Formats and parses the local calendar date (`YYYY-MM-DD`) and 24-hour clock
// time (`HH:MM`) used when a trader sets a "Specified Date" expiration on a
// pending order. Rejects invalid calendar dates (like Feb 31) and out-of-range
// times safely by returning `null`.
// =============================================================================

// Zero-pads a single-digit calendar/clock integer (e.g., 5 -> "05").
const pad = (value: number) => String(value).padStart(2, '0');

// Formats a Date into local "YYYY-MM-DD" format for the calendar picker.
export function formatPendingExpiryDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Formats a Date into local 24-hour "HH:MM" format for the expiration time input.
export function formatPendingExpiryTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Parses a "YYYY-MM-DD" string onto `current` while rejecting roll-over dates like Feb 31.
export function pendingExpiryWithLocalDate(current: Date, text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const next = new Date(current);
  next.setFullYear(year, month - 1, day);
  next.setSeconds(0, 0);

  return Number.isFinite(next.getTime()) && next.getFullYear() === year && next.getMonth() === month - 1 && next.getDate() === day ? next : null;
}

// Parses a 24-hour "H:MM" or "HH:MM" string onto `current`, returning null if out of range.
export function pendingExpiryWithLocalTime(current: Date, text: string): Date | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  const next = new Date(current);
  next.setHours(hours, minutes, 0, 0);

  return Number.isFinite(next.getTime()) && next.getHours() === hours && next.getMinutes() === minutes ? next : null;
}

// Parses a "YYYY-MM-DD" string and pins the expiration to the end of that local calendar day (23:59:59).
export function pendingExpiryEndOfLocalDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const next = new Date(year, month - 1, day, 23, 59, 59, 0);

  return Number.isFinite(next.getTime()) && next.getFullYear() === year && next.getMonth() === month - 1 && next.getDate() === day ? next : null;
}

// Returns true when a GTD Unix-seconds timestamp represents a date-only "Specified day" (local 23:59:59).
export function isEndOfLocalDayTimestamp(expirySeconds: number | null | undefined): boolean {
  if (!expirySeconds || !Number.isFinite(expirySeconds) || expirySeconds <= 0) return false;
  const date = new Date(expirySeconds * 1000);
  if (Number.isNaN(date.getTime())) return false;
  return date.getHours() === 23 && date.getMinutes() === 59 && date.getSeconds() === 59;
}

// Default future Unix-seconds timestamp for "Specified" (date + HH:mm with seconds = 0).
export function defaultSpecifiedDateTimeExpirySeconds(now = new Date()): number {
  const next = new Date(now);
  next.setHours(23, 59, 0, 0);
  if (Math.floor(next.getTime() / 1000) <= Math.floor(now.getTime() / 1000) + 60) {
    next.setDate(next.getDate() + 1);
  }
  return Math.floor(next.getTime() / 1000);
}

// Default future Unix-seconds timestamp for "Specified day" (end of chosen calendar day at 23:59:59).
export function defaultSpecifiedDayExpirySeconds(now = new Date()): number {
  const next = new Date(now);
  next.setHours(23, 59, 59, 0);
  if (Math.floor(next.getTime() / 1000) <= Math.floor(now.getTime() / 1000) + 60) {
    next.setDate(next.getDate() + 1);
  }
  return Math.floor(next.getTime() / 1000);
}
