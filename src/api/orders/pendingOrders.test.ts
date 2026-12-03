// =================================================================================================
// TEST FILE: pendingOrders.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests pendingOrders.ts (reading, modifying and cancelling pending orders):
//   - cleaning the order rows that the server sends,
//   - checking the server's answers to modify and cancel,
//   - building the body of a modify request,
//   - "source tests" that read pendingOrders.ts as text and check important lines,
//   - a full run of cancel and modify against a fake server (the global fetch function is
//     replaced).
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/pendingOrders.test.ts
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

// The values and functions of pendingOrders.ts that are being tested.
import {
  // Timeout constant (>= 30s) for pending order mutations.
  PENDING_ORDER_MUTATION_TIMEOUT_MS,

  // Retry delay schedule `[1000, 2000, 4000]` for HTTP 503 responses.
  PENDING_ORDER_RETRY_DELAYS_MS,

  // Validates and builds the request body for `PUT /orders/pending/{ticket}`.
  buildModifyPendingOrderRequestBody,

  // Cancels a pending order and reconciles the pending list.
  cancelPendingOrder,

  // Modifies a pending order and reconciles the pending list.
  modifyPendingOrder,

  // Normalizes a raw pending order row into `PendingOrderReadModel`.
  normalizePendingOrderDto,

  // Validates the response body of `DELETE /orders/pending/{ticket}`.
  parseCancelPendingOrderResponse,

  // Validates the response body of `PUT /orders/pending/{ticket}`.
  parseModifyPendingOrderResponse,
} from './pendingOrders.ts';

// Turns a realtime pending-order event into a simple kind ("placed", "modified", "cancelled",
// "filled", "expired").
import { pendingOrderEventKind } from '../ws/pendingOrderEvents.ts';

// Session helpers for the full-run test at the end: reset, log in, start a session change.
import {
  // Resets the active broker session store for testing.
  __resetActiveBrokerSessionForTests,

  // Activates a broker session with endpoints and credentials.
  activateBrokerSession,

  // Begins a broker session transition and returns a transition token.
  beginActiveBrokerSessionTransition,
} from '../../state/activeBrokerSession.ts';

// Loads the account's trading settings, so the full-run test is allowed to trade.
import { acceptTradingHydration } from '../../services/tradingAccess.ts';

// A valid pending order row, as the server sends it. Tests change only a few of its fields.
const baseDto = {
  // Pending order ticket ID.
  ticket: 700123,

  // Trading account login number.
  account_login: 200074,

  // Lowercase symbol (normalized to uppercase).
  symbol: 'eurusd',

  // Pending order type.
  type: 'buy_limit',

  // Lifecycle status.
  status: 'pending',

  // Setup timestamp in Unix seconds.
  time_setup: 1_784_800_000,

  // Exact volume string with trailing zeros.
  volume_exact: '0.10000000',

  // Exact trigger price string with trailing zeros.
  price_exact: '1.08000000',
};

// TEST 1: when the server sends the same value under several names, the most exact name wins, and
// decimals become exact text.
test('pending-list normalization has deterministic decimal and exact-field precedence', () => {
  // A row with many competing names for price, Stop Loss, Take Profit and expiry.
  const normalized = normalizePendingOrderDto({
    ...baseDto,
    price_decimal: '1.08500',
    sl_decimal: '1.07000000',
    sl_exact: '1.0705',
    price_sl_exact: '1.071',
    sl: 1.072,
    price_sl: 1.073,
    tp_decimal: null,
    price_tp_exact: '1.09000000',
    tp: 1.091,
    price_tp: 1.092,
    time_expiry: 1_800_000_000,
    expiry: 1_800_000_001,
    expiration: 1_800_000_002,
  });

  // "price_decimal" wins over "price_exact"; "sl_decimal" wins over the other Stop Loss names; a
  // null "tp_decimal" means "no Take Profit"; "time_expiry" wins for the expiry. The symbol is in
  // capital letters and the volume is "0.1".
  assert.deepEqual(normalized, {
    ticket: 700123,
    accountLogin: 200074,
    symbol: 'EURUSD',
    type: 'buy_limit',
    status: 'pending',
    timeSetup: 1_784_800_000,
    volume: '0.1',
    price: '1.085',
    priceLimit: null,
    sl: '1.07',
    tp: null,
    expiry: 1_800_000_000,
    timeDone: null,
    comment: null,
    stateVersion: null,
    triggerPhase: null,
    timeInForce: 'GTD',
  });
});

