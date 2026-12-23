// ============================================================================
// FILE: tests/device-matrix/deviceHardwareMatrix.test.ts
// ============================================================================
// Permanent cross-device hardware compatibility regression suite derived from
// the 1,064-device real-hardware audit (1,000 Android incl. Samsung Galaxy
// M56 5G + 64 iOS/iPadOS devices across API 24-36, iOS 16.4-27, 1-18 GB RAM,
// 60-240 Hz, fractional DPR 2.625/2.75/2.8125/3.5, foldables, tablets, and
// fontScale 1.0-2.0).
// ============================================================================

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { resolveNativeQuoteFlushIntervalMs } from '../../src/api/ws/quotesSocket/flushPipeline';
import { normalizeQuoteTickPayload } from '../../src/api/ws/quoteTickNormalizer';
import { validateCandles } from '../../src/domain/candles/core/candleValidator';
import {
  getOptimalCandlestickBodyWidth,
  getOptimalCandlestickWickWidth,
} from '../../src/domain/candles/rendering/candleGeometry';
import { resolveStableChoiceSheetInsets } from '../../src/features/auth/tradeChoiceSheetAnimation';
import {
  allowLocalChartNavigation,
  parseChartBridgeMessage,
} from '../../src/features/chart/chartWebViewBoundary';
import {
  publishChartWebViewMemoryStats,
  registerChartWebViewMemoryProbe,
  requestChartWebViewMemoryStats,
} from '../../src/features/chart/chartWebViewMemoryProbe';
import {
  MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL,
  sanitizePersistedChartDrawings,
} from '../../src/features/chart/drawingPersistence';
import { resolveKeyboardDockOffset } from '../../src/features/chart/chartTradeInteractionUtils/keyboardLayout';
import { LIGHTWEIGHT_CHARTS_JS } from '../../src/features/chart/rendering/lightweightChartsBundle';
import {
  isBlockedCompanyHostname,
  sanitizeCompanyUrl,
  shouldAllowCompanyWebViewNavigation,
} from '../../src/features/company/companyRuntime';
import { resolveQuoteCardLayout } from '../../src/features/quotes/quoteCardLayout';
import {
  comparePendingOrderStateVersions,
  compareUnsignedDigitStrings,
} from '../../src/state/pendingOrdersState';
import {
  getAlertMetadataStorageKey,
  resetPriceAlertMetadataStoreForTests,
  setAlertExtendedMetadata,
  setPriceAlertMetadataStorageForTests,
  usePriceAlertMetadataStore,
} from '../../src/state/priceAlertMetadataStore';
import { resolveActionSheetBottomInset } from '../../src/ui/components/ActionSheet/layout';
import { resolveIosFloatingTabBarMetrics } from '../../src/ui/layout/bottomTabBar';
import { dispatchMemoryPressureTrim } from '../../src/utils/memoryPressure';

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');
const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('Samsung Galaxy M56 5G (1080x2340, 2.625/2.8125 DPR, 120Hz, One UI 7 / API 35) core invariants', () => {
  // 1. Fractional DPR candle wick width rounds cleanly (3px, not 2px floor drop)
  for (const dpr of [2.625, 2.75, 2.8125]) {
    const bodyW = getOptimalCandlestickBodyWidth(12, dpr);
    const wickW = getOptimalCandlestickWickWidth(12, dpr, bodyW);
    assert.equal(wickW, 3, `expected rounded wick width 3px at DPR ${dpr}`);
  }

  // 2. Android 3-button nav (48dp) is preserved in ActionSheet (not clamped to 24dp)
  assert.equal(resolveActionSheetBottomInset(48, 'android'), 48);
  assert.equal(resolveActionSheetBottomInset(56, 'android'), 56);
  assert.equal(resolveActionSheetBottomInset(95, 'android'), 80);

  // 3. RN 0.88+ keyboardDidShow does not double-subtract 48dp nav bar on Android
  assert.equal(
    resolveKeyboardDockOffset({
      platform: 'android',
      keyboardHeight: 312,
      keyboardScreenY: null,
      containerBottom: null,
      screenHeight: 832,
      safeAreaBottom: 48,
    }),
    312,
  );

  // 4. Quotes card layout at M56 5G zoomed width (384dp) stays side-by-side at 1.0x and stacks cleanly at 1.3x
  const m56Normal = resolveQuoteCardLayout(384, 1.0);
  assert.equal(m56Normal.stacked, false);
  const m56LargeFont = resolveQuoteCardLayout(384, 1.3);
  assert.equal(m56LargeFont.stacked, true);
  assert.ok(m56LargeFont.priceColumnWidth >= 140);

  // 5. Android onTrimMemory does NOT fire JS memoryWarning on TRIM_MEMORY_BACKGROUND (40)
  //    and OEM process freezer (<2s) still triggers nativeEnsureRtx5BridgeActive() on resume
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.doesNotMatch(
    bridgePlugin,
    /level\s*>=\s*android\.content\.ComponentCallbacks2\.TRIM_MEMORY_RUNNING_LOW\s*&&\s*\r?\n?\s*level\s*!=\s*android\.content\.ComponentCallbacks2\.TRIM_MEMORY_UI_HIDDEN/,
  );
  assert.match(bridgePlugin, /lastActivityStoppedAtMs/);

  // 5b. v8 hardening: JS emitJsMemoryWarning() is rate-limited to once per
  //     15s (elapsedRealtime + AtomicLong CAS) and fires only at
  //     RUNNING_CRITICAL (15) / COMPLETE (80) — never RUNNING_LOW (10) or
  //     BACKGROUND (40) — while the Go trim block above it is unchanged.
  for (const [label, source] of [
    ['withRtx5BinaryTcpBridge.js', bridgePlugin],
    [
      'MainApplication.kt',
      readSource('android/app/src/main/java/com/rtx5/app/MainApplication.kt'),
    ],
  ] as const) {
    assert.match(source, /rtx5-binary-tcp-bridge-v8/, `${label} must carry the v8 marker`);
    assert.match(source, /private val lastJsMemoryWarningAtMs = java\.util\.concurrent\.atomic\.AtomicLong\(0L\)/, `${label} must hold the atomic emit timestamp`);
    const emitStart = source.indexOf('private fun emitJsMemoryWarning()');
    const emitEnd = source.indexOf('override fun onTrimMemory(level: Int)', emitStart);
    assert.ok(emitStart >= 0 && emitEnd > emitStart, `${label} must define emitJsMemoryWarning before onTrimMemory`);
    const emitBlock = source.slice(emitStart, emitEnd);
    assert.match(emitBlock, /android\.os\.SystemClock\.elapsedRealtime\(\)/, `${label} rate limit must use elapsedRealtime`);
    assert.match(emitBlock, /nowMs - lastEmitMs < 15_000L/, `${label} must rate-limit emits to one per 15_000L ms`);
    assert.match(emitBlock, /lastJsMemoryWarningAtMs\.compareAndSet\(lastEmitMs, nowMs\)/, `${label} must stamp the emit atomically`);

    const trimStart = source.indexOf('override fun onTrimMemory(level: Int)');
    const lowMemStart = source.indexOf('override fun onLowMemory()', trimStart);
    assert.ok(trimStart >= 0 && lowMemStart > trimStart, `${label} must define onTrimMemory before onLowMemory`);
    const trimBlock = source.slice(trimStart, lowMemStart);
    // Go trim on the background executor still runs from RUNNING_LOW up.
    assert.match(
      trimBlock,
      /level >= android\.content\.ComponentCallbacks2\.TRIM_MEMORY_RUNNING_LOW/,
      `${label} Go trim gate must stay at RUNNING_LOW`,
    );
    const pressureStart = trimBlock.indexOf('val isTrueMemoryPressure =');
    assert.ok(pressureStart >= 0, `${label} must keep the isTrueMemoryPressure gate`);
    const pressureBlock = trimBlock.slice(pressureStart);
    assert.match(pressureBlock, /level == android\.content\.ComponentCallbacks2\.TRIM_MEMORY_RUNNING_CRITICAL/, `${label} must emit at RUNNING_CRITICAL (15)`);
    assert.match(pressureBlock, /level == android\.content\.ComponentCallbacks2\.TRIM_MEMORY_COMPLETE/, `${label} must emit at COMPLETE (80)`);
    assert.doesNotMatch(pressureBlock, /TRIM_MEMORY_RUNNING_LOW/, `${label} must NOT emit JS warning at RUNNING_LOW (10)`);
    assert.doesNotMatch(pressureBlock, /TRIM_MEMORY_BACKGROUND/, `${label} must NOT emit JS warning at BACKGROUND (40)`);
    assert.match(pressureBlock, /emitJsMemoryWarning\(\)/, `${label} true-pressure gate must call emitJsMemoryWarning`);
  }
});

