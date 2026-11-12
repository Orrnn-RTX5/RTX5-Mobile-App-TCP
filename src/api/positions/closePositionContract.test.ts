/**
 * ============================================================================
 * FILE: closePositionContract.test.ts  (automatic tests)
 * ============================================================================
 *
 * WHAT THIS FILE TESTS (in simple words)
 * --------------------------------------
 * The "close a trade" feature:
 *   - closePayload.ts    : is the request built exactly right?
 *   - closeSubmission.ts : does every kind of server answer lead to the right
 *                          result (closed, already closed, error, pending)?
 *   - index.ts           : is the code wired together the right way?
 *
 * "Contract" = the agreement between the app and the server about the exact
 * shape of the data (backend contract v3, section 6.2).
 *
 * HOW TO RUN ONLY THIS FILE (from the project folder)
 * ---------------------------------------------------
 *   node ./scripts/run-tsx-cli.js --test --test-force-exit src/api/positions/closePositionContract.test.ts
 *
 * HOW TO READ A TEST
 * ------------------
 *   test('name', () => { ... })     one test: a name and the code to run.
 *   assert.equal(a, b)              fails when a is not equal to b.
 *   assert.notEqual(a, b)           fails when a IS equal to b.
 *   assert.deepEqual(a, b)          like equal, but compares the inside of objects.
 *   assert.ok(x)                    fails when x is false (or empty).
 *   assert.match(text, pattern)     fails when the text does not match the pattern.
 *   assert.doesNotMatch(text, p)    fails when the text DOES match the pattern.
 *   assert.throws(fn, pattern)      fails when fn does NOT throw such an error.
 *   assert.rejects(promise, check)  the same as throws, for async code.
 *   assert.fail('...')              fails right away.
 *
 * Some tests do not run the code at all. They read the TEXT of a source file
 * and check that certain lines are (or are not) in it. These are called
 * "source contract" tests. Comments in the checked file count as text too.
 *
 * KNOWN ISSUE (seen on 2026-11-12)
 * --------------------------------
 * The test "generated close ids use close-<ticket>-<uuid> ..." fails at the
 * moment: ../tradeIdempotency.ts now makes ids like
 * "cls-<last 8 digits of the ticket>-<24 hex characters>", but this test
 * still expects the older "close-<ticket>-<uuid>" form.
 */

// Node's built-in test tools:
import assert from 'node:assert/strict'; // Checks that fail the test when something is wrong.
import { readFileSync } from 'node:fs'; // Reads a file from the disk.
import test from 'node:test'; // Declares one test.
import { resolve } from 'node:path'; // Builds a full file path.

// The code under test: the request builders (closePayload.ts) ...
import {
  buildClosePositionRequestDescriptor,
  buildFullClosePositionRequestPayload,
  buildPartialClosePositionRequestPayload,
  normalizeClosePositionTicket,
} from './closePayload';
// ... and the handling of the server's answer (closeSubmission.ts).
import {
  executeClosePositionRequest,
  normalizeClosePositionResponse,
  type ClosePositionExecutionDeps,
} from './closeSubmission';
// The pattern the server uses to accept a client_order_id.
import { CLIENT_ORDER_ID_PATTERN } from '../tradeIdempotency';
// Turns an error into the title and the message that the user would see.
import { classifyTradingError } from '../tradingErrors';

// The TEXT of two source files, used by the "source contract" tests below.
// process.cwd() is the project folder, because the tests are started from there.
const positionsApiSource = readFileSync(resolve(process.cwd(), 'src/api/positions/index.ts'), 'utf8');
const closePayloadSource = readFileSync(resolve(process.cwd(), 'src/api/positions/closePayload.ts'), 'utf8');

// Contract v3 6.2 example 200 body: order_ticket / deal_ticket are STRINGS.
// (A copy of the example "trade closed" answer from the server contract.)
const CLOSE_200 = {
  client_order_id: 'close-2002-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11', // The id the app sent.
  ticket: 2002, // The trade that was closed.
  symbol: 'EURUSD',
  side: 'buy',
  volume_closed: 0.01, // Lots closed by this action.
  volume_total: 0.01, // Lots in the trade.
  price_open: 1.13745,
  price_close: 1.1376,
  profit: 0.15,
  swap: 0,
  partial: false, // The whole trade was closed.
  status: 'closed',
  time: 1790241600, // Unix time, in seconds.
  order_ticket: '1003', // Text, not a number.
  deal_ticket: '5005', // Text, not a number.
  state_version: '4',
  command_id: 'cmd-1',
};

// A fixed id, so that the expected request text is always the same.
// (It has the older "close-" form. Any valid id works here, because the tests
// pass it in directly.)
const FIXED_ID = 'close-2002-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11';

