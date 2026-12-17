// ============================================================================
// FILE: tests/chart-webview/quotesActionSheetChartTransition.test.ts
// ============================================================================
//
// Regression tests for the Quotes ActionSheet -> Chart transition across:
//   1. First-time Chart open on Android (lazy tab preload + on-demand WebView
//      surface prewarm triggered after ActionSheet settle, with zero cold-start
//      RAM overhead before user interaction).
//   2. Symbol switch from Quotes ActionSheet while Chart is hidden (painting
//      real session-scoped prefetched backend candles from `candleMemoryCache`
//      instead of wiping the WebView blank with `updateChartData([])`, plus
//      non-stale live quote fallback and real OHLC header continuity).
//   3. Post-idle revisits after seconds/minutes on Quotes (preserving bounded
//      WebView warm snapshots across normal foreground tab blur, expanding
//      collapsed 1x1 Android canvases on ActionSheet settle/focus, and
//      recovering OS-killed hidden WebViews before Chart reveals).
//   4. Strict data integrity: stale quotes (`stale === true` or expired) and
//      missing/empty backend candle caches are never fabricated or masked.
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import {
  cancelChartSurfacePrewarmPreview,
  getChartSurfacePrefetchReadyEvent,
  getChartSurfacePrewarmRequest,
  isChartSurfacePrewarmRequested,
  notifyChartSurfacePrefetchReady,
  requestChartSurfacePrewarm,
  resetChartSurfacePrewarmForTests,
  subscribeChartSurfacePrefetchReady,
  subscribeChartSurfacePrewarm,
  subscribeChartSurfacePreviewCancel,
} from '../../src/features/chart/chartSurfacePrewarmController';
import { CandleMemoryCache } from '../../src/domain/candles/stream/candleMemoryCache';
import { extractFunctionBody } from '../support/chartSourceTestUtils';

const repoRoot = path.resolve(__dirname, '../..');
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

test('chartSurfacePrewarmController latches prewarm requests and notifies prefetch-ready subscribers cleanly', () => {
  resetChartSurfacePrewarmForTests();

  assert.equal(isChartSurfacePrewarmRequested(), false);
  assert.equal(getChartSurfacePrewarmRequest(), null);
  assert.equal(getChartSurfacePrefetchReadyEvent(), null);

  let prewarmCalls = 0;
  let prefetchReadyCalls = 0;
  let previewCancelCalls = 0;
  const unsubPrewarm = subscribeChartSurfacePrewarm(() => {
    prewarmCalls += 1;
  });
  const unsubReady = subscribeChartSurfacePrefetchReady(() => {
    prefetchReadyCalls += 1;
  });
  const unsubCancel = subscribeChartSurfacePreviewCancel(() => {
    previewCancelCalls += 1;
  });

  requestChartSurfacePrewarm({ symbol: ' eurusd ', timeframe: 'm1', immediate: false });
  assert.equal(isChartSurfacePrewarmRequested(), true);
  assert.equal(prewarmCalls, 1);
  assert.equal(getChartSurfacePrewarmRequest()?.symbol, 'EURUSD');
  assert.equal(getChartSurfacePrewarmRequest()?.rawSymbol, 'eurusd');
  assert.equal(getChartSurfacePrewarmRequest()?.timeframe, 'M1');
  assert.equal(getChartSurfacePrewarmRequest()?.immediate, false);

  notifyChartSurfacePrefetchReady('eurusd', 'm1');
  assert.equal(prefetchReadyCalls, 1);
  assert.equal(getChartSurfacePrefetchReadyEvent()?.symbol, 'EURUSD');
  assert.equal(getChartSurfacePrefetchReadyEvent()?.timeframe, 'M1');

  // Cancelling a preview clears the active target request and notifies listeners
  // while keeping the surface boot latch intact.
  cancelChartSurfacePrewarmPreview();
  assert.equal(previewCancelCalls, 1);
  assert.equal(getChartSurfacePrewarmRequest(), null);
  assert.equal(isChartSurfacePrewarmRequested(), true);

  // Blank or invalid inputs must not emit spurious prefetch-ready notifications.
  notifyChartSurfacePrefetchReady('', 'M1');
  notifyChartSurfacePrefetchReady('EURUSD', '');
  assert.equal(prefetchReadyCalls, 1);

  unsubPrewarm();
  unsubReady();
  unsubCancel();

  requestChartSurfacePrewarm({ symbol: 'XAUUSD', timeframe: 'M5', immediate: true });
  assert.equal(prewarmCalls, 1, 'unsubscribed prewarm listeners must not fire');
  assert.equal(getChartSurfacePrewarmRequest()?.immediate, true);

  resetChartSurfacePrewarmForTests();
  assert.equal(isChartSurfacePrewarmRequested(), false);
});

