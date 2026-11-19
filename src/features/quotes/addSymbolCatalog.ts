// =============================================================================
// FILE: addSymbolCatalog.ts
//
// What this file does:
// Builds the list of symbols the user can pick from on the "Add Symbol" screen (opened with the
// "+" button on the Quotes screen). A symbol is the name of a tradable market, for example EURUSD
// (euro vs US dollar) or XAUUSD (gold).
//
// Normally the list is simply what the broker's server says it offers. But sometimes the server
// sends nothing, or only the symbols already in the user's watchlist. Then the list is filled up
// with the user's current symbols and a built-in default list, so the user still has something to
// add.
//
// Used by: the Quotes screen.
// =============================================================================

// The default watchlist and the check "does the server list only contain the watchlist?".
import {
  DEFAULT_QUOTE_WATCHLIST,
  isMarketSymbolCatalogScopedToWatchlist,
} from './quoteWatchlistDefaults';

// The built-in fallback list: the default watchlist plus common currency pairs, metals (silver,
// platinum, palladium), crypto coins, stock indices (US30, NAS100, ...) and energy/commodities
// (oil, natural gas, copper). Object.freeze makes the list read-only.
export const DEFAULT_ADD_SYMBOL_CATALOG: readonly string[] = Object.freeze([
  ...DEFAULT_QUOTE_WATCHLIST,

  // More currency pairs.
  'AUDCAD',
  'AUDCHF',
  'AUDJPY',
  'AUDUSD',
  'EURGBP',
  'EURJPY',
  'GBPJPY',
  'NZDUSD',
  'USDCAD',
  'USDCHF',

  // Metals: silver, platinum, palladium.
  'XAGUSD',
  'XPTUSD',
  'XPDUSD',

  // Crypto coins: Ethereum, Litecoin, Ripple.
  'ETHUSD',
  'LTCUSD',
  'XRPUSD',

  // Stock market indices (USA, Germany, UK, Japan).
  'US30',
  'NAS100',
  'SPX500',
  'GER40',
  'UK100',
  'JPN225',

  // Energy and commodities: two kinds of crude oil, natural gas, copper.
  'WTIUSD',
  'BRENTUSD',
  'NATGAS',
  'COPPERUSD',
]);

// Adds a symbol to the list only if it is not empty and not already there. The duplicate check
// ignores upper/lower case, but the symbol is added with its original spelling.
const pushUniqueSymbol = (target: string[], seen: Set<string>, symbol: string | null | undefined) => {
  // Remove spaces around the name. Skip empty names.
  const trimmed = symbol?.trim();
  if (!trimmed) return;

  // Upper-case copy used only for the duplicate check.
  const key = trimmed.toUpperCase();
  if (seen.has(key)) return;

  // Remember it and add it to the list.
  seen.add(key);
  target.push(trimmed);
};

/**
 * Returns the symbols to show on the Add Symbol screen.
 * - apiSymbols: the symbols the broker's server offers (may be missing).
 * - existingSymbols: the symbols already in the user's watchlist.
 * The server's symbols always come first, in the server's order, with duplicates removed.
 */
export const buildAddSymbolCatalog = (
  apiSymbols: readonly string[] | null | undefined,
  existingSymbols: readonly string[] = [],
): string[] => {
  // The result list, and the set of names already added.
  const ordered: string[] = [];
  const seen = new Set<string>();

  // No server list counts as an empty list.
  const brokerSymbols = apiSymbols ?? [];

  // Add the fallback names when the server sent nothing, or when the server's list only holds the
  // user's own watchlist (so it is clearly not the full list).
  const shouldAppendFallbackCatalog =
    brokerSymbols.length === 0 ||
    isMarketSymbolCatalogScopedToWatchlist(brokerSymbols, existingSymbols);

  // Put the server's symbols in first.
  brokerSymbols.forEach((symbol) => pushUniqueSymbol(ordered, seen, symbol));

  // The server sent a real full list: use only that.
  if (!shouldAppendFallbackCatalog) {
    return ordered;
  }

  // Otherwise add the user's watchlist symbols, then the built-in list (duplicates are skipped).
  existingSymbols.forEach((symbol) => pushUniqueSymbol(ordered, seen, symbol));
  DEFAULT_ADD_SYMBOL_CATALOG.forEach((symbol) => pushUniqueSymbol(ordered, seen, symbol));

  return ordered;
};
