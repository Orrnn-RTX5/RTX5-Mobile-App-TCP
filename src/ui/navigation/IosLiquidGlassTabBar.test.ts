// ============================================================================
// FILE: src/ui/navigation/IosLiquidGlassTabBar.test.ts
// ============================================================================
//
// Verifies the iOS-only floating centered Liquid Glass tab bar:
//   1. Rubber-band edge resistance when scrubbing past the left/right edges.
//   2. Accurate slot index resolution across all 5 tabs.
//   3. Bounded fluid jelly velocity deformation (`scaleX`, `scaleY`).
//   4. Crash-free capture-phase iOS `PanResponder` (zero RNGH worklet/runOnJS),
//      ASCII-safe SVG gradient IDs, and strict iOS-only gating.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  computeLiquidJellyScale,
  computeRubberBandCenterX,
  resolveTabIndexForTrackX,
} from './iosLiquidGlassMath';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

const iosBarSource = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');
const navigatorSource = readSource('src/ui/navigation/FastTabNavigator.tsx');
const layoutSource = readSource('app/(tabs)/_layout.tsx');

test('computeRubberBandCenterX tracks 1:1 inside bounds and smoothly resists past pill edges', () => {
  assert.equal(computeRubberBandCenterX(180, 35, 315, 18), 180);
  assert.equal(computeRubberBandCenterX(35, 35, 315, 18), 35);
  assert.equal(computeRubberBandCenterX(315, 35, 315, 18), 315);

  const leftOvershoot = computeRubberBandCenterX(-50, 35, 315, 18);
  assert.ok(leftOvershoot < 35 && leftOvershoot > 35 - 18, `expected bounded left overshoot, got ${leftOvershoot}`);

  const rightOvershoot = computeRubberBandCenterX(500, 35, 315, 18);
  assert.ok(rightOvershoot > 315 && rightOvershoot < 315 + 18, `expected bounded right overshoot, got ${rightOvershoot}`);
});

test('resolveTabIndexForTrackX maps horizontal drag positions to exact tab slots with edge clamping', () => {
  // 350pt track / 5 tabs = 70pt per slot
  assert.equal(resolveTabIndexForTrackX(-20, 350, 5), 0);
  assert.equal(resolveTabIndexForTrackX(0, 350, 5), 0);
  assert.equal(resolveTabIndexForTrackX(69, 350, 5), 0);
  assert.equal(resolveTabIndexForTrackX(70, 350, 5), 1);
  assert.equal(resolveTabIndexForTrackX(175, 350, 5), 2);
  assert.equal(resolveTabIndexForTrackX(279, 350, 5), 3);
  assert.equal(resolveTabIndexForTrackX(280, 350, 5), 4);
  assert.equal(resolveTabIndexForTrackX(450, 350, 5), 4);
});

test('computeLiquidJellyScale applies smooth bounded horizontal stretch and vertical compression', () => {
  assert.deepEqual(computeLiquidJellyScale(0), { scaleX: 1, scaleY: 1 });

  const fast = computeLiquidJellyScale(5000);
  assert.equal(fast.scaleX, 1.2);
  assert.equal(Number(fast.scaleY.toFixed(2)), 0.92);

  const reverse = computeLiquidJellyScale(-1100);
  assert.equal(Number(reverse.scaleX.toFixed(2)), 1.1);
  assert.equal(Number(reverse.scaleY.toFixed(2)), 0.96);
});

test('floating Liquid Glass tab bar uses crash-safe capture-phase PanResponder on iOS and keeps Android untouched', () => {
  // FastTabNavigator delegates ONLY Platform.OS === 'ios' to IosLiquidGlassTabBar.
  assert.match(navigatorSource, /if \(Platform\.OS === 'ios'\)\s*\{\s*return \(\s*<IosLiquidGlassTabBar/);

  // IosLiquidGlassTabBar itself also guards Platform.OS !== 'ios'.
  assert.match(iosBarSource, /if \(Platform\.OS !== 'ios' \|\| isHiddenByOption\)/);

  // Uses capture-phase PanResponder (not RNGH Gesture.Pan/runOnJS worklets) so iOS swipes never crash.
  assert.match(iosBarSource, /PanResponder\.create\(/);
  assert.match(iosBarSource, /onStartShouldSetPanResponderCapture:\s*\(\)\s*=>\s*true/);
  assert.match(iosBarSource, /onMoveShouldSetPanResponderCapture:\s*\(\)\s*=>\s*true/);
  assert.doesNotMatch(iosBarSource, /react-native-gesture-handler|runOnJS/);

  // Uses pure ASCII SVG gradient IDs (never raw React 19 useId() guillemets).
  assert.doesNotMatch(iosBarSource, /\buseId\b/);
  assert.match(iosBarSource, /ioslg\$\{nextSvgGradientInstanceId\}/);

  // Uses native BlurView, LinearGradient, dual prismatic SVG rims, and resting/magnifying lens layers.
  assert.match(iosBarSource, /<BlurView/);
  assert.match(iosBarSource, /<LinearGradient/);
  assert.match(iosBarSource, /testID="ios-liquid-glass-lens"/);
  assert.match(iosBarSource, /testID="ios-liquid-glass-resting-pill"/);

  // Quotes sheet blur-target contract in app/(tabs)/_layout.tsx remains intact.
  assert.match(layoutSource, /import \{ BlurTargetView \} from 'expo-blur'/);

  // Chart screen reserves iOS-only bottom padding beneath its Sell/Lot/Buy dock when menu is visible.
  assert.match(layoutSource, /Platform\.OS === 'ios' && !shouldHideMenu[\s\S]*paddingBottom: tabBarHeight/);
});
