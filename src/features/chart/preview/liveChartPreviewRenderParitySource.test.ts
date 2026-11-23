// =============================================================================
// FILE: liveChartPreviewRenderParitySource.test.ts
//
// Tests that a "divided" chart pane looks the same as the main chart. When the user splits the
// chart into several chart windows, each extra pane is a live chart preview: a smaller chart in
// its own WebView (a small built-in browser), drawn with the Lightweight Charts library. In this
// "full chart parity" mode it must copy the main chart:
// the same candle drawing code, colors, Renko and Area styles, scale margins and gestures, price
// axis text, axis frame lines, live price color, volume pane and time labels.
//
// How it checks: it reads the preview source files (phone and web), the preview scripts, and some
// main chart files as text, and searches for exact code patterns. Nothing is run.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text, starting from the project root folder.
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// The preview loads the app's own candle drawing script and creates candles with it, instead of
// the library's built-in candles, which look slightly different.
test('divided native charts use the same custom candle renderer as the full chart', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  assert.match(previewSource, /RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS/);
  assert.match(
    previewSource,
    /<script>\$\{RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS\}<\/script>/,
  );

  assert.match(previewSource, /window\.addRTX5CustomCandlestickSeries\(chart, \{/);
  assert.doesNotMatch(
    previewSource,
    /chart\.addSeries\(LightweightCharts\.CandlestickSeries/,
  );
});

// Candle see-through levels (for up and down candles) use the shared main chart values, in both
// places where candles are set up. Body, border and wick colors are wired the same way as the main
// chart, including the hollow candle style (empty bodies).
test('divided candles use the full-chart opacity and resolved color wiring', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  // Count the uses: each opacity value must appear exactly twice (create and update).
  assert.equal(
    (previewSource.match(/candleOpacity: \$\{CHART_CANDLE_RENDER_OPACITY\}/g) ?? []).length,
    2,
  );

  assert.equal(
    (
      previewSource.match(
        /bearishCandleOpacity: \$\{CHART_BEARISH_CANDLE_RENDER_OPACITY\}/g,
      ) ?? []
    ).length,
    2,
  );

  // Color wiring: hollow candles use the hollow body color, other parts use the up/down colors.
  assert.match(
    previewSource,
    /bodyUpColor: chartType === 'hollow' \? hollowBody : cUp,[\s\S]*bodyDownColor: chartType === 'hollow' \? hollowBody : cDown,[\s\S]*borderUpColor: cUp,[\s\S]*borderDownColor: cDown,[\s\S]*wickUpColor: cUp,[\s\S]*wickDownColor: cDown/,
  );
});

// Renko is a chart type made of equal-size "bricks" instead of time-based candles. Every preview
// (shared code, phone and web) turns candles into bricks first, draws them with the candle drawer,
// and hides wicks for Renko.
test('Renko uses transformed bricks and the wickless custom renderer in every preview', () => {
  const sharedSource = readSource('src/features/chart/preview/chartPreviewShared.ts');
  const nativeSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const webSource = readSource('src/features/chart/preview/LiveChartPreview.web.tsx');

  // Shared preview code: Renko candles are turned into bricks first, and Renko is drawn like
  // candles.
  assert.match(
    sharedSource,
    /chartType === 'renko'[\s\S]*buildRenkoBricks\(candles, \{ brickSize: renkoBrickSize \}\)/,
  );

  assert.match(
    sharedSource,
    /chartType === 'candles' \|\| chartType === 'hollow' \|\| chartType === 'renko'/,
  );

  // Phone and web previews: Renko uses the candle drawer, with wicks hidden.
  assert.match(
    nativeSource,
    /chartType === 'candles' \|\| chartType === 'hollow' \|\| chartType === 'renko'/,
  );

  assert.match(nativeSource, /wickVisible: chartType !== 'renko'/);
  assert.match(
    webSource,
    /chartType === 'candles' \|\| chartType === 'hollow' \|\| chartType === 'renko'/,
  );

  assert.match(webSource, /wickVisible: chartType !== 'renko'/);
});

// Area charts use only close prices. The line color follows the price direction, and the fill
// fades from 32% to 4% strength, with the main chart line width. This is checked for the first
// draw and for later color updates, on phone and web.
test('Area uses close-value data and a themed gradient in every preview', () => {
  const sharedSource = readSource('src/features/chart/preview/chartPreviewShared.ts');
  const nativeSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const webSource = readSource('src/features/chart/preview/LiveChartPreview.web.tsx');

  // Shared code: Area uses the same close-price data as the Line chart.
  assert.match(sharedSource, /chartType === 'line' \|\| chartType === 'area'/);

  // Phone preview: the area color follows the price direction; the first draw and later updates
  // both use the themed fill.
  assert.match(
    nativeSource,
    /resolveAreaChartDirection\(previewCandles\)[\s\S]*lineBody: chartType === 'area' \? areaChartColor : colors\.lineBody/,
  );

  assert.match(
    nativeSource,
    /chartType === 'area'[\s\S]*chart\.addSeries\(LightweightCharts\.AreaSeries, \{[\s\S]*lineColor: lineColor,[\s\S]*topColor: hexToRgba\(lineColor, 0\.32\),[\s\S]*bottomColor: hexToRgba\(lineColor, 0\.04\),[\s\S]*lineWidth: \$\{CHART_AREA_LINE_WIDTH\},[\s\S]*lineType: LightweightCharts\.LineType\.Simple/,
  );

  assert.match(
    nativeSource,
    /chartType === 'area'[\s\S]*series\.applyOptions\(\{[\s\S]*lineColor: lineColor,[\s\S]*topColor: hexToRgba\(lineColor, 0\.32\),[\s\S]*bottomColor: hexToRgba\(lineColor, 0\.04\)/,
  );

  // Web preview: the same area color, fill and line settings.
  assert.match(
    webSource,
    /resolveAreaChartDirection\(previewCandles\)[\s\S]*chartType === 'area'[\s\S]*const areaLineColor = areaChartColorRef\.current;[\s\S]*chart\.addSeries\(AreaSeries, \{[\s\S]*lineColor: areaLineColor,[\s\S]*topColor: withAlpha\(areaLineColor, 0\.32\),[\s\S]*bottomColor: withAlpha\(areaLineColor, 0\.04\),[\s\S]*lineWidth: CHART_AREA_LINE_WIDTH,[\s\S]*lineType: LineType\.Simple/,
  );

  assert.match(
    webSource,
    /chartType !== 'area' \|\| !seriesRef\.current[\s\S]*seriesRef\.current\.applyOptions\(\{[\s\S]*lineColor: areaChartColor,[\s\S]*topColor: withAlpha\(areaChartColor, 0\.32\),[\s\S]*bottomColor: withAlpha\(areaChartColor, 0\.04\)/,
  );
});

// In divided mode the preview uses the main chart's bar width and right gap, the same scroll and
// zoom settings (vertical drag is handled by the price-scale script instead), the same top and
// bottom margins, and opens on the most recent candles. A stand-alone preview fits all candles.
// The price-scale script must hold the MT5-style gesture functions.
test('divided panes use normal chart scale margins, controls, and recent viewport', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const priceScaleSource = readSource(
    'src/features/chart/preview/liveChartPreviewPriceScaleScript.ts',
  );

  // Bar width and right gap: main chart values in divided mode, compact values otherwise.
  assert.match(previewSource, /fullChartParity \? CHART_DEFAULT_TIME_SCALE_BAR_SPACING : 13/);
  assert.match(previewSource, /fullChartParity[\s\S]*CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET/);

  // Scroll and zoom settings in divided mode: no vertical touch drag and no price-axis drag.
  assert.match(
    previewSource,
    /handleScroll: fullChartParity \? \{[\s\S]*horzTouchDrag: true,[\s\S]*vertTouchDrag: false/,
  );

  assert.match(
    previewSource,
    /handleScale: fullChartParity \? \{[\s\S]*pinch: true,[\s\S]*axisPressedMouseMove: \{ time: true, price: false \}/,
  );

  // Margins: reserve 28% bottom margin when volume is visible so candles stay above volume bars.
  assert.match(
    previewSource,
    /top: previewShowsVolumePane \? 0\.05 : \(fullChartParity \? 0 : 0\.08\),[\s\S]*previewShowsVolumePane \? 0\.28 : \(fullChartParity \? 0 : 0\.08\)/,
  );

  // Divided mode opens on the most recent candles; a stand-alone preview fits all candles.
  assert.match(
    previewSource,
    /if \(window\._fullChartParity\) \{[\s\S]*applyPreviewRecentViewport\(window\._lastChartData\.length\);[\s\S]*\} else \{[\s\S]*fitContent/,
  );

  // The preview loads the price-scale gesture script, and that script has the axis zoom, body pan,
  // glide (keeps moving after the finger lifts) and reset functions.
  assert.match(previewSource, /LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT/);
  assert.match(priceScaleSource, /resolveMt5PriceScaleDragRange/);
  assert.match(priceScaleSource, /function beginPreviewAxisPriceScaleGesture/);
  assert.match(priceScaleSource, /function beginPreviewBodyPricePan/);
  assert.match(priceScaleSource, /function startPreviewPriceScaleGlide/);
  assert.match(priceScaleSource, /function resetPreviewPriceScale/);
  assert.match(previewSource, /shouldSuppressPreviewPaneTap/);
});

// The shared label size is 17 pixels high, 12 pixel font, medium weight. The preview's own price
// axis script uses these shared values (no shadow), and so does the main chart page.
test('divided price-axis labels use the full chart typography contract', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const axisSource = readSource(
    'src/features/chart/preview/liveChartPreviewRightPriceAxisScript.ts',
  );

  const fullChartSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const typographySource = readSource('src/features/chart/chartPriceScaleTypography.ts');

  // The shared typography values themselves must not change.
  assert.match(
    typographySource,
    /CHART_PRICE_SCALE_LABEL_HEIGHT = 17[\s\S]*CHART_PRICE_SCALE_LABEL_FONT_SIZE = 12[\s\S]*CHART_PRICE_SCALE_LABEL_FONT_WEIGHT = '500'/,
  );

  // The preview loads the axis script and installs it only in divided mode; the script uses the
  // shared values for its labels.
  assert.match(previewSource, /LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT/);
  assert.match(previewSource, /window\._fullChartParity && typeof installPreviewRightPriceAxis/);
  assert.match(axisSource, /PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT = \$\{CHART_PRICE_SCALE_LABEL_HEIGHT\}/);
  assert.match(axisSource, /PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_SIZE = \$\{CHART_PRICE_SCALE_LABEL_FONT_SIZE\}/);
  assert.match(axisSource, /PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_WEIGHT = '\$\{CHART_PRICE_SCALE_LABEL_FONT_WEIGHT\}'/);
  assert.match(axisSource, /label\.style\.fontSize = PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_SIZE \+ 'px'/);
  assert.match(axisSource, /label\.style\.fontWeight = PREVIEW_RIGHT_PRICE_AXIS_LABEL_FONT_WEIGHT/);
  assert.match(axisSource, /label\.style\.lineHeight = PREVIEW_RIGHT_PRICE_AXIS_LABEL_HEIGHT \+ 'px'/);
  assert.match(axisSource, /label\.style\.textShadow = 'none'/);

  // The main chart page uses the same shared font size and weight.
  assert.match(fullChartSource, /RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_SIZE = \$\{CHART_PRICE_SCALE_LABEL_FONT_SIZE\}/);
  assert.match(fullChartSource, /RIGHT_PRICE_SCALE_FALLBACK_LABEL_FONT_WEIGHT = '\$\{CHART_PRICE_SCALE_LABEL_FONT_WEIGHT\}'/);
});

// The preview draws its own three frame lines (top, right, bottom; no left) with the shared theme
// colors, can clear and refresh them, and hides the library's own border lines in divided mode.
// The shared line width and colors must keep their values.
test('divided panes recreate the retained chart top, right, and bottom axis frame', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const dividerSource = readSource(
    'src/features/chart/preview/liveChartPreviewAxisDividerScript.ts',
  );

  const constantsSource = readSource('src/features/chart/ChartScreen.constants.ts');

  // The preview embeds the frame script and picks the frame color from the theme.
  assert.match(previewSource, /LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT/);
  assert.match(previewSource, /\$\{LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT\}/);
  assert.match(
    previewSource,
    /axisDivider: isDark[\s\S]*CHART_AXIS_DIVIDER_DARK_COLOR[\s\S]*CHART_AXIS_DIVIDER_LIGHT_COLOR/,
  );

  assert.match(previewSource, /window\._fullChartParity && typeof installPreviewAxisDividers/);
  assert.match(previewSource, /typeof clearPreviewAxisDividers === 'function'/);
  assert.match(previewSource, /typeof schedulePreviewAxisDividersRefresh === 'function'/);

  // The library's own axis borders are hidden in divided mode (in both places they are set).
  assert.equal((previewSource.match(/borderVisible: !fullChartParity/g) ?? []).length, 2);

  // Top, right and bottom lines exist; there is no left line.
  assert.match(dividerSource, /rtx5-preview-axis-divider-top/);
  assert.match(dividerSource, /rtx5-preview-axis-divider-right/);
  assert.match(dividerSource, /rtx5-preview-axis-divider-bottom/);
  assert.doesNotMatch(dividerSource, /rtx5-preview-axis-divider-left/);

  // Shared frame line width and colors.
  assert.match(
    constantsSource,
    /CHART_AXIS_DIVIDER_STROKE_WIDTH = 1[\s\S]*CHART_AXIS_DIVIDER_DARK_COLOR = 'rgba\(148,163,184,0\.38\)'[\s\S]*CHART_AXIS_DIVIDER_LIGHT_COLOR = '#CBD5E1'/,
  );
});

// The live price color comes from the shared color function (also used by the countdown badge),
// not from the first line in the list. In divided mode, volume bars use the candle body size, and
// the volume area sits at the bottom of the pane like on the main chart.
test('divided live price color and lower pane follow the normal chart candle contract', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');

  assert.match(previewSource, /resolvePreviewLivePriceColor\(\{/);
  assert.match(
    previewSource,
    /setPreviewCandleCountdown\([\s\S]*\$\{JSON\.stringify\(liveColor\)\}/,
  );

  assert.doesNotMatch(previewSource, /lines\[0\]\?\.color/);

  // Volume bars use the shared custom volume renderer (columns/spikes) inside the bottom 13%
  // behind the main price series, reading real tick/real display volume.
  const volumeWebViewSource = readSource(
    'src/domain/candles/rendering/customVolumeSeriesWebView.ts',
  );
  assert.match(previewSource, /RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS/);
  assert.match(previewSource, /addRTX5CustomVolumeSeries/);
  assert.match(previewSource, /getDisplayVolume/);
  assert.match(volumeWebViewSource, /scaleMargins: \{ top: 0\.87, bottom: 0 \}/);
});

// The time label functions are given to the chart when it is created. Intraday labels show day,
// month and time. Only UTC date functions are used, so the phone's time zone cannot shift labels.
test('divided time axis installs UTC date and time formatters before chart creation', () => {
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const formatterSource = readSource(
    'src/features/chart/preview/liveChartPreviewTimeAxisScript.ts',
  );

  // The time label script is loaded and its functions are passed in before the chart is created.
  assert.match(previewSource, /LIVE_CHART_PREVIEW_TIME_AXIS_SCRIPT/);
  assert.match(
    previewSource,
    /tickMarkFormatter: formatPreviewChartTickMark[\s\S]*timeFormatter: formatPreviewChartTime[\s\S]*LightweightCharts\.createChart/,
  );

  // Intraday ticks show day, month and time.
  assert.match(
    formatterSource,
    /tickMarkType === 3 \|\| tickMarkType === 4[\s\S]*day \+ ' ' \+ month \+ ' ' \+ hours \+ ':' \+ minutes/,
  );

  // Only UTC date parts are used, never the phone's local time parts.
  assert.match(formatterSource, /getUTCDate\(\)/);
  assert.match(formatterSource, /getUTCMonth\(\)/);
  assert.match(formatterSource, /getUTCHours\(\)/);
  assert.match(formatterSource, /getUTCMinutes\(\)/);
  assert.match(formatterSource, /getUTCFullYear\(\)/);
  assert.doesNotMatch(
    formatterSource,
    /\.getDate\(\)|\.getMonth\(\)|\.getHours\(\)|\.getMinutes\(\)|\.getFullYear\(\)/,
  );
});
