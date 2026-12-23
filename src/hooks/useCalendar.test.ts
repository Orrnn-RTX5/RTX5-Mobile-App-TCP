// =============================================================================
// FILE: src/hooks/useCalendar.test.ts
//
// Pure Node (`node:test`) unit & behavioral tests for `useCalendar`:
//   - Pure helpers: event grouping, deduplication, chronological sorting,
//     primitive dot markers, selection event extraction, month bound checks
//   - Interactive hook execution: single/range/multiple/readonly selection,
//     month & week navigation, min/max clamping, viewMode collapse
//   - Async race-condition protection: rapid month switching aborts stale
//     requests via `AbortSignal` and ignores out-of-order delayed responses
//   - Loading, empty, error + retry recovery, and offline + cached fallback
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import * as calendarDateModule from '../utils/calendarDate';
import {
  canNavigateToMonth,
  findWeekRowIndexInMatrix,
  groupCalendarEventsByDate,
  resolveCalendarEventDate,
  selectEventsForCurrentSelection,
  type CalendarEvent,
  type CalendarFetchWindow,
  type UseCalendarOptions,
  type UseCalendarReturn,
} from './useCalendar';

// =============================================================================
// 1. Minimal deterministic React hooks runtime for testing real `useCalendar`
// =============================================================================

interface HookHarness<TResult> {
  readonly current: () => TResult;
  readonly rerender: (nextOptions?: UseCalendarOptions<CalendarEvent>) => void;
  readonly unmount: () => void;
}

function createCalendarHookHarness(
  initialOptions: UseCalendarOptions<CalendarEvent>,
): HookHarness<UseCalendarReturn<CalendarEvent>> {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps: readonly unknown[] | undefined; value: unknown }> = [];
  const effects: Array<{
    deps: readonly unknown[] | undefined;
    cleanup: (() => void) | void;
    pending: (() => (() => void) | void) | null;
  }> = [];

  let hookCursor = 0;
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;
  let mounted = true;
  let latestOptions = initialOptions;
  let latestResult: UseCalendarReturn<CalendarEvent>;
  let rendering = false;
  let needsRerender = false;

  const depsChanged = (
    prev: readonly unknown[] | undefined,
    next: readonly unknown[] | undefined,
  ): boolean => {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const mockReact = {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const idx = stateIdx++;
      hookCursor += 1;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        if (!mounted) return;
        const prevVal = states[idx] as T;
        const nextVal = typeof next === 'function' ? (next as (prev: T) => T)(prevVal) : next;
        if (Object.is(prevVal, nextVal)) return;
        states[idx] = nextVal;
        if (rendering) {
          needsRerender = true;
        } else {
          renderPass();
        }
      };
      return [states[idx] as T, setState];
    },
    useRef<T>(initial: T): { current: T } {
      const idx = refIdx++;
      hookCursor += 1;
      if (!refs[idx]) {
        refs[idx] = { current: initial };
      }
      return refs[idx] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
      const idx = memoIdx++;
      hookCursor += 1;
      const existing = memos[idx];
      if (!existing || depsChanged(existing.deps, deps)) {
        const value = factory();
        memos[idx] = { deps, value };
        return value;
      }
      return existing.value as T;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]): T {
      return mockReact.useMemo(() => fn, deps);
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]): void {
      const idx = effectIdx++;
      hookCursor += 1;
      const existing = effects[idx];
      if (!existing) {
        effects[idx] = { deps, cleanup: undefined, pending: fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.deps = deps;
        existing.pending = fn;
      }
    },
  };

  const sourcePath = resolve(process.cwd(), 'src/hooks/useCalendar.ts');
  const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const exportsObj: Record<string, unknown> = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    module: { exports: exportsObj },
    require: (id: string) => {
      if (id === 'react') return mockReact;
      if (id === '../utils/calendarDate') return calendarDateModule;
      if (id === '@react-native-community/netinfo') {
        throw new Error('netinfo unavailable in pure node test');
      }
      throw new Error(`Unexpected import in useCalendar.test.ts: ${id}`);
    },
    AbortController,
    Date,
    Error,
    Map,
    Math,
    Number,
    Object,
    Promise,
    Set,
    String,
    Array,
    console,
  });

  const useCalendarImpl = exportsObj.useCalendar as (
    opts: UseCalendarOptions<CalendarEvent>,
  ) => UseCalendarReturn<CalendarEvent>;

  function flushEffects() {
    for (let i = 0; i < effects.length; i += 1) {
      const eff = effects[i];
      if (eff && eff.pending) {
        const run = eff.pending;
        eff.pending = null;
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
        eff.cleanup = run();
      }
    }
  }

  function renderPass() {
    let guard = 0;
    do {
      needsRerender = false;
      rendering = true;
      hookCursor = 0;
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      effectIdx = 0;
      latestResult = useCalendarImpl(latestOptions);
      rendering = false;
      flushEffects();
      guard += 1;
    } while (needsRerender && guard < 20);
  }

  renderPass();

  return {
    current: () => latestResult,
    rerender(nextOptions) {
      if (nextOptions) {
        latestOptions = nextOptions;
      }
      renderPass();
    },
    unmount() {
      mounted = false;
      for (let i = 0; i < effects.length; i += 1) {
        if (typeof effects[i]?.cleanup === 'function') {
          effects[i].cleanup?.();
          effects[i].cleanup = undefined;
        }
      }
    },
  };
}

