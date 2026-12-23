// ============================================================================
// FILE: src/utils/calendarDate.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `src/utils/calendarDate.ts`. They check leap years,
//   month grids, week starts, DST transition days, time zone reading,
//   bounds and disabled rules, selection taps, and spoken labels.
//   This is a pure Node test file and does not render any UI.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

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
  diffMonths,
  formatAccessibleDateLabel,
  formatEventClock,
  formatIsoDate,
  formatMonthYearLabel,
  getDayOfWeek,
  getDaysInMonth,
  getMonthKey,
  getMonthPageIndex,
  getMonthUtcRange,
  getTodayIsoDate,
  getWeekDates,
  getWeekStartDate,
  getWeekdayLabels,
  isDateAfter,
  isDateBefore,
  isDateDisabled,
  isDateInRange,
  isLeapYear,
  isRangeEnd,
  isRangeStart,
  isValidIsoDate,
  isDateWithinBounds,
  isoDateToUtcDayRange,
  isoDateToYearMonth,
  parseIsoDate,
  parseMonthKey,
  timestampToIsoDate,
} from './calendarDate.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

// Verify leap year rules: century years need divisibility by 400.
test('isLeapYear follows Gregorian century rules', () => {
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2100), false);
  assert.equal(isLeapYear(2400), true);
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2025), false);
  assert.equal(isLeapYear(2026), false);
});

// Verify month lengths, including February in leap and common years.
test('getDaysInMonth returns month lengths and rejects bad months', () => {
  assert.equal(getDaysInMonth(2024, 2), 29);
  assert.equal(getDaysInMonth(2025, 2), 28);
  assert.equal(getDaysInMonth(2026, 1), 31);
  assert.equal(getDaysInMonth(2026, 4), 30);
  assert.equal(getDaysInMonth(2026, 12), 31);
  assert.throws(() => getDaysInMonth(2026, 0), RangeError);
  assert.throws(() => getDaysInMonth(2026, 13), RangeError);
  assert.throws(() => getDaysInMonth(2026, 2.5), RangeError);
});

// Verify ISO formatting pads parts and rejects impossible dates.
test('formatIsoDate pads parts and rejects impossible dates', () => {
  assert.equal(formatIsoDate(2026, 2, 5), '2026-02-05');
  assert.equal(formatIsoDate(999, 1, 2), '0999-01-02');
  assert.equal(formatIsoDate(2024, 2, 29), '2024-02-29');
  assert.throws(() => formatIsoDate(2025, 2, 29), RangeError);
  assert.throws(() => formatIsoDate(2026, 4, 31), RangeError);
  assert.throws(() => formatIsoDate(2026, 13, 1), RangeError);
});

// Verify strict parsing keeps real dates and rejects fake ones.
test('parseIsoDate accepts real dates and rejects fake dates', () => {
  assert.deepEqual(parseIsoDate('2024-02-29'), { year: 2024, month: 2, day: 29 });
  assert.deepEqual(parseIsoDate('2026-02-15'), { year: 2026, month: 2, day: 15 });
  assert.equal(parseIsoDate('2025-02-29'), null);
  assert.equal(parseIsoDate('2026-02-29'), null);
  assert.equal(parseIsoDate('2026-04-31'), null);
  assert.equal(parseIsoDate('2026-00-10'), null);
  assert.equal(parseIsoDate('2026-13-01'), null);
  assert.equal(parseIsoDate('2026-02-30'), null);
  assert.equal(parseIsoDate('2026-2-15'), null);
  assert.equal(parseIsoDate('2026/02/15'), null);
  assert.equal(parseIsoDate(' 2026-02-15'), null);
  assert.equal(parseIsoDate('2026-02-15T00:00:00'), null);
  assert.equal(parseIsoDate(''), null);
  assert.equal(parseIsoDate(null), null);
  assert.equal(parseIsoDate(undefined), null);
});

// Verify the boolean guard agrees with the parser.
test('isValidIsoDate is a true type guard for valid dates only', () => {
  assert.equal(isValidIsoDate('2024-02-29'), true);
  assert.equal(isValidIsoDate('2025-02-29'), false);
  assert.equal(isValidIsoDate(null), false);
  assert.equal(isValidIsoDate(undefined), false);
});

// Verify date ordering by year, then month, then day.
test('compareIsoDates orders by year, month, then day', () => {
  assert.equal(compareIsoDates('2026-02-15', '2026-02-16'), -1);
  assert.equal(compareIsoDates('2026-02-15', '2026-02-15'), 0);
  assert.equal(compareIsoDates('2026-03-01', '2026-02-28'), 1);
  assert.equal(compareIsoDates('2025-12-31', '2026-01-01'), -1);
  assert.equal(compareIsoDates('2027-01-01', '2026-12-31'), 1);
});

