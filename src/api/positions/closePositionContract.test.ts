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
// Checks that fail the test when something is wrong.
import assert from 'node:assert/strict';

// Reads a file from the disk.
import { readFileSync } from 'node:fs';

// Declares one test.
import test from 'node:test';

// Builds a full file path.
import { resolve } from 'node:path';

// The code under test: the request builders (closePayload.ts) ...
import {
  // Joins ticket, endpoint, clientOrderId, and JSON body into a request descriptor.
  buildClosePositionRequestDescriptor,

  // Builds the empty `{}` body for a full close.
  buildFullClosePositionRequestPayload,

  // Builds the `{ volume }` body for a partial close.
  buildPartialClosePositionRequestPayload,

  // Validates a broker ticket and returns it as a string.
  normalizeClosePositionTicket,

// Import from ./closePayload.
} from './closePayload';

// ... and the handling of the server's answer (closeSubmission.ts).
import {
  // Executes a close request and handles 200, 202, 409, and error responses.
  executeClosePositionRequest,

  // Normalizes a 200 close response payload.
  normalizeClosePositionResponse,

  // Type of the injected transport/polling/reconciliation dependencies.
  type ClosePositionExecutionDeps,

// Import from ./closeSubmission.
} from './closeSubmission';

// The pattern the server uses to accept a client_order_id.
import { CLIENT_ORDER_ID_PATTERN } from '../tradeIdempotency';

// Turns an error into the title and the message that the user would see.
import { classifyTradingError } from '../tradingErrors';

// The TEXT of two source files, used by the "source contract" tests below.
// process.cwd() is the project folder, because the tests are started from there.
// Read `src/api/positions/index.ts` as UTF-8 text.
const positionsApiSource = readFileSync(resolve(process.cwd(), 'src/api/positions/index.ts'), 'utf8');

// Read `src/api/positions/closePayload.ts` as UTF-8 text.
const closePayloadSource = readFileSync(resolve(process.cwd(), 'src/api/positions/closePayload.ts'), 'utf8');

