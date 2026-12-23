// =============================================================================
// FILE: historyFilterInteractions.test.ts
//
// What this test file protects:
// What happens when the user taps things on the History Filter screen: choosing a period, picking
// custom days and pressing Apply, and that History reloads its data when the user comes back to
// it.
//
// How it checks: it reads the real source code of the filter screen and of the user preferences
// store, cuts out the tap handlers and the two "save filter" actions, and runs them in a small
// sandbox with fake screen state. This tests the real code without starting React Native. The last
// test does the same with the reload code of the History screen.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as dateUtils from './HistoryFilterScreen/dateUtils';
import * as dateRange from './historyDateRange';

// The cut-out functions, by name, turned into plain JavaScript.
// Execute the actual UI handlers and preference actions without loading native
// modules. Setter changes are visible on the next interaction, like a render.
const expressions = new Map<string, string>();

// Read each file, walk through its code tree, and keep the code of the five functions this test
// needs.
for (const file of ['src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx', 'src/state/userPreferences/store.ts']) {
  const source = readFileSync(resolve(process.cwd(), file), 'utf8');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer) {
      const name = node.name.getText(tree);
      if (['handlePresetPress', 'handleDayPress', 'applyCustomRange', 'setHistoryRange', 'setHistoryDateRange'].includes(name)) {
        expressions.set(name, ts.transpile(`(${node.initializer.getText(tree)})`, { target: ts.ScriptTarget.ES2020 }));
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(tree);
}

// Builds a fake filter screen: saved preferences, a log of every save, the screen's draft state
// (calendar open, start and end day) and a counter for "go back".
function createFilter() {
  const preferences = { historyRange: 'All time', historyFromMs: null as number | null, historyToMs: null as number | null };
  const writes: typeof preferences[] = [];
  const draft = { isCustom: false, startDate: null as string | null, endDate: null as string | null };
  let backCount = 0;

  // The real "save period" and "save custom dates" actions, connected to the fake preferences.
  // Every save is recorded.
  const actions = Object.fromEntries(['setHistoryRange', 'setHistoryDateRange'].map(name => [name, runInNewContext(expressions.get(name)!, {
    set: (patch: Partial<typeof preferences>) => { Object.assign(preferences, patch); writes.push({ ...preferences }); },
  })]));

  // Runs one real tap handler with the current fake state. State changes become visible on the
  // next call, like a redraw on a real screen.
  const invoke = (name: string, ...args: unknown[]) => {
    const callback = runInNewContext(expressions.get(name)!, {
      ...dateUtils, ...dateRange, ...preferences, ...draft, ...actions,
      language: 'en', todayDate: new Date(),
      scrollRef: { current: null }, calendarOffset: { current: 0 }, revealCalendarOnLayout: { current: false },
      setIsCustom: (value: boolean) => { draft.isCustom = value; },
      setStartDate: (value: string | null) => { draft.startDate = value; },
      setEndDate: (value: string | null) => { draft.endDate = value; },
      setCalYear: () => {}, setCalMonth: () => {},
      useCallback: (callback: unknown) => callback,
      handleBack: () => { backCount++; },
    });

    callback(...args);
  };

  return { preferences, writes, draft, invoke, backCount: () => backCount };
}

// Tapping any normal period saves it in one single write, clears the old custom dates and goes
// back to History once.
test('each time-period choice clears previous custom dates atomically and returns to History', () => {
  for (const preset of dateUtils.PRESETS.filter(preset => preset !== 'Custom')) {
    const filter = createFilter();
    Object.assign(filter.preferences, { historyRange: 'Custom', historyFromMs: 1000, historyToMs: 2000 });
    filter.invoke('handlePresetPress', preset);
    assert.equal(filter.writes.length, 1, preset);
    assert.deepEqual(filter.preferences, { historyRange: preset, historyFromMs: null, historyToMs: null });
    assert.equal(filter.backCount(), 1, preset);
  }
});

// Tapping "Custom" only opens the calendar (nothing saved). Apply does nothing until a day is
// picked. With one day picked, Apply saves that whole day (from 00:00 to 23:59:59.999) and goes
// back.
test('Custom waits for a date, then applies a single full day and returns to History', () => {
  const filter = createFilter();
  filter.invoke('handlePresetPress', 'Custom');
  assert.equal(filter.draft.isCustom, true);
  assert.equal(filter.writes.length, 0);
  filter.invoke('applyCustomRange');
  assert.equal(filter.backCount(), 0);
  filter.invoke('handleDayPress', 2026, 8, 25);
  filter.invoke('applyCustomRange');
  assert.equal(filter.writes.length, 1);
  assert.equal(filter.preferences.historyFromMs, new Date(2026, 8, 25).getTime());
  assert.equal(filter.preferences.historyToMs, new Date(2026, 8, 25, 23, 59, 59, 999).getTime());
  assert.notEqual(filter.preferences.historyRange, 'All time');
  assert.equal(filter.backCount(), 1);
});

// Picking the later day first and the earlier day second still saves the right range, in one
// write.
test('Custom accepts dates in reverse order and preserves both dates in one update', () => {
  const filter = createFilter();
  filter.invoke('handlePresetPress', 'Custom');
  filter.invoke('handleDayPress', 2026, 8, 25);
  filter.invoke('handleDayPress', 2026, 7, 15);
  filter.invoke('applyCustomRange');
  assert.equal(filter.writes.length, 1);
  assert.equal(filter.preferences.historyFromMs, new Date(2026, 7, 15).getTime());
  assert.equal(filter.preferences.historyToMs, new Date(2026, 8, 25, 23, 59, 59, 999).getTime());
  assert.equal(filter.backCount(), 1);
});

// History reloads its three lists when loading becomes active again (after the tab is shown, or
// the app comes back to the foreground) only if the stale gate says the data may be out of date.
// Fresh cached data within its staleTime is served as-is, so tab hopping does not force a
// bypass-staleTime refetch of every endpoint.
test('History refetches on focus activation only when the stale gate allows it', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/features/history/HistoryScreen.tsx'), 'utf8');

  // Cut the reload code out of the History screen source.
  const effect = source.slice(source.indexOf('  const wasFocusedRef ='), source.indexOf('  const accountLoginStr ='));
  assert.ok(effect.includes('useEffect'));
  assert.ok(effect.includes('historyFocusRefetchGateRef.current.shouldRefetch()'));
  const ref = { current: false };
  const refreshes = { positions: 0, deals: 0, orders: 0 };

  // Play a sequence of redraws: hidden, shown but not yet active, active twice, inactive (app in
  // background), active again. Two of these are "became active", so each list must reload exactly
  // twice when an Orders-displaying tab is active, while Positions/Deals tabs skip orders scans.
  // The gate is stubbed open here: stale / never-loaded / errored data must refetch.
  const staleGate = { current: { shouldRefetch: () => true } };
  for (const [focused, active] of [[false, false], [true, false], [true, true], [true, true], [true, false], [true, true]]) {
    runInNewContext(effect, {
      isScreenFocused: focused, historyDataActive: active, ordersTabActive: true,
      historyFocusRefetchGateRef: staleGate,
      useRef: () => ref, useEffect: (callback: () => void) => callback(),
      refetchPositionHistory: () => { refreshes.positions++; },
      refetchDeals: () => { refreshes.deals++; },
      refetchOrders: () => { refreshes.orders++; },
    });
  }

  assert.deepEqual(refreshes, { positions: 2, deals: 2, orders: 2 });

  // Gate closed (data still fresh within staleTime): focus activation reloads nothing.
  const freshGate = { current: { shouldRefetch: () => false } };
  const freshRef = { current: false };
  const freshRefreshes = { positions: 0, deals: 0, orders: 0 };
  for (const [focused, active] of [[false, false], [true, true], [true, false], [true, true]]) {
    runInNewContext(effect, {
      isScreenFocused: focused, historyDataActive: active, ordersTabActive: true,
      historyFocusRefetchGateRef: freshGate,
      useRef: () => freshRef, useEffect: (callback: () => void) => callback(),
      refetchPositionHistory: () => { freshRefreshes.positions++; },
      refetchDeals: () => { freshRefreshes.deals++; },
      refetchOrders: () => { freshRefreshes.orders++; },
    });
  }
  assert.deepEqual(freshRefreshes, { positions: 0, deals: 0, orders: 0 });

  const positionsTabRef = { current: false };
  const positionsTabRefreshes = { positions: 0, deals: 0, orders: 0 };
  for (const [focused, active] of [[false, false], [true, true]]) {
    runInNewContext(effect, {
      isScreenFocused: focused, historyDataActive: active, ordersTabActive: false,
      historyFocusRefetchGateRef: staleGate,
      useRef: () => positionsTabRef, useEffect: (callback: () => void) => callback(),
      refetchPositionHistory: () => { positionsTabRefreshes.positions++; },
      refetchDeals: () => { positionsTabRefreshes.deals++; },
      refetchOrders: () => { positionsTabRefreshes.orders++; },
    });
  }

  assert.deepEqual(positionsTabRefreshes, { positions: 1, deals: 1, orders: 0 });
});
