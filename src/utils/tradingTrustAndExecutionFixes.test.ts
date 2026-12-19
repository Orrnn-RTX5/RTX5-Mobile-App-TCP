// =============================================================================
// FILE: src/utils/tradingTrustAndExecutionFixes.test.ts
//
// Permanent regression suite locking in fixes for:
//   1. Chart SL/TP & Stop-Out quote-to-account currency conversion + currency unit
//      (EURNZD live repro, *JPY pairs, cross pairs, indices, non-USD accounts,
//      0-delta open-position fallback, and ChartTradingCalculatorScreen currency labels).
//   2. Canonical 4-way Trade tab P&L / Equity parity (Top Header === Position Row
//      === Bottom Tab Badge === Equity - Balance - Credit === Chart Open Line),
//      Commission visibility, and History settlement preservation.
//   3. Chart SL/TP drag magnifier right-axis non-clipping, 60fps converted drag
//      projection, and floating exact-price pill (`SL 2.00729 | +195.80 USD | 457 pts`).
//   4. Risk-reducing close-position resilience (never blocked by transient local
//      quote blips) and binary fast-lane 503 -> REST fallback.
//   5. Dead/null broker quote protection (`USOIL` `bid: null, ask: null` while
//      `tradeMode="full"`).
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  BIN_ACTION_CLOSE_BULK,
  BIN_ACTION_CLOSE_POSITION,
  BIN_ACTION_PLACE_MARKET,
  isFastLaneChannelUnavailableResponse,
} from '../api/binaryTcpOrderClient';
import { buildChartOverlayPayload } from '../features/chart/chartOverlays/buildPayload';
import { buildPotentialStopOutLine } from '../features/chart/chartOverlays/lineBuilders';
import {
  calculatePositionTargetPnl,
  calculatePositionTargetPnlDetails,
  formatTpSlOverlayLabel,
  formatTpSlOverlayValueLabel,
} from '../features/chart/chartOverlays/orderHelpers';
import { positionProfitDisplay } from '../features/chart/chartPositionControls';
import {
  applyLiveQuoteTickToSnapshot,
  buildUnavailableQuoteSnapshot,
  hasDisplayableLiveQuotePrice,
} from '../features/quotes/liveQuoteSnapshot';
import {
  applyLivePositionProfit,
  buildTradeAccountSummary,
  resolveRenderableTradeAccountSummary,
  resolveTradeEquityFloatingPnl,
  resolveTradeFloatingPnl,
} from '../features/trade/accountSummary';
import {
  resolveLivePositionEquityPnl,
  resolveLivePositionPnl,
} from '../features/trade/livePositionMetrics';
import {
  quoteActionBlockMessage,
  resolveClosePositionQuoteAvailability,
  resolveQuoteActionAvailability,
} from '../market/quoteIntegrity';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../state/activeBrokerSession';
import {
  inferSymbolContractSize,
  inferSymbolProfitCurrency,
  registerConversionQuotesReader,
  resolveCurrencyConversionRate,
  resolvePositionPriceToAccountPnlFactor,
  resolveRequiredConversionSymbols,
} from './currencyConversion';

const TEST_CHART_COLORS = {
  background: '#FFFFFF',
  foreground: '#0F172A',
  grid: 'rgba(15,23,42,0.06)',
  candlesUptrend: '#089981',
  candlesDowntrend: '#F23645',
  hollowBody: '#FFFFFF',
  barsUptrend: '#089981',
  barsDowntrend: '#F23645',
  lineBody: '#2962FF',
  tradeOpen: '#2962FF',
  tradeTpSl: '#089981',
  tradeStopOut: '#DC2626',
} as const;

// ---------------------------------------------------------------------------
// 1. Chart SL/TP Currency Conversion (Item 1 + Hidden Siblings #1A–#1G)
// ---------------------------------------------------------------------------

