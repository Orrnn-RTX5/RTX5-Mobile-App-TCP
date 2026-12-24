import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  clearAndroidKeyboardGlidePaused,
  deferUntilAndroidKeyboardGlideSettled,
  isAndroidKeyboardGlidePaused,
  markAndroidKeyboardGlidePaused,
} from './androidKeyboardGlideState';
import { installBurstCoalescedSubscribe } from '../../state/storeBurstCoalescer';

const hostSource = readFileSync(
  join(process.cwd(), 'src/ui/components/AndroidKeyboardInsetHost.tsx'),
  'utf8',
);

const appProvidersSource = readFileSync(
  join(process.cwd(), 'src/state/providers/AppProviders.tsx'),
  'utf8',
);

const fastTabNavigatorSource = readFileSync(
  join(process.cwd(), 'src/ui/navigation/FastTabNavigator.tsx'),
  'utf8',
);

const chartScreenSource = readFileSync(
  join(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
  'utf8',
);

function resolveIosKeyboardGlideDurationMs(event?: {
  duration?: number;
  easing?: string;
}): number {
  const rawDuration = event?.duration;
  if (typeof rawDuration === 'number' && Number.isFinite(rawDuration)) {
    if (rawDuration <= 0) {
      return 0;
    }
    if (event?.easing === 'keyboard') {
      return 450;
    }
    return Math.max(120, Math.min(500, rawDuration));
  }
  return 450;
}

function resolveIosVisibleKeyboardHeight(
  endCoordinates?: { height?: number; width?: number; screenY?: number } | null,
  windowHeight?: number,
  windowWidth?: number,
): number {
  const rawHeight =
    typeof endCoordinates?.height === 'number' && Number.isFinite(endCoordinates.height)
      ? Math.max(0, endCoordinates.height)
      : 0;
  const rawWidth =
    typeof endCoordinates?.width === 'number' && Number.isFinite(endCoordinates.width)
      ? Math.max(0, endCoordinates.width)
      : 0;
  const screenY = endCoordinates?.screenY;
  const hasWindowWidth =
    typeof windowWidth === 'number' && Number.isFinite(windowWidth) && windowWidth > 0;
  const isTabletWindow = hasWindowWidth && windowWidth >= 600;

  if (isTabletWindow && rawWidth > 0 && rawWidth < windowWidth * 0.72) {
    return 0;
  }

  if (
    typeof screenY === 'number' &&
    Number.isFinite(screenY) &&
    typeof windowHeight === 'number' &&
    Number.isFinite(windowHeight) &&
    windowHeight > 0
  ) {
    if (isTabletWindow && rawHeight > 0 && screenY + rawHeight < windowHeight - 32) {
      return 0;
    }

    const overlap = Math.max(0, windowHeight - screenY);
    return rawHeight > 0 ? Math.min(rawHeight, overlap) : overlap;
  }
  return rawHeight;
}

// Mirror of the pure worklet calculation in AndroidKeyboardInsetHost.tsx so unit
// tests run under Node without importing react-native-reanimated native bindings.
function resolveAndroidKeyboardPaddingBottom(
  keyboardHeight: number,
  bottomSafeInset: number,
): number {
  const normalizedKeyboardHeight =
    Number.isFinite(keyboardHeight) && keyboardHeight > 0 ? keyboardHeight : 0;

  if (normalizedKeyboardHeight <= 0) {
    return 0;
  }

  const normalizedBottomInset =
    Number.isFinite(bottomSafeInset) && bottomSafeInset > 0 ? bottomSafeInset : 0;

  return Math.max(0, normalizedKeyboardHeight - normalizedBottomInset);
}

test('AndroidKeyboardInsetHost padding math keeps bottom chrome flush with IME top edge', () => {
  assert.equal(resolveAndroidKeyboardPaddingBottom(0, 24), 0);
  assert.equal(resolveAndroidKeyboardPaddingBottom(-10, 24), 0);
  assert.equal(resolveAndroidKeyboardPaddingBottom(Number.NaN, 24), 0);

  // While keyboard rises across the bottom gesture-bar zone, padding stays 0
  // so bottom chrome does not jump before the keyboard reaches it.
  assert.equal(resolveAndroidKeyboardPaddingBottom(12, 24), 0);
  assert.equal(resolveAndroidKeyboardPaddingBottom(24, 24), 0);

  // Once the keyboard clears the safe-area inset, padding tracks 1-to-1.
  assert.equal(resolveAndroidKeyboardPaddingBottom(100, 24), 76);
  assert.equal(resolveAndroidKeyboardPaddingBottom(240, 24), 216);

  // Devices with 0 bottom inset still track full keyboard height cleanly.
  assert.equal(resolveAndroidKeyboardPaddingBottom(240, 0), 240);
  assert.equal(resolveAndroidKeyboardPaddingBottom(240, -5), 240);
});

test('AndroidKeyboardInsetHost uses Reanimated translucent Android IME animation and GPU translate mode', () => {
  assert.match(
    hostSource,
    /useAnimatedKeyboard\(\{\s*isStatusBarTranslucentAndroid:\s*true,\s*isNavigationBarTranslucentAndroid:\s*true,\s*\}\)/,
    'Android keyboard inset host must opt into edge-to-edge translucent IME animation',
  );

  assert.match(
    hostSource,
    /paddingBottom:\s*Platform\.OS === 'android'\s*\?\s*\(chartFooterLotTranslateMode\.value === 1 \? 0 : rootPaddingBottom\.value\)\s*:\s*0/,
    'Root host must skip Fabric shadow-tree paddingBottom re-layout in Chart GPU translate mode and stay 0 on iOS',
  );

  assert.match(
    hostSource,
    /if \(Platform\.OS !== 'android' && Platform\.OS !== 'ios'\)/,
    'Keyboard inset host must mount on Android and iOS while remaining a zero-overhead passthrough on web',
  );

  assert.match(
    hostSource,
    /if \(Platform\.OS !== 'android'\) \{\s*return <>\{children\}<\/>;\s*\}/,
    'AndroidAnimatedTabBarLift must stay strictly Android-only so the iOS UITabBar remains anchored behind the keyboard',
  );

  assert.match(
    appProvidersSource,
    /<SafeAreaProvider initialMetrics=\{initialWindowMetrics\}>[\s\S]*<AndroidKeyboardInsetHost>[\s\S]*<QueryClientProvider client=\{appQueryClient\}>/,
    'AppProviders must mount AndroidKeyboardInsetHost inside SafeAreaProvider so insets are available immediately',
  );

  assert.match(
    fastTabNavigatorSource,
    /AndroidAnimatedTabBarLift/,
    'FastTabNavigator must apply GPU translateY lift to the bottom tab bar during Android Chart footer lot editing',
  );

  assert.match(
    hostSource,
    /androidTabBarKeyboardSkirt/,
    'AndroidAnimatedTabBarLift must render an opaque bottom skirt under the lifted tab bar so chart content never peeks through',
  );

  assert.doesNotMatch(
    hostSource,
    /setSkirtMounted/,
    'AndroidTabBarKeyboardSkirt must toggle opacity on the UI thread instead of mounting/unmounting mid-glide',
  );

  assert.match(
    hostSource,
    /export function subscribeAndroidChartFooterLotKeyboardClosing/,
    'AndroidKeyboardInsetHost must expose CLOSING notifications so Back/chevron dismiss blurs TextInput at frame 0',
  );

  assert.match(
    hostSource,
    /pauseLiveQuoteSnapshotNotifications[\s\S]*pauseLiveSymbolQuoteNotifications/,
    'AndroidKeyboardInsetHost must pause live quote/symbol React commits during Android keyboard glides so Reanimated never skips frames',
  );

  assert.match(
    fastTabNavigatorSource,
    /FastAndroidBottomTabBar[\s\S]*if \(!canRenderCustomFastBar \|\| !tabBarHideOnKeyboard\)/,
    'FastTabNavigator must only subscribe to Keyboard events on Android when tabBarHideOnKeyboard is enabled',
  );

  assert.match(
    appProvidersSource,
    /notifyManager\.setScheduler[\s\S]*deferUntilAndroidKeyboardGlideSettled/,
    'AppProviders must defer TanStack Query observer notifications across active Android keyboard glides',
  );
});

test('androidKeyboardGlideState defers callbacks while glide is active and flushes immediately on settle', () => {
  clearAndroidKeyboardGlidePaused();
  assert.equal(isAndroidKeyboardGlidePaused(), false);

  // Outside a glide, deferUntilAndroidKeyboardGlideSettled returns false immediately.
  let runs = 0;
  const cb = () => {
    runs += 1;
  };
  assert.equal(deferUntilAndroidKeyboardGlideSettled(cb), false);
  assert.equal(runs, 0);

  // During a glide, duplicate callbacks are deduplicated and flushed once on clear.
  markAndroidKeyboardGlidePaused(500);
  assert.equal(isAndroidKeyboardGlidePaused(), true);
  assert.equal(deferUntilAndroidKeyboardGlideSettled(cb), true);
  assert.equal(deferUntilAndroidKeyboardGlideSettled(cb), true);
  assert.equal(runs, 0);

  clearAndroidKeyboardGlidePaused();
  assert.equal(isAndroidKeyboardGlidePaused(), false);
  assert.equal(runs, 1);
});

test('markAndroidKeyboardGlidePaused preserves a longer active deadline when a shorter pause arrives', async () => {
  clearAndroidKeyboardGlidePaused();

  let flushed = 0;
  markAndroidKeyboardGlidePaused(220);
  markAndroidKeyboardGlidePaused(25);
  assert.equal(
    deferUntilAndroidKeyboardGlideSettled(() => {
      flushed += 1;
    }),
    true,
  );

  // After the shorter 25ms window has elapsed, the longer 220ms pause MUST remain active.
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(isAndroidKeyboardGlidePaused(), true);
  assert.equal(flushed, 0);

  // Clean up and confirm the deferred callback flushes once settled.
  clearAndroidKeyboardGlidePaused();
  assert.equal(isAndroidKeyboardGlidePaused(), false);
  assert.equal(flushed, 1);
});

test('installBurstCoalescedSubscribe defers an already-armed throttle flush when a glide starts', async () => {
  clearAndroidKeyboardGlidePaused();

  let state = { tick: 0 };
  const rawListeners = new Set<(next: typeof state, prev: typeof state) => void>();
  const api = {
    getState: () => state,
    subscribe: (listener: (next: typeof state, prev: typeof state) => void) => {
      rawListeners.add(listener);
      return () => rawListeners.delete(listener);
    },
  };

  const controller = installBurstCoalescedSubscribe(api, { minNotifyIntervalMs: 40 });
  const observed: number[] = [];
  const unsubscribe = api.subscribe((next) => {
    observed.push(next.tick);
  });

  const emit = (tick: number) => {
    const prev = state;
    state = { tick };
    rawListeners.forEach((listener) => listener(state, prev));
  };

  // First tick delivers on the leading edge; second tick arms the 40ms steady-state throttle timer.
  emit(1);
  assert.deepEqual(observed, [1]);
  emit(2);
  assert.deepEqual(observed, [1]);

  // A drawer/keyboard glide starts BEFORE the 40ms throttle timer fires.
  // Use a generous ceiling so CPU-loaded test runs never expire the glide before the 75ms wait,
  // and clear explicitly in finally.
  markAndroidKeyboardGlidePaused(5_000);
  try {
    // Wait past the 40ms throttle deadline; the pending flush MUST stay deferred during the glide.
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.deepEqual(observed, [1]);

    // Clearing the glide immediately flushes the latest coalesced state.
    clearAndroidKeyboardGlidePaused();
    assert.deepEqual(observed, [1, 2]);
  } finally {
    clearAndroidKeyboardGlidePaused();
    unsubscribe();
    controller.reset();
  }
});

test('iOS keyboard glide math handles open, close, mid-session resize, and instant hardware keyboards', () => {
  // Duration mapping: instant 0ms honored; UIKit curve 7 ('keyboard') maps to full 450ms settle; custom clamped
  assert.equal(resolveIosKeyboardGlideDurationMs({ duration: 0, easing: 'keyboard' }), 0);
  assert.equal(resolveIosKeyboardGlideDurationMs({ duration: 250, easing: 'keyboard' }), 450);
  assert.equal(resolveIosKeyboardGlideDurationMs({ duration: 300, easing: 'easeInEaseOut' }), 300);
  assert.equal(resolveIosKeyboardGlideDurationMs({ duration: 50, easing: 'linear' }), 120);
  assert.equal(resolveIosKeyboardGlideDurationMs({ duration: 900, easing: 'linear' }), 500);
  assert.equal(resolveIosKeyboardGlideDurationMs(undefined), 450);

  // Visible height intersection across ALL iPhone & iPad form factors:
  // iPhone SE (375x667), iPhone 13/15 mini (375x812), iPhone 15/16 (393x852),
  // iPhone 16 Pro (402x874), iPhone 16 Pro Max (440x956), landscape, and iPad
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 260, width: 375, screenY: 407 }, 667, 375), 260); // iPhone SE
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 335, width: 375, screenY: 477 }, 812, 375), 335); // iPhone mini
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 333, width: 393, screenY: 519 }, 852, 393), 333); // iPhone 15/16
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 336, width: 402, screenY: 538 }, 874, 402), 336); // iPhone 16 Pro
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 346, width: 440, screenY: 610 }, 956, 440), 346); // iPhone 16 Pro Max
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 218, width: 874, screenY: 184 }, 402, 874), 218); // iPhone 16 Pro landscape
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 333, screenY: 852 }, 852, 393), 0); // hiding
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 333, screenY: 900 }, 852, 393), 0); // hidden below window
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 292, screenY: 560 }, 852, 393), 292); // predictive bar toggle
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 42, screenY: 810 }, 852, 393), 42); // iPhone shortcut bar
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 373, width: 1024, screenY: 395 }, 768, 1024), 373); // iPad docked
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 55, width: 1024, screenY: 713 }, 768, 1024), 55); // iPad Magic Keyboard bar
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 254, width: 320, screenY: 400 }, 768, 1024), 0); // iPad floating keyboard
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 260, width: 1024, screenY: 360 }, 768, 1024), 0); // iPad undocked/split keyboard
  assert.equal(resolveIosVisibleKeyboardHeight({ height: 333 }, undefined), 333);
});

