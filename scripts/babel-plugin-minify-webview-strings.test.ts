import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const babel = require('@babel/core') as {
  transformSync: (
    code: string,
    options: Record<string, unknown>,
  ) => { code?: string | null } | null;
};

import {
  PRECOMPACTED_WEBVIEW_HTML_MARKER,
  compactWebViewHtml,
  isPrecompactedWebViewHtml,
} from '../src/features/chart/rendering/compactWebViewHtml';
import {
  CH_HTML,
  buildChartWebViewHtml,
  releaseCachedChartWebViewHtml,
} from '../src/features/chart/rendering/ChartWebViewHtml';
import * as CHART_CONSTANTS from '../src/features/chart/ChartScreen.constants';
import { CHART_CANDLE_COUNTDOWN_FIXED_SECONDS } from '../src/features/chart/chartCandleCountdown';
import * as PRICE_TYPOGRAPHY from '../src/features/chart/chartPriceScaleTypography';
import * as MT5_GESTURE from '../src/features/chart/mt5PriceScaleGesture';
import { VALUE_BASED_PRICE_WEBVIEW_JS } from '../src/utils/backendPrice';
import { LIGHTWEIGHT_CHARTS_JS } from '../src/features/chart/rendering/lightweightChartsBundle';
import { RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS } from '../src/domain/candles/rendering/customCandlestickSeriesWebView';
import { RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS } from '../src/domain/candles/rendering/customVolumeSeriesWebView';
import { POSITION_CONTROLS_WEBVIEW_JS } from '../src/features/chart/rendering/positionControlsScript';
import { ENHANCED_DRAWING_TOOLS_JS } from '../src/features/chart/plugins/enhancedDrawingToolsString';
import { ENHANCED_DRAWING_TOOLS_RUNTIME_JS } from '../src/features/chart/drawingTools/runtime';
import { LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT } from '../src/features/chart/preview/liveChartPreviewPriceScaleScript';
import { LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT } from '../src/features/chart/preview/liveChartPreviewRightPriceAxisScript';
import { LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT } from '../src/features/chart/preview/liveChartPreviewAxisDividerScript';
import { LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT } from '../src/features/chart/preview/liveChartPreviewTradeOverlayScript';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const minifyWebViewStringsPlugin = require('./babel-plugin-minify-webview-strings');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const babelConfigFactory = require('../babel.config.js');

const NON_ASCII_RE = /[^\x00-\x7F]/;

function transformWithPlugin(relativePath: string, force = true): string {
  const fullPath = resolve(process.cwd(), relativePath);
  const source = readFileSync(fullPath, 'utf8');
  const out = babel.transformSync(source, {
    filename: fullPath,
    babelrc: false,
    configFile: false,
    presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]],
    plugins: force ? [[minifyWebViewStringsPlugin, { force: true }]] : [],
  });
  assert.ok(out && typeof out.code === 'string', `Babel transform failed for ${relativePath}`);
  return out.code;
}

function evaluateTransformedModule(
  relativePath: string,
  code: string,
  deps: Record<string, unknown>,
): Record<string, unknown> {
  const fullPath = resolve(process.cwd(), relativePath);
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: (id: string) => {
      if (id in deps) return deps[id];
      if (id.startsWith('@babel/runtime/')) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require(id);
      }
      throw new Error(`Unexpected require("${id}") in ${relativePath}`);
    },
    __DEV__: false,
    process,
    console,
  };
  vm.runInNewContext(code, sandbox, { filename: fullPath });
  return mod.exports;
}

