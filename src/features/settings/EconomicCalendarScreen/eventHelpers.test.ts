import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Load the real helpers with native imports mocked, matching the sheet behavior harness.
function loadHelpers() {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/settings/EconomicCalendarScreen/eventHelpers.ts'),
    'utf8',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const modules: Record<string, unknown> = {
    '../../../ui/theme/glass': { GDark: { trading: { profit: '#4597FF' } } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
  };

  const exports: Record<string, any> = {};
  runInNewContext(compiled, {
    exports,
    require(name: string) {
      assert.ok(name in modules, `Unmocked import: ${name}`);
      return modules[name];
    },
  }, { filename: 'eventHelpers.ts' });

  return exports;
}

const helpers = loadHelpers();
const {
  COUNTRY_COLORS,
  formatCalendarUtcClock,
  formatHistoryReleaseDate,
  getCurrentWeekDays,
  getDayRelativeTag,
  getEventsForTab,
  getTabEventCounts,
  isPureHolidayEvent,
  parseAndDiff,
  resolveDefaultWeekDateKey,
  resolveEventMetricDiff,
  summarizeCalendarEvents,
  toDateKey,
} = helpers;

function makeEvent(overrides: Record<string, unknown>) {
  return {
    id: 'x',
    time: '13:30',
    currency: 'USD',
    country: 'United States',
    countryFlag: '',
    title: 'Test Event',
    impact: 'high',
    ...overrides,
  };
}

function utcKeyPlusDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return toDateKey(d);
}

test('parseAndDiff scales cross-unit values before subtracting', () => {
  assert.equal(parseAndDiff('1.2M', '950K').text, '+250.0K');
  assert.equal(parseAndDiff('950K', '1.2M').text, '-250.0K');
  assert.equal(parseAndDiff('2.5B', '2.1B').text, '+0.4B');
  assert.equal(parseAndDiff('210K', '200K').text, '+10.0K');
  assert.equal(parseAndDiff('900K', '1.1M').text, '-200.0K');
  assert.equal(parseAndDiff('1.5T', '1.2T').text, '+0.3T');
});

test('parseAndDiff keeps percent precision, arrows, and colors', () => {
  const beat = parseAndDiff('3.2%', '3.0%');
  assert.equal(beat.text, '+0.20%');
  assert.equal(beat.symbol, '▲');
  assert.equal(beat.color, '#4597FF');

  const miss = parseAndDiff('2.8%', '3.0%', '#00AA00');
  assert.equal(miss.text, '-0.20%');
  assert.equal(miss.symbol, '▼');
  assert.equal(miss.color, '#F87171');

  assert.equal(parseAndDiff('200K', '200K'), null);
  assert.equal(parseAndDiff('1.2M', '1200K'), null);
  assert.equal(parseAndDiff(undefined, '1.0%'), null);
  assert.equal(parseAndDiff('—', '1.0%'), null);
  assert.equal(parseAndDiff('abc', '1.0%'), null);
  assert.equal(parseAndDiff('2.5%', '100K'), null);
});

test('parseAndDiff ignores currency codes like RM and TRY when extracting scale suffixes', () => {
  assert.equal(parseAndDiff('RM 120', 'RM 100').text, '+20.0');
  assert.equal(parseAndDiff('RM 5.2B', 'RM 4.8B').text, '+0.4B');
  assert.equal(parseAndDiff('TRY 14.5', 'TRY 12.0').text, '+2.5');
  assert.equal(parseAndDiff('14.5 TRY', '12.0 TRY').text, '+2.5');
  assert.equal(parseAndDiff('BRL 3.5', 'BRL 3.0').text, '+0.5');
  assert.equal(parseAndDiff('150 KRW', '100 KRW').text, '+50.0');
});

test('COUNTRY_COLORS covers the expanded institutional country list', () => {
  const expected: Record<string, string> = {
    Global: 'GL',
    'Hong Kong': 'HK',
    Singapore: 'SG',
    Sweden: 'SE',
    Norway: 'NO',
    Mexico: 'MX',
    'South Africa': 'ZA',
    India: 'IN',
    'South Korea': 'KR',
    Brazil: 'BR',
    Turkey: 'TR',
    Spain: 'ES',
    Italy: 'IT',
  };
  for (const [country, abbr] of Object.entries(expected)) {
    assert.equal(COUNTRY_COLORS[country]?.abbr, abbr, country);
  }
});

