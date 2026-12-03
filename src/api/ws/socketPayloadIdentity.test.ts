/**
 * ============================================================================
 * TEST FILE: socketPayloadIdentity.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the guard in the file with the same name (without ".test").
 *   The guard looks at one socket message and answers: "Does this message
 *   belong to our broker, our account and our current login session?"
 *   A message that clearly names another broker, account or session must be
 *   rejected (false). A message that names ours, or names none of them, must
 *   be accepted (true).
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "identity" is our side: broker id + account login + session epoch
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The guard under test.
import { payloadMatchesSocketIdentity } from './socketPayloadIdentity';

// Our side for the first two tests: broker-a, account 1001, session 7.
const identity = { brokerId: 'broker-a', accountLogin: '1001', sessionEpoch: 7 } as const;

// RULE: a message that names a different broker, account, session or
// account channel is rejected, wherever in the message that value sits.
test('socket payload identity rejects explicit cross-session values', () => {
  // Another broker on the outer message -> reject.
  assert.equal(payloadMatchesSocketIdentity({ broker_id: 'broker-b' }, identity), false);

  // Another account inside the data part -> reject.
  assert.equal(payloadMatchesSocketIdentity({ data: { login: '1002' } }, identity), false);

  // An older session inside the payload part -> reject.
  assert.equal(payloadMatchesSocketIdentity({ payload: { session_epoch: 6 } }, identity), false);

  // A positions channel of another account -> reject.
  assert.equal(payloadMatchesSocketIdentity({ channel: 'positions.1002' }, identity), false);
});

// RULE: a message that names our own values is accepted, even with other
// capital letters or with the login as a number. A message that names none
// of them (price and candle channels) is accepted too.
test('socket payload identity accepts matching or protocol-implicit identity', () => {
  // Everything matches (broker name in capitals, login as a number) -> accept.
  assert.equal(payloadMatchesSocketIdentity({
    broker_id: 'BROKER-A',
    account_login: 1001,
    session_epoch: 7,
    channel: 'metrics.1001',
  }, identity), true);

  // A candle channel ends with a symbol, not an account -> accept.
  assert.equal(payloadMatchesSocketIdentity({ channel: 'candles.XAUUSD.1m' }, identity), true);

  // A price tick channel with no identity fields -> accept.
  assert.equal(payloadMatchesSocketIdentity({ channel: 'ticks.XAUUSD', data: { bid: 1 } }, identity), true);
});

// RULE: in the newer (contract v3) trade messages the real row sits one level
// deeper (data inside data). The guard must check that inner row as well.
test('contract v3 nested trade frames are identity-checked at the row level', () => {
  // Two sessions with the same account number but different brokers.
  const trivanta = { brokerId: 'trivanta-markets', accountLogin: '200074', sessionEpoch: 3 } as const;
  const orrnn = { brokerId: 'Orrnn', accountLogin: '200074', sessionEpoch: 3 } as const;

  // A "position opened" message whose inner row names the broker trivanta-markets.
  const opened = {
    channel: 'positions.200074',
    data: {
      event_id: 'evt-1',
      type: 'position_opened',
      data: { ticket: 2002, account_login: 200074, broker_id: 'trivanta-markets', symbol: 'EURUSD' },
    },
  };

  // The right broker -> accept.
  assert.equal(payloadMatchesSocketIdentity(opened, trivanta), true);

  // The same message for the other broker -> reject.
  assert.equal(payloadMatchesSocketIdentity(opened, orrnn), false);

  // The inner row names another account (200075) -> reject.
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'positions.200074',
    data: { type: 'position_opened', data: { ticket: 2002, account_login: 200075 } },
  }, trivanta), false);

  // broker_id is compared ignoring case.
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'positions.200074',
    data: { type: 'position_opened', data: { ticket: 2002, broker_id: 'orrnn' } },
  }, orrnn), true);
});

// RULE: the newer account-number messages and the small control messages
// (subscribe answer, pong) are checked against the session in the same way.
test('contract v3 metrics and control frames match the captured session', () => {
  // Our side for this test: broker Orrnn, account 200074, session 1.
  const identity = { brokerId: 'Orrnn', accountLogin: '200074', sessionEpoch: 1 } as const;

  // Account numbers for our own account -> accept.
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'metrics.200074',
    data: {
      type: 'metrics_update',
      publication_token: 'pub',
      data: { login: 200074, balance: 10000, used_margin: 11.37 },
    },
  }, identity), true);

  // Account numbers whose inner row names another account (999) -> reject.
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'metrics.200074',
    data: { type: 'metrics_update', data: { login: 999 } },
  }, identity), false);

  // A subscribe answer for our account's channel -> accept.
  assert.equal(payloadMatchesSocketIdentity({ type: 'subscribed', channel: 'positions.200074' }, identity), true);

  // A subscribe answer for another account's channel -> reject.
  assert.equal(payloadMatchesSocketIdentity({ type: 'subscribed', channel: 'positions.1' }, identity), false);

  // A pong (the answer to a ping) has no identity fields -> accept.
  assert.equal(payloadMatchesSocketIdentity({
    request_id: null, action: 'pong', success: true, data: { time: 1790241500123 },
  }, identity), true);

  // position_update arrays are not records and do not break the check.
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'positions.200074',
    data: { type: 'position_update', data: [{ ticket: 1 }] },
  }, identity), true);

  // state.<login> channels are account-scoped like positions/metrics/orders.
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'state.200074',
    data: { type: 'state_changed', data: { entities: ['positions'] } },
  }, identity), true);
  assert.equal(payloadMatchesSocketIdentity({
    channel: 'state.999999',
    data: { type: 'state_changed', data: { entities: ['positions'] } },
  }, identity), false);
});
