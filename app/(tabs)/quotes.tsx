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

import { memo } from 'react';
import { QuotesScreen } from '../../src/features/quotes/QuotesScreen';

const MemoQuotesScreen = memo(QuotesScreen);

// Export the default route component required by Expo Router for the `/quotes` tab.
export default function QuotesRoute() {
  // Render the memoized QuotesScreen component inside the Quotes tab slot.
  return <MemoQuotesScreen />;
}