// Verify month keys format and parse strictly.
test('month keys format and parse strictly', () => {
  assert.equal(getMonthKey(2026, 2), '2026-02');
  assert.equal(getMonthKey(2026, 12), '2026-12');
  assert.deepEqual(parseMonthKey('2026-02'), { year: 2026, month: 2 });
  assert.equal(parseMonthKey('2026-13'), null);
  assert.equal(parseMonthKey('2026-00'), null);
  assert.equal(parseMonthKey('2026-2'), null);
  assert.equal(parseMonthKey(''), null);
  assert.equal(parseMonthKey(null), null);
  assert.deepEqual(isoDateToYearMonth('2026-02-15'), { year: 2026, month: 2 });
  assert.throws(() => isoDateToYearMonth('2026-02-30'), RangeError);
});

// Verify day stepping across leap day, month ends, and year ends.
test('addDays steps across leap day, month ends, and year ends', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2024-02-29', 1), '2024-03-01');
  assert.equal(addDays('2025-02-28', 1), '2025-03-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2026-02-15', 0), '2026-02-15');
  assert.equal(addDays('2026-01-01', 365), '2027-01-01');
  assert.equal(addDays('2024-01-01', 366), '2025-01-01');
  assert.throws(() => addDays('2025-02-29', 1), RangeError);
  assert.throws(() => addDays('2026-02-15', 1.5), RangeError);
});

// Verify civil day differences ignore 23-hour and 25-hour DST days.
test('diffCalendarDays counts civil days across DST transitions', () => {
  assert.equal(diffCalendarDays('2026-03-07', '2026-03-09'), 2);
  assert.equal(diffCalendarDays('2026-10-31', '2026-11-02'), 2);
  assert.equal(diffCalendarDays('2026-03-28', '2026-03-30'), 2);
  assert.equal(diffCalendarDays('2026-10-24', '2026-10-26'), 2);
  assert.equal(diffCalendarDays('2024-02-28', '2024-03-01'), 2);
  assert.equal(diffCalendarDays('2025-02-28', '2025-03-01'), 1);
  assert.equal(diffCalendarDays('2026-02-15', '2026-02-15'), 0);
  assert.equal(diffCalendarDays('2026-02-16', '2026-02-15'), -1);
  assert.equal(diffCalendarDays('2024-02-28', '2025-02-28'), 366);
});

