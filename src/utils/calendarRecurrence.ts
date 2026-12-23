// =============================================================================
// FILE: src/utils/calendarRecurrence.ts
//
// Pure, zero-dependency RFC 5545 RRULE parser, timezone/DST-safe recurrence
// occurrence expander, multi-day spanning date collector, and overlapping
// timed-event column layout calculator.
//
// Key safety guarantees:
//   - Timed recurring events preserve their local wall-clock hour/minute in
//     the event's IANA `timezone` across spring-forward and fall-back DST
//     transitions (shifting UTC instants accurately while keeping 09:00 local).
//   - All-day recurring events use pure floating civil date arithmetic
//     (`YYYY-MM-DD`) so they never drift across timezones.
//   - Strictly bounded occurrence iteration (`maxOccurrences`) prevents DoS
//     from malformed or unbounded rules.
// =============================================================================

import type { CalendarEventEntity } from '../types/calendar';
import {
  addDays,
  addMonths,
  compareIsoDates,
  diffCalendarDays,
  formatIsoDate,
  getDayOfWeek,
  getDaysInMonth,
  isoDateToUtcDayRange,
  isValidIsoDate,
  parseIsoDate,
  timestampToIsoDate,
  type IsoDateString,
  type WeekStartDay,
} from './calendarDate';

export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface ByDayRule {
  /** 0 = Sunday .. 6 = Saturday */
  readonly dayOfWeek: number;
  /** Optional nth occurrence in month/year (e.g. `2` for `2TU`, `-1` for `-1FR`). */
  readonly nth?: number;
}

export interface ParsedRRule {
  readonly freq: RecurrenceFrequency;
  readonly interval: number;
  readonly count?: number;
  readonly untilMs?: number;
  readonly untilDate?: IsoDateString;
  readonly byDay?: readonly ByDayRule[];
  readonly byMonthDay?: readonly number[];
  readonly byMonth?: readonly number[];
  readonly wkst: WeekStartDay;
}

const WEEKDAY_CODE_TO_INDEX: Readonly<Record<string, number>> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const INDEX_TO_WEEKDAY_CODE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

const MAX_OCCURRENCE_GUARD = 1000;
const wallClockFormatterCache = new Map<string, Intl.DateTimeFormat | null>();

function getWallClockFormatter(timeZone: string): Intl.DateTimeFormat | null {
  if (wallClockFormatterCache.has(timeZone)) {
    return wallClockFormatterCache.get(timeZone) ?? null;
  }
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    fmt = null;
  }
  if (wallClockFormatterCache.size >= 32) {
    const oldest = wallClockFormatterCache.keys().next().value;
    if (oldest !== undefined) wallClockFormatterCache.delete(oldest);
  }
  wallClockFormatterCache.set(timeZone, fmt);
  return fmt;
}

function readZonedWallClock(
  timestampMs: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const fmt = getWallClockFormatter(timeZone);
  if (!fmt) {
    const d = new Date(timestampMs);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    };
  }
  const parts = fmt.formatToParts(new Date(timestampMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }
  return { year, month, day, hour, minute, second };
}

/**
 * Converts a target civil date + wall-clock time (`hour:minute:second`) in an
 * IANA `timeZone` back into its exact UTC epoch milliseconds, adjusting
 * cleanly for DST offsets on that date.
 */
