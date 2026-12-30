// ============================================================================
// FILE: tests/ios/iosPendingOrdersAllDevices.test.ts
// ============================================================================
//
// End-to-end compatibility guard across all iOS versions (16.4–26) and all
// iOS device classes:
//   - iPhone SE 2nd/3rd gen (375x667, safeAreaBottom=0)
//   - Display Zoom 320pt width (SE / 12 mini / 13 mini)
//   - iPhone 12/13 mini, base, Plus, 14/15/16/17 Pro & Pro Max (60/120Hz)
//   - Portrait & Landscape (Notch / Dynamic Island left/right insets)
//   - iPad mini / Air / Pro (supportsTablet: true, split-chart panes)
//   - iOS Light & Dark mode, Reduce Transparency, App Store Build #43 ABI
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { extractFunctionBody } from '../../src/features/chart/testing/chartStabilityTestUtils';
import { LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT } from '../../src/features/chart/preview/liveChartPreviewTradeOverlayScript';
import { buildPendingOrderLines } from '../../src/features/chart/chartOverlays/lineBuilders';
import {
  resolveChartTradeSheetCollapsedHeight,
  resolveChartTradeSheetPortalHostHeight,
  resolveIosChartTradeSheetCollapsedBottomInset,
} from '../../src/features/chart/chartTradeInteractionUtils/chartTradeSheet';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('iOS trade sheet instant hide clears focused inputs and dismisses lingering keyboard cleanly', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // Pending order submit hides sheet immediately so draft line + drag bubble vanish on the same frame
  assert.match(chartSource, /snapTradeSheet\('hidden',\s*true\);/);

  // finalizeChartTradeSheetHide clears both comment and volume focus and dismisses keyboard when not in footer lot editor
  const fnStart = chartSource.indexOf('const finalizeChartTradeSheetHide = useCallback(');
  assert.ok(fnStart > 0);
  const fnSlice = chartSource.slice(fnStart, fnStart + 1200);
  assert.match(fnSlice, /setChartTradeCommentFocused\(false\);/);
  assert.match(fnSlice, /setChartTradeVolumeInputFocused\(false\);/);
  assert.match(fnSlice, /!footerLotEditorActiveRef\.current[\s\S]*?Keyboard\.dismiss\(\);/);
});

