// ============================================================================
// FILE: tests/chart-webview/coldStartChartTabLagFix.test.ts
// ============================================================================
//
// Regression tests for eliminating the cold-start first-visit Chart tab lag
// when switching from Quotes, Trade, History, or Settings -> Chart after fresh
// app launch across both Android and iOS (high-RAM > 4.25 GiB and low-RAM
// <= 4.25 GiB devices).
// ============================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  isLazyTabRoutePreloaded,
  markLazyTabRoutePreloaded,
  resetLazyTabRoutePreloadsForTests,
  subscribeLazyTabRoutePreload,
} from '../../src/ui/navigation/lazyTabPreloadBridge';

const repoRoot = path.resolve(__dirname, '../..');
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

test('lazyTabPreloadBridge normalizes route names, deduplicates notifications, and cleans up subscribers', () => {
  resetLazyTabRoutePreloadsForTests();

  assert.equal(isLazyTabRoutePreloaded('chart'), false);
  assert.equal(isLazyTabRoutePreloaded('/chart'), false);

  let notifications = 0;
  const unsub = subscribeLazyTabRoutePreload(() => {
    notifications += 1;
  });

  // Blank routes are ignored.
  markLazyTabRoutePreloaded('');
  markLazyTabRoutePreloaded('   ///  ');
  assert.equal(notifications, 0);

  // Leading slashes and casing normalize cleanly.
  markLazyTabRoutePreloaded('/Chart');
  assert.equal(isLazyTabRoutePreloaded('chart'), true);
  assert.equal(isLazyTabRoutePreloaded('/chart'), true);
  assert.equal(isLazyTabRoutePreloaded('CHART'), true);
  assert.equal(notifications, 1);

  // Repeat preloads for the same tab are idempotent and do not re-notify.
  markLazyTabRoutePreloaded('chart');
  markLazyTabRoutePreloaded('/chart');
  assert.equal(notifications, 1);

  unsub();
  markLazyTabRoutePreloaded('trade');
  assert.equal(isLazyTabRoutePreloaded('trade'), true);
  assert.equal(notifications, 1, 'unsubscribed listeners must not fire');

  resetLazyTabRoutePreloadsForTests();
  assert.equal(isLazyTabRoutePreloaded('chart'), false);
});

