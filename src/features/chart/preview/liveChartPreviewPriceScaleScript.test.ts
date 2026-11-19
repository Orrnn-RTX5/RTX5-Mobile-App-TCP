// =============================================================================
// FILE: liveChartPreviewPriceScaleScript.test.ts
//
// Tests the price-scale touch gestures of the live chart preview
// (liveChartPreviewPriceScaleScript.ts). The live chart preview is a smaller chart in its own
// WebView (a small built-in browser), used for example as an extra pane of a split chart. The
// chart is drawn with the Lightweight Charts library. This script makes the preview's vertical
// gestures work like the main chart and like MT5 (MetaTrader 5, the trading platform the app
// copies):
// - drag up/down on the right price axis to zoom prices in or out around the finger,
// - drag the chart body to move prices (and time) together,
// - double tap the price axis to go back to automatic price fitting (auto-scale),
// - a "lock vertical scrolling" setting that blocks all of this.
//
// How it checks: the script is plain JavaScript text. The test runs it in a sandbox (node:vm) with
// a fake chart, fake price/time scales and a fake chart host that can receive pointer (touch)
// events. It sends fake touches and reads back the ranges the script set. A few checks read the
// script text and search for exact code.
// =============================================================================

// Test tools, the sandbox runner, the shared MT5 price-scale numbers (the reference values), and
// the script text under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH } from '../ChartScreen.constants';
import {
  MT5_PRICE_SCALE_BOUND_OCTAVES,
  MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
  MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
  MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
} from '../mt5PriceScaleGesture';
import { LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT } from './liveChartPreviewPriceScaleScript';

// A function that handles one event, for the fake event target.
type Listener = (event: Record<string, any>) => void;

// A stand-in for the chart host element (and the window). It stores listeners so the test can fire
// events with dispatch, reports a 400 by 300 size, and records which touches were "captured" (kept
// by this element) and released.
class FakeEventTarget {
  readonly listeners = new Map<string, Listener[]>();
  readonly capturedPointers: number[] = [];
  readonly releasedPointers: number[] = [];
  clientHeight = 300;
  clientWidth = 400;

  addEventListener(type: string, listener: Listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((candidate) => candidate !== listener),
    );
  }

  // Calls every stored listener for this event type, like the browser would.
  dispatch(type: string, event: Record<string, any>) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  setPointerCapture(pointerId: number) {
    this.capturedPointers.push(pointerId);
  }

  releasePointerCapture(pointerId: number) {
    this.releasedPointers.push(pointerId);
  }
}

// Makes a fake touch event at a point. The pointer id tells two fingers apart.
const makePointerEvent = (x: number, y: number, pointerId = 1) => ({
  cancelable: true,
  clientX: x,
  clientY: y,
  pointerId,
  preventDefault() {},
  stopPropagation() {},
});

// Builds the fake chart, runs the script inside the sandbox, and returns handles the tests use:
// lists of calls the script made, the current price range and time range, and the fake window.
const evaluatePriceScaleRuntime = () => {
  const chartHost = new FakeEventTarget();

  // Lists that record each call the script makes, so tests can check them later.
  const chartOptions: Array<Record<string, any>> = [];
  const priceScaleOptions: Array<Record<string, any>> = [];
  const autoScaleCalls: boolean[] = [];
  const visibleRangeCalls: Array<{ from: number; to: number }> = [];
  const logicalRangeCalls: Array<{ from: number; to: number }> = [];

  // Start state: prices 100 to 200 are visible, and candles 20 to 88 (by position) are visible.
  let visibleRange = { from: 100, to: 200 };
  let logicalRange = { from: 20, to: 88 };
  let badgeRefreshes = 0;

  // Fake right price axis: it stores the range the script sets and is 64 pixels wide.
  const priceScale = {
    applyOptions: (options: Record<string, any>) => priceScaleOptions.push(options),
    getVisibleRange: () => ({ ...visibleRange }),
    setAutoScale: (enabled: boolean) => autoScaleCalls.push(enabled),
    setVisibleRange: (range: { from: number; to: number }) => {
      visibleRange = { ...range };
      visibleRangeCalls.push({ ...range });
    },
    width: () => 64,
  };

  // Fake time axis: it stores the visible candle range the script sets.
  const timeScale = {
    getVisibleLogicalRange: () => ({ ...logicalRange }),
    setVisibleLogicalRange: (range: { from: number; to: number }) => {
      logicalRange = { ...range };
      logicalRangeCalls.push({ ...range });
    },
  };

  // Fake chart: it records option changes and only allows the right price axis.
  const chart = {
    applyOptions: (options: Record<string, any>) => chartOptions.push(options),
    priceScale: (id: string) => {
      assert.equal(id, 'right');
      return priceScale;
    },
    timeScale: () => timeScale,
  };

  // Fake candle series: turns a vertical pixel position into a price (top = 200, 3 pixels per
  // price unit).
  const series = {
    coordinateToPrice: (coordinate: number) => 200 - coordinate / 3,
  };

  // Fake window that also says touch events are supported and prices have 2 decimals.
  const windowTarget = new FakeEventTarget() as FakeEventTarget & {
    PointerEvent: Function;
    _previewDisplayDecimals: number;
    [key: string]: any;
  };

  windowTarget.PointerEvent = function PointerEvent() {};
  windowTarget._previewDisplayDecimals = 2;

  // Everything the script may use. Redrawing the live price badge is only counted.
  const sandbox: Record<string, any> = {
    Date,
    Math,
    Number,
    Object,
    String,
    cancelAnimationFrame: () => {},
    chart,
    chartHost,
    console,
    isFinite,
    renderPreviewLivePriceBadge: () => {
      badgeRefreshes += 1;
    },
    requestAnimationFrame: () => 1,
    series,
    window: windowTarget,
  };

  // Run the script text inside the fake page.
  vm.runInNewContext(LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT, sandbox);

  return {
    autoScaleCalls,
    badgeRefreshes: () => badgeRefreshes,
    chartHost,
    chartOptions,
    logicalRange: () => ({ ...logicalRange }),
    logicalRangeCalls,

    // Changes the price range directly, as if the chart library changed it (for example during a
    // pinch).
    overwriteVisibleRange: (range: { from: number; to: number }) => {
      visibleRange = { ...range };
    },
    priceScaleOptions,
    runtime: sandbox,
    visibleRange: () => ({ ...visibleRange }),
    visibleRangeCalls,
    window: windowTarget,
  };
};

