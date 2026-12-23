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
 * Builds the set of verbatim watchlist keys for a list of symbols.
 *
 * Keys use `normalizeQuoteSymbolKey`, which upper-cases and removes slashes
 * and spaces but keeps every other character. Hyphenated broker variants such
 * as `NATGAS-F` and `SILVER-PERP` therefore stay distinct from `NATGAS` and
 * `SILVER`, matching the store's verbatim identity check in `addQuoteSymbol`.
 */
export const buildVerbatimWatchlistKeySet = (
  symbols: readonly string[] = [],
): Set<string> => {
  const keys = new Set<string>();
  for (const symbol of symbols) {
    const key = normalizeQuoteSymbolKey(symbol);
    if (key) {
      keys.add(key);
    }
  }
  return keys;
};

/**
 * True when `symbol` is already in the watchlist under its verbatim key, so
 * the Add Symbol picker shows distinct hyphenated broker symbols correctly.
 */
export const isSymbolInVerbatimWatchlist = (
  symbol: string,
  watchlistKeys: ReadonlySet<string>,
): boolean => watchlistKeys.has(normalizeQuoteSymbolKey(symbol));

/**
 * Builds the protection key set for watchlist reconciliation: symbols the
 * server has confirmed plus symbols the user explicitly added this session.
 * Protected symbols must survive catalog repairs even when the broker
 * catalog is partial or spells a variant differently.
 */
export const getWatchlistProtectionKeys = (
  serverSymbols: readonly string[] = [],
  sessionAddedSymbols: readonly string[] = [],
): Set<string> => {
  const keys = buildVerbatimWatchlistKeySet(serverSymbols);
  buildVerbatimWatchlistKeySet(sessionAddedSymbols).forEach((key) => keys.add(key));
  return keys;
};

/**
 * True when a watchlist is suspiciously large compared with the broker
 * catalog - the legacy state where an old version seeded the whole catalog.
 */
export const isBloatedWatchlistSized = (
  currentCount: number,
  catalogCount: number,
): boolean => currentCount >= Math.max(20, Math.floor(catalogCount * 0.8));

/**
 * True only when a bloated watchlist may safely be reset to the starter
 * list. Any protected symbol (server-confirmed or explicitly added this
 * session) blocks the reset so a user-edited list is never wiped.
 */
export const shouldResetBloatedWatchlist = ({
  currentSymbols,
  catalogSymbols,
  protectedKeys,
}: Readonly<{
  currentSymbols: readonly string[];
  catalogSymbols: readonly string[];
  protectedKeys?: ReadonlySet<string>;
}>): boolean => {
  if (protectedKeys && protectedKeys.size > 0) {
    return false;
  }
  return isBloatedWatchlistSized(currentSymbols.length, catalogSymbols.length);
};

/**
 * Repairs a watchlist against the broker catalog without losing protected
 * symbols. Symbols are first matched to the broker's exact names; a symbol
 * is then kept when it is in the catalog or its verbatim key is protected.
 * Order is preserved and duplicates are removed by verbatim key.
 */
export const reconcileWatchlistSymbols = ({
  currentSymbols,
  catalogSymbols,
  protectedKeys,
}: Readonly<{
  currentSymbols: readonly string[];
  catalogSymbols: readonly string[];
  protectedKeys?: ReadonlySet<string>;
}>): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];

  if (catalogSymbols.length === 0) {
    for (const symbol of currentSymbols) {
      const key = normalizeQuoteSymbolKey(symbol);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(symbol);
    }
    return result;
  }

  const availableSymbolsSet = new Set(catalogSymbols);
  const resolvedSymbols = resolveQuoteFeedSymbols(currentSymbols, catalogSymbols);

  resolvedSymbols.forEach((symbol, index) => {
    const originalSymbol = currentSymbols[index] ?? symbol;
    const key = normalizeQuoteSymbolKey(symbol);
    const originalKey = normalizeQuoteSymbolKey(originalSymbol);
    if (!key || seen.has(key)) return;

    const inCatalog = availableSymbolsSet.has(symbol);
    const isProtected =
      Boolean(protectedKeys) &&
      (protectedKeys?.has(key) === true || (originalKey.length > 0 && protectedKeys?.has(originalKey) === true));

    if (inCatalog || isProtected) {
      seen.add(key);
      result.push(symbol);
    }
  });

  return result;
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