// Verify month stepping across year ends and long jumps, both ways.
test('addMonths and diffMonths cross year boundaries cleanly', () => {
  assert.deepEqual(addMonths({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 });
  assert.deepEqual(addMonths({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 });
  assert.deepEqual(addMonths({ year: 2026, month: 1 }, 14), { year: 2027, month: 3 });
  assert.deepEqual(addMonths({ year: 2026, month: 1 }, -14), { year: 2024, month: 11 });
  assert.deepEqual(addMonths({ year: 2026, month: 6 }, 0), { year: 2026, month: 6 });
  assert.equal(diffMonths({ year: 2026, month: 1 }, { year: 2027, month: 3 }), 14);
  assert.equal(diffMonths({ year: 2027, month: 3 }, { year: 2026, month: 1 }), -14);
  assert.equal(diffMonths({ year: 2026, month: 5 }, { year: 2026, month: 5 }), 0);
});

// Verify weekdays for known dates in the Gregorian calendar.
test('getDayOfWeek returns Sunday 0 through Saturday 6', () => {
  assert.equal(getDayOfWeek('1970-01-01'), 4);
  assert.equal(getDayOfWeek('2000-01-01'), 6);
  assert.equal(getDayOfWeek('2024-02-29'), 4);
  assert.equal(getDayOfWeek('2026-02-15'), 0);
  assert.equal(getDayOfWeek('2026-02-16'), 1);
  assert.equal(getDayOfWeek('2026-02-21'), 6);
});

// Verify natural row counts: February 2026 needs 4 rows on a Sunday
// start, January 2026 needs 5 rows, and August 2026 needs 6 rows.
test('buildMonthMatrix produces natural 4, 5, and 6 row months', () => {
  const feb2026 = buildMonthMatrix(2026, 2, { fixedSixRows: false });
  assert.equal(feb2026.rowCount, 4);
  assert.equal(feb2026.monthKey, '2026-02');
  assert.equal(feb2026.weeks.length, 4);
  assert.equal(feb2026.weeks[0]![0]!.date, '2026-02-01');
  assert.equal(feb2026.weeks[3]![6]!.date, '2026-02-28');
  assert.ok(feb2026.weeks.flat().every((cell) => cell.isCurrentMonth));

  const jan2026 = buildMonthMatrix(2026, 1, { fixedSixRows: false });
  assert.equal(jan2026.rowCount, 5);
  assert.equal(jan2026.weeks[0]![0]!.date, '2025-12-28');
  assert.equal(jan2026.weeks[0]![0]!.isOutsideMonth, true);
  assert.equal(jan2026.weeks[4]![6]!.date, '2026-01-31');

  const aug2026 = buildMonthMatrix(2026, 8, { fixedSixRows: false });
  assert.equal(aug2026.rowCount, 6);
  assert.equal(aug2026.weeks[0]![0]!.date, '2026-07-26');
  assert.equal(aug2026.weeks[5]![6]!.date, '2026-09-05');
});

// Verify the fixed six-row grid has 42 consecutive cells with no gaps.
test('buildMonthMatrix with fixedSixRows always has 42 consecutive cells', () => {
  for (const [year, month] of [[2026, 2], [2026, 8], [2024, 2], [2026, 12]] as const) {
    const matrix = buildMonthMatrix(year, month);
    assert.equal(matrix.rowCount, 6);
    assert.equal(matrix.weeks.length, 6);
    const cells = matrix.weeks.flat();
    assert.equal(cells.length, 42);
    assert.ok(matrix.weeks.every((row) => row.length === 7));
    for (let index = 1; index < cells.length; index += 1) {
      assert.equal(diffCalendarDays(cells[index - 1]!.date, cells[index]!.date), 1);
    }
  }
  const feb2026 = buildMonthMatrix(2026, 2);
  assert.equal(feb2026.weeks[0]![0]!.date, '2026-02-01');
  assert.equal(feb2026.weeks[5]![6]!.date, '2026-03-14');
  assert.throws(() => buildMonthMatrix(2026, 13), RangeError);
});

// Verify weekend flags and that cell parts match the date string.
test('month cells carry correct parts and weekend flags', () => {
  const matrix = buildMonthMatrix(2026, 2, { fixedSixRows: false });
  const sunday = matrix.weeks[2]![0]!;
  assert.equal(sunday.date, '2026-02-15');
  assert.deepEqual(
    { year: sunday.year, month: sunday.month, day: sunday.day },
    { year: 2026, month: 2, day: 15 },
  );
  assert.equal(sunday.dayOfWeek, 0);
  assert.equal(sunday.isWeekend, true);
  assert.equal(matrix.weeks[2]![1]!.isWeekend, false);
  assert.equal(matrix.weeks[2]![6]!.isWeekend, true);
});

// Verify Monday-start grids shift the leading days by one week column.
test('buildMonthMatrix honors a Monday week start', () => {
  const feb2026 = buildMonthMatrix(2026, 2, { weekStartsOn: 1, fixedSixRows: false });
  assert.equal(feb2026.rowCount, 5);
  assert.equal(feb2026.weeks[0]![0]!.date, '2026-01-26');
  assert.equal(feb2026.weeks[0]![0]!.dayOfWeek, 1);
  assert.equal(feb2026.weeks[4]![6]!.date, '2026-03-01');

  const jan2026 = buildMonthMatrix(2026, 1, { weekStartsOn: 1, fixedSixRows: false });
  assert.equal(jan2026.weeks[0]![0]!.date, '2025-12-29');
  assert.equal(jan2026.weeks[0]![0]!.dayOfWeek, 1);
});

// Verify week-start lookup for both Sunday and Monday starts.
test('getWeekStartDate finds the first day for both week starts', () => {
  assert.equal(getWeekStartDate('2026-02-15', 0), '2026-02-15');
  assert.equal(getWeekStartDate('2026-02-15', 1), '2026-02-09');
  assert.equal(getWeekStartDate('2026-02-18', 0), '2026-02-15');
  assert.equal(getWeekStartDate('2026-02-18', 1), '2026-02-16');
  assert.equal(getWeekStartDate('2026-02-18'), '2026-02-15');
  assert.equal(getWeekStartDate('2026-03-01', 1), '2026-02-23');
});

// Verify a week row lists seven straight days in weekday order.
test('getWeekDates lists the seven days of the containing week', () => {
  const week = getWeekDates('2026-02-18', 0);
  assert.deepEqual(
    week.map((cell) => cell.date),
    ['2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21'],
  );
  assert.deepEqual(week.map((cell) => cell.dayOfWeek), [0, 1, 2, 3, 4, 5, 6]);

  const mondayWeek = getWeekDates('2026-02-18', 1);
  assert.equal(mondayWeek[0]!.date, '2026-02-16');
  assert.equal(mondayWeek[6]!.date, '2026-02-22');
});

// Verify the active month decides which cells count as current month.
test('getWeekDates marks cells outside the active month', () => {
  const monthOfDate = getWeekDates('2026-02-01', 0);
  assert.equal(monthOfDate[0]!.date, '2026-02-01');
  assert.equal(monthOfDate[0]!.isCurrentMonth, true);

  const activeJanuary = getWeekDates('2026-02-01', 0, { year: 2026, month: 1 });
  assert.equal(activeJanuary[0]!.date, '2026-02-01');
  assert.equal(activeJanuary[0]!.isOutsideMonth, true);
  assert.equal(activeJanuary[0]!.isCurrentMonth, false);

  const spanning = getWeekDates('2026-01-31', 0, { year: 2026, month: 1 });
  assert.equal(spanning[0]!.date, '2026-01-25');
  assert.equal(spanning[6]!.date, '2026-01-31');
  assert.ok(spanning.every((cell) => cell.isCurrentMonth));
});

// Verify month paging windows and page lookup.
test('buildMonthWindow wraps the anchor and finds page indexes', () => {
  const window = buildMonthWindow({ year: 2026, month: 6 }, 2, 1);
  assert.deepEqual(window, [
    { year: 2026, month: 4 },
    { year: 2026, month: 5 },
    { year: 2026, month: 6 },
    { year: 2026, month: 7 },
  ]);
  assert.deepEqual(buildMonthWindow({ year: 2026, month: 6 }, 0, 0), [{ year: 2026, month: 6 }]);
  assert.deepEqual(buildMonthWindow({ year: 2026, month: 12 }, 1, 1), [
    { year: 2026, month: 11 },
    { year: 2026, month: 12 },
    { year: 2027, month: 1 },
  ]);
  assert.equal(getMonthPageIndex(window, { year: 2026, month: 6 }), 2);
  assert.equal(getMonthPageIndex(window, { year: 2026, month: 4 }), 0);
  assert.equal(getMonthPageIndex(window, { year: 2027, month: 1 }), -1);
});

// Verify strict before/after checks and inclusive bounds.
test('bound checks are strict before/after and inclusive within', () => {
  assert.equal(isDateBefore('2026-02-14', '2026-02-15'), true);
  assert.equal(isDateBefore('2026-02-15', '2026-02-15'), false);
  assert.equal(isDateAfter('2026-02-16', '2026-02-15'), true);
  assert.equal(isDateAfter('2026-02-15', '2026-02-15'), false);
  assert.equal(isDateWithinBounds('2026-02-15', '2026-02-15', '2026-02-20'), true);
  assert.equal(isDateWithinBounds('2026-02-20', '2026-02-15', '2026-02-20'), true);
  assert.equal(isDateWithinBounds('2026-02-14', '2026-02-15', '2026-02-20'), false);
  assert.equal(isDateWithinBounds('2026-02-21', '2026-02-15', '2026-02-20'), false);
  assert.equal(isDateWithinBounds('2026-02-15'), true);
  assert.equal(isDateWithinBounds('2026-02-15', '2026-02-15'), true);
  assert.equal(isDateWithinBounds('2026-02-15', undefined, '2026-02-14'), false);
});

// Verify clamping pulls dates back to the nearest bound.
test('clampIsoDate pulls dates back inside the bounds', () => {
  assert.equal(clampIsoDate('2026-02-10', '2026-02-15', '2026-02-20'), '2026-02-15');
  assert.equal(clampIsoDate('2026-02-25', '2026-02-15', '2026-02-20'), '2026-02-20');
  assert.equal(clampIsoDate('2026-02-17', '2026-02-15', '2026-02-20'), '2026-02-17');
  assert.equal(clampIsoDate('2026-02-17'), '2026-02-17');
  assert.equal(clampIsoDate('2026-02-17', undefined, '2026-02-16'), '2026-02-16');
});

// Verify disabled checks: bounds, set, list, record, weekdays, predicate.
test('isDateDisabled covers bounds, collections, weekdays, and predicate', () => {
  assert.equal(isDateDisabled('2026-02-15'), false);
  assert.equal(isDateDisabled('2026-02-14', { minDate: '2026-02-15' }), true);
  assert.equal(isDateDisabled('2026-02-15', { minDate: '2026-02-15' }), false);
  assert.equal(isDateDisabled('2026-02-21', { maxDate: '2026-02-20' }), true);

  const blockedSet = new Set<IsoDateStringFixture>(['2026-02-17']);
  assert.equal(isDateDisabled('2026-02-17', { disabledDates: blockedSet }), true);
  assert.equal(isDateDisabled('2026-02-18', { disabledDates: blockedSet }), false);

  assert.equal(isDateDisabled('2026-02-17', { disabledDates: ['2026-02-17'] }), true);
  assert.equal(isDateDisabled('2026-02-17', { disabledDates: { '2026-02-17': true } }), true);
  assert.equal(isDateDisabled('2026-02-17', { disabledDates: { '2026-02-17': false } }), false);

  assert.equal(isDateDisabled('2026-02-15', { disabledWeekdays: [0, 6] }), true);
  assert.equal(isDateDisabled('2026-02-16', { disabledWeekdays: [0, 6] }), false);
  assert.equal(isDateDisabled('2026-02-21', { disabledWeekdays: [0, 6] }), true);

  assert.equal(isDateDisabled('2026-02-14', { isDateDisabled: (date) => date === '2026-02-14' }), true);
  assert.equal(isDateDisabled('2026-02-15', { isDateDisabled: (date) => date === '2026-02-14' }), false);
});

type IsoDateStringFixture = string;

// Verify range membership for complete, open, and empty ranges.
test('range membership covers endpoints, open ranges, and empty ranges', () => {
  const complete = { startDate: '2026-02-15', endDate: '2026-02-20' };
  assert.equal(isDateInRange('2026-02-15', complete), true);
  assert.equal(isDateInRange('2026-02-17', complete), true);
  assert.equal(isDateInRange('2026-02-20', complete), true);
  assert.equal(isDateInRange('2026-02-14', complete), false);
  assert.equal(isDateInRange('2026-02-21', complete), false);
  assert.equal(isRangeStart('2026-02-15', complete), true);
  assert.equal(isRangeStart('2026-02-17', complete), false);
  assert.equal(isRangeEnd('2026-02-20', complete), true);
  assert.equal(isRangeEnd('2026-02-17', complete), false);

  const open = { startDate: '2026-02-15', endDate: null };
  assert.equal(isDateInRange('2026-02-15', open), true);
  assert.equal(isDateInRange('2026-02-16', open), false);
  assert.equal(isRangeStart('2026-02-15', open), true);
  assert.equal(isRangeEnd('2026-02-15', open), false);

  const empty = { startDate: null, endDate: null };
  assert.equal(isDateInRange('2026-02-15', empty), false);
  assert.equal(isRangeStart('2026-02-15', empty), false);
  assert.equal(isRangeEnd('2026-02-15', empty), false);
});

// Verify single-pick taps, with and without deselect allowed.
test('applySingleSelection picks, keeps, or clears on a repeat tap', () => {
  assert.equal(applySingleSelection(null, '2026-02-10'), '2026-02-10');
  assert.equal(applySingleSelection('2026-02-10', '2026-02-11'), '2026-02-11');
  assert.equal(applySingleSelection('2026-02-10', '2026-02-11', true), '2026-02-11');
  assert.equal(applySingleSelection('2026-02-10', '2026-02-10', true), null);
  assert.equal(applySingleSelection('2026-02-10', '2026-02-10', false), '2026-02-10');
  assert.equal(applySingleSelection('2026-02-10', '2026-02-10'), '2026-02-10');
});

// Verify range taps: forward, reverse swap, same day, and third-tap reset.
test('applyRangeSelection handles forward, reverse, same-day, and reset taps', () => {
  assert.deepEqual(applyRangeSelection({ startDate: null, endDate: null }, '2026-02-15'), {
    startDate: '2026-02-15',
    endDate: null,
  });
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: null }, '2026-02-20'),
    { startDate: '2026-02-15', endDate: '2026-02-20' },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-20', endDate: null }, '2026-02-15'),
    { startDate: '2026-02-15', endDate: '2026-02-20' },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: null }, '2026-02-15'),
    { startDate: '2026-02-15', endDate: '2026-02-15' },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: '2026-02-20' }, '2026-02-25'),
    { startDate: '2026-02-25', endDate: null },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: null, endDate: '2026-02-20' }, '2026-02-25'),
    { startDate: '2026-02-25', endDate: null },
  );
});