// The script must hold the same numbers as the shared MT5 price-scale settings (minimum axis
// width, zoom limits) and the same drag-range function. It must not copy code by turning functions
// into text, because that breaks when the app code is minified.
test('preview runtime embeds the canonical MT5 price-scale constants and resolver', () => {
  assert.match(
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    new RegExp(`PREVIEW_PRICE_SCALE_MINIMUM_WIDTH = ${CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH}`),
  );

  assert.match(
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    new RegExp(`PREVIEW_PRICE_SCALE_OCTAVES_PER_PLOT = ${MT5_PRICE_SCALE_OCTAVES_PER_PLOT}`),
  );

  assert.match(
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    new RegExp(`PREVIEW_PRICE_SCALE_BOUND_OCTAVES = ${MT5_PRICE_SCALE_BOUND_OCTAVES}`),
  );

  assert.match(
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    new RegExp(`PREVIEW_PRICE_SCALE_MAX_DRAG_OCTAVES = ${MT5_PRICE_SCALE_MAX_DRAG_OCTAVES}`),
  );

  assert.match(
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    new RegExp(
      `PREVIEW_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS = ${MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS}`,
    ),
  );

  // The drag-range function is written out in the script, not copied in as text from a live
  // function.
  assert.match(LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT, /function resolveMt5PriceScaleDragRange/);
  assert.doesNotMatch(LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT, /Function#toString|\.toString\(\)/);
});

// After install, the chart library's own vertical drag and price-axis drag are turned off (the
// script does them instead), while horizontal scroll, mouse wheel and pinch zoom still work. The
// price axis keeps its minimum width.
test('install disables competing native vertical transforms but keeps horizontal and pinch gestures', () => {
  const harness = evaluatePriceScaleRuntime();

  assert.equal(harness.window.installPreviewPriceScaleInteractions(), true);
  assert.equal(harness.chartOptions.length, 1);

  // Scroll settings: everything on except vertical touch drag.
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.chartOptions[0].handleScroll)),
    {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },
  );

  // Zoom settings: wheel and pinch on; dragging on the time axis on, dragging on the price axis
  // off.
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.chartOptions[0].handleScale)),
    {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: { time: true, price: false },
    },
  );

  assert.equal(
    harness.chartOptions[0].rightPriceScale.minimumWidth,
    CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
  );
});

// Only touches on the price axis (the right side) count as axis gestures. Dragging up on the axis
// zooms in, and the price under the finger stays in the same place. The touch is captured while
// dragging and released at the end, and the tap that ends the drag does not also count as a chart
// tap.
test('right-axis drag scales around the exact price under the finger', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();

  assert.equal(harness.window.isPreviewRightPriceScaleGesturePoint(380, 150), true);
  assert.equal(harness.window.isPreviewRightPriceScaleGesturePoint(300, 150), false);

  // Finger down on the axis, move up 50 pixels, finger up.
  harness.chartHost.dispatch('pointerdown', makePointerEvent(380, 150));
  harness.chartHost.dispatch('pointermove', makePointerEvent(380, 100));
  harness.chartHost.dispatch('pointerup', makePointerEvent(380, 100));

  // The visible range is now smaller (zoomed in) and its middle is still the price under the
  // finger.
  const range = harness.visibleRange();
  const span = range.to - range.from;
  assert.ok(span < 100, 'upward axis drag must zoom in');
  assert.ok(Math.abs(range.to - span / 2 - 150) < 1e-9, 'finger price must stay anchored');
  assert.deepEqual(harness.chartHost.capturedPointers, [1]);
  assert.deepEqual(harness.chartHost.releasedPointers, [1]);
  assert.equal(harness.window.shouldSuppressPreviewPaneTap(380, 100), true);
});

