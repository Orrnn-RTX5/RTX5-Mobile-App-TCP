// =============================================================================
// FILE: QuotesSymbolActionSheet.tsx
//
// The Quotes-only Liquid Glass bottom ActionSheet that opens when the user taps
// or long-presses a symbol row on the Quotes screen. It lists symbol options
// (New Order, Chart, Properties, Market Statistics, view modes, Hide). Tapping
// anywhere outside the floating glass card (or dragging down on iOS, tapping the
// floating circular Liquid Glass close orb on iOS, or pressing Android Back)
// dismisses it — there is no Cancel button below, and the full background
// Quotes screen stays completely sharp (no full-screen background blur).
//
// Strictly iOS-only pure Apple Liquid Glass architecture:
//   - iOS 26+ (Xcode 26+ builds with `ExpoGlassEffect` linked, probed safely
//     via `loadNativeIosGlassRuntime('ios')` so 100% OTA-safe): renders genuine
//     hardware UIKit `UIGlassEffect` (`GlassView` with `glassEffectStyle="regular"`
//     — real optical frosted refraction + lensing + luminous specular rim, NEVER
//     bare `.clear` transparency or nested `GlassContainer` wrapper interference,
//     and keeping mounted ancestor `opacity: 1` so UIKit never drops `UIGlassEffect`).
//   - iOS 16.4–18 / older binaries: automatically falls back with zero errors
//     to full-intensity native UIKit frosted glass `<BlurView>`
//     (`systemThinMaterialDark`/`Light` at intensity 94/96 — true silky frosted
//     glass bokeh, never thin see-through transparency) paired with a crisp 1px
//     diagonal Fresnel specular rim and matching floating circular glass `×` orb
//     across all iPhones & iPads (SE, mini, base, Plus, Pro, Pro Max, Display
//     Zoom, landscape, iPad).
//   - iOS Reduce Transparency: degrades cleanly to a high-contrast solid card.
//   - Interactive 120Hz UI-thread drag-to-dismiss + elastic upward rubber-band
//     stretch via Reanimated + Gesture Handler so dragging the glass card moves
//     it 1:1 over the live Quotes list just like built-in iOS sheets.
//   - Android: renders a crisp, app-theme-matched surface (`GDark.bgSecondary`
//     `#1E1E1E` dark / `GLight.bgSecondary` `#FFFFFF` light + neutral theme
//     border rim) with zero BlurView/RenderEffect FBO cost.
//
// It belongs to Quotes only: it does not use the app's shared ActionSheet or
// the shared UI store, so other screens keep their own sheet appearance and
// cannot slow this one down.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView, type BlurTint } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, {
  createRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentRef,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Easing,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  Easing as ReanimatedEasing,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDeferredThemeMode, useThemeModeState } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { resolveOptionalExpoHaptics } from '../../ui/navigation/iosLiquidGlassHaptics';
import { loadNativeIosGlassRuntime } from '../../ui/navigation/iosLiquidGlassRuntime';
import { GDark, GLight } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TEXT_METRICS } from '../../ui/theme/typography';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';

export type QuotesSymbolActionSheetIconName = ComponentProps<typeof Ionicons>['name'];

// One option row:
// - label: the text; icon: optional outline icon; selected: active mode (muted + check)
// - danger: destructive action shown in red; disabled: cannot be tapped
// - activateOnPressIn: reacts as soon as the finger touches it; onPress: callback
export type QuotesSymbolActionSheetAction = Readonly<{
  label: string;
  icon?: QuotesSymbolActionSheetIconName;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  activateOnPressIn?: boolean;
  onPress?: () => void;
}>;

// Everything one sheet needs: title, visualKey (used for row keys), action rows,
// and an onClose callback.
export type QuotesSymbolActionSheetConfig = Readonly<{
  title: string;
  visualKey: string;
  actions: readonly QuotesSymbolActionSheetAction[];
  onClose?: () => void;
}>;

// The store's current state: which sheet, a monotonic revision, and whether open.
type QuotesSymbolActionSheetSnapshot = Readonly<{
  config: QuotesSymbolActionSheetConfig | null;
  revision: number;
  visible: boolean;
}>;

// Shared ref attached to the BlurTargetView behind the tabs chrome so Android
// renders live optical glass refraction strictly inside this Quotes-only sheet
// card while keeping the entire background screen outside the card 100% sharp.
export const quotesSymbolActionSheetBlurTargetRef = createRef<ComponentRef<typeof View>>();

// Animation timings (ms): backdrop fade-in, liquid glass sheet slide-up, and close.
const QUOTES_SHEET_OPEN_BACKDROP_MS = 160;
const QUOTES_SHEET_OPEN_SURFACE_MS = 200;
const QUOTES_SHEET_CLOSE_MS = 150;
const QUOTES_IOS_DRAG_DISMISS_DISTANCE_PX = 72;
const QUOTES_IOS_DRAG_DISMISS_VELOCITY_PX_S = 650;
const QUOTES_IOS_RUBBER_BAND_MAX_PX = 36;
const QUOTES_IOS_CLOSE_ORB_SIZE = 36;
const QUOTES_IOS_CLOSE_ORB_GAP = 10;

// Critically-damped, buoyant iOS 26 Liquid Glass spring configs.
const QUOTES_IOS_OPEN_SPRING = {
  damping: 24,
  stiffness: 340,
  mass: 0.74,
};

const QUOTES_IOS_SETTLE_SPRING = {
  damping: 22,
  stiffness: 360,
  mass: 0.72,
};

// Layout dimensions used to compute the sheet's offscreen slide distance.
const QUOTES_SHEET_HANDLE_HEIGHT = 20;
const QUOTES_SHEET_TITLE_HEIGHT = 40;
const QUOTES_SHEET_ROW_HEIGHT = 51;
const QUOTES_SHEET_MAX_WIDTH = 460;
const QUOTES_SHEET_RADIUS = 28;
const QUOTES_SHEET_RIM_WIDTH = 1;

// The tiny external store: listeners + immutable current snapshot.
const listeners = new Set<() => void>();

let snapshot: QuotesSymbolActionSheetSnapshot = Object.freeze({
  config: null,
  revision: 0,
  visible: false,
});

