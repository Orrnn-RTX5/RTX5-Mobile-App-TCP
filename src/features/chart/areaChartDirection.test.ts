// =============================================================================
// FILE: areaChartDirection.test.ts
//
// Tests for areaChartDirection.ts, which decides if the Area chart is drawn in the "up" color
// (green) or the "down" color (red). The Area chart is the filled line chart type on the Chart
// screen. Its color should tell the user at a glance if the price went up or down over the period
// they are looking at. How it checks: it runs the real functions with small lists of sample price
// points and compares the answer ('up', 'down' or 'unknown') or the chosen color. Rules protected
// here:
// - bad points (not a number, infinite) are ignored, and fewer than two good points means
//   "unknown";
// - the first and last point of the period decide the direction, and "flat" counts as up;
// - Auto and 1 Day follow the daily percentage shown on the Quotes screen when it exists;
// - the other range presets (5 days, 1 month, year to date, custom date...) use their own candles.
// Uses the Node.js built-in test runner (node:test) and strict assert.
// =============================================================================

// Test tools and the functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveAreaChartColor,
  resolveAreaChartDirection,
  resolveAreaChartDirectionForRange,
} from './areaChartDirection';

// With no points, or with only one usable point, the direction is "unknown". The other two points
// are thrown away because their time or value is not a real number. This keeps the chart from
// showing a fake trend before enough data has loaded.
test('Area direction is unknown until the selected period has two usable points', () => {
  assert.equal(resolveAreaChartDirection([]), 'unknown');
  assert.equal(
    resolveAreaChartDirection([
      { time: 1, value: 100 },
      { time: Number.NaN, value: 110 },
      { time: 2, value: Number.POSITIVE_INFINITY },
    ]),
    'unknown',
  );
});

// Only the first and the last point matter, not the points in between. First case: 100 then 101 at
// the end is "up", even though it dipped to 90. Second case: 100 then 99 at the end is "down",
// even though it rose to 110. It also shows that both the "close" field (candles) and the "value"
// field (line points) work.
test('Area direction compares the latest period value with the fixed first value', () => {
  assert.equal(
    resolveAreaChartDirection([
      { time: 1, close: 100 },
      { time: 2, close: 90 },
      { time: 3, close: 101 },
    ]),
    'up',
  );

  assert.equal(
    resolveAreaChartDirection([
      { time: 1, value: 100 },
      { time: 2, value: 110 },
      { time: 3, value: 99 },
    ]),
    'down',
  );
});

// Points can arrive out of order from the server. The function sorts them by time. Two points
// share time 3: the later one in the list (value 100) wins. The point at time 2 has a bad "value",
// so its "close" (105) is used instead. First = 100 and last = 100, and equal counts as "up".
test('Area direction sorts timestamps, keeps the last duplicate, and treats flat as up', () => {
  assert.equal(
    resolveAreaChartDirection([
      { time: 3, value: 90 },
      { time: 1, value: 100 },
      { time: 2, value: Number.NaN, close: 105 },
      { time: 3, value: 100 },
    ]),
    'up',
  );
});

// The Area color reuses the user's candle colors: up color for "up", down color for "down". While
// the direction is still unknown, the normal line color is used.
test('Area direction colors use candle trend colors and retain line color while unknown', () => {
  const colors = {
    candlesUptrend: '#00AA66',
    candlesDowntrend: '#DD3344',
    lineBody: '#4488CC',
  };

  assert.equal(resolveAreaChartColor('up', colors), colors.candlesUptrend);
  assert.equal(resolveAreaChartColor('down', colors), colors.candlesDowntrend);
  assert.equal(resolveAreaChartColor('unknown', colors), colors.lineBody);
});

