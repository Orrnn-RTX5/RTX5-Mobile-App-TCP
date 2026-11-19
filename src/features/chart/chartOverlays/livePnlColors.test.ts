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

import { LIVE_CHART_PNL_COLORS, resolveLiveChartPnlColor } from './livePnlColors';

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
// stays readable.
test('live chart P/L palettes keep readable canvas contrast in both themes', () => {
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.darkCanvas.profit, '#121212') >= 4.5);
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.darkCanvas.loss, '#121212') >= 4.5);
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.lightCanvas.profit, '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio(LIVE_CHART_PNL_COLORS.lightCanvas.loss, '#FFFFFF') >= 4.5);
});
