/**
 * ============================================================================
 * FILE: src/utils/navigation.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides safe navigation helpers used across the app:
 *   1. `safeRouterBack(router, fallbackHref)`: Pops the navigation stack if
 *      possible (`router.canGoBack()`), or safely replaces with `fallbackHref`
 *      if there is no previous route (e.g., opened via deep link or cold start).
 *   2. `scheduleBackNavigationAfterVisualFrame(action)`: Lets the button's
 *      pressed visual state paint for one frame before executing the stack pop,
 *      coalescing rapid double-taps into a single pop and cancelling if the app
 *      is suspended mid-tap.
 *   3. `safeRouterNavigate` / `safeRouterPush` / `safeRouterReplace` /
 *      `safeRouterDismiss` / `safeRouterDismissTo` / `safeRouterSetParams`:
 *      Forward-navigation wrappers that never crash while the Expo Router
 *      imperative router is not mounted yet (the Sentry `RTX5-MOBILE-23`
 *      crash). If the router throws its "not ready" error, the latest intent
 *      is queued briefly and retried until the router binds; any other error
 *      still throws exactly as before.
 * ============================================================================
 */

// Import the visual-frame scheduler that waits for one painted frame (with a 120ms fallback).
import { scheduleAfterVisualFrame } from './afterVisualFrame';

// Import the lifecycle handler registrar to cancel pending back actions if the app is backgrounded/blurred.
import { registerInteractionLifecycleHandler } from './interactionLifecycle';

// The small part of the Expo Router imperative API that the safe wrappers call.
export type NavigationRouterLike = { navigate?: (href: any) => void; push?: (href: any) => void; replace?: (href: any) => void; back?: () => void; canGoBack?: () => boolean; dismiss?: (count?: number) => void; dismissTo?: (href: any) => void; setParams?: (params: Record<string, any>) => void };

// True when an error means "the imperative router is not mounted yet" (bad tap timing, not a real bug).
export function isExpoRouterNotReadyError(error: unknown): boolean {
  // Read the message from an Error, a plain string, or any object that carries one.
  const message = error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : (error as { message?: unknown } | null)?.message;

  // Match the three wordings Expo Router uses for this one not-ready state.
  return typeof message === 'string'
    && /imperative router is unavailable|before mounting the Root Layout|outside the Expo Router root/i.test(message);
}

// How long a queued navigation intent may wait for the router to bind (ms).
const PENDING_NAV_TTL_MS = 3000;

// How often a queued navigation intent retries while it waits (ms).
const PENDING_NAV_RETRY_INTERVAL_MS = 100;

// One queued forward-navigation intent: which router-like object to call, how to call it, and when it expires.
type PendingNavigationIntent = {
  routerLike: NavigationRouterLike;
  execute: (routerLike: NavigationRouterLike) => void;
  expiresAt: number;
};

// The single latest queued intent (rapid repeated taps coalesce into one navigation).
let pendingNavigation: PendingNavigationIntent | null = null;

// The bounded retry timer for the queued intent, or null when no retry is scheduled.
let pendingNavigationTimer: ReturnType<typeof setTimeout> | null = null;

// Stops the retry timer if one is running.
function clearPendingNavigationTimer(): void {
  if (pendingNavigationTimer !== null) {
    clearTimeout(pendingNavigationTimer);
    pendingNavigationTimer = null;
  }
}

// Drops the queued intent and its retry timer without running it.
function dropPendingNavigation(): void {
  pendingNavigation = null;
  clearPendingNavigationTimer();
}

// Schedules the next bounded retry of the queued intent one step later.
function schedulePendingNavigationRetry(): void {
  clearPendingNavigationTimer();
  pendingNavigationTimer = setTimeout(() => {
    pendingNavigationTimer = null;
    flushPendingNavigation();
  }, PENDING_NAV_RETRY_INTERVAL_MS);
}

// Queues (or replaces) the latest intent and starts its bounded retry steps.
function queuePendingNavigation(routerLike: NavigationRouterLike, execute: PendingNavigationIntent['execute']): void {
  pendingNavigation = { routerLike, execute, expiresAt: Date.now() + PENDING_NAV_TTL_MS };
  schedulePendingNavigationRetry();
}

