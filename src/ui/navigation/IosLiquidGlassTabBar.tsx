// ============================================================================
// FILE: src/ui/navigation/IosLiquidGlassTabBar.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Renders the iOS-only Floating Centered Liquid Glass bottom tab bar
//   modeled on Apple's iOS 26 Liquid Glass UITabBar:
//     1. Floating centered frosted capsule (`BlurView` + smoked/frosted body
//        wash + diagonal Fresnel specular glass rim + soft ambient elevation
//        shadow) hovering above the iOS Home Indicator so underlying list
//        content blurs organically through the pill.
//     2. Resting inset translucent selection pill behind the active tab that
//        glides smoothly with UI-thread spring physics on tap.
//     3. Interactive press-and-hold / drag-to-scrub 3D Liquid Glass Magnifying
//        Lens bubble:
//        - Swells cleanly above and below the capsule edges (`overflow: 'visible'`)
//        - Tracks the finger continuously at 60/120Hz on the UI thread with
//          rubber-band edge bounce and fluid velocity jelly stretch (`scaleX` /
//          `scaleY`)
//        - Draws an iridescent prismatic chromatic dispersion rim + crisp
//          white meniscus specular ring + convex top dome highlight
//        - Magnifies each hovered tab icon/label cleanly under the lens and
//          switches tabs live with zero latency via `showFastTabVisual`.
//
//   Strictly iOS-only: Android and Web continue using their existing tab bar
//   unchanged.
// ============================================================================

import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CommonActions, NavigationProvider } from '@react-navigation/native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';

import { useThemeMode } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { resolveIosFloatingTabBarMetrics } from '../layout/bottomTabBar';
import {
  fastTabVisualController,
  showFastTabVisual,
  type FastTabRouteName,
} from './fastTabVisualController';
import {
  computeLiquidJellyScale,
  computeRubberBandCenterX,
  resolveTabIndexForTrackX,
} from './iosLiquidGlassMath';

export {
  computeLiquidJellyScale,
  computeRubberBandCenterX,
  resolveTabIndexForTrackX,
};

// Extra vertical height (pt) added to the inflated Liquid Glass lens so it visibly overhangs above & below the pill during scrubbing.
const LENS_EXTRA_HEIGHT = 14;

// Horizontal width multiplier of the inflated Liquid Glass lens relative to one tab slot.
const LENS_WIDTH_MULTIPLIER = 1.24;

// Spring tuning for silky, buoyant iOS 26 Liquid Glass motion.
const PILL_SPRING_CONFIG = {
  damping: 20,
  stiffness: 290,
  mass: 0.72,
};

const LENS_SPRING_CONFIG = {
  damping: 18,
  stiffness: 270,
  mass: 0.68,
};

// Per-tab slot wrapper that subtly magnifies & lifts the hovered icon/label while the convex Liquid Glass lens passes over it.
const IosLiquidGlassTabSlot = memo(function IosLiquidGlassTabSlot({
  index,
  slotWidth,
  lensCenterX,
  lensProgress,
  children,
}: {
  index: number;
  slotWidth: number;
  lensCenterX: SharedValue<number>;
  lensProgress: SharedValue<number>;
  children: React.ReactNode;
}) {
  const animatedSlotStyle = useAnimatedStyle(() => {
    if (slotWidth <= 0 || lensProgress.value <= 0.005) {
      return {
        transform: [{ scale: 1 }, { translateY: 0 }],
      };
    }
    const itemCenter = (index + 0.5) * slotWidth;
    const distance = Math.abs(lensCenterX.value - itemCenter);
    const proximity = Math.max(0, 1 - distance / (slotWidth * 0.92));
    const scale = 1 + 0.14 * proximity * lensProgress.value;
    const translateY = -1.5 * proximity * lensProgress.value;
    return {
      transform: [{ scale }, { translateY }],
    };
  }, [index, slotWidth]);

  return (
    <Animated.View style={[styles.tabSlotWrap, animatedSlotStyle]}>
      {children}
    </Animated.View>
  );
});

