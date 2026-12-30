// ============================================================================
// FILE: tests/chart-webview/pending-order-preview.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   DOM sandbox tests for drawing persisted pending orders and interactive
//   pending order draft previews (Buy/Sell Limit, Stop, Stop Limit) on the
//   Chart WebView. Verifies Buy/Sell colors, drag ring handles, off-pane edge
//   arrows, z-index priority over same-price levels, and the drag magnifier.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { buildPendingOrderLines } from '../../src/features/chart/chartOverlays/lineBuilders';

import { extractFunctionBody } from '../../src/features/chart/testing/chartStabilityTestUtils';

const source = readFileSync(resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'), 'utf8');

// Minimal fake DOM element used to inspect style, text, attributes, and click wiring in Node
class Element {
  style: Record<string, string> = {};
  childNodes: any[] = [];
  parentNode: Element | null = null;
  className = '';
  clientWidth = 380;
  nodeType = 1;
  nodeName = 'DIV';
  private text = '';
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent() { return this.text; }
  set textContent(value: string) {
    this.text = value;
    this.childNodes = [{ nodeType: 3, textContent: value }];
  }
  setAttribute() { }
  removeAttribute() { }
  onclick?: (event: any) => void;
  appendChild(child: Element) { child.parentNode = this; this.childNodes.push(child); return child; }
  removeChild(child: Element) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; }
}

// Loads the real WebView overlay DOM helpers into an isolated VM sandbox with fake price projection and panning
const createRuntime = () => {
  const layer = new Element();
  let priceOffset = 0;
  const context: Record<string, any> = {
    document: { createElement: () => new Element() },
    series: { priceToCoordinate: (price: number) => 200 - price + priceOffset },
    _overlayLabelLayer: layer,
    _overlayDomNodesByKey: {},
    _overlayPriceLinesByDragKey: {},
    _overlayPayload: { priceLines: [] },
    _appliedOverlayPayload: { priceLines: [] },
    activeTradeLineDrag: null,
    lastDisplayDecimals: 5,
    lastChartBackgroundColor: '#10141C',
    OVERLAY_LABEL_LINE_HEIGHT: 12,
    OVERLAY_LABEL_LINE_GAP: 0,
    OVERLAY_LABEL_HEIGHT: 18,
    OVERLAY_LABEL_GAP: 4,
    OVERLAY_POSITION_BOX_HEIGHT: 18,
    OVERLAY_ANCHORED_LABEL_LEFT: 8,
    OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 164,
    OVERLAY_ANCHORED_LABEL_RIGHT_PADDING: 16,
    OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 56,
    OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0.12,
    resolvePrimaryPaneMetrics: () => ({ leftAxisWidth: 20, paneWidth: 300, paneHeight: 240 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 320, axisWidth: 60 }),
    resolvePositionBoxGap: () => 4,
    ensureOverlayLabelLayer: () => layer,
    renderFallbackRightPriceScaleLabels() { },
    renderTradeHistorySegmentDom() { },
    refreshMarketPriceScaleDom() { },
    renderMoveDirectionOverlayBadge() { },
    hasTradeHistoryArrowMarkers: () => false,
    isOpenPositionOverlayLine: (line: { id?: string }) => !!line.id?.startsWith('open-'),
    resolveOpenPositionOverlapClusters: () => [],
    applyOpenPositionBoxOverlapVisibility: () => { },
    applyOpenPositionLabelBadgeChrome: () => { },
    isChartCanvasDarkTheme: () => true,
    formatChartBrokerPrice: (price: number) => price.toFixed(5),
    renderTradeLineDragPill() { },
    postError: (_label: string, error: Error) => { throw error; },
    scheduleTradeLineDragDomRefresh: () => context.refreshOverlayDomLabels(context._overlayPayload),
  };

  const functions = [
    'isTradeStopDragKey', 'withDraggedOverlayLinePrice', 'configureTradeStopDragHandle',
    'isPendingOrderDraftLine', 'shouldRenderRightAxisTradePriceBox',
    'isActiveSltpDragLine', 'resolveActiveTradeLineMagnifierLine', 'renderTradeLineMagnifier',
    'upsertOverlayDomNode', 'pruneOverlayDomNodes',
    'resolveTradeOverlayPaneBounds', 'isTradeOverlayYInsidePane',
    'resolveAnchoredOverlayLabelLane', 'applyAnchoredOverlayLabelLane',
    'isStopLossOrTakeProfitOverlayLine',
    'applyPendingOrderDraftLabelLayout', 'renderPendingOrderDraftAdornment',
    'resolveAnchoredOverlayLabelTops', 'resolveAnchoredOverlayRowY',
    'resolveOverlayDomLineBorderStyle', 'renderAnchoredTradeLine',
    'refreshOverlayDomLabels', 'repositionTradeOverlayDomNodes',
    'syncOverlayPayloadDragLinePrice', 'updateDraggedOverlayLinePreview',
  ];

  vm.createContext(context);
  for (const name of functions) {
    const body = extractFunctionBody(source, name);
    const start = source.indexOf(`function ${name}(`);
    const open = source.indexOf('{', start);
    const rawFnSource = (source.slice(start, open + 1) + body + '}').replace(/\\\\u([0-9A-Fa-f]{4})/g, '\\u$1');
    vm.runInContext(rawFnSource, context);
  }

  return {
    context,
    nodes: context._overlayDomNodesByKey as Record<string, Element>,
    render: (priceLines: any[]) => {
      context._overlayPayload = { priceLines };
      context._appliedOverlayPayload = context._overlayPayload;
      context.refreshOverlayDomLabels(context._overlayPayload);
    },
    pan: (offset: number) => { priceOffset = offset; context.repositionTradeOverlayDomNodes(); },
  };
};

