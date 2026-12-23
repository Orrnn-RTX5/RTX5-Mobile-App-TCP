// =============================================================================
// FILE: src/features/calendar/calendarEventMapper.test.ts
//
// Unit & backend-only data contract tests for `calendarEventMapper.ts` and
// `TradingCalendarScreen.tsx`:
//   - Verifies every rendered event field comes strictly from backend payloads
//   - Verifies missing optional backend fields stay undefined (never fabricated)
//   - Locks down 100% live-backend wiring (zero mock/hardcoded data, live
//     `fetchEconomicCalendarData` + `fetchEconomicEventHistory`, and automatic
//     broker-switch cache invalidation via `cacheScopeKey`)
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import type { EconomicEvent } from '../../api/economicCalendar';
import {
  ECONOMIC_IMPACT_COLORS,
  formatSelectionSummary,
  mapEconomicEventToCalendarEvent,
} from './calendarEventMapper';

test('mapEconomicEventToCalendarEvent preserves all backend fields without inventing values', () => {
  const raw: EconomicEvent = {
    id: 'ec-USD-1776169800000-CPI',
    backendId: 4021,
    time: '12:30',
    currency: 'USD',
    country: 'United States',
    countryFlag: '',
    title: 'Core CPI m/m',
    impact: 'high',
    period: 'Mar',
    source: 'BLS',
    actual: '0.4%',
    forecast: '0.3%',
    previous: '0.3%',
    actualNum: 0.4,
    forecastNum: 0.3,
    previousNum: 0.3,
    surpriseDirection: 'higher',
    date: '2026-04-14T12:30:00Z',
    eventTimeMs: Date.UTC(2026, 3, 14, 12, 30, 0),
  };

  const mapped = mapEconomicEventToCalendarEvent(raw);
  assert.equal(mapped.id, raw.id);
  assert.equal(mapped.backendId, 4021);
  assert.equal(mapped.date, '2026-04-14');
  assert.equal(mapped.startTimestampMs, raw.eventTimeMs);
  assert.equal(mapped.isAllDay, false);
  assert.equal(mapped.color, ECONOMIC_IMPACT_COLORS.high);
  assert.equal(mapped.badge, 'USD');
  assert.equal(mapped.period, 'Mar');
  assert.equal(mapped.source, 'BLS');
  assert.equal(mapped.surpriseDirection, 'higher');
  assert.equal(
    mapped.subtitle,
    'United States · Mar · Actual 0.4% · Forecast 0.3% · Previous 0.3%',
  );
});

test('mapEconomicEventToCalendarEvent leaves absent backend currency and metrics undefined', () => {
  const holiday: EconomicEvent = {
    id: 'ec-JP-holiday',
    time: '',
    currency: '',
    country: 'Japan',
    countryFlag: '',
    title: 'Showa Day Bank Holiday',
    impact: 'holiday',
    isAllDay: true,
    date: '2026-04-29',
  };

  const mapped = mapEconomicEventToCalendarEvent(holiday);
  assert.equal(mapped.isAllDay, true);
  assert.equal(mapped.color, ECONOMIC_IMPACT_COLORS.holiday);
  assert.equal(mapped.badge, undefined, 'Must not fabricate a badge when backend sends no currency');
  assert.equal(mapped.actual, undefined);
  assert.equal(mapped.forecast, undefined);
  assert.equal(mapped.previous, undefined);
  assert.equal(mapped.subtitle, 'Japan');
});

test('formatSelectionSummary formats single, range, multi-date, and readonly summaries clearly', () => {
  assert.equal(
    formatSelectionSummary('single', '2026-05-10', { startDate: null, endDate: null }, []),
    'Selected date: 2026-05-10',
  );
  assert.equal(
    formatSelectionSummary('range', null, { startDate: '2026-05-10', endDate: '2026-05-14' }, []),
    '2026-05-10 to 2026-05-14 (5 days)',
  );
  assert.equal(
    formatSelectionSummary('range', null, { startDate: '2026-05-10', endDate: null }, []),
    'Start: 2026-05-10 — tap an end date',
  );
  assert.equal(
    formatSelectionSummary('multiple', null, { startDate: null, endDate: null }, [
      '2026-05-10',
      '2026-05-12',
    ]),
    '2 selected: 2026-05-10, 2026-05-12',
  );
  assert.equal(
    formatSelectionSummary('readonly', '2026-05-10', { startDate: null, endDate: null }, []),
    'Inspecting events for 2026-05-10',
  );
});

test('TradingCalendarScreen strictly sources all calendar events and history from live backend APIs with zero hardcoded data', () => {
  const screenSource = readFileSync(
    resolve(process.cwd(), 'src/features/calendar/TradingCalendarScreen.tsx'),
    'utf8',
  );

  // Wired to live backend calendar & event history endpoints
  assert.match(screenSource, /fetchEconomicCalendarData\(/);
  assert.match(screenSource, /fetchEconomicEventHistory\(/);
  assert.match(screenSource, /resolveActiveCalendarEndpointContext\(/);

  // Subscribes to all 3 broker context channels and passes `cacheScopeKey` to `<Calendar />`
  assert.match(screenSource, /subscribeActiveBrokerSession\(/);
  assert.match(screenSource, /subscribePublicBrokerContext\(/);
  assert.match(screenSource, /subscribeTcpBrokerSwitch\(/);
  assert.match(screenSource, /cacheScopeKey=\{calendarScopeKey\}/);

  // Always loads backend events and shows agenda across ALL modes (never disabled on range/multi tabs)
  assert.match(screenSource, /fetchEvents=\{fetchMonthEconomicEvents\}/);
  assert.match(screenSource, /\bshowAgenda\b/);
  assert.doesNotMatch(screenSource, /fetchEvents=\{activeTab ===/);

  // Zero hardcoded URLs, mock imports, or artificial range caps
  assert.doesNotMatch(screenSource, /https?:\/\//);
  assert.doesNotMatch(screenSource, /dev\/mock|mockEvents|sampleEvents|dummyEvents/i);
  assert.doesNotMatch(screenSource, /maxMultiSelections=\{7\}|addDays\(todayUtc,\s*-365\)/);
});
