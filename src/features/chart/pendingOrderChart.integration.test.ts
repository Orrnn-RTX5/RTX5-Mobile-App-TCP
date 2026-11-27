// =============================================================================
// FILE: pendingOrderChart.integration.test.ts
//
// Integration tests for pending orders on the chart. A pending order is an order waiting for a
// price (for example "buy stop limit at 110"). The chart shows each pending order as dashed
// horizontal price lines with a label, and the user can tap a line to edit the order.
//
// How it checks: the first test uses a test harness with a fake trading server and the real
// pending-order store. It places an order, then runs the real chart overlay builder and checks the
// price lines it makes. The second test runs the real bridge message parser (the code that reads
// messages from the chart WebView) and also reads the chart screen source as text.
//
// It protects: the order line look and label, that the edit action carries the right account/chart
// scope, that lines follow the symbol and disappear after cancel, and that taps with a bad ticket
// number are rejected.
// =============================================================================

// Test tools, the chart overlay builder, the bridge message parser, the converter from stored
// pending orders to chart orders, and the fake trading server harness.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildChartOverlayPayload, CHART_LINE_STYLE } from './chartOverlays';
import { parseChartBridgeMessage } from './chartWebViewBoundary';
import { pendingOrdersToChartOrders } from '../trade/pendingOrderPresentation';
import { makePendingGatewayHarness } from '../../../tests/helpers/pendingGateway';

// Simple chart colors; the values do not matter for these checks.
const colors = { background: '#000', foreground: '#fff', grid: '#333', candlesUptrend: '#0f0', candlesDowntrend: '#f00',
  hollowBody: '#000', barsUptrend: '#0f0', barsDowntrend: '#f00', lineBody: '#fff', tradeOpen: '#0f0', tradeTpSl: '#0f0', tradeStopOut: '#f00' };

// The "scope" that ties a chart tap to one account, one symbol + timeframe and one chart build. A
// tap from an old chart or another account can then be detected and ignored.
const scope = { sessionScope: 'test-account-200019', dataContextSig: 'BTCUSD:M1', chartGeneration: 3, symbol: 'BTCUSD' };

// Places a real pending order through the fake server, then checks the chart lines:
// the entry line is dashed and labelled with ticket, type, volume and price, it carries the edit
// scope, every order price gets a line, other symbols show nothing, and cancel removes the lines.
test('placed orders render dashed ticket labels with a scoped edit action and disappear after cancellation', async () => {
  // Place a buy stop limit order on BTCUSD with SL 99 and TP 101 (stop loss / take profit), then
  // load the order list from the fake server.
  const h = makePendingGatewayHarness();
  const result = await h.placePendingOrder({ account_login: 200019, symbol: 'BTCUSD', side: 'buy', type: 'buy_stop_limit',
    volume: 0.01, price: 110, price_limit: 100, sl: 99, tp: 101 });
  await h.listPendingOrders();

  // Builds the chart overlay for a symbol using the stored pending orders. Open trades and trade
  // markers are turned off so only order lines are present.
  const build = (symbol: string) => buildChartOverlayPayload({ chartSymbol: symbol, candles: [], positions: [],
    orders: pendingOrdersToChartOrders(h.usePendingOrdersState.getState().orders), colors, sellColor: '#f00',
    positionControlScope: scope, showOnChart: { buyTrade: false, sellTrade: false, slTpLevels: false } });

  const lines = build('BTCUSD').priceLines;

  // Find the entry line of the new order by its ticket number.
  const entry = lines.find(line => line.id === `order-entry-${result.ticket}`)!;
  const stopLimit = lines.find(line => line.id === `order-stop-limit-${result.ticket}`)!;
  assert.equal(entry.lineStyle, CHART_LINE_STYLE.Dotted);
  assert.equal(stopLimit.lineStyle, CHART_LINE_STYLE.Dotted);
  assert.match(entry.title, new RegExp(`#${result.ticket} BUY STOP LIMIT 0.01 @ 110`));
  assert.deepEqual({ ...entry.pendingOrderControl }, { ...scope, ticket: Number(result.ticket) });
  assert.deepEqual({ ...stopLimit.pendingOrderControl }, { ...scope, ticket: Number(result.ticket) });

  // One line each for SL, limit price, TP and stop price.
  assert.deepEqual(lines.map(line => line.price).sort((a, b) => a - b), [99, 100, 101, 110]);

  // A chart for another symbol must not show this order.
  assert.equal(build('EURUSD').priceLines.length, 0);

  // After the order is cancelled, its lines go away.
  await h.cancelPendingOrder(Number(result.ticket));
  assert.equal(build('BTCUSD').priceLines.length, 0);
});

// A tap message from the chart keeps its ticket and scope when parsed. A ticket or chart build
// number sent as text instead of a number is rejected, so a broken message cannot edit the wrong
// order. The chart screen's handler must check the scope before opening the editor.
test('pending chart taps preserve ticket and context; malformed tickets are rejected at the bridge', () => {
  const action = { type: 'CHART_PENDING_ORDER_ACTION', ...scope, ticket: 1001 };
  assert.deepEqual(parseChartBridgeMessage(JSON.stringify(action)), action);
  assert.equal(parseChartBridgeMessage(JSON.stringify({ ...action, ticket: '1001' })), null);
  assert.equal(parseChartBridgeMessage(JSON.stringify({ ...action, chartGeneration: '3' })), null);

  // Cut out the pending-order tap handler from the chart screen source: from its message type
  // check up to the next message type check.
  const source = readFileSync('src/features/chart/ChartScreen.native.tsx', 'utf8');
  const start = source.indexOf("msg.type === 'CHART_PENDING_ORDER_ACTION'");
  assert.ok(start >= 0);
  const handler = source.slice(start, source.indexOf("msg.type === 'CHART_POSITION_ACTION'", start));
  assert.match(handler, /sessionScope/);
  assert.match(handler, /dataContextSig/);
  assert.match(handler, /chartGeneration/);
  assert.match(handler, /pending-order/);
});
