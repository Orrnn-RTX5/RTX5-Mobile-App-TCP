// ============================================================================
// FILE: src/ui/components/AndroidKeyboardInsetHost.tsx
// ============================================================================
//
// Synchronizes Android keyboard transitions frame-by-frame with the system IME
// animation using Reanimated's `useAnimatedKeyboard`
// (`WindowInsetsAnimationCompat` on the Android UI thread).
//
// Two-tier strategy for zero-flicker, MT5-smooth motion on Android:
//   1. Default screens (Login, Register, Order Ticket, Symbol Picker, Trade
//      Sheet): smoothly animates root `paddingBottom` on the UI thread,
//      replacing legacy Android `adjustResize`'s 1-frame snap.
//   2. Chart footer lot editor (`chartFooterLotTranslateMode === 1`): keeps
//      root `paddingBottom` at 0 (zero Fabric shadow-tree re-layouts of the
//      5 mounted tabs + chart WebView), pauses live quote React commits during
//      the ~210 ms OPENING/CLOSING glide so Reanimated's Fabric commit hook
//      never skips frames mid-transition, and exposes the live UI-thread `lift`
//      SharedValue so ONLY the lightweight bottom Tab Bar (with an opaque
//      bottom skirt) and Chart Trade Footer glide via pure GPU
//      `transform: [{ translateY: -lift }]` locked 1-to-1 with Gboard.
// ============================================================================

import {
  createContext,
  memo,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
} from 'react';
import { Keyboard, Platform, StyleSheet, View } from 'react-native';
import Animated, {
  KeyboardState,
  runOnJS,
  type SharedValue,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pauseLiveQuoteSnapshotNotifications } from '../../features/quotes/useLiveQuotes';
import { pauseLiveSymbolQuoteNotifications } from '../../query/websocket';
import { useThemeMode } from '../../state/themeMode';
import { GDark } from '../theme/glass';
import {
  clearAndroidKeyboardGlidePaused,
  markAndroidKeyboardGlidePaused,
} from './androidKeyboardGlideState';

let activeAndroidAnimatedKeyboardInsetHosts = 0;

// Short-lived live-tick pause handles held ONLY while Gboard is actively
// sliding open or closed during Chart footer lot GPU-translate mode (~210 ms).
// Pausing quote commits prevents Fabric ShadowTree commits from triggering
// Reanimated's `shouldReanimatedSkipCommit()` mid-glide.
const ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS = 700;
let activeKeyboardGlideSnapshotPauseRelease: (() => void) | null = null;
let activeKeyboardGlideSymbolPauseRelease: (() => void) | null = null;

export type AndroidChartFooterLotKeyboardSettledState = 'open' | 'closed';
type KeyboardSettledListener = (state: AndroidChartFooterLotKeyboardSettledState) => void;
const chartFooterLotKeyboardSettledListeners = new Set<KeyboardSettledListener>();

/**
 * Pause live quote/symbol React commits for the duration of a native Android or
 * iOS keyboard open/close glide (auto-releases via failsafe timeout).
 */
export function pauseAndroidKeyboardGlideLiveWork(
  durationMs: number = ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS,
): void {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return;
  }

  markAndroidKeyboardGlidePaused(durationMs);

  const prevSnapshotRelease = activeKeyboardGlideSnapshotPauseRelease;
  activeKeyboardGlideSnapshotPauseRelease = pauseLiveQuoteSnapshotNotifications(durationMs);
  prevSnapshotRelease?.();

  const prevSymbolRelease = activeKeyboardGlideSymbolPauseRelease;
  activeKeyboardGlideSymbolPauseRelease = pauseLiveSymbolQuoteNotifications(durationMs);
  prevSymbolRelease?.();
}

/**
 * Immediately resume live quote/symbol React commits once the Android keyboard
 * animation settles to OPEN or CLOSED.
 */
export function resumeAndroidKeyboardGlideLiveWork(): void {
  const snapshotRelease = activeKeyboardGlideSnapshotPauseRelease;
  activeKeyboardGlideSnapshotPauseRelease = null;
  snapshotRelease?.();

  const symbolRelease = activeKeyboardGlideSymbolPauseRelease;
  activeKeyboardGlideSymbolPauseRelease = null;
  symbolRelease?.();

  clearAndroidKeyboardGlidePaused();
}

/**
 * Subscribe to UI-thread Android IME settle events ('open' | 'closed') while
 * Chart footer lot GPU-translate mode is active.
 */
export function subscribeAndroidChartFooterLotKeyboardSettled(
  listener: KeyboardSettledListener,
): () => void {
  chartFooterLotKeyboardSettledListeners.add(listener);
  return () => {
    chartFooterLotKeyboardSettledListeners.delete(listener);
  };
}

function notifyAndroidChartFooterLotKeyboardSettled(
  state: AndroidChartFooterLotKeyboardSettledState,
): void {
  resumeAndroidKeyboardGlideLiveWork();
  chartFooterLotKeyboardSettledListeners.forEach((listener) => {
    listener(state);
  });
}

