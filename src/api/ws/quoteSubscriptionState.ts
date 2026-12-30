/**
 * ============================================================================
 * FILE: quoteSubscriptionState.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   To get live prices the app tells the server: "send me prices for these
 *   symbols". That request is called a subscription. This file holds the
 *   small helpers that keep the list of wanted symbols correct:
 *     1. Write a symbol name exactly the way the server expects it.
 *     2. Count how many screens want each symbol.
 *     3. Build the final list of symbols to ask the server for.
 *
 * WHY WE NEED IT
 *   Many screens can want the same symbol at the same time (the quotes list,
 *   the chart, the order ticket). We must ask the server for it only once,
 *   and we must stop asking only when the LAST screen is done with it.
 *   Also, a broker can have several versions of one instrument (for example
 *   EURUSD, EURUSD.c and EURUSDm). They are different products with
 *   different prices, so the name must be sent exactly as the broker spells
 *   it and must never be replaced by a "similar" name.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket) uses all helpers.
 *   - quoteWatchlistDefaults (the default quotes list) uses the name helper.
 *
 * HOW IT WORKS (step by step)
 *   1. A screen asks for prices of some symbols.
 *   2. Each name is cleaned into its "transport" form (SECTION 1 and 2).
 *   3. The counter of each symbol goes up by one (SECTION 3). When the
 *      screen leaves, it goes down by one. At zero the symbol is forgotten.
 *   4. The final list is built from the counters plus the "sticky" symbols
 *      that must always stay subscribed (SECTION 4).
 *
 * IMPORTANT
 *   These are pure functions. They never talk to the server and never
 *   change the values given to them. They return new values instead.
 *
 * WORDS YOU WILL SEE
 *   - symbol           : the name of a trading instrument, like EURUSD.
 *   - suffix           : extra letters a broker adds to a name, like the
 *                        ".c" in EURUSD.c or the "m" in XAUUSDm.
 *   - stem             : the main part of the name before the suffix.
 *   - transport symbol : the exact spelling that is sent to the server.
 *   - consumer         : one screen or feature that wants prices.
 *   - delta            : the change to apply to a counter (plus or minus 1).
 *   - sticky symbol    : a symbol that stays subscribed even when no screen
 *                        is counting it right now.
 */

// ----------------------------------------------------------------------------
// SECTION 0: IMPORTS
// ----------------------------------------------------------------------------

// The shared helper that makes a symbol name upper case and removes spaces
// and slashes.
import { normalizeQuoteSymbolKey } from '../../domain/symbols';

// ----------------------------------------------------------------------------
// SECTION 1: WRITE ONE SYMBOL THE WAY THE SERVER EXPECTS IT
// Examples:
//   "xauusd"   becomes XAUUSD     (all upper case)
//   "EUR/USD"  becomes EURUSD     (the slash is removed)
//   "GBPUSD.c" stays   GBPUSD.c   (the broker suffix keeps its spelling)
//   "XAUUSDm"  stays   XAUUSDm    (the small "m" at the end is a suffix)
// ----------------------------------------------------------------------------

const MAX_TRANSPORT_SYMBOL_CACHE_SIZE = 1024;
const transportSymbolCache = new Map<string, string>();

export const normalizeQuoteTransportSymbol = (symbol: string): string => {
  const cached = transportSymbolCache.get(symbol);
  if (cached !== undefined) {
    return cached;
  }

  // Remove spaces around the name, then remove every slash and space inside.
  const compact = symbol.trim().replace(/[\/\s]+/g, '');

  // Nothing left: there is no symbol. Answer with an empty text.
  if (!compact) {
    return '';
  }

  // Uppercase the instrument stem while preserving broker-authoritative suffix
  // spelling (for example `.pro`, `.c`, or trailing `m`). Identity comparisons
  // use the canonical key elsewhere, but transport must send the broker's exact name.
  // Find where a suffix starts when it is marked by a dot, underscore or dash.
  // The answer is a position in the text, or -1 when there is none.
  const separatorSuffixStart = compact.search(/[._-]/);

  // Find the first small (lower case) letter. A broker suffix is often
  // written in small letters. Again -1 means "none found".
  const lowercaseSuffixStart = compact.search(/[a-z]/);

  // Decide where the suffix really starts:
  const suffixStart = separatorSuffixStart > 0

    // a separator that is not the very first character wins,
    ? separatorSuffixStart

    // otherwise use the first small letter, but only if it is not the very
    // first character (a name typed fully in small letters has no suffix),
    : lowercaseSuffixStart > 0
      ? lowercaseSuffixStart

      // otherwise there is no suffix at all.
      : -1;

  // A suffix was found.
  const normalized = suffixStart > 0
    // Make only the stem upper case and glue the suffix back unchanged.
    ? `${normalizeQuoteSymbolKey(compact.slice(0, suffixStart))}${compact.slice(suffixStart)}`
    // No suffix: make the whole name upper case.
    : normalizeQuoteSymbolKey(compact);

  if (transportSymbolCache.size >= MAX_TRANSPORT_SYMBOL_CACHE_SIZE) {
    transportSymbolCache.clear();
  }
  transportSymbolCache.set(symbol, normalized);
  return normalized;
};

// Picks the broker-exact spelling when two case-equivalent variants (e.g.
// `XAUUSDm` vs `XAUUSDM`, `EURUSD.pro` vs `EURUSD.PRO`) appear together so
// subscription sets never emit duplicate entries or fight over casing.
const preferExactTransportSpelling = (existing: string, incoming: string): string => {
  const existingIsUpper = existing === existing.toUpperCase();
  const incomingIsUpper = incoming === incoming.toUpperCase();
  if (existingIsUpper && !incomingIsUpper) {
    return incoming;
  }
  return existing;
};

