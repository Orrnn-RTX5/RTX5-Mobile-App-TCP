// =============================================================================
// FILE: src/hooks/useCalendar.ts
//
// Encapsulates all calendar interaction state, month/week navigation,
// selection modes (single, range, multiple, readonly), O(1) event grouping
// and primitive day-cell markers, offline status tracking, and race-safe
// async month-window event fetching (AbortController + monotonic request
// sequence guard).
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addMonths,
  applyMultiSelection,
  applyRangeSelection,
  applySingleSelection,
  buildMonthMatrix,
  buildMonthWindow,
  clampIsoDate,
  compareIsoDates,
  diffCalendarDays,
  formatMonthYearLabel,
  getMonthKey,
  getMonthPageIndex,
  getMonthUtcRange,
  getTodayIsoDate,
  getWeekDates,
  getWeekStartDate,
  getWeekdayLabels,
  isDateDisabled,
  isValidIsoDate,
  isoDateToYearMonth,
  timestampToIsoDate,
  type CalendarDateDisabledOptions,
  type CalendarDateRange,
  type CalendarDayCellData,
  type CalendarMonthMatrix,
  type CalendarSelectionMode,
  type CalendarTimezone,
  type IsoDateString,
  type MonthKeyString,
  type WeekStartDay,
  type WeekdayLabelItem,
  type YearMonth,
} from '../utils/calendarDate';

