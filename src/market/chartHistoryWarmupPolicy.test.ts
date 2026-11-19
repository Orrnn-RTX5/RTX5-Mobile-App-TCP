// ============================================================================
// FILE: src/market/chartHistoryWarmupPolicy.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `resolveChartSelectionHistoryWarmLimit` in
//   `chartHistoryWarmupPolicy.ts`. Verifies that:
//     1. Every symbol class requests the deeper 500-bar history window
//        (`CLOSED_MARKET_HISTORY_WARM_LIMIT`) when the backend explicitly
//        reports `quote_open: false`.
//     2. Open (`quote_open: true`), empty (`{}`), `undefined`, or `null`
//        status inputs stay on the fast 120-bar window (`INITIAL_HISTORY_LIMIT`).
//     3. Crypto maintenance closures follow `quote_open` just like any other
//        instrument rather than using hardcoded asset-class exceptions.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import the two candle history page-size constants (500 bars for closed market, 120 bars for initial open/unknown).
import {
  CLOSED_MARKET_HISTORY_WARM_LIMIT,
  INITIAL_HISTORY_LIMIT,
} from '../domain/candles/stream/liveCandleStream/types';

// Import the policy function under test.
import { resolveChartSelectionHistoryWarmLimit } from './chartHistoryWarmupPolicy';

// Test 1: When `quote_open` is explicitly `false`, every asset class receives `CLOSED_MARKET_HISTORY_WARM_LIMIT`.
test('deep-warms every symbol class only when its backend quote session is explicitly closed', () => {
  // Representative list of forex, metals, indices, equities, commodities, and crypto symbols.
  const symbols = [
    'EURUSD',
    'XAUUSD',
    'US30',
    'AAPL',
    'USOIL',
    'BTCUSD',
    'BTCUSD.pro',
  ];

  // Loop through each symbol and confirm `quote_open: false` always resolves to `CLOSED_MARKET_HISTORY_WARM_LIMIT`.
  for (const symbol of symbols) {
    assert.equal(
      resolveChartSelectionHistoryWarmLimit({ quote_open: false }),
      CLOSED_MARKET_HISTORY_WARM_LIMIT,
      symbol,
    );
  }
});

// Test 2: Open or unknown `quote_open` values always use the lightweight `INITIAL_HISTORY_LIMIT` window.
test('keeps open, continuously streaming, and unknown symbols on the lightweight first window', () => {
  // Explicit `quote_open: true` uses the lightweight initial window.
  assert.equal(resolveChartSelectionHistoryWarmLimit({ quote_open: true }), INITIAL_HISTORY_LIMIT);

  // Missing `quote_open` property uses the lightweight initial window.
  assert.equal(resolveChartSelectionHistoryWarmLimit({}), INITIAL_HISTORY_LIMIT);

  // `undefined` status uses the lightweight initial window.
  assert.equal(resolveChartSelectionHistoryWarmLimit(undefined), INITIAL_HISTORY_LIMIT);

  // `null` status uses the lightweight initial window.
  assert.equal(resolveChartSelectionHistoryWarmLimit(null), INITIAL_HISTORY_LIMIT);
});

// Test 3: Crypto maintenance closure is driven purely by `quote_open: false` vs `quote_open: true`.
test('crypto maintenance closure follows backend state instead of an asset-class exception', () => {
  // When backend reports `quote_open: false` (e.g. exchange maintenance), request the deeper closed-market window.
  assert.equal(
    resolveChartSelectionHistoryWarmLimit({ quote_open: false }),
    CLOSED_MARKET_HISTORY_WARM_LIMIT,
  );

  // When backend reports `quote_open: true`, keep the fast initial window.
  assert.equal(
    resolveChartSelectionHistoryWarmLimit({ quote_open: true }),
    INITIAL_HISTORY_LIMIT,
  );
});
