// ============================================================================
// FILE: src/ui/navigation/commitFastTabPress.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `commitFastTabPress` (`commitFastTabPress.ts`) against a
//   real `@react-navigation/routers` `TabRouter`. Verifies:
//     1. Rapid A -> B -> A return taps read live `TabRouter` focus instead of
//        stale render-time closures and dispatch the return navigation.
//     2. Same-tab taps confirm focus without dispatching a redundant action,
//        clearing the temporary optimistic visual route so later Back presses
//        work normally.
//     3. Prevented `tabPress` events (`event.preventDefault()`) immediately
//        restore the actual visible scene without dispatching.
//     4. If a `tabPress` event listener initiates a newer tab switch during
//        `emit`, the superseded press aborts its navigation dispatch.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Real React Navigation `TabRouter` and action type used to test live state transitions.
import { TabRouter, type NavigationAction } from '@react-navigation/routers';

// Function under test that commits a deferred tab press to React Navigation.
import { commitFastTabPress } from './commitFastTabPress';

// Fast-tab visual controller utilities used to verify optimistic scene state and recovery.
import { clearFastTabVisual, fastTabVisualController, showFastTabVisual } from './fastTabVisualController';

// Creates an in-memory `TabRouter` navigation harness with inspectable focus, dispatch count, and `tabPress` event interception.
function createNavigator() {
  // Initialize a `TabRouter` starting on `'quotes'`.
  const router = TabRouter({ initialRouteName: 'quotes', backBehavior: 'firstRoute' });

  // Static route configuration for the 4 test tabs.
  const options = { routeNames: ['quotes', 'chart', 'history', 'settings'], routeParamList: {}, routeGetIdList: {} };

  // Current live navigation state managed by `router`.
  let state = router.getInitialState(options);

  // Whether `tabPress` events should report `defaultPrevented: true`.
  let prevented = false;

  // Number of `navigation.dispatch(...)` calls executed.
  let dispatches = 0;

  // Optional side-effect hook invoked during `navigation.emit(...)`.
  let onEmit = () => {};

  // Minimal `TabPressNavigation` implementation backed by `router` and `state`.
  const navigation = {
    getState: () => state,
    emit: (event: { type: string; target?: string }) => {
      onEmit();
      return { ...event, defaultPrevented: prevented, preventDefault() { prevented = true; } };
    },
    dispatch: (action: NavigationAction) => {
      dispatches++;
      const next = router.getStateForAction(state, action as Parameters<typeof router.getStateForAction>[1], options);
      if (next) state = router.getRehydratedState(next, options);
    },
  };

  // Return the navigation helper and test inspection utilities.
  return {
    navigation: navigation as Parameters<typeof commitFastTabPress>[0],
    route: (name: string) => state.routes.find(route => route.name === name)!,
    get focused() { return state.routes[state.index].name; },
    get dispatches() { return dispatches; },
    prevent: () => { prevented = true; },
    onEmit: (action: () => void) => { onEmit = action; },
  };
}

// Test 1: Verifies that rapid return taps (`quotes -> chart -> quotes`) read live router state and dispatch back to `'quotes'`.
test('rapid return taps read current TabRouter focus and reconcile the optimistic scene', () => {
  // Create a fresh navigator starting on `'quotes'`.
  const host = createNavigator();
  fastTabVisualController.setActualRouteName('quotes');
  try {
    // Capture the `'quotes'` route object while `'quotes'` is initially focused.
    const originalQuotesRoute = host.route('quotes'); // captured while Quotes was focused

    // Optimistically reveal `'chart'` and commit the press.
    const chart = showFastTabVisual('chart');
    assert.equal(commitFastTabPress(host.navigation, host.route('chart'), chart), true);
    assert.equal(host.focused, 'chart');

    // Immediately tap back to `'quotes'` using `originalQuotesRoute` before React re-renders.
    const quotes = showFastTabVisual('quotes');
    commitFastTabPress(host.navigation, originalQuotesRoute, quotes);

    // Verify `commitFastTabPress` read live focus (`'chart'`), dispatched back to `'quotes'`, and cleared the optimistic route.
    assert.equal(host.focused, 'quotes', 'the callback must dispatch even if Quotes was focused when it rendered');
    assert.equal(host.dispatches, 2);
    assert.equal(fastTabVisualController.getSnapshot().routeName, null);
  } finally { clearFastTabVisual(); }
});

// Test 2: Verifies that tapping the already-focused tab skips `dispatch` but still clears the optimistic visual route.
test('same-tab taps confirm focus without dispatch, so a later Back can change the scene', () => {
  // Create a fresh navigator starting on `'quotes'`.
  const host = createNavigator();
  fastTabVisualController.setActualRouteName('quotes');
  try {
    // Tap the already-focused `'quotes'` tab.
    const revision = showFastTabVisual('quotes');
    commitFastTabPress(host.navigation, host.route('quotes'), revision);

    // Verify no navigation action was dispatched, yet the optimistic visual snapshot was cleared (`routeName === null`).
    assert.equal(host.dispatches, 0);
    assert.equal(fastTabVisualController.getSnapshot().routeName, null);

    // Simulate a subsequent programmatic/Back route change to `'history'` and verify visual appliers receive `'history'`.
    fastTabVisualController.setActualRouteName('history');
    const scenes: string[] = [];
    const unregister = fastTabVisualController.registerVisualApplier(route => scenes.push(route));
    assert.deepEqual(scenes, ['history']);
    unregister();
  } finally { clearFastTabVisual(); }
});

// Test 3: Verifies that when a `tabPress` listener prevents default, `commitFastTabPress` restores the real scene immediately.
test('prevented tab presses restore the real scene immediately', () => {
  // Create a fresh navigator starting on `'quotes'`.
  const host = createNavigator();
  fastTabVisualController.setActualRouteName('quotes');
  const scenes: string[] = [];
  const unregister = fastTabVisualController.registerVisualApplier(route => scenes.push(route));
  try {
    // Configure `navigation.emit` to prevent default on `tabPress`.
    host.prevent();

    // Optimistically reveal `'chart'`, then attempt to commit.
    const revision = showFastTabVisual('chart');
    assert.equal(commitFastTabPress(host.navigation, host.route('chart'), revision), false);

    // Verify no dispatch occurred, focus remained on `'quotes'`, and the visual scene reverted to `'quotes'`.
    assert.equal(host.dispatches, 0);
    assert.equal(host.focused, 'quotes');
    assert.equal(scenes.at(-1), 'quotes');
    assert.equal(fastTabVisualController.getSnapshot().routeName, null);
  } finally { unregister(); clearFastTabVisual(); }
});

// Test 4: Verifies that if a `tabPress` listener triggers a newer visual selection during `emit`, the older press aborts.
test('a newer selection made by a tab listener supersedes the older dispatch', () => {
  // Create a fresh navigator starting on `'quotes'`.
  const host = createNavigator();
  fastTabVisualController.setActualRouteName('quotes');
  try {
    // Start an optimistic switch to `'chart'`.
    const revision = showFastTabVisual('chart');

    // During `navigation.emit`, simulate a listener switching to `'history'` (incrementing the controller revision).
    host.onEmit(() => { showFastTabVisual('history'); });

    // Verify the `'chart'` commit returns `false`, does not dispatch, and leaves `'history'` as the active visual route.
    assert.equal(commitFastTabPress(host.navigation, host.route('chart'), revision), false);
    assert.equal(host.dispatches, 0);
    assert.equal(fastTabVisualController.getSnapshot().routeName, 'history');
  } finally { clearFastTabVisual(); }
});
