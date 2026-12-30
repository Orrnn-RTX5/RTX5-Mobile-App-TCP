import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { buildChartWebViewHtml } from '../../src/features/chart/rendering/ChartWebViewHtml';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('RTX5-MOBILE-3X (#7921872895): tabs layout avoids Frame-0 Reanimated on Android, flattens imperative setNativeProps styles, and retained hosts skip untouched hidden writes and iOS-only accessibilityElementsHidden on Android', () => {
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const iosGlassLayers = readSource('src/ui/navigation/IosLiquidGlassFastTabLayers.tsx');
  const fastTab = readSource('src/ui/navigation/FastTabNavigator.tsx');
  const timeframeSheet = readSource('src/features/chart/components/ChartTimeframePickerSheet.tsx');
  const sidebarHost = readSource('src/ui/components/SidebarDestinationHost.tsx');
  const chartActionHost = readSource('src/features/chart/ChartActionLaunchHost.tsx');
  const chartTradeFeature = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const economicFilterSheet = readSource(
    'src/features/settings/EconomicCalendarScreen/EconomicEventFiltersSheet.tsx',
  );
  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  const sidebarDrawer = readSource('src/ui/components/SidebarDrawer.tsx');
  const radialMenu = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  // 1. (tabs)/_layout.tsx must not eagerly import react-native-reanimated at module top level.
  assert.doesNotMatch(
    tabsLayout,
    /import[\s\S]{0,120}from\s+['"]react-native-reanimated['"]/,
    'app/(tabs)/_layout.tsx must lazy-load iOS Reanimated tab layers instead of importing react-native-reanimated on Android Frame 0',
  );
  assert.match(tabsLayout, /getIosLiquidGlassFastTabLayers/);
  assert.match(tabsLayout, /FAST_TAB_LAYER_ACTIVE_STYLE/);
  assert.match(tabsLayout, /FAST_TAB_LAYER_INACTIVE_STYLE/);
  assert.match(iosGlassLayers, /from 'react-native-reanimated'/);

  // 2. FastTabNavigator uses flat plain style objects on Android and skips uncommitted routes during force sweeps.
  assert.match(fastTab, /SCENE_LAYER_VISIBLE_OPTIMISTIC_NATIVE_STYLE/);
  assert.match(fastTab, /SCENE_LAYER_HIDDEN_NATIVE_STYLE/);
  assert.match(fastTab, /style:\s*isIos\s*\?[\s\S]{0,120}:\s*SCENE_LAYER_VISIBLE_OPTIMISTIC_NATIVE_STYLE/);
  assert.match(fastTab, /style:\s*isIos\s*\?[\s\S]{0,120}:\s*SCENE_LAYER_HIDDEN_NATIVE_STYLE/);

  // 3. ChartTimeframePickerSheet skips redundant hidden-on-mount setNativeProps tainting.
  assert.match(timeframeSheet, /if \(previousVisible !== null \|\| isVisible\) \{/);

  // 4. SidebarDestinationHost & ChartActionLaunchHost never call setNativeProps during initial hidden ref attach.
  assert.match(sidebarHost, /appliedNativeVisibleRef/);
  assert.match(sidebarHost, /if \(visible\) \{\s*appliedNativeVisibleRef\.current\[destination\] = true;/);
  assert.match(chartActionHost, /appliedNativeVisibleRef/);
  assert.match(chartActionHost, /if \(!visible\) \{\s*return;\s*\}/);

  // 5. Retained hosts guard hidden writes with appliedNativeVisibleRef and omit accessibilityElementsHidden on Android.
  for (const hostPath of [
    'src/features/chart/ChartSettingsHost.tsx',
    'src/features/history/HistoryFilterHost.tsx',
    'src/features/trade/TradePositionActionHost.tsx',
    'src/features/chart/ChartConfigDestinationHost.tsx',
    'src/features/settings/AboutDetailDestinationHost.tsx',
  ]) {
    const src = readSource(hostPath);
    assert.match(src, /appliedNativeVisibleRef/, `${hostPath} must track appliedNativeVisibleRef`);
    assert.match(
      src,
      /Platform\.OS === 'ios' \? \{ accessibilityElementsHidden:/,
      `${hostPath} must gate accessibilityElementsHidden to iOS only`,
    );
  }

  // 6. ChartTradeFeature, EconomicEventFiltersSheet, ActionSheet, SidebarDrawer, and ChartTapRadialMenu gate accessibilityElementsHidden on Android.
  assert.match(
    chartTradeFeature,
    /accessibilityElementsHidden=\{Platform\.OS === 'ios' \? !sheet\.showChartTradeSheet : undefined\}/,
  );
  assert.match(
    economicFilterSheet,
    /if \(Platform\.OS === 'ios'\) \{\s*hostRef\.current\?\.setNativeProps\(\{ pointerEvents: 'none', accessibilityElementsHidden: true \}\);/,
  );
  assert.match(actionSheet, /Platform\.OS === 'ios' \? \{ accessibilityElementsHidden:/);
  assert.match(sidebarDrawer, /Platform\.OS === 'ios' \? \{ accessibilityElementsHidden: true \} : null/);
  assert.match(radialMenu, /Platform\.OS === 'ios' \? \{ accessibilityElementsHidden: true \} : null/);
});

test('RTX5-MOBILE-3W (#7921675835): legacy Android Build #102 routes ShakeSensor, TradePositionRow, LoginAccountChoice, Calendar, VolumeSlider, and BarReplay through zero-worklet implementations', () => {
  const shakeHost = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  const tradeRow = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  const overlayActions = readSource('src/ui/components/TradePositionRow/OverlayActions.tsx');
  const loginAccount = readSource('src/features/auth/LoginAccountScreen.tsx');
  const calendar = readSource('src/ui/components/Calendar/Calendar.tsx');
  const tradeControls = readSource('src/features/chart/components/ChartTradeControls.tsx');
  const replaySelector = readSource('src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx');
  const chartScreen = readSource('src/features/chart/ChartScreen.native.tsx');
  const chartTradeFeature = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const chartLegacyAnim = readSource('src/features/chart/chartLegacyAndroidAnimation.ts');

  // 1. ShakeToReportBugHost lazy-requires ReanimatedShakeMotionSensor only inside the safety gate.
  assert.doesNotMatch(
    shakeHost,
    /import\s+\{\s*ReanimatedShakeMotionSensor\s*\}\s+from\s+['"]\.\/ReanimatedShakeMotionSensor['"]/,
    'ShakeToReportBugHost must lazy-require ReanimatedShakeMotionSensor instead of evaluating it eagerly on Build #102',
  );
  assert.match(shakeHost, /require\('\.\/ReanimatedShakeMotionSensor'\)/);

  // 2. TradePositionRow delegates legacy Android builds to zero-worklet, zero-GestureDetector TradePositionRowLegacyAndroid.
  assert.match(tradeRow, /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return <TradePositionRowLegacyAndroid \{\.\.\.props\} \/>;\s*\}/);
  assert.match(tradeRow, /function TradePositionRowLegacyAndroid/);
  const legacyRowSlice = tradeRow.slice(
    tradeRow.indexOf('function TradePositionRowLegacyAndroid'),
    tradeRow.indexOf('function TradePositionRowPlatformDispatch'),
  );
  assert.match(legacyRowSlice, /PanResponder\.create\(/);
  assert.doesNotMatch(legacyRowSlice, /<GestureDetector|Gesture\.Pan/);
  assert.match(overlayActions, /useRnAnimated\?: boolean/);
  assert.match(overlayActions, /const DrawerContainer = useRnAnimated \? RNAnimated\.View : Animated\.View;/);

  // 3. LoginAccountScreen, Calendar, ChartTradeControls, and ReplayBarSelectorOverlay gate on isAndroidWorkletsTeardownSafe().
  assert.match(loginAccount, /function TradeAccountChoiceSheetLegacyAndroid/);
  assert.match(loginAccount, /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return <TradeAccountChoiceSheetLegacyAndroid/);
  assert.match(calendar, /function CalendarLegacyAndroidViewport/);
  assert.match(calendar, /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return <CalendarLegacyAndroidViewport/);
  assert.match(calendar, /cancelAnimation\(collapseProgress\)/);
  assert.match(calendar, /cancelAnimation\(expandedHeightSV\)/);
  assert.match(calendar, /cancelAnimation\(collapsedOffsetSV\)/);
  assert.match(tradeControls, /function ChartTradeVolumeSliderLegacyAndroid/);
  assert.match(tradeControls, /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return <ChartTradeVolumeSliderLegacyAndroid/);
  assert.match(replaySelector, /const ReplayBarSelectorOverlayLegacyAndroid/);
  assert.match(replaySelector, /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return <ReplayBarSelectorOverlayLegacyAndroid/);

  // 4. ChartScreen.native.tsx + ChartTradeFeature.tsx route the final Reanimated call site
  //    through chartLegacyAndroidAnimation.ts on Android Build #102 (RTX5-MOBILE-1Z / 3X / 3W / B).
  assert.match(chartLegacyAnim, /USE_LEGACY_ANDROID_CHART_ANIM =\s*Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)/);
  assert.match(chartLegacyAnim, /export const ChartAnimatedView:[\s\S]{0,120}USE_LEGACY_ANDROID_CHART_ANIM\s*\?\s*\(RNAnimated\.View/);
  assert.match(chartScreen, /from '\.\/chartLegacyAndroidAnimation'/);
  assert.match(chartScreen, /if \(USE_LEGACY_ANDROID_CHART_ANIM\) \{\s*return Gesture\.Pan\(\)/);
  assert.match(chartScreen, /<ChartAnimatedView/);
  assert.match(chartTradeFeature, /<ChartAnimatedView/);
});

test('RTX5-MOBILE-3Z (#7921896180) & RTX5-MOBILE-3Y (#7921896160): Android avoids synchronous WebView destroy ANRs and disables inactive/immobile RNGH pan recognizers', () => {
  const chartScreen = readSource('src/features/chart/ChartScreen.native.tsx');
  const retainedLazy = readSource('src/features/company/RetainedLazyMount.tsx');
  const companyScreen = readSource('src/features/company/CompanyScreen.tsx');
  const livePreview = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const tradeRow = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');

  // 1. ChartScreen.native.tsx keeps Android Chart WebView mounted on idle & memoryWarning (trims in-place instead of AwContents.destroy),
  //    calls stopLoading before staggered remount, gates symbol-header GestureDetector on isSymbolHeaderMovable,
  //    and disables chartTradeSheetDragGesture when sheet is hidden.
  assert.match(
    chartScreen,
    /if \(Platform\.OS === 'android'\) \{[\s\S]{0,360}cachedChartWebViewPayload = null;[\s\S]{0,160}trimChartWebViewMemoryRef\.current\(true\);[\s\S]{0,60}return;/,
  );
  assert.match(chartScreen, /Platform\.OS === 'android' \|\|\s*!conserveDeviceMemory/);
  assert.match(chartScreen, /webViewRef\.current\?\.stopLoading\?\.\(\);[\s\S]{0,160}setRemountingAndroidWebView\(true\)/);
  assert.match(chartScreen, /isSymbolHeaderMovable \? \(\s*<GestureDetector gesture=\{chartSymbolHeaderDragGesture\}>/);
  assert.match(chartScreen, /Gesture\.Pan\(\)\s*\.enabled\(showChartTradeSheet\)/);

  // 2. RetainedLazyMount keeps Android WebView mounted across idle instead of triggering synchronous Chromium destroy.
  assert.match(retainedLazy, /if \(Platform\.OS === 'android'\) \{\s*return undefined;\s*\}/);

  // 3. CompanyScreen guards hide stopLoading/injectJavaScript with AppState === 'active' and keeps Android WebView mounted under error overlay.
  assert.match(companyScreen, /if \(AppState\.currentState === 'active'\) \{\s*webViewRef\.current\?\.stopLoading\(\);\s*webViewRef\.current\?\.injectJavaScript\(COMPANY_HIDE_VISIBILITY_JS\);/);
  assert.match(companyScreen, /const webViewKey = Platform\.OS === 'android' \? 'android-company-webview' : frameKey;/);
  assert.match(
    companyScreen,
    /if \(webViewRef\.current && \(!hadError \|\| Platform\.OS === 'android'\)\) \{\s*webViewRef\.current\.reload\(\);/,
  );

  // 4. LiveChartPreview staggers Android process-loss remounts (stopLoading -> unmount -> 120ms -> mount).
  assert.match(livePreview, /remountingAndroidPreview/);
  assert.match(livePreview, /scheduleAndroidStaggeredPreviewRemount/);

  // 5. TradePositionRow disables pan recognition when row tab is inactive (RNGH on Reanimated path, activeRef on Legacy Android PanResponder path).
  const enabledActiveMatches = tradeRow.match(/\.enabled\(active\)/g) ?? [];
  assert.ok(
    enabledActiveMatches.length >= 1,
    'Reanimated TradePositionRow must gate Gesture.Pan().enabled(active)',
  );
  assert.match(
    tradeRow,
    /if \(!activeRef\.current \|\| overlayActionLockRef\.current\) return false;/,
    'TradePositionRowLegacyAndroid PanResponder must gate on activeRef.current',
  );
});

test('RTX5-MOBILE-3V (#7921539742): Chart and LiveChartPreview WebViews suppress GPU canvas resizes, setData, and rAFs while document.hidden during Android HardwareRenderer.setStopped, and stay pure ASCII with valid JS', () => {
  const chartHtmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewSrc = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const countdownSrc = readSource('src/features/chart/preview/liveChartPreviewCountdownScript.ts');

  // 1. 100% pure ASCII guarantee.
  assert.equal(/[^\x00-\x7F]/.test(chartHtmlSrc), false, 'ChartWebViewHtml.ts must stay 100% pure ASCII');
  assert.equal(/[^\x00-\x7F]/.test(previewSrc), false, 'LiveChartPreview.native.tsx must stay 100% pure ASCII');
  assert.equal(/[^\x00-\x7F]/.test(countdownSrc), false, 'liveChartPreviewCountdownScript.ts must stay 100% pure ASCII');

  // 2. ChartWebViewHtml suppresses ResizeObserver, window resize, and background GPU canvas trim while document.hidden,
  //    quantizes computeEffectiveDpr() to 0.25 steps, and skips 1x1 collapse on non-conserving Android (RTX5-MOBILE-Z).
  assert.match(chartHtmlSrc, /return Math\.round\(rawEff\*4\)\/4;/);
  assert.match(chartHtmlSrc, /if \(isAndroidWebView && window\.__rtx5ConserveChartMemory !== true\) \{\s*return;\s*\}/);
  assert.match(chartHtmlSrc, /var docHidden = typeof document !== 'undefined' && !!document\.hidden;\s*if \(docHidden \|\| \(!chartRuntimeActive && !_pendingInit\)\) \{\s*_pendingResizeOnResume = true;\s*return;/);
  assert.match(chartHtmlSrc, /var isDocumentHiddenForTrim = typeof document !== 'undefined' && !!document\.hidden;\s*if \(aggressive === true && !chartRuntimeActive && !isDocumentHiddenForTrim\)/);

  // FastTabNavigator SceneLayer disables offscreen alpha compositing around WebView (RTX5-MOBILE-Z).
  const fastTabSrc = readSource('src/ui/navigation/FastTabNavigator.tsx');
  assert.match(fastTabSrc, /ref=\{layerRef\}\s*collapsable=\{false\}\s*needsOffscreenAlphaCompositing=\{false\}/);

  // 3. LiveChartPreview suppresses rAF, resizeChartToHost, and GPU canvas trim while document.hidden, and replays resize on resume.
  assert.match(previewSrc, /window\.__rtx5CancelAllPreviewFrames = function\(\)/);
  assert.match(previewSrc, /if \(typeof document !== 'undefined' && document\.hidden\) \{\s*_pendingPreviewResizeOnResume = true;\s*return;/);
  assert.match(previewSrc, /if \(typeof window\.__rtx5CancelAllPreviewFrames === 'function'\) \{\s*window\.__rtx5CancelAllPreviewFrames\(\);\s*\}\s*return;/);
  assert.match(previewSrc, /if \(_pendingPreviewResizeOnResume\) \{\s*_pendingPreviewResizeOnResume = false;/);

  // 4. Every generated <script> block in ChartWebViewHtml and LiveChartPreview parses cleanly.
  const builtChartHtml = buildChartWebViewHtml({
    symbol: 'EURUSD',
    timeframe: 'M15',
    theme: 'dark',
    chartType: 'candlesticks',
    precision: 5,
    platform: 'android',
  } as any);
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  let chartScriptsChecked = 0;
  while ((match = scriptRe.exec(builtChartHtml)) !== null) {
    if (!match[1].trim()) continue;
    chartScriptsChecked += 1;
    new vm.Script(match[1], { filename: `ChartWebViewHtml:script#${chartScriptsChecked}` });
  }
  assert.ok(chartScriptsChecked >= 1, 'ChartWebViewHtml must produce parseable <script> blocks');

  const previewScriptMatch = previewSrc.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(previewScriptMatch, 'LiveChartPreview.native.tsx must contain inline <script>');
  const syntheticPreviewScript = previewScriptMatch[1].replace(/\$\{[^}]+\}/g, 'null');
  new vm.Script(syntheticPreviewScript, { filename: 'LiveChartPreview:inline-script' });
});

test('RTX5-MOBILE-2M (#7914731782, 1.75.5 follow-up): retained opacity hosts disable offscreen alpha compositing and avoid dormant Android ReactEditText mounts while hidden', () => {
  const offscreenHosts = [
    'src/ui/navigation/ChartTradeSheetPortal.tsx',
    'src/ui/navigation/FastTabNavigator.tsx',
    'src/features/chart/ChartActionLaunchHost.tsx',
    'src/features/chart/ChartConfigDestinationHost.tsx',
    'src/features/chart/ChartSettingsHost.tsx',
    'src/features/history/HistoryFilterHost.tsx',
    'src/features/settings/AboutDetailDestinationHost.tsx',
    'src/features/settings/BrokersLaunchHost.tsx',
    'src/features/trade/TradePositionActionHost.tsx',
    'src/ui/components/SidebarDestinationHost.tsx',
    'src/ui/components/TradeSoundHost.tsx',
    'src/features/chart/components/ChartTradeControls.tsx',
  ];

  for (const hostFile of offscreenHosts) {
    assert.match(
      readSource(hostFile),
      /needsOffscreenAlphaCompositing=\{false\}/,
      `${hostFile} must disable offscreen alpha compositing on Android opacity containers`,
    );
  }

  const tradeFeatureSrc = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  assert.match(
    tradeFeatureSrc,
    /Platform\.OS === 'android' && !sheet\.showChartTradeSheet/,
    'ChartTradeFeature must not mount a dormant Android volume TextInput while the trade sheet is hidden',
  );
  assert.match(
    tradeFeatureSrc,
    /needsOffscreenAlphaCompositing=\{false\}[\s\S]{0,220}styles\.chartTradeSheetLayer/,
    'ChartTradeFeature chartTradeSheetLayer must disable offscreen alpha compositing',
  );
  assert.match(
    tradeFeatureSrc,
    /needsOffscreenAlphaCompositing=\{false\}[\s\S]{0,160}styles\.footerTradeDock/,
    'ChartTradeFeature footerTradeDock must disable offscreen alpha compositing',
  );

  const helpSrc = readSource('src/features/settings/HelpScreen.tsx');
  assert.match(
    helpSrc,
    /Platform\.OS === 'android' && !isScreenFocused/,
    'HelpScreen must not mount a dormant Android search TextInput while hidden in SidebarDestinationHost',
  );
});

test('RTX5-MOBILE-3S (#7921164364): Android never instantiates a brand-new RNCWebView while backgrounded (AwContents AutofillManager Background ANR)', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSrc = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const soundSrc = readSource('src/ui/components/TradeSoundHost.tsx');

  // 1. Staggered Android remount timers re-check AppState === 'active' before mounting a fresh WebView.
  assert.match(
    chartSrc,
    /const scheduleAndroidStaggeredChartRemount = useCallback\(\(\) => \{[\s\S]*if \(AppState\.currentState !== 'active'\) \{\s*pendingChartWebViewRecoveryRef\.current = true;\s*return;\s*\}/,
  );
  assert.match(
    previewSrc,
    /const scheduleAndroidStaggeredPreviewRemount = useCallback\(\(\) => \{[\s\S]*if \(AppState\.currentState !== 'active'\) \{\s*pendingProcessRecoveryRef\.current = true;\s*return;\s*\}/,
  );
  assert.match(
    soundSrc,
    /const scheduleAndroidStaggeredRemount = useCallback\(\(\) => \{[\s\S]*if \(AppState\.currentState !== 'active'\) \{\s*pendingProcessRecoveryRef\.current = true;\s*return;\s*\}/,
  );

  // 2. Initial Android WebView mount defers while backgrounded, then stays latched once mounted.
  assert.match(chartSrc, /const deferAndroidInitialWebViewMount =[\s\S]*!androidInitialWebViewMountedRef\.current[\s\S]*\(!isAppForeground \|\| AppState\.currentState !== 'active'\)/);
  assert.match(chartSrc, /!isWebViewCurrentlyEvicted && !remountingAndroidWebView && !deferAndroidInitialWebViewMount/);
  assert.match(previewSrc, /const deferAndroidInitialPreviewMount =[\s\S]*!androidInitialPreviewMountedRef\.current[\s\S]*\(!appForeground \|\| AppState\.currentState !== 'active'\)/);
  assert.match(previewSrc, /!remountingAndroidPreview && !deferAndroidInitialPreviewMount/);
});

test('RTX5-MOBILE-3Q (#7920976633): conserving low-RAM Android throttles Chart live ticks and skips 60Hz Chromium rAF VSync churn while preserving iOS and flagship Android 60fps', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const chartHtmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  assert.match(
    chartSrc,
    /const conserveAndroidTicks = shouldConserveDeviceMemory\(\);[\s\S]*conserveAndroidTicks \? 120 : 66[\s\S]*const restingTickIntervalMs = conserveAndroidTicks \? 100 : 33;/,
    'ChartScreen must pace conserving Android live ticks to 100ms resting / 120ms touch while keeping 33ms/66ms on flagship Android and iOS',
  );
  assert.match(
    chartHtmlSrc,
    /function schedulePendingTickFlush\(\) \{[\s\S]*tickFlushFallbackHandle = setTimeout\(\s*flushPendingTick,\s*LIVE_TICK_FLUSH_FALLBACK_MS\s*\);[\s\S]*if \(isAndroidWebView && window\.__rtx5ConserveChartMemory === true\) \{\s*return;\s*\}[\s\S]*tickFlushHandle = requestAnimationFrame\(flushPendingTick\);/,
    'ChartWebViewHtml must skip 60Hz rAF on conserving Android while keeping LIVE_TICK_FLUSH_FALLBACK_MS and iOS/flagship rAF intact',
  );
});

test('RTX5-MOBILE-Y (#7905619392), 1X (#7909669362) & 2R (#7915379320, 1.75.5 follow-up): Android disables react-native-screens enableFreeze and sets freezeOnBlur: false on every Android Stack route option', () => {
  const layoutSrc = readSource('app/_layout.tsx');

  // Keep enableFreeze(true) on iOS only; Android Fabric must disable global screen freezing.
  assert.match(
    layoutSrc,
    /if \(Platform\.OS === 'ios'\) \{\s*enableFreeze\(true\);\s*\} else \{\s*enableFreeze\(false\);\s*\}/,
  );

  // Every Android Stack route option that overrides defaults must explicitly set freezeOnBlur: false.
  assert.match(layoutSrc, /const historyFilterSheetOptions =[\s\S]{0,650}presentation: 'containedTransparentModal' as const,\s*gestureEnabled: false,\s*freezeOnBlur: false,/);
  assert.match(layoutSrc, /const orderTicketSheetOptions =[\s\S]{0,800}presentation: 'containedTransparentModal' as const,\s*gestureEnabled: false,\s*freezeOnBlur: false,/);
  assert.match(layoutSrc, /const sidebarDetailScreenOptions =[\s\S]{0,800}presentation: 'containedTransparentModal' as const,\s*gestureEnabled: false,\s*freezeOnBlur: false,/);
  assert.match(layoutSrc, /const sidebarHeaderScreenOptions =[\s\S]{0,800}presentation: 'containedTransparentModal' as const,\s*gestureEnabled: false,\s*freezeOnBlur: false,/);
});

test('RTX5-MOBILE-3 (#7881172415) & RTX5-MOBILE-H (#7903032228, 1.75.5 iOS Low Power Mode cold-launch hangs): iOS pauses AppHang across 4000ms cold-launch settle and delays initial OTA manifest probe past 3500ms', () => {
  const layoutSrc = readSource('app/_layout.tsx');
  const otaSrc = readSource('src/utils/otaUpdates.ts');

  assert.match(
    layoutSrc,
    /pauseIosColdLaunchAppHangRef\.current = \(\) => \{[\s\S]{0,180}scheduleTransientResume\(4000\);/,
  );
  assert.match(
    layoutSrc,
    /ensureSentryInitialized\(\);\s*if \(Platform\.OS === 'ios'\) \{\s*pauseIosColdLaunchAppHangRef\.current\?\.\(\);\s*\}/,
  );
  assert.match(otaSrc, /const OTA_LAUNCH_CHECK_SETTLE_DELAY_MS = 3500;/);
  assert.match(
    otaSrc,
    /const baseLaunchCheckDelayMs = Math\.max\(OTA_CHECK_DELAY_MS, OTA_LAUNCH_CHECK_SETTLE_DELAY_MS\);/,
  );
});

test('RTX5-MOBILE-1W (#7909489898, 1.75.5 Android background LOW_MEMORY ANR): AppProviders skips redundant background memoryWarning trims once Android has already trimmed during the current background session', () => {
  const providersSrc = readSource('src/state/providers/AppProviders.tsx');

  assert.match(providersSrc, /let androidBackgroundTrimCompleted = false;/);
  assert.match(
    providersSrc,
    /if \(Platform\.OS === 'android' && AppState\.currentState !== 'active'\) \{\s*if \(androidBackgroundTrimCompleted\) \{\s*return;\s*\}\s*androidBackgroundTrimCompleted = true;\s*\}/,
  );
  assert.match(
    providersSrc,
    /\} else if \(state === 'active'\) \{\s*clearAndroidBackgroundTrimTimer\(\);\s*androidBackgroundTrimCompleted = false;/,
  );
});

test('RTX5-MOBILE-4D (#7923574972): all 4 Android WebViews and useChartSurfaceStartupBoot block background RNCWebView.<init> preallocation via immediate AppState guards', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const bootSrc = readSource('src/features/chart/useChartSurfaceStartupBoot.ts');
  const previewSrc = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const companySrc = readSource('src/features/company/CompanyScreen.tsx');
  const soundSrc = readSource('src/ui/components/TradeSoundHost.tsx');

  assert.match(chartSrc, /androidImmediateAppActive/);
  assert.match(chartSrc, /if \(Platform\.OS === 'android' && AppState\.currentState !== 'active'\) \{\s*return undefined;\s*\}/);
  assert.match(chartSrc, /!androidImmediateAppActive \|\| \(!isAppForeground \|\| AppState\.currentState !== 'active'\)/);

  assert.match(bootSrc, /allowAndroidActivePrewarm/);
  assert.match(bootSrc, /AppState\.currentState === 'active'/);

  assert.match(previewSrc, /androidImmediatePreviewActive/);
  assert.match(previewSrc, /!androidImmediatePreviewActive \|\| \(!appForeground \|\| AppState\.currentState !== 'active'\)/);

  assert.match(companySrc, /androidInitialCompanyWebViewMountedRef/);
  assert.match(companySrc, /deferAndroidInitialCompanyWebViewMount/);
  assert.match(companySrc, /&& !deferAndroidInitialCompanyWebViewMount;/);

  assert.match(soundSrc, /androidInitialAudioWebViewMountedRef/);
  assert.match(
    soundSrc,
    /Platform\.OS === 'android' &&\s*!androidInitialAudioWebViewMountedRef\.current &&\s*AppState\.currentState !== 'active'/,
  );
});

test('RTX5-MOBILE-4F (#7923670166): iOS WKWebViews disable keyboard accessory / WebKit text-interaction cleanUpInteraction hangs', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSrc = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const soundSrc = readSource('src/ui/components/TradeSoundHost.tsx');
  const companySrc = readSource('src/features/company/CompanyScreen.tsx');
  const chartHtmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  for (const [name, src] of [
    ['ChartScreen.native.tsx', chartSrc],
    ['LiveChartPreview.native.tsx', previewSrc],
    ['TradeSoundHost.tsx', soundSrc],
  ]) {
    assert.match(src, /hideKeyboardAccessoryView:\s*true/, `${name} must disable iOS WKWebView keyboard accessory view`);
    assert.match(src, /keyboardDisplayRequiresUserAction:\s*true/, `${name} must set keyboardDisplayRequiresUserAction on iOS`);
  }

  assert.match(companySrc, /IOS_ONLY_COMPANY_WEBVIEW_PROPS/);
  assert.match(companySrc, /contentInsetAdjustmentBehavior:\s*'never'/);
  assert.match(companySrc, /\{\.\.\.IOS_ONLY_COMPANY_WEBVIEW_PROPS\}/);
  assert.match(chartHtmlSrc, /html, body \{[^}]*-webkit-touch-callout:\s*none;\s*-webkit-user-select:\s*none;\s*user-select:\s*none;/);
});

test('RTX5-MOBILE-4C (#7923421409): offline NETWORK_LOST resume skips non-loopback OkHttp/Okio WebSocket & recovery storms', () => {
  const layoutSrc = readSource('app/_layout.tsx');
  const quotesWsSrc = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const accountWsSrc = readSource('src/api/ws/accountSocket.ts');
  const legacyWsSrc = readSource('src/api/ws/socket.ts');

  assert.match(layoutSrc, /if \(!isLinkDownNetwork\(\)\) \{\s*recovery\.request\(\);\s*\}/);
  assert.match(layoutSrc, /if \(AppState\.currentState !== 'active' \|\| isTimedFetchOtaReloadQuiesced\(\) \|\| isLinkDownNetwork\(\)\)/);
  assert.match(quotesWsSrc, /if \(!isLoopbackBridgeUrl\(nextUrl\) && isLinkDownNetwork\(\)\) \{\s*this\.attemptReconnect\(\);\s*return;\s*\}/);
  assert.match(accountWsSrc, /if \(!isLoopbackBridgeUrl\(wsUrl\) && isLinkDownNetwork\(\)\) \{\s*this\.attachNetInfoReconnectListener\(session\);\s*return;\s*\}/);
  assert.match(legacyWsSrc, /if \(!isLoopbackBridgeUrl\(wsUrl\) && isLinkDownNetwork\(\)\) \{\s*this\.attemptReconnect\(identity\);\s*return;\s*\}/);
});

test('RTX5-MOBILE-4G (#7923843018), RTX5-MOBILE-25 (#7910319395) & RTX5-MOBILE-29 (#7911576105): OTA prefetch cooldown, conserving Android settle, and ultra-low-RAM GC relief', () => {
  const otaSrc = readSource('src/utils/otaUpdates.ts');
  const layoutSrc = readSource('app/_layout.tsx');
  const recoverySrc = readSource('src/services/foregroundSessionRecovery.ts');
  const quotesLiveSrc = readSource('src/features/quotes/useLiveQuotes.ts');

  assert.match(otaSrc, /export const OTA_CONSERVED_ANDROID_SILENT_STAGE_DELAY_MS = 20_000;/);
  assert.match(otaSrc, /export const OTA_CONSERVED_FOREGROUND_SILENT_STAGE_DELAY_MS = 20_000;/);
  assert.match(otaSrc, /export const OTA_PREFETCH_DECISION_COOLDOWN_MS = 15_000;/);
  assert.match(otaSrc, /!options\?\.bypassCooldown &&\s*lastPrefetchDecisionAtRef\.current > 0 &&\s*nowMs - lastPrefetchDecisionAtRef\.current < OTA_PREFETCH_DECISION_COOLDOWN_MS/);
  assert.match(otaSrc, /OTA_CONSERVED_FOREGROUND_SILENT_STAGE_DELAY_MS/);

  assert.match(layoutSrc, /const effectiveDelayMs = shouldConserveDeviceMemory\(\) \? delayMs \* 2 : delayMs;/);
  assert.match(layoutSrc, /refreshDelayMs:\s*\(\) => \(Platform\.OS === 'android' && shouldConserveDeviceMemory\(\) \? 550 : 120\)/);
  assert.match(recoverySrc, /refreshDelayMs\?: number \| \(\(\) => number\);/);

  assert.match(quotesLiveSrc, /ULTRA_LOW_RAM_ANDROID_WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS = 200;/);
  assert.match(quotesLiveSrc, /budgetScale <= 0\.35/);
});

test('RTX5-MOBILE-4E (#7923605635) / 46 / 41 / B: legacy Android (< 103) executes zero RNGH GestureDetector mounts, zero SidebarDrawerReanimated mounts, and zero reanimated-color-picker loads', () => {
  const sidebarSrc = readSource('src/ui/components/SidebarDrawer.tsx');
  const tradeControlsSrc = readSource('src/features/chart/components/ChartTradeControls.tsx');
  const replaySelectorSrc = readSource('src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx');
  const calendarSrc = readSource('src/ui/components/Calendar/Calendar.tsx');
  const chartTradeFeatureSrc = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const chartScreenSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const chartPropsSrc = readSource('src/features/settings/ChartPropertiesScreen.tsx');

  // 1. SidebarDrawer routes legacy Android < 103 to zero-worklet, zero-GestureDetector SidebarDrawerLegacyAndroid.
  const gateSlice = sidebarSrc.slice(
    sidebarSrc.indexOf('function SidebarDrawerLazyLegacyAndroidGate'),
    sidebarSrc.indexOf('const SidebarDrawerReanimated'),
  );
  assert.match(gateSlice, /return <SidebarDrawerLegacyAndroid/);
  assert.doesNotMatch(gateSlice, /<SidebarDrawerReanimated/);
  const legacySidebarSlice = sidebarSrc.slice(
    sidebarSrc.indexOf('const SidebarDrawerLegacyAndroid'),
    sidebarSrc.indexOf('function makeStyles('),
  );
  assert.match(legacySidebarSlice, /PanResponder\.create\(/);
  assert.doesNotMatch(legacySidebarSlice, /useSharedValue|useAnimatedStyle|useAnimatedProps|withTiming|<GestureDetector|accessibilityElementsHidden/);

  // 2. ChartTradeVolumeSliderLegacyAndroid uses PanResponder (zero GestureDetector).
  const legacySliderSlice = tradeControlsSrc.slice(
    tradeControlsSrc.indexOf('function ChartTradeVolumeSliderLegacyAndroid'),
    tradeControlsSrc.indexOf('export function ChartTradeVolumeSlider'),
  );
  assert.match(legacySliderSlice, /PanResponder\.create\(/);
  assert.doesNotMatch(legacySliderSlice, /<GestureDetector|Gesture\.Pan/);

  // 3. ReplayBarSelectorOverlayLegacyAndroid uses PanResponder (zero GestureDetector).
  const legacyReplaySlice = replaySelectorSrc.slice(
    replaySelectorSrc.indexOf('const ReplayBarSelectorOverlayLegacyAndroid'),
    replaySelectorSrc.indexOf('export const ReplayBarSelectorOverlay:'),
  );
  assert.match(legacyReplaySlice, /PanResponder\.create\(/);
  assert.doesNotMatch(legacyReplaySlice, /<GestureDetector|Gesture\.Pan/);

  // 4. Calendar avoids mounting GestureDetector on legacy Android < 103.
  assert.match(calendarSrc, /useLegacyAndroidCalendarGesture/);
  assert.match(calendarSrc, /legacyCollapsePanResponder/);

  // 5. ChartTradeFeature & ChartScreen route legacy Android drag handles through PanResponder (zero GestureDetector).
  assert.match(chartTradeFeatureSrc, /USE_LEGACY_ANDROID_CHART_ANIM && sheet\.chartTradeSheetDragPanHandlers/);
  assert.match(chartScreenSrc, /const chartTradeSheetDragPanHandlers = useMemo/);
  assert.match(chartScreenSrc, /const symbolHeaderLegacyPanHandlers = useMemo/);
  assert.match(chartScreenSrc, /if \(USE_LEGACY_ANDROID_CHART_ANIM\) \{\s*return isSymbolHeaderMovable && symbolHeaderLegacyPanHandlers/);

  // 6. ChartPropertiesScreen never requires reanimated-color-picker on legacy Android < 103.
  assert.match(chartPropsSrc, /useLegacyAndroidZeroWorkletColorPicker =\s*Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)/);
  assert.match(chartPropsSrc, /activeColorKey !== null && !useLegacyAndroidZeroWorkletColorPicker\s*\?\s*getReanimatedColorPicker\(\)\s*:\s*null/);
  assert.match(chartPropsSrc, /LEGACY_ANDROID_COLOR_SWATCHES/);
});

test('RTX5-MOBILE-2S (#7915816247), RTX5-MOBILE-Y (#7905619392), RTX5-MOBILE-4A (#7922944079) & RTX5-MOBILE-3 (#7881172415): OTA eliminates post-download duplicate Checking for update and applies 20s conserving settle across Android & iOS', () => {
  const otaSrc = readSource('src/utils/otaUpdates.ts');

  // 1. NetInfo 2.5s settle callback never falls through to checkForAvailableUpdate('retry') when a download just finished.
  assert.match(
    otaSrc,
    /if \(needsSilentStageRetry\) \{\s*if \(!isCurrentTargetStaged\(\)\) \{\s*void tryStartSilentBackgroundPrefetch\(\);\s*return;\s*\}[\s\S]{0,260}if \(!needsOfflineCheckRetry\) \{\s*return;\s*\}\s*\}\s*if \(needsOfflineCheckRetry\) \{\s*void checkForAvailableUpdate\('retry'\);\s*\}/,
  );

  // 2. Automatic foreground/retry checks skip redundant Updates.checkForUpdateAsync when
  // THIS session already downloaded and staged the current bundle (while keeping launch checks active).
  assert.match(
    otaSrc,
    /reason !== 'manual' &&\s*reason !== 'launch' &&\s*OTA_SILENT_BACKGROUND_AUTO_APPLY &&\s*prefetchedReadyRef\.current &&\s*isCurrentTargetStaged\(\)/,
  );

  // 3. Universal conserving foreground settle (20s) covers both Android and iOS low-RAM devices (not Android-only).
  assert.match(
    otaSrc,
    /const stageDelayMs = shouldDeferSilentOtaPrefetch\(\)\s*\?\s*Math\.max\(\s*OTA_CONSERVED_SILENT_STAGE_DELAY_MS,\s*OTA_CONSERVED_FOREGROUND_SILENT_STAGE_DELAY_MS,\s*\)\s*:\s*OTA_CONSERVED_SILENT_STAGE_DELAY_MS;/,
  );
});

test('RTX5-MOBILE-3C (#7917867430, iOS 1.87.2): ChartScreen skips keyboard layout work while hidden and deduplicates back-to-back iOS keyboard height notifications', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const actionSheetSrc = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');

  // 1. ChartScreen ignores global keyboard show/changeFrame events while hidden behind another tab/screen.
  assert.match(
    chartSrc,
    /const showSub = Keyboard\.addListener\(showEvent, \(event\) => \{[\s\S]{0,520}if \(!isScreenFocusedRef\.current\) \{\s*return;\s*\}/,
  );
  assert.match(
    chartSrc,
    /const hideSub = Keyboard\.addListener\(hideEvent, \(event\) => \{\s*if \(\s*!isScreenFocusedRef\.current &&\s*keyboardFrameRef\.current\.height === 0 &&\s*!footerLotEditorActiveRef\.current\s*\) \{\s*return;\s*\}/,
  );
  assert.match(
    chartSrc,
    /if \(!isScreenFocusedRef\.current \|\| !chartTradeCommentFocusedRef\.current\) return;/,
  );

  // 2. Deduplicates unchanged (< 1px) consecutive keyboard heights on both ChartScreen and ActionSheet.
  assert.match(chartSrc, /const heightUnchanged = prevHeight > 0 && Math\.abs\(nextHeight - prevHeight\) < 1;/);
  assert.match(chartSrc, /setKeyboardVisibleHeight\(\(prev\) => \(Math\.abs\(prev - nextHeight\) < 1 \? prev : nextHeight\)\);/);
  assert.match(actionSheetSrc, /if \(lastKeyboardHeight > 0 && Math\.abs\(lastKeyboardHeight - nextKeyboardHeight\) < 1\) \{\s*return;\s*\}/);
});

test('RTX5-MOBILE-C (#7901561802, iOS 1.87.1) & RTX5-MOBILE-Y (#7905619392, Android 1.87.1): primary iOS ScrollViews/FlatLists disable automatic contentInset loops and Android radial menu omits iOS-only accessibilityElementsHidden', () => {
  const insetProtectedFiles = [
    'src/ui/components/Screen.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/ui/components/SidebarDrawer.tsx',
    'src/features/trade/OrderTicketIosLayout.tsx',
    'src/features/trade/OrderTicketScreen.tsx',
    'src/features/trade/ModifyPositionScreen.tsx',
    'src/features/modify-position/ModifyPositionModal.tsx',
    'src/features/trade/PendingOrderScreen.tsx',
    'src/features/chart/components/ChartTradeFeature.tsx',
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/settings/ChartPropertiesScreen.tsx',
    'src/features/settings/SettingsScreen/SettingsScreen.tsx',
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/quotes/QuotesSymbolActionSheet.tsx',
    'src/features/settings/AccountsScreen.tsx',
    'src/features/settings/BrokersScreen/BrokersScreen.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx',
    'src/features/news/NewsScreen.tsx',
    'src/features/mail/MailboxScreen.tsx',
    'src/features/auth/LoginAccountScreen.tsx',
    'src/ui/components/Calendar/Calendar.tsx',
  ];

  for (const file of insetProtectedFiles) {
    const src = readSource(file);
    assert.match(src, /contentInsetAdjustmentBehavior="never"/, `${file} must set contentInsetAdjustmentBehavior="never"`);
    assert.match(src, /automaticallyAdjustContentInsets=\{false\}/, `${file} must set automaticallyAdjustContentInsets={false}`);
  }

  const radialSrc = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  assert.match(radialSrc, /Platform\.OS === 'ios' \? \{ accessibilityElementsHidden: !visible \} : null/);
});

test('RTX5-MOBILE-3X/3W/3Z/3Y/3V/2M/3S/3R/3Q/Y/1X/2R/1W/3/H/4G/4D/4C/4F/4B/29/2S/4A/1F/46/2H/3C/41/Z/27/C/4E/1Y universal device-neutrality guard: zero touched production files hardcode affected device models, OEMs, chipsets, or OS build IDs', () => {
  const touchedFiles = [
    'app/_layout.tsx',
    'app/(tabs)/_layout.tsx',
    'src/utils/otaUpdates.ts',
    'src/state/providers/AppProviders.tsx',
    'src/services/foregroundSessionRecovery.ts',
    'src/api/ws/quotesSocket/QuotesWebSocketService.ts',
    'src/api/ws/accountSocket.ts',
    'src/api/ws/socket.ts',
    'src/features/quotes/useLiveQuotes.ts',
    'src/features/chart/useChartSurfaceStartupBoot.ts',
    'src/ui/navigation/IosLiquidGlassFastTabLayers.tsx',
    'src/ui/navigation/FastTabNavigator.tsx',
    'src/ui/navigation/ChartTradeSheetPortal.tsx',
    'src/features/chart/components/ChartTimeframePickerSheet.tsx',
    'src/features/chart/ChartSettingsHost.tsx',
    'src/features/history/HistoryFilterHost.tsx',
    'src/features/trade/TradePositionActionHost.tsx',
    'src/features/chart/ChartConfigDestinationHost.tsx',
    'src/features/settings/AboutDetailDestinationHost.tsx',
    'src/ui/components/SidebarDestinationHost.tsx',
    'src/features/chart/ChartActionLaunchHost.tsx',
    'src/features/settings/BrokersLaunchHost.tsx',
    'src/features/settings/HelpScreen.tsx',
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/quotes/QuotesSymbolActionSheet.tsx',
    'src/features/chart/components/ChartTapRadialMenu.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicEventFiltersSheet.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx',
    'src/features/settings/ChartPropertiesScreen.tsx',
    'src/features/settings/SettingsScreen/SettingsScreen.tsx',
    'src/features/settings/AccountsScreen.tsx',
    'src/features/settings/BrokersScreen/BrokersScreen.tsx',
    'src/features/trade/OrderTicketIosLayout.tsx',
    'src/features/trade/OrderTicketScreen.tsx',
    'src/features/trade/ModifyPositionScreen.tsx',
    'src/features/modify-position/ModifyPositionModal.tsx',
    'src/features/trade/PendingOrderScreen.tsx',
    'src/features/news/NewsScreen.tsx',
    'src/features/mail/MailboxScreen.tsx',
    'src/ui/components/Screen.tsx',
    'src/ui/components/SidebarDrawer.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/ui/components/TradeSoundHost.tsx',
    'src/features/chart/components/ChartTradeFeature.tsx',
    'src/features/settings/shakeToReport/ShakeToReportBugHost.tsx',
    'src/features/auth/LoginAccountScreen.tsx',
    'src/ui/components/Calendar/Calendar.tsx',
    'src/features/chart/components/ChartTradeControls.tsx',
    'src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx',
    'src/ui/components/TradePositionRow/OverlayActions.tsx',
    'src/ui/components/TradePositionRow/TradePositionRow.tsx',
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/chartLegacyAndroidAnimation.ts',
    'src/features/company/RetainedLazyMount.tsx',
    'src/features/company/CompanyScreen.tsx',
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
  ];

  const forbiddenDeviceTokens =
    /\b(?:moto\s*g54|moto\s*g64|moto\s*g73|MT6855|MT6765|RMX2180|RMX2001|RMX3690|realme\s*C15|realme\s*6|realme\s*C30s|TB-8505X|Lenovo\s*Tab|V2029|V2043|vivo\s*1901|vivo\s*1938|TECNO\s*BF7|TECNO\s*KL5|TECNO\s*KL4|Infinix\s*X6532C|Infinix\s*X6525D|Infinix\s*X6516|Infinix\s*X663|VILLAON\s*V652L|LXX523|AGM_Note_N1|M2101K6I|itel\s*A662L|23129RN51X|SC9863A|SC9832E|SM-S901E|SM-S721B|SM-G9500|SM-G991U|SM-A105FN|SM-A042F|SM-A115U|SM8350|Spreadtrum|T615|T606|CPH2473|Galaxy\s*S22|Galaxy\s*S8|Galaxy\s*A10|itel\s*A662LM|220733SFG|21091116I|CPH2239|CPH2185|Redmi\s*Y3|SM8450|s5e9945|V1TDS35H|U1TNS34|S901EXXSEGZE3|QP1A|SP1A|RP1A|UP1A|AP3A|D17AP|D37AP|N841AP|iPhone\s*XR|iPhone\s*11|iPhone\s*12|iPhone\s*14|motorola|mediatek|adreno|xiaomi|redmi)\b/i;

  for (const file of touchedFiles) {
    const src = readSource(file);
    assert.doesNotMatch(
      src,
      forbiddenDeviceTokens,
      `${file} must never hardcode device models, OEMs, chipsets, or OS build IDs`,
    );
  }
});
