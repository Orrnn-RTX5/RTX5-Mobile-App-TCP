// =============================================================================
// FILE: quoteCatalogEmptyState.ts
//
// What this file does:
// Decides when the Quotes screen may show its "Unable to load market quotes"
// empty state with a Retry button. While the app is still finding a broker
// or restoring a session, or while a request is still running, this returns
// false so the screen shows a waiting state instead of a timeout error.
//
// Used by: the Quotes screen.
// =============================================================================

export const QUOTES_CATALOG_BOOTSTRAP_GRACE_MS = 6_000;

export type QuotesCatalogEmptyStateInput = Readonly<{
  search: string;
  isEditing: boolean;
  feedAwareSymbolCount: number;
  catalogIsLoading: boolean;
  catalogIsFetching: boolean;
  catalogIsError: boolean;
  catalogErrorIsLifecycleAbort?: boolean;
  hasActiveMarketSource: boolean;
  isNetworkOffline: boolean;
  bootstrapGraceElapsed: boolean;
}>;

export function shouldShowQuotesCatalogRetry(input: QuotesCatalogEmptyStateInput): boolean {
  if (input.search.trim().length > 0 || input.isEditing || input.feedAwareSymbolCount > 0) {
    return false;
  }
  // Any active catalog fetch (initial load or Retry refetch) shows the waiting state, not a timeout error.
  if (input.catalogIsLoading || input.catalogIsFetching) {
    return false;
  }
  // Offline immediately offers Retry with the offline message.
  if (input.isNetworkOffline) {
    return true;
  }
  // A lifecycle-suspension abort (e.g. iOS cold-launch `'inactive'` frame) is automatically
  // recovered as soon as AppState reaches `'active'` — never flash a false timeout error.
  if (input.catalogIsError) {
    return !input.catalogErrorIsLifecycleAbort;
  }
  // While guest broker discovery or auth session restore is still bootstrapping,
  // suppress premature timeout copy until the grace window expires.
  if (!input.hasActiveMarketSource) {
    return input.bootstrapGraceElapsed;
  }
  // Market source is active and catalog settled empty with no active fetch -> allow Retry.
  return true;
}