/** Generic normalized calendar event consumed by `useCalendar` and `<Calendar />`. */
export interface CalendarEvent {
  readonly id: string;
  readonly title: string;
  /** UTC epoch milliseconds for timed events. */
  readonly startTimestampMs?: number;
  /** Optional UTC epoch milliseconds for event end time. */
  readonly endTimestampMs?: number;
  /** Explicit ISO calendar date (`YYYY-MM-DD`) for all-day or date-only events. */
  readonly date?: IsoDateString;
  readonly isAllDay?: boolean;
  readonly color?: string;
  readonly badge?: string;
  readonly subtitle?: string;
  readonly category?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Precomputed primitive marker summary per day so `DayCell` never receives fresh arrays. */
export interface CalendarDayMarker {
  readonly count: number;
  readonly dotColor1: string | null;
  readonly dotColor2: string | null;
  readonly dotColor3: string | null;
}

/** Async fetch request window passed to `fetchEvents`. */
export interface CalendarFetchWindow {
  readonly month: YearMonth;
  readonly monthKey: MonthKeyString;
  readonly fromDate: IsoDateString;
  readonly toDate: IsoDateString;
  readonly fromMs: number;
  readonly toMs: number;
  readonly signal: AbortSignal;
  readonly forceRefresh: boolean;
}

export type CalendarViewMode = 'month' | 'week';

export type CalendarLoadStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error' | 'offline';

export interface UseCalendarOptions<TEvent extends CalendarEvent = CalendarEvent>
  extends CalendarDateDisabledOptions {
  /** Selection mode. Defaults to `'single'`. */
  readonly mode?: CalendarSelectionMode;
  /** Controlled single selected date (`YYYY-MM-DD`). */
  readonly selectedDate?: IsoDateString | null;
  /** Uncontrolled initial selected date (`YYYY-MM-DD`). */
  readonly initialSelectedDate?: IsoDateString | null;
  /** Allow tapping the selected date in `'single'` mode to clear selection. */
  readonly allowDeselect?: boolean;
  /** Controlled date range (`mode === 'range'`). */
  readonly selectedRange?: CalendarDateRange;
  /** Uncontrolled initial date range (`mode === 'range'`). */
  readonly initialSelectedRange?: CalendarDateRange;
  /** When false, range selection rejects ranges crossing a disabled date. Defaults to true. */
  readonly allowDisabledInRange?: boolean;
  /** Controlled multi-date selection (`mode === 'multiple'`). */
  readonly selectedDates?: readonly IsoDateString[];
  /** Uncontrolled initial multi-date selection (`mode === 'multiple'`). */
  readonly initialSelectedDates?: readonly IsoDateString[];
  /** Maximum number of selected dates allowed in `'multiple'` mode. */
  readonly maxMultiSelections?: number;
  /** Initial visible month. Defaults to the selected date's month or today's month. */
  readonly initialMonth?: YearMonth;
  /** Controlled active month. */
  readonly activeMonth?: YearMonth;
  /** Initial layout view mode (`'month'` or collapsed `'week'` strip). */
  readonly initialViewMode?: CalendarViewMode;
  /** Controlled layout view mode. */
  readonly viewMode?: CalendarViewMode;
  /** Week start day (`0` = Sunday, `1` = Monday). Defaults to `0`. */
  readonly weekStartsOn?: WeekStartDay;
  /** Always emit 6 rows (42 cells) per month grid to prevent vertical jumps. Defaults to `true`. */
  readonly fixedSixRows?: boolean;
  /** Explicit timezone used for "today" and UTC timestamp-to-day bucketing. Defaults to `'local'`. */
  readonly timezone?: CalendarTimezone;
  /** BCP-47 locale for month/weekday/accessible labels. Defaults to `'en-US'`. */
  readonly locale?: string;
  /** Number of months buffered before anchor month in horizontal pager. Defaults to `12`. */
  readonly pastMonthRange?: number;
  /** Number of months buffered after anchor month in horizontal pager. Defaults to `12`. */
  readonly futureMonthRange?: number;
  /** Static/external events list (used when `fetchEvents` is omitted or as fallback). */
  readonly events?: readonly TEvent[];
  /** Async month-window event loader with `AbortSignal` support. */
  readonly fetchEvents?: (window: CalendarFetchWindow) => Promise<readonly TEvent[]>;
  /**
   * Scope key identifying the active backend/broker context (e.g. from
   * `resolveActiveCalendarEndpointContext()?.scopeKey`). Whenever this key
   * changes, all cached month data is immediately cleared and reloaded from
   * the new backend so cross-broker stale data can never leak.
   */
  readonly cacheScopeKey?: string | null;
  /** In-memory cache TTL in ms for non-empty fetched months. Defaults to 5 minutes. */
  readonly cacheTtlMs?: number;
  /** Explicit offline flag override (otherwise tracked lazily via NetInfo when available). */
  readonly isOffline?: boolean;
  /** Injectable clock for deterministic testing. */
  readonly now?: () => Date;
  /** Default event dot color when an event omits `color`. */
  readonly defaultEventColor?: string;
  /** Callbacks invoked on user interactions. */
  readonly onSelectDate?: (date: IsoDateString | null) => void;
  readonly onSelectRange?: (range: CalendarDateRange) => void;
  readonly onSelectDates?: (dates: readonly IsoDateString[]) => void;
  readonly onMonthChange?: (month: YearMonth) => void;
  readonly onViewModeChange?: (viewMode: CalendarViewMode) => void;
  readonly onDayPress?: (date: IsoDateString) => void;
}

export interface UseCalendarReturn<TEvent extends CalendarEvent = CalendarEvent> {
  readonly mode: CalendarSelectionMode;
  readonly todayIso: IsoDateString;
  readonly locale: string;
  readonly timezone: CalendarTimezone;
  readonly weekStartsOn: WeekStartDay;
  readonly fixedSixRows: boolean;
  readonly activeMonth: YearMonth;
  readonly activeMonthKey: MonthKeyString;
  readonly activeMonthLabel: string;
  readonly activeMonthMatrix: CalendarMonthMatrix;
  readonly activeWeekDates: readonly CalendarDayCellData[];
  readonly activeWeekRowIndex: number;
  readonly weekdayLabels: readonly WeekdayLabelItem[];
  readonly monthPages: readonly YearMonth[];
  readonly activeMonthPageIndex: number;
  readonly viewMode: CalendarViewMode;
  readonly isWeekCollapsed: boolean;
  readonly focusedDate: IsoDateString;
  readonly selectedDate: IsoDateString | null;
  readonly selectedRange: CalendarDateRange;
  readonly selectedDates: readonly IsoDateString[];
  readonly selectedDateSet: ReadonlySet<IsoDateString>;
  readonly events: readonly TEvent[];
  readonly eventsByDate: ReadonlyMap<IsoDateString, readonly TEvent[]>;
  readonly dayMarkerByDate: ReadonlyMap<IsoDateString, CalendarDayMarker>;
  readonly selectedDayEvents: readonly TEvent[];
  readonly status: CalendarLoadStatus;
  readonly isLoading: boolean;
  readonly isRefreshing: boolean;
  readonly isOffline: boolean;
  readonly hasCachedMonthData: boolean;
  readonly error: string | null;
  readonly canGoPreviousMonth: boolean;
  readonly canGoNextMonth: boolean;
  readonly canGoPreviousWeek: boolean;
  readonly canGoNextWeek: boolean;
  readonly selectDate: (date: IsoDateString) => void;
  readonly clearSelection: () => void;
  readonly goToMonth: (month: YearMonth) => void;
  readonly goToPreviousMonth: () => void;
  readonly goToNextMonth: () => void;
  readonly goToPreviousWeek: () => void;
  readonly goToNextWeek: () => void;
  readonly goToToday: () => void;
  readonly setViewMode: (next: CalendarViewMode) => void;
  readonly toggleViewMode: () => void;
  readonly retry: () => void;
  readonly refresh: () => void;
  readonly clearCache: () => void;
  readonly isDayDisabled: (date: IsoDateString) => boolean;
}

// =============================================================================
// PURE HELPERS (exported for deterministic unit testing)
// =============================================================================

const EMPTY_RANGE: CalendarDateRange = Object.freeze({ startDate: null, endDate: null });
const EMPTY_DATES: readonly IsoDateString[] = Object.freeze([]);
const DEFAULT_PAST_MONTHS = 12;
const DEFAULT_FUTURE_MONTHS = 12;
const MAX_CACHED_MONTHS = 24;
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedMonthEntry<TEvent extends CalendarEvent> {
  readonly events: readonly TEvent[];
  readonly cachedAtMs: number;
}

/** Resolves which ISO calendar date an event belongs to in the target timezone. */
export function resolveCalendarEventDate(
  event: CalendarEvent,
  timezone: CalendarTimezone,
): IsoDateString | null {
  if (typeof event.date === 'string' && isValidIsoDate(event.date)) {
    return event.date;
  }
  if (typeof event.startTimestampMs === 'number' && Number.isFinite(event.startTimestampMs)) {
    return timestampToIsoDate(event.startTimestampMs, timezone);
  }
  return null;
}

/**
 * Groups events by ISO date in the target timezone, deduplicating by `event.id`
 * and sorting chronologically within each day (all-day events first, then by
 * `startTimestampMs`, then lexicographically by title).
 */
export function groupCalendarEventsByDate<TEvent extends CalendarEvent>(
  events: readonly TEvent[],
  timezone: CalendarTimezone,
  defaultDotColor: string,
): {
  readonly eventsByDate: ReadonlyMap<IsoDateString, readonly TEvent[]>;
  readonly dayMarkerByDate: ReadonlyMap<IsoDateString, CalendarDayMarker>;
} {
  const byDateMutable = new Map<IsoDateString, TEvent[]>();
  const seenIds = new Set<string>();

  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    if (!event || !event.id || seenIds.has(event.id)) {
      continue;
    }
    const dateKey = resolveCalendarEventDate(event, timezone);
    if (!dateKey) {
      continue;
    }
    seenIds.add(event.id);
    const bucket = byDateMutable.get(dateKey);
    if (bucket) {
      bucket.push(event);
    } else {
      byDateMutable.set(dateKey, [event]);
    }
  }

