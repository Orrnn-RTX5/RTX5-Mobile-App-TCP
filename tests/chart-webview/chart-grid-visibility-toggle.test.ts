import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  CHART_GRID_DASH_PATTERN,
  CHART_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET,
  CHART_GRID_HORIZONTAL_LINE_COUNT,
  CHART_GRID_HORIZONTAL_SPACING,
  CHART_GRID_STROKE_WIDTH,
  CHART_GRID_VERTICAL_SPACING,
} from '../../src/features/chart/ChartScreen.constants';
import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';
import { SUPPORTED_LANGUAGES, translate } from '../../src/i18n/translations';
import { extractFunctionBody } from '../support/chartSourceTestUtils';

/**
 * "Chart without grid": the Chart 3-dot menu hides/restores the grid through
 * the shared `showGrid` preference, and the WebView applies that in place —
 * no chart rebuild, so the trader keeps their scroll position and zoom.
 */

const nativeSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
  'utf8',
);

const DARK_GRID = 'rgba(255,255,255,0.18)';
const LIGHT_GRID = 'rgba(0,0,0,0.09)';

type FakeNode = {
  tagName: string;
  style: Record<string, string>;
  attributes: Record<string, string>;
  children: FakeNode[];
  parentNode: FakeNode | null;
  textContent: string;
  setAttribute: (name: string, value: unknown) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  appendChild: (child: FakeNode) => FakeNode;
  querySelectorAll: (tagName: string) => FakeNode[];
};

function createNode(tagName: string): FakeNode {
  const node = {
    tagName,
    style: {} as Record<string, string>,
    attributes: {} as Record<string, string>,
    children: [] as FakeNode[],
    parentNode: null as FakeNode | null,
    setAttribute(name: string, value: unknown) {
      node.attributes[name] = String(value);
    },
    getAttribute(name: string) {
      return name in node.attributes ? node.attributes[name] : null;
    },
    removeAttribute(name: string) {
      delete node.attributes[name];
    },
    appendChild(child: FakeNode) {
      child.parentNode = node as FakeNode;
      node.children.push(child);
      return child;
    },
    querySelectorAll(selector: string) {
      const matches: FakeNode[] = [];
      const visit = (current: FakeNode) => {
        for (const child of current.children) {
          if (child.tagName === selector) matches.push(child);
          visit(child);
        }
      };

      visit(node as FakeNode);

      return matches;
    },
  };

  // `layer.textContent = ''` is how the WebView empties the SVG grid layer.
  Object.defineProperty(node, 'textContent', {
    get: () => '',
    set: () => {
      node.children.forEach((child) => { child.parentNode = null; });
      node.children = [];
    },
  });

  return node as FakeNode;
}

