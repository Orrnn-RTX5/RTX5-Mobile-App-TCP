// ============================================================================
// FILE: src/features/chart/chartOverlapAndAutoScale.test.ts
// ============================================================================
//
// Verifies:
//   1. Dense overlapping open trades on the chart collapse into clean, crisp
//      clusters using the ACTUAL compiled `CH_HTML` WebView string (not raw
//      template-literal TS source!), preserving exact traded lot sizes
//      (standard + micro-lots, never 0 / 0.00), live combined P/L, a single
//      dashed line per cluster, and non-overlapping right-axis boxes, and
//      automatically unclustering when zoomed apart.
//   2. `buildChartOverlayPayload` attaches structured `positionSide` and
//      `positionVolume` onto every open-position price line and preserves
//      exact traded lots in `labelSideText`.
//   3. `mapPositionToItem` resolves traded lot sizes across all broker aliases
//      and never wipes an active open trade's lot size to 0 on sparse updates.
//   4. Auto-scale starts OFF on first app open across user preferences,
//      WebView initialization/recovery, and Web chart config, and explicitly
//      disables Lightweight Charts auto-scale when toggled OFF.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

import { CH_HTML } from './rendering/ChartWebViewHtml';
import { buildChartOverlayPayload } from './chartOverlays/buildPayload';
import { DEFAULT_CHART_SHOW_ON_CHART } from './chartShowOnChart';
import { mapPositionToItem } from '../../state/positionsMapper';
import { isTerminalPositionUpdate } from '../../state/positionsState.helpers';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function extractSlice(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

test('compiled CH_HTML clusters overlapping live trades with exact traded lot sizes (never 0) and live P/L', () => {
  // Evaluate the ACTUAL compiled `CH_HTML` string that runs inside the WebView.
  // Reading raw TS source would hide template-literal backslash stripping bugs
  // (e.g. `\s` becoming `s`, which previously caused clustered lots to show 0.00).
  const helperBlock = extractSlice(
    CH_HTML,
    'var OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX =',
    'function renderAnchoredTradeLine(',
  );

  // Guard directly against stripped regex escapes in the compiled WebView script.
  assert.match(helperBlock, /\/\^\(BUY\|SELL\)\\s\+\(\[0-9\]\+\(\?:\\\.\[0-9\]\+\)\?\)\/i/);
  assert.match(helperBlock, /\/\^\(\[\+-\]\?\\d\+\(\?:\\\.\\d\+\)\?\)\(\?:\\s\+\(\[A-Za-z\]\{2,6\}\)\)\?\$\//);

  const sandbox: Record<string, unknown> = {
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_POSITION_BOX_HEIGHT: 16,
    _overlayPayload: { priceLines: [] as Array<Record<string, unknown>> },
    _appliedOverlayPayload: null,
    isOpenPositionOverlayLine: (line: { id?: string } | null) =>
      Boolean(line && typeof line.id === 'string' && line.id.startsWith('open-')),
  };

  runInNewContext(helperBlock, sandbox);

  const resolveClusters = sandbox.resolveOpenPositionOverlapClusters as (
    items: Array<Record<string, unknown>>,
    tops: number[],
  ) => Array<Record<string, unknown> | undefined>;
  const computeLiveValue = sandbox.computeClusterLiveValueText as (
    memberIds: string[],
    currency: string,
  ) => string | null;
  const applyBoxOverlap = sandbox.applyOpenPositionBoxOverlapVisibility as (
    boxes: Array<Record<string, unknown>>,
  ) => void;
  const parseSideAndLot = sandbox.parseOverlayOpenPositionSideAndLot as (
    sideText: string,
    explicitSide?: string,
    explicitVolume?: number | null,
  ) => { side: string; lots: number };

  // Direct string-only parsing (no explicit positionVolume) must still parse exact lots.
  assert.deepEqual({ ...parseSideAndLot('BUY 0.05') }, { side: 'BUY', lots: 0.05 });
  assert.deepEqual({ ...parseSideAndLot('SELL 1.50') }, { side: 'SELL', lots: 1.5 });
  assert.deepEqual({ ...parseSideAndLot('BUY 0.0001') }, { side: 'BUY', lots: 0.0001 });
  // Structured side & volume take priority when present.
  assert.deepEqual({ ...parseSideAndLot('BUY —', 'buy', 0.25) }, { side: 'BUY', lots: 0.25 });

  // 1. 25 overlapping BUY 0.01 trades parsed via `labelSideText` alone -> BUY 0.25 (×25), never 0.00.
  const crowdedItems = Array.from({ length: 25 }, (_, i) => ({
    id: `open-${1000 + i}`,
    paneVisible: true,
    y: 200 + (i % 5) * 1.2,
    labelSideText: 'BUY 0.01',
    labelValueText: '+1.25 USD',
  }));
  const crowdedTops = crowdedItems.map((item) => Math.round(item.y - 16));

  const clusters = resolveClusters(crowdedItems, crowdedTops);
  assert.equal(clusters[0]?.isCluster, true);
  assert.equal(clusters[0]?.occludedLabel, false);
  assert.equal(clusters[0]?.occludedLine, false);
  assert.equal(clusters[0]?.clusterSideText, 'BUY 0.25 (×25)');
  assert.equal(clusters[0]?.clusterValueText, '+31.25 USD');
  assert.equal((clusters[0]?.memberIds as string[]).length, 25);

  // All 24 non-leader overlapping labels are cleanly hidden to prevent text smearing.
  for (let i = 1; i < crowdedItems.length; i += 1) {
    assert.equal(clusters[i]?.occludedLabel, true, `member ${i} label must be hidden`);
  }

  // A cluster draws ONE dashed line (the leader's). Every other member hides its
  // line too, so no faded "shadow" lines show under the (×N) label.
  for (let i = 1; i < crowdedItems.length; i += 1) {
    assert.equal(clusters[i]?.occludedLine, true, `member ${i} line must be hidden`);
  }
  const spreadItems = [
    { id: 'open-5001', paneVisible: true, y: 400, labelSideText: 'BUY 0.01', labelValueText: '+1.00 USD' },
    { id: 'open-5002', paneVisible: true, y: 406, labelSideText: 'BUY 0.01', labelValueText: '+1.00 USD' },
    { id: 'open-5003', paneVisible: true, y: 412, labelSideText: 'BUY 0.01', labelValueText: '+1.00 USD' },
  ];
  const spreadClusters = resolveClusters(spreadItems, spreadItems.map((item) => Math.round(item.y - 16)));
  assert.equal(spreadClusters[0]?.clusterSideText, 'BUY 0.03 (×3)');
  assert.equal(spreadClusters[0]?.occludedLine, false);
  assert.equal(spreadClusters[1]?.occludedLine, true, 'member 6px below the leader must not draw a shadow line');
  assert.equal(spreadClusters[2]?.occludedLine, true, 'member 12px below the leader must not draw a shadow line');

  // 2. Overlapping SELL 0.50 trades + micro-lot BUY 0.0001 trades preserve exact traded lots.
  const sellItems = [
    { id: 'open-2001', paneVisible: true, y: 150, labelSideText: 'SELL 0.50', positionSide: 'sell', positionVolume: 0.5, labelValueText: '−12.50 USD' },
    { id: 'open-2002', paneVisible: true, y: 152, labelSideText: 'SELL 0.50', positionSide: 'sell', positionVolume: 0.5, labelValueText: '+2.50 USD' },
    { id: 'open-2003', paneVisible: true, y: 154, labelSideText: 'SELL 0.50', positionSide: 'sell', positionVolume: 0.5, labelValueText: '-5.00 USD' },
  ];
  const sellClusters = resolveClusters(sellItems, sellItems.map((item) => Math.round(item.y - 16)));
  assert.equal(sellClusters[0]?.clusterSideText, 'SELL 1.50 (×3)');
  assert.equal(sellClusters[0]?.clusterValueText, '-15.00 USD');

  const microItems = [
    { id: 'open-3001', paneVisible: true, y: 300, labelSideText: 'BUY 0.0001', positionSide: 'buy', positionVolume: 0.0001, labelValueText: '+0.10 USD' },
    { id: 'open-3002', paneVisible: true, y: 302, labelSideText: 'BUY 0.0001', positionSide: 'buy', positionVolume: 0.0001, labelValueText: '+0.20 USD' },
    { id: 'open-3003', paneVisible: true, y: 304, labelSideText: 'BUY 0.0001', positionSide: 'buy', positionVolume: 0.0001, labelValueText: '+0.30 USD' },
  ];
  const microClusters = resolveClusters(microItems, microItems.map((item) => Math.round(item.y - 16)));
  assert.equal(microClusters[0]?.clusterSideText, 'BUY 0.0003 (×3)');
  assert.equal(microClusters[0]?.clusterValueText, '+0.60 USD');

  // 2b. Mixed overlapping BUY + SELL trades at the same price stay in separate
  //     side buckets with non-overlapping vertical label tops (`resolvedTop`),
  //     keeping each side + lot clearly visible and NEVER displaying "TRADES".
  const mixedItems = Array.from({ length: 10 }, (_, i) => ({
    id: `open-${4000 + i}`,
    paneVisible: true,
    y: 250 + (i % 4) * 1.1,
    labelSideText: i % 2 === 0 ? 'BUY 0.01' : 'SELL 0.01',
    positionSide: i % 2 === 0 ? 'buy' : 'sell',
    positionVolume: 0.01,
    labelValueText: i % 2 === 0 ? '+2.00 USD' : '-1.00 USD',
  }));
  const mixedClusters = resolveClusters(mixedItems, mixedItems.map((item) => Math.round(item.y - 16)));
  assert.equal(mixedClusters[0]?.isCluster, true);
  assert.equal(mixedClusters[0]?.clusterSideText, 'BUY 0.05 (×5)');
  assert.equal(mixedClusters[0]?.clusterValueText, '+10.00 USD');
  assert.equal(mixedClusters[1]?.isCluster, true);
  assert.equal(mixedClusters[1]?.clusterSideText, 'SELL 0.05 (×5)');
  assert.equal(mixedClusters[1]?.clusterValueText, '-5.00 USD');
  assert.ok(
    Math.abs(Number(mixedClusters[1]?.resolvedTop) - Number(mixedClusters[0]?.resolvedTop)) >= 18,
    'BUY and SELL clusters at the same price must receive non-overlapping vertical label tops',
  );
  assert.doesNotMatch(String(mixedClusters[0]?.clusterSideText ?? ''), /TRADES/i);
  assert.doesNotMatch(CH_HTML, /TRADES\s*'\s*\+\s*lotLabel/);

  // 2c. 50 overlapping same-lot BUY 0.01 trades + 1 different-lot BUY 0.50 trade at
  //     the exact same price: the 50 same-lot trades cluster cleanly as BUY 0.50 (×50),
  //     while the different-lot BUY 0.50 stays separate with a non-overlapping label top.
  const hugeSameAndDiffLots = [
    ...Array.from({ length: 50 }, (_, i) => ({
      id: `open-${6000 + i}`,
      paneVisible: true,
      y: 220,
      labelSideText: 'BUY 0.01',
      positionSide: 'buy',
      positionVolume: 0.01,
      labelValueText: '+1.00 USD',
    })),
    {
      id: 'open-6999',
      paneVisible: true,
      y: 220,
      labelSideText: 'BUY 0.50',
      positionSide: 'buy',
      positionVolume: 0.5,
      labelValueText: '+50.00 USD',
    },
  ];
  const hugeClusters = resolveClusters(
    hugeSameAndDiffLots,
    hugeSameAndDiffLots.map((item) => Math.round(item.y - 16)),
  );
  assert.equal(hugeClusters[0]?.isCluster, true);
  assert.equal(hugeClusters[0]?.clusterSideText, 'BUY 0.50 (×50)');
  assert.equal(hugeClusters[0]?.clusterValueText, '+50.00 USD');
  assert.equal(hugeClusters[0]?.occludedLabel, false);
  for (let i = 1; i < 50; i += 1) {
    assert.equal(hugeClusters[i]?.occludedLabel, true, `same-lot member ${i} must collapse into cluster`);
    assert.equal(hugeClusters[i]?.occludedLine, true, `same-lot member ${i} must hide duplicate line`);
  }
  assert.equal(hugeClusters[50]?.isCluster, false, 'different lot size must NOT merge into 0.01 cluster');
  assert.equal(hugeClusters[50]?.occludedLabel, false, 'different lot size label must stay visible');
  assert.equal(hugeClusters[50]?.resolvedSideText, 'BUY 0.50');
  assert.ok(
    Number(hugeClusters[50]?.resolvedTop) - Number(hugeClusters[0]?.resolvedTop) >= 18,
    'different lot size label must stack cleanly without overlapping the same-lot cluster label',
  );

  // 3. Live tick P/L update updates the clustered leader sum dynamically (including commas & Unicode minus).
  sandbox._overlayPayload = {
    priceLines: [
      { id: 'open-1000', labelValueText: '+1,250.50 USD' },
      { id: 'open-1001', labelValueText: '−250.50 USD' },
    ],
  };
  assert.equal(
    computeLiveValue(['open-1000', 'open-1001'], 'USD'),
    '+1000.00 USD',
  );

  // 4. Zooming in (separating trades by 24px each) automatically unclusters every trade!
  const zoomedItems = crowdedItems.slice(0, 4).map((item, idx) => ({
    ...item,
    y: 100 + idx * 24,
  }));
  const zoomedTops = zoomedItems.map((item) => Math.round(item.y - 16));
  const zoomedClusters = resolveClusters(zoomedItems, zoomedTops);
  for (let i = 0; i < zoomedItems.length; i += 1) {
    assert.equal(zoomedClusters[i]?.isCluster, false);
    assert.equal(zoomedClusters[i]?.occludedLabel, false);
    assert.equal(zoomedClusters[i]?.occludedLine, false);
  }

  // 5. Overlapping right-axis open-position boxes occlude tight duplicates (<16px) and keep spaced boxes visible.
  const boxes: Array<Record<string, unknown>> = [
    { id: 'open-1', top: 100, paneVisible: true },
    { id: 'open-2', top: 103, paneVisible: true },
    { id: 'open-3', top: 108, paneVisible: true },
    { id: 'open-4', top: 124, paneVisible: true },
  ];
  applyBoxOverlap(boxes);
  assert.equal(boxes[0].occludedByOverlap, false);
  assert.equal(boxes[1].occludedByOverlap, true);
  assert.equal(boxes[2].occludedByOverlap, true);
  assert.equal(boxes[3].occludedByOverlap, false);
});

test('buildChartOverlayPayload attaches exact positionSide and positionVolume onto open-position lines', () => {
  const payload = buildChartOverlayPayload({
    chartSymbol: 'BTCUSD',
    candles: [{ time: 1_700_000_000, open: 65000, high: 65500, low: 64900, close: 65200 }],
    positions: [
      {
        id: '9001',
        symbol: 'BTCUSD',
        side: 'buy',
        volume: 0.05,
        openPrice: 65000,
        currentPrice: 65200,
        pnl: 10,
        swap: 0,
        openTime: '2026-01-01T00:00:00.000Z',
        sl: 0,
        tp: 0,
      },
      {
        id: '9002',
        symbol: 'BTCUSD',
        side: 'sell',
        volume: 0.0001,
        openPrice: 65100,
        currentPrice: 65200,
        pnl: -0.01,
        swap: 0,
        openTime: '2026-01-01T00:01:00.000Z',
        sl: 0,
        tp: 0,
      },
    ],
    colors: {
      background: '#0B1220',
      foreground: '#E2E8F0',
      grid: '#1E293B',
      upCandle: '#10B981',
      downCandle: '#EF4444',
      upWick: '#10B981',
      downWick: '#EF4444',
      lineChart: '#3B82F6',
      areaTop: '#3B82F6',
      areaBottom: '#3B82F6',
      bidLine: '#2563EB',
      askLine: '#EF4444',
      tradeBuy: '#2563EB',
      tradeSell: '#EF4444',
      tradeTpSl: '#4597FF',
    } as any,
    sellColor: '#EF4444',
    liveBid: 65200,
    liveAsk: 65205,
    accountCurrency: 'USD',
    showOnChart: DEFAULT_CHART_SHOW_ON_CHART,
  });

  const buyLine = payload.priceLines.find((line) => line.id === 'open-9001');
  const sellLine = payload.priceLines.find((line) => line.id === 'open-9002');
  assert.equal(buyLine?.positionSide, 'buy');
  assert.equal(buyLine?.positionVolume, 0.05);
  assert.equal(buyLine?.labelSideText, 'BUY 0.05');

  assert.equal(sellLine?.positionSide, 'sell');
  assert.equal(sellLine?.positionVolume, 0.0001);
  assert.equal(sellLine?.labelSideText, 'SELL 0.0001');
});

test('positionsMapper resolves traded lot size across broker aliases and preserves existing volume on sparse updates', () => {
  // Aliases (`volume_lots`, `opened_volume`, `volume_current`, `lots`) never fall back to 0.
  assert.equal(
    mapPositionToItem({ ticket: 501, symbol: 'XAUUSD', side: 'buy', volume_lots: 0.07, price_open: 2700 }).volume,
    0.07,
  );
  assert.equal(
    mapPositionToItem({ ticket: 502, symbol: 'XAUUSD', side: 'sell', opened_volume: 0.15, price_open: 2700 }).volume,
    0.15,
  );
  assert.equal(
    mapPositionToItem({ ticket: 503, symbol: 'XAUUSD', side: 'buy', volume: 0, volume_current: 0.25, price_open: 2700 }).volume,
    0.25,
  );
  assert.equal(
    mapPositionToItem({ ticket: 504, symbol: 'BTCUSD', side: 'buy', lots: 0.0005, price_open: 65000 }).volume,
    0.0005,
  );

  // Sparse update carrying `volume: 0` preserves an active existing position's traded volume.
  const existing = mapPositionToItem({
    ticket: 505,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.35,
    price_open: 1.085,
  });
  const afterSparseTick = mapPositionToItem(
    { ticket: 505, price_current: 1.086, profit: 35, volume: 0 },
    existing,
  );
  assert.equal(afterSparseTick.volume, 0.35);

  // Partial close carrying a smaller positive volume updates cleanly.
  const afterPartialClose = mapPositionToItem(
    { ticket: 505, volume: 0.15, price_current: 1.086 },
    existing,
  );
  assert.equal(afterPartialClose.volume, 0.15);

  // Terminal check: pure `{ volume: 0 }` is still terminal, while `{ volume: 0, volume_lots: 0.05 }` is NOT terminal.
  assert.equal(isTerminalPositionUpdate({ ticket: 506, volume: 0 }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 506, volume: 0, volume_lots: 0.05 }), false);
});

test('auto-scale defaults to OFF on first app open across store, native WebView, and web chart', () => {
  const storeSource = readSource('src/state/userPreferences/store.ts');
  const nativeChartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const webChartSource = readSource('src/features/chart/ChartScreen.web.tsx');

  // 1. User preferences default & persisted normalizer keep auto-scale OFF.
  assert.match(storeSource, /chartAutoScaleEnabled:\s*false/);
  assert.match(storeSource, /chartAutoScaleEnabled:\s*asBoolean\(state\.chartAutoScaleEnabled,\s*false\)/);

  // 2. Native chart forwards `autoScale: isChartAutoScaleEnabled` and Web chart reads `chartAutoScaleEnabled`.
  assert.match(nativeChartSource, /autoScale:\s*isChartAutoScaleEnabled/);
  assert.match(webChartSource, /const chartAutoScaleEnabled = useUserPreferences\(\(s\) => s\.chartAutoScaleEnabled\)/);
  assert.match(webChartSource, /autoScale:\s*chartAutoScaleEnabled/);

  // 3. Compiled WebView HTML syncs `chartAutoScaleEnabled` on init, respects it in scale recovery / lock / pinch settle,
  //    and actively disables Lightweight Charts auto-scale when `setChartAutoScaleEnabled(false)` runs.
  assert.match(CH_HTML, /var chartAutoScaleEnabled = false;/);
  assert.match(CH_HTML, /function disableRightPriceAutoScaleForCurrentRange\(/);
  assert.match(
    CH_HTML,
    /function setChartAutoScaleEnabled\(enabled\) \{[\s\S]*if \(chartAutoScaleEnabled\) \{[\s\S]*resetChartVerticalScale\(\);[\s\S]*\} else \{[\s\S]*disableRightPriceAutoScaleForCurrentRange\(\);/,
  );
  assert.match(
    CH_HTML,
    /var shouldKeepAutoScale = chartAutoScaleEnabled === true;[\s\S]*priceScaleApi\.applyOptions\(\{ autoScale: shouldKeepAutoScale \}\)[\s\S]*priceScaleApi\.setAutoScale\(shouldKeepAutoScale\)/,
  );
  assert.match(
    CH_HTML,
    /if \(chartAutoScaleEnabled !== true\) \{[\s\S]*disableRightPriceAutoScaleForCurrentRange\(\);/,
  );
});

test('BUY lines stay blue and SELL lines stay red while live P/L flips blue (profit) / red (loss) across single and clustered trades', () => {
  const clusterBlock = extractSlice(
    CH_HTML,
    'var OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX =',
    'function renderAnchoredTradeLine(',
  );
  const patchBlock = extractSlice(
    CH_HTML,
    'function patchOverlayTradeLabelPayload(',
    'function updateOverlayTradeLabels(',
  );

  const makeSpan = (text: string, color: string) => ({
    nodeName: 'SPAN',
    textContent: text,
    style: { color },
  });
  const makeLabel = (side: string, val: string, sideColor: string, valueColor = sideColor) => ({
    childNodes: [makeSpan(side, sideColor), makeSpan(', ', sideColor), makeSpan(val, valueColor)],
    style: { color: sideColor },
  });
  const makeLineNode = (color: string) => ({ style: { borderTop: `1px dashed ${color}`, backgroundImage: '' } });
  const makeBoxNode = (color: string) => ({ style: { color, border: `1px solid ${color}` } });

  const buyLabel = makeLabel('BUY 0.05', '+10.00 USD', '#2962FF', '#2962FF');
  const buyLine = makeLineNode('#2962FF');
  const buyBox = makeBoxNode('#2962FF');

  const sellLabel = makeLabel('SELL 0.05', '-4.00 USD', '#DC2626', '#DC2626');
  const sellLine = makeLineNode('#DC2626');
  const sellBox = makeBoxNode('#DC2626');

  const clusterLabel: Record<string, any> = {
    ...makeLabel('BUY 0.10 (×2)', '+6.00 USD', '#2962FF', '#2962FF'),
    _rtx5ClusterMemberIds: ['open-c1', 'open-c2'],
    _rtx5ClusterCurrency: 'USD',
    _rtx5ClusterProfitColor: '#2962FF',
    _rtx5ClusterLossColor: '#DC2626',
  };
  const clusterLine = makeLineNode('#2962FF');
  const clusterBox = makeBoxNode('#2962FF');

  const sandbox: Record<string, any> = {
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_POSITION_BOX_HEIGHT: 16,
    verticalPricePanGestureActive: false,
    visibleRangeIdlePendingAfterGesture: false,
    isHorizontalScrollMotionActive: () => false,
    isChartOverlayWriteContextCurrent: () => true,
    isOpenPositionOverlayLine: (line: { id?: string } | null) =>
      Boolean(line && typeof line.id === 'string' && line.id.startsWith('open-')),
    postError: (_where: string, err: unknown) => { throw err; },
    _overlayPayload: {
      priceLines: [
        { id: 'open-buy', color: '#2962FF', labelSideColor: '#2962FF', labelValueColor: '#2962FF', labelValueText: '+10.00 USD', title: 'BUY 0.05, +10.00 USD' },
        { id: 'open-sell', color: '#DC2626', labelSideColor: '#DC2626', labelValueColor: '#DC2626', labelValueText: '-4.00 USD', title: 'SELL 0.05, -4.00 USD' },
        { id: 'open-c1', color: '#2962FF', positionProfitColor: '#2962FF', positionLossColor: '#DC2626', labelValueText: '+4.00 USD', title: 'BUY 0.05, +4.00 USD' },
        { id: 'open-c2', color: '#2962FF', positionProfitColor: '#2962FF', positionLossColor: '#DC2626', labelValueText: '+2.00 USD', title: 'BUY 0.05, +2.00 USD' },
      ],
    },
    _appliedOverlayPayload: { priceLines: [] },
    _overlayDomNodesByKey: {
      'label:anchored:open-buy': buyLabel,
      'line:open-buy': buyLine,
      'box:open-buy': buyBox,
      'label:anchored:open-sell': sellLabel,
      'line:open-sell': sellLine,
      'box:open-sell': sellBox,
      'label:anchored:open-c1': clusterLabel,
      'line:open-c1': clusterLine,
      'box:open-c1': clusterBox,
    },
  };

  runInNewContext(`${clusterBlock}\n${patchBlock}`, sandbox);

  // Tick moves BUY into loss (P/L RED, line/side BLUE), SELL into profit (P/L BLUE, line/side RED),
  // and BUY cluster into net loss (P/L RED, cluster side/line/box BLUE).
  sandbox.updateOverlayTradeLabelValues([
    { id: 'open-buy', title: 'BUY 0.05, -5.00 USD', color: '#2962FF', labelSideColor: '#2962FF', labelValueColor: '#DC2626', labelValueText: '-5.00 USD' },
    { id: 'open-sell', title: 'SELL 0.05, +8.50 USD', color: '#DC2626', labelSideColor: '#DC2626', labelValueColor: '#2962FF', labelValueText: '+8.50 USD' },
    { id: 'open-c1', title: 'BUY 0.05, -6.00 USD', color: '#2962FF', labelSideColor: '#2962FF', labelValueColor: '#DC2626', labelValueText: '-6.00 USD' },
    { id: 'open-c2', title: 'BUY 0.05, +1.00 USD', color: '#2962FF', labelSideColor: '#2962FF', labelValueColor: '#2962FF', labelValueText: '+1.00 USD' },
  ]);

  // BUY in loss -> side, comma, dashed line, and right-axis box STAY BLUE; P/L value turns RED.
  assert.equal(buyLabel.childNodes[0].style.color, '#2962FF');
  assert.equal(buyLabel.childNodes[1].style.color, '#2962FF');
  assert.equal(buyLabel.childNodes[2].style.color, '#DC2626');
  assert.equal(buyLabel.childNodes[2].textContent, '-5.00 USD');
  assert.equal(buyLine.style.borderTop, '1px dashed #2962FF');
  assert.equal(buyBox.style.color, '#2962FF');
  assert.equal(buyBox.style.border, '1px solid #2962FF');

  // SELL in profit -> side, comma, dashed line, and right-axis box STAY RED; P/L value turns BLUE.
  assert.equal(sellLabel.childNodes[0].style.color, '#DC2626');
  assert.equal(sellLabel.childNodes[1].style.color, '#DC2626');
  assert.equal(sellLabel.childNodes[2].style.color, '#2962FF');
  assert.equal(sellLabel.childNodes[2].textContent, '+8.50 USD');
  assert.equal(sellLine.style.borderTop, '1px dashed #DC2626');
  assert.equal(sellBox.style.color, '#DC2626');
  assert.equal(sellBox.style.border, '1px solid #DC2626');

  // BUY cluster in net loss (-5.00 USD) -> side, dashed line, and box STAY BLUE; combined P/L turns RED.
  assert.equal(clusterLabel.childNodes[2].textContent, '-5.00 USD');
  assert.equal(clusterLabel.childNodes[0].style.color, '#2962FF');
  assert.equal(clusterLabel.childNodes[2].style.color, '#DC2626');
  assert.equal(clusterLine.style.borderTop, '1px dashed #2962FF');
  assert.equal(clusterBox.style.color, '#2962FF');

  // SELL cluster in net profit -> clusterColor stays RED while clusterValueColor is BLUE.
  const sellProfitCluster = sandbox.resolveOpenPositionOverlapClusters(
    [
      { id: 'open-sp1', paneVisible: true, y: 150, labelSideText: 'SELL 0.25', positionSide: 'sell', positionVolume: 0.25, positionProfitColor: '#2962FF', positionLossColor: '#DC2626', labelValueText: '+4.00 USD' },
      { id: 'open-sp2', paneVisible: true, y: 152, labelSideText: 'SELL 0.25', positionSide: 'sell', positionVolume: 0.25, positionProfitColor: '#2962FF', positionLossColor: '#DC2626', labelValueText: '+6.00 USD' },
    ],
    [134, 136],
  );
  assert.equal(sellProfitCluster[0]?.clusterColor, '#DC2626');
  assert.equal(sellProfitCluster[0]?.clusterValueColor, '#2962FF');
});

test('hold on open trade activates auto-scale (stops vertical movement), resolves BUY/SELL SL/TP, and restores auto-scale OFF on release', () => {
  const holdHelperBlock = extractSlice(
    CH_HTML,
    'function resolveHoldStopRoleForPrice(',
    'function preserveActiveTradeLineDragPayload(',
  );

  const sandbox: Record<string, any> = {
    lastLivePrice: 2700,
    _overlayPayload: {
      priceLines: [
        { id: 'live-ask', price: 2700.5 },
        { id: 'open-101', price: 2700, positionSide: 'buy' },
      ],
    },
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_LABEL_LINE_GAP: 2,
    TRADE_LINE_DRAG_HIT_SLOP: 30,
    isOpenPositionOverlayLine: (line: { id?: string } | null) =>
      Boolean(line && typeof line.id === 'string' && line.id.startsWith('open-')),
    series: {
      priceToCoordinate: (price: number) => (price === 2700 ? 200 : null),
    },
  };

  runInNewContext(holdHelperBlock, sandbox);

  const resolveRole = sandbox.resolveHoldStopRoleForPrice as (
    side: string,
    dragPrice: number,
    refPrice: number,
    entryPrice: number,
  ) => 'tp' | 'sl' | null;
  const resolveRef = sandbox.resolveOpenPositionHoldReferencePrice as (
    side: string,
    entryPrice: number,
  ) => number;
  const pickOpenLine = sandbox.pickOpenPositionOverlayLineAtY as (
    y: number,
  ) => { id: string } | null;

  // BUY trade: above Bid -> TP, below Bid -> SL (including profitable trailing SL below live Bid).
  assert.equal(resolveRef('buy', 2690), 2700);
  assert.equal(resolveRole('buy', 2715, 2700, 2700), 'tp');
  assert.equal(resolveRole('buy', 2685, 2700, 2700), 'sl');
  assert.equal(resolveRole('buy', 2695, 2700, 2690), 'sl'); // profit-locking SL above entry, below Bid

  // SELL trade: below Ask -> TP, above Ask -> SL (including profitable trailing SL above live Ask).
  assert.equal(resolveRef('sell', 2710), 2700.5);
  assert.equal(resolveRole('sell', 2680, 2700.5, 2700), 'tp');
  assert.equal(resolveRole('sell', 2720, 2700.5, 2700), 'sl');
  assert.equal(resolveRole('sell', 2705, 2700.5, 2710), 'sl'); // profit-locking SL below entry, above Ask

  // Hit-test catches both the dashed trade line (y=200) and the label sitting above it (y=186).
  assert.equal(pickOpenLine(200)?.id, 'open-101');
  assert.equal(pickOpenLine(186)?.id, 'open-101');
  assert.equal(pickOpenLine(320), null);

  // Verify compiled CH_HTML wires hold-auto-scale lock, SL/TP drag, and auto-scale OFF restore on release.
  assert.match(
    CH_HTML,
    /function isVerticalChartMovementBlocked\(\) \{[\s\S]*openPositionHoldAutoScaleActive/,
  );
  assert.match(
    CH_HTML,
    /var activateOpenPositionHold = function\(pending\) \{[\s\S]*openPositionHoldAutoScaleActive = true;[\s\S]*enableRightPriceAutoScale\(\);/,
  );
  assert.match(
    CH_HTML,
    /var finishOpenPositionHold = function\(event, cancelled\) \{[\s\S]*openPositionHoldAutoScaleActive = false;[\s\S]*if \(chartAutoScaleEnabled === true\) \{[\s\S]*enableRightPriceAutoScale\(\);[\s\S]*\} else \{[\s\S]*disableRightPriceAutoScaleForCurrentRange\(\);/,
  );
  assert.match(
    CH_HTML,
    /var finishTradeLineDrag = function\(event, cancelled\) \{[\s\S]*\} else if \(chartAutoScaleEnabled === true\) \{[\s\S]*enableRightPriceAutoScale\(\);[\s\S]*\} else \{[\s\S]*disableRightPriceAutoScaleForCurrentRange\(\);/,
  );

  // Verify ChartScreen.native.tsx synthesizes new SL/TP drag preview lines for positions without prior SL/TP.
  const nativeChartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const isolationSource = readSource('src/features/chart/chartRenderIsolation.ts');
  assert.match(nativeChartSource, /const synthesizedStopPreviewLines(?::\s*ChartOverlayPriceLine\[\])?\s*=\s*previewDragKeys\.flatMap/);
  assert.match(nativeChartSource, /buildChartOverlayPriceLineGeometrySignature\(overlayPriceLines\)/);
  assert.match(isolationSource, /hasher\.mixField\(isOpen \? '' : line\.color\)/);
});

test('SELL hold-to-drag resolves live Ask even when Ask line is hidden, allowing SL both above and below entry price', () => {
  const holdHelperBlock = extractSlice(
    CH_HTML,
    'function resolveHoldStopRoleForPrice(',
    'function preserveActiveTradeLineDragPayload(',
  );

  // Case 1: showAskPriceLine is OFF (no 'live-ask' line), live Bid=99.50, live Ask=99.80, SELL entry=100.00.
  const sandboxFromTick: Record<string, any> = {
    lastLivePrice: 99.50,
    lastAskPrice: 99.80,
    _overlayPayload: {
      priceLines: [
        { id: 'open-sell-1', price: 100.00, positionSide: 'sell', positionLiveBid: 99.50, positionLiveAsk: 99.80 },
      ],
    },
  };
  runInNewContext(holdHelperBlock, sandboxFromTick);

  assert.equal(sandboxFromTick.resolveOpenPositionHoldReferencePrice('sell', 100.00), 99.80);
  // SELL SL above entry (101.00 > Ask 99.80) -> SL
  assert.equal(sandboxFromTick.resolveHoldStopRoleForPrice('sell', 101.00, 99.80, 100.00), 'sl');
  // SELL SL BELOW entry (profit-locking SL: Ask 99.80 < 99.90 < entry 100.00) -> SL
  assert.equal(sandboxFromTick.resolveHoldStopRoleForPrice('sell', 99.90, 99.80, 100.00), 'sl');
  // Price inside spread (Bid 99.50 < 99.70 < Ask 99.80) -> TP (NOT invalid SL!)
  assert.equal(sandboxFromTick.resolveHoldStopRoleForPrice('sell', 99.70, 99.80, 100.00), 'tp');
  // SELL TP below Ask (99.00 < 99.80) -> TP
  assert.equal(sandboxFromTick.resolveHoldStopRoleForPrice('sell', 99.00, 99.80, 100.00), 'tp');

  // Case 2: Before first updateLiveTick, falls back to open line's positionLiveAsk (still Ask, not Bid).
  const sandboxFromOverlay: Record<string, any> = {
    lastLivePrice: 99.50,
    lastAskPrice: null,
    _overlayPayload: {
      priceLines: [
        { id: 'open-sell-2', price: 100.00, positionSide: 'sell', positionLiveAsk: 99.85 },
      ],
    },
  };
  runInNewContext(holdHelperBlock, sandboxFromOverlay);
  assert.equal(sandboxFromOverlay.resolveOpenPositionHoldReferencePrice('sell', 100.00), 99.85);

  // Verify ChartScreen.native.tsx forwards liveAsk into updateLiveTick and outward-snaps SL/TP against Bid/Ask.
  const nativeChartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(nativeChartSource, /liveAsk: exactQuote && Number\.isFinite\(exactQuote\.ask\) && exactQuote\.ask > 0 \? exactQuote\.ask : null/);
  assert.match(nativeChartSource, /const snapPositionStopOutward = \(candidate: number, previous: number, role: 'sl' \| 'tp'\): number =>/);

  // Verify compiled CH_HTML applies professional badge chrome and unified trade line stroke without mismatched swaps.
  assert.match(CH_HTML, /function applyOpenPositionLabelBadgeChrome\(label, outcomeColor\)/);
  assert.doesNotMatch(CH_HTML, /lineColor\.toUpperCase\(\) === '#2962FF'\s*\?\s*'#3B82F6'/);

  // Guard against any WebView chart blanking: EVERY <script> block in CH_HTML must parse cleanly.
  const scriptBlocks = [...CH_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptBlocks.length > 0, 'CH_HTML must contain executable script blocks');
  for (let i = 0; i < scriptBlocks.length; i++) {
    assert.doesNotThrow(
      () => new Function(scriptBlocks[i][1]),
      `CH_HTML script block #${i} must parse with zero JS syntax errors`,
    );
  }
});

test('closing positions (Close All / Profit / Loss / single) removes chart lines immediately even while Chart tab is hidden', () => {
  const removeFnSource = extractSlice(
    CH_HTML,
    'function removeClosedPositionOverlays(',
    '// Fallback/full-label sync.',
  );

  const removedDomNodes: string[] = [];
  const makeDomNode = (key: string) => ({
    parentNode: {
      removeChild: () => {
        removedDomNodes.push(key);
      },
    },
  });

  let repositionCalls = 0;
  let fullRebuildCalls = 0;
  const sandbox: Record<string, any> = {
    series: { removePriceLine: () => {} },
    _positionLinesArr: [],
    _overlayPriceLinesByDragKey: {},
    _overlayPayload: {
      priceLines: [
        { id: 'open-101', price: 3500 },
        { id: 'sl-101', price: 3490 },
        { id: 'tp-101', price: 3520 },
        { id: 'open-102', price: 3505 },
        { id: 'open-103', price: 3510 },
      ],
      markers: [],
      tradeHistorySegments: [],
    },
    _appliedOverlayPayload: {
      priceLines: [
        { id: 'open-101', price: 3500 },
        { id: 'sl-101', price: 3490 },
        { id: 'tp-101', price: 3520 },
        { id: 'open-102', price: 3505 },
        { id: 'open-103', price: 3510 },
      ],
      markers: [],
      tradeHistorySegments: [],
    },
    _overlayDomNodesByKey: {
      'line:open-101': makeDomNode('line:open-101'),
      'label:anchored:open-101': makeDomNode('label:anchored:open-101'),
      'box:open-101': makeDomNode('box:open-101'),
      'line:sl-101': makeDomNode('line:sl-101'),
      'line:open-102': makeDomNode('line:open-102'),
      'line:open-103': makeDomNode('line:open-103'),
    },
    isChartOverlayWriteContextCurrent: () => true,
    repositionTradeOverlayDomNodes: () => {
      repositionCalls += 1;
    },
    applyOverlayPayload: () => {
      fullRebuildCalls += 1;
    },
    postError: (_name: string, err: unknown) => {
      throw err;
    },
  };

  runInNewContext(removeFnSource, sandbox);

  // Bulk-close tickets 101 and 102 (e.g. Close Profitable): only ticket 103 stays,
  // and surgical removal updates remaining open positions in place without a full history rebuild.
  const ok = sandbox.removeClosedPositionOverlays(['101', '102'], 'ctx');
  assert.equal(ok, true);
  assert.deepEqual(
    Array.from(sandbox._overlayPayload.priceLines, (ln: any) => ln.id),
    ['open-103'],
  );
  assert.deepEqual(
    Array.from(sandbox._appliedOverlayPayload.priceLines, (ln: any) => ln.id),
    ['open-103'],
  );
  assert.equal(repositionCalls, 1);
  assert.equal(fullRebuildCalls, 0);
  assert.ok(removedDomNodes.includes('line:open-101'));
  assert.ok(removedDomNodes.includes('label:anchored:open-101'));
  assert.ok(removedDomNodes.includes('box:open-101'));
  assert.ok(removedDomNodes.includes('line:sl-101'));
  assert.ok(removedDomNodes.includes('line:open-102'));
  assert.ok(!removedDomNodes.includes('line:open-103'));

  // Verify ChartScreen.native.tsx imperatively pushes removeClosedPositionOverlays even when hidden,
  // and bypasses the 120ms coalesce delay when open-position line count or trade history changes.
  const nativeChartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(nativeChartSource, /usePositionsState\.subscribe\(\(state\) => \{[\s\S]*removeClosedPositionOverlays/);
  assert.match(
    nativeChartSource,
    /const openLinesChanged = nextOpenLineCount !== lastInjectedOpenPositionLineCountRef\.current;[\s\S]*!openLinesChanged &&/,
  );
  assert.match(CH_HTML, /window\.removeClosedPositionOverlays = removeClosedPositionOverlays;/);

  // Verify bulk close flows use single-batch atomic removal.
  const closeFlowSource = readSource('src/features/trade/closePositionFlow.ts');
  assert.match(closeFlowSource, /beginOptimisticCloseBatch\(/);
});

test('BTCUSD and wide-span instruments are not crushed to $5/tick on Reset Chart or default scale capping', () => {
  const capBlock = extractSlice(
    CH_HTML,
    'var DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP =',
    'function resolveMarketAnchoredVisiblePriceRange(',
  );

  // Build sandbox for BTCUSD (~56,000 with $700 candle span)
  const btcSandbox: Record<string, any> = {
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT: 18,
    lastLivePrice: 55750,
    lastRawSeriesData: [{ close: 55750, low: 55400, high: 56100 }],
    normalizePriceRange: (r: any) => (r && r.to > r.from ? { from: r.from, to: r.to } : null),
    isValidPriceRange: (r: any) => Boolean(r && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to > r.from),
    getPriceRangeSpan: (r: any) => r.to - r.from,
    resolveFallbackPlotMetrics: () => ({ plotHeight: 600, paneHeight: 600 }),
    resolveRightPriceScaleFallbackLabelCount: () => 23,
    getRightPriceScaleApi: () => ({ options: () => ({ scaleMargins: { top: 0, bottom: 0.34 } }) }),
    getVisibleBackendCandleBars: () => [{ close: 55750, low: 55400, high: 56100 }],
    getBarPriceCenter: (b: any) => b.close,
    isMarketPriceNearRange: () => true,
    getMarketPriceBadgeValues: () => [55750],
    resolvePriceRangeFromBars: (bars: any[]) => ({
      from: Math.min(...bars.map((b) => b.low)),
      to: Math.max(...bars.map((b) => b.high)),
    }),
    resolveVisibleCandleDataPriceRange: () => ({ from: 55400, to: 56100 }),
  };

  runInNewContext(capBlock, btcSandbox);
  const btcResult = btcSandbox.capDefaultPriceRangeToMaxLabelGap({ from: 55350, to: 56150 });
  assert.equal(btcResult.from, 55350);
  assert.equal(btcResult.to, 56150);

  // Verify sub-$6k XAUUSD outlier range still gets capped to max label gap when candles fit.
  const xauSandbox: Record<string, any> = {
    ...btcSandbox,
    lastLivePrice: 2700,
    lastRawSeriesData: [{ close: 2700, low: 2692, high: 2708 }],
    getVisibleBackendCandleBars: () => [{ close: 2700, low: 2692, high: 2708 }],
    resolveVisibleCandleDataPriceRange: () => ({ from: 2692, to: 2708 }),
  };
  runInNewContext(capBlock, xauSandbox);
  const xauResult = xauSandbox.capDefaultPriceRangeToMaxLabelGap({ from: 2500, to: 2900 });
  assert.ok(xauResult.to - xauResult.from < 120, 'XAUUSD M1 outlier range should still cap cleanly');

  // Verify fallback ticks do NOT force $5 ticks when rawStep is large (BTCUSD ~$36/tick).
  assert.match(
    CH_HTML,
    /rawStep >= DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP \* 0\.96 &&\s*rawStep <= DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP \* 1\.08/,
  );

  // Verify resetChartVerticalScale clears cached state and applies a freshly computed visible range.
  assert.match(
    CH_HTML,
    /function resetChartVerticalScale\(\) \{[\s\S]*clearFreshSeriesVerticalCenterState\(\);[\s\S]*clearManualPriceScaleState\(\);[\s\S]*enableRightPriceAutoScale\(\);[\s\S]*setRecoveredRightPriceRange\(resetRange\);[\s\S]*scheduleOverlayPriceScaleLock\(true\);/,
  );
});

test('wrong-side position SL/TP drags detect invalid side and immediately revert the WebView line', () => {
  const stopHelperBlock = extractSlice(
    CH_HTML,
    'function isWrongSidePositionStopDrag(',
    'function pickOpenPositionOverlayLineAtY(',
  );

  let refreshedCount = 0;
  let removedHandleCalls = 0;
  const appliedHandlePrices: number[] = [];
  const sandbox: Record<string, any> = {
    lastLivePrice: 56000,
    lastAskPrice: 56015,
    activeTradeLineDrag: null,
    series: {
      removePriceLine: () => { removedHandleCalls += 1; },
    },
    _overlayPayload: {
      priceLines: [
        { id: 'open-77', price: 55900, positionSide: 'buy', labelSideText: 'BUY 0.01' },
        { id: 'sl-77', price: 56100, dragKey: 'position-stop:sl:77' },
        { id: 'open-88', price: 56100, positionSide: 'sell', labelSideText: 'SELL 0.01' },
        { id: 'tp-88', price: 56200, dragKey: 'position-stop:tp:88' },
      ],
    },
    _appliedOverlayPayload: {
      priceLines: [
        { id: 'open-77', price: 55900, positionSide: 'buy', labelSideText: 'BUY 0.01' },
        { id: 'sl-77', price: 56100, dragKey: 'position-stop:sl:77' },
        { id: 'open-88', price: 56100, positionSide: 'sell', labelSideText: 'SELL 0.01' },
        { id: 'tp-88', price: 56200, dragKey: 'position-stop:tp:88' },
      ],
    },
    _overlayPriceLinesByDragKey: {
      'position-stop:sl:77': {
        line: { price: 56100 },
        handle: { applyOptions: (opts: any) => appliedHandlePrices.push(opts.price) },
      },
      'position-stop:tp:88': {
        line: { price: 56200 },
        handle: { applyOptions: (opts: any) => appliedHandlePrices.push(opts.price) },
      },
    },
    syncOverlayPayloadDragLinePrice: (dragKey: string, price: number) => {
      sandbox._overlayPayload.priceLines = sandbox._overlayPayload.priceLines.map((ln: any) =>
        ln.dragKey === dragKey ? { ...ln, price } : ln,
      );
    },
    refreshOverlayDomLabels: () => { refreshedCount += 1; },
    window: {},
  };

  runInNewContext(stopHelperBlock, sandbox);

  // BUY position with live Bid=56000: SL above Bid (56100) is wrong side; SL below Bid (55950, even above entry 55900!) is valid.
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:sl:77', 56100), true);
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:sl:77', 55950), false);
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:tp:77', 55950), true);
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:tp:77', 56150), false);

  // SELL position with live Ask=56015: TP above Ask (56200) is wrong side; SL below entry but above Ask (56050) is valid.
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:tp:88', 56200), true);
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:tp:88', 55900), false);
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:sl:88', 56050), false);
  assert.equal(sandbox.isWrongSidePositionStopDrag('position-stop:sl:88', 55900), true);

  // Reverting to a valid broker fallback price snaps the line back immediately.
  sandbox.revertOverlayPositionStopDragLine('position-stop:sl:77', 55800);
  assert.equal(
    sandbox._overlayPayload.priceLines.find((ln: any) => ln.dragKey === 'position-stop:sl:77')?.price,
    55800,
  );
  assert.deepEqual(appliedHandlePrices, [55800]);

  // Reverting with fallback 0 removes a rejected synthetic hold line immediately.
  sandbox.revertOverlayPositionStopDragLine('position-stop:tp:88', 0);
  assert.equal(
    sandbox._overlayPayload.priceLines.find((ln: any) => ln.dragKey === 'position-stop:tp:88'),
    undefined,
  );
  assert.equal(removedHandleCalls, 1);
  assert.equal(refreshedCount, 2);
});

test('chart tap radial menu uses application theme colors instead of blue', () => {
  const nativeChartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const radialSource = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  const radialStart = nativeChartSource.indexOf('<ChartTapRadialMenu');
  const radialEnd = nativeChartSource.indexOf('/>', radialStart);
  assert.notEqual(radialStart, -1);
  assert.notEqual(radialEnd, -1);
  const radialJsx = nativeChartSource.slice(radialStart, radialEnd);

  assert.match(nativeChartSource, /const RADIAL_MENU_RING_COLOR = isDark \? T\.bgSecondary : T\.bg;/);
  assert.match(radialJsx, /accentColor=\{RADIAL_MENU_RING_COLOR\}\s*mutedColor=\{T\.text\}/);
  assert.doesNotMatch(radialJsx, /accentColor=\{BLUE\}/);
  assert.doesNotMatch(radialSource, /#2962FF|#347DFF|#2563EB/i);
  assert.match(radialSource, /\{\s*color:\s*mutedColor\s*\}/);
});

test('right price scale renders full distinct labels across every symbol and timeframe (including Forex M1 and flat candles)', () => {
  const tickBlock = extractSlice(
    CH_HTML,
    'function resolveRightPriceScaleFallbackConfiguredDecimals()',
    'function renderFallbackRightPriceScaleLabels()',
  );
  const brokerPriceBlock = extractSlice(
    CH_HTML,
    'function formatChartBrokerPrice(value)',
    'var lastBrokerPriceStep =',
  );

  const runScenario = (params: {
    range: { from: number; to: number } | null;
    lastDisplayDecimals: number;
    lastRawSeriesData: Array<{ open: number; high: number; low: number; close: number }>;
  }) => {
    const sandbox: Record<string, any> = {
      series: {},
      lastRawSeriesData: params.lastRawSeriesData,
      lastDisplayDecimals: params.lastDisplayDecimals,
      RIGHT_PRICE_SCALE_FALLBACK_MIN_LABELS: 7,
      RIGHT_PRICE_SCALE_FALLBACK_MAX_LABELS: 30,
      RIGHT_PRICE_SCALE_FALLBACK_TARGET_LABEL_GAP_PX: 30,
      RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT: 17,
      RIGHT_PRICE_SCALE_FALLBACK_NICE_FRACTIONS: [1, 2, 2.5, 5, 10],
      DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP: 5,
      manualPriceScaleRangeActive: false,
      verticalPricePanGestureActive: false,
      isManualVerticalPanRangeLocked: () => false,
      resolveFallbackPlotMetrics: () => ({
        chartWidth: 400,
        paneWidth: 332,
        plotTop: 0,
        plotHeight: 600,
        leftAxisWidth: 0,
        rightAxisWidth: 68,
      }),
      resolveRightPriceScaleFallbackRange: () => params.range,
      isValidPriceRange: (r: any) => Boolean(r && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to !== r.from),
      normalizePriceRange: (r: any) => (r.from < r.to ? { from: r.from, to: r.to } : { from: r.to, to: r.from }),
      getPriceRangeSpan: (r: any) => Math.abs(r.to - r.from),
      getRightPriceScaleApi: () => ({ options: () => ({ invertScale: false }) }),
      resolveRightPriceScaleFallbackDataDecimals: () => params.lastDisplayDecimals,
      countRightPriceScaleFallbackDecimalPlaces: () => params.lastDisplayDecimals,
    };

    runInNewContext(`${brokerPriceBlock}\n${tickBlock}`, sandbox);
    return sandbox.resolveRightPriceScaleFallbackTicks() as Array<{ price: number; text: string; y: number }>;
  };

  // 1. AUDCAD M1 (tight 0.0034 Forex span that previously collapsed to a single "0.95" label)
  const audcadM1 = runScenario({
    range: { from: 0.9498, to: 0.9532 },
    lastDisplayDecimals: 5,
    lastRawSeriesData: [{ open: 0.951, high: 0.953, low: 0.95, close: 0.9512 }],
  });
  assert.ok(audcadM1.length >= 15, `AUDCAD M1 must show full right price scale, got ${audcadM1.length}`);
  assert.equal(new Set(audcadM1.map((t) => t.text)).size, audcadM1.length);

  // 2. EURUSD M1 (tight 0.0015 Forex span)
  const eurusdM1 = runScenario({
    range: { from: 1.118, to: 1.1195 },
    lastDisplayDecimals: 5,
    lastRawSeriesData: [{ open: 1.1185, high: 1.1192, low: 1.1182, close: 1.1187 }],
  });
  assert.ok(eurusdM1.length >= 15, `EURUSD M1 must show full right price scale, got ${eurusdM1.length}`);
  assert.equal(new Set(eurusdM1.map((t) => t.text)).size, eurusdM1.length);

  // 3. USDJPY M1 (tight 0.04 JPY span)
  const usdjpyM1 = runScenario({
    range: { from: 154.12, to: 154.16 },
    lastDisplayDecimals: 3,
    lastRawSeriesData: [{ open: 154.13, high: 154.155, low: 154.125, close: 154.14 }],
  });
  assert.ok(usdjpyM1.length >= 15, `USDJPY M1 must show full right price scale, got ${usdjpyM1.length}`);
  assert.equal(new Set(usdjpyM1.map((t) => t.text)).size, usdjpyM1.length);

  // 4. BTCUSD M1 (wide span stays strictly 2 decimals)
  const btcusdM1 = runScenario({
    range: { from: 57425.96, to: 58019.07 },
    lastDisplayDecimals: 2,
    lastRawSeriesData: [{ open: 57589.74, high: 57599.36, low: 57568.53, close: 57568.53 }],
  });
  assert.ok(btcusdM1.length >= 15);
  for (const tick of btcusdM1) {
    assert.match(tick.text, /^\d+\.\d{2}$/);
  }

  // 5. AUDCAD W1/MN (wide Forex span preserves exact 5 broker decimals)
  const audcadW1 = runScenario({
    range: { from: 0.85, to: 1.1 },
    lastDisplayDecimals: 5,
    lastRawSeriesData: [{ open: 0.92, high: 0.96, low: 0.91, close: 0.95 }],
  });
  assert.ok(audcadW1.length >= 15);
  for (const tick of audcadW1) {
    assert.match(tick.text, /^\d+\.\d{5}$/);
  }

  // 6. Flat / degenerate candles (null range) still render a full price scale
  const flatMarket = runScenario({
    range: null,
    lastDisplayDecimals: 5,
    lastRawSeriesData: [{ open: 0.9512, high: 0.9512, low: 0.9512, close: 0.9512 }],
  });
  assert.ok(flatMarket.length >= 15, `Flat candles must still render a full right price scale, got ${flatMarket.length}`);
});

test('iOS WKWebView hold-drag SL/TP never shows both sides, preserves live Ask, and cleans native LWC api handles', () => {
  // 1. preserveActiveTradeLineDragPayload must strip stale in-flight opposite-side synthetic stop
  //    lines (e.g., tp-101 arriving late over iOS WKWebView XPC after flipping to sl-101), both
  //    during active hold-drag and within the post-release tombstone window, while restoring any
  //    genuine pre-hold broker stop line.
  const preserveBlock = extractSlice(
    CH_HTML,
    'function preserveActiveTradeLineDragPayload(',
    'function configureTradeStopDragHandle(',
  );

  const now = Date.now();
  const sandboxNoPreHold: Record<string, any> = {
    activeTradeLineDrag: {
      dragKey: 'position-stop:sl:101',
      lastPrice: 2680,
      syntheticLine: { id: 'sl-101', dragKey: 'position-stop:sl:101', price: 2680, labelSideText: 'SL', labelValueText: '2680.00' },
    },
    activeOpenPositionHold: {
      positionId: '101',
      activeRole: 'sl',
      initialStopLinesByRole: { sl: null, tp: null },
    },
    suppressedHoldStopRole: null,
    formatChartBrokerPrice: (p: number) => Number(p).toFixed(2),
  };
  runInNewContext(preserveBlock, sandboxNoPreHold);

  const staleIncomingWithTp = {
    priceLines: [
      { id: 'open-101', price: 2700 },
      { id: 'tp-101', dragKey: 'position-stop:tp:101', price: 2720 },
    ],
  };
  const preserved = sandboxNoPreHold.preserveActiveTradeLineDragPayload(staleIncomingWithTp);
  assert.deepEqual(
    Array.from(preserved.priceLines, (ln: any) => ln.id),
    ['open-101', 'sl-101'],
    'stale in-flight tp-101 must be stripped when actively dragging sl-101',
  );

  // Even after finger lift clears activeOpenPositionHold, the 450ms tombstone strips late tp-101.
  sandboxNoPreHold.activeTradeLineDrag = null;
  sandboxNoPreHold.activeOpenPositionHold = null;
  sandboxNoPreHold.suppressedHoldStopRole = {
    positionId: '101',
    role: 'tp',
    until: now + 450,
    initialLine: null,
  };
  const postRelease = sandboxNoPreHold.preserveActiveTradeLineDragPayload(staleIncomingWithTp);
  assert.deepEqual(
    Array.from(postRelease.priceLines, (ln: any) => ln.id),
    ['open-101'],
    'late post-release setChartOverlays must not resurrect cancelled opposite TP line',
  );

  // Genuine pre-hold broker TP line is preserved (restored to broker level, not deleted) when flipping to SL.
  sandboxNoPreHold.activeTradeLineDrag = {
    dragKey: 'position-stop:sl:101',
    lastPrice: 2680,
    syntheticLine: { id: 'sl-101', dragKey: 'position-stop:sl:101', price: 2680 },
  };
  sandboxNoPreHold.activeOpenPositionHold = {
    positionId: '101',
    activeRole: 'sl',
    initialStopLinesByRole: {
      sl: null,
      tp: { id: 'tp-101', dragKey: 'position-stop:tp:101', price: 2750 },
    },
  };
  sandboxNoPreHold.suppressedHoldStopRole = null;
  const restoredBrokerTp = sandboxNoPreHold.preserveActiveTradeLineDragPayload(staleIncomingWithTp);
  assert.equal(
    restoredBrokerTp.priceLines.find((ln: any) => ln.id === 'tp-101')?.price,
    2750,
    'pre-existing broker TP line must restore to its broker price rather than stale dragged price',
  );

  // 2. setLivePriceLine must NOT wipe lastAskPrice when updating live Bid (so SELL hold-drag keeps Ask).
  const setLivePriceBlock = extractSlice(
    CH_HTML,
    'function setLivePriceLine(',
    'function setLivePriceLineForContext(',
  );
  assert.doesNotMatch(
    setLivePriceBlock,
    /if\s*\(normalizedPrice !== null\)\s*\{[\s\S]*lastAskPrice\s*=\s*null/,
    'setLivePriceLine must preserve lastAskPrice on valid Bid ticks',
  );

  // 3. revertOverlayPositionStopDragLine must act on entry.api (the real LWC handle stored by applyOverlayPayload).
  const revertBlock = extractSlice(
    CH_HTML,
    'function revertOverlayPositionStopDragLine(',
    'function pickOpenPositionOverlayLineAtY(',
  );
  const removedApis: string[] = [];
  const appliedApis: number[] = [];
  const revertSandbox: Record<string, any> = {
    activeTradeLineDrag: null,
    series: { removePriceLine: (api: any) => removedApis.push(api.id) },
    _positionLinesArr: [{ id: 'api-tp' }, { id: 'api-sl' }],
    _overlayPayload: {
      priceLines: [
        { id: 'sl-101', dragKey: 'position-stop:sl:101', price: 2690 },
        { id: 'tp-101', dragKey: 'position-stop:tp:101', price: 2720 },
      ],
    },
    _appliedOverlayPayload: {
      priceLines: [
        { id: 'sl-101', dragKey: 'position-stop:sl:101', price: 2690 },
        { id: 'tp-101', dragKey: 'position-stop:tp:101', price: 2720 },
      ],
    },
    _overlayPriceLinesByDragKey: {
      'position-stop:sl:101': {
        line: { price: 2690 },
        api: { id: 'api-sl', applyOptions: (opts: any) => appliedApis.push(opts.price) },
      },
      'position-stop:tp:101': {
        line: { price: 2720 },
        api: { id: 'api-tp', applyOptions: (opts: any) => appliedApis.push(opts.price) },
      },
    },
    syncOverlayPayloadDragLinePrice: () => {},
    refreshOverlayDomLabels: () => {},
  };
  runInNewContext(revertBlock, revertSandbox);
  revertSandbox.revertOverlayPositionStopDragLine('position-stop:sl:101', 2675);
  revertSandbox.revertOverlayPositionStopDragLine('position-stop:tp:101', 0);
  assert.deepEqual(appliedApis, [2675]);
  assert.deepEqual(removedApis, ['api-tp']);
  assert.equal(revertSandbox._overlayPriceLinesByDragKey['position-stop:tp:101'], undefined);

  // 4. ChartScreen.native.tsx atomically drops opposite preview on start, ignores stale moves,
  //    dedupes preview dragKeys, and keeps iOS live ticks flowing during SL/TP drag.
  const nativeChartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(nativeChartSource, /const chartTradeLineDragActiveRef = useRef\(false\);/);
  assert.match(nativeChartSource, /if\s*\(\s*Platform\.OS === 'ios' &&\s*isIosScrollPaused\(\) &&\s*!chartTradeLineDragActiveRef\.current/);
  assert.match(nativeChartSource, /const dedupedScopedPreviewLines = scopedPreviewLines\.filter/);
  assert.match(nativeChartSource, /delete next\[oppositePreviewKey\];/);
});
