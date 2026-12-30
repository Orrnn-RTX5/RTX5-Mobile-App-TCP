// =============================================================================
// FILE: tests/chart/limitOrderMarketParityAndCrossTfDrawings.test.ts
// PURPOSE: Regression tests covering:
//   1. Limit & Pending Order placement with SL/TP across all 6 pending order types
//      (EUR/USD Sell Limit / Buy Limit, stopsLevel safety, fresh quotes, inline
//      validation banner on Chart Trade Sheet, Android PendingPriceField typing &
//      first-tap stepping, and metadata-eviction fallback).
//   2. Market Order displayed-vs-execution price parity (slash symbol spread-shaping
//      normalization EUR/USD -> EURUSD, Android Market Execution live Bid/Ask strip,
//      and Chart One-Click Instant Execution price/deviation forwarding).
//   3. Cross-timeframe chart drawings visible across ALL 9 standard timeframes
//      (M1, M5, M15, M30, H1, H4, D1, W1, MN) for all symbols without duplication,
//      weekend-gap-resilient coordinate projection, and pure-ASCII / valid JS WebView.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  isPendingChartTradeValid,
  resolveChartTradeLevelColors,
  resolveDraggedPendingOrderType,
  resolveVisiblePendingOrderPrice,
  resolveVisibleStopLimitPrice,
} from '../../src/features/chart/chartTradeOrderUtils';
import {
  defaultPendingPrice,
  pendingMinimumDistance,
  roundPendingPrice,
  validatePendingOrder,
} from '../../src/domain/pendingOrders';
import {
  applySpreadMarkupFromMap,
  buildSpreadMarkupMap,
  normalizeSpreadMarkupSymbol,
} from '../../src/market/spreadMarkup';
import { resolveVisibleTradeStopPreviewPrice } from '../../src/features/chart/ChartScreen.constants';
import { buildChartMarketOrderPayload } from '../../src/features/chart/chartTradeActions';
import {
  expandChartDrawingsForSplitWindows,
  isChartDrawingForWindowContext,
  isChartDrawingForWindowPane,
} from '../../src/features/chart/chartWindowDrawingScope';
import {
  getChartDrawingBucketKey,
  type PersistedChartDrawing,
} from '../../src/features/chart/drawingPersistence';
import { ENHANCED_DRAWING_TOOLS_JS } from '../../src/features/chart/plugins/enhancedDrawingToolsString';
import { extractFunctionBody } from '../support/chartSourceTestUtils';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8').replace(/\r\n/g, '\n');

const ALL_9_TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN'] as const;

// -----------------------------------------------------------------------------
// 1. Limit & Pending Order Placement with SL/TP (Chart Trade Sheet + Order Ticket)
// -----------------------------------------------------------------------------

test('Issue A: resolveVisibleTradeStopPreviewPrice never collapses SL/TP inside stopsLevel on tight M1 EUR/USD ranges', () => {
  const digits = 5;
  const point = 0.00001;
  const stopsLevel = 30; // 30 points = 0.00030
  const minStopStep = pendingMinimumDistance({ digits, stopsLevel }) + point; // 0.00031
  const round = (v: number) => roundPendingPrice(v, { digits, tickSize: point });

  // Tight M1 EUR/USD visible range where Sell Limit entry (1.06350) sits close to upperBound (1.06390):
  // paddedDirectionalRoom < minStopStep, while fullDirectionalRoom (0.00040) >= minStopStep.
  const entryPrice = 1.06350;
  const visibleRange = { from: 1.06150, to: 1.06390 };

  const seededSl = resolveVisibleTradeStopPreviewPrice(
    'sl',
    entryPrice,
    'sell',
    Math.max(0.00050, minStopStep),
    minStopStep,
    visibleRange,
    round,
  );
  const seededTp = resolveVisibleTradeStopPreviewPrice(
    'tp',
    entryPrice,
    'sell',
    Math.max(0.00050, minStopStep),
    minStopStep,
    visibleRange,
    round,
  );

  assert.ok(seededSl > entryPrice + 0.00030, `Sell Limit SL (${seededSl}) must exceed entry + stopsLevel`);
  assert.ok(seededTp < entryPrice - 0.00030, `Sell Limit TP (${seededTp}) must be below entry - stopsLevel`);

  // Validate full EUR/USD Sell Limit with those seeded SL & TP against live Bid/Ask:
  const err = validatePendingOrder({
    type: 'sell_limit',
    price: entryPrice,
    sl: seededSl,
    tp: seededTp,
    bid: 1.06281,
    ask: 1.06283,
    digits,
    tickSize: point,
    stopsLevel,
  });
  assert.equal(err, null, `Seeded EUR/USD Sell Limit with SL/TP must be valid, got: ${err}`);
});

