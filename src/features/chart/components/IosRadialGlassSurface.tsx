// =============================================================================
// FILE: src/features/chart/components/IosRadialGlassSurface.tsx
//
// Strictly iOS-only Apple Liquid Glass surface for the Chart Tap Radial Menu.
// Android and Web never render this component and keep the original flat ring.
//
// Architecture (100% OTA-safe, matching IosLiquidGlassTabBar & QuotesSymbolActionSheet):
//   - iOS 26+ (Xcode 26+ builds with `ExpoGlassEffect` linked, probed safely via
//     `loadNativeIosGlassRuntime('ios')`): renders ONE pure circular hardware
//     UIKit `UIGlassEffect` (`GlassView` with `glassEffectStyle="regular"` and
//     explicit `colorScheme`), mounted only while `visible` is true so UIKit
//     never sees `opacity: 0` on a `GlassView` ancestor and drops the effect.
//   - iOS 16.4–18 / older binaries: renders a full-intensity UIKit `<BlurView>`
//     (`systemThinMaterialDark`/`Light`) framed by a 1px diagonal Fresnel
//     specular rim (`LinearGradient`) and translucent crystal body wash.
//   - iOS Reduce Transparency: degrades cleanly to a high-contrast solid dial.
//   - Pre-visible 0ms bridge: while hidden (`!visible`), unmounts live blur/glass
//     for zero idle GPU cost over the chart WKWebView and keeps a lightweight
//     translucent crystal shell so `showNow` renders seamlessly on frame 0.
//   - Precision radial dial detailing: sculpted 36pt outer control track wash,
//     crisp inner aperture bevel framing the center dismiss zone, two radial arc
//     divider ticks (300° & 156°) separating Timeframes from Chart Tools, and a
//     whisper-subtle etched center close hub.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { loadNativeIosGlassRuntime } from '../../../ui/navigation/iosLiquidGlassRuntime';
import {
  IOS_RADIAL_ARC_DIVIDER_ANGLES,
  IOS_RADIAL_CENTER_HUB_SIZE,
  IOS_RADIAL_DIVIDER_TICK_HEIGHT,
  IOS_RADIAL_DIVIDER_TICK_WIDTH,
  buildIosRadialGlassPalette,
  computeRadialDividerTickLayout,
  resolveIosRadialGlassMode,
} from './iosRadialGlassModel';

