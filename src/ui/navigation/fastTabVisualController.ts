// ============================================================================
// FILE: src/ui/navigation/fastTabVisualController.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Coordinates the two-step "instant tab switch" architecture across the
//   bottom tab bar, sidebar drawer, and `FastTabNavigator`:
//     1. Step 1 — Instant Native Visual Flip (`show` / `showFastTabVisual`):
//        On the very same touch-down event when the user taps a tab, this
//        controller synchronously invokes all registered `visualAppliers`
//        (which flip the visible tab screen in `FastTabNavigator` via
//        `setNativeProps`) and `sidebarChromeAppliers` (which flip the active
//        blue/dimmed icon & label opacity in `app/(tabs)/_layout.tsx` via
//        `setNativeProps`), without waiting for a React render.
//     2. Step 2 — Post-Paint Route Commit (`scheduleFastTabNavigation` &
//        `setActualRouteName`):
//        Waits for the newly revealed tab screen to paint its visual frame,
//        then runs the React Navigation commit for the latest `revision`
//        (cancelling any older superseded rapid taps) and clears the temporary
//        optimistic state once `setActualRouteName` confirms the real route.
//     3. Foreground Resume Recovery (`reapply`):
//        When the app returns from the background, calls all scene and icon
//        appliers with `force = true` so native `pointerEvents` and `opacity`
//        are restored even if the OS reset native view props on reattachment.
// ============================================================================

/**
 * Coordinates the two parts of a fast menu-bar change:
 * show the tapped screen now, then let the real navigation route catch up.
 */
// React hook used by `useFastTabVisualSnapshot` to subscribe to the controller store.
import { useSyncExternalStore } from 'react';

// Utility that schedules a callback right after the next visual frame has painted (with a fallback timeout).
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';

// Lifecycle listener registrar that notifies us when the app suspends to background or resumes to foreground.
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

// Ordered tuple of the 5 primary bottom-tab route names in the app.
export const FAST_TAB_ROUTE_NAMES = ['quotes', 'chart', 'trade', 'history', 'settings'] as const;

// Union type of valid fast-tab route names (`'quotes' | 'chart' | 'trade' | 'history' | 'settings'`).
export type FastTabRouteName = (typeof FAST_TAB_ROUTE_NAMES)[number];

// Immutable snapshot describing the currently pending optimistic tab route (`routeName`) and its monotonic `revision`.
type FastTabVisualSnapshot = Readonly<{
  routeName: FastTabRouteName | null;
  revision: number;
}>;

// Callback signature registered by `FastTabNavigator` (for scene layers) and `FastTabVisualItem` (for tab-bar icons/labels).
export type FastTabVisualApplier = (routeName: FastTabRouteName, force?: boolean) => void;

// Public interface of the fast-tab visual controller singleton.
type FastTabVisualController = {
  // Schema version number used to validate reuse across hot-module reloads.
  version: number;

  // Returns the current frozen `{ routeName, revision }` snapshot.
  getSnapshot: () => FastTabVisualSnapshot;

  // Subscribes a React listener to snapshot changes and returns an unsubscribe function.
  subscribe: (listener: () => void) => () => void;

  // Records the real route committed by React Navigation and reconciles any pending optimistic tab selection.
  setActualRouteName: (routeName: FastTabRouteName) => void;

  // Immediately applies `routeName` to all native scene and tab-bar appliers and returns the new `revision` number.
  show: (routeName: FastTabRouteName, notifySubscribers?: boolean) => number;

  // Reverts a pending optimistic visual switch back to `actualRouteName` (optionally gated by `revision`).
  clear: (revision?: number) => void;

  // Clears the pending optimistic state and fallback timer once `revision` has been confirmed.
  confirm: (revision: number) => void;

  // Forcibly re-runs all scene and tab-bar appliers (`force = true`) after the app resumes from background.
  reapply: () => void;

  // Registers a native scene layer applier (from `FastTabView`) and immediately syncs it to the current route.
  registerVisualApplier: (applier: FastTabVisualApplier) => () => void;

  // Registers a native tab-bar icon/label opacity applier (from `FastTabVisualItem`) and immediately syncs it.
  registerSidebarChromeApplier: (applier: FastTabVisualApplier) => () => void;

  // Previews active tab-bar chrome highlight during an iOS Liquid Glass scrub without switching the underlying scene.
  previewChrome: (routeName: FastTabRouteName) => void;

  // Restores tab-bar chrome highlight back to the committed active tab after a cancelled scrub.
  clearChromePreview: () => void;

  // Returns true when at least one `FastTabView` scene applier is registered (false under iOS 26 `NativeTabs`).
  hasVisualAppliers: () => boolean;
};

