// ============================================================================
// FILE: useTradeFacingData.ts
//
// WHAT THIS FILE DOES (in simple words):
// Makes sure a trading screen has live broker updates and fresh initial account
// data as soon as BOTH conditions are true:
//   1. the screen wants data right now (`active` is `true`), AND
//   2. the user is logged in (`isLoggedIn` is `true`).
//
// When both are true, it:
//   - opens (or keeps alive) the live WebSocket connection to the broker, and
//   - runs `bootstrapApp()` to load the user's account, positions, orders,
//     instruments, and market status into the app's cache.
// ============================================================================

// Bring in `useEffect` so connection and bootstrap side-effects run after render when inputs change.
import { useEffect } from 'react';

// The live WebSocket service that streams real-time account, order, and position updates from the broker.
import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService';

// The initial-load service that fetches account summary, open trades, orders, symbols, and market status.
import { bootstrapApp } from '../services/bootstrapApp';

// Global user preferences store, used here to check whether an account is currently logged in.
import { useUserPreferences } from '../state/userPreferences';

// Custom hook called by trading screens; `active` defaults to `true` if the caller does not pass a flag.
export function useTradeFacingData(active = true) {
  // Read only `isLoggedIn` from user preferences so this hook re-runs when the user logs in or logs out.
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);

  // Run whenever `active` or `isLoggedIn` changes.
  useEffect(() => {
    // Do nothing if this screen is currently inactive OR if nobody is logged in.
    if (!active || !isLoggedIn) {
      // Exit early without opening sockets or calling the server.
      return;
    }

    // Start (or ensure) the live broker WebSocket connection so real-time trade/account events arrive.
    brokerRealtimeService.connect();

    // Kick off the initial data fetch in the background (`void` marks the promise as intentionally not awaited).
    void bootstrapApp().catch((error) => {
      // If the bootstrap fetch fails, log a clear error message instead of crashing with an unhandled rejection.
      console.error('[TradeFacingData] Bootstrap failed', error);
    });

  // Re-check whenever `active` or `isLoggedIn` flips between `true` and `false`.
  }, [active, isLoggedIn]);
}
