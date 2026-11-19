// =============================================================================
// FILE: src/features/settings/RegisterLaunchHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a root-level "launch cover" (retained host) for the Demo Account
// registration screen. When a user taps "Open a demo account", this top layer
// becomes visible immediately to display RegisterHandoffPreview while the real
// /register-entry or /register route builds underneath.
//
// HOW IT WORKS:
// - Subscribes to registerLaunchController via useSyncExternalStore and updates
//   native visibility directly using setNativeProps so the cover shows in 1 frame.
// - Handles Back taps and Android hardware Back presses safely: if navigation
//   has not started yet, it simply cancels and hides; if the route already
//   pushed (or is mid-push), it shows the Broker Detail return cover and pops
//   back once the route commits.
//
// WORDS USED:
// - Retained host / launch cover: An always-mounted top layer kept hidden until
//   needed so navigation transitions feel instant.
// - Revision: A counter incremented on each launch so an old back or hide event
//   never interferes with a newer launch.
// =============================================================================

import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { safeRouterBack, scheduleBackNavigationAfterVisualFrame } from '../../utils/navigation';
import { showBrokerDetailReturnLaunch } from './brokerDetailLaunchController';
import { RegisterHandoffPreview } from './RegisterHandoffPreview';
import {
  registerLaunchController,
  requestRegisterLaunchBack,
} from './registerLaunchController';

// Native visibility style presets toggled synchronously on the cover container.
const REGISTER_LAUNCH_HIDDEN_STYLE = {
  elevation: 0,
  opacity: 0,
  zIndex: 0,
} as const;

const REGISTER_LAUNCH_VISIBLE_STYLE = {
  elevation: 50,
  opacity: 1,
  zIndex: 50,
} as const;

// Checks whether the active navigation pathname belongs to the Demo Account registration flow.
const isRegisterFlowRoute = (pathname: string) => (
  pathname === '/register-entry' || pathname === '/register'
);

// Immediately flips native opacity, z-index, touch handling, and accessibility
// visibility on the cover layer without waiting for a React render.
function writeRegisterLaunchVisibilityNow(layer: View | null, visible: boolean) {
  layer?.setNativeProps({
    accessibilityElementsHidden: !visible,
    importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
    pointerEvents: visible ? 'auto' : 'none',
    style: visible ? REGISTER_LAUNCH_VISIBLE_STYLE : REGISTER_LAUNCH_HIDDEN_STYLE,
  });
}

/** Shows the Demo Account handoff above every broker-flow route when requested. */
export function RegisterLaunchHost() {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);

  // Refs guard against double-back taps, track deferred pops while a route is mid-push, and hold the cover view ref.
  const backInFlightRef = useRef(false);
  const pendingBackRevisionRef = useRef<number | null>(null);
  const backGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hostLayerRef = useRef<View>(null);

  // Subscribe to the controller's visibility boolean so the preview mounts only while active.
  const renderVisible = useSyncExternalStore(
    registerLaunchController.subscribe,
    registerLaunchController.isVisible,
    registerLaunchController.isVisible,
  );

  pathnameRef.current = pathname;

  // Shows the Broker Detail return cover, hides this cover, and pops the already-committed registration route.
  const popCommittedRegisterRoute = useCallback((
    revision: number,
    selection: NonNullable<ReturnType<typeof registerLaunchController.getSnapshot>['selection']>,
  ) => {
    pendingBackRevisionRef.current = null;
    showBrokerDetailReturnLaunch(selection);
    registerLaunchController.hide(revision);
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, {
        pathname: '/settings/broker-detail',
        params: selection,
      });

      backGuardTimerRef.current = setTimeout(() => {
        backInFlightRef.current = false;
        backGuardTimerRef.current = null;
      }, 700);
    });
  }, [router]);

  // If the user pressed Back while navigation was still in flight, pop the route the moment it finishes committing.
  useEffect(() => {
    if (!isRegisterFlowRoute(pathname)) return;
    const pendingRevision = pendingBackRevisionRef.current;
    if (pendingRevision === null) return;

    const current = registerLaunchController.getSnapshot();
    if (!current.visible || current.revision !== pendingRevision || !current.selection) {
      pendingBackRevisionRef.current = null;
      backInFlightRef.current = false;
      return;
    }

    popCommittedRegisterRoute(pendingRevision, current.selection);
  }, [pathname, popCommittedRegisterRoute]);

  // Handles Back button or hardware Back presses safely across every stage of the launch transition.
  const closeLaunch = useCallback(() => {
    const current = registerLaunchController.getSnapshot();
    if (!current.visible || backInFlightRef.current) return;

    backInFlightRef.current = true;
    const backResult = requestRegisterLaunchBack(current.revision);

    if (backResult === 'cancel') {
      // The scheduled push has not begun, so hiding this top layer reveals the
      // already-correct Broker Detail layer without touching the native stack.
      registerLaunchController.hide(current.revision);
      backGuardTimerRef.current = setTimeout(() => {
        backInFlightRef.current = false;
        backGuardTimerRef.current = null;
      }, 100);

      return;
    }

    if (backResult === 'pop' && current.selection) {
      popCommittedRegisterRoute(current.revision, current.selection);
      return;
    }

    if ((backResult === 'wait' || backResult === 'handled') && current.selection) {
      // The mounted Demo form is authoritative even if its controller mount
      // notification was missed. If the native route is already current, pop
      // it now; otherwise keep the cover and finish as soon as it commits.
      if (isRegisterFlowRoute(pathnameRef.current)) {
        popCommittedRegisterRoute(current.revision, current.selection);
      } else {
        pendingBackRevisionRef.current = current.revision;
      }

      return;
    }

    if (backResult === 'stale') {
      backInFlightRef.current = false;
    }
  }, [popCommittedRegisterRoute]);

  // Register the direct native visibility applier so show/hide flips opacity on the very first frame.
  useEffect(
    () => registerLaunchController.registerVisualApplier((visible) => {
      writeRegisterLaunchVisibilityNow(hostLayerRef.current, visible);
      if (visible) {
        pendingBackRevisionRef.current = null;
        backInFlightRef.current = false;
      }
    }),
    [],
  );

  // Clean up any pending back-guard timer if the host ever unmounts.
  useEffect(() => () => {
    pendingBackRevisionRef.current = null;
    if (backGuardTimerRef.current) clearTimeout(backGuardTimerRef.current);
  }, []);

  // Intercept Android hardware back presses while the launch cover is visible.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!registerLaunchController.isVisible()) return false;
      closeLaunch();
      return true;
    });

    return () => subscription.remove();
  }, [closeLaunch]);

  // Always-mounted root overlay that passes touches through while hidden and renders the preview while visible.
  return (
    <View pointerEvents="box-none" style={styles.hostRoot} testID="register-launch-host">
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
        testID="register-launch-animated-host"
      >
        {renderVisible ? (
          <RegisterHandoffPreview
            onBack={closeLaunch}
            backLatencyLabel="register.launch.back"
          />
        ) : null}
      </View>
    </View>
  );
}

// Absolute-fill overlay layer styles toggled between hidden (zIndex 0) and foreground (zIndex 50).
const styles = StyleSheet.create({
  hostRoot: { ...StyleSheet.absoluteFillObject },
  hostLayer: { ...StyleSheet.absoluteFillObject },
  hostLayerHidden: REGISTER_LAUNCH_HIDDEN_STYLE,
  hostLayerVisible: REGISTER_LAUNCH_VISIBLE_STYLE,
});
