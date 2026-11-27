// =============================================================================
// FILE: historyCardShellSource.test.ts
//
// What this test file protects:
// The look of the History screen's summary cards and the balance format.
//
// How it checks: it reads the History screen source code as text, cuts out the style blocks of the
// balance card, the details card and the controls card, and checks that each uses the same card
// look as the Accounts screen (rounded corners of 16, a 1-point border, the same shadow in light
// and dark mode). It also checks the balance keeps its cents.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text (paths start at the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// All three cards must share one card look, so History matches the rest of the app.
test('history summary and control cards use the accounts live card shell', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');

  // Find where each style block starts and ends in the text and cut it out.
  const summaryStart = source.indexOf('summaryBlock: {');
  const summaryEnd = source.indexOf('summaryTop:', summaryStart);
  const detailsStart = source.indexOf('summaryDetailsCard: {');
  const detailsEnd = source.indexOf('gridRow:', detailsStart);
  const topBlockStart = source.indexOf('topBlock: {');
  const topBlockEnd = source.indexOf('topControlsRow:', topBlockStart);
  const summaryStyle = source.slice(summaryStart, summaryEnd);
  const detailsStyle = source.slice(detailsStart, detailsEnd);
  const topBlockStyle = source.slice(topBlockStart, topBlockEnd);

  // Every block must be found (-1 means "not found").
  assert.notEqual(summaryStart, -1);
  assert.notEqual(summaryEnd, -1);
  assert.notEqual(detailsStart, -1);
  assert.notEqual(detailsEnd, -1);
  assert.notEqual(topBlockStart, -1);
  assert.notEqual(topBlockEnd, -1);

  // Each card must use these exact border and shadow values, and none of the older, different
  // values.
  for (const styleSource of [summaryStyle, detailsStyle, topBlockStyle]) {
    assert.match(styleSource, /borderRadius: 16/);
    assert.match(styleSource, /borderWidth: 1/);
    assert.match(styleSource, /borderColor: T\.border/);
    assert.match(styleSource, /shadowColor: isDark \? '#000000' : '#64748B'/);
    assert.match(styleSource, /shadowOffset: \{ width: 0, height: isDark \? 4 : 2 \}/);
    assert.match(styleSource, /shadowOpacity: Platform\.OS === 'ios' \? 0 : \(isDark \? 0\.08 : 0\.06\)/);
    assert.match(styleSource, /shadowRadius: Platform\.OS === 'ios' \? 0 : \(isDark \? 16 : 8\)/);
    assert.doesNotMatch(styleSource, /T\.borderSubtle|#0F172A|height: isDark \? 4 : 8|shadowRadius: isDark \? 16 : 24/);
  }

  // The balance card sits a little higher (bigger Android shadow and a stacking order) so it stays
  // above the scrolling details.
  assert.match(summaryStyle, /elevation: isDark \? 5 : 2/);
  assert.match(summaryStyle, /zIndex: 1/);
  for (const styleSource of [detailsStyle, topBlockStyle]) {
    assert.match(styleSource, /elevation: isDark \? 4 : 1/);
  }
});

// The balance is shown with two decimals ("--" when unknown), never rounded to a whole number.
test('history summary preserves the backend balance cents', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');

  assert.match(source, /Number\.isFinite\(balance\) \? fmt\.decimal\(balance\) : '--'/);
  assert.doesNotMatch(source, /\{fmt\.int\(balance\)\}/);
});
