// =================================================================================================
// TEST FILE: marketOrderInFlight.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests marketOrderInFlight.ts (the registry of orders that are still running). It checks that:
//   - the same request delivered many times is sent only once,
//   - different taps are sent as separate orders, each with its own answer,
//   - loading listeners are told at the right moment,
//   - a failed request is cleaned up, so a new one can start,
//   - request keys change exactly when something important changes.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/marketOrderInFlight.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// readFileSync reads a file from the disk as text.
import { readFileSync } from 'node:fs';

// runInNewContext runs a piece of JavaScript in a closed sandbox that can only see the variables we
// give it.
import { runInNewContext } from 'node:vm';

// The TypeScript compiler. Here it is used to read real source code and to convert it to
// JavaScript.
import ts from 'typescript';

// The functions that are being tested.
import {
  createOrderRequestRegistry,
  createMarketOrderIntentId,
  getMarketOrderBurstRemainingMs,
  isMarketOrderBurstActive,
  marketOrderRequestKey,
  noteMarketOrderBurstActivity,
  subscribeMarketOrderBurst,
} from './marketOrderInFlight';

// Checks that an order ID has a valid format.
import { isValidClientOrderId } from '../tradeIdempotency';

// TEST 1: 50 calls with the same key must be sent only once, and all 50 must get the very same
// result.
test('duplicate callbacks for one request share one immediate transport and the exact backend result', async () => {
  // A fresh registry for this test.
  const registry = createOrderRequestRegistry<object>();

  // "settle" will hold the function that finishes the fake request.
  let settle!: (value: object) => void;

  // Counts how many times the request was really sent.
  let sends = 0;

  // The fake sender: count the send and return a promise that the test finishes by hand later.
  const start = () => {
    // Increment the number of actual network sends.
    sends++;

    // Return a promise whose resolver is saved in `settle` so the test can complete it manually.
    return new Promise<object>(resolve => { settle = resolve; });
  };

  // Call "run" 50 times with the same key.
  const requests = Array.from({ length: 50 }, () => registry.run('account:buy', start));

  // Only one real send happened.
  assert.equal(sends, 1);

  // All 50 callers got the exact same promise object.
  assert.ok(requests.every(request => request === requests[0]));

  // The registry reports a running request whose key starts with "account:".
  assert.equal(registry.hasPrefix('account:'), true);

  // The fake server answer. The ticket is a very big number, kept as text.
  const backend = { price: 81621.851234, ticket: '9007199254740993' };

  // Finish the request with that answer.
  settle(backend);

  // Every caller receives the exact same answer object, not a copy.
  assert.ok((await Promise.all(requests)).every(result => result === backend));

  // After the request finished, nothing is running any more.
  assert.equal(registry.hasPrefix('account:'), false);

  // A new call after the first one finished...
  const next = registry.run('account:buy', start);

  // ...is a new request, so a second send happens.
  assert.equal(sends, 2, 'a new tap after completion is a new request');

  // Resolve the second request so it finishes cleanly.
  settle(backend);

  // Wait for the second request promise to settle before the test ends.
  await next;
});

// HELPER for the next tests. It takes the REAL placeMarketOrder function out of its source file and
// runs it in a sandbox with fake helpers. This tests the real code without using the network.
const createPublicApiHarness = () => {
  // Read placeMarketOrder.ts and turn it into a syntax tree.
  const file = ts.createSourceFile('placeMarketOrder.ts', readFileSync('src/api/orders/placeMarketOrder.ts', 'utf8'), ts.ScriptTarget.Latest, true);

  // Will hold the code of the placeMarketOrder function.
  let expression: ts.Expression | undefined;

  // Walk through every node of the tree...
  const visit = (node: ts.Node) => {
    // ...and when the variable named "placeMarketOrder" is found, keep its value (the function
    // code).
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'placeMarketOrder') expression = node.initializer;

    // Recursively visit all child syntax nodes.
    ts.forEachChild(node, visit);
  };

  // Start the walk through the syntax tree.
  visit(file);

  // Make sure the `placeMarketOrder` function expression was found.
  assert.ok(expression);

  // A fresh registry for the sandbox.
  const registry = createOrderRequestRegistry<object>();

  // A list of every fake send. Each entry holds the payload and a function that completes that
  // send.
  const calls: { payload: { frontendIntentId?: string }; complete: (value: object) => void }[] = [];

  // Convert the function code to plain JavaScript and run it in the sandbox:
  const place = runInNewContext(
    // Transpile the `placeMarketOrder` arrow function expression to ES2022 JavaScript.
    ts.transpileModule(`(${expression.getText(file)})`, {
      // Target modern ES2022 syntax for the VM sandbox.
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      // Always return the same logged-in session stamp.
      captureActiveBrokerSessionOwnerStamp: () => ({ cacheNamespace: 'one-account' }),

      // Provide the real request registry and the real key builder.
      marketOrderRequests: registry,

      // Provide the real key builder function.
      marketOrderRequestKey,

      // A fake sender: it only records the call and waits until the test completes it.
      executeMarketOrder: (payload: { frontendIntentId?: string }) => new Promise<object>(complete => {
        // Record the payload and the completion callback for this send.
        calls.push({ payload, complete });
      }),
    },
  );

  // Give the test the function, the recorded sends and the registry.
  return { place, calls, registry };
};

