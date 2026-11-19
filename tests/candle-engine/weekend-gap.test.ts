// ============================================================================
// FILE: tests/candle-engine/weekend-gap.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for daily (D1) forex/market weekend closures between Friday and
//   Monday. Verifies bucket gap counting across Saturday/Sunday and confirms
//   that merging Friday history with Monday live data never invents fake
//   weekend bars.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { getBucketGapCount, getExpectedNextCandleTime } from '../../src/domain/candles/core/candles';
import { materializeCanonicalHistoryAndLiveCandles } from '../../src/domain/candles/core/candles';
import { resolveVisibleSeriesMode } from '../../src/domain/candles/ws/liveCandlesEnginePolicy';
import {
  assertNoDuplicateCandleTimes,
  makeBackendLiveCandle,
  makeTrustedHistoryCandle,
  secondsUtc,
} from '../support/candleTestUtils';

// Checks that daily bucket math counts the 3 calendar days between Friday and Monday accurately
test('D1 Friday-to-Monday market gap preserves missing UTC daily buckets', () => {
  const friday = secondsUtc(2024, 3, 19, 0, 0, 0);
  const saturday = secondsUtc(2024, 3, 20, 0, 0, 0);
  const monday = secondsUtc(2024, 3, 22, 0, 0, 0);

  assert.equal(getExpectedNextCandleTime(friday, 'D1'), saturday);
  assert.equal(getBucketGapCount(friday, monday, 'D1'), 3);
});

// Checks that Friday closed history plus Monday live candle merges cleanly without fabricating weekend bars
test('daily weekend rollover merges without fabricating Saturday or Sunday candles', () => {
  const friday = secondsUtc(2024, 3, 19, 0, 0, 0);
  const monday = secondsUtc(2024, 3, 22, 0, 0, 0);
  const history = [makeTrustedHistoryCandle(friday, { serverTimeframe: 'D1' })];
  const live = [makeBackendLiveCandle(monday, { serverTimeframe: 'D1' })];

  assert.equal(resolveVisibleSeriesMode(history, live, history, 'D1'), 'merged');

  const visible = materializeCanonicalHistoryAndLiveCandles(history, live, 'D1');
  assert.deepEqual(visible.map((candle) => candle.time), [friday, monday]);
  assertNoDuplicateCandleTimes(visible);
});
