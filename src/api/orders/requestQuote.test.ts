import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampRequestQuoteTimeoutMs,
  confirmRequestQuote,
  requestQuote,
  REQUEST_QUOTE_MAX_TIMEOUT_MS,
  REQUEST_QUOTE_MIN_TIMEOUT_MS,
  RequestQuoteApiError,
} from './requestQuote';
import { TradingApiError, getTradingErrorCode } from '../tradingErrors';

test('clampRequestQuoteTimeoutMs validates positive integers and clamps to gateway bounds', () => {
  assert.equal(clampRequestQuoteTimeoutMs(1), REQUEST_QUOTE_MIN_TIMEOUT_MS);
  assert.equal(clampRequestQuoteTimeoutMs(5000), 5000);
  assert.equal(clampRequestQuoteTimeoutMs(999_999), REQUEST_QUOTE_MAX_TIMEOUT_MS);

  assert.throws(() => clampRequestQuoteTimeoutMs(0), /positive integer/i);
  assert.throws(() => clampRequestQuoteTimeoutMs(-100), /positive integer/i);
  assert.throws(() => clampRequestQuoteTimeoutMs(12.5), /positive integer/i);
  assert.throws(() => clampRequestQuoteTimeoutMs(Number.NaN), /positive integer/i);
});

test('requestQuote enforces strict client-side validation before sending network requests', async () => {
  let called = false;
  const neverCalled = async () => {
    called = true;
    return new Response('{}', { status: 200 });
  };

  await assert.rejects(
    () => requestQuote({ symbol: '   ', side: 'buy', volume: 0.1 }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'hold', volume: 0.1 }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'buy', volume: 0 }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'buy', volume: Number.POSITIVE_INFINITY }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'buy', volume: 0.1, re_timeout_ms: 0 }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'buy', volume: 0.1, execution_policy: 'BAD' }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'UNSUPPORTED_EXECUTION_POLICY',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'buy', volume: 0.1, client_order_id: 'stopout-123456' }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_CLIENT_ORDER_ID',
  );
  await assert.rejects(
    () => requestQuote({ symbol: 'EURUSD', side: 'buy', volume: 0.1, account_login: -1 }, { requestFn: neverCalled }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );
  assert.equal(called, false);
});

test('requestQuote sends synced Idempotency-Key + client_order_id, clamps re_timeout_ms, and parses response', async () => {
  const result = await requestQuote(
    {
      account_login: 9003,
      symbol: ' EURUSD ',
      side: 'BUY',
      volume: 0.25,
      sl: 1.08,
      tp: 1.12,
      execution_policy: 'ioc',
      re_timeout_ms: 5,
      auto_quote: true,
      client_order_id: 'rq-client-123456',
    },
    {
      requestFn: async (endpoint, init) => {
        assert.equal(endpoint, '/orders/request-quote');
        assert.equal(init?.method, 'POST');
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers['Idempotency-Key'], 'rq-client-123456');
        const body = JSON.parse(String(init?.body ?? '{}'));
        assert.equal(body.client_order_id, 'rq-client-123456');
        assert.equal(body.symbol, 'EURUSD');
        assert.equal(body.side, 'buy');
        assert.equal(body.volume, 0.25);
        assert.equal(body.execution_policy, 'IOC');
        assert.equal(body.re_timeout_ms, REQUEST_QUOTE_MIN_TIMEOUT_MS);
        assert.equal(body.auto_quote, true);

        return new Response(
          JSON.stringify({
            request_id: 'rq-abc123',
            account_login: 9003,
            symbol: 'EURUSD',
            side: 'buy',
            volume: 0.25,
            state: 'TA_PRICE',
            bid: 1.095,
            ask: 1.0952,
            price: 1.0952,
            re_timeout_ms: 10,
            created_at_ms: 1763860000000,
            expires_at_ms: 1763860000010,
            client_order_id: 'rq-client-123456',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );

  assert.equal(result.request_id, 'rq-abc123');
  assert.equal(result.state, 'TA_PRICE');
  assert.equal(result.price, 1.0952);
});

test('confirmRequestQuote validates request_id, URL-encodes path, syncs Idempotency-Key, and parses errors', async () => {
  await assert.rejects(
    () => confirmRequestQuote({ request_id: '   ' }),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'INVALID_INPUT',
  );

  const confirmed = await confirmRequestQuote(
    {
      request_id: 'rq/special?id=1',
      account_login: 9003,
      client_order_id: 'rq-confirm-123456',
    },
    {
      requestFn: async (endpoint, init) => {
        assert.equal(endpoint, '/orders/request-quote/rq%2Fspecial%3Fid%3D1/confirm');
        assert.equal(init?.method, 'POST');
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers['Idempotency-Key'], 'rq-confirm-123456');
        const body = JSON.parse(String(init?.body ?? '{}'));
        assert.equal(body.request_id, 'rq/special?id=1');
        assert.equal(body.client_order_id, 'rq-confirm-123456');
        assert.equal(body.account_login, 9003);

        return new Response(
          JSON.stringify({
            status: 'EXECUTED',
            confirmed_state: 'TA_CONFIRM',
            request_id: 'rq/special?id=1',
            account_login: 9003,
            symbol: 'EURUSD',
            side: 'buy',
            volume: 0.25,
            fill_price: 1.0952,
            order_ticket: 101,
            position_ticket: 202,
            deal_ticket: 303,
            client_order_id: 'rq-confirm-123456',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );

  assert.equal(confirmed.status, 'EXECUTED');
  assert.equal(confirmed.confirmed_state, 'TA_CONFIRM');
  assert.equal(confirmed.position_ticket, 202);

  await assert.rejects(
    () =>
      confirmRequestQuote(
        { request_id: 'rq-expired' },
        {
          requestFn: async () =>
            new Response(
              JSON.stringify({
                error: 'QUOTE_EXPIRED',
                message: 'Quote request expired after re_timeout_ms',
              }),
              { status: 408, headers: { 'Content-Type': 'application/json' } },
            ),
        },
      ),
    (err: unknown) =>
      err instanceof RequestQuoteApiError &&
      err instanceof TradingApiError &&
      err.status === 408 &&
      err.code === 'QUOTE_EXPIRED' &&
      getTradingErrorCode(err) === 'QUOTE_EXPIRED' &&
      /re_timeout_ms/.test(err.message),
  );
});
