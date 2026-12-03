import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewPriceScaleScript';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('iOS transient inactive lifecycle and gesture/modal lockups are fixed', () => {
  const lifecycleSource = readSource('src/utils/interactionLifecycle.ts');
  const actionSheetSource = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  const sidebarSource = readSource('src/ui/components/SidebarDrawer.tsx');
  const calendarFilterSource = readSource('src/features/settings/EconomicCalendarScreen/EconomicEventFiltersSheet.tsx');
  const logoutSource = readSource('src/features/settings/SettingsScreen/LogoutConfirmation.tsx');
  const investorSource = readSource('src/features/trade/InvestorPasswordRequiredOverlay.tsx');
  const shakeHostSource = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  const badgeSource = readSource('src/ui/components/ChartConnectionBadge.tsx');
  const tabBarSource = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');
  const tradeRowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  const flushPipelineSource = readSource('src/api/ws/quotesSocket/flushPipeline.ts');

  // 1. iOS 'inactive' suspends gestures while keeping foreground=true
  assert.match(lifecycleSource, /if \(platform === 'ios' && state === 'inactive'\) \{\s*lifecycle\.setActive\(false, true\);/);

  // 2. ActionSheet & SidebarDrawer only reset on 'suspend', and cancelled close animations still finalize
  assert.match(actionSheetSource, /resetActionSheetForLifecycle = useCallback\(\(phase: 'suspend' \| 'resume'\) => \{\s*if \(phase !== 'suspend'\) return;/);
  assert.match(sidebarSource, /resetDrawerForLifecycle = useCallback\(\(phase: 'suspend' \| 'resume'\) => \{\s*if \(phase !== 'suspend'\) return;/);
  assert.match(sidebarSource, /if \(!finished\) \{\s*slideAnim\.setValue\(DRAWER_CLOSED_TRANSLATE_X\);\s*overlayAnim\.setValue\(0\);\s*\}/);
  assert.match(calendarFilterSource, /if \(!finished\) \{\s*translateY\.setValue\(sheetHeightRef\.current\);\s*backdropOpacity\.setValue\(0\);\s*\}\s*hideNow\(\);/);

  // 3. iOS animationType="none" Modal dismiss handoffs have bounded fallback timers
  assert.match(logoutSource, /dismissFallbackTimer\.current = setTimeout\(/);
  assert.match(investorSource, /dismissFallbackTimerRef\.current = setTimeout\(/);

  // 4. iOS Shake-to-Report prefers background-queue expo-sensors and mounts Modals conditionally
  assert.match(shakeHostSource, /require\('expo-sensors'\)/);
  assert.match(shakeHostSource, /\{visible \? \(\s*<Modal/);
  assert.match(badgeSource, /\{sheetOpen \? \(\s*<Modal/);

  // 5. iOS Liquid Glass Tab Bar resets gestures on suspend, clears scroll pause, and avoids 5s same-tab lock
  assert.match(tabBarSource, /registerInteractionLifecycleHandler\(\(phase\) => \{/);
  assert.match(tabBarSource, /forceClearIosScrollPause\(\);/);
  assert.match(tabBarSource, /if \(index !== stateIndexRef\.current\) \{\s*showFastTabVisual\(/);
  assert.match(tabBarSource, /onPanResponderTerminationRequest:\s*\(\)\s*=>\s*!isScrubbingRef\.current/);

  // 6. TradePositionRow avoids 120Hz JS-thread Reanimated .value reads on iOS move & releases scroll lock on suspend
  assert.match(tradeRowSource, /iosStartXRef\.current \+ deltaX/);
  assert.match(tradeRowSource, /registerInteractionLifecycleHandler\(\(phase\) => \{[\s\S]*notifySwipeActive\(false\)/);

  // 7. Quotes flushPipeline checks isIosScrollPaused before arming rAF/setTimeout
  assert.match(flushPipelineSource, /export const scheduleFlush = [\s\S]{0,600}iosScrollPause\?\.isIosScrollPaused\(\)/);
});

test('iOS WKWebView touch leaks, permanent loading spinner, blank preview reload, and Jetsam memory pressure are fixed', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const previewScaleSource = readSource('src/features/chart/preview/liveChartPreviewPriceScaleScript.ts');
  const drawingSource = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');
  const appProvidersSource = readSource('src/state/providers/AppProviders.tsx');
  const sessionCoordSource = readSource('src/services/brokerSessionCoordinator.ts');

  // 1. ChartWebViewHtml releases pointers before early returns, prunes stale pointers, resets on blur/pagehide/hide, and trims memory
  assert.match(htmlSource, /event\.isPrimary === true && !activePointerIds\[pointerKey\]/);
  assert.match(htmlSource, /\[data-pending-order\][\s\S]{0,220}releasePointer\(event\);/);
  assert.match(htmlSource, /window\.addEventListener\('blur', clearStrandedPointerGestureState\)/);
  assert.match(htmlSource, /window\.addEventListener\('pagehide', clearStrandedPointerGestureState\)/);
  assert.match(htmlSource, /window\.trimChartMemoryForBackground = trimChartMemoryForBackground;/);

  // 2. ChartScreen preserves pendingChartDataPaintRef across backgrounding (no permanent iOS opacity:0 spinner)
  assert.doesNotMatch(chartSource, /if \(!isAppForeground && pendingChartDataPaintRef\.current\.token\)/);
  assert.match(chartSource, /if \(!isScreenFocused \|\| !isAppForegroundRef\.current\)/);
  assert.match(chartSource, /AppState\.addEventListener\('memoryWarning', trimIosWebViewMemory\)/);
  assert.match(chartSource, /if \(Platform\.OS === 'ios' && queue\.length > 2\)/);

  // 3. LiveChartPreview remounts by generation key on OS process death (never reloads empty about:blank) and loads HTML lazily
  assert.doesNotMatch(previewSource, /webViewRef\.current\?\.reload\(\)/);
  assert.match(previewSource, /<React\.Fragment key=\{webViewGeneration\}>/);
  assert.match(previewSource, /function getPreviewHtml\(\): string/);
  assert.match(previewScaleSource, /window\.addEventListener\('blur', onWindowBlurReset\)/);
  assert.match(drawingSource, /AdvancedDrawingToolsManager\.prototype\._resetPointerTouchState = function/);

  // 4. AppProviders trims inactive caches on iOS memoryWarning; brokerSessionCoordinator retries cold-relaunch bridge warming
  assert.match(appProvidersSource, /AppState\.addEventListener\('memoryWarning'/);
  assert.match(sessionCoordSource, /DIRECTORY_RESTORE_RETRY_DELAYS_MS/);
});

test('iOS sockets, binary stream, app.json, ObjC bridge loader, and Go TCP bridge cleanly suspend/resume without background kills', () => {
  const appJson = JSON.parse(readSource('app.json'));
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');
  const iosBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/ios_bridge.go');
  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  const binaryStreamGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go');
  const cryptoTunnelGo = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/crypto_tunnel.go');
  const dialIosGo = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_ios.go');
  const binaryTradeEventsTs = readSource('src/api/ws/binaryTradeEvents.ts');
  const brokerRt = readSource('src/api/ws/BrokerRealtimeService.ts');
  const accountSock = readSource('src/api/ws/accountSocket.ts');
  const tradeSock = readSource('src/api/ws/socket.ts');
  const candlesSock = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');

  // 1. No spurious UIBackgroundModes: ["fetch"] waking iOS into watchdog termination
  assert.equal(appJson.expo.ios.infoPlist.UIBackgroundModes, undefined);

  // 2. ObjC loader suspends Go bridge on DidEnterBackground with beginBackgroundTask, drops DidBecomeActive churn, and keeps main thread non-blocking
  assert.match(pluginSource, /UIApplicationDidEnterBackgroundNotification/);
  assert.match(pluginSource, /beginBackgroundTaskWithName:@\"Rtx5BridgeSuspend\"/);
  assert.match(pluginSource, /Rtx5SuspendMobileBridge\(\)/);
  assert.doesNotMatch(pluginSource, /UIApplicationDidBecomeActiveNotification/);
  assert.match(pluginSource, /config\.timeoutIntervalForResource = 604800\.0;/);
  assert.match(pluginSource, /-Wl,-u,_Rtx5SuspendMobileBridge/);

  // 3. Go bridge exports Rtx5SuspendMobileBridge, pauses loops in background, closes dead tunnels on ping fail, bounds mobile deadlines & NAT64 DNS, and supports ?only=trade
  assert.match(iosBridgeGo, /func Rtx5SuspendMobileBridge\(\)/);
  assert.match(clientGo, /func SuspendMobileBridge\(\)/);
  assert.match(clientGo, /debug\.FreeOSMemory\(\)/);
  assert.match(clientGo, /c\.waitIfSuspended\(\)/);
  assert.match(binaryStreamGo, /tradeOnly := strings\.EqualFold/);
  assert.match(cryptoTunnelGo, /mobileTunnelWriteTimeout/);
  assert.match(cryptoTunnelGo, /mobileTunnelReadTimeout/);
  assert.match(dialIosGo, /case <-time\.After\(resolveBudget\):/);

  // 4. JS binary stream requests ?only=trade and cold-start sockets only suspend on explicit 'background'
  assert.match(binaryTradeEventsTs, /\/__rtx5_binary_stream\?only=trade/);
  assert.match(brokerRt, /private isSuspended = AppState\.currentState === 'background';/);
  assert.match(accountSock, /private isSuspended = AppState\.currentState === 'background';/);
  assert.match(tradeSock, /private isSuspended = AppState\.currentState === 'background';/);
  assert.match(candlesSock, /private isSuspended = AppState\.currentState === 'background';/);
});

test('iPhone 60/120fps ProMotion smoothness, scroll-pause coordination, and GPU/JS budget optimizations are intact', () => {
  const appJson = JSON.parse(readSource('app.json'));
  const appProvidersSource = readSource('src/state/providers/AppProviders.tsx');
  const burstCoalescerSource = readSource('src/state/storeBurstCoalescer.ts');
  const flushPipelineSource = readSource('src/api/ws/quotesSocket/flushPipeline.ts');
  const publicMarketSource = readSource('src/api/ws/publicMarketSocketCore.ts');
  const sidebarSource = readSource('src/ui/components/SidebarDrawer.tsx');
  const quotesSource = readSource('src/features/quotes/QuotesScreen.tsx');
  const tradeScreenSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const tradeRowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  const overlayActionsSource = readSource('src/ui/components/TradePositionRow/OverlayActions.tsx');
  const orderTicketSource = readSource('src/features/trade/OrderTicketScreen.tsx');
  const pendingOrderSource = readSource('src/features/trade/PendingOrderScreen.tsx');
  const pendingFieldsSource = readSource('src/features/trade/PendingOrderFields.tsx');
  const symbolDetailsSource = readSource('src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx');
  const marketStatsSource = readSource('src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const chartTradeButtonsSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx');
  const tabBarSource = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');
  const pingBadgeSource = readSource('src/ui/components/HeaderGatewayPingBadge.tsx');
  const connBadgeSource = readSource('src/ui/components/ChartConnectionBadge.tsx');

  // 1. 120Hz ProMotion enabled for iPhone Info.plist
  assert.equal(appJson.expo.ios.infoPlist.CADisableMinimumFrameDurationOnPhone, true);

  // 2. Smooth scroll-end draining: rAF-paced query flush, staggered store flush, 2600ms iOS scroll cap
  assert.match(appProvidersSource, /IOS_SCROLL_QUERY_FLUSH_BATCH_SIZE/);
  assert.match(appProvidersSource, /flushBatchRaf = requestAnimationFrame\([\s\S]*drainNextIosScrollQueryBatch\(\)/);
  assert.match(burstCoalescerSource, /const iosScrollMaxDeferMs = Math\.max\(maxDeferMs, 2600\);/);
  assert.match(burstCoalescerSource, /notifyTimer = setTimeout\(flush, 16\);/);

  // 3. iOS quote pipelines coalesce full-map clones on 64ms cadence (Android stays rAF)
  assert.match(flushPipelineSource, /const IOS_QUOTE_STORE_FLUSH_INTERVAL_MS = 64;/);
  assert.match(publicMarketSource, /private stageTradingStateQuote\(/);
  assert.match(publicMarketSource, /this\.stageTradingStateQuote\(raw,/);

  // 4. GPU & CoreText wins: no offscreen alpha compositing on iOS drawer, no nested BlurView in scrolling hero, memoized OverlayActions
  assert.match(sidebarSource, /needsOffscreenAlphaCompositing=\{Platform\.OS !== 'ios'\}/);
  assert.match(symbolDetailsSource, /isDark && Platform\.OS !== 'ios' && <BlurView/);
  assert.match(overlayActionsSource, /export const OverlayActions = memo\(function OverlayActions/);
  assert.match(tradeRowSource, /const overlayActionCtxRef = useRef\(/);
  assert.match(tradeScreenSource, /const tradeListHeaderComponent = useMemo\(/);

  // 5. Quotes & Trading screens throttle live ticks on iOS, avoid Hermes ICU formatting, and wire iOS scroll pause
  assert.match(quotesSource, /formatFastThousands/);
  assert.match(quotesSource, /Platform\.OS === 'ios' \? 80 : 33/);
  assert.match(chartTradeButtonsSource, /Platform\.OS === 'ios' \? 80 : 16/);
  assert.match(orderTicketSource, /useIosScrollPauseHandlers/);
  assert.match(pendingOrderSource, /useIosScrollPauseHandlers/);
  assert.doesNotMatch(pendingOrderSource, /useLiveSymbolQuote\(/);
  assert.match(pendingFieldsSource, /export const PendingExpirationPicker = memo\(/);
  assert.match(symbolDetailsSource, /useIosScrollPauseHandlers/);
  assert.match(marketStatsSource, /useIosScrollPauseHandlers/);
  assert.match(pingBadgeSource, /isIosScrollPaused\(\)/);
  assert.match(connBadgeSource, /isIosScrollPaused\(\)/);
  assert.match(tabBarSource, /lastJellySpringAtRef\.current >= 32/);

  // 6. ChartScreen gates canonical live paint on chartRuntimeActive, respects iOS 80ms throttle, and pauses background work during pan/pinch
  assert.match(chartSource, /!marketDemandAllowed \|\|\s*!chartRuntimeActive \|\|\s*!chartSurfaceReady/);
  assert.match(chartSource, /const elapsed = Date\.now\(\) - lastIosCanonicalLivePaintAt;\s*if \(elapsed < 80\)/);
  assert.match(chartSource, /chartTouchScrollPauseHeldRef\.current = true;\s*beginIosScrollPause\(\);/);

  // 7. ChartWebViewHtml avoids forced DOM layout in resolvePrimaryPaneMetrics and deduplicates draw()+rAF overlay repositions
  assert.match(htmlSource, /var cachedHostWidth =/);
  assert.match(htmlSource, /_lastDrawRepositionedAtMs = Date\.now\(\);/);
  assert.match(htmlSource, /if \(Date\.now\(\) - _lastDrawRepositionedAtMs >= 14\)/);
});

test('all iPhone models (SE, mini, base, Plus, Pro, Pro Max, Display Zoom, landscape) and iOS 16.4-26 compatibility fixes are intact', () => {
  const positionControlsSource = readSource('src/features/chart/rendering/positionControlsScript.ts');
  const appProvidersSource = readSource('src/state/providers/AppProviders.tsx');
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');
  const mainGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go');
  const iosBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/ios_bridge.go');
  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  const binaryStreamGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go');
  const candleMgrSource = readSource('src/domain/candles/stream/liveCandleStream/manager.ts');
  const specModalSource = readSource('src/features/specification/SymbolSpecificationModal.tsx');
  const calFilterSource = readSource('src/features/settings/EconomicCalendarScreen/EconomicEventFiltersSheet.tsx');
  const bugReportSource = readSource('src/features/settings/BugReportScreen.tsx');
  const quotesActionSheetSource = readSource('src/features/quotes/QuotesSymbolActionSheet.tsx');
  const quoteCardLayoutSource = readSource('src/features/quotes/quoteCardLayout.ts');
  const pendingOrderSource = readSource('src/features/trade/PendingOrderScreen.tsx');
  const orderTicketSource = readSource('src/features/trade/OrderTicketScreen.tsx');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  // 1. Chart position controls prune stale iOS WKWebView pointers on isPrimary/blur/pagehide/visibilitychange
  assert.match(positionControlsSource, /event\.isPrimary === true && !positionControlTouchPointers\.has\(event\.pointerId\)/);
  assert.match(positionControlsSource, /window\.addEventListener\('blur', clearPositionControlTouchPointers\)/);

  // 2. Low-RAM (3-4GB) iOS Jetsam protection: real React Query keys + Go memory limit & memory warning trim + stream close on suspend
  assert.match(appProvidersSource, /head === 'accountDeals'/);
  assert.match(appProvidersSource, /head === 'positionHistory'/);
  assert.match(appProvidersSource, /head === 'ordersByLogin'/);
  assert.match(pluginSource, /UIApplicationDidReceiveMemoryWarningNotification/);
  assert.match(pluginSource, /finishBgTaskOnMain/);
  assert.match(pluginSource, /_Rtx5TrimMobileBridgeMemory/);
  assert.match(mainGo, /debug\.SetMemoryLimit\(24 << 20\)/);
  assert.match(iosBridgeGo, /func Rtx5TrimMobileBridgeMemory\(\)/);
  assert.match(clientGo, /func TrimMobileBridgeMemory\(\)/);
  assert.match(clientGo, /dirRefreshInterval = 60 \* time\.Second/);
  assert.match(binaryStreamGo, /closeAllSubscribers\(\)/);

  // 3. 120Hz ProMotion candle manager avoids 8.33ms rAF race on iOS; WebViews disable Live Text strictly on iOS (never forwarding string dataDetectorTypes to Android Fabric) & match 4-slot iOS LRU
  assert.match(candleMgrSource, /!isIosRuntime && typeof globalThis\.requestAnimationFrame === 'function'/);
  assert.match(chartSource, /const IOS_ONLY_CHART_WEBVIEW_PROPS[\s\S]*?Platform\.OS === 'ios'[\s\S]*?allowsLinkPreview:\s*false[\s\S]*?textInteractionEnabled:\s*false[\s\S]*?dataDetectorTypes:\s*\['none'\]/);
  assert.match(chartSource, /\{\.\.\.IOS_ONLY_CHART_WEBVIEW_PROPS\}/);
  assert.match(chartSource, /if \(Platform\.OS === 'ios'\) \{\s*while \(lru\.size > 4\)/);
  assert.match(previewSource, /const IOS_ONLY_PREVIEW_WEBVIEW_PROPS[\s\S]*?Platform\.OS === 'ios'[\s\S]*?allowsLinkPreview:\s*false[\s\S]*?textInteractionEnabled:\s*false[\s\S]*?dataDetectorTypes:\s*\['none'\]/);
  assert.match(previewSource, /\{\.\.\.IOS_ONLY_PREVIEW_WEBVIEW_PROPS\}/);

  // 4. Modals, safe areas, rotation, Reduce Transparency, and SE/mini/Pro Max responsive sizing
  assert.match(specModalSource, /from 'react-native-safe-area-context'/);
  assert.match(calFilterSource, /windowHeight !== sheetHeightRef\.current/);
  assert.match(bugReportSource, /presentationStyle="overFullScreen"/);
  assert.match(quotesActionSheetSource, /isReduceTransparencyEnabled/);
  assert.match(quoteCardLayoutSource, /Math\.min\(84 \* textScale/);
  assert.match(pendingOrderSource, /<Screen noBottomInset>/);
  assert.match(pendingOrderSource, /automaticallyAdjustKeyboardInsets=\{Platform\.OS === 'ios'\}/);
  assert.match(orderTicketSource, /executionGraphHeight/);
});

test('iOS chart vertical movement is never blocked by passive browse touches or stale Auto-scale toggle', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const drawingSource = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');
  const chartSettingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewScaleSource = readSource('src/features/chart/preview/liveChartPreviewPriceScaleScript.ts');

  // 1. Passive browse touches in drawing manager must NOT make isDrawingToolInteractionActive() block vertical pan
  assert.match(htmlSource, /var isPassiveBrowseTouch =[\s\S]*activeTouchGestureMode === 'idle'[\s\S]*'browse-tap-drawing'[\s\S]*'browse-tap-empty'/);
  assert.match(htmlSource, /#chart canvas \{ touch-action: none;/);
  assert.match(htmlSource, /#chart \.tv-lightweight-charts, #chart table, #chart td \{ touch-action: none; \}/);
  assert.match(drawingSource, /this\._touchGestureMode = 'idle';\s*this\._activeTouchId = null;/);

  // 2. Runtime check of isDrawingToolInteractionActive() across passive browse vs active drawing modes
  const fnStart = htmlSource.indexOf('function isDrawingToolInteractionActive()');
  const fnEnd = htmlSource.indexOf('function shouldYieldPointerDownToDrawingManager', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const fnCode = htmlSource.slice(fnStart, fnEnd);
  const evalCheck = (manager: Record<string, unknown>) =>
    new Function('window', 'isCrosshairInteractionActive', `${fnCode}; return isDrawingToolInteractionActive();`)(
      { _drawingManager: manager },
      () => manager._activeTool === 'crosshair',
    );

  // Passive browse touches MUST return false (vertical movement allowed!)
  assert.equal(evalCheck({ _activeTool: 'none', _activeTouchId: 1, _touchGestureMode: 'idle' }), false);
  assert.equal(evalCheck({ _activeTool: 'none', _activeTouchId: 2, _touchGestureMode: 'browse-tap-empty' }), false);
  assert.equal(evalCheck({ _activeTool: 'none', _activeTouchId: 3, _touchGestureMode: 'browse-tap-drawing' }), false);

  // Active drawing / edit / crosshair touches MUST return true (chart pan yields to drawing!)
  assert.equal(evalCheck({ _activeTool: 'crosshair', _activeTouchId: 1, _touchGestureMode: 'idle' }), true);
  assert.equal(evalCheck({ _activeTool: 'none', _lineEditState: { part: 'body' }, _activeTouchId: 1, _touchGestureMode: 'line-edit' }), true);
  assert.equal(evalCheck({ _activeTool: 'trendline', _activeTouchId: 1, _touchGestureMode: 'drag-from-first-anchor' }), true);

  // 3. Turning Vertical movement ON in Chart Preferences or radial menu disables Auto-scale if active
  assert.match(chartSettingsSource, /if \(enabled && chartAutoScaleEnabled\) \{\s*setChartAutoScaleEnabled\(false\);/);
  assert.match(chartScreenSource, /if \(!next && isChartAutoScaleEnabled\) \{\s*setChartAutoScaleEnabled\(false\);/);

  // 4. Split-chart preview prunes stale iOS primary pointerIds so vertical pan never locks into pinch
  assert.match(previewScaleSource, /event\.isPrimary === true && !previewPriceScaleActivePointerIds\[startKey\]/);

  // 5. 120Hz ProMotion smoothness: hardware-vsync rAF pacing, high-res velocity ring buffer,
  // zero setTimeout hop on right-axis labels during vertical pan/glide, CSS layout containment,
  // and cached autoScale disable (no redundant setAutoScale(false) per move frame).
  assert.match(htmlSource, /var nowHiResMs = function\(\)/);
  assert.match(htmlSource, /var VERT_PAN_THRESHOLD = 4;/);
  assert.match(htmlSource, /var recordVerticalPanVelocitySample = function\(clientY, clientX\)/);
  assert.match(htmlSource, /var resolveVerticalPanReleaseVelocity = function\(state\)/);
  assert.match(htmlSource, /var step = function\(frameTs\)/);
  assert.match(htmlSource, /if \(!verticalPricePanGestureActive && !vertPanGlideActive && delay > 0\)/);
  assert.match(htmlSource, /layer\.style\.contain = 'layout style';/);
  assert.match(htmlSource, /_overlayLabelLayer\.style\.contain = 'layout style';/);
  assert.match(htmlSource, /if \(!manualVerticalAutoScaleDisabled && typeof priceScaleApi\.setAutoScale === 'function'\)/);
  assert.match(previewScaleSource, /function nowPreviewHiResMs\(\)/);
  assert.match(previewScaleSource, /function resolvePreviewBodyPanReleaseVelocity\(state\)/);
  assert.match(previewScaleSource, /var step = function\(frameTs\)/);

  // 6. Live VM verification of 120Hz ProMotion preview vertical pan + zero redundant setAutoScale(false) + 2D glide
  let rafCallbacks: Array<(ts: number) => void> = [];
  let visibleRange = { from: 100, to: 200 };
  let logicalRange = { from: 20, to: 88 };
  const autoScaleCalls: boolean[] = [];
  const visibleRangeWrites: Array<{ from: number; to: number }> = [];
  let perfNow = 1000;
  const listeners = new Map<string, Array<(e: any) => void>>();
  const chartHost = {
    clientWidth: 400,
    clientHeight: 300,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
    addEventListener: (type: string, fn: (e: any) => void) => {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    removeEventListener: () => {},
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
  };
  const winObj: Record<string, any> = {
    PointerEvent: function PointerEvent() {},
    _previewDisplayDecimals: 2,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const vmSandbox: Record<string, any> = {
    Date,
    Math,
    Number,
    Object,
    String,
    Array,
    console,
    isFinite,
    performance: { now: () => perfNow },
    requestAnimationFrame: (cb: (ts: number) => void) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    },
    cancelAnimationFrame: () => {},
    window: winObj,
    chartHost,
    series: { coordinateToPrice: (y: number) => 200 - y / 3 },
    chart: {
      applyOptions: () => {},
      priceScale: () => ({
        applyOptions: () => {},
        getVisibleRange: () => ({ ...visibleRange }),
        setAutoScale: (enabled: boolean) => { autoScaleCalls.push(enabled); },
        setVisibleRange: (r: { from: number; to: number }) => {
          visibleRange = { ...r };
          visibleRangeWrites.push({ ...r });
        },
        width: () => 64,
      }),
      timeScale: () => ({
        getVisibleLogicalRange: () => ({ ...logicalRange }),
        setVisibleLogicalRange: (r: { from: number; to: number }) => { logicalRange = { ...r }; },
      }),
    },
  };
  vm.runInNewContext(LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT, vmSandbox);
  winObj.installPreviewPriceScaleInteractions();
  const dispatch = (type: string, x: number, y: number) => {
    for (const fn of listeners.get(type) ?? []) {
      fn({ type, clientX: x, clientY: y, pointerId: 1, isPrimary: true, cancelable: true, preventDefault() {}, stopPropagation() {} });
    }
  };
  // Simulate a smooth 120Hz ProMotion diagonal fling (8.33ms cadence) with a tiny finger-lift stall
  dispatch('pointerdown', 150, 200);
  perfNow += 8.33; dispatch('pointermove', 156, 185);
  perfNow += 8.33; dispatch('pointermove', 164, 165);
  perfNow += 8.33; dispatch('pointermove', 174, 140);
  perfNow += 8.33; dispatch('pointermove', 184, 115);
  perfNow += 4.00; dispatch('pointermove', 184.5, 114); // typical iOS lift deceleration sample
  const autoScaleCallsBeforeUp = autoScaleCalls.length;
  dispatch('pointerup', 184.5, 114);
  // autoScale(false) was called ONCE at gesture start, NOT redundantly on every move frame
  assert.equal(autoScaleCallsBeforeUp, 1, 'autoScale(false) must not be called redundantly per move frame');
  // Kinetic glide must have launched despite the final 1px lift micro-stall
  assert.ok(rafCallbacks.length > 0, 'kinetic glide must launch smoothly from ring-buffer velocity');
  const rangeAtLift = { ...visibleRange };
  const logicalAtLift = { ...logicalRange };
  // Step 5 ProMotion 120Hz frames (8.33ms CADisplayLink timestamps)
  let ts = 2000;
  for (let i = 0; i < 5 && rafCallbacks.length > 0; i++) {
    const nextCb = rafCallbacks.shift()!;
    ts += 8.3333;
    nextCb(ts);
  }
  assert.ok(visibleRange.from < rangeAtLift.from, 'vertical kinetic glide must smoothly coast upward');
  assert.ok(logicalRange.from < logicalAtLift.from, '2D diagonal glide must smoothly coast horizontally in lockstep');
  assert.equal(autoScaleCalls.length, 1, 'kinetic glide frames must not re-invoke setAutoScale(false)');
});

test('iOS sudden full-screen touch and scroll freeze vectors are eliminated across overlays, stack gestures, scroll locks, and Fabric modals', () => {
  const actionSheetSource = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  const quotesSheetSource = readSource('src/features/quotes/QuotesSymbolActionSheet.tsx');
  const tabsLayoutSource = readSource('app/(tabs)/_layout.tsx');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const slideLayerSource = readSource('src/ui/components/IosRetainedSlideLayer.tsx');
  const tradeScreenSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const tradeRowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  const pendingOrderSource = readSource('src/features/trade/PendingOrderScreen.tsx');
  const chartPropsSource = readSource('src/features/settings/ChartPropertiesScreen.tsx');
  const calFilterSource = readSource('src/features/settings/EconomicCalendarScreen/EconomicEventFiltersSheet.tsx');
  const radialMenuSource = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  const guestHostSource = readSource('src/features/auth/GuestFlowHost.tsx');
  const otaModalSource = readSource('src/ui/components/OtaUpdateModal.tsx');
  const oneClickDisableSource = readSource('src/features/trade/OneClickDisableModal.tsx');
  const oneClickDisclaimerSource = readSource('src/features/chart/components/OneClickRiskDisclaimerOverlay.tsx');
  const textLevelSource = readSource('src/features/chart/drawingTools/TextLevelEditOverlay.tsx');
  const chartTradeControlsSource = readSource('src/features/chart/components/ChartTradeControls.tsx');
  const certDialogSource = readSource('src/features/settings/CertificationDialog.tsx');
  const chartConnBadgeSource = readSource('src/ui/components/ChartConnectionBadge.tsx');
  const specModalSource = readSource('src/features/specification/SymbolSpecificationModal.tsx');
  const chartColorsSource = readSource('src/features/chart/ChartColorsScreen.tsx');
  const configBodySource = readSource('src/features/chart/IndicatorConfigScreen/ConfigBody.tsx');
  const indicatorLevelSource = readSource('src/features/chart/IndicatorLevelScreen.tsx');
  const objectsScreenSource = readSource('src/features/chart/ObjectsScreen/ObjectsScreen.tsx');

  // 1. ActionSheet (zIndex: 9999): standard close releases touches immediately, finalizes even on
  // interrupted animations (`finished === false`), has bounded exit & retained-adoption watchdogs,
  // and sweeps native pointerEvents on resume.
  assert.match(actionSheetSource, /standardExitFailsafeTimerRef/);
  assert.match(actionSheetSource, /retainedAdoptionWatchdogRef/);
  assert.match(actionSheetSource, /const finalizeStandardExit = \(\) => \{/);
  assert.match(actionSheetSource, /standardExitFailsafeTimerRef\.current = setTimeout\(finalizeStandardExit, 360\)/);
  assert.match(actionSheetSource, /onComplete: \(\) => \{[\s\S]*finalizeStandardExit\(\)/);

  // 2. QuotesSymbolActionSheet (zIndex: 10000) & tabs layout route cleanup: lifecycle suspend/resume,
  // immediate non-blocking pointerEvents while closing, revision-gated entry animation, complete
  // drag-cancel recovery in `.onFinalize`, and route-change hide calls.
  assert.match(quotesSheetSource, /registerInteractionLifecycleHandler/);
  assert.match(quotesSheetSource, /const isInteractive = current\.visible && !isClosing;/);
  assert.match(quotesSheetSource, /if \(openedRevisionRef\.current === current\.revision\)/);
  assert.match(quotesSheetSource, /if \(sheetTranslateY\.value >= QUOTES_IOS_DRAG_DISMISS_DISTANCE_PX\)[\s\S]*runOnJS\(completeDragDismissFromUI\)\(0\)/);
  assert.match(quotesSheetSource, /backdropOpacity\.value = withTiming\(1, \{ duration: 160 \}\)/);
  assert.match(tabsLayoutSource, /hideQuotesSymbolActionSheet\(\);/);
  assert.match(tabsLayoutSource, /hideQuotesAddSymbolHost\(\);/);

  // 3. IosRetainedSlideLayer: left-edge hitSlop avoids hijacking child scrolls/sliders, active-after-swipeBack
  // safety snapback prevents invisible off-screen touch locks, and lifecycle reset cancels mid-drag state.
  assert.match(slideLayerSource, /\.hitSlop\(\{ left: 0, width: IOS_SWIPE_BACK_EDGE_WIDTH_PX \}\)/);
  assert.match(slideLayerSource, /triggerSwipeBackFromUI/);
  assert.match(slideLayerSource, /if \(activeRef\.current\) \{[\s\S]*translateX\.value = withTiming\(0/);
  assert.match(slideLayerSource, /registerInteractionLifecycleHandler/);

  // 4. Root Stack: `(tabs)` disables pop gestures and `fullScreenGestureEnabled` is always false on iOS
  // to avoid the react-native-screens RNSPanGestureRecognizer cancel transition leak.
  assert.match(rootLayoutSource, /const TABS_SCREEN_OPTIONS = \{[\s\S]*gestureEnabled: false,[\s\S]*fullScreenGestureEnabled: false/);
  assert.doesNotMatch(rootLayoutSource, /fullScreenGestureEnabled:\s*(?:true|isIosNativeStack)/);

  // 5. Native scroll locks & retained overlays recover cleanly on iOS suspend/resume and dropped touches.
  assert.match(tradeScreenSource, /rowSwipeUnlockWatchdogRef/);
  assert.match(tradeScreenSource, /registerInteractionLifecycleHandler/);
  assert.match(tradeRowSource, /onShouldBlockNativeResponder: \(\) => swipeActiveRef\.current/);
  assert.match(tradeRowSource, /onPanResponderReject:/);
  assert.match(tradeRowSource, /armIosSwipeInactivityWatchdog/);
  assert.match(pendingOrderSource, /const resetSliderDrag = useCallback/);
  assert.match(pendingOrderSource, /registerInteractionLifecycleHandler/);
  assert.match(pendingOrderSource, /onResponderReject=\{resetSliderDrag\}/);
  assert.match(chartPropsSource, /scrollLockWatchdogRef/);
  assert.match(chartPropsSource, /registerInteractionLifecycleHandler/);
  assert.match(calFilterSource, /hostRef\.current\?\.setNativeProps\(\{ pointerEvents: 'none', accessibilityElementsHidden: true \}\)/);
  assert.match(calFilterSource, /registerInteractionLifecycleHandler/);
  assert.match(radialMenuSource, /registerInteractionLifecycleHandler/);

  for (const hostPath of [
    'src/features/chart/ChartSettingsHost.tsx',
    'src/features/chart/ChartConfigDestinationHost.tsx',
    'src/features/trade/TradePositionActionHost.tsx',
    'src/features/history/HistoryFilterHost.tsx',
    'src/features/settings/AboutDetailDestinationHost.tsx',
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/chart/components/ChartTimeframePickerSheet.tsx',
  ]) {
    assert.match(readSource(hostPath), /registerInteractionLifecycleHandler/, `${hostPath} must re-sync native visibility on lifecycle resume`);
  }

  // 6. iOS Fabric <Modal> hardening: conditional mounting (no hidden root/screen modals) + instant iOS presentation.
  assert.match(guestHostSource, /\{guestModalOpen \? \(\s*<Modal/);
  assert.match(chartColorsSource, /\{activeKey \? \(\s*<Modal/);
  assert.match(configBodySource, /\{numberEdit !== null \? \(\s*<Modal/);
  assert.match(indicatorLevelSource, /\{edit !== null \? \(\s*<Modal/);
  assert.match(objectsScreenSource, /\{renameDrawing \? \(\s*<Modal/);

  for (const [label, src] of [
    ['OtaUpdateModal', otaModalSource],
    ['OneClickDisableModal', oneClickDisableSource],
    ['OneClickRiskDisclaimerOverlay', oneClickDisclaimerSource],
    ['TextLevelEditOverlay', textLevelSource],
    ['CertificationDialog', certDialogSource],
    ['ChartConnectionBadge', chartConnBadgeSource],
    ['ChartPropertiesScreen', chartPropsSource],
    ['ConfigBody', configBodySource],
    ['IndicatorLevelScreen', indicatorLevelSource],
    ['ObjectsScreen', objectsScreenSource],
  ] as const) {
    assert.match(src, /animationType=\{Platform\.OS === 'ios' \? 'none' : 'fade'\}/, `${label} must use animationType="none" on iOS`);
  }
  assert.match(chartTradeControlsSource, /animationType=\{isIos \? 'none' : 'fade'\}/);
  assert.match(specModalSource, /animationType=\{Platform\.OS === 'ios' \? 'none' : 'slide'\}/);
});
