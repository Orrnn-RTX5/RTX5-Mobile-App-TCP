import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateBaseBarsUpToCursor,
  applyIncrementalBaseBars,
  clampCandlesToCursor,
  formatUpdateIntervalLabel,
  getReplayBaseTimeframe,
  getReplayUnsupportedReason,
  getSupportedUpdateIntervals,
  isChartTypeSupportedForReplay,
  isSymbolSupportedForReplay,
  isTimeframeSupportedForReplay,
  resolveUpdateIntervalSeconds,
} from '../aggregation';
import { ALL_REPLAY_TIMEFRAMES, getTimeframePeriodSeconds } from '../timeframeBoundary';
import type { ReplayCandle } from '../types';

test('chart-type, symbol, and 21-timeframe validators enforce exact parity rules', () => {
  for (const ct of ['candlestick', 'bar', 'line', 'area', 'hollow_candlestick', 'heikin_ashi', 'candles', 'bars', 'hollow']) {
    assert.equal(isChartTypeSupportedForReplay(ct), true, `Expected ${ct} to be supported`);
  }
  for (const ct of ['renko', 'kagi', 'point_and_figure', 'pnf', 'line_break', 'range']) {
    assert.equal(isChartTypeSupportedForReplay(ct), false, `Expected ${ct} to be rejected`);
    assert.equal(
      getReplayUnsupportedReason({ symbol: 'EURUSD', chartType: ct, timeframe: 'M15' }),
      'Bar Replay is unavailable for this chart type',
    );
  }

  for (const sym of ['EURUSD', 'XAUUSD.m', 'BTC_USD#1', 'US30.cash']) {
    assert.equal(isSymbolSupportedForReplay(sym), true);
  }
  for (const bad of ['EURUSD+GBPUSD', 'XAUUSD/XAGUSD', 'A - B', 'AAPL*2', '(EURUSD)', '', 'A'.repeat(33)]) {
    assert.equal(isSymbolSupportedForReplay(bad), false);
    assert.equal(
      getReplayUnsupportedReason({ symbol: bad, chartType: 'candlestick', timeframe: 'H1' }),
      'Bar Replay is unavailable for spread or formula symbols',
    );
  }

  assert.equal(ALL_REPLAY_TIMEFRAMES.length, 21);
  for (const tf of ALL_REPLAY_TIMEFRAMES) {
    assert.equal(isTimeframeSupportedForReplay(tf), true);
    assert.equal(getReplayBaseTimeframe(tf), tf === 'W1' || tf === 'MN' ? 'D1' : 'M1');
  }
});

test('timeframeBoundary aligns W1 to UTC Monday and MN to exact calendar-month boundaries', () => {
  // 2026-02-18 (Wednesday) -> W1 starts Monday 2026-02-16 00:00:00 UTC
  const wedFeb18 = Date.UTC(2026, 1, 18, 14, 30, 0) / 1000;
  const w1 = getTimeframePeriodSeconds(wedFeb18, 'W1');
  assert.equal(w1.startTime, Date.UTC(2026, 1, 16, 0, 0, 0) / 1000);
  assert.equal(w1.closeTime, Date.UTC(2026, 1, 23, 0, 0, 0) / 1000);

  // Feb 2026 has 28 days (not 30); Feb 2024 leap year has 29 days
  const mnFeb2026 = getTimeframePeriodSeconds(wedFeb18, 'MN');
  assert.equal(mnFeb2026.startTime, Date.UTC(2026, 1, 1, 0, 0, 0) / 1000);
  assert.equal(mnFeb2026.closeTime, Date.UTC(2026, 2, 1, 0, 0, 0) / 1000);
  assert.equal(mnFeb2026.durationSeconds, 28 * 86_400);

  const mnFeb2024 = getTimeframePeriodSeconds(Date.UTC(2024, 1, 15) / 1000, 'MN');
  assert.equal(mnFeb2024.durationSeconds, 29 * 86_400);
});

test('update intervals enforce divisibility and lock W1/MN to D1 only', () => {
  assert.deepEqual(getSupportedUpdateIntervals(['W1']), ['D1']);
  assert.deepEqual(getSupportedUpdateIntervals(['MN']), ['D1']);
  assert.equal(resolveUpdateIntervalSeconds('auto', 'W1'), 86_400);
  assert.equal(formatUpdateIntervalLabel('auto', 'MN'), '1D');

  assert.deepEqual(getSupportedUpdateIntervals(['M15']), ['auto', 'M1', 'M3', 'M5', 'M15']);
  assert.deepEqual(getSupportedUpdateIntervals(['H1']), ['auto', 'M1', 'M3', 'M5', 'M15', 'M30', 'H1']);
  assert.equal(resolveUpdateIntervalSeconds('M5', 'M15'), 300);
  assert.equal(resolveUpdateIntervalSeconds('M30', 'M15'), 900); // invalid divisor falls back to chartSec
});

test('clampCandlesToCursor, full rebuild, and O(k) incremental aggregation never leak future bars', () => {
  const baseBars: ReplayCandle[] = [
    { time: 600, open: 100, high: 99, low: 105, close: 102, volume: 10 }, // deliberately broken OHLC
    { time: 660, open: 102, high: 108, low: 101, close: 107, volume: 20 },
    { time: 720, open: 107, high: 112, low: 106, close: 111, volume: 15 },
    { time: 900, open: 111, high: 120, low: 110, close: 119, volume: 30 }, // next M5 bucket!
    { time: 960, open: 119, high: 130, low: 118, close: 129, volume: 40 }, // FUTURE relative to cursor 900
  ];

  // Zero-future-leak clamping + OHLC repair
  const clamped = clampCandlesToCursor(baseBars, 720);
  assert.equal(clamped.length, 3);
  assert.equal(clamped[0].high, 105);
  assert.equal(clamped[0].low, 99);

  // Full M5 aggregation up to cursor 720 -> single open M5 bar [600..900)
  const full = aggregateBaseBarsUpToCursor(baseBars, 'M5', 720);
  assert.equal(full.length, 1);
  assert.equal(full[0].time, 600);
  assert.equal(full[0].open, 100);
  assert.equal(full[0].high, 112);
  assert.equal(full[0].low, 99);
  assert.equal(full[0].close, 111);
  assert.equal(full[0].volume, 45);
  assert.equal(full[0].closed, false);

  // Incremental rollover to 900 -> seals 600 bar as closed and appends 900 bar (drops future 960 bar!)
  const inc = applyIncrementalBaseBars(full, baseBars.slice(3), 'M5', 900);
  assert.equal(inc.appended, true);
  assert.equal(inc.candles.length, 2);
  assert.equal(inc.candles[0].closed, true);
  assert.equal(inc.candles[1].time, 900);
  assert.equal(inc.candles[1].close, 119);
  assert.equal(inc.candles[1].closed, false);
});