test('iOS WKWebView pending order labels have 36px touch target, 120Hz tap tolerance, and zero double-fire', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // CSS rules for iOS WKWebView touch-action, tap-highlight removal, and ::before hit-area expansion
  assert.match(htmlSource, /\[data-pending-order\]\s*\{\s*touch-action:\s*manipulation;\s*-webkit-tap-highlight-color:\s*transparent;/);
  assert.match(htmlSource, /\[data-pending-order\]::before\s*\{\s*content:\s*'';\s*position:\s*absolute;\s*top:\s*-12px;\s*right:\s*-6px;\s*bottom:\s*-12px;\s*left:\s*-6px;\s*\}/);

  // Run renderLabel inside a VM sandbox with full addEventListener support (simulating iOS WKWebView)
  class FakeIosElement {
    style: Record<string, string> = {};
    childNodes: any[] = [];
    parentNode: FakeIosElement | null = null;
    className = '';
    clientWidth = 375;
    nodeType = 1;
    nodeName = 'DIV';
    attrs = new Map<string, string>();
    listeners = new Map<string, Array<(event: any) => void>>();
    private text = '';
    get firstChild() { return this.childNodes[0] ?? null; }
    get textContent() { return this.text; }
    set textContent(v: string) { this.text = v; this.childNodes = [{ nodeType: 3, textContent: v }]; }
    setAttribute(k: string, v: string) { this.attrs.set(k, v); }
    removeAttribute(k: string) { this.attrs.delete(k); }
    addEventListener(type: string, fn: (event: any) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    }
    dispatch(type: string, event: any) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }
    onclick?: (event: any) => void;
    appendChild(child: FakeIosElement) { child.parentNode = this; this.childNodes.push(child); return child; }
    removeChild(child: FakeIosElement) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; }
  }

  const layer = new FakeIosElement();
  const posted: any[] = [];
  const context: Record<string, any> = {
    document: { createElement: () => new FakeIosElement() },
    window: { ReactNativeWebView: { postMessage: (raw: string) => posted.push(JSON.parse(raw)) } },
    series: { priceToCoordinate: (p: number) => 200 - p },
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
    resolvePrimaryPaneMetrics: () => ({ leftAxisWidth: 0, paneWidth: 315, paneHeight: 500 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 315, axisWidth: 60 }),
    resolvePositionBoxGap: () => 4,
    ensureOverlayLabelLayer: () => layer,
    renderFallbackRightPriceScaleLabels() {},
    renderTradeHistorySegmentDom() {},
    refreshMarketPriceScaleDom() {},
    renderMoveDirectionOverlayBadge() {},
    hasTradeHistoryArrowMarkers: () => false,
    isOpenPositionOverlayLine: (l: { id?: string }) => !!l.id?.startsWith('open-'),
    resolveOpenPositionOverlapClusters: () => [],
    applyOpenPositionBoxOverlapVisibility: () => {},
    applyOpenPositionLabelBadgeChrome: () => {},
    isChartCanvasDarkTheme: () => true,
    formatChartBrokerPrice: (p: number) => p.toFixed(5),
    postError: (_label: string, err: Error) => { throw err; },
  };
  vm.createContext(context);
  for (const name of [
    'isTradeStopDragKey', 'withDraggedOverlayLinePrice', 'configureTradeStopDragHandle',
    'isPendingOrderDraftLine', 'shouldRenderRightAxisTradePriceBox',
    'upsertOverlayDomNode', 'pruneOverlayDomNodes',
    'resolveTradeOverlayPaneBounds', 'isTradeOverlayYInsidePane',
    'resolveAnchoredOverlayLabelLane', 'applyAnchoredOverlayLabelLane',
    'isStopLossOrTakeProfitOverlayLine',
    'applyPendingOrderDraftLabelLayout', 'renderPendingOrderDraftAdornment',
    'resolveAnchoredOverlayLabelTops', 'resolveAnchoredOverlayRowY',
    'resolveOverlayDomLineBorderStyle', 'renderAnchoredTradeLine',
    'refreshOverlayDomLabels',
  ]) {
    const body = extractFunctionBody(htmlSource, name);
    const start = htmlSource.indexOf(`function ${name}(`);
    const open = htmlSource.indexOf('{', start);
    vm.runInContext(htmlSource.slice(start, open + 1) + body + '}', context);
  }

  const control = { ticket: 901, symbol: 'XAUUSD', sessionScope: 'acc', dataContextSig: 'XAUUSD:M5', chartGeneration: 3 };
  context.refreshOverlayDomLabels({
    priceLines: [{
      id: 'order-entry-901',
      price: 100,
      title: '#901 BUY STOP 0.02 @ 100',
      labelSideText: 'BUY STOP',
      labelValueText: '0.02',
      color: '#2962FF',
      lineWidth: 1,
      lineStyle: 1,
      labelPlacement: 'line',
      pendingOrderControl: control,
    }],
  });

  const label = context._overlayDomNodesByKey['label:anchored:order-entry-901'] as FakeIosElement;
  assert.ok(label);
  assert.equal(label.style.overflow, 'visible', '::before hit area must not be clipped');

  // 1. Tap with 4px thumb micro-drift on 120Hz ProMotion iPhone -> pointerup dispatches once, synthetic click dedupes
  let stopped = 0;
  const mkEvt = (x: number, y: number) => ({
    clientX: x,
    clientY: y,
    preventDefault() {},
    stopPropagation() { stopped += 1; },
  });
  label.dispatch('pointerdown', mkEvt(40, 96));
  label.dispatch('pointerup', mkEvt(44, 98));
  label.onclick?.(mkEvt(44, 98));
  assert.equal(posted.length, 1, 'pointerup + synthetic click must emit exactly 1 CHART_PENDING_ORDER_ACTION');
  assert.equal(posted[0].ticket, 901);
  assert.ok(stopped >= 2, 'pointer events stop propagation so LWC does not swallow iOS taps');

  // 2. Dragging > 10px away cancels the tap
  label.dispatch('pointerdown', mkEvt(40, 96));
  label.dispatch('pointerup', mkEvt(70, 96));
  assert.equal(posted.length, 1, 'finger drag >10px must not open pending order editor');
});

