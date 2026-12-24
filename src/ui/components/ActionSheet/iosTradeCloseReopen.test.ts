// ============================================================================
// FILE: src/ui/components/ActionSheet/iosTradeCloseReopen.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Regression tests for the iPhone 16 / iOS-only Trade bug where closing one
//   trade caused subsequent Trade ActionSheets (tapping "..." for Bulk Close
//   or long-pressing another trade) to stop appearing until Logout + Login.
//
//   Verifies:
//   1. Neither `overlayLayerRef` nor `sheetBodyRef` is an `<Animated.View>`
//      driven by RN `Animated.Value`, preventing iOS RN 0.88 Fabric's
//      `_propKeysManagedByAnimated_DO_NOT_USE_THIS_IS_BROKEN` from permanently
//      locking `opacity: 0` or offscreen `transform` until unmount (logout).
//   2. `showPositionSheet` in `TradeScreen.tsx` shares `entryMotion: 'mt5Slide'`
//      with `showBulkSheet` / `showPendingBulkSheet` so Trade sheets never
//      unmount/remount `<Reanimated.View>` between gestures.
//   3. On iOS with async frames, closing one Trade sheet and reopening Bulk
//      Close ("...") or another position menu does NOT re-park `mt5HostOpacity`
//      to `0` when Frame 1 triggers Render 2 (`refreshMt5ConfigSwapGuard`),
//      cancels stale superseded frame handles, and runs the entry animation
//      cleanly with both `visibilityBarrierRef` and `overlayLayerRef` visible.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';

const actionSheetRaw = readFileSync(
  resolve(process.cwd(), 'src/ui/components/ActionSheet/ActionSheet.tsx'),
  'utf8',
);

const tradeScreenRaw = readFileSync(
  resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeScreen.tsx'),
  'utf8',
);

const source = ts.createSourceFile(
  'ActionSheet.tsx',
  actionSheetRaw,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

function callbackSource(name: string): string {
  let callback: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      assert.ok(node.initializer && ts.isCallExpression(node.initializer));
      callback = node.initializer.arguments[0];
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(callback, `Production callback ${name} must exist`);
  return callback.getText(source);
}

function variableInitializerSource(name: string): string {
  let initializer: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      initializer = node.initializer;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(initializer, `Production variable ${name} must exist`);
  return initializer.getText(source);
}

function visibilityEffect(): ts.CallExpression {
  let effect: ts.CallExpression | undefined;
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node)
      && node.expression.getText(source) === 'useLayoutEffect'
      && node.arguments[0]?.getText(source).includes('const mt5DismissAlreadyCompleted')
    ) {
      effect = node;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(effect, 'Production visibility layout effect must exist');
  return effect;
}

