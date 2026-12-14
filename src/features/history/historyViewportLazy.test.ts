// =============================================================================
// FILE: src/features/history/historyViewportLazy.test.ts
//
// Unit and source-contract tests verifying viewport-first History loading and
// lazy scroll pagination on both Android and iOS:
//   1. Viewport sizing adapts cleanly from compact Android (640dp) to iPad (1024pt).
//   2. Lazy slicing never copies when all rows fit and advances monotonically on scroll.
//   3. Fast first-page deal streaming (`initialPageSize`) paints page 0 immediately
//      and deduplicates overlap cleanly when subsequent 1,000-row pages stream in.
//   4. Busy closed-position windows emit an immediate first-paint `onProgress`
//      snapshot before running recursive splits.
//   5. `HistoryScreen.tsx` wires `visibleData`, `onEndReached`, `ListFooterComponent`,
//      `HistoryViewportSkeleton`, and tab-scoped lazy record mapping on both Android & iOS.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  DEFAULT_HISTORY_VIEWPORT_HEIGHT,
  computeHistoryViewportConfig,
  computeNextLazyVisibleCount,
  shouldAdvanceLazyBatch,
  sliceVisibleHistoryRows,
} from './historyViewportLazy';
import { recordKindMatchesHistoryTab } from './historyRecordKind';
import { fetchAccountDealHistory, type Deal } from '../../api/deals';
import { getPositionHistory, POSITION_HISTORY_ROW_CAP } from '../../api/positions/closedHistory';
import type { ClosedPosition } from '../../api/positions/types';

const makeDeal = (ticket: number): Deal => ({
  ticket,
  order_ticket: ticket + 1000,
  account_login: 200074,
  symbol: 'EURUSD',
  action: 'deal_sell',
  entry: 'entry_out',
  volume: 0.1,
  price: 1.085,
  profit: 1.25,
  commission: 0,
  swap: 0,
  fee: 0,
  time: 1_790_000_000 + ticket,
  comment: '',
} as unknown as Deal);

const makeClosedPosition = (ticket: number, timeClose: number): ClosedPosition => ({
  ticket,
  account_login: 200074,
  symbol: 'XAUUSD',
  side: 'buy',
  volume: 0.05,
  price_open: 2650,
  price_close: 2655,
  profit: 25,
  swap: 0,
  time_create: timeClose - 60,
  time_update: timeClose,
  time_close: timeClose,
});

test('computeHistoryViewportConfig scales viewport render counts cleanly across Android & iOS sizes', () => {
  const compactAndroid = computeHistoryViewportConfig(640);
  const iphoneSe = computeHistoryViewportConfig(667);
  const iphone15 = computeHistoryViewportConfig(852);
  const proMax = computeHistoryViewportConfig(932);
  const ipad = computeHistoryViewportConfig(1024);

  for (const cfg of [compactAndroid, iphoneSe, iphone15, proMax, ipad]) {
    assert.ok(cfg.initialRenderCount >= 8 && cfg.initialRenderCount <= 16);
    assert.ok(cfg.initialVisibleCount >= 12 && cfg.initialVisibleCount <= 24);
    assert.ok(cfg.initialVisibleCount >= cfg.initialRenderCount);
    assert.ok(cfg.lazyBatchSize >= 20 && cfg.lazyBatchSize <= 40);
    assert.ok(cfg.skeletonRowCount >= 5 && cfg.skeletonRowCount <= 10);
  }

  assert.ok(ipad.initialVisibleCount >= compactAndroid.initialVisibleCount);
  assert.deepEqual(
    computeHistoryViewportConfig(Number.NaN),
    computeHistoryViewportConfig(DEFAULT_HISTORY_VIEWPORT_HEIGHT),
  );
  assert.deepEqual(
    computeHistoryViewportConfig(0),
    computeHistoryViewportConfig(DEFAULT_HISTORY_VIEWPORT_HEIGHT),
  );
});

test('sliceVisibleHistoryRows returns original array when all rows fit and slices strictly to viewport limit', () => {
  const small = [1, 2, 3, 4, 5];
  assert.equal(sliceVisibleHistoryRows(small, 16), small, 'no unnecessary copy when rows <= visibleCount');
  assert.deepEqual(sliceVisibleHistoryRows(small, 3), [1, 2, 3]);
  assert.deepEqual(sliceVisibleHistoryRows(small, 0), []);
  assert.deepEqual(sliceVisibleHistoryRows(small, -5), []);
});

test('lazy batch advancement grows monotonically and stops cleanly at totalCount', () => {
  assert.equal(shouldAdvanceLazyBatch(16, 100), true);
  assert.equal(shouldAdvanceLazyBatch(100, 100), false);
  assert.equal(shouldAdvanceLazyBatch(0, 0), false);

  let visible = 16;
  const total = 75;
  const steps: number[] = [];
  while (shouldAdvanceLazyBatch(visible, total)) {
    visible = computeNextLazyVisibleCount(visible, total, 24);
    steps.push(visible);
  }
  assert.deepEqual(steps, [40, 64, 75]);
  assert.equal(computeNextLazyVisibleCount(75, 75, 24), 75);
});

