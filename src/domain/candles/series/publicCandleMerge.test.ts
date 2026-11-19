// ============================================================================
// FILE: src/domain/candles/series/publicCandleMerge.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit test for merging public (guest) candle history bars with live updates.
//   Checks that updating the same time bucket replaces values without double-
//   counting volume, never reopens a finalized (closed) bar, and caps length.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePublicBars } from './publicCandleMerge';

const bar = { time: 100, open: 1, high: 2, low: .5, close: 1.5, volume: 10, closed: false };

// Check bucket replacement, closed-bar finality protection, and max-bar window trimming
test('history/live/repeated fallback bars replace buckets without duplicating volume or reverting finality', () => {
  const live = { ...bar, close: 1.6, volume: 12 };
  assert.deepEqual(mergePublicBars([bar], [live, live]), [live]);
  const final = { ...live, closed: true };
  assert.deepEqual(mergePublicBars([final], [bar]), [final]);
  assert.deepEqual(mergePublicBars([bar], [{ ...bar, time: 40 }, { ...bar, time: 160 }], 2).map(row => row.time), [100, 160]);
});