// Version tag incremented whenever the `FastTabVisualController` shape changes across hot reloads.
const FAST_TAB_VISUAL_CONTROLLER_VERSION = 10;

// Type extension on `globalThis` used to persist the singleton controller across Metro fast refreshes.
type FastTabVisualGlobal = typeof globalThis & {
  __rtx5FastTabVisualController?: FastTabVisualController;
};

// Type guard that checks whether an arbitrary string is one of the 5 `FAST_TAB_ROUTE_NAMES`.
const isFastTabRouteName = (value: string): value is FastTabRouteName =>
  (FAST_TAB_ROUTE_NAMES as readonly string[]).includes(value);

// Normalizes a URL path or route string (e.g. `'/(tabs)/chart?symbol=EURUSD'` -> `'chart'`) into a `FastTabRouteName`, or `null`.
export function resolveFastTabRouteName(pathOrName: string): FastTabRouteName | null {
  const normalized = pathOrName

    // Strip any query string (`?...`).
    .replace(/\?.*$/, '')

    // Strip any URL hash (`#...`).
    .replace(/#.*$/, '')

    // Strip Expo Router route group segments like `/(tabs)`.
    .replace(/\/\([^)]*\)/g, '')

    // Trim leading and trailing slashes.
    .replace(/^\/+|\/+$/g, '');

  // Extract the first path segment and check if it is a valid fast-tab route name.
  const firstSegment = normalized.split('/')[0] ?? '';
  return isFastTabRouteName(firstSegment) ? firstSegment : null;
}

