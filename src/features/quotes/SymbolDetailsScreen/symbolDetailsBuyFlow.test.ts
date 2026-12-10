// =============================================================================
// FILE: symbolDetailsBuyFlow.test.ts
//
// What this test file protects:
// What happens when the user taps Buy or Sell on the symbol details (Properties) screen. With "One
// Click" trading on, the order is sent at once and each result shows in its own small popup
// ("receipt"). With One Click off, the order ticket screen opens instead and nothing is sent.
// Without a usable price, no order is sent.
//
// How it checks: it reads the details screen source, cuts out the real Buy/Sell handler, and runs
// it in a sandbox where everything it uses is a small fake that records what happened (order
// requests, page moves, alerts). The receipt popups use the real receipt helpers. The last test
// reads the source as text.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createMarketOrderIntentId } from '../../../api/orders/marketOrderInFlight';
import { createMarketTradeReceiptCallbacks } from '../../trade/marketTradeReceiptCallbacks';
import { createChartTradeReceiptStackController } from '../../chart/components/chartTradeReceiptStackController';

// Read the details screen and find the Buy/Sell handler in its code tree.
const source = readFileSync('src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx', 'utf8');
const file = ts.createSourceFile('SymbolDetailsScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler: ts.Expression | undefined;

const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'handleTrade') handler = node.initializer;
  ts.forEachChild(node, visit);
};

visit(file); assert.ok(handler);

// Builds one test setup: One Click on or off, and whether the current price allows trading. It
// returns the handler plus the recorded requests, events, alerts, page moves and receipts.
function harness(enabled: boolean, quoteAllowed = true) {
  const requests: any[] = [], events: string[] = [], alerts: any[] = [];
  const state = { oneClickAccepted: enabled, tradeVolume: 0.01 };
  const navigation: any[] = [];
  const receipts = createChartTradeReceiptStackController({ terminalDismissMs: 0 });
  let nextReceiptId = 1;

  // Everything the handler uses, replaced by fakes: a BTCUSD symbol with size limits, the price
  // check, the logged-in account 123, the order sender (records each request), receipt creation,
  // alerts, navigation and data prefetch.
  const scope = {
    symbol: 'BTCUSD', oneClickAccepted: enabled, isPending: false,
    tradeTapLockRef: { current: false }, q: { minVolume: 0.01, maxVolume: 10 }, liveQuote: {},
    markTradeIntent() {}, requestOrrnnDemoTradeAuth: () => false,
    setActiveSide: (side: unknown) => events.push(`busy:${side}`),
    resolveSessionQuoteActionAvailability: () => ({ allowed: quoteAllowed }),
    recordBlockedPriceAction() {}, quoteActionBlockMessage: () => 'Missing quote',
    captureActiveBrokerSessionProvenance: () => ({ identity: { accountLogin: '123' } }),
    isMarketOrderFeedbackCurrent: () => true,
    resolveTradingLogin: () => 123, resolveTradingLoginString: () => '123',
    useUserPreferences: { getState: () => state },
    placeOrder: (payload: any, callbacks: any) => { events.push('POST'); requests.push({ payload, callbacks }); },
    createMarketOrderIntentId,
    createTradeReceipt: (trade: any) => createMarketTradeReceiptCallbacks(receipts,
      { ...trade, queueId: nextReceiptId++, status: 'pending' }, () => true),
    Alert: { alert: (...args: any[]) => alerts.push(args) }, t: (value: string) => value,
    router: { navigate: (route: unknown) => { events.push('navigation'); navigation.push(JSON.parse(JSON.stringify(route))); } },
    prefetchOrderTicketData: () => { events.push('prefetch'); },
  };

  // Turn the handler into plain JavaScript and run it with the fakes above.
  const press = runInNewContext(ts.transpileModule(`(${handler!.getText(file)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, scope);

  return { press, requests, events, alerts, state, navigation, receipts };
}

// With One Click on, each tap sends one order at once (10 fast taps give 10 orders, each with its
// own id), and each fill result shows its exact ticket and price in its own receipt, even when
// results arrive in reverse order. No alert, no page move.
test('quote-details Buy/Sell dispatches immediately with One Click ON and displays the exact fill', () => {
  for (const side of ['buy', 'sell']) {
    const h = harness(true);
    h.press(side);
    assert.equal(h.requests.length, 1); assert.equal(h.requests[0].payload.side, side);
    assert.deepEqual(h.events, ['POST']);
    for (let tap = 1; tap < 10; tap++) h.press(side);
    assert.equal(h.requests.length, 10);
    assert.equal(new Set(h.requests.map(request => request.payload.frontendIntentId)).size, 10);
    assert.equal(h.receipts.getSnapshot().length, 10);

    // The server answers each order as filled, newest first.
    for (let index = 9; index >= 0; index--) {
      const callbacks = h.requests[index].callbacks;
      callbacks.onSuccess({ status: 'filled', position_ticket: `900719925474099${index}`, price: 81621.851234 + index });
      callbacks.onSettled();
    }

    h.receipts.getSnapshot().forEach((row, index) => {
      assert.equal(row.status, 'confirmed');
      assert.equal(row.feedback?.ticket, `900719925474099${index}`);
      assert.equal(row.feedback?.price, 81621.851234 + index);
    });

    assert.equal(h.alerts.length, 0, 'each result updates its own stacked popup');
    assert.ok(!h.events.includes('navigation'));
    assert.ok(!h.events.includes('prefetch'));
  }
});

// With One Click off, no order is sent; the order ticket page opens for the symbol and side, and
// only then is its data loaded.
test('One Click OFF opens quote-details order ticket before prefetch without submitting', () => {
  for (const initiallyEnabled of [false, true]) for (const side of ['buy', 'sell']) {
    const h = harness(initiallyEnabled, false);
    h.state.oneClickAccepted = false;
    h.press(side);
    assert.equal(h.requests.length, 0);
    assert.deepEqual(h.events, ['navigation', 'prefetch']);
    assert.deepEqual(h.navigation, [{ pathname: '/trade/order-ticket', params: { symbol: 'BTCUSD', side, origin: 'quotes' } }]);
  }
});

// Without a usable price, One Click does not send anything; it shows one alert instead.
test('a missing quote cannot execute a direct order with One Click ON', () => {
  const stale = harness(true, false);
  stale.press('buy');
  assert.equal(stale.requests.length, 0);
  assert.equal(stale.alerts.length, 1);
  assert.equal(stale.receipts.getSnapshot().length, 0);
  assert.ok(!stale.events.includes('navigation'));
});

// The Buy and Sell buttons sit inside a ScrollView: they avoid touch-down firing on iOS
// (no activateOnTouchStart; activateOnPressIn only off iOS) while keeping zero press delay and no
// timer-based tap unlock.
test('quote-details trade actions activate on touch-down without a timer-based reset', () => {
  for (const side of ['buy', 'sell']) {
    const pattern = `onPress={() => handleTrade('${side}')}`;
    let cursor = 0;
    let matchCount = 0;
    while (true) {
      const start = source.indexOf(pattern, cursor);
      if (start < 0) break;
      matchCount += 1;
      const props = source.slice(start, source.indexOf('latencyLabel=', start));
      assert.match(props, /activateOnPressIn=\{Platform\.OS !== 'ios'\}[\s\S]*unstable_pressDelay=\{0\}/);
      assert.doesNotMatch(props, /activateOnTouchStart/);
      cursor = start + pattern.length;
    }
    assert.ok(matchCount > 0);
  }

  assert.doesNotMatch(handler!.getText(file), /setTimeout|releaseTradeTapLockAfter/);
});
