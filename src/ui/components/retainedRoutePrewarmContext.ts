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
  subscribe: (listener: () => void) => () => void;
  isAllowed: () => boolean;
}>;

const unsubscribeNothing = () => {};

/** Default for ordinary routes that render outside the startup provider. */
export const ALWAYS_ALLOWED_PREWARM_GATE: RetainedRoutePrewarmGate = Object.freeze({
  subscribe: () => unsubscribeNothing,
  isAllowed: () => true,
});

export const RetainedRoutePrewarmGateContext =
  createContext<RetainedRoutePrewarmGate>(ALWAYS_ALLOWED_PREWARM_GATE);

export type RetainedRoutePrewarmGateStore = Readonly<{
  gate: RetainedRoutePrewarmGate;
  setAllowed: (allowed: boolean) => void;
}>;

export function createRetainedRoutePrewarmGateStore(
  initiallyAllowed = false,
): RetainedRoutePrewarmGateStore {
  const listeners = new Set<() => void>();
  let allowed = initiallyAllowed;

  return Object.freeze({
    gate: Object.freeze({
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      isAllowed: () => allowed,
    }),
    setAllowed: (next: boolean) => {
      if (allowed === next) return;
      allowed = next;
      listeners.forEach((listener) => listener());
    },
  });
}
