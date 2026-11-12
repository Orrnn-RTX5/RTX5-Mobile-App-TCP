/**
 * ============================================================================
 * FILE: closedHistoryPaginationSource.test.ts  (automatic tests)
 * ============================================================================
 *
 * WHAT THIS FILE TESTS (in simple words)
 * --------------------------------------
 * The loader of FINISHED trades in closedHistory.ts. That loader walks back in
 * time, window by window, and splits a window when its page may be cut short.
 * These tests use a FAKE server ("gateway"), so no network is needed. They
 * check that:
 *   - every trade is loaded, even in very busy periods;
 *   - as few requests as possible are sent;
 *   - the walk stops at the right moment, also with a broken server;
 *   - progress is reported, and a replaced load stops early.
 * The first test is a "source contract" test: it reads the TEXT of
 * closedHistory.ts and checks the exact lines that build the request.
 *
 * HOW TO RUN ONLY THIS FILE (from the project folder)
 * ---------------------------------------------------
 *   node ./scripts/run-tsx-cli.js --test --test-force-exit src/api/positions/closedHistoryPaginationSource.test.ts
 *
 * (closePositionContract.test.ts has a short guide to the assert.* checks.)
 */

// Node's built-in test tools:
import assert from 'node:assert/strict'; // Checks that fail the test when something is wrong.
import { readFileSync } from 'node:fs'; // Reads a file from the disk.
import { resolve } from 'node:path'; // Builds a full file path.
import test from 'node:test'; // Declares one test.

// The code under test.
import {
  POSITION_HISTORY_PAGE_LIMIT, // 1000: the biggest page a newer server gives.
  POSITION_HISTORY_ROW_CAP, // 500: the page size of an older server.
  PositionHistorySupersededError, // The error of a load that a newer load replaced.
  getPositionHistory, // The loader itself.
  positionHistoryPageMayBeTruncated, // "Could this page be cut short?"
} from './closedHistory';
import type { ClosedPosition } from './types';

// The TEXT of closedHistory.ts, for the source contract test.
const source = readFileSync(
  resolve(process.cwd(), 'src/api/positions/closedHistory.ts'),
  'utf8',
);

// One day in seconds (24 x 60 x 60).
const DAY = 86_400;

/**
 * Builds one finished trade with the given ticket and close time.
 * (It was opened 60 seconds before it was closed.)
 */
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

/**
 * Fake gateway: honours from/to (inclusive), returns the newest rows first and
 * stops at its page size. The default is a gateway that ignores `limit` (500
 * rows); pass POSITION_HISTORY_PAGE_LIMIT for one that honours it.
 *
 * Gives back `fetchWindow` (the fake loader to hand to getPositionHistory)
 * and `calls`, a list of every [from, to] window that was asked for.
 */
const gateway = (rows: ClosedPosition[], pageSize = POSITION_HISTORY_ROW_CAP) => {
  const calls: Array<[number, number]> = [];
  // All rows, sorted by close time with the newest first.
  const newestFirst = rows.slice().sort((a, b) => (b.time_close ?? 0) - (a.time_close ?? 0));
  const fetchWindow = async (_login: number, from: number, to: number) => {
    // Remember this request.
    calls.push([from, to]);
    // The rows closed inside [from, to], cut off at the page size.
    return newestFirst
      .filter((record) => (record.time_close ?? 0) >= from && (record.time_close ?? 0) <= to)
      .slice(0, pageSize);
  };
  return { calls, fetchWindow };
};

