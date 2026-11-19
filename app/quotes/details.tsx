// =============================================================================
// FILE: app/quotes/details.tsx
//
// What this file does:
// Defines the Expo Router screen for "/quotes/details" (Symbol Properties /
// Quote Details), which opens when a user selects "Properties" on a symbol in
// the Quotes tab (for example, "/quotes/details?symbol=EURUSD").
//
// Why it is structured this way:
// 1. The full Symbol Details screen is heavy to build all at once, so this
//    route uses DeferredRouteModule to load the real screen in the background
//    while instantly showing a fast, lightweight preview (QuoteInfoLaunchShell).
// 2. Because this route sits in the root navigation stack above the bottom
//    tabs, it also renders OrderTicketStackLaunchCover so tapping "Trade Now"
//    inside Quote Details can immediately paint a fast Order Ticket preview.
// =============================================================================

// Import "router" for screen navigation and "useLocalSearchParams" to read URL query parameters (like ?symbol=EURUSD).
import { router, useLocalSearchParams } from 'expo-router';

// Import the fast, lightweight preview shell shown while the full Symbol Details screen finishes loading.
import { QuoteInfoLaunchShell } from '../../src/features/quotes/QuoteInfoLaunchShell';

// Import helpers that cover the screen transition smoothly when the user taps the Back button.
import {
  // Re-shows the lightweight shell on top of the stack right when Back is pressed and returns a unique launch revision ID.
  beginQuoteInfoBackCover,

  // Hides that temporary Back cover after two painted frames once the Quotes screen underneath is ready.
  scheduleQuoteInfoBackCoverRemoval,
} from '../../src/features/quotes/quoteInfoLaunchController';

// Import the cache key and lazy-loader function for the real Symbol Details screen.
import {
  // Unique cache name ('quotes/details') used to remember the loaded screen in memory for instant reuse.
  SYMBOL_DETAILS_ROUTE_MODULE_CACHE_KEY,

  // Function that dynamically imports and returns the heavy SymbolDetailsScreen component.
  loadSymbolDetailsScreenRoute,
} from '../../src/features/quotes/quotesRoutePreloads';

// Import the Order Ticket launch cover used by stack screens that sit above the main tab navigator.
import { OrderTicketStackLaunchCover } from '../../src/features/trade/OrderTicketStackLaunchCover';

// Import the wrapper component that renders a fast fallback UI first and swaps in the lazy-loaded screen when ready.
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';

// Import safe back-navigation helpers that keep button presses feeling instant and prevent navigation crashes.
import {
  // Goes back to the previous screen if history exists; otherwise safely redirects to a fallback route.
  safeRouterBack,

  // Waits one painted visual frame before popping the route so the button press feedback draws without lag.
  scheduleBackNavigationAfterVisualFrame,
} from '../../src/utils/navigation';

// Default route component rendered by Expo Router when navigating to "/quotes/details".
export default function DetailsRoute() {
  // Read the optional "symbol" query parameter from the current route URL (e.g., "GBPUSD").
  const { symbol } = useLocalSearchParams<{ symbol?: string }>();

  // Use the URL's symbol if it exists and is non-empty; otherwise default safely to "EURUSD".
  const resolvedSymbol = symbol || 'EURUSD';

  // Return the UI elements to display for this route.
  return (
    // Use a React Fragment (<>...</>) to group the screen loader and the ticket cover without adding an extra View.
    <>
      {/* Lazy-load and cache the full SymbolDetailsScreen while showing the lightweight preview shell until it is ready. */}
      <DeferredRouteModule

        // Save and look up the loaded SymbolDetailsScreen component under this fixed cache key.
        cacheKey={SYMBOL_DETAILS_ROUTE_MODULE_CACHE_KEY}

        // Tell DeferredRouteModule how to dynamically import the real SymbolDetailsScreen code.
        load={loadSymbolDetailsScreenRoute}

        // Provide the temporary preview UI to show immediately if the real screen module is not loaded yet.
        fallback={(
          // Render the fast Properties preview shell with live price updates and working Back navigation.
          <QuoteInfoLaunchShell

            // Enable live bid/ask tick updates while this preview shell is visible on screen.
            active

            // Configure the shell to look like the "Properties" screen (shows SELL/BUY and Contract Specification).
            destination="properties"

            // Pass the resolved trading symbol (such as "EURUSD") so the shell displays the right instrument and prices.
            symbol={resolvedSymbol}

            // Tag name used by app performance monitoring to measure Back button response speed on this preview.
            backLatencyLabel="quoteInfo.route.properties.back"

            // Define what happens if the user taps the Back arrow before the heavy screen has finished loading.
            onBack={() => {
              // Immediately place the retained cover shell over the stack so going back looks smooth, and store its revision number.
              const coverRevision = beginQuoteInfoBackCover('properties', resolvedSymbol);

              // Let one visual frame paint the button press first, then run the actual back navigation on the next frame.
              scheduleBackNavigationAfterVisualFrame(() => {
                // Pop back to the previous screen if possible, or jump safely to "/(tabs)/quotes" if there is no back stack.
                safeRouterBack(router, '/(tabs)/quotes');

                // Remove the temporary Back cover once the Quotes screen underneath has had two frames to paint cleanly.
                scheduleQuoteInfoBackCoverRemoval(coverRevision);
              });
            }}
          />
        )}
      />

      {/* Because "/quotes/details" sits above the bottom tabs (covering the tabs-level OrderTicketLaunchHost),
          we render OrderTicketStackLaunchCover right here at the route level. When the user taps "Trade Now",
          this paints a fast Order Ticket preview shell immediately on top of both the fallback shell and the full screen. */}
      <OrderTicketStackLaunchCover />
    </>
  );
}
