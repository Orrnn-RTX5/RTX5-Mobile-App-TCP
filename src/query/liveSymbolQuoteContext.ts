// ============================================================================
// FILE: src/query/liveSymbolQuoteContext.ts
// PURPOSE: Context-binding guard for single-symbol live quote hooks. Because
//          React `useState` preserves the previous render's state during the
//          first render after a prop (`symbol`) changes, this helper verifies
//          that `quote.symbol` matches `requestedSymbol` before returning it.
// ============================================================================

// Import canonical symbol normalizer.
import { normalizeSymbol } from '../domain/symbols';

// Minimal shape required to verify a quote snapshot's symbol ownership.
type SymbolScopedQuote = {
  symbol?: string | null;
};

/**
 * React state is preserved for one render when a hook argument changes. Never
 * let that previous symbol snapshot escape under the newly requested symbol.
 */
export const resolveContextBoundLiveSymbolQuote = <T extends SymbolScopedQuote>(
  requestedSymbol: string,
  quote: T | undefined,
): T | undefined => {
  // Normalize both the caller's requested symbol and the quote snapshot's embedded symbol.
  const requestedSymbolKey = normalizeSymbol(requestedSymbol);
  const quoteSymbolKey = normalizeSymbol(quote?.symbol ?? '');

  // Return the quote only when both keys are non-empty and identical; otherwise return `undefined`.
  return requestedSymbolKey && quoteSymbolKey === requestedSymbolKey ? quote : undefined;
};