// Contract v3 6.2 example 200 body: order_ticket / deal_ticket are STRINGS.
// (A copy of the example "trade closed" answer from the server contract.)
const CLOSE_200 = {
  // The unique idempotency key the app sent with the close request.
  client_order_id: 'close-2002-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11',

  // The trade ticket that was closed.
  ticket: 2002,

  // Traded symbol.
  symbol: 'EURUSD',

  // Trade direction ("buy" or "sell").
  side: 'buy',

  // Lots closed by this action.
  volume_closed: 0.01,

  // Total lots in the trade.
  volume_total: 0.01,

  // Price at which the position was opened.
  price_open: 1.13745,

  // Price at which the position was closed.
  price_close: 1.1376,

  // Realized profit from the close.
  profit: 0.15,

  // Overnight swap fee.
  swap: 0,

  // `false` because the whole trade was closed.
  partial: false,

  // Final close status.
  status: 'closed',

  // Unix timestamp in seconds when the close happened.
  time: 1790241600,

  // Closing order ticket as a string (contract v3).
  order_ticket: '1003',

  // Closing deal ticket as a string (contract v3).
  deal_ticket: '5005',

  // Optimistic-concurrency state version string.
  state_version: '4',

  // Server command identifier.
  command_id: 'cmd-1',

// End of `CLOSE_200` fixture.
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
// Helper factory creating mock dependencies for `executeClosePositionRequest`.
const deps = (
  // Optional overrides for `send`, `pollCommand`, `readOpenTickets`, or a canned `sendResult`.
  overrides: Partial<ClosePositionExecutionDeps> & { sendResult?: { status: number; body: unknown } },
) => {
  // Stores every JSON request body passed to the default fake `send`.
  const sent: string[] = [];

  // Assemble the `ClosePositionExecutionDeps` object.
  const value: ClosePositionExecutionDeps = {
    // Use `overrides.send` if provided; otherwise record `descriptor.body` and return `sendResult` (or 200 `CLOSE_200`).
    send: overrides.send ?? (async (descriptor) => {
      // Record the serialized JSON body that was sent.
      sent.push(descriptor.body);

      // Return the overridden HTTP response or default to 200 `CLOSE_200`.
      return overrides.sendResult ?? { status: 200, body: CLOSE_200 };

    // End of default `send`.
    }),

    // Default: polling never reaches a final result (`{ kind: 'pending' }`).
    pollCommand: overrides.pollCommand ?? (async () => ({ kind: 'pending' as const })),

    // Default: ticket 2002 is still in the list of open trades.
    readOpenTickets: overrides.readOpenTickets ?? (async () => ['2002']),

  // End of `value` object.
  };

  // Return both the dependency object (`value`) and the recorded `sent` bodies array.
  return { value, sent };

// End of `deps` helper.
};

// A full close sends nothing but the unique id. The old "mode" field is gone.
test('full close sends only client_order_id (mode is dropped)', () => {
  // Build the prepared payload for a full close.
  const request = buildFullClosePositionRequestPayload();

  // The prepared body is empty `{}`.
  assert.deepEqual(request.body, {});

  // There is no extra Journal info on a full close.
  assert.equal(request.journalPayload, undefined);

  // Build the full request descriptor for ticket 2002 with `FIXED_ID`.
  const descriptor = buildClosePositionRequestDescriptor(2002, request, FIXED_ID);

  // The final JSON text holds only `client_order_id` ...
  assert.equal(descriptor.body, `{"client_order_id":"${FIXED_ID}"}`);

  // ... and the word "mode" appears nowhere in it.
  assert.doesNotMatch(descriptor.body, /mode/);

// End of test.
});

// A partial close sends the volume as a NUMBER (0.01), never as text ("0.01").
test('partial close sends volume as a JSON number, never a string', () => {
  // Build one partial-close request from a number (`0.03`).
  const numericRequest = buildPartialClosePositionRequestPayload(0.03);

  // Build another partial-close request from a decimal string with trailing zeros (`'0.0100'`).
  const decimalRequest = buildPartialClosePositionRequestPayload('0.0100');

  // The number goes into the body unchanged.
  assert.deepEqual(numericRequest.body, { volume: 0.03 });

  // And into the Journal payload unchanged.
  assert.deepEqual(numericRequest.journalPayload, { volume: 0.03 });

  // The text `'0.0100'` became the number `0.01`.
  assert.deepEqual(decimalRequest.body, { volume: 0.01 });

  // Verify the runtime type of `volume` is `'number'`.
  assert.equal(typeof (decimalRequest.body as { volume: unknown }).volume, 'number');

  // Build the request descriptor for the partial close.
  const descriptor = buildClosePositionRequestDescriptor(2002, decimalRequest, FIXED_ID);

  // In the final JSON text `volume` is serialized as `0.01` without quotes.
  assert.equal(descriptor.body, `{"client_order_id":"${FIXED_ID}","volume":0.01}`);

  // Ensure `"volume":"` (a string volume) never appears in the JSON body.
  assert.doesNotMatch(descriptor.body, /"volume":"/);

// End of test.
});

// A bad volume must stop with an error. It must NEVER silently become a full
// close, because that would close more than the user asked for.
test('invalid partial volume throws instead of falling back to a full close', () => {
  // Zero, negative, not-a-number, endless, empty, only a space, a word, a negative text.
  for (const volume of [0, -0.01, Number.NaN, Number.POSITIVE_INFINITY, '', ' ', 'zero', '-0.01']) {
    // Each invalid volume must throw an error matching `/positive number or decimal string/`.
    assert.throws(
      // Call `buildPartialClosePositionRequestPayload` with the bad volume.
      () => buildPartialClosePositionRequestPayload(volume),

      // Expected error message pattern.
      /positive number or decimal string/,

    // End of `assert.throws`.
    );

  // End of loop over invalid volumes.
  }

// End of test.
});

// Only real, positive broker tickets are accepted.
test('close paths accept only positive broker ticket values', () => {
  // A positive number becomes text.
  assert.equal(normalizeClosePositionTicket(67890), '67890');

  // A very large 64-bit ticket given as text keeps every digit without rounding.
  assert.equal(normalizeClosePositionTicket('9223372036854775807'), '9223372036854775807');

  // Zero, negative, a fraction, not-a-number, empty, a screen row id, and "0".
  for (const ticket of [0, -1, 1.5, Number.NaN, '', 'position-row-id', '0']) {
    // Each invalid ticket must throw an error matching `/positive broker ticket/`.
    assert.throws(
      // Call `normalizeClosePositionTicket` with the invalid ticket.
      () => normalizeClosePositionTicket(ticket),

      // Expected error message pattern.
      /positive broker ticket/,

    // End of `assert.throws`.
    );

  // End of loop over invalid tickets.
  }

// End of test.
});

// Checks the form of a newly generated unique id.
test('generated close ids use cls-<ticketTail>-<hex> and match the server pattern', () => {
  // Check both a normal numeric ticket and a 64-bit string ticket.
  for (const ticket of [2002, '9223372036854775807']) {
    // Build a request WITHOUT a fixed id, so that a new id is generated.
    const descriptor = buildClosePositionRequestDescriptor(ticket, buildFullClosePositionRequestPayload());
    const ticketTail = String(ticket).slice(-8);

    // The expected form: cls-<last 8 digits of ticket>-<24 hex chars> (<= 40 bytes for binary TCP slot).
    assert.match(descriptor.clientOrderId, new RegExp(`^cls-${ticketTail}-[0-9a-f]{24}$`));
    assert.ok(descriptor.clientOrderId.length <= 40);

    // The id must also pass the server's own pattern.
    assert.match(descriptor.clientOrderId, CLIENT_ORDER_ID_PATTERN);

    // The id inside the body is the same as the descriptor's id.
    assert.equal(JSON.parse(descriptor.body).client_order_id, descriptor.clientOrderId);

    // The address path must be `/positions/<ticket>/close`.
    assert.equal(descriptor.endpoint, `/positions/${ticket}/close`);

    // The HTTP method must be `'POST'`.
    assert.equal(descriptor.method, 'POST');

  // End of ticket loop.
  }

  // Build two descriptors for the same ticket (2002) without passing a fixed id.
  const first = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload());

  // Build the second descriptor.
  const second = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload());

  // Two close actions on the same trade get two DIFFERENT ids.
  assert.notEqual(first.clientOrderId, second.clientOrderId, 'each user close action gets its own id');

// End of test.
});

