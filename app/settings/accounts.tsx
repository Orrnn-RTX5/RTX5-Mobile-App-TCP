// =============================================================================
// FILE: app/settings/accounts.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/accounts" ("Accounts"), where
// the user can view their saved trading accounts, switch between accounts,
// change passwords, remove saved accounts, or tap "+" to connect a new broker.
//
// Why it is structured this way:
// 1. The full AccountsScreen is a large module. To keep navigation feeling
//    instant, startup idle warmup preloads it into DeferredRouteModule's shared
//    memory cache using ACCOUNTS_ROUTE_MODULE_CACHE_KEY and loadAccountsScreenRoute.
// 2. When "/settings/accounts" opens directly (for example via deep link or
//    fallback push when the retained sidebar host isn't handling it),
//    DeferredRouteModule mounts the cached AccountsScreen after the route
//    commits, while showing a fast skeleton preview (SettingsRouteLaunchPreview)
//    with a working Back button if the module is still loading.
// =============================================================================

// Import Stack (to configure the screen header) and router (to navigate back) from Expo Router.
import { Stack, router } from 'expo-router';

// Import the lightweight skeleton preview UI shown while the full Accounts screen is still loading or mounting.
import { SettingsRouteLaunchPreview } from '../../src/features/settings/SettingsRouteLaunchPreview';

// Import the wrapper that loads a heavy route component in the background and swaps it in when ready.
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';

// Import the shared cache key and dynamic import loader so startup warmup and this route share one cached module.
import {
  // Unique cache identifier ('settings/accounts') used to look up or store the loaded AccountsScreen module.
  ACCOUNTS_ROUTE_MODULE_CACHE_KEY,

  // Lazy-loader function that dynamically imports AccountsScreen on demand.
  loadAccountsScreenRoute,
} from '../../src/features/settings/accountsScreenPreload';

// Import safeRouterBack so pressing Back pops history if available, or safely redirects to Settings without crashing.
import { safeRouterBack } from '../../src/utils/navigation';

// Mount synchronously on Frame 0 once AccountsScreen is already warm in DeferredRouteModule's
// shared cache (preloaded on startup, Settings focus, and card press-in), avoiding a 2-frame
// SettingsRouteLaunchPreview flash/unmount stall on Android & iOS. Cold deep-links still display
// the preview fallback until the async module resolves.
const SETTINGS_ROUTE_MOUNT_DELAY_MS: number | undefined = undefined;

// Default route component rendered by Expo Router when navigating to "/settings/accounts".
export default function AccountsRoute() {
  // Return the Stack screen configuration paired with the deferred Accounts screen loader.
  return (
    // Group the Stack header setting and the route loader without creating an extra wrapper View.
    <>
      {/* Hide Expo Router's built-in header bar because both the preview and AccountsScreen render their own top bar. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* Load and mount the real AccountsScreen from the shared cache, showing the lightweight preview until ready. */}
      <DeferredRouteModule

        // Reuse the pre-warmed AccountsScreen component stored under this shared cache key.
        cacheKey={ACCOUNTS_ROUTE_MODULE_CACHE_KEY}

        // Provide the async import function in case the screen was not preloaded yet.
        load={loadAccountsScreenRoute}

        // Wait 0 ms (two visual frames) before mounting so the route transition paints without freezing.
        mountDelayMs={SETTINGS_ROUTE_MOUNT_DELAY_MS}

        // Temporary skeleton preview UI displayed only while waiting for AccountsScreen to load and mount.
        fallback={(
          // Render a themed Settings preview shell titled "Accounts" with an active Back button.
          <SettingsRouteLaunchPreview

            // Main header title shown at the top of the loading preview.
            title="Accounts"

            // Helpful subtitle shown right below the "Accounts" title.
            subtitle="Manage trading accounts"

            // Ionicons server icon displayed in the preview's hero card.
            icon="server-outline"

            // Handle taps on the preview's top-left Back arrow if the user exits before loading finishes.
            onBack={(event) => {
              // Prevent any default link or browser navigation behavior on web/pressables.
              event.preventDefault();

              // Stop the touch event from bubbling up to parent views.
              event.stopPropagation();

              // Pop back to the previous screen if history exists, or fall back safely to "/(tabs)/settings".
              safeRouterBack(router, '/(tabs)/settings');
            }}
          />
        )}
      />
    </>
  );
}