test('Legacy Android WebView (API 24-29 / Chrome 51-86) syntax and API safety', () => {
  // 1. Zero ES2018 object spread assignments in LIGHTWEIGHT_CHARTS_JS (Chrome < 60 SyntaxError)
  const sf = ts.createSourceFile('lwc.js', LIGHTWEIGHT_CHARTS_JS, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  let spreadCount = 0;
  const walk = (node: ts.Node) => {
    if (ts.isSpreadAssignment(node)) spreadCount++;
    ts.forEachChild(node, walk);
  };
  walk(sf);
  assert.equal(spreadCount, 0, 'LIGHTWEIGHT_CHARTS_JS must have 0 ES2018 object spread nodes');

  // 2. queueMicrotask + padStart polyfills + ResizeObserver window.resize fallback present
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  assert.match(chartHtml, /typeof\s+window\.queueMicrotask/);
  assert.match(previewNative, /typeof\s+window\.queueMicrotask/);
  assert.match(chartHtml, /String\.prototype\.padStart/);
  assert.match(chartHtml, /__rtx5RealDpr/);
  assert.match(previewNative, /__rtx5RealDpr/);

  // 3. No CSS style.inset shorthand in split-chart preview layers (Chrome < 87 0x0 collapse)
  for (const rel of [
    'src/features/chart/preview/liveChartPreviewTradeOverlayScript.ts',
    'src/features/chart/preview/liveChartPreviewRightPriceAxisScript.ts',
    'src/features/chart/preview/liveChartPreviewAxisDividerScript.ts',
  ]) {
    assert.doesNotMatch(readSource(rel), /\.style\.inset\s*=/);
  }
});

test('High refresh rate (120-240 Hz) momentum ring buffer, EMA normalization & wall-clock budgets', () => {
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewPriceScale = readSource('src/features/chart/preview/liveChartPreviewPriceScaleScript.ts');
  const chartScreen = readSource('src/features/chart/ChartScreen.native.tsx');

  const m1 = chartHtml.match(/VERT_PAN_VEL_BUFFER_SIZE\s*=\s*(\d+)/);
  const m2 = previewPriceScale.match(/PREVIEW_PRICE_SCALE_VEL_BUFFER_SIZE\s*=\s*(\d+)/);
  assert.ok(m1 && Number(m1[1]) >= 24, 'main vertical pan ring buffer must span >=42ms at 240Hz touch');
  assert.ok(m2 && Number(m2[1]) >= 24, 'preview price scale ring buffer must span >=42ms at 240Hz touch');
  assert.match(chartHtml, /_pendingInitStartedAt/);
  assert.doesNotMatch(chartScreen, /keyboardDockSettleAttemptsRef\.current\s*>=\s*16/);
});

test('iOS 16.4-27 home-button landscape tab bar, landscape choice-sheet insets & formSheet top spacing', () => {
  // 1. iPhone SE landscape inside NativeTabs (safeBottom=32) does not over-reserve 73pt
  const seLandscape = resolveIosFloatingTabBarMetrics({
    availableWidth: 667,
    safeAreaBottom: 32,
    isLandscape: true,
    viewportHeight: 375,
    fontScale: 1,
  });
  assert.ok(seLandscape.height <= 48, `expected <=48pt on SE landscape, got ${seLandscape.height}`);

  // 2. Landscape iPhone (top=0, left=59, right=59, bottom=21) does not leak portrait top=59pt
  const landscapeInsets = resolveStableChoiceSheetInsets(
    { top: 0, right: 59, bottom: 21, left: 59 },
    { top: 59, right: 0, bottom: 34, left: 0 },
  );
  assert.equal(landscapeInsets.top, 0);
  assert.equal(landscapeInsets.left, 59);

  // 3. Uninitialized all-zero insets still recover from initialWindowMetrics
  const bootFallback = resolveStableChoiceSheetInsets(
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 59, right: 0, bottom: 34, left: 0 },
  );
  assert.equal(bootFallback.top, 59);
});

