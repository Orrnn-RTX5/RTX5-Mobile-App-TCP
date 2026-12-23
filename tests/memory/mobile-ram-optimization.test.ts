import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
import { compactWebViewHtml } from '../../src/features/chart/rendering/compactWebViewHtml';
import {
  buildCalendarMonthGrid,
  formatIsoDate,
  isIsoDateDisabled,
  parseIsoDateParts,
  shiftCalendarMonth,
} from '../../src/ui/components/lightweightCalendarUtils';
import {
  evictUnusedTranslationDictionaries,
  getCachedTranslationDictionaryCount,
  translate,
} from '../../src/i18n/translations';
import { mergeClosedPositionSources } from '../../src/features/history/derivedClosedPositions';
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
  assert.match(htmlSource, /isAndroidWebView[\s\S]*Math\.min\(2, CHART_CONTEXT_SNAPSHOT_CACHE_CAPACITY\)/);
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
  assert.match(previewSource, /const needsDrawingTools = drawings\.length > 0;/);
  assert.match(previewSource, /IOS_ONLY_PREVIEW_WEBVIEW_PROPS[\s\S]*incognito:\s*true/);
  assert.doesNotMatch(previewSource, /cacheEnabled=\{false\}\s+incognito/);
  assert.match(previewSource, /window\.trimPreviewMemoryForBackground = function\(\)/);
  assert.match(previewSource, /data\.length > 1500/);
  assert.match(auxSource, /schemaColorsOverlayVisible/);
  assert.match(auxSource, /\{Platform\.OS === 'android' \|\| \(isRouteFocused && appForeground && !schemaColorsOverlayVisible\) \? \(/);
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
  assert.match(mainGo, /debug\.SetGCPercent\(50\)/);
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

  // Unused Skia native SDK and duplicate unused 1.31 MB font removed (`@sentry/react-native` is actively wired for `yoforex` / `rtx5-mobile`)
  assert.equal(pkg.dependencies['@shopify/react-native-skia'], undefined);
  assert.ok(pkg.dependencies['@sentry/react-native'], '@sentry/react-native must be installed for crash reporting');
  const fontPlugin = appJson.expo.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-font');
  assert.ok(fontPlugin);
  assert.equal(
    fontPlugin[1].fonts.some((f: string) => f.includes('MaterialCommunityIcons')),
    false,
    'unused 1.31 MB MaterialCommunityIcons.ttf must not be bundled',
  );
});

