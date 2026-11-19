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
// Checks that fail the test when something is wrong.
import assert from 'node:assert/strict';

// Reads a file from the disk.
import { readFileSync } from 'node:fs';

// Builds a full file path.
import { resolve } from 'node:path';

// Declares one test.
import test from 'node:test';

// The code under test.
import {
  // 1000: the biggest page a newer server gives.
  POSITION_HISTORY_PAGE_LIMIT,

  // 500: the page size of an older server.
  POSITION_HISTORY_ROW_CAP,

  // The error of a load that a newer load replaced.
  PositionHistorySupersededError,

  // The loader itself.
  getPositionHistory,

  // "Could this page be cut short?"
  positionHistoryPageMayBeTruncated,

// Import from ./closedHistory.
} from './closedHistory';

// Type of a closed trade record.
import type { ClosedPosition } from './types';

// The TEXT of closedHistory.ts, for the source contract test.
const source = readFileSync(
  // Build the absolute path to `src/api/positions/closedHistory.ts`.
  resolve(process.cwd(), 'src/api/positions/closedHistory.ts'),

  // Read the file contents as UTF-8 text.
  'utf8',

// End of `readFileSync`.
);

// One day in seconds (24 x 60 x 60).
const DAY = 86_400;

/**
 * Builds one finished trade with the given ticket and close time.
 * (It was opened 60 seconds before it was closed.)
 */
// Helper that creates a sample `ClosedPosition` with a given `ticket` and `timeClose`.
const row = (ticket: number, timeClose: number): ClosedPosition => ({
  // Unique trade ticket number.
  ticket,

  // Demo trading account login number.
  account_login: 200074,

  // Sample currency pair symbol.
  symbol: 'EURUSD',

  // Sample trade direction.
  side: 'buy',

  // Sample trade volume in lots.
  volume: 0.01,

  // Sample entry price.
  price_open: 1.1,

  // Sample exit price.
  price_close: 1.2,

  // Sample realized profit.
  profit: 1,

  // Sample swap fee.
  swap: 0,

  // Open timestamp: 60 seconds before `timeClose`.
  time_create: timeClose - 60,

  // Last update timestamp: same as `timeClose`.
  time_update: timeClose,

  // Close timestamp in Unix seconds.
  time_close: timeClose,

// End of sample `ClosedPosition` object.
});

/**
 * Fake gateway: honours from/to (inclusive), returns the newest rows first and
 * stops at its page size. The default is a gateway that ignores `limit` (500
 * rows); pass POSITION_HISTORY_PAGE_LIMIT for one that honours it.
 *
 * Gives back `fetchWindow` (the fake loader to hand to getPositionHistory)
 * and `calls`, a list of every [from, to] window that was asked for.
 */
// Creates an in-memory fake history gateway with a configurable `pageSize` cap.
const gateway = (rows: ClosedPosition[], pageSize = POSITION_HISTORY_ROW_CAP) => {
  // Records every `[from, to]` window requested from this fake gateway.
  const calls: Array<[number, number]> = [];

  // All rows, sorted by close time with the newest first.
  const newestFirst = rows.slice().sort((a, b) => (b.time_close ?? 0) - (a.time_close ?? 0));

  // Fake `fetchWindow` implementation passed into `getPositionHistory`.
  const fetchWindow = async (_login: number, from: number, to: number) => {
    // Remember this request's `[from, to]` window.
    calls.push([from, to]);

    // Return the rows closed inside `[from, to]`, cut off at `pageSize`.
    return newestFirst

      // Keep only rows whose `time_close` falls within `[from, to]` (inclusive).
      .filter((record) => (record.time_close ?? 0) >= from && (record.time_close ?? 0) <= to)

      // Truncate the result to at most `pageSize` newest rows.
      .slice(0, pageSize);

  // End of `fetchWindow`.
  };

  // Expose the recorded `calls` list and the `fetchWindow` function to the test.
  return { calls, fetchWindow };

// End of `gateway` helper.
};

