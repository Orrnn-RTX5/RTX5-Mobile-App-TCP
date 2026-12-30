// ============================================================================
// FILE: src/state/userPreferences/chartColors.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/userPreferences/chartColors.ts`.
//   Verifies that `resolveChartColorsForTheme`:
//     1. Adapts default and legacy `tradeTpSl` accent colors (`#089981`,
//        `#4597FF`, `#1D4ED8`) to the active Light/Dark app theme while
//        preserving explicit user-picked custom TP/SL colors.
//     2. Uses Light/Dark structural canvas colors (`background`, `foreground`,
//        `grid`, `hollowBody`) for built-in schemes (`green_on_black`,
//        `black_on_white`, `yellow_on_black`) while retaining each scheme's
//        own candle/bar/line colors.
//     3. Preserves compatible custom grid and custom dark/light canvas picks,
//        replaces mismatched custom canvas colors when switching app themes,
//        and always preserves explicit custom `hollowBody` candle fills.
// ============================================================================

// Strict assertion utilities from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import chart color presets, defaults, and the theme resolver under test.
import {
  CHART_COLOR_SCHEME_PRESETS,
  DARK_BLUE_AND_BLACK_CANDLE_COLORS,
  DEFAULT_CHART_COLOR_SCHEME,
  DEFAULT_CHART_COLORS,
  resolveChartColorSchemeLabel,
  resolveChartColorsForTheme,
  resolveContrastCandleStrokeColor,
} from './chartColors';

// Test 1: Built-in/legacy TP/SL colors follow the Light/Dark theme, while custom user picks remain intact.
test('default and saved legacy take-profit accents follow the theme while custom picks survive', () => {
  // Check the legacy teal (`#089981`), dark-theme profit blue (`#4597FF`), and light-theme profit blue (`#1D4ED8`).
  for (const savedColor of ['#089981', '#4597FF', '#1D4ED8']) {
    const saved = { ...DEFAULT_CHART_COLORS, tradeTpSl: savedColor };

    // In Dark Mode (`isDark = true`), default/legacy TP/SL resolves to `#4597FF`.
    assert.equal(resolveChartColorsForTheme(saved, 'custom', true).tradeTpSl, '#4597FF');

    // In Light Mode (`isDark = false`), default/legacy TP/SL resolves to `#1D4ED8`.
    assert.equal(resolveChartColorsForTheme(saved, 'custom', false).tradeTpSl, '#1D4ED8');
  }

  // A user-picked custom TP/SL color (`#FACC15`) is preserved in both Dark and Light themes.
  const custom = { ...DEFAULT_CHART_COLORS, tradeTpSl: '#FACC15' };
  assert.equal(resolveChartColorsForTheme(custom, 'custom', true).tradeTpSl, '#FACC15');
  assert.equal(resolveChartColorsForTheme(custom, 'custom', false).tradeTpSl, '#FACC15');
});

// Test 2: Default chart colors flip canvas structure with the app theme while keeping green/red candles.
test('chart color resolver uses app-theme structure with default green/red candles', () => {
  // Resolve default chart colors for Light Mode (`isDark = false`) and Dark Mode (`isDark = true`).
  const lightColors = resolveChartColorsForTheme(DEFAULT_CHART_COLORS, DEFAULT_CHART_COLOR_SCHEME, false);
  const darkColors = resolveChartColorsForTheme(DEFAULT_CHART_COLORS, DEFAULT_CHART_COLOR_SCHEME, true);

  // Reference presets for comparison.
  const greenPreset = CHART_COLOR_SCHEME_PRESETS.green_on_black.colors;
  const lightPreset = CHART_COLOR_SCHEME_PRESETS.black_on_white.colors;

  // Light Mode uses the white canvas structure (`background`, `foreground`, `grid`, `hollowBody`).
  assert.equal(lightColors.background, lightPreset.background);
  assert.equal(lightColors.foreground, lightPreset.foreground);
  assert.equal(lightColors.grid, lightPreset.grid);
  assert.equal(lightColors.hollowBody, lightPreset.hollowBody);

  // Dark Mode uses the dark charcoal canvas structure (`background`, `foreground`, `grid`, `hollowBody`).
  assert.equal(darkColors.background, greenPreset.background);
  assert.equal(darkColors.foreground, greenPreset.foreground);
  assert.equal(darkColors.grid, greenPreset.grid);
  assert.equal(darkColors.hollowBody, greenPreset.hollowBody);

  // Both themes keep the `green_on_black` preset's candle, bar, and line colors.
  [lightColors, darkColors].forEach((colors) => {
    assert.equal(colors.candlesUptrend, greenPreset.candlesUptrend);
    assert.equal(colors.candlesDowntrend, greenPreset.candlesDowntrend);
    assert.equal(colors.barsUptrend, greenPreset.barsUptrend);
    assert.equal(colors.barsDowntrend, greenPreset.barsDowntrend);
    assert.equal(colors.lineBody, greenPreset.lineBody);
  });
});