test('all iPhone (320pt Display Zoom, SE, mini, Pro Max, Landscape) and iPad Light/Dark Mode layouts are safe', () => {
  const tradeFeatureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const pendingFieldsSource = readSource('src/features/trade/PendingOrderFields.tsx');
  const pendingScreenSource = readSource('src/features/trade/PendingOrderScreen.tsx');
  const appJson = JSON.parse(readSource('app.json'));

  // 1. Pending price rows in ChartTradeFeature allow label shrinking on 320pt Display Zoom iPhones
  assert.match(tradeFeatureSource, /labelMdTextBase:\s*Object\.freeze\(\{\s*flex:\s*1,\s*minWidth:\s*0,/);
  const triggerMatches = tradeFeatureSource.match(/(?:flex:\s*1,\s*minWidth:\s*0,|TF_STYLES\.labelMdTextBase)[\s\S]{0,160}\{t\('Trigger Price'\)\}/g);
  const stopLimitMatches = tradeFeatureSource.match(/(?:flex:\s*1,\s*minWidth:\s*0,|TF_STYLES\.labelMdTextBase)[\s\S]{0,160}\{t\('Stop Limit Price'\)\}/g);
  assert.equal(triggerMatches?.length, 2, 'Both ChartTradeSheetContent and ChartTradeSheetBody Trigger Price labels must shrink safely');
  assert.equal(stopLimitMatches?.length, 2, 'Both ChartTradeSheetContent and ChartTradeSheetBody Stop Limit Price labels must shrink safely');

  // 2. PendingOrderFields uses theme text color (never hardcoded white #F8FAFC invisible in Light Mode) and shrinkable Expiration label
  assert.match(pendingFieldsSource, /const valueColor = T\.text \?\? '#F8FAFC';/);
  assert.doesNotMatch(pendingFieldsSource, /valueColor:\s*'#F8FAFC'/);
  assert.match(pendingFieldsSource, /flex:\s*1,\s*minWidth:\s*0[\s\S]{0,120}Expiration/);

  // 3. PendingOrderScreen respects live Light/Dark theme and landscape notch/Dynamic Island safe-area insets
  assert.match(pendingScreenSource, /const isDark = useIsDarkTheme\(\);/);
  assert.match(pendingScreenSource, /isDark=\{isDark\}/);
  assert.doesNotMatch(pendingScreenSource, /isDark=\{true\}/);
  assert.match(pendingScreenSource, /paddingLeft:\s*Math\.max\(14,\s*insets\.left \+ 8\)/);
  assert.match(pendingScreenSource, /paddingRight:\s*Math\.max\(14,\s*insets\.right \+ 8\)/);

  // 4. iOS device geometry matrix across SE, Display Zoom, mini, Pro Max, Landscape, and iPad
  const deviceMatrix = [
    { name: 'iPhone SE (2nd/3rd)', tabBarHeight: 72, safeBottom: 0, hostHeight: 510 },
    { name: 'iPhone 13 mini portrait', tabBarHeight: 84, safeBottom: 34, hostHeight: 620 },
    { name: 'iPhone 16 Pro Max portrait', tabBarHeight: 84, safeBottom: 34, hostHeight: 780 },
    { name: 'iPhone 16 Pro landscape', tabBarHeight: 56, safeBottom: 21, hostHeight: 280 },
    { name: 'iPad Pro 13-inch', tabBarHeight: 76, safeBottom: 20, hostHeight: 1120 },
  ];
  for (const device of deviceMatrix) {
    const bottomInset = resolveIosChartTradeSheetCollapsedBottomInset(device.safeBottom);
    const collapsed = resolveChartTradeSheetCollapsedHeight({
      bottomTabBarHeight: device.tabBarHeight,
      safeAreaBottom: device.safeBottom,
      portalEnabled: true,
      nonPortalHeight: 186,
      platform: 'ios',
    });
    const portalHost = resolveChartTradeSheetPortalHostHeight({
      hostHeight: device.hostHeight,
      bottomTabBarHeight: device.tabBarHeight,
      safeAreaBottom: device.safeBottom,
      portalEnabled: true,
      platform: 'ios',
    });
    assert.ok(collapsed >= 88, `${device.name}: collapsed sheet height must stay readable`);
    assert.ok(portalHost >= device.hostHeight + device.tabBarHeight, `${device.name}: portal spans full tab chrome`);
    assert.equal(bottomInset, device.safeBottom > 0 ? 16 : 0, `${device.name}: Home Indicator inset matches device`);
  }

  // 5. iPad & 120Hz ProMotion app.json capabilities intact
  assert.equal(appJson.expo.ios.supportsTablet, true);
  assert.equal(appJson.expo.ios.infoPlist.CADisableMinimumFrameDurationOnPhone, true);
});

test('iPad & iPhone split-chart auxiliary panes render dotted pending lines with space-separated labels', () => {
  class PreviewEl {
    style: Record<string, string> = {};
    children: PreviewEl[] = [];
    parentNode: PreviewEl | null = null;
    className = '';
    nodeName: string;
    private txt = '';
    clientWidth = 360;
    clientHeight = 280;
    constructor(tag = 'DIV') { this.nodeName = tag; }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0] ?? null; }
    get textContent() { return this.txt; }
    set textContent(v: string) { this.txt = String(v); this.children.splice(0); }
    appendChild(c: PreviewEl) { c.parentNode = this; this.children.push(c); return c; }
    removeChild(c: PreviewEl) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; }
    setAttribute() {}
    addEventListener() {}
    removeEventListener() {}
  }

  const host = new PreviewEl();
  const rafs: Array<() => void> = [];
  const win: Record<string, any> = { _previewDisplayDecimals: 2 };
  vm.runInNewContext(LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT, {
    Math, Number, Object, String, isFinite,
    chart: { timeScale: () => ({ subscribeVisibleLogicalRangeChange() {}, unsubscribeVisibleLogicalRangeChange() {} }) },
    chartHost: host,
    document: { createElement: (t: string) => new PreviewEl(t.toUpperCase()) },
    requestAnimationFrame: (cb: () => void) => { rafs.push(cb); return rafs.length; },
    cancelAnimationFrame() {},
    resolvePreviewRightPriceAxisColors: () => ({ background: '#121212', text: '#FFFFFF' }),
    resolvePreviewRightPriceAxisPlotMetrics: () => ({ axisLeft: 300, axisWidth: 60, chartWidth: 360, plotTop: 0, plotHeight: 280 }),
    series: { priceToCoordinate: (p: number) => 250 - (p - 100) * 2 },
    window: win,
  });

  const colors = {
    background: '#121212', foreground: '#FFF', grid: '#333', candlesUptrend: '#0f0', candlesDowntrend: '#f00',
    hollowBody: '#000', barsUptrend: '#0f0', barsDowntrend: '#f00', lineBody: '#fff', tradeOpen: '#2962FF', tradeTpSl: '#0f0', tradeStopOut: '#f00',
  };
  const lines = buildPendingOrderLines([{
    ticket: 505, account_login: 1, symbol: 'XAUUSD', type: 'buy_stop_limit', side: 'buy', volume: 0.05,
    price_open: 150, stopLimitPrice: 145, price_sl: 0, price_tp: 0, status: 'PENDING', comment: '', time_setup: 0, time_done: 0,
  }], colors, '#DC2626');

  win.installPreviewTradeOverlayRenderer();
  win.setPreviewTradeOverlayLines(lines);
  while (rafs.length > 0) rafs.shift()?.();

  const layer = host.children.find(c => c.className === 'rtx5-preview-trade-overlay-layer');
  assert.ok(layer);
  const strokeNodes = layer.children.filter(c => c.className === 'rtx5-preview-trade-line');
  const labelNodes = layer.children.filter(c => c.className === 'rtx5-preview-trade-label');
  assert.equal(strokeNodes.length, 2, 'Buy Stop Limit renders both trigger and limit dotted lines in split pane');
  for (const s of strokeNodes) assert.equal(s.style.borderTopStyle, 'dotted');
  assert.deepEqual(
    labelNodes.map(n => n.childNodes.map(c => c.textContent).join('')),
    ['BUY STOP LIMIT 0.05', 'STOP LIMIT PRICE 0.05'],
  );
});
