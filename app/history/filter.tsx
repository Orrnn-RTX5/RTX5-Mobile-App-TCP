// ============================================================================
// FILE: filter.tsx (folder: app/history)
//
// WHAT THIS FILE DOES (in simple words):
// This file is the Expo Router page for the "/history/filter" route.
// It shows HistoryFilterScreen, where the user picks the period of the History
// screen (Today, Last week, Custom dates, and so on).
//
// The screen already draws its own custom top bar, so we tell the navigation
// Stack to hide its built-in header ("headerShown: false").
//
// Note: this route used to open a second screen as well (the Closed Trade Net
// Profit/Loss breakdown, with "?view=net-pnl"). That screen was removed, so
// the route now always shows the date filter.
// ============================================================================

// Bring in Stack (to configure the navigation bar for this route).
import { Stack } from 'expo-router';

// Bring in the History Filter screen where the user chooses a date range.
import { HistoryFilterScreen } from '../../src/features/history/HistoryFilterScreen';

// Default component rendered by Expo Router when the user opens "/history/filter".
export default function HistoryFilterRoute() {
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
