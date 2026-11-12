// =================================================================================================
// TEST FILE: executionEvidence.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests executionEvidence.ts. Each test gives a fake server answer to the function and checks
// that the function says "confirmed" only when the answer really proves that the trade happened.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/executionEvidence.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';
// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// The function that is being tested.
import { resolveBrokerExecutionEvidence } from './executionEvidence';

// TEST 1: an answer with a position ticket AND a price is confirmed.
test('confirms a market execution only with both broker ticket and fill price', () => {
  // deepEqual compares two whole objects, field by field.
  assert.deepEqual(
    resolveBrokerExecutionEvidence({ position_ticket: 81001, price: 1.08421 }),
    { ticket: 81001, executionPrice: 1.08421, confirmed: true },
  );
});

// TEST 2: "price" is used before "price_open", and the order ticket is never used as the position
// ticket.
test('prefers canonical fill price and never treats order_ticket as a position identity', () => {
  // Case A: both tickets and both prices are given. The result must use position ticket 81001 and
  // price 1.08421.
  assert.deepEqual(
    resolveBrokerExecutionEvidence({
      order_ticket: 71001,
      position_ticket: 81001,
      price: 1.08421,
      price_open: 9.99999,
    }),
    { ticket: 81001, executionPrice: 1.08421, confirmed: true },
  );
  // Case B: only the order ticket is given. There is no position ticket, so the result is NOT
  // confirmed.
  assert.deepEqual(
    resolveBrokerExecutionEvidence({ order_ticket: 71001, price: 1.08421 }),
    { executionPrice: 1.08421, confirmed: false },
  );
});

// TEST 3: answers that miss something stay unconfirmed.
test('keeps accepted responses without complete execution evidence unconfirmed', () => {
  // Only the status "accepted": nothing to confirm.
  assert.deepEqual(resolveBrokerExecutionEvidence({ status: 'accepted' }), { confirmed: false });
  // A ticket but no price: not confirmed.
  assert.deepEqual(
    resolveBrokerExecutionEvidence({ ticket: 81002 }),
    { ticket: 81002, confirmed: false },
  );
  // A price but no ticket: not confirmed.
  assert.deepEqual(
    resolveBrokerExecutionEvidence({ price: 1.08422 }),
    { executionPrice: 1.08422, confirmed: false },
  );
});

// TEST 4: a rejected answer is never confirmed, even when it has a ticket and a price.
test('never confirms an explicitly rejected response', () => {
  assert.deepEqual(
    resolveBrokerExecutionEvidence({ status: 'rejected', ticket: 81003, price: 1.08423 }),
    { ticket: 81003, executionPrice: 1.08423, confirmed: false },
  );
});

// TEST 5: two small checks.
test('accepted pending receipts cannot promote a requested price to a confirmed execution', () => {
  // The status "accepted" is never confirmed, even with a ticket and a price.
  assert.equal(resolveBrokerExecutionEvidence({status:'accepted',ticket:'81003',price:1.08423}).confirmed,false);
  // A very long ticket given as text is kept exactly as text, so no digit is lost.
  assert.equal(resolveBrokerExecutionEvidence({status:'filled',ticket:'90071992547409931234',price:1.08423}).ticket,'90071992547409931234');
});
