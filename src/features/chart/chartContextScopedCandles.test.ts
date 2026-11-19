// =============================================================================
// FILE: chartContextScopedCandles.test.ts
//
// Tests for chartContextScopedCandles.ts. A chart pane can keep ("retain") the last candles it
// drew, as a fallback while new data loads. Those kept candles belong to one "context":
// broker + account + symbol + timeframe. They may only be reused for that exact context. How it
// checks: it runs the real function with one gold (XAUUSD) candle kept from before and looks at
// which candles come back. Rules protected here:
// - after switching symbol, the old symbol's candles are never shown (empty chart instead);
// - for the same context, the kept candles fill the gap while the chart bridge is starting;
// - fresh candles for the current context always win over kept ones.
// =============================================================================

// Test tools and the function under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveContextScopedChartCandles } from './chartContextScopedCandles';

// One gold candle (time in seconds, prices, volume) that the pane kept from before.
const xauTail = {
  time: 1_785_000_000,
  open: 4_384.92,
  high: 4_385.06,
  low: 4_384.71,
  close: 4_384.88,
  volume: 7,
};

// The user switched from gold to AUDCHF and no AUDCHF candles have arrived yet. The result must be
// empty, so gold prices are never drawn on the AUDCHF chart.
test('a newly selected symbol never falls back to retained candles from the previous pane context', () => {
  const candles = resolveContextScopedChartCandles(
    'broker-a:account-1:AUDCHF:M1',
    [],
    {
      contextKey: 'broker-a:account-1:XAUUSD:M1',
      candles: [xauTail],
    },
  );

  assert.deepEqual(candles, []);
});

// Same context, but the fresh list is still empty (for example the chart WebView has just said it
// is ready and data is on its way). The kept gold candle is reused so the chart is not blank.
test('same-context retained candles remain available during a bridge READY race', () => {
  const candles = resolveContextScopedChartCandles(
    'broker-a:account-1:XAUUSD:M1',
    [],
    {
      contextKey: 'broker-a:account-1:XAUUSD:M1',
      candles: [xauTail],
    },
  );

  assert.equal(candles[0], xauTail);
});

// Fresh AUDCHF candles exist, so they are used and the kept gold candle is ignored.
test('current canonical candles always supersede a retained snapshot', () => {
  const audTail = {
    time: xauTail.time,
    open: 0.57322,
    high: 0.57324,
    low: 0.5732,
    close: 0.57321,
    volume: 2,
  };

  const candles = resolveContextScopedChartCandles(
    'broker-a:account-1:AUDCHF:M1',
    [audTail],
    {
      contextKey: 'broker-a:account-1:XAUUSD:M1',
      candles: [xauTail],
    },
  );

  assert.equal(candles[0], audTail);
});
