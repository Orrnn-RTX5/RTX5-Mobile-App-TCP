// =============================================================================
// FILE: livePnlColors.ts
//
// What this file does:
// Picks the colour of the live P/L (profit/loss) number shown on the line of an open trade on the
// chart. Profit is blue, loss is red, zero uses a neutral colour.
//
// There are two shades of each colour: one made for dark chart backgrounds and one for light
// backgrounds. The file measures the contrast of both shades against the real chart background
// colour (the same contrast maths used by accessibility rules) and picks the easier one to read.
//
// Main pieces, in order:
// 1. LIVE_CHART_PNL_COLORS: the four colours.
// 2. Colour readers: turn "#RRGGBB", "#RGB", "rgb(...)" or "black"/"white" into red, green, blue.
// 3. Brightness and contrast maths.
// 4. resolveLiveChartPnlColor: the function the overlay builders call.
// =============================================================================

// App theme colours (the light theme profit colour is reused here).
/**
 * High-contrast semantic colors reserved for the live open-position P/L value.
 *
 * These intentionally do not reuse the TP/SL line colors: those colors also
 * appear in projected stop labels, while this palette must stay prominent as
 * the value updates over same-hue candle bodies.
 */
import { GDark, GLight } from '../../../ui/theme/glass';

// Profit and loss colours: one pair for dark backgrounds, one pair for light backgrounds.
export const LIVE_CHART_PNL_COLORS = {
  darkCanvas: {
    profit: '#5CA8FF',
    loss: '#FF5A5F',
  },
  lightCanvas: {
    profit: GLight.trading.profit,
    loss: '#C62828',
  },
} as const;

// Default palette hexes that should automatically upgrade to the canvas-tuned
// institutional chart trade-line colors, while preserving explicit user overrides.
const DEFAULT_CHART_PROFIT_BLUE_COLORS = new Set([
  '#2962FF',
  '#4597FF',
  '#3B82F6',
  '#2563EB',
  '#1D4ED8',
  '#5CA8FF',
]);

const DEFAULT_CHART_LOSS_RED_COLORS = new Set([
  '#DC2626',
  '#EF4444',
  '#F23645',
  '#EF5350',
  '#C62828',
  '#FF5A5F',
  '#FF5252',
]);

// A colour as three numbers from 0 to 255.
type RgbColor = readonly [red: number, green: number, blue: number];

// Reads a hex colour such as "#1E90FF" or "#FFF". A trailing transparency part is ignored. Returns
// null when the text is not a hex colour.
const parseHexColor = (color: string): RgbColor | null => {
  const match = color.trim().match(/^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i);
  if (!match) return null;

  // Drop the transparency digit(s) and keep only the colour digits.
  const value = match[1].length === 4
    ? match[1].slice(0, 3)
    : match[1].slice(0, 6);

  // Short form: each digit is doubled ("F" means "FF").
  if (value.length === 3) {
    return [
      Number.parseInt(`${value[0]}${value[0]}`, 16),
      Number.parseInt(`${value[1]}${value[1]}`, 16),
      Number.parseInt(`${value[2]}${value[2]}`, 16),
    ];
  }

  // Long form: two digits per colour.
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
};

// Reads "rgb(r, g, b)" or "rgba(r, g, b, a)". Returns null when the text is not in that form or a
// number is out of range.
const parseRgbColor = (color: string): RgbColor | null => {
  const match = color.trim().match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)\s*)?\)$/i,
  );

  if (!match) return null;

  const channels = match.slice(1, 4).map(Number);
  if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 255)) {
    return null;
  }

  return [channels[0], channels[1], channels[2]];
};

// Reads any colour text this file understands (black, white, hex or rgb).
const parseCssColor = (color: string): RgbColor | null => {
  const normalized = color.trim().toLowerCase();
  if (normalized === 'black') return [0, 0, 0];
  if (normalized === 'white') return [255, 255, 255];

  return parseHexColor(normalized) ?? parseRgbColor(normalized);
};

// Turns one screen colour value into real light strength (standard sRGB formula).
const toLinearChannel = (channel: number): number => {
  const normalized = channel / 255;

  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
};

// How bright a colour looks to the eye, from 0 (black) to 1 (white). Green counts most.
const getRelativeLuminance = (color: RgbColor): number => (
  0.2126 * toLinearChannel(color[0])
  + 0.7152 * toLinearChannel(color[1])
  + 0.0722 * toLinearChannel(color[2])
);

