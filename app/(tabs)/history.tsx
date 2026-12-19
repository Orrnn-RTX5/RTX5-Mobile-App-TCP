// =============================================================================
// FILE: app/(tabs)/history.tsx
//
// What this file does (in simple words):
// This file is the Expo Router entry point for the "History" bottom tab
// (the URL path `/history`), where users view their closed deals, orders, and
// account history summary.
//
// Why `memo` is used here:
// The bottom tab navigator stays mounted at all times and occasionally re-renders
// when routes change or tab bar options update. Wrapping `HistoryScreen` in
// `React.memo` creates a render barrier so parent navigator updates do not force
// the History screen to re-render unnecessarily.
// =============================================================================

// Import `memo` from React to prevent unnecessary re-renders coming from the parent tab navigator.
import { memo } from 'react';

// Import the main HistoryScreen component (lazily evaluated on first render) that displays closed trades, orders, and profit/loss history.
import { HistoryScreen } from '../../src/features/history';
import { LazyTabGate } from '../../src/ui/components/RetainedRoutePrewarm';

// Memo barrier: navigator re-renders (route pushes, tab-bar option churn) must
// not cascade into the screen body — HistoryScreen takes no props, so it only
// re-renders when its own internal state or store subscriptions change.
const MemoHistoryScreen = memo(HistoryScreen);

// Export the default route component required by Expo Router for the `/history` tab.
export default function HistoryRoute() {
  // Defer mounting History until first focus and evict after 60s idle blur on memory-conserving devices.
  return (
    <LazyTabGate tabName="history" evictAfterBlurMs={60_000}>
      <MemoHistoryScreen />
    </LazyTabGate>
  );
}
