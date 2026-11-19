// ============================================================================
// FILE: src/ui/navigation/bottomTabInteraction.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for the bottom-tab bar interaction pipeline (`FastTabBarButton`,
//   `FastTabVisualItem`, and `applyNativeVisualRouteNow`). Verifies:
//     1. Touch-start reveals the target tab scene once regardless of responder
//        event ordering (`onPressIn` vs `onTouchStart`).
//     2. Disabled buttons ignore presses while accessibility clicks work.
//     3. Backgrounded app state blocks tab presses until foregrounded.
//     4. Web clicks use standard `onPress` link handling.
//     5. Optional Chart candle prefetching runs in idle time and is cancelled
//        if superseded by a newer tab tap.
//     6. Native `setNativeProps` updates only touch the outgoing and incoming
//        tabs and never repeat work when React Navigation catches up.
//     7. Pending tab commits always use the latest rendered navigator instance.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Synchronous file reader used to load production source files.
import { readFileSync } from 'node:fs';

// Path resolver used to locate source files relative to the workspace root.
import { resolve } from 'node:path';

// VM sandbox runner used to evaluate transpiled production components with mocked globals.
import { runInNewContext } from 'node:vm';

// Node's built-in test runner.
import test from 'node:test';

// TypeScript compiler API used to transpile TSX fragments into executable JavaScript.
import ts from 'typescript';

// Factory that creates the per-button gesture deduplication gate.
import { createBottomTabPressGate } from './bottomTabPressGate';

// Global foreground/background interaction lifecycle controller.
import { interactionLifecycle } from '../../utils/interactionLifecycle';

// Valid tab route names and union type from the fast-tab visual controller.
import { FAST_TAB_ROUTE_NAMES, type FastTabRouteName } from './fastTabVisualController';

// Read the full source code of the bottom tabs layout file.
const tabs = readFileSync(resolve(process.cwd(), 'app/(tabs)/_layout.tsx'), 'utf8');

// Read the full source code of the custom fast tab navigator file.
const navigator = readFileSync(resolve(process.cwd(), 'src/ui/navigation/FastTabNavigator.tsx'), 'utf8');

// Slices `source` from `start` up to `end`, asserting that both markers are present.
const fragment = (source: string, start: string, end: string) => {
  // Find the starting index of the target code block.
  const from = source.indexOf(start);

  // Find the ending index after `from`.
  const until = source.indexOf(end, from);

  // Fail fast if either marker is missing in the source file.
  assert.ok(from >= 0 && until > from, `missing navigation fragment: ${start}`);

  // Return the extracted source slice.
  return source.slice(from, until);
};

// Transpiles a TypeScript/TSX snippet and evaluates it inside `context`.
const evaluate = (source: string, context: Record<string, unknown>) => runInNewContext(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
}).outputText, context);