// Contrast between two colours, from 1 (same) to 21 (black on white). Higher is easier to read.
const getContrastRatio = (left: RgbColor, right: RgbColor): number => {
  const brighter = Math.max(getRelativeLuminance(left), getRelativeLuminance(right));
  const darker = Math.min(getRelativeLuminance(left), getRelativeLuminance(right));
  return (brighter + 0.05) / (darker + 0.05);
};

// Of the two candidate colours, returns the one with more contrast against the background.
const pickCanvasContrastColor = (
  background: string,
  darkCanvasColor: string,
  lightCanvasColor: string,
): string => {
  const parsedBackground = parseCssColor(background);
  const parsedDarkCanvasColor = parseCssColor(darkCanvasColor);
  const parsedLightCanvasColor = parseCssColor(lightCanvasColor);

  // A colour could not be read (unknown format): fall back to the dark-background colour.
  if (!parsedBackground || !parsedDarkCanvasColor || !parsedLightCanvasColor) {
    return darkCanvasColor;
  }

  return getContrastRatio(parsedBackground, parsedDarkCanvasColor)
    >= getContrastRatio(parsedBackground, parsedLightCanvasColor)
    ? darkCanvasColor
    : lightCanvasColor;
};

/**
 * Colour for a live profit/loss value on the chart. Profit gives blue, loss gives red, each in the
 * shade that is easiest to read on the given chart background. Zero or a missing value gives the
 * neutral colour passed in.
 */
export const resolveLiveChartPnlColor = (
  pnl: number,
  chartBackground: string,
  neutralColor: string,
): string => {
  // No profit and no loss yet (or no number): use the neutral colour.
  if (pnl === 0 || !Number.isFinite(pnl)) return neutralColor;

  // Choose the profit pair or the loss pair.
  const semanticColors = pnl > 0
    ? {
        darkCanvas: LIVE_CHART_PNL_COLORS.darkCanvas.profit,
        lightCanvas: LIVE_CHART_PNL_COLORS.lightCanvas.profit,
      }
    : {
        darkCanvas: LIVE_CHART_PNL_COLORS.darkCanvas.loss,
        lightCanvas: LIVE_CHART_PNL_COLORS.lightCanvas.loss,
      };

  // Then pick the shade that reads best on this background.
  return pickCanvasContrastColor(
    chartBackground,
    semanticColors.darkCanvas,
    semanticColors.lightCanvas,
  );
};

/**
 * Resolves canvas-contrast-aware institutional profit (blue) and loss (red)
 * colors for open-position chart trade lines, labels, and price-axis tags.
 *
 * Built-in defaults (#2962FF / #DC2626 / #EF4444 / etc.) are tuned to the
 * active chart canvas (#5CA8FF / #FF5A5F on dark, #1D4ED8 / #C62828 on light)
 * so lines and BUY/SELL/USD labels stay clean and legible over candles. Custom
 * user-selected colors are preserved verbatim.
 */
export const resolveOpenPositionTradeColors = (
  chartBackground: string,
  preferredProfitColor?: string,
  preferredLossColor?: string,
): { profitColor: string; lossColor: string } => {
  const normalizedProfit = preferredProfitColor?.trim().toUpperCase() || '';
  const normalizedLoss = preferredLossColor?.trim().toUpperCase() || '';

  const profitColor = !normalizedProfit || DEFAULT_CHART_PROFIT_BLUE_COLORS.has(normalizedProfit)
    ? pickCanvasContrastColor(
        chartBackground,
        LIVE_CHART_PNL_COLORS.darkCanvas.profit,
        LIVE_CHART_PNL_COLORS.lightCanvas.profit,
      )
    : preferredProfitColor!.trim();

  const lossColor = !normalizedLoss || DEFAULT_CHART_LOSS_RED_COLORS.has(normalizedLoss)
    ? pickCanvasContrastColor(
        chartBackground,
        LIVE_CHART_PNL_COLORS.darkCanvas.loss,
        LIVE_CHART_PNL_COLORS.lightCanvas.loss,
      )
    : preferredLossColor!.trim();

  return { profitColor, lossColor };
};

/**
 * Returns the P/L-driven open trade line color for both BUY and SELL:
 * profit (>= 0) -> professional blue, loss (< 0) -> professional red.
 */
export const resolveOpenPositionPnlColor = (
  livePnl: number,
  chartBackground: string,
  preferredProfitColor?: string,
  preferredLossColor?: string,
): string => {
  const { profitColor, lossColor } = resolveOpenPositionTradeColors(
    chartBackground,
    preferredProfitColor,
    preferredLossColor,
  );
  return Number.isFinite(livePnl) && livePnl < 0 ? lossColor : profitColor;
};
