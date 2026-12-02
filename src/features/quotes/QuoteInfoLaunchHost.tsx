// =============================================================================
// FILE: QuoteInfoLaunchHost.tsx
//
// What this file does:
// Draws the light "launch shell" screens for Properties (Quote Details) and Market Statistics. It
// is placed once at the root of the app (in the main layout), above all normal screens, and stays
// mounted all the time, invisible until needed.
//
// How it makes opening instant:
// - Both shells (one per destination) are always drawn, but hidden (opacity 0).
// - When the user picks Properties or Market Statistics in the Quotes options sheet, the launch
//   controller calls this host's "visual applier". It writes a number (0 = none, 1 = Properties, 2
//   = Market Statistics) straight to the UI thread (the native thread that paints the screen). The
//   matching shell becomes visible on that same frame, without waiting for React to redraw.
// - The real, heavy screen then opens behind the shell and hides it once painted (see
//   quoteInfoLaunchController.ts).
//
// It also handles Back while the shell is showing: the on-screen back arrow and the Android
// hardware back button close the shell, and if the real screen was already opened, it is removed
// from the navigation stack too.
//
// Reanimated words used here: a "shared value" is a value that lives on the UI thread; an
// "animated style" is a style that reads shared values and updates on the UI thread without a
// React redraw; a "worklet" is a small function that runs on the UI thread.
// =============================================================================

// Imports: navigation (expo-router), React hooks, React Native parts, Reanimated (UI-thread values
// and styles), the shell component, the launch controller and back-navigation helpers.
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
import { QuoteInfoLaunchShell } from './QuoteInfoLaunchShell';
import {
  quoteInfoLaunchController,
  type QuoteInfoLaunchDestination,
} from './quoteInfoLaunchController';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';

// The global object with one extra field: the shared value that says which shell is shown.
type QuoteInfoLaunchHostGlobal = typeof globalThis & {
  __rtx5QuoteInfoLaunchDestination?: SharedValue<number>;
  __rtx5QuoteInfoLaunchTranslateX?: SharedValue<number>;
};

// Create the shared value once (starting at 0 = nothing shown) and keep it on the global object,
// so a development hot reload reuses the same value instead of making a new one.
const hostGlobal = globalThis as QuoteInfoLaunchHostGlobal;

const quoteInfoLaunchDestination =
  hostGlobal.__rtx5QuoteInfoLaunchDestination ?? makeMutable(0);

const quoteInfoLaunchTranslateX =
  hostGlobal.__rtx5QuoteInfoLaunchTranslateX ?? makeMutable(0);

hostGlobal.__rtx5QuoteInfoLaunchDestination = quoteInfoLaunchDestination;
hostGlobal.__rtx5QuoteInfoLaunchTranslateX = quoteInfoLaunchTranslateX;

// Turns a destination into the number stored in the shared value:
// Properties = 1, Market Statistics = 2, Quote Details = 3, none = 0.
const destinationToIndex = (
  destination: QuoteInfoLaunchDestination | null,
) => {
  if (destination === 'properties') return 1;
  if (destination === 'market-statistics') return 2;
  if (destination === 'details') return 3;
  return 0;
};