// Run the production handlers against deterministic native/frame hosts. This
// checks event order and native writes without requiring an Android runtime.
function createButtons(os = 'android', sessionRequired = false) {
  // Monotonically increasing visual revision counter.
  let revision = 0;

  // Ordered list of route names revealed via `showFastTabVisual`.
  const reveals: string[] = [];

  // Queue of scheduled route-commit callbacks waiting for the next visual frame.
  const commits: Array<() => void> = [];

  // Queue of scheduled idle callbacks (such as Chart history prefetching).
  const idle: Array<() => void> = [];

  // Count of committed React Navigation `onPress` calls.
  let navigations = 0;

  // Count of executed Chart history prefetches.
  let prefetches = 0;

  // Count of demo/guest trade auth requests.
  let authRequests = 0;

  // Evaluate `FastTabBarButton` from `app/(tabs)/_layout.tsx` with mocked dependencies.
  const Button = evaluate(fragment(tabs, 'const FastTabBarButton = memo', 'const GlobalActionSheetHost') + '\nFastTabBarButton;', {
    memo: (component: unknown) => component,
    useRef: (value: unknown) => ({ current: value }),
    useContext: () => null, FastTabPressNavigationContext: {},
    useCallback: (callback: unknown) => callback,
    createBottomTabPressGate, interactionLifecycle,
    Platform: { OS: os },
    PlatformPressable: 'PlatformPressable', FastTabVisualItem: 'FastTabVisualItem',
    React: { createElement: (_type: unknown, props: unknown) => props },
    showFastTabVisual: (route: string) => { reveals.push(route); return ++revision; },
    useUIState: { getState: () => ({ hideActionSheet() {} }) },
    requestOrrnnDemoTradeAuth: () => { authRequests++; return sessionRequired; },
    scheduleFastTabNavigation: (requested: number, action: () => void) => commits.push(() => { if (requested === revision) action(); }),
    TAB_BAR_NAVIGATION_SETTLE_DELAY_MS: 0,
    scheduleIdleWork: (action: () => void) => idle.push(action),
    fastTabVisualController: { getSnapshot: () => ({ revision }) },
    useUserPreferences: { getState: () => ({ chartSymbol: 'EURUSD', chartTimeframe: 'M1' }) },
    prefetchChartSelectionHistory: () => { prefetches++; },
  }) as (props: Record<string, unknown>) => Record<string, (event: object) => void>;

  // Return a factory to instantiate a tab button plus inspection arrays/getters.
  return {
    button: (routeName: FastTabRouteName, disabled = false) => Button({ routeName, disabled, onPress: () => { navigations++; } }),
    reveals, commits, idle,
    get navigations() { return navigations; },
    get prefetches() { return prefetches; },
    get authRequests() { return authRequests; },
  };
}

// Test 1: Verifies that `onTouchStart` reveals the target tab once whether `onPressIn` arrives before or after `onTouchStart`.
test('native touch-start reveals once regardless of responder event ordering', () => {
  // Test both mobile operating systems.
  for (const os of ['android', 'ios']) {
    // Test both responder orderings (`onPressIn` before `onTouchStart` vs after).
    for (const pressInFirst of [false, true]) {
      // Create a fresh button test harness for `os`.
      const host = createButtons(os);

      // Instantiate the `'history'` tab button.
      const button = host.button('history');

      // Shared synthetic touch/press event object.
      const event = {};

      // Optionally fire `onPressIn` before `onTouchStart`.
      if (pressInFirst) button.onPressIn(event);

      // Fire raw `onTouchStart`.
      button.onTouchStart(event);

      // Verify the `'history'` scene was revealed immediately on touch-down.
      assert.deepEqual(host.reveals, ['history'], 'the retained scene must reveal before any frame or finger release');

      // Complete the rest of the press gesture lifecycle (`onPressIn`, `onPressOut`, `onPress`).
      button.onPressIn(event);
      button.onPressOut(event);
      button.onPress(event);

      // Verify only one navigation commit was scheduled and has not run until the frame flushes.
      assert.equal(host.commits.length, 1);
      assert.equal(host.navigations, 0);

      // Flush the scheduled post-frame navigation commit.
      host.commits.shift()!();

      // Verify the navigation callback ran once.
      assert.equal(host.navigations, 1);

      // A cancelled gesture has no release; the next physical touch still works.
      button.onTouchStart({});
      button.onTouchStart({});

      // Verify both subsequent `onTouchStart` gestures revealed the tab.
      assert.equal(host.reveals.length, 3);
    }
  }
});

// Test 2: Verifies that a disabled button performs no work, while an enabled button supports standalone `onPress` clicks.
test('disabled taps do no navigation work and accessibility clicks remain available', () => {
  // Create a fresh test harness.
  const host = createButtons();

  // Create a disabled `'settings'` tab button.
  const disabled = host.button('settings', true);

  // Fire touch-start, press-in, and press on the disabled button.
  disabled.onTouchStart({}); disabled.onPressIn({}); disabled.onPress({});

  // Verify nothing was revealed or scheduled.
  assert.equal(host.reveals.length, 0);
  assert.equal(host.commits.length, 0);

  // Create an enabled `'settings'` tab button.
  const accessible = host.button('settings');

  // Trigger a standalone `onPress` (as sent by screen readers / keyboard navigation without `onTouchStart`).
  accessible.onPress({});

  // Verify the `'settings'` tab revealed and scheduled its navigation commit.
  assert.deepEqual(host.reveals, ['settings']);
  host.commits.shift()!();
  assert.equal(host.navigations, 1);
});

