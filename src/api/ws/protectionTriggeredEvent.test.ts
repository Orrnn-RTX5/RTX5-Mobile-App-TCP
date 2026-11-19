/**
 * ============================================================================
 * TEST FILE: protectionTriggeredEvent.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the helper that decides if a socket message reports a stop loss
 *   (SL) or take profit (TP) hit (the file with the same name, without
 *   ".test"). It checks both ways the server reports a hit:
 *     - the old way: an event named sl triggered or tp triggered,
 *     - the new way (contract v3): a closed event with the close reason sl or tp.
 *   It also checks that broken messages, bad tickets and other close reasons
 *   give null, which means "not a hit, do nothing".
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.ok(x)" means: x must be present (not null)
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - the fingerprint is the text "hit name : ticket : event value" that lets
 *     the app skip a second copy of the same event.
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The helper under test.
import { normalizeProtectionTriggeredEvent } from './protectionTriggeredEvent.ts';

// RULE: an old-style SL hit message gives the exact ticket, the real close price
// and the server's reason. With no event id, the close time goes into the fingerprint.
test('SL terminal envelope exposes the exact ticket, actual close, and backend reason', () => {
  // An old-style stop loss hit for ticket 900123.
  const normalized = normalizeProtectionTriggeredEvent({
    type: 'sl_triggered',
    data: {
      ticket: 900123,
      symbol: 'EURUSD',
      side: 'buy',
      volume: '0.10',
      price_open: '1.09000',
      price_close: '1.08250',
      profit: '-75.00',
      reason: 'stop_loss',
      time_close: 1_784_800_001,
    },
  });

  // It is a stop loss hit for that ticket.
  assert.ok(normalized);
  assert.equal(normalized.eventName, 'sl.triggered');
  assert.equal(normalized.ticket, 900123);

  // The clean row has the ticket, the position ticket and the hit name as status.
  assert.equal(normalized.row.ticket, 900123);
  assert.equal(normalized.row.position_ticket, 900123);
  assert.equal(normalized.row.status, 'sl.triggered');

  // The journal data has the real close price and the server's reason text.
  assert.equal(normalized.journalPayload.price_close, '1.08250');
  assert.equal(normalized.journalPayload.reason, 'stop_loss');

  // The fingerprint uses the close time.
  assert.equal(
    normalized.eventFingerprint,
    'sl.triggered:900123:1784800001',
  );
});

// RULE: a TP hit is found from the event name that the caller passes in, even
// when the message itself has no name. The other close price field is read too.
test('TP terminal envelope accepts an inherited normalized event name', () => {
  // A message without a name; the caller says it is a take profit hit.
  const normalized = normalizeProtectionTriggeredEvent(
    {
      data: {
        ticket: 900124,
        close_price: 1.095,
        reason: 'take_profit',
      },
    },
    'tp.triggered',
  );

  // It is a take profit hit, and the close price came from the other field name.
  assert.ok(normalized);
  assert.equal(normalized.eventName, 'tp.triggered');
  assert.equal(normalized.ticket, 900124);
  assert.equal(normalized.journalPayload.price_close, 1.095);
});

// RULE: unknown messages and bad tickets are harmless: they all give null.
test('unknown, aliased, or non-safe-integer tickets remain harmless', () => {
  // Every value in this list must give null.
  for (const value of [
    // not a plain object,
    null,
    [],

    // not a hit event,
    { type: 'position_updated', data: { ticket: 1 } },

    // no ticket at all,
    { type: 'sl_triggered', data: {} },

    // the number is only in another id field (position ticket, order ticket),
    { type: 'sl_triggered', data: { position_ticket: 900124 } },
    { type: 'sl_triggered', data: { order_ticket: 900124 } },

    // the ticket is outside the details object,
    { type: 'sl_triggered', ticket: 900124, data: { symbol: 'EURUSD' } },

    // the ticket is not a number (empty text, object, text with digits),
    { type: 'tp_triggered', data: { ticket: '' } },
    { type: 'tp_triggered', data: { ticket: {} } },
    { type: 'tp_triggered', data: { ticket: '900124' } },

    // the ticket is zero, negative, not whole, or too big to store exactly.
    { type: 'tp_triggered', data: { ticket: 0 } },
    { type: 'tp_triggered', data: { ticket: -1 } },
    { type: 'tp_triggered', data: { ticket: 1.5 } },
    { type: 'tp_triggered', data: { ticket: Number.MAX_SAFE_INTEGER + 1 } },
  ]) {
    assert.equal(normalizeProtectionTriggeredEvent(value), null);
  }
});

// RULE: in contract v3 a closed event with the close reason sl or tp is a hit.
// The fingerprint uses the event id, or the deal ticket when there is no event id.
test('contract v3: position_closed with close_reason sl/tp is an SL/TP hit', () => {
  // A new-style closed event with the stop loss reason.
  const envelope = {
    event_id: 'evt-77',
    client_order_id: null,
    type: 'position_closed',
    data: {
      ticket: 2002,
      account_login: 200074,
      broker_id: 'trivanta-markets',
      symbol: 'EURUSD',
      close_reason: 'sl',
      price_close: 1.13,
      profit: -7.45,
      swap: 0,
      deal_ticket: '5005',
      closed_at: 1790241600,
    },
  };

  // The caller passes the closed event name: it is a stop loss hit.
  const sl = normalizeProtectionTriggeredEvent(envelope, 'position.closed');
  assert.ok(sl);
  assert.equal(sl.eventName, 'sl.triggered');
  assert.equal(sl.ticket, 2002);

  // The journal data: close price, reason, close reason and account.
  assert.equal(sl.journalPayload.price_close, 1.13);
  assert.equal(sl.journalPayload.reason, 'sl');
  assert.equal(sl.journalPayload.close_reason, 'sl');
  assert.equal(sl.journalPayload.account_login, 200074);

  // The fingerprint uses the event id.
  assert.equal(sl.eventFingerprint, 'sl.triggered:2002:evt-77');

  // Without an inherited name the envelope type is read directly.
  // Here the reason is the take profit and the event id is removed.
  const tp = normalizeProtectionTriggeredEvent({
    ...envelope,
    event_id: undefined,
    data: { ...envelope.data, close_reason: 'tp' },
  });

  // A take profit hit, and the fingerprint now uses the deal ticket.
  assert.ok(tp);
  assert.equal(tp.eventName, 'tp.triggered');
  assert.equal(tp.eventFingerprint, 'tp.triggered:2002:5005');
});

// RULE: other close reasons, a missing reason, and events that are not a close
// are never SL or TP hits.
test('contract v3: other close reasons and plain closes are not SL/TP hits', () => {
  // A closed event with any other reason (or none) gives null.
  for (const closeReason of ['stop_out', 'netting_close', 'netting_reverse', 'manual', undefined]) {
    assert.equal(
      normalizeProtectionTriggeredEvent(
        { type: 'position_closed', data: { ticket: 2002, close_reason: closeReason } },
        'position.closed',
      ),
      null,
    );
  }

  // A modified event gives null, even when its data has the stop loss reason.
  assert.equal(
    normalizeProtectionTriggeredEvent(
      { type: 'position_modified', data: { ticket: 2002, close_reason: 'sl' } },
      'position.modified',
    ),
    null,
  );
});
