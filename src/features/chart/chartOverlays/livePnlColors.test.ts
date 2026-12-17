// =============================================================================
// FILE: livePnlColors.test.ts
//
// Tests for livePnlColors.ts, which picks the color of live P/L (profit/loss) text on the chart.
// Profit and loss get their own colors, with a brighter set on dark chart backgrounds and a
// darker, easy-to-read set on light backgrounds. How it checks: it runs the real color function
// with dark and light backgrounds, and it measures the text-to-background contrast with the
// standard WCAG formula (the web accessibility rules; 4.5 is the minimum ratio for normal text).
// =============================================================================

// Test tools, the color palettes and the color picker under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getPerceptualColorDistance,
  LIVE_CHART_PNL_COLORS,
  resolveLiveChartPnlColor,
  resolveOpenPositionTradeColors,
} from './livePnlColors';
import { CHART_COLOR_SCHEME_PRESETS } from '../../../state/userPreferences/chartColors';
import { GDark, GLight } from '../../../ui/theme/glass';

// A color as three numbers: red, green, blue (each 0 to 255).
type RgbColor = readonly [number, number, number];

// Helper: turn a "#RRGGBB" color text into its three numbers.
const parseHex = (color: string): RgbColor => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
];

// Helper: how bright a color looks to the eye (0 = black, 1 = white), using the WCAG formula.
const luminance = (color: string): number => {
  const channels = parseHex(color).map((channel) => {
    const normalized = channel / 255;

    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};

// Helper: the contrast between two colors, from 1 (same) to 21 (black on white).
const contrastRatio = (left: string, right: string): number => {
  const brighter = Math.max(luminance(left), luminance(right));
  const darker = Math.min(luminance(left), luminance(right));
  return (brighter + 0.05) / (darker + 0.05);
};

// Profit and loss get the dark-background colors on a dark chart and the light-background colors
// on a white chart. The background can be written as hex, "rgb(...)" or a color name.
test('live chart P/L uses vivid colors on dark canvases and accessible colors on light canvases', () => {
  assert.equal(
    resolveLiveChartPnlColor(12.5, '#121212', '#2962FF'),
    LIVE_CHART_PNL_COLORS.darkCanvas.profit,
  );

  assert.equal(
    resolveLiveChartPnlColor(-12.5, 'rgb(18, 18, 18)', '#2962FF'),
    LIVE_CHART_PNL_COLORS.darkCanvas.loss,
  );

  assert.equal(
    resolveLiveChartPnlColor(12.5, '#FFFFFF', '#2962FF'),
    LIVE_CHART_PNL_COLORS.lightCanvas.profit,
  );

  assert.equal(
    resolveLiveChartPnlColor(-12.5, 'white', '#2962FF'),
    LIVE_CHART_PNL_COLORS.lightCanvas.loss,
  );
});

// A P/L of exactly zero, or a value that is not a number, keeps the trade's side color (the buy or
// sell color passed in).
test('live chart P/L preserves the trade-side color at zero and for invalid values', () => {
  assert.equal(resolveLiveChartPnlColor(0, '#121212', '#2962FF'), '#2962FF');
  assert.equal(resolveLiveChartPnlColor(Number.NaN, '#121212', '#DC2626'), '#DC2626');
});

// Every profit and loss color has at least the 4.5 contrast ratio on its background, so the text
// stays readable, and loss uses pure deep red (not maroon/pink).
test('live chart P/L palettes keep readable canvas contrast and pure deep-red loss in both themes', () => {
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.darkCanvas.profit, '#121212') >= 4.5);
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.darkCanvas.loss, '#121212') >= 4.5);
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.lightCanvas.profit, '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.lightCanvas.loss, '#FFFFFF') >= 4.5);

  const [darkR, darkG, darkB] = parseHex(LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  assert.ok(darkR >= 240 && darkG === 0 && darkB === 0, 'dark-canvas loss must be vivid pure red');
  const [lightR, lightG, lightB] = parseHex(LIVE_CHART_PNL_COLORS.lightCanvas.loss);
  assert.ok(lightR >= 180 && lightG === 0 && lightB === 0, 'light-canvas loss must be pure deep red, not maroon');

  // BUY/profit lines must match the exact Chart BUY button color in both themes.
  assert.equal(LIVE_CHART_PNL_COLORS.lightCanvas.profit, GLight.trading.buy.primary);
  assert.equal(LIVE_CHART_PNL_COLORS.darkCanvas.profit, GDark.trading.buy.primary);
  assert.ok(
    (getPerceptualColorDistance(LIVE_CHART_PNL_COLORS.lightCanvas.profit, '#26A69A') ?? 0) >= 60,
    'light-canvas profit/BUY blue must stay perceptually distinct from teal-green #26A69A candles',
  );
  assert.ok(
    (getPerceptualColorDistance(LIVE_CHART_PNL_COLORS.darkCanvas.profit, '#26A69A') ?? 0) >= 60,
    'dark-canvas profit/BUY blue must stay distinct from teal-green #26A69A candles',
  );
});

