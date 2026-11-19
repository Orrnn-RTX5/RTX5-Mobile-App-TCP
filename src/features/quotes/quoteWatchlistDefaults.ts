// =============================================================================
// FILE: quoteWatchlistDefaults.ts
//
// What this file does:
// Helpers for the Quotes screen's watchlist (the user's list of symbols with live prices):
// - The default watchlist for a new user (EURUSD, GBPUSD, USDJPY, XAUUSD = gold, BTCUSD =
//   bitcoin).
// - Matching the names the app asks for with the exact names the broker uses. Brokers often add a
//   suffix or use different spelling (for example "EURUSD.pro" or "EURUSDm"), and the live price
//   feed only works with the broker's exact name.
// - A check that tells whether the broker's "all symbols" list is really only the user's
//   watchlist.
//
// Used by: the Quotes screen and addSymbolCatalog.ts.
// =============================================================================

// Symbol name cleaners: one that keeps the broker's suffix spelling (for sending to the feed), and
// ones that make a comparison key (upper case, no spaces or "/").
import { normalizeQuoteTransportSymbol } from '../../api/ws/quoteSubscriptionState';
import { normalizeQuoteSymbolKey, normalizeSymbol } from '../../domain/symbols';

// The symbols shown to a user who has not chosen any yet.
export const DEFAULT_QUOTE_WATCHLIST = [
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
  'BTCUSD',
] as const;

// Chooses between two broker names that clean to the same key: keep the one that already looks
// exactly like the clean key; if neither does, keep the one seen first.
// Some brokers expose duplicate instruments under both canonical and stale
// casings (e.g. "BTCUSD" alongside a leftover lowercase "btcusd" that delivers
// no ticks). When that happens, prefer the canonical form — the entry whose
// raw symbol already matches its normalized key — so subscriptions land on
// the instrument that actually streams prices.
const preferCanonical = (
  existing: string | undefined,
  candidate: string,
  key: string,
): string => {
  // First name seen for this key: take it.
  if (!existing) return candidate;

  // The name already chosen is the clean form: keep it.
  if (existing === key) return existing;

  // The new name is the clean form: switch to it.
  if (candidate === key) return candidate;

  // Both are non-canonical; keep the first-seen entry.
  return existing;
};

// Makes a lookup table "cleaned name -> broker's exact name" for every symbol the broker offers,
// using the canonical symbol cleaner.
const buildAvailableSymbolLookup = (availableSymbols: readonly string[]): Map<string, string> => {
  const byNormalized = new Map<string, string>();

  for (const symbol of availableSymbols) {
    // Clean the name; skip names that become empty; keep the best broker name for each key.
    const normalized = normalizeSymbol(symbol);
    if (!normalized) continue;
    byNormalized.set(normalized, preferCanonical(byNormalized.get(normalized), symbol, normalized));
  }

  return byNormalized;
};

// The same lookup table, built with the quote key cleaner. Used first, for an exact key match.
const buildAvailableSymbolKeyLookup = (availableSymbols: readonly string[]): Map<string, string> => {
  const byKey = new Map<string, string>();

  for (const symbol of availableSymbols) {
    // Clean the name; skip names that become empty; keep the best broker name for each key.
    const key = normalizeQuoteSymbolKey(symbol);
    if (!key) continue;
    byKey.set(key, preferCanonical(byKey.get(key), symbol, key));
  }

  return byKey;
};

/**
 * True when the broker's list of available symbols contains nothing except symbols that are
 * already in the watchlist. This happens when the server only returns the user's own symbols
 * instead of everything it offers. The caller then knows the list is incomplete.
 */
export const isMarketSymbolCatalogScopedToWatchlist = (
  availableSymbols: readonly string[] = [],
  watchlistSymbols: readonly string[] = [],
): boolean => {
  // One of the lists is empty: nothing to compare.
  if (availableSymbols.length === 0 || watchlistSymbols.length === 0) {
    return false;
  }

  // Clean keys of all watchlist symbols. Stop if none are left.
  const watchlistKeys = new Set(
    watchlistSymbols
      .map((symbol) => normalizeQuoteSymbolKey(symbol))
      .filter(Boolean),
  );

  if (watchlistKeys.size === 0) {
    return false;
  }

  // Clean keys of the available symbols, without duplicates.
  const availableKeys = Array.from(new Set(
    availableSymbols
      .map((symbol) => normalizeQuoteSymbolKey(symbol))
      .filter(Boolean),
  ));

  // More available symbols than watchlist symbols: it is a real full list.
  if (availableKeys.length === 0 || availableKeys.length > watchlistKeys.size) {
    return false;
  }

  // Otherwise it is "only the watchlist" when every available symbol is in the watchlist.
  return availableKeys.every((key) => watchlistKeys.has(key));
};

/**
 * Turns the symbols the app wants prices for into the broker's exact names, so the live feed
 * subscription works. Symbols with no match are kept as they are.
 */
export const resolveQuoteFeedSymbols = (
  requestedSymbols: readonly string[],
  availableSymbols: readonly string[] = [],
): string[] => {
  // The broker's list is not known yet: just clean each name for the feed and drop empty ones.
  if (availableSymbols.length === 0) {
    return requestedSymbols.map(normalizeQuoteTransportSymbol).filter(Boolean);
  }

  // Build both lookup tables once.
  const availableByKey = buildAvailableSymbolKeyLookup(availableSymbols);
  const availableByNormalized = buildAvailableSymbolLookup(availableSymbols);

  return requestedSymbols.map((symbol) => {
    // First try an exact match on the cleaned key.
    const exact = availableByKey.get(normalizeQuoteSymbolKey(symbol));
    if (exact) {
      return exact;
    }

    // Then try the canonical name; if that also fails, keep the original name.
    const normalized = normalizeSymbol(symbol);

    return (normalized && availableByNormalized.get(normalized)) || symbol;
  });
};

/**
 * Builds the starting watchlist for a new user.
 */
export const buildDefaultQuoteWatchlist = (availableSymbols: string[]): string[] => {
  // The broker's list is not known: use the built-in defaults.
  if (availableSymbols.length === 0) {
    return [...DEFAULT_QUOTE_WATCHLIST];
  }

  // Translate the defaults to the broker's exact names and keep only those the broker really
  // offers.
  const defaults = resolveQuoteFeedSymbols([...DEFAULT_QUOTE_WATCHLIST], availableSymbols)
    .filter((symbol) => availableSymbols.includes(symbol));

  // If none of the defaults exist at this broker, use the first 5 symbols the broker offers.
  return defaults.length > 0 ? defaults : availableSymbols.slice(0, 5);
};
