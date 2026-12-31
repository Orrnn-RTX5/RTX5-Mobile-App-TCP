// =============================================================================
// FILE: chartMarketClosedAndAskLineSource.test.ts
//
// Source-contract tests for two chart behaviors:
// - Reopen clamp recovery: when the market reopens, the one-shot history
//   repair used to stay stuck forever if the reload failed (for example a
//   transient network storm). It must now retry a bounded number of times
//   and then clear the stale closed clamp cleanly.
// - Ask-line MT5 parity: native and web strictly obey `chartDisplay.showAskPriceLine`
//   (turning Ask price line OFF hides it even when holding open SELL positions), render
//   a clean 1px solid Ask line with no floating "ASK @" text over candles, update in
//   real time via `updateLiveTick` without 400ms overlay rebuilds, keep the stored
//   `showAskPriceLine` default false, and keep clear settings copy.
// - Market-closed quick trades: native and web hosts pass the confirmed
//   closed state into the trade buttons.
//
// How it checks: reads the real source files as text and searches them.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildChartWebViewHtml } from './rendering/ChartWebViewHtml';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

function extractFunctionBody(source: string, name: string): string {
  const signature = `function ${name}(`;
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `Expected to find ${signature}`);
  const openBrace = source.indexOf('{', start);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  throw new Error(`Unclosed function body for ${name}`);
}