// TEST 2: rows of the newer server version keep the version number, the limit price, the trigger
// state, and the stop-limit type.
test('v3 pending list rows expose state_version, price_limit, trigger_phase and stop-limit types', () => {
  // A Buy Limit row with the older field names for Stop Loss and Take Profit.
  const row = normalizePendingOrderDto({
    ticket: 3003,
    account_login: 200074,
    symbol: 'EURUSD',
    type: 'buy_limit',
    volume: 0.01,
    price: 1.13,
    price_limit: null,
    status: 'pending',
    time_setup: 1790241800,
    time_expiry: 1790328000,
    state_version: '1',
    trigger_phase: 'armed',
    price_sl: 1.125,
    price_tp: 1.14,
  });

  // The version number, the trigger state, no limit price, Stop Loss, Take Profit and expiry are
  // read correctly.
  assert.equal(row.stateVersion, '1');
  assert.equal(row.triggerPhase, 'armed');
  assert.equal(row.priceLimit, null);
  assert.equal(row.sl, '1.125');
  assert.equal(row.tp, '1.14');
  assert.equal(row.expiry, 1790328000);

  // A Sell Stop Limit row. Its version number is sent as a number.
  const stopLimit = normalizePendingOrderDto({
    ticket: 3004,
    account_login: 200074,
    symbol: 'EURUSD',
    type: 'sell_stop_limit',
    volume: 0.01,
    price: 1.12,
    price_limit: 1.121,
    status: 'pending',
    time_setup: 1790241800,
    state_version: 7,
  });

  // The type, the limit price and the version number (now as text) are read correctly.
  assert.equal(stopLimit.type, 'sell_stop_limit');
  assert.equal(stopLimit.priceLimit, '1.121');
  assert.equal(stopLimit.stateVersion, '7');
});

// TEST 3: checking the server's answers to modify and cancel. Extra fields are fine.
test('v3 pending modify/cancel acknowledgements are partial and allow state_version and ticket_text', () => {
  // A normal modify answer for ticket 3003 is accepted.
  assert.doesNotThrow(() => parseModifyPendingOrderResponse(
    { ticket: 3003, status: 'modified', state_version: '2', price_limit: null, price: '1.131' },
    3003,
  ));

  // An answer for ANOTHER ticket is refused.
  assert.throws(() => parseModifyPendingOrderResponse({ ticket: 3004, status: 'modified' }, 3003));

  // The status "PENDING" in a modify answer is fine.
  assert.doesNotThrow(() => parseModifyPendingOrderResponse({ ticket: 3003, status: 'PENDING' }, 3003));

  // A full cancel answer with many extra fields is accepted.
  assert.doesNotThrow(() => parseCancelPendingOrderResponse(
    {
      ticket: 41273,
      ticket_text: '41273',
      account_login: 200063,
      status: 'cancelled',
      state_version: '7',
      price_decimal: '1.08500',
      price_limit_decimal: null,
      sl_decimal: null,
      tp_decimal: null,
      expiry: null,
      time: 1793336971,
    },
    41273,
  ));

  // A cancel answer whose status is "modified" is refused.
  assert.throws(() => parseCancelPendingOrderResponse(
    { ticket: 3003, status: 'modified', time: 1790241900 },
    3003,
  ));
});

