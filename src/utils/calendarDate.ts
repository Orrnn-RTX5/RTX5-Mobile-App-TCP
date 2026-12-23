// ============================================================================
// FILE: src/utils/calendarDate.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Pure date helpers for the calendar feature. It turns ISO date strings
//   such as "2026-02-15" into month grids, week rows, range checks, and
//   spoken labels. It has no React or React Native imports, so it runs the
//   same way in the app and in plain Node tests.
//
// KEY SAFETY RULES:
//   - Day math uses integer civil date counts (days since 1970-01-01), so
//     a 23-hour spring-forward day or a 25-hour fall-back day can never
//     skip or repeat a calendar date.
//   - The code never trusts `new Date("YYYY-MM-DD")` parsing, because that
//     form is read as UTC midnight and can shift a day in local time.
//   - Time zones are always stated by the caller: local time, UTC, a fixed
//     broker offset in seconds, or a named IANA zone such as
//     "America/New_York".
// ============================================================================

/** An ISO calendar date string in `YYYY-MM-DD` form. */
export type IsoDateString = string;

/** A month key string in `YYYY-MM` form. */
export type MonthKeyString = string;

/** First day of a displayed week: `0` for Sunday, `1` for Monday. */
export type WeekStartDay = 0 | 1;

/** How a calendar allows the user to pick dates. */
export type CalendarSelectionMode = 'single' | 'range' | 'multiple' | 'readonly';

/** A year and month pair. The month is 1-based, from 1 to 12. */
export interface YearMonth {
  readonly year: number;
  readonly month: number;
}

/** The three parts of one calendar date. The month is 1-based. */
export interface CalendarDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** A picked date range. Either end may still be waiting for a tap. */
export interface CalendarDateRange {
  readonly startDate: IsoDateString | null;
  readonly endDate: IsoDateString | null;
}

/**
 * How to read a timestamp as a calendar date.
 * `'local'` uses the device zone, `'utc'` uses UTC, `{ offsetSeconds }`
 * uses a fixed offset from UTC (broker server time), and `{ timeZone }`
 * uses a named IANA zone.
 */
export type CalendarTimezone =
  | 'local'
  | 'utc'
  | { readonly offsetSeconds: number }
  | { readonly timeZone: string };

/** Data for one cell in a month or week grid. */
export interface CalendarDayCellData {
  readonly date: IsoDateString;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  /** Day of week where 0 is Sunday and 6 is Saturday. */
  readonly dayOfWeek: number;
  readonly isCurrentMonth: boolean;
  readonly isOutsideMonth: boolean;
  readonly isWeekend: boolean;
}

/** A full month grid split into week rows of seven cells. */
export interface CalendarMonthMatrix {
  readonly year: number;
  readonly month: number;
  readonly monthKey: MonthKeyString;
  readonly weeks: readonly (readonly CalendarDayCellData[])[];
  readonly rowCount: 4 | 5 | 6;
}

/** One weekday heading with short, narrow, and long spoken forms. */
export interface WeekdayLabelItem {
  readonly dayOfWeek: number;
  readonly short: string;
  readonly narrow: string;
  readonly long: string;
}

/** Rules that can mark a date as disabled (not tappable). */
export interface CalendarDateDisabledOptions {
  readonly minDate?: IsoDateString;
  readonly maxDate?: IsoDateString;
  readonly disabledDates?: ReadonlySet<IsoDateString> | readonly IsoDateString[] | Readonly<Record<string, boolean>>;
  readonly disabledWeekdays?: readonly number[];
  readonly isDateDisabled?: (date: IsoDateString) => boolean;
}

/** Extra facts that can be spoken in an accessible date label. */
export interface AccessibleDateLabelOptions {
  readonly isToday?: boolean;
  readonly isSelected?: boolean;
  readonly isInRange?: boolean;
  readonly isRangeStart?: boolean;
  readonly isRangeEnd?: boolean;
  readonly isDisabled?: boolean;
  readonly eventCount?: number;
}

// ============================================================================
// INTERNAL HELPERS (not exported)
// ============================================================================

/** Milliseconds in one civil day. Day math stays in whole days, never hours. */
const MS_PER_DAY = 86_400_000;

/** Formatter caches never grow past this many entries. */
const MAX_FORMATTER_CACHE_ENTRIES = 32;

const monthYearFormatterCache = new Map<string, Intl.DateTimeFormat>();
const weekdayFormatterCache = new Map<string, Intl.DateTimeFormat>();
const accessibleDateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const eventClockFormatterCache = new Map<string, Intl.DateTimeFormat>();
const zonePartsFormatterCache = new Map<string, Intl.DateTimeFormat | null>();

/** Strict shape of an ISO date string: four-digit year, then month, then day. */
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Strict shape of a month key string: four-digit year, then month. */
const MONTH_KEY_PATTERN = /^(\d{4})-(\d{2})$/;

