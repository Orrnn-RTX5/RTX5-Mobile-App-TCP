/**
 * ============================================================================
 * FILE: src/utils/startupWorkGate.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides a shared reactive gate (`isStartupBackgroundWorkAllowed`
 * and `subscribeStartupBackgroundWork`) that tells background warmup queues
 * (`actionRouteWarmup`, `RetainedRoutePrewarm`, `AnonymousChartHistoryStartupPrefetch`)
 * whether background prewarming is currently allowed to run.
 *
 * Background prewarming is allowed ONLY when:
 *   1. The app is in the foreground (`AppState` is `'active'` or `null`).
 *   2. The user is not currently on an authentication flow screen (`'guest'` or `'ready'`).
 *   3. A verified broker context exists (`getPublicBrokerContext() !== null`).
 *
 * UI NOTE:
 * Indirectly protects UI responsiveness on Login / Register screens by pausing
 * background module and route prewarming while authentication is active.
 * ============================================================================
 */

// Import AppState, Platform, and AppStateStatus from React Native to observe foreground/background transitions.
import { AppState, Platform, type AppStateStatus } from 'react-native';

// Import auth flow state getter and subscriber to pause background work during login/registration.
import { getAuthFlowState, subscribeAuthFlow } from '../features/trade/authFlowState';

// Import public broker context getter and subscriber to check if a verified broker is active.
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../state/publicBrokerContext';

// Import pure predicate that combines AppState, auth screen, and verified broker status.
import { allowsStartupBackgroundWork } from './startupWorkQueue';

// Short settle cooldown after a genuine background -> active resume so speculative
// prewarms never pile onto the main thread during foreground session recovery & layout.
const FOREGROUND_RESUME_SETTLE_COOLDOWN_MS = 900;

// Set of registered subscriber callbacks listening for changes in `isStartupBackgroundWorkAllowed()`.
const listeners = new Set<() => void>();

// Cached AppState updated by the shared native listener while at least one subscriber is active.
let observedAppState: AppStateStatus | null = AppState.currentState;

// Teardown closure that removes the shared AppState, auth flow, and broker context subscriptions.
let disconnect: (() => void) | null = null;

// Last computed boolean value of `isStartupBackgroundWorkAllowed()` so subscribers only fire on edge changes.
let lastAllowed = false;

// Tracks whether the app genuinely entered OS background and is currently inside the post-resume settle cooldown.
let wasBackgrounded = false;
let resumeSettlePending = false;
let resumeSettleTimer: ReturnType<typeof setTimeout> | null = null;

const clearResumeSettleTimer = () => {
  if (resumeSettleTimer !== null) {
    clearTimeout(resumeSettleTimer);
    resumeSettleTimer = null;
  }
};

// Returns `true` if background startup prewarming is currently allowed to run.
export const isStartupBackgroundWorkAllowed = (): boolean =>
  !resumeSettlePending &&
  allowsStartupBackgroundWork(
    listeners.size > 0 ? observedAppState : AppState.currentState,
    getAuthFlowState().screen,
    getPublicBrokerContext() !== null,
  );

/** All prewarm consumers share one lifecycle/auth/context listener set. */
export function subscribeStartupBackgroundWork(listener: () => void): () => void {
  // Lazily attach the shared native/store subscriptions when the first listener subscribes.
  if (listeners.size === 0) {
    observedAppState = AppState.currentState;
    wasBackgrounded = observedAppState === 'background';
    resumeSettlePending = false;
    clearResumeSettleTimer();
    lastAllowed = isStartupBackgroundWorkAllowed();
    const notify = () => {
      const allowed = isStartupBackgroundWorkAllowed();
      if (allowed === lastAllowed) return;
      lastAllowed = allowed;
      listeners.forEach(callback => callback());
    };

    const appSubscription = AppState.addEventListener('change', state => {
      if (Platform.OS === 'ios' && state === 'inactive') return;
      observedAppState = state;

      if (state === 'background') {
        wasBackgrounded = true;
        resumeSettlePending = false;
        clearResumeSettleTimer();
        notify();
        return;
      }

      if (state === 'active') {
        if (wasBackgrounded) {
          wasBackgrounded = false;
          resumeSettlePending = true;
          clearResumeSettleTimer();
          resumeSettleTimer = setTimeout(() => {
            resumeSettleTimer = null;
            resumeSettlePending = false;
            notify();
          }, FOREGROUND_RESUME_SETTLE_COOLDOWN_MS);
          (resumeSettleTimer as { unref?: () => void }).unref?.();
          notify();
          return;
        }
        notify();
        return;
      }

      resumeSettlePending = false;
      clearResumeSettleTimer();
      notify();
    });

    const unsubscribeAuth = subscribeAuthFlow(notify);
    const unsubscribeContext = subscribePublicBrokerContext(notify);
    disconnect = () => {
      clearResumeSettleTimer();
      resumeSettlePending = false;
      wasBackgrounded = false;
      appSubscription.remove();
      unsubscribeAuth();
      unsubscribeContext();
    };
  }

  listeners.add(listener);

  // Return an unsubscribe function that tears down the shared subscriptions when the last listener leaves.
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      disconnect?.();
      disconnect = null;
    }
  };
}