// Theme tokens tuned to match Apple's iOS 26 Liquid Glass in both Dark and Light appearance.
function resolveGlassPalette(isDark: boolean) {
  if (isDark) {
    return {
      blurTint: 'systemUltraThinMaterialDark' as const,
      blurIntensity: 74,
      bodyGradient: ['rgba(30, 34, 42, 0.64)', 'rgba(16, 18, 24, 0.74)'] as const,
      topSheenGradient: ['rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.00)'] as const,
      outerRimStops: [
        'rgba(255, 255, 255, 0.36)',
        'rgba(210, 228, 255, 0.12)',
        'rgba(255, 255, 255, 0.07)',
        'rgba(255, 255, 255, 0.28)',
      ] as const,
      activePillBg: 'rgba(255, 255, 255, 0.14)',
      activePillBorder: 'rgba(255, 255, 255, 0.18)',
      lensDomeGradient: [
        'rgba(255, 255, 255, 0.24)',
        'rgba(255, 255, 255, 0.04)',
        'rgba(255, 255, 255, 0.02)',
        'rgba(255, 255, 255, 0.14)',
      ] as const,
      lensPrismOpacity: 0.78,
      lensMeniscusTop: 'rgba(255, 255, 255, 0.94)',
      lensMeniscusMid: 'rgba(255, 255, 255, 0.20)',
      lensMeniscusBottom: 'rgba(255, 255, 255, 0.74)',
      shadowColor: '#000000',
      shadowOpacity: 0.48,
      lensShadowOpacity: 0.44,
    };
  }

  return {
    blurTint: 'systemUltraThinMaterialLight' as const,
    blurIntensity: 78,
    bodyGradient: ['rgba(255, 255, 255, 0.70)', 'rgba(238, 243, 250, 0.58)'] as const,
    topSheenGradient: ['rgba(255, 255, 255, 0.52)', 'rgba(255, 255, 255, 0.00)'] as const,
    outerRimStops: [
      'rgba(255, 255, 255, 0.96)',
      'rgba(195, 220, 255, 0.48)',
      'rgba(15, 23, 42, 0.10)',
      'rgba(255, 255, 255, 0.84)',
    ] as const,
    activePillBg: 'rgba(15, 23, 42, 0.08)',
    activePillBorder: 'rgba(255, 255, 255, 0.85)',
    lensDomeGradient: [
      'rgba(255, 255, 255, 0.46)',
      'rgba(255, 255, 255, 0.08)',
      'rgba(255, 255, 255, 0.04)',
      'rgba(255, 255, 255, 0.28)',
    ] as const,
    lensPrismOpacity: 0.64,
    lensMeniscusTop: 'rgba(255, 255, 255, 0.98)',
    lensMeniscusMid: 'rgba(15, 23, 42, 0.10)',
    lensMeniscusBottom: 'rgba(255, 255, 255, 0.88)',
    shadowColor: '#0F172A',
    shadowOpacity: 0.16,
    lensShadowOpacity: 0.20,
  };
}

export type IosLiquidGlassTabBarProps = {
  state: BottomTabBarProps['state'];
  navigation: BottomTabBarProps['navigation'];
  descriptors: BottomTabBarProps['descriptors'];
  buildHref: (name: string, params?: object) => string | undefined;
  onHeightChange?: (height: number) => void;
  hiddenForKeyboard: boolean;
  tabBarStyle?: StyleProp<ViewStyle>;
};