test('iOS Chart footer lot editor handles mid-open frame changes, top/split focus, and zero stuck translate mode', () => {
  assert.match(
    hostSource,
    /iosKeyboardShowingRef\.current = true[\s\S]*if \(!iosKeyboardOpenRef\.current && !iosKeyboardShowingRef\.current\)/,
    'iOS host must track mid-open keyboardWillChangeFrame updates for iPhone 15/16 Pro InputAccessoryView resizes',
  );
  assert.match(
    hostSource,
    /if \(chartFooterLotEditorActive\.value === 0\) \{\s*chartFooterLotTranslateMode\.value = 0;\s*\}/,
    'Unrelated iOS keyboard opens must reset Chart footer translate mode when lot editor is inactive',
  );
  assert.match(
    chartScreenSource,
    /if \(Platform\.OS === 'android' \|\| Platform\.OS === 'ios'\) \{\s*footerLotEditorInputRef\.current\?\.focus\(\);\s*\}/,
    'Top-panel, split-chart, and trade-sheet iOS layouts must explicitly focus the persistent lot TextInput',
  );
  assert.match(
    chartScreenSource,
    /if \(\s*Platform\.OS === 'ios' &&\s*bottomY > 0 &&\s*androidFooterLotTranslateModeShared\.value === 0 &&\s*androidFooterLotKeyboardHeightShared\.value <= 0/,
    'Resting bottom gap measurement on iOS must never run while keyboard is active or off-screen',
  );
});

test('iOS Chart footer lot editor uses UI-thread GPU translateY without floating-dock unmount/remount', () => {
  // AndroidKeyboardInsetHostIos provides context with plain root <View>, UI-thread withTiming, and settle notifications
  assert.match(
    hostSource,
    /function AndroidKeyboardInsetHostIos[\s\S]*activeAndroidAnimatedKeyboardInsetHosts \+= 1;[\s\S]*withTiming\(clampedTarget,[\s\S]*IOS_KEYBOARD_EASING[\s\S]*<AndroidKeyboardAnimationContext\.Provider value=\{contextValue\}>\s*<View style=\{styles\.host\}>\{children\}<\/View>/,
    'iOS host must provide UI-thread keyboard sync context on a plain root View',
  );
  assert.match(
    hostSource,
    /keyboardWillShow[\s\S]*keyboardWillChangeFrame[\s\S]*keyboardDidShow[\s\S]*notifyAndroidChartFooterLotKeyboardSettled\('open'\)[\s\S]*keyboardWillHide[\s\S]*keyboardDidHide[\s\S]*notifyAndroidChartFooterLotKeyboardSettled\('closed'\)/,
    'iOS host must animate on keyboardWillShow/Hide/ChangeFrame and notify settle on DidShow/DidHide',
  );

  // ChartScreen enables GPU inline footer lot translate on BOTH Android and iOS and suppresses floating dock remount
  assert.match(
    chartScreenSource,
    /canUseAndroidFooterLotTranslateRef\.current =\s*\(Platform\.OS === 'android' \|\| Platform\.OS === 'ios'\)/,
    'ChartScreen must enable GPU footer lot translate mode on both Android and iOS',
  );
  assert.match(
    chartScreenSource,
    /showFloatingFooterTradeRow:\s*effectiveMountFloatingFooterTradeRow,\s*floatingFooterTradeRowVisible:\s*effectiveFloatingFooterTradeRowVisible/,
    'ChartTradeOverlayLayer must receive effectiveMount/Visible floating dock flags so iOS never mounts a duplicate floating dock',
  );
  assert.match(
    chartScreenSource,
    /showFloatingFooterTradeRow=\{!chartWindows\.isSplit && effectiveMountFloatingFooterTradeRow\}/,
    'Bottom ChartTradeInlineFooter must stay persistently mounted during iOS GPU translate mode',
  );
  assert.match(
    chartScreenSource,
    /androidFooterLotKeyboardHeightShared\.value - iosFooterRestingBottomGapShared\.value/,
    'iOS GPU translateY must subtract the measured resting bottom gap so both iOS < 26 and iOS 26 Liquid Glass tab bars align flush above the Apply bar',
  );
});

const workletsSafetySource = readFileSync(
  join(process.cwd(), 'src/utils/workletsTeardownSafety.ts'),
  'utf8',
);

const shakeHostSource = readFileSync(
  join(process.cwd(), 'src/features/settings/shakeToReport/ShakeToReportBugHost.tsx'),
  'utf8',
);

// Mirror of the pure decision in workletsTeardownSafety.ts so the build and
// capability matrix runs under Node without importing react-native.
// Native reads are supplied through the options in this mirror.
function mirrorIsAndroidWorkletsTeardownSafe(options?: {
  platform?: string;
  hasWorkletsTeardownSafeCapability?: boolean;
  nativeBuildVersion?: string | number | null;
}): boolean {
  const platform = options?.platform ?? 'android';
  if (platform !== 'android') {
    return true;
  }
  if (options?.hasWorkletsTeardownSafeCapability === true) {
    return true;
  }
  const raw = options !== undefined && 'nativeBuildVersion' in options
    ? options.nativeBuildVersion
    : null;
  const parsed = typeof raw === 'number'
    ? (Number.isFinite(raw) ? Math.trunc(raw) : Number.NaN)
    : typeof raw === 'string' && raw.trim()
      ? Number.parseInt(raw.trim(), 10)
      : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 103;
}

test('worklets teardown safety matrix fails closed on older Android builds and stays open elsewhere', () => {
  // Non-Android platforms are always safe, even on an old build number.
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'ios', nativeBuildVersion: '102' }), true);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'web', nativeBuildVersion: null }), true);

  // The native capability flag proves safety on its own.
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', hasWorkletsTeardownSafeCapability: true, nativeBuildVersion: '1' }), true);

  // Build numbers at or above the first safe build pass as text or number.
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: '103' }), true);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: 104 }), true);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', hasWorkletsTeardownSafeCapability: false, nativeBuildVersion: '103' }), true);

  // Older, missing, or unreadable build numbers fail closed.
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: '102' }), false);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: 102 }), false);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: null }), false);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: '' }), false);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: 'unknown' }), false);
  assert.equal(mirrorIsAndroidWorkletsTeardownSafe({ platform: 'android' }), false);

  // The production helper exposes the same first safe build and reads the
  // native capability plus the native build version lazily and safely.
  assert.match(workletsSafetySource, /MIN_ANDROID_SAFE_WORKLETS_BUILD = 103/);
  assert.match(workletsSafetySource, /export const isAndroidWorkletsTeardownSafe/);
  assert.match(workletsSafetySource, /platform !== 'android'\) \{\s*return true;/);
  assert.match(workletsSafetySource, /Rtx5BridgeCapabilities/);
  assert.match(workletsSafetySource, /workletsTeardownSafe === true/);
  assert.match(workletsSafetySource, /require\('expo-application'\)/);
  assert.match(workletsSafetySource, /Number\.parseInt\(trimmed, 10\)/);
  assert.match(workletsSafetySource, /parsed >= MIN_ANDROID_SAFE_WORKLETS_BUILD/);
});

