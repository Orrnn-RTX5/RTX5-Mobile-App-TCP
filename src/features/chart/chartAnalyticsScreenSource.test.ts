// =============================================================================
// FILE: chartAnalyticsScreenSource.test.ts
//
// Source check for the card style on the Chart Analytics screen (opened from the Chart "More"
// menu). The analytics cards must look like the cards on the Accounts screen: same corner radius,
// border and shadow in light and dark mode. How it checks: it reads ChartAnalyticsScreen.tsx as
// text, cuts out the "card" style block and searches it for the exact style values. It does not
// draw the screen.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The card style uses the shared Accounts card look.
test('chart analytics cards use the accounts card shell', () => {
  const source = readSource('src/features/chart/ChartAnalyticsScreen.tsx');

  // Cut out only the card style: from its start up to the next style (the card header row).
  const cardStart = source.indexOf('card: {');
  const cardEnd = source.indexOf('cardHeaderRow:', cardStart);
  const cardStyle = source.slice(cardStart, cardEnd);

  // Both ends must be found, or the cut-out text would be wrong.
  assert.notEqual(cardStart, -1);
  assert.notEqual(cardEnd, -1);

  // Rounded corners, a thin border in the theme border color, and a shadow that is a bit stronger
  // in dark mode. Elevation is the Android version of the shadow.
  assert.match(cardStyle, /borderRadius: 16/);
  assert.match(cardStyle, /borderWidth: 1/);
  assert.match(cardStyle, /borderColor: T\.border/);
  assert.match(cardStyle, /shadowColor: isDark \? '#000000' : '#64748B'/);
  assert.match(cardStyle, /shadowOffset: \{ width: 0, height: isDark \? 4 : 2 \}/);
  assert.match(cardStyle, /shadowOpacity: isDark \? 0\.08 : 0\.06/);
  assert.match(cardStyle, /shadowRadius: isDark \? 16 : 8/);
  assert.match(cardStyle, /elevation: isDark \? 4 : 1/);

  // The old, lighter card values must not come back.
  assert.doesNotMatch(cardStyle, /T\.borderSubtle|shadowOpacity: isDark \? 0 : 0\.03|shadowRadius: isDark \? 0 : 10/);
});

test('chart analytics uses live broker news and depth panel with zero hardcoded mock feeds', () => {
  const source = readSource('src/features/chart/ChartAnalyticsScreen.tsx');
  assert.doesNotMatch(source, /HMR_PERIODS|UPCOMING_EVENTS|LATEST_NEWS|SIGNAL_DETAILS|isSignalActive/);
  assert.doesNotMatch(source, /unsplash\.com|flagcdn\.com|Consolidation Breakout Expected/);
  assert.match(source, /fetchBrokerNews/);
  assert.match(source, /<DepthOfMarketPanel/);
});
