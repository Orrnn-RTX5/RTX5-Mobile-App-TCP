import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import {
  assertSourceContains,
  assertSourceOmits,
  extractFunctionBody,
  readChartScreenSource,
} from '../support/chartSourceTestUtils';

const source = readChartScreenSource();

// MT5-parity contract: an open trade may be OUTSIDE the visible viewport, but
// it must never be removed from chart state because of that. Markers are
// clipped with visibility, recomputed from their real price on every render,
// and must survive stranded gesture flags.

test('trade markers reposition from their real price on every visible-range change', () => {
  const repositionBody = extractFunctionBody(source, 'repositionTradeOverlayDomNodes');

  assertSourceContains(
    repositionBody,
    /series\.priceToCoordinate\(ln\.price\)/,
    'reposition pass must derive marker y from the trade\'s REAL price every time',
  );

  assertSourceContains(
    repositionBody,
    /if \(!isOpenPosition\) \{[\s\S]*lineNode\.style\.top = Math\.round\(y\) \+ 'px'/,
    'non-position protection lines must remain at their raw price coordinate',
  );

  assertSourceContains(
    repositionBody,
    /anchoredLabelRecords\.sort\(function\(left, right\) \{[\s\S]*?left\.y - right\.y[\s\S]*?\}\)[\s\S]*resolveAnchoredOverlayLabelTops\(anchoredLabelRecords\)[\s\S]*record\.node\.style\.top = labelTop/,
    'reposition pass must rewrite trade labels through the shared vertical row layout',
  );

  assertSourceContains(
    repositionBody,
    /resolveAnchoredOverlayLabelLane\(_overlayLabelLayer, false\)[\s\S]*resolveAnchoredOverlayLabelLane\(_overlayLabelLayer, true\)[\s\S]*isStopLossOrTakeProfit = typeof isStopLossOrTakeProfitOverlayLine === 'function'[\s\S]*var isLeftAnchored = isOpenPosition \|\| isStopLossOrTakeProfit[\s\S]*applyAnchoredOverlayLabelLane\([\s\S]*isLeftAnchored \? openPositionLabelLane : anchoredLabelLane,[\s\S]*isLeftAnchored \? 'left' : 'center'/,
    'reposition pass must keep open-position and SL/TP labels in the left lane and other trade labels in their existing lane',
  );

  assertSourceContains(
    source,
    /function isStopLossOrTakeProfitOverlayLine\(line\) \{[\s\S]*order-sl-[\s\S]*chart-trade-sl-preview[\s\S]*chart-trade-tp-preview/,
    'SL/TP detection must cover persisted and preview protection line ids',
  );

  assertSourceContains(
    repositionBody,
    /var rowY = record\.y[\s\S]*record\.lineNode\.style\.top = rowY \+ 'px'[\s\S]*record\.boxNode\.style\.top = Math\.round\(rowY - OVERLAY_POSITION_BOX_HEIGHT \/ 2\) \+ 'px'/,
    'entry lines and price boxes must stay on the actual execution price',
  );

  assertSourceOmits(
    repositionBody,
    /removeChild|createElement|pruneOverlayDomNodes/,
    'reposition pass must be position-only — never create or delete marker nodes',
  );

  assertSourceContains(
    source,
    /subscribeVisibleLogicalRangeChange\(function\(range\) \{[\s\S]{0,900}scheduleTradeOverlayReposition\(\);/,
    'every visible-range change (pan, momentum, zoom, autoscroll, history load) must reschedule marker repositioning',
  );
});

test('trade markers keep tracking during gesture-deferred frames (pinch, right-scale drag, horizontal pan)', () => {
  const deferHorizontalBody = extractFunctionBody(source, 'deferHorizontalGestureDomWork');
  const deferVerticalBody = extractFunctionBody(source, 'deferVerticalGestureDomWork');

  assertSourceContains(
    deferHorizontalBody,
    /scheduleTradeOverlayReposition\(\)/,
    'horizontal gesture deferral must still keep marker positions glued to price',
  );

  assertSourceContains(
    deferVerticalBody,
    /scheduleTradeOverlayReposition\(\)/,
    'right-price-scale drag deferral must still keep marker positions glued to price',
  );

  assertSourceContains(
    source,
    /scheduleGestureRightPriceScaleFallbackRefresh\(\);[\s\S]{0,400}scheduleTradeOverlayReposition\(\);\s*return;/,
    'pinch/scale move frames must reposition trade markers instead of freezing them',
  );
});

test('off-viewport trades are clipped with visibility, never deleted from chart state', () => {
  const paneBoundsBody = extractFunctionBody(source, 'resolveTradeOverlayPaneBounds');
  const insidePaneBody = extractFunctionBody(source, 'isTradeOverlayYInsidePane');
  const repositionBody = extractFunctionBody(source, 'repositionTradeOverlayDomNodes');
  const anchoredLineBody = extractFunctionBody(source, 'renderAnchoredTradeLine');
  const refreshBody = extractFunctionBody(source, 'refreshOverlayDomLabels(payload)');

  assertSourceContains(
    paneBoundsBody,
    /return null/,
    'unavailable pane metrics must never hide markers (fail open)',
  );

  assertSourceContains(
    insidePaneBody,
    /if \(!bounds\) return true/,
    'missing pane bounds must render markers as visible',
  );

  assertSourceContains(
    repositionBody,
    /isTradeOverlayYInsidePane\(y, bounds\) \? 'visible' : 'hidden'/,
    'reposition pass must clip via visibility only',
  );

  assertSourceContains(
    anchoredLineBody,
    /var lineInsidePane = isTradeOverlayYInsidePane\(item\.y, resolveTradeOverlayPaneBounds\(\)\);[\s\S]*line\.style\.visibility = lineInsidePane/,
    'anchored trade line must clip via visibility at its true coordinate',
  );

  assertSourceContains(
    refreshBody,
    /paneVisible: isTradeOverlayYInsidePane\(y, tradeOverlayPaneBounds\)/,
    'full refresh must carry pane visibility per marker record',
  );

  assertSourceContains(
    refreshBody,
    /boxEl\.style\.visibility\s*=\s*isTradeOverlayYInsidePane\(box\.y, tradeOverlayPaneBounds\)/,
    'right-axis price box must gate on the RAW price coordinate, not the stacked offset',
  );

  assertSourceOmits(
    refreshBody,
    /if \(y < 0 \|\| y > [\s\S]{0,60}\) continue;/,
    'off-viewport markers must not be skipped out of the render (that deletes their DOM via prune)',
  );
});

test('trade overlay layer clips stacked rows at the pane/time-axis boundary', () => {
  const paneBoundsBody = extractFunctionBody(source, 'resolveTradeOverlayPaneBounds');
  const paneClipBody = extractFunctionBody(source, 'syncOverlayLabelLayerPaneClip');
  const ensureLayerBody = extractFunctionBody(source, 'ensureOverlayLabelLayer');

  assertSourceContains(
    paneBoundsBody,
    /var paneHeight = Math\.max\(0, Math\.round\(metrics\.paneHeight \|\| 0\)\)/,
    'trade overlay bounds must use the full pane height ending above the date/time scale',
  );

  assertSourceContains(
    paneBoundsBody,
    /return \{ top: 0, bottom: paneHeight \}/,
    'trade overlay bounds must end exactly at the pane/time-axis separator',
  );

  assertSourceOmits(
    paneBoundsBody,
    /metrics\.plotTop|metrics\.plotHeight/,
    'price-scale margins are inside the pane and must not define its clipping boundary',
  );

  assertSourceContains(
    paneClipBody,
    /var bounds = resolveTradeOverlayPaneBounds\(\)/,
    'overlay layer clipping must resolve the live pane boundary',
  );

  assertSourceContains(
    paneClipBody,
    /layer\.style\.bottom = 'auto'[\s\S]*layer\.style\.height = Math\.max\(0, Math\.round\(bounds\.bottom\)\) \+ 'px'[\s\S]*layer\.style\.overflow = 'hidden'/,
    'the shared overlay layer must physically clip stacked rows before the date/time scale',
  );

  assertSourceContains(
    ensureLayerBody,
    /if \(_overlayLabelLayer && _overlayLabelLayer\.parentNode === el\) \{[\s\S]*syncOverlayLabelLayerPaneClip\(_overlayLabelLayer\)[\s\S]*return _overlayLabelLayer/,
    'an existing overlay layer must refresh its pane clip after layout changes',
  );

  assertSourceContains(
    ensureLayerBody,
    /el\.appendChild\(_overlayLabelLayer\)[\s\S]*syncOverlayLabelLayerPaneClip\(_overlayLabelLayer\)/,
    'a newly created overlay layer must install the pane clip immediately',
  );

  assertSourceOmits(
    ensureLayerBody,
    /_overlayLabelLayer\.style\.bottom = '0'/,
    'the created overlay layer must not permanently span through the time axis',
  );
});

test('stranded gesture flags cannot permanently freeze or hide trade markers', () => {
  const resyncBody = extractFunctionBody(source, 'startOverlayResync');

  assertSourceContains(
    resyncBody,
    /overlayDeferralStranded/,
    'overlay resync must include the stranded-gesture watchdog',
  );

  assertSourceContains(
    resyncBody,
    /!lastPostedChartTouchActive/,
    'watchdog must only fire when no touch input is active',
  );

  assertSourceContains(
    resyncBody,
    /lastOverlayGestureDeferralActivityAt > OVERLAY_GESTURE_DEFERRAL_STALL_MS/,
    'watchdog must wait for deferral activity to stop (momentum frames stamp activity)',
  );

  assertSourceContains(
    resyncBody,
    /horizontalScrollMotionActive = false;[\s\S]{0,400}applyDeferredHorizontalOverlayPayload\(\);[\s\S]{0,200}applyDeferredVerticalOverlayPayload\(\);/,
    'watchdog must clear stranded flags and flush the deferred overlay payloads',
  );

  assertSourceContains(
    resyncBody,
    /refreshOverlayDomLabels\(_appliedOverlayPayload \|\| _overlayPayload\)/,
    'watchdog settle must rebuild marker DOM from the retained payload',
  );
});

test('history refresh preserves a user-owned vertical pan while an explicit context reset wins', () => {
  const updateBody = extractFunctionBody(source, 'updateChartData');

  assertSourceContains(
    updateBody,
    /var manualRangeBeforeUpdate = isManualVerticalPanRangeLocked\(\)[\s\S]*normalizePriceRange\(manualVerticalPanLockedRange\)[\s\S]*var shouldPreserveManualPriceScale =[\s\S]*!resetVisibleRange && isValidPriceRange\(manualRangeBeforeUpdate\)/,
    'update must capture the user-owned numeric range before setData',
  );

  assertSourceContains(
    updateBody,
    /Manual vertical ownership is scoped to the current symbol and[\s\S]*timeframe\. An explicit reset \(used for context replacement\) must[\s\S]*win over an old numeric window/,
    'manual price-scale ownership must stay context-scoped with an explicit reset winning over an old window',
  );

  assertSourceContains(
    updateBody,
    /!shouldPreserveManualPriceScale &&[\s\S]*\(previousRawSeriesData\.length === 0 \|\| didReplaceVisibleSeries\)/,
    'fresh-series autoscale must stay disabled while the user owns the range',
  );

  assertSourceContains(
    updateBody,
    /if \(shouldPreserveManualPriceScale\) \{[\s\S]{0,300}rememberManualVerticalPanRange\(manualRangeBeforeUpdate\);[\s\S]{0,200}applyManualVerticalPanLockedRange\(\);/,
    'replacement must restore and reassert the locked numeric range after overlays rebuild',
  );
});

test('vertical fling glides with unbounded reach and stays interruptible', () => {
  assertSourceContains(
    source,
    /var applyVerticalPanAt = function\(clientY\) \{[\s\S]{0,900}vertPanState\.velocityPxMs =/,
    'vertical pan moves must track fling velocity',
  );

  assertSourceContains(
    source,
    /var startVerticalPanGlide = function\([\s\S]{0,200}velocityPxMs,[\s\S]{0,200}pricePerPixel,[\s\S]{0,200}startRange[\s\S]{0,8000}renderVerticalPanRange\(state\.range\)/,
    'fling glide must keep shifting the price range through the shared vertical-pan renderer',
  );

  const renderVerticalPanRangeMatch = source.match(
    /var renderVerticalPanRange = function\(nextRange\) \{[\s\S]*?\n {8}\};/,
  );

  assert.ok(renderVerticalPanRangeMatch, 'renderVerticalPanRange must exist');
  assertSourceOmits(
    renderVerticalPanRangeMatch[0],
    /Math\.max\([^)]*candle|clamp/i,
    'vertical pan range must not be clamped to candle data — old trade prices must stay reachable',
  );

  assertSourceContains(
    source,
    /startVerticalPanGlide\(\s*flingVelocityPxMs,\s*flingPricePerPixel,\s*finalRange/,
    'finger-up with velocity must hand the pan to the kinetic glide',
  );

  const pointerDown = source.match(/var onPointerDown = function\(event\) \{([\s\S]*?)\n {8}\};/);
  assert.ok(pointerDown, 'chart pointer-down handler must exist');
  assertSourceContains(
    pointerDown[1],
    /stopVerticalPanGlide\(\);[\s\S]*postChartTouchState\(true\)/,
    'touching the chart must catch the glide',
  );

  assertSourceContains(
    extractFunctionBody(source, 'clearManualVerticalPanRange'),
    /stopVerticalPanGlideHook/,
    'manual-range clears (auto-scale toggle, series replacement) must stop the glide',
  );

  assertSourceContains(
    source,
    /if \(Math\.abs\(state\.v\) <= VERT_PAN_GLIDE_STOP_VELOCITY_PX_MS\) \{[\s\S]{0,600}applyManualVerticalPanLockedRange\(\);/,
    'glide settle must lock the final user-owned range',
  );
});

test('trade lines never stretch the candle autoscale to keep old entries visible', () => {
  const autoscaleBody = extractFunctionBody(source, 'buildOverlayAwareAutoscaleInfo');
  const nativeLineGateBody = extractFunctionBody(source, 'shouldCreateOverlayNativePriceLine');

  assertSourceOmits(
    autoscaleBody,
    /expandPriceRangeForTradeOverlays/,
    'autoscale must not be expanded just to include far-away trade entries',
  );

  assertSourceContains(
    nativeLineGateBody,
    /isTradeOverlayScaleLine\(line\)/,
    'trade entry lines must stay out of the native price-line autoscale path',
  );
});

// Regression test for right-axis open-position price box blinking on clustered trades:
// When multiple open positions round to the same integer boxTop with slightly different float y
// coordinates (e.g. 3650.19 and 3650.18 in a clustered stack), refreshOverlayDomLabels() and
// repositionTradeOverlayDomNodes() must elect the exact same visible box and keep _rtx5LastVis
// synchronized so the price badge never flashes off on reposition frames.
test('clustered open-position right-axis price boxes never blink between refresh and reposition passes', () => {
  class FakeElement {
    className = '';
    textContent = '';
    nodeName = 'DIV';
    nodeType = 1;
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    childNodes: FakeElement[] = [];
    parentNode: FakeElement | null = null;
    clientWidth = 380;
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
  const coordByPrice = new Map<number, number>([
    [3650.19, 100.0], // rounds to top=91 (higher price, higher ticket id)
    [3650.18, 100.3], // also rounds to top=91 (lower price, lower ticket id)
    [3649.41, 120.0], // separate lower cluster -> top=111 (20px below top=91 >= 18px)
  ]);

  const context: Record<string, any> = {
    document: { createElement: (tag: string) => new FakeElement(tag) },
    series: {
      priceToCoordinate: (price: number) => coordByPrice.get(price) ?? (200 - (price - 3646) * 25),
    },
    _overlayLabelLayer: layer,
    _overlayDomNodesByKey: Object.create(null),
    _overlayPriceLinesByDragKey: Object.create(null),
    _overlayPayload: { priceLines: [] },
    _appliedOverlayPayload: { priceLines: [] },
    activeTradeLineDrag: null,
    lastChartBackgroundColor: '#0E1014',
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_LABEL_LINE_GAP: 2,
    OVERLAY_LABEL_HEIGHT: 18,
    OVERLAY_LABEL_GAP: 4,
    OVERLAY_POSITION_BOX_HEIGHT: 18,
    OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX: 16,
    OVERLAY_OPEN_POSITION_STACK_STEP_PX: 18,
    OVERLAY_ANCHORED_LABEL_LEFT: 8,
    OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 164,
    OVERLAY_ANCHORED_LABEL_RIGHT_PADDING: 16,
    OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 56,
    OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0.12,
    resolvePrimaryPaneMetrics: () => ({ leftAxisWidth: 0, paneWidth: 320, paneHeight: 400 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 320, axisWidth: 60 }),
    resolvePositionBoxGap: () => 4,
    ensureOverlayLabelLayer: () => layer,
    renderFallbackRightPriceScaleLabels() {},
    renderTradeHistorySegmentDom() {},
    refreshMarketPriceScaleDom() {},
    renderMoveDirectionOverlayBadge() {},
    hasTradeHistoryArrowMarkers: () => false,
    isOpenPositionOverlayLine: (line: { id?: string }) =>
      Boolean(line && typeof line.id === 'string' && line.id.startsWith('open-')),
    applyOpenPositionLabelBadgeChrome: () => {},
    isChartCanvasDarkTheme: () => true,
    formatChartBrokerPrice: (price: number) => price.toFixed(2),
    postError: (_label: string, error: Error) => {
      throw error;
    },
  };

  const fnNames = [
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
    'resolveAnchoredOverlayLabelTops',
    'resolveAnchoredOverlayRowY',
    'parseOverlayOpenPositionSideAndLot',
    'parseOverlayOpenPositionPnl',
    'formatOverlayClusterLots',
    'formatOverlayClusterPnl',
    'buildSingleOpenPositionSideText',
    'resolveOpenPositionOverlapClusters',
    'applyOpenPositionBoxOverlapVisibility',
    'isStopLossOrTakeProfitOverlayLine',
    'resolveOverlayDomLineBorderStyle',
    'renderAnchoredTradeLine',
    'refreshOverlayDomLabels',
    'repositionTradeOverlayDomNodes',
  ];

  vm.createContext(context);
  for (const name of fnNames) {
    const lookupKey = name === 'refreshOverlayDomLabels' ? 'refreshOverlayDomLabels(payload)' : name;
    const body = extractFunctionBody(source, lookupKey);
    const start = source.indexOf(`function ${name}(`);
    const open = source.indexOf('{', start);
    vm.runInContext(source.slice(start, open + 1) + body + '}', context);
  }

  const makePayload = (tickPnl: string) => ({
    priceLines: [
      {
        id: 'open-100',
        price: 3650.18,
        color: '#EF5350',
        title: `SELL 0.01, ${tickPnl}`,
        labelPlacement: 'line',
        labelSideText: 'SELL 0.01',
        labelValueText: tickPnl,
        labelSideColor: '#EF5350',
        labelValueColor: '#EF5350',
        positionSide: 'sell',
        positionVolume: 0.01,
        positionProfitColor: '#2962FF',
        positionLossColor: '#EF5350',
      },
      {
        id: 'open-200',
        price: 3650.19,
        color: '#2962FF',
        title: 'BUY 0.10, -4.00 USD',
        labelPlacement: 'line',
        labelSideText: 'BUY 0.10',
        labelValueText: '-4.00 USD',
        labelSideColor: '#2962FF',
        labelValueColor: '#EF5350',
        positionSide: 'buy',
        positionVolume: 0.1,
        positionProfitColor: '#2962FF',
        positionLossColor: '#EF5350',
      },
      {
        id: 'open-300',
        price: 3649.41,
        color: '#EF5350',
        title: 'SELL 0.02, +2.98 USD',
        labelPlacement: 'line',
        labelSideText: 'SELL 0.02',
        labelValueText: '+2.98 USD',
        labelSideColor: '#EF5350',
        labelValueColor: '#2962FF',
        positionSide: 'sell',
        positionVolume: 0.02,
        positionProfitColor: '#2962FF',
        positionLossColor: '#EF5350',
      },
    ],
  });

  const nodes = context._overlayDomNodesByKey as Record<string, FakeElement & Record<string, any>>;

  for (const pnl of ['-0.54 USD', '-0.32 USD', '-0.01 USD', '-0.45 USD']) {
    const payload = makePayload(pnl);
    context._overlayPayload = payload;
    context._appliedOverlayPayload = payload;

    // 1) Full DOM refresh (reacts to P/L tick update)
    context.refreshOverlayDomLabels(payload);
    assert.equal(nodes['box:open-200'].style.visibility, 'visible', `refresh(${pnl}): 3650.19 box must stay visible`);
    assert.equal(nodes['box:open-100'].style.visibility, 'hidden', `refresh(${pnl}): occluded 3650.18 box must stay hidden`);
    assert.equal(nodes['box:open-300'].style.visibility, 'visible', `refresh(${pnl}): 3649.41 box must stay visible`);
    assert.equal(nodes['box:open-200']._rtx5LastVis, 'visible');
    assert.equal(nodes['box:open-100']._rtx5LastVis, 'hidden');
    assert.equal(nodes['box:open-300']._rtx5LastVis, 'visible');

    // 2) Frame-sync reposition (runs on LWC draw frame)
    context.repositionTradeOverlayDomNodes();
    assert.equal(nodes['box:open-200'].style.visibility, 'visible', `reposition(${pnl}): 3650.19 box must NOT disappear`);
    assert.equal(nodes['box:open-100'].style.visibility, 'hidden', `reposition(${pnl}): occluded 3650.18 box must stay hidden`);
    assert.equal(nodes['box:open-300'].style.visibility, 'visible', `reposition(${pnl}): 3649.41 box must stay visible`);
    assert.equal(nodes['box:open-200']._rtx5LastVis, 'visible');
    assert.equal(nodes['box:open-100']._rtx5LastVis, 'hidden');
    assert.equal(nodes['box:open-300']._rtx5LastVis, 'visible');

    // Clustered loss P/L color stays loss-colored (red) while side tag stays blue on reposition.
    assert.equal(nodes['label:anchored:open-200'].childNodes[0].style.color, '#2962FF');
    assert.equal(nodes['label:anchored:open-200'].childNodes[2].style.color, '#EF5350');
  }
});

// SL/TP labels must sit flush left like open BUY/SELL labels, in both the full
// refresh pass and the pan/zoom reposition pass, while other anchored labels
// (live-ask) keep the centred lane. This also covers SL/TP lines matched by
// drag key or side label text instead of by id. 420px chart, 360px pane: left lane is
// left:6px/width:348px, centred lane is left:50px/width:260px.
test('SL/TP labels render flush left like open positions in refresh and reposition, while live-ask stays centred', () => {
  class FakeElement {
    className = '';
    textContent = '';
    nodeName = 'DIV';
    nodeType = 1;
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    childNodes: FakeElement[] = [];
    parentNode: FakeElement | null = null;
    clientWidth = 420;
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
  const coordByPrice = new Map<number, number>([
    [1010, 100],
    [1000, 140],
    [1025, 60],
    [990, 180],
    [1040, 220],
    [980, 260],
    [1050, 300],
    [1060, 340],
    [995, 115],
    [1030, 75],
    [975, 275],
    [1045, 235],
    [985, 195],
    [1020, 85],
  ]);

  const context: Record<string, any> = {
    document: { createElement: (tag: string) => new FakeElement(tag) },
    series: {
      priceToCoordinate: (price: number) => coordByPrice.get(price) ?? 200,
    },
    _overlayLabelLayer: layer,
    _overlayDomNodesByKey: Object.create(null),
    _overlayPriceLinesByDragKey: Object.create(null),
    _overlayPayload: { priceLines: [] },
    _appliedOverlayPayload: { priceLines: [] },
    activeTradeLineDrag: null,
    lastChartBackgroundColor: '#0E1014',
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_LABEL_LINE_GAP: 2,
    OVERLAY_LABEL_HEIGHT: 18,
    OVERLAY_LABEL_GAP: 4,
    OVERLAY_POSITION_BOX_HEIGHT: 18,
    OVERLAY_ANCHORED_LABEL_LEFT: 6,
    OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 260,
    OVERLAY_ANCHORED_LABEL_RIGHT_PADDING: 16,
    OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 6,
    OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0,
    resolvePrimaryPaneMetrics: () => ({ chartWidth: 420, leftAxisWidth: 0, paneWidth: 360, paneHeight: 400 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 360, axisWidth: 60 }),
    resolvePositionBoxGap: () => 4,
    ensureOverlayLabelLayer: () => layer,
    renderFallbackRightPriceScaleLabels() {},
    renderTradeHistorySegmentDom() {},
    refreshMarketPriceScaleDom() {},
    renderMoveDirectionOverlayBadge() {},
    hasTradeHistoryArrowMarkers: () => false,
    isOpenPositionOverlayLine: (line: { id?: string }) =>
      Boolean(line && typeof line.id === 'string' && line.id.startsWith('open-')),
    resolveOpenPositionOverlapClusters: (items: any[]) =>
      items.map(() => ({ isCluster: false, occludedLabel: false, occludedLine: false, lineOpacity: '1' })),
    applyOpenPositionBoxOverlapVisibility: () => {},
    applyOpenPositionLabelBadgeChrome: () => {},
    isChartCanvasDarkTheme: () => true,
    formatChartBrokerPrice: (price: number) => price.toFixed(2),
    postError: (_label: string, error: Error) => {
      throw error;
    },
  };

  const fnNames = [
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
    'isStopLossOrTakeProfitOverlayLine',
    'applyPendingOrderDraftLabelLayout',
    'renderPendingOrderDraftAdornment',
    'resolveAnchoredOverlayLabelTops',
    'resolveAnchoredOverlayRowY',
    'parseOverlayOpenPositionSideAndLot',
    'parseOverlayOpenPositionPnl',
    'formatOverlayClusterLots',
    'formatOverlayClusterPnl',
    'resolveOverlayDomLineBorderStyle',
    'renderAnchoredTradeLine',
    'refreshOverlayDomLabels',
    'repositionTradeOverlayDomNodes',
  ];

  vm.createContext(context);
  for (const name of fnNames) {
    const lookupKey = name === 'refreshOverlayDomLabels' ? 'refreshOverlayDomLabels(payload)' : name;
    const body = extractFunctionBody(source, lookupKey);
    const start = source.indexOf(`function ${name}(`);
    const open = source.indexOf('{', start);
    vm.runInContext(source.slice(start, open + 1) + body + '}', context);
  }

  const slTpIds = [
    'sl-42',
    'tp-42',
    'order-sl-42',
    'order-tp-42',
    'chart-trade-sl-preview',
    'chart-trade-tp-preview',
  ];
  // SL/TP variants whose ids do not match the id prefixes above: they must
  // still sit flush left via their drag key or their side label text.
  const slTpDragKeyIds = [
    'protection-position-sl',
    'protection-position-tp',
    'protection-drag-sl',
    'protection-drag-tp',
  ];
  const slTpLabelSideIds = [
    'protection-label-sl',
    'protection-label-tp',
  ];
  const allSlTpLeftIds = [...slTpIds, ...slTpDragKeyIds, ...slTpLabelSideIds];
  const makeLine = (id: string, price: number, title: string, extra: Record<string, unknown> = {}) => ({
    id,
    price,
    color: '#2962FF',
    title,
    labelPlacement: 'line',
    ...extra,
  });
  const payload = {
    priceLines: [
      makeLine('open-42', 1010, 'BUY 0.01, +10.00 USD', {
        labelSideText: 'BUY 0.01',
        labelValueText: '+10.00 USD',
        labelSideColor: '#2962FF',
        labelValueColor: '#2962FF',
        positionSide: 'buy',
        positionVolume: 0.01,
      }),
      makeLine('sl-42', 1000, 'SL, - 33.00, 165 points'),
      makeLine('tp-42', 1025, 'TP, + 20.00, 100 points'),
      makeLine('order-sl-42', 990, 'SL, - 11.00, 55 points'),
      makeLine('order-tp-42', 1040, 'TP, + 22.00, 110 points'),
      makeLine('chart-trade-sl-preview', 980, 'SL, - 33.00, 165 points'),
      makeLine('chart-trade-tp-preview', 1050, 'TP, + 20.00, 100 points'),
      makeLine('protection-position-sl', 995, 'SL, - 33.00, 165 points', {
        dragKey: 'position-stop:sl:42',
      }),
      makeLine('protection-position-tp', 1030, 'TP, + 20.00, 100 points', {
        dragKey: 'position-stop:tp:42',
      }),
      makeLine('protection-drag-sl', 975, 'SL, - 33.00, 165 points', {
        dragKey: 'sl',
      }),
      makeLine('protection-drag-tp', 1045, 'TP, + 20.00, 100 points', {
        dragKey: 'tp',
      }),
      makeLine('protection-label-sl', 985, 'SL, - 33.00, 165 points', {
        labelSideText: 'SL',
      }),
      makeLine('protection-label-tp', 1020, 'TP, + 20.00, 100 points', {
        labelSideText: 'TP',
      }),
      makeLine('live-ask', 1060, 'Ask 1050.00'),
    ],
  };
  context._overlayPayload = payload;
  context._appliedOverlayPayload = payload;

  const nodes = context._overlayDomNodesByKey as Record<string, FakeElement & Record<string, any>>;
  const assertLeftLanes = (phase: string) => {
    const openLabel = nodes['label:anchored:open-42'];
    assert.ok(openLabel, `${phase}: open label must exist`);
    assert.equal(openLabel.style.left, '6px', `${phase}: open label must sit flush left`);
    assert.equal(openLabel.style.textAlign, 'left', `${phase}: open label must be left-aligned`);
    for (const id of allSlTpLeftIds) {
      const label = nodes[`label:anchored:${id}`];
      assert.ok(label, `${phase}: ${id} label must exist`);
      assert.equal(label.style.left, '6px', `${phase}: ${id} must sit flush left like open labels`);
      assert.equal(label.style.textAlign, 'left', `${phase}: ${id} must be left-aligned`);
      assert.equal(label.style.padding, '0 2px 0 3px', `${phase}: ${id} must match the open-label text start column`);
      assert.equal(label.style.boxSizing, 'border-box', `${phase}: ${id} padding must stay inside the lane width`);
    }
    const liveAsk = nodes['label:anchored:live-ask'];
    assert.ok(liveAsk, `${phase}: live-ask label must exist`);
    assert.equal(liveAsk.style.left, '50px', `${phase}: live-ask must keep the centred lane`);
    assert.equal(liveAsk.style.textAlign, 'center', `${phase}: live-ask must stay centred`);
  };

  context.refreshOverlayDomLabels(payload);
  assertLeftLanes('refresh');

  // Force the reposition pass to recompute every lane, then verify it alone
  // restores the same left/centred placement.
  for (const node of Object.values(nodes)) {
    if (node.style && ('left' in node.style || node._rtx5LastLaneKey)) {
      node.style.left = '999px';
      node.style.textAlign = 'center';
      node._rtx5LastLaneKey = '';
    }
  }
  context.repositionTradeOverlayDomNodes();
  assertLeftLanes('reposition');
});
