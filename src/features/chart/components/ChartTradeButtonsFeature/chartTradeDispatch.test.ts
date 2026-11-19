// =============================================================================
// FILE: chartTradeDispatch.test.ts
//
// Tests the helper that sends a trade at once when the user taps Buy or Sell on the chart. Every
// tap starts its own request to the broker right away, with no queue and no limit, and only then
// shows a "loading" receipt (the small bar that reports the trade result).
//
// How it checks: it runs the real helper with fake send and receipt functions that record what
// happens, and checks the order and the results.
//
// Rules protected:
// 1. Many fast taps all start at once, and each result only updates its own receipt.
// 2. A broken receipt display can never stop the trade from being sent.
// 3. The request starts before the loading receipt is shown.
// 4. A request that is refused at once never gets a loading receipt.
// 5. A request that throws an error leaves no endless loading receipt.
// =============================================================================

// Test tools and the dispatch helper under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchChartTradeImmediately } from './chartTradeDispatch.ts';

// A sample trade: a number id and a side (buy or sell).
type Submission = Readonly<{
  id: number;
  side: 'buy' | 'sell';
}>;

// A recorded request, with functions the test calls later to make it succeed or fail.
type CapturedRequest = Readonly<{
  trade: Submission;
  succeed: (ticket: string) => void;
  fail: (message: string) => void;
}>;

// Rule: 50 fast taps start 50 requests at once without waiting for earlier answers, each shows a
// loading receipt in tap order, and answers that arrive in any order settle only their own trade.
test('50 rapid chart trades dispatch before any earlier request settles', () => {
  // Records: ids that got a loading receipt, the final result per id, and all started requests.
  const pendingIds: number[] = [];
  const terminalById = new Map<number, Readonly<{ status: 'done' | 'failed'; detail: string }>>();
  const requests: CapturedRequest[] = [];

  // Tap 50 times, buy and sell in turn. Each request is only recorded, not answered yet.
  for (let id = 1; id <= 50; id += 1) {
    const trade: Submission = { id, side: id % 2 === 0 ? 'sell' : 'buy' };
    dispatchChartTradeImmediately({
      trade,
      emitPending: (acceptedTrade) => pendingIds.push(acceptedTrade.id),
      dispatch: (acceptedTrade) => {
        requests.push({
          trade: acceptedTrade,
          succeed: (ticket) => terminalById.set(acceptedTrade.id, { status: 'done', detail: ticket }),
          fail: (message) => terminalById.set(acceptedTrade.id, { status: 'failed', detail: message }),
        });
      },
    });
  }

  // All 50 started, all 50 show loading in order, all ids differ, and nothing is finished yet.
  assert.equal(requests.length, 50, 'all 50 requests must start without waiting for request 1');
  assert.deepEqual(pendingIds, Array.from({ length: 50 }, (_, index) => index + 1));
  assert.equal(new Set(requests.map((request) => request.trade.id)).size, 50);
  assert.equal(terminalById.size, 0, 'no mocked request has settled yet');

  // Answer three requests out of order: the last one, the eighth (refused) and the first.
  requests[49].succeed('ticket-50');
  requests[7].fail('rejected-8');
  requests[0].succeed('ticket-1');

  // Each answer is stored under its own trade only.
  assert.deepEqual(terminalById.get(50), { status: 'done', detail: 'ticket-50' });
  assert.deepEqual(terminalById.get(8), { status: 'failed', detail: 'rejected-8' });
  assert.deepEqual(terminalById.get(1), { status: 'done', detail: 'ticket-1' });
  assert.equal(terminalById.size, 3, 'out-of-order results must settle only their own receipt');

  // Answer all others: even ids fail, odd ids succeed. In the end every trade has one result.
  for (const request of requests) {
    if (terminalById.has(request.trade.id)) continue;
    if (request.trade.id % 2 === 0) request.fail(`rejected-${request.trade.id}`);
    else request.succeed(`ticket-${request.trade.id}`);
  }

  assert.equal(terminalById.size, 50);
  assert.equal(new Set(terminalById.keys()).size, 50);
});

// Rule: if showing the loading receipt throws an error, the helper hides the error and the trade
// is still sent once. The trade matters more than its receipt.
test('a receipt presentation error cannot block broker dispatch', () => {
  let dispatchCalls = 0;

  assert.doesNotThrow(() => {
    dispatchChartTradeImmediately({
      trade: { id: 1, side: 'buy' as const },
      emitPending: () => {
        throw new Error('receipt host unavailable');
      },
      dispatch: () => {
        dispatchCalls += 1;
      },
    });
  });

  assert.equal(dispatchCalls, 1);
});

// Rule: the request (POST) starts first and the loading receipt comes after, in the same call.
// This saves time between the tap and the broker.
test('the order request starts before receipt rendering and without a scheduling step', () => {
  const events: string[] = [];
  dispatchChartTradeImmediately({
    trade: { id: 1, side: 'buy' as const },
    dispatch: () => { events.push('POST'); },
    emitPending: () => { events.push('loading'); },
  });

  assert.deepEqual(events, ['POST', 'loading']);
});

// Rule: when the send function reports that the request is already finished (refused at once), no
// loading receipt is shown, so the refusal stays on screen.
test('a synchronous rejection is never overwritten by a pending receipt', () => {
  const events: string[] = [];
  dispatchChartTradeImmediately({
    trade: { id: 1, side: 'sell' as const },
    dispatch: () => { events.push('rejected'); return false; },
    emitPending: () => { events.push('loading'); },
  });

  assert.deepEqual(events, ['rejected']);
});

// Rule: if sending throws an error, the error goes up to the caller and no loading receipt is
// shown, so the user never sees a spinner that never stops.
test('a thrown request failure does not leave an endless loading receipt', () => {
  let pending = false;
  assert.throws(() => dispatchChartTradeImmediately({
    trade: { id: 1, side: 'buy' as const },
    dispatch: () => { throw new Error('request failed'); },
    emitPending: () => { pending = true; },
  }), /request failed/);

  assert.equal(pending, false);
});