// Checks that tapping an active pending order label sends a scoped edit message and pointer handlers ignore it as a chart drag
test('persisted pending labels send a scoped edit action and bypass chart gestures', () => {
  const runtime = createRuntime();
  const messages: unknown[] = [];
  runtime.context.window = { ReactNativeWebView: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) } };
  const control = { ticket: 42, symbol: 'BTCUSD', sessionScope: 'account-1', dataContextSig: 'BTCUSD:M1', chartGeneration: 2 };
  runtime.render([{
    id: 'order-entry-42', price: 100, title: '#42 BUY LIMIT 0.01 @ 100',
    color: '#2962FF', lineWidth: 2, lineStyle: 2, labelPlacement: 'line', pendingOrderControl: control
  }]);
  const label = runtime.nodes['label:anchored:order-entry-42'];
  assert.ok(label);
  assert.equal(label.style.pointerEvents, 'auto');
  label.onclick?.({ preventDefault() { }, stopPropagation() { } });
  assert.deepEqual(messages, [{ ...control, type: 'CHART_PENDING_ORDER_ACTION' }]);
  for (const name of ['onPointerDown', 'onPointerMove', 'onPointerUp', 'onClick']) {
    const start = source.indexOf(`var ${name} = function(event)`);
    assert.ok(start > 0);
    const guard = source.slice(start, start + 2200);
    assert.match(guard, /data-pending-order/);
  }
});