test('Item 1: EURNZD exact live repro converts NZD -> USD and shows USD unit on TP and SL', () => {
  // Exact Account #201557 parameters: EURNZD SELL 0.80 @ 2.01186, NZDUSD ≈ 0.535.
  // Raw NZD at TP 2.00422 (764 pts) = +611.20 NZD -> MUST convert to +326.99 USD!
  // Raw NZD at SL 2.00729 (457 pts) = +365.60 NZD -> MUST convert to +195.60 USD (< live +231.66 USD)!
  const conversionQuotes = {
    NZDUSD: { symbol: 'NZDUSD', bid: 0.5349, ask: 0.5351 },
  };

  const tpLabel = formatTpSlOverlayLabel('tp', 'EURNZD', 'sell', 2.01186, 2.00422, 0.8, {
    accountCurrency: 'USD',
    digits: 5,
    conversionQuotes,
  });
  const slLabel = formatTpSlOverlayLabel('sl', 'EURNZD', 'sell', 2.01186, 2.00729, 0.8, {
    accountCurrency: 'USD',
    digits: 5,
    conversionQuotes,
  });

  assert.equal(tpLabel, 'TP, +326.99 USD, 764 points');
  assert.equal(slLabel, 'SL, +195.60 USD, 457 points');

  // Verify SL projected P&L at 2.00729 (457 pts, worse than current ASK 2.00644 = 542 pts)
  // is strictly LESS than live floating P&L (+231.98 USD), eliminating the inverted trust bug.
  const slPnl = calculatePositionTargetPnl({
    symbol: 'EURNZD',
    side: 'sell',
    volume: 0.8,
    entryPrice: 2.01186,
    targetPrice: 2.00729,
    accountCurrency: 'USD',
    conversionQuotes,
  })!;
  const livePnl = calculatePositionTargetPnl({
    symbol: 'EURNZD',
    side: 'sell',
    volume: 0.8,
    entryPrice: 2.01186,
    targetPrice: 2.00644,
    accountCurrency: 'USD',
    conversionQuotes,
  })!;
  assert.ok(slPnl < livePnl, `Expected SL (${slPnl}) < Live (${livePnl})`);
  assert.ok(slPnl > 190 && slPnl < 200);
  assert.ok(livePnl > 225 && livePnl < 240);

  // Also verify broker-calibrated open position matches live engine even without NZDUSD in map!
  const openPosition = {
    id: '20155701',
    symbol: 'EURNZD',
    side: 'sell' as const,
    volume: 0.8,
    openPrice: 2.01186,
    currentPrice: 2.00644,
    pnl: 229.66, // gross 231.66 + commission -2.00
    swap: 0,
    commission: -2.0,
    openTime: '2026-12-17T10:00:00Z',
    sl: 2.00729,
    tp: 2.00422,
  };
  const payload = buildChartOverlayPayload({
    chartSymbol: 'EURNZD',
    candles: [],
    positions: [openPosition],
    colors: TEST_CHART_COLORS,
    sellColor: '#DC2626',
    accountCurrency: 'USD',
    priceDigits: 5,
    showOnChart: { buyTrade: true, sellTrade: true, slTpLevels: true },
    allowPositionStopDragging: true,
  });

  const openLine = payload.priceLines.find((l) => l.id === 'open-20155701')!;
  const tpLine = payload.priceLines.find((l) => l.id === 'tp-20155701')!;
  const slLine = payload.priceLines.find((l) => l.id === 'sl-20155701')!;

  // Open line shows canonical floating P&L (229.66 - (-2.00) = +231.66 USD)
  assert.equal(openLine.labelValueText, '+231.66 USD');
  // TP & SL lines use calibrated factor (~42741.7 USD/1.0) and include "USD" unit + drag metadata
  assert.match(tpLine.labelValueText!, /^\+326\.\d{2} USD, 764 points$/);
  assert.match(slLine.labelValueText!, /^\+195\.\d{2} USD, 457 points$/);
  assert.ok((tpLine.dragPnlFactor ?? 0) > 40_000 && (tpLine.dragPnlFactor ?? 0) < 46_000);
  assert.equal(tpLine.dragCurrency, 'USD');
  assert.equal(tpLine.dragPointSize, 0.00001);
  assert.equal(openLine.dragCurrency, 'USD');
  assert.ok((openLine.dragPnlFactor ?? 0) > 40_000 && (openLine.dragPnlFactor ?? 0) < 46_000);
});

