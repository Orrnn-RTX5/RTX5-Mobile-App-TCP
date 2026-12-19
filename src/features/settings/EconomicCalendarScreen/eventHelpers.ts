// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/eventHelpers.ts
//
// WHAT THIS FILE DOES (in simple words):
// Holds the lookup tables and pure helper functions used by the Economic
// Calendar screen: date tab labels, currency and impact filter lists, colors
// and icons for impact levels and countries, date formatting/grouping helpers,
// and `parseAndDiff` for calculating the difference between Actual and
// Forecast/Previous economic numbers with correct unit scaling.
// =============================================================================

import { GDark } from '../../../ui/theme/glass';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { EconomicEvent, ImpactLevel } from '../../../api/economicCalendar';

// Static tab labels, selectable impact severities, and currency filter chips shown on the calendar.
export const DATE_TABS = ['Today', 'Tomorrow', 'This Week'];
export const IMPACT_FILTERS: ImpactLevel[] = ['high', 'medium', 'low'];
export const CURRENCY_FILTERS = ['All', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'NZD'];

// Color, gradient, label, and icon styling for each economic impact level.
export const IMPACT_CONFIG: Record<ImpactLevel, { color: string; gradient: [string, string]; label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  high: { color: '#EF4444', gradient: ['#EF4444', '#DC2626'], label: 'High', icon: 'flame' },
  medium: { color: '#F59E0B', gradient: ['#F59E0B', '#D97706'], label: 'Medium', icon: 'alert-circle' },
  low: { color: '#10B981', gradient: ['#10B981', '#059669'], label: 'Low', icon: 'information-circle' },
  holiday: { color: '#8B5CF6', gradient: ['#8B5CF6', '#7C3AED'], label: 'Holiday', icon: 'calendar' },
};

// Two-letter country abbreviations and badge colors for major economies (with a neutral fallback).
export const COUNTRY_COLORS: Record<string, { bg: string; text: string; abbr: string }> = {
  'China': { bg: '#DC262620', text: '#DC2626', abbr: 'CN' },
  'Australia': { bg: '#1D4ED820', text: '#3B82F6', abbr: 'AU' },
  'Germany': { bg: '#F59E0B20', text: '#F59E0B', abbr: 'DE' },
  'United Kingdom': { bg: '#1D4ED820', text: '#60A5FA', abbr: 'UK' },
  'Eurozone': { bg: '#2563EB20', text: '#3B82F6', abbr: 'EU' },
  'United States': { bg: '#1E40AF20', text: '#3B82F6', abbr: 'US' },
  'Japan': { bg: '#DC262620', text: '#EF4444', abbr: 'JP' },
  'Canada': { bg: '#DC262620', text: '#EF4444', abbr: 'CA' },
  'France': { bg: '#2563EB20', text: '#3B82F6', abbr: 'FR' },
  'Switzerland': { bg: '#DC262620', text: '#DC2626', abbr: 'CH' },
  'New Zealand': { bg: '#1E40AF20', text: '#2563EB', abbr: 'NZ' },
  'Global': { bg: '#64748B20', text: '#64748B', abbr: 'GL' },
  'Hong Kong': { bg: '#DC262620', text: '#EF4444', abbr: 'HK' },
  'Singapore': { bg: '#DC262620', text: '#F87171', abbr: 'SG' },
  'Sweden': { bg: '#2563EB20', text: '#60A5FA', abbr: 'SE' },
  'Norway': { bg: '#DC262620', text: '#F87171', abbr: 'NO' },
  'Mexico': { bg: '#05966920', text: '#10B981', abbr: 'MX' },
  'South Africa': { bg: '#05966920', text: '#34D399', abbr: 'ZA' },
  'India': { bg: '#F9731620', text: '#FB923C', abbr: 'IN' },
  'South Korea': { bg: '#1D4ED820', text: '#60A5FA', abbr: 'KR' },
  'Brazil': { bg: '#05966920', text: '#34D399', abbr: 'BR' },
  'Turkey': { bg: '#DC262620', text: '#EF4444', abbr: 'TR' },
  'Spain': { bg: '#DC262620', text: '#EF4444', abbr: 'ES' },
  'Italy': { bg: '#05966920', text: '#10B981', abbr: 'IT' },
};

export const DEFAULT_COUNTRY_COLOR = { bg: '#64748B20', text: '#64748B', abbr: '??' };

