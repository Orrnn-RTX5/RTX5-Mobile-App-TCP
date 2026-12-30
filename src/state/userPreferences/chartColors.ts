// ============================================================================
// FILE: src/state/userPreferences/chartColors.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Defines the built-in chart color scheme presets (`green_on_black`,
//   `black_on_white`, `yellow_on_black`), default chart colors, default chart
//   display toggles (`DEFAULT_CHART_DISPLAY_SETTINGS`), and the theme-aware
//   color resolver (`resolveChartColorsForTheme`).
//
// WHAT THIS DOES IN THE UI:
//   - Powers the Chart screen (`ChartScreen.native.tsx` / WebView canvas) and
//     the "Schema & Colors" / "Chart Properties" settings screens:
//       1. Built-in presets provide one-tap candle/bar/line color themes
//          ("Green on Black", "Black on White", "Yellow on Black").
//       2. `resolveChartColorsForTheme` ensures that switching the app between
//          Light Mode and Dark Mode automatically flips the chart canvas
//          (`background`, `foreground` axis text, `grid` lines, and default
//          `hollowBody` fill) to match the active app theme, while preserving
//          each scheme's candle colors and any deliberate custom user picks
//          (such as a custom hollow candle fill or custom TP/SL line color).
//       3. `DEFAULT_CHART_DISPLAY_SETTINGS` controls which chart overlays are
//          visible out-of-the-box (ticker header, OHLC row, quick trading bar,
//          live Bid/Ask price lines, last-close axis badge, grid, period
//          separators, tick volumes, trade levels, trade history markers, and
//          hold-to-drag movable symbol header).
// ============================================================================

// Dark and light design-system token palettes (used for theme-aware TP/SL profit accent colors).
import { GDark, GLight } from '../../ui/theme/glass';

// Shared preference types for color schemes, color tokens, and chart display flags.
import type {
  ChartColorScheme,
  ChartColorsConfig,
  ChartDisplaySettings,
} from './types';

// Built-in chart color scheme presets selectable in the "Schema & Colors" UI screen.
// Legacy storage keys (`green_on_black`, `black_on_white`, `yellow_on_black`) are preserved
// verbatim for seamless persisted preference migration across existing installations.
export const CHART_COLOR_SCHEME_PRESETS: Record<Exclude<ChartColorScheme, 'custom'>, { label: string; colors: ChartColorsConfig }> = {
  // Preset 1: MT5-matched default terminal palette — Green bull (`#26A69A`) & Red bear (`#EF5350`).
  green_on_black: {
    label: 'Green and Red',
    colors: {
      background: '#121212',
      foreground: '#FFFFFF',
      grid: '#3B4047',
      candlesUptrend: '#26A69A',
      candlesDowntrend: '#EF5350',
      hollowBody: '#121212',
      barsUptrend: '#26A69A',
      barsDowntrend: '#EF5350',
      lineBody: '#26A69A',
    },
  },

  // Preset 2: Green bull (`#26A69A`) & crisp institutional Black bear (`#111827`).
  green_and_black: {
    label: 'Green and Black',
    colors: {
      background: '#121212',
      foreground: '#FFFFFF',
      grid: '#3B4047',
      candlesUptrend: '#26A69A',
      candlesDowntrend: '#111827',
      hollowBody: '#121212',
      barsUptrend: '#26A69A',
      barsDowntrend: '#111827',
      lineBody: '#26A69A',
    },
  },

  // Preset 3: Green bull (`#26A69A`) & royal Blue bear (`#2563EB`).
  green_and_blue: {
    label: 'Green and Blue',
    colors: {
      background: '#121212',
      foreground: '#FFFFFF',
      grid: '#3B4047',
      candlesUptrend: '#26A69A',
      candlesDowntrend: '#2563EB',
      hollowBody: '#121212',
      barsUptrend: '#26A69A',
      barsDowntrend: '#2563EB',
      lineBody: '#26A69A',
    },
  },

  // Preset 4: Royal Blue bull (`#2563EB`) & crisp institutional Black bear (`#111827`).
  blue_and_black: {
    label: 'Blue and Black',
    colors: {
      background: '#121212',
      foreground: '#FFFFFF',
      grid: '#3B4047',
      candlesUptrend: '#2563EB',
      candlesDowntrend: '#111827',
      hollowBody: '#121212',
      barsUptrend: '#2563EB',
      barsDowntrend: '#111827',
      lineBody: '#2563EB',
    },
  },

  // Preset 5: Royal Blue bull (`#2563EB`) & crimson Red bear (`#EF4444`) — daylight reference canvas.
  black_on_white: {
    label: 'Blue and Red',
    colors: {
      background: '#FFFFFF',
      foreground: '#0F172A',
      grid: 'rgba(100,116,139,0.28)',
      candlesUptrend: '#2563EB',
      candlesDowntrend: '#EF4444',
      hollowBody: '#FFFFFF',
      barsUptrend: '#2563EB',
      barsDowntrend: '#EF4444',
      lineBody: '#2563EB',
    },
  },

  // Preset 6: Classic Japanese monochrome — White bull (`#FFFFFF`) & Black bear (`#111827`).
  white_and_black: {
    label: 'White and Black',
    colors: {
      background: '#121212',
      foreground: '#FFFFFF',
      grid: '#3B4047',
      candlesUptrend: '#FFFFFF',
      candlesDowntrend: '#111827',
      hollowBody: '#121212',
      barsUptrend: '#FFFFFF',
      barsDowntrend: '#111827',
      lineBody: '#94A3B8',
    },
  },

  // Preset 7: High-visibility gold Yellow bull (`#FACC15`) & Black bear (`#111827`).
  yellow_on_black: {
    label: 'Yellow and Black',
    colors: {
      background: '#121212',
      foreground: '#FFFFFF',
      grid: '#3B4047',
      candlesUptrend: '#FACC15',
      candlesDowntrend: '#111827',
      hollowBody: '#121212',
      barsUptrend: '#FACC15',
      barsDowntrend: '#111827',
      lineBody: '#FACC15',
    },
  },
};

