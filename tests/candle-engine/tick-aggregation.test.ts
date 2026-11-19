// ============================================================================
// FILE: tests/candle-engine/tick-aggregation.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for building candlestick bars from individual live price ticks.
//   Checks timestamp normalization (seconds vs milliseconds), price field
//   priority (price > bid > ask > mid > last), rejecting bad/wrong-symbol
//   ticks, expanding High/Low wicks, bucket rollover, stale tick guards, and
//   handling 10,000-bar workloads accurately.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { convertCandlesForChart } from '../../src/domain/candles/normalization/chartAdapter';
import { createCandleMap, materializeCandleMap } from '../../src/domain/candles/series/candleSeriesMerger';
import {
  aggregateTickToCandleMap,
  normalizeLiveTick,
  type NormalizedLiveTick,
} from '../../src/domain/candles/series/tickCandleAggregator';
import { getBucketStart, normalizeTimestampToSeconds } from '../../src/domain/candles/core/timeframeUtils';
import {
  assertNoDuplicateCandleTimes,
  assertValidCandleSeries,
  makeCandle,
  secondsUtc,
} from '../support/candleTestUtils';

const base = secondsUtc(2024, 3, 22, 10, 1, 0);

const normalizeRequiredTick = (raw: unknown, timeframe = 'M1'): NormalizedLiveTick => {
  const tick = normalizeLiveTick(raw, timeframe, { expectedSymbol: 'EURUSD', expectedTimeframe: timeframe });
  assert.ok(tick, 'tick should normalize');
  return tick;
};

// Checks that tick timestamps in either Unix seconds or milliseconds map to the exact same candle bucket
test('live tick normalization accepts seconds and milliseconds without changing the bucket', () => {
  const secondsTick = normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, price: 109 });
  const millisecondsTick = normalizeRequiredTick({ symbol: 'EURUSD', timestamp: (base + 10) * 1000, price: 109 });

  assert.equal(secondsTick.time, base + 10);
  assert.equal(millisecondsTick.time, base + 10);
  assert.equal(secondsTick.bucketTime, base);
  assert.equal(millisecondsTick.bucketTime, base);
  assert.equal(getBucketStart((base + 10) * 1000, 'M1'), base);
  assert.equal(normalizeTimestampToSeconds((base + 10) * 1000), base + 10);
});

// Checks that consecutive ticks using mixed second/millisecond units line up on adjacent buckets with no gap
test('timestamp unit normalization does not create false gaps', () => {
  const oneMinute = 60;
  const first = normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base, price: 100 });
  const second = normalizeRequiredTick({ symbol: 'EURUSD', timestamp: (base + oneMinute) * 1000, price: 101 });

  assert.deepEqual([first.bucketTime, second.bucketTime], [base, base + oneMinute]);
});

// Checks that malformed timestamps or missing/non-finite prices return null instead of inventing values
test('live tick normalization rejects invalid timestamp and missing price without inventing a price', () => {
  assert.equal(normalizeLiveTick({ symbol: 'EURUSD', timestamp: 'bad-date', price: 109 }, 'M1'), null);
  assert.equal(normalizeLiveTick({ symbol: 'EURUSD', timestamp: null, price: 109 }, 'M1'), null);
  assert.equal(normalizeLiveTick({ symbol: 'EURUSD', timestamp: base + 10 }, 'M1'), null);
  assert.equal(normalizeLiveTick({ symbol: 'EURUSD', timestamp: base + 10, bid: null, ask: undefined }, 'M1'), null);
  assert.equal(normalizeLiveTick({ symbol: 'EURUSD', timestamp: base + 10, price: Number.NaN }, 'M1'), null);
  assert.equal(normalizeLiveTick({ symbol: 'EURUSD', timestamp: base + 10, price: Number.POSITIVE_INFINITY }, 'M1'), null);
});

// Checks deterministic field precedence when selecting a tick's price: price -> bid -> ask -> mid -> last
test('live tick price is taken only from supported backend fields in deterministic priority', () => {
  assert.equal(normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, price: 109, bid: 108 })?.field, 'price');
  assert.equal(normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, bid: 108, ask: 109 })?.field, 'bid');
  assert.equal(normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, ask: 109, mid: 108.5 })?.field, 'ask');
  assert.equal(normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, mid: 108.5, last: 108.4 })?.field, 'mid');
  assert.equal(normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, last: 108.4 })?.field, 'last');
});

// Checks that ticks belonging to a different symbol or timeframe are dropped cleanly
test('wrong symbol and wrong timeframe live ticks are ignored during normalization', () => {
  assert.equal(
    normalizeLiveTick({ symbol: 'GBPUSD', timeframe: 'M1', timestamp: base + 10, price: 109 }, 'M1', {
      expectedSymbol: 'EURUSD',
      expectedTimeframe: 'M1',
    }),
    null,
  );

  assert.equal(
    normalizeLiveTick({ symbol: 'EURUSD', timeframe: 'M5', timestamp: base + 10, price: 109 }, 'M1', {
      expectedSymbol: 'EURUSD',
      expectedTimeframe: 'M1',
    }),
    null,
  );
});

// Checks that the first tick in an empty bucket initializes Open, High, Low, and Close to that tick's price
test('first tick in bucket creates a valid OHLC candle', () => {
  const map = createCandleMap();
  const result = aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, price: 109 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  assert.equal(result.ignored, false);
  assert.deepEqual(result.candle, {
    time: base,
    open: 109,
    high: 109,
    low: 109,
    close: 109,
    volume: 0,
  });
});

