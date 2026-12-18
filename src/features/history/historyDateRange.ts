// =============================================================================
// FILE: historyDateRange.ts
//
// What this file does:
// Works out which closed trades, deals and orders belong inside the date range the user picked on
// the History screen (for example "Today", "Last week" or a custom From/To range).
//
// How it works, in short:
// 1. A preset name such as "Last month" is turned into a start and end time in milliseconds.
// 2. Each history record's time is read. The server has sent times in seconds, milliseconds,
//    microseconds, nanoseconds and as text, so every format is converted to milliseconds.
// 3. Records whose time falls outside the range are removed from the list.
//
// Used by: the History screen and the screens that show history totals.
// =============================================================================

// The final date range as two timestamps in milliseconds. null means "no limit on this side" (for
// example, no start date = from the very beginning).
type ResolvedHistoryDateRange = {
  fromMs: number | null;
  toMs: number | null;
};

// Every time field a history record might carry. The server has used different names (snake_case
// and camelCase) over time, so all of them are listed and checked in order. Each one can be a
// number or text.
type ClosedHistoryTimeRecord = {
  time_close?: number | string;
  timeClose?: number | string;
  close_time?: number | string;
  closeTime?: number | string;
  time_done?: number | string;
  timeDone?: number | string;
  closed_at?: number | string;
  time?: number | string;
  time_setup?: number | string;
  timeSetup?: number | string;
  time_update?: number | string;
  timeUpdate?: number | string;
  updated_at?: number | string;
  time_create?: number | string;
  timeCreate?: number | string;
  open_time?: number | string;
  openTime?: number | string;
  time_open?: number | string;
  timeOpen?: number | string;
  created_at?: number | string;
};

// Returns a copy of the date moved to 00:00:00.000 (the very first moment of that day).
function startOfDay(date: Date) {
  // Copy the date first so the caller's Date object is not changed.
  const next = new Date(date.getTime());
  next.setHours(0, 0, 0, 0);
  return next;
}

// Returns a copy of the date moved to 23:59:59.999 (the very last moment of that day).
function endOfDay(date: Date) {
  const next = new Date(date.getTime());
  next.setHours(23, 59, 59, 999);
  return next;
}

// Moves the date back by a number of months, changing the given Date object in place. It avoids
// the JavaScript month overflow problem: going back one month from 31 March would normally land on
// 3 March (because February has no 31st). Here it lands on 28/29 February.
function subtractMonths(date: Date, months: number) {
  // Remember the original day of the month (for example 31).
  const day = date.getDate();

  // Jump to the 1st so changing the month can never overflow into the next month.
  date.setDate(1);

  // Go back the requested number of months (JavaScript handles going back past January).
  date.setMonth(date.getMonth() - months);

  // Find how many days the new month has. Day 0 of the next month means "last day of this month".
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

  // Put back the original day, but never past the end of the new month.
  date.setDate(Math.min(day, lastDay));
}

// Turns a preset name ("Today", "Last week", ...) into a real start/end range. Returns null when
// the name is not a known preset (for example a custom range), so the caller knows to use the
// saved custom dates instead.
function resolvePresetHistoryDateRange(historyRange: string, now = new Date()): ResolvedHistoryDateRange | null {
  // Every preset ends at the end of today.
  const end = endOfDay(now);

  // Start from the beginning of today; the switch below moves it further back.
  const start = startOfDay(now);

  switch (historyRange) {
    // No limits at all: show every record.
    case 'All time':
      return { fromMs: null, toMs: null };

    // Today only: start of today to end of today, so nothing to move.
    case 'Today':
      break;

    // Go back 7 days from the start of today.
    case 'Last week':
      start.setDate(start.getDate() - 7);
      break;
    case 'Last month':
      subtractMonths(start, 1);
      break;
    case 'Last 3 months':
      subtractMonths(start, 3);
      break;
    case 'Last 6 months':
      subtractMonths(start, 6);
      break;
    case 'Last year':
      subtractMonths(start, 12);
      break;

    // Unknown name (for example "Custom"): tell the caller this is not a preset.
    default:
      return null;
  }

  // Convert both dates to millisecond timestamps.
  return { fromMs: start.getTime(), toMs: end.getTime() };
}

