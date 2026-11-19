// =============================================================================
// FILE: chartActionLaunchController.test.ts
//
// Tests for chartActionLaunchController.ts, the small state machine behind the "More" menu on the
// Chart screen (Objects, Trading calculator, Analytics, Specification). When the user taps one of
// these, the app at once shows a light "launch cover" that looks like the target screen, then
// builds the real (heavy) screen behind it. When the real screen has drawn, the cover is removed.
// This makes the tap feel instant. Each launch gets a revision number, so an old launch can never
// hide or finish a newer one. How it checks: mostly by running the real controller. Browser frame
// timing (requestAnimationFrame) is replaced by a fake queue so the test decides when a "frame"
// happens. The last test reads the controller source as text. Rules protected here:
// - every destination goes through prepared, launching, covered, hidden in that order;
// - navigation to the real screen waits one drawn frame, so the cover is seen first;
// - hiding the cover cancels a navigation that has not started yet;
// - the real screen removes the cover only after two frames and only with the exact revision;
// - the shared controller is replaced after a code reload when its version changes.
// =============================================================================

// Test tools, file reading helpers, and the controller functions under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  chartActionLaunchController,
  createChartActionLaunchController,
  scheduleChartActionLaunchCovered,
  scheduleChartActionLaunchNavigation,
  type ChartActionLaunchDestination,
} from './chartActionLaunchController';

// The four screens in the Chart "More" menu that use a launch cover.
const DESTINATIONS: ChartActionLaunchDestination[] = [
  'objects',
  'calculator',
  'analytics',
  'specification',
];

// Runs one full launch for each destination on a fresh controller and checks each step.
test('chart action launch controller reveals every retained shell before route coverage', () => {
  // A fresh controller, plus a list that records every "show this cover" or "hide covers" call the
  // controller makes to the screen (null means hide).
  const controller = createChartActionLaunchController();
  const visualEvents: Array<ChartActionLaunchDestination | null> = [];
  const unregister = controller.registerVisualApplier((destination) => {
    visualEvents.push(destination);
  });

  // Registering calls the applier once with the current state; forget that first call.
  visualEvents.length = 0;

  // Prepare for a symbol (the chart's current symbol). The symbol is stored in upper case.
  controller.prepare('XAUUSDm');
  assert.equal(controller.getSnapshot().symbol, 'XAUUSDM');
  assert.equal(controller.getSnapshot().phase, 'prepared');

  // For each destination: show the cover, then check the rules of each later step.
  for (const destination of DESTINATIONS) {
    // Showing paints the cover right away (the applier gets the destination) and makes it visible.
    const revision = controller.show(destination, 'XAUUSDm');
    assert.equal(visualEvents.at(-1), destination);
    assert.equal(controller.getSnapshot().visible, true);

    // A chart refresh calls prepare again, even for another symbol. While the cover is visible
    // this must change nothing: same revision, same destination, cover still shown.
    controller.prepare('XAUUSDm');
    controller.prepare('BTCUSD');
    assert.equal(controller.getSnapshot().revision, revision);
    assert.equal(controller.getSnapshot().destination, destination);
    assert.equal(controller.getSnapshot().visible, true);
    assert.equal(visualEvents.at(-1), destination);

    // Navigation starts only for the current revision, and only once.
    assert.equal(controller.startNavigation(revision + 1), false);
    assert.equal(controller.startNavigation(revision), true);
    assert.equal(controller.startNavigation(revision), false);

    // The real screen can mark itself "covered" only with the right revision. This hides the
    // launch cover (the applier gets null).
    assert.equal(controller.markCovered(destination, revision + 1), false);
    assert.equal(controller.markCovered(destination, revision), true);
    assert.equal(visualEvents.at(-1), null);
    assert.equal(controller.getSnapshot().phase, 'covered');

    // Completing the launch moves the controller back to hidden, ready for the next tap.
    assert.equal(controller.complete(destination, revision), true);
    assert.equal(controller.getSnapshot().phase, 'hidden');
  }

  unregister();
});

