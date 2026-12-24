import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  QUOTES_CATALOG_BOOTSTRAP_GRACE_MS,
  shouldShowQuotesCatalogRetry,
} from './quoteCatalogEmptyState';

// A settled empty state with an active market source; each test changes one or two values.
const settledState = {
  search: '',
  isEditing: false,
  feedAwareSymbolCount: 0,
  catalogIsLoading: false,
  catalogIsFetching: false,
  catalogIsError: false,
  hasActiveMarketSource: true,
  isNetworkOffline: false,
  bootstrapGraceElapsed: false,
} as const;

test('bootstrap grace window is six seconds', () => {
  assert.equal(QUOTES_CATALOG_BOOTSTRAP_GRACE_MS, 6_000);
});

// No market source yet and the grace window has not passed: keep waiting, no timeout copy.
test('suppresses timeout retry while market source is still bootstrapping', () => {
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      hasActiveMarketSource: false,
      bootstrapGraceElapsed: false,
    }),
    false,
  );
});

// Once the grace window passes with still no market source, the user may retry.
test('shows retry once the bootstrap grace window has elapsed', () => {
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      hasActiveMarketSource: false,
      bootstrapGraceElapsed: true,
    }),
    true,
  );
});

// Offline offers Retry straight away, even while still bootstrapping.
test('shows retry immediately when offline', () => {
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      hasActiveMarketSource: false,
      isNetworkOffline: true,
    }),
    true,
  );
});

// A real request failure offers Retry straight away, even while still bootstrapping.
test('shows retry immediately on catalog error (unless aborted by iOS inactive/background lifecycle)', () => {
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      hasActiveMarketSource: false,
      catalogIsError: true,
    }),
    true,
  );
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      hasActiveMarketSource: false,
      catalogIsError: true,
      catalogErrorIsLifecycleAbort: true,
    }),
    false,
    'iOS inactive/background lifecycle aborts recover automatically and must never flash timeout copy',
  );
});

// While a fetch is running (including right after Retry, when the old error flag
// can still be set) the waiting state stays, not the timeout error.
test('suppresses timeout retry while the catalog is fetching or loading', () => {
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      catalogIsFetching: true,
      catalogIsError: true,
    }),
    false,
  );
  assert.equal(
    shouldShowQuotesCatalogRetry({
      ...settledState,
      catalogIsLoading: true,
    }),
    false,
  );
});

// Searching, editing the watchlist, or having symbols hides the timeout state.
test('suppresses timeout retry for search, editing, or non-empty catalog', () => {
  assert.equal(
    shouldShowQuotesCatalogRetry({ ...settledState, search: 'eur' }),
    false,
  );
  assert.equal(
    shouldShowQuotesCatalogRetry({ ...settledState, isEditing: true }),
    false,
  );
  assert.equal(
    shouldShowQuotesCatalogRetry({ ...settledState, feedAwareSymbolCount: 3 }),
    false,
  );
});

// An active market source with a settled empty catalog and no fetch may retry.
test('shows retry for a settled empty catalog with an active market source', () => {
  assert.equal(shouldShowQuotesCatalogRetry(settledState), true);
});

// The Quotes screen wires the helper in and the Retry handler heals guest state.
test('QuotesScreen wires catalog empty state and guest retry recovery', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'),
    'utf8',
  );

  assert.match(source, /shouldShowQuotesCatalogRetry\(\{/);
  assert.match(source, /isFetching: catalogIsFetching/);
  assert.match(source, /isError: catalogIsError/);
  assert.match(source, /QUOTES_CATALOG_BOOTSTRAP_GRACE_MS/);

  const retryIndex = source.indexOf('const handleRetryQuotesCatalog');
  assert.ok(retryIndex >= 0);

  const retryBody = source.slice(retryIndex, retryIndex + 2_000);
  assert.match(retryBody, /resetOrrnnDemoPublicMarketCatalogCache\(\)/);
  assert.match(retryBody, /getPublicBrokerContext\(\)/);
  assert.match(retryBody, /setBrokerConnection\(publicContext\.brokerId/);
  assert.match(retryBody, /orrnnDemoPublicMarketSocket\.rescan\(\)/);
  assert.match(
    retryBody,
    /invalidateQueries\(\{ queryKey: \[BROKER_SERVERS_KEY\] \}\)/,
  );
  assert.match(retryBody, /prefetchBrokerServers\(\)/);
  assert.match(retryBody, /refetchSymbols\(\)/);
  assert.match(retryBody, /retryActiveFeed\(\)/);
});
