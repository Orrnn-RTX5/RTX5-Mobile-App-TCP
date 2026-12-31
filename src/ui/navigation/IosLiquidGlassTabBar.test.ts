// ============================================================================
// FILE: src/ui/navigation/IosLiquidGlassTabBar.test.ts
// ============================================================================
//
// Verifies the iOS-only floating centered Liquid Glass tab bar:
//   1. Rubber-band edge resistance (10pt Apple overshoot) past the pill edges.
//   2. Accurate slot index resolution across all 5 tabs on every iPhone & iPad.
//   3. Sleek Apple fluid jelly velocity deformation (`1.08` scaleX / `0.96` scaleY).
//   4. Smooth iOS Taptic Engine feedback across all iPhones & iPads when
//      optional `ExpoHaptics` is present, zero static `require('expo-haptics')`,
//      zero harsh 400ms `Vibration.vibrate` fallback when absent, and 100%
//      silence on Android/Web.
//   5. Live hovered-tab chrome highlighting (`previewFastTabChrome` /
//      `clearFastTabChromePreview`) without switching underlying screens.
//   6. All 8 Swift-verified Liquid Glass fixes:
//      - Single native iOS 26 `<NativeGlassView glassEffectStyle="regular">`
//        platter with NO `isInteractive`, NO glass-on-glass stacking, and NO
//        circular-arc `<Svg><Rect>` border mismatch.
//      - Unified, always-mounted watch-crystal active capsule at z1 BELOW
//        `tabRow` (zero `lensOverlayMounted` pop/340ms unmount, zero icon blur).
//      - Upgraded iOS 16-18 `BlurView` (`systemThinMaterialDark` 48 / `Light` 56)
//        with pure-white `borderCurve: 'continuous'` hairline border & zero
//        rainbow tint or dark shadow smudge.
//      - Strictly preserved `opacity: 1` on `GlassView` ancestor when concealed
//        (off-screen `translateY` + `pointerEvents="none"`).
//   7. `FastTabNavigator.tsx` `SceneLayer` memo comparator compares
//      `descriptor.options.sceneStyle` (fixes iOS Chart Fullscreen gap & theme
//      strip) while keeping Android 100% untouched.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveIosFloatingTabBarMetrics } from '../layout/bottomTabBar';
import { createFastTabVisualController } from './fastTabVisualController';
import {
  createIphoneMenubarHapticsController,
  isIosHapticsDevice,
  isIphoneDevice,
  SLOT_DETENT_COOLDOWN_MS,
  SMOOTH_GLIDE_COOLDOWN_MS,
  SMOOTH_GLIDE_STEP_PX,
} from './iosLiquidGlassHaptics';
import {
  computeLiquidJellyScale,
  computeRubberBandCenterX,
  LENS_MAX_OVERSHOOT_PX,
  resolveTabIndexForTrackX,
} from './iosLiquidGlassMath';
import { loadNativeIosGlassRuntime } from './iosLiquidGlassRuntime';
import { resolveIosNativeLiquidGlassTabsRuntime } from './iosNativeTabsRuntime';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

const iosBarSource = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');
const iosFastTabLayersSource = readSource('src/ui/navigation/IosLiquidGlassFastTabLayers.tsx');
const runtimeSource = readSource('src/ui/navigation/iosLiquidGlassRuntime.ts');
const hapticsSource = readSource('src/ui/navigation/iosLiquidGlassHaptics.ts');
const controllerSource = readSource('src/ui/navigation/fastTabVisualController.ts');
const navigatorSource = readSource('src/ui/navigation/FastTabNavigator.tsx');
const layoutSource = readSource('app/(tabs)/_layout.tsx');