// SOURCE CONTRACT on the text of closedHistory.ts: every request asks for the
// biggest page, and an offset value is never sent.
test('closed history pages by from/to windows, asks for the largest page and never sends an offset', () => {
  // The gateway journals every request to this endpoint, so each window asks
  // for as many rows as the gateway will give.
  assert.match(
    // Check the source text of `closedHistory.ts`.
    source,

    // Verify `URLSearchParams` passes `from`, `to`, and `limit: String(POSITION_HISTORY_PAGE_LIMIT)`.
    /new URLSearchParams\(\{\s*from: String\(from\),\s*to: String\(to\),\s*limit: String\(POSITION_HISTORY_PAGE_LIMIT\),\s*\}\)/,

  // End of `assert.match`.
  );

  // Gateways that ignore `limit` ignore `offset` too, so it is never a request
  // parameter (the word may still appear in comments).
  assert.doesNotMatch(source, /\boffset\s*[:=]|['"]offset['"]|[?&]offset\b/i);

  // Verify the legacy gateway cap constant is 500.
  assert.equal(POSITION_HISTORY_ROW_CAP, 500);

  // Verify the modern gateway page limit constant is 1000.
  assert.equal(POSITION_HISTORY_PAGE_LIMIT, 1000);

// End of test.
});

// When is a page surely complete, and when must its window be split?
test('a page is complete only when its size proves the gateway had nothing more', () => {
  // Fewer than 500 rows: complete (cannot be truncated on either old or new gateways).
  for (const count of [0, 1, 499]) assert.equal(positionHistoryPageMayBeTruncated(count), false, String(count));

  // Exactly the old fixed page (500): a gateway that ignores `limit` may hold more.
  assert.equal(positionHistoryPageMayBeTruncated(500), true);

  // More than the old page (501..999) but less than 1000: the gateway honoured `limit` and ran out of rows.
  for (const count of [501, 535, 999]) assert.equal(positionHistoryPageMayBeTruncated(count), false, String(count));

  // A full page (1000 or more) may hide older rows.
  for (const count of [1000, 1001, 5000]) assert.equal(positionHistoryPageMayBeTruncated(count), true, String(count));

// End of test.
});

// A newer server (pages of up to 1000 rows) loads a busy period with one
// request; an older server (500 rows) needs more requests but still gets
// every row.
test('a gateway that honours limit loads a busy window in one request instead of a split', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // 535 closes within the last six days: the shape that used to need 11 requests.
  // (Row number `index` was closed 1 day + index x 800 seconds ago.)
  const rows = Array.from({ length: 535 }, (_, index) => row(index + 1, now - DAY - index * 800));

  // Create a modern fake gateway that honours the 1000-row limit.
  const modern = gateway(rows, POSITION_HISTORY_PAGE_LIMIT);

  // Load history using the modern gateway.
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: modern.fetchWindow });

  // All 535 rows must be returned.
  assert.equal(history.length, 535);

  // Only 3 requests needed: 1 window with all 535 rows + 2 consecutive empty windows that stop the walk.
  assert.equal(modern.calls.length, 3, 'one window with every row, then the two empty windows that end the walk');

  // The same account on a legacy gateway that caps at 500 rows still loads all 535 rows by splitting.
  const legacy = gateway(rows);

  // Load history using the legacy 500-row gateway.
  const legacyHistory = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: legacy.fetchWindow });

  // All 535 rows are still recovered.
  assert.equal(legacyHistory.length, 535);

  // The legacy gateway needed more requests than the modern gateway because it had to split the busy window.
  assert.ok(legacy.calls.length > modern.calls.length, `legacy gateway needed ${legacy.calls.length} requests`);

// End of test.
});

// A FULL page from a newer server could still hide rows, so the window is
// split, and nothing is lost.
test('a full page from a gateway that honours limit is still split so nothing is lost', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // 2300 trades, closed 5 minutes apart, all in ONE window (maxWindows: 1).
  const rows = Array.from({ length: 2300 }, (_, index) => row(index + 1, now - 60 - index * 300));

  // Create a modern gateway (1000-row page limit) holding all 2300 trades.
  const modern = gateway(rows, POSITION_HISTORY_PAGE_LIMIT);

  // Load history for a single 90-day window (`maxWindows: 1`).
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: modern.fetchWindow, maxWindows: 1 });

  // Every trade arrived (2300 total).
  assert.equal(history.length, 2300);

  // Every ticket is unique (2300 distinct tickets).
  assert.equal(new Set(history.map((record) => record.ticket)).size, 2300);

  // Exactly 500 rows cannot be told apart from an old gateway's cut-off page:
  // the window is split, and the result is still exact.
  const exactly = gateway(rows.slice(0, 500), POSITION_HISTORY_PAGE_LIMIT);

  // Load history when the window has exactly 500 rows.
  const exact = await getPositionHistory(200074, { nowSeconds: now, fetchWindow: exactly.fetchWindow, maxWindows: 1 });

  // All 500 rows are returned without duplicates.
  assert.equal(exact.length, 500);

  // More than 1 call was made because 500 triggers a defensive split.
  assert.ok(exactly.calls.length > 1);

// End of test.
});

