// ============================================================================
// FILE: src/market/chartMarketSessionPolicy.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `resolveChartMarketSessionPolicy` and
//   `shouldRefreshChartHistoryOnSessionTransition` in `chartMarketSessionPolicy.ts`.
//   Verifies that:
//     1. Quote session phase (`quotePhase`) follows `quote_open` independently
//        from `trade_open` (e.g. after-hours symbols that still publish quotes).
//     2. The exact same rule applies across all symbol classes and broker suffixes.
//     3. Ambiguous phases (`pre_market`, `after_hours`, `unknown`) without
//        `quote_open` resolve to `'unknown'` rather than guessing.
//     4. Explicit `status: 'open'` or `status: 'closed'` is used as a fallback
//        when `quote_open` is omitted.
//     5. An `"instrument unavailable"` fallback payload without `session_close`
//        is treated as `'unknown'` (`insufficient_backend_evidence`) rather
//        than a confirmed market close.
//     6. History reconciliation is triggered only on a confirmed `'closed' -> 'open'`
//        session transition.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import the session policy resolver and session-transition refresh check under test.
import {
  resolveChartMarketSessionPolicy,
  shouldRefreshChartHistoryOnSessionTransition,
} from './chartMarketSessionPolicy';

// Test 1: `quote_open: true` resolves `quotePhase: 'open'` even when `status` is `'after_hours'` and `trade_open` is `false`.
test('uses quote activity independently from trading activity', () => {
  assert.deepEqual(
    resolveChartMarketSessionPolicy({
      symbol: 'AAPL',
      status: 'after_hours',
      quote_open: true,
      trade_open: false,
    }),
    {
      quotePhase: 'open',
      tradeOpen: false,
      sessionOpen: null,
      sessionClose: null,
      serverTime: null,
      reason: 'quote_open',
    },
  );
});

// Test 2: Every symbol and broker suffix follows `quote_open` identically.
test('applies the same per-symbol rule across asset classes and broker suffixes', () => {
  // Sample symbols across forex, metals, indices, stocks, commodities, and crypto (with and without suffixes).
  const symbols = [
    'EURUSD',
    'EURUSD.c',
    'XAUUSD',
    'XAUUSDm',
    'US30',
    'SPX500',
    'AAPL',
    'USOIL',
    'COPPER',
    'BTCUSD',
    'BTCUSDpro',
    'DOGEUSD',
  ];

  // Verify `quote_open: false` -> `'closed'` and `quote_open: true` -> `'open'` for every symbol.
  for (const symbol of symbols) {
    assert.equal(
      resolveChartMarketSessionPolicy({ symbol, status: 'closed', quote_open: false }).quotePhase,
      'closed',
      symbol,
    );

    assert.equal(
      resolveChartMarketSessionPolicy({ symbol, status: 'closed', quote_open: true }).quotePhase,
      'open',
      symbol,
    );
  }
});

// Test 3: When `quote_open` is absent and `status` is `'pre_market'`, `'after_hours'`, or `'unknown'`, `quotePhase` stays `'unknown'`.
test('does not guess pre-market, after-hours, or unknown quote activity', () => {
  for (const status of ['pre_market', 'after_hours', 'unknown'] as const) {
    assert.equal(
      resolveChartMarketSessionPolicy({ symbol: 'US30', status }).quotePhase,
      'unknown',
    );
  }
});

// Test 4: When `quote_open` is omitted, explicit `status: 'closed'` or `status: 'open'` is used as a fallback.
test('falls back to explicit open/closed status when quote_open is absent', () => {
  assert.equal(resolveChartMarketSessionPolicy({ symbol: 'XAUUSD', status: 'closed' }).quotePhase, 'closed');
  assert.equal(resolveChartMarketSessionPolicy({ symbol: 'BTCUSD', status: 'open' }).quotePhase, 'open');
});

// Test 5: A synthetic `"instrument unavailable"` payload without `session_close` resolves to `'unknown'` instead of `'closed'`.
test('treats instrument unavailable status payload without session_close as unknown rather than confirmed closed', () => {
  assert.deepEqual(
    resolveChartMarketSessionPolicy({
      symbol: 'ETHUSD',
      status: 'closed',
      quote_open: false,
      trade_open: false,
      message: 'instrument unavailable',
    }),
    {
      quotePhase: 'unknown',
      tradeOpen: false,
      sessionOpen: null,
      sessionClose: null,
      serverTime: null,
      reason: 'insufficient_backend_evidence',
    },
  );
});

// Test 6: History refresh on transition only fires when transitioning from confirmed `'closed'` to confirmed `'open'`.
test('requests one reconciliation only for a confirmed closed-to-open transition', () => {
  // Confirmed closed -> confirmed open triggers one history refresh.
  assert.equal(shouldRefreshChartHistoryOnSessionTransition('closed', 'open'), true);

  // Closed -> unknown does not trigger a refresh.
  assert.equal(shouldRefreshChartHistoryOnSessionTransition('closed', 'unknown'), false);

  // Unknown -> open does not trigger a refresh.
  assert.equal(shouldRefreshChartHistoryOnSessionTransition('unknown', 'open'), false);

  // Open -> open does not trigger a refresh.
  assert.equal(shouldRefreshChartHistoryOnSessionTransition('open', 'open'), false);
});