test('computeRubberBandCenterX tracks 1:1 inside bounds and smoothly resists with sleek 10pt overshoot past pill edges', () => {
  assert.equal(LENS_MAX_OVERSHOOT_PX, 10);
  assert.equal(computeRubberBandCenterX(180, 35, 315), 180);
  assert.equal(computeRubberBandCenterX(35, 35, 315), 35);
  assert.equal(computeRubberBandCenterX(315, 35, 315), 315);

  const leftOvershoot = computeRubberBandCenterX(-50, 35, 315);
  assert.ok(
    leftOvershoot < 35 && leftOvershoot > 35 - LENS_MAX_OVERSHOOT_PX,
    `expected bounded 10pt left overshoot, got ${leftOvershoot}`,
  );

  const rightOvershoot = computeRubberBandCenterX(500, 35, 315);
  assert.ok(
    rightOvershoot > 315 && rightOvershoot < 315 + LENS_MAX_OVERSHOOT_PX,
    `expected bounded 10pt right overshoot, got ${rightOvershoot}`,
  );
});

test('resolveTabIndexForTrackX maps horizontal drag positions accurately across all iPhone and iPad pill widths', () => {
  for (const device of [
    { name: 'iPhone SE', availableWidth: 375, viewportHeight: 667, safeAreaBottom: 0, isLandscape: false },
    { name: 'iPhone 13 mini', availableWidth: 375, viewportHeight: 812, safeAreaBottom: 34, isLandscape: false },
    { name: 'iPhone 17 / 17 Pro', availableWidth: 402, viewportHeight: 874, safeAreaBottom: 34, isLandscape: false },
    { name: 'iPhone 17 Pro Max', availableWidth: 440, viewportHeight: 956, safeAreaBottom: 34, isLandscape: false },
    { name: 'iPad Portrait', availableWidth: 820, viewportHeight: 1180, safeAreaBottom: 20, isLandscape: false },
    { name: 'iPad Pro Landscape', availableWidth: 1366, viewportHeight: 1024, safeAreaBottom: 20, isLandscape: true },
  ]) {
    const metrics = resolveIosFloatingTabBarMetrics(device);
    const trackWidth = metrics.pillWidth - metrics.innerPadding * 2;
    const slotWidth = trackWidth / 5;
    assert.ok(slotWidth >= 60, `${device.name} should have comfortable tab slot width (got ${slotWidth})`);
    for (let idx = 0; idx < 5; idx += 1) {
      assert.equal(
        resolveTabIndexForTrackX((idx + 0.5) * slotWidth, trackWidth, 5),
        idx,
        `${device.name} center of slot ${idx}`,
      );
    }
    assert.equal(resolveTabIndexForTrackX(-20, trackWidth, 5), 0);
    assert.equal(resolveTabIndexForTrackX(trackWidth + 50, trackWidth, 5), 4);
  }
});

test('computeLiquidJellyScale applies subtle Apple-grade horizontal stretch (max 1.08) and vertical compression (min 0.96)', () => {
  assert.deepEqual(computeLiquidJellyScale(0), { scaleX: 1, scaleY: 1 });

  const fast = computeLiquidJellyScale(5000);
  assert.equal(Number(fast.scaleX.toFixed(2)), 1.08);
  assert.equal(Number(fast.scaleY.toFixed(2)), 0.96);

  const reverse = computeLiquidJellyScale(-1100);
  assert.equal(Number(reverse.scaleX.toFixed(2)), 1.04);
  assert.equal(Number(reverse.scaleY.toFixed(2)), 0.98);
});

test('device idiom checks accurately distinguish iPhone vs iPad vs non-iOS platforms', () => {
  assert.equal(isIphoneDevice({ OS: 'ios', isPad: false, constants: { interfaceIdiom: 'phone' } }), true);
  assert.equal(isIphoneDevice({ OS: 'ios', isPad: false }), true);
  assert.equal(isIphoneDevice({ OS: 'ios', isPad: true, constants: { interfaceIdiom: 'pad' } }), false);
  assert.equal(isIphoneDevice({ OS: 'android' }), false);

  assert.equal(isIosHapticsDevice({ OS: 'ios', isPad: false, constants: { interfaceIdiom: 'phone' } }), true);
  assert.equal(isIosHapticsDevice({ OS: 'ios', isPad: true, constants: { interfaceIdiom: 'pad' } }), true);
  assert.equal(isIosHapticsDevice({ OS: 'ios', isTV: true }), false);
  assert.equal(isIosHapticsDevice({ OS: 'ios', isVision: true }), false);
  assert.equal(isIosHapticsDevice({ OS: 'ios', isMacCatalyst: true }), false);
  assert.equal(isIosHapticsDevice({ OS: 'ios', constants: { isMacCatalyst: true } }), false);
  assert.equal(isIosHapticsDevice({ OS: 'android' }), false);
  assert.equal(isIosHapticsDevice({ OS: 'web' }), false);
  assert.equal(isIosHapticsDevice(null), false);
});

