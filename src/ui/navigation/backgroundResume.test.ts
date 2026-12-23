// ============================================================================
// FILE: src/ui/navigation/backgroundResume.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit test verifying that backgrounding and resuming the app preserves
//   correct native touch ownership and tab icon visibility on the retained
//   bottom-tab views, cancels any interrupted in-flight tab/back navigation
//   timers, and allows subsequent tab taps to work normally.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Synchronous file reader used to extract production code fragments for isolated evaluation.
import { readFileSync } from 'node:fs';

// Node's built-in test runner.
import test from 'node:test';

// VM sandbox runner used to execute transpiled production snippets against deterministic mocks.
import { runInNewContext } from 'node:vm';

// TypeScript compiler API used to transpile TSX/TS snippets into plain JavaScript at test time.
import ts from 'typescript';

// Global app foreground/background interaction lifecycle controller.
import { interactionLifecycle } from '../../utils/interactionLifecycle';

// Helper that schedules a back-navigation callback after the next visual frame paints.
import { scheduleBackNavigationAfterVisualFrame } from '../../utils/navigation';

// Fast-tab route names, visual controller singleton, and post-frame navigation scheduler.
import { FAST_TAB_ROUTE_NAMES, fastTabVisualController, scheduleFastTabNavigation } from './fastTabVisualController';

// Extracts a substring from the source file at `path` starting at `from` and ending before `until`.
const fragment = (path: string, from: string, until: string) => {
  // Read the full UTF-8 source text of the file.
  const source = readFileSync(path, 'utf8');

  // Locate the start and end marker indices in the source file.
  const start = source.indexOf(from); const end = source.indexOf(until, start);

  // Assert that both markers exist and appear in the expected order.
  assert.ok(start >= 0 && end > start);

  // Return the extracted source code slice.
  return source.slice(start, end);
};

// Transpiles a TypeScript source snippet to ES2020 JavaScript and executes it inside `context`.
const evaluate = (source: string, context: object) => runInNewContext(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText, context);