// TEST 4: when Stop Loss, Take Profit and expiry are missing, they become null; plain numbers
// become exact text.
test('omitted pending stop and expiry families normalize to null', () => {
  // Copy the base row without its exact volume and price fields.
  const {
    volume_exact: _omittedVolumeExact,
    price_exact: _omittedPriceExact,
    ...withoutExactValues
  } = baseDto;

  // Use plain numbers for the volume and the price instead.
  const normalized = normalizePendingOrderDto({
    ...withoutExactValues,
    volume: 0.1,
    price: 1.08,
  });

  // Stop Loss, Take Profit and expiry are null; the volume is "0.1" and the price is "1.08".
  assert.equal(normalized.sl, null);
  assert.equal(normalized.tp, null);
  assert.equal(normalized.expiry, null);
  assert.equal(normalized.volume, '0.1');
  assert.equal(normalized.price, '1.08');
});

// TEST 5: a broken value in the most exact field stops the whole row with an error. The app never
// falls back to a less exact field.
test('a malformed higher-precedence exact field fails closed', () => {
  assert.throws(
    () => normalizePendingOrderDto({
      ...baseDto,
      sl_exact: 'not-a-decimal',
      sl: 1.07,
    }),
  );
});

// TEST 6: the body of a modify request.
test('pending modify serializes price, price_limit, sl, tp as decimal strings, null clears sl/tp, and restricts time_in_force to DAY', () => {
  // Removing the Stop Loss is sent as null; a Take Profit is sent as text.
  assert.deepEqual(buildModifyPendingOrderRequestBody({ sl: null }), { sl: null });
  assert.deepEqual(buildModifyPendingOrderRequestBody({ tp: '1.09' }), { tp: '1.09' });

  // Prices become exact text ("1.08000" -> "1.08").
  assert.deepEqual(buildModifyPendingOrderRequestBody({
    price: 1.084,
    sl: '1.08000',
    tp: null,
  }), {
    price: '1.084',
    sl: '1.08',
    tp: null,
  });

  // An empty change, or a price of undefined, is refused.
  assert.throws(() => buildModifyPendingOrderRequestBody({}));
  assert.throws(() => buildModifyPendingOrderRequestBody({ price: undefined }));

  // 0 also removes Stop Loss / Take Profit (sent as null).
  assert.deepEqual(buildModifyPendingOrderRequestBody({ sl: 0 }), { sl: null });
  assert.deepEqual(buildModifyPendingOrderRequestBody({ tp: 0 }), { tp: null });

  // The limit price is sent as exact text.
  assert.deepEqual(
    buildModifyPendingOrderRequestBody({ price_limit: '1.1210' }),
    { price_limit: '1.121' },
  );

  // The version check is sent as text.
  assert.deepEqual(
    buildModifyPendingOrderRequestBody({ price: '1.084', expected_version: 7 }),
    { price: '1.084', expected_version: '7' },
  );

  // A fixed "now" for the expiry tests.
  const nowSec = 1_700_000_000;

  // DAY: the mode "DAY" is sent together with an expiry time.
  const dayBody = buildModifyPendingOrderRequestBody({ time_in_force: 'DAY' }, nowSec);
  assert.equal(dayBody.time_in_force, 'DAY');
  assert.equal(typeof dayBody.expiry, 'number');

  // GTC: no mode field, and the expiry is null.
  const gtcBody = buildModifyPendingOrderRequestBody({ time_in_force: 'GTC' }, nowSec);
  assert.equal('time_in_force' in gtcBody, false);
  assert.equal(gtcBody.expiry, null);

  // GTD: no mode field, and the given expiry time.
  const gtdBody = buildModifyPendingOrderRequestBody({ time_in_force: 'GTD', expiry: nowSec + 3600 }, nowSec);
  assert.equal('time_in_force' in gtdBody, false);
  assert.equal(gtdBody.expiry, nowSec + 3600);

  // A negative Stop Loss is refused.
  assert.throws(() => buildModifyPendingOrderRequestBody({ sl: -1 }));

  // Fields that cannot be changed are refused.
  for (const refused of ['volume', 'symbol', 'side', 'comment', 'trailing_stop', 'trailing_step', 'magic']) {
    assert.throws(() => buildModifyPendingOrderRequestBody({ price: '1.08', [refused]: 1 } as any));
  }
});

