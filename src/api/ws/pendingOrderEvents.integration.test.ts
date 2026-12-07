/**
 * ============================================================================
 * TEST FILE: pendingOrderEvents.integration.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It checks the whole path of a pending order message from the trade socket:
 *   the message arrives, the list of pending orders in the app changes, the
 *   user gets a notification when needed, and the chart draws the right lines.
 *   (A pending order is an order that waits until the market reaches its price.)
 *
 * HOW THIS TEST RUNS THE REAL CODE (important, it is unusual)
 *   The trading socket service imports React Native, so it cannot simply be
 *   imported here. Instead the test:
 *     1. reads the service file as plain text and parses it with the
 *        TypeScript parser,
 *     2. finds the service class and CUTS OUT the body of its message handler
 *        method (the method that handles one incoming message),
 *     3. wraps that body in a small plain function and turns it into normal
 *        JavaScript,
 *     4. runs it in a separate sandbox. Every outside name the handler uses is
 *        given by the test: the real pending order helpers, the real frame
 *        reader, the real identity check, and stores from a test harness.
 *   So the real handler code runs, without React Native. If that method is
 *   renamed, or starts to use a new outside name, this test must be updated.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "ws.handle(message)" feeds one socket message to the real handler
 *   - "h" is the test harness: a fake account plus the real pending order store
 *     and the real notification store
 */

// Node's built-in tools: compare values, read files, register tests, run code
// in a sandbox. "ts" is the TypeScript compiler, used to parse and convert code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// The harness: a fake account owner, the real pending order and notification stores.
import { makePendingGatewayHarness } from '../../../tests/helpers/pendingGateway';

// The real helpers the handler needs.
import { pendingEventNotification, pendingOrderEventKind } from './pendingOrderEvents';
import { parseTradeSocketFrame } from './tradeSocketProtocol';
import { payloadMatchesSocketIdentity } from './socketPayloadIdentity';

// The real chart code, used to check the lines drawn for orders and positions.
import { buildChartOverlayPayload, CHART_LINE_STYLE } from '../../features/chart/chartOverlays';
import { resolveOpenPositionTradeColors } from '../../features/chart/chartOverlays/livePnlColors';
import { pendingOrdersToChartOrders } from '../../features/trade/pendingOrderPresentation';
import type { PositionItem } from '../../domain/tradingModels';

// Step 1: read the service file as text and parse it.
const file = ts.createSourceFile('BrokerRealtimeService.ts', readFileSync('src/api/ws/BrokerRealtimeService.ts','utf8'), ts.ScriptTarget.Latest, true);

// Step 2: find the service class, then its handleMessage method.
const service = file.statements.find(statement => ts.isClassDeclaration(statement) && statement.name?.text === 'BrokerRealtimeService') as ts.ClassDeclaration;
const method = service.members.find(member => ts.isMethodDeclaration(member) && member.name.getText(file) === 'handleMessage') as ts.MethodDeclaration;