// Dark-theme candle/bar/line override for the `blue_and_black` preset ("White and Blue").
// Keeps Light Mode as "Blue and Black" (`#2563EB` bull / `#111827` bear) while switching
// Dark Mode to crisp high-contrast White bull (`#FFFFFF`) & royal Blue bear (`#2563EB`).
export const DARK_BLUE_AND_BLACK_CANDLE_COLORS = {
  candlesUptrend: '#FFFFFF',
  candlesDowntrend: '#2563EB',
  barsUptrend: '#FFFFFF',
  barsDowntrend: '#2563EB',
  lineBody: '#FFFFFF',
} as const;

// Resolves the theme-aware display label for a chart color scheme preset.
export function resolveChartColorSchemeLabel(
  scheme: ChartColorScheme,
  isDark: boolean,
): string {
  if (scheme === 'custom') {
    return 'Custom';
  }
  if (scheme === 'blue_and_black' && isDark) {
    return 'White and Blue';
  }
  return CHART_COLOR_SCHEME_PRESETS[scheme].label;
}

// Default color scheme preset applied on a fresh installation (`'green_on_black'`).
export const DEFAULT_CHART_COLOR_SCHEME: Exclude<ChartColorScheme, 'custom'> = 'green_on_black';

// Complete default chart color map combining the `'green_on_black'` preset with trade-level line colors.
export const DEFAULT_CHART_COLORS: ChartColorsConfig = {
  // Spread all canvas and series colors from the default `'green_on_black'` preset.
  ...CHART_COLOR_SCHEME_PRESETS[DEFAULT_CHART_COLOR_SCHEME].colors,

  // UI: Horizontal entry-price line color for open positions and pending orders (`#2962FF`).
  tradeOpen: '#2962FF',

  // UI: Horizontal Take Profit / Stop Loss line accent color on the chart.
  tradeTpSl: GDark.trading.profit,

  // UI: Horizontal potential Stop-Out warning line color (`#DC2626`).
  tradeStopOut: '#DC2626',
};

// Subset of `ChartColorsConfig` representing structural canvas keys that adapt to Light/Dark app theme.
type StructuralChartColors = Pick<ChartColorsConfig, 'background' | 'foreground' | 'grid' | 'hollowBody'>;

// Canonicalizes a CSS color string by trimming, lowercasing, and removing internal whitespace.
const normalizeStructuralChartColor = (color: string): string =>
  color.trim().toLowerCase().replace(/\s+/g, '');