test('open-position BUY trade lines match the exact Chart BUY button color across all built-in presets', () => {
  for (const [presetKey, preset] of Object.entries(CHART_COLOR_SCHEME_PRESETS)) {
    const { background, candlesUptrend, candlesDowntrend } = preset.colors;
    const isLight = background.toUpperCase() === '#FFFFFF';
    const expectedBuyColor = isLight ? GLight.trading.buy.primary : GDark.trading.buy.primary;
    const { profitColor, lossColor } = resolveOpenPositionTradeColors(
      background,
      '#2962FF',
      '#EF5350',
      { up: candlesUptrend, down: candlesDowntrend },
    );

    assert.equal(
      profitColor,
      expectedBuyColor,
      `${presetKey}: BUY trade line color (${profitColor}) must match BUY button (${expectedBuyColor})`,
    );
    assert.ok(
      contrastRatio(profitColor, background) >= 4.5,
      `${presetKey}: profitColor ${profitColor} must have >= 4.5 contrast on ${background}`,
    );
    assert.ok(
      contrastRatio(lossColor, background) >= 4.5,
      `${presetKey}: lossColor ${lossColor} must have >= 4.5 contrast on ${background}`,
    );

    const distLossUp = getPerceptualColorDistance(lossColor, candlesUptrend) ?? 0;
    const distLossDown = getPerceptualColorDistance(lossColor, candlesDowntrend) ?? 0;
    assert.ok(
      distLossUp >= 20,
      `${presetKey}: loss/SELL (${lossColor}) too close to bullish candle ${candlesUptrend} (dE=${distLossUp.toFixed(1)})`,
    );
    assert.ok(
      distLossDown >= 20,
      `${presetKey}: loss/SELL (${lossColor}) too close to bearish candle ${candlesDowntrend} (dE=${distLossDown.toFixed(1)})`,
    );

    const pairDist = getPerceptualColorDistance(profitColor, lossColor) ?? 0;
    assert.ok(
      pairDist >= 30,
      `${presetKey}: profitColor (${profitColor}) and lossColor (${lossColor}) must stay visually distinct (dE=${pairDist.toFixed(1)})`,
    );
  }
});

