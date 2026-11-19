// =================================================================================================
// TEST FILE: pendingGateway.integration.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// An "integration test": it runs the REAL pending-order code (place, list, modify, cancel, history)
// together, against a fake trading server that lives in memory. The fake server and its helpers
// come from tests/helpers/pendingGateway.ts. That bundle is called the "harness"; below it is the
// variable "h".
//
// USEFUL PARTS OF THE HARNESS
//   - h.calls: every request that reached the fake server (method, address, body, Idempotency-Key
//     header).
//   - h.switchAccount: makes another account the logged-in one.
//   - h.holdNextList: keeps the next pending-list read waiting until the returned "release"
//     function is called.
//   - h.failures.nextWrite / h.failures.nextRead: makes the next write / read request fail with a
//     network error.
//   - h.symbolMisses / h.catalogSymbols: symbols the fake server refuses, and the broker spellings
//     its instrument list knows.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/pendingGateway.integration.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// Builds a fresh fake server with the real pending-order code connected to it.
import { makePendingGatewayHarness } from '../../../tests/helpers/pendingGateway';

// The list of pending order types.
import type { PendingOrderType } from './types';

// All six pending order types.
const types: PendingOrderType[] = ['buy_limit','sell_limit','buy_stop','sell_stop','buy_stop_limit','sell_stop_limit'];

// TESTS 1 to 12: the full life of a pending order, for each of the six types and for two accounts.
for (const login of [200019, 200020]) for (const type of types) {
  test(`Gateway contract: ${type} place/list/modify/clear/expiry/cancel/history on account ${login}`, async () => {
    // A fresh fake server for this test...
    const h = makePendingGatewayHarness();

    // ...logged in to this account.
    h.switchAccount(login);

    // Is it a buy type?
    const buy = type.startsWith('buy');

    // Is it a stop-limit type?
    const stopLimit = type.endsWith('_stop_limit');

    // PLACE the order with valid prices for its type (stop-limit types also get a limit price; SL
    // and TP are on the correct sides).
    const result = await h.placePendingOrder({
      // Account login, symbol, and pending order type.
      account_login: login, symbol: 'BTCUSD', type,

      // Trade direction, volume, trigger price, and optional stop-limit price.
      side: buy ? 'buy' : 'sell', volume: 0.01, price: 110, ...(stopLimit ? { price_limit: 100 } : {}),

      // Valid Stop Loss, Take Profit, and Good-Till-Cancelled time-in-force.
      sl: buy ? (stopLimit ? 99 : 109) : (stopLimit ? 101 : 111), tp: buy ? 112 : 98, time_in_force: 'GTC',
    });

    // The ticket of the new order.
    const ticket = Number(result.ticket);

    // LIST: read the pending orders.
    await h.listPendingOrders();

    // There is exactly one order in the pending list.
    assert.equal(h.usePendingOrdersState.getState().orders.length, 1);

    // And it belongs to this account.
    assert.equal(h.usePendingOrdersState.getState().orders[0].accountLogin, login);

    // MODIFY: change the price and CLEAR the Stop Loss and Take Profit.
    await h.modifyPendingOrder(ticket, { price: 111, ...(stopLimit ? { price_limit: 101 } : {}), sl: null, tp: null });

    // Take the body of the last PUT request (the modify request).
    let put = h.calls.filter(call => call.method === 'PUT').at(-1)!.body!;

    // Clearing SL is sent as null.
    assert.equal(put.sl, null);

    // Clearing TP is sent as null.
    assert.equal(put.tp, null);

    // The account number is included in the PUT body.
    assert.equal(put.account_login, login);

    // MODIFY: set a new Stop Loss and Take Profit.
    await h.modifyPendingOrder(ticket, { sl: buy ? 90 : 120, tp: buy ? 120 : 90 });

    // MODIFY: clear them with "" and 0, and set GTD with an expiry one hour from now.
    await h.modifyPendingOrder(ticket, { sl: '', tp: 0, time_in_force: 'GTD', expiry: Math.floor(Date.now()/1000)+3600 });

    // Grab the body of the latest PUT request.
    put = h.calls.filter(call => call.method === 'PUT').at(-1)!.body!;

    // Empty string SL was normalized to null.
    assert.equal(put.sl, null);

    // Zero TP was normalized to null.
    assert.equal(put.tp, null);

    // Expiry is in Unix seconds (below 1e11).
    assert.ok(put.expiry < 1e11);

    // MODIFY: back to GTC with no expiry.
    await h.modifyPendingOrder(ticket, { time_in_force: 'GTC', expiry: null });

    // Grab the body of the latest PUT request.
    put = h.calls.filter(call => call.method === 'PUT').at(-1)!.body!;

    // GTC does not send `time_in_force` in a PUT body.
    assert.equal(put.time_in_force, undefined);

    // Expiry is cleared to null.
    assert.equal(put.expiry, null);

    // CANCEL the order.
    await h.cancelPendingOrder(ticket);

    // The pending list in the app is empty now.
    assert.equal(h.usePendingOrdersState.getState().orders.length, 0);

    // HISTORY: read the pending-order history for this account.
    const history = await h.historyApi.fetchPendingOrderHistory(login, { from: 0, to: Math.floor(Date.now()/1000) });

    // The order appears in history as "cancelled".
    assert.equal(history[0].status, 'cancelled');

    // Its ticket matches the cancelled pending order.
    assert.equal(history[0].ticket, ticket);

    // And it has a positive completion timestamp.
    assert.ok(history[0].time_done > 0);
  });
}

