// =============================================================================
// FILE: areaChartHistoryPolicy.test.ts
//
// Tests for areaChartHistoryPolicy.ts, which decides how many past candles the chart asks the
// server for. A candle is one bar of price data (open, high, low, close) for one time step. The
// Area chart type shows a longer overview, so it asks for more history than the other chart types.
// Each timeframe (M1 = 1 minute, H1 = 1 hour, D1 = 1 day, MN = 1 month...) has its own fixed
// target. How it checks: it calls the real functions and compares the numbers with the expected
// table and with the app-wide history limits (the first load size and the maximum page size).
// =============================================================================

// Test tools, the functions under test, and the shared history size limits.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AREA_CHART_HISTORY_TARGETS,
  resolveAreaChartHistoryTarget,
  resolveAreaChartVisibleBarTarget,
  resolveChartHistoryTarget,
} from './areaChartHistoryPolicy';
import {
  INITIAL_HISTORY_LIMIT,
  PAGINATED_HISTORY_LIMIT,
} from '../../domain/candles/stream/liveCandleStream/types';

// The table of targets must match exactly, one number per timeframe. This catches anyone changing
// a number by mistake.
test('Area history targets are bounded real-candle windows for every chart timeframe', () => {
  assert.deepEqual(AREA_CHART_HISTORY_TARGETS, {
    M1: 500,
    M2: 480,
    M3: 460,
    M4: 440,
    M5: 420,
    M6: 400,
    M10: 380,
    M12: 370,
    M15: 360,
    M20: 340,
    M30: 320,
    H1: 280,
    H2: 265,
    H3: 250,
    H4: 240,
    H6: 235,
    H8: 230,
    H12: 225,
    D1: 220,
    W1: 180,
    MN: 144,
  });

  // For each timeframe: the lookup function returns the table value, the value is a whole number,
  // and it is never smaller than the first load size or bigger than the largest page the candle
  // stream may request.
  for (const [timeframe, target] of Object.entries(AREA_CHART_HISTORY_TARGETS)) {
    assert.equal(resolveAreaChartHistoryTarget(timeframe), target);
    assert.equal(Number.isInteger(target), true);
    assert.ok(target >= INITIAL_HISTORY_LIMIT);
    assert.ok(target <= PAGINATED_HISTORY_LIMIT);
  }
});

// Only the Area chart gets the deeper history. Candles and Line charts keep the normal first load
// size, so they stay fast. An unknown timeframe name also falls back to the normal size.
test('only Area opts into deeper history and invalid timeframes stay lightweight', () => {
  assert.equal(resolveChartHistoryTarget('area', 'M1'), PAGINATED_HISTORY_LIMIT);
  assert.equal(resolveChartHistoryTarget('candles', 'M1'), INITIAL_HISTORY_LIMIT);
  assert.equal(resolveChartHistoryTarget('line', 'H1'), INITIAL_HISTORY_LIMIT);
  assert.equal(resolveChartHistoryTarget('area', 'invalid'), INITIAL_HISTORY_LIMIT);
});

// When the screen is split into several chart panes, a pane may pass a smaller bar limit. The
// result is the smaller of the pane limit and the timeframe target, so a pane can lower the number
// of visible bars but never raise it above the timeframe target.
test('split panes may cap visible Area bars without changing the timeframe policy', () => {
  assert.equal(resolveAreaChartVisibleBarTarget('M1'), 500);
  assert.equal(resolveAreaChartVisibleBarTarget('M1', 320), 320);
  assert.equal(resolveAreaChartVisibleBarTarget('H1', 500), 280);
  assert.equal(resolveAreaChartVisibleBarTarget('MN', 180), 144);
});

