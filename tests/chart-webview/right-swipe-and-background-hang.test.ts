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

  // Symmetric close velocity thresholds on Android/Web and iOS
  assert.match(rowSource, /TRADE_ROW_SWIPE_CLOSE_VELOCITY_X/);
  assert.match(rowSource, /TRADE_ROW_IOS_SWIPE_CLOSE_VELOCITY_X/);
  assert.match(rowSource, /event\.velocityX > TRADE_ROW_SWIPE_CLOSE_VELOCITY_X/);
  assert.match(rowSource, /gestureState\.vx > TRADE_ROW_IOS_SWIPE_CLOSE_VELOCITY_X/);

  // No mid-drag lazy mount race on active rows
  assert.doesNotMatch(rowSource, /overlayMounted/);

  // iOS smooth re-grab: cancelAnimation + claimDxRef subtraction + completion-callback close state
  assert.match(rowSource, /cancelAnimation\(translateX\)/);
  assert.match(rowSource, /claimDxRef/);
  assert.match(rowSource, /gestureState\.dx - claimDxRef\.current/);

  // Narrow-screen safety & no button shrink on swipe-back
  assert.match(stylesSource, /maxWidth:\s*'100%'/);
  assert.doesNotMatch(stylesSource, /scale:\s*0\.96/);
  assert.match(overlaySource, /unstable_pressDelay=\{Platform\.OS === 'ios' \? 55 : 0\}/);

  // Prevent row movement and swipe drawer shrinking across both Android and iOS:
  // 1. iOS blocks native UIScrollView once horizontal swipe is claimed and snaps cleanly on terminate.
  assert.match(rowSource, /onShouldBlockNativeResponder:\s*\(\)\s*=>\s*swipeActiveRef\.current/);
  assert.match(rowSource, /onPanResponderTerminate:[\s\S]*translateX\.value < TRADE_ROW_ACTIONS_WIDTH \/ 2/);

  // 2. Android pan settles interrupted/cancelled swipes in onFinalize and suppresses first-frame offset jump.
  assert.match(rowSource, /\.onFinalize\(\(_event,\s*success\)\s*=>\s*\{/);
  assert.match(rowSource, /event\.translationX - startDragX\.value/);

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
  assert.match(sidebarSource, /closedTranslateX = -\(drawerWidth \+ 2\)/);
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