// SOURCE CONTRACT on the text of closedHistory.ts: every request asks for the
// biggest page, and an offset value is never sent.
test('closed history pages by from/to windows, asks for the largest page and never sends an offset', () => {
  // The gateway journals every request to this endpoint, so each window asks
  // for as many rows as the gateway will give.
  assert.match(
    source,
    /new URLSearchParams\(\{\s*from: String\(from\),\s*to: String\(to\),\s*limit: String\(POSITION_HISTORY_PAGE_LIMIT\),\s*\}\)/,
  );
  // Gateways that ignore `limit` ignore `offset` too, so it is never a request
  // parameter (the word may still appear in comments).
  assert.doesNotMatch(source, /\boffset\s*[:=]|['"]offset['"]|[?&]offset\b/i);
  // The two page sizes.
  assert.equal(POSITION_HISTORY_ROW_CAP, 500);
  assert.equal(POSITION_HISTORY_PAGE_LIMIT, 1000);
});

// When is a page surely complete, and when must its window be split?
test('a page is complete only when its size proves the gateway had nothing more', () => {
  // Fewer than 500 rows: complete.
  for (const count of [0, 1, 499]) assert.equal(positionHistoryPageMayBeTruncated(count), false, String(count));
  // Exactly the old fixed page: a gateway that ignores `limit` may hold more.
  assert.equal(positionHistoryPageMayBeTruncated(500), true);
  // More than the old page but less than what was asked for: the gateway
  // honoured `limit` and ran out of rows.
  for (const count of [501, 535, 999]) assert.equal(positionHistoryPageMayBeTruncated(count), false, String(count));
  // A full page may hide older rows.
  for (const count of [1000, 1001, 5000]) assert.equal(positionHistoryPageMayBeTruncated(count), true, String(count));
});

// A newer server (pages of up to 1000 rows) loads a busy period with one
// request; an older server (500 rows) needs more requests but still gets
// every row.
test('a gateway that honours limit loads a busy window in one request instead of a split', async () => {
  const now = 1_790_000_000;
  // 535 closes within the last six days: the shape that used to need 11 requests.
  // (Row number `index` was closed 1 day + index x 800 seconds ago.)
  const rows = Array.from({ length: 535 }, (_, index) => row(index + 1, now - DAY - index * 800));

  const modern = gateway(rows, POSITION_HISTORY_PAGE_LIMIT);
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: modern.fetchWindow });
  assert.equal(history.length, 535);
  assert.equal(modern.calls.length, 3, 'one window with every row, then the two empty windows that end the walk');

  // The same account on a gateway that ignores limit still loads completely.
  const legacy = gateway(rows);
  const legacyHistory = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: legacy.fetchWindow });
  assert.equal(legacyHistory.length, 535);
  assert.ok(legacy.calls.length > modern.calls.length, `legacy gateway needed ${legacy.calls.length} requests`);
});

// A FULL page from a newer server could still hide rows, so the window is
// split, and nothing is lost.
test('a full page from a gateway that honours limit is still split so nothing is lost', async () => {
  const now = 1_790_000_000;
  // 2300 trades, closed 5 minutes apart, all in ONE window (maxWindows: 1).
  const rows = Array.from({ length: 2300 }, (_, index) => row(index + 1, now - 60 - index * 300));
  const modern = gateway(rows, POSITION_HISTORY_PAGE_LIMIT);
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: modern.fetchWindow, maxWindows: 1 });
  // Every trade arrived, each one exactly once.
  assert.equal(history.length, 2300);
  assert.equal(new Set(history.map((record) => record.ticket)).size, 2300);

  // Exactly 500 rows cannot be told apart from an old gateway's cut-off page:
  // the window is split, and the result is still exact.
  const exactly = gateway(rows.slice(0, 500), POSITION_HISTORY_PAGE_LIMIT);
  const exact = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: exactly.fetchWindow, maxWindows: 1 });
  assert.equal(exact.length, 500);
  assert.ok(exactly.calls.length > 1);
});

// Without a `from` date the walk goes back window by window and stops after
// two empty windows in a row.
test('an unbounded walk goes backwards until two consecutive empty windows', async () => {
  const now = 1_790_000_000;
  // One trade 10 days ago and one 100 days ago.
  const rows = [row(1, now - 10 * DAY), row(2, now - 100 * DAY)];
  const { calls, fetchWindow } = gateway(rows);
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow });
  assert.deepEqual(history.map((record) => record.ticket).sort(), [1, 2]);
  // window 1 (row 1), window 2 (row 2), windows 3 and 4 empty -> stop.
  assert.equal(calls.length, 4);
  // The first window ends "now" ...
  assert.equal(calls[0][1], now);
  // ... and each next window ends 1 second before the previous one started.
  for (let index = 1; index < calls.length; index += 1) {
    assert.equal(calls[index][1], calls[index - 1][0] - 1, 'windows are contiguous and do not overlap');
  }
});

// With a `from` date the whole range is loaded, even when some windows in the
// middle are empty.
test('a bounded range is covered exactly, even across empty windows', async () => {
  const to = 1_790_000_000;
  // A range of 400 days.
  const from = to - 400 * DAY;
  // One trade near the end of the range and one near its start.
  const rows = [row(1, to - DAY), row(2, from + DAY)];
  const { calls, fetchWindow } = gateway(rows);
  const history = await getPositionHistory(200074, { from, to, fetchWindow });
  assert.deepEqual(history.map((record) => record.ticket).sort(), [1, 2]);
  // The last window starts exactly at `from`.
  assert.equal(calls[calls.length - 1][0], from);
});