// Checks that persisted Buy/Sell Limit orders render dotted side-colored lines/boxes, track panning, hide offscreen, and clear cleanly
test('pending Buy Limit and Sell Limit use Buy/Sell colors, dotted lines, with exact guide prices after pan', () => {
  const runtime = createRuntime();
  const messages: unknown[] = [];
  runtime.context.window = { ReactNativeWebView: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) } };
  const colors = {
    background: '#10141C', foreground: '#E2E8F0', grid: '#333', candlesUptrend: '#0f0', candlesDowntrend: '#f00',
    hollowBody: '#000', barsUptrend: '#0f0', barsDowntrend: '#f00', lineBody: '#fff', tradeOpen: '#2962FF', tradeTpSl: '#0f0', tradeStopOut: '#f00'
  };
  const scope = { sessionScope: 'account-1', dataContextSig: 'XAUUSD:M1', chartGeneration: 2, symbol: 'XAUUSD' };
  const lines = buildPendingOrderLines(['buy_limit', 'sell_limit'].map((type, index) => ({
    ticket: 42 + index, account_login: 200019, symbol: 'XAUUSD', type,
    side: index ? 'sell' as const : 'buy' as const, volume: 0.003,
    price_open: 100 + index, price_sl: 0, price_tp: 0, status: 'PENDING', comment: '', time_setup: 0, time_done: 0,
  })), colors, '#F23645', scope);

  runtime.render(lines);
  for (const [index, line] of lines.entries()) {
    const pendingColor = index ? '#EA4C4C' : '#3183FF';
    const label = runtime.nodes[`label:anchored:${line.id}`];
    const stroke = runtime.nodes[`line:${line.id}`];
    const badge = runtime.nodes[`box:${line.id}`];
    const y = 200 - line.price;
    assert.equal(label.childNodes.map(node => node.textContent).join(''), `${index ? 'SELL' : 'BUY'} LIMIT 0.003`);
    assert.equal(label.style.backgroundColor, 'transparent');
    assert.equal(label.style.border, 'none');
    assert.equal(label.childNodes[0].style.color, pendingColor);
    assert.equal(label.style.left, '48px');
    assert.equal(label.style.top, `${y - 12}px`);
    assert.equal(stroke.style.top, `${y}px`);
    assert.equal(stroke.style.borderTop, `1px dotted ${pendingColor}`);
    assert.equal(badge.style.border, `1px solid ${pendingColor}`);
    assert.equal(badge.style.color, pendingColor);
    assert.equal(badge.style.top, `${y - 9}px`, 'nearby pending entries cannot displace the price badge');
    assert.equal(badge.textContent, line.price.toFixed(5));
    label.onclick?.({ preventDefault() { }, stopPropagation() { } });
  }

  assert.deepEqual(messages, lines.map(line => ({ ...line.pendingOrderControl, type: 'CHART_PENDING_ORDER_ACTION' })));
  runtime.pan(30);
  for (const line of lines) {
    const y = 230 - line.price;
    assert.equal(runtime.nodes[`label:anchored:${line.id}`].style.left, '48px');
    assert.equal(runtime.nodes[`label:anchored:${line.id}`].style.top, `${y - 12}px`);
    assert.equal(runtime.nodes[`line:${line.id}`].style.top, `${y}px`);
    assert.equal(runtime.nodes[`box:${line.id}`].style.top, `${y - 9}px`);
  }

  runtime.pan(300);
  assert.equal(runtime.nodes['label:anchored:order-entry-42'].style.visibility, 'hidden');
  runtime.pan(0);
  assert.equal(runtime.nodes['label:anchored:order-entry-42'].style.visibility, 'visible');
  runtime.render([]);
  assert.equal(Object.keys(runtime.nodes).length, 0, 'cancelled or filled orders leave no chart decoration');
});

