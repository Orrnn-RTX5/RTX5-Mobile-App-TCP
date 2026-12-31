import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {
  isPointInsideChartSymbolHeaderArea,
  shouldSuppressChartTapMenu,
} from '../../src/features/chart/chartTradeInteractionUtils';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function loadRadialNearestSlotHelper() {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  const fnStart = source.indexOf('export function resolveRadialNearestSlotOnPress(');
  assert.ok(fnStart >= 0, 'resolveRadialNearestSlotOnPress must be exported from ChartTapRadialMenu.tsx');
  let depth = 0;
  let openIdx = -1;
  let endIdx = -1;
  for (let i = fnStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      if (openIdx < 0) openIdx = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && openIdx >= 0) {
        endIdx = i + 1;
        break;
      }
    }
  }
  assert.ok(endIdx > openIdx, 'must locate end of resolveRadialNearestSlotOnPress');
  const fnCode = source
    .slice(fnStart, endIdx)
    .replace(/^export\s+/, '')
    .replace(/:\s*any\b/g, '')
    .replace(/:\s*readonly\s+RadialSlotPressTarget\[\]/g, '')
    .replace(/:\s*RadialSlotPressTarget\b/g, '');

  const sandbox: Record<string, any> = {
    CHART_TAP_MENU_SIZE: 224,
    Math,
    Number,
  };
  vm.createContext(sandbox);
  vm.runInContext(fnCode, sandbox);
  return sandbox.resolveRadialNearestSlotOnPress as (
    event: any,
    pressedSlot: any,
    allSlots: readonly any[],
  ) => any;
}

function buildRingSlots() {
  const SIZE = 224;
  const RING = 36;
  const R = SIZE / 2 - RING / 2;
  const pos = (angle: number, w: number, h: number) => {
    const rad = ((angle - 90) * Math.PI) / 180;
    return {
      left: SIZE / 2 + Math.cos(rad) * R - w / 2,
      top: SIZE / 2 + Math.sin(rad) * R - h / 2,
    };
  };
  const rotDeg = (angle: number) => {
    let r = angle <= 180 ? angle : angle - 360;
    if (r > 90) r -= 180;
    if (r < -90) r += 180;
    return r;
  };
  const tfs = [
    { key: 'M1', angle: 312, width: 38 },
    { key: 'M5', angle: 336, width: 38 },
    { key: 'M15', angle: 0, width: 48 },
    { key: 'M30', angle: 24, width: 48 },
    { key: 'H1', angle: 48, width: 38 },
    { key: 'H4', angle: 72, width: 38 },
    { key: 'D1', angle: 96, width: 38 },
    { key: 'W1', angle: 120, width: 38 },
    { key: 'MN', angle: 144, width: 40 },
  ].map((item) => ({
    ...item,
    ...pos(item.angle, item.width, 30),
    height: 30,
    rotationDeg: rotDeg(item.angle),
    onPress: () => item.key,
  }));

  const actions = [
    { key: 'windows', angle: 284 },
    { key: 'draw', angle: 256 },
    { key: 'scale', angle: 228 },
    { key: 'symbol', angle: 200 },
    { key: 'indicators', angle: 172 },
  ].map((item) => ({
    ...item,
    ...pos(item.angle, 24, 24),
    width: 24,
    height: 24,
    rotationDeg: 0,
    onPress: () => item.key,
  }));

  return [...tfs, ...actions];
}

