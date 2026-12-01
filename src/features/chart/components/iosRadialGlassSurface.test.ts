// =============================================================================
// FILE: src/features/chart/components/iosRadialGlassSurface.test.ts
//
// Tests the strictly iOS-only Liquid Glass radial menu surface:
//   - Android and Web are completely isolated (never render glass/blur).
//   - iOS 26+ mounts a single native GlassView only while visible (avoiding the
//     UIKit opacity: 0 UIGlassEffect drop bug and zeroing idle GPU cost).
//   - iOS 16–18 falls back cleanly to full-intensity frosted BlurView + Fresnel rim.
//   - iOS Reduce Transparency degrades to a high-contrast solid surface.
//   - Radial arc divider ticks sit at the exact 300° and 156° midpoints between
//     Timeframes and Chart Tool icons.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  IOS_RADIAL_ARC_DIVIDER_ANGLES,
  IOS_RADIAL_DIVIDER_TICK_HEIGHT,
  IOS_RADIAL_DIVIDER_TICK_WIDTH,
  buildIosRadialGlassPalette,
  computeRadialDividerTickLayout,
  resolveIosRadialGlassMode,
} from './iosRadialGlassModel';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('resolveIosRadialGlassMode strictly gates Liquid Glass to iOS and honors visibility & Reduce Transparency', () => {
  // Android & Web never activate glass mode.
  for (const platform of ['android', 'web']) {
    assert.equal(
      resolveIosRadialGlassMode({ platform, visible: true, hasNativeGlass: true, reduceTransparency: false }),
      'none',
    );
    assert.equal(
      resolveIosRadialGlassMode({ platform, visible: false, hasNativeGlass: false, reduceTransparency: true }),
      'none',
    );
  }

  // Hidden iOS menu unmounts live blur/glass to avoid idle WKWebView GPU work and opacity: 0 UIGlassEffect drop.
  assert.equal(
    resolveIosRadialGlassMode({ platform: 'ios', visible: false, hasNativeGlass: true, reduceTransparency: false }),
    'instant-backing',
  );
  assert.equal(
    resolveIosRadialGlassMode({ platform: 'ios', visible: false, hasNativeGlass: false, reduceTransparency: false }),
    'instant-backing',
  );

  // Visible iOS 26+ selects native Liquid Glass; iOS 16–18 falls back to frosted BlurView.
  assert.equal(
    resolveIosRadialGlassMode({ platform: 'ios', visible: true, hasNativeGlass: true, reduceTransparency: false }),
    'native-liquid-glass',
  );
  assert.equal(
    resolveIosRadialGlassMode({ platform: 'ios', visible: true, hasNativeGlass: false, reduceTransparency: false }),
    'blur-fallback',
  );

  // Reduce Transparency overrides live glass/blur on iOS.
  assert.equal(
    resolveIosRadialGlassMode({ platform: 'ios', visible: true, hasNativeGlass: true, reduceTransparency: true }),
    'reduced-transparency',
  );
  assert.equal(
    resolveIosRadialGlassMode({ platform: 'ios', visible: false, hasNativeGlass: true, reduceTransparency: true }),
    'reduced-transparency',
  );
});

test('buildIosRadialGlassPalette provides distinct high-contrast dark and light frosted tokens', () => {
  const dark = buildIosRadialGlassPalette(true);
  const light = buildIosRadialGlassPalette(false);

  assert.equal(dark.blurTint, 'systemThinMaterialDark');
  assert.equal(light.blurTint, 'systemThinMaterialLight');
  assert.ok(dark.blurIntensity >= 90);
  assert.ok(light.blurIntensity >= 90);
  assert.equal(dark.rimGradient.length, 4);
  assert.equal(light.rimGradient.length, 4);
  assert.notEqual(dark.reducedTransparencyBg, light.reducedTransparencyBg);
  assert.notEqual(dark.innerApertureBg, light.innerApertureBg);
});

test('computeRadialDividerTickLayout places ticks radially on the ring centerline at 300° and 156°', () => {
  assert.deepEqual([...IOS_RADIAL_ARC_DIVIDER_ANGLES], [300, 156]);

  const menuSize = 224;
  const ringWidth = 36;
  const expectedRadius = menuSize / 2 - ringWidth / 2;
  const center = menuSize / 2;

  for (const angle of IOS_RADIAL_ARC_DIVIDER_ANGLES) {
    const tick = computeRadialDividerTickLayout(angle, menuSize, ringWidth);
    assert.equal(tick.rotate, `${angle}deg`);

    const tickCenterX = tick.left + IOS_RADIAL_DIVIDER_TICK_WIDTH / 2;
    const tickCenterY = tick.top + IOS_RADIAL_DIVIDER_TICK_HEIGHT / 2;
    const distanceFromCenter = Math.hypot(tickCenterX - center, tickCenterY - center);
    assert.ok(
      Math.abs(distanceFromCenter - expectedRadius) < 1e-6,
      `divider tick at ${angle}° must sit exactly on ring centerline radius ${expectedRadius}`,
    );
  }
});

test('ChartTapRadialMenu gates iOS Liquid Glass strictly to Platform.OS === ios and leaves Android ring intact', () => {
  const radialSource = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  const glassSource = readSource('src/features/chart/components/IosRadialGlassSurface.tsx');

  // Strictly iOS-only branch in ChartTapRadialMenu with original Android ring preserved in else branch.
  assert.match(radialSource, /const isIOS = Platform\.OS === 'ios';/);
  assert.match(
    radialSource,
    /\{isIOS \? \(\s*<IosRadialGlassSurface[\s\S]*?\/>[\s\S]*?\) : \(\s*<>[\s\S]*?<View style=\{\[styles\.ring, \{ borderColor: accentColor \}\]\} \/>[\s\S]*?<View pointerEvents="none" style=\{styles\.ringOuterBorder\} \/>[\s\S]*?<View pointerEvents="none" style=\{styles\.ringInnerBorder\} \/>[\s\S]*?<\/>\s*\)\}/,
  );

  // Active timeframe glass capsule is strictly iOS-only.
  assert.match(radialSource, /\{isIOS && isActive \? \(\s*<View pointerEvents="none" style=\{styles\.iosActiveTimeframePill\}>/);

  // IosRadialGlassSurface guards non-iOS platforms, uses OTA-safe runtime loader, single GlassView,
  // regular material, explicit colorScheme, Reduce Transparency listener, and non-interactive pointerEvents.
  assert.match(glassSource, /if \(!isIOS\) \{\s*return null;\s*\}/);
  assert.match(glassSource, /loadNativeIosGlassRuntime\(Platform\.OS\)/);
  assert.match(glassSource, /isReduceTransparencyEnabled/);
  assert.match(glassSource, /pointerEvents="none"/);
  assert.equal((glassSource.match(/<NativeGlassView\b/g) ?? []).length, 1);
  assert.match(
    glassSource,
    /<NativeGlassView[\s\S]*?key=\{`ios-radial-glass-\$\{glassColorScheme\}-\$\{anchorKey\}`\}[\s\S]*?glassEffectStyle="regular"[\s\S]*?colorScheme=\{glassColorScheme\}/,
  );
  assert.doesNotMatch(glassSource, /glassEffectStyle="clear"|dimezisBlurView|GlassContainer/);
});