// TEST 13: a list read that was started for the OLD account cannot change the new account, and an
// order for the old account is refused before anything is sent.
test('old account payload and delayed GET cannot change the newly active account', async () => {
  // A fresh fake server.
  const h = makePendingGatewayHarness();

  // Hold the next list read until "release" is called.
  const release = h.holdNextList();

  // Start a list read for account 200019...
  const oldRead = h.listPendingOrders();

  // ...switch to account 200020...
  h.switchAccount(200020);

  // ...and only then let the old read finish.
  release();

  // The old read fails with "stale broker session".
  await assert.rejects(oldRead, /Stale broker session/);

  // Count the requests so far.
  const before = h.calls.length;

  // An order for the old account 200019 is refused...
  await assert.rejects(h.placePendingOrder({ account_login: 200019, symbol: 'BTCUSD', side: 'buy', type: 'buy_limit', volume: 0.01, price: 90 }), /account/);

  // ...without any request being sent...
  assert.equal(h.calls.length, before, 'stale account input is rejected before any POST');

  // ...and the pending list stays empty.
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);
});

// TEST 14: when the result of "place order" is unknown (the network broke after sending), the app
// reads the pending list to find out, and it never sends the order a second time by itself.
test('unknown pending-create outcome starts reconciliation and never automatically repeats POST', async () => {
  // A fresh fake server.
  const h = makePendingGatewayHarness();

  // The next write request fails with a network error.
  h.failures.nextWrite = true;

  // Placing the order fails with "Network connection lost".
  await assert.rejects(h.placePendingOrder({ account_login: 200019, symbol: 'BTCUSD', side: 'buy', type: 'buy_limit', volume: 0.01, price: 90 }), /Network connection lost/);

  // Let waiting callbacks run.
  await Promise.resolve();

  // Only ONE POST was sent (no automatic repeat)...
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);

  // ...and the list of pending orders was read.
  assert.ok(h.calls.some(call => call.method === 'GET' && call.endpoint === '/orders/pending/200019'));
});

// TEST 15: when the server does not know the symbol spelling, the app retries with the broker's
// spelling. The retry is a new body, so it gets a new request ID.
test('Sell Limit with SL/TP uses a fresh body request ID when correcting the broker symbol spelling', async () => {
  // A fresh fake server.
  const h = makePendingGatewayHarness();

  // The fake server refuses "BTC/USD"...
  h.symbolMisses.add('BTC/USD');

  // ...and its instrument list says that the broker writes it "BTCUSD".
  h.catalogSymbols.set('BTC/USD', 'BTCUSD');

  // A Sell Limit with Stop Loss and Take Profit.
  const order = { account_login: 200019, symbol: 'BTC/USD', side: 'sell' as const,
    type: 'sell_limit' as const, volume: 0.01, price: 110, sl: 120, tp: 90 };

  // The catalog can return an equivalent spelling, never a different instrument.
  // Place it. It works.
  const result = await h.placePendingOrder(order);
  assert.ok(result.ticket);

  // All POST requests that were sent.
  const sends = h.calls.filter(call => call.method === 'POST');

  // First "BTC/USD" (refused), then "BTCUSD" (accepted).
  assert.deepEqual(sends.map(call => call.body!.symbol), ['BTC/USD', 'BTCUSD']);

  // The retry kept the Stop Loss and the Take Profit.
  assert.equal(sends[1].body!.sl, 120);
  assert.equal(sends[1].body!.tp, 90);

  // Each POST had its own request ID...
  assert.equal(new Set(sends.map(call => call.body!.client_order_id)).size, sends.length);

  // ...and the header key matches the ID in the body.
  for (const send of sends) assert.equal(send.idempotencyKey, send.body!.client_order_id);

  // Placing the same order AGAIN later (a new tap)...
  const repeated = await h.placePendingOrder(order);
  assert.ok(repeated.ticket);

  // ...sends a new POST...
  const next = h.calls.filter(call => call.method === 'POST').at(-1)!;

  // ...with a new request ID...
  assert.notEqual(next.body!.client_order_id, sends[1].body!.client_order_id, 'a later explicit submission is a new request');

  // ...and directly with the broker's spelling, which was remembered.
  assert.equal(next.body!.symbol, 'BTCUSD');
});