export type IosRadialGlassSurfaceProps = Readonly<{
  size: number;
  ringWidth: number;
  visible: boolean;
  anchorKey: string;
  isDark: boolean;
}>;

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  shadowShell: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: 'transparent',
  },
  nativeGlassCircle: {
    ...StyleSheet.absoluteFillObject,
    borderCurve: 'continuous',
  },
  rimGradientFrame: {
    ...StyleSheet.absoluteFillObject,
    borderCurve: 'continuous',
    padding: 1,
  },
  frostedClipSurface: {
    flex: 1,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  outerContourBorder: {
    ...StyleSheet.absoluteFillObject,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  innerSpecularHairline: {
    position: 'absolute',
    top: 1,
    left: 1,
    right: 1,
    bottom: 1,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  trackLuminanceBand: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },
  innerAperture: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  centerHub: {
    width: IOS_RADIAL_CENTER_HUB_SIZE,
    height: IOS_RADIAL_CENTER_HUB_SIZE,
    borderRadius: IOS_RADIAL_CENTER_HUB_SIZE / 2,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dividerTick: {
    position: 'absolute',
    width: IOS_RADIAL_DIVIDER_TICK_WIDTH,
    height: IOS_RADIAL_DIVIDER_TICK_HEIGHT,
    borderRadius: IOS_RADIAL_DIVIDER_TICK_WIDTH / 2,
  },
});

export const IosRadialGlassSurface = memo(function IosRadialGlassSurface({
  size,
  ringWidth,
  visible,
  anchorKey,
  isDark,
}: IosRadialGlassSurfaceProps) {
  const isIOS = Platform.OS === 'ios';

  // Safely resolve Apple's native iOS 26 `expo-glass-effect` runtime once (100% OTA-safe:
  // returns null on Android, Web, iOS 16–18, or binaries built without Xcode 26 SDK).
  const nativeIosGlass = useMemo(
    () => (isIOS ? loadNativeIosGlassRuntime(Platform.OS) : null),
    [isIOS],
  );

  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    if (!isIOS) {
      return undefined;
    }

    let mounted = true;
    if (typeof AccessibilityInfo.isReduceTransparencyEnabled === 'function') {
      void AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
        if (mounted) {
          setReduceTransparency(enabled);
        }
      });
    }

    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduceTransparency,
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [isIOS]);

  const palette = useMemo(() => buildIosRadialGlassPalette(isDark), [isDark]);

  const dividerTicks = useMemo(
    () =>
      IOS_RADIAL_ARC_DIVIDER_ANGLES.map((angle) => ({
        angle,
        ...computeRadialDividerTickLayout(angle, size, ringWidth),
      })),
    [ringWidth, size],
  );

  if (!isIOS) {
    return null;
  }

  const outerRadius = size / 2;
  const innerDiameter = size - ringWidth * 2;
  const innerRadius = innerDiameter / 2;
  const glassColorScheme = isDark ? 'dark' : 'light';
  const NativeGlassView = nativeIosGlass?.GlassView ?? null;

  const mode = resolveIosRadialGlassMode({
    platform: Platform.OS,
    visible,
    hasNativeGlass: Boolean(NativeGlassView),
    reduceTransparency,
  });

  const shadowStyle = {
    width: size,
    height: size,
    borderRadius: outerRadius,
    shadowColor: palette.shadowColor,
    shadowOpacity: palette.shadowOpacity,
    shadowRadius: palette.shadowRadius,
    shadowOffset: { width: 0, height: palette.shadowOffsetY },
  };

  return (
    <View
      pointerEvents="none"
      accessible={false}
      testID="ios-radial-glass-surface"
      style={[styles.root, { width: size, height: size }]}
    >
      {/* z0: Floating optical Liquid Glass circular platter + ambient elevation shadow */}
      <View style={[styles.shadowShell, shadowStyle]}>
        {mode === 'native-liquid-glass' && NativeGlassView ? (
          <>
            {/* Mounted strictly while visible and keyed per open anchor + theme so UIKit
                never drops UIGlassEffect after hidden opacity: 0 cycles. */}
            <NativeGlassView
              key={`ios-radial-glass-${glassColorScheme}-${anchorKey}`}
              testID="ios-radial-native-glass"
              glassEffectStyle="regular"
              colorScheme={glassColorScheme}
              style={[styles.nativeGlassCircle, { borderRadius: outerRadius }]}
            />
            <View
              style={[
                styles.outerContourBorder,
                {
                  borderRadius: outerRadius,
                  borderColor: palette.nativeGlassOuterBorderColor,
                },
              ]}
            />
            <View
              style={[
                styles.innerSpecularHairline,
                {
                  borderRadius: outerRadius - 1,
                  borderColor: palette.nativeGlassInnerRimColor,
                },
              ]}
            />
          </>
        ) : mode === 'blur-fallback' ? (
          <LinearGradient
            colors={[...palette.rimGradient]}
            locations={[0, 0.34, 0.68, 1]}
            start={{ x: 0.08, y: 0.02 }}
            end={{ x: 0.92, y: 0.98 }}
            testID="ios-radial-blur-rim"
            style={[styles.rimGradientFrame, { borderRadius: outerRadius }]}
          >
            <View
              style={[
                styles.frostedClipSurface,
                {
                  borderRadius: outerRadius - 1,
                  borderColor: palette.innerBevelBorderColor,
                },
              ]}
            >
              <BlurView
                intensity={palette.blurIntensity}
                tint={palette.blurTint}
                style={StyleSheet.absoluteFillObject}
              />
              <LinearGradient
                colors={[...palette.bodyGradient]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFillObject}
              />
            </View>
          </LinearGradient>
        ) : (
          /* Reduced Transparency solid dial OR lightweight 0ms pre-visible bridge for showNow */
          <View
            testID={
              mode === 'reduced-transparency'
                ? 'ios-radial-reduced-transparency'
                : 'ios-radial-instant-backing'
            }
            style={[
              styles.outerContourBorder,
              {
                borderRadius: outerRadius,
                backgroundColor:
                  mode === 'reduced-transparency'
                    ? palette.reducedTransparencyBg
                    : palette.instantBackingBg,
                borderColor: palette.nativeGlassOuterBorderColor,
              },
            ]}
          />
        )}
      </View>

      {/* z1: Subtle outer 36pt control-track luminance bezel separating interactive ring from center */}
      <View
        style={[
          styles.trackLuminanceBand,
          {
            borderRadius: outerRadius,
            borderWidth: ringWidth,
            borderColor: palette.trackHighlightBorderColor,
          },
        ]}
      />

      {/* z2: Recessed inner dial aperture framing the center dismiss zone + subtle close hub */}
      <View
        style={[
          styles.innerAperture,
          {
            width: innerDiameter,
            height: innerDiameter,
            top: ringWidth,
            left: ringWidth,
            borderRadius: innerRadius,
            backgroundColor: palette.innerApertureBg,
            borderColor: palette.innerApertureBorderColor,
          },
        ]}
      >
        <View
          style={[
            styles.centerHub,
            {
              backgroundColor: palette.centerHubBg,
              borderColor: palette.centerHubBorderColor,
            },
          ]}
        >
          <Ionicons name="close" size={15} color={palette.centerHubIconColor} />
        </View>
      </View>

      {/* z3: Precision radial arc divider ticks separating Timeframes (right) from Chart Tools (left) */}
      {dividerTicks.map((tick) => (
        <View
          key={tick.angle}
          style={[
            styles.dividerTick,
            {
              left: tick.left,
              top: tick.top,
              backgroundColor: palette.dividerTickColor,
              transform: [{ rotate: tick.rotate }],
            },
          ]}
        />
      ))}
    </View>
  );
});

IosRadialGlassSurface.displayName = 'IosRadialGlassSurface';