// Unit scale factors for compact economic figures (percent is dimensionless here).
const UNIT_FACTORS: Record<string, number> = {
  '': 1,
  '%': 1,
  K: 1e3,
  M: 1e6,
  B: 1e9,
  T: 1e12,
};

// Ordered scale units used when a difference has to be promoted to a larger suffix.
const SCALE_UNITS = ['K', 'M', 'B', 'T'] as const;

// Anchored numeric + unit parser: only accepts `%` or a standalone K/M/B/T
// scale suffix directly following the number (and not followed by another letter),
// so currency prefixes/codes such as "RM 100", "RM 5.2B", "TRY 12.5", "12.5 TRY",
// "BRL", "KRW", or "MXN" are never misread as scale units.
const FIGURE_VALUE_REGEX = /([-+]?(?:\d+\.?\d*|\.\d+))\s*(%|(?:[KMBT](?![A-Z])))?/i;

// Reads one formatted figure into its numeric value, display unit, and scaled value.
function parseFigure(value: string): { numeric: number; unit: string; scaled: number } | null {
  const cleaned = value.replace(/,/g, '');
  const match = cleaned.match(FIGURE_VALUE_REGEX);
  if (!match) return null;
  const numeric = parseFloat(match[1]);
  if (!Number.isFinite(numeric)) return null;

  const unit = match[2] ? match[2].toUpperCase() : '';

  return { numeric, unit, scaled: numeric * (UNIT_FACTORS[unit] ?? 1) };
}

// Compares two formatted numeric values (e.g. "3.2%" vs "3.0%") and returns a
// signed difference string, color, and up/down arrow for expanded event cards.
// Cross-unit values are scaled before subtracting, so "1.2M" vs "950K" correctly
// becomes "+250.0K" instead of a nonsensical raw difference.
export function parseAndDiff(valA?: string, valB?: string, positiveColor = GDark.trading.profit) {
  if (!valA || valA === '—' || !valB || valB === '—') return null;
  const figureA = parseFigure(valA);
  const figureB = parseFigure(valB);
  if (!figureA || !figureB) return null;
  if ((figureA.unit === '%') !== (figureB.unit === '%')) return null;

  const scaledDiff = figureA.scaled - figureB.scaled;
  if (!Number.isFinite(scaledDiff) || Math.abs(scaledDiff) < 1e-9) return null;

  const isPositive = scaledDiff > 0;
  const sign = isPositive ? '+' : '';
  const isPercent = figureA.unit === '%' || figureB.unit === '%';

  let displayDiff: number;
  let suffix: string;
  if (isPercent) {
    displayDiff = figureA.numeric - figureB.numeric;
    suffix = '%';
  } else if (figureA.unit === '' && figureB.unit === '') {
    displayDiff = figureA.numeric - figureB.numeric;
    suffix = '';
  } else {
    // Start from the smaller of the two units, then promote while the result
    // would reach one thousand of that unit.
    const units = [figureA.unit, figureB.unit].filter(Boolean);
    let unitIndex = Math.min(
      ...units.map((unit) => SCALE_UNITS.indexOf(unit as (typeof SCALE_UNITS)[number])),
    );
    if (unitIndex < 0) unitIndex = 0;
    let factor = UNIT_FACTORS[SCALE_UNITS[unitIndex]];
    displayDiff = scaledDiff / factor;
    while (Math.abs(displayDiff) >= 1000 && unitIndex < SCALE_UNITS.length - 1) {
      unitIndex += 1;
      factor = UNIT_FACTORS[SCALE_UNITS[unitIndex]];
      displayDiff = scaledDiff / factor;
    }
    suffix = SCALE_UNITS[unitIndex];
  }

  const diffStr = sign + displayDiff.toFixed(isPercent ? 2 : 1) + suffix;

  return {
    text: diffStr,
    color: isPositive ? positiveColor : '#F87171',
    symbol: isPositive ? '▲' : '▼',
  };
}

// Formats a raw numeric difference with the same compact K/M/B/T scaling used
// for formatted figures, falling back to two decimals for small values.
function formatNumericDiff(diff: number): string {
  const sign = diff > 0 ? '+' : '';
  const absDiff = Math.abs(diff);
  if (absDiff >= 1000) {
    let unitIndex = 0;
    let scaled = diff / UNIT_FACTORS[SCALE_UNITS[unitIndex]];
    while (Math.abs(scaled) >= 1000 && unitIndex < SCALE_UNITS.length - 1) {
      unitIndex += 1;
      scaled = diff / UNIT_FACTORS[SCALE_UNITS[unitIndex]];
    }
    return sign + scaled.toFixed(1) + SCALE_UNITS[unitIndex];
  }
  return sign + diff.toFixed(2);
}

