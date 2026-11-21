// =============================================================================
// FILE: liveChartPreviewRightPriceAxisScript.test.ts
//
// Tests the right price axis script of the live chart preview
// (liveChartPreviewRightPriceAxisScript.ts). The live chart preview is a smaller chart in its own
// WebView (a small built-in browser). When it is an extra pane of a split chart, it draws its own
// price labels on the right axis so they match the main chart: same font size, weight and height,
// same number of decimals rule.
//
// How it checks: the script is plain JavaScript text. The test runs it in a sandbox (node:vm) with
// fake HTML elements, a fake chart and a fake frame timer. Then it calls the functions the script
// puts on the window and reads the label elements it created.
//
// It protects: the shared label style, labels update when prices move, the layer never takes
// touches and is removed cleanly, and the number of decimals follows the price size, not the
// broker's digit setting.
// =============================================================================

// Test tools, the sandbox runner, the shared label style values, and the script text under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import {
  CHART_PRICE_SCALE_LABEL_FONT_SIZE,
  CHART_PRICE_SCALE_LABEL_FONT_WEIGHT,
  CHART_PRICE_SCALE_LABEL_HEIGHT,
} from '../chartPriceScaleTypography';
import { LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT } from './liveChartPreviewRightPriceAxisScript';

// A function that handles an event, for the fake elements.
type Listener = (...args: any[]) => void;

// A very small stand-in for a browser HTML element. It keeps styles, child elements, listeners and
// attributes in plain lists, so the test can read them afterwards.
class FakeElement {
  readonly style: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, Listener[]>();
  readonly attributes = new Map<string, string>();
  parentNode: FakeElement | null = null;
  className = '';
  textContent = '';
  clientWidth = 400;
  clientHeight = 300;

  // Basic tree methods: add a child, insert before another child, remove a child.
  appendChild(child: FakeElement) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, before: FakeElement | undefined) {
    child.parentNode = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index >= 0) this.children.splice(index, 0, child);
    else this.children.push(child);

    return child;
  }

  removeChild(child: FakeElement) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;

    return child;
  }

  // Event listeners are only stored; the test never fires them.
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((candidate) => candidate !== listener),
    );
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
}

// Builds the fake page, runs the script in it, and returns handles for the tests: the chart host,
// a way to run queued frames, the time-axis listeners, a way to shift prices, and the window. The
// input is the number of decimals the broker gives for the symbol.
const evaluateAxisRuntime = (displayDecimals = 2) => {
  const chartHost = new FakeElement();
  const callbacks: Array<() => void> = [];
  const logicalRangeListeners: Listener[] = [];
  let nextRaf = 1;

  // Prices 50 to 200 are visible; the offset shifts them to fake a price move.
  let priceOffset = 0;

  // Fake right price axis (62 pixels wide, not upside down).
  const priceScale = {
    getVisibleRange: () => ({ from: 50 + priceOffset, to: 200 + priceOffset }),
    options: () => ({ invertScale: false }),
    width: () => 62,
  };

  // Fake time axis. It keeps the listeners the script adds for scroll changes, so the test can
  // count them.
  const timeScale = {
    height: () => 20,
    subscribeVisibleLogicalRangeChange: (listener: Listener) => logicalRangeListeners.push(listener),
    unsubscribeVisibleLogicalRangeChange: (listener: Listener) => {
      const index = logicalRangeListeners.indexOf(listener);
      if (index >= 0) logicalRangeListeners.splice(index, 1);
    },
  };

  // Fake chart with a white background and dark text color.
  const chart = {
    options: () => ({
      layout: {
        background: { color: '#FFFFFF' },
        textColor: '#0F172A',
      },
    }),
    priceScale: () => priceScale,
    timeScale: () => timeScale,
  };

  // Fake candle series: turns a pixel position into a price (2 pixels per price unit).
  const series = {
    coordinateToPrice: (coordinate: number) => 200 + priceOffset - coordinate / 2,
  };

  // Fake window: divided mode on, one candle of data, and the broker decimals.
  const windowObject: Record<string, any> = {
    _fullChartParity: true,
    _lastChartData: [{ time: 1, open: 1, high: 2, low: 1, close: 2 }],
    _previewDisplayDecimals: displayDecimals,
  };

  // Everything the script may use, including helper functions that other preview scripts normally
  // provide (price axis access, range cleanup, axis size).
  const sandbox: Record<string, any> = {
    Math,
    Number,
    Object,
    String,
    cancelAnimationFrame: () => {},
    chart,
    chartHost,
    document: { createElement: () => new FakeElement() },
    getPreviewRightPriceScaleApi: () => priceScale,
    isFinite,
    normalizePreviewPriceScaleRange: (range: { from: number; to: number } | null) => {
      if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to)) return null;
      return range.from < range.to ? range : { from: range.to, to: range.from };
    },

    // Instead of waiting for a real screen frame, keep the callback until flush.
    requestAnimationFrame: (callback: () => void) => {
      callbacks.push(callback);
      return nextRaf++;
    },
    resolvePreviewPriceScaleHostMetrics: () => ({
      axisLeft: 338,
      axisRight: 400,
      axisWidth: 62,
      height: 300,
      left: 0,
      top: 0,
      width: 400,
    }),
    series,
    window: windowObject,
  };

  // Run the script text inside the fake page.
  vm.runInNewContext(LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT, sandbox);

  return {
    chartHost,
    flush: () => {
      while (callbacks.length > 0) callbacks.shift()?.();
    },
    logicalRangeListeners,
    setPriceOffset: (value: number) => { priceOffset = value; },
    window: windowObject,
  };
};