// Verify a disabled day inside the span blocks the range when asked to.
test('applyRangeSelection blocks spans across disabled days when told to', () => {
  const blockedMiddle = { disabledDates: ['2026-02-17'] };
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: null }, '2026-02-20', {
      ...blockedMiddle,
      allowDisabledInRange: false,
    }),
    { startDate: '2026-02-20', endDate: null },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-20', endDate: null }, '2026-02-15', {
      ...blockedMiddle,
      allowDisabledInRange: false,
    }),
    { startDate: '2026-02-15', endDate: null },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: null }, '2026-02-20', {
      ...blockedMiddle,
      allowDisabledInRange: true,
    }),
    { startDate: '2026-02-15', endDate: '2026-02-20' },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: null }, '2026-02-20', blockedMiddle),
    { startDate: '2026-02-15', endDate: '2026-02-20' },
  );
  assert.deepEqual(
    applyRangeSelection({ startDate: '2026-02-15', endDate: null }, '2026-02-20', {
      disabledWeekdays: [2],
      allowDisabledInRange: false,
    }),
    { startDate: '2026-02-20', endDate: null },
  );
});

// Verify multi-pick taps toggle, stay sorted, respect the cap, and
// never change the input list.
test('applyMultiSelection toggles, sorts, caps, and keeps input intact', () => {
  assert.deepEqual(applyMultiSelection([], '2026-02-10'), ['2026-02-10']);
  assert.deepEqual(applyMultiSelection(['2026-02-10'], '2026-02-10'), []);
  assert.deepEqual(applyMultiSelection(['2026-02-20'], '2026-02-10'), ['2026-02-10', '2026-02-20']);
  assert.deepEqual(applyMultiSelection(['2026-02-10', '2026-02-20'], '2026-02-15'), [
    '2026-02-10',
    '2026-02-15',
    '2026-02-20',
  ]);

  const capped = ['2026-02-10', '2026-02-20'];
  assert.deepEqual(applyMultiSelection(capped, '2026-02-15', 2), ['2026-02-10', '2026-02-20']);
  assert.deepEqual(applyMultiSelection(capped, '2026-02-10', 2), ['2026-02-20']);
  assert.deepEqual(applyMultiSelection([], '2026-02-10', 0), []);
  assert.deepEqual(applyMultiSelection(['2026-02-10'], '2026-02-15', 2), ['2026-02-10', '2026-02-15']);

  const input = ['2026-02-20', '2026-02-10'];
  const snapshot = [...input];
  applyMultiSelection(input, '2026-02-15');
  assert.deepEqual(input, snapshot);
});