// Checks MT5 parity for all 6 placed pending order types vs executed open trades:
// - Buy Limit, Sell Limit, Buy Stop, Sell Stop render exactly 1 dotted line (even if a server echoes stopLimitPrice)
// - Buy Stop Limit and Sell Stop Limit render exactly 2 dotted lines (trigger + limit price)
// - Executed open trades render the normal dashed Buy/Sell line
test('all 6 placed pending orders use dotted lines with exact line count, while executed trades use normal dashed lines', () => {
  const colors = {
    background: '#10141C', foreground: '#E2E8F0', grid: '#333', candlesUptrend: '#0f0', candlesDowntrend: '#f00',
    hollowBody: '#000', barsUptrend: '#0f0', barsDowntrend: '#f00', lineBody: '#fff', tradeOpen: '#2962FF', tradeTpSl: '#0f0', tradeStopOut: '#f00',
  };
  const scope = { sessionScope: 'account-1', dataContextSig: 'XAUUSD:M1', chartGeneration: 2, symbol: 'XAUUSD' };

  const singleLineTypes = ['buy_limit', 'sell_limit', 'buy_stop', 'sell_stop'] as const;
  for (const type of singleLineTypes) {
    const isSell = type.startsWith('sell');
    const color = isSell ? '#EA4C4C' : '#3183FF';
    const lines = buildPendingOrderLines([{
      ticket: 100, account_login: 200019, symbol: 'XAUUSD', type,
      side: isSell ? 'sell' : 'buy', volume: 0.05,
      price_open: 110, stopLimitPrice: 105, // spurious server echo must never create a 2nd line
      price_sl: 0, price_tp: 0, status: 'PENDING', comment: '', time_setup: 0, time_done: 0,
    }], colors, '#F23645', scope);

    assert.equal(lines.length, 1, `${type} must produce exactly 1 pending line`);
    assert.equal(lines[0].id, 'order-entry-100');
    const runtime = createRuntime();
    runtime.render(lines);
    assert.equal(runtime.nodes['line:order-entry-100'].style.borderTop, `1px dotted ${color}`);
    assert.equal(runtime.nodes['line:pending-handle:order-entry-100'], undefined, 'placed order has no leftover draft bubble');
  }

  for (const type of ['buy_stop_limit', 'sell_stop_limit'] as const) {
    const isSell = type.startsWith('sell');
    const color = isSell ? '#EA4C4C' : '#3183FF';
    const lines = buildPendingOrderLines([{
      ticket: 200, account_login: 200019, symbol: 'XAUUSD', type,
      side: isSell ? 'sell' : 'buy', volume: 0.05,
      price_open: 120, stopLimitPrice: 115,
      price_sl: 0, price_tp: 0, status: 'PENDING', comment: '', time_setup: 0, time_done: 0,
    }], colors, '#F23645', scope);

    assert.equal(lines.length, 2, `${type} must produce exactly 2 pending lines (trigger + limit)`);
    const runtime = createRuntime();
    runtime.render(lines);
    assert.equal(runtime.nodes['line:order-entry-200'].style.borderTop, `1px dotted ${color}`);
    assert.equal(runtime.nodes['line:order-stop-limit-200'].style.borderTop, '1px dotted #FFFFFF');
    assert.equal(runtime.nodes['label:anchored:order-stop-limit-200'].style.left, '24px');
  }

  // Executed open trade uses the normal dashed Buy/Sell line
  const openRuntime = createRuntime();
  openRuntime.render([{
    id: 'open-300', price: 110, color: '#2962FF', lineWidth: 1, lineStyle: 2,
    axisLabelVisible: true, title: 'BUY 0.05, +1.00 USD', labelSideText: 'BUY 0.05',
    labelValueText: '+1.00 USD', labelPlacement: 'line',
  }]);
  assert.equal(openRuntime.nodes['line:open-300'].style.borderTop, '1px dashed #2962FF');
});

const draft = (type: string, price = 100) => ({
  id: 'chart-trade-entry-preview', price,
  color: type.startsWith('Sell') ? '#F23645' : '#2962FF',
  title: `${type.toUpperCase()} 0.01`,
  dragKey: 'entry', lineStyle: 0, lineWidth: 1, labelPlacement: 'line',
});

// Checks that all 6 pending order draft types render a crisp solid line, centered 10px hollow ring, and uniform right-axis price box
test('all six pending drafts render a side-colored solid line, centered hollow ring, and exact axis value', () => {
  for (const type of ['Buy Limit', 'Sell Limit', 'Buy Stop', 'Sell Stop', 'Buy Stop Limit', 'Sell Stop Limit']) {
    const runtime = createRuntime();
    const line = draft(type);
    runtime.render([line]);
    const stroke = runtime.nodes[`line:${line.id}`];
    const label = runtime.nodes[`label:anchored:${line.id}`];
    const box = runtime.nodes[`box:${line.id}`];
    const ring = runtime.nodes[`line:pending-handle:${line.id}`];
    assert.equal(stroke.style.top, '100px');
    assert.equal(stroke.style.borderTop, `1px solid ${line.color}`);
    assert.equal(stroke.style.backgroundColor, line.color);
    assert.equal(label.textContent, line.title);
    assert.equal(label.style.left, '24px');
    assert.equal(label.style.top, '86px');
    assert.equal(label.style.textAlign, 'left');
    assert.ok(ring, 'pending draft renders a centered hollow ring handle');
    assert.equal(ring.style.width, '10px');
    assert.equal(ring.style.height, '10px');
    assert.equal(ring.style.border, `2px solid ${line.color}`);
    assert.equal(box.textContent, '100.00000');
    assert.equal(box.style.left, '320px');
    assert.equal(box.style.top, '91px');
    assert.equal(box.style.border, `1px solid ${line.color}`);
  }
});