// Test 3: Built-in schemes align their structural canvas with the app theme while preserving scheme candle colors.
test('chart color resolver keeps built-in chart schemes aligned to the app theme', () => {
  // Resolve `'black_on_white'` when the app is in Dark Mode (`isDark = true`).
  const darkAppWithWhiteScheme = resolveChartColorsForTheme(
    CHART_COLOR_SCHEME_PRESETS.black_on_white.colors,
    'black_on_white',
    true,
  );

  // Resolve `'green_on_black'` when the app is in Light Mode (`isDark = false`).
  const lightAppWithGreenScheme = resolveChartColorsForTheme(
    CHART_COLOR_SCHEME_PRESETS.green_on_black.colors,
    'green_on_black',
    false,
  );

  // `'black_on_white'` in Dark Mode gets a dark canvas structure but retains its blue uptrend candles.
  assert.equal(darkAppWithWhiteScheme.background, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.background);
  assert.equal(darkAppWithWhiteScheme.foreground, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.foreground);
  assert.equal(darkAppWithWhiteScheme.grid, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.grid);
  assert.equal(darkAppWithWhiteScheme.hollowBody, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.hollowBody);
  assert.equal(darkAppWithWhiteScheme.candlesUptrend, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.candlesUptrend);

  // `'green_on_black'` in Light Mode gets a white canvas structure but retains its green uptrend candles.
  assert.equal(lightAppWithGreenScheme.background, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.background);
  assert.equal(lightAppWithGreenScheme.hollowBody, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.hollowBody);
  assert.equal(lightAppWithGreenScheme.candlesUptrend, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.candlesUptrend);
});

// Test 4: Every built-in scheme renders on `#FFFFFF` in Light Mode and `#121212` in Dark Mode.
test('every built-in scheme renders on a white canvas in light theme and a dark canvas in dark theme', () => {
  // Enumerate all 7 built-in preset keys in exact display order.
  const schemes = Object.keys(CHART_COLOR_SCHEME_PRESETS) as Array<keyof typeof CHART_COLOR_SCHEME_PRESETS>;
  assert.deepEqual(schemes, [
    'green_on_black',
    'green_and_black',
    'green_and_blue',
    'blue_and_black',
    'black_on_white',
    'white_and_black',
    'yellow_on_black',
  ]);

  // Verify each preset in both Light and Dark themes.
  schemes.forEach((scheme) => {
    const preset = CHART_COLOR_SCHEME_PRESETS[scheme].colors;
    const lightColors = resolveChartColorsForTheme(preset, scheme, false);
    const darkColors = resolveChartColorsForTheme(preset, scheme, true);

    // The Schema & Colors scheme tiles paint this resolved background.
    assert.equal(lightColors.background, '#FFFFFF', `${scheme} light canvas`);
    assert.equal(darkColors.background, '#121212', `${scheme} dark canvas`);

    // Only the canvas follows the theme — except `blue_and_black`, which becomes
    // "White and Blue" in Dark Mode (`#FFFFFF` bull / `#2563EB` bear) for dark-canvas contrast.
    assert.equal(lightColors.candlesUptrend, preset.candlesUptrend);
    assert.equal(lightColors.candlesDowntrend, preset.candlesDowntrend);
    if (scheme === 'blue_and_black') {
      assert.equal(darkColors.candlesUptrend, DARK_BLUE_AND_BLACK_CANDLE_COLORS.candlesUptrend);
      assert.equal(darkColors.candlesDowntrend, DARK_BLUE_AND_BLACK_CANDLE_COLORS.candlesDowntrend);
      assert.equal(darkColors.barsUptrend, DARK_BLUE_AND_BLACK_CANDLE_COLORS.barsUptrend);
      assert.equal(darkColors.barsDowntrend, DARK_BLUE_AND_BLACK_CANDLE_COLORS.barsDowntrend);
      assert.equal(darkColors.lineBody, DARK_BLUE_AND_BLACK_CANDLE_COLORS.lineBody);
    } else {
      assert.equal(darkColors.candlesUptrend, preset.candlesUptrend);
      assert.equal(darkColors.candlesDowntrend, preset.candlesDowntrend);
    }
  });
});