// Creates a new isolated `FastTabVisualController` instance.
export function createFastTabVisualController(): FastTabVisualController {
  // Set of subscribed React `useSyncExternalStore` listeners.
  const listeners = new Set<() => void>();

  // The last route name officially committed by React Navigation.
  let actualRouteName: FastTabRouteName | null = null;

  // Current optimistic visual snapshot (`routeName: null` means no optimistic tap is pending).
  let snapshot: FastTabVisualSnapshot = Object.freeze({ routeName: null, revision: 0 });

  // 5-second safety timer that reverts an unconfirmed optimistic visual switch back to `actualRouteName`.
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  // Registered native scene appliers (updates `SceneLayer` visibility and `pointerEvents` in `FastTabNavigator`).
  const visualAppliers = new Set<FastTabVisualApplier>();

  // Registered native tab-bar icon/label appliers (updates active/inactive layer opacity in `FastTabVisualItem`).
  const sidebarChromeAppliers = new Set<FastTabVisualApplier>();

  // Transient tab-bar chrome preview route used while scrubbing the iOS Liquid Glass pill (never switches scenes).
  let chromePreviewRoute: FastTabRouteName | null = null;

  // Updates `snapshot` and optionally notifies subscribed React components.
  const publish = (
    routeName: FastTabRouteName | null,
    revision: number,
    notifySubscribers = true,
  ) => {
    snapshot = Object.freeze({ routeName, revision });
    if (notifySubscribers) {
      listeners.forEach((listener) => listener());
    }
  };

  // Synchronously invokes all registered scene layer appliers to show `routeName` in the UI.
  const applyVisualRoute = (routeName: FastTabRouteName) => {
    visualAppliers.forEach((applier) => applier(routeName));
  };

  // Synchronously invokes all registered tab-bar chrome appliers to highlight `routeName`'s icon and label in the UI.
  const applySidebarChromeRoute = (routeName: FastTabRouteName) => {
    sidebarChromeAppliers.forEach((applier) => applier(routeName));
  };

  // Re-applies the last committed `actualRouteName` to both the scene layers and tab-bar icons/labels.
  const restoreActualRoute = () => {
    if (actualRouteName) {
      applyVisualRoute(actualRouteName);
      applySidebarChromeRoute(actualRouteName);
    }
  };

  return {
    version: FAST_TAB_VISUAL_CONTROLLER_VERSION,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setActualRouteName: (routeName: FastTabRouteName) => {
      // Any committed route clears transient scrub chrome preview.
      chromePreviewRoute = null;

      // Record the newly committed React Navigation route name.
      actualRouteName = routeName;
      const pendingRouteName = snapshot.routeName;
      if (pendingRouteName !== null && pendingRouteName !== routeName) {
        // An older navigation commit must not overwrite a newer rapid tap.
        // The pending visual route stays authoritative until its own route
        // commits (or the existing fallback restores the latest actual route).
        applyVisualRoute(pendingRouteName);
        applySidebarChromeRoute(pendingRouteName);
        return;
      }

      // The real route has caught up. Clear the temporary tap choice so normal
      // navigation and Android Back always agree with the visible menu item.
      applyVisualRoute(routeName);
      applySidebarChromeRoute(routeName);
      if (snapshot.routeName !== null) {
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }

        publish(null, snapshot.revision);
      }
    },
    show: (routeName: FastTabRouteName, notifySubscribers = true) => {
      // Clear any transient scrub chrome preview before committing scene + chrome together.
      chromePreviewRoute = null;

      // Increment the monotonic revision counter for this new tap.
      const revision = snapshot.revision + 1;

      // Clear any previous 5-second fallback timer.
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
      }

      // Immediately flip the native scene layer in `FastTabNavigator` so the user sees the tapped screen on touch-down.
      applyVisualRoute(routeName);

      // Scene, icon, and label are one visual transaction. Whether React
      // subscribers are notified must never decide which menu item is blue.
      applySidebarChromeRoute(routeName);

      // Drawer taps already switch the retained native layers imperatively.
      // They can postpone the React tab-bar adoption until real navigation so
      // no retained-tree reconciliation competes with the close animation.
      publish(routeName, revision, notifySubscribers);

      // Safety: if navigation never confirms the tap, return to the real route
      // instead of leaving the temporary screen visible forever.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (snapshot.revision === revision) {
          restoreActualRoute();
          publish(null, revision);
        }
      }, 5000);

      return revision;
    },
    clear: (revision?: number) => {
      // If a specific `revision` was passed and a newer tap has already superseded it, do nothing.
      if (revision !== undefined && snapshot.revision !== revision) {
        return;
      }

      // Cancel the 5-second safety timer if running.
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }

      // Clear any transient scrub chrome preview and restore committed chrome if no pending visual route will restore it.
      if (chromePreviewRoute !== null) {
        chromePreviewRoute = null;
        if (snapshot.routeName === null && actualRouteName) {
          applySidebarChromeRoute(actualRouteName);
        }
      }

      // If an optimistic route was active, restore the real route in the UI and clear `snapshot.routeName`.
      if (snapshot.routeName !== null) {
        restoreActualRoute();
        publish(null, snapshot.revision);
      }
    },
    confirm: (revision: number) => {
      // Ignore if superseded by a newer revision.
      if (snapshot.revision !== revision) {
        return;
      }

      // Cancel the 5-second fallback timer and clear `snapshot.routeName` now that the tap is confirmed.
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }

      if (snapshot.routeName !== null) {
        publish(null, snapshot.revision);
      }
    },
    registerVisualApplier: (applier: FastTabVisualApplier) => {
      // Add the scene applier and immediately synchronize it to the pending or actual route.
      visualAppliers.add(applier);
      if (snapshot.routeName ?? actualRouteName) {
        applier((snapshot.routeName ?? actualRouteName) as FastTabRouteName);
      }

      return () => {
        visualAppliers.delete(applier);
      };
    },
    reapply: () => {
      // Retained native layers may be reattached while the JS route is
      // unchanged. Bypass the usual no-op caches once after resume.
      chromePreviewRoute = null;
      const routeName = snapshot.routeName ?? actualRouteName;
      if (!routeName) return;
      visualAppliers.forEach(applier => applier(routeName, true));
      sidebarChromeAppliers.forEach(applier => applier(routeName, true));
    },
    registerSidebarChromeApplier: (applier: FastTabVisualApplier) => {
      // Add the tab-bar icon/label applier and immediately synchronize it to any active scrub preview, pending, or actual route.
      sidebarChromeAppliers.add(applier);
      const chromeTarget = chromePreviewRoute ?? snapshot.routeName ?? actualRouteName;
      if (chromeTarget) {
        applier(chromeTarget);
      }

      return () => {
        sidebarChromeAppliers.delete(applier);
      };
    },
    previewChrome: (routeName: FastTabRouteName) => {
      if (chromePreviewRoute === routeName) {
        return;
      }
      chromePreviewRoute = routeName;
      applySidebarChromeRoute(routeName);
    },
    clearChromePreview: () => {
      if (chromePreviewRoute === null) {
        return;
      }
      chromePreviewRoute = null;
      const committedRoute = snapshot.routeName ?? actualRouteName;
      if (committedRoute) {
        applySidebarChromeRoute(committedRoute);
      }
    },
    hasVisualAppliers: () => visualAppliers.size > 0,
  };
}