// Checks that dragging a draft line or panning the chart moves its solid line, ring handle, label, and price box in sync and clears when hidden
test('dragging and panning keep the solid line, ring handle, label and price box on the draft price', () => {
  const runtime = createRuntime();
  const line = draft('Buy Limit');
  runtime.render([line]);
  const stroke = runtime.nodes[`line:${line.id}`];
  const box = runtime.nodes[`box:${line.id}`];
  const ring = runtime.nodes[`line:pending-handle:${line.id}`];
  assert.ok(ring);
  runtime.context.updateDraggedOverlayLinePreview('entry', 80);
  assert.equal(stroke.style.top, '120px');
  assert.equal(box.style.top, '111px');
  assert.equal(box.textContent, '80.00000');
  assert.equal(ring.style.top, '115.5px');
  runtime.pan(30);
  assert.equal(stroke.style.top, '150px');
  assert.equal(box.style.top, '141px');
  assert.equal(runtime.nodes[`label:anchored:${line.id}`].style.left, '24px');
  assert.equal(runtime.nodes[`label:anchored:${line.id}`].style.top, '136px');
  assert.equal(ring.style.top, '145.5px');
  runtime.render([]);
  assert.equal(Object.keys(runtime.nodes).length, 0, 'hiding the draft removes every draft decoration');
});

// Checks that a Stop Limit secondary price displays an up/down edge indicator when scrolled off-pane and renders its centered hollow ring
test('stop-limit secondary shows a direction label beyond the plot and renders its centered hollow ring', () => {
  const runtime = createRuntime();
  const line = { ...draft('Buy Stop Limit', 220), id: 'chart-trade-stop-limit-preview', color: '#000000', title: 'STOP LIMIT PRICE', dragKey: 'stopLimit' };
  runtime.render([draft('Buy Stop Limit'), line]);
  const edge = runtime.nodes[`label:pending-edge:${line.id}`];
  const box = runtime.nodes[`box:${line.id}`];
  const ring = runtime.nodes[`line:pending-handle:${line.id}`];
  assert.equal(edge.textContent, 'STOP LIMIT PRICE ▲');
  assert.equal(edge.style.top, '2px');
  assert.equal(edge.style.textAlign, 'right');
  assert.equal(edge.style.visibility, 'visible');
  assert.ok(ring);
  assert.equal(ring.style.visibility, 'hidden');
  assert.equal(box.style.visibility, 'hidden');
  runtime.context.updateDraggedOverlayLinePreview('stopLimit', 150);
  assert.equal(edge.style.visibility, 'hidden');
  assert.equal(ring.style.visibility, 'visible');
  assert.equal(box.textContent, '150.00000');
  runtime.pan(300);
  assert.equal(edge.textContent, 'STOP LIMIT PRICE ▼');
  assert.equal(edge.style.top, '224px');
  assert.equal(edge.style.visibility, 'visible');
  assert.equal(ring.style.visibility, 'hidden');
  runtime.render([]);
  assert.equal(Object.keys(runtime.nodes).length, 0);
});