const flushMicrotasks = async (rounds = 6) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

// =============================================================================
// 2. Pure Helper Tests
// =============================================================================

test('resolveCalendarEventDate prefers explicit ISO date and converts UTC timestamps explicitly by timezone', () => {
  assert.equal(
    resolveCalendarEventDate({ id: '1', title: 'Holiday', date: '2026-07-04' }, 'utc'),
    '2026-07-04',
  );

  // 2026-05-10T22:00:00Z is May 10 in UTC, but May 11 in UTC+5:30 broker time!
  const lateUtcMs = Date.UTC(2026, 4, 10, 22, 0, 0);
  assert.equal(
    resolveCalendarEventDate({ id: '2', title: 'NFP', startTimestampMs: lateUtcMs }, 'utc'),
    '2026-05-10',
  );
  assert.equal(
    resolveCalendarEventDate(
      { id: '2', title: 'NFP', startTimestampMs: lateUtcMs },
      { offsetSeconds: 19800 },
    ),
    '2026-05-11',
  );
});

test('groupCalendarEventsByDate deduplicates IDs, sorts all-day then chronologically, and extracts primitive dot colors', () => {
  const events: CalendarEvent[] = [
    {
      id: 'ev-late',
      title: 'FOMC Rate Decision',
      startTimestampMs: Date.UTC(2026, 2, 18, 18, 0, 0),
      color: '#EF4444',
    },
    {
      id: 'ev-late', // duplicate ID must be ignored
      title: 'Duplicate FOMC',
      startTimestampMs: Date.UTC(2026, 2, 18, 19, 0, 0),
      color: '#10B981',
    },
    {
      id: 'ev-early',
      title: 'CPI Release',
      startTimestampMs: Date.UTC(2026, 2, 18, 12, 30, 0),
      color: '#F59E0B',
    },
    {
      id: 'ev-allday',
      title: 'Bank Holiday',
      date: '2026-03-18',
      isAllDay: true,
      color: '#8B5CF6',
    },
    {
      id: 'ev-fourth',
      title: 'Treasury Auction',
      startTimestampMs: Date.UTC(2026, 2, 18, 17, 0, 0),
      color: '#10B981',
    },
  ];

  const { eventsByDate, dayMarkerByDate } = groupCalendarEventsByDate(events, 'utc', '#347DFF');
  const march18 = eventsByDate.get('2026-03-18') ?? [];
  assert.deepEqual(
    march18.map((e) => e.id),
    ['ev-allday', 'ev-early', 'ev-fourth', 'ev-late'],
  );

  const marker = dayMarkerByDate.get('2026-03-18');
  assert.deepEqual(marker, {
    count: 4,
    dotColor1: '#8B5CF6',
    dotColor2: '#F59E0B',
    dotColor3: '#10B981',
  });
});

