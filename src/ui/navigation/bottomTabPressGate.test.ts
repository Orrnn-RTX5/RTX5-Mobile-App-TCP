// ============================================================================
// FILE: src/ui/navigation/bottomTabPressGate.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `createBottomTabPressGate` (`bottomTabPressGate.ts`).
//   Verifies that a single touch gesture activates only once (on touch-down,
//   ignoring duplicate press-in and finger-release events), rapid consecutive
//   tab taps are never throttled, standalone accessibility/keyboard clicks
//   work without a cooldown, cancelled touches do not block the next tap, and
//   app background/foreground lifecycle epoch changes reset interrupted touches.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Gesture deduplication gate factory under test.
import { createBottomTabPressGate } from './bottomTabPressGate';

// Fast-tab visual controller factory and route names used to test combined gate + visual switching.
import { createFastTabVisualController, FAST_TAB_ROUTE_NAMES } from './fastTabVisualController';

// Test 1: Verifies that within one touch gesture, only the first `claimPressIn()` returns `true`
// and subsequent `claimPressIn()` or `claimPress(release)` calls return `false`.
test('touch-down activates once despite duplicate press-in and release callbacks', () => {
  // Create a fresh press gate instance.
  const gate = createBottomTabPressGate();

  // Shared synthetic release event object.
  const release = {};

  // Start a new physical touch gesture (`onTouchStart`).
  gate.beginGesture();

  // First press-in claim succeeds (`true`).
  assert.equal(gate.claimPressIn(), true);

  // Duplicate press-in claim within the same gesture is rejected (`false`).
  assert.equal(gate.claimPressIn(), false);

  // Finger release (`onPress`) after an already-activated press-in is rejected (`false`).
  assert.equal(gate.claimPress(release), false);

  // Duplicate delivery of the same release event object is also rejected (`false`).
  assert.equal(gate.claimPress(release), false);
});

// Test 2: Verifies that every tab tap (including rapid A -> B -> A return taps) reveals synchronously on touch-down.
test('every tab reveals synchronously, including immediate A to B to A return taps', () => {
  // Create one press gate per tab route, matching how `FastTabBarButton` instances work.
  const gates = Object.fromEntries(FAST_TAB_ROUTE_NAMES.map((route) => [route, createBottomTabPressGate()]));

  // Create an isolated visual controller instance.
  const controller = createFastTabVisualController();

  // Record the sequence of revealed tab routes.
  const revealed: string[] = [];

  // Register a visual applier that appends each revealed route to `revealed`.
  controller.registerVisualApplier((route) => { if (route) revealed.push(route); });

  // Walk through all 5 tabs plus an immediate `quotes -> chart -> quotes` back-and-forth sequence.
  for (const route of [...FAST_TAB_ROUTE_NAMES, 'quotes', 'chart', 'quotes'] as const) {
    // Look up the press gate for `route`.
    const gate = gates[route];

    // Simulate `onTouchStart` beginning the gesture.
    gate.beginGesture();

    // Verify `claimPressIn()` succeeds on touch-down.
    assert.equal(gate.claimPressIn(), true);

    // Trigger the visual switch synchronously during touch-down.
    const revision = controller.show(route, false);

    // Verify the target route became visible immediately before finger release.
    assert.equal(revealed.at(-1), route, 'the visible scene changes during touch-down');

    // Verify finger release (`claimPress`) does not re-trigger activation.
    assert.equal(gate.claimPress({}), false, 'finger release must not activate again');

    // Confirm the revision as if navigation completed.
    controller.confirm(revision);
  }

  // Verify the exact full sequence of revealed routes matches every tap in order.
  assert.deepEqual(revealed, [...FAST_TAB_ROUTE_NAMES, 'quotes', 'chart', 'quotes']);
});

// Test 3: Verifies that standalone `claimPress` calls (accessibility/web clicks without `onTouchStart`) succeed immediately after a touch gesture.
test('accessibility clicks remain available after touch gestures without a cooldown', () => {
  // Create a fresh press gate instance.
  const gate = createBottomTabPressGate();

  // Run a complete touch gesture (`beginGesture` -> `claimPressIn` -> `claimPress`).
  gate.beginGesture();
  gate.claimPressIn();
  gate.claimPress({});

  // Verify standalone `claimPress({})` calls (accessibility clicks) now return `true` with no cooldown delay.
  assert.equal(gate.claimPress({}), true);
  assert.equal(gate.claimPress({}), true);

  // Verify a keyboard/responder `claimPressIn()` starts a new pressed gesture (`true`) and suppresses its paired `claimPress({})` (`false`).
  assert.equal(gate.claimPressIn(), true, 'keyboard press-in starts a new gesture');
  assert.equal(gate.claimPress({}), false);
});

// Test 4: Verifies that if a gesture is cancelled by the OS before `claimPress` runs, the next `beginGesture()` resets the gate cleanly.
test('a cancelled press cannot suppress the next physical touch', () => {
  // Create a fresh press gate instance.
  const gate = createBottomTabPressGate();

  // Start first touch and claim press-in, then simulate OS cancellation (no `claimPress` call).
  gate.beginGesture();
  gate.claimPressIn();

  // Start the next physical touch gesture.
  gate.beginGesture();

  // Verify the new touch's `claimPressIn()` succeeds and its paired `claimPress({})` is deduplicated.
  assert.equal(gate.claimPressIn(), true);
  assert.equal(gate.claimPress({}), false);
});

// Test 5: Verifies that an app background/foreground lifecycle epoch change resets a stuck `'pressed'` state
// so a subsequent accessibility click (which has no `beginGesture`) is not swallowed.
test('a lifecycle change resets an interrupted gesture before an accessibility click without touch-start', () => {
  // Simulated lifecycle epoch counter.
  let epoch = 0;

  // Create a press gate reading `epoch`.
  const gate = createBottomTabPressGate(() => epoch);

  // Enter `'pressed'` phase without a subsequent release (interrupted by app backgrounding).
  gate.claimPressIn();

  // Advance epoch by 2 (simulating app suspend + resume).
  epoch += 2; // background followed by foreground

  // Verify a standalone accessibility click (`claimPress({})`) recovers from the interrupted gesture and returns `true`.
  assert.equal(gate.claimPress({}), true);

  // Verify normal press-in and release deduplication continues to work afterward.
  assert.equal(gate.claimPressIn(), true);
  assert.equal(gate.claimPress({}), false, 'ordinary release deduplication still applies');
});
