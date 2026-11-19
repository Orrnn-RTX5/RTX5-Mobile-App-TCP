/**
 * ============================================================================
 * TEST FILE: publicMarketProtocol.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the three small helpers in publicMarketProtocol.ts that speak
 *   the language of the guest (public) market sockets: build a candle channel
 *   name, read which candle channels the server confirmed, and read which
 *   price symbols the server accepted or rejected.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole lists and objects
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The three helpers under test.
import { candleChannel, acknowledgedChannels, quoteAcknowledgment } from './publicMarketProtocol';

// RULE: a candle channel name keeps the dots inside a symbol and uses the
// standard timeframe name. A channel only counts as confirmed when the server
// clearly says yes (an error message or a "success: false" answer is not a yes).
test('complete candle channels preserve dots and require explicit acknowledgments', () => {
  // A symbol with two dots and the timeframe 1m gives the full name with M1.
  assert.equal(candleChannel('EURUSD.pro.a', '1m'), 'candles.EURUSD.pro.a.M1');

  // A "subscribed" answer with one channel -> that channel is confirmed.
  assert.deepEqual(acknowledgedChannels({ type: 'subscribed', channel: 'candles.EURUSD.pro.a.M1' }), ['candles.EURUSD.pro.a.M1']);

  // An error message -> nothing is confirmed.
  assert.deepEqual(acknowledgedChannels({ type: 'error', channel: 'candles.EURUSD.M1' }), []);

  // A "subscribed" answer that also says success is false -> nothing confirmed.
  assert.deepEqual(acknowledgedChannels({ type: 'subscribed', success: false, channels: ['candles.EURUSD.M1'] }), []);
});

// RULE: a price subscribe answer is split into accepted and rejected symbols.
// Other messages (like a reply to a ping) are not answers and give null.
test('quote acknowledgments separate accepted and rejected symbols from data/pong frames', () => {
  // One accepted and one rejected symbol are reported in two lists.
  assert.deepEqual(quoteAcknowledgment({ type: 'subscribed', symbols: ['EURUSD.pro'], rejected: ['BAD'] }), { accepted: ['EURUSD.pro'], rejected: ['BAD'] });

  // A pong message is not a subscribe answer -> null.
  assert.equal(quoteAcknowledgment({ type: 'pong', timestamp: 123 }), null);
});
