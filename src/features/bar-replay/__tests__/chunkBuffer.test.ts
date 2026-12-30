import test from 'node:test';
import assert from 'node:assert/strict';
import { ReplayChunkBuffer } from '../chunkBuffer';
import type { ReplayCandle, ReplayHistoryFetcher } from '../types';

function makeM1Bars(startSec: number, count: number, stepSec = 60): ReplayCandle[] {
  const out: ReplayCandle[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = startSec + i * stepSec;
    const p = 100 + i * 0.1;
    out.push({ time: t, open: p, high: p + 0.5, low: p - 0.5, close: p + 0.2, volume: 10 });
  }
  return out;
}

test('ReplayChunkBuffer hydrates synchronously from seed bars (>=60 M1) and bridges weekend gaps', () => {
  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async () => [],
  };

  // 80 bars before weekend, then a 48-hour gap, then 20 bars after weekend
  const preWeekend = makeM1Bars(1_700_000_000, 80, 60);
  const gapStart = preWeekend[preWeekend.length - 1].time;
  const postWeekend = makeM1Bars(gapStart + 48 * 3_600, 20, 60);
  const allSeeds = [...preWeekend, ...postWeekend];

  const buffer = new ReplayChunkBuffer({
    symbol: 'EURUSD',
    baseTimeframe: 'M1',
    fetcher,
    nowSecProvider: () => postWeekend[postWeekend.length - 1].time + 3600,
    retryDelaysMs: [0],
  });

  const hydrated = buffer.tryHydrateFromSeed(gapStart, allSeeds, 500);
  assert.ok(hydrated !== null);
  assert.equal(hydrated.hydratedFromSeed, true);
  assert.equal(hydrated.actualCursorSec, gapStart);

  // Stepping forward 60s across a 48h weekend gap snaps directly to the first post-weekend bar!
  const slice = buffer.getNextStepSlice(gapStart, 60);
  assert.equal(slice.bars.length, 1);
  assert.equal(slice.bars[0].time, postWeekend[0].time);
  assert.equal(slice.nextCursorSec, postWeekend[0].time);

  buffer.dispose();
});

test('ReplayChunkBuffer warmup fallback retries with from+to when broker ignores to-only', async () => {
  const history = makeM1Bars(1_700_000_000, 200, 60);
  const targetCursor = history[100].time;
  const calls: Array<{ from?: number; to?: number; limit?: number }> = [];

  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) => {
      calls.push({ from: opts.from, to: opts.to, limit: opts.limit });
      // Simulate broker ignoring `to` when `from` is absent by returning only latest bars (> targetCursor)
      if (opts.from === undefined && opts.to === targetCursor) {
        return history.slice(150);
      }
      return history.filter(
        (b) =>
          (opts.from === undefined || b.time >= opts.from) &&
          (opts.to === undefined || b.time <= opts.to),
      );
    },
  };

  const buffer = new ReplayChunkBuffer({
    symbol: 'XAUUSD',
    baseTimeframe: 'M1',
    fetcher,
    nowSecProvider: () => history[history.length - 1].time + 60,
    retryDelaysMs: [0],
  });

  const result = await buffer.loadInitialWindow(targetCursor, 200, { awaitForwardBuffer: false });
  assert.equal(result.actualCursorSec, targetCursor);
  assert.equal(result.clampedToEarliest, false);
  // First call was to-only, second call retried with bounded from + to!
  assert.equal(calls[0].from, undefined);
  assert.ok(calls[1].from !== undefined && calls[1].to === targetCursor);

  buffer.dispose();
});

