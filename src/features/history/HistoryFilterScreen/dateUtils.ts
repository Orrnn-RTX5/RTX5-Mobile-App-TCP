// =============================================================================
// FILE: dateUtils.ts
//
// What this file does:
// Small date helpers for the calendar on the History filter screen (the screen where the user
// picks a period such as "Last week" or a custom From/To range).
//
// Main pieces, in order:
// 1. The list of period presets and the English day and month names.
// 2. Calendar maths: days in a month, which weekday a month starts on, the Monday-Sunday week
//    around a date.
// 3. Date keys: a date written as "YYYY-MM-DD" text and read back again.
// 4. Formatting: dates, month titles and weekday names in the user's language. The calendar weeks
//    always start on Monday.
//
// These are pure functions (no screen, no saved state), so they are easy to test. Used by: the
// History filter screen.
// =============================================================================

/**
 * Pure date / calendar helpers for the history filter calendar grid.
 */

/**
 * The period choices shown on the filter screen, in display order. "Custom" lets the user pick
 * their own dates in the calendar.
 */
export const PRESETS = [
  'All time',
  'Today',
  'Last week',
  'Last month',
  'Last 3 months',
  'Last 6 months',
  'Last year',
  'Custom',
];

// English weekday and month names, used when the phone cannot format dates in its own language.
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * How taps on the calendar select dates: a From/To range, one day, or a whole week.
 */
export type SelectionMode = 'range' | 'single' | 'week';

/**
 * Number of days in a month (month counts from 0 = January). Day 0 of the next month is the last
 * day of this month.
 */
export function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * Which column the 1st of the month falls in, with Monday as column 0 and Sunday as column 6.
 */
export function getFirstDayOfMonth(year: number, month: number) {
  const day = new Date(year, month, 1).getDay();

  // JavaScript counts Sunday as 0, so move Sunday to the end of the week.
  return day === 0 ? 6 : day - 1; // Monday-first
}

/**
 * Returns the Monday and the Sunday of the week that holds the given date.
 */
export function getWeekDates(date: Date): [Date, Date] {
  const day = date.getDay();

  // How many days to go back to reach Monday (a Sunday goes back 6 days).
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(date);
  monday.setDate(date.getDate() + mondayOffset);

  // Sunday is Monday plus 6 days.
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  return [monday, sunday];
}

/**
 * Writes a date as "YYYY-MM-DD" text (for example 2024-05-08), used as a key for calendar days.
 * The month is stored from 0, so 1 is added for the text.
 */
export function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Reads "YYYY-MM-DD" text back into a date at local midnight. Returns null when the text has the
// wrong shape or names a day that does not exist.
/** Parses a calendar key as local time instead of UTC midnight. */
export function fromDateKey(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  // Not in "YYYY-MM-DD" form.
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);

  // Build the date in local time (a plain text date would be read as UTC and could shift the day).
  const date = new Date(year, month, day);

  // If JavaScript had to roll the date over (for example 31 February became 3 March), the parts no
  // longer match, so the text was not a real day.
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day
    ? date
    : null;
}

/**
 * Simple English date text, for example "8 May 2024".
 */
export function formatDate(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
}

const MAX_INTL_FORMATTER_CACHE_SIZE = 32;
const localizedDateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const monthYearFormatterCache = new Map<string, Intl.DateTimeFormat>();
const weekdayLabelsCache = new Map<string, string[]>();

function getCachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const existing = cache.get(locale);
  if (existing) return existing;
  if (cache.size >= MAX_INTL_FORMATTER_CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  cache.set(locale, formatter);
  return formatter;
}

/**
 * Date text in the user's language, for example "8 May 2024" or "8 mai 2024". Falls back to the
 * English text if the phone does not support that language.
 */
export function formatLocalizedDate(d: Date, locale: string): string {
  try {
    return getCachedFormatter(localizedDateFormatterCache, locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(d);
  } catch {
    return formatDate(d);
  }
}

/**
 * The calendar title in the user's language, for example "May 2024". Falls back to English if the
 * language is not supported.
 */
export function formatMonthYear(year: number, month: number, locale: string): string {
  try {
    return getCachedFormatter(monthYearFormatterCache, locale, {
      month: 'long',
      year: 'numeric',
    }).format(new Date(year, month, 1));
  } catch {
    return `${MONTHS[month]} ${year}`;
  }
}

/**
 * Short weekday names in the user's language, Monday first, for the calendar header row. Falls
 * back to the English names if the language is not supported.
 */
export function getWeekdayLabels(locale: string): string[] {
  const cached = weekdayLabelsCache.get(locale);
  if (cached) return cached;
  try {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'short' });

    // 2 August 2021 was a Monday; starting there and adding 0 to 6 days gives Monday to Sunday.
    const monday = new Date(2021, 7, 2);

    const labels = DAYS.map((_, offset) => {
      const day = new Date(monday);
      day.setDate(monday.getDate() + offset);
      return formatter.format(day);
    });
    if (weekdayLabelsCache.size >= MAX_INTL_FORMATTER_CACHE_SIZE) {
      const oldest = weekdayLabelsCache.keys().next().value;
      if (oldest !== undefined) weekdayLabelsCache.delete(oldest);
    }
    weekdayLabelsCache.set(locale, labels);
    return labels;
  } catch {
    return DAYS;
  }
}
