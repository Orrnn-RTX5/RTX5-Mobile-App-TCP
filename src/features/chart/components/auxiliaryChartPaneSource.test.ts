// =============================================================================
// FILE: auxiliaryChartPaneSource.test.ts
//
// Tests the second chart pane (auxiliary pane) that appears when the chart screen is split, and
// the small live chart (preview) inside it. The pane has a symbol header, a live chart drawn in a
// WebView (a small built-in browser) with the Lightweight Charts library, and a SELL / lot / BUY
// trade row.
//
// How it checks: it reads the source files as plain text and searches for the key code, props and
// style values. Some tests cut out one part of a file first and search only inside it. It does not
// draw the pane.
//
// Files read: the auxiliary pane, the symbol header overlay, the native live chart preview and the
// trade buttons styles.
//
// The rules protected, in order: session reset and no work while hidden; who handles which tap;
// header content; header position; surface measuring; header candle from the right chart; trade
// row shape; trade row data; volume rules per symbol; trade row dividers; preview script and taps;
// scale settings; tap timing and WebView crash recovery; resizing.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text. Paths start from the project folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Rule: the pane is rebuilt from scratch when the broker login session changes (its key is the
// session only, not the symbol or pane), and it loads prices, symbol data and the live chart only
// while the chart screen is in focus. The pane does not manage the price subscription itself. Its
// frame keeps a 1.5 border and has no separate "active" frame style.
test('auxiliary pane is session-keyed and hidden-screen work is gated', () => {
  const source = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  assert.match(source, /useActiveBrokerQuerySession\(\)/);
  assert.match(source, /key=\{scopeKey\}/);
  assert.match(source, /const scopeKey = session\?\.cacheNamespace \?\? 'no-session'/);
  assert.doesNotMatch(source, /scopeKey[^\n]*symbol|scopeKey[^\n]*paneId|normalizeSymbol\(props\.symbol\)/);
  assert.match(source, /useExecutableQuote\([\s\S]*symbol,[\s\S]*isScreenFocused/);
  assert.match(source, /useInstrumentMeta\(symbol, isScreenFocused\)/);
  assert.match(source, /\{Platform\.OS === 'android' \|\| \(isRouteFocused && appForeground && !schemaColorsOverlayVisible\) \? \([\s\S]*<LiveChartPreviewNative/);
  assert.match(source, /<LiveChartPreviewNative[\s\S]*active=\{paneRuntimeActive\}/);
  assert.doesNotMatch(source, /^import\s+LiveChartPreviewNative\b/m);
  assert.match(source, /require\('\.\.\/preview\/LiveChartPreview\.native'\)/);
  assert.match(source, /manageQuoteSubscription=\{false\}/);
  assert.match(source, /root:\s*\{[\s\S]*borderWidth: 1\.5/);
  assert.doesNotMatch(source, /activeRoot/);
});

// Rule: only the symbol name in the header is a button (it opens the symbol picker). Single and
// double taps on the chart area go to the live chart. The header has exactly one pressable item.
test('symbol header owns picker press while the preview preserves pane gestures', () => {
  const paneSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
  const headerSource = readSource('src/features/chart/components/ChartSymbolHeaderOverlay.tsx');

  assert.match(paneSource, /<ChartSymbolHeaderOverlay[\s\S]*onSymbolPress=\{onSymbolPress\}/);
  assert.match(paneSource, /<LiveChartPreviewNative[\s\S]*onTap=\{singleTapAction\}[\s\S]*onDoubleTap=\{doubleTapAction\}/);
  assert.match(headerSource, /<Pressable[\s\S]*onPress=\{onSymbolPress\}/);
  assert.equal((headerSource.match(/<Pressable/g) ?? []).length, 1);
  assert.doesNotMatch(headerSource, /singleTapAction|doubleTapAction|onHeaderPress/);
});

// Rule: the header looks like the main chart header: full symbol name, category and live OHLC
// (open, high, low, close of the last candle) with green high and red low. It shows no timeframe.
// OHLC is hidden in compact panes and on Renko charts. The last candle comes from the live chart
// preview, not from a second price feed.
test('auxiliary header matches ticker metadata and live OHLC without a second candle hook', () => {
  const paneSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
  const headerSource = readSource('src/features/chart/components/ChartSymbolHeaderOverlay.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  // Cut out the place where the pane uses the header, to check which props it passes.
  const headerInvocationStart = paneSource.indexOf('<ChartSymbolHeaderOverlay');
  const headerInvocationEnd = paneSource.indexOf('/>', headerInvocationStart);
  const headerInvocationSource = paneSource.slice(headerInvocationStart, headerInvocationEnd);

  assert.ok(headerInvocationStart >= 0 && headerInvocationEnd > headerInvocationStart);
  assert.doesNotMatch(headerInvocationSource, /timeframe=/);
  assert.doesNotMatch(headerSource, /timeframeText|\{timeframe \?/);
  assert.match(headerSource, /resolveChartSymbolFullName\(symbol\)/);
  assert.match(headerSource, /resolveChartSymbolCategory\(symbol\)/);
  assert.match(headerSource, /CHART_OHLC_HIGH_COLOR = GDark\.trading\.profit/);
  assert.match(headerSource, /CHART_OHLC_LOW_COLOR = '#F23645'/);
  assert.match(headerSource, /\{showTicker \? \(/);
  assert.match(headerSource, /\{showOHLC && !compact \? \(/);

  // The header area appears when the ticker is on, or when OHLC is on and the chart is not Renko.
  assert.match(
    paneSource,
    /\(chartDisplay\.showTicker \|\| \(chartDisplay\.showOHLC && chartVisualType !== 'renko'\)\)/,
  );

  assert.match(
    paneSource,
    /showOHLC=\{chartDisplay\.showOHLC && chartVisualType !== 'renko'\}/,
  );

  assert.match(paneSource, /minHeight: density\.headerHeight/);
  assert.doesNotMatch(paneSource, /useLiveCandles/);
  assert.match(previewSource, /onLatestCandleChange\?\.\(\{ symbol, timeframe, candle: latestPreviewCandle \}\)/);
});

// Rule: the header floats over the chart with a see-through background, at the top, and stops
// before the price scale on the right. It has no bottom line and no text shadow, and the old grey
// background colour is gone.
test('auxiliary header overlays the chart below the retained top-axis boundary', () => {
  const paneSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
  const headerSource = readSource('src/features/chart/components/ChartSymbolHeaderOverlay.tsx');

  // Cut out the header style block of the pane.
  const headerStyleStart = paneSource.indexOf('header: {');
  const headerStyleEnd = paneSource.indexOf('\n  headerContent:', headerStyleStart);
  const headerStyleSource = paneSource.slice(headerStyleStart, headerStyleEnd);

  assert.ok(headerStyleStart >= 0 && headerStyleEnd > headerStyleStart);
  assert.match(
    paneSource,
    /styles\.header,[\s\S]*minHeight: density\.headerHeight,[\s\S]*backgroundColor: 'transparent'/,
  );

  // The chart surface comes before the floating header in the code, so the header is drawn on top.
  assert.ok(
    paneSource.indexOf('style={styles.chartSurface}')
      < paneSource.indexOf('pointerEvents="box-none"'),
  );

  assert.match(
    headerStyleSource,
    /position: 'absolute',[\s\S]*top: 1,[\s\S]*right: CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH/,
  );

  assert.match(paneSource, /chartSurface:\s*\{[\s\S]*position: 'relative'/);
  assert.doesNotMatch(paneSource, /backgroundColor: isDark \? '#171717' : '#F8FAFC'/);
  assert.doesNotMatch(headerStyleSource, /borderBottomWidth/);
  assert.doesNotMatch(headerSource, /textShadow(?:Color|Offset|Radius)/);
});

// Rule: the pane measures where its chart area is on the whole screen and reports it, so menus and
// overlays for this pane can be placed exactly. It measures again on the next frame when the pane
// id changes.
test('auxiliary chart reports its window-space surface frame for pane-local overlays', () => {
  const source = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  assert.match(source, /export type AuxiliaryChartSurfaceFrame/);
  assert.match(source, /onChartSurfaceFrameChange\?:/);
  assert.match(source, /ref=\{chartSurfaceRef\}[\s\S]*onLayout=\{handleChartSurfaceLayout\}/);
  assert.match(
    source,
    /measureInWindow\(\(x, y, width, height\) => \{[\s\S]*onChartSurfaceFrameChange\?\.\(\{ x, y, width, height \}\)/,
  );

  assert.match(
    source,
    /requestAnimationFrame\(handleChartSurfaceLayout\)[\s\S]*paneId/,
    'stable auxiliary engines must remeasure when pane ownership changes',
  );
});

// Rule: the header keeps the last candle together with its symbol and timeframe. A candle from an
// old symbol or timeframe is ignored, so the header never shows prices of the wrong chart.
test('auxiliary OHLC rejects a retained candle from a prior symbol timeframe context', () => {
  const source = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  assert.match(source, /const headerContextKey = `\$\{symbol\}\\u0000\$\{timeframe\}`/);
  assert.match(source, /latestHeaderCandleState\.contextKey === headerContextKey/);
  assert.match(source, /const payloadContextKey = `\$\{payload\.symbol\}\\u0000\$\{payload\.timeframe\}`/);
  assert.match(source, /if \(payloadContextKey !== headerContextKey\) return/);
  assert.match(source, /onLatestCandleChange=\{handleLatestHeaderCandleChange\}/);
});

// Rule: the trade row shows SELL, then the lot size, then BUY. The pane only calls the functions
// it is given for sell, buy and lot changes; it never sends orders itself.
test('each pane owns an exact callback-only SELL lot BUY row', () => {
  const source = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  // Find the SELL label, the lot value and the BUY label, and check their order.
  const sellIndex = source.indexOf('>SELL</Text>');
  const lotIndex = source.indexOf('testID={`${testID}-lot-value`}');
  const buyIndex = source.indexOf('>BUY</Text>');

  assert.ok(sellIndex >= 0);
  assert.ok(lotIndex > sellIndex);
  assert.ok(buyIndex > lotIndex);
  assert.match(source, /onSell\?: \(context: AuxiliaryChartTradeActionContext\) => void/);
  assert.match(source, /onBuy\?: \(context: AuxiliaryChartTradeActionContext\) => void/);
  assert.match(source, /onDecreaseLot\?: \(context: AuxiliaryChartTradeActionContext\) => void/);
  assert.match(source, /onIncreaseLot\?: \(context: AuxiliaryChartTradeActionContext\) => void/);
  assert.doesNotMatch(source, /useTradeHandler|createOrder|placeOrder|submitOrder/);
});

// Rule: the data given to the trade row describes the pane only (pane id, symbol, timeframe,
// decimals, volume limits, compact flag). It does not hold the live bid/ask (sell/buy prices) or
// the lot size, so the row data does not change on every price tick.
test('production trade-row context stays structural across live quote and lot ticks', () => {
  const source = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  // Cut out the row data type and the place where the row data is built.
  const typeStart = source.indexOf('export type AuxiliaryChartTradeRowRenderContext');
  const typeEnd = source.indexOf('export type AuxiliaryChartPaneProps', typeStart);
  const contextStart = source.indexOf('const tradeRowRenderContext = useMemo');
  const contextEndMatch = /\r?\n\r?\n  return \(/.exec(source.slice(contextStart));
  const contextEnd = contextStart >= 0 && contextEndMatch ? contextStart + contextEndMatch.index : -1;
  const typeSource = source.slice(typeStart, typeEnd);
  const contextSource = source.slice(contextStart, contextEnd);

  assert.ok(typeStart >= 0 && typeEnd > typeStart);
  assert.ok(contextStart >= 0 && contextEnd > contextStart);
  assert.match(typeSource, /paneId\?: string/);
  assert.match(typeSource, /symbol: string/);
  assert.match(typeSource, /timeframe: string/);
  assert.match(typeSource, /displayDecimals: number/);
  assert.match(typeSource, /volumeBounds: TradeVolumeBounds/);
  assert.match(typeSource, /compactPane: boolean/);
  assert.doesNotMatch(typeSource, /AuxiliaryChartTradeActionContext|lotSize|\bbid\b|\bask\b/);
  assert.match(contextSource, /Object\.freeze\(\{[\s\S]*paneId,[\s\S]*symbol,[\s\S]*timeframe/);
  assert.match(contextSource, /volumeBounds: paneVolumeBounds/);
  assert.doesNotMatch(contextSource, /actionContext|lotSize|\bbid\b|\bask\b/);
});

// Rule: the pane reads the minimum, maximum and step lot size of its own symbol and uses them to
// show and limit the lot size. It does not fall back to another chart's volume limits.
test('auxiliary production trade row owns its symbol volume contract', () => {
  const source = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  assert.match(source, /const \{ data: instrumentMeta \} = useInstrumentMeta\(symbol, isScreenFocused\)/);
  assert.match(
    source,
    /const paneVolumeBounds = useMemo<TradeVolumeBounds>\(\(\) => \(\{[\s\S]*minVolume: instrumentMeta\?\.minVolume[\s\S]*maxVolume: instrumentMeta\?\.maxVolume[\s\S]*stepVolume: instrumentMeta\?\.stepVolume/,
  );

  assert.match(source, /volumeBounds: paneVolumeBounds/);
  assert.match(source, /formatTradeVolume\(lotSize, paneVolumeBounds\)/);
  assert.match(source, /resolveTradeVolumeBounds\(paneVolumeBounds\)/);
  assert.doesNotMatch(source, /lotSize: number;\s*volumeBounds\?: TradeVolumeBounds/);
  assert.doesNotMatch(source, /instrumentMeta\?\.minVolume \?\? volumeBounds/);
});

// Rule: the trade row is at least as high as the compact footer row and lets content show outside
// its box, so the shared top and bottom divider lines of the trade controls stay visible.
test('production auxiliary trade row preserves both shared horizontal dividers', () => {
  const paneSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
  const stylesSource = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/styles.ts',
  );

  assert.match(paneSource, /COMPACT_TRADE_FOOTER_ROW_HEIGHT/);
  assert.match(
    paneSource,
    /styles\.renderedTradeRow,[\s\S]*minHeight: Math\.max\(COMPACT_TRADE_FOOTER_ROW_HEIGHT, density\.tradeRowHeight\)/,
  );

  assert.match(
    paneSource,
    /renderedTradeRow:\s*\{[\s\S]*minHeight: COMPACT_TRADE_FOOTER_ROW_HEIGHT,[\s\S]*overflow: 'visible'/,
  );

  assert.doesNotMatch(paneSource, /styles\.renderedTradeRow, \{ height:/);
  assert.match(
    stylesSource,
    /tradeControlsRow:\s*\{[\s\S]*borderTopWidth: 1, borderBottomWidth: 1/,
  );
});

// Rule: the preview loads the chart library from inside the app (not from the internet), keeps at
// most the given number of candles, and reports single and double taps from inside the WebView
// with the position, size and data version. A touch that moved more than 14 pixels is not a tap.
test('native preview is bundled, bounded, and reports pane taps without an overlay', () => {
  const source = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  assert.match(source, /LIGHTWEIGHT_CHARTS_JS/);
  assert.match(source, /<script>\$\{LIGHTWEIGHT_CHARTS_JS\}<\/script>/);
  assert.doesNotMatch(source, /https:\/\/unpkg\.com/);
  assert.match(source, /maxCandles\?: number/);
  assert.match(source, /sanitizePreviewCandles\(candles\)[\s\S]*slice\(-safeLimit\)/);
  assert.match(source, /PANE_TAP/);
  assert.match(source, /addEventListener\('touchstart'/);
  assert.match(source, /addEventListener\('touchend'/);
  assert.match(source, /moved <= 14/);
  assert.match(source, /PANE_DOUBLE_TAP/);
  assert.match(source, /x: x,[\s\S]*y: y,[\s\S]*width: width,[\s\S]*height: height/);
  assert.match(source, /var dataContextKey = window\._previewDataContextKey \|\| ''/);
  assert.match(source, /var dataGeneration = Number\(window\._previewDataGeneration\) \|\| 0/);
  assert.match(source, /dataContextKey: dataContextKey,[\s\S]*dataGeneration: dataGeneration/);

  // Both tap kinds are checked by the shared gesture helper before use.
  assert.equal((source.match(/resolveChartWindowPaneGesture\(/g) ?? []).length, 2);
});

// Rule: the second pane uses the same user settings as the main chart: auto scale, locked vertical
// scrolling and the volume pane, and the preview applies them.
test('auxiliary chart receives the normal chart scale and volume preferences', () => {
  const paneSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  assert.match(paneSource, /chartAutoScaleEnabled: state\.chartAutoScaleEnabled/);
  assert.match(paneSource, /chartVerticalScrollingLocked: state\.chartVerticalScrollingLocked/);
  assert.match(paneSource, /chartViewportShowVolumePane: state\.chartViewportShowVolumePane/);
  assert.match(
    paneSource,
    /<LiveChartPreviewNative[\s\S]*fullChartParity[\s\S]*autoScaleEnabled=\{chartAutoScaleEnabled\}[\s\S]*verticalScrollingLocked=\{chartVerticalScrollingLocked\}[\s\S]*showVolumePane=\{chartViewportShowVolumePane\}/,
  );

  assert.match(previewSource, /setPreviewChartAutoScaleEnabled/);
  assert.match(previewSource, /setPreviewVerticalScrollingLocked/);
});

// Rule: tap timing and safety in the preview:
// - The app waits a bit longer than the double tap time before it treats a tap as a single tap.
// - Two taps form a double tap only if close in time and place and from the same chart data.
// - When the chart data changes, a half-finished double tap is forgotten.
// - The toolbar target is claimed at once; the single tap action waits.
// - After a login or symbol change the price line colour starts fresh.
// - If the WebView process crashes, the bridge state is reset and the WebView reloads.
test('native preview debounces taps, resets price direction, and recovers WebView processes', () => {
  const source = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  // Read the two delay numbers from the source: one on the app side, one inside the WebView
  // script.
  const nativeDelay = Number(
    source.match(/const PREVIEW_PANE_DOUBLE_TAP_WINDOW_MS = (\d+)/)?.[1],
  );

  const documentDelay = Number(
    source.match(/var PREVIEW_PANE_DOUBLE_TAP_MAX_DELAY_MS = (\d+)/)?.[1],
  );

  // Both numbers exist and the app side waits longer, to leave time for the message to cross the
  // bridge.
  assert.ok(Number.isFinite(nativeDelay));
  assert.ok(Number.isFinite(documentDelay));
  assert.ok(
    nativeDelay > documentDelay,
    'native single-tap promotion needs bridge margin above double-tap recognition',
  );

  // A double tap must be within 320 ms and 24 pixels.
  assert.match(source, /var PREVIEW_PANE_DOUBLE_TAP_MAX_DELAY_MS = 320/);
  assert.match(source, /var PREVIEW_PANE_DOUBLE_TAP_MAX_DISTANCE_PX = 24/);
  assert.match(
    source,
    /previousTap\.dataContextKey === dataContextKey[\s\S]*previousTap\.dataGeneration === dataGeneration[\s\S]*elapsed <= PREVIEW_PANE_DOUBLE_TAP_MAX_DELAY_MS[\s\S]*dx \* dx \+ dy \* dy <= maxDistanceSquared/,
  );

  assert.match(
    source,
    /lastPaneTap = isDoubleTap[\s\S]*\{ x: x, y: y, at: now, dataContextKey: dataContextKey, dataGeneration: dataGeneration \}/,
  );

  // A data change saves the new key and version and resets the tap pairing.
  assert.match(
    source,
    /previewContextChanged[\s\S]*window\._previewDataGeneration = generation;[\s\S]*window\._previewDataContextKey = key;[\s\S]*if \(previewContextChanged\) resetPaneTapPairing\(\)/,
  );

  // A single tap fires after a timer; the toolbar claim happens before that timer starts; a double
  // tap cancels the waiting single tap.
  assert.match(
    source,
    /schedulePaneSingleTap[\s\S]*setTimeout\([\s\S]*onTap\(gesture\)[\s\S]*PREVIEW_PANE_DOUBLE_TAP_WINDOW_MS/,
  );

  assert.match(
    source,
    /data\.type === 'PANE_TAP'[\s\S]*onTapIntent\?\.\(gesture\);[\s\S]*schedulePaneSingleTap\(gesture\)/,
    'toolbar ownership must be claimed before waiting to confirm a single tap',
  );

  assert.match(
    source,
    /commitPaneDoubleTap[\s\S]*clearPendingPaneSingleTap\(\);[\s\S]*onDoubleTap\?\.\(gesture\)/,
  );

  // The last price and its up/down direction are cleared when the login or the symbol changes.
  assert.match(source, /useActiveBrokerCredentialScopeKey\(\)/);
  assert.match(
    source,
    /lastPreviewLinePriceRef\.current = null;[\s\S]*lastPreviewLineDirectionRef\.current = 'up';[\s\S]*\[brokerCredentialScopeKey, symbol\]/,
  );

  // On a new load or a crash (iOS and Android names), reset the bridge and reload the WebView.
  assert.match(source, /onLoadStart=\{resetWebViewBridgeState\}/);
  assert.match(source, /onContentProcessDidTerminate=\{recoverWebViewProcess\}/);
  assert.match(source, /onRenderProcessGone=\{recoverWebViewProcess\}/);
  assert.match(
    source,
    /resetWebViewBridgeState[\s\S]*setWebViewReady\(false\)[\s\S]*structuralSignatureRef\.current = ''/,
  );

  assert.match(source, /recoverWebViewProcess[\s\S]*setWebViewGeneration\(\(generation\) => generation \+ 1\)/);
});

// Rule: the preview script watches its box size and resizes the chart in place, so changing the
// split layout does not rebuild the WebView.
test('native preview follows horizontal and vertical pane resizes without remounting', () => {
  const source = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  assert.match(source, /new ResizeObserver/);
  assert.match(source, /chart\.resize\(width, height\)/);
  assert.match(source, /window\.addEventListener\('resize', resizeChartToHost\)/);
});
