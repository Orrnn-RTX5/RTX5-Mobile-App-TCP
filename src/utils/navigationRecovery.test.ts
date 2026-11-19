/**
 * ============================================================================
 * FILE: src/utils/navigationRecovery.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests all six instant-preview route launch controllers (Brokers,
 * Broker Detail, Demo Account Register, Quote Info, Chart Actions, and Order
 * Ticket) to guarantee that:
 *   1. If the first or second native `requestAnimationFrame` is dropped or
 *      interrupted by the OS, every launch controller still completes its
 *      route navigation and releases its touch-intercepting preview cover via
 *      bounded fallback timers (no frozen preview overlays).
 *   2. Late animation frames never trigger a duplicate navigation.
 *   3. Superseded or closed launch revisions never navigate or hide a newer
 *      launch cover when their fallback timers expire.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the six route launch controllers and their navigation/cover-release schedulers.
import { brokersLaunchController as brokers, scheduleBrokersLaunchNavigation, scheduleBrokersLaunchCoverRemoval } from '../features/settings/brokersLaunchController';
import { brokerDetailLaunchController as detail, scheduleBrokerDetailLaunchNavigation, scheduleBrokerDetailLaunchCoverRemoval } from '../features/settings/brokerDetailLaunchController';
import { registerLaunchController as register, scheduleRegisterLaunchNavigation, scheduleRegisterLaunchCoverRemoval } from '../features/settings/registerLaunchController';
import { quoteInfoLaunchController as quotes, scheduleQuoteInfoLaunchNavigation, scheduleQuoteInfoBackCoverRemoval } from '../features/quotes/quoteInfoLaunchController';
import { chartActionLaunchController as chart, scheduleChartActionLaunchNavigation, scheduleChartActionLaunchCovered } from '../features/chart/chartActionLaunchController';
import { orderTicketLaunchController as order, scheduleOrderTicketLaunchNavigation } from '../features/trade/orderTicketLaunchController';

// Sample broker selection fixture passed to Broker Detail and Demo Account launch controllers.
const selection = { brokerId: 'test-broker', brokerName: 'Test Broker', brokerServer: 'Demo', brokerServerUrl: 'https://example.com', brokerLogoUrl: '', brokerDomain: 'example.com' };

// Table of all six route launch flows with unified `show`, `navigate`, and `release` hooks.
const flows = [
  { name: 'Brokers', controller: brokers, show: () => brokers.show(), navigate: scheduleBrokersLaunchNavigation, release: scheduleBrokersLaunchCoverRemoval },
  { name: 'Broker Detail', controller: detail, show: () => detail.show(selection), navigate: scheduleBrokerDetailLaunchNavigation, release: scheduleBrokerDetailLaunchCoverRemoval },
  { name: 'Demo Account', controller: register, show: () => register.show(selection), navigate: scheduleRegisterLaunchNavigation, release: scheduleRegisterLaunchCoverRemoval },
  { name: 'Quote Info', controller: quotes, show: () => quotes.show('properties', 'EURUSD'), navigate: scheduleQuoteInfoLaunchNavigation, release: scheduleQuoteInfoBackCoverRemoval },
  { name: 'Chart actions', controller: chart, show: () => chart.show('calculator', 'EURUSD'), navigate: scheduleChartActionLaunchNavigation, release: (revision: number) => scheduleChartActionLaunchCovered('calculator', revision) },
  { name: 'Order Ticket', controller: order, show: () => order.show('EURUSD'), navigate: scheduleOrderTicketLaunchNavigation, release: undefined },
] as const;

// Run recovery tests for both cases: first native frame interrupted vs. second native frame interrupted.
for (const interruptSecondFrame of [false, true]) {
  test(`all route launches recover with ${interruptSecondFrame ? 'the second' : 'the first'} native frame interrupted`, async () => {
    const originalFrame = globalThis.requestAnimationFrame;
    const frames: FrameRequestCallback[] = [];

    // Capture `requestAnimationFrame` callbacks without firing them automatically.
    globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
    const counts = new Map<string, number>();
    try {
      // Show each launch preview and schedule its navigation.
      for (const flow of flows) {
        const revision = flow.show();
        flow.navigate(revision, () => counts.set(flow.name, (counts.get(flow.name) ?? 0) + 1));
      }

      // If testing second-frame interruption, flush only the first wave of RAF callbacks.
      if (interruptSecondFrame) frames.slice().forEach(frame => frame(0));

      // Wait 130ms for the fallback timers to fire.
      await new Promise(resolve => setTimeout(resolve, 130));

      // Verify every flow navigated once and marked `navigationStarted: true`.
      for (const flow of flows) {
        assert.equal(counts.get(flow.name), 1, `${flow.name} must navigate instead of remaining on the preview`);
        assert.equal(flow.controller.getSnapshot().navigationStarted, true);
      }

      // Flush any remaining late RAF callbacks and confirm no flow navigates a second time.
      frames.forEach(frame => frame(0));
      await new Promise(resolve => setTimeout(resolve, 0));
      for (const flow of flows) assert.equal(counts.get(flow.name), 1, `${flow.name} must not dispatch twice on a late frame`);

      // Schedule cover removal for all flows that use a launch cover and wait for fallback recovery.
      for (const flow of flows) flow.release?.(flow.controller.getSnapshot().revision);
      await new Promise(resolve => setTimeout(resolve, 130));
      for (const flow of flows) {
        if (flow.release) assert.equal(flow.controller.isVisible(), false, `${flow.name} must release its touch-intercepting preview`);
      }
    } finally {
      // Always reset controller visibility and restore global requestAnimationFrame.
      flows.forEach(flow => flow.controller.hide());
      if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
      else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
    }
  });
}

// Test 3: Verify superseded (older revision) or explicitly hidden launches ignore fallback timers.
test('superseded and closed launch requests cannot navigate or hide a newer cover after recovery', async () => {
  const originalFrame = globalThis.requestAnimationFrame;

  // Stub RAF to never fire so all schedules rely on fallback timers.
  globalThis.requestAnimationFrame = () => 1;
  let staleCalls = 0;
  try {
    // Start a launch (`stale`), schedule navigation + release for `stale`, then immediately supersede it with a new `.show()`.
    for (const flow of flows) {
      const stale = flow.show();
      flow.navigate(stale, () => staleCalls++);
      flow.release?.(stale);
      flow.show();
    }

    // Wait for fallback timers and verify the superseded `stale` revision neither navigated nor hid the newer launch.
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(staleCalls, 0);
    for (const flow of flows) assert.equal(flow.controller.isVisible(), true, `${flow.name} must retain the newest launch`);

    // Now schedule navigation for the current revision and immediately hide the controller before timers fire.
    for (const flow of flows) {
      flow.navigate(flow.controller.getSnapshot().revision, () => staleCalls++);
      flow.controller.hide();
    }

    await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(staleCalls, 0, 'closed previews must stay closed when fallback timers run');
  } finally {
    flows.forEach(flow => flow.controller.hide());
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});