// TEST 16: the same order delivered twice at the same moment is sent only once, while an order with
// a different price is sent separately.
test('concurrent callback delivery of the same Sell Limit sends one POST, while changed prices remain independent', async () => {
  // A fresh fake server.
  const h = makePendingGatewayHarness();

  // A Sell Limit order.
  const order = { account_login: 200019, symbol: 'BTCUSD', side: 'sell' as const,
    type: 'sell_limit' as const, volume: 0.01, price: 110, sl: 120, tp: 90 };

  // Place three at once: the order, an exact copy of it, and a copy with another price.
  const [first, duplicate, changed] = await Promise.all([
    h.placePendingOrder(order), h.placePendingOrder({ ...order }), h.placePendingOrder({ ...order, price: 111 }),
  ]);

  // The copy got the same result as the original...
  assert.equal(first.ticket, duplicate.ticket);

  // ...the changed order got its own result.
  assert.notEqual(first.ticket, changed.ticket);

  // Only two POSTs were sent: price 110 and price 111.
  const sends = h.calls.filter(call => call.method === 'POST');
  assert.equal(sends.length, 2);
  assert.deepEqual(sends.map(call => call.body!.price), [110, 111]);

  // Each POST has matching header and body IDs, and the two IDs are different.
  for (const send of sends) assert.equal(send.idempotencyKey, send.body!.client_order_id);
  assert.notEqual(sends[0].body!.client_order_id, sends[1].body!.client_order_id);
});

// TEST 17: an old list answer that arrives late, or an old "placed" event, cannot bring back an
// order that is already gone.
test('a late REST snapshot and stale placed event cannot resurrect a filled/cancelled order', async () => {
  // A fresh fake server.
  const h = makePendingGatewayHarness();

  // Place an order and read the list.
  const result = await h.placePendingOrder({ account_login: 200019, symbol: 'BTCUSD', side: 'buy', type: 'buy_limit', volume: 0.01, price: 90 });
  await h.listPendingOrders();

  // Keep a copy of the order row.
  const previous = h.usePendingOrdersState.getState().orders[0];

  // Hold the next list read, and start it.
  const release = h.holdNextList();
  const lateRead = h.listPendingOrders();

  // Meanwhile the order is removed (for example it was filled or cancelled).
  h.removePendingOrder(h.owner, Number(result.ticket));

  // Now the old list read finishes.
  release(); await lateRead;

  // The order did not come back.
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);

  // An old "placed" event with the old row arrives...
  h.upsertPendingOrder(h.owner, previous);

  // ...and the order still does not come back.
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);
});

// TEST 18: when the server confirmed a modify or a cancel, the action counts as successful even
// when the list read after it fails.
test('acknowledged modify and cancel remain successful if the reconciliation GET is offline', async () => {
  // A fresh fake server.
  const h = makePendingGatewayHarness();

  // Place an order and read the list.
  const result = await h.placePendingOrder({ account_login: 200019, symbol: 'BTCUSD', side: 'buy', type: 'buy_limit', volume: 0.01, price: 90 });
  await h.listPendingOrders();

  // The next list read will fail.
  h.failures.nextRead = true;

  // Modify the price to 89...
  const modified = await h.modifyPendingOrder(Number(result.ticket), { price: 89, sl: null, tp: null });

  // ...the result still shows the new price.
  assert.equal(modified.order?.price, '89');

  // The next list read will fail again.
  h.failures.nextRead = true;

  // Cancel the order...
  const cancelled = await h.cancelPendingOrder(Number(result.ticket));

  // ...the result says "absent" (gone)...
  assert.equal(cancelled.outcome, 'absent');

  // ...and the app's pending list is empty.
  assert.equal(h.usePendingOrdersState.getState().orders.length, 0);

  // Exactly one PUT and one DELETE were sent (no repeats).
  assert.equal(h.calls.filter(call => call.method === 'PUT').length, 1);
  assert.equal(h.calls.filter(call => call.method === 'DELETE').length, 1);
});
