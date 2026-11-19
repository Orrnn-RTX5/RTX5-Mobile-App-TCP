// ============================================================================
// FILE: src/market/executionQuoteSource.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a lightweight bridge (`registerExecutionQuoteReader` and
//   `readExecutionQuote`) so order-execution code in the API layer can read
//   the freshest session-scoped live quote directly from the UI's synchronous
//   quote cache without importing UI modules into the API layer.
//
//   - When the UI's live quote cache registers a reader via
//     `registerExecutionQuoteReader(reader)`, `readExecutionQuote` calls that
//     reader exclusively (even if it returns `undefined`, so invalidated
//     session quotes never fall back to a stale batched store value).
//   - When no live reader is installed (e.g. in standalone unit tests),
//     `readExecutionQuote` falls back to `useTradingState.getState().quotes`.
// ============================================================================

// Symbol normalizer used when looking up a quote in the fallback `useTradingState` store.
import { normalizeSymbol } from '../domain/symbols';

// Global trading Zustand store used as a fallback quote source when no live reader is registered.
import { useTradingState } from '../state/tradingState';

// Type describing the quote fields inspected by trade-execution integrity checks.
import type { ExecutableQuoteInput } from './quoteIntegrity';

// Function signature for a session-scoped live quote reader registered by the UI cache layer.
type ExecutionQuoteReader = (
  // Active broker/account cache namespace.
  namespace: string,

  // Requested instrument symbol.
  symbol: string,
) => ExecutableQuoteInput | undefined;

// Holds the currently registered live quote reader function, or `undefined` if none is installed.
let liveReader: ExecutionQuoteReader | undefined;

/** Connect the UI's synchronous, session-scoped cache without importing UI into the API. */
// Registers `reader` as the authoritative quote lookup and returns an unregister cleanup function.
export function registerExecutionQuoteReader(reader: ExecutionQuoteReader): () => void {
  // Install the caller's synchronous quote reader function.
  liveReader = reader;

  // Return an unsubscribe callback that clears `liveReader` only if it is still set to `reader`.
  return () => {
    if (liveReader === reader) liveReader = undefined;
  };
}

// Reads the current quote for `(namespace, symbol)` from the registered live reader or fallback store.
export function readExecutionQuote(namespace: string, symbol: string): ExecutableQuoteInput | undefined {
  // An installed live reader is authoritative, including unavailable results.
  // Falling back to a fresh-looking batched value would bypass invalidation.
  if (liveReader) return liveReader(namespace, symbol);

  // Fallback when no live reader is installed: look up the normalized symbol in `useTradingState`.
  return useTradingState.getState().quotes[normalizeSymbol(symbol)];
}