// Checks that only recognized trade preview and pending order line IDs qualify for right-axis trade price boxes
test('draft axis eligibility excludes unrelated chart overlay IDs', () => {
  const runtime = createRuntime();
  for (const id of ['chart-trade-entry-preview', 'chart-trade-stop-limit-preview', 'chart-trade-sl-preview', 'chart-trade-tp-preview', 'order-entry-42']) {
    assert.equal(runtime.context.shouldRenderRightAxisTradePriceBox({ id }), true, id);
  }

  for (const line of [null, {}, { id: 'chart-trade-unknown' }, { id: 'indicator-42' }]) {
    assert.equal(runtime.context.shouldRenderRightAxisTradePriceBox(line), false);
  }
});

// Checks that active draft price boxes always render above same-price persisted lines regardless of payload ordering
test('persisted pending and protection levels cannot suppress same-price draft badges in either payload order', () => {
  for (const persistedId of ['order-entry-42', 'order-sl-42', 'sl-42', 'tp-42']) {
    const runtime = createRuntime();
    const entry = draft('Sell Stop Limit');
    const stopLimit = { ...entry, id: 'chart-trade-stop-limit-preview', color: '#000000', title: 'STOP LIMIT PRICE', dragKey: 'stopLimit' };
    const persisted = { ...draft('Buy Limit'), id: persistedId, dragKey: undefined };
    const duplicatePersisted = { ...persisted, id: persistedId + '-duplicate' };
    for (const lines of [[persisted, entry, stopLimit, duplicatePersisted], [entry, stopLimit, persisted, duplicatePersisted]]) {
      runtime.render(lines);
      const persistedBox = runtime.nodes[`box:${persisted.id}`];
      assert.ok(persistedBox, 'persisted level keeps its badge when a draft is listed first');
      assert.equal(runtime.nodes[`box:${duplicatePersisted.id}`], undefined, 'ordinary persisted price deduplication is retained');
      for (const line of [entry, stopLimit]) {
        const box = runtime.nodes[`box:${line.id}`];
        assert.ok(box, `${line.id} owns a badge even when a persisted level has the same price`);
        assert.equal(box.textContent, '100.00000');
        assert.equal(box.style.top, '91px');
        assert.equal(box.style.border, `1px solid ${line.color}`);
        assert.equal(box.style.visibility, 'visible');
        assert.ok(Number(box.style.zIndex) > Number(persistedBox.style.zIndex), 'persisted badge cannot paint over the active draft color');
      }
    }
  }
});

// Checks that dragging a pending draft shows the colored magnifier loupe while keeping the draft label and axis pill visible
test('pending drag magnifier follows the active entry or stop-limit while keeping their labels and values visible', () => {
  const runtime = createRuntime();
  const entry = draft('Sell Stop Limit');
  const stopLimit = { ...entry, id: 'chart-trade-stop-limit-preview', color: '#000000', title: 'STOP LIMIT PRICE', dragKey: 'stopLimit', price: 150 };
  const positionStop = { ...entry, id: 'sl-42', dragKey: 'position-stop:sl:42' };
  const magnifier = new Element();
  Object.assign(runtime.context, {
    _tradeLineMagnifierSourceCanvases: [{}], _tradeLineMagnifierChartRect: {}, _tradeLineMagnifierCanvas: {},
    ensureTradeLineMagnifier: () => magnifier,
    resolveTradeLineMagnifierGeometry: () => ({ size: 76, left: 8, top: 8, showLoupe: true }),
    drawTradeLineMagnifierChartContent: () => true,
    hideTradeLineMagnifier: () => { magnifier.style.display = 'none'; },
    lastChartBackgroundColor: '#FFFFFF',
  });

  for (const line of [entry, stopLimit]) {
    runtime.context.activeTradeLineDrag = { dragKey: line.dragKey, lastPrice: line.price, hasMoved: true, magnifierArmed: true };
    runtime.render([entry, stopLimit]);
    assert.equal(runtime.context.resolveActiveTradeLineMagnifierLine(), line);
    assert.equal(runtime.context.isActiveSltpDragLine(line), false, 'pending drag does not use protection-label suppression');
    runtime.context.renderTradeLineMagnifier();
    assert.equal(magnifier.style.display, 'block');
    assert.equal(magnifier.style.borderColor, line.color);
    assert.equal(runtime.nodes[`label:anchored:${line.id}`].style.visibility, 'visible');
    assert.equal(runtime.nodes[`box:${line.id}`].style.visibility, 'visible');
  }

  runtime.context.activeTradeLineDrag = { dragKey: positionStop.dragKey, lastPrice: positionStop.price };
  runtime.context._overlayPayload = { priceLines: [entry, stopLimit, positionStop] };
  assert.equal(runtime.context.resolveActiveTradeLineMagnifierLine(), positionStop);
  assert.equal(runtime.context.isActiveSltpDragLine(positionStop), true, 'position protection keeps existing suppression behavior');
  runtime.context.activeTradeLineDrag = null;
  runtime.context.renderTradeLineMagnifier();
  assert.equal(magnifier.style.display, 'none');
});