// Verify UTC reading plus fixed broker offsets crossing midnight.
test('timestampToIsoDate reads UTC and fixed broker offsets', () => {
  assert.equal(timestampToIsoDate(Date.UTC(2026, 0, 15, 23, 59), 'utc'), '2026-01-15');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 0, 16, 0, 0), 'utc'), '2026-01-16');

  const brokerZone = { offsetSeconds: 19_800 };
  assert.equal(timestampToIsoDate(Date.UTC(2026, 0, 15, 18, 29), brokerZone), '2026-01-15');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 0, 15, 19, 0), brokerZone), '2026-01-16');

  const negativeZone = { offsetSeconds: -18_000 };
  assert.equal(timestampToIsoDate(Date.UTC(2026, 0, 15, 2, 0), negativeZone), '2026-01-14');

  assert.throws(() => timestampToIsoDate(Number.NaN, 'utc'), RangeError);
});

// Verify local reading at local noon, which is safe in every zone.
test('timestampToIsoDate reads local time at local noon', () => {
  const localNoonMs = new Date(2026, 5, 15, 12, 0, 0).getTime();
  assert.equal(timestampToIsoDate(localNoonMs, 'local'), '2026-06-15');
  assert.equal(getTodayIsoDate('local', new Date(2026, 5, 15, 12)), '2026-06-15');
  assert.equal(getTodayIsoDate('utc', new Date(Date.UTC(2026, 0, 15, 23, 30))), '2026-01-15');
  assert.equal(
    getTodayIsoDate({ offsetSeconds: 19_800 }, new Date(Date.UTC(2026, 0, 15, 23, 30))),
    '2026-01-16',
  );
});