// Resolves the Actual-versus-target variance shown on an event card. For the
// forecast target, a backend surprise direction (or finite actual/forecast
// numbers) is authoritative: "equal" reads as Inline, and higher/lower force
// the matching color and arrow even when the formatted figures disagree. The
// previous target always delegates to the formatted-figure comparison.
export function resolveEventMetricDiff(
  event: EconomicEvent,
  target: 'forecast' | 'previous',
  positiveColor: string = GDark.trading.profit,
  negativeColor: string = '#F87171',
) {
  if (target === 'forecast') {
    const direction = event.surpriseDirection;
    const actualNum = typeof event.actualNum === 'number' && Number.isFinite(event.actualNum) ? event.actualNum : null;
    const forecastNum = typeof event.forecastNum === 'number' && Number.isFinite(event.forecastNum) ? event.forecastNum : null;
    const numericDiff = actualNum !== null && forecastNum !== null ? actualNum - forecastNum : null;

    if (direction === 'equal' || (direction == null && numericDiff === 0)) {
      return { text: 'Inline', color: '#64748B', symbol: '=' };
    }

    if (direction === 'higher' || direction === 'lower' || numericDiff !== null) {
      const signedDirection = direction ?? (numericDiff !== null && numericDiff > 0 ? 'higher' : numericDiff !== null && numericDiff < 0 ? 'lower' : null);
      const color = signedDirection === 'lower' ? negativeColor : positiveColor;
      const symbol = signedDirection === 'lower' ? '▼' : '▲';
      const alignSign = (text: string): string => {
        if (signedDirection === 'higher' && !text.startsWith('+')) return '+' + text.replace(/^-/, '');
        if (signedDirection === 'lower' && !text.startsWith('-')) return '-' + text.replace(/^\+/, '');
        return text;
      };

      const parsed = parseAndDiff(event.actual, event.forecast, positiveColor);
      if (parsed) {
        return { text: alignSign(parsed.text), color, symbol };
      }
      if (numericDiff !== null && numericDiff !== 0) {
        return { text: alignSign(formatNumericDiff(numericDiff)), color, symbol };
      }
      if (direction === 'higher') return { text: 'Higher', color: positiveColor, symbol: '▲' };
      if (direction === 'lower') return { text: 'Lower', color: negativeColor, symbol: '▼' };
      return null;
    }
  }

  const parsed = parseAndDiff(event.actual, target === 'forecast' ? event.forecast : event.previous, positiveColor);
  if (!parsed) return null;
  return parsed.symbol === '▼' ? { ...parsed, color: negativeColor } : parsed;
}

// Formats an event release date as a compact UTC label such as "Dec 02, 2026"
// for the recent-releases mini table, keeping the raw YYYY-MM-DD prefix when
// the stored date text cannot be parsed.
export function formatHistoryReleaseDate(event: EconomicEvent): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let parsedDate: Date | null = null;
  if (event.date) {
    const candidate = new Date(event.date);
    if (Number.isFinite(candidate.getTime())) parsedDate = candidate;
  }
  if (!parsedDate && typeof event.eventTimeMs === 'number' && Number.isFinite(event.eventTimeMs)) {
    const candidate = new Date(event.eventTimeMs);
    if (Number.isFinite(candidate.getTime())) parsedDate = candidate;
  }
  if (parsedDate) {
    return `${months[parsedDate.getUTCMonth()]} ${String(parsedDate.getUTCDate()).padStart(2, '0')}, ${parsedDate.getUTCFullYear()}`;
  }
  if (typeof event.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(event.date.trim())) {
    return event.date.trim().slice(0, 10);
  }
  return '';
}

