// =============================================================================
// FILE: app/settings/brokers.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/brokers" ("Brokers" — Find
// Broker directory), which opens when a user taps "+" on the Accounts screen to
// browse available brokers and connect a trading account.
//
// Why it is structured this way:
// 1. Lazy-loaded Full Directory + Instant Preview: Uses DeferredRouteModule to
//    load the full searchable Broker Directory screen from the shared cache
//    while showing a lightweight preview shell (BrokersLaunchShell) if neither
//    root launch cover is already covering the screen.
// 2. Safe Broker Selection Without Logging Out: Tapping a broker in the
//    fallback shell first verifies that the broker's server is reachable via
//    selectedBrokerHealthGate, sets it as the public guest broker WITHOUT
//    disturbing any already signed-in trading session, and opens the unified
//    authentication flow.
// =============================================================================

// Import the imperative Expo Router instance for safe back navigation.
import { router } from 'expo-router';

// Import useEffect (for mount/unmount lifecycle tracking) and useRef (for mutable flags that don't trigger re-renders).
import { useEffect, useRef } from 'react';

// Import React Native's native popup Alert dialog to notify the user if a chosen broker server is unreachable.
import { Alert, Platform } from 'react-native';

// Import the fast first-frame Brokers directory preview shell shown while the full screen finishes mounting.
import { BrokersLaunchShell } from '../../src/features/settings/BrokersLaunchShell';

// Import state and visibility helpers for the root Brokers launch cover.
import {
  // Singleton controller tracking whether the root-level Brokers launch cover is currently visible.
  brokersLaunchController,

  // Consumes whether Brokers was opened from Sidebar -> Manage accounts (hosted layer) vs Settings -> Accounts (Stack).
  consumeBrokersReturnToHostedAccounts,

  // Hides the root-level Brokers launch cover.
  hideBrokersLaunch,
} from '../../src/features/settings/brokersLaunchController';

// Import Broker Detail launch cover helpers coordinated across the broker selection flow.
import {
  // Singleton controller tracking whether the root-level Broker Detail launch cover is currently visible.
  brokerDetailLaunchController,

  // Schedules navigation after the Broker Detail launch cover paints on screen.
  scheduleBrokerDetailLaunchNavigation,

  // Reveals the Broker Detail launch cover for a chosen broker.
  showBrokerDetailLaunch,

  // Converts a directory row into a normalized Broker Detail selection object.
  toBrokerDetailLaunchSelection,
} from '../../src/features/settings/brokerDetailLaunchController';

// Import the TypeScript type describing a single validated row in the broker directory list.
import type { BrokerDirectoryRow } from '../../src/features/settings/BrokersScreen/brokerDirectoryRows';

// Import the shared server reachability gate and standard error message for broker selection.
import {
  // User-facing alert message ("Selected broker is unavailable") shown when a broker fails its health check.
  SELECTED_BROKER_UNAVAILABLE_MESSAGE,

  // Shared gate that checks `/health` on the selected broker server and prevents duplicate double-tap opens.
  selectedBrokerHealthGate,
} from '../../src/features/settings/BrokersScreen/selectedBrokerHealthGate';

// Import the shared module cache key and dynamic import loader for the full Brokers directory screen.
import {
  // Unique cache key ('settings/brokers') shared between background warmup and this route.
  BROKERS_ROUTE_MODULE_CACHE_KEY,

  // Lazy-loader function that dynamically imports the full Brokers directory screen component.
  loadBrokersScreenRoute,
} from '../../src/features/settings/BrokersScreen/brokersScreenPreload';

// Import DeferredRouteModule to mount the cached/lazy-loaded screen smoothly behind a fast fallback UI.
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';

// Import showSidebarDestination so pressing Back restores the retained "Accounts" screen layer seamlessly.
import { showSidebarDestination } from '../../src/ui/components/sidebarDestinationHostController';

// Import safe back-navigation utilities that let touch feedback paint before popping the stack.
import {
  // Pops one screen back when history exists, or safely navigates to a fallback route otherwise.
  safeRouterBack,

  // Waits one painted visual frame before running the stack pop so the Back press feels immediate.
  scheduleBackNavigationAfterVisualFrame,
} from '../../src/utils/navigation';

// Import the service that sets the chosen broker as the public broker context without logging out any active account.
import { selectGuestBrokerById } from '../../src/services/selectGuestBroker';

// Import hideSidebarDestination so we close any open sidebar host layer once the auth modal opens.
import { hideSidebarDestination } from '../../src/ui/components/sidebarDestinationHostController';

// Import openAuthFlow to open the root authentication modal (Login / Open Demo Account) for the chosen broker.
import { openAuthFlow } from '../../src/features/trade/authFlowState';

