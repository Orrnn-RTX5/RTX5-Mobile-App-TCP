// =================================================================================================
// TEST FILE: orderCommands.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests orderCommands.ts (the code that keeps asking the server "is my order finished?" after a
// "202 order accepted" answer). It uses a fake clock, so the tests do not really wait 30 seconds.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/orderCommands.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// The values and functions that are being tested.
import {
  // Poll interval constant (500 ms).
  ORDER_COMMAND_POLL_INTERVAL_MS,

  // Poll window timeout constant (30,000 ms).
  ORDER_COMMAND_POLL_TIMEOUT_MS,

  // Builds the `/order-commands/{client_order_id}?account_login={login}` path.
  buildOrderCommandPath,

  // Converts a final rejection into a `TradingApiError`.
  createOrderCommandRejectedError,

  // Builds the 30-second timeout "Confirmation Pending" error.
  createOrderConfirmationPendingError,

  // Detects a `202 order_accepted` response by HTTP status or body shape.
  isOrderAcceptedResponse,

  // Notifies pending `pollOrderCommand` waiters from realtime WS execution frames.
  notifyOrderCommandRealtimeEvent,

  // Parses a single poll response body into a final result or null.
  parseOrderCommandResult,

  // Polls `/order-commands` until final or timeout.
  pollOrderCommand,

  // Clears buffered realtime execution outcomes across session resets.
  resetOrderCommandRealtimeCache,

  // Type of a single poll response (`{ status, body }`).
  type OrderCommandPollResponse,
} from './orderCommands';

// Turns an error into the title and message that a screen shows.
import { classifyTradingError } from '../tradingErrors';

// Two example answers, copied from the backend contract.
// Contract v3 6.1 example payloads.
// The "order accepted, still working on it" answer.
const ACCEPTED_202 = {
  // Envelope type indicating the order was accepted asynchronously.
  type: 'order_accepted',

  // Lifecycle status string.
  status: 'accepted',

  // Boolean success flag.
  success: true,

  // Echoed client order ID used to poll `/order-commands`.
  client_order_id: 'order-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11',

  // Server timestamp (ms) when the order was accepted.
  accepted_at: 1790241500123,
};

// The details of a finished (filled) order.
const FILL = {
  // Broker order ticket ID.
  order_ticket: 1001,

  // Broker position ticket ID.
  position_ticket: 2002,

  // Traded instrument symbol.
  symbol: 'EURUSD',

  // Trade direction.
  side: 'buy',

  // Executed volume in lots.
  volume: 0.01,

  // Executed fill price.
  price: 1.13745,

  // Broker commission fee.
  commission: 0,

  // Final execution status.
  status: 'filled',

  // Execution timestamp in Unix seconds.
  time: 1790241500,

  // Position lifecycle action.
  action: 'opened',
};

// A fake clock. "now" returns the fake time. "sleep" does not really wait; it only moves the fake
// time forward. This keeps the tests fast.
const fakeClock = () => {
  // Current simulated time in milliseconds.
  let now = 0;

  return {
    // Returns the current simulated timestamp.
    now: () => now,

    // Advances the simulated clock by `ms` without waiting in real time.
    sleep: async (ms: number) => {
      // Add the requested sleep duration to `now`.
      now += ms;
    },
  };
};

// TEST 1: the timing values match the contract: ask every 500 ms, stop after 30 seconds.
test('poll timing matches the contract: every 500 ms for up to 30 s', () => {
  // Verify the 500 ms polling interval.
  assert.equal(ORDER_COMMAND_POLL_INTERVAL_MS, 500);

  // Verify the 30,000 ms (30 s) total polling timeout.
  assert.equal(ORDER_COMMAND_POLL_TIMEOUT_MS, 30_000);
});

