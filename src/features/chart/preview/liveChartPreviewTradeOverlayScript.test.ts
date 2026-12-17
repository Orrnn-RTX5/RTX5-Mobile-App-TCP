// =============================================================================
// FILE: liveChartPreviewTradeOverlayScript.test.ts
//
// Tests the trade overlay script of the live chart preview
// (liveChartPreviewTradeOverlayScript.ts). The live chart preview is a smaller chart in its own
// WebView (a small built-in browser), used for example as an extra pane of a split chart. Trades
// are shown on it as HTML elements drawn over the chart: a thin line at the price, a label such as
// "BUY 0.03, -0.31 USD" and a small price box on the price axis. A position is an open trade; lot
// (volume) is the trade size; P/L is profit or loss.
//
// It protects: the look and place of trade lines, labels and price boxes, that labels fit a very
// narrow pane, that pending order labels keep their old place, that labels are updated in place
// and removed when a trade closes, that many overlapping trades stay readable, and that trade
// lines are not also given to the chart library (which would stretch the price range).
//
// How it checks: the script is plain JavaScript text. The test runs it in a sandbox (node:vm) with
// fake HTML elements, a fake chart and a fake frame timer, sends it trade lines, and reads the
// elements it builds. The last test reads source files as text.
// =============================================================================

// Test tools, the sandbox runner, the script text under test, and the shared P/L color helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT } from './liveChartPreviewTradeOverlayScript';
import { LIVE_CHART_PNL_COLORS, resolveLiveChartPnlColor } from '../chartOverlays/livePnlColors';

// A function that handles an event, for the fake elements.
type Listener = () => void;

// A small stand-in for a browser HTML element. It keeps styles, child elements, listeners and
// attributes in plain lists. It also remembers its tag name, because the script checks it.
class FakeElement {
  readonly style: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, Listener[]>();
  readonly attributes = new Map<string, string>();
  parentNode: FakeElement | null = null;
  className = '';
  nodeName: string;
  private ownTextContent = '';
  clientWidth = 400;
  clientHeight = 300;

  constructor(nodeName = 'DIV') {
    this.nodeName = nodeName;
  }