const publishSnapshot = (next: QuotesSymbolActionSheetSnapshot) => {
  snapshot = Object.freeze(next);
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => snapshot;

// Marks the sheet closed only if the matching revision is still open, then calls onClose.
const commitHidden = (revision: number) => {
  const current = snapshot;

  if (!current.visible || current.revision !== revision) {
    return false;
  }

  publishSnapshot({
    config: null,
    revision: current.revision + 1,
    visible: false,
  });

  current.config?.onClose?.();

  return true;
};

// Opens the sheet synchronously with the given options.
export function presentQuotesSymbolActionSheet(config: QuotesSymbolActionSheetConfig) {
  publishSnapshot({
    config,
    revision: snapshot.revision + 1,
    visible: true,
  });
}

// Closes the sheet immediately without animation. Returns false when already closed.
export function hideQuotesSymbolActionSheet() {
  if (!snapshot.visible) {
    return false;
  }

  return commitHidden(snapshot.revision);
}

// Soft optional iOS Taptic feedback (100% OTA-safe; silent on Android or binaries without ExpoHaptics).
const triggerIosGlassTaptic = (style: 'light' | 'soft' = 'light') => {
  if (Platform.OS !== 'ios') {
    return;
  }
  try {
    const haptics = resolveOptionalExpoHaptics(Platform);
    if (haptics && typeof haptics.impactAsync === 'function') {
      void Promise.resolve(haptics.impactAsync(style)).catch(() => { });
    }
  } catch {
    // Silent fallback when ExpoHaptics is unavailable.
  }
};

// Hoisted permanent module-level worklets scheduled via `runOnUI` (never
// synchronous UI-runtime worklet calls, which allocate ephemeral
// `RetainingSerializable` closures per call and crash Android Hermes GC on
// `onTrimMemory`, `RTX5-MOBILE-B`).
const writeHiddenValuesWorklet = (
  host: SharedValue<number>,
  backdrop: SharedValue<number>,
  sheet: SharedValue<number>,
  scaleX: SharedValue<number>,
  scaleY: SharedValue<number>,
  entryY: number,
  iosPlatform: boolean,
) => {
  'worklet';

  cancelAnimation(host);
  cancelAnimation(backdrop);
  cancelAnimation(sheet);
  cancelAnimation(scaleX);
  cancelAnimation(scaleY);

  // CRITICAL iOS 26 invariant: keep host opacity strictly 1 on iOS so UIKit
  // never permanently drops UIGlassEffect when ancestor alpha <= 0.02.
  host.value = iosPlatform ? 1 : 0;
  backdrop.value = 0;
  sheet.value = entryY;
  scaleX.value = 1;
  scaleY.value = 1;
};

const startOpenAnimationWorklet = (
  host: SharedValue<number>,
  backdrop: SharedValue<number>,
  sheet: SharedValue<number>,
  scaleX: SharedValue<number>,
  scaleY: SharedValue<number>,
  entryY: number,
  motionReduced: boolean,
  iosPlatform: boolean,
) => {
  'worklet';

  cancelAnimation(host);
  cancelAnimation(backdrop);
  cancelAnimation(sheet);
  cancelAnimation(scaleX);
  cancelAnimation(scaleY);
  host.value = 1;

  if (motionReduced) {
    backdrop.value = 1;
    sheet.value = 0;
    scaleX.value = 1;
    scaleY.value = 1;
    return;
  }

  backdrop.value = 0;
  sheet.value = entryY;
  scaleX.value = 1;
  scaleY.value = 1;

  backdrop.value = withTiming(1, {
    duration: QUOTES_SHEET_OPEN_BACKDROP_MS,
    easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
  });

  if (iosPlatform) {
    // Pure 1:1 scale slide-in so UIKit UIGlassEffect & BlurView lay out at exact
    // native geometry on frame 0 without distorted scaling artifacts.
    sheet.value = withSpring(0, QUOTES_IOS_OPEN_SPRING);
  } else {
    sheet.value = withTiming(0, {
      duration: QUOTES_SHEET_OPEN_SURFACE_MS,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });
  }
};

const startCloseAnimationWorklet = (
  host: SharedValue<number>,
  backdrop: SharedValue<number>,
  sheet: SharedValue<number>,
  scaleX: SharedValue<number>,
  scaleY: SharedValue<number>,
  entryY: number,
  motionReduced: boolean,
  iosPlatform: boolean,
  closeDuration: number,
) => {
  'worklet';

  cancelAnimation(host);
  cancelAnimation(backdrop);
  cancelAnimation(sheet);
  cancelAnimation(scaleX);
  cancelAnimation(scaleY);

  if (motionReduced) {
    host.value = iosPlatform ? 1 : 0;
    backdrop.value = 0;
    sheet.value = entryY;
    scaleX.value = 1;
    scaleY.value = 1;
    return;
  }

  backdrop.value = withTiming(0, {
    duration: closeDuration,
    easing: ReanimatedEasing.in(ReanimatedEasing.quad),
  });

  sheet.value = withTiming(entryY, {
    duration: closeDuration,
    easing: ReanimatedEasing.in(ReanimatedEasing.cubic),
  });

  if (iosPlatform) {
    scaleX.value = 1;
    scaleY.value = 1;
  }
};

// Puts the sheet in its hidden position immediately on the UI thread.
const writeHiddenValuesOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  sheetScaleX: SharedValue<number>,
  sheetScaleY: SharedValue<number>,
  entryTranslateY: number,
  isIOS: boolean,
) => {
  if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
    writeHiddenValuesWorklet(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      sheetScaleX,
      sheetScaleY,
      entryTranslateY,
      isIOS,
    );
    return;
  }
  runOnUI(writeHiddenValuesWorklet)(
    hostOpacity,
    backdropOpacity,
    sheetTranslateY,
    sheetScaleX,
    sheetScaleY,
    entryTranslateY,
    isIOS,
  );
};

// Starts the opening animation on the UI thread.
const startOpenAnimationOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  sheetScaleX: SharedValue<number>,
  sheetScaleY: SharedValue<number>,
  entryTranslateY: number,
  reduceMotion: boolean,
  isIOS: boolean,
) => {
  if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
    startOpenAnimationWorklet(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      sheetScaleX,
      sheetScaleY,
      entryTranslateY,
      reduceMotion,
      isIOS,
    );
    return;
  }
  runOnUI(startOpenAnimationWorklet)(
    hostOpacity,
    backdropOpacity,
    sheetTranslateY,
    sheetScaleX,
    sheetScaleY,
    entryTranslateY,
    reduceMotion,
    isIOS,
  );
};

// Starts the closing animation on the UI thread.
const startCloseAnimationOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  sheetScaleX: SharedValue<number>,
  sheetScaleY: SharedValue<number>,
  entryTranslateY: number,
  reduceMotion: boolean,
  isIOS: boolean,
  durationMs: number = QUOTES_SHEET_CLOSE_MS,
) => {
  if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
    startCloseAnimationWorklet(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      sheetScaleX,
      sheetScaleY,
      entryTranslateY,
      reduceMotion,
      isIOS,
      durationMs,
    );
    return;
  }
  runOnUI(startCloseAnimationWorklet)(
    hostOpacity,
    backdropOpacity,
    sheetTranslateY,
    sheetScaleX,
    sheetScaleY,
    entryTranslateY,
    reduceMotion,
    isIOS,
    durationMs,
  );
};

type LiquidGlassThemeSpec = Readonly<{
  backdropColor: string;
  blurTint: BlurTint;
  blurIntensity: number;
  blurReductionFactor: number;
  // Crisp hairline glass contour accent paired with iOS 26 native UIGlassEffect(.regular).
  nativeGlassHairlineBorderColor: string;
  // Crisp diagonal Liquid Glass Fresnel rim border catching light around the curved corners.
  rimGradient: readonly [string, string, string, string];
  // Silky frosted glass surface wash (real Apple frosted glass depth, never bare transparency).
  bodyGradient: readonly [string, string];
  // Hairline inner glass edge bevel.
  innerBevelBorderColor: string;
  outerContactBorderColor: string;
  shadowColor: string;
  shadowOpacity: number;
  handleColor: string;
  titleColor: string;
  dividerColor: string;
  rowIconColor: string;
  rowTextColor: string;
  dangerColor: string;
  disabledColor: string;
  selectedCheckColor: string;
  pressedPillColor: string;
  pressedPillBorderColor: string;
  closeOrbIconColor: string;
  closeOrbPressedColor: string;
  reducedTransparencyBg: string;
  androidFrostedSurfaceBg: string;
}>;