test('Issue A: all 6 pending order types validate cleanly on EUR/USD with adjusted SL and TP', () => {
  const bid = 1.06281;
  const ask = 1.06283;
  const rules = { digits: 5, tickSize: 0.00001, stopsLevel: 20 };
  const step = 0.00001;
  const stopDist = pendingMinimumDistance(rules) + step * 5; // 25 pts

  const pendingTypes = [
    'buy_limit',
    'sell_limit',
    'buy_stop',
    'sell_stop',
    'buy_stop_limit',
    'sell_stop_limit',
  ] as const;

  for (const type of pendingTypes) {
    const price = defaultPendingPrice(type, bid, ask, rules);
    const isBuy = type.startsWith('buy');
    const isStopLimit = type.endsWith('_stop_limit');
    const priceLimit = isStopLimit
      ? roundPendingPrice(price + (isBuy ? -stopDist : stopDist), rules)
      : undefined;
    const entry = isStopLimit ? priceLimit! : price;
    const sl = roundPendingPrice(entry + (isBuy ? -stopDist : stopDist), rules);
    const tp = roundPendingPrice(entry + (isBuy ? stopDist : -stopDist), rules);

    const err = validatePendingOrder({
      type,
      price,
      priceLimit,
      sl,
      tp,
      bid,
      ask,
      ...rules,
    });
    assert.equal(err, null, `${type} with adjusted SL/TP must pass validation, got: ${err}`);
  }
});

test('Issue A: Chart Trade Sheet & Order Ticket wire inline validation banner, stopsLevel seeding, focused decimal typing, and metadata fallback', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const tradeFeatureSrc = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const pendingFieldsSrc = readSource('src/features/trade/PendingOrderFields.tsx');
  const ticketSrc = readSource('src/features/trade/OrderTicketScreen.tsx');

  // ChartScreen resolves freshest pending quote, stopsLevel-aware preview step, inline validation, and fallback digits/stopsLevel
  assert.match(chartSrc, /latestStoreQuoteForPending = getCurrentLiveQuoteSnapshot\(chartSymbol\)/);
  assert.match(chartSrc, /const minimumStopStep = Math\.max\(safeStep, minStopDistance \+ safeStep\)/);
  assert.match(chartSrc, /const chartPendingOrderValidationError = useMemo\(/);
  assert.match(chartSrc, /resolvedPendingDigits/);
  assert.match(chartSrc, /resolvedPendingStopsLevel/);

  // ChartTradeFeature renders inline validation alert above Place in both sheet layouts
  const alertMatches = tradeFeatureSrc.match(/sheet\.chartPendingOrderValidationError/g) ?? [];
  assert.ok(alertMatches.length >= 4, 'ChartTradeFeature must render inline pending validation warning in both sheet layouts');

  // Android PendingPriceField preserves active keystrokes via focusedRef and seeds cleanly on first +/- tap
  assert.match(pendingFieldsSrc, /const focusedRef = useRef\(false\)/);
  assert.match(pendingFieldsSrc, /if \(focusedRef\.current\) return;/);
  assert.match(pendingFieldsSrc, /if \(value <= 0 && seed > 0\)/);
  assert.match(pendingFieldsSrc, /Math\.max\(pendingMinimumDistance\(props\.rules\) \+ step, step \* 10\)/);

  // OrderTicketScreen passes live symbol & active props to PendingOrderFields and falls back when metadata is absent
  assert.match(ticketSrc, /<PendingOrderFields[\s\S]*symbol=\{symbol\}[\s\S]*active=\{isScreenFocused\}/);
  assert.match(ticketSrc, /const resolvedPendingDigits =/);
  assert.match(ticketSrc, /const resolvedPendingStopsLevel =/);
});

// -----------------------------------------------------------------------------
// 2. Market Order Displayed Price vs Execution Price Parity
// -----------------------------------------------------------------------------

