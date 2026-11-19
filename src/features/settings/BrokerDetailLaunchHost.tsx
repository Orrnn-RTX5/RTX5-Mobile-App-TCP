// =============================================================================
// FILE: src/features/settings/BrokerDetailLaunchHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders an invisible-until-needed full-screen "launch cover" (retained host)
// at the top of the app for the Broker Detail screen. When a user taps a broker,
// this layer turns visible right away and shows a fast preview
// (BrokerDetailLaunchShell) while the full BrokerDetailScreen finishes building
// underneath, so the tap feels instant with no blank flash.
//
// HOW IT WORKS:
// - Listens to brokerDetailLaunchController using React's useSyncExternalStore
//   (a hook for subscribing to external state outside React).
// - Flips native visibility immediately via setNativeProps (updates the native
//   view directly without waiting for a full React re-render).
// - Handles Back button presses safely (including Android's hardware back button)
//   and handles fast taps on "Open a demo account" by handing off to the
//   Register launch cover.
//
// WORDS USED:
// - Retained host / launch cover: A lightweight screen kept mounted at the root
//   of the app, hidden off-opacity, so it can appear in 1 frame on tap.
// - Revision: A counter bumped on every open/close so an old delayed callback
//   never accidentally hides a newer launch cover.
// - Sign-up gate: Flags from the broker's public config deciding whether Demo
//   or Real account registration buttons should be shown.
// =============================================================================

import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';
import { BrokerDetailLaunchShell } from './BrokerDetailLaunchShell';
import { brokerDetailLaunchController } from './brokerDetailLaunchController';
import { showBrokersReturnLaunch } from './brokersLaunchController';
import {
  registerLaunchController,
  scheduleRegisterLaunchNavigation,
  showRegisterLaunch,
} from './registerLaunchController';
import { warmDemoAccountForm } from './registerScreenPreload';
import { useBrokerSignUpGate } from './BrokerDetailScreenRegistrationGate';

// Stacking styles for the hidden vs. visible launch cover layer (above Brokers, below Register).
const BROKER_DETAIL_LAUNCH_HIDDEN_STYLE = {
  elevation: 0,
  opacity: 0,
  zIndex: 0,
} as const;

const BROKER_DETAIL_LAUNCH_VISIBLE_STYLE = {
  elevation: 42,
  opacity: 1,
  zIndex: 42,
} as const;

// Immediately toggles the cover layer's native opacity, z-index, touch handling,
// and screen-reader visibility without waiting for a React render cycle.
function writeBrokerDetailLaunchVisibilityNow(layer: View | null, visible: boolean) {
  layer?.setNativeProps({
    accessibilityElementsHidden: !visible,
    importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
    pointerEvents: visible ? 'auto' : 'none',
    style: visible ? BROKER_DETAIL_LAUNCH_VISIBLE_STYLE : BROKER_DETAIL_LAUNCH_HIDDEN_STYLE,
  });
}

