// =============================================================================
// FILE: periodSeparators.test.ts
//
// Tests for period separators (periodSeparators.ts). Period separators are thin vertical lines on
// the chart that mark where a new day, week or month starts, or where there is a gap in trading (a
// weekend or a closed session). A "market close" separator marks the last candle before the market
// closed. A candle is one bar on the chart that covers one time step (M1 = 1 minute, M5 = 5
// minutes, H1 = 1 hour, D1 = 1 day).
//
// How it checks: it runs the real functions on small lists of candle times and compares the
// result. Nothing is drawn on screen.
// =============================================================================

// Test tools and the separator functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { getMarketCloseSeparator, getPeriodSeparators, type PeriodSeparatorCandle } from './periodSeparators';

// Makes a time in seconds (UTC) from a date. Month numbers start at 0, so 0 is January.
const utcSeconds = (
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
): number => Math.floor(Date.UTC(year, monthIndex, day, hour, minute, 0) / 1000);

// Makes a fake candle that only has a time, because separators only look at time.
const candle = (time: number): PeriodSeparatorCandle => ({ time });

// A candle at 23:55 followed by one at 00:00 the next day gives one "day" line on the second
// candle.
test('creates a daily separator when the UTC candle date changes', () => {
  const separators = getPeriodSeparators(
    [
      candle(utcSeconds(2026, 0, 5, 23, 55)),
      candle(utcSeconds(2026, 0, 6, 0, 0)),
    ],
    'M5',
  );

  assert.deepEqual(separators, [
    {
      time: utcSeconds(2026, 0, 6, 0, 0),
      index: 1,
      type: 'day',
    },
  ]);
});

// Candles in the same day give no lines, so the chart is not filled with extra lines.
test('does not create a separator when candles are inside the same day', () => {
  const separators = getPeriodSeparators(
    [
      candle(utcSeconds(2026, 0, 6, 10, 0)),
      candle(utcSeconds(2026, 0, 6, 10, 5)),
      candle(utcSeconds(2026, 0, 6, 10, 10)),
    ],
    'M5',
  );

  assert.deepEqual(separators, []);
});

// With weekly lines turned on, Sunday 23:00 to Monday 00:00 gives a "week" line.
test('detects a weekly separator when the UTC week changes', () => {
  const separators = getPeriodSeparators(
    [
      candle(utcSeconds(2026, 0, 11, 23, 0)),
      candle(utcSeconds(2026, 0, 12, 0, 0)),
    ],
    'H1',
    { showWeekly: true },
  );

  assert.deepEqual(separators, [
    {
      time: utcSeconds(2026, 0, 12, 0, 0),
      index: 1,
      type: 'week',
    },
  ]);
});

// With monthly lines turned on, 31 January to 1 February gives a "month" line.
test('detects a monthly separator when the UTC month changes', () => {
  const separators = getPeriodSeparators(
    [
      candle(utcSeconds(2026, 0, 31, 23, 0)),
      candle(utcSeconds(2026, 1, 1, 0, 0)),
    ],
    'H1',
    { showMonthly: true },
  );

  assert.deepEqual(separators, [
    {
      time: utcSeconds(2026, 1, 1, 0, 0),
      index: 1,
      type: 'month',
    },
  ]);
});

// On H1, a jump from 09:00 to 14:00 on the same day is a trading gap, so it gives one "gap" line
// (and no day line, since the day did not change).
test('detects a weekend or session gap without duplicating a day boundary', () => {
  const separators = getPeriodSeparators(
    [
      candle(utcSeconds(2026, 0, 5, 9, 0)),
      candle(utcSeconds(2026, 0, 5, 14, 0)),
    ],
    'H1',
  );

  assert.deepEqual(separators, [
    {
      time: utcSeconds(2026, 0, 5, 14, 0),
      index: 1,
      type: 'gap',
    },
  ]);
});

// When the user turns period separators off, no lines are made even at a day change.
test('returns an empty list when period separators are disabled', () => {
  const separators = getPeriodSeparators(
    [
      candle(utcSeconds(2026, 0, 5, 23, 55)),
      candle(utcSeconds(2026, 0, 6, 0, 0)),
    ],
    'M5',
    { periodSeparators: false },
  );

  assert.deepEqual(separators, []);
});

// No candles or only one candle must not crash; there is nothing to compare, so no lines.
test('handles empty and single-candle arrays safely', () => {
  assert.deepEqual(getPeriodSeparators([], 'M1'), []);
  assert.deepEqual(getPeriodSeparators([candle(utcSeconds(2026, 0, 6))], 'M1'), []);
});

// The function must not change the candle list it gets, because the same list also draws the
// chart.
test('does not mutate candle data', () => {
  const candles = [
    candle(utcSeconds(2026, 0, 5, 23, 55)),
    candle(utcSeconds(2026, 0, 6, 0, 0)),
  ];

  const before = JSON.stringify(candles);

  getPeriodSeparators(candles, 'M5');

  assert.equal(JSON.stringify(candles), before);
});

// The session closes at 07:05:30. The market close line goes on the 07:05 candle, which is the
// last candle that started before the close.
test('creates a market close separator on the last candle at or before session close', () => {
  const candles = [
    candle(utcSeconds(2026, 6, 4, 7, 3)),
    candle(utcSeconds(2026, 6, 4, 7, 4)),
    candle(utcSeconds(2026, 6, 4, 7, 5)),
    candle(utcSeconds(2026, 6, 4, 7, 6)),
    candle(utcSeconds(2026, 6, 4, 7, 7)),
  ];

  assert.deepEqual(
    getMarketCloseSeparator(candles, 'M1', utcSeconds(2026, 6, 4, 7, 5) + 30),
    {
      time: utcSeconds(2026, 6, 4, 7, 5),
      index: 2,
      type: 'market_close',
    },
  );
});

// A candle that starts exactly at the close time is after the close, so the line goes on the
// candle before it.
test('treats an exact session-close boundary as exclusive', () => {
  const candles = [
    candle(utcSeconds(2026, 6, 4, 7, 3)),
    candle(utcSeconds(2026, 6, 4, 7, 4)),
    candle(utcSeconds(2026, 6, 4, 7, 5)),
  ];

  assert.deepEqual(
    getMarketCloseSeparator(candles, 'M1', utcSeconds(2026, 6, 4, 7, 5)),
    {
      time: utcSeconds(2026, 6, 4, 7, 4),
      index: 1,
      type: 'market_close',
    },
  );
});

// When the close time is before the first candle, there is no line to draw.
test('does not create a market close separator before the visible candle range', () => {
  const candles = [
    candle(utcSeconds(2026, 6, 4, 7, 3)),
    candle(utcSeconds(2026, 6, 4, 7, 4)),
  ];

  assert.equal(getMarketCloseSeparator(candles, 'M1', utcSeconds(2026, 6, 4, 7, 2)), null);
});

// Daily candles from the broker start at the broker's day change (here 17:00 UTC), not at
// midnight. The close time may also come in milliseconds; it must still be read correctly.
test('uses broker-aligned daily starts and accepts millisecond close timestamps', () => {
  const daily = 24 * 60 * 60;
  const brokerRollover = utcSeconds(2026, 6, 1, 17, 0);
  const candles = [
    candle(brokerRollover),
    candle(brokerRollover + daily),
    candle(brokerRollover + 2 * daily),
  ];

  assert.deepEqual(
    getMarketCloseSeparator(candles, 'D1', (brokerRollover + 2 * daily) * 1000),
    {
      time: brokerRollover + daily,
      index: 1,
      type: 'market_close',
    },
  );
});