// Without a `from` date the walk goes back window by window and stops after
// two empty windows in a row.
test('an unbounded walk goes backwards until two consecutive empty windows', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // One trade 10 days ago (window 1) and one 100 days ago (window 2).
  const rows = [row(1, now - 10 * DAY), row(2, now - 100 * DAY)];

  // Create a fake gateway with those 2 rows.
  const { calls, fetchWindow } = gateway(rows);

  // Run an unbounded history walk (no `from` option).
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow });

  // Both trades (tickets 1 and 2) were loaded.
  assert.deepEqual(history.map((record) => record.ticket).sort(), [1, 2]);

  // Window 1 (row 1), window 2 (row 2), windows 3 and 4 empty -> 4 calls total before stopping.
  assert.equal(calls.length, 4);

  // The first window ends at `now` ...
  assert.equal(calls[0][1], now);

  // ... and each next window ends 1 second before the previous one started.
  for (let index = 1; index < calls.length; index += 1) {
    // Verify `calls[index].to === calls[index - 1].from - 1` so windows neither overlap nor leave gaps.
    assert.equal(calls[index][1], calls[index - 1][0] - 1, 'windows are contiguous and do not overlap');

  // End of contiguous-window loop.
  }

// End of test.
});

// With a `from` date the whole range is loaded, even when some windows in the
// middle are empty.
test('a bounded range is covered exactly, even across empty windows', async () => {
  // Range end timestamp in Unix seconds.
  const to = 1_790_000_000;

  // Range start timestamp: 400 days earlier (spans multiple 90-day windows with empty ones in between).
  const from = to - 400 * DAY;

  // One trade near the end of the range and one near its start.
  const rows = [row(1, to - DAY), row(2, from + DAY)];

  // Create a fake gateway with those 2 rows.
  const { calls, fetchWindow } = gateway(rows);

  // Load history with explicit `from` and `to` bounds.
  const history = await getPositionHistory(200074, { from, to, fetchWindow });

  // Both trades were found despite empty intermediate windows.
  assert.deepEqual(history.map((record) => record.ticket).sort(), [1, 2]);

  // The last window starts exactly at `from`.
  assert.equal(calls[calls.length - 1][0], from);

// End of test.
});

// An older server stops at 500 rows; the window is split until all 700
// trades are found.
test('a window that hits the 500-row cap is split so nothing is truncated', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // 700 trades, closed 10 minutes apart, all in one window.
  const rows = Array.from({ length: 700 }, (_, index) => row(index + 1, now - 60 - index * 600));

  // Create a default legacy gateway (500-row cap).
  const { fetchWindow } = gateway(rows);

  // Load history for a single window (`maxWindows: 1`).
  const history = await getPositionHistory(200074, { nowSeconds: now, fetchWindow, maxWindows: 1 });

  // Splitting recovered all 700 trades.
  assert.equal(history.length, 700);

// End of test.
});

// A broken server that sends the same rows whatever window is asked for must
// not make the walk run forever.
test('a server that ignores from/to cannot loop forever', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // Two sample trades.
  const rows = [row(1, now - DAY), row(2, now - 2 * DAY)];

  // Counts how many requests the loader makes.
  let calls = 0;

  // Run `getPositionHistory` against a broken `fetchWindow` that ignores `from`/`to`.
  const history = await getPositionHistory(200074, {
    // Pass fixed current time.
    nowSeconds: now,

    // This fake server ignores from/to and always sends the same two rows.
    fetchWindow: async () => {
      // Increment the request counter.
      calls += 1;

      // Always return the same `rows`.
      return rows;

    // End of fake `fetchWindow`.
    },

  // End of `getPositionHistory` call.
  });

  // Deduplication keeps only the 2 unique trades.
  assert.equal(history.length, 2);

  // Page signature detection stops the walk after at most 2 calls.
  assert.ok(calls <= 2, `stopped after ${calls} calls`);

// End of test.
});

// onProgress gets ALL rows found so far, every time a window adds new rows.
test('onProgress emits partial records immediately as each non-empty window resolves', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // Two trades in two different 90-day windows (10 days ago and 100 days ago).
  const rows = [row(1, now - 10 * DAY), row(2, now - 100 * DAY)];

  // Create a fake gateway with those 2 rows.
  const { fetchWindow } = gateway(rows);

  // Collects the ticket numbers reported at each `onProgress` call.
  const progressSnapshots: number[][] = [];

  // Load history while listening to `onProgress`.
  const history = await getPositionHistory(200074, {
    // Pass fixed current time.
    nowSeconds: now,

    // Pass the fake window loader.
    fetchWindow,

    // Record the list of tickets seen in each progressive snapshot.
    onProgress: (partial) => {
      // Push an array of ticket numbers from `partial`.
      progressSnapshots.push(partial.map((record) => record.ticket));

    // End of `onProgress`.
    },

  // End of `getPositionHistory` call.
  });

  // First report after window 1: `[1]`. Second report after window 2: `[1, 2]`.
  assert.deepEqual(progressSnapshots, [[1], [1, 2]]);

  // Final returned history also has `[1, 2]`.
  assert.deepEqual(history.map((record) => record.ticket), [1, 2]);

// End of test.
});

