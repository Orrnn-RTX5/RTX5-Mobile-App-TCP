// =============================================================================
// FILE: src/ui/components/sidebarDestinationHostController.ts
// PURPOSE: Navigation-independent state machine and external store controller
//   driving `SidebarDestinationHost` (`journal`, `economic-calendar`,
//   `user-guide`, `help`, `about`, `accounts`, `interface`).
// UI ROLE:
//   - Splits destination activation into two phases for sub-frame tap latency:
//       1. Immediate visual phase (`getSnapshot`, `registerVisualApplier`,
//          `subscribeVisual`): flips the native layer opacity/pointerEvents in
//          the exact same JavaScript turn as the user's tap.
//       2. Deferred focus phase (`getFocusSnapshot`, `subscribe`): advances
//          after the first visual frame paints (with a 250ms failsafe timeout)
//          so heavy React queries/effects inside the destination screen never
//          block the tap frame.
//   - Preserves the singleton controller across Expo Fast Refresh reloads and
//     cancels any pending deferred tab visual commit when a hosted destination
//     is shown.
// =============================================================================

// Import single-frame visual RAF scheduler to defer focus/query publication until after the destination header paints.
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';

// Import `clearFastTabVisual` so showing a sidebar destination cancels any stale in-flight tab transition.
import { clearFastTabVisual } from '../navigation/fastTabVisualController';

// Ordered tuple of all 8 sidebar/settings detail destination identifiers hosted by `SidebarDestinationHost`.
export const SIDEBAR_HOST_DESTINATIONS = [
  'news',
  'journal',
  'economic-calendar',
  'user-guide',
  'help',
  'about',
  'accounts',
  'interface',
] as const;

// Union type of the 8 hosted destination keys.
export type SidebarHostDestination = (typeof SIDEBAR_HOST_DESTINATIONS)[number];

// Canonical public URL paths corresponding to each of the 8 hosted destinations.
export type SidebarHostDestinationPath =
  | '/news'
  | '/journal'
  | '/economic-calendar'
  | '/user-guide'
  | '/help'
  | '/about'
  | '/settings/accounts'
  | '/settings/interface';

// Origin tag recording how a sidebar destination was opened (for diagnostics and back behavior).
export type SidebarDestinationActivationSource =
  | 'sidebar'
  | 'settings'
  | 'deep-link'
  | 'route-sync'
  | 'programmatic';

// Immutable state snapshot describing which hosted destination is currently active.
export type SidebarDestinationSnapshot = Readonly<{
  // Currently active destination ID, or `null` when the host overlay is hidden.
  activeDestination: SidebarHostDestination | null;

  // Public route path of the active destination, or `null` when hidden.
  activePath: SidebarHostDestinationPath | null;

  // Source that triggered the current activation, or `null` when hidden.
  source: SidebarDestinationActivationSource | null;

  // Monotonically increasing counter incremented on every `show()` or `hide()` transition.
  revision: number;
}>;

// Callback signature registered by `SidebarDestinationHost` to imperatively flip native layer visibility in the tap turn.
export type SidebarDestinationVisualApplier = (
  destination: SidebarHostDestination | null,
) => void;

// Callback signature registered by a destination screen to handle internal sub-navigation on Android hardware Back.
export type SidebarDestinationBackHandler = () => boolean;

// Public interface of the sidebar destination controller store.
export type SidebarDestinationController = Readonly<{
  /** Immediate visual/imperative state for the currently revealed layer. */
  getSnapshot: () => SidebarDestinationSnapshot;

  /**
   * Retained focus/query state. This advances only when the deferred focus
   * notification is published, so a visual-store render cannot pull heavy
   * destination work into the tap frame.
   */
  getFocusSnapshot: () => SidebarDestinationSnapshot;

  // Subscribe to deferred focus-state updates (fired after the first visual frame paints).
  subscribe: (listener: () => void) => () => void;

  /**
   * Like subscribe, but notified synchronously in the same JavaScript turn as
   * show/hide. Layer VISIBILITY must ride this immediate path (plain React
   * styles committed with the tap turn) while focus/query work stays on the
   * after-paint `subscribe` path.
   */
  subscribeVisual: (listener: () => void) => () => void;

  // Reveal a hosted destination by ID or path; returns `true` if `destinationOrPath` matched a hosted destination.
  show: (
    destinationOrPath: SidebarHostDestination | SidebarHostDestinationPath | string,
    source?: SidebarDestinationActivationSource,
  ) => boolean;

  // Hide the currently active hosted destination; returns `true` if a destination was open.
  hide: () => boolean;

  // Return `true` if any hosted destination is currently visible in the immediate snapshot.
  isVisible: () => boolean;

  // Invoke the active destination's registered internal back handler, returning `true` if it consumed the back press.
  requestBack: () => boolean;

  // Register an internal back handler for a specific destination (e.g. closing an inner sub-modal or detail view).
  registerBackHandler: (
    destination: SidebarHostDestination,
    handler: SidebarDestinationBackHandler,
  ) => () => void;

  // Register the host's imperative `setNativeProps` visual layer switcher.
  registerVisualApplier: (applier: SidebarDestinationVisualApplier) => () => void;
}>;