// Builds a normalized `Set<string>` from an array of CSS color literals for fast membership checks.
const createStructuralColorSet = (values: readonly string[]): Set<string> =>
  new Set(values.map(normalizeStructuralChartColor));

// Returns `true` if `color` is black or near-black (`R, G, B <= 16` with positive alpha), which would be invisible on a dark canvas.
const isNearBlackChartColor = (color: string): boolean => {
  // Normalize the input color string for case- and space-insensitive matching.
  const normalized = normalizeStructuralChartColor(color);

  // Check exact hex/named black representations.
  if (normalized === '#000' || normalized === '#000000' || normalized === 'black') {
    return true;
  }

  // Match `rgb(r,g,b)` or `rgba(r,g,b,a)` syntax.
  const rgbMatch = normalized.match(/^rgba?\((\d+),(\d+),(\d+)(?:,([0-9.]+))?\)$/);
  if (!rgbMatch) {
    return false;
  }

  // Extract channel strings and optional alpha value.
  const [, red, green, blue, alpha] = rgbMatch;

  // Fully transparent colors (`alpha <= 0`) are not considered opaque near-black lines.
  if (alpha !== undefined && Number(alpha) <= 0) {
    return false;
  }

  // Treat RGB channels all `<= 16` as near-black.
  return Number(red) <= 16 && Number(green) <= 16 && Number(blue) <= 16;
};

// Parses a named, hex (`#rgb`, `#rrggbb`, `#rrggbbaa`), or `rgb`/`rgba` color into `{ red, green, blue }`, or `null` if transparent/unrecognized.
const parseOpaqueRgbChartColor = (color: string): { red: number; green: number; blue: number } | null => {
  // Normalize whitespace and casing.
  const normalized = normalizeStructuralChartColor(color);

  // Handle CSS named `'white'`.
  if (normalized === 'white') {
    return { red: 255, green: 255, blue: 255 };
  }

  // Handle CSS named `'black'`.
  if (normalized === 'black') {
    return { red: 0, green: 0, blue: 0 };
  }

  // Match 3-digit, 6-digit, or 8-digit hexadecimal color strings.
  const hex = normalized.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    const value = hex[1];

    // Expand 3-digit shorthand (`#abc` -> `aa`, `bb`, `cc`) or slice 2-char hex bytes.
    const red = value.length === 3 ? parseInt(value[0] + value[0], 16) : parseInt(value.slice(0, 2), 16);
    const green = value.length === 3 ? parseInt(value[1] + value[1], 16) : parseInt(value.slice(2, 4), 16);
    const blue = value.length === 3 ? parseInt(value[2] + value[2], 16) : parseInt(value.slice(4, 6), 16);

    // For 8-digit hex (`#rrggbbaa`), normalize the alpha byte into `0..1`.
    const alpha = value.length === 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1;

    // Return `null` when fully transparent; otherwise return the parsed RGB channels.
    return alpha <= 0 ? null : { red, green, blue };
  }

  // Match functional `rgb(...)` / `rgba(...)` strings.
  const rgb = normalized.match(/^rgba?\((\d+),(\d+),(\d+)(?:,([0-9.]+))?\)$/);
  if (!rgb) {
    return null;
  }

  // Extract channel strings and optional alpha.
  const [, red, green, blue, alpha] = rgb;

  // Reject completely transparent colors.
  if (alpha !== undefined && Number(alpha) <= 0) {
    return null;
  }

  // Convert channel strings to numbers.
  return {
    red: Number(red),
    green: Number(green),
    blue: Number(blue),
  };
};

// Computes perceived relative luminance in `[0, 1]` using the standard ITU-R BT.601 luma formula, or `null` if unparseable.
const getChartColorLuminance = (color: string): number | null => {
  const rgb = parseOpaqueRgbChartColor(color);
  if (!rgb) {
    return null;
  }

  // Weighted luma: 29.9% Red + 58.7% Green + 11.4% Blue, normalized to `0..1`.
  return (0.299 * rgb.red + 0.587 * rgb.green + 0.114 * rgb.blue) / 255;
};

// Returns `true` when `color` has high luminance (`>= 0.72`), indicating a light canvas color.
const isLightChartColor = (color: string): boolean => {
  const luminance = getChartColorLuminance(color);
  return luminance !== null && luminance >= 0.72;
};