// TEST 7: time limits, retry times, and source checks of modify and cancel.
test('pending cancel and modify send one shared clientOrderId in body and header, with >= 30s timeout and reconciliation', () => {
  // The time limit is at least 30 seconds...
  assert.ok(PENDING_ORDER_MUTATION_TIMEOUT_MS >= 30_000);

  // ...and "503 busy" is retried after 1 s, 2 s and 4 s.
  assert.deepEqual(PENDING_ORDER_RETRY_DELAYS_MS, [1_000, 2_000, 4_000]);

  // Read pendingOrders.ts as text.
  const source = readFileSync(
    resolve(process.cwd(), 'src/api/orders/pendingOrders.ts'),
    'utf8',
  );

  // The old, separate ID generator is not used.
  assert.doesNotMatch(source, /createTradeIdempotencyKey/, 'never generate a second identity separate from client_order_id');

  // Cut out the modify function...
  const modifySource = source.slice(
    source.indexOf('export const modifyPendingOrder'),
    source.indexOf('const responseTicketMatches'),
  );

  // ...it picks one request ID, puts it into the body and the header, sends the account number in
  // the address, checks the Stop Loss / Take Profit permission, checks the answer, and reads the
  // list afterwards...
  assert.match(modifySource, /const clientOrderId = resolvePendingMutationClientOrderId\(options\)/);
  assert.match(modifySource, /client_order_id: clientOrderId/);
  assert.match(modifySource, /'Idempotency-Key': clientOrderId/);
  assert.match(modifySource, /account_login=\$\{encodeURIComponent\(owner\.accountLogin\)\}/);
  assert.match(modifySource, /assertActivePendingProtectionAllowed\(body\)/);
  assert.match(modifySource, /parseModifyPendingOrderResponse\(await response\.json\(\), ticket\.numeric\)/);
  assert.match(modifySource, /reconciliation = await reconcilePendingMutation\(owner, ticket\.numeric\)/);

  // ...and it does NOT switch off the automatic resend after a token refresh (the resend carries
  // the same ID, so the server will not do the change twice).
  assert.doesNotMatch(modifySource, /replayAfterAuthRefresh:\s*false/);

  // Cut out the cancel function: the same rules, with the DELETE method and a body of only the ID
  // and the account number.
  const cancelSource = source.slice(source.indexOf('export const cancelPendingOrder'));
  assert.match(cancelSource, /const clientOrderId = resolvePendingMutationClientOrderId\(options\)/);
  assert.match(cancelSource, /method: 'DELETE'/);
  assert.match(cancelSource, /'Idempotency-Key': clientOrderId/);
  assert.match(cancelSource, /client_order_id: clientOrderId,\s*account_login: Number\(owner\.accountLogin\)/);
  assert.match(cancelSource, /account_login=\$\{encodeURIComponent\(owner\.accountLogin\)\}/);
  assert.match(cancelSource, /reconcilePendingMutation\(owner, ticket\.numeric\)/);
  assert.doesNotMatch(cancelSource, /replayAfterAuthRefresh:\s*false/);
});

// TEST 8: a read for a SAVED session uses exactly that session; it never takes the session that is
// active now.
test('captured pending reads cannot recapture a newly selected owner', () => {
  // Read pendingOrders.ts and cut out that read function.
  const source = readFileSync(
    resolve(process.cwd(), 'src/api/orders/pendingOrders.ts'),
    'utf8',
  );

  const capturedReadSource = source.slice(
    source.indexOf('export const listPendingOrdersForCapturedOwner'),
    source.indexOf('const reconcilePendingMutation'),
  );

  // It takes the saved session as input...
  assert.match(
    capturedReadSource,
    /owner: ActiveBrokerSessionOwnerStamp/,
  );

  // ...passes it on...
  assert.match(capturedReadSource, /listPendingOrdersForOwner\(owner\)/);

  // ...and never takes a new snapshot of the active session.
  assert.doesNotMatch(capturedReadSource, /capturePendingOrderOwner\(\)/);
});

