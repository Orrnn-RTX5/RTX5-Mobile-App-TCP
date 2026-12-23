// ============================================================================
// FILE: src/state/uiStateActionSheet.test.ts
// WHAT THIS FILE DOES:
//   Unit tests for the global and feature-scoped `ActionSheet` state machine
//   in `src/state/uiState.ts`, verifying that active sheet taps outrank background
//   preloads, inactive scope preloads can take over `actionSheetScope` after
//   dismissal, identical menu reopens increment `actionSheetOpenRevision` while
//   preserving config object identity, and dismissals preserve the revision counter.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Import the UI state store and ActionSheetConfig type under test.
import { useUIState, type ActionSheetConfig } from './uiState';

// Capture the initial state snapshot so each test starts and ends cleanly.
const initialState = useUIState.getInitialState();

// Restore `useUIState` to its initial snapshot after every test case.
test.afterEach(() => {
  useUIState.setState(initialState, true);
});

// Verify that opening a Quotes sheet outranks preloaded configs, blocks background preloads from hijacking `actionSheetScope` while open, and yields scope once closed.
test('the accepted Quotes tap atomically outranks hidden preloaded content', () => {
  // Define a preloaded config for the first symbol (`EURUSD`).
  const firstSymbolConfig: ActionSheetConfig = {
    title: 'EURUSD: Euro / US Dollar',
    presentation: 'mt5Plain',
    instantOpen: true,
    entryMotion: 'mt5Slide',
    actions: [{ label: 'Chart' }],
  };

  // Define the config for the symbol the user actually tapped (`ETHUSD`).
  const tappedSymbolConfig: ActionSheetConfig = {
    title: 'ETHUSD: Ethereum / US Dollar',
    presentation: 'mt5Plain',
    instantOpen: true,
    entryMotion: 'mt5Slide',
    actions: [{ label: 'New Order' }, { label: 'Chart' }],
  };

  // Preload `firstSymbolConfig` into the `'quotes'` scope.
  useUIState.getState().preloadQuotesActionSheet(firstSymbolConfig);

  // Verify the preload sets `actionSheetScope` to `'quotes'` while keeping active `scopedActionSheets.quotes` null.
  let snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheetScope, 'quotes');
  assert.equal(snapshot.scopedActionSheets.quotes, null);
  assert.equal(snapshot.preloadedScopedActionSheets.quotes?.title, firstSymbolConfig.title);
  assert.equal(snapshot.preloadedScopedActionSheets.quotes?.instantOpen, true);
  assert.strictEqual(snapshot.preloadedScopedActionSheets.quotes, firstSymbolConfig);

  // User taps `ETHUSD`, opening `tappedSymbolConfig` in the `'quotes'` scope.
  useUIState.getState().showQuotesActionSheet(tappedSymbolConfig);

  // Verify `scopedActionSheets.quotes` now holds `tappedSymbolConfig` and keeps exact object identity.
  snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheet, null);
  assert.equal(snapshot.actionSheetScope, 'quotes');
  assert.equal(snapshot.scopedActionSheets.quotes?.title, tappedSymbolConfig.title);
  assert.equal(snapshot.scopedActionSheets.quotes?.instantOpen, true);
  assert.equal(snapshot.scopedActionSheets.quotes?.entryMotion, 'mt5Slide');
  assert.strictEqual(snapshot.scopedActionSheets.quotes, tappedSymbolConfig);
  assert.equal(snapshot.preloadedScopedActionSheets.quotes?.title, firstSymbolConfig.title);

  // While the Quotes sheet is actively open, a background preload from `'chart'` must NOT steal `actionSheetScope`.
  useUIState.getState().preloadScopedActionSheet('chart', {
    title: 'Symbols',
    actions: [{ label: 'BTCUSD' }],
  });

  snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheetScope, 'quotes');
  assert.equal(snapshot.scopedActionSheets.quotes?.title, tappedSymbolConfig.title);
  assert.equal(snapshot.preloadedScopedActionSheets.chart?.title, 'Symbols');

  // Dismiss the Quotes sheet; `actionSheetScope` stays `'quotes'` because `preloadedScopedActionSheets.quotes` is populated.
  useUIState.getState().hideQuotesActionSheet();

  snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheetScope, 'quotes');
  assert.equal(snapshot.scopedActionSheets.quotes, null);
  assert.equal(snapshot.preloadedScopedActionSheets.quotes?.title, firstSymbolConfig.title);

  // Now that no scoped sheet is actively open, a new preload for `'chart'` can switch `actionSheetScope` to `'chart'`.
  useUIState.getState().preloadScopedActionSheet('chart', {
    title: 'Symbols updated',
    actions: [{ label: 'ETHUSD' }],
  });

  snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheetScope, 'chart');
  assert.equal(snapshot.preloadedScopedActionSheets.chart?.title, 'Symbols updated');
});

