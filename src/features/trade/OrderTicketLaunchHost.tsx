// =============================================================================
// FILE: src/features/trade/OrderTicketLaunchHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Always-mounted root overlay inside the tab navigator that displays the
// instant `OrderTicketLaunchShell` preview the moment a user taps New Order /
// Buy / Sell, while the real interactive Order Ticket route loads and mounts.
//
// HOW IT WORKS:
// - Uses a Reanimated `SharedValue` (`orderTicketLaunchVisibility`) updated
//   synchronously on the native UI thread via `executeOnUIRuntimeSync` so the
//   preview appears in 0-1 frames without waiting for JS state reconciliation.
// - Preloads the deferred Order Ticket route JS bundle and prefetches account/
//   symbol data as soon as a symbol is prepared or launched.
// - Intercepts the Android hardware Back button and header Back press so users
//   can dismiss the launch preview cleanly even if the real route hasn't
//   finished pushing onto the navigation stack yet.
//
// WORDS USED:
// - Retained host: An overlay kept mounted at the tab-navigator root so it can
//   appear instantly without mounting delay when triggered from any tab.
// - SharedValue / Worklet: React Native Reanimated primitives that run style
//   updates directly on the 60fps native UI thread instead of the JS thread.
// =============================================================================

import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, Dimensions, Platform, StyleSheet, type ViewProps } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  executeOnUIRuntimeSync,
  makeMutable,
  useAnimatedProps,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { OrderTicketLaunchShell } from './OrderTicketLaunchShell';
import {
  getOrderTicketOriginHref,
  orderTicketLaunchController,
} from './orderTicketLaunchController';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from './orderTicketScreenPreload';
import { preloadDeferredRouteModule } from '../../ui/components/DeferredRouteMount';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { prefetchOrderTicketData } from '../../utils/navigationPrefetch';
import { safeRouterBack } from '../../utils/navigation';

// Global holder so hot-reloads reuse the same native visibility flag instead of allocating duplicates.
type OrderTicketLaunchHostGlobal = typeof globalThis & {
  __rtx5OrderTicketLaunchVisibility?: SharedValue<number>;
  __rtx5OrderTicketLaunchTranslateX?: SharedValue<number>;
};

const hostGlobal = globalThis as OrderTicketLaunchHostGlobal;

// Native UI-thread visibility flag (1 = visible, 0 = hidden) shared across controller and host.
const orderTicketLaunchVisibility =
  hostGlobal.__rtx5OrderTicketLaunchVisibility ?? makeMutable(0);

const orderTicketLaunchTranslateX =
  hostGlobal.__rtx5OrderTicketLaunchTranslateX ?? makeMutable(0);

hostGlobal.__rtx5OrderTicketLaunchVisibility = orderTicketLaunchVisibility;
hostGlobal.__rtx5OrderTicketLaunchTranslateX = orderTicketLaunchTranslateX;

// Flips overlay visibility synchronously on the native UI thread, with an async fallback if unavailable.
// On iOS, adds a crisp native UI-thread push slide so opening New Order from an ActionSheet glides smoothly.
function writeOrderTicketLaunchVisibilityNow(visible: boolean) {
  const nextValue = visible ? 1 : 0;
  const isIos = Platform.OS === 'ios';
  const startOffset = isIos && visible
    ? Math.round(Math.min(Math.max((Dimensions.get('window').width || 390) * 0.28, 84), 160))
    : 0;
  try {
    executeOnUIRuntimeSync((value: number, iosSlideOffset: number) => {
      'worklet';
      cancelAnimation(orderTicketLaunchTranslateX);
      orderTicketLaunchVisibility.value = value;
      if (value === 1 && iosSlideOffset > 0) {
        orderTicketLaunchTranslateX.value = iosSlideOffset;
        orderTicketLaunchTranslateX.value = withTiming(0, {
          duration: 220,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        orderTicketLaunchTranslateX.value = 0;
      }
    })(nextValue, startOffset);
  } catch (error) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[OrderTicketLaunch] sync UI write unavailable, using async fallback:', error);
    }

    orderTicketLaunchVisibility.value = nextValue;
    orderTicketLaunchTranslateX.value = 0;
  }
}

