// =============================================================================
// FILE: src/features/calendar/calendarEventMapper.ts
//
// Pure domain adapter converting live backend `EconomicEvent` payloads from
// `src/api/economicCalendar.ts` into normalized `CalendarEvent` items for the
// reusable `<Calendar />` component. Zero hardcoded or synthetic event data —
// every rendered field comes strictly from the backend response.
// =============================================================================

import type {
  EconomicEvent,
  ImpactLevel,
  SurpriseDirection,
} from '../../api/economicCalendar';
import type { CalendarEvent } from '../../hooks/useCalendar';
import {
  diffCalendarDays,
  isValidIsoDate,
  type CalendarDateRange,
  type CalendarSelectionMode,
  type IsoDateString,
} from '../../utils/calendarDate';

/** Visual palette mapping backend `impact` classifications to indicator colors. */
export const ECONOMIC_IMPACT_COLORS: Readonly<Record<ImpactLevel, string>> = {
  high: '#EF4444',
  medium: '#F59E0B',
  low: '#10B981',
  holiday: '#8B5CF6',
};

export interface TradingCalendarEvent extends CalendarEvent {
  readonly backendId?: number;
  readonly impact: ImpactLevel;
  readonly currency: string;
  readonly country: string;
  readonly period?: string;
  readonly source?: string;
  readonly actual?: string;
  readonly forecast?: string;
  readonly previous?: string;
  readonly actualNum?: number | null;
  readonly forecastNum?: number | null;
  readonly previousNum?: number | null;
  readonly surpriseDirection?: SurpriseDirection | null;
}

function formatMetricSummary(event: EconomicEvent): string {
  const parts: string[] = [];
  if (event.country) {
    parts.push(event.country);
  }
  if (event.period) {
    parts.push(event.period);
  }
  if (event.actual && event.actual !== '—') {
    parts.push(`Actual ${event.actual}`);
  }
  if (event.forecast && event.forecast !== '—') {
    parts.push(`Forecast ${event.forecast}`);
  }
  if (event.previous && event.previous !== '—') {
    parts.push(`Previous ${event.previous}`);
  }
  return parts.join(' · ');
}

/** Converts a live backend `EconomicEvent` into a `TradingCalendarEvent` with zero invented fields. */
export function mapEconomicEventToCalendarEvent(event: EconomicEvent): TradingCalendarEvent {
  const rawDatePrefix = typeof event.date === 'string' ? event.date.trim().slice(0, 10) : undefined;
  const isoDate = rawDatePrefix && isValidIsoDate(rawDatePrefix) ? rawDatePrefix : undefined;
  const hasTimestamp =
    typeof event.eventTimeMs === 'number' && Number.isFinite(event.eventTimeMs);

  return {
    id: event.id,
    backendId: event.backendId,
    title: event.title,
    startTimestampMs: hasTimestamp ? event.eventTimeMs : undefined,
    date: isoDate,
    isAllDay: Boolean(event.isAllDay),
    color: ECONOMIC_IMPACT_COLORS[event.impact] ?? '#347DFF',
    badge: event.currency || undefined,
    subtitle: formatMetricSummary(event) || undefined,
    category: event.impact,
    impact: event.impact,
    currency: event.currency,
    country: event.country,
    period: event.period,
    source: event.source,
    actual: event.actual,
    forecast: event.forecast,
    previous: event.previous,
    actualNum: event.actualNum,
    forecastNum: event.forecastNum,
    previousNum: event.previousNum,
    surpriseDirection: event.surpriseDirection,
  };
}

/** Maps a live backend list of `EconomicEvent`s into normalized `TradingCalendarEvent`s. */
export function mapEconomicEventsToCalendarEvents(
  events: readonly EconomicEvent[],
): readonly TradingCalendarEvent[] {
  return events.map(mapEconomicEventToCalendarEvent);
}

/** Formats a concise summary banner for the active selection mode. */
export function formatSelectionSummary(
  mode: CalendarSelectionMode,
  selectedDate: IsoDateString | null,
  selectedRange: CalendarDateRange,
  selectedDates: readonly IsoDateString[],
): string {
  if (mode === 'range') {
    if (!selectedRange.startDate) {
      return 'Tap a start date and end date to select a range';
    }
    if (!selectedRange.endDate) {
      return `Start: ${selectedRange.startDate} — tap an end date`;
    }
    const totalDays = diffCalendarDays(selectedRange.startDate, selectedRange.endDate) + 1;
    const dayWord = totalDays === 1 ? 'day' : 'days';
    return `${selectedRange.startDate} to ${selectedRange.endDate} (${totalDays} ${dayWord})`;
  }

  if (mode === 'multiple') {
    if (selectedDates.length === 0) {
      return 'Tap dates to filter multiple days';
    }
    if (selectedDates.length <= 3) {
      return `${selectedDates.length} selected: ${selectedDates.join(', ')}`;
    }
    return `${selectedDates.length} dates selected (${selectedDates[0]} … ${selectedDates[selectedDates.length - 1]})`;
  }

  if (mode === 'readonly') {
    return selectedDate ? `Inspecting events for ${selectedDate}` : 'Read-only event schedule';
  }

  return selectedDate ? `Selected date: ${selectedDate}` : 'No date selected';
}