// TEST 2: the "accepted" answer is recognised by the status 202 OR by the body.
test('202 order_accepted is recognised by status code or body shape', () => {
  // Status 202 with the accepted body: yes.
  assert.equal(isOrderAcceptedResponse(202, ACCEPTED_202), true);

  // Status 202 with no body: yes.
  assert.equal(isOrderAcceptedResponse(202, null), true);

  // Status 200 with the accepted body: yes.
  assert.equal(isOrderAcceptedResponse(200, ACCEPTED_202), true);

  // Status 200 with a fill body: no.
  assert.equal(isOrderAcceptedResponse(200, FILL), false);
});

// TEST 3: reading one polling answer.
test('poll results parse order_filled and order_rejected; anything else is not final', () => {
  // "order_filled" gives a "filled" result with the fill details.
  assert.deepEqual(parseOrderCommandResult({ type: 'order_filled', data: FILL }), {
    kind: 'filled',
    data: FILL,
  });

  // "order_rejected" with details gives a "rejected" result; the code is turned into capital
  // letters.
  assert.deepEqual(
    parseOrderCommandResult({
      type: 'order_rejected',
      error: { code: 'insufficient_margin', message: 'Not enough margin', retryable: false },
    }),
    { kind: 'rejected', code: 'INSUFFICIENT_MARGIN', message: 'Not enough margin', retryable: false },
  );

  // "order_rejected" without details gives the standard code and message.
  assert.deepEqual(parseOrderCommandResult({ type: 'order_rejected' }), {
    kind: 'rejected',
    code: 'ORDER_REJECTED',
    message: 'The order was rejected by the trading server.',
    retryable: false,
  });

  // The "accepted" answer is not final.
  assert.equal(parseOrderCommandResult(ACCEPTED_202), null);

  // "not found yet" is not final.
  assert.equal(parseOrderCommandResult({ error: 'ORDER_COMMAND_NOT_FOUND', message: 'x' }), null);

  // No answer at all is not final.
  assert.equal(parseOrderCommandResult(null), null);
});

// TEST 4: the polling address holds the order ID and the account number.
test('the poll path carries the client_order_id and account_login', () => {
  assert.equal(
    buildOrderCommandPath('order-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11', 200074),
    '/order-commands/order-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11?account_login=200074',
  );
});

// TEST 5: polling keeps going after "404 not found yet" and after a network error, and returns the
// fill as soon as it arrives.
test('polling returns the fill once the command is final, tolerating 404 and transport errors', async () => {
  // A fake clock for this test.
  const clock = fakeClock();

  // The four answers the fake server gives, one per question: 404, a network error, "accepted", and
  // finally "filled".
  const responses: Array<OrderCommandPollResponse | Error> = [
    { status: 404, body: { error: 'ORDER_COMMAND_NOT_FOUND', message: 'not yet' } },
    new Error('Network request failed'),
    { status: 200, body: ACCEPTED_202 },
    { status: 200, body: { type: 'order_filled', data: FILL } },
  ];

  // Records every address that was asked.
  const paths: string[] = [];

  // Start polling with the fake clock and the fake server.
  const outcome = await pollOrderCommand({
    clientOrderId: 'order-abc12345',
    accountLogin: '200074',
    now: clock.now,
    sleep: clock.sleep,

    // The fake server: record the address, take the next prepared answer, throw it when it is an
    // error, otherwise return it.
    fetchCommand: async (path) => {
      paths.push(path);
      const next = responses.shift();
      if (next instanceof Error) throw next;

      return next!;
    },
  });

  // The result is the fill.
  assert.deepEqual(outcome, { kind: 'filled', data: FILL });

  // The server was asked 4 times.
  assert.equal(paths.length, 4);

  // The address is correct.
  assert.equal(paths[0], '/order-commands/order-abc12345?account_login=200074');

  // Exactly three waits of 500 ms happened (one between each pair of questions).
  assert.equal(clock.now(), 3 * 500);
});

