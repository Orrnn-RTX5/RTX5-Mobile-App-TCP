// =============================================================================
// FILE: src/features/chart/components/iosRadialGlassSurface.test.ts
//
// Comprehensive unit + source-contract tests for the strictly iOS-only
// interactive Apple Liquid Glass Chart Tap Radial Menu (`IosLiquidGlassRadialMenu`):
//   - Android and Web are completely isolated (original flat ring & drag untouched).
//   - Exact 1:1 visual parity with `IosLiquidGlassTabBar.tsx` in both Dark & Light
//     theme (same `NativeGlassView` bare platter, same `48`/`56` crystal `BlurView`
//     fallback, same `activePillBg` & `lensEdgeBorder`, zero dark shadow smudge,
//     zero milky droplet fog, zero fake double borders).
//   - Safe iOS 26 `UIGlassEffect` mount timing (`nativeGlassReady` waits until
//     ancestor `opacity: 1` and 165ms scale/rotate entrance settle at 1:1 geometry).
//   - 360° polar coordinate math, continuous angle unwrapping across 359°<->0°,
//     exact 15-slot resolution (24° per slot), touch zones, and jelly physics.
//   - Stay-open behavior on iOS: selecting/scrubbing timeframes keeps the radial
//     menu visible on the chart until the user taps outside the radial menu.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  IOS_RADIAL_ARC_DIVIDER_ANGLES,
  IOS_RADIAL_DIVIDER_TICK_HEIGHT,
  IOS_RADIAL_DIVIDER_TICK_WIDTH,
  IOS_RADIAL_NATIVE_GLASS_SETTLE_MS,
  IOS_RADIAL_SLOT_COUNT,
  buildIosRadialGlassPalette,
  computePolarFromCenter,
  computeRadialDividerTickLayout,
  computeRadialLiquidJellyScale,
  isIosRadialOpeningDoubleTap,
  normalizeAngle360,
  resolveIosRadialGlassMode,
  resolveNearestRadialSlotIndex,
  resolveRadialSlotIndex,
  resolveRadialTouchZone,
  shortestAngleDelta,
  unwrapRadialAngle,
} from './iosRadialGlassModel';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('resolveIosRadialGlassMode gates smooth circular hollow glass ring to iOS', () => {
  for (const platform of ['android', 'web']) {
    assert.equal(
      resolveIosRadialGlassMode({
        platform,
        visible: true,
        hasMaskedView: true,
        reduceTransparency: false,
      }),
      'none',
    );
  }

  // Hidden iOS menu unmounts live blur for zero idle GPU cost.
  assert.equal(
    resolveIosRadialGlassMode({
      platform: 'ios',
      visible: false,
      hasMaskedView: true,
      reduceTransparency: false,
    }),
    'instant-backing',
  );

  // Visible iOS menu uses exact menubar BlurView + LinearGradient masked to a smooth normal circular 36pt ring.
  assert.equal(
    resolveIosRadialGlassMode({
      platform: 'ios',
      visible: true,
      hasMaskedView: true,
      reduceTransparency: false,
    }),
    'masked-blur-ring',
  );

  // Safe hollow SVG fallback if RNCMaskedView is not linked.
  assert.equal(
    resolveIosRadialGlassMode({
      platform: 'ios',
      visible: true,
      hasMaskedView: false,
      reduceTransparency: false,
    }),
    'hollow-ring-fallback',
  );

  // Reduce Transparency overrides live blur with a solid smooth hollow ring.
  assert.equal(
    resolveIosRadialGlassMode({
      platform: 'ios',
      visible: true,
      hasMaskedView: true,
      reduceTransparency: true,
    }),
    'reduced-transparency',
  );
  assert.ok(IOS_RADIAL_NATIVE_GLASS_SETTLE_MS >= 165);
});