// A 200 answer: the result keeps the tickets as text, as in the contract.
test('200 close parses string order/deal tickets from the contract example', async () => {
  // Build a full-close descriptor for ticket 2002.
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);

  // The fake server answers 200 with the CLOSE_200 example.
  const { value } = deps({});

  // Execute the close request against the fake server.
  const result = await executeClosePositionRequest(descriptor, value);

  // Verify status is `'closed'`.
  assert.equal(result.status, 'closed');

  // Verify `order_ticket` is preserved as string `'1003'`.
  assert.equal(result.order_ticket, '1003');

  // Verify `deal_ticket` is preserved as string `'5005'`.
  assert.equal(result.deal_ticket, '5005');

  // Verify `state_version` is preserved as string `'4'`.
  assert.equal(result.state_version, '4');

  // Verify `ticket` is `2002`.
  assert.equal(result.ticket, 2002);

  // An older server that sends order_ticket as a NUMBER: it becomes text too,
  // and a partial close keeps the status "partial_closed".
  const partial = normalizeClosePositionResponse(
    // Pass a partial close payload with numeric `order_ticket: 1004`.
    { ...CLOSE_200, status: 'partial_closed', partial: true, order_ticket: 1004 },

    // Fallback ticket `'2002'`.
    '2002',

  // End of `normalizeClosePositionResponse`.
  );

  // Verify `status` stays `'partial_closed'`.
  assert.equal(partial.status, 'partial_closed');

  // Verify numeric `1004` was normalized to string `'1004'`.
  assert.equal(partial.order_ticket, '1004');

// End of test.
});

