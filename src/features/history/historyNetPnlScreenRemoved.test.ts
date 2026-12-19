// =============================================================================
// FILE: src/features/history/historyNetPnlScreenRemoved.test.ts
//
// WHAT THIS FILE TESTS:
//   The separate "Closed Trade Net P/L" screen was removed on Android and iOS.
//   1. The Net P/L pill on the History screen only shows the number: it has no
//      tap action and the screen no longer navigates anywhere from it.
//   2. The screen's file is gone and the "/history/filter" route only shows the
//      date filter.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('the Net P/L pill on History shows the number and opens no screen', () => {
  const history = readSource('src/features/history/HistoryScreen.tsx');

  // Find the Net P/L pill and look at its props only.
  const labelIndex = history.indexOf("label={t('Net P/L')}");
  assert.notEqual(labelIndex, -1, 'Net P/L pill not found');
  const pill = history.slice(history.lastIndexOf('<MetricPill', labelIndex), history.indexOf('/>', labelIndex));

  // It still shows the value in its color, but it is not a button any more.
  assert.match(pill, /fmt\.pnl\(netProfit\)/);
  assert.match(pill, /tone=\{netTone\}/);
  assert.doesNotMatch(pill, /onPress=/);

  // Nothing in the History screen navigates to the removed Net P/L screen;
  // any router.push on HistoryScreen targets only the date-filter route.
  assert.doesNotMatch(history, /handleNetPnlPress|net-pnl|HistoryNetProfitLossScreen/);
  const pushTargets = Array.from(history.matchAll(/router\.push\(([^)]+)\)/g), (match) => match[1].trim());
  for (const target of pushTargets) {
    assert.equal(target, "'/history/filter'", `unexpected HistoryScreen router.push target: ${target}`);
  }
});

test('the Net Profit/Loss screen is gone and its route only shows the date filter', () => {
  assert.equal(
    existsSync(resolve(process.cwd(), 'src/features/history/HistoryNetProfitLossScreen.tsx')),
    false,
    'the removed screen file is back',
  );

  const route = readSource('app/history/filter.tsx');
  assert.doesNotMatch(route, /import \{[^}]*HistoryNetProfitLossScreen/);
  assert.doesNotMatch(route, /<HistoryNetProfitLossScreen/);
  assert.doesNotMatch(route, /params\.view|useLocalSearchParams/);
  assert.match(route, /<Stack\.Screen options=\{\{ headerShown: false \}\} \/>[\s\S]*<HistoryFilterScreen \/>/);
});
