// =============================================================================
// FILE: src/api/positions/closeSubmission.test.ts
//
// WHAT THIS FILE TESTS (in simple words):
//   The bounded `503 NO_FRESH_QUOTE` retry in executeClosePositionRequest:
//   transient no-fresh-quote failures resend with 600 ms / 1200 ms backoff
//   reusing the exact same descriptor/client_order_id (zero double-close
//   risk), while every other failure throws immediately without resending.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildClosePositionRequestDescriptor,
  buildFullClosePositionRequestPayload,
} from './closePayload';
import { executeClosePositionRequest, type CloseTransportResponse } from './closeSubmission';

const FIXED_ID = 'close-2002-6f1c2c1e-6c2a-4c4f-9f3e-2b8f1d9a0c11';

const CLOSE_200_BODY = {
  client_order_id: FIXED_ID,
  ticket: 2002,
  status: 'closed',
  order_ticket: '1003',
  deal_ticket: '5005',
  state_version: '4',
};

const NO_FRESH_QUOTE_BODY = { error: 'NO_FRESH_QUOTE', message: 'No fresh quote yet' };

function makeHarness(responses: CloseTransportResponse[]) {
  const sentClientOrderIds: string[] = [];
  const sleeps: number[] = [];
  let sendIndex = 0;
  return {
    sentClientOrderIds,
    sleeps,
    deps: {
      send: async (descriptor: { clientOrderId: string }) => {
        sentClientOrderIds.push(descriptor.clientOrderId);
        const response = responses[Math.min(sendIndex, responses.length - 1)] as CloseTransportResponse;
        sendIndex += 1;
        return response;
      },
      sleep: async (ms: number) => { sleeps.push(ms); },
      pollCommand: async () => ({ kind: 'pending' as const }),
      readOpenTickets: async () => ['2002'],
    },
  };
}

function descriptor() {
  return buildClosePositionRequestDescriptor(2002, buildFullClosePositionRequestPayload(), FIXED_ID);
}

test('503 NO_FRESH_QUOTE retries with 600/1200ms backoff and the same client_order_id', async () => {
  const harness = makeHarness([
    { status: 503, body: NO_FRESH_QUOTE_BODY },
    { status: 503, body: NO_FRESH_QUOTE_BODY },
    { status: 200, body: CLOSE_200_BODY },
  ]);

  const result = await executeClosePositionRequest(descriptor(), harness.deps);

  assert.equal(result.status, 'closed');
  assert.deepEqual(harness.sleeps, [600, 1200]);
  assert.deepEqual(harness.sentClientOrderIds, [FIXED_ID, FIXED_ID, FIXED_ID]);
});

test('persistent 503 NO_FRESH_QUOTE throws NO_FRESH_QUOTE after 3 sends', async () => {
  const harness = makeHarness([{ status: 503, body: NO_FRESH_QUOTE_BODY }]);

  await assert.rejects(
    executeClosePositionRequest(descriptor(), harness.deps),
    (error: unknown) => (error as { data?: { error?: string } }).data?.error === 'NO_FRESH_QUOTE',
  );

  assert.equal(harness.sentClientOrderIds.length, 3);
  assert.deepEqual(harness.sleeps, [600, 1200]);
  assert.ok(harness.sentClientOrderIds.every((id) => id === FIXED_ID));
});

test('other 503 codes are never retried', async () => {
  const harness = makeHarness([
    { status: 503, body: { error: 'ENGINE_CLOSE_UNAVAILABLE', message: 'engine unavailable' } },
  ]);

  await assert.rejects(
    executeClosePositionRequest(descriptor(), harness.deps),
    (error: unknown) => (error as { data?: { error?: string } }).data?.error === 'ENGINE_CLOSE_UNAVAILABLE',
  );

  assert.equal(harness.sentClientOrderIds.length, 1);
  assert.deepEqual(harness.sleeps, []);
});
