// =============================================================================
// FILE: mt5PriceScaleGesture.test.ts
//
// Tests the price scale drag on the right side of the chart, made to feel like MT5 (MetaTrader 5).
// Dragging up on the price scale zooms in (fewer prices visible), dragging down zooms out. The
// price under the finger stays in place while zooming. There is a smallest zoom (a few price
// steps) and a largest zoom (16 times the starting range).
//
// The same math exists twice: once in TypeScript for the app, and once as a script text that runs
// inside the chart WebView (a small built-in browser). Both must give the same answers.
//
// How it checks: it runs the real range function with a base input and small changes, and checks
// the new visible range (from, to, span = to minus from). The last test also runs the WebView
// script version and compares both results.
// =============================================================================

// Test tools, the scale limits, the WebView script text, the input type and the range function.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MT5_PRICE_SCALE_BOUND_OCTAVES,
  MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
  MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
  MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
  MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS,
  type Mt5PriceScaleDragInput,
  resolveMt5PriceScaleDragRange,
} from './mt5PriceScaleGesture';

// Turn the WebView script text into a real function, so the test can call the WebView version too.
const resolveWebViewRange = new Function(
  `${MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS}; return resolveMt5PriceScaleDragRange;`,
)() as typeof resolveMt5PriceScaleDragRange;

// A base drag: the finger is one third down the plot, it has not moved yet, the plot is 1000
// pixels high, the smallest price step is 0.01, and the visible range is 3900 to 4100 (span 200).
const BASE_INPUT: Mt5PriceScaleDragInput = {
  anchorRatio: 0.33,
  boundOctaves: MT5_PRICE_SCALE_BOUND_OCTAVES,
  deltaY: 0,
  maxDragOctaves: MT5_PRICE_SCALE_MAX_DRAG_OCTAVES,
  minMove: 0.01,
  minVisibleTickIntervals: MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
  octavesPerPlot: MT5_PRICE_SCALE_OCTAVES_PER_PLOT,
  plotHeight: 1000,
  referenceSpan: 200,
  startFrom: 3900,
  startTo: 4100,
};

// Runs the range function with the base input plus the given changes.
const resolveRange = (overrides: Partial<Mt5PriceScaleDragInput> = {}) =>
  resolveMt5PriceScaleDragRange({ ...BASE_INPUT, ...overrides });

// Rule: dragging up (negative movement) shows a smaller price range (zoom in).
test('upward right-axis drag shrinks the visible price span', () => {
  const range = resolveRange({ deltaY: -100 });

  assert.ok(range);
  assert.ok(range.span < 200);
});

// Rule: dragging down shows a larger price range (zoom out).
test('downward right-axis drag enlarges the visible price span', () => {
  const range = resolveRange({ deltaY: 100 });

  assert.ok(range);
  assert.ok(range.span > 200);
});

// Rule: a drag of one quarter of the plot height halves (up) or doubles (down) the range.
test('quarter-pane drag halves or doubles the visible span', () => {
  assert.equal(resolveRange({ deltaY: -250 })?.span, 100);
  assert.equal(resolveRange({ deltaY: 250 })?.span, 400);
});

// Rule: after zooming, the price at the finger's place is the same price as before.
test('right-axis scaling preserves the price under the initial finger', () => {
  const anchorRatio = 0.327;
  const range = resolveRange({
    anchorRatio,
    deltaY: -300,
    referenceSpan: 151.05,
    startFrom: 4238.9,
    startTo: 4389.95,
  });

  assert.ok(range);
  const anchoredPriceAfterScale = range.to - anchorRatio * range.span;
  assert.ok(Math.abs(anchoredPriceAfterScale - range.anchorPrice) < 1e-9);
});

// Rule: the finger price stays fixed even when the finger is below the plot, in the margin area.
test('focal scaling preserves a finger price inside a chart scale margin', () => {
  const anchorRatio = 1.24;
  const range = resolveRange({ anchorRatio, deltaY: -250 });

  assert.ok(range);
  assert.equal(range.anchorPrice, 3852);
  assert.equal(range.to - anchorRatio * range.span, range.anchorPrice);
});

// Rule: when the finger is a quarter down, zooming in keeps that price and moves the range around
// it (exact expected numbers).
test('off-center focal scaling shifts the range center around the finger price', () => {
  const range = resolveRange({ anchorRatio: 0.25, deltaY: -250 });

  assert.deepEqual(range, {
    anchorPrice: 4050,
    from: 3975,
    span: 100,
    to: 4075,
  });
});

// Rule: a huge drag up stops at the smallest allowed range, and a huge drag down stops at 16 times
// the starting range. Zoom cannot run away.
test('repeated right-axis gestures keep the zoom-out reference envelope', () => {
  const referenceSpan = 10;
  const maxSpan = referenceSpan * 16;
  const zoomedIn = resolveRange({
    deltaY: -10_000,
    referenceSpan,
    startFrom: 100,
    startTo: 110,
  });

  const zoomedOut = resolveRange({
    deltaY: 10_000,
    referenceSpan,
    startFrom: 100,
    startTo: 110,
  });

  assert.equal(
    zoomedIn?.span,
    BASE_INPUT.minMove * MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS,
  );

  assert.equal(zoomedOut?.span, maxSpan);
});

