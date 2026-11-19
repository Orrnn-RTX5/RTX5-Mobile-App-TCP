// ============================================================================
// FILE: src/ui/navigation/chartTradeSheetPortalController.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Implements the external store controller (`createChartTradeSheetPortalController`)
//   that backs `ChartTradeSheetPortal` and `ChartTradeFeedbackPortal`.
//   By holding the live render callback (`renderCurrent`) and layout bounds
//   (`keepMounted`, `visible`, `top`, `bottom`, `revision`) in a lightweight
//   subscribable store outside React Navigation state, only the isolated root
//   portal host re-renders when Chart quotes or trade sheet state update —
//   preventing unnecessary re-renders across the 5 retained tab screens.
// ============================================================================

// Import `ReactNode` type for typing the portaled render function output.
import type { ReactNode } from 'react';

// Layout and visibility configuration for a portaled overlay slot.
export type ChartTradeSheetPortalPresentation = Readonly<{
  // Whether the portaled subtree should remain mounted in the root host.
  keepMounted: boolean;

  // Whether the portaled subtree is currently visible and interactive.
  visible: boolean;

  // Top offset in pixels.
  top: number;

  // Bottom offset in pixels.
  bottom: number;
}>;

// Complete immutable snapshot returned by `controller.getSnapshot()`.
export type ChartTradeSheetPortalSnapshot = ChartTradeSheetPortalPresentation & Readonly<{
  // Symbol identifying the currently registered portal owner, or `null` when empty.
  owner: symbol | null;

  // Callback returning the latest React elements to render inside the portal host, or `null`.
  renderCurrent: (() => ReactNode) | null;

  // Monotonically increasing counter bumped whenever presentation or visible content changes.
  revision: number;
}>;

// Public interface of the portal store controller consumed by portals and hosts.
export type ChartTradeSheetPortalController = Readonly<{
  // Returns the current frozen portal snapshot (for `useSyncExternalStore`).
  getSnapshot: () => ChartTradeSheetPortalSnapshot;

  // Subscribes a listener to snapshot changes and returns an unsubscribe function.
  subscribe: (listener: () => void) => () => void;

  // Registers `owner` and its `renderCurrent` callback, returning a cleanup function that releases ownership if still current.
  register: (owner: symbol, renderCurrent: () => ReactNode) => () => void;

  // Updates `keepMounted`, `visible`, `top`, and `bottom` for `owner`; returns `true` if a new snapshot was published.
  setPresentation: (
    owner: symbol,
    presentation: ChartTradeSheetPortalPresentation,
  ) => boolean;

  // Bumps `revision` to trigger a host re-render when `owner` is currently mounted and visible.
  invalidate: (owner: symbol) => boolean;
}>;

// Clamps a numeric inset (`top` or `bottom`) to a finite positive number, or `0` otherwise.
function normalizeInset(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// Builds a frozen empty snapshot with no owner and hidden presentation at `revision`.
function createEmptySnapshot(revision: number): ChartTradeSheetPortalSnapshot {
  return Object.freeze({
    owner: null,
    renderCurrent: null,
    keepMounted: false,
    visible: false,
    top: 0,
    bottom: 0,
    revision,
  });
}

/**
 * Keeps the live Chart-owned sheet render function outside navigator state.
 * Only the isolated portal host subscribes, so quote updates never reconcile
 * the retained tab scenes or the bottom menu.
 */
export function createChartTradeSheetPortalController(): ChartTradeSheetPortalController {
  // Set of active `useSyncExternalStore` listener callbacks.
  const listeners = new Set<() => void>();

  // Current immutable snapshot state starting at revision `0`.
  let snapshot = createEmptySnapshot(0);

  // Freezes `nextSnapshot`, replaces `snapshot`, and notifies all subscribed listeners.
  const publish = (nextSnapshot: ChartTradeSheetPortalSnapshot) => {
    snapshot = Object.freeze(nextSnapshot);
    listeners.forEach((listener) => listener());
  };

  return Object.freeze({
    // Returns the latest frozen snapshot.
    getSnapshot: () => snapshot,

    // Adds `listener` to `listeners` and returns a cleanup callback to remove it.
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Claims portal ownership for `owner` with `renderCurrent` and returns an owner-checked unregister function.
    register: (owner: symbol, renderCurrent: () => ReactNode) => {
      publish({
        owner,
        renderCurrent,
        keepMounted: false,
        visible: false,
        top: 0,
        bottom: 0,
        revision: snapshot.revision + 1,
      });

      return () => {
        // Only reset to an empty snapshot if `owner` has not already been replaced by a newer owner.
        if (snapshot.owner === owner) {
          publish(createEmptySnapshot(snapshot.revision + 1));
        }
      };
    },

    // Updates presentation state if `owner` is the active owner and at least one presentation field changed.
    setPresentation: (owner, presentation) => {
      // Ignore updates from stale/unregistered owners.
      if (snapshot.owner !== owner) {
        return false;
      }

      // Normalize the incoming presentation values (`visible` requires `keepMounted` to be true).
      const nextPresentation = {
        keepMounted: presentation.keepMounted,
        visible: presentation.keepMounted && presentation.visible,
        top: normalizeInset(presentation.top),
        bottom: normalizeInset(presentation.bottom),
      };

      // Skip publishing if all four presentation properties are unchanged.
      if (
        snapshot.keepMounted === nextPresentation.keepMounted
        && snapshot.visible === nextPresentation.visible
        && snapshot.top === nextPresentation.top
        && snapshot.bottom === nextPresentation.bottom
      ) {
        return false;
      }

      // Publish the updated presentation with an incremented revision.
      publish({
        ...snapshot,
        ...nextPresentation,
        revision: snapshot.revision + 1,
      });

      return true;
    },

    // Bumps `revision` so the subscribed host re-executes `renderCurrent()` when visible children change.
    invalidate: (owner) => {
      // Do not notify the host if `owner` does not match or the portal is currently unmounted/hidden.
      if (snapshot.owner !== owner || !snapshot.keepMounted || !snapshot.visible) {
        return false;
      }

      publish({
        ...snapshot,
        revision: snapshot.revision + 1,
      });

      return true;
    },
  });
}
