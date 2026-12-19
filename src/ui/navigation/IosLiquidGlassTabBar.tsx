// ============================================================================
// FILE: src/ui/navigation/IosLiquidGlassTabBar.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Renders the iOS-only Floating Centered Liquid Glass bottom tab bar
//   modeled on Apple's native iOS 26 Liquid Glass UITabBar:
//     1. Single hardware-native iOS 26 outer platter (`expo-glass-effect`
//        `GlassView` with `glassEffectStyle="regular"`, `borderCurve:
//        'continuous'`, non-interactive so UIKit touch flash never fights
//        PanResponder, zero glass-on-glass stacking, and zero circular-arc
//        SVG border mismatch). On iOS 16-18 / pre-Xcode-26 binaries, falls
//        back cleanly to a crisp frosted UIKit `<BlurView>`
//        (`systemThinMaterialDark`/`Light`) with continuous squircle rim.
//     2. Always-mounted, unified Reanimated active capsule & lifted watch-
//        crystal glass droplet at z1 (ABOVE the outer glass platter, BELOW
//        `tabRow` so icons & live Trade P/L NEVER blur, dim, or slice):
//          - At rest (`lensProgress = 0`): clean Apple inset selection pill.
//          - While lifted/gliding (`lensProgress -> 1`): morphs seamlessly at
//            120Hz into a 100% crystal-clear luminous droplet with crisp
//            pure-white `borderCurve: 'continuous'` specular Fresnel rim and
//            whisper-clean top/bottom pure-white meniscus sheen.
//     3. Real 120Hz UI-thread optical proximity magnification (`1.14x`,
//        `-1.2pt` lift) + live hovered-tab chrome highlighting via
//        `previewFastTabChrome` (lights up active blue + filled glyph directly
//        under the gliding droplet without thrashing the heavy screen scene).
//     4. Strictly preserves `opacity: 1` on `GlassView`'s ancestor even when
//        concealed (translates off-screen with `pointerEvents="none"`), so
//        UIKit NEVER permanently drops `UIGlassEffect`.
//     5. Smooth balanced iOS Taptic Engine feedback via optional `ExpoHaptics`
//        native module (completely silent on older binaries without
//        `ExpoHaptics` — zero harsh 400ms telephone buzzes!).
//
//   Strictly iOS-only: Android and Web continue using their existing tab bar
//   unchanged.
// ============================================================================

import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { CommonActions, NavigationProvider } from '@react-navigation/native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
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

import { useThemeMode } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { forceClearIosScrollPause } from '../../utils/iosScrollPauseState';
import { resolveIosFloatingTabBarMetrics } from '../layout/bottomTabBar';
import {
  clearFastTabChromePreview,
  clearFastTabVisual,
  fastTabVisualController,
  previewFastTabChrome,
  registerFastTabSidebarChromeApplier,
  showFastTabVisual,
  type FastTabRouteName,
} from './fastTabVisualController';
import {
  createIphoneMenubarHapticsController,
  isIosHapticsDevice,
  isIphoneDevice,
} from './iosLiquidGlassHaptics';
import { IosLiquidGlassTabSlotHighlightContext } from './iosLiquidGlassHighlightContext';
import {
  computeLiquidJellyScale,
  computeRubberBandCenterX,
  LENS_MAX_OVERSHOOT_PX,
  resolveTabIndexForTrackX,
} from './iosLiquidGlassMath';
import { loadNativeIosGlassRuntime } from './iosLiquidGlassRuntime';

export {
  computeLiquidJellyScale,
  computeRubberBandCenterX,
  isIosHapticsDevice,
  isIphoneDevice,
  LENS_MAX_OVERSHOOT_PX,
  resolveTabIndexForTrackX,
};

// Sleek Apple iOS 26 vertical overhang (10pt total = 5pt top / 5pt bottom) when lifted.
const LENS_EXTRA_HEIGHT = 10;

// Sleek Apple horizontal width multiplier of the lifted glass droplet relative to one tab slot.
const LENS_WIDTH_MULTIPLIER = 1.12;

// Minimum movement (pt) that transitions immediately from a tap into live Liquid Glass scrubbing.
const SCRUB_START_DISTANCE_PX = 3;

// Hold duration (ms) before a stationary press inflates the Liquid Glass droplet in place.
const HOLD_LENS_DELAY_MS = 85;

// Horizontal overshoot threshold (pt) past the first/last tab center before triggering the elastic edge bump.
const EDGE_BUMP_OVERSHOOT_PX = 6;

// Critically-damped, buoyant iOS 26 Liquid Glass spring presets.
const PILL_SETTLE_SPRING = {
  damping: 22,
  stiffness: 320,
  mass: 0.68,
};

const DRAG_FOLLOW_SPRING = {
  damping: 24,
  stiffness: 520,
  mass: 0.42,
};