// Step 3: wrap the method body in a plain function and turn it into JavaScript.
const code = ts.transpileModule('exports.handle = function(payload, identity) ' + method.body!.getText(file), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

// Step 4: runs the cut-out handler in a sandbox for one test, and records what
// it asked for (position reloads and cache refreshes).
function realtime(h: ReturnType<typeof makePendingGatewayHarness>) {
  // The account logins for which the handler asked to reload positions.
  const refreshes: string[] = [];

  // The lists of saved data (caches) the handler asked to refresh.
  const invalidations: string[][] = [];

  // The sandbox writes the handler function into this object.
  const exports: { handle?: (payload: unknown, identity: unknown) => boolean } = {};

  // Run the code. The object below gives every outside name the handler uses:
  runInNewContext(code, {
    // the real helpers,
    exports, pendingOrderEventKind, pendingEventNotification, parseTradeSocketFrame, payloadMatchesSocketIdentity,

    // small stand-ins for helpers that live inside the service file,
    normalizeChannel: (value: unknown) => String(value ?? '').trim(),
    sameIdentity: (left: unknown, right: unknown) => left === right,

    // the harness check "is this still the current account?",
    isActiveBrokerSessionCurrent: h.isCurrent, isActiveBrokerSessionOwnerStampCurrent: h.isCurrent,

    // one more stand-in: gives back the value only when it is a plain object,
    asRecord: (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value : null,

    // the pending order store and the notification store of the harness,
    normalizePendingOrderDto: h.normalizePendingOrderDto,
    upsertPendingOrder: h.upsertPendingOrder, removePendingOrder: h.removePendingOrder,
    usePendingOrdersState: h.usePendingOrdersState, notifyPendingOrder: h.notifyPendingOrder,

    // a fake positions store that records each reload request,
    usePositionsState: { getState: () => ({ refreshPositions: (login: string) => { refreshes.push(login); return Promise.resolve(); } }) },

    // and a fake cache refresh that records which lists were refreshed.
    appQueryClient: {}, invalidateSessionQueryRoots: (_client: unknown, _namespace: string, roots: string[]) => { invalidations.push([...roots]); return Promise.resolve(); },

    // best-effort command correlation hook added to BrokerRealtimeService.handleMessage.
    notifyOrderCommandRealtimeEvent: () => {},
  });

  // The current account of the harness.
  const owner = h.owner;

  // A tiny stand-in for the service object ("this" inside the handler).
  const instance = {
    activeIdentity: owner,
    activeOwnerStamp: owner,
    resolveEventOwnerStamp(identity: unknown) {
      return h.isCurrent(this.activeOwnerStamp) && this.activeIdentity === identity ? this.activeOwnerStamp : null;
    },
  };

  // Give the test a simple way to feed one message, plus the recorded lists.
  return { handle: (payload: unknown) => exports.handle!.call(instance, payload, owner), refreshes, invalidations };
}

// A sample pending buy limit order, as the server sends it.
const row = { ticket: 13358, symbol: 'BTCUSD', type: 'buy_limit', side: 'BUY', volume: 0.01, price: 90,
  price_limit: 0, sl: 0, tp: 0, time_in_force: 'GTC', status: 'PENDING', created_at: '2026-10-24T06:51:10Z' };

// RULE: placed, modified and cancelled events update the shared list of pending
// orders and refresh the order lists. It runs twice: once with the upper case
// event names, once with the lower case names that start with pending order.
for (const [placed, modified, cancelled] of [
  ['ORDER_PLACED','ORDER_MODIFIED','ORDER_CANCELLED'],
  ['pending_order_placed','pending_order_modified','pending_order_cancelled'],
]) test(`${placed} / ${modified} / ${cancelled} update the shared list and refresh history`, () => {
  const h = makePendingGatewayHarness();
  const ws = realtime(h);

  // Placed: the order appears in the list.
  assert.equal(ws.handle({ type: placed, data: row }), true);
  assert.equal(h.usePendingOrdersState.getState().orders[0].ticket, 13358);

  // Modified: new price, stop loss removed, new take profit, new expiry.
  assert.equal(ws.handle({ type: modified, data: { ticket: 13358, price: 91, sl: null, tp: 95, time_in_force: 'GTD', expiry: 1800000000 } }), true);
  const order = h.usePendingOrdersState.getState().orders[0];
  assert.equal(order.price, '91'); assert.equal(order.sl, null); assert.equal(order.tp, '95');
  assert.equal(order.timeInForce, 'GTD'); assert.equal(order.expiry, 1800000000);

  // Cancelled: the list is empty, and the order list cache was refreshed.
  assert.equal(ws.handle({ type: cancelled, data: { ticket: 13358 } }), true);
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);
  assert.ok(ws.invalidations.at(-1)!.includes('ordersByLogin'));
});

// RULE: a filled or an expired order is removed from the list and the user gets
// exactly ONE notification, even when the same message arrives twice. A fill
// also reloads the positions (the order became a position).
for (const event of ['ORDER_FILLED','order_filled','ORDER_EXPIRED','pending_order_expired']) test(`${event} removes active order and notifies once`, () => {
  const h = makePendingGatewayHarness();
  const ws = realtime(h);

  // Place the order first.
  ws.handle({ type: 'ORDER_PLACED', data: row });

  // The fill or expiry message in the nested shape, sent twice.
  const frame = { channel: `orders.${h.owner.accountLogin}`, data: { type: event, data: { ...row, fill_price: 89.75 } } };
  ws.handle(frame); ws.handle(frame);

  // The order is gone, and there is one notification.
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);
  const notices = h.usePendingOrderNotifications.getState().notifications;
  assert.equal(notices.length, 1);

  // A fill: the text shows the fill price, and the positions are reloaded.
  if (event.toLowerCase().includes('filled')) {
    assert.match(notices[0].message, /Order #13358 filled: BUY 0.01 BTCUSD @ 89.75/);
    assert.ok(ws.refreshes.includes(h.owner.accountLogin));

  // An expiry: the expired text.
  } else assert.equal(notices[0].message, 'Pending order #13358 expired');
});

// RULE: an event for another account, or one that arrives after the user
// switched account, changes nothing.
test('events from another account and retained old socket callbacks cannot affect the active account', () => {
  const h = makePendingGatewayHarness();
  const ws = realtime(h);

  // The order belongs to another account: refused, the list stays empty.
  assert.equal(ws.handle({ type: 'ORDER_PLACED', data: { ...row, account_login: 200020 } }), false);
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);

  // The user switched account. The old handler is no longer current: refused.
  h.switchAccount(200020);
  assert.equal(ws.handle({ type: 'ORDER_PLACED', data: row }), false);
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);
  assert.equal(h.usePendingOrderNotifications.getState().notifications.length, 0);
});