test('Item 1: Universal currency conversion across JPY, crosses, indices, suffixes, and non-USD accounts', () => {
  // Contract size for JPY pairs MUST be 100,000 (no legacy 1000 hack)
  assert.equal(inferSymbolContractSize('USDJPY'), 100_000);
  assert.equal(inferSymbolContractSize('EURJPYm'), 100_000);
  assert.equal(inferSymbolProfitCurrency('EURNZD.pro'), 'NZD');
  assert.equal(inferSymbolProfitCurrency('GER40m'), 'EUR');
  assert.equal(inferSymbolProfitCurrency('UK100'), 'GBP');
  assert.equal(inferSymbolProfitCurrency('JP225'), 'JPY');
  assert.equal(inferSymbolProfitCurrency('BTCUSDT'), 'USD');

  // USDJPY self-pair conversion on USD account (no extra quote needed!)
  // BUY 1.00 @ 155.000, TP @ 156.000 -> +100,000 JPY / 156.000 = +641.03 USD (NOT +1,000.00!)
  const usdjpy = calculatePositionTargetPnlDetails({
    symbol: 'USDJPY',
    side: 'buy',
    volume: 1.0,
    entryPrice: 155.0,
    targetPrice: 156.0,
    accountCurrency: 'USD',
    digits: 3,
  })!;
  assert.equal(usdjpy.currency, 'USD');
  assert.equal(usdjpy.converted, true);
  assert.equal(usdjpy.selfConverted, true);
  assert.ok(Math.abs(usdjpy.pnl - (100_000 / 156)) < 0.01);
  assert.equal(usdjpy.pointDistance, 1000);

  // EURJPY on USD account via suffixed USDJPY.pro cross quote
  const quotes = {
    'USDJPY.pro': { symbol: 'USDJPY.pro', bid: 154.99, ask: 155.01 },
    GBPUSDm: { symbol: 'GBPUSDm', bid: 1.2699, ask: 1.2701 },
    EURUSD: { symbol: 'EURUSD', bid: 1.0799, ask: 1.0801 },
    USDCAD: { symbol: 'USDCAD', bid: 1.3999, ask: 1.4001 },
    NZDUSD: { symbol: 'NZDUSD', bid: 0.5349, ask: 0.5351 },
  };
  const eurjpy = calculatePositionTargetPnlDetails({
    symbol: 'EURJPY.pro',
    side: 'buy',
    volume: 1.0,
    entryPrice: 165.0,
    targetPrice: 166.0,
    accountCurrency: 'USD',
    conversionQuotes: quotes,
  })!;
  assert.equal(eurjpy.currency, 'USD');
  assert.ok(Math.abs(eurjpy.pnl - (100_000 / 155)) < 0.01);

  // GER40 (EUR index) on USD account: 10 units * 1 lot * +50 pts = +500 EUR * 1.08 = +540 USD
  const ger40 = calculatePositionTargetPnlDetails({
    symbol: 'GER40',
    side: 'buy',
    volume: 1.0,
    entryPrice: 20_000,
    targetPrice: 20_050,
    accountCurrency: 'USD',
    digits: 2,
    conversionQuotes: quotes,
  })!;
  assert.equal(ger40.currency, 'USD');
  assert.ok(Math.abs(ger40.pnl - 540) < 0.01);

  // 2-hop triangulation: EURNZD on GBP account (NZD -> USD -> GBP = 0.535 / 1.27)
  const nzdToGbp = resolveCurrencyConversionRate('NZD', 'GBP', quotes)!;
  assert.ok(Math.abs(nzdToGbp - 0.535 / 1.27) < 1e-6);

  // Required conversion symbols: 0 for EURUSD/USDJPY, 1 for EURNZD -> NZDUSD (matching suffix!)
  assert.deepEqual(resolveRequiredConversionSymbols('EURUSD', 'USD'), []);
  assert.deepEqual(resolveRequiredConversionSymbols('USDJPY', 'USD'), []);
  assert.deepEqual(resolveRequiredConversionSymbols('EURNZD', 'EUR'), []);
  assert.deepEqual(
    resolveRequiredConversionSymbols('EURNZD.pro', 'USD', 'NZD', ['EURUSD.pro', 'NZDUSD.pro']),
    ['NZDUSD.pro'],
  );

  // Honest quote-currency fallback when no cross rate exists: explicitly labels "NZD", NEVER "USD"!
  registerConversionQuotesReader(null);
  const offlineLabel = formatTpSlOverlayValueLabel('EURNZD', 'sell', 2.01186, 2.00422, 0.8, {
    accountCurrency: 'USD',
    digits: 5,
    conversionQuotes: {},
  });
  assert.equal(offlineLabel, '+611.20 NZD, 764 points');
});

