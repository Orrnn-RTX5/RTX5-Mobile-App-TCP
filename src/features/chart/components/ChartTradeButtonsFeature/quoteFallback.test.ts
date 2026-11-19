// =============================================================================
// FILE: quoteFallback.test.ts
//
// Tests which prices the chart Buy and Sell buttons use. Bid is the sell price and ask is the buy
// price. There are two helpers:
// - The trade price: used to send an order. It must come from the live price feed (websocket).
//   Older prices from the chart candles are never used for a real trade.
// - The display price: only shown on the buttons. It may use the chart's prices while the live
//   feed is still starting, so the buttons do not look empty.
//
// How it checks: it runs the real helpers with sample prices and compares the results. A result of
// zero means "no usable price", and the button shows a placeholder.
// =============================================================================

// Test tools and the two price helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveChartTradeButtonDisplayQuote,
  resolveChartTradeButtonQuote,
} from './quoteFallback';

// Rule: when live prices exist, the trade price uses them and ignores the fallback prices.
test('resolveChartTradeButtonQuote prefers live websocket bid and ask', () => {
  assert.deepEqual(
    resolveChartTradeButtonQuote({
      liveBid: 79595.51,
      liveAsk: 79620.51,
      fallbackBid: 79000,
      fallbackAsk: 79025,
    }),
    { bid: 79595.51, ask: 79620.51 },
  );
});

// Rule: with no live price, the trade price is zero even if chart prices exist. A trade must never
// be sent at an old price.
test('resolveChartTradeButtonQuote rejects candle fallback prices while websocket quote is unavailable', () => {
  assert.deepEqual(
    resolveChartTradeButtonQuote({
      liveBid: undefined,
      liveAsk: Number.NaN,
      fallbackBid: 79595.51,
      fallbackAsk: 79620.51,
    }),
    { bid: 0, ask: 0 },
  );
});

// Rule: zero, negative or missing prices are not usable, so the result is zero.
test('resolveChartTradeButtonQuote keeps placeholders when neither source has usable prices', () => {
  assert.deepEqual(
    resolveChartTradeButtonQuote({
      liveBid: 0,
      liveAsk: -1,
      fallbackBid: undefined,
      fallbackAsk: null,
    }),
    { bid: 0, ask: 0 },
  );
});

// Rule: the display price uses the chart prices while live prices are missing, and switches to the
// live prices as soon as they exist.
test('display quote may use chart bid/ask fallbacks so tiles stay bright while live warms', () => {
  assert.deepEqual(
    resolveChartTradeButtonDisplayQuote({
      liveBid: undefined,
      liveAsk: undefined,
      fallbackBid: 79595.51,
      fallbackAsk: 79620.51,
    }),
    { bid: 79595.51, ask: 79620.51 },
  );

  assert.deepEqual(
    resolveChartTradeButtonDisplayQuote({
      liveBid: 1.1,
      liveAsk: 1.1002,
      fallbackBid: 79595.51,
      fallbackAsk: 79620.51,
    }),
    { bid: 1.1, ask: 1.1002 },
  );
});

// Rule: both helpers return zero prices instead of crashing when they get no input at all.
test('quote resolvers never throw when input is null or undefined', () => {
  assert.deepEqual(resolveChartTradeButtonQuote(undefined), { bid: 0, ask: 0 });
  assert.deepEqual(resolveChartTradeButtonQuote(null), { bid: 0, ask: 0 });
  assert.deepEqual(resolveChartTradeButtonDisplayQuote(undefined), { bid: 0, ask: 0 });
  assert.deepEqual(resolveChartTradeButtonDisplayQuote(null), { bid: 0, ask: 0 });
});
