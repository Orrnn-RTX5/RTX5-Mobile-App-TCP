// ============================================================================
// FILE: src/market/quotePolicy.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `quotePolicy.ts`.
//   Verifies that:
//     1. `MARKET_QUOTE_STALE_AFTER_MS` is 15,000 ms (15 seconds), and
//        `isMarketQuoteStale` marks a quote stale only when `now - timeMs > 15_000`
//        or when `quote.stale === true`.
//     2. `isRecognizedMarketDataSource` matches known RTX hub source names
//        case-insensitively (`'rtx_market_data'`, `'RTXMD'`) and rejects
//        unknown sources (`'tiger_direct'`).
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import quote policy helpers and staleness constant under test.
import {
  isMarketQuoteStale,
  isRecognizedMarketDataSource,
  MARKET_QUOTE_STALE_AFTER_MS,
} from './quotePolicy';

// Test 1: Quotes are fresh up to 15,000 ms and become stale at 15,001 ms or when `stale: true`.
test('market quotes become stale only after fifteen seconds', () => {
  const now = 1_800_000_000_000;

  // Staleness threshold constant is 15,000 ms.
  assert.equal(MARKET_QUOTE_STALE_AFTER_MS, 15_000);

  // Exactly 15,000 ms old is still fresh (`false`).
  assert.equal(isMarketQuoteStale({ timeMs: now - 15_000 }, now), false);

  // 15,001 ms old is stale (`true`).
  assert.equal(isMarketQuoteStale({ timeMs: now - 15_001 }, now), true);

  // Explicit `stale: true` is immediately stale even at `timeMs: now`.
  assert.equal(isMarketQuoteStale({ timeMs: now, stale: true }, now), true);
});

// Test 2: Known RTX market-data source identifiers are recognized case-insensitively.
test('market-data source policy recognizes RTX hub labels without requiring UI badges', () => {
  assert.equal(isRecognizedMarketDataSource('rtx_market_data'), true);
  assert.equal(isRecognizedMarketDataSource('RTXMD'), true);
  assert.equal(isRecognizedMarketDataSource('tiger_direct'), false);
});
