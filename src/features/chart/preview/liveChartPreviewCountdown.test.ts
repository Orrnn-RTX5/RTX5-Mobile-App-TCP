// =============================================================================
// FILE: liveChartPreviewCountdown.test.ts
//
// Tests the candle countdown in the live chart preview (liveChartPreviewCountdownScript.ts). The
// countdown is the small timer under the live price label on the right price axis. It shows how
// long until the current candle closes (a candle is one bar that covers one time step, for example
// M1 = 1 minute, H4 = 4 hours, MN = 1 month). The live chart preview is a smaller chart in its own
// WebView (a small built-in browser), used for example as an extra pane when the main chart is
// split ("divided" pane).
//
// It protects: the preview uses the same timeframe table and the same math and text as the main
// chart's countdown, it only counts for the exact data shown on screen, its timer ticks on whole
// seconds, the price label stays inside the price axis, and the app sends the right data to it.
//
// How it checks: the countdown script is plain JavaScript text. Most tests run it in a sandbox
// (node:vm) and call its functions directly, and compare the answers with the main chart's
// countdown helpers (chartCandleCountdown.ts). Some tests read the script or other source files as
// text and search for exact code.
// =============================================================================

// Test tools, the sandbox runner, the main chart's countdown helpers (used as the reference
// answer), and the preview countdown script text under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import {
  CHART_CANDLE_COUNTDOWN_FIXED_SECONDS,
  formatChartCandleCountdown,
  getChartCandleCountdownSeconds,
} from '../chartCandleCountdown';
import { LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT } from './liveChartPreviewCountdownScript';

// Reads a project file as text, starting from the project root folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Runs the countdown script in a sandbox and returns the sandbox, so the test can read and set the
// script's global variables and call its functions. Timers are fake and never fire, and the page
// is always "visible".
const evaluateCountdownRuntime = () => {
  const sandbox: Record<string, any> = {
    Date,
    Math,
    Number,
    Object,
    String,
    clearTimeout: () => {},
    console,
    document: { hidden: false },
    isFinite,
    setTimeout: () => 1,
  };

  vm.runInNewContext(LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT, sandbox);
  return sandbox;
};

// Every timeframe in the main chart's table appears exactly once in the script, so the preview
// cannot miss a timeframe or have a second, different value. The script must look up the table in
// a safe way (own keys only).
test('split preview embeds the canonical M1 through calendar-month countdown map', () => {
  for (const [timeframe, seconds] of Object.entries(CHART_CANDLE_COUNTDOWN_FIXED_SECONDS)) {
    assert.equal(
      (LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT.match(new RegExp(`"${timeframe}":`, 'g')) ?? []).length,
      1,
    );

    assert.equal(typeof seconds === 'number' || seconds === null, true);
  }

  assert.match(LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT, /Object\.prototype\.hasOwnProperty\.call/);
});

// Close times are worked out on exact UTC boundaries: an M1 candle closes 60 seconds after it
// opens, a weekly candle starts on Monday 00:00, and a monthly candle in a leap-year February
// closes on 1 March.
test('split preview countdown uses exact UTC bucket boundaries for every timeframe family', () => {
  const runtime = evaluateCountdownRuntime();

  // Sample times: an M1 candle open, a time in the middle of a week, and a February date in 2028.
  // Month numbers start at 0, so 7 is August and 1 is February.
  const m1OpenMs = Date.UTC(2026, 7, 13, 12, 15, 0);
  const w1BarMs = Date.UTC(2026, 7, 13, 12, 0, 0);
  const leapMonthBarMs = Date.UTC(2028, 1, 18, 12, 0, 0);

  assert.equal(runtime.resolvePreviewCountdownCloseTimeMs(m1OpenMs / 1000, 'M1'), m1OpenMs + 60_000);
  assert.equal(
    runtime.resolvePreviewCountdownBucketStartSeconds(w1BarMs / 1000, 'W1'),
    Date.UTC(2026, 7, 10, 0, 0, 0) / 1000,
  );

  assert.equal(
    runtime.resolvePreviewCountdownCloseTimeMs(leapMonthBarMs / 1000, 'MN'),
    Date.UTC(2028, 2, 1, 0, 0, 0),
  );
});

