// ============================================================================
// FILE: src/ui/components/SidebarDrawer.lifecycle.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Lifecycle recovery test for the UI-thread Reanimated slide-out Sidebar Drawer.
//   Verifies that if an app background or interruption aborts a closing animation,
//   all navigation locks, Reanimated shared values, pending callbacks, and overlay
//   layers reset cleanly, and a stale close-animation completion callback cannot
//   close a newly reopened drawer.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync('src/ui/components/SidebarDrawer.tsx', 'utf8').replace(/\r\n/g, '\n');

const fragment = (from: string, until: string) => {
  const start = source.indexOf(from); const end = source.indexOf(until, start);
  assert.ok(start >= 0 && end > start, `Expected fragment from "${from}" until "${until}"`);
  return source.slice(start, end);
};

// Checks that interrupted close recovery resets locks/Reanimated values cleanly and stale close callbacks cannot dismiss a reopened drawer
test('an interrupted drawer close releases locks/overlays, and late completion cannot close a reopened menu', () => {
  const ref = <T>(current: T) => ({ current });
  const closing = ref(false); const visible = ref(true); const generation = ref(0);
  const locked = ref(true);
  const unlockTimer = ref<ReturnType<typeof setTimeout> | null>(null);
  const pendingAfterClose = ref<(() => void) | null>(null);
  const closedTranslateXRef = ref(-312);
  const native: Record<string, unknown> = { pointerEvents: 'auto', style: { opacity: 1 } };
  let globalOpen = true; let interactive = true; let closeCalls = 0; let cancellations = 0; let cancelAnimCalls = 0;
  const callbacks: Array<(finished?: boolean) => void> = [];
  const translateX = { value: 0 };
  const isDrawerOpenShared = { value: true };
  const isContainerVisibleShared = { value: true };
  const drawerAnimGenShared = { value: 0 };
  const closeFallbackTimerRef = ref<ReturnType<typeof setTimeout> | null>(null);
  const clearCloseFallbackTimer = () => {
    if (closeFallbackTimerRef.current !== null) {
      clearTimeout(closeFallbackTimerRef.current);
      closeFallbackTimerRef.current = null;
    }
  };
  const code = [
    fragment('  const hideInteractiveNow = useCallback', '  const finalizeDrawerClose = useCallback'),
    fragment('  const finalizeDrawerClose = useCallback', '  // Handle taps on the Light/Dark theme segmented control'),
    fragment('  const revealDrawerImmediately = useCallback', '  const showInteractiveAfterVisualFrame'),
    fragment('  const handleClose = useCallback', '  // Synchronizes JS refs + fallback timer'),
    fragment('  const snapClosedForNavigation = useCallback', '  const closeForNavigation'),
    fragment('  const resetDrawerForLifecycle = useCallback', '  useEffect(() => registerInteractionLifecycleHandler'),
  ].join('\n') + '\n({ reset: resetDrawerForLifecycle, close: handleClose, reopen: revealDrawerImmediately });';

  const controller = runInNewContext(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    useCallback: (callback: unknown) => callback, setTimeout, clearTimeout,
    drawerAnimationGenerationRef: generation, drawerAnimGenShared, animatedVisibleRef: visible, isClosingRef: closing,
    translateX, isDrawerOpenShared, isContainerVisibleShared, closedTranslateXRef, pendingAfterCloseRef: pendingAfterClose,
    cancelAnimation: () => { cancelAnimCalls++; },
    withTiming: (toValue: number, _cfg: unknown, callback?: (finished?: boolean) => void) => {
      if (callback) {
        callbacks.push(callback);
        if (toValue !== 0) {
          return translateX.value;
        }
      }
      return toValue;
    },
    runOnJS: (fn: (...args: unknown[]) => void) => (...args: unknown[]) => fn(...args),
    ReanimatedEasing: { out: (value: unknown) => value, cubic: 0 },
    DRAWER_MOTION_EASING: 0,
    cancelOpenCommitRef: ref(() => { cancellations++; }),
    clearPendingNavSlide() {},
    interactiveGenerationRef: ref(0),
    pathnameRef: ref('/quotes'),
    normalizeSidebarPath: (path: string) => path.replace(/\/\([^)]*\)/g, '') || '/',
    containerRef: ref({ setNativeProps: (props: object) => Object.assign(native, props) }),
    setInteractive: (value: boolean) => { interactive = value; },
    setSidebarOpen: (value: boolean) => { globalOpen = value; },
    invalidateSidebarOpenVisualWork() {}, navigationLockedRef: locked,
    navigationUnlockTimerRef: unlockTimer,
    closeFallbackTimerRef,
    clearOpenFallbackTimer() {},
    clearCloseFallbackTimer,
    markAndroidKeyboardGlidePaused() {},
    clearAndroidKeyboardGlidePaused() {},
    scheduleNextFrame: (fn: () => void) => { fn(); },
    pendingActiveRoutePathRef: ref<string | null>(null),
    pendingInterruptedTabCommitRef: ref<(() => void) | null>(null),
    setActiveRoutePath() {},
    hasFastTabVisualAppliers: () => false,
    fastTabVisualController: { getSnapshot: () => ({ routeName: null }) },
    invalidatePendingSidebarTabNavigation() {},
    onClose: () => { globalOpen = false; closeCalls++; },
    Keyboard: { dismiss() {} },
    DRAWER_OPEN_ANIMATION_MS: 300, DRAWER_CLOSE_ANIMATION_MS: 260,
    DRAWER_NAV_CLOSE_FALLBACK_BUFFER_MS: 80, SIDEBAR_RECONNECT_DEFER_MS: 100,
    quotesWsService: { deferReconnectForInteraction() {} },
  }) as { reset: (phase: 'suspend' | 'resume') => void; close: () => void; reopen: () => void };

  try {
    controller.close();
    assert.equal(closing.current, true);
    assert.equal(isDrawerOpenShared.value, false);
    assert.equal(interactive, true, 'React still owns an open drawer when the native callback is lost');
    assert.equal(native.pointerEvents, 'none');
    assert.equal(callbacks.length, 1);

    controller.reset('suspend');
    assert.equal(closing.current, false); assert.equal(visible.current, false); assert.equal(locked.current, false);
    assert.equal(globalOpen, false); assert.equal(interactive, false);
    assert.equal(isDrawerOpenShared.value, false); assert.equal(pendingAfterClose.current, null);
    assert.equal(native.pointerEvents, 'none'); assert.equal(translateX.value, -312);
    assert.equal(cancellations, 1); assert.ok(cancelAnimCalls >= 2);

    controller.reset('suspend');
    assert.equal(cancellations, 1, 'pending open-commit cancellation runs once');

    const beforeReopen = closeCalls;
    controller.reopen();
    assert.equal(visible.current, true);
    assert.equal(isDrawerOpenShared.value, true);
    assert.equal(translateX.value, 0);

    // Stale close completion callback fires after the drawer was reopened.
    callbacks[0](true);
    assert.equal(visible.current, true);
    assert.equal(isDrawerOpenShared.value, true);
    assert.equal(translateX.value, 0);
    assert.equal(closeCalls, beforeReopen, 'late close completion cannot close the new menu');
  } finally {
    clearCloseFallbackTimer();
  }
});

// Checks that SidebarThemeSelector keeps optimistic pendingThemeMode active until appliedThemeMode catches up or changes externally
test('SidebarThemeSelector clears pendingThemeMode only when appliedThemeMode matches or changes externally', () => {
  assert.match(
    source,
    /const prevAppliedThemeModeRef = useRef\(appliedThemeMode\);[\s\S]*const appliedChanged = prevAppliedThemeModeRef\.current !== appliedThemeMode;[\s\S]*if \(\s*pendingThemeMode !== null &&\s*\(pendingThemeMode === appliedThemeMode \|\| appliedChanged\)\s*\) \{\s*setPendingThemeMode\(null\);\s*\}/,
  );
  assert.doesNotMatch(
    source,
    /if \(pendingThemeMode !== null && pendingThemeMode !== appliedThemeMode\) \{\s*setPendingThemeMode\(null\);\s*\}/,
  );
});