export type AndroidChartFooterLotKeyboardSync = {
  /** UI-thread lift in DIPs: `max(0, keyboardHeight - bottomSafeInset)`. */
  lift: SharedValue<number>;
  /** Raw UI-thread keyboard height in points/DIPs (including iOS InputAccessoryView). */
  keyboardHeight: SharedValue<number>;
  /** 1 while Chart footer lot GPU-translate mode owns keyboard avoidance, 0 otherwise. */
  chartFooterLotTranslateMode: SharedValue<number>;
  /** 1 while the Chart footer lot editor is actively focused, 0 once editing ends. */
  chartFooterLotEditorActive: SharedValue<number>;
};

const AndroidKeyboardAnimationContext =
  createContext<AndroidChartFooterLotKeyboardSync | null>(null);

/**
 * Pure helper computing the lift needed to keep bottom chrome flush with the
 * rising/falling Android IME top edge when edge-to-edge system bars are
 * translucent.
 */
export function resolveAndroidKeyboardPaddingBottom(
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

/**
 * Returns true on Android and iOS while `AndroidKeyboardInsetHost` is mounted
 * and driving keyboard transitions smoothly on the UI thread.
 */
export function isAndroidAnimatedKeyboardInsetActive(): boolean {
  return (Platform.OS === 'android' || Platform.OS === 'ios') && activeAndroidAnimatedKeyboardInsetHosts > 0;
}

/**
 * Returns the UI-thread Android keyboard sync shared values (or `null` on
 * iOS/web or outside `AndroidKeyboardInsetHost`).
 */
export function useAndroidChartFooterLotKeyboardSync(): AndroidChartFooterLotKeyboardSync | null {
  return useContext(AndroidKeyboardAnimationContext);
}

function AndroidKeyboardInsetHostNative({ children }: PropsWithChildren) {
  const insets = useSafeAreaInsets();
  const bottomInsetShared = useSharedValue(insets.bottom);
  const chartFooterLotTranslateMode = useSharedValue(0);
  const chartFooterLotEditorActive = useSharedValue(0);

  useEffect(() => {
    bottomInsetShared.value = insets.bottom;
  }, [bottomInsetShared, insets.bottom]);

  useEffect(() => {
    activeAndroidAnimatedKeyboardInsetHosts += 1;

    return () => {
      activeAndroidAnimatedKeyboardInsetHosts = Math.max(
        0,
        activeAndroidAnimatedKeyboardInsetHosts - 1,
      );
      resumeAndroidKeyboardGlideLiveWork();
    };
  }, []);

  const keyboard = useAnimatedKeyboard({
    isStatusBarTranslucentAndroid: true,
    isNavigationBarTranslucentAndroid: true,
  });

  const lift = useDerivedValue(() => {
    const rawKeyboardHeight = keyboard.height.value;
    const rawBottomInset = bottomInsetShared.value;
    return rawKeyboardHeight > 0
      ? Math.max(0, rawKeyboardHeight - Math.max(0, rawBottomInset))
      : 0;
  });

  const handleKeyboardGlideStart = useCallback(() => {
    pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
  }, []);

  const handleKeyboardGlideSettled = useCallback(
    (settled: AndroidChartFooterLotKeyboardSettledState) => {
      notifyAndroidChartFooterLotKeyboardSettled(settled);
    },
    [],
  );

  // Coordinate live-quote pausing, post-glide React commits, and releasing
  // Chart GPU-translate mode back to root padding mode once Gboard finishes
  // opening or closing.
  useAnimatedReaction(
    () => ({
      mode: chartFooterLotTranslateMode.value,
      active: chartFooterLotEditorActive.value,
      height: keyboard.height.value,
      state: keyboard.state.value,
    }),
    (current, previous) => {
      if (current.mode !== 1) {
        return;
      }

      const prevState = previous?.state;
      if (
        current.state !== prevState &&
        (current.state === KeyboardState.OPENING ||
          current.state === KeyboardState.CLOSING)
      ) {
        runOnJS(handleKeyboardGlideStart)();
      }

      if (
        current.state === KeyboardState.OPEN &&
        prevState !== KeyboardState.OPEN &&
        current.height > 0
      ) {
        runOnJS(handleKeyboardGlideSettled)('open');
      }

      if (
        current.height <= 0 &&
        current.state === KeyboardState.CLOSED
      ) {
        const justClosed =
          prevState !== KeyboardState.CLOSED ||
          (previous?.height ?? 0) > 0 ||
          previous?.active === 1;

        if (justClosed) {
          runOnJS(handleKeyboardGlideSettled)('closed');
        }

        if (current.active === 0) {
          chartFooterLotTranslateMode.value = 0;
        }
      }
    },
  );

  // On Android, animate root paddingBottom for non-Chart screens (zero when Chart
  // footer GPU-translate mode owns avoidance). On iOS, keep root paddingBottom at
  // 0 so screens using native KeyboardAvoidingView never double-pad while Chart
  // footer GPU-translate mode reads `keyboardHeight` at 60/120Hz on the UI thread.
  const animatedStyle = useAnimatedStyle(() => ({
    paddingBottom:
      Platform.OS === 'android'
        ? (chartFooterLotTranslateMode.value === 1 ? 0 : lift.value)
        : 0,
  }));

  const contextValue = useMemo<AndroidChartFooterLotKeyboardSync>(
    () => ({
      lift,
      keyboardHeight: keyboard.height,
      chartFooterLotTranslateMode,
      chartFooterLotEditorActive,
    }),
    [chartFooterLotEditorActive, chartFooterLotTranslateMode, keyboard.height, lift],
  );

  return (
    <AndroidKeyboardAnimationContext.Provider value={contextValue}>
      <Animated.View style={[styles.host, animatedStyle]}>
        {children}
      </Animated.View>
    </AndroidKeyboardAnimationContext.Provider>
  );
}

function AndroidKeyboardInsetHostIos({ children }: PropsWithChildren) {
  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardWillShow', () => {
      pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
    });
    const didShowSub = Keyboard.addListener('keyboardDidShow', () => {
      resumeAndroidKeyboardGlideLiveWork();
    });
    const hideSub = Keyboard.addListener('keyboardWillHide', () => {
      pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
    });
    const didHideSub = Keyboard.addListener('keyboardDidHide', () => {
      resumeAndroidKeyboardGlideLiveWork();
    });

    return () => {
      showSub.remove();
      didShowSub.remove();
      hideSub.remove();
      didHideSub.remove();
      resumeAndroidKeyboardGlideLiveWork();
    };
  }, []);

  return <View style={styles.host}>{children}</View>;
}