function harness() {
  const frames = new Map<number, () => void>();
  let frameId = 0;
  const gridLayer = createNode('svg');
  const chartElement = createNode('div');
  const rebuilds: string[] = [];
  const errors: string[] = [];
  const chartOptionWrites: unknown[] = [];

  const context: any = {
    // Grid layer state, exactly as declared at the top of the WebView script.
    movingVerticalGridRaf: 0,
    movingVerticalGridTransformOnlyPending: false,
    movingVerticalGridColor: 'transparent',
    movingVerticalGridVisible: false,
    movingGridVerticalLines: [],
    movingGridHorizontalLines: [],
    movingGridVerticalGroup: null,
    movingGridHorizontalGroup: null,
    movingGridLayerSignature: '',
    movingGridVerticalSignature: '',
    movingGridHorizontalSignature: '',
    MOVING_GRID_HORIZONTAL_LINE_COUNT: CHART_GRID_HORIZONTAL_LINE_COUNT,
    MOVING_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET: CHART_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET,
    MOVING_GRID_HORIZONTAL_SPACING: CHART_GRID_HORIZONTAL_SPACING,
    MOVING_GRID_STROKE_WIDTH: CHART_GRID_STROKE_WIDTH,
    MOVING_VERTICAL_GRID_SPACING: CHART_GRID_VERTICAL_SPACING,
    MOVING_VERTICAL_GRID_DASH_PATTERN: CHART_GRID_DASH_PATTERN,

    // Theme bridge state.
    lastChartBackgroundColor: '#121212',
    lastChartAxisBackgroundColor: '#121212',
    lastChartTextColor: '#FFFFFF',
    lastVolumeCustomColors: {},
    lastInitHostOptions: {
      layout: { background: { color: '#121212' }, textColor: '#FFFFFF' },
      customColors: { grid: DARK_GRID, axisDivider: 'rgba(148,163,184,0.38)' },
    },
    chartAxisDividerColor: 'transparent',
    chartAxisDividerSignature: '',
    periodSeparatorColor: 'transparent',
    rightPriceScaleFallbackBackgroundNode: null,
    rightPriceScaleFallbackLabelNodes: [],

    document: {
      documentElement: createNode('html'),
      body: createNode('body'),
      getElementById: (id: string) => (
        id === 'rtx5-moving-vertical-grid' ? gridLayer : id === 'chart' ? chartElement : null
      ),
      createElementNS: (_namespace: string, tagName: string) => createNode(tagName),
    },
    requestAnimationFrame: (callback: () => void) => {
      frames.set(++frameId, callback);
      return frameId;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),

    // A mounted, idle chart: 360x600 plot area, 8px bars, not being scrolled.
    chart: {
      timeScale: () => ({
        getVisibleLogicalRange: () => ({ from: 0, to: 45 }),
        options: () => ({ barSpacing: 8 }),
        logicalToCoordinate: (logical: number) => logical * 8,
      }),
      applyOptions: (options: unknown) => { chartOptionWrites.push(options); },
      remove: () => { rebuilds.push('chart.remove'); },
    },
    resolvePrimaryPaneMetrics: () => ({ leftAxisWidth: 0, paneWidth: 360, paneHeight: 600 }),
    isHorizontalScrollMotionActive: () => false,

    // Anything that tears the chart down and rebuilds it is recorded.
    initChart: () => { rebuilds.push('initChart'); },
    _doInitChart: () => { rebuilds.push('_doInitChart'); },

    // Collaborators of applyChartVisualTheme that are irrelevant to the grid.
    applyChartLayout: (options: unknown) => options,
    resolveChartBackgroundColor: (options: any) => options?.layout?.background?.color ?? '#121212',
    resolveChartAxisBackgroundColor: (_options: unknown, fallback: string) => fallback,
    resolveChartTextColor: (options: any) => options?.layout?.textColor ?? '#FFFFFF',
    resolveReadableRightPriceScaleFallbackTextColor: (color: string) => color,
    applyChartAxisDividerColor: (color: string) => { context.chartAxisDividerColor = color; },
    applyPeriodSeparatorOptions() {},
    syncVolumeSeriesPresentation() {},
    updateChartPaneBackgroundLayer() {},
    getChartAxisDividerLayer: () => null,
    getPeriodSeparatorLayer: () => null,
    scheduleRightPriceScaleFallbackRefresh() {},
    scheduleChartAxisDividersUpdate() {},
    schedulePeriodSeparatorsUpdate() {},
    postError: (scope: string, error: unknown) => { errors.push(`${scope}: ${String(error)}`); },
  };

  // The real production functions, lifted from the generated WebView document.
  const functions = [
    ['isTransparentChartColor', 'color'],
    ['getMovingVerticalGridLayer', ''],
    ['clearMovingVerticalGrid', ''],
    ['applyMovingVerticalGridColor', 'color'],
    ['updateMovingVerticalGridTransformOnly', ''],
    ['scheduleMovingVerticalGridUpdate', 'preferTransformOnly'],
    ['applyMovingGridLineStyle', 'line'],
    ['setMovingGridAttribute', 'line, name, value'],
    ['resolveMovingGridGroup', 'layer, namespace, id'],
    ['setMovingGridGroupTransform', 'group, x'],
    ['resolveMovingGridLine', 'pool, layer, namespace, index'],
    ['hideUnusedMovingGridLines', 'pool, startIndex'],
    ['resolveMovingVerticalGridXPositions', 'metrics'],
    ['resolveMovingGridYPositions', 'metrics'],
    ['updateMovingVerticalGrid', ''],
    ['cloneSerializableValue', 'value, fallback'],
    ['applyChartVisualTheme', 'opts'],
  ].map(([name, args]) => (
    // The trailing "(" keeps e.g. updateMovingVerticalGrid from matching
    // updateMovingVerticalGridTransformOnly.
    `function ${name}(${args}) {${extractFunctionBody(CH_HTML, `${name}(`)}}`
  )).join('\n');

  const runtime = runInNewContext(
    `${functions}; ({ applyMovingVerticalGridColor, applyChartVisualTheme })`,
    context,
  );

  const flushFrames = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback());
  };

  const gridLines = () => gridLayer.querySelectorAll('line')
    .filter((line) => line.style.display !== 'none');

  return { context, runtime, gridLayer, gridLines, flushFrames, rebuilds, errors, chartOptionWrites };
}

