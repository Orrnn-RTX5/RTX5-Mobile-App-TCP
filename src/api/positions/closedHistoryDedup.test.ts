/**
 * Tests for cross-screen closed-history walk sharing in closedHistory.ts.
 * Chart, History, Journal and the background prewarm used to each fire their
 * own multi-window walk in the same second; concurrent callers with the
 * same login/range/scope now join one in-flight walk.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  __resetPositionHistoryWalkSharingForTests,
  buildPositionHistoryWalkKey,
  getPositionHistory,
  POSITION_HISTORY_DEDUP_COALESCE_MS,
  POSITION_HISTORY_PAGE_LIMIT,
} from './closedHistory';
import type { ClosedPosition } from './types';

const DAY = 86_400;
const NOW = 1_790_000_000;

const row = (ticket: number, timeClose: number): ClosedPosition => ({
  ticket,
  account_login: 200074,
  symbol: 'EURUSD',
  side: 'buy',
  volume: 0.01,
  price_open: 1.1,
  price_close: 1.2,
  profit: 1,
  swap: 0,
  time_create: timeClose - 60,
  time_update: timeClose,
  time_close: timeClose,
});

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

// Fake gateway that honours from/to, newest first, and waits a tick per
// request so concurrent callers genuinely overlap.
const slowGateway = (rows: ClosedPosition[]) => {
  const calls: Array<[number, number]> = [];
  const newestFirst = rows.slice().sort((a, b) => (b.time_close ?? 0) - (a.time_close ?? 0));
  const fetchWindow = async (_login: number, from: number, to: number) => {
    calls.push([from, to]);
    await sleep(5);
    return newestFirst
      .filter((record) => (record.time_close ?? 0) >= from && (record.time_close ?? 0) <= to)
      .slice(0, POSITION_HISTORY_PAGE_LIMIT);
  };
  return { calls, fetchWindow };
};

const twoWindowRows = () => [row(1, NOW - 10 * DAY), row(2, NOW - 100 * DAY)];

test('concurrent same-range callers share one walk and both receive progress', async () => {
  __resetPositionHistoryWalkSharingForTests();
  const { calls, fetchWindow } = slowGateway(twoWindowRows());
  const progressA: number[][] = [];
  const progressB: number[][] = [];

  const [a, b] = await Promise.all([
    getPositionHistory(200074, {
      nowSeconds: NOW,
      fetchWindow,
      dedupScope: 'ns',
      onProgress: (partial) => { progressA.push(partial.map((r) => r.ticket)); },
    }),
    getPositionHistory(200074, {
      nowSeconds: NOW,
      fetchWindow,
      dedupScope: 'ns',
      onProgress: (partial) => { progressB.push(partial.map((r) => r.ticket)); },
    }),
  ]);

  assert.deepEqual(a.map((r) => r.ticket), [1, 2]);
  assert.deepEqual(b.map((r) => r.ticket), [1, 2]);
  // One walk only: window 1, window 2, then the two empty stop windows.
  assert.equal(calls.length, 4, 'second caller joined the in-flight walk');
  assert.deepEqual(progressA, [[1], [1, 2]]);
  assert.deepEqual(progressB, [[1], [1, 2]]);
});

test('a caller inside the coalescing window reuses the settled walk', async () => {
  __resetPositionHistoryWalkSharingForTests();
  const { calls, fetchWindow } = slowGateway(twoWindowRows());
  assert.ok(POSITION_HISTORY_DEDUP_COALESCE_MS >= 500);

  const first = await getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns' });
  const callsAfterFirst = calls.length;

  const second = await getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns' });
  assert.deepEqual(second.map((r) => r.ticket), first.map((r) => r.ticket));
  assert.equal(calls.length, callsAfterFirst, 'no new gateway requests inside the coalescing window');

  // The test reset seam drops the settled entry, so the next call walks again.
  __resetPositionHistoryWalkSharingForTests();
  await getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns' });
  assert.ok(calls.length > callsAfterFirst);
});

test('different ranges or scopes never share a walk', async () => {
  __resetPositionHistoryWalkSharingForTests();
  const { calls, fetchWindow } = slowGateway(twoWindowRows());

  const [a, b, c] = await Promise.all([
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns-a' }),
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns-b' }),
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns-a', from: NOW - 30 * DAY, to: NOW }),
  ]);

  assert.deepEqual(a.map((r) => r.ticket), [1, 2]);
  assert.deepEqual(b.map((r) => r.ticket), [1, 2]);
  assert.deepEqual(c.map((r) => r.ticket), [1], 'bounded range only sees its window');
  assert.ok(calls.length > 4, 'three independent walks ran');
});

test('a small-budget caller joins a larger running walk, never the reverse', async () => {
  __resetPositionHistoryWalkSharingForTests();
  const rows = twoWindowRows();

  // Preview (prewarm, 1 window) arriving while a full walk runs joins it.
  const first = slowGateway(rows);
  const [full, preview] = await Promise.all([
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow: first.fetchWindow, dedupScope: 'ns' }),
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow: first.fetchWindow, dedupScope: 'ns', maxWindows: 1 }),
  ]);
  assert.deepEqual(full.map((r) => r.ticket), [1, 2]);
  assert.deepEqual(preview.map((r) => r.ticket), [1, 2], 'preview rides the full walk');
  assert.equal(first.calls.length, 4, 'only the full walk hit the gateway');

  // Full caller arriving while only a preview runs must not join the
  // truncated preview: it walks for itself.
  __resetPositionHistoryWalkSharingForTests();
  const second = slowGateway(rows);
  const [previewOnly, fullAfter] = await Promise.all([
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow: second.fetchWindow, dedupScope: 'ns', maxWindows: 1 }),
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow: second.fetchWindow, dedupScope: 'ns' }),
  ]);
  assert.deepEqual(previewOnly.map((r) => r.ticket), [1]);
  assert.deepEqual(fullAfter.map((r) => r.ticket), [1, 2], 'full caller got a complete walk');
  assert.ok(second.calls.length > 4, 'preview walk plus the full walk both ran');
});

test('a superseded first caller does not kill the shared walk for joiners', async () => {
  __resetPositionHistoryWalkSharingForTests();
  const { calls, fetchWindow } = slowGateway(twoWindowRows());
  let firstSuperseded = false;

  const first = getPositionHistory(200074, {
    nowSeconds: NOW, fetchWindow, dedupScope: 'ns', isSuperseded: () => firstSuperseded,
  });
  // Let the first window get in flight, then a second caller joins the walk.
  await sleep(10);
  const joiner = getPositionHistory(200074, {
    nowSeconds: NOW, fetchWindow, dedupScope: 'ns', isSuperseded: () => false,
  });
  // Now the first caller is superseded (a newer load replaced it); the
  // joiner still wants the rows, so the walk must run to completion.
  firstSuperseded = true;

  const [supersededResult, joinerResult] = await Promise.all([first, joiner]);
  assert.deepEqual(joinerResult.map((r) => r.ticket), [1, 2]);
  assert.deepEqual(supersededResult.map((r) => r.ticket), [1, 2], 'shared result is delivered to every joiner');
  assert.equal(calls.length, 4);
});

test('signal callers never share a walk', async () => {
  __resetPositionHistoryWalkSharingForTests();
  const { calls, fetchWindow } = slowGateway(twoWindowRows());
  const controller = new AbortController();

  const [plain, signalled] = await Promise.all([
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns' }),
    getPositionHistory(200074, { nowSeconds: NOW, fetchWindow, dedupScope: 'ns', signal: controller.signal }),
  ]);

  assert.deepEqual(plain.map((r) => r.ticket), [1, 2]);
  assert.deepEqual(signalled.map((r) => r.ticket), [1, 2]);
  assert.equal(calls.length, 8, 'both walks ran independently');
});

test('walk keys are stable per login/scope/range and differ across them', () => {
  const base = { nowSeconds: NOW, dedupScope: 'ns' };
  assert.equal(
    buildPositionHistoryWalkKey(200074, base),
    buildPositionHistoryWalkKey(200074, { ...base }),
  );
  assert.notEqual(
    buildPositionHistoryWalkKey(200074, base),
    buildPositionHistoryWalkKey(200074, { ...base, dedupScope: 'other' }),
  );
  assert.notEqual(
    buildPositionHistoryWalkKey(200074, base),
    buildPositionHistoryWalkKey(200074, { ...base, from: NOW - DAY }),
  );
  assert.notEqual(
    buildPositionHistoryWalkKey(200074, base),
    buildPositionHistoryWalkKey(200075, base),
  );
  // Coverage is matched at join time, not baked into the key.
  assert.equal(
    buildPositionHistoryWalkKey(200074, base),
    buildPositionHistoryWalkKey(200074, { ...base, maxWindows: 1 }),
  );
});
