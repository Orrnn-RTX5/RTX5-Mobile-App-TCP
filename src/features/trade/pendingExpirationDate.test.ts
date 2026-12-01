// ============================================================================
// FILE: src/features/trade/pendingExpirationDate.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for formatting and editing pending order expiration dates and
//   times (when a waiting order should automatically expire). Checks that
//   changing the date preserves the time, changing the time preserves the
//   date, seconds reset to zero, and impossible dates/times are rejected.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultSpecifiedDateTimeExpirySeconds,
  defaultSpecifiedDayExpirySeconds,
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
  pendingExpiryEndOfLocalDate,
  pendingExpiryWithLocalDate,
  pendingExpiryWithLocalTime,
} from './pendingExpirationDate';

// Checks that picking a new calendar date preserves hours/minutes, zeroes seconds, and rejects invalid dates
test('expiration calendar edits the local date and retains the selected hour and minute', () => {
  const current = new Date(2026, 9, 27, 13, 45, 32);
  const next = pendingExpiryWithLocalDate(current, '2028-02-29')!;
  assert.equal(formatPendingExpiryDate(next), '2028-02-29');
  assert.equal(formatPendingExpiryTime(next), '13:45');
  assert.equal(next.getSeconds(), 0);
  assert.equal(formatPendingExpiryDate(current), '2026-10-27');
  for (const invalid of ['2027-02-29', '2026-13-01', '2026-00-01', '2026-10-00', '2026-10-32', 'bad']) {
    assert.equal(pendingExpiryWithLocalDate(current, invalid), null);
  }
});

// Checks that typing a new local time preserves the calendar date and rejects incomplete or out-of-range times
test('expiration time edits retain the local date and reject partial or overflowing input', () => {
  const current = new Date(2026, 9, 27, 13, 45, 32);
  const next = pendingExpiryWithLocalTime(current, '09:05')!;
  assert.equal(formatPendingExpiryDate(next), '2026-10-27');
  assert.equal(formatPendingExpiryTime(next), '09:05');
  assert.equal(next.getSeconds(), 0);
  assert.equal(formatPendingExpiryTime(pendingExpiryWithLocalTime(current, '00:00')!), '00:00');
  for (const invalid of ['24:00', '12:60', '-1:00', '1:', '13:4', '', '1234']) {
    assert.equal(pendingExpiryWithLocalTime(current, invalid), null);
  }
});

// Checks date-only "Specified day" helpers pin to local 23:59:59 and stay distinct from "Specified" (seconds === 0).
test('Specified day pins valid dates to local 23:59:59 and stays distinct from Specified date+time', () => {
  const endOfDay = pendingExpiryEndOfLocalDate('2028-02-29')!;
  assert.equal(formatPendingExpiryDate(endOfDay), '2028-02-29');
  assert.equal(formatPendingExpiryTime(endOfDay), '23:59');
  assert.equal(endOfDay.getSeconds(), 59);

  const endOfDaySeconds = Math.floor(endOfDay.getTime() / 1000);
  assert.equal(isEndOfLocalDayTimestamp(endOfDaySeconds), true);

  // Even if a user types "23:59" in Specified (date+time), seconds stay 0 so it does not flip to Specified day.
  const specifiedAt2359 = pendingExpiryWithLocalTime(endOfDay, '23:59')!;
  assert.equal(specifiedAt2359.getSeconds(), 0);
  assert.equal(isEndOfLocalDayTimestamp(Math.floor(specifiedAt2359.getTime() / 1000)), false);

  assert.equal(isEndOfLocalDayTimestamp(null), false);
  assert.equal(isEndOfLocalDayTimestamp(0), false);
  for (const invalid of ['2027-02-29', '2026-02-30', '2026-13-10', 'bad']) {
    assert.equal(pendingExpiryEndOfLocalDate(invalid), null);
  }

  // Defaults stay in the future and roll to the next day near midnight.
  const afternoon = new Date(2026, 9, 27, 14, 15, 0);
  const defaultDateTime = defaultSpecifiedDateTimeExpirySeconds(afternoon);
  const defaultDay = defaultSpecifiedDayExpirySeconds(afternoon);
  assert.equal(isEndOfLocalDayTimestamp(defaultDateTime), false);
  assert.equal(isEndOfLocalDayTimestamp(defaultDay), true);
  assert.equal(formatPendingExpiryDate(new Date(defaultDateTime * 1000)), '2026-10-27');
  assert.equal(formatPendingExpiryDate(new Date(defaultDay * 1000)), '2026-10-27');

  const nearMidnight = new Date(2026, 9, 27, 23, 59, 10);
  assert.equal(formatPendingExpiryDate(new Date(defaultSpecifiedDateTimeExpirySeconds(nearMidnight) * 1000)), '2026-10-28');
  assert.equal(formatPendingExpiryDate(new Date(defaultSpecifiedDayExpirySeconds(nearMidnight) * 1000)), '2026-10-28');
});
