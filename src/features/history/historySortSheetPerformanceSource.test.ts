// =============================================================================
// FILE: historySortSheetPerformanceSource.test.ts
//
// What this test file protects:
// That the History "Sort By" sheet opens instantly.
//
// How it checks: it reads the History screen source as text and checks that the sheet's setup is
// prepared in advance (title, look, slide-in motion, one action per sort option), that the open
// function uses the timed fast action, and that the sort button reacts on the first touch with no
// delay.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = readFileSync(
  resolve(process.cwd(), 'src/features/history/HistoryScreen.tsx'),
  'utf8',
);

// The sheet setup is built before the button is pressed, so the tap only has to show it.
test('History sort sheet prepares its actions before the press-in opener runs', () => {
  // Find the sheet setup, the open function and the sort button in the source text.
  const configStart = source.indexOf('const historySortSheetConfig = useMemo');
  const openerStart = source.indexOf('const openHistorySortSheet = useCallback', configStart);
  const triggerStart = source.indexOf('onPress={openHistorySortSheet}', openerStart);
  const triggerEnd = source.indexOf('</FastPressable>', triggerStart);
  const configSource = source.slice(configStart, openerStart);
  const triggerSource = source.slice(triggerStart, triggerEnd);

  assert.notEqual(configStart, -1);
  assert.notEqual(openerStart, -1);
  assert.match(configSource, /title: t\('Sort By'\)/);
  assert.match(configSource, /presentation: 'mt5Plain'/);
  assert.match(configSource, /detent: 'adaptive'/);
  assert.match(configSource, /entryMotion: 'mt5Slide'/);
  assert.match(configSource, /runActionAfterClose: false/);
  assert.match(configSource, /SORT_OPTIONS\.map/);
  assert.match(
    source,
    /const SORT_OPTIONS: SortBy\[\] = \['Ticket', 'Volume', 'Open Time', 'Close Time', 'Profit'\];/,
    'Sort By sheet must only expose Ticket, Volume, Open Time, Close Time, and Profit (without Default, Type, or Symbol)',
  );
  assert.match(
    source.slice(openerStart, triggerStart),
    /runImmediateAction\('history\.sortSheet\.open'[\s\S]*showHistoryActionSheet\(historySortSheetConfig\)/,
  );

  // The sort button fires on press-in (not on touch-start), has a screen-reader label and no press
  // delay.
  assert.match(triggerSource, /activateOnPressIn/);
  assert.doesNotMatch(triggerSource, /activateOnTouchStart/);
  assert.match(triggerSource, /accessibilityLabel=\{t\('Sort By'\)\}/);
  assert.match(triggerSource, /unstable_pressDelay=\{0\}/);
});