// Checks that later ticks in the same minute update High, Low, and Close while keeping the original Open
test('same bucket ticks update high low and close while preserving open', () => {
  const map = createCandleMap([
    makeCandle(base, {
      open: 105,
      high: 108,
      low: 101,
      close: 102,
    }),
  ]);

  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 10, price: 109 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 30, price: 99 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  assert.deepEqual(materializeCandleMap(map), [
    {
      time: base,
      open: 105,
      high: 109,
      low: 99,
      close: 99,
      volume: 10,
    },
  ]);
});

// Checks that a tick at second 59 stays in the current bar while a tick at second 60 opens the next bar
test('boundary tick exactly at new bucket starts a new candle', () => {
  const map = createCandleMap([
    makeCandle(base, {
      open: 105,
      high: 108,
      low: 101,
      close: 102,
    }),
  ]);

  const beforeBoundary = aggregateTickToCandleMap(
    map,
    normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 59, price: 104 }),
    { expectedSymbol: 'EURUSD', expectedTimeframe: 'M1' },
  );

  const atBoundary = aggregateTickToCandleMap(
    map,
    normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 60, price: 103 }),
    { expectedSymbol: 'EURUSD', expectedTimeframe: 'M1' },
  );

  assert.equal(beforeBoundary.candle?.time, base);
  assert.equal(atBoundary.candle?.time, base + 60);
  assert.deepEqual(materializeCandleMap(map).map((candle) => candle.time), [base, base + 60]);
  assertNoDuplicateCandleTimes(materializeCandleMap(map));
});

// Checks that an older out-of-order tick is flagged stale and cannot overwrite a newer tick's candle
test('out of order tick handling is deterministic and does not mutate newer candle state', () => {
  const map = createCandleMap();

  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 40, price: 100 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  const stale = aggregateTickToCandleMap(
    map,
    normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 20, price: 120 }),
    { expectedSymbol: 'EURUSD', expectedTimeframe: 'M1' },
  );

  assert.equal(stale.ignored, true);
  assert.equal(stale.reason, 'stale_tick');
  assert.deepEqual(materializeCandleMap(map), [
    {
      time: base,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
      volume: 0,
    },
  ]);
});

// Checks that a late tick landing inside an older historical gap is ignored instead of inventing a fake bar
test('older tick in a missing historical bucket is ignored instead of creating a late artificial candle', () => {
  const map = createCandleMap([
    makeCandle(base, { open: 100, high: 110, low: 95, close: 105 }),
    makeCandle(base + 120, { open: 103, high: 106, low: 100, close: 104 }),
  ]);

  const result = aggregateTickToCandleMap(
    map,
    normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 60, price: 102 }),
    { expectedSymbol: 'EURUSD', expectedTimeframe: 'M1' },
  );

  assert.equal(result.ignored, true);
  assert.equal(result.reason, 'late_missing_bucket');
  assert.deepEqual(materializeCandleMap(map).map((candle) => candle.time), [base, base + 120]);
});

// Checks that a tick inside a bucket protected by closed REST history cutoff is ignored
test('tick at the closed history cutoff is ignored', () => {
  const map = createCandleMap([
    makeCandle(base, { open: 100, high: 110, low: 95, close: 105 }),
  ]);

  const result = aggregateTickToCandleMap(
    map,
    normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 30, price: 120 }),
    { expectedSymbol: 'EURUSD', expectedTimeframe: 'M1', historyCutoffTime: base },
  );

  assert.equal(result.ignored, true);
  assert.equal(result.reason, 'older_than_history_cutoff');
  assert.deepEqual(materializeCandleMap(map), [
    makeCandle(base, { open: 100, high: 110, low: 95, close: 105 }),
  ]);
});

// Checks that mid-minute spike and dip prices stay recorded in High/Low wicks even when price returns to Open
test('wick high and low are preserved through tick aggregation and chart adapter conversion', () => {
  const map = createCandleMap();
  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 1, price: 100 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 2, price: 120 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 3, price: 90 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  aggregateTickToCandleMap(map, normalizeRequiredTick({ symbol: 'EURUSD', timestamp: base + 4, price: 100 }), {
    expectedSymbol: 'EURUSD',
    expectedTimeframe: 'M1',
  });

  const candle = materializeCandleMap(map)[0];
  assert.deepEqual(candle, {
    time: base,
    open: 100,
    high: 120,
    low: 90,
    close: 100,
    volume: 0,
  });

  assert.deepEqual(convertCandlesForChart([candle]), [
    {
      time: base,
      open: 100,
      high: 120,
      low: 90,
      close: 100,
      volume: 0,
    },
  ]);
});

// Checks that aggregating 10,000 sequential minute ticks produces an accurate, valid full series
test('large tick aggregation uses indexed candle map and keeps exact output stable', () => {
  const map = createCandleMap();
  const count = 10_000;

  for (let index = 0; index < count; index += 1) {
    const tick = normalizeRequiredTick({
      symbol: 'EURUSD',
      timestamp: base + index * 60,
      price: 100 + index / 1000,
    });

    aggregateTickToCandleMap(map, tick, { expectedSymbol: 'EURUSD', expectedTimeframe: 'M1' });
  }

  const candles = materializeCandleMap(map);
  assert.equal(candles.length, count);
  assert.equal(candles[0].time, base);
  assert.equal(candles[0].open, 100);
  assert.equal(candles[count - 1].time, base + (count - 1) * 60);
  assert.equal(candles[count - 1].close, 100 + (count - 1) / 1000);
  assertValidCandleSeries(candles);
});