// Main entry point: gives the date range that should really be used for filtering. Order of
// preference: 1) a known preset, worked out fresh from today's date,
// 2) the saved custom From/To dates, 3) no limits.
export function resolveEffectiveHistoryDateRange(
  historyRange: string,
  historyFromMs: number | null,
  historyToMs: number | null,
  now = new Date(),
): ResolvedHistoryDateRange {
  // Presets are relative to today. Older app versions persisted their computed
  // dates, which left "Today" stuck on the day it was originally selected.
  const presetRange = resolvePresetHistoryDateRange(historyRange, now);
  if (presetRange) return presetRange;

  // Not a preset, but the user saved custom dates: use them as they are.
  if (historyFromMs != null || historyToMs != null) {
    return {
      fromMs: historyFromMs,
      toMs: historyToMs,
    };
  }

  // Nothing selected at all: no filtering.
  return { fromMs: null, toMs: null };
}

// Converts any time value the server might send into milliseconds since 1970. Returns null when
// the value is missing, empty, zero, negative or cannot be understood.
export function coerceTimestampToMs(raw: unknown): number | null {
  // Accept seconds, milliseconds, microseconds, or ISO strings — the backend
  // for closed positions / deals / orders has historically returned each of
  // these. Without the auto-detect we silently drop every record whose
  // timestamp doesn't happen to be in the expected unit, which is what
  // produced "closed trades not showing in history".
  let numeric: number | null = null;

  // Already a normal number: use it as it is (the unit is worked out further down).
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    numeric = raw;

  // Text value: it may be a number written as text ("1715170000") or a date ("2024.05.08 14:02").
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();

    // Empty text means no time.
    if (!trimmed) return null;

    // Try reading the text as a plain number first.
    const asNumber = Number(trimmed);
    if (Number.isFinite(asNumber)) {
      numeric = asNumber;

    // Not a number, so treat it as a date and time written as text.
    } else {
      // Replace dots with hyphens only if they appear in the date part (e.g. 2024.05.08)
      // This avoids replacing the decimal dot in milliseconds (e.g. 14:02:00.123)
      const normalizedIso = trimmed.replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3').replace(' ', 'T');

      // Let JavaScript read the cleaned-up date text. Date.parse already returns milliseconds, so
      // the result can be returned straight away (NaN means it could not be read).
      const parsedDate = Date.parse(normalizedIso);
      return Number.isFinite(parsedDate) ? parsedDate : null;
    }
  }

  // Zero or negative times are treated as "no time".
  if (numeric === null || numeric <= 0) return null;

  // Very large number: nanoseconds, so divide by one million.
  // Magnitude detection (same convention used elsewhere in the codebase):
  //   > 4.2e16 → nanoseconds
  //   > 4.2e13 → microseconds
  //   > 4.2e10 → milliseconds
  //   else      → seconds
  if (numeric > 4.2e16) return Math.floor(numeric / 1_000_000);

  // Large number: microseconds, so divide by one thousand.
  if (numeric > 4.2e13) return Math.floor(numeric / 1_000);

  // Medium number: already milliseconds.
  if (numeric > 4.2e10) return Math.floor(numeric);

  // Small number: seconds, so multiply by one thousand.
  return Math.floor(numeric * 1000);
}

const closedRecordTimeMsCache = new WeakMap<object, number | null>();
const orderRecordTimeMsCache = new WeakMap<object, number | null>();

