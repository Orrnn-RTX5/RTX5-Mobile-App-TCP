// =============================================================================
// FILE: liveChartPreviewTimeAxis.test.ts
//
// Tests the time axis labels of the live chart preview (liveChartPreviewTimeAxisScript.ts). The
// live chart preview is a smaller chart in its own WebView (a small built-in browser). When it is
// used as an extra pane of a split chart, its time labels under the chart must use the same UTC
// date and time text as the main chart.
//
// How it checks: the script is plain JavaScript text. The test runs it in a sandbox (node:vm) and
// calls its label functions with sample times.
// =============================================================================

// Test tools, the sandbox runner and the script text under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT } from './liveChartPreviewTimeAxisScript';

// Runs the script in a sandbox with only basic JavaScript tools and returns the sandbox, so the
// test can call the functions the script defines.
const evaluateTimeAxisRuntime = () => {
  const sandbox: Record<string, any> = {
    Date,
    Math,
    Number,
    String,
    isFinite,
  };

  vm.runInNewContext(LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT, sandbox);
  return sandbox;
};

// For times within a day, the axis label and the crosshair time show day, month and time in UTC,
// for example "14 Aug 04:30", the same as the main chart. The number after the time is the kind of
// tick asked by the chart library (3 and 4 are time ticks).
test('auxiliary intraday ticks include the same UTC date and time as the full chart', () => {
  const runtime = evaluateTimeAxisRuntime();
  const timestamp = Date.UTC(2026, 7, 14, 4, 30, 0) / 1000;

  assert.equal(runtime.formatPreviewChartTickMark(timestamp, 3), '14 Aug 04:30');
  assert.equal(runtime.formatPreviewChartTickMark(timestamp, 4), '14 Aug 04:30');
  assert.equal(runtime.formatPreviewChartTime(timestamp), '14 Aug 04:30');
});

// For daily and longer candles, the chart library may give a date object (year, month, day)
// instead of seconds. Day ticks show "14 Aug", month ticks "Aug 2026" and year ticks "2026". The
// date is read as UTC, so the phone's time zone cannot move it to another day.
test('auxiliary calendar tick families and business-day values stay UTC-safe', () => {
  const runtime = evaluateTimeAxisRuntime();
  const businessDay = { year: 2026, month: 8, day: 14 };

  assert.equal(runtime.formatPreviewChartTickMark(businessDay, 2), '14 Aug');
  assert.equal(runtime.formatPreviewChartTickMark(businessDay, 1), 'Aug 2026');
  assert.equal(runtime.formatPreviewChartTickMark(businessDay, 0), '2026');
  assert.equal(
    runtime.resolvePreviewTickDate({ businessDay }).getTime(),
    Date.UTC(2026, 7, 14),
  );
});
