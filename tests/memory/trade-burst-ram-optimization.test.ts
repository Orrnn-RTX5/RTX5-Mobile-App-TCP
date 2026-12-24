// =============================================================================
// FILE: tests/memory/trade-burst-ram-optimization.test.ts
//
// WHAT THIS FILE TESTS:
//   End-to-end behavioral & source-contract regression tests for the multi-trade
//   (1 -> 100 open positions) Android & iOS RAM optimizations:
//     1. Compact WeakMap-memoized FNV-1a overlay & live-P/L signatures (<64 chars,
//        zero JSON.stringify / O(N^2) string concatenation across 100 trades).
//     2. Adaptive ChartTradeOverlayLiveBridge tick cadence + burst gating.
//     3. ChartWebViewHtml pure ASCII, valid JS compilation, display:none render-tree
//        reclamation for occluded/off-pane open trades (with 0ms restore on zoom/pan),
//        hidden-node skip in updateOverlayTradeLabelValues, and canvas-owned history
//        skip in buildOverlayNativeLineSignature.
//     4. Offscreen TradeScreen row cap (12 rows while blurred, full list on focus),
//        zero per-row useWindowDimensions listeners in TradePositionRow, and
//        ChartTradeReceiptStack FlatList virtualization bounds.
//     5. TradeSoundWav WebAudio node disconnect on ended + Android __rtx5SuspendAudio
//        and AppProviders post-open-burst ('tradeBurst') memory reclamation.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildChartOverlayLabelSignature,
  buildChartOverlayLiveSymbolPnlSignature,
  buildChartOverlayMarkerGeometrySignature,
  buildChartOverlayPriceLineGeometrySignature,
  buildChartOverlayTradeHistoryGeometrySignature,
} from '../../src/features/chart/chartRenderIsolation';
import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';
import { TRADE_SOUND_WEBVIEW_HTML } from '../../src/services/tradeSoundWav';
import {
  dispatchMemoryPressureTrim,
  registerMemoryPressureListener,
  __resetMemoryPressureForTests,
} from '../../src/utils/memoryPressure';
import { extractFunctionBody } from '../support/chartSourceTestUtils';

