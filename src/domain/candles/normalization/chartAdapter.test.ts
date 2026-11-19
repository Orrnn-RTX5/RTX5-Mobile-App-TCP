// ============================================================================
// FILE: src/domain/candles/normalization/chartAdapter.test.ts
// WHAT THIS FILE DOES:
//   Unit tests for `src/domain/candles/normalization/chartAdapter.ts`
//   (`sanitizeCandlesForChart` and `hasOnlyRepeatedFlatCandles`), verifying:
//     1. Session-close clamping runs before synthetic flat live-tail pruning.
//     2. Exclusive `closedMarketSessionClose` keeps the final in-session bar
//        and removes every post-close bar (including broker-aligned `D1` bars).
//     3. Authoritative session-close boundaries preserve legitimate repeated
//        flat in-session history bars.
//     4. Unusable (`NaN`) or stale (`< first bar`) session-close timestamps
//        fail open without blanking the series.
//     5. Repeated frozen-price REST suffixes (`>= 3` flat bars) are pruned when
//        no authoritative session-close boundary is available, while short flat
//        endings (`<= 2` bars) and all-frozen initial windows without a genuine
//        predecessor are preserved (`hasOnlyRepeatedFlatCandles`).
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the canonical `Candle` type.
import type { Candle } from '../core/candleTypes';

// Import the chart sanitization and frozen-window detection helpers under test.
import { hasOnlyRepeatedFlatCandles, sanitizeCandlesForChart } from './chartAdapter';

// Extended test candle type allowing optional `source` and `closed` provenance metadata.
type TestCandle = Candle & {
  source?: 'history' | 'live_candle';
  closed?: boolean;
};

// Baseline Unix timestamp in seconds used across test fixtures.
const baseTime = 1_775_000_000;

// Helper that constructs a non-flat closed REST history candle at `time` around `close`.
const realCandle = (time: number, close = 2_000): TestCandle => ({
  time,
  open: close - 2,
  high: close + 3,
  low: close - 4,
  close,
  volume: 8,
  source: 'history',
  closed: true,
});

// Helper that constructs a 3-bar series:
//   1. `baseTime`: real history candle closing at 2,000
//   2. `baseTime + 60`: flat zero-volume live candle at 2,000
//   3. `baseTime + 120`: non-flat live candle at the session-close boundary
const seriesWithSyntheticCloseBucket = (): TestCandle[] => [
  realCandle(baseTime),
  {
    time: baseTime + 60,
    open: 2_000,
    high: 2_000,
    low: 2_000,
    close: 2_000,
    volume: 0,
    source: 'live_candle',
    closed: false,
  },
  {
    time: baseTime + 120,
    open: 2_000,
    high: 2_010,
    low: 1_995,
    close: 2_008,
    volume: 20,
    source: 'live_candle',
    closed: false,
  },
];

// Verify that clamping at `closedMarketSessionClose: baseTime + 120` removes `baseTime + 120` first, exposing `baseTime + 60` as the terminal synthetic flat live tail to be pruned.
test('clamps to the session-close bucket before pruning the synthetic live tail', () => {
  const result = sanitizeCandlesForChart(seriesWithSyntheticCloseBucket(), {
    timeframe: 'M1',
    closedMarketSessionClose: baseTime + 120,
    pruneSyntheticFlatLiveTail: true,
  });

  // Both `baseTime + 120` (clamped by session close) and `baseTime + 60` (pruned as synthetic flat live tail) are removed.
  assert.deepEqual(result.map((candle) => candle.time), [baseTime]);
});

// Verify that without `pruneSyntheticFlatLiveTail`, clamping at `baseTime + 120` keeps `baseTime` and `baseTime + 60` while dropping `baseTime + 120`.
test('keeps the final in-session bucket and removes every later candle', () => {
  const result = sanitizeCandlesForChart(seriesWithSyntheticCloseBucket(), {
    timeframe: 'M1',
    closedMarketSessionClose: baseTime + 120,
  });

  assert.deepEqual(result.map((candle) => candle.time), [baseTime, baseTime + 60]);
});

// Verify that when an authoritative `closedMarketSessionClose` is used, legitimate repeated flat `source: 'history'` bars inside the session are NOT pruned.
test('authoritative session close preserves legitimate repeated flat in-session history', () => {
  const flatPrice = 45.25;

  // Build a series with 3 identical flat history bars (with volume 5,000) before the session close at `baseTime + 4 * 60`.
  const source: TestCandle[] = [
    realCandle(baseTime, 45),
    ...[1, 2, 3].map((offset) => ({
      time: baseTime + offset * 60,
      open: flatPrice,
      high: flatPrice,
      low: flatPrice,
      close: flatPrice,
      volume: 5_000,
      source: 'history' as const,
      closed: true,
    })),
    realCandle(baseTime + 4 * 60, 46),
  ];

  const result = sanitizeCandlesForChart(source, {
    timeframe: 'M1',
    closedMarketSessionClose: baseTime + 4 * 60,
    pruneSyntheticFlatLiveTail: true,
  });

  // The post-close bar (`baseTime + 240`) is clamped, and all 4 in-session bars (`baseTime`..`baseTime + 180`) are preserved.
  assert.deepEqual(result.map((candle) => candle.time), [
    baseTime,
    baseTime + 60,
    baseTime + 120,
    baseTime + 180,
  ]);
});

