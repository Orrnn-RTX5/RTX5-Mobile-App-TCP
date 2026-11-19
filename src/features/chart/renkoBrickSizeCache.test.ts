// =============================================================================
// FILE: renkoBrickSizeCache.test.ts
//
// Tests the Renko brick size cache (renkoBrickSizeCache.ts). Renko is a chart type made of
// equal-size "bricks" instead of time-based candles. The brick size is worked out from recent
// price movement (ATR, the average true range) and rounded to the symbol's price step. If the size
// changed every time new candles arrive, the whole Renko chart would jump. So the first good size
// is remembered per broker session, symbol, timeframe and price step, and every chart surface
// reuses it.
//
// How it checks: it runs the real function with fake candle histories and compares the size.
// =============================================================================

// Test tools and the function under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveStableRenkoBrickSize } from './renkoBrickSizeCache';

// Makes 16 one-minute candles around price 100, each with the given high-low range. A bigger range
// means a bigger brick size.
const makeHistory = (range: number) => Array.from({ length: 16 }, (_, index) => ({
  time: 1_775_000_000 + index * 60,
  open: 100,
  high: 100 + range / 2,
  low: 100 - range / 2,
  close: 100,
  volume: 1,
}));

// The first history gives a size of 0.2, and a later, wilder history in the same context still
// gets 0.2. A different broker session (scope key) does not share the size and gets its own (2).
test('shares one stable ATR size per broker symbol timeframe and price grid', () => {
  // One chart context: scope key (broker session), symbol, timeframe and price step.
  const base = {
    scopeKey: 'renko-cache-stable-a',
    symbol: 'EURUSD',
    timeframe: 'M1',
    displayDecimals: 2,
    minimumPriceIncrement: 0.05,
  } as const;

  // First call: a calm history gives 0.2, which is now remembered.
  assert.equal(resolveStableRenkoBrickSize({ ...base, candles: makeHistory(0.2) }), 0.2);

  // Second call in the same context: the remembered 0.2 is reused.
  assert.equal(
    resolveStableRenkoBrickSize({ ...base, candles: makeHistory(2) }),
    0.2,
    'the same chart context must reuse the established grid across surfaces',
  );

  // Another broker session: its own size is worked out.
  assert.equal(
    resolveStableRenkoBrickSize({ ...base, scopeKey: 'renko-cache-stable-b', candles: makeHistory(2) }),
    2,
    'broker-session scopes must not share a grid',
  );
});

// When the history is completely flat, the size falls back to one price step (0.05). This fallback
// is not remembered, so once real movement arrives the size is worked out again (1).
test('does not permanently cache the one-tick fallback from flat history', () => {
  const base = {
    scopeKey: 'renko-cache-flat',
    symbol: 'FLAT',
    timeframe: 'M5',
    displayDecimals: 2,
    minimumPriceIncrement: 0.05,
  } as const;

  assert.equal(resolveStableRenkoBrickSize({ ...base, candles: makeHistory(0) }), 0.05);
  assert.equal(resolveStableRenkoBrickSize({ ...base, candles: makeHistory(1) }), 1);
});