const readSource = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('1. Chart overlay and live-P/L FNV-1a signatures stay compact (<64 chars) across 100 trades, 600 markers, and 300 segments', () => {
  const priceLines = Array.from({ length: 100 }, (_, i) => ({
    id: `open-${1000 + i}`,
    price: 2500 + i * 0.01,
    color: '#2962FF',
    lineWidth: 1,
    lineStyle: 2,
    axisLabelVisible: false,
    title: `BUY 0.10, +${(i + 1).toFixed(2)} USD`,
    labelPlacement: 'line' as const,
    labelMinTop: 42,
    labelSideText: 'BUY 0.10',
    labelSideColor: '#2962FF',
    labelValueText: `+${(i + 1).toFixed(2)} USD`,
    labelValueColor: '#2962FF',
    positionControl: {
      positionId: String(1000 + i),
      symbol: 'XAUUSD',
      positionKey: `s:${1000 + i}:XAUUSD`,
      sessionScope: 's',
      accountLogin: '200082',
      brokerId: 'broker-a',
      fontScale: 1,
    },
  }));

  const markers = Array.from({ length: 600 }, (_, i) => ({
    id: `m-${i}`,
    time: 1_800_000_000 + i * 60,
    position: 'belowBar' as const,
    price: 2500 + (i % 20) * 0.1,
    color: '#2962FF',
    shape: 'arrowUp' as const,
    text: '',
    size: 1,
  }));

  const segments = Array.from({ length: 300 }, (_, i) => ({
    id: `seg-${i}`,
    fromTime: 1_800_000_000 + i * 60,
    fromPrice: 2500,
    toTime: 1_800_000_060 + i * 60,
    toPrice: 2501,
    color: '#2962FF',
    lineWidth: 0.55,
  }));

  const labelSig = buildChartOverlayLabelSignature(priceLines as any);
  const geomSig = buildChartOverlayPriceLineGeometrySignature(priceLines as any);
  const markerSig = buildChartOverlayMarkerGeometrySignature(markers as any);
  const historySig = buildChartOverlayTradeHistoryGeometrySignature(segments as any);

  assert.ok(labelSig.length < 64, `label signature must stay < 64 chars, got ${labelSig.length}`);
  assert.ok(geomSig.length < 64, `geometry signature must stay < 64 chars, got ${geomSig.length}`);
  assert.ok(markerSig.length < 64, `marker signature must stay < 64 chars, got ${markerSig.length}`);
  assert.ok(historySig.length < 64, `history signature must stay < 64 chars, got ${historySig.length}`);

  // Tick-only P/L text/color changes on open-* lines must NOT invalidate label or geometry signatures.
  const afterTickLines = priceLines.map((ln) => ({
    ...ln,
    title: 'BUY 0.10, +99.99 USD',
    labelValueText: '+99.99 USD',
    labelValueColor: '#EF5350',
    color: '#EF5350',
  }));
  assert.equal(buildChartOverlayLabelSignature(afterTickLines as any), labelSig);
  assert.equal(buildChartOverlayPriceLineGeometrySignature(afterTickLines as any), geomSig);

  // Structural/control edits MUST invalidate the relevant signature.
  const priceChanged = priceLines.map((ln, idx) => (idx === 0 ? { ...ln, price: ln.price + 1 } : ln));
  assert.notEqual(buildChartOverlayPriceLineGeometrySignature(priceChanged as any), geomSig);

  const sideTextChanged = priceLines.map((ln, idx) => (idx === 0 ? { ...ln, labelSideText: 'BUY 0.20' } : ln));
  assert.notEqual(buildChartOverlayLabelSignature(sideTextChanged as any), labelSig);

  const markerChanged = markers.map((m, idx) => (idx === 0 ? { ...m, price: m.price + 5 } : m));
  assert.notEqual(buildChartOverlayMarkerGeometrySignature(markerChanged as any), markerSig);

  const segmentChanged = segments.map((s, idx) => (idx === 0 ? { ...s, toPrice: 2510 } : s));
  assert.notEqual(buildChartOverlayTradeHistoryGeometrySignature(segmentChanged as any), historySig);

  // Live per-symbol P/L signature stays compact (<32 chars), starts with count, and detects P/L ticks.
  const positions = Array.from({ length: 100 }, (_, i) => ({
    id: String(2000 + i),
    symbol: i % 2 === 0 ? 'XAUUSD' : 'XAU/USD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 2500,
    currentPrice: 2501,
    pnl: 10 + i,
    swap: -0.5,
    commission: -0.2,
    openTime: '2026-08-01T10:00:00.000Z',
  }));
  const liveSig = buildChartOverlayLiveSymbolPnlSignature(positions, 'XAUUSD');
  assert.ok(liveSig.startsWith('100:'), `expected count prefix 100:, got ${liveSig}`);
  assert.ok(liveSig.length < 32, `live P/L signature must stay < 32 chars, got ${liveSig.length}`);
  assert.equal(buildChartOverlayLiveSymbolPnlSignature(positions, 'EURUSD'), '');

  const updatedPositions = positions.map((p, idx) => (idx === 50 ? { ...p, pnl: p.pnl + 0.5 } : p));
  assert.notEqual(buildChartOverlayLiveSymbolPnlSignature(updatedPositions, 'XAUUSD'), liveSig);
});