// Rule: the zoom depends on movement as a share of the plot height, not on pixels. The same share
// gives the same result in a short pane and a tall pane.
test('right-axis scaling is identical for equal pane-relative movement', () => {
  const shortPane = resolveRange({ deltaY: 125, plotHeight: 500 });
  const tallPane = resolveRange({ deltaY: 250, plotHeight: 1000 });

  assert.equal(shortPane?.span, tallPane?.span);
  assert.equal(shortPane?.from, tallPane?.from);
  assert.equal(shortPane?.to, tallPane?.to);
});

// Rule: gold (step 0.01) and EURUSD (step 0.00001) zoom the same way while above the smallest
// range.
test('normalized scaling is symbol-independent above the minimum tick floor', () => {
  const gold = resolveRange({ deltaY: -125, minMove: 0.01 });
  const eurusd = resolveRange({ deltaY: -125, minMove: 0.00001 });

  assert.deepEqual(gold, eurusd);
});

// Rule: even when starting from a very small range, the smallest range shows at least the minimum
// number of price steps.
test('maximum zoom keeps at least six minimum-price intervals visible', () => {
  const minMove = 0.01;
  const range = resolveRange({
    deltaY: -10_000,
    minMove,
    referenceSpan: 0.001,
    startFrom: 100,
    startTo: 100.001,
  });

  assert.ok(range);
  assert.equal(range.span, minMove * MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS);
});

// Rule: for a normal gold range, full zoom in reaches the smallest range of price steps.
test('maximum zoom reaches one displayed price unit for a normal XAUUSD range', () => {
  const range = resolveRange({
    deltaY: -10_000,
    minMove: 0.01,
    referenceSpan: 10,
    startFrom: 4338,
    startTo: 4348,
  });

  assert.equal(range?.span, 0.01 * MT5_PRICE_SCALE_MIN_VISIBLE_TICK_INTERVALS);
});

// Rule: for symbols with 0 to 8 decimals, full zoom in reaches the given smallest range, so the
// price labels on the scale are exactly one price step apart.
test('projected maximum zoom yields one displayed unit for every symbol precision', () => {
  // Number of decimals per symbol, and how much the label spacing is stretched on screen.
  const cases = [
    { decimals: 0, projection: 1 },
    { decimals: 1, projection: 0.97 },
    { decimals: 2, projection: 1.47 },
    { decimals: 3, projection: 1 },
    { decimals: 5, projection: 1.47 },
    { decimals: 8, projection: 0.97 },
  ];

  const labelIntervals = 9;

  // Work out the smallest range for each case, zoom fully in from 100 times that range, and check
  // the range and the label step.
  for (const { decimals, projection } of cases) {
    const minMove = Math.pow(10, -decimals);
    const minimumSpan = (labelIntervals * minMove) / projection;
    const startSpan = minimumSpan * 100;
    const range = resolveRange({
      deltaY: -10_000,
      minMove,
      minimumSpan,
      referenceSpan: startSpan,
      startFrom: 0,
      startTo: startSpan,
    });

    assert.ok(range);
    assert.ok(Math.abs(range.span - minimumSpan) <= Math.max(1e-12, minimumSpan * 1e-12));
    const renderedAdjacentStep = (range.span * projection) / labelIntervals;
    assert.ok(Math.abs(renderedAdjacentStep - minMove) <= Math.max(1e-12, minMove * 1e-12));
  }
});

// Rule: with no movement, the range stays exactly as it was.
test('zero movement preserves the exact starting range', () => {
  const range = resolveRange();

  assert.equal(range?.from, BASE_INPUT.startFrom);
  assert.equal(range?.to, BASE_INPUT.startTo);
});

// Rule: a plot with no height or a range with no size gives no result.
test('invalid plot geometry is rejected', () => {
  assert.equal(resolveRange({ plotHeight: 0 }), null);
  assert.equal(resolveRange({ startFrom: 10, startTo: 10 }), null);
});

// Rule: the WebView script version and the app version give the same result for many sample drags,
// so the chart and the app always agree on the range.
test('explicit WebView resolver stays byte-for-byte behaviorally aligned', () => {
  const cases: Array<Partial<Mt5PriceScaleDragInput>> = [
    {},
    { deltaY: -250 },
    { deltaY: 250 },
    { anchorRatio: 1.24, deltaY: -250 },
    { deltaY: -10_000, minMove: 0.01, referenceSpan: 0.001 },
    { deltaY: -10_000, minMove: 0.01, referenceSpan: 10 },
    { deltaY: -10_000, minMove: 0.00001, referenceSpan: 0.01 },
    { deltaY: -10_000, minMove: 0.01, minimumSpan: 0.09 / 1.47 },
  ];

  for (const overrides of cases) {
    const input = { ...BASE_INPUT, ...overrides };
    assert.deepEqual(resolveWebViewRange(input), resolveMt5PriceScaleDragRange(input));
  }
});
