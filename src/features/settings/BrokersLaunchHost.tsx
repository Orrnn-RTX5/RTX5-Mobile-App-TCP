// =============================================================================
// FILE: src/features/settings/BrokersLaunchHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a root-level "launch cover" (retained host) for the Brokers list
// screen. When a user taps the "+" button on the Accounts screen, this hidden
// overlay immediately becomes visible and displays BrokersLaunchShell so the
// tap feels instant while the real /settings/brokers screen builds underneath.
//
// HOW IT WORKS:
// - Subscribes to brokersLaunchController with useSyncExternalStore (React's
//   hook for external state stores) and toggles native visibility directly via
//   setNativeProps for 1-frame responsiveness.
// - Lets the user tap a broker right from the cover (running a health check
//   first via selectedBrokerHealthGate before switching guest broker and
//   opening the auth flow).
// - Handles Back button presses (including Android's hardware back button) and
//   pre-warms the Demo Account form after the broker list has painted.
//
// WORDS USED:
// - Retained host / launch cover: A full-screen view kept mounted at the root
//   of the app at opacity 0 so it can appear instantly when navigating.
// - Health gate: A quick server reachability check before letting a user enter
//   a broker's login flow.
// - Revision: A counter incremented on every show/hide so delayed callbacks
//   only affect the exact launch they belong to.
// =============================================================================

import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert, BackHandler, Platform, StyleSheet, View } from 'react-native';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';
import {
  showSidebarDestination,
} from '../../ui/components/sidebarDestinationHostController';
import {
  brokersLaunchController,
  consumeBrokersReturnToHostedAccounts,
} from './brokersLaunchController';
import { BrokersLaunchShell } from './BrokersLaunchShell';
import type { BrokerDirectoryRow } from './BrokersScreen/brokerDirectoryRows';
import {
  SELECTED_BROKER_UNAVAILABLE_MESSAGE,
  selectedBrokerHealthGate,
} from './BrokersScreen/selectedBrokerHealthGate';
import { warmDemoAccountForm } from './registerScreenPreload';
import { selectGuestBrokerById } from '../../services/selectGuestBroker';
import { openAuthFlow } from '../trade/authFlowState';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';
import { ThemeModeRenderPriorityContext } from '../../state/themeMode';

// Stacking styles for hiding vs. revealing the Brokers launch cover layer above Accounts.
const BROKERS_LAUNCH_HIDDEN_STYLE = {
  elevation: 0,
  opacity: 0,
  zIndex: 0,
} as const;

const BROKERS_LAUNCH_VISIBLE_STYLE = {
  elevation: 34,
  opacity: 1,
  zIndex: 34,
} as const;

// Immediately updates native opacity, stacking order, touch handling, and
// screen-reader hiding on the cover layer without waiting for React to re-render.
// Omit iOS-only `accessibilityElementsHidden` on Android (`RTX5-MOBILE-2P`).
function writeBrokersLaunchVisibilityNow(layer: View | null, visible: boolean) {
  try {
    layer?.setNativeProps({
      ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
      importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
      pointerEvents: visible ? 'auto' : 'none',
      style: visible ? BROKERS_LAUNCH_VISIBLE_STYLE : BROKERS_LAUNCH_HIDDEN_STYLE,
    });
  } catch {
    // Ignore transient detached Fabric ShadowNode writes.
  }
}

