import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  getQuoteRowFreshnessRefreshDelayMs,
  resolveQuoteRowFreshness,
} from '../../src/features/quotes/quoteRowFreshness';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../src/market/quotePolicy';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('iOS uses native UIKit push transitions, smooth ActionSheet spring, and UI-thread slide layers for hosted destinations', () => {
  const rootLayout = readSource('app/_layout.tsx');
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const slideLayer = readSource('src/ui/components/IosRetainedSlideLayer.tsx');
  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');

  // 1. Root Stack enables Apple's built-in UIKit push slide & native left-edge interactive swipe-back
  // on iOS (with fullScreenGestureEnabled: false to avoid RNSScreenStack cancel leaks) and Android's
  // built-in ScreenStackFragment `default` transition while keeping `(tabs)` mounted underneath.
  assert.match(rootLayout, /const isIosNativeStack = Platform\.OS === 'ios';/);
  assert.match(rootLayout, /animation: isIosNativeStack \? \('ios_from_right' as const\) : \('default' as const\)/);
  assert.match(rootLayout, /presentation: isIosNativeStack \? \('card' as const\) : \('containedTransparentModal' as const\)/);
  assert.match(rootLayout, /gestureEnabled: isIosNativeStack/);
  assert.match(rootLayout, /fullScreenGestureEnabled: false/);
  assert.doesNotMatch(rootLayout, /fullScreenGestureEnabled:\s*(?:true|isIosNativeStack)/);

  // 2. Shared iOS UI-thread slide layer is strictly iOS-only (zero-overhead pass-through on Android) and supports left-edge swipe-back.
  assert.match(slideLayer, /if \(Platform\.OS !== 'ios'\) \{\s*return <>\{props\.children\}<\/>;\s*\}/);
  assert.match(slideLayer, /Gesture\.Pan\(\)/);
  assert.match(slideLayer, /IOS_SWIPE_BACK_EDGE_WIDTH_PX/);

  // 3. Every retained overlay host wraps its content with IosRetainedSlideLayer.
  for (const hostPath of [
    'src/ui/components/SidebarDestinationHost.tsx',
    'src/features/chart/ChartSettingsHost.tsx',
    'src/features/chart/ChartConfigDestinationHost.tsx',
    'src/features/history/HistoryFilterHost.tsx',
    'src/features/settings/AboutDetailDestinationHost.tsx',
    'src/features/trade/TradePositionActionHost.tsx',
  ]) {
    assert.match(readSource(hostPath), /<IosRetainedSlideLayer\b/, `${hostPath} must wrap hosted screen in IosRetainedSlideLayer`);
  }

  // 4. ActionSheet uses smooth native-driver UIKit spring on iOS instead of instant snap or choppy 50ms timing.
  assert.match(actionSheet, /if \(!isMt5Slide && Platform\.OS === 'ios'\) \{[\s\S]*Animated\.spring\(sheetTranslateY/);
  assert.match(actionSheet, /Platform\.OS === 'ios' && mode === 'instant' \? 'standard' : mode/);

  // 5. Dead JS launch cover hosts (OrderTicketLaunchHost, QuoteInfoLaunchHost, OrderTicketStackLaunchCover)
  // are retired so New Order, Quote Details, Properties, and Market Statistics use native UIKit Stack push transitions cleanly.
  assert.doesNotMatch(rootLayout, /OrderTicketLaunchHost|QuoteInfoLaunchHost|OrderTicketStackLaunchCover/);
  assert.doesNotMatch(tabsLayout, /OrderTicketLaunchHost|QuoteInfoLaunchHost|OrderTicketStackLaunchCover/);
});