// Verify that once a Chart sheet is closed, preloading a Quotes sheet switches `actionSheetScope` from `'chart'` to `'quotes'`.
test('an inactive Quotes preload replaces a retained Chart preload scope', () => {
  // Preload, open, and close a Chart ActionSheet.
  useUIState.getState().preloadScopedActionSheet('chart', {
    title: 'Select Symbol',
    visualKey: 'chart.symbolPicker',
    actions: [{ label: 'EURUSD' }],
  });

  useUIState.getState().showChartActionSheet({
    title: 'Drawing Tools',
    entryMotion: 'mt5Slide',
    actions: [{ label: 'Trend Line' }],
  });

  useUIState.getState().hideChartActionSheet();

  // Confirm `actionSheetScope` remains `'chart'` after closing because `'chart'` has a preloaded config.
  let snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheetScope, 'chart');
  assert.equal(snapshot.scopedActionSheets.chart, null);

  // Preloading Quotes while no sheet is open switches `actionSheetScope` to `'quotes'`.
  useUIState.getState().preloadQuotesActionSheet({
    title: 'EURUSD: Euro / US Dollar',
    visualKey: 'quotes.EURUSD',
    actions: [{ label: 'New Order' }],
  });

  snapshot = useUIState.getState();
  assert.equal(snapshot.actionSheetScope, 'quotes');
  assert.equal(snapshot.preloadedScopedActionSheets.quotes?.visualKey, 'quotes.EURUSD');
});

// Verify that closing and reopening the exact same `ActionSheetConfig` object increments `actionSheetOpenRevision` while background preloads do not.
test('identical chart menu reopens publish a fresh request without changing retained content', () => {
  const drawingTools: ActionSheetConfig = {
    title: 'Drawing Tools',
    instantOpen: true,
    entryMotion: 'instant',
    actions: [{ label: 'Trend Line' }],
  };

  const more: ActionSheetConfig = {
    instantOpen: true,
    entryMotion: 'mt5Slide',
    actions: [{ label: 'Fullscreen' }],
  };

  for (const config of [drawingTools, more]) {
    // Open, close, and immediately reopen the identical `config` object.
    useUIState.getState().showChartActionSheet(config);
    const beforeClose = useUIState.getState();
    useUIState.getState().hideChartActionSheet();
    useUIState.getState().showChartActionSheet(config);
    const afterReopen = useUIState.getState();

    // Verify config object identity is preserved while `actionSheetOpenRevision` increased.
    assert.strictEqual(afterReopen.scopedActionSheets.chart, beforeClose.scopedActionSheets.chart);
    assert.ok(afterReopen.actionSheetOpenRevision > beforeClose.actionSheetOpenRevision,
      'React must receive an opening signal even when closed=false never renders');

    // Verify background preloads never increment `actionSheetOpenRevision`.
    const revision = afterReopen.actionSheetOpenRevision;
    useUIState.getState().preloadScopedActionSheet('chart', drawingTools);
    useUIState.getState().preloadQuotesActionSheet({ actions: [{ label: 'Quote' }] });
    assert.equal(useUIState.getState().actionSheetOpenRevision, revision,
      'background preloads must not restart or reveal a menu');
  }
});

// Verify that every global and scoped opener increments `actionSheetOpenRevision` by 1 and `hideActionSheet` leaves the revision unchanged.
test('every shared menu opener advances its request while dismissals preserve it', () => {
  const config: ActionSheetConfig = { instantOpen: true, actions: [{ label: 'Action' }] };
  const state = useUIState.getState();
  const openers = [
    () => state.showActionSheet(config),
    () => state.showScopedActionSheet('chart', config),
    () => state.showQuotesActionSheet(config),
    () => state.showChartActionSheet(config),
    () => state.showTradeActionSheet(config),
    () => state.showHistoryActionSheet(config),
    () => state.showAccountsActionSheet(config),
    () => state.showBrokerDetailActionSheet(config),
  ];

  for (const open of openers) {
    const before = useUIState.getState().actionSheetOpenRevision;
    open();
    assert.equal(useUIState.getState().actionSheetOpenRevision, before + 1);
    state.hideActionSheet();
    assert.equal(useUIState.getState().actionSheetOpenRevision, before + 1);
  }
});

// Verify that `hideActionSheet()` is a strict referential no-op (zero Zustand listener notifications)
// when no sheet is open and only a preloaded scoped sheet is warm (e.g., opening the sidebar from
// History, Settings, Trade, or Chart).
test('hideActionSheet preserves preloaded actionSheetScope with zero store notifications when no sheet is open', () => {
  useUIState.getState().preloadScopedActionSheet('history', {
    title: 'History Filter',
    instantOpen: true,
    actions: [{ label: 'Today' }],
  });

  const before = useUIState.getState();
  assert.equal(before.actionSheetScope, 'history');
  assert.equal(before.scopedActionSheets.history, null);

  let notifications = 0;
  const unsubscribe = useUIState.subscribe(() => {
    notifications += 1;
  });

  try {
    useUIState.getState().hideActionSheet();
    const after = useUIState.getState();
    assert.strictEqual(after, before, 'hideActionSheet must return the exact same state when nothing is open');
    assert.equal(after.actionSheetScope, 'history');
    assert.equal(notifications, 0, 'opening the sidebar must not wake ActionSheet subscribers');
  } finally {
    unsubscribe();
  }
});