export function zonedWallClockToUtcMs(
  isoDate: IsoDateString,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number {
  const parts = parseIsoDate(isoDate);
  if (!parts) {
    throw new RangeError(`Invalid ISO date "${isoDate}"`);
  }
  const targetAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, second);
  const fmt = getWallClockFormatter(timeZone);
  if (!fmt) {
    return targetAsUtc;
  }

  let guessMs = targetAsUtc;
  for (let i = 0; i < 4; i += 1) {
    const actual = readZonedWallClock(guessMs, timeZone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const diffMs = targetAsUtc - actualAsUtc;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }
  return guessMs;
}

/** Parses an RFC 5545 `UNTIL` timestamp (`20261231T235959Z` or `20261231` or ISO string). */
function parseRRuleUntil(raw: string): { untilMs?: number; untilDate?: IsoDateString } {
  const trimmed = raw.trim();
  const compactUtc = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/i.exec(trimmed);
  if (compactUtc) {
    const y = Number(compactUtc[1]);
    const m = Number(compactUtc[2]);
    const d = Number(compactUtc[3]);
    const hh = Number(compactUtc[4]);
    const mm = Number(compactUtc[5]);
    const ss = Number(compactUtc[6]);
    return {
      untilMs: Date.UTC(y, m - 1, d, hh, mm, ss),
      untilDate: formatIsoDate(y, m, d),
    };
  }
  const compactDate = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
  if (compactDate) {
    const y = Number(compactDate[1]);
    const m = Number(compactDate[2]);
    const d = Number(compactDate[3]);
    const iso = formatIsoDate(y, m, d);
    return {
      untilMs: Date.UTC(y, m - 1, d, 23, 59, 59, 999),
      untilDate: iso,
    };
  }
  if (isValidIsoDate(trimmed)) {
    const p = parseIsoDate(trimmed)!;
    return {
      untilMs: Date.UTC(p.year, p.month - 1, p.day, 23, 59, 59, 999),
      untilDate: trimmed,
    };
  }
  const parsedMs = Date.parse(trimmed);
  if (Number.isFinite(parsedMs)) {
    return {
      untilMs: parsedMs,
      untilDate: timestampToIsoDate(parsedMs, 'utc'),
    };
  }
  return {};
}

/** Parses an RFC 5545 `RRULE` string (with or without leading `RRULE:`). Returns `null` if invalid. */
export function parseRRule(rawRule: string | null | undefined): ParsedRRule | null {
  if (!rawRule || typeof rawRule !== 'string') return null;
  const cleaned = rawRule.trim().replace(/^RRULE:/i, '');
  if (!cleaned) return null;

  const kv = new Map<string, string>();
  for (const segment of cleaned.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    kv.set(trimmed.slice(0, eqIdx).trim().toUpperCase(), trimmed.slice(eqIdx + 1).trim());
  }

  const freqRaw = kv.get('FREQ')?.toUpperCase();
  if (freqRaw !== 'DAILY' && freqRaw !== 'WEEKLY' && freqRaw !== 'MONTHLY' && freqRaw !== 'YEARLY') {
    return null;
  }

  const intervalRaw = kv.get('INTERVAL');
  const interval = intervalRaw ? Math.max(1, Math.trunc(Number(intervalRaw))) : 1;
  if (!Number.isFinite(interval) || interval < 1) return null;

  const countRaw = kv.get('COUNT');
  let count: number | undefined;
  if (countRaw !== undefined) {
    const parsedCount = Math.trunc(Number(countRaw));
    if (!Number.isFinite(parsedCount) || parsedCount < 1) return null;
    count = parsedCount;
  }

  const untilRaw = kv.get('UNTIL');
  const untilParsed = untilRaw ? parseRRuleUntil(untilRaw) : {};

  let byDay: ByDayRule[] | undefined;
  const byDayRaw = kv.get('BYDAY');
  if (byDayRaw) {
    byDay = [];
    for (const token of byDayRaw.split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(token.trim());
      if (!m) continue;
      const dayOfWeek = WEEKDAY_CODE_TO_INDEX[m[2].toUpperCase()];
      const nth = m[1] ? Number(m[1]) : undefined;
      if (dayOfWeek !== undefined) {
        byDay.push(nth !== undefined && Number.isInteger(nth) ? { dayOfWeek, nth } : { dayOfWeek });
      }
    }
    if (byDay.length === 0) byDay = undefined;
  }

  let byMonthDay: number[] | undefined;
  const byMonthDayRaw = kv.get('BYMONTHDAY');
  if (byMonthDayRaw) {
    byMonthDay = byMonthDayRaw
      .split(',')
      .map((s) => Math.trunc(Number(s.trim())))
      .filter((n) => Number.isFinite(n) && n >= -31 && n <= 31 && n !== 0);
    if (byMonthDay.length === 0) byMonthDay = undefined;
  }

  let byMonth: number[] | undefined;
  const byMonthRaw = kv.get('BYMONTH');
  if (byMonthRaw) {
    byMonth = byMonthRaw
      .split(',')
      .map((s) => Math.trunc(Number(s.trim())))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= 12);
    if (byMonth.length === 0) byMonth = undefined;
  }

  const wkstRaw = kv.get('WKST')?.toUpperCase();
  const wkst: WeekStartDay = wkstRaw === 'SU' ? 0 : 1;

  return {
    freq: freqRaw,
    interval,
    count,
    untilMs: untilParsed.untilMs,
    untilDate: untilParsed.untilDate,
    byDay,
    byMonthDay,
    byMonth,
    wkst,
  };
}