test('Quotes ActionSheet settle and Chart tap prewarm the Chart tab and surface without polluting tap-open', () => {
  const quotesSource = readRepoFile('src/features/quotes/QuotesScreen.tsx');
  const startupBootSource = readRepoFile('src/features/chart/useChartSurfaceStartupBoot.ts');

  const prepStart = quotesSource.indexOf('const prepareSymbolDestinationShellsAfterSheetSettle');
  const prepEnd = quotesSource.indexOf('const openQuotesSymbolSheet', prepStart);
  assert.ok(prepStart > 0 && prepEnd > prepStart);
  const prepSlice = quotesSource.slice(prepStart, prepEnd);

  assert.match(
    prepSlice,
    /if \(prefetchChartHistory\) \{[\s\S]*preloadMountedSidebarTab\('\/chart'\);[\s\S]*requestChartSurfacePrewarm\(\{ symbol: targetSymbol, timeframe: chartTimeframe \}\);[\s\S]*prefetchChartSelectionHistory\(targetSymbol, chartTimeframe\);[\s\S]*notifyChartSurfacePrefetchReady\(targetSymbol, chartTimeframe\)/,
    'settled Quotes ActionSheet must mount the lazy Chart tab, prewarm the surface, and notify once real backend candles land',
  );

  const openChartStart = quotesSource.indexOf('const openChartTabForSymbol');
  const openChartEnd = quotesSource.indexOf('const openGuestAccountEntryForSymbol', openChartStart);
  assert.ok(openChartStart > 0 && openChartEnd > openChartStart);
  const openChartSlice = quotesSource.slice(openChartStart, openChartEnd);

  assert.match(
    openChartSlice,
    /preloadMountedSidebarTab\('\/chart'\);[\s\S]*requestChartSurfacePrewarm\(\{ symbol: targetSymbol, timeframe: chartTimeframe, immediate: true \}\);[\s\S]*prefetchChartSelectionHistory\(targetSymbol, chartTimeframe\);[\s\S]*notifyChartSurfacePrefetchReady\(targetSymbol, chartTimeframe\)/,
    'tapping Chart from the Quotes ActionSheet must immediately prewarm Chart before revealing the tab',
  );

  assert.match(
    startupBootSource,
    /isChartSurfacePrewarmRequested[\s\S]*return startupBooted \|\| \(prewarmRequested && preferencesHydrated && !surfaceAlreadyActivated\);/,
    'useChartSurfaceStartupBoot must boot the Chart WebView on demand once Quotes requests prewarm while staying gated during auth',
  );
});

test('ChartScreen reads real prefetched backend history, guards non-stale quotes, and recovers hidden canvas/process on prewarm', () => {
  const chartSource = readRepoFile('src/features/chart/ChartScreen.native.tsx');

  // 1. Prefetched RAM history reader strictly requires committed backend history
  //    scoped to the active session via `candleMemoryCache.getCommittedHistory()`
  //    (which preserves stripped REST prefetch bars while rejecting live-tick-only entries).
  assert.match(
    chartSource,
    /const readPrefetchedMemoryChartCandles = useCallback\(\(\) => \{[\s\S]*!chartMarketDataCacheNamespace[\s\S]*candleMemoryCache\.getCommittedHistory\(chartSymbol, chartTimeframe\)[\s\S]*sanitizeCandlesForChart\(rawCached/,
    'readPrefetchedMemoryChartCandles must only use committed session-scoped backend history',
  );

  // 2. Non-stale live quote fallback explicitly rejects missing or stale backend snapshots.
  assert.match(
    chartSource,
    /const readFreshScopedChartQuote = useCallback\(\(\) => \{[\s\S]*getCurrentLiveQuoteSnapshot\(chartSymbol\)[\s\S]*liveSnapshot\.stale === true \|\|[\s\S]*!hasLiveQuoteFeedData\(liveSnapshot\)[\s\S]*return null;[\s\S]*captureExactChartQuote\(/,
    'fresh quote fallback must strictly reject stale or missing backend quotes',
  );

  // 3. Both sendInit/readCurrentProjectedChartCandles and Effect 2 consult prefetched real history
  //    before falling back to empty wipe, and ChartScreen pre-paints hidden Quotes previews and
  //    restores cleanly on preview cancel.
  const prefetchedMatches = chartSource.match(/readPrefetchedMemoryChartCandles\(\)/g) ?? [];
  assert.ok(
    prefetchedMatches.length >= 3,
    `expected OHLC fallback, readCurrentProjectedChartCandles, and Effect 2 to read prefetched real history (found ${prefetchedMatches.length})`,
  );
  assert.match(
    chartSource,
    /subscribeChartSurfacePrewarm\(handlePrewarmSignal\)[\s\S]*subscribeChartSurfacePrefetchReady\(handlePrefetchReadySignal\)[\s\S]*subscribeChartSurfacePreviewCancel\(handlePreviewCancelSignal\)/,
    'ChartScreen must subscribe to prewarm, prefetch-ready, and preview-cancel signals',
  );
  assert.match(
    chartSource,
    /pendingChartWebViewRecoveryRef\.current = false;[\s\S]*setChartWebViewGeneration\(\(generation\) => generation \+ 1\);[\s\S]*window\.restoreHiddenAndroidChartCanvases/,
    'prewarm signal must recover a killed hidden WebView or restore a collapsed 1x1 Android canvas before Chart reveals',
  );
  assert.match(
    chartSource,
    /const tryPrepaintHiddenQuotesPreview = useCallback[\s\S]*candleMemoryCache\.getCommittedHistory\(targetSymbol, targetTimeframe\)[\s\S]*window\.activateCachedChartContext\(/,
    'hidden Quotes preview must pre-paint only real committed history inside the hidden WebView',
  );
  assert.match(
    chartSource,
    /const restoreHiddenQuotesPreview = useCallback[\s\S]*const settleHiddenQuotesPreviewActivation = useCallback[\s\S]*preactivatedChartContextRef\.current = \{/,
    'hidden Quotes preview must settle into preactivatedChartContextRef and restore cleanly on cancel',
  );

  // 4. Normal foreground tab blur preserves paintedChartContextLruRef while aggressive trims clear it.
  assert.match(
    chartSource,
    /const trimWebViewMemoryInternal = \([\s\S]*if \(aggressive\) \{[\s\S]*lru\.clear\(\);/,
    'normal foreground tab blur must keep the bounded painted context LRU intact',
  );
});

test('CandleMemoryCache.getCommittedHistory returns stripped REST prefetch bars and rejects live-tick-only entries', () => {
  const cache = new CandleMemoryCache(4, 200);
  const restBars = [
    { time: 1700000000, open: 150.1, high: 150.4, low: 150.0, close: 150.3, volume: 10 },
    { time: 1700000900, open: 150.3, high: 150.6, low: 150.2, close: 150.5, volume: 12 },
  ];

  // REST prefetch bars have provenance fields stripped into public candles,
  // yet carry explicit `hasCommittedHistory: true`.
  cache.set('USDJPY', 'M15', restBars, { hasCommittedHistory: true });
  const committed = cache.getCommittedHistory('USDJPY', 'M15');
  assert.equal(committed.length, 2, 'committed REST prefetch candles must be readable');
  assert.equal(committed[1].close, 150.5);

  // Live-tick-only stream without REST history must never pass getCommittedHistory().
  cache.set('XAUUSD', 'M15', [
    { time: 1700000900, open: 3700, high: 3701, low: 3699, close: 3700.5, volume: 1 },
  ], { hasCommittedHistory: false });
  assert.deepEqual(
    cache.getCommittedHistory('XAUUSD', 'M15'),
    [],
    'live-tick-only entries must be rejected by getCommittedHistory()',
  );
  assert.equal(
    cache.get('XAUUSD', 'M15').length,
    1,
    'regular get() still returns the cached entry for live stream continuity',
  );
});

test('FastTabNavigator direct preload registry and Quotes idle watchlist prewarm stay properly bounded', () => {
  const fastTabSource = readRepoFile('src/ui/navigation/FastTabNavigator.tsx');
  const tabsLayoutSource = readRepoFile('app/(tabs)/_layout.tsx');
  const quotesSource = readRepoFile('src/features/quotes/QuotesScreen.tsx');

  assert.match(
    fastTabSource,
    /export function preloadFastTabRoute\(routeName: string\)[\s\S]*preloadedFastTabRouteNames\.add\(normalized\)[\s\S]*useSyncExternalStore\(\s*subscribeFastTabPreloads/,
    'FastTabNavigator must expose and subscribe to preloadFastTabRoute so lazy Android tabs mount before tap',
  );
  assert.match(
    tabsLayoutSource,
    /preloadFastTabRoute\(routeName\);[\s\S]*CommonActions\.preload\(routeName\)/,
    'tabs layout preload handler must call preloadFastTabRoute alongside CommonActions.preload',
  );
  assert.match(
    quotesSource,
    /quoteFeedSymbols\.slice\(0, 5\)[\s\S]*isOfflineNetwork\(\)[\s\S]*isLowBandwidthNetwork\(\)[\s\S]*shouldConserveDeviceMemory\(\)[\s\S]*candleMemoryCache\.getCommittedHistory\(targetSymbol, chartTimeframe\)[\s\S]*prefetchChartSelectionHistory\(targetSymbol, chartTimeframe\)/,
    'Quotes idle watchlist prewarm must be bounded to 5 symbols, respect offline/low-bandwidth/memory guards, and use real backend history',
  );
  assert.match(
    quotesSource,
    /handleQuotesSymbolSheetClosed[\s\S]*cancelChartSurfacePrewarmPreview\(\);[\s\S]*releaseQuoteSheetFeedPause\(\)/,
    'dismissing Quotes ActionSheet must cancel any speculative hidden Chart preview',
  );
});

test('ChartWebViewHtml trimChartMemoryForBackground preserves warm snapshots on foreground tab blur and clears them on aggressive trim', () => {
  const htmlSource = readRepoFile('src/features/chart/rendering/ChartWebViewHtml.ts');
  const trimBody = extractFunctionBody(htmlSource, 'trimChartMemoryForBackground');

  const context: Record<string, unknown> = {
    document: { hidden: false },
    chartRuntimeActive: false,
    appliedChartDataContextSig: 'acct:EURUSD:M1',
    lastInitDataContextSig: 'acct:EURUSD:M1',
    pendingChartDataReplacement: null,
    _overlayPayload: null,
    cachedChartContextSnapshots: {
      'acct:EURUSD:M1': { dataContextSig: 'acct:EURUSD:M1', data: [{ time: 1, close: 1.1 }] },
      'acct:XAUUSD:M1': { dataContextSig: 'acct:XAUUSD:M1', data: [{ time: 1, close: 3700 }] },
    },
    cachedChartContextLru: ['acct:EURUSD:M1', 'acct:XAUUSD:M1'],
    lastRawSeriesData: [],
    series: null,
    window: {},
    collapseHiddenAndroidChartCanvases: () => {},
  };

  const trimFn = runInNewContext(
    `(function(aggressive) { ${trimBody} })`,
    context,
  ) as (aggressive: boolean) => void;

  // Foreground tab switch (Chart -> Quotes) passes aggressive = false: warm snapshots stay intact.
  trimFn(false);
  assert.deepEqual(
    Array.from(context.cachedChartContextLru as string[]),
    ['acct:EURUSD:M1', 'acct:XAUUSD:M1'],
    'foreground tab blur must preserve warm WebView context snapshots',
  );
  assert.ok(
    (context.cachedChartContextSnapshots as Record<string, unknown>)['acct:XAUUSD:M1'],
    'foreground tab blur must keep cached symbol snapshot',
  );

  // Background / OS memoryWarning passes aggressive = true: warm snapshots are released.
  trimFn(true);
  assert.deepEqual(
    Array.from(context.cachedChartContextLru as string[]),
    [],
    'aggressive background/memoryWarning trim must release warm snapshot LRU',
  );
  assert.equal(
    Object.keys(context.cachedChartContextSnapshots as Record<string, unknown>).length,
    0,
    'aggressive trim must clear cachedChartContextSnapshots',
  );

  // Pure ASCII check on ChartWebViewHtml.ts.
  assert.equal(/[^\x00-\x7F]/.test(htmlSource), false, 'ChartWebViewHtml.ts must stay 100% pure ASCII');
});