// TEST 6: when the order is already finished, the first question happens at once and there is no
// waiting at all.
test('an already completed backend command is read immediately and never waits for a poll timer', async () => {
  // Counters for waits and for questions.
  let waits = 0; let reads = 0;

  // Start polling (do not wait for it yet).
  const request = pollOrderCommand({
    clientOrderId: 'order-immediate', accountLogin: 200074,
    sleep: async () => { waits++; },
    fetchCommand: async () => { reads++; return { status: 200, body: { type: 'order_filled', data: FILL } }; },
  });

  // The first question was already sent during the call itself.
  assert.equal(reads, 1, 'the backend read starts in the initiating call');

  // Now wait for the result.
  const result = await request;

  // It is the fill...
  assert.deepEqual(result, { kind: 'filled', data: FILL });

  // ...and no wait happened.
  assert.equal(waits, 0);
});

// TEST 7: when the order never becomes final, polling stops after 30 seconds and returns "pending".
test('polling stops at 30 s with a pending outcome', async () => {
  // A fake clock and a question counter.
  const clock = fakeClock();
  let calls = 0;

  // The fake server always answers "accepted".
  const outcome = await pollOrderCommand({
    clientOrderId: 'order-abc12345',
    accountLogin: 200074,
    now: clock.now,
    sleep: clock.sleep,
    fetchCommand: async () => {
      calls += 1;
      return { status: 200, body: ACCEPTED_202 };
    },
  });

  // The result is "pending"...
  assert.deepEqual(outcome, { kind: 'pending' });

  // ...after 60 questions (30 seconds / 500 ms)...
  assert.equal(calls, 60);

  // ...and the fake time reached 30 seconds.
  assert.ok(clock.now() >= 30_000);
});

// TEST 8: when the login session changes, polling stops with an error.
test('a session change aborts polling', async () => {
  // A fake clock and a question counter.
  const clock = fakeClock();
  let calls = 0;

  // Polling must end with the error "stale session".
  await assert.rejects(
    pollOrderCommand({
      clientOrderId: 'order-abc12345',
      accountLogin: 200074,
      now: clock.now,
      sleep: clock.sleep,

      // The session check throws from the moment 2 questions were asked.
      assertCurrent: () => {
        if (calls >= 2) throw new Error('stale session');
      },

      // The fake server counts the question and always answers "accepted".
      fetchCommand: async () => {
        calls += 1;
        return { status: 200, body: ACCEPTED_202 };
      },
    }),
    /stale session/,
  );
});

// TEST 9: the two errors from orderCommands.ts are shown correctly on screen.
test('rejections and pending outcomes surface as trading errors', () => {
  // Build a "rejected" error with the code MARKET_CLOSED.
  const rejected = createOrderCommandRejectedError({
    kind: 'rejected',
    code: 'MARKET_CLOSED',
    message: 'Market closed',
    retryable: false,
  });

  // The screen title must be "Market Closed".
  const rejectedFeedback = classifyTradingError(rejected, { action: 'place-order', brokerId: 'Orrnn' });
  assert.equal(rejectedFeedback.title, 'Market Closed');

  // Build the "no final answer in 30 seconds" error.
  const pending = createOrderConfirmationPendingError('order-abc12345');

  // The screen title must be "Confirmation Pending", and the message must tell the user to check
  // the positions.
  const pendingFeedback = classifyTradingError(pending, { action: 'place-order', brokerId: 'Orrnn' });
  assert.equal(pendingFeedback.title, 'Confirmation Pending');
  assert.match(pendingFeedback.message, /Check your positions/);
});