// Lookup table mapping each `SidebarHostDestination` ID to its canonical public route path.
const DESTINATION_PATHS: Readonly<Record<SidebarHostDestination, SidebarHostDestinationPath>> = {
  news: '/news',
  journal: '/journal',
  'economic-calendar': '/economic-calendar',
  'user-guide': '/user-guide',
  help: '/help',
  about: '/about',

  // "Manage accounts" — same public path as the routed Settings-tab entry, so
  // the sidebar resolves it to the retained host instead of a navigation
  // commit (measured blocking the tap turn 1.2s on-device).
  accounts: '/settings/accounts',

  // "Language Preference" — Settings-row-only destination (not in the drawer);
  // shares the routed path so deep links and the pushed fallback keep working.
  interface: '/settings/interface',
};

// Reverse lookup map from canonical public route path back to its `SidebarHostDestination` ID.
const DESTINATIONS_BY_PATH = new Map<SidebarHostDestinationPath, SidebarHostDestination>(
  SIDEBAR_HOST_DESTINATIONS.map((destination) => [DESTINATION_PATHS[destination], destination]),
);

// Frozen initial snapshot representing a closed/hidden destination host (`revision: 0`).
const CLOSED_SNAPSHOT: SidebarDestinationSnapshot = Object.freeze({
  activeDestination: null,
  activePath: null,
  source: null,
  revision: 0,
});

// A suspended frame queue or Fast Refresh can drop a scheduled frame
// after the native layer is already visible. Always publish the matching focus
// snapshot within a bounded window so a retained destination cannot stay as a
// header-only/blank screen.
const FOCUS_NOTIFY_FAILSAFE_DELAY_MS = 250;

// Schema version number used to validate or recreate the global singleton controller across Fast Refresh.
const SIDEBAR_DESTINATION_CONTROLLER_VERSION = 7;

/**
 * Converts Expo Router paths (including grouped routes and query/hash suffixes)
 * to the stable public path used by the sidebar host.
 */