/** Root-level host: it can cover the Brokers route while broker detail is built. */
export function BrokerDetailLaunchHost() {
  // Navigation hooks, double-back guards, and ref to the native overlay view.
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const backInFlightRef = useRef(false);
  const pendingBackRevisionRef = useRef<number | null>(null);
  const backGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hostLayerRef = useRef<View>(null);

  // Subscribe separately to selected broker metadata and visibility so unrelated updates stay minimal.
  const selection = useSyncExternalStore(
    brokerDetailLaunchController.subscribe,
    () => brokerDetailLaunchController.getSnapshot().selection,
    () => brokerDetailLaunchController.getSnapshot().selection,
  );

  const renderVisible = useSyncExternalStore(
    brokerDetailLaunchController.subscribe,
    brokerDetailLaunchController.isVisible,
    brokerDetailLaunchController.isVisible,
  );

  pathnameRef.current = pathname;

  // Contract v3: the launch panel follows the broker's public sign-up flags.
  // Same query key as BrokerDetailScreen, so no extra request is made.
  const signUpGate = useBrokerSignUpGate(renderVisible ? selection.brokerServerUrl : null);

  // Temporarily blocks rapid repeat Back taps while a pop transition is already underway.
  const armBackGuard = useCallback((delayMs: number) => {
    if (backGuardTimerRef.current) clearTimeout(backGuardTimerRef.current);
    backGuardTimerRef.current = setTimeout(() => {
      backInFlightRef.current = false;
      backGuardTimerRef.current = null;
    }, delayMs);
  }, []);

  // Completes a Back action once the Broker Detail route is mounted: shows the Brokers return cover and pops back.
  const finishCommittedBack = useCallback((revision: number) => {
    const current = brokerDetailLaunchController.getSnapshot();
    if (!current.visible || current.revision !== revision) {
      pendingBackRevisionRef.current = null;
      backInFlightRef.current = false;
      return;
    }

    pendingBackRevisionRef.current = null;
    showBrokersReturnLaunch();
    brokerDetailLaunchController.hide(revision);
    armBackGuard(700);
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/settings/brokers');
    });
  }, [armBackGuard, router]);

  // If the user pressed Back while the detail route was still pushing, finish the pop as soon as it lands.
  useEffect(() => {
    if (pathname !== '/settings/broker-detail') return;
    const pendingRevision = pendingBackRevisionRef.current;
    if (pendingRevision === null) return;
    finishCommittedBack(pendingRevision);
  }, [finishCommittedBack, pathname]);

  // Handles Back taps on the launch cover (cancels immediately if navigation hasn't started, or pops if it has).
  const closeLaunch = useCallback(() => {
    const current = brokerDetailLaunchController.getSnapshot();
    if (!current.visible || backInFlightRef.current) return;

    backInFlightRef.current = true;
    const navigationStarted = current.navigationStarted;

    // Case 1: route push hasn't started yet — hide this cover and return straight to Brokers.
    if (!navigationStarted) {
      showBrokersReturnLaunch();
      brokerDetailLaunchController.hide(current.revision);
      armBackGuard(100);

      return;
    }

    // Case 2: route push is in flight — remember this revision so the pathname effect pops it on arrival.
    if (pathnameRef.current !== '/settings/broker-detail') {
      pendingBackRevisionRef.current = current.revision;
      return;
    }

    // Case 3: already on Broker Detail — pop back now.
    finishCommittedBack(current.revision);
  }, [armBackGuard, finishCommittedBack]);

  // Handles fast taps on "Open a demo account" directly on the preview cover, handing off to RegisterLaunchHost.
  const openDemoAccount = useCallback(() => {
    const current = brokerDetailLaunchController.getSnapshot();
    if (!current.visible || registerLaunchController.isVisible()) return;

    // A complete Demo Account first frame is already mounted at the root.
    // Reveal it synchronously, before either native route is constructed.
    const registerRevision = showRegisterLaunch(current.selection);

    // A very fast Demo tap can arrive before the scheduled Broker Detail push.
    // Claim that missing stack entry now, but defer its construction until the
    // retained Demo preview has painted. The older scheduled Detail callback
    // becomes a harmless no-op because startNavigation is single-flight.
    if (!current.navigationStarted) {
      if (!brokerDetailLaunchController.startNavigation(current.revision)) {
        registerLaunchController.hide(registerRevision);
        return;
      }

      scheduleBackNavigationAfterVisualFrame(() => {
        router.push({
          pathname: '/settings/broker-detail',
          params: current.selection,
        });

        scheduleRegisterLaunchNavigation(registerRevision, () => {
          router.push({
            pathname: '/register-entry',
            params: {
              origin: 'broker-detail',
              registerLaunchRevision: String(registerRevision),
            },
          });
        });
      });

      return;
    }

    // Broker Detail is already navigating; push the Demo Account registration route after the cover paints.
    scheduleRegisterLaunchNavigation(registerRevision, () => {
      router.push({
        pathname: '/register-entry',
        params: {
          origin: 'broker-detail',
          registerLaunchRevision: String(registerRevision),
        },
      });
    });
  }, [router]);

  useEffect(
    () => brokerDetailLaunchController.registerVisualApplier(
      (visible) => {
        // Apply native visibility directly and pre-warm the Demo Account form whenever the cover appears.
        writeBrokerDetailLaunchVisibilityNow(hostLayerRef.current, visible);
        if (visible && !registerLaunchController.isVisible()) {
          pendingBackRevisionRef.current = null;
          backInFlightRef.current = false;

          // Warm Demo Account form while Broker Detail is on screen so the
          // "Open a demo account" tap only reveals a ready module.
          void warmDemoAccountForm();
        }
      },
    ),
    [],
  );

  // Clean up any active back-guard timer when the host unmounts.
  useEffect(() => () => {
    pendingBackRevisionRef.current = null;
    if (backGuardTimerRef.current) clearTimeout(backGuardTimerRef.current);
  }, []);

  // Intercept Android hardware Back presses while the launch cover is visible.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!brokerDetailLaunchController.isVisible()) return false;
      if (backInFlightRef.current) return true;
      closeLaunch();

      return true;
    });

    return () => subscription.remove();
  }, [closeLaunch]);

  // Render the permanently mounted overlay container, mounting the preview shell only while active.
  return (
    <View pointerEvents="box-none" style={styles.hostRoot} testID="broker-detail-launch-host">
      <View
        ref={hostLayerRef}
        pointerEvents={renderVisible ? 'auto' : 'none'}
        accessibilityElementsHidden={!renderVisible}
        importantForAccessibility={renderVisible ? 'auto' : 'no-hide-descendants'}
        collapsable={false}
        style={[
          styles.hostLayer,
          renderVisible ? styles.hostLayerVisible : styles.hostLayerHidden,
        ]}

        // Keep the established diagnostic id for ADB/UI automation.
        testID="broker-detail-launch-animated-host"
      >
        {renderVisible ? (
          <BrokerDetailLaunchShell
            selection={selection}
            onBack={closeLaunch}
            onOpenDemo={signUpGate.demo ? openDemoAccount : undefined}
            showDemoSignUp={signUpGate.demo}
            showRealSignUp={signUpGate.real}
            backLatencyLabel="brokerDetail.launch.back"
          />
        ) : null}
      </View>
    </View>
  );
}

// Absolute fill and stacking styles for the launch host root and overlay layer.
const styles = StyleSheet.create({
  hostRoot: { ...StyleSheet.absoluteFillObject },
  hostLayer: { ...StyleSheet.absoluteFillObject },
  hostLayerHidden: BROKER_DETAIL_LAUNCH_HIDDEN_STYLE,
  hostLayerVisible: BROKER_DETAIL_LAUNCH_VISIBLE_STYLE,
});