const LENS_INFLATE_SPRING = {
  damping: 19,
  stiffness: 310,
  mass: 0.60,
};

// Crystal-clear Apple iOS 26 Liquid Glass tokens:
// Pure neutral monochrome glass with ZERO white inner-border shadow/glow bands,
// zero fake cyan/peach rainbow tint, zero BlurView fog inside the lifted droplet,
// and zero dark shadow smudge — matching Apple's actual clear iOS 26 UITabBar lens.
function resolveGlassPalette(isDark: boolean) {
  if (isDark) {
    return {
      blurTint: 'systemThinMaterialDark' as const,
      blurIntensity: 48,
      bodyGradient: ['rgba(255, 255, 255, 0.03)', 'rgba(14, 17, 23, 0.16)'] as const,
      outerBorderColor: 'rgba(255, 255, 255, 0.16)',
      activePillBg: 'rgba(255, 255, 255, 0.16)',
      lensEdgeBorder: 'rgba(255, 255, 255, 0.34)',
      reducedTransparencyBg: 'rgba(22, 24, 29, 0.94)',
    };
  }

  return {
    blurTint: 'systemThinMaterialLight' as const,
    blurIntensity: 56,
    bodyGradient: ['rgba(255, 255, 255, 0.24)', 'rgba(248, 250, 252, 0.18)'] as const,
    outerBorderColor: 'rgba(15, 23, 42, 0.08)',
    activePillBg: 'rgba(15, 23, 42, 0.065)',
    lensEdgeBorder: 'rgba(15, 23, 42, 0.14)',
    reducedTransparencyBg: 'rgba(248, 250, 252, 0.96)',
  };
}

// Smooth 120Hz UI-thread proximity optical magnifier (sleek Apple 1.14x scale & -1.2pt lift)
// rendered directly above the gliding watch-crystal droplet so icons & live Trade P/L stay razor-sharp.
const TabSlotMagnifier = memo(function TabSlotMagnifier({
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
  children: ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const p = lensProgress.value;
    const sw = slotWidthShared.value;
    if (p <= 0.01 || sw <= 0) {
      return {
        transform: [{ scale: 1 }, { translateY: 0 }],
      };
    }

    const slotCenter = (index + 0.5) * sw;
    const dist = Math.abs(lensCenterX.value - slotCenter);
    const rawProx = Math.max(0, 1 - dist / (sw * 0.88));
    const smoothProx = rawProx * rawProx * (3 - 2 * rawProx);
    return {
      transform: [
        { scale: 1 + 0.14 * p * smoothProx },
        { translateY: -1.2 * p * smoothProx },
      ],
    };
  });

  return (
    <Animated.View style={[styles.tabSlotWrap, animatedStyle]}>
      {children}
    </Animated.View>
  );
});

