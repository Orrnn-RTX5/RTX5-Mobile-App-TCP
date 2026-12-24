/**
 * ============================================================================
 * FILE: src/utils/otaSafetyGate.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * Central safety gate protecting live trading, authentication, sensitive forms,
 * and active touch gestures from OTA update prompts or native app reloads.
 *
 * Two distinct protection levels:
 *   1. `hasInFlightTradingOrAuthWork()` — HARD RELOAD BLOCKER.
 *      Returns `true` while any market order, pending order, SL/TP modify,
 *      position close, bulk close, reconciliation, or broker session login/switch
 *      is in flight. `otaUpdates.ts` MUST NEVER call `prepareForOtaReload()` or
 *      `Updates.reloadAsync()` while this returns `true`.
 *   2. `shouldDeferOtaPrompt()` — PROMPT DEFERRAL.
 *      Returns `true` whenever `hasInFlightTradingOrAuthWork()` is true OR the
 *      user is actively dragging/gesturing on the chart, scrolling on iOS,
 *      inside a sensitive trading/auth/form route, or has a trading/auth/biometric
 *      modal open. When clear, the OTA prompt reveals automatically after a short
 *      settle window.
 *
 * All downstream module reads are lazy (`require(...)` inside try/catch) so
 * isolated VM tests and minimal boot contexts never crash or create circular
 * imports.
 * ============================================================================
 */

// Routes where showing an interrupting OTA modal would disrupt order entry,
// position editing, login/registration, or support/deletion form input.
const SENSITIVE_OTA_ROUTE_PATTERNS: readonly RegExp[] = [
  /\/order(?:-ticket)?(?:\/|$)/i,
  /\/pending-(?:order|bulk)(?:\/|$)/i,
  /\/modify-position(?:\/|$)/i,
  /\/close-(?:position|by)(?:\/|$)/i,
  /\/bulk(?:\/|$)/i,
  /\/(?:contest-)?login(?:\/|$)/i,
  /\/register(?:-entry)?(?:\/|$)/i,
  /\/broker-detail(?:\/|$)/i,
  /\/brokers(?:\/|$)/i,
  /\/contact-developer(?:\/|$)/i,
  /\/account-deletion(?:\/|$)/i,
];

let activeRoutePathname: string | null = null;
let chartGestureActive = false;
let chartInlineInputActive = false;
let guestAuthModalActive = false;
let customTradeWorkDepth = 0;

const safetyListeners = new Set<() => void>();

export const notifyOtaSafetyGateChanged = (): void => {
  safetyListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Never let a listener exception break trading or gesture cleanup.
    }
  });
};

export const subscribeOtaSafetyGate = (listener: () => void): (() => void) => {
  safetyListeners.add(listener);
  let unsubBarrier: (() => void) | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const barrier = require('../state/positionsMutationBarrier') as {
      subscribeProtectedPositionsMutation?: (cb: () => void) => () => void;
    } | null;
    if (typeof barrier?.subscribeProtectedPositionsMutation === 'function') {
      unsubBarrier = barrier.subscribeProtectedPositionsMutation(listener);
    }
  } catch {
    // Ignore in isolated Node tests.
  }
  return () => {
    safetyListeners.delete(listener);
    unsubBarrier?.();
  };
};

export const setOtaActiveRoutePathname = (pathname: string | null): void => {
  const normalized = typeof pathname === 'string' && pathname.trim().length > 0 ? pathname.trim() : null;
  if (activeRoutePathname === normalized) return;
  activeRoutePathname = normalized;
  notifyOtaSafetyGateChanged();
};

export const getOtaActiveRoutePathname = (): string | null => activeRoutePathname;

export const setOtaChartGestureActive = (active: boolean): void => {
  const next = active === true;
  if (chartGestureActive === next) return;
  chartGestureActive = next;
  notifyOtaSafetyGateChanged();
};

export const isOtaChartGestureActive = (): boolean => chartGestureActive;

export const setOtaChartInlineInputActive = (active: boolean): void => {
  const next = active === true;
  if (chartInlineInputActive === next) return;
  chartInlineInputActive = next;
  notifyOtaSafetyGateChanged();
};

export const setOtaGuestAuthModalActive = (active: boolean): void => {
  const next = active === true;
  if (guestAuthModalActive === next) return;
  guestAuthModalActive = next;
  notifyOtaSafetyGateChanged();
};

/**
 * Optional scoped guard for any order-submit / pending-order / auth async flow
 * to mark in-flight critical work explicitly. Returns an idempotent release function.
 */
export const beginOtaCriticalWork = (): (() => void) => {
  customTradeWorkDepth += 1;
  notifyOtaSafetyGateChanged();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    customTradeWorkDepth = Math.max(0, customTradeWorkDepth - 1);
    notifyOtaSafetyGateChanged();
  };
};

export type OtaSafetyGateTestOverrides = Readonly<{
  inFlightTradingOrAuth?: boolean;
  deferPrompt?: boolean;
}> | null;