/**
 * Builds FAKE helpers ("dependencies") for executeClosePositionRequest, so
 * the tests need no real server.
 *
 *   overrides.sendResult      : the answer of the fake server
 *                               (default: status 200 with CLOSE_200).
 *   overrides.send            : a complete replacement for "send".
 *   overrides.pollCommand     : the result of polling (default: still pending).
 *   overrides.readOpenTickets : the open tickets (default: ['2002'], still open).
 *
 * Gives back the helpers (`value`) and `sent`, a list of every request body
 * that the default fake "send" received.
 */
const deps = (
  overrides: Partial<ClosePositionExecutionDeps> & { sendResult?: { status: number; body: unknown } },
) => {
  const sent: string[] = [];
  const value: ClosePositionExecutionDeps = {
    // The test's own "send" when given; otherwise remember the body and answer
    // with `sendResult` (or with the 200 example).
    send: overrides.send ?? (async (descriptor) => {
      sent.push(descriptor.body);
      return overrides.sendResult ?? { status: 200, body: CLOSE_200 };
    }),
    // Default: polling never reaches a final result.
    pollCommand: overrides.pollCommand ?? (async () => ({ kind: 'pending' as const })),
    // Default: ticket 2002 is still in the list of open trades.
    readOpenTickets: overrides.readOpenTickets ?? (async () => ['2002']),
  };
  return { value, sent };
};

// A full close sends nothing but the unique id. The old "mode" field is gone.
test('full close sends only client_order_id (mode is dropped)', () => {
  // The prepared body is empty, and there is no extra Journal info.
  const request = buildFullClosePositionRequestPayload();
  assert.deepEqual(request.body, {});
  assert.equal(request.journalPayload, undefined);

  // The final JSON text holds only the id ...
  const descriptor = buildClosePositionRequestDescriptor(2002, request, FIXED_ID);
  assert.equal(descriptor.body, `{"client_order_id":"${FIXED_ID}"}`);
  // ... and the word "mode" appears nowhere in it.
  assert.doesNotMatch(descriptor.body, /mode/);
});

// A partial close sends the volume as a NUMBER (0.01), never as text ("0.01").
test('partial close sends volume as a JSON number, never a string', () => {
  // One request made from a number, and one made from a text with extra zeros.
  const numericRequest = buildPartialClosePositionRequestPayload(0.03);
  const decimalRequest = buildPartialClosePositionRequestPayload('0.0100');

  // The number goes into the body and into the Journal info unchanged.
  assert.deepEqual(numericRequest.body, { volume: 0.03 });
  assert.deepEqual(numericRequest.journalPayload, { volume: 0.03 });
  // The text "0.0100" became the number 0.01.
  assert.deepEqual(decimalRequest.body, { volume: 0.01 });
  assert.equal(typeof (decimalRequest.body as { volume: unknown }).volume, 'number');

  // In the final JSON text the volume has no quotes around it.
  const descriptor = buildClosePositionRequestDescriptor(2002, decimalRequest, FIXED_ID);
  assert.equal(descriptor.body, `{"client_order_id":"${FIXED_ID}","volume":0.01}`);
  assert.doesNotMatch(descriptor.body, /"volume":"/);
});

// A bad volume must stop with an error. It must NEVER silently become a full
// close, because that would close more than the user asked for.
test('invalid partial volume throws instead of falling back to a full close', () => {
  // Zero, negative, not-a-number, endless, empty, only a space, a word, a negative text.
  for (const volume of [0, -0.01, Number.NaN, Number.POSITIVE_INFINITY, '', ' ', 'zero', '-0.01']) {
    assert.throws(
      () => buildPartialClosePositionRequestPayload(volume),
      /positive number or decimal string/,
    );
  }
});

// Only real, positive broker tickets are accepted.
test('close paths accept only positive broker ticket values', () => {
  // A number becomes text, and a very large ticket given as text keeps every digit.
  assert.equal(normalizeClosePositionTicket(67890), '67890');
  assert.equal(normalizeClosePositionTicket('9223372036854775807'), '9223372036854775807');

  // Zero, negative, a fraction, not-a-number, empty, a screen row id, and "0".
  for (const ticket of [0, -1, 1.5, Number.NaN, '', 'position-row-id', '0']) {
    assert.throws(
      () => normalizeClosePositionTicket(ticket),
      /positive broker ticket/,
    );
  }
});

// Checks the form of a newly generated unique id.
// KNOWN ISSUE: this test fails at the moment; see the note at the top of the file.
test('generated close ids use close-<ticket>-<uuid> and match the server pattern', () => {
  for (const ticket of [2002, '9223372036854775807']) {
    // Build a request WITHOUT a fixed id, so that a new id is generated.
    const descriptor = buildClosePositionRequestDescriptor(ticket, buildFullClosePositionRequestPayload());
    // The expected form: close-<ticket>-<a version 4 UUID>.
    assert.match(descriptor.clientOrderId, new RegExp(`^close-${ticket}-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`));
    // The id must also pass the server's own pattern.
    assert.match(descriptor.clientOrderId, CLIENT_ORDER_ID_PATTERN);
    // The id inside the body is the same as the descriptor's id.
    assert.equal(JSON.parse(descriptor.body).client_order_id, descriptor.clientOrderId);
    // The address and the method.
    assert.equal(descriptor.endpoint, `/positions/${ticket}/close`);
    assert.equal(descriptor.method, 'POST');
  }
  // Two close actions on the same trade get two DIFFERENT ids.
  const first = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload());
  const second = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload());
  assert.notEqual(first.clientOrderId, second.clientOrderId, 'each user close action gets its own id');
});

