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

// App theme colours (BUY trade lines & profit accents match the exact Chart BUY button color).
import { GDark, GLight } from '../../../ui/theme/glass';

/**
 * High-contrast semantic colors reserved for live open-position trade lines,
 * BUY/SELL + lot + currency labels, right-axis tags, and live P/L.
 *
 * BUY / profit trade lines match the exact Chart BUY button color in each theme
 * (`GDark.trading.buy.primary` = `#347DFF` on dark, `GLight.trading.buy.primary`
 * = `#2563EB` on light), while SELL / loss stays pure deep red.
 */

// Profit / BUY and loss / SELL colours: BUY matches the Chart BUY button exactly
// (`#347DFF` dark / `#2563EB` light, both WCAG >= 4.5:1 vs canvas) and SELL/loss
// uses pure deep red with zero maroon/magenta tint.
export const LIVE_CHART_PNL_COLORS = {
  darkCanvas: {
    profit: GDark.trading.buy.primary,
    loss: '#FF0000',
  },
  lightCanvas: {
    profit: GLight.trading.buy.primary,
    loss: '#C00000',
  },
} as const;

// Minimum CIE76 Lab perceptual color difference between a resolved default live
// trade-line color and the active chart's bullish/bearish candle colors.
const MIN_CANDLE_DELTA_E = 20;
const MIN_CANVAS_CONTRAST_RATIO = 4.5;

const DARK_LOSS_CANDIDATES = ['#FF0000', '#FF1A1A', '#FB923C', '#FF5A5F', '#FBBF24', '#F8FAFC'] as const;
const LIGHT_LOSS_CANDIDATES = ['#C00000', '#B45309', '#6D28D9', '#0F172A'] as const;

// Default palette hexes that should automatically resolve to the active canvas
// Chart BUY button color, while preserving explicit custom user overrides.
const DEFAULT_CHART_PROFIT_BLUE_COLORS = new Set([
  '#2962FF',
  '#347DFF',
  '#4597FF',
  '#3B82F6',
  '#2563EB',
  '#1D4ED8',
  '#5CA8FF',
  '#38BDF8',
  '#0369A1',
  '#0026A3',
]);