export const IosLiquidGlassTabBar = memo(function IosLiquidGlassTabBar({
  state,
  navigation,
  descriptors,
  buildHref,
  onHeightChange,
  hiddenForKeyboard,
  tabBarStyle,
}: IosLiquidGlassTabBarProps) {
  const themeMode = useThemeMode();
  const isDark = themeMode === 'dark';
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const gradientPrefix = useId().replace(/:/g, '');

  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReduceMotion(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  const isLandscape = width > height;
  const availableWidth = Math.max(0, width - insets.left - insets.right);
  const metrics = useMemo(
    () =>
      resolveIosFloatingTabBarMetrics({
        availableWidth,
        safeAreaBottom: insets.bottom,
        isLandscape,
        viewportHeight: height,
        fontScale,
      }),
    [availableWidth, fontScale, height, insets.bottom, isLandscape],
  );

  // Extract display/visibility/transform overrides passed from `app/(tabs)/_layout.tsx`
  // (e.g. `display: 'none'` for fullscreen Chart / Search, `opacity` + `translateY` for Trade Action Sheet concealment, `bottom` lift).
  const flattenedStyle = useMemo(
    () => (StyleSheet.flatten(tabBarStyle) ?? {}) as ViewStyle,
    [tabBarStyle],
  );
  const isHiddenByOption = flattenedStyle.display === 'none';

  // Report total floating footprint to `BottomTabBarHeightContext` so screen consumers stay in sync.
  useEffect(() => {
    if (!isHiddenByOption && metrics.height > 0) {
      onHeightChange?.(metrics.height);
    }
  }, [isHiddenByOption, metrics.height, onHeightChange]);

  const tabCount = Math.max(1, state.routes.length);
  const trackWidth = Math.max(0, metrics.pillWidth - metrics.innerPadding * 2);
  const slotWidth = trackWidth / tabCount;
  const restingPillHeight = Math.max(40, metrics.pillHeight - metrics.innerPadding * 2);
  const lensHeight = metrics.pillHeight + LENS_EXTRA_HEIGHT;
  const lensWidth = Math.max(slotWidth * LENS_WIDTH_MULTIPLIER, restingPillHeight + 12);

  // Keep fresh references to routes/navigation for UI-thread `runOnJS` scrub callbacks.
  const routesRef = useRef(state.routes);
  routesRef.current = state.routes;
  const stateKeyRef = useRef(state.key);
  stateKeyRef.current = state.key;
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;

  // UI-thread Reanimated shared values driving the floating capsule & 3D magnifying lens.
  const initialCenterX = (state.index + 0.5) * slotWidth;
  const activeIndexShared = useSharedValue(state.index);
  const lensCenterX = useSharedValue(initialCenterX);
  const lensProgress = useSharedValue(0);
  const isScrubbingShared = useSharedValue(0);
  const stretchX = useSharedValue(1);
  const squishY = useSharedValue(1);
  const lastScrubIndexShared = useSharedValue(state.index);
  const reduceMotionShared = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    reduceMotionShared.value = reduceMotion ? 1 : 0;
  }, [reduceMotion, reduceMotionShared]);

  // Keep `lensCenterX` calibrated whenever viewport dimensions or active route change outside a live scrub.
  const animateToIndex = useCallback(
    (nextIndex: number, pulseLens: boolean) => {
      if (slotWidth <= 0) return;
      const clampedIndex = Math.max(0, Math.min(tabCount - 1, nextIndex));
      const targetCenter = (clampedIndex + 0.5) * slotWidth;
      const prevIndex = activeIndexShared.value;
      activeIndexShared.value = clampedIndex;
      lastScrubIndexShared.value = clampedIndex;

      if (isScrubbingShared.value === 1) return;

      if (reduceMotion) {
        lensCenterX.value = targetCenter;
        lensProgress.value = 0;
        stretchX.value = 1;
        squishY.value = 1;
        return;
      }

      lensCenterX.value = withSpring(targetCenter, PILL_SPRING_CONFIG);

      if (pulseLens && prevIndex !== clampedIndex) {
        // Brief buoyant iOS 26 liquid droplet hop when tapping across tabs.
        lensProgress.value = withSequence(
          withTiming(0.58, { duration: 115 }),
          withSpring(0, LENS_SPRING_CONFIG),
        );
        stretchX.value = withSequence(
          withTiming(1.12, { duration: 100 }),
          withSpring(1, PILL_SPRING_CONFIG),
        );
        squishY.value = withSequence(
          withTiming(0.94, { duration: 100 }),
          withSpring(1, PILL_SPRING_CONFIG),
        );
      }
    },
    [
      activeIndexShared,
      isScrubbingShared,
      lastScrubIndexShared,
      lensCenterX,
      lensProgress,
      reduceMotion,
      slotWidth,
      squishY,
      stretchX,
      tabCount,
    ],
  );

  // Sync with React Navigation route index changes & orientation/width changes.
  useEffect(() => {
    if (slotWidth <= 0 || isScrubbingShared.value === 1) return;
    const clampedIndex = Math.max(0, Math.min(tabCount - 1, state.index));
    const targetCenter = (clampedIndex + 0.5) * slotWidth;
    if (activeIndexShared.value !== clampedIndex) {
      animateToIndex(clampedIndex, true);
    } else {
      // Orientation or viewport resize: snap cleanly without unwanted bounce.
      lensCenterX.value = targetCenter;
    }
  }, [activeIndexShared, animateToIndex, isScrubbingShared, lensCenterX, slotWidth, state.index, tabCount]);

  // Listen to `fastTabVisualController` so taps on `FastTabBarButton` or Sidebar Drawer glide the liquid pill on frame 0!
  useEffect(() => {
    return fastTabVisualController.subscribe(() => {
      const visualName = fastTabVisualController.getSnapshot().routeName;
      if (!visualName) return;
      const idx = routesRef.current.findIndex((r) => r.name === visualName);
      if (idx >= 0 && idx !== activeIndexShared.value && isScrubbingShared.value === 0) {
        animateToIndex(idx, true);
      }
    });
  }, [activeIndexShared, animateToIndex, isScrubbingShared]);

  // Instant visual reveal while scrubbing horizontally across tabs.
  const previewScrubRoute = useCallback((index: number) => {
    const route = routesRef.current[index];
    if (!route) return;
    useUIState.getState().hideActionSheet();
    showFastTabVisual(route.name as FastTabRouteName);
  }, []);

  // Commit final route to React Navigation when the scrubbing finger lifts.
  const commitScrubRoute = useCallback((index: number) => {
    const route = routesRef.current[index];
    if (!route) return;
    showFastTabVisual(route.name as FastTabRouteName);
    const nav = navigationRef.current;
    const event = nav.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    });
    if (!event.defaultPrevented) {
      nav.dispatch({
        ...CommonActions.navigate(route.name, route.params),
        target: stateKeyRef.current,
      });
    }
  }, []);

  // Composed UI-thread press-and-hold + drag-to-scrub gesture for the iOS 26 Liquid Glass lens.
  // Quick taps stay handled with 0ms touch-down latency by `FastTabBarButton`.
  const scrubGesture = useMemo(() => {
    const minCenter = slotWidth * 0.5;
    const maxCenter = Math.max(minCenter, trackWidth - slotWidth * 0.5);

    const longPress = Gesture.LongPress()
      .minDuration(135)
      .maxDistance(18)
      .onStart((e) => {
        'worklet';
        if (slotWidth <= 0) return;
        const localX = e.x - metrics.innerPadding;
        const idx = resolveTabIndexForTrackX(localX, trackWidth, tabCount);
        isScrubbingShared.value = 1;
        lastScrubIndexShared.value = idx;
        activeIndexShared.value = idx;
        cancelAnimation(lensCenterX);
        cancelAnimation(lensProgress);
        lensCenterX.value = withSpring(
          computeRubberBandCenterX(localX, minCenter, maxCenter),
          LENS_SPRING_CONFIG,
        );
        lensProgress.value = reduceMotionShared.value === 1
          ? withTiming(1, { duration: 80 })
          : withSpring(1, LENS_SPRING_CONFIG);
      })
      .onFinalize(() => {
        'worklet';
        // If the user held and released without panning, settle the lens cleanly back down.
        if (isScrubbingShared.value === 1) {
          const targetIdx = lastScrubIndexShared.value;
          isScrubbingShared.value = 0;
          lensCenterX.value = withSpring((targetIdx + 0.5) * slotWidth, PILL_SPRING_CONFIG);
          lensProgress.value = withSpring(0, LENS_SPRING_CONFIG);
          stretchX.value = withSpring(1, PILL_SPRING_CONFIG);
          squishY.value = withSpring(1, PILL_SPRING_CONFIG);
        }
      });

    const pan = Gesture.Pan()
      .minDistance(8)
      .shouldCancelWhenOutside(false)
      .onStart((e) => {
        'worklet';
        if (slotWidth <= 0) return;
        const localX = e.x - metrics.innerPadding;
        const idx = resolveTabIndexForTrackX(localX, trackWidth, tabCount);
        isScrubbingShared.value = 1;
        lastScrubIndexShared.value = idx;
        activeIndexShared.value = idx;
        cancelAnimation(lensCenterX);
        cancelAnimation(lensProgress);
        lensCenterX.value = computeRubberBandCenterX(localX, minCenter, maxCenter);
        lensProgress.value = reduceMotionShared.value === 1
          ? withTiming(1, { duration: 80 })
          : withSpring(1, LENS_SPRING_CONFIG);
        runOnJS(previewScrubRoute)(idx);
      })
      .onUpdate((e) => {
        'worklet';
        if (slotWidth <= 0) return;
        const localX = e.x - metrics.innerPadding;
        lensCenterX.value = computeRubberBandCenterX(localX, minCenter, maxCenter);

        if (reduceMotionShared.value === 0) {
          const jelly = computeLiquidJellyScale(e.velocityX);
          stretchX.value = withTiming(jelly.scaleX, { duration: 55 });
          squishY.value = withTiming(jelly.scaleY, { duration: 55 });
        }

        const idx = resolveTabIndexForTrackX(localX, trackWidth, tabCount);
        if (idx !== lastScrubIndexShared.value) {
          lastScrubIndexShared.value = idx;
          activeIndexShared.value = idx;
          runOnJS(previewScrubRoute)(idx);
        }
      })
      .onEnd((e) => {
        'worklet';
        if (slotWidth <= 0) return;
        const localX = e.x - metrics.innerPadding;
        const finalIdx = resolveTabIndexForTrackX(localX, trackWidth, tabCount);
        lastScrubIndexShared.value = finalIdx;
        activeIndexShared.value = finalIdx;
        isScrubbingShared.value = 0;

        const targetCenter = (finalIdx + 0.5) * slotWidth;
        if (reduceMotionShared.value === 1) {
          lensCenterX.value = targetCenter;
          lensProgress.value = 0;
          stretchX.value = 1;
          squishY.value = 1;
        } else {
          lensCenterX.value = withSpring(targetCenter, PILL_SPRING_CONFIG);
          lensProgress.value = withSpring(0, LENS_SPRING_CONFIG);
          stretchX.value = withSpring(1, PILL_SPRING_CONFIG);
          squishY.value = withSpring(1, PILL_SPRING_CONFIG);
        }
        runOnJS(commitScrubRoute)(finalIdx);
      })
      .onFinalize((_e, success) => {
        'worklet';
        if (!success && isScrubbingShared.value === 1) {
          const idx = lastScrubIndexShared.value;
          isScrubbingShared.value = 0;
          lensCenterX.value = withSpring((idx + 0.5) * slotWidth, PILL_SPRING_CONFIG);
          lensProgress.value = withSpring(0, LENS_SPRING_CONFIG);
          stretchX.value = withSpring(1, PILL_SPRING_CONFIG);
          squishY.value = withSpring(1, PILL_SPRING_CONFIG);
          runOnJS(commitScrubRoute)(idx);
        }
      });

    return Gesture.Simultaneous(longPress, pan);
  }, [
    activeIndexShared,
    commitScrubRoute,
    isScrubbingShared,
    lastScrubIndexShared,
    lensCenterX,
    lensProgress,
    metrics.innerPadding,
    previewScrubRoute,
    reduceMotionShared,
    slotWidth,
    squishY,
    stretchX,
    tabCount,
    trackWidth,
  ]);

  // Resting inset selection capsule animated style (fades out cleanly as the lifted magnifying lens inflates).
  const restingPillAnimatedStyle = useAnimatedStyle(() => {
    const translateX = lensCenterX.value - slotWidth * 0.5;
    return {
      opacity: interpolate(lensProgress.value, [0, 0.45, 1], [1, 0.25, 0]),
      transform: [{ translateX }],
    };
  }, [slotWidth]);

  // Lifted 3D Liquid Glass Magnifying Lens animated style (inflates, glides, and stretches with liquid inertia).
  const liftedLensAnimatedStyle = useAnimatedStyle(() => {
    const p = lensProgress.value;
    const translateX = lensCenterX.value - lensWidth * 0.5;
    const baseScaleX = interpolate(p, [0, 1], [0.84, 1]);
    const baseScaleY = interpolate(p, [0, 1], [0.78, 1]);
    return {
      opacity: interpolate(p, [0, 0.12, 1], [0, 0.92, 1]),
      transform: [
        { translateX },
        { scaleX: baseScaleX * stretchX.value },
        { scaleY: baseScaleY * squishY.value },
      ],
    };
  }, [lensWidth]);

  const handleLayout = useCallback(
    (_event: LayoutChangeEvent) => {
      if (metrics.height > 0) {
        onHeightChange?.(metrics.height);
      }
    },
    [metrics.height, onHeightChange],
  );

  // Strictly iOS-only safeguard.
  if (Platform.OS !== 'ios' || isHiddenByOption) {
    return null;
  }

  const glass = resolveGlassPalette(isDark);
  const concealedOpacity =
    typeof flattenedStyle.opacity === 'number' ? flattenedStyle.opacity : 1;
  const concealedTransform = flattenedStyle.transform;
  const liftedBottom =
    typeof flattenedStyle.bottom === 'number' ? flattenedStyle.bottom : 0;

  return (
    <View
      testID="ios-liquid-glass-tab-bar"
      pointerEvents={hiddenForKeyboard || concealedOpacity === 0 ? 'none' : 'box-none'}
      onLayout={handleLayout}
      style={[
        styles.floatingOverlayHost,
        {
          bottom: liftedBottom,
          paddingBottom: metrics.bottomOffset,
          paddingLeft: Math.max(insets.left, 0),
          paddingRight: Math.max(insets.right, 0),
          opacity: hiddenForKeyboard ? 0 : concealedOpacity,
          transform: concealedTransform,
        },
      ]}
    >
      {/* Centered floating Liquid Glass capsule with soft elevation shadow. */}
      <View
        style={[
          styles.pillShadowShell,
          {
            width: metrics.pillWidth,
            height: metrics.pillHeight,
            borderRadius: metrics.pillRadius,
            shadowColor: glass.shadowColor,
            shadowOpacity: glass.shadowOpacity,
          },
        ]}
      >
        {/* Clipped translucent glass backdrop: live iOS BlurView + smoked/frosted wash + top sheen. */}
        <View
          pointerEvents="none"
          style={[
            styles.pillGlassClip,
            {
              borderRadius: metrics.pillRadius,
            },
          ]}
        >
          <BlurView
            tint={glass.blurTint}
            intensity={glass.blurIntensity}
            style={StyleSheet.absoluteFillObject}
          />
          <LinearGradient
            colors={glass.bodyGradient}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFillObject}
          />
          <LinearGradient
            colors={glass.topSheenGradient}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={styles.pillTopSheen}
          />
        </View>

        {/* Diagonal Fresnel specular glass rim around the floating capsule. */}
        {metrics.pillWidth > 0 ? (
          <Svg
            pointerEvents="none"
            width={metrics.pillWidth}
            height={metrics.pillHeight}
            style={StyleSheet.absoluteFillObject}
          >
            <Defs>
              <SvgLinearGradient
                id={`${gradientPrefix}_outerRim`}
                x1="0%"
                y1="0%"
                x2="100%"
                y2="100%"
              >
                <Stop offset="0%" stopColor={glass.outerRimStops[0]} />
                <Stop offset="34%" stopColor={glass.outerRimStops[1]} />
                <Stop offset="66%" stopColor={glass.outerRimStops[2]} />
                <Stop offset="100%" stopColor={glass.outerRimStops[3]} />
              </SvgLinearGradient>
            </Defs>
            <Rect
              x={0.75}
              y={0.75}
              width={Math.max(0, metrics.pillWidth - 1.5)}
              height={Math.max(0, metrics.pillHeight - 1.5)}
              rx={Math.max(0, metrics.pillRadius - 0.75)}
              ry={Math.max(0, metrics.pillRadius - 0.75)}
              fill="none"
              stroke={`url(#${gradientPrefix}_outerRim)`}
              strokeWidth={1.25}
            />
          </Svg>
        ) : null}

        {/* Resting frosted inset selection pill behind the active tab item. */}
        {slotWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            testID="ios-liquid-glass-resting-pill"
            style={[
              styles.restingActivePill,
              {
                left: metrics.innerPadding,
                top: metrics.innerPadding,
                width: slotWidth,
                height: restingPillHeight,
                borderRadius: restingPillHeight / 2,
                backgroundColor: glass.activePillBg,
                borderColor: glass.activePillBorder,
              },
              restingPillAnimatedStyle,
            ]}
          />
        ) : null}

        {/* Interactive 5-tab row wrapped in GestureDetector for silky drag-to-scrub & hold-to-magnify. */}
        <GestureDetector gesture={scrubGesture}>
          <View
            role="tablist"
            style={[
              styles.tabRow,
              {
                paddingHorizontal: metrics.innerPadding,
                height: metrics.pillHeight,
              },
            ]}
          >
            {state.routes.map((route, index) => {
              const focused = index === state.index;
              const descriptor = descriptors[route.key];
              const { options } = descriptor;
              const renderTabButton = options.tabBarButton!;

              const handlePress = () => {
                const event = navigation.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });

                if (!focused && !event.defaultPrevented) {
                  navigation.dispatch({
                    ...CommonActions.navigate(route.name, route.params),
                    target: state.key,
                  });
                }
              };

              const handleLongPress = () => {
                navigation.emit({
                  type: 'tabLongPress',
                  target: route.key,
                });
              };

              return (
                <IosLiquidGlassTabSlot
                  key={route.key}
                  index={index}
                  slotWidth={slotWidth}
                  lensCenterX={lensCenterX}
                  lensProgress={lensProgress}
                >
                  <NavigationProvider
                    route={route}
                    navigation={descriptor.navigation}
                  >
                    {renderTabButton({
                      href: buildHref(route.name, route.params),
                      onPress: handlePress,
                      onLongPress: handleLongPress,
                      accessibilityRole: 'tab',
                      accessibilityState: { selected: focused },
                      'aria-selected': focused,
                      accessibilityLabel: options.tabBarAccessibilityLabel,
                      testID: options.tabBarButtonTestID,
                      style: [styles.tabItemButton, options.tabBarItemStyle],
                      children: null,
                    })}
                  </NavigationProvider>
                </IosLiquidGlassTabSlot>
              );
            })}
          </View>
        </GestureDetector>

        {/* Lifted 3D Liquid Glass Magnifying Lens Bubble (overflows capsule edges during press/scrub with prismatic refraction rim). */}
        {slotWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            testID="ios-liquid-glass-lens"
            style={[
              styles.liftedLensContainer,
              {
                left: metrics.innerPadding,
                top: -(LENS_EXTRA_HEIGHT / 2),
                width: lensWidth,
                height: lensHeight,
                borderRadius: lensHeight / 2,
                shadowColor: glass.shadowColor,
                shadowOpacity: glass.lensShadowOpacity,
              },
              liftedLensAnimatedStyle,
            ]}
          >
            {/* Crystal-clear convex dome sheen (keeps magnified icons beneath razor sharp). */}
            <View
              style={[
                styles.liftedLensSurface,
                { borderRadius: lensHeight / 2 },
              ]}
            >
              <LinearGradient
                colors={glass.lensDomeGradient}
                locations={[0, 0.34, 0.72, 1]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFillObject}
              />
            </View>

            {/* Prismatic chromatic edge dispersion + bright white specular glass meniscus ring. */}
            <Svg
              width={lensWidth}
              height={lensHeight}
              style={StyleSheet.absoluteFillObject}
            >
              <Defs>
                <SvgLinearGradient
                  id={`${gradientPrefix}_prism`}
                  x1="0%"
                  y1="10%"
                  x2="100%"
                  y2="90%"
                >
                  <Stop offset="0%" stopColor="#38BDF8" stopOpacity={glass.lensPrismOpacity} />
                  <Stop offset="22%" stopColor="#818CF8" stopOpacity={glass.lensPrismOpacity * 0.9} />
                  <Stop offset="48%" stopColor="#F472B6" stopOpacity={glass.lensPrismOpacity * 0.85} />
                  <Stop offset="74%" stopColor="#FBBF24" stopOpacity={glass.lensPrismOpacity * 0.9} />
                  <Stop offset="100%" stopColor="#34D399" stopOpacity={glass.lensPrismOpacity} />
                </SvgLinearGradient>
                <SvgLinearGradient
                  id={`${gradientPrefix}_meniscus`}
                  x1="15%"
                  y1="0%"
                  x2="85%"
                  y2="100%"
                >
                  <Stop offset="0%" stopColor={glass.lensMeniscusTop} />
                  <Stop offset="46%" stopColor={glass.lensMeniscusMid} />
                  <Stop offset="100%" stopColor={glass.lensMeniscusBottom} />
                </SvgLinearGradient>
              </Defs>

              {/* Soft outer prismatic refraction halo along the curved lens boundary. */}
              <Rect
                x={1.75}
                y={1.75}
                width={Math.max(0, lensWidth - 3.5)}
                height={Math.max(0, lensHeight - 3.5)}
                rx={Math.max(0, lensHeight / 2 - 1.75)}
                ry={Math.max(0, lensHeight / 2 - 1.75)}
                fill="none"
                stroke={`url(#${gradientPrefix}_prism)`}
                strokeWidth={2.8}
              />

              {/* Crisp specular white glass meniscus edge. */}
              <Rect
                x={0.8}
                y={0.8}
                width={Math.max(0, lensWidth - 1.6)}
                height={Math.max(0, lensHeight - 1.6)}
                rx={Math.max(0, lensHeight / 2 - 0.8)}
                ry={Math.max(0, lensHeight / 2 - 0.8)}
                fill="none"
                stroke={`url(#${gradientPrefix}_meniscus)`}
                strokeWidth={1.3}
              />
            </Svg>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  floatingOverlayHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    zIndex: 40,
    overflow: 'visible',
  },

  pillShadowShell: {
    position: 'relative',
    overflow: 'visible',
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 24,
  },

  pillGlassClip: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },

  pillTopSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '46%',
  },

  restingActivePill: {
    position: 'absolute',
    borderWidth: StyleSheet.hairlineWidth,
  },

  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },

  tabSlotWrap: {
    flex: 1,
    alignSelf: 'stretch',
    justifyContent: 'center',
  },

  tabItemButton: {
    flex: 1,
    alignSelf: 'stretch',
    justifyContent: 'center',
    alignItems: 'center',
  },

  liftedLensContainer: {
    position: 'absolute',
    overflow: 'visible',
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
  },

  liftedLensSurface: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
});