test('buildIosRadialGlassPalette matches IosLiquidGlassTabBar crystal tokens identically in Dark and Light mode', () => {
  const dark = buildIosRadialGlassPalette(true);
  const light = buildIosRadialGlassPalette(false);

  // Exact dark mode menubar tokens
  assert.equal(dark.blurTint, 'systemThinMaterialDark');
  assert.equal(dark.blurIntensity, 48);
  assert.deepEqual([...dark.bodyGradient], ['rgba(255, 255, 255, 0.03)', 'rgba(14, 17, 23, 0.16)']);
  assert.equal(dark.activePillBg, 'rgba(255, 255, 255, 0.16)');
  assert.equal(dark.lensEdgeBorder, 'rgba(255, 255, 255, 0.34)');
  assert.equal(dark.reducedTransparencyBg, 'rgba(22, 24, 29, 0.94)');

  // Exact light mode menubar tokens
  assert.equal(light.blurTint, 'systemThinMaterialLight');
  assert.equal(light.blurIntensity, 56);
  assert.deepEqual([...light.bodyGradient], ['rgba(255, 255, 255, 0.24)', 'rgba(248, 250, 252, 0.18)']);
  assert.equal(light.activePillBg, 'rgba(15, 23, 42, 0.065)');
  assert.equal(light.lensEdgeBorder, 'rgba(15, 23, 42, 0.14)');
  assert.equal(light.reducedTransparencyBg, 'rgba(248, 250, 252, 0.96)');

  const menuSize = 224;
  const ringWidth = 36;
  const expectedRadius = menuSize / 2 - ringWidth / 2;
  const center = menuSize / 2;

  assert.deepEqual([...IOS_RADIAL_ARC_DIVIDER_ANGLES], [300, 156]);
  for (const angle of IOS_RADIAL_ARC_DIVIDER_ANGLES) {
    const tick = computeRadialDividerTickLayout(angle, menuSize, ringWidth);
    const tickCenterX = tick.left + IOS_RADIAL_DIVIDER_TICK_WIDTH / 2;
    const tickCenterY = tick.top + IOS_RADIAL_DIVIDER_TICK_HEIGHT / 2;
    assert.ok(Math.abs(Math.hypot(tickCenterX - center, tickCenterY - center) - expectedRadius) < 1e-6);
  }
});

test('polar angle math, continuous unwrapping across 0°/360°, and 14-slot resolution are exact', () => {
  assert.equal(normalizeAngle360(-90), 270);
  assert.equal(normalizeAngle360(360), 0);
  assert.equal(normalizeAngle360(744), 24);

  assert.ok(Math.abs(computePolarFromCenter(0, -94).angleDeg - 0) < 1e-6);
  assert.ok(Math.abs(computePolarFromCenter(94, 0).angleDeg - 90) < 1e-6);
  assert.ok(Math.abs(computePolarFromCenter(0, 94).angleDeg - 180) < 1e-6);
  assert.ok(Math.abs(computePolarFromCenter(-94, 0).angleDeg - 270) < 1e-6);

  assert.equal(shortestAngleDelta(355, 5), 10);
  assert.equal(shortestAngleDelta(5, 355), -10);
  assert.equal(unwrapRadialAngle(355, 5), 365);
  assert.equal(unwrapRadialAngle(5, 355), -5);
  assert.equal(unwrapRadialAngle(715, 10), 730);

  // Uniform slot helper still resolves cleanly for any explicit count.
  for (let slot = 0; slot < 15; slot += 1) {
    assert.equal(resolveRadialSlotIndex(slot * 24, 15), slot);
    assert.equal(resolveRadialSlotIndex(slot * 24 + 11, 15), slot);
    assert.equal(resolveRadialSlotIndex(slot * 24 - 11, 15), slot);
  }

  // Exact 14-slot mixed-arc layout (9 timeframes @ 24° + 5 tools @ 28° across 144°..312°).
  assert.equal(IOS_RADIAL_SLOT_COUNT, 14);
  const slotAngles = [0, 24, 48, 72, 96, 120, 144, 172, 200, 228, 256, 284, 312, 336];
  const slots = slotAngles.map((angle, slotIndex) => ({ slotIndex, angle }));
  for (const { slotIndex, angle } of slots) {
    assert.equal(resolveNearestRadialSlotIndex(angle, slots), slotIndex);
    assert.equal(resolveNearestRadialSlotIndex(angle + 10, slots), slotIndex);
    assert.equal(resolveNearestRadialSlotIndex(angle - 10, slots), slotIndex);
  }
});