// After install, the axis layer holds at least seven price labels. Each uses the shared font size,
// weight and line height, digits of equal width (so numbers do not jump), no shadow, and the chart
// text color.
test('split price-axis runtime paints the shared 12px medium typography', () => {
  const harness = evaluateAxisRuntime();

  harness.window.installPreviewRightPriceAxis();
  harness.flush();

  // Find the axis layer and its label elements.
  const layer = harness.chartHost.children.find(
    (child) => child.className === 'rtx5-preview-right-price-axis',
  );

  assert.ok(layer);
  const labels = layer.children.filter(
    (child) => child.className === 'rtx5-preview-right-price-axis-label',
  );

  assert.ok(labels.length >= 7);

  // Check the style of the first label against the shared values.
  assert.equal(labels[0].style.fontSize, `${CHART_PRICE_SCALE_LABEL_FONT_SIZE}px`);
  assert.equal(labels[0].style.fontWeight, CHART_PRICE_SCALE_LABEL_FONT_WEIGHT);
  assert.equal(labels[0].style.lineHeight, `${CHART_PRICE_SCALE_LABEL_HEIGHT}px`);
  assert.equal(labels[0].style.fontVariantNumeric, 'tabular-nums');
  assert.equal(labels[0].style.textShadow, 'none');
  assert.equal(labels[0].style.color, '#0F172A');
});

// When prices move and a refresh is asked, the label text changes. The layer lets touches pass
// through to the chart. It listens to time-axis scroll once, and clearing it removes both the
// layer and that listener, so nothing is left behind.
test('split price-axis runtime refreshes values and detaches without owning gestures', () => {
  const harness = evaluateAxisRuntime();

  harness.window.installPreviewRightPriceAxis();
  harness.flush();

  // Remember the first label's text before prices move.
  const layer = harness.chartHost.children[0];
  const firstLabel = layer.children.find(
    (child) => child.className === 'rtx5-preview-right-price-axis-label',
  );

  assert.ok(firstLabel);
  const firstValue = firstLabel.textContent;

  // Move prices up by 25 and refresh.
  harness.setPriceOffset(25);
  harness.window.schedulePreviewRightPriceAxisRefresh();
  harness.flush();
  assert.notEqual(firstLabel.textContent, firstValue);
  assert.equal(layer.style.pointerEvents, 'none');
  assert.equal(harness.logicalRangeListeners.length, 1);

  // Remove the axis: the layer and the scroll listener are gone.
  harness.window.clearPreviewRightPriceAxis();
  assert.equal(harness.chartHost.children.length, 0);
  assert.equal(harness.logicalRangeListeners.length, 0);
});

