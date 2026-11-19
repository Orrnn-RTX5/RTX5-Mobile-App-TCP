// ============================================================================
// FILE: filter.tsx (folder: app/history)
//
// WHAT THIS FILE DOES (in simple words):
// This file is the Expo Router page for the "/history/filter" route.
// Depending on the optional "?view=..." parameter in the route address, it
// decides which of two History screens to show on screen:
//   1. If "view" equals "net-pnl" ("/history/filter?view=net-pnl"), it opens
//      HistoryNetProfitLossScreen (the Closed Trade Net Profit/Loss breakdown).
//   2. Otherwise (for example plain "/history/filter"), it opens
//      HistoryFilterScreen (where the user picks Today, Last week, Custom
//      dates, and so on).
//
// Both screens already draw their own custom top bar, so in both cases we tell
// the navigation Stack to hide its built-in header ("headerShown: false").
// ============================================================================

// Bring in Stack (to configure the navigation bar for this route) and
// useLocalSearchParams (to read URL query parameters like "?view=net-pnl").
import { Stack, useLocalSearchParams } from 'expo-router';

// Bring in the History Filter screen where the user chooses a date range.
import { HistoryFilterScreen } from '../../src/features/history/HistoryFilterScreen';

// Bring in the Net Profit/Loss screen that breaks down closed-trade P/L.
import { HistoryNetProfitLossScreen } from '../../src/features/history/HistoryNetProfitLossScreen';

// Default component rendered by Expo Router when the user opens "/history/filter".
export default function HistoryFilterRoute() {
  // Read the route's query parameters; "view" is optional text (such as "net-pnl").
  const params = useLocalSearchParams<{ view?: string }>();

  // Check if the caller asked to open the Net Profit/Loss breakdown view.
  if (params.view === 'net-pnl') {
    // Return the Net Profit/Loss screen with the built-in stack header turned off.
    return (
      // React Fragment (<>...</>) groups the two elements without adding an extra View box.
      <>
        {/* Turn off Expo Router's default top header because the screen draws its own header. */}
        <Stack.Screen options={{ headerShown: false }} />

        {/* Show the Closed Trade Net Profit/Loss screen. */}
        <HistoryNetProfitLossScreen />
      </>
    );
  }

  // Default path: when "view" is not "net-pnl", return the date-filter screen instead.
  return (
    // React Fragment (<>...</>) groups the header setting and the screen together cleanly.
    <>
      {/* Turn off Expo Router's default top header because HistoryFilterScreen has its own top bar. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* Show the History Filter screen where the user selects preset or custom dates. */}
      <HistoryFilterScreen />
    </>
  );
}