test('recordKindMatchesHistoryTab matches every tab without mapping inactive record kinds', () => {
  assert.equal(recordKindMatchesHistoryTab('Positions', 'closed-position'), true);
  assert.equal(recordKindMatchesHistoryTab('Positions', 'order'), false);
  assert.equal(recordKindMatchesHistoryTab('Positions', 'deal'), false);

  assert.equal(recordKindMatchesHistoryTab('Orders', 'order'), true);
  assert.equal(recordKindMatchesHistoryTab('Orders', 'closed-position'), false);

  assert.equal(recordKindMatchesHistoryTab('Deals', 'deal'), true);
  assert.equal(recordKindMatchesHistoryTab('Deals', 'order'), false);

  assert.equal(recordKindMatchesHistoryTab('Deals & Orders', 'deal'), true);
  assert.equal(recordKindMatchesHistoryTab('Deals & Orders', 'order'), true);
  assert.equal(recordKindMatchesHistoryTab('Deals & Orders', 'closed-position'), false);
});

test('fetchAccountDealHistory with initialPageSize paints viewport page 0 immediately and deduplicates overlap', async () => {
  const all = Array.from({ length: 1_250 }, (_, idx) => makeDeal(idx + 1));
  const calls: Array<[number, number]> = [];
  const progressCounts: number[] = [];

  const result = await fetchAccountDealHistory({
    initialPageSize: 60,
    fetchPage: async (limit, offset) => {
      calls.push([limit, offset]);
      // Simulate gateway page-0 RAM overlay overlap: page 0 returns 60 deals (0..59),
      // page 1 starts at offset 60 but includes 5 overlapping recent deals (55..59)
      // alongside 995 persisted deals (60..1054), and page 2 returns the rest (1055..1249).
      if (offset === 0) return all.slice(0, limit);
      if (offset === 60) return [...all.slice(55, 60), ...all.slice(60, 1055)];
      return all.slice(1055);
    },
    onProgress: (partial) => {
      progressCounts.push(partial.deals.length);
    },
  });

  assert.deepEqual(calls, [
    [60, 0],
    [1000, 60],
    [1000, 1060],
  ]);
  assert.equal(progressCounts[0], 60, 'first progress emits immediately after the compact 60-deal viewport page');
  assert.equal(result.complete, true);
  assert.equal(result.deals.length, 1_250, 'overlapping tickets are deduplicated cleanly');
  const uniqueTickets = new Set(result.deals.map((d) => d.ticket));
  assert.equal(uniqueTickets.size, 1_250);
});

test('fetchAccountDealHistory with initialPageSize finishes in one tiny request for small accounts', async () => {
  const small = Array.from({ length: 28 }, (_, idx) => makeDeal(idx + 1));
  const calls: Array<[number, number]> = [];

  const result = await fetchAccountDealHistory({
    initialPageSize: 60,
    fetchPage: async (limit, offset) => {
      calls.push([limit, offset]);
      return small.slice(offset, offset + limit);
    },
  });

  assert.deepEqual(calls, [[60, 0]]);
  assert.equal(result.complete, true);
  assert.equal(result.deals.length, 28);
});

test('getPositionHistory streams immediate first-paint snapshot when initial busy window splits', async () => {
  const now = 1_790_000_000;
  const rows = Array.from({ length: 700 }, (_, idx) => makeClosedPosition(idx + 1, now - 60 - idx * 600));
  const progressLengths: number[] = [];

  const history = await getPositionHistory(200074, {
    nowSeconds: now,
    maxWindows: 1,
    fetchWindow: async (_login, from, to) =>
      rows
        .filter((r) => (r.time_close ?? 0) >= from && (r.time_close ?? 0) <= to)
        .slice(0, POSITION_HISTORY_ROW_CAP),
    onProgress: (partial) => {
      progressLengths.push(partial.length);
    },
  });

  assert.ok(progressLengths.length >= 2, 'emits immediate first-request snapshot before completing splits');
  assert.equal(progressLengths[0], POSITION_HISTORY_ROW_CAP, 'first progress paints the first 500 newest rows immediately');
  assert.equal(history.length, 700, 'final result still collects every row across split halves');
});

test('HistoryScreen wires viewport-first slicing, onEndReached lazy loading, skeleton, and footer on both Android & iOS', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/features/history/HistoryScreen.tsx'), 'utf8');

  assert.match(source, /computeHistoryViewportConfig\(windowHeight\)/);
  assert.match(source, /sliceVisibleHistoryRows\(data, visibleRowLimit\)/);
  assert.match(source, /recordKindMatchesHistoryTab\(tab, kind\)/);
  assert.equal((source.match(/data=\{visibleData\}/g) ?? []).length, 2, 'both Animated.FlatList and FlatList bind visibleData');
  assert.equal((source.match(/onEndReached=\{handleLoadMoreHistory\}/g) ?? []).length, 2, 'both list variants lazy-load on scroll');
  assert.equal((source.match(/onEndReachedThreshold=\{0\.45\}/g) ?? []).length, 2);
  assert.equal((source.match(/ListFooterComponent=\{listFooterComponent\}/g) ?? []).length, 2);
  assert.match(source, /<HistoryViewportSkeleton/);
  assert.match(source, /<HistoryLazyFooter/);
  assert.doesNotMatch(source, /adjustsFontSizeToFit=\{Platform\.OS !== 'ios'/);
});
