import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { applyLegacyAndroidLoopbackConnectionCloseHeader } from '../../src/utils/apiLatency';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// =============================================================================
// Issues #1 & #2: RTX5-MOBILE-E (SIGSEGV librtx5tcp +0x363788) &
//                 RTX5-MOBILE-13 (SIGABRT librtx5tcp +0x1d1248)
// =============================================================================
test('Issues #1 & #2: Android native bridge disables Go async preemption and mobile Go server guards panics/Fatalf', () => {
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');
  const goClientSource = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');

  const gebugPos = pluginSource.indexOf('Os.setenv("GODEBUG", "asyncpreemptoff=1", false)');
  const loadLibPos = pluginSource.indexOf('System.loadLibrary("rtx5tcp")');
  assert.ok(gebugPos > 0, 'Android bridge plugin must set GODEBUG=asyncpreemptoff=1');
  assert.ok(loadLibPos > gebugPos, 'GODEBUG=asyncpreemptoff=1 must be set BEFORE System.loadLibrary("rtx5tcp")');

  assert.match(
    goClientSource,
    /if cfg\.Kind == KindMobile[\s\S]*return/,
    'Go clientcore.Run must not call log.Fatalf in mobile shared-library mode',
  );
  assert.match(
    goClientSource,
    /func \(c \*DesktopClient\) serveHTTP\([\s\S]{0,420}defer func\(\)[\s\S]{0,240}recover\(\)/,
    'serveHTTP must recover unexpected panics cleanly',
  );
  assert.match(
    goClientSource,
    /func \(c \*DesktopClient\) serveFastOrderHTTP\([\s\S]{0,420}defer func\(\)[\s\S]{0,240}recover\(\)/,
    'serveFastOrderHTTP must recover unexpected panics cleanly',
  );
});

test('Issues #1 & #2 (OTA mitigation for Play Store #102): legacy Android loopback requests send Connection: close', () => {
  const legacyResult = applyLegacyAndroidLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18404/api/quotes',
    { headers: { Accept: 'application/json' } },
    { platformOs: 'android', hasBridgeLifecycleV2: false },
  );
  assert.deepEqual(legacyResult?.headers, {
    Accept: 'application/json',
    Connection: 'close',
  });

  const legacyFastPort = applyLegacyAndroidLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18414/api/order',
    undefined,
    { platformOs: 'android', hasBridgeLifecycleV2: false },
  );
  assert.deepEqual(legacyFastPort?.headers, { Connection: 'close' });

  const v2Init = { headers: { Accept: 'application/json' } };
  const v2Result = applyLegacyAndroidLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18404/api/quotes',
    v2Init,
    { platformOs: 'android', hasBridgeLifecycleV2: true },
  );
  assert.equal(v2Result, v2Init, 'Android binaries with bridgeContractVersion >= 2 keep loopback keep-alive');

  const externalResult = applyLegacyAndroidLoopbackConnectionCloseHeader(
    'https://webterminal.orrnn.com/api/quotes',
    v2Init,
    { platformOs: 'android', hasBridgeLifecycleV2: false },
  );
  assert.equal(externalResult, v2Init, 'Non-loopback HTTPS requests must remain untouched');

  const iosResult = applyLegacyAndroidLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18404/api/quotes',
    v2Init,
    { platformOs: 'ios', hasBridgeLifecycleV2: false },
  );
  assert.equal(iosResult, v2Init, 'iOS keeps its dedicated loopback helper');
});

// =============================================================================
// Issues #3 & #7: RTX5-MOBILE-B (SIGSEGV facebook::jsi::Value::~Value) &
//                 RTX5-MOBILE-35 (SIGBUS RetainingSerializableStore::~RetainingSerializableStore)
// =============================================================================
test('Issues #3 & #7: legacy Android (<103) isolates Frame-0 Reanimated worklets across Quotes, ActionSheet, RadialMenu, and Sidebar', () => {
  const guardedComponents = [
    'src/features/quotes/QuotesHeaderSearch.tsx',
    'src/features/quotes/QuotesSymbolActionSheet.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/features/chart/components/ChartTapRadialMenu.tsx',
    'src/ui/components/SidebarDrawer.tsx',
  ];

  for (const filePath of guardedComponents) {
    const source = readSource(filePath);
    assert.match(
      source,
      /isAndroidWorkletsTeardownSafe/,
      `${filePath} must gate Reanimated worklets with isAndroidWorkletsTeardownSafe()`,
    );
    assert.match(
      source,
      /Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)/,
      `${filePath} must isolate legacy Android (<103) onto a zero-worklet path`,
    );
  }
});

