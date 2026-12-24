// =============================================================================
// FILE: chartOverlayBridgeStability.test.ts
//
// Stability checks for the "overlay bridge": the code that sends trade lines and labels from the
// app to the chart WebView and draws them there. Overlays are everything drawn on top of the
// candles: open position lines, pending order lines, SL/TP lines (stop loss / take profit), their
// labels, the price boxes on the right price axis, and markers. The chart itself is drawn in a
// WebView (a small built-in browser) with the Lightweight Charts library; the app and the WebView
// talk by sending messages ("bridge"). How it checks: almost every test reads source files as text
// (the native and web Chart screens, the WebView script in ChartWebViewHtml.ts, the trade sheet
// and buttons, Chart preferences, the Order Ticket screen) and searches them with regular
// expressions. Some tests cut out one function body by name first. Each check carries a message
// that says the rule it protects. Only the last test runs real code (the overlay payload builder).
// Main areas protected, in order:
// - price lines and markers survive data reloads and chart rebuilds, and are re-sent when lost;
// - dragging SL/TP lines sends the right messages and saves through the shared modify path;
// - chart gestures stay smooth (no heavy redraws while the finger moves);
// - pending and market orders from the chart send SL/TP only when they should;
// - the header OHLC colors (open, high, low, close), label placement and right-axis price boxes;
// - trade lines never squash the candle price range (autoscale);
// - Chart preferences switches and native back navigation (no custom PanResponder).
// A failing check here usually means a rename or refactor removed a protection; read its message.
// =============================================================================

// Test tools, the overlay payload builder, and helpers that read the Chart screen source, cut out
// one function body by name, and assert that a text matches a pattern (with a message).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildChartOverlayPayload,
  type ChartOverlayCandle,
} from './chartOverlays';
import {
  assertSourceContains,
  extractFunctionBody,
  readChartScreenSource,
} from './testing/chartStabilityTestUtils';

// The source files this test reads as text: the native Chart screen, the web Chart screen and the
// WebView chart script.
const nativeSource = readChartScreenSource();

const webSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.web.tsx'),
  'utf8',
);

const webViewHtmlSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
  'utf8',
);

// The native screen and the WebView script joined into one text, so a check can find code in
// either of them (many flows start in the app and finish in the WebView).
const source = `${nativeSource}\n${webViewHtmlSource}`;

// The trade sheet, the Buy/Sell buttons and their tap handler, the order payload builder and the
// Order Ticket screen, read as text for the order-sending checks.
const chartTradeFeatureSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/components/ChartTradeFeature.tsx'),
  'utf8',
);

const chartTradeButtonsFeatureSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx'),
  'utf8',
);

const chartTradeHandlerSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts'),
  'utf8',
);

const chartTradeActionsSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/chartTradeActions.ts'),
  'utf8',
);

const orderTicketSource = readFileSync(
  resolve(process.cwd(), 'src/features/trade/OrderTicketScreen.tsx'),
  'utf8',
);

// The Chart preferences screen and the "show on chart" settings list.
const chartSettingsScreenSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartSettingsScreen.tsx'),
  'utf8',
);

const chartShowOnChartSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/chartShowOnChart.ts'),
  'utf8',
);

// A full set of chart colors for the payload test at the end.
const TEST_CHART_COLORS = {
  background: '#000000',
  foreground: '#94A3B8',
  grid: 'rgba(255,255,255,0.04)',
  candlesUptrend: '#2962FF',
  candlesDowntrend: '#EF5350',
  hollowBody: '#1E293B',
  barsUptrend: '#2962FF',
  barsDowntrend: '#EF5350',
  lineBody: '#2962FF',
  tradeOpen: '#2962FF',
  tradeTpSl: '#089981',
  tradeStopOut: '#DC2626',
} as const;

// Thirty one-minute sample candles with slowly rising prices, for the payload test at the end.
const candles: ChartOverlayCandle[] = Array.from({ length: 30 }, (_, index) => ({
  time: 1_700_000_000 + index * 60,
  open: 1.1 + index * 0.0001,
  high: 1.101 + index * 0.0001,
  low: 1.099 + index * 0.0001,
  close: 1.1005 + index * 0.0001,
  volume: 10 + index,
}));

// When new candle data is loaded into the same series, the chart library drops its price lines.
// The WebView must forget the old line handles and draw the overlays again. The marker handle
// (small icons on candles) must be kept, so it can still be updated or removed.
test('overlay bridge: price lines are recreated while marker primitive survives same-series setData', () => {
  // Cut out the WebView function that loads candle data.
  const body = extractFunctionBody(source, 'updateChartData');

  assertSourceContains(body, /series\.setData\(mapped\)/, 'chart data reload must call setData');
  assertSourceContains(body, /_positionLinesArr = \[\]/, 'stale price-line refs must be cleared after setData');
  assertSourceContains(body, /applyOverlayPayload\(_overlayPayload\)/, 'overlay payload must be recreated after setData');
  assert.doesNotMatch(
    body,
    /_overlayMarkers = null/,
    'same-series setData must retain the attached marker handle so it can still be updated or detached',
  );
});

