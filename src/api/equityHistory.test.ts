// ============================================================================
// FILE: src/api/equityHistory.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This unit test suite tests `buildEquityHistoryPath`, `resolveEquityHistoryRange`,
// and `parseEquityHistoryRows` in `src/api/equityHistory.ts`, verifying that:
//   1. Equity history queries `GET /account/{login}/equity?from=<s >&to=<s >`
//      and rejects non-numeric login IDs.
//   2. UI period selectors ('1d', '24h', '7d', '30d', '90d', '1y', or unknown)
//      map to the expected Unix-second `{ from, to }` windows.
//   3. Equity rows are validated and sorted in ascending chronological order.
//
// NOTE: This is a unit test file and does not directly render UI.
// ============================================================================

// Import strict assertion library from Node
import assert from 'node:assert/strict';

// Import Node's built-in test runner
import test from 'node:test';

// Import equity history path, range, and row parser helpers under test
import {
  buildEquityHistoryPath,
  parseEquityHistoryRows,
  resolveEquityHistoryRange,
} from './equityHistory';

// Fixed reference timestamp in milliseconds and seconds for deterministic range calculations
const NOW_MS = 1790241600_000;
const NOW_S = 1790241600;

// Verify that `buildEquityHistoryPath` constructs `/account/{login}/equity?from=...&to=...` and validates login
test('equity history uses GET /account/{login}/equity with unix-second from/to', () => {
  assert.equal(
    buildEquityHistoryPath(200074, { from: NOW_S - 86400, to: NOW_S }),
    `/account/200074/equity?from=${NOW_S - 86400}&to=${NOW_S}`,
  );

  assert.throws(() => buildEquityHistoryPath('abc', { from: 0, to: 1 }), /Login ID is required/);
});

// Verify that `resolveEquityHistoryRange` maps period strings ('1d', '24h', '7d', '30d', '90d', '1y') to Unix-second windows
test('period options map to from/to windows; default and unknown are the last 24 h', () => {
  assert.deepEqual(resolveEquityHistoryRange(undefined, NOW_MS), { from: NOW_S - 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('1d', NOW_MS), { from: NOW_S - 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('24h', NOW_MS), { from: NOW_S - 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('7d', NOW_MS), { from: NOW_S - 7 * 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('30d', NOW_MS), { from: NOW_S - 30 * 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('90d', NOW_MS), { from: NOW_S - 90 * 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('1y', NOW_MS), { from: NOW_S - 365 * 86400, to: NOW_S });
  assert.deepEqual(resolveEquityHistoryRange('bogus', NOW_MS), { from: NOW_S - 86400, to: NOW_S });
});

// Verify that `parseEquityHistoryRows` filters out incomplete rows and sorts valid points ascending by `time`
test('equity rows map the contract shape and sort ascending by time', () => {
  assert.deepEqual(
    parseEquityHistoryRows([
      { equity: 10000.15, balance: 10000, margin: 11.37, free_margin: 9988.78, time: 1790241560 },
      { equity: 10000, balance: 10000, margin: 0, free_margin: 10000, time: 1790241500 },
      { balance: 1, time: 1 },
      null,
    ]),
    [
      { equity: 10000, balance: 10000, margin: 0, free_margin: 10000, time: 1790241500 },
      { equity: 10000.15, balance: 10000, margin: 11.37, free_margin: 9988.78, time: 1790241560 },
    ],
  );

  assert.deepEqual(parseEquityHistoryRows({ history: [] }), []);
});
