// =============================================================================
// FILE: quoteWatchlistDefaults.test.ts
//
// What this test file protects:
// How the Quotes watchlist symbols are matched to the broker's real symbol names
// (quoteWatchlistDefaults). Brokers often add endings to names (EURUSD.c, XAUUSDm, BTCUSD.P). The
// app must subscribe to the exact names the user chose and never guess a different instrument.
//
// How it checks: it runs the real functions with sample watchlists and broker symbol lists.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildDefaultQuoteWatchlist,
  isMarketSymbolCatalogScopedToWatchlist,
  resolveQuoteFeedSymbols,
} from './quoteWatchlistDefaults';

// A plain "BTCUSD" is not swapped for "BTCUSDm" just because the broker has it.
test('resolveQuoteFeedSymbols never guesses suffixed broker instruments from base symbols', () => {
  assert.deepEqual(
    resolveQuoteFeedSymbols(['BTCUSD', 'GBPUSD', 'XAUUSD'], ['BTCUSDm', 'GBPUSD.c', 'XAUUSDm']),
    ['BTCUSD', 'GBPUSD', 'XAUUSD'],
  );
});

// A broker list that only repeats the watchlist (maybe plus a few) counts as "only the watchlist";
// a full list that is bigger than the watchlist does not.
test('isMarketSymbolCatalogScopedToWatchlist detects broker catalogs that only echo selected symbols', () => {
  assert.equal(
    isMarketSymbolCatalogScopedToWatchlist(['GBPUSD', 'XAUUSD', 'BTCUSD'], ['GBPUSD', 'XAUUSD', 'BTCUSD']),
    true,
  );

  assert.equal(
    isMarketSymbolCatalogScopedToWatchlist(['GBPUSD', 'XAUUSD', 'BTCUSD'], ['GBPUSD', 'XAUUSD', 'BTCUSD', 'WTIUSD']),
    true,
  );

  assert.equal(
    isMarketSymbolCatalogScopedToWatchlist(['GBPUSD', 'XAUUSD', 'BTCUSD', 'WTIUSD'], ['GBPUSD', 'XAUUSD', 'BTCUSD']),
    false,
  );
});

// Exact broker names that the user picked are kept as they are.
test('resolveQuoteFeedSymbols preserves requested broker variants that already exist', () => {
  assert.deepEqual(
    resolveQuoteFeedSymbols(
      ['EURUSD.X1782', 'EURUSD.Y1783', 'BTCUSD.P'],
      ['EURUSD', 'EURUSD.X1782', 'EURUSD.Y1783', 'BTCUSD.P'],
    ),
    ['EURUSD.X1782', 'EURUSD.Y1783', 'BTCUSD.P'],
  );
});

// A saved name in lower case is matched to the broker's exact spelling.
test('resolveQuoteFeedSymbols matches broker variants by feed key when casing differs', () => {
  assert.deepEqual(
    resolveQuoteFeedSymbols(
      ['eurusd.x1782', 'btcusd.p'],
      ['EURUSD', 'EURUSD.X1782', 'BTCUSD.P'],
    ),
    ['EURUSD.X1782', 'BTCUSD.P'],
  );
});

// Before the broker list has loaded, saved lower-case names are turned into upper case.
test('resolveQuoteFeedSymbols normalizes persisted lowercase symbols before market catalog loads', () => {
  assert.deepEqual(
    resolveQuoteFeedSymbols(['xauusd', 'btcusd', 'gbpusd'], []),
    ['XAUUSD', 'BTCUSD', 'GBPUSD'],
  );
});

// The starting watchlist only takes built-in symbols the broker offers under exactly that name.
test('buildDefaultQuoteWatchlist keeps only exact curated identities available from the broker', () => {
  assert.deepEqual(
    buildDefaultQuoteWatchlist(['BTCUSDm', 'XAUUSDm', 'GBPUSD.c', 'EURUSD', 'USDJPY']),
    ['EURUSD', 'USDJPY'],
  );
});

// When the broker lists both "btcusd" and "BTCUSD", the upper-case one is used, whatever the
// order.
test('resolveQuoteFeedSymbols prefers the canonical-cased symbol when a duplicate exists', () => {
  // Repro of the BTCUSD bug: broker_3's catalog exposed both a stale lowercase
  // "btcusd" (0 ticks) and the canonical "BTCUSD" (live ticks). We must
  // subscribe to the canonical one regardless of which row came first.
  assert.deepEqual(
    resolveQuoteFeedSymbols(['BTCUSD'], ['btcusd', 'BTCUSD']),
    ['BTCUSD'],
  );

  assert.deepEqual(
    resolveQuoteFeedSymbols(['BTCUSD'], ['BTCUSD', 'btcusd']),
    ['BTCUSD'],
  );
});
