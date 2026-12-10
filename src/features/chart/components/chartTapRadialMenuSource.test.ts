// =============================================================================
// FILE: chartTapRadialMenuSource.test.ts
//
// Tests the round tap menu (radial menu) of the chart. When the user taps the chart, a ring menu
// opens at the finger like in MT5 (MetaTrader 5). The ring holds timeframes (M1 ... MN) and
// actions (tile windows, objects, draw, scale, symbol, indicators).
//
// How it checks: it reads the radial menu component, the toolbar icons and the native chart screen
// as plain text. It searches for exact constants, animation values and wiring code, and checks the
// order of code parts by cutting pieces out of the files. One test also redoes the menu edge math
// with sample numbers.
//
// Rules protected, in order: ring size; staying on screen near the edges; the MT5 open animation;
// the menu stays mounted but hidden between taps; the tap and touch release timing; fast presses
// on all items; slot order; the drag handler does not steal taps; each item calls a real action.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text. Paths start from the project folder.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Rule: the menu is 224 wide with a 36 wide ring, and both timeframes and actions sit on the
// middle line of that ring. Changing the size keeps all items on the ring.
test('radial menu keeps every slot on the smaller derived ring', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  assert.match(source, /const CHART_TAP_MENU_SIZE = 224/);
  assert.match(source, /const CHART_TAP_RING_WIDTH = 36/);
  assert.match(
    source,
    /const CHART_TAP_OUTER_ITEM_RADIUS = CHART_TAP_MENU_SIZE \/ 2 - CHART_TAP_RING_WIDTH \/ 2/,
  );

  assert.match(source, /const CHART_TAP_ACTION_RADIUS = CHART_TAP_OUTER_ITEM_RADIUS/);
  assert.match(source, /TIMEFRAME_ITEMS\.map/);
  assert.match(source, /actionItems\.map/);
});

