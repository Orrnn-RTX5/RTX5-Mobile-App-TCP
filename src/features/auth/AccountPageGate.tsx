// =============================================================================
// FILE: src/features/auth/AccountPageGate.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Wraps account-dependent tabs (Trade and History) and watches whether the user
// is currently signed into a trading account or browsing as a guest. Whenever
// the user signs in or logs out, this wrapper changes the React `key` on its
// children so React cleanly resets all old screen state and rebuilds the page
// fresh — without kicking the user over to a separate Login screen.
//
// WORDS USED:
// - useSyncExternalStore: A React hook that safely subscribes a component to
//   state stored outside React (here, user preferences and the active broker
//   session) so it re-renders whenever that external state changes.
// - Retained screen tree: A tab screen that stays mounted in memory when you
//   switch tabs so it feels fast when you come back.
// =============================================================================

import React, { useSyncExternalStore, type PropsWithChildren } from 'react';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { useUserPreferences } from '../../state/userPreferences';
import { hasTradingSession } from '../trade/tradeAuthPrompt';

// Subscribes one listener to both user preferences and the active broker
// session so login/logout transitions always trigger an immediate re-check.
function subscribeAccountSession(listener: () => void) {
  const unsubscribePreferences = useUserPreferences.subscribe(listener);
  const unsubscribeSession = subscribeActiveBrokerSession(listener);
  return () => { unsubscribePreferences(); unsubscribeSession(); };
}

/** Reset retained account screen trees when authentication state changes without redirecting to Login. */
export function AccountPageGate({ children }: PropsWithChildren<{ page: 'Trade' | 'History' }>) {
  // Swapping the fragment key between "authenticated" and "guest" forces React
  // to unmount stale account state and mount a clean screen tree.
  const authenticated = useSyncExternalStore(subscribeAccountSession, hasTradingSession, hasTradingSession);
  return <React.Fragment key={authenticated ? 'authenticated' : 'guest'}>{children}</React.Fragment>;
}
