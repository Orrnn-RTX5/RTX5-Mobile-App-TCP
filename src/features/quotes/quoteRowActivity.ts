// =============================================================================
// FILE: quoteRowActivity.ts
//
// What this file does:
// Decides which rows of the Quotes list get live price updates. Only rows the user can see (plus
// the first few rows) are "live". Rows scrolled out of view stop redrawing on every price tick,
// which keeps scrolling and taps smooth. When such a row comes back into view it reads the newest
// stored price.
//
// Used by: the Quotes screen, together with the list's "which rows are visible" events.
// =============================================================================

// The first 8 rows are always live, because the list has not yet reported which rows are visible
// when it first appears.
// Keep the first screenful live before FlatList delivers its first viewability
// event. Rows retained further offscreen read the current scoped cache when
// they become visible, without consuming React updates for every feed tick.
export const QUOTE_INITIAL_LIVE_ROW_COUNT = 8;

/**
 * Returns true when a row should receive live price updates: the live feed is on, and the row is
 * one of the first 8 or is currently visible.
 */
export const isQuoteRowLive = (
  feedActive: boolean,
  symbol: string,
  index: number,
  visibleSymbols: ReadonlySet<string>,
): boolean => feedActive && (
  index < QUOTE_INITIAL_LIVE_ROW_COUNT || visibleSymbols.has(symbol)
);

/**
 * Builds the set of visible symbols from the list's latest report. If it holds exactly the same
 * symbols as before, the old set object is returned, so React sees "no change" and does not redraw
 * the rows.
 */
export const reconcileVisibleQuoteSymbols = (
  previous: ReadonlySet<string>,
  symbols: readonly string[],
): ReadonlySet<string> => {
  // The new set of visible symbols.
  const next = new Set(symbols);

  // Same size and every symbol was already there: nothing really changed, so keep the old set.
  if (previous.size === next.size && [...next].every((symbol) => previous.has(symbol))) {
    return previous;
  }

  // Something changed: use the new set.
  return next;
};
