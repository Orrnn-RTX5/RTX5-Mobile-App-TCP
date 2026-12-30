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
  useRef,
  useState,
} from 'react';
import {
  Animated as RNAnimated,
  AppState,
  Dimensions,
  Easing as RNEasing,
  Keyboard,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Animated, {
  cancelAnimation,
  Easing,
  KeyboardState,
  runOnJS,
  type SharedValue,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pauseLiveQuoteSnapshotNotifications } from '../../features/quotes/useLiveQuotes';
import { pauseLiveSymbolQuoteNotifications } from '../../query/websocket';
import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';
import { useThemeMode } from '../../state/themeMode';
import { GDark } from '../theme/glass';
import {
  clearAndroidKeyboardGlidePaused,
  markAndroidKeyboardGlidePaused,
} from './androidKeyboardGlideState';

// Quantization step (in dp) for Android root `paddingBottom` during active IME
// OPENING/CLOSING glides on non-Chart screens. Eliminates sub-pixel and cubic-out
// deceleration-tail Fabric full-tree Yoga relayouts while settled OPEN/CLOSED snaps
// to exact integer dp and Chart GPU-translate mode stays continuous 1:1.
const ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP = 8;

let activeAndroidAnimatedKeyboardInsetHosts = 0;
let activeAndroidLegacyKeyboardInsetHosts = 0;

// Short-lived live-tick pause handles held ONLY while Gboard is actively
// sliding open or closed during Chart footer lot GPU-translate mode (~210 ms).
// Pausing quote commits prevents Fabric ShadowTree commits from triggering
// Reanimated's `shouldReanimatedSkipCommit()` mid-glide.
const ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS = 700;
let activeKeyboardGlideSnapshotPauseRelease: (() => void) | null = null;
let activeKeyboardGlideSymbolPauseRelease: (() => void) | null = null;

export type AndroidChartFooterLotKeyboardSettledState = 'open' | 'closed';
type KeyboardSettledListener = (state: AndroidChartFooterLotKeyboardSettledState) => void;
type KeyboardClosingListener = () => void;
const chartFooterLotKeyboardSettledListeners = new Set<KeyboardSettledListener>();
const chartFooterLotKeyboardClosingListeners = new Set<KeyboardClosingListener>();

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

/**
 * Subscribe to UI-thread Android IME CLOSING transitions (e.g. hardware Back
 * key or Gboard hide chevron) while Chart footer lot GPU-translate mode is
 * active, so the lot TextInput can blur immediately at frame 0 of close.
 */
export function subscribeAndroidChartFooterLotKeyboardClosing(
  listener: KeyboardClosingListener,
): () => void {
  chartFooterLotKeyboardClosingListeners.add(listener);
  return () => {
    chartFooterLotKeyboardClosingListeners.delete(listener);
  };
}

function notifyAndroidChartFooterLotKeyboardClosing(): void {
  chartFooterLotKeyboardClosingListeners.forEach((listener) => {
    listener();
  });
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

const ANDROID_LEGACY_LAST_KBD_HEIGHT_STORAGE_KEY = '@rtx5:android_legacy_last_kbd_height_dp';
let cachedLegacyAndroidKeyboardHeightDp = 0;

export type AndroidLegacyChartFooterLotKeyboardSync = {
  /** Native-driver RN Animated.Value translating bottom dock & tab bar (`0` at rest, `-lift` open). */
  translateYAnim: RNAnimated.Value;
  /** Native-driver opacity (`0` at rest, `1` while Chart lot GPU-translate mode is active). */
  skirtOpacityAnim: RNAnimated.Value;
  /** Begins a smooth 120fps native-driver GPU glide upward in lockstep with Gboard (zero root relayout). */
  beginChartLotOpen: () => void;
  /** Begins a smooth 120fps native-driver GPU glide downward on Done/Chart-tap ('explicit') or Back/chevron ('keyboardDidHide'). */
  beginChartLotClose: (source: 'explicit' | 'keyboardDidHide') => void;
  /** Immediately resets GPU translation to 0 (used on tab blur / trade sheet open / picker open). */
  resetChartLotImmediate: () => void;
  /** Returns true while legacy Chart lot GPU-translate mode currently owns keyboard avoidance. */
  isChartLotGpuActive: () => boolean;
};

const AndroidLegacyChartLotKeyboardContext =
  createContext<AndroidLegacyChartFooterLotKeyboardSync | null>(null);

/**
 * Returns the worklet-free native-driver RN Animated keyboard sync on legacy
 * Android builds (< 103), or `null` on iOS / web / Reanimated-safe builds.
 */
export function useAndroidLegacyChartFooterLotKeyboardSync(): AndroidLegacyChartFooterLotKeyboardSync | null {
  return useContext(AndroidLegacyChartLotKeyboardContext);
}

/**
 * Pure helper computing the Chart GPU-translate lift needed to keep bottom
 * chrome (which already rests above `bottomSafeInset`) flush with the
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
 * Pure helper computing the root container's `paddingBottom` on edge-to-edge
 * Android screens (whose root host extends to the physical screen bottom).
 * Uses the full IME height without subtracting `bottomSafeInset` so 3-button
 * navigation bars (48–56 dp) do not cause a shortfall under the keyboard.
 */
export function resolveAndroidRootKeyboardPaddingBottom(
  keyboardHeight: number,
): number {
  const normalizedKeyboardHeight =
    Number.isFinite(keyboardHeight) && keyboardHeight > 0 ? keyboardHeight : 0;

  return normalizedKeyboardHeight > 0 ? Math.max(0, Math.round(normalizedKeyboardHeight)) : 0;
}

/**
 * Returns true on Android and iOS while `AndroidKeyboardInsetHost` is mounted
 * and driving keyboard transitions smoothly on the UI thread.
 */
export function isAndroidAnimatedKeyboardInsetActive(): boolean {
  return (Platform.OS === 'android' || Platform.OS === 'ios') && activeAndroidAnimatedKeyboardInsetHosts > 0;
}

/**
 * Returns true on Android whenever ANY root `AndroidKeyboardInsetHost`
 * (either the Reanimated UI-thread host on builds >= 103 or the plain legacy
 * `paddingBottom` host on builds < 103) already owns root keyboard resizing.
 * ChartScreen uses this to guarantee `chartTabBarKeyboardLift` stays 0 and
 * never double-lifts the bottom tab bar on top of the resized root container.
 */
export function isAndroidRootKeyboardInsetHostActive(): boolean {
  return (
    Platform.OS === 'android' &&
    (activeAndroidAnimatedKeyboardInsetHosts > 0 || activeAndroidLegacyKeyboardInsetHosts > 0)
  );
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
    const safeBottom = Number.isFinite(insets.bottom) && insets.bottom > 0 ? insets.bottom : 0;
    if (bottomInsetShared.value !== safeBottom) {
      bottomInsetShared.value = safeBottom;
    }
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

  // Continuous 1:1 Chart translate lift: Chart's bottom dock already sits above
  // `safeBottomInset`, so subtract the bottom system bar inset from the IME height.
  const lift = useDerivedValue(() => {
    const rawKeyboardHeight = keyboard.height.value;
    if (!Number.isFinite(rawKeyboardHeight) || rawKeyboardHeight <= 0) {
      return 0;
    }
    const rawBottomInset = bottomInsetShared.value;
    const safeBottomInset =
      Number.isFinite(rawBottomInset) && rawBottomInset > 0 ? rawBottomInset : 0;
    return Math.max(0, rawKeyboardHeight - safeBottomInset);
  });

  // Cancel every Android shared value on unmount and on backgrounding so no
  // worklet retains stale Fabric ShadowNodes across Activity teardown
  // (mirrors the iOS branch's cancelAnimation cleanup).
  useEffect(() => {
    const cancelAndroidKeyboardAnimations = () => {
      cancelAnimation(bottomInsetShared);
      cancelAnimation(chartFooterLotTranslateMode);
      cancelAnimation(chartFooterLotEditorActive);
      cancelAnimation(keyboard.height);
      cancelAnimation(keyboard.state);
    };
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        cancelAndroidKeyboardAnimations();
      }
    });
    return () => {
      appStateSub.remove();
      cancelAndroidKeyboardAnimations();
    };
  }, [bottomInsetShared, chartFooterLotEditorActive, chartFooterLotTranslateMode, keyboard.height, keyboard.state]);

  // Root container `paddingBottom` for non-Chart screens under Android edge-to-edge:
  // the root host sits at the physical screen bottom (y = screenHeight), so use the
  // full IME height (eliminating the 48–56 dp shortfall on 3-button navigation bars).
  // Quantizes to 8 dp steps during OPENING/CLOSING glides and snaps to exact 0 / full
  // integer dp once settled.
  const rootPaddingBottom = useDerivedValue(() => {
    if (Platform.OS !== 'android' || chartFooterLotTranslateMode.value === 1) {
      return 0;
    }
    const rawKeyboardHeight = keyboard.height.value;
    if (!Number.isFinite(rawKeyboardHeight) || rawKeyboardHeight <= 0) {
      return 0;
    }
    const kbState = keyboard.state.value;
    if (kbState === KeyboardState.OPENING || kbState === KeyboardState.CLOSING) {
      return (
        Math.round(rawKeyboardHeight / ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP) *
        ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP
      );
    }
    return Math.max(0, Math.round(rawKeyboardHeight));
  });

  const handleKeyboardGlideStart = useCallback((isClosing: boolean) => {
    pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
    if (isClosing) {
      notifyAndroidChartFooterLotKeyboardClosing();
    }
  }, []);

  const handleKeyboardGlideSettled = useCallback(
    (settled: AndroidChartFooterLotKeyboardSettledState) => {
      notifyAndroidChartFooterLotKeyboardSettled(settled);
    },
    [],
  );

  // Coordinate live-quote pausing, post-glide React commits, and releasing
  // Chart GPU-translate mode back to root padding mode once Gboard finishes
  // opening or closing. Short-circuits with `null` when translate mode is off
  // so non-Chart Android keyboard glides allocate zero UI-thread objects.
  useAnimatedReaction(
    () => {
      if (chartFooterLotTranslateMode.value !== 1) {
        return null;
      }
      return {
        mode: 1 as const,
        active: chartFooterLotEditorActive.value,
        height: keyboard.height.value,
        state: keyboard.state.value,
      };
    },
    (current, previous) => {
      if (!current) {
        return;
      }

      const prevState = previous?.state;
      if (
        current.state !== prevState &&
        (current.state === KeyboardState.OPENING ||
          current.state === KeyboardState.CLOSING)
      ) {
        runOnJS(handleKeyboardGlideStart)(current.state === KeyboardState.CLOSING);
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
        ? (chartFooterLotTranslateMode.value === 1 ? 0 : rootPaddingBottom.value)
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

// Plain legacy Android host for older shipped binaries whose native
// worklet teardown path is unsafe. This branch uses only standard React
// state, standard keyboard events, and RN core NativeAnimated (zero
// Reanimated worklets / shared objects). It deliberately renders without
// the Reanimated animation sync context while providing a dedicated
// worklet-free RN Animated GPU translateY driver for Chart footer lot editing
// so SELL/lot/BUY + the bottom Tab Bar glide smoothly at 60/120fps with zero
// full-app root paddingBottom relayouts and zero keyboard overlap.
function AndroidKeyboardInsetHostLegacyAndroid({ children }: PropsWithChildren) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const bottomInsetRef = useRef(insets.bottom);
  bottomInsetRef.current = Number.isFinite(insets.bottom) && insets.bottom > 0 ? insets.bottom : 0;
  const windowHeightRef = useRef(windowHeight);
  windowHeightRef.current = windowHeight;

  const translateYAnim = useRef(new RNAnimated.Value(0)).current;
  const skirtOpacityAnim = useRef(new RNAnimated.Value(0)).current;
  const legacyChartLotGpuActiveRef = useRef(false);
  const editorOpenRef = useRef(false);
  const openAnimatingRef = useRef(false);
  const pendingOpenSettleRef = useRef(false);
  const closingExplicitRef = useRef(false);
  const activeTargetLiftRef = useRef(0);
  const openFailsafeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Warm the last measured IME height once asynchronously so even cold-start
  // open #1 predicts the exact device keyboard height to the pixel.
  useEffect(() => {
    if (cachedLegacyAndroidKeyboardHeightDp > 0) {
      return;
    }
    let cancelled = false;
    AsyncStorage.getItem(ANDROID_LEGACY_LAST_KBD_HEIGHT_STORAGE_KEY)
      .then((raw) => {
        if (cancelled || !raw) return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 180 && parsed <= 520) {
          cachedLegacyAndroidKeyboardHeightDp = Math.round(parsed);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const clearOpenFailsafe = useCallback(() => {
    if (openFailsafeTimerRef.current !== null) {
      clearTimeout(openFailsafeTimerRef.current);
      openFailsafeTimerRef.current = null;
    }
  }, []);

  const finalizeChartLotClose = useCallback(() => {
    clearOpenFailsafe();
    if (editorOpenRef.current) {
      return;
    }
    openAnimatingRef.current = false;
    pendingOpenSettleRef.current = false;
    closingExplicitRef.current = false;
    legacyChartLotGpuActiveRef.current = false;
    activeTargetLiftRef.current = 0;
    translateYAnim.stopAnimation();
    translateYAnim.setValue(0);
    skirtOpacityAnim.setValue(0);
    notifyAndroidChartFooterLotKeyboardSettled('closed');
  }, [clearOpenFailsafe, skirtOpacityAnim, translateYAnim]);

  const beginChartLotClose = useCallback(
    (source: 'explicit' | 'keyboardDidHide') => {
      clearOpenFailsafe();
      if (!legacyChartLotGpuActiveRef.current) {
        return;
      }
      if (source === 'keyboardDidHide' && closingExplicitRef.current) {
        return;
      }
      editorOpenRef.current = false;
      openAnimatingRef.current = false;
      pendingOpenSettleRef.current = false;
      closingExplicitRef.current = true;
      activeTargetLiftRef.current = 0;
      pauseAndroidKeyboardGlideLiveWork(source === 'explicit' ? 300 : 210);

      translateYAnim.stopAnimation();
      RNAnimated.timing(translateYAnim, {
        toValue: 0,
        // Match Android 14 IME dismiss physics measured at 24fps:
        // - Explicit dismiss (Done / Chart tap): wait ~44ms for InputMethodManager
        //   IPC to start sliding Gboard down, then glide with a gentle S-curve so
        //   SELL/lot/BUY + Tab Bar never dip behind Gboard keys 1-2-3 / 4-5-6.
        // - Back / hide chevron (keyboardDidHide): Gboard is already ~50ms into
        //   descent, so glide down over 140ms flush above Gboard's top edge.
        delay: source === 'explicit' ? 44 : 0,
        duration: source === 'explicit' ? 170 : 140,
        easing:
          source === 'explicit'
            ? RNEasing.bezier(0.32, 0.12, 0.25, 1)
            : RNEasing.bezier(0.2, 0.72, 0.28, 1),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && !editorOpenRef.current) {
          finalizeChartLotClose();
        }
      });
    },
    [clearOpenFailsafe, finalizeChartLotClose, translateYAnim],
  );

  const beginChartLotOpen = useCallback(() => {
    clearOpenFailsafe();
    const alreadyOpen = editorOpenRef.current && legacyChartLotGpuActiveRef.current;
    editorOpenRef.current = true;
    closingExplicitRef.current = false;
    legacyChartLotGpuActiveRef.current = true;
    skirtOpacityAnim.setValue(1);
    pauseAndroidKeyboardGlideLiveWork(340);

    // Ensure root paddingBottom stays 0 while GPU translate mode owns Chart lot avoidance.
    setKeyboardHeight((prev) => (prev === 0 ? prev : 0));

    const fallbackKbdHeight =
      cachedLegacyAndroidKeyboardHeightDp > 0
        ? cachedLegacyAndroidKeyboardHeightDp
        : Math.round(
            Math.min(
              340,
              Math.max(250, (Number.isFinite(windowHeightRef.current) ? windowHeightRef.current : 840) * 0.32),
            ),
          );
    const predictedLift = resolveAndroidKeyboardPaddingBottom(
      fallbackKbdHeight,
      bottomInsetRef.current,
    );

    if (!alreadyOpen || Math.abs(activeTargetLiftRef.current - predictedLift) >= 1) {
      activeTargetLiftRef.current = predictedLift;
      openAnimatingRef.current = true;
      pendingOpenSettleRef.current = false;
      translateYAnim.stopAnimation();
      RNAnimated.timing(translateYAnim, {
        toValue: -predictedLift,
        // 56ms matches Android 14 Gboard entry latency after native EditText focus so
        // the bar lifts in lockstep with Gboard's rising top edge (zero early gap).
        delay: alreadyOpen ? 0 : 56,
        duration: alreadyOpen ? 75 : 175,
        easing: RNEasing.bezier(0.18, 0.86, 0.26, 1),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && editorOpenRef.current) {
          openAnimatingRef.current = false;
          if (pendingOpenSettleRef.current) {
            pendingOpenSettleRef.current = false;
            notifyAndroidChartFooterLotKeyboardSettled('open');
          } else {
            resumeAndroidKeyboardGlideLiveWork();
          }
        }
      });
    }

    // Failsafe: if focus succeeded but the OS suppressed the soft keyboard (e.g. hardware keyboard),
    // avoid holding an empty lift indefinitely.
    openFailsafeTimerRef.current = setTimeout(() => {
      openFailsafeTimerRef.current = null;
      openAnimatingRef.current = false;
      resumeAndroidKeyboardGlideLiveWork();
    }, 650);
  }, [clearOpenFailsafe, skirtOpacityAnim, translateYAnim]);

  const resetChartLotImmediate = useCallback(() => {
    clearOpenFailsafe();
    editorOpenRef.current = false;
    openAnimatingRef.current = false;
    pendingOpenSettleRef.current = false;
    closingExplicitRef.current = false;
    legacyChartLotGpuActiveRef.current = false;
    activeTargetLiftRef.current = 0;
    translateYAnim.stopAnimation();
    translateYAnim.setValue(0);
    skirtOpacityAnim.setValue(0);
    resumeAndroidKeyboardGlideLiveWork();
  }, [clearOpenFailsafe, skirtOpacityAnim, translateYAnim]);

  const isChartLotGpuActive = useCallback(() => legacyChartLotGpuActiveRef.current, []);

  useEffect(() => {
    activeAndroidLegacyKeyboardInsetHosts += 1;
    const handleShow = (event: { endCoordinates?: { height?: number } }) => {
      const nextHeight = Math.max(0, Math.round(event.endCoordinates?.height ?? 0));
      if (nextHeight >= 180 && nextHeight <= 520) {
        if (Math.abs(cachedLegacyAndroidKeyboardHeightDp - nextHeight) >= 2) {
          cachedLegacyAndroidKeyboardHeightDp = nextHeight;
          AsyncStorage.setItem(ANDROID_LEGACY_LAST_KBD_HEIGHT_STORAGE_KEY, String(nextHeight)).catch(
            () => {},
          );
        } else if (cachedLegacyAndroidKeyboardHeightDp === 0) {
          cachedLegacyAndroidKeyboardHeightDp = nextHeight;
        }
      }

      if (legacyChartLotGpuActiveRef.current && editorOpenRef.current) {
        clearOpenFailsafe();
        const exactLift = resolveAndroidKeyboardPaddingBottom(nextHeight, bottomInsetRef.current);
        if (Math.abs(activeTargetLiftRef.current - exactLift) >= 1) {
          activeTargetLiftRef.current = exactLift;
          openAnimatingRef.current = true;
          pendingOpenSettleRef.current = false;
          translateYAnim.stopAnimation();
          RNAnimated.timing(translateYAnim, {
            toValue: -exactLift,
            duration: 75,
            easing: RNEasing.out(RNEasing.cubic),
            useNativeDriver: true,
          }).start(({ finished }) => {
            if (finished && editorOpenRef.current) {
              openAnimatingRef.current = false;
              notifyAndroidChartFooterLotKeyboardSettled('open');
            }
          });
        } else if (openAnimatingRef.current) {
          // Keep live ticks paused until the in-flight native-driver open glide lands;
          // unpausing mid-rise injects React quote commits while the bar is still moving.
          pendingOpenSettleRef.current = true;
        } else {
          notifyAndroidChartFooterLotKeyboardSettled('open');
        }
        return;
      }

      // Non-Chart screen opened the keyboard: make sure any stale Chart GPU transform is cleared
      // and apply standard root paddingBottom avoidance.
      if (legacyChartLotGpuActiveRef.current) {
        resetChartLotImmediate();
      }
      pauseAndroidKeyboardGlideLiveWork(260);
      setKeyboardHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    };

    const handleHide = () => {
      if (legacyChartLotGpuActiveRef.current) {
        beginChartLotClose('keyboardDidHide');
        return;
      }
      pauseAndroidKeyboardGlideLiveWork(220);
      setKeyboardHeight((prev) => (prev === 0 ? prev : 0));
    };

    const showSub = Keyboard.addListener('keyboardDidShow', handleShow);
    const hideSub = Keyboard.addListener('keyboardDidHide', handleHide);
    return () => {
      clearOpenFailsafe();
      activeAndroidLegacyKeyboardInsetHosts = Math.max(
        0,
        activeAndroidLegacyKeyboardInsetHosts - 1,
      );
      showSub.remove();
      hideSub.remove();
      translateYAnim.stopAnimation();
      resumeAndroidKeyboardGlideLiveWork();
    };
  }, [beginChartLotClose, clearOpenFailsafe, resetChartLotImmediate, translateYAnim]);

  const legacyContextValue = useMemo<AndroidLegacyChartFooterLotKeyboardSync>(
    () => ({
      translateYAnim,
      skirtOpacityAnim,
      beginChartLotOpen,
      beginChartLotClose,
      resetChartLotImmediate,
      isChartLotGpuActive,
    }),
    [
      beginChartLotClose,
      beginChartLotOpen,
      isChartLotGpuActive,
      resetChartLotImmediate,
      skirtOpacityAnim,
      translateYAnim,
    ],
  );

  const paddingBottom = resolveAndroidRootKeyboardPaddingBottom(keyboardHeight);

  return (
    <AndroidLegacyChartLotKeyboardContext.Provider value={legacyContextValue}>
      <View style={[styles.host, { paddingBottom }]}>{children}</View>
    </AndroidLegacyChartLotKeyboardContext.Provider>
  );
}

// Matches Apple's native iOS keyboard spring curve (UIViewAnimationCurve(7),
// ~450 ms settle accounting for ~10 ms RN KeyboardWillShow bridge dispatch)
// within ~1% across open and close without crawling private UIKit keyboard
// windows (which can skip cold-start animations and break on iOS 26 UIScene).
const IOS_KEYBOARD_EASING = Easing.bezier(0.25, 0.92, 0.32, 1);
const IOS_KEYBOARD_CURVE_DURATION_MS = 450;

/**
 * Resolves the UI-thread Reanimated duration for an iOS keyboard transition.
 * Honors instant (0 ms) transitions for hardware keyboards / Reduce Motion,
 * maps UIKit's `keyboard` curve (curve 7, reported as 250 ms) to its true
 * ~450 ms spring settle duration, and clamps custom curves cleanly.
 */
export function resolveIosKeyboardGlideDurationMs(event?: {
  duration?: number;
  easing?: string;
}): number {
  const rawDuration = event?.duration;
  if (typeof rawDuration === 'number' && Number.isFinite(rawDuration)) {
    if (rawDuration <= 0) {
      return 0;
    }
    if (event?.easing === 'keyboard') {
      return IOS_KEYBOARD_CURVE_DURATION_MS;
    }
    return Math.max(120, Math.min(500, rawDuration));
  }
  return IOS_KEYBOARD_CURVE_DURATION_MS;
}

/**
 * Computes the visible bottom-docked iOS keyboard height from UIKit `endCoordinates`.
 * - During `keyboardWillChangeFrame` right before hide, UIKit keeps `height`
 *   non-zero while placing `screenY` at or below `windowHeight`, so intersecting
 *   with `windowHeight - screenY` accurately yields 0 on close.
 * - On any screen size (phones, foldables, split-view windows, or tablets),
 *   floating keyboards (`width < windowWidth * 0.85`) and undocked/split keyboards
 *   (`screenY > 0 && screenY + height < windowHeight - 32`) do not anchor to the
 *   bottom edge and return 0 purely from geometry.
 */
export function resolveIosVisibleKeyboardHeight(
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

  // Floating keyboards are narrower than the full window width on any screen size.
  if (hasWindowWidth && rawWidth > 0 && rawWidth < windowWidth * 0.85) {
    return 0;
  }

  if (
    typeof screenY === 'number' &&
    Number.isFinite(screenY) &&
    typeof windowHeight === 'number' &&
    Number.isFinite(windowHeight) &&
    windowHeight > 0
  ) {
    // Undocked / split keyboards hover above the bottom edge of the window regardless of width.
    if (screenY > 0 && rawHeight > 0 && screenY + rawHeight < windowHeight - 32) {
      return 0;
    }

    const overlap = Math.max(0, windowHeight - screenY);
    return rawHeight > 0 ? Math.min(rawHeight, overlap) : overlap;
  }
  return rawHeight;
}

function AndroidKeyboardInsetHostIos({ children }: PropsWithChildren) {
  const insets = useSafeAreaInsets();
  const bottomInsetShared = useSharedValue(insets.bottom);
  const keyboardHeight = useSharedValue(0);
  const chartFooterLotTranslateMode = useSharedValue(0);
  const chartFooterLotEditorActive = useSharedValue(0);
  const iosKeyboardOpenRef = useRef(false);
  const iosKeyboardShowingRef = useRef(false);
  const iosTargetHeightRef = useRef(0);

  useEffect(() => {
    const safeBottom = Number.isFinite(insets.bottom) && insets.bottom > 0 ? insets.bottom : 0;
    if (bottomInsetShared.value !== safeBottom) {
      bottomInsetShared.value = safeBottom;
    }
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

  const lift = useDerivedValue(() => {
    const rawKeyboardHeight = keyboardHeight.value;
    const rawBottomInset = bottomInsetShared.value;
    return rawKeyboardHeight > 0
      ? Math.max(0, rawKeyboardHeight - Math.max(0, rawBottomInset))
      : 0;
  });

  useEffect(() => {
    const animateIosKeyboardHeight = (
      targetHeight: number,
      event?: { duration?: number; easing?: string },
    ) => {
      const clampedTarget =
        Number.isFinite(targetHeight) && targetHeight > 0 ? targetHeight : 0;
      iosTargetHeightRef.current = clampedTarget;
      const duration = resolveIosKeyboardGlideDurationMs(event);
      if (duration <= 0) {
        cancelAnimation(keyboardHeight);
        keyboardHeight.value = clampedTarget;
        return;
      }
      keyboardHeight.value = withTiming(clampedTarget, {
        duration,
        easing: IOS_KEYBOARD_EASING,
      });
    };

    const measureVisibleHeight = (
      endCoordinates?: { height?: number; width?: number; screenY?: number } | null,
    ) => {
      const windowMetrics = Dimensions.get('window');
      return resolveIosVisibleKeyboardHeight(
        endCoordinates,
        windowMetrics.height,
        windowMetrics.width,
      );
    };

    const showSub = Keyboard.addListener('keyboardWillShow', (event) => {
      // If an unrelated input opened the keyboard while the Chart footer lot
      // editor is inactive, skip UI-thread Reanimated timing work and live-tick
      // pauses so non-Chart iOS keyboard opens under thermal throttling or Low
      // Power Mode add zero main-thread/UI-thread work (`RTX5-MOBILE-3C`).
      if (chartFooterLotEditorActive.value === 0) {
        if (chartFooterLotTranslateMode.value !== 0) {
          chartFooterLotTranslateMode.value = 0;
        }
        if (iosTargetHeightRef.current !== 0 || keyboardHeight.value !== 0) {
          iosTargetHeightRef.current = 0;
          cancelAnimation(keyboardHeight);
          keyboardHeight.value = 0;
        }
        iosKeyboardShowingRef.current = false;
        return;
      }
      iosKeyboardShowingRef.current = true;
      const nextHeight = measureVisibleHeight(event?.endCoordinates);
      pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
      animateIosKeyboardHeight(nextHeight, event);
    });

    const changeFrameSub = Keyboard.addListener('keyboardWillChangeFrame', (event) => {
      // Track mid-open height adjustments too (iPhone 15/16 Pro & iOS 18/26 often emit
      // keyboardWillShow followed by keyboardWillChangeFrame once InputAccessoryView or
      // QuickType bar attaches, before keyboardDidShow settles).
      if (
        chartFooterLotEditorActive.value === 0 &&
        chartFooterLotTranslateMode.value === 0 &&
        iosTargetHeightRef.current === 0
      ) {
        return;
      }
      if (!iosKeyboardOpenRef.current && !iosKeyboardShowingRef.current) {
        return;
      }
      const nextHeight = measureVisibleHeight(event?.endCoordinates);
      if (Math.abs(nextHeight - iosTargetHeightRef.current) < 1) {
        return;
      }
      pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
      animateIosKeyboardHeight(nextHeight, event);
    });

    const didShowSub = Keyboard.addListener('keyboardDidShow', (event) => {
      iosKeyboardOpenRef.current = true;
      iosKeyboardShowingRef.current = false;
      if (
        chartFooterLotEditorActive.value === 0 &&
        chartFooterLotTranslateMode.value === 0 &&
        iosTargetHeightRef.current === 0
      ) {
        return;
      }
      const settledHeight = measureVisibleHeight(event?.endCoordinates);
      if (Math.abs(settledHeight - iosTargetHeightRef.current) >= 1) {
        iosTargetHeightRef.current = settledHeight;
        cancelAnimation(keyboardHeight);
        keyboardHeight.value = settledHeight;
      }
      if (chartFooterLotTranslateMode.value === 1) {
        notifyAndroidChartFooterLotKeyboardSettled('open');
      } else {
        resumeAndroidKeyboardGlideLiveWork();
      }
    });

    const hideSub = Keyboard.addListener('keyboardWillHide', (event) => {
      iosKeyboardShowingRef.current = false;
      if (
        chartFooterLotTranslateMode.value === 0 &&
        iosTargetHeightRef.current === 0 &&
        keyboardHeight.value === 0
      ) {
        return;
      }
      pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
      animateIosKeyboardHeight(0, event);
    });

    const didHideSub = Keyboard.addListener('keyboardDidHide', () => {
      iosKeyboardOpenRef.current = false;
      iosKeyboardShowingRef.current = false;
      if (
        chartFooterLotTranslateMode.value === 0 &&
        iosTargetHeightRef.current === 0 &&
        keyboardHeight.value === 0
      ) {
        return;
      }
      iosTargetHeightRef.current = 0;
      cancelAnimation(keyboardHeight);
      keyboardHeight.value = 0;
      if (chartFooterLotTranslateMode.value === 1) {
        notifyAndroidChartFooterLotKeyboardSettled('closed');
        if (chartFooterLotEditorActive.value === 0) {
          chartFooterLotTranslateMode.value = 0;
        }
      } else {
        resumeAndroidKeyboardGlideLiveWork();
      }
    });

    return () => {
      showSub.remove();
      changeFrameSub.remove();
      didShowSub.remove();
      hideSub.remove();
      didHideSub.remove();
      resumeAndroidKeyboardGlideLiveWork();
    };
  }, [chartFooterLotEditorActive, chartFooterLotTranslateMode, keyboardHeight]);

  const contextValue = useMemo<AndroidChartFooterLotKeyboardSync>(
    () => ({
      lift,
      keyboardHeight,
      chartFooterLotTranslateMode,
      chartFooterLotEditorActive,
    }),
    [chartFooterLotEditorActive, chartFooterLotTranslateMode, keyboardHeight, lift],
  );

  // Plain `<View>` at the root on iOS (no root `<Animated.View>` wrapper and zero
  // root paddingBottom mutation) while providing UI-thread keyboard sync context so
  // the Chart footer lot row glides smoothly at 60/120Hz via pure GPU translateY.
  return (
    <AndroidKeyboardAnimationContext.Provider value={contextValue}>
      <View style={styles.host}>{children}</View>
    </AndroidKeyboardAnimationContext.Provider>
  );
}

export function AndroidKeyboardInsetHost({ children }: PropsWithChildren) {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return <>{children}</>;
  }

  // On iOS, drive UI-thread keyboard sync from native UIKit keyboardWillShow/Hide
  // notifications with Apple's keyboard curve (no private UIKit view crawling and
  // no root `<Animated.View>` padding wrapper).
  if (Platform.OS === 'ios') {
    return (
      <AndroidKeyboardInsetHostIos>
        {children}
      </AndroidKeyboardInsetHostIos>
    );
  }

  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return (
      <AndroidKeyboardInsetHostLegacyAndroid>
        {children}
      </AndroidKeyboardInsetHostLegacyAndroid>
    );
  }

  return (
    <AndroidKeyboardInsetHostNative>
      {children}
    </AndroidKeyboardInsetHostNative>
  );
}

const AndroidTabBarKeyboardSkirt = memo(function AndroidTabBarKeyboardSkirt({
  translateMode,
}: {
  translateMode: SharedValue<number>;
}) {
  const themeMode = useThemeMode();
  const { height: windowHeight } = useWindowDimensions();
  const skirtBackgroundColor = themeMode === 'dark' ? GDark.bg : '#ffffff';
  // Cap the solid IME skirt to 600dp (covers every phone/tablet soft keyboard)
  // and toggle opacity purely on the UI thread (zero React mount/unmount Fabric
  // commits or bitmap uploads mid-glide; HWUI skips opacity-0 views at rest).
  const skirtHeight = Math.min(
    Math.max(Number.isFinite(windowHeight) ? windowHeight : 480, 480),
    600,
  );
  const skirtAnimatedStyle = useAnimatedStyle(() => ({
    opacity: translateMode.value === 1 ? 1 : 0,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.androidTabBarKeyboardSkirt,
        { backgroundColor: skirtBackgroundColor, height: skirtHeight },
        skirtAnimatedStyle,
      ]}
    />
  );
});

const AndroidAnimatedTabBarLiftInner = memo(function AndroidAnimatedTabBarLiftInner({
  keyboardSync,
  children,
}: PropsWithChildren<{ keyboardSync: AndroidChartFooterLotKeyboardSync }>) {
  const lift = keyboardSync.lift;
  const translateMode = keyboardSync.chartFooterLotTranslateMode;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateMode.value === 1 ? -lift.value : 0 }],
  }));

  return (
    <Animated.View style={[styles.androidTabBarLiftHost, animatedStyle]}>
      {children}
      <AndroidTabBarKeyboardSkirt translateMode={translateMode} />
    </Animated.View>
  );
});

