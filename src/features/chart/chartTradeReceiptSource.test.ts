// =============================================================================
// FILE: chartTradeReceiptSource.test.ts
//
// Tests for the trade receipt on the chart screen. A receipt is the small bar that appears after a
// trade is filled (for example "XAUUSD Buy 0.01 Done"). It must look thin, sit inside the chart
// area, close by itself after 5 seconds, and when the user taps Buy or Sell many times fast, each
// accepted tap gets its own receipt row.
//
// How it checks: it reads the source files as plain text and searches them with patterns. It
// checks that key code pieces exist, that they come in the right order, and that some old code
// (like a trade queue limit) is gone. It does not run the screen.
//
// Files read: the native chart screen, its styles, the receipt auto-close hook, the trade button
// handler, the receipt stack component and its controller.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text. Paths start from the project folder.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Rule: a confirmed fill shows the thin receipt bar inside the chart area, it closes by itself
// after 5 seconds, and it still shows above the SL/TP panel when that panel is open. SL/TP means
// stop loss / take profit.
test('confirmed chart fills use the thin receipt inside the chart viewport', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const stylesSource = readSource('src/features/chart/ChartScreen.styles.ts');
  const autoDismissSource = readSource('src/ui/components/useConfirmedTradeReceiptAutoDismiss.ts');

  // The chart builds the receipt from the trade result and uses the auto-close hook.
  assert.match(
    chartSource,
    /const chartTradeReceipt = resolveConfirmedTradeReceipt\(tradeFeedback\)/,
  );

  assert.match(
    chartSource,
    /useConfirmedTradeReceiptAutoDismiss\(tradeFeedback, handleTradeFeedbackClose\)/,
  );

  // The receipt stays 5 seconds. The timer only closes the receipt it was started for, and the
  // timer is cleared when the receipt changes, so a new receipt is not closed too early.
  assert.match(autoDismissSource, /CONFIRMED_TRADE_RECEIPT_VISIBLE_MS = 5_000/);
  assert.match(
    autoDismissSource,
    /const activeReceiptKeyRef = useRef\(receiptKey\)[\s\S]*setTimeout\(\(\) => \{[\s\S]*activeReceiptKeyRef\.current === receiptKey[\s\S]*onClose\(\)[\s\S]*CONFIRMED_TRADE_RECEIPT_VISIBLE_MS[\s\S]*clearTimeout\(timer\)/,
  );

  // Find the function that draws the receipt bar and read a short piece after it.
  // The receipt markup is shared by two mount points: inline in the chart
  // viewport (normal flow) and through the elevated feedback portal while the
  // SL/TP trade sheet is open, so the confirmation shows ABOVE the sheet.
  const receiptRendererStart = chartSource.indexOf(
    'const renderChartTradeReceiptBar = (receipt: NonNullable<typeof chartTradeReceipt>)',
  );

  assert.notEqual(receiptRendererStart, -1);
  const receiptMarkup = chartSource.slice(receiptRendererStart, receiptRendererStart + 3000);

  // The bar shows symbol, side, volume and a done mark in this order, and tapping it closes it.
  assert.match(
    receiptMarkup,
    /chartTradeReceiptSymbol[\s\S]*receipt\.symbol[\s\S]*chartTradeReceiptSide[\s\S]*sideAccessibilityLabel[\s\S]*chartTradeReceiptVolume[\s\S]*volumeLabel[\s\S]*chartTradeReceiptDone[\s\S]*done/,
  );

  assert.match(receiptMarkup, /onPress=\{handleTradeFeedbackClose\}/);

  // The normal receipt (panel closed) must be drawn inside the chart area, before the timeframe
  // picker overlay.
  const viewportStart = chartSource.indexOf('ref={chartViewportRef}');
  const receiptStart = chartSource.indexOf(
    '{chartTradeReceipt && !showChartTradeSheet',
    viewportStart,
  );

  const timeframeOverlayStart = chartSource.indexOf('<ChartTimeframePickerOverlay', receiptStart);
  assert.notEqual(viewportStart, -1);
  assert.ok(receiptStart > viewportStart);
  assert.ok(timeframeOverlayStart > receiptStart);
  assert.match(
    chartSource.slice(receiptStart, timeframeOverlayStart),
    /renderChartTradeReceiptBar\(chartTradeReceipt\)/,
  );

  // While the SL/TP panel is open, the receipt is drawn through a raised layer (a portal) so it
  // shows above the panel, and the old trade result popup is not shown at the same time.
  assert.match(
    chartSource,
    /<ChartTradeFeedbackPortal enabled=\{showChartTradeSheet\}>[\s\S]*?\{chartTradeReceipt && showChartTradeSheet[\s\S]*?renderChartTradeReceiptBar\(chartTradeReceipt\)[\s\S]*?<TradeFeedbackModal[\s\S]*state=\{chartTradeReceipt \? TRADE_MODAL_INITIAL : tradeFeedback\}[\s\S]*?<\/ChartTradeFeedbackPortal>/,
  );

  // Cut out the receipt styles from the styles file.
  const receiptStylesStart = stylesSource.indexOf('chartTradeReceiptHost:');
  const receiptStylesEnd = stylesSource.indexOf('footerLotKeyboardProxyInput:', receiptStylesStart);
  assert.notEqual(receiptStylesStart, -1);
  assert.ok(receiptStylesEnd > receiptStylesStart);
  const receiptStyles = stylesSource.slice(receiptStylesStart, receiptStylesEnd);

  // The bar is thin and narrow: centred near the bottom, at most 230 wide, 40 high, with a colour
  // strip on the left. The volume box keeps a fixed width and does not shrink.
  assert.match(
    receiptStyles,
    /left: 0[\s\S]*right: 0[\s\S]*bottom: 16[\s\S]*alignItems: 'center'[\s\S]*chartTradeReceiptBar:[\s\S]*width: '90%'[\s\S]*minWidth: 0[\s\S]*maxWidth: 230[\s\S]*minHeight: 40[\s\S]*flexDirection: 'row'[\s\S]*backgroundColor: isDark \? T\.glass2 : '#FFFFFF'[\s\S]*borderLeftWidth: 3[\s\S]*borderRadius: 2[\s\S]*paddingHorizontal: 10[\s\S]*elevation: 6[\s\S]*gap: 8/,
  );

  assert.match(
    receiptStyles,
    /chartTradeReceiptVolume:[\s\S]*minWidth: 44[\s\S]*flexGrow: 0[\s\S]*flexShrink: 0/,
  );

  // The old tall card look (big height, round icon, big corners) must not come back.
  assert.doesNotMatch(
    receiptStyles,
    /minHeight: 68|width: 42|height: 42|borderRadius: 16|paddingVertical: 12/,
  );
});

// Rule: when the user taps trade buttons quickly, every accepted tap is sent at once and gets its
// own receipt row, like MT5 (the MetaTrader 5 trading platform). There is no queue limit. Receipts
// belong to the chart pane that sent the trade.
test('rapid chart trades use one uncapped MT5-style receipt row per accepted tap', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const handlerSource = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts',
  );

  const stackSource = readSource(
    'src/features/chart/components/ChartTradeReceiptStack.tsx',
  );

  const controllerSource = readSource(
    'src/features/chart/components/chartTradeReceiptStackController.ts',
  );

  // The old trade queue with a size limit and a "queue full" message must be gone.
  assert.doesNotMatch(
    handlerSource,
    /CHART_TRADE_QUEUE_LIMIT|pendingTradeCount|TRADE-QUEUE-FULL|Trade Queue Full|tradeQueueRef|processNextQueuedTrade/,
  );

  // Each trade is sent at once, a "pending" event is sent first, and the result is reported as
  // confirmed or unconfirmed depending on the server proof.
  assert.match(
    handlerSource,
    /dispatchChartTradeImmediately\(\{[\s\S]*emitTradeQueueEvent\(trade, 'pending'\);[\s\S]*dispatch: dispatchAcceptedChartTrade/,
  );

  assert.match(
    handlerSource,
    /reportAcceptedTradeResult\([\s\S]*executionEvidence\.confirmed \? 'confirmed' : 'unconfirmed'/,
  );

  // The handler tracks whether it is still on screen. After it is gone it does not send more
  // events, but it still frees the saved SL/TP draft of the trade.
  assert.match(
    handlerSource,
    /const mountedRef = (?:React\.)?useRef\(true\)[\s\S]*mountedRef\.current = false/,
  );

  assert.match(
    handlerSource,
    /onSuccess: \(data: any\) => \{[\s\S]*if \(!mountedRef\.current\) \{[\s\S]*releaseChartProtectionDraftSubmission\(acceptedTrade\.protectionDraftId\)/,
  );

  assert.match(
    handlerSource,
    /const emitTradeQueueEvent = (?:React\.)?useCallback\([\s\S]*if \(!mountedRef\.current\) return;/,
  );

  // The chart creates the receipt stack controller and passes each trade event to it.
  assert.match(
    chartSource,
    /createChartTradeReceiptStackController\(\)[\s\S]*handleChartTradeQueueEvent[\s\S]*chartTradeReceiptStackController\.applyEvent\(event\)/,
  );

  // There are exactly three receipt stacks: one for each of the two split chart panes and one in
  // the raised layer above the SL/TP panel.
  assert.equal(
    chartSource.match(/<ChartTradeReceiptStack/g)?.length,
    3,
    'filtered stacks must cover both divided panes plus the elevated trade-sheet portal',
  );

  // Find where the chart's outer vertical scroll area starts and ends.
  const chartScrollRefIndex = chartSource.indexOf('ref={chartScrollRef}');
  const outerScrollStart = chartSource.lastIndexOf('<ScrollView', chartScrollRefIndex);
  const chartTradeOverlayLayerIndex = chartSource.indexOf(
    '{chartTradeOverlayLayer}',
    chartScrollRefIndex,
  );

  const outerScrollEnd = chartSource.lastIndexOf(
    '</ScrollView>',
    chartTradeOverlayLayerIndex,
  );

  assert.ok(chartScrollRefIndex > outerScrollStart);
  assert.ok(chartTradeOverlayLayerIndex > outerScrollEnd);

  // No receipt list may be inside that scroll area. A vertical list inside a vertical scroll area
  // causes scrolling problems in React Native.
  assert.doesNotMatch(
    chartSource.slice(outerScrollStart, outerScrollEnd),
    /<ChartTradeReceiptStack/,
    'a vertical FlatList receipt stack must not mount inside the chart vertical ScrollView',
  );

  // The normal receipt stack sits next to the scroll area and is placed over the chart area.
  assert.match(
    chartSource.slice(outerScrollEnd, chartTradeOverlayLayerIndex),
    /chartTradeReceiptViewportStyle[\s\S]*<ChartTradeReceiptStack/,
    'the normal receipt stack must remain aligned to the chart viewport as a ScrollView sibling',
  );

  // The stack listens to the controller for changes, and its width follows the screen and pane
  // width.
  assert.match(stackSource, /useSyncExternalStore\([\s\S]*controller\.subscribe/);
  assert.match(
    stackSource,
    /const preferredListWidth = Math\.min\(268, Math\.max\(244, windowWidth \* 0\.64\)\);[\s\S]*Number\(paneWidth\) - 12/,
  );
  assert.match(stackSource, /case 'failed':\s*return 'order failed';/);
  assert.match(
    chartSource,
    /handleChartTradeQueueEvent[\s\S]*event\.status === 'confirmed' \|\| event\.status === 'failed'/,
  );

  // Each trade remembers which chart pane sent it, and each stack only shows receipts of its pane.
  assert.match(
    handlerSource,
    /const acceptedTrade: AcceptedChartTrade = \{[\s\S]*chartWindowPaneId \? \{ chartWindowPaneId \}/,
  );

  assert.match(
    handlerSource,
    /chartWindowPaneId: acceptedTrade\.chartWindowPaneId/,
  );

  assert.match(
    stackSource,
    /selectChartTradeReceiptSnapshotForPane\(snapshot, chartWindowPaneId\)/,
  );

  // The main pane and the second pane each pass their own pane id and width to their stack.
  assert.match(
    chartSource,
    /chartWindowPaneId=\{chartWindows\.activePane\.id\}[\s\S]*paneWidth=\{chartTapMenuViewport\.width\}/,
  );

  assert.match(
    chartSource,
    /chartWindowPaneId=\{auxiliaryChartPaneViewport\.paneId\}[\s\S]*paneWidth=\{auxiliaryChartPaneViewport\.width\}/,
  );

  // The side label has a fixed width so rows line up.
  assert.match(
    stackSource,
    /side:\s*\{[\s\S]*?width: 36,[\s\S]*?marginLeft: 8,[\s\S]*?textAlign: 'center'/,
  );

  // The stack is a list keyed by the trade's queue id. A pending row shows a spinner and each row
  // can be closed by a tap.
  assert.match(stackSource, /<FlatList[\s\S]*data=\{receipts\}[\s\S]*keyExtractor=\{\(item\) => String\(item\.queueId\)\}/);
  assert.match(stackSource, /event\.status === 'pending'[\s\S]*<ActivityIndicator/);
  assert.match(stackSource, /onPress=\{\(\) => onDismiss\(event\.queueId\)\}/);

  // The controller adds a new row for a new trade, has a timer per row for auto-close, removes
  // rows one by one, and never cuts the list to a fixed size.
  assert.match(
    controllerSource,
    /if \(existingIndex < 0\) \{[\s\S]*?return \[\.\.\.snapshot, event\];/,
  );
  // Identical repeated failures coalesce into the existing failed row.
  assert.match(controllerSource, /findDuplicateFailedReceipt/);
  assert.match(controllerSource, /failureCount/);

  assert.match(controllerSource, /const dismissTimers = new Map<number,/);
  assert.match(controllerSource, /removeChartTradeReceipt\(snapshot, queueId\)/);
  assert.doesNotMatch(controllerSource, /\.slice\(0\s*,/);
});
