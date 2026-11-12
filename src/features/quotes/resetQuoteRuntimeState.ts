// =============================================================================
// FILE: resetQuoteRuntimeState.ts
//
// What this file does:
// One function that clears all quote data kept in memory by the quote modules: live prices,
// listeners, timers and pending requests. It is called by the broker session coordinator when the
// user logs out or switches account/broker, so prices from the old session can never show in the
// new one. The user's watchlist is not touched.
// =============================================================================

// The two reset functions: one for the per-symbol live quotes in the query/websocket layer, and
// one for the live price store used by the quote screens.
import { resetLiveSymbolQuoteRuntimeState } from '../../query/websocket';
import { resetLiveQuoteSnapshotRuntimeState } from './useLiveQuotes';

// Clears both quote stores in one call.
/** Single coordinator seam for clearing all module-level quote runtime state. */
export const resetQuoteRuntimeState = (): void => {
  resetLiveSymbolQuoteRuntimeState();
  resetLiveQuoteSnapshotRuntimeState();
};