const IosLiquidGlassTabSlot = memo(function IosLiquidGlassTabSlot({
  route,
  index,
  focused,
  descriptor,
  buildHref,
  commitTabAtIndex,
  navigation,
  slotWidthShared,
  lensCenterX,
  lensProgress,
  highlightedIndexShared,
}: {
  route: BottomTabBarProps['state']['routes'][number];
  index: number;
  focused: boolean;
  descriptor: BottomTabBarProps['descriptors'][string];
  buildHref: (name: string, params?: object) => string | undefined;
  commitTabAtIndex: (index: number) => void;
  navigation: BottomTabBarProps['navigation'];
  slotWidthShared: SharedValue<number>;
  lensCenterX: SharedValue<number>;
  lensProgress: SharedValue<number>;
  highlightedIndexShared: SharedValue<number>;
}) {
  const { options } = descriptor;
  const renderTabButton = options.tabBarButton!;

  const handlePress = useCallback(() => {
    commitTabAtIndex(index);
  }, [commitTabAtIndex, index]);

  const handleLongPress = useCallback(() => {
    navigation.emit({
      type: 'tabLongPress',
      target: route.key,
    });
  }, [navigation, route.key]);

  const accessibilityState = useMemo(() => ({ selected: focused }), [focused]);
  const buttonStyle = useMemo(
    () => [styles.tabItemButton, options.tabBarItemStyle],
    [options.tabBarItemStyle],
  );
  const href = useMemo(
    () => buildHref(route.name, route.params),
    [buildHref, route.name, route.params],
  );
  const slotHighlightValue = useMemo(
    () => ({ slotIndex: index, highlightedIndexShared }),
    [highlightedIndexShared, index],
  );

  return (
    <TabSlotMagnifier
      index={index}
      slotWidthShared={slotWidthShared}
      lensCenterX={lensCenterX}
      lensProgress={lensProgress}
    >
      <IosLiquidGlassTabSlotHighlightContext.Provider value={slotHighlightValue}>
        <NavigationProvider route={route} navigation={descriptor.navigation}>
          {renderTabButton({
            href,
            onPress: handlePress,
            onLongPress: handleLongPress,
            accessibilityRole: 'tab',
            accessibilityState,
            'aria-selected': focused,
            accessibilityLabel: options.tabBarAccessibilityLabel,
            testID: options.tabBarButtonTestID,
            style: buttonStyle,
            children: null,
          })}
        </NavigationProvider>
      </IosLiquidGlassTabSlotHighlightContext.Provider>
    </TabSlotMagnifier>
  );
});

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

  // Hardware-native iOS 26 Liquid Glass runtime (zero boot blocking, zero view-snapshot stalls).
  const nativeGlass = useMemo(() => loadNativeIosGlassRuntime(Platform.OS), []);

  // Strictly iOS-only smooth Taptic Engine controller for menubar tap & continuous movement.
  const hapticsRef = useRef<ReturnType<typeof createIphoneMenubarHapticsController> | null>(null);
  if (hapticsRef.current === null) {
    hapticsRef.current = createIphoneMenubarHapticsController({
      platform: Platform as {
        OS?: string;
        isPad?: boolean;
        isTV?: boolean;
        isVision?: boolean;
        isMacCatalyst?: boolean;
        constants?: { interfaceIdiom?: string; isMacCatalyst?: boolean };
      },
    });
  }

  const [reduceMotion, setReduceMotion] = useState(false);
  const [reduceTransparency, setReduceTransparency] = useState(false);
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const disableLiveGlass = reduceTransparency || conserveMemory;

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    AccessibilityInfo.isReduceTransparencyEnabled?.()
      .then((enabled) => {
        if (mounted) setReduceTransparency(Boolean(enabled));
      })
      .catch(() => {});

    const motionSub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReduceMotion(Boolean(enabled));
    });
    const transparencySub = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      (enabled) => {
        setReduceTransparency(Boolean(enabled));
      },
    );
    return () => {
      mounted = false;
      motionSub.remove();
      transparencySub.remove();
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

  const flattenedStyle = useMemo(
    () => (StyleSheet.flatten(tabBarStyle) ?? {}) as ViewStyle,
    [tabBarStyle],
  );
  const isHiddenByOption = flattenedStyle.display === 'none';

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

  // Exact resting capsule scale ratios so the unified z1 capsule matches slotWidth x restingPillHeight at rest (`lensProgress = 0`)
  // and expands seamlessly to lensWidth x lensHeight when lifted (`lensProgress = 1`) with zero mount/unmount pop!
  const restingScaleX = lensWidth > 0 ? Math.min(1, Math.max(0.5, slotWidth / lensWidth)) : 0.89;
  const restingScaleY = lensHeight > 0 ? Math.min(1, Math.max(0.5, restingPillHeight / lensHeight)) : 0.75;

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

  // Keep pill window origin accurate after iPad Split View / Slide Over / rotation / size-class changes.
  useEffect(() => {
    measurePillWindowLeft();
  }, [availableWidth, height, insets.left, insets.right, measurePillWindowLeft, metrics.pillWidth]);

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
  const stateIndexRef = useRef(state.index);
  stateIndexRef.current = state.index;
  const stateKeyRef = useRef(state.key);
  stateKeyRef.current = state.key;
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;

  const isTouchingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const activeIndexRef = useRef(state.index);
  const hoveredIndexRef = useRef<number | null>(null);
  const grantLocalXRef = useRef(0);
  const lastMoveLocalXRef = useRef(0);
  const lastJellySpringAtRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // UI-thread Reanimated shared values driving the unified resting capsule, lifted watch-crystal
  // droplet, and live hovered blue tab highlight at 120Hz (100% iOS Fabric-safe, zero React re-renders).
  const initialCenterX = (state.index + 0.5) * slotWidth;
  const slotWidthShared = useSharedValue(slotWidth);
  const lensWidthShared = useSharedValue(lensWidth);
  const restingScaleXShared = useSharedValue(restingScaleX);
  const restingScaleYShared = useSharedValue(restingScaleY);
  const lensCenterX = useSharedValue(initialCenterX);
  const lensProgress = useSharedValue(0);
  const stretchX = useSharedValue(1);
  const squishY = useSharedValue(1);
  const highlightedIndexShared = useSharedValue(state.index);

  useEffect(() => {
    slotWidthShared.value = slotWidth;
    lensWidthShared.value = lensWidth;
    restingScaleXShared.value = restingScaleX;
    restingScaleYShared.value = restingScaleY;
  }, [
    lensWidth,
    lensWidthShared,
    restingScaleX,
    restingScaleXShared,
    restingScaleY,
    restingScaleYShared,
    slotWidth,
    slotWidthShared,
  ]);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const previewHoveredTab = useCallback((index: number) => {
    highlightedIndexShared.value = index;
    if (hoveredIndexRef.current === index) return;
    hoveredIndexRef.current = index;
    const hoveredRoute = routesRef.current[index];
    if (hoveredRoute) {
      previewFastTabChrome(hoveredRoute.name as FastTabRouteName);
    }
  }, [highlightedIndexShared]);

  const clearHoveredTabPreview = useCallback(() => {
    hoveredIndexRef.current = null;
    const count = Math.max(1, routesRef.current.length);
    highlightedIndexShared.value = Math.max(0, Math.min(count - 1, stateIndexRef.current));
    clearFastTabChromePreview();
  }, [highlightedIndexShared]);

  useEffect(
    () => () => {
      clearHoldTimer();
      clearHoveredTabPreview();
      hapticsRef.current?.reset();
    },
    [clearHoldTimer, clearHoveredTabPreview],
  );

  // Reset any in-flight touch/scrub gesture when iOS interrupts the app (Face ID,
  // Control Center, Home-indicator swipe, or backgrounding) without delivering
  // `onPanResponderTerminate`, so `isTouchingRef`/`isScrubbingRef` never freeze the pill.
  useEffect(() => {
    return registerInteractionLifecycleHandler((phase) => {
      if (phase !== 'suspend') return;
      clearHoldTimer();
      const wasActive = isTouchingRef.current || isScrubbingRef.current || hoveredIndexRef.current !== null;
      isTouchingRef.current = false;
      isScrubbingRef.current = false;
      clearHoveredTabPreview();
      hapticsRef.current?.reset();
      if (!wasActive) return;
      const { slotWidth: sw, tabCount: count } = geometryRef.current;
      if (sw > 0 && count > 0) {
        const activeIdx = Math.max(0, Math.min(count - 1, stateIndexRef.current));
        activeIndexRef.current = activeIdx;
        cancelAnimation(lensCenterX);
        cancelAnimation(lensProgress);
        cancelAnimation(stretchX);
        cancelAnimation(squishY);
        lensCenterX.value = (activeIdx + 0.5) * sw;
        lensProgress.value = 0;
        stretchX.value = 1;
        squishY.value = 1;
      }
    });
  }, [clearHoldTimer, clearHoveredTabPreview, lensCenterX, lensProgress, squishY, stretchX]);

  const animateToIndex = useCallback(
    (nextIndex: number, pulseLens: boolean) => {
      const { slotWidth: sw, tabCount: count, reduceMotion: reduced } = geometryRef.current;
      if (sw <= 0) return;
      const clampedIndex = Math.max(0, Math.min(count - 1, nextIndex));
      const targetCenter = (clampedIndex + 0.5) * sw;
      const prevIndex = activeIndexRef.current;
      activeIndexRef.current = clampedIndex;

      if (isScrubbingRef.current) return;
      highlightedIndexShared.value = clampedIndex;

      if (reduced) {
        lensCenterX.value = targetCenter;
        lensProgress.value = 0;
        stretchX.value = 1;
        squishY.value = 1;
        return;
      }

      lensCenterX.value = withSpring(targetCenter, PILL_SETTLE_SPRING);

      if (pulseLens && prevIndex !== clampedIndex) {
        lensProgress.value = withSequence(
          withTiming(0.65, { duration: 100 }),
          withSpring(0, LENS_INFLATE_SPRING),
        );
        stretchX.value = withSequence(
          withTiming(1.06, { duration: 90 }),
          withSpring(1, PILL_SETTLE_SPRING),
        );
        squishY.value = withSequence(
          withTiming(0.96, { duration: 90 }),
          withSpring(1, PILL_SETTLE_SPRING),
        );
      }
    },
    [highlightedIndexShared, lensCenterX, lensProgress, squishY, stretchX],
  );

  useEffect(() => {
    if (slotWidth <= 0 || isTouchingRef.current || isScrubbingRef.current) return;
    const clampedIndex = Math.max(0, Math.min(tabCount - 1, state.index));
    const targetCenter = (clampedIndex + 0.5) * slotWidth;
    highlightedIndexShared.value = clampedIndex;
    if (activeIndexRef.current !== clampedIndex) {
      animateToIndex(clampedIndex, true);
    } else {
      lensCenterX.value = targetCenter;
    }
  }, [animateToIndex, highlightedIndexShared, lensCenterX, slotWidth, state.index, tabCount]);

  useEffect(() => {
    const syncChromeRoute = (visualName: FastTabRouteName | null) => {
      if (isTouchingRef.current || isScrubbingRef.current || !visualName) return;
      const idx = routesRef.current.findIndex((r) => r.name === visualName);
      if (idx >= 0 && idx !== activeIndexRef.current) {
        animateToIndex(idx, true);
      }
    };

    const unsubscribeSnapshot = fastTabVisualController.subscribe(() => {
      syncChromeRoute(fastTabVisualController.getSnapshot().routeName);
    });
    // Also listen to imperative sidebar-chrome flips (`notifySubscribers = false`) so
    // tapping Trade/Settings from the Sidebar animates the iOS glass capsule on Frame 0.
    const unregisterChrome = registerFastTabSidebarChromeApplier((routeName) => {
      syncChromeRoute(routeName);
    });

    return () => {
      unsubscribeSnapshot();
      unregisterChrome();
    };
  }, [animateToIndex]);

  const commitTabAtIndex = useCallback((index: number) => {
    const route = routesRef.current[index];
    if (!route) return;
    forceClearIosScrollPause();
    useUIState.getState().hideActionSheet();
    // Only engage optimistic visual tab override when actually switching tabs;
    // tapping the already-active tab must not lock a 5s visual override.
    const visualRevision =
      index !== stateIndexRef.current
        ? showFastTabVisual(route.name as FastTabRouteName)
        : null;
    const nav = navigationRef.current;
    const event = nav.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    });
    if (event.defaultPrevented) {
      // Revert optimistic visual tab highlight immediately so a prevented tab press
      // never strands the wrong tab highlighted for the 5-second fallback window.
      clearFastTabVisual(visualRevision ?? undefined);
      const restoredIdx = Math.max(
        0,
        Math.min(Math.max(1, routesRef.current.length) - 1, stateIndexRef.current),
      );
      if (activeIndexRef.current !== restoredIdx) {
        animateToIndex(restoredIdx, false);
      }
      return;
    }
    nav.dispatch({
      ...CommonActions.navigate(route.name, route.params),
      target: stateKeyRef.current,
    });
  }, [animateToIndex]);

  // Capture-phase iOS `PanResponder`:
  // - Quick tap -> smooth cushioned Taptic tap + instant frame-0 switch + liquid droplet glide.
  // - Hold / horizontal slide without lifting -> locks background screen (zero mid-drag stutter),
  //   inflates the always-mounted watch-crystal droplet at 120Hz, previews the hovered tab's active
  //   blue + filled glyph live via `previewFastTabChrome`, fires smooth continuous Taptic ticks +
  //   slot detents, commits on release, and restores the active tab cleanly on cancel/terminate.
  const pillPanResponder = useMemo(() => {
    const resolveLocalXFromEvent = (
      evt: GestureResponderEvent,
      gestureState?: PanResponderGestureState,
    ): number => {
      const { innerPadding } = geometryRef.current;
      const pageX = evt.nativeEvent?.pageX;
      if (typeof pageX === 'number' && Number.isFinite(pageX)) {
        return pageX - pillWindowLeftXRef.current - innerPadding;
      }
      if (gestureState && Number.isFinite(gestureState.moveX) && gestureState.moveX > 0) {
        return gestureState.moveX - pillWindowLeftXRef.current - innerPadding;
      }
      const locationX = evt.nativeEvent?.locationX;
      return typeof locationX === 'number' && Number.isFinite(locationX)
        ? locationX - innerPadding
        : 0;
    };

    const beginLensInflation = () => {
      const { reduceMotion: reduced } = geometryRef.current;
      cancelAnimation(lensProgress);
      lensProgress.value = reduced
        ? withTiming(1, { duration: 75 })
        : withSpring(1, LENS_INFLATE_SPRING);
    };

    const glideLensTo = (localX: number, velocityX: number) => {
      const { slotWidth: sw, trackWidth: tw, reduceMotion: reduced } = geometryRef.current;
      if (sw <= 0 || tw <= 0) return;

      const minCenter = sw * 0.5;
      const maxCenter = Math.max(minCenter, tw - sw * 0.5);
      const nextCenter = computeRubberBandCenterX(
        localX,
        minCenter,
        maxCenter,
        LENS_MAX_OVERSHOOT_PX,
      );

      if (reduced) {
        lensCenterX.value = nextCenter;
        return;
      }

      // Smooth critically-damped spring follow eliminates steppy JS-touch jitter between 120Hz display frames.
      lensCenterX.value = withSpring(nextCenter, DRAG_FOLLOW_SPRING);

      // Coalesce secondary jelly scale springs (~32ms) so rapid 120Hz touch moves do not spawn
      // 3 overlapping Reanimated spring objects from JS on every touch sample.
      const nowMs = Date.now();
      if (nowMs - lastJellySpringAtRef.current >= 32) {
        lastJellySpringAtRef.current = nowMs;
        const jelly = computeLiquidJellyScale(velocityX);
        stretchX.value = withSpring(jelly.scaleX, { damping: 18, stiffness: 320, mass: 0.45 });
        squishY.value = withSpring(jelly.scaleY, { damping: 18, stiffness: 320, mass: 0.45 });
      }
    };

    const settleLens = (finalLocalX: number, isCancel = false) => {
      clearHoldTimer();
      const wasScrubbing = isScrubbingRef.current;
      isTouchingRef.current = false;
      isScrubbingRef.current = false;

      const { slotWidth: sw, trackWidth: tw, tabCount: count, reduceMotion: reduced } = geometryRef.current;
      if (sw <= 0 || tw <= 0) {
        clearHoveredTabPreview();
        hapticsRef.current?.reset();
        return;
      }

      if (isCancel) {
        clearHoveredTabPreview();
        hapticsRef.current?.reset();
        const activeIdx = Math.max(0, Math.min(count - 1, activeIndexRef.current));
        const restoreCenter = (activeIdx + 0.5) * sw;
        if (reduced) {
          lensCenterX.value = restoreCenter;
          lensProgress.value = 0;
          stretchX.value = 1;
          squishY.value = 1;
        } else {
          lensCenterX.value = withSpring(restoreCenter, PILL_SETTLE_SPRING);
          lensProgress.value = withSpring(0, LENS_INFLATE_SPRING);
          stretchX.value = withSpring(1, PILL_SETTLE_SPRING);
          squishY.value = withSpring(1, PILL_SETTLE_SPRING);
        }
        return;
      }

      hoveredIndexRef.current = null;
      const finalIdx = resolveTabIndexForTrackX(finalLocalX, tw, count);
      const prevIdx = activeIndexRef.current;
      activeIndexRef.current = finalIdx;
      highlightedIndexShared.value = finalIdx;
      const targetCenter = (finalIdx + 0.5) * sw;

      // Smooth cushioned Taptic confirmation on quick tab tap as well as continuous scrub.
      if (!wasScrubbing) {
        hapticsRef.current?.notifyTap(finalIdx);
      }
      hapticsRef.current?.reset();

      if (reduced) {
        lensCenterX.value = targetCenter;
        lensProgress.value = 0;
        stretchX.value = 1;
        squishY.value = 1;
      } else if (wasScrubbing) {
        lensCenterX.value = withSpring(targetCenter, PILL_SETTLE_SPRING);
        lensProgress.value = withSpring(0, LENS_INFLATE_SPRING);
        stretchX.value = withSpring(1, PILL_SETTLE_SPRING);
        squishY.value = withSpring(1, PILL_SETTLE_SPRING);
      } else if (prevIdx !== finalIdx) {
        lensCenterX.value = withSpring(targetCenter, PILL_SETTLE_SPRING);
        lensProgress.value = withSequence(
          withTiming(0.65, { duration: 100 }),
          withSpring(0, LENS_INFLATE_SPRING),
        );
        stretchX.value = withSequence(
          withTiming(1.06, { duration: 90 }),
          withSpring(1, PILL_SETTLE_SPRING),
        );
        squishY.value = withSequence(
          withTiming(0.96, { duration: 90 }),
          withSpring(1, PILL_SETTLE_SPRING),
        );
      } else {
        lensCenterX.value = withSpring(targetCenter, PILL_SETTLE_SPRING);
        lensProgress.value = withSpring(0, LENS_INFLATE_SPRING);
        stretchX.value = withSpring(1, PILL_SETTLE_SPRING);
        squishY.value = withSpring(1, PILL_SETTLE_SPRING);
      }

      commitTabAtIndex(finalIdx);
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => !isScrubbingRef.current,
      onShouldBlockNativeResponder: () => isScrubbingRef.current,

      onPanResponderGrant: (evt: GestureResponderEvent) => {
        if (pillWindowLeftXRef.current <= 0) {
          measurePillWindowLeft();
        }
        clearHoldTimer();

        isTouchingRef.current = true;
        isScrubbingRef.current = false;
        hoveredIndexRef.current = null;

        const localX = resolveLocalXFromEvent(evt);
        grantLocalXRef.current = localX;
        lastMoveLocalXRef.current = localX;

        const { trackWidth: tw, tabCount: count } = geometryRef.current;
        const landingIdx = resolveTabIndexForTrackX(localX, tw, count);
        hapticsRef.current?.beginGesture(landingIdx, localX);
        // Immediately highlight the touched tab in active blue on finger-down so dragging from any tab lights up cleanly.
        previewHoveredTab(landingIdx);

        // If finger holds steady on the pill, smoothly inflate the watch-crystal droplet right under the finger.
        holdTimerRef.current = setTimeout(() => {
          holdTimerRef.current = null;
          if (!isTouchingRef.current || isScrubbingRef.current) return;
          isScrubbingRef.current = true;
          const { trackWidth: holdTw, tabCount: holdCount } = geometryRef.current;
          const holdIdx = resolveTabIndexForTrackX(lastMoveLocalXRef.current, holdTw, holdCount);
          hapticsRef.current?.notifyScrubEngage(holdIdx, lastMoveLocalXRef.current);
          previewHoveredTab(holdIdx);
          beginLensInflation();
          glideLensTo(lastMoveLocalXRef.current, 0);
        }, HOLD_LENS_DELAY_MS);
      },

      onPanResponderMove: (evt: GestureResponderEvent, gestureState: PanResponderGestureState) => {
        const localX = resolveLocalXFromEvent(evt, gestureState);
        lastMoveLocalXRef.current = localX;

        const movedEnough =
          Math.abs(gestureState.dx) >= SCRUB_START_DISTANCE_PX ||
          Math.abs(gestureState.dy) >= SCRUB_START_DISTANCE_PX ||
          Math.abs(localX - grantLocalXRef.current) >= SCRUB_START_DISTANCE_PX;

        const { slotWidth: sw, trackWidth: tw, tabCount: count } = geometryRef.current;
        const hoveredIdx = resolveTabIndexForTrackX(localX, tw, count);
        // Always update the live blue highlight immediately as the finger moves across tabs without lifting.
        previewHoveredTab(hoveredIdx);
        const minCenter = sw * 0.5;
        const maxCenter = Math.max(minCenter, tw - sw * 0.5);
        const atEdge =
          tw > 0 &&
          (localX < minCenter - EDGE_BUMP_OVERSHOOT_PX ||
            localX > maxCenter + EDGE_BUMP_OVERSHOOT_PX);

        if (!isScrubbingRef.current && movedEnough) {
          clearHoldTimer();
          isScrubbingRef.current = true;
          hapticsRef.current?.notifyScrubEngage(hoveredIdx, localX);
          previewHoveredTab(hoveredIdx);
          beginLensInflation();
        }

        if (isScrubbingRef.current) {
          // Immediately highlight the hovered tab icon & label in active blue + filled glyph without switching scenes.
          previewHoveredTab(hoveredIdx);
          // Smooth continuous iOS Taptic glide + tab-slot detents + elastic edge bumps.
          hapticsRef.current?.notifyScrubMove({
            tabIndex: hoveredIdx,
            localX,
            atEdge,
          });
          // `gestureState.vx` is px/ms -> multiply by 1000 for px/s.
          glideLensTo(localX, gestureState.vx * 1000);
        }
      },

      onPanResponderRelease: (evt: GestureResponderEvent, gestureState: PanResponderGestureState) => {
        const finalLocalX = isScrubbingRef.current
          ? resolveLocalXFromEvent(evt, gestureState)
          : lastMoveLocalXRef.current;
        settleLens(finalLocalX, false);
      },

      onPanResponderTerminate: () => {
        settleLens(lastMoveLocalXRef.current, true);
      },
    });
  }, [
    clearHoldTimer,
    clearHoveredTabPreview,
    commitTabAtIndex,
    highlightedIndexShared,
    lensCenterX,
    lensProgress,
    measurePillWindowLeft,
    previewHoveredTab,
    squishY,
    stretchX,
  ]);

  // Unified z1 capsule transform (always mounted — morphs smoothly between resting selection pill
  // at `lensProgress = 0` and overhanging watch-crystal droplet at `lensProgress = 1`).
  const unifiedLensAnimatedStyle = useAnimatedStyle(() => {
    const lw = lensWidthShared.value;
    const p = lensProgress.value;
    const translateX = lensCenterX.value - lw * 0.5;
    return {
      transform: [
        { translateX },
        { scaleX: interpolate(p, [0, 1], [restingScaleXShared.value, 1]) * stretchX.value },
        { scaleY: interpolate(p, [0, 1], [restingScaleYShared.value, 1]) * squishY.value },
      ],
    };
  });

  // Resting inset pill fill smoothly dissolves to crystal-clear transparent interior while lifted.
  const restingFillAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lensProgress.value, [0, 0.45, 1], [1, 0.2, 0]),
  }));

  // Luminous watch-crystal droplet rim & pure-white meniscus fades in seamlessly as droplet lifts.
  const dropletShellAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lensProgress.value, [0, 0.18, 1], [0, 0.72, 1]),
  }));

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

  const useNativeLiquidGlass = Boolean(nativeGlass && !disableLiveGlass);
  const NativeGlassView = useNativeLiquidGlass ? nativeGlass?.GlassView ?? null : null;
  const glassColorScheme = isDark ? 'dark' : 'light';
  const isConcealed = hiddenForKeyboard || concealedOpacity <= 0.02;

  // CRITICAL: NEVER set `opacity: 0` on a `GlassView` ancestor (UIKit permanently drops `UIGlassEffect`
  // when ancestor alpha <= 0.02). Conceal cleanly via off-screen vertical translation + `pointerEvents="none"`.
  const hostTransform = isConcealed
    ? [{ translateY: metrics.height + 64 }]
    : concealedTransform;

  return (
    <View
      testID="ios-liquid-glass-tab-bar"
      pointerEvents={isConcealed ? 'none' : 'box-none'}
      onLayout={handleLayout}
      style={[
        styles.floatingOverlayHost,
        {
          opacity: 1,
          bottom: liftedBottom,
          paddingBottom: metrics.bottomOffset,
          paddingLeft: Math.max(insets.left, 0),
          paddingRight: Math.max(insets.right, 0),
          ...(hostTransform ? { transform: hostTransform } : {}),
        },
      ]}
    >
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
          },
        ]}
      >
        {/* z0: Single outer floating Liquid Glass platter:
            - iOS 26+: ONE native GlassView (`regular` Apple UITabBar material, non-interactive
              so UIKit touch flash never fights PanResponder, zero glass-on-glass stacking, zero SVG rim).
            - iOS 16-18: Crisp frosted BlurView (`systemThinMaterialDark`/`Light`) + pure-white continuous hairline rim. */}
        {NativeGlassView ? (
          <NativeGlassView
            testID="ios-liquid-glass-native-pill"
            glassEffectStyle="regular"
            colorScheme={glassColorScheme}
            style={[
              StyleSheet.absoluteFillObject,
              {
                borderRadius: metrics.pillRadius,
                borderCurve: 'continuous',
              },
            ]}
          />
        ) : (
          <View
            style={[
              styles.pillGlassClip,
              {
                borderRadius: metrics.pillRadius,
                borderCurve: 'continuous',
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: glass.outerBorderColor,
              },
            ]}
          >
            {disableLiveGlass ? (
              <View
                style={[
                  StyleSheet.absoluteFillObject,
                  { backgroundColor: glass.reducedTransparencyBg },
                ]}
              />
            ) : (
              <>
                <BlurView
                  tint={glass.blurTint}
                  intensity={glass.blurIntensity}
                  style={StyleSheet.absoluteFillObject}
                />
                <LinearGradient
                  colors={[glass.bodyGradient[0], glass.bodyGradient[1]]}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 1 }}
                  style={StyleSheet.absoluteFillObject}
                />
              </>
            )}
          </View>
        )}

        {/* z1: Unified, always-mounted active selection capsule & lifted crystal-clear watch-crystal droplet.
            Sits ABOVE the outer glass platter and BELOW `tabRow` so icons & live Trade P/L NEVER blur or dim. */}
        {slotWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            testID="ios-liquid-glass-lens"
            style={[
              styles.lensContainer,
              {
                left: metrics.innerPadding,
                top: -(LENS_EXTRA_HEIGHT / 2),
                width: lensWidth,
                height: lensHeight,
                borderRadius: lensHeight / 2,
                borderCurve: 'continuous',
              },
              unifiedLensAnimatedStyle,
            ]}
          >
            {/* Resting Apple iOS 26 inset selection pill (clean uniform tint, zero white border shadow) */}
            <Animated.View
              style={[
                styles.restingPillFill,
                {
                  borderRadius: lensHeight / 2,
                  borderCurve: 'continuous',
                  backgroundColor: glass.activePillBg,
                },
                restingFillAnimatedStyle,
              ]}
            />

            {/* Lifted crystal-clear iOS glass droplet: 100% transparent interior with a single razor-thin hairline edge (zero white border shadow/glow) */}
            <Animated.View
              style={[
                styles.dropletShell,
                {
                  borderRadius: lensHeight / 2,
                  borderCurve: 'continuous',
                  borderWidth: 0.75,
                  borderColor: glass.lensEdgeBorder,
                },
                dropletShellAnimatedStyle,
              ]}
            />
          </Animated.View>
        ) : null}

        {/* z2: 5-tab icon + label row ABOVE the gliding droplet (100% razor-sharp with 120Hz proximity magnification) */}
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
          {state.routes.map((route, index) => (
            <IosLiquidGlassTabSlot
              key={route.key}
              route={route}
              index={index}
              focused={index === state.index}
              descriptor={descriptors[route.key]}
              buildHref={buildHref}
              commitTabAtIndex={commitTabAtIndex}
              navigation={navigation}
              slotWidthShared={slotWidthShared}
              lensCenterX={lensCenterX}
              lensProgress={lensProgress}
              highlightedIndexShared={highlightedIndexShared}
            />
          ))}
        </View>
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
    // Sit cleanly above tab SceneLayers (`zIndex: 1..2`) while staying strictly
    // below root overlay/portal hosts (ChartTradeSheetPortalHost `37`,
    // ChartTradeFeedbackPortalHost `38`, OrderTicketLaunchHost `39`, etc.).
    zIndex: 10,
    overflow: 'visible',
  },

  pillShadowShell: {
    position: 'relative',
    overflow: 'visible',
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
    height: '44%',
  },

  lensContainer: {
    position: 'absolute',
    overflow: 'visible',
  },

  restingPillFill: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },

  dropletShell: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
    backgroundColor: 'transparent',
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
});