// Returns `true` when `color` has low luminance (`<= 0.28`), indicating a dark canvas color.
const isDarkChartColor = (color: string): boolean => {
  const luminance = getChartColorLuminance(color);
  return luminance !== null && luminance <= 0.28;
};

/**
 * Returns a high-contrast border/wick stroke for candles whose body color closely matches
 * the active chart canvas (e.g. Black `#111827` candles on Dark `#121212` canvas, or White
 * `#FFFFFF` candles on Light `#FFFFFF` canvas). High-contrast candles return unchanged.
 */
export function resolveContrastCandleStrokeColor(
  candleColor: string,
  backgroundColor: string,
): string {
  const candleLum = getChartColorLuminance(candleColor);
  const bgLum = getChartColorLuminance(backgroundColor);
  if (candleLum === null || bgLum === null) {
    return candleColor;
  }
  if (Math.abs(candleLum - bgLum) < 0.14) {
    return bgLum < 0.5 ? '#94A3B8' : '#1E293B';
  }
  return candleColor;
}

// Structural canvas colors enforced when the app is in Light Mode (`isDark === false`).
const LIGHT_THEME_CHART_FALLBACKS: StructuralChartColors = {
  // UI: White chart canvas (`#FFFFFF`).
  background: CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.background,

  // UI: Dark slate axis text (`#0F172A`).
  foreground: CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.foreground,

  // UI: Subtle dark grid lines (`rgba(0,0,0,0.09)`).
  grid: CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.grid,

  // UI: White hollow candle fill (`#FFFFFF`) matching the light canvas.
  hollowBody: CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.hollowBody,
};

// Structural canvas colors enforced when the app is in Dark Mode (`isDark === true`).
const DARK_THEME_CHART_FALLBACKS: StructuralChartColors = {
  // UI: Dark charcoal chart canvas (`#121212`).
  background: CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.background,

  // UI: White axis text (`#FFFFFF`).
  foreground: DEFAULT_CHART_COLORS.foreground,

  // UI: Subtle white grid lines (`rgba(255,255,255,0.18)`).
  grid: DEFAULT_CHART_COLORS.grid,

  // UI: Dark hollow candle fill (`#121212`) matching the dark canvas.
  hollowBody: CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.hollowBody,
};

// Lookup sets of known built-in/legacy structural color values so preset values flip with the app theme while custom picks stay untouched.
const BUILTIN_STRUCTURAL_VALUES: Record<keyof StructuralChartColors, Set<string>> = {
  // Known preset and legacy chart background colors.
  background: createStructuralColorSet([
    '#000000', // legacy default — ensures persisted values get migrated
    '#080B11', // previous dark chart default
    '#0E141F', // previous card default
    DEFAULT_CHART_COLORS.background,
    CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.background,
    CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.background,
    CHART_COLOR_SCHEME_PRESETS.yellow_on_black.colors.background,
  ]),

  // Known preset axis foreground colors.
  foreground: createStructuralColorSet([
    DEFAULT_CHART_COLORS.foreground,
    CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.foreground,
    CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.foreground,
    CHART_COLOR_SCHEME_PRESETS.yellow_on_black.colors.foreground,
  ]),

  // Known preset and historical grid line colors.
  grid: createStructuralColorSet([
    'rgba(255,255,255,0.04)',
    'rgba(255,255,255,0.06)',
    'rgba(255,255,255,0.15)',
    'rgba(255,255,255,0.18)',
    'rgba(0,0,0,0.09)',
    'rgba(100,116,139,0.28)',
    'rgba(15,23,42,0.12)',
    'rgba(15,23,42,0.16)',
    '#3B4047',
    DEFAULT_CHART_COLORS.grid,
    CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.grid,
    CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.grid,
    CHART_COLOR_SCHEME_PRESETS.yellow_on_black.colors.grid,
  ]),

  // Known preset and legacy hollow candle body fill colors.
  hollowBody: createStructuralColorSet([
    '#080B11', // previous dark chart default
    '#1E293B', // previous hollow body default
    DEFAULT_CHART_COLORS.hollowBody,
    CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.hollowBody,
    CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.hollowBody,
    CHART_COLOR_SCHEME_PRESETS.yellow_on_black.colors.hollowBody,
  ]),
};

