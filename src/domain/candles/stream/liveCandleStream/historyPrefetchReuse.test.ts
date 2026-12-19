// ============================================================================
// FILE: src/domain/candles/stream/liveCandleStream/historyPrefetchReuse.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract test verifying that chart history preloading checks the
//   in-memory candle cache warmed up on the Quotes tab before making a second
//   redundant REST network request for the same symbol and timeframe.
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  'src/domain/candles/stream/liveCandleStream/historyFetching.ts',
  'utf8',
);

// Verify prefetch logic reads memory cache and returns early when enough candles are already loaded
test('completed Quotes warm-up is reused before another candle REST prefetch', () => {
  const start = source.indexOf('export const runPrefetchHistory');
  const end = source.indexOf('\n};', start);
  const prefetchSource = source.slice(start, end);

  const memoryRead = prefetchSource.indexOf(
    'candleMemoryCache.peekCommittedHistoryLength(normalizedSymbol, normalizedTimeframe)',
  );

  const networkRead = prefetchSource.indexOf(
    'const prefetch = manager.fetchHistory(',
  );

  assert.ok(memoryRead >= 0, 'prefetch must inspect the exact symbol/timeframe memory seed');
  assert.ok(networkRead > memoryRead, 'memory reuse must happen before a second REST request is created');
  assert.match(
    prefetchSource,
    /if \(memorySeedLength >= requestedLimit\) \{\s*return Promise\.resolve\(memorySeedLength\);\s*\}/,
  );
});