  const eventsByDate = new Map<IsoDateString, readonly TEvent[]>();
  const dayMarkerByDate = new Map<IsoDateString, CalendarDayMarker>();

  for (const [dateKey, list] of byDateMutable.entries()) {
    list.sort((a, b) => {
      const aAllDay = a.isAllDay === true ? 0 : 1;
      const bAllDay = b.isAllDay === true ? 0 : 1;
      if (aAllDay !== bAllDay) return aAllDay - bAllDay;

      const aTime =
        typeof a.startTimestampMs === 'number' && Number.isFinite(a.startTimestampMs)
          ? a.startTimestampMs
          : Number.POSITIVE_INFINITY;
      const bTime =
        typeof b.startTimestampMs === 'number' && Number.isFinite(b.startTimestampMs)
          ? b.startTimestampMs
          : Number.POSITIVE_INFINITY;
      if (aTime !== bTime) return aTime - bTime;

      return a.title.localeCompare(b.title);
    });

    eventsByDate.set(dateKey, list);

    // Extract up to 3 distinct dot colors (falling back to defaultDotColor) as primitives.
    const dotColors: string[] = [];
    for (let i = 0; i < list.length && dotColors.length < 3; i += 1) {
      const candidate = list[i].color ?? defaultDotColor;
      if (!dotColors.includes(candidate)) {
        dotColors.push(candidate);
      }
    }
    // If multiple events share the exact same color, still reflect up to min(count, 3) dots.
    while (dotColors.length < Math.min(list.length, 3)) {
      dotColors.push(list[dotColors.length]?.color ?? defaultDotColor);
    }

    dayMarkerByDate.set(dateKey, {
      count: list.length,
      dotColor1: dotColors[0] ?? null,
      dotColor2: dotColors[1] ?? null,
      dotColor3: dotColors[2] ?? null,
    });
  }

  return { eventsByDate, dayMarkerByDate };
}

/** Collects events matching the current selection (focused single day, whole range, or multi-dates). */
export function selectEventsForCurrentSelection<TEvent extends CalendarEvent>(
  mode: CalendarSelectionMode,
  focusedDate: IsoDateString,
  selectedDate: IsoDateString | null,
  selectedRange: CalendarDateRange,
  selectedDates: readonly IsoDateString[],
  eventsByDate: ReadonlyMap<IsoDateString, readonly TEvent[]>,
): readonly TEvent[] {
  if (mode === 'range' && selectedRange.startDate) {
    const start = selectedRange.startDate;
    const end = selectedRange.endDate ?? start;
    const first = compareIsoDates(start, end) <= 0 ? start : end;
    const last = compareIsoDates(start, end) <= 0 ? end : start;
    const span = Math.min(diffCalendarDays(first, last), 366);
    const collected: TEvent[] = [];
    for (let offset = 0; offset <= span; offset += 1) {
      const dayEvents = eventsByDate.get(addDays(first, offset));
      if (dayEvents) {
        for (let j = 0; j < dayEvents.length; j += 1) {
          collected.push(dayEvents[j]);
        }
      }
    }
    return collected;
  }

  if (mode === 'multiple' && selectedDates.length > 0) {
    const collected: TEvent[] = [];
    for (let i = 0; i < selectedDates.length; i += 1) {
      const dayEvents = eventsByDate.get(selectedDates[i]);
      if (dayEvents) {
        for (let j = 0; j < dayEvents.length; j += 1) {
          collected.push(dayEvents[j]);
        }
      }
    }
    return collected;
  }

  const targetDate = mode === 'single' ? (selectedDate ?? focusedDate) : focusedDate;
  return eventsByDate.get(targetDate) ?? [];
}