// The navigation to the real screen must wait for one drawn frame. Without this wait, building the
// heavy screen could block the phone before the cover is ever shown.
test('chart action launch navigation waits for one cover frame', async () => {
  // Replace the frame timer with a fake one that only queues the callbacks. The original is saved
  // so it can be put back at the end.
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  let frameQueue: Array<(timestamp: number) => void> = [];
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: (timestamp: number) => void) => {
      frameQueue.push(callback);
      return frameQueue.length;
    },
  });

  try {
    // Show the Analytics cover on the shared controller and schedule the navigation. Nothing may
    // navigate yet, because no frame has run.
    const revision = chartActionLaunchController.show('analytics', 'BTCUSD');
    let navigations = 0;
    scheduleChartActionLaunchNavigation(revision, () => {
      navigations += 1;
    });

    assert.equal(navigations, 0);

    // Run the queued frame, then wait a little for any follow-up work.
    const callbacks = frameQueue;
    frameQueue = [];
    callbacks.forEach((callback) => callback(0));
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));

    // After the frame, the navigation ran exactly once and the controller knows it started.
    assert.equal(navigations, 1);
    assert.equal(chartActionLaunchController.getSnapshot().navigationStarted, true);

  // Always clean up: hide the cover and put the real frame timer back (or remove the fake one), so
  // other tests are not affected.
  } finally {
    chartActionLaunchController.hide();
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', originalDescriptor);
    } else {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    }
  }
});

// If the cover is hidden before its frame runs (for example the user went back), the scheduled
// navigation must not happen. Otherwise the user would be sent to a screen they left.
test('hiding a chart action cover cancels its scheduled route', async () => {
  // Same fake frame timer as in the test above.
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  let frameQueue: Array<(timestamp: number) => void> = [];
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: (timestamp: number) => void) => {
      frameQueue.push(callback);
      return frameQueue.length;
    },
  });

  try {
    // Show the Objects cover, schedule the navigation, then hide that same launch at once.
    const revision = chartActionLaunchController.show('objects', 'EURUSD');
    let navigations = 0;
    scheduleChartActionLaunchNavigation(revision, () => {
      navigations += 1;
    });

    chartActionLaunchController.hide(revision);

    // Now let the frame run.
    const callbacks = frameQueue;
    frameQueue = [];
    callbacks.forEach((callback) => callback(0));
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));

    // No navigation happened and the cover is not visible.
    assert.equal(navigations, 0);
    assert.equal(chartActionLaunchController.isVisible(), false);

  // Clean up the shared controller and the frame timer.
  } finally {
    chartActionLaunchController.hide();
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', originalDescriptor);
    } else {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    }
  }
});

// The real screen asks to remove the cover. This must wait two frames (so the real screen is
// really painted) and must carry the exact launch revision.
test('real route coverage waits two frames and requires the exact explicit revision', async () => {
  // Same fake frame timer as above.
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  let frameQueue: Array<(timestamp: number) => void> = [];
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: (timestamp: number) => void) => {
      frameQueue.push(callback);
      return frameQueue.length;
    },
  });

  try {
    // Start a Calculator launch. Then try three wrong requests: no revision (a screen opened
    // directly, not from the menu), the wrong screen, and the wrong revision. None of them may
    // schedule anything.
    const revision = chartActionLaunchController.show('calculator', 'BTCUSD');
    scheduleChartActionLaunchCovered('calculator');
    scheduleChartActionLaunchCovered('analytics', revision);
    scheduleChartActionLaunchCovered('calculator', revision + 1);
    assert.equal(frameQueue.length, 0);

    // The correct request schedules one frame, and the cover is still showing.
    scheduleChartActionLaunchCovered('calculator', revision);
    assert.equal(frameQueue.length, 1);
    assert.equal(chartActionLaunchController.getSnapshot().phase, 'launching');

    // After the first frame, a second frame is queued and the cover is still showing.
    const firstFrame = frameQueue;
    frameQueue = [];
    firstFrame.forEach((callback) => callback(0));
    assert.equal(frameQueue.length, 1);
    assert.equal(chartActionLaunchController.getSnapshot().phase, 'launching');

    // After the second frame, the cover is removed a moment later (after a zero-delay timer).
    const secondFrame = frameQueue;
    frameQueue = [];
    secondFrame.forEach((callback) => callback(16));
    assert.equal(chartActionLaunchController.getSnapshot().phase, 'launching', 'coverage follows the second paint');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(chartActionLaunchController.getSnapshot().phase, 'covered');

  // Clean up the shared controller and the frame timer.
  } finally {
    chartActionLaunchController.hide();
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', originalDescriptor);
    } else {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    }
  }
});

// Reads the controller source as text. During development the code reloads, but the single shared
// controller is kept on a global value. A version number makes a reload with changed code throw
// away the old controller instead of reusing it. The test checks the version is 6 and that the
// global version is both compared and saved.
test('chart action launch singleton is versioned across development refreshes', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/chartActionLaunchController.ts'),
    'utf8',
  );

  assert.match(source, /CHART_ACTION_LAUNCH_CONTROLLER_VERSION = 6/);
  assert.match(source, /__rtx5ChartActionLaunchControllerVersion === CHART_ACTION_LAUNCH_CONTROLLER_VERSION/);
  assert.match(source, /__rtx5ChartActionLaunchControllerVersion = CHART_ACTION_LAUNCH_CONTROLLER_VERSION/);
});
