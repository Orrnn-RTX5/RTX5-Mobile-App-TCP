// =================================================================================================
// TEST FILE: placeMarketOrderConcurrent.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It runs the REAL placeMarketOrder.ts code (the whole file, without its import lines) inside a
// sandbox. Every outside helper (session, network, journal, positions store) is replaced by a small
// fake. Then it checks what happens when the user taps BUY or SELL ten times very fast:
//   - all ten orders are sent at once (no waiting, no queue),
//   - each tap gets its own answer, even when the answers come back in a different order,
//   - one refused order or one network error does not affect the other orders.
//
// NOTE: every imported name that placeMarketOrder.ts uses while placing an order must also be given
// to the sandbox below. When placeMarketOrder.ts starts to use a new imported helper, add a fake
// for it here; otherwise the code fails inside the sandbox with "... is not defined".
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/placeMarketOrderConcurrent.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// readFileSync reads a file from the disk as text.
import { readFileSync } from 'node:fs';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// runInNewContext runs JavaScript in a closed sandbox that can only see the variables we give it.
import { runInNewContext } from 'node:vm';

// The TypeScript compiler, used here to convert placeMarketOrder.ts to JavaScript.
import ts from 'typescript';

// Real helpers that the sandbox may use as they are (they have no outside effects).
import { createTradingApiError, getTradingErrorCode, TradingApiError } from '../tradingErrors';
import { createMarketOrderClientOrderId, isValidClientOrderId } from '../tradeIdempotency';
import { assertTradeSide } from '../../domain/tradeSide';
import { confirmedPositionFill } from './confirmedPositionFill';
import { buildMarketOrderSymbolCandidates, getAcceptedSymbolCacheKey } from './placeMarketOrderCandidates';
import { createMarketOrderIntentId, createOrderRequestRegistry, marketOrderRequestKey } from './marketOrderInFlight';
import { canEncodeBinaryOrderComment, canEncodeBinaryOrderTrailing } from '../binaryTcpOrderClient';
import type { PlaceOrderPayload, PlaceOrderResponse } from './types';

// Read placeMarketOrder.ts, drop its import lines, and convert the rest to JavaScript. The fakes
// below take the place of the imports.
// Execute the complete production module, including its public entry point,
// validation, body builder, idempotency, result handling and request registry.
// Only external session/transport/storage effects are replaced at the boundary.
const source = ts.createSourceFile('placeMarketOrder.ts', readFileSync('src/api/orders/placeMarketOrder.ts', 'utf8'), ts.ScriptTarget.Latest, true);