// Test: Verifies that resuming from background forcibly reapplies native scene `pointerEvents` and tab icon `opacity`
// even when the JS route cache hasn't changed, drops interrupted navigation callbacks, and accepts new tab taps.
test('resume restores retained scene touch ownership despite unchanged route caches, then tab taps still work', async () => {
  // Save the original global `requestAnimationFrame` function so we can restore it in `finally`.
  const originalFrame = globalThis.requestAnimationFrame;

  // Queue of captured animation frame callbacks for manual deterministic flushing.
  const frames: FrameRequestCallback[] = [];

  // Override `requestAnimationFrame` to enqueue callbacks into `frames` and return a 1-based frame ID.
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };

  // Create mock native scene layer refs for all 5 tabs; initially only `'quotes'` receives touches (`'auto'`).
  const layers = Object.fromEntries(FAST_TAB_ROUTE_NAMES.map(route => [route, {
    props: { pointerEvents: route === 'quotes' ? 'auto' : 'none' } as Record<string, unknown>,

    // Mock `setNativeProps` that mutates `this.props` in place so assertions can inspect native writes.
    setNativeProps(props: object) { Object.assign(this.props, props); },
  }]));

  // Extract and evaluate the production `applyNativeVisualRouteNow` function from `FastTabNavigator.tsx`.
  const scene = evaluate(fragment('src/ui/navigation/FastTabNavigator.tsx', 'const applyNativeVisualRouteNow = useCallback', '  const previousFocusedRouteKeyRef') + '\napplyNativeVisualRouteNow;', {
    useCallback: (callback: unknown) => callback, nativeVisualRouteRef: { current: 'quotes' },
    routesRef: { current: FAST_TAB_ROUTE_NAMES.map(route => ({ name: route, key: `${route}-key` })) },
    committedRouteKeysRef: { current: new Set(FAST_TAB_ROUTE_NAMES.map(route => `${route}-key`)) },
    layerRefs: { current: layers }, styles: {}, FAST_TAB_ROUTE_NAMES,
  }) as (route: typeof FAST_TAB_ROUTE_NAMES[number], force?: boolean) => void;

  // Extract and evaluate the production `applyVisualRoute` icon/label opacity applier from `app/(tabs)/_layout.tsx` for each tab.
  const icons = FAST_TAB_ROUTE_NAMES.map(routeName => {
    // Track the simulated native opacity of this tab button's active layer (1 for `'quotes'`, 0 for others).
    const active = { opacity: routeName === 'quotes' ? 1 : 0 };

    // Evaluate `applyVisualRoute` bound to this `routeName` and mock native layer refs.
    const apply = evaluate(fragment('app/(tabs)/_layout.tsx', 'const applyVisualRoute = useCallback', '  useLayoutEffect') + '\napplyVisualRoute;', {
      useCallback: (callback: unknown) => callback, routeName, inlineLabels: false, styles: {},
      appliedActiveRef: { current: routeName === 'quotes' },
      activeLayerRef: { current: { setNativeProps: (props: { style: Array<{ opacity?: number }> }) => { active.opacity = props.style.at(-1)!.opacity!; } } },
      inactiveLayerRef: { current: { setNativeProps() {} } },
    }) as (route: typeof FAST_TAB_ROUTE_NAMES[number], force?: boolean) => void;

    // Return the evaluated applier, its observable `active` opacity state, and its `routeName`.
    return { apply, active, routeName };
  });

  // Mark the interaction lifecycle as foreground/active before starting the test loop.
  interactionLifecycle.setActive(true);

  // Seed `'quotes'` as the committed actual route name in the visual controller.
  fastTabVisualController.setActualRouteName('quotes');

  // Register the scene native-layer applier with the controller.
  const unregisterScene = fastTabVisualController.registerVisualApplier(scene);

  // Register all 5 tab-bar icon opacity appliers with the controller.
  const unregisterIcons = icons.map(icon => fastTabVisualController.registerSidebarChromeApplier(icon.apply));

  // Counter tracking whether any interrupted navigation callback erroneously executes after backgrounding.
  let staleCommits = 0;
  try {
    // Run 100 suspend/resume cycles to verify deterministic recovery across repeated transitions.
    for (let cycle = 0; cycle < 100; cycle++) {
      // Reset the actual route to `'quotes'` at the start of each cycle.
      fastTabVisualController.setActualRouteName('quotes');

      // Simulate an optimistic touch-down on the `'chart'` tab right before the app goes to background.
      const revision = fastTabVisualController.show('chart');

      // Schedule a post-frame tab navigation commit that should be cancelled when backgrounded.
      scheduleFastTabNavigation(revision, () => { staleCommits++; });

      // Schedule a post-frame back navigation callback that should also be cancelled when backgrounded.
      scheduleBackNavigationAfterVisualFrame(() => { staleCommits++; });

      // Simulate the OS moving the app to the background (`suspend`).
      interactionLifecycle.setActive(false);

      // Emulate retained native view properties being corrupted/reset by the OS on view reattachment.
      for (const layer of Object.values(layers)) layer.props.pointerEvents = 'auto';
      layers.quotes.props.pointerEvents = 'none';
      icons.forEach(icon => { icon.active.opacity = 0; });

      // Simulate the app returning to the foreground (`resume`), which triggers `fastTabVisualController.reapply()`.
      interactionLifecycle.setActive(true);

      // Verify that only the `'quotes'` scene layer has `pointerEvents: 'auto'` and all others have `'none'`.
      for (const route of FAST_TAB_ROUTE_NAMES) assert.equal(layers[route].props.pointerEvents, route === 'quotes' ? 'auto' : 'none');

      // Verify that only the `'quotes'` tab icon has active opacity `1` and all others have `0`.
      for (const icon of icons) assert.equal(icon.active.opacity, icon.routeName === 'quotes' ? 1 : 0);

      // Simulate a new tap on `'history'` after resuming to the foreground.
      fastTabVisualController.show('history');

      // Verify the `'history'` scene immediately receives touch ownership (`'auto'`) during the touch turn.
      assert.equal(layers.history.props.pointerEvents, 'auto', 'a new tap reveals the destination in its touch turn');

      // Verify the outgoing `'quotes'` scene immediately loses touch ownership (`'none'`).
      assert.equal(layers.quotes.props.pointerEvents, 'none');

      // Commit `'history'` as the actual route at the end of the cycle.
      fastTabVisualController.setActualRouteName('history');
    }

    // Flush all queued animation frame callbacks.
    frames.forEach(frame => frame(0));

    // Wait past the 250ms fallback timeout window of `scheduleAfterVisualFrame`.
    await new Promise(resolve => setTimeout(resolve, 280));

    // Verify that zero interrupted navigation callbacks executed after backgrounding.
    assert.equal(staleCommits, 0, 'navigation from the interrupted touch cannot execute after returning');

    // Verify that no temporary optimistic route remains pending.
    assert.equal(fastTabVisualController.getSnapshot().routeName, null);
  } finally {
    // Clean up registered scene and icon appliers.
    unregisterScene(); unregisterIcons.forEach(unregister => unregister());

    // Reset interaction lifecycle state to clean foreground defaults.
    interactionLifecycle.setActive(false); interactionLifecycle.setActive(true);

    // Restore the original global `requestAnimationFrame`.
    globalThis.requestAnimationFrame = originalFrame;
  }
});