// TEST 2: callers that give NO tap ID still get duplicate protection: 50 equal calls -> 1 send.
test('the public market-order API preserves the duplicate gate for callers without a click identity', async () => {
  // Build the sandbox.
  const { place, calls } = createPublicApiHarness();

  // An order without a tap ID.
  const order = { account_login: 123, symbol: 'BTCUSD', side: 'buy', volume: 0.01 };

  // Place it 50 times.
  const requests = Array.from({ length: 50 }, () => place(order));

  // Only one send happened.
  assert.equal(calls.length, 1);

  // Every caller shares the exact same in-flight promise.
  assert.ok(requests.every(request => request === requests[0]));

  // The fake server answer.
  const backend = { price: 81621.851234, position_ticket: '1234567890123456789', status: 'filled' };

  // Complete the one send.
  calls[0].complete(backend);

  // All 50 callers get that same answer.
  assert.ok((await Promise.all(requests)).every(value => value === backend));
});

// TEST 3 (run once for "buy" and once for "sell"): ten real taps must start ten separate sends at
// once, and each tap must get its own answer.
for (const side of ['buy', 'sell'] as const) {
  test(`ten distinct rapid ${side} clicks start ten separate transports before any response`, async () => {
    // Build the sandbox.
    const { place, calls, registry } = createPublicApiHarness();

    // Ten orders, each with its own new tap ID.
    const orders = Array.from({ length: 10 }, () => ({
      // Same account, symbol, side, and volume for all ten clicks.
      account_login: 123, symbol: 'BTCUSD', side, volume: 0.01,

      // Allocate a distinct frontend click identity for each tap.
      frontendIntentId: createMarketOrderIntentId(),
    }));

    // The ten tap IDs are all different.
    assert.equal(new Set(orders.map(order => order.frontendIntentId)).size, 10);

    // Every tap ID has a valid order ID format.
    assert.ok(orders.every(order => isValidClientOrderId(order.frontendIntentId)));

    // Place all ten.
    const requests = orders.map(order => place(order));

    // Ten sends started at once. No waiting and no queue.
    assert.equal(calls.length, 10, 'no response, timer, queue or cooldown is needed for a subsequent click');

    // Ten different promises.
    assert.equal(new Set(requests).size, 10, 'distinct clicks cannot merge into one promise');

    // Delivering the same tap a second time (a copy of the same order) returns the first promise
    // again.
    orders.forEach((order, index) => {
      // Verify that re-submitting the same click object returns the existing promise.
      assert.equal(place({ ...order }), requests[index], 'repeated delivery of the same click is still idempotent');
    });

    // Still ten sends. No extra send was made.
    assert.equal(calls.length, 10);

    // Build ten different fake answers.
    const responses = calls.map((_, index) => ({
      // Distinct order ticket and position ticket for each click index.
      order_ticket: `order-${index}`, position_ticket: `position-${index}`,

      // Distinct fill price for each click index, with the requested side and filled status.
      price: 81621.85 + index, side, status: 'filled',
    }));

    // Complete them in REVERSE order (the last one first).
    for (let index = calls.length - 1; index >= 0; index--) calls[index].complete(responses[index]);

    // Wait for all of them.
    const results = await Promise.all(requests);

    // Each tap still receives its own answer, even though the answers came back in a different
    // order.
    results.forEach((result, index) => assert.equal(result, responses[index], 'out-of-order replies stay with their original click'));

    // Nothing is left running for this account.
    assert.equal(registry.hasPrefix('["one-account"'), false);
  });
}