// TEST 9: realtime events are turned into the right kind.
test('pending_updated websocket events map status values for placed, modified, cancelled, triggered, and expired', () => {
  assert.equal(pendingOrderEventKind('pending_updated', 'cancelled'), 'cancelled');
  assert.equal(pendingOrderEventKind('pending_updated', 'modified'), 'modified');
  assert.equal(pendingOrderEventKind('pending_updated', 'placed'), 'placed');
  assert.equal(pendingOrderEventKind('pending_updated', 'pending'), 'placed');
  assert.equal(pendingOrderEventKind('pending_updated', 'triggered'), 'filled');
  assert.equal(pendingOrderEventKind('pending_updated', 'expired'), 'expired');
  assert.equal(pendingOrderEventKind('order.cancelled'), 'cancelled');
  assert.equal(pendingOrderEventKind('order.triggered'), 'filled');
});

// TEST 10: a full run of cancel and modify against a fake server.
test('runtime cancelPendingOrder and modifyPendingOrder send identical header/body client_order_id and handle 503, 202, and LP_COMMAND_UNSUPPORTED', async () => {
  // Keep the real fetch function, so it can be put back at the end.
  const originalFetch = globalThis.fetch;
  try {
    // Start a clean, fake logged-in session for account 200063.
    __resetActiveBrokerSessionForTests();
    const capture = activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-a',
        accountLogin: '200063',
        apiBase: 'https://services.broker-a.com/api/v2',
        feedWsBase: 'wss://services.broker-a.com/ws/feed',
        tradeWsBase: 'wss://services.broker-a.com/ws/v2',
        feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
        servicesDomain: 'services.broker-a.com',
        configVersion: 'cfg-1',
      },
      {
        accessToken: 'access-broker-a',
        refreshToken: 'refresh-broker-a',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    );

    // Load the trading settings, so trading is allowed for EURUSD.
    acceptTradingHydration(
      capture.session.cacheNamespace,
      {},
      { login: 200063 },
      [{ symbol: 'EURUSD', trade_mode: 4, volume_min: 0.01, volume_max: 100, volume_step: 0.01 }],
    );

    // PART 1: records every DELETE request (address, header ID, body).
    const deleteCalls: Array<{ url: string; headerKey: string | null; body: Record<string, unknown> }> = [];

    // Counts DELETE requests.
    let deleteAttempt = 0;

    // The fake server: the first DELETE answers "503 busy", the second answers "cancelled". Every
    // list read returns an empty list.
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'DELETE') {
        deleteAttempt += 1;
        const headers = new Headers(init?.headers);
        deleteCalls.push({
          url,
          headerKey: headers.get('Idempotency-Key'),
          body: JSON.parse(String(init?.body ?? '{}')),
        });

        if (deleteAttempt === 1) {
          return new Response(
            JSON.stringify({ error: 'EXACT_PENDING_CANCEL_UNAVAILABLE', message: 'Temporary busy' }),
            { status: 503 },
          );
        }

        return new Response(
          JSON.stringify({
            ticket: 41273,
            ticket_text: '41273',
            account_login: 200063,
            status: 'cancelled',
            state_version: '7',
            price_decimal: '1.08500',
            price_limit_decimal: null,
            sl_decimal: null,
            tp_decimal: null,
            expiry: null,
            time: 1793336971,
          }),
          { status: 200 },
        );
      }

      return new Response('[]', { status: 200 });
    }) as typeof globalThis.fetch;

    // Cancel order 41273 (with no real waiting between retries).
    const cancelled = await cancelPendingOrder(41273, { retryDelaysMs: [0, 0, 0] });

    // The order is gone...
    assert.equal(cancelled.outcome, 'absent');

    // ...after exactly 2 DELETE requests (the 503 was retried once)...
    assert.equal(deleteCalls.length, 2, '503 retries with the same client_order_id');

    // ...the address is right...
    assert.equal(
      deleteCalls[0].url,
      'https://services.broker-a.com/api/v2/orders/pending/41273?account_login=200063',
    );

    // ...the header ID equals the body ID...
    assert.equal(deleteCalls[0].headerKey, deleteCalls[0].body.client_order_id);

    // ...the retry used the SAME ID...
    assert.equal(deleteCalls[1].headerKey, deleteCalls[0].headerKey, 'retry must reuse the exact same client_order_id');
    assert.equal(deleteCalls[1].body.client_order_id, deleteCalls[0].body.client_order_id);

    // ...and the body holds only the account number and the ID.
    assert.deepEqual(Object.keys(deleteCalls[0].body).sort(), ['account_login', 'client_order_id']);

    // PART 2: the server answers "202 accepted"; the list read that follows shows that the order is
    // gone.
    // 202 accepted: no error, reconciles list
    globalThis.fetch = (async (_input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'DELETE') {
        return new Response(JSON.stringify({ status: 'accepted' }), { status: 202 });
      }

      return new Response('[]', { status: 200 });
    }) as typeof globalThis.fetch;

    const accepted202 = await cancelPendingOrder(41273, { acceptedRetryDelayMs: 0 });
    assert.equal(accepted202.outcome, 'absent');

    // PART 3: the server answers "409 LP_COMMAND_UNSUPPORTED", but the list shows that the order is
    // gone, so the cancel counts as done.
    // 409 LP_COMMAND_UNSUPPORTED when order is already gone from list -> treated as done
    globalThis.fetch = (async (_input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'DELETE') {
        return new Response(
          JSON.stringify({ error: 'LP_COMMAND_UNSUPPORTED', message: 'Order no longer pending' }),
          { status: 409 },
        );
      }

      return new Response('[]', { status: 200 });
    }) as typeof globalThis.fetch;

    const lpGone = await cancelPendingOrder(41273);
    assert.equal(lpGone.outcome, 'absent');

    // PART 4: modify. The fake server records the PUT and returns a list where the order is still
    // pending.
    // PUT modifyPendingOrder sends decimal strings and matching identity
    const putCalls: Array<{ url: string; headerKey: string | null; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT') {
        const headers = new Headers(init?.headers);
        putCalls.push({
          url: String(input),
          headerKey: headers.get('Idempotency-Key'),
          body: JSON.parse(String(init?.body ?? '{}')),
        });

        return new Response(
          JSON.stringify({ ticket: 41273, status: 'modified', state_version: '8' }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify([
          {
            ticket: 41273,
            account_login: 200063,
            symbol: 'EURUSD',
            type: 'buy_limit',
            status: 'pending',
            time_setup: 1_784_800_000,
            volume_decimal: '0.10',
            price_decimal: '1.08400',
            sl_decimal: '1.08000',
            tp_decimal: null,
          },
        ]),
        { status: 200 },
      );
    }) as typeof globalThis.fetch;

    // Change the price, set a Stop Loss and remove the Take Profit.
    const modified = await modifyPendingOrder(41273, { price: '1.08400', sl: '1.08000', tp: null });

    // The order is still "present"...
    assert.equal(modified.outcome, 'present');

    // ...one PUT was sent to the right address...
    assert.equal(putCalls.length, 1);
    assert.equal(
      putCalls[0].url,
      'https://services.broker-a.com/api/v2/orders/pending/41273?account_login=200063',
    );

    // ...with the same ID in the header and the body, and exact decimal text: "1.084", "1.08", and
    // null for the removed Take Profit.
    assert.equal(putCalls[0].headerKey, putCalls[0].body.client_order_id);
    assert.equal(putCalls[0].body.price, '1.084');
    assert.equal(putCalls[0].body.sl, '1.08');
    assert.equal(putCalls[0].body.tp, null);
  } finally {
    // Always put the real fetch back and clear the session, even when the test failed.
    globalThis.fetch = originalFetch;
    __resetActiveBrokerSessionForTests();
  }
});