// The "visual applier" given to the launch controller. Shows the shell for a destination, or hides
// both with null, on the UI thread right away. On iOS, slides smoothly from the right edge.
function writeQuoteInfoLaunchDestinationNow(
  destination: QuoteInfoLaunchDestination | null,
) {
  // The number to write.
  const nextValue = destinationToIndex(destination);
  const isIos = Platform.OS === 'ios';
  const startOffset = isIos && nextValue !== 0
    ? Math.round(Math.min(Math.max((Dimensions.get('window').width || 390) * 0.28, 84), 160))
    : 0;
  try {
    // Run a tiny function on the UI thread and wait for it, so the new value is in place before
    // this tap's frame is painted.
    executeOnUIRuntimeSync((value: number, iosSlideOffset: number) => {
      'worklet';
      cancelAnimation(quoteInfoLaunchTranslateX);
      quoteInfoLaunchDestination.value = value;
      if (value !== 0 && iosSlideOffset > 0) {
        quoteInfoLaunchTranslateX.value = iosSlideOffset;
        quoteInfoLaunchTranslateX.value = withTiming(0, {
          duration: 220,
          easing: Easing.out(Easing.cubic),
        });
      } else {
        quoteInfoLaunchTranslateX.value = 0;
      }
    })(nextValue, startOffset);

  // If writing on the UI thread directly is not possible, log it in development and set the value
  // the normal way (it then arrives a little later).
  } catch (error) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[QuoteInfoLaunch] sync UI write unavailable, using async fallback:', error);
    }

    quoteInfoLaunchDestination.value = nextValue;
    quoteInfoLaunchTranslateX.value = 0;
  }
}

// The host component. It draws two stacked layers, one shell per destination.
/**
 * New-Order-class retained host for Properties and Market Statistics.
 *
 * Critical for speed (same model as OrderTicketLaunchHost):
 * - Keep TWO lightweight shell headers mounted (never mount full screens here)
 * - Tap flips a UI-thread shared value → opacity before React adopts the body
 * - prepare() already set the symbol while the action sheet was open
 * - Full interactive routes load behind the shell after the press paint
 */