// =============================================================================
// Issues #4, #5 & #9: RTX5-MOBILE-3, RTX5-MOBILE-R & RTX5-MOBILE-3C
//                     (iOS App Hang Fully / Non Fully Blocked)
// =============================================================================
test('Issues #4, #5 & #9: iOS pauses Sentry AppHang tracking synchronously in ObjC and across memoryWarning, orientation, and idle keyboard events', () => {
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const keyboardHostSource = readSource('src/ui/components/AndroidKeyboardInsetHost.tsx');

  assert.match(pluginSource, /rtx5PauseSentryAppHangTracking/);
  assert.match(pluginSource, /UIApplicationWillResignActiveNotification/);
  assert.match(pluginSource, /UIApplicationDidEnterBackgroundNotification/);
  assert.match(pluginSource, /UISceneWillDeactivateNotification/);
  assert.match(pluginSource, /UISceneDidEnterBackgroundNotification/);
  assert.match(pluginSource, /pauseAppHangTracking/);

  assert.match(
    rootLayoutSource,
    /scheduleTransientResume[\s\S]{0,200}pauseSentryAppHangTracking/,
    'iOS scheduleTransientResume helper must pause Sentry AppHang tracking',
  );
  assert.match(
    rootLayoutSource,
    /registerMemoryPressureListener\([\s\S]{0,200}scheduleTransientResume\(2500\)/,
    'iOS must pause Sentry AppHang tracking transiently during memory-pressure reclamation',
  );
  assert.match(
    rootLayoutSource,
    /Dimensions\.addEventListener\('change'[\s\S]{0,120}scheduleTransientResume\(900\)/,
    'iOS must pause Sentry AppHang tracking transiently across orientation layout settles',
  );

  assert.match(
    keyboardHostSource,
    /chartFooterLotEditorActive\.value === 0 &&\s+chartFooterLotTranslateMode\.value === 0/,
    'iOS keyboard host must short-circuit worklet/tick-pause churn when Chart lot editor is inactive',
  );
});

// =============================================================================
// Issue #6: RTX5-MOBILE-3A (Android Background ANR via WebView JNI postMessage)
// =============================================================================
test('Issue #6: Android background state blocks WebView JS injection and document.hidden postMessage traffic', () => {
  const tradeSoundSource = readSource('src/ui/components/TradeSoundHost.tsx');
  const chartHtmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  assert.match(
    tradeSoundSource,
    /if \(AppState\.currentState !== 'active'\) \{\s*androidAudioStaleRef\.current = true;\s*return;\s*\}/,
    'TradeSoundHost must never injectJavaScript into Chromium WebView while backgrounded',
  );
  assert.match(
    tradeSoundSource,
    /if \(nextState !== 'active'\) \{[\s\S]{0,500}cancelIdleUnmountTimerOnly\(\)/,
    'TradeSoundHost must cancel idle unmount timers on all Android background transitions',
  );

  assert.match(
    chartHtmlSource,
    /function postChartGeometry\(\)[\s\S]{0,260}document\.hidden/,
    'ChartWebViewHtml postChartGeometry must skip postMessage while document.hidden is true',
  );
  assert.match(
    chartScreenSource,
    /if \(!isAppForegroundRef\.current \|\| AppState\.currentState !== 'active'\) \{\s*return;\s*\}[\s\S]{0,60}webViewRef\.current\.injectJavaScript\(chartPaintTransaction\)/,
    'ChartScreen must guard direct live paint injectJavaScript against background state',
  );
  assert.match(
    previewSource,
    /AppState\.currentState !== 'active'[\s\S]{0,200}injectJavaScript/,
    'LiveChartPreview must guard direct injectJavaScript calls when app is not active',
  );
});

// =============================================================================
// Issues #8 & #10: #7911576105 (Android Foreground ANR in syncAndDrawFrame) &
//                  RTX5-MOBILE-3B (Fabric ShadowNode nullptr in FastTabNavigator)
// =============================================================================
test('Issues #8 & #10: FastTabNavigator memoizes SafeArea style, guards nativeProps/low-RAM eager staging, and ErrorBoundary self-heals transient ShadowNode errors', () => {
  const fastTabSource = readSource('src/ui/navigation/FastTabNavigator.tsx');
  const errorBoundarySource = readSource('src/ui/components/ErrorBoundary.tsx');

  assert.match(
    fastTabSource,
    /const safeAreaContainerStyle = useMemo\(/,
    'FastTabNavigator must pass a memoized style to SafeAreaProviderCompat',
  );
  assert.match(
    fastTabSource,
    /committedRouteKeysRef\.current\.delete\(matchingRouteKey\)/,
    'FastTabNavigator must clear stale committedRouteKeysRef entries when a layer ref unmounts',
  );
  assert.match(
    fastTabSource,
    /Platform\.OS === 'android' && shouldConserveDeviceMemory\(\)/,
    'FastTabNavigator must skip eager background staging of hidden tabs on low-memory Android devices',
  );

  assert.match(
    errorBoundarySource,
    /export const isTransientFabricShadowNodeError =/,
    'ErrorBoundary must export transient Fabric ShadowNode classifier',
  );
  assert.match(
    errorBoundarySource,
    /if \(isTransientFabricShadowNodeError\(error\)\) \{[\s\S]{0,600}this\.handleRestart\(\);[\s\S]{0,120}return;[\s\S]{0,400}recordOtaBootCrash/,
    'Transient Fabric ShadowNode remounts must return before tripping OTA Safe Recovery crash counters',
  );

  // Verify the exact classifier regex against the production RTX5-MOBILE-3B message.
  const regexMatch = errorBoundarySource.match(/return (\/[^/\n]+\/i)\.test\(message\);/);
  assert.ok(regexMatch, 'Expected ShadowNode regex literal in ErrorBoundary.tsx');
  const pattern = new RegExp(regexMatch[1].slice(1, -2), 'i');
  assert.equal(
    pattern.test('Exception in HostFunction: Value state is nullptr, expected a ShadowNode reference'),
    true,
  );
  assert.equal(
    pattern.test('Value is not a ShadowNode reference'),
    true,
  );
  assert.equal(pattern.test('TypeError: Cannot read properties of undefined'), false);
});

// =============================================================================
// Follow-up Issues: RTX5-MOBILE-39 (Android Foreground ANR in Choreographer/Fabric),
//                   RTX5-MOBILE-38 (Android Background ANR in ImeFocusController),
//                   RTX5-MOBILE-H  (iOS App Hang 25s / cold-launch & OTA resume race)
// =============================================================================
test('RTX5-MOBILE-39: low-memory Android disables Quotes skeleton Animated.loop and throttles watchlist Fabric flushes to 10Hz', () => {
  const quotesScreenSource = readSource('src/features/quotes/QuotesScreen.tsx');
  const liveQuotesSource = readSource('src/features/quotes/useLiveQuotes.ts');

  assert.match(
    quotesScreenSource,
    /Platform\.OS === 'android' && conserveMemory/,
    'QuoteInitialSkeletonRows must stay static on low-memory Android to avoid 60fps Choreographer ANRs',
  );
  assert.match(
    liveQuotesSource,
    /const CONSERVED_ANDROID_WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS = 100;/,
    'useLiveQuotes must coalesce burst watchlist ticks to 100ms (10Hz) on conserved Android devices',
  );
  assert.match(
    liveQuotesSource,
    /const notifyIntervalMs = resolveWatchlistQuoteNotifyIntervalMs\(\);/,
    'scheduleSymbolNotification must use resolveWatchlistQuoteNotifyIntervalMs()',
  );
});

test('RTX5-MOBILE-38: Android blurs active TextInput on background, clears EditText focus in MainActivity.onPause, and guards deferred focus() calls', () => {
  const rootLayoutSource = readSource('app/_layout.tsx');
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');
  const quotesSearchSource = readSource('src/features/quotes/QuotesHeaderSearch.tsx');
  const loginSource = readSource('app/login.tsx');
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const textLevelSource = readSource('src/features/chart/drawingTools/TextLevelEditOverlay.tsx');

  assert.match(
    rootLayoutSource,
    /if \(Platform\.OS !== 'android'\) \{\s*return undefined;\s*\}\s*const subscription = AppState\.addEventListener\('change', \(nextAppState\) => \{\s*if \(nextAppState !== 'background'\) \{\s*return;\s*\}[\s\S]{0,300}TextInput\.State\?\.currentlyFocusedInput\?\.\(\)/,
    'app/_layout.tsx must blur actively focused TextInput on Android background without unconditional Keyboard.dismiss()',
  );
  assert.match(
    pluginSource,
    /val focused = currentFocus\s*if \(focused is android\.widget\.EditText\) \{\s*focused\.clearFocus\(\)/,
    'MainActivity.onPause must clear EditText focus in O(1) to prevent background IInputMethodManager Binder ANRs',
  );
  assert.match(quotesSearchSource, /if \(AppState\.currentState === 'active'\) \{\s*inputRef\.current\?\.focus\(\);/);
  assert.match(quotesSearchSource, /autoFocus=\{AppState\.currentState === 'active'\}/);
  assert.match(loginSource, /if \(AppState\.currentState === 'active'\) otpInputRef\.current\?\.focus\(\)/);
  assert.ok(
    /if \(AppState\.currentState === 'active'\) \{\s*searchInputRef\.current\?\.focus\(\);/.test(settingsSource) ||
      (/<QuotesHeaderSearch[\s\S]{0,600}inputRef=\{searchInputRef\}/.test(settingsSource) &&
        !/searchInputRef\.current\?\.focus\(/.test(settingsSource)),
    'SettingsScreen must delegate search focus to QuotesHeaderSearch (active-guarded) or guard searchInputRef.current?.focus() with AppState.currentState === active',
  );
  assert.match(textLevelSource, /if \(AppState\.currentState === 'active'\) \{\s*inputRef\.current\?\.focus\(\);/);
  assert.match(textLevelSource, /autoFocus=\{AppState\.currentState === 'active'\}/);
});

test('RTX5-MOBILE-H: iOS pauses AppHang on non-active mount and native memory warning, and OTA launch check honors 2500ms post-resume settle', () => {
  const rootLayoutSource = readSource('app/_layout.tsx');
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');

  assert.match(
    rootLayoutSource,
    /if \(AppState\.currentState !== 'active'\) \{\s*pauseSentryAppHangTracking\(\);\s*\}/,
    'app/_layout.tsx must pause iOS AppHang immediately if mounted while non-active',
  );
  assert.match(
    otaSource,
    /const lastBecameActiveAtRef = useRef<number>/,
    'otaUpdates.ts must track lastBecameActiveAtRef to avoid racing foreground resume',
  );
  assert.match(
    otaSource,
    /const resumeSettleMs = Math\.max\(OTA_CHECK_DELAY_MS, 2500\);[\s\S]{0,260}sinceActiveMs < resumeSettleMs/,
    'runLaunchCheck must wait at least 2500ms after returning to active before calling checkForAvailableUpdate',
  );
  assert.match(
    pluginSource,
    /UIApplicationDidReceiveMemoryWarningNotification[\s\S]{0,220}rtx5PauseSentryAppHangTracking\(\);[\s\S]{0,80}\[self handleMemoryWarning\];/,
    'iOS native loader must pause Sentry AppHang tracking synchronously on memory warning',
  );
});

// =============================================================================
// Global Rule: Zero device / OEM / model / chipset hardcoding in all edited files
// =============================================================================
test('All edited production files contain zero hardcoded device/model/OEM/chipset branches', () => {
  const editedFiles = [
    'withRtx5BinaryTcpBridge.js',
    'android/app/src/main/java/com/rtx5/app/MainActivity.kt',
    'native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go',
    'src/utils/apiLatency.ts',
    'src/utils/otaUpdates.ts',
    'src/ui/components/TradeSoundHost.tsx',
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
    'src/features/chart/drawingTools/TextLevelEditOverlay.tsx',
    'src/ui/components/AndroidKeyboardInsetHost.tsx',
    'app/_layout.tsx',
    'app/login.tsx',
    'src/ui/navigation/FastTabNavigator.tsx',
    'src/ui/components/ErrorBoundary.tsx',
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/quotes/useLiveQuotes.ts',
    'src/features/quotes/QuotesHeaderSearch.tsx',
    'src/features/quotes/QuotesSymbolActionSheet.tsx',
    'src/features/settings/SettingsScreen/SettingsScreen.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/features/chart/components/ChartTapRadialMenu.tsx',
    'src/ui/components/SidebarDrawer.tsx',
  ];

  const forbiddenDeviceTokens =
    /\b(?:moto g54|M2011K2C|SM-M146B|2409BRN2CA|Infinix X6525|itel A667LP|itel A671L|TECNO KJ5|vivo 1921|CPH1909|CPH2695|iPhone 13|iPhone 11|iPhone 14 Plus|SM6225|s5e8535)\b/i;

  for (const filePath of editedFiles) {
    const source = readSource(filePath);
    assert.doesNotMatch(
      source,
      forbiddenDeviceTokens,
      `${filePath} must never hardcode specific device models, OEMs, or chipsets`,
    );
  }
});
