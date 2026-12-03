// =============================================================================
// FILE: src/ui/components/lightweightCalendarUtils.ts
//
// Pure zero-dependency calendar date & month-grid helpers shared by
// `LightweightCalendar.tsx` and unit tests (safe to import in Node without
// React Native). Matches `react-native-calendars` UTC midnight timestamps.
// =============================================================================

export interface LightweightCalendarDay {
  dateString: string;
  day: number;
  month: number;
  year: number;
  timestamp: number;
}

export interface CalendarCell extends LightweightCalendarDay {
  inCurrentMonth: boolean;
}

export const CALENDAR_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const CALENDAR_WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const pad2 = (value: number): string => (value < 10 ? `0${value}` : String(value));

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseIsoDateParts(value?: string): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

export function isIsoDateDisabled(dateString: string, minDate?: string, maxDate?: string): boolean {
  const minPrefix = minDate ? minDate.trim().slice(0, 10) : '';
  const maxPrefix = maxDate ? maxDate.trim().slice(0, 10) : '';
  if (minPrefix && dateString < minPrefix) return true;
  if (maxPrefix && dateString > maxPrefix) return true;
  return false;
}

export function shiftCalendarMonth(year: number, month: number, delta: -1 | 1): { year: number; month: number } {
  const nextMonth = month + delta;
  if (nextMonth < 1) return { year: year - 1, month: 12 };
  if (nextMonth > 12) return { year: year + 1, month: 1 };
  return { year, month: nextMonth };
}

/**
 * Builds the calendar month grid as rows of 7 day cells (Sunday through Saturday),
 * matching `react-native-calendars` UTC midnight timestamp semantics.
 */
export function buildCalendarMonthGrid(year: number, month: number): CalendarCell[][] {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prev = shiftCalendarMonth(year, month, -1);
  const daysInPrevMonth = new Date(Date.UTC(prev.year, prev.month, 0)).getUTCDate();
  const next = shiftCalendarMonth(year, month, 1);

  const cells: CalendarCell[] = [];

  for (let i = firstWeekday - 1; i >= 0; i -= 1) {
    const day = daysInPrevMonth - i;
    cells.push({
      dateString: formatIsoDate(prev.year, prev.month, day),
      day,
      month: prev.month,
      year: prev.year,
      timestamp: Date.UTC(prev.year, prev.month - 1, day),
      inCurrentMonth: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      dateString: formatIsoDate(year, month, day),
      day,
      month,
      year,
      timestamp: Date.UTC(year, month - 1, day),
      inCurrentMonth: true,
    });
  }

  const trailingCount = (7 - (cells.length % 7)) % 7;
  for (let day = 1; day <= trailingCount; day += 1) {
    cells.push({
      dateString: formatIsoDate(next.year, next.month, day),
      day,
      month: next.month,
      year: next.year,
      timestamp: Date.UTC(next.year, next.month - 1, day),
      inCurrentMonth: false,
    });
  }

  const rows: CalendarCell[][] = [];
  for (let idx = 0; idx < cells.length; idx += 7) {
    rows.push(cells.slice(idx, idx + 7));
  }
  return rows;
}