const themePayload = (grid: string) => ({
  layout: { background: { color: '#121212' }, textColor: '#FFFFFF' },
  customColors: { grid, axisDivider: 'rgba(148,163,184,0.38)' },
  periodSeparators: { enabled: false, color: 'rgba(148, 163, 184, 0.42)', width: 1, dashPattern: '1 5' },
});

test('the WebView grid layer hides and restores in place', () => {
  const h = harness();

  h.runtime.applyMovingVerticalGridColor(DARK_GRID);
  h.flushFrames();
  assert.equal(h.context.movingVerticalGridVisible, true);
  assert.equal(h.gridLayer.style.display, 'block');

  // 360px / 32px vertical guides + dynamic 28px horizontal guide rows starting at 28px.
  assert.equal(h.gridLines().length, 33);
  assert.ok(h.gridLines().every((line) => line.attributes.stroke === DARK_GRID));

  // Hide Grid: the layer is emptied synchronously, with no frame of delay.
  h.runtime.applyMovingVerticalGridColor('transparent');
  assert.equal(h.context.movingVerticalGridVisible, false);
  assert.equal(h.gridLayer.style.display, 'none');
  assert.equal(h.gridLayer.children.length, 0);
  h.flushFrames();
  assert.equal(h.gridLayer.children.length, 0, 'a queued frame must not redraw a hidden grid');

  // Show Grid: the same layer is rebuilt without any chart initialization.
  h.runtime.applyMovingVerticalGridColor(LIGHT_GRID);
  h.flushFrames();
  assert.equal(h.gridLayer.style.display, 'block');
  assert.equal(h.gridLines().length, 33);
  assert.ok(h.gridLines().every((line) => line.attributes.stroke === LIGHT_GRID));
});

test('the visual-theme bridge toggles the grid without rebuilding the chart', () => {
  const h = harness();
  h.runtime.applyMovingVerticalGridColor(DARK_GRID);
  h.flushFrames();
  assert.equal(h.gridLines().length, 33);

  assert.equal(h.runtime.applyChartVisualTheme(themePayload('transparent')), true);
  h.flushFrames();
  assert.deepEqual(h.errors, []);
  assert.equal(h.context.movingVerticalGridVisible, false);
  assert.equal(h.gridLayer.style.display, 'none');
  assert.equal(h.gridLines().length, 0);
  assert.deepEqual(h.rebuilds, [], 'hiding the grid must not tear down or re-initialize the chart');

  // A later rebuild (chart type change, surface recovery) reuses these retained
  // host options, so it must keep the trader's choice instead of restoring the grid.
  assert.equal(h.context.lastInitHostOptions.customColors.grid, 'transparent');

  assert.equal(h.runtime.applyChartVisualTheme(themePayload(DARK_GRID)), true);
  h.flushFrames();
  assert.deepEqual(h.errors, []);
  assert.equal(h.context.movingVerticalGridVisible, true);
  assert.equal(h.gridLines().length, 33);
  assert.ok(h.gridLines().every((line) => line.attributes.stroke === DARK_GRID));
  assert.deepEqual(h.rebuilds, [], 'showing the grid must not tear down or re-initialize the chart');
  assert.equal(h.context.lastInitHostOptions.customColors.grid, DARK_GRID);
});

