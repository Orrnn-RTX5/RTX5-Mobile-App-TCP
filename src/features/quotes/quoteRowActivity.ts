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

/**
 * Lightweight external visibility store so FlatList's `onViewableItemsChanged`
 * updates only the individual rows whose visibility actually flipped instead
 * of triggering a full-screen `QuotesScreenInner` React state re-render mid-scroll.
 */
export type QuoteRowVisibilityStore = {
  getVisibleSymbols: () => ReadonlySet<string>;
  setVisibleSymbols: (symbols: readonly string[]) => void;
  subscribeSymbol: (symbol: string, listener: () => void) => () => void;
};

export const createQuoteRowVisibilityStore = (): QuoteRowVisibilityStore => {
  let visibleSymbols: ReadonlySet<string> = new Set();
  const listenersBySymbol = new Map<string, Set<() => void>>();

  const notifySymbol = (symbol: string) => {
    const listeners = listenersBySymbol.get(symbol);
    if (!listeners) return;
    listeners.forEach((listener) => listener());
  };

  return {
    getVisibleSymbols: () => visibleSymbols,
    setVisibleSymbols: (symbols: readonly string[]) => {
      const previous = visibleSymbols;
      const next = reconcileVisibleQuoteSymbols(previous, symbols);
      if (next === previous) {
        return;
      }

      visibleSymbols = next;

      // Notify only rows whose membership in the visible set actually flipped.
      previous.forEach((symbol) => {
        if (!next.has(symbol)) {
          notifySymbol(symbol);
        }
      });
      next.forEach((symbol) => {
        if (!previous.has(symbol)) {
          notifySymbol(symbol);
        }
      });
    },
    subscribeSymbol: (symbol: string, listener: () => void) => {
      let listeners = listenersBySymbol.get(symbol);
      if (!listeners) {
        listeners = new Set();
        listenersBySymbol.set(symbol, listeners);
      }
      listeners.add(listener);

      return () => {
        const current = listenersBySymbol.get(symbol);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listenersBySymbol.delete(symbol);
        }
      };
    },
  };
};