// An older server stops at 500 rows; the window is split until all 700
// trades are found.
test('a window that hits the 500-row cap is split so nothing is truncated', async () => {
  const now = 1_790_000_000;
  // 700 trades, closed 10 minutes apart, all in one window.
  const rows = Array.from({ length: 700 }, (_, index) => row(index + 1, now - 60 - index * 600));
  const { fetchWindow } = gateway(rows);
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow, maxWindows: 1 });
  assert.equal(history.length, 700);
});

// A broken server that sends the same rows whatever window is asked for must
// not make the walk run forever.
test('a server that ignores from/to cannot loop forever', async () => {
  const now = 1_790_000_000;
  const rows = [row(1, now - DAY), row(2, now - 2 * DAY)];
  // Counts the requests.
  let calls = 0;
  const history = await getPositionHistory(200074, {
    nowSeconds: now,
    // This fake server ignores from/to and always sends the same two rows.
    fetchWindow: async () => {
      calls += 1;
      return rows;
    },
  });
  assert.equal(history.length, 2);
  assert.ok(calls <= 2, `stopped after ${calls} calls`);
});

// onProgress gets ALL rows found so far, every time a window adds new rows.
test('onProgress emits partial records immediately as each non-empty window resolves', async () => {
  const now = 1_790_000_000;
  const rows = [row(1, now - 10 * DAY), row(2, now - 100 * DAY)];
  const { fetchWindow } = gateway(rows);
  // The ticket numbers of every progress report.
  const progressSnapshots: number[][] = [];
  const history = await getPositionHistory(200074, {
    nowSeconds: now,
    fetchWindow,
    onProgress: (partial) => {
      progressSnapshots.push(partial.map((record) => record.ticket));
    },
  });
  // First report after window 1: [1]. Second report after window 2: [1, 2].
  assert.deepEqual(progressSnapshots, [[1], [1, 2]]);
  assert.deepEqual(history.map((record) => record.ticket), [1, 2]);
});

// A load that a newer load replaced must stop before its next request, and
// must report nothing more.
test('a walk that a newer load replaced stops before its next request and reports nothing more', async () => {
  const now = 1_790_000_000;
  const rows = [row(1, now - 10 * DAY), row(2, now - 100 * DAY), row(3, now - 200 * DAY)];

  // Replaced while window 2 is in flight: window 1 was reported, nothing after.
  const midWalk = gateway(rows);
  const progress: number[][] = [];
  await assert.rejects(
    getPositionHistory(200074, {
      nowSeconds: now,
      fetchWindow: midWalk.fetchWindow,
      // "Replaced" as soon as the second request has been sent.
      isSuperseded: () => midWalk.calls.length >= 2,
      onProgress: (partial) => { progress.push(partial.map((record) => record.ticket)); },
    }),
    PositionHistorySupersededError,
  );
  assert.equal(midWalk.calls.length, 2, 'the full walk would have sent 5 requests');
  assert.deepEqual(progress, [[1]], 'the window that resolved after the replacement is not reported');

  // Replaced before it started: no request at all.
  const beforeStart = gateway(rows);
  await assert.rejects(
    getPositionHistory(200074, { nowSeconds: now, fetchWindow: beforeStart.fetchWindow, isSuperseded: () => true }),
    PositionHistorySupersededError,
  );
  assert.equal(beforeStart.calls.length, 0);

  // Replaced while a capped window is being split: the split stops too.
  const busy = gateway(Array.from({ length: 700 }, (_, index) => row(index + 1, now - 60 - index * 600)));
  await assert.rejects(
    getPositionHistory(200074, {
      nowSeconds: now,
      fetchWindow: busy.fetchWindow,
      maxWindows: 1,
      isSuperseded: () => busy.calls.length >= 2,
    }),
    PositionHistorySupersededError,
  );
  assert.equal(busy.calls.length, 2);

  // A load that stays current is unaffected.
  // (3 windows with one trade each, then 2 empty windows: 5 requests.)
  const current = gateway(rows);
  const history = await getPositionHistory(200074, {
    nowSeconds: now,
    fetchWindow: current.fetchWindow,
    isSuperseded: () => false,
  });
  assert.deepEqual(history.map((record) => record.ticket), [1, 2, 3]);
  assert.equal(current.calls.length, 5);
});