// For each timeframe from M1 to MN, 17 seconds after a candle opens, the preview must give the
// same remaining seconds and the same label text as the main chart.
test('every divided-pane timeframe matches the default chart countdown and label', () => {
  const runtime = evaluateCountdownRuntime();

  // One sample candle open time per timeframe.
  const cases = [
    ['M1', Date.UTC(2026, 7, 10, 10, 7, 0)],
    ['M5', Date.UTC(2026, 7, 10, 10, 5, 0)],
    ['M15', Date.UTC(2026, 7, 10, 10, 0, 0)],
    ['M30', Date.UTC(2026, 7, 10, 10, 0, 0)],
    ['H1', Date.UTC(2026, 7, 10, 10, 0, 0)],
    ['H4', Date.UTC(2026, 7, 10, 8, 0, 0)],
    ['D1', Date.UTC(2026, 7, 10, 0, 0, 0)],
    ['W1', Date.UTC(2026, 7, 10, 0, 0, 0)],
    ['MN', Date.UTC(2026, 7, 1, 0, 0, 0)],
  ] as const;

  // Make the requested data and the painted data the same, so the countdown is allowed to run.
  runtime.previewCountdownRequestedContextKey = 'session:BTCUSD';
  runtime.previewCountdownRequestedGeneration = 8;
  runtime.previewCountdownSeriesContextKey = runtime.previewCountdownRequestedContextKey;
  runtime.previewCountdownSeriesGeneration = runtime.previewCountdownRequestedGeneration;

  // Set the timeframe and last candle, then compare the preview answer with the main chart answer.
  for (const [timeframe, candleOpenMs] of cases) {
    const nowMs = candleOpenMs + 17_000;
    runtime.previewCountdownTimeframe = timeframe;
    runtime.previewCountdownLastBarTime = candleOpenMs / 1000;

    const expected = getChartCandleCountdownSeconds({
      candleOpenTime: candleOpenMs / 1000,
      timeframe,
      nowMs,
    });

    const actual = runtime.getPreviewCandleCountdownRemainingSeconds(nowMs);

    assert.equal(actual, expected, `${timeframe} remaining seconds must match`);
    assert.equal(
      runtime.formatPreviewCandleCountdown(actual, timeframe),
      formatChartCandleCountdown(expected, timeframe),
      `${timeframe} label must match`,
    );
  }
});

