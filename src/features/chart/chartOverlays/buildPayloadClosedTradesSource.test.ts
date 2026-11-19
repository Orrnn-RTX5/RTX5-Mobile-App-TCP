// =============================================================================
// FILE: buildPayloadClosedTradesSource.test.ts
//
// Tests for the trade history part of the chart overlays: arrows on the candles where the user
// opened and closed trades, and a thin connector line between the entry and the exit. How it
// checks: the first test reads buildPayload.ts as text and searches for the wiring. The other
// tests run the real builders with one closed buy (and one open sell) and check the arrows and
// connector segments. Rules protected here:
// - a closed position gives an entry arrow, an exit arrow and one connector, at exact prices;
// - the "trade history" switch works on its own, separate from the buy/sell line switches;
// - with the history switch off, even the arrow of a still-open trade is hidden.
// =============================================================================

// Test tools, file reading helpers, the overlay payload builder and the trade history builder.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { buildChartOverlayPayload } from './buildPayload';
import { buildChartTradeHistoryOverlay } from './tradeHistory';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Two one-minute candles.
const candles = [
  { time: 1_700_000_000, open: 1, high: 2, low: 0.5, close: 1.5 },
  { time: 1_700_000_060, open: 1.5, high: 2.1, low: 1.4, close: 2 },
];

// A closed buy position as the server sends it: opened at 1.2 inside the first candle, closed at
// 1.18 inside the second candle, with a loss of 4.
const closedBuy = {
  ticket: 7,
  account_login: 1,
  symbol: 'EURUSD',
  side: 'buy' as const,
  volume: 0.2,
  price_open: 1.2,
  price_close: 1.18,
  profit: -4,
  swap: 0,
  time_create: 1_700_000_010,
  time_update: 1_700_000_070,
  time_close: 1_700_000_070,
};

// The payload builder calls the trade history builder, passes its connector segments on, and
// builds history only when the switch is on and there are positions, closed positions or deals (a
// deal is one executed buy or sell).
test('overlay payload wires exact trade-history arrows and finite connector segments', () => {
  const source = readSource('src/features/chart/chartOverlays/buildPayload.ts');
  assert.match(source, /buildChartTradeHistoryOverlay/);
  assert.match(source, /const needsTradeHistory =/);
  assert.match(source, /tradeHistorySegments: historyOverlay\.tradeHistorySegments/);
  assert.match(source, /showTradeHistory && \(positions\.length > 0 \|\| closedPositions\.length > 0 \|\| deals\.length > 0\)/);
});

// When only closed positions are known (no deal list), each one still gives two arrows and one
// connector.
test('closed-position fallback produces exact buy-entry and sell-exit arrows plus one connector', () => {
  const overlay = buildChartTradeHistoryOverlay({
    chartSymbol: 'EURUSD',
    chartTimeframe: 'M1',
    candles,
    closedPositions: [closedBuy],
    buyColor: '#2962FF',
    sellColor: '#F23645',
  });

  // Entry: an up arrow under the price, in the buy color, on the candle where the trade opened.
  // Exit: a down arrow above the price, in the sell color (closing a buy is a sell), on the
  // closing candle. Both at the exact trade prices.
  assert.equal(overlay.markers.length, 2);
  assert.deepEqual(
    overlay.markers.map((marker) => ({
      time: marker.time,
      price: marker.price,
      position: marker.position,
      shape: marker.shape,
      color: marker.color,
    })),
    [
      {
        time: 1_700_000_000,
        price: 1.2,
        position: 'atPriceBottom',
        shape: 'arrowUp',
        color: '#2962FF',
      },
      {
        time: 1_700_000_060,
        price: 1.18,
        position: 'atPriceTop',
        shape: 'arrowDown',
        color: '#F23645',
      },
    ],
  );

  // One connector from the entry point to the exit point, in the buy color (the trade's side).
  assert.deepEqual(overlay.tradeHistorySegments.map((segment) => ({
    fromTime: segment.fromTime,
    fromPrice: segment.fromPrice,
    toTime: segment.toTime,
    toPrice: segment.toPrice,
    color: segment.color,
  })), [{
    fromTime: 1_700_000_000,
    fromPrice: 1.2,
    toTime: 1_700_000_060,
    toPrice: 1.18,
    color: '#2962FF',
  }]);
});

// With the buy and sell line switches off, the history switch alone decides if the arrows and
// connector are drawn.
test('trade history toggle is independent from open Buy/Sell visibility', () => {
  // Builder input: no open positions, the closed buy, minimal colors, all line switches off.
  const baseInput: Parameters<typeof buildChartOverlayPayload>[0] = {
    chartSymbol: 'EURUSD',
    chartTimeframe: 'M1',
    candles,
    positions: [],
    closedPositions: [closedBuy],
    colors: {
      tradeOpen: '#2962FF',
      tradeTpSl: '#089981',
      tradeStopOut: '#F23645',
    } as any,
    sellColor: '#F23645',
    showOnChart: { buyTrade: false, sellTrade: false, slTpLevels: false },
  };

  // History on: two arrows and one connector. History off: none.
  const visible = buildChartOverlayPayload({ ...baseInput, showTradeHistory: true });
  assert.equal(visible.markers.length, 2);
  assert.equal(visible.tradeHistorySegments.length, 1);

  const hidden = buildChartOverlayPayload({ ...baseInput, showTradeHistory: false });
  assert.deepEqual(hidden.markers, []);
  assert.deepEqual(hidden.tradeHistorySegments, []);
});

// An open sell has only an entry arrow (no exit yet, so no connector). With the history switch
// off, the whole payload is empty.
test('trade history toggle hides a still-open arrow as well as completed arrows and connectors', () => {
  const baseInput: Parameters<typeof buildChartOverlayPayload>[0] = {
    chartSymbol: 'EURUSD',
    chartTimeframe: 'M1',
    candles,
    positions: [{
      id: '9',
      symbol: 'EURUSD',
      side: 'sell',
      volume: 0.1,
      openPrice: 1.19,
      currentPrice: 1.18,
      pnl: 1,
      swap: 0,
      openTime: new Date(1_700_000_010 * 1_000).toISOString(),
    }],
    colors: {
      tradeOpen: '#2962FF',
      tradeTpSl: '#089981',
      tradeStopOut: '#F23645',
    } as any,
    sellColor: '#F23645',
    showOnChart: { buyTrade: false, sellTrade: false, slTpLevels: false },
  };

  // History on: one entry arrow and no connector. History off: completely empty.
  const visible = buildChartOverlayPayload({ ...baseInput, showTradeHistory: true });
  assert.equal(visible.markers.length, 1);
  assert.deepEqual(visible.tradeHistorySegments, []);

  const hidden = buildChartOverlayPayload({ ...baseInput, showTradeHistory: false });
  assert.deepEqual(hidden, { priceLines: [], markers: [], tradeHistorySegments: [] });
});
