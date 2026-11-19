// =============================================================================
// FILE: app/settings/broker-detail.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/broker-detail", which represents
// the sign-in and account-opening entry point after a user chooses a broker.
//
// Why it is structured this way:
// 1. Active Default Export (SharedAuthenticationEntry): Renders AuthEntryScreen
//    in "login" mode. In the unified authentication flow, visiting this route
//    with a selected public broker opens the root authentication modal in login
//    mode and cleanly dismisses the navigation stack back to Quotes.
// 2. Retained Legacy Route (LegacyBrokerDetailRoute): Preserves the standalone
//    deferred Broker Detail route implementation, which normalizes broker URL
//    parameters, coordinates instant launch-cover transitions back to Brokers
//    or forward to Demo Account registration, and lazy-loads the full screen
//    behind a fast, data-free preview shell (BrokerDetailLaunchShell).
// =============================================================================

// Import the unified authentication entry component that opens the root login/demo flow over Quotes.
import { AuthEntryScreen } from '../../src/features/auth/AuthEntryScreen';

// Import hooks from Expo Router to read URL query parameters and control screen navigation.
import { useLocalSearchParams, useRouter } from 'expo-router';

// Import React hooks for memoizing callbacks (useCallback) and computed objects (useMemo).
import { useCallback, useMemo } from 'react';

// Import the fast, lightweight preview shell displayed for a selected broker before the full screen mounts.
import { BrokerDetailLaunchShell } from '../../src/features/settings/BrokerDetailLaunchShell';

// Import state and helper functions for the root Broker Detail launch cover.
import {
  // Singleton controller tracking whether the root Broker Detail launch cover is currently visible.
  brokerDetailLaunchController,

  // Hides the root Broker Detail launch cover so underlying screens become visible.
  hideBrokerDetailLaunch,

  // Cleans and normalizes raw broker route parameters into a safe, consistent selection object.
  normalizeBrokerDetailLaunchSelection,
} from '../../src/features/settings/brokerDetailLaunchController';

// Import helper that reveals the Brokers list cover immediately when navigating Back from Broker Detail.
import { showBrokersReturnLaunch } from '../../src/features/settings/brokersLaunchController';

// Import helpers that reveal the Demo Account cover first and then navigate to "/register-entry" after painting.
import {
  // Waits for the Demo Account launch cover to paint before pushing the registration route.
  scheduleRegisterLaunchNavigation,

  // Immediately reveals the root Demo Account launch cover for the chosen broker and returns its revision ID.
  showRegisterLaunch,
} from '../../src/features/settings/registerLaunchController';

// Import the shared cache key and dynamic import loader for the full Broker Detail screen module.
import {
  // Shared cache key ('settings/broker-detail') used by both background warmup and this route.
  BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY,

  // Function that dynamically imports and returns the full Broker Detail screen component.
  loadBrokerDetailScreenRoute,
} from '../../src/features/settings/brokerDetailScreenPreload';

// Import the deferred module loader that renders a lightweight fallback until the real screen component is ready.
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';

// Import navigation helpers that keep Back presses responsive and prevent empty-stack crashes.
import {
  // Pops one screen back if navigation history exists, or redirects safely to a fallback route.
  safeRouterBack,

  // Defers the stack pop by one visual frame so button press feedback paints immediately.
  scheduleBackNavigationAfterVisualFrame,
} from '../../src/utils/navigation';

