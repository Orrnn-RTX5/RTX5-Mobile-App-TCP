// =============================================================================
// FILE: chartLiveTickAccumulator.test.ts
//
// Tests for chartLiveTickAccumulator.ts, which moves the last (still forming) candle on the chart
// with every new live price, before the server sends an updated candle. The bid is the sell price;
// the chart candles are built from the bid. A "tick" is one new price from the server. A "bucket"
// is the time slot of one candle (for example one minute for M1). The "canonical" candles are the
// real candles from the server's candle history/stream. A "context key" names broker + account +
// symbol + timeframe, so data never mixes between them. How it checks: it runs the real functions
// with sample quotes and candles at fixed times and checks the forming candle (open, high, low,
// close, volume). Rules protected here:
// - the latest bid is always the close; high and low keep the extremes;
// - a candle can start from quotes alone, and a late server candle then fixes its open;
// - a new minute starts a fresh candle at the first bid;
// - older ticks and other contexts never change the current candle;
// - order is kept even when the phone clock jumps back, or the server clock and phone clock
//   differ.
// =============================================================================

// Test tools, timeframe helpers, the quote snapshot builder and the two functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { SUPPORTED_TIMEFRAMES, getBucketStart } from '../../domain/candles/core/timeframeUtils';
import { captureExactChartQuote } from './exactChartQuote';
import {
  accumulateChartBidTick,
  projectChartLiveTickCandles,
} from './chartLiveTickAccumulator';

// Helper: build a clean quote for one context. The ask (buy price) is the bid plus a small spread.
// The feed time (when the server made the price) is 5 ms before the phone received it. The test
// stops if the quote is rejected.
const quote = (scopeKey: string, bid: number, receivedAt: number) => {
  const snapshot = captureExactChartQuote(scopeKey, {
    bid,
    ask: bid + 0.12,
    receivedAt,
    feedTickAt: receivedAt - 5,
  });

  assert.ok(snapshot);
  return snapshot;
};

// Two bids in the same minute as the server candle: 104, then 97. The candle close becomes the
// latest bid (97), the high stays at the server's 105, and the low drops to 97. A "wick" is the
// thin line showing the high and low of a candle.
test('same-bucket Bid atomically owns candle close while retaining both wick extremes', () => {
  const contextKey = 'broker-a:account-1:XAUUSD:M1';
  const tail = { time: 1_785_000_000, open: 100, high: 105, low: 98, close: 102, volume: 7 };
  const first = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    canonicalTail: tail,
    quote: quote(contextKey, 104, 1_785_000_010_000),
  });

  const second = accumulateChartBidTick(first, {
    contextKey,
    timeframe: 'M1',
    canonicalTail: tail,
    quote: quote(contextKey, 97, 1_785_000_020_000),
  });

  // Build the candle list that is sent to the chart WebView and check the forming candle. The
  // candle did not come from quotes alone, because a server candle existed.
  const projected = projectChartLiveTickCandles([tail], second, contextKey);

  assert.equal(projected.activeCandle?.close, 97);
  assert.equal(second?.bid, 97);
  assert.equal(projected.activeCandle?.high, 105);
  assert.equal(projected.activeCandle?.low, 97);
  assert.equal(projected.quoteOnlyBootstrap, false);
});

// With only public price traffic and no candle from the server yet, one bid already makes a candle
// (open = high = low = close = the bid, volume 0). The chart is not left empty.
test('quote-only public traffic forms a candle without waiting for a candle frame', () => {
  const contextKey = 'orrnn-public:XAUUSD:M1';
  const state = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    canonicalTail: null,
    quote: quote(contextKey, 4397.35, 1_785_000_010_000),
  });

  // The list sent to the chart holds just this one candle, marked as built from quotes alone.
  const projected = projectChartLiveTickCandles([], state, contextKey);

  assert.equal(projected.candles.length, 1);
  assert.equal(projected.quoteOnlyBootstrap, true);
  assert.deepEqual(projected.activeCandle, {
    time: getBucketStart(1_785_000_010_000, 'M1'),
    open: 4397.35,
    high: 4397.35,
    low: 4397.35,
    close: 4397.35,
    volume: 1,
    tickVolume: 1,
    closed: false,
  });
});

