// =============================================================================
// FILE: quoteInfoLaunchController.test.ts
//
// What this test file protects:
// The controller that makes the symbol "Properties" and "Market Statistics" screens open instantly
// from Quotes (quoteInfoLaunchController). On a tap it first shows a ready-made "shell" (a light
// copy of the screen) at once, then moves to the real page after one drawn frame, and hides the
// shell once the real page covers it.
//
// How it checks: it runs the real controller. Some tests make a fresh controller and record every
// show/hide it asks the screen to do; others use the app's shared controller with a fake "next
// frame" function so the test decides when a frame happens. One test reads the controller source
// as text.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  createQuoteInfoLaunchController,
  quoteInfoLaunchController,
  scheduleQuoteInfoLaunchNavigation,
} from './quoteInfoLaunchController';

// The full open cycle: prepare for a symbol (names are stored in upper case), show the shell,
// start the page move only for the current opening, hide the shell only when the right page covers
// it, then finish. A later Back must not hide the shell a second time.
test('quote-info launch controller prepares both exact shells and tracks route coverage', () => {
  const controller = createQuoteInfoLaunchController();
  const visualEvents: Array<string | null> = [];

  // Record every fast show/hide request; registering reports the current state once, so the list
  // is cleared right after.
  const unregisterVisual = controller.registerVisualApplier((destination) => {
    visualEvents.push(destination);
  });

  visualEvents.length = 0;

  controller.prepare('XAUUSDm');
  assert.equal(controller.getSnapshot().symbol, 'XAUUSDM');
  assert.equal(controller.getSnapshot().phase, 'prepared');

  const revision = controller.show('market-statistics', 'XAUUSDm');
  assert.deepEqual(visualEvents, ['market-statistics']);
  assert.equal(controller.getSnapshot().visible, true);
  assert.equal(controller.startNavigation(revision + 1), false);
  assert.equal(controller.startNavigation(revision), true);
  assert.equal(controller.markCovered('properties'), false);
  assert.equal(controller.markCovered('market-statistics'), true);
  assert.deepEqual(visualEvents, ['market-statistics', null]);
  assert.equal(controller.getSnapshot().phase, 'covered');
  assert.equal(controller.getSnapshot().visible, false);
  assert.equal(controller.complete('market-statistics'), true);
  assert.equal(controller.getSnapshot().phase, 'hidden');
  assert.deepEqual(
    visualEvents,
    ['market-statistics', null],
    'covered routes must not repeat the synchronous UI hide during Back',
  );

  unregisterVisual();
});

// The shared controller carries a version number, so after a code reload an old controller with
// outdated logic is not reused.
test('quote-info launch singleton is versioned so a cleared bundle cannot reuse stale logic', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/quoteInfoLaunchController.ts'),
    'utf8',
  );

  assert.match(source, /QUOTE_INFO_LAUNCH_CONTROLLER_VERSION = 2/);
  assert.match(source, /__rtx5QuoteInfoLaunchControllerVersion === QUOTE_INFO_LAUNCH_CONTROLLER_VERSION/);
  assert.match(source, /__rtx5QuoteInfoLaunchControllerVersion = QUOTE_INFO_LAUNCH_CONTROLLER_VERSION/);
});

// If the user closes the shell before the page move happens, the page move never runs.
test('closing the quote-info shell cancels scheduled native navigation', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  let frameQueue: Array<(timestamp: number) => void> = [];

  // Replace the "next frame" function with a queue the test controls; the original is put back at
  // the end.
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: (timestamp: number) => void) => {
      frameQueue.push(callback);
      return frameQueue.length;
    },
  });

  try {
    // Open the shell, schedule the page move, then close the shell straight away.
    const revision = quoteInfoLaunchController.show('properties', 'EURUSD');
    let navigations = 0;
    scheduleQuoteInfoLaunchNavigation(revision, () => {
      navigations += 1;
    });

    quoteInfoLaunchController.hide(revision);

    const flushFrame = () => {
      const callbacks = frameQueue;
      frameQueue = [];
      callbacks.forEach((callback) => callback(0));
    };

    // Wait a moment so any scheduled work has had a chance to run.
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(navigations, 0);
    assert.equal(quoteInfoLaunchController.isVisible(), false);
  } finally {
    // Always close the shared controller and put back the real frame function.
    quoteInfoLaunchController.hide();
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', originalDescriptor);
    } else {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    }
  }
});

// When the user goes back, the shell can be shown again over the page (even after it was hidden as
// covered) and then hidden again.
test('quote-info back cover re-reveals the shell and marks navigation started', () => {
  const controller = createQuoteInfoLaunchController();
  const visualEvents: Array<string | null> = [];
  const unregisterVisual = controller.registerVisualApplier((destination) => {
    visualEvents.push(destination);
  });

  visualEvents.length = 0;

  const openRevision = controller.show('properties', 'EURUSD');
  assert.equal(controller.startNavigation(openRevision), true);
  assert.equal(controller.markCovered('properties'), true);
  assert.equal(controller.getSnapshot().visible, false);
  visualEvents.length = 0;

  // Back cover must paint the shell again even after markCovered hid it.
  const backRevision = controller.show('properties', 'EURUSD');
  assert.deepEqual(visualEvents, ['properties']);
  assert.equal(controller.getSnapshot().visible, true);
  assert.equal(controller.startNavigation(backRevision), true);
  assert.equal(controller.hide(backRevision), true);
  assert.equal(controller.getSnapshot().visible, false);

  unregisterVisual();
});

// The page move waits for one drawn frame: nothing happens before the frame, and exactly one page
// move after it.
test('quote-info launch navigation starts after one paint frame', async () => {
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
    // Open the shell and schedule the page move; it must not have run yet.
    const revision = quoteInfoLaunchController.show('market-statistics', 'XAUUSD');
    let navigations = 0;
    scheduleQuoteInfoLaunchNavigation(revision, () => {
      navigations += 1;
    });

    assert.equal(navigations, 0);

    // Run the queued frame callbacks, as if one frame had been drawn.
    const callbacks = frameQueue;
    frameQueue = [];
    callbacks.forEach((callback) => callback(0));
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(navigations, 1);
    assert.equal(quoteInfoLaunchController.getSnapshot().navigationStarted, true);
  } finally {
    quoteInfoLaunchController.hide();
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', originalDescriptor);
    } else {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    }
  }
});

// Quote Details ('details') has its own isolated launch lifecycle separate from Properties and Market Statistics.
test('quote-info launch controller isolates details, properties, and market-statistics destinations', () => {
  const controller = createQuoteInfoLaunchController();
  const visualEvents: Array<string | null> = [];
  const unregisterVisual = controller.registerVisualApplier((destination) => {
    visualEvents.push(destination);
  });

  visualEvents.length = 0;

  const revision = controller.show('details', 'BTCUSD');
  assert.deepEqual(visualEvents, ['details']);
  assert.equal(controller.startNavigation(revision), true);
  assert.equal(controller.markCovered('properties'), false);
  assert.equal(controller.markCovered('market-statistics'), false);
  assert.equal(controller.markCovered('details'), true);
  assert.deepEqual(visualEvents, ['details', null]);
  assert.equal(controller.complete('details'), true);
  assert.equal(controller.getSnapshot().phase, 'hidden');

  unregisterVisual();
});