// When the whole chart is rebuilt, markers are removed before the old chart is destroyed, and the
// "nothing changed" shortcut must first prove that the markers belong to the new series.
test('overlay bridge: full chart rebuild detaches markers and forces attachment to the replacement series', () => {
  const doInitBody = extractFunctionBody(source, '_doInitChart');
  const clearMarkersBody = extractFunctionBody(source, 'clearOverlayMarkers');
  const applyBody = extractFunctionBody(source, 'applyOverlayPayload');

  // Teardown order: remove markers, then remove the chart.
  assertSourceContains(
    doInitBody,
    /if \(chart\) \{[\s\S]*clearOverlayMarkers\(\)[\s\S]*chart\.remove\(\)/,
    'full chart teardown must detach markers before destroying their series',
  );

  // Marker clean-up frees the marker object and resets the saved signature, so the next apply does
  // not think nothing changed.
  assertSourceContains(
    clearMarkersBody,
    /_overlayMarkers\.detach\(\)[\s\S]*_overlayMarkers = null[\s\S]*_lastAppliedOverlayNativeSignature = ''/,
    'marker cleanup must release the primitive and invalidate the old-series signature',
  );

  // The fast path checks that the markers are attached to the current series.
  assertSourceContains(
    applyBody,
    /markersAttachedToCurrentSeries[\s\S]*typeof _overlayMarkers\.getSeries !== 'function'[\s\S]*_overlayMarkers\.getSeries\(\) === series[\s\S]*nativeGeometryUnchanged/,
    'the unchanged fast path must prove expected markers belong to the current series',
  );
});

// Overlays must reappear after the chart is built, and the app must push the latest overlays as
// soon as the WebView reports that it is ready (the CHART_READY message), together with the
// signature of the current chart data.
test('overlay bridge: overlays reapply after chart init and CHART_READY', () => {
  const doInitBody = extractFunctionBody(source, '_doInitChart');

  assertSourceContains(doInitBody, /applyOverlayPayload\(_overlayPayload\)/, 'chart init must apply cached overlays once series exists');
  assertSourceContains(
    source,
    /msg\.type === 'CHART_READY'[\s\S]*setChartOverlays\(\s*\$\{JSON\.stringify\(latestOverlay\)\},\s*\$\{JSON\.stringify\(chartDataContextSig\)\}\s*\)/,
    'CHART_READY must immediately push the latest overlay for the active chart context',
  );
});

// A message to the WebView can be lost. Two safety nets repair that: the WebView regularly
// compares the number of drawn price lines with what it should have, and the app re-sends the
// overlays every 30 seconds.
test('overlay bridge: overlay resync timer repairs missed injection', () => {
  const body = extractFunctionBody(source, 'startOverlayResync');

  assertSourceContains(body, /setInterval\(function\(\)/, 'WebView overlay resync must run on an interval');
  assertSourceContains(body, /_positionLinesArr\.length !== countOverlayNativePriceLines\(_overlayPayload\.priceLines\)/, 'resync must detect missing native price lines');
  assertSourceContains(body, /applyOverlayPayload\(_overlayPayload\)/, 'resync must recreate missing overlays');
  assertSourceContains(
    source,
    /const startResyncInterval = [\s\S]*return setInterval\(\(\) => \{[\s\S]*setChartOverlays\(\s*\$\{JSON\.stringify\(payload\)\},\s*\$\{JSON\.stringify\(chartDataContextSig\)\}\s*\)[\s\S]*\}, 30000\);[\s\S]*const resyncInterval = startResyncInterval\(latestPayload\);/,
    'native overlay bridge must periodically re-push overlays on the geometry path',
  );
});

// SL/TP lines that can be dragged report each drag step to the app, and draft SL/TP lines are
// built with the right rules.
test('overlay bridge: draggable SL and TP lines emit CHART_TRADE_LINE_DRAG', () => {
  const postDragBody = extractFunctionBody(source, 'postChartTradeLineDrag');

  // Cut out the part of the Chart screen that builds the draft (preview) SL/TP lines.
  const previewLinesSource = source.slice(source.indexOf('const chartTradePreviewLines'), source.indexOf('const chartType = chartVisualType'));

  // Each drag message has the right type, the drag phase (start, move, end) and the line's key.
  assertSourceContains(postDragBody, /type: 'CHART_TRADE_LINE_DRAG'/, 'drag events must use the chart trade-line event type');
  assertSourceContains(postDragBody, /phase: phase/, 'drag events must include phase');
  assertSourceContains(postDragBody, /dragKey: dragKey/, 'drag events must include dragKey');

  // When the broker does not allow changing SL/TP yet ("locked"), the draft lines get no drag key.
  assertSourceContains(previewLinesSource, /const chartTradeSlDragKey = chartProtectionBackendLocked\s*\? undefined\s*:\s*previewPositionTarget[\s\S]*buildChartPositionStopDragKey\(previewPositionTarget\.id, 'sl'\)[\s\S]*: 'sl'/, 'SL preview must be non-draggable while its broker capability is locked');
  assertSourceContains(previewLinesSource, /const chartTradeTpDragKey = chartProtectionBackendLocked\s*\? undefined\s*:\s*previewPositionTarget[\s\S]*buildChartPositionStopDragKey\(previewPositionTarget\.id, 'tp'\)[\s\S]*: 'tp'/, 'TP preview must be non-draggable while its broker capability is locked');

  // A saved SL on the position hides only the SL draft, and a saved TP hides only the TP draft.
  // The other draft must still be drawn.
  assertSourceContains(
    previewLinesSource,
    /const previewPositionTarget = chartDirectProtectionActive\s*\? null\s*: chartTradePositionStopTarget[\s\S]*const positionHasSl =[\s\S]*Number\(previewPositionTarget\?\.sl\) > 0[\s\S]*const positionHasTp =[\s\S]*Number\(previewPositionTarget\?\.tp\) > 0/,
    'persisted SL and TP levels must suppress only their own matching draft',
  );

  assertSourceContains(
    previewLinesSource,
    /if \(!positionHasTp && chartTradeTpEnabled[\s\S]*id: 'chart-trade-tp-preview'/,
    'a selected position with no persisted TP must still render its TP draft',
  );

  assertSourceContains(
    previewLinesSource,
    /if \(!positionHasSl && chartTradeSlEnabled[\s\S]*id: 'chart-trade-sl-preview'/,
    'a selected position with no persisted SL must still render its SL draft',
  );

  assert.doesNotMatch(
    previewLinesSource,
    /renderPositionStopsFromOpenPosition/,
    'one persisted position level must not blanket-suppress both drafts',
  );

  // Draft labels sit on the line and stay below the chart header (symbol name and OHLC row).
  assertSourceContains(previewLinesSource, /id: 'chart-trade-sl-preview'[\s\S]*labelPlacement: 'line'[\s\S]*labelMinTop: chartDisplay\.showTicker \|\| chartDisplay\.showOHLC \? 78 : undefined[\s\S]*dragKey: chartTradeSlDragKey/, 'SL preview line must draw to the right price scale below the native chart header');
  assertSourceContains(previewLinesSource, /id: 'chart-trade-tp-preview'[\s\S]*labelPlacement: 'line'[\s\S]*labelMinTop: chartDisplay\.showTicker \|\| chartDisplay\.showOHLC \? 78 : undefined[\s\S]*dragKey: chartTradeTpDragKey/, 'TP preview line must draw to the right price scale below the native chart header');

  // Cut the TP draft code and the SL draft code apart, to check their colors.
  const tpPreviewSource = previewLinesSource.slice(
    previewLinesSource.indexOf("if (!positionHasTp"),
    previewLinesSource.indexOf("if (!positionHasSl"),
  );

  const slPreviewSource = previewLinesSource.slice(previewLinesSource.indexOf("if (!positionHasSl"));

  // TP drafts are always green and SL drafts always red, even if the expected profit would say
  // otherwise. The color shows the kind of line, not the money.
  assertSourceContains(
    tpPreviewSource,
    /labelSideColor: tpColor,\s*labelValueColor: tpColor,/,
    'a TP draft must keep both parts of its label green even when its projected value is negative',
  );

  assertSourceContains(
    slPreviewSource,
    /labelSideColor: slColor,\s*labelValueColor: slColor,/,
    'an SL draft must keep both parts of its label red even when its projected value is positive',
  );

  assert.doesNotMatch(
    previewLinesSource,
    /tpProjectedPnl|slProjectedPnl/,
    'draft protection colors must not branch on projected profit or loss',
  );
});

// Dragging the SL or TP of an open position and letting go sends one "modify position" request
// through the shared coordinator (the one place that sends modify requests per ticket). A ticket
// is the broker's id number of a position.
test('overlay bridge: dragged open-position SL/TP commits through the shared exact-ticket coordinator', () => {
  // Find where each callback starts and ends in the Chart screen source.
  const sharedCommitStart = nativeSource.indexOf('const commitChartPositionStopLevels = useCallback');
  const commitStart = nativeSource.indexOf('const commitChartPositionStopDrag = useCallback');
  const sharedCommitEnd = nativeSource.indexOf('const commitChartTradeSheetStopsForPosition = useCallback', sharedCommitStart);
  const commitEnd = nativeSource.indexOf('const handleChartPositionStopDragMessage = useCallback', commitStart);
  const handlerEnd = nativeSource.indexOf('const handleChartTradePreviewDragMessage = useCallback', commitEnd);

  // Every boundary must be found, or the cut-out text would be wrong.
  assert.notEqual(sharedCommitStart, -1, 'shared position stop commit callback must exist');
  assert.notEqual(sharedCommitEnd, -1, 'shared position stop commit callback boundary must exist');
  assert.notEqual(commitStart, -1, 'commitChartPositionStopDrag callback must exist');
  assert.notEqual(commitEnd, -1, 'handleChartPositionStopDragMessage callback must exist');
  assert.notEqual(handlerEnd, -1, 'chart trade preview drag callback must still exist');

  // The shared commit, the drag commit, the drag message handler and the drag preview code.
  const sharedCommitSource = nativeSource.slice(sharedCommitStart, sharedCommitEnd);
  const commitSource = nativeSource.slice(commitStart, commitEnd);
  const handlerSource = nativeSource.slice(commitEnd, handlerEnd);
  const dragPreviewStart = nativeSource.indexOf('const previewDragKeys = Object.keys(chartPositionStopDragPreviews)');
  const dragPreviewEnd = nativeSource.indexOf('if (chartTradePreviewLines.length === 0)', dragPreviewStart);
  assert.notEqual(dragPreviewStart, -1, 'dragPreviewStart boundary must exist');
  assert.notEqual(dragPreviewEnd, -1, 'dragPreviewEnd boundary must exist');
  const dragPreviewSource = nativeSource.slice(dragPreviewStart, dragPreviewEnd);

  // The handler reads the position and the line from the drag key, and saves only on release.
  assertSourceContains(
    handlerSource,
    /parseChartPositionStopDragKey\(msg\?\.dragKey\)[\s\S]*phase === 'end'[\s\S]*commitChartPositionStopDrag\(target, nextPrice\)/,
    'open-position SL/TP drag messages must parse the position key and commit only on release',
  );

  // Dragging a line of the position that is already selected must not reload it, or the other
  // local draft would be lost.
  assertSourceContains(
    handlerSource,
    /if \(selectedChartPositionTicket !== target\.positionId\) \{\s*handleSelectChartPositionTicket\(target\.positionId\);\s*\}/,
    'dragging an already-selected draft must not rehydrate the ticket and disable its other local draft',
  );

  // While dragging, a saved line keeps its own color; it does not flip with the expected profit.
  assertSourceContains(
    dragPreviewSource,
    /labelValueColor: line\.color/,
    'dragged persisted SL/TP labels must retain the semantic color of their source line',
  );

  assert.doesNotMatch(
    dragPreviewSource,
    /projectedPnl/,
    'dragged persisted SL/TP label colors must not flip with projected profit or loss',
  );

  // If modifying is locked for this broker, a late drag message is accepted but changes nothing.
  assertSourceContains(
    handlerSource,
    /if \(existingPositionModifyBackendLocked\) \{\s*return true;\s*\}/,
    'stale position drag messages must be consumed without local state changes while modification is locked',
  );

  // Dragging the SL keeps the current TP, and dragging the TP keeps the current SL.
  assertSourceContains(
    commitSource,
    /const requestedSl = target\.kind === 'sl' \? nextPrice : previousSl[\s\S]*const requestedTp = target\.kind === 'tp' \? nextPrice : previousTp/,
    'dragging one stop level must preserve the other stop level',
  );

  // Release hands both levels to the shared commit, and the dragged line stays until the server
  // confirms the change without reverting a newer drag that started before the earlier one settled.
  assertSourceContains(
    commitSource,
    /commitChartPositionStopLevels\(\s*position\.id,\s*requestedSl,\s*requestedTp,\s*\(\) => \{[\s\S]*clearChartPositionStopDragPreview\(dragKey, nextPrice\);[\s\S]*revertChartPositionStopOverlayInWebView\(dragKey\);[\s\S]*\},?\s*\)/,
    'drag release must hand the requested SL/TP values to the shared committer and retain the live draft until reconciliation settles',
  );

  // The request carries the exact ticket, symbol and account, plus ONLY the changed SL/TP field(s)
  // so dragging TP never sends stale `price_sl: 0` (BIN_FLAG_CLEAR_SL) and wipes SL.
  assertSourceContains(
    sharedCommitSource,
    /submitModifyPosition\(\{\s*ticket: position\.id,\s*symbol: position\.symbol,\s*accountLogin: sessionCapture\.session\.accountLogin,\s*request: \{\s*\.\.\.\(slChanged \? \{ price_sl: requestedSl \} : \{\}\),\s*\.\.\.\(tpChanged \? \{ price_tp: requestedTp \} : \{\}\),\s*\},\s*\}\)/,
    'shared stop commit must submit the exact position and only changed SL/TP fields through the session coordinator',
  );

  // The chart must not call the positions API directly, and must not paint the new SL/TP as if it
  // were already confirmed.
  assert.doesNotMatch(
    sharedCommitSource,
    /positionsApi\s*\.modifyPosition|applyLocalStopPatch|clientModifiedAt/,
    'chart must not bypass the coordinator or paint proposed SL/TP as confirmed state',
  );

  // Price checks use the real tick size (smallest price step) and do not invent one.
  assertSourceContains(
    sharedCommitSource,
    /pointSize: chartProtectionTickSize \?\? 0/,
    'existing-position validation must not invent point or minimum-distance metadata',
  );

  // The SL/TP switches in the top chart sheet save through the same modify path.
  assertSourceContains(
    nativeSource,
    /const handleToggleChartTradeStopLevel = useCallback[\s\S]*commitChartTradeSheetStopsForPosition\(positionTarget, nextPrice, currentTp\)[\s\S]*commitChartTradeSheetStopsForPosition\(positionTarget, currentSl, nextPrice\)/,
    'top chart SL/TP sheet toggles must save enabled stop levels through the position modify path',
  );

  // Drag messages go first to the position handler, then to the new-trade draft handler.
  assertSourceContains(
    nativeSource,
    /msg\.type === 'CHART_TRADE_LINE_DRAG'[\s\S]*if \(!handleChartPositionStopDragMessage\(msg\)\) \{[\s\S]*handleChartTradePreviewDragMessage\(msg\)/,
    'position stop drags must be handled before falling back to the new-trade preview drag handler',
  );

  // Saved SL/TP lines get drag keys only when the broker allows changing them.
  assertSourceContains(
    nativeSource,
    /allowPositionStopDragging: !existingPositionModifyBackendLocked/,
    'persisted position SL/TP lines must receive drag keys only when the active broker capability is enabled',
  );
});

// The chart remembers the exact ticket the user is editing, not "the first position on this
// symbol", and it shows the coordinator's progress (pending, checking, unknown, changed
// elsewhere).
test('chart modify selection stays ticket-durable and exposes coordinator reconciliation state', () => {
  // When only one position exists on the symbol, its ticket is stored as the selection.
  assertSourceContains(
    nativeSource,
    /setSelectedChartPositionTicket\(String\(chartMatchingPositionCandidates\[0\]\.id\)\)/,
    'the sole same-symbol position must be materialized as an exact selected ticket',
  );

  // Cut out the function that decides which position the SL/TP controls act on.
  const targetResolverStart = nativeSource.indexOf('const resolveSingleChartPositionStopTarget = useCallback');
  const targetResolverEnd = nativeSource.indexOf('const chartTradePositionStopTarget = useMemo', targetResolverStart);
  const targetResolverSource = nativeSource.slice(targetResolverStart, targetResolverEnd);

  // It uses only the stored ticket; it never quietly switches to another position on the symbol.
  assertSourceContains(
    targetResolverSource,
    /if \(selectedChartPosition\) \{\s*return selectedChartPosition;\s*\}[\s\S]*return null;/,
    'the resolver must use only the durable selected ticket',
  );

  assert.doesNotMatch(
    targetResolverSource,
    /chartMatchingPositionCandidates\[0\]/,
    'a same-symbol replacement must not silently become the selected ticket',
  );

  // Cut out the effect that runs when the selected ticket disappears (for example it was closed).
  const missingTicketEffectStart = nativeSource.indexOf(
    '    if (!selectedChartPositionTicket) return;',
  );

  const missingTicketEffectEnd = nativeSource.indexOf(
    '  useEffect(() => {',
    missingTicketEffectStart + 1,
  );

  assert.notEqual(missingTicketEffectStart, -1, 'missing-ticket cleanup effect must exist');
  assert.notEqual(missingTicketEffectEnd, -1, 'missing-ticket cleanup effect boundary must exist');
  const missingTicketEffectSource = nativeSource.slice(
    missingTicketEffectStart,
    missingTicketEffectEnd,
  );

  // After that, the symbol is blocked from picking another position while others remain.
  assertSourceContains(
    missingTicketEffectSource,
    /setInvalidatedChartPositionSymbol\([\s\S]*chartMatchingPositionCandidates\.length > 0[\s\S]*normalizedChartPositionSymbol[\s\S]*: null[\s\S]*\)/,
    'a removed ticket must block same-symbol retargeting while another candidate remains',
  );

  // The selection and every local SL/TP draft, editor and lock are cleared.
  assertSourceContains(
    missingTicketEffectSource,
    /setSelectedChartPositionTicket\(null\)[\s\S]*setChartTradeSlEnabled\(false\)[\s\S]*setChartTradeSlPrice\(0\)[\s\S]*setChartTradeTpEnabled\(false\)[\s\S]*setChartTradeTpPrice\(0\)[\s\S]*setChartStepperEditor\(null\)[\s\S]*setChartTradeSlLocked\(false\)[\s\S]*setChartTradeTpLocked\(false\)/,
    'SL/TP terminal removal must clear the selected ticket and every stale local chart draft',
  );

  // The same clean-up runs when the broker session, login or symbol changes.
  assertSourceContains(
    nativeSource,
    /\}, \[activeChartSessionCacheNamespace, isLoggedIn, normalizedChartPositionSymbol\]\);/,
    'broker-session changes must clear chart SL/TP selection even when the symbol is unchanged',
  );

  // The chart listens to the same per-ticket coordinator state as the other position screens.
  assertSourceContains(
    nativeSource,
    /useModifyPositionTicketState\(\s*selectedChartPositionTicket,\s*\)/,
    'chart must subscribe to the same per-ticket coordinator state as the hosted screen',
  );

  // Drafts from direct Market Execution are for a new order, even if positions exist on the
  // symbol.
  assertSourceContains(
    nativeSource,
    /const hasChartExistingPositionProtectionContext =\s*chartMatchingPositionCandidates\.length > 0\s*\|\|\s*!!selectedChartPositionTicket\s*\|\|\s*invalidatedChartPositionSymbol === normalizedChartPositionSymbol;[\s\S]*const chartStopsTargetExistingPosition =\s*!chartDirectProtectionActive\s*&&\s*!isPendingChartOrderType\(chartTradeOrderType\)\s*&&\s*hasChartExistingPositionProtectionContext/,
    'direct Market Execution drafts must remain new-order protection even when same-symbol positions exist',
  );

  // The trade sheet shows the coordinator states to the user.
  assertSourceContains(
    chartTradeFeatureSource,
    /modifyAttemptActive[\s\S]*modifyPhase === 'pending'[\s\S]*modifyPhase === 'reconciling' && modifyAttemptActive[\s\S]*modifyPhase === 'unknown'[\s\S]*modifyPhase === 'changed_elsewhere'/,
    'the chart sheet must visibly expose shared pending and reconciliation outcomes',
  );

  // The values the user asked for are never shown as the confirmed SL/TP.
  assert.doesNotMatch(
    chartTradeFeatureSource,
    /queuedLatestIntent|price_sl.*chartModifyTicketState|price_tp.*chartModifyTicketState/,
    'proposed coordinator intent must never be rendered as confirmed SL/TP',
  );

  // A diagnostic event is recorded when the confirmed change is sent to the chart.
  assertSourceContains(
    nativeSource,
    /recordMarketDataEvent\('modify_position', \{\s*phase: 'chart_repaint_dispatched'[\s\S]*reconciliationSequence: modifyState\.latestEligibleSequence/,
    'eligible reconciled overlay injection must emit a chart repaint-dispatch timestamp',
  );
});

// Dragging an SL/TP line must keep working for the whole gesture: it starts at once on touch,
// keeps the finger even at the chart edge, and stops the chart from panning meanwhile.
test('overlay bridge: draggable trade labels keep touch ownership through the full gesture', () => {
  // The finger position is kept inside the chart, and a touch on a line starts the drag at once.
  assertSourceContains(source, /var getClampedRelativePoint = function\(clientX, clientY\)/, 'drag movement must clamp to the chart bounds instead of dropping updates');
  assertSourceContains(source, /beginTradeLineDragFromHit[\s\S]*return beginTradeLineDrag\(event, resolvedHit\.hit\)/, 'SL/TP line dragging must activate directly from the resolved pointer-down hit');
  assertSourceContains(source, /var onPointerDown = function\(event\)[\s\S]*resolveTradeLineDragHitFromEvent\(event\)[\s\S]*beginTradeLineDragFromHit\(event, tradeLineHit\)/, 'pointer-down must immediately start an SL/TP drag');

  // The old "hold before drag" delay must not come back.
  assert.doesNotMatch(source, /CHART_TRADE_LINE_DRAG_HOLD_MS|pendingTradeLineHold/, 'SL/TP dragging must not retain the motion-cancelling hold gate');

  // The drag captures the finger, turns off browser panning, keeps updating at the edges, and
  // releases the finger at the end. Touch listeners must be allowed to block the browser default.
  assertSourceContains(source, /beginTradeLineDrag[\s\S]*setPointerCapture\(event\.pointerId\)/, 'drag start must capture the active pointer');
  assertSourceContains(source, /beginTradeLineDrag[\s\S]*el\.style\.touchAction = 'none'/, 'drag start must disable competing touch panning');
  assertSourceContains(source, /continueTradeLineDrag[\s\S]*getTradeLineDragPoint\(pointFromEvent\.x, pointFromEvent\.y\)/, 'drag move must keep updating after the finger reaches chart edges');
  assertSourceContains(source, /finishTradeLineDrag[\s\S]*releasePointerCapture\(drag\.pointerId\)/, 'drag end must release the captured pointer');
  assertSourceContains(source, /var listenerOptions = \{ capture: true, passive: false \}/, 'chart touch listeners must be non-passive so preventDefault works on mobile');
});

// While the finger moves the chart, only light work may run on each move (the "hot path").
// Rebuilding all labels (DOM = the WebView's page elements) waits until the finger stops.
test('overlay bridge: chart movement keeps DOM overlay rebuilds off the hot path', () => {
  // Cut out the touch handling code and the function that moves labels during a vertical drag.
  const touchBody = extractFunctionBody(source, 'bindChartTapListeners');
  const verticalOverlayBody = extractFunctionBody(
    source,
    'refreshVerticalGestureOverlayPositions',
  );

  // Vertical drag sets the visible price range directly and keeps trade labels and axis boxes
  // attached to it.
  assertSourceContains(
    touchBody,
    /var renderVerticalPanRange = function\(nextRange\)[\s\S]*priceScaleApi\.setVisibleRange\(nextRange\)[\s\S]*refreshVerticalGestureOverlayPositions\(\)[\s\S]*var applyVerticalPanAt = function\(clientY\)[\s\S]*vertPanState\.latestRange = nextRange[\s\S]*renderVerticalPanRange\(nextRange\)/,
    'vertical chart movement must set the target price range during the active move while keeping trade labels and right-axis boxes attached',
  );

  // Many quick moves are merged into one light update per frame.
  assertSourceContains(
    verticalOverlayBody,
    /verticalGestureDomWorkPending = true[\s\S]*cancelOverlayDomRefreshFrame\(\)[\s\S]*scheduleGestureRightPriceScaleFallbackRefresh\(\)[\s\S]*scheduleTradeOverlayReposition\(\)/,
    'dense vertical gestures must coalesce existing axis labels and trade nodes into lightweight frame passes',
  );

  // A vertical move never rebuilds all overlay elements or price lines.
  assert.doesNotMatch(
    verticalOverlayBody,
    /refreshOverlayDomLabels|applyOverlayPayload|createPriceLine/,
    'vertical pointermove must never rebuild all trade overlay DOM nodes',
  );

  // The price per screen pixel is measured once when the drag starts.
  assertSourceContains(
    touchBody,
    /var chartHeight =[\s\S]*pricePerPixel: rangeSpan \/ chartHeight/,
    'vertical chart movement must cache the pane price-per-pixel value at gesture start',
  );

  // No canvas stretching tricks, which could leave the candles blank or out of place.
  assert.doesNotMatch(
    touchBody,
    /VerticalPanVisualTransform|verticalPanVisualNodes/,
    'vertical chart movement must not use canvas transforms that can desync or blank the candle pane',
  );

  // The price range is written straight from the touch move, because Android WebView can delay
  // animation frames; this way the chart follows the finger.
  assertSourceContains(
    touchBody,
    /var continueVerticalPan = function\(clientY\)[\s\S]*Android WebView can postpone requestAnimationFrame callbacks[\s\S]*applyVerticalPanAt\(clientY\)/,
    'vertical chart movement must write the price range directly from touchmove so it follows the finger',
  );

  // No smoothing or frame batching that would hide short drags.
  assert.doesNotMatch(
    touchBody,
    /VERT_PAN_SMOOTHING|stepVerticalPanAnimation|targetRange|verticalPanMoveFrame|pendingVerticalPanClientY/,
    'vertical chart movement must not use delayed smoothing or RAF batching that hides short MT5-style drags',
  );

  // When the move is mostly vertical, the custom vertical pan owns it and the event is stopped.
  assertSourceContains(
    touchBody,
    /if \(dy > VERT_PAN_THRESHOLD && dy > dx \* 1\.2\) \{[\s\S]*beginVerticalPan\(vertPanPending\.startY\)[\s\S]*continueVerticalPan\(point\.y\)[\s\S]*stopChartEvent\(event\)/,
    'dominant vertical movement must keep ownership of the custom price-range pan',
  );

  // Pinch (zoom) only refreshes the right price axis labels.
  assertSourceContains(
    touchBody,
    /isScaleGestureEvent\(event\)[\s\S]*scheduleGestureRightPriceScaleFallbackRefresh\(\)[\s\S]*return;/,
    'pinch and scale movement must stay on the lightweight right-scale refresh path',
  );

  // A horizontal scroll leaves the capture listener quickly; full label redraws are postponed.
  assertSourceContains(
    touchBody,
    /if \(activeHorizontalScrollGesture\) \{[\s\S]*capture listener off the per-move hot path entirely[\s\S]*return;[\s\S]*if \(point && vertPanPending\) \{[\s\S]*deferHorizontalGestureDomWork\(\)[\s\S]*return;[\s\S]*scheduleOverlayDomRefresh\(\);/,
    'classified horizontal movement must leave the capture hot path while pending movement defers full DOM overlays',
  );

  // When the finger lifts after a vertical drag, all overlays are redrawn once.
  assertSourceContains(
    touchBody,
    /var endVerticalPan = function\(\)[\s\S]*scheduleOverlayDomRefresh\(\)/,
    'vertical chart movement must still settle full overlays when the finger lifts',
  );

  // During gestures the right axis labels refresh about once per frame (16 ms) and reuse their
  // elements instead of building new ones.
  assertSourceContains(
    source,
    /var GESTURE_RIGHT_PRICE_SCALE_REFRESH_INTERVAL_MS = 16[\s\S]*function scheduleGestureRightPriceScaleFallbackRefresh\(\)[\s\S]*GESTURE_RIGHT_PRICE_SCALE_REFRESH_INTERVAL_MS - \(now - lastGestureRightPriceScaleFallbackAt\)/,
    'gesture right-scale label refreshes must run at frame cadence after label DOM reuse',
  );

  assertSourceContains(
    source,
    /var rightPriceScaleFallbackLabelNodes = \[\][\s\S]*function renderFallbackRightPriceScaleLabels\(\)[\s\S]*var label = rightPriceScaleFallbackLabelNodes\[i\][\s\S]*rightPriceScaleFallbackLabelNodes\[i\] = label[\s\S]*unusedIndex = ticks\.length/,
    'right-scale fallback labels must be reused during vertical movement instead of rebuilt',
  );

  // Price axis repair waits while the chart is still scrolling or gliding after a flick.
  assertSourceContains(
    source,
    /function scheduleActiveScrollPriceScaleRecovery\(reason\)[\s\S]*if \(isHorizontalScrollMotionActive\(\)\) \{[\s\S]*touch momentum reaches the idle window[\s\S]*return;/,
    'horizontal price-scale recovery must defer through finger drag and kinetic scrolling',
  );

  // During horizontal motion the vertical grid is only shifted, not fully recalculated.
  assertSourceContains(
    source,
    /function scheduleMovingVerticalGridUpdate\(preferTransformOnly\)[\s\S]*isHorizontalScrollMotionActive\(\)[\s\S]*if \(shouldTransformOnly\) \{[\s\S]*updateMovingVerticalGridTransformOnly\(\)[\s\S]*return;[\s\S]*updateMovingVerticalGrid\(\);/,
    'horizontal movement must never fall through to a full grid recalculation in a kinetic frame',
  );

  // While the visible range changes during a scroll, the heavy work (repair, overlays, loading
  // older history) is skipped and done once the chart is idle.
  assertSourceContains(
    source,
    /subscribeVisibleLogicalRangeChange\(function\(range\)[\s\S]*var isLightweightHorizontalMotion = isHorizontalScrollMotionActive\(\);[\s\S]*scheduleMovingVerticalGridUpdate\(isLightweightHorizontalMotion\)[\s\S]*schedulePeriodSeparatorsUpdate\(isLightweightHorizontalMotion\)[\s\S]*if \(isLightweightHorizontalMotion\) \{[\s\S]*visibleRangeIdlePendingAfterGesture = true;[\s\S]*scheduleVisibleRangeIdleWork\(\)[\s\S]*return;[\s\S]*scheduleActiveScrollPriceScaleRecovery\('visible_range_active'\)/,
    'finger and kinetic visible-range changes must skip recovery, overlays, and history until idle',
  );

  // After the finger lifts and the glide ends, one settle pass runs: grid, separators, price axis,
  // overlays and loading of older history.
  assertSourceContains(
    source,
    /function finishHorizontalScrollGesture\(\)[\s\S]*visibleRangeIdlePendingAfterGesture = true;[\s\S]*scheduleVisibleRangeIdleWork\(\)[\s\S]*function scheduleVisibleRangeIdleWork\(\)[\s\S]*horizontalScrollMotionActive = false[\s\S]*scheduleMovingVerticalGridUpdate\(false\)[\s\S]*schedulePeriodSeparatorsUpdate\(false\)[\s\S]*scheduleActiveScrollPriceScaleRecovery\('visible_range_idle'\)[\s\S]*requestHistoryPaginationForVisibleRange/,
    'horizontal release must arm one deferred grid, separator, scale, overlay, and history settle after momentum',
  );
});

// The "place pending order" button on the chart (CTA = call-to-action button) really sends the
// order now. A pending order is an order that waits until the price reaches a level.
test('chart pending CTA gates the retained submission flow independently from previews', () => {
  // Cut out the tap handler of that button.
  const handlerSource = source.slice(
    source.indexOf('const handleSubmitPendingTradeFromSheet = useCallback'),
    source.indexOf('const handleToggleChartTradeSheetMode', source.indexOf('const handleSubmitPendingTradeFromSheet = useCallback')),
  );

  // The old "preview only" texts and pop-up alert must be gone.
  assert.doesNotMatch(source, /Pending Order Preview/);
  assert.doesNotMatch(source, /Chart-side pending submission is still preview-only in this build/);
  assert.doesNotMatch(handlerSource, /Alert\.alert/);

  // If the broker does not support this pending order type yet, the button does nothing ("fail
  // closed": when unsure, do not trade).
  assertSourceContains(
    handlerSource,
    /if \(isPendingOrderPlacementBackendLocked\(chartTradeOrderType\)\) \{\s*return;\s*\}/,
    'pending CTA must fail closed until backend readiness is explicitly enabled',
  );

  // The order goes to the pending-order API with its SL, TP and stop-limit price.
  assertSourceContains(handlerSource, /ordersApi\.placePendingOrder\(payload\)/, 'pending CTA must submit to the pending-order API');
  assert.doesNotMatch(handlerSource, /Unsupported Order Type|not supported by the current trading API/);
  assertSourceContains(handlerSource, /price_sl: chartTradeSlPrice/, 'pending CTA must include enabled SL price');
  assertSourceContains(handlerSource, /price_tp: chartTradeTpPrice/, 'pending CTA must include enabled TP price');
  assertSourceContains(handlerSource, /stopLimitPrice: chartTradeStopLimitPrice/, 'pending CTA must include stop-limit price');

  // After sending, the order list is reloaded (so the new order line appears) and the sheet hides
  // immediately so the leftover draft preview line cannot double-display beside the placed order.
  assertSourceContains(handlerSource, /refetchOrders\(\)/, 'pending CTA must refresh orders so overlays can draw the new order');
  assertSourceContains(handlerSource, /snapTradeSheet\('hidden', true\)/, 'pending CTA must hide the draft sheet after submission so only the placed order line remains');

  // Stop-limit orders do not get an extra special-case block.
  assert.doesNotMatch(handlerSource, /\|\|\s*isStopLimitChartOrder/);
});

// Market orders (buy or sell now at the current price) from the chart send SL/TP only when those
// levels belong to the new order, and the result is handled safely.
test('chart market execution only submits SL and TP that target a new order', () => {
  // Cut out the two callbacks that handle the result of a chart trade.
  const chartTradeResultSource = source.slice(
    source.indexOf('const handleChartTradeResult = useCallback'),
    source.indexOf('const [showSignalDetails', source.indexOf('const handleChartTradeResult = useCallback')),
  );

  const chartTradeExecutionResultSource = source.slice(
    source.indexOf('const handleChartTradeExecutionResult = useCallback'),
    source.indexOf('const isChartExpanded', source.indexOf('const handleChartTradeExecutionResult = useCallback')),
  );

  // The Buy/Sell buttons get SL and TP only when the sheet levels are for a new order (not for an
  // existing position) and the broker allows SL/TP on new market orders.
  assertSourceContains(
    chartTradeFeatureSource,
    /stopLossPrice=\{\s*!stopsTargetExistingPosition &&\s*!sheet\.newMarketOrderProtectionBackendLocked &&\s*sheet\.chartTradeSlEnabled\s*\? sheet\.chartTradeSlPrice\s*: undefined\s*\}/,
    'market buttons must receive SL only when the sheet levels target a new order and that capability is enabled',
  );

  assertSourceContains(
    chartTradeFeatureSource,
    /takeProfitPrice=\{\s*!stopsTargetExistingPosition &&\s*!sheet\.newMarketOrderProtectionBackendLocked &&\s*sheet\.chartTradeTpEnabled\s*\? sheet\.chartTradeTpPrice\s*: undefined\s*\}/,
    'market buttons must receive TP only when the sheet levels target a new order and that capability is enabled',
  );

  // Price checks use the real tick size, not a made-up display step.
  assertSourceContains(
    chartTradeFeatureSource,
    /pointSize=\{sheet\.chartProtectionTickSize \?\? 0\}/,
    'market protection validation must not receive a synthetic display point',
  );

  // In direct Market Execution mode the footer, the floating dock and the inline footer all pass
  // the SL/TP guide prices on to the buttons, while the sheet stays hidden.
  assertSourceContains(
    nativeSource,
    /const directMarketStopLossPrice =\s*chartDirectProtectionActive[\s\S]*const directMarketTakeProfitPrice =\s*chartDirectProtectionActive[\s\S]*<ChartTradeInlineFooter[\s\S]*stopLossPrice=\{directMarketStopLossPrice\}[\s\S]*takeProfitPrice=\{directMarketTakeProfitPrice\}[\s\S]*pointSize=\{chartProtectionTickSize \?\? 0\}/,
    'the normal Chart Market Execution footer must receive direct SL/TP guide prices while the sheet stays hidden',
  );

  assertSourceContains(
    chartTradeFeatureSource,
    /key=\{`chart-trade-footer-dock-\$\{sheet\.chartSymbol\}`\}[\s\S]*stopLossPrice=\{sheet\.directMarketStopLossPrice\}[\s\S]*takeProfitPrice=\{sheet\.directMarketTakeProfitPrice\}[\s\S]*pointSize=\{sheet\.chartProtectionTickSize \?\? 0\}/,
    'the floating Chart Market Execution dock must receive direct SL/TP guide prices',
  );

  assertSourceContains(
    chartTradeFeatureSource,
    /key=\{`chart-trade-inline-footer-\$\{chartSymbol\}`\}[\s\S]*stopLossPrice=\{stopLossPrice\}[\s\S]*takeProfitPrice=\{takeProfitPrice\}[\s\S]*pointSize=\{pointSize\}/,
    'the inline footer adapter must forward direct SL/TP guide prices to the execution buttons',
  );

  // The button hook receives the SL/TP inputs.
  assertSourceContains(
    chartTradeButtonsFeatureSource,
    /useTradeHandler\(\{[\s\S]*stopLossPrice,[\s\S]*takeProfitPrice,[\s\S]*pointSize,/,
    'market button hook must receive SL/TP inputs',
  );

  // Before sending, the SL/TP direction is checked the MT5 way (MT5 = the MetaTrader 5 trading
  // server): a buy is checked against the ask (buy price), a sell against the bid (sell price).
  assertSourceContains(
    chartTradeHandlerSource,
    /validateChartTradeProtectionLevels\(\{[\s\S]*side: action\.side,[\s\S]*entryPrice: action\.side === 'buy'[\s\S]*currentQuoteAvailability\.ask[\s\S]*currentQuoteAvailability\.bid/,
    'market submit must validate MT5-style SL/TP direction before sending',
  );

  // The one-click order includes the chosen SL/TP, mapped to the API's SL and TP fields.
  assertSourceContains(
    chartTradeHandlerSource,
    /buildChartMarketOrderPayload\(\{[\s\S]*stopLossPrice: acceptedTrade\.stopLossPrice,[\s\S]*takeProfitPrice: acceptedTrade\.takeProfitPrice/,
    'immediate one-click market submit must include selected SL/TP prices',
  );

  assertSourceContains(
    chartTradeActionsSource,
    /price_sl: stopLossPrice[\s\S]*price_tp: takeProfitPrice/,
    'market payload builder must map selected levels to API price_sl and price_tp fields',
  );

  // Non-receipt errors still reach the detailed error pop-up, while receipt-backed failures stay inline.
  assertSourceContains(
    chartTradeResultSource,
    /if \(feedback\.type !== 'success'\) \{[\s\S]*if \(!suppressConfirmedReceipt\) \{[\s\S]*setTradeFeedback\(feedback\);[\s\S]*\}[\s\S]*return;[\s\S]*\}/,
    'chart non-receipt errors must keep detailed feedback while suppressing duplicate modals for receipt-backed failures',
  );

  // A success shows one receipt (not one per fill when fills stack up) and schedules one combined
  // refresh of closed positions and orders.
  assertSourceContains(
    chartTradeResultSource,
    /if \(feedback\.type !== 'success'\) \{[\s\S]*if \(!suppressConfirmedReceipt\) \{[\s\S]*setTradeFeedback\(feedback\);[\s\S]*\}[\s\S]*return;[\s\S]*\}[\s\S]*if \(!suppressConfirmedReceipt\) \{[\s\S]*setTradeFeedback\(feedback\);[\s\S]*chartTradeResultRefreshScheduler\.schedule\([\s\S]*Promise\.allSettled\(\[[\s\S]*refetchClosedPositions\(\)[\s\S]*refetchOrders\(\)/,
    'chart success must suppress duplicate single receipts only for stacked fills and coalesce dependent query refreshes',
  );

  // No full position reload right away (it would race the API's own update), and no extra account
  // summary reload (the orders layer already does it).
  assert.doesNotMatch(
    chartTradeResultSource,
    /refreshPositions\(/,
    'chart success must not race the API-owned position reconciliation with an immediate full-ledger read',
  );

  assert.doesNotMatch(
    chartTradeResultSource,
    /refetchAccountSummary\(\)/,
    'chart success must not duplicate the orders-layer coalesced account-summary refresh',
  );

  // The SL/TP draft is kept unless the broker confirms the order or returns a ticket to check.
  assertSourceContains(
    chartTradeExecutionResultSource,
    /handleChartTradeResult\(feedback, suppressConfirmedReceipt\)[\s\S]*feedback\.type !== 'success'[\s\S]*!chartDirectProtectionActive[\s\S]*!feedback\.protectionDraftId[\s\S]*applyChartProtectionDraftExecution\(\{[\s\S]*draftId: feedback\.protectionDraftId,[\s\S]*executionConfirmed: feedback\.executionConfirmed === true/,
    'market execution must retain drafts unless the exact draft receives broker-confirmed evidence or a reconcilable ticket',
  );

  // "Waiting for confirmation" without a ticket must not clear the draft.
  assertSourceContains(
    nativeSource,
    /if \(event\.executionConfirmed\) \{\s*clearChartDirectProtectionDraft\(event\.draftId\);[\s\S]*if \(!event\.ticket\) \{\s*return;/,
    'confirmation-pending feedback without an exact ticket must not clear the chart draft',
  );

  // The exact draft id travels with the trade, also to the Order Ticket screen when One Click
  // trading is off.
  assertSourceContains(
    chartTradeHandlerSource,
    /const acceptedTrade: AcceptedChartTrade = \{[\s\S]*\.\.\.\(protectionDraftId \? \{ protectionDraftId \} : \{\}\)/,
    'direct execution must retain the exact chart protection draft token',
  );

  assertSourceContains(
    chartTradeHandlerSource,
    /pathname: '\/trade\/order-ticket'[\s\S]*params: \{[\s\S]*\.\.\.\(protectionDraftId \? \{ protectionDraftId \} : \{\}\)/,
    'One Click OFF must pass the exact chart protection draft to the order ticket',
  );

  // Quick repeated taps are not blocked by a draft that is still being sent.
  assert.doesNotMatch(
    chartTradeHandlerSource,
    /tryBeginChartProtectionDraftSubmission|Order Already Submitted/,
    'one-click execution must not serialize rapid taps behind an in-flight protection draft',
  );

  // The draft is recorded right when the order request starts.
  assertSourceContains(
    chartTradeHandlerSource,
    /publishChartProtectionDraftSubmission\(acceptedTrade\.protectionDraftId\);[\s\S]*placeOrder\(payload/,
    'one-click execution must snapshot ticket structure at the actual POST start',
  );

  // A clear broker rejection frees the draft instead of being treated as "waiting".
  assertSourceContains(
    chartTradeHandlerSource,
    /\['rejected', 'failed', 'error'\]\.includes\(responseStatus\)[\s\S]*releaseChartProtectionDraftSubmission\(acceptedTrade\.protectionDraftId\)[\s\S]*return;/,
    'resolved broker rejections must release the protected draft instead of becoming confirmation-pending success',
  );

  // The Order Ticket screen also records the draft before each order and does not block a new
  // order click because of a shared draft.
  assertSourceContains(
    orderTicketSource,
    /publishChartProtectionDraftSubmission\(routeProtectionDraftId\);[\s\S]*const request = ordersApi\.placeMarketOrder\(payload\);[\s\S]*const data = await request/,
    'Order Ticket must snapshot the chart draft before each independent Market Execution POST',
  );

  assert.doesNotMatch(orderTicketSource, /tryBeginChartProtectionDraftSubmission|Order Already Submitted/,
    'a shared protection draft must not suppress a new explicit market-order click');

  // An unconfirmed ticket waits until the position changes or appears in closed history.
  assertSourceContains(
    nativeSource,
    /subscribeChartProtectionDraftSubmission\(captureChartProtectionDraftBaseline\)[\s\S]*const terminalTicketObserved = closedPositions\.some\([\s\S]*String\(position\.ticket\) === awaitingTicket[\s\S]*hasChartProtectionDraftReconciled\(\{[\s\S]*terminalTicketObserved/,
    'unconfirmed existing tickets must wait for changed structure or exact terminal history',
  );

  // The Order Ticket screen tells the chart draft what the broker answered.
  assertSourceContains(
    orderTicketSource,
    /publishChartProtectionDraftExecution\(\{[\s\S]*draftId: routeProtectionDraftId,[\s\S]*executionConfirmed: executionEvidence\.confirmed,[\s\S]*ticket: String\(positionTicket\)/,
    'Order Ticket must notify the originating chart draft after broker execution evidence is evaluated',
  );

  // The old confirmations list is gone.
  assert.doesNotMatch(chartTradeResultSource, /setChartTradeConfirmations/);
});

// The OHLC row in the chart header shows the candle's open, high, low and close. Open and close
// use a neutral text color (white in dark mode, near-black in light mode), high is always blue and
// low is always red, whatever the candle direction.
test('chart header: OHLC values use theme-aware neutral color plus fixed high low colors', () => {
  // Native screen: the color constants and the theme switch.
  assertSourceContains(
    nativeSource,
    /const CHART_OHLC_NEUTRAL_DARK_COLOR = '#FFFFFF'/,
    'OHLC open and close must stay white in dark theme',
  );

  assertSourceContains(
    nativeSource,
    /const CHART_OHLC_NEUTRAL_LIGHT_COLOR = '#0F172A'/,
    'OHLC open and close must use readable dark text in light theme',
  );

  assertSourceContains(
    nativeSource,
    /const chartMetaNeutralColor = isDark \? CHART_OHLC_NEUTRAL_DARK_COLOR : CHART_OHLC_NEUTRAL_LIGHT_COLOR/,
    'native OHLC neutral color must switch with the app theme',
  );

  assertSourceContains(
    nativeSource,
    /const CHART_OHLC_HIGH_COLOR = GDark\.trading\.profit/,
    'OHLC high must use the positive blue theme color',
  );

  assertSourceContains(
    nativeSource,
    /const CHART_OHLC_LOW_COLOR = '#F23645'/,
    'OHLC low must use the fixed red market color',
  );

  // Native screen: each of the four values uses its own color.
  assertSourceContains(
    nativeSource,
    /\{ label: 'O', value: formatValue\(candle\?\.open\), color: neutralColor \}/,
    'O value must use the theme-aware neutral color',
  );

  assertSourceContains(
    nativeSource,
    /\{ label: 'H', value: formatValue\(candle\?\.high\), color: isDark \? CHART_OHLC_HIGH_COLOR : GLight\.trading\.profit \}/,
    'H value must use theme-aware blue regardless of candle direction',
  );

  assertSourceContains(
    nativeSource,
    /\{ label: 'L', value: formatValue\(candle\?\.low\), color: CHART_OHLC_LOW_COLOR \}/,
    'L value must stay red regardless of candle direction',
  );

  assertSourceContains(
    nativeSource,
    /\{ label: 'C', value: formatValue\(candle\?\.close\), color: neutralColor \}/,
    'C value must use the theme-aware neutral color',
  );

  // The OHLC row receives the neutral color and each value uses its item's color.
  assertSourceContains(
    nativeSource,
    /neutralColor=\{chartMetaNeutralColor\}/,
    'the isolated OHLC row must receive the resolved theme-aware neutral color',
  );

  assertSourceContains(
    nativeSource,
    /\[valueStyle, textShadow, \{ color: item\.color \}\]/,
    'OHLC value rendering must use the per-item color',
  );

  // The old "color by candle direction" code must be gone.
  assert.doesNotMatch(nativeSource, /styles\.symbolOhlcValue, \{ color: chartMetaIsUp \?/);
  assert.doesNotMatch(nativeSource, /chartMetaDirectionColor/);

  // The web Chart screen follows the same color rules.
  assertSourceContains(
    webSource,
    /const CHART_OHLC_NEUTRAL_DARK_COLOR = '#FFFFFF'/,
    'web OHLC open and close must stay white in dark theme',
  );

  assertSourceContains(
    webSource,
    /const CHART_OHLC_NEUTRAL_LIGHT_COLOR = '#0F172A'/,
    'web OHLC open and close must use readable dark text in light theme',
  );

  assertSourceContains(
    webSource,
    /const chartMetaNeutralColor = isDark \? CHART_OHLC_NEUTRAL_DARK_COLOR : CHART_OHLC_NEUTRAL_LIGHT_COLOR/,
    'web OHLC neutral color must switch with the app theme',
  );

  assertSourceContains(
    webSource,
    /\{ label: 'O', value: formatChartValue\(chartMetaLastCandle\.open\), color: chartMetaNeutralColor \}/,
    'web O value must use the theme-aware neutral color',
  );

  assertSourceContains(
    webSource,
    /\{ label: 'H', value: formatChartValue\(chartMetaLastCandle\.high\), color: isDark \? CHART_OHLC_HIGH_COLOR : GLight\.trading\.profit \}/,
    'web H value must stay green too',
  );

  assertSourceContains(
    webSource,
    /\{ label: 'L', value: formatChartValue\(chartMetaLastCandle\.low\), color: CHART_OHLC_LOW_COLOR \}/,
    'web L value must stay red too',
  );

  assertSourceContains(
    webSource,
    /\{ label: 'C', value: formatChartValue\(chartMetaLastCandle\.close\), color: chartMetaNeutralColor \}/,
    'web C value must use the theme-aware neutral color',
  );

  assertSourceContains(webSource, /\{ color: item\.color \}/, 'web OHLC value rendering must use the per-item color');
  assert.doesNotMatch(webSource, /chartMetaIsUp \? resolvedChartColors\.candlesUptrend/);
});

// Each overlay update removes the old price lines before drawing the new ones, so lines never pile
// up. Lines drawn by the WebView's own page elements are not created as library lines.
test('overlay bridge: repeated overlay sync clears previous lines before recreating', () => {
  const body = extractFunctionBody(source, 'applyOverlayPayload');
  const clearBody = extractFunctionBody(source, 'clearOverlayPriceLines');

  assertSourceContains(body, /clearOverlayPriceLines\(\)/, 'overlay apply must clear previous lines first');
  assertSourceContains(body, /shouldCreateOverlayNativePriceLine\(ln\)/, 'overlay apply must skip DOM-owned trade lines before native creation');
  assertSourceContains(body, /series\.createPriceLine/, 'overlay apply must recreate price lines from payload');
  assertSourceContains(body, /lineVisible: ln\.labelPlacement === 'line' \? false : true/, 'native overlay lines must keep the previous visibility contract');

  // Clearing removes every old line and resets the lookup by drag key.
  assertSourceContains(clearBody, /series\.removePriceLine\(_positionLinesArr\[i\]\)/, 'clear must remove every previous price-line ref');
  assertSourceContains(clearBody, /_overlayPriceLinesByDragKey = Object\.create\(null\)/, 'clear must reset drag-key lookup');
});

// Trade labels stay at their real price, even when that price is above or below the visible area.
// They are not pushed into the visible pane, which would show them at a wrong price.
test('overlay bridge: trade labels follow their price coordinate off screen', () => {
  // Cut out the label redraw function and the trade line drawing function.
  const refreshBody = extractFunctionBody(source, 'refreshOverlayDomLabels');
  const anchoredLineBody = extractFunctionBody(source, 'renderAnchoredTradeLine');

  // Trade lines are thin strokes driven continuously by --rtx5-hairline-scale (1 / realDpr); only the line is thinned, not its label.
  assertSourceContains(
    anchoredLineBody,
    /(?:line\.style\.transform = borderStyle === 'dashed' \? 'scaleY\(0\.55\)' : 'scaleY\(0\.65\)'|var nextNonOpenTransform = 'scaleY\(var\(--rtx5-hairline-scale, ' \+ \(borderStyle === 'dashed' \? '0\.55' : '0\.65'\) \+ '\)\)')[\s\S]*var effectiveLineWidth = 1/,
    'open-position, pending-order, and SL/TP lines render as thin strokes without scaling their labels',
  );

  // Dashed lines need a 1 pixel high paint box, or Android's WebView does not draw them.
  assertSourceContains(
    source,
    /\.rtx5-anchored-trade-line\[data-rtx5-line-style="dashed"\]\s*\{[\s\S]*border-top-width:\s*0px\s*!important;[\s\S]*box-sizing:\s*content-box\s*!important;[\s\S]*height:\s*1px\s*!important;[\s\S]*background-origin:\s*border-box\s*!important;/,
    'Android Chromium WebView must keep a non-zero 1px paint box for repeating-linear-gradient dashed trade lines',
  );

  // Cut out more helper functions used below.
  const anchoredLaneBody = extractFunctionBody(source, 'resolveAnchoredOverlayLabelLane');
  const applyAnchoredLaneBody = extractFunctionBody(source, 'applyAnchoredOverlayLabelLane');
  const anchoredTopsBody = extractFunctionBody(source, 'resolveAnchoredOverlayLabelTops');
  const applyOverlayBody = extractFunctionBody(source, 'applyOverlayPayload');
  const shouldCreateNativeLineBody = extractFunctionBody(source, 'shouldCreateOverlayNativePriceLine');

  // The old helpers that clamped labels into the pane must not come back.
  assert.doesNotMatch(
    source,
    /resolveAnchoredOverlayLabelBounds|resolveOverlayLabelBounds|OVERLAY_ANCHORED_LABEL_TOP_SAFE_PADDING|OVERLAY_LABEL_TOP_SAFE_PADDING/,
    'trade labels must not keep stale top/bottom clamp helpers that pin off-screen prices inside the pane',
  );

  // Labels on lines are sorted by height for a stable draw order; floating labels and open
  // position labels start at their real price.
  assertSourceContains(
    refreshBody,
    /anchoredLabels\.sort\(function\(left, right\) \{ return left\.y - right\.y[^}]*; \}\)/,
    'line-anchored open-position labels must be sorted for stable draw order',
  );

  assertSourceContains(
    refreshBody,
    /var desiredTop = Math\.round\(floatingLabels\[j\]\.y - OVERLAY_LABEL_HEIGHT \/ 2\)[\s\S]*tops\[j\] = desiredTop/,
    'floating order labels must use their real price coordinate instead of being clamped into the visible pane',
  );

  assertSourceContains(
    anchoredTopsBody,
    /var top = Math\.round\(item\.y - OVERLAY_LABEL_LINE_HEIGHT - OVERLAY_LABEL_LINE_GAP\)[\s\S]*tops\[i\] = top/,
    'open-position labels must start from their real price coordinate',
  );

  // A visible draft label may stay below the chart header, but saved labels off screen are not
  // pinned.
  assertSourceContains(
    anchoredTopsBody,
    /item\.paneVisible !== false[\s\S]*typeof item\.labelMinTop === 'number'[\s\S]*top = Math\.max\(top, Math\.round\(item\.labelMinTop\)\)/,
    'visible chart-trade draft labels may reserve the native ticker header without pinning off-screen persisted labels',
  );

  assertSourceContains(
    refreshBody,
    /var floatingTop = tops\[labelIndex\][\s\S]*renderLabel\(floatingItem, floatingTop,/,
    'floating labels must render from the unclamped top value',
  );

  // Labels are sorted before spacing, and crowded rows keep enough gap for text and price boxes.
  assertSourceContains(
    refreshBody,
    /anchoredLabels\.sort\(function\(left, right\) \{ return left\.y - right\.y[^}]*; \}\)[\s\S]*var anchoredTops = resolveAnchoredOverlayLabelTops\(anchoredLabels\)/,
    'line-anchored labels must be price-sorted before vertical row spacing is resolved',
  );

  assertSourceContains(
    anchoredTopsBody,
    /var anchoredStep = Math\.max\([\s\S]*OVERLAY_LABEL_LINE_HEIGHT \+ OVERLAY_LABEL_LINE_GAP,[\s\S]*OVERLAY_POSITION_BOX_HEIGHT \+ resolvePositionBoxGap\(labels\.length\)[\s\S]*previousVisibleTop !== null[\s\S]*top = Math\.max\(top, previousVisibleTop \+ anchoredStep\)/,
    'crowded order and SL/TP rows must still clear both their text and right-axis price boxes',
  );

  // Open positions and pending entries stay at their real price; labels outside the pane do not
  // take space in the visible list.
  assertSourceContains(
    anchoredTopsBody,
    /if \(!isOpenPositionOverlayLine\(item\) && !isPendingOrderDraftLine\(item\) && !isPendingEntry && item\.paneVisible !== false\) \{[\s\S]*previousVisibleTop = top;[\s\S]*\}[\s\S]*tops\[i\] = top/,
    'open positions and pending entries must stay on their real price coordinate, and off-pane labels must not reserve space in the visible vertical list',
  );

  // Open position price boxes skip the stacking layout and keep their real row.
  assertSourceContains(
    refreshBody,
    /if \(isOpenPositionBox\) \{[\s\S]*openPositionBoxes\.push\(positionBox\);[\s\S]*positionBoxes\.push\(positionBox\);[\s\S]*for \(var boxLayoutIndex[\s\S]*positionBoxes = openPositionBoxes\.concat\(positionBoxes\)/,
    'open-position right-axis boxes must bypass the stacked box layout and keep their real price row',
  );

  // Labels never spread sideways into columns to avoid each other.
  assert.doesNotMatch(
    source,
    /resolveAnchoredOverlayLabelLefts|doOverlayLabelBoxesOverlap|candidateLeft \+= laneWidth/,
    'open-position labels must never spread into horizontal collision lanes',
  );

  // Open position text uses a left lane that adapts to the pane width; other labels stay centred.
  assertSourceContains(
    anchoredLaneBody,
    /var paneLeft =[\s\S]*var axisMetrics = resolveMarketPriceScaleAxisMetrics\(layer\)[\s\S]*axisMetrics\.axisLeft[\s\S]*var remainingWidth = Math\.max\(0, paneWidth - laneWidth\)[\s\S]*var desiredLeftInset = Math\.min\([\s\S]*OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT[\s\S]*Math\.round\(paneWidth \* OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO\)[\s\S]*var maxLeftInset = Math\.max\(0, remainingWidth - OVERLAY_ANCHORED_LABEL_LEFT\)[\s\S]*leftBiased === true[\s\S]*Math\.min\(desiredLeftInset, maxLeftInset\)[\s\S]*remainingWidth \/ 2[\s\S]*left: Math\.round\(paneLeft \+ laneInset\)/,
    'open-position text must use an adaptive, bounded left lane while other anchored labels retain the centered pane lane',
  );

  // Moving the lane keeps the Buy/Sell, lot and P/L text (profit/loss) centred inside it,
  // while left-anchored trade labels (open positions and SL/TP) opt into left alignment.
  assertSourceContains(
    applyAnchoredLaneBody,
    /var nextTextAlign = textAlign === 'left' \? 'left' : 'center'[\s\S]*var laneKey = nextLeft \+ ':' \+ nextWidth \+ ':' \+ nextTextAlign[\s\S]*label\.style\.left = Math\.round\(lane\.left\) \+ 'px'[\s\S]*label\.style\.width =[\s\S]*label\.style\.textAlign = nextTextAlign/,
    'moving the fixed-width lane must preserve the centered Buy/Sell, lot, and P/L group layout by default and left-align only when explicitly requested',
  );

  // Only open position and SL/TP rows move to the left lane during a full refresh.
  assertSourceContains(
    refreshBody,
    /var openPositionLabelLane = resolveAnchoredOverlayLabelLane\(layer, true\)[\s\S]*isOpenPositionTradeLabel = isOpenPositionOverlayLine\(item\)[\s\S]*isStopLossOrTakeProfitTradeLabel = typeof isStopLossOrTakeProfitOverlayLine === 'function'[\s\S]*isLeftAnchoredTradeLabel = isOpenPositionTradeLabel \|\| isStopLossOrTakeProfitTradeLabel[\s\S]*activeAnchoredLabelLane = isLeftAnchoredTradeLabel[\s\S]*applyAnchoredOverlayLabelLane\([\s\S]*activeAnchoredLabelLane,[\s\S]*isLeftAnchoredTradeLabel \? 'left' : 'center'/,
    'only open-position Buy/Sell, lot, and P/L rows and SL/TP rows must move into the left lane during full overlay rendering',
  );

  assertSourceContains(
    refreshBody,
    /label\.style\.boxSizing = isStopLossOrTakeProfitTradeLabel \? 'border-box' : 'content-box'[\s\S]*label\.style\.padding = isStopLossOrTakeProfitTradeLabel \? '0 2px 0 3px' : '0'/,
    'SL/TP left labels must match the open-position text start column without widening beyond the lane',
  );

  // Each entry line stays at its real price even if its label is moved down by stacking.
  assertSourceContains(
    refreshBody,
    /openPositionRowYById\[anchoredRowItem\.id\] = resolveAnchoredOverlayRowY[\s\S]*renderAnchoredTradeLine\([\s\S]*anchoredItem\.y[\s\S]*renderLabel\(anchoredItem, anchoredTop, 'label:anchored:' /,
    'each entry line keeps its actual price independent of a stacked label',
  );

  // Open position dotted lines go across the whole pane.
  assertSourceContains(
    anchoredLineBody,
    /line\.style\.left = Math\.max\(0, Math\.round\(metrics\.leftAxisWidth \|\| 0\)\) \+ 'px'[\s\S]*line\.style\.width = paneWidth \+ 'px'/,
    'owned open-position dotted lines must draw as normal full-width horizontal chart lines',
  );

  // Trade lines drawn as page elements skip the chart library's own price lines.
  assertSourceContains(
    applyOverlayBody,
    /if \(!shouldCreateOverlayNativePriceLine\(ln\)\) continue;/,
    'line-placement open trades must skip native price-line creation before the DOM overlay draws them',
  );

  // Trade, order, SL/TP and draft lines never become library price lines, which would change the
  // automatic price range and flatten the candles.
  assertSourceContains(
    shouldCreateNativeLineBody,
    /isTradeOverlayScaleLine\(line\)[\s\S]*return false;/,
    'account trade, order, SL/TP, and chart-trade preview lines must stay out of native price-line autoscale',
  );

  assertSourceContains(
    shouldCreateNativeLineBody,
    /line\.labelPlacement === 'line'[\s\S]*typeof line\.dragKey === 'string' && line\.dragKey[\s\S]*return false;/,
    'line-placement and draggable preview trades must not create hidden native price lines that can flatten candle autoscale',
  );

  // Only labels placed on the line draw the extra dotted line, with its own style and width.
  assertSourceContains(
    refreshBody,
    /drawAnchoredTradeLine: ln\.labelPlacement === 'line'[\s\S]*lineStyle: typeof ln\.lineStyle === 'number' \? ln\.lineStyle : 0[\s\S]*lineWidth: typeof ln\.lineWidth === 'number' \? ln\.lineWidth : 1/,
    'only line-placement trade labels should draw the extra fixed dotted DOM line',
  );

  // Labels have no text shadow.
  assertSourceContains(
    refreshBody,
    /label\.style\.textShadow = 'none'/,
    'line-anchored open-position labels must render without text shadow',
  );

  assertSourceContains(
    refreshBody,
    /renderAnchoredTradeLine\([\s\S]*isOpenPositionOverlayLine\(anchoredItem\)[\s\S]*anchoredItem\.y/,
    'open-position dotted lines stay at actual entry prices when labels stack',
  );

  // Labels are updated in place and unused ones removed; the whole layer is never wiped on each
  // price tick, and never blanked before painting.
  assertSourceContains(
    refreshBody,
    /upsertOverlayDomNode\(layer, key[\s\S]*pruneOverlayDomNodes\(liveOverlayKeys\)/,
    'overlay DOM labels must update in place and never wipe the whole layer on quote ticks',
  );

  assert.doesNotMatch(
    refreshBody,
    /clearOverlayDomLabels\(\);\s*\n\s*if \(!series\)/,
    'overlay refresh must not blank the trade-line layer before painting when the series is healthy',
  );

  // Old stacking and shadow code must stay gone; labels have a see-through background.
  assert.doesNotMatch(refreshBody, /anchoredInitialBackIndex/);
  assert.doesNotMatch(refreshBody, /anchoredBounds|bounds\.minTop|bounds\.maxTop/);
  assert.doesNotMatch(refreshBody, /nudgeAnchoredLabelsAwayFrom/);
  assert.doesNotMatch(refreshBody, /label\.style\.textShadow = '0 1px 1px/);
  assert.match(refreshBody, /label\.style\.backgroundColor = 'transparent'/);
  assert.doesNotMatch(refreshBody, /label\.style\.boxShadow/);
});

// The small price boxes on the right price axis for trades and drafts. Entries at close prices
// must each keep a visible box.
test('overlay bridge: right-axis trade price boxes keep close entries visible', () => {
  // Cut out the label redraw function and the "should this line get a box" check.
  const refreshBody = extractFunctionBody(source, 'refreshOverlayDomLabels');
  const priceBoxEligibilityBody = extractFunctionBody(source, 'shouldRenderRightAxisTradePriceBox');

  // Market Execution SL/TP drafts and pending order drafts get a box, and the check is used.
  assertSourceContains(
    priceBoxEligibilityBody,
    /line\.id === 'chart-trade-sl-preview' \|\| line\.id === 'chart-trade-tp-preview'/,
    'direct Market Execution SL and TP drafts must render an MT5-style right-axis price marker',
  );

  assertSourceContains(
    priceBoxEligibilityBody,
    /isPendingOrderDraftLine\(line\)/,
    'pending entry and stop-limit drafts must render their right-axis price values',
  );

  assertSourceContains(
    refreshBody,
    /if \(!shouldRenderRightAxisTradePriceBox\(pln\)\) continue/,
    'right-axis price boxes must use the explicit trade-level eligibility gate',
  );

  // Boxes at the same price are merged, except open positions and pending drafts, which always
  // keep their own box.
  assertSourceContains(
    refreshBody,
    /var seenBoxLevels = Object\.create\(null\)[\s\S]*var openPositionBoxes = \[\]/,
    'non-position levels may dedupe while open positions retain a dedicated box collection',
  );

  assertSourceContains(
    refreshBody,
    /var isOpenPositionBox = isOpenPositionOverlayLine\(pln\)[\s\S]*var isPendingDraftBox = isPendingOrderDraftLine\(pln\)[\s\S]*if \(!isOpenPositionBox && !isPendingDraftBox && seenBoxLevels\[boxKey\]\) continue[\s\S]*if \(!isOpenPositionBox && !isPendingDraftBox\) \{[\s\S]*seenBoxLevels\[boxKey\] = true/,
    'same-price open positions and active pending drafts must bypass displayed-price box deduplication',
  );

  // Boxes are sorted and spaced with a wider gap when many trades are close together.
  assertSourceContains(
    refreshBody,
    /positionBoxes\.sort\(function\(left, right\) \{ return left\.desiredTop - right\.desiredTop; \}\)[\s\S]*var positionBoxStep = POSITION_BOX_HEIGHT \+ resolvePositionBoxGap\(positionBoxes\.length\)[\s\S]*positionBoxes\[boxLayoutIndex\]\.top/,
    'right-axis trade boxes must use a wider dense-trade gap so nearby entry markers do not cover each other',
  );

  // An open position box sits on the same row as its entry line.
  assertSourceContains(
    refreshBody,
    /var sharedRowY = isOpenPositionBox[\s\S]*openPositionRowYById\[pln\.id\][\s\S]*var desiredBoxTop = Math\.round\(sharedRowY - POSITION_BOX_HEIGHT \/ 2\)/,
    'each open-position price box stays on the actual entry coordinate',
  );

  assertSourceContains(
    refreshBody,
    /if \(isOpenPositionBox\) \{[\s\S]*openPositionBoxes\.push\(positionBox\)[\s\S]*positionBoxes = openPositionBoxes\.concat\(positionBoxes\)/,
    'every open position must keep its own row-aligned right-axis price box',
  );

  // Boxes are placed on the measured price axis, use the chart background and the line color.
  // Pending drafts are drawn above other boxes.
  assertSourceContains(
    refreshBody,
    /boxEl\.style\.padding = '0 4px'[\s\S]*boxEl\.style\.textAlign = 'right'[\s\S]*var nextBoxLeft = \(positionBoxMetrics \? positionBoxMetrics\.axisLeft[\s\S]*boxEl\.style\.left = nextBoxLeft[\s\S]*var nextBoxWidth = \(positionBoxMetrics \? positionBoxMetrics\.axisWidth[\s\S]*boxEl\.style\.width = nextBoxWidth[\s\S]*lastChartBackgroundColor \|\| '#FFFFFF'[\s\S]*box\.color[\s\S]*box\.pendingDraft \? '20' : '16'[\s\S]*boxEl\.style\.background = nextBoxBg[\s\S]*boxEl\.style\.color = nextBoxFg[\s\S]*boxEl\.style\.border = '1px solid ' \+ box\.color[\s\S]*boxEl\.style\.zIndex = nextBoxZ/,
    'right-axis trade boxes must stay pinned to the measured scale, using the chart background',
  );

  // Each box is keyed by its trade id, so two trades at the same price stay separate.
  assertSourceContains(
    refreshBody,
    /var boxNodeKey = 'box:' \+ \(box\.id \|\| box\.text\)/,
    'same-price open-position boxes must remain keyed by their unique trade IDs',
  );

  // Old clamping and placement code must stay gone.
  assert.doesNotMatch(refreshBody, /positionBoxMinTop|positionBoxMaxTop|Math\.max\(positionBoxMinTop/);
  assert.doesNotMatch(refreshBody, /boxEl\.style\.right = '2px'/);
  assert.doesNotMatch(refreshBody, /levelScale \* 1e-4/);
});

// Autoscale is the chart choosing the visible price range by itself. It must fit the candles, not
// far away SL/TP lines, or the candles would be squashed into a thin strip.
test('overlay bridge: trade overlays stay out of price-scale autoscale', () => {
  // Cut out the autoscale, visible range, scale health and overlay update functions.
  const autoscaleBody = extractFunctionBody(source, 'buildOverlayAwareAutoscaleInfo');
  const visibleRangeBody = extractFunctionBody(source, 'resolvePriceRangeFromVisibleData');
  const healthBody = extractFunctionBody(source, 'healCollapsedPriceScaleRange');
  const setOverlayBody = extractFunctionBody(source, 'setChartOverlays');

  // Autoscale starts from the visible candles and only adds room for the market price badges.
  assertSourceContains(
    autoscaleBody,
    /resolveVisibleCandleDataPriceRange\(\)[\s\S]*isValidPriceRange\(visibleCandleRange\)[\s\S]*expandPriceRangeForMarketPriceBadges\(baseRange\)/,
    'series autoscale must start from visible backend candles and only add market price badges',
  );

  assert.doesNotMatch(autoscaleBody, /expandPriceRangeForTradeOverlays/);

  // The axis counts as "too wide" when it is 6 times the candle range (seen with gold prices).
  assertSourceContains(
    source,
    /var PRICE_SCALE_CANDLE_COMPRESSION_SPAN_MULTIPLE = 6/,
    'candle compression health recovery needs a mobile-visible span threshold for XAUUSD-style scale stretching',
  );

  // Trade and draft line ids are recognized by their name start, before any library line is made.
  assertSourceContains(
    source,
    /\^\(open-\|order-entry-\|order-stop-limit-\|order-sl-\|order-tp-\|sl-\|tp-\|chart-trade-\)/,
    'account trade overlays and draggable chart-trade preview lines must be recognized before native price-line creation',
  );

  // Range repair also uses only candles and market badges, never trade lines.
  assertSourceContains(
    visibleRangeBody,
    /expandPriceRangeForMarketPriceBadges\(robustRange\)/,
    'visible price range recovery should keep market badges visible without adding trade overlays',
  );

  assert.doesNotMatch(visibleRangeBody, /expandPriceRangeForTradeOverlays/);
  assert.doesNotMatch(healthBody, /tradeOverlaysOutOfRange|rangeContainsTradeOverlays/);

  // The health check resets an axis that squashes the candles.
  assertSourceContains(
    healthBody,
    /var candleSpan = getPriceRangeSpan\(candleDataRange\)[\s\S]*scaleSpan > candleSpan \* PRICE_SCALE_CANDLE_COMPRESSION_SPAN_MULTIPLE[\s\S]*candleScaleTooWide/,
    'price-scale health recovery must reset a wide axis when candle bodies are visibly compressed by far XAUUSD levels',
  );

  // A price window that the user set by dragging is never taken back by a repair.
  assert.doesNotMatch(
    source,
    /function shouldResetManualVerticalPanForHealth/,
    'no health or context reason may reclaim a user-owned MT5-style price window',
  );

  assertSourceContains(
    healthBody,
    /void allowManualReset[\s\S]*verticalPricePanGestureActive \|\|[\s\S]*isManualVerticalPanRangePreserved\(\) \|\|[\s\S]*isManualVerticalPanRangeLocked\(\) \|\|[\s\S]*manualPriceScaleRangeActive[\s\S]*return;/,
    'price-scale health recovery must return before fitting candles whenever manual ownership is active',
  );

  // A live overlay update draws the lines without refitting the candles (refitting made the chart
  // blink).
  assertSourceContains(
    setOverlayBody,
    /applyOverlayPayload\(_overlayPayload\)[\s\S]*schedulePriceScaleHealthCheck\('overlay_update', false, 1\)/,
    'live overlay updates must apply trade lines without re-fitting the candle scale (full recovery caused horizontal blink)',
  );

  assert.doesNotMatch(
    setOverlayBody,
    /scheduleOverlayVisibleCandleScaleRecovery\('overlay_update'\)/,
    'routine setChartOverlays must not re-center the visible candle scale on every trade/P-L push',
  );

  // Overlay scale repair respects the user's own vertical window and uses only candles.
  assertSourceContains(
    source,
    /function recoverOverlayVisibleCandleScale\(reason\)[\s\S]*isManualVerticalPanRangePreserved\(\) \|\|[\s\S]*isManualVerticalPanRangeLocked\(\)[\s\S]*resolveVisibleCandleDataPriceRange\(\)[\s\S]*expandPriceRangeForMarketPriceBadges\(candleRange\)[\s\S]*setRecoveredRightPriceRange\(visibleRange\)/,
    'overlay scale recovery must respect a user-owned vertical pan lock and derive the visible range from backend candles without including trade overlays',
  );

  // Every chart type uses this overlay-aware autoscale.
  assertSourceContains(
    source,
    /autoscaleInfoProvider: buildOverlayAwareAutoscaleInfo/,
    'every chart series type must use the overlay-aware autoscale provider',
  );
});

// Chart preferences shows the saved "show on chart" switches for buy and sell trades. The SL/TP
// switch is linked to the trade levels switch in the display section.
test('chart preferences exposes persistent show-on-chart filters', () => {
  // The SL/TP item is left out of this list and linked to the trade levels switch instead.
  // The "Show on chart" section exposes buy/sell visibility, while the chart display
  // trade-level toggle owns the same persisted SL/TP visibility flag.
  assert.match(chartSettingsScreenSource, /CHART_TRADE_VISIBILITY_ITEMS = CHART_SHOW_ON_CHART_ITEMS\.filter/);
  assert.match(chartSettingsScreenSource, /item\.key !== 'slTpLevels'/);
  assert.match(chartSettingsScreenSource, /CHART_TRADE_VISIBILITY_ITEMS\.map/);
  assert.match(chartSettingsScreenSource, /showTradeLevels: 'slTpLevels'/);
  assert.match(chartSettingsScreenSource, /setChartShowOnChartItem\(linkedShowOnChartKey, value\)/);
  assert.match(chartSettingsScreenSource, /setChartShowOnChartItem\(key, value\)/);

  // The section title, the icons, and the SL/TP texts.
  assert.match(chartSettingsScreenSource, /SHOW ON CHART/);
  assert.match(chartSettingsScreenSource, /buyTrade: 'trending-up-outline'/);
  assert.match(chartSettingsScreenSource, /sellTrade: 'trending-down-outline'/);
  assert.match(chartSettingsScreenSource, /slTpLevels: 'shield-checkmark-outline'/);
  assert.match(chartShowOnChartSource, /SL\/TP levels/);
  assert.match(chartShowOnChartSource, /Show Stop Loss and Take Profit values on the chart/);

  // The switch itself ignores touches, so the row press alone toggles it (no double toggle).
  assert.match(chartSettingsScreenSource, /pointerEvents="none"/);
});

// Chart preferences no longer exposes the "One Click panel at the bottom" placement toggle.
test('chart preferences omits the one-click panel bottom/top placement toggle', () => {
  assert.doesNotMatch(chartSettingsScreenSource, /chartOneClickPanelAtBottom/);
  assert.doesNotMatch(chartSettingsScreenSource, /setChartOneClickPanelAtBottom/);
  assert.doesNotMatch(chartSettingsScreenSource, /One Click panel at the bottom/);
  assert.doesNotMatch(chartSettingsScreenSource, /Show one click trading panel at the bottom of the chart/);
  assert.doesNotMatch(chartSettingsScreenSource, /t\('TRADING'\)/);
});

// Chart preferences relies on native Stack edge swipe-back / Android predictive back and the
// header Back button, without a custom JS-thread PanResponder stealing touches from ScrollView.
test('chart preferences relies on native stack back navigation and header Back button without a custom PanResponder', () => {
  assert.doesNotMatch(
    chartSettingsScreenSource,
    /PanResponder|chartReturnSwipePanResponder|CHART_SETTINGS_LEFT_SWIPE_/,
  );

  assert.match(
    chartSettingsScreenSource,
    /const handleReturnToChart = useCallback\(\(\) => \{[\s\S]*if \(hosted && onHostedBack\) \{[\s\S]*onHostedBack\(\);[\s\S]*safeRouterBack\(router, '\/\(tabs\)\/chart'\)/,
  );
  assert.match(
    chartSettingsScreenSource,
    /<FastPressable[\s\S]*onPress=\{handleReturnToChart\}[\s\S]*latencyLabel="chartSettings\.back"/,
  );
  assert.match(
    chartSettingsScreenSource,
    /<ScrollView[\s\S]*keyboardShouldPersistTaps="always"[\s\S]*canCancelContentTouches=\{Platform\.OS === 'ios'\}/,
  );
});

// Runs the real payload builder. The same position can arrive twice (here once with a broker
// suffix on the symbol). It must still give one entry, one SL and one TP line, with unique ids.
test('overlay payload: duplicate position inputs produce unique line ids', () => {
  const payload = buildChartOverlayPayload({
    chartSymbol: 'EURUSD',
    candles,

    // Two copies of the same buy position with SL and TP.
    positions: [
      {
        id: 'same-ticket',
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        openPrice: 1.105,
        currentPrice: 1.107,
        pnl: 2,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
        sl: 1.1,
        tp: 1.11,
      },
      {
        id: 'same-ticket',
        symbol: 'EURUSDm',
        side: 'buy',
        volume: 0.1,
        openPrice: 1.105,
        currentPrice: 1.107,
        pnl: 2,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
        sl: 1.1,
        tp: 1.11,
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: { buyTrade: true, sellTrade: true, slTpLevels: true },
  });

  // No duplicate ids, and exactly the three expected lines.
  const ids = payload.priceLines.map((line: any) => line.id);
  assert.deepEqual(new Set(ids).size, ids.length);
  assert.deepEqual(ids.sort(), ['open-same-ticket', 'sl-same-ticket', 'tp-same-ticket'].sort());
});