test('selectEventsForCurrentSelection collects single, full range, and multi-date events accurately', () => {
  const { eventsByDate } = groupCalendarEventsByDate(
    [
      { id: 'd1', title: 'Day 1', date: '2026-06-10' },
      { id: 'd2', title: 'Day 2', date: '2026-06-11' },
      { id: 'd3', title: 'Day 3', date: '2026-06-12' },
    ],
    'utc',
    '#347DFF',
  );

  assert.deepEqual(
    selectEventsForCurrentSelection(
      'single',
      '2026-06-10',
      '2026-06-11',
      { startDate: null, endDate: null },
      [],
      eventsByDate,
    ).map((e) => e.id),
    ['d2'],
  );

  assert.deepEqual(
    selectEventsForCurrentSelection(
      'range',
      '2026-06-10',
      null,
      { startDate: '2026-06-10', endDate: '2026-06-12' },
      [],
      eventsByDate,
    ).map((e) => e.id),
    ['d1', 'd2', 'd3'],
  );

  assert.deepEqual(
    selectEventsForCurrentSelection(
      'multiple',
      '2026-06-10',
      null,
      { startDate: null, endDate: null },
      ['2026-06-10', '2026-06-12'],
      eventsByDate,
    ).map((e) => e.id),
    ['d1', 'd3'],
  );
});

test('canNavigateToMonth and findWeekRowIndexInMatrix respect bounds and locate target weeks', () => {
  assert.equal(canNavigateToMonth({ year: 2026, month: 3 }, '2026-04-01', '2026-06-30'), false);
  assert.equal(canNavigateToMonth({ year: 2026, month: 4 }, '2026-04-01', '2026-06-30'), true);
  assert.equal(canNavigateToMonth({ year: 2026, month: 7 }, '2026-04-01', '2026-06-30'), false);

  const feb2026 = calendarDateModule.buildMonthMatrix(2026, 2, { weekStartsOn: 0, fixedSixRows: true });
  assert.equal(findWeekRowIndexInMatrix(feb2026, '2026-02-01'), 0);
  assert.equal(findWeekRowIndexInMatrix(feb2026, '2026-02-15'), 2);
  assert.equal(findWeekRowIndexInMatrix(feb2026, '2026-02-28'), 3);
});

// =============================================================================
// 3. Interactive Hook Tests (Selection, Navigation, Race Conditions, Offline)
// =============================================================================

test('useCalendar handles single, range, and multiple selection modes and enforces min/max/disabled bounds', () => {
  const fixedNow = () => new Date(Date.UTC(2026, 1, 15, 12, 0, 0));

  // Single mode with min/max and disabled date
  const single = createCalendarHookHarness({
    mode: 'single',
    timezone: 'utc',
    now: fixedNow,
    minDate: '2026-02-10',
    maxDate: '2026-02-20',
    disabledDates: new Set(['2026-02-16']),
  });

  assert.equal(single.current().selectedDate, '2026-02-15');
  assert.equal(single.current().canGoPreviousMonth, false);
  assert.equal(single.current().canGoNextMonth, false);

  // Disabled and out-of-bounds taps must be ignored
  single.current().selectDate('2026-02-16');
  single.current().selectDate('2026-02-05');
  single.current().selectDate('2026-02-25');
  assert.equal(single.current().selectedDate, '2026-02-15');

  // Valid tap updates selected date
  single.current().selectDate('2026-02-18');
  assert.equal(single.current().selectedDate, '2026-02-18');
  single.unmount();

  // Range mode with reverse tap swap and blocked date rejection
  const range = createCalendarHookHarness({
    mode: 'range',
    timezone: 'utc',
    now: fixedNow,
    disabledDates: ['2026-02-14'],
    allowDisabledInRange: false,
  });

  range.current().selectDate('2026-02-18');
  assert.deepEqual(range.current().selectedRange, { startDate: '2026-02-18', endDate: null });
  // Tapping 2026-02-16 completes range swapped to [16, 18]
  range.current().selectDate('2026-02-16');
  assert.deepEqual(range.current().selectedRange, { startDate: '2026-02-16', endDate: '2026-02-18' });
  // Third tap resets to a new start date
  range.current().selectDate('2026-02-12');
  assert.deepEqual(range.current().selectedRange, { startDate: '2026-02-12', endDate: null });
  // Crossing disabled 2026-02-14 restarts at 2026-02-17
  range.current().selectDate('2026-02-17');
  assert.deepEqual(range.current().selectedRange, { startDate: '2026-02-17', endDate: null });
  range.unmount();

  // Multiple mode with max cap & toggle
  const multi = createCalendarHookHarness({
    mode: 'multiple',
    timezone: 'utc',
    now: fixedNow,
    maxMultiSelections: 2,
  });
  multi.current().selectDate('2026-02-20');
  multi.current().selectDate('2026-02-10');
  multi.current().selectDate('2026-02-12'); // capped at 2
  assert.deepEqual(multi.current().selectedDates, ['2026-02-10', '2026-02-20']);
  multi.current().selectDate('2026-02-10'); // deselect works even when capped
  assert.deepEqual(multi.current().selectedDates, ['2026-02-20']);
  multi.unmount();
});