  get childNodes() {
    return this.children;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  // Setting the text removes all child elements, just like a real browser does.
  get textContent() {
    return this.ownTextContent;
  }

  set textContent(value: string) {
    this.ownTextContent = String(value);
    if (this.children.length > 0) {
      this.children.splice(0).forEach((child) => { child.parentNode = null; });
    }
  }

  // Basic tree methods: add and remove a child.
  appendChild(child: FakeElement) {
    child.parentNode = this;
    this.children.push(child);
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

// Sizes of the chart drawing area: where the price axis starts, its width, the chart width, and
// the top and height of the price area.
type PreviewTradeOverlayMetrics = {
  axisLeft: number;
  axisWidth: number;
  chartWidth: number;
  plotTop: number;
  plotHeight: number;
};

// Default sizes: a 400 pixel wide pane whose price axis starts at 338 and is 62 wide.
const DEFAULT_PREVIEW_TRADE_OVERLAY_METRICS: PreviewTradeOverlayMetrics = {
  axisLeft: 338,
  axisWidth: 62,
  chartWidth: 400,
  plotTop: 0,
  plotHeight: 280,
};

// Builds the fake page with the given sizes and background color, runs the script, and returns
// handles for the tests: the chart host, a way to run queued frames, the time-axis listeners and
// the window.
const evaluateTradeOverlayRuntime = (
  metrics: PreviewTradeOverlayMetrics = DEFAULT_PREVIEW_TRADE_OVERLAY_METRICS,
  background = '#FFFFFF',
) => {
  const chartHost = new FakeElement();
  const callbacks: Array<() => void> = [];
  const logicalRangeListeners: Listener[] = [];
  let nextRaf = 1;

  // Fake time axis: keeps the listeners the script adds for scroll changes.
  const timeScale = {
    subscribeVisibleLogicalRangeChange: (listener: Listener) => logicalRangeListeners.push(listener),
    unsubscribeVisibleLogicalRangeChange: (listener: Listener) => {
      const index = logicalRangeListeners.indexOf(listener);
      if (index >= 0) logicalRangeListeners.splice(index, 1);
    },
  };

  const chart = { timeScale: () => timeScale };

  // Fake candle series: turns a price into a vertical pixel position (2 pixels per price unit).
  const series = {
    priceToCoordinate: (price: number) => 250 - (price - 100) * 2,
  };

  const windowObject: Record<string, any> = { _previewDisplayDecimals: 2 };

  // Everything the script may use, including helpers that other preview scripts normally provide
  // (axis colors and sizes).
  const sandbox: Record<string, any> = {
    Math,
    Number,
    Object,
    String,
    cancelAnimationFrame: () => {},
    chart,
    chartHost,
    document: {
      createElement: (name: string) => new FakeElement(name.toUpperCase()),
    },
    isFinite,

    // Instead of waiting for a real screen frame, keep the callback until flush.
    requestAnimationFrame: (callback: () => void) => {
      callbacks.push(callback);
      return nextRaf++;
    },
    resolvePreviewRightPriceAxisColors: () => ({
      background,
      text: '#0F172A',
    }),
    resolvePreviewRightPriceAxisPlotMetrics: () => metrics,
    series,
    window: windowObject,
  };

  // Run the script text inside the fake page.
  vm.runInNewContext(LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT, sandbox);

  return {
    chartHost,
    flush: () => {
      while (callbacks.length > 0) callbacks.shift()?.();
    },
    logicalRangeListeners,
    window: windowObject,
  };
};

// Makes a sample line for an open buy position of 0.03 lots at price 150. The text is split into a
// side part ("BUY 0.03") and a value part (the P/L text), and the value color is picked from the
// P/L sign with the shared color helper.
const openPositionLine = (valueText: string) => ({
  id: 'open-42',
  price: 150,
  color: '#2962FF',
  lineWidth: 1,
  lineStyle: 1,
  axisLabelVisible: false,
  title: `BUY 0.03, ${valueText}`,
  labelSideText: 'BUY 0.03',
  labelValueText: valueText,
  labelSideColor: '#2962FF',
  labelValueColor: resolveLiveChartPnlColor(Number.parseFloat(valueText), '#FFFFFF', '#2962FF'),
  labelPlacement: 'line',
});

// All stop loss / take profit line ids. These labels must sit on the left with the open
// position labels, not in the old middle lane.
const PREVIEW_STOP_LOSS_OR_TAKE_PROFIT_IDS = [
  'sl-11',
  'tp-12',
  'order-sl-13',
  'order-tp-14',
  'chart-trade-sl-preview',
  'chart-trade-tp-preview',
];

// Makes a sample stop loss / take profit line from the open position sample. Only the id and
// the label text change, so the test checks the place of each kind of line.
const stopLossOrTakeProfitLine = (id: string) => ({
  ...openPositionLine('+0.25 USD'),
  id,
  labelSideText: 'STOP 0.03',
  labelValueText: '142.00',
});

// One open position plus the live price line. The script must build: a layer that lets touches
// pass through; a dotted trade line drawn half height so it looks thin; a label with the side text
// and the P/L text, both in the loss color on a solid background, placed in the open position
// lane; and a price box with the price on the price axis. Scroll changes are listened to once.
test('preview runtime renders a keyed split trade label, DOM line, and price box', () => {
  const harness = evaluateTradeOverlayRuntime();
  harness.window.installPreviewTradeOverlayRenderer();
  harness.window.setPreviewTradeOverlayLines([
    openPositionLine('-0.31 USD'),

    // The live price line is not a trade, so it gets no trade label.
    { price: 151, color: '#089981', role: 'live' },
  ]);

  harness.flush();

  // The overlay layer exists and lets touches pass through to the chart.
  const layer = harness.chartHost.children.find(
    (child) => child.className === 'rtx5-preview-trade-overlay-layer',
  );

  assert.ok(layer);
  assert.equal(layer.style.pointerEvents, 'none');

  // The trade line is a 1 pixel dotted border, squeezed to half height from the top left corner.
  const tradeLine = layer.children.find((child) => child.className === 'rtx5-preview-trade-line');
  assert.ok(tradeLine);
  assert.equal(tradeLine.style.borderTopWidth, '1px');
  assert.equal(tradeLine.style.borderTopStyle, 'dotted');
  assert.equal(tradeLine.style.transform, 'scaleY(0.5)');
  assert.equal(tradeLine.style.transformOrigin, 'top left');

  // The label: first part keeps the BUY side color (#2962FF), last part uses the loss color
  // because the P/L value is negative.
  const label = layer.children.find(
    (child) => child.className === 'rtx5-preview-trade-label',
  );

  assert.ok(label);
  assert.equal(label.children[0].textContent, 'BUY 0.03');
  assert.equal(label.children[0].style.color, '#2962FF');
  assert.equal(label.children[0].style.backgroundColor, '#FFFFFF');
  assert.equal(label.children[2].textContent, '-0.31 USD');
  assert.equal(label.children[2].style.color, LIVE_CHART_PNL_COLORS.lightCanvas.loss);
  assert.equal(label.children[2].style.backgroundColor, '#FFFFFF');
  assert.equal(label.children[2].style.padding, '0 2px');

  // Open position labels sit in their own lane near the left, in a fixed width, laid out as a row
  // (flex) from the left.
  assert.equal(label.style.left, '41px');
  assert.equal(label.style.width, '164px');
  assert.equal(label.style.textAlign, 'center');
  assert.equal(label.style.display, 'flex');
  assert.equal(label.children[0].style.textAlign, 'left');
  assert.equal(label.children[0].style.height, '100%');
  assert.equal(label.children[2].style.textAlign, 'left');
  assert.equal(label.children[2].style.flex, '0 1 auto');
  assert.equal(label.style.justifyContent, 'flex-start');

  // The price box shows the value-based price and starts at the price axis.
  const box = layer.children.find(
    (child) => child.className === 'rtx5-preview-position-price-box',
  );

  assert.ok(box);
  assert.equal(box.textContent, '150');
  assert.equal(box.style.left, '338px');
  assert.equal(harness.logicalRangeListeners.length, 1);
});

// In a very narrow pane (120 pixels, axis at 72), the label starts at the left edge and is only as
// wide as the space before the axis, so it never covers the price axis.
test('preview open-position label lane stays inside an ultra-narrow divided pane', () => {
  const harness = evaluateTradeOverlayRuntime({
    axisLeft: 72,
    axisWidth: 48,
    chartWidth: 120,
    plotTop: 0,
    plotHeight: 280,
  });

  harness.window.setPreviewTradeOverlayLines([openPositionLine('+0.25 USD')]);
  harness.flush();

  // Find the label and the price box in the narrow pane.
  const layer = harness.chartHost.children[0];
  const label = layer.children.find(
    (child) => child.className === 'rtx5-preview-trade-label',
  );

  const box = layer.children.find(
    (child) => child.className === 'rtx5-preview-position-price-box',
  );

  assert.equal(label?.style.left, '0px');
  assert.equal(label?.style.width, '72px');
  assert.equal(box?.style.left, '72px');
});

// A pending order line (an order waiting for a price) does not use the open position lane:
// it keeps its older place, has a see-through background and keeps its own color.
test('preview keeps non-position order labels in their existing lane', () => {
  const harness = evaluateTradeOverlayRuntime();
  harness.window.setPreviewTradeOverlayLines([{
    ...openPositionLine('pending'),
    id: 'order-entry-7',
  }]);

  harness.flush();

  // Old lane position, normal text alignment, see-through backgrounds, the line's own color, and a
  // plain block layout.
  const label = harness.chartHost.children[0].children.find(
    (child) => child.className === 'rtx5-preview-trade-label',
  );

  assert.equal(label?.style.left, '98px');
  assert.equal(label?.style.textAlign, 'initial');
  assert.equal(label?.children[2].style.backgroundColor, 'transparent');
  assert.equal(label?.children[0].style.color, '#2962FF');
  assert.equal(label?.children[0].style.backgroundColor, 'transparent');
  assert.equal(label?.style.display, 'block');
});

// Stop loss and take profit labels (sl, tp, order SL/TP and the chart trade previews) must sit
// on the left with the open position BUY/SELL labels: same left edge (41px in the default pane),
// left aligned text, and a width that does not cross the price axis at 338px.
test('preview SL/TP labels align with open position labels on the left', () => {
  for (const id of PREVIEW_STOP_LOSS_OR_TAKE_PROFIT_IDS) {
    const harness = evaluateTradeOverlayRuntime();
    harness.window.setPreviewTradeOverlayLines([
      openPositionLine('+0.25 USD'),
      stopLossOrTakeProfitLine(id),
    ]);
    harness.flush();

    // Find the open position label (BUY) and this SL/TP label (STOP) in the same pane.
    const labels = harness.chartHost.children[0].children.filter(
      (child) => child.className === 'rtx5-preview-trade-label',
    );
    const openLabel = labels.find((child) => child.children[0]?.textContent === 'BUY 0.03');
    const stopLossOrTakeProfitLabel = labels.find(
      (child) => child.children[0]?.textContent === 'STOP 0.03',
    );

    assert.ok(openLabel, id);
    assert.ok(stopLossOrTakeProfitLabel, id);
    assert.equal(openLabel.style.left, '41px', id);
    assert.equal(stopLossOrTakeProfitLabel.style.left, '41px', id);
    assert.equal(stopLossOrTakeProfitLabel.style.left, openLabel.style.left, id);
    assert.equal(stopLossOrTakeProfitLabel.style.textAlign, 'left', id);
    assert.equal(stopLossOrTakeProfitLabel.style.width, '291px', id);

    // The label ends before the price axis: its left edge plus its width stays within 338px.
    const labelLeft = Number.parseInt(stopLossOrTakeProfitLabel.style.left, 10);
    const labelWidth = Number.parseInt(stopLossOrTakeProfitLabel.style.width, 10);
    assert.ok(labelLeft + labelWidth <= 338, `${id}: ${labelLeft} + ${labelWidth} crosses 338`);
    assert.equal(stopLossOrTakeProfitLabel.style.display, 'block', id);
  }
});

// A stop loss or take profit line can also be recognised by its drag key, or by a side label
// that is only SL or TP, even when its id does not say so. Those lines must sit in the same
// left lane as open positions. A pending order entry line keeps its old lane.
test('preview SL/TP labels align on the left when identified by drag key or side text', () => {
  const cases = [
    { dragKey: 'sl', findText: 'STOP 0.03' },
    { dragKey: 'tp', findText: 'STOP 0.03' },
    { dragKey: 'position-stop:sl:42', findText: 'STOP 0.03' },
    { dragKey: 'position-stop:tp:42', findText: 'STOP 0.03' },
    { labelSideText: 'SL', findText: 'SL' },
    { labelSideText: 'TP', findText: 'TP' },
  ];

  for (const testCase of cases) {
    const harness = evaluateTradeOverlayRuntime();
    harness.window.setPreviewTradeOverlayLines([
      {
        ...openPositionLine('+0.25 USD'),
        id: 'preview-stop-candidate',
        price: 150,
        dragKey: testCase.dragKey,
        labelSideText: testCase.labelSideText ?? 'STOP 0.03',
        labelValueText: '142.00',
      },
      {
        ...openPositionLine('pending'),
        id: 'order-entry-7',
        price: 140,
        labelSideText: 'PENDING 0.03',
      },
    ]);
    harness.flush();

    const labels = harness.chartHost.children[0].children.filter(
      (child) => child.className === 'rtx5-preview-trade-label',
    );
    const candidateLabel = labels.find(
      (child) => child.children[0]?.textContent === testCase.findText,
    );
    const entryLabel = labels.find(
      (child) => child.children[0]?.textContent === 'PENDING 0.03',
    );

    assert.ok(candidateLabel, testCase.findText);
    assert.equal(candidateLabel.style.left, '41px', testCase.findText);
    assert.equal(candidateLabel.style.textAlign, 'left', testCase.findText);
    assert.ok(entryLabel);
    assert.equal(entryLabel.style.left, '98px');
  }
});

// In a very narrow pane (axis at 72px), SL/TP labels start at the left edge (0px) and stay
// within 72px, so they never cover the right price axis.
test('preview SL/TP labels stay inside an ultra-narrow divided pane', () => {
  for (const id of PREVIEW_STOP_LOSS_OR_TAKE_PROFIT_IDS) {
    const harness = evaluateTradeOverlayRuntime({
      axisLeft: 72,
      axisWidth: 48,
      chartWidth: 120,
      plotTop: 0,
      plotHeight: 280,
    });
    harness.window.setPreviewTradeOverlayLines([stopLossOrTakeProfitLine(id)]);
    harness.flush();

    const label = harness.chartHost.children[0].children.find(
      (child) => child.className === 'rtx5-preview-trade-label',
    );
    const box = harness.chartHost.children[0].children.find(
      (child) => child.className === 'rtx5-preview-position-price-box',
    );

    assert.ok(label, id);
    assert.equal(label.style.left, '0px', id);
    assert.equal(label.style.textAlign, 'left', id);

    // Width and right edge stay within the 72px before the price axis.
    const labelWidth = Number.parseInt(label.style.width, 10);
    assert.ok(labelWidth <= 72, `${id}: width ${labelWidth} exceeds 72`);
    assert.ok(labelWidth === 70, `${id}: width ${labelWidth} is not the expected 70`);
    assert.equal(box?.style.left, '72px', id);
  }
});

// When the P/L changes from loss to profit, the same label element is reused (no flicker) and only
// its text and colors change. When the trade is gone from the list, all its elements are removed.
test('preview runtime patches the same keyed label and prunes a closed trade', () => {
  const harness = evaluateTradeOverlayRuntime();
  harness.window.setPreviewTradeOverlayLines([openPositionLine('-0.31 USD')]);
  harness.flush();

  // First draw: side tag keeps BUY blue (#2962FF), while P/L value uses the loss red color.
  const layer = harness.chartHost.children[0];
  const firstLabel = layer.children.find(
    (child) => child.className === 'rtx5-preview-trade-label',
  );

  assert.ok(firstLabel);
  assert.equal(firstLabel.children[2].style.color, LIVE_CHART_PNL_COLORS.lightCanvas.loss);
  assert.equal(firstLabel.children[0].style.color, '#2962FF');

  // Send the same trade again, now in profit.
  harness.window.setPreviewTradeOverlayLines([openPositionLine('+0.25 USD')]);
  harness.flush();

  // Same element as before: BUY side stays #2962FF while P/L value flips to profit blue.
  const updatedLabel = layer.children.find(
    (child) => child.className === 'rtx5-preview-trade-label',
  );

  assert.equal(updatedLabel, firstLabel);
  assert.equal(updatedLabel?.children[2].textContent, '+0.25 USD');
  assert.equal(updatedLabel?.children[2].style.color, LIVE_CHART_PNL_COLORS.lightCanvas.profit);
  assert.equal(updatedLabel?.children[2].style.backgroundColor, '#FFFFFF');
  assert.equal(updatedLabel?.children[0].style.color, '#2962FF');
  assert.equal(updatedLabel?.children[0].textContent, 'BUY 0.03');

  // The trade is closed: send an empty list.
  harness.window.setPreviewTradeOverlayLines([]);
  harness.flush();
  assert.equal(layer.children.length, 0);
});

// Stress test with 50 trades on a dark background and 60 on a light one. Every label must keep its
// own text, its P/L color and a solid background (so overlapping labels stay readable), and the
// same row layout. When only the P/L text changes, the side part element is kept, not rebuilt.
test('50-60 overlapping trades keep stable, opaque Buy/Sell, lot and P/L rows in both themes', () => {
  for (const [background, tradeCount] of [['#121212', 50], ['#FFFFFF', 60]] as const) {
    const harness = evaluateTradeOverlayRuntime(DEFAULT_PREVIEW_TRADE_OVERLAY_METRICS, background);

    // Build many trades: profit and loss take turns, some are sells, and lot sizes grow.
    const lines = Array.from({ length: tradeCount }, (_, index) => {
      const pnl = index % 2 === 0 ? 0.25 : -0.31;

      return {
        ...openPositionLine(`${pnl > 0 ? '+' : ''}${pnl.toFixed(2)} USD`),
        id: `open-cluster-${index}`,
        labelSideText: `${index % 3 === 0 ? 'SELL' : 'BUY'} ${(0.01 + index / 100).toFixed(2)}`,
        labelValueColor: resolveLiveChartPnlColor(pnl, background, '#2962FF'),
      };
    });

    harness.window.setPreviewTradeOverlayLines(lines);
    harness.flush();

    // Every trade gets one label, and each part (side, separator, value) has the right text,
    // color, background and layout.
    const labels = harness.chartHost.children[0].children.filter(
      (child) => child.className === 'rtx5-preview-trade-label',
    );

    assert.equal(labels.length, tradeCount);

    // Check each label part by part: value text and color, side text and color, separator color,
    // solid backgrounds, and the row layout.
    labels.forEach((label, index) => {
      assert.equal(label.children[2].textContent, lines[index].labelValueText);
      assert.equal(label.children[2].style.color, lines[index].labelValueColor);
      assert.equal(label.children[2].style.backgroundColor, background);
      assert.equal(label.children[0].textContent, lines[index].labelSideText);
      assert.equal(label.children[0].style.color, lines[index].labelSideColor);
      assert.equal(label.children[0].style.backgroundColor, background);
      assert.equal(label.children[1].style.color, lines[index].labelSideColor);
      assert.equal(label.children[1].style.backgroundColor, background);
      assert.equal(label.style.display, 'flex');
      assert.equal(label.children[0].style.flex, '0 0 auto');
      assert.equal(label.children[0].style.textAlign, 'left');
      assert.equal(label.children[2].style.flex, '0 1 auto');
      assert.equal(label.children[2].style.textAlign, 'left');
      assert.equal(label.style.justifyContent, 'flex-start');
      label.children.forEach((span) => assert.equal(span.style.height, '100%'));
    });

    // Change only the P/L text to a long value and check the side part element is the same one.
    const originalPrefix = labels[labels.length - 1].children[0];
    harness.window.setPreviewTradeOverlayLines(lines.map((line) => ({
      ...line,
      labelValueText: '+12345.678 USD',
      labelValueColor: resolveLiveChartPnlColor(12345.678, background, '#2962FF'),
    })));

    harness.flush();
    assert.equal(labels[labels.length - 1].children[0], originalPrefix);
    assert.equal(originalPrefix.textContent, lines[lines.length - 1].labelSideText);
    assert.equal(originalPrefix.style.textAlign, 'left');
  }
});

// The phone preview sends trade lines to this script and skips them when it creates the chart
// library's own price lines. Library price lines would count in automatic price fitting and
// squeeze the candles. The price-scale script also refreshes trade overlays after a price zoom.
test('native preview keeps trade overlays out of autoscaling price-line creation', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/preview/LiveChartPreview.native.tsx'),
    'utf8',
  );

  const priceScaleSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/preview/liveChartPreviewPriceScaleScript.ts'),
    'utf8',
  );

  // The phone preview hands the lines to the script, and trade lines return early before a library
  // price line is created.
  assert.match(source, /setPreviewTradeOverlayLines\(lines \|\| \[\]\)/);
  assert.match(
    source,
    /isPreviewTradeOverlayLine\(line\)[\s\S]*return;[\s\S]*series\.createPriceLine/,
  );

  assert.match(source, /LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT/);
  assert.match(priceScaleSource, /schedulePreviewTradeOverlayRefresh\(\)/);
});
