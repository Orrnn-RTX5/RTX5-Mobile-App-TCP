// ============================================================================
// FILE: src/state/providers/nativeQueryFocus.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Pure logical bridge that connects React Native's `AppState` lifecycle
//   (`'active'`, `'background'`, `'inactive'`, `'unknown'`) to TanStack React
//   Query's `focusManager`:
//     1. Web Bypass: On `'web'`, returns a no-op cleanup function immediately
//        so TanStack Query's built-in browser `visibilitychange` listener stays
//        in control.
//     2. Native Focus Sync: On `'ios'` and `'android'`, marks React Query as
//        focused (`setFocused(true)`) only when `AppState` is `'active'`, and
//        unfocused (`setFocused(false)`) when `'background'` or `'inactive'`
//        so backgrounded apps pause query polling and retry timers.
//     3. Safe Startup & Disposal: Ignores transient `null` or `'unknown'`
//        states so startup queries are not falsely paused and hidden apps are
//        not falsely woken; on cleanup, removes the native listener once and
//        resets `setFocused(undefined)`.
// ============================================================================

// Minimal structural contract for React Native's `AppState` module (kept framework-agnostic for unit tests).
type NativeAppState = {
  // Current lifecycle state string (`'active'`, `'background'`, `'inactive'`, `'unknown'`, or `null` during boot).
  currentState: string | null;

  // Subscribes `listener` to `'change'` events and returns a subscription handle with `.remove()`.
  addEventListener: (event: 'change', listener: (state: string) => void) => { remove: () => void };
};

// Minimal structural contract for TanStack Query's `focusManager`.
type QueryFocusManager = {
  // Sets or clears (`undefined`) the manual focus state inside React Query.
  setFocused: (focused?: boolean) => void;
};

/** Connect native app visibility to Query's polling/retry lifecycle. */
export function bindNativeQueryFocus(
  // Runtime platform identifier (`'ios'`, `'android'`, `'web'`, etc.).
  platform: string,

  // Native `AppState` source providing current state and `'change'` events.
  appState: NativeAppState,

  // React Query `focusManager` receiving focus updates.
  manager: QueryFocusManager,
): () => void {
  // TanStack's browser visibility listener remains authoritative on web.
  if (platform === 'web') return () => {};

  // Guard flag that prevents late/queued native events from mutating focus after cleanup.
  let disposed = false;

  // Evaluates a native `AppState` value and forwards concrete foreground/background state to `manager`.
  const updateFocus = (state: string | null) => {
    // React Native can briefly have no initial state. Wait for a concrete
    // lifecycle event rather than marking a visible startup as backgrounded.
    if (disposed || !state || state === 'unknown') return;

    // On iOS, transient 'inactive' transitions (alerts, Face ID, Control Center,
    // notification banners) keep the app visible on screen; ignore them so they
    // do not flip focusManager to false and trigger a focus-refetch storm when dismissed.
    if (platform === 'ios' && state === 'inactive') return;

    // On iOS only true 'background' pauses Query focus; on Android only 'active' is focused.
    manager.setFocused(platform === 'ios' ? state !== 'background' : state === 'active');
  };

  // Subscribe to subsequent native `AppState` transitions.
  const subscription = appState.addEventListener('change', updateFocus);

  // Synchronize immediately with the initial `currentState` (e.g., if launched in background).
  updateFocus(appState.currentState);

  // Return an idempotent cleanup function to unbind the listener and release the focus override.
  return () => {
    // Ignore repeated `dispose()` calls.
    if (disposed) return;

    // Mark as disposed before removing the subscription so any in-flight callback becomes a no-op.
    disposed = true;

    // Unregister the native `AppState` listener.
    subscription.remove();

    // Release the native override when this provider is replaced/disposed.
    manager.setFocused(undefined);
  };
}