/** Builds a clean RFC 5545 RRULE string from structured options. */
export function buildRRule(options: {
  readonly freq: RecurrenceFrequency;
  readonly interval?: number;
  readonly count?: number;
  readonly untilDate?: IsoDateString;
  readonly byDay?: readonly ByDayRule[];
}): string {
  const parts: string[] = [`FREQ=${options.freq}`];
  if (options.interval && options.interval > 1) {
    parts.push(`INTERVAL=${Math.trunc(options.interval)}`);
  }
  if (options.byDay && options.byDay.length > 0) {
    const encoded = options.byDay.map((rule) => {
      const code = INDEX_TO_WEEKDAY_CODE[rule.dayOfWeek] ?? 'MO';
      return rule.nth !== undefined ? `${rule.nth}${code}` : code;
    });
    parts.push(`BYDAY=${encoded.join(',')}`);
  }
  if (options.count && options.count > 0) {
    parts.push(`COUNT=${Math.trunc(options.count)}`);
  } else if (options.untilDate && isValidIsoDate(options.untilDate)) {
    parts.push(`UNTIL=${options.untilDate.replace(/-/g, '')}T235959Z`);
  }
  return parts.join(';');
}

/** Resolves all matching calendar dates inside a given month for MONTHLY `byDay` / `byMonthDay`. */
function getMonthlyCandidateDates(
  year: number,
  month: number,
  anchorDay: number,
  rule: ParsedRRule,
): IsoDateString[] {
  const daysInMonth = getDaysInMonth(year, month);
  const results = new Set<IsoDateString>();

  if (rule.byDay && rule.byDay.length > 0) {
    for (const item of rule.byDay) {
      const matchingDays: number[] = [];
      for (let d = 1; d <= daysInMonth; d += 1) {
        const iso = formatIsoDate(year, month, d);
        if (getDayOfWeek(iso) === item.dayOfWeek) {
          matchingDays.push(d);
        }
      }
      if (item.nth === undefined) {
        for (const d of matchingDays) results.add(formatIsoDate(year, month, d));
      } else if (item.nth > 0 && item.nth <= matchingDays.length) {
        results.add(formatIsoDate(year, month, matchingDays[item.nth - 1]));
      } else if (item.nth < 0) {
        const idx = matchingDays.length + item.nth;
        if (idx >= 0 && idx < matchingDays.length) {
          results.add(formatIsoDate(year, month, matchingDays[idx]));
        }
      }
    }
  } else if (rule.byMonthDay && rule.byMonthDay.length > 0) {
    for (const md of rule.byMonthDay) {
      const resolvedDay = md > 0 ? md : daysInMonth + md + 1;
      if (resolvedDay >= 1 && resolvedDay <= daysInMonth) {
        results.add(formatIsoDate(year, month, resolvedDay));
      }
    }
  } else if (anchorDay <= daysInMonth) {
    results.add(formatIsoDate(year, month, anchorDay));
  }

  return [...results].sort((a, b) => compareIsoDates(a, b));
}