// Verify named-zone reading around US spring-forward and fall-back.
test('timestampToIsoDate reads named zones across US DST changes', () => {
  const newYork = { timeZone: 'America/New_York' };
  assert.equal(timestampToIsoDate(Date.UTC(2026, 2, 8, 4, 30), newYork), '2026-03-07');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 2, 8, 5, 30), newYork), '2026-03-08');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 2, 8, 7, 30), newYork), '2026-03-08');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 10, 1, 5, 30), newYork), '2026-11-01');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 10, 1, 6, 30), newYork), '2026-11-01');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 0, 15, 23, 30), newYork), '2026-01-15');
});

// Verify named-zone reading around the EU DST change days in Berlin.
test('timestampToIsoDate reads Berlin across EU DST changes', () => {
  const berlin = { timeZone: 'Europe/Berlin' };
  assert.equal(timestampToIsoDate(Date.UTC(2026, 2, 28, 23, 30), berlin), '2026-03-29');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 2, 29, 1, 30), berlin), '2026-03-29');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 9, 25, 0, 30), berlin), '2026-10-25');
  assert.equal(timestampToIsoDate(Date.UTC(2026, 9, 25, 23, 30), berlin), '2026-10-26');
});

// Verify an unknown named zone falls back to UTC instead of throwing.
test('timestampToIsoDate falls back to UTC for an unknown zone name', () => {
  const instantMs = Date.UTC(2026, 0, 15, 12, 0, 0);
  assert.equal(timestampToIsoDate(instantMs, { timeZone: 'Not/AZone' }), '2026-01-15');
});

// Verify UTC and fixed-offset day ranges bound the right instants.
test('isoDateToUtcDayRange bounds UTC and fixed-offset days exactly', () => {
  const utcRange = isoDateToUtcDayRange('2026-01-15', 'utc');
  assert.equal(utcRange.fromMs, Date.UTC(2026, 0, 15));
  assert.equal(utcRange.toMs, Date.UTC(2026, 0, 15, 23, 59, 59, 999));

  const offsetRange = isoDateToUtcDayRange('2026-01-16', { offsetSeconds: 19_800 });
  assert.equal(offsetRange.fromMs, Date.UTC(2026, 0, 15, 18, 30));
  assert.equal(offsetRange.toMs - offsetRange.fromMs, DAY_MS - 1);
});

// Verify local day ranges match local midnight to local end of day.
test('isoDateToUtcDayRange bounds a local day by local clock edges', () => {
  const localRange = isoDateToUtcDayRange('2026-01-15', 'local');
  assert.equal(localRange.fromMs, new Date(2026, 0, 15, 0, 0, 0, 0).getTime());
  assert.equal(localRange.toMs, new Date(2026, 0, 15, 23, 59, 59, 999).getTime());
});

// Verify the US spring-forward day spans 23 hours in UTC instants.
test('isoDateToUtcDayRange gives a 23-hour span on US spring-forward day', () => {
  const range = isoDateToUtcDayRange('2026-03-08', { timeZone: 'America/New_York' });
  assert.equal(range.fromMs, Date.UTC(2026, 2, 8, 5, 0, 0));
  assert.equal(range.toMs - range.fromMs, 23 * HOUR_MS - 1);
});

// Verify the US fall-back day spans 25 hours in UTC instants.
test('isoDateToUtcDayRange gives a 25-hour span on US fall-back day', () => {
  const range = isoDateToUtcDayRange('2026-11-01', { timeZone: 'America/New_York' });
  assert.equal(range.fromMs, Date.UTC(2026, 10, 1, 4, 0, 0));
  assert.equal(range.toMs - range.fromMs, 25 * HOUR_MS - 1);
});

