// =============================================================================
// FILE: auxiliaryChartTradeOverlays.test.ts
//
// Tests for auxiliaryChartTradeOverlays.ts. When the Chart screen is split into several panes
// (extra "auxiliary" chart windows), each pane draws the user's open positions (open trades) as
// horizontal price lines: the entry line, plus SL/TP lines (stop loss / take profit). How it
// checks: it runs the real line builder with two sample positions (a BTC buy and a EURUSD sell)
// and looks at the lines it returns. Rules protected here:
// - a position belongs to its symbol, not to one pane, so every pane on that symbol shows it;
// - a pane on another symbol only shows its own positions;
// - the pane's "show on chart" switches hide buy trades or SL/TP lines;
// - only draft lines handed to the pane can be dragged; saved SL/TP lines stay fixed there.
// =============================================================================

// Test tools, the default "show on chart" settings and the function under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import type { PositionItem } from '../../dev/mock/tradingData';
import { DEFAULT_CHART_SHOW_ON_CHART } from './chartShowOnChart';
import { buildAuxiliaryChartTradeOverlayPriceLines } from './auxiliaryChartTradeOverlays';

// A full set of chart colors, as the user's color settings would provide.
const TEST_CHART_COLORS = {
  background: '#FFFFFF',
  foreground: '#0F172A',
  grid: '#E2E8F0',
  candlesUptrend: '#089981',
  candlesDowntrend: '#F23645',
  hollowBody: '#FFFFFF',
  barsUptrend: '#089981',
  barsDowntrend: '#F23645',
  lineBody: '#2962FF',
  tradeOpen: '#2962FF',
  tradeTpSl: '#089981',
  tradeStopOut: '#F23645',
} as const;

// Two sample open trades: a BTC buy with SL and TP set, and a EURUSD sell with no SL/TP. The BTC
// symbol has a broker suffix ("m"), to check that symbol names still match.
const positions: PositionItem[] = [
  {
    id: 'btc-buy',
    symbol: 'BTCUSDm',
    side: 'buy',
    volume: 0.03,
    openPrice: 62_710.94,
    currentPrice: 62_700.48,
    pnl: -0.31,
    swap: 0,
    openTime: '2026.08.14 09:35:00',
    sl: 62_600,
    tp: 62_900,
  },
  {
    id: 'eur-sell',
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.1,
    openPrice: 1.18,
    currentPrice: 1.181,
    pnl: -10,
    swap: 0,
    openTime: '2026.08.14 09:36:00',
  },
];

// Helper: build the price lines for a pane showing the given symbol. Visibility settings and extra
// draft lines can be changed per test; prices and colors stay the same. The live bid/ask (sell/buy
// prices) are fixed BTC prices.
const buildFor = (
  symbol: string,
  showOnChart = DEFAULT_CHART_SHOW_ON_CHART,
  extraPriceLines: Parameters<typeof buildAuxiliaryChartTradeOverlayPriceLines>[0]['extraPriceLines'] = [],
) => buildAuxiliaryChartTradeOverlayPriceLines({
  symbol,
  positions,
  colors: TEST_CHART_COLORS,
  sellColor: '#DC2626',
  liveBid: 62_700.48,
  liveAsk: 62_715.48,
  showOnChart,
  extraPriceLines,
});

// Two panes show BTC with different spellings of the symbol ("BTCUSD" and "BTC/USD"). Both must
// show the BTC buy entry line with the same label: side and volume ("BUY 0.03"), the profit/loss
// in USD, and the label placed on the line. The line has no drag key, so it cannot be dragged in a
// side pane.
test('every same-symbol pane receives the persisted trade regardless of timeframe ownership', () => {
  const m1PaneLines = buildFor('BTCUSD');
  const m5PaneLines = buildFor('BTC/USD');

  for (const paneLines of [m1PaneLines, m5PaneLines]) {
    const openLine = paneLines.find((line) => line.id === 'open-btc-buy');
    assert.ok(openLine);
    assert.equal(openLine.labelSideText, 'BUY 0.03');
    assert.equal(openLine.labelValueText, '-0.31 USD');
    assert.equal(openLine.labelPlacement, 'line');
    assert.equal(openLine.dragKey, undefined);
  }
});

// A EURUSD pane shows the EURUSD sell and not the BTC buy.
test('a different-symbol pane receives only its matching account positions', () => {
  const eurLines = buildFor('EURUSD');

  assert.ok(eurLines.some((line) => line.id === 'open-eur-sell'));
  assert.equal(eurLines.some((line) => line.id === 'open-btc-buy'), false);
});

// Turning off "buy trades" hides every line of the BTC buy, including its SL and TP. Turning off
// "SL/TP levels" leaves only the entry line.
test('pane-local trade visibility controls buy/sell and persisted SL/TP lines', () => {
  // Same settings as the default, but with buy trades hidden.
  const hiddenBuyLines = buildFor('BTCUSD', {
    ...DEFAULT_CHART_SHOW_ON_CHART,
    buyTrade: false,
  });

  // Same settings as the default, but with SL/TP lines hidden.
  const hiddenStopsLines = buildFor('BTCUSD', {
    ...DEFAULT_CHART_SHOW_ON_CHART,
    slTpLevels: false,
  });

  // No BTC lines at all when buys are hidden; only the entry line when SL/TP are hidden.
  assert.equal(hiddenBuyLines.length, 0);
  assert.deepEqual(hiddenStopsLines.map((line) => line.id), ['open-btc-buy']);
});

// This stops a side pane from changing saved SL/TP by accident.
test('pane-owned draft guides merge without making persisted protection draggable', () => {
  // A draft SL line (a stop loss the user is still moving, not yet saved), sent to this pane as an
  // extra line with a drag key.
  const draft = {
    id: 'chart-trade-sl-preview',
    price: 62_650,
    color: '#F23645',
    lineWidth: 1,
    lineStyle: 2,
    axisLabelVisible: false,
    title: 'SL',
    labelSideText: 'SL',
    labelValueText: '-1.52 USD',
    labelPlacement: 'line' as const,
    dragKey: 'draft-only',
  };

  const lines = buildFor('BTCUSD', DEFAULT_CHART_SHOW_ON_CHART, [draft]);

  // The draft keeps its drag key, while all the saved lines of the position stay not draggable.
  assert.ok(lines.some((line) => line.id === draft.id && line.dragKey === 'draft-only'));
  assert.equal(
    lines.filter((line) => line.id !== draft.id).some((line) => line.dragKey !== undefined),
    false,
  );
});