test('useCalendar aborts stale async fetches during rapid month switching and prevents out-of-order overwrites', async () => {
  type Deferred = {
    window: CalendarFetchWindow;
    resolve: (events: CalendarEvent[]) => void;
    reject: (err: Error) => void;
  };
  const requests: Deferred[] = [];

  const fetchEvents = (window: CalendarFetchWindow): Promise<CalendarEvent[]> =>
    new Promise((resolveFn, rejectFn) => {
      requests.push({ window, resolve: resolveFn, reject: rejectFn });
    });

  const harness = createCalendarHookHarness({
    mode: 'single',
    timezone: 'utc',
    initialMonth: { year: 2026, month: 12 },
    initialSelectedDate: '2026-12-10',
    now: () => new Date(Date.UTC(2026, 11, 10, 12, 0, 0)),
    fetchEvents,
  });

  // Initial Dec 2026 request is in flight
  assert.equal(requests.length, 1);
  assert.equal(requests[0].window.monthKey, '2026-12');
  assert.equal(harness.current().isLoading, true);
  assert.equal(harness.current().status, 'loading');

  // Rapidly tap Next Month twice: Dec 2026 -> Jan 2027 -> Feb 2027
  harness.current().goToNextMonth();
  assert.equal(harness.current().activeMonthKey, '2027-01');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].window.signal.aborted, true, 'Dec 2026 request must be aborted');

  harness.current().goToNextMonth();
  assert.equal(harness.current().activeMonthKey, '2027-02');
  assert.equal(requests.length, 3);
  assert.equal(requests[1].window.signal.aborted, true, 'Jan 2027 request must be aborted');
  assert.equal(requests[2].window.signal.aborted, false, 'Latest Feb 2027 request stays active');

  // Resolve the LATEST request (Feb 2027) first
  requests[2].resolve([
    { id: 'feb-1', title: 'Feb CPI', date: '2027-02-14', color: '#EF4444' },
  ]);
  await flushMicrotasks();

  harness.current().selectDate('2027-02-14');
  assert.equal(harness.current().isLoading, false);
  assert.deepEqual(
    harness.current().events.map((e) => e.id),
    ['feb-1'],
  );
  assert.equal(harness.current().status, 'success');

  // Now resolve the STALE earlier Dec 2026 and Jan 2027 responses late — they MUST be ignored!
  requests[0].resolve([{ id: 'stale-dec', title: 'Stale Dec', date: '2026-12-10' }]);
  requests[1].reject(new Error('Stale network failure'));
  await flushMicrotasks();

  assert.equal(harness.current().activeMonthKey, '2027-02');
  assert.equal(harness.current().error, null);
  assert.deepEqual(
    harness.current().events.map((e) => e.id),
    ['feb-1'],
  );

  harness.unmount();
});