// Verify Berlin DST days also span 23 and 25 hours, and normal days 24.
test('isoDateToUtcDayRange gives 23 and 25 hour spans in Berlin', () => {
  const spring = isoDateToUtcDayRange('2026-03-29', { timeZone: 'Europe/Berlin' });
  assert.equal(spring.fromMs, Date.UTC(2026, 2, 28, 23, 0, 0));
  assert.equal(spring.toMs - spring.fromMs, 23 * HOUR_MS - 1);

  const fall = isoDateToUtcDayRange('2026-10-25', { timeZone: 'Europe/Berlin' });
  assert.equal(fall.fromMs, Date.UTC(2026, 9, 24, 22, 0, 0));
  assert.equal(fall.toMs - fall.fromMs, 25 * HOUR_MS - 1);

  const normal = isoDateToUtcDayRange('2026-01-15', { timeZone: 'America/New_York' });
  assert.equal(normal.fromMs, Date.UTC(2026, 0, 15, 5, 0, 0));
  assert.equal(normal.toMs - normal.fromMs, DAY_MS - 1);
});

// Verify whole-month ranges in UTC, fixed offset, and a DST month.
test('getMonthUtcRange bounds whole months in each zone kind', () => {
  const utcMonth = getMonthUtcRange(2026, 1, 'utc');
  assert.equal(utcMonth.fromDate, '2026-01-01');
  assert.equal(utcMonth.toDate, '2026-01-31');
  assert.equal(utcMonth.fromMs, Date.UTC(2026, 0, 1));
  assert.equal(utcMonth.toMs, Date.UTC(2026, 0, 31, 23, 59, 59, 999));

  const offsetMonth = getMonthUtcRange(2026, 1, { offsetSeconds: 19_800 });
  assert.equal(offsetMonth.fromMs, Date.UTC(2025, 11, 31, 18, 30));
  assert.equal(offsetMonth.toMs, Date.UTC(2026, 0, 31, 18, 29, 59, 999));

  const marchNewYork = getMonthUtcRange(2026, 3, { timeZone: 'America/New_York' });
  assert.equal(marchNewYork.fromDate, '2026-03-01');
  assert.equal(marchNewYork.toDate, '2026-03-31');
  assert.equal(marchNewYork.fromMs, Date.UTC(2026, 2, 1, 5, 0, 0));
  assert.equal(marchNewYork.toMs - marchNewYork.fromMs, 31 * DAY_MS - HOUR_MS - 1);

  const februaryLeap = getMonthUtcRange(2024, 2, 'utc');
  assert.equal(februaryLeap.toDate, '2024-02-29');
});

// Verify the event clock in UTC, broker offset, named zone, and 12-hour.
test('formatEventClock formats UTC, broker offset, named zone, and 12-hour', () => {
  const noonUtcMs = Date.UTC(2026, 0, 15, 12, 0, 0);
  assert.equal(formatEventClock(noonUtcMs, 'utc', 'en-GB', false), '12:00:00');
  assert.equal(formatEventClock(noonUtcMs, { offsetSeconds: 19_800 }, 'en-GB', false), '17:30:00');
  assert.equal(formatEventClock(noonUtcMs, { timeZone: 'America/New_York' }, 'en-GB', false), '07:00:00');
  assert.equal(formatEventClock(noonUtcMs, { timeZone: 'Europe/Berlin' }, 'en-GB', false), '13:00:00');

  const twelveHour = formatEventClock(noonUtcMs, 'utc', 'en-US', true);
  assert.ok(twelveHour.includes('12:00:00'));
  assert.ok(twelveHour.includes('PM'));
  assert.ok(formatEventClock(Date.UTC(2026, 0, 15, 0, 0, 0), 'utc', 'en-US', true).includes('AM'));

  assert.equal(formatEventClock(noonUtcMs, { timeZone: 'Not/AZone' }, 'en-GB', false), '12:00:00');
  assert.equal(formatEventClock(Number.NaN, 'utc', 'en-US', true), '');
});

// Verify month headings in English, German, and French, plus fallback.
test('formatMonthYearLabel speaks months in several locales', () => {
  assert.equal(formatMonthYearLabel(2026, 2, 'en-US'), 'February 2026');
  assert.equal(formatMonthYearLabel(2026, 2, 'de-DE'), 'Februar 2026');
  assert.equal(formatMonthYearLabel(2026, 2, 'fr-FR'), 'février 2026');
  assert.equal(formatMonthYearLabel(2026, 12, 'en-US'), 'December 2026');
  assert.equal(formatMonthYearLabel(2026, 2, 'not_a_locale!!'), 'February 2026');
  assert.throws(() => formatMonthYearLabel(2026, 13, 'en-US'), RangeError);
});