test('Hidden Bugs #1B, #1D, #1E: Stop-out line, Calculator currency, and 0-delta live P&L all convert properly', () => {
  const conversionQuotes = {
    NZDUSD: { symbol: 'NZDUSD', bid: 0.535, ask: 0.535 },
  };

  // #1B: Stop-out line uses converted exposure (not raw NZD units!)
  const stopOut = buildPotentialStopOutLine(
    [{
      id: '1',
      symbol: 'EURNZD',
      side: 'sell',
      volume: 0.8,
      openPrice: 2.01186,
      currentPrice: 2.01186,
      pnl: 0,
      swap: 0,
      openTime: '2026-12-17T00:00:00Z',
    }],
    [{ time: 1700000000, open: 2.01186, high: 2.012, low: 2.011, close: 2.01186 }],
    { equity: 5000, margin: 800 },
    TEST_CHART_COLORS,
    { accountCurrency: 'USD', conversionQuotes },
  )!;
  // Loss budget = 5000 - 400 = 4600 USD; converted exposure = 0.8 * 100,000 * 0.535 = 42,800 USD/1.0
  // Stop-out price = 2.01186 + (4600 / 42800) ≈ 2.11934 (raw NZD bug gave 2.06936!)
  assert.ok(Math.abs(stopOut.price - (2.01186 + 4600 / 42_800)) < 1e-4);

  // #1E: Newly opened 0-delta EURNZD position converts on tick 1 via live cross rate
  registerConversionQuotesReader(() => conversionQuotes);
  try {
    const newEurnzdPos = {
      id: '2',
      symbol: 'EURNZD',
      side: 'sell' as const,
      volume: 0.8,
      openPrice: 2.01186,
      currentPrice: 2.01186,
      pnl: 0,
      swap: 0,
      commission: 0,
      openTime: '2026-12-17T00:00:00Z',
    };
    const tick1Pnl = resolveLivePositionEquityPnl(newEurnzdPos, { bid: 2.0063, ask: 2.00644 });
    // (2.01186 - 2.00644) * 0.8 * 100,000 * 0.535 = +231.976 USD (NOT +433.60 NZD!)
    assert.ok(Math.abs(tick1Pnl - 231.976) < 0.05);
  } finally {
    registerConversionQuotesReader(null);
  }

  // #1D: ChartTradingCalculatorScreen labels Margin/FreeMargin/PipValue/P&L in accountCurrency
  const calcSource = readFileSync('src/features/chart/ChartTradingCalculatorScreen.tsx', 'utf8');
  assert.match(calcSource, /const accountCurrency = account\?\.currency/);
  assert.match(calcSource, /Required Margin[\s\S]*fmtMoney\(margin, accountCurrency\)/);
  assert.match(calcSource, /Free Margin[\s\S]*fmtMoney\(marginResult\?\.free_margin, accountCurrency\)/);
  assert.match(calcSource, /Pip Value[\s\S]*fmtPipValue\(pipValue, accountCurrency\)/);
  assert.match(calcSource, /key: 'P\/L'[\s\S]*fmtMoney\(profitLoss, accountCurrency\)/);
});