test('legacy Android keyboard host uses plain keyboard events with zero animated hooks', () => {
  const legacyStart = hostSource.indexOf('function AndroidKeyboardInsetHostLegacyAndroid');
  assert.ok(legacyStart > 0, 'Legacy Android keyboard host component must exist');
  const legacyEnd = hostSource.indexOf("Matches Apple's native iOS keyboard spring curve", legacyStart);
  assert.ok(legacyEnd > legacyStart, 'Legacy Android host slice must end before the iOS host section');
  const legacySlice = hostSource.slice(legacyStart, legacyEnd);

  assert.doesNotMatch(legacySlice, /useAnimatedKeyboard/);
  assert.doesNotMatch(legacySlice, /useAnimatedStyle/);
  assert.doesNotMatch(legacySlice, /useDerivedValue/);
  assert.doesNotMatch(legacySlice, /useSharedValue/);
  assert.doesNotMatch(legacySlice, /useAnimatedReaction/);
  assert.doesNotMatch(legacySlice, /AndroidKeyboardAnimationContext\.Provider/);

  assert.match(legacySlice, /Keyboard\.addListener\('keyboardDidShow', handleShow\)/);
  assert.match(legacySlice, /Keyboard\.addListener\('keyboardDidHide', handleHide\)/);
  assert.match(legacySlice, /Math\.max\(0, Math\.round\(event\.endCoordinates\?\.height \?\? 0\)\)/);
  assert.match(legacySlice, /const paddingBottom = resolveAndroidRootKeyboardPaddingBottom\(keyboardHeight\);/);
  assert.match(legacySlice, /<View style=\{\[styles\.host, \{ paddingBottom \}\]\}>/);

  // The native animated host stays fully intact for safe builds.
  assert.match(hostSource, /function AndroidKeyboardInsetHostNative/);
  assert.match(hostSource, /ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP = 8/);
  assert.match(hostSource, /chartFooterLotTranslateMode\.value !== 1/);
  assert.match(hostSource, /cancelAnimation\(bottomInsetShared\)/);
  assert.match(hostSource, /cancelAnimation\(keyboard\.height\)/);
  assert.match(hostSource, /cancelAnimation\(keyboard\.state\)/);

  // Older Android builds route to the legacy host; safe builds keep native.
  assert.match(
    hostSource,
    /Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)[\s\S]*<AndroidKeyboardInsetHostLegacyAndroid>/,
    'Unsafe Android builds must render the legacy host',
  );
  assert.match(
    hostSource,
    /isAndroidWorkletsTeardownSafe\(\)[\s\S]*<AndroidKeyboardInsetHostNative>/,
    'Safe Android builds must keep the native animated host',
  );
});

