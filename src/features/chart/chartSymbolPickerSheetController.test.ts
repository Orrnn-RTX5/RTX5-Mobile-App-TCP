// =============================================================================
// FILE: chartSymbolPickerSheetController.test.ts
//
// Tests for chartSymbolPickerSheetController.ts, a small shared store that controls the chart's
// symbol picker sheet (the list that slides up when the user taps the symbol name to change it).
// The sheet is prepared ("preloaded") before it is needed, so it opens at once. After each close
// the hidden native sheet is replaced with a fresh one (the "host epoch" number goes up), so a new
// open on Android cannot reuse the final position left over from the last one. How it checks: it
// calls the real controller functions and compares the published snapshot:
// the config (the rows to show), host epoch, revision (counts changes) and visibility. Each test
// starts from a clean controller.
// =============================================================================

// Test tools and the controller functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  disposeChartSymbolPickerSheet,
  getChartSymbolPickerLastClosedAtMs,
  getChartSymbolPickerSheetSnapshot,
  hideChartSymbolPickerSheet,
  isChartSymbolPickerSheetActive,
  preloadChartSymbolPickerSheet,
  resetChartSymbolPickerSheetControllerForTests,
  showChartSymbolPickerSheet,
  subscribeChartSymbolPickerSheet,
  type ChartSymbolPickerSheetConfig,
} from './chartSymbolPickerSheetController';

// Helper: a small sheet config with one row, named by its key so configs can be told apart.
const createConfig = (visualKey: string): ChartSymbolPickerSheetConfig => Object.freeze({
  actions: [{ label: visualKey }],
  visualKey,
});

// After every test, reset the shared controller so tests do not affect each other.
test.afterEach(() => {
  resetChartSymbolPickerSheetControllerForTests();
});

// Even without a preload, a first tap opens the sheet in the same call and publishes one change.
// Closing publishes a second change and moves to a new host.
test('a first tap before preload opens synchronously through React visibility', () => {
  const config = createConfig('chart.symbolPicker:first-tap');
  const revisions: number[] = [];

  // Record the revision number at each published change.
  const unsubscribe = subscribeChartSymbolPickerSheet(() => {
    revisions.push(getChartSymbolPickerSheetSnapshot().revision);
  });

  // Open: visible, revision 1, still the first host.
  assert.equal(showChartSymbolPickerSheet(config), true);
  assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
    config,
    hostEpoch: 0,
    revision: 1,
    visible: true,
  });

  assert.equal(isChartSymbolPickerSheetActive(), true);
  assert.deepEqual(revisions, [1]);

  // Close: hidden, revision 2, host epoch 1 (a new hidden host).
  assert.equal(hideChartSymbolPickerSheet(), true);
  assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
    config,
    hostEpoch: 1,
    revision: 2,
    visible: false,
  });

  assert.deepEqual(revisions, [1, 2]);
  unsubscribe();
});

// After a preload, open and close the sheet twenty times. Each open shows the current host; each
// close moves to a new host. The revision goes up by one for each change.
test('twenty reopen cycles replace the hidden native host after every close', () => {
  const config = createConfig('chart.symbolPicker:repeated');

  assert.equal(preloadChartSymbolPickerSheet(config), true);
  assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
    config,
    hostEpoch: 0,
    revision: 1,
    visible: false,
  });

  for (let cycle = 0; cycle < 20; cycle += 1) {
    const revisionBeforeOpen = getChartSymbolPickerSheetSnapshot().revision;

    assert.equal(showChartSymbolPickerSheet(config), true);
    assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
      config,
      hostEpoch: cycle,
      revision: revisionBeforeOpen + 1,
      visible: true,
    });

    assert.equal(isChartSymbolPickerSheetActive(), true);

    assert.equal(hideChartSymbolPickerSheet(), true);
    assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
      config,
      hostEpoch: cycle + 1,
      revision: revisionBeforeOpen + 2,
      visible: false,
    });

    assert.equal(isChartSymbolPickerSheetActive(), false);
  }
});

// A second "show" while the sheet is already open returns false and changes nothing: same snapshot
// object and no new notification.
test('a duplicate show while open does not restart or republish the sheet', () => {
  const config = createConfig('chart.symbolPicker:duplicate');
  let notifications = 0;
  const unsubscribe = subscribeChartSymbolPickerSheet(() => {
    notifications += 1;
  });

  preloadChartSymbolPickerSheet(config);
  assert.equal(showChartSymbolPickerSheet(config), true);
  const openSnapshot = getChartSymbolPickerSheetSnapshot();
  const notificationsAfterOpen = notifications;

  assert.equal(showChartSymbolPickerSheet(config), false);
  assert.equal(getChartSymbolPickerSheetSnapshot(), openSnapshot);
  assert.equal(notifications, notificationsAfterOpen);
  assert.equal(isChartSymbolPickerSheetActive(), true);

  hideChartSymbolPickerSheet();
  unsubscribe();
});