// Test 3: Verifies that touch/press events while the app is backgrounded are ignored, and foregrounding restores `onPress`.
test('background tab events cannot navigate, and the first foreground accessibility click is accepted', () => {
  // Create a fresh test harness and `'history'` button.
  const host = createButtons();
  const button = host.button('history');
  try {
    // Mark the app as backgrounded.
    interactionLifecycle.setActive(false);

    // Attempt touch-start and press while backgrounded.
    button.onTouchStart({}); button.onPress({});

    // Verify no visual reveal or navigation commit occurred.
    assert.equal(host.reveals.length, 0);
    assert.equal(host.commits.length, 0);

    // Return the app to the foreground.
    interactionLifecycle.setActive(true);

    // Trigger an accessibility `onPress` in the foreground.
    button.onPress({});

    // Verify the reveal and navigation commit succeed.
    assert.deepEqual(host.reveals, ['history']);
    host.commits.shift()!();
    assert.equal(host.navigations, 1);
  } finally { interactionLifecycle.setActive(true); }
});

// Test 4: Verifies that on Web, `onTouchStart` and `onPressIn` do not bypass `PlatformPressable`'s `onPress` link handling.
test('web press-in does not bypass PlatformPressable link handling and guest Trade stays gated', () => {
  // Create a web button harness.
  const web = createButtons('web');
  const button = web.button('quotes');

  // Fire `onTouchStart` and `onPressIn` on Web.
  button.onTouchStart({}); button.onPressIn({});

  // Verify Web waits for `onPress` so modifier keys / link semantics stay intact.
  assert.equal(web.reveals.length, 0);

  // Fire `onPress` on Web and verify it reveals `'quotes'`.
  button.onPress({});
  assert.deepEqual(web.reveals, ['quotes']);

  // Test native guest Trade behavior.
  const native = createButtons('android', true);
  native.button('trade').onTouchStart({});
  assert.equal(native.authRequests, 1);
  assert.equal(native.reveals.length, 0);
  assert.equal(native.commits.length, 0);
});

// Test 5: Verifies guest vs signed-in behavior on Trade and History tabs across platforms.
test('guest Trade and History tabs request login before revealing account pages', () => {
  for (const os of ['android', 'ios', 'web']) {
    for (const route of ['trade', 'history'] as const) {
      const host = createButtons(os, true);
      host.button(route).onPress({});
      assert.equal(host.authRequests, 1);
      assert.equal(host.reveals.length, 0);
      assert.equal(host.commits.length, 0);
      const signedIn = createButtons(os, false);
      signedIn.button(route).onPress({});
      assert.deepEqual(signedIn.reveals, [route]);
    }
  }
});

// Test 6: Verifies that tapping Chart commits navigation before prefetching, and a newer tap cancels the pending Chart prefetch.
test('Chart prefetch cannot block the route commit or run after a newer tab tap', () => {
  // Create a button harness and `'chart'` button.
  const host = createButtons();
  const chart = host.button('chart');

  // Tap the Chart button.
  chart.onTouchStart({});

  // Flush the route commit callback.
  host.commits.shift()!();

  // Verify navigation committed while prefetch has not yet run (still queued in `idle`).
  assert.equal(host.navigations, 1);
  assert.equal(host.prefetches, 0);

  // Tap `'quotes'` before the idle callback runs, advancing `revision`.
  host.button('quotes').onTouchStart({});

  // Flush the queued idle callback from the earlier Chart tap.
  host.idle.shift()!();

  // Verify the superseded Chart prefetch was skipped because `revision` changed.
  assert.equal(host.prefetches, 0, 'a superseded Chart tap must not start optional hidden work');

  // Tap `'chart'` again and stay on `'chart'`.
  chart.onTouchStart({});
  host.commits.at(-1)!();
  host.idle.shift()!();

  // Verify the idle prefetch now executes.
  assert.equal(host.prefetches, 1);
});

