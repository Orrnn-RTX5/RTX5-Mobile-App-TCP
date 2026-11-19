// =============================================================================
// FILE: chartConfigDestinationController.test.ts
//
// Tests for chartConfigDestinationController.ts. In Chart Preferences, some rows open a sub-page
// (Schema & Colors, Price source, Open order mode, Alerts). The app mounts the sub-page hidden
// first, and shows it only after it has finished its first layout, so the user never sees a
// half-drawn page. Each open gets a revision number; a late layout message from an older open must
// be ignored. How it checks: it runs the real controller, records each "show/hide this layer" call
// and each state change, and compares them with the expected order.
// =============================================================================

// Test tools and the controller factory under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChartConfigDestinationController } from './chartConfigDestinationController';

// Opening a sub-page first only publishes "mount it, not ready yet". The layer becomes visible
// only when the mounted page reports its layout for the same revision.
test('a chart config destination is not revealed until its mounted revision lays out', () => {
  // A fresh controller. One list records visual changes (layer shown or hidden) and state changes
  // (which page and if it is ready) in the order they happen.
  const controller = createChartConfigDestinationController();
  const events: string[] = [];

  controller.registerVisualApplier((destination) => {
    events.push(`visual:${destination ?? 'hidden'}`);
  });

  // Forget the call made at registration time.
  events.length = 0;
  controller.subscribe(() => {
    const snapshot = controller.getSnapshot();
    events.push(`publish:${snapshot.destination}:${snapshot.ready}`);
  });

  // Open Schema & Colors: only a state change, no visual change yet.
  const revision = controller.show('schema-colors');

  assert.deepEqual(events, ['publish:schema-colors:false']);
  assert.deepEqual(controller.getSnapshot(), {
    destination: 'schema-colors',
    ready: false,
    revision,
    visible: true,
  });

  // The page reports its layout: now the layer is shown first, then the state says "ready".
  events.length = 0;
  assert.equal(controller.revealMounted(revision), true);
  assert.deepEqual(events, [
    'visual:schema-colors',
    'publish:schema-colors:true',
  ]);
});

// The user opens Schema & Colors and then quickly Alerts. The late layout message from Schema &
// Colors must not show anything. Only the Alerts message shows the Alerts layer.
test('stale layout acknowledgements cannot reveal a replaced destination', () => {
  const controller = createChartConfigDestinationController();
  const visuals: Array<string | null> = [];
  controller.registerVisualApplier((destination) => visuals.push(destination));
  visuals.length = 0;

  const schemaRevision = controller.show('schema-colors');
  const alertsRevision = controller.show('alerts');

  assert.equal(controller.revealMounted(schemaRevision), false);
  assert.deepEqual(visuals, []);
  assert.equal(controller.revealMounted(alertsRevision), true);
  assert.deepEqual(visuals, ['alerts']);
  assert.equal(controller.getSnapshot().destination, 'alerts');
  assert.equal(controller.getSnapshot().ready, true);
});

// The page is closed before its layout message arrives. The late message must not show it again.
test('a hidden mounting destination cannot be revealed by a queued layout event', () => {
  const controller = createChartConfigDestinationController();
  const visuals: Array<string | null> = [];
  controller.registerVisualApplier((destination) => visuals.push(destination));
  visuals.length = 0;

  const revision = controller.show('schema-colors');
  assert.equal(controller.hide(revision), true);
  visuals.length = 0;

  assert.equal(controller.revealMounted(revision), false);
  assert.deepEqual(visuals, []);
  assert.equal(controller.getSnapshot().visible, false);
  assert.equal(controller.getSnapshot().ready, false);
});

// Switching from a shown page to another one hides the old layer at once (null), and the new one
// waits, not ready, until its own layout is done.
test('switching from a revealed destination hides it while the next body mounts', () => {
  const controller = createChartConfigDestinationController();
  const visuals: Array<string | null> = [];
  controller.registerVisualApplier((destination) => visuals.push(destination));
  visuals.length = 0;

  const priceRevision = controller.show('price-source');
  assert.equal(controller.revealMounted(priceRevision), true);
  visuals.length = 0;

  const orderModeRevision = controller.show('open-order-mode');

  assert.deepEqual(visuals, [null]);
  assert.equal(controller.getSnapshot().revision, orderModeRevision);
  assert.equal(controller.getSnapshot().ready, false);
  assert.equal(controller.getSnapshot().visible, true);
});