const buildLiquidGlassTheme = (isDark: boolean): LiquidGlassThemeSpec => {
  const isIOS = Platform.OS === 'ios';
  const T = isDark ? GDark : GLight;

  if (isDark) {
    return {
      // Completely transparent outside the card so the Quotes background does not dim or change at all.
      backdropColor: 'transparent',
      // iOS 16–18 fallback: full-strength UIKit `systemThinMaterialDark` at intensity 94
      // (fractionComplete = 0.94) renders real silky Apple frosted glass bokeh so background
      // quote prices melt softly instead of bleeding through like bare transparency.
      // Android renders a no-FBO app-theme-matched surface (`GDark.bgSecondary` #1E1E1E) instead of mounting BlurView.
      blurTint: isIOS ? 'systemThinMaterialDark' : 'systemUltraThinMaterialDark',
      blurIntensity: isIOS ? 94 : 46,
      blurReductionFactor: 3.8,
      nativeGlassHairlineBorderColor: 'rgba(255, 255, 255, 0.24)',
      // iOS: neutral silver-white Fresnel specular rim; Android: crisp neutral app-theme border.
      rimGradient: isIOS
        ? [
          'rgba(255, 255, 255, 0.56)',
          'rgba(255, 255, 255, 0.14)',
          'rgba(255, 255, 255, 0.08)',
          'rgba(255, 255, 255, 0.46)',
        ]
        : [
          T.borderHi,
          T.border,
          T.borderSubtle,
          T.borderHi,
        ],
      // Neutral charcoal tint matching GDark.bgSecondary (#1E1E1E) with zero blue-slate cast.
      bodyGradient: isIOS
        ? ['rgba(255, 255, 255, 0.06)', 'rgba(30, 30, 30, 0.36)']
        : ['rgba(30, 30, 30, 0)', 'rgba(30, 30, 30, 0)'],
      innerBevelBorderColor: isIOS ? 'rgba(255, 255, 255, 0.12)' : 'transparent',
      outerContactBorderColor: 'rgba(0, 0, 0, 0.46)',
      shadowColor: '#000000',
      shadowOpacity: isIOS ? 0.48 : 0.46,
      handleColor: isIOS ? 'rgba(255, 255, 255, 0.38)' : 'rgba(255, 255, 255, 0.24)',
      titleColor: T.textSub,
      dividerColor: T.borderSubtle,
      rowIconColor: T.text,
      rowTextColor: T.text,
      dangerColor: T.down,
      disabledColor: T.textDimmed,
      selectedCheckColor: T.textSub,
      pressedPillColor: isIOS ? 'rgba(255, 255, 255, 0.14)' : T.glass3,
      pressedPillBorderColor: isIOS ? 'rgba(255, 255, 255, 0.24)' : T.border,
      closeOrbIconColor: T.text,
      closeOrbPressedColor: 'rgba(255, 255, 255, 0.18)',
      reducedTransparencyBg: T.bgSecondary,
      androidFrostedSurfaceBg: T.bgSecondary,
    };
  }

  return {
    // Completely transparent outside the card so the Quotes background does not dim or change at all.
    backdropColor: 'transparent',
    // iOS 16–18 fallback: full-strength UIKit `systemThinMaterialLight` at intensity 96 gives
    // luminous frosted Apple glass depth instead of plain see-through transparency.
    blurTint: isIOS ? 'systemThinMaterialLight' : 'default',
    blurIntensity: isIOS ? 96 : 44,
    blurReductionFactor: 3.8,
    nativeGlassHairlineBorderColor: 'rgba(255, 255, 255, 0.76)',
    rimGradient: isIOS
      ? [
        'rgba(255, 255, 255, 0.98)',
        'rgba(255, 255, 255, 0.54)',
        'rgba(17, 24, 39, 0.10)',
        'rgba(255, 255, 255, 0.94)',
      ]
      : [
        T.border,
        T.borderMedium,
        T.border,
        T.border,
      ],
    // Neutral light tint matching GLight.bgSecondary (#FFFFFF) and GLight.bg (#F2F4F8).
    bodyGradient: isIOS
      ? ['rgba(255, 255, 255, 0.62)', 'rgba(242, 244, 248, 0.46)']
      : ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0)'],
    innerBevelBorderColor: isIOS ? 'rgba(255, 255, 255, 0.58)' : 'transparent',
    outerContactBorderColor: 'rgba(17, 24, 39, 0.10)',
    shadowColor: T.textDark,
    shadowOpacity: isIOS ? 0.16 : 0.15,
    handleColor: isIOS ? 'rgba(17, 24, 39, 0.26)' : T.borderMedium,
    titleColor: T.textSub,
    dividerColor: T.border,
    rowIconColor: T.text,
    rowTextColor: T.text,
    dangerColor: T.trading.sell.primary,
    disabledColor: T.textDimmed,
    selectedCheckColor: T.textMuted,
    pressedPillColor: isIOS ? 'rgba(255, 255, 255, 0.48)' : T.glass3,
    pressedPillBorderColor: isIOS ? 'rgba(255, 255, 255, 0.78)' : T.border,
    closeOrbIconColor: T.text,
    closeOrbPressedColor: 'rgba(17, 24, 39, 0.08)',
    reducedTransparencyBg: T.bgSecondary,
    androidFrostedSurfaceBg: T.bgSecondary,
  };
};

/**
 * Zero-worklet RN Animated Quotes symbol sheet for legacy Android binaries
 * (`build < 103`, where `react-native-worklets@0.13.0` can SIGSEGV/SIGBUS inside
 * `RetainingSerializableStore::~RetainingSerializableStore` during ART GC / teardown:
 * `RTX5-MOBILE-B` / `RTX5-MOBILE-35`). Allocates zero Reanimated worklets on Frame 0.
 */
