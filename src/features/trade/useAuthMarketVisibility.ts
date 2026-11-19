// =============================================================================
// FILE: src/features/trade/useAuthMarketVisibility.ts
//
// WHAT THIS FILE DOES (in simple words):
// Tells background tabs (like Quotes and Chart) whether they are allowed to
// keep streaming live market quotes right now. When the native login/demo auth
// modal is open on top of the app (`screen` is anything other than `guest` or
// `ready`), this returns `false` so hidden tabs pause unnecessary market data
// demand until the auth modal closes.
//
// WORDS USED:
// - Retained tabs: Bottom-tab screens that stay mounted in memory while another
//   modal covers them.
// - `useSyncExternalStore`: React hook that subscribes cleanly to a plain
//   external store (`authFlowState`) and only re-renders when the returned
//   boolean actually flips between `true` and `false`.
// =============================================================================

import { useSyncExternalStore } from 'react';
import { getAuthFlowState, subscribeAuthFlow } from './authFlowState';

/** Native authentication covers retained tabs without changing navigation focus. */
export function getAuthMarketDemandAllowed(): boolean {
  const { screen } = getAuthFlowState();
  return screen === 'guest' || screen === 'ready';
}

export function useAuthMarketDemandAllowed(): boolean {
  // The boolean snapshot avoids reconciling retained tabs on every form/attempt update.
  return useSyncExternalStore(
    subscribeAuthFlow,
    getAuthMarketDemandAllowed,
    getAuthMarketDemandAllowed,
  );
}
