import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  invalidateSidebarOpenVisualWork,
  openSidebarDrawerImmediately,
  registerSidebarOpenHandler,
  scheduleAfterSidebarOpenVisual,
} from './sidebarDrawerController';

const source = readFileSync('src/ui/components/SidebarDrawer.tsx', 'utf8').replace(/\r\n/g, '\n');

function mountOpenHandler(platform: 'ios' | 'android') {
  const start = source.indexOf('  const finalizeDrawerOpen = useCallback');
  const end = source.indexOf('\n  /**', source.indexOf('  useEffect(() => registerSidebarOpenHandler', start));
  const finalizeEnd = source.indexOf('  const finalizeDrawerClose = useCallback', start);
  const showStart = source.indexOf('  const showInteractiveAfterVisualFrame = useCallback', finalizeEnd);
  let visible = false;
  let interactive = false;
  let sidebarOpen = false;
  let dispose = () => {};
  const cancel = { current: null as null | (() => void) };
  const openFallbackTimerRef = { current: null as ReturnType<typeof setTimeout> | null };
  const clearOpenFallbackTimer = () => {
    if (openFallbackTimerRef.current !== null) {
      clearTimeout(openFallbackTimerRef.current);
      openFallbackTimerRef.current = null;
    }
  };
  const drawerAnimationGenerationRef = { current: 0 };
  const native: Record<string, unknown> = {};
  const code = source.slice(start, finalizeEnd) + '\n' + source.slice(showStart, end);
  runInNewContext(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText, {
    Platform: { OS: platform },
    useCallback: (callback: unknown) => callback,
    useEffect: (effect: () => () => void) => { dispose = effect(); },
    setTimeout,
    clearTimeout,
    interactiveGenerationRef: { current: 0 },
    drawerAnimationGenerationRef,
    openFallbackTimerRef,
    clearOpenFallbackTimer,
    clearAndroidKeyboardGlidePaused: () => {},
    scheduleNextFrame: (fn: () => void) => { fn(); },
    renderDrawerBodyRef: { current: true },
    DRAWER_OPEN_ANIMATION_MS: 40,
    DRAWER_OPEN_COMMIT_FALLBACK_BUFFER_MS: 20,
    animatedVisibleRef: { get current() { return visible; } },
    containerRef: { current: { setNativeProps: (props: object) => Object.assign(native, props) } },
    cancelOpenCommitRef: cancel,
    setInteractive: (value: boolean) => { interactive = value; },
    setSidebarOpen: (value: boolean) => { sidebarOpen = value; },
    pendingActiveRoutePathRef: { current: null as string | null },
    pendingInterruptedTabCommitRef: { current: null as (() => void) | null },
    setActiveRoutePath: () => {},
    revealDrawerImmediately: () => {
      drawerAnimationGenerationRef.current += 1;
      visible = true;
    },
    registerSidebarOpenHandler,
    scheduleAfterSidebarOpenVisual,
  });

  return {
    get interactive() { return interactive; },
    get sidebarOpen() { return sidebarOpen; },
    native,
    dispose: () => {
      clearOpenFallbackTimer();
      cancel.current?.();
      dispose();
      invalidateSidebarOpenVisualWork();
    },
  };
}

test('iOS open commits input ownership in the reveal turn, including repeated hamburger taps', () => {
  const host = mountOpenHandler('ios');
  try {
    openSidebarDrawerImmediately();
    assert.equal(host.interactive, true, 'iOS must not depend on a later paint to keep its revealed menu interactive');
    assert.equal(host.sidebarOpen, true);
    openSidebarDrawerImmediately();
    assert.equal(host.interactive, true);
    assert.equal(host.sidebarOpen, true);
    assert.equal(host.native.pointerEvents, 'auto');
  } finally { host.dispose(); }
});

test('Android keeps deferred bookkeeping and a repeated open still completes', async () => {
  const originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  const host = mountOpenHandler('android');
  try {
    openSidebarDrawerImmediately();
    assert.equal(host.interactive, false, 'Android keeps its immediate native reveal and deferred React work');
    openSidebarDrawerImmediately();
    await new Promise(resolve => setTimeout(resolve, 110));
    assert.equal(host.interactive, true, 'another open request must not strand the drawer in native-only state');
    assert.equal(host.sidebarOpen, true);
  } finally {
    host.dispose();
    if (originalRaf) globalThis.requestAnimationFrame = originalRaf;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
});

test('iOS hamburger and drawer navigation wait for a completed tap; Android retains touch-down activation', () => {
  const headers = [
    'src/ui/components/AppHeader.tsx',
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/settings/AboutScreen.tsx',
    'src/features/settings/HelpScreen.tsx',
    'src/features/settings/UserGuideScreen.tsx',
    'src/features/settings/JournalScreen/JournalScreen.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx',
  ];

  for (const path of headers) {
    const header = readFileSync(path, 'utf8');
    assert.match(header, /onPress=\{handleOpen(?:Sidebar|Menu)\}\s+activateOnTouchStart=\{Platform.OS !== 'ios'\}/, path);
  }

  // Evaluate the real drawer row, rather than just assert its attribute text.
  const rowStart = source.indexOf('const SidebarMenuRow = memo(');
  const rowEnd = source.indexOf('\n});', rowStart) + '\n});'.length;
  for (const platform of ['ios', 'android']) {
    const row = runInNewContext(ts.transpileModule(source.slice(rowStart, rowEnd) + '\nSidebarMenuRow;', {
      compilerOptions: { jsx: ts.JsxEmit.React, jsxFactory: 'createElement', target: ts.ScriptTarget.ES2020 },
    }).outputText, {
      memo: (component: unknown) => component,
      createElement: (_type: unknown, props: object) => props,
      Platform: { OS: platform }, Pressable: 'Pressable', Text: 'Text', Ionicons: 'Ionicons',
      SIDEBAR_MENU_ITEM_HIT_SLOP: {},
      SIDEBAR_MENU_ROW_PRESS_RETENTION_OFFSET: {},
    }) as (props: object) => {
      activateOnPressIn?: boolean;
      unstable_pressDelay?: number;
      style?: unknown;
      android_ripple?: unknown;
    };

    const button = row({
      item: { label: 'Settings', icon: 'settings-outline' },
      ds: {},
      androidRipple: { color: 'rgba(15,23,42,0.06)', borderless: false },
      onPressItem() {},
    });
    // Both platforms keep drawer menu rows on tap-release (never press-in) so swipe-left
    // close gestures starting on a row cannot accidentally navigate.
    assert.equal(button.activateOnPressIn, undefined);
    assert.equal(button.unstable_pressDelay, platform === 'ios' ? 80 : 0);
    if (platform === 'android') {
      assert.ok(Array.isArray(button.style), 'Android rows avoid pressed callback commits mid-swipe');
      assert.ok(button.android_ripple, 'Android rows use RenderThread ripple feedback');
    } else {
      assert.equal(typeof button.style, 'function');
      assert.equal(button.android_ripple, undefined);
    }
  }

  const guestAction = source.slice(source.indexOf("onPress={() => navigateSidebarRoute('/login')}"));
  assert.match(guestAction, /activateOnPressIn=\{Platform.OS !== 'ios'\}/);
});
