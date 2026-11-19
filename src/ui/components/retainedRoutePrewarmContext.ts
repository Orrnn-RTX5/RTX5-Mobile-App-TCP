// =============================================================================
// FILE: src/ui/components/retainedRoutePrewarmContext.ts
// PURPOSE: Lightweight external-store context (`RetainedRoutePrewarmGateContext`)
//   that controls whether hidden root-retained screens may begin speculative
//   background mounting.
// UI ROLE:
//   - Decouples gate state flips (such as opening or closing the authentication
//     modal) from React context value changes: because the context holds a
//     stable `RetainedRoutePrewarmGate` store object rather than a boolean,
//     opening a modal never triggers a context re-render cascade across already-
//     mounted retained tab/sidebar screens.
// =============================================================================

// Import `createContext` from React to define the stable prewarm gate context.
import { createContext } from 'react';

/**
 * Decides whether a hidden retained body may START building. It is a stable
 * store rather than a changing context value: opening or closing the
 * authentication dialog flips the gate, and a context value would re-render
 * every retained screen in that same tap.
 *
 * Regular routes are eligible immediately; root-retained bodies opt into the
 * startup provider without importing its auth/native dependencies here.
 */
export type RetainedRoutePrewarmGate = Readonly<{
  // Subscribe a callback invoked whenever the gate's `allowed` boolean flips; returns an unsubscribe function.
  subscribe: (listener: () => void) => () => void;

  // Synchronously read whether hidden retained route bodies are currently permitted to begin prewarming.
  isAllowed: () => boolean;
}>;

// Shared no-op unsubscribe function used by the static `ALWAYS_ALLOWED_PREWARM_GATE`.
const unsubscribeNothing = () => {};

/** Default for ordinary routes that render outside the startup provider. */
export const ALWAYS_ALLOWED_PREWARM_GATE: RetainedRoutePrewarmGate = Object.freeze({
  // No-op subscription because `ALWAYS_ALLOWED_PREWARM_GATE` never changes state.
  subscribe: () => unsubscribeNothing,

  // Always permit prewarming when no `RetainedRoutePrewarmProvider` wraps the tree.
  isAllowed: () => true,
});

// React context holding the active `RetainedRoutePrewarmGate` external store (defaults to `ALWAYS_ALLOWED_PREWARM_GATE`).
export const RetainedRoutePrewarmGateContext =
  createContext<RetainedRoutePrewarmGate>(ALWAYS_ALLOWED_PREWARM_GATE);

// Imperative store interface returned by `createRetainedRoutePrewarmGateStore`.
export type RetainedRoutePrewarmGateStore = Readonly<{
  // Read-only gate object passed down through `RetainedRoutePrewarmGateContext.Provider`.
  gate: RetainedRoutePrewarmGate;

  // Imperative setter called by `RetainedRoutePrewarmProvider` to update `allowed` and notify listeners.
  setAllowed: (allowed: boolean) => void;
}>;

// Factory that creates an isolated, mutable external store backing a `RetainedRoutePrewarmGate`.
export function createRetainedRoutePrewarmGateStore(
  // Initial boolean state of the gate (`false` by default until first paint and startup checks complete).
  initiallyAllowed = false,
): RetainedRoutePrewarmGateStore {
  // Set of active subscriber callbacks waiting for gate state changes.
  const listeners = new Set<() => void>();

  // Current boolean state indicating whether hidden route prewarming is allowed.
  let allowed = initiallyAllowed;

  // Return a frozen store exposing both the read-only `gate` for consumers and `setAllowed` for the provider.
  return Object.freeze({
    gate: Object.freeze({
      // Register a listener and return a cleanup function that removes it from `listeners`.
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => {
          listeners.delete(listener);
        };
      },

      // Return the current boolean gate status.
      isAllowed: () => allowed,
    }),

    // Update `allowed` and notify all subscribed listeners only when the boolean value actually changes.
    setAllowed: (next: boolean) => {
      if (allowed === next) return;
      allowed = next;
      listeners.forEach((listener) => listener());
    },
  });
}