test('2. ChartWebViewHtml reclaims render-tree memory via display:none for 99 occluded trades out of 100 and restores at 0ms on zoom/uncluster', () => {
  assert.equal(/[^\x00-\x7F]/.test(CH_HTML), false, 'CH_HTML must stay 100% pure ASCII');
  const scripts = [...CH_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 6);
  for (let i = 0; i < scripts.length; i += 1) {
    assert.doesNotThrow(
      () => new Function(scripts[i][1]),
      `CH_HTML <script> #${i} must parse with new Function()`,
    );
  }

  class FakeElement {
    className = '';
    textContent = '';
    nodeName = 'DIV';
    nodeType = 1;
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    childNodes: FakeElement[] = [];
    parentNode: FakeElement | null = null;
    clientWidth = 390;
    constructor(tag = 'div') {
      this.nodeName = tag.toUpperCase();
    }
    get firstChild() {
      return this.childNodes[0] ?? null;
    }
    setAttribute(name: string, value: string) {
      this.attrs[name] = value;
    }
    removeAttribute(name: string) {
      delete this.attrs[name];
    }
    appendChild(child: FakeElement) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child: FakeElement) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
  }

  const layer = new FakeElement('div');
  let zoomedApart = false;

  const context: Record<string, any> = {
    document: { createElement: (tag: string) => new FakeElement(tag) },
    series: {
      priceToCoordinate: (price: number) => {
        // Clustered: all 100 trades sit within 1px (199..200).
        // Zoomed apart: trades spread across 50px..350px so multiple trades uncluster.
        const delta = price - 2500;
        return zoomedApart ? 50 + delta * 3000 : 200 - delta * 5;
      },
    },
    _overlayLabelLayer: layer,
    _overlayDomNodesByKey: Object.create(null),
    _overlayPriceLinesByDragKey: Object.create(null),
    _overlayPayload: { priceLines: [] },
    _appliedOverlayPayload: { priceLines: [] },
    _tradeHistoryCanvasPrimitiveSeries: null,
    activeTradeLineDrag: null,
    lastChartBackgroundColor: '#121212',
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_LABEL_LINE_GAP: 2,
    OVERLAY_LABEL_HEIGHT: 18,
    OVERLAY_LABEL_GAP: 4,
    OVERLAY_POSITION_BOX_HEIGHT: 18,
    OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX: 22,
    OVERLAY_ANCHORED_LABEL_LEFT: 6,
    OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 260,
    OVERLAY_ANCHORED_LABEL_RIGHT_PADDING: 16,
    OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 6,
    OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0,
    resolvePrimaryPaneMetrics: () => ({ chartWidth: 390, leftAxisWidth: 0, paneWidth: 320, paneHeight: 400 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 320, axisWidth: 70 }),
    resolvePositionBoxGap: () => 4,
    ensureOverlayLabelLayer: () => layer,
    renderFallbackRightPriceScaleLabels() {},
    renderTradeHistorySegmentDom() {},
    refreshMarketPriceScaleDom() {},
    renderMoveDirectionOverlayBadge() {},
    hasTradeHistoryArrowMarkers: () => false,
    isChartOverlayWriteContextCurrent: () => true,
    isHorizontalScrollMotionActive: () => false,
    verticalPricePanGestureActive: false,
    chartScaleGestureActive: false,
    isChartCanvasDarkTheme: () => true,
    formatChartBrokerPrice: (price: number) => price.toFixed(2),
    postError: (_label: string, error: Error) => {
      throw error;
    },
  };

  const fnNames = [
    'isOpenPositionOverlayLine',
    'isStopLossOrTakeProfitOverlayLine',
    'isTradeStopDragKey',
    'isPendingOrderDraftLine',
    'shouldRenderRightAxisTradePriceBox',
    'configureTradeStopDragHandle',
    'upsertOverlayDomNode',
    'pruneOverlayDomNodes',
    'resolveTradeOverlayPaneBounds',
    'isTradeOverlayYInsidePane',
    'resolveAnchoredOverlayLabelLane',
    'applyAnchoredOverlayLabelLane',
    'applyPendingOrderDraftLabelLayout',
    'renderPendingOrderDraftAdornment',
    'applyOpenPositionLabelBadgeChrome',
    'applyOpenPositionLineStroke',
    'resolveAnchoredOverlayLabelTops',
    'resolveAnchoredOverlayRowY',
    'parseOverlayOpenPositionSideAndLot',
    'parseOverlayOpenPositionPnl',
    'formatOverlayClusterLots',
    'formatOverlayClusterPnl',
    'resolveOpenPositionOverlapClusters',
    'computeClusterLiveMetrics',
    'applyOpenPositionBoxOverlapVisibility',
    'resolveOverlayDomLineBorderStyle',
    'renderAnchoredTradeLine',
    'refreshOverlayDomLabels',
    'repositionTradeOverlayDomNodes',
    'patchOverlayTradeLabelPayload',
    'updateOverlayTradeLabelValues',
  ];

  vm.createContext(context);
  for (const name of fnNames) {
    const lookupKey = name === 'refreshOverlayDomLabels' ? 'refreshOverlayDomLabels(payload)' : name;
    const body = extractFunctionBody(CH_HTML, lookupKey);
    const start = CH_HTML.indexOf(`function ${name}(`);
    const open = CH_HTML.indexOf('{', start);
    vm.runInContext(CH_HTML.slice(start, open + 1) + body + '}', context);
  }

  const payload = {
    priceLines: Array.from({ length: 100 }, (_, i) => ({
      id: `open-${3000 + i}`,
      price: 2500 + i * 0.001,
      color: '#2962FF',
      title: 'BUY 0.10, +1.00 USD',
      labelPlacement: 'line',
      labelSideText: 'BUY 0.10',
      labelValueText: '+1.00 USD',
      labelSideColor: '#2962FF',
      labelValueColor: '#2962FF',
      positionSide: 'buy',
      positionVolume: 0.1,
      positionProfitColor: '#2962FF',
      positionLossColor: '#EF5350',
    })),
  };

  context._overlayPayload = payload;
  context._appliedOverlayPayload = payload;
  context.refreshOverlayDomLabels(payload);

  const nodes = context._overlayDomNodesByKey as Record<string, FakeElement & Record<string, any>>;
  let visibleLines = 0;
  let displayNoneLines = 0;
  let visibleLabels = 0;
  let displayNoneLabels = 0;
  let visibleBoxes = 0;
  let displayNoneBoxes = 0;

  for (let i = 0; i < 100; i += 1) {
    const id = `open-${3000 + i}`;
    const lineNode = nodes[`line:${id}`];
    const labelNode = nodes[`label:anchored:${id}`];
    const boxNode = nodes[`box:${id}`];
    assert.ok(lineNode && labelNode && boxNode, `keyed DOM nodes must exist for ${id}`);

    if (lineNode.style.visibility === 'visible') {
      visibleLines += 1;
      assert.equal(lineNode.style.display, 'block');
    } else {
      assert.equal(lineNode.style.visibility, 'hidden');
      assert.equal(lineNode.style.display, 'none');
      displayNoneLines += 1;
    }

    if (labelNode.style.visibility === 'visible') {
      visibleLabels += 1;
      assert.equal(labelNode.style.display, 'inline-flex');
    } else {
      assert.equal(labelNode.style.visibility, 'hidden');
      assert.equal(labelNode.style.display, 'none');
      displayNoneLabels += 1;
    }

    if (boxNode.style.visibility === 'visible') {
      visibleBoxes += 1;
      assert.equal(boxNode.style.display, 'block');
    } else {
      assert.equal(boxNode.style.visibility, 'hidden');
      assert.equal(boxNode.style.display, 'none');
      displayNoneBoxes += 1;
    }
  }

  assert.equal(visibleLines, 1, '100 clustered trades must paint only 1 visible leader line');
  assert.equal(displayNoneLines, 99, '99 occluded trade lines must have display:none');
  assert.equal(visibleLabels, 1, '100 clustered trades must paint only 1 visible leader label');
  assert.equal(displayNoneLabels, 99, '99 occluded trade labels must have display:none');
  assert.equal(visibleBoxes, 1, '100 clustered trades must paint only 1 visible leader price box');
  assert.equal(displayNoneBoxes, 99, '99 occluded trade boxes must have display:none');

  // Tick patch updates the cluster total in-place without mutating occluded nodes' DOM.
  const hiddenLineNode = nodes['line:open-3000'];
  assert.equal(hiddenLineNode.style.display, 'none');
  context.updateOverlayTradeLabelValues(
    payload.priceLines.map((ln) => ({
      id: ln.id,
      title: 'BUY 0.10, +2.00 USD',
      color: '#2962FF',
      labelSideColor: '#2962FF',
      labelValueText: '+2.00 USD',
      labelValueColor: '#2962FF',
    })),
    '',
  );
  const leaderLabel = nodes['label:anchored:open-3099'];
  assert.equal(leaderLabel.childNodes[2].textContent, '+200.00 USD', 'cluster leader must reflect summed 100-trade tick P/L');

  // Zooming apart via repositionTradeOverlayDomNodes restores display immediately with zero node creation.
  zoomedApart = true;
  context.repositionTradeOverlayDomNodes();
  let restoredVisibleLabels = 0;
  for (let i = 0; i < 100; i += 1) {
    const labelNode = nodes[`label:anchored:open-${3000 + i}`];
    if (labelNode.style.visibility === 'visible') {
      assert.equal(labelNode.style.display, 'inline-flex');
      restoredVisibleLabels += 1;
    }
  }
  assert.ok(restoredVisibleLabels > 1, `unclustered zoom must restore multiple visible labels, got ${restoredVisibleLabels}`);
});

