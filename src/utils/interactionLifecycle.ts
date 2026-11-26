/**
 * ============================================================================
 * FILE: src/utils/interactionLifecycle.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file coordinates native app interaction lifecycle events (`suspend` and
 * `resume`) across the entire app using a single shared native `AppState`
 * subscription.
 *
 * Why this matters for the UI:
 * When a user is mid-press on a button or opening a sheet/modal and the OS
 * interrupts the app (e.g., pulling down the Android notification shade, opening
 * the app switcher, or backgrounding the app), touch-up events can be swallowed
 * by the OS. Subscribing UI controls (`FastPressable`, `afterVisualFrame`,
 * `navigation`, launch controllers) to `interactionLifecycle` lets them reset
 * stuck pressed states or cancel pending transitions without remounting screens.
 * ============================================================================
 */

// Phase emitted when the app's touch interaction state is suspended or resumed.
export type InteractionLifecyclePhase = 'suspend' | 'resume';

// Callback signature for components/utilities that subscribe to interaction phase changes.
type LifecycleHandler = (phase: InteractionLifecyclePhase) => void;

/** One native subscription resets transient interaction state without remounting screens. */
export function createInteractionLifecycle() {
  // Set of registered listener callbacks to notify on 'suspend' or 'resume'.
  const handlers = new Set<LifecycleHandler>();

  // Whether touch/gesture interactions are currently active (not blurred or backgrounded).
  let active = true;

  // Whether the app is still in the foreground (true even during a native Android dialog blur).
  let foreground = true;

  // Monotonically increasing counter incremented on every state transition.
  let epoch = 0;

  return {
    // Returns true if normal screen touch interactions are active.
    isActive: () => active,

    // Returns true if the app is in the foreground (not in background/inactive AppState).
    isForeground: () => foreground,

    // Returns the current transition epoch counter.
    getEpoch: () => epoch,

    // Registers a listener for 'suspend'/'resume' transitions and returns an unsubscribe function.
    register: (handler: LifecycleHandler) => {
      handlers.add(handler);
      return () => { handlers.delete(handler); };
    },

    // Updates the active/foreground flags and notifies all registered handlers if changed.
    setActive: (nextActive: boolean, nextForeground = nextActive) => {
      // Ignore duplicate transitions where neither active nor foreground changed.
      if (active === nextActive && foreground === nextForeground) return;
      foreground = nextForeground;
      active = nextActive;
      epoch++;
      const phase = active ? 'resume' : 'suspend';

      // Notify each subscriber inside a try/catch so one broken handler cannot block others.
      handlers.forEach(handler => {
        try { handler(phase); }
        catch (error) { console.error('[InteractionLifecycle] Recovery failed', error); }
      });
    },
  };
}

// Shared singleton interaction lifecycle controller used across the app.
export const interactionLifecycle = createInteractionLifecycle();

// Convenience export for subscribing a callback to the singleton lifecycle controller.
export const registerInteractionLifecycleHandler = interactionLifecycle.register;

// Minimal structural type matching React Native's `AppState` module for easy testing.
type NativeLifecycleSource = {
  currentState: string | null;
  addEventListener: (event: 'change' | 'blur' | 'focus', listener: (state?: string) => void) => { remove: () => void };
};

// Connects a native `AppState` source to the `interactionLifecycle` controller and returns a cleanup function.
export function bindNativeInteractionLifecycle(
  platform: string,
  source: NativeLifecycleSource,
  lifecycle = interactionLifecycle,
): () => void {
  // Web does not use native AppState blur/background gesture recovery.
  if (platform === 'web') return () => {};

  // Track whether this binding has been disposed so late native events are ignored.
  let disposed = false;

  // Synchronize the lifecycle controller with the given AppState string.
  const sync = (state?: string | null) => {
    if (disposed || !state || state === 'unknown') return;
    // On iOS, 'inactive' fires transiently for Face ID, Control Center, Notification
    // Center, system alerts, share sheets, and Home-indicator peeks. Suspend in-flight
    // gestures (`active = false`) so cancelled touches reset, but keep `foreground = true`
    // so foreground taps (FastPressable / tabs) and screens/charts are never torn down
    // or blocked until iOS actually transitions to 'background'.
    if (platform === 'ios' && state === 'inactive') {
      lifecycle.setActive(false, true);
      return;
    }
    lifecycle.setActive(state === 'active');
  };

  // Subscribe to standard AppState 'change' events ('active', 'background', 'inactive').
  const subscriptions = [source.addEventListener('change', sync)];
  if (platform === 'android') {
    // Android's notification shade/app switcher can cancel touches without
    // changing AppState. Recover those blur/focus cycles too.
    subscriptions.push(source.addEventListener('blur', () => {
      // Native dialogs can blur the Activity while their own controls remain
      // in the foreground. Reset interrupted gestures without disabling them.
      if (!disposed) lifecycle.setActive(false, source.currentState !== 'background' && source.currentState !== 'inactive');
    }));

    // When the Android Activity regains window focus while AppState is 'active', resume interactions.
    subscriptions.push(source.addEventListener('focus', () => {
      if (!disposed && source.currentState === 'active') lifecycle.setActive(true);
    }));
  }

  // Apply the initial AppState immediately upon binding.
  sync(source.currentState);

  // Return a cleanup function that marks the binding disposed and removes all native listeners.
  return () => {
    disposed = true;
    subscriptions.forEach(subscription => subscription.remove());
  };
}
