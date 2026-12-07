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

  // Light-canvas BUY/profit must stay deep cobalt blue (strong contrast directly over teal #26A69A candles).
  assert.ok(
    contrastRatio(LIVE_CHART_PNL_COLORS.lightCanvas.profit, '#26A69A') >= 3.5,
    'light-canvas profit/BUY blue must stand out clearly over teal-green #26A69A candles',
  );
  assert.ok(
    (getPerceptualColorDistance(LIVE_CHART_PNL_COLORS.lightCanvas.profit, '#26A69A') ?? 0) >= 100,
    'light-canvas profit/BUY blue must stay perceptually far from teal-green #26A69A candles',
  );
  assert.ok(
    (getPerceptualColorDistance(LIVE_CHART_PNL_COLORS.darkCanvas.profit, '#26A69A') ?? 0) >= 60,
    'dark-canvas profit/BUY blue must stay distinct from teal-green #26A69A candles',
  );
});

test('open-position trade line colors stay clearly distinct from candles across all built-in presets', () => {
  for (const [presetKey, preset] of Object.entries(CHART_COLOR_SCHEME_PRESETS)) {
    const { background, candlesUptrend, candlesDowntrend } = preset.colors;
    const { profitColor, lossColor } = resolveOpenPositionTradeColors(
      background,
      '#2962FF',
      '#EF5350',
      { up: candlesUptrend, down: candlesDowntrend },
    );

    assert.ok(
      contrastRatio(profitColor, background) >= 4.5,
      `${presetKey}: profitColor ${profitColor} must have >= 4.5 contrast on ${background}`,
    );
    assert.ok(
      contrastRatio(lossColor, background) >= 4.5,
      `${presetKey}: lossColor ${lossColor} must have >= 4.5 contrast on ${background}`,
    );

    for (const [role, resolvedColor] of [['profit/BUY', profitColor], ['loss/SELL', lossColor]] as const) {
      const distUp = getPerceptualColorDistance(resolvedColor, candlesUptrend) ?? 0;
      const distDown = getPerceptualColorDistance(resolvedColor, candlesDowntrend) ?? 0;
      assert.ok(
        distUp >= 20,
        `${presetKey}: ${role} (${resolvedColor}) too close to bullish candle ${candlesUptrend} (dE=${distUp.toFixed(1)})`,
      );
      assert.ok(
        distDown >= 20,
        `${presetKey}: ${role} (${resolvedColor}) too close to bearish candle ${candlesDowntrend} (dE=${distDown.toFixed(1)})`,
      );
    }

    const pairDist = getPerceptualColorDistance(profitColor, lossColor) ?? 0;
    assert.ok(
      pairDist >= 30,
      `${presetKey}: profitColor (${profitColor}) and lossColor (${lossColor}) must stay visually distinct (dE=${pairDist.toFixed(1)})`,
    );
  }
});

test('custom colliding candle colors shift default live trade-line colors away while keeping explicit tradeOpen overrides', () => {
  // Dark canvas with candles intentionally matching the primary live trade-line colors.
  const darkShifted = resolveOpenPositionTradeColors(
    '#121212',
    '#2962FF',
    '#DC2626',
    { up: LIVE_CHART_PNL_COLORS.darkCanvas.profit, down: LIVE_CHART_PNL_COLORS.darkCanvas.loss },
  );
  assert.notEqual(darkShifted.profitColor, LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  assert.notEqual(darkShifted.lossColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  assert.ok((getPerceptualColorDistance(darkShifted.profitColor, LIVE_CHART_PNL_COLORS.darkCanvas.profit) ?? 0) >= 20);
  assert.ok((getPerceptualColorDistance(darkShifted.lossColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss) ?? 0) >= 20);

  // Light canvas with candles intentionally matching the primary live trade-line colors.
  const lightShifted = resolveOpenPositionTradeColors(
    '#FFFFFF',
    '#2962FF',
    '#DC2626',
    { up: LIVE_CHART_PNL_COLORS.lightCanvas.profit, down: LIVE_CHART_PNL_COLORS.lightCanvas.loss },
  );
  assert.notEqual(lightShifted.profitColor, LIVE_CHART_PNL_COLORS.lightCanvas.profit);
  assert.notEqual(lightShifted.lossColor, LIVE_CHART_PNL_COLORS.lightCanvas.loss);
  assert.ok(contrastRatio(lightShifted.profitColor, '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio(lightShifted.lossColor, '#FFFFFF') >= 4.5);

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