// Resolves the effective `ChartColorsConfig` to paint in the Chart UI and Schema & Colors preview tiles for the active `isDark` app theme.
export function resolveChartColorsForTheme(
  chartColors: Partial<ChartColorsConfig> | undefined,
  chartColorScheme: ChartColorScheme | undefined,
  isDark: boolean,
): ChartColorsConfig {
  // Merge caller-supplied colors on top of `DEFAULT_CHART_COLORS` so every key is guaranteed populated.
  const mergedColors: ChartColorsConfig = {
    ...DEFAULT_CHART_COLORS,
    ...(chartColors ?? {}),
  };

  // Clone into a mutable result object.
  const resolvedColors = { ...mergedColors };

  // Auto-upgrade legacy persisted default `green_on_black` candle/bar/line colors
  // (`#10B981` / `#EF4444`) to MT5's exact default palette (`#26A69A` / `#EF5350`)
  // so existing installs get MT5 candles immediately over OTA without altering custom picks.
  if (!chartColorScheme || chartColorScheme === 'green_on_black') {
    if (normalizeStructuralChartColor(resolvedColors.candlesUptrend) === '#10b981') {
      resolvedColors.candlesUptrend = CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.candlesUptrend;
    }
    if (normalizeStructuralChartColor(resolvedColors.candlesDowntrend) === '#ef4444') {
      resolvedColors.candlesDowntrend = CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.candlesDowntrend;
    }
    if (normalizeStructuralChartColor(resolvedColors.barsUptrend) === '#10b981') {
      resolvedColors.barsUptrend = CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.barsUptrend;
    }
    if (normalizeStructuralChartColor(resolvedColors.barsDowntrend) === '#ef4444') {
      resolvedColors.barsDowntrend = CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.barsDowntrend;
    }
    if (normalizeStructuralChartColor(resolvedColors.lineBody) === '#10b981') {
      resolvedColors.lineBody = CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.lineBody;
    }
  }

  // In Dark Mode, the `blue_and_black` preset renders as "White and Blue"
  // (White bull `#FFFFFF` & royal Blue bear `#2563EB`) for crisp dark-canvas contrast.
  if (chartColorScheme === 'blue_and_black' && isDark) {
    resolvedColors.candlesUptrend = DARK_BLUE_AND_BLACK_CANDLE_COLORS.candlesUptrend;
    resolvedColors.candlesDowntrend = DARK_BLUE_AND_BLACK_CANDLE_COLORS.candlesDowntrend;
    resolvedColors.barsUptrend = DARK_BLUE_AND_BLACK_CANDLE_COLORS.barsUptrend;
    resolvedColors.barsDowntrend = DARK_BLUE_AND_BLACK_CANDLE_COLORS.barsDowntrend;
    resolvedColors.lineBody = DARK_BLUE_AND_BLACK_CANDLE_COLORS.lineBody;
  }

  // Existing installations retain the former default in saved preferences.
  // Default BUY trade-open lines match the exact Chart BUY button color in each theme.
  const defaultTradeOpenColors = ['#2962FF', '#0026A3', '#5CA8FF', GDark.trading.buy.primary, GLight.trading.buy.primary];
  if (defaultTradeOpenColors.some((color) => (
    normalizeStructuralChartColor(color) === normalizeStructuralChartColor(mergedColors.tradeOpen ?? '')
  ))) {
    resolvedColors.tradeOpen = (isDark ? GDark : GLight).trading.buy.primary;
  }

  // Default TP/SL accents follow the app theme; other custom picks stay intact.
  const defaultTradeColors = ['#089981', GDark.trading.profit, GLight.trading.profit];
  if (defaultTradeColors.some((color) => (
    normalizeStructuralChartColor(color) === normalizeStructuralChartColor(mergedColors.tradeTpSl ?? '')
  ))) {
    // UI: Flip default TP/SL line accent between dark-theme blue (`#4597FF`) and light-theme blue (`#1D4ED8`).
    resolvedColors.tradeTpSl = (isDark ? GDark : GLight).trading.profit;
  }

  // Select the structural fallback palette matching the current app theme (`isDark`).
  const themeStructuralColors = isDark ? DARK_THEME_CHART_FALLBACKS : LIGHT_THEME_CHART_FALLBACKS;

  // Built-in schemes (`green_on_black`, `black_on_white`, `yellow_on_black`) always align their canvas to the app theme.
  const forceThemeStructure = Boolean(chartColorScheme && chartColorScheme !== 'custom');

  // Detect when a `'custom'` scheme has a light background in Dark Mode or a dark background in Light Mode.
  const canvasBrightnessMismatchesTheme = chartColorScheme === 'custom' && (
    isDark ? isLightChartColor(mergedColors.background) : isDarkChartColor(mergedColors.background)
  );

  // Inspect each structural key (`background`, `foreground`, `grid`, `hollowBody`) and apply theme overrides where appropriate.
  (Object.keys(themeStructuralColors) as Array<keyof StructuralChartColors>).forEach((key) => {
    const normalizedValue = normalizeStructuralChartColor(mergedColors[key]);

    // Guard against a near-black grid line becoming invisible on a dark canvas.
    const isInvisibleDarkGrid = key === 'grid' && isDark && isNearBlackChartColor(mergedColors[key]);

    // Hollow body is a candle fill, not canvas structure. A deliberate custom
    // pick (any non-preset value) must survive every theme override — only
    // preset/default hollow fills keep auto-following the app theme so hollow
    // candles stay background-matched when the canvas flips.
    const isExplicitCustomHollowBody =
      key === 'hollowBody' &&
      chartColorScheme === 'custom' &&
      !BUILTIN_STRUCTURAL_VALUES.hollowBody.has(normalizedValue);

    if (isExplicitCustomHollowBody) {
      return;
    }

    // Replace with the theme's structural color if using a built-in scheme, if custom canvas brightness conflicts with the app theme,
    // or if an unset scheme uses a built-in/invisible structural color.
    if (
      forceThemeStructure ||
      canvasBrightnessMismatchesTheme ||
      (!chartColorScheme && (isInvisibleDarkGrid || BUILTIN_STRUCTURAL_VALUES[key].has(normalizedValue)))
    ) {
      resolvedColors[key] = themeStructuralColors[key];
    }
  });

  // Return the final theme-resolved chart colors ready for WebView canvas & Settings preview rendering.
  return resolvedColors;
}

