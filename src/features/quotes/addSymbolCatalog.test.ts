// =============================================================================
// FILE: addSymbolCatalog.test.ts
//
// What this test file protects:
// The list of symbols offered in the "Add symbol" screen of Quotes (addSymbolCatalog). A symbol is
// a tradable instrument such as EURUSD (a currency pair) or XAUUSD (gold).
//
// How it checks: it runs the real catalog builder with sample broker lists and the user's
// watchlist and compares the result.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_ADD_SYMBOL_CATALOG, buildAddSymbolCatalog } from './addSymbolCatalog';

// When the broker sends its own symbol list, exactly that list is used, with the broker's own
// names (such as "EURUSD.c").
test('buildAddSymbolCatalog uses broker symbols when the instrument catalog is available', () => {
  assert.deepEqual(
    buildAddSymbolCatalog(['EURUSD.c', 'XAUUSDm'], ['BTCUSD']),
    ['EURUSD.c', 'XAUUSDm'],
  );
});

// When the broker list only repeats the user's watchlist, the app's built-in symbols are added
// after it, so the user still has something to add.
test('buildAddSymbolCatalog appends fallback choices when the broker catalog only echoes the watchlist', () => {
  const catalog = buildAddSymbolCatalog(['GBPUSD', 'XAUUSD', 'BTCUSD'], ['GBPUSD', 'XAUUSD', 'BTCUSD']);

  assert.deepEqual(catalog.slice(0, 3), ['GBPUSD', 'XAUUSD', 'BTCUSD']);
  assert.ok(catalog.includes('EURUSD'));
  assert.ok(catalog.includes('USDJPY'));
  assert.ok(catalog.includes('WTIUSD'));
});

// With an empty broker list, the user's existing symbols come first, then the full built-in list
// (forex, metals, crypto, indices, energy).
test('buildAddSymbolCatalog falls back to existing and curated symbols when broker catalog is empty', () => {
  const catalog = buildAddSymbolCatalog([], ['GBPUSD.c']);

  assert.equal(catalog[0], 'GBPUSD.c');
  assert.ok(catalog.includes('EURUSD'));
  assert.ok(catalog.includes('XAUUSD'));
  assert.ok(catalog.includes('BTCUSD'));
  assert.ok(catalog.includes('US30'));
  assert.ok(catalog.includes('WTIUSD'));
  assert.ok(catalog.length >= DEFAULT_ADD_SYMBOL_CATALOG.length);
});

// Spaces are trimmed, empty names are dropped, and "eurusd" and "EURUSD" count as the same symbol
// (the first spelling seen is kept).
test('buildAddSymbolCatalog trims symbols and removes duplicate casings', () => {
  assert.deepEqual(
    buildAddSymbolCatalog(null, [' eurusd ', 'EURUSD', '']),
    DEFAULT_ADD_SYMBOL_CATALOG.includes('EURUSD')
      ? ['eurusd', ...DEFAULT_ADD_SYMBOL_CATALOG.filter((symbol) => symbol !== 'EURUSD')]
      : ['eurusd', ...DEFAULT_ADD_SYMBOL_CATALOG],
  );
});