// RULE (for each of the six pending order types): while the order waits, the
// chart draws a dashed line in the side color at the order price. Only a
// confirmed fill turns it into a normal position line, at the fill price and
// with the position id.
for (const type of ['buy_limit','sell_limit','buy_stop','sell_stop','buy_stop_limit','sell_stop_limit'] as const) {
  test(`${type} stays orange while pending and becomes a normal market position only after a confirmed fill`, () => {
    const h = makePendingGatewayHarness();
    const ws = realtime(h);

    // Build the pending order for this type: buy at 90 or sell at 110. Stop
    // limit types also get a limit price.
    const side = type.startsWith('sell') ? 'sell' : 'buy';
    const pending = { ...row, type, side: side.toUpperCase(), price: side === 'buy' ? 90 : 110,
      price_limit: type.endsWith('stop_limit') ? 100 : 0 };

    // A second pending order with the next ticket. It must keep its line.
    const peer = { ...pending, ticket: pending.ticket + 1 };

    // The chart setup: scope, colors, fill price, and the other chart inputs.
    const scope = { sessionScope: h.owner.cacheNamespace, dataContextSig: 'BTCUSD:M1', chartGeneration: 3, symbol: 'BTCUSD' };
    const colors = { background: '#000', foreground: '#fff', grid: '#333', candlesUptrend: '#0f0', candlesDowntrend: '#f00',
      hollowBody: '#000', barsUptrend: '#0f0', barsDowntrend: '#f00', lineBody: '#fff',
      tradeOpen: '#2962FF', tradeTpSl: '#22c55e', tradeStopOut: '#ef4444' };

    const fillPrice = side === 'buy' ? 89.75 : 110.25;
    const base = { chartSymbol: 'BTCUSD', candles: [], colors, sellColor: '#F23645', accountCurrency: 'USD',
      positionControlScope: scope, showOnChart: { buyTrade: true, sellTrade: true, slTpLevels: true },
      liveBid: fillPrice, liveAsk: fillPrice + 0.01 };

    // Builds the chart lines from the given positions and the current pending orders.
    const build = (positions: PositionItem[] = []) => buildChartOverlayPayload({ ...base, positions,
      orders: pendingOrdersToChartOrders(h.usePendingOrdersState.getState().orders) });

    // Place both orders. Before the fill: side color, dotted, at the order price.
    ws.handle({ type: 'ORDER_PLACED', data: pending });
    ws.handle({ type: 'ORDER_PLACED', data: peer });
    const expectedSideColor = side === 'buy' ? '#2962FF' : '#F23645';
    const before = build().priceLines.find(line => line.id === `order-entry-${pending.ticket}`)!;
    assert.equal(before.color, expectedSideColor);
    assert.equal(before.lineStyle, CHART_LINE_STYLE.Dotted);
    assert.equal(before.price, pending.price, 'a crossed market quote cannot pretend the order has executed');

    // The server says the order is triggered. That is not a fill yet: the
    // order stays pending, keeps its color, and positions are not reloaded.
    ws.handle({ type: 'ORDER_MODIFIED', data: { ticket: pending.ticket, trigger_phase: 'triggered' } });
    assert.equal(h.usePendingOrdersState.getState().orders.find(order => order.ticket === pending.ticket)?.triggerPhase, 'triggered');
    assert.equal(build().priceLines.find(line => line.id === `order-entry-${pending.ticket}`)?.color, expectedSideColor);
    assert.equal(ws.refreshes.length, 0, 'a trigger phase alone is not a confirmed execution');

    // Keep a copy of the list from before the fill (used below as a late, old list).
    const staleSnapshot = [...h.usePendingOrdersState.getState().orders];

    // The confirmed fill: positions are reloaded and the order line disappears.
    ws.handle({ channel: `orders.${h.owner.accountLogin}`, data: { type: 'ORDER_FILLED',
      data: { ...pending, status: 'FILLED', fill_price: fillPrice, position_ticket: 90123 } } });
    assert.ok(ws.refreshes.includes(h.owner.accountLogin), 'the fill must refresh broker-confirmed positions');
    assert.equal(build().priceLines.some(line => line.id.startsWith(`order-entry-${pending.ticket}`)), false);

    // A late list or placed callback must not repaint the filled order.
    h.publishPendingOrdersSnapshot(h.owner, staleSnapshot);
    ws.handle({ type: 'ORDER_PLACED', data: pending });
    assert.equal(build().priceLines.some(line => line.id === `order-entry-${pending.ticket}`), false);

    // The new position from the fill. Its line must look exactly like the line
    // of a normal market position: fill price, dashed, side color, no order controls.
    const position: PositionItem = { id: '90123', symbol: 'BTCUSD', side, volume: 0.01,
      openPrice: fillPrice, currentPrice: fillPrice + 0.1, pnl: 0.1, swap: 0,
      openTime: '2026-10-28T06:51:10Z', sl: 0, tp: 0 };

    const after = build([position]);
    const executed = after.priceLines.find(line => line.id === 'open-90123')!;
    const normalMarket = buildChartOverlayPayload({ ...base, positions: [position], orders: [] })
      .priceLines.find(line => line.id === 'open-90123')!;
    assert.deepEqual(executed, normalMarket, 'filled orders use exactly the regular market-position style and controls');
    assert.equal(executed.price, fillPrice, 'use the broker fill price and position ID, not the pending price or ticket');
    assert.equal(executed.lineStyle, CHART_LINE_STYLE.Dashed);
    const expectedTradeColors = resolveOpenPositionTradeColors(
      colors.background,
      colors.tradeOpen,
      base.sellColor,
      { up: colors.candlesUptrend, down: colors.candlesDowntrend },
    );
    assert.equal(
      executed.labelSideColor,
      side === 'buy' ? expectedTradeColors.profitColor : expectedTradeColors.lossColor,
    );
    assert.equal(executed.pendingOrderControl, undefined);

    // The second pending order still has its own line in its side color.
    assert.equal(after.priceLines.find(line => line.id === `order-entry-${peer.ticket}`)?.color, expectedSideColor,
      'other pending orders keep their side color');
  });
}
