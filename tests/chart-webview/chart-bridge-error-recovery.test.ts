// ============================================================================
// FILE: tests/chart-webview/chart-bridge-error-recovery.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract tests for error handling and self-healing across the
//   native-to-WebView chart bridge. Verifies that missing charting library,
//   setData errors, tick update races, and price-line failures are caught
//   cleanly without LogBox crashes, and render errors trigger surface re-init.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertSourceContains,
  extractFunctionBody,
  readChartScreenSource,
} from '../support/chartSourceTestUtils';

const source = readChartScreenSource();

// Checks that a missing LightweightCharts bundle reports a fatal ERROR message back to native
test('missing LightweightCharts posts a fatal bridge error instead of failing silently', () => {
  assertSourceContains(
    source,
    /if \(typeof LightweightCharts === 'undefined'\)[\s\S]*type: 'ERROR'[\s\S]*FATAL: LightweightCharts library did not load/,
    'bridge must post an ERROR when LightweightCharts is unavailable',
  );
});

// Checks that full-series setData exceptions are caught and reported via postError
test('setData failures are caught and posted through updateChartData error path', () => {
  const body = extractFunctionBody(source, 'updateChartData');

  assertSourceContains(body, /try \{[\s\S]*series\.setData\(mapped\)[\s\S]*\} catch \(e\) \{[\s\S]*postError\('updateChartData', e\)/, 'updateChartData must catch setData failures');
});

// Checks that incremental tick updates ignore benign oldest-data races while posting real errors
test('incremental update failures are caught by flushPendingTick', () => {
  const body = extractFunctionBody(source, 'flushPendingTick');

  assertSourceContains(body, /try \{[\s\S]*applyTickUpdate\(tick\)[\s\S]*\} catch \(e\)/, 'flushPendingTick must catch update failures');
  assertSourceContains(body, /Cannot update oldest data[\s\S]*return; \/\/ benign race/, 'old-data update race must be treated as benign');
  assertSourceContains(body, /postError\('flushPendingTick', e\)/, 'unexpected tick update failures must be posted');
});

// Checks that a single failing price line logs its error without breaking periodic overlay resync
test('createPriceLine failures do not prevent future overlay re-sync', () => {
  const body = extractFunctionBody(source, 'applyOverlayPayload');

  assertSourceContains(body, /try \{[\s\S]*series\.createPriceLine[\s\S]*\} catch \(lineErr\) \{[\s\S]*postError\('createPriceLine\[' \+ ln\.id \+ '\]'/, 'price-line creation failures must be logged');
  assertSourceContains(source, /startOverlayResync\(\)/, 'overlay resync must keep running after a missed line');
});

// Checks that recoverChartSurface rebuilds a missing chart/series from the last cached candle array
test('recoverChartSurface can recreate chart when chart or series is missing', () => {
  const body = extractFunctionBody(source, 'recoverChartSurface');

  assertSourceContains(body, /if \(!chart \|\| !series\)[\s\S]*_doInitChart\(/, 'surface recovery must re-init missing chart or series');
  assertSourceContains(body, /lastRawSeriesData\.slice\(\)/, 'surface recovery must reuse the last raw series snapshot');
});

// Checks that recoverable WebView errors log only in dev mode without triggering intrusive LogBox alerts
test('native WebView ERROR messages are dev-only logs so watchdog can continue recovery', () => {
  assertSourceContains(
    source,
    /msg\.type === 'ERROR'[\s\S]*?if \(typeof __DEV__ !== 'undefined' && __DEV__\) \{\s*console\.log\('\[CHART WEBVIEW ERROR\]'/,
    'native handler must log recoverable WebView errors in dev only, without alerting or throwing',
  );

  assert.doesNotMatch(
    source,
    /console\.(?:warn|error)\('\[CHART WEBVIEW ERROR\]'/,
    'recoverable WebView errors must not raise LogBox toasts',
  );
});

// Checks that render-path errors clear initialized state, trigger viewport recovery, and force a fresh init
test('native WebView render errors invalidate stale readiness and retry init', () => {
  assertSourceContains(
    source,
    /msg\.type === 'ERROR'[\s\S]*bridgeErrorMessage[\s\S]*updateChartData[\s\S]*chartInitializedRef\.current = false[\s\S]*renderedSeriesSnapshotRef\.current = EMPTY_CHART_SERIES_SNAPSHOT[\s\S]*requestChartViewportRecovery\(2\)[\s\S]*sendInit\(true\)/,
    'render-path WebView errors must force a fresh init instead of leaving a blank initialized surface',
  );
});