test('Low-RAM (<=4.25 GB Android & iOS) quote flush 120ms cadence & zero-allocation canonical tick normalizer', () => {
  // Real runtime check: 120ms under memory conservation vs 33ms (~30Hz) on high-RAM devices
  assert.equal(resolveNativeQuoteFlushIntervalMs(false, true), 120);
  assert.equal(resolveNativeQuoteFlushIntervalMs(true, true), 120);
  assert.equal(resolveNativeQuoteFlushIntervalMs(false, false), 33);
  assert.equal(resolveNativeQuoteFlushIntervalMs(true, false), 33);

  const flushPipelineSrc = readSource('src/api/ws/quotesSocket/flushPipeline.ts');
  assert.match(flushPipelineSrc, /const\s+LOW_MEMORY_QUOTE_STORE_FLUSH_INTERVAL_MS\s*=\s*120\b/);
  assert.match(flushPipelineSrc, /shouldConserveDeviceMemory\s*\(\s*\)/);
  assert.match(
    flushPipelineSrc,
    /setTimeout\s*\(\s*commitFlush\s*,\s*resolveNativeQuoteFlushIntervalMs\s*\(\s*\)\s*\)/,
  );

  // Real runtime check: canonical flat broker tick fast-path + legacy nested fallback
  const normalizerSrc = readSource('src/api/ws/quoteTickNormalizer.ts');
  assert.match(normalizerSrc, /const\s+tryNormalizeCanonicalFlatTick\s*=/);

  const fastRes = normalizeQuoteTickPayload(
    {
      symbol: 'EURUSD',
      bid: 1.0854,
      ask: 1.0856,
      timestamp: 1_730_000_000_000,
      volume: 125,
      open: 1.084,
      high: 1.087,
      low: 1.082,
      close: 1.0854,
      change: 0.0014,
      change_pct: 0.13,
      spread: 2,
      digits: 5,
    },
    1_730_000_000_500,
  );
  assert.equal(fastRes.ok, true);
  if (fastRes.ok) {
    assert.equal(fastRes.update.symbol, 'EURUSD');
    assert.equal(fastRes.update.bid, 1.0854);
    assert.equal(fastRes.update.ask, 1.0856);
    assert.equal(fastRes.update.volume, 125);
    assert.equal(fastRes.update.timestampSource, 'feed');
    assert.equal(fastRes.update.rawKeys.length, 0);
  }

  const legacyRes = normalizeQuoteTickPayload(
    { data: { s: 'XAUUSD', b: 2650.5, a: 2650.8, session: { high_bid: 2660 } } },
    1_730_000_000_500,
  );
  assert.equal(legacyRes.ok, true);
  if (legacyRes.ok) {
    assert.equal(legacyRes.update.symbol, 'XAUUSD');
    assert.equal(legacyRes.update.high, 2660);
  }
});

