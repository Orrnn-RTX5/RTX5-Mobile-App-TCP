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
  buildVerbatimWatchlistKeySet,
  getWatchlistProtectionKeys,
  isMarketSymbolCatalogScopedToWatchlist,
  isSymbolInVerbatimWatchlist,
  reconcileWatchlistSymbols,
  resolveQuoteFeedSymbols,
  shouldResetBloatedWatchlist,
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

// BR-2026-12-01MA8Q6G7HFGNPKQRQ4X382VH1: a large user-curated watchlist whose
// symbols the server has confirmed must never be reset to the starter list.
test('shouldResetBloatedWatchlist never wipes a protected user-edited watchlist', () => {
  const catalog = Array.from({ length: 30 }, (_, i) => `SYM${i}`);
  const bloatedUserList = [...catalog.slice(0, 24), 'NATGAS-F'];

  // No protection at all: the legacy bloated state may still be reset.
  assert.equal(
    shouldResetBloatedWatchlist({
      currentSymbols: bloatedUserList,
      catalogSymbols: catalog,
    }),
    true,
  );

  // Server-confirmed symbols present: reset is blocked.
  assert.equal(
    shouldResetBloatedWatchlist({
      currentSymbols: bloatedUserList,
      catalogSymbols: catalog,
      protectedKeys: getWatchlistProtectionKeys(['NATGAS-F'], []),
    }),
    false,
  );

  // Explicitly added this session: reset is blocked even before the server
  // refetch returns.
  assert.equal(
    shouldResetBloatedWatchlist({
      currentSymbols: bloatedUserList,
      catalogSymbols: catalog,
      protectedKeys: getWatchlistProtectionKeys([], ['XAUEUR', 'XPDUSD']),
    }),
    false,
  );

  // A normal-sized list is never bloated, protected or not.
  assert.equal(
    shouldResetBloatedWatchlist({
      currentSymbols: ['EURUSD', 'GBPUSD'],
      catalogSymbols: catalog,
    }),
    false,
  );
});

// Catalog pruning must keep protected symbols verbatim even when the catalog
// is partial or uses different hyphenation, while still removing truly
// delisted unprotected symbols and migrating casing.
test('reconcileWatchlistSymbols preserves server-confirmed and session-added hyphenated symbols', () => {
  const currentSymbols = [
    'EURUSD',
    'NATGAS-F',
    'XAUEUR',
    'XPDUSD',
    'SILVER-PERP',
    'XAGAUD',
    'DELISTED1',
    'xauusd',
  ];
  // Partial catalog: missing the hyphenated variants entirely.
  const partialCatalog = ['EURUSD', 'NATGAS', 'SILVER', 'XAUUSD'];

  const reconciled = reconcileWatchlistSymbols({
    currentSymbols,
    catalogSymbols: partialCatalog,
    protectedKeys: getWatchlistProtectionKeys(
      ['XAUEUR', 'XPDUSD'],
      ['NATGAS-F', 'SILVER-PERP', 'XAGAUD'],
    ),
  });

  // Protected hyphenated symbols survive verbatim; the delisted unprotected
  // symbol is removed; lowercase xauusd migrates to the broker casing.
  assert.deepEqual(reconciled, [
    'EURUSD',
    'NATGAS-F',
    'XAUEUR',
    'XPDUSD',
    'SILVER-PERP',
    'XAGAUD',
    'XAUUSD',
  ]);
});

test('reconcileWatchlistSymbols without protection still prunes symbols missing from the catalog', () => {
  assert.deepEqual(
    reconcileWatchlistSymbols({
      currentSymbols: ['EURUSD', 'NATGAS-F', 'BTCUSD'],
      catalogSymbols: ['EURUSD', 'NATGAS', 'BTCUSD'],
    }),
    ['EURUSD', 'BTCUSD'],
  );

  // Empty catalog: nothing can be proven delisted, so keep the deduped list.
  assert.deepEqual(
    reconcileWatchlistSymbols({
      currentSymbols: ['EURUSD', 'eurusd', 'NATGAS-F'],
      catalogSymbols: [],
    }),
    ['EURUSD', 'NATGAS-F'],
  );
});

// The picker must use verbatim keys: NATGAS-F is not NATGAS and SILVER-PERP
// is not SILVER, while casing differences still count as the same symbol.
test('verbatim picker keys keep hyphenated broker variants distinct', () => {
  const watchlistKeys = buildVerbatimWatchlistKeySet(['NATGAS-F', 'SILVER-PERP', 'EURUSD']);

  assert.equal(isSymbolInVerbatimWatchlist('NATGAS-F', watchlistKeys), true);
  assert.equal(isSymbolInVerbatimWatchlist('natgas-f', watchlistKeys), true);
  assert.equal(isSymbolInVerbatimWatchlist('NATGAS', watchlistKeys), false);
  assert.equal(isSymbolInVerbatimWatchlist('SILVER-PERP', watchlistKeys), true);
  assert.equal(isSymbolInVerbatimWatchlist('SILVER', watchlistKeys), false);
  assert.equal(isSymbolInVerbatimWatchlist('EURUSD', watchlistKeys), true);
  assert.equal(isSymbolInVerbatimWatchlist('XAUEUR', watchlistKeys), false);
});
