import assert from 'node:assert/strict';
import { test } from 'node:test';

import { candleMemoryCache } from '../candleMemoryCache';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../../../../state/activeBrokerSession';
import { hasLiveEdgeHistoryGap, isStaleHistorySeed } from './helpers';
import { LiveCandleStreamManager } from './manager';
import type { CandleHistoryFetcher } from './historyFetching';
import type { StreamEntry } from './types';

const M1 = 60;
const base = 1_000_000 * M1;

test('no gap when the live bucket is the one immediately after history', () => {
  // history closed at base, live opens base + 1 bucket → contiguous.
  assert.equal(hasLiveEdgeHistoryGap(base, base + M1, 'M1'), false);
});

test('no gap when the live bucket overlaps the history boundary', () => {
  assert.equal(hasLiveEdgeHistoryGap(base, base, 'M1'), false);
  assert.equal(hasLiveEdgeHistoryGap(base, base - M1, 'M1'), false);
});

test('gap when one whole bucket is missing between history and live', () => {
  // history closed at base, live opens base + 2 buckets → base + 1 is missing.
  assert.equal(hasLiveEdgeHistoryGap(base, base + 2 * M1, 'M1'), true);
});

test('gap when several buckets are missing (stale prefetch)', () => {
  assert.equal(hasLiveEdgeHistoryGap(base, base + 5 * M1, 'M1'), true);
});

test('respects timeframe step (M5)', () => {
  const M5 = 5 * 60;
  const b = 2_000_000 * M5;
  assert.equal(hasLiveEdgeHistoryGap(b, b + M5, 'M5'), false); // next bucket
  assert.equal(hasLiveEdgeHistoryGap(b, b + 2 * M5, 'M5'), true); // one missing

  // A sub-bucket difference smaller than one M5 step is not a whole-bar gap.
  assert.equal(hasLiveEdgeHistoryGap(b, b + 60, 'M5'), false);
});

test('returns false on missing inputs', () => {
  assert.equal(hasLiveEdgeHistoryGap(null, base + 5 * M1, 'M1'), false);
  assert.equal(hasLiveEdgeHistoryGap(base, null, 'M1'), false);
  assert.equal(hasLiveEdgeHistoryGap(base, undefined, 'M1'), false);
  assert.equal(hasLiveEdgeHistoryGap(base, Number.NaN, 'M1'), false);
});

const M5_SECONDS = 300;

const buildM5History = (count: number, endTime: number) =>
  Array.from({ length: count }, (_, index) => ({
    time: endTime - (count - 1 - index) * M5_SECONDS,
    open: 100 + index,
    high: 101 + index,
    low: 99 + index,
    close: 100.5 + index,
    volume: 25,
    source: 'history',
    closed: true,
  }));

test('isStaleHistorySeed is fresh within two buckets of now and stale beyond', () => {
  const candles = buildM5History(40, base) as never[];
  assert.equal(isStaleHistorySeed(candles, 'M5', base + 2 * M5_SECONDS), false);
  assert.equal(isStaleHistorySeed(candles, 'M5', base + 2 * M5_SECONDS + 1), true);
  assert.equal(isStaleHistorySeed(candles, 'M5', base + 20 * M5_SECONDS), true);
  assert.equal(isStaleHistorySeed([], 'M5', base + 20 * M5_SECONDS), false);
});

const activateGapTestSession = (): void => {
  __resetActiveBrokerSessionForTests();
  activateBrokerSession(beginActiveBrokerSessionTransition(), {
    brokerId: 'broker-history-test',
    accountLogin: '10001',
    apiBase: 'https://services.history-test.example/api/v2',
    feedWsBase: 'wss://services.history-test.example/ws/feed',
    feedStatusUrl: 'https://services.history-test.example/ws/feed/status',
    servicesDomain: 'services.history-test.example',
    investor: false,
    configVersion: 'cfg-history-test',
  }, {
    accessToken: 'history-access',
    refreshToken: '',
    expiresAt: '2099-01-01T00:00:00.000Z',
  });
};

const currentM5Bucket = (): number =>
  Math.floor(Math.floor(Date.now() / 1000) / M5_SECONDS) * M5_SECONDS;

const createCountingManager = (counter: { fetches: number }): LiveCandleStreamManager => {
  const fetchHistory: CandleHistoryFetcher = () => {
    counter.fetches += 1;
    return new Promise(() => {});
  };
  return new LiveCandleStreamManager({ fetchHistory, historyRequestTimeoutMs: 60_000 });
};

const createGapEntry = (
  manager: LiveCandleStreamManager,
  historyLastTime: number,
  liveBucketTime: number | null,
): StreamEntry => {
  const liveCandleMap = new Map();
  if (liveBucketTime !== null) {
    liveCandleMap.set(liveBucketTime, {
      time: liveBucketTime,
      open: 200,
      high: 201,
      low: 199,
      close: 200.5,
      volume: 10,
      source: 'live_candle',
      closed: false,
    });
  }
  const entry = {
    key: 'BTCUSD:M5',
    symbol: 'BTCUSD',
    timeframe: 'M5',
    streamKey: 'BTCUSD:M5',
    requestId: 1,
    historyCandles: buildM5History(40, historyLastTime),
    liveCandleMap,
    historyLastTime,
    lastLiveEdgeGapRefreshBoundary: null,
    historyPaginationCursorTime: null,
    renderHistoryLimit: 200,
    candles: [],
    listeners: new Set([() => {}]),
    consumers: 1,
    loading: false,
    historyLoading: false,
    historyPageLoading: false,
    error: null,
    isLiveConnected: false,
    lastUpdateTime: null,
    abortController: null,
    historyRequestTimeoutTimer: null,
    bufferedEvents: [],
    pendingEvents: [],
    flushFrame: null,
    flushTimer: null,
    eventOrder: 0,
    historyRetryTimer: null,
    historyRetryAttempt: 0,
    seededFromCache: true,
  } as unknown as StreamEntry;
  manager.entries.set(entry.key, entry);
  return entry;
};

