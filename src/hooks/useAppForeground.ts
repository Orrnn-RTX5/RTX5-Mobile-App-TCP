// ============================================================================
// FILE: useAppForeground.ts
//
// WHAT THIS FILE DOES (in simple words):
// Tells any screen or component whether the app is currently open on screen
// ("in the foreground" -> true) or minimised / switched away ("in the
// background" -> false).
//
// WHY IT IS DONE THIS WAY:
// Instead of every screen creating its own native phone listener (which wastes
// memory and slows things down), the whole app uses ONE shared listener in
// `interactionLifecycle`, and this hook lets any screen read from that single
// shared listener.
// ============================================================================

// React's built-in hook for connecting a component to a state store that lives outside React.
import { useSyncExternalStore } from 'react';

// The single app-wide tracker that watches whether the app is in the foreground or background.
import { interactionLifecycle } from '../utils/interactionLifecycle';

/** Share the root AppState binding instead of adding one native listener per screen. */
// Custom hook that returns `true` when the app is in the foreground and `false` when in the background.
export function useAppForeground() {
  // Subscribe this component to `interactionLifecycle` so React re-renders it whenever foreground state changes.
  return useSyncExternalStore(
    // 1st argument (subscribe): registers React's listener function and returns an unsubscribe cleanup function.
    interactionLifecycle.register,

    // 2nd argument (getSnapshot): reads the current `true`/`false` foreground value on the device.
    interactionLifecycle.isForeground,

    // 3rd argument (getServerSnapshot): reads the initial `true`/`false` value during server or static rendering.
    interactionLifecycle.isForeground,
  );
}