test('shake sensor animated fallback is blocked on unsafe Android builds only', () => {
  assert.match(
    shakeHostSource,
    /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return UNAVAILABLE_SHAKE_SENSOR;\s*\}/,
    'Legacy Android shake fallback must return the unavailable sensor',
  );
  const guardIdx = shakeHostSource.indexOf("Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()");
  const fallbackIdx = shakeHostSource.indexOf('return reanimatedFallback;', guardIdx);
  assert.ok(guardIdx > 0 && fallbackIdx > guardIdx, 'Guard must sit before the animated sensor fallback return');
  // The primary native sensor path stays untouched ahead of the guard.
  assert.match(shakeHostSource, /require\('expo-sensors'\)/);
  assert.match(shakeHostSource, /return available \? accel : UNAVAILABLE_SHAKE_SENSOR;/);
});

test('Android per-tick SVG charts skip gradient definitions and use solid area fills', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
  const cases: Array<{ rel: string; solid: RegExp }> = [
    {
      rel: 'src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{bidAreaPath\} fill=\{resolvedBidColor\} fillOpacity=\{isDark \? 0\.16 : 0\.1\}/,
    },
    {
      rel: 'src/features/modify-position/MiniTickChart.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{bidAreaPath\} fill=\{palette\.bidColor\} fillOpacity=\{isDark \? 0\.13 : 0\.1\}/,
    },
    {
      rel: 'src/features/trade/OrderTypePreviewCard.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{areaPath\} fill=\{T\.accent\} fillOpacity=\{0\.28\}/,
    },
    {
      rel: 'src/features/news/components/NewsEditorialArtwork.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{chart\.areaPath\} fill=\{theme\.strokeColor\} fillOpacity=\{theme\.areaTopOpacity\}/,
    },
  ];
  for (const { rel, solid } of cases) {
    const source = read(rel);
    assert.match(source, /Platform\.OS !== 'android' \? \([\s\S]*?<(?:Svg)?LinearGradient/, `${rel} must skip its SVG gradient definitions on Android`);
    assert.match(source, solid, `${rel} must use a solid fill with opacity on Android`);
    assert.match(source, /fill=(?:\{`url\(#|'url\(#)/, `${rel} must keep the gradient fill on non-Android platforms`);
  }
});

test('legacy Android (#102) lot editing prevents double-lift TabBar collision and Chart eliminates per-tick jank', () => {
  // Root keyboard inset host tracks both native (>=103) and legacy (<103) Android hosts so ChartScreen
  // never stacks chartTabBarKeyboardLift on top of AndroidKeyboardInsetHostLegacyAndroid paddingBottom.
  assert.match(hostSource, /export function isAndroidRootKeyboardInsetHostActive\(\): boolean/);
  assert.match(hostSource, /activeAndroidLegacyKeyboardInsetHosts \+= 1;/);
  assert.match(chartScreenSource, /if \(Platform\.OS === 'android' && isAndroidRootKeyboardInsetHostActive\(\)\) \{\s*return true;\s*\}/);

  // Android live ticks coalesce during active chart touch gestures (66ms) and pace to 50ms on low-RAM devices.
  assert.match(chartScreenSource, /const restingTickIntervalMs = shouldConserveDeviceMemory\(\) \? 50 : 33;/);
  assert.match(chartScreenSource, /!chartTradeLineDragActiveRef\.current && chartViewportTouchActiveRef\.current/);

  // Trade buttons skip Android binary-search adjustsFontSizeToFit on normal prices and Skia blur shadows,
  // and re-arm the lot tap overlay on keyboardDidHide when keyboard drops without editing.
  const tradeButtonsSource = readFileSync(
    join(process.cwd(), 'src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx'),
    'utf8',
  );
  const tradeButtonsStylesSource = readFileSync(
    join(process.cwd(), 'src/features/chart/components/ChartTradeButtonsFeature/styles.ts'),
    'utf8',
  );
  assert.match(tradeButtonsSource, /adjustsFontSizeToFit=\{Platform\.OS === 'ios' \|\| compact \|\| text\.length > 9\}/);
  assert.match(tradeButtonsSource, /Keyboard\.addListener\('keyboardDidHide'/);
  assert.match(tradeButtonsStylesSource, /Platform\.OS === 'ios'[\s\S]*textShadowRadius:\s*1\.5/);

  // WebView skips in-bar period-separator SVG rebuilds, throttles tick health checks, and avoids duplicate bid line redraws.
  const chartWebViewHtmlSource = readFileSync(
    join(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
    'utf8',
  );
  assert.match(chartWebViewHtmlSource, /if \(!isChartMotionActive && appendedNewBar\) \{\s*schedulePeriodSeparatorsUpdate\(\);\s*\}/);
  assert.match(chartWebViewHtmlSource, /if \(marketLiveColor === liveColor\) return;/);

  // MT5-grade lot editing: direct native TextInput tap (no clunky selectTextOnFocus box,
  // full-height hit target, maxLength cap), live red invalid-lot feedback while typing,
  // clean Android keyboardDidHide blur, bare "." recovery, and worklet-free RN NativeAnimated
  // GPU translateY (`useNativeDriver: true`) on legacy Android (#102) so SELL/lot/BUY + TabBar
  // glide smoothly at 60/120fps with zero root relayout and zero keyboard collision.
  assert.match(tradeButtonsSource, /selectTextOnFocus=\{false\}/);
  assert.match(tradeButtonsSource, /maxLength=\{12\}/);
  assert.match(tradeButtonsSource, /const liveLotInvalid = React\.useMemo/);
  assert.match(tradeButtonsSource, /liveLotInvalid && \{ color: INVALID_LOT_COLOR \}/);
  assert.match(tradeButtonsSource, /input\.blur\(\);/);
  assert.match(tradeButtonsSource, /onTouchStart=\{handleLotCenterTouchStart\}/);
  assert.match(tradeButtonsStylesSource, /actionLotInput:\s*\{\s*width:\s*'100%',\s*height:\s*'100%'/);
  assert.match(chartScreenSource, /if \(!nextDraft\.trim\(\) \|\| !\/\\d\/\.test\(nextDraft\)\)/);
  assert.match(hostSource, /RNAnimated\.timing\(translateYAnim,[\s\S]*useNativeDriver:\s*true/);
  assert.match(hostSource, /AndroidLegacyAnimatedTabBarLiftInner/);
});