// A load that a newer load replaced must stop before its next request, and
// must report nothing more.
test('a walk that a newer load replaced stops before its next request and reports nothing more', async () => {
  // Fixed "now" timestamp in Unix seconds.
  const now = 1_790_000_000;

  // Three trades spread across three 90-day windows (10, 100, and 200 days ago).
  const rows = [row(1, now - 10 * DAY), row(2, now - 100 * DAY), row(3, now - 200 * DAY)];

  // Case 1: Replaced while window 2 is in flight — window 1 was reported, nothing after.
  const midWalk = gateway(rows);

  // Collects progressive snapshots emitted before replacement.
  const progress: number[][] = [];

  // Expect `getPositionHistory` to reject with `PositionHistorySupersededError`.
  await assert.rejects(
    // Start the history load.
    getPositionHistory(200074, {
      // Pass fixed current time.
      nowSeconds: now,

      // Pass the fake gateway loader.
      fetchWindow: midWalk.fetchWindow,

      // Mark as "replaced" as soon as the second request has been sent.
      isSuperseded: () => midWalk.calls.length >= 2,

      // Record any progress snapshots emitted.
      onProgress: (partial) => { progress.push(partial.map((record) => record.ticket)); },

    // End of options.
    }),

    // Must reject with `PositionHistorySupersededError`.
    PositionHistorySupersededError,

  // End of `assert.rejects`.
  );

  // Stopped after 2 requests instead of running all 5 requests.
  assert.equal(midWalk.calls.length, 2, 'the full walk would have sent 5 requests');

  // Only window 1's trade (`[1]`) was reported; window 2 resolved after replacement and was suppressed.
  assert.deepEqual(progress, [[1]], 'the window that resolved after the replacement is not reported');

  // Case 2: Replaced before it started — sends 0 requests.
  const beforeStart = gateway(rows);

  // Expect immediate rejection with `PositionHistorySupersededError`.
  await assert.rejects(
    // `isSuperseded` returns `true` right from the start.
    getPositionHistory(200074, { nowSeconds: now, fetchWindow: beforeStart.fetchWindow, isSuperseded: () => true }),

    // Must reject with `PositionHistorySupersededError`.
    PositionHistorySupersededError,

  // End of `assert.rejects`.
  );

  // Zero network requests were made.
  assert.equal(beforeStart.calls.length, 0);

  // Case 3: Replaced while a capped 700-row window is being split — the recursive split stops too.
  const busy = gateway(Array.from({ length: 700 }, (_, index) => row(index + 1, now - 60 - index * 600)));

  // Expect rejection during the recursive split.
  await assert.rejects(
    // Start loading a single busy window that requires splitting.
    getPositionHistory(200074, {
      // Pass fixed current time.
      nowSeconds: now,

      // Pass the busy gateway loader.
      fetchWindow: busy.fetchWindow,

      // Only 1 outer window.
      maxWindows: 1,

      // Mark as replaced once 2 requests have been made.
      isSuperseded: () => busy.calls.length >= 2,

    // End of options.
    }),

    // Must reject with `PositionHistorySupersededError`.
    PositionHistorySupersededError,

  // End of `assert.rejects`.
  );

  // Stopped right after the 2nd request inside the split.
  assert.equal(busy.calls.length, 2);

  // Case 4: A load that stays current (`isSuperseded: () => false`) is unaffected.
  // (3 windows with one trade each, then 2 empty windows: 5 requests.)
  const current = gateway(rows);

  // Run the full walk with `isSuperseded` always returning `false`.
  const history = await getPositionHistory(200074, {
    // Pass fixed current time.
    nowSeconds: now,

    // Pass the fake gateway loader.
    fetchWindow: current.fetchWindow,

    // Never superseded.
    isSuperseded: () => false,

  // End of `getPositionHistory` call.
  });

  // All 3 trades are returned in order.
  assert.deepEqual(history.map((record) => record.ticket), [1, 2, 3]);

  // All 5 windows (3 non-empty + 2 empty) were fetched.
  assert.equal(current.calls.length, 5);

// End of test.
});
