// ============================================================================
// FILE: src/state/providers/nativeQueryFocus.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `bindNativeQueryFocus` in `nativeQueryFocus.ts`.
//   Verifies the pure lifecycle logic across four scenarios:
//     1. Foreground/Background Transitions: `'background'` and `'inactive'`
//        pause React Query focus (`isFocused() === false`), and `'active'`
//        restores it (`isFocused() === true`).
//     2. Background Startup & Idempotent Disposal: Launching in `'background'`
//        immediately pauses focus; calling `dispose()` multiple times removes
//        the listener only once, restores default focus, and ignores late
//        native events emitted after disposal.
//     3. Transient `null` / `'unknown'` States: A `null` boot state does not
//        block initial queries, and an `'unknown'` event while backgrounded
//        does not falsely wake a hidden app.
//     4. Web Platform No-Op: On `'web'`, `bindNativeQueryFocus` leaves
//        `focusManager` untouched and registers zero native listeners.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Real `focusManager` singleton from TanStack React Query.
import { focusManager } from '@tanstack/react-query';

// Function under test that bridges native `AppState` to `focusManager`.
import { bindNativeQueryFocus } from './nativeQueryFocus';

// Test helper: creates a controllable fake `NativeAppState` emitter with subscription/removal counters.
function source(currentState: string | null) {
  // Stores the most recently registered `'change'` callback.
  let listener: ((state: string) => void) | undefined;

  // Counts how many times `addEventListener` was called.
  let subscriptions = 0;

  // Counts how many times the returned subscription's `.remove()` was called.
  let removals = 0;

  return {
    // Initial `AppState.currentState` value read on bind.
    currentState,

    // Mock `AppState.addEventListener('change', callback)` implementation.
    addEventListener: (_event: 'change', callback: (state: string) => void) => {
      listener = callback;
      subscriptions += 1;

      // Return a subscription handle that increments `removals` when disposed.
      return { remove: () => { removals += 1; } };
    },

    // Keep the callback to exercise a queued native event after disposal.
    emit: (state: string) => listener?.(state),

    // Returns the current subscription and removal counts for assertions.
    counts: () => ({ subscriptions, removals }),
  };
}

// Reset `focusManager` back to its default state (`undefined`) after every test.
test.afterEach(() => focusManager.setFocused(undefined));

// Test 1: Transitioning to `'background'` or `'inactive'` pauses React Query, and `'active'` resumes it.
test('native background/inactive states pause Query polling and foreground restores it', () => {
  // Simulate Android starting in the foreground (`'active'`).
  const state = source('active');
  const dispose = bindNativeQueryFocus('android', state, focusManager);
  try {
    // Initial `'active'` state marks Query as focused.
    assert.equal(focusManager.isFocused(), true);

    // Moving to `'background'` pauses Query focus.
    state.emit('background');
    assert.equal(focusManager.isFocused(), false);

    // Moving to `'inactive'` (e.g., OS transition/shade) keeps Query unfocused.
    state.emit('inactive');
    assert.equal(focusManager.isFocused(), false);

    // Returning to `'active'` restores Query focus.
    state.emit('active');
    assert.equal(focusManager.isFocused(), true);

    // Exactly one native listener was registered and none removed yet.
    assert.deepEqual(state.counts(), { subscriptions: 1, removals: 0 });
  } finally { dispose(); }
});

// Test 2: Launching in `'background'` pauses immediately, and `dispose()` is idempotent and blocks late events.
test('background startup is paused immediately and disposed listeners cannot change focus', () => {
  // Simulate iOS launching directly in `'background'` (e.g., background fetch/push).
  const state = source('background');
  const dispose = bindNativeQueryFocus('ios', state, focusManager);

  // Query focus is paused right away before any events are emitted.
  assert.equal(focusManager.isFocused(), false);

  // Call `dispose()` twice to verify idempotent cleanup.
  dispose();
  dispose();

  // Disposal clears the manual override (`setFocused(undefined)`), returning `isFocused()` to `true`.
  assert.equal(focusManager.isFocused(), true);

  // Simulate a late/queued native `'background'` event arriving after disposal.
  state.emit('background');

  // Disposed listener must ignore the late event and leave `isFocused()` as `true`.
  assert.equal(focusManager.isFocused(), true);

  // Subscription was added once and removed only once despite two `dispose()` calls.
  assert.deepEqual(state.counts(), { subscriptions: 1, removals: 1 });
});

// Test 3: `null` initial state does not block startup queries, and `'unknown'` does not wake a backgrounded app.
test('unknown native state does not block initial queries or wake an already hidden app', () => {
  // Simulate Android booting with a transient `null` `currentState`.
  const state = source(null);
  const dispose = bindNativeQueryFocus('android', state, focusManager);
  try {
    // `null` is ignored so initial startup queries remain allowed (`isFocused() === true`).
    assert.equal(focusManager.isFocused(), true);

    // Transition app to `'background'`, pausing Query focus.
    state.emit('background');

    // Emit a transient `'unknown'` state while backgrounded.
    state.emit('unknown');

    // Query must remain paused (`false`) rather than waking up on `'unknown'`.
    assert.equal(focusManager.isFocused(), false);

    // Concrete `'active'` event resumes Query focus.
    state.emit('active');
    assert.equal(focusManager.isFocused(), true);
  } finally { dispose(); }
});

// Test 4: On `'web'`, `bindNativeQueryFocus` is a complete no-op so browser visibility handling remains intact.
test('web preserves its existing visibility manager and adds no native listener', () => {
  // Pre-set `focusManager` to `false` to simulate a hidden browser tab.
  focusManager.setFocused(false);
  const state = source('active');
  const dispose = bindNativeQueryFocus('web', state, focusManager);

  // Initial `'active'` `appState` is ignored on `'web'`.
  assert.equal(focusManager.isFocused(), false);

  // Emitting `'active'` and calling `dispose()` are also no-ops on `'web'`.
  state.emit('active');
  dispose();
  assert.equal(focusManager.isFocused(), false);

  // Zero native listeners were subscribed or removed.
  assert.deepEqual(state.counts(), { subscriptions: 0, removals: 0 });
});
