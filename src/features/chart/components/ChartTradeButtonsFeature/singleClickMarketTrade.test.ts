// =============================================================================
// FILE: singleClickMarketTrade.test.ts
//
// Tests what happens when the user taps Buy or Sell on the chart, with the "One Click Trading"
// setting on or off.
// - One Click ON: the tap sends a market order (an order filled at the current price) at once.
// - One Click OFF: the tap opens the Order Ticket screen and sends nothing.
//
// How it checks: it reads the real tap handlers (from the chart trade handler hook, and from the
// web chart screen) with the TypeScript parser, turns them into plain JavaScript, and runs them in
// a sandbox with fake app parts. The fakes record every order sent and every screen opened. Both
// chart button styles are tested: the compact one and the MT5 market one (MetaTrader 5 look).
// =============================================================================

// Test tools, the sandbox runner, the TypeScript parser, and the real helpers the handlers use
// (trade action, market order payload, immediate dispatch, order intent id).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { buildChartMarketOrderPayload, getChartTradeAction } from '../../chartTradeActions';
import { dispatchChartTradeImmediately } from './chartTradeDispatch';
import { createMarketOrderIntentId } from '../../../../api/orders/marketOrderInFlight';
import { safeRouterNavigate } from '../../../../utils/navigation';

// The chart trade handler hook, read as a syntax tree.
const file = ts.createSourceFile('useTradeHandler.ts', readFileSync(
  'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts', 'utf8'), ts.ScriptTarget.Latest, true);

// Finds a variable by name in a source file and returns the code of its value. Fails if missing.
function callback(name: string, sourceFile = file) {
  let expression: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(sourceFile) === name) expression = node.initializer;
    ts.forEachChild(node, visit);
  };

  visit(sourceFile); assert.ok(expression, name);

  return expression.getText(sourceFile);
}