// Finds the best time for one history record, in milliseconds. It tries the "closed" times first,
// then "updated", then "opened/created" times, and caches the result per immutable record object.
export function resolveClosedRecordTimeMs(record: ClosedHistoryTimeRecord): number | null {
  if (record && typeof record === 'object') {
    const cached = closedRecordTimeMsCache.get(record);
    if (cached !== undefined) return cached;
  }

  let resolved: number | null = null;
  if (record.time_close !== undefined) resolved = coerceTimestampToMs(record.time_close);
  if (resolved === null && record.timeClose !== undefined) resolved = coerceTimestampToMs(record.timeClose);
  if (resolved === null && record.close_time !== undefined) resolved = coerceTimestampToMs(record.close_time);
  if (resolved === null && record.closeTime !== undefined) resolved = coerceTimestampToMs(record.closeTime);
  if (resolved === null && record.time_done !== undefined) resolved = coerceTimestampToMs(record.time_done);
  if (resolved === null && record.timeDone !== undefined) resolved = coerceTimestampToMs(record.timeDone);
  if (resolved === null && record.closed_at !== undefined) resolved = coerceTimestampToMs(record.closed_at);
  if (resolved === null && record.time !== undefined) resolved = coerceTimestampToMs(record.time);
  if (resolved === null && record.time_update !== undefined) resolved = coerceTimestampToMs(record.time_update);
  if (resolved === null && record.timeUpdate !== undefined) resolved = coerceTimestampToMs(record.timeUpdate);
  if (resolved === null && record.updated_at !== undefined) resolved = coerceTimestampToMs(record.updated_at);
  if (resolved === null && record.time_setup !== undefined) resolved = coerceTimestampToMs(record.time_setup);
  if (resolved === null && record.timeSetup !== undefined) resolved = coerceTimestampToMs(record.timeSetup);
  if (resolved === null && record.time_create !== undefined) resolved = coerceTimestampToMs(record.time_create);
  if (resolved === null && record.timeCreate !== undefined) resolved = coerceTimestampToMs(record.timeCreate);
  if (resolved === null && record.open_time !== undefined) resolved = coerceTimestampToMs(record.open_time);
  if (resolved === null && record.openTime !== undefined) resolved = coerceTimestampToMs(record.openTime);
  if (resolved === null && record.time_open !== undefined) resolved = coerceTimestampToMs(record.time_open);
  if (resolved === null && record.timeOpen !== undefined) resolved = coerceTimestampToMs(record.timeOpen);
  if (resolved === null && record.created_at !== undefined) resolved = coerceTimestampToMs(record.created_at);

  if (record && typeof record === 'object') {
    closedRecordTimeMsCache.set(record, resolved);
  }
  return resolved;
}

export function resolveOrderRecordTimeMs(record: ClosedHistoryTimeRecord & { status?: string }): number | null {
  if (record && typeof record === 'object') {
    const cached = orderRecordTimeMsCache.get(record);
    if (cached !== undefined) return cached;
  }

  const completed = record.status === 'closed' || record.status === 'canceled';
  const primary = completed ? coerceTimestampToMs(record.time_done) : coerceTimestampToMs(record.time_setup);
  const resolved = primary ?? resolveClosedRecordTimeMs(record);

  if (record && typeof record === 'object') {
    orderRecordTimeMsCache.set(record, resolved);
  }
  return resolved;
}

// Keeps only the orders whose time is inside the range. For orders that are finished (closed or
// canceled) the "done" time is used; for others the "setup" time is used. This is the same time
// the History screen shows next to each order.
/** Match the order timestamp displayed in History, including incomplete DTOs. */
export function filterOrderRecordsByDateRange<T extends ClosedHistoryTimeRecord & { status?: string }>(
  records: T[],
  fromMs: number | null,
  toMs: number | null,
): T[] {
  // No range at all: return the list untouched (fast path).
  if (fromMs == null && toMs == null) return records;

  return records.filter((record) => {
    const timeMs = resolveOrderRecordTimeMs(record);
    return timeMs != null && (fromMs == null || timeMs >= fromMs) && (toMs == null || timeMs <= toMs);
  });
}

// Keeps only the closed positions / deals whose time is inside the range.
export function filterClosedRecordsByDateRange<T extends ClosedHistoryTimeRecord>(
  records: T[],
  fromMs: number | null,
  toMs: number | null,
): T[] {
  if (fromMs == null && toMs == null) {
    return records;
  }

  return records.filter((record) => {
    // Work out this record's time.
    const recordTimeMs = resolveClosedRecordTimeMs(record);

    // A record with no readable time cannot be placed in a range, so it is hidden.
    if (recordTimeMs == null) {
      return false;
    }

    // Before the start of the range: hide it.
    if (fromMs != null && recordTimeMs < fromMs) {
      return false;
    }

    // After the end of the range: hide it.
    if (toMs != null && recordTimeMs > toMs) {
      return false;
    }

    return true;
  });
}
