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
//     3. Crash-proof capture-phase `PanResponder` driving Reanimated UI-thread
//        `SharedValue`s at 60/120Hz (zero RNGH worklet cross-runtime calls on
//        iOS!) for BOTH instant taps and continuous finger-sliding
//        (scrubbing across all 5 tabs without lifting):
//        - Swells immediately into a luminous 3D Liquid Glass Magnifying Lens
//          overhanging above & below the capsule edges (`overflow: 'visible'`)
//        - Tracks the finger continuously 1:1 with rubber-band edge resistance
//          and fluid velocity jelly stretch (`scaleX` / `scaleY`)
//        - Draws dual-layer iridescent prismatic chromatic dispersion rims +
//          crisp white meniscus specular ring + convex top dome highlight
//        - Magnifies each hovered tab icon/label cleanly under the lens and
//          switches tabs live on frame 0 via `showFastTabVisual`, springing
//          smoothly back down into the calm resting pill on finger release.
//
//   Strictly iOS-only: Android and Web continue using their existing tab bar
//   unchanged.
// ============================================================================

import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CommonActions, NavigationProvider } from '@react-navigation/native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  PanResponder,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PanResponderGestureState,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  cancelAnimation,
  interpolate,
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
const LENS_EXTRA_HEIGHT = 20;

// Horizontal width multiplier of the inflated Liquid Glass lens relative to one tab slot.
const LENS_WIDTH_MULTIPLIER = 1.32;

// Minimum horizontal/vertical finger movement (pt) that immediately switches from tap into live Liquid Glass drag-to-scrub.
const SCRUB_START_DISTANCE_PX = 4;

// Hold duration (ms) before a stationary press inflates the Liquid Glass magnifying lens in place.
const HOLD_LENS_DELAY_MS = 105;

// Monotonic ASCII-only prefix counter so SVG `url(#...)` gradient IDs never contain React 19 guillemet characters.
let nextSvgGradientInstanceId = 0;

// Spring tuning for silky, buoyant iOS 26 Liquid Glass motion.
const PILL_SPRING_CONFIG = {
  damping: 20,
  stiffness: 290,
  mass: 0.72,
};

const LENS_SPRING_CONFIG = {
  damping: 17,
  stiffness: 280,
  mass: 0.66,
};

