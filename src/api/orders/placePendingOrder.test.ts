// =================================================================================================
// TEST FILE: placePendingOrder.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests placePendingOrder.ts in two ways:
//   1. It runs the real placePendingOrder function in a sandbox and checks that, when pending
//      orders are switched OFF, nothing at all happens (no session read, no network request).
//   2. "Source tests": it reads placePendingOrder.ts as plain text and checks that important lines
//      are still there and in the right order.
//
// NOTE FOR THE FUTURE
// If you rename or rewrite one of the checked lines in placePendingOrder.ts, the source tests fail.
// Then update the patterns here so they check the same rule in the new code.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/placePendingOrder.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// readFileSync reads a file from the disk as text.
import { readFileSync } from 'node:fs';

// resolve builds a full file path.
import { resolve } from 'node:path';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// runInNewContext runs a piece of JavaScript in a closed sandbox that can only see the variables we
// give it.
import { runInNewContext } from 'node:vm';

// The TypeScript compiler. Here it is used to find the real function in the source code and to
// convert it to JavaScript.
import ts from 'typescript';

// The real switch and the real "preview only" message.
import {
  // Feature flag controlling whether pending orders can be sent to the server.
  PENDING_ORDER_PLACEMENT_AVAILABLE,

  // User-facing message returned when pending order placement is disabled.
  PENDING_ORDER_PREVIEW_MESSAGE,
} from '../../config/pendingOrderAvailability';

// All order types the chart offers, and a check for "is this a pending type?".
import { CHART_ORDER_TYPES, isPendingChartOrderType } from '../../features/chart/chartTradeOrderUtils';

// The text of placePendingOrder.ts.
const source = readFileSync(
  // Build the absolute path to `src/api/orders/placePendingOrder.ts`.
  resolve(process.cwd(), 'src/api/orders/placePendingOrder.ts'),

  // Read the file as UTF-8 text.
  'utf8',
);