test('ReplayChunkBuffer enforces bounded memory cap (70% behind cursor) and strict earlier-history clamp', async () => {
  const full = makeM1Bars(1_700_000_000, 900, 60);
  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (_opts) => {
      // Malicious/noisy server returns future bars beyond opts.to — buffer must strictly filter!
      return full.slice();
    },
  };

  const buffer = new ReplayChunkBuffer({
    symbol: 'GBPUSD',
    baseTimeframe: 'M1',
    fetcher,
    maxCachedBars: 500, // floor is 500
    nowSecProvider: () => full[full.length - 1].time + 60,
    retryDelaysMs: [0],
  });

  const cut = full[600].time;
  const hydrated = buffer.tryHydrateFromSeed(cut, full, 200);
  assert.ok(hydrated !== null);
  assert.ok(buffer.getSize() <= 500);

  // Earlier history must strictly exclude bars > cursor
  const earlier = await buffer.loadEarlierHistory(buffer.getEarliestBufferedTimeSec()!, cut);
  assert.ok(earlier.every((b) => b.time <= cut));

  buffer.dispose();
});

test('ReplayChunkBuffer does not skip middle bars when server caps forward chunk at fetchLimit', async () => {
  // 3,200 M1 bars (~2.2 days, fits inside 1 single 3-day M1 window!)
  const full = makeM1Bars(1_700_000_000, 3_200, 60);
  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) => {
      const matching = full.filter(
        (b) =>
          (opts.from === undefined || b.time >= opts.from) &&
          (opts.to === undefined || b.time <= opts.to),
      );
      return opts.limit !== undefined ? matching.slice(0, opts.limit) : matching;
    },
  };

  const buffer = new ReplayChunkBuffer({
    symbol: 'EURUSD',
    baseTimeframe: 'M1',
    fetcher,
    nowSecProvider: () => full[full.length - 1].time,
    retryDelaysMs: [0],
  });

  // Seed with first 100 bars only
  const cut = full[99].time;
  const hydrated = buffer.tryHydrateFromSeed(cut, full.slice(0, 100), 60);
  assert.ok(hydrated !== null);

  // Request 2,500 bars ahead -> first fetch gets 1,500 bars (capped at REPLAY_INITIAL_FORWARD_LIMIT),
  // second fetch MUST continue from bar 1,600 (NOT jump past the 3-day windowEnd!)
  await buffer.ensureForwardBuffer(cut, 2_500);

  const remaining = buffer.getRemainingBarsAhead(cut);
  assert.ok(remaining >= 2_500, `expected >= 2500 bars ahead without gaps, got ${remaining}`);

  // Verify contiguous step progression across the 1,500-bar boundary (index 1,599 -> 1,600)
  const sliceAtBoundary = buffer.getNextStepSlice(full[1_599].time, 60);
  assert.equal(sliceAtBoundary.bars.length, 1);
  assert.equal(sliceAtBoundary.bars[0].time, full[1_600].time);

  buffer.dispose();
});

test('ReplayChunkBuffer resets cursor bounds when evictToMemoryCap drops head or tail bars', async () => {
  const full = makeM1Bars(1_700_000_000, 1_400, 60);
  let fetchCalls = 0;
  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) => {
      fetchCalls += 1;
      return full.filter(
        (b) =>
          (opts.from === undefined || b.time >= opts.from) &&
          (opts.to === undefined || b.time <= opts.to),
      );
    },
  };

  const buffer = new ReplayChunkBuffer({
    symbol: 'EURUSD',
    baseTimeframe: 'M1',
    fetcher,
    maxCachedBars: 500,
    nowSecProvider: () => full[full.length - 1].time + 60,
    retryDelaysMs: [0],
  });

  // Seed with 1,400 bars centered around index 450 -> evictToMemoryCap drops BOTH front and tail!
  const cut = full[450].time;
  const hydrated = buffer.tryHydrateFromSeed(cut, full, 200);
  assert.ok(hydrated !== null);
  assert.equal(buffer.getSize(), 500);

  const latestAfterEvict = buffer.getLatestBufferedTimeSec()!;
  assert.ok(latestAfterEvict < full[full.length - 1].time, 'tail bars should have been evicted');

  // Forward fetch must resume from the retained tail (not skip past evicted tail bars)
  await buffer.ensureForwardBuffer(latestAfterEvict, 50);
  assert.ok(fetchCalls >= 1, 'evicted tail must allow forward refilling');
  assert.ok(buffer.getLatestBufferedTimeSec()! > latestAfterEvict);

  buffer.dispose();
});