// True only for a bare calendar holiday with nothing to compare or expand:
// holiday impact and no actual/forecast/previous figure. Every live backend
// row carries a numeric DB id, so the id must not disqualify a holiday.
// All-day releases with figures (such as a press release) stay expandable.
export function isPureHolidayEvent(event: EconomicEvent): boolean {
  if (event.impact !== 'holiday') return false;
  const hasFigure = (value?: string): boolean => typeof value === 'string' && value.trim() !== '' && value.trim() !== '—';
  if (hasFigure(event.actual) || hasFigure(event.forecast) || hasFigure(event.previous)) return false;
  if (typeof event.actualNum === 'number' && Number.isFinite(event.actualNum)) return false;
  if (typeof event.forecastNum === 'number' && Number.isFinite(event.forecastNum)) return false;
  if (typeof event.previousNum === 'number' && Number.isFinite(event.previousNum)) return false;
  return true;
}

// Formats a local date shifted by dayOffset days as "Monday, May 4".
export function getDateLabel(dayOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  return `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}`;
}

// Formats a local date shifted by dayOffset days as "D/M".
export function getShortDate(dayOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

// Formats a UTC Date object into a full day header label such as "Tuesday, June 10".
export function formatDateLabel(d: Date): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${days[d.getUTCDay()]}, ${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

// Formats a UTC Date object into a compact "D/M" label.
export function formatShortDate(d: Date): string {
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}

// Converts a UTC Date into a sortable "YYYY-MM-DD" grouping key.
export function toDateKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// Counts events by impact level and how many have been released (actual present).
export function summarizeCalendarEvents(events: readonly EconomicEvent[]): {
  total: number;
  high: number;
  medium: number;
  low: number;
  holiday: number;
  released: number;
} {
  const summary = { total: 0, high: 0, medium: 0, low: 0, holiday: 0, released: 0 };
  for (const event of events) {
    summary.total += 1;
    if (event.impact === 'high') summary.high += 1;
    else if (event.impact === 'medium') summary.medium += 1;
    else if (event.impact === 'low') summary.low += 1;
    else if (event.impact === 'holiday') summary.holiday += 1;

    const actual = typeof event.actual === 'string' ? event.actual.trim() : '';
    if (actual && actual !== '—') summary.released += 1;
  }

  return summary;
}

// Returns the visible event count for each date tab under the active filters.
export function getTabEventCounts(
  events: readonly EconomicEvent[],
  selectedImpacts: ReadonlySet<ImpactLevel>,
  selectedCurrency: string,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tab of DATE_TABS) {
    const sections = getEventsForTab(tab, [...events]);
    let count = 0;
    for (const section of sections) {
      for (const event of section.events) {
        if (!selectedImpacts.has(event.impact)) continue;
        if (selectedCurrency !== 'All' && event.currency !== selectedCurrency) continue;
        count += 1;
      }
    }
    counts[tab] = count;
  }

  return counts;
}

// Tags a UTC date key as today or tomorrow relative to the current UTC day.
export function getDayRelativeTag(dateKey?: string): 'TODAY' | 'TOMORROW' | null {
  if (!dateKey) return null;
  const now = new Date();
  if (dateKey === toDateKey(now)) return 'TODAY';
  const tomorrow = new Date(now);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (dateKey === toDateKey(tomorrow)) return 'TOMORROW';
  return null;
}

export type WeekDayItem = Readonly<{
  dateKey: string;
  weekday: string;
  dayNum: string;
  fullDate: string;
  isToday: boolean;
}>;

const SHORT_WEEKDAYS_MON_FIRST = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

// Builds all 7 days (Monday through Sunday) of the current UTC week for the
// "This Week" interactive 7-day strip, aligned with `resolveDefaultCalendarWindow`.
export function getCurrentWeekDays(now: Date = new Date()): WeekDayItem[] {
  const todayKey = toDateKey(now);
  const utcDayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const mondayOffsetDays = (now.getUTCDay() + 6) % 7;
  const mondayMs = utcDayStartMs - mondayOffsetDays * 24 * 60 * 60 * 1000;
  const days: WeekDayItem[] = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(mondayMs + i * 24 * 60 * 60 * 1000);
    const dateKey = toDateKey(d);
    days.push({
      dateKey,
      weekday: SHORT_WEEKDAYS_MON_FIRST[i],
      dayNum: String(d.getUTCDate()),
      fullDate: formatDateLabel(d),
      isToday: dateKey === todayKey,
    });
  }
  return days;
}

