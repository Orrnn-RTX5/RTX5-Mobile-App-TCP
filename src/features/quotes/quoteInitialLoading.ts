// =============================================================================
// FILE: quoteInitialLoading.ts
//
// What this file does:
// Decides whether the Quotes screen should show its grey placeholder rows ("skeleton") while it
// waits for data.
//
// The rule: show the skeleton only during the very first load, when there is nothing real to show
// yet. Later refreshes and live-feed reconnects keep showing the real rows, so the list never
// flashes back to placeholders.
//
// Used by: the Quotes screen.
// =============================================================================

/**
 * Everything the decision needs:
 * - quoteCatalogActive: the list of tradable symbols (the "catalog") is being used right now.
 * - quoteWatchlistActive: the user's saved watchlist is being used right now.
 * - hasRenderableQuotes: there is at least one real row that can be shown already.
 * - catalogIsLoading / watchlistIsLoading: the first request for that data has not answered yet.
 */
export type QuoteInitialLoadingState = Readonly<{
  quoteCatalogActive: boolean;
  quoteWatchlistActive: boolean;
  hasRenderableQuotes: boolean;
  catalogIsLoading: boolean;
  watchlistIsLoading: boolean;
}>;

// Returns true when the skeleton should be shown.
/**
 * Skeletons belong only to the first, data-less catalog/watchlist request.
 * Callers intentionally pass TanStack Query's `isLoading`, not `isFetching`,
 * and preserve any usable local rows, so refreshes and live-feed reconnects
 * keep the real quote content visible.
 */
export function shouldShowInitialQuotesSkeleton({
  quoteCatalogActive,
  quoteWatchlistActive,
  hasRenderableQuotes,
  catalogIsLoading,
  watchlistIsLoading,
}: QuoteInitialLoadingState): boolean {
  // No skeleton when the catalog is not in use, or when real rows can already be shown.
  if (!quoteCatalogActive || hasRenderableQuotes) {
    return false;
  }

  // Otherwise show it while the catalog is loading for the first time, or while the watchlist
  // (when used) is loading for the first time.
  return catalogIsLoading || (quoteWatchlistActive && watchlistIsLoading);
}
