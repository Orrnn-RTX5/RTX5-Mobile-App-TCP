// =============================================================================
// FILE: liveChartPreviewAxisDividerScript.test.ts
//
// Tests the axis divider script of the live chart preview (liveChartPreviewAxisDividerScript.ts).
// The live chart preview is a smaller chart in its own WebView (a small built-in browser). When
// the main chart is split into several chart windows, each extra pane uses this preview in "full
// chart parity" mode, which means it must look like the main chart. The script draws three thin
// lines around the price area: top, right (next to the price axis) and bottom (above the time
// axis). There is no left line.
//
// How it checks: the script is plain JavaScript text. The test runs that text in a sandbox
// (node:vm) with a fake page: fake HTML elements, a fake chart object and fake size helpers. Then
// it calls the functions the script puts on the window and inspects the fake elements it created
// (their sizes, positions and colors).
//
// It protects: only three lines are drawn and in the right place, they follow theme and size
// changes, they are removed cleanly, and they are never drawn outside full chart parity mode.
// =============================================================================

// Test tools, the sandbox runner, and the script text under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT } from './liveChartPreviewAxisDividerScript';

// A function that handles an event, for the fake elements.
type Listener = (...args: any[]) => void;

// A very small stand-in for a browser HTML element. It keeps style values, child elements, event
// listeners and attributes in plain lists, so the test can read them afterwards. The default size
// is 400 by 300 pixels.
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

  // Basic tree methods: first child, add a child, insert before another child, remove a child.
  get firstChild() {
    return this.children[0];
  }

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

// Sizes of the chart drawing area: where the price axis starts and how wide it is, the chart
// width, and the top and height of the price area.
type PlotMetrics = {
  axisLeft: number;
  axisWidth: number;
  chartWidth: number;
  plotTop: number;
  plotHeight: number;
};

// Divider colors for the light and dark themes.
const LIGHT_AXIS_DIVIDER = '#CBD5E1';
const DARK_AXIS_DIVIDER = 'rgba(148,163,184,0.38)';

// Builds the fake page, runs the script inside it, and returns handles the tests use:
// the chart host element, a way to run queued animation frames, a way to change sizes, and the
// fake window.
const evaluateDividerRuntime = () => {
  const chartHost = new FakeElement();
  const callbacks: Array<() => void> = [];

  // Fake screen-frame timer. Callbacks wait in a list until the test runs them with flush.
  let nextRaf = 1;

  // Starting sizes: a 400 pixel wide chart, the price axis starts at 338 and is 62 wide, the price
  // area is 280 high, and the time axis below it is 20 high.
  let timeAxisHeight = 20;
  let metrics: PlotMetrics = {
    axisLeft: 338,
    axisWidth: 62,
    chartWidth: 400,
    plotTop: 0,
    plotHeight: 280,
  };

  // Fake chart object: only the time axis height is needed by the script.
  const timeScale = {
    height: () => timeAxisHeight,
  };

  const chart = {
    timeScale: () => timeScale,
  };

  // Fake window: full chart parity mode is on and the light theme divider color is set.
  const windowObject: Record<string, any> = {
    _fullChartParity: true,
    _customColors: { axisDivider: LIGHT_AXIS_DIVIDER },
  };

  // Everything the script may use: basic JavaScript tools, the fake chart, the fake document, the
  // frame timer, and two size helpers that other preview scripts normally provide.
  const sandbox: Record<string, any> = {
    Math,
    Number,
    Object,
    String,
    cancelAnimationFrame: () => {},
    chart,
    chartHost,
    document: {
      createElement: () => new FakeElement(),
      createElementNS: () => new FakeElement(),
    },
    isFinite,

    // Instead of waiting for a real screen frame, keep the callback in the list until flush.
    requestAnimationFrame: (callback: () => void) => {
      callbacks.push(callback);
      return nextRaf++;
    },

    // Size helpers that report the current fake sizes.
    resolvePreviewPriceScaleHostMetrics: () => ({
      axisLeft: metrics.axisLeft,
      axisRight: metrics.chartWidth,
      axisWidth: metrics.axisWidth,
      height: metrics.plotTop + metrics.plotHeight + timeAxisHeight,
      left: 0,
      top: 0,
      width: metrics.chartWidth,
    }),
    resolvePreviewRightPriceAxisPlotMetrics: () => ({ ...metrics }),
    window: windowObject,
  };

  // Run the script text inside the fake page.
  vm.runInNewContext(LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT, sandbox);

  return {
    chartHost,

    // Run every queued frame callback, like the browser would on the next frames.
    flush: () => {
      while (callbacks.length > 0) callbacks.shift()?.();
    },

    // Change the chart sizes, as if the pane was resized.
    setMetrics: (nextMetrics: PlotMetrics, nextTimeAxisHeight = 20) => {
      metrics = nextMetrics;
      timeAxisHeight = nextTimeAxisHeight;
      chartHost.clientWidth = nextMetrics.chartWidth;
      chartHost.clientHeight = nextMetrics.plotTop + nextMetrics.plotHeight + nextTimeAxisHeight;
    },
    window: windowObject,
  };
};

// Finds the layer element that holds the divider lines.
const findDividerLayer = (chartHost: FakeElement) =>
  chartHost.children.find((child) => child.className === 'rtx5-preview-axis-dividers');

