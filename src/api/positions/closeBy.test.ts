import assert from 'node:assert/strict';
import test from 'node:test';
import {
  registerTradeSoundNativeHost,
  resetTradeSoundEngineForTests,
  type TradeSoundKind,
} from '../../services/tradeSoundEngine';
import {
  buildCloseByMultipleRequestBody,
  buildCloseByRequestBody,
  executeCloseBy,
  executeCloseByMultiple,
} from './closeBy';

test('buildCloseByRequestBody and executeCloseBy call /positions/close-by with valid payload', async () => {
  const built = buildCloseByRequestBody({
    account_login: 9003,
    ticket: 101,
    other_ticket: 102,
  });
  assert.equal(built.account_login, 9003);
  assert.equal(built.ticket, 101);
  assert.equal(built.other_ticket, 102);
  assert.ok(built.client_order_id && built.client_order_id.length >= 8);

  assert.throws(
    () => buildCloseByRequestBody({ account_login: 9003, ticket: 101, other_ticket: 101 }),
    /distinct opposite positions/,
  );

  let capturedUrl = '';
  let capturedMethod = '';
  let capturedBody: Record<string, unknown> = {};
  const result = await executeCloseBy(
    { account_login: 9003, ticket: 101, other_ticket: 102 },
    {
      requestFn: async (endpoint, init) => {
        capturedUrl = endpoint;
        capturedMethod = init?.method ?? '';
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            status: 'closed',
            ticket: 101,
            other_ticket: 102,
            symbol: 'EURUSD',
            closed_tickets: [101, 102],
            profit: 24.5,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );

  assert.equal(capturedUrl, '/positions/close-by');
  assert.equal(capturedMethod, 'POST');
  assert.equal(capturedBody.ticket, 101);
  assert.equal(capturedBody.other_ticket, 102);
  assert.deepEqual(result.closed_tickets, [101, 102]);
  assert.equal(result.profit, 24.5);
});

test('executeCloseBy and executeCloseByMultiple map unsupported 404/409/501 gracefully', async () => {
  await assert.rejects(
    () =>
      executeCloseBy(
        { account_login: 9003, ticket: 101, other_ticket: 102 },
        {
          requestFn: async () =>
            new Response(
              JSON.stringify({
                error: 'CLOSE_BY_UNSUPPORTED_FOR_ACCOUNT',
                message: 'Close By is not supported on netting or A-Book accounts.',
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } },
            ),
        },
      ),
    (error: unknown) => {
      if (!(error instanceof Error)) {
        throw new Error('Expected Error instance');
      }
      assert.match(error.message, /not supported/i);
      return true;
    },
  );

  const multiBody = buildCloseByMultipleRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    tickets: [101, 102, 102],
  });
  assert.deepEqual(multiBody.tickets, [101, 102]);

  await assert.rejects(
    () =>
      executeCloseByMultiple(
        { account_login: 9003, symbol: 'EURUSD', tickets: [101, 102] },
        {
          requestFn: async (endpoint) => {
            assert.equal(endpoint, '/positions/close-by-multiple');
            return new Response(null, { status: 404 });
          },
        },
      ),
    (error: unknown) => {
      if (!(error instanceof Error)) {
        throw new Error('Expected Error instance');
      }
      assert.match(error.message, /Multiple Close By is unavailable/i);
      return true;
    },
  );

  const multiSuccess = await executeCloseByMultiple(
    { account_login: 9003, symbol: 'EURUSD', tickets: [101, 102] },
    {
      requestFn: async () =>
        new Response(
          JSON.stringify({
            status: 'closed',
            symbol: 'EURUSD',
            closed_count: 2,
            closed_pairs: 1,
            closed_tickets: [101, 102],
            total_profit: 12.25,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    },
  );
  assert.equal(multiSuccess.closed_pairs, 1);
  assert.equal(multiSuccess.total_profit, 12.25);

  // When /positions/close-by-multiple returns 404/501 and pairs are supplied, sequentially execute /positions/close-by
  const visitedEndpoints: string[] = [];
  const sequentialFallback = await executeCloseByMultiple(
    {
      account_login: 9003,
      symbol: 'EURUSD',
      tickets: [101, 102, 103, 104],
      pairs: [
        { ticket: 101, other_ticket: 102 },
        { ticket: 103, other_ticket: 104 },
      ],
    },
    {
      requestFn: async (endpoint, init) => {
        visitedEndpoints.push(endpoint);
        if (endpoint === '/positions/close-by-multiple') {
          return new Response(null, { status: 404 });
        }
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            status: 'closed',
            ticket: parsed.ticket,
            other_ticket: parsed.other_ticket,
            closed_tickets: [parsed.ticket, parsed.other_ticket],
            profit: 10,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.deepEqual(visitedEndpoints, [
    '/positions/close-by-multiple',
    '/positions/close-by',
    '/positions/close-by',
  ]);
  assert.equal(sequentialFallback.status, 'closed');
  assert.equal(sequentialFallback.closed_pairs, 2);
  assert.deepEqual(sequentialFallback.closed_tickets, [101, 102, 103, 104]);
  assert.equal(sequentialFallback.total_profit, 20);
});

test('executeCloseByMultiple sequential fallback plays close sound only once across multiple pairs', async () => {
  resetTradeSoundEngineForTests();
  const played: TradeSoundKind[] = [];
  const unreg = registerTradeSoundNativeHost({
    isReady: () => true,
    play: (kind) => played.push(kind),
  });

  try {
    const res = await executeCloseByMultiple(
      {
        account_login: 9003,
        symbol: 'EURUSD',
        tickets: [101, 102, 103, 104, 105, 106],
        pairs: [
          { ticket: 101, other_ticket: 102 },
          { ticket: 103, other_ticket: 104 },
          { ticket: 105, other_ticket: 106 },
        ],
      },
      {
        requestFn: async (endpoint, init) => {
          if (endpoint === '/positions/close-by-multiple') {
            return new Response(null, { status: 404 });
          }
          // Wait past CLOSE_BURST_COALESCE_MS (260 ms) between pairs to ensure batch suppression (not timing) enforces 1 sound.
          await new Promise<void>((resolve) => setTimeout(resolve, 300));
          const parsed = JSON.parse(String(init?.body ?? '{}'));
          return new Response(
            JSON.stringify({
              status: 'closed',
              ticket: parsed.ticket,
              other_ticket: parsed.other_ticket,
              closed_tickets: [parsed.ticket, parsed.other_ticket],
              profit: 5,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      },
    );

    assert.equal(res.closed_pairs, 3);
    assert.deepEqual(played, ['close']);
  } finally {
    unreg();
    resetTradeSoundEngineForTests();
  }
});
