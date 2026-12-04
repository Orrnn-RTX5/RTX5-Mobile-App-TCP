// ============================================================================
// FILE: useInvestorReadOnlySession.ts
//
// WHAT THIS FILE DOES (in simple words):
// Some accounts log in with an "investor" (read-only) password. Those users
// are allowed to WATCH prices, charts, and open trades, but they are NOT
// allowed to place, edit, or close any trades.
//
// This file provides two main helpers for trading screens:
// 1. `useInvestorReadOnlySession()` - a React hook returning `true` when the
//    logged-in account is read-only, so screens can hide or disable trade
//    buttons right away.
// 2. `blockInvestorTradeAction()` - a guard function called when a user taps a
//    trade action; if the account is read-only, it pops up an alert explaining
//    why trading is blocked and returns `true` so the caller stops.
//
// NOTE: This is for friendly UI feedback. Even if the UI did nothing, the
// server still rejects read-only trade attempts with `403 INVESTOR_READ_ONLY`.
// ============================================================================

/**
 * Investor (read-only) session hook.
 *
 * The active session stores `investor` from login `login_type:"investor"` or
 * refresh `investor:true`. Trade entry points use this hook to hide or disable
 * new orders, closes, bulk closes and SL/TP changes. It is UX only: the server
 * still answers `403 INVESTOR_READ_ONLY`, which tradingErrors maps.
 */
// React hook for subscribing a component to state stored outside React.
import { useSyncExternalStore } from 'react';

// Listener helper that notifies subscribers whenever the active broker login session changes.
import { subscribeActiveBrokerSession } from '../state/activeBrokerSession';

// Pub/sub trigger for the centered One-Click-style "Login with User Password" popup.
import { requestInvestorPasswordPrompt } from '../state/investorPasswordPrompt';

// Bring in the read-only alert title, alert message, and check function from the session state module.
import { Alert } from 'react-native';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../features/bar-replay/liveOrderGuard';
import {
  // Body text explaining that an investor password cannot place trades.
  INVESTOR_READ_ONLY_MESSAGE,

  // Heading text ("Read-Only Account") shown at the top of the alert popup.
  INVESTOR_READ_ONLY_TITLE,

  // Pure function that checks whether the current active broker session is read-only.
  isActiveSessionInvestorReadOnly,
} from '../state/investorReadOnlySession';

// Re-export those three items so screens can import everything about read-only mode from this one file.
export {
  INVESTOR_READ_ONLY_MESSAGE,
  INVESTOR_READ_ONLY_TITLE,
  isActiveSessionInvestorReadOnly,
};

// Adapter function for `useSyncExternalStore`: calls `onStoreChange` whenever the active broker session updates.
const subscribe = (onStoreChange: () => void) =>
  // Subscribe to active broker session changes and return its unsubscribe cleanup function.
  subscribeActiveBrokerSession(() => onStoreChange());

// React hook: returns `true` if the active account is logged in as read-only (investor), or `false` otherwise.
export function useInvestorReadOnlySession(): boolean {
  // Keep the component in sync with the active broker session store.
  return useSyncExternalStore(
    // 1st argument: how React listens for changes to the active session.
    subscribe,

    // 2nd argument: how React reads the current `true`/`false` read-only status on the client.
    isActiveSessionInvestorReadOnly,

    // 3rd argument: safe default (`false`) used if rendered on a server with no active session.
    () => false,
  );
}

/**
 * Imperative guard for trade handlers. Returns true (and explains why) when
 * the active session is read-only; the caller must then stop.
 */
// Helper called inside button press handlers right before sending any trade action.
export const blockInvestorTradeAction = (
  // Optional translation parameter retained for backward compatibility across call sites.
  _translate: (text: string) => string = (text) => text,
): boolean => {
  // Block every live trading screen action cleanly when Bar Replay is active.
  if (isLiveTradingBlockedByReplay()) {
    Alert.alert('Bar Replay Active', REPLAY_TRADING_DISABLED_TOOLTIP);
    return true;
  }

  // If this is a normal trading account (not read-only), return `false` so the trade can go ahead.
  if (!isActiveSessionInvestorReadOnly()) return false;

  // Account IS read-only: open the styled "User Password Required" popup (like the One-Click disclaimer).
  requestInvestorPasswordPrompt();

  // Return `true` to tell the caller "this action was blocked — stop right here".
  return true;
};
