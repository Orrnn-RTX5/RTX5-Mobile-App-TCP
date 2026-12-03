// =============================================================================
// FILE: chartTimeframeSwitchSource.test.ts
//
// Source rules for a fast timeframe change from the chart's round tap menu or the timeframe
// picker (ChartScreen.native.tsx):
// - The switch's first step (ask the WebView for its cached chart) runs in the tap itself, not
//   after a frame, so the WebView swaps candles while the app is still busy with the tap.
// - When that cached swap is under way, the ring is hidden natively and its React state closes
//   together with the swap's own update: one screen redraw instead of two, and the WebView's
//   answer never waits behind a redraw for the closing ring. Every way the switch can end
//   (answer, timeout, cancel) finishes that close.
// - The other timeframes of the symbol are prepared in the WebView in the background, gently
//   (after a delay, one download at a time with a pause), and the preload is fully scoped.
// =============================================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');

// Text of one `const name = useCallback(` block, up to the next top-level hook in the screen.
const sliceCallback = (name: string) => {
  const start = source.indexOf(`const ${name} = useCallback(`);
  assert.ok(start >= 0, `${name} was not found`);
  const endMatch = /\r?\n[ \t]*\}, \[/.exec(source.slice(start));
  assert.ok(endMatch && endMatch.index > 0, `${name} has no dependency list`);
  const end = start + endMatch.index;

  return source.slice(start, source.indexOf(']);', end) + 3);
};

test('the timeframe switch asks the WebView for its cached chart in the tap itself', () => {
  assert.match(
    source,
    /const runChartTimeframeTransitionStepNow = \(work: \(\) => void\) => \{\s*work\(\);\s*return \(\) => \{\s*\};\s*\};/,
  );

  assert.match(
    source,
    /createChartTimeframeTransition<ReturnType<typeof sanitizeCandlesForChart>>\(\s*runChartTimeframeTransitionStepNow,?\s*\)/,
  );

  assert.match(
    source,
    /const readTargetHistory = \(\) => readChartTimeframeSwitchHistory\(nextSymbol, nextTimeframe\);/,
  );
});

test('a cached timeframe swap closes the tap menu state together with its own update', () => {
  const select = sliceCallback('handleTimeframeSelect');
  assert.match(
    select,
    /const tapMenuAnchorAtSelect = chartTapMenuAnchorRef\.current;\s*if \(Platform\.OS !== 'ios'\) \{\s*chartTapRadialMenuRef\.current\?\.hideNow\(\);\s*\}[\s\S]*chartWindows\.updateToolbarTargetContext\(\{ timeframe: nextTimeframe \}\);\s*const cachedSwitch = pendingChartContextActivationRef\.current;\s*if \(Platform\.OS === 'ios'\) \{[\s\S]*?\} else if \(\s*tapMenuAnchorAtSelect !== null\s*&& cachedSwitch !== null\s*&& cachedSwitch\.timeframe === normalizeTimeframe\(nextTimeframe\)\s*\) \{\s*deferredChartTapMenuCloseRef\.current = tapMenuAnchorAtSelect;\s*\} else \{\s*closeChartTapMenu\(\);\s*\}/,
    'the ring hides natively first on non-iOS; its state closes now unless a cached swap was just requested',
  );

  const flush = sliceCallback('flushDeferredChartTapMenuClose');
  assert.match(
    flush,
    /const deferredAnchor = deferredChartTapMenuCloseRef\.current;\s*if \(deferredAnchor === null\) return;\s*deferredChartTapMenuCloseRef\.current = null;\s*setChartTapMenuAnchor\(\(currentAnchor\) => \(currentAnchor === deferredAnchor \? null : currentAnchor\)\);/,
    'only the menu that was open at the tap closes; a menu opened again since stays open',
  );

  assert.match(source, /chartTapMenuAnchorRef\.current = chartTapMenuAnchor;/);

  // Every way the cached swap ends finishes the held-back close.
  assert.match(
    sliceCallback('settleChartContextActivation'),
    /pendingChartContextActivationRef\.current = null;\s*clearTimeout\(pending\.timeout\);\s*flushDeferredChartTapMenuClose\(\);[\s\S]*if \(message\.hit !== true\)[\s\S]*pending\.commit\(true\);/,
  );

  assert.match(
    sliceCallback('cancelPendingChartContextActivation'),
    /=> \{\s*\/\/[^\n]*\n\s*flushDeferredChartTapMenuClose\(\);\s*\/\/[^\n]*\n\s*timeframeTransition\.cancel\(\);/,
  );

  assert.match(
    sliceCallback('requestWarmChartContextActivation'),
    /const commitFallback = \(\) => \{[\s\S]*pendingChartContextActivationRef\.current = null;\s*clearTimeout\(pending\.timeout\);\s*flushDeferredChartTapMenuClose\(\);/,
  );
});

test('the other timeframes are prepared in the WebView in the background, gently and in scope', () => {
  assert.match(source, /const CHART_TIMEFRAME_PRELOAD_START_DELAY_MS = 2_500;/);
  assert.match(source, /const CHART_TIMEFRAME_PRELOAD_DOWNLOAD_GAP_MS = 400;/);
  const start = source.indexOf('const chartTimeframePreloadReady =');
  assert.ok(start >= 0, 'the timeframe preload was not found');
  const preload = source.slice(start, source.indexOf('const settleChartContextActivation = useCallback', start));
  assert.match(
    preload,
    /isScreenFocused\s*&& webViewReady\s*&& chartCanvasReady\s*&& chartType !== 'renko'\s*&& lastPaintedChartDataContextSig === chartDataContextSig;/,
    'the preload waits until the current chart has painted',
  );

  assert.match(
    preload,
    /const stillCurrent = \(\) => \(\s*!cancelled\s*&& isScreenFocusedRef\.current\s*&& chartMarketDataCacheNamespaceRef\.current === cacheNamespace\s*&& chartWebViewGenerationRef\.current === generation\s*&& chartVisualShellSigRef\.current === visualShellSig/,
  );

  assert.match(preload, /window\.cacheChartContextSnapshot\(/);
  assert.match(
    preload,
    /if \(known && known\.generation === generation && known\.visualShellSig === visualShellSig\) \{\s*scheduleNext\(0\);/,
    'timeframes the WebView already holds are skipped',
  );

  assert.match(
    preload,
    /void prefetchChartSelectionHistory\(symbol, timeframe\)[\s\S]*if \(!stillCurrent\(\)\) return;[\s\S]*scheduleNext\(CHART_TIMEFRAME_PRELOAD_DOWNLOAD_GAP_MS\);/,
    'one download at a time, then a pause',
  );

  assert.match(preload, /scheduleNext\(CHART_TIMEFRAME_PRELOAD_START_DELAY_MS\);/);
  assert.match(preload, /return \(\) => \{\s*cancelled = true;\s*cancelScheduled\?\.\(\);/);
});