// While the painted candles belong to another symbol or an older generation, the countdown shows
// nothing, because it would count for the wrong candle. Once they match, the M1 countdown shows 50
// seconds left. The script must never change candle data itself.
test('countdown requires the exact painted pane context and never advances candle data', () => {
  const runtime = evaluateCountdownRuntime();

  // The app asked for AUDCAD, but the screen still shows XAUUSD from an older generation.
  runtime.previewCountdownRequestedContextKey = 'session:AUDCAD:M1';
  runtime.previewCountdownRequestedGeneration = 4;
  runtime.previewCountdownSeriesContextKey = 'session:XAUUSD:M1';
  runtime.previewCountdownSeriesGeneration = 3;
  runtime.previewCountdownTimeframe = 'M1';
  runtime.previewCountdownLastBarTime = Date.UTC(2026, 7, 13, 12, 15, 0) / 1000;

  assert.equal(runtime.getPreviewCandleCountdownRemainingSeconds(Date.UTC(2026, 7, 13, 12, 15, 10)), null);

  // Now the painted data matches the request.
  runtime.previewCountdownSeriesContextKey = runtime.previewCountdownRequestedContextKey;
  runtime.previewCountdownSeriesGeneration = runtime.previewCountdownRequestedGeneration;
  assert.equal(runtime.getPreviewCandleCountdownRemainingSeconds(Date.UTC(2026, 7, 13, 12, 15, 10)), 50);
  assert.doesNotMatch(LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT, /series\.(?:setData|update)\(/);
});

// The WebView runs its own timer that wakes just after each whole second, so the number changes in
// step with the clock. Old requests are ignored. The badge shows the price row first and the
// countdown row under it, and the countdown row is tagged so other code can find it.
test('WebView owns a second-aligned timer and an ordered price then countdown badge', () => {
  assert.match(
    LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT,
    /Math\.max\(50, 1000 - \(Date\.now\(\) % 1000\) \+ 16\)/,
  );

  assert.match(
    LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT,
    /requestedKey !== previewCountdownRequestedContextKey[\s\S]*requestedGeneration !== previewCountdownRequestedGeneration/,
  );

  assert.match(
    LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT,
    /badge\.appendChild\(priceRow\);[\s\S]*badge\.appendChild\(countdownRow\);/,
  );

  assert.match(
    LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT,
    /countdownRow\.setAttribute\('data-rtx5-role', 'candle-countdown'\)/,
  );
});

// The badge is placed using the measured price axis: here a 410 wide chart with a 64 wide axis
// gives an axis that starts at 346. With no chart yet, the whole host width is used. The script
// must set left and width from these numbers and not use an old fixed maximum width.
test('preview live-price badge stays inside the measured right price-scale boundary', () => {
  const runtime = evaluateCountdownRuntime();

  // A fake chart host and a fake chart whose right price axis is 64 pixels wide.
  runtime.chartHost = { clientWidth: 410 };
  runtime.chart = {
    priceScale: (id: string) => {
      assert.equal(id, 'right');
      return { width: () => 64 };
    },
  };

  const measured = runtime.resolvePreviewRightPriceScaleAxisMetrics();
  assert.equal(measured.axisLeft, 346);
  assert.equal(measured.axisWidth, 64);

  // No chart yet: the fallback uses the full host width.
  runtime.chart = null;
  runtime.chartHost = { clientWidth: 48 };
  const fallback = runtime.resolvePreviewRightPriceScaleAxisMetrics();
  assert.equal(fallback.axisLeft, 0);
  assert.equal(fallback.axisWidth, 48);
  assert.match(
    LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT,
    /badge\.style\.left = axisMetrics\.axisLeft[\s\S]*badge\.style\.right = 'auto'[\s\S]*badge\.style\.width = axisMetrics\.axisWidth/,
  );

  assert.doesNotMatch(LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT, /Math\.min\(82/);
});

// The app side: the preview tells the script which data is painted, starts the countdown with the
// timeframe and data context, and only shows it on the live price line. The extra pane reads the
// market status of its own symbol and turns the countdown off when the market is closed, when the
// live price line is hidden, or when the screen is not focused.
test('preview bridge binds countdown to painted data and the auxiliary symbol market session', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const auxiliarySource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  assert.match(previewSource, /setPreviewCountdownSeriesContext\(dataContextKey, dataGeneration, data\)/);
  assert.match(
    previewSource,
    /setPreviewCountdownSeriesContext\([\s\S]*dataContextKey,[\s\S]*dataGeneration,[\s\S]*window\._lastChartData/,
  );

  assert.match(previewSource, /setPreviewCandleCountdown\([\s\S]*timeframe[\s\S]*previewDataContextKey[\s\S]*previewDataGeneration/);
  assert.match(previewSource, /line\.role === 'live' && previewCountdownActive/);
  assert.match(auxiliarySource, /useMarketStatus\([\s\S]*symbol,[\s\S]*isScreenFocused,[\s\S]*isScreenFocused/);
  assert.match(auxiliarySource, /resolveChartMarketSessionPolicy\(marketStatus\)/);
  assert.match(
    auxiliarySource,
    /isScreenFocused[\s\S]*chartDisplay\.showLivePriceLine[\s\S]*marketSessionPolicy\.quotePhase !== 'closed'/,
  );

  assert.match(auxiliarySource, /candleCountdownActive=\{candleCountdownActive\}/);
});
