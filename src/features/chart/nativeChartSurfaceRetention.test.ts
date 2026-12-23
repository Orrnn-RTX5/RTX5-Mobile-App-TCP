// =============================================================================
// FILE: nativeChartSurfaceRetention.test.ts
//
// Tests when the chart on Android may keep showing the old candles while a new timeframe loads.
// When the user changes only the timeframe (for example from M1 to M5), Android keeps the last
// drawn chart on screen until the new candles are drawn, instead of showing an empty chart or a
// loader. For anything else (first load, other symbol, other account, new chart page, other look)
// the old chart must never show.
//
// How it checks: it runs the real decision helper with sample "drawn" and "selected" chart states,
// and reads the native chart screen as plain text to check how it uses the decision.
// =============================================================================

// Test tools, the file reading helpers, and the helper under test with its type.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { shouldRetainNativeChartSurface, type PaintedChartSurfaceScope } from './nativeChartSurfaceRetention';

// The chart that is drawn now: EURUSD, one minute candles, account A, page version 1, dark
// candles.
const painted: PaintedChartSurfaceScope = {
  symbol: 'EURUSD', timeframe: 'M1', cacheNamespace: 'account-A', generation: 1, visualShellSig: 'candles-dark',
};

// Rule: on Android, with the chart ready and the new timeframe not drawn yet, the old candles
// stay. Once the new timeframe is drawn, they are not kept any more.
test('Android keeps confirmed candles visible through each minute timeframe handoff', () => {
  for (const timeframe of ['M5', 'M15', 'M30']) {
    const selected = { ...painted, timeframe };
    assert.equal(shouldRetainNativeChartSurface('android', true, false, painted, selected), true);
    assert.equal(shouldRetainNativeChartSurface('android', true, true, painted, selected), false);
  }
});

// Rule: nothing is kept on first load (nothing drawn yet), while the chart is not ready, on iOS,
// or when the symbol, account, page version or chart look changed.
test('initial load and changed broker, symbol, appearance, or document cannot uncover an old chart', () => {
  const selected = { ...painted, timeframe: 'M5' };
  assert.equal(shouldRetainNativeChartSurface('android', true, false, null, selected), false);
  assert.equal(shouldRetainNativeChartSurface('android', false, false, painted, selected), false);
  assert.equal(shouldRetainNativeChartSurface('ios', true, false, painted, selected), false);
  for (const patch of [
    { symbol: 'BTCUSD' }, { cacheNamespace: 'account-B' }, { generation: 2 }, { visualShellSig: 'line-light' },
  ]) {
    assert.equal(shouldRetainNativeChartSurface('android', true, false, painted, { ...selected, ...patch }), false);
  }
});

// Rule: on Android the loading cover is not shown, the kept chart stays visible, an empty new
// timeframe does not clear it, the header shows the timeframe that is really drawn, touches are
// off while the old chart is shown, and the saved "last drawn chart" is reset when the chart
// bridge resets or when keeping ends.
test('Android loader and empty target cannot cover or erase a confirmed timeframe surface', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  assert.match(source, /const shouldShowChartLoadingOverlay =\s*Platform\.OS !== 'android' &&/);
  assert.match(source, /opacity: Platform\.OS === 'android' \? 1 : \(hasUsableRetainedChart \|\| retainPreviousChartSurface \? 1 : 0\)/);
  assert.match(source, /if \(retainPreviousChartSurface && !hasCanonicalHistoryCandles\) \{[\s\S]*?return;[\s\S]*?if \(renderableCandles\.length === 0\)/);
  assert.match(source, /const visibleChartTimeframe = retainPreviousChartSurface[\s\S]*?\.timeframe[\s\S]*?\{visibleChartTimeframe\}/);
  assert.match(source, /pointerEvents=\{retainPreviousChartSurface \? 'none' : 'auto'\}/);
  assert.match(source, /const resetChartBridgeState = useCallback\(\(\) => \{[\s\S]*?lastConfirmedChartSurfaceRef\.current = null/);
  assert.match(source, /lastConfirmedChartSurfaceRef\.current = \{\s*symbol: pending\.symbol,\s*timeframe: pending\.timeframe/);
  assert.match(source, /if \(!retainPreviousChartSurface\) lastConfirmedChartSurfaceRef\.current = null/);
});
