// =============================================================================
// FILE: ChartActionLaunchHost.tsx
//
// What this file does:
// ChartActionLaunchHost is mounted once at the root of the app (in the main layout file), above
// all screens. It holds hidden layers, one for each heavy page opened from the chart's menus:
// Objects, Calculator, Analytics and Indicators. Each layer holds a light copy of its
// page (ChartActionLaunchShell).
//
// When the user taps one of these menu items, the launch controller asks this host to show the
// matching layer at once. The host does this by changing the native view directly
// (setNativeProps), not by waiting for React to redraw, so the copy appears in the very first
// frame after the tap. The real page then opens underneath and removes the cover when it is drawn.
//
// The host also handles "back" while a cover is shown (the back arrow and the Android back
// button): it hides the cover and, if the real page was already opened, goes back from it.
//
// Main pieces, in order:
// 1. The list of destinations and their route paths.
// 2. ChartActionLaunchHost: refs to the four layers, functions that show/hide layers natively, a
//    delayed subscription to the controller, the back logic, and the four layers in JSX.
// 3. Styles for the host and the layers.
//
// Uses: the launch controller (chartActionLaunchController), the shell component, and navigation
// helpers.
// =============================================================================

// Routing (current path and navigation), React hooks, React Native views and the Android back
// button, the launch controller, the shell, and helpers that wait for a drawn frame.
import { usePathname, useRouter } from 'expo-router';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type RefCallback,
} from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import {
  chartActionLaunchController,
  type ChartActionLaunchDestination,
} from './chartActionLaunchController';
import { ChartActionLaunchShell } from './ChartActionLaunchShell';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';

// The pages that have a cover layer, in drawing order.
const CHART_ACTION_LAUNCH_DESTINATIONS: ChartActionLaunchDestination[] = [
  'objects',
  'calculator',
  'analytics',
  'indicators',
];

// The route path of each real page. Used to know when the real page is the current screen.
const CHART_ACTION_LAUNCH_PATHS: Record<ChartActionLaunchDestination, string> = {
  analytics: '/chart/analytics',
  calculator: '/chart/calculator',
  indicators: '/chart/indicators',
  objects: '/chart/objects',
};

/**
 * Root-level retained cover for the four heavy Chart More destinations.
 * It intentionally uses the sidebar's imperative native-layer flip: the tap
 * does not wait for a React reconciliation or a UI-runtime round trip.
 */