// For the Auto and 1 Day ranges, the daily change percent from the price feed decides the color,
// so the chart matches the red/green percent on the Quotes screen. Here the candles say the
// opposite on purpose, to prove the percent wins.
test('Area auto and 1 Day follow the finite Quotes daily percentage', () => {
  const points = [
    { time: 1, close: 100 },
    { time: 2, close: 120 },
  ];

  // Auto: the candles rise from 100 to 120, but the day is down 0.83%, so the answer is "down".
  assert.equal(resolveAreaChartDirectionForRange({
    range: 'auto',
    points,
    dailyChangePct: -0.83,
  }), 'down');

  // 1 Day: the candles fall from 120 to 100, but the day is up 0.12%, so the answer is "up".
  assert.equal(resolveAreaChartDirectionForRange({
    range: '1d',
    points: [
      { time: 1, close: 120 },
      { time: 2, close: 100 },
    ],
    dailyChangePct: 0.12,
  }), 'up');

  // A change of exactly 0% counts as "up".
  assert.equal(resolveAreaChartDirectionForRange({
    range: '1d',
    points,
    dailyChangePct: 0,
  }), 'up');
});

// For range presets (5 days, 1 month, 3 months, 6 months, year to date, 1 year, all) only the
// candles inside that range are compared. The daily percent is ignored for these ranges.
test('Area range presets compare the first and last candle inside the selected range', () => {
  // Build candles at known distances (in days) before the latest candle. Each range then starts at
  // a different candle, so each gives a known up/down answer.
  const daySeconds = 24 * 60 * 60;
  const latest = Date.UTC(2026, 7, 20) / 1000;
  const points = [
    { time: latest - 400 * daySeconds, close: 200 },
    { time: latest - 360 * daySeconds, close: 80 },
    { time: latest - 200 * daySeconds, close: 120 },
    { time: latest - 100 * daySeconds, close: 90 },
    { time: latest - 40 * daySeconds, close: 130 },
    { time: latest - 10 * daySeconds, close: 110 },
    { time: latest - 7 * daySeconds, close: 120 },
    { time: latest - 2 * daySeconds, close: 140 },
    { time: latest, close: 100 },
  ];

  // The expected direction for each range preset.
  const expected = new Map([
    ['5d', 'down'],
    ['1m', 'down'],
    ['3m', 'down'],
    ['6m', 'up'],
    ['ytd', 'down'],
    ['1y', 'up'],
    ['all', 'down'],
  ] as const);

  // Check every preset. The range name is passed as the failure message, so a failing test says
  // which preset was wrong.
  expected.forEach((direction, range) => {
    assert.equal(resolveAreaChartDirectionForRange({
      range,
      points,
      dailyChangePct: 99,
    }), direction, range);
  });

  // The custom range is the one week that starts at the date the user picked (12 days ago here).
  // Inside that week the candles go from 110 to 120, so the answer is "up".
  assert.equal(resolveAreaChartDirectionForRange({
    range: 'custom',
    points,
    customDateValue: new Date((latest - 12 * daySeconds) * 1000),
    dailyChangePct: -99,
  }), 'up');
});

// When the daily percent is missing (not a number, or null), Auto and 1 Day fall back to the
// candles.
test('Area range direction falls back to candles and limits auto to its recent window', () => {
  const points = [
    { time: 1, close: 500 },
    { time: 2, close: 100 },
    { time: 3, close: 110 },
    { time: 4, close: 120 },
  ];

  // Auto looks only at the most recent bars that fit on the screen (3 here). The very old 500 is
  // outside that window, so 100 to 120 gives "up".
  assert.equal(resolveAreaChartDirectionForRange({
    range: 'auto',
    points,
    dailyChangePct: Number.NaN,
    autoVisiblePointCount: 3,
  }), 'up');

  // 1 Day with no daily percent: two candles 12 hours apart go from 120 to 100, so "down".
  assert.equal(resolveAreaChartDirectionForRange({
    range: '1d',
    points: [
      { time: 100, close: 120 },
      { time: 100 + 12 * 60 * 60, close: 100 },
    ],
    dailyChangePct: null,
  }), 'down');
});
