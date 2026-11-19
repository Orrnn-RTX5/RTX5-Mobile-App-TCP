// =============================================================================
// FILE: quoteInitialLoading.test.ts
//
// What this test file protects:
// When the Quotes list shows its grey loading placeholder rows ("skeleton") instead of real rows
// (quoteInitialLoading). The skeleton is only for the very first load with nothing to show; it
// must never hide real prices during later refreshes.
//
// How it checks: the first tests run the real decision function with different states. The last
// test reads the Quotes screen source as text and checks that the function is wired in correctly
// and that the skeleton is accessible.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { shouldShowInitialQuotesSkeleton } from './quoteInitialLoading';

// A starting state where everything is active and nothing is loading; each test changes one or two
// values.
const settledState = {
  quoteCatalogActive: true,
  quoteWatchlistActive: true,
  hasRenderableQuotes: false,
  catalogIsLoading: false,
  watchlistIsLoading: false,
} as const;

// The symbol list (catalog) is still loading for the first time: show the skeleton.
test('shows the Quotes skeleton for the initial catalog request', () => {
  assert.equal(
    shouldShowInitialQuotesSkeleton({
      ...settledState,
      catalogIsLoading: true,
    }),
    true,
  );
});

// The user's watchlist is still loading for the first time: show the skeleton.
test('shows the Quotes skeleton for the initial active watchlist request', () => {
  assert.equal(
    shouldShowInitialQuotesSkeleton({
      ...settledState,
      watchlistIsLoading: true,
    }),
    true,
  );
});

// When the catalog is not in use, no skeleton, even if things are loading.
test('does not show the Quotes skeleton while the Quotes catalog is inactive', () => {
  assert.equal(
    shouldShowInitialQuotesSkeleton({
      ...settledState,
      quoteCatalogActive: false,
      catalogIsLoading: true,
      watchlistIsLoading: true,
    }),
    false,
  );
});

// When there are already rows to show, show them, not the skeleton.
test('keeps usable local quote rows visible during initial query work', () => {
  assert.equal(
    shouldShowInitialQuotesSkeleton({
      ...settledState,
      hasRenderableQuotes: true,
      catalogIsLoading: true,
      watchlistIsLoading: true,
    }),
    false,
  );
});

// A loading watchlist that is not in use does not count, and once both loads are done the skeleton
// goes away.
test('ignores an inactive watchlist and hides after both initial queries settle', () => {
  assert.equal(
    shouldShowInitialQuotesSkeleton({
      ...settledState,
      quoteWatchlistActive: false,
      watchlistIsLoading: true,
    }),
    false,
  );

  assert.equal(shouldShowInitialQuotesSkeleton(settledState), false);
});

// The Quotes screen uses the "first load" flag (not the "any refresh" flag), shows no rows while
// the skeleton is up, shows the "Awaiting live instruments" text, respects the "reduce motion"
// setting, and hides the placeholder rows from screen readers while marking the list busy.
test('QuotesScreen wires the skeleton to initial query loading and preserves real empty states', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'),
    'utf8',
  );

  assert.match(source, /isLoading: catalogIsLoading/);
  assert.match(source, /isLoading: watchlistIsLoading/);
  assert.match(
    source,
    /const showInitialQuotesSkeleton = shouldShowInitialQuotesSkeleton\(\{[\s\S]*quoteCatalogActive,[\s\S]*quoteWatchlistActive,[\s\S]*hasRenderableQuotes: quoteSymbols\.length > 0,[\s\S]*catalogIsLoading,[\s\S]*watchlistIsLoading,[\s\S]*\}\);/,
  );

  assert.match(
    source,
    /data=\{showInitialQuotesSkeleton \? EMPTY_QUOTE_SYMBOLS : filtered\}/,
  );

  assert.match(
    source,
    /showInitialQuotesSkeleton \? \([\s\S]*<QuoteInitialSkeletonRows[\s\S]*t\('Awaiting live instruments'\)/,
  );

  assert.match(source, /AccessibilityInfo\.isReduceMotionEnabled\(\)/);
  assert.match(source, /AccessibilityInfo\.addEventListener\(\s*'reduceMotionChanged'/);
  assert.match(source, /accessibilityState=\{\{ busy: true \}\}/);
  assert.match(source, /importantForAccessibility="no-hide-descendants"/);
  assert.match(
    source,
    /if \(!hasSetInitialSymbols\) \{[\s\S]*if \(!quoteCatalogActive\)[\s\S]*catalogIsLoading \|\| \(quoteWatchlistActive && watchlistIsLoading\)/,
  );

  // The public demo market fills in its symbols before the screen waits for the catalog to load.
  const publicSeedIndex = source.indexOf(
    'if (isPublicDemoMarket && currentSymbols.length === 0 && feedAwareSymbols.length === 0)',
  );

  const catalogWaitIndex = source.indexOf(
    'if (catalogIsLoading || (quoteWatchlistActive && watchlistIsLoading))',
  );

  assert.ok(publicSeedIndex >= 0 && publicSeedIndex < catalogWaitIndex);
  assert.match(
    source,
    /if \(isPublicDemoMarket && currentSymbols\.length === 0 && feedAwareSymbols\.length === 0\) return/,
  );

  assert.doesNotMatch(source, /isFetching: (catalog|watchlist)IsLoading/);
});