// Dragging the chart body down by 30 pixels moves the prices by 10 (30 pixels at 3 pixels per
// unit) and keeps the range size. The new range is kept as the user's manual range, and the drag
// end does not count as a tap.
test('body vertical drag shifts price without changing its span and retains the final range', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();

  harness.chartHost.dispatch('pointerdown', makePointerEvent(100, 100));
  harness.chartHost.dispatch('pointermove', makePointerEvent(102, 130));
  harness.chartHost.dispatch('pointerup', makePointerEvent(102, 130));

  // Same range size, moved up by 10.
  const range = harness.visibleRange();
  assert.equal(range.to - range.from, 100);
  assert.equal(range.from, 110);
  assert.equal(range.to, 210);

  // The saved manual range matches what is on screen.
  const snapshot = harness.window.getPreviewManualPriceScaleSnapshot();
  assert.equal(snapshot.from, 110);
  assert.equal(snapshot.to, 210);
  assert.equal(snapshot.referenceSpan, 100);
  assert.equal(harness.window.shouldSuppressPreviewPaneTap(102, 130), true);
});

// A drag that starts sideways and then goes diagonal moves both the prices and the time. Dragging
// right shows older candles, and the number of visible candles stays the same.
test('body 2D diagonal and horizontal-then-vertical drag shifts both price and time scales smoothly', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();

  // Start at (100, 100), move horizontally first to (134, 101), then diagonally to (168, 130)
  harness.chartHost.dispatch('pointerdown', makePointerEvent(100, 100));
  harness.chartHost.dispatch('pointermove', makePointerEvent(134, 101));
  harness.chartHost.dispatch('pointermove', makePointerEvent(168, 130));
  harness.chartHost.dispatch('pointerup', makePointerEvent(168, 130));

  // Prices moved by the vertical part of the drag only.
  const priceRange = harness.visibleRange();
  assert.equal(priceRange.from, 110);
  assert.equal(priceRange.to, 210);

  // Time moved to older candles, and the number of visible candles did not change.
  const logicalRange = harness.logicalRange();
  assert.ok(logicalRange.from < 20, 'dragging right must shift visible logical range earlier');
  assert.equal(logicalRange.to - logicalRange.from, 68);
});

// A saved manual range can be restored and applied again after new data arrives. Turning
// auto-scale on forgets the manual range and tells the chart to fit prices again.
test('manual price range reapplies after data replacement and auto-scale clears ownership', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();

  assert.equal(
    harness.window.restorePreviewManualPriceScale({ from: 75, to: 125, referenceSpan: 80 }),
    true,
  );

  // Forget earlier calls so only the reapply call is checked.
  harness.visibleRangeCalls.length = 0;
  assert.equal(harness.window.reapplyPreviewManualPriceScale(), true);
  assert.deepEqual(harness.visibleRangeCalls, [{ from: 75, to: 125 }]);

  // Turning auto-scale on removes the manual range.
  assert.equal(harness.window.setPreviewChartAutoScaleEnabled(true), true);
  assert.equal(harness.window.getPreviewManualPriceScaleSnapshot(), null);
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.priceScaleOptions.at(-1))),
    { autoScale: true },
  );

  assert.equal(harness.autoScaleCalls.at(-1), true);
});

// Turning auto-scale on or off uses both ways the chart library offers (an option and a direct
// call), so the setting sticks whatever the library version.
test('auto-scale setter applies both price-scale APIs for enabled and disabled states', () => {
  const harness = evaluatePriceScaleRuntime();

  assert.equal(harness.window.setPreviewChartAutoScaleEnabled(false), false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.priceScaleOptions.at(-1))),
    { autoScale: false },
  );

  assert.equal(harness.autoScaleCalls.at(-1), false);

  // And back on again.
  assert.equal(harness.window.setPreviewChartAutoScaleEnabled(true), true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.priceScaleOptions.at(-1))),
    { autoScale: true },
  );

  assert.equal(harness.autoScaleCalls.at(-1), true);
});