const compiledModule = ts.transpileModule(source.statements
  .filter(statement => !ts.isImportDeclaration(statement))
  .map(statement => statement.getText(source)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

// Builds one sandbox with fresh fakes. It returns the real placeMarketOrder function plus lists
// that record what happened.
const createHarness = () => {
  // The fake logged-in session (account 123).
  const owner = {
    brokerId: 'test-broker', accountLogin: '123', cacheNamespace: 'test-epoch',
    apiBase: 'https://broker.example.invalid/api/v2', sessionEpoch: 1,
  };

  // Every order request that reached the fake network. Each entry has the body and two functions to
  // finish it: "settle" (answer with a status and a body) and "reject" (fail with an error).
  const sends: {
    body: Record<string, unknown>;
    settle: (status: number, body: unknown, headers?: Record<string, string>) => void;
    reject: (error: unknown) => void;
  }[] = [];

  const latencySamples: Record<string, unknown>[] = [];
  const gatewayLatencies: number[] = [];

  // Positions that were added to the fake positions store.
  const positions: unknown[] = [];

  // Results that were handed to the fake reconciliation.
  const outcomes: unknown[] = [];

  // The sandbox puts the exported functions here.
  const moduleExports = {} as { placeMarketOrder: (payload: PlaceOrderPayload) => Promise<PlaceOrderResponse> };

  // A fake that does nothing.
  const noop = () => { };

  // A fake that must never be called before the order answer; it throws an error.
  const unexpected = () => { throw new Error('Unexpected network lookup/reconciliation before order response'); };

  // Run the code with these fakes:
  runInNewContext(compiledModule, {
    exports: moduleExports,

    // The session is always the same fake owner.
    captureActiveBrokerSessionOwnerStamp: () => owner,
    isActiveBrokerSessionOwnerStampCurrent: (stamp: unknown) => stamp === owner,
    StaleBrokerSessionError: class StaleBrokerSessionError extends Error { },

    // Stop Loss / Take Profit and live-order replay guard are always allowed.
    assertActiveMarketProtectionAllowed: noop,
    assertLiveOrdersAllowed: noop,
    canEncodeBinaryOrderComment,
    canEncodeBinaryOrderTrailing,
    playTradeSound: noop,

    // Real helpers for errors, order IDs, request keys and symbol candidates.
    assertTradeSide, createTradingApiError, getTradingErrorCode, TradingApiError,
    createMarketOrderClientOrderId, isValidClientOrderId,
    marketOrderRequests: createOrderRequestRegistry<PlaceOrderResponse>(), marketOrderRequestKey,
    buildMarketOrderSymbolCandidates, getAcceptedSymbolCacheKey,

    // There is no saved instrument list, and a network symbol lookup must not happen.
    resolveBrokerSymbolFromCache: () => null,

    // Network symbol lookup must not be called when the first candidate succeeds.
    resolveBrokerSymbol: unexpected,

    // The fake network: check that it is a POST to /orders, that the header ID equals the body ID,
    // and that the private tap ID field is not sent. Then keep the request open until the test
    // answers it.
    apiClient: (endpoint: string, options: { method: string; headers: Record<string, string>; body: string }) => {
      // Must target the `/orders` endpoint.
      assert.equal(endpoint, '/orders');

      // Must use the HTTP POST method.
      assert.equal(options.method, 'POST');

      // Parse the serialized JSON request body.
      const body = JSON.parse(options.body);

      // The `Idempotency-Key` header must match the body's `client_order_id`.
      assert.equal(options.headers['Idempotency-Key'], body.client_order_id);

      // The local `frontendIntentId` field must never be sent over the wire.
      assert.equal(Object.hasOwn(body, 'frontendIntentId'), false);

      // Return a pending promise and record its controls in `sends`.
      return new Promise((resolve, reject) => {
        // Push the captured request body and its `settle` / `reject` controls.
        sends.push({
          // Parsed request body.
          body,

          // Rejects the in-flight HTTP request with a transport error.
          reject,

          // Resolves the in-flight HTTP request with the given status, JSON body, and optional response headers.
          settle: (status, responseBody, headers) => resolve({
            status,
            headers: new Headers(headers),
            json: async () => responseBody,
          }),
        });
      });
    },

    // Answers are never "202 accepted" here, so polling must not happen.
    isOrderAcceptedResponse: () => false,
    pollOrderCommand: unexpected,
    createOrderCommandRejectedError: unexpected,
    createOrderConfirmationPendingError: unexpected,

    // Journal and telemetry helpers record exact gateway and order samples for verification.
    recordMarketOrderGatewayLatency: (_payload: unknown, durationMs: number) => {
      gatewayLatencies.push(durationMs);
    },
    recordMarketOrderJournalFailure: noop,
    recordMarketOrderJournalRequest: noop,
    recordMarketOrderJournalSuccess: noop,
    watchMarketOrderExecution: noop,
    getApiLatencyNow: () => 25,
    takeTradeIntentStartedAt: () => 0,
    recordApiLatency: noop,
    recordOrderLatencySample: (sample: Record<string, unknown>) => {
      latencySamples.push(sample);
    },
    buildJournalSessionScopeKey: () => owner.cacheNamespace,
    redactDiagnosticValue: (value: unknown) => value,

    // The positions barrier does nothing. The fake reconciliation only records the result it gets.
    beginProtectedPositionsMutation: () => noop,
    beginCoalescedMarketOrderReconciliation: () => ({ markTransportStarted: noop, finish: (outcome: unknown) => outcomes.push(outcome) }),
    resetMarketOrderReconciliationCoordinatorForTests: noop,

    // A real positions read must not happen.
    reconcileMarketOrderPositions: unexpected,
    positionsApi: { getPositionsForReconciliation: unexpected },

    // The real fill checker. The fake positions store only records the rows it gets.
    confirmedPositionFill,
    usePositionsState: { getState: () => ({ upsertPosition: (position: unknown) => positions.push(position) }) },
  });

  // Give the test the function and the recording lists.
  return { place: moduleExports.placeMarketOrder, sends, positions, outcomes, latencySamples, gatewayLatencies };
};

// Helper: one tap = one order with its own new tap ID.
const click = (side: 'buy' | 'sell'): PlaceOrderPayload => ({
  frontendIntentId: createMarketOrderIntentId(), account_login: 123,
  symbol: 'BTCUSD', side, volume: 0.01,
});

// Helper: a fake successful answer (a fill) for order number "index".
const fill = (index: number, side: 'buy' | 'sell'): PlaceOrderResponse => ({
  order_ticket: 1000 + index, position_ticket: 2000 + index,
  symbol: 'BTCUSD', side, volume: 0.01, price: 81621.85 + index,
  status: 'filled', action: 'opened', time: 1700000000 + index,
});

// TEST 1 (run for "buy" and for "sell"): ten fast taps.
for (const side of ['buy', 'sell'] as const) {
  test(`complete API flow sends ten independent ${side} POST bodies immediately and returns each correct reverse-order fill`, async () => {
    // A fresh sandbox.
    const { place, sends, positions, outcomes } = createHarness();

    // Ten taps...
    const clicks = Array.from({ length: 10 }, () => click(side));

    // ...placed at once.
    const requests = clicks.map(payload => place(payload));

    // All ten requests were sent before any answer came back.
    assert.equal(sends.length, 10, 'all ten POSTs start before any response resolves');

    // Ten different request IDs.
    assert.equal(new Set(sends.map(send => send.body.client_order_id)).size, 10);

    // For each request: the ID is the tap ID, the side and volume are right (the volume is sent as
    // text), and delivering the same tap again returns the same promise.
    sends.forEach((send, index) => {
      assert.equal(send.body.client_order_id, clicks[index].frontendIntentId);
      assert.equal(send.body.side, side);
      assert.equal(send.body.volume, '0.01');
      assert.equal(place({ ...clicks[index] }), requests[index], 'duplicate delivery keeps one request per click');
    });

    // Still ten requests: the repeated taps were not sent again.
    assert.equal(sends.length, 10);

    // Ten fake fills.
    const responses = clicks.map((_, index) => fill(index, side));

    // Answer them in REVERSE order.
    for (let index = 9; index >= 0; index--) sends[index].settle(200, responses[index]);

    // Wait for all of them.
    const results = await Promise.all(requests);

    // Each tap got its own answer.
    results.forEach((result, index) => assert.equal(result, responses[index]));

    // Each fill was added to the positions store...
    assert.equal(positions.length, 10, 'each authoritative position reaches frontend state');

    // ...and each result was handed to the reconciliation.
    assert.equal(outcomes.length, 10, 'each transport independently enters reconciliation');
  });
}

// TEST 2: one refused order and one network error do not break the other eight orders.
test('a rejected click and a failed transport do not cancel or merge the other eight order results', async () => {
  // A fresh sandbox.
  const { place, sends, positions, outcomes } = createHarness();

  // Ten taps, buy and sell mixed.
  const clicks = Array.from({ length: 10 }, (_, index) => click(index % 2 ? 'sell' : 'buy'));

  // Place all ten, and collect all results (fulfilled or rejected).
  const requests = clicks.map(payload => place(payload));
  const settled = Promise.allSettled(requests);

  // All ten were sent.
  assert.equal(sends.length, 10);

  // Ten fake fills.
  const responses = clicks.map((payload, index) => fill(index, payload.side));

  // Answer in reverse order: order 2 is refused (not enough margin), order 7 fails with a network
  // error, all others are filled.
  for (let index = 9; index >= 0; index--) {
    if (index === 2) sends[index].settle(400, { error: 'INSUFFICIENT_MARGIN', message: 'Insufficient margin for this order.' });
    else if (index === 7) sends[index].reject(new Error('Connection lost for order 7'));
    else sends[index].settle(200, responses[index]);
  }

  // Wait for all results.
  const results = await settled;

  // Orders 2 and 7 failed; every other order got its own fill.
  results.forEach((result, index) => {
    if (index === 2 || index === 7) assert.equal(result.status, 'rejected');
    else {
      assert.equal(result.status, 'fulfilled');
      if (result.status === 'fulfilled') assert.equal(result.value, responses[index]);
    }
  });

  // Only the eight fills were added to the positions store...
  assert.equal(positions.length, 8);

  // ...but all ten results were handed to the reconciliation...
  assert.equal(outcomes.length, 10);

  // ...and no order was sent again by itself (an order that may already have been executed must
  // never be repeated silently).
  assert.equal(sends.length, 10, 'failure does not silently retry a potentially executed order');
});

test('extracts backend execution latency from Server-Timing without hardcoding while keeping monotonic totalMs', async () => {
  const { place, sends, latencySamples, gatewayLatencies } = createHarness();
  const promise = place(click('buy'));
  assert.equal(sends.length, 1);
  sends[0].settle(200, fill(1, 'buy'), { 'Server-Timing': 'rtx5_bin;dur=0.37' });
  await promise;

  assert.equal(gatewayLatencies.length, 1);
  assert.equal(gatewayLatencies[0], 0.37);
  assert.equal(latencySamples.length, 1);
  assert.equal(latencySamples[0].backendLatencyMs, 0.37);
  assert.equal(latencySamples[0].totalMs, 25);
});
