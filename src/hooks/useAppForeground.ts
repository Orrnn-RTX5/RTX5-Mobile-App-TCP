// =============================================================================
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
//
// Android background burst guard:
// The shared `interactionLifecycle` still flips to background at 0ms, so all
// non-React sockets, fetch gates and timer guards suspend instantly. Only the
// React snapshot published through this hook is delayed on Android: when the
// app goes to the background, React subscribers keep seeing `true` for 400ms.
// That stops dozens of screens from re-rendering in the same instant as the
// OS backgrounds the app (the 0ms background re-render storm). If the app
// comes back to the foreground within those 400ms, the pending `false` is
// cancelled and React never re-renders at all. Returning to the foreground
// (and every transition on iOS/web) is always published immediately at 0ms.
//
// New to this file? The deferred layer below is module-level state: one
// shared lifecycle handler, one pending timer, and a set of React listeners.
// ============================================================================

// React's built-in hook for connecting a component to a state store that lives outside React.
import { useSyncExternalStore } from 'react';

// Platform check: the 400ms React deferral only applies on Android.
import { Platform } from 'react-native';

// The single app-wide tracker that watches whether the app is in the foreground or background.
import { interactionLifecycle } from '../utils/interactionLifecycle';

// Delay (400ms) before publishing an Android background transition to React subscribers.
const ANDROID_BACKGROUND_REACT_DEFER_MS = 400;

// The React-visible foreground value. On Android this lags the lifecycle value
// by up to 400ms on the background edge only; everywhere else it matches.
let reactForeground = interactionLifecycle.isForeground();

// Pending Android background timer, or null when no deferral is in flight.
let androidBackgroundTimer: ReturnType<typeof setTimeout> | null = null;

// All React listeners registered through `useSyncExternalStore` subscribe calls.
const reactForegroundListeners = new Set<() => void>();

// Last lifecycle foreground value the deferred layer has reconciled against,
// so snapshot reads between transitions never restart the 400ms timer.
let lastSeenLifecycleForeground = reactForeground;

// Whether the single module-level lifecycle handler is attached.
let lifecycleHandlerAttached = false;

// Notify every React listener that the published snapshot may have changed.
const notifyReactForegroundListeners = () => {
  reactForegroundListeners.forEach((listener) => listener());
};

// Cancel a pending Android background publication, if one is scheduled.
const clearAndroidBackgroundTimer = () => {
  if (androidBackgroundTimer !== null) {
    clearTimeout(androidBackgroundTimer);
    androidBackgroundTimer = null;
  }
};

// Publish `false` to React subscribers. Only called from the Android timer
// after re-checking that the lifecycle is still in the background.
const publishBackgroundToReact = () => {
  androidBackgroundTimer = null;
  if (interactionLifecycle.isForeground() || reactForeground === false) {
    return;
  }
  reactForeground = false;
  notifyReactForegroundListeners();
};

// Reconcile the React-visible value with the current lifecycle value.
// `notify` is true when called from the lifecycle handler (a real transition)
// and false when called from a snapshot read (no listener may be notified
// mid-render; the scheduled timer notifies later instead).
const syncReactForeground = (notify: boolean) => {
  const lifecycleForeground = interactionLifecycle.isForeground();
  const transitioned = lifecycleForeground !== lastSeenLifecycleForeground;
  lastSeenLifecycleForeground = lifecycleForeground;

  if (lifecycleForeground) {
    // Foreground returns are always immediate at 0ms on every platform, and
    // they cancel any pending Android background publication outright.
    clearAndroidBackgroundTimer();
    if (reactForeground !== true) {
      reactForeground = true;
      if (notify) {
        notifyReactForegroundListeners();
      }
    }
    return;
  }

  if (Platform?.OS !== 'android') {
    // iOS/web: publish the background transition immediately at 0ms, exactly
    // like the underlying lifecycle value.
    clearAndroidBackgroundTimer();
    if (reactForeground !== false) {
      reactForeground = false;
      if (notify) {
        notifyReactForegroundListeners();
      }
    }
    return;
  }

  // Android background edge: delay publishing `false` by 400ms so a brief
  // background blip never re-renders the screen tree at all. Only arm the
  // timer on the actual true -> false transition so repeated snapshot reads
  // cannot keep pushing the publication out.
  if (transitioned && reactForeground === true && androidBackgroundTimer === null) {
    androidBackgroundTimer = setTimeout(publishBackgroundToReact, ANDROID_BACKGROUND_REACT_DEFER_MS);
  }
};

// Attach the one module-level lifecycle handler that feeds the deferred layer.
const ensureLifecycleHandlerAttached = () => {
  if (lifecycleHandlerAttached || typeof interactionLifecycle.register !== 'function') {
    return;
  }
  lifecycleHandlerAttached = true;
  interactionLifecycle.register(() => {
    syncReactForeground(true);
  });
};

// Subscribe a React listener to deferred foreground changes.
const subscribeReactForeground = (listener: () => void) => {
  ensureLifecycleHandlerAttached();
  // Reconcile once on subscribe so a resume that happened while this layer
  // had no handler attached still publishes correctly.
  syncReactForeground(true);
  reactForegroundListeners.add(listener);
  return () => {
    reactForegroundListeners.delete(listener);
  };
};

// Read the React-visible foreground snapshot for `useSyncExternalStore`.
const getReactForegroundSnapshot = (): boolean => {
  syncReactForeground(false);
  return reactForeground;
};

// Attach the shared lifecycle handler eagerly so background transitions are
// tracked (and their timers armed) even before the first React subscriber.
ensureLifecycleHandlerAttached();

/** Share the root AppState binding instead of adding one native listener per screen. */
// Custom hook that returns `true` when the app is in the foreground and `false` when in the background.
// On Android the `false` edge is published 400ms late; the `true` edge is instant.
export function useAppForeground() {
  // Subscribe this component to the deferred React snapshot layer so React
  // re-renders it when the published foreground value changes. The underlying
  // lifecycle itself still flips at 0ms for every non-React consumer.
  return useSyncExternalStore(
    // 1st argument (subscribe): registers React's listener function and returns an unsubscribe cleanup function.
    subscribeReactForeground,

    // 2nd argument (getSnapshot): reads the current React-visible foreground value.
    getReactForegroundSnapshot,

    // 3rd argument (getServerSnapshot): reads the initial value during server or static rendering.
    getReactForegroundSnapshot,
  );
}