test('summarizeCalendarEvents counts impacts and released events', () => {
  const summary = summarizeCalendarEvents([
    makeEvent({ impact: 'high', actual: '3.2%' }),
    makeEvent({ impact: 'high' }),
    makeEvent({ impact: 'medium', actual: '210K' }),
    makeEvent({ impact: 'low', actual: '—' }),
    makeEvent({ impact: 'holiday', isAllDay: true }),
  ]);
  assert.deepEqual({ ...summary }, { total: 5, high: 2, medium: 1, low: 1, holiday: 1, released: 2 });
  assert.deepEqual({ ...summarizeCalendarEvents([]) }, { total: 0, high: 0, medium: 0, low: 0, holiday: 0, released: 0 });
});

test('getTabEventCounts respects impact and currency filters', () => {
  const today = `${utcKeyPlusDays(0)}T13:30:00.000Z`;
  const tomorrow = `${utcKeyPlusDays(1)}T13:30:00.000Z`;
  const later = `${utcKeyPlusDays(3)}T13:30:00.000Z`;
  const events = [
    makeEvent({ id: 'a', date: today, currency: 'USD', impact: 'high' }),
    makeEvent({ id: 'b', date: today, currency: 'EUR', impact: 'low' }),
    makeEvent({ id: 'c', date: tomorrow, currency: 'USD', impact: 'medium' }),
    makeEvent({ id: 'd', date: later, currency: 'USD', impact: 'high' }),
  ];
  const all = new Set(['high', 'medium', 'low', 'holiday']);
  assert.deepEqual({ ...getTabEventCounts(events, all, 'All') }, { Today: 2, Tomorrow: 1, 'This Week': 4 });
  assert.deepEqual({ ...getTabEventCounts(events, new Set(['high']), 'All') }, { Today: 1, Tomorrow: 0, 'This Week': 2 });
  assert.deepEqual({ ...getTabEventCounts(events, all, 'USD') }, { Today: 1, Tomorrow: 1, 'This Week': 3 });
});

test('getDayRelativeTag and formatCalendarUtcClock format UTC day labels', () => {
  assert.equal(getDayRelativeTag(utcKeyPlusDays(0)), 'TODAY');
  assert.equal(getDayRelativeTag(utcKeyPlusDays(1)), 'TOMORROW');
  assert.equal(getDayRelativeTag(utcKeyPlusDays(2)), null);
  assert.equal(getDayRelativeTag(undefined), null);
  assert.equal(getDayRelativeTag(''), null);

  assert.equal(formatCalendarUtcClock(Date.UTC(2026, 0, 2, 3, 4)), '03:04 UTC');
  assert.equal(formatCalendarUtcClock(0), '00:00 UTC');
  assert.equal(formatCalendarUtcClock(null), null);
  assert.equal(formatCalendarUtcClock(Number.NaN), null);
});

test('getEventsForTab includes dateKey and sorts events within a day', () => {
  const today = utcKeyPlusDays(0);
  const events = [
    makeEvent({ id: 'late', date: `${today}T15:30:00.000Z`, time: '15:30' }),
    makeEvent({ id: 'early', date: `${today}T08:00:00.000Z`, time: '08:00' }),
  ];
  const sections = getEventsForTab('Today', events);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].dateKey, today);
  assert.equal(sections[0].dayOffset, 0);
  assert.deepEqual([...sections[0].events.map((event: any) => event.id)], ['early', 'late']);
  assert.equal(getEventsForTab('Tomorrow', events).length, 0);

  const week = getEventsForTab('This Week', events);
  assert.equal(week[0].dateKey, today);
});

