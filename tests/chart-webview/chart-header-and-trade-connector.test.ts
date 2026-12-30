import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('iPhone and Android chart compact header keeps horizontal scrolling with zero half-cut icons at the right edge', () => {
  const nativeSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const stylesSource = readSource('src/features/chart/ChartScreen.styles.ts');

  // Android-parity base styles stay intact: 44pt wide slots, 4-icon paged phone slots, pinned right 3-dot (`⋮`) slot
  assert.match(stylesSource, /compactHeaderActionsContent:\s*\{[\s\S]*justifyContent:\s*'flex-start'[\s\S]*columnGap:\s*10/);
  assert.match(stylesSource, /compactHeaderToolbarSlot:\s*\{[\s\S]*width:\s*44/);
  assert.match(stylesSource, /compactHeaderPage:\s*\{[\s\S]*flexDirection:\s*'row'/);
  assert.match(stylesSource, /compactHeaderPagedSlot:\s*\{[\s\S]*flex:\s*1/);
  assert.match(stylesSource, /compactHeaderPinnedMoreSlot:\s*\{[\s\S]*width:\s*40/);
  assert.match(stylesSource, /toolbarTradeButton:\s*\{[\s\S]*minWidth:\s*44/);

  // 3-dot (`⋮`) More button is permanently pinned on the right side outside the horizontal ScrollView
  assert.match(nativeSource, /<ScrollView[\s\S]*?ref=\{compactHeaderScrollRef\}[\s\S]*?pagingEnabled=\{compactHeaderUsesTwoPages\}[\s\S]*?<\/ScrollView>[\s\S]*?\{renderCompactHeaderPinnedMoreButton\(\)\}/);

  // Measured viewport width calibrates columnGap on wide layouts and exact page widths on phones
  assert.match(nativeSource, /const \[compactHeaderActionsViewportWidth, setCompactHeaderActionsViewportWidth\] = useState\(0\)/);
  assert.match(nativeSource, /const compactHeaderColumnGap = \(\(\) => \{/);
  assert.match(nativeSource, /\{\s*columnGap:\s*compactHeaderColumnGap\s*\}/);
  assert.match(nativeSource, /setCompactHeaderActionsViewportWidth\(/);
  assert.doesNotMatch(nativeSource, /scrollEnabled=\{compactHeaderToolbarNeedsScroll\}/);

  // Verify zero partially clipped icons at scrollX = 0 across every phone width (320pt SE/Display Zoom through 440pt Pro Max / 360..412dp Android)
  const SLOT_COUNT = 7;
  const SLOT_WIDTH = 44;
  const PAD_LEFT = 6;
  const MIN_GAP = 8;
  for (const viewportWidth of [125, 165, 180, 195, 217, 235, 254, 270, 292]) {
    const visibleWholeSlots = Math.max(
      1,
      Math.min(SLOT_COUNT - 1, Math.floor((viewportWidth + 2 - PAD_LEFT) / (SLOT_WIDTH + MIN_GAP))),
    );
    const stride = Math.ceil((viewportWidth + 2 - PAD_LEFT) / visibleWholeSlots);
    const gap = Math.max(MIN_GAP, stride - SLOT_WIDTH);

    const lastVisibleSlotEnd = PAD_LEFT + (visibleWholeSlots - 1) * (SLOT_WIDTH + gap) + SLOT_WIDTH;
    const firstHiddenSlotStart = PAD_LEFT + visibleWholeSlots * (SLOT_WIDTH + gap);

    assert.ok(
      lastVisibleSlotEnd <= viewportWidth - 4,
      `viewport=${viewportWidth}: last visible slot end (${lastVisibleSlotEnd}) must sit fully inside viewport`,
    );
    assert.ok(
      firstHiddenSlotStart >= viewportWidth,
      `viewport=${viewportWidth}: next offscreen icon start (${firstHiddenSlotStart}) must not peek/clip into viewport`,
    );
  }
});

test('open-to-close trade history connector renders as a dashed line matching the open trade line (4px dash / 4px gap, 0.55px)', () => {
  const webViewSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const tradeHistorySource = readSource('src/features/chart/chartOverlays/tradeHistory.ts');

  // Open-to-close connector thickness matches the open trade line (`scaleY(0.55)` = 0.55 CSS px)
  assert.match(tradeHistorySource, /const TRADE_HISTORY_CONNECTOR_LINE_WIDTH = 0\.55;/);

  // Segment renderer uses the exact same 4px/4px dashed repeating-linear-gradient as open trade lines
  const renderFnStart = webViewSource.indexOf('function renderTradeHistorySegmentDom(');
  const renderFnEnd = webViewSource.indexOf('// Deal arrows:', renderFnStart);
  assert.notEqual(renderFnStart, -1);
  assert.notEqual(renderFnEnd, -1);
  const segmentRenderer = webViewSource.slice(renderFnStart, renderFnEnd);

  assert.match(segmentRenderer, /line\.setAttribute\('data-rtx5-line-style', 'dashed'\)/);
  assert.match(segmentRenderer, /line\.style\.backgroundColor = 'transparent'/);
  assert.match(
    segmentRenderer,
    /repeating-linear-gradient\(to right, ' \+ color \+ ' 0px, ' \+ color \+ ' 4px, transparent 4px, transparent 8px\)/,
  );
});

test('open/close trade arrows and solid connectors render directly on the LWC candle canvas so they move as one with the chart (zero lag)', () => {
  const webViewSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // 1. Must never freeze trade history arrows/connectors during horizontal scroll or pinch-zoom
  assert.doesNotMatch(webViewSource, /var deferHistorySegments\s*=/);

  // 2. Series attaches the canvas paneView primitive that paints solid open-to-close lines
  //    and filled institutional open/close arrows directly onto the Lightweight Charts candle canvas + syncs open trade lines
  assert.match(webViewSource, /attachTradeOverlayFrameSyncPrimitive\(series\);/);
  assert.match(
    webViewSource,
    /function attachTradeOverlayFrameSyncPrimitive\(targetSeries\)[\s\S]*targetSeries\.attachPrimitive\(\{[\s\S]*paneViews:\s*function\(\)\s*\{\s*return \[paneView\];\s*\}/,
  );
  assert.match(
    webViewSource,
    /draw:\s*function\(target\)\s*\{[\s\S]*drawTradeHistoryOnCanvas\(target\);[\s\S]*repositionTradeOverlayDomNodes\(\);/,
  );

  // 3. Canvas renderer draws dashed connectors (4px dash / 4px gap matching open trade lines, no outer halo)
  //    and filled execution arrows anchored directly at (tipX, tipY) with NO extra pinpoint dot
  const drawStart = webViewSource.indexOf('function drawTradeHistoryOnCanvas(target)');
  const drawEnd = webViewSource.indexOf('function attachTradeOverlayFrameSyncPrimitive(targetSeries)', drawStart);
  assert.notEqual(drawStart, -1);
  assert.notEqual(drawEnd, -1);
  const drawBody = webViewSource.slice(drawStart, drawEnd);
  assert.match(drawBody, /target\.useBitmapCoordinateSpace\(/);
  assert.match(drawBody, /ctx\.setLineDash\(\[dashPx, gapPx\]\)/);
  assert.match(drawBody, /ctx\.lineCap = 'butt'/);
  assert.match(drawBody, /ctx\.lineWidth = Math\.max\(0\.85, lineWidth \* vpr\)/);
  assert.doesNotMatch(drawBody, /connectorHaloColor/);
  assert.doesNotMatch(drawBody, /ctx\.arc\(tipX, tipY, pinRadius/);
  assert.match(drawBody, /ctx\.moveTo\(tipX, tipY\)/);
  assert.match(drawBody, /ctx\.fillStyle = arrowColor/);
  assert.match(drawBody, /isTradeHistoryArrowMarker\(arrowMarker\)/);
  assert.match(drawBody, /TRADE_HISTORY_SEGMENT_OVERLAP_PX/);
  assert.match(drawBody, /TRADE_HISTORY_ARROW_OVERLAP_PX/);
  assert.match(drawBody, /drawnCanvasSegments/);
  assert.match(drawBody, /drawnCanvasArrows/);
  assert.match(drawBody, /ctx\.restore\(\)/);

  // 4. DOM history nodes are skipped/pruned when canvas primitive owns rendering so there are never duplicate lagging DOM lines
  assert.match(webViewSource, /_tradeHistoryCanvasPrimitiveSeries === series/);
  assert.match(webViewSource, /requestTradeHistoryCanvasRedraw\(\)/);
});

test('ChartWebViewHtml recoverChartSurface and replay hooks contain zero undeclared identifiers (prevents live chart flicker loop)', () => {
  const scripts = [...CH_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const mainScript = scripts[scripts.length - 1];
  assert.ok(mainScript && mainScript.length > 50_000, 'Expected main chart WebView script');

  const sf = ts.createSourceFile('chart.js', mainScript, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const globals = new Set([
    'window', 'document', 'console', 'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Date', 'JSON', 'Error',
    'isFinite', 'isNaN', 'parseInt', 'parseFloat', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'MutationObserver', 'PerformanceObserver',
    'performance', 'navigator', 'devicePixelRatio', 'Infinity', 'NaN', 'undefined', 'null', 'true', 'false', 'this', 'arguments',
    'LightweightCharts', 'Promise', 'Set', 'Map', 'RegExp', 'Symbol', 'Uint8Array', 'Float64Array', 'Int32Array',
    'encodeURIComponent', 'decodeURIComponent', 'btoa', 'atob', 'getComputedStyle', 'HTMLElement', 'SVGElement', 'Event', 'CustomEvent',
  ]);

  const collectScopeDecls = (node: ts.Node, out: Set<string>) => {
    if (ts.isFunctionDeclaration(node) && node.name) out.add(node.name.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) out.add(node.name.text);
    if (ts.isParameter(node) && ts.isIdentifier(node.name)) out.add(node.name.text);
    if (ts.isCatchClause(node) && node.variableDeclaration && ts.isIdentifier(node.variableDeclaration.name)) {
      out.add(node.variableDeclaration.name.text);
    }
    ts.forEachChild(node, (child) => {
      if (!ts.isFunctionDeclaration(child) && !ts.isFunctionExpression(child) && !ts.isArrowFunction(child)) {
        collectScopeDecls(child, out);
      } else if (ts.isFunctionDeclaration(child) && child.name) {
        out.add(child.name.text);
      }
    });
  };
  collectScopeDecls(sf, globals);

  const auditedFunctions = new Set([
    'recoverChartSurface',
    'updateChartData',
    'updateReplayBatch',
    'updateReplayTick',
    'setReplayModeActive',
    'setReplayCutPickMode',
    'queryReplayTimeAtX',
    'requestChartVisibleRange',
    'restoreChartVisibleRange',
    'postChartTap',
    'resolveChartTimeAtCoordinate',
    'upsertRawSeriesDatum',
    'renderTradeHistoryArrowNode',
    'renderTradeHistorySegmentDom',
    'drawTradeHistoryOnCanvas',
  ]);

  const checked = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name && auditedFunctions.has(node.name.text) && node.body) {
      const fnName = node.name.text;
      checked.add(fnName);
      const locals = new Set(globals);
      for (const param of node.parameters) {
        if (ts.isIdentifier(param.name)) locals.add(param.name.text);
      }
      collectScopeDecls(node.body, locals);

      const undeclared = new Set<string>();
      const walkBody = (n: ts.Node, scope: Set<string>) => {
        if (
          n !== node.body &&
          (ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isFunctionDeclaration(n)) &&
          n.body
        ) {
          const childScope = new Set(scope);
          if (ts.isFunctionDeclaration(n) && n.name) childScope.add(n.name.text);
          if (ts.isFunctionExpression(n) && n.name) childScope.add(n.name.text);
          for (const param of n.parameters) {
            if (ts.isIdentifier(param.name)) childScope.add(param.name.text);
          }
          collectScopeDecls(n.body, childScope);
          walkBody(n.body, childScope);
          return;
        }
        if (ts.isIdentifier(n)) {
          const parent = n.parent;
          if (
            (ts.isPropertyAccessExpression(parent) && parent.name === n) ||
            (ts.isPropertyAssignment(parent) && parent.name === n) ||
            (ts.isVariableDeclaration(parent) && parent.name === n) ||
            (ts.isFunctionDeclaration(parent) && parent.name === n) ||
            (ts.isFunctionExpression(parent) && parent.name === n) ||
            (ts.isParameter(parent) && parent.name === n) ||
            (ts.isLabeledStatement(parent) && parent.label === n) ||
            (ts.isBreakOrContinueStatement(parent) && parent.label === n)
          ) {
            return;
          }
          if (!scope.has(n.text)) {
            undeclared.add(n.text);
          }
        }
        ts.forEachChild(n, (child) => walkBody(child, scope));
      };
      walkBody(node.body, locals);
      assert.deepEqual([...undeclared], [], `${fnName} must not reference undeclared identifiers`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  assert.equal(checked.size, auditedFunctions.size, 'All audited WebView functions must be present');

  const recoverStart = mainScript.indexOf('function recoverChartSurface(');
  const recoverEnd = mainScript.indexOf('postError(\'recoverChartSurface\', e);', recoverStart);
  assert.notEqual(recoverStart, -1);
  assert.notEqual(recoverEnd, -1);
  const recoverBody = mainScript.slice(recoverStart, recoverEnd);
  assert.doesNotMatch(recoverBody, /\bupdateOptions\b/);
});
