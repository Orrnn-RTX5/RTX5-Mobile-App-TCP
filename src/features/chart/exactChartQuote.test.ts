// =============================================================================
// FILE: exactChartQuote.test.ts
//
// Tests the "exact chart quote" helpers. A quote is the current bid (sell price) and ask (buy
// price) of a symbol. The chart keeps the exact quote from the server for one broker, account and
// symbol (its "scope"), so the price lines on the chart show the real prices, never made-up ones.
//
// How it checks: it runs the real helpers with sample quotes and compares the results. Rules
// protected:
// 1. Bid and ask are kept exactly as the server sent them.
// 2. Missing, zero or crossed prices (bid above ask) are refused.
// 3. A kept quote is never read for another broker, account or symbol.
// 4. An older quote that arrives late cannot replace a newer one.
// =============================================================================

// Test tools and the three quote helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  captureExactChartQuote,
  readExactChartQuoteForScope,
  selectNewestExactChartQuote,
} from './exactChartQuote';

// Rule: a gold (XAUUSD) quote keeps its bid and ask as sent, with no rounding, and the server tick
// time is saved as the feed time.
test('preserves divergent backend Bid and Ask exactly', () => {
  const snapshot = captureExactChartQuote('broker-a:200002:XAUUSD', {
    bid: 4341.49,
    ask: 4341.66,
    timestamp: 1_785_000_000_000,
    receivedAt: 1_785_000_000_100,
    transport: 'websocket',
  });

  assert.equal(snapshot?.bid, 4341.49);
  assert.equal(snapshot?.ask, 4341.66);
  assert.equal(snapshot?.feedTickAt, 1_785_000_000_000);
});

// Rule: a quote with only a bid, only an ask, a zero price, or a bid above the ask is refused. The
// app must not invent the missing side.
test('rejects missing, invalid, crossed, or synthesized one-sided prices', () => {
  assert.equal(captureExactChartQuote('scope', { bid: 100 }), null);
  assert.equal(captureExactChartQuote('scope', { ask: 102 }), null);
  assert.equal(captureExactChartQuote('scope', { bid: 0, ask: 1 }), null);
  assert.equal(captureExactChartQuote('scope', { bid: 102, ask: 100 }), null);
});

// Rule: a quote saved for one broker, account and symbol is only returned for that same scope.
// Another broker or another symbol gets nothing.
test('never leaks retained prices between broker/account/symbol scopes', () => {
  const brokerA = captureExactChartQuote('broker-a:200002:BTCUSD', { bid: 100, ask: 102 });
  assert.equal(readExactChartQuoteForScope('broker-a:200002:BTCUSD', brokerA)?.bid, 100);
  assert.equal(readExactChartQuoteForScope('broker-b:200002:BTCUSD', brokerA), null);
  assert.equal(readExactChartQuoteForScope('broker-a:200002:XAUUSD', brokerA), null);
});

// Rule: when a quote that was received earlier shows up late (for example from a slower listener),
// the newer quote from the live feed is kept.
test('delayed observer snapshots cannot replace a newer direct websocket quote', () => {
  const scopeKey = 'future-broker-x:account-7:XAUUSD';

  // The newer quote, with its receive time, server tick time and a steady clock time.
  const direct = captureExactChartQuote(scopeKey, {
    bid: 4400.8,
    ask: 4400.92,
    receivedAt: 1_785_000_000_200,
    feedTickAt: 1_785_000_000_180,
    receiptMonotonicAt: 10_200.5,
  });

  // An older quote for the same scope, with earlier times on every clock.
  const delayedOlder = captureExactChartQuote(scopeKey, {
    bid: 4400.65,
    ask: 4400.77,
    receivedAt: 1_785_000_000_100,
    feedTickAt: 1_785_000_000_080,
    receiptMonotonicAt: 10_100.5,
  });

  assert.equal(selectNewestExactChartQuote(direct, delayedOlder), direct);
});

// Rule: a quote with the same time as the current one does not replace it; only a quote that is
// really newer does. This stops a replayed quote from moving the price back and forth.
test('equal-order replay keeps current while a strictly newer quote advances', () => {
  const scopeKey = 'public:XAUUSD';
  const current = captureExactChartQuote(scopeKey, {
    bid: 100,
    ask: 101,
    receivedAt: 1_785_000_000_100,
  });

  const equalReplay = captureExactChartQuote(scopeKey, {
    bid: 99,
    ask: 100,
    receivedAt: 1_785_000_000_100,
  });

  const newer = captureExactChartQuote(scopeKey, {
    bid: 102,
    ask: 103,
    receivedAt: 1_785_000_000_101,
  });

  assert.equal(selectNewestExactChartQuote(current, equalReplay), current);
  assert.equal(selectNewestExactChartQuote(current, newer), newer);
});
