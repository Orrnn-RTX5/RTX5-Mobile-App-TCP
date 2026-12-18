import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('TradePositionRow fixes right-swipe shrinking, close velocity, mid-drag mount race, and iOS capture jump', () => {
  const rowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  const stylesSource = readSource('src/ui/components/TradePositionRow/styles.ts');
  const overlaySource = readSource('src/ui/components/TradePositionRow/OverlayActions.tsx');

  // Symmetric open/close velocity thresholds for unified UI-thread RNGH pan across iOS and Android
  assert.match(rowSource, /const TRADE_ROW_SWIPE_OPEN_VELOCITY_X = Platform\.OS === 'ios' \? -360 : -500/);
  assert.match(rowSource, /const TRADE_ROW_SWIPE_CLOSE_VELOCITY_X = Platform\.OS === 'ios' \? 360 : 500/);
  assert.match(rowSource, /event\.velocityX > TRADE_ROW_SWIPE_CLOSE_VELOCITY_X/);
  assert.match(rowSource, /event\.velocityX < TRADE_ROW_SWIPE_OPEN_VELOCITY_X/);

  // Lazy-mounted swipe overlay mounts immediately on gesture start and only unmounts after close settles (RAM-safe with no mid-drag unmount race)
  assert.match(rowSource, /const handleSwipeGestureStart = useCallback\(\(\) => \{\s*setOverlayMounted\(true\);/);
  assert.match(rowSource, /const markOverlayClosed = useCallback\(\(\) => \{\s*setOverlayMounted\(false\);/);

  // Smooth UI-thread re-grab on both iOS and Android: cancelAnimation + startDragX subtraction + completion-callback close state
  assert.match(rowSource, /cancelAnimation\(translateX\)/);
  assert.match(rowSource, /startDragX\.value = event\.translationX/);
  assert.match(rowSource, /event\.translationX - startDragX\.value/);
  assert.match(rowSource, /runOnJS\(shouldOpen \? markOverlayOpenSettled : markOverlayClosed\)\(\)/);

  // Narrow-screen safety & no button shrink on swipe-back
  assert.match(stylesSource, /maxWidth:\s*'100%'/);
  assert.doesNotMatch(stylesSource, /scale:\s*0\.96/);
  assert.match(overlaySource, /unstable_pressDelay=\{Platform\.OS === 'ios' \? 55 : 0\}/);

  // Prevent row movement and swipe drawer shrinking across both Android and iOS:
  // Unified UI-thread RNGH Gesture.Pan() yields cleanly to vertical FlatList scrolling via failOffsetY,
  // eliminates legacy JS PanResponder capture jumps, and settles interrupted/cancelled swipes in onFinalize.
  assert.doesNotMatch(rowSource, /iosSwipePanResponder|PanResponder\.create/);
  assert.match(rowSource, /Gesture\.Pan\(\)[\s\S]*\.activeOffsetX\(TRADE_ROW_SWIPE_ACTIVE_OFFSET_X\)[\s\S]*\.failOffsetY\(TRADE_ROW_SWIPE_FAIL_OFFSET_Y\)/);
  assert.match(rowSource, /<GestureDetector gesture=\{panGesture\} touchAction="pan-y">/);
  assert.match(rowSource, /\.onFinalize\(\(_event,\s*success\)\s*=>\s*\{[\s\S]*translateX\.value < TRADE_ROW_ACTIONS_WIDTH \/ 2/);

  // 3. Swipe interactions suppress accidental toggleExpand (which would resize this row and move all rows below it),
  //    allow any number of trade rows to stay swiped open simultaneously (no single-row auto-close),
  //    and keep parent FlatList vertical scroll locking + tab-blur cleanup intact.
  assert.match(rowSource, /TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS/);
  assert.match(rowSource, /export function closeActiveTradeSwipeRow/);
  assert.match(rowSource, /const openSwipeRowIds = new Set<string>\(\)/);
  assert.doesNotMatch(rowSource, /closeActiveTradeSwipeRow\(rowId\)/);
  assert.match(rowSource, /removeClippedSubviews=\{false\}/);

  const tradeScreenSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  assert.match(tradeScreenSource, /scrollEnabled=\{!rowSwipeActive\}/);
  assert.match(tradeScreenSource, /onSwipeActiveChange=\{handleRowSwipeActiveChange\}/);
  assert.match(tradeScreenSource, /closeActiveTradeSwipeRow\(\)/);
  assert.doesNotMatch(tradeScreenSource, /handleTradeListScrollBeginDrag[\s\S]*closeActiveTradeSwipeRow\(\)/);
});

test('ActionSheet and SidebarDrawer eliminate Android stale host height shrink, fontScale clipping, and iOS double keyboard subtraction', () => {
  const actionSheetSource = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  const sidebarSource = readSource('src/ui/components/SidebarDrawer.tsx');

  assert.match(actionSheetSource, /setCurrentSheetHostHeight\(/);
  assert.match(actionSheetSource, /Math\.max\(1,\s*fontScale\)/);
  assert.match(actionSheetSource, /wrapActionText/);
  assert.match(sidebarSource, /Keyboard\.dismiss\(\)/);
  assert.match(sidebarSource, /closedTranslateX = -\(Math\.max\(drawerWidth, DRAWER_WIDTH\) \+ 2\)/);
});

test('Background lifecycle guards stop WebView IPC, hidden polling, socket deadlocks, and stuck scroll pauses across Android and iOS', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const quotesWsSource = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const brokerRtSource = readSource('src/api/ws/BrokerRealtimeService.ts');
  const candlesWsSource = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');
  const nativeFocusSource = readSource('src/state/providers/nativeQueryFocus.ts');
  const appProvidersSource = readSource('src/state/providers/AppProviders.tsx');
  const scrollPauseSource = readSource('src/utils/iosScrollPauseState.ts');
  const guestFlowSource = readSource('src/features/auth/GuestFlowHost.tsx');
  const floatingPnlSource = readSource('src/features/trade/TradeTabFloatingPnl.tsx');
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const countdownScriptSource = readSource('src/features/chart/preview/liveChartPreviewCountdownScript.ts');

  // ChartScreen foreground guards
  assert.match(chartSource, /import \{ useAppForeground \} from '\.\.\/\.\.\/hooks\/useAppForeground'/);
  assert.match(chartSource, /if \(!isAppForegroundRef\.current\) \{\s*return;\s*\}/);
  assert.match(chartSource, /if \(!chartRuntimeActive \|\| !isAppForeground\)/);

  // QuotesWebSocketService post-background deadlock & NetInfo leak fixed
  assert.match(quotesWsSource, /if \(!this\.isAppActive\)/);
  assert.match(quotesWsSource, /this\.shouldReconnect = true/);

  // BrokerRealtimeService clears positions reconcile timer on suspend
  assert.match(brokerRtSource, /suspend\(\)[\s\S]*clearPositionsReconcileTimer\(false\)/);

  // CandlesWebSocketService ignores iOS inactive & stores subscription
  assert.match(candlesWsSource, /Platform\.OS === 'ios' && nextState === 'inactive'/);

  // TanStack Query ignores iOS inactive & binds onlineManager to NetInfo
  assert.match(nativeFocusSource, /state !== 'background'/);
  assert.match(appProvidersSource, /onlineManager\.setEventListener/);

  // iosScrollPauseState clears synchronously on lifecycle suspend
  assert.match(scrollPauseSource, /registerInteractionLifecycleHandler/);
  assert.match(scrollPauseSource, /forceClearIosScrollPause/);

  // GuestFlowHost & TradeTabFloatingPnl stop background/hidden polling
  assert.match(guestFlowSource, /useBrokerDirectory\(directoryNeeded\)/);
  assert.match(floatingPnlSource, /useAppForeground/);

  // OTA NetInfo background guard
  assert.match(otaSource, /AppState\.currentState !== 'active'/);

  // LiveChartPreview & countdown script stop background ticks/timers
  assert.match(previewSource, /useAppForeground/);
  assert.match(countdownScriptSource, /visibilitychange/);
});
