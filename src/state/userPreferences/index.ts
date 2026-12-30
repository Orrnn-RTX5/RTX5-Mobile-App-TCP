// ============================================================================
// FILE: src/state/userPreferences/index.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Public barrel entry point for the `src/state/userPreferences` module.
//   Re-exports:
//     - Shared TypeScript types from `./types` (`QuoteViewMode`, `ThemeMode`,
//       `ChartTradeVolumeDisplayMode`, `LanguageCode`, `ChartColorScheme`,
//       `ChartVisualType`, `ChartColorsConfig`, `ChartDisplaySettings`,
//       `UserPreferencesState`).
//     - Chart color presets, default colors/display settings, and the
//       theme-aware color resolver from `./chartColors`.
//     - The persisted Zustand hook `useUserPreferences` and the write-barrier
//       helper `flushUserPreferencesPersistence` from `./store`.
//
// WHAT THIS DOES IN THE UI:
//   - Allows UI screens across Quotes, Chart, Trade, History, and Settings to
//     import `useUserPreferences` and chart color/display helpers from a single
//     canonical path (`src/state/userPreferences`).
// ============================================================================

// Re-export all shared user-preference TypeScript types for UI and service consumers.
export type {
  // Quotes tab layout mode (`'list'` | `'table'` | `'edit'`).
  QuoteViewMode,

  // App-wide visual theme (`'light'` | `'dark'`).
  ThemeMode,

  // Chart quick-trade volume input display mode (`'lots'` | `'margin'`).
  ChartTradeVolumeDisplayMode,

  // Supported 2-letter UI localization language code (`'en'`, `'es'`, etc.).
  LanguageCode,

  // Selected chart color preset name or `'custom'`.
  ChartColorScheme,

  // Selected chart series rendering style (`'candles'`, `'line'`, `'area'`, `'hollow'`, `'renko'`, or legacy `'bars'`).
  ChartVisualType,

  // Map of CSS colors for chart canvas, candles, bars, line, and trade level overlays.
  ChartColorsConfig,

  // Boolean visibility flags for Chart screen overlays, price lines, volumes, and headers.
  ChartDisplaySettings,

  // Full Zustand store state + action contract for `useUserPreferences`.
  UserPreferencesState,
} from './types';

// Re-export chart color presets, defaults, and theme-aware color resolution helpers.
export {
  // Built-in color presets (`green_on_black`, `black_on_white`, `yellow_on_black`).
  CHART_COLOR_SCHEME_PRESETS,

  // Dark-theme candle palette override for the `blue_and_black` ("White and Blue") preset.
  DARK_BLUE_AND_BLACK_CANDLE_COLORS,

  // Default `ChartColorsConfig` object used on first launch.
  DEFAULT_CHART_COLORS,

  // Default `ChartDisplaySettings` boolean flags used on first launch.
  DEFAULT_CHART_DISPLAY_SETTINGS,

  // Resolver that adapts structural canvas colors to the active Light/Dark app theme.
  resolveChartColorsForTheme,

  // Resolver returning the theme-aware scheme label (e.g. "White and Blue" in Dark Mode).
  resolveChartColorSchemeLabel,

  // High-contrast border/wick resolver for low-contrast candle colors (black on dark / white on light).
  resolveContrastCandleStrokeColor,
} from './chartColors';

// Re-export the Zustand store hook and AsyncStorage write-flush barrier.
export {
  // Promise barrier that resolves once all queued preference writes have been committed to AsyncStorage.
  flushUserPreferencesPersistence,

  // React/Zustand hook providing reactive access to persisted user preferences and mutator actions.
  useUserPreferences,
} from './store';
