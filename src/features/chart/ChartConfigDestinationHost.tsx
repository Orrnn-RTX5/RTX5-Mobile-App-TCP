// =============================================================================
// FILE: ChartConfigDestinationHost.tsx
//
// What this file does:
// ChartConfigDestinationHost is mounted once at the root of the app (in the main layout file). It
// holds four fixed layers for the settings pages that open from Chart Preferences:
// Schema & Colors, Price source, Open order mode and Alerts.
//
// When the user taps one of these rows, the controller (chartConfigDestinationController) says
// which page is open. The host then builds that page inside its layer, still invisible. When the
// page reports its first layout, the controller shows the layer by changing the native view
// directly (setNativeProps), without waiting for React. This makes the page appear complete, with
// no half-drawn frame. Closing (back arrow or Android back button) hides the layer again.
//
// Main pieces, in order:
// 1. DESTINATION_ORDER: the four pages.
// 2. ChartConfigDestinationHost: the native show/hide function, the Android back button, and the
//    four layers in JSX.
// 3. Styles.
// =============================================================================

// React hooks, React Native views and the Android back button, the four settings pages and the
// controller.
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { Animated, BackHandler, Easing, Platform, StyleSheet, View } from 'react-native';
import { ChartOpenOrderModeScreen } from './ChartOpenOrderModeScreen';
import { ChartPriceSourceScreen } from './ChartPriceSourceScreen';
import { PriceAlertsScreen } from './PriceAlertsScreen';
import {
  chartConfigDestinationController,
  type ChartConfigDestination,
} from './chartConfigDestinationController';
import type { ChartPropertiesScreenProps } from '../settings/ChartPropertiesScreen';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

// Native-driver open/close timings aligned with ChartTimeframePickerSheet.tsx & ChartSettingsHost.tsx
// for buttery 60/120fps transitions with zero Reanimated worklet overhead on Android Build #102.
const CONFIG_OPEN_OPACITY_DURATION_MS = 200;
const CONFIG_OPEN_SLIDE_DURATION_MS = 215;
const CONFIG_CLOSE_DURATION_MS = 150;
const CONFIG_SLIDE_OFFSET_X = 24;

// Lazily load `ChartPropertiesScreen` only when the user actually opens Chart Preferences /
// Schema & Colors so cold-start evaluation of root retained hosts never drags in
// `LiveChartPreview` / 1.65 MB WebView JS strings.
let cachedChartPropertiesScreen: ComponentType<ChartPropertiesScreenProps> | null = null;
function getChartPropertiesScreen(): ComponentType<ChartPropertiesScreenProps> {
  if (!cachedChartPropertiesScreen) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../settings/ChartPropertiesScreen') as typeof import('../settings/ChartPropertiesScreen');
    cachedChartPropertiesScreen = mod.ChartPropertiesScreen;
  }
  return cachedChartPropertiesScreen;
}

/**
 * Quietly preloads the ChartPropertiesScreen JS module once the user opens Chart Preferences
 * (strictly off cold start) so tapping "Chart Schema & Colors" has 0ms module-require latency.
 * `LiveChartPreview` and `reanimated-color-picker` inside ChartPropertiesScreen remain lazy.
 */
export function preloadChartPropertiesScreen(): void {
  try {
    getChartPropertiesScreen();
  } catch {
    // Ignore preload failures safely; live mount will retry if needed.
  }
}

function ChartPropertiesScreen(props: ChartPropertiesScreenProps) {
  const ScreenComponent = getChartPropertiesScreen();
  return <ScreenComponent {...props} />;
}

// The four pages that have a layer, in drawing order.
const DESTINATION_ORDER: ChartConfigDestination[] = [
  'schema-colors',
  'price-source',
  'open-order-mode',
  'alerts',
];

// memo = skip redrawing when the props did not change (this component has no props).
/**
 * Sidebar-style retained host for Chart Preferences configuration rows.
 * Native destination layers stay retained. The selected interactive screen
 * mounts behind Chart Preferences and is revealed only after its first layout.
 */
