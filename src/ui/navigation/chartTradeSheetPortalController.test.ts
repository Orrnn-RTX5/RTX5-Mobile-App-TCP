// ============================================================================
// FILE: src/ui/navigation/chartTradeSheetPortalController.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `createChartTradeSheetPortalController`
//   (`chartTradeSheetPortalController.ts`). Verifies:
//     1. Registering an owner publishes a new snapshot with `keepMounted: false`.
//     2. `setPresentation` updates `keepMounted`, `visible`, `top`, and `bottom`.
//     3. `invalidate` increments `revision` when the portal is visible so the
//        host re-renders, and is a no-op (`false`) when the portal is hidden.
//     4. A stale cleanup function from an older owner cannot clear a newer
//        owner that has already taken over the portal slot.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Portal controller factory under test.
import { createChartTradeSheetPortalController } from './chartTradeSheetPortalController';

// Test 1: Verifies registration, presentation updates, visible vs hidden invalidation, and unregistration.
test('chart trade sheet portal publishes presentation and visible content invalidation', () => {
  // Create a fresh portal controller instance.
  const controller = createChartTradeSheetPortalController();

  // Create a unique symbol representing the Chart owner.
  const owner = Symbol('chart');

  // Counter tracking how many times subscribed listeners are notified.
  let publications = 0;

  // Subscribe a listener that increments `publications` on every published snapshot.
  const unsubscribe = controller.subscribe(() => {
    publications += 1;
  });

  // Register `owner` with a render function returning `'sheet'`.
  const unregister = controller.register(owner, () => 'sheet');

  // Verify registration published once and initialized `keepMounted` as `false`.
  assert.equal(publications, 1);
  assert.equal(controller.getSnapshot().keepMounted, false);

  // Publish visible presentation bounds (`keepMounted: true, visible: true, top: 72, bottom: 24`).
  assert.equal(controller.setPresentation(owner, {
    keepMounted: true,
    visible: true,
    top: 72,
    bottom: 24,
  }), true);

  // Verify the snapshot reflects `visible: true` and returns `'sheet'` from `renderCurrent()`.
  assert.equal(controller.getSnapshot().visible, true);
  assert.equal(controller.getSnapshot().renderCurrent?.(), 'sheet');

  // Record the current revision while visible, then call `invalidate(owner)`.
  const visibleRevision = controller.getSnapshot().revision;
  assert.equal(controller.invalidate(owner), true);

  // Verify `invalidate` incremented `revision` by 1 while visible.
  assert.equal(controller.getSnapshot().revision, visibleRevision + 1);

  // Hide the portal (`visible: false`) while keeping it mounted (`keepMounted: true`).
  assert.equal(controller.setPresentation(owner, {
    keepMounted: true,
    visible: false,
    top: 72,
    bottom: 24,
  }), true);

  // Record the revision while hidden and verify `invalidate(owner)` returns `false` without bumping `revision`.
  const hiddenRevision = controller.getSnapshot().revision;
  assert.equal(controller.invalidate(owner), false);
  assert.equal(controller.getSnapshot().revision, hiddenRevision);

  // Unregister the owner and unsubscribe the listener, then verify `owner` is reset to `null`.
  unregister();
  unsubscribe();
  assert.equal(controller.getSnapshot().owner, null);
});

// Test 2: Verifies that calling an older owner's unregister callback does not evict a newer registered owner.
test('stale portal cleanup cannot remove a newer chart owner', () => {
  // Create a fresh portal controller instance.
  const controller = createChartTradeSheetPortalController();

  // Create two distinct owner symbols.
  const firstOwner = Symbol('first');
  const secondOwner = Symbol('second');

  // Register `firstOwner`, then immediately supersede it with `secondOwner`.
  const unregisterFirst = controller.register(firstOwner, () => 'first');
  const unregisterSecond = controller.register(secondOwner, () => 'second');

  // Run the stale cleanup for `firstOwner` and verify `secondOwner` remains the active owner.
  unregisterFirst();
  assert.equal(controller.getSnapshot().owner, secondOwner);
  assert.equal(controller.getSnapshot().renderCurrent?.(), 'second');

  // Run the cleanup for `secondOwner` and verify the slot is now cleared (`owner === null`).
  unregisterSecond();
  assert.equal(controller.getSnapshot().owner, null);
});