function createIosTradeSheetHarness() {
  const ref = <T>(current: T) => ({ current });
  const animatedVal = (initial: number) => ({
    value: initial,
    stopAnimation() {},
    setValue(next: number) {
      this.value = next;
    },
  });

  const overlay: Record<string, unknown> = { pointerEvents: 'none', style: { opacity: 0 } };
  const body: Record<string, unknown> = { pointerEvents: 'none' };
  let barrier = false;
  let guardRevision = 0;
  let uiParkCalls = 0;
  let entryAnimationCalls = 0;
  const scheduledFrames: Array<{ cancelled: boolean; action: () => void }> = [];

  const environment = {
    visible: false,
    useNativeIosActionSheet: false,
    openRevision: 0,
    prevOpenRevisionRef: ref(0),
    standardExitGenerationRef: ref(0),
    Keyboard: { dismiss() {} },
    visibilityChanged: false,
    activeEntryMotion: 'mt5Slide' as 'instant' | 'mt5Slide' | 'standard',
    activeMt5SlideMotionProfile: 'default',
    activeImmediateHostHideOnClose: true,
    activeDeferOffscreenActions: false,
    activeVisualKey: undefined as string | undefined,
    retainedMt5RevealInFlight: false,
    hostHiddenImperativelyRef: ref(true),
    retainedVisualOwnerRef: ref<unknown>(null),
    retainedAdoptionVisualKeyRef: ref<string | null>(null),
    entryAnimationStartedForOpenRef: ref(false),
    mt5DismissCompletedRef: ref(false),
    mt5ConfigSwapRevealCancelRef: ref<null | (() => void)>(null),
    mt5ConfigSwapAnimationCancelRef: ref<null | (() => void)>(null),
    mt5ConfigSwapAnimationPendingRef: ref(false),
    mt5ConfigSwapHostParkedRef: ref(false),
    reactVisibleRef: ref(false),
    activeVisualKeyRef: ref<string | undefined>(undefined),
    prevVisibleRef: ref(false),
    closeAnimationRunningRef: ref(false),
    openedAtRef: ref(0),
    retainedAdoptionWatchdogRef: ref<ReturnType<typeof setTimeout> | null>(null),
    Platform: { OS: 'ios' },
    setTimeout: (fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms);
      timer.unref?.();
      return timer;
    },
    clearTimeout,
    overlayLayerRef: ref({
      setNativeProps: (props: Record<string, unknown>) => {
        if (props.style && typeof props.style === 'object') {
          overlay.style = { ...(overlay.style as Record<string, unknown>), ...(props.style as Record<string, unknown>) };
        }
        const { style: _style, ...rest } = props;
        Object.assign(overlay, rest);
      },
    }),
    sheetBodyRef: ref({
      setNativeProps: (props: object) => Object.assign(body, props),
    }),
    searchInputRef: ref({ blur() {} }),
    actionListRef: ref({ scrollToOffset() {} }),
    overlayOpacity: animatedVal(0),
    sheetTranslateY: animatedVal(277),
    mt5HostOpacity: { value: 0 },
    mt5OverlayOpacity: { value: 0 },
    mt5SheetTranslateY: { value: 277 },
    ACTION_SHEET_INSTANT_OPEN_OPACITY: 1,
    ACTION_SHEET_INSTANT_OPEN_TRANSLATE_Y: 0,
    ACTION_SHEET_OPEN_TRANSLATE_Y: 12,
    resolveMt5EntryTranslateY: () => 277,
    setVisibilityBarrierNow: (nextVisible: boolean) => {
      barrier = nextVisible;
    },
    cancelRetainedActionSheetPreview() {},
    clearStandardExitFailsafeTimer() {},
    clearRetainedAdoptionWatchdog() {},
    refreshHiddenConfig() {},
    refreshMt5ConfigSwapGuard: (updater: (rev: number) => number) => {
      guardRevision = updater(guardRevision);
    },
    writeMt5ActionSheetValuesOnUI: (
      host: { value: number },
      ov: { value: number },
      tr: { value: number },
      opacity: number,
      y: number,
    ) => {
      uiParkCalls += 1;
      host.value = 0;
      ov.value = opacity;
      tr.value = y;
    },
    startActionSheetEntryAnimation: ({
      mt5HostOpacity,
      mt5OverlayOpacity,
      mt5SheetTranslateY,
    }: {
      mt5HostOpacity: { value: number };
      mt5OverlayOpacity: { value: number };
      mt5SheetTranslateY: { value: number };
    }) => {
      entryAnimationCalls += 1;
      mt5HostOpacity.value = 1;
      mt5OverlayOpacity.value = 1;
      mt5SheetTranslateY.value = 0;
    },
    scheduleAfterVisualFrame: (action: () => void) => {
      const entry = { cancelled: false, action };
      scheduledFrames.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
  };

  const context = createContext(environment);
  const evaluateCallback = (text: string) =>
    runInContext(
      ts.transpileModule(`(${text})`, {
        compilerOptions: { target: ts.ScriptTarget.ES2020 },
      }).outputText,
      context,
    );

  Object.assign(environment, {
    hideMt5ActionSheetHostNow: evaluateCallback(callbackSource('hideMt5ActionSheetHostNow')),
  });

  const effect = visibilityEffect();
  const commitVisibility = evaluateCallback(effect.arguments[0].getText(source)) as () => void;
  let previousDependencies: unknown[] | undefined;

  const renderVisibility = () => {
    environment.reactVisibleRef.current = environment.visible;
    environment.visibilityChanged = evaluateCallback(variableInitializerSource('visibilityChanged'));
    const dependencies = evaluateCallback(effect.arguments[1].getText(source)) as unknown[];
    const changed =
      !previousDependencies
      || dependencies.some((dep, idx) => !Object.is(dep, previousDependencies?.[idx]));
    previousDependencies = dependencies;
    if (changed) {
      commitVisibility();
    }
    return changed;
  };

  const flushNextFrame = () => {
    while (scheduledFrames.length > 0) {
      const next = scheduledFrames.shift()!;
      if (!next.cancelled) {
        next.action();
        return true;
      }
    }
    return false;
  };

  return {
    environment,
    overlay,
    body,
    get barrier() {
      return barrier;
    },
    get guardRevision() {
      return guardRevision;
    },
    get uiParkCalls() {
      return uiParkCalls;
    },
    get entryAnimationCalls() {
      return entryAnimationCalls;
    },
    resetCounters() {
      uiParkCalls = 0;
      entryAnimationCalls = 0;
    },
    hide: evaluateCallback(callbackSource('hideMt5ActionSheetNow')) as () => boolean,
    renderVisibility,
    flushNextFrame,
  };
}