/** Finds which row index (0..5) inside a month matrix contains `targetDate`, defaulting to 0. */
export function findWeekRowIndexInMatrix(
  matrix: CalendarMonthMatrix,
  targetDate: IsoDateString,
): number {
  for (let rowIdx = 0; rowIdx < matrix.weeks.length; rowIdx += 1) {
    const row = matrix.weeks[rowIdx];
    for (let colIdx = 0; colIdx < row.length; colIdx += 1) {
      if (row[colIdx].date === targetDate) {
        return rowIdx;
      }
    }
  }
  return 0;
}

/** Pure helper determining whether a target month is still reachable within optional min/max bounds. */
export function canNavigateToMonth(
  targetMonth: YearMonth,
  minDate?: IsoDateString,
  maxDate?: IsoDateString,
): boolean {
  if (minDate && isValidIsoDate(minDate)) {
    const minYm = isoDateToYearMonth(minDate);
    if (
      targetMonth.year < minYm.year ||
      (targetMonth.year === minYm.year && targetMonth.month < minYm.month)
    ) {
      return false;
    }
  }
  if (maxDate && isValidIsoDate(maxDate)) {
    const maxYm = isoDateToYearMonth(maxDate);
    if (
      targetMonth.year > maxYm.year ||
      (targetMonth.year === maxYm.year && targetMonth.month > maxYm.month)
    ) {
      return false;
    }
  }
  return true;
}

/** Extracts a readable error string from an unknown thrown error. */
function formatCalendarErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err.trim();
  }
  return 'Unable to load calendar events.';
}

/** Checks whether an error came from an AbortController cancellation. */
function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR';
}

type NetInfoLike = {
  addEventListener?: (
    listener: (state: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) => void,
  ) => () => void;
};

/** Lazily subscribes to `@react-native-community/netinfo` (safe no-op in pure Node tests). */
function useOptionalNetInfoOffline(explicitOverride?: boolean): boolean {
  const [detectedOffline, setDetectedOffline] = useState(false);

  useEffect(() => {
    if (explicitOverride !== undefined) {
      return;
    }
    let unsubscribe: (() => void) | undefined;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('@react-native-community/netinfo') as { default?: NetInfoLike } & NetInfoLike;
      const netInfo = mod?.default ?? mod;
      if (typeof netInfo?.addEventListener === 'function') {
        unsubscribe = netInfo.addEventListener((state) => {
          // Match repo convention (`resolveNativeQueryOnlineState`): only explicit `isConnected === false` is offline.
          setDetectedOffline(state?.isConnected === false);
        });
      }
    } catch {
      // Pure Node test runner or native module unavailable.
    }
    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [explicitOverride]);

  return explicitOverride !== undefined ? explicitOverride : detectedOffline;
}

// =============================================================================
// MAIN HOOK: `useCalendar`
// =============================================================================