// "Already closed" (409) counts as success: the trade is closed, as wanted.
test('409 POSITION_ALREADY_CLOSED is treated as a completed close', async () => {
  // Build a full-close descriptor for ticket 2002.
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);

  // The fake server answers 409 with the code POSITION_ALREADY_CLOSED.
  const { value } = deps({
    // Configure the fake HTTP response.
    sendResult: {
      // HTTP 409 Conflict status.
      status: 409,

      // Error payload indicating the position was already closed.
      body: { error: 'POSITION_ALREADY_CLOSED', message: 'Position already closed' },

    // End of `sendResult`.
    },

  // End of `deps`.
  });

  // Execute the close request.
  const result = await executeClosePositionRequest(descriptor, value);

  // Treated as `'closed'`.
  assert.equal(result.status, 'closed');

  // Marked with `already_closed: true`.
  assert.equal(result.already_closed, true);

// End of test.
});

// "Closing unavailable" (503): the request is sent only ONCE (no retry loop),
// and the user sees the support message.
test('503 ENGINE_CLOSE_UNAVAILABLE is surfaced once with the support message', async () => {
  // Build a full-close descriptor for ticket 2002.
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);

  // Counts how many times the request was sent.
  let sends = 0;

  // Build fake dependencies where `send` returns HTTP 503 `ENGINE_CLOSE_UNAVAILABLE`.
  const { value } = deps({
    // Custom `send` implementation that increments `sends`.
    send: async () => {
      // Count this send attempt.
      sends += 1;

      // Return HTTP 503 with `ENGINE_CLOSE_UNAVAILABLE`.
      return {
        // HTTP 503 Service Unavailable.
        status: 503,

        // Error body from the gateway.
        body: { error: 'ENGINE_CLOSE_UNAVAILABLE', message: 'engine close unavailable' },

      // End of response object.
      };

    // End of `send`.
    },

  // End of `deps`.
  });

  // Run it and catch the error that it throws. `.then(onSuccess, onError)`:
  // reaching the success side would be wrong, so that side calls assert.fail.
  const error = await executeClosePositionRequest(descriptor, value).then(
    // Fail the test if `executeClosePositionRequest` unexpectedly resolved.
    () => assert.fail('expected rejection'),

    // Capture the thrown error value.
    (reason: unknown) => reason,

  // End of `.then`.
  );

  // Verify `send` was called only once (no retry loop).
  assert.equal(sends, 1, 'no retry loop');

  // Classify the error into the user-facing feedback title and message.
  const feedback = classifyTradingError(error, { action: 'close-position', brokerId: 'trivanta-markets' });

  // Verify the user sees the support message.
  assert.equal(feedback.message, 'Closing is temporarily unavailable, please contact support.');

// End of test.
});

// 202 "accepted": the app polls with the close id and uses the final "filled" result.
test('202 close is confirmed by polling order-commands', async () => {
  // Build a full-close descriptor for ticket 2002.
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);

  // Every `client_order_id` that was polled.
  const polled: string[] = [];

  // Build fake dependencies for a 202 -> poll -> filled flow.
  const { value } = deps({
    // The fake server first answers 202 "order accepted" ...
    sendResult: {
      // HTTP 202 Accepted status.
      status: 202,

      // Body marking the close command as accepted.
      body: { type: 'order_accepted', status: 'accepted', success: true, client_order_id: FIXED_ID },

    // End of `sendResult`.
    },

    // ... and polling then reports "filled" with the CLOSE_200 data.
    pollCommand: async (id) => {
      // Record which `client_order_id` was polled.
      polled.push(id);

      // Return a `filled` outcome carrying `CLOSE_200`.
      return { kind: 'filled', data: CLOSE_200 };

    // End of `pollCommand`.
    },

  // End of `deps`.
  });

  // Execute the close request.
  const result = await executeClosePositionRequest(descriptor, value);

  // Polled exactly once, with our close id (`FIXED_ID`) ...
  assert.deepEqual(polled, [FIXED_ID]);

  // ... and the filled data (`deal_ticket: '5005'`) was used.
  assert.equal(result.deal_ticket, '5005');

// End of test.
});