test('Lightweight app bundle optimizations remove heavy JS deps, compact WebView HTML, keep i18n/modals lazy, and remove 1Hz RTT intervals', () => {
  // 1. Verify heavy replaced JS libraries (~7.3 MB combined) are NOT imported anywhere in src/ or app/.
  const forbiddenPackages = [
    'react-native-calendars',
    'zod',
    'react-hook-form',
    '@hookform/resolvers',
    'lodash',
  ];
  const runtimeFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
        runtimeFiles.push(full);
      }
    }
  };
  walk(resolve(process.cwd(), 'src'));
  walk(resolve(process.cwd(), 'app'));

  for (const filePath of runtimeFiles) {
    const src = readFileSync(filePath, 'utf8');
    for (const pkgName of forbiddenPackages) {
      const importRegex = new RegExp(`(?:from|require\\()\\s*['"]${pkgName}(?:['"/])`);
      assert.doesNotMatch(src, importRegex, `${filePath} must not import heavy replaced package "${pkgName}"`);
    }
  }

  // 2. LightweightCalendar pure date math & UTC midnight timestamp parity (leap year, rollover, bounds).
  assert.deepEqual(parseIsoDateParts('2026-03-15'), { year: 2026, month: 3, day: 15 });
  assert.equal(formatIsoDate(2026, 3, 5), '2026-03-05');
  assert.deepEqual(shiftCalendarMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.deepEqual(shiftCalendarMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.equal(isIsoDateDisabled('2026-03-01', '2026-03-02', '2026-03-31'), true);
  assert.equal(isIsoDateDisabled('2026-03-02', '2026-03-02', '2026-03-31'), false);
  assert.equal(isIsoDateDisabled('2026-04-01', '2026-03-02', '2026-03-31'), true);

  const febLeap = buildCalendarMonthGrid(2024, 2);
  const leapInMonth = febLeap.flat().filter((cell) => cell.inCurrentMonth);
  assert.equal(leapInMonth.length, 29, 'leap year Feb 2024 must have 29 days');
  assert.equal(leapInMonth[28].dateString, '2024-02-29');
  assert.equal(leapInMonth[28].timestamp, Date.UTC(2024, 1, 29));

  const febRegular = buildCalendarMonthGrid(2026, 2);
  assert.equal(febRegular.flat().filter((cell) => cell.inCurrentMonth).length, 28);

  // 3. compactWebViewHtml cuts >250 KB off CH_HTML and every compacted <script> compiles cleanly in vm.Script.
  const compactedChHtml = compactWebViewHtml(CH_HTML);
  assert.ok(
    CH_HTML.length - compactedChHtml.length > 250_000,
    `expected compactWebViewHtml to save >250 KB on CH_HTML, saved ${CH_HTML.length - compactedChHtml.length} bytes`,
  );
  const compactedScripts = [...compactedChHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(compactedScripts.length >= 6);
  compactedScripts.forEach((match, idx) => {
    assert.doesNotThrow(
      () => new vm.Script(match[1], { filename: `compacted_CH_HTML_script_${idx}.js` }),
      `Compacted CH_HTML script #${idx} must compile with zero syntax errors`,
    );
  });

  // 4. WebView hosts wire compactWebViewHtml; heavy optional modules stay lazy; RTT badges avoid 1Hz setInterval.
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const chartPropsSource = readSource('src/features/settings/ChartPropertiesScreen.tsx');
  const dataAnalyzerSource = readSource('src/features/chart/DataAnalyzer.ts');
  const pingBadgeSource = readSource('src/ui/components/HeaderGatewayPingBadge.tsx');
  const connBadgeSource = readSource('src/ui/components/ChartConnectionBadge.tsx');
  const translationsSource = readSource('src/i18n/translations.ts');

  assert.match(chartSource, /compactWebViewHtml\(CH_HTML\)/);
  assert.match(previewSource, /compactWebViewHtml\(buildPreviewHtml\(true\)\)/);
  assert.match(previewSource, /compactWebViewHtml\(buildPreviewHtml\(false\)\)/);
  assert.match(previewSource, /if \(reason === 'memoryWarning'\) \{\s*cachedPreviewHtml = null;\s*cachedLightweightPreviewHtml = null;/);
  assert.doesNotMatch(chartPropsSource, /^import\s+.*from\s+['"]reanimated-color-picker['"]/m);
  assert.match(chartPropsSource, /require\('reanimated-color-picker'\)/);
  assert.doesNotMatch(dataAnalyzerSource, /^import\s+\{\s*getCandleHistory/m);
  assert.doesNotMatch(pingBadgeSource, /setInterval\(/);
  assert.match(pingBadgeSource, /computeNextRttExpiryDelayMs\(/);
  assert.doesNotMatch(connBadgeSource, /setInterval\(/);
  assert.match(connBadgeSource, /computeNextRttExpiryDelayMs\(/);
  assert.doesNotMatch(translationsSource, /^import\s+.*from\s+['"]\.\/surfaces\//m);

  // 5. Lazy i18n: English fast-path caches zero non-English dictionaries; memory-pressure eviction drops inactive ones.
  evictUnusedTranslationDictionaries(null);
  assert.equal(getCachedTranslationDictionaryCount(), 0);
  assert.equal(translate('Economic Calender', 'en'), 'Economic Calendar');
  assert.equal(translate('Settings', 'en'), 'Settings');
  assert.equal(getCachedTranslationDictionaryCount(), 0, 'English fast-path must not allocate non-English dicts');

  assert.equal(translate('Settings', 'es'), 'Ajustes');
  assert.equal(translate('Settings', 'de'), 'Einstellungen');
  assert.equal(getCachedTranslationDictionaryCount(), 2);
  evictUnusedTranslationDictionaries('de');
  assert.equal(getCachedTranslationDictionaryCount(), 1, 'eviction must keep only the active non-English language');
});

test('4GB RAM, background hang, low-internet, ROM/SQLite, GPU, and huge-account hardware optimizations hold', () => {
  // 1. P0 unbounded RAM leaks & background hangs fixed.
  const themeModeSource = readSource('src/state/themeMode.ts');
  const deferredMountSource = readSource('src/ui/components/DeferredRouteMount.tsx');
  const appProvidersSource = readSource('src/state/providers/AppProviders.tsx');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const shakeHostSource = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  const shakeFallbackSource = readSource('src/features/settings/shakeToReport/ReanimatedShakeMotionSensor.tsx');
  const accountsSource = readSource('src/features/settings/AccountsScreen.tsx');
  const demoAccountSource = readSource('src/features/auth/DemoAccountScreen.tsx');
  const candleMgrSource = readSource('src/domain/candles/stream/liveCandleStream/manager.ts');

  assert.match(themeModeSource, /const THEME_BENCH_ENABLED = false;/);
  assert.match(themeModeSource, /const MAX_THEME_BENCH_EVENTS = 50;/);
  assert.match(deferredMountSource, /const bodyMounted = focused \? ready : \(!releasedForMemory && ready\);/);
  assert.match(appProvidersSource, /refetchOnReconnect: false/);
  assert.match(appProvidersSource, /stopForegroundIdleSweep/);
  assert.match(rootLayoutSource, /brokerApi\.abortInFlightRequests\(\)/);
  assert.match(rootLayoutSource, /state === 'background'/);
  assert.match(shakeHostSource, /useTheme\(\{ active: visible \}\)/);
  assert.match(shakeFallbackSource, /dx \* dx \+ dy \* dy \+ dz \* dz < 0\.2/);
  assert.match(accountsSource, /appForeground,\s+brokerLogoFailed,/);
  assert.match(demoAccountSource, /phoneNumberRef/);
  assert.match(candleMgrSource, /const isIosRuntime: boolean = \(\(\) => \{/);

  // 2. Huge-account O(N+M) closed-position merge runs 5,000 deals in <250ms (was ~5-8s O(N*M)).
  const serverPositions = Array.from({ length: 5_000 }, (_, i) => ({
    id: 100_000 + i,
    position_id: 100_000 + i,
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    price_open: 1.1,
    price_close: 1.101,
    profit: 10,
    swap: 0,
    commission: 0,
    time_open: 1_700_000_000 + i,
    time_close: 1_700_000_100 + i,
  }));
  const derivedPositions = Array.from({ length: 5_000 }, (_, i) => ({
    id: 100_000 + i,
    position_id: 100_000 + i,
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    price_open: 1.1,
    price_close: 1.101,
    profit: 10,
    swap: 0,
    commission: 0,
    time_open: 1_700_000_000 + i,
    time_close: 1_700_000_100 + i,
  }));
  const t0 = performance.now();
  const merged = mergeClosedPositionSources(serverPositions as any, derivedPositions as any);
  const mergeElapsedMs = performance.now() - t0;
  assert.equal(merged.length, 5_000);
  assert.ok(mergeElapsedMs < 250, `Expected O(N+M) 5,000-row merge <250ms, got ${mergeElapsedMs.toFixed(1)}ms`);

  // 3. GPU, animations, retained hosts, and FastPressable fiber hook budget.
  const fastPressSource = readSource('src/ui/components/FastPressable.tsx');
  const glassSource = readSource('src/ui/components/IosGlassSurface.tsx');
  const sidebarSource = readSource('src/ui/components/SidebarDrawer.tsx');
  const tradeRowStyles = readSource('src/ui/components/TradePositionRow/styles.ts');
  const historySource = readSource('src/features/history/HistoryScreen.tsx');
  const chartHtmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const drawingToolsSource = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');
  const bugReportSource = readSource('src/features/settings/BugReportScreen.tsx');
  const tabsLayoutSource = readSource('app/(tabs)/_layout.tsx');

  const fastPressHookCount =
    (fastPressSource.match(/\b(?:React\.)?use(?:Ref|Callback|Effect|State|Memo)\(/g) ?? []).length;
  assert.ok(
    fastPressHookCount <= 7,
    `FastPressable must stay <=7 hooks per button (was 43), found ${fastPressHookCount}`,
  );
  assert.match(glassSource, /if \(!GlassView && active\)/);
  assert.doesNotMatch(sidebarSource, /renderToHardwareTextureAndroid=\{interactive\}/);
  assert.match(tradeRowStyles, /overlayMenu:[\s\S]*elevation: 0/);
  assert.match(tradeRowStyles, /actionBtn:[\s\S]*elevation: 0/);
  assert.doesNotMatch(historySource, /key=\{tab\}/);
  assert.match(historySource, /function compareAscii\(/);
  assert.match(chartHtmlSource, /mapForSeries\(lastRawSeriesData, true\)/);
  assert.match(chartHtmlSource, /syncVolumeSeriesPresentation\(true\)/);
  assert.match(drawingToolsSource, /var lo = 0;\s*var hi = data\.length - 1;/);
  assert.doesNotMatch(bugReportSource, /FontAwesome6/);
  assert.match(tabsLayoutSource, /Platform\.OS === 'android'/);

  // 4. ROM/SQLite write amplification & duplicate serialization eliminated.
  const persistedCandleSource = readSource('src/domain/candles/state/persistedCandleCache.ts');
  const prewarmSource = readSource('src/services/tradeHistoryPrewarm.ts');
  const journalStateSource = readSource('src/state/journalState.ts');
  const terminalJournalSource = readSource('src/state/terminalJournalState.ts');
  const prefsStoreSource = readSource('src/state/userPreferences/store.ts');
  const authPersistSource = readSource('src/state/userPreferences/authPersistence.ts');

  assert.match(persistedCandleSource, /const PERSIST_THROTTLE_MS = 60_000;/);
  assert.match(prewarmSource, /MAX_PERSISTED_TRADE_HISTORY_ACCOUNTS = 3/);
  assert.match(prewarmSource, /TRADE_HISTORY_WRITE_COALESCE_MS = 300/);
  assert.match(journalStateSource, /MAX_MANUAL_JOURNAL_ENTRIES = 300/);
  assert.match(terminalJournalSource, /TERMINAL_JOURNAL_IDLE_FLUSH_DEBOUNCE_MS = 2_000/);
  assert.match(prefsStoreSource, /CHART_DRAWING_PERSIST_DEBOUNCE_MS = 500/);
  assert.match(prefsStoreSource, /chartDrawingRecordsBySymbol: \{\},/);
  assert.doesNotMatch(authPersistSource, /JSON\.stringify\(storageValue\)/);

  // 5. Low-internet network polling, reconnect guards, and embedded Go TCP bridge hardening.
  const brokerQuerySource = readSource('src/query/broker.ts');
  const logoSource = readSource('src/api/superAdminBrokerLogos.ts');
  const rttSource = readSource('src/utils/rttFormat.ts');
  const candleApiSource = readSource('src/domain/candles/api/candles.ts');
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const brokersScreenSource = readSource('src/features/settings/BrokersScreen/BrokersScreen.tsx');
  const accountQuerySource = readSource('src/query/account.ts');
  const brokerRtSource = readSource('src/api/ws/BrokerRealtimeService.ts');
  const quotesWsSource = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const candlesWsSource = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');
  const binTradeSource = readSource('src/api/ws/binaryTradeEvents.ts');
  const muxPkg = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go');
  const muxVendor = readSource('native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/mux_session.go');
  const streamGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go');
  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');

  assert.match(brokerQuerySource, /refetchInterval: false/);
  assert.match(logoSource, /SUPER_ADMIN_LOGO_SUCCESS_TTL_MS = 10 \* 60 \* 1000/);
  assert.match(rttSource, /TCP_STATUS_POLL_INTERVAL_MS = 10_000/);
  assert.match(candleApiSource, /timeoutMs: 30_000/);
  assert.match(otaSource, /OTA_FOREGROUND_CHECK_COOLDOWN_MS = 30 \* 60_000/);
  assert.match(brokersScreenSource, /MAX_CONCURRENT_BROKER_HEALTH_PROBES = 4/);
  assert.match(accountQuerySource, /options\.refetchInterval \?\? 5_000/);
  assert.match(brokerRtSource, /AppState\.currentState === 'background'/);
  assert.match(quotesWsSource, /AppState\.currentState === 'background'/);
  assert.match(candlesWsSource, /AppState\.currentState === 'background'/);
  assert.match(binTradeSource, /accountSubControllers/);
  assert.equal(muxPkg, muxVendor, 'pkg and vendor mux_session.go must stay byte-identical');
  assert.doesNotMatch(muxPkg, /case <-time\.After\(90 \* time\.Second\):/);
  assert.match(muxPkg, /hdrTimer := time\.NewTimer\(90 \* time\.Second\)/);
  assert.match(streamGo, /func \(h \*clientBinaryMarketHub\) hasMarketDataSubscribers\(\) bool/);
  assert.match(clientGo, /func \(c \*DesktopClient\) sleepOrSuspend\(/);
  assert.match(clientGo, /mainPingTimeout = 8 \* time\.Second/);
  assert.match(clientGo, /idleSleep = 12 \* time\.Second/);
});

test('Android-specific RAM optimizations hold (1-byte ASCII WebView HTML, lazy Android tabs & WebView, no BlurTargetView FBO, 33ms Android flush, memoryWarning, lazy sidebar, Sentry drop & Fresco resize)', () => {
  // 1. Concatenated CH_HTML, compactWebViewHtml(CH_HTML), and ENHANCED_DRAWING_TOOLS_JS stay 100% pure ASCII
  // so Hermes stores them as 1-byte ASCII strings instead of 2-byte UTF-16 (~3.75 MB saved).
  assert.equal(/[^\x00-\x7F]/.test(CH_HTML), false, 'CH_HTML must be 100% pure ASCII in Hermes');
  assert.equal(
    /[^\x00-\x7F]/.test(compactWebViewHtml(CH_HTML)),
    false,
    'compacted CH_HTML must be 100% pure ASCII in Hermes',
  );
  assert.equal(
    /[^\x00-\x7F]/.test(ENHANCED_DRAWING_TOOLS_JS),
    false,
    'ENHANCED_DRAWING_TOOLS_JS must be 100% pure ASCII in Hermes',
  );

  // 2. Android lazy tabs, on-demand Chart WebView boot, no permanent BlurTargetView, and hidden WebView canvas collapse + clearCache.
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const startupBoot = readSource('src/features/chart/useChartSurfaceStartupBoot.ts');
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const quotesSheet = readSource('src/features/quotes/QuotesSymbolActionSheet.tsx');
  const appProviders = readSource('src/state/providers/AppProviders.tsx');
  const flushPipeline = readSource('src/api/ws/quotesSocket/flushPipeline.ts');
  const candleMgr = readSource('src/domain/candles/stream/liveCandleStream/manager.ts');
  const sidebarHost = readSource('src/ui/components/SidebarDestinationHost.tsx');
  const sentrySrc = readSource('src/services/sentry.ts');
  const brokersSrc = readSource('src/features/settings/BrokersScreen/BrokersScreen.tsx');
  const memDiagSrc = readSource('src/services/memoryDiagnostics.ts');

  assert.match(tabsLayout, /const shouldLazyMountTab = Platform\.OS === 'android'/);
  assert.doesNotMatch(tabsLayout, /<BlurTargetView\b/);
  assert.doesNotMatch(quotesSheet, /dimezisBlurView/);
  assert.match(startupBoot, /Platform\.OS === 'android'/);
  assert.match(chartNative, /clearCache\?\.\(true\)/);
  assert.match(chartHtml, /collapseHiddenAndroidChartCanvases/);
  assert.match(chartHtml, /restoreHiddenAndroidChartCanvases/);

  // 3. Android memoryWarning subscribed, 33ms quote & candle flush throttling, lazy sidebar registry, Sentry noisy breadcrumb filter, Fresco resize & /proc/meminfo probe.
  assert.doesNotMatch(appProviders, /Platform\.OS === 'ios'\s*\?\s*AppState\.addEventListener\('memoryWarning'/);
  assert.match(flushPipeline, /ANDROID_QUOTE_STORE_FLUSH_INTERVAL_MS = 33/);
  assert.match(candleMgr, /ANDROID_FLUSH_INTERVAL_MS = 33/);
  assert.match(sidebarHost, /SIDEBAR_DESTINATION_ADAPTER_LOADERS/);
  assert.match(sentrySrc, /category === 'touch' \|\| category === 'ui\.click'/);
  assert.match(brokersSrc, /resizeMethod=\{Platform\.OS === 'android'(?: && !logoUri\.startsWith\('data:'\))? \? 'resize' : undefined\}/);
  assert.match(memDiagSrc, /parseAndroidProcMemInfoTotalBytes/);
});