test('3. Source & runtime contracts hold across ChartScreen, TradeScreen, ReceiptStack, TradeSound, Journal, and AppProviders', () => {
  // ChartScreen uses compact FNV-1a signatures, delta-only tick patches, and coalesces rapid open bursts.
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartSource, /buildChartOverlayLabelSignature\(overlayPriceLines\)/);
  assert.match(chartSource, /buildChartOverlayPriceLineGeometrySignature\(overlayPriceLines\)/);
  assert.match(chartSource, /buildChartOverlayMarkerGeometrySignature\(overlayMarkers\)/);
  assert.match(chartSource, /buildChartOverlayTradeHistoryGeometrySignature\(tradeHistoryOverlay\.tradeHistorySegments\)/);
  assert.match(chartSource, /const rapidConsecutiveOpenBurst =/);
  assert.match(chartSource, /updateOverlayTradeLabelValues\(\s*\$\{JSON\.stringify\(changedPatches\)\}/);

  // ChartTradeOverlayLiveBridge uses FNV-1a signature, adaptive cadence, and burst gating.
  const bridgeSource = readSource('src/features/chart/components/ChartTradeOverlayLiveBridge.tsx');
  assert.match(bridgeSource, /buildChartOverlayLiveSymbolPnlSignature\(state\.positions, normalizedSymbol\)/);
  assert.match(bridgeSource, /resolveChartTradeOverlayQuoteThrottleMs\(openCountOnSymbol\)/);
  assert.match(bridgeSource, /isMarketOrderBurstActive\(\)/);
  assert.doesNotMatch(bridgeSource, /sig \+= `\$\{pos\.id\}/);

  // TradeScreen caps offscreen FlatList rows to 12 while blurred and restores full list on focus.
  const tradeScreenSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  assert.match(tradeScreenSource, /const TRADE_OFFSCREEN_VISIBLE_ROW_CAP = 12;/);
  assert.match(tradeScreenSource, /isScreenFocused\s*\?\s*renderablePositions\.length\s*:\s*Math\.min\(renderablePositions\.length, TRADE_OFFSCREEN_VISIBLE_ROW_CAP\)/);

  // TradePositionRow no longer registers per-row useWindowDimensions listeners.
  const rowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  assert.doesNotMatch(rowSource, /\buseWindowDimensions\s*\(/);
  assert.match(rowSource, /Dimensions\.get\('window'\)/);

  // ChartTradeReceiptStack preserves virtualization bounds for 100-trade bursts.
  const receiptSource = readSource('src/features/chart/components/ChartTradeReceiptStack.tsx');
  assert.match(receiptSource, /initialNumToRender=\{Math\.min\(40, Math\.max\(8, receipts\.length\)\)\}/);
  assert.match(receiptSource, /maxToRenderPerBatch=\{Math\.min\(40, Math\.max\(8, receipts\.length\)\)\}/);
  assert.match(receiptSource, /windowSize=\{3\}/);

  // TradeSoundWav disconnects ended WebAudio nodes and exposes __rtx5SuspendAudio; TradeSoundHost invokes it.
  assert.match(TRADE_SOUND_WEBVIEW_HTML, /src\.onended = function\(\)/);
  assert.match(TRADE_SOUND_WEBVIEW_HTML, /src\.disconnect\(\);\s*gain\.disconnect\(\);/);
  assert.match(TRADE_SOUND_WEBVIEW_HTML, /window\.__rtx5SuspendAudio = function\(\)/);
  const soundHostSource = readSource('src/ui/components/TradeSoundHost.tsx');
  assert.match(soundHostSource, /window\.__rtx5SuspendAudio/);

  // AppProviders dispatches debounced tradeBurst trim during multi-trade opens & memoryPressure coalesces it.
  const providersSource = readSource('src/state/providers/AppProviders.tsx');
  assert.match(providersSource, /const runPostOpenBurstTrim = \(\) => \{[\s\S]*?dispatchMemoryPressureTrim\('tradeBurst'\)/);
  assert.match(providersSource, /if \(openedCountSinceBurstTrim >= 10\)/);

  __resetMemoryPressureForTests();
  const reasons: string[] = [];
  const unsub = registerMemoryPressureListener((r) => reasons.push(r));
  try {
    dispatchMemoryPressureTrim('tradeBurst');
    dispatchMemoryPressureTrim('tradeBurst'); // coalesced within 3000ms
    assert.deepEqual(reasons, ['tradeBurst']);
  } finally {
    unsub();
    __resetMemoryPressureForTests();
  }
});