// Default visibility settings for overlays and chrome on the Chart screen UI.
export const DEFAULT_CHART_DISPLAY_SETTINGS: ChartDisplaySettings = {
  // UI: Show the symbol ticker pill at the top-left of the chart.
  showTicker: true,

  // O/H/L/C under the symbol picker is part of the primary chart header.
  showOHLC: true,

  // UI: Show the floating/docked One-Click BUY / SELL quick trading bar on the chart.
  showQuickTradingButtons: true,

  // Bid is shown by default; the independent Ask guide is opt-in.
  showLivePriceLine: true,

  // Legacy keys kept for persisted preference migration only.
  showBidPriceLine: true,

  // UI: Hide the secondary red Ask horizontal price line by default until enabled in Chart Settings.
  showAskPriceLine: false,

  // true = show the colored axis label (box) for the last-close price on the
  // right price scale. This is standard in all professional trading apps
  // (MT5, TradingView, Dhan). Note: this no longer controls priceLineVisible
  // on the series - the live price line is the only horizontal line on the
  // chart canvas.
  showLastPriceLine: true,

  // UI: Render vertical and horizontal background grid lines on the chart canvas.
  showGrid: true,

  // UI: Render vertical dashed session/period boundary lines on the chart canvas.
  periodSeparators: true,

  // UI: Hide tick-volume histogram bars by default until enabled in Chart Preferences, Quick Menu, or Indicators.
  showTickVolumes: false,

  // UI: Hide real exchange volume histogram by default (most FX symbols use tick volume).
  showRealVolumes: false,

  // UI: Hide text descriptions next to drawn chart objects unless turned on.
  showObjectDescriptions: false,

  // UI: Show horizontal open-position and pending-order entry/SL/TP level lines on the chart.
  showTradeLevels: true,

  // UI: Show historical deal entry/exit markers on the chart canvas.
  showTradeHistory: true,

  // Off by default — hold-and-drag repositioning of the symbol/OHLC header is
  // an opt-in from the chart's 3-dot menu.
  movableSymbolHeader: false,
};
