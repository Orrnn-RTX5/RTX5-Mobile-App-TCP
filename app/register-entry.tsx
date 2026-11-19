// =============================================================================
// FILE: app/register-entry.tsx
//
// What this file does (in simple words):
// This file defines the Expo Router screen for the "/register-entry" route,
// which opens when the user chooses to register a new Demo trading account
// (for example, from the Login screen or from a Broker Detail screen).
//
// Why it is structured this way:
// 1. The active default export (SharedAuthenticationEntry) renders the unified
//    AuthEntryScreen configured in "demo" registration mode.
// 2. The file also preserves LegacyRegisterEntryScreen, a fast handoff wrapper
//    that shows a lightweight preview (RegisterHandoffPreview) immediately
//    while dynamically loading the full registration form in the background,
//    and cleanly coordinates Back button presses back to Broker Detail or Settings.
// =============================================================================

// Import the shared authentication entry screen that renders the unified demo/login flow.
import { AuthEntryScreen } from '../src/features/auth/AuthEntryScreen';

// Import useIsFocused so we know whether this screen is currently visible on top of the navigation stack.
import { useIsFocused } from '@react-navigation/native';

// Import Stack (to hide the default top bar), router (to navigate back), and useLocalSearchParams (to read URL query parameters).
import { Stack, router, useLocalSearchParams } from 'expo-router';

// Import React so we can use hooks (useState, useRef, useCallback, useEffect, useLayoutEffect) and JSX.
import React from 'react';

// Import Android hardware BackHandler, StyleSheet for layout styles, touch event types, and the basic View container.
import { BackHandler, StyleSheet, type GestureResponderEvent, View } from 'react-native';

// Import helpers that control the fast preview cover when returning to the Broker Detail screen.
import {
  // Controller object that tracks whether the Broker Detail launch preview is currently visible and which broker was selected.
  brokerDetailLaunchController,

  // Hides the Broker Detail launch preview once this registration route has finished appearing on screen.
  hideBrokerDetailLaunch,

  // Re-shows the Broker Detail preview right before popping back so the return transition has zero visual flash.
  showBrokerDetailReturnLaunch,
} from '../src/features/settings/brokerDetailLaunchController';

// Import the lightweight placeholder preview UI shown while the full demo registration screen is still loading.
import { RegisterHandoffPreview } from '../src/features/settings/RegisterHandoffPreview';

// Import a subscription helper that fires as soon as the real Register screen has painted and is ready to be revealed.
import { subscribeRegisterScreenReady } from '../src/features/settings/registerHandoffState';

// Import helpers that return an already-cached Register screen component or kick off preloading it in the background.
import { getPreloadedRegisterScreen, preloadRegisterScreen } from '../src/features/settings/registerScreenPreload';

// Import launch-cover helpers that coordinate instant transitions between root launch covers and this route.
import {
  // Immediately hides the root-level Register launch cover for a specific launch revision number.
  hideRegisterLaunch,

  // Tells the launch controller that this route has mounted, and checks if the user already pressed Back while waiting.
  markRegisterLaunchRouteMounted,

  // Controller object holding the latest Register launch cover state (visibility, revision ID, and selected broker).
  registerLaunchController,

  // Notifies the launch controller that the user tapped Back and returns how Back navigation should proceed.
  requestRegisterLaunchBack,

  // Removes the root-level Register launch cover smoothly after the real Register form paints underneath it.
  scheduleRegisterLaunchCoverRemoval,
} from '../src/features/settings/registerLaunchController';

// Import safe back-navigation utilities that prevent navigation errors and keep touch feedback smooth.
import {
  // Goes back one screen if navigation history exists, or safely redirects to a fallback route when there is no history.
  safeRouterBack,

  // Waits until after the next visual frame paints before popping the screen so the Back button press feels instant.
  scheduleBackNavigationAfterVisualFrame,
} from '../src/utils/navigation';

// Define a TypeScript type alias representing a React component with no required props (the lazy-loaded Register screen).
type RegisterScreenComponent = React.ComponentType;

// Delay in milliseconds before importing the registration form when scheduled on a timer (0 ms means start right away).
const REGISTER_ENTRY_FORM_IMPORT_DELAY_MS = 0;

