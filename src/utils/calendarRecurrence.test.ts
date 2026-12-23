// =============================================================================
// FILE: src/utils/calendarRecurrence.test.ts
//
// Unit tests for RFC 5545 recurrence parsing/expansion, DST wall-clock pinning,
// exDates exclusions, multi-day spanning events, and overlapping event layout.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import type { CalendarEventEntity } from '../types/calendar';
import {
  buildRRule,
  computeOverlappingEventColumns,
  expandRecurringEvent,
  getEventSpanDates,
  parseRRule,
} from './calendarRecurrence';

function makeEvent(overrides: Partial<CalendarEventEntity> = {}): CalendarEventEntity {
  return {
    id: 'ev-1',
    calendarId: 'cal-1',
    title: 'Daily Standup',
    isAllDay: false,
    startAt: '2026-03-07T14:00:00.000Z', // 09:00 EST (UTC-5) in America/New_York
    endAt: '2026-03-07T14:30:00.000Z',
    timezone: 'America/New_York',
    status: 'confirmed',
    reminders: [],
    version: 1,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

test('parseRRule and buildRRule handle DAILY, WEEKLY BYDAY, MONTHLY ordinals, COUNT, and UNTIL', () => {
  const weekly = parseRRule('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;COUNT=6;WKST=SU');
  assert.ok(weekly);
  assert.equal(weekly.freq, 'WEEKLY');
  assert.equal(weekly.interval, 2);
  assert.equal(weekly.count, 6);
  assert.equal(weekly.wkst, 0);
  assert.deepEqual(weekly.byDay, [{ dayOfWeek: 1 }, { dayOfWeek: 3 }, { dayOfWeek: 5 }]);

  const monthly = parseRRule('FREQ=MONTHLY;BYDAY=2TU,-1FR;UNTIL=20261231T235959Z');
  assert.ok(monthly);
  assert.equal(monthly.freq, 'MONTHLY');
  assert.deepEqual(monthly.byDay, [
    { dayOfWeek: 2, nth: 2 },
    { dayOfWeek: 5, nth: -1 },
  ]);
  assert.equal(monthly.untilDate, '2026-12-31');

  assert.equal(parseRRule('INVALID'), null);
  assert.equal(
    buildRRule({ freq: 'WEEKLY', interval: 2, byDay: [{ dayOfWeek: 1 }, { dayOfWeek: 5 }], count: 10 }),
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=10',
  );
});

test('expandRecurringEvent pins local wall-clock time across US spring-forward DST transition', () => {
  // 2026-03-08 is US spring-forward (EST UTC-5 -> EDT UTC-4)
  const standup = makeEvent({
    rrule: 'FREQ=DAILY;COUNT=4',
    startAt: '2026-03-07T14:00:00.000Z', // 09:00 EST
    endAt: '2026-03-07T14:30:00.000Z',
    timezone: 'America/New_York',
  });

  const occurrences = expandRecurringEvent(
    standup,
    '2026-03-01T00:00:00.000Z',
    '2026-03-31T23:59:59.999Z',
  );

  assert.equal(occurrences.length, 4);
  // Before DST (Mar 7): 09:00 EST = 14:00 UTC
  assert.equal(occurrences[0].startAt, '2026-03-07T14:00:00.000Z');
  // On & after DST (Mar 8, 9, 10): 09:00 EDT = 13:00 UTC!
  assert.equal(occurrences[1].startAt, '2026-03-08T13:00:00.000Z');
  assert.equal(occurrences[2].startAt, '2026-03-09T13:00:00.000Z');
  assert.equal(occurrences[3].startAt, '2026-03-10T13:00:00.000Z');
});

test('expandRecurringEvent supports WEEKLY BYDAY, MONTHLY nth-weekday, YEARLY leap-day, and exDates', () => {
  // WEEKLY Mon/Wed/Fri with exDate skipping Wednesday
  const mwf = makeEvent({
    id: 'mwf',
    isAllDay: true,
    startAt: '2026-04-06T00:00:00.000Z',
    endAt: '2026-04-06T23:59:59.999Z',
    startDate: '2026-04-06', // Monday
    endDate: '2026-04-06',
    timezone: 'UTC',
    rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=4',
    exDates: ['2026-04-08'], // Skip Wednesday Apr 8
  });

  const mwfInstances = expandRecurringEvent(
    mwf,
    '2026-04-01T00:00:00.000Z',
    '2026-04-30T23:59:59.999Z',
  );
  assert.deepEqual(
    mwfInstances.map((o) => o.startDate),
    ['2026-04-06', '2026-04-10', '2026-04-13'],
  );

  // MONTHLY 2nd Tuesday of each month (2TU)
  const monthly2Tu = makeEvent({
    id: 'm2tu',
    isAllDay: true,
    startAt: '2026-01-13T00:00:00.000Z',
    endAt: '2026-01-13T23:59:59.999Z',
    startDate: '2026-01-13',
    endDate: '2026-01-13',
    timezone: 'UTC',
    rrule: 'FREQ=MONTHLY;BYDAY=2TU;COUNT=3',
  });
  const monthlyInstances = expandRecurringEvent(
    monthly2Tu,
    '2026-01-01T00:00:00.000Z',
    '2026-06-01T00:00:00.000Z',
  );
  assert.deepEqual(
    monthlyInstances.map((o) => o.startDate),
    ['2026-01-13', '2026-02-10', '2026-03-10'],
  );

  // YEARLY on Feb 29 (only fires on leap years 2024, 2028)
  const leapAnniversary = makeEvent({
    id: 'leap',
    isAllDay: true,
    startAt: '2024-02-29T00:00:00.000Z',
    endAt: '2024-02-29T23:59:59.999Z',
    startDate: '2024-02-29',
    endDate: '2024-02-29',
    timezone: 'UTC',
    rrule: 'FREQ=YEARLY',
  });
  const leapInstances = expandRecurringEvent(
    leapAnniversary,
    '2024-01-01T00:00:00.000Z',
    '2029-12-31T23:59:59.999Z',
  );
  assert.deepEqual(
    leapInstances.map((o) => o.startDate),
    ['2024-02-29', '2028-02-29'],
  );
});

test('getEventSpanDates handles multi-day all-day events and timed events crossing midnight', () => {
  assert.deepEqual(
    getEventSpanDates({
      isAllDay: true,
      startAt: '2026-05-01T00:00:00.000Z',
      endAt: '2026-05-03T23:59:59.999Z',
      startDate: '2026-05-01',
      endDate: '2026-05-03',
    }),
    ['2026-05-01', '2026-05-02', '2026-05-03'],
  );

  assert.deepEqual(
    getEventSpanDates(
      {
        isAllDay: false,
        startAt: '2026-05-10T22:00:00.000Z',
        endAt: '2026-05-11T02:00:00.000Z',
      },
      'UTC',
    ),
    ['2026-05-10', '2026-05-11'],
  );
});

test('computeOverlappingEventColumns places concurrent timed events into side-by-side columns', () => {
  const layout = computeOverlappingEventColumns([
    { id: 'a', startAt: '2026-06-01T09:00:00.000Z', endAt: '2026-06-01T10:30:00.000Z' },
    { id: 'b', startAt: '2026-06-01T09:30:00.000Z', endAt: '2026-06-01T10:00:00.000Z' },
    { id: 'c', startAt: '2026-06-01T10:00:00.000Z', endAt: '2026-06-01T11:00:00.000Z' },
    { id: 'd', startAt: '2026-06-01T13:00:00.000Z', endAt: '2026-06-01T14:00:00.000Z' },
  ]);

  const byId = new Map(layout.map((item) => [item.event.id, item]));
  assert.equal(byId.get('a')?.totalColumns, 2);
  assert.equal(byId.get('a')?.columnIndex, 0);
  assert.equal(byId.get('b')?.columnIndex, 1);
  // 'c' starts at 10:00 when 'b' ends, so it reuses column 1 in the same 2-col cluster
  assert.equal(byId.get('c')?.columnIndex, 1);
  assert.equal(byId.get('c')?.totalColumns, 2);
  // 'd' is isolated in afternoon -> 1 full-width column
  assert.equal(byId.get('d')?.totalColumns, 1);
  assert.equal(byId.get('d')?.columnIndex, 0);
});