function QuotesSymbolActionSheetLegacyAndroidHost() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const config = current.config;

  const deferredThemeMode = useDeferredThemeMode(140);
  const themeMode = useThemeModeState(
    useCallback(
      (state) => (current.visible ? state.themeMode : deferredThemeMode),
      [current.visible, deferredThemeMode],
    ),
  );

  const isDark = themeMode === 'dark';
  const glass = useMemo(() => buildLiquidGlassTheme(isDark), [isDark]);

  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [reduceMotion, setReduceMotion] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const isClosingRef = useRef(false);
  const openedRevisionRef = useRef(-1);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasWrittenHiddenRef = useRef(true);

  const hostOpacityRef = useRef<Animated.Value | null>(null);
  if (hostOpacityRef.current === null) hostOpacityRef.current = new Animated.Value(0);
  const hostOpacity = hostOpacityRef.current;

  const backdropOpacityRef = useRef<Animated.Value | null>(null);
  if (backdropOpacityRef.current === null) backdropOpacityRef.current = new Animated.Value(0);
  const backdropOpacity = backdropOpacityRef.current;

  const sheetTranslateYRef = useRef<Animated.Value | null>(null);
  if (sheetTranslateYRef.current === null) sheetTranslateYRef.current = new Animated.Value(windowHeight);
  const sheetTranslateY = sheetTranslateYRef.current;

  const actionCount = config?.actions.length ?? 0;
  const hasTitle = Boolean(config?.title?.trim());
  const bottomInset = Math.max(insets.bottom, 14);
  const estimatedMainCardHeight = QUOTES_SHEET_HANDLE_HEIGHT
    + (hasTitle ? QUOTES_SHEET_TITLE_HEIGHT : 0)
    + actionCount * QUOTES_SHEET_ROW_HEIGHT
    + 12;

  const maxMainCardHeight = Math.max(
    180,
    windowHeight - bottomInset - Math.max(insets.top, 24) - 24,
  );
  const needsScroll = estimatedMainCardHeight > maxMainCardHeight;

  const entryTranslateY = Math.min(
    windowHeight * 0.86,
    Math.min(estimatedMainCardHeight, maxMainCardHeight) + bottomInset + 28,
  );
  const entryTranslateYRef = useRef(entryTranslateY);
  entryTranslateYRef.current = entryTranslateY;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const writeHiddenValues = useCallback((entryY: number) => {
    hostOpacity.stopAnimation();
    backdropOpacity.stopAnimation();
    sheetTranslateY.stopAnimation();
    hostOpacity.setValue(0);
    backdropOpacity.setValue(0);
    sheetTranslateY.setValue(entryY);
  }, [backdropOpacity, hostOpacity, sheetTranslateY]);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useLayoutEffect(() => {
    if (!current.visible || !config) {
      clearCloseTimer();
      openedRevisionRef.current = -1;
      isClosingRef.current = false;
      setIsClosing(false);
      if (!hasWrittenHiddenRef.current) {
        hasWrittenHiddenRef.current = true;
        writeHiddenValues(entryTranslateYRef.current);
      }
      return;
    }

    if (openedRevisionRef.current === current.revision) {
      return;
    }

    clearCloseTimer();
    openedRevisionRef.current = current.revision;
    isClosingRef.current = false;
    setIsClosing(false);
    hasWrittenHiddenRef.current = false;

    hostOpacity.stopAnimation();
    backdropOpacity.stopAnimation();
    sheetTranslateY.stopAnimation();
    hostOpacity.setValue(1);

    if (reduceMotionRef.current) {
      backdropOpacity.setValue(1);
      sheetTranslateY.setValue(0);
      return;
    }

    backdropOpacity.setValue(0);
    sheetTranslateY.setValue(entryTranslateYRef.current);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: QUOTES_SHEET_OPEN_BACKDROP_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(sheetTranslateY, {
        toValue: 0,
        duration: QUOTES_SHEET_OPEN_SURFACE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [
    backdropOpacity,
    clearCloseTimer,
    config,
    current.revision,
    current.visible,
    hostOpacity,
    sheetTranslateY,
    writeHiddenValues,
  ]);

  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    const isVisibleNow = getSnapshot().visible;
    if (phase === 'suspend') {
      clearCloseTimer();
      openedRevisionRef.current = -1;
      if (!isVisibleNow && !isClosingRef.current && hasWrittenHiddenRef.current) {
        return;
      }
      isClosingRef.current = false;
      setIsClosing(false);
      hasWrittenHiddenRef.current = true;
      writeHiddenValues(entryTranslateYRef.current);
      if (isVisibleNow) {
        hideQuotesSymbolActionSheet();
      }
      return;
    }

    if (!isVisibleNow) {
      if (!isClosingRef.current && hasWrittenHiddenRef.current) {
        return;
      }
      isClosingRef.current = false;
      setIsClosing(false);
      hasWrittenHiddenRef.current = true;
      writeHiddenValues(entryTranslateYRef.current);
    }
  }), [clearCloseTimer, writeHiddenValues]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  const finishAnimatedClose = useCallback(() => {
    if (!current.visible || isClosingRef.current) {
      return;
    }

    const revision = current.revision;
    isClosingRef.current = true;
    setIsClosing(true);
    clearCloseTimer();

    if (reduceMotionRef.current) {
      hasWrittenHiddenRef.current = true;
      writeHiddenValues(entryTranslateYRef.current);
      commitHidden(revision);
      return;
    }

    backdropOpacity.stopAnimation();
    sheetTranslateY.stopAnimation();
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: QUOTES_SHEET_CLOSE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(sheetTranslateY, {
        toValue: entryTranslateYRef.current,
        duration: QUOTES_SHEET_CLOSE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      hasWrittenHiddenRef.current = true;
      writeHiddenValues(entryTranslateYRef.current);
      commitHidden(revision);
    }, QUOTES_SHEET_CLOSE_MS);
  }, [backdropOpacity, clearCloseTimer, current.revision, current.visible, sheetTranslateY, writeHiddenValues]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!getSnapshot().visible) {
        return false;
      }
      finishAnimatedClose();
      return true;
    });
    return () => subscription.remove();
  }, [finishAnimatedClose]);

  const runAction = useCallback((action: QuotesSymbolActionSheetAction) => {
    if (action.disabled || action.selected || !current.visible) {
      return;
    }

    const revision = current.revision;
    clearCloseTimer();
    hasWrittenHiddenRef.current = true;
    writeHiddenValues(entryTranslateYRef.current);

    try {
      action.onPress?.();
    } finally {
      commitHidden(revision);
    }
  }, [clearCloseTimer, current.revision, current.visible, writeHiddenValues]);

  const cardOuterStyle = {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: glass.outerContactBorderColor,
  };

  const renderActionRows = () => {
    if (!config) return null;
    return config.actions.map((action, index) => {
      const disabled = action.disabled === true || action.selected === true;
      const showDivider = hasTitle || index > 0;
      const inkColor = disabled
        ? glass.disabledColor
        : action.danger
          ? glass.dangerColor
          : glass.rowTextColor;
      const iconColor = disabled
        ? glass.disabledColor
        : action.danger
          ? glass.dangerColor
          : glass.rowIconColor;

      return (
        <React.Fragment key={`${config.visualKey}:${action.label}:${index}`}>
          {showDivider ? (
            <View
              pointerEvents="none"
              style={[localStyles.divider, { backgroundColor: glass.dividerColor }]}
            />
          ) : null}

          <FastPressable
            accessibilityRole="button"
            accessibilityState={{ disabled, selected: action.selected === true }}
            activateOnPressIn={action.activateOnPressIn === true && !disabled && !needsScroll}
            disabled={disabled}
            latencyLabel={`quotes.symbolSheet.${action.label}`}
            onPress={() => runAction(action)}
            style={({ pressed }) => [
              localStyles.actionRow,
              pressed && !disabled && {
                backgroundColor: glass.pressedPillColor,
                borderColor: glass.pressedPillBorderColor,
              },
            ]}
          >
            {action.icon ? (
              <View style={localStyles.actionIconSlot}>
                <Ionicons name={action.icon} size={21} color={iconColor} />
              </View>
            ) : null}

            <Text
              numberOfLines={1}
              style={[localStyles.actionLabel, { color: inkColor }]}
            >
              {action.label}
            </Text>

            {action.selected ? (
              <Ionicons
                name="checkmark"
                size={18}
                color={glass.selectedCheckColor}
                style={localStyles.selectedCheckIcon}
              />
            ) : null}
          </FastPressable>
        </React.Fragment>
      );
    });
  };

  const isInteractive = current.visible && !isClosing;

  return (
    <View
      pointerEvents={isInteractive ? 'box-none' : 'none'}
      accessibilityElementsHidden={!isInteractive}
      accessibilityViewIsModal={isInteractive}
      importantForAccessibility={isInteractive ? 'auto' : 'no-hide-descendants'}
      style={[localStyles.host, current.visible ? null : localStyles.hiddenHost]}
      testID="quotes-symbol-action-sheet-host"
    >
      <Animated.View
        pointerEvents={isInteractive ? 'box-none' : 'none'}
        style={[localStyles.animatedHost, { opacity: hostOpacity }]}
      >
        <Animated.View
          pointerEvents={isInteractive ? 'auto' : 'none'}
          style={[StyleSheet.absoluteFillObject, { opacity: backdropOpacity }]}
        >
          <FastPressable
            accessibilityLabel="Close symbol actions"
            activateOnPressIn
            latencyLabel="quotes.symbolSheet.backdrop.close"
            onPress={finishAnimatedClose}
            style={[StyleSheet.absoluteFillObject, { backgroundColor: glass.backdropColor }]}
          />
        </Animated.View>

        <Animated.View
          pointerEvents={isInteractive ? 'box-none' : 'none'}
          style={[
            localStyles.sheetPosition,
            {
              paddingBottom: bottomInset,
              paddingLeft: Math.max(16, insets.left + 8),
              paddingRight: Math.max(16, insets.right + 8),
              transform: [{ translateY: sheetTranslateY }],
            },
          ]}
        >
          {config ? (
            <View style={localStyles.floatingStack} pointerEvents="box-none">
              <View
                style={[localStyles.mainCardOuter, cardOuterStyle]}
                testID="quotes-symbol-action-sheet-card"
              >
                <LinearGradient
                  colors={glass.rimGradient}
                  locations={[0, 0.34, 0.68, 1]}
                  start={{ x: 0.04, y: 0 }}
                  end={{ x: 0.96, y: 1 }}
                  style={localStyles.liquidRimFrame}
                  testID="quotes-symbol-action-sheet-liquid-rim"
                >
                  <View
                    style={[
                      localStyles.mainCardSurface,
                      {
                        borderColor: glass.innerBevelBorderColor,
                        maxHeight: maxMainCardHeight,
                      },
                    ]}
                  >
                    <View
                      pointerEvents="none"
                      style={[
                        localStyles.mainBlurLayer,
                        { backgroundColor: glass.androidFrostedSurfaceBg },
                      ]}
                      testID="quotes-symbol-action-sheet-android-frosted-surface"
                    />
                    <View collapsable={false}>
                      <View style={localStyles.handleWrap} pointerEvents="none">
                        <View
                          style={[localStyles.handlePill, { backgroundColor: glass.handleColor }]}
                          testID="quotes-symbol-action-sheet-handle"
                        />
                      </View>
                      {hasTitle ? (
                        <View style={localStyles.titleWrap}>
                          <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={[localStyles.titleText, { color: glass.titleColor }]}
                          >
                            {config.title}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    {needsScroll ? (
                      <ScrollView
                        bounces={false}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="always"
                        canCancelContentTouches={false}
                        contentInsetAdjustmentBehavior="never"
                        automaticallyAdjustContentInsets={false}
                        removeClippedSubviews={false}
                        style={localStyles.actionsScroll}
                        contentContainerStyle={localStyles.actionsContent}
                      >
                        {renderActionRows()}
                      </ScrollView>
                    ) : (
                      <View style={localStyles.actionsContent}>
                        {renderActionRows()}
                      </View>
                    )}
                  </View>
                </LinearGradient>
              </View>
            </View>
          ) : null}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

// The component that draws the Quotes-only Liquid Glass action sheet.
/**
 * Quotes owns this host end-to-end. It deliberately bypasses the shared UI
 * store, shared sheet component, and retained-host visual controller.
 */
export const QuotesSymbolActionSheetHost = memo(function QuotesSymbolActionSheetHost() {
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <QuotesSymbolActionSheetLegacyAndroidHost />;
  }
  return <QuotesSymbolActionSheetReanimatedHost />;
});

function QuotesSymbolActionSheetReanimatedHost() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const config = current.config;
  const isIOS = Platform.OS === 'ios';

  // Theme: while open, follow the immediate theme; while closed, defer updates
  // by 140 ms so theme switches elsewhere never block the visible screen.
  const deferredThemeMode = useDeferredThemeMode(140);
  const themeMode = useThemeModeState(
    useCallback(
      (state) => (current.visible ? state.themeMode : deferredThemeMode),
      [current.visible, deferredThemeMode],
    ),
  );

  const isDark = themeMode === 'dark';
  const glass = useMemo(() => buildLiquidGlassTheme(isDark), [isDark]);

  // Safely resolve Apple's native iOS 26 `expo-glass-effect` runtime once (100% OTA-safe:
  // returns null on Android, Web, iOS 16–18, or binaries built without Xcode 26 SDK).
  const nativeIosGlass = useMemo(
    () => (isIOS ? loadNativeIosGlassRuntime(Platform.OS) : null),
    [isIOS],
  );

  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [reduceMotion, setReduceMotion] = useState(false);
  const [reduceTransparency, setReduceTransparency] = useState(false);
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const disableLiveGlass = reduceTransparency || conserveMemory;

  const [isClosing, setIsClosing] = useState(false);
  const isClosingRef = useRef(false);
  const openedRevisionRef = useRef(-1);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Shared values below start in their exact hidden state on mount, so no initial
  // or background UI-runtime worklet write is needed until the sheet actually opens.
  const hasWrittenHiddenRef = useRef(true);

  const hostOpacity = useSharedValue(isIOS ? 1 : 0);
  const backdropOpacity = useSharedValue(0);
  const sheetTranslateY = useSharedValue(windowHeight);
  const sheetScaleX = useSharedValue(1);
  const sheetScaleY = useSharedValue(1);

  const actionCount = config?.actions.length ?? 0;
  const hasTitle = Boolean(config?.title?.trim());
  const bottomInset = Math.max(insets.bottom, 14);
  const iosOrbReserveHeight = isIOS ? QUOTES_IOS_CLOSE_ORB_SIZE + QUOTES_IOS_CLOSE_ORB_GAP : 0;
  const estimatedMainCardHeight = QUOTES_SHEET_HANDLE_HEIGHT
    + (hasTitle ? QUOTES_SHEET_TITLE_HEIGHT : 0)
    + actionCount * QUOTES_SHEET_ROW_HEIGHT
    + 12;

  const maxMainCardHeight = Math.max(
    180,
    windowHeight - bottomInset - Math.max(insets.top, 24) - iosOrbReserveHeight - 24,
  );
  const needsScroll = estimatedMainCardHeight > maxMainCardHeight;

  const entryTranslateY = Math.min(
    windowHeight * 0.86,
    Math.min(estimatedMainCardHeight, maxMainCardHeight) + iosOrbReserveHeight + bottomInset + 28,
  );
  const entryTranslateYRef = useRef(entryTranslateY);
  entryTranslateYRef.current = entryTranslateY;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) {
        setReduceMotion(enabled);
      }
    });

    if (Platform.OS === 'ios' && typeof AccessibilityInfo.isReduceTransparencyEnabled === 'function') {
      void AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
        if (mounted) {
          setReduceTransparency(enabled);
        }
      });
    }

    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );
    const transparencySub = Platform.OS === 'ios'
      ? AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency)
      : null;

    return () => {
      mounted = false;
      subscription.remove();
      transparencySub?.remove();
    };
  }, []);

  useLayoutEffect(() => {
    if (!current.visible || !config) {
      clearCloseTimer();
      openedRevisionRef.current = -1;
      isClosingRef.current = false;
      setIsClosing(false);
      if (!hasWrittenHiddenRef.current) {
        hasWrittenHiddenRef.current = true;
        writeHiddenValuesOnUI(
          hostOpacity,
          backdropOpacity,
          sheetTranslateY,
          sheetScaleX,
          sheetScaleY,
          entryTranslateYRef.current,
          isIOS,
        );
      }

      return;
    }

    // Only start an entry animation once per logical open revision so layout,
    // inset, or accessibility updates mid-close can never cancel `closeTimerRef`
    // or re-open a dismissing sheet (which would trap touches on iOS).
    if (openedRevisionRef.current === current.revision) {
      return;
    }

    clearCloseTimer();
    openedRevisionRef.current = current.revision;
    isClosingRef.current = false;
    setIsClosing(false);
    hasWrittenHiddenRef.current = false;
    startOpenAnimationOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      sheetScaleX,
      sheetScaleY,
      entryTranslateYRef.current,
      reduceMotionRef.current,
      isIOS,
    );
  }, [
    backdropOpacity,
    clearCloseTimer,
    config,
    current.revision,
    current.visible,
    hostOpacity,
    isIOS,
    sheetScaleX,
    sheetScaleY,
    sheetTranslateY,
  ]);

  // Recover immediately on iOS inactive/background transitions (Control Center,
  // Notification Center, Face ID, incoming call, app switch) so a mid-drag or
  // mid-close sheet can never leave its `zIndex: 10000` overlay blocking touches.
  // Skip redundant UI-runtime worklet dispatch when the sheet is already hidden
  // and parked so backgrounding/trimming never schedules worklets needlessly (`RTX5-MOBILE-B`).
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    const isVisibleNow = getSnapshot().visible;
    if (phase === 'suspend') {
      clearCloseTimer();
      openedRevisionRef.current = -1;
      if (!isVisibleNow && !isClosingRef.current && hasWrittenHiddenRef.current) {
        return;
      }
      isClosingRef.current = false;
      setIsClosing(false);
      hasWrittenHiddenRef.current = true;
      writeHiddenValuesOnUI(
        hostOpacity,
        backdropOpacity,
        sheetTranslateY,
        sheetScaleX,
        sheetScaleY,
        entryTranslateYRef.current,
        isIOS,
      );
      if (isVisibleNow) {
        hideQuotesSymbolActionSheet();
      }
      return;
    }

    if (!isVisibleNow) {
      if (!isClosingRef.current && hasWrittenHiddenRef.current) {
        return;
      }
      isClosingRef.current = false;
      setIsClosing(false);
      hasWrittenHiddenRef.current = true;
      writeHiddenValuesOnUI(
        hostOpacity,
        backdropOpacity,
        sheetTranslateY,
        sheetScaleX,
        sheetScaleY,
        entryTranslateYRef.current,
        isIOS,
      );
    }
  }), [
    backdropOpacity,
    clearCloseTimer,
    hostOpacity,
    isIOS,
    sheetScaleX,
    sheetScaleY,
    sheetTranslateY,
  ]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  const finishAnimatedCloseWithDuration = useCallback((durationMs: number, withHaptic: boolean) => {
    if (!current.visible || isClosingRef.current) {
      return;
    }

    if (withHaptic) {
      triggerIosGlassTaptic('light');
    }

    const revision = current.revision;
    isClosingRef.current = true;
    setIsClosing(true);
    clearCloseTimer();
    startCloseAnimationOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      sheetScaleX,
      sheetScaleY,
      entryTranslateYRef.current,
      reduceMotionRef.current,
      isIOS,
      durationMs,
    );

    if (reduceMotionRef.current) {
      commitHidden(revision);
      return;
    }

    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      commitHidden(revision);
    }, durationMs);
  }, [
    backdropOpacity,
    clearCloseTimer,
    current.revision,
    current.visible,
    hostOpacity,
    isIOS,
    sheetScaleX,
    sheetScaleY,
    sheetTranslateY,
  ]);

  const finishAnimatedClose = useCallback(() => {
    finishAnimatedCloseWithDuration(QUOTES_SHEET_CLOSE_MS, false);
  }, [finishAnimatedCloseWithDuration]);

  const handleCloseOrbPress = useCallback(() => {
    finishAnimatedCloseWithDuration(QUOTES_SHEET_CLOSE_MS, true);
  }, [finishAnimatedCloseWithDuration]);

  const completeDragDismissFromUI = useCallback((velocityY: number) => {
    const remainingMs = Math.max(
      105,
      Math.min(185, Math.round(QUOTES_SHEET_CLOSE_MS - Math.min(velocityY, 1600) * 0.03)),
    );
    finishAnimatedCloseWithDuration(remainingMs, true);
  }, [finishAnimatedCloseWithDuration]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!getSnapshot().visible) {
        return false;
      }

      finishAnimatedClose();
      return true;
    });

    return () => subscription.remove();
  }, [finishAnimatedClose]);

  const hideImmediately = useCallback(() => {
    hasWrittenHiddenRef.current = true;
    writeHiddenValuesOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      sheetScaleX,
      sheetScaleY,
      entryTranslateY,
      isIOS,
    );
  }, [backdropOpacity, entryTranslateY, hostOpacity, isIOS, sheetScaleX, sheetScaleY, sheetTranslateY]);

  const runAction = useCallback((action: QuotesSymbolActionSheetAction) => {
    if (action.disabled || action.selected || !current.visible) {
      return;
    }

    const revision = current.revision;
    clearCloseTimer();
    hideImmediately();

    try {
      action.onPress?.();
    } finally {
      commitHidden(revision);
    }
  }, [clearCloseTimer, current.revision, current.visible, hideImmediately]);

  // Interactive 120Hz iOS-only drag-to-dismiss + elastic upward rubber-band gesture.
  // Moving the floating glass card down glides it 1:1 with the finger so the Quotes list
  // beneath refracts dynamically through the Liquid Glass just like native iOS sheets.
  const iosDragPanGesture = useMemo(() => {
    if (!isIOS) {
      return null;
    }

    return Gesture.Pan()
      .enabled(current.visible && !isClosing)
      .activeOffsetY([-8, 8])
      .failOffsetX([-24, 24])
      .onUpdate((event) => {
        'worklet';
        const ty = event.translationY;
        if (ty >= 0) {
          sheetTranslateY.value = ty;
          sheetScaleX.value = 1;
          sheetScaleY.value = 1;
          backdropOpacity.value = Math.max(0, 1 - ty / Math.max(180, entryTranslateY));
        } else {
          // Authentic iOS hyperbolic rubber-band pull with subtle liquid stretch.
          const absUp = -ty;
          const damped = QUOTES_IOS_RUBBER_BAND_MAX_PX * (1 - 1 / (1 + absUp / 96));
          const stretch = Math.min(0.022, (damped / QUOTES_IOS_RUBBER_BAND_MAX_PX) * 0.022);
          sheetTranslateY.value = -damped;
          sheetScaleY.value = 1 + stretch;
          sheetScaleX.value = 1 - stretch * 0.35;
        }
      })
      .onEnd((event) => {
        'worklet';
        const shouldDismiss =
          event.translationY > QUOTES_IOS_DRAG_DISMISS_DISTANCE_PX ||
          event.velocityY > QUOTES_IOS_DRAG_DISMISS_VELOCITY_PX_S;
        if (shouldDismiss) {
          runOnJS(completeDragDismissFromUI)(Math.max(0, event.velocityY));
          return;
        }
        sheetTranslateY.value = withSpring(0, QUOTES_IOS_SETTLE_SPRING);
        sheetScaleX.value = withSpring(1, QUOTES_IOS_SETTLE_SPRING);
        sheetScaleY.value = withSpring(1, QUOTES_IOS_SETTLE_SPRING);
        backdropOpacity.value = withTiming(1, { duration: 160 });
      })
      .onFinalize((_event, success) => {
        'worklet';
        if (!success) {
          // If iOS cancels the pan gesture mid-drag (system banner, notification,
          // app switcher), either finish dismissing past threshold or spring back
          // with full backdrop opacity — never strand the sheet offscreen while
          // its `zIndex: 10000` host remains visible and captures touches.
          if (sheetTranslateY.value >= QUOTES_IOS_DRAG_DISMISS_DISTANCE_PX) {
            runOnJS(completeDragDismissFromUI)(0);
          } else {
            sheetTranslateY.value = withSpring(0, QUOTES_IOS_SETTLE_SPRING);
            sheetScaleX.value = withSpring(1, QUOTES_IOS_SETTLE_SPRING);
            sheetScaleY.value = withSpring(1, QUOTES_IOS_SETTLE_SPRING);
            backdropOpacity.value = withTiming(1, { duration: 160 });
          }
        }
      });
  }, [
    backdropOpacity,
    completeDragDismissFromUI,
    current.visible,
    entryTranslateY,
    isClosing,
    isIOS,
    sheetScaleX,
    sheetScaleY,
    sheetTranslateY,
  ]);

  const hostStyle = useAnimatedStyle(() => ({
    opacity: isIOS ? 1 : hostOpacity.value,
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: sheetTranslateY.value },
      { scaleX: sheetScaleX.value },
      { scaleY: sheetScaleY.value },
    ],
  }));

  const useNativeIosLiquidGlass = Boolean(isIOS && nativeIosGlass && !disableLiveGlass);
  const NativeGlassView = useNativeIosLiquidGlass ? nativeIosGlass?.GlassView ?? null : null;
  const glassColorScheme = isDark ? 'dark' : 'light';

  const cardOuterStyle = isIOS
    ? {
      shadowColor: glass.shadowColor,
      shadowOpacity: glass.shadowOpacity,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: 12 },
    }
    : {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: glass.outerContactBorderColor,
    };

  const renderActionRows = () => {
    if (!config) {
      return null;
    }

    return config.actions.map((action, index) => {
      const disabled = action.disabled === true || action.selected === true;
      const showDivider = hasTitle || index > 0;
      const inkColor = disabled
        ? glass.disabledColor
        : action.danger
          ? glass.dangerColor
          : glass.rowTextColor;
      const iconColor = disabled
        ? glass.disabledColor
        : action.danger
          ? glass.dangerColor
          : glass.rowIconColor;

      return (
        <React.Fragment key={`${config.visualKey}:${action.label}:${index}`}>
          {showDivider ? (
            <View
              pointerEvents="none"
              style={[localStyles.divider, { backgroundColor: glass.dividerColor }]}
            />
          ) : null}

          <FastPressable
            accessibilityRole="button"
            accessibilityState={{ disabled, selected: action.selected === true }}
            activateOnPressIn={!isIOS && action.activateOnPressIn === true && !disabled && !needsScroll}
            disabled={disabled}
            latencyLabel={`quotes.symbolSheet.${action.label}`}
            onPress={() => runAction(action)}
            style={({ pressed }) => [
              localStyles.actionRow,
              pressed && !disabled && {
                backgroundColor: glass.pressedPillColor,
                borderColor: glass.pressedPillBorderColor,
              },
            ]}
          >
            {action.icon ? (
              <View style={localStyles.actionIconSlot}>
                <Ionicons name={action.icon} size={21} color={iconColor} />
              </View>
            ) : null}

            <Text
              numberOfLines={1}
              style={[localStyles.actionLabel, { color: inkColor }]}
            >
              {action.label}
            </Text>

            {action.selected ? (
              <Ionicons
                name="checkmark"
                size={18}
                color={glass.selectedCheckColor}
                style={localStyles.selectedCheckIcon}
              />
            ) : null}
          </FastPressable>
        </React.Fragment>
      );
    });
  };

  // Floating iOS-only circular Liquid Glass close orb (`×`) positioned cleanly above the
  // top-right edge of the card, mirroring Apple's iOS 26 Notification Centre glass button.
  const renderIosCloseOrb = () => {
    if (!isIOS) {
      return null;
    }

    const orbButtonContent = (
      <FastPressable
        accessibilityLabel="Close symbol actions"
        accessibilityRole="button"
        latencyLabel="quotes.symbolSheet.closeOrb"
        onPress={handleCloseOrbPress}
        style={({ pressed }) => [
          localStyles.iosCloseOrbPressable,
          pressed && { backgroundColor: glass.closeOrbPressedColor },
        ]}
        testID="quotes-symbol-action-sheet-close-orb"
      >
        <Ionicons name="close" size={19} color={glass.closeOrbIconColor} />
      </FastPressable>
    );

    if (NativeGlassView) {
      return (
        <View style={localStyles.iosCloseOrbRow} pointerEvents="box-none">
          <View
            style={[
              localStyles.iosCloseOrbShadow,
              {
                shadowColor: glass.shadowColor,
                shadowOpacity: glass.shadowOpacity * 0.85,
              },
            ]}
          >
            <NativeGlassView
              key={`ios-orb-glass-${glassColorScheme}-${current.revision}`}
              glassEffectStyle="regular"
              colorScheme={glassColorScheme}
              style={[
                localStyles.iosCloseOrbNativeGlass,
                { borderColor: glass.nativeGlassHairlineBorderColor },
              ]}
            >
              {orbButtonContent}
            </NativeGlassView>
          </View>
        </View>
      );
    }

    return (
      <View style={localStyles.iosCloseOrbRow} pointerEvents="box-none">
        <View
          style={[
            localStyles.iosCloseOrbShadow,
            {
              shadowColor: glass.shadowColor,
              shadowOpacity: glass.shadowOpacity * 0.85,
            },
          ]}
        >
          <LinearGradient
            colors={glass.rimGradient}
            locations={[0, 0.32, 0.68, 1]}
            start={{ x: 0.04, y: 0 }}
            end={{ x: 0.96, y: 1 }}
            style={localStyles.iosCloseOrbRim}
          >
            <View
              style={[
                localStyles.iosCloseOrbSurface,
                { borderColor: glass.innerBevelBorderColor },
              ]}
            >
              {disableLiveGlass ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFillObject,
                    { backgroundColor: glass.reducedTransparencyBg },
                  ]}
                />
              ) : (
                <>
                  <BlurView
                    intensity={glass.blurIntensity}
                    tint={glass.blurTint}
                    style={StyleSheet.absoluteFillObject}
                  />
                  <LinearGradient
                    colors={glass.bodyGradient}
                    start={{ x: 0.5, y: 0 }}
                    end={{ x: 0.5, y: 1 }}
                    pointerEvents="none"
                    style={StyleSheet.absoluteFillObject}
                  />
                </>
              )}
              {orbButtonContent}
            </View>
          </LinearGradient>
        </View>
      </View>
    );
  };

  // Top grab handle + compact symbol title header (individually wrapped in GestureDetector
  // when the viewport is short enough to need an inner ScrollView).
  const renderCardHeader = () => {
    const headerContent = (
      <View collapsable={false}>
        {/* Top centered liquid grab handle pill. */}
        <View style={localStyles.handleWrap} pointerEvents="none">
          <View
            style={[localStyles.handlePill, { backgroundColor: glass.handleColor }]}
            testID="quotes-symbol-action-sheet-handle"
          />
        </View>

        {/* Compact symbol header (e.g. "EURUSD: Euro vs US Dollar"). */}
        {hasTitle && config ? (
          <View style={localStyles.titleWrap}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[localStyles.titleText, { color: glass.titleColor }]}
            >
              {config.title}
            </Text>
          </View>
        ) : null}
      </View>
    );

    if (isIOS && needsScroll && iosDragPanGesture) {
      return (
        <GestureDetector gesture={iosDragPanGesture}>
          {headerContent}
        </GestureDetector>
      );
    }

    return headerContent;
  };

  const renderCardInnerBody = () => (
    <>
      {renderCardHeader()}

      {/* Action rows (scrollable only on very short landscape viewports). */}
      {needsScroll ? (
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          removeClippedSubviews={false}
          style={localStyles.actionsScroll}
          contentContainerStyle={localStyles.actionsContent}
        >
          {renderActionRows()}
        </ScrollView>
      ) : (
        <View style={localStyles.actionsContent}>
          {renderActionRows()}
        </View>
      )}
    </>
  );

  // Main floating Liquid Glass card:
  //   - iOS 26+: Single pure native `GlassView` (`glassEffectStyle="regular"`, `colorScheme`,
  //     matching `IosLiquidGlassTabBar`) — real Apple frosted refraction & lensing, never bare
  //     `.clear` transparency or nested `GlassContainer` interference.
  //   - iOS 16–18: Full-intensity UIKit frosted `<BlurView>` (`systemThinMaterialDark`/`Light`
  //     at intensity 94/96) + frosted wash + 1px diagonal Fresnel specular rim.
  //   - Android: App-theme-matched surface (`GDark.bgSecondary` #1E1E1E dark /
  //     `GLight.bgSecondary` #FFFFFF light + neutral theme border rim) with zero BlurView/RenderEffect FBO cost.
  const renderMainGlassCard = () => {
    if (NativeGlassView) {
      return (
        <View
          style={[localStyles.mainCardOuter, cardOuterStyle]}
          testID="quotes-symbol-action-sheet-card"
        >
          <View
            style={[
              localStyles.iosNativeGlassCardClip,
              { maxHeight: maxMainCardHeight },
            ]}
          >
            <NativeGlassView
              key={`ios-card-glass-${glassColorScheme}-${current.revision}`}
              glassEffectStyle="regular"
              colorScheme={glassColorScheme}
              style={localStyles.iosNativeGlassBackdrop}
              testID="quotes-symbol-action-sheet-native-glass"
            />
            {/* Crisp hairline specular edge ring enhancing the iOS 26 Liquid Glass contour. */}
            <View
              pointerEvents="none"
              style={[
                localStyles.iosNativeGlassRimOverlay,
                { borderColor: glass.nativeGlassHairlineBorderColor },
              ]}
              testID="quotes-symbol-action-sheet-liquid-rim"
            />
            {renderCardInnerBody()}
          </View>
        </View>
      );
    }

    return (
      <View
        style={[localStyles.mainCardOuter, cardOuterStyle]}
        testID="quotes-symbol-action-sheet-card"
      >
        {/* Diagonal Fresnel Liquid Glass rim border catching light around the curved edges. */}
        <LinearGradient
          colors={glass.rimGradient}
          locations={[0, 0.34, 0.68, 1]}
          start={{ x: 0.04, y: 0 }}
          end={{ x: 0.96, y: 1 }}
          style={localStyles.liquidRimFrame}
          testID="quotes-symbol-action-sheet-liquid-rim"
        >
          <View
            style={[
              localStyles.mainCardSurface,
              {
                borderColor: glass.innerBevelBorderColor,
                maxHeight: maxMainCardHeight,
              },
            ]}
          >
            {/* Live crystal optical lens blur clipped strictly inside the Liquid Glass card on iOS.
                On Android, render a crisp high-contrast frosted translucent surface with zero
                BlurView/RenderEffect FBO texture allocation. Respects iOS Reduce Transparency mode. */}
            {Platform.OS === 'android' ? (
              <View
                pointerEvents="none"
                style={[
                  localStyles.mainBlurLayer,
                  { backgroundColor: glass.androidFrostedSurfaceBg },
                ]}
                testID="quotes-symbol-action-sheet-android-frosted-surface"
              />
            ) : disableLiveGlass ? (
              <View
                pointerEvents="none"
                style={[
                  localStyles.mainBlurLayer,
                  { backgroundColor: glass.reducedTransparencyBg },
                ]}
              />
            ) : (
              <BlurView
                intensity={glass.blurIntensity}
                tint={glass.blurTint}
                blurReductionFactor={glass.blurReductionFactor}
                style={localStyles.mainBlurLayer}
              />
            )}

            {/* Clean, even translucent liquid crystal glass wash on iOS frosted fallback only
                (Android, Reduce Transparency, and memory conservation render pure app-theme surface color without tint wash). */}
            {Platform.OS === 'ios' && !disableLiveGlass ? (
              <LinearGradient
                colors={glass.bodyGradient}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                pointerEvents="none"
                style={StyleSheet.absoluteFillObject}
              />
            ) : null}

            {renderCardInnerBody()}
          </View>
        </LinearGradient>
      </View>
    );
  };

  const renderFloatingSheetContent = () => {
    if (!config) {
      return null;
    }

    // Do NOT nest non-direct-child Views inside `UIGlassContainerEffect` (can cause UIKit
    // backdrop sampling collapse into bare transparency); let each `GlassView` sample directly.
    const stack = (
      <View style={localStyles.floatingStack} pointerEvents="box-none">
        {renderIosCloseOrb()}
        {renderMainGlassCard()}
      </View>
    );

    if (isIOS && !needsScroll && iosDragPanGesture) {
      return (
        <GestureDetector gesture={iosDragPanGesture}>
          <View collapsable={false} style={localStyles.dragGestureWrap} pointerEvents="box-none">
            {stack}
          </View>
        </GestureDetector>
      );
    }

    return stack;
  };

  const isInteractive = current.visible && !isClosing;

  return (
    <View
      pointerEvents={isInteractive ? 'box-none' : 'none'}
      accessibilityElementsHidden={!isInteractive}
      accessibilityViewIsModal={isInteractive}
      importantForAccessibility={isInteractive ? 'auto' : 'no-hide-descendants'}
      style={[localStyles.host, current.visible ? null : localStyles.hiddenHost]}
      testID="quotes-symbol-action-sheet-host"
    >
      <Reanimated.View
        pointerEvents={isInteractive ? 'box-none' : 'none'}
        style={[localStyles.animatedHost, hostStyle]}
      >
        {/* Sharp (zero background blur) dismiss scrim: tapping outside closes the sheet. */}
        <Reanimated.View
          pointerEvents={isInteractive ? 'auto' : 'none'}
          style={[StyleSheet.absoluteFillObject, backdropStyle]}
        >
          <FastPressable
            accessibilityLabel="Close symbol actions"
            activateOnPressIn
            latencyLabel="quotes.symbolSheet.backdrop.close"
            onPress={finishAnimatedClose}
            style={[StyleSheet.absoluteFillObject, { backgroundColor: glass.backdropColor }]}
          />
        </Reanimated.View>

        {/* Floating Liquid Glass sheet (no Cancel button below). */}
        <Reanimated.View
          pointerEvents={isInteractive ? 'box-none' : 'none'}
          style={[
            localStyles.sheetPosition,
            {
              paddingBottom: bottomInset,
              paddingLeft: Math.max(16, insets.left + 8),
              paddingRight: Math.max(16, insets.right + 8),
            },
            sheetStyle,
          ]}
        >
          {renderFloatingSheetContent()}
        </Reanimated.View>
      </Reanimated.View>
    </View>
  );
}

