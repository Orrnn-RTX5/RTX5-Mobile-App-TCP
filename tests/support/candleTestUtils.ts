// ============================================================================
// FILE: tests/support/candleTestUtils.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides shared candle factories, series invariant assertions, and a mock
//   REST history provider used across the `tests/candle-engine/*.test.ts` suite:
//     1. Timestamp & Candle Factories (`secondsUtc`, `makeCandle`,
//        `makeTrustedHistoryCandle`, `makeBackendLiveCandle`,
//        `buildContiguousHistory`, `cloneCandles`):
//        Quickly construct valid canonical `Candle` objects, closed REST
//        `TrustedHistoryCandle` records, unclosed WebSocket `BackendLiveCandle`
//        snapshots, and multi-bar contiguous history sequences without repeating
//        boilerplate in every test.
//     2. Series Invariant Assertions (`assertNoDuplicateCandleTimes`,
//        `assertValidCandleSeries`, `assertContinuousHistoryLive`,
//        `materializeAndAssertClean`, `normalizeVisibleTimes`):
//        Verify that candle arrays contain no duplicate bucket timestamps, have
//        geometrically valid OHLC values (`high >= max(open, close)`,
//        `low <= min(open, close)`), and remain strictly sorted ascending by
//        `time` after merging REST history with live WebSocket candles.
//     3. Mock REST History Provider (`MockRestHistoryProvider`):
//        Simulates asynchronous REST candle history fetches with programmable
//        queues of success payloads, artificial network delays, `AbortSignal`
//        cancellation, and error failures while recording all incoming requests.
//
//   Note: This is a pure Node.js test-support utility module and does not
//   directly render or run in the mobile UI.
// ============================================================================

// Strict assertion helpers from Node.js used to enforce candle series invariants in tests.
import assert from 'node:assert/strict';

// Core candle domain functions used to step timestamps, validate OHLC geometry, merge history + live series, normalize symbols, and sort/deduplicate bars.
import {
  getExpectedNextCandleTime,
  isStructurallyValidCandle,
  materializeCanonicalHistoryAndLiveCandles,
  normalizeSymbol,
  sortAndDedupeCandles,
} from '../../src/domain/candles/core/candles';

// Provenance types describing the price basis ('bid' | 'ask' | 'mid' | 'last') and closed REST history candles.
import type {
  CandlePriceBasis,
  TrustedHistoryCandle,
} from '../../src/domain/candles/core/candleProvenance';

// Canonical `Candle` shape (`{ time, open, high, low, close, volume }`) used across state and chart pipelines.
import type { Candle } from '../../src/state/tradingState';

// Allows test callers to override any standard `Candle` property or attach extra test metadata fields.
export type CandleOverrides = Partial<Candle> & Record<string, unknown>;

// Shape of a simulated REST history fetch request recorded by `MockRestHistoryProvider`.
export type MockHistoryRequest = {
  // Instrument symbol requested (normalized to uppercase when recorded).
  symbol: string;

  // Candle timeframe string (e.g., 'M1', 'M5', 'H1', 'D1').
  timeframe: string;

  // Optional maximum number of candles requested.
  limit?: number;

  // Optional start timestamp (Unix seconds) for range queries.
  from?: number;

  // Optional end timestamp (Unix seconds) for range queries.
  to?: number;

  // Optional `AbortSignal` used to test request cancellation in flight.
  signal?: AbortSignal;
};

// Internal discriminated union representing a queued response inside `MockRestHistoryProvider`.
type MockRestResponse =
  // Successful REST response returning `candles` after an optional `delayMs` wait.
  | { type: 'history'; candles: Candle[]; delayMs: number }

  // Failed REST response throwing `error` after an optional `delayMs` wait.
  | { type: 'failure'; error: Error; delayMs: number };

// Type representing an active, still-forming candle snapshot received from the backend WebSocket (`source: 'live_candle'`, `closed: false`).
export type BackendLiveCandle = Candle & {
  // Marks this candle as originating from the backend live candle WebSocket stream.
  source: 'live_candle';

  // Live stream snapshots represent the currently forming (unclosed) bucket.
  closed: false;

  // Optional server-reported timeframe tag (e.g., 'M1') carried on the payload.
  serverTimeframe?: string;
};

// Converts a UTC calendar date/time (`monthIndex` is 0-based `0..11`, matching `Date.UTC`) into Unix timestamp seconds.
export const secondsUtc = (
  // Four-digit UTC year (e.g., 2024).
  year: number,

  // Zero-based UTC month index (`0` = January, `3` = April, `11` = December).
  monthIndex: number,

  // Day of the month (`1..31`).
  day: number,

  // UTC hour (`0..23`), defaulting to `0`.
  hour = 0,

  // UTC minute (`0..59`), defaulting to `0`.
  minute = 0,

  // UTC second (`0..59`), defaulting to `0`.
  second = 0,

  // Divide epoch milliseconds from `Date.UTC(...)` by `1000` and floor to whole Unix seconds.
): number => Math.floor(Date.UTC(year, monthIndex, day, hour, minute, second) / 1000);