/** Shows the lightweight Brokers handoff above Accounts when requested. */
export function BrokersLaunchHost() {
  // Router hooks, double-back guard refs, native layer ref, and external visibility subscription.
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const backInFlightRef = useRef(false);
  const pendingBackRevisionRef = useRef<number | null>(null);
  const backGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hostLayerRef = useRef<View>(null);
  const renderVisible = useSyncExternalStore(
    brokersLaunchController.subscribe,
    brokersLaunchController.isVisible,
    brokersLaunchController.isVisible,
  );

  pathnameRef.current = pathname;

  // Temporarily ignores repeat Back taps while a back navigation transition is completing.
  const armBackGuard = useCallback((delayMs: number) => {
    if (backGuardTimerRef.current) clearTimeout(backGuardTimerRef.current);
    backGuardTimerRef.current = setTimeout(() => {
      backInFlightRef.current = false;
      backGuardTimerRef.current = null;
    }, delayMs);
  }, []);

  // Finishes a Back action once /settings/brokers is mounted: restores Accounts visually and pops back.
  const finishCommittedBack = useCallback((revision: number) => {
    const current = brokersLaunchController.getSnapshot();
    if (!current.visible || current.revision !== revision) {
      pendingBackRevisionRef.current = null;
      backInFlightRef.current = false;
      return;
    }

    pendingBackRevisionRef.current = null;

    // Restore the hosted Accounts layer only when Brokers was launched from Sidebar -> Manage accounts
    // (or non-mobile fallback). When launched from Settings -> Accounts, `/settings/accounts` stays
    // natively underneath on the Stack.
    const returnToHostedAccounts = consumeBrokersReturnToHostedAccounts();
    const isNativeMobile = Platform.OS === 'ios' || Platform.OS === 'android';
    if (returnToHostedAccounts || !isNativeMobile) {
      showSidebarDestination('accounts', 'route-sync');
    }
    brokersLaunchController.hide(revision);
    armBackGuard(700);
    if (!returnToHostedAccounts && isNativeMobile) {
      safeRouterBack(router, '/(tabs)/quotes');
      return;
    }
    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/quotes');
    });
  }, [armBackGuard, router]);

  // If the user pressed Back while the Brokers route push was still in flight, pop it as soon as it lands.
  useEffect(() => {
    if (pathname !== '/settings/brokers') return;
    const pendingRevision = pendingBackRevisionRef.current;
    if (pendingRevision === null) return;
    finishCommittedBack(pendingRevision);
  }, [finishCommittedBack, pathname]);

  // Handles Back taps on the launch cover (cancels directly if navigation hasn't started yet, else pops).
  const closeLaunch = useCallback(() => {
    const currentSnapshot = brokersLaunchController.getSnapshot();
    if (!currentSnapshot.visible || backInFlightRef.current) {
      return;
    }

    backInFlightRef.current = true;
    const navigationStarted = currentSnapshot.navigationStarted;

    // Case 1: route push has not started — hide this cover (restoring hosted Accounts if opened from Sidebar).
    if (!navigationStarted) {
      const returnToHostedAccounts = consumeBrokersReturnToHostedAccounts();
      if (returnToHostedAccounts || (Platform.OS !== 'ios' && Platform.OS !== 'android')) {
        showSidebarDestination('accounts', 'route-sync');
      }
      brokersLaunchController.hide(currentSnapshot.revision);
      armBackGuard(100);

      return;
    }

    // canGoBack() only proves some route exists (often Quotes), not that the
    // scheduled Brokers push committed. Keep the opaque cover in place until
    // this exact route is current, then perform one owned pop.
    if (pathnameRef.current !== '/settings/brokers') {
      pendingBackRevisionRef.current = currentSnapshot.revision;
      return;
    }

    // Case 3: already on /settings/brokers — finish the pop immediately.
    finishCommittedBack(currentSnapshot.revision);
  }, [armBackGuard, finishCommittedBack]);

  // Handles tapping a broker directly on the preview cover: checks server reachability, selects guest broker, and opens login.
  const selectBroker = useCallback((broker: BrokerDirectoryRow) => {
    if (!broker.selectable) {
      return;
    }

    // Helper ensuring async health/selection callbacks only proceed if the user is still on this broker picker.
    const selectedLaunchRevision = brokersLaunchController.getSnapshot().revision;
    const isSelectedPickerStillActive = () => {
      const current = brokersLaunchController.getSnapshot();

      return (
        (current.visible && current.revision === selectedLaunchRevision)
        || (
          pathnameRef.current === '/settings/brokers'
          && !current.visible
          && current.revision === selectedLaunchRevision + 1
        )
      );
    };

    // Verify broker reachability before switching guest broker context and opening the auth flow.
    void selectedBrokerHealthGate.run({
      serverUrl: broker.serverUrl,
      onAvailable: () => {
        if (!isSelectedPickerStillActive()) return;
        void selectGuestBrokerById(broker.brokerId, isSelectedPickerStillActive).then(selected => {
          if (!selected || !isSelectedPickerStillActive()) return;
          openAuthFlow(undefined, undefined, '/settings/brokers');

          // The pending Accounts -> Brokers push owns this cover. Hiding it
          // here would cancel a fast tap's push and leave Quotes underneath
          // the form. The focused Brokers route removes its own cover.
        }).catch(error => Alert.alert('Broker unavailable', error.message));
      },
      onUnavailable: () => {
        if (!isSelectedPickerStillActive()) return;
        Alert.alert(SELECTED_BROKER_UNAVAILABLE_MESSAGE);
      },
    });
  }, [router]);

  useEffect(() => {
    // Register our native visibility applier and pre-warm the Demo Account module after the cover paints.
    let cancelFormWarmup: (() => void) | null = null;
    let appliedNativeVisible: boolean | null = null;
    const unregister = brokersLaunchController.registerVisualApplier(
      (visible) => {
        if (!visible && appliedNativeVisible === null) {
          return;
        }
        if (appliedNativeVisible !== visible || Platform.OS !== 'android') {
          appliedNativeVisible = visible;
          writeBrokersLaunchVisibilityNow(hostLayerRef.current, visible);
        }
        cancelFormWarmup?.();
        cancelFormWarmup = null;
        if (visible) {
          // Importing a not-yet-evaluated form can occupy the JS thread. Let
          // the broker picker paint before optional next-screen warming.
          cancelFormWarmup = scheduleAfterVisualFrame(() => {
            cancelFormWarmup = null;
            if (brokersLaunchController.isVisible()) void warmDemoAccountForm();
          });

          pendingBackRevisionRef.current = null;
          backInFlightRef.current = false;
        }
      },
    );

    return () => {
      cancelFormWarmup?.();
      unregister();
    };
  }, []);

  // Clear any pending back-guard timer when the host unmounts.
  useEffect(() => () => {
    pendingBackRevisionRef.current = null;
    if (backGuardTimerRef.current) {
      clearTimeout(backGuardTimerRef.current);
    }
  }, []);

  // Intercept Android hardware Back presses while this launch cover is on screen.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!brokersLaunchController.isVisible()) {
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

  // Render the retained overlay layer and mount BrokersLaunchShell only when visible.
  return (
    <View pointerEvents="box-none" style={styles.hostRoot} testID="brokers-launch-host">
      <View
        ref={hostLayerRef}
        pointerEvents={renderVisible ? 'auto' : 'none'}
        accessibilityElementsHidden={!renderVisible}
        importantForAccessibility={renderVisible ? 'auto' : 'no-hide-descendants'}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        style={[
          styles.hostLayer,
          renderVisible ? styles.hostLayerVisible : styles.hostLayerHidden,
        ]}

        // Keep the established diagnostic id for ADB/UI automation.
        testID="brokers-launch-animated-host"
      >
        {renderVisible ? (
          <ThemeModeRenderPriorityContext.Provider value="immediate">
            <BrokersLaunchShell
              onBack={closeLaunch}
              onSelectBroker={selectBroker}
              backLatencyLabel="brokers.launch.back"
              dataActive={false}
            />
          </ThemeModeRenderPriorityContext.Provider>
        ) : null}
      </View>
    </View>
  );
}

// Absolute fill and stacking styles for the launch host root and overlay layer.
const styles = StyleSheet.create({
  hostRoot: {
    ...StyleSheet.absoluteFillObject,
  },

  hostLayer: {
    ...StyleSheet.absoluteFillObject,
  },

  hostLayerHidden: BROKERS_LAUNCH_HIDDEN_STYLE,
  hostLayerVisible: BROKERS_LAUNCH_VISIBLE_STYLE,
});
