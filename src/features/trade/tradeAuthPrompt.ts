// =============================================================================
// FILE: src/features/trade/tradeAuthPrompt.ts
//
// WHAT THIS FILE DOES (in simple words):
// Convenience UI gate called by Trade, Quotes, and Chart screens right before a
// user performs an account-scoped action (opening an order ticket, placing a
// trade, closing/modifying a position, etc.).
//
// HOW IT WORKS:
// - `hasTradingSession()` checks both `useUserPreferences` and the active broker
//   session (including whether the access token has expired with no refresh
//   token).
// - `requireTradingSession(intent)` returns `false` if the user is already
//   authenticated (go ahead!), or opens the login/demo auth flow modal with the
//   user's intent and returns `true` (blocked until signed in).
// =============================================================================

import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { useUserPreferences } from '../../state/userPreferences';
import { openAuthFlow } from './authFlowState';
import { shouldRequestTradingAuth, type TradeAuthIntent } from './tradeAuthGate';

// Returns true only when the user has a valid, matching, non-expired (or refreshable) trading session.
export function hasTradingSession(): boolean {
  const preferences = useUserPreferences.getState();
  const active = captureActiveBrokerSession();
  const expired = active?.credentials.expiresAt && Date.parse(active.credentials.expiresAt) <= Date.now();
  const invalid = shouldRequestTradingAuth({
    selectedBrokerId: preferences.brokerId, isLoggedIn: preferences.isLoggedIn,
    accountId: preferences.accountDetails?.id, accessToken: preferences.accountDetails?.credentials?.accessToken,
    activeBrokerId: active?.session.brokerId, activeAccountLogin: active?.session.accountLogin,
    activeAccessToken: active?.credentials.accessToken,
  }) || Boolean(expired && !active?.credentials.refreshToken);

  return !invalid;
}

// Opens the auth flow and returns true (blocking the caller) if no valid trading session exists.
/** Shared UI boundary; the transport independently enforces the same session requirement. */
export function requireTradingSession(intent: TradeAuthIntent): boolean {
  if (hasTradingSession()) return false;
  const preferences = useUserPreferences.getState();
  openAuthFlow({ ...intent, volume: intent.volume ?? preferences.tradeVolume });

  return true;
}

/** Compatibility name: this shared popup and session check apply to all brokers. */
export const requestOrrnnDemoTradeAuth = requireTradingSession;