// When a second finger touches during an axis drag, the script lets go of the first finger and
// lets the chart's pinch zoom work. The chosen range comes back only after the last finger lifts.
test('second pointer hands control to pinch and restores the retained manual range only after pinch ends', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();

  // First finger drags on the axis; remember the range it made.
  harness.chartHost.dispatch('pointerdown', makePointerEvent(380, 150, 1));
  harness.chartHost.dispatch('pointermove', makePointerEvent(380, 100, 1));
  const retainedRange = harness.visibleRange();

  // Second finger touches the body: the first finger is released.
  harness.chartHost.dispatch('pointerdown', makePointerEvent(100, 100, 2));
  assert.deepEqual(harness.chartHost.releasedPointers, [1]);

  // The pinch changes the range. When the second finger lifts, the pinch range stays.
  harness.overwriteVisibleRange({ from: 0, to: 500 });
  harness.chartHost.dispatch('pointerup', makePointerEvent(100, 100, 2));
  assert.deepEqual(harness.visibleRange(), { from: 0, to: 500 });

  // When the first finger also lifts, the remembered manual range is put back.
  harness.chartHost.dispatch('pointerup', makePointerEvent(380, 100, 1));
  assert.deepEqual(harness.visibleRange(), retainedRange);
  assert.equal(harness.window.shouldSuppressPreviewPaneTap(100, 100), true);
});

// A double tap on the price axis clears the manual range and turns auto-scale on, and those taps
// do not count as chart taps. Taps on the chart body are not handled here: the script must not
// send tap messages, because body taps open the round tap menu (radial menu) through other code.
test('double tap resets only the right axis while body taps remain available to radial routing', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();
  harness.window.restorePreviewManualPriceScale({ from: 90, to: 190, referenceSpan: 100 });

  // Two quick taps at the same point on the price axis.
  const axisTap = makePointerEvent(380, 120);
  harness.chartHost.dispatch('pointerdown', axisTap);
  harness.chartHost.dispatch('pointerup', axisTap);
  harness.chartHost.dispatch('pointerdown', axisTap);
  harness.chartHost.dispatch('pointerup', axisTap);

  // The manual range is gone, auto-scale is on, and the axis tap does not count as a chart tap.
  assert.equal(harness.window.getPreviewManualPriceScaleSnapshot(), null);
  assert.equal(harness.autoScaleCalls.at(-1), true);
  assert.equal(harness.window.shouldSuppressPreviewPaneTap(380, 120), true);
  assert.equal(harness.window.isPreviewRightPriceScaleGesturePoint(100, 120), false);
  assert.doesNotMatch(
    LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT,
    /postMessage|['"]PANE_(?:DOUBLE_)?TAP['"]|emitPaneTap/,
    'price-scale runtime must not take ownership of chart-body radial routing',
  );
});

// With "lock vertical scrolling" on, neither an axis drag nor a body drag changes the price range.
test('vertical lock blocks both body pan and right-axis scaling', () => {
  const harness = evaluatePriceScaleRuntime();
  harness.window.installPreviewPriceScaleInteractions();
  harness.window.setPreviewVerticalScrollingLocked(true);
  harness.visibleRangeCalls.length = 0;

  // Try an axis drag with the first finger, then a body drag with another finger.
  harness.chartHost.dispatch('pointerdown', makePointerEvent(380, 150));
  harness.chartHost.dispatch('pointermove', makePointerEvent(380, 80));
  harness.chartHost.dispatch('pointerup', makePointerEvent(380, 80));
  harness.chartHost.dispatch('pointerdown', makePointerEvent(100, 100, 2));
  harness.chartHost.dispatch('pointermove', makePointerEvent(100, 140, 2));
  harness.chartHost.dispatch('pointerup', makePointerEvent(100, 140, 2));

  assert.equal(harness.visibleRangeCalls.length, 0);
});

// Every function the rest of the preview calls must be put on the window by name, so other scripts
// and the app can find it.
test('integration APIs are explicitly published on the preview window', () => {
  const harness = evaluatePriceScaleRuntime();

  // The names of the functions the script must make public.
  const apiNames = [
    'applyPreviewPriceScaleInteractionOptions',
    'detachPreviewPriceScaleInteractions',
    'getPreviewManualPriceScaleSnapshot',
    'installPreviewPriceScaleInteractions',
    'isPreviewRightPriceScaleGesturePoint',
    'notifyPreviewPriceScaleResized',
    'reapplyPreviewManualPriceScale',
    'resetPreviewPriceScale',
    'restorePreviewManualPriceScale',
    'setPreviewChartAutoScaleEnabled',
    'setPreviewVerticalScrollingLocked',
    'shouldSuppressPreviewPaneTap',
  ];

  for (const apiName of apiNames) {
    assert.equal(typeof harness.window[apiName], 'function', apiName);
  }
});