// A second "hide" on a closed sheet returns false and changes nothing: the host is not replaced
// again and no notification is sent.
test('an already hidden sheet is not republished or replaced again', () => {
  const config = createConfig('chart.symbolPicker:hidden-idempotence');
  let notifications = 0;
  const unsubscribe = subscribeChartSymbolPickerSheet(() => {
    notifications += 1;
  });

  preloadChartSymbolPickerSheet(config);
  showChartSymbolPickerSheet(config);
  hideChartSymbolPickerSheet();
  const hiddenSnapshot = getChartSymbolPickerSheetSnapshot();
  const notificationsAfterClose = notifications;

  assert.equal(hideChartSymbolPickerSheet(), false);
  assert.equal(getChartSymbolPickerSheetSnapshot(), hiddenSnapshot);
  assert.equal(getChartSymbolPickerSheetSnapshot().hostEpoch, 1);
  assert.equal(notifications, notificationsAfterClose);
  unsubscribe();
});

// New rows that arrive while the sheet is open (for example a new symbol list) wait until it
// closes, so the open sheet never changes under the user's finger.
test('config updates received while open are deferred until the sheet closes', () => {
  const initialConfig = createConfig('chart.symbolPicker:initial');
  const deferredConfig = createConfig('chart.symbolPicker:deferred');
  const latestDeferredConfig = createConfig('chart.symbolPicker:latest');

  assert.equal(preloadChartSymbolPickerSheet(initialConfig), true);
  assert.equal(showChartSymbolPickerSheet(initialConfig), true);
  assert.equal(getChartSymbolPickerSheetSnapshot().config, initialConfig);
  assert.equal(getChartSymbolPickerSheetSnapshot().visible, true);

  // While open, a preload and a show with new configs are refused and the open sheet keeps its
  // first config.
  assert.equal(preloadChartSymbolPickerSheet(deferredConfig), false);
  assert.equal(showChartSymbolPickerSheet(latestDeferredConfig), false);
  assert.equal(getChartSymbolPickerSheetSnapshot().config, initialConfig);

  // After close, the latest waiting config is used, on a new hidden host. It can then be opened.
  assert.equal(hideChartSymbolPickerSheet(), true);
  assert.equal(getChartSymbolPickerSheetSnapshot().config, latestDeferredConfig);
  assert.equal(getChartSymbolPickerSheetSnapshot().hostEpoch, 1);
  assert.equal(getChartSymbolPickerSheetSnapshot().visible, false);

  assert.equal(showChartSymbolPickerSheet(latestDeferredConfig), true);
  assert.equal(getChartSymbolPickerSheetSnapshot().visible, true);
});

// Dispose (used when the host really unmounts) and the test reset both clear everything, including
// a waiting config.
test('dispose and test reset clear visible and deferred controller state', () => {
  const firstConfig = createConfig('chart.symbolPicker:dispose');
  const deferredConfig = createConfig('chart.symbolPicker:deferred-dispose');
  const resetConfig = createConfig('chart.symbolPicker:reset');
  let notifications = 0;
  const unsubscribe = subscribeChartSymbolPickerSheet(() => {
    notifications += 1;
  });

  preloadChartSymbolPickerSheet(firstConfig);
  assert.equal(showChartSymbolPickerSheet(firstConfig), true);
  preloadChartSymbolPickerSheet(deferredConfig);

  // After dispose: no config, hidden, first host, and the revision kept counting.
  disposeChartSymbolPickerSheet();

  assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
    config: null,
    hostEpoch: 0,
    revision: 3,
    visible: false,
  });

  assert.equal(isChartSymbolPickerSheetActive(), false);

  // After the test reset: everything back to zero, and a hide does nothing. Six changes were
  // published in total.
  preloadChartSymbolPickerSheet(resetConfig);
  assert.equal(showChartSymbolPickerSheet(resetConfig), true);
  resetChartSymbolPickerSheetControllerForTests();

  assert.deepEqual(getChartSymbolPickerSheetSnapshot(), {
    config: null,
    hostEpoch: 0,
    revision: 0,
    visible: false,
  });

  assert.equal(isChartSymbolPickerSheetActive(), false);
  assert.equal(hideChartSymbolPickerSheet(), false);
  assert.equal(notifications, 6);
  unsubscribe();
});

test('getChartSymbolPickerLastClosedAtMs records close timestamps only when closing an open picker', () => {
  const config = createConfig('chart.symbolPicker:close-timestamp');

  assert.equal(getChartSymbolPickerLastClosedAtMs(), 0);
  preloadChartSymbolPickerSheet(config);
  assert.equal(hideChartSymbolPickerSheet(), false);
  assert.equal(getChartSymbolPickerLastClosedAtMs(), 0);

  assert.equal(showChartSymbolPickerSheet(config), true);
  assert.equal(getChartSymbolPickerLastClosedAtMs(), 0);

  const beforeClose = Date.now();
  assert.equal(hideChartSymbolPickerSheet(), true);
  const closedAt = getChartSymbolPickerLastClosedAtMs();
  assert.ok(closedAt >= beforeClose && closedAt <= Date.now());

  // Redundant hide on already-closed sheet must not overwrite closedAt.
  assert.equal(hideChartSymbolPickerSheet(), false);
  assert.equal(getChartSymbolPickerLastClosedAtMs(), closedAt);
});