test('Issue B: normalizeSpreadMarkupSymbol matches slash symbols (EUR/USD) to catalog spread shaping (EURUSD)', () => {
  assert.equal(normalizeSpreadMarkupSymbol('EUR/USD'), 'EURUSD');
  assert.equal(normalizeSpreadMarkupSymbol(' eur/usd '), 'EURUSD');
  assert.equal(normalizeSpreadMarkupSymbol('EURUSD'), 'EURUSD');
  assert.equal(normalizeSpreadMarkupSymbol('EURUSD.pro'), 'EURUSD.PRO');
  assert.equal(normalizeSpreadMarkupSymbol('XAU/USD'), 'XAUUSD');

  // Simulate broker catalog keyed by EURUSD with 24pt account group spread markup
  // while incoming route/tick uses slash format "EUR/USD".
  const map = buildSpreadMarkupMap([
    {
      symbol: 'EURUSD',
      digits: 5,
      tickSize: 0.00001,
      spreadMarkup: 24,
    },
  ]);

  const rawQuote = { bid: 1.06281, ask: 1.06283 };
  const shapedSlash = applySpreadMarkupFromMap('EUR/USD', rawQuote, map);
  const shapedCanonical = applySpreadMarkupFromMap('EURUSD', rawQuote, map);

  assert.equal(shapedSlash.bid, shapedCanonical.bid);
  assert.equal(shapedSlash.ask, shapedCanonical.ask);
  assert.ok(shapedSlash.bid < rawQuote.bid, 'EUR/USD must receive account Bid spread shaping');
  assert.ok(shapedSlash.ask > rawQuote.ask, 'EUR/USD must receive account Ask spread shaping');
  assert.equal(shapedSlash.rawBid, 1.06281);
  assert.equal(shapedSlash.rawAsk, 1.06283);
});

