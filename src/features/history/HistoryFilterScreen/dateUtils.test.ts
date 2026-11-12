// =============================================================================
// FILE: dateUtils.test.ts
//
// What this test file protects:
// The calendar date helpers of the History filter (dateUtils): date keys, Monday-first weeks and
// rejecting impossible dates.
//
// How it checks: it runs the real helper functions with fixed dates and compares the results.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fromDateKey,
  getFirstDayOfMonth,
  getWeekDates,
  toDateKey,
} from './dateUtils';

// A "YYYY-MM-DD" key turns into the same local day and back into the same key. This guards against
// the day moving by one in time zones far from UTC.
test('history calendar keys round-trip in local time without UTC date drift', () => {
  const date = fromDateKey('2026-09-25');

  assert.ok(date);
  assert.equal(date.getFullYear(), 2026);
  assert.equal(date.getMonth(), 8);
  assert.equal(date.getDate(), 25);
  assert.equal(toDateKey(date.getFullYear(), date.getMonth(), date.getDate()), '2026-09-25');
});

// A day that does not exist (30 February), the wrong order of parts, or empty text all give "no
// date".
test('history calendar rejects malformed and impossible date keys', () => {
  assert.equal(fromDateKey('2026-02-30'), null);
  assert.equal(fromDateKey('25-09-2026'), null);
  assert.equal(fromDateKey(''), null);
});

// The calendar weeks start on Monday: September 2026 starts in column 1 (Tuesday), and the week of
// 25 September runs from Monday 21 to Sunday 27.
test('history calendar remains Monday-first for month and week selection', () => {
  assert.equal(getFirstDayOfMonth(2026, 8), 1); // September 1, 2026 is Tuesday.

  const [monday, sunday] = getWeekDates(new Date(2026, 8, 25));
  assert.equal(toDateKey(monday.getFullYear(), monday.getMonth(), monday.getDate()), '2026-09-21');
  assert.equal(toDateKey(sunday.getFullYear(), sunday.getMonth(), sunday.getDate()), '2026-09-27');
});