const clearInFlightHistory = (entry: StreamEntry): void => {
  entry.abortController = null;
  entry.historyLoading = false;
  entry.historyPageLoading = false;
};

test('commit triggers one history refresh for a live-edge gap, once per boundary', async (t) => {
  activateGapTestSession();
  candleMemoryCache.clear();
  const counter = { fetches: 0 };
  const manager = createCountingManager(counter);
  t.after(() => {
    manager.dispose();
    candleMemoryCache.clear();
    __resetActiveBrokerSessionForTests();
  });

  const currentBucket = currentM5Bucket();
  const historyLastTime = currentBucket - 6 * M5_SECONDS;
  const entry = createGapEntry(manager, historyLastTime, currentBucket);

  manager.commit(entry);
  assert.equal(counter.fetches, 1, 'a missing-bucket gap must trigger one REST backfill');
  assert.equal(entry.lastLiveEdgeGapRefreshBoundary, historyLastTime);

  // Simulate the refresh settling with the same boundary, then commit again:
  // the boundary guard must stop a second fetch for the same history edge.
  clearInFlightHistory(entry);
  manager.commit(entry);
  assert.equal(counter.fetches, 1, 'same boundary must not refetch (no request loop)');
});

test('commit does not refresh history when live buckets are contiguous', async (t) => {
  activateGapTestSession();
  candleMemoryCache.clear();
  const counter = { fetches: 0 };
  const manager = createCountingManager(counter);
  t.after(() => {
    manager.dispose();
    candleMemoryCache.clear();
    __resetActiveBrokerSessionForTests();
  });

  const currentBucket = currentM5Bucket();
  const entry = createGapEntry(manager, currentBucket - M5_SECONDS, currentBucket);

  manager.commit(entry);
  assert.equal(counter.fetches, 0, 'contiguous live buckets need no backfill');
});

test('reconnect sweep backfills stale history once and skips fresh history', async (t) => {
  activateGapTestSession();
  candleMemoryCache.clear();
  const counter = { fetches: 0 };
  const manager = createCountingManager(counter);
  t.after(() => {
    manager.dispose();
    candleMemoryCache.clear();
    __resetActiveBrokerSessionForTests();
  });

  const currentBucket = currentM5Bucket();
  const staleEntry = createGapEntry(manager, currentBucket - 6 * M5_SECONDS, null);

  manager.refreshHistoryAfterReconnect();
  assert.equal(counter.fetches, 1, 'stale active history must refresh on reconnect');

  clearInFlightHistory(staleEntry);
  manager.refreshHistoryAfterReconnect();
  assert.equal(counter.fetches, 1, 'reconnect sweep must not spam the same boundary');

  // Fresh history: newest bar one bucket behind now is within two buckets.
  candleMemoryCache.clear();
  const freshCounter = { fetches: 0 };
  const freshManager = createCountingManager(freshCounter);
  t.after(() => freshManager.dispose());
  createGapEntry(freshManager, currentBucket - M5_SECONDS, null);
  freshManager.refreshHistoryAfterReconnect();
  assert.equal(freshCounter.fetches, 0, 'fresh history needs no reconnect refresh');
});

test('stale seed with a failed prefetch join still issues a REST history fetch', async (t) => {
  activateGapTestSession();
  candleMemoryCache.clear();
  const counter = { fetches: 0 };
  const manager = createCountingManager(counter);
  t.after(() => {
    manager.dispose();
    candleMemoryCache.clear();
    __resetActiveBrokerSessionForTests();
  });

  const currentBucket = currentM5Bucket();
  const entry = createGapEntry(manager, currentBucket - 6 * M5_SECONDS, null);
  manager.historyPrefetches.set(entry.key, {
    limit: 200,
    promise: Promise.resolve(0),
  });

  (manager as unknown as {
    loadFreshHistory: (target: StreamEntry) => void;
  }).loadFreshHistory(entry);

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(counter.fetches, 1, 'stale seed must not suppress the fallback REST fetch');
});

test('fresh seed with a failed prefetch join does not issue a REST history fetch', async (t) => {
  activateGapTestSession();
  candleMemoryCache.clear();
  const counter = { fetches: 0 };
  const manager = createCountingManager(counter);
  t.after(() => {
    manager.dispose();
    candleMemoryCache.clear();
    __resetActiveBrokerSessionForTests();
  });

  const currentBucket = currentM5Bucket();
  const entry = createGapEntry(manager, currentBucket - M5_SECONDS, null);
  manager.historyPrefetches.set(entry.key, {
    limit: 200,
    promise: Promise.resolve(0),
  });

  (manager as unknown as {
    loadFreshHistory: (target: StreamEntry) => void;
  }).loadFreshHistory(entry);

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(counter.fetches, 0, 'fresh seed settles the join without a fetch');
  assert.equal(entry.loading, false);
});
