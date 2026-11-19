// ============================================================================
// FILE: src/state/publicQuoteAvailability.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Lightweight pub-sub channel (`invalidatePublicQuote` and
//   `subscribePublicQuoteInvalidation`) used by the guest public market socket
//   to notify subscribers when a symbol's quote becomes unavailable or stale,
//   without injecting synthetic prices.
// ============================================================================

/** Invalidation carries no synthetic price and is scoped to the current guest context. */
// Set of registered listener callbacks that accept an invalidated `symbol` string.
const listeners = new Set<(symbol: string) => void>();

// Broadcasts to all registered listeners that `symbol`'s public quote has been invalidated.
export const invalidatePublicQuote = (symbol: string) => listeners.forEach(listener => listener(symbol));

// Subscribes `listener` to public quote invalidation events and returns an unsubscribe function.
export const subscribePublicQuoteInvalidation = (listener: (symbol: string) => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