test('getCurrentWeekDays returns all 7 Mon-Sun UTC days with today flagged', () => {
  const wedDays = getCurrentWeekDays(new Date(Date.UTC(2026, 11, 16, 12, 0)));
  assert.equal(wedDays.length, 7);
  assert.deepEqual(
    Array.from(wedDays, (d: any) => `${d.weekday}:${d.dayNum}:${d.dateKey}`),
    [
      'MON:14:2026-12-14',
      'TUE:15:2026-12-15',
      'WED:16:2026-12-16',
      'THU:17:2026-12-17',
      'FRI:18:2026-12-18',
      'SAT:19:2026-12-19',
      'SUN:20:2026-12-20',
    ],
  );
  assert.deepEqual(Array.from(wedDays, (d: any) => d.isToday), [false, false, true, false, false, false, false]);

  // On Sunday, the week still runs Monday through Sunday with Sunday marked today.
  const sunDays = getCurrentWeekDays(new Date(Date.UTC(2026, 11, 20, 12, 0)));
  assert.equal(sunDays[0].dateKey, '2026-12-14');
  assert.equal(sunDays[6].dateKey, '2026-12-20');
  assert.equal(sunDays[6].isToday, true);

  // On a weekend with Mon-Fri events, default week anchor falls back to Friday (not empty Sat/Sun).
  const activeWeekdayDates = new Set(['2026-12-14', '2026-12-16', '2026-12-18']);
  assert.equal(
    resolveDefaultWeekDateKey(sunDays, activeWeekdayDates, '2026-12-19'),
    '2026-12-18',
  );
  assert.equal(
    resolveDefaultWeekDateKey(sunDays, activeWeekdayDates, '2026-12-20'),
    '2026-12-18',
  );
  // On Tuesday with no Tuesday events, anchor advances to Wednesday (first upcoming active day).
  assert.equal(
    resolveDefaultWeekDateKey(sunDays, activeWeekdayDates, '2026-12-15'),
    '2026-12-16',
  );
  // When today itself has events, keep today selected.
  assert.equal(
    resolveDefaultWeekDateKey(sunDays, activeWeekdayDates, '2026-12-16'),
    '2026-12-16',
  );
});

test('resolveEventMetricDiff honors backend surprise direction for forecast', () => {
  const higher = resolveEventMetricDiff(
    makeEvent({ actual: '3.2%', forecast: '3.0%', surpriseDirection: 'higher' }),
    'forecast',
    '#00AA00',
    '#FF0000',
  );
  assert.equal(higher.text, '+0.20%');
  assert.equal(higher.symbol, '▲');
  assert.equal(higher.color, '#00AA00');

  const lower = resolveEventMetricDiff(
    makeEvent({ actual: '2.8%', forecast: '3.0%', surpriseDirection: 'lower' }),
    'forecast',
    '#00AA00',
    '#FF0000',
  );
  assert.equal(lower.text, '-0.20%');
  assert.equal(lower.symbol, '▼');
  assert.equal(lower.color, '#FF0000');

  // The backend verdict wins even when the formatted figures point elsewhere.
  const forcedHigher = resolveEventMetricDiff(
    makeEvent({ actual: '2.8%', forecast: '3.0%', surpriseDirection: 'higher' }),
    'forecast',
    '#00AA00',
    '#FF0000',
  );
  assert.equal(forcedHigher.text, '+0.20%');
  assert.equal(forcedHigher.symbol, '▲');
  assert.equal(forcedHigher.color, '#00AA00');
});

test('resolveEventMetricDiff reads equal surprise as Inline', () => {
  assert.deepEqual(
    { ...resolveEventMetricDiff(makeEvent({ actual: '3.0%', forecast: '3.0%', surpriseDirection: 'equal' }), 'forecast') },
    { text: 'Inline', color: '#64748B', symbol: '=' },
  );
  assert.deepEqual(
    { ...resolveEventMetricDiff(makeEvent({ actual: '3.2%', forecast: '3.0%', surpriseDirection: 'equal' }), 'forecast') },
    { text: 'Inline', color: '#64748B', symbol: '=' },
  );
  assert.deepEqual(
    { ...resolveEventMetricDiff(makeEvent({ actualNum: 4.5, forecastNum: 4.5 }), 'forecast') },
    { text: 'Inline', color: '#64748B', symbol: '=' },
  );
});

