// ============================================================================
// FILE: src/domain/candles/core/candleProvenance.test.ts
// WHAT THIS FILE DOES:
//   Unit tests for `src/domain/candles/core/candleProvenance.ts` and timeframe
//   bucket stepping in `src/domain/candles/core/candles.ts`, verifying that:
//     1. `splitRestHistoryCandles` treats an unmarked final REST candle as the
//        active/forming `currentCandle` while marking earlier candles as closed
//        trusted REST history.
//     2. `splitRestHistoryCandles` includes the final REST candle in
//        `closedHistory` (and sets `currentCandle` to `null`) when that candle
//        carries an explicit `closed: true` flag.
//     3. All supported chart timeframes (`M1` through `MN1`) normalize and step
//        bucket timestamps accurately.
//     4. Daily (`D1`) bucket stepping stays strictly UTC calendar-based so
//        weekend gaps between Friday and Monday remain explicit.
//     5. Live candles sharing the same timestamp as a trusted REST candle are
//        routed to `currentCandle` and never overwrite trusted REST history.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import timeframe normalization and next-bucket timestamp helpers under test.
import { getExpectedNextCandleTime, normalizeTimeframe } from './candles';

// Import the REST history splitter function under test.
import { splitRestHistoryCandles } from './candleProvenance';

// Import the `TrustedHistoryCandle` type for constructing typed test fixtures.
import type { TrustedHistoryCandle } from './candleProvenance';

// Import the canonical `Candle` type.
import type { Candle } from '../../../state/tradingState';

// Reference UTC timestamp (2024-04-22T00:00:00Z, a Monday at 00:00 UTC) aligned to intraday and daily boundaries.
const BASE_TIME = 1713744000;

// Helper that builds a flat OHLCV test candle at `time` with optional explicit `closed` metadata.
const makeCandle = (time: number, close: number = 1.1, closed?: boolean): Candle & { closed?: boolean } => ({
  // Unix timestamp in seconds at the start of the candle bucket.
  time,

  // Set open equal to `close` for a simple valid flat candle.
  open: close,

  // Set high equal to `close` so `high >= open/close/low` holds.
  high: close,

  // Set low equal to `close` so `low <= open/close/high` holds.
  low: close,

  // Closing price of the test candle.
  close,

  // Fixed positive tick volume for test fixtures.
  volume: 10,

  // Attach `closed` only when explicitly passed so undefined means "unmarked".
  ...(closed === undefined ? {} : { closed }),
});

// Verify that when the backend returns REST candles without `closed` flags, all bars except the last become `closedHistory` and the last bar becomes `currentCandle`.
test('splitRestHistoryCandles treats the unmarked last REST candle as current/forming', () => {
  // Split 3 consecutive M1 candles (timestamps 60, 120, 180) with no explicit `closed` property.
  const { closedHistory, currentCandle } = splitRestHistoryCandles(
    [makeCandle(60, 1.1), makeCandle(120, 1.2), makeCandle(180, 1.3)],
    'M1',
    'bid',
  );

  // Earlier bars (60, 120) must be classified as closed trusted history.
  assert.deepEqual(closedHistory.map((candle) => candle.time), [60, 120]);

  // The final unmarked bar (180) must be separated as the still-forming `currentCandle`.
  assert.equal(currentCandle?.time, 180);

  // Trusted history bars must be stamped with `source: 'rest'` and `closed: true`.
  assert.equal(closedHistory[0].source, 'rest');
  assert.equal(closedHistory[0].closed, true);
});

// Verify that when the final REST candle explicitly carries `closed: true`, it is included in `closedHistory` and `currentCandle` is `null`.
test('splitRestHistoryCandles accepts an explicitly closed last REST candle', () => {
  // Pass two M1 bars where the final bar at 120 is explicitly marked `closed: true`.
  const { closedHistory, currentCandle } = splitRestHistoryCandles(
    [makeCandle(60, 1.1), makeCandle(120, 1.2, true)],
    'M1',
    'bid',
  );

  // Both bars (60 and 120) must be retained in `closedHistory`.
  assert.deepEqual(closedHistory.map((candle) => candle.time), [60, 120]);

  // No forming candle remains because the last bar was explicitly closed.
  assert.equal(currentCandle, null);
});

// Verify that every supported timeframe (including the `'MN1'` alias for `'MN'`) normalizes and validates bucket alignment in `splitRestHistoryCandles`.
test('splitRestHistoryCandles supports all chart timeframes including MN1 alias', () => {
  // List of all chart timeframe codes including `'MN1'`.
  const timeframes = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN1'];

  // Iterate over each timeframe and verify two consecutive closed bars pass provenance validation.
  for (const timeframe of timeframes) {
    // Normalize the timeframe (e.g., `'MN1'` -> `'MN'`).
    const normalizedTimeframe = normalizeTimeframe(timeframe);

    // Compute the next bucket start timestamp after `BASE_TIME`.
    const nextTime = getExpectedNextCandleTime(BASE_TIME, normalizedTimeframe);

    // Split two explicitly closed bars at `BASE_TIME` and `nextTime`.
    const { closedHistory } = splitRestHistoryCandles(
      [
        makeCandle(BASE_TIME, 1.1, true),
        makeCandle(nextTime, 1.2, true),
      ],
      normalizedTimeframe,
      'bid',
    );

    // Both bars must pass bucket alignment and appear in `closedHistory` with the normalized `serverTimeframe`.
    assert.equal(closedHistory.length, 2, timeframe);
    assert.equal(closedHistory[0].serverTimeframe, normalizedTimeframe);
  }
});

// Verify that `getExpectedNextCandleTime` advances `D1` by one calendar day (Friday -> Saturday) rather than skipping weekends.
test('D1 bucket stepping stays calendar-based so backend weekend gaps remain explicit', () => {
  // 2024-04-19T00:00:00Z (Friday 00:00 UTC).
  const fridayOpen = 1713484800;

  // 2024-04-20T00:00:00Z (Saturday 00:00 UTC).
  const saturdayOpen = 1713571200;

  // Confirm the next expected D1 bucket after Friday 00:00 UTC is Saturday 00:00 UTC.
  assert.equal(getExpectedNextCandleTime(fridayOpen, 'D1'), saturdayOpen);
});

// Verify that a `source: 'live_candle'` bar at the same timestamp as a `TrustedHistoryCandle` does not overwrite the trusted close price in `closedHistory`.
test('splitRestHistoryCandles does not let same-time live data rewrite trusted REST history', () => {
  // Construct a trusted closed REST candle at timestamp 120 with close 1.1.
  const trusted: TrustedHistoryCandle = {
    ...makeCandle(120, 1.1),
    source: 'rest',
    closed: true,
    priceBasis: 'bid',
    serverTimeframe: 'M1',
  };

  // Construct a live forming candle at the same timestamp 120 with close 1.5.
  const live: Candle & { source: 'live_candle'; closed: false } = {
    ...makeCandle(120, 1.5),
    source: 'live_candle',
    closed: false,
  };

  // Run `splitRestHistoryCandles` on the pair.
  const { closedHistory, currentCandle } = splitRestHistoryCandles([trusted, live], 'M1', 'bid');

  // `closedHistory` must retain the single trusted REST bar with close 1.1, while `currentCandle` holds the live 1.5 bar.
  assert.equal(closedHistory.length, 1);
  assert.equal(closedHistory[0].close, 1.1);
  assert.equal(currentCandle?.close, 1.5);
});