test('useCalendar surfaces error + retry recovery and distinguishes offline empty vs offline cached states', async () => {
  let attempt = 0;
  const fetchEvents = async (window: CalendarFetchWindow): Promise<CalendarEvent[]> => {
    attempt += 1;
    if (attempt === 1) {
      throw new Error('Gateway timeout');
    }
    return [
      { id: `ok-${window.monthKey}`, title: 'GDP Release', date: `${window.monthKey}-15` },
    ];
  };

  const baseOptions: UseCalendarOptions<CalendarEvent> = {
    mode: 'single',
    timezone: 'utc',
    initialMonth: { year: 2026, month: 5 },
    initialSelectedDate: '2026-05-15',
    now: () => new Date(Date.UTC(2026, 4, 15, 12, 0, 0)),
    isOffline: false,
    fetchEvents,
  };

  const harness = createCalendarHookHarness(baseOptions);
  await flushMicrotasks();

  // First load fails -> error state
  assert.equal(harness.current().status, 'error');
  assert.equal(harness.current().error, 'Gateway timeout');

  // Retry succeeds -> cached data loaded
  harness.current().retry();
  await flushMicrotasks();
  assert.equal(harness.current().status, 'success');
  assert.equal(harness.current().error, null);
  assert.equal(harness.current().selectedDayEvents.length, 1);

  // Going offline on the cached month keeps cached events visible (`status === 'success'`, `isOffline === true`)
  harness.rerender({ ...baseOptions, isOffline: true });
  await flushMicrotasks();
  assert.equal(harness.current().isOffline, true);
  assert.equal(harness.current().hasCachedMonthData, true);
  assert.equal(harness.current().status, 'success');

  // Switching to an uncached month while offline enters `'offline'` state without firing a network call
  const callsBeforeOfflineNav = attempt;
  harness.current().goToNextMonth();
  await flushMicrotasks();
  assert.equal(harness.current().activeMonthKey, '2026-06');
  assert.equal(harness.current().status, 'offline');
  assert.equal(attempt, callsBeforeOfflineNav, 'Offline navigation must not fire network fetch');

  harness.unmount();
});

test('useCalendar purges cached months on cacheScopeKey (broker) switch and never pins empty backend responses', async () => {
  let currentBrokerEvents: CalendarEvent[] = [
    { id: 'broker-a-1', title: 'Broker A Event', date: '2026-08-10' },
  ];
  let fetchCount = 0;

  const fetchEvents = async (): Promise<CalendarEvent[]> => {
    fetchCount += 1;
    return currentBrokerEvents;
  };

  let nowMs = Date.UTC(2026, 7, 10, 12, 0, 0);
  const makeOptions = (scope: string): UseCalendarOptions<CalendarEvent> => ({
    mode: 'single',
    timezone: 'utc',
    initialMonth: { year: 2026, month: 8 },
    initialSelectedDate: '2026-08-10',
    now: () => new Date(nowMs),
    cacheScopeKey: scope,
    cacheTtlMs: 5 * 60 * 1000,
    fetchEvents,
  });

  const harness = createCalendarHookHarness(makeOptions('auth:broker-a|https://a.example'));
  await flushMicrotasks();
  assert.equal(fetchCount, 1);
  assert.deepEqual(
    harness.current().events.map((e) => e.id),
    ['broker-a-1'],
  );

  // Switch broker scope -> must immediately purge Broker A cache and query Broker B backend
  currentBrokerEvents = [];
  harness.rerender(makeOptions('auth:broker-b|https://b.example'));
  await flushMicrotasks();
  assert.equal(fetchCount, 2);
  assert.deepEqual(harness.current().events, []);
  assert.equal(harness.current().hasCachedMonthData, false, 'Empty backend payloads must never be pinned');

  // Revisit Aug 2026 after navigating away -> since empty payload was not pinned, must re-query live backend
  currentBrokerEvents = [{ id: 'broker-b-live', title: 'Broker B Live', date: '2026-08-10' }];
  harness.current().goToNextMonth();
  await flushMicrotasks();
  harness.current().goToPreviousMonth();
  await flushMicrotasks();
  assert.deepEqual(
    harness.current().events.map((e) => e.id),
    ['broker-b-live'],
  );

  // Advance clock past 5-minute TTL -> revisiting or refreshing re-fetches live backend
  const countBeforeExpiry = fetchCount;
  nowMs += 6 * 60 * 1000;
  harness.current().goToNextMonth();
  await flushMicrotasks();
  harness.current().goToPreviousMonth();
  await flushMicrotasks();
  assert.ok(fetchCount > countBeforeExpiry + 1, 'Expired month cache must re-fetch from backend');

  harness.unmount();
});