// Per-tab slot wrapper that smoothly magnifies & lifts the hovered icon/label while the convex Liquid Glass lens glides over it.
const IosLiquidGlassTabSlot = memo(function IosLiquidGlassTabSlot({
  index,
  slotWidthShared,
  lensCenterX,
  lensProgress,
  children,
}: {
  index: number;
  slotWidthShared: SharedValue<number>;
  lensCenterX: SharedValue<number>;
  lensProgress: SharedValue<number>;
  children: React.ReactNode;
}) {
  const animatedSlotStyle = useAnimatedStyle(() => {
    const sw = slotWidthShared.value;
    const lp = lensProgress.value;
    if (sw <= 0 || lp <= 0.005) {
      return {
        transform: [{ scale: 1 }, { translateY: 0 }],
      };
    }
    const itemCenter = (index + 0.5) * sw;
    const distance = Math.abs(lensCenterX.value - itemCenter);
    const proximity = Math.max(0, 1 - distance / (sw * 0.96));
    const scale = 1 + 0.2 * proximity * lp;
    const translateY = -2 * proximity * lp;
    return {
      transform: [{ scale }, { translateY }],
    };
  });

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
      lensBackGlow: 'rgba(255, 255, 255, 0.10)',
      lensDomeGradient: [
        'rgba(255, 255, 255, 0.28)',
        'rgba(255, 255, 255, 0.05)',
        'rgba(255, 255, 255, 0.02)',
        'rgba(255, 255, 255, 0.18)',
      ] as const,
      lensPrismOpacity: 0.88,
      lensMeniscusTop: 'rgba(255, 255, 255, 0.96)',
      lensMeniscusMid: 'rgba(255, 255, 255, 0.24)',
      lensMeniscusBottom: 'rgba(255, 255, 255, 0.80)',
      shadowColor: '#000000',
      shadowOpacity: 0.48,
      lensShadowOpacity: 0.50,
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
    lensBackGlow: 'rgba(255, 255, 255, 0.34)',
    lensDomeGradient: [
      'rgba(255, 255, 255, 0.52)',
      'rgba(255, 255, 255, 0.10)',
      'rgba(255, 255, 255, 0.04)',
      'rgba(255, 255, 255, 0.32)',
    ] as const,
    lensPrismOpacity: 0.72,
    lensMeniscusTop: 'rgba(255, 255, 255, 0.98)',
    lensMeniscusMid: 'rgba(15, 23, 42, 0.12)',
    lensMeniscusBottom: 'rgba(255, 255, 255, 0.90)',
    shadowColor: '#0F172A',
    shadowOpacity: 0.16,
    lensShadowOpacity: 0.22,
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

  // Pure ASCII SVG gradient prefix (`ioslg1`, `ioslg2`, ...) so iOS `react-native-svg` always resolves `url(#...)`.
  const gradientPrefixRef = useRef<string | null>(null);
  if (gradientPrefixRef.current === null) {
    nextSvgGradientInstanceId += 1;
    gradientPrefixRef.current = `ioslg${nextSvgGradientInstanceId}`;
  }
  const gradientPrefix = gradientPrefixRef.current;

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
  const lensWidth = Math.max(slotWidth * LENS_WIDTH_MULTIPLIER, restingPillHeight + 18);

  // Exact horizontal origin of the centered pill in screen coordinates, refined by `measureInWindow` on layout.
  const estimatedPillLeftX = Math.max(insets.left, 0) + (availableWidth - metrics.pillWidth) / 2;
  const pillShellRef = useRef<View>(null);
  const pillWindowLeftXRef = useRef(estimatedPillLeftX);
  pillWindowLeftXRef.current = estimatedPillLeftX;

  const measurePillWindowLeft = useCallback(() => {
    pillShellRef.current?.measureInWindow?.((x) => {
      if (typeof x === 'number' && Number.isFinite(x)) {
        pillWindowLeftXRef.current = x;
      }
    });
  }, []);

  // Mutable geometry & navigation refs read by our JS-thread `PanResponder` (zero stale closures, zero worklet crash risk).
  const geometryRef = useRef({
    innerPadding: metrics.innerPadding,
    trackWidth,
    slotWidth,
    tabCount,
    reduceMotion,
  });
  geometryRef.current = {
    innerPadding: metrics.innerPadding,
    trackWidth,
    slotWidth,
    tabCount,
    reduceMotion,
  };

  const routesRef = useRef(state.routes);
  routesRef.current = state.routes;
  const stateKeyRef = useRef(state.key);
  stateKeyRef.current = state.key;
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;

  // JS-side scrub lifecycle refs.
  const isTouchingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const activeIndexRef = useRef(state.index);
  const grantLocalXRef = useRef(0);
  const lastMoveLocalXRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // UI-thread Reanimated shared values (animated smoothly at 60/120Hz with zero JS-calling worklets!).
  const initialCenterX = (state.index + 0.5) * slotWidth;
  const slotWidthShared = useSharedValue(slotWidth);
  const lensWidthShared = useSharedValue(lensWidth);
  const lensCenterX = useSharedValue(initialCenterX);
  const lensProgress = useSharedValue(0);
  const stretchX = useSharedValue(1);
  const squishY = useSharedValue(1);

  useEffect(() => {
    slotWidthShared.value = slotWidth;
    lensWidthShared.value = lensWidth;
  }, [lensWidth, lensWidthShared, slotWidth, slotWidthShared]);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoldTimer(), [clearHoldTimer]);

  // Smooth spring glide for programmatic / sidebar / tap route transitions.
  const animateToIndex = useCallback(
    (nextIndex: number, pulseLens: boolean) => {
      const { slotWidth: sw, tabCount: count, reduceMotion: reduced } = geometryRef.current;
      if (sw <= 0) return;
      const clampedIndex = Math.max(0, Math.min(count - 1, nextIndex));
      const targetCenter = (clampedIndex + 0.5) * sw;
      const prevIndex = activeIndexRef.current;
      activeIndexRef.current = clampedIndex;

      if (isScrubbingRef.current) return;

      if (reduced) {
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
          withTiming(0.72, { duration: 115 }),
          withSpring(0, LENS_SPRING_CONFIG),
        );
        stretchX.value = withSequence(
          withTiming(1.14, { duration: 100 }),
          withSpring(1, PILL_SPRING_CONFIG),
        );
        squishY.value = withSequence(
          withTiming(0.93, { duration: 100 }),
          withSpring(1, PILL_SPRING_CONFIG),
        );
      }
    },
    [lensCenterX, lensProgress, squishY, stretchX],
  );

  // Sync with React Navigation route index changes & orientation/width changes.
  useEffect(() => {
    if (slotWidth <= 0 || isTouchingRef.current || isScrubbingRef.current) return;
    const clampedIndex = Math.max(0, Math.min(tabCount - 1, state.index));
    const targetCenter = (clampedIndex + 0.5) * slotWidth;
    if (activeIndexRef.current !== clampedIndex) {
      animateToIndex(clampedIndex, true);
    } else {
      lensCenterX.value = targetCenter;
    }
  }, [animateToIndex, lensCenterX, slotWidth, state.index, tabCount]);

  // Listen to `fastTabVisualController` so sidebar drawer / external route flips glide the liquid pill immediately.
  useEffect(() => {
    return fastTabVisualController.subscribe(() => {
      if (isTouchingRef.current || isScrubbingRef.current) return;
      const visualName = fastTabVisualController.getSnapshot().routeName;
      if (!visualName) return;
      const idx = routesRef.current.findIndex((r) => r.name === visualName);
      if (idx >= 0 && idx !== activeIndexRef.current) {
        animateToIndex(idx, true);
      }
    });
  }, [animateToIndex]);

  // Instant frame-0 visual reveal while tapping or scrubbing across tabs.
  const previewTabAtIndex = useCallback((index: number) => {
    const route = routesRef.current[index];
    if (!route) return;
    useUIState.getState().hideActionSheet();
    showFastTabVisual(route.name as FastTabRouteName);
  }, []);

  // Commit final route to React Navigation on finger release.
  const commitTabAtIndex = useCallback((index: number) => {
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

  // Capture-phase iOS `PanResponder` owning both instant tap AND smooth slide-without-lifting-finger scrubbing.
  // Drives Reanimated UI-thread `SharedValue`s directly from JS responder events (100% crash-free on iOS!).
  const pillPanResponder = useMemo(() => {
    const resolveLocalXFromEvent = (evt: GestureResponderEvent): number => {
      const { innerPadding } = geometryRef.current;
      const pageX = evt.nativeEvent?.pageX;
      if (typeof pageX === 'number' && Number.isFinite(pageX)) {
        return pageX - pillWindowLeftXRef.current - innerPadding;
      }
      const locationX = evt.nativeEvent?.locationX;
      return typeof locationX === 'number' && Number.isFinite(locationX)
        ? locationX - innerPadding
        : 0;
    };

    const beginLensInflation = () => {
      const { reduceMotion: reduced } = geometryRef.current;
      cancelAnimation(lensCenterX);
      cancelAnimation(lensProgress);
      lensProgress.value = reduced
        ? withTiming(1, { duration: 75 })
        : withSpring(1, LENS_SPRING_CONFIG);
    };

    const updateLensAt = (localX: number, velocityX: number) => {
      const { slotWidth: sw, trackWidth: tw, tabCount: count, reduceMotion: reduced } = geometryRef.current;
      if (sw <= 0 || tw <= 0) return;

      const minCenter = sw * 0.5;
      const maxCenter = Math.max(minCenter, tw - sw * 0.5);
      const nextCenter = computeRubberBandCenterX(localX, minCenter, maxCenter);

      lensCenterX.value = nextCenter;

      if (!reduced) {
        const jelly = computeLiquidJellyScale(velocityX);
        stretchX.value = withTiming(jelly.scaleX, { duration: 60 });
        squishY.value = withTiming(jelly.scaleY, { duration: 60 });
      }

      const hoveredIdx = resolveTabIndexForTrackX(localX, tw, count);
      if (hoveredIdx !== activeIndexRef.current) {
        activeIndexRef.current = hoveredIdx;
        previewTabAtIndex(hoveredIdx);
      }
    };

    const settleLens = (finalLocalX: number) => {
      clearHoldTimer();
      const wasScrubbing = isScrubbingRef.current;
      isTouchingRef.current = false;
      isScrubbingRef.current = false;

      const { slotWidth: sw, trackWidth: tw, tabCount: count, reduceMotion: reduced } = geometryRef.current;
      if (sw <= 0 || tw <= 0) return;

      const finalIdx = resolveTabIndexForTrackX(finalLocalX, tw, count);
      const prevIdx = activeIndexRef.current;
      activeIndexRef.current = finalIdx;
      const targetCenter = (finalIdx + 0.5) * sw;

      if (reduced) {
        lensCenterX.value = targetCenter;
        lensProgress.value = 0;
        stretchX.value = 1;
        squishY.value = 1;
      } else if (wasScrubbing) {
        // Returning from inflated magnifying lens back into calm resting pill.
        lensCenterX.value = withSpring(targetCenter, PILL_SPRING_CONFIG);
        lensProgress.value = withSpring(0, LENS_SPRING_CONFIG);
        stretchX.value = withSpring(1, PILL_SPRING_CONFIG);
        squishY.value = withSpring(1, PILL_SPRING_CONFIG);
      } else if (prevIdx !== finalIdx) {
        lensCenterX.value = withSpring(targetCenter, PILL_SPRING_CONFIG);
        lensProgress.value = withSequence(
          withTiming(0.72, { duration: 115 }),
          withSpring(0, LENS_SPRING_CONFIG),
        );
        stretchX.value = withSequence(
          withTiming(1.14, { duration: 100 }),
          withSpring(1, PILL_SPRING_CONFIG),
        );
        squishY.value = withSequence(
          withTiming(0.93, { duration: 100 }),
          withSpring(1, PILL_SPRING_CONFIG),
        );
      } else {
        lensCenterX.value = withSpring(targetCenter, PILL_SPRING_CONFIG);
        lensProgress.value = withSpring(0, LENS_SPRING_CONFIG);
        stretchX.value = withSpring(1, PILL_SPRING_CONFIG);
        squishY.value = withSpring(1, PILL_SPRING_CONFIG);
      }

      commitTabAtIndex(finalIdx);
    };

    return PanResponder.create({
      // Capture all touches inside the floating iOS pill so both taps AND immediate finger-swipes work seamlessly without competing child handlers.
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,

      onPanResponderGrant: (evt: GestureResponderEvent) => {
        measurePillWindowLeft();
        clearHoldTimer();
        isTouchingRef.current = true;
        isScrubbingRef.current = false;

        const { slotWidth: sw, trackWidth: tw, tabCount: count, reduceMotion: reduced } = geometryRef.current;
        const localX = resolveLocalXFromEvent(evt);
        grantLocalXRef.current = localX;
        lastMoveLocalXRef.current = localX;

        if (sw <= 0 || tw <= 0) return;

        const tappedIdx = resolveTabIndexForTrackX(localX, tw, count);
        const prevIdx = activeIndexRef.current;

        // Instant frame-0 visual tab switch when tapping a different tab.
        if (tappedIdx !== prevIdx) {
          activeIndexRef.current = tappedIdx;
          previewTabAtIndex(tappedIdx);
          const targetCenter = (tappedIdx + 0.5) * sw;
          if (reduced) {
            lensCenterX.value = targetCenter;
          } else {
            lensCenterX.value = withSpring(targetCenter, PILL_SPRING_CONFIG);
            lensProgress.value = withSequence(
              withTiming(0.72, { duration: 115 }),
              withSpring(0, LENS_SPRING_CONFIG),
            );
            stretchX.value = withSequence(
              withTiming(1.14, { duration: 100 }),
              withSpring(1, PILL_SPRING_CONFIG),
            );
            squishY.value = withSequence(
              withTiming(0.93, { duration: 100 }),
              withSpring(1, PILL_SPRING_CONFIG),
            );
          }
        }

        // If finger stays down (press & hold), inflate the 3D Liquid Glass magnifying lens right under the finger.
        holdTimerRef.current = setTimeout(() => {
          holdTimerRef.current = null;
          if (!isTouchingRef.current || isScrubbingRef.current) return;
          isScrubbingRef.current = true;
          beginLensInflation();
          updateLensAt(lastMoveLocalXRef.current, 0);
        }, HOLD_LENS_DELAY_MS);
      },

      onPanResponderMove: (evt: GestureResponderEvent, gestureState: PanResponderGestureState) => {
        const localX = resolveLocalXFromEvent(evt);
        lastMoveLocalXRef.current = localX;

        const movedEnough =
          Math.abs(gestureState.dx) >= SCRUB_START_DISTANCE_PX ||
          Math.abs(gestureState.dy) >= SCRUB_START_DISTANCE_PX ||
          Math.abs(localX - grantLocalXRef.current) >= SCRUB_START_DISTANCE_PX;

        if (!isScrubbingRef.current && movedEnough) {
          clearHoldTimer();
          isScrubbingRef.current = true;
          beginLensInflation();
        }

        if (isScrubbingRef.current) {
          // `gestureState.vx` is in px/ms -> multiply by 1000 for px/s.
          updateLensAt(localX, gestureState.vx * 1000);
        }
      },

      onPanResponderRelease: (evt: GestureResponderEvent) => {
        const finalLocalX = isScrubbingRef.current
          ? resolveLocalXFromEvent(evt)
          : lastMoveLocalXRef.current;
        settleLens(finalLocalX);
      },

      onPanResponderTerminate: () => {
        settleLens(lastMoveLocalXRef.current);
      },
    });
  }, [
    clearHoldTimer,
    commitTabAtIndex,
    lensCenterX,
    lensProgress,
    measurePillWindowLeft,
    previewTabAtIndex,
    squishY,
    stretchX,
  ]);

  // Resting inset selection capsule animated style (fades out cleanly as the lifted magnifying lens inflates).
  const restingPillAnimatedStyle = useAnimatedStyle(() => {
    const sw = slotWidthShared.value;
    const translateX = lensCenterX.value - sw * 0.5;
    return {
      opacity: interpolate(lensProgress.value, [0, 0.45, 1], [1, 0.25, 0]),
      transform: [{ translateX }],
    };
  });

  // Subtle luminous glass glow behind the magnified tab while the lens floats above it (creates real 3D glass depth).
  const lensBackGlowAnimatedStyle = useAnimatedStyle(() => {
    const lw = lensWidthShared.value;
    const p = lensProgress.value;
    const translateX = lensCenterX.value - lw * 0.5;
    return {
      opacity: interpolate(p, [0, 0.2, 1], [0, 0.6, 1]),
      transform: [
        { translateX },
        { scaleX: interpolate(p, [0, 1], [0.82, 1]) * stretchX.value },
        { scaleY: interpolate(p, [0, 1], [0.78, 1]) * squishY.value },
      ],
    };
  });

  // Lifted 3D Liquid Glass Magnifying Lens animated style (inflates, glides, and stretches with liquid inertia).
  const liftedLensAnimatedStyle = useAnimatedStyle(() => {
    const lw = lensWidthShared.value;
    const p = lensProgress.value;
    const translateX = lensCenterX.value - lw * 0.5;
    const baseScaleX = interpolate(p, [0, 1], [0.82, 1]);
    const baseScaleY = interpolate(p, [0, 1], [0.76, 1]);
    return {
      opacity: interpolate(p, [0, 0.1, 1], [0, 0.94, 1]),
      transform: [
        { translateX },
        { scaleX: baseScaleX * stretchX.value },
        { scaleY: baseScaleY * squishY.value },
      ],
    };
  });

  const handleLayout = useCallback(
    (_event: LayoutChangeEvent) => {
      if (metrics.height > 0) {
        onHeightChange?.(metrics.height);
      }
      measurePillWindowLeft();
    },
    [measurePillWindowLeft, metrics.height, onHeightChange],
  );

  // Strictly iOS-only safeguard.
  if (Platform.OS !== 'ios' || isHiddenByOption) {
    return null;
  }

  const glass = resolveGlassPalette(isDark);
  const concealedOpacity =
    typeof flattenedStyle.opacity === 'number' ? flattenedStyle.opacity : 1;
  const concealedTransform = Array.isArray(flattenedStyle.transform)
    ? flattenedStyle.transform
    : undefined;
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
          ...(concealedTransform ? { transform: concealedTransform } : {}),
        },
      ]}
    >
      {/* Centered floating Liquid Glass capsule with soft elevation shadow and capture-phase swipe/tap responder. */}
      <View
        ref={pillShellRef}
        collapsable={false}
        onLayout={measurePillWindowLeft}
        {...pillPanResponder.panHandlers}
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

        {/* Soft luminous glass back-glow behind the magnified icon while scrubbing. */}
        {slotWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.liftedLensBackGlow,
              {
                left: metrics.innerPadding,
                top: -(LENS_EXTRA_HEIGHT / 2),
                width: lensWidth,
                height: lensHeight,
                borderRadius: lensHeight / 2,
                backgroundColor: glass.lensBackGlow,
              },
              lensBackGlowAnimatedStyle,
            ]}
          />
        ) : null}

        {/* Interactive 5-tab row (icons & labels swell cleanly as the convex glass lens passes over them). */}
        <View
          role="tablist"
          pointerEvents="none"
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
              commitTabAtIndex(index);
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
                slotWidthShared={slotWidthShared}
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

        {/* Lifted 3D Liquid Glass Magnifying Lens Bubble (overflows capsule edges during press/swipe with dual prismatic chromatic dispersion rims). */}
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
                locations={[0, 0.3, 0.72, 1]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFillObject}
              />
            </View>

            {/* Dual-layer prismatic chromatic edge dispersion + bright white specular glass meniscus ring. */}
            <Svg
              width={lensWidth}
              height={lensHeight}
              style={StyleSheet.absoluteFillObject}
            >
              <Defs>
                <SvgLinearGradient
                  id={`${gradientPrefix}_prismOuter`}
                  x1="0%"
                  y1="15%"
                  x2="100%"
                  y2="85%"
                >
                  <Stop offset="0%" stopColor="#22D3EE" stopOpacity={glass.lensPrismOpacity} />
                  <Stop offset="20%" stopColor="#60A5FA" stopOpacity={glass.lensPrismOpacity * 0.92} />
                  <Stop offset="42%" stopColor="#A78BFA" stopOpacity={glass.lensPrismOpacity * 0.88} />
                  <Stop offset="62%" stopColor="#F472B6" stopOpacity={glass.lensPrismOpacity * 0.9} />
                  <Stop offset="82%" stopColor="#FB923C" stopOpacity={glass.lensPrismOpacity * 0.92} />
                  <Stop offset="100%" stopColor="#34D399" stopOpacity={glass.lensPrismOpacity} />
                </SvgLinearGradient>
                <SvgLinearGradient
                  id={`${gradientPrefix}_prismInner`}
                  x1="100%"
                  y1="0%"
                  x2="0%"
                  y2="100%"
                >
                  <Stop offset="0%" stopColor="#FBBF24" stopOpacity={glass.lensPrismOpacity * 0.65} />
                  <Stop offset="35%" stopColor="#38BDF8" stopOpacity={glass.lensPrismOpacity * 0.72} />
                  <Stop offset="70%" stopColor="#E879F9" stopOpacity={glass.lensPrismOpacity * 0.62} />
                  <Stop offset="100%" stopColor="#2DD4BF" stopOpacity={glass.lensPrismOpacity * 0.68} />
                </SvgLinearGradient>
                <SvgLinearGradient
                  id={`${gradientPrefix}_meniscus`}
                  x1="15%"
                  y1="0%"
                  x2="85%"
                  y2="100%"
                >
                  <Stop offset="0%" stopColor={glass.lensMeniscusTop} />
                  <Stop offset="48%" stopColor={glass.lensMeniscusMid} />
                  <Stop offset="100%" stopColor={glass.lensMeniscusBottom} />
                </SvgLinearGradient>
              </Defs>

              {/* Soft outer prismatic refraction halo along the curved lens boundary. */}
              <Rect
                x={2.2}
                y={2.2}
                width={Math.max(0, lensWidth - 4.4)}
                height={Math.max(0, lensHeight - 4.4)}
                rx={Math.max(0, lensHeight / 2 - 2.2)}
                ry={Math.max(0, lensHeight / 2 - 2.2)}
                fill="none"
                stroke={`url(#${gradientPrefix}_prismOuter)`}
                strokeWidth={3.8}
              />

              {/* Counter-shifted inner chromatic dispersion shimmer. */}
              <Rect
                x={4.2}
                y={4.2}
                width={Math.max(0, lensWidth - 8.4)}
                height={Math.max(0, lensHeight - 8.4)}
                rx={Math.max(0, lensHeight / 2 - 4.2)}
                ry={Math.max(0, lensHeight / 2 - 4.2)}
                fill="none"
                stroke={`url(#${gradientPrefix}_prismInner)`}
                strokeWidth={1.8}
              />

              {/* Crisp specular white glass meniscus edge. */}
              <Rect
                x={0.9}
                y={0.9}
                width={Math.max(0, lensWidth - 1.8)}
                height={Math.max(0, lensHeight - 1.8)}
                rx={Math.max(0, lensHeight / 2 - 0.9)}
                ry={Math.max(0, lensHeight / 2 - 0.9)}
                fill="none"
                stroke={`url(#${gradientPrefix}_meniscus)`}
                strokeWidth={1.45}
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

  liftedLensBackGlow: {
    position: 'absolute',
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
