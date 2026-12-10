// =============================================================================
// FILE: app/quotes/market-statistics.tsx
//
// What this file does:
// Defines the Expo Router screen for "/quotes/market-statistics", which opens
// when a user taps a trading symbol in the Quotes tab and chooses
// "Market Statistics" (for example, "/quotes/market-statistics?symbol=EURUSD").
//
// Why it is structured this way:
// Building the full Market Statistics screen all at once during navigation can
// make the tap feel slow. Instead, this route uses DeferredRouteModule to load
// the real MarketStatisticsScreen in the background while immediately painting
// a fast, lightweight preview shell (QuoteInfoLaunchShell) with live prices.
// =============================================================================

// Import "router" for screen navigation and "useLocalSearchParams" to read URL query parameters (like ?symbol=EURUSD).
import { router, useLocalSearchParams } from 'expo-router';
import { Platform } from 'react-native';

// Import the fast, lightweight preview shell shown while the full Market Statistics screen finishes loading.
import { QuoteInfoLaunchShell } from '../../src/features/quotes/QuoteInfoLaunchShell';

// Import helpers that cover the screen transition smoothly when the user taps the Back button.
import {
  // Re-shows the lightweight shell on top of the stack right when Back is pressed and returns a unique launch revision ID.
  beginQuoteInfoBackCover,

  // Hides that temporary Back cover after two painted frames once the Quotes screen underneath is ready.
  scheduleQuoteInfoBackCoverRemoval,
} from '../../src/features/quotes/quoteInfoLaunchController';

// Import the cache key and lazy-loader function for the real Market Statistics screen.
import {
  // Unique cache name ('quotes/market-statistics') used to remember the loaded screen in memory for instant reuse.
  MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY,

  // Function that dynamically imports and returns the heavy MarketStatisticsScreen component.
  loadMarketStatisticsScreenRoute,
} from '../../src/features/quotes/quotesRoutePreloads';

// Import the wrapper component that renders a fast fallback UI first and swaps in the lazy-loaded screen when ready.
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';

// Import safe back-navigation helpers that keep button presses feeling instant and prevent navigation crashes.
import {
  // Goes back to the previous screen if history exists; otherwise safely redirects to a fallback route.
  safeRouterBack,

  // Waits one painted visual frame before popping the route so the button press feedback draws without lag.
  scheduleBackNavigationAfterVisualFrame,
} from '../../src/utils/navigation';

// Default route component rendered by Expo Router when navigating to "/quotes/market-statistics".
export default function MarketStatisticsRoute() {
  // Read the optional "symbol" query parameter from the current route URL (e.g., "XAUUSD").
  const { symbol } = useLocalSearchParams<{ symbol?: string }>();

  // Use the URL's symbol if it exists and is non-empty; otherwise default safely to "EURUSD".
  const resolvedSymbol = symbol || 'EURUSD';

  // Return the deferred route loader that displays the fast preview first and then mounts the full Market Statistics screen.
  return (
    <DeferredRouteModule

      // Save and look up the loaded MarketStatisticsScreen component under this fixed cache key.
      cacheKey={MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY}

      // Tell DeferredRouteModule how to dynamically import the real MarketStatisticsScreen code.
      load={loadMarketStatisticsScreenRoute}

      // Provide the temporary preview UI to show immediately if the real screen module is not loaded yet.
      fallback={(
        // Render the fast Market Statistics preview shell with live price updates and working Back navigation.
        <QuoteInfoLaunchShell

          // Enable live bid/ask tick updates while this preview shell is visible on screen.
          active

          // Configure the shell to look like the "Market Statistics" screen (shows BID/ASK and Session Statistics).
          destination="market-statistics"

          // Pass the resolved trading symbol (such as "EURUSD") so the shell displays the right instrument and prices.
          symbol={resolvedSymbol}

          // Tag name used by app performance monitoring to measure Back button response speed on this preview.
          backLatencyLabel="quoteInfo.route.marketStatistics.back"

          // Define what happens if the user taps the Back arrow before the heavy screen has finished loading.
          onBack={() => {
            if (Platform.OS === 'ios' || Platform.OS === 'android') {
              safeRouterBack(router, '/(tabs)/quotes');
              return;
            }
            // Immediately place the retained cover shell over the stack so going back looks smooth, and store its revision number.
            const coverRevision = beginQuoteInfoBackCover('market-statistics', resolvedSymbol);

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
  );
}