test('Chart 3-dot menu offers Hide Grid / Show Grid through the shared display preference', () => {
  const moreStart = nativeSource.indexOf('const chartMoreActions = useMemo(');
  const moreEnd = nativeSource.indexOf('const chartScaleActions = useMemo(', moreStart);
  assert.notEqual(moreStart, -1, 'chart More menu actions must exist');
  assert.notEqual(moreEnd, -1, 'chart More menu boundary must exist');
  const moreSource = nativeSource.slice(moreStart, moreEnd);

  assert.match(
    moreSource,
    /label: t\(chartDisplay\.showGrid \? 'Hide Grid' : 'Show Grid'\),\s*icon: <Ionicons name=\{chartDisplay\.showGrid \? 'eye-off-outline' : 'grid-outline'\}[^\n]*\/>,\s*onPress: \(\) => handleToggleChartDisplayAction\('showGrid'\),/,
    'the More menu must toggle the persisted showGrid preference',
  );

  assert.match(
    moreSource,
    /'Hide Volume Bar' : 'Show Volume Bar'[\s\S]*'Hide Grid' : 'Show Grid'[\s\S]*label: t\('Reset Chart'\)/,
    'the grid toggle sits with the other view toggles',
  );

  assert.match(
    moreSource,
    /\[\s*TEXT_MUTED,[\s\S]*chartDisplay\.showGrid,[\s\S]*\],\s*\);/,
    'the menu label must refresh when grid visibility changes',
  );

  // Same toggle path as the Chart settings sheet and Chart Preferences.
  assert.match(nativeSource, /\{ key: 'showGrid', label: 'Show grid', icon: 'grid-outline' \}/);
  assert.match(
    nativeSource,
    /const handleToggleChartDisplayAction = useCallback\([\s\S]{0,400}setChartDisplaySetting\(key, next\)/,
  );
});

test('native chart applies grid visibility in place instead of rebuilding the shell', () => {
  const signatureStart = nativeSource.indexOf('const currentSig = useMemo(');
  const signatureEnd = nativeSource.indexOf(');', signatureStart);
  assert.notEqual(signatureStart, -1, 'chart rebuild signature must exist');
  const signatureSource = nativeSource.slice(signatureStart, signatureEnd);
  assert.match(signatureSource, /`\$\{chartType\}-\$\{chartSeriesColorsSignature\}`/);
  assert.doesNotMatch(
    signatureSource,
    /showGrid|grid/i,
    'grid visibility must not force a chart rebuild (it would reset scroll and zoom)',
  );

  const applierStart = nativeSource.indexOf('const applyImmediateChartVisualTheme = useCallback');
  const applierEnd = nativeSource.indexOf('const isDarkRef = useRef(isDark)', applierStart);
  assert.notEqual(applierStart, -1, 'immediate visual applier must exist');
  assert.notEqual(applierEnd, -1, 'immediate visual applier boundary must exist');
  const applierSource = nativeSource.slice(applierStart, applierEnd);
  assert.match(
    applierSource,
    /grid: chartDisplay\.showGrid\s*\?\s*\(nextIsDark \? nextColors\.grid : MT5_LIGHT_GRID_COLOR\)\s*:\s*'transparent'/,
    'the in-place bridge payload must carry the current grid visibility',
  );

  assert.match(applierSource, /window\.applyChartVisualTheme\(\$\{JSON\.stringify\(payload\)\}\)/);
  assert.match(
    applierSource,
    /\}, \[[\s\S]*chartDisplay\.showGrid,[\s\S]*webViewReady,\s*\]\);/,
    'a grid toggle must re-run the in-place applier',
  );

  assert.match(
    nativeSource,
    /useLayoutEffect\(\(\) => \{\s*const unregister = registerImmediateThemeVisualApplier\(applyImmediateChartVisualTheme\);[\s\S]{0,260}applyImmediateChartVisualTheme\(isDarkRef\.current \? 'dark' : 'light'\);\s*return unregister;\s*\}, \[applyImmediateChartVisualTheme\]\);/,
    'the applier must push the new grid state in the same commit as the toggle',
  );

  // A real rebuild (chart type, series colors, WebView reload) still starts
  // from the current preference.
  assert.match(
    nativeSource,
    /customColors: \{[\s\S]{0,420}grid: chartDisplay\.showGrid \? chartGridColor : 'transparent',/,
  );
});

test('Hide Grid and Show Grid are translated for every supported language', () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    const hide = translate('Hide Grid', code);
    const show = translate('Show Grid', code);
    assert.ok(hide.trim().length > 0, `${code}: Hide Grid`);
    assert.ok(show.trim().length > 0, `${code}: Show Grid`);
    assert.notEqual(hide, show, `${code}: the two states must read differently`);
    if (code !== 'en') {
      assert.notEqual(hide, 'Hide Grid', `${code}: Hide Grid must be translated`);
      assert.notEqual(show, 'Show Grid', `${code}: Show Grid must be translated`);
    }
  }

  assert.equal(translate('Hide Grid', 'en'), 'Hide Grid');
  assert.equal(translate('Show Grid', 'en'), 'Show Grid');
});