// 202, and then polling says "rejected": a normal rejection becomes an error,
// but "already closed" counts as success.
test('202 close that is rejected, or already closed, while polling', async () => {
  // Build a full-close descriptor for ticket 2002.
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);

  // Canned 202 accepted response from the initial POST.
  const accepted = { status: 202, body: { type: 'order_accepted', status: 'accepted' } };

  // Case 1: Rejected with `NO_FRESH_QUOTE` -> the thrown error carries that code.
  await assert.rejects(
    // Run `executeClosePositionRequest` when polling returns `rejected` with `NO_FRESH_QUOTE`.
    executeClosePositionRequest(descriptor, deps({
      // Initial POST returns 202 accepted.
      sendResult: accepted,

      // Polling returns a rejection with `NO_FRESH_QUOTE`.
      pollCommand: async () => ({ kind: 'rejected', code: 'NO_FRESH_QUOTE', message: 'no quote', retryable: true }),
    }).value),

    // Verify the thrown error's `data.error` equals `'NO_FRESH_QUOTE'`.
    (error: unknown) => (error as { data?: { error?: string } }).data?.error === 'NO_FRESH_QUOTE',

  // End of `assert.rejects`.
  );

  // Case 2: Rejected with `POSITION_ALREADY_CLOSED` -> resolves as success with `already_closed: true`.
  const done = await executeClosePositionRequest(descriptor, deps({
    // Initial POST returns 202 accepted.
    sendResult: accepted,

    // Polling returns a rejection with `POSITION_ALREADY_CLOSED`.
    pollCommand: async () => ({
      // Outcome kind is `'rejected'`.
      kind: 'rejected',

      // Rejection code indicates the position is already closed.
      code: 'POSITION_ALREADY_CLOSED',

      // Server message.
      message: 'closed',

      // Not retryable because it is already closed.
      retryable: false,

    // End of polled outcome.
    }),
  }).value);

  // Verify the resolved result is marked `already_closed: true`.
  assert.equal(done.already_closed, true);

// End of test.
});

// 202 and no final result from polling: the app checks the list of open trades.
//   - our ticket is gone       -> closed (confirmed by "reconciliation");
//   - our ticket is still open -> the "Confirmation Pending" error.
// (Polling uses the default fake from deps(), which always says "pending".)
test('202 close that never becomes final reconciles against GET /positions', async () => {
  // Build a full-close descriptor for ticket 2002.
  const descriptor = buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);

  // Canned 202 accepted response from the initial POST.
  const accepted = { status: 202, body: { type: 'order_accepted', status: 'accepted' } };

  // Case 1: Only ticket 3003 is still open, so our ticket 2002 is gone -> closed.
  const gone = await executeClosePositionRequest(descriptor, deps({
    // Initial POST returns 202 accepted.
    sendResult: accepted,

    // Open-positions reconciliation returns only `['3003']` (2002 is gone).
    readOpenTickets: async () => ['3003'],
  }).value);

  // Verify status is `'closed'`.
  assert.equal(gone.status, 'closed');

  // Verify `confirmed_by` is `'reconciliation'`.
  assert.equal(gone.confirmed_by, 'reconciliation');

  // Case 2: Ticket 2002 is still open -> the call must reject with Confirmation Pending.
  const stillOpen = await executeClosePositionRequest(descriptor, deps({
    // Initial POST returns 202 accepted.
    sendResult: accepted,

    // Open-positions reconciliation still includes `'2002'`.
    readOpenTickets: async () => ['2002'],
  }).value).then(
    // Fail if it resolved instead of rejecting.
    () => assert.fail('expected Confirmation Pending'),

    // Capture the rejection reason.
    (reason: unknown) => reason,

  // End of `.then`.
  );

  // ... and the user sees the title "Confirmation Pending".
  assert.equal(
    // Classify the error for the `close-position` action.
    classifyTradingError(stillOpen, { action: 'close-position', brokerId: 'Orrnn' }).title,

    // Expected user-facing error title.
    'Confirmation Pending',

  // End of `assert.equal`.
  );

// End of test.
});