test('iOS menubar haptics delivers smooth Taptic Engine pulses via optional ExpoHaptics and fails silently without harsh 400ms buzzes', () => {
  // 1. iPhone & iPad with native ExpoHaptics (Taptic Engine)
  for (const iosPlatform of [
    { OS: 'ios', isPad: false, constants: { interfaceIdiom: 'phone' } },
    { OS: 'ios', isPad: true, constants: { interfaceIdiom: 'pad' } },
  ]) {
    let nowMs = 1000;
    const events: string[] = [];
    const controller = createIphoneMenubarHapticsController({
      platform: iosPlatform,
      getHapticsModule: () => ({
        impactAsync: (style) => {
          events.push(`impact:${style}`);
        },
        selectionAsync: () => {
          events.push('selection');
        },
      }),
      now: () => nowMs,
    });

    // Quick tap -> crisp light Taptic tap.
    assert.equal(controller.notifyTap(2), 'tap');
    assert.deepEqual(events, ['impact:light']);

    // Landing on slot 0 does not fire immediately.
    nowMs += 200;
    controller.beginGesture(0, 10);
    assert.equal(events.length, 1);

    // Engaging scrub -> medium lift pulse.
    assert.equal(controller.notifyScrubEngage(0, 15), 'engage');
    assert.deepEqual(events, ['impact:light', 'impact:medium']);

    // Tiny jitter (< SMOOTH_GLIDE_STEP_PX) inside same slot -> silent.
    nowMs += SMOOTH_GLIDE_COOLDOWN_MS + 10;
    assert.equal(controller.notifyScrubMove({ tabIndex: 0, localX: 22 }), 'none');
    assert.equal(events.length, 2);

    // Continuous glide >= SMOOTH_GLIDE_STEP_PX -> velvety selectionAsync tick.
    assert.equal(
      controller.notifyScrubMove({ tabIndex: 0, localX: 15 + SMOOTH_GLIDE_STEP_PX + 2 }),
      'glide',
    );
    assert.equal(events[2], 'selection');

    // Crossing into tab slot 1 -> medium detent.
    nowMs += SLOT_DETENT_COOLDOWN_MS + 10;
    assert.equal(controller.notifyScrubMove({ tabIndex: 1, localX: 75 }), 'slot');
    assert.equal(events[3], 'impact:medium');

    // Rubber-band edge overshoot -> single rigid bump (never repeats while held at edge).
    nowMs += SMOOTH_GLIDE_COOLDOWN_MS + 10;
    assert.equal(controller.notifyScrubMove({ tabIndex: 0, localX: -12, atEdge: true }), 'edge');
    assert.equal(events[4], 'impact:rigid');

    nowMs += SMOOTH_GLIDE_COOLDOWN_MS + 20;
    assert.equal(controller.notifyScrubMove({ tabIndex: 0, localX: -18, atEdge: true }), 'none');
    assert.equal(events.length, 5);
  }

  // 2. When ExpoHaptics is absent (e.g. App Store v1.1.70 binary) -> fails silently on ALL actions (ZERO 400ms buzz!).
  for (const iosPlatform of [
    { OS: 'ios', isPad: false, constants: { interfaceIdiom: 'phone' } },
    { OS: 'ios', isPad: true, constants: { interfaceIdiom: 'pad' } },
  ]) {
    let absentNowMs = 5000;
    const absentController = createIphoneMenubarHapticsController({
      platform: iosPlatform,
      getHapticsModule: () => null,
      now: () => absentNowMs,
    });
    assert.equal(absentController.notifyTap(1), 'none');
    absentNowMs += 500;
    assert.equal(absentController.notifyScrubEngage(0, 10), 'none');
    absentNowMs += 500;
    assert.equal(absentController.notifyScrubMove({ tabIndex: 0, localX: 40 }), 'none');
    absentNowMs += 500;
    assert.equal(absentController.notifyScrubMove({ tabIndex: 1, localX: 80 }), 'none');
    absentNowMs += 500;
    assert.equal(absentController.notifyScrubMove({ tabIndex: 4, localX: 400, atEdge: true }), 'none');
  }

  // 3. Android and Web MUST NEVER fire haptics.
  for (const nonIosPlatform of [{ OS: 'android' }, { OS: 'web' }]) {
    let called = 0;
    const silentController = createIphoneMenubarHapticsController({
      platform: nonIosPlatform,
      getHapticsModule: () => ({
        impactAsync: () => {
          called += 1;
        },
        selectionAsync: () => {
          called += 1;
        },
      }),
      now: () => 99999,
    });
    assert.equal(silentController.notifyTap(1), 'none');
    assert.equal(silentController.notifyScrubEngage(0, 10), 'none');
    assert.equal(silentController.notifyScrubMove({ tabIndex: 0, localX: 40 }), 'none');
    assert.equal(silentController.notifyScrubMove({ tabIndex: 1, localX: 85 }), 'none');
    assert.equal(silentController.notifyScrubMove({ tabIndex: 4, localX: 400, atEdge: true }), 'none');
    assert.equal(called, 0);
  }

  // 4. Static OTA safety & zero legacy Vibration.vibrate buzz contracts.
  assert.doesNotMatch(hapticsSource, /require\(['"]expo-haptics['"]\)/);
  assert.doesNotMatch(hapticsSource, /\bVibration\b|\.vibrate\(/);
  assert.doesNotMatch(iosBarSource, /\bVibration\b|\.vibrate\(/);
  assert.match(hapticsSource, /requireOptionalNativeModule\?\.\('ExpoHaptics'\)/);
  assert.match(hapticsSource, /globalExpo\?\.modules\?\.ExpoHaptics/);
  assert.match(hapticsSource, /isIosHapticsDevice/);
});

test('previewFastTabChrome highlights hovered tab chrome during scrubbing without switching underlying scenes', () => {
  const controller = createFastTabVisualController();
  const sceneRoutes: string[] = [];
  const chromeRoutes: string[] = [];
  const unregisterScene = controller.registerVisualApplier((route) => sceneRoutes.push(route));
  const unregisterChrome = controller.registerSidebarChromeApplier((route) => chromeRoutes.push(route));

  controller.setActualRouteName('quotes');
  assert.deepEqual(sceneRoutes, ['quotes']);
  assert.deepEqual(chromeRoutes, ['quotes']);

  // Scrub across chart -> trade -> history: ONLY chrome updates, scene stays untouched!
  controller.previewChrome('chart');
  controller.previewChrome('chart'); // deduplicated no-op
  controller.previewChrome('trade');
  controller.previewChrome('history');
  assert.deepEqual(sceneRoutes, ['quotes']);
  assert.deepEqual(chromeRoutes, ['quotes', 'chart', 'trade', 'history']);

  // Cancelling scrub restores committed chrome without touching scenes.
  controller.clearChromePreview();
  assert.deepEqual(sceneRoutes, ['quotes']);
  assert.deepEqual(chromeRoutes, ['quotes', 'chart', 'trade', 'history', 'quotes']);

  // Committing a new tab after preview clears preview and updates both scene and chrome.
  controller.previewChrome('settings');
  controller.show('settings', false);
  assert.deepEqual(sceneRoutes, ['quotes', 'settings']);
  assert.deepEqual(chromeRoutes, ['quotes', 'chart', 'trade', 'history', 'quotes', 'settings', 'settings']);

  unregisterScene();
  unregisterChrome();

  assert.match(controllerSource, /export function previewFastTabChrome\(routeName: FastTabRouteName\)/);
  assert.match(controllerSource, /export function clearFastTabChromePreview\(\)/);
});

test('native iOS 26 Liquid Glass tab bar fixes all 8 Swift-verified defects and keeps Android 100% untouched', () => {
  // Never resolves native glass runtime on Android or Web.
  assert.equal(loadNativeIosGlassRuntime('android'), null);
  assert.equal(loadNativeIosGlassRuntime('web'), null);
  assert.match(runtimeSource, /if \(platform !== 'ios'\)\s*\{\s*return null;/);
  assert.match(runtimeSource, /require\('expo-glass-effect'\)/);
  assert.match(runtimeSource, /isGlassEffectAPIAvailable/);
  assert.match(runtimeSource, /isLiquidGlassAvailable/);

  // 1. Single native iOS 26 outer platter with `glassEffectStyle="regular"`, NO `isInteractive`, NO glass-on-glass stacking.
  assert.equal(
    (iosBarSource.match(/<NativeGlassView\b/g) ?? []).length,
    1,
    'must render exactly ONE NativeGlassView (zero glass-on-glass stacking)',
  );
  assert.match(
    iosBarSource,
    /<NativeGlassView[\s\S]*?testID="ios-liquid-glass-native-pill"[\s\S]*?glassEffectStyle="regular"[\s\S]*?colorScheme=\{glassColorScheme\}[\s\S]*?borderCurve:\s*'continuous'/,
  );
  assert.doesNotMatch(iosBarSource, /glassEffectStyle="clear"|isInteractive|ios-liquid-glass-native-lens/);

  // 2. Zero circular-arc SVG border overlaid on continuous squircle GlassView or droplet.
  assert.doesNotMatch(iosBarSource, /react-native-svg|<Svg\b|<Rect\b|\buseId\b/);

  // 3. Unified, always-mounted crystal-clear active capsule & droplet at z1 BELOW `tabRow` (zero mount pop / 340ms timer / double pill).
  assert.doesNotMatch(
    iosBarSource,
    /lensOverlayMounted|unmountLensTimerRef|scheduleHideLensOverlay|ios-liquid-glass-resting-pill/,
  );
  const lensIdx = iosBarSource.indexOf('testID="ios-liquid-glass-lens"');
  const tabRowIdx = iosBarSource.indexOf('role="tablist"');
  assert.ok(lensIdx > 0 && tabRowIdx > lensIdx, 'unified z1 lens capsule must render BEFORE tabRow so icons & live Trade P/L stay above it');

  // 4. Sleek Apple proportions & 120Hz proximity magnifier + live chrome preview wired cleanly.
  assert.match(iosBarSource, /const LENS_EXTRA_HEIGHT = 10;/);
  assert.match(iosBarSource, /const LENS_WIDTH_MULTIPLIER = 1\.12;/);
  assert.match(iosBarSource, /scale:\s*1 \+ 0\.14 \* p \* smoothProx/);
  assert.match(iosBarSource, /translateY:\s*-1\.2 \* p \* smoothProx/);
  assert.match(iosBarSource, /activePillBg:\s*'rgba\(255, 255, 255, 0\.16\)'/);
  assert.match(iosBarSource, /activePillBg:\s*'rgba\(15, 23, 42, 0\.065\)'/);
  assert.match(iosBarSource, /previewFastTabChrome/);
  assert.match(iosBarSource, /clearFastTabChromePreview/);
  assert.match(iosBarSource, /if \(isCancel\) \{\s*clearHoveredTabPreview\(\);[\s\S]*?return;\s*\}/);

  // 5. Upgraded iOS 16-18 fallback BlurView clarity & zero rainbow colors / dark backing shadow / Skia hangs.
  assert.match(iosBarSource, /blurTint:\s*'systemThinMaterialDark'[\s\S]*?blurIntensity:\s*48/);
  assert.match(iosBarSource, /blurTint:\s*'systemThinMaterialLight'[\s\S]*?blurIntensity:\s*56/);
  assert.doesNotMatch(
    iosBarSource,
    /shadowOpacity|shadowRadius|prismOuter|prismInner|#F472B6|#22D3EE|rgba\(162, 218, 255|rgba\(255, 208, 168/,
  );
  assert.doesNotMatch(
    iosBarSource,
    /@shopify\/react-native-skia|makeImageFromView|captureTabBarSnapshot|SkiaLiquidGlassLensOverlay|TEMP-PROBE|IosGlassProbe/,
  );

  // 6. NEVER sets `opacity: 0` on `GlassView` ancestor when concealed; uses off-screen `translateY` with `opacity: 1`.
  assert.doesNotMatch(iosBarSource, /isConcealed \? \{ opacity: 0 \}/);
  assert.match(
    iosBarSource,
    /const hostTransform = isConcealed\s*\?\s*\[\{ translateY: metrics\.height \+ 64 \}\]\s*:\s*concealedTransform/,
  );
  assert.match(
    iosBarSource,
    /testID="ios-liquid-glass-tab-bar"[\s\S]*?pointerEvents=\{isConcealed \? 'none' : 'box-none'\}[\s\S]*?opacity:\s*1,/,
  );

  // 7. Crash-safe PanResponder + spring follow + strict iOS-only delegation keeping Android 100% untouched.
  assert.match(navigatorSource, /if \(Platform\.OS === 'ios'\)\s*\{\s*return \(\s*<IosLiquidGlassTabBar/);
  assert.match(iosBarSource, /if \(Platform\.OS !== 'ios' \|\| isHiddenByOption\)/);
  assert.match(iosBarSource, /PanResponder\.create\(/);
  assert.match(iosBarSource, /DRAG_FOLLOW_SPRING/);
  assert.doesNotMatch(iosBarSource, /react-native-gesture-handler|runOnJS/);

  // 8. `SceneLayer` memo comparator compares `descriptor.options.sceneStyle` (fixes iOS Chart Fullscreen gap & Light/Dark strip).
  const sceneLayerMemoIdx = navigatorSource.indexOf('const SceneLayer = memo');
  const sceneLayerMemoEnd = navigatorSource.indexOf('function resolveInsets', sceneLayerMemoIdx);
  assert.ok(sceneLayerMemoIdx > 0 && sceneLayerMemoEnd > sceneLayerMemoIdx);
  const sceneLayerSource = navigatorSource.slice(sceneLayerMemoIdx, sceneLayerMemoEnd);
  assert.match(
    sceneLayerSource,
    /previous\.descriptor\.options\.sceneStyle === next\.descriptor\.options\.sceneStyle/,
  );

  // Tabs layout omits Android BlurTargetView wrapper (no-FBO frosted surface on Android), while
  // Chart iOS bottom dock reserve and 120Hz UI-thread blue scrub highlight remain intact.
  assert.doesNotMatch(layoutSource, /BlurTargetView/);
  assert.match(layoutSource, /Platform\.OS === 'ios' && !shouldHideMenu[\s\S]*paddingBottom: tabBarHeight/);
  assert.match(layoutSource, /getIosLiquidGlassFastTabLayers/);
  assert.match(iosFastTabLayersSource, /export const IosLiquidGlassFastTabLayers = memo/);
  assert.match(iosFastTabLayersSource, /highlightedIndexShared\.value === slotIndex \? 1 : 0/);
  assert.match(iosBarSource, /const highlightedIndexShared = useSharedValue\(state\.index\)/);
  assert.match(iosBarSource, /IosLiquidGlassTabSlotHighlightContext\.Provider/);
  // Zero white border shadow / hazy inner glow bands around the circular glass pill or lifted droplet.
  assert.doesNotMatch(
    iosBarSource,
    /lensSideFresnelGradient|lensMeniscusGradient|dropletTopCaustic|dropletInnerRim|restingPillTopSheen|topSheenGradient/,
  );
  assert.match(iosBarSource, /borderWidth:\s*0\.75,\s*borderColor:\s*glass\.lensEdgeBorder/);
});

test('iOS built-in NativeTabs runtime activates safely on iOS 16.4–26+ binaries (classic UIKit on iOS 16–18, Liquid Glass on iOS 26+) and stays strictly off on Android/Web/legacy binaries', () => {
  const fakeNativeTabs = (() => null) as any;

  // Android and Web NEVER load native iOS tabs.
  assert.equal(resolveIosNativeLiquidGlassTabsRuntime('android'), null);
  assert.equal(resolveIosNativeLiquidGlassTabsRuntime('web'), null);

  // iOS 16.4–18 binary with RNSTabsHostIOS + RNSTabsScreenIOS (no Liquid Glass) activates Apple's native UITabBarController with classic UIKit styling.
  const resolvedClassic = resolveIosNativeLiquidGlassTabsRuntime('ios', {
    isIos26LiquidGlassAvailable: () => false,
    hasNativeComponent: (name) => name === 'RNSTabsHostIOS' || name === 'RNSTabsScreenIOS',
    loadNativeTabsModule: () => ({ NativeTabs: fakeNativeTabs }),
  });
  assert.equal(resolvedClassic?.NativeTabs, fakeNativeTabs);
  assert.equal(resolvedClassic?.isLiquidGlass, false);

  // Older App Store iOS binary missing RNSTabsHostIOS or RNSTabsScreenIOS never crashes via OTA.
  assert.equal(
    resolveIosNativeLiquidGlassTabsRuntime('ios', {
      isIos26LiquidGlassAvailable: () => true,
      hasNativeComponent: (name) => name === 'RNSTabsHostIOS',
      loadNativeTabsModule: () => ({ NativeTabs: fakeNativeTabs }),
    }),
    null,
  );
  assert.equal(
    resolveIosNativeLiquidGlassTabsRuntime('ios', {
      isIos26LiquidGlassAvailable: () => false,
      hasNativeComponent: () => false,
      loadNativeTabsModule: () => ({ NativeTabs: fakeNativeTabs }),
    }),
    null,
  );

  // iOS 26+ binary with Liquid Glass + RNSTabsHostIOS + RNSTabsScreenIOS activates Apple's real UITabBarController with native Liquid Glass.
  const resolved = resolveIosNativeLiquidGlassTabsRuntime('ios', {
    isIos26LiquidGlassAvailable: () => true,
    hasNativeComponent: (name) => name === 'RNSTabsHostIOS' || name === 'RNSTabsScreenIOS',
    loadNativeTabsModule: () => ({ NativeTabs: fakeNativeTabs }),
  });
  assert.equal(resolved?.NativeTabs, fakeNativeTabs);
  assert.equal(resolved?.isLiquidGlass, true);

  const nativeTabsSource = readSource('src/ui/navigation/IosNativeLiquidGlassTabs.tsx');
  assert.match(nativeTabsSource, /isLiquidGlass = true/);
  assert.match(nativeTabsSource, /colorScheme:\s*\(isDark \? 'dark' : 'light'\)/);
  assert.match(nativeTabsSource, /tintColor=\{activeColor\}/);
  assert.match(nativeTabsSource, /blurEffect=\{classicIosBlurEffect\}/);
  assert.match(nativeTabsSource, /disableTransparentOnScrollEdge=\{!isLiquidGlass \? true : undefined\}/);
  assert.match(nativeTabsSource, /hidden=\{hidden\}/);
  assert.match(nativeTabsSource, /minimizeBehavior="never"/);
  assert.match(nativeTabsSource, /disableAutomaticContentInsets/);
  assert.match(nativeTabsSource, /BottomTabBarHeightContext\.Provider/);
  assert.match(nativeTabsSource, /useTradeTabFloatingPnlValue/);
  // Keep Apple's built-in iOS 26 adaptive Liquid Glass vibrancy for unselected tabs and
  // avoid rebuilding UITabBarAppearance on every 500ms P/L tick.
  assert.doesNotMatch(nativeTabsSource, /\biconColor=|\blabelStyle=/);
  assert.match(nativeTabsSource, /\[tradePnlColor\]/);
  assert.match(layoutSource, /loadIosNativeLiquidGlassTabsRuntime\(Platform\.OS\)/);
  assert.match(layoutSource, /<IosNativeLiquidGlassTabs[\s\S]*isLiquidGlass=\{iosNativeTabsRuntime\.isLiquidGlass\}/);
});

test('IosLiquidGlassTabBar clears fast tab visual state when tabPress is defaultPrevented', () => {
  assert.match(iosBarSource, /clearFastTabVisual/);
  assert.match(
    iosBarSource,
    /const visualRevision =\s*index !== stateIndexRef\.current\s*\?\s*showFastTabVisual\(route\.name as FastTabRouteName\)\s*:\s*null;[\s\S]*if \(event\.defaultPrevented\) \{[\s\S]*clearFastTabVisual\(visualRevision \?\? undefined\);/,
  );
});