export function ChartActionLaunchHost() {
  // The router (to go back) and the current route path.
  const router = useRouter();
  const pathname = usePathname();

  // useRef = a box that keeps a value between redraws without causing a redraw. This one always
  // holds the latest route path, for use inside callbacks.
  const pathnameRef = useRef(pathname);

  // True while a back action is running, so extra back presses are ignored.
  const backInFlightRef = useRef(false);

  // A back press that must wait: the user pressed back before the real page's route was open. It
  // is finished as soon as the route path matches.
  const pendingBackRef = useRef<{
    destination: ChartActionLaunchDestination;
    revision: number;
  } | null>(null);

  // Timer that clears the "back in progress" flag after a short time.
  const backGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The native views of the four layers, so they can be shown or hidden directly.
  const layerRefs = useRef<Partial<Record<ChartActionLaunchDestination, View | null>>>({});

  // Which layer is visible on screen right now (null = none). It starts from the controller's
  // state.
  const nativeVisualDestinationRef = useRef<ChartActionLaunchDestination | null>(
    chartActionLaunchController.getSnapshot().visible
      ? chartActionLaunchController.getSnapshot().destination
      : null,
  );

  const appliedNativeVisibleRef = useRef<Partial<Record<ChartActionLaunchDestination, boolean>>>({});

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Skip stamping `setNativeProps` during initial hidden ref attach so RN 0.88 Android Fabric
  // never leaves `nativeProps_DEPRECATED` armed on untouched layers (`RTX5-MOBILE-3X`).
  const layerRefSetters = useMemo(() => Object.fromEntries(
    CHART_ACTION_LAUNCH_DESTINATIONS.map((destination) => [
      destination,
      (layer: View | null) => {
        layerRefs.current[destination] = layer;

        // The view was removed; nothing to set.
        if (!layer) {
          delete appliedNativeVisibleRef.current[destination];
          return;
        }

        // Is this layer the one the controller wants on screen?
        const current = chartActionLaunchController.getSnapshot();
        const visible = current.visible && current.destination === destination;
        if (!visible) {
          return;
        }

        appliedNativeVisibleRef.current[destination] = true;
        try {
          layer.setNativeProps({
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
            importantForAccessibility: 'auto',
            pointerEvents: 'auto',
            style: styles.layerVisible,
          });
        } catch {
          // Ignore transient detached Fabric ShadowNode writes.
        }
      },
    ]),
  ) as Record<ChartActionLaunchDestination, RefCallback<View>>, []);

  // Sets the active layer visible and hides previously revealed layers, skipping untouched
  // hidden layers (`RTX5-MOBILE-3X`).
  const sweepVisualDestinationNow = useCallback((
    visualDestination: ChartActionLaunchDestination | null,
  ) => {
    for (const destination of CHART_ACTION_LAUNCH_DESTINATIONS) {
      const visible = destination === visualDestination;
      const prev = appliedNativeVisibleRef.current[destination];
      if (!visible && prev === undefined) {
        continue;
      }
      if (prev === visible && Platform.OS === 'android') {
        continue;
      }
      appliedNativeVisibleRef.current[destination] = visible;
      try {
        layerRefs.current[destination]?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
          importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
          pointerEvents: visible ? 'auto' : 'none',
          style: visible ? styles.layerVisible : styles.layerHidden,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }

    nativeVisualDestinationRef.current = visualDestination;
  }, []);

  // Fast version used on each tap: hides only the layer that was visible before and shows the new
  // one, without touching the other layers.
  const applyVisualDestinationNow = useCallback((
    visualDestination: ChartActionLaunchDestination | null,
  ) => {
    const previousDestination = nativeVisualDestinationRef.current;

    // Another layer was visible: hide it.
    if (previousDestination && previousDestination !== visualDestination) {
      appliedNativeVisibleRef.current[previousDestination] = false;
      try {
        layerRefs.current[previousDestination]?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
          importantForAccessibility: 'no-hide-descendants',
          pointerEvents: 'none',
          style: styles.layerHidden,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }

    // A layer should be shown: make it visible and touchable.
    if (visualDestination) {
      appliedNativeVisibleRef.current[visualDestination] = true;
      try {
        layerRefs.current[visualDestination]?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
          importantForAccessibility: 'auto',
          pointerEvents: 'auto',
          style: styles.layerVisible,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }

    nativeVisualDestinationRef.current = visualDestination;
  }, []);

  // Listens to the controller, but tells React about a change only after the next drawn frame.
  // Many quick changes in one frame are delivered once. This keeps React's work out of the tap.
  // The native layer is already visible. React adopts focus/active props on
  // the following frame so four shell reconciliations cannot enter the tap.
  const subscribeAfterVisualFrame = useCallback((listener: () => void) => {
    let cancelled = false;
    let scheduled = false;
    let cancelDelivery: (() => void) | undefined;

    // Called by the controller on every change.
    const notify = () => {
      // Already unsubscribed, or a delivery is already waiting for the next frame.
      if (cancelled || scheduled) {
        return;
      }

      scheduled = true;

      // After the frame, tell React to read the new state (unless unsubscribed meanwhile).
      const deliver = () => {
        scheduled = false;
        if (!cancelled) {
          listener();
        }
      };

      cancelDelivery = scheduleAfterVisualFrame(deliver);
    };

    // Start listening. The returned function stops listening and cancels a waiting delivery.
    const unsubscribe = chartActionLaunchController.subscribe(notify);

    return () => {
      cancelled = true;
      cancelDelivery?.();
      unsubscribe();
    };
  }, []);

  // useSyncExternalStore = reads a value kept outside React and redraws when it changes. Here it
  // reads the launch state (mainly the symbol to show in the shells).
  const snapshot = useSyncExternalStore(
    subscribeAfterVisualFrame,
    chartActionLaunchController.getSnapshot,
    chartActionLaunchController.getSnapshot,
  );

  // Keep the latest route path in the ref on every redraw.
  pathnameRef.current = pathname;

  // Clears any in-flight back guard state and pending timeout cleanly.
  const resetBackGuard = useCallback(() => {
    pendingBackRef.current = null;
    backInFlightRef.current = false;
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
      backGuardTimerRef.current = null;
    }
  }, []);

  // Starts (or restarts) the timer that allows back presses again after the given delay.
  const armBackGuard = useCallback((delayMs: number, onExpire?: () => void) => {
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
    }

    backGuardTimerRef.current = setTimeout(() => {
      backInFlightRef.current = false;
      backGuardTimerRef.current = null;
      onExpire?.();
    }, delayMs);
  }, []);

  // Finishes a back press when the real page's route is open: hides the cover and goes back to the
  // chart one frame later.
  const finishCommittedBack = useCallback((
    destination: ChartActionLaunchDestination,
    revision: number,
  ) => {
    const current = chartActionLaunchController.getSnapshot();

    // The launch changed or was already hidden meanwhile: forget the back press and allow new
    // ones.
    if (
      current.revision !== revision
      || current.destination !== destination
      || current.phase === 'hidden'
    ) {
      pendingBackRef.current = null;
      backInFlightRef.current = false;
      return;
    }

    // Hide the cover, block more back presses for 700 ms, and go back from the real page to the
    // chart after the next frame. If going back is not possible, open the chart tab instead.
    pendingBackRef.current = null;
    chartActionLaunchController.hide(revision);
    armBackGuard(700);
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/chart');
    });
  }, [armBackGuard, router]);

  // useEffect = runs after the screen is drawn and again when the listed values change. Here: when
  // the route path changes, finish a waiting back press once its real page is open, or release any
  // stale cover if navigation moved to a different route altogether.
  useEffect(() => {
    const pendingBack = pendingBackRef.current;
    if (pendingBack && pathname === CHART_ACTION_LAUNCH_PATHS[pendingBack.destination]) {
      finishCommittedBack(pendingBack.destination, pendingBack.revision);
      return;
    }

    const current = chartActionLaunchController.getSnapshot();
    if (
      current.visible
      && current.navigationStarted
      && current.destination
      && pathname !== '/chart'
      && pathname !== CHART_ACTION_LAUNCH_PATHS[current.destination]
    ) {
      resetBackGuard();
      chartActionLaunchController.hide(current.revision);
    }
  }, [finishCommittedBack, pathname, resetBackGuard]);

  // Back action while a cover is shown (back arrow or Android back button).
  const closeLaunch = useCallback(() => {
    const currentSnapshot = chartActionLaunchController.getSnapshot();

    // No cover on screen, or a back action is already running: ignore.
    if (!currentSnapshot.visible || backInFlightRef.current) {
      return;
    }

    backInFlightRef.current = true;
    const navigationStarted = currentSnapshot.navigationStarted;

    // The real page was not opened yet: just hide the cover. The chart is still underneath.
    if (!navigationStarted) {
      chartActionLaunchController.hide(currentSnapshot.revision);
      armBackGuard(100);
      return;
    }

    // The real page was asked to open but its route is not current yet: remember the back press
    // and finish it when the route arrives, guarded by a bounded timeout so backInFlightRef can
    // never deadlock Android Back if the route push fails or is superseded.
    if (pathnameRef.current !== CHART_ACTION_LAUNCH_PATHS[currentSnapshot.destination]) {
      const targetRevision = currentSnapshot.revision;
      pendingBackRef.current = {
        destination: currentSnapshot.destination,
        revision: targetRevision,
      };
      armBackGuard(1200, () => {
        if (pendingBackRef.current?.revision === targetRevision) {
          pendingBackRef.current = null;
          chartActionLaunchController.hide(targetRevision);
        }
      });

      return;
    }

    // The real page is open: hide the cover and go back now.
    finishCommittedBack(currentSnapshot.destination, currentSnapshot.revision);
  }, [armBackGuard, finishCommittedBack]);

  // useLayoutEffect = like useEffect, but runs before the screen is shown. Registers this host's
  // "show a layer now" function with the controller.
  useLayoutEffect(() => {
    let firstApplication = true;

    return chartActionLaunchController.registerVisualApplier((destination) => {
      // The first call sets all four layers, because their state is not known yet.
      if (firstApplication) {
        firstApplication = false;
        sweepVisualDestinationNow(destination);
        return;
      }

      // A new cover is being shown, or the controller fully hid the cover: clear any stale back
      // guard state so back presses cannot stay locked after a hide/fallback.
      if (destination || chartActionLaunchController.getSnapshot().phase === 'hidden') {
        pendingBackRef.current = null;
        if (destination) {
          backInFlightRef.current = false;
        }
      }

      applyVisualDestinationNow(destination);
    });
  }, [applyVisualDestinationNow, sweepVisualDestinationNow]);

  // Lifecycle safety (iOS Fabric pointerEvents + app suspend/resume): dismiss any active launch
  // cover on suspend and re-sync native pointerEvents on resume so the zIndex:49 host cannot stay
  // stuck intercepting touches after Face ID / Control Center / app switcher transitions.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      resetBackGuard();
      const current = chartActionLaunchController.getSnapshot();
      if (current.visible) {
        chartActionLaunchController.hide(current.revision);
      }
      sweepVisualDestinationNow(null);
      return;
    }
    if (phase === 'resume') {
      const current = chartActionLaunchController.getSnapshot();
      sweepVisualDestinationNow(current.visible ? current.destination : null);
    }
  }), [resetBackGuard, sweepVisualDestinationNow]);

  // When the host is removed, forget a waiting back press and stop the timer.
  useEffect(() => () => {
    resetBackGuard();
  }, [resetBackGuard]);

  // Android back button: if no cover is visible, never swallow the press. While a cover is shown,
  // close it (or ignore rapid double-press while close is in flight).
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!chartActionLaunchController.isVisible()) {
        return false;
      }

      if (backInFlightRef.current) {
        return true;
      }

      closeLaunch();

      return true;
    });

    return () => subscription.remove();
  }, [closeLaunch]);

  // Skip mounting the 4 dormant <ChartActionLaunchShell> trees (`objects`, `calculator`,
  // `analytics`, `indicators`) while closed so they do not sit permanently
  // in idle root RAM (matching QuoteInfoLaunchHost's inactive-shell guard).
  const skipInactiveShellMount = !snapshot.visible;
  if (skipInactiveShellMount) {
    return null;
  }

  // The host covers the whole app. It lets touches pass through its empty areas.
  return (
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="chart-action-launch-host"
    >
      {/* Render only the active destination shell matching `snapshot.destination` while visible,
          avoiding mounting all 4 <ChartActionLaunchShell> trees simultaneously. */}
      {CHART_ACTION_LAUNCH_DESTINATIONS.map((destination) => {
        if (destination !== snapshot.destination) {
          return null;
        }
        const visualActive = nativeVisualDestinationRef.current === destination;

        return (
          <View
            key={destination}
            ref={layerRefSetters[destination]}
            collapsable={false}
            needsOffscreenAlphaCompositing={false}
            pointerEvents={visualActive ? 'auto' : 'none'}
            accessibilityElementsHidden={!visualActive}
            importantForAccessibility={visualActive ? 'auto' : 'no-hide-descendants'}
            style={[styles.layer, visualActive ? styles.layerVisible : styles.layerHidden]}
          >
            {/* The light copy of the page, with the launch symbol and the back action. */}
            <ChartActionLaunchShell
              active={visualActive}
              destination={destination}
              symbol={snapshot.symbol}
              onBack={closeLaunch}
            />
          </View>
        );
      })}
    </View>
  );
}

// Styles for the host and its layers.
const styles = StyleSheet.create({
  // The host fills the whole screen and sits above the normal screens (high z-order and
  // elevation).
  hostRoot: {
    ...StyleSheet.absoluteFillObject,
    elevation: 49,
    zIndex: 49,
  },

  // Each layer fills the whole host.
  layer: {
    ...StyleSheet.absoluteFillObject,
  },

  // A hidden layer: fully see-through and at the bottom.
  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  // A visible layer: fully shown and on top of the other layers.
  layerVisible: {
    elevation: 1,
    opacity: 1,
    zIndex: 1,
  },
});