/**
 * Gets a cached value or builds it once. When the cache is full, the oldest
 * entry is removed first, so the cache stays bounded during long sessions.
 */
function getOrCreateCached<V>(cache: Map<string, V>, key: string, create: () => V): V {
  if (cache.has(key)) {
    return cache.get(key) as V;
  }
  const value = create();
  if (cache.size >= MAX_FORMATTER_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
  return value;
}

/**
 * Builds an `Intl.DateTimeFormat` with graceful fallbacks. A bad locale
 * falls back to `en-US`; a bad named time zone falls back to UTC. The app
 * must never crash while drawing a label.
 */
function createFormatterWithFallback(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, options);
  } catch {
    try {
      return new Intl.DateTimeFormat('en-US', options);
    } catch {
      try {
        return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
      } catch {
        return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
      }
    }
  }
}

/** Throws a RangeError unless the value is a whole number. */
function assertInteger(value: number, label: string): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${label} must be a whole number, got ${value}`);
  }
}

/** Throws a RangeError unless the year and month form a real month. */
function assertValidYearMonth(year: number, month: number): void {
  assertInteger(year, 'year');
  assertInteger(month, 'month');
  if (month < 1 || month > 12) {
    throw new RangeError(`month must be between 1 and 12, got ${month}`);
  }
}

/** Pads a number with leading zeros to the requested width. */
function padNumber(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** Joins year, month, and day parts into an ISO string without range checks. */
function joinIsoDate(year: number, month: number, day: number): IsoDateString {
  return `${padNumber(year, 4)}-${padNumber(month, 2)}-${padNumber(day, 2)}`;
}

/**
 * Returns the UTC timestamp for the given parts. This matches `Date.UTC`
 * for normal years and also stays correct for years 0000 to 0099, where
 * `Date.UTC` would expect the years 1900 to 1999 instead.
 */
function utcTimestamp(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  return date.getTime();
}

/**
 * Counts whole civil days from 1970-01-01 to the given date. This is the
 * well-known days-from-civil formula in pure integer math, so daylight
 * saving changes can never affect the result.
 */
function daysFromCivil(year: number, month: number, day: number): number {
  const shiftedYear = month <= 2 ? year - 1 : year;
  const era = Math.floor((shiftedYear >= 0 ? shiftedYear : shiftedYear - 399) / 400);
  const yearOfEra = shiftedYear - era * 400;
  const dayOfYear = Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** Does the reverse of `daysFromCivil`: turns a day count back into parts. */
function civilFromDays(dayCount: number): CalendarDateParts {
  const shifted = dayCount + 719468;
  const era = Math.floor((shifted >= 0 ? shifted : shifted - 146096) / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  const baseYear = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime < 10 ? monthPrime + 3 : monthPrime - 9;
  const year = month <= 2 ? baseYear + 1 : baseYear;
  return { year, month, day };
}

/** Parses an ISO date or throws a RangeError with a clear message. */
function parseIsoDateOrThrow(iso: IsoDateString, label: string): CalendarDateParts {
  const parts = parseIsoDate(iso);
  if (parts === null) {
    throw new RangeError(`${label} must be a valid YYYY-MM-DD date, got "${iso}"`);
  }
  return parts;
}

/** The resolved form of a caller-provided time zone choice. */
type ResolvedCalendarTimezone =
  | { readonly kind: 'local' }
  | { readonly kind: 'utc' }
  | { readonly kind: 'offset'; readonly offsetSeconds: number }
  | { readonly kind: 'iana'; readonly timeZone: string };

/**
 * Normalizes a time zone choice. When no choice is given, the device local
 * zone is used. A fixed offset must be a finite number, else UTC is used.
 */
function resolveCalendarTimezone(timezone?: CalendarTimezone): ResolvedCalendarTimezone {
  if (timezone === undefined || timezone === 'local') {
    return { kind: 'local' };
  }
  if (timezone === 'utc') {
    return { kind: 'utc' };
  }
  if ('offsetSeconds' in timezone) {
    const offsetSeconds = Number.isFinite(timezone.offsetSeconds) ? timezone.offsetSeconds : 0;
    return { kind: 'offset', offsetSeconds };
  }
  if ('timeZone' in timezone && typeof timezone.timeZone === 'string' && timezone.timeZone.length > 0) {
    return { kind: 'iana', timeZone: timezone.timeZone };
  }
  return { kind: 'utc' };
}

/** Internal clock parts read in one named time zone. */
interface ZoneClockParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/**
 * Gets the cached zone parts formatter for a named zone, or null when the
 * zone name is not a real IANA zone. Null results are cached too, so a bad
 * zone name is only checked once.
 */
function getZonePartsFormatter(timeZone: string): Intl.DateTimeFormat | null {
  return getOrCreateCached(zonePartsFormatterCache, timeZone, () => {
    try {
      return new Intl.DateTimeFormat('en-CA', {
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
      return null;
    }
  });
}

/** Reads the year, month, day, and clock parts of a timestamp in a zone. */
function getZoneClockParts(timestampMs: number, formatter: Intl.DateTimeFormat): ZoneClockParts {
  const parts = formatter.formatToParts(new Date(timestampMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour':
        hour = Number(part.value) % 24;
        break;
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      default:
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

/** Works out how far a named zone sits from UTC at one exact instant. */
function zoneOffsetSecondsAt(timestampMs: number, formatter: Intl.DateTimeFormat): number {
  const parts = getZoneClockParts(timestampMs, formatter);
  const asUtcMs = utcTimestamp(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
  const wholeSecondMs = Math.floor(timestampMs / 1000) * 1000;
  return Math.round((asUtcMs - wholeSecondMs) / 1000);
}

/**
 * Finds the exact UTC instant of local midnight on one date in a named
 * zone. The offset at midnight is found by repeated guessing, which stays
 * correct on DST transition days. Returns null for an unknown zone name.
 */
function zonedMidnightToUtcMs(year: number, month: number, day: number, timeZone: string): number | null {
  const formatter = getZonePartsFormatter(timeZone);
  if (formatter === null) {
    return null;
  }
  const targetAsUtcMs = utcTimestamp(year, month, day);
  let guessMs = targetAsUtcMs;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const offsetSeconds = zoneOffsetSecondsAt(guessMs, formatter);
    const correctedMs = targetAsUtcMs - offsetSeconds * 1000;
    if (correctedMs === guessMs) {
      break;
    }
    guessMs = correctedMs;
  }
  const partsAtGuess = getZoneClockParts(guessMs, formatter);
  const guessAsUtcMs = utcTimestamp(
    partsAtGuess.year,
    partsAtGuess.month,
    partsAtGuess.day,
    partsAtGuess.hour,
    partsAtGuess.minute,
    partsAtGuess.second,
  );
  const driftMs = targetAsUtcMs - guessAsUtcMs;
  if (driftMs !== 0) {
    guessMs += driftMs;
  }
  return guessMs;
}

/** Builds one grid cell for a date, compared against the active month. */
function makeDayCell(iso: IsoDateString, activeMonth: YearMonth): CalendarDayCellData {
  const parts = parseIsoDateOrThrow(iso, 'cell date');
  const dayOfWeek = getDayOfWeek(iso);
  const isCurrentMonth = parts.year === activeMonth.year && parts.month === activeMonth.month;
  return {
    date: iso,
    year: parts.year,
    month: parts.month,
    day: parts.day,
    dayOfWeek,
    isCurrentMonth,
    isOutsideMonth: !isCurrentMonth,
    isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
  };
}

// ============================================================================
// CORE GREGORIAN AND CIVIL DATE UTILITIES
// ============================================================================

/** Returns true when the year is a leap year in the Gregorian calendar. */
export function isLeapYear(year: number): boolean {
  assertInteger(year, 'year');
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Returns how many days a month has. The month is 1-based (1 to 12).
 * Throws a RangeError when the month is not a whole number in that range.
 */
export function getDaysInMonth(year: number, month: number): number {
  assertValidYearMonth(year, month);
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

/**
 * Formats parts as an ISO date string with a four-digit year and
 * two-digit month and day. Throws a RangeError for impossible dates.
 */
export function formatIsoDate(year: number, month: number, day: number): IsoDateString {
  assertValidYearMonth(year, month);
  assertInteger(day, 'day');
  if (year < 0 || year > 9999) {
    throw new RangeError(`year must be between 0 and 9999, got ${year}`);
  }
  const maxDay = getDaysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    throw new RangeError(`day must be between 1 and ${maxDay} for ${getMonthKey(year, month)}, got ${day}`);
  }
  return joinIsoDate(year, month, day);
}

/**
 * Strictly parses an ISO date string. Returns null for anything that is
 * not exactly `YYYY-MM-DD` or is not a real calendar date, such as
 * `2025-02-29` or `2026-04-31`.
 */
export function parseIsoDate(value: string | null | undefined): CalendarDateParts | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > getDaysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

/** Returns true when the value is a valid ISO date string. */
export function isValidIsoDate(value: string | null | undefined): value is IsoDateString {
  return parseIsoDate(value) !== null;
}

/** Compares two ISO dates and returns -1, 0, or 1. */
export function compareIsoDates(a: IsoDateString, b: IsoDateString): -1 | 0 | 1 {
  const partsA = parseIsoDate(a);
  const partsB = parseIsoDate(b);
  if (partsA !== null && partsB !== null) {
    if (partsA.year !== partsB.year) {
      return partsA.year < partsB.year ? -1 : 1;
    }
    if (partsA.month !== partsB.month) {
      return partsA.month < partsB.month ? -1 : 1;
    }
    if (partsA.day !== partsB.day) {
      return partsA.day < partsB.day ? -1 : 1;
    }
    return 0;
  }
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** Formats a year and month as a `YYYY-MM` month key. Throws if invalid. */
export function getMonthKey(year: number, month: number): MonthKeyString {
  assertValidYearMonth(year, month);
  if (year < 0 || year > 9999) {
    throw new RangeError(`year must be between 0 and 9999, got ${year}`);
  }
  return `${padNumber(year, 4)}-${padNumber(month, 2)}`;
}

/** Strictly parses a `YYYY-MM` month key, or returns null when invalid. */
export function parseMonthKey(value: string | null | undefined): YearMonth | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = MONTH_KEY_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

/** Reads the year and month out of a valid ISO date. Throws when invalid. */
export function isoDateToYearMonth(iso: IsoDateString): YearMonth {
  const parts = parseIsoDateOrThrow(iso, 'date');
  return { year: parts.year, month: parts.month };
}

/**
 * Adds whole days to a date using pure civil math. Daylight saving can
 * never skip or repeat a day here. Throws when the delta is not a whole
 * number or the date is invalid.
 */
export function addDays(iso: IsoDateString, deltaDays: number): IsoDateString {
  assertInteger(deltaDays, 'deltaDays');
  const parts = parseIsoDateOrThrow(iso, 'date');
  const shifted = civilFromDays(daysFromCivil(parts.year, parts.month, parts.day) + deltaDays);
  return formatIsoDate(shifted.year, shifted.month, shifted.day);
}

/**
 * Returns the exact whole-day gap between two dates. DST days of 23 or
 * 25 hours still count as one calendar day, so the result is always a
 * true count of midnights crossed.
 */
export function diffCalendarDays(startIso: IsoDateString, endIso: IsoDateString): number {
  const startParts = parseIsoDateOrThrow(startIso, 'start date');
  const endParts = parseIsoDateOrThrow(endIso, 'end date');
  return (
    daysFromCivil(endParts.year, endParts.month, endParts.day) -
    daysFromCivil(startParts.year, startParts.month, startParts.day)
  );
}

/**
 * Moves a year-month pair by whole months. December rolls into January
 * and January rolls back into December, including multi-year jumps.
 */
export function addMonths(ym: YearMonth, deltaMonths: number): YearMonth {
  assertValidYearMonth(ym.year, ym.month);
  assertInteger(deltaMonths, 'deltaMonths');
  const totalMonths = ym.year * 12 + (ym.month - 1) + deltaMonths;
  const year = Math.floor(totalMonths / 12);
  const month = totalMonths - year * 12 + 1;
  return { year, month };
}

/** Counts whole months from one year-month pair to another. */
export function diffMonths(from: YearMonth, to: YearMonth): number {
  return (to.year - from.year) * 12 + (to.month - from.month);
}

/** Returns the day of week for a date: 0 for Sunday through 6 for Saturday. */
export function getDayOfWeek(iso: IsoDateString): number {
  const parts = parseIsoDateOrThrow(iso, 'date');
  const dayCount = daysFromCivil(parts.year, parts.month, parts.day);
  // Day count zero (1970-01-01) was a Thursday, which is day 4.
  return (((dayCount + 4) % 7) + 7) % 7;
}

// ============================================================================
// EXPLICIT TIMEZONE CONVERSION
// ============================================================================

/**
 * Reads a timestamp (milliseconds since the Unix epoch) as a calendar
 * date in the chosen time zone. When no zone is given, device local time
 * is used. An unknown named zone falls back to UTC. Throws a RangeError
 * when the timestamp is not a finite number.
 */
export function timestampToIsoDate(timestampMs: number, timezone?: CalendarTimezone): IsoDateString {
  if (!Number.isFinite(timestampMs)) {
    throw new RangeError(`timestampMs must be a finite number, got ${timestampMs}`);
  }
  const resolved = resolveCalendarTimezone(timezone);
  switch (resolved.kind) {
    case 'utc': {
      const date = new Date(timestampMs);
      return joinIsoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    }
    case 'offset': {
      const date = new Date(timestampMs + resolved.offsetSeconds * 1000);
      return joinIsoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    }
    case 'iana': {
      const formatter = getZonePartsFormatter(resolved.timeZone);
      if (formatter === null) {
        const date = new Date(timestampMs);
        return joinIsoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
      }
      const parts = getZoneClockParts(timestampMs, formatter);
      return joinIsoDate(parts.year, parts.month, parts.day);
    }
    case 'local':
    default: {
      const date = new Date(timestampMs);
      return joinIsoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
    }
  }
}

/**
 * Returns today as an ISO date in the chosen time zone. The `now` moment
 * can be injected for tests; by default the current moment is used.
 */
export function getTodayIsoDate(timezone?: CalendarTimezone, now: Date = new Date()): IsoDateString {
  return timestampToIsoDate(now.getTime(), timezone);
}

/**
 * Returns the UTC instants that bound one calendar date in the chosen
 * zone: from local midnight up to the last millisecond before the next
 * local midnight. On a DST day the span is 23 or 25 hours, not 24.
 * Throws a RangeError when the date is invalid.
 */
export function isoDateToUtcDayRange(
  iso: IsoDateString,
  timezone?: CalendarTimezone,
): { readonly fromMs: number; readonly toMs: number } {
  const parts = parseIsoDateOrThrow(iso, 'date');
  const resolved = resolveCalendarTimezone(timezone);
  switch (resolved.kind) {
    case 'utc': {
      const fromMs = utcTimestamp(parts.year, parts.month, parts.day);
      return { fromMs, toMs: fromMs + MS_PER_DAY - 1 };
    }
    case 'offset': {
      const fromMs = utcTimestamp(parts.year, parts.month, parts.day) - resolved.offsetSeconds * 1000;
      return { fromMs, toMs: fromMs + MS_PER_DAY - 1 };
    }
    case 'iana': {
      const fromMs = zonedMidnightToUtcMs(parts.year, parts.month, parts.day, resolved.timeZone);
      if (fromMs === null) {
        const fallbackFromMs = utcTimestamp(parts.year, parts.month, parts.day);
        return { fromMs: fallbackFromMs, toMs: fallbackFromMs + MS_PER_DAY - 1 };
      }
      const nextParts = parseIsoDateOrThrow(addDays(iso, 1), 'next date');
      const nextFromMs = zonedMidnightToUtcMs(nextParts.year, nextParts.month, nextParts.day, resolved.timeZone);
      const toMs = nextFromMs === null ? fromMs + MS_PER_DAY - 1 : nextFromMs - 1;
      return { fromMs, toMs };
    }
    case 'local':
    default: {
      const startDate = new Date(0);
      startDate.setFullYear(parts.year, parts.month - 1, parts.day);
      startDate.setHours(0, 0, 0, 0);
      const endDate = new Date(0);
      endDate.setFullYear(parts.year, parts.month - 1, parts.day);
      endDate.setHours(23, 59, 59, 999);
      return { fromMs: startDate.getTime(), toMs: endDate.getTime() };
    }
  }
}

/**
 * Returns the first and last calendar dates of a month plus the UTC
 * instants that bound the whole month in the chosen zone. The month is
 * 1-based. Throws a RangeError when the month is out of range.
 */
export function getMonthUtcRange(
  year: number,
  month: number,
  timezone?: CalendarTimezone,
): { readonly fromDate: IsoDateString; readonly toDate: IsoDateString; readonly fromMs: number; readonly toMs: number } {
  const daysInMonth = getDaysInMonth(year, month);
  const fromDate = formatIsoDate(year, month, 1);
  const toDate = formatIsoDate(year, month, daysInMonth);
  return {
    fromDate,
    toDate,
    fromMs: isoDateToUtcDayRange(fromDate, timezone).fromMs,
    toMs: isoDateToUtcDayRange(toDate, timezone).toMs,
  };
}

/**
 * Formats a timestamp as a clock time such as `17:30:00` in the chosen
 * zone and locale. Returns an empty string for a non-finite timestamp
 * so a broken tick can never crash the screen. A bad locale falls back
 * to `en-US`, and a bad named zone falls back to UTC.
 */
export function formatEventClock(
  timestampMs: number,
  timezone?: CalendarTimezone,
  locale?: string,
  hour12?: boolean,
): string {
  if (!Number.isFinite(timestampMs)) {
    return '';
  }
  const resolved = resolveCalendarTimezone(timezone);
  let zoneKey = 'local';
  let shiftedMs = timestampMs;
  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12,
  };
  switch (resolved.kind) {
    case 'utc':
      zoneKey = 'utc';
      options.timeZone = 'UTC';
      break;
    case 'offset':
      zoneKey = `offset:${resolved.offsetSeconds}`;
      options.timeZone = 'UTC';
      shiftedMs = timestampMs + resolved.offsetSeconds * 1000;
      break;
    case 'iana':
      zoneKey = `iana:${resolved.timeZone}`;
      options.timeZone = resolved.timeZone;
      break;
    case 'local':
    default:
      zoneKey = 'local';
      break;
  }
  const cacheKey = `${locale ?? 'default'}|${zoneKey}|${hour12 === undefined ? 'auto' : String(hour12)}`;
  const formatter = getOrCreateCached(eventClockFormatterCache, cacheKey, () =>
    createFormatterWithFallback(locale, options),
  );
  return formatter.format(new Date(shiftedMs));
}

// ============================================================================
// WEEK AND MONTH GRID GENERATION
// ============================================================================

/**
 * Returns the first date of the week that contains the given date.
 * The week may start on Sunday (0, the default) or Monday (1).
 */
export function getWeekStartDate(iso: IsoDateString, weekStartsOn: WeekStartDay = 0): IsoDateString {
  const firstDay = weekStartsOn === 1 ? 1 : 0;
  const offsetDays = (getDayOfWeek(iso) - firstDay + 7) % 7;
  return addDays(iso, -offsetDays);
}

/**
 * Returns the seven cells of the week containing a date. A cell counts
 * as current only when it belongs to `activeMonth`; when no active month
 * is given, the month of the given date is used.
 */
export function getWeekDates(
  iso: IsoDateString,
  weekStartsOn: WeekStartDay = 0,
  activeMonth?: YearMonth,
): readonly CalendarDayCellData[] {
  const referenceMonth = activeMonth ?? isoDateToYearMonth(iso);
  const weekStart = getWeekStartDate(iso, weekStartsOn);
  const cells: CalendarDayCellData[] = [];
  for (let index = 0; index < 7; index += 1) {
    cells.push(makeDayCell(addDays(weekStart, index), referenceMonth));
  }
  return cells;
}

/**
 * Builds the grid for one month as week rows of seven cells. By default
 * the grid is padded to six rows so paging never jumps in height. With
 * `fixedSixRows: false` the grid keeps its natural 4, 5, or 6 rows.
 * Throws a RangeError when the month is out of range.
 */
export function buildMonthMatrix(
  year: number,
  month: number,
  options?: { readonly weekStartsOn?: WeekStartDay; readonly fixedSixRows?: boolean },
): CalendarMonthMatrix {
  const daysInMonth = getDaysInMonth(year, month);
  const weekStartsOn: WeekStartDay = options?.weekStartsOn === 1 ? 1 : 0;
  const fixedSixRows = options?.fixedSixRows ?? true;
  const firstOfMonth = formatIsoDate(year, month, 1);
  const leadingDays = (getDayOfWeek(firstOfMonth) - weekStartsOn + 7) % 7;
  const naturalRowCount = Math.ceil((leadingDays + daysInMonth) / 7);
  const rowCount = (fixedSixRows ? 6 : naturalRowCount) as 4 | 5 | 6;
  const gridStart = getWeekStartDate(firstOfMonth, weekStartsOn);
  const activeMonth: YearMonth = { year, month };
  const weeks: CalendarDayCellData[][] = [];
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const row: CalendarDayCellData[] = [];
    for (let colIndex = 0; colIndex < 7; colIndex += 1) {
      row.push(makeDayCell(addDays(gridStart, rowIndex * 7 + colIndex), activeMonth));
    }
    weeks.push(row);
  }
  return { year, month, monthKey: getMonthKey(year, month), weeks, rowCount };
}

/**
 * Builds the list of month pages around an anchor month: some months in
 * the past, the anchor itself, then some months in the future. Negative
 * or non-finite counts are treated as zero.
 */
export function buildMonthWindow(
  anchor: YearMonth,
  pastMonths: number,
  futureMonths: number,
): readonly YearMonth[] {
  const pastCount = Number.isFinite(pastMonths) ? Math.max(0, Math.trunc(pastMonths)) : 0;
  const futureCount = Number.isFinite(futureMonths) ? Math.max(0, Math.trunc(futureMonths)) : 0;
  const pages: YearMonth[] = [];
  let current = addMonths(anchor, -pastCount);
  const total = pastCount + futureCount + 1;
  for (let index = 0; index < total; index += 1) {
    pages.push(current);
    current = addMonths(current, 1);
  }
  return pages;
}

/** Finds the page index of a month, or -1 when it is not in the window. */
export function getMonthPageIndex(pages: readonly YearMonth[], target: YearMonth): number {
  return pages.findIndex((page) => page.year === target.year && page.month === target.month);
}

// ============================================================================
// BOUNDS, DISABLED CHECKS, AND SELECTION REDUCERS
// ============================================================================

/** Returns true when the date is strictly before the bound date. */
export function isDateBefore(date: IsoDateString, bound: IsoDateString): boolean {
  return compareIsoDates(date, bound) < 0;
}

/** Returns true when the date is strictly after the bound date. */
export function isDateAfter(date: IsoDateString, bound: IsoDateString): boolean {
  return compareIsoDates(date, bound) > 0;
}

/** Returns true when the date sits between the optional bounds, inclusive. */
export function isDateWithinBounds(
  date: IsoDateString,
  minDate?: IsoDateString,
  maxDate?: IsoDateString,
): boolean {
  if (minDate !== undefined && compareIsoDates(date, minDate) < 0) {
    return false;
  }
  if (maxDate !== undefined && compareIsoDates(date, maxDate) > 0) {
    return false;
  }
  return true;
}

/** Pulls a date back inside the optional bounds, or returns it unchanged. */
export function clampIsoDate(
  date: IsoDateString,
  minDate?: IsoDateString,
  maxDate?: IsoDateString,
): IsoDateString {
  if (minDate !== undefined && compareIsoDates(date, minDate) < 0) {
    return minDate;
  }
  if (maxDate !== undefined && compareIsoDates(date, maxDate) > 0) {
    return maxDate;
  }
  return date;
}

/**
 * Returns true when a date cannot be picked: outside the min/max bounds,
 * listed in `disabledDates` (a set, a list, or a record), on a disabled
 * weekday, or rejected by the custom `isDateDisabled` predicate.
 */
export function isDateDisabled(date: IsoDateString, options?: CalendarDateDisabledOptions): boolean {
  if (options === undefined) {
    return false;
  }
  if (options.minDate !== undefined && compareIsoDates(date, options.minDate) < 0) {
    return true;
  }
  if (options.maxDate !== undefined && compareIsoDates(date, options.maxDate) > 0) {
    return true;
  }
  const disabledDates = options.disabledDates;
  if (disabledDates !== undefined) {
    if (disabledDates instanceof Set) {
      if (disabledDates.has(date)) {
        return true;
      }
    } else if (Array.isArray(disabledDates)) {
      if (disabledDates.includes(date)) {
        return true;
      }
    } else {
      const record = disabledDates as Readonly<Record<string, boolean>>;
      if (record[date] === true) {
        return true;
      }
    }
  }
  const disabledWeekdays = options.disabledWeekdays;
  if (disabledWeekdays !== undefined && disabledWeekdays.length > 0) {
    if (disabledWeekdays.includes(getDayOfWeek(date))) {
      return true;
    }
  }
  if (options.isDateDisabled !== undefined && options.isDateDisabled(date)) {
    return true;
  }
  return false;
}

/**
 * Returns true when a date falls inside a range. With both ends set, the
 * whole span counts, endpoints included. With only a start set, only the
 * start date itself counts. With no start, nothing counts.
 */
export function isDateInRange(date: IsoDateString, range: CalendarDateRange): boolean {
  const { startDate, endDate } = range;
  if (startDate === null) {
    return false;
  }
  if (endDate === null) {
    return compareIsoDates(date, startDate) === 0;
  }
  const first = compareIsoDates(startDate, endDate) <= 0 ? startDate : endDate;
  const last = compareIsoDates(startDate, endDate) <= 0 ? endDate : startDate;
  return compareIsoDates(date, first) >= 0 && compareIsoDates(date, last) <= 0;
}

/** Returns true when the date is the start of the range. */
export function isRangeStart(date: IsoDateString, range: CalendarDateRange): boolean {
  return range.startDate !== null && compareIsoDates(date, range.startDate) === 0;
}

/** Returns true when the date is the end of the range. */
export function isRangeEnd(date: IsoDateString, range: CalendarDateRange): boolean {
  return range.endDate !== null && compareIsoDates(date, range.endDate) === 0;
}

/**
 * Applies a tap in single-pick mode. Tapping the already picked date
 * clears the pick only when `allowDeselect` is true.
 */
export function applySingleSelection(
  current: IsoDateString | null,
  pressed: IsoDateString,
  allowDeselect = false,
): IsoDateString | null {
  if (allowDeselect && current !== null && compareIsoDates(current, pressed) === 0) {
    return null;
  }
  return pressed;
}

/**
 * Applies a tap in range-pick mode. With no start, or with a complete
 * range already set, the tap starts a new range. With a start waiting
 * for an end, the tap completes the range; tapping an earlier date
 * swaps the ends so the start never sits after the end. When
 * `allowDisabledInRange` is false, a disabled day anywhere in the span
 * (ends included) restarts the range at the tapped date instead.
 */
export function applyRangeSelection(
  current: CalendarDateRange,
  pressed: IsoDateString,
  options?: CalendarDateDisabledOptions & { readonly allowDisabledInRange?: boolean },
): CalendarDateRange {
  const currentStart = current.startDate;
  const currentEnd = current.endDate;
  if (currentStart === null || currentEnd !== null) {
    return { startDate: pressed, endDate: null };
  }
  const startDate = compareIsoDates(currentStart, pressed) <= 0 ? currentStart : pressed;
  const endDate = compareIsoDates(currentStart, pressed) <= 0 ? pressed : currentStart;
  if (options?.allowDisabledInRange === false) {
    const spanDays = diffCalendarDays(startDate, endDate);
    for (let index = 0; index <= spanDays; index += 1) {
      if (isDateDisabled(addDays(startDate, index), options)) {
        return { startDate: pressed, endDate: null };
      }
    }
  }
  return { startDate, endDate };
}

/**
 * Applies a tap in multi-pick mode: the date is added when absent and
 * removed when present. The result is always sorted ascending, and the
 * `maxSelections` cap blocks new additions (removals still work).
 * The input list is never changed.
 */
export function applyMultiSelection(
  current: readonly IsoDateString[],
  pressed: IsoDateString,
  maxSelections?: number,
): readonly IsoDateString[] {
  const uniqueCurrent = [...new Set(current)];
  if (uniqueCurrent.includes(pressed)) {
    return uniqueCurrent
      .filter((date) => compareIsoDates(date, pressed) !== 0)
      .sort((a, b) => compareIsoDates(a, b));
  }
  if (maxSelections !== undefined && uniqueCurrent.length >= maxSelections) {
    return uniqueCurrent.sort((a, b) => compareIsoDates(a, b));
  }
  return [...uniqueCurrent, pressed].sort((a, b) => compareIsoDates(a, b));
}

// ============================================================================
// LOCALE-AWARE FORMATTING
// ============================================================================

/**
 * Formats a month heading such as `February 2026` in the given locale.
 * An invalid locale falls back to `en-US`. Throws a RangeError when the
 * month is out of range.
 */
export function formatMonthYearLabel(year: number, month: number, locale?: string): string {
  getDaysInMonth(year, month);
  const cacheKey = locale ?? 'default';
  const formatter = getOrCreateCached(monthYearFormatterCache, cacheKey, () =>
    createFormatterWithFallback(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  );
  // Anchor on the 15th at noon UTC so no zone rule can shift the month.
  return formatter.format(new Date(utcTimestamp(year, month, 15, 12)));
}

/**
 * Returns the seven weekday headings in display order, starting on
 * Sunday or Monday. An invalid locale falls back to `en-US`.
 */
export function getWeekdayLabels(
  weekStartsOn: WeekStartDay = 0,
  locale?: string,
): readonly WeekdayLabelItem[] {
  const firstDay = weekStartsOn === 1 ? 1 : 0;
  const cachePrefix = locale ?? 'default';
  const shortFormatter = getOrCreateCached(weekdayFormatterCache, `${cachePrefix}|short`, () =>
    createFormatterWithFallback(locale, { weekday: 'short', timeZone: 'UTC' }),
  );
  const narrowFormatter = getOrCreateCached(weekdayFormatterCache, `${cachePrefix}|narrow`, () =>
    createFormatterWithFallback(locale, { weekday: 'narrow', timeZone: 'UTC' }),
  );
  const longFormatter = getOrCreateCached(weekdayFormatterCache, `${cachePrefix}|long`, () =>
    createFormatterWithFallback(locale, { weekday: 'long', timeZone: 'UTC' }),
  );
  const labels: WeekdayLabelItem[] = [];
  for (let index = 0; index < 7; index += 1) {
    const dayOfWeek = (firstDay + index) % 7;
    // 2023-01-01 was a Sunday, so adding the day of week lands on the
    // right weekday. Noon UTC keeps the date fixed in every zone.
    const dateMs = utcTimestamp(2023, 1, 1 + dayOfWeek, 12);
    const date = new Date(dateMs);
    labels.push({
      dayOfWeek,
      short: shortFormatter.format(date),
      narrow: narrowFormatter.format(date),
      long: longFormatter.format(date),
    });
  }
  return labels;
}

/**
 * Formats a full spoken date such as `Sunday, February 15, 2026`, then
 * appends plain status words: Today, Selected, Range start, Range end,
 * In selected range, Unavailable, and an event count. The date is
 * anchored at noon UTC, so the device zone and DST can never shift the
 * spoken day. An invalid locale falls back to `en-US`, and an invalid
 * date string is returned unchanged instead of throwing.
 */
export function formatAccessibleDateLabel(
  iso: IsoDateString,
  locale?: string,
  options?: AccessibleDateLabelOptions,
): string {
  const parts = parseIsoDate(iso);
  if (parts === null) {
    return iso;
  }
  const cacheKey = locale ?? 'default';
  const formatter = getOrCreateCached(accessibleDateFormatterCache, cacheKey, () =>
    createFormatterWithFallback(locale, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  );
  const baseLabel = formatter.format(new Date(utcTimestamp(parts.year, parts.month, parts.day, 12)));
  const suffixes: string[] = [];
  if (options?.isToday === true) {
    suffixes.push('Today');
  }
  if (options?.isRangeStart === true) {
    suffixes.push('Range start');
  } else if (options?.isRangeEnd === true) {
    suffixes.push('Range end');
  } else if (options?.isSelected === true) {
    suffixes.push('Selected');
  } else if (options?.isInRange === true) {
    suffixes.push('In selected range');
  }
  if (options?.isDisabled === true) {
    suffixes.push('Unavailable');
  }
  const eventCount = options?.eventCount;
  if (eventCount !== undefined && Number.isFinite(eventCount)) {
    const wholeCount = Math.floor(eventCount);
    if (wholeCount === 1) {
      suffixes.push('1 event');
    } else if (wholeCount > 1) {
      suffixes.push(`${wholeCount} events`);
    }
  }
  if (suffixes.length === 0) {
    return baseLabel;
  }
  return `${baseLabel}, ${suffixes.join(', ')}`;
}