test('radial menu filter icon tap never gets stolen by Select Symbol hitSlop overlap', () => {
  const resolveNearest = loadRadialNearestSlotHelper();
  const slots = buildRingSlots();
  const scaleSlot = slots.find((s) => s.key === 'scale');
  const symbolSlot = slots.find((s) => s.key === 'symbol');
  const drawSlot = slots.find((s) => s.key === 'draw');
  const indicatorsSlot = slots.find((s) => s.key === 'indicators');
  assert.ok(scaleSlot && symbolSlot && drawSlot && indicatorsSlot);

  // User taps at (55, 178) — right on the lower-right edge of the filter/options icon (center 42.1, 174.9),
  // 13.3dp from filter vs 33.4dp from Select Symbol (center 79.9, 200.3).
  // Android's later-sibling rectangular hitSlop routes this touch to `symbol` with negative locationX/Y.
  const stolenBySymbolEvent = {
    nativeEvent: {
      locationX: 55 - symbolSlot.left,
      locationY: 178 - symbolSlot.top,
      pageX: 400,
      pageY: 1365,
    },
  };
  assert.equal(
    resolveNearest(stolenBySymbolEvent, symbolSlot, slots).key,
    'scale',
    'touch closer to the filter/options icon must resolve to scale even when Android routed it into symbol hitSlop',
  );

  // Direct tap on Select Symbol (fx) icon center (79.9, 200.3) still opens Select Symbol.
  const directSymbolEvent = {
    nativeEvent: {
      locationX: 12,
      locationY: 12,
      pageX: 460,
      pageY: 1421,
    },
  };
  assert.equal(resolveNearest(directSymbolEvent, symbolSlot, slots).key, 'symbol');

  // Tap on right side of Select Symbol (88, 202) that overlaps Indicators hitSlop still opens Select Symbol.
  const stolenByIndicatorsEvent = {
    nativeEvent: {
      locationX: 88 - indicatorsSlot.left,
      locationY: 202 - indicatorsSlot.top,
      pageX: 480,
      pageY: 1425,
    },
  };
  assert.equal(
    resolveNearest(stolenByIndicatorsEvent, indicatorsSlot, slots).key,
    'symbol',
    'touch closer to Select Symbol must not be stolen by later-rendered Indicators hitSlop',
  );

  // Tap on lower edge of Drawing Tools (24, 146) that overlaps filter icon hitSlop still opens Drawing Tools.
  const stolenByScaleEvent = {
    nativeEvent: {
      locationX: 24 - scaleSlot.left,
      locationY: 146 - scaleSlot.top,
      pageX: 320,
      pageY: 1285,
    },
  };
  assert.equal(resolveNearest(stolenByScaleEvent, scaleSlot, slots).key, 'draw');

  // Synthetic accessibility / test press at (0, 0) preserves the pressed slot unchanged.
  assert.equal(
    resolveNearest({ nativeEvent: { locationX: 0, locationY: 0, pageX: 0, pageY: 0 } }, symbolSlot, slots).key,
    'symbol',
  );
  assert.equal(resolveNearest({}, scaleSlot, slots).key, 'scale');
});

test('radial menu action icons isolate inner glyph pointerEvents and wire touch-event slot disambiguation', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  assert.match(source, /pressedRadialSlotEventRef/);
  assert.match(source, /resolveRadialNearestSlotOnPress\(event,\s*pressedSlot,\s*slots\)/);
  assert.match(source, /<View pointerEvents="none">\s*\{item\.render\(mutedColor\)\}\s*<\/View>/);
});

