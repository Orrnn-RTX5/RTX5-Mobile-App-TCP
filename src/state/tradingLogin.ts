// ============================================================================
// FILE: src/state/tradingLogin.ts
// WHAT THIS FILE DOES:
//   Provides the single source of truth for resolving the currently active
//   numeric MT5 account login ID (`resolveTradingLogin`, `useResolvedTradingLogin`,
//   and `resolveTradingLoginString`) by checking, in priority order:
//     1. The authenticated active broker session (`captureActiveBrokerSession`)
//     2. The live WebSocket account store (`useLiveAccountState`)
//     3. Persisted user preferences (`useUserPreferences`)
//
// WHAT THIS DOES IN THE UI:
//   - `useResolvedTradingLogin()` is a reactive hook used by UI components and
//     account-scoped data hooks so screens immediately re-render and switch query
//     keys when the user logs into or switches between MT5 trading accounts.
// ============================================================================

import { useSyncExternalStore } from 'react';
import { captureActiveBrokerSession, subscribeActiveBrokerSession } from './activeBrokerSession';
import { useLiveAccountState } from './liveAccountState';
import { useUserPreferences } from './userPreferences';

const readActiveSessionAccountLogin = (): string =>
  captureActiveBrokerSession()?.session.accountLogin ?? '';

// Coerces an unknown login value (number or numeric string) into a positive finite number, or `undefined`.
const toPositiveLogin = (value: unknown): number | undefined => {
  // Convert non-number inputs by trimming their string representation first.
  const numeric = typeof value === 'number' ? value : Number(String(value ?? '').trim());

  // Accept only finite numbers strictly greater than zero.
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }

  return undefined;
};

/**
 * Central resolution utility for determining the active trading account login.
 * Prefer the authenticated broker session (source of truth for positions/cache
 * scope), then live WS metrics, then persisted preferences.
 *
 * @returns The active numeric MT5 login ID, or undefined if no account is authenticated.
 */
export function resolveTradingLogin(): number | undefined {
  // 1. Active broker session — must match positionsState cache-scope checks.
  const sessionLogin = toPositiveLogin(captureActiveBrokerSession()?.session.accountLogin);
  if (sessionLogin !== undefined) {
    return sessionLogin;
  }

  // 2. Live WebSocket metrics (may lag during account switch).
  const liveLogin = toPositiveLogin(useLiveAccountState.getState().login);
  if (liveLogin !== undefined) {
    return liveLogin;
  }

  // 3. Persisted preferences (boot / pre-session hydrate).
  return toPositiveLogin(useUserPreferences.getState().accountDetails?.id);
}

/**
 * Reactive hook variant of resolveTradingLogin().
 * Use inside components that need to update immediately when the active
 * account login changes, such as query hooks keyed by account login.
 */
// UI: React hook that re-renders subscribed screens/hooks whenever the active MT5 login changes.
export function useResolvedTradingLogin(): number | undefined {
  // Subscribe to active broker session transitions so eagerly-mounted iOS tabs
  // (e.g. History) immediately update their login key on session restore or account switch.
  const activeSessionLogin = useSyncExternalStore(
    subscribeActiveBrokerSession,
    readActiveSessionAccountLogin,
    readActiveSessionAccountLogin,
  );

  // Subscribe to the live WebSocket account login in Zustand.
  const liveLogin = useLiveAccountState((state) => state.login);

  // Subscribe to the persisted account ID in user preferences.
  const persistedLogin = useUserPreferences((state) => state.accountDetails?.id);

  const sessionLogin = toPositiveLogin(activeSessionLogin);
  if (sessionLogin !== undefined) {
    return sessionLogin;
  }

  // Fall back to the live WebSocket login if no active broker session login is present.
  const resolvedLive = toPositiveLogin(liveLogin);
  if (resolvedLive !== undefined) {
    return resolvedLive;
  }

  // Fall back to the persisted user preferences account ID during cold boot before live connection.
  return toPositiveLogin(persistedLogin);
}

/**
 * String-based wrapper for resolveTradingLogin, heavily used in TanStack Query keys 
 * and API requests where string interpolation is required.
 * 
 * @returns The active login as a string, or undefined.
 */
export function resolveTradingLoginString(): string | undefined {
  // Resolve the numeric login and convert to a string if defined.
  const login = resolveTradingLogin();
  return login !== undefined ? String(login) : undefined;
}