// Resolves which day in the "This Week" strip should be selected by default when
// opening or auto-switching into "This Week" (e.g. on weekends when Saturday/Sunday
// have no scheduled releases): prefers today if it has events, otherwise the next
// upcoming active day in the week, otherwise the most recent prior active day
// (such as Friday on a weekend), and finally falls back to todayKey.
export function resolveDefaultWeekDateKey(
  weekDays: readonly WeekDayItem[],
  activeDates: ReadonlySet<string>,
  todayKey: string,
): string {
  if (activeDates.has(todayKey)) return todayKey;

  for (let i = 0; i < weekDays.length; i += 1) {
    const candidate = weekDays[i].dateKey;
    if (candidate > todayKey && activeDates.has(candidate)) {
      return candidate;
    }
  }

  for (let i = weekDays.length - 1; i >= 0; i -= 1) {
    const candidate = weekDays[i].dateKey;
    if (candidate < todayKey && activeDates.has(candidate)) {
      return candidate;
    }
  }

  if (activeDates.size > 0) {
    const sorted = [...activeDates].sort();
    const nextUpcoming = sorted.find((key) => key >= todayKey);
    if (nextUpcoming) return nextUpcoming;
    return sorted[sorted.length - 1];
  }

  return todayKey;
}

// Formats a millisecond timestamp as a UTC clock string such as "13:30 UTC".
export function formatCalendarUtcClock(timestampMs: number | null): string | null {
  if (timestampMs === null || timestampMs === undefined || !Number.isFinite(timestampMs)) return null;
  const d = new Date(timestampMs);
  if (!Number.isFinite(d.getTime())) return null;
  const hours = String(d.getUTCHours()).padStart(2, '0');
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes} UTC`;
}

// Groups a flat list of economic events by UTC date, sorts events chronologically
// within each day, and returns only the sections matching Today, Tomorrow, or This Week.
export function getEventsForTab(tab: string, eventsList: EconomicEvent[]): { date: string; shortDate: string; dateKey: string; events: EconomicEvent[]; dayOffset: number }[] {
  const now = new Date();
  const todayKey = toDateKey(now);
  const tomorrow = new Date(now);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const tomorrowKey = toDateKey(tomorrow);

  // Resolves an event's timestamp from its date text, then its millisecond stamp.
  const resolveEventDate = (ev: EconomicEvent): Date => {
    if (ev.date) {
      const parsed = new Date(ev.date);
      if (Number.isFinite(parsed.getTime())) return parsed;
    }
    if (typeof ev.eventTimeMs === 'number' && Number.isFinite(ev.eventTimeMs)) {
      return new Date(ev.eventTimeMs);
    }
    return now;
  };

  // Step 1: Bucket every event under its UTC calendar date key.
  const grouped = new Map<string, { d: Date; events: EconomicEvent[] }>();
  for (const ev of eventsList) {
    const evDate = resolveEventDate(ev);
    const key = toDateKey(evDate);
    if (!grouped.has(key)) {
      grouped.set(key, { d: evDate, events: [] });
    }

    grouped.get(key)!.events.push(ev);
  }

  // Step 2: Sort events within each day chronologically by timestamp (falling back to time text).
  for (const group of grouped.values()) {
    group.events.sort((a, b) => {
      const timeA = a.date ? Date.parse(a.date) : (typeof a.eventTimeMs === 'number' ? a.eventTimeMs : Number.NaN);
      const timeB = b.date ? Date.parse(b.date) : (typeof b.eventTimeMs === 'number' ? b.eventTimeMs : Number.NaN);
      if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
        return timeA - timeB;
      }

      return (a.time || '').localeCompare(b.time || '');
    });
  }

  // Step 3: Return either the single matching day for Today/Tomorrow or all sorted days for This Week.
  const sortedKeys = [...grouped.keys()].sort();

  if (tab === 'Today') {
    const g = grouped.get(todayKey);
    if (!g) return [];
    return [{ date: formatDateLabel(g.d), shortDate: formatShortDate(g.d), dateKey: todayKey, events: g.events, dayOffset: 0 }];
  } else if (tab === 'Tomorrow') {
    const g = grouped.get(tomorrowKey);
    if (!g) return [];
    return [{ date: formatDateLabel(g.d), shortDate: formatShortDate(g.d), dateKey: tomorrowKey, events: g.events, dayOffset: 1 }];
  } else {
    return sortedKeys.map((key, i) => {
      const g = grouped.get(key)!;
      return { date: formatDateLabel(g.d), shortDate: formatShortDate(g.d), dateKey: key, events: g.events, dayOffset: i };
    });
  }
}