const AndroidLegacyAnimatedTabBarLiftInner = memo(function AndroidLegacyAnimatedTabBarLiftInner({
  legacyKeyboardSync,
  children,
}: PropsWithChildren<{ legacyKeyboardSync: AndroidLegacyChartFooterLotKeyboardSync }>) {
  const themeMode = useThemeMode();
  const { height: windowHeight } = useWindowDimensions();
  const skirtBackgroundColor = themeMode === 'dark' ? GDark.bg : '#ffffff';
  const skirtHeight = Math.min(
    Math.max(Number.isFinite(windowHeight) ? windowHeight : 480, 480),
    600,
  );

  return (
    <RNAnimated.View
      style={[
        styles.androidTabBarLiftHost,
        { transform: [{ translateY: legacyKeyboardSync.translateYAnim }] },
      ]}
    >
      {children}
      <RNAnimated.View
        pointerEvents="none"
        style={[
          styles.androidTabBarKeyboardSkirt,
          {
            backgroundColor: skirtBackgroundColor,
            height: skirtHeight,
            opacity: legacyKeyboardSync.skirtOpacityAnim,
          },
        ]}
      />
    </RNAnimated.View>
  );
});

/**
 * Pure GPU-compositor lift wrapper for the bottom tab bar on Android while the
 * Chart footer lot editor is active. Translating only the tab bar (instead of
 * animating root `paddingBottom`) avoids 5-tab Fabric shadow-tree re-layouts.
 * Uses Reanimated UI-thread worklets on safe builds (>= 103) and RN core
 * NativeAnimated (`useNativeDriver: true`, zero worklets) on legacy builds (< 103).
 * An opaque theme-matched skirt below the tab bar prevents chart content from
 * ever peeking through a sub-frame gap above Gboard (matching MT5's solid lower backdrop).
 */
export const AndroidAnimatedTabBarLift = memo(function AndroidAnimatedTabBarLift({
  children,
}: PropsWithChildren) {
  const keyboardSync = useAndroidChartFooterLotKeyboardSync();
  const legacyKeyboardSync = useAndroidLegacyChartFooterLotKeyboardSync();

  if (Platform.OS !== 'android') {
    return <>{children}</>;
  }

  if (keyboardSync) {
    return (
      <AndroidAnimatedTabBarLiftInner keyboardSync={keyboardSync}>
        {children}
      </AndroidAnimatedTabBarLiftInner>
    );
  }

  if (legacyKeyboardSync) {
    return (
      <AndroidLegacyAnimatedTabBarLiftInner legacyKeyboardSync={legacyKeyboardSync}>
        {children}
      </AndroidLegacyAnimatedTabBarLiftInner>
    );
  }

  return <>{children}</>;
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

  // Opaque curtain directly beneath the tab bar (off-screen at rest, dynamically sized
  // to the viewport height when lifted so chart candles/axes never peek through below).
  androidTabBarKeyboardSkirt: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '100%',
  },
});