test('tabs shell staggers foreground high-RAM Chart module, offscreen tab, and WebView prewarm across Android and iOS', () => {
  const tabsLayout = readRepoFile('app/(tabs)/_layout.tsx');

  // Frame-0 cold start still keeps non-initial Android tabs lazy.
  assert.match(tabsLayout, /const shouldLazyMountTab = Platform\.OS === 'android'/);

  const warmupStart = tabsLayout.indexOf('const ChartStartupModuleAndHistoryWarmup = memo');
  const warmupEnd = tabsLayout.indexOf('function SidebarTabNavigationRegistrar', warmupStart);
  assert.ok(warmupStart > 0 && warmupEnd > warmupStart);
  const warmupSlice = tabsLayout.slice(warmupStart, warmupEnd);

  // Must gate speculative prewarm on confirmed high-RAM (> 4.25 GiB) and foreground active state
  // on BOTH Android and iOS (never excluding Android or running in background).
  assert.match(warmupSlice, /useAppForeground\(\)/);
  assert.match(warmupSlice, /!backgroundWorkAllowed \|\| !hasHydrated \|\| !isAppForeground/);
  assert.match(
    warmupSlice,
    /const allowHighRamWarm =\s*!conserveMemory &&\s*highRamConfirmed &&\s*!shouldConserveDeviceMemory\(\) &&\s*hasConfirmedHighRamDevice\(\)/,
  );
  assert.doesNotMatch(
    warmupSlice,
    /Platform\.OS !== 'android'/,
    'high-RAM Android devices must receive the same staggered idle Chart warm-up as high-RAM iOS devices',
  );

  // Slice 1: startup history prefetch notifies mounted hidden Chart surface when bars land.
  assert.match(
    warmupSlice,
    /prefetchChartSelectionHistory\(normalizedSymbol, normalizedTimeframe\)\.then\(\(count\) => \{\s*if \(count > 0\) \{\s*notifyChartSurfacePrefetchReady\(normalizedSymbol, normalizedTimeframe\);/,
  );

  // Slice 2: ChartScreen module & HTML payload pre-warmed off the user tap frame.
  assert.match(
    warmupSlice,
    /AppState\.currentState === 'active'[\s\S]{0,220}preloadChartScreenModule\(\);/,
  );

  // Slice 3: Hidden Chart tab layer pre-mounted offscreen before first tap.
  assert.match(
    warmupSlice,
    /AppState\.currentState === 'active'[\s\S]{0,220}preloadFastTabRoute\('chart'\);/,
  );

  // Slice 4: Hidden Chart WebView surface booted in its own foreground idle slice
  // without clobbering any active Quotes ActionSheet symbol preview target.
  assert.match(
    warmupSlice,
    /AppState\.currentState === 'active'[\s\S]{0,240}if \(!getChartSurfacePrewarmRequest\(\)\?\.symbol\) \{\s*requestChartSurfacePrewarm\(\);\s*\}/,
  );

  // Anonymous startup prefetch also notifies mounted hidden Chart surface on completion.
  const anonStart = tabsLayout.indexOf('const AnonymousChartHistoryStartupPrefetch = memo');
  assert.ok(anonStart > 0 && warmupStart > anonStart);
  const anonSlice = tabsLayout.slice(anonStart, warmupStart);
  assert.match(
    anonSlice,
    /prefetchChartSelectionHistory\(normalizedSymbol, normalizedTimeframe\)\.then\(\(count\) => \{\s*if \(count > 0\) \{\s*notifyChartSurfacePrefetchReady\(normalizedSymbol, normalizedTimeframe\);/,
  );
});

test('FastTabNavigator bridges preloads to LazyTabGate so high-RAM iOS and Android stay Frame-0 lazy yet pre-mount Chart after settle', () => {
  const fastTabSource = readRepoFile('src/ui/navigation/FastTabNavigator.tsx');
  const prewarmSource = readRepoFile('src/ui/components/RetainedRoutePrewarm.tsx');

  assert.match(fastTabSource, /markLazyTabRoutePreloaded\(normalized\)/);
  assert.match(fastTabSource, /export function isFastTabRoutePreloaded\(routeName: string\): boolean/);

  const gateStart = prewarmSource.indexOf('export function LazyTabGate(');
  const gateEnd = prewarmSource.indexOf('export function RetainedRoutePrewarmProvider(', gateStart);
  assert.ok(gateStart > 0 && gateEnd > gateStart);
  const gateSlice = prewarmSource.slice(gateStart, gateEnd);

  // Frame 0 still defers initial mount on iOS and memory-conserving devices.
  assert.match(gateSlice, /const deferInitialMount = Platform\.OS === 'ios' \|\| conserveMemory;/);
  assert.match(gateSlice, /const \[hasMounted, setHasMounted\] = useState\(\(\) => isFocused \|\| !deferInitialMount\);/);

  // Explicit offscreen preload unlocks mount strictly on confirmed high-RAM non-conserving devices
  // (or immediate explicit Chart taps), keeping <= 4.25 GiB devices strictly lazy until focused.
  assert.match(gateSlice, /subscribeLazyTabRoutePreload/);
  assert.match(gateSlice, /isLazyTabRoutePreloaded\(tabName\)/);
  assert.match(
    gateSlice,
    /const allowHighRamOffscreenPreload =\s*routePreloaded && !conserveMemory && confirmedHighRam;/,
  );
  assert.match(
    gateSlice,
    /if \(isFocused \|\| allowHighRamOffscreenPreload \|\| immediateChartPrewarmRequested\) \{\s*setHasMounted\(true\);\s*\}/,
  );
});

test('ChartScreen defers cold focused WebView mount by 1 visual frame and paints late-arriving prefetched candles while hidden', () => {
  const chartSource = readRepoFile('src/features/chart/ChartScreen.native.tsx');

  // 1. Cold-mount 1-frame deferral protects low-RAM devices and ultra-fast early taps from
  //    freezing the outgoing Quotes/Trade/History/Settings screen behind WebView init.
  assert.match(
    chartSource,
    /const \[coldFocusedFirstPaintPending, setColdFocusedFirstPaintPending\] = useState\(\s*\(\) => isChartRouteActive && !chartSurfaceStartupBooted,?\s*\);/,
  );
  assert.match(
    chartSource,
    /scheduleAfterFirstFrame\(\(\) => \{\s*setColdFocusedFirstPaintPending\(false\);\s*\}\)/,
  );
  assert.match(
    chartSource,
    /&& !coldFocusedFirstPaintPending\s*&& \(!mountedChartWebViewPayloadRef\.current \|\| devChartWebViewPayloadChanged\)/,
  );
  assert.match(
    chartSource,
    /\{!isWebViewCurrentlyEvicted && !remountingAndroidWebView && !deferAndroidInitialWebViewMount && !coldFocusedFirstPaintPending \? \(/,
  );

  // 2. Late-arriving startup/Quotes prefetch candles paint directly into an already-initialized
  //    empty hidden WebView so the first tap reveals real scaled candles on Frame 0.
  const prefetchEffectStart = chartSource.indexOf('if (chartPrefetchPaintRevision === 0 || !isAppForegroundRef.current) return;');
  assert.ok(prefetchEffectStart > 0);
  const prefetchEffectSlice = chartSource.slice(prefetchEffectStart, prefetchEffectStart + 2600);
  assert.match(prefetchEffectSlice, /sendInit\(\);/);
  assert.match(prefetchEffectSlice, /readCurrentProjectedChartCandles\(\)/);
  assert.match(prefetchEffectSlice, /retainCurrentChartCandles\(prefetchedCandles\)/);
  assert.match(prefetchEffectSlice, /issueChartDataPaintToken\(chartDataContextSig, true\)/);
  assert.match(prefetchEffectSlice, /updateChartData\(\$\{JSON\.stringify\(mapped\)\}/);
  assert.match(prefetchEffectSlice, /preserveVisibleLogicalSpan: false,\s*resetVisibleRange: true/);
});