// Verify that `closedMarketSessionClose` compares candle timestamps directly against the exclusive close time so non-UTC-midnight broker D1 bars clamp accurately.
test('uses the exclusive backend close directly for broker-aligned daily candles', () => {
  const daily = 24 * 60 * 60;

  // Simulate a broker whose daily rollover occurs at 17:00 rather than 00:00 UTC.
  const brokerRollover = baseTime + 17 * 60 * 60;
  const source = [
    realCandle(brokerRollover),
    realCandle(brokerRollover + daily),
    realCandle(brokerRollover + 2 * daily),
  ];

  assert.deepEqual(
    sanitizeCandlesForChart(source, {
      timeframe: 'D1',
      closedMarketSessionClose: brokerRollover + 2 * daily,
    }).map((candle) => candle.time),
    [brokerRollover, brokerRollover + daily],
  );
});

// Verify that `NaN` or a session-close timestamp older than the entire visible series (`baseTime - 60`) fails open and keeps all bars.
test('fails open for unusable or stale session-close values', () => {
  const source = seriesWithSyntheticCloseBucket();
  const expectedTimes = source.map((candle) => candle.time);

  // `NaN` session close must be ignored.
  assert.deepEqual(
    sanitizeCandlesForChart(source, {
      timeframe: 'M1',
      closedMarketSessionClose: Number.NaN,
    }).map((candle) => candle.time),
    expectedTimes,
  );

  // Session close older than `source[0].time` must fail open instead of returning `[]`.
  assert.deepEqual(
    sanitizeCandlesForChart(source, {
      timeframe: 'M1',
      closedMarketSessionClose: baseTime - 60,
    }).map((candle) => candle.time),
    expectedTimes,
  );
});

// Verify that when neither `closedMarketSessionClose` nor `pruneSyntheticFlatLiveTail` is set, all valid candles pass through unchanged.
test('preserves the normal open or continuous-market series when no close is supplied', () => {
  const source = seriesWithSyntheticCloseBucket();

  assert.deepEqual(
    sanitizeCandlesForChart(source, { timeframe: 'M1' }).map((candle) => candle.time),
    source.map((candle) => candle.time),
  );
});

// Verify that when no authoritative session close is provided, a trailing run of `>= 3` identical flat REST history bars is pruned down to the last real candle.
test('prunes a repeated frozen-price REST suffix with synthetic positive volume', () => {
  const frozenPrice = 1_999.96;
  const source: TestCandle[] = [
    realCandle(baseTime, 2_000),
    ...[1, 2, 3, 4].map((offset) => ({
      time: baseTime + offset * 60,
      open: frozenPrice,
      high: frozenPrice,
      low: frozenPrice,
      close: frozenPrice,
      volume: 7 + (offset % 3),
      source: 'history' as const,
      closed: true,
    })),
  ];

  const result = sanitizeCandlesForChart(source, {
    timeframe: 'M1',
    pruneSyntheticFlatLiveTail: true,
  });

  // All 4 trailing frozen-price history bars are stripped, leaving `[baseTime]`.
  assert.deepEqual(result.map((candle) => candle.time), [baseTime]);
});

// Verify that a short trailing run of only 2 flat history bars is preserved because 1-2 flat bars can occur in legitimate quiet trading.
test('keeps a short flat history ending that can still be legitimate', () => {
  const frozenPrice = 1_999.96;
  const source: TestCandle[] = [
    realCandle(baseTime, 2_000),
    ...[1, 2].map((offset) => ({
      time: baseTime + offset * 60,
      open: frozenPrice,
      high: frozenPrice,
      low: frozenPrice,
      close: frozenPrice,
      volume: 8,
      source: 'history' as const,
      closed: true,
    })),
  ];

  assert.deepEqual(
    sanitizeCandlesForChart(source, {
      timeframe: 'M1',
      pruneSyntheticFlatLiveTail: true,
    }).map((candle) => candle.time),
    source.map((candle) => candle.time),
  );
});

// Verify that `hasOnlyRepeatedFlatCandles` detects a 120-bar all-frozen window so the stream can request older closed-market backfill without deleting the entire window before backfill arrives.
test('detects an all-frozen initial window that needs closed-market backfill', () => {
  // Build 120 identical flat bars at 1,999.96 with no preceding real candle.
  const frozenWindow = Array.from({ length: 120 }, (_, index) => ({
    time: baseTime + (index + 1) * 60,
    open: 1_999.96,
    high: 1_999.96,
    low: 1_999.96,
    close: 1_999.96,
    volume: 7 + (index % 3),
  }));

  // 120 identical flat bars -> `true`; 2 flat bars -> `false`; 1 real bar + 120 flat bars -> `false`.
  assert.equal(hasOnlyRepeatedFlatCandles(frozenWindow), true);
  assert.equal(hasOnlyRepeatedFlatCandles(frozenWindow.slice(0, 2)), false);
  assert.equal(hasOnlyRepeatedFlatCandles([realCandle(baseTime), ...frozenWindow]), false);

  // `sanitizeCandlesForChart` must NOT wipe out an all-frozen window when `repeatedFlatTailStart === 0` (no real predecessor yet).
  assert.equal(
    sanitizeCandlesForChart(frozenWindow, {
      timeframe: 'M1',
      pruneSyntheticFlatLiveTail: true,
    }).length,
    frozenWindow.length,
    'the frontend must not delete the whole window before it has a genuine predecessor',
  );

  // Once a real predecessor (`realCandle(baseTime)`) is prepended via backfill, the 120 frozen bars are pruned cleanly.
  assert.deepEqual(
    sanitizeCandlesForChart([realCandle(baseTime), ...frozenWindow], {
      timeframe: 'M1',
      pruneSyntheticFlatLiveTail: true,
    }).map((candle) => candle.time),
    [baseTime],
  );
});
