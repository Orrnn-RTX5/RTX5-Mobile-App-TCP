// =============================================================================
// FILE: app/(tabs)/trade.tsx
//
// What this file does (in simple words):
// This file is the Expo Router entry point for the "Trade" bottom tab
// (the URL path `/trade`), where users monitor their live account balance,
// equity, margin, open positions, and pending orders.
//
// Why `memo` is used here:
// Wrapping `TradeScreen` in `React.memo` creates a performance boundary so
// re-renders in the parent bottom-tab navigator do not cause the Trade screen
// to re-render unless its own live trading data or state changes.
// =============================================================================

// Import `memo` from React to isolate the Trade screen from unnecessary parent navigator re-renders.
import { memo } from 'react';

// Import the main TradeScreen component that displays live account metrics, open positions, and pending orders.
import { TradeScreen } from '../../src/features/trade/TradeScreen';
import { LazyTabGate } from '../../src/ui/components/RetainedRoutePrewarm';

// Memo barrier: navigator re-renders (route pushes, tab-bar option churn) must
// not cascade into the screen body — TradeScreen takes no props, so it only
// re-renders when its own internal state or live trading subscriptions change.
const MemoTradeScreen = memo(TradeScreen);

// Export the default route component required by Expo Router for the `/trade` tab.
export default function TradeRoute() {
  // Defer mounting the Trade subtree until first focus and allow memory-warning eviction when hidden.
  return (
    <LazyTabGate tabName="trade">
      <MemoTradeScreen />
    </LazyTabGate>
  );
}
