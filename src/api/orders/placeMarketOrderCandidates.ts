// =================================================================================================
// FILE: placeMarketOrderCandidates.ts
//
// WHAT THIS FILE DOES (in simple words)
// A broker can write the same instrument name in different letter cases, for example "eurusd.pro"
// and "EURUSD.pro". When the app sends an order it may try a few spellings of the SAME symbol. This
// file builds that short list of spellings. The spellings are called "candidates".
//
// IMPORTANT RULE
// Only spellings of the exact same instrument are allowed. A suffix such as ".pro" or "m" is part
// of the instrument's identity. So the app never tries a different suffix and never guesses a base
// symbol. Trading the wrong instrument would be a serious mistake.
//
// USED BY: placeMarketOrder.ts and placePendingOrder.ts.
// =================================================================================================

// normalizeSymbol turns a symbol into one standard key, so two spellings of the same instrument can
// be compared.
import { normalizeSymbol } from '../../domain/symbols';

// Builds the key under which the app remembers the spelling the server accepted last time.
// Key = session label + ":" + standard symbol key. If the symbol cannot be made standard, the
// trimmed upper-case symbol is used instead. The session label keeps the memory of one account
// separate from every other account.
export const getAcceptedSymbolCacheKey = (cacheNamespace: string, symbol: string) =>
  `${cacheNamespace}:${normalizeSymbol(symbol) || symbol.trim().toUpperCase()}`;

// Helper: add a symbol to the list, but only when it is not empty and not already in the list.
const pushUniqueSymbol = (candidates: string[], symbol: string | null | undefined) => {
  // Remove spaces around the symbol. A missing symbol becomes empty text.
  const clean = (symbol ?? '').trim();

  // Skip empty symbols and duplicates.
  if (clean && !candidates.includes(clean)) {
    candidates.push(clean);
  }
};

// MAIN FUNCTION: returns the ordered list of spellings to try when sending an order.
// Inputs:
//   - callerSymbol: the symbol the screen asked to trade.
//   - acceptedSymbol: the spelling the server accepted last time (may be missing).
//   - cachedCatalogSymbol: the spelling found in the broker's instrument list (may be missing).
export function buildMarketOrderSymbolCandidates({
  // Symbol string requested by the calling screen.
  callerSymbol,

  // Optional symbol spelling previously accepted by the server in this session.
  acceptedSymbol,

  // Optional symbol spelling found in the cached instrument catalog for this session.
  cachedCatalogSymbol,
}: {
  // Required caller symbol string.
  callerSymbol: string;

  // Optional previously accepted symbol string.
  acceptedSymbol?: string | null;

  // Optional cached catalog symbol string.
  cachedCatalogSymbol?: string | null;
}): string[] {
  // The result list. It starts empty.
  const candidates: string[] = [];

  // The standard key of the symbol the caller asked for. Every candidate must have this same key.
  const exactSymbolKey = normalizeSymbol(callerSymbol);

  // Helper: add a spelling only when it is the exact same instrument as the caller's symbol.
  const pushExactIdentity = (symbol: string | null | undefined) => {
    // Only accept candidates whose normalized identity key matches `exactSymbolKey`.
    if (normalizeSymbol(symbol ?? '') === exactSymbolKey) {
      // Add the trimmed candidate if it is not already in `candidates`.
      pushUniqueSymbol(candidates, symbol);
    }
  };

  // Accepted/cache values may preserve broker-authoritative spelling, but they
  // are only safe candidates when they identify the exact requested instrument.
  // Never retry a guessed base symbol or a different suffix/alias.
  // 1st priority: try the spelling that the server already accepted in this session.
  pushExactIdentity(acceptedSymbol);

  // 2nd priority: try the caller's own spelling.
  pushExactIdentity(callerSymbol);

  // 3rd priority: try the broker's instrument catalog spelling from memory.
  pushExactIdentity(cachedCatalogSymbol);

  // The list normally holds the caller's spelling, plus other spellings of the same instrument,
  // with no duplicates.
  return candidates;
}