// TEST 4: the send starts before the loading listener is told, and a failed request is removed so a
// new one can start.
test('transport starts before loading listeners and failures release the request without a timer', async () => {
  // A fresh registry for this test.
  const registry = createOrderRequestRegistry<number>();

  // Records the order in which things happen.
  const events: string[] = [];

  // A listener that records the word "loading".
  registry.subscribe(() => { events.push('loading'); });

  // A request that records the word "POST" and then fails.
  const request = registry.run('buy', () => { events.push('POST'); return Promise.reject(new Error('rejected')); });

  // The order proves it: first the send, then the loading notice.
  assert.deepEqual(events, ['POST', 'loading']);

  // The caller receives the error.
  await assert.rejects(request, /rejected/);

  // The failed request is not registered any more.
  assert.equal(registry.hasPrefix('buy'), false);

  // A new request with the same key works.
  assert.equal(await registry.run('buy', () => Promise.resolve(1)), 1);
});

// TEST 5: two checks. First: asking for the same key again from INSIDE the sender does not start a
// second send. Second: a listener that throws an error does not break requests.
test('reentrant events cannot start a duplicate and listener errors cannot prevent a request', async () => {
  // A fresh registry for this test.
  const registry = createOrderRequestRegistry<number>();

  // Counts real sends.
  let sends = 0;

  // Will hold the inner reentrant request promise.
  let nested: Promise<number> | undefined;

  // The outer request. While it is starting...
  const request = registry.run('buy', () => {
    // Count the outer send.
    sends++;

    // ...the same key is requested again. This can happen with callbacks from the native side.
    nested = registry.run('buy', () => { sends++; return Promise.resolve(2); });

    // Resolve the outer request with 1.
    return Promise.resolve(1);
  });

  // Both got the same promise.
  assert.equal(request, nested);

  // Only one send happened.
  assert.equal(sends, 1);

  // The result is the one from the outer sender.
  assert.equal(await request, 1);

  // Add a listener that always throws an error.
  registry.subscribe(() => { throw new Error('view unmounted'); });

  // Requests still work.
  assert.equal(await registry.run('buy', () => Promise.resolve(3)), 3);
});

// TEST 6: the key changes when anything important changes, and stays the same for harmless
// differences.
test('keys separate account epochs, symbols, directions, volume and protection', () => {
  // The base order.
  const order = { account_login: 123, symbol: 'BTCUSD', side: 'buy' as const, volume: 0.01 };

  // Its key.
  const key = marketOrderRequestKey('epoch-1', order);

  // Change one thing at a time (symbol suffix, side, volume, Stop Loss, comment, tap ID). The key
  // must be different every time.
  for (const changed of [
    // Different symbol suffix, side, volume, Stop Loss, or comment.
    { symbol: 'BTCUSD.pro' }, { side: 'sell' as const }, { volume: 0.02 }, { sl: 80000 }, { comment: 'another intent' },

    // Different frontend click identity.
    { frontendIntentId: createMarketOrderIntentId() },

    // Assert that each modified field produces a distinct request key.
  ]) assert.notEqual(marketOrderRequestKey('epoch-1', { ...order, ...changed }), key);

  // A different session label gives a different key.
  assert.notEqual(marketOrderRequestKey('epoch-2', order), key);

  // Extra spaces and lower-case letters in the symbol give the SAME key.
  assert.equal(marketOrderRequestKey('epoch-1', { ...order, symbol: ' btcusd ' }), key);

  // The old field price_sl with the value 0 means "no Stop Loss", so the key stays the same.
  assert.equal(marketOrderRequestKey('epoch-1', { ...order, price_sl: 0 }), key);

  // The new field sl with the value 0 is invalid input, so the key is different.
  assert.notEqual(marketOrderRequestKey('epoch-1', { ...order, sl: 0 }), key, 'invalid canonical zero must not join a valid order');

  // Giving both the new and the old field is a conflict, so the key is different.
  assert.notEqual(marketOrderRequestKey('epoch-1', { ...order, sl: null, price_sl: 0 }), key, 'conflicting aliases must still be validated');
});

// TEST 7: burst cooldown stays active for consecutive taps and emits a trailing settlement wakeup once expired.
test('burst cooldown window remains active briefly after activity and notifies listeners on settle', async () => {
  let settledCount = 0;
  const unsubscribe = subscribeMarketOrderBurst(() => {
    settledCount += 1;
  });

  noteMarketOrderBurstActivity(35);
  assert.equal(isMarketOrderBurstActive(), true);
  assert.ok(getMarketOrderBurstRemainingMs() > 0);
  await new Promise((resolve) => setTimeout(resolve, 65));
  assert.equal(isMarketOrderBurstActive(), false);
  assert.equal(getMarketOrderBurstRemainingMs(), 0);
  assert.equal(settledCount >= 1, true);
  unsubscribe();
});
