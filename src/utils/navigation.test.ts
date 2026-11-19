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
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from './navigation';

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