// A candle was started from quotes, then the server candle for the same minute arrives late. The
// server's open, low and volume are used, but the close (and here the high) stay with the latest
// bid, so the live price does not jump back.
test('a delayed canonical candle restores the real open without taking close away from Bid', () => {
  const contextKey = 'orrnn-public:XAUUSD:M1';
  const state = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    canonicalTail: null,
    quote: quote(contextKey, 4397.35, 1_785_000_010_000),
  });

  // The late server candle for the same minute, with its own open, low and volume.
  const canonicalTail = {
    time: getBucketStart(1_785_000_010_000, 'M1')!,
    open: 4396.8,
    high: 4397.1,
    low: 4396.5,
    close: 4396.95,
    volume: 12,
  };

  const projected = projectChartLiveTickCandles([canonicalTail], state, contextKey);

  // Open, low and volume come from the server; close and high stay at the bid (higher than the
  // server's high).
  assert.equal(projected.activeCandle?.open, canonicalTail.open);
  assert.equal(projected.activeCandle?.close, state?.bid);
  assert.equal(projected.activeCandle?.high, state?.bid);
  assert.equal(projected.activeCandle?.low, canonicalTail.low);
  assert.equal(projected.activeCandle?.volume, canonicalTail.volume);
  assert.equal(projected.quoteOnlyBootstrap, false);
});

// A bid at second 59, then a bid at second 61 (a new minute). The new candle starts with open,
// high, low and close all equal to the first bid of the new minute.
test('minute rollover starts O=H=L=C at the first accepted Bid', () => {
  const contextKey = 'broker-a:account-1:XAUUSD:M1';
  const first = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    quote: quote(contextKey, 100, 1_785_000_059_000),
  });

  const next = accumulateChartBidTick(first, {
    contextKey,
    timeframe: 'M1',
    quote: quote(contextKey, 101, 1_785_000_061_000),
  });

  // The second candle is later than the first, and it does not carry over the old price.
  assert.ok(first && next && next.candle.time > first.candle.time);
  assert.deepEqual(next.candle, {
    time: getBucketStart(1_785_000_061_000, 'M1'),
    open: 101,
    high: 101,
    low: 101,
    close: 101,
    volume: 1,
    tickVolume: 1,
    closed: false,
  });
});

// For every timeframe, the forming candle's time is the same slot start the rest of the app uses,
// and its close is the bid. The broker name is made up, to show nothing depends on it.
test('all supported timeframes use the canonical bucket contract', () => {
  for (const timeframe of SUPPORTED_TIMEFRAMES) {
    const contextKey = `future-broker-x:future-account:XAUUSD:${timeframe}`;
    const receivedAt = 1_785_123_456_789;
    const state = accumulateChartBidTick(null, {
      contextKey,
      timeframe,
      quote: quote(contextKey, 123.45, receivedAt),
    });

    assert.equal(state?.candle.time, getBucketStart(receivedAt, timeframe));
    assert.equal(state?.candle.close, state?.bid);
  }
});

// Ticks may arrive out of order, and other panes may use other contexts.
test('older ticks and other contexts cannot rewind or leak the current candle', () => {
  const contextA = 'broker-a:account-1:XAUUSD:M1';
  const current = accumulateChartBidTick(null, {
    contextKey: contextA,
    timeframe: 'M1',
    quote: quote(contextA, 200, 1_785_000_020_000),
  });

  // A tick that is older than the current one is ignored: the state stays exactly the same.
  const older = accumulateChartBidTick(current, {
    contextKey: contextA,
    timeframe: 'M1',
    quote: quote(contextA, 190, 1_785_000_010_000),
  });

  // A tick for another context starts a separate state, and the first context's candle is not used
  // when the chart asks for the second context.
  const contextB = 'future-broker-x:account-9:XAUUSD:M1';
  const isolated = accumulateChartBidTick(current, {
    contextKey: contextB,
    timeframe: 'M1',
    quote: quote(contextB, 300, 1_785_000_021_000),
  });

  assert.equal(older, current);
  assert.equal(isolated?.contextKey, contextB);
  assert.equal(isolated?.candle.close, 300);
  assert.equal(projectChartLiveTickCandles([], current, contextB).usedAccumulator, false);
});

// The phone's clock can be changed (for example by network time) and jump backwards. A "monotonic"
// time only goes forward. When both ticks have it, it decides the order.
test('monotonic receipt order survives a backward device wall-clock adjustment', () => {
  const contextKey = 'broker-a:account-1:XAUUSD:M1';

  // Helper: a quote with both the normal clock time and the forward-only time.
  const makeMonotonicQuote = (bid: number, receivedAt: number, receiptMonotonicAt: number) => {
    const snapshot = captureExactChartQuote(contextKey, {
      bid,
      ask: bid + 0.12,
      receivedAt,
      receiptMonotonicAt,
    });

    assert.ok(snapshot);
    return snapshot;
  };

  const current = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    quote: makeMonotonicQuote(100, 1_785_000_020_000, 20_000),
  });

  // The second tick has an earlier clock time (the clock went back) but a later forward-only time.
  // It is accepted as newer, so the price keeps moving.
  const afterClockRollback = accumulateChartBidTick(current, {
    contextKey,
    timeframe: 'M1',
    quote: makeMonotonicQuote(101, 1_785_000_010_000, 20_001),
  });

  assert.equal(afterClockRollback?.bid, 101);
});