// Test 7: Verifies that switching tabs only updates the outgoing and incoming buttons/scenes and skips redundant writes on route adoption.
test('tab selection updates only the incoming/outgoing chrome and never repeats scene adoption', () => {
  // Counter tracking total native `setNativeProps` calls across all 5 tab buttons.
  let chromeWrites = 0;

  // Evaluate `applyVisualRoute` from `app/(tabs)/_layout.tsx` for each of the 5 tab routes.
  const chrome = FAST_TAB_ROUTE_NAMES.map(routeName => evaluate(
    fragment(tabs, 'const applyVisualRoute = useCallback', '  useLayoutEffect') + '\napplyVisualRoute;', {
      routeName, inlineLabels: false, appliedActiveRef: { current: null }, styles: {},
      useCallback: (callback: unknown) => callback,
      activeLayerRef: { current: { setNativeProps() { chromeWrites++; } } },
      inactiveLayerRef: { current: { setNativeProps() { chromeWrites++; } } },
    },
  ) as (routeName: FastTabRouteName) => void);

  // Initialize all 5 tab buttons with `'quotes'` active.
  chrome.forEach(apply => apply('quotes'));

  // Reset write counter after initial setup.
  chromeWrites = 0;

  // Switch across `'chart'`, `'settings'`, `'history'`, and `'quotes'`.
  for (const route of ['chart', 'settings', 'history', 'quotes'] as const) {
    const before = chromeWrites;

    // Apply the new visual route to all 5 buttons (simulating touch-down).
    chrome.forEach(apply => apply(route));

    // Only the outgoing button (2 layers) and incoming button (2 layers) should write = 4 native calls.
    assert.equal(chromeWrites - before, 4, 'only two buttons should receive their two opacity updates');

    // Re-apply the same visual route (simulating React Navigation route adoption catching up).
    chrome.forEach(apply => apply(route));

    // Verify 0 additional native writes occurred on route adoption.
    assert.equal(chromeWrites - before, 4, 'route adoption must not repaint unchanged chrome');
  }

  // Track the exact order of scene layer `setNativeProps` writes.
  const sceneWrites: string[] = [];

  // Evaluate `applyNativeVisualRouteNow` from `FastTabNavigator.tsx`.
  const scene = evaluate(fragment(navigator, 'const applyNativeVisualRouteNow = useCallback', '  const previousFocusedRouteKeyRef') + '\napplyNativeVisualRouteNow;', {
    nativeVisualRouteRef: { current: 'quotes' }, styles: {},
    layerRefs: { current: Object.fromEntries(FAST_TAB_ROUTE_NAMES.map(route => [route, { setNativeProps() { sceneWrites.push(route); } }])) },
    useCallback: (callback: unknown) => callback,
  }) as (routeName: FastTabRouteName) => void;

  // Switch to `'chart'` ( plus duplicate adoption call), then `'settings'` (plus duplicate adoption call).
  scene('chart'); scene('chart'); scene('settings'); scene('settings');

  // Verify destination is revealed before outgoing scene is hidden (`'chart'` then `'quotes'`, `'settings'` then `'chart'`).
  assert.deepEqual(sceneWrites, ['chart', 'quotes', 'settings', 'chart'], 'each handoff reveals before hiding and adoption does no further writes');
});