// Retained standalone Broker Detail route wrapper with launch-shell fallback and smooth Back/Demo handoffs.
function LegacyBrokerDetailRoute() {
  // Get the router instance used to push or pop navigation routes.
  const router = useRouter();

  // Read the selected broker's optional identity and server fields from the route's query string.
  const params = useLocalSearchParams<{
    // Unique broker identifier from the directory (for example, "metaquotes").
    brokerId?: string;

    // Human-readable display name of the broker.
    brokerName?: string;

    // Display name of the broker's trading server.
    brokerServer?: string;

    // Base HTTPS URL of the broker's backend API service.
    brokerServerUrl?: string;

    // Optional URL pointing to the broker's brand logo image.
    brokerLogoUrl?: string;

    // Validated domain name of the broker service (used for branding/display).
    brokerDomain?: string;
  }>();

  // Normalize and memoize the broker selection so child components only re-render when a broker parameter actually changes.
  const selection = useMemo(() => normalizeBrokerDetailLaunchSelection({
    // Pass raw broker ID from URL params (trimmed and defaulted if missing).
    brokerId: params.brokerId,

    // Pass raw broker display name from URL params.
    brokerName: params.brokerName,

    // Pass raw server label from URL params (IP/port suffixes are stripped automatically).
    brokerServer: params.brokerServer,

    // Pass raw backend server URL from URL params.
    brokerServerUrl: params.brokerServerUrl,

    // Pass raw broker logo URL from URL params.
    brokerLogoUrl: params.brokerLogoUrl,

    // Pass raw broker domain from URL params.
    brokerDomain: params.brokerDomain,
  }), [
    // Recompute selection only if one of these six URL parameter values changes.
    params.brokerDomain,
    params.brokerId,
    params.brokerLogoUrl,
    params.brokerName,
    params.brokerServer,
    params.brokerServerUrl,
  ]);

  // Memoized Back button handler that transitions smoothly back to the Brokers directory screen.
  const handleBack = useCallback(() => {
    // Immediately reveal the retained Brokers cover so popping back has zero visual flash.
    showBrokersReturnLaunch();

    // If the root Broker Detail cover is currently visible, hide it before returning to Brokers.
    if (brokerDetailLaunchController.isVisible()) {
      hideBrokerDetailLaunch();
    }

    // Wait one visual frame for the Brokers return cover to paint, then pop back (or fallback to "/settings/brokers").
    scheduleBackNavigationAfterVisualFrame(() => {
      // Safely navigate back one step or land on "/settings/brokers" if there is no prior stack entry.
      safeRouterBack(router, '/settings/brokers');
    });
  }, [router]);

  // Memoized handler for tapping "Open a demo account" inside the fallback preview shell.
  const handleOpenDemo = useCallback(() => {
    // Show the root Demo Account registration preview cover immediately and capture its launch revision number.
    const registerRevision = showRegisterLaunch(selection);

    // After the Demo Account cover paints on screen, push the "/register-entry" route if this launch is still current.
    scheduleRegisterLaunchNavigation(registerRevision, () => {
      // Navigate to the Demo Account registration entry route with origin and revision metadata.
      router.push({
        // Target route path for opening a demo trading account.
        pathname: '/register-entry',

        // Query parameters telling "/register-entry" where we came from and which launch cover opened it.
        params: {
          // Record that registration was opened from Broker Detail so Back returns here.
          origin: 'broker-detail',

          // Pass the launch revision ID as a string so "/register-entry" can coordinate cover removal.
          registerLaunchRevision: String(registerRevision),
        },
      });
    });
  }, [router, selection]);

  return (
    // Lazy-load the full Broker Detail screen from the shared cache while showing the fast preview shell if needed.
    <DeferredRouteModule

      // Look up or store the loaded screen component under the shared 'settings/broker-detail' cache key.
      cacheKey={BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY}

      // Dynamic import function used to load the full Broker Detail screen module.
      load={loadBrokerDetailScreenRoute}

      // Wait 0 ms (two visual frames) before mounting so the route transition stays smooth.
      mountDelayMs={0}

      // Skip rendering a local fallback shell if the root Broker Detail launch cover is already visible above the stack.
      fallback={brokerDetailLaunchController.isVisible()
        ? null
        : (
        // Otherwise, render the lightweight BrokerDetailLaunchShell with working Back and Open Demo actions.
        <BrokerDetailLaunchShell

          // Pass the normalized broker identity and server info to display in the header and summary card.
          selection={selection}

          // Wire the top-left Back arrow to our smooth Brokers return handler.
          onBack={handleBack}

          // Wire the "Open a demo account" row to launch demo registration immediately.
          onOpenDemo={handleOpenDemo}

          // Performance telemetry label used to measure Back button latency on this fallback shell.
          backLatencyLabel="brokerDetail.routeFallback.back"
        />
      )}
    />
  );
}

// Active default route component for "/settings/broker-detail": opens the unified authentication modal in "login" mode.
export default function SharedAuthenticationEntry() { return <AuthEntryScreen form="login" />; }

