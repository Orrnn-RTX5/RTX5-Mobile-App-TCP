// =============================================================================
// FILE: app/(tabs)/quotes.tsx
//
// What this file does (in simple words):
// This file is the Expo Router entry point for the "Quotes" bottom tab
// (the URL path `/quotes`), which is also the first tab shown when the app opens.
//
// Why it is so small:
// Route files inside `app/` act as lightweight bridges for Expo Router, while
// the actual live market watchlist, bid/ask prices, spreads, and symbol actions
// are implemented inside `src/features/quotes/QuotesScreen`.
// =============================================================================

// Import the main QuotesScreen component that renders the live market watchlist and bid/ask prices.
import { QuotesScreen } from '../../src/features/quotes/QuotesScreen';

// Export the default route component required by Expo Router for the `/quotes` tab.
export default function QuotesRoute() {
  // Render the main QuotesScreen component inside the Quotes tab slot.
  return <QuotesScreen />;
}
