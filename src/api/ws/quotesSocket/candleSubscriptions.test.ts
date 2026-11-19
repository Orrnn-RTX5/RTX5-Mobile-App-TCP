/**
 * ============================================================================
 * TEST FILE: candleSubscriptions.test.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests how the app asks the live price socket for live candles:
 *     - how a timeframe name of the app (M1, H1, ...) is translated into the
 *       spelling the live feed wants (1m, 1h, ...), and into the spelling the
 *       web (REST) candle history wants;
 *     - that one request message is built per symbol and timeframe, with
 *       doubles removed;
 *     - that a timeframe the feed cannot stream gives no request at all.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.ok(a)" means: a must be a real value (not null, not empty)
 */

// Node's built-in tools: "test" registers one test, "assert" compares values.
import test from 'node:test';
import assert from 'node:assert/strict';

// The two helpers under test, from the file with the same name.
import {
  buildFeedCandleSubscriptionMessages,
  createCandleFeedSubscription,
} from './candleSubscriptions';

// The timeframe translators from the candle core (for the live feed and for
// the web candle history).
import {
  toBridgeCandleTf,
  toRestCandleTf,
} from '../../../domain/candles/core/candles';

// RULE: each app timeframe is translated into the live feed spelling, and the
// timeframes the feed cannot stream (week, month) give "nothing".
test('toBridgeCandleTf maps app timeframes to /ws/feed candle tf keys', () => {
  // Minutes: M1, M5, M15, M30 become 1m, 5m, 15m, 30m.
  assert.equal(toBridgeCandleTf('M1'), '1m');
  assert.equal(toBridgeCandleTf('M5'), '5m');
  assert.equal(toBridgeCandleTf('M15'), '15m');
  assert.equal(toBridgeCandleTf('M30'), '30m');

  // Hours and day: H1, H4, D1 become 1h, 4h, 1d.
  assert.equal(toBridgeCandleTf('H1'), '1h');
  assert.equal(toBridgeCandleTf('H4'), '4h');
  assert.equal(toBridgeCandleTf('D1'), '1d');

  // /ws/feed accepts only 1m/M1, 5m, 15m, 30m, 1h, 4h, 1d.
  // Week and month are not streamed, so the answer is null.
  assert.equal(toBridgeCandleTf('W1'), null);
  assert.equal(toBridgeCandleTf('MN'), null);
});

// RULE: the web candle history always gets the app spelling (M1, H1, ...),
// even when the input uses the feed spelling. The server refuses the other.
test('REST candle requests always use M1-style timeframes (1m returns 400 INVALID_TIMEFRAME)', () => {
  // Feed spelling in, app spelling out.
  assert.equal(toRestCandleTf('1m'), 'M1');

  // App spelling stays the same.
  assert.equal(toRestCandleTf('M1'), 'M1');
  assert.equal(toRestCandleTf('H1'), 'H1');
  assert.equal(toRestCandleTf('D1'), 'D1');

  // The other month spelling is turned into the one the server knows.
  assert.equal(toRestCandleTf('MN1'), 'MN');
});

// RULE: candle requests use the feed's candle commands, with one message per
// symbol and timeframe, and a symbol listed twice is sent only once.
test('candle subscriptions use /ws/feed subscribe_candles, one message per symbol/tf', () => {
  // Three wishes. The second one uses the feed spelling for its timeframe.
  const eurUsd = createCandleFeedSubscription('EURUSD', 'M1');
  const xauUsd = createCandleFeedSubscription('XAUUSD', '1m');
  const btcUsd = createCandleFeedSubscription('BTCUSD', 'D1');

  // All three are valid, so each one gives a record.
  assert.ok(eurUsd);
  assert.ok(xauUsd);
  assert.ok(btcUsd);

  // EURUSD is passed twice, but only three messages come out.
  assert.deepEqual(
    buildFeedCandleSubscriptionMessages('subscribe', [eurUsd, xauUsd, btcUsd, eurUsd]),
    [
      { type: 'subscribe_candles', symbol: 'EURUSD', tf: '1m' },
      { type: 'subscribe_candles', symbol: 'XAUUSD', tf: '1m' },
      { type: 'subscribe_candles', symbol: 'BTCUSD', tf: '1d' },
    ],
  );

  // The stop command is built the same way.
  assert.deepEqual(
    buildFeedCandleSubscriptionMessages('unsubscribe', [eurUsd]),
    [{ type: 'unsubscribe_candles', symbol: 'EURUSD', tf: '1m' }],
  );
});

// RULE: asking for week or month candles gives no record, so nothing is sent.
test('timeframes the feed cannot stream produce no candle subscription', () => {
  // Week: no record.
  assert.equal(createCandleFeedSubscription('EURUSD', 'W1'), null);

  // Month: no record.
  assert.equal(createCandleFeedSubscription('EURUSD', 'MN'), null);
});
