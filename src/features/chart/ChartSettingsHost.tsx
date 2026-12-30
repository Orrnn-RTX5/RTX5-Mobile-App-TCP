// =============================================================================
// FILE: ChartSettingsHost.tsx
//
// The always-present layer that holds the Chart Preferences panel. The user opens Chart
// Preferences from the chart toolbar. This layer is mounted once in the root layout of the app and
// stays there. When the panel is closed the layer is invisible and ignores touches; when it opens,
// the layer becomes visible in the same frame and draws ChartSettingsScreen over the chart. Main
// pieces, in order:
// - ChartSettingsHost: reads the open / closed state, shows or hides the layer, and handles the
//   Android back button.
// - styles: full-screen layer and its visible / hidden looks.
// The open / closed state lives in chartSettingsHostController.ts.
// =============================================================================

// Imports: React tools, the settings screen itself and the two controllers (this panel, and the
// deeper config pages opened from it).
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, BackHandler, Easing, Platform, StyleSheet, View } from 'react-native';
import { ChartSettingsScreen } from './ChartSettingsScreen';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import {
  chartSettingsHostController,
  hideChartSettingsHost,
} from './chartSettingsHostController';
import { hideChartConfigDestination } from './chartConfigDestinationController';

// Native-driver open/close timings aligned with ChartTimeframePickerSheet.tsx
// for buttery 60/120fps transitions with zero Reanimated worklet overhead on Android.
const SETTINGS_OPEN_OPACITY_DURATION_MS = 200;
const SETTINGS_OPEN_SLIDE_DURATION_MS = 215;
const SETTINGS_CLOSE_DURATION_MS = 150;
const SETTINGS_SLIDE_OFFSET_X = 24;

// React.memo = skip redrawing when the props did not change (this component has no props).
/**
 * Sidebar-style retained host for Chart Preferences (toolbar options icon).
 * The native layer stays retained, while the interactive settings tree only
 * exists for the visible lifetime of the host.
 */