// Default route component rendered by Expo Router when navigating to "/settings/brokers".
export default function BrokersRoute() {
  // Track whether this route is currently mounted so late async health/directory callbacks do nothing after leaving.
  const routeMountedRef = useRef(true);

  // Keep routeMountedRef synchronized with the component's mount/unmount lifecycle.
  useEffect(() => {
    // Mark the route as mounted whenever this effect starts.
    routeMountedRef.current = true;

    // Return a cleanup function that runs as soon as the user navigates away and unmounts this route.
    return () => {
      // Mark the route as unmounted so in-flight promises ignore stale results.
      routeMountedRef.current = false;
    };
  }, []);

  // Handle tapping a broker row inside the fallback BrokersLaunchShell before the full screen mounts.
  const handleSelectBroker = (broker: BrokerDirectoryRow) => {
    // Ignore taps on non-selectable rows (for example, brokers whose connection configuration is still pending).
    if (!broker.selectable) {
      return;
    }

    // Check that the tapped broker's backend server is reachable before opening the authentication flow.
    void selectedBrokerHealthGate.run({
      // Exact server base URL belonging to the tapped broker directory row.
      serverUrl: broker.serverUrl,

      // Callback invoked when the broker server passes the reachability health check.
      onAvailable: () => {
        // Abort if the user already closed or left this route while waiting for the health check.
        if (!routeMountedRef.current) return;

        // Look up and activate this broker as the public guest broker (preserving any existing logged-in session).
        void selectGuestBrokerById(broker.brokerId, () => routeMountedRef.current).then(selected => {
          // Stop if a newer broker pick superseded this one or if the route unmounted in the meantime.
          if (!selected || !routeMountedRef.current) return;

          // Open the unified authentication modal (choice of Login or Demo) remembering '/settings/brokers' as entry path.
          openAuthFlow(undefined, undefined, '/settings/brokers');

          // Hide both the Brokers launch cover and any underlying sidebar destination layer so the auth modal sits cleanly.
          hideBrokersLaunch(); hideSidebarDestination();

        // If directory validation fails, show a clear alert with the error message.
        }).catch(error => Alert.alert('Broker unavailable', error.message));
      },

      // Callback invoked when the broker server times out or fails the health check.
      onUnavailable: () => {
        // Do not pop up an alert if the user already left the Brokers screen.
        if (!routeMountedRef.current) return;

        // Inform the user that the selected broker is currently unavailable.
        Alert.alert(SELECTED_BROKER_UNAVAILABLE_MESSAGE);
      },
    });
  };

  return (
    // Mount BrokersScreen synchronously on Frame 0 once preloaded into DeferredRouteModule's
    // shared cache (matching OrderTicketRoute & AccountsRoute), avoiding the 2-frame
    // BrokersLaunchShell mount -> mid-transition unmount -> BrokersScreen remount stall.
    <DeferredRouteModule

      // Reuse or store the loaded Brokers screen component under the shared 'settings/brokers' cache key.
      cacheKey={BROKERS_ROUTE_MODULE_CACHE_KEY}

      // Function that dynamically imports the full Brokers directory screen module.
      load={loadBrokersScreenRoute}

      // Render nothing for the local fallback if a root-level Brokers or Broker Detail cover is already visible on top.
      fallback={brokersLaunchController.isVisible() || brokerDetailLaunchController.isVisible()
        ? null
        : (
        // Otherwise show the lightweight Brokers preview shell with live directory rows and working Back navigation.
        <BrokersLaunchShell

          // Allow the user to tap a broker row right away even before the full screen finishes mounting.
          onSelectBroker={handleSelectBroker}

          // Telemetry label used to monitor Back button latency on this route preview.
          backLatencyLabel="brokers.route.preview.back"

          // Handle taps on the preview's top-left Back arrow.
          onBack={() => {
            const returnToHostedAccounts = consumeBrokersReturnToHostedAccounts();
            if (!returnToHostedAccounts && (Platform.OS === 'ios' || Platform.OS === 'android')) {
              if (brokersLaunchController.isVisible()) {
                hideBrokersLaunch();
              }
              safeRouterBack(router, '/(tabs)/quotes');
              return;
            }
            // Re-reveal the retained "Accounts" layer right away so returning to Accounts looks instantaneous.
            showSidebarDestination('accounts', 'route-sync');

            // Hide the root Brokers launch cover if it happens to be visible.
            if (brokersLaunchController.isVisible()) {
              hideBrokersLaunch();
            }

            // Wait one visual frame for the Accounts layer to paint, then pop this route off the stack.
            scheduleBackNavigationAfterVisualFrame(() => {
              // Pop back in history if possible, or fall back safely to "/(tabs)/quotes".
              safeRouterBack(router, '/(tabs)/quotes');
            });
          }}
        />
      )}
    />
  );
}