// Test 5: An explicit custom grid color is preserved when the dark canvas matches the Dark app theme.
test('chart color resolver preserves explicit custom grid choices in dark theme', () => {
  const customGrid = '#1F2937';
  const darkColors = resolveChartColorsForTheme(
    { ...DEFAULT_CHART_COLORS, grid: customGrid },
    'custom',
    true,
  );

  // Custom grid color `#1F2937` survives untouched.
  assert.equal(darkColors.grid, customGrid);
});

// Test 6: Custom light canvas colors (`#FAFAFA`) are overridden when the app is in Dark Mode.
test('chart color resolver rejects explicit custom light canvas colors in dark theme', () => {
  const darkColors = resolveChartColorsForTheme(
    {
      ...DEFAULT_CHART_COLORS,
      background: '#FAFAFA',
      foreground: '#111827',
      grid: 'rgba(0,0,0,0.09)',
      hollowBody: '#FFFFFF',
    },
    'custom',
    true,
  );

  // Because `#FAFAFA` has light luminance (`>= 0.72`) in Dark Mode, all structural keys fall back to dark defaults.
  assert.equal(darkColors.background, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.background);
  assert.equal(darkColors.foreground, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.foreground);
  assert.equal(darkColors.grid, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.grid);
  assert.equal(darkColors.hollowBody, CHART_COLOR_SCHEME_PRESETS.green_on_black.colors.hollowBody);
});

// Test 7: Custom dark canvas colors (`#101827`) are preserved when the app is in Dark Mode.
test('chart color resolver preserves explicit custom dark canvas colors in dark theme', () => {
  const darkColors = resolveChartColorsForTheme(
    {
      ...DEFAULT_CHART_COLORS,
      background: '#101827',
      foreground: '#E5E7EB',
      hollowBody: '#101827',
    },
    'custom',
    true,
  );

  // Dark custom background, foreground, and hollowBody match Dark Mode luminance and are kept intact.
  assert.equal(darkColors.background, '#101827');
  assert.equal(darkColors.foreground, '#E5E7EB');
  assert.equal(darkColors.hollowBody, '#101827');
});

// Test 8: Custom dark canvas colors (`#101827`) are replaced in Light Mode, except custom `hollowBody` fill.
test('chart color resolver rejects explicit custom dark canvas colors in light theme', () => {
  const lightColors = resolveChartColorsForTheme(
    {
      ...DEFAULT_CHART_COLORS,
      background: '#101827',
      foreground: '#E5E7EB',
      grid: 'rgba(255,255,255,0.18)',
      hollowBody: '#101827',
    },
    'custom',
    false,
  );

  // Background, foreground, and grid flip to light-theme structural fallbacks.
  assert.equal(lightColors.background, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.background);
  assert.equal(lightColors.foreground, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.foreground);
  assert.equal(lightColors.grid, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.grid);

  // Hollow body is a candle fill, not canvas structure — the user's explicit
  // pick survives even when the canvas colors get theme-corrected.
  assert.equal(lightColors.hollowBody, '#101827');
});

// Test 9: Deliberate custom `hollowBody` picks (including `'transparent'`) survive in both Light and Dark themes.
test('chart color resolver preserves an explicitly picked hollow body in both themes', () => {
  const picked = '#8B5CF6';

  // Custom purple hollow fill is preserved in Dark Mode.
  const darkColors = resolveChartColorsForTheme(
    { ...DEFAULT_CHART_COLORS, hollowBody: picked },
    'custom',
    true,
  );

  assert.equal(darkColors.hollowBody, picked);

  // Dark default canvas on a light app theme trips the canvas-brightness
  // override for background/foreground/grid — the hollow pick must survive it.
  const lightColors = resolveChartColorsForTheme(
    { ...DEFAULT_CHART_COLORS, hollowBody: picked },
    'custom',
    false,
  );

  assert.equal(lightColors.background, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.background);
  assert.equal(lightColors.hollowBody, picked);

  // `'transparent'` hollow fill is also preserved as a non-preset custom value.
  const transparentPick = resolveChartColorsForTheme(
    { ...DEFAULT_CHART_COLORS, hollowBody: 'transparent' },
    'custom',
    true,
  );

  assert.equal(transparentPick.hollowBody, 'transparent');
});

// Test 10: Preset `hollowBody` values (such as `#121212`) still flip with the app theme in `'custom'` mode.
test('chart color resolver keeps preset hollow body values following the app theme', () => {
  // A stale preset hollow fill (e.g. dark preset value after switching to a
  // light app theme) still flips with the canvas so hollow candles stay
  // background-matched.
  const lightColors = resolveChartColorsForTheme(
    { ...DEFAULT_CHART_COLORS },
    'custom',
    false,
  );

  assert.equal(lightColors.hollowBody, CHART_COLOR_SCHEME_PRESETS.black_on_white.colors.hollowBody);
});