test('iOS live quotes stay live under minor clock skew or lagging broker feedTickAt while honestly turning STALE when backend stops', () => {
  const NOW = 1_800_000_000_000;

  // Case A: iPhone clock is 400ms behind broker server (`now < feedTickAt`) while live ticks stream.
  const skewedFreshQuote = {
    bid: 2650.12,
    ask: 2650.42,
    transport: 'websocket' as const,
    tradable: true,
    lastReceivedAt: NOW - 200,
    lastTickAt: NOW - 200,
    feedTickAt: NOW + 400,
  };
  assert.deepEqual(
    resolveQuoteRowFreshness(skewedFreshQuote, { actionsAllowed: true }, NOW),
    { status: 'live', label: null, executable: true },
  );
  // Expiry timer still arms cleanly (~14.8s) so if backend later stops, row still turns STALE on time.
  const skewDelay = getQuoteRowFreshnessRefreshDelayMs(skewedFreshQuote, NOW);
  assert.equal(skewDelay, MARKET_QUOTE_STALE_AFTER_MS - 200 + 1);

  // Case B: Broker sends lagging feedTickAt/ageMs metadata while live WS receipt just arrived 500ms ago.
  const laggingMetaLiveQuote = {
    bid: 2650.15,
    ask: 2650.45,
    transport: 'websocket' as const,
    tradable: true,
    lastReceivedAt: NOW - 500,
    lastTickAt: NOW - 500,
    feedTickAt: NOW - 25_000,
    ageMs: 25_000,
  };
  assert.deepEqual(
    resolveQuoteRowFreshness(laggingMetaLiveQuote, { actionsAllowed: true }, NOW),
    { status: 'live', label: null, executable: true },
  );

  // Case C: Backend genuinely stopped sending ticks >15s ago -> MUST honestly show STALE.
  const trulyStoppedQuote = {
    bid: 2650.15,
    ask: 2650.45,
    transport: 'websocket' as const,
    tradable: true,
    lastReceivedAt: NOW - 16_000,
    lastTickAt: NOW - 16_000,
    feedTickAt: NOW - 16_000,
  };
  assert.deepEqual(
    resolveQuoteRowFreshness(trulyStoppedQuote, { actionsAllowed: true }, NOW),
    { status: 'stale', label: 'STALE', executable: false },
  );

  // Case D: Server explicitly flags stale: true -> MUST honestly show STALE.
  assert.deepEqual(
    resolveQuoteRowFreshness({ ...skewedFreshQuote, stale: true }, { actionsAllowed: true }, NOW),
    { status: 'stale', label: 'STALE', executable: false },
  );
});