// Builds a test setup for one setting and one button style. It loads the real execute and tap
// handlers with fake parts and returns the tap function plus the recorded orders, messages and
// screen changes. Overrides replace single fakes for one test.
function harness(oneClickAccepted: boolean, variant: 'compact' | 'mt5-market', overrides: Record<string, unknown> = {}) {
  // Records: sent orders, result messages, opened screens, and sides with an order still waiting.
  // The fake settings say EURUSD is on the chart and a login token exists.
  const orders: any[] = [], feedback: any[] = [], navigation: any[] = [];
  const pendingSides = new Set<string>();
  const state = { oneClickAccepted, chartSymbol: 'EURUSD', accountDetails: { credentials: { accessToken: 'test-only' } } };

  // Fake values and functions the handlers expect: 0.01 lot of EURUSD, a fresh quote (bid 1.1, ask
  // 1.1002), a trading login, no locks, and recorders for orders and screen changes. Each sent
  // order marks its side as waiting, like a real request in flight.
  const scope: any = {
    oneClickAccepted, variant, symbol: 'EURUSD', lotSize: 0.01, pointSize: 0.00001,
    comment: '', stopLossPrice: undefined, takeProfitPrice: undefined, protectionDraftId: undefined,
    chartWindowPaneId: 'main', nextChartTradeReceiptId: 1, executionDisabledRef: { current: false },
    marketClosedRef: { current: false }, marketClosedReasonRef: { current: undefined as string | undefined },
    getTradingErrorReceiptReason: () => undefined,
    isLiveTradingBlockedByReplay: () => false, REPLAY_TRADING_DISABLED_TOOLTIP: 'Trading is disabled during replay',
    useUserPreferences: { getState: () => state }, resolveSymbolExecutionOwnership: () => true,
    router: { navigate: (route: unknown) => navigation.push(JSON.parse(JSON.stringify(route))) },
    safeRouterNavigate,
    isSymbolExecutionOwner: undefined, requestOrrnnDemoTradeAuth: () => false, blockInvestorTradeAction: () => false, normalizeSymbol: (value: string) => value,
    getChartTradeAction, createMarketOrderIntentId, resolveTradingLogin: () => 123,
    resolveCurrentQuoteActionAvailability: () => ({ allowed: true, bid: 1.1, ask: 1.1002 }),
    emitTradeResult: (value: any) => feedback.push(value), recordBlockedPriceAction() {}, quoteActionBlockMessage: () => 'Unavailable',
    isNewMarketOrderProtectionBackendLocked: () => false, validateChartTradeProtectionLevels: () => ({ valid: true }),
    getApiLatencyNow: () => 1, dispatchChartTradeImmediately, emitTradeQueueEvent() {},
    isMarketOrderPending: (_symbol: string, side: string) => pendingSides.has(side),
    dispatchAcceptedChartTrade: (order: any) => { pendingSides.add(order.side); orders.push(order); }, logChartTradeDiagnostic() {}, markTradeIntent() {},
    runCriticalTradeAction: (_label: string, action: () => void) => action(),
    tradeTapLockRef: { current: false }, tradeTapLockSideRef: { current: null },
    acquireChartTradeButtonSharedLock: () => true, getChartTradeButtonSharedLockSide: () => null,
    showOrderTicketLaunch: () => { navigation.push('ticket'); return 1; }, markActiveTradeSide() {},
    scheduleOrderTicketLaunchNavigation: () => navigation.push('navigation'), releaseTradeTapLock() {},
    classifyTradingError: () => ({ title: 'Error', message: 'Error' }), reportAcceptedTradeResult() {},
    ...overrides,
  };

  // Load the real execute and tap handlers into the sandbox with these fakes.
  const exports: any = {};
  runInNewContext(ts.transpileModule(`const executeTrade = ${callback('executeTrade')}; exports.press = ${callback('handleTrade')};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...scope });

  return { press: exports.press, orders, feedback, navigation, scope, state, pendingSides };
}

// Rule: with One Click ON, one tap sends one order in the same call, with the right side, lot size
// and symbol, and opens no screen and shows no error.
test('one Buy/Sell tap dispatches immediately in both chart variants with One Click ON', () => {
  for (const variant of ['compact', 'mt5-market'] as const) {
    const h = harness(true, variant);
    h.press('buy');
    assert.equal(h.orders.length, 1, `${variant}: Buy must dispatch in the tap call`);
    assert.equal(h.orders[0].side, 'buy');
    h.press('sell');
    assert.equal(h.orders.length, 2);assert.equal(h.orders[1].side, 'sell');
    assert.equal(h.orders[0].volume, 0.01);assert.equal(h.orders[1].symbol, 'EURUSD');
    assert.deepEqual(h.navigation, []);assert.deepEqual(h.feedback, []);
  }
});

// Rule: ten fast taps send ten orders, even while earlier ones are still waiting. Each order has
// its own id, so the server can tell them apart.
test('native chart keeps every distinct Buy/Sell click while earlier requests are pending', () => {
  for (const variant of ['compact', 'mt5-market'] as const) for (const side of ['buy', 'sell']) {
    const h = harness(true, variant);
    for (let tap = 0; tap < 10; tap++) h.press(side);
    assert.equal(h.orders.length, 10);
    assert.equal(new Set(h.orders.map(order => order.frontendIntentId)).size, 10);
    assert.equal(new Set(h.orders.map(order => order.id)).size, 10);
    assert.ok(h.orders.every(order => order.side === side));
  }
});

// Rule: with One Click OFF the tap opens the Order Ticket for that symbol and side and sends
// nothing. Turning the setting on later never replays the old tap; only the next tap sends. The
// setting is read at tap time, so a change made after setup is used.
test('One Click OFF immediately opens the ticket without submitting, including after settings change', () => {
  for (const variant of ['compact', 'mt5-market'] as const) for (const side of ['buy', 'sell'] as const) {
    for (const initiallyEnabled of [false, true]) {
      const h = harness(initiallyEnabled, variant);
      h.state.oneClickAccepted = false;
      h.press(side);
      assert.equal(h.orders.length, 0, 'opening the ticket must never submit');
      assert.deepEqual(h.navigation, [{ pathname: '/trade/order-ticket', params: { symbol: 'EURUSD', side, origin: 'chart' } }]);
      h.state.oneClickAccepted = true;
      assert.equal(h.orders.length, 0, 'changing the setting must not replay a tap');
      h.press(side);
      assert.equal(h.orders.length, 1, 'the next explicit tap uses direct execution after enabling');
      assert.equal(h.orders[0].side, side);
    }
  }
});

// Rule: the SL/TP (stop loss / take profit) and the comment chosen on the chart are kept. With One
// Click ON they go into the order (comment trimmed). With One Click OFF they go to the Order
// Ticket as screen parameters.
test('selected chart protection and comment survive both direct execution and ticket navigation', () => {
  for (const enabled of [false, true]) {
    const h = harness(enabled, 'compact', {
      stopLossPrice: 1.09, takeProfitPrice: 1.12, protectionDraftId: 'draft-1', comment: ' chart trade ',
    });

    h.press('buy');
    if (enabled) {
      assert.equal(h.orders.length, 1);
      assert.equal(h.orders[0].stopLossPrice, 1.09);
      assert.equal(h.orders[0].takeProfitPrice, 1.12);
      assert.equal(h.orders[0].protectionDraftId, 'draft-1');
      assert.equal(h.orders[0].comment, 'chart trade');
      assert.deepEqual(h.navigation, []);
    } else {
      assert.equal(h.orders.length, 0);
      assert.deepEqual(h.navigation, [{ pathname: '/trade/order-ticket', params: {
        symbol: 'EURUSD', side: 'buy', origin: 'chart', sl: '1.09', tp: '1.12',
        protectionDraftId: 'draft-1', comment: 'chart trade',
      } }]);
    }
  }
});

// Rule: when the user is a guest and the login prompt opens, nothing is sent and no screen opens,
// whatever the setting is.
test('guest authentication still runs before order dispatch in either preference mode', () => {
  for (const enabled of [false, true]) {
    const h = harness(enabled, 'compact', { requestOrrnnDemoTradeAuth: () => true });
    h.press('buy');
    assert.equal(h.orders.length, 0);
    assert.deepEqual(h.navigation, []);
  }
});

// Rule: no order is sent when the chart is a preview with trading off, the lot size is zero, the
// quote is not allowed (for example too old), or there is no trading login.
test('disabled previews, invalid lot size, stale quotes and missing login cannot submit through the direct path', () => {
  // Break one thing at a time, load the handlers again with that change, and tap Buy.
  for (const blocked of ['preview', 'lot', 'quote', 'login']) {
    const h = harness(true, 'compact');
    if (blocked === 'preview') h.scope.executionDisabledRef.current = true;
    if (blocked === 'lot') h.scope.lotSize = 0;
    if (blocked === 'quote') h.scope.resolveCurrentQuoteActionAvailability = () => ({ allowed: false });
    if (blocked === 'login') h.scope.resolveTradingLogin = () => null;

    // Rebind the real callbacks with the changed tap-time context.
    const exports: any = {};
    runInNewContext(ts.transpileModule(`const executeTrade = ${callback('executeTrade')}; exports.press = ${callback('handleTrade')};`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, { exports, ...h.scope });

    exports.press('buy');
    assert.equal(h.orders.length, 0, blocked);assert.deepEqual(h.navigation, [], blocked);
  }
});

// Rule (web version): with the setting OFF the tap opens the Order Ticket without reading the
// quote. With it ON the tap sends one order at the current quote, and ten taps send ten orders
// with ten different ids.
test('web Buy/Sell opens the ticket when OFF and executes directly when ON', () => {
  // The web chart screen, read as a syntax tree.
  const webFile = ts.createSourceFile('ChartScreen.web.tsx', readFileSync(
    'src/features/chart/ChartScreen.web.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const enabled of [false, true]) for (const side of ['buy', 'sell'] as const) {
    // Fake setting, recorders, a counter of quote reads, and the fake parts the web handler needs.
    const state = { oneClickAccepted: enabled };
    const orders: any[] = [], navigation: any[] = [];
    let quoteReads = 0;
    const scope = {
      symbol: 'EURUSD', lotSize: 0.01, isPending: false, isPublicDemoTradePrompt: false,
      shouldLogTradeDiagnostics: false, tradeTapLockRef: { current: false },
      markTradeIntent() {}, requestOrrnnDemoTradeAuth: () => false,
      useUserPreferences: { getState: () => state }, router: { navigate: (route: unknown) => navigation.push(JSON.parse(JSON.stringify(route))) },
      safeRouterNavigate,
      getChartTradeAction, buildChartMarketOrderPayload, createMarketOrderIntentId,
      createTradeReceipt: () => ({}),
      getCurrentExecutableQuoteState: () => { quoteReads++; return { quote: { bid: 1.1, ask: 1.1002 } }; },
      resolveChartTradeQuoteAvailability: () => ({ allowed: true }),
      captureActiveBrokerSessionProvenance: () => ({ identity: { accountLogin: '123' } }),
      resolveTradingLogin: () => 123, placeOrder: (order: any) => orders.push(order),
      marketClosed: false, marketClosedMessage: 'Market is closed for EURUSD.',
      Alert: { alert: () => {} },
    };

    // Load the real web tap handler and tap once.
    const press = runInNewContext(ts.transpileModule(`(${callback('handleTrade', webFile)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, scope);

    press(side);
    assert.equal(orders.length, enabled ? 1 : 0);
    assert.equal(quoteReads, enabled ? 1 : 0, 'ticket navigation must not wait for quote processing');
    assert.deepEqual(navigation, enabled ? [] : [{ pathname: '/trade/order-ticket', params: { symbol: 'EURUSD', side, origin: 'chart' } }]);

    // With the setting ON, nine more taps must each send a new order.
    if (enabled) {
      assert.equal(orders[0].side, side);
      for (let tap = 1; tap < 10; tap++) press(side);
      assert.equal(orders.length, 10, 'each distinct click starts another request immediately');
      assert.equal(new Set(orders.map(order => order.frontendIntentId)).size, 10);
    }
  }
});

test('unaccepted One-Click disclaimer routes chart Buy/Sell to Order Ticket without popup and executes once accepted', () => {
  for (const side of ['buy', 'sell'] as const) {
    let disclaimerCalls = 0;
    const h = harness(true, 'compact', {
      requestOneClickRiskDisclaimer: () => {
        disclaimerCalls += 1;
      },
    });

    (h.state as any).oneClickDisclaimerAccepted = false;

    h.press(side);
    assert.equal(h.orders.length, 0, 'unaccepted disclaimer must never execute directly');
    assert.equal(disclaimerCalls, 0, 'chart Buy/Sell must not pop up the One-Click disclaimer modal');
    assert.deepEqual(h.navigation, [{ pathname: '/trade/order-ticket', params: { symbol: 'EURUSD', side, origin: 'chart' } }]);

    // Once the user accepts the disclaimer via the toolbar control, Buy/Sell executes directly.
    (h.state as any).oneClickDisclaimerAccepted = true;
    h.press(side);
    assert.equal(h.orders.length, 1);
    assert.equal(h.orders[0].side, side);
  }
});

// Rule: when the market is confirmed closed, a tap fires no order and opens
// no ticket in either One-Click mode; it shows a Market Closed error whose
// message carries the next opening time from the supplied reason.
test('market-closed taps are blocked with a clear reason and never submit or navigate', () => {
  for (const enabled of [true, false]) {
    for (const side of ['buy', 'sell'] as const) {
      const reason = 'Market is closed for EURUSD; next opening at Mon 09:00';
      const h = harness(enabled, 'compact', {
        marketClosedRef: { current: true },
        marketClosedReasonRef: { current: reason },
      });
      h.press(side);
      assert.equal(h.orders.length, 0, `${side} must not submit when closed`);
      assert.deepEqual(h.navigation, [], `${side} must not open the ticket when closed`);
      assert.equal(h.feedback.length, 1);
      assert.equal(h.feedback[0].title, 'Market Closed');
      assert.match(h.feedback[0].message, /next opening at Mon 09:00/);
      assert.equal(h.feedback[0].side, side);
    }
  }
});

// Rule (web): a market-closed tap shows the Market Closed alert and sends
// nothing, in either One-Click mode.
test('web market-closed taps alert Market Closed and never submit or navigate', () => {
  const webFile = ts.createSourceFile('ChartScreen.web.tsx', readFileSync(
    'src/features/chart/ChartScreen.web.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const enabled of [false, true]) for (const side of ['buy', 'sell'] as const) {
    const state = { oneClickAccepted: enabled };
    const orders: any[] = [], navigation: any[] = [], alerts: any[] = [];
    const scope = {
      symbol: 'EURUSD', lotSize: 0.01, isPublicDemoTradePrompt: false,
      markTradeIntent() {}, requestOrrnnDemoTradeAuth: () => false,
      useUserPreferences: { getState: () => state }, router: { navigate: (route: unknown) => navigation.push(JSON.parse(JSON.stringify(route))) },
      safeRouterNavigate,
      getChartTradeAction, buildChartMarketOrderPayload, createMarketOrderIntentId,
      createTradeReceipt: () => ({}),
      getCurrentExecutableQuoteState: () => ({ quote: { bid: 1.1, ask: 1.1002 } }),
      resolveChartTradeQuoteAvailability: () => ({ allowed: true }),
      captureActiveBrokerSessionProvenance: () => ({ identity: { accountLogin: '123' } }),
      resolveTradingLogin: () => 123, placeOrder: (order: any) => orders.push(order),
      marketClosed: true,
      marketClosedMessage: 'Market is closed for EURUSD; next opening at Mon 09:00',
      Alert: { alert: (title: string, message: string) => alerts.push([title, message]) },
    };
    const press = runInNewContext(ts.transpileModule(`(${callback('handleTrade', webFile)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, scope);
    press(side);
    assert.equal(orders.length, 0, side);
    assert.deepEqual(navigation, [], side);
    assert.deepEqual(alerts, [['Market Closed', 'Market is closed for EURUSD; next opening at Mon 09:00']]);
  }
});