// Reuse the existing global controller across hot reloads if its version and methods match, or create a new one.
const controllerGlobal = globalThis as FastTabVisualGlobal;
const existingController = controllerGlobal.__rtx5FastTabVisualController;

export const fastTabVisualController =
  existingController
    && existingController.version === FAST_TAB_VISUAL_CONTROLLER_VERSION
    && typeof existingController.setActualRouteName === 'function'
    && typeof existingController.confirm === 'function'
    && typeof existingController.registerVisualApplier === 'function'
    && typeof existingController.registerSidebarChromeApplier === 'function'
    && typeof existingController.previewChrome === 'function'
    && typeof existingController.clearChromePreview === 'function'
    && typeof existingController.hasVisualAppliers === 'function'
    ? existingController
    : createFastTabVisualController();

controllerGlobal.__rtx5FastTabVisualController = fastTabVisualController;

// Tracks whether Apple's native iOS 26 UITabBarController (`IosNativeLiquidGlassTabs`) is currently mounted.
let iosNativeTabsMounted = false;

export function setIosNativeTabsActive(active: boolean) {
  iosNativeTabsMounted = active;
}

export function isIosNativeTabsActive(): boolean {
  return iosNativeTabsMounted;
}

export function hasFastTabVisualAppliers(): boolean {
  return fastTabVisualController.hasVisualAppliers();
}

/**
 * Highlights a hovered tab button's active icon + label chrome natively
 * during an iOS Liquid Glass scrub gesture WITHOUT switching the heavy
 * underlying tab scene.
 */
export function previewFastTabChrome(routeName: FastTabRouteName) {
  fastTabVisualController.previewChrome(routeName);
}

/**
 * Restores tab-bar chrome highlight back to the committed active tab when
 * an iOS Liquid Glass scrub gesture cancels or terminates.
 */
export function clearFastTabChromePreview() {
  fastTabVisualController.clearChromePreview();
}

/**
 * Bottom-menu taps flip retained native scene + chrome via setNativeProps.
 * Skip React subscribers on the critical path so FastTabView does not reconcile
 * five warm tab trees before the first paint of the chosen screen.
 */
export function showFastTabVisual(pathOrName: string) {
  const routeName = resolveFastTabRouteName(pathOrName);
  return routeName ? fastTabVisualController.show(routeName, false) : null;
}

/**
 * Drawer rows already cover the tab bar. Flip the retained native scene now,
 * then let the real route update adopt it after the drawer has closed.
 */
export function showFastTabVisualForSidebar(pathOrName: string) {
  const routeName = resolveFastTabRouteName(pathOrName);
  return routeName ? fastTabVisualController.show(routeName, false) : null;
}

// Convenience wrapper to register a native scene layer applier with the singleton controller.
export function registerFastTabVisualApplier(applier: FastTabVisualApplier) {
  return fastTabVisualController.registerVisualApplier(applier);
}