test('iOS live quote socket, public socket, and chart live candle pipeline avoid inactive deadlocks and false stale freezes', () => {
  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const publicWs = readSource('src/api/ws/orrnnDemoPublicMarketSocket.ts');
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const chartConstants = readSource('src/features/chart/ChartScreen.constants.ts');

  // 1. iOS transient 'inactive' at cold start does not deadlock QuotesWebSocketService or public guest socket.
  assert.match(quotesWs, /private isAppActive =[\s\S]{0,220}Platform\.OS === 'ios' && AppState\.currentState === 'inactive'/);
  assert.match(publicWs, /initialActive:[\s\S]{0,200}Platform\.OS === 'ios' && AppState\.currentState === 'inactive'/);

  // 2. Returning to 'active' on iOS reconnects if the socket went silent or stale while 'inactive'.
  assert.match(quotesWs, /!this\.silenceStaleReported &&\s*silentForOnResume <= QUOTE_WS_SILENT_STALE_MS/);

  // 3. Half-open silent iOS sockets verify market-open and reconnect using the shared 15s market-stale policy instead of hanging 60s.
  assert.match(quotesWs, /const IOS_QUOTE_WS_SILENT_RECONNECT_MS = readPositiveEnvInt\(\s*'EXPO_PUBLIC_QUOTE_WS_IOS_SILENT_RECONNECT_MS',\s*MARKET_QUOTE_STALE_AFTER_MS,/);
  assert.match(quotesWs, /Platform\.OS === 'ios'\s*\?\s*IOS_QUOTE_WS_SILENT_RECONNECT_MS[\s\S]{0,450}silentFor >= platformSilentReconnectMs/);

  // 4. One closed/stale watchlist symbol cannot poison global feed health while live symbols are actively ticking.
  assert.match(quotesWs, /private lastFreshAcceptableTickAt = 0;/);
  assert.match(quotesWs, /const QUOTE_WS_STALE_TICK_HEALTH_SUPPRESS_MS = FEED_LOCAL_TICK_STALE_AFTER_MS;/);
  assert.match(quotesWs, /receivedAt - this\.lastFreshAcceptableTickAt > getStaleTickHealthSuppressMs\(\)/);

  // 5. Chart WebView runtime initializes active during iOS 'inactive', caps scroll-pause live-paint deferral,
  //    refreshes flat-bid heartbeats, tightens touch failsafe, and aligns LIVE_COUNTDOWN_STALE_MS to 15s.
  assert.match(chartNative, /syncRuntime\(AppState\.currentState, true\)/);
  assert.match(chartNative, /sinceLastIosPaint < 200/);
  assert.match(chartNative, /needsHeartbeatRefresh = nowTickMs - lastLiveTickHeartbeatPaintAt >= 3_000/);
  assert.match(chartConstants, /export const CHART_VIEWPORT_TOUCH_FAILSAFE_MS = 2500;/);
  assert.match(chartHtml, /var LIVE_COUNTDOWN_STALE_MS = 15000;/);
});

test('Chart boot pre-warms module + authenticated history from tabs shell and dispatches initChart immediately on READY', () => {
  const chartEntry = readSource('src/features/chart/ChartScreen.ts');
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const startupBoot = readSource('src/features/chart/useChartSurfaceStartupBoot.ts');
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const iosNativeTabs = readSource('src/ui/navigation/IosNativeLiquidGlassTabs.tsx');

  // 1. ChartScreen exports preloadChartScreenModule and ChartScreen.native exports preloadChartWebViewPayload.
  assert.match(chartEntry, /export function preloadChartScreenModule\(\): void/);
  assert.match(chartNative, /export function preloadChartWebViewPayload\(\): void/);

  // 2. Tabs shell pre-warms both Chart module/HTML and authenticated chart history right after Quotes paints.
  assert.match(tabsLayout, /const ChartStartupModuleAndHistoryWarmup = memo/);
  assert.match(tabsLayout, /<ChartStartupModuleAndHistoryWarmup \/>/);
  assert.match(tabsLayout, /preloadChartScreenModule\(\);/);

  // 3. iOS 26 NativeTabs prefetches Chart module & candle history immediately on Chart tab press.
  assert.match(iosNativeTabs, /if \(routeName === 'chart'\) \{[\s\S]*preloadChartScreenModule\(\);[\s\S]*prefetchChartSelectionHistory/);

  // 4. READY dispatches initChart immediately without waiting for an extra full React commit cycle, and Android disables disk cache while iOS prod enables WebView cache.
  assert.match(chartNative, /webViewReadyRef\.current = true;\s*setWebViewReady\(true\);[\s\S]{0,260}sendInitRef\.current\(\);/);
  assert.match(chartNative, /cacheEnabled=\{Platform\.OS === 'android' \? false : !__DEV__\}/);
  assert.match(startupBoot, /const CHART_SURFACE_STARTUP_BOOT_IDLE_TIMEOUT_MS = 1500;/);
});

test('iOS and Android Sidebar, Settings, Order Ticket, and Quote Info routes use built-in native Stack transitions without frame-0 stalls', () => {
  const rootLayout = readSource('app/_layout.tsx');
  const sidebarDrawer = readSource('src/ui/components/SidebarDrawer.tsx');
  const sidebarHost = readSource('src/ui/components/SidebarDestinationHost.tsx');
  const fastTabVisual = readSource('src/ui/navigation/fastTabVisualController.ts');
  const nativeTabs = readSource('src/ui/navigation/IosNativeLiquidGlassTabs.tsx');
  const glassTabBar = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');
  const settingsScreen = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const settingRow = readSource('src/features/settings/SettingsScreen/SettingRow.tsx');
  const aboutScreen = readSource('src/features/settings/AboutScreen.tsx');
  const newsScreen = readSource('src/features/news/NewsScreen.tsx');
  const chartSettings = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const brokersScreen = readSource('src/features/settings/BrokersScreen/BrokersScreen.tsx');
  const orderTicket = readSource('src/features/trade/OrderTicketScreen.tsx');
  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  const backButton = readSource('src/ui/components/IosSettingsStackBackButton.tsx');

  // 1. Properties/Stats and Close/Modify Position routes use
  //    NO_HEADER_NONE_ANIM_SCREEN_OPTIONS (iOS `ios_from_right` + left-edge swipe-back;
  //    Android built-in `default` ScreenStackFragment transition with `containedTransparentModal`).
  //    Order Ticket is the exception: it shares History Filter's sheet options below.
  assert.match(
    rootLayout,
    /NO_HEADER_NONE_ANIM_SCREEN_OPTIONS =[\s\S]*?animation: 'ios_from_right'[\s\S]*?animation: 'default'[\s\S]*?presentation: 'containedTransparentModal'/,
  );
  for (const routeName of [
    'quotes/properties',
    'quotes/market-statistics',
    'trade/close-position',
    'trade/close-by',
    'trade/modify-position',
  ]) {
    assert.match(
      rootLayout,
      new RegExp(`<Stack\\.Screen name='${routeName}' options=\\{NO_HEADER_NONE_ANIM_SCREEN_OPTIONS\\} \\/>`),
      `${routeName} must use NO_HEADER_NONE_ANIM_SCREEN_OPTIONS for native iOS & Android transitions`,
    );
  }
  assert.match(
    rootLayout,
    /<Stack\.Screen name='trade\/order-ticket' options=\{orderTicketSheetOptions\} \/>/,
    'trade/order-ticket must use orderTicketSheetOptions matching historyFilterSheetOptions',
  );
  const orderTicketSheetOpts = rootLayout.slice(
    rootLayout.indexOf('const orderTicketSheetOptions'),
    rootLayout.indexOf('const brokersScreenOptions'),
  );
  assert.match(orderTicketSheetOpts, /presentation: 'formSheet' as const/);
  assert.match(orderTicketSheetOpts, /sheetGrabberVisible: true/);
  assert.match(orderTicketSheetOpts, /sheetAllowedDetents: \[0\.75, 1\.0\]/);
  assert.match(orderTicketSheetOpts, /animation: 'default' as const/);
  assert.match(orderTicketSheetOpts, /presentation: 'containedTransparentModal' as const/);

  // 2. Sidebar Drawer pushes detail destinations directly onto built-in native Expo Router Stack screens
  //    (matching SettingsScreen), slides closed cleanly on UI-thread Reanimated `translateX` + RNGH `Gesture.Pan()`
  //    (no legacy JS `PanResponder`), dispatches iOS 26 NativeTabs immediately, syncs tab bar chrome on Frame 0,
  //    and keeps live Trade quotes unpaused while opening/closing.
  assert.match(fastTabVisual, /export function setIosNativeTabsActive\(active: boolean\)/);
  assert.match(fastTabVisual, /export function hasFastTabVisualAppliers\(\): boolean/);
  assert.match(nativeTabs, /setIosNativeTabsActive\(true\)/);
  assert.match(glassTabBar, /registerFastTabSidebarChromeApplier/);
  assert.match(sidebarDrawer, /const SIDEBAR_NATIVE_STACK_ROUTES: Readonly<Record<SidebarHostDestination, string>> = \{/);
  assert.match(sidebarDrawer, /const navigateIosSidebarRoute = useCallback/);
  assert.match(sidebarDrawer, /if \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\) \{\s*navigateIosSidebarRoute\(route\);/);
  assert.match(
    sidebarDrawer,
    /const destination = resolveSidebarHostDestination\(route\);\s*if \(destination\) \{[\s\S]*?const nativeStackRoute = SIDEBAR_NATIVE_STACK_ROUTES\[destination\];[\s\S]*?const pushTarget = \{ pathname: nativeStackRoute, params: \{ source: 'sidebar' \} \} as const;[\s\S]*?hideSidebarDestination\(\);[\s\S]*?(?:safeRouterReplace\(router,\s*|router\.replace\()pushTarget as any\);[\s\S]*?(?:safeRouterPush\(router,\s*|router\.push\()pushTarget as any\);[\s\S]*?slideOutForIosNavigation\(\);/,
  );
  assert.match(sidebarDrawer, /const slideOutForIosNavigation = useCallback/);
  assert.match(
    sidebarDrawer,
    /const drawerSwipeGesture = useMemo\(\(\) => \{\s*return Gesture\.Pan\(\)\s*\.enabled\(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\)/,
  );
  assert.match(sidebarDrawer, /<GestureDetector gesture=\{drawerSwipeGesture\}>/);
  // iOS (and Android >= 103) renders `SidebarDrawerReanimated` with RNGH UI-thread
  // `Gesture.Pan()` — never `iosDrawerPanResponder` or `PanResponder.create` (which is
  // isolated exclusively to `SidebarDrawerLegacyAndroid` for Android Build < 103).
  const reanimatedSidebarSlice = sidebarDrawer.slice(
    sidebarDrawer.indexOf('const SidebarDrawerReanimated = memo('),
    sidebarDrawer.indexOf('const SidebarDrawerLegacyAndroid = memo('),
  );
  assert.doesNotMatch(reanimatedSidebarSlice, /iosDrawerPanResponder|PanResponder\.create/);
  assert.match(
    sidebarDrawer,
    /Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)[\s\S]{0,160}<SidebarDrawerLazyLegacyAndroidGate/,
  );
  assert.match(sidebarDrawer, /if \(isIosNativeTabsActive\(\) \|\| !hasFastTabVisualAppliers\(\)\)/);
  assert.match(sidebarHost, /const skipEagerInactiveMount = Platform\.OS === 'ios' \|\| Platform\.OS === 'android' \|\| conserveMemory;/);
  assert.match(sidebarHost, /<IosRetainedSlideLayer active=\{visualActive\} disableEntrySlide onSwipeBack=\{onIosSwipeBack\}>/);
  assert.match(sidebarHost, /<SidebarHostedDestinationContext\.Provider value=\{true\}>/);

  // 3. Settings Screen removes artificial row press delay, avoids polling biometric availability on focus,
  //    and pushes all Settings/About/Chart sub-screens onto the native Stack with platform-native Back buttons.
  assert.match(settingRow, /unstable_pressDelay=\{0\}/);
  assert.doesNotMatch(settingsScreen, /checkBiometricAvailability/);
  assert.match(settingsScreen, /const isNativeMobileStack = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);
  assert.match(settingsScreen, /const hostedDestination = isNativeMobileStack\s*\?\s*undefined/);
  assert.match(settingsScreen, /navigateMountedSidebarTab\('\/chart'\)/);
  assert.match(settingsScreen, /(?:safeRouterNavigate\(router,\s*|router\.navigate\()'\/\(tabs\)\/chart'\)/);
  assert.doesNotMatch(settingsScreen, /(?:safeRouterPush\(router,\s*|router\.push\()'\/chart\/settings'\)/);
  assert.match(settingsScreen, /(?:safeRouterPush\(router,\s*|router\.push\()\{ pathname: '\/settings\/contact-developer' \}\)/);
  assert.match(aboutScreen, /resolveLegalUrl\(getConfiguredPrivacyPolicyUrl\(\), RTX5_PRIVACY_POLICY_URL\)/);
  assert.match(aboutScreen, /Linking\.openURL\(privacyPolicyUrl\)/);
  assert.match(newsScreen, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(chartSettings, /if \(!hosted && \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\)\) \{\s*(?:safeRouterPush\(router,\s*|router\.push\()IOS_CHART_CONFIG_ROUTES\[destination\] as any\)/);
  assert.match(brokersScreen, /if \(!returnToHostedAccounts && \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\)\) \{\s*safeRouterBack\(routerInstance, '\/\(tabs\)\/quotes'\);/);
  assert.match(backButton, /name=\{Platform\.OS === 'ios' \? 'chevron-back' : 'arrow-back'\}/);

  // 4. Order Ticket mounts its interactive content atomically on Frame 0 on both iOS and Android
  //    (`contentReady` is synchronously true at a 0ms delay when focused; the launch shell is only
  //    the `!contentReady` fallback, never a timed first frame), caches its StyleSheet,
  //    keeps pixels painted during pop, pops immediately on Back, and opens directly via native Stack push from Quotes & Quote Details.
  assert.match(orderTicket, /const isNativeMobileOrderTicket = Platform\.OS === 'ios' \|\| Platform\.OS === 'android';/);
  assert.doesNotMatch(orderTicket, /setIosInteractiveReady/);
  assert.match(orderTicket, /if \(!contentReady\) \{\s*return <OrderTicketInitialShell \/>;\s*\}\s*return <OrderTicketInteractiveContent \/>;/);
  assert.match(orderTicket, /if \(!isScreenFocused && !isNativeMobileOrderTicket\) \{\s*return null;\s*\}/);
  assert.match(orderTicket, /let cachedDarkOrderTicketStyles:/);
  assert.match(orderTicket, /if \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\) \{\s*safeRouterBack\(router, originHref\);\s*return;\s*\}/);
  assert.match(quotesScreen, /if \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\) \{[\s\S]{0,360}(?:safeRouterPush\(router,\s*|router\.push\()\{ pathname: '\/trade\/order-ticket', params: \{ symbol: sym, origin: 'quotes' \} \}\)/);
});