// Builds a structurally valid `Candle` at `time` (Unix seconds) with consistent OHLCV defaults and optional `overrides`.
export const makeCandle = (time: number, overrides: CandleOverrides = {}): Candle => {
  // Use the caller's numeric `open` if provided; otherwise default to `1.1`.
  const open = typeof overrides.open === 'number' ? overrides.open : 1.1;

  // Use the caller's numeric `close` if provided; otherwise default to `open` (flat bar).
  const close = typeof overrides.close === 'number' ? overrides.close : open;

  // Use the caller's numeric `high` if provided; otherwise default to `Math.max(open, close)` so `high` is never below `open` or `close`.
  const high = typeof overrides.high === 'number' ? overrides.high : Math.max(open, close);

  // Use the caller's numeric `low` if provided; otherwise default to `Math.min(open, close)` so `low` is never above `open` or `close`.
  const low = typeof overrides.low === 'number' ? overrides.low : Math.min(open, close);

  // Return the constructed candle with `...overrides` spread last so custom fields (or intentional negative-test overrides) win.
  return {
    time,
    open,
    high,
    low,
    close,

    // Default `volume` to `10` unless a numeric `overrides.volume` is explicitly supplied.
    volume: typeof overrides.volume === 'number' ? overrides.volume : 10,
    ...overrides,
  };
};

// Builds a closed, authoritative REST history candle (`TrustedHistoryCandle`) at `time` with provenance metadata.
export const makeTrustedHistoryCandle = (
  // Bucket start timestamp in Unix seconds.
  time: number,

  // Optional OHLCV and provenance (`priceBasis`, `serverTimeframe`) overrides.
  overrides: CandleOverrides & {
    priceBasis?: CandlePriceBasis;
    serverTimeframe?: string;
  } = {},
): TrustedHistoryCandle => ({
  // Start from a valid base `Candle` built with `makeCandle`.
  ...makeCandle(time, overrides),

  // Tag the candle as coming from the authoritative REST history endpoint.
  source: 'rest',

  // Mark the historical bucket as permanently closed.
  closed: true,

  // Default `priceBasis` to `'bid'` unless overridden.
  priceBasis: overrides.priceBasis ?? 'bid',

  // Default `serverTimeframe` to `'M1'` unless overridden.
  serverTimeframe: overrides.serverTimeframe ?? 'M1',
});

// Builds an unclosed WebSocket live candle (`BackendLiveCandle`) at `time`.
export const makeBackendLiveCandle = (
  // Bucket start timestamp in Unix seconds.
  time: number,

  // Optional OHLCV and `serverTimeframe` overrides.
  overrides: CandleOverrides & {
    serverTimeframe?: string;
  } = {},
): BackendLiveCandle => ({
  // Start from a valid base `Candle` built with `makeCandle`.
  ...makeCandle(time, overrides),

  // Tag the candle as originating from the backend live candle WebSocket stream.
  source: 'live_candle',

  // Mark the bucket as still open/forming (`closed: false`).
  closed: false,

  // Attach `serverTimeframe` only when explicitly provided as a string.
  ...(typeof overrides.serverTimeframe === 'string' ? { serverTimeframe: overrides.serverTimeframe } : {}),
});

// Shallow-clones each candle in `candles` so mutations in tests or providers never affect the caller's original array.
export const cloneCandles = <TCandle extends Candle>(candles: readonly TCandle[]): TCandle[] =>
  candles.map((candle) => ({ ...candle }));

// Asserts that no two candles in `candles` share the same `time` bucket timestamp.
export const assertNoDuplicateCandleTimes = (
  // Read-only sequence of objects containing at least a `time` property.
  candles: readonly Pick<Candle, 'time'>[],

  // Human-readable series name included in assertion failure messages.
  label = 'candle series',
): void => {
  // Track every timestamp encountered so far.
  const seen = new Set<number>();
  for (const candle of candles) {
    // Fail immediately if `candle.time` was already seen earlier in the array.
    assert.equal(seen.has(candle.time), false, `${label} contains duplicate time ${candle.time}`);

    // Record `candle.time` as seen.
    seen.add(candle.time);
  }
};

// Asserts that `candles` has no duplicate timestamps, every bar has valid OHLCV geometry, and timestamps strictly increase.
export const assertValidCandleSeries = (
  // Candle array to validate.
  candles: readonly Candle[],

  // Human-readable series name included in assertion failure messages.
  label = 'candle series',
): void => {
  // First verify there are no duplicate bucket timestamps.
  assertNoDuplicateCandleTimes(candles, label);

  // Track the previous candle's timestamp to verify strict ascending order.
  let previousTime = -Infinity;
  candles.forEach((candle, index) => {
    // Verify that `candle` has finite positive OHLC values with `high >= max(open, close)` and `low <= min(open, close)`.
    assert.equal(isStructurallyValidCandle(candle), true, `${label}[${index}] has invalid OHLC`);

    // Verify that each candle timestamp is strictly greater than the preceding candle's timestamp.
    assert.ok(candle.time > previousTime, `${label}[${index}] is not strictly sorted by time`);

    // Advance `previousTime` to the current candle's timestamp.
    previousTime = candle.time;
  });
};

