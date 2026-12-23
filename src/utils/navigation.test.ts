/**
 * ============================================================================
 * FILE: src/utils/navigation.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests the navigation helpers in `navigation.ts` (`safeRouterBack`
 * and `scheduleBackNavigationAfterVisualFrame`) AND enforces two codebase-wide
 * UI navigation contracts across `app/` and `src/features/`:
 *   1. No screen calls `router.back()` directly (all screens must use
 *      `safeRouterBack` so deep links or root states gracefully fall back).
 *   2. Every visible `arrow-back` icon button activates on press-in or
 *      touch-start (`activateOnPressIn` / `activateOnTouchStart`) for instant
 *      touch response.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import filesystem helpers to recursively scan `.ts` and `.tsx` source files.
import { readdirSync, readFileSync, statSync } from 'node:fs';

// Import resolve to construct absolute paths from the project root.
import { resolve } from 'node:path';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the navigation helpers under test.
import {
  __resetPendingNavigationForTests,
  flushPendingNavigation,
  isExpoRouterNotReadyError,
  safeRouterBack,
  safeRouterDismiss,
  safeRouterDismissTo,
  safeRouterNavigate,
  safeRouterPush,
  safeRouterReplace,
  safeRouterSetParams,
  scheduleBackNavigationAfterVisualFrame,
} from './navigation';

// Import the shared interaction lifecycle so one test can fire the `suspend` phase.
import { interactionLifecycle } from './interactionLifecycle';

// Recursively collects all `.ts` and `.tsx` relative file paths inside `dir`.
const collectSourceFiles = (dir: string): string[] => {
  const absoluteDir = resolve(process.cwd(), dir);

  return readdirSync(absoluteDir).flatMap((entry) => {
    const absoluteEntry = resolve(absoluteDir, entry);
    const relativeEntry = `${dir}/${entry}`.replace(/\\/g, '/');
    if (statSync(absoluteEntry).isDirectory()) {
      return collectSourceFiles(relativeEntry);
    }

    return /\.(ts|tsx)$/.test(entry) ? [relativeEntry] : [];
  });
};

// Test 1: Verify `safeRouterBack` calls `router.back()` when `canGoBack()` returns true.
test('safeRouterBack dispatches back only when a previous route exists', () => {
  const calls: string[] = [];
  safeRouterBack(
    {
      canGoBack: () => true,
      back: () => calls.push('back'),
      replace: (href) => calls.push(`replace:${href}`),
    },
    '/(tabs)/chart',
  );

  assert.deepEqual(calls, ['back']);
});

// Test 2: Verify `safeRouterBack` calls `router.replace(fallbackHref)` when `canGoBack()` returns false.
test('safeRouterBack replaces with fallback when no navigator can handle go back', () => {
  const calls: string[] = [];
  safeRouterBack(
    {
      canGoBack: () => false,
      back: () => calls.push('back'),
      replace: (href) => calls.push(`replace:${href}`),
    },
    '/(tabs)/chart',
  );

  assert.deepEqual(calls, ['replace:/(tabs)/chart']);
});

// Test 3: Verify no file in `app/` or `src/features/` calls `router.back()` directly.
test('feature screens do not dispatch router.back directly', () => {
  const offenders = ['app', 'src/features']
    .flatMap(collectSourceFiles)
    .filter((file) => readFileSync(resolve(process.cwd(), file), 'utf8').includes('router.back()'));

  assert.deepEqual(offenders, []);
});

// Test 4: Verify every `<Ionicons name="arrow-back">` button has `activateOnPressIn` or `activateOnTouchStart`.
test('visible arrow-back controls start navigation on press-in', () => {
  const offenders = ['app', 'src/features']
    .flatMap(collectSourceFiles)
    .flatMap((file) => {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');

      return [...source.matchAll(/<Ionicons\s+name=["']arrow-back["']/g)]
        .filter((match) => {
          const iconStart = match.index ?? -1;
          const fastPressableStart = source.lastIndexOf('<FastPressable', iconStart);
          const pressableStart = source.lastIndexOf('<Pressable', iconStart);
          const controlStart = Math.max(fastPressableStart, pressableStart);
          if (controlStart < 0) return true;
          const controlSource = source.slice(controlStart, iconStart);

          return !/\bactivateOnPressIn\b|\bactivateOnTouchStart\b/.test(controlSource);
        })
        .map((match) => {
          const line = source.slice(0, match.index ?? 0).split(/\r?\n/).length;
          return `${file}:${line}`;
        });
    });

  assert.deepEqual(offenders, []);
});

// Test 5: Verify `scheduleBackNavigationAfterVisualFrame` waits for one animation frame + macrotask before popping.
test('back navigation work starts only after the touch frame can paint', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  let frameCallback: (() => void) | null = null;

  // Stub global requestAnimationFrame to capture the frame callback manually.
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: () => void) => {
      frameCallback = callback;
      return 1;
    },
  });

  try {
    let calls = 0;
    scheduleBackNavigationAfterVisualFrame(() => {
      calls += 1;
    });

    // Action must not run synchronously before the frame fires.
    assert.equal(calls, 0);
    const runFrame = frameCallback as (() => void) | null;
    assert.ok(runFrame);

    // Firing the animation frame schedules a 0ms timeout; action still hasn't run synchronously.
    runFrame();
    assert.equal(calls, 0);

    // After the macrotask timer fires, the back navigation callback runs exactly once.
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
    assert.equal(calls, 1);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', originalDescriptor);
    } else {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    }
  }
});

// Test 6: Verify back navigation still runs via the 120ms fallback timer if `requestAnimationFrame` never fires, without running a second time if the frame arrives late.
test('Back recovers from an interrupted frame without running again on a late frame', async () => {
  const originalFrame = globalThis.requestAnimationFrame;
  let frame: FrameRequestCallback | undefined;
  globalThis.requestAnimationFrame = callback => { frame = callback; return 1; };
  try {
    let calls = 0;
    scheduleBackNavigationAfterVisualFrame(() => calls++);

    // Wait 130ms for the fallback timer in `scheduleAfterVisualFrame` to fire.
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(calls, 1, 'Back must not wait indefinitely for a native frame');

    // Deliver the late animation frame and confirm the action is not called a second time.
    frame?.(0);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(calls, 1);
  } finally {
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});

// Test 7: Verify rapid double-taps on Back before a paint cancel the earlier request so only one screen is popped.
test('repeated Back taps before a paint commit only the latest pending pop', async () => {
  const originalFrame = globalThis.requestAnimationFrame;
  const frames: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  try {
    const calls: string[] = [];

    // Schedule two back navigations in the same frame; the second must cancel the first.
    scheduleBackNavigationAfterVisualFrame(() => calls.push('stale'));
    scheduleBackNavigationAfterVisualFrame(() => calls.push('current'));
    frames.forEach(frame => frame(0));
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.deepEqual(calls, ['current'], 'queued taps must not unexpectedly pop multiple screens');
  } finally {
    if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});

// The exact error Expo Router throws while its imperative router is not mounted yet.
const NOT_READY_MESSAGE = 'The imperative router is unavailable before the first render has finished.';

// Builds a fake router-like object that throws the not-ready error until `state.bound` flips true.
function makeUnboundRouter(state = { bound: false }) {
  const calls: unknown[] = [];
  const guard = () => {
    if (!state.bound) throw new Error(NOT_READY_MESSAGE);
  };
  const routerLike = {
    navigate: (href: any) => { guard(); calls.push(['navigate', href]); },
    push: (href: any) => { guard(); calls.push(['push', href]); },
    replace: (href: any) => { guard(); calls.push(['replace', href]); },
    dismiss: (count?: number) => { guard(); calls.push(['dismiss', count]); },
    dismissTo: (href: any) => { guard(); calls.push(['dismissTo', href]); },
    setParams: (params: Record<string, any>) => { guard(); calls.push(['setParams', params]); },
  };
  return { calls, routerLike, state };
}

// Test 8: The not-ready detector matches all three Expo Router wordings and nothing else.
test('isExpoRouterNotReadyError matches the unbound-router wordings only', () => {
  assert.equal(isExpoRouterNotReadyError(new Error(NOT_READY_MESSAGE)), true);
  assert.equal(isExpoRouterNotReadyError(new Error('Attempted to navigate before mounting the Root Layout')), true);
  assert.equal(isExpoRouterNotReadyError(new Error('You seem to be outside the Expo Router root')), true);
  assert.equal(isExpoRouterNotReadyError(NOT_READY_MESSAGE), true);
  assert.equal(isExpoRouterNotReadyError(new Error('something else broke')), false);
  assert.equal(isExpoRouterNotReadyError(null), false);
  assert.equal(isExpoRouterNotReadyError(undefined), false);
  assert.equal(isExpoRouterNotReadyError({}), false);
});

// Test 9: Every forward wrapper queues instead of throwing while unbound, then flushes once bound.
test('safe forward wrappers return false while unbound and flush the latest intent once bound', () => {
  const { calls, routerLike, state } = makeUnboundRouter();
  try {
    assert.equal(safeRouterNavigate(routerLike, '/trade/order-ticket'), false);
    assert.equal(safeRouterPush(routerLike, '/(tabs)/chart'), false);
    assert.equal(safeRouterReplace(routerLike, '/'), false);
    assert.equal(safeRouterDismiss(routerLike, 2), false);
    assert.equal(safeRouterDismissTo(routerLike, '/(tabs)/trade'), false);
    assert.deepEqual(calls, []);

    // The router binds: flushing runs only the single latest queued intent (dismissTo).
    state.bound = true;
    flushPendingNavigation();
    assert.deepEqual(calls, [['dismissTo', '/(tabs)/trade']]);

    // A second flush is a no-op because the intent was consumed.
    flushPendingNavigation();
    assert.deepEqual(calls, [['dismissTo', '/(tabs)/trade']]);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 10: Each wrapper also succeeds immediately (returns true) once the router is bound.
test('safe forward wrappers dispatch immediately and return true once bound', () => {
  const { calls, routerLike } = makeUnboundRouter({ bound: true });
  try {
    assert.equal(safeRouterNavigate(routerLike, '/a'), true);
    assert.equal(safeRouterPush(routerLike, '/b'), true);
    assert.equal(safeRouterReplace(routerLike, '/c'), true);
    assert.equal(safeRouterDismiss(routerLike), true);
    assert.equal(safeRouterDismissTo(routerLike, '/d'), true);
    assert.equal(safeRouterSetParams(routerLike, { positionId: '7' }), true);
    assert.deepEqual(calls, [
      ['navigate', '/a'],
      ['push', '/b'],
      ['replace', '/c'],
      ['dismiss', undefined],
      ['dismissTo', '/d'],
      ['setParams', { positionId: '7' }],
    ]);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 11: Null or undefined router-like objects are a clean false, never a crash.
test('safe wrappers return false for a missing router-like object', () => {
  try {
    assert.equal(safeRouterNavigate(null, '/a'), false);
    assert.equal(safeRouterPush(undefined, '/a'), false);
    assert.equal(safeRouterReplace(null, '/a'), false);
    assert.equal(safeRouterDismiss(undefined), false);
    assert.equal(safeRouterDismissTo(null, '/a'), false);
    assert.equal(safeRouterSetParams(undefined, { a: 1 }), false);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 12: setParams drops stale params cleanly while unbound instead of queueing them.
test('safeRouterSetParams returns false without queueing while unbound', () => {
  const { calls, routerLike, state } = makeUnboundRouter();
  try {
    assert.equal(safeRouterSetParams(routerLike, { positionId: '9' }), false);
    state.bound = true;
    flushPendingNavigation();
    assert.deepEqual(calls, []);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 13: Back navigation survives BOTH canGoBack and the fallback replace throwing not-ready.
test('safeRouterBack queues the fallback replace when canGoBack and replace both throw not-ready', () => {
  const calls: unknown[] = [];
  const state = { bound: false };
  const routerLike = {
    canGoBack: () => {
      if (!state.bound) throw new Error(NOT_READY_MESSAGE);
      return false;
    },
    back: () => { calls.push('back'); },
    replace: (href: any) => {
      if (!state.bound) throw new Error(NOT_READY_MESSAGE);
      calls.push(['replace', href]);
    },
  };
  try {
    // Must not throw even though every router call is not-ready right now.
    safeRouterBack(routerLike, '/(tabs)/chart');
    assert.deepEqual(calls, []);

    // Once bound, flushing runs the queued fallback replace exactly once.
    state.bound = true;
    flushPendingNavigation();
    assert.deepEqual(calls, [['replace', '/(tabs)/chart']]);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 14: Three rapid taps while unbound coalesce into one latest-only navigation on flush.
test('rapid repeated taps coalesce into a single latest navigation', () => {
  const { calls, routerLike, state } = makeUnboundRouter();
  try {
    assert.equal(safeRouterNavigate(routerLike, { pathname: '/trade/order-ticket', params: { side: 'buy' } }), false);
    assert.equal(safeRouterNavigate(routerLike, { pathname: '/trade/order-ticket', params: { side: 'buy' } }), false);
    assert.equal(safeRouterNavigate(routerLike, { pathname: '/trade/order-ticket', params: { side: 'sell' } }), false);

    state.bound = true;
    flushPendingNavigation();
    assert.deepEqual(calls, [['navigate', { pathname: '/trade/order-ticket', params: { side: 'sell' } }]]);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 15: A successful forward navigation cancels any stale queued intent.
test('a successful navigation cancels the stale pending intent', () => {
  const { calls, routerLike, state } = makeUnboundRouter();
  try {
    assert.equal(safeRouterNavigate(routerLike, '/stale'), false);
    state.bound = true;
    assert.equal(safeRouterPush(routerLike, '/fresh'), true);
    flushPendingNavigation();
    assert.deepEqual(calls, [['push', '/fresh']]);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 16: An intent that outlives its TTL is dropped silently instead of navigating late.
test('pending intent expires after its TTL and never fires', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { calls, routerLike, state } = makeUnboundRouter();
  try {
    assert.equal(safeRouterNavigate(routerLike, '/too-late'), false);

    // Advance past the 3000ms TTL; every bounded retry still sees an unbound router.
    t.mock.timers.tick(3100);
    state.bound = true;
    flushPendingNavigation();
    assert.deepEqual(calls, []);
  } finally {
    __resetPendingNavigationForTests();
    t.mock.timers.reset();
  }
});

// Test 17: The suspend lifecycle phase cancels the pending intent and its retry timer.
test('interaction suspend cancels the pending navigation intent', () => {
  const { calls, routerLike, state } = makeUnboundRouter();
  try {
    assert.equal(safeRouterNavigate(routerLike, '/cancelled'), false);
    interactionLifecycle.setActive(false);
    state.bound = true;
    flushPendingNavigation();
    assert.deepEqual(calls, []);
  } finally {
    interactionLifecycle.setActive(true);
    __resetPendingNavigationForTests();
  }
});

// Test 18: Non-readiness errors still rethrow from the wrappers, exactly as before.
test('safe wrappers rethrow non-readiness errors', () => {
  const boom = new Error('boom');
  const routerLike = {
    navigate: () => { throw boom; },
    push: () => { throw boom; },
    replace: () => { throw boom; },
    dismiss: () => { throw boom; },
    dismissTo: () => { throw boom; },
    setParams: () => { throw boom; },
  };
  try {
    assert.throws(() => safeRouterNavigate(routerLike, '/a'), boom);
    assert.throws(() => safeRouterPush(routerLike, '/a'), boom);
    assert.throws(() => safeRouterReplace(routerLike, '/a'), boom);
    assert.throws(() => safeRouterDismiss(routerLike), boom);
    assert.throws(() => safeRouterDismissTo(routerLike, '/a'), boom);
    assert.throws(() => safeRouterSetParams(routerLike, { a: 1 }), boom);
  } finally {
    __resetPendingNavigationForTests();
  }
});

// Test 19: A non-readiness error during flush drops the intent and logs instead of throwing.
test('flush drops the intent and logs when the retry hits a different error', () => {
  const calls: unknown[] = [];
  const state = { mode: 'unbound' as 'unbound' | 'boom' | 'bound' };
  const routerLike = {
    navigate: (href: any) => {
      if (state.mode === 'unbound') throw new Error(NOT_READY_MESSAGE);
      if (state.mode === 'boom') throw new Error('boom');
      calls.push(href);
    },
  };
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args); };
  try {
    assert.equal(safeRouterNavigate(routerLike, '/dropped'), false);
    state.mode = 'boom';
    // Flush must not throw even though the retry fails with a different error.
    flushPendingNavigation();
    assert.equal(warnings.length, 1);

    // The intent is gone: binding later does not replay it.
    state.mode = 'bound';
    flushPendingNavigation();
    assert.deepEqual(calls, []);
  } finally {
    console.warn = originalWarn;
    __resetPendingNavigationForTests();
  }
});