test('native reopen history repair retries bounded times then clears the stale clamp', () => {
  const source = readSource('src/features/chart/ChartScreen.native.tsx');

  // The repair state carries an attempt counter.
  assert.match(source, /chartReopenHistoryRepair[\s\S]*attempts: number/);
  assert.match(source, /setChartReopenHistoryRepair\(\{[\s\S]*sawLoading: false,[\s\S]*attempts: 0,/);

  // A failed reload increments attempts, retries below the bound, and at the
  // bound clears the repair and the stored session close.
  assert.match(
    source,
    /if \(chartDataError\) \{[\s\S]*const attempts = repair\.attempts \+ 1;[\s\S]*if \(attempts < 3\) \{[\s\S]*refreshChartHistory\(\);[\s\S]*\} else \{[\s\S]*setChartReopenHistoryRepair\(null\);[\s\S]*sessionClose = null;/,
  );
});

test('native and web strictly obey showAskPriceLine with solid MT5-style Ask line and live tick sync', () => {
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const web = readSource('src/features/chart/ChartScreen.web.tsx');
  const webViewHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const previewWeb = readSource('src/features/chart/preview/LiveChartPreview.web.tsx');

  // Turning Ask price line OFF must hide it even when open SELL positions exist.
  assert.match(native, /const showAskPriceLineEffective = chartDisplay\.showAskPriceLine;/);
  assert.doesNotMatch(native, /chartDisplay\.showAskPriceLine \|\| hasOpenSellPositionOnChartSymbol/);
  assert.match(web, /const showAskPriceLineEffective = chartDisplay\.showAskPriceLine;/);
  assert.doesNotMatch(web, /chartDisplay\.showAskPriceLine \|\| hasOpenSellPositionOnChartSymbol/);

  // Ask line renders as a clean 1px solid line without floating "ASK @" text over candles.
  assert.match(
    native,
    /id: 'live-ask',[\s\S]*lineWidth: 1,[\s\S]*lineStyle: 0,[\s\S]*axisLabelVisible: false,[\s\S]*title: ''/,
  );
  assert.doesNotMatch(native, /ASK @ \$\{/);
  assert.match(
    web,
    /id: 'live-ask',[\s\S]*lineWidth: 1,[\s\S]*lineStyle: 0,[\s\S]*axisLabelVisible: false,[\s\S]*title: ''/,
  );
  assert.doesNotMatch(web, /ASK @ \$\{/);

  // WebView tracks `_overlayLiveAskPriceLine` and updates it in-place on live Ask ticks
  // (plus native does not drop Ask-only ticks when the Ask line is enabled).
  assert.match(webViewHtml, /var _overlayLiveAskPriceLine = null;/);
  assert.match(webViewHtml, /if \(ln\.id === 'live-ask'\) \{\s*_overlayLiveAskPriceLine = priceLine;/);
  assert.match(webViewHtml, /_overlayLiveAskPriceLine\.applyOptions\(\{ price: pending\.liveAsk \}\)/);
  assert.match(native, /const askChangedWhileVisible =\s*showAskPriceLineRef\.current &&/);

  // Live previews & auxiliary panes draw an independent solid Ask line when showAskPriceLine is on.
  assert.match(previewNative, /const shouldShowSeparateAskLine =\s*display\.showAskPriceLine/);
  assert.match(previewWeb, /display\.showAskPriceLine &&[\s\S]*liveAskPrice !== null/);
});

test('native and web wire confirmed market-closed state into quick trades', () => {
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const web = readSource('src/features/chart/ChartScreen.web.tsx');

  assert.match(native, /const isChartTradeMarketClosed = resolveChartTradeMarketClosed\(\{/);
  assert.match(native, /isMarketClosed=\{isChartTradeMarketClosed\}[\s\S]*marketClosedReason=\{chartMarketClosedReason\}/);

  assert.match(web, /const isChartMarketClosed = resolveChartTradeMarketClosed\(\{/);
  assert.match(web, /isMarketClosed=\{isChartMarketClosed\} marketClosedReason=\{chartMarketClosedReason\}/);
  assert.match(web, /if \(marketClosed\) \{[\s\S]*Alert\.alert\('Market Closed', marketClosedMessage\)/);
});

test('Ask line settings copy mentions BUY orders and closing SELL positions', () => {
  const settings = readSource('src/features/chart/ChartSettingsScreen.tsx');
  assert.match(
    settings,
    /showAskPriceLine[\s\S]*Show the Ask price line \(used for BUY orders and closing SELL positions\)/,
  );
});

test('WebView Ask price line renders solid 1px line, updates live in-place via updateLiveTick, and clears cleanly when disabled', () => {
  const html = buildChartWebViewHtml();
  const fns = [
    ['isTradeOverlayScaleLine', 'line'],
    ['shouldCreateOverlayNativePriceLine', 'line'],
    ['countOverlayNativePriceLines', 'lines'],
    ['buildOverlayNativeLineSignature', 'payload'],
    ['clearOverlayPriceLines', ''],
    ['applyOverlayPayload', 'payload'],
    ['flushPendingTick', ''],
  ]
    .map(([name, args]) => `function ${name}(${args}) {${extractFunctionBody(html, name)}}`)
    .join('\n');

  const createdLines: Array<{ opts: Record<string, any>; applied: Array<Record<string, any>>; removed: boolean }> = [];
  const sandbox: Record<string, any> = {
    LightweightCharts: { LineStyle: { Solid: 0, Dashed: 2 } },
    chartRuntimeActive: true,
    document: { hidden: false, getElementById: () => null },
    pendingTick: null,
    lastInitDataContextSig: 'ctx-xauusd-m1',
    lastAppliedLiveTickRevision: 0,
    lastLivePrice: null,
    lastBidPrice: null,
    lastAskPrice: null,
    _positionLinesArr: [],
    _overlayLiveAskPriceLine: null,
    _overlayPriceLinesByDragKey: Object.create(null),
    _overlayMarkers: null,
    _overlayMarkerSource: [],
    _lastTradeHistoryMarkerScaleKey: '',
    _lastAppliedOverlayNativeSignature: '',
    _overlayPayload: { priceLines: [], markers: [], tradeHistorySegments: [] },
    _appliedOverlayPayload: { priceLines: [], markers: [], tradeHistorySegments: [] },
    activeTradeLineDrag: null,
    activeOpenPositionHold: null,
    pendingOpenPositionHold: null,
    openPositionHoldAutoScaleActive: false,
    chartTouchInteractionSuspendDepth: 0,
    verticalPricePanGestureActive: false,
    pendingHorizontalOverlayApply: false,
    pendingVerticalOverlayApply: false,
    LIVE_TICK_LINE_RETRY_LIMIT: 3,
    isHorizontalScrollMotionActive: () => false,
    cancelPendingTickFlush: () => {},
    schedulePendingTickFlush: () => {},
    normalizeMarketPriceLinePrice: (p: unknown) =>
      typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : null,
    applyTickUpdate: () => true,
    setLivePriceLine: () => true,
    selectNativeOverlayMarkers: () => [],
    clearOverlayMarkers: () => {},
    requestTradeHistoryCanvasRedraw: () => {},
    refreshOverlayDomLabels: () => {},
    hideTradeLineMagnifier: () => {},
    discardTradeLineMagnifierSources: () => {},
    postWebViewOverlayLog: () => {},
    postError: (_tag: string, err: unknown) => {
      throw err;
    },
    series: {
      createPriceLine: (opts: Record<string, any>) => {
        const record = { opts: { ...opts }, applied: [] as Array<Record<string, any>>, removed: false };
        createdLines.push(record);
        return {
          _record: record,
          applyOptions: (next: Record<string, any>) => {
            record.applied.push({ ...next });
            Object.assign(record.opts, next);
          },
        };
      },
      removePriceLine: (handle: any) => {
        if (handle && handle._record) handle._record.removed = true;
      },
    },
  };

  const api = runInNewContext(
    `${fns}; ({ applyOverlayPayload, flushPendingTick, clearOverlayPriceLines })`,
    sandbox,
  );

  // 1. Turning Ask line ON creates a single crisp 1px solid line with no floating text.
  api.applyOverlayPayload({
    priceLines: [
      {
        id: 'live-ask',
        price: 3598.21,
        color: '#EF4444',
        lineWidth: 1,
        lineStyle: 0,
        axisLabelVisible: false,
        title: '',
      },
    ],
    markers: [],
    tradeHistorySegments: [],
  });

  assert.equal(createdLines.length, 1);
  assert.equal(createdLines[0].opts.price, 3598.21);
  assert.equal(createdLines[0].opts.lineStyle, 0);
  assert.equal(createdLines[0].opts.lineWidth, 1);
  assert.equal(createdLines[0].opts.lineVisible, true);
  assert.equal(createdLines[0].opts.axisLabelVisible, false);
  assert.equal(createdLines[0].opts.title, '');
  assert.ok(sandbox._overlayLiveAskPriceLine, 'live-ask handle must be tracked for in-place tick sync');

  // 2. Live tick updates move the Ask line in place (no teardown/recreate).
  sandbox.pendingTick = {
    tick: { time: 1700000000, open: 3598.0, high: 3598.2, low: 3597.9, close: 3598.1 },
    livePrice: 3598.1,
    liveAsk: 3598.23,
    showLivePriceLine: true,
    syncLivePriceLine: true,
    dataContextSig: 'ctx-xauusd-m1',
    revision: 1,
  };
  api.flushPendingTick();

  assert.equal(createdLines.length, 1, 'live Ask tick must update in place without recreating lines');
  assert.equal(createdLines[0].opts.price, 3598.23);
  assert.equal(sandbox.lastAskPrice, 3598.23);

  // 3. Turning Ask line OFF removes the native line immediately; later ticks keep lastAskPrice
  // updated (for SELL SL/TP hold-drag) without resurrecting the hidden Ask line.
  api.applyOverlayPayload({ priceLines: [], markers: [], tradeHistorySegments: [] });
  assert.equal(createdLines[0].removed, true);
  assert.equal(sandbox._overlayLiveAskPriceLine, null);

  sandbox.pendingTick = {
    tick: { time: 1700000000, open: 3598.0, high: 3598.3, low: 3597.9, close: 3598.15 },
    livePrice: 3598.15,
    liveAsk: 3598.31,
    showLivePriceLine: true,
    syncLivePriceLine: true,
    dataContextSig: 'ctx-xauusd-m1',
    revision: 2,
  };
  api.flushPendingTick();

  assert.equal(createdLines.length, 1, 'hidden Ask line must stay removed on subsequent ticks');
  assert.equal(sandbox.lastAskPrice, 3598.31, 'lastAskPrice still stays fresh for SELL SL/TP validation');
});

test('MT5 right-price-scale Ask badge matches bearish candle color, stacks cleanly above Bid on high ranges, separates collapsed plot lines, suppresses at max minimization, and prunes cleanly when OFF', () => {
  const html = buildChartWebViewHtml();
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const web = readSource('src/features/chart/ChartScreen.web.tsx');
  const webBadge = readSource('src/features/chart/components/ChartCandleCountdownBadge.web.tsx');
  const previewCountdown = readSource('src/features/chart/preview/liveChartPreviewCountdownScript.ts');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const previewWeb = readSource('src/features/chart/preview/LiveChartPreview.web.tsx');

  // Ask line & highlight badge color matches chart bearish/MT5 coral-red (`candlesDowntrend || '#EF5350'`)
  // across native, web, and split-pane charts instead of crimson button red (`T.trading.sell.primary`).
  assert.match(native, /id: 'live-ask',[^{}]*color: resolvedChartColors\.candlesDowntrend \|\| '#EF5350'/);
  assert.doesNotMatch(native, /id: 'live-ask',[^{}]*color: T\.trading\.sell\.primary/);
  assert.match(web, /id: 'live-ask',[\s\S]*color: resolvedChartColors\.candlesDowntrend \|\| '#EF5350'/);
  assert.match(web, /askColor=\{resolvedChartColors\.candlesDowntrend \|\| '#EF5350'\}/);
  assert.match(previewNative, /id: 'live-ask',[\s\S]*color: colors\.candlesDowntrend \|\| '#EF5350'/);
  assert.match(previewWeb, /const askLineColor = colors\.candlesDowntrend \|\| '#EF5350';[\s\S]*axisLabelVisible: true,[\s\S]*axisLabelColor: askLineColor/);

  // Web & split-pane preview parity assertions.
  assert.match(web, /askPrice=\{showAskPriceLineEffective && hasLiveChartQuote/);
  assert.match(webBadge, /data-rtx5-role="market-price-scale-ask"/);
  assert.match(webBadge, /data-rtx5-role="market-ask-separated-line"/);
  assert.match(webBadge, /askColor = '#EF5350'/);
  assert.match(webBadge, /zIndex:\s*17/);
  assert.match(webBadge, /zIndex:\s*18/);
  assert.match(previewCountdown, /function renderPreviewAskPriceBadge\(\)/);
  assert.match(previewCountdown, /function isPreviewAskLineAtMaxMinimization\(\)/);
  assert.match(previewCountdown, /data-rtx5-role', 'market-price-scale-ask'/);
  assert.match(previewNative, /setPreviewAskPriceBadge\(activePreviewAskLine\.price/);

  // Minimal DOM stub for executing real WebView badge + extension + separated-line + drag-reposition functions.
  class FakeEl {
    className = '';
    textContent = '';
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    children: FakeEl[] = [];
    parentNode: FakeEl | null = null;
    clientWidth = 400;
    [key: string]: any;

    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    }
    appendChild(child: FakeEl) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child: FakeEl) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    querySelectorAll(sel: string): FakeEl[] {
      const cls = sel.replace(/^\./, '').split('.')[0];
      return this.children.filter((c) => c.className.split(/\s+/).includes(cls));
    }
    querySelector(sel: string): FakeEl | null {
      if (sel.includes(':not(')) {
        const match = sel.match(/^\.([^\s:]+):not\(\.([^\s)]+)\)$/);
        if (match) {
          return (
            this.children.find(
              (c) =>
                c.className.split(/\s+/).includes(match[1]) &&
                !c.className.split(/\s+/).includes(match[2]),
            ) || null
          );
        }
      }
      const classes = sel.split('.').filter(Boolean);
      return (
        this.children.find((c) => classes.every((cls) => c.className.split(/\s+/).includes(cls))) ||
        null
      );
    }
  }

  const fns = [
    ['resolveActiveOverlayAskLineSpec', ''],
    ['isMarketAskLineAtMaxMinimization', ''],
    ['syncOverlayLiveAskNativeLineVisibility', 'hidden'],
    ['resolveMarketAskBadgeTop', 'askY, bidY, hasVisibleBid, bidPriceRowHeight, bidBadgeHeight'],
    ['clearMarketSeparatedSpreadLines', 'layer'],
    ['hideMarketSeparatedSpreadLines', 'layer'],
    ['renderMarketSeparatedSpreadLines', 'layer, bidY, bidColor, askY, askColor, bounds'],
    ['clearMarketPriceScaleExtensions', 'layer'],
    ['removeMarketPriceScaleExtensionRole', 'layer, role'],
    ['renderMarketPriceScaleExtension', 'layer, price, color, role, forceHidden'],
    ['renderMarketPriceScaleExtensions', 'layer'],
    ['clearMarketPriceScaleBadges', 'layer'],
    ['collectMarketPriceScaleBadge', 'layer, axisMetrics, price, color, role'],
    ['renderMarketPriceScaleBadge', 'layer, badge, axisMetrics'],
    ['renderMarketPriceScaleBadges', 'layer'],
    ['repositionMarketPriceScaleDomNodes', 'layer'],
  ]
    .map(([name, args]) => `function ${name}(${args}) {${extractFunctionBody(html, name)}}`)
    .join('\n');

  const layer = new FakeEl();
  let priceToY = (price: number): number => {
    // Stretched vertical scale: 3646.55 -> y=240, 3646.66 -> y=190 (50px separation).
    return price >= 3646.6 ? 190 : 240;
  };
  let coordRange = { from: 3645.0, to: 3648.0 };
  const askNativeApplyCalls: Array<Record<string, any>> = [];

  const sandbox: Record<string, any> = {
    document: { createElement: () => new FakeEl() },
    series: { priceToCoordinate: (p: number) => priceToY(p) },
    lastRawSeriesData: [{ time: 1700000000, open: 3646.4, high: 3646.7, low: 3646.3, close: 3646.55 }],
    lastLivePrice: 3646.55,
    lastAskPrice: 3646.66,
    marketLiveColor: '#26A69A',
    barDownColor: '#EF5350',
    lastChartBackgroundColor: '#0D1117',
    _overlayLiveAskPriceLine: {
      applyOptions: (opts: Record<string, any>) => {
        askNativeApplyCalls.push({ ...opts });
      },
    },
    _overlayLiveAskColor: '#EF5350',
    _overlayLiveAskPrice: 3646.66,
    _overlayLiveAskNativeLineHidden: false,
    manualPriceScaleRangeActive: false,
    manualVerticalPanLockedRange: null,
    manualPriceScaleReferenceSpan: null,
    MT5_PRICE_SCALE_BOUND_OCTAVES: 4,
    _lastSyncedRightScaleCoordRangeKey: '',
    syntheticRightPriceScaleFallbackRange: null,
    verticalPricePanGestureActive: false,
    MARKET_PRICE_SCALE_EXTENSION_HEIGHT: 1,
    MARKET_PRICE_SCALE_BADGE_HEIGHT: 22,
    MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT: 18,
    MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT: 14,
    MARKET_LIVE_PRICE_BADGE_HEIGHT: 32,
    MARKET_PRICE_SCALE_BADGE_MIN_WIDTH: 56,
    MARKET_PRICE_SCALE_BADGE_PADDING_X: 4,
    MARKET_PRICE_SCALE_BADGE_GAP: 1,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE: 12,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT: '500',
    resolveCandleCountdownLabel: () => '00:42',
    resolveRightPriceScaleFallbackFontFamily: () => 'Roboto, sans-serif',
    resolvePrimaryPaneMetrics: () => ({
      leftAxisWidth: 0,
      paneWidth: 328,
      rightAxisWidth: 72,
      chartWidth: 400,
      plotTop: 0,
      plotHeight: 400,
    }),
    resolveMarketPriceScaleAxisMetrics: () => ({
      axisLeft: 328,
      axisWidth: 72,
      chartWidth: 400,
      plotTop: 0,
      plotBottom: 400,
      plotHeight: 400,
    }),
    formatMarketPriceScaleBadgeLabel: (p: number) => p.toFixed(2),
    resolveTradeOverlayPaneBounds: () => ({ top: 0, bottom: 400 }),
    isTradeOverlayYInsidePane: (y: number, bounds: { top: number; bottom: number } | null) =>
      !bounds || (y >= bounds.top && y <= bounds.bottom),
    resolveRightPriceScaleCoordinateRange: () => coordRange,
    isManualVerticalPanRangeLocked: () => Boolean(sandbox.manualPriceScaleRangeActive),
    renderFallbackRightPriceScaleLabels: () => true,
  };

  const api = runInNewContext(
    `${fns}; ({ renderMarketPriceScaleExtensions, renderMarketPriceScaleBadges, repositionMarketPriceScaleDomNodes })`,
    sandbox,
  );

  // 1. Stretched right price scale: Bid (y=240) and Ask (y=190) separate cleanly with MT5 coral-red #EF5350.
  api.renderMarketPriceScaleExtensions(layer);
  api.renderMarketPriceScaleBadges(layer);

  const liveBadge = layer.querySelector('.rtx5-market-price-scale-badge.rtx5-market-price-scale-badge-live');
  const askBadge = layer.querySelector('.rtx5-market-price-scale-badge.rtx5-market-price-scale-badge-ask');
  const askExt = layer.querySelector('.rtx5-market-price-scale-extension-ask');
  assert.ok(liveBadge && askBadge && askExt, 'Bid badge, Ask badge, and Ask axis extension must all render');
  assert.equal(liveBadge.style.top, '231px', 'Bid badge centered on 18px price row (240 - 9)');
  assert.equal(askBadge.style.top, '181px', 'Ask badge centered on 18px single row (190 - 9)');
  assert.equal(askBadge.style.height, '18px');
  assert.equal(askBadge.style.background, '#EF5350', 'Ask badge matches MT5 / bearish candle coral-red');
  assert.equal(askBadge._rtx5PriceRow.textContent, '3646.66');
  assert.equal(layer.querySelector('.rtx5-market-ask-separated-line'), null, 'no separated plot lines when spread >= 1px');

  // 2. Compressed right price scale (e.g., D1 or minimized range, Bid y=200, Ask y=192):
  // Bid stays pinned to 191px AND Ask stacks cleanly directly above Bid (172px, 1px gap) -- NEVER goes behind Bid.
  priceToY = (price: number) => (price >= 3646.6 ? 192 : 200);
  api.renderMarketPriceScaleExtensions(layer);
  api.renderMarketPriceScaleBadges(layer);
  assert.equal(liveBadge.style.top, '191px', 'Bid stays pinned to its true Y=200 line');
  assert.equal(askBadge.style.top, '172px', 'Ask stacks cleanly above Bid (191 - 18 - 1) instead of hiding behind Bid');
  assert.equal(askBadge.style.visibility, 'visible');
  assert.equal(askExt.style.top, '181px', 'Ask extension stays centered behind stacked Ask badge');

  // 3. High price-scale range BEFORE max minimization (10x referenceSpan < 16x ceiling, Bid y=200, Ask y=199.95):
  // Ask badge stays visible above Bid AND separated 1px Ask/Bid plot lines appear across the chart pane!
  sandbox.manualPriceScaleRangeActive = true;
  sandbox.manualPriceScaleReferenceSpan = 50;
  sandbox.manualVerticalPanLockedRange = { from: 3400, to: 3900 }; // 500 = 10x (< 800 = 16x maxSpan)
  priceToY = (price: number) => (price >= 3646.6 ? 199.95 : 200);
  api.renderMarketPriceScaleExtensions(layer);
  api.renderMarketPriceScaleBadges(layer);
  const sepBidLine = layer.querySelector('.rtx5-market-bid-separated-line');
  const sepAskLine = layer.querySelector('.rtx5-market-ask-separated-line');
  assert.ok(sepBidLine && sepAskLine, 'collapsed spread (< 1px) must render crisp separated 1px Bid & Ask plot lines');
  assert.equal(sepBidLine.style.top, '200px');
  assert.equal(sepBidLine.style.background, '#26A69A');
  assert.equal(sepBidLine.style.visibility, 'visible');
  assert.equal(sepAskLine.style.top, '198px', 'separated Ask plot line sits 2px above Bid (1px clear gap)');
  assert.equal(sepAskLine.style.background, '#EF5350');
  assert.equal(sepAskLine.style.visibility, 'visible');
  assert.equal(askBadge.style.top, '172px', 'Ask badge stays cleanly stacked above Bid at high price range');
  assert.equal(askBadge.style.visibility, 'visible');
  assert.equal(askNativeApplyCalls.length, 0, 'native Ask line stays visible below max-minimization limit');

  // Active drag frame produces the exact same stacked top & separated lines (zero jump on release).
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(askBadge.style.top, '172px');
  assert.equal(sepAskLine.style.top, '198px');
  assert.equal(sepBidLine.style.top, '200px');

  // 4. Maximally minimized price scale (hit 16x hard stop: cannot minimize further):
  // Suppress native Ask line, Ask badge, Ask extension, and separated spread lines cleanly.
  sandbox.manualVerticalPanLockedRange = { from: 3250, to: 4050 }; // 800 = 16x maxSpan
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(askNativeApplyCalls.length, 1);
  assert.deepEqual(askNativeApplyCalls[0], { lineVisible: false }, 'native Ask line hides at max minimization');
  assert.equal(askBadge.style.visibility, 'hidden', 'Ask badge hides at max minimization');
  assert.equal(askExt.style.visibility, 'hidden', 'Ask extension hides at max minimization');
  assert.equal(sepAskLine.style.visibility, 'hidden', 'separated Ask line hides at max minimization');
  assert.equal(sepBidLine.style.visibility, 'hidden', 'separated Bid line hides at max minimization');
  assert.equal(liveBadge.style.visibility, 'visible', 'Bid badge remains visible at max minimization');

  // Settled render at max minimization keeps Ask hidden while keeping cached DOM nodes ready for zoom-in.
  api.renderMarketPriceScaleExtensions(layer);
  api.renderMarketPriceScaleBadges(layer);
  assert.equal(askBadge.style.visibility, 'hidden');
  assert.equal(askExt.style.visibility, 'hidden');
  assert.equal(askNativeApplyCalls.length, 1, 'no redundant native applyOptions calls while staying at max minimization');

  // 5. Zooming back in slightly from max minimization immediately restores native Ask line, Ask badge & separated lines.
  sandbox.manualVerticalPanLockedRange = { from: 3350, to: 3950 }; // 600 = 12x (< 16x maxSpan)
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(askNativeApplyCalls.length, 2);
  assert.deepEqual(askNativeApplyCalls[1], { lineVisible: true }, 'native Ask line restores immediately on zoom-in');
  assert.equal(askBadge.style.visibility, 'visible');
  assert.equal(askBadge.style.top, '172px');
  assert.equal(askExt.style.visibility, 'visible');
  assert.equal(sepAskLine.style.visibility, 'visible');
  assert.equal(sepBidLine.style.visibility, 'visible');

  // 6. Active right-price-scale stretch off-pane clips Ask cleanly, then dragging back in restores at true coordinate.
  sandbox.manualPriceScaleRangeActive = false;
  sandbox.manualVerticalPanLockedRange = null;
  sandbox.lastAskPrice = 3647.12;
  coordRange = { from: 3646.0, to: 3646.9 };
  priceToY = (price: number) => (price >= 3647.0 ? -24 : 210);
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(askBadge.style.visibility, 'hidden', 'off-pane Ask badge hides cleanly during scale stretch');
  assert.equal(askExt.style.visibility, 'hidden', 'off-pane Ask extension hides cleanly during scale stretch');
  assert.equal(sepAskLine.style.visibility, 'hidden');
  assert.equal(askBadge._rtx5PriceRow.textContent, '3647.12', 'Ask badge keeps live price text fresh');

  coordRange = { from: 3645.5, to: 3648.0 };
  priceToY = (price: number) => (price >= 3647.0 ? 112 : 220);
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(askBadge.style.visibility, 'visible');
  assert.equal(askExt.style.visibility, 'visible');
  assert.equal(askBadge.style.top, '103px');
  assert.equal(askExt.style.top, '112px');
  assert.equal(sepAskLine.style.visibility, 'hidden', 'separated plot lines stay hidden when spread >= 1px');

  // 7. Toggling Ask line OFF prunes Ask badge, Ask extension, and separated lines without disturbing Bid badge.
  sandbox._overlayLiveAskPriceLine = null;
  sandbox._overlayLiveAskColor = null;
  sandbox._overlayLiveAskPrice = null;
  api.renderMarketPriceScaleExtensions(layer);
  api.renderMarketPriceScaleBadges(layer);
  assert.equal(layer.querySelector('.rtx5-market-price-scale-badge-ask'), null);
  assert.equal(layer.querySelector('.rtx5-market-price-scale-extension-ask'), null);
  assert.equal(layer.querySelector('.rtx5-market-ask-separated-line'), null);
  assert.equal(layer.querySelector('.rtx5-market-bid-separated-line'), null);
  assert.ok(layer.querySelector('.rtx5-market-price-scale-badge-live'), 'Bid badge remains intact');
});

test('Ask price line never hides on low price ranges, tight 1px-2.9px bearish spreads, top-edge stretching, low referenceSpan, or mid-gesture overlay deferrals', () => {
  const html = buildChartWebViewHtml();

  class FakeEl {
    className = '';
    textContent = '';
    style: Record<string, string> = {};
    attrs: Record<string, string> = {};
    children: FakeEl[] = [];
    parentNode: FakeEl | null = null;
    clientWidth = 400;
    [key: string]: any;

    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    }
    appendChild(child: FakeEl) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child: FakeEl) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    querySelectorAll(sel: string): FakeEl[] {
      const cls = sel.replace(/^\./, '').split('.')[0];
      return this.children.filter((c) => c.className.split(/\s+/).includes(cls));
    }
    querySelector(sel: string): FakeEl | null {
      if (sel.includes(':not(')) {
        const match = sel.match(/^\.([^\s:]+):not\(\.([^\s)]+)\)$/);
        if (match) {
          return (
            this.children.find(
              (c) =>
                c.className.split(/\s+/).includes(match[1]) &&
                !c.className.split(/\s+/).includes(match[2]),
            ) || null
          );
        }
      }
      const classes = sel.split('.').filter(Boolean);
      return (
        this.children.find((c) => classes.every((cls) => c.className.split(/\s+/).includes(cls))) ||
        null
      );
    }
  }

  const fns = [
    ['getMarketPriceBadgeValues', ''],
    ['isMarketPriceNearRange', 'price, range'],
    ['expandPriceRangeForMarketPriceBadges', 'range'],
    ['resolveActiveOverlayAskLineSpec', ''],
    ['isMarketAskLineAtMaxMinimization', ''],
    ['syncOverlayLiveAskNativeLineVisibility', 'hidden'],
    ['resolveMarketAskBadgeTop', 'askY, bidY, hasVisibleBid, bidPriceRowHeight, bidBadgeHeight'],
    ['clearMarketSeparatedSpreadLines', 'layer'],
    ['hideMarketSeparatedSpreadLines', 'layer'],
    ['renderMarketSeparatedSpreadLines', 'layer, bidY, bidColor, askY, askColor, bounds'],
    ['clearMarketPriceScaleExtensions', 'layer'],
    ['removeMarketPriceScaleExtensionRole', 'layer, role'],
    ['renderMarketPriceScaleExtension', 'layer, price, color, role, forceHidden'],
    ['renderMarketPriceScaleExtensions', 'layer'],
    ['clearMarketPriceScaleBadges', 'layer'],
    ['collectMarketPriceScaleBadge', 'layer, axisMetrics, price, color, role'],
    ['renderMarketPriceScaleBadge', 'layer, badge, axisMetrics'],
    ['renderMarketPriceScaleBadges', 'layer'],
    ['repositionMarketPriceScaleDomNodes', 'layer'],
    ['applyOverlayPayload', 'payload'],
  ]
    .map(([name, args]) => `function ${name}(${args}) {${extractFunctionBody(html, name)}}`)
    .join('\n');

  const layer = new FakeEl();
  const createdNativeLines: Array<Record<string, any>> = [];
  let priceToY = (price: number): number => (price >= 3598.4 ? 198.2 : 200);

  const sandbox: Record<string, any> = {
    document: { createElement: () => new FakeEl() },
    LightweightCharts: { LineStyle: { Solid: 0 } },
    series: {
      priceToCoordinate: (p: number) => priceToY(p),
      createPriceLine: (opts: Record<string, any>) => {
        const handle = { opts: { ...opts }, applyOptions: (next: Record<string, any>) => Object.assign(handle.opts, next) };
        createdNativeLines.push(handle);
        return handle;
      },
      removePriceLine: () => undefined,
    },
    lastRawSeriesData: [{ time: 1700000000, open: 3598.25, high: 3598.26, low: 3598.20, close: 3598.24 }],
    lastLivePrice: 3598.24,
    lastAskPrice: 3598.51,
    marketLiveColor: '#EF5350', // Bearish red candle matches Ask coral-red!
    barDownColor: '#EF5350',
    lastChartBackgroundColor: '#0D1117',
    _positionLinesArr: [],
    _overlayLiveAskPriceLine: null,
    _overlayLiveAskColor: null,
    _overlayLiveAskPrice: null,
    _overlayLiveAskNativeLineHidden: false,
    _overlayPayload: {
      priceLines: [
        { id: 'live-ask', price: 3598.51, color: '#EF5350', lineWidth: 1, lineStyle: 0, axisLabelVisible: false, title: '' },
      ],
      markers: [],
      tradeHistorySegments: [],
    },
    _appliedOverlayPayload: { priceLines: [], markers: [], tradeHistorySegments: [] },
    _lastAppliedOverlayNativeSignature: '',
    _overlayMarkers: null,
    manualPriceScaleRangeActive: false,
    manualVerticalPanLockedRange: null,
    manualPriceScaleReferenceSpan: null,
    MT5_PRICE_SCALE_BOUND_OCTAVES: 4,
    _lastSyncedRightScaleCoordRangeKey: '',
    syntheticRightPriceScaleFallbackRange: null,
    verticalPricePanGestureActive: false,
    pendingHorizontalOverlayApply: false,
    pendingVerticalOverlayApply: false,
    MARKET_PRICE_SCALE_EXTENSION_HEIGHT: 1,
    MARKET_PRICE_SCALE_BADGE_HEIGHT: 22,
    MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT: 18,
    MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT: 14,
    MARKET_LIVE_PRICE_BADGE_HEIGHT: 32,
    MARKET_PRICE_SCALE_BADGE_MIN_WIDTH: 56,
    MARKET_PRICE_SCALE_BADGE_PADDING_X: 4,
    MARKET_PRICE_SCALE_BADGE_GAP: 1,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE: 12,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT: '500',
    normalizePriceRange: (r: { from: number; to: number } | null) => (r && r.to > r.from ? { from: r.from, to: r.to } : null),
    getPriceRangeSpan: (r: { from: number; to: number }) => r.to - r.from,
    makePaddedPriceRange: (from: number, to: number) => ({ from: from - 0.02, to: to + 0.02 }),
    capDefaultPriceRangeToMaxLabelGap: (r: { from: number; to: number }) => r,
    resolveCandleCountdownLabel: () => '00:18',
    resolveRightPriceScaleFallbackFontFamily: () => 'Roboto, sans-serif',
    resolvePrimaryPaneMetrics: () => ({
      leftAxisWidth: 0,
      paneWidth: 328,
      rightAxisWidth: 72,
      chartWidth: 400,
      plotTop: 0,
      plotHeight: 400,
    }),
    resolveMarketPriceScaleAxisMetrics: () => ({
      axisLeft: 328,
      axisWidth: 72,
      chartWidth: 400,
      plotTop: 0,
      plotBottom: 400,
      plotHeight: 400,
    }),
    formatMarketPriceScaleBadgeLabel: (p: number) => p.toFixed(2),
    resolveTradeOverlayPaneBounds: () => ({ top: 0, bottom: 400 }),
    isTradeOverlayYInsidePane: (y: number, bounds: { top: number; bottom: number } | null) =>
      !bounds || (y >= bounds.top && y <= bounds.bottom),
    resolveRightPriceScaleCoordinateRange: () => ({ from: 3598.1, to: 3598.6 }),
    isManualVerticalPanRangeLocked: () => Boolean(sandbox.manualPriceScaleRangeActive),
    isHorizontalScrollMotionActive: () => false,
    deferHorizontalGestureDomWork: () => undefined,
    deferVerticalGestureDomWork: () => undefined,
    renderFallbackRightPriceScaleLabels: () => true,
    shouldCreateOverlayNativePriceLine: () => true,
    postError: (where: string, err: unknown) => {
      throw new Error(`${where}: ${String(err)}`);
    },
  };

  const api = runInNewContext(
    `${fns}; ({ expandPriceRangeForMarketPriceBadges, resolveActiveOverlayAskLineSpec, isMarketAskLineAtMaxMinimization, renderMarketPriceScaleExtensions, renderMarketPriceScaleBadges, repositionMarketPriceScaleDomNodes, applyOverlayPayload })`,
    sandbox,
  );

  // 1. Quiet low-range M1 candles (span 0.05 < spread 0.27): expandPriceRangeForMarketPriceBadges
  //    must expand to include Ask (even before _overlayLiveAskPriceLine is mounted) so Ask is never cropped!
  const expanded = api.expandPriceRangeForMarketPriceBadges({ from: 3598.20, to: 3598.25 });
  assert.ok(
    expanded.to >= 3598.51,
    `low-range candle span must expand to include Ask 3598.51 (got ${expanded.to})`,
  );

  // 2. Mid-gesture applyOverlayPayload after updateChartData cleared native lines still immediately
  //    recreates the single native Ask line instead of leaving Ask blank during the drag.
  sandbox.verticalPricePanGestureActive = true;
  api.applyOverlayPayload(sandbox._overlayPayload);
  assert.equal(sandbox.pendingVerticalOverlayApply, true);
  assert.equal(createdNativeLines.length, 1, 'native Ask line must recreate immediately even when trade overlay rebuild is deferred mid-gesture');
  assert.equal(sandbox._overlayLiveAskPriceLine, createdNativeLines[0]);
  sandbox.verticalPricePanGestureActive = false;

  // 3. Tight 1.8px spread on a bearish red candle (#EF5350): separated lines activate (< 3px) with a
  //    crisp 1px chart-background separator shadow so Ask never fuses into same-color Bid!
  priceToY = (price: number) => (price >= 3598.4 ? 198.2 : 200);
  api.renderMarketPriceScaleExtensions(layer);
  api.renderMarketPriceScaleBadges(layer);
  const sepBid = layer.querySelector('.rtx5-market-bid-separated-line');
  const sepAsk = layer.querySelector('.rtx5-market-ask-separated-line');
  assert.ok(sepBid && sepAsk, '1.8px tight spread must render separated Bid & Ask lines');
  assert.equal(sepAsk.style.visibility, 'visible');
  assert.equal(sepAsk.style.top, '198px');
  assert.equal(sepAsk.style.boxShadow, '0 1px 0 #0D1117', '1px chart-background gap prevents red-on-red fusion');

  // 4. Low starting manualPriceScaleReferenceSpan hitting 16x while Bid & Ask are still 6px apart:
  //    isMarketAskLineAtMaxMinimization must NOT false-hide a visibly separated Ask line!
  sandbox.manualPriceScaleRangeActive = true;
  sandbox.manualPriceScaleReferenceSpan = 0.5;
  sandbox.manualVerticalPanLockedRange = { from: 3594.0, to: 3602.0 }; // 8.0 = 16x referenceSpan
  priceToY = (price: number) => (price >= 3598.4 ? 194 : 200); // 6px apart -> visibly separated!
  assert.equal(
    api.isMarketAskLineAtMaxMinimization(),
    false,
    'low referenceSpan must never false-suppress Ask when Bid and Ask are >= 2px apart',
  );

  // 5. Stretched low price range pushing Ask near the top edge (askY=3px, bidY=80px):
  //    Ask badge clamps to top=0px (never negative/clipped by overflow:hidden), and edge-rounded
  //    askY=-1px stays cleanly visible.
  sandbox.manualPriceScaleRangeActive = false;
  sandbox.manualVerticalPanLockedRange = null;
  priceToY = (price: number) => (price >= 3598.4 ? 3 : 80);
  api.repositionMarketPriceScaleDomNodes(layer);
  const askBadge = layer.querySelector('.rtx5-market-price-scale-badge-ask');
  assert.ok(askBadge);
  assert.equal(askBadge.style.visibility, 'visible');
  assert.equal(askBadge.style.top, '0px', 'near-top Ask badge clamps to 0px instead of clipping into negative Y');

  priceToY = (price: number) => (price >= 3598.4 ? -1 : 80);
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(askBadge.style.visibility, 'visible', 'subpixel top-edge rounding (-1px) keeps Ask badge visible');
  assert.equal(askBadge.style.top, '0px');
});

test('right-axis Bid & Ask badges switch to readable dark text on white/yellow/bright candles and update dynamically on bull/bear flips', () => {
  const html = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const previewScript = readSource('src/features/chart/preview/liveChartPreviewCountdownScript.ts');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const webBadge = readSource('src/features/chart/components/ChartCandleCountdownBadge.web.tsx');

  // Verify pure ASCII on Chart WebView HTML, preview native, and preview countdown script.
  assert.equal(/[^\x00-\x7F]/.test(html), false, 'ChartWebViewHtml.ts must stay 100% pure ASCII');
  assert.equal(/[^\x00-\x7F]/.test(previewScript), false, 'liveChartPreviewCountdownScript.ts must stay 100% pure ASCII');
  assert.equal(/[^\x00-\x7F]/.test(previewNative), false, 'LiveChartPreview.native.tsx must stay 100% pure ASCII');

  class FakeEl {
    className = '';
    textContent = '';
    style: Record<string, string> = {};
    children: FakeEl[] = [];
    parentNode: FakeEl | null = null;
    attributes: Record<string, string> = {};
    [key: string]: any;
    setAttribute(k: string, v: string) {
      this.attributes[k] = v;
    }
    appendChild(child: FakeEl) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child: FakeEl) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    querySelectorAll(sel: string): FakeEl[] {
      const cls = sel.replace(/^\./, '').split('.')[0];
      return this.children.filter((c) => c.className.split(/\s+/).includes(cls));
    }
    querySelector(sel: string): FakeEl | null {
      const classes = sel.split('.').filter(Boolean);
      return (
        this.children.find((c) => classes.every((cls) => c.className.split(/\s+/).includes(cls))) ||
        null
      );
    }
  }

  const fns = [
    ['computeCandleLuminance', 'color'],
    ['resolveMarketPriceBadgeTextColor', 'bgColor'],
    ['resolveMarketPriceBadgeBoxShadow', 'role, badgeColor, chartBgColor'],
    ['resolveActiveOverlayAskLineSpec', ''],
    ['isMarketAskLineAtMaxMinimization', ''],
    ['syncOverlayLiveAskNativeLineVisibility', 'hidden'],
    ['resolveMarketAskBadgeTop', 'askY, bidY, hasVisibleBid, bidPriceRowHeight, bidBadgeHeight, bounds'],
    ['clearMarketPriceScaleBadges', 'layer'],
    ['collectMarketPriceScaleBadge', 'layer, axisMetrics, price, color, role'],
    ['renderMarketPriceScaleBadge', 'layer, badge, axisMetrics'],
    ['renderMarketPriceScaleBadges', 'layer'],
    ['repositionMarketPriceScaleDomNodes', 'layer'],
  ]
    .map(([name, args]) => `function ${name}(${args}) {${extractFunctionBody(html, name)}}`)
    .join('\n');

  const layer = new FakeEl();
  const sandbox: Record<string, any> = {
    document: { createElement: () => new FakeEl() },
    series: { priceToCoordinate: (p: number) => (p >= 3613.2 ? 180 : 210) },
    lastRawSeriesData: [{ time: 1700000000, open: 3612.77, high: 3613.34, low: 3612.44, close: 3613.11 }],
    lastLivePrice: 3613.11,
    lastAskPrice: 3613.23,
    marketLiveColor: '#FFFFFF', // Dark theme "White and Blue" bullish candle
    barDownColor: '#2563EB',
    lastChartBackgroundColor: '#121212',
    _overlayLiveAskPriceLine: { applyOptions: () => {} },
    _overlayLiveAskColor: '#2563EB',
    _overlayLiveAskPrice: 3613.23,
    _overlayLiveAskNativeLineHidden: false,
    manualPriceScaleRangeActive: false,
    manualVerticalPanLockedRange: null,
    manualPriceScaleReferenceSpan: null,
    MT5_PRICE_SCALE_BOUND_OCTAVES: 4,
    _lastSyncedRightScaleCoordRangeKey: '',
    syntheticRightPriceScaleFallbackRange: null,
    verticalPricePanGestureActive: false,
    MARKET_PRICE_SCALE_BADGE_HEIGHT: 22,
    MARKET_LIVE_PRICE_BADGE_PRICE_ROW_HEIGHT: 18,
    MARKET_LIVE_PRICE_BADGE_COUNTDOWN_ROW_HEIGHT: 14,
    MARKET_LIVE_PRICE_BADGE_HEIGHT: 32,
    MARKET_PRICE_SCALE_BADGE_MIN_WIDTH: 56,
    MARKET_PRICE_SCALE_BADGE_PADDING_X: 4,
    MARKET_PRICE_SCALE_BADGE_GAP: 1,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE: 12,
    RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT: '500',
    resolveCandleCountdownLabel: () => '00:25',
    resolveRightPriceScaleFallbackFontFamily: () => 'Roboto, sans-serif',
    resolveMarketPriceScaleAxisMetrics: () => ({
      axisLeft: 328,
      axisWidth: 72,
      chartWidth: 400,
      plotTop: 0,
      plotBottom: 400,
      plotHeight: 400,
    }),
    formatMarketPriceScaleBadgeLabel: (p: number) => p.toFixed(2),
    resolveTradeOverlayPaneBounds: () => ({ top: 0, bottom: 400 }),
    isTradeOverlayYInsidePane: () => true,
    resolveRightPriceScaleCoordinateRange: () => ({ from: 3600, to: 3620 }),
    isManualVerticalPanRangeLocked: () => false,
    renderFallbackRightPriceScaleLabels: () => true,
    hideMarketSeparatedSpreadLines: () => {},
    clearMarketSeparatedSpreadLines: () => {},
    renderMarketSeparatedSpreadLines: () => {},
    renderMarketPriceScaleExtensions: () => {},
  };

  const api = runInNewContext(
    `${fns}; ({ resolveMarketPriceBadgeTextColor, resolveMarketPriceBadgeBoxShadow, renderMarketPriceScaleBadges, repositionMarketPriceScaleDomNodes })`,
    sandbox,
  );

  // 1. Dark theme "White and Blue" bullish candle (#FFFFFF): text MUST be #0F172A (never #FFFFFF!)
  api.renderMarketPriceScaleBadges(layer);
  const liveBadge = layer.querySelector('.rtx5-market-price-scale-badge.rtx5-market-price-scale-badge-live');
  const askBadge = layer.querySelector('.rtx5-market-price-scale-badge.rtx5-market-price-scale-badge-ask');
  assert.ok(liveBadge && askBadge);
  assert.equal(liveBadge.style.background, '#FFFFFF');
  assert.equal(liveBadge.style.color, '#0F172A', 'white bullish Bid badge must use dark text so price is clearly visible');
  assert.equal(askBadge.style.background, '#2563EB');
  assert.equal(askBadge.style.color, '#FFFFFF', 'blue Ask badge must keep crisp white text');

  // 2. Candle flips bearish (#2563EB) during live reposition -> Bid text flips back to #FFFFFF
  sandbox.marketLiveColor = '#2563EB';
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(liveBadge.style.background, '#2563EB');
  assert.equal(liveBadge.style.color, '#FFFFFF');

  // 3. Candle flips bullish again (#FFFFFF) during live reposition -> Bid text flips immediately to #0F172A
  sandbox.marketLiveColor = '#FFFFFF';
  api.repositionMarketPriceScaleDomNodes(layer);
  assert.equal(liveBadge.style.background, '#FFFFFF');
  assert.equal(liveBadge.style.color, '#0F172A');

  // 4. Yellow and Black (#FACC15) -> dark text; Green and Red (#26A69A, #EF5350) -> white text
  assert.equal(api.resolveMarketPriceBadgeTextColor('#FACC15'), '#0F172A');
  assert.equal(api.resolveMarketPriceBadgeTextColor('#26A69A'), '#FFFFFF');
  assert.equal(api.resolveMarketPriceBadgeTextColor('#EF5350'), '#FFFFFF');
  assert.equal(api.resolveMarketPriceBadgeTextColor('#111827'), '#FFFFFF');

  // 5. Same-color canvas contrast outline: White badge on Light #FFFFFF canvas & Black #111827 badge on Dark #121212 canvas
  assert.match(api.resolveMarketPriceBadgeBoxShadow('live', '#FFFFFF', '#FFFFFF'), /inset 0 0 0 1px rgba\(15,23,42,0\.28\)/);
  assert.match(api.resolveMarketPriceBadgeBoxShadow('live', '#111827', '#121212'), /inset 0 0 0 1px rgba\(148,163,184,0\.48\)/);

  // 6. Preview & Web badge files also dynamically compute badge text contrast
  assert.match(previewScript, /resolvePreviewPriceBadgeTextColor\(nextBg\)/);
  assert.match(previewScript, /resolvePreviewPriceBadgeTextColor\(nextAskBg\)/);
  assert.match(previewNative, /axisLabelTextColor:\s*resolvePreviewNativeAxisLabelTextColor\(/);
  assert.match(webBadge, /resolveWebBadgeTextColor\(bidColor\)/);
  assert.match(webBadge, /resolveWebBadgeTextColor\(resolvedAskColor\)/);
});

test('Ask price line never hides intermittently across quote pauses, context switches, Bid-line OFF, mid-gesture open positions, or missed overlay syncs', () => {
  const html = buildChartWebViewHtml();
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewNative = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  // 1. Native ChartScreen contracts:
  //    - hasActiveOverlayAskLine uses symbol-scoped resolvedOverlayAskPrice without hasLiveChartQuote veto
  //    - warm/hidden/cold context transitions clear overlay resync sig so live-ask is always re-pushed
  //    - live ticks forward showAskPriceLine + askLineColor with active-symbol Ask fallback
  assert.match(
    native,
    /const hasActiveOverlayAskLine =\s*showAskPriceLineEffective && resolvedOverlayAskPrice !== null && resolvedOverlayAskPrice > 0;/,
  );
  assert.doesNotMatch(
    native,
    /const hasActiveOverlayAskLine =\s*showAskPriceLineEffective && hasLiveChartQuote/,
  );
  assert.match(native, /showAskPriceLine:\s*showAskPriceLineRef\.current/);
  assert.match(native, /askLineColor:\s*resolvedChartColors\.candlesDowntrend \|\| '#EF5350'/);
  assert.match(native, /ensureOverlayLiveAskPriceLine/);
  assert.match(native, /paintedContextTransitioned[\s\S]{0,300}lastInjectedOverlayResyncSigRef\.current = ''/);

  // 2. Split-pane preview retains last valid Ask price across transient quote pauses
  //    and resets it cleanly when symbol or broker scope changes.
  assert.match(previewNative, /const lastPreviewAskPriceRef = useRef<number \| null>\(null\);/);
  assert.match(previewNative, /lastPreviewAskPriceRef\.current = null;/);

  // 3. WebView runtime behavior tests via extracted real functions:
  const extractFunction = (source: string, name: string): string => {
    const signature = `function ${name}(`;
    const start = source.indexOf(signature);
    assert.notEqual(start, -1, `Expected to find ${signature}`);
    const openBrace = source.indexOf('{', start);
    return `${source.slice(start, openBrace)}{${extractFunctionBody(source, name)}}`;
  };
  const fns = [
    extractFunction(html, 'normalizeMarketPriceLinePrice'),
    extractFunction(html, 'pickLivePriceColor'),
    extractFunction(html, 'makeMarketPriceLineOptions'),
    extractFunction(html, 'removeMarketPriceLine'),
    extractFunction(html, 'createMarketPriceLine'),
    extractFunction(html, 'resolveActiveOverlayAskLineSpec'),
    extractFunction(html, 'syncOverlayLiveAskNativeLineVisibility'),
    extractFunction(html, 'ensureOverlayLiveAskPriceLine'),
    extractFunction(html, 'removeOverlayLiveAskPriceLine'),
    extractFunction(html, 'setLivePriceLine'),
    extractFunction(html, 'flushPendingTick'),
    extractFunction(html, 'isTradeOverlayScaleLine'),
    extractFunction(html, 'shouldCreateOverlayNativePriceLine'),
    extractFunction(html, 'countOverlayNativePriceLines'),
    extractFunction(html, 'buildOverlayNativeLineSignature'),
    extractFunction(html, 'selectNativeOverlayMarkers'),
    extractFunction(html, 'applyOverlayPayload'),
    extractFunction(html, 'setChartOverlays'),
  ].join('\n');

  const createdLines: Array<Record<string, any>> = [];
  const removedLines: Array<Record<string, any>> = [];
  const sandbox: Record<string, any> = {
    LightweightCharts: { LineStyle: { Solid: 0, Dotted: 1, Dashed: 2 } },
    chartRuntimeActive: true,
    document: { hidden: false },
    pendingTick: null,
    lastInitDataContextSig: 'acct:XAUUSD:M5',
    lastAppliedLiveTickRevision: 0,
    LIVE_TICK_LINE_RETRY_LIMIT: 2,
    lastLivePrice: 3610.0,
    lastBidPrice: 3610.0,
    lastAskPrice: 3610.25,
    marketLiveColor: '#26A69A',
    marketPriceLinesVisible: true,
    barDownColor: '#EF5350',
    barUpColor: '#26A69A',
    seriesType: 'candlestick',
    _liveBar: null,
    bidPriceLine: null,
    askPriceLine: null,
    lastRawSeriesData: [{ time: 1700000000, open: 3609, high: 3611, low: 3608, close: 3610 }],
    _positionLinesArr: [],
    _overlayLiveAskPriceLine: null,
    _overlayLiveAskColor: null,
    _overlayLiveAskPrice: null,
    _overlayLiveAskNativeLineHidden: false,
    _overlayPriceLinesByDragKey: Object.create(null),
    _overlayPayload: { priceLines: [], markers: [], tradeHistorySegments: [] },
    _appliedOverlayPayload: { priceLines: [], markers: [], tradeHistorySegments: [] },
    _lastAppliedOverlayNativeSignature: '',
    _overlayMarkers: null,
    _overlayMarkerSource: [],
    _lastTradeHistoryMarkerScaleKey: '',
    activeTradeLineDrag: null,
    verticalPricePanGestureActive: false,
    pendingHorizontalOverlayApply: false,
    pendingVerticalOverlayApply: false,
    CHART_DEBUG_LOGS: false,
    _horizontalScrollMotion: false,
    isHorizontalScrollMotionActive: () => sandbox._horizontalScrollMotion,
    isChartOverlayWriteContextCurrent: (sig: string) => !sig || sig === sandbox.lastInitDataContextSig,
    preserveActiveTradeLineDragPayload: (p: any) => p,
    deferHorizontalGestureDomWork: () => {},
    deferVerticalGestureDomWork: () => {},
    scheduleTradeLineDragDomRefresh: () => {},
    schedulePriceScaleHealthCheck: () => {},
    requestTradeHistoryCanvasRedraw: () => {},
    refreshOverlayDomLabels: () => {},
    clearOverlayPriceLines: () => {
      for (const h of sandbox._positionLinesArr) removedLines.push(h);
      sandbox._positionLinesArr = [];
      sandbox._overlayLiveAskPriceLine = null;
      sandbox._overlayLiveAskColor = null;
      sandbox._overlayLiveAskPrice = null;
      sandbox._overlayLiveAskNativeLineHidden = false;
      sandbox._lastAppliedOverlayNativeSignature = '';
    },
    clearOverlayMarkers: () => {
      sandbox._overlayMarkers = null;
      sandbox._overlayMarkerSource = [];
    },
    cancelPendingTickFlush: () => {},
    schedulePendingTickFlush: () => {},
    scheduleMarketPriceScaleDomOnly: () => {},
    ensureMarketPriceBadgesVisible: () => {},
    renderFallbackRightPriceScaleLabels: () => {},
    trackMarketPriceLine: () => {},
    untrackMarketPriceLine: () => {},
    applyTickUpdate: () => true,
    isMarketAskLineAtMaxMinimization: () => false,
    postError: (ctx: string, err: unknown) => {
      throw new Error(`Unexpected WebView postError(${ctx}): ${String(err)}`);
    },
    postWebViewOverlayLog: () => {},
    series: {
      createPriceLine(opts: Record<string, any>) {
        const handle: Record<string, any> = {
          opts: { ...opts },
          applyOptions(patch: Record<string, any>) {
            Object.assign(handle.opts, patch);
          },
        };
        createdLines.push(handle);
        return handle;
      },
      removePriceLine(handle: Record<string, any>) {
        removedLines.push(handle);
      },
    },
  };

  const api = runInNewContext(
    `${fns}; ({ flushPendingTick, setLivePriceLine, applyOverlayPayload, setChartOverlays, ensureOverlayLiveAskPriceLine, removeOverlayLiveAskPriceLine })`,
    sandbox,
  );

  // Case A: flushPendingTick with showAskPriceLine:true self-heals a missing Ask line.
  sandbox.pendingTick = {
    tick: { time: 1700000060, open: 3610, high: 3611, low: 3609.5, close: 3610.1 },
    dataContextSig: 'acct:XAUUSD:M5',
    livePrice: 3610.1,
    liveAsk: 3610.35,
    syncLivePriceLine: true,
    showLivePriceLine: true,
    hasShowAskPriceLineFlag: true,
    showAskPriceLine: true,
    askLineColor: '#EF5350',
    revision: 1,
  };
  api.flushPendingTick();
  assert.ok(sandbox._overlayLiveAskPriceLine, 'flushPendingTick must self-heal missing Ask handle when showAskPriceLine is true');
  assert.equal(sandbox._overlayLiveAskPriceLine.opts.price, 3610.35);
  assert.equal(sandbox._overlayLiveAskPriceLine.opts.color, '#EF5350');
  assert.equal(sandbox._overlayLiveAskPriceLine.opts.lineVisible, true);

  // Case B: turning Bid "Show live price line" OFF (setLivePriceLine(null)) must NOT wipe lastAskPrice while Ask is active.
  api.setLivePriceLine(null);
  assert.equal(sandbox.lastAskPrice, 3610.35, 'setLivePriceLine(null) must preserve lastAskPrice when Ask line is active');
  assert.ok(sandbox._overlayLiveAskPriceLine, 'Ask line handle must remain active when Bid line is turned OFF');

  // Case C: mid-gesture applyOverlayPayload recreates a missing Ask line even when open position lines already exist.
  const openPosHandle = { opts: { price: 3605 } };
  sandbox._positionLinesArr = [openPosHandle];
  sandbox._overlayLiveAskPriceLine = null;
  sandbox._horizontalScrollMotion = true;
  api.applyOverlayPayload({
    priceLines: [
      { id: 'open-1', price: 3605, color: '#2962FF', lineWidth: 1, lineStyle: 2, labelPlacement: 'line' },
      { id: 'live-ask', price: 3610.35, color: '#EF5350', lineWidth: 1, lineStyle: 0 },
    ],
    markers: [],
    tradeHistorySegments: [],
  });
  assert.ok(sandbox._overlayLiveAskPriceLine, 'mid-gesture applyOverlayPayload must recreate Ask even when open position lines exist');
  assert.equal(sandbox._overlayLiveAskPriceLine.opts.price, 3610.35);

  // Case D: setChartOverlays during active horizontal scroll still creates missing Ask immediately.
  sandbox._overlayLiveAskPriceLine = null;
  api.setChartOverlays(
    {
      priceLines: [
        { id: 'open-1', price: 3605, color: '#2962FF', lineWidth: 1, lineStyle: 2, labelPlacement: 'line' },
        { id: 'live-ask', price: 3610.42, color: '#EF5350', lineWidth: 1, lineStyle: 0 },
      ],
      markers: [],
      tradeHistorySegments: [],
    },
    'acct:XAUUSD:M5',
  );
  assert.ok(sandbox._overlayLiveAskPriceLine, 'setChartOverlays during scroll gesture must recreate missing Ask immediately');

  // Case E: applyOverlayPayload must NOT short-circuit when signature matches but _overlayLiveAskPriceLine handle is null.
  sandbox._horizontalScrollMotion = false;
  const askPayload = {
    priceLines: [{ id: 'live-ask', price: 3610.55, color: '#EF5350', lineWidth: 1, lineStyle: 0 }],
    markers: [],
    tradeHistorySegments: [],
  };
  api.applyOverlayPayload(askPayload);
  assert.ok(sandbox._overlayLiveAskPriceLine);
  const matchingSig = sandbox._lastAppliedOverlayNativeSignature;
  // Simulate an untracked handle loss while keeping signature & line count identical.
  sandbox._overlayLiveAskPriceLine = null;
  sandbox._lastAppliedOverlayNativeSignature = matchingSig;
  api.applyOverlayPayload(askPayload);
  assert.ok(sandbox._overlayLiveAskPriceLine, 'liveAskHandleMatches guard must force recreate when Ask handle is missing');

  // Case F: flushPendingTick with showAskPriceLine:false removes the Ask line cleanly.
  sandbox.pendingTick = {
    tick: { time: 1700000120, open: 3610.1, high: 3611.2, low: 3610, close: 3610.2 },
    dataContextSig: 'acct:XAUUSD:M5',
    livePrice: 3610.2,
    liveAsk: 3610.6,
    syncLivePriceLine: true,
    showLivePriceLine: true,
    hasShowAskPriceLineFlag: true,
    showAskPriceLine: false,
    askLineColor: '#EF5350',
    revision: 2,
  };
  api.flushPendingTick();
  assert.equal(sandbox._overlayLiveAskPriceLine, null, 'flushPendingTick with showAskPriceLine:false must remove Ask handle cleanly');
});