// ----------------------------------------------------------------------------
// SECTION 2: FROM ONE REQUESTED SYMBOL TO THE LIST TO SUBSCRIBE
// The answer is a list because the callers work with lists. Today the list
// holds exactly one name: the exact one that was asked for.
// ----------------------------------------------------------------------------

export const resolveQuoteTransportSymbols = (symbol: string): string[] => {
  // Clean the name into its transport form.
  const transportSymbol = normalizeQuoteTransportSymbol(symbol);

  // An empty name gives an empty list: nothing to subscribe.
  if (!transportSymbol) {
    return [];
  }

  // A base symbol is a different broker instrument, not a fallback transport
  // alias. Subscribe only the exact requested identity.
  // So the list has one entry only. We never add a guessed "base" name.
  return [transportSymbol];
};

// Do the same for many symbols at once and remove names that repeat (case-insensitively,
// preserving broker-exact lowercase suffix spellings).
export const expandQuoteTransportSymbols = (symbols: string[]): string[] => {
  if (symbols.length === 0) {
    return [];
  }
  if (symbols.length === 1) {
    const normalized = normalizeQuoteTransportSymbol(symbols[0]);
    return normalized ? [normalized] : [];
  }
  const byCanonical = new Map<string, string>();
  for (let i = 0; i < symbols.length; i += 1) {
    const normalized = normalizeQuoteTransportSymbol(symbols[i]);
    if (!normalized) continue;
    const canonical = normalizeQuoteSymbolKey(normalized);
    const existing = byCanonical.get(canonical);
    byCanonical.set(canonical, existing ? preferExactTransportSpelling(existing, normalized) : normalized);
  }
  return Array.from(byCanonical.values());
};

/**
 * Mutates `counts` in place to avoid cloning the entire consumer map on every
 * subscribe/unsubscribe call during navigation bursts. Returns `true` when
 * membership of active (count > 0) symbols changed.
 */
export const applyQuoteSubscriptionDeltaInPlace = (
  counts: Map<string, number>,
  symbols: Iterable<string>,
  delta: 1 | -1,
): boolean => {
  let membershipChanged = false;
  for (const rawSymbol of symbols) {
    const symbol = normalizeQuoteTransportSymbol(rawSymbol);
    if (!symbol) {
      continue;
    }

    let matchedKey = symbol;
    if (!counts.has(symbol)) {
      const targetCanonical = normalizeQuoteSymbolKey(symbol);
      for (const existingKey of counts.keys()) {
        if (normalizeQuoteSymbolKey(existingKey) === targetCanonical) {
          matchedKey = existingKey;
          break;
        }
      }
    }

    const current = counts.get(matchedKey) ?? 0;
    const next = current + delta;

    if (next <= 0) {
      if (counts.delete(matchedKey) && current > 0) {
        membershipChanged = true;
      }
      continue;
    }

    const preferredKey = preferExactTransportSpelling(matchedKey, symbol);
    if (preferredKey !== matchedKey) {
      counts.delete(matchedKey);
      counts.set(preferredKey, next);
      membershipChanged = true;
      continue;
    }

    if (current <= 0) {
      membershipChanged = true;
    }
    counts.set(matchedKey, next);
  }
  return membershipChanged;
};

// ----------------------------------------------------------------------------
// SECTION 3: COUNT HOW MANY CONSUMERS WANT EACH SYMBOL
// Think of a counter per symbol. A screen that starts using a symbol adds 1.
// A screen that stops using it takes 1 away. When the counter reaches zero
// nobody needs the symbol and it is removed from the table.
// ----------------------------------------------------------------------------

export const applyQuoteSubscriptionDelta = (
  // The counters as they are now. Read only: this table is not changed.
  currentCounts: ReadonlyMap<string, number>,

  // The symbols whose counters must change.
  symbols: string[],

  // The change: plus 1 (a consumer arrived) or minus 1 (a consumer left).
  delta: 1 | -1,
): Map<string, number> => {
  // Work on a copy so the caller's table stays untouched.
  const nextCounts = new Map(currentCounts);
  applyQuoteSubscriptionDeltaInPlace(nextCounts, symbols, delta);
  // Give back the new table.
  return nextCounts;
};

// ----------------------------------------------------------------------------
// SECTION 4: BUILD THE FINAL LIST OF SYMBOLS TO ASK THE SERVER FOR
// Two sources are joined: the sticky symbols and the counted symbols.
// A symbol that is in both sources appears only once.
// ----------------------------------------------------------------------------

export const buildActiveQuoteSymbols = (
  // Symbols that must stay subscribed no matter what the counters say.
  stickySymbols: Iterable<string>,

  // The counter table from SECTION 3.
  consumerCounts: ReadonlyMap<string, number>,
): string[] => {
  // Deduplicate case-equivalent variants (`XAUUSDm` vs `XAUUSDM`, `EURUSD.pro` vs `EURUSD.PRO`)
  // while keeping the broker-exact lowercase suffix spelling.
  const byCanonical = new Map<string, string>();
  const addSymbol = (rawSymbol: string) => {
    const symbol = normalizeQuoteTransportSymbol(rawSymbol);
    if (!symbol) return;
    const canonical = normalizeQuoteSymbolKey(symbol);
    const existing = byCanonical.get(canonical);
    byCanonical.set(canonical, existing ? preferExactTransportSpelling(existing, symbol) : symbol);
  };

  // First add the sticky symbols.
  for (const rawSymbol of stickySymbols) {
    addSymbol(rawSymbol);
  }

  // Then add the counted symbols.
  consumerCounts.forEach((count, rawSymbol) => {
    if (count > 0) {
      addSymbol(rawSymbol);
    }
  });

  // Turn the Map values into a normal list and return it.
  return Array.from(byCanonical.values());
};