const localStyles = StyleSheet.create({
  animatedHost: {
    ...StyleSheet.absoluteFillObject,
  },

  hiddenHost: {
    // React owns this non-animated visibility barrier on Android. Even if an interrupted
    // UI-thread animation restores stale child opacity after logical close,
    // no backdrop or sheet pixel can escape this transparent parent.
    opacity: 0,
  },

  host: {
    ...StyleSheet.absoluteFillObject,
    elevation: 10000,
    zIndex: 10000,
  },

  sheetPosition: {
    bottom: 0,
    left: 0,
    paddingHorizontal: 16,
    position: 'absolute',
    right: 0,
  },

  dragGestureWrap: {
    alignItems: 'center',
    width: '100%',
  },

  floatingStack: {
    alignSelf: 'center',
    maxWidth: QUOTES_SHEET_MAX_WIDTH,
    width: '100%',
  },

  iosCloseOrbRow: {
    alignItems: 'flex-end',
    marginBottom: QUOTES_IOS_CLOSE_ORB_GAP,
    paddingRight: 2,
    width: '100%',
  },

  iosCloseOrbShadow: {
    borderRadius: QUOTES_IOS_CLOSE_ORB_SIZE / 2,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
  },

  iosCloseOrbNativeGlass: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: QUOTES_IOS_CLOSE_ORB_SIZE / 2,
    borderWidth: 1,
    height: QUOTES_IOS_CLOSE_ORB_SIZE,
    justifyContent: 'center',
    width: QUOTES_IOS_CLOSE_ORB_SIZE,
  },

  iosCloseOrbRim: {
    borderCurve: 'continuous',
    borderRadius: (QUOTES_IOS_CLOSE_ORB_SIZE + 2) / 2,
    height: QUOTES_IOS_CLOSE_ORB_SIZE + 2,
    padding: 1,
    width: QUOTES_IOS_CLOSE_ORB_SIZE + 2,
  },

  iosCloseOrbSurface: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: QUOTES_IOS_CLOSE_ORB_SIZE / 2,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },

  iosCloseOrbPressable: {
    alignItems: 'center',
    borderRadius: QUOTES_IOS_CLOSE_ORB_SIZE / 2,
    height: QUOTES_IOS_CLOSE_ORB_SIZE,
    justifyContent: 'center',
    width: QUOTES_IOS_CLOSE_ORB_SIZE,
  },

  mainCardOuter: {
    borderRadius: QUOTES_SHEET_RADIUS + QUOTES_SHEET_RIM_WIDTH,
  },

  iosNativeGlassCardClip: {
    borderCurve: 'continuous',
    borderRadius: QUOTES_SHEET_RADIUS,
  },

  iosNativeGlassBackdrop: {
    ...StyleSheet.absoluteFillObject,
    borderCurve: 'continuous',
    borderRadius: QUOTES_SHEET_RADIUS,
  },

  iosNativeGlassRimOverlay: {
    ...StyleSheet.absoluteFillObject,
    borderCurve: 'continuous',
    borderRadius: QUOTES_SHEET_RADIUS,
    borderWidth: 1,
    zIndex: 2,
  },

  liquidRimFrame: {
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as const } : undefined),
    borderRadius: QUOTES_SHEET_RADIUS + QUOTES_SHEET_RIM_WIDTH,
    padding: QUOTES_SHEET_RIM_WIDTH,
  },

  mainCardSurface: {
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as const } : undefined),
    borderRadius: QUOTES_SHEET_RADIUS,
    borderWidth: Platform.OS === 'ios' ? StyleSheet.hairlineWidth : 0,
    overflow: 'hidden',
  },

  mainBlurLayer: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: QUOTES_SHEET_RADIUS,
  },

  handleWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 6,
    paddingTop: 10,
  },

  handlePill: {
    borderRadius: 999,
    height: 4,
    width: 40,
  },

  titleWrap: {
    paddingBottom: 10,
    paddingHorizontal: 18,
    paddingTop: 2,
  },

  titleText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.15,
    lineHeight: LINE_HEIGHT.md,
    ...TEXT_METRICS,
  },

  actionsScroll: {
    flexGrow: 0,
  },

  actionsContent: {
    paddingBottom: 6,
  },

  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 18,
  },

  actionRow: {
    alignItems: 'center',
    borderColor: 'transparent',
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as const } : undefined),
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 14,
    marginHorizontal: 6,
    minHeight: QUOTES_SHEET_ROW_HEIGHT,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },

  actionIconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
  },

  actionLabel: {
    flex: 1,
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    lineHeight: LINE_HEIGHT.xl,
    ...TEXT_METRICS,
  },

  selectedCheckIcon: {
    marginLeft: 4,
  },
});