// ---------------------------------------------------------------------------
// 2. Canonical 4-Way Floating P&L & Equity Parity (Item 2)
// ---------------------------------------------------------------------------

test('Item 2: Trade Top Header, Position Row, Bottom Tab Badge, Chart Line, and Equity - Balance match identically', () => {
  // Exact live iPhone screen recording scenario:
  // Balance = 4998.00 (5000.00 - 2.00 entry commission already settled at open)
  // Position EURNZD SELL 0.80: grossProfit = +235.54, swap = -0.43, commission = -2.00
  // Mapped PositionItem.pnl = 235.54 + (-0.43) + (-2.00) = 233.11
  // Canonical Floating P/L (`profit + swap`) = 235.54 - 0.43 = +235.11
  // Equity = 4998.00 + 235.11 = 5233.11 => Equity - Balance === +235.11!
  const position = {
    id: '20155799',
    symbol: 'EURNZD',
    side: 'sell' as const,
    volume: 0.8,
    openPrice: 2.01186,
    currentPrice: 2.00635,
    pnl: 233.11,
    swap: -0.43,
    commission: -2.0,
    openTime: '2026-12-17T10:00:00Z',
  };
  const quotes = { EURNZD: { bid: 2.00615, ask: 2.00635 } };

  const baseSummary = buildTradeAccountSummary(
    {
      login: 201557,
      balance: 4998.0,
      credit: 0,
      equity: 5233.11,
      margin: 857.58,
      margin_free: 4375.53,
      margin_level: 610.22,
      floating: 235.11,
      currency: 'USD',
    },
    null,
  );

  const headerFloating = resolveTradeFloatingPnl(baseSummary.floating, [position], '201557', 201557, quotes);
  const equityFloating = resolveTradeEquityFloatingPnl(baseSummary.floating, [position], '201557', 201557, quotes);
  const rowPnl = resolveLivePositionEquityPnl(position, quotes.EURNZD);
  const chartLinePnl = positionProfitDisplay(position, quotes.EURNZD).value!;
  const renderedSummary = resolveRenderableTradeAccountSummary(baseSummary, headerFloating, 857.58, equityFloating);

  // All 5 numbers must agree to the exact cent!
  assert.equal(Number(headerFloating.toFixed(2)), 235.11);
  assert.equal(Number(equityFloating.toFixed(2)), 235.11);
  assert.equal(Number(rowPnl.toFixed(2)), 235.11);
  assert.equal(Number(chartLinePnl.toFixed(2)), 235.11);
  assert.equal(Number((renderedSummary.equity - renderedSummary.balance - renderedSummary.credit).toFixed(2)), 235.11);

  // Verify Trade headline bridge & Bottom Tab Badge 0ms synchronization wiring
  const iosLayoutSource = readFileSync('src/features/trade/TradeScreen/TradeIosLayout.tsx', 'utf8');
  assert.match(iosLayoutSource, /export const subscribeTradeIosHeadline/);
  assert.match(iosLayoutSource, /export const getTradeIosHeadline/);
  assert.match(iosLayoutSource, /active\?: boolean/);

  const summaryHeaderSource = readFileSync('src/features/trade/TradeScreen/SummaryHeader.tsx', 'utf8');
  assert.match(summaryHeaderSource, /publishTradeIosHeadline\(\{[\s\S]*floating: accountFloating[\s\S]*active,/);

  const tabBadgeSource = readFileSync('src/features/trade/TradeTabFloatingPnl.tsx', 'utf8');
  assert.match(tabBadgeSource, /useSyncExternalStore\(\s*subscribeTradeIosHeadline/);
  assert.match(tabBadgeSource, /mirrorActiveTradeScreen && tradeScreenHeadline\.hasOpenPositions/);
  assert.match(tabBadgeSource, /resolveLivePositionEquityPnl/);

  const rowSource = readFileSync('src/ui/components/TradePositionRow/TradePositionRow.tsx', 'utf8');
  assert.match(rowSource, /const displayPnl = resolveLivePositionEquityPnl\(livePosition, liveQuote(?:, Date\.now\(\), pnlCurrency)?\)/);
  assert.match(rowSource, />Commission</);

  // applyLivePositionProfit handles BOTH raw backend DTOs and mapped PositionItems without double-counting
  const baseMetrics = {
    balance: 4998.0,
    credit: 0,
    equity: 4998.0,
    margin: 857.58,
    freeMargin: 4140.42,
    marginLevel: 582.8,
    floatingPnL: 0,
    unrealizedPL: 0,
    currency: 'USD',
  };
  const fromMapped = applyLivePositionProfit(baseMetrics, [position]);
  const fromRawDto = applyLivePositionProfit(baseMetrics, [
    { symbol: 'EURNZD', profit: 235.54, swap: -0.43, commission: -2.0, margin: 857.58 },
  ]);
  assert.equal(Number(fromMapped.floatingPnL!.toFixed(2)), 235.11);
  assert.equal(Number(fromMapped.equity!.toFixed(2)), 5233.11);
  assert.equal(Number(fromRawDto.floatingPnL!.toFixed(2)), 235.11);
  assert.equal(Number(fromRawDto.equity!.toFixed(2)), 5233.11);

  // Closed-trade History preservation: net P/L minus swap & commission recovers exact grossProfit (+235.54)
  const netPnlForHistory = resolveLivePositionPnl(position, quotes.EURNZD);
  const grossProfit = netPnlForHistory - position.swap - position.commission;
  assert.equal(Number(grossProfit.toFixed(2)), 235.54);
  const closeScreenSource = readFileSync('src/features/trade/ClosePositionScreen.tsx', 'utf8');
  assert.match(closeScreenSource, /const livePnl = position \? resolveLivePositionEquityPnl\(position, executableQuote\) : 0/);
  assert.match(closeScreenSource, /splitGrossTradeProfit\(closeSnapshot, liveNetPnlForHistory\)/);
});

// ---------------------------------------------------------------------------
// 3. iOS SL/TP Drag Magnifier Clamping & Floating Exact-Price Pill (Item 3)
// ---------------------------------------------------------------------------

test('Item 3: ChartWebViewHtml prevents right price-axis clipping in magnifier and renders floating exact-price pill', () => {
  const htmlSource = readFileSync('src/features/chart/rendering/ChartWebViewHtml.ts', 'utf8');

  // 1. Excludes right price-axis canvas from magnifier sources & clamps source right edge
  assert.match(htmlSource, /sourceRect\.left >= plotRightScreen - 2/);
  assert.match(htmlSource, /Math\.min\(sourceRect\.right, plotRightScreen\)/);

  // 2. Clamps sampleX inside [plotLeft + halfSourceSpan, plotRight - halfSourceSpan - 2]
  assert.match(htmlSource, /var halfSourceSpan = \(size \/ TRADE_LINE_MAGNIFIER_ZOOM\) \/ 2/);
  assert.match(htmlSource, /var maxSampleX = plotRight - halfSourceSpan - 2/);

  // 3. Floating exact-price pill (`rtx5-trade-line-drag-pill`, zIndex 72) rendered during drag & hidden on cleanup
  assert.match(htmlSource, /rtx5-trade-line-drag-pill/);
  assert.match(htmlSource, /function renderTradeLineDragPill\(layer, geometry, activeLine\)/);
  assert.match(htmlSource, /renderTradeLineDragPill\(layer, geometry, activeLine\);/);
  assert.match(htmlSource, /if \(_tradeLineDragPill\) \{\s*_tradeLineDragPill\.style\.display = 'none';/);

  // 4. 60fps converted drag projection in WebView
  assert.match(htmlSource, /function computeDraggedStopProjection\(line, price\)/);
  assert.match(htmlSource, /parts\.push\(projection\.pnlText\)/);
  assert.match(htmlSource, /parts\.push\(projection\.points \+ ' pts'\)/);
});

// ---------------------------------------------------------------------------
// 4. Close-Position Resilience & Binary Fast-Lane Fallback (Item 4)
// ---------------------------------------------------------------------------

test('Item 4: Closing open positions is never blocked by transient local quote blips, and 503 fast-channel falls back to REST', () => {
  __resetActiveBrokerSessionForTests();
  try {
    // Without active session -> still blocked
    assert.equal(resolveClosePositionQuoteAvailability(undefined).allowed, false);

    // Activate valid trading session
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'yopips',
        accountLogin: '201683',
        apiBase: 'http://127.0.0.1:18404/api/v2',
        feedWsBase: 'ws://127.0.0.1:18404/ws/feed',
        tradeWsBase: 'ws://127.0.0.1:18404/ws/v2',
        feedStatusUrl: 'http://127.0.0.1:18404/ws/feed/status',
        servicesDomain: '127.0.0.1:18404',
        configVersion: '1',
      },
      {
        accessToken: 'test-token',
        refreshToken: 'test-refresh',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    );

    // Transient missing/stale/snapshot/degraded/no_live_feed quotes MUST NEVER block closing an open position
    assert.equal(resolveClosePositionQuoteAvailability(undefined).allowed, true);
    assert.equal(resolveClosePositionQuoteAvailability({ bid: 2650, ask: 2650.5, transport: 'rest_snapshot' }).allowed, true);
    assert.equal(resolveClosePositionQuoteAvailability({ bid: 2650, ask: 2650.5, transport: 'websocket', stale: true }).allowed, true);
    assert.equal(resolveClosePositionQuoteAvailability({ bid: 2650, ask: 2650.5, transport: 'websocket', degraded: true }).allowed, true);
    assert.equal(resolveClosePositionQuoteAvailability({ quoteUnavailable: true }).allowed, true);

    // Explicitly closed/halted market STILL blocks cleanly
    assert.deepEqual(
      resolveClosePositionQuoteAvailability({ bid: 2650, ask: 2650.5, marketState: 'closed' }),
      { allowed: false, reason: 'not_tradable' },
    );
  } finally {
    __resetActiveBrokerSessionForTests();
  }

  // Binary fast-lane 503 unavailability detection -> triggers automatic REST fallback
  const baseResp = {
    version: 1,
    action: BIN_ACTION_CLOSE_POSITION,
    status: 503,
    execMicros: 0,
    orderTicket: 0,
    positionTicket: 7603453,
    dealTicket: 0,
    fillPrice: 0,
    volume: 0,
    profit: 0,
    commission: 0,
    sl: 0,
    tp: 0,
    symbol: 'XAUUSD',
    clientOrderId: 'cls-7603453-abc',
    errorCode: 'NO_FRESH_QUOTE',
    message: 'Fast order channel unavailable',
  };
  assert.equal(isFastLaneChannelUnavailableResponse(baseResp, BIN_ACTION_PLACE_MARKET), true);
  assert.equal(isFastLaneChannelUnavailableResponse(baseResp, BIN_ACTION_CLOSE_POSITION), true);
  assert.equal(
    isFastLaneChannelUnavailableResponse(
      { ...baseResp, errorCode: 'TCP_TUNNEL_DISCONNECTED', message: 'Encrypted Binary TCP uplink disconnected' },
      BIN_ACTION_PLACE_MARKET,
    ),
    true,
  );
  // Any 503 NO_FRESH_QUOTE on Close Position / Bulk Close falls back to REST
  assert.equal(
    isFastLaneChannelUnavailableResponse(
      { ...baseResp, errorCode: 'NO_FRESH_QUOTE', message: 'No fresh quote in fast cache' },
      BIN_ACTION_CLOSE_POSITION,
    ),
    true,
  );
  assert.equal(
    isFastLaneChannelUnavailableResponse(
      { ...baseResp, errorCode: 'NO_FRESH_QUOTE', message: 'No fresh quote in fast cache' },
      BIN_ACTION_CLOSE_BULK,
    ),
    true,
  );
  // Genuine engine errors / non-503 rejections do NOT falsely trigger fallback
  assert.equal(
    isFastLaneChannelUnavailableResponse(
      { ...baseResp, errorCode: 'ENGINE_CLOSE_UNAVAILABLE', message: 'Engine offline' },
      BIN_ACTION_CLOSE_POSITION,
    ),
    false,
  );
  assert.equal(
    isFastLaneChannelUnavailableResponse(
      { ...baseResp, status: 400, errorCode: 'MARKET_CLOSED', message: 'Market closed' },
      BIN_ACTION_CLOSE_POSITION,
    ),
    false,
  );

  // Verify Go bridge has dedicated orderMux -> primary activeMux failover helper
  const goSource = readFileSync(
    'native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go',
    'utf8',
  );
  assert.match(goSource, /func \(c \*DesktopClient\) retryBinaryOrderOnPrimarySession/);
  assert.match(goSource, /primarySess, perr := c\.getOrDialSession\(\)/);
});

// ---------------------------------------------------------------------------
// 5. Universal Dead/Null Quote (`USOIL`) Protection (Item 5)
// ---------------------------------------------------------------------------

test('Item 5: Dead/null broker quote (USOIL bid: null, ask: null) surfaces clear no_live_feed guard and recovers on first live tick', () => {
  const now = 1_800_000_000_000;
  const deadSnapshot = buildUnavailableQuoteSnapshot('USOIL', 'missing_bid_ask', undefined, 1, now)!;

  assert.equal(deadSnapshot.symbol, 'USOIL');
  assert.equal(deadSnapshot.quoteUnavailable, true);
  assert.equal(hasDisplayableLiveQuotePrice(deadSnapshot), false);

  // Opening a new order is blocked with an explicit no_live_feed reason & clear user message
  const openAvail = resolveQuoteActionAvailability(deadSnapshot, now);
  assert.deepEqual(openAvail, { allowed: false, reason: 'no_live_feed' });
  assert.match(quoteActionBlockMessage(openAvail), /No live price feed/i);

  // Once the broker resumes streaming live ticks, the dead-quote flag clears immediately
  const recovered = applyLiveQuoteTickToSnapshot(
    'USOIL',
    deadSnapshot,
    {
      symbol: 'USOIL',
      bid: 71.25,
      ask: 71.29,
      transport: 'websocket',
      tradable: true,
      timestamp: now + 500,
      receivedAt: now + 500,
    },
    2,
    now + 500,
  )!;
  assert.equal(recovered.quoteUnavailable, undefined);
  assert.equal(hasDisplayableLiveQuotePrice(recovered), true);
  assert.deepEqual(resolveQuoteActionAvailability(recovered, now + 500), {
    allowed: true,
    bid: 71.25,
    ask: 71.29,
  });

  // A subsequent null REST response NEVER overwrites an already-live valid quote
  const preserved = buildUnavailableQuoteSnapshot('USOIL', 'no_quote', recovered, 3, now + 1000);
  assert.equal(preserved, recovered);
});
