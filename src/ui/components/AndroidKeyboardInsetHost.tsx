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
import { AppState, Dimensions, Keyboard, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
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
// state and the standard keyboard events, so it never allocates animated
// shared objects. It deliberately renders without the animation sync
// context because every consumer already handles a missing context value.
function AndroidKeyboardInsetHostLegacyAndroid({ children }: PropsWithChildren) {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    activeAndroidLegacyKeyboardInsetHosts += 1;
    const handleShow = (event: { endCoordinates?: { height?: number } }) => {
      const nextHeight = Math.max(0, Math.round(event.endCoordinates?.height ?? 0));
      pauseAndroidKeyboardGlideLiveWork(260);
      setKeyboardHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    };
    const handleHide = () => {
      pauseAndroidKeyboardGlideLiveWork(220);
      setKeyboardHeight((prev) => (prev === 0 ? prev : 0));
    };
    const showSub = Keyboard.addListener('keyboardDidShow', handleShow);
    const hideSub = Keyboard.addListener('keyboardDidHide', handleHide);
    return () => {
      activeAndroidLegacyKeyboardInsetHosts = Math.max(
        0,
        activeAndroidLegacyKeyboardInsetHosts - 1,
      );
      showSub.remove();
      hideSub.remove();
      resumeAndroidKeyboardGlideLiveWork();
    };
  }, []);

  const paddingBottom = resolveAndroidRootKeyboardPaddingBottom(keyboardHeight);

  return <View style={[styles.host, { paddingBottom }]}>{children}</View>;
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
      // editor is inactive, guarantee Chart footer translate mode stays off.
      if (chartFooterLotEditorActive.value === 0) {
        chartFooterLotTranslateMode.value = 0;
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
      pauseAndroidKeyboardGlideLiveWork(ANDROID_KEYBOARD_GLIDE_LIVE_PAUSE_MS);
      animateIosKeyboardHeight(0, event);
    });

    const didHideSub = Keyboard.addListener('keyboardDidHide', () => {
      iosKeyboardOpenRef.current = false;
      iosKeyboardShowingRef.current = false;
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

  // Opaque curtain directly beneath the tab bar (off-screen at rest, dynamically sized
  // to the viewport height when lifted so chart candles/axes never peek through below).
  androidTabBarKeyboardSkirt: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '100%',
  },
});
