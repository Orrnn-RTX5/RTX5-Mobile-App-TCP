/**
 * ============================================================================
 * FILE: src/utils/interactionLifecycle.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `interactionLifecycle.ts` to verify that native app lifecycle
 * transitions (backgrounding, resuming, Android window blur/focus from dialogs
 * or notification shade pull-downs) cleanly suspend and resume transient gesture
 * and press states without leaking event listeners or crashing if one handler fails.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the interaction lifecycle factory and native binding helper under test.
import { bindNativeInteractionLifecycle, createInteractionLifecycle } from './interactionLifecycle';

// Helper that creates a fake React Native AppState event source for deterministic testing.
function nativeSource(initial: string | null = 'active') {
  // Map of event type ('change' | 'blur' | 'focus') to active listener sets.
  const listeners = new Map<string, Set<(state?: string) => void>>();

  // Array of removed listeners so tests can simulate late/stale native events after disposal.
  const retired: Array<(state?: string) => void> = [];

  // Build and return the mock native lifecycle source object.
  const source = {
    // Current AppState string ('active', 'background', 'inactive', 'unknown', or null).
    currentState: initial,

    // Subscribe a listener to an AppState event and return a subscription with `.remove()`.
    addEventListener: (event: 'change' | 'blur' | 'focus', listener: (state?: string) => void) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set); set.add(listener);

      return { remove: () => { set.delete(listener); retired.push(listener); } };
    },

    // Emit a fake AppState event to all currently registered listeners for that event type.
    emit: (event: 'change' | 'blur' | 'focus', state?: string) => {
      if (event === 'change') source.currentState = state ?? null;
      listeners.get(event)?.forEach(listener => listener(state));
    },

    // Invoke all previously removed listeners to verify disposed handlers ignore late events.
    lateEvents: () => retired.forEach(listener => listener('active')),

    // Compute the total number of active listeners across all event types.
    get listenerCount() { return Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0); },
  };

  return source;
}

// Test 1: Stress-test 1,000 background/resume cycles to ensure no listener leaks or duplicate edge transitions.
test('1,000 background/resume cycles reset interactions exactly once per edge without accumulating listeners', () => {
  // Create a fresh lifecycle controller and mock native source.
  const lifecycle = createInteractionLifecycle();
  const source = nativeSource();

  // Record every 'suspend' and 'resume' phase notification in order.
  const events: string[] = [];
  const unregister = lifecycle.register(phase => { events.push(phase); });

  // Bind the lifecycle controller to the mock source as an Android platform.
  const dispose = bindNativeInteractionLifecycle('android', source, lifecycle);
  try {
    // Android binds 3 listeners: 'change', 'blur', and 'focus'.
    assert.equal(source.listenerCount, 3);

    // Run 1,000 full suspend + resume cycles with redundant events on each edge.
    for (let index = 0; index < 1_000; index++) {
      source.emit('change', 'inactive'); source.emit('blur'); source.emit('change', 'background');
      assert.equal(lifecycle.isActive(), false);
      source.emit('focus');
      assert.equal(lifecycle.isActive(), false, 'focus must not resume a still-backgrounded app');
      source.emit('change', 'active'); source.emit('focus'); source.emit('change', 'active');
      assert.equal(lifecycle.isActive(), true);
    }

    // Verify exactly 2,000 transitions fired (1,000 'suspend' + 1,000 'resume').
    assert.equal(events.length, 2_000);
    assert.deepEqual(events.slice(0, 4), ['suspend', 'resume', 'suspend', 'resume']);

    // Verify no extra listeners accumulated during the 1,000 cycles.
    assert.equal(source.listenerCount, 3);

    // Unregister the phase listener and confirm subsequent events do not invoke it.
    unregister();
    source.emit('blur'); source.emit('focus');
    assert.equal(events.length, 2_000);
  } finally { unregister(); dispose(); }

  // After disposal, all native subscriptions must be removed and late events ignored.
  assert.equal(source.listenerCount, 0);
  source.lateEvents();
  assert.equal(events.length, 2_000);
});

// Test 2: Verify Android window blur/focus cycles emit suspend/resume even when AppState stays 'active'.
test('Android blur/focus recovers cancelled gestures even when AppState stays active', () => {
  const lifecycle = createInteractionLifecycle();
  const source = nativeSource();
  const events: string[] = [];
  const unregister = lifecycle.register(phase => { events.push(phase); });
  const dispose = bindNativeInteractionLifecycle('android', source, lifecycle);
  try {
    // Emit duplicate blur and focus events while currentState remains 'active'.
    source.emit('blur'); source.emit('blur'); source.emit('focus'); source.emit('focus');

    // Verify deduplicated ['suspend', 'resume'] phases were emitted.
    assert.deepEqual(events, ['suspend', 'resume']);
    assert.equal(source.currentState, 'active');
  } finally { unregister(); dispose(); }
});

// Test 3: Verify an Android native dialog blur suspends gestures while keeping `isForeground()` true until actually backgrounded.
test('an Android native dialog blur resets gestures without disabling foreground dialog buttons', () => {
  const lifecycle = createInteractionLifecycle();
  const source = nativeSource();
  const dispose = bindNativeInteractionLifecycle('android', source, lifecycle);
  const events: string[] = [];
  const unregister = lifecycle.register(phase => { events.push(phase); });
  try {
    // Blurring the activity (e.g., native permission dialog) sets active=false but keeps foreground=true.
    source.emit('blur');
    assert.equal(lifecycle.isActive(), false);
    assert.equal(lifecycle.isForeground(), true, 'Activity focus loss does not mean a foreground modal is backgrounded');

    // Transitioning to 'background' sets foreground=false and emits another suspend notification.
    source.emit('change', 'background');
    assert.equal(lifecycle.isForeground(), false);
    assert.deepEqual(events, ['suspend', 'suspend'], 'actual backgrounding must also cancel work begun inside a blurred foreground modal');

    // Returning to active + focus restores foreground=true.
    source.emit('change', 'active'); source.emit('focus');
    assert.equal(lifecycle.isForeground(), true);
  } finally { unregister(); dispose(); }
});

// Test 4: Verify unknown initial AppState and web platform stay active, while native background startup starts paused.
test('unknown startup and web do not suppress interactions; background native startup is paused', () => {
  // Check both null and 'unknown' initial states on iOS.
  for (const initial of [null, 'unknown']) {
    const lifecycle = createInteractionLifecycle();
    const source = nativeSource(initial);
    const dispose = bindNativeInteractionLifecycle('ios', source, lifecycle);
    assert.equal(lifecycle.isActive(), true);
    dispose(); assert.equal(source.listenerCount, 0);
  }

  // Verify web ignores native AppState 'background' and attaches zero native listeners.
  const lifecycle = createInteractionLifecycle();
  const source = nativeSource('background');
  const disposeWeb = bindNativeInteractionLifecycle('web', source, lifecycle);
  assert.equal(lifecycle.isActive(), true); assert.equal(source.listenerCount, 0); disposeWeb();

  // Verify native iOS starting in 'background' immediately pauses the lifecycle and stays paused after disposal.
  const disposeNative = bindNativeInteractionLifecycle('ios', source, lifecycle);
  assert.equal(lifecycle.isActive(), false);
  disposeNative(); source.lateEvents();
  assert.equal(lifecycle.isActive(), false, 'disposed native listeners cannot revive a paused controller');
});

// Test 4b: Verify iOS transient 'inactive' (Face ID, Control Center, Notification Center, alerts) suspends active gestures while keeping `isForeground()` true until 'background'.
test('iOS transient inactive resets gestures without disabling foreground taps or tearing down foreground hooks', () => {
  const lifecycle = createInteractionLifecycle();
  const source = nativeSource('active');
  const events: string[] = [];
  const unregister = lifecycle.register(phase => { events.push(phase); });
  const dispose = bindNativeInteractionLifecycle('ios', source, lifecycle);
  try {
    source.emit('change', 'inactive');
    assert.equal(lifecycle.isActive(), false, 'iOS inactive must suspend in-flight gestures');
    assert.equal(lifecycle.isForeground(), true, 'iOS inactive must keep isForeground() true so taps and charts are not dropped');

    source.emit('change', 'active');
    assert.equal(lifecycle.isActive(), true);
    assert.equal(lifecycle.isForeground(), true);

    source.emit('change', 'inactive');
    source.emit('change', 'background');
    assert.equal(lifecycle.isActive(), false);
    assert.equal(lifecycle.isForeground(), false, 'actual iOS backgrounding must clear foreground');

    source.emit('change', 'active');
    assert.equal(lifecycle.isActive(), true);
    assert.equal(lifecycle.isForeground(), true);
    assert.deepEqual(events, ['suspend', 'resume', 'suspend', 'suspend', 'resume']);
  } finally { unregister(); dispose(); }
});

// Test 5: Verify an exception thrown by one registered handler does not block subsequent handlers from running.
test('one failed recovery handler cannot prevent other menus/buttons recovering', () => {
  const lifecycle = createInteractionLifecycle();
  const originalError = console.error;
  let errors = 0;

  // Stub console.error to count logged handler failures without polluting test output.
  console.error = () => { errors++; };
  const events: string[] = [];

  // Register a throwing handler followed by a healthy handler.
  lifecycle.register(() => { throw new Error('unmounted native host'); });
  lifecycle.register(phase => { events.push(phase); });
  try {
    // Trigger both suspend and resume transitions.
    lifecycle.setActive(false); lifecycle.setActive(true);

    // Verify the healthy handler still received both events and both errors were caught and logged.
    assert.deepEqual(events, ['suspend', 'resume']); assert.equal(errors, 2);
  } finally { console.error = originalError; }
});