const DEFAULT_CHART_LOSS_RED_COLORS = new Set([
  '#DC2626',
  '#EF4444',
  '#F23645',
  '#EF5350',
  '#C62828',
  '#C00000',
  '#FF0000',
  '#FF1A1A',
  '#FF5A5F',
  '#FF5252',
  '#FB923C',
  '#F472B6',
  '#9D174D',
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

// Converts sRGB into CIE L*a*b* (D65) so perceptual closeness to candle colours can be measured.
const rgbToLab = (color: RgbColor): readonly [l: number, a: number, b: number] => {
  const r = toLinearChannel(color[0]);
  const g = toLinearChannel(color[1]);
  const b = toLinearChannel(color[2]);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.0;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};

export const getPerceptualColorDistance = (left: string, right: string): number | null => {
  const parsedLeft = parseCssColor(left);
  const parsedRight = parseCssColor(right);
  if (!parsedLeft || !parsedRight) return null;
  const [l1, a1, b1] = rgbToLab(parsedLeft);
  const [l2, a2, b2] = rgbToLab(parsedRight);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
};

const isDarkCanvasBackground = (background: string): boolean => {
  const parsed = parseCssColor(background);
  if (!parsed) return true;
  return getRelativeLuminance(parsed) < 0.35;
};

const pickCandleDistinctCandidate = (
  background: string,
  candidates: readonly string[],
  avoidColors: readonly string[],
): string => {
  const parsedBg = parseCssColor(background);
  const parsedAvoid = avoidColors
    .map((color) => parseCssColor(color))
    .filter((color): color is RgbColor => color !== null)
    .map((color) => rgbToLab(color));

  if (parsedAvoid.length === 0) {
    return candidates[0];
  }

  let bestColor = candidates[0];
  let bestMinDistance = -1;

  for (const candidate of candidates) {
    const parsedCandidate = parseCssColor(candidate);
    if (!parsedCandidate) continue;
    const contrastOk = !parsedBg || getContrastRatio(parsedBg, parsedCandidate) >= MIN_CANVAS_CONTRAST_RATIO;
    const [l1, a1, b1] = rgbToLab(parsedCandidate);
    let minDistance = Number.POSITIVE_INFINITY;
    for (const [l2, a2, b2] of parsedAvoid) {
      const dist = Math.hypot(l1 - l2, a1 - a2, b1 - b2);
      if (dist < minDistance) minDistance = dist;
    }
    if (contrastOk && minDistance >= MIN_CANDLE_DELTA_E) {
      return candidate;
    }
    if (contrastOk && minDistance > bestMinDistance) {
      bestMinDistance = minDistance;
      bestColor = candidate;
    }
  }

  return bestColor;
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

export type ChartCandleColorPair = Readonly<{
  up?: string;
  down?: string;
}>;

/**
 * Resolves profit (BUY) and loss (SELL) colors for open-position chart trade
 * lines, labels, and price-axis tags.
 *
 * Built-in BUY/profit defaults always resolve to the exact Chart BUY button
 * color for the active canvas (`#347DFF` on dark, `#2563EB` on light). Built-in
 * SELL/loss defaults resolve to pure deep red (`#FF0000` dark / `#C00000` light)
 * and step away if a custom candle hue collides. Explicit custom user-selected
 * trade line colors are preserved verbatim.
 */
export const resolveOpenPositionTradeColors = (
  chartBackground: string,
  preferredProfitColor?: string,
  preferredLossColor?: string,
  candleColors?: ChartCandleColorPair,
): { profitColor: string; lossColor: string } => {
  const normalizedProfit = preferredProfitColor?.trim().toUpperCase() || '';
  const normalizedLoss = preferredLossColor?.trim().toUpperCase() || '';
  const darkCanvas = isDarkCanvasBackground(chartBackground);
  const candleAvoid: string[] = [];
  if (typeof candleColors?.up === 'string' && candleColors.up.trim()) {
    candleAvoid.push(candleColors.up.trim());
  }
  if (typeof candleColors?.down === 'string' && candleColors.down.trim()) {
    candleAvoid.push(candleColors.down.trim());
  }

  // Default BUY trade lines always match the exact Chart BUY button color
  // (`#347DFF` on dark canvas, `#2563EB` on light canvas).
  const profitColor = !normalizedProfit || DEFAULT_CHART_PROFIT_BLUE_COLORS.has(normalizedProfit)
    ? (darkCanvas ? LIVE_CHART_PNL_COLORS.darkCanvas.profit : LIVE_CHART_PNL_COLORS.lightCanvas.profit)
    : preferredProfitColor!.trim();

  const lossColor = !normalizedLoss || DEFAULT_CHART_LOSS_RED_COLORS.has(normalizedLoss)
    ? pickCandleDistinctCandidate(
        chartBackground,
        darkCanvas ? DARK_LOSS_CANDIDATES : LIGHT_LOSS_CANDIDATES,
        [...candleAvoid, profitColor],
      )
    : preferredLossColor!.trim();

  return { profitColor, lossColor };
};

/**
 * Returns the P/L-driven open trade line color for both BUY and SELL:
 * profit (>= 0) -> high-contrast cool profit tone, loss (< 0) -> high-contrast warm/crimson loss tone.
 */
export const resolveOpenPositionPnlColor = (
  livePnl: number,
  chartBackground: string,
  preferredProfitColor?: string,
  preferredLossColor?: string,
  candleColors?: ChartCandleColorPair,
): string => {
  const { profitColor, lossColor } = resolveOpenPositionTradeColors(
    chartBackground,
    preferredProfitColor,
    preferredLossColor,
    candleColors,
  );
  return Number.isFinite(livePnl) && livePnl < 0 ? lossColor : profitColor;
};