// Checks that interactive draft lines (entry, stop-limit, SL, TP) render crisp solid strokes and 10px hollow rings, while placed orders have no draft ring
test('interactive draft entry, stop-limit, SL and TP lines render solid strokes with 10px centered hollow rings while placed orders do not', () => {
  const runtime = createRuntime();
  const entry = draft('Buy Limit', 120);
  const stopLimit = {
    ...draft('Buy Stop Limit', 130),
    id: 'chart-trade-stop-limit-preview',
    color: '#000000',
    title: 'STOP LIMIT PRICE',
    dragKey: 'stopLimit',
  };
  const sl = {
    id: 'chart-trade-sl-preview',
    price: 80,
    color: '#EC7017',
    title: 'SL, -10.00 USD',
    labelSideText: 'SL',
    labelValueText: '-10.00 USD',
    dragKey: 'sl',
    lineStyle: 0,
    lineWidth: 1,
    labelPlacement: 'line',
  };
  const tp = {
    id: 'chart-trade-tp-preview',
    price: 160,
    color: '#36B34B',
    title: 'TP, +10.00 USD',
    labelSideText: 'TP',
    labelValueText: '+10.00 USD',
    dragKey: 'tp',
    lineStyle: 0,
    lineWidth: 1,
    labelPlacement: 'line',
  };
  const placedSl = {
    id: 'order-sl-42',
    price: 60,
    color: '#EC7017',
    title: 'SL 60.00000',
    lineStyle: 2,
    lineWidth: 1,
    labelPlacement: 'line',
  };

  runtime.render([entry, stopLimit, sl, tp, placedSl]);

  const draftIds = ['chart-trade-entry-preview', 'chart-trade-stop-limit-preview', 'chart-trade-sl-preview', 'chart-trade-tp-preview'];
  for (const id of draftIds) {
    const stroke = runtime.nodes[`line:${id}`];
    const ring = runtime.nodes[`line:pending-handle:${id}`];
    assert.ok(stroke, `${id} stroke must render`);
    assert.match(stroke.style.borderTop, /^1px solid /, `${id} interactive draft must render a solid stroke`);
    assert.ok(ring, `${id} interactive draft must render a centered 10px hollow ring`);
    assert.equal(ring.style.width, '10px');
    assert.equal(ring.style.height, '10px');
  }
  assert.equal(runtime.nodes['line:order-sl-42'].style.borderTop, '1px dashed #EC7017', 'placed SL stays dashed');
  assert.equal(runtime.nodes['line:pending-handle:order-sl-42'], undefined, 'placed SL never renders a draft ring');

  runtime.context.updateDraggedOverlayLinePreview('entry', 110);
  runtime.context.updateDraggedOverlayLinePreview('sl', 70);
  assert.equal(runtime.nodes['line:pending-handle:chart-trade-entry-preview'].style.top, '85.5px');
  assert.equal(runtime.nodes['line:pending-handle:chart-trade-sl-preview'].style.top, '125.5px');

  runtime.pan(25);
  assert.equal(runtime.nodes['line:pending-handle:chart-trade-entry-preview'].style.top, '110.5px');

  runtime.render([]);
  assert.equal(Object.keys(runtime.nodes).length, 0);
});