// Test 8: Verifies that `useLayoutEffect` in `FastTabVisualItem` avoids redundant native writes when React focus matches,
// but immediately restores a pending optimistic selection if React repaints with older focus.
test('focus adoption avoids redundant chrome writes while a pending rapid tap survives a React repaint', () => {
  // Ref tracking the last applied active boolean for the `'chart'` tab button.
  const appliedActiveRef = { current: null as boolean | null };

  // Count of native `setNativeProps` calls on the `'chart'` button's layers.
  let writes = 0;

  // Evaluate `applyVisualRoute` for `'chart'`.
  const applyVisualRoute = evaluate(fragment(tabs, 'const applyVisualRoute = useCallback', '  useLayoutEffect') + '\napplyVisualRoute;', {
    routeName: 'chart', inlineLabels: false, appliedActiveRef, styles: {},
    useCallback: (callback: unknown) => callback,
    activeLayerRef: { current: { setNativeProps() { writes++; } } },
    inactiveLayerRef: { current: { setNativeProps() { writes++; } } },
  }) as (routeName: FastTabRouteName) => void;

  // Helper that simulates a React commit of `FastTabVisualItem` with a given `initiallyActive` prop while `'chart'` is selected in the controller.
  const repaint = (initiallyActive: boolean) => evaluate(fragment(tabs, '  useLayoutEffect(() => {', '  const renderPresentation'), {
    initiallyActive, activeColor: 'green', inactiveColor: 'grey', appliedActiveRef, applyVisualRoute,
    useLayoutEffect: (effect: () => unknown) => effect(),
    registerFastTabSidebarChromeApplier: (apply: (route: FastTabRouteName) => void) => { apply('chart'); return () => {}; },
  });

  // Repaint with `initiallyActive = true` (already matching `'chart'`).
  repaint(true);
  assert.equal(writes, 0, 'React focus already matches the selected native button');

  // Repaint with `initiallyActive = false` (simulating a stale React render while `'chart'` is optimistically active).
  repaint(false);
  assert.equal(writes, 2, 'a React repaint with older focus must restore the latest optimistic selection');

  // Repaint again once React catches up (`initiallyActive = true`).
  repaint(true);
  assert.equal(writes, 2, 'catching up must not send another native opacity update');
});

// Test 9: Verifies that if React re-renders `FastTabBarButton` with a new `navigation` context value between
// `onTouchStart` and the scheduled post-frame commit, the commit uses the latest `navigation` object.
test('a pending tab press commits with the navigator supplied by the latest render', () => {
  // Persistent ref array simulating React's `useRef` across re-renders.
  const refs: Array<{ current: unknown }> = [];
  let cursor = 0;

  // Current value returned by `useContext(FastTabPressNavigationContext)`.
  let navigation: object | null = null;

  // Captured post-frame callback scheduled by `scheduleFastTabNavigation`.
  let pending: (() => void) | undefined;

  // Recorded `navigation` objects passed into `commitFastTabPress`.
  const calls: object[] = [];

  // Evaluate `FastTabBarButton` with persistent refs across renders.
  const Button = evaluate(fragment(tabs, 'const FastTabBarButton = memo', 'const GlobalActionSheetHost') + '\nFastTabBarButton;', {
    memo: (component: unknown) => component,
    useRef: (value: unknown) => refs[cursor++] ?? (refs[cursor - 1] = { current: value }),
    useContext: () => navigation, FastTabPressNavigationContext: {},
    useCallback: (callback: unknown) => callback,
    createBottomTabPressGate, interactionLifecycle, Platform: { OS: 'android' },
    PlatformPressable: 'PlatformPressable', FastTabVisualItem: 'FastTabVisualItem',
    React: { createElement: (_type: unknown, props: unknown) => props },
    showFastTabVisual: () => 1,
    useUIState: { getState: () => ({ hideActionSheet() {} }) },
    requestOrrnnDemoTradeAuth: () => false,
    scheduleFastTabNavigation: (_revision: number, action: () => void) => { pending = action; },
    TAB_BAR_NAVIGATION_SETTLE_DELAY_MS: 0,
    commitFastTabPress: (helpers: object) => { calls.push(helpers); return true; },
  }) as (props: Record<string, unknown>) => Record<string, (event: object) => void>;

  // Helper to simulate rendering `FastTabBarButton`.
  const render = () => {
    cursor = 0;
    return Button({ routeName: 'history', routeKey: 'history-key', onPress: () => { throw new Error('stale standard callback'); } });
  };

  // Initial render with an `'old'` navigation object, followed by touch-down.
  navigation = { name: 'old' };
  render().onTouchStart({});

  // Re-render with a `'new'` navigation object before `pending` runs.
  navigation = { name: 'new' };
  render();

  // Execute the scheduled post-frame commit.
  pending!();

  // Verify `commitFastTabPress` received the `'new'` navigation object from the latest render.
  assert.deepEqual(calls, [navigation]);
});