// SOURCE CONTRACT on the text of index.ts and closePayload.ts:
// full and partial close share one code path, the fallback request sends the
// id header and waits at least 30 seconds, and old field names are gone.
test('positions API routes full and partial close through one submitter with a >= 30 s budget', () => {
  // The shared close function exists in `index.ts`.
  assert.match(positionsApiSource, /const submitClosePositionRequest = async \(/);

  // It builds the request descriptor with `buildClosePositionRequestDescriptor(ticketId, request)`.
  assert.match(positionsApiSource, /buildClosePositionRequestDescriptor\(ticketId, request\)/);

  // And hands the descriptor to `executeClosePositionRequest(descriptor, {`.
  assert.match(positionsApiSource, /executeClosePositionRequest\(descriptor, \{/);

  // The fallback HTTPS request uses the prepared method, an Idempotency-Key
  // header with the id, the prepared body, and the close time budget.
  assert.match(
    // Check `index.ts` source text.
    positionsApiSource,

    // Match the `apiClient(prepared.endpoint, { ... })` call structure.
    /apiClient\(prepared\.endpoint, \{[\s\S]*method: prepared\.method,[\s\S]*'Idempotency-Key': prepared\.clientOrderId[\s\S]*body: prepared\.body,[\s\S]*timeoutMs: CLOSE_POSITION_HTTP_TIMEOUT_MS,/,

  // End of `assert.match`.
  );

  // Find the time budget number in index.ts and check that it is 30,000 ms or
  // more (the "_" signs inside the number are removed before reading it).
  const timeout = positionsApiSource.match(/CLOSE_POSITION_HTTP_TIMEOUT_MS = ([\d_]+)/);

  // Verify `CLOSE_POSITION_HTTP_TIMEOUT_MS` was found and is >= 30,000 ms.
  assert.ok(timeout && Number(timeout[1].replace(/_/g, '')) >= 30_000);

  // `closePosition` builds a FULL close body ...
  assert.match(
    // Check `index.ts` source text.
    positionsApiSource,

    // Verify `closePosition` delegates to `buildFullClosePositionRequestPayload()`.
    /closePosition: async \(ticketId: string \| number\)[\s\S]*buildFullClosePositionRequestPayload\(\)/,

  // End of `assert.match`.
  );

  // ... and `closePositionPartial` builds a PARTIAL close body.
  assert.match(
    // Check `index.ts` source text.
    positionsApiSource,

    // Verify `closePositionPartial` delegates to `buildPartialClosePositionRequestPayload(volume)`.
    /closePositionPartial: async \([\s\S]*buildPartialClosePositionRequestPayload\(volume\)/,

  // End of `assert.match`.
  );

  // Old field names (`ticket_by` / `ticketBy`) must not appear anywhere in `closePayload.ts` (comments included).
  assert.doesNotMatch(closePayloadSource, /ticket_by|ticketBy/);

  // Old full-close mode field (`mode: 'full'`) must not appear anywhere in `closePayload.ts`.
  assert.doesNotMatch(closePayloadSource, /mode: 'full'/);

// End of test.
});

// SOURCE CONTRACT: the open-trades loader in index.ts sends no paging values.
test('open positions are read without limit/offset paging', () => {
  // Cut out the text from the start of the getPositions function to the start
  // of the next function, getPositionsForReconciliation.
  const getPositionsSource = positionsApiSource.slice(
    // Start of `getPositions`.
    positionsApiSource.indexOf('getPositions: async'),

    // Start of `getPositionsForReconciliation`.
    positionsApiSource.indexOf('getPositionsForReconciliation: async'),

  // End of `.slice`.
  );

  // Its first line must declare `getPositions: async (login: number): Promise<Position[]>`.
  assert.match(getPositionsSource, /getPositions: async \(login: number\): Promise<Position\[\]>/);

  // Its endpoint URL must be `/positions/${login}` with no query string.
  assert.match(getPositionsSource, /const url = `\/positions\/\$\{login\}`;/);

  // And the words `limit` and `offset` must not appear in it at all (comments included).
  assert.doesNotMatch(getPositionsSource, /limit|offset/);

// End of test.
});
