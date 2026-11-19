// =============================================================================
// FILE: chartStabilityTestUtils.ts
//
// Helpers for the chart tests (not used by the app itself). They make test candles, check that
// candle lists are valid, fake the server (history requests and live price stream), and read the
// chart screen's source code as text for tests that check it. A candle is one bar of the chart:
// time, open, high, low, close and volume. Pieces in order:
// - types for fake requests, ticks and live candles;
// - makeCandle, makeTrustedHistoryCandle, makeBackendLiveCandle: build test candles;
// - assertNoDuplicateCandleTimes, assertValidCandleSeries, assertNoSplitHistoryLiveSeries: checks
//   that fail the test when a candle list is broken;
// - cloneCandles, MockRestHistoryProvider, MockWebSocketQuoteStream, materializeSortedSeries:
//   fake server parts and list helpers;
// - readChartScreenSource, extractFunctionBody, assertSourceContains: read and search source code.
// Used by the chart test files.
// =============================================================================

// Node's test checks, file reading, and path building.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Candle helpers and types from the app's candle code.
import {
  isStructurallyValidCandle,
  normalizeSymbol,
  sortAndDedupeCandles,
} from '../../../domain/candles/core/candles';
import type { CandlePriceBasis, TrustedHistoryCandle } from '../../../domain/candles/core/candleProvenance';
import type { Candle } from '../../../state/tradingState';

/**
 * Fields a test wants to set on a test candle (any field, including extra ones).
 */
export type CandleOverrides = Partial<Candle> & Record<string, unknown>;

/**
 * One history request the fake server received: symbol, timeframe and optional limit / time range.
 */
export type MockHistoryRequest = {
  symbol: string;
  timeframe: string;
  limit?: number;
  from?: number;
  to?: number;
};

/**
 * One fake live price: symbol, bid (sell price), ask (buy price), last price and time.
 */
export type MockQuoteTick = {
  symbol: string;
  bid?: number;
  ask?: number;
  last?: number;
  timestamp: number;
};

// A queued fake server answer: candles, or a failure.
type MockRestResponse =
  | { type: 'history'; candles: Candle[] }
  | { type: 'failure'; error: Error };

// A function that receives fake live prices.
type MockQuoteListener = (tick: MockQuoteTick) => void;

/**
 * A candle as sent live by the server: still forming (not closed), marked as a live candle.
 */
export type BackendLiveCandle = Candle & {
  source: 'live_candle';
  closed: false;
  serverTimeframe?: string;
};

/**
 * Builds a test candle at a time. Defaults: open 1.1, close equal to open, high / low around them,
 * volume 10. Any given field replaces the default.
 */
export const makeCandle = (
  time: number,
  overrides: CandleOverrides = {},
): Candle => {
  const open = typeof overrides.open === 'number' ? overrides.open : 1.1;
  const close = typeof overrides.close === 'number' ? overrides.close : open;
  const high = typeof overrides.high === 'number' ? overrides.high : Math.max(open, close);
  const low = typeof overrides.low === 'number' ? overrides.low : Math.min(open, close);

  return {
    time,
    open,
    high,
    low,
    close,
    volume: typeof overrides.volume === 'number' ? overrides.volume : 10,
    ...overrides,
  };
};

/**
 * Builds a closed history candle as if it came from the server (bid prices, M1 timeframe by
 * default).
 */
export const makeTrustedHistoryCandle = (
  time: number,
  overrides: CandleOverrides & {
    priceBasis?: CandlePriceBasis;
    serverTimeframe?: string;
  } = {},
): TrustedHistoryCandle => ({
  ...makeCandle(time, overrides),
  source: 'rest',
  closed: true,
  priceBasis: overrides.priceBasis ?? 'bid',
  serverTimeframe: overrides.serverTimeframe ?? 'M1',
});

/**
 * Builds a still-forming live candle as if it came from the server.
 */
export const makeBackendLiveCandle = (
  time: number,
  overrides: CandleOverrides & {
    serverTimeframe?: string;
  } = {},
): BackendLiveCandle => ({
  ...makeCandle(time, overrides),
  source: 'live_candle',
  closed: false,

  // Add the server timeframe only when the test gives one.
  ...(typeof overrides.serverTimeframe === 'string' ? { serverTimeframe: overrides.serverTimeframe } : {}),
});

/**
 * Fails the test when two candles share the same time. The label names the list in the message.
 */
export const assertNoDuplicateCandleTimes = (
  candles: readonly Pick<Candle, 'time'>[],
  label: string = 'candle series',
): void => {
  const seen = new Set<number>();
  for (const candle of candles) {
    assert.equal(
      seen.has(candle.time),
      false,
      `${label} contains duplicate candle time ${candle.time}`,
    );

    seen.add(candle.time);
  }
};

/**
 * Fails the test when a candle list has doubles, a broken candle (for example high below low), or
 * is not sorted from old to new.
 */
export const assertValidCandleSeries = (
  candles: readonly Candle[],
  label: string = 'candle series',
): void => {
  assertNoDuplicateCandleTimes(candles, label);

  let previousTime = -Infinity;
  candles.forEach((candle, index) => {
    assert.equal(
      isStructurallyValidCandle(candle),
      true,
      `${label}[${index}] has invalid OHLC`,
    );

    assert.ok(
      candle.time > previousTime,
      `${label}[${index}] is not strictly sorted by time`,
    );

    previousTime = candle.time;
  });
};