// Test 11: Default preset and migrated legacy green_on_black installs use exact MT5 candle & grid colors.
test('default chart preset uses MT5 candle (#26A69A / #EF5350) and grid (#3B4047) colors and upgrades legacy defaults', () => {
  assert.equal(DEFAULT_CHART_COLORS.candlesUptrend, '#26A69A');
  assert.equal(DEFAULT_CHART_COLORS.candlesDowntrend, '#EF5350');
  assert.equal(DEFAULT_CHART_COLORS.grid, '#3B4047');

  // Persisted legacy default colors from earlier installs auto-upgrade under green_on_black.
  const upgraded = resolveChartColorsForTheme(
    {
      ...DEFAULT_CHART_COLORS,
      candlesUptrend: '#10B981',
      candlesDowntrend: '#EF4444',
      barsUptrend: '#10B981',
      barsDowntrend: '#EF4444',
      lineBody: '#10B981',
      grid: 'rgba(255,255,255,0.18)',
    },
    'green_on_black',
    true,
  );
  assert.equal(upgraded.candlesUptrend, '#26A69A');
  assert.equal(upgraded.candlesDowntrend, '#EF5350');
  assert.equal(upgraded.barsUptrend, '#26A69A');
  assert.equal(upgraded.barsDowntrend, '#EF5350');
  assert.equal(upgraded.lineBody, '#26A69A');
  assert.equal(upgraded.grid, '#3B4047');
});

// Test 12: All 7 standard candle presets exist and black/white candles receive high-contrast strokes on matching canvases.
test('all 7 candle color schemes are present and low-contrast black/white candles receive crisp borders & wicks', () => {
  const labels = Object.values(CHART_COLOR_SCHEME_PRESETS).map((entry) => entry.label);
  assert.deepEqual(labels, [
    'Green and Red',
    'Green and Black',
    'Green and Blue',
    'Blue and Black',
    'Blue and Red',
    'White and Black',
    'Yellow and Black',
  ]);

  // Black candle on dark #121212 canvas gets crisp #94A3B8 border/wick.
  assert.equal(resolveContrastCandleStrokeColor('#111827', '#121212'), '#94A3B8');
  // White candle on light #FFFFFF canvas gets crisp #1E293B border/wick.
  assert.equal(resolveContrastCandleStrokeColor('#FFFFFF', '#FFFFFF'), '#1E293B');
  // High-contrast candles keep their exact color unchanged.
  assert.equal(resolveContrastCandleStrokeColor('#26A69A', '#121212'), '#26A69A');
  assert.equal(resolveContrastCandleStrokeColor('#EF5350', '#FFFFFF'), '#EF5350');
  assert.equal(resolveContrastCandleStrokeColor('#111827', '#FFFFFF'), '#111827');
  assert.equal(resolveContrastCandleStrokeColor('#FFFFFF', '#121212'), '#FFFFFF');
});

// Test 13: Dark theme maps `blue_and_black` to "White and Blue", while Light theme keeps "Blue and Black".
test('blue_and_black renders and labels as White and Blue in Dark Mode and Blue and Black in Light Mode', () => {
  assert.equal(resolveChartColorSchemeLabel('blue_and_black', true), 'White and Blue');
  assert.equal(resolveChartColorSchemeLabel('blue_and_black', false), 'Blue and Black');
  assert.equal(resolveChartColorSchemeLabel('green_on_black', true), 'Green and Red');
  assert.equal(resolveChartColorSchemeLabel('custom', true), 'Custom');

  const darkColors = resolveChartColorsForTheme(
    CHART_COLOR_SCHEME_PRESETS.blue_and_black.colors,
    'blue_and_black',
    true,
  );
  assert.equal(darkColors.background, '#121212');
  assert.equal(darkColors.candlesUptrend, '#FFFFFF');
  assert.equal(darkColors.candlesDowntrend, '#2563EB');
  assert.equal(darkColors.barsUptrend, '#FFFFFF');
  assert.equal(darkColors.barsDowntrend, '#2563EB');
  assert.equal(darkColors.lineBody, '#FFFFFF');

  const lightColors = resolveChartColorsForTheme(
    CHART_COLOR_SCHEME_PRESETS.blue_and_black.colors,
    'blue_and_black',
    false,
  );
  assert.equal(lightColors.background, '#FFFFFF');
  assert.equal(lightColors.candlesUptrend, '#2563EB');
  assert.equal(lightColors.candlesDowntrend, '#111827');
  assert.equal(lightColors.barsUptrend, '#2563EB');
  assert.equal(lightColors.barsDowntrend, '#111827');
  assert.equal(lightColors.lineBody, '#2563EB');
});