test('Babel esbuild plugin minifies real ChartWebViewHtml, enhancedDrawingToolsString, and liveChartPreviewPriceScaleScript cleanly', () => {
  // 1. Minify REAL liveChartPreviewPriceScaleScript.ts
  const priceScaleCode = transformWithPlugin(
    'src/features/chart/preview/liveChartPreviewPriceScaleScript.ts',
    true,
  );
  const priceScaleExports = evaluateTransformedModule(
    'src/features/chart/preview/liveChartPreviewPriceScaleScript.ts',
    priceScaleCode,
    {
      '../ChartScreen.constants': CHART_CONSTANTS,
      '../mt5PriceScaleGesture': MT5_GESTURE,
    },
  );
  const minifiedPriceScaleJs = String(priceScaleExports.LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT);
  const priceScaleReductionPct =
    ((LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT.length - minifiedPriceScaleJs.length) /
      LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT.length) *
    100;
  assert.ok(
    priceScaleReductionPct >= 25,
    `Expected >=25% reduction on liveChartPreviewPriceScaleScript, got ${priceScaleReductionPct.toFixed(1)}% (${LIVE_CHART_PREVIEW_PRICE_SCALE_SCRIPT.length} -> ${minifiedPriceScaleJs.length})`,
  );
  assert.equal(NON_ASCII_RE.test(minifiedPriceScaleJs), false, 'minified price scale JS must be pure ASCII');
  assert.doesNotThrow(
    () => new Function(minifiedPriceScaleJs),
    'minified liveChartPreviewPriceScaleScript must parse cleanly via new Function',
  );

  // 2. Minify REAL enhancedDrawingToolsString.ts
  const drawingCode = transformWithPlugin(
    'src/features/chart/plugins/enhancedDrawingToolsString.ts',
    true,
  );
  const drawingExports = evaluateTransformedModule(
    'src/features/chart/plugins/enhancedDrawingToolsString.ts',
    drawingCode,
    {
      '../drawingTools/runtime': {
        ENHANCED_DRAWING_TOOLS_RUNTIME_JS,
      },
      '../../../utils/backendPrice': {
        VALUE_BASED_PRICE_WEBVIEW_JS,
      },
    },
  );
  const minifiedDrawingJs = String(drawingExports.ENHANCED_DRAWING_TOOLS_JS);
  // Compare the non-runtime portion (enhancedDrawingToolsString.ts itself) so runtime mock doesn't dilute measurement
  const drawingBaseRawLen =
    ENHANCED_DRAWING_TOOLS_JS.length - ENHANCED_DRAWING_TOOLS_RUNTIME_JS.length;
  const drawingBaseMinLen =
    minifiedDrawingJs.length - ENHANCED_DRAWING_TOOLS_RUNTIME_JS.length;
  const drawingReductionPct = ((drawingBaseRawLen - drawingBaseMinLen) / drawingBaseRawLen) * 100;
  assert.ok(
    drawingReductionPct >= 25,
    `Expected >=25% reduction on enhancedDrawingToolsString core, got ${drawingReductionPct.toFixed(1)}% (${drawingBaseRawLen} -> ${drawingBaseMinLen})`,
  );
  assert.equal(NON_ASCII_RE.test(minifiedDrawingJs), false, 'minified drawing tools JS must be pure ASCII');
  assert.doesNotThrow(
    () => new Function(minifiedDrawingJs),
    'minified enhancedDrawingToolsString must parse cleanly via new Function',
  );

  // 3. Minify REAL ChartWebViewHtml.ts
  const chartHtmlCode = transformWithPlugin(
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    true,
  );
  const chartHtmlExports = evaluateTransformedModule(
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    chartHtmlCode,
    {
      './positionControlsScript': { POSITION_CONTROLS_WEBVIEW_JS },
      '../../../utils/backendPrice': { VALUE_BASED_PRICE_WEBVIEW_JS },
      './lightweightChartsBundle': { LIGHTWEIGHT_CHARTS_JS },
      '../../../domain/candles/rendering/customCandlestickSeriesWebView': {
        RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS,
      },
      '../../../domain/candles/rendering/customVolumeSeriesWebView': {
        RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS,
      },
      '../plugins/enhancedDrawingToolsString': {
        ENHANCED_DRAWING_TOOLS_JS: minifiedDrawingJs,
      },
      '../ChartScreen.constants': CHART_CONSTANTS,
      '../chartCandleCountdown': { CHART_CANDLE_COUNTDOWN_FIXED_SECONDS },
      '../mt5PriceScaleGesture': MT5_GESTURE,
      '../chartPriceScaleTypography': PRICE_TYPOGRAPHY,
      '../../../utils/memoryPressure': {
        registerMemoryPressureListener: () => () => {},
      },
    },
  );

  assert.equal(typeof chartHtmlExports.buildChartWebViewHtml, 'function');
  const minifiedChHtml = String((chartHtmlExports.buildChartWebViewHtml as () => string)());
  assert.equal(
    String(chartHtmlExports.CH_HTML),
    minifiedChHtml,
    'lazy CH_HTML getter must return the exact same minified HTML as buildChartWebViewHtml()',
  );

  // Compare ChartWebViewHtml.ts own HTML+CSS+JS (excluding the external injected scripts)
  const externalInjectedBytes =
    LIGHTWEIGHT_CHARTS_JS.length +
    ENHANCED_DRAWING_TOOLS_JS.length +
    POSITION_CONTROLS_WEBVIEW_JS.length +
    RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS.length +
    RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS.length +
    VALUE_BASED_PRICE_WEBVIEW_JS.length +
    MT5_GESTURE.MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS.length;
  const externalMinifiedBytes =
    LIGHTWEIGHT_CHARTS_JS.length +
    minifiedDrawingJs.length +
    POSITION_CONTROLS_WEBVIEW_JS.length +
    RTX5_CUSTOM_CANDLESTICK_SERIES_WEBVIEW_JS.length +
    RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS.length +
    VALUE_BASED_PRICE_WEBVIEW_JS.length +
    MT5_GESTURE.MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS.length;
  const ownRawBytes = CH_HTML.length - externalInjectedBytes;
  const ownMinBytes = minifiedChHtml.length - externalMinifiedBytes;
  const ownReductionPct = ((ownRawBytes - ownMinBytes) / ownRawBytes) * 100;

  assert.ok(
    ownReductionPct >= 35,
    `Expected >=35% reduction on ChartWebViewHtml own HTML/CSS/JS, got ${ownReductionPct.toFixed(1)}% (${(ownRawBytes / 1024).toFixed(1)} KB -> ${(ownMinBytes / 1024).toFixed(1)} KB)`,
  );
  assert.ok(
    CH_HTML.length - minifiedChHtml.length > 350_000,
    `Expected >350 KB total savings on CH_HTML, saved ${((CH_HTML.length - minifiedChHtml.length) / 1024).toFixed(1)} KB`,
  );

  // Pure ASCII check (critical for Hermes 1-byte ASCII string storage)
  assert.equal(NON_ASCII_RE.test(minifiedChHtml), false, 'minified CH_HTML must be 100% pure ASCII');

  // Every <script> block in minified CH_HTML must parse cleanly via new Function(...)
  const scriptBlocks = [...minifiedChHtml.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptBlocks.length >= 6, `Expected >=6 <script> blocks, found ${scriptBlocks.length}`);
  scriptBlocks.forEach((match, idx) => {
    assert.doesNotThrow(
      () => new Function(match[1]),
      `Minified CH_HTML <script> block #${idx} must parse cleanly via new Function(...)`,
    );
  });

  // Precompacted marker must trigger O(1) pass-through in compactWebViewHtml()
  assert.equal(
    minifiedChHtml.startsWith(PRECOMPACTED_WEBVIEW_HTML_MARKER),
    true,
    'minified HTML must start with <!--RTX5_PRECOMPACTED-->',
  );
  assert.equal(isPrecompactedWebViewHtml(minifiedChHtml), true);

  const t0 = performance.now();
  const compacted = compactWebViewHtml(minifiedChHtml);
  const elapsedMs = performance.now() - t0;
  assert.equal(
    compacted,
    minifiedChHtml,
    'compactWebViewHtml must return precompacted HTML untouched by reference',
  );
  assert.ok(
    elapsedMs < 5,
    `Expected O(1) pass-through in <5ms, took ${elapsedMs.toFixed(3)}ms`,
  );
});