// Verify weekday headings start on Sunday or Monday per the week start.
test('getWeekdayLabels starts on Sunday or Monday in each locale', () => {
  const sundayStart = getWeekdayLabels(0, 'en-US');
  assert.equal(sundayStart.length, 7);
  assert.deepEqual(sundayStart.map((item) => item.dayOfWeek), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(sundayStart[0]!.long, 'Sunday');
  assert.equal(sundayStart[0]!.short, 'Sun');
  assert.equal(sundayStart[1]!.long, 'Monday');
  assert.equal(sundayStart[6]!.long, 'Saturday');

  const mondayStart = getWeekdayLabels(1, 'en-US');
  assert.deepEqual(mondayStart.map((item) => item.dayOfWeek), [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(mondayStart[0]!.long, 'Monday');
  assert.equal(mondayStart[6]!.long, 'Sunday');

  const frenchMonday = getWeekdayLabels(1, 'fr-FR');
  assert.match(frenchMonday[0]!.long, /lundi/i);
  assert.match(getWeekdayLabels(1, 'de-DE')[0]!.long, /montag/i);
  assert.equal(getWeekdayLabels(0, 'not_a_locale!!')[0]!.long, 'Sunday');
  assert.ok(sundayStart.every((item) => item.narrow.length > 0));
});

// Verify the full spoken date never shifts on DST transition days.
test('formatAccessibleDateLabel never shifts dates on DST days', () => {
  assert.equal(formatAccessibleDateLabel('2026-02-15', 'en-US'), 'Sunday, February 15, 2026');
  assert.equal(formatAccessibleDateLabel('2026-03-08', 'en-US'), 'Sunday, March 8, 2026');
  assert.equal(formatAccessibleDateLabel('2026-11-01', 'en-US'), 'Sunday, November 1, 2026');
  assert.equal(formatAccessibleDateLabel('2026-03-29', 'en-US'), 'Sunday, March 29, 2026');
  assert.equal(formatAccessibleDateLabel('2026-10-25', 'en-US'), 'Sunday, October 25, 2026');
  assert.match(formatAccessibleDateLabel('2026-02-15', 'fr-FR'), /février/);
  assert.match(formatAccessibleDateLabel('2026-02-15', 'de-DE'), /Februar/);
});

// Verify spoken status suffixes for today, selection, range, and disabled.
test('formatAccessibleDateLabel appends status words', () => {
  const date = '2026-02-15';
  assert.equal(formatAccessibleDateLabel(date, 'en-US', { isToday: true }), 'Sunday, February 15, 2026, Today');
  assert.equal(
    formatAccessibleDateLabel(date, 'en-US', { isSelected: true }),
    'Sunday, February 15, 2026, Selected',
  );
  assert.equal(
    formatAccessibleDateLabel(date, 'en-US', { isRangeStart: true }),
    'Sunday, February 15, 2026, Range start',
  );
  assert.equal(
    formatAccessibleDateLabel(date, 'en-US', { isRangeEnd: true }),
    'Sunday, February 15, 2026, Range end',
  );
  assert.equal(
    formatAccessibleDateLabel(date, 'en-US', { isInRange: true }),
    'Sunday, February 15, 2026, In selected range',
  );
  assert.equal(
    formatAccessibleDateLabel(date, 'en-US', { isDisabled: true }),
    'Sunday, February 15, 2026, Unavailable',
  );
  assert.equal(
    formatAccessibleDateLabel(date, 'en-US', { isToday: true, isSelected: true, isDisabled: true }),
    'Sunday, February 15, 2026, Today, Selected, Unavailable',
  );
});

// Verify spoken event counts use singular for one and plural above one.
test('formatAccessibleDateLabel appends event counts', () => {
  const date = '2026-02-15';
  assert.ok(formatAccessibleDateLabel(date, 'en-US', { eventCount: 1 }).endsWith('1 event'));
  assert.ok(formatAccessibleDateLabel(date, 'en-US', { eventCount: 3 }).endsWith('3 events'));
  assert.ok(!formatAccessibleDateLabel(date, 'en-US', { eventCount: 0 }).includes('event'));
  assert.ok(
    formatAccessibleDateLabel(date, 'en-US', { isSelected: true, eventCount: 2 }).endsWith(
      'Selected, 2 events',
    ),
  );
});

// Verify an invalid date string comes back unchanged instead of throwing.
test('formatAccessibleDateLabel returns an invalid date unchanged', () => {
  assert.equal(formatAccessibleDateLabel('not-a-date', 'en-US'), 'not-a-date');
});

// Verify many locales keep working (formatter caches stay bounded and
// correct entries still resolve after older ones are evicted).
test('formatters stay correct after many different locales', () => {
  const locales = [
    'en-US', 'en-GB', 'fr-FR', 'de-DE', 'es-ES', 'it-IT', 'pt-BR', 'nl-NL',
    'pl-PL', 'sv-SE', 'da-DK', 'nb-NO', 'fi-FI', 'cs-CZ', 'hu-HU', 'ro-RO',
    'tr-TR', 'ja-JP', 'ko-KR', 'zh-CN', 'hi-IN', 'ar-EG', 'he-IL', 'ru-RU',
    'uk-UA', 'el-GR', 'id-ID', 'vi-VN', 'th-TH', 'ms-MY', 'tl-PH', 'sw-KE',
    'af-ZA', 'ca-ES', 'hr-HR', 'sk-SK', 'sl-SI', 'lt-LT', 'lv-LV', 'et-EE',
  ];
  for (const locale of locales) {
    const label = formatMonthYearLabel(2026, 2, locale);
    assert.equal(typeof label, 'string');
    assert.ok(label.length > 0);
    assert.equal(getWeekdayLabels(1, locale).length, 7);
    assert.ok(formatAccessibleDateLabel('2026-02-15', locale).length > 0);
  }
  assert.equal(formatMonthYearLabel(2026, 2, 'en-US'), 'February 2026');
  assert.equal(getWeekdayLabels(0, 'en-US')[0]!.long, 'Sunday');
});