function buildExDateSet(exDates?: readonly string[]): ReadonlySet<string> {
  const set = new Set<string>();
  if (!exDates) return set;
  for (const item of exDates) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    set.add(trimmed);
    const prefix = trimmed.slice(0, 10);
    if (isValidIsoDate(prefix)) {
      set.add(prefix);
    }
  }
  return set;
}

/**
 * Expands a recurring `CalendarEventEntity` into concrete occurrence instances
 * overlapping `[windowStartIso, windowEndIso]`. Non-recurring events are
 * returned unchanged if they overlap the window.
 */
export function expandRecurringEvent(
  event: CalendarEventEntity,
  windowStartIso: string,
  windowEndIso: string,
  maxOccurrences = MAX_OCCURRENCE_GUARD,
): readonly CalendarEventEntity[] {
  const windowStartMs = Date.parse(windowStartIso);
  const windowEndMs = Date.parse(windowEndIso);
  if (!Number.isFinite(windowStartMs) || !Number.isFinite(windowEndMs) || windowEndMs < windowStartMs) {
    return [];
  }

  const rule = parseRRule(event.rrule);
  if (!rule) {
    const evStartMs = Date.parse(event.startAt);
    const evEndMs = Date.parse(event.endAt);
    if (Number.isFinite(evStartMs) && Number.isFinite(evEndMs)) {
      return evEndMs >= windowStartMs && evStartMs <= windowEndMs ? [event] : [];
    }
    return [event];
  }

  const timeZone = event.timezone || 'UTC';
  const exDateSet = buildExDateSet(event.exDates);

  const originStartMs = Date.parse(event.startAt);
  const originEndMs = Date.parse(event.endAt);
  const durationMs = Math.max(0, originEndMs - originStartMs);

  const originClock = readZonedWallClock(originStartMs, timeZone);
  const originDate: IsoDateString =
    event.isAllDay && event.startDate && isValidIsoDate(event.startDate)
      ? event.startDate
      : formatIsoDate(originClock.year, originClock.month, originClock.day);
  const allDaySpanDays =
    event.isAllDay && event.startDate && event.endDate
      ? Math.max(0, diffCalendarDays(event.startDate, event.endDate))
      : 0;

  const windowEndDate = timestampToIsoDate(windowEndMs, { timeZone });
  const hardStopDate =
    rule.untilDate && compareIsoDates(rule.untilDate, windowEndDate) < 0
      ? rule.untilDate
      : windowEndDate;

  const cap = Math.max(1, Math.min(maxOccurrences, MAX_OCCURRENCE_GUARD));
  const occurrences: CalendarEventEntity[] = [];
  let emittedCount = 0;

  const tryEmit = (candidateDate: IsoDateString): 'continue' | 'stop' => {
    if (compareIsoDates(candidateDate, originDate) < 0) {
      return 'continue';
    }
    if (compareIsoDates(candidateDate, hardStopDate) > 0) {
      return 'stop';
    }

    let startMs: number;
    let endMs: number;
    let startDate: IsoDateString | undefined;
    let endDate: IsoDateString | undefined;

    if (event.isAllDay) {
      startDate = candidateDate;
      endDate = addDays(candidateDate, allDaySpanDays);
      startMs = isoDateToUtcDayRange(startDate, 'utc').fromMs;
      endMs = isoDateToUtcDayRange(endDate, 'utc').toMs;
    } else {
      startMs = zonedWallClockToUtcMs(
        candidateDate,
        originClock.hour,
        originClock.minute,
        originClock.second,
        timeZone,
      );
      endMs = startMs + durationMs;
    }

    if (rule.untilMs !== undefined && startMs > rule.untilMs) {
      return 'stop';
    }

    emittedCount += 1;
    if (rule.count !== undefined && emittedCount > rule.count) {
      return 'stop';
    }

    const startIso = new Date(startMs).toISOString();
    const isExcluded = exDateSet.has(candidateDate) || exDateSet.has(startIso);

    if (!isExcluded && endMs >= windowStartMs && startMs <= windowEndMs) {
      occurrences.push({
        ...event,
        id: `${event.id}::${candidateDate}`,
        seriesId: event.seriesId ?? event.id,
        occurrenceStartAt: startIso,
        startAt: startIso,
        endAt: new Date(endMs).toISOString(),
        startDate: event.isAllDay ? startDate : event.startDate,
        endDate: event.isAllDay ? endDate : event.endDate,
      });
    }

    if (occurrences.length >= cap) {
      return 'stop';
    }
    if (rule.count !== undefined && emittedCount >= rule.count) {
      return 'stop';
    }
    return 'continue';
  };

  const originParts = parseIsoDate(originDate)!;

  if (rule.freq === 'DAILY') {
    let cursor = originDate;
    for (let step = 0; step < MAX_OCCURRENCE_GUARD * 4; step += 1) {
      if (tryEmit(cursor) === 'stop') break;
      cursor = addDays(cursor, rule.interval);
    }
  } else if (rule.freq === 'WEEKLY') {
    const weekdays =
      rule.byDay && rule.byDay.length > 0
        ? [...new Set(rule.byDay.map((d) => d.dayOfWeek))]
        : [getDayOfWeek(originDate)];
    // Align to week start (`wkst`) containing originDate
    const originDow = getDayOfWeek(originDate);
    const offsetToWeekStart = (originDow - rule.wkst + 7) % 7;
    let weekStart = addDays(originDate, -offsetToWeekStart);

    for (let weekStep = 0; weekStep < MAX_OCCURRENCE_GUARD * 2; weekStep += 1) {
      let stopped = false;
      for (let d = 0; d < 7; d += 1) {
        const candidate = addDays(weekStart, d);
        if (!weekdays.includes(getDayOfWeek(candidate))) continue;
        if (tryEmit(candidate) === 'stop') {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
      weekStart = addDays(weekStart, 7 * rule.interval);
      if (compareIsoDates(weekStart, hardStopDate) > 0) break;
    }
  } else if (rule.freq === 'MONTHLY') {
    let ym = { year: originParts.year, month: originParts.month };
    for (let mStep = 0; mStep < MAX_OCCURRENCE_GUARD; mStep += 1) {
      const candidates = getMonthlyCandidateDates(ym.year, ym.month, originParts.day, rule);
      let stopped = false;
      for (const candidate of candidates) {
        if (tryEmit(candidate) === 'stop') {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
      ym = addMonths(ym, rule.interval);
      if (compareIsoDates(formatIsoDate(ym.year, ym.month, 1), hardStopDate) > 0) break;
    }
  } else if (rule.freq === 'YEARLY') {
    let year = originParts.year;
    const months =
      rule.byMonth && rule.byMonth.length > 0 ? [...rule.byMonth].sort((a, b) => a - b) : [originParts.month];
    for (let yStep = 0; yStep < MAX_OCCURRENCE_GUARD; yStep += 1) {
      let stopped = false;
      for (const month of months) {
        const candidates = getMonthlyCandidateDates(year, month, originParts.day, rule);
        for (const candidate of candidates) {
          if (tryEmit(candidate) === 'stop') {
            stopped = true;
            break;
          }
        }
        if (stopped) break;
      }
      if (stopped) break;
      year += rule.interval;
      if (year > 9999 || compareIsoDates(formatIsoDate(year, 1, 1), hardStopDate) > 0) break;
    }
  }

  return occurrences;
}

/**
 * Returns every ISO calendar date (`YYYY-MM-DD`) spanned by a single or
 * multi-day event in the target display timezone.
 */
export function getEventSpanDates(
  event: Pick<CalendarEventEntity, 'isAllDay' | 'startAt' | 'endAt' | 'startDate' | 'endDate'>,
  displayTimeZone?: string,
): readonly IsoDateString[] {
  if (event.isAllDay && event.startDate && isValidIsoDate(event.startDate)) {
    const endDate =
      event.endDate && isValidIsoDate(event.endDate) && compareIsoDates(event.endDate, event.startDate) >= 0
        ? event.endDate
        : event.startDate;
    const spanDays = Math.min(diffCalendarDays(event.startDate, endDate), 366);
    const out: IsoDateString[] = [];
    for (let i = 0; i <= spanDays; i += 1) {
      out.push(addDays(event.startDate, i));
    }
    return out;
  }

  const startMs = Date.parse(event.startAt);
  const endMs = Date.parse(event.endAt);
  if (!Number.isFinite(startMs)) return [];
  const tz = displayTimeZone ? { timeZone: displayTimeZone } : ('utc' as const);
  const startIso = timestampToIsoDate(startMs, tz);
  // Subtract 1ms from exclusive midnight end so a 09:00..24:00 event stays on 1 day
  const adjustedEndMs = Number.isFinite(endMs) && endMs > startMs ? endMs - 1 : startMs;
  const endIso = timestampToIsoDate(adjustedEndMs, tz);
  const spanDays = Math.max(0, Math.min(diffCalendarDays(startIso, endIso), 366));
  const out: IsoDateString[] = [];
  for (let i = 0; i <= spanDays; i += 1) {
    out.push(addDays(startIso, i));
  }
  return out;
}

export interface TimedEventLayoutItem<TEvent extends Pick<CalendarEventEntity, 'id' | 'startAt' | 'endAt'>> {
  readonly event: TEvent;
  readonly columnIndex: number;
  readonly totalColumns: number;
}

/**
 * Assigns non-overlapping side-by-side layout columns to overlapping timed
 * events in a day timeline view (standard sweep-line cluster algorithm).
 */
export function computeOverlappingEventColumns<
  TEvent extends Pick<CalendarEventEntity, 'id' | 'startAt' | 'endAt'>,
>(events: readonly TEvent[]): readonly TimedEventLayoutItem<TEvent>[] {
  if (events.length === 0) return [];

  const sorted = [...events]
    .map((event) => {
      const startMs = Date.parse(event.startAt);
      const rawEndMs = Date.parse(event.endAt);
      const endMs = Number.isFinite(rawEndMs) && rawEndMs > startMs ? rawEndMs : startMs + 1;
      return { event, startMs, endMs };
    })
    .filter((item) => Number.isFinite(item.startMs))
    .sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : b.endMs - a.endMs));

  const results: TimedEventLayoutItem<TEvent>[] = [];
  let cluster: Array<{ event: TEvent; startMs: number; endMs: number; col: number }> = [];
  let clusterMaxEnd = -Infinity;
  let colEnds: number[] = [];

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const totalColumns = Math.max(1, colEnds.length);
    for (const item of cluster) {
      results.push({
        event: item.event,
        columnIndex: item.col,
        totalColumns,
      });
    }
    cluster = [];
    colEnds = [];
    clusterMaxEnd = -Infinity;
  };

  for (const item of sorted) {
    if (cluster.length > 0 && item.startMs >= clusterMaxEnd) {
      flushCluster();
    }
    let assignedCol = -1;
    for (let c = 0; c < colEnds.length; c += 1) {
      if (colEnds[c] <= item.startMs) {
        assignedCol = c;
        colEnds[c] = item.endMs;
        break;
      }
    }
    if (assignedCol === -1) {
      assignedCol = colEnds.length;
      colEnds.push(item.endMs);
    }
    cluster.push({ ...item, col: assignedCol });
    if (item.endMs > clusterMaxEnd) {
      clusterMaxEnd = item.endMs;
    }
  }
  flushCluster();

  return results;
}