export const ChartConfigDestinationHost = memo(function ChartConfigDestinationHost() {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here: the native
  // views of the four layers, so they can be shown or hidden directly.
  const layerRefs = useRef<Partial<Record<ChartConfigDestination, View | null>>>({});

  // useSyncExternalStore = reads a value kept outside React and redraws when it changes. Here: the
  // controller's state (which page is open and whether it is ready).
  const snapshot = useSyncExternalStore(
    chartConfigDestinationController.subscribe,
    chartConfigDestinationController.getSnapshot,
    chartConfigDestinationController.getSnapshot,
  );

  const appliedNativeVisibleRef = useRef<Partial<Record<ChartConfigDestination, boolean>>>({});
  const [exitingDestination, setExitingDestination] = useState<ChartConfigDestination | null>(null);
  const lastRevealedDestinationRef = useRef<ChartConfigDestination | null>(
    snapshot.visible && snapshot.ready ? snapshot.destination : null,
  );
  const opacityAnim = useRef(
    new Animated.Value(snapshot.visible && snapshot.ready ? 1 : Platform.OS === 'ios' ? 1 : 0),
  ).current;
  const slideAnim = useRef(
    new Animated.Value(snapshot.visible && snapshot.ready ? 1 : Platform.OS === 'ios' ? 1 : 0),
  ).current;
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const enterFrameRef = useRef<number | null>(null);
  const animationTokenRef = useRef(0);
  const skipNextExitAnimationRef = useRef(false);
  const activeDestRef = useRef<ChartConfigDestination | null>(
    snapshot.visible && snapshot.ready ? snapshot.destination : null,
  );
  activeDestRef.current = snapshot.visible && snapshot.ready ? snapshot.destination : null;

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

  const commitAllHiddenNow = useCallback(() => {
    for (const key of DESTINATION_ORDER) {
      const layer = layerRefs.current[key];
      const prev = appliedNativeVisibleRef.current[key];
      if (prev === undefined) {
        continue;
      }
      appliedNativeVisibleRef.current[key] = false;
      try {
        layer?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
          importantForAccessibility: 'no-hide-descendants',
          pointerEvents: 'none',
          style: styles.layerHidden,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }
  }, []);

  // Shows the given page's layer and hides any previously revealed layer, skipping untouched
  // hidden layers so RN 0.88 Android Fabric never stamps `nativeProps_DEPRECATED` on idle hosts (`RTX5-MOBILE-3X`).
  // On hide (`destination === null`), releases touches at 0ms while keeping the layer visible for
  // the smooth 150ms native-driver exit glide (unless bypassed by iOS edge swipe-back or suspend).
  const writeVisibilityNow = useCallback((destination: ChartConfigDestination | null) => {
    if (destination !== null) {
      skipNextExitAnimationRef.current = false;
      lastRevealedDestinationRef.current = destination;
      for (const key of DESTINATION_ORDER) {
        const layer = layerRefs.current[key];
        const visible = destination === key;
        const prev = appliedNativeVisibleRef.current[key];
        if (!visible && prev === undefined) {
          continue;
        }
        if (prev === visible && Platform.OS === 'android') {
          continue;
        }
        appliedNativeVisibleRef.current[key] = visible;
        try {
          layer?.setNativeProps({
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
            importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
            pointerEvents: visible ? 'auto' : 'none',
            style: visible ? styles.layerVisible : styles.layerHidden,
          });
        } catch {
          // Ignore transient detached Fabric ShadowNode writes.
        }
      }
      return;
    }

    if (skipNextExitAnimationRef.current || lastRevealedDestinationRef.current === null) {
      commitAllHiddenNow();
      return;
    }

    // Immediate 0ms touch release back to Chart Preferences while the smooth 150ms exit
    // animation finishes cleanly on the native UI thread.
    const closingDest = lastRevealedDestinationRef.current;
    for (const key of DESTINATION_ORDER) {
      const layer = layerRefs.current[key];
      const prev = appliedNativeVisibleRef.current[key];
      if (prev === undefined) continue;
      appliedNativeVisibleRef.current[key] = false;
      try {
        if (key === closingDest) {
          layer?.setNativeProps({
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
            importantForAccessibility: 'no-hide-descendants',
            pointerEvents: 'none',
          });
        } else {
          layer?.setNativeProps({
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
            importantForAccessibility: 'no-hide-descendants',
            pointerEvents: 'none',
            style: styles.layerHidden,
          });
        }
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }
  }, [commitAllHiddenNow]);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here it registers the show/hide function with the controller.
  useEffect(
    () => chartConfigDestinationController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Coordinate smooth native-driver open (Android) & Back-button exit (Android + iOS) animations.
  const activeDestination = snapshot.visible && snapshot.ready ? snapshot.destination : null;

  useEffect(() => {
    if (snapshot.visible && !snapshot.ready && snapshot.destination !== null) {
      // Destination is mounting invisibly prior to `onLayout` reveal: stage off-screen pose on Android.
      cancelRunningTransition();
      setExitingDestination(null);
      if (Platform.OS === 'ios') {
        opacityAnim.setValue(1);
        slideAnim.setValue(1);
      } else {
        opacityAnim.setValue(0);
        slideAnim.setValue(0);
      }
    }
  }, [cancelRunningTransition, opacityAnim, slideAnim, snapshot.destination, snapshot.ready, snapshot.visible]);

  useEffect(() => {
    cancelRunningTransition();
    animationTokenRef.current += 1;
    const token = animationTokenRef.current;

    if (activeDestination !== null) {
      lastRevealedDestinationRef.current = activeDestination;
      setExitingDestination(null);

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
          if (!finished && activeDestRef.current === activeDestination) {
            opacityAnim.setValue(1);
            slideAnim.setValue(1);
          }
        });
        return;
      }

      const startAndroidOpen = () => {
        enterFrameRef.current = null;
        if (animationTokenRef.current !== token || activeDestRef.current !== activeDestination) {
          return;
        }
        const openAnim = Animated.parallel([
          Animated.timing(opacityAnim, {
            toValue: 1,
            duration: CONFIG_OPEN_OPACITY_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(slideAnim, {
            toValue: 1,
            duration: CONFIG_OPEN_SLIDE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]);
        activeAnimRef.current = openAnim;
        openAnim.start(({ finished }) => {
          if (animationTokenRef.current !== token) return;
          activeAnimRef.current = null;
          if (!finished && activeDestRef.current === activeDestination) {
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

    // Closed: if a destination was revealed and not dismissed via iOS edge swipe-back, glide out smoothly.
    const prevRevealed = lastRevealedDestinationRef.current;
    if (!snapshot.visible && prevRevealed !== null) {
      if (skipNextExitAnimationRef.current) {
        skipNextExitAnimationRef.current = false;
        lastRevealedDestinationRef.current = null;
        commitAllHiddenNow();
        setExitingDestination(null);
        return;
      }

      setExitingDestination(prevRevealed);
      const closeAnim = Animated.parallel([
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: CONFIG_CLOSE_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: CONFIG_CLOSE_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]);
      activeAnimRef.current = closeAnim;
      closeAnim.start(({ finished }) => {
        if (animationTokenRef.current !== token) return;
        activeAnimRef.current = null;
        if (activeDestRef.current === null) {
          if (!finished) {
            opacityAnim.setValue(0);
            slideAnim.setValue(0);
          }
          lastRevealedDestinationRef.current = null;
          commitAllHiddenNow();
          setExitingDestination(null);
        }
      });
    }
  }, [activeDestination, cancelRunningTransition, commitAllHiddenNow, opacityAnim, slideAnim, snapshot.visible]);

  useEffect(() => () => {
    cancelRunningTransition();
    animationTokenRef.current += 1;
  }, [cancelRunningTransition]);

  // Snap animations & re-assert native pointerEvents/opacity on suspend/resume so stale
  // Fabric `nativeProps_DEPRECATED` or interrupted transitions never block touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    const current = chartConfigDestinationController.getSnapshot();
    const visibleNow = current.visible && current.ready ? current.destination : null;
    if (phase === 'suspend') {
      cancelRunningTransition();
      animationTokenRef.current += 1;
      opacityAnim.setValue(visibleNow ? 1 : 0);
      slideAnim.setValue(visibleNow ? 1 : 0);
      if (!visibleNow) {
        skipNextExitAnimationRef.current = false;
        lastRevealedDestinationRef.current = null;
        commitAllHiddenNow();
        setExitingDestination(null);
      }
      return;
    }
    if (phase === 'resume') {
      if (visibleNow) {
        writeVisibilityNow(visibleNow);
      } else {
        skipNextExitAnimationRef.current = true;
        lastRevealedDestinationRef.current = null;
        commitAllHiddenNow();
        setExitingDestination(null);
      }
    }
  }), [cancelRunningTransition, commitAllHiddenNow, opacityAnim, slideAnim, writeVisibilityNow]);

  // Closes the open page smoothly (used by each page's back arrow and by the Android back button).
  const closeHost = useCallback(() => {
    chartConfigDestinationController.hide();
  }, []);

  // Immediate close for iOS interactive left-edge swipe-back (which already slid off-screen).
  const closeHostImmediate = useCallback(() => {
    skipNextExitAnimationRef.current = true;
    closeHost();
  }, [closeHost]);

  // Android back button: when a page is open, close it and stop the press here. Otherwise let the
  // app handle the press normally.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!chartConfigDestinationController.isVisible()) {
        return false;
      }

      closeHost();
      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  const contentAnimatedStyle = useMemo(
    () => ({
      opacity: opacityAnim,
      transform: [
        {
          translateX: slideAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [CONFIG_SLIDE_OFFSET_X, 0],
          }),
        },
      ],
    }),
    [opacityAnim, slideAnim],
  );

  // The host covers the whole screen but lets touches pass through its empty areas.
  return (
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="chart-config-destination-host"
    >
      {/* One full-screen layer per page. */}
      {DESTINATION_ORDER.map((destination) => {
        // "mounted": this page is open, so it is built. "active": it is also laid out and shown,
        // so it takes touches. Keep mounted briefly while gliding out so Back exit is smooth.
        const mounted = snapshot.visible && snapshot.destination === destination;
        const active = mounted && snapshot.ready;
        const exiting = !mounted && exitingDestination === destination;
        const rendered = mounted || exiting;

        return (
          <View
            key={destination}

            // Remember the layer's native view.
            ref={(layer) => {
              layerRefs.current[destination] = layer;
            }}
            collapsable={false}
            needsOffscreenAlphaCompositing={false}
            pointerEvents={active ? 'auto' : 'none'}
            accessibilityElementsHidden={Platform.OS === 'ios' ? !active : undefined}
            importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
            style={[styles.layer, (active || exiting) ? styles.layerVisible : styles.layerHidden]}
            testID={`chart-config-destination-${destination}`}
          >
            {/* Build the page only while it is open (or smoothly exiting). Its first layout tells
                the controller it may be shown. */}
            {rendered ? (
              <View
                collapsable={false}

                // When the page gets its size, ask the controller to show this exact open.
                onLayout={() => {
                  if (mounted) {
                    chartConfigDestinationController.revealMounted(snapshot.revision);
                  }
                }}
                style={styles.mountedScreen}
                testID={`chart-config-destination-${destination}-mounted-screen`}
              >
                <Animated.View
                  collapsable={false}
                  needsOffscreenAlphaCompositing={false}
                  style={[styles.mountedScreen, contentAnimatedStyle]}
                >
                  {/* Pick the page for this layer. Each runs in "hosted" mode: it knows if it is on
                      screen and uses the host's close function as its back action. */}
                  <IosRetainedSlideLayer active={active || exiting} onSwipeBack={closeHostImmediate}>
                    {destination === 'schema-colors' ? (
                      <ChartPropertiesScreen
                        hosted
                        hostedActive={active}
                        onHostedBack={closeHost}
                      />
                    ) : null}

                    {/* Price source page (which price the chart draws). */}
                    {destination === 'price-source' ? (
                      <ChartPriceSourceScreen
                        hosted
                        hostedActive={active}
                        onHostedBack={closeHost}
                      />
                    ) : null}

                    {/* Open order mode page (Regular, Risk calculator or One-click). */}
                    {destination === 'open-order-mode' ? (
                      <ChartOpenOrderModeScreen
                        hosted
                        hostedActive={active}
                        onHostedBack={closeHost}
                      />
                    ) : null}

                    {/* Price alerts page. */}
                    {destination === 'alerts' ? (
                      <PriceAlertsScreen
                        hosted
                        hostedActive={active}
                        onHostedBack={closeHost}
                      />
                    ) : null}
                  </IosRetainedSlideLayer>
                </Animated.View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
});

// Styles for the host and its layers.
const styles = StyleSheet.create({
  // The host fills the screen and sits above the tabs and the Chart Preferences page.
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above tabs / chart preferences route, below global ActionSheet (9999).
    elevation: 40,
    zIndex: 40,
  },

  // Each layer fills the host. Its own background is see-through.
  layer: {
    ...StyleSheet.absoluteFillObject,

    // Keep Chart Preferences visible if Android has laid out the destination
    // wrapper but has not composited its opaque screen descendants yet.
    backgroundColor: 'transparent',
  },

  // The built page fills its layer.
  mountedScreen: {
    flex: 1,
  },

  // A hidden layer: fully see-through and at the bottom.
  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  // A visible layer: fully shown and on top.
  layerVisible: {
    elevation: 41,
    opacity: 1,
    zIndex: 41,
  },
});