// The first price may come from a cache with only a normal clock time. The next direct tick has a
// forward-only time too. The two must still be compared, and the newer tick accepted.
test('public direct monotonic ticks remain comparable after a wall-clock-only cached seed', () => {
  const contextKey = 'orrnn-public:XAUUSD:M1';
  const cached = captureExactChartQuote(contextKey, {
    bid: 100,
    ask: 100.12,
    receivedAt: 1_785_000_010_000,
  });

  const direct = captureExactChartQuote(contextKey, {
    bid: 101,
    ask: 101.12,
    receivedAt: 1_785_000_010_001,
    receiptMonotonicAt: 12_345,
  });

  assert.ok(cached && direct);

  // Start from the cached quote, then apply the direct tick: the bid moves to 101 and the
  // forward-only time is stored for later ticks.
  const seeded = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    quote: cached,
  });

  const advanced = accumulateChartBidTick(seeded, {
    contextKey,
    timeframe: 'M1',
    quote: direct,
  });

  assert.equal(advanced?.bid, 101);
  assert.equal(advanced?.quoteMonotonicOrderMs, 12_345);
});

// The server candle for the new minute already exists, but the next bid's feed time is still in
// the previous minute (just before the change). The bid is put into the new minute candle instead
// of being dropped, so the live price does not freeze.
test('canonical next bucket accepts a newer Bid whose feed clock trails rollover', () => {
  const contextKey = 'orrnn-public:XAUUSD:M1';
  const canonicalTail = {
    time: 1_785_000_060,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    volume: 1,
  };

  const snapshot = captureExactChartQuote(contextKey, {
    bid: 101,
    ask: 101.12,
    feedTickAt: 1_785_000_059_500,
    receivedAt: 1_785_000_060_500,
  });

  assert.ok(snapshot);

  // The candle keeps the server's time and open, and the close becomes the new bid.
  const state = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    canonicalTail,
    quote: snapshot,
  });

  assert.equal(state?.candle.time, canonicalTail.time);
  assert.equal(state?.candle.open, canonicalTail.open);
  assert.equal(state?.candle.close, 101);
});

// The server clock is 20 seconds ahead of the phone clock. After the server opens the new minute,
// a newer bid must go into that new candle, not be held back until the phone's clock also reaches
// the new minute.
test('canonical next bucket accepts a newer Bid when server feed clock is 20s ahead of device wall clock at rollover', () => {
  const contextKey = 'broker-a:account-1:XAUUSD:M1';

  // State at the end of the previous minute, built from that minute's server candle and a bid.
  const prevState = accumulateChartBidTick(null, {
    contextKey,
    timeframe: 'M1',
    canonicalTail: {
      time: 1_785_000_000,
      open: 4778.79,
      high: 4779.05,
      low: 4777.08,
      close: 4778.00,
      volume: 10,
    },
    quote: captureExactChartQuote(contextKey, {
      bid: 4778.00,
      ask: 4778.39,
      feedTickAt: 1_785_000_059_000,
      receivedAt: 1_785_000_039_000,
      receiptMonotonicAt: 1_000,
    })!,
  });

  // The server's candle for the new minute, and the next bid (feed time 20 s ahead of the phone).
  const rolledCanonicalTail = {
    time: 1_785_000_060,
    open: 4777.96,
    high: 4778.27,
    low: 4777.96,
    close: 4778.27,
    volume: 2,
  };

  const nextQuote = captureExactChartQuote(contextKey, {
    bid: 4778.27,
    ask: 4778.66,
    feedTickAt: 1_785_000_064_000,
    receivedAt: 1_785_000_044_000,
    receiptMonotonicAt: 6_000,
  });

  assert.ok(nextQuote);

  // The forming candle is the new minute with the server's open, and the new bid as high and
  // close.
  const nextState = accumulateChartBidTick(prevState, {
    contextKey,
    timeframe: 'M1',
    canonicalTail: rolledCanonicalTail,
    quote: nextQuote,
  });

  assert.equal(nextState?.candle.time, rolledCanonicalTail.time);
  assert.equal(nextState?.candle.open, 4777.96);
  assert.equal(nextState?.candle.high, 4778.27);
  assert.equal(nextState?.candle.close, 4778.27);
  assert.equal(nextState?.bid, 4778.27);
});