let testOverrides: OtaSafetyGateTestOverrides = null;

/** Test-only override hook for deterministic OTA safety gate unit tests. */
export const __setOtaSafetyGateOverridesForTests = (overrides: OtaSafetyGateTestOverrides): void => {
  testOverrides = overrides;
  notifyOtaSafetyGateChanged();
};

export const isSensitiveOtaRoute = (pathname: string | null): boolean => {
  if (!pathname) return false;
  return SENSITIVE_OTA_ROUTE_PATTERNS.some((pattern) => pattern.test(pathname));
};

const safeProbe = (probe: () => boolean): boolean => {
  try {
    return probe() === true;
  } catch {
    return false;
  }
};

/**
 * HARD RELOAD BLOCKER: Returns `true` if any trading mutation (open, modify,
 * close, bulk close, reconciliation, optimistic close shield) or broker auth
 * session transition is currently in flight.
 */
export const hasInFlightTradingOrAuthWork = (): boolean => {
  if (testOverrides && typeof testOverrides.inFlightTradingOrAuth === 'boolean') {
    return testOverrides.inFlightTradingOrAuth;
  }
  if (customTradeWorkDepth > 0) return true;

  // 1. Protected positions mutation barrier (modify / close / reconcile).
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../state/positionsMutationBarrier') as {
        hasProtectedPositionsMutation?: () => boolean;
      };
      return Boolean(mod?.hasProtectedPositionsMutation?.());
    })
  ) {
    return true;
  }

  // 2. Cross-screen single & bulk close locks.
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../features/trade/bulkClose') as {
        hasInFlightCloseTickets?: () => boolean;
      };
      return Boolean(mod?.hasInFlightCloseTickets?.());
    })
  ) {
    return true;
  }

  // 3. Optimistic close shield awaiting authoritative broker metrics.
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../state/liveAccountState') as {
        hasActiveOptimisticCloseShield?: () => boolean;
      };
      return Boolean(mod?.hasActiveOptimisticCloseShield?.());
    })
  ) {
    return true;
  }

  // 4. Pending market or pending-order submissions or active order burst.
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../api/orders/marketOrderInFlight') as {
        hasAnyInFlightOrderRequest?: () => boolean;
      };
      return Boolean(mod?.hasAnyInFlightOrderRequest?.());
    })
  ) {
    return true;
  }
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../state/positionsState') as {
        hasPendingMarketOrders?: () => boolean;
        isMarketOrderBurstActive?: () => boolean;
      };
      return Boolean(mod?.hasPendingMarketOrders?.() || mod?.isMarketOrderBurstActive?.());
    })
  ) {
    return true;
  }

  // 5. Active broker session transition (login / switch / refresh).
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../services/brokerSessionCoordinator') as {
        isBrokerSessionTransitionInFlight?: () => boolean;
      };
      return Boolean(mod?.isBrokerSessionTransitionInFlight?.());
    })
  ) {
    return true;
  }

  return false;
};

/**
 * PROMPT DEFERRAL GATE: Returns `true` when showing an OTA popup right now
 * would interrupt active trading, auth, sensitive form input, overlays, or
 * chart/scroll touch gestures.
 */
export const shouldDeferOtaPrompt = (): boolean => {
  if (testOverrides && typeof testOverrides.deferPrompt === 'boolean') {
    return testOverrides.deferPrompt;
  }
  if (hasInFlightTradingOrAuthWork()) return true;
  if (chartGestureActive || chartInlineInputActive || guestAuthModalActive) return true;
  if (isSensitiveOtaRoute(activeRoutePathname)) return true;

  // Active iOS scroll pause (user actively dragging/gliding a list or chart).
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('./iosScrollPauseState') as { isIosScrollPaused?: () => boolean };
      return Boolean(mod?.isIosScrollPaused?.());
    })
  ) {
    return true;
  }

  // Open Modify Position modal.
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../features/modify-position/modifyPositionModalController') as {
        isModifyPositionModalVisible?: () => boolean;
      };
      return Boolean(mod?.isModifyPositionModalVisible?.());
    })
  ) {
    return true;
  }

  // Open Trade Position Action host (close / modify / bulk sheet).
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../features/trade/tradePositionActionHostController') as {
        isTradePositionActionHostVisible?: () => boolean;
      };
      return Boolean(mod?.isTradePositionActionHostVisible?.());
    })
  ) {
    return true;
  }

  // Open Chart Trade Sheet portal.
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../ui/navigation/chartTradeSheetPortalController') as {
        getChartTradeSheetPortalSnapshot?: () => { visible?: boolean };
      };
      return Boolean(mod?.getChartTradeSheetPortalSnapshot?.()?.visible);
    })
  ) {
    return true;
  }

  // Biometric app lock screen active.
  if (
    safeProbe(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('../features/settings/BiometricLockGate') as {
        isBiometricAppLocked?: () => boolean;
      };
      return Boolean(mod?.isBiometricAppLocked?.());
    })
  ) {
    return true;
  }

  return false;
};