// Finds one divider line (top, right or bottom) inside that layer.
const findDivider = (layer: FakeElement, edge: 'top' | 'right' | 'bottom') =>
  layer.children.find(
    (child) => child.className === `rtx5-preview-axis-divider-${edge}`,
  );

// Reads the line color from either style field.
const readDividerColor = (element: FakeElement) =>
  element.style.backgroundColor ?? element.style.background;

// After install, exactly three lines exist (no left one), and the layer ignores touches so it
// never blocks chart gestures. Each line has the right position and size, and the light color.
test('split divider runtime paints only the top, right, and bottom chart boundaries', () => {
  const harness = evaluateDividerRuntime();

  harness.window.installPreviewAxisDividers();
  harness.flush();

  // The layer exists, lets touches pass through, and holds exactly three lines.
  const layer = findDividerLayer(harness.chartHost);
  assert.ok(layer);
  assert.equal(layer.style.pointerEvents, 'none');
  assert.equal(layer.children.length, 3);

  // Each of the three lines exists, and there is no left line.
  const top = findDivider(layer, 'top');
  const right = findDivider(layer, 'right');
  const bottom = findDivider(layer, 'bottom');
  assert.ok(top);
  assert.ok(right);
  assert.ok(bottom);
  assert.equal(
    layer.children.some((child) => child.className === 'rtx5-preview-axis-divider-left'),
    false,
  );

  // Top line: across the price area, just under the top edge. Right line: down the left edge of
  // the price axis. Bottom line: across the bottom of the price area, above the time axis.
  assert.deepEqual(
    { left: top.style.left, top: top.style.top, width: top.style.width, height: top.style.height },
    { left: '0px', top: '1px', width: '338px', height: '1px' },
  );

  assert.deepEqual(
    {
      left: right.style.left,
      top: right.style.top,
      width: right.style.width,
      height: right.style.height,
    },
    { left: '338px', top: '1px', width: '1px', height: '278px' },
  );

  assert.deepEqual(
    {
      left: bottom.style.left,
      top: bottom.style.top,
      width: bottom.style.width,
      height: bottom.style.height,
    },
    { left: '0px', top: '279px', width: '338px', height: '1px' },
  );

  // All three lines use the light theme color.
  assert.equal(readDividerColor(top), LIGHT_AXIS_DIVIDER);
  assert.equal(readDividerColor(right), LIGHT_AXIS_DIVIDER);
  assert.equal(readDividerColor(bottom), LIGHT_AXIS_DIVIDER);
});

// When the theme changes to dark and the pane gets smaller, a refresh moves the same three lines
// to the new sizes and paints them in the dark color.
test('split dividers refresh theme color and recompute resized plot geometry', () => {
  const harness = evaluateDividerRuntime();

  harness.window.installPreviewAxisDividers();
  harness.flush();
  const layer = findDividerLayer(harness.chartHost);
  assert.ok(layer);

  // Switch to the dark theme color and a smaller pane, then ask for a refresh.
  harness.window._customColors.axisDivider = DARK_AXIS_DIVIDER;
  harness.setMetrics({
    axisLeft: 310,
    axisWidth: 50,
    chartWidth: 360,
    plotTop: 0,
    plotHeight: 240,
  });

  harness.window.schedulePreviewAxisDividersRefresh();
  harness.flush();

  // Look up the same three lines again in the same layer.
  const top = findDivider(layer, 'top');
  const right = findDivider(layer, 'right');
  const bottom = findDivider(layer, 'bottom');
  assert.ok(top);
  assert.ok(right);
  assert.ok(bottom);

  // New positions: the price axis now starts at 310 and the price area is 240 high.
  assert.deepEqual(
    { left: top.style.left, top: top.style.top, width: top.style.width, height: top.style.height },
    { left: '0px', top: '1px', width: '310px', height: '1px' },
  );

  assert.deepEqual(
    {
      left: right.style.left,
      top: right.style.top,
      width: right.style.width,
      height: right.style.height,
    },
    { left: '310px', top: '1px', width: '1px', height: '238px' },
  );

  assert.deepEqual(
    {
      left: bottom.style.left,
      top: bottom.style.top,
      width: bottom.style.width,
      height: bottom.style.height,
    },
    { left: '0px', top: '239px', width: '310px', height: '1px' },
  );

  // All three lines now use the dark theme color.
  assert.equal(readDividerColor(top), DARK_AXIS_DIVIDER);
  assert.equal(readDividerColor(right), DARK_AXIS_DIVIDER);
  assert.equal(readDividerColor(bottom), DARK_AXIS_DIVIDER);
});

// Clear removes the divider layer. When full chart parity mode is off (a stand-alone preview),
// install does nothing at all, so normal previews never get these lines.
test('split divider runtime clears its owned layer and never installs outside full parity', () => {
  const harness = evaluateDividerRuntime();

  harness.window.installPreviewAxisDividers();
  harness.flush();
  assert.ok(findDividerLayer(harness.chartHost));

  harness.window.clearPreviewAxisDividers();
  assert.equal(findDividerLayer(harness.chartHost), undefined);

  // Turn full chart parity off and try to install again.
  harness.window._fullChartParity = false;
  harness.window.installPreviewAxisDividers();
  harness.flush();
  assert.equal(findDividerLayer(harness.chartHost), undefined);
  assert.equal(harness.chartHost.children.length, 0);
});