test('chart symbol dropdown tap target is strictly bounded to the symbol row (not full horizontal OHLC row)', () => {
  const nativeSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const stylesSource = readSource('src/features/chart/ChartScreen.styles.ts');
  const auxHeaderSource = readSource('src/features/chart/components/ChartSymbolHeaderOverlay.tsx');

  const overlayStart = nativeSource.indexOf('styles.chartOverlaySymbolSection');
  const overlayEnd = nativeSource.indexOf('<ChartTapRadialMenu', overlayStart);
  assert.ok(overlayStart > 0 && overlayEnd > overlayStart);
  const overlayBlock = nativeSource.slice(overlayStart, overlayEnd);

  // Outer containers pass through empty horizontal space when the header is fixed.
  assert.match(overlayBlock, /pointerEvents=\{isSymbolHeaderMovable \? 'auto' : 'box-none'\}/);

  // Pressable wraps only symbolNameRow; symbolMetaRow and ChartLiveOhlcRow sit outside with pointerEvents="none".
  const pressStart = overlayBlock.indexOf('style={styles.symbolSectionTapTarget}');
  const pressEnd = overlayBlock.indexOf('</Pressable>', pressStart);
  const metaPos = overlayBlock.indexOf('style={styles.symbolMetaRow}');
  const ohlcPos = overlayBlock.indexOf('<ChartLiveOhlcRow');
  assert.ok(pressStart > 0 && pressEnd > pressStart && metaPos > pressEnd && ohlcPos > pressEnd);
  assert.match(overlayBlock.slice(pressEnd, ohlcPos + 40), /pointerEvents="none"[\s\S]*styles\.symbolMetaRow/);
  assert.match(overlayBlock.slice(metaPos, ohlcPos + 40), /<View pointerEvents="none">\s*<ChartLiveOhlcRow/);

  // Style removes old 54px vertical minHeight from symbolSectionTapTarget so it tightly hugs the dropdown row.
  const tapTargetStyleMatch = stylesSource.match(/symbolSectionTapTarget:\s*\{([\s\S]*?)\n\s*\},/);
  assert.ok(tapTargetStyleMatch, 'symbolSectionTapTarget style must exist');
  assert.match(tapTargetStyleMatch[1], /minHeight:\s*0/);
  assert.doesNotMatch(tapTargetStyleMatch[1], /minHeight:\s*54/);

  // Split-chart auxiliary header also restricts Pressable strictly to the symbolRow and marks OHLC pointerEvents="none".
  assert.match(auxHeaderSource, /<View[\s\S]*pointerEvents="box-none"[\s\S]*testID=\{testID\}/);
  const auxPressStart = auxHeaderSource.indexOf('<Pressable');
  const auxPressEnd = auxHeaderSource.indexOf('</Pressable>', auxPressStart);
  const auxOhlcPos = auxHeaderSource.indexOf('testID={`${testID}-ohlc`}');
  assert.ok(auxPressStart > 0 && auxPressEnd > auxPressStart && auxOhlcPos > auxPressEnd);
  assert.match(auxHeaderSource, /pointerEvents="none"\s+style=\{\[styles\.ohlcRow/);
});

test('tapping inside the symbol area or picking from the symbol dropdown never triggers the chart radial menu', () => {
  // 1. Pure geometry check for default top-left symbol header (left: 8, top: 16, size: 248x62, pad: 10).
  const headerRect = {
    baseLeft: 8,
    baseTop: 16,
    offsetX: 0,
    offsetY: 0,
    width: 248,
    height: 62,
    padding: 10,
  };

  // Direct taps on symbol dropdown row, subtitle, OHLC row, and small touch cushion are excluded.
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 42, y: 28, ...headerRect }), true);
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 96, y: 46, ...headerRect }), true);
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 210, y: 68, ...headerRect }), true);
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 2, y: 10, ...headerRect }), true);

  // Single taps anywhere outside the symbol area on the chart still open the radial menu.
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 180, y: 160, ...headerRect }), false);
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 300, y: 40, ...headerRect }), false);
  assert.equal(isPointInsideChartSymbolHeaderArea({ x: 40, y: 110, ...headerRect }), false);

  // Movable symbol header offset shifts the excluded area accurately.
  assert.equal(
    isPointInsideChartSymbolHeaderArea({ x: 140, y: 200, ...headerRect, offsetX: 80, offsetY: 160 }),
    true,
  );
  assert.equal(
    isPointInsideChartSymbolHeaderArea({ x: 42, y: 28, ...headerRect, offsetX: 80, offsetY: 160 }),
    false,
  );

  // Unmeasured zero-size header never blocks chart taps.
  assert.equal(
    isPointInsideChartSymbolHeaderArea({ x: 42, y: 28, ...headerRect, width: 0, height: 0 }),
    false,
  );

  // 2. shouldSuppressChartTapMenu blocks radial menu while symbol picker is active or cooling down.
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'none',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      symbolPickerOpen: true,
      suppressUntil: 0,
      now: 1000,
    }),
    true,
  );
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'none',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      symbolPickerOpen: false,
      suppressUntil: 1500,
      now: 1200,
    }),
    true,
  );
  assert.equal(
    shouldSuppressChartTapMenu({
      activeTool: 'none',
      footerLotEditorFocused: false,
      footerLotEditorOpening: false,
      footerLotPickerOpen: false,
      symbolPickerOpen: false,
      suppressUntil: 1500,
      now: 1600,
    }),
    false,
  );

  // 3. ChartScreen.native.tsx and AuxiliaryChartPane.tsx wire both the symbol picker suppression
  //    and symbol header bounding-box exclusion on Android & iOS.
  const nativeSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const auxPaneSource = readSource('src/features/chart/components/AuxiliaryChartPane.tsx');

  assert.match(nativeSource, /getChartSymbolPickerLastClosedAtMs/);
  assert.match(nativeSource, /CHART_TAP_MENU_SYMBOL_PICKER_SUPPRESSION_MS/);
  assert.match(nativeSource, /symbolPickerOpen:\s*isChartSymbolPickerSheetActive\(\)/);
  assert.match(nativeSource, /isPointInsideChartSymbolHeaderArea\(\{/);
  assert.match(
    nativeSource,
    /const handleSymbolSelect = useCallback\([\s\S]*?CHART_TAP_MENU_SYMBOL_PICKER_SUPPRESSION_MS[\s\S]*?closeChartTapMenu\(\)/,
  );
  assert.match(
    nativeSource,
    /const openSymbolPickerForActivePane = useCallback\([\s\S]*?CHART_TAP_MENU_SYMBOL_PICKER_SUPPRESSION_MS[\s\S]*?showChartSymbolPickerSheet\(symbolPickerActionSheetConfig\)[\s\S]*?closeChartTapMenu\(\)/,
  );
  assert.match(auxPaneSource, /isPointInsideChartSymbolHeaderArea\(\{/);
  assert.match(auxPaneSource, /onDoubleTap=\{doubleTapAction\}/);
});
