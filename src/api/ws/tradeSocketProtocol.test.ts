/**
 * ============================================================================
 * TEST FILE: tradeSocketProtocol.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the message rules of the trade WebSocket (the file with the same
 *   name, without ".test"):
 *     - which subscribe messages are sent (positions, metrics, orders; never
 *       the deals channel),
 *     - how one incoming message is read: pong, ack, error, or an event, in
 *       the newer nested shape and in the older flat shapes,
 *     - which group each position event belongs to, and which events change
 *       the history or the account,
 *     - how the close reason of a closed position is read,
 *     - that account numbers (metrics) are read through the shared helper,
 *     - when the socket must be closed and opened again after a token refresh.
 *   The last test uses the real active session store of the app.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.ok(x)" means: x must be true
 *   - a line that stops the test when the frame is not an event is there for
 *     TypeScript: after it, TypeScript knows the frame has the event fields.
 *     The check just before it already fails the test in that case.
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The helpers under test.
import {
  buildTradeSocketSubscriptionMessages,
  classifyPositionEvent,
  isAccountChangingPositionEvent,
  isEntryOnlyPositionEvent,
  isHistoryChangingPositionEvent,
  isMetricsEventName,
  parseTradeSocketFrame,
  readPositionCloseReason,
  shouldCycleTradeSocketForSessionEvent,
} from './tradeSocketProtocol.ts';

// The shared helper that reads account numbers from a metrics message.
import { extractLiveAccountMetrics } from './accountSocket.helpers.ts';

// RULE: one subscribe message for each channel kind (positions, metrics, orders, drawings),
// never a deals channel, and no messages at all without a login.
test('trade socket subscribes to positions, metrics, pending orders, and drawings, one channel per message', () => {
  // A number login gives four messages, in this order.
  assert.deepEqual(buildTradeSocketSubscriptionMessages(200074), [
    { action: 'subscribe', channel: 'positions.200074' },
    { action: 'subscribe', channel: 'metrics.200074' },
    { action: 'subscribe', channel: 'orders.200074' },
    { action: 'subscribe', channel: 'drawings.200074' },
  ]);

  // A text login: no message is for the deals channel.
  assert.equal(
    buildTradeSocketSubscriptionMessages('200074').some((message) => message.channel.startsWith('deals.')),
    false,
  );

  // A blank login: no messages.
  assert.deepEqual(buildTradeSocketSubscriptionMessages('  '), []);
});

// RULE: control messages are read as their kinds (pong, ack, error), and values
// that are not plain objects are unknown.
test('control frames: pong, subscribed ack, and channel error', () => {
  // The answer to our ping.
  assert.deepEqual(
    parseTradeSocketFrame({ request_id: null, action: 'pong', success: true, data: { time: 1790241500123 } }),
    { kind: 'pong' },
  );

  // The confirmation of a subscription, with its channel.
  assert.deepEqual(
    parseTradeSocketFrame({ type: 'subscribed', channel: 'positions.200074' }),
    { kind: 'ack', channel: 'positions.200074' },
  );

  // An error about a channel, with its message.
  assert.deepEqual(
    parseTradeSocketFrame({ type: 'error', channel: 'deals.200074', message: 'unknown channel' }),
    { kind: 'error', channel: 'deals.200074', message: 'unknown channel' },
  );

  // Null and a list cannot be read.
  assert.deepEqual(parseTradeSocketFrame(null), { kind: 'unknown' });
  assert.deepEqual(parseTradeSocketFrame([1, 2]), { kind: 'unknown' });
});

// RULE: in the newer nested shape the event name comes from the inner type
// field, and the row comes from the inner data field.
test('nested position envelope reads the event from data.type and the row from data.data', () => {
  // A position opened message in the nested shape.
  const frame = parseTradeSocketFrame({
    channel: 'positions.200074',
    data: {
      event_id: 'evt-1',
      client_order_id: 'order-6f1c2c1e',
      type: 'position_opened',
      data: {
        ticket: 2002,
        account_login: 200074,
        broker_id: 'trivanta-markets',
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.01,
        price_open: 1.13745,
        price_sl: 1.13,
        price_tp: null,
        state_version: '1',
      },
    },
  });

  // It is an event (the next line stops here otherwise, for TypeScript).
  assert.equal(frame.kind, 'event');
  if (frame.kind !== 'event') return;

  // Channel, cleaned event name, shape, event id and client order id.
  assert.equal(frame.channel, 'positions.200074');
  assert.equal(frame.eventName, 'position.opened');
  assert.equal(frame.nested, true);
  assert.equal(frame.eventId, 'evt-1');
  assert.equal(frame.clientOrderId, 'order-6f1c2c1e');

  // The data is the inner row, and the event is in the "store the row" group.
  assert.equal((frame.payload as Record<string, unknown>).ticket, 2002);
  assert.equal(classifyPositionEvent(frame.eventName), 'upsert');
});

// RULE: the position update event carries a list of rows and is in the batch group.
test('position_update carries an array payload and classifies as a batch', () => {
  // Price and profit updates for two positions.
  const frame = parseTradeSocketFrame({
    channel: 'positions.200074',
    data: {
      type: 'position_update',
      data: [
        { ticket: 2002, price_current: 1.1376, profit: 0.15 },
        { ticket: 2003, price_current: 83385.56, profit: -1.2 },
      ],
    },
  });

  // It is an event (the next line stops here otherwise, for TypeScript).
  assert.equal(frame.kind, 'event');
  if (frame.kind !== 'event') return;

  // The name, the list of two rows, and the batch group.
  assert.equal(frame.eventName, 'position.update');
  assert.ok(Array.isArray(frame.payload));
  assert.equal((frame.payload as unknown[]).length, 2);
  assert.equal(classifyPositionEvent(frame.eventName), 'batch');
});

// RULE: every position event of contract v3 lands in the right group, and only
// the right events count as history or account changes.
test('every contract position event maps onto the existing hint/refresh logic', () => {
  // The group of each event name. Unknown names give the unknown group.
  assert.equal(classifyPositionEvent('position_opened'), 'upsert');
  assert.equal(classifyPositionEvent('position_increased'), 'upsert');
  assert.equal(classifyPositionEvent('position_decreased'), 'upsert');
  assert.equal(classifyPositionEvent('position_reversed'), 'upsert');
  assert.equal(classifyPositionEvent('position_modified'), 'upsert');
  assert.equal(classifyPositionEvent('swap_applied'), 'upsert');
  assert.equal(classifyPositionEvent('position_partial_close'), 'partial_close');
  assert.equal(classifyPositionEvent('position_closed'), 'closed');
  assert.equal(classifyPositionEvent('position_update'), 'batch');
  assert.equal(classifyPositionEvent('margin_call'), 'account');
  assert.equal(classifyPositionEvent('something_else'), 'unknown');

  // Closes change the history. A stop loss / take profit change and a price
  // update do not.
  assert.equal(isHistoryChangingPositionEvent('position_closed'), true);
  assert.equal(isHistoryChangingPositionEvent('position_partial_close'), true);
  assert.equal(isHistoryChangingPositionEvent('position_modified'), false);
  assert.equal(isHistoryChangingPositionEvent('position_update'), false);

  // A margin call and a swap change the account. A price update does not.
  assert.equal(isAccountChangingPositionEvent('margin_call'), true);
  assert.equal(isAccountChangingPositionEvent('swap_applied'), true);
  assert.equal(isAccountChangingPositionEvent('position_update'), false);
});

// RULE: only an open or an increase is "entry only" (adds volume). Every event
// that can close volume, and every other event, is not.
test('only an open or an increase is entry-only; anything that can close volume is not', () => {
  // Entry-only events still change deal history, but never the closed positions.
  // Any spelling of the name works.
  for (const eventName of ['position_opened', 'position.opened', 'Position-Opened', 'position_increased']) {
    assert.equal(isEntryOnlyPositionEvent(eventName), true, eventName);
    assert.equal(isHistoryChangingPositionEvent(eventName), true, eventName);
  }

  // None of these is entry only, not even an empty name.
  for (const eventName of [
    'position_closed',
    'position_partial_close',
    'position_decreased',
    'position_reversed',
    'position_modified',
    'position_update',
    'swap_applied',
    'margin_call',
    'sl_triggered',
    'order_filled',
    'deal_added',
    '',
  ]) {
    assert.equal(isEntryOnlyPositionEvent(eventName), false, eventName);
  }
});

// RULE: a stop loss or take profit hit arrives as a normal closed event with a
// close reason. The reason is read in any letter case; unknown reasons give null.
test('SL/TP hits are position_closed events with close_reason', () => {
  // A closed event whose close reason is the stop loss.
  const frame = parseTradeSocketFrame({
    channel: 'positions.200074',
    data: {
      event_id: 'evt-9',
      type: 'position_closed',
      data: {
        ticket: 2002,
        account_login: 200074,
        symbol: 'EURUSD',
        close_reason: 'sl',
        price_close: 1.13,
        profit: -7.45,
        swap: 0,
        deal_ticket: '5005',
        closed_at: 1790241600,
      },
    },
  });

  // It is an event (the next line stops here otherwise, for TypeScript).
  assert.equal(frame.kind, 'event');
  if (frame.kind !== 'event') return;

  // It is in the closed group, and the reason is the stop loss.
  assert.equal(classifyPositionEvent(frame.eventName), 'closed');
  assert.equal(readPositionCloseReason(frame.payload), 'sl');

  // Each known reason is read (upper case too).
  assert.equal(readPositionCloseReason({ close_reason: 'TP' }), 'tp');
  assert.equal(readPositionCloseReason({ close_reason: 'stop_out' }), 'stop_out');
  assert.equal(readPositionCloseReason({ close_reason: 'netting_close' }), 'netting_close');
  assert.equal(readPositionCloseReason({ close_reason: 'netting_reverse' }), 'netting_reverse');

  // An unknown reason, or no reason, gives null.
  assert.equal(readPositionCloseReason({ close_reason: 'manual' }), null);
  assert.equal(readPositionCloseReason({}), null);
});

// RULE: a metrics event is recognised, and the shared helper turns the server's
// new field names into the names the app uses.
test('metrics_update frames expose the new keys through the shared normalizer', () => {
  // A metrics update with all account numbers.
  const frame = parseTradeSocketFrame({
    channel: 'metrics.200074',
    data: {
      type: 'metrics_update',
      publication_token: 'pub-1',
      data: {
        login: 200074,
        balance: 10000,
        credit: 0,
        equity: 10000.15,
        used_margin: 11.37,
        free_margin: 9988.78,
        margin_level: 87952.5,
        floating_pnl: 0.15,
        total_swap: 0,
      },
    },
  });

  // It is an event (the next line stops here otherwise, for TypeScript).
  assert.equal(frame.kind, 'event');
  if (frame.kind !== 'event') return;

  // It is a metrics event.
  assert.equal(isMetricsEventName(frame.eventName), true);

  // The numbers come out under the app's names (for example used margin becomes margin).
  assert.deepEqual(extractLiveAccountMetrics(frame.payload), {
    login: 200074,
    balance: 10000,
    credit: 0,
    equity: 10000.15,
    margin: 11.37,
    margin_free: 9988.78,
    margin_level: 87952.5,
    floating: 0.15,
  });
});

// RULE: when the server could not calculate some numbers it leaves them out.
// They must stay missing; the app must not invent zeros for them.
test('metrics frames that omit failed calculations do not invent zero values', () => {
  // A metrics update with only the login, the balance and the credit.
  const frame = parseTradeSocketFrame({
    channel: 'metrics.200074',
    data: { type: 'metrics_update', data: { login: 200074, balance: 10000, credit: 0 } },
  });

  // It is an event (the next line stops here otherwise, for TypeScript).
  assert.equal(frame.kind, 'event');
  if (frame.kind !== 'event') return;

  // Only the numbers that were sent come out.
  assert.deepEqual(extractLiveAccountMetrics(frame.payload), { login: 200074, balance: 10000, credit: 0 });
});

// RULE: the older flat message shapes are still read correctly.
test('legacy flat frames remain tolerated', () => {
  // Flat shape 1: the event name and a list of rows at the top level.
  const flatArray = parseTradeSocketFrame({
    channel: 'positions.200074',
    event: 'position.update',
    data: [{ ticket: 2002 }],
  });

  assert.equal(flatArray.kind, 'event');
  if (flatArray.kind === 'event') {
    assert.equal(flatArray.nested, false);
    assert.equal(flatArray.eventName, 'position.update');
    assert.ok(Array.isArray(flatArray.payload));
  }

  // Flat shape 2: only one row, with no event name at all.
  const flatRow = parseTradeSocketFrame({ channel: 'positions.200074', data: { ticket: 2002, profit: 1 } });
  assert.equal(flatRow.kind, 'event');
  if (flatRow.kind === 'event') {
    assert.equal(flatRow.nested, false);
    assert.equal(flatRow.eventName, '');
    assert.equal((flatRow.payload as Record<string, unknown>).ticket, 2002);
  }

  // The old stop loss hit event name is still read.
  const legacyProtection = parseTradeSocketFrame({
    channel: 'positions.200074',
    data: { type: 'sl_triggered', data: { ticket: 900123 } },
  });

  assert.equal(legacyProtection.kind, 'event');
  if (legacyProtection.kind === 'event') {
    assert.equal(legacyProtection.eventName, 'sl.triggered');
  }
});

// RULE: the socket is reopened only when the login token was replaced, the app
// still wants the socket, and there is an active session.
test('trade socket cycles on every credential rotation while it has demand', () => {
  // Token replaced, socket wanted, session present: reopen.
  assert.equal(
    shouldCycleTradeSocketForSessionEvent({ type: 'credentials_updated', activeSession: {} }, true),
    true,
  );

  // The socket is not wanted: do not reopen.
  assert.equal(
    shouldCycleTradeSocketForSessionEvent({ type: 'credentials_updated', activeSession: {} }, false),
    false,
  );

  // No active session: do not reopen.
  assert.equal(
    shouldCycleTradeSocketForSessionEvent({ type: 'credentials_updated', activeSession: null }, true),
    false,
  );

  // A different session event (not a token change): do not reopen.
  assert.equal(
    shouldCycleTradeSocketForSessionEvent({ type: 'activated', activeSession: {} }, true),
    false,
  );
});

// RULE: with the real session store, every token refresh gives exactly one
// reopen signal, and at that moment the new token is already stored.
test('a token refresh commit emits credentials_updated, which cycles the trade socket', async () => {
  // Load the real active session store and start from an empty state.
  const session = await import('../../state/activeBrokerSession.ts');
  session.__resetActiveBrokerSessionForTests();

  // A fake broker session (addresses and account of a test broker).
  const sessionInput = {
    brokerId: 'trivanta-markets',
    accountLogin: '200074',
    apiBase: 'https://trivanta.orrnn.com/api/v2',
    feedWsBase: 'wss://trivanta.orrnn.com/ws/feed',
    tradeWsBase: 'wss://trivanta.orrnn.com/ws/v2',
    feedStatusUrl: 'https://trivanta.orrnn.com/ws/feed/status',
    servicesDomain: 'trivanta.orrnn.com',
    investor: false,
    configVersion: 'cfg-1',
  } as unknown as Parameters<typeof session.activateBrokerSession>[1];

  // Builds fake login tokens around the given access token.
  const credentials = (accessToken: string) => ({
    accessToken,
    refreshToken: `rtx5_rt_${accessToken}`,
    expiresAt: '2099-01-01T00:00:00.000Z',
  }) as Parameters<typeof session.activateBrokerSession>[2];

  // Start the session with the first token.
  const capture = session.activateBrokerSession(
    session.beginActiveBrokerSessionTransition(),
    sessionInput,
    credentials('access-1'),
  );

  const identity = session.getActiveBrokerSessionIdentity(capture.session);

  // Listen to the store like the trade socket does. On every reopen signal,
  // write down the token that is stored at that moment.
  const cycles: string[] = [];
  session.subscribeActiveBrokerSession((event) => {
    if (shouldCycleTradeSocketForSessionEvent(event, true)) {
      cycles.push(session.captureActiveBrokerSession()?.credentials.accessToken ?? '');
    }
  });

  // Refresh the token twice.
  assert.equal(session.updateActiveBrokerSessionCredentials(identity, credentials('access-2')), true);
  assert.equal(session.updateActiveBrokerSessionCredentials(identity, credentials('access-3')), true);

  // Two reopen signals, each one already seeing its new token.
  assert.deepEqual(cycles, ['access-2', 'access-3']);

  // Clean up so other tests start from an empty store.
  session.__resetActiveBrokerSessionForTests();
});
