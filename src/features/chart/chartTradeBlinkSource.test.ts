// =============================================================================
// FILE: chartTradeBlinkSource.test.ts
//
// Source checks that stop "blinking" around trading on the chart: the Buy/Sell buttons, the open
// trade lines and labels, the Trade screen list and the trade result pop-up must not flash, jump
// or redraw from scratch while prices tick or after an order is placed. How it checks: it reads
// the components, the Chart screen and the WebView chart script as text and searches them with
// regular expressions. Nothing is run.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The Buy/Sell price tiles keep their content while an order is sent (no spinner) and do not flash
// colors on every price change.
test('chart buy/sell tiles never swap to a spinner and never animate price color per tick', () => {
  const source = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx',
  );

  // No spinner, no animation library, no old flash colors.
  assert.doesNotMatch(source, /ActivityIndicator/);
  assert.doesNotMatch(source, /from 'react-native'[\s\S]*Animated/);
  assert.doesNotMatch(source, /TRADE_BUTTON_PRICE_UP_FLASH|TRADE_BUTTON_PRICE_DOWN_FLASH/);

  // The code keeps its explaining comments about these rules.
  assert.match(source, /Busy state must NOT swap children|Keep labels, prices and touch targets stable during direct market dispatch/);
  assert.match(source, /No per-tick color animation/);

  // While busy only the border color changes; the border width stays 2, so the layout never moves.
  assert.match(source, /borderWidth: 2,\s*borderColor: sellBusy \?/);
  assert.match(source, /borderWidth: 2,\s*borderColor: buyBusy \?/);
  assert.doesNotMatch(source, /borderWidth: (?:sellBusy|buyBusy) \?/);

  // The shown prices come from the live quote; the order itself reads the current executable quote
  // at tap time and checks it can be used.
  // Display fallback stays object-based, while execution reads the imperative
  // per-symbol quote state instead of constructing a price-only object.
  assert.match(
    source,
    /resolveChartTradeButtonDisplayQuote\(\{\s*liveBid: liveQuote\?\.bid,/,
  );

  assert.match(
    source,
    /useExecutableQuote\(symbol, active, TRADE_BUTTON_QUOTE_COMMIT_INTERVAL_MS\)/,
  );

  assert.match(source, /getCurrentExecutableQuoteState/);
  assert.match(source, /resolveChartTradeQuoteAvailability\(\{/);
  assert.match(source, /getCurrentQuoteActionAvailability,/);

  // No old price-only quote object.
  assert.doesNotMatch(source, /quoteActionQuote:/);
});

// Trade line positions are rebuilt only when their geometry changes, while the P/L labels of open
// trades are updated on every quote through a small live bridge.
test('chart overlay geometry stays isolated while open-trade labels follow every quote commit', () => {
  // Read the Chart screen, the live bridge component and the WebView script.
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const liveBridge = readSource(
    'src/features/chart/components/ChartTradeOverlayLiveBridge.tsx',
  );

  const html = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // The screen keeps a geometry signature and mounts the live bridge only while the chart and
  // WebView are ready, keyed by the quote scope.
  assert.match(native, /const overlayGeometrySignature = useMemo/);
  assert.match(native, /overlayGeometrySignature,/);
  assert.match(
    native,
    /<ChartTradeOverlayLiveBridge\s+key=\{chartTradeDisplayQuoteScopeKey\}\s+active=\{chartRuntimeActive && chartCanvasReady && webViewReady\}\s+symbol=\{chartSymbol\}\s+onQuote=\{applyLiveChartTradeOverlayQuote\}/,
  );

  // The bridge listens to the quote with no delay, ignores quotes without a usable bid or ask,
  // passes the quote on and draws nothing itself.
  assert.match(liveBridge, /useLiveSymbolQuote\(symbol, active, 0\)/);
  assert.match(liveBridge, /hasLiveQuoteFeedData\(liveQuote\)/);
  assert.match(liveBridge, /\(!hasUsableBid && !hasUsableAsk\)/);
  assert.match(liveBridge, /onQuote\(liveQuote\)/);
  assert.match(liveBridge, /return null/);

  // Each quote builds small label patches from the live bid/ask and sends only those to the
  // WebView, with the chart data signature; the stored payload is patched too.
  assert.match(
    native,
    /buildChartOpenPositionLabelPatches\(\{[\s\S]*liveBid: quote\.bid,[\s\S]*liveAsk: quote\.ask,[\s\S]*liveQuote: quote/,
  );

  assert.match(
    native,
    /updateOverlayTradeLabelValues\([\s\S]*\$\{JSON\.stringify\((?:changedPatches|patches)\)\},[\s\S]*\$\{JSON\.stringify\(chartDataContextSig\)\}[\s\S]*\)/,
  );

  assert.match(
    native,
    /overlayPayloadRef\.current = applyChartOpenPositionLabelPatches\(\s*overlayPayload,\s*latestPatches\.patches/,
  );

  // No old timer that delayed label updates.
  assert.doesNotMatch(native, /overlayLabelFlushTimerRef|lastOverlayLabelFlushAtRef/);
  assert.doesNotMatch(native, /Math\.max\(0, 400 - elapsedMs\)/);

  // Patches apply only to open trade lines, and are dropped when their context key changed.
  assert.match(native, /line\.id\.startsWith\('open-'\)/);
  assert.match(
    native,
    /latestPatches\.contextKey !== chartOpenPositionLabelPatchContextKey[\s\S]*patches: \[\]/,
  );

  // The context key for patches changes with the quote scope, the position structure and the
  // buy/sell visibility; the effect reruns when it changes.
  assert.match(
    native,
    /const chartOpenPositionLabelPatchContextKey = useMemo\([\s\S]*chartTradeDisplayQuoteScopeKey,[\s\S]*chartPositionStructuralSignature,[\s\S]*chartShowOnChart\.buyTrade,[\s\S]*chartShowOnChart\.sellTrade/,
  );

  assert.match(
    native,
    /chartCanvasReady,\s*chartDataContextSig,\s*chartOpenPositionLabelPatchContextKey,\s*chartReadyEpoch,/,
  );

  // The WebView has functions to update only label values or labels, and a line signature.
  assert.match(html, /function updateOverlayTradeLabelValues\(patches\)/);
  assert.match(html, /window\.updateOverlayTradeLabelValues = updateOverlayTradeLabelValues/);
  assert.match(html, /function updateOverlayTradeLabels\(payload\)/);
  assert.match(html, /window\.updateOverlayTradeLabels = updateOverlayTradeLabels/);
  assert.match(html, /buildOverlayNativeLineSignature/);

  // A full overlay update only schedules a light price scale check; it does not recenter the
  // candles (that caused a blink).
  assert.match(
    html,
    /applyOverlayPayload\(_overlayPayload\);[\s\S]*schedulePriceScaleHealthCheck\('overlay_update', false, 1\)/,
  );

  assert.doesNotMatch(
    html,
    /applyOverlayPayload\(_overlayPayload\);[\s\S]*scheduleOverlayVisibleCandleScaleRecovery\('overlay_update'\)/,
  );
});

// Open trade lines are drawn as page elements in the WebView. They must be updated in place, never
// deleted and recreated on each tick (that caused a one-frame blink after placing an order).
test('open-trade DOM lines/labels update in place (never full-layer wipe on ticks)', () => {
  const html = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // Elements are kept by key, updated or created by key, and unused ones are removed.
  // Root cause of the post-place-order horizontal blink: open trades use
  // DOM-only lines (native lineVisible:false). Wiping the overlay layer on
  // every setLivePriceLine/refresh blanked those lines for a frame.
  assert.match(html, /var _overlayDomNodesByKey = Object\.create\(null\)/);
  assert.match(html, /function upsertOverlayDomNode\(layer, key, className\)/);
  assert.match(html, /function pruneOverlayDomNodes\(liveKeys\)/);
  assert.match(html, /NEVER wipe the whole overlay layer on routine refreshes/);
  assert.match(html, /upsertOverlayDomNode\(layer, lineKey, 'rtx5-anchored-trade-line'\)/);
  assert.match(html, /pruneOverlayDomNodes\(liveOverlayKeys\)/);

  // The layer is cleared only when there is no chart series at all.
  assert.match(
    html,
    /function refreshOverlayDomLabels\(payload\)[\s\S]*if \(!series\) \{\s*clearOverlayDomLabels\(\)/,
  );

  // A live price tick only refreshes the market price badge on the axis.
  // Live quote ticks must not rebuild trade labels — market badge only.
  assert.match(html, /function scheduleMarketPriceScaleDomOnly\(\)/);
  assert.match(html, /if \(shouldScheduleRefresh !== false\) scheduleMarketPriceScaleDomOnly\(\)/);
});

// The Trade screen keeps its whole body mounted: header, summary, then the positions list and its
// empty state, in that order. The list is never rebuilt when the screen gets focus.
test('trade screen keeps its complete retained body mounted and never remounts FlatList on focus', () => {
  const source = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const headerIndex = source.indexOf("<AppHeader title={t('Trade')} noBorder />");
  const summaryIndex = source.indexOf('<TradeSummaryHeader');
  const animatedListIndex = source.indexOf('<Animated.FlatList');
  const plainListIndex = source.indexOf('<FlatList');
  const animatedEmptyStateIndex = source.indexOf('ListEmptyComponent={', animatedListIndex);
  const plainEmptyStateIndex = source.indexOf('ListEmptyComponent={', plainListIndex);

  // The parts are found and in the right order.
  assert.notEqual(headerIndex, -1);
  assert.notEqual(animatedListIndex, -1);
  assert.notEqual(plainListIndex, -1);
  assert.ok(headerIndex < summaryIndex);
  assert.ok(summaryIndex < animatedListIndex);
  assert.ok(animatedListIndex < animatedEmptyStateIndex);
  assert.ok(plainListIndex < plainEmptyStateIndex);

  // No delayed body, the list data signature comes from the positions, and no focus counter key
  // that would remount the list.
  assert.doesNotMatch(source, /TRADE_BODY_PREWARM_DELAY_MS|routeBodyReady|showTradeBody|useDeferredRouteContentReady/);
  assert.match(source, /positionsSignature: buildOpenPositionsCacheSignature\(state\.positions\)/);
  assert.doesNotMatch(source, /key=\{`trade-positions-\$\{tradeFocusGeneration\}`\}/);
  assert.doesNotMatch(source, /tradeFocusGeneration/);
});

// The trade result pop-up is a normal view placed over the screen, not a native Modal window
// (which made the chart WebView blink). It does not fade or slide again when its content updates.
test('trade feedback modal is an absolute overlay (not RN Modal) to avoid WebView blink', () => {
  const source = readSource('src/ui/components/TradeFeedbackModal.tsx');
  assert.doesNotMatch(source, /from 'react-native'.*Modal|Modal,/);
  assert.doesNotMatch(source, /<Modal/);
  assert.doesNotMatch(source, /Animated\.timing|opacityAnim|slideAnim/,
    'receipt reconciliation must not hide and restart an already visible popup');

  // Both overlays fill the screen and sit on top of everything.
  assert.match(source, /receiptOverlay:\s*\{[\s\S]*\.\.\.StyleSheet\.absoluteFillObject/);
  assert.match(source, /overlay:\s*\{[\s\S]*\.\.\.StyleSheet\.absoluteFillObject/);
  assert.match(source, /zIndex: 10050/);
});