test('default BUY trade lines stay locked to BUY button color while colliding loss colors shift and custom overrides survive', () => {
  // Dark canvas: default BUY matches GDark.trading.buy.primary; colliding SELL shifts away.
  const darkResolved = resolveOpenPositionTradeColors(
    '#121212',
    '#2962FF',
    '#DC2626',
    { up: LIVE_CHART_PNL_COLORS.darkCanvas.profit, down: LIVE_CHART_PNL_COLORS.darkCanvas.loss },
  );
  assert.equal(darkResolved.profitColor, GDark.trading.buy.primary);
  assert.notEqual(darkResolved.lossColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  assert.ok((getPerceptualColorDistance(darkResolved.lossColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss) ?? 0) >= 20);

  // Light canvas: default BUY matches GLight.trading.buy.primary; colliding SELL shifts away.
  const lightResolved = resolveOpenPositionTradeColors(
    '#FFFFFF',
    '#2962FF',
    '#DC2626',
    { up: LIVE_CHART_PNL_COLORS.lightCanvas.profit, down: LIVE_CHART_PNL_COLORS.lightCanvas.loss },
  );
  assert.equal(lightResolved.profitColor, GLight.trading.buy.primary);
  assert.notEqual(lightResolved.lossColor, LIVE_CHART_PNL_COLORS.lightCanvas.loss);
  assert.ok(contrastRatio(lightResolved.profitColor, '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio(lightResolved.lossColor, '#FFFFFF') >= 4.5);

  // Explicit user-chosen tradeOpen color is preserved verbatim.
  const customOverride = resolveOpenPositionTradeColors(
    '#121212',
    '#E11D48',
    '#DC2626',
    { up: '#26A69A', down: '#EF5350' },
  );
  assert.equal(customOverride.profitColor, '#E11D48');
});

test('ChartWebViewHtml keeps open-position labels transparent (no box/background) with a crisp dashed stroke', () => {
  const html = readFileSync(
    resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
    'utf8',
  );
  assert.match(html, /\.rtx5-anchored-trade-line\[data-rtx5-open-position="true"\]\[data-rtx5-line-style="dashed"\]/);
  assert.match(html, /function applyOpenPositionLabelBadgeChrome\(label, outcomeColor\)[\s\S]*?label\.style\.backgroundColor = 'transparent';[\s\S]*?label\.style\.border = 'none';[\s\S]*?label\.style\.borderLeft = 'none';/);
  assert.match(html, /\.rtx5-overlay-trade-label\[data-rtx5-open-label="true"\] > span \{[\s\S]*?text-shadow:/);
  assert.match(html, /var OVERLAY_OPEN_POSITION_CLUSTER_GAP_PX = OVERLAY_LABEL_LINE_HEIGHT \+ 8;/);
  assert.match(html, /function resolveOpenPositionHeaderSafeLabel\(/);
  assert.match(html, /function applyOpenPositionLineStroke\(lineNode, strokeColor\)[\s\S]*?lineNode\.style\.boxShadow = 'none';/);
  // Default chart candle presets remain strictly unchanged.
  assert.equal(CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.candlesUptrend, '#26A69A');
  assert.equal(CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.candlesDowntrend, '#EF5350');
  assert.equal(CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.candlesUptrend, '#2563EB');
  assert.equal(CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.candlesDowntrend, '#EF4444');
});

test('resolveOpenPositionHeaderSafeLabel keeps top trade labels clear of the OHLC header without moving dashed lines', () => {
  const { runInNewContext } = require('node:vm') as typeof import('node:vm');
  const { CH_HTML } = require('../rendering/ChartWebViewHtml') as typeof import('../rendering/ChartWebViewHtml');
  const start = CH_HTML.indexOf('function resolveOpenPositionHeaderSafeLabel(');
  const end = CH_HTML.indexOf('function parseOverlayOpenPositionSideAndLot(', start);
  assert.ok(start !== -1 && end > start);
  const sandbox: Record<string, any> = {
    OVERLAY_LABEL_LINE_HEIGHT: 14,
    OVERLAY_LABEL_LINE_GAP: 2,
  };
  runInNewContext(CH_HTML.slice(start, end), sandbox);

  // Label safely below header stays above its dashed line.
  assert.deepEqual(
    { ...sandbox.resolveOpenPositionHeaderSafeLabel(110, 126, 86, 150) },
    { top: 110, hiddenByHeader: false },
  );

  // Dashed line just below OHLC (y=88, header ends at 86): label flips below the dashed line (y+3=91).
  assert.deepEqual(
    { ...sandbox.resolveOpenPositionHeaderSafeLabel(72, 88, 86, 120) },
    { top: 91, hiddenByHeader: false },
  );

  // If flipping below would collide with the next trade label right beneath it, hide the top label cleanly.
  assert.deepEqual(
    { ...sandbox.resolveOpenPositionHeaderSafeLabel(72, 88, 86, 100) },
    { top: 72, hiddenByHeader: true },
  );

  // Line scrolled up directly behind the XAUUSD / OHLC header hides only the text label.
  assert.deepEqual(
    { ...sandbox.resolveOpenPositionHeaderSafeLabel(40, 56, 86, 140) },
    { top: 40, hiddenByHeader: true },
  );
});

test('live trade line uses medium font weight and keeps label and dashed line from shrinking', () => {
  const { runInNewContext } = require('node:vm') as typeof import('node:vm');
  const { CH_HTML } = require('../rendering/ChartWebViewHtml') as typeof import('../rendering/ChartWebViewHtml');
  const html = readFileSync(
    resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
    'utf8',
  );
  const positionControls = readFileSync(
    resolve(process.cwd(), 'src/features/chart/rendering/positionControlsScript.ts'),
    'utf8',
  );
  const previewTradeOverlay = readFileSync(
    resolve(process.cwd(), 'src/features/chart/preview/liveChartPreviewTradeOverlayScript.ts'),
    'utf8',
  );

  // Open-position BUY/SELL, lot, separator, live P/L, and USD text use medium weight (500), never 700 bold.
  assert.match(html, /sideSpan\.style\.fontWeight = '500';/);
  assert.match(html, /separatorSpan\.style\.fontWeight = '500';/);
  assert.match(html, /valueSpan\.style\.fontWeight = '500';/);
  assert.doesNotMatch(html, /(?:sideSpan|valueSpan)\.style\.fontWeight = isOpenPositionTradeLabel \? '700'/);
  assert.match(positionControls, /label\._rtx5SideSpan\.style\.fontWeight = label\._rtx5ValueSpan\.style\.fontWeight = '500';/);
  assert.match(previewTradeOverlay, /label\.style\.fontWeight = '500';/);

  // Inline live trade label spans never flex-shrink/clip USD or slice the text-shadow halo.
  assert.match(html, /valueSpan\.style\.flex = isOpenPositionTradeLabel \? '0 0 auto' : '0 1 auto';/);
  assert.match(html, /valueSpan\.style\.overflow = 'visible';/);
  assert.match(
    html,
    /function applyOpenPositionLabelBadgeChrome\(label, outcomeColor\)[\s\S]*?label\.style\.textAlign = 'left';[\s\S]*?label\.style\.marginTop = '-1px';[\s\S]*?label\.style\.padding = '1px 2px';/,
  );

  // Horizontal dashed line stays thin (1px * scaleY(0.55)) and synced to axisLeft across initial draw and reposition.
  assert.match(
    html,
    /\.rtx5-anchored-trade-line\[data-rtx5-open-position="true"\]\[data-rtx5-line-style="dashed"\] \{[\s\S]*?height: 1px !important;[\s\S]*?background-size: 10px 1px !important;[\s\S]*?transform: scaleY\(0\.55\) !important;/,
  );
  assert.match(
    html,
    /if \(isOpenLine && borderStyle === 'dashed'\) \{\s*if \(line\._rtx5LastTransform !== 'scaleY\(0\.55\)'\) \{\s*line\._rtx5LastTransform = 'scaleY\(0\.55\)';\s*line\.style\.transform = 'scaleY\(0\.55\)';/,
  );
  assert.match(
    html,
    /function renderAnchoredTradeLine\(layer, item, nodeKey, displayY\)[\s\S]*?resolveMarketPriceScaleAxisMetrics\(layer\)[\s\S]*?line\._rtx5LastWidth = line\.style\.width;/,
  );
  assert.match(
    html,
    /function repositionTradeOverlayDomNodes\(\)[\s\S]*?resolveMarketPriceScaleAxisMetrics\(_overlayLabelLayer\)[\s\S]*?record\.lineNode\._rtx5LastWidth !== repositionLineWidthStr/,
  );
  assert.match(html, /boxEl\._rtx5LastBoxLeft = boxEl\.style\.left;/);
  assert.match(html, /boxEl\._rtx5LastBoxWidth = boxEl\.style\.width;/);

  // Open-position left lane spans the full candle pane width (not capped at 260px), while centered labels remain capped.
  const start = CH_HTML.indexOf('function resolveAnchoredOverlayLabelLane(');
  const end = CH_HTML.indexOf('function applyAnchoredOverlayLabelLane(', start);
  assert.ok(start !== -1 && end > start);
  const sandbox: Record<string, any> = {
    OVERLAY_ANCHORED_LABEL_LEFT: 6,
    OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 260,
    OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 6,
    OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0,
    resolvePrimaryPaneMetrics: () => ({ chartWidth: 420, leftAxisWidth: 0, paneWidth: 360 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 360, axisWidth: 60 }),
  };
  runInNewContext(CH_HTML.slice(start, end), sandbox);

  assert.deepEqual(
    { ...sandbox.resolveAnchoredOverlayLabelLane({ clientWidth: 420 }, true) },
    { left: 6, width: 348 },
  );
  assert.deepEqual(
    { ...sandbox.resolveAnchoredOverlayLabelLane({ clientWidth: 420 }, false) },
    { left: 50, width: 260 },
  );
});

test('open-position trade line snaps identically across refresh and reposition on Android and iOS DPRs without DOM thrash', () => {
  const { runInNewContext } = require('node:vm') as typeof import('node:vm');
  const { CH_HTML } = require('../rendering/ChartWebViewHtml') as typeof import('../rendering/ChartWebViewHtml');
  const { LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT } = require('../preview/liveChartPreviewTradeOverlayScript') as typeof import('../preview/liveChartPreviewTradeOverlayScript');

  const extractFn = (src: string, name: string): string => {
    const startIdx = src.indexOf(`function ${name}(`);
    assert.ok(startIdx !== -1, `missing function ${name}`);
    const openIdx = src.indexOf('{', startIdx);
    let depth = 0;
    for (let i = openIdx; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) return src.slice(startIdx, i + 1);
      }
    }
    throw new Error(`unterminated function ${name}`);
  };

  // 1) Verify snapOverlayLineY aligns every fractional coordinate to exact physical pixels and is idempotent.
  const snapFnSrc = extractFn(CH_HTML, 'snapOverlayLineY');
  for (const dpr of [1, 2, 2.5, 2.75, 3, 3.5]) {
    const snapSandbox: Record<string, any> = { window: { devicePixelRatio: dpr } };
    runInNewContext(snapFnSrc, snapSandbox);
    for (const rawY of [0, -0, 22.634, 61.71, 175.38, 175.4, 218.42, 395.0, 439.99]) {
      const snapped = snapSandbox.snapOverlayLineY(rawY);
      const physicalPx = snapped * dpr;
      assert.ok(
        Math.abs(physicalPx - Math.round(physicalPx)) < 1e-9,
        `dpr=${dpr} rawY=${rawY} -> snapped=${snapped} must land on exact physical pixel`,
      );
      assert.equal(
        snapSandbox.snapOverlayLineY(snapped),
        snapped,
        `snapOverlayLineY must be idempotent at dpr=${dpr}`,
      );
    }
  }

  // 2) Verify renderAnchoredTradeLine + repositionTradeOverlayDomNodes produce bit-for-bit identical
  //    line.style.top and box.style.top on fractional coordinates at Android 2.5x & iOS 3x DPRs,
  //    with zero redundant DOM mutations on repeat ticks.
  for (const dpr of [2.5, 3]) {
    let styleMutationCount = 0;
    let attrMutationCount = 0;
    const makeTrackedNode = () => {
      const backingStyle: Record<string, string> = {};
      const style = new Proxy(backingStyle, {
        set(target, prop: string, val: string) {
          styleMutationCount += 1;
          target[prop] = val;
          return true;
        },
      });
      const attrs = new Map<string, string>();
      return {
        style,
        attrs,
        childNodes: [] as any[],
        setAttribute(k: string, v: string) {
          attrMutationCount += 1;
          attrs.set(k, v);
        },
        removeAttribute(k: string) {
          attrs.delete(k);
        },
        get firstChild() { return null; },
      };
    };

    const nodes: Record<string, any> = {};
    const coordByPrice: Record<number, number> = {
      3785.22: 22.634,
      3783.79: 61.71,
      3779.57: 175.38,
      3777.99: 218.42,
    };
    const lines = [
      { id: 'open-1', price: 3785.22, color: '#2962FF', lineStyle: 2, labelPlacement: 'line', drawAnchoredTradeLine: true, labelSideText: 'BUY 0.02', labelValueText: '-3.10 USD', labelSideColor: '#2962FF', labelValueColor: '#DC2626', positionSide: 'buy', positionVolume: 0.02 },
      { id: 'open-2', price: 3783.79, color: '#2962FF', lineStyle: 2, labelPlacement: 'line', drawAnchoredTradeLine: true, labelSideText: 'BUY 0.04', labelValueText: '-0.80 USD', labelSideColor: '#2962FF', labelValueColor: '#DC2626', positionSide: 'buy', positionVolume: 0.04 },
      { id: 'open-3', price: 3779.57, color: '#2962FF', lineStyle: 2, labelPlacement: 'line', drawAnchoredTradeLine: true, labelSideText: 'BUY 0.04', labelValueText: '+16.08 USD', labelSideColor: '#2962FF', labelValueColor: '#2962FF', positionSide: 'buy', positionVolume: 0.04 },
      { id: 'open-4', price: 3777.99, color: '#DC2626', lineStyle: 2, labelPlacement: 'line', drawAnchoredTradeLine: true, labelSideText: 'SELL 0.07', labelValueText: '-39.20 USD', labelSideColor: '#DC2626', labelValueColor: '#DC2626', positionSide: 'sell', positionVolume: 0.07 },
    ];
    const layer = { clientWidth: 432, clientHeight: 800, parentNode: {} };
    const ctx: Record<string, any> = {
      window: { devicePixelRatio: dpr },
      OVERLAY_LABEL_LINE_HEIGHT: 14,
      OVERLAY_LABEL_LINE_GAP: 2,
      OVERLAY_ANCHORED_LABEL_LEFT: 6,
      OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 260,
      OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 6,
      OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0,
      OVERLAY_POSITION_BOX_HEIGHT: 20,
      _overlayLabelLayer: layer,
      _overlayDomNodesByKey: nodes,
      _appliedOverlayPayload: { priceLines: lines },
      _overlayPayload: { priceLines: lines },
      series: { priceToCoordinate: (p: number) => coordByPrice[p] },
      upsertOverlayDomNode: (_layer: any, key: string) => {
        if (!nodes[key]) nodes[key] = makeTrackedNode();
        return nodes[key];
      },
      resolvePrimaryPaneMetrics: () => ({ chartWidth: 432, leftAxisWidth: 0, paneWidth: 368, plotTop: 0, plotHeight: 760 }),
      resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 368, axisWidth: 64 }),
      resolveTradeOverlayPaneBounds: () => ({ top: 0, bottom: 760 }),
      isTradeOverlayYInsidePane: () => true,
      isPendingOrderDraftLine: () => false,
      applyOpenPositionLabelBadgeChrome: () => {},
      renderPendingOrderDraftAdornment: () => {},
      repositionMarketPriceScaleDomNodes: () => {},
      syncOverlayLabelLayerPaneClip: () => {},
      syncPositionControlsPosition: () => {},
      resolveOpenPositionOverlapClusters: (items: any[]) => items.map(() => ({ isCluster: false, occludedLabel: false, occludedLine: false, lineOpacity: '1' })),
    };

    const neededFns = [
      'resolveOverlayDomLineBorderStyle',
      'resolvePositionBoxGap',
      'isOpenPositionOverlayLine',
      'isStopLossOrTakeProfitOverlayLine',
      'applyOpenPositionLineStroke',
      'resolveAnchoredOverlayLabelLane',
      'applyAnchoredOverlayLabelLane',
      'resolveAnchoredOverlayLabelTops',
      'resolveAnchoredOverlayRowY',
      'snapOverlayLineY',
      'renderAnchoredTradeLine',
      'repositionTradeOverlayDomNodes',
    ];
    runInNewContext(neededFns.map((fn) => extractFn(CH_HTML, fn)).join('\n'), ctx);

    // Initial render pass (simulating refreshOverlayDomLabels).
    for (const ln of lines) {
      const y = coordByPrice[ln.price];
      const snappedRowY = ctx.snapOverlayLineY(y);
      ctx.renderAnchoredTradeLine(layer, { ...ln, y }, `line:${ln.id}`, snappedRowY);
      const box = ctx.upsertOverlayDomNode(layer, `box:${ln.id}`);
      box.style.top = `${Math.round(snappedRowY - 10)}px`;
      box._rtx5LastTop = box.style.top;
      box._rtx5LastVis = 'visible';
      box._rtx5LastBoxLeft = '368px';
      box._rtx5LastBoxWidth = '64px';
      box._rtx5LastBoxColor = ln.color;
    }

    const topsAfterRefresh = lines.map((ln) => nodes[`line:${ln.id}`].style.top);
    const boxTopsAfterRefresh = lines.map((ln) => nodes[`box:${ln.id}`].style.top);

    // Reset mutation counters, then run frame-sync reposition + repeat renderAnchoredTradeLine (tick cycle).
    styleMutationCount = 0;
    attrMutationCount = 0;

    ctx.repositionTradeOverlayDomNodes();
    const topsAfterReposition = lines.map((ln) => nodes[`line:${ln.id}`].style.top);
    const boxTopsAfterReposition = lines.map((ln) => nodes[`box:${ln.id}`].style.top);

    assert.deepEqual(
      topsAfterReposition,
      topsAfterRefresh,
      `dpr=${dpr}: line.style.top must NOT jump between refreshOverlayDomLabels and repositionTradeOverlayDomNodes`,
    );
    assert.deepEqual(
      boxTopsAfterReposition,
      boxTopsAfterRefresh,
      `dpr=${dpr}: box.style.top must NOT jump between refreshOverlayDomLabels and repositionTradeOverlayDomNodes`,
    );

    // Repeat renderAnchoredTradeLine on unchanged tick — must perform ZERO style or attribute writes!
    for (const ln of lines) {
      const y = coordByPrice[ln.price];
      ctx.renderAnchoredTradeLine(layer, { ...ln, y }, `line:${ln.id}`, ctx.snapOverlayLineY(y));
    }
    assert.equal(styleMutationCount, 0, `dpr=${dpr}: unchanged tick refresh must do 0 line style writes`);
    assert.equal(attrMutationCount, 0, `dpr=${dpr}: unchanged tick refresh must do 0 line attribute writes`);
  }

  // 3) Split-pane preview overlay script also snaps horizontal lines to physical device pixels.
  assert.match(LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT, /function snapPreviewOverlayLineY\(rawY\)/);
  const previewSnapSrc = extractFn(LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT, 'snapPreviewOverlayLineY');
  for (const dpr of [2.5, 3]) {
    const previewSandbox: Record<string, any> = { window: { devicePixelRatio: dpr } };
    runInNewContext(previewSnapSrc, previewSandbox);
    const snapped = previewSandbox.snapPreviewOverlayLineY(175.38);
    assert.ok(Math.abs(snapped * dpr - Math.round(snapped * dpr)) < 1e-9);
  }
});