// TEST 1: when pending placement is switched off, every pending type is refused with 503 BEFORE any
// session read, check, network request or list read happens.
test('disabled pending placement rejects all six types before any session or network effect', async () => {
  // Turn the source into a syntax tree.
  const tree = ts.createSourceFile('placePendingOrder.ts', source, ts.ScriptTarget.ESNext, true);

  // Will hold the code of the placePendingOrder function.
  let initializer = '';

  // Walk through the tree and keep the code of the variable named "placePendingOrder".
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
      && node.name.text === 'placePendingOrder' && node.initializer) {
      initializer = node.initializer.getText(tree);
    }

    ts.forEachChild(node, visit);
  };

  // Start the walk and make sure the function was found.
  visit(tree);
  assert.ok(initializer, 'execute the actual shared pending-create function');

  // Convert that code to plain JavaScript.
  const compiled = ts.transpileModule(`exports.placePendingOrder = ${initializer};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;

  // Repeat for every pending order type of the chart.
  for (const orderType of CHART_ORDER_TYPES.filter(isPendingChartOrderType)) {
    // Records every "side effect" that happened. It must stay empty.
    const effects: string[] = [];

    // Helper: a fake function that records its name and throws an error. Any call to it is a test
    // failure.
    const unexpectedEffect = (name: string) => () => {
      effects.push(name);
      throw new Error(`Unexpected ${name} for a preview-only order`);
    };

    // The sandbox puts the function here.
    const exports: { placePendingOrder?: (payload: unknown) => Promise<unknown> } = {};

    // Run the code with the switch OFF. Every other helper is a fake that must never be called.
    runInNewContext(compiled, {
      exports,
      PENDING_ORDER_PLACEMENT_AVAILABLE: false,
      PENDING_ORDER_PREVIEW_MESSAGE,
      assertLiveOrdersAllowed: () => {},
      createTradingApiError: (status: number, data: { message: string }) =>
        Object.assign(new Error(data.message), { response: { status, data } }),
      captureActiveBrokerSessionOwnerStamp: unexpectedEffect('session capture'),
      assertActivePendingCreateProtectionAllowed: unexpectedEffect('protection check'),
      apiClient: unexpectedEffect('network request'),
      resolveBrokerSymbol: unexpectedEffect('symbol lookup'),
      listPendingOrdersForCapturedOwner: unexpectedEffect('order reconciliation'),
    });

    // Placing an order must fail...
    await assert.rejects(exports.placePendingOrder!({
      account_login: 'preview-account',
      symbol: 'EURUSD',
      side: orderType.startsWith('Buy') ? 'buy' : 'sell',
      volume: 0.01,
      price: 1.12289,
      stopLimitPrice: 1.12359,
      type: orderType.toLowerCase().replace(/\s+/g, '_'),
    }), (error: any) => {
      // ...with status 503...
      assert.equal(error.response?.status, 503, orderType);

      // ...the code PENDING_ORDER_PLACEMENT_UNAVAILABLE...
      assert.equal(error.response?.data?.error, 'PENDING_ORDER_PLACEMENT_UNAVAILABLE', orderType);

      // ...and the "preview only" message.
      assert.equal(error.message, PENDING_ORDER_PREVIEW_MESSAGE, orderType);

      return true;
    });

    // No side effect happened: the order stayed a local draft.
    assert.deepEqual(effects, [], `${orderType} must remain a local draft`);
  }
});

// TEST 2: for a new pending order, a null Stop Loss / Take Profit counts as "not set" before the
// permission check.
test('pending create treats null protection as unset before capability gating', () => {
  // Cut out the text of the check helper.
  const createGuardSource = source.slice(
    source.indexOf('const assertActivePendingCreateProtectionAllowed'),
    source.indexOf('const utf8ByteLength'),
  );

  // It looks at these four fields...
  assert.match(
    createGuardSource,
    /\['sl', 'tp', 'price_sl', 'price_tp'\]/,
  );

  // ...it removes the fields that are null...
  assert.match(
    createGuardSource,
    /if \(createIntent\[key\] === null\) delete createIntent\[key\]/,
  );

  // ...and then it runs the permission check.
  assert.match(
    createGuardSource,
    /assertActivePendingProtectionAllowed\(createIntent\)/,
  );
});

// TEST 3: every request ID is tied to one exact body. The same body keeps its ID; a new body gets a
// new one.
test('pending create keys are bound to exact serialized candidate payloads', () => {
  // Cut out the text of the sendOrder helper.
  const sendSource = source.slice(
    source.indexOf('const sendOrder = async'),
    source.indexOf('const isSymbolMiss'),
  );

  // The fields include the symbol that is sent...
  assert.match(sendSource, /const fields = \{ \.\.\.orderFields, symbol: canonicalSymbol \}/);

  // ...the ID is looked up by the exact fields text...
  assert.match(sendSource, /clientOrderIdsBySerializedBody\.get\(serializedFields\)/);

  // ...and stored under it...
  assert.match(sendSource, /clientOrderIdsBySerializedBody\.set\(serializedFields, clientOrderId\)/);

  // ...the ID is put into the body...
  assert.match(sendSource, /const body = \{ client_order_id: clientOrderId, \.\.\.fields \}/);

  // ...the body is turned into JSON text...
  assert.match(sendSource, /const serializedBody = JSON\.stringify\(body\)/);

  // ...the header carries the same ID...
  assert.match(sendSource, /headers: \{ 'Idempotency-Key': clientOrderId \}/);

  // ...and that exact text is sent.
  assert.match(sendSource, /body: serializedBody/);

  // The old, separate ID generator must not be used.
  assert.doesNotMatch(source, /createTradeIdempotencyKey/);
});

// TEST 4: the symbol spelling is cleaned (capital letters, at most 20 bytes) BEFORE the body text
// is made.
test('pending candidates stay canonical before payload binding', () => {
  // The symbol is trimmed and made upper-case...
  assert.match(source, /String\(value \?\? ''\)\.trim\(\)\.toUpperCase\(\)/);

  // ...and checked to be at most 20 bytes.
  assert.match(source, /utf8ByteLength\(symbol\) > 20/);

  // Cut out the text of the sendOrder helper.
  const sendSource = source.slice(
    source.indexOf('const sendOrder = async'),
    source.indexOf('const isSymbolMiss'),
  );

  // The cleaning happens before the body text is made.
  assert.ok(
    sendSource.indexOf('normalizePendingOrderSymbolCandidate(symbolToSend)')
      < sendSource.indexOf('const serializedBody = JSON.stringify(body)'),
  );
});

// TEST 5: whenever a request was really sent, the real pending list is read afterwards, in every
// case.
test('every dispatched pending-create outcome starts captured-owner list reconciliation', () => {
  // Cut out the text from the "request started" flag to the end of the function.
  const outcomeSource = source.slice(
    source.indexOf('let createRequestStarted = false'),
    source.indexOf('export function resetAcceptedPendingOrderSymbolCache'),
  );

  // The flag is set before the HTTPS request is sent...
  assert.match(
    outcomeSource,
    /createRequestStarted = true;[\s\S]*await apiClient\('\/orders\/pending'/,
  );

  // ...the work is wrapped in try / finally, so the last part runs in every case...
  assert.match(outcomeSource, /try \{[\s\S]*\} finally \{/);

  // ...the list is read only when a request was sent and the session is still the same...
  assert.match(
    outcomeSource,
    /createRequestStarted && isActiveBrokerSessionOwnerStampCurrent\(owner\)/,
  );

  // ...and an error of that read is caught.
  assert.match(
    outcomeSource,
    /listPendingOrdersForCapturedOwner\(owner\)\.catch/,
  );
});