test('ActionSheet keeps overlayLayerRef and sheetBodyRef as plain Views immune to iOS Fabric Animated locks', () => {
  assert.doesNotMatch(
    actionSheetRaw,
    /<Animated\.View\b[^>]*ref=\{overlayLayerRef\}/,
    'overlayLayerRef must never be an Animated.View (iOS RN 0.88 Fabric permanently locks opacity via _propKeysManagedByAnimated)',
  );
  assert.doesNotMatch(
    actionSheetRaw,
    /<Animated\.View\b[^>]*ref=\{sheetBodyRef\}/,
    'sheetBodyRef must never be an Animated.View (iOS RN 0.88 Fabric permanently locks transform via _propKeysManagedByAnimated)',
  );
  assert.match(actionSheetRaw, /<View\s+ref=\{overlayLayerRef\}/);
  assert.match(actionSheetRaw, /<View\s+ref=\{sheetBodyRef\}/);
  assert.match(
    actionSheetRaw,
    /key=\{isMt5StylePresentation \? 'animated-sheet-mt5' : 'animated-sheet-default'\}/,
  );
  assert.match(
    actionSheetRaw,
    /key=\{isMt5StylePresentation \? 'animated-backdrop-mt5' : 'animated-backdrop-default'\}/,
  );
});

test('TradeScreen showPositionSheet shares mt5Slide motion with showBulkSheet so iOS never remounts Reanimated hosts', () => {
  const start = tradeScreenRaw.indexOf('const showPositionSheet = useCallback');
  const end = tradeScreenRaw.indexOf('const renderPositionRow = useCallback', start);
  assert.ok(start >= 0 && end > start);
  const positionSheetSource = tradeScreenRaw.slice(start, end);

  assert.match(positionSheetSource, /presentation:\s*'mt5Plain'/);
  assert.match(positionSheetSource, /entryMotion:\s*'mt5Slide'/);
  assert.match(positionSheetSource, /immediateHostHideOnClose:\s*true/);
});