export function normalizeSidebarDestinationPath(path: string): string {
  // Strip any `?query` or `#hash` suffix.
  const withoutSuffix = path.trim().split(/[?#]/, 1)[0] ?? '';

  // Remove Expo Router route group segments such as `/(tabs)` or `/(sidebar)`.
  const withoutGroups = withoutSuffix.replace(/\/(?:\([^/()]+\))(?=\/|$)/g, '');

  // Ensure a leading slash and collapse any duplicate consecutive slashes.
  const normalizedSlashes = `/${withoutGroups}`.replace(/\/{2,}/g, '/');

  // Strip trailing `/index` route suffixes.
  const withoutIndex = normalizedSlashes.replace(/\/index\/?$/, '');

  // Strip trailing slashes on non-root paths.
  const withoutTrailingSlash = withoutIndex.length > 1
    ? withoutIndex.replace(/\/+$/, '')
    : withoutIndex;

  // Return the normalized path or `'/'` if empty.
  return withoutTrailingSlash || '/';
}

// Return the canonical public route path for a given `SidebarHostDestination` key.
export function getSidebarDestinationPath(
  destination: SidebarHostDestination,
): SidebarHostDestinationPath {
  return DESTINATION_PATHS[destination];
}

// Resolve either a destination key (`'journal'`) or an Expo Router path (`'/(tabs)/settings/accounts?foo=1'`) to a `SidebarHostDestination`, or `null` if not hosted.
export function resolveSidebarHostDestination(
  destinationOrPath: SidebarHostDestination | SidebarHostDestinationPath | string,
): SidebarHostDestination | null {
  // Fast path: check if the string is already a valid `SidebarHostDestination` key.
  if ((SIDEBAR_HOST_DESTINATIONS as readonly string[]).includes(destinationOrPath)) {
    return destinationOrPath as SidebarHostDestination;
  }

  // Otherwise normalize the URL path and look it up in `DESTINATIONS_BY_PATH`.
  const path = normalizeSidebarDestinationPath(destinationOrPath);
  return DESTINATIONS_BY_PATH.get(path as SidebarHostDestinationPath) ?? null;
}

/**
 * Small external store used by the root destination host. The immediate visual
 * snapshot and retained layer change in the same JavaScript turn as show/hide.
 * On a device, the separate focus snapshot advances after a paint opportunity so
 * the tap never waits for destination focus/query work.
 */
export function createSidebarDestinationController(
  initialDestinationOrPath?: SidebarHostDestination | SidebarHostDestinationPath | string | null,
): SidebarDestinationController {
  // Deferred focus subscribers (notified after the first visual frame paints).
  const listeners = new Set<() => void>();

  // Synchronous visual subscribers (notified immediately in the same JS turn as `show`/`hide`).
  const visualListeners = new Set<() => void>();

  // Per-destination internal back handlers registered by mounted screens.
  const backHandlers = new Map<SidebarHostDestination, SidebarDestinationBackHandler>();

  // Imperative `setNativeProps` callback registered by `SidebarDestinationHost`.
  let visualApplier: SidebarDestinationVisualApplier | null = null;

  // Latest published revision number used to discard superseded frame callbacks.
  let notificationRevision = 0;

  // Resolve optional initial destination for tests or deep-linked boot.
  const initialDestination = initialDestinationOrPath
    ? resolveSidebarHostDestination(initialDestinationOrPath)
    : null;

  // Immediate visual snapshot updated synchronously on `show()` / `hide()`.
  let snapshot: SidebarDestinationSnapshot = initialDestination
    ? Object.freeze({
      activeDestination: initialDestination,
      activePath: getSidebarDestinationPath(initialDestination),
      source: 'programmatic' as const,
      revision: 1,
    })
    : CLOSED_SNAPSHOT;

  // Deferred focus snapshot updated after the first visual frame paints.
  let focusSnapshot = snapshot;

  // Cleanup handle for any pending `scheduleAfterVisualFrame` focus publication.
  let cancelFocusNotification: (() => void) | null = null;

  // Schedule `focusSnapshot` and `listeners` to advance after one visual frame (or synchronously in Node tests without RAF).
  const notifyAfterFirstVisualFrame = (
    nextSnapshot: SidebarDestinationSnapshot,
  ) => {
    cancelFocusNotification?.();
    cancelFocusNotification = null;
    const notifyIfCurrent = () => {
      cancelFocusNotification = null;
      if (
        notificationRevision !== nextSnapshot.revision
        || focusSnapshot.revision === nextSnapshot.revision
      ) {
        return;
      }

      focusSnapshot = nextSnapshot;
      listeners.forEach((listener) => listener());
    };

    // Node/test environments retain their synchronous observable contract.
    // On-device the cached destination paints first. Selection now closes the
    // drawer immediately, so focus needs no animation-settle delay.
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      notifyIfCurrent();
      return;
    }

    cancelFocusNotification = scheduleAfterVisualFrame(notifyIfCurrent, FOCUS_NOTIFY_FAILSAFE_DELAY_MS);
  };

  // Publish a new snapshot: update immediate state, notify synchronous visual listeners, and schedule deferred focus notification.
  const publish = (nextSnapshot: SidebarDestinationSnapshot) => {
    snapshot = Object.freeze(nextSnapshot);
    notificationRevision = nextSnapshot.revision;

    // Visual subscribers flip layer visibility through plain React styles in
    // this same JavaScript turn — the Reanimated applier alone was observed
    // lagging >1s behind a congested JS loop on-device.
    visualListeners.forEach((listener) => listener());
    notifyAfterFirstVisualFrame(snapshot);
  };

  // Return the frozen controller instance.
  return Object.freeze({
    // Return the immediate visual snapshot.
    getSnapshot: () => snapshot,

    // Return the after-paint focus snapshot.
    getFocusSnapshot: () => focusSnapshot,

    // Subscribe to after-paint focus snapshot changes.
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Subscribe to synchronous tap-turn visual snapshot changes.
    subscribeVisual: (listener: () => void) => {
      visualListeners.add(listener);
      return () => visualListeners.delete(listener);
    },

    // Reveal the target destination immediately and schedule its focus activation.
    show: (destinationOrPath, source = 'programmatic') => {
      const destination = resolveSidebarHostDestination(destinationOrPath);
      if (!destination) {
        return false;
      }

      const path = getSidebarDestinationPath(destination);
      if (
        snapshot.activeDestination === destination
        && snapshot.activePath === path
        && snapshot.source === source
      ) {
        // A previous visual reveal may have been interrupted before its
        // deferred focus publication. Reapply the native layer and restart
        // focus delivery instead of preserving a permanently blank body.
        visualApplier?.(destination);
        if (focusSnapshot.revision !== snapshot.revision) {
          notifyAfterFirstVisualFrame(snapshot);
        }

        return true;
      }

      visualApplier?.(destination);
      publish({
        activeDestination: destination,
        activePath: path,
        source,
        revision: snapshot.revision + 1,
      });

      return true;
    },

    // Hide the currently active hosted destination immediately.
    hide: () => {
      if (!snapshot.activeDestination) {
        return false;
      }

      visualApplier?.(null);
      publish({
        activeDestination: null,
        activePath: null,
        source: null,
        revision: snapshot.revision + 1,
      });

      return true;
    },

    // Check whether a hosted destination is currently shown.
    isVisible: () => snapshot.activeDestination !== null,

    // Delegate hardware Back to the active destination's registered handler if one exists.
    requestBack: () => {
      const destination = snapshot.activeDestination;
      if (!destination) return false;
      return backHandlers.get(destination)?.() ?? false;
    },

    // Register a per-destination hardware Back handler and return an unregister callback.
    registerBackHandler: (destination, handler) => {
      backHandlers.set(destination, handler);

      return () => {
        if (backHandlers.get(destination) === handler) {
          backHandlers.delete(destination);
        }
      };
    },

    // Register the host's imperative `setNativeProps` applier and immediately synchronize it with the current snapshot.
    registerVisualApplier: (applier) => {
      visualApplier = applier;
      applier(snapshot.activeDestination);
      if (focusSnapshot.revision !== snapshot.revision) {
        notifyAfterFirstVisualFrame(snapshot);
      }

      return () => {
        if (visualApplier === applier) {
          visualApplier = null;
        }
      };
    },
  });
}

// Type augmentation on `globalThis` so the singleton controller survives Expo Fast Refresh.
type SidebarDestinationControllerGlobal = typeof globalThis & {
  __rtx5SidebarDestinationController?: SidebarDestinationController;
  __rtx5SidebarDestinationControllerVersion?: number;
};

const controllerGlobal = globalThis as SidebarDestinationControllerGlobal;

// Preserve the controller across Expo Fast Refresh module re-evaluations.
const existingController = controllerGlobal.__rtx5SidebarDestinationController;

export const sidebarDestinationController =
  existingController
    && controllerGlobal.__rtx5SidebarDestinationControllerVersion === SIDEBAR_DESTINATION_CONTROLLER_VERSION
    && typeof existingController.getFocusSnapshot === 'function'
    && typeof existingController.registerVisualApplier === 'function'
    && typeof existingController.subscribeVisual === 'function'
    && typeof existingController.requestBack === 'function'
    && typeof existingController.registerBackHandler === 'function'
    ? existingController
    : createSidebarDestinationController();

// Cache the active singleton controller and its schema version on `globalThis`.
controllerGlobal.__rtx5SidebarDestinationController = sidebarDestinationController;
controllerGlobal.__rtx5SidebarDestinationControllerVersion = SIDEBAR_DESTINATION_CONTROLLER_VERSION;

// Convenience helper that reveals a hosted destination and cancels any pending fast-tab visual transition.
export function showSidebarDestination(
  destinationOrPath: SidebarHostDestination | SidebarHostDestinationPath | string,
  source: SidebarDestinationActivationSource = 'programmatic',
) {
  const shown = sidebarDestinationController.show(destinationOrPath, source);

  // A newer hosted destination owns navigation. Cancel an older deferred tab
  // commit before it can change the URL and hide this newly revealed layer.
  if (shown) clearFastTabVisual();
  return shown;
}

// Convenience helper that hides the currently active hosted sidebar destination.
export function hideSidebarDestination() {
  return sidebarDestinationController.hide();
}

// Convenience helper that returns `true` when any hosted sidebar destination is currently visible.
export function isSidebarDestinationVisible() {
  return sidebarDestinationController.isVisible();
}
