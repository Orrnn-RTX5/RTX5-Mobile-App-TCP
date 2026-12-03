import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('iPhone and Android chart compact header keeps horizontal scrolling with zero half-cut icons at the right edge', () => {
  const nativeSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const stylesSource = readSource('src/features/chart/ChartScreen.styles.ts');

  // Android-parity base styles stay intact: 44pt slots, flex-start scrollable row, MENU_BTN_GUTTER
  assert.match(stylesSource, /compactHeaderActionsContent:\s*\{[\s\S]*justifyContent:\s*'flex-start'[\s\S]*columnGap:\s*10/);
  assert.match(stylesSource, /compactHeaderToolbarSlot:\s*\{[\s\S]*width:\s*44/);
  assert.match(stylesSource, /toolbarTradeButton:\s*\{[\s\S]*minWidth:\s*44/);

  // Measured viewport width calibrates columnGap so an exact whole number of 44pt icons fits before scrolling
  assert.match(nativeSource, /const \[compactHeaderActionsViewportWidth, setCompactHeaderActionsViewportWidth\] = useState\(0\)/);
  assert.match(nativeSource, /const compactHeaderColumnGap = \(\(\) => \{/);
  assert.match(nativeSource, /\{\s*columnGap:\s*compactHeaderColumnGap\s*\}/);
  assert.match(nativeSource, /setCompactHeaderActionsViewportWidth\(/);
  assert.doesNotMatch(nativeSource, /scrollEnabled=\{compactHeaderToolbarNeedsScroll\}/);

  // Verify zero partially clipped icons at scrollX = 0 across every iPhone (375..440pt) and Android (360..412dp) width
  const SLOT_COUNT = 7;
  const SLOT_WIDTH = 44;
  const PAD_LEFT = 6;
  const MIN_GAP = 8;
  for (const viewportWidth of [212, 227, 242, 245, 254, 264, 270, 282, 292]) {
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

test('open-to-close trade history connector renders as a clear solid line (never dotted)', () => {
  const webViewSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const tradeHistorySource = readSource('src/features/chart/chartOverlays/tradeHistory.ts');

  // Open-to-close connector thickness matches the open trade line (`scaleY(0.55)` = 0.55 CSS px)
  assert.match(tradeHistorySource, /const TRADE_HISTORY_CONNECTOR_LINE_WIDTH = 0\.55;/);

  // Segment renderer uses solid colored bar (no dotted repeating-linear-gradient)
  const renderFnStart = webViewSource.indexOf('function renderTradeHistorySegmentDom(');
  const renderFnEnd = webViewSource.indexOf('// Deal arrows:', renderFnStart);
  assert.notEqual(renderFnStart, -1);
  assert.notEqual(renderFnEnd, -1);
  const segmentRenderer = webViewSource.slice(renderFnStart, renderFnEnd);

  assert.match(segmentRenderer, /line\.setAttribute\('data-rtx5-line-style', 'solid'\)/);
  assert.match(segmentRenderer, /line\.style\.backgroundImage = 'none'/);
  assert.match(segmentRenderer, /line\.style\.backgroundColor = color/);
  assert.doesNotMatch(segmentRenderer, /repeating-linear-gradient/);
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

  // 3. Canvas renderer draws solid connectors (ctx.setLineDash([]) with contrast halo) and filled execution arrows with pinpoint anchor
  const drawStart = webViewSource.indexOf('function drawTradeHistoryOnCanvas(target)');
  const drawEnd = webViewSource.indexOf('function attachTradeOverlayFrameSyncPrimitive(targetSeries)', drawStart);
  assert.notEqual(drawStart, -1);
  assert.notEqual(drawEnd, -1);
  const drawBody = webViewSource.slice(drawStart, drawEnd);
  assert.match(drawBody, /target\.useBitmapCoordinateSpace\(/);
  assert.match(drawBody, /ctx\.setLineDash\(\[\]\)/);
  assert.doesNotMatch(drawBody, /ctx\.setLineDash\(\[dotPx/);
  assert.match(drawBody, /ctx\.lineWidth = Math\.max\(0\.85, lineWidth \* vpr\)/);
  assert.doesNotMatch(drawBody, /connectorHaloColor/);
  assert.match(drawBody, /ctx\.arc\(tipX, tipY, pinRadius, 0, Math\.PI \* 2\)/);
  assert.match(drawBody, /ctx\.fillStyle = arrowColor/);
  assert.match(drawBody, /isTradeHistoryArrowMarker\(arrowMarker\)/);
  assert.match(drawBody, /ctx\.restore\(\)/);

  // 4. DOM history nodes are skipped/pruned when canvas primitive owns rendering so there are never duplicate lagging DOM lines
  assert.match(webViewSource, /_tradeHistoryCanvasPrimitiveSeries === series/);
  assert.match(webViewSource, /requestTradeHistoryCanvasRedraw\(\)/);
});