// A 200 answer: the result keeps the tickets as text, as in the contract.
test('200 close parses string order/deal tickets from the contract example', async () => {
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
  // The fake server answers 200 with the CLOSE_200 example.
  const { value } = deps({});
  const result = await executeClosePositionRequest(descriptor, value);
  assert.equal(result.status, 'closed');
  assert.equal(result.order_ticket, '1003');
  assert.equal(result.deal_ticket, '5005');
  assert.equal(result.state_version, '4');
  assert.equal(result.ticket, 2002);

  // An older server that sends order_ticket as a NUMBER: it becomes text too,
  // and a partial close keeps the status "partial_closed".
  const partial = normalizeClosePositionResponse(
    { ...CLOSE_200, status: 'partial_closed', partial: true, order_ticket: 1004 },
    '2002',
  );
  assert.equal(partial.status, 'partial_closed');
  assert.equal(partial.order_ticket, '1004');
});

// "Already closed" (409) counts as success: the trade is closed, as wanted.
test('409 POSITION_ALREADY_CLOSED is treated as a completed close', async () => {
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
  // The fake server answers 409 with the code POSITION_ALREADY_CLOSED.
  const { value } = deps({
    sendResult: {
      status: 409,
      body: { error: 'POSITION_ALREADY_CLOSED', message: 'Position already closed' },
    },
  });
  const result = await executeClosePositionRequest(descriptor, value);
  assert.equal(result.status, 'closed');
  assert.equal(result.already_closed, true);
});

// "Closing unavailable" (503): the request is sent only ONCE (no retry loop),
// and the user sees the support message.
test('503 ENGINE_CLOSE_UNAVAILABLE is surfaced once with the support message', async () => {
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
  // Counts how many times the request was sent.
  let sends = 0;
  const { value } = deps({
    send: async () => {
      sends += 1;
      return {
        status: 503,
        body: { error: 'ENGINE_CLOSE_UNAVAILABLE', message: 'engine close unavailable' },
      };
    },
  });
  // Run it and catch the error that it throws. `.then(onSuccess, onError)`:
  // reaching the success side would be wrong, so that side calls assert.fail.
  const error = await executeClosePositionRequest(descriptor, value).then(
    () => assert.fail('expected rejection'),
    (reason: unknown) => reason,
  );
  assert.equal(sends, 1, 'no retry loop');
  // The message that the user would see.
  const feedback = classifyTradingError(error, { action: 'close-position', brokerId: 'trivanta-markets' });
  assert.equal(feedback.message, 'Closing is temporarily unavailable, please contact support.');
});

// 202 "accepted": the app polls with the close id and uses the final "filled" result.
test('202 close is confirmed by polling order-commands', async () => {
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
  // Every id that was polled.
  const polled: string[] = [];
  const { value } = deps({
    // The fake server first answers 202 "order accepted" ...
    sendResult: {
      status: 202,
      body: { type: 'order_accepted', status: 'accepted', success: true, client_order_id: FIXED_ID },
    },
    // ... and polling then reports "filled" with the CLOSE_200 data.
    pollCommand: async (id) => {
      polled.push(id);
      return { kind: 'filled', data: CLOSE_200 };
    },
  });
  const result = await executeClosePositionRequest(descriptor, value);
  // Polled exactly once, with our close id, and the filled data was used.
  assert.deepEqual(polled, [FIXED_ID]);
  assert.equal(result.deal_ticket, '5005');
});

// 202, and then polling says "rejected": a normal rejection becomes an error,
// but "already closed" counts as success.
test('202 close that is rejected, or already closed, while polling', async () => {
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
  const accepted = { status: 202, body: { type: 'order_accepted', status: 'accepted' } };
  // Rejected with NO_FRESH_QUOTE: the error carries that code.
  await assert.rejects(
    executeClosePositionRequest(descriptor, deps({
      sendResult: accepted,
      pollCommand: async () => ({ kind: 'rejected', code: 'NO_FRESH_QUOTE', message: 'no quote', retryable: true }),
    }).value),
    (error: unknown) => (error as { data?: { error?: string } }).data?.error === 'NO_FRESH_QUOTE',
  );
  // Rejected with POSITION_ALREADY_CLOSED: success, marked "already closed".
  const done = await executeClosePositionRequest(descriptor, deps({
    sendResult: accepted,
    pollCommand: async () => ({
      kind: 'rejected',
      code: 'POSITION_ALREADY_CLOSED',
      message: 'closed',
      retryable: false,
    }),
  }).value);
  assert.equal(done.already_closed, true);
});