test('realtime WebSocket confirmation immediately resolves stalled 202 polling and strips unversioned SL/TP hints', async () => {
  resetOrderCommandRealtimeCache();
  try {
    let sleepStarted = false;
    let releaseSleep: () => void = () => {};
    const pollPromise = pollOrderCommand({
      clientOrderId: 'order-ws-burst-1',
      accountLogin: '200074',
      fetchCommand: async () => ({ status: 202, body: ACCEPTED_202 }),
      sleep: async () => {
        sleepStarted = true;
        await new Promise<void>((resolve) => {
          releaseSleep = resolve;
        });
      },
    });

    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    assert.equal(sleepStarted, true);

    // Unrelated account login must not resolve our command.
    assert.equal(
      notifyOrderCommandRealtimeEvent({
        clientOrderId: 'order-ws-burst-1',
        accountLogin: '999999',
        eventName: 'position.opened',
        payload: {
          ticket: 9001,
          symbol: 'XAUUSD',
          side: 'buy',
          volume: 0.01,
          price_open: 3863.43,
        },
      }),
      true,
    );

    const delivered = notifyOrderCommandRealtimeEvent({
      clientOrderId: 'order-ws-burst-1',
      accountLogin: '200074',
      eventName: 'position_opened',
      payload: {
        ticket: 9002,
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.01,
        price_open: 3863.43,
        price_sl: 3850.0,
        price_tp: 3890.0,
      },
    });

    assert.equal(delivered, true);

    const outcome = await pollPromise;
    assert.equal(outcome.kind, 'filled');
    if (outcome.kind === 'filled') {
      assert.equal(outcome.data.position_ticket, 9002);
      assert.equal(outcome.data.action, 'opened');
      assert.equal(outcome.data.price_open, 3863.43);
      assert.equal(Object.hasOwn(outcome.data, 'price_sl'), false);
      assert.equal(Object.hasOwn(outcome.data, 'price_tp'), false);
    }

    releaseSleep();
  } finally {
    resetOrderCommandRealtimeCache();
  }
});

test('burst of 20 accepted orders settles immediately via WebSocket without awaiting queued HTTP polls', async () => {
  resetOrderCommandRealtimeCache();
  try {
    let httpReads = 0;
    const ids = Array.from({ length: 20 }, (_, i) => `order-burst-${i + 1}`);

    // Pre-deliver the first 3 before `pollOrderCommand` even starts (0 HTTP reads).
    for (let i = 0; i < 3; i += 1) {
      notifyOrderCommandRealtimeEvent({
        clientOrderId: ids[i],
        accountLogin: 200074,
        eventName: 'order_filled',
        envelope: {
          type: 'order_filled',
          data: { ...FILL, position_ticket: 5000 + i, price: 3863.43 },
        },
        payload: null,
      });
    }

    // Remaining 17 have hung/slow HTTP polls waiting on OkHttp queue.
    const promises = ids.map((clientOrderId) => pollOrderCommand({
      clientOrderId,
      accountLogin: 200074,
      fetchCommand: () => {
        httpReads += 1;
        return new Promise<OrderCommandPollResponse>(() => undefined);
      },
    }));

    // Deliver the remaining 17 (including one rejection) via WS while HTTP fetches are still hung.
    for (let i = 3; i < 19; i += 1) {
      notifyOrderCommandRealtimeEvent({
        clientOrderId: ids[i],
        accountLogin: 200074,
        eventName: 'position.opened',
        payload: {
          ticket: 5000 + i,
          symbol: 'XAUUSD',
          side: 'buy',
          volume: 0.01,
          price_open: 3863.43,
        },
      });
    }

    notifyOrderCommandRealtimeEvent({
      clientOrderId: ids[19],
      accountLogin: 200074,
      eventName: 'order.rejected',
      envelope: {
        type: 'order_rejected',
        error: { code: 'MARKET_CLOSED', message: 'Closed', retryable: false },
      },
      payload: null,
    });

    const outcomes = await Promise.all(promises);
    assert.equal(httpReads, 17, 'pre-resolved commands must skip HTTP GET polling entirely');
    assert.equal(outcomes.slice(0, 19).every((o) => o.kind === 'filled'), true);
    assert.deepEqual(outcomes[19], {
      kind: 'rejected',
      code: 'MARKET_CLOSED',
      message: 'Closed',
      retryable: false,
    });
  } finally {
    resetOrderCommandRealtimeCache();
  }
});