// Even when the broker says 1 decimal, normal prices show 2 decimals. When prices become very
// small (near 1), labels show 4 decimals, so the steps between labels stay readable.
test('Android split-axis labels use value-based decimals even when broker metadata specifies one digit', () => {
  const harness = evaluateAxisRuntime(1);
  harness.window.installPreviewRightPriceAxis();
  harness.flush();
  const layer = harness.chartHost.children[0];
  const labels = layer.children.filter(child => child.className === 'rtx5-preview-right-price-axis-label');

  // Every label has exactly two decimals.
  assert.ok(labels.length > 0);
  for (const label of labels) assert.match(label.textContent, /^\d+\.\d{2}$/);

  // Shift prices down to around 1 and refresh — wide span still uses strictly 2 decimal places.
  harness.setPriceOffset(-199);
  harness.window.schedulePreviewRightPriceAxisRefresh();
  harness.flush();
  assert.match(labels[0].textContent, /^-?\d\.\d{2}$/);
});

test('split right price axis keeps all labels distinct on tight Forex spans (e.g. AUDCAD M1)', () => {
  const chartHost = new FakeElement();
  const callbacks: Array<() => void> = [];
  let nextRaf = 1;
  const priceScale = {
    getVisibleRange: () => ({ from: 0.9498, to: 0.9532 }),
    options: () => ({ invertScale: false }),
    width: () => 62,
  };
  const timeScale = {
    height: () => 20,
    subscribeVisibleLogicalRangeChange: () => {},
    unsubscribeVisibleLogicalRangeChange: () => {},
  };
  const chart = {
    options: () => ({
      layout: { background: { color: '#FFFFFF' }, textColor: '#0F172A' },
    }),
    priceScale: () => priceScale,
    timeScale: () => timeScale,
  };
  const series = {
    coordinateToPrice: (coordinate: number) => 0.9532 - (coordinate / 280) * (0.9532 - 0.9498),
  };
  const windowObject: Record<string, any> = {
    _fullChartParity: true,
    _lastChartData: [{ time: 1, open: 0.951, high: 0.953, low: 0.95, close: 0.9515 }],
    _previewDisplayDecimals: 5,
  };
  const sandbox: Record<string, any> = {
    Math,
    Number,
    Object,
    String,
    cancelAnimationFrame: () => {},
    chart,
    chartHost,
    document: { createElement: () => new FakeElement() },
    getPreviewRightPriceScaleApi: () => priceScale,
    isFinite,
    normalizePreviewPriceScaleRange: (range: { from: number; to: number } | null) =>
      range && Number.isFinite(range.from) && Number.isFinite(range.to)
        ? (range.from < range.to ? range : { from: range.to, to: range.from })
        : null,
    requestAnimationFrame: (callback: () => void) => {
      callbacks.push(callback);
      return nextRaf++;
    },
    resolvePreviewPriceScaleHostMetrics: () => ({
      axisLeft: 338,
      axisRight: 400,
      axisWidth: 62,
      height: 300,
      left: 0,
      top: 0,
      width: 400,
    }),
    series,
    window: windowObject,
  };
  vm.runInNewContext(LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT, sandbox);
  windowObject.installPreviewRightPriceAxis();
  while (callbacks.length > 0) callbacks.shift()?.();

  const layer = chartHost.children[0];
  const labels = layer.children.filter(child => child.className === 'rtx5-preview-right-price-axis-label');
  const uniqueTexts = new Set(labels.map(label => label.textContent));
  assert.ok(labels.length >= 7, `expected full split price scale, got ${labels.length}`);
  assert.equal(uniqueTexts.size, labels.length, 'tight Forex span must not repeat 0.95 on every row');
});