test('Babel plugin falls back safely on invalid inline JS and obeys env activation flags', () => {
  // Invalid JS inside <script> falls back to compactInlineJs instead of failing the build
  const fallback = minifyWebViewStringsPlugin.minifyHtmlTemplateQuasis([
    '<!DOCTYPE html><html><head><style>body { color: red; /* comment */ }</style></head><body><script>\n  // comment\n  var x = @@@invalid_syntax;\n</script></body></html>',
  ]);
  assert.ok(fallback && fallback.quasis.length === 1);
  assert.match(fallback.quasis[0], /^<!--RTX5_PRECOMPACTED-->/);
  assert.match(fallback.quasis[0], /<style>body\{color:red\}<\/style>/);
  assert.match(fallback.quasis[0], /var x = @@@invalid_syntax;/);
  assert.doesNotMatch(fallback.quasis[0], /\/\/ comment/);

  // Activation flag matrix
  const env = process.env as Record<string, string | undefined>;
  const savedEnv = {
    NODE_ENV: env.NODE_ENV,
    RTX5_MINIFY_WEBVIEW_STRINGS: env.RTX5_MINIFY_WEBVIEW_STRINGS,
  };
  try {
    delete env.RTX5_MINIFY_WEBVIEW_STRINGS;
    env.NODE_ENV = 'production';
    assert.equal(minifyWebViewStringsPlugin.isMinificationEnabled({}), true);

    env.NODE_ENV = 'development';
    assert.equal(minifyWebViewStringsPlugin.isMinificationEnabled({}), false);

    env.RTX5_MINIFY_WEBVIEW_STRINGS = '1';
    assert.equal(minifyWebViewStringsPlugin.isMinificationEnabled({}), true);

    env.NODE_ENV = 'production';
    env.RTX5_MINIFY_WEBVIEW_STRINGS = '0';
    assert.equal(minifyWebViewStringsPlugin.isMinificationEnabled({}), false);
  } finally {
    if (savedEnv.NODE_ENV === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = savedEnv.NODE_ENV;
    if (savedEnv.RTX5_MINIFY_WEBVIEW_STRINGS === undefined) {
      delete env.RTX5_MINIFY_WEBVIEW_STRINGS;
    } else {
      env.RTX5_MINIFY_WEBVIEW_STRINGS = savedEnv.RTX5_MINIFY_WEBVIEW_STRINGS;
    }
  }

  // babel.config.js uses api.cache.using and keeps react-native-reanimated/plugin strictly LAST
  let cacheKeyFn: (() => string) | null = null;
  const cfg = babelConfigFactory({
    cache: {
      using(fn: () => string) {
        cacheKeyFn = fn;
      },
    },
  });
  assert.ok(cacheKeyFn, 'babel.config.js must use api.cache.using(...)');
  assert.ok(Array.isArray(cfg.plugins) && cfg.plugins.length >= 2);
  assert.equal(
    cfg.plugins[cfg.plugins.length - 1],
    'react-native-reanimated/plugin',
    'react-native-reanimated/plugin must remain strictly the LAST Babel plugin',
  );
  assert.ok(
    cfg.plugins.some(
      (entry: unknown) =>
        typeof entry === 'string' && entry.includes('babel-plugin-minify-webview-strings'),
    ),
    'babel.config.js must register babel-plugin-minify-webview-strings before reanimated',
  );
});

test('ChartWebViewHtml exposes lazy buildChartWebViewHtml and releaseCachedChartWebViewHtml alongside CH_HTML', () => {
  const built = buildChartWebViewHtml();
  assert.equal(built, CH_HTML);
  assert.equal(NON_ASCII_RE.test(built), false, 'buildChartWebViewHtml output must be 100% pure ASCII');
  releaseCachedChartWebViewHtml();
  assert.equal(CH_HTML, built, 'CH_HTML getter must rebuild cleanly after cache release');
});

test('LiveChartPreview boots lightweight HTML, lazy-injects drawing tools per generation, and runs one unified RAF across all 3 overlay scripts', () => {
  const previewSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/preview/LiveChartPreview.native.tsx'),
    'utf8',
  );

  // Guardrails: androidLayerType="none" preserved, always boots lightweight HTML, tracks injection per generation
  assert.match(previewSource, /androidLayerType="none"/);
  assert.match(previewSource, /const drawingToolsInjectedForGenRef = useRef<number>\(-1\);/);
  assert.match(previewSource, /html: getLightweightPreviewHtml\(\)/);
  assert.doesNotMatch(
    previewSource,
    /html: needsDrawingTools \? getPreviewHtml\(\) : getLightweightPreviewHtml\(\)/,
  );
  assert.match(previewSource, /window\.__rtx5SchedulePreviewFrame = function\(taskKey, fn\)/);

  // Verify the unified RAF dispatcher executes rightPriceAxis + axisDividers + tradeOverlay in ONE RAF callback
  const dispatcherMatch = previewSource.match(
    /\(function\(\) \{\s*var pendingTasks = Object\.create\(null\);[\s\S]*?window\.__rtx5CancelPreviewFrame = function\(taskKey\)[\s\S]*?\}\)\(\);/,
  );
  assert.ok(dispatcherMatch, 'Unified preview RAF dispatcher must exist in LiveChartPreview.native.tsx');

  let rafScheduleCount = 0;
  const rafQueue: Array<() => void> = [];
  const win: Record<string, any> = {
    _fullChartParity: true,
    _lastChartData: [{ time: 1, open: 100, high: 110, low: 95, close: 105 }],
    _previewDisplayDecimals: 2,
    _customColors: { axisDivider: '#CBD5E1' },
  };

  class MiniEl {
    style: Record<string, string> = {};
    children: MiniEl[] = [];
    parentNode: MiniEl | null = null;
    className = '';
    nodeName: string;
    textContent = '';
    clientWidth = 400;
    clientHeight = 300;
    constructor(tag = 'DIV') {
      this.nodeName = tag;
    }
    get childNodes() {
      return this.children;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    appendChild(child: MiniEl) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child: MiniEl, before: MiniEl | null) {
      child.parentNode = this;
      const idx = before ? this.children.indexOf(before) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    removeChild(child: MiniEl) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    addEventListener() {}
    removeEventListener() {}
    setAttribute() {}
  }

  const chartHost = new MiniEl();
  const priceScale = {
    getVisibleRange: () => ({ from: 90, to: 120 }),
    options: () => ({ invertScale: false }),
    width: () => 62,
  };
  const timeScale = {
    height: () => 20,
    subscribeVisibleLogicalRangeChange: () => {},
    unsubscribeVisibleLogicalRangeChange: () => {},
  };
  const chart = {
    options: () => ({ layout: { background: { color: '#FFFFFF' }, textColor: '#0F172A' } }),
    priceScale: () => priceScale,
    timeScale: () => timeScale,
  };
  const series = {
    coordinateToPrice: (y: number) => 120 - (y / 280) * 30,
    priceToCoordinate: (price: number) => ((120 - price) / 30) * 280,
  };
  const sandbox: Record<string, any> = {
    Math,
    Number,
    Object,
    String,
    Array,
    isFinite,
    chart,
    chartHost,
    series,
    window: win,
    document: { createElement: (tag: string) => new MiniEl(tag.toUpperCase()) },
    getPreviewRightPriceScaleApi: () => priceScale,
    normalizePreviewPriceScaleRange: (r: { from: number; to: number } | null) =>
      r && Number.isFinite(r.from) && Number.isFinite(r.to)
        ? r.from < r.to
          ? r
          : { from: r.to, to: r.from }
        : null,
    resolvePreviewPriceScaleHostMetrics: () => ({
      axisLeft: 338,
      axisRight: 400,
      axisWidth: 62,
      height: 300,
      left: 0,
      top: 0,
      width: 400,
    }),
    requestAnimationFrame: (cb: () => void) => {
      rafScheduleCount += 1;
      rafQueue.push(cb);
      return rafScheduleCount;
    },
    cancelAnimationFrame: () => {},
  };

  vm.runInNewContext(
    [
      dispatcherMatch[0],
      LIVE_CHART_PREVIEW_RIGHT_PRICE_AXIS_SCRIPT,
      LIVE_CHART_PREVIEW_AXIS_DIVIDER_SCRIPT,
      LIVE_CHART_PREVIEW_TRADE_OVERLAY_SCRIPT,
    ].join('\n;\n'),
    sandbox,
  );

  // Schedule ALL 3 layers multiple times before flushing -> must schedule exactly ONE RAF!
  win.schedulePreviewRightPriceAxisRefresh();
  win.schedulePreviewRightPriceAxisRefresh();
  win.schedulePreviewAxisDividersRefresh();
  win.schedulePreviewAxisDividersRefresh();
  win.setPreviewTradeOverlayLines([
    { id: 'open-1', price: 105, color: '#2962FF', title: 'BUY 0.01', labelPlacement: 'line' },
  ]);
  win.schedulePreviewTradeOverlayRefresh();

  assert.equal(
    rafScheduleCount,
    1,
    `All 3 preview overlay scripts must coalesce into ONE single-flight RAF, got ${rafScheduleCount}`,
  );
  assert.equal(rafQueue.length, 1);

  rafQueue.shift()?.();

  // All 3 DOM layers painted in that single frame
  assert.ok(
    chartHost.children.some((c) => c.className === 'rtx5-preview-right-price-axis'),
    'right price axis layer must render in unified frame',
  );
  assert.ok(
    chartHost.children.some((c) => c.className === 'rtx5-preview-axis-dividers'),
    'axis dividers layer must render in unified frame',
  );
  assert.ok(
    chartHost.children.some((c) => c.className === 'rtx5-preview-trade-overlay-layer'),
    'trade overlay layer must render in unified frame',
  );
});