/** Shows a lightweight New Order handoff while the interactive route is mounting. */
export function OrderTicketLaunchHost() {
  const router = useRouter();

  // Prevents double-firing Back while a dismissal or route pop is already underway.
  const backInFlightRef = useRef(false);
  const backGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Subscribe to the external launch controller so this host updates whenever a launch starts or hides.
  const snapshot = useSyncExternalStore(
    orderTicketLaunchController.subscribe,
    orderTicketLaunchController.getSnapshot,
    orderTicketLaunchController.getSnapshot,
  );

  // Drives opacity, iOS push slide, and stacking order directly on the UI thread for smooth appearance.
  const animatedStyle = useAnimatedStyle(() => {
    const visible = orderTicketLaunchVisibility.value === 1;

    return {
      elevation: visible ? 38 : 0,
      opacity: visible ? 1 : 0,
      zIndex: visible ? 38 : 0,
      transform: [{ translateX: orderTicketLaunchTranslateX.value }],
    };
  });

  // Enables touch interception on the UI thread only while the preview overlay is shown.
  const animatedProps = useAnimatedProps<ViewProps>(() => ({
    pointerEvents: orderTicketLaunchVisibility.value === 1 ? 'auto' : 'none',
  }));

  const shellActive = snapshot.visible;

  // Polls for up to a few animation frames to pop the real route once navigation finishes pushing it.
  const popRouteWhenReady = useCallback((fallbackHref: ReturnType<typeof getOrderTicketOriginHref>) => {
    let attempt = 0;
    const tryPop = () => {
      try {
        if (router.canGoBack()) {
          safeRouterBack(router, fallbackHref);
          return;
        }
      } catch {
        return;
      }

      attempt += 1;
      if (attempt > 4) {
        return;
      }

      if (typeof globalThis.requestAnimationFrame === 'function') {
        globalThis.requestAnimationFrame(tryPop);
      } else {
        setTimeout(tryPop, 16);
      }
    };

    // Back may be tapped before the real route is on the stack.
    // Try briefly and pop it as soon as it exists.
    tryPop();
  }, [router]);

  // Immediately hides the launch preview and schedules popping the route if navigation already began.
  const closeLaunch = useCallback(() => {
    const currentSnapshot = orderTicketLaunchController.getSnapshot();
    if (!currentSnapshot.visible || backInFlightRef.current) {
      return;
    }

    backInFlightRef.current = true;
    const navigationStarted = currentSnapshot.navigationStarted;

    // Hide the preview immediately. If the real route already started,
    // remove it too as soon as navigation is ready.
    orderTicketLaunchController.hide(currentSnapshot.revision);

    // Release the rapid-back debounce guard after the transition settles.
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
    }

    backGuardTimerRef.current = setTimeout(() => {
      backInFlightRef.current = false;
      backGuardTimerRef.current = null;
    }, navigationStarted ? 700 : 100);

    if (!navigationStarted) {
      return;
    }

    popRouteWhenReady(getOrderTicketOriginHref(currentSnapshot.origin));
  }, [popRouteWhenReady]);

  // Register the synchronous native visibility writer with the launch controller on mount.
  useEffect(
    () => orderTicketLaunchController.registerVisualApplier(
      writeOrderTicketLaunchVisibilityNow,
    ),
    [],
  );

  // Clear any stale back-in-flight lock whenever a fresh launch becomes visible.
  useEffect(() => {
    if (snapshot.visible) {
      backInFlightRef.current = false;
    }
  }, [snapshot.visible, snapshot.revision]);

  // Preload the deferred Order Ticket module and warm account/symbol caches for the target symbol.
  useEffect(() => {
    if (snapshot.revision === 0 || !snapshot.symbol) {
      return;
    }

    void preloadDeferredRouteModule(
      ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
      loadOrderTicketScreenRoute,
    );

    prefetchOrderTicketData(resolveTradingLoginString(), snapshot.symbol);
  }, [snapshot.revision, snapshot.symbol]);

  // Clean up any pending back-guard timer if the host ever unmounts.
  useEffect(() => () => {
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
    }
  }, []);

  // Intercept the Android hardware Back button while the launch overlay is visible.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (backInFlightRef.current) {
        return true;
      }

      if (!orderTicketLaunchController.isVisible()) {
        return false;
      }

      closeLaunch();

      return true;
    });

    return () => subscription.remove();
  }, [closeLaunch]);

  // Render the full-screen overlay container; mount the inner preview shell only while active.
  return (
    <Animated.View
      animatedProps={animatedProps}
      pointerEvents={snapshot.visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!snapshot.visible}
      importantForAccessibility={snapshot.visible ? 'auto' : 'no-hide-descendants'}
      style={[styles.host, animatedStyle, snapshot.visible && styles.hostVisible]}
      testID="order-ticket-launch-host"
    >
      {snapshot.visible ? (
        <OrderTicketLaunchShell
          active={shellActive}
          symbol={snapshot.symbol}
          onBack={closeLaunch}
          backLatencyLabel="orderTicket.launch.back"
        />
      ) : null}
    </Animated.View>
  );
}

// Full-screen absolute positioning so the launch overlay covers the active tab bar and screen.
const styles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFillObject,

    // Above chart trade chrome; below ActionSheet (9999).
    elevation: 38,
  },

  hostVisible: {
    elevation: 39,
    opacity: 1,
    zIndex: 39,
  },
});