export const ChartSettingsHost = memo(function ChartSettingsHost() {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here it holds the
  // native layer view so we can show or hide it directly.
  const layerRef = useRef<View | null>(null);

  // useSyncExternalStore = reads a value that lives outside React and redraws when it changes.
  // Here it is the open / closed state of the panel.
  const snapshot = useSyncExternalStore(
    chartSettingsHostController.subscribe,
    chartSettingsHostController.getSnapshot,
    chartSettingsHostController.getSnapshot,
  );

  const appliedNativeVisibleRef = useRef<boolean | null>(null);
  const [mounted, setMounted] = useState(() => snapshot.visible);
  const opacityAnim = useRef(
    new Animated.Value(snapshot.visible ? 1 : Platform.OS === 'ios' ? 1 : 0),
  ).current;
  const slideAnim = useRef(
    new Animated.Value(snapshot.visible ? 1 : Platform.OS === 'ios' ? 1 : 0),
  ).current;
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const enterFrameRef = useRef<number | null>(null);
  const animationTokenRef = useRef(0);
  const skipNextExitAnimationRef = useRef(false);
  const activeRef = useRef(snapshot.visible);
  activeRef.current = snapshot.visible;

  const cancelRunningTransition = useCallback(() => {
    if (enterFrameRef.current !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(enterFrameRef.current);
        }
      } catch {
        // Ignore already fired frame.
      }
      enterFrameRef.current = null;
    }
    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
  }, []);

  const commitLayerHiddenNow = useCallback(() => {
    appliedNativeVisibleRef.current = false;
    try {
      layerRef.current?.setNativeProps({
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        pointerEvents: 'none',
        style: styles.layerHidden,
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, []);

  // Shows or hides the layer at once by changing the native view directly (setNativeProps),
  // without waiting for a React redraw. Skips redundant hidden->hidden writes so RN 0.88
  // Android Fabric never stamps `nativeProps_DEPRECATED` on untouched hidden hosts (`RTX5-MOBILE-3X`).
  // On close, releases touches at 0ms while keeping the layer mounted during the crisp 150ms
  // native-driver exit glide (unless bypassed by an iOS edge swipe-back or app suspend).
  const writeVisibilityNow = useCallback((visible: boolean) => {
    if (!visible && appliedNativeVisibleRef.current === null) {
      return;
    }
    if (visible) {
      skipNextExitAnimationRef.current = false;
      if (appliedNativeVisibleRef.current === true && Platform.OS === 'android') {
        return;
      }
      appliedNativeVisibleRef.current = true;
      try {
        layerRef.current?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
          importantForAccessibility: 'auto',
          pointerEvents: 'auto',
          style: styles.layerVisible,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
      return;
    }

    if (skipNextExitAnimationRef.current) {
      commitLayerHiddenNow();
      return;
    }

    // Immediate 0ms touch release so the live chart beneath responds right away while
    // the inner native-driver exit fade/glide completes over 150ms. Mark false so a
    // rapid reopen mid-exit always re-applies `pointerEvents: 'auto'`.
    appliedNativeVisibleRef.current = false;
    try {
      layerRef.current?.setNativeProps({
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        pointerEvents: 'none',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, [commitLayerHiddenNow]);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Give the controller our "show / hide now" function; remove it
  // when this view goes away.
  useEffect(
    () => chartSettingsHostController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Sync mount & native-driver open/close animations with controller visibility.
  const active = snapshot.visible;

  useEffect(() => {
    if (active && !mounted) {
      // Reset initial off-screen pose BEFORE the first painted frame on Android so
      // there is zero Frame-0 pop-in; on iOS IosRetainedSlideLayer owns entry slide.
      cancelRunningTransition();
      if (Platform.OS === 'ios') {
        opacityAnim.setValue(1);
        slideAnim.setValue(1);
      } else {
        opacityAnim.setValue(0);
        slideAnim.setValue(0);
      }
      setMounted(true);
    }
  }, [active, cancelRunningTransition, mounted, opacityAnim, slideAnim]);

  useEffect(() => {
    if (!mounted) return;

    cancelRunningTransition();
    animationTokenRef.current += 1;
    const token = animationTokenRef.current;

    if (active) {
      if (Platform.OS === 'ios') {
        const iosRecoverAnim = Animated.parallel([
          Animated.timing(opacityAnim, {
            toValue: 1,
            duration: 140,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(slideAnim, {
            toValue: 1,
            duration: 140,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]);
        activeAnimRef.current = iosRecoverAnim;
        iosRecoverAnim.start(({ finished }) => {
          if (animationTokenRef.current !== token) return;
          activeAnimRef.current = null;
          if (!finished && activeRef.current) {
            opacityAnim.setValue(1);
            slideAnim.setValue(1);
          }
        });
        return;
      }

      // Launch Android's native-driver glide on the first frame after Fabric commits the
      // lightweight Frame-0 view tree so the 215ms curve starts cleanly at progress 0.0
      // with zero dropped frames or jump.
      const startAndroidOpen = () => {
        enterFrameRef.current = null;
        if (animationTokenRef.current !== token || !activeRef.current) return;
        const openAnim = Animated.parallel([
          Animated.timing(opacityAnim, {
            toValue: 1,
            duration: SETTINGS_OPEN_OPACITY_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(slideAnim, {
            toValue: 1,
            duration: SETTINGS_OPEN_SLIDE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]);
        activeAnimRef.current = openAnim;
        openAnim.start(({ finished }) => {
          if (animationTokenRef.current !== token) return;
          activeAnimRef.current = null;
          if (!finished && activeRef.current) {
            opacityAnim.setValue(1);
            slideAnim.setValue(1);
          }
        });
      };

      if (typeof requestAnimationFrame === 'function') {
        enterFrameRef.current = requestAnimationFrame(startAndroidOpen);
      } else {
        startAndroidOpen();
      }
      return;
    }

    // Closing: if iOS left-edge swipe-back already slid the layer off-screen, unmount at 0ms.
    if (skipNextExitAnimationRef.current) {
      skipNextExitAnimationRef.current = false;
      commitLayerHiddenNow();
      setMounted(false);
      return;
    }

    const closeAnim = Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: SETTINGS_CLOSE_DURATION_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: SETTINGS_CLOSE_DURATION_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]);
    activeAnimRef.current = closeAnim;
    closeAnim.start(({ finished }) => {
      if (animationTokenRef.current !== token) return;
      activeAnimRef.current = null;
      if (!activeRef.current) {
        if (!finished) {
          opacityAnim.setValue(0);
          slideAnim.setValue(0);
        }
        commitLayerHiddenNow();
        setMounted(false);
      }
    });
  }, [active, cancelRunningTransition, commitLayerHiddenNow, mounted, opacityAnim, slideAnim]);

  useEffect(() => () => {
    cancelRunningTransition();
    animationTokenRef.current += 1;
  }, [cancelRunningTransition]);

  // Snap animations & re-assert native pointerEvents/opacity on suspend/resume so stale
  // Fabric `nativeProps_DEPRECATED` or interrupted transitions never block touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    const isVisibleNow = chartSettingsHostController.isVisible();
    if (phase === 'suspend') {
      cancelRunningTransition();
      animationTokenRef.current += 1;
      opacityAnim.setValue(isVisibleNow ? 1 : 0);
      slideAnim.setValue(isVisibleNow ? 1 : 0);
      if (!isVisibleNow) {
        skipNextExitAnimationRef.current = false;
        commitLayerHiddenNow();
        setMounted(false);
      }
      return;
    }
    if (phase === 'resume') {
      if (isVisibleNow) {
        writeVisibilityNow(true);
      } else {
        skipNextExitAnimationRef.current = true;
        commitLayerHiddenNow();
        setMounted(false);
      }
    }
  }), [cancelRunningTransition, commitLayerHiddenNow, opacityAnim, slideAnim, writeVisibilityNow]);

  // Closes the panel smoothly (used by the back arrow inside the panel and by the Android back button).
  const closeHost = useCallback(() => {
    // Close nested config layers first so they never flash over the chart.
    hideChartConfigDestination();
    hideChartSettingsHost();
  }, []);

  // Immediate close for iOS interactive left-edge swipe-back (which already slid off-screen).
  const closeHostImmediate = useCallback(() => {
    skipNextExitAnimationRef.current = true;
    closeHost();
  }, [closeHost]);

  // Android hardware back button: while the panel is open, close it instead of leaving the chart.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // Panel is closed: return false so the normal back behaviour of the app runs.
      if (!chartSettingsHostController.isVisible()) {
        return false;
      }

      // Panel is open: close it and return true to say "back press handled".
      closeHost();
      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  const shouldRenderContent = active || mounted;

  const contentAnimatedStyle = useMemo(
    () => ({
      opacity: opacityAnim,
      transform: [
        {
          translateX: slideAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [SETTINGS_SLIDE_OFFSET_X, 0],
          }),
        },
      ],
    }),
    [opacityAnim, slideAnim],
  );

  return (
    // Outer full-screen wrapper. "box-none" lets touches reach the chart below when the inner
    // layer does not take them.
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="chart-settings-host"
    >
      {/* The panel layer. collapsable false keeps a real native view so setNativeProps can reach
          it. Touches and screen reader access are only on while the panel is open. */}
      <View
        ref={layerRef}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={Platform.OS === 'ios' ? !active : undefined}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, shouldRenderContent ? styles.layerVisible : styles.layerHidden]}
        testID="chart-settings-host-layer"
      >
        {/* Build the settings screen and iOS slide layer only while open or smoothly exiting,
            avoiding idle SharedValues/GestureDetectors. */}
        {shouldRenderContent ? (
          <Animated.View
            collapsable={false}
            needsOffscreenAlphaCompositing={false}
            style={[styles.animatedContent, contentAnimatedStyle]}
          >
            <IosRetainedSlideLayer active={shouldRenderContent} onSwipeBack={closeHostImmediate}>
              <ChartSettingsScreen
                hosted
                hostedActive={active}
                onHostedBack={closeHost}
              />
            </IosRetainedSlideLayer>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
});

// Styles for the host.
const styles = StyleSheet.create({
  // Full-screen wrapper stacked above the chart and tab bar.
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above chart chrome / tabs; below ChartConfigDestinationHost (40) and ActionSheet (9999).
    elevation: 35,
    zIndex: 35,
  },

  // Full-screen panel layer with a see-through background.
  layer: {
    ...StyleSheet.absoluteFillObject,

    // ChartSettingsScreen paints its own opaque T.bg; keep this neutral so light
    // mode does not flash a dark plate when the retained layer appears.
    backgroundColor: 'transparent',
  },

  animatedContent: {
    flex: 1,
  },

  // Closed look: invisible and pushed to the back.
  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  // Open look: fully visible and in front of the chart.
  layerVisible: {
    elevation: 36,
    opacity: 1,
    zIndex: 36,
  },
});
