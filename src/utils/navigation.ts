/**
 * ============================================================================
 * FILE: src/utils/navigation.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides two safe, responsive back-navigation helpers used by every
 * header back button and screen close action in the app:
 *   1. `safeRouterBack(router, fallbackHref)`: Pops the navigation stack if
 *      possible (`router.canGoBack()`), or safely replaces with `fallbackHref`
 *      if there is no previous route (e.g., opened via deep link or cold start).
 *   2. `scheduleBackNavigationAfterVisualFrame(action)`: Lets the button's
 *      pressed visual state paint for one frame before executing the stack pop,
 *      coalescing rapid double-taps into a single pop and cancelling if the app
 *      is suspended mid-tap.
 * ============================================================================
 */

// Import the visual-frame scheduler that waits for one painted frame (with a 120ms fallback).
import { scheduleAfterVisualFrame } from './afterVisualFrame';

// Import the lifecycle handler registrar to cancel pending back actions if the app is backgrounded/blurred.
import { registerInteractionLifecycleHandler } from './interactionLifecycle';

// Structural type representing the subset of Expo Router's `router` used for back navigation.
type BackRouter = {
  canGoBack?: () => boolean;
  back: () => void;
  replace: (href: any) => void;
};

// Safely navigates back in the router stack, or replaces with `fallbackHref` if no back route exists.
export function safeRouterBack(router: BackRouter, fallbackHref: any = '/') {
  try {
    // Check if the router supports `canGoBack()` and currently has a route to pop back to.
    if (typeof router.canGoBack === 'function' && router.canGoBack()) {
      router.back();
      return;
    }
  } catch (error) {
    // React Navigation can throw "The action 'GO_BACK' was not handled by any navigator."
    // even if canGoBack() returns true in certain deep link or modal states.
    // Fallthrough to router.replace
  }

  // Fallback when there is no prior screen in the stack or `router.back()` threw.
  router.replace(fallbackHref);
}

// Holds the cancel function for any currently queued back navigation so rapid taps coalesce.
let cancelPendingBackNavigation: (() => void) | null = null;

// If the OS suspends interactions (app backgrounded or blurred), cancel any pending back pop.
registerInteractionLifecycleHandler(phase => {
  if (phase === 'suspend') {
    cancelPendingBackNavigation?.();
    cancelPendingBackNavigation = null;
  }
});

/**
 * Lets the touch-down frame paint before a potentially expensive Expo Router
 * stack pop. The native screen stays stable for that one frame, then Back runs
 * outside the press event instead of blocking its visual acknowledgement.
 */
export function scheduleBackNavigationAfterVisualFrame(action: () => void): () => void {
  // Multiple taps while the same screen is still visible represent one pop.
  // Keep the latest request and recover if the native frame is interrupted.
  cancelPendingBackNavigation?.();

  // Schedule `action` to run right after the next visual frame paints.
  const cancelFrame = scheduleAfterVisualFrame(() => {
    cancelPendingBackNavigation = null;
    action();
  });

  // Create a cancellation closure that cancels the frame timer and clears the module pointer.
  const cancel = () => {
    cancelFrame();
    if (cancelPendingBackNavigation === cancel) cancelPendingBackNavigation = null;
  };

  cancelPendingBackNavigation = cancel;

  return cancel;
}