export function AndroidKeyboardInsetHost({ children }: PropsWithChildren) {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return <>{children}</>;
  }

  // On iOS, avoid mounting Reanimated's `useAnimatedKeyboard()` + root
  // `<Animated.View>` wrapper (root `paddingBottom` was always 0 on iOS).
  // Keep lightweight native keyboard-glide live-tick pausing via `Keyboard`.
  if (Platform.OS === 'ios') {
    return (
      <AndroidKeyboardInsetHostIos>
        {children}
      </AndroidKeyboardInsetHostIos>
    );
  }

  return (
    <AndroidKeyboardInsetHostNative>
      {children}
    </AndroidKeyboardInsetHostNative>
  );
}

const AndroidAnimatedTabBarLiftInner = memo(function AndroidAnimatedTabBarLiftInner({
  keyboardSync,
  children,
}: PropsWithChildren<{ keyboardSync: AndroidChartFooterLotKeyboardSync }>) {
  const themeMode = useThemeMode();
  const lift = keyboardSync.lift;
  const translateMode = keyboardSync.chartFooterLotTranslateMode;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateMode.value === 1 ? -lift.value : 0 }],
  }));

  const skirtBackgroundColor = themeMode === 'dark' ? GDark.bg : '#ffffff';

  return (
    <Animated.View style={[styles.androidTabBarLiftHost, animatedStyle]}>
      {children}
      <View
        pointerEvents="none"
        style={[
          styles.androidTabBarKeyboardSkirt,
          { backgroundColor: skirtBackgroundColor },
        ]}
      />
    </Animated.View>
  );
});

/**
 * Pure GPU-compositor lift wrapper for the bottom tab bar on Android while the
 * Chart footer lot editor is active. Translating only the tab bar (instead of
 * animating root `paddingBottom`) avoids 5-tab Fabric shadow-tree re-layouts.
 * Only `transform` lives inside `useAnimatedStyle`, and an opaque theme-matched
 * skirt below the tab bar prevents chart content from ever peeking through a
 * sub-frame gap above Gboard (matching MT5's solid lower backdrop).
 */
export const AndroidAnimatedTabBarLift = memo(function AndroidAnimatedTabBarLift({
  children,
}: PropsWithChildren) {
  const keyboardSync = useAndroidChartFooterLotKeyboardSync();

  if (Platform.OS !== 'android' || !keyboardSync) {
    return <>{children}</>;
  }

  return (
    <AndroidAnimatedTabBarLiftInner keyboardSync={keyboardSync}>
      {children}
    </AndroidAnimatedTabBarLiftInner>
  );
});

const styles = StyleSheet.create({
  host: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },

  // Keeps the Android lifted tab bar above retained scene layers without mutating zIndex per frame.
  androidTabBarLiftHost: {
    position: 'relative',
    zIndex: 30,
    overflow: 'visible',
  },

  // Opaque curtain directly beneath the tab bar (off-screen at rest, covering the
  // IME area when lifted so chart candles/axes can never peek through below the tab bar).
  androidTabBarKeyboardSkirt: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '100%',
    height: 640,
  },
});