// Delay in milliseconds before hiding the preview shell once the real registration form reports ready (0 ms = hide immediately).
const REGISTER_ENTRY_PREVIEW_READY_HIDE_DELAY_MS = 0;

// Safety timeout (3.2 seconds) so the loading preview cover never stays stuck forever if ready notification is missed.
const REGISTER_ENTRY_PREVIEW_FALLBACK_HIDE_DELAY_MS = 3200;

// Default fallback route to navigate to when pressing Back if there is no previous screen in the navigation stack.
const REGISTER_BACK_FALLBACK_HREF = '/(tabs)/settings';

/**
 * Retained handoff route that opens the demo-account registration form directly.
 */
// Legacy wrapper component that displays a fast preview shell while mounting the full registration form behind it.
function LegacyRegisterEntryScreen() {
  // Check whether this screen currently owns navigation focus (true when visible, false when covered by another route).
  const isScreenFocused = useIsFocused();

  // Read optional URL query parameters: "origin" (where we came from) and "registerLaunchRevision" (which launch cover opened us).
  const { origin, registerLaunchRevision } = useLocalSearchParams<{
    // Optional name of the screen that opened this route (for example, 'broker-detail').
    origin?: string;

    // Optional numeric launch ID (as URL text) matching the root Register launch cover revision.
    registerLaunchRevision?: string;
  }>();

  // True when the user arrived here from the Broker Detail screen so Back should return them there.
  const returnsToBrokerDetail = origin === 'broker-detail';

  // Convert the string query parameter "registerLaunchRevision" into a JavaScript number for comparison.
  const parsedRegisterLaunchRevision = Number(registerLaunchRevision);

  // Read the current state snapshot (visibility, revision, broker selection) from the Register launch controller.
  const registerLaunchSnapshot = registerLaunchController.getSnapshot();

  // Determine the active root launch revision ID if we came from Broker Detail and the matching root cover is still visible.
  const rootLaunchRevision = returnsToBrokerDetail

    // Make sure the parsed launch revision from the URL is a valid whole number.
    && Number.isInteger(parsedRegisterLaunchRevision)

    // Make sure the root-level Register launch cover is currently showing on screen.
    && registerLaunchSnapshot.visible

    // Make sure the cover's revision matches the exact revision passed in our URL parameters.
    && registerLaunchSnapshot.revision === parsedRegisterLaunchRevision

    // If all conditions match, keep this revision number; otherwise treat it as not having an active root cover (null).
    ? parsedRegisterLaunchRevision
    : null;

  // Store the dynamically loaded RegisterScreen component in state once its code finishes loading (starts as null).
  const [RegisterScreen, setRegisterScreen] = React.useState<RegisterScreenComponent | null>(null);

  // Track whether the local placeholder preview (RegisterHandoffPreview) should stay visible over the form.
  const [previewVisible, setPreviewVisible] = React.useState(true);

  // Track whether the root-level launch preview is already covering the screen (so we don't draw two previews at once).
  const [rootPreviewActive, setRootPreviewActive] = React.useState(rootLaunchRevision !== null);

  // Ref holding the timeout ID used when scheduling the RegisterScreen mount on a timer.
  const loadRegisterTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref holding the timeout ID used to hide the preview right after the Register screen reports ready.
  const readyHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref holding the 3.2-second safety fallback timeout ID that ensures the preview cover eventually clears.
  const fallbackHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref holding the requestAnimationFrame ID when waiting one animation frame before mounting the form.
  const loadRegisterFrameRef = React.useRef<number | null>(null);

  // Ref storing the cleanup function to unsubscribe from the "Register screen ready" listener.
  const readyUnsubscribeRef = React.useRef<(() => void) | null>(null);

  // Ref flag set to true when the screen unmounts or navigates back so late async callbacks do nothing.
  const loadCancelledRef = React.useRef(false);

  // Ref flag remembering whether the real RegisterScreen component has been mounted into state yet.
  const registerScreenLoadedRef = React.useRef(false);

  // Ref guard preventing duplicate Back navigations if the user taps Back rapidly more than once.
  const backNavigationStartedRef = React.useRef(false);

  // Memoized helper that cancels all pending timers, animation frames, and ready-state subscriptions cleanly.
  const clearHandoffTimers = React.useCallback(() => {
    // If a timer for mounting the Register screen is waiting, cancel it and clear the ref.
    if (loadRegisterTimerRef.current) {
      // Stop the pending mount timer from firing.
      clearTimeout(loadRegisterTimerRef.current);

      // Reset the timer ref back to null.
      loadRegisterTimerRef.current = null;
    }

    // If a timer for hiding the preview after ready is waiting, cancel it and clear the ref.
    if (readyHideTimerRef.current) {
      // Stop the pending ready-hide timer from firing.
      clearTimeout(readyHideTimerRef.current);

      // Reset the ready-hide timer ref back to null.
      readyHideTimerRef.current = null;
    }

    // If the 3.2-second fallback hide timer is still counting down, cancel it and clear the ref.
    if (fallbackHideTimerRef.current) {
      // Stop the pending fallback timer from firing.
      clearTimeout(fallbackHideTimerRef.current);

      // Reset the fallback timer ref back to null.
      fallbackHideTimerRef.current = null;
    }

    // If a requestAnimationFrame callback is queued, cancel it and clear the frame ID ref.
    if (loadRegisterFrameRef.current !== null) {
      // Cancel the scheduled browser/native animation frame callback if supported.
      globalThis.cancelAnimationFrame?.(loadRegisterFrameRef.current);

      // Reset the animation frame ref back to null.
      loadRegisterFrameRef.current = null;
    }

    // If we are still listening for the Register screen's ready signal, unsubscribe now.
    if (readyUnsubscribeRef.current) {
      // Call the stored unsubscribe function to remove the listener.
      readyUnsubscribeRef.current();

      // Clear the unsubscribe ref so it is not called again.
      readyUnsubscribeRef.current = null;
    }
  }, []);

  // Memoized helper that puts the loaded RegisterScreen component (`screenComponent`) into React state,
  // either right away in this tick (`options.immediate = true`) or after one visual frame.
  const scheduleRegisterScreenMount = React.useCallback((
    screenComponent: RegisterScreenComponent,
    options?: { immediate?: boolean },
  ) => {
    // Do nothing if loading was already cancelled (for example, the user pressed Back or left the screen).
    if (loadCancelledRef.current) {
      return;
    }

    // Inner helper that actually marks the screen loaded and saves the component into React state.
    const mountScreen = () => {
      // Clear the mount timer reference because the timer has now run (or was bypassed).
      loadRegisterTimerRef.current = null;

      // Double-check that loading wasn't cancelled while waiting for the timer.
      if (loadCancelledRef.current) {
        return;
      }

      // Record that the full RegisterScreen component is now loaded.
      registerScreenLoadedRef.current = true;

      // Pass a function returning screenComponent so React stores the component itself instead of calling it as a state updater!
      setRegisterScreen(() => screenComponent);
    };

    // Preloaded module: mount immediately in this turn when requested so Demo Account matches Brokers+
    // (shell already painted; form must not wait an extra rAF), then exit early.
    if (options?.immediate) {
      mountScreen();
      return;
    }

    // Helper that starts the short timeout after the next animation frame has painted.
    const scheduleMountTimer = () => {
      // Clear the animation frame ref now that the frame callback has fired.
      loadRegisterFrameRef.current = null;

      // Schedule mountScreen after REGISTER_ENTRY_FORM_IMPORT_DELAY_MS milliseconds.
      loadRegisterTimerRef.current = setTimeout(mountScreen, REGISTER_ENTRY_FORM_IMPORT_DELAY_MS);
    };

    // If requestAnimationFrame is available, wait one visual frame before starting the mount timer.
    if (typeof globalThis.requestAnimationFrame === 'function') {
      // Queue scheduleMountTimer on the next animation frame and save its ID for cleanup.
      loadRegisterFrameRef.current = globalThis.requestAnimationFrame(scheduleMountTimer);
      return;
    }

    // Fallback for environments without requestAnimationFrame: start the mount timer right away.
    scheduleMountTimer();
  }, []);

  // Memoized helper that cleanly returns to the Broker Detail screen when a root launch cover is active.
  const finishRootLaunchBack = React.useCallback((revision: number) => {
    // Ignore if Back navigation has already started so we don't pop the route twice.
    if (backNavigationStartedRef.current) return;

    // Grab the latest snapshot from the Register launch controller to verify the revision and broker selection.
    const snapshot = registerLaunchController.getSnapshot();

    // Bail out if the active launch revision changed or if there is no saved broker selection to return to.
    if (snapshot.revision !== revision || !snapshot.selection) return;

    // Lock Back navigation so subsequent taps are ignored while returning.
    backNavigationStartedRef.current = true;

    // Cancel any in-progress lazy load of the Register form.
    loadCancelledRef.current = true;

    // Clear all pending handoff timers and listeners.
    clearHandoffTimers();

    // Put up the Broker Detail preview cover immediately so returning looks seamless.
    showBrokerDetailReturnLaunch(snapshot.selection);

    // Hide the Register launch cover for this revision now that Broker Detail's cover is up.
    hideRegisterLaunch(revision);

    // Wait one visual frame so the return cover paints before popping the router stack.
    scheduleBackNavigationAfterVisualFrame(() => {
      // Pop back in history if possible, or navigate directly to "/settings/broker-detail" with the saved broker params.
      safeRouterBack(router, {
        // Fallback pathname to Broker Detail if the navigation stack has no prior entry.
        pathname: '/settings/broker-detail',

        // Pass back the selected broker's parameters so Broker Detail shows the exact same broker.
        params: snapshot.selection ?? undefined,
      });
    });
  }, [clearHandoffTimers]);

  // Synchronous layout effect that runs right when this screen gains focus, before the browser/device paints.
  React.useLayoutEffect(() => {
    // Only coordinate launch covers when this screen is actually focused.
    if (!isScreenFocused) return;

    // If a root-level Register launch cover brought us here, tell it that this route has now mounted.
    if (rootLaunchRevision !== null) {
      // Mark the route mounted and check whether the user already tapped Back on the cover before we mounted.
      const mountResult = markRegisterLaunchRouteMounted(rootLaunchRevision);

      // If the user already requested Back during the handoff, immediately run the Back return flow!
      if (mountResult === 'back-requested') {
        finishRootLaunchBack(rootLaunchRevision);
        return;
      }
    }

    // If the Broker Detail launch cover was still visible underneath, hide it now that we are focused.
    if (brokerDetailLaunchController.isVisible()) {
      hideBrokerDetailLaunch();
    }
  }, [finishRootLaunchBack, isScreenFocused, rootLaunchRevision]);

  // Main effect that loads the full Register screen and listens for its "ready" paint event whenever focused.
  React.useEffect(() => {
    // Do not start loading or timers when this route is unfocused in the background.
    if (!isScreenFocused) {
      return undefined;
    }

    // Reset the cancellation and back-navigation flags for a fresh active visit to this route.
    loadCancelledRef.current = false;

    // Allow Back button presses to run again now that the screen is newly focused.
    backNavigationStartedRef.current = false;

    // Ensure the local preview cover starts visible until the real form signals it has painted.
    setPreviewVisible(true);

    // Record whether a root-level preview cover is already covering the screen for this launch revision.
    setRootPreviewActive(rootLaunchRevision !== null);

    // Subscribe to be notified the moment the real Register screen finishes laying out on screen.
    readyUnsubscribeRef.current = subscribeRegisterScreenReady((readyRevision) => {
      // Ignore ready events meant for a different launch revision (prevents stale launch events from hiding our cover early).
      if (
        (rootLaunchRevision !== null && readyRevision !== rootLaunchRevision)
        || (rootLaunchRevision === null && readyRevision !== undefined)
      ) {
        return;
      }

      // Since the real screen is ready, cancel the 3.2-second fallback timer because we no longer need the safety timeout.
      if (fallbackHideTimerRef.current) {
        clearTimeout(fallbackHideTimerRef.current);
        fallbackHideTimerRef.current = null;
      }

      // Clear any previous ready-hide timer before scheduling a fresh one.
      if (readyHideTimerRef.current) {
        clearTimeout(readyHideTimerRef.current);
      }

      // Schedule hiding the preview shell right away (0 ms) now that the real form has painted underneath.
      readyHideTimerRef.current = setTimeout(() => {
        // Clear the timer reference now that it has fired.
        readyHideTimerRef.current = null;

        // Unsubscribe from future ready notifications since we have already revealed the screen.
        if (readyUnsubscribeRef.current) {
          readyUnsubscribeRef.current();
          readyUnsubscribeRef.current = null;
        }

        // Hide the local preview overlay so the user can interact with the real registration form.
        setPreviewVisible(false);

        // Mark the root-level preview cover inactive in local state.
        setRootPreviewActive(false);

        // If a root-level Register launch cover was active, tell the launch controller to remove it smoothly.
        if (rootLaunchRevision !== null) {
          scheduleRegisterLaunchCoverRemoval(rootLaunchRevision);
        }
      }, REGISTER_ENTRY_PREVIEW_READY_HIDE_DELAY_MS);
    });

    // Check if the full Register screen module was already preloaded in memory earlier.
    const preloadedScreen = getPreloadedRegisterScreen();

    // If the screen module is already cached in memory, mount it immediately in this render turn.
    if (preloadedScreen) {
      scheduleRegisterScreenMount(preloadedScreen, { immediate: true });
    } else {
      // Start the import immediately (no artificial delay) so a cold tap still
      // gets the form as soon as the module resolves.
      void preloadRegisterScreen().then((screenComponent) => {
        // Once the async import finishes, mount the loaded Register screen component right away.
        scheduleRegisterScreenMount(screenComponent, { immediate: true });
      });
    }

    // Start a 3.2-second safety timer so the root cover never traps the user if the ready event fails to fire.
    fallbackHideTimerRef.current = setTimeout(() => {
      // Clear the fallback timer reference now that it has fired.
      fallbackHideTimerRef.current = null;

      // Clean up the ready listener since the fallback timer is taking over.
      if (readyUnsubscribeRef.current) {
        readyUnsubscribeRef.current();
        readyUnsubscribeRef.current = null;
      }

      // If the real RegisterScreen component did load into state, hide the local preview to reveal it.
      if (registerScreenLoadedRef.current) {
        setPreviewVisible(false);
      } else {
        // If the heavy module fails or stalls, fall back to the local complete
        // preview before removing the root cover; Back remains actionable.
        setPreviewVisible(true);
      }

      // Turn off the root preview flag so the local preview (with its working Back button) is uncovered if needed.
      setRootPreviewActive(false);

      // Remove any root-level launch cover so the screen is never frozen behind an overlay.
      if (rootLaunchRevision !== null) {
        scheduleRegisterLaunchCoverRemoval(rootLaunchRevision);
      }
    }, REGISTER_ENTRY_PREVIEW_FALLBACK_HIDE_DELAY_MS);

    // Cleanup function run when the screen loses focus or unmounts.
    return () => {
      // Mark loading cancelled so late promises or timers won't update unmounted/unfocused state.
      loadCancelledRef.current = true;

      // Cancel all active timers, animation frames, and subscriptions.
      clearHandoffTimers();
    };
  }, [clearHandoffTimers, isScreenFocused, rootLaunchRevision, scheduleRegisterScreenMount]);

  // Memoized helper that navigates back to the screen that opened registration (Broker Detail or Settings).
  const startBackToOrigin = React.useCallback(() => {
    // Prevent running Back navigation more than once if the user double-taps Back.
    if (backNavigationStartedRef.current) {
      return;
    }

    // Lock Back navigation and stop any pending lazy-load work.
    backNavigationStartedRef.current = true;
    loadCancelledRef.current = true;
    clearHandoffTimers();

    // If this route was opened with a root Register launch cover revision, coordinate Back through that controller first.
    if (rootLaunchRevision !== null) {
      // Temporarily unlock so finishRootLaunchBack can run its own guard cleanly.
      backNavigationStartedRef.current = false;

      // Ask the launch controller what Back action applies for this launch revision.
      const backResult = requestRegisterLaunchBack(rootLaunchRevision);

      // For normal pop/wait/handled states, run the smooth Broker Detail return cover transition.
      if (backResult === 'pop' || backResult === 'wait' || backResult === 'handled') {
        finishRootLaunchBack(rootLaunchRevision);
        return;
      }

      // If the launch was cancelled before completing, hide the root Register launch cover immediately.
      if (backResult === 'cancel') {
        hideRegisterLaunch(rootLaunchRevision);
      }

      // Re-lock Back navigation before proceeding to the fallback navigation paths below.
      backNavigationStartedRef.current = true;
    }

    // If we came from Broker Detail (even without an active root revision), put up the Broker Detail return cover and go back there.
    if (returnsToBrokerDetail) {
      // Read the remembered broker selection from the Broker Detail launch controller.
      const selection = brokerDetailLaunchController.getSnapshot().selection;

      // Display the Broker Detail preview cover right before popping back.
      showBrokerDetailReturnLaunch(selection);

      // Wait one visual frame for the cover to paint, then navigate back (or fallback to "/settings/broker-detail").
      scheduleBackNavigationAfterVisualFrame(() => {
        safeRouterBack(router, {
          pathname: '/settings/broker-detail',
          params: selection,
        });
      });

      return;
    }

    // Default Back behavior when not opened from Broker Detail: wait one frame, then pop back (or fallback to Settings).
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, REGISTER_BACK_FALLBACK_HREF);
    });
  }, [clearHandoffTimers, finishRootLaunchBack, returnsToBrokerDetail, rootLaunchRevision]);

  // Touch handler for the top-left Back arrow button inside RegisterHandoffPreview.
  const handleBack = React.useCallback((event: GestureResponderEvent) => {
    // Prevent default browser/link behavior on web or nested pressables.
    event.preventDefault();

    // Stop the touch event from bubbling up to parent containers.
    event.stopPropagation();

    // Trigger the shared Back navigation routine.
    startBackToOrigin();
  }, [startBackToOrigin]);

  // Effect that intercepts Android's physical/gesture Back button while this screen is focused.
  React.useEffect(() => {
    // Only listen to hardware Back presses when this screen is actively focused.
    if (!isScreenFocused) return undefined;

    // Register a listener for Android's hardwareBackPress event.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // Run our custom smooth Back navigation instead of the default instant pop.
      startBackToOrigin();

      // Return true to tell React Native we handled the Back press ourselves.
      return true;
    });

    // Remove the hardware Back listener as soon as this screen loses focus or unmounts.
    return () => subscription.remove();
  }, [isScreenFocused, startBackToOrigin]);

  // The root stack can retain this route below another screen. Preserve its
  // state, but remove the loaded registration form from the native tree until
  // this route owns focus again; when focused, render the container, RegisterScreen, and handoff preview cover.
  if (!isScreenFocused) {
    return null;
  }

  return (
    // Group the Stack header configuration and the screen View without adding an extra wrapper node.
    <>
      {/* Hide Expo Router's built-in navigation header because the registration UI draws its own header bar. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* Full-screen container painted with the light registration background color. */}
      <View style={styles.screen}>
        {/* Render the full RegisterScreen once its module has loaded; otherwise render nothing underneath yet. */}
        {RegisterScreen ? <RegisterScreen /> : null}

        {/* Show the local handoff preview on top while waiting, unless the root-level preview cover is already active. */}
        {previewVisible && !rootPreviewActive ? (
          // Stretch the preview across the entire screen and capture touches so the user can tap Back anytime.
          <View style={StyleSheet.absoluteFill} pointerEvents="auto">
            {/* Lightweight visual preview of the Demo Account screen with an active Back button. */}
            <RegisterHandoffPreview

              // Connect the preview's Back arrow button to our back-navigation handler.
              onBack={handleBack}

              // Performance telemetry label used to measure Back button latency on this entry preview.
              backLatencyLabel="register.entry.back"
            />
          </View>
        ) : null}
      </View>
    </>
  );
}

// Create static styles for the LegacyRegisterEntryScreen wrapper view.
const styles = StyleSheet.create({
  // Full-screen container style filling available space with a soft light-gray background.
  screen: {
    // Expand to fill 100% of the parent screen height and width.
    flex: 1,

    // Match the light surface color used by Quotes and Demo Account screens so transitions never flash white/black.
    backgroundColor: '#F2F4F8',
  },
});

// Export the active route component for "/register-entry", which opens the unified AuthEntryScreen in "demo" account mode.
export default function SharedAuthenticationEntry() { return <AuthEntryScreen form="demo" />; }