test('Issue B: Android OrderTicket displays live 33ms Bid/Ask strip and Chart One-Click forwards Instant Execution reference price', () => {
  const ticketSrc = readSource('src/features/trade/OrderTicketScreen.tsx');
  assert.match(ticketSrc, /const AndroidMarketBidAskStrip = memo\(/);
  assert.match(ticketSrc, /testID="order-ticket-android-live-bid-ask"/);
  assert.match(ticketSrc, /useLiveQuoteSnapshot\(symbol, active, 33\)/);

  // buildChartMarketOrderPayload forwards instant execution price/deviation cleanly
  const instantPayload = buildChartMarketOrderPayload({
    accountLogin: 200074,
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.5,
    executionMode: 'instant',
    price: 1.06258,
    deviation: 0,
  });
  assert.equal(instantPayload.executionMode, 'instant');
  assert.equal(instantPayload.price, 1.06258);
  assert.equal(instantPayload.deviation, 0);

  // Normal market order omits instant-only fields
  const marketPayload = buildChartMarketOrderPayload({
    accountLogin: 200074,
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.5,
  });
  assert.equal('executionMode' in marketPayload, false);
  assert.equal('price' in marketPayload, false);

  const handlerSrc = readSource('src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts');
  assert.match(handlerSrc, /resolveInstrumentExecutionMode\(cachedMeta\)/);
  assert.match(handlerSrc, /executionMode:\s*'instant'/);
});

// -----------------------------------------------------------------------------
// 3. Cross-Timeframe Chart Drawings Across All 9 Timeframes & All Symbols
// -----------------------------------------------------------------------------

test('Issue C: drawings created on ANY timeframe appear on ALL 9 timeframes (M1..MN) for the same symbol and stay isolated per symbol', () => {
  const symbols = ['EURUSD', 'EUR/USD', 'XAUUSD', 'BTCUSD', 'US30Cash', 'EURUSD.pro'] as const;

  for (const sym of symbols) {
    for (const drawnTf of ALL_9_TIMEFRAMES) {
      const drawing: PersistedChartDrawing = {
        id: `trend-${sym}-${drawnTf}`,
        kind: 'trendline',
        symbol: sym,
        timeframe: drawnTf,
        label: `Trend ${drawnTf}`,
        hidden: false,
        points: [
          { time: 1_700_000_000, price: 1.062, paneId: 'main' },
          { time: 1_700_003_600, price: 1.065, paneId: 'main' },
        ],
      };

      for (const viewedTf of ALL_9_TIMEFRAMES) {
        assert.equal(
          isChartDrawingForWindowContext(drawing, sym, viewedTf),
          true,
          `${sym} drawing from ${drawnTf} must be visible on ${viewedTf}`,
        );
      }

      // Slash variant EUR/USD must match EURUSD across all 9 timeframes
      if (sym === 'EUR/USD') {
        for (const viewedTf of ALL_9_TIMEFRAMES) {
          assert.equal(
            isChartDrawingForWindowContext(drawing, 'EURUSD', viewedTf),
            true,
            `EUR/USD drawing from ${drawnTf} must also match EURUSD on ${viewedTf}`,
          );
        }
      }

      // Different symbol must NEVER show this drawing
      const otherSym = sym.startsWith('XAU') ? 'EURUSD' : 'XAUUSD';
      assert.equal(
        isChartDrawingForWindowContext(drawing, otherSym, drawnTf),
        false,
        `${sym} drawing must NOT leak onto ${otherSym}`,
      );
    }
  }

  // Split windows on different timeframes of the same symbol (e.g., EURUSD M1 + EURUSD H1)
  // both receive independent clones of the EURUSD drawing.
  const h1Drawing: PersistedChartDrawing = {
    id: 'h1-line',
    kind: 'trendline',
    symbol: 'EURUSD',
    timeframe: 'H1',
    label: 'H1 Trend',
    hidden: false,
    points: [
      { time: 1_700_000_000, price: 1.06, paneId: 'main' },
      { time: 1_700_010_800, price: 1.07, paneId: 'main' },
    ],
  };
  const splitPanes = [
    { id: 'pane-m1', symbol: 'EURUSD', timeframe: 'M1' },
    { id: 'pane-h1', symbol: 'EURUSD', timeframe: 'H1' },
  ] as const;
  const expanded = expandChartDrawingsForSplitWindows([h1Drawing], splitPanes, 'EURUSD');
  assert.equal(expanded.length, 2);
  assert.deepEqual(expanded.map((d) => d.chartWindowPaneId), ['pane-m1', 'pane-h1']);
});

test('Issue C: ChartScreen isChartDrawingRecordForCurrentChart matches all 9 timeframes while keeping legacy unscoped fib/measure guard', () => {
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const file = ts.createSourceFile('ChartScreen.native.tsx', chartSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  let fnExpr: string | null = null;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(file) === 'isChartDrawingRecordForCurrentChart' &&
      node.initializer
    ) {
      fnExpr = node.initializer.getText(file);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(fnExpr, 'isChartDrawingRecordForCurrentChart must exist in ChartScreen.native.tsx');

  const compiled = ts.transpileModule(`exports.fn = (${fnExpr});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const exports: { fn?: (d: PersistedChartDrawing, sym: string, tf: string, paneId?: string) => boolean } = {};
  runInNewContext(compiled, {
    exports,
    LEGACY_UNSCOPED_DRAWING_KINDS: new Set(['fib', 'measure']),
    getChartDrawingBucketKey,
    isChartDrawingForWindowPane,
  });

  const check = exports.fn!;
  const m1Drawing: PersistedChartDrawing = {
    id: 'd-m1',
    kind: 'trendline',
    symbol: 'EURUSD',
    timeframe: 'M1',
    label: 'M1 Trend',
    hidden: false,
    points: [{ time: 1_700_000_000, price: 1.06, paneId: 'main' }],
  };
  const h1Drawing: PersistedChartDrawing = {
    id: 'd-h1',
    kind: 'horizontalLine',
    symbol: 'EURUSD',
    timeframe: 'H1',
    label: 'H1 Level',
    hidden: false,
    points: [{ time: 1_700_000_000, price: 1.065, paneId: 'main' }],
  };

  for (const tf of ALL_9_TIMEFRAMES) {
    assert.equal(check(m1Drawing, 'EURUSD', tf), true, `M1 drawing must appear on ${tf}`);
    assert.equal(check(h1Drawing, 'EURUSD', tf), true, `H1 drawing must appear on ${tf}`);
    assert.equal(check(h1Drawing, 'XAUUSD', tf), false, `EURUSD drawing must not appear on XAUUSD ${tf}`);
  }

  // Legacy unscoped fib without symbol or timeframe stays rejected
  const legacyFib: PersistedChartDrawing = {
    id: 'legacy-fib',
    kind: 'fib',
    label: 'Old Fib',
    hidden: false,
    points: [{ time: 1_700_000_000, price: 1.06 }],
  };
  assert.equal(check(legacyFib, 'EURUSD', 'M15'), false);

  // DRAWINGS_CHANGED deduplicates cross-TF records cleanly without resurrecting deleted ones
  assert.match(chartSrc, /deduplicatedCrossTimeframeDrawings/);
  assert.doesNotMatch(chartSrc, /preservedOtherTimeframes/);
});

test('Issue C: enhancedDrawingToolsString estimateNumericTimeStep ignores weekend gaps, refreshForDataUpdate repaints primitives, and WebView files stay pure ASCII & valid JS', () => {
  // 1. Weekend-gap resilience in estimateNumericTimeStep
  const stepBody = extractFunctionBody(ENHANCED_DRAWING_TOOLS_JS, 'estimateNumericTimeStep');
  const estimateStep = new Function('data', `
    function isFiniteNumber(v) { return typeof v === 'number' && isFinite(v); }
    function getPointTimeValue(p) { return p && isFiniteNumber(p.time) ? p.time : null; }
    ${stepBody}
  `) as (data: Array<{ time: number }>) => number;

  // M1 bars ending across a Friday -> Sunday weekend gap (172,860s jump on final pair):
  const fridayBase = 1_700_000_000;
  const m1WithWeekendGap = [
    { time: fridayBase },
    { time: fridayBase + 60 },
    { time: fridayBase + 120 },
    { time: fridayBase + 180 },
    { time: fridayBase + 180 + 172_860 }, // Sunday market open
  ];
  assert.equal(
    estimateStep(m1WithWeekendGap),
    60,
    'Weekend gap on the last bar pair must not inflate M1 step from 60s to 172860s',
  );

  // Verify refreshForDataUpdate exists and updates attached primitives
  assert.match(
    ENHANCED_DRAWING_TOOLS_JS,
    /AdvancedDrawingToolsManager\.prototype\.refreshForDataUpdate = function \(\)/,
  );
  const htmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.match(htmlSrc, /window\._drawingManager\.refreshForDataUpdate\(\)/);

  // 2. Pure ASCII (charCode < 128) invariant on ChartWebViewHtml.ts and enhancedDrawingToolsString.ts
  for (const [label, content] of [
    ['ChartWebViewHtml.ts', htmlSrc],
    ['enhancedDrawingToolsString.ts', readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts')],
  ] as const) {
    let firstNonAsciiIndex = -1;
    for (let i = 0; i < content.length; i += 1) {
      if (content.charCodeAt(i) >= 128) {
        firstNonAsciiIndex = i;
        break;
      }
    }
    assert.equal(
      firstNonAsciiIndex,
      -1,
      `${label} must remain 100% pure ASCII (found charCode ${firstNonAsciiIndex >= 0 ? content.charCodeAt(firstNonAsciiIndex) : 0} at index ${firstNonAsciiIndex})`,
    );
  }

  // 3. Valid JS syntax check on ENHANCED_DRAWING_TOOLS_JS
  assert.doesNotThrow(() => new Function(ENHANCED_DRAWING_TOOLS_JS), 'ENHANCED_DRAWING_TOOLS_JS must parse as valid JS');
});

// -----------------------------------------------------------------------------
// 4. Visual Chart Pending Order, Stop Limit & SL/TP Flow Parity
// -----------------------------------------------------------------------------

test('Chart pending order drag: crossing live market auto-switches Buy <-> Sell across all 3 order pairs', () => {
  const bid = 3560.14;
  const ask = 3560.40;

  // Limit pair: Buy Limit (below) <-> Sell Limit (above)
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Buy Limit', draggedPrice: 3564.14, bid, ask }),
    'Sell Limit',
  );
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Sell Limit', draggedPrice: 3557.15, bid, ask }),
    'Buy Limit',
  );

  // Stop pair: Buy Stop (above) <-> Sell Stop (below)
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Buy Stop', draggedPrice: 3557.12, bid, ask }),
    'Sell Stop',
  );
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Sell Stop', draggedPrice: 3564.08, bid, ask }),
    'Buy Stop',
  );

  // Stop Limit pair: Buy Stop Limit (above) <-> Sell Stop Limit (below)
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Buy Stop Limit', draggedPrice: 3557.12, bid, ask }),
    'Sell Stop Limit',
  );
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Sell Stop Limit', draggedPrice: 3564.09, bid, ask }),
    'Buy Stop Limit',
  );

  // Inside the Bid..Ask spread deadzone -> preserves current order type (no flicker)
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Buy Limit', draggedPrice: 3560.25, bid, ask }),
    'Buy Limit',
  );
  assert.equal(
    resolveDraggedPendingOrderType({ currentOrderType: 'Sell Stop', draggedPrice: 3560.25, bid, ask }),
    'Sell Stop',
  );

  // Locked counterpart type is respected
  assert.equal(
    resolveDraggedPendingOrderType({
      currentOrderType: 'Buy Limit',
      draggedPrice: 3564.14,
      bid,
      ask,
      isOrderTypeLocked: (t) => t === 'Sell Limit',
    }),
    'Buy Limit',
  );
});

test('Chart pending order placement: Stop Limit rules, visible line spacing, exact trade colors, and ring/UI contracts', () => {
  const round2 = (v: number) => Number(v.toFixed(2));
  const visibleRange = { from: 3554.0, to: 3568.5 }; // ~14.5pt span on XAUUSD M1
  const bid = 3560.14;
  const ask = 3560.40;

  const buyLimit = resolveVisiblePendingOrderPrice({
    orderType: 'Buy Limit',
    bid,
    ask,
    baseOffset: 1.5,
    minDistance: 0.30,
    tickSize: 0.01,
    visibleRange,
    roundPrice: round2,
  });
  const sellLimit = resolveVisiblePendingOrderPrice({
    orderType: 'Sell Limit',
    bid,
    ask,
    baseOffset: 1.5,
    minDistance: 0.30,
    tickSize: 0.01,
    visibleRange,
    roundPrice: round2,
  });

  // Clearly spaced (~1.5-2.6 pts away on XAUUSD, never colliding with live Bid pill)
  assert.ok(ask - buyLimit >= 1.5, `Buy Limit (${buyLimit}) must be clearly below Ask (${ask})`);
  assert.ok(buyLimit > visibleRange.from, 'Buy Limit must remain inside visible chart range');
  assert.ok(sellLimit - bid >= 1.5, `Sell Limit (${sellLimit}) must be clearly above Bid (${bid})`);
  assert.ok(sellLimit < visibleRange.to, 'Sell Limit must remain inside visible chart range');

  // Buy Stop Limit: Trigger > Ask and Stop Limit Price strictly BELOW Trigger
  const buyStopLimitTrigger = resolveVisiblePendingOrderPrice({
    orderType: 'Buy Stop Limit',
    bid,
    ask,
    baseOffset: 1.5,
    minDistance: 0.30,
    tickSize: 0.01,
    visibleRange,
    roundPrice: round2,
  });
  const buyStopLimitExec = resolveVisibleStopLimitPrice({
    orderType: 'Buy Stop Limit',
    entryPrice: buyStopLimitTrigger,
    baseOffset: 0.75,
    minDistance: 0.30,
    tickSize: 0.01,
    visibleRange,
    roundPrice: round2,
  });
  assert.ok(buyStopLimitTrigger > ask, 'Buy Stop Limit trigger must be above Ask');
  assert.ok(buyStopLimitExec < buyStopLimitTrigger, 'Buy Stop Limit execution price must be below trigger');
  assert.ok(buyStopLimitExec > visibleRange.from, 'Buy Stop Limit execution price must stay inside visible pane');
  assert.equal(
    isPendingChartTradeValid({
      orderType: 'Buy Stop Limit',
      entryPrice: buyStopLimitTrigger,
      stopLimitPrice: buyStopLimitExec,
      bid,
      ask,
      pointSize: 0.01,
      minDistance: 0.30,
    }),
    true,
  );
  // Dragging Stop Limit Price ABOVE Buy Stop Limit Trigger must disable Place / compact arrow
  assert.equal(
    isPendingChartTradeValid({
      orderType: 'Buy Stop Limit',
      entryPrice: buyStopLimitTrigger,
      stopLimitPrice: round2(buyStopLimitTrigger + 1.0),
      bid,
      ask,
      pointSize: 0.01,
      minDistance: 0.30,
    }),
    false,
  );

  // Sell Stop Limit: Trigger < Bid and Stop Limit Price strictly ABOVE Trigger
  const sellStopLimitTrigger = resolveVisiblePendingOrderPrice({
    orderType: 'Sell Stop Limit',
    bid,
    ask,
    baseOffset: 1.5,
    minDistance: 0.30,
    tickSize: 0.01,
    visibleRange,
    roundPrice: round2,
  });
  const sellStopLimitExec = resolveVisibleStopLimitPrice({
    orderType: 'Sell Stop Limit',
    entryPrice: sellStopLimitTrigger,
    baseOffset: 0.75,
    minDistance: 0.30,
    tickSize: 0.01,
    visibleRange,
    roundPrice: round2,
  });
  assert.ok(sellStopLimitTrigger < bid, 'Sell Stop Limit trigger must be below Bid');
  assert.ok(sellStopLimitExec > sellStopLimitTrigger, 'Sell Stop Limit execution price must be above trigger');
  assert.ok(sellStopLimitExec < visibleRange.to, 'Sell Stop Limit execution price must stay inside visible pane');
  assert.equal(
    isPendingChartTradeValid({
      orderType: 'Sell Stop Limit',
      entryPrice: sellStopLimitTrigger,
      stopLimitPrice: sellStopLimitExec,
      bid,
      ask,
      pointSize: 0.01,
      minDistance: 0.30,
    }),
    true,
  );
  // Dragging Stop Limit Price BELOW Sell Stop Limit Trigger must disable Place / compact arrow
  assert.equal(
    isPendingChartTradeValid({
      orderType: 'Sell Stop Limit',
      entryPrice: sellStopLimitTrigger,
      stopLimitPrice: round2(sellStopLimitTrigger - 1.0),
      bid,
      ask,
      pointSize: 0.01,
      minDistance: 0.30,
    }),
    false,
  );

  // Exact visual-trading color palette in Dark & Light modes, preserving custom user picks
  const darkPalette = resolveChartTradeLevelColors({ isDark: true, tradeTpSl: '#4597FF', tradeStopOut: '#DC2626' });
  assert.equal(darkPalette.buyEntryColor, '#3183FF');
  assert.equal(darkPalette.sellEntryColor, '#EA4C4C');
  assert.equal(darkPalette.stopLimitColor, '#FFFFFF');
  assert.equal(darkPalette.slColor, '#EC7017');
  assert.equal(darkPalette.tpColor, '#36B34B');

  const lightPalette = resolveChartTradeLevelColors({ isDark: false, tradeTpSl: '#1D4ED8', tradeStopOut: '#DC2626' });
  assert.equal(lightPalette.stopLimitColor, '#111827');
  assert.equal(lightPalette.slColor, '#D95F08');
  assert.equal(lightPalette.tpColor, '#1F9D45');

  const customPalette = resolveChartTradeLevelColors({ isDark: true, tradeTpSl: '#A855F7', tradeStopOut: '#FACC15' });
  assert.equal(customPalette.tpColor, '#A855F7');
  assert.equal(customPalette.slColor, '#FACC15');

  // Verify WebView has instant in-WebView auto-flip using .api, entry-only guard, crisp solid draft lines,
  // 10px filled hollow ring on Entry/StopLimit/SL/TP, and uniform right-axis price boxes
  const htmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.match(htmlSrc, /resolveAutoFlippedPendingEntryMeta/);
  assert.match(htmlSrc, /entryPriceLine\.api\.applyOptions\(\{\s*color:\s*flippedMeta\.color\s*\}\)/);
  assert.match(htmlSrc, /dragKey === 'entry' && checkLine && checkLine\.id === 'chart-trade-entry-preview'/);
  assert.match(htmlSrc, /line\.id === 'chart-trade-sl-preview' \|\|[\s\S]*line\.id === 'chart-trade-tp-preview'/);
  assert.match(htmlSrc, /\.rtx5-anchored-trade-line\[data-rtx5-line-style="solid"\]\s*\{[\s\S]*height:\s*1\.2px\s*!important;[\s\S]*transform:\s*none\s*!important;/);
  assert.match(htmlSrc, /var isInteractiveTradeDraft = isPendingDraft \|\| isTradeDraftStop;\s*var isPlacedPendingEntry =[\s\S]*var borderStyle = isInteractiveTradeDraft\s*\?\s*'solid'/);
  assert.match(htmlSrc, /line\.style\.backgroundColor = borderStyle === 'solid' \? lineColor : 'transparent'/);
  assert.match(htmlSrc, /ring\.style\.width = '10px'/);
  assert.match(htmlSrc, /ring\.style\.height = '10px'/);
  assert.match(htmlSrc, /ring\.style\.background = ringFillBg/);

  // Verify compact header arrow dims on invalid draft, circular orange SL / green TP chips, borderless tabs, and dark-mode disabled button
  const featureSrc = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  assert.match(featureSrc, /Boolean\(sheet\.disablePendingTradePlaceButton\)\s*\?\s*colors\.textMuted\s*:\s*colors\.blue/);
  assert.match(featureSrc, /chartTradeQuickChipTextSl/);
  assert.match(featureSrc, /chartTradeQuickChipTextTp/);
  assert.match(featureSrc, /chartTradeSlPnlLabel/);
  assert.match(featureSrc, /chartTradeTpPnlLabel/);
  const stylesSrc = readSource('src/features/chart/ChartScreen.styles.ts');
  assert.match(stylesSrc, /chartTradeQuickChipSl:\s*\{\s*borderColor:\s*isDark \? '#EC7017' : '#D95F08'/);
  assert.match(stylesSrc, /chartTradeQuickChipTp:\s*\{\s*borderColor:\s*isDark \? '#36B34B' : '#1F9D45'/);
  assert.match(stylesSrc, /chartTradePlaceButtonDisabled:[\s\S]*isDark \? 'rgba\(255, 255, 255, 0\.12\)' : '#DEDEDF'/);
});

test('SL/TP dual-side collision fix: active draft isolates drag from open-position stops and never pushes SL/TP labels below the line', () => {
  const htmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');

  // 1. ChartScreen decouples open-position stop selection & drag while a pending/direct draft is open
  assert.match(
    chartSrc,
    /const chartTradeDraftOwnsStops =\s*showChartTradeSheet && \(isPendingChartOrder \|\| chartDirectProtectionActive\)/,
  );
  assert.match(
    chartSrc,
    /id: chartTradeDraftOwnsStops \? '' : String\(chartTradePositionStopTarget\?\.id \?\? ''\)/,
  );
  assert.match(
    chartSrc,
    /draftIsolatedBasePriceLines[\s\S]*line\.dragKey\.startsWith\('position-stop:'\)\s*\?\s*\{\s*\.\.\.line,\s*dragKey:\s*undefined\s*\}/,
  );

  // 2. Runtime check: resolveAnchoredOverlayLabelTops keeps overlapping SL/TP labels strictly ABOVE their line (top < y)
  const extractFn = (name: string) => {
    const start = htmlSrc.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Missing ${name} in ChartWebViewHtml.ts`);
    const bodyStart = htmlSrc.indexOf('{', start);
    let depth = 0;
    for (let i = bodyStart; i < htmlSrc.length; i++) {
      if (htmlSrc[i] === '{') depth++;
      else if (htmlSrc[i] === '}') {
        depth--;
        if (depth === 0) return htmlSrc.slice(start, i + 1);
      }
    }
    throw new Error(`Unterminated ${name}`);
  };

  const sandbox: Record<string, unknown> = {
    OVERLAY_LABEL_LINE_HEIGHT: 12,
    OVERLAY_LABEL_LINE_GAP: 2,
    OVERLAY_POSITION_BOX_HEIGHT: 16,
    TRADE_LINE_DRAG_HIT_SLOP: 30,
    series: { priceToCoordinate: (p: number) => 200 },
    resolvePositionBoxGap: () => 2,
    _overlayPayload: {
      priceLines: [
        { id: 'sl-88', price: 3535.47, dragKey: 'position-stop:sl:88' },
        { id: 'chart-trade-sl-preview', price: 3535.47, dragKey: 'sl' },
      ],
    },
  };
  const script = [
    extractFn('isOpenPositionOverlayLine'),
    extractFn('isPendingOrderDraftLine'),
    extractFn('isStopLossOrTakeProfitOverlayLine'),
    extractFn('resolveDraggableOverlayPriceLines'),
    extractFn('pickDraggableOverlayLineAtY'),
    extractFn('resolveAnchoredOverlayLabelTops'),
    '({ pickDraggableOverlayLineAtY, resolveAnchoredOverlayLabelTops })',
  ].join('\n');
  const fns = runInNewContext(script, sandbox) as {
    pickDraggableOverlayLineAtY: (y: number) => { dragKey: string } | null;
    resolveAnchoredOverlayLabelTops: (labels: Array<Record<string, unknown>>) => number[];
  };

  // Overlapping SL lines at the exact same Y=200 must BOTH stay strictly above Y=200 (never pushed to Y+4 below the line)
  const tops = fns.resolveAnchoredOverlayLabelTops([
    { id: 'chart-trade-sl-preview', y: 200, paneVisible: true },
    { id: 'sl-88', y: 200, paneVisible: true },
  ]);
  assert.ok(tops[0] < 200, `Draft SL label top (${tops[0]}) must stay above line y=200`);
  assert.ok(tops[1] < 200, `Persisted SL label top (${tops[1]}) must never be pushed below line y=200`);

  // When an active trade draft ('sl') coexists with an open-position stop at the same Y, drag hit-test MUST pick 'sl'
  const picked = fns.pickDraggableOverlayLineAtY(200);
  assert.equal(picked?.dragKey, 'sl');

  // When no active trade draft exists, open-position stop dragging still works normally
  sandbox._overlayPayload = {
    priceLines: [{ id: 'sl-88', price: 3535.47, dragKey: 'position-stop:sl:88' }],
  };
  const pickedPositionStop = fns.pickDraggableOverlayLineAtY(200);
  assert.equal(pickedPositionStop?.dragKey, 'position-stop:sl:88');

  // 3. WebView suppresses colliding persisted stop labels + X cancel badges within 18px of active draft
  assert.match(htmlSrc, /_occludedStop/);
  assert.match(htmlSrc, /repositionActiveDraftYs/);
});