// Asserts that concatenating `historyCandles` and `liveCandles` directly produces no duplicate bucket timestamps.
export const assertContinuousHistoryLive = (
  // Historical candle array.
  historyCandles: readonly Candle[],

  // Live candle array.
  liveCandles: readonly Candle[],

  // Timeframe parameter (kept in signature for call-site consistency with materialization helpers).
  _timeframe: string,

  // Human-readable label included in assertion failure messages.
  label = 'history/live',
): void => {
  // Check that the combined history + live sequence has no overlapping timestamps.
  assertNoDuplicateCandleTimes([...historyCandles, ...liveCandles], label);
};

// Asserts continuity, merges `historyCandles` + `liveCandles` into a canonical series, validates the result, and returns it.
export const materializeAndAssertClean = (
  // Historical REST candles.
  historyCandles: Candle[],

  // Live WebSocket candles.
  liveCandles: Candle[],

  // Target timeframe string (e.g., 'M1', 'M5').
  timeframe: string,
): Candle[] => {
  // Ensure `historyCandles` and `liveCandles` have no colliding bucket timestamps before merging.
  assertContinuousHistoryLive(historyCandles, liveCandles, timeframe);

  // Materialize the canonical merged series using production merge logic.
  const materialized = materializeCanonicalHistoryAndLiveCandles(historyCandles, liveCandles, timeframe);

  // Verify the merged series has no duplicates, valid OHLC geometry, and strict ascending order.
  assertValidCandleSeries(materialized);

  // Return the verified canonical candle series to the test.
  return materialized;
};

// Generates `count` consecutive closed `TrustedHistoryCandle` bars starting at `startTime` and stepping by `timeframe`.
export const buildContiguousHistory = (
  // Bucket start time (Unix seconds) of the first generated candle.
  startTime: number,

  // Number of consecutive candles to generate.
  count: number,

  // Timeframe string (e.g., 'M1', 'H1') used by `getExpectedNextCandleTime` to advance each bucket.
  timeframe: string,

  // Optional per-bar callback returning custom `CandleOverrides` for bar `index` at timestamp `time`.
  overrides: (index: number, time: number) => CandleOverrides = () => ({}),
): TrustedHistoryCandle[] => {
  // Accumulator array for the generated trusted history candles.
  const candles: TrustedHistoryCandle[] = [];

  // Current bucket timestamp cursor initialized to `startTime`.
  let time = startTime;
  for (let index = 0; index < count; index += 1) {
    // Build and append the trusted history candle for the current bucket `time`.
    candles.push(makeTrustedHistoryCandle(time, overrides(index, time)));

    // Advance `time` to the exact next bucket boundary for `timeframe`.
    time = getExpectedNextCandleTime(time, timeframe);
  }

  // Return the contiguous array of trusted history candles.
  return candles;
};

// Controllable mock REST history provider that replays queued history/failure responses and logs every request.
export class MockRestHistoryProvider {
  // Chronological log of all `fetchHistory` requests received by this mock instance.
  readonly requests: MockHistoryRequest[] = [];

  // Internal FIFO queue of pre-programmed responses (`history` or `failure`).
  private readonly responses: MockRestResponse[] = [];

  // Enqueues a successful history response returning a clone of `candles` after `delayMs` milliseconds.
  queueHistory(candles: Candle[], delayMs = 0): this {
    this.responses.push({ type: 'history', candles: cloneCandles(candles), delayMs });
    return this;
  }

  // Enqueues a failed response that throws `error` (or `new Error(error)`) after `delayMs` milliseconds.
  queueFailure(error: Error | string = new Error('mock REST failure'), delayMs = 0): this {
    this.responses.push({
      type: 'failure',
      error: typeof error === 'string' ? new Error(error) : error,
      delayMs,
    });

    return this;
  }

  // Simulates an async REST history fetch: logs `request`, honors `delayMs` and `signal`, and resolves or rejects from the queue.
  async fetchHistory(request: MockHistoryRequest): Promise<Candle[]> {
    // Record a copy of the request with its `symbol` normalized (trimmed and uppercased).
    this.requests.push({ ...request, symbol: normalizeSymbol(request.symbol) });

    // Dequeue the oldest pre-programmed response.
    const next = this.responses.shift();

    // If no response was queued, resolve with an empty candle array.
    if (!next) {
      return [];
    }

    // If a positive artificial delay was configured, wait `next.delayMs` before continuing.
    if (next.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, next.delayMs));
    }

    // If the caller's `AbortSignal` was aborted before or during the delay, reject with a standard `AbortError`.
    if (request.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    // If the queued entry is a failure, throw the configured `Error`.
    if (next.type === 'failure') {
      throw next.error;
    }

    // Return a fresh shallow clone of the queued candles so caller mutations cannot corrupt test state.
    return cloneCandles(next.candles);
  }
}

// Sorts and deduplicates `candles`, then returns only their Unix-second bucket timestamps (`number[]`).
export const normalizeVisibleTimes = (candles: Candle[]): number[] =>
  sortAndDedupeCandles(candles).map((candle) => candle.time);

