// =============================================================================
// FILE: src/ui/components/sidebarDrawerController.ts
// PURPOSE: Imperative coordination bridge between `AppHeader` (hamburger menu
//   button), `SidebarDrawer` (slide-out drawer panel), and the root mounted
//   tab navigator (`app/(tabs)/_layout.tsx`).
// UI ROLE:
//   - Allows `AppHeader` to open `SidebarDrawer` in the exact same touch-down
//     turn (`openSidebarDrawerImmediately`) without waiting for a Zustand
//     store -> React tree re-render cycle.
//   - Provides `scheduleAfterSidebarOpenVisual` so post-open work (such as
//     dismissing an open `ActionSheet` or committing `sidebarOpen = true` on
//     Android) runs after the drawer's first visual frame has painted, and is
//     automatically cancelled (`invalidateSidebarOpenVisualWork`) if the user
//     quickly closes the drawer or selects a route.
//   - Exposes `registerSidebarTabNavigationHandler` / `navigateMountedSidebarTab`
//     so tapping a primary tab in the sidebar switches the already-mounted tab
//     navigator directly without full Expo Router URL reconciliation.
// =============================================================================

// Callback signature registered by `SidebarDrawer` to reveal the drawer immediately on touch-down.
type SidebarOpenHandler = () => void;

// Union of route paths supported by the mounted tab navigator bridge.
export type SidebarMountedTabPath =
  | '/quotes'
  | '/chart'
  | '/trade'
  | '/history'
  | '/settings'
  | '/journal'
  | '/economic-calendar'
  | '/user-guide'
  | '/help'
  | '/about';

// Callback signature registered by the tab layout to switch directly to a mounted tab path.
type SidebarTabNavigationHandler = (path: SidebarMountedTabPath) => void;

// Callback signature registered by the tab layout to lazily pre-mount a primary tab offscreen.
type SidebarTabPreloadHandler = (path: SidebarMountedTabPath) => void;

// Global storage slot on `globalThis` so the registered tab navigation handlers survive Fast Refresh.
type SidebarControllerGlobal = typeof globalThis & {
  __rtx5SidebarTabNavigationHandler?: SidebarTabNavigationHandler;
  __rtx5SidebarTabPreloadHandler?: SidebarTabPreloadHandler;
};

// Stack of registered sidebar open handlers (the most recently mounted `SidebarDrawer` sits at the end).
const sidebarOpenHandlers: SidebarOpenHandler[] = [];

// Monotonically increasing generation counter used to cancel pending post-open callbacks if the drawer closes early.
let sidebarOpenVisualGeneration = 0;

// Monotonically increasing epoch used to cancel a deferred post-close sidebar tab navigation if superseded.
let sidebarTabNavigationEpoch = 0;

// Typed reference to `globalThis` for storing the mounted tab navigation handler.
const sidebarControllerGlobal = globalThis as SidebarControllerGlobal;

// Register a `SidebarDrawer` open handler and return an cleanup callback that removes it on unmount.
export function registerSidebarOpenHandler(handler: SidebarOpenHandler) {
  sidebarOpenHandlers.push(handler);

  return () => {
    const index = sidebarOpenHandlers.lastIndexOf(handler);
    if (index >= 0) {
      sidebarOpenHandlers.splice(index, 1);
    }
  };
}

// Advance the visual generation counter and invoke the active `SidebarDrawer` open handler synchronously in the tap turn.
export function openSidebarDrawerImmediately() {
  sidebarOpenVisualGeneration += 1;
  sidebarOpenHandlers[sidebarOpenHandlers.length - 1]?.();
}

/** Discard open-time work when a selection or Back closes the drawer. */
export function invalidateSidebarOpenVisualWork() {
  sidebarOpenVisualGeneration += 1;
}

// Register the direct tab-switching handler provided by the mounted tab navigator layout.
export function registerSidebarTabNavigationHandler(handler: SidebarTabNavigationHandler) {
  sidebarControllerGlobal.__rtx5SidebarTabNavigationHandler = handler;

  return () => {
    if (sidebarControllerGlobal.__rtx5SidebarTabNavigationHandler === handler) {
      delete sidebarControllerGlobal.__rtx5SidebarTabNavigationHandler;
    }
  };
}

// Switch directly to a mounted tab route if a tab navigation handler is registered; returns `true` when handled.
export function navigateMountedSidebarTab(path: string) {
  const handler = sidebarControllerGlobal.__rtx5SidebarTabNavigationHandler;
  if (!handler) {
    return false;
  }

  handler(path as SidebarMountedTabPath);

  return true;
}

// Register the optional preload handler provided by the mounted tab navigator layout (Android lazy tabs).
export function registerSidebarTabPreloadHandler(handler: SidebarTabPreloadHandler) {
  sidebarControllerGlobal.__rtx5SidebarTabPreloadHandler = handler;

  return () => {
    if (sidebarControllerGlobal.__rtx5SidebarTabPreloadHandler === handler) {
      delete sidebarControllerGlobal.__rtx5SidebarTabPreloadHandler;
    }
  };
}

// Silently pre-mount a lazy primary tab offscreen if a preload handler is registered; returns `true` when handled.
export function preloadMountedSidebarTab(path: SidebarMountedTabPath) {
  const handler = sidebarControllerGlobal.__rtx5SidebarTabPreloadHandler;
  if (!handler) {
    return false;
  }

  handler(path);

  return true;
}

// Read the current sidebar tab navigation epoch so a deferred post-close commit can verify it was not superseded.
export function getSidebarTabNavigationEpoch() {
  return sidebarTabNavigationEpoch;
}

// Advance the sidebar tab navigation epoch so any queued post-close tab switch becomes a safe no-op.
export function invalidatePendingSidebarTabNavigation() {
  sidebarTabNavigationEpoch += 1;
}

// Schedule `action` to run after the drawer's opening frame has painted (via `requestAnimationFrame` + macrotask tick, with an 80ms fallback timer).
export function scheduleAfterSidebarOpenVisual(action: () => void) {
  // Capture the open generation at schedule time so `run()` becomes a no-op if `invalidateSidebarOpenVisualWork()` is called before it fires.
  const generation = sidebarOpenVisualGeneration;
  let completed = false;
  let frameId: number | undefined;
  let paintTimer: ReturnType<typeof setTimeout> | undefined;

  // Execute `action` at most once, and only if the open generation is still current.
  const run = () => {
    if (completed) return;
    completed = true;
    clearTimeout(fallbackTimer);
    if (frameId !== undefined) globalThis.cancelAnimationFrame?.(frameId);
    if (paintTimer !== undefined) clearTimeout(paintTimer);
    if (generation === sidebarOpenVisualGeneration) action();
  };

  // Yield the touch turn and the pre-paint rAF callback. No fixed animation
  // delay: the retained drawer is already visible at its final position.
  const fallbackTimer = setTimeout(run, 80);
  if (typeof globalThis.requestAnimationFrame === 'function') {
    frameId = globalThis.requestAnimationFrame(() => {
      if (!completed) paintTimer = setTimeout(run, 0);
    });
  } else {
    paintTimer = setTimeout(run, 0);
  }

  // Return a cancellation function that clears all pending timers/frames.
  return () => {
    completed = true;
    clearTimeout(fallbackTimer);
    if (frameId !== undefined) globalThis.cancelAnimationFrame?.(frameId);
    if (paintTimer !== undefined) clearTimeout(paintTimer);
  };
}