test('resolveEventMetricDiff falls back to numeric actual and forecast', () => {
  const higher = resolveEventMetricDiff(
    makeEvent({ actualNum: 3.2, forecastNum: 3.0, surpriseDirection: 'higher' }),
    'forecast',
    '#00AA00',
    '#FF0000',
  );
  assert.equal(higher.text, '+0.20');
  assert.equal(higher.symbol, '▲');
  assert.equal(higher.color, '#00AA00');

  const lower = resolveEventMetricDiff(makeEvent({ actualNum: 2.8, forecastNum: 3.0 }), 'forecast');
  assert.equal(lower.text, '-0.20');
  assert.equal(lower.symbol, '▼');
  assert.equal(lower.color, '#F87171');

  const scaled = resolveEventMetricDiff(
    makeEvent({ actualNum: 1200000, forecastNum: 950000 }),
    'forecast',
  );
  assert.equal(scaled.text, '+250.0K');
  assert.equal(scaled.symbol, '▲');
});

test('resolveEventMetricDiff delegates previous and plain forecasts to parseAndDiff', () => {
  const previous = resolveEventMetricDiff(
    makeEvent({ actual: '3.2%', forecast: '9.9%', previous: '3.0%', surpriseDirection: 'lower' }),
    'previous',
    '#00AA00',
    '#FF0000',
  );
  assert.equal(previous.text, '+0.20%');
  assert.equal(previous.symbol, '▲');
  assert.equal(previous.color, '#00AA00');

  const plain = resolveEventMetricDiff(
    makeEvent({ actual: '2.8%', forecast: '3.0%' }),
    'forecast',
    '#00AA00',
    '#FF0000',
  );
  assert.equal(plain.text, '-0.20%');
  assert.equal(plain.symbol, '▼');
  assert.equal(plain.color, '#FF0000');

  assert.equal(resolveEventMetricDiff(makeEvent({ actual: '3.0%', forecast: '3.0%' }), 'forecast'), null);
  assert.equal(resolveEventMetricDiff(makeEvent({}), 'previous'), null);
});

test('formatHistoryReleaseDate formats compact UTC release dates', () => {
  assert.equal(formatHistoryReleaseDate(makeEvent({ date: '2026-12-02T13:30:00.000Z' })), 'Dec 02, 2026');
  assert.equal(formatHistoryReleaseDate(makeEvent({ date: '2026-12-02' })), 'Dec 02, 2026');
  assert.equal(formatHistoryReleaseDate(makeEvent({ eventTimeMs: Date.UTC(2026, 0, 5, 9, 15) })), 'Jan 05, 2026');
  assert.equal(
    formatHistoryReleaseDate(makeEvent({ date: 'not-a-real-date', eventTimeMs: Date.UTC(2025, 10, 30) })),
    'Nov 30, 2025',
  );
  assert.equal(formatHistoryReleaseDate(makeEvent({ date: '2026-12-02T99:99:99Z' })), '2026-12-02');
  assert.equal(formatHistoryReleaseDate(makeEvent({})), '');
});

test('isPureHolidayEvent keeps figured all-day releases expandable', () => {
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'holiday', isAllDay: true })), true);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'holiday', isAllDay: true, actual: '—' })), true);

  const fomc = makeEvent({
    impact: 'high',
    isAllDay: true,
    title: 'FOMC Press Release',
    time: '',
    forecast: '4.50%',
    backendId: 42,
    source: 'FRED',
    period: 'Dec',
  });
  assert.equal(isPureHolidayEvent(fomc), false);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'high', isAllDay: true, forecast: '4.50%' })), false);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'low', isAllDay: true })), false);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'holiday', isAllDay: true, forecast: '1.0%' })), false);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'holiday', isAllDay: true, backendId: 7 })), true);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'holiday', isAllDay: true, actualNum: 1.5 })), false);
  assert.equal(isPureHolidayEvent(makeEvent({ impact: 'high', actual: '3.2%' })), false);
});

test('subComponents expose the institutional signal bars and country fallback', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/settings/EconomicCalendarScreen/subComponents.tsx'),
    'utf8',
  );
  assert.match(source, /export (?:function ImpactSignalBars|const ImpactSignalBars = memo\(function ImpactSignalBars)/);
  assert.match(source, /\[5, 8, 11\]/);
  assert.match(source, /#EF4444/);
  assert.match(source, /#F59E0B/);
  assert.match(source, /#10B981/);
  assert.match(source, /#8B5CF6/);
  assert.match(source, /width: 26/);
  assert.match(source, /height: 18/);
});