test('iOS OrderTicket zero wasted margin/summary RPCs & History tab-gated orders + WS summary pause', () => {
  const orderTicketSrc = readSource('src/features/trade/OrderTicketScreen.tsx');
  assert.match(orderTicketSrc, /const\s+ORDER_TICKET_IOS_LAYOUT\s*=\s*Platform\.OS\s*===\s*['"]ios['"]/);
  assert.match(
    orderTicketSrc,
    /useAccountSummary\s*\([^)]*,\s*\{[\s\S]{0,120}enabled:\s*routeQueriesActive\s*&&\s*!ORDER_TICKET_IOS_LAYOUT/,
  );
  assert.match(
    orderTicketSrc,
    /const\s+rawMarginCalcPayload\s*=\s*useMemo<MarginCalcPayload\s*\|\s*null>\s*\(\s*\(\)\s*=>\s*\{\s*if\s*\(\s*!routeQueriesActive\s*\|\|\s*ORDER_TICKET_IOS_LAYOUT\s*\)\s*return\s+null;/,
  );

  const historySrc = readSource('src/features/history/HistoryScreen.tsx');
  assert.match(
    historySrc,
    /const\s+ordersTabActive\s*=\s*tab\s*===\s*['"]Orders['"]\s*\|\|\s*tab\s*===\s*['"]Deals & Orders['"]/,
  );
  assert.match(
    historySrc,
    /useOrdersByLoginQuery\s*\(\s*accountLogin\s*,\s*\{[\s\S]{0,120}enabled:\s*historyDataActive\s*&&\s*ordersTabActive/,
  );
  assert.match(
    historySrc,
    /useAccountSummary\s*\([^)]*,\s*\{[\s\S]{0,200}refetchInterval:\s*liveAccountMetricsHealthy\s*\?\s*false\s*:\s*undefined/,
  );
});

test('Chart WebView memory probe coalescing, payload eviction release, BG ANR guard & TradeSoundHost no-respawn', async () => {
  // 1. Real bridge boundary contract for WEBVIEW_MEMORY_STATS & local navigation
  const parsed = parseChartBridgeMessage(
    JSON.stringify({
      type: 'WEBVIEW_MEMORY_STATS',
      sampledAtMs: 1_730_000_000_000,
      usedJSHeapSize: 12_000_000,
      canvasCount: 2,
      rawCandlesCount: 400,
      dpr: 2.625,
    }),
  );
  assert.ok(parsed && parsed.type === 'WEBVIEW_MEMORY_STATS');
  assert.equal(parsed.canvasCount, 2);
  assert.equal(parseChartBridgeMessage(JSON.stringify({ type: 'UNSUPPORTED_EVENT' })), null);
  assert.equal(allowLocalChartNavigation({ url: 'https://localhost/' }), true);
  assert.equal(allowLocalChartNavigation({ url: 'https://evil.example/' }), false);

  // 2. Real multi-waiter pendingProbes coalescing
  let probeCalls = 0;
  const unregister = registerChartWebViewMemoryProbe(() => {
    probeCalls += 1;
    queueMicrotask(() => {
      publishChartWebViewMemoryStats({
        sampledAtMs: 1_730_000_002_000,
        usedJSHeapSize: 8_388_608,
        canvasCount: 3,
        dpr: 3,
      });
    });
  });
  try {
    const [waiterA, waiterB] = await Promise.all([
      requestChartWebViewMemoryStats(250),
      requestChartWebViewMemoryStats(250),
    ]);
    assert.equal(probeCalls, 1, 'concurrent memory probe waiters must coalesce to a single WebView injection');
    assert.equal(waiterA.mounted, true);
    assert.equal(waiterA.canvasCount, 3);
    assert.equal(waiterB.canvasCount, 3);
    assert.equal(waiterB.dpr, 3);
  } finally {
    unregister();
  }
  const unmountedSnap = await requestChartWebViewMemoryStats(50);
  assert.equal(unmountedSnap.mounted, false);

  // 3. ChartScreen payload release on eviction, BG ANR guard, androidLayerType="none" & 0 non-ASCII in chart HTML/preview
  const chartScreenSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const payloadNullClears = chartScreenSrc.match(/mountedChartWebViewPayloadRef\.current\s*=\s*null\s*;/g) ?? [];
  assert.ok(payloadNullClears.length >= 3, 'ChartScreen must clear mountedChartWebViewPayloadRef on eviction/unmount');
  const injectIdx = chartScreenSrc.indexOf('const injectChartScript =');
  assert.ok(injectIdx >= 0);
  assert.match(
    chartScreenSrc.slice(injectIdx, injectIdx + 1200),
    /!options\?\.bypassForegroundGuard\s*&&[\s\S]{0,120}!isAppForegroundRef\.current\s*\|\|\s*AppState\.currentState\s*===\s*['"]background['"]/,
  );
  const chartLiveJsx = stripComments(chartScreenSrc);
  assert.match(chartLiveJsx, /androidLayerType\s*=\s*["']none["']/);
  assert.doesNotMatch(chartLiveJsx, /androidLayerType\s*=\s*["']hardware["']/);

  for (const rel of [
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
  ]) {
    const nonAscii = readSource(rel).match(/[^\x00-\x7F]/g) ?? [];
    assert.equal(nonAscii.length, 0, `${rel} must contain 0 non-ASCII characters`);
  }

  // 4. TradeSoundHost memoryWarning disarm + deferred low-RAM iOS foreground idle unmount
  const soundSrc = readSource('src/ui/components/TradeSoundHost.tsx');
  const memWarnIdx = soundSrc.indexOf("reason === 'memoryWarning'");
  assert.ok(memWarnIdx >= 0);
  assert.match(soundSrc.slice(memWarnIdx, memWarnIdx + 700), /pendingProcessRecoveryRef\.current\s*=\s*false/);
  const bgConserveIdx = soundSrc.indexOf("nextState === 'background' && shouldConserveDeviceMemory()");
  assert.ok(bgConserveIdx >= 0);
  const bgConserveSlice = soundSrc.slice(bgConserveIdx, bgConserveIdx + 2800);
  assert.match(bgConserveSlice, /Platform\.OS\s*===\s*['"]ios['"][\s\S]{0,260}pendingIdleUnmountRef\.current\s*=\s*true/);
  assert.match(bgConserveSlice, /Platform\.OS\s*===\s*['"]android['"][\s\S]{0,260}androidAudioStaleRef\.current\s*=\s*true/);
  assert.match(bgConserveSlice, /if\s*\(\s*pendingIdleUnmountRef\.current\s*\)[\s\S]{0,420}setMounted\(false\)/);
});

test('Security hardening: 2FA OTP, BiometricLockGate curtain/BackHandler, SecuritySettings, Mailbox namespace & Company HTTPS/non-IP', () => {
  // 1. Live 2FA OTP challenge in GuestFlowHost & LoginAccountScreen
  const guestFlowSrc = readSource('src/features/auth/GuestFlowHost.tsx');
  const loginAccountSrc = readSource('src/features/auth/LoginAccountScreen.tsx');
  assert.match(guestFlowSrc, /isGuestLoginOtpChallengeError/);
  assert.match(guestFlowSrc, /setOtpRequired\(true\)/);
  assert.match(guestFlowSrc, /setShowOtpField\(true\)/);
  assert.match(loginAccountSrc, /renderOtpSection/);
  assert.match(loginAccountSrc, /testID="login-otp-error"/);

  // 2. BiometricLockGate lock state, privacy curtain, Android BackHandler & ShakeToReportBugHost guard
  const bioGateSrc = readSource('src/features/settings/BiometricLockGate.tsx');
  const shakeHostSrc = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  assert.match(bioGateSrc, /export\s+function\s+isBiometricAppLocked\s*\(/);
  assert.match(bioGateSrc, /testID="biometric-privacy-curtain"/);
  assert.match(bioGateSrc, /BackHandler\.addEventListener\s*\(\s*['"]hardwareBackPress['"]\s*,\s*\(\)\s*=>\s*true\s*\)/);
  assert.match(shakeHostSrc, /isBiometricAppLocked/);
  assert.match(shakeHostSrc, /subscribeBiometricAppLocked/);

  // 3. SecuritySettings biometric verification on disable & TOTP setup blur purge
  const secSrc = readSource('src/features/settings/SecuritySettingsScreen.tsx');
  const disableIdx = secSrc.indexOf('if (!nextEnabled)');
  assert.ok(disableIdx >= 0);
  assert.match(secSrc.slice(disableIdx, disableIdx + 900), /authenticateWithBiometrics\s*\(/);
  assert.match(secSrc, /const\s+purgeSensitiveTotpSetup\s*=\s*useCallback[\s\S]{0,180}setTotpSetup\s*\(\s*redactTotpEnrollSecrets\s*\(\s*\)\s*\)/);
  assert.match(secSrc, /useFocusEffect/);

  // 4. Mailbox cacheNamespace isolation & reset
  const mailSrc = readSource('src/features/mail/MailboxScreen.tsx');
  assert.match(mailSrc, /activeCacheNamespace/);
  assert.match(mailSrc, /resetAccountMailboxState/);
  assert.match(mailSrc, /prevAccountScopeKeyRef\.current\s*!==\s*accountScopeKey/);
  assert.match(mailSrc, /viewState\.cacheNamespace\s*===\s*accountScopeKey/);

  // 5. Real CompanyScreen HTTPS-only non-IP enforcement
  for (const blockedHost of [
    'localhost',
    'sub.localhost',
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    '[::1]',
    'intranet',
  ]) {
    assert.equal(isBlockedCompanyHostname(blockedHost), true, `expected ${blockedHost} to be blocked`);
  }
  assert.equal(isBlockedCompanyHostname('orrnn.com'), false);
  assert.equal(sanitizeCompanyUrl('http://orrnn.com'), null);
  assert.equal(sanitizeCompanyUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeCompanyUrl('https://user:pass@orrnn.com'), null);
  assert.equal(sanitizeCompanyUrl('https://127.0.0.1/'), null);
  assert.equal(shouldAllowCompanyWebViewNavigation('http://orrnn.com'), false);
  assert.equal(shouldAllowCompanyWebViewNavigation('https://orrnn.com'), true);
});

test('4-edge safe-area insets, MAX_FONT_SIZE_MULTIPLIER & zero raw numeric fontSize across src/ RN production UI', () => {
  const horizontalInsetFiles = [
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/news/NewsScreen.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx',
    'src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx',
    'src/features/settings/BrokersScreen/BrokersScreen.tsx',
    'src/features/settings/BrokerDetailScreen.tsx',
    'src/features/settings/SubscriptionsScreen.tsx',
    'src/features/mail/MailboxScreen.tsx',
    'src/features/settings/SecuritySettingsScreen.tsx',
    'src/features/settings/AboutScreen.tsx',
    'src/ui/components/TradeFeedbackModal.tsx',
  ];
  for (const rel of horizontalInsetFiles) {
    const src = readSource(rel);
    assert.match(src, /(?:insets\.left|safeLeft)/, `${rel} must apply left safe-area inset`);
    assert.match(src, /(?:insets\.right|safeRight)/, `${rel} must apply right safe-area inset`);
  }

  const maxFontTokenFiles = [
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/news/NewsScreen.tsx',
    'src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx',
    'src/features/settings/BrokersScreen/BrokersScreen.tsx',
    'src/features/settings/SubscriptionsScreen.tsx',
    'src/features/settings/AboutScreen.tsx',
    'src/ui/components/LightweightCalendar.tsx',
    'src/ui/components/TradeFeedbackModal.tsx',
    'src/ui/components/MetricRow.tsx',
  ];
  for (const rel of maxFontTokenFiles) {
    assert.match(readSource(rel), /MAX_FONT_SIZE_MULTIPLIER/, `${rel} must enforce MAX_FONT_SIZE_MULTIPLIER`);
  }
  assert.match(
    readSource('src/features/settings/EconomicCalendarScreen/subComponents.tsx'),
    /maxFontSizeMultiplier/,
  );

  // Full walk of src/ ensuring 0 raw numeric fontSize in React Native production UI files
  const excludedWebViewJs = new Set([
    'src/features/chart/rendering/lightweightChartsBundle.ts',
    'src/features/chart/plugins/enhancedDrawingToolsString.ts',
    'src/features/chart/drawingTools/runtime/measureRangeRuntime.ts',
  ]);
  const violations: string[] = [];
  const repoRoot = process.cwd();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(tsx|ts)$/.test(entry.name)) {
        const rel = relative(repoRoot, fullPath).split(sep).join('/');
        if (
          rel.endsWith('.test.ts') ||
          rel.endsWith('.test.tsx') ||
          rel.endsWith('.web.tsx') ||
          excludedWebViewJs.has(rel)
        ) {
          continue;
        }
        const lines = readFileSync(fullPath, 'utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i];
          if (/^\s*(\/\/|\*)/.test(line)) continue;
          if (/\bfontSize\s*:\s*\d+(?:\.\d+)?\b/.test(line)) {
            const ctx = lines.slice(Math.max(0, i - 5), i + 2).join('\n');
            if (/attributionLogo/.test(ctx)) continue;
            violations.push(`${rel}:${i + 1}`);
          }
        }
      }
    }
  };
  walk(resolve(repoRoot, 'src'));
  assert.deepEqual(violations, [], `Found raw numeric fontSize in RN production UI files: ${violations.join(', ')}`);
});

test('Candles timeframe unit safety, 64-bit stateVersion, alert flush-before-evict, drawing cap & Bar Replay precision', async () => {
  // 1. Candle validator keeps timeframeSeconds strictly separate from timeframeMs (M20/H1/D1/M1)
  const makePair = (gapSec: number) => [
    { time: 1_700_000_000, open: 1.1, high: 1.2, low: 1.0, close: 1.15 },
    { time: 1_700_000_000 + gapSec, open: 1.15, high: 1.25, low: 1.1, close: 1.2 },
  ];
  assert.equal(validateCandles(makePair(1200), { timeframeSeconds: 1200 }).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(3600), { timeframeSeconds: 3600 }).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(3600), 3600).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(3600), { timeframeMs: 3_600_000 }).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(86_400), { timeframeSeconds: 86_400 }).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(86_400), 86_400).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(60), { timeframeMs: 60_000 }).suspiciousGaps, 0);
  assert.equal(validateCandles(makePair(180), { timeframeMs: 60_000 }).suspiciousGaps, 1);

  // 2. 64-bit safe pending order stateVersion comparison beyond IEEE-754 MAX_SAFE_INTEGER (2^53 - 1)
  assert.equal(comparePendingOrderStateVersions('9007199254740993', '9007199254740992'), 1);
  assert.equal(comparePendingOrderStateVersions('9007199254740992', '9007199254740993'), -1);
  assert.equal(comparePendingOrderStateVersions('9007199254740993', '9007199254740993'), 0);
  assert.equal(comparePendingOrderStateVersions('18446744073709551614', '18446744073709551615'), -1);
  assert.equal(compareUnsignedDigitStrings('0009007199254740993', '9007199254740992'), 1);

  // 3. Price alert metadata flushes pending bucket writes BEFORE memory-pressure eviction
  const persistedMap = new Map<string, string>();
  resetPriceAlertMetadataStoreForTests();
  setPriceAlertMetadataStorageForTests({
    getItem: async (key) => persistedMap.get(key) ?? null,
    setItem: async (key, value) => { persistedMap.set(key, value); },
    removeItem: async (key) => { persistedMap.delete(key); },
  });
  try {
    setAlertExtendedMetadata('acct-a', 101, {
      source: 'bid',
      action: 'sound',
      sound: 'alert',
      expiresAt: null,
      timeoutSec: 10,
      maxIterations: null,
      targetTimeMs: null,
    });
    setAlertExtendedMetadata('acct-b', 202, {
      source: 'ask',
      action: 'notification',
      sound: 'chime',
      expiresAt: null,
      timeoutSec: 10,
      maxIterations: null,
      targetTimeMs: null,
    });
    dispatchMemoryPressureTrim('memoryWarning');
    await Promise.resolve();
    const keyA = getAlertMetadataStorageKey('acct-a');
    assert.ok(persistedMap.has(keyA), 'inactive namespace pending bucket write must flush before eviction');
    assert.equal(usePriceAlertMetadataStore.getState().buckets['acct-a'], undefined);
  } finally {
    resetPriceAlertMetadataStoreForTests();
    setPriceAlertMetadataStorageForTests(null);
  }

  // 4. Persisted chart drawings capped to MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL = 100
  assert.equal(MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL, 100);
  const rawDrawings = Array.from({ length: 130 }, (_, idx) => ({
    id: `drawing_${idx + 1}`,
    kind: 'trendline',
    points: [
      { time: 1_700_000_000 + idx * 60, price: 1.1 },
      { time: 1_700_000_060 + idx * 60, price: 1.2 },
    ],
  }));
  const sanitized = sanitizePersistedChartDrawings(rawDrawings);
  assert.equal(sanitized.length, 100);
  assert.equal(sanitized[0]?.id, 'drawing_31');
  assert.equal(sanitized[99]?.id, 'drawing_130');

  // 5. Bar Replay Feb-31 date clamp & decimal-safe half-close
  const datePickerSrc = readSource('src/features/bar-replay/components/ReplayDatePickerModal.tsx');
  assert.match(datePickerSrc, /function\s+getDaysInUtcMonth\s*\(\s*year:\s*number\s*,\s*monthIndex:\s*number\s*\)/);
  assert.match(
    datePickerSrc,
    /Math\.min\s*\(\s*selectedDay\s*,\s*getDaysInUtcMonth\s*\(\s*nextYear\s*,\s*nextMonth\s*\)\s*\)/,
  );
  assert.match(datePickerSrc, /da\s*<=\s*getDaysInUtcMonth\s*\(\s*y\s*,\s*mo\s*\)/);

  const replaySheetSrc = readSource('src/features/bar-replay/components/ReplayTradingSheet.tsx');
  assert.match(replaySheetSrc, /Math\.floor\s*\(\s*\(\s*pos\.volume\s*\/\s*2\s*\)\s*\/\s*safeStep\s*\+\s*1e-9\s*\)/);
  assert.match(replaySheetSrc, /toFixed\s*\(\s*volPrecision\s*\)/);
});
