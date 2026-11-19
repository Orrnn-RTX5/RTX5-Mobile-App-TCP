/**
 * FILE: scripts/verify-candle-cache.ts
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Standalone smoke check for our in-memory OHLC candlestick cache helpers
 *   (`mergeHistoryIntoCandleCache` and `syncMergedCandleCache`) against the
 *   Zustand trading store.
 *   It verifies that:
 *     1. Merging fresh broker candle history heals older bars while keeping
 *        the widest high/low wick extremes of the live bar.
 *     2. Syncing a changed candle series updates the store and returns `true`,
 *        while re-syncing the exact same series is a no-op returning `false`.
 *
 * HOW TO RUN IT:
 *   node ./scripts/run-tsx-cli.js scripts/verify-candle-cache.ts
 *
 * WORDS USED:
 *   - OHLC candle: one time bar containing Open, High, Low, Close prices and Volume.
 *   - M1: 1-minute candlestick interval.
 */

const assert = require('node:assert/strict');

const { useTradingState } = require('../src/state/tradingState');
const {
  mergeHistoryIntoCandleCache,
  syncMergedCandleCache,
} = require('../src/state/candleCache');

// Clears all cached candle maps in the Zustand store before and after the check.
const resetStore = () => {
  useTradingState.setState((state: any) => ({
    ...state,
    candles: {},
  }));
};

// Runs both candle-cache healing and idempotent sync assertions on sample EURUSD M1 candles.
const main = () => {
  resetStore();

  // Case 1: Seed two cached EURUSD M1 bars, merge fresher history, and confirm the latest bar preserves its wider high/low wicks.
  const cachedCandles = [
    { time: 60, open: 1.1, high: 1.15, low: 1.08, close: 1.13, volume: 10 },
    { time: 120, open: 1.13, high: 1.22, low: 1.09, close: 1.2, volume: 12 },
  ];
  const recentHistory = [
    { time: 60, open: 1.1, high: 1.14, low: 1.07, close: 1.12, volume: 15 },
    { time: 120, open: 1.11, high: 1.18, low: 1.1, close: 1.16, volume: 20 },
  ];

  useTradingState.getState().setCandleHistory('EURUSD', 'M1', cachedCandles);
  const healed = mergeHistoryIntoCandleCache('EURUSD', 'M1', recentHistory);

  assert.deepEqual(healed, [
    { time: 60, open: 1.1, high: 1.14, low: 1.07, close: 1.12, volume: 15 },
    { time: 120, open: 1.11, high: 1.22, low: 1.09, close: 1.2, volume: 20 },
  ]);
  assert.deepEqual(useTradingState.getState().candles['EURUSD.M1'], healed);

  // Case 2: Confirm `syncMergedCandleCache` returns `true` when data changes and `false` when already identical.
  const mergedSeries = [
    { time: 60, open: 1.1, high: 1.15, low: 1.08, close: 1.13, volume: 10 },
    { time: 120, open: 1.11, high: 1.21, low: 1.09, close: 1.2, volume: 18 },
    { time: 180, open: 1.2, high: 1.24, low: 1.19, close: 1.23, volume: 4 },
  ];

  useTradingState.getState().setCandleHistory('EURUSD', 'M1', recentHistory);
  assert.equal(syncMergedCandleCache('EURUSD', 'M1', mergedSeries), true);
  assert.deepEqual(useTradingState.getState().candles['EURUSD.M1'], mergedSeries);
  assert.equal(syncMergedCandleCache('EURUSD', 'M1', mergedSeries), false);

  console.log('verify-candle-cache: ok');
};

// Run the verification and always reset the store afterward.
try {
  main();
} finally {
  resetStore();
}
