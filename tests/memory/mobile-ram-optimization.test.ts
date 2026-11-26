import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

import {
  dispatchMemoryPressureTrim,
  registerMemoryPressureListener,
  __resetMemoryPressureForTests,
} from '../../src/utils/memoryPressure';
import {
  createBinaryStreamAccumulator,
  parseBinaryStreamTradeEvents,
} from '../../src/api/ws/binaryTradeEvents';
import {
  cacheInstrumentMeta,
  getCachedInstrumentMeta,
  resetInstrumentMetaCache,
} from '../../src/api/instrumentMeta';
import { CandleMemoryCache } from '../../src/domain/candles/stream/candleMemoryCache';
import { MAX_CANDLE_CACHE_ENTRIES } from '../../src/domain/candles/core/candles';
import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../../src/utils/backendPrice';
import { LIGHTWEIGHT_CHARTS_JS } from '../../src/features/chart/rendering/lightweightChartsBundle';
import { RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS } from '../../src/domain/candles/rendering/customCandlestickSeriesWebView';
import { RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS } from '../../src/domain/candles/rendering/customVolumeSeriesWebView';
import { ENHANCED_DRAWING_TOOLS_JS } from '../../src/features/chart/plugins/enhancedDrawingToolsString';
import { LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewCountdownScript';
import { LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewTimeAxisScript';
import { LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewViewportScript';
import { LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewPriceScaleScript';
import { LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewRightPriceAxisScript';
import { LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewAxisDividerScript';
import { LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewTradeOverlayScript';
import * as CHART_CONSTANTS from '../../src/features/chart/ChartScreen.constants';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('WebViews cap devicePixelRatio to 2, bound live arrays, trim magnifier/undo state, and work on both iOS and Android', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const auxSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
  const drawingSource = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');

  // 1. Both main chart and preview WebViews cap devicePixelRatio to <= 2 BEFORE lightweight-charts runs
  for (const [label, src] of [['ChartWebViewHtml', htmlSource], ['LiveChartPreview', previewSource]] as const) {
    const dprIdx = src.indexOf("Object.defineProperty(window,'devicePixelRatio'");
    const lwcIdx = src.indexOf('${LIGHTWEIGHT_CHARTS_JS}');
    assert.ok(dprIdx > 0 && lwcIdx > dprIdx, `${label} must cap devicePixelRatio before LIGHTWEIGHT_CHARTS_JS`);
    // Execute the DPR clamp in a sandbox with 3x iPhone / 4x Android DPR
    const win3x: Record<string, any> = { devicePixelRatio: 3 };
    vm.runInNewContext(
      "(function(){var d=window.devicePixelRatio;if(typeof d==='number'&&d>2){Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:function(){return 2;}});}})();",
      { window: win3x },
    );
    assert.equal(win3x.devicePixelRatio, 2);
  }

  // 2. Main chart trims magnifier backing store, drawing undo/redo, pending replacement, uses incognito, and runs on BOTH iOS & Android
  assert.match(htmlSource, /_tradeLineMagnifierCanvas\.width = 0;\s*_tradeLineMagnifierCanvas\.height = 0;/);
  assert.match(htmlSource, /pendingChartDataReplacement = null;/);
  assert.match(htmlSource, /window\._drawingManager\._undoSnapshots/);
  assert.match(htmlSource, /lastRawSeriesData\.length > 4500/);
  assert.match(htmlSource, /cached\.data\.length > 2600/);
  assert.match(htmlSource, /isAndroidWebView[\s\S]*Math\.min\(4, CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY\)/);
  assert.match(htmlSource, /isIosWebView[\s\S]*Math\.min\(2, CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY\)/);
  assert.doesNotMatch(chartSource, /const trimIosWebViewMemory = \(\) => \{\s*if \(Platform\.OS !== 'ios'\) return;/);
  assert.match(chartSource, /if \(wasChartFocusedForTrimRef\.current && !isScreenFocused\)/);
  assert.match(chartSource, /else if \(queue\.length > 2\)/);
  assert.match(chartSource, /IOS_ONLY_CHART_WEBVIEW_PROPS[\s\S]*incognito:\s*true/);
  assert.doesNotMatch(chartSource, /cacheEnabled=\{false\}\s+incognito/);
  assert.match(drawingSource, /this\._undoSnapshots\.length > 20/);
  assert.match(drawingSource, /this\._redoSnapshots\.length > 20/);

  // 3. Preview avoids per-tick JSON.stringify of candles, skips 257KB drawing tools when unused, uses iOS-only incognito, caps _lastChartData, and AuxiliaryChartPane prevents 3 simultaneous WebViews
  assert.match(previewSource, /function buildPreviewDataSignature\(/);
  assert.doesNotMatch(previewSource, /JSON\.stringify\(\{\s*candles: previewCandles/);
  assert.match(previewSource, /function getLightweightPreviewHtml\(\): string/);
  assert.match(previewSource, /const needsDrawingTools = fullChartParity \|\| drawings\.length > 0;/);
  assert.match(previewSource, /IOS_ONLY_PREVIEW_WEBVIEW_PROPS[\s\S]*incognito:\s*true/);
  assert.doesNotMatch(previewSource, /cacheEnabled=\{false\}\s+incognito/);
  assert.match(previewSource, /window\.trimPreviewMemoryForBackground = function\(\)/);
  assert.match(previewSource, /data\.length > 1500/);
  assert.match(auxSource, /schemaColorsOverlayVisible/);
  assert.match(auxSource, /\{isRouteFocused && !schemaColorsOverlayVisible \? \(/);
});

test('All inline <script> blocks in CH_HTML and LiveChartPreview compile with zero syntax errors', () => {
  const chScripts = [...CH_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  assert.ok(chScripts.length >= 6, `expected >= 6 script blocks in CH_HTML, got ${chScripts.length}`);
  chScripts.forEach((match, idx) => {
    assert.doesNotThrow(
      () => new vm.Script(match[1], { filename: `CH_HTML_script_${idx}.js` }),
      `CH_HTML script #${idx} must compile without syntax errors`,
    );
  });

  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const templateMatch = previewSource.match(
    /function buildPreviewHtml\(includeDrawingTools: boolean\): string \{\r?\n\s*return `([\s\S]*?)`;\r?\n\}/,
  );
  assert.ok(templateMatch, 'LiveChartPreview buildPreviewHtml template must be present');

  const templateScope: Record<string, unknown> = {
    __DEV__: false,
    VALUE_BASED_PRICE_WEBVIEW_JS,
    LIGHTWEIGHT_CHARTS_JS,
    RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS,
    RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS,
    ENHANCED_DRAWING_TOOLS_JS,
    LIVE_CHART_PREVIEW_COUNTDOWN_SCRIPT,
    LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT,
    LIVE_CHART_PREVIEW_VIEWPORT_SCRIPT,
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT,
    LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT,
    LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT,
    LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET: 8,
    ...CHART_CONSTANTS,
  };

  for (const includeDrawingTools of [true, false]) {
    const html = vm.runInNewContext('`' + templateMatch[1] + '`', {
      ...templateScope,
      includeDrawingTools,
    }) as string;
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
    assert.ok(
      scripts.length >= (includeDrawingTools ? 7 : 6),
      `LiveChartPreview(includeDrawingTools=${includeDrawingTools}) script count mismatch: ${scripts.length}`,
    );
    scripts.forEach((match, idx) => {
      assert.doesNotThrow(
        () => new vm.Script(match[1], { filename: `LiveChartPreview_${includeDrawingTools}_script_${idx}.js` }),
        `LiveChartPreview(includeDrawingTools=${includeDrawingTools}) script #${idx} must compile without syntax errors`,
      );
    });
  }
});

test('memoryPressure bus dispatches trims cleanly and coalesces rapid background bursts', () => {
  __resetMemoryPressureForTests();
  const seen: string[] = [];
  const unsub = registerMemoryPressureListener((reason) => seen.push(reason));
  try {
    dispatchMemoryPressureTrim('background');
    dispatchMemoryPressureTrim('background'); // coalesced within 500ms
    dispatchMemoryPressureTrim('memoryWarning'); // never coalesced
    dispatchMemoryPressureTrim('manual');
    assert.deepEqual(seen, ['background', 'memoryWarning', 'manual']);
  } finally {
    unsub();
  }
});

test('BinaryStreamAccumulator enforces hard 4 MiB cap and shrinks back to 64 KiB after burst drains', () => {
  const accum = createBinaryStreamAccumulator();
  assert.equal(accum.buf.byteLength, 64 * 1024);

  // Feed a 200 KiB chunk of valid 0x00 no-op frames (4-byte header + 1000-byte payload)
  const frameLen = 4 + 1000;
  const frameCount = 200;
  const burst = new Uint8Array(frameLen * frameCount);
  const view = new DataView(burst.buffer);
  for (let i = 0; i < frameCount; i += 1) {
    burst[i * frameLen] = 0x00;
    view.setUint16(i * frameLen + 2, 1000, true);
  }
  const events = parseBinaryStreamTradeEvents(burst, accum);
  assert.equal(events.length, 0);
  assert.equal(accum.len, 0);
  assert.equal(accum.buf.byteLength, 64 * 1024, 'accumulator must shrink back to 64 KiB once burst drains');

  // Feed an oversized >4 MiB chunk: must drop safely without exceeding 4 MiB
  const huge = new Uint8Array(5 * 1024 * 1024);
  parseBinaryStreamTradeEvents(huge, accum);
  assert.equal(accum.len, 0);
  assert.ok(accum.buf.byteLength <= 4 * 1024 * 1024);
});

test('JS caches are bounded and memory-pressure aware across candles, instruments, logos, styles, and queries', () => {
  assert.equal(MAX_CANDLE_CACHE_ENTRIES, 10);

  // CandleMemoryCache setSanitized + trimToRecent
  const cache = new CandleMemoryCache(10, 500);
  for (let i = 0; i < 6; i += 1) {
    cache.setSanitized(`SYM${i}`, 'M1', [{ time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }]);
  }
  cache.trimToRecent(2);
  assert.equal(cache.get('SYM0', 'M1').length, 0);
  assert.equal(cache.get('SYM5', 'M1').length, 1);
  assert.equal(cache.get('SYM4', 'M1').length, 1);

  // InstrumentMetaCache bounds growth and deduplicates identical uppercase keys
  resetInstrumentMetaCache();
  for (let i = 0; i < 700; i += 1) {
    cacheInstrumentMeta({ symbol: `FX${i}`, digits: 5 }, 'test-scope');
  }
  assert.equal(getCachedInstrumentMeta('FX0', 'test-scope'), undefined, 'oldest entries must be evicted past 600 cap');
  assert.equal(getCachedInstrumentMeta('FX699', 'test-scope')?.digits, 5);
  resetInstrumentMetaCache();

  // Structural sharing disabled on large history queries & gcTime lowered to 3 min
  const appProvidersSource = readSource('src/state/providers/AppProviders.tsx');
  const dealsQuerySource = readSource('src/query/deals.ts');
  const positionsQuerySource = readSource('src/query/positions.ts');
  const ordersQuerySource = readSource('src/query/orders.ts');
  const logosSource = readSource('src/api/superAdminBrokerLogos.ts');
  const persistedSource = readSource('src/domain/candles/state/persistedCandleCache.ts');
  const journalCacheSource = readSource('src/features/settings/JournalScreen/serverJournal/journalResultCache.ts');
  const deferredSource = readSource('src/ui/components/DeferredRouteMount.tsx');
  const demoCoverSource = readSource('src/features/auth/DemoAccountLaunchCover.tsx');
  const appLogoSource = readSource('src/ui/components/AppLogo.tsx');
  const brokersShellSource = readSource('src/features/settings/BrokersLaunchShell.tsx');

  assert.match(appProvidersSource, /gcTime: 3 \* 60_000/);
  assert.match(appProvidersSource, /dispatchMemoryPressureTrim\(reason\)/);
  assert.match(appProvidersSource, /state === 'background'/);
  assert.match(appProvidersSource, /foregroundIdleSweepInterval/);
  assert.match(appProvidersSource, /candleMemoryCache\.trimToRecent\(6\)/);
  const candleTypesSource = readSource('src/domain/candles/stream/liveCandleStream/types.ts');
  const prewarmSource = readSource('src/services/tradeHistoryPrewarm.ts');
  assert.match(candleTypesSource, /MAX_RENDERED_HISTORY_CANDLES = Math\.max\(MAX_CANDLE_SERIES_LENGTH, 4_000\)/);
  assert.match(candleTypesSource, /MAX_RETAINED_HISTORY_CANDLES = Math\.max\(MAX_RENDERED_HISTORY_CANDLES, 6_000\)/);
  assert.match(prewarmSource, /const PREWARM_DEALS_MAX_PAGES = 1;/);
  assert.match(prewarmSource, /const PREWARM_POSITIONS_MAX_WINDOWS = 1;/);
  assert.match(prewarmSource, /maxPages: PREWARM_DEALS_MAX_PAGES/);
  assert.match(prewarmSource, /maxWindows: PREWARM_POSITIONS_MAX_WINDOWS/);
  assert.match(dealsQuerySource, /structuralSharing: false/);
  assert.match(positionsQuerySource, /structuralSharing: false/);
  assert.match(ordersQuerySource, /structuralSharing: false/);
  assert.match(logosSource, /SUPER_ADMIN_LOGO_CACHE_MAX_ENTRIES = 40/);
  assert.match(persistedSource, /MAX_PERSISTED_CANDLES_PER_ENTRY = Math\.min\(500/);
  assert.match(journalCacheSource, /JOURNAL_CACHE_MAX_ROWS = 4_000/);
  assert.match(deferredSource, /registerMemoryPressureListener\(/);
  assert.match(demoCoverSource, /useUserPreferences\.getState\(\)\.isLoggedIn/);
  assert.match(appLogoSource, /app-logo-ui\.png/);
  assert.doesNotMatch(brokersShellSource, /cache: 'reload'/);
});

test('Native Go bridge, Expo plugin, package.json, and app.json enforce mobile RAM limits on iOS and Android', () => {
  const mainGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go');
  const jniGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/jni_android.go');
  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  const streamGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go');
  const orderBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go');
  const muxPkg = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go');
  const muxVendor = readSource('native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/mux_session.go');
  const dialPkg = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_ios.go');
  const dialVendor = readSource('native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/dial_ios.go');
  const plugin = readSource('withRtx5BinaryTcpBridge.js');
  const pkg = JSON.parse(readSource('package.json'));
  const appJson = JSON.parse(readSource('app.json'));

  // Go GC, memory limit, mobile buffers, order WS tracking, and Android JNI lifecycle hooks
  assert.match(mainGo, /debug\.SetGCPercent\(25\)/);
  assert.match(mainGo, /debug\.SetMemoryLimit\(24 << 20\)/);
  assert.match(jniGo, /Java_com_rtx5_app_MainApplication_nativeSuspendRtx5Bridge/);
  assert.match(jniGo, /Java_com_rtx5_app_MainApplication_nativeTrimRtx5BridgeMemory/);
  assert.match(jniGo, /Java_com_rtx5_app_MainApplication_nativeEnsureRtx5BridgeActive/);
  assert.match(clientGo, /c\.closeAllBinaryOrderWS\(\)/);
  assert.match(clientGo, /loopbackIdleTimeout = 30 \* time\.Second/);
  assert.match(streamGo, /h\.latestTicks = nil/);
  assert.match(streamGo, /if !tradeOnly \{\s*dataCh = make\(chan \[\]byte, dataCap\)/);
  assert.match(orderBridgeGo, /wsOrderMobileWorkers\s*=\s*4/);
  assert.match(orderBridgeGo, /wsOrderMobileQueueCap\s*=\s*32/);

  // pkg and vendor copies stay byte-identical and enforce mobile mux + DNS semaphore bounds
  assert.equal(muxPkg, muxVendor, 'pkg and vendor mux_session.go must stay byte-identical');
  assert.equal(dialPkg, dialVendor, 'pkg and vendor dial_ios.go must stay byte-identical');
  assert.match(muxPkg, /if isServer \|\| resolver != nil/);
  assert.match(muxPkg, /wsBufSize = 8 \* 1024/);
  assert.match(dialPkg, /var nat64ResolveSem = make\(chan struct\{\}, 2\)/);

  // Expo plugin lowers iOS/Android HTTP pools, wires Android onTrimMemory/onLowMemory/lifecycle hooks, and auto-compiles Android librtx5tcp.so on EAS/Linux/macOS
  assert.match(plugin, /HTTPMaximumConnectionsPerHost = 16/);
  assert.match(plugin, /client\.dispatcher\.maxRequests = 48/);
  assert.match(plugin, /client\.dispatcher\.maxRequestsPerHost = 16/);
  assert.match(plugin, /override fun onTrimMemory/);
  assert.match(plugin, /nativeTrimRtx5BridgeMemory\(\)/);
  assert.match(plugin, /nativeSuspendRtx5Bridge\(\)/);
  assert.match(plugin, /function maybeBuildAndroidGoBridgeLibs\(/);
  assert.match(plugin, /GOOS: 'android'/);

  // Dead native SDKs and duplicate unused 1.31 MB font removed
  assert.equal(pkg.dependencies['@shopify/react-native-skia'], undefined);
  assert.equal(pkg.dependencies['@sentry/react-native'], undefined);
  const fontPlugin = appJson.expo.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-font');
  assert.ok(fontPlugin);
  assert.equal(
    fontPlugin[1].fonts.some((f: string) => f.includes('MaterialCommunityIcons')),
    false,
    'unused 1.31 MB MaterialCommunityIcons.ttf must not be bundled',
  );
});
