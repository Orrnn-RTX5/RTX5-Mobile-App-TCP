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

// The first 8 rows are live before FlatList delivers its first viewability
// event. Once a real FlatList viewability report arrives from
// `QuoteRowVisibilityStore`, scrolled-away top-8 rows stop rendering during
// flings while visible rows stay live.
export const QUOTE_INITIAL_LIVE_ROW_COUNT = 8;

// Tracks `visibleSymbols` snapshots emitted by `QuoteRowVisibilityStore` after
// at least one FlatList `onViewableItemsChanged` event has reported visible rows.
const reportedViewabilitySets = new WeakSet<ReadonlySet<string>>();

/**
 * Returns true when a row should receive live price updates: the live feed is on, and either
 * the row is currently visible OR no viewability event has been reported yet and the row is in
 * the initial screenful.
 */
export const isQuoteRowLive = (
  feedActive: boolean,
  symbol: string,
  index: number,
  visibleSymbols: ReadonlySet<string>,
): boolean => {
  if (!feedActive) return false;
  if (visibleSymbols.has(symbol)) return true;
  if (reportedViewabilitySets.has(visibleSymbols)) return false;
  return index < QUOTE_INITIAL_LIVE_ROW_COUNT;
};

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
  resetViewability: () => void;
  subscribeSymbol: (symbol: string, listener: () => void) => () => void;
};

export const createQuoteRowVisibilityStore = (): QuoteRowVisibilityStore => {
  let visibleSymbols: ReadonlySet<string> = new Set();
  let hasReportedViewability = false;
  const listenersBySymbol = new Map<string, Set<() => void>>();

  const notifySymbol = (symbol: string) => {
    const listeners = listenersBySymbol.get(symbol);
    if (!listeners) return;
    listeners.forEach((listener) => listener());
  };

  const notifyAll = () => {
    listenersBySymbol.forEach((listeners) => {
      listeners.forEach((listener) => listener());
    });
  };

  return {
    getVisibleSymbols: () => visibleSymbols,
    setVisibleSymbols: (symbols: readonly string[]) => {
      const previous = visibleSymbols;
      const next = reconcileVisibleQuoteSymbols(previous, symbols);
      const transitionedToReported = !hasReportedViewability && next.size > 0;
      if (next === previous && !transitionedToReported) {
        return;
      }

      if (next.size > 0) {
        hasReportedViewability = true;
        reportedViewabilitySets.add(next);
      }

      visibleSymbols = next;

      // On the first viewability report, notify all mounted rows once so any
      // initial-8 rows that are already offscreen drop out of live mode.
      if (transitionedToReported) {
        notifyAll();
        return;
      }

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
    resetViewability: () => {
      if (!hasReportedViewability && visibleSymbols.size === 0) {
        return;
      }
      hasReportedViewability = false;
      visibleSymbols = new Set();
      notifyAll();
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