// Rule: a tap near a screen edge moves the menu inward just enough to fit, with padding. A tap in
// the middle stays in the middle. Taps at different places must not all open at one fixed centre.
test('radial menu clamps safe-area edge taps without collapsing every anchor to one center', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  // The menu centre is limited to the area where the whole menu fits, and the left edge is taken
  // from that limited centre. The position is worked out from the tap point.
  assert.match(
    source,
    /const clampMenuCenter = \(value: number, containerSize: number\) =>\s*clampValue\(\s*value,\s*CHART_TAP_MENU_PADDING \+ CHART_TAP_MENU_SIZE \/ 2,[\s\S]*containerSize - CHART_TAP_MENU_SIZE \/ 2 - CHART_TAP_MENU_PADDING/,
  );

  assert.match(
    source,
    /const clampedCenterX = clampMenuCenter\(centerX, containerWidth\);[\s\S]*left: Math\.round\(clampedCenterX - CHART_TAP_MENU_SIZE \/ 2\)/,
  );

  assert.match(
    source,
    /const computeAnchorPosition = React\.useCallback\(\(\) => \(\s*resolveMenuPosition\(anchorX, anchorY\)\s*\)/,
  );

  // Redo the same limit math for a phone 393 wide: taps at the left edge, the middle and the right
  // edge give three different, correct menu places.
  // A 393dp safe-area width is representative of the connected phone. Edge
  // taps clamp inward, while the center tap stays centered; none may be
  // replaced with one hard-coded screen center.
  const menuSize = 224;
  const padding = 10;
  const safeAreaWidth = 393;
  const clampCenter = (value: number) => Math.min(
    Math.max(value, padding + menuSize / 2),
    Math.max(padding + menuSize / 2, safeAreaWidth - menuSize / 2 - padding),
  );

  const centers = [24, safeAreaWidth / 2, safeAreaWidth - 24].map(clampCenter);
  const leftOffsets = centers.map((center) => Math.round(center - menuSize / 2));

  assert.deepEqual(centers, [122, 196.5, 271]);
  assert.deepEqual(leftOffsets, [10, 85, 159]);
  assert.equal(new Set(leftOffsets).size, 3);
});

// Rule: the menu opens like MT5: in 165 ms it grows from half size to full size and turns from -90
// degrees to 0, following steps measured from MT5 frame by frame. One animated value drives both,
// on the native thread, with a linear timing. No other animation library or fade is used.
test('radial menu reproduces the measured MT5 scale-and-turn entrance', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  // Length, start size and start angle of the opening animation.
  assert.match(source, /const CHART_TAP_MENU_OPEN_DURATION_MS = 165/);
  assert.match(source, /const CHART_TAP_MENU_OPEN_SCALE_FROM = 0\.5/);
  assert.match(source, /const CHART_TAP_MENU_OPEN_ROTATION_FROM_DEG = -90/);

  // The size steps: the times of each step, the times as shares of the whole length, and the
  // sizes.
  assert.match(
    source,
    /const CHART_TAP_MENU_OPEN_SCALE_TIMESTAMPS_MS = \[\s*0,\s*16,\s*33,\s*50,\s*67,\s*84,\s*100,\s*115,\s*CHART_TAP_MENU_OPEN_DURATION_MS,\s*\];/,
  );

  assert.match(
    source,
    /const CHART_TAP_MENU_OPEN_SCALE_PROGRESS_STOPS = CHART_TAP_MENU_OPEN_SCALE_TIMESTAMPS_MS\.map\(\s*\(timestampMs\) => timestampMs \/ CHART_TAP_MENU_OPEN_DURATION_MS,\s*\);/,
  );

  assert.match(
    source,
    /const CHART_TAP_MENU_OPEN_SCALE_STOPS = \[\s*CHART_TAP_MENU_OPEN_SCALE_FROM,\s*0\.6,\s*0\.7,\s*0\.79,\s*0\.875,\s*0\.94,\s*0\.985,\s*1,\s*1,\s*\];/,
  );

  // The turn steps: the times, the shares, and the angles.
  assert.match(
    source,
    /const CHART_TAP_MENU_OPEN_ROTATION_TIMESTAMPS_MS = \[\s*0,\s*16,\s*33,\s*50,\s*67,\s*84,\s*100,\s*116,\s*133,\s*CHART_TAP_MENU_OPEN_DURATION_MS,\s*\];/,
  );

  assert.match(
    source,
    /const CHART_TAP_MENU_OPEN_ROTATION_PROGRESS_STOPS = CHART_TAP_MENU_OPEN_ROTATION_TIMESTAMPS_MS\.map\(\s*\(timestampMs\) => timestampMs \/ CHART_TAP_MENU_OPEN_DURATION_MS,\s*\);/,
  );

  assert.match(
    source,
    /const CHART_TAP_MENU_OPEN_ROTATION_STOPS = \[\s*`\$\{CHART_TAP_MENU_OPEN_ROTATION_FROM_DEG\}deg`,\s*'-51deg',\s*'-40deg',\s*'-30deg',\s*'-23deg',\s*'-16deg',\s*'-10deg',\s*'-6deg',\s*'-2deg',\s*'0deg',\s*\];/,
  );

  // There is exactly one progress value, and size and angle are both read from it.
  assert.match(source, /const entranceProgress = React\.useRef\(new Animated\.Value\(0\)\)\.current/);
  assert.equal(
    source.match(/const entranceProgress = React\.useRef\(new Animated\.Value\(0\)\)\.current/g)?.length,
    1,
  );

  assert.match(
    source,
    /const entranceScale = React\.useMemo\([\s\S]*entranceProgress\.interpolate\(\{[\s\S]*inputRange: CHART_TAP_MENU_OPEN_SCALE_PROGRESS_STOPS,[\s\S]*outputRange: CHART_TAP_MENU_OPEN_SCALE_STOPS/,
  );

  assert.match(
    source,
    /const entranceRotation = React\.useMemo\([\s\S]*entranceProgress\.interpolate\(\{[\s\S]*inputRange: CHART_TAP_MENU_OPEN_ROTATION_PROGRESS_STOPS,[\s\S]*outputRange: CHART_TAP_MENU_OPEN_ROTATION_STOPS/,
  );

  // One linear timing animation on the native thread moves the progress from 0 to 1.
  assert.match(
    source,
    /const startEntranceAnimation = React\.useCallback\(\(\) => \{\s*Animated\.timing\(entranceProgress, \{[\s\S]*toValue: 1,[\s\S]*duration: CHART_TAP_MENU_OPEN_DURATION_MS,[\s\S]*easing: Easing\.linear,[\s\S]*useNativeDriver: true,[\s\S]*\}\)\.start\(\)/,
  );

  assert.equal(source.match(/Animated\.timing\(entranceProgress,/g)?.length, 1);

  // The menu view uses that size and angle, and is drawn as one picture on Android for speed.
  assert.match(
    source,
    /<Animated\.View[\s\S]*renderToHardwareTextureAndroid[\s\S]*transform: \[[\s\S]*\{ scale: entranceScale \},[\s\S]*\{ rotate: entranceRotation \}/,
  );

  // Delays, fades, parallel animations and Reanimated timing must not drive the entrance curve
  // (Reanimated shared values are reserved strictly for the outer Android drag transform).
  assert.doesNotMatch(
    source,
    /executeOnUIRuntimeSync|withDelay|withTiming|CHART_TAP_MENU_OPEN_OPACITY_FROM|Animated\.parallel/,
  );
});

// Rule: the menu is always mounted (built once) and only hidden when closed: invisible and not
// touchable. This makes it open at once on the next tap. The animation is reset while hidden, so
// the next opening starts from the beginning.
test('radial menu stays pre-mounted but hidden and non-interactive between chart taps', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // The component is wrapped so it skips redraws when its props did not change, and it gets the
  // tap point and a visible flag as props.
  assert.match(source, /function ChartTapRadialMenuComponent\(/);
  assert.match(
    source,
    /export const ChartTapRadialMenu = React\.memo\(ChartTapRadialMenuComponent\);\s*ChartTapRadialMenu\.displayName = 'ChartTapRadialMenu';/,
  );

  assert.match(source, /anchor: ChartTapMenuAnchor \| null/);
  assert.match(source, /visible: boolean/);

  // When not visible, the layer is see-through and lets touches pass.
  assert.match(
    source,
    /<View[\s\S]*style=\{\[styles\.layer, !visible && styles\.layerHidden\]\}[\s\S]*pointerEvents=\{visible \? 'box-none' : 'none'\}/,
  );

  assert.match(source, /layerHidden: \{\s*opacity: 0,[\s\S]*\}/);

  // Cut the layout code into three parts: the hidden branch, the opening branch, and the effect
  // that resets the animation while hidden.
  const hiddenBranchStart = source.indexOf('if (!visible) {', source.indexOf('const renderedMenuPosition'));
  const visibleReopenStart = source.indexOf('cancelHiddenResetFrame();', hiddenBranchStart);
  const hiddenResetEffectStart = source.indexOf('React.useEffect(() => {', visibleReopenStart);
  const hiddenResetEffectEnd = source.indexOf('const hideLayerNow = React.useCallback', hiddenResetEffectStart);
  assert.notEqual(hiddenBranchStart, -1);
  assert.notEqual(visibleReopenStart, -1);
  assert.notEqual(hiddenResetEffectStart, -1);
  assert.notEqual(hiddenResetEffectEnd, -1);
  const hiddenLayoutBranch = source.slice(hiddenBranchStart, visibleReopenStart);
  const openingLayoutBranch = source.slice(visibleReopenStart, hiddenResetEffectStart);
  const hiddenResetEffect = source.slice(hiddenResetEffectStart, hiddenResetEffectEnd);

  // Hidden branch: marks the menu as closed, resets any imperative native-open layer guard back
  // to hidden + pointerEvents='none', and returns without touching the animation.
  assert.match(
    hiddenLayoutBranch,
    /if \(!visible\) \{\s*wasVisibleRef\.current = false;\s*lastAnchorKeyRef\.current = 'hidden';[\s\S]*pointerEvents:\s*'none'[\s\S]*return;\s*\}/,
  );

  assert.doesNotMatch(hiddenLayoutBranch, /entranceProgress\.(?:stopAnimation|setValue)/);

  // Opening branch: on a real opening (it was closed before) it resets the progress once and
  // starts the animation once.
  assert.match(
    openingLayoutBranch,
    /cancelHiddenResetFrame\(\);\s*const isOpening = !wasVisibleRef\.current;[\s\S]*if \(!isOpening\) \{\s*return;\s*\}[\s\S]*entranceProgress\.setValue\(0\);[\s\S]*startEntranceAnimation\(\);/,
  );

  assert.equal(openingLayoutBranch.match(/entranceProgress\.setValue\(0\)/g)?.length, 1);
  assert.equal(openingLayoutBranch.match(/startEntranceAnimation\(\)/g)?.length, 1);
  assert.doesNotMatch(openingLayoutBranch, /entranceProgress\.stopAnimation|setNativeProps/);

  // Helpers: cancel a waiting reset frame; on removal stop the animation and cancel that frame.
  assert.match(
    source,
    /const cancelHiddenResetFrame = React\.useCallback\(\(\) => \{[\s\S]*cancelAnimationFrame\(hiddenResetFrameRef\.current\);[\s\S]*hiddenResetFrameRef\.current = null;[\s\S]*\}, \[\]\);/,
  );

  assert.match(
    source,
    /React\.useLayoutEffect\(\(\) => \{\s*return \(\) => \{\s*entranceProgress\.stopAnimation\(\);\s*cancelHiddenResetFrame\(\);/,
  );

  // While hidden, reset the progress on the next frame, unless the menu opened again before that.
  assert.match(
    hiddenResetEffect,
    /React\.useEffect\(\(\) => \{\s*if \(visible\) \{\s*cancelHiddenResetFrame\(\);\s*return;\s*\}\s*cancelHiddenResetFrame\(\);\s*hiddenResetFrameRef\.current = requestAnimationFrame\(\(\) => \{\s*hiddenResetFrameRef\.current = null;\s*if \(!wasVisibleRef\.current\) \{\s*entranceProgress\.setValue\(0\);\s*\}\s*\}\);\s*return cancelHiddenResetFrame;/,
  );

  // Old names from an earlier delayed start must be gone.
  assert.doesNotMatch(
    source,
    /entranceStartFrameRef|cancelPendingEntranceStart/,
  );

  // The menu place is recalculated only when it opens at a new tap point; otherwise the saved
  // place is used.
  assert.match(
    source,
    /const renderedMenuPosition = visible && lastAnchorKeyRef\.current !== anchorKey[\s\S]*\? computeAnchorPosition\(\)[\s\S]*: menuPositionRef\.current;/,
  );

  assert.match(
    source,
    /style=\{\[[\s\S]*styles\.menu,[\s\S]*top: renderedMenuPosition\.top,[\s\S]*left: renderedMenuPosition\.left/,
  );

  // The place can also be set directly on the native view without a redraw, from one spot only.
  const applyMenuPositionStart = source.indexOf('const applyMenuPosition = React.useCallback');
  const firstLayoutEffectStart = source.indexOf('React.useLayoutEffect(() => {', applyMenuPositionStart);
  const applyMenuPosition = source.slice(applyMenuPositionStart, firstLayoutEffectStart);
  assert.match(applyMenuPosition, /menuViewRef\.current\?\.setNativeProps\(/);
  assert.equal(source.match(/menuViewRef\.current\?\.setNativeProps\(/g)?.length, 1);

  // The chart screen always mounts the menu and controls it with the visible flag, never by adding
  // and removing it.
  assert.match(
    chartSource,
    /<ChartTapRadialMenu\s+anchor=\{chartTapMenuAnchor\}\s+visible=\{chartTapMenuAnchor !== null\}/,
  );

  assert.doesNotMatch(chartSource, /\{chartTapMenuAnchor \? \(\s*<ChartTapRadialMenu/);
});

// Rule: when a tap opens the menu, the chart finishes the "finger is down" state at the same time,
// not one frame later. This avoids an extra redraw and makes the menu appear faster.
test('chart tap coalesces its pending touch release into the radial-open commit', () => {
  const source = readSource('src/features/chart/ChartScreen.native.tsx');

  // Cut out the helper that ends the touch state for the menu.
  const settleStart = source.indexOf('const settleChartViewportTouchForRadialOpen = useCallback');
  const settleEnd = source.indexOf('useEffect(() => {', settleStart);
  assert.notEqual(settleStart, -1);
  assert.notEqual(settleEnd, -1);
  const settleTouch = source.slice(settleStart, settleEnd);

  // It cancels the waiting release frame and the safety timer, and marks the touch as ended at
  // once, without asking for a new frame.
  assert.match(
    settleTouch,
    /chartViewportTouchReleaseFrameRef\.current !== null[\s\S]*cancelAnimationFrame\(chartViewportTouchReleaseFrameRef\.current\);[\s\S]*chartViewportTouchReleaseFrameRef\.current = null;/,
  );

  assert.match(
    settleTouch,
    /clearTimeout\(chartViewportTouchFailsafeTimerRef\.current\);[\s\S]*chartViewportTouchFailsafeTimerRef\.current = null;[\s\S]*chartViewportTouchActiveRef\.current = false;/,
  );

  assert.doesNotMatch(settleTouch, /requestAnimationFrame\(/);

  // Touch tracking is ref-only: a finger on the chart never redraws the chart screen (that redraw
  // cost about 100 ms per touch start and end, and held back the menu).
  assert.doesNotMatch(source, /setChartViewportTouchActive/);

  // Cut out the part that handles a tap message from the chart WebView.
  const chartTapStart = source.indexOf("} else if (msg.type === 'CHART_TAP')");
  const chartTapEnd = source.indexOf("} else if (msg.type === 'CHART_DOUBLE_TAP')", chartTapStart);
  assert.notEqual(chartTapStart, -1);
  assert.notEqual(chartTapEnd, -1);
  const chartTapBranch = source.slice(chartTapStart, chartTapEnd);

  // If the menu is closed, end the touch first; then open the menu at the new point, or close it
  // if it was open. No frame waits or measuring happen here.
  assert.match(
    chartTapBranch,
    /if \(chartTapMenuAnchor === null\) \{[\s\S]*settleChartViewportTouchForRadialOpen\(\);[\s\S]*\}\s*setChartTapMenuAnchor\(\(currentAnchor\) => \(\s*currentAnchor \? null : nextAnchor\s*\)\)/,
  );

  assert.doesNotMatch(chartTapBranch, /requestAnimationFrame|syncChartViewportFrame|measureInWindow/);
});

// Rule: if a second "finger up" event arrives for the same touch, the handler stops early before
// it can cancel the frame armed by the first release. Otherwise the touch state could stay stuck.
test('duplicate chart touch release returns before cancelling the armed release frame', () => {
  const source = readSource('src/features/chart/ChartScreen.native.tsx');

  // Cut out the touch end handler, find the early return and the first frame cancel, and check the
  // early return comes first.
  const touchEndStart = source.indexOf('const handleChartViewportTouchEnd = useCallback');
  const touchEndEnd = source.indexOf(
    'const settleChartViewportTouchForRadialOpen = useCallback',
    touchEndStart,
  );

  assert.notEqual(touchEndStart, -1);
  assert.notEqual(touchEndEnd, -1);
  const touchEnd = source.slice(touchEndStart, touchEndEnd);

  // The early return for "no touch is active" must exist and come before any frame cancel.
  const inactiveReturn = touchEnd.match(
    /if \(!chartViewportTouchActiveRef\.current\) \{\s*return;\s*\}/,
  );

  assert.ok(inactiveReturn?.index !== undefined);
  const firstCancelFrame = touchEnd.indexOf('cancelAnimationFrame(');
  assert.notEqual(firstCancelFrame, -1);
  assert.ok(
    inactiveReturn.index < firstCancelFrame,
    'a duplicate release must return before it can cancel the first release frame',
  );
});

// Rule: timeframe items and action items both react on touch start, go through the same press
// handler, and have a larger touch area. Inner parts do not catch touches.
test('radial menu timeframe and action items use the same reliable fast-press path', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  // Timeframe items fire on touch start and use the shared press handler.
  // Timeframes (M1…MN) must not rely on plain onPress alone — WebView + Android
  // drop release events unless activateOnPressIn/TouchStart are set.
  assert.match(source, /TIMEFRAME_ITEMS\.map\(\(item\) => \{[\s\S]*activateOnPressIn[\s\S]*activateOnTouchStart/);
  assert.match(
    source,
    /onPress=\{\(event\) => handleActionItemPress\(event, \(\) => onSelectTimeframe\(item\.key\)\)\}/,
  );

  assert.match(source, /hitSlop=\{CHART_TAP_TIMEFRAME_HIT_SLOP\}/);
  assert.match(source, /pointerEvents: 'none'/);

  // Action items do the same.
  // Action ring (tile windows, objects, draw, scale, symbol, indicators)
  assert.match(
    source,
    /actionItems\.map\(\(item\) => \{[\s\S]*onPress=\{\(event\) => handleActionItemPress\(event, item\.onPress\)\}[\s\S]*activateOnPressIn[\s\S]*activateOnTouchStart/,
  );
});

// Rule: the "Tile windows" action sits just before M1 on the ring, and the other actions follow at
// fixed angles. Its icon exists. This keeps the ring order the same as the design.
test('tile windows occupies the radial slot immediately before M1', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  const iconSource = readSource('src/features/chart/components/ChartToolbarIcons.tsx');

  assert.match(source, /onOpenChartWindows: \(\) => void/);
  assert.match(
    source,
    /key: 'windows',[\s\S]*angle: 284,[\s\S]*accessibilityLabel: t\('Tile windows'\)[\s\S]*<TvTileWindows color=\{color\} \/>[\s\S]*onPress: onOpenChartWindows/,
  );

  // The 5 left-arc actions sit evenly at 28-degree steps (Objects removed); M1 starts at 312.
  assert.doesNotMatch(source, /key: 'objects'/);
  assert.match(source, /key: 'draw',[\s\S]*angle: 256/);
  assert.match(source, /key: 'scale',[\s\S]*angle: 228/);
  assert.match(source, /key: 'symbol',[\s\S]*angle: 200/);
  assert.match(source, /key: 'indicators',[\s\S]*angle: 172/);
  assert.match(source, /\{ key: 'M1', angle: 312/);
  assert.match(iconSource, /export const TvTileWindows[\s\S]*<Path[\s\S]*<Rect/);
});

// Rule: Android/Web drag-to-reposition runs on the UI thread via RNGH Gesture.Pan() with a 12px
// minDistance threshold and Reanimated shared values, disabled on iOS, so item taps always win.
test('radial menu UI-thread drag gesture requires 12px travel so timeframe and action taps stay untouched', () => {
  const source = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');

  assert.match(source, /CHART_TAP_MENU_DRAG_CLAIM_PX = 12/);
  assert.match(source, /const dragTranslateX = useSharedValue\(0\)/);
  assert.match(source, /const dragTranslateY = useSharedValue\(0\)/);
  assert.match(
    source,
    /const androidDragGesture = React\.useMemo\([\s\S]*Gesture\.Pan\(\)[\s\S]*\.enabled\(!isIOS\)[\s\S]*\.minDistance\(CHART_TAP_MENU_DRAG_CLAIM_PX\)[\s\S]*\.onUpdate\(\(event\) => \{\s*'worklet';/,
  );
  assert.match(
    source,
    /\{isIOS \? menuBox : \(\s*<GestureDetector gesture=\{androidDragGesture\}>\s*\{menuBox\}\s*<\/GestureDetector>\s*\)\}/,
  );
  assert.doesNotMatch(
    source,
    /PanResponder/,
    'radial menu drag must use UI-thread RNGH Gesture.Pan instead of JS-thread PanResponder',
  );
});

// Rule: every menu item is connected to a named, stable handler in the chart screen. Each handler
// closes the menu and then opens its screen or tool. The scale handler always calls the newest
// version through a box. A timeframe change goes to the targeted chart pane.
test('chart screen wires every radial option to a concrete action', () => {
  const source = readSource('src/features/chart/ChartScreen.native.tsx');

  // Cut out the place where the chart screen mounts the menu.
  const radialStart = source.indexOf('<ChartTapRadialMenu');
  assert.notEqual(radialStart, -1);
  const radialEnd = source.indexOf('/>', radialStart);
  assert.notEqual(radialEnd, -1);
  const radialMount = source.slice(radialStart, radialEnd + 2);

  // Each item prop gets a named handler, not a new inline function (Objects screen removed).
  assert.match(radialMount, /onSelectTimeframe=\{handleTimeframeSelect\}/);
  assert.match(radialMount, /onOpenChartWindows=\{handleOpenChartWindows\}/);
  assert.doesNotMatch(radialMount, /onOpenObjects=/);
  assert.match(radialMount, /onOpenDrawingTools=\{handleRadialOpenDrawingTools\}/);
  assert.match(radialMount, /onOpenIndicators=\{handleRadialOpenIndicators\}/);
  assert.match(radialMount, /onOpenSymbolPicker=\{handleRadialOpenSymbolPicker\}/);
  assert.match(radialMount, /onOpenScaleControls=\{handleRadialOpenChartScaleMenu\}/);
  assert.doesNotMatch(
    radialMount,
    /onOpen(?:Objects|DrawingTools|Indicators|SymbolPicker)=\{\(\) =>/,
  );

  // The handlers for drawing tools, indicators, symbol picker and scale menu.
  assert.match(
    source,
    /const handleRadialOpenDrawingTools = useCallback\(\(\) => \{\s*closeChartTapMenu\(\);\s*routeChartWindowToolbarAction\('drawings'\);\s*\}, \[closeChartTapMenu, routeChartWindowToolbarAction\]\);/,
  );

  assert.match(
    source,
    /const handleRadialOpenIndicators = useCallback\(\(\) => \{[\s\S]*closeChartTapMenu\(\);[\s\S]*router\.push\('\/chart\/indicators'\)[\s\S]*\}, \[closeChartTapMenu, router\]\);/,
  );

  assert.match(
    source,
    /const handleRadialOpenSymbolPicker = useCallback\(\(\) => \{\s*closeChartTapMenu\(\);\s*handleOpenSymbolPicker\(\);\s*\}, \[closeChartTapMenu, handleOpenSymbolPicker\]\);/,
  );

  // The scale handler never changes; it calls the newest scale menu function kept in a box.
  assert.match(
    source,
    /const latestHandleOpenChartScaleMenuRef = useRef\(handleOpenChartScaleMenu\);\s*latestHandleOpenChartScaleMenuRef\.current = handleOpenChartScaleMenu;\s*const handleRadialOpenChartScaleMenu = useCallback\(\(\) => \{\s*latestHandleOpenChartScaleMenuRef\.current\(\);\s*\}, \[\]\);/,
  );

  // A timeframe pick closes the menu and updates the toolbar target pane. The split window feature
  // is connected to the context commit, and the scale menu closes the ring before it opens.
  assert.match(
    source,
    /const handleTimeframeSelect = useCallback[\s\S]*closeChartTapMenu\(\)[\s\S]*chartWindows\.updateToolbarTargetContext\(\{ timeframe: nextTimeframe \}\)/,
  );

  assert.match(
    source,
    /const chartWindows = useChartWindowsFeature\(\{[\s\S]*onCommitContext: commitChartWindowContext[\s\S]*chartWindowCommitContextImplementationRef\.current = warmChartContextAndCommit/,
  );

  assert.match(
    source,
    /const handleOpenChartScaleMenu = useCallback[\s\S]*closeChartTapMenu\(\)[\s\S]*showChartActionSheet\(\{/,
  );
});