test('iOS Trade: closing one trade and tapping "..." (Bulk Close) does not re-park mt5HostOpacity on Render 2', () => {
  const sheet = createIosTradeSheetHarness();

  // Step 1: Hold trade #1 -> position sheet opens on iOS.
  sheet.environment.visible = true;
  sheet.environment.openRevision = 1;
  sheet.renderVisibility();
  assert.equal(sheet.flushNextFrame(), true, 'Frame 1 should reveal parent host');
  assert.equal(sheet.flushNextFrame(), true, 'Frame 2 should start entry animation');
  assert.equal(sheet.environment.mt5HostOpacity.value, 1);
  assert.equal(sheet.barrier, true);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 1);
  assert.equal(sheet.overlay.pointerEvents, 'auto');

  // Step 2: Tap "Close position" -> hides sheet synchronously, then commits visible=false.
  assert.equal(sheet.hide(), true);
  sheet.environment.visible = false;
  sheet.renderVisibility();
  assert.equal(sheet.barrier, false);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 0);
  assert.equal(sheet.environment.hostHiddenImperativelyRef.current, true);

  // Step 3: Tap "..." (Bulk Close) or hold trade #2 on iPhone 16.
  sheet.resetCounters();
  sheet.environment.visible = true;
  sheet.environment.openRevision = 2;

  // Render 1: parks and queues Frame 1.
  sheet.renderVisibility();
  assert.equal(sheet.uiParkCalls, 1, 'Render 1 parks once before reveal');
  assert.equal(sheet.entryAnimationCalls, 0);

  // Frame 1: reveals parent host, triggers refreshMt5ConfigSwapGuard (Render 2), queues Frame 2.
  const revBeforeFrame1 = sheet.guardRevision;
  assert.equal(sheet.flushNextFrame(), true);
  assert.equal(sheet.guardRevision, revBeforeFrame1 + 1);
  assert.equal(sheet.barrier, true);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 1);
  assert.equal(sheet.overlay.pointerEvents, 'auto');
  assert.equal(sheet.body.pointerEvents, 'auto');

  // Render 2 (caused by refreshMt5ConfigSwapGuard while Frame 2 is queued):
  // MUST NOT re-call writeMt5ActionSheetValuesOnUI (which previously raced with Frame 2
  // via runOnUI and parked mt5HostOpacity back at 0 on iOS).
  sheet.renderVisibility();
  assert.equal(sheet.uiParkCalls, 1, 'Render 2 must NOT re-park mt5HostOpacity while Frame 2 is scheduled');
  assert.equal(sheet.entryAnimationCalls, 0);

  // Frame 2: runs startActionSheetEntryAnimation cleanly and reveals the sheet.
  assert.equal(sheet.flushNextFrame(), true);
  assert.equal(sheet.entryAnimationCalls, 1);
  assert.equal(sheet.environment.mt5HostOpacity.value, 1);
  assert.equal(sheet.environment.mt5OverlayOpacity.value, 1);
  assert.equal(sheet.environment.mt5SheetTranslateY.value, 0);
  assert.equal(sheet.environment.mt5ConfigSwapAnimationPendingRef.current, false);
  assert.equal(sheet.environment.entryAnimationStartedForOpenRef.current, true);

  // Step 4: Even if another React re-render happens right after Frame 2, sheet stays visible.
  sheet.renderVisibility();
  assert.equal(sheet.uiParkCalls, 1);
  assert.equal(sheet.environment.mt5HostOpacity.value, 1);
  assert.equal(sheet.barrier, true);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 1);
});

test('iOS Trade: rapid close and fresh reopen cancels stale queued frame handles and reveals cleanly', () => {
  const sheet = createIosTradeSheetHarness();

  // Open #1 stalls after Frame 1 (Frame 2 still queued).
  sheet.environment.visible = true;
  sheet.environment.openRevision = 1;
  sheet.renderVisibility();
  assert.equal(sheet.flushNextFrame(), true);
  assert.notEqual(sheet.environment.mt5ConfigSwapAnimationCancelRef.current, null);

  // Rapid reopen (openRevision increments while visible=true) supersedes stale Frame 2.
  sheet.resetCounters();
  sheet.environment.openRevision = 2;
  sheet.renderVisibility();

  // Should not stay stuck behind the superseded Frame 2 handle: either starts immediately
  // (when host is unparked) or cleanly finishes after flushing queued frames.
  while (sheet.flushNextFrame()) {
    // flush any newly scheduled frames
  }
  assert.equal(sheet.entryAnimationCalls, 1);
  assert.equal(sheet.environment.mt5HostOpacity.value, 1);
  assert.equal(sheet.barrier, true);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 1);
  assert.equal(sheet.overlay.pointerEvents, 'auto');
});