test('touch zone classification dismisses outside ring & hollow center taps and keeps active scrubs locked smoothly', () => {
  const menuSize = 224;
  assert.equal(resolveRadialTouchZone(140, menuSize, false), 'outside');
  assert.equal(resolveRadialTouchZone(94, menuSize, false), 'ring');
  assert.equal(resolveRadialTouchZone(50, menuSize, false), 'center');
  assert.equal(resolveRadialTouchZone(12, menuSize, false), 'center');

  assert.equal(resolveRadialTouchZone(150, menuSize, true), 'ring');
  assert.equal(resolveRadialTouchZone(10, menuSize, true), 'center');
});

test('computeRadialLiquidJellyScale mirrors menubar stretch/squish smoothly along the ring tangent', () => {
  const idle = computeRadialLiquidJellyScale(0, 94);
  assert.equal(idle.stretchTangent, 1);
  assert.equal(idle.squishRadial, 1);

  const fast = computeRadialLiquidJellyScale(2400, 94);
  assert.ok(fast.stretchTangent > 1 && fast.stretchTangent <= 1.10);
  assert.ok(fast.squishRadial < 1 && fast.squishRadial >= 0.95);
});

test('iOS radial menu matches menubar clean Liquid Glass with zero shadow smudge, 360° gliding droplet, stay-open UX & Android isolation', () => {
  const radialSource = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  const iosRadialSource = readSource('src/features/chart/components/IosLiquidGlassRadialMenu.tsx');
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // 1. Strictly iOS-only branch in ChartTapRadialMenu; Android keeps original ring, inner dismiss & UI-thread RNGH drag.
  assert.match(radialSource, /const isIOS = Platform\.OS === 'ios';/);
  assert.match(
    radialSource,
    /const androidDragGesture = React\.useMemo\([\s\S]*?Gesture\.Pan\(\)[\s\S]*?\.enabled\(!isIOS\)/,
  );
  assert.match(
    radialSource,
    /\{isIOS \? menuBox : \(\s*<GestureDetector gesture=\{androidDragGesture\}>\s*\{menuBox\}\s*<\/GestureDetector>\s*\)\}/,
  );
  assert.match(
    radialSource,
    /\{isIOS \? \(\s*<IosLiquidGlassRadialMenu[\s\S]*?onSelectTimeframe=\{onSelectTimeframe\}[\s\S]*?onOutsideTap=\{handleBackdropPress\}[\s\S]*?\/>[\s\S]*?\) : \(\s*<>[\s\S]*?<View style=\{\[styles\.ring, \{ borderColor: accentColor \}\]\} \/>[\s\S]*?TIMEFRAME_ITEMS\.map[\s\S]*?actionItems\.map[\s\S]*?<\/>\s*\)\}/,
  );

  // 2. Smooth normal circular hollow glass ring (exact menubar BlurView + LinearGradient via RNCMaskedView;
  //    hollow SVG fallback; zero wavy multi-circle GlassContainer edges, zero middle layer, zero circumference
  //    border lines, zero vertical divider ticks).
  assert.match(iosRadialSource, /if \(!isIOS\) \{\s*return null;\s*\}/);
  assert.match(iosRadialSource, /loadOptionalIosMaskedView\(Platform\.OS\)/);
  assert.match(iosRadialSource, /createIphoneMenubarHapticsController/);
  assert.match(iosRadialSource, /registerInteractionLifecycleHandler/);
  assert.match(iosRadialSource, /<NativeMaskedView[\s\S]*?testID="ios-radial-masked-blur-ring"[\s\S]*?maskElement=\{hollowRingMaskElement\}/);
  assert.match(iosRadialSource, /<BlurView[\s\S]*?tint=\{palette\.blurTint\}[\s\S]*?intensity=\{palette\.blurIntensity\}/);
  assert.match(iosRadialSource, /borderWidth:\s*ringWidth,\s*borderColor:\s*'#000000',\s*backgroundColor:\s*'transparent'/);
  assert.equal((iosRadialSource.match(/<Circle\b/g) ?? []).length, 1);
  assert.match(iosRadialSource, /<Circle[\s\S]*?r=\{trackRadius\}[\s\S]*?strokeWidth=\{ringWidth\}[\s\S]*?fill="none"/);
  assert.doesNotMatch(radialSource, /ringOuterBorder|ringInnerBorder/);
  assert.match(iosRadialSource, /if \(zone === 'outside' \|\| zone === 'center'\) \{\s*dismissedOnGrantRef\.current = true;\s*callbacksRef\.current\.onOutsideTap\(\);/);
  assert.match(iosRadialSource, /dropletShell:\s*\{[\s\S]*?backgroundColor:\s*'transparent'/);
  assert.match(iosRadialSource, /borderWidth:\s*0\.75,\s*borderColor:\s*palette\.lensEdgeBorder/);
  assert.match(iosRadialSource, /const panGesture = Gesture\.Pan\(\)/);
  assert.match(iosRadialSource, /const tapGesture = Gesture\.Tap\(\)/);
  assert.match(iosRadialSource, /return Gesture\.Exclusive\(panGesture, tapGesture\);/);
  assert.match(iosRadialSource, /<GestureDetector gesture=\{composedGesture\}>/);
  assert.doesNotMatch(
    iosRadialSource,
    /PanResponder|NativeGlassContainer|NativeGlassView|centerReadoutPill|dividerTick|shadowOpacity|shadowRadius|glassEffectStyle="clear"|dimezisBlurView|rimGradient/,
  );

  // 3. ChartScreen keeps the iOS radial menu open on timeframe switches until the user taps outside it.
  assert.match(
    chartSource,
    /useEffect\(\(\) => \{\s*if \(Platform\.OS !== 'ios'\) \{\s*closeChartTapMenu\(\);\s*\}\s*\}, \[chartTimeframe, closeChartTapMenu\]\);/,
  );
  assert.match(
    chartSource,
    /if \(Platform\.OS !== 'ios'\) \{\s*chartTapRadialMenuRef\.current\?\.hideNow\(\);\s*\}/,
  );
});

test('iOS radial menu rejects stale dial centers and treats clamped-edge double-taps as dismiss instead of launching Drawing Tools', () => {
  // Opening tap near the left edge (x=40, y=345) clamps the 224pt dial center to (122, 300),
  // putting the Drawing Tools icon (angle 240°, offset ~(-81, +47)) right under the finger.
  assert.equal(
    isIosRadialOpeningDoubleTap({
      dx: -80,
      dy: 43,
      anchorOffsetX: -82,
      anchorOffsetY: 45,
      elapsedMs: 220,
    }),
    true,
  );

  // Deliberate tap on another slot (e.g. timeframe H1 on the right side) executes immediately.
  assert.equal(
    isIosRadialOpeningDoubleTap({
      dx: 88,
      dy: 0,
      anchorOffsetX: -82,
      anchorOffsetY: 45,
      elapsedMs: 220,
    }),
    false,
  );

  // Waiting beyond the double-tap window lets the user intentionally tap the clamped icon.
  assert.equal(
    isIosRadialOpeningDoubleTap({
      dx: -80,
      dy: 43,
      anchorOffsetX: -82,
      anchorOffsetY: 45,
      elapsedMs: 520,
    }),
    false,
  );

  // Source guards: stale async measureInWindow callbacks and mid-entrance unmeasured taps cannot fire actions.
  const iosRadialSource = readSource('src/features/chart/components/IosLiquidGlassRadialMenu.tsx');
  const radialSource = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  assert.match(iosRadialSource, /openSession\.openId !== lastSeenOpenIdRef\.current/);
  assert.match(iosRadialSource, /if \(!visibleRef\.current \|\| gen !== measureGenRef\.current\)/);
  assert.match(iosRadialSource, /isIosRadialOpeningDoubleTap\(/);
  assert.match(radialSource, /openSessionRef=\{iosOpenSessionRef\}/);
});
