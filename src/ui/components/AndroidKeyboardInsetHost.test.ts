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
    /paddingBottom:\s*Platform\.OS === 'android'\s*\?\s*\(chartFooterLotTranslateMode\.value === 1 \? 0 : lift\.value\)\s*:\s*0/,
    'Root host must skip Fabric shadow-tree paddingBottom re-layout in Chart GPU translate mode and stay 0 on iOS',
  );

  assert.match(
    hostSource,
    /if \(Platform\.OS !== 'android' && Platform\.OS !== 'ios'\)/,
    'Keyboard inset host must mount on Android and iOS while remaining a zero-overhead passthrough on web',
  );

  assert.match(
    hostSource,
    /if \(Platform\.OS !== 'android' \|\| !keyboardSync\)/,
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