test('iOS Trade fast profile: tapping "..." (Bulk Close) after a close opens synchronously on Frame 0 with zero frame-hop delay', () => {
  const sheet = createIosTradeSheetHarness();
  sheet.environment.activeMt5SlideMotionProfile = 'fast';

  // Close a preceding Trade sheet so hostHiddenImperativelyRef is armed.
  sheet.environment.visible = true;
  sheet.environment.openRevision = 1;
  sheet.renderVisibility();
  assert.equal(sheet.entryAnimationCalls, 1, 'Initial fast iOS open starts immediately on Frame 0');
  assert.equal(sheet.flushNextFrame(), false, 'Fast iOS open must not queue extra Android park frames');
  assert.equal(sheet.barrier, true);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 1);
  assert.equal(sheet.overlay.pointerEvents, 'auto');

  assert.equal(sheet.hide(), true);
  sheet.environment.visible = false;
  sheet.renderVisibility();
  assert.equal(sheet.environment.hostHiddenImperativelyRef.current, true);

  // Tap "..." (Bulk Close): must reveal and animate immediately on Frame 0 without 2-frame parking.
  sheet.resetCounters();
  sheet.environment.visible = true;
  sheet.environment.openRevision = 2;
  sheet.renderVisibility();
  assert.equal(sheet.flushNextFrame(), false, 'Reopen on iOS fast profile must not wait on 2-frame Android park');
  assert.equal(sheet.entryAnimationCalls, 1, 'Fast iOS reopen must start entry animation immediately on Frame 0');
  assert.equal(sheet.environment.mt5HostOpacity.value, 1);
  assert.equal(sheet.environment.mt5OverlayOpacity.value, 1);
  assert.equal(sheet.environment.mt5SheetTranslateY.value, 0);
  assert.equal(sheet.barrier, true);
  assert.equal((sheet.overlay.style as { opacity?: number }).opacity, 1);
  assert.equal(sheet.overlay.pointerEvents, 'auto');
  assert.equal(sheet.body.pointerEvents, 'auto');
});

test('iOS Trade Positions 3-dot launcher uses press-in activation, enlarged hit area, and fast MT5 slide profile', () => {
  const tradeIosRaw = readFileSync(
    resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeIosLayout.tsx'),
    'utf8',
  );
  const tabsLayoutRaw = readFileSync(
    resolve(process.cwd(), 'app/(tabs)/_layout.tsx'),
    'utf8',
  );

  assert.match(
    tradeIosRaw,
    /latencyLabel="trade\.bulk\.open"[\s\S]*?onPress=\{onBulkPress\}[\s\S]*?activateOnPressIn[\s\S]*?activateOnTouchStart=\{false\}[\s\S]*?hitSlop=\{BAND_MENU_HIT_SLOP\}[\s\S]*?pressRetentionOffset=\{BAND_MENU_PRESS_RETENTION\}/,
  );
  assert.match(tradeIosRaw, /bandMenuButton:\s*\{[\s\S]*?minWidth:\s*44,[\s\S]*?minHeight:\s*34,/);
  assert.match(tabsLayoutRaw, /mt5SlideMotionProfile=\{activeConfig\?\.mt5SlideMotionProfile\}/);
  assert.match(tradeScreenRaw, /buildBulkActionSheetConfig[\s\S]*?mt5SlideMotionProfile:\s*'fast'/);
  assert.match(tradeScreenRaw, /showPendingBulkSheet[\s\S]*?mt5SlideMotionProfile:\s*'fast'/);
  assert.match(tradeScreenRaw, /showPositionSheet[\s\S]*?mt5SlideMotionProfile:\s*'fast'/);
  assert.match(
    actionSheetRaw,
    /const skipIosFastPrimeDelay = Platform\.OS === 'ios' && useFastMt5Slide;[\s\S]*?if \(skipIosFastPrimeDelay\) \{\s*runOnUI\(startMt5ActionSheetEntryWorklet\)\(\s*mt5HostOpacity,\s*mt5OverlayOpacity,\s*mt5SheetTranslateY,\s*mt5TranslateY,\s*0,/,
  );
});