export function QuoteInfoLaunchHost() {
  // The navigation object, used to go back.
  const router = useRouter();

  // True while a Back is being handled, so a second fast tap is ignored. useRef = a box that keeps
  // a value between redraws without causing a redraw.
  const backInFlightRef = useRef(false);

  // Timer that clears the "Back in progress" flag after a short time.
  const backGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The launch controller's current state (phase, destination, symbol, visible).
  // useSyncExternalStore = reads a value kept outside React and redraws when it changes.
  const snapshot = useSyncExternalStore(
    quoteInfoLaunchController.subscribe,
    quoteInfoLaunchController.getSnapshot,
    quoteInfoLaunchController.getSnapshot,
  );

  // The outer layer: fully visible and raised above other screens when a shell is shown, otherwise
  // invisible and lowered. "elevation" is Android's stacking order, "zIndex" the general one.
  // Host visibility — driven purely by UI-thread shared value for the open frame.
  // Root-level elevation must sit above the Stack so open AND back covers work
  // (tabs-level hosts sat under /quotes/* and could not cover on Back).
  const hostAnimatedStyle = useAnimatedStyle(() => {
    const visible = quoteInfoLaunchDestination.value !== 0;

    return {
      elevation: visible ? 48 : 0,
      opacity: visible ? 1 : 0,
      zIndex: visible ? 48 : 0,
      transform: [{ translateX: quoteInfoLaunchTranslateX.value }],
    };
  });

  // The outer layer only catches touches while a shell is shown, so the hidden host never blocks
  // taps on the screens below.
  const hostAnimatedProps = useAnimatedProps<ViewProps>(() => ({
    pointerEvents: quoteInfoLaunchDestination.value !== 0 ? 'auto' : 'none',
  }));

  // The Properties layer is visible, on top and touchable only when the value is 1.
  const propertiesAnimatedStyle = useAnimatedStyle(() => ({
    opacity: quoteInfoLaunchDestination.value === 1 ? 1 : 0,
    zIndex: quoteInfoLaunchDestination.value === 1 ? 1 : 0,
  }));

  const propertiesAnimatedProps = useAnimatedProps<ViewProps>(() => ({
    pointerEvents: quoteInfoLaunchDestination.value === 1 ? 'auto' : 'none',
  }));

  // The Market Statistics layer is visible, on top and touchable only when the value is 2.
  const statisticsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: quoteInfoLaunchDestination.value === 2 ? 1 : 0,
    zIndex: quoteInfoLaunchDestination.value === 2 ? 1 : 0,
  }));

  const statisticsAnimatedProps = useAnimatedProps<ViewProps>(() => ({
    pointerEvents: quoteInfoLaunchDestination.value === 2 ? 'auto' : 'none',
  }));

  // The Quote Details layer is visible, on top and touchable only when the value is 3.
  const detailsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: quoteInfoLaunchDestination.value === 3 ? 1 : 0,
    zIndex: quoteInfoLaunchDestination.value === 3 ? 1 : 0,
  }));

  const detailsAnimatedProps = useAnimatedProps<ViewProps>(() => ({
    pointerEvents: quoteInfoLaunchDestination.value === 3 ? 'auto' : 'none',
  }));

  // Goes back from the real screen to the Quotes screen. If the navigation stack is not ready yet
  // (the real screen was only just pushed), it tries again on the next frames, up to 5 tries in
  // total. useCallback = keeps the same function between redraws.
  const popRouteWhenReady = useCallback(() => {
    let attempt = 0;
    const tryPop = () => {
      // The real screen is in the stack: go back (with the Quotes tab as fallback) and stop.
      try {
        if (router.canGoBack()) {
          safeRouterBack(router, '/(tabs)/quotes');
          return;
        }

      // Navigation is not available (for example during teardown): give up quietly.
      } catch {
        return;
      }

      // Count the try. After 5 tries, stop.
      attempt += 1;
      if (attempt > 4) {
        return;
      }

      // Try again on the next frame (or after 16 ms when frames are not available).
      if (typeof globalThis.requestAnimationFrame === 'function') {
        globalThis.requestAnimationFrame(tryPop);
      } else {
        setTimeout(tryPop, 16);
      }
    };

    tryPop();
  }, [router]);

  // Handles Back while the shell is visible: hide the shell, and if the real screen was already
  // opened behind it, remove it from the stack after one painted frame.
  const closeLaunch = useCallback(() => {
    const currentSnapshot = quoteInfoLaunchController.getSnapshot();

    // No shell on screen, or a Back is already running: do nothing.
    if (!currentSnapshot.visible || backInFlightRef.current) {
      return;
    }

    // Block more Back taps, and remember whether the real screen was already opened.
    backInFlightRef.current = true;
    const navigationStarted = currentSnapshot.navigationStarted;

    // Hide the shell for this launch.
    quoteInfoLaunchController.hide(currentSnapshot.revision);

    // Unblock Back later: after 700 ms when a screen must also be removed from the stack,
    // otherwise after 100 ms.
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
    }

    backGuardTimerRef.current = setTimeout(() => {
      backInFlightRef.current = false;
      backGuardTimerRef.current = null;
    }, navigationStarted ? 700 : 100);

    // The real screen was already pushed: pop it after the next painted frame.
    if (navigationStarted) {
      scheduleBackNavigationAfterVisualFrame(popRouteWhenReady);
    }
  }, [popRouteWhenReady]);

  // Give the controller this host's show/hide function once, and remove it when the host goes
  // away. useEffect = runs after the screen is drawn; the function it returns cleans up.
  useEffect(
    () => quoteInfoLaunchController.registerVisualApplier(
      writeQuoteInfoLaunchDestinationNow,
    ),
    [],
  );

  // A new launch has shown the shell: allow Back again.
  useEffect(() => {
    if (snapshot.visible) {
      backInFlightRef.current = false;
    }
  }, [snapshot.visible, snapshot.revision]);

  // When the host goes away, stop the Back guard timer.
  useEffect(() => () => {
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
    }
  }, []);

  // Android hardware back button.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // A Back is already running: swallow this press.
      if (backInFlightRef.current) {
        return true;
      }

      // No shell on screen: let the app handle Back normally.
      if (!quoteInfoLaunchController.isVisible()) {
        return false;
      }

      // Shell on screen: close it and tell Android the press was handled.
      closeLaunch();

      return true;
    });

    return () => subscription.remove();
  }, [closeLaunch]);

  // Which shell is live. Only the active shell receives live prices and draws its full body.
  // Shell headers stay mounted for the prepared symbol. `active` gates both
  // live ticks and the larger preview body, which is removed again on hide.
  const propertiesActive = snapshot.visible && snapshot.destination === 'properties';
  const statisticsActive = snapshot.visible && snapshot.destination === 'market-statistics';
  const detailsActive = snapshot.visible && snapshot.destination === 'details';

  // The outer layer covering the whole app. Touch and screen-reader access follow the "visible"
  // flag, and the animated values give the instant UI-thread show/hide.
  return (
    <Animated.View
      animatedProps={hostAnimatedProps}

      // React-side copies of the visibility: touches and screen readers are only allowed while a
      // shell is shown.
      pointerEvents={snapshot.visible ? 'auto' : 'none'}
      accessibilityElementsHidden={!snapshot.visible}
      importantForAccessibility={snapshot.visible ? 'auto' : 'no-hide-descendants'}

      // Full-screen position, the UI-thread show/hide style, and a higher level while visible.
      style={[
        styles.hostRoot,
        hostAnimatedStyle,
        snapshot.visible ? styles.hostVisible : null,
      ]}
      testID="quote-info-launch-host"
    >
      {/* Properties (Contract Specification) layer with its shell. */}
      <Animated.View
        animatedProps={propertiesAnimatedProps}
        pointerEvents={propertiesActive ? 'auto' : 'none'}
        accessibilityElementsHidden={!propertiesActive}
        importantForAccessibility={propertiesActive ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, propertiesAnimatedStyle]}
        testID="quote-info-launch-animated-host"
      >
        <QuoteInfoLaunchShell
          active={propertiesActive}
          destination="properties"
          symbol={snapshot.symbol}
          onBack={closeLaunch}
          backLatencyLabel="quoteInfo.launch.properties.back"
        />
      </Animated.View>

      {/* Market Statistics layer with its shell. */}
      <Animated.View
        animatedProps={statisticsAnimatedProps}
        pointerEvents={statisticsActive ? 'auto' : 'none'}
        accessibilityElementsHidden={!statisticsActive}
        importantForAccessibility={statisticsActive ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, statisticsAnimatedStyle]}
      >
        <QuoteInfoLaunchShell
          active={statisticsActive}
          destination="market-statistics"
          symbol={snapshot.symbol}
          onBack={closeLaunch}
          backLatencyLabel="quoteInfo.launch.marketStatistics.back"
        />
      </Animated.View>

      {/* Quote Details (Live Quote & Quick Execution Hub) layer with its shell. */}
      <Animated.View
        animatedProps={detailsAnimatedProps}
        pointerEvents={detailsActive ? 'auto' : 'none'}
        accessibilityElementsHidden={!detailsActive}
        importantForAccessibility={detailsActive ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, detailsAnimatedStyle]}
      >
        <QuoteInfoLaunchShell
          active={detailsActive}
          destination="details"
          symbol={snapshot.symbol}
          onBack={closeLaunch}
          backLatencyLabel="quoteInfo.launch.details.back"
        />
      </Animated.View>
    </Animated.View>
  );
}

// Styles for the host.
const styles = StyleSheet.create({
  // The outer layer fills the whole screen. Its stacking level puts it above normal route screens
  // but below the action sheet and the register launch host.
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Root sibling of Stack — above route screens, below ActionSheet (9999)
    // and RegisterLaunchHost (50).
    elevation: 47,
    zIndex: 47,
  },

  // A slightly higher stacking level while a shell is visible.
  hostVisible: {
    elevation: 49,
    zIndex: 49,
  },

  // Each shell layer fills the whole host.
  layer: {
    ...StyleSheet.absoluteFillObject,
  },
});