// 202 and no final result from polling: the app checks the list of open trades.
//   - our ticket is gone       -> closed (confirmed by "reconciliation");
//   - our ticket is still open -> the "Confirmation Pending" error.
// (Polling uses the default fake from deps(), which always says "pending".)
test('202 close that never becomes final reconciles against GET /positions', async () => {
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
  const accepted = { status: 202, body: { type: 'order_accepted', status: 'accepted' } };

  // Only ticket 3003 is still open, so our ticket 2002 is gone: closed.
  const gone = await executeClosePositionRequest(descriptor, deps({
    sendResult: accepted,
    readOpenTickets: async () => ['3003'],
  }).value);
  assert.equal(gone.status, 'closed');
  assert.equal(gone.confirmed_by, 'reconciliation');

  // Ticket 2002 is still open: the call must fail ...
  const stillOpen = await executeClosePositionRequest(descriptor, deps({
    sendResult: accepted,
    readOpenTickets: async () => ['2002'],
  }).value).then(
    () => assert.fail('expected Confirmation Pending'),
    (reason: unknown) => reason,
  );
  // ... and the user sees the title "Confirmation Pending".
  assert.equal(
    classifyTradingError(stillOpen, { action: 'close-position', brokerId: 'Orrnn' }).title,
    'Confirmation Pending',
  );
});

// SOURCE CONTRACT on the text of index.ts and closePayload.ts:
// full and partial close share one code path, the fallback request sends the
// id header and waits at least 30 seconds, and old field names are gone.
test('positions API routes full and partial close through one submitter with a >= 30 s budget', () => {
  // The shared close function exists, builds the request, and hands it to
  // executeClosePositionRequest.
  assert.match(positionsApiSource, /const submitClosePositionRequest = async \(/);
  assert.match(positionsApiSource, /buildClosePositionRequestDescriptor\(ticketId, request\)/);
  assert.match(positionsApiSource, /executeClosePositionRequest\(descriptor, \{/);
  // The fallback HTTPS request uses the prepared method, an Idempotency-Key
  // header with the id, the prepared body, and the close time budget.
  assert.match(
    positionsApiSource,
    /apiClient\(prepared\.endpoint, \{[\s\S]*method: prepared\.method,[\s\S]*'Idempotency-Key': prepared\.clientOrderId[\s\S]*body: prepared\.body,[\s\S]*timeoutMs: CLOSE_POSITION_HTTP_TIMEOUT_MS,/,
  );
  // Find the time budget number in index.ts and check that it is 30,000 ms or
  // more (the "_" signs inside the number are removed before reading it).
  const timeout = positionsApiSource.match(/CLOSE_POSITION_HTTP_TIMEOUT_MS = ([\d_]+)/);
  assert.ok(timeout && Number(timeout[1].replace(/_/g, '')) >= 30_000);
  // closePosition builds a FULL close body ...
  assert.match(
    positionsApiSource,
    /closePosition: async \(ticketId: string \| number\)[\s\S]*buildFullClosePositionRequestPayload\(\)/,
  );
  // ... and closePositionPartial builds a PARTIAL close body.
  assert.match(
    positionsApiSource,
    /closePositionPartial: async \([\s\S]*buildPartialClosePositionRequestPayload\(volume\)/,
  );
  // Old field names must not appear anywhere in closePayload.ts (comments included).
  assert.doesNotMatch(closePayloadSource, /ticket_by|ticketBy/);
  assert.doesNotMatch(closePayloadSource, /mode: 'full'/);
});

// SOURCE CONTRACT: the open-trades loader in index.ts sends no paging values.
test('open positions are read without limit/offset paging', () => {
  // Cut out the text from the start of the getPositions function to the start
  // of the next function, getPositionsForReconciliation.
  const getPositionsSource = positionsApiSource.slice(
    positionsApiSource.indexOf('getPositions: async'),
    positionsApiSource.indexOf('getPositionsForReconciliation: async'),
  );
  // Its first line and its address must look exactly like this ...
  assert.match(getPositionsSource, /getPositions: async \(login: number\): Promise<Position\[\]>/);
  assert.match(getPositionsSource, /const url = `\/positions\/\$\{login\}`;/);
  // ... and the words limit and offset must not appear in it at all
  // (comments included).
  assert.doesNotMatch(getPositionsSource, /limit|offset/);
});