// Convenience wrapper to register a native tab-bar icon/label applier with the singleton controller.
export function registerFastTabSidebarChromeApplier(applier: FastTabVisualApplier) {
  return fastTabVisualController.registerSidebarChromeApplier(applier);
}

// Cancels any pending scheduled route commit and reverts the optimistic visual selection (for `revision` or unconditionally).
export function clearFastTabVisual(revision?: number) {
  if (revision === undefined || fastTabVisualController.getSnapshot().revision === revision) {
    cancelPendingFastTabNavigation?.();
    cancelPendingFastTabNavigation = null;
  }

  fastTabVisualController.clear(revision);
}

// Marks `revision` as confirmed on the singleton visual controller.
export function confirmFastTabVisual(revision: number) {
  fastTabVisualController.confirm(revision);
}

// Resolves `pathOrName` to a tab route name and updates the singleton controller's committed actual route.
export function setFastTabActualRoute(pathOrName: string) {
  const routeName = resolveFastTabRouteName(pathOrName);
  if (routeName) {
    fastTabVisualController.setActualRouteName(routeName);
  }
}

// React hook subscribing a component to the singleton `fastTabVisualController` snapshot.
export function useFastTabVisualSnapshot() {
  return useSyncExternalStore(
    fastTabVisualController.subscribe,
    fastTabVisualController.getSnapshot,
    fastTabVisualController.getSnapshot,
  );
}

// Holds the cancel function for the currently scheduled post-frame tab navigation commit, if any.
let cancelPendingFastTabNavigation: (() => void) | null = null;

// When the app suspends to background, clear any unconfirmed optimistic tab switch; when it resumes, forcibly reapply native props.
registerInteractionLifecycleHandler(phase => {
  if (phase === 'suspend') clearFastTabVisual();
  else fastTabVisualController.reapply();
});

// Default post-paint settle delay (0ms) before running the React Navigation commit.
const FAST_TAB_NAVIGATION_SETTLE_DELAY_MS = 0;

// A bottom-menu tap has no drawer animation, so it needs no extra pause.
export const TAB_BAR_NAVIGATION_SETTLE_DELAY_MS = 0;

/**
 * Lets the requested screen paint first, then updates the real route.
 * The revision check makes sure only the newest rapid tap can finish.
 *
 * Both navigation surfaces reveal their cached screen in the touch turn.
 * Focus follows paint without a fixed animation wait. Superseded work is
 * cancelled; a stalled frame queue cannot leave focus behind for five seconds.
 */
export function scheduleFastTabNavigation(
  revision: number,
  action: () => void,
  settleDelayMs: number = FAST_TAB_NAVIGATION_SETTLE_DELAY_MS,
) {
  // Cancel any earlier in-flight post-frame navigation commit so only the latest tap can commit.
  cancelPendingFastTabNavigation?.();
  cancelPendingFastTabNavigation = null;

  // Capture the route name associated with `revision` at schedule time.
  const requestedSnapshot = fastTabVisualController.getSnapshot();
  const requestedRouteName =
    requestedSnapshot.revision === revision ? requestedSnapshot.routeName : null;

  // Executes `action()` only if `revision` and `requestedRouteName` are still the active optimistic selection.
  const runIfCurrent = () => {
    cancelPendingFastTabNavigation = null;
    const currentSnapshot = fastTabVisualController.getSnapshot();
    if (
      requestedRouteName !== null &&
      currentSnapshot.revision === revision &&
      currentSnapshot.routeName === requestedRouteName
    ) {
      action();
    }
  };

  // Optional timer handle used only when `settleDelayMs > 0`.
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  // Wait until the next visual frame has painted (with a 250ms max fallback), then run `runIfCurrent`.
  const cancelFrame = scheduleAfterVisualFrame(() => {
    if (settleDelayMs > 0) settleTimer = setTimeout(runIfCurrent, settleDelayMs);
    else runIfCurrent();
  }, 250);

  // Combined cancellation callback that aborts both the visual-frame wait and any settle timer.
  const cancel = () => {
    cancelFrame();
    if (settleTimer !== undefined) clearTimeout(settleTimer);
  };

  cancelPendingFastTabNavigation = cancel;

  return cancel;
}