export function useCalendar<TEvent extends CalendarEvent = CalendarEvent>(
  options: UseCalendarOptions<TEvent> = {},
): UseCalendarReturn<TEvent> {
  const {
    mode = 'single',
    selectedDate: controlledSelectedDate,
    initialSelectedDate,
    allowDeselect = false,
    selectedRange: controlledSelectedRange,
    initialSelectedRange,
    allowDisabledInRange = true,
    selectedDates: controlledSelectedDates,
    initialSelectedDates,
    maxMultiSelections,
    initialMonth,
    activeMonth: controlledActiveMonth,
    initialViewMode = 'month',
    viewMode: controlledViewMode,
    weekStartsOn = 0,
    fixedSixRows = true,
    timezone = 'local',
    locale = 'en-US',
    pastMonthRange = DEFAULT_PAST_MONTHS,
    futureMonthRange = DEFAULT_FUTURE_MONTHS,
    minDate,
    maxDate,
    disabledDates,
    disabledWeekdays,
    isDateDisabled: customIsDateDisabled,
    events: staticEvents,
    fetchEvents,
    cacheScopeKey = null,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    isOffline: explicitOffline,
    now,
    defaultEventColor = '#347DFF',
    onSelectDate,
    onSelectRange,
    onSelectDates,
    onMonthChange,
    onViewModeChange,
    onDayPress,
  } = options;

  const nowRef = useRef(now);
  nowRef.current = now;
  const getNowDate = useCallback(() => (nowRef.current ? nowRef.current() : new Date()), []);

  const timezoneKey = useMemo(() => {
    if (timezone === 'local' || timezone === 'utc') return timezone;
    if ('offsetSeconds' in timezone) return `offset:${timezone.offsetSeconds}`;
    return `iana:${timezone.timeZone}`;
  }, [timezone]);
  const timezoneRef = useRef(timezone);
  timezoneRef.current = timezone;

  const todayIso = useMemo(() => getTodayIsoDate(timezoneRef.current, getNowDate()), [getNowDate, timezoneKey]);

  // ── Selection state (controlled or uncontrolled) ─────────────────────────
  const [internalSelectedDate, setInternalSelectedDate] = useState<IsoDateString | null>(() => {
    if (initialSelectedDate !== undefined) {
      return initialSelectedDate && isValidIsoDate(initialSelectedDate) ? initialSelectedDate : null;
    }
    return mode === 'single' ? clampIsoDate(todayIso, minDate, maxDate) : null;
  });

  const [internalSelectedRange, setInternalSelectedRange] = useState<CalendarDateRange>(
    () => initialSelectedRange ?? EMPTY_RANGE,
  );

  const [internalSelectedDates, setInternalSelectedDates] = useState<readonly IsoDateString[]>(
    () => initialSelectedDates ?? EMPTY_DATES,
  );

  const selectedDate =
    controlledSelectedDate !== undefined ? controlledSelectedDate : internalSelectedDate;
  const selectedRange =
    controlledSelectedRange !== undefined ? controlledSelectedRange : internalSelectedRange;
  const selectedDates =
    controlledSelectedDates !== undefined ? controlledSelectedDates : internalSelectedDates;

  // Focused date anchors the week strip and readonly agenda selection.
  const [focusedDate, setFocusedDate] = useState<IsoDateString>(() => {
    const seed =
      selectedDate ??
      selectedRange.startDate ??
      selectedDates[0] ??
      clampIsoDate(todayIso, minDate, maxDate);
    return isValidIsoDate(seed) ? seed : todayIso;
  });

  // Keep focusedDate synced if controlled selection changes externally.
  useEffect(() => {
    if (mode === 'single' && controlledSelectedDate && isValidIsoDate(controlledSelectedDate)) {
      setFocusedDate(controlledSelectedDate);
    } else if (mode === 'range' && controlledSelectedRange?.startDate && isValidIsoDate(controlledSelectedRange.startDate)) {
      setFocusedDate(controlledSelectedRange.endDate ?? controlledSelectedRange.startDate);
    } else if (mode === 'multiple' && controlledSelectedDates && controlledSelectedDates.length > 0) {
      const latest = controlledSelectedDates[controlledSelectedDates.length - 1];
      if (latest && isValidIsoDate(latest)) {
        setFocusedDate(latest);
      }
    }
  }, [controlledSelectedDate, controlledSelectedDates, controlledSelectedRange, mode]);

  // ── Active month & view mode state ───────────────────────────────────────
  const [internalActiveMonth, setInternalActiveMonth] = useState<YearMonth>(() => {
    if (initialMonth) return initialMonth;
    return isoDateToYearMonth(focusedDate);
  });

  const activeMonth = controlledActiveMonth ?? internalActiveMonth;
  const activeMonthKey = getMonthKey(activeMonth.year, activeMonth.month);

  const [internalViewMode, setInternalViewMode] = useState<CalendarViewMode>(initialViewMode);
  const viewMode = controlledViewMode ?? internalViewMode;
  const isWeekCollapsed = viewMode === 'week';

  // Anchor month window for horizontal FlatList paging (re-centers automatically if user jumps outside window).
  const [pagerAnchorMonth, setPagerAnchorMonth] = useState<YearMonth>(activeMonth);
  const monthPages = useMemo(
    () => buildMonthWindow(pagerAnchorMonth, pastMonthRange, futureMonthRange),
    [futureMonthRange, pagerAnchorMonth, pastMonthRange],
  );

  const activeMonthPageIndex = useMemo(() => {
    const idx = getMonthPageIndex(monthPages, activeMonth);
    return idx >= 0 ? idx : Math.min(pastMonthRange, monthPages.length - 1);
  }, [activeMonth, monthPages, pastMonthRange]);

  useEffect(() => {
    if (getMonthPageIndex(monthPages, activeMonth) === -1) {
      setPagerAnchorMonth(activeMonth);
    }
  }, [activeMonth, monthPages]);

  // ── Disabled check options ───────────────────────────────────────────────
  const disabledOptions = useMemo<CalendarDateDisabledOptions>(
    () => ({
      minDate,
      maxDate,
      disabledDates,
      disabledWeekdays,
      isDateDisabled: customIsDateDisabled,
    }),
    [customIsDateDisabled, disabledDates, disabledWeekdays, maxDate, minDate],
  );

  const isDayDisabled = useCallback(
    (date: IsoDateString): boolean => isDateDisabled(date, disabledOptions),
    [disabledOptions],
  );

  // ── Navigation helpers ───────────────────────────────────────────────────
  const commitActiveMonth = useCallback(
    (nextMonth: YearMonth) => {
      if (controlledActiveMonth === undefined) {
        setInternalActiveMonth(nextMonth);
      }
      onMonthChange?.(nextMonth);
    },
    [controlledActiveMonth, onMonthChange],
  );

  const goToMonth = useCallback(
    (target: YearMonth) => {
      if (!canNavigateToMonth(target, minDate, maxDate)) {
        return;
      }
      if (target.year === activeMonth.year && target.month === activeMonth.month) {
        return;
      }
      commitActiveMonth(target);
    },
    [activeMonth.month, activeMonth.year, commitActiveMonth, maxDate, minDate],
  );

  const canGoPreviousMonth = useMemo(
    () => canNavigateToMonth(addMonths(activeMonth, -1), minDate, maxDate),
    [activeMonth, maxDate, minDate],
  );

  const canGoNextMonth = useMemo(
    () => canNavigateToMonth(addMonths(activeMonth, 1), minDate, maxDate),
    [activeMonth, maxDate, minDate],
  );

  const canGoPreviousWeek = useMemo(() => {
    if (!minDate || !isValidIsoDate(minDate)) return true;
    return compareIsoDates(getWeekStartDate(focusedDate, weekStartsOn), minDate) > 0;
  }, [focusedDate, minDate, weekStartsOn]);

  const canGoNextWeek = useMemo(() => {
    if (!maxDate || !isValidIsoDate(maxDate)) return true;
    const weekEnd = addDays(getWeekStartDate(focusedDate, weekStartsOn), 6);
    return compareIsoDates(weekEnd, maxDate) < 0;
  }, [focusedDate, maxDate, weekStartsOn]);

  const goToPreviousMonth = useCallback(() => {
    goToMonth(addMonths(activeMonth, -1));
  }, [activeMonth, goToMonth]);

  const goToNextMonth = useCallback(() => {
    goToMonth(addMonths(activeMonth, 1));
  }, [activeMonth, goToMonth]);

  const goToPreviousWeek = useCallback(() => {
    const prevDate = addDays(focusedDate, -7);
    const clamped = clampIsoDate(prevDate, minDate, maxDate);
    setFocusedDate(clamped);
    const targetMonth = isoDateToYearMonth(clamped);
    if (targetMonth.year !== activeMonth.year || targetMonth.month !== activeMonth.month) {
      commitActiveMonth(targetMonth);
    }
  }, [activeMonth.month, activeMonth.year, commitActiveMonth, focusedDate, maxDate, minDate]);

  const goToNextWeek = useCallback(() => {
    const nextDate = addDays(focusedDate, 7);
    const clamped = clampIsoDate(nextDate, minDate, maxDate);
    setFocusedDate(clamped);
    const targetMonth = isoDateToYearMonth(clamped);
    if (targetMonth.year !== activeMonth.year || targetMonth.month !== activeMonth.month) {
      commitActiveMonth(targetMonth);
    }
  }, [activeMonth.month, activeMonth.year, commitActiveMonth, focusedDate, maxDate, minDate]);

  const goToToday = useCallback(() => {
    const targetDate = clampIsoDate(todayIso, minDate, maxDate);
    const targetMonth = isoDateToYearMonth(targetDate);
    setFocusedDate(targetDate);
    if (targetMonth.year !== activeMonth.year || targetMonth.month !== activeMonth.month) {
      commitActiveMonth(targetMonth);
    }
    if (mode === 'single' && !isDayDisabled(targetDate)) {
      if (controlledSelectedDate === undefined) {
        setInternalSelectedDate(targetDate);
      }
      onSelectDate?.(targetDate);
    }
  }, [
    activeMonth.month,
    activeMonth.year,
    commitActiveMonth,
    controlledSelectedDate,
    isDayDisabled,
    maxDate,
    minDate,
    mode,
    onSelectDate,
    todayIso,
  ]);

  const setViewMode = useCallback(
    (next: CalendarViewMode) => {
      if (controlledViewMode === undefined) {
        setInternalViewMode(next);
      }
      onViewModeChange?.(next);
    },
    [controlledViewMode, onViewModeChange],
  );

  const toggleViewMode = useCallback(() => {
    setViewMode(viewMode === 'month' ? 'week' : 'month');
  }, [setViewMode, viewMode]);

  // Keep latest selection inputs in a ref so `selectDate` retains a 100% stable
  // callback identity across day taps (preventing all 42 memoized `DayCell`s from
  // re-rendering when a single day is selected).
  const selectDateContextRef = useRef({
    activeMonth,
    allowDeselect,
    allowDisabledInRange,
    commitActiveMonth,
    controlledSelectedDate,
    controlledSelectedDates,
    controlledSelectedRange,
    disabledOptions,
    isDayDisabled,
    maxMultiSelections,
    mode,
    onDayPress,
    onSelectDate,
    onSelectDates,
    onSelectRange,
    selectedDate,
    selectedDates,
    selectedRange,
  });
  selectDateContextRef.current = {
    activeMonth,
    allowDeselect,
    allowDisabledInRange,
    commitActiveMonth,
    controlledSelectedDate,
    controlledSelectedDates,
    controlledSelectedRange,
    disabledOptions,
    isDayDisabled,
    maxMultiSelections,
    mode,
    onDayPress,
    onSelectDate,
    onSelectDates,
    onSelectRange,
    selectedDate,
    selectedDates,
    selectedRange,
  };

  // ── Date tap selection logic ─────────────────────────────────────────────
  const selectDate = useCallback((date: IsoDateString) => {
    const ctx = selectDateContextRef.current;
    if (!isValidIsoDate(date) || ctx.isDayDisabled(date)) {
      return;
    }

    setFocusedDate(date);
    const pressedMonth = isoDateToYearMonth(date);
    if (
      pressedMonth.year !== ctx.activeMonth.year ||
      pressedMonth.month !== ctx.activeMonth.month
    ) {
      ctx.commitActiveMonth(pressedMonth);
    }

    ctx.onDayPress?.(date);

    if (ctx.mode === 'readonly') {
      return;
    }

    if (ctx.mode === 'single') {
      const nextDate = applySingleSelection(ctx.selectedDate, date, ctx.allowDeselect);
      if (ctx.controlledSelectedDate === undefined) {
        setInternalSelectedDate(nextDate);
      }
      ctx.onSelectDate?.(nextDate);
      return;
    }

    if (ctx.mode === 'range') {
      const nextRange = applyRangeSelection(ctx.selectedRange, date, {
        ...ctx.disabledOptions,
        allowDisabledInRange: ctx.allowDisabledInRange,
      });
      if (ctx.controlledSelectedRange === undefined) {
        setInternalSelectedRange(nextRange);
      }
      ctx.onSelectRange?.(nextRange);
      return;
    }

    if (ctx.mode === 'multiple') {
      const nextDates = applyMultiSelection(ctx.selectedDates, date, ctx.maxMultiSelections);
      if (ctx.controlledSelectedDates === undefined) {
        setInternalSelectedDates(nextDates);
      }
      ctx.onSelectDates?.(nextDates);
    }
  }, []);

  const clearSelection = useCallback(() => {
    if (mode === 'single') {
      if (controlledSelectedDate === undefined) setInternalSelectedDate(null);
      onSelectDate?.(null);
    } else if (mode === 'range') {
      if (controlledSelectedRange === undefined) setInternalSelectedRange(EMPTY_RANGE);
      onSelectRange?.(EMPTY_RANGE);
    } else if (mode === 'multiple') {
      if (controlledSelectedDates === undefined) setInternalSelectedDates(EMPTY_DATES);
      onSelectDates?.(EMPTY_DATES);
    }
  }, [
    controlledSelectedDate,
    controlledSelectedDates,
    controlledSelectedRange,
    mode,
    onSelectDate,
    onSelectDates,
    onSelectRange,
  ]);

  // ── Race-safe async month-window event loader + offline handling ─────────
  const isOffline = useOptionalNetInfoOffline(explicitOffline);
  const monthCacheRef = useRef<Map<MonthKeyString, CachedMonthEntry<TEvent>>>(new Map());
  const activeScopeKeyRef = useRef<string | null>(cacheScopeKey);
  const requestSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const fetchEventsRef = useRef(fetchEvents);
  fetchEventsRef.current = fetchEvents;

  const [asyncEvents, setAsyncEvents] = useState<readonly TEvent[]>(() => staticEvents ?? []);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasCachedMonthData, setHasCachedMonthData] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const forceRefreshNextRef = useRef(false);

  const clearCache = useCallback(() => {
    monthCacheRef.current.clear();
    setHasCachedMonthData(false);
  }, []);

  useEffect(() => {
    // Immediately purge stale in-memory month caches whenever the backend/broker scope changes.
    if (activeScopeKeyRef.current !== cacheScopeKey) {
      activeScopeKeyRef.current = cacheScopeKey;
      monthCacheRef.current.clear();
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      requestSeqRef.current += 1;
      setAsyncEvents([]);
      setHasCachedMonthData(false);
      setError(null);
    }

    const loader = fetchEventsRef.current;
    if (!loader) {
      // Static events mode: cancel any stale async request and clear errors.
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      setIsLoading(false);
      setIsRefreshing(false);
      setError(null);
      setHasCachedMonthData(false);
      return;
    }

    const forceRefresh = forceRefreshNextRef.current;
    forceRefreshNextRef.current = false;

    const nowMs = getNowDate().getTime();
    const cachedEntry = monthCacheRef.current.get(activeMonthKey);
    const isFreshCache =
      cachedEntry !== undefined &&
      cachedEntry.events.length > 0 &&
      cacheTtlMs > 0 &&
      nowMs - cachedEntry.cachedAtMs < cacheTtlMs;

    if (cachedEntry !== undefined && cachedEntry.events.length > 0) {
      setAsyncEvents(cachedEntry.events);
      setHasCachedMonthData(true);
      if (!forceRefresh && isFreshCache) {
        setError(null);
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }
    } else {
      setHasCachedMonthData(false);
      setAsyncEvents([]);
    }

    if (isOffline) {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      setIsLoading(false);
      setIsRefreshing(false);
      setError(null);
      return;
    }

    // Cancel any in-flight request before issuing the new month fetch.
    activeAbortRef.current?.abort();
    const abortController = new AbortController();
    activeAbortRef.current = abortController;
    const requestSeq = ++requestSeqRef.current;
    const scopeAtStart = cacheScopeKey;

    if (cachedEntry !== undefined && cachedEntry.events.length > 0) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    const activeYear = activeMonth.year;
    const activeMonthNum = activeMonth.month;
    const activeTz = timezoneRef.current;
    const monthRange = getMonthUtcRange(activeYear, activeMonthNum, activeTz);

    loader({
      month: { year: activeYear, month: activeMonthNum },
      monthKey: activeMonthKey,
      fromDate: monthRange.fromDate,
      toDate: monthRange.toDate,
      fromMs: monthRange.fromMs,
      toMs: monthRange.toMs,
      signal: abortController.signal,
      forceRefresh,
    })
      .then((fetched) => {
        if (
          requestSeqRef.current !== requestSeq ||
          activeScopeKeyRef.current !== scopeAtStart ||
          abortController.signal.aborted
        ) {
          return;
        }
        const normalized = Array.isArray(fetched) ? fetched : [];
        // Never pin an empty backend payload in memory so newly ingested live
        // backend events are always discovered on revisit or focus.
        if (normalized.length > 0) {
          if (monthCacheRef.current.size >= MAX_CACHED_MONTHS) {
            const oldestKey = monthCacheRef.current.keys().next().value;
            if (oldestKey !== undefined) {
              monthCacheRef.current.delete(oldestKey);
            }
          }
          monthCacheRef.current.set(activeMonthKey, {
            events: normalized,
            cachedAtMs: getNowDate().getTime(),
          });
          setHasCachedMonthData(true);
        } else {
          monthCacheRef.current.delete(activeMonthKey);
          setHasCachedMonthData(false);
        }
        setAsyncEvents(normalized);
        setError(null);
      })
      .catch((err: unknown) => {
        if (
          requestSeqRef.current !== requestSeq ||
          activeScopeKeyRef.current !== scopeAtStart ||
          abortController.signal.aborted ||
          isAbortError(err)
        ) {
          return;
        }
        setError(formatCalendarErrorMessage(err));
      })
      .finally(() => {
        if (requestSeqRef.current === requestSeq) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      });

    return () => {
      abortController.abort();
    };
  }, [
    activeMonth.month,
    activeMonth.year,
    activeMonthKey,
    cacheScopeKey,
    cacheTtlMs,
    getNowDate,
    isOffline,
    reloadNonce,
    timezoneKey,
    Boolean(fetchEvents),
  ]);

  const retry = useCallback(() => {
    forceRefreshNextRef.current = true;
    setReloadNonce((n) => n + 1);
  }, []);

  const refresh = useCallback(() => {
    forceRefreshNextRef.current = true;
    setReloadNonce((n) => n + 1);
  }, []);

  // ── Derived grid, weekday labels, event maps & status ────────────────────
  const resolvedEvents = fetchEvents ? asyncEvents : (staticEvents ?? []);

  const { eventsByDate, dayMarkerByDate } = useMemo(
    () => groupCalendarEventsByDate(resolvedEvents, timezone, defaultEventColor),
    [defaultEventColor, resolvedEvents, timezone],
  );

  const selectedDayEvents = useMemo(
    () =>
      selectEventsForCurrentSelection(
        mode,
        focusedDate,
        selectedDate,
        selectedRange,
        selectedDates,
        eventsByDate,
      ),
    [eventsByDate, focusedDate, mode, selectedDate, selectedDates, selectedRange],
  );

  const selectedDateSet = useMemo<ReadonlySet<IsoDateString>>(
    () => new Set(selectedDates),
    [selectedDates],
  );

  const activeMonthMatrix = useMemo(
    () => buildMonthMatrix(activeMonth.year, activeMonth.month, { weekStartsOn, fixedSixRows }),
    [activeMonth.month, activeMonth.year, fixedSixRows, weekStartsOn],
  );

  const activeWeekDates = useMemo(
    () => getWeekDates(focusedDate, weekStartsOn, activeMonth),
    [activeMonth, focusedDate, weekStartsOn],
  );

  const activeWeekRowIndex = useMemo(
    () => findWeekRowIndexInMatrix(activeMonthMatrix, focusedDate),
    [activeMonthMatrix, focusedDate],
  );

  const activeMonthLabel = useMemo(
    () => formatMonthYearLabel(activeMonth.year, activeMonth.month, locale),
    [activeMonth.month, activeMonth.year, locale],
  );

  const weekdayLabels = useMemo(
    () => getWeekdayLabels(weekStartsOn, locale),
    [locale, weekStartsOn],
  );

  const status = useMemo<CalendarLoadStatus>(() => {
    if (isLoading && selectedDayEvents.length === 0) return 'loading';
    if (isOffline && !hasCachedMonthData && selectedDayEvents.length === 0 && Boolean(fetchEvents)) {
      return 'offline';
    }
    if (error && selectedDayEvents.length === 0) return 'error';
    if (selectedDayEvents.length === 0) return 'empty';
    return 'success';
  }, [error, fetchEvents, hasCachedMonthData, isLoading, isOffline, selectedDayEvents.length]);

  return {
    mode,
    todayIso,
    locale,
    timezone,
    weekStartsOn,
    fixedSixRows,
    activeMonth,
    activeMonthKey,
    activeMonthLabel,
    activeMonthMatrix,
    activeWeekDates,
    activeWeekRowIndex,
    weekdayLabels,
    monthPages,
    activeMonthPageIndex,
    viewMode,
    isWeekCollapsed,
    focusedDate,
    selectedDate,
    selectedRange,
    selectedDates,
    selectedDateSet,
    events: resolvedEvents,
    eventsByDate,
    dayMarkerByDate,
    selectedDayEvents,
    status,
    isLoading,
    isRefreshing,
    isOffline,
    hasCachedMonthData,
    error,
    canGoPreviousMonth,
    canGoNextMonth,
    canGoPreviousWeek,
    canGoNextWeek,
    selectDate,
    clearSelection,
    goToMonth,
    goToPreviousMonth,
    goToNextMonth,
    goToPreviousWeek,
    goToNextWeek,
    goToToday,
    setViewMode,
    toggleViewMode,
    retry,
    refresh,
    clearCache,
    isDayDisabled,
  };
}