// Runs the queued intent right now if it has not expired; a still-unready router keeps the bounded retries going.
export function flushPendingNavigation(): void {
  const intent = pendingNavigation;
  if (!intent) return;

  // The router never bound in time: drop the stale intent silently.
  if (Date.now() >= intent.expiresAt) {
    dropPendingNavigation();
    return;
  }

  try {
    // Try the queued navigation again on the same router-like object.
    intent.execute(intent.routerLike);
    dropPendingNavigation();
  } catch (error) {
    if (isExpoRouterNotReadyError(error)) {
      // Still not ready: keep retrying in bounded steps until the TTL expires.
      if (Date.now() >= intent.expiresAt) {
        dropPendingNavigation();
      } else {
        schedulePendingNavigationRetry();
      }
      return;
    }

    // A different error: drop the intent and log it, never throw from a timer or flush.
    dropPendingNavigation();
    console.warn('[navigation] Dropping queued navigation after an unexpected error.', error);
  }
}

// Test helper: clears the queued intent and its retry timer cleanly.
export function __resetPendingNavigationForTests(): void {
  dropPendingNavigation();
}

// Runs one forward-navigation call safely: success clears any stale intent, not-ready queues the latest intent.
function attemptSafeNavigation(
  routerLike: NavigationRouterLike | null | undefined,
  execute: PendingNavigationIntent['execute'],
): boolean {
  // Without a router-like object there is nothing to call now or later.
  if (!routerLike) return false;

  try {
    // Call the real router method.
    execute(routerLike);
    dropPendingNavigation();
    return true;
  } catch (error) {
    if (isExpoRouterNotReadyError(error)) {
      // Router not mounted yet: keep only this latest intent and retry briefly.
      queuePendingNavigation(routerLike, execute);
      return false;
    }

    // Any other error keeps the original behaviour and throws to the caller.
    throw error;
  }
}

// Safe `router.navigate`: queues the latest intent while the imperative router is unbound.
export function safeRouterNavigate(routerLike: NavigationRouterLike | null | undefined, href: any): boolean {
  return attemptSafeNavigation(routerLike, (router) => {
    if (typeof router.navigate !== 'function') throw new TypeError('router.navigate is not available');
    router.navigate(href);
  });
}

// Safe `router.push`: queues the latest intent while the imperative router is unbound.
export function safeRouterPush(routerLike: NavigationRouterLike | null | undefined, href: any): boolean {
  return attemptSafeNavigation(routerLike, (router) => {
    if (typeof router.push !== 'function') throw new TypeError('router.push is not available');
    router.push(href);
  });
}

// Safe `router.replace`: queues the latest intent while the imperative router is unbound.
export function safeRouterReplace(routerLike: NavigationRouterLike | null | undefined, href: any): boolean {
  return attemptSafeNavigation(routerLike, (router) => {
    if (typeof router.replace !== 'function') throw new TypeError('router.replace is not available');
    router.replace(href);
  });
}

// Safe `router.dismiss`: queues the latest intent while the imperative router is unbound.
export function safeRouterDismiss(routerLike: NavigationRouterLike | null | undefined, count?: number): boolean {
  return attemptSafeNavigation(routerLike, (router) => {
    if (typeof router.dismiss !== 'function') throw new TypeError('router.dismiss is not available');
    router.dismiss(count);
  });
}

// Safe `router.dismissTo`: queues the latest intent while the imperative router is unbound.
export function safeRouterDismissTo(routerLike: NavigationRouterLike | null | undefined, href: any): boolean {
  return attemptSafeNavigation(routerLike, (router) => {
    if (typeof router.dismissTo !== 'function') throw new TypeError('router.dismissTo is not available');
    router.dismissTo(href);
  });
}

// Safe `router.setParams`: while the router is unbound the stale params are dropped cleanly, never queued.
export function safeRouterSetParams(routerLike: NavigationRouterLike | null | undefined, params: Record<string, any>): boolean {
  // Without a router-like object there is nothing to call.
  if (!routerLike) return false;

  try {
    // Call the real router method.
    if (typeof routerLike.setParams !== 'function') throw new TypeError('router.setParams is not available');
    routerLike.setParams(params);
    return true;
  } catch (error) {
    if (isExpoRouterNotReadyError(error)) return false;
    throw error;
  }
}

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
  // The safe replace also covers the unbound-router case by queueing the intent.
  safeRouterReplace(router, fallbackHref);
}

// Holds the cancel function for any currently queued back navigation so rapid taps coalesce.
let cancelPendingBackNavigation: (() => void) | null = null;

// If the OS suspends interactions (app backgrounded or blurred), cancel any pending back pop.
registerInteractionLifecycleHandler(phase => {
  if (phase === 'suspend') {
    cancelPendingBackNavigation?.();
    cancelPendingBackNavigation = null;
    // A suspended app also drops any queued forward-navigation intent and its retry timer.
    dropPendingNavigation();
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