/**
 * Fails the test when the history candles and the live candles share a time (the same bar would be
 * drawn twice). The timeframe is accepted but not used.
 */
export const assertNoSplitHistoryLiveSeries = (
  historyCandles: readonly Candle[],
  liveCandles: readonly Candle[],
  _timeframe: string,
  label: string = 'history/live series',
): void => {
  assertNoDuplicateCandleTimes([...historyCandles, ...liveCandles], label);
};

/**
 * Copies each candle, so a test cannot change the original list by accident.
 */
export const cloneCandles = <TCandle extends Candle>(candles: readonly TCandle[]): TCandle[] =>
  candles.map((candle) => ({ ...candle }));

/**
 * A fake history server. Tests queue answers (candles or failures); each request takes the next
 * answer in order and is recorded.
 */
export class MockRestHistoryProvider {
  readonly requests: MockHistoryRequest[] = [];

  private readonly responses: MockRestResponse[] = [];

  // Queue a list of candles as the next answer.
  queueHistory(candles: Candle[]): this {
    this.responses.push({ type: 'history', candles: cloneCandles(candles) });
    return this;
  }

  // Queue a failure as the next answer.
  queueFailure(error: Error | string = new Error('mock REST failure')): this {
    this.responses.push({
      type: 'failure',
      error: typeof error === 'string' ? new Error(error) : error,
    });

    return this;
  }

  // Answer a request: record it, then return the next queued candles, throw the queued error, or
  // return an empty list when nothing is queued.
  async fetchHistory(request: MockHistoryRequest): Promise<Candle[]> {
    this.requests.push({ ...request });
    const next = this.responses.shift();
    if (!next) {
      return [];
    }

    if (next.type === 'failure') {
      throw next.error;
    }

    return cloneCandles(next.candles);
  }
}

/**
 * A fake live price stream. Tests subscribe per symbol, send ticks, and can disconnect /
 * reconnect.
 */
export class MockWebSocketQuoteStream {
  private readonly listenersBySymbol = new Map<string, Set<MockQuoteListener>>();

  private connected = true;

  // Listen to one symbol (names are cleaned first). Returns a function that stops listening.
  subscribe(symbol: string, listener: MockQuoteListener): () => void {
    const normalizedSymbol = normalizeSymbol(symbol);
    const listeners = this.listenersBySymbol.get(normalizedSymbol) ?? new Set<MockQuoteListener>();
    listeners.add(listener);
    this.listenersBySymbol.set(normalizedSymbol, listeners);

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        this.listenersBySymbol.delete(normalizedSymbol);
      }
    };
  }

  // Simulate a lost and a restored connection.
  disconnect(): void {
    this.connected = false;
  }

  reconnect(): void {
    this.connected = true;
  }

  // Send a tick to the listeners of its symbol. Returns how many listeners got it (0 while
  // disconnected or when nobody listens).
  emit(tick: MockQuoteTick): number {
    if (!this.connected) {
      return 0;
    }

    const normalizedSymbol = normalizeSymbol(tick.symbol);
    const listeners = this.listenersBySymbol.get(normalizedSymbol);
    if (!listeners) {
      return 0;
    }

    const normalizedTick = { ...tick, symbol: normalizedSymbol };
    listeners.forEach((listener) => listener(normalizedTick));

    return listeners.size;
  }
}

/**
 * Joins candle lists into one copy, sorted by time with doubles removed.
 */
export const materializeSortedSeries = (...series: readonly Candle[][]): Candle[] =>
  sortAndDedupeCandles(series.flat().map((candle) => ({ ...candle })));

/**
 * Reads the chart screen's source file as text. It tries two folders so tests work from the app
 * folder or from the folder above it.
 */
export const readChartScreenSource = (): string => {
  const candidates = [
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    resolve(process.cwd(), 'rtx5-app/src/features/chart/ChartScreen.native.tsx'),
  ];

  const filePath = candidates.find((candidate) => existsSync(candidate));
  assert.ok(filePath, 'ChartScreen.native.tsx was not found from the test working directory');

  return readFileSync(filePath, 'utf8');
};

/**
 * Finds a function by name in source text and returns the code between its outer braces, by
 * counting opening and closing braces. Fails the test when the function is missing or not closed.
 */
export const extractFunctionBody = (source: string, functionName: string): string => {
  const functionStart = source.indexOf(`function ${functionName}(`);
  assert.notEqual(functionStart, -1, `function ${functionName} was not found`);

  const openBrace = source.indexOf('{', functionStart);
  assert.notEqual(openBrace, -1, `function ${functionName} has no opening brace`);

  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace + 1, index);
      }
    }
  }

  assert.fail(`function ${functionName} body was not closed`);
};

/**
 * Fails the test when the source text does not match the pattern.
 */
export const assertSourceContains = (
  source: string,
  pattern: RegExp,
  label: string,
): void => {
  assert.match(source, pattern, label);
};
