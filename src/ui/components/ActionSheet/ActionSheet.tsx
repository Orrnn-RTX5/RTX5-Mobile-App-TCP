// =============================================================================
// FILE: src/ui/components/ActionSheet/ActionSheet.tsx
//
// What this file does in the UI (in simple words):
// Renders the app-wide bottom ActionSheet popup overlay used across Quotes,
// Chart, Trade, History, and Settings.
//
// How the UI is structured from outside to inside:
// 1. Visibility Barrier (`visibilityBarrierRef`):
//    Full-screen wrapper View whose `opacity` (`1` vs `0`) acts as the final
//    master switch so a hidden or parked sheet never flashes stale pixels.
// 2. Overlay & Backdrop (`overlayLayerRef` + `FastPressable` backdrop):
//    Full-screen transparent container with a soft dimmed backdrop (`rgba(0,0,0,0.28)`
//    in dark mode, `rgba(0,0,0,0.12)` in light mode). Tapping the backdrop
//    above the sheet dismisses it (after a 60ms guard against the opening tap).
// 3. Sheet Host (`KeyboardAvoidingView` on iOS searchable sheets, or `View`):
//    Bottom-aligns the sheet card (`justifyContent: 'flex-end'`) and handles
//    keyboard lift or "stay-still" full-height mode (`keepFullHeightOnKeyboard`).
// 4. Animated Sheet Container (`Reanimated.View` for `mt5Slide`, `Animated.View`
//    for `standard` / `instant`):
//    Slides the sheet card vertically (`translateY`) onto and off the screen.
// 5. Sheet Card (`styles.sheet` / `styles.sheetMt5Plain` / `styles.sheetTimeframeGrid`):
//    - Chrome Header (`sheetChrome`):
//      * Optional top drag-handle pill (hidden in MT5 plain/grid presentations)
//      * Optional localized Title (supports `"Prefix: Suffix"` split styling
//        and left or center alignment)
//      * Optional Search Bar (`Ionicons` magnifying glass + `TextInput`)
//    - Action Body (one of three UI layouts):
//      * `mt5TimeframeGrid`: 4-column button grid inside a `ScrollView`
//      * Inline `View`: Direct non-virtualized rows when there are <= 12 simple
//        actions that fit on screen without scrolling
//      * Virtualized `FlatList`: Scrollable list for large or searchable action
//        catalogs (such as Symbol Picker, Drawing Tools, or Country Picker)
//    - Bottom Keyboard Spacer: Fills any unhandled Android keyboard height below
//      the sheet card with a matching background color.
// =============================================================================

/**
 * Global Reusable ActionSheet component.
 *
 * Provides a native-feeling bottom sheet overlay for contextual actions.
 * Highly configurable and typically controlled via the global `useUIState`
 * store rather than local component state.
 */
// Import React and core hooks for memoized callbacks, lifecycle effects, synchronous layout effects, memoized values, mutable refs, and state.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

// Import React Native UI primitives, animation APIs, hardware back handler, screen/window dimension hooks, keyboard listeners, and touch event types.
import {
  ActionSheetIOS,
  Animated,
  AppState,
  BackHandler,
  Dimensions,
  Easing,
  FlatList,
  type GestureResponderEvent,
  type TextStyle,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

// Import hook to read device safe-area insets (top status bar/notch, bottom home indicator/nav bar, left/right landscape cutouts).
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import Ionicons vector icon set (used to render the magnifying-glass icon inside the search bar).
import Ionicons from '@expo/vector-icons/Ionicons';

// Import Reanimated UI-thread primitives so MT5 slide animations run 100% on the native UI runtime without JS bridge lag.
import Reanimated, {
  cancelAnimation as cancelReanimatedAnimation,
  Easing as ReanimatedEasing,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

// Import Dark/Light glass color palettes (`GDark`, `GLight`).
import { GDark, GLight } from '../../theme/glass';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../../utils/devicePerformanceTier';

// Import theme mode hooks so visible sheets react immediately to theme toggles while hidden preloaded sheets defer theme work by 140ms.
import { useDeferredThemeMode, useThemeModeState } from '../../../state/themeMode';

// Import low-latency pressable wrapper used for the backdrop and every action button/row in the sheet.
import { FastPressable } from '../FastPressable';

// Import helper that schedules a callback after the current visual frame has been painted by the OS compositor.
import { scheduleAfterVisualFrame } from '../../../utils/afterVisualFrame';

// Import lifecycle registrar so the sheet automatically closes and clears touch barriers if the app goes to the background.
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { registerMemoryPressureListener } from '../../../utils/memoryPressure';
import { isAndroidWorkletsTeardownSafe } from '../../../utils/workletsTeardownSafety';

// Import translation hook `t(...)` to localize sheet titles, search placeholders, and action row labels.
import { useTranslation } from '../../../i18n/useTranslation';

// Import frame-based dismiss timers that defer post-close actions by 1 or 2 animation frames so closing never stutters.
import {
  scheduleActionSheetVisualHandoffCloseCommit,
  scheduleDismissSettledAction,
} from './dismissTimer';

// Import pure UI geometry helpers for safe-area insets, detent floors, MT5 slide distances, and visibility barrier checks.
import {
  resolveActionSheetBottomInset,
  resolveActionSheetFloor,
  resolveActionSheetInitialMeasuredHeight,
  resolveActionSheetMeasuredHeight,
  resolveActionSheetMt5EntryTranslateY,
  resolveActionSheetOpenMeasuredHeight,
  resolveActionSheetVisibilityBarrierOpen,
} from './layout';

// Import the 60px subtitle row height constant and the cached Dark/Light StyleSheet factory.
import { ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT, makeActionSheetStyles } from './styles';

// Import search filtering and React key helpers for searchable action sheets.
import { actionSheetActionKey, filterActionSheetActions, searchableActionListKey, type FilterableActionSheetAction } from './search';

// Import retained visual controller helpers that allow pre-mounted sheets to arm on press-in and reveal on release before React renders.
import {
  acknowledgeRetainedActionSheetVisible,
  cancelRetainedActionSheetPreview,
  getRetainedActionSheetVisualSnapshot,
  registerRetainedActionSheetHostParker,
  registerRetainedActionSheetVisualApplier,
  syncRetainedActionSheetVisual,
  type RetainedActionSheetVisualSnapshot,
} from './retainedActionSheetVisualController';

// Describes a single interactive row or grid button rendered inside the ActionSheet UI.
type ActionSheetAction = FilterableActionSheetAction & {
  // Primary text label displayed on the action row (passed through `t(action.label)` for localization).
  label: string;

  // Optional secondary description line rendered below `label` in smaller muted text.
  subtitle?: string;

  // When true, marks this option as the currently active choice (styled as selected/disabled so it cannot be re-picked).
  selected?: boolean;

  // When defined, renders an MT5-style trailing checkbox showing the current boolean on/off state.
  checked?: boolean;

  // When true, styles the row text with disabled/muted gray color while keeping the row tappable.
  muted?: boolean;

  // When true, styles the row in destructive red (e.g., Delete, Close Position).
  danger?: boolean;

  // Optional custom hex/rgba text color override for the main label when not muted.
  textColor?: string;

  // Optional custom font weight override for the main label when not muted.
  textFontWeight?: TextStyle['fontWeight'];

  // When true, disables touch interaction and dims the row in the UI.
  disabled?: boolean;

  // When true, triggers the action immediately on touch-down (`onPressIn` / `onTouchStart`) instead of waiting for finger release.
  activateOnPressIn?: boolean;

  // When true, waits 2 visual frames after hiding the native sheet host before committing `onClose()` so a retained destination screen paints first.
  deferCloseCommitForVisualHandoff?: boolean;

  // Callback executed when the user taps this action row.
  onPress?: () => void;

  // Optional leading icon component rendered to the left of the label.
  icon?: React.ReactNode;
};

// Controls how the sheet enters the screen when opened:
// - `'instant'`: Appears on frame 1 at full opacity (1) and final position (`translateY: 0`).
// - `'mt5Slide'`: Slides up smoothly from the bottom of the screen on the Reanimated UI thread.
// - `'standard'`: Short 50ms fade + 12px upward slide using React Native `Animated`.
type ActionSheetEntryMotion = 'instant' | 'mt5Slide' | 'standard';

// `fast` is reserved for a dedicated, already-preloaded host; shared sheets
// keep the default MT5 timing so this option cannot alter them accidentally.
type ActionSheetMt5SlideMotionProfile = 'default' | 'fast';

// Props accepted by the ActionSheet UI component.
type ActionSheetProps = {
  // Whether the ActionSheet should currently be visible on screen.
  visible: boolean;

  /** Forces a fresh opening even when React batches a close/reopen of identical content. */
  openRevision?: number;

  // Optional header title displayed at the top of the sheet.
  title?: string;

  // Alignment of the header title (`'left'` for standard MT5 plain sheets, `'center'` when centered).
  titleAlign?: 'left' | 'center';

  // When true, uses smaller 13px compact typography for dense option lists.
  compactText?: boolean;

  // Visual presentation style: `'default'` (rounded glass sheet), `'mt5Plain'` (flat MT5 menu), or `'mt5TimeframeGrid'` (4-column grid).
  presentation?: 'default' | 'mt5Plain' | 'mt5TimeframeGrid';

  // When true, keeps leading `action.icon` elements visible even in `'mt5Plain'` presentation mode.
  showActionIcons?: boolean;

  // When true, mounts only the initial visible viewport rows on open and renders remaining rows lazily as the user scrolls.
  deferOffscreenActions?: boolean;

  // Optional cap on how many action rows are visible at once before scrolling kicks in.
  maximumVisibleActionRows?: number;

  // Array of action items to render inside the sheet.
  actions: ActionSheetAction[];

  // Callback invoked when the sheet is dismissed (via backdrop tap, hardware back button, or action selection).
  onClose: () => void;

  // When true, renders a live search input box below the title to filter `actions`.
  searchable?: boolean;

  // Custom placeholder string for the search input (defaults to `'Search symbol...'`).
  searchPlaceholder?: string;

  // Controls the sheet's vertical sizing policy: `'auto'` (tight to content), `'adaptive'` (~46-54% screen floor), or `'large'` (~88% screen height).
  detent?: 'auto' | 'adaptive' | 'large';

  // Minimum space (in px) to keep clear above the sheet at the top of the screen (defaults to 100px).
  minimumTopInset?: number;

  // When true, skips entry animation unless overridden by `entryMotion`.
  instantOpen?: boolean;

  // Explicit entry animation style (`'instant'`, `'mt5Slide'`, or `'standard'`).
  entryMotion?: ActionSheetEntryMotion;

  /** Selects MT5 slide timing only; it does not change layout or sheet content. */
  mt5SlideMotionProfile?: ActionSheetMt5SlideMotionProfile;

  // When true, hides the entire native host immediately on close (`opacity: 0`) instead of running a close animation.
  immediateHostHideOnClose?: boolean;

  // Unique identifier string connecting this sheet config to `retainedActionSheetVisualController` for instant press-time reveal.
  visualKey?: string;

  // When true, closes the sheet first and runs `action.onPress` 1 frame later; when false, runs `action.onPress` immediately before closing.
  runActionAfterClose?: boolean;

  // Android keyboard handling strategy (`'event'` uses `keyboardDidShow` height; `'resize'` relies on OS window resize).
  androidKeyboardAvoidance?: 'event' | 'resize';

  // When true on a searchable sheet, keeps the sheet pinned at full height so the keyboard overlays the bottom rows instead of shrinking/lifting the sheet.
  keepFullHeightOnKeyboard?: boolean;

  // Optional custom React content rendered inside the sheet (keeps custom sheet presentation on iOS).
  customContent?: React.ReactNode;

  // When true on iOS, forces the custom ActionSheet overlay instead of delegating to native ActionSheetIOS.
  keepCustomSheet?: boolean;
};

// Subset of `ActionSheetProps` cached in `cachedConfigRef` so an outgoing sheet keeps its visual content while animating closed.
type CachedActionSheetConfig = Pick<
  ActionSheetProps,
  'title' | 'titleAlign' | 'compactText' | 'presentation' | 'showActionIcons' | 'deferOffscreenActions' | 'maximumVisibleActionRows' | 'actions' | 'searchable' | 'searchPlaceholder' | 'detent' | 'minimumTopInset' | 'instantOpen' | 'entryMotion' | 'mt5SlideMotionProfile' | 'immediateHostHideOnClose' | 'visualKey' | 'runActionAfterClose' | 'androidKeyboardAvoidance' | 'keepFullHeightOnKeyboard' | 'customContent' | 'keepCustomSheet'
>;

// Minimum row height (48px) for standard single-line actions in `'default'` presentation.
const ACTION_SHEET_ROW_MIN_HEIGHT = 48;

// Minimum row height (47px) for single-line actions in `'mt5Plain'` presentation.
const ACTION_SHEET_MT5_PLAIN_ROW_MIN_HEIGHT = 47;

// Extra 8px bottom padding added below the action list in `'mt5Plain'` presentation.
const ACTION_SHEET_MT5_PLAIN_ACTIONS_BOTTOM_PADDING = 8;

// Number of columns (4) per row in `'mt5TimeframeGrid'` presentation.
const ACTION_SHEET_TIMEFRAME_GRID_COLUMNS = 4;

// Height (40px) of each button row in `'mt5TimeframeGrid'` presentation.
const ACTION_SHEET_TIMEFRAME_GRID_ROW_HEIGHT = 40;

// Vertical gap (8px) between rows in `'mt5TimeframeGrid'` presentation.
const ACTION_SHEET_TIMEFRAME_GRID_ROW_GAP = 8;

// Total top + bottom padding (8px + 8px = 16px) around the timeframe grid.
const ACTION_SHEET_TIMEFRAME_GRID_VERTICAL_PADDING = 16;

// 60ms guard window after opening during which backdrop taps are ignored so the tap that opened the sheet cannot immediately close it.
const ACTION_SHEET_BACKDROP_OPEN_GUARD_MS = 60;

// Starting downward offset (12px) for the `'standard'` entry animation.
const ACTION_SHEET_OPEN_TRANSLATE_Y = 12;

// Target backdrop opacity (1) for `'instant'` open mode.
const ACTION_SHEET_INSTANT_OPEN_OPACITY = 1;

// Target sheet vertical offset (0px) for `'instant'` open mode.
const ACTION_SHEET_INSTANT_OPEN_TRANSLATE_Y = 0;

// Backdrop fade-in duration (50ms) for `'standard'` entry motion.
const ACTION_SHEET_OPEN_OVERLAY_DURATION_MS = 50;

// Sheet slide-up duration (50ms) for `'standard'` entry motion.
const ACTION_SHEET_OPEN_SHEET_DURATION_MS = 50;

// Backdrop fade-in duration (180ms) for `'mt5Slide'` default motion profile.
const ACTION_SHEET_MT5_OPEN_OVERLAY_DURATION_MS = 180;

// Sheet slide-up duration (210ms) for `'mt5Slide'` default motion profile.
const ACTION_SHEET_MT5_OPEN_SHEET_DURATION_MS = 210;

// The chart symbol picker has its own retained host, so it can use a shorter
// measured reveal without speeding up every shared ActionSheet destination.
const ACTION_SHEET_MT5_FAST_OPEN_OVERLAY_DURATION_MS = 100;
const ACTION_SHEET_MT5_FAST_OPEN_SHEET_DURATION_MS = 140;

// 18ms (~1 native frame) delay on the UI thread before revealing a swapped MT5 sheet so Android never flashes the previous sheet's final position.
const ACTION_SHEET_MT5_OPEN_PRIME_DELAY_MS = 18;

// Backdrop fade-out duration (50ms) when closing a non-MT5 sheet.
const ACTION_SHEET_CLOSE_OVERLAY_DURATION_MS = 50;

// Sheet slide-down duration (50ms) when closing a non-MT5 sheet.
const ACTION_SHEET_CLOSE_SHEET_DURATION_MS = 50;

// Maximum number of actions (12) that can be rendered inline in a plain `<View>` before switching to a virtualized `FlatList`.
const ACTION_SHEET_INLINE_ACTION_LIMIT = 12;

// Keep the ActionSheet host mounted in the tree on high-RAM devices even when closed
// so subsequent opens skip mount overhead; release closed hosts when conserving memory.
const ACTION_SHEET_KEEP_HOST_MOUNTED = true;
const shouldKeepActionSheetHostMounted = () =>
  ACTION_SHEET_KEEP_HOST_MOUNTED && hasConfirmedHighRamDevice();

// Finger movement threshold (10px): if a touch moves more than 10px before release, treat it as a scroll/drag and cancel the row tap.
const ACTION_SHEET_ROW_PRESS_CANCEL_MOVE_PX = 10;

// Shared immutable empty array and static inline styles reused across renders to eliminate per-render allocations.
const EMPTY_ACTION_SHEET_ACTIONS: ActionSheetAction[] = [];
const ACTION_SHEET_WRAP_PADDING_STYLE = { paddingVertical: 8 } as const;
const ACTION_SHEET_EMPTY_TITLE_SPACER_STYLE = { height: 16 } as const;
const ACTION_SHEET_SEARCH_ICON_STYLE = { marginRight: 8 } as const;
const ACTION_SHEET_SEARCH_INPUT_WEB_STYLE = { outlineStyle: 'none' } as any;

// Hoisted permanent module-level worklets scheduled via `runOnUI` so Worklets
// caches ONE `RetainingSerializable<SerializableWorklet>` per helper forever
// instead of allocating ephemeral synchronous UI-runtime closures that crash
// Android Hermes GC during `onTrimMemory` (`RTX5-MOBILE-B`).
const writeMt5ActionSheetValuesWorklet = (
  nextHostValue: SharedValue<number>,
  nextOverlayValue: SharedValue<number>,
  nextSheetValue: SharedValue<number>,
  nextOpacity: number,
  nextTranslateY: number,
) => {
  'worklet';
  if (typeof cancelReanimatedAnimation === 'function') {
    cancelReanimatedAnimation(nextHostValue);
    cancelReanimatedAnimation(nextOverlayValue);
    cancelReanimatedAnimation(nextSheetValue);
  }
  nextHostValue.value = 0;
  nextOverlayValue.value = nextOpacity;
  nextSheetValue.value = nextTranslateY;
};

const startMt5ActionSheetEntryWorklet = (
  hostValue: SharedValue<number>,
  overlayValue: SharedValue<number>,
  sheetValue: SharedValue<number>,
  entryTranslateY: number,
  primeDelayMs: number,
  overlayDurationMs: number,
  sheetDurationMs: number,
) => {
  'worklet';
  if (typeof cancelReanimatedAnimation === 'function') {
    cancelReanimatedAnimation(hostValue);
    cancelReanimatedAnimation(overlayValue);
    cancelReanimatedAnimation(sheetValue);
  }
  hostValue.value = 0;
  overlayValue.value = 0;
  sheetValue.value = entryTranslateY;

  // Reveal only after the parked entry pose is installed in this same UI
  // worklet. React can restore the parent host on any frame without ever
  // exposing the previous open's final sheet position.
  // Keep one native frame fully parked after React swaps the retained rows.
  // Without this compositor barrier Android can paint the new subtree once
  // at the previous sheet's completed translate before animated props flush.
  if (primeDelayMs <= 0) {
    hostValue.value = 1;
    overlayValue.value = withTiming(1, {
      duration: overlayDurationMs,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });
    sheetValue.value = withTiming(0, {
      duration: sheetDurationMs,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });
    return;
  }

  hostValue.value = withDelay(
    primeDelayMs,
    withTiming(1, { duration: 0 }),
  );

  overlayValue.value = withDelay(
    primeDelayMs,
    withTiming(1, {
      duration: overlayDurationMs,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    }),
  );

  sheetValue.value = withDelay(
    primeDelayMs,
    withTiming(0, {
      duration: sheetDurationMs,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    }),
  );
};

// Parks the Reanimated MT5 shared values (`hostOpacity = 0`, `overlayOpacity`, `sheetTranslateY`) on the native UI thread.
const writeMt5ActionSheetValuesOnUI = (
  hostValue: SharedValue<number> | undefined,
  overlayValue: SharedValue<number> | undefined,
  sheetValue: SharedValue<number> | undefined,
  opacity: number,
  translateY: number,
) => {
  if (!hostValue || !overlayValue || !sheetValue) {
    return;
  }
  if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
    writeMt5ActionSheetValuesWorklet(hostValue, overlayValue, sheetValue, opacity, translateY);
    return;
  }
  runOnUI(writeMt5ActionSheetValuesWorklet)(hostValue, overlayValue, sheetValue, opacity, translateY);
};

// Starts the visual opening animation of the ActionSheet according to `mode` ('instant', 'mt5Slide', or 'standard').
const startActionSheetEntryAnimation = ({
  mode,
  mt5SlideMotionProfile = 'default',
  overlayOpacity,
  sheetTranslateY,
  mt5TranslateY,
  mt5HostOpacity,
  mt5OverlayOpacity,
  mt5SheetTranslateY,
}: {
  mode: ActionSheetEntryMotion;
  mt5SlideMotionProfile?: ActionSheetMt5SlideMotionProfile;
  overlayOpacity: Animated.Value;
  sheetTranslateY: Animated.Value;
  mt5TranslateY: number;
  mt5HostOpacity?: SharedValue<number>;
  mt5OverlayOpacity?: SharedValue<number>;
  mt5SheetTranslateY?: SharedValue<number>;
}) => {
  const isMt5Slide = mode === 'mt5Slide';

  // Resolve one duration pair here so both UI-thread Reanimated and the
  // Animated fallback follow exactly the same selected motion profile.
  const useFastMt5Slide = isMt5Slide && mt5SlideMotionProfile === 'fast';
  const mt5OverlayDurationMs = useFastMt5Slide
    ? ACTION_SHEET_MT5_FAST_OPEN_OVERLAY_DURATION_MS
    : ACTION_SHEET_MT5_OPEN_OVERLAY_DURATION_MS;

  const mt5SheetDurationMs = useFastMt5Slide
    ? ACTION_SHEET_MT5_FAST_OPEN_SHEET_DURATION_MS
    : ACTION_SHEET_MT5_OPEN_SHEET_DURATION_MS;

  // Primary MT5 path: run the entire slide-up and backdrop fade on the Reanimated native UI thread
  // without waking up the inactive React Native Animated driver.
  // On iOS fast-profile sheets (e.g. Trade Positions 3-dot bulk & position menus), skip the Android
  // 18ms compositor barrier so the first slide frame paints synchronously on Frame 0.
  if (isMt5Slide && mt5HostOpacity && mt5OverlayOpacity && mt5SheetTranslateY) {
    const skipIosFastPrimeDelay = Platform.OS === 'ios' && useFastMt5Slide;
    if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
      startMt5ActionSheetEntryWorklet(
        mt5HostOpacity,
        mt5OverlayOpacity,
        mt5SheetTranslateY,
        mt5TranslateY,
        skipIosFastPrimeDelay ? 0 : ACTION_SHEET_MT5_OPEN_PRIME_DELAY_MS,
        mt5OverlayDurationMs,
        mt5SheetDurationMs,
      );
      return;
    }

    if (skipIosFastPrimeDelay) {
      runOnUI(startMt5ActionSheetEntryWorklet)(
        mt5HostOpacity,
        mt5OverlayOpacity,
        mt5SheetTranslateY,
        mt5TranslateY,
        0,
        mt5OverlayDurationMs,
        mt5SheetDurationMs,
      );
      return;
    }

    runOnUI(startMt5ActionSheetEntryWorklet)(
      mt5HostOpacity,
      mt5OverlayOpacity,
      mt5SheetTranslateY,
      mt5TranslateY,
      ACTION_SHEET_MT5_OPEN_PRIME_DELAY_MS,
      mt5OverlayDurationMs,
      mt5SheetDurationMs,
    );

    return;
  }

  // Stop any in-flight React Native Animated transitions on the overlay or sheet body.
  overlayOpacity.stopAnimation();
  sheetTranslateY.stopAnimation();

  // In `'instant'` mode, snap the backdrop opacity to 1 and sheet position to 0 immediately with no animation.
  if (mode === 'instant') {
    overlayOpacity.setValue(ACTION_SHEET_INSTANT_OPEN_OPACITY);
    sheetTranslateY.setValue(ACTION_SHEET_INSTANT_OPEN_TRANSLATE_Y);
    return;
  }

  // Fallback / `'standard'` path: animate `overlayOpacity` (0 -> 1) and `sheetTranslateY` (offset -> 0) in parallel via React Native `Animated`.
  // On iOS, use a native-driver UIKit-calibrated spring glide so sheets slide up smoothly like built-in iOS sheets instead of snapping abruptly.
  if (!isMt5Slide && Platform.OS === 'ios') {
    overlayOpacity.setValue(0);
    sheetTranslateY.setValue(Math.min(180, Math.max(96, mt5TranslateY * 0.45)));
    Animated.parallel([
      Animated.timing(overlayOpacity, {
        toValue: 1,
        duration: 190,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(sheetTranslateY, {
        toValue: 0,
        damping: 26,
        stiffness: 350,
        mass: 0.78,
        overshootClamping: true,
        useNativeDriver: true,
      }),
    ]).start();
    return;
  }

  overlayOpacity.setValue(0);
  sheetTranslateY.setValue(isMt5Slide ? mt5TranslateY : ACTION_SHEET_OPEN_TRANSLATE_Y);
  Animated.parallel([
    Animated.timing(overlayOpacity, {
      toValue: 1,
      duration: isMt5Slide
        ? mt5OverlayDurationMs
        : ACTION_SHEET_OPEN_OVERLAY_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }),
    Animated.timing(sheetTranslateY, {
      toValue: 0,
      duration: isMt5Slide
        ? mt5SheetDurationMs
        : ACTION_SHEET_OPEN_SHEET_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }),
  ]).start();
};

// Runs the closing fade-out and downward slide animation for non-MT5 sheets.
const startActionSheetExitAnimation = ({
  instantOpen,
  overlayOpacity,
  sheetTranslateY,
  onComplete,
}: {
  instantOpen: boolean;
  overlayOpacity: Animated.Value;
  sheetTranslateY: Animated.Value;
  onComplete?: (result: { finished: boolean }) => void;
}) => {
  const isIosSheetExit = Platform.OS === 'ios';
  // Instant-open sheets slide down 80px on exit (140px smooth iOS sheet dismiss); standard sheets stay at 0 on Android while fading out.
  const closeSheetTranslateY = isIosSheetExit
    ? 140
    : (instantOpen ? 80 : ACTION_SHEET_INSTANT_OPEN_TRANSLATE_Y);

  overlayOpacity.stopAnimation();
  sheetTranslateY.stopAnimation();
  Animated.parallel([
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: isIosSheetExit ? 150 : (instantOpen ? 60 : ACTION_SHEET_CLOSE_OVERLAY_DURATION_MS),
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }),
    Animated.timing(sheetTranslateY, {
      toValue: closeSheetTranslateY,
      duration: isIosSheetExit ? 170 : (instantOpen ? 80 : ACTION_SHEET_CLOSE_SHEET_DURATION_MS),
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }),
  ]).start((result) => {
    if (result.finished) {
      overlayOpacity.setValue(0);
      sheetTranslateY.setValue(closeSheetTranslateY);
    }

    onComplete?.(result);
  });
};

// Screen coordinate (`pageX`, `pageY`) recorded when a user's finger touches an action row.
type ActionSheetPressPoint = {
  x: number;
  y: number;
};

// Tracks the current touch gesture on an action row so dragging/scrolling cancels the tap.
type ActionSheetPressGesture = {
  start: ActionSheetPressPoint | null;
  cancelled: boolean;
};

// Extracts the global screen coordinates (`pageX`, `pageY`) from a React Native touch event.
const getActionSheetPressPoint = (event: GestureResponderEvent): ActionSheetPressPoint => ({
  x: event.nativeEvent.pageX,
  y: event.nativeEvent.pageY,
});

// Returns `true` if the user's finger moved more than 10px (`ACTION_SHEET_ROW_PRESS_CANCEL_MOVE_PX`) from where it touched down.
const hasActionSheetPressMovedBeyondThreshold = (
  start: ActionSheetPressPoint,
  end: ActionSheetPressPoint,
) => {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  return (dx * dx + dy * dy) > ACTION_SHEET_ROW_PRESS_CANCEL_MOVE_PX * ACTION_SHEET_ROW_PRESS_CANCEL_MOVE_PX;
};

// Comfortable tap-to-dismiss zone above the sheet, beyond the safe-area inset.
// Without this, a tall sheet can extend to within a few pixels of the status
// bar — and on phones with edge gestures (Android nav-gesture, iOS notch
// pull-down), tapping that thin strip triggers the OS gesture instead of
// dismissing the sheet. 80dp guarantees the user has a usable strip of
// overlay above the sheet that's well clear of the system gesture region.
const TAPPABLE_TOP_DISMISS_MARGIN = 80;

// Style for the outermost full-screen visibility barrier View that wraps the entire ActionSheet.
const actionSheetHostStyles = StyleSheet.create({
  visibilityBarrier: {
    ...StyleSheet.absoluteFillObject,
    elevation: 9999,
    zIndex: 9999,
  },
});

type Mt5ReanimatedBinding = Readonly<{
  mt5OverlayOpacity: SharedValue<number>;
  mt5HostOpacity: SharedValue<number>;
  mt5SheetTranslateY: SharedValue<number>;
  mt5BackdropAnimatedStyle: ReturnType<typeof useAnimatedStyle>;
  mt5SheetBodyAnimatedStyle: ReturnType<typeof useAnimatedStyle>;
}>;

function ActionSheetWithReanimatedMt5(props: ActionSheetProps) {
  // The MT5 host always mounts visually parked. Its first visible frame is
  // released by the UI worklet only after the real capped entry pose is set.
  const mt5OverlayOpacity = useSharedValue(0);
  const mt5HostOpacity = useSharedValue(0);
  const mt5SheetTranslateY = useSharedValue(28);

  // Reanimated UI-thread style for the MT5 dimmed backdrop (`opacity = hostOpacity * overlayOpacity`).
  const mt5BackdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: mt5HostOpacity.value * mt5OverlayOpacity.value,
  }));

  // Reanimated UI-thread style for the MT5 sheet card (`opacity = hostOpacity` and vertical `translateY` slide).
  const mt5SheetBodyAnimatedStyle = useAnimatedStyle(() => ({
    opacity: mt5HostOpacity.value,
    transform: [{ translateY: mt5SheetTranslateY.value }],
  }));

  const mt5Reanimated = useMemo<Mt5ReanimatedBinding>(() => ({
    mt5OverlayOpacity,
    mt5HostOpacity,
    mt5SheetTranslateY,
    mt5BackdropAnimatedStyle,
    mt5SheetBodyAnimatedStyle,
  }), [
    mt5BackdropAnimatedStyle,
    mt5HostOpacity,
    mt5OverlayOpacity,
    mt5SheetBodyAnimatedStyle,
    mt5SheetTranslateY,
  ]);

  return <ActionSheetInner {...props} mt5Reanimated={mt5Reanimated} />;
}

// Outer lazy gate for ActionSheet: non-retained hosts that have never opened skip
// mounting the 100-hook ActionSheetInner tree until first open, while hosts armed
// with a retained `visualKey` (or already opened once) keep full instant-open semantics.
export function ActionSheet(props: ActionSheetProps) {
  const shouldPrewarmFastHost =
    props.mt5SlideMotionProfile === 'fast' &&
    props.actions.length > 0 &&
    !shouldConserveDeviceMemory();
  const hasEverOpenedRef = useRef(
    props.visible || Boolean(props.visualKey) || shouldPrewarmFastHost,
  );
  if (props.visible || props.visualKey || shouldPrewarmFastHost) {
    hasEverOpenedRef.current = true;
  }

  if (!props.visible && !hasEverOpenedRef.current) {
    return null;
  }

  // Legacy Android builds (`< 103`) run `react-native-worklets@0.13.0`, whose
  // `RetainingSerializableStore::~RetainingSerializableStore` can SIGSEGV/SIGBUS
  // during ART GC / teardown (`RTX5-MOBILE-B` / `RTX5-MOBILE-35`). Skip
  // Reanimated worklets and drive `mt5Slide` via native-driver RN `Animated`.
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <ActionSheetInner {...props} mt5Reanimated={null} />;
  }

  return <ActionSheetWithReanimatedMt5 {...props} />;
}

// Tracks active ActionSheet dismiss handlers in open order so native Android modal
// containers (whose `onRequestClose` bypasses React Native `BackHandler`) can dismiss
// a nested open ActionSheet (e.g., Country Code or Origin Broker picker) before closing
// the parent modal.
const activeOpenActionSheetDismissers: Array<() => void> = [];

export function dismissTopmostOpenActionSheet(): boolean {
  const dismisser = activeOpenActionSheetDismissers[activeOpenActionSheetDismissers.length - 1];
  if (!dismisser) {
    return false;
  }
  dismisser();
  return true;
}

// Main ActionSheet component rendered either as a global shared host or a feature-scoped bottom sheet.
function ActionSheetInner({
  visible,
  openRevision = 0,
  title,
  titleAlign,
  compactText = false,
  presentation = 'default',
  showActionIcons = false,
  deferOffscreenActions = false,
  maximumVisibleActionRows,
  actions,
  onClose,
  searchable = false,
  searchPlaceholder,
  detent = 'auto',
  minimumTopInset = 100,
  instantOpen = false,
  entryMotion,
  mt5SlideMotionProfile = 'default',
  immediateHostHideOnClose = false,
  visualKey,
  runActionAfterClose = true,
  androidKeyboardAvoidance = 'event',
  keepFullHeightOnKeyboard = false,
  customContent,
  keepCustomSheet = false,
  mt5Reanimated,
}: ActionSheetProps & { mt5Reanimated: Mt5ReanimatedBinding | null }) {
  // Read device safe-area insets so the sheet avoids the status bar/notch at the top and home indicator at the bottom.
  const insets = useSafeAreaInsets();

  // Defer theme mode updates by 140ms while the sheet is hidden so background preloads do not steal frames during a theme switch.
  const deferredThemeMode = useDeferredThemeMode(140);

  // Use the live theme immediately when the sheet is visible on screen, or the deferred theme when hidden.
  const themeMode = useThemeModeState(
    useCallback(
      (state) => (visible ? state.themeMode : deferredThemeMode),
      [deferredThemeMode, visible],
    ),
  );

  // True when the active UI theme is Dark Mode.
  const isDark = themeMode === 'dark';

  // Select the Dark (`GDark`) or Light (`GLight`) color token palette.
  const T = isDark ? GDark : GLight;

  // Retrieve the pre-cached Dark or Light StyleSheet for the ActionSheet UI.
  const styles = useMemo(() => makeActionSheetStyles(T, isDark), [T, isDark]);

  // Retrieve the translation function `t(...)` for localizing titles, placeholders, and action labels.
  const { t } = useTranslation();

  // Read live reactive window width, window height, and accessibility font scale.
  // Avoid `Dimensions.get('screen').height` so Android split-screen multi-window
  // and foldable layouts never clip the sheet off-screen.
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const screenHeight = windowHeight;

  // Compute the initial host height before the first `onLayout` pass so frame 1 already has final geometry.
  const initialMeasuredHeight = resolveActionSheetInitialMeasuredHeight({
    instantOpen,
    screenHeight,
    windowHeight,
  });

  const hasConfirmedHighRam = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );
  const keepHostMounted = ACTION_SHEET_KEEP_HOST_MOUNTED && hasConfirmedHighRam;

  // Tracks whether the sheet's React subtree is mounted (kept warm only when `keepHostMounted` is true).
  const [mounted, setMounted] = useState(() => shouldKeepActionSheetHostMounted() || visible);

  // Current text typed into the search input box when `searchable={true}`.
  const [query, setQuery] = useState('');

  // Live height reported by `overlayLayerRef`'s `onLayout` (shrinks on Android when the OS resizes the window for the keyboard).
  const [currentOverlayHeight, setCurrentOverlayHeight] = useState(initialMeasuredHeight);

  // Full edge-to-edge height of `overlayLayerRef` captured while the keyboard is closed.
  // On Android edge-to-edge devices, `overlay` spans behind the system bars while `windowHeight`
  // excludes them; `keepFullHeightOnKeyboard` sheets pin to this height so they sit flush at
  // `bottom: 0` without exposing a bottom strip of the tab bar underneath.
  const [fullOverlayHeight, setFullOverlayHeight] = useState(0);

  // Live height reported by `sheetHost`'s `onLayout`.
  const [currentSheetHostHeight, setCurrentSheetHostHeight] = useState(initialMeasuredHeight);

  // Height of the currently visible on-screen software keyboard (in px), minus bottom safe-area inset.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const keyboardHeightRef = useRef(0);
  keyboardHeightRef.current = keyboardHeight;

  // State counter used to force a synchronous React commit when parking or releasing the MT5 config-swap opacity guard.
  const [, refreshMt5ConfigSwapGuard] = useState(0);

  // Measured height from the host layout. Start from the visible window height
  // so the first frame already has the final sheet geometry.
  const [measuredHeight, setMeasuredHeight] = useState(initialMeasuredHeight);

  // Resolve the initial entry animation mode on first mount (`'instant'` or `'standard'` unless `entryMotion` is explicitly provided).
  const initialEntryMotion: ActionSheetEntryMotion = entryMotion ?? (
    instantOpen ? 'instant' : 'standard'
  );

  // Cold-mounted `mt5Slide` sheets on legacy Android (RN Animated fallback) must
  // start parked offscreen instead of at 28px, and iOS `instant` opens promote to
  // a spring glide — never paint Frame 0 at full opacity before animating in.
  const initialIsInstantVisible =
    visible && initialEntryMotion === 'instant' && Platform.OS !== 'ios';
  const initialSheetTranslateY = initialIsInstantVisible
    ? 0
    : initialEntryMotion === 'mt5Slide'
      ? Math.max(160, initialMeasuredHeight)
      : Platform.OS === 'ios'
        ? 140
        : 28;

  // Lazy single-init React Native `Animated.Value` refs so re-renders never allocate throwaway Animated.Value objects.
  const overlayOpacityRef = useRef<Animated.Value | null>(null);
  if (overlayOpacityRef.current === null) {
    overlayOpacityRef.current = new Animated.Value(
      initialIsInstantVisible ? 1 : 0,
    );
  }
  const overlayOpacity = overlayOpacityRef.current;

  const sheetTranslateYRef = useRef<Animated.Value | null>(null);
  if (sheetTranslateYRef.current === null) {
    sheetTranslateYRef.current = new Animated.Value(initialSheetTranslateY);
  }
  const sheetTranslateY = sheetTranslateYRef.current;

  const mt5OverlayOpacity = mt5Reanimated?.mt5OverlayOpacity;
  const mt5HostOpacity = mt5Reanimated?.mt5HostOpacity;
  const mt5SheetTranslateY = mt5Reanimated?.mt5SheetTranslateY;
  const mt5BackdropAnimatedStyle = mt5Reanimated?.mt5BackdropAnimatedStyle;
  const mt5SheetBodyAnimatedStyle = mt5Reanimated?.mt5SheetBodyAnimatedStyle;

  // Timestamp (`Date.now()`) of when the sheet was most recently opened, used by the 60ms backdrop tap guard.
  const openedAtRef = useRef(visible ? Date.now() : 0);

  // Tracks whether the search TextInput currently has focus so Android rotation/split-screen
  // viewport resizes can shrink `measuredHeight` cleanly without colliding with `adjustResize`.
  const searchInputFocusedRef = useRef(false);
  const lastViewportWidthRef = useRef(windowWidth);

  // Package the current render's incoming props into a config object.
  const incomingConfig: CachedActionSheetConfig = {
    title,
    titleAlign,
    compactText,
    presentation,
    showActionIcons,
    deferOffscreenActions,
    maximumVisibleActionRows,
    actions,
    searchable,
    searchPlaceholder,
    detent,
    minimumTopInset,
    instantOpen,
    entryMotion,
    mt5SlideMotionProfile,
    immediateHostHideOnClose,
    visualKey,
    runActionAfterClose,
    androidKeyboardAvoidance,
    keepFullHeightOnKeyboard,
    customContent,
    keepCustomSheet,
  };

  // Holds the last rendered sheet configuration so an outgoing sheet keeps showing its own rows while animating closed.
  // Seeds from `incomingConfig` directly (avoids allocating a duplicate 22-field object on every render).
  const cachedConfigRef = useRef<CachedActionSheetConfig>(incomingConfig);

  // True when the caller passed non-empty sheet content (either actions, custom content, a title, or search config).
  const hasIncomingConfig =
    actions.length > 0 ||
    Boolean(customContent) ||
    Boolean(title) ||
    Boolean(searchable) ||
    Boolean(searchPlaceholder) ||
    minimumTopInset !== undefined;

  // Tracks `visible` from the previous render so we can detect open/close transitions.
  const prevVisibleRef = useRef(visible);

  // Tracks `openRevision` from the previous render so batched close+reopen of the same menu still triggers a fresh open.
  const prevOpenRevisionRef = useRef(openRevision);

  // True while a non-MT5 exit animation is still sliding/fading off screen.
  const closeAnimationRunningRef = useRef(false);

  // True after closing or OS memory pressure released heavy hidden `actions` arrays for GC.
  const hiddenActionsReleasedRef = useRef(false);
  if (visible) {
    hiddenActionsReleasedRef.current = false;
  }

  // State counter incremented when a close finishes so the hidden host adopts any newly preloaded config.
  const [, refreshHiddenConfig] = useState(0);

  // True when `visible` flipped or when `openRevision` incremented while `visible` is true.
  const visibilityChanged = visible !== prevVisibleRef.current
    || (visible && openRevision !== prevOpenRevisionRef.current);

  // True on the exact render where `visible` transitions from `true` to `false`.
  const isStartingClose = visibilityChanged && !visible;

  // Keep the outgoing rows mounted until their close animation is fully
  // transparent. A newly preloaded symbol must never flash inside the previous
  // sheet while that sheet is still moving off screen.
  const canAdoptIncomingConfig = visible || !(
    closeAnimationRunningRef.current || isStartingClose
  );

  // Release heavy action lists and screen closures once the sheet is completely hidden
  // (after exit finishes for non-retained sheets, or on OS memory pressure / backgrounding).
  const shouldReleaseHiddenActions =
    !visible &&
    !closeAnimationRunningRef.current &&
    !isStartingClose &&
    (hiddenActionsReleasedRef.current || !incomingConfig.visualKey);

  if (shouldReleaseHiddenActions) {
    if (
      cachedConfigRef.current.actions.length > 0 ||
      cachedConfigRef.current.customContent !== undefined ||
      cachedConfigRef.current.visualKey !== undefined
    ) {
      cachedConfigRef.current = {
        ...cachedConfigRef.current,
        actions: EMPTY_ACTION_SHEET_ACTIONS,
        customContent: undefined,
        visualKey: undefined,
      };
    }
  } else if (canAdoptIncomingConfig && (visible || hasIncomingConfig)) {
    cachedConfigRef.current = incomingConfig;
  }

  const activeConfig = shouldReleaseHiddenActions
    ? cachedConfigRef.current
    : canAdoptIncomingConfig && hasIncomingConfig
      ? incomingConfig
      : cachedConfigRef.current;

  // Unpack all active UI configuration properties from `activeConfig` so the rendered sheet stays consistent during transitions.
  const activeTitle = activeConfig.title;
  const activeTitleAlign = activeConfig.titleAlign;
  const activeCompactText = activeConfig.compactText ?? false;
  const activePresentation = activeConfig.presentation ?? 'default';

  // True when using an MT5 presentation where the backdrop scrim is rendered as a separate sibling layer so the sheet card stays 100% opaque.
  const activeUsesTransparentMt5Host =
    activePresentation === 'mt5Plain' || activePresentation === 'mt5TimeframeGrid';
  const activeShowActionIcons = activeConfig.showActionIcons ?? false;
  const activeDeferOffscreenActions = activeConfig.deferOffscreenActions ?? false;
  const activeMaximumVisibleActionRows = activeConfig.maximumVisibleActionRows;
  const activeActions = activeConfig.actions;
  const activeSearchable = activeConfig.searchable ?? false;
  const activeSearchPlaceholder = activeConfig.searchPlaceholder;
  const activeDetent = activeConfig.detent ?? 'adaptive';
  const activeMinimumTopInset = activeConfig.minimumTopInset;
  const activeInstantOpen = activeConfig.instantOpen ?? true;
  const activeEntryMotion: ActionSheetEntryMotion = activeConfig.entryMotion ?? (
    activeInstantOpen ? 'instant' : 'standard'
  );

  // Read from the retained active config—not incoming props—so content and
  // motion cannot disagree while one sheet hands the host to another.
  const activeMt5SlideMotionProfile = activeConfig.mt5SlideMotionProfile ?? 'default';
  const activeImmediateHostHideOnClose = activeConfig.immediateHostHideOnClose ?? false;
  const activeVisualKey = activeConfig.visualKey;
  const activeRunActionAfterClose = activeConfig.runActionAfterClose ?? false;
  const activeAndroidKeyboardAvoidance = activeConfig.androidKeyboardAvoidance ?? 'event';
  const activeKeepFullHeightOnKeyboard = activeConfig.keepFullHeightOnKeyboard ?? false;
  const activeCustomContent = activeConfig.customContent;
  const activeKeepCustomSheet = activeConfig.keepCustomSheet ?? false;

  // Delegate simple non-searchable option menus on iOS directly to built-in UIKit ActionSheetIOS
  // (native iOS vibrancy / Liquid Glass with zero custom sheet animation or backdrop overhead).
  const activeIsMt5Plain = activePresentation === 'mt5Plain';
  const canUseNativeIosActionSheet =
    Platform.OS === 'ios' &&
    !activeSearchable &&
    !activeCustomContent &&
    !activeKeepCustomSheet &&
    !activeVisualKey &&
    activePresentation !== 'mt5TimeframeGrid' &&
    activeActions.length > 0 &&
    activeActions.length <= 10 &&
    activeActions.every((action) => {
      const rendersCustomIcon = Boolean(action.icon) && (!activeIsMt5Plain || activeShowActionIcons);
      return !rendersCustomIcon && !action.subtitle && typeof action.checked !== 'boolean';
    });
  const useNativeIosActionSheet = visible && canUseNativeIosActionSheet;
  const nativeIosPresentedKeyRef = useRef<string | null>(null);
  const nativeIosPresentationIdRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Filled from the final capped sheet geometry below. Keeping this in a ref
  // lets retained press-time reveals read the already-resolved hidden layout
  // without estimating from every action in a virtualized list.
  const mt5EntryTranslateYRef = useRef(160);

  // Holds a deferred `action.onPress` callback when `runActionAfterClose={true}` waits for the sheet to close first.
  const pendingActionRef = useRef<(() => void) | null>(null);

  // Holds the cancel function for any scheduled post-dismiss or visual-handoff frame timer.
  const pendingActionCancelRef = useRef<(() => void) | null>(null);

  // Tracks whether `overlayLayerRef` has fired `onLayout` at least once during the current open cycle.
  const hasMeasuredOverlayRef = useRef(false);

  // Tracks the active finger press start point and whether movement/scrolling cancelled the row tap.
  const actionPressGestureRef = useRef<ActionSheetPressGesture>({
    start: null,
    cancelled: false,
  });

  // Ref to the virtualized `FlatList` so we can reset scroll offset to `0` on search or close.
  const actionListRef = useRef<FlatList<ActionSheetAction>>(null);

  // Ref to the search `TextInput` so we can programmatically blur it when hiding a retained sheet.
  const searchInputRef = useRef<TextInput>(null);

  // Updates the search query and immediately scrolls a deferred virtualized list back to the top match.
  const handleSearchQueryChange = useCallback((nextQuery: string) => {
    if (activeDeferOffscreenActions) {
      // A filtered virtualized list must begin at its first match. Reset before
      // committing the new data so a search after scrolling cannot show blanks.
      actionListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }

    setQuery(nextQuery);
  }, [activeDeferOffscreenActions]);

  useLayoutEffect(() => {
    // Reset again after the new data commits; native scroll and data updates
    // can otherwise arrive in the opposite order while typing quickly.
    if (visible && activeSearchable && activeDeferOffscreenActions) {
      actionListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [query, visible, activeSearchable, activeDeferOffscreenActions]);

  // Ref to the inner `Animated.View` overlay container.
  const overlayLayerRef = useRef<View>(null);

  // Ref to the outermost full-screen visibility barrier `View`.
  const visibilityBarrierRef = useRef<View>(null);

  // Ref to the animated sheet body container `View`.
  const sheetBodyRef = useRef<View>(null);

  // Stores the last measured pixel height of the sheet body from `handleSheetBodyLayout`.
  const measuredSheetBodyHeightRef = useRef(0);

  // True when the native host was hidden imperatively via `setNativeProps({ style: { opacity: 0 } })`.
  const hostHiddenImperativelyRef = useRef(false);

  // Tracks which retained gesture `{ revision, visualKey }` currently owns the visible native sheet before React catches up.
  const retainedVisualOwnerRef = useRef<{ revision: number; visualKey: string } | null>(null);

  // Records the `visualKey` that React just adopted from the retained controller so the passive effect doesn't restart its animation.
  const retainedAdoptionVisualKeyRef = useRef<string | null>(null);

  // Prevents the entry animation from running more than once per open transition.
  const entryAnimationStartedForOpenRef = useRef(false);

  // Marks that an MT5 sheet was already hidden synchronously by `hideMt5ActionSheetNow`.
  const mt5DismissCompletedRef = useRef(false);

  // Sync dismissal state BEFORE the main visibility layout effect whenever an active
  // native iOS `ActionSheetIOS` is dismissed externally (`visible` flips false without
  // invoking the native button callback), preventing any phantom custom exit animation.
  useLayoutEffect(() => {
    if (!useNativeIosActionSheet && nativeIosPresentedKeyRef.current !== null) {
      if (typeof Platform !== 'undefined' && Platform.OS === 'ios') {
        (ActionSheetIOS as { dismissActionSheet?: () => void }).dismissActionSheet?.();
      }
      nativeIosPresentationIdRef.current += 1;
      nativeIosPresentedKeyRef.current = null;
      if (!visible) {
        mt5DismissCompletedRef.current = true;
      }
    }
  }, [useNativeIosActionSheet, visible]);

  // Cancel function for the first visual frame of a two-frame parked MT5 config-swap reveal.
  const mt5ConfigSwapRevealCancelRef = useRef<(() => void) | null>(null);

  // Cancel function for the second visual frame (entry animation start) of a parked MT5 config-swap reveal.
  const mt5ConfigSwapAnimationCancelRef = useRef<(() => void) | null>(null);

  // True while a parked MT5 config swap is waiting for its two-frame visual release.
  const mt5ConfigSwapAnimationPendingRef = useRef(false);

  // True while the MT5 parent overlay is held at `opacity: 0` during a config swap so replacement rows cannot flash.
  const mt5ConfigSwapHostParkedRef = useRef(false);

  // Mirrors the latest `visible` prop in a ref so asynchronous frame callbacks can check live visibility.
  const reactVisibleRef = useRef(visible);

  // Mirrors the latest `activeVisualKey` in a ref for synchronous checks inside controller callbacks.
  const activeVisualKeyRef = useRef(activeVisualKey);

  // Bounded failsafe timer ensuring a standard (non-MT5) exit animation always
  // clears `closeAnimationRunningRef` and native `pointerEvents` even if iOS drops
  // or cancels the UIKit completion callback.
  const standardExitFailsafeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Monotonic exit generation invalidating late/synchronous `finalizeStandardExit`
  // callbacks whenever a sheet reopens, swaps config, or runs a retained reveal.
  const standardExitGenerationRef = useRef(0);

  // Bounded failsafe watchdog ensuring an imperatively revealed retained host
  // that React never adopts cannot remain invisibly blocking touches.
  const retainedAdoptionWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearStandardExitFailsafeTimer = useCallback(() => {
    if (standardExitFailsafeTimerRef.current !== null) {
      clearTimeout(standardExitFailsafeTimerRef.current);
      standardExitFailsafeTimerRef.current = null;
    }
  }, []);

  const clearRetainedAdoptionWatchdog = useCallback(() => {
    if (retainedAdoptionWatchdogRef.current !== null) {
      clearTimeout(retainedAdoptionWatchdogRef.current);
      retainedAdoptionWatchdogRef.current = null;
    }
  }, []);

  // True when `retainedActionSheetVisualController` has already started the MT5 slide animation for the current `activeVisualKey`.
  const retainedMt5RevealInFlight =
    activeEntryMotion === 'mt5Slide' &&
    retainedVisualOwnerRef.current?.visualKey === activeVisualKey;

  // Returns the starting downward pixel offset (`translateY`) for an MT5 slide-up animation.
  const resolveMt5EntryTranslateY = useCallback(
    () => resolveActionSheetMt5EntryTranslateY({
      estimatedTranslateY: mt5EntryTranslateYRef.current,
      measuredSheetBodyHeight: measuredSheetBodyHeightRef.current,
    }),
    [],
  );

  // Synchronously toggles the outermost native visibility barrier View's opacity, accessibility visibility, and touch hit-testing.
  // Omit iOS-only `accessibilityElementsHidden` on Android (`RTX5-MOBILE-2P` / `3X`).
  const setVisibilityBarrierNow = useCallback((nextVisible: boolean) => {
    try {
      visibilityBarrierRef.current?.setNativeProps({
        style: { opacity: nextVisible ? 1 : 0 },
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !nextVisible } : null),
        importantForAccessibility: nextVisible ? 'auto' : 'no-hide-descendants',
        pointerEvents: nextVisible ? 'box-none' : 'none',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, []);

  const parkRetainedHostForConfigSwap = useCallback((expectedVisualKey: string) => {
    if (!expectedVisualKey || activeVisualKeyRef.current !== expectedVisualKey) {
      return false;
    }

    if (pendingActionCancelRef.current) {
      pendingActionCancelRef.current();
      pendingActionCancelRef.current = null;
    }

    pendingActionRef.current = null;
    closeAnimationRunningRef.current = false;
    mt5DismissCompletedRef.current = false;
    retainedVisualOwnerRef.current = null;
    retainedAdoptionVisualKeyRef.current = null;
    entryAnimationStartedForOpenRef.current = false;
    mt5ConfigSwapAnimationPendingRef.current = true;
    if (mt5ConfigSwapRevealCancelRef.current !== null) {
      mt5ConfigSwapRevealCancelRef.current();
      mt5ConfigSwapRevealCancelRef.current = null;
    }

    if (mt5ConfigSwapAnimationCancelRef.current !== null) {
      mt5ConfigSwapAnimationCancelRef.current();
      mt5ConfigSwapAnimationCancelRef.current = null;
    }

    // Unlike shared animated props, this React-owned opacity participates in
    // the same native commit as the replacement subtree, guaranteeing that the
    // new rows cannot borrow the outgoing sheet's final compositor snapshot.
    standardExitGenerationRef.current += 1;
    mt5ConfigSwapHostParkedRef.current = true;
    refreshMt5ConfigSwapGuard((revision) => revision + 1);

    const entryTranslateY = resolveMt5EntryTranslateY();
    overlayOpacity.stopAnimation();
    sheetTranslateY.stopAnimation();
    overlayOpacity.setValue(0);
    sheetTranslateY.setValue(entryTranslateY);

    // Park the native child before Zustand publishes the incoming config. A
    // layout effect is already too late on Android: the replacement rows can
    // otherwise borrow the previous sheet's completed translate for one frame.
    writeMt5ActionSheetValuesOnUI(
      mt5HostOpacity,
      mt5OverlayOpacity,
      mt5SheetTranslateY,
      0,
      entryTranslateY,
    );

    overlayLayerRef.current?.setNativeProps({
      style: { opacity: 0 },
      ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
      importantForAccessibility: 'no-hide-descendants',
      pointerEvents: 'none',
    });

    setVisibilityBarrierNow(false);
    sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
    hostHiddenImperativelyRef.current = true;

    return true;
  }, [
    mt5HostOpacity,
    mt5OverlayOpacity,
    mt5SheetTranslateY,
    overlayOpacity,
    resolveMt5EntryTranslateY,
    setVisibilityBarrierNow,
    sheetTranslateY,
  ]);

  useLayoutEffect(
    () => registerRetainedActionSheetHostParker(parkRetainedHostForConfigSwap),
    [parkRetainedHostForConfigSwap],
  );

  useLayoutEffect(() => {
    if (useNativeIosActionSheet) {
      prevVisibleRef.current = visible;
      prevOpenRevisionRef.current = openRevision;
      return;
    }

    const shouldRestoreHiddenOpen = visible && hostHiddenImperativelyRef.current;
    const isFastIosMt5Open =
      typeof Platform !== 'undefined' &&
      Platform.OS === 'ios' &&
      activeEntryMotion === 'mt5Slide' &&
      activeMt5SlideMotionProfile === 'fast';
    const shouldPrepareParkedMt5Open =
      shouldRestoreHiddenOpen && activeEntryMotion === 'mt5Slide' && !isFastIosMt5Open;
    const shouldReleaseParkedMt5Open =
      visible &&
      activeEntryMotion === 'mt5Slide' &&
      mt5ConfigSwapAnimationPendingRef.current &&
      !mt5ConfigSwapHostParkedRef.current &&
      mt5ConfigSwapAnimationCancelRef.current === null;
    const shouldClearStaleMt5Park =
      visible &&
      activeEntryMotion !== 'mt5Slide' &&
      (mt5ConfigSwapHostParkedRef.current || mt5ConfigSwapAnimationPendingRef.current);

    if (
      !visibilityChanged &&
      !shouldRestoreHiddenOpen &&
      !shouldReleaseParkedMt5Open &&
      !shouldClearStaleMt5Park
    ) {
      return;
    }

    const interruptedStandardClose = visible && closeAnimationRunningRef.current;
    const mt5DismissAlreadyCompleted = !visible && mt5DismissCompletedRef.current;
    mt5DismissCompletedRef.current = false;
    closeAnimationRunningRef.current = !visible && !mt5DismissAlreadyCompleted;
    if (visible) {
      standardExitGenerationRef.current += 1;
      clearStandardExitFailsafeTimer();
      clearRetainedAdoptionWatchdog();
      if (activeEntryMotion !== 'mt5Slide') {
        // An incoming non-MT5 sheet (instant/standard) never runs the MT5 two-frame
        // reveal callback. Unconditionally clear any leftover MT5 swap park state and
        // cancel swap timers so `visibilityBarrierRef` cannot stay stuck at `opacity: 0`.
        if (mt5ConfigSwapRevealCancelRef.current !== null) {
          mt5ConfigSwapRevealCancelRef.current();
          mt5ConfigSwapRevealCancelRef.current = null;
        }
        if (mt5ConfigSwapAnimationCancelRef.current !== null) {
          mt5ConfigSwapAnimationCancelRef.current();
          mt5ConfigSwapAnimationCancelRef.current = null;
        }
        mt5ConfigSwapAnimationPendingRef.current = false;
        if (mt5ConfigSwapHostParkedRef.current) {
          mt5ConfigSwapHostParkedRef.current = false;
          refreshMt5ConfigSwapGuard((revision) => revision + 1);
        }
      } else if ((visibilityChanged || shouldRestoreHiddenOpen) && !retainedMt5RevealInFlight) {
        // Cancel any superseded reveal/animation frame handles from an earlier
        // open so a fresh open or rapid close+reopen can never inherit stale
        // callbacks or be blocked from scheduling its own entry reveal.
        if (mt5ConfigSwapRevealCancelRef.current !== null) {
          mt5ConfigSwapRevealCancelRef.current();
          mt5ConfigSwapRevealCancelRef.current = null;
        }
        if (mt5ConfigSwapAnimationCancelRef.current !== null) {
          mt5ConfigSwapAnimationCancelRef.current();
          mt5ConfigSwapAnimationCancelRef.current = null;
        }
      }
      if (shouldPrepareParkedMt5Open) {
        // A preceding close hid the whole native host. Keep that parent parked
        // while the child receives its hidden entry pose, then reuse the
        // guarded two-frame release below. Restoring the parent immediately can
        // replay Android's cached outgoing sheet before Reanimated catches up.
        mt5ConfigSwapHostParkedRef.current = true;
        mt5ConfigSwapAnimationPendingRef.current = true;
      } else if (isFastIosMt5Open && !retainedMt5RevealInFlight) {
        // On iOS fast-profile MT5 sheets, the outgoing close already parked
        // Reanimated shared values on the UI thread (`mt5HostOpacity = 0`), so
        // release immediately on Frame 0 with zero two-frame Android park lag.
        mt5ConfigSwapHostParkedRef.current = false;
        mt5ConfigSwapAnimationPendingRef.current = false;
      }

      // A visible effect can rerun while the same sheet is open when its
      // measured height or retained config settles. Only the visibility edge
      // may arm a new entry animation; otherwise Drawing Tools visibly rises,
      // drops, and rises a second time.
      entryAnimationStartedForOpenRef.current = false;
      openedAtRef.current = Date.now();
      if (!retainedMt5RevealInFlight) {
        // Seed the hidden entry pose before restoring the imperatively hidden
        // host. Restoring first can expose the previous open's final translate
        // for one Android frame, making the sheet flash open, drop, then rise.
        if (activeEntryMotion === 'mt5Slide') {
          if (mt5Reanimated) {
            writeMt5ActionSheetValuesOnUI(
              mt5HostOpacity,
              mt5OverlayOpacity,
              mt5SheetTranslateY,
              0,
              resolveMt5EntryTranslateY(),
            );
          } else {
            overlayOpacity.stopAnimation();
            sheetTranslateY.stopAnimation();
            overlayOpacity.setValue(0);
            sheetTranslateY.setValue(resolveMt5EntryTranslateY());
          }
        } else {
          overlayOpacity.stopAnimation();
          sheetTranslateY.stopAnimation();
          if (activeEntryMotion === 'instant' && Platform.OS !== 'ios') {
            overlayOpacity.setValue(ACTION_SHEET_INSTANT_OPEN_OPACITY);
            sheetTranslateY.setValue(ACTION_SHEET_INSTANT_OPEN_TRANSLATE_Y);
          } else {
            overlayOpacity.setValue(0);
            sheetTranslateY.setValue(
              Platform.OS === 'ios' ? 140 : ACTION_SHEET_OPEN_TRANSLATE_Y,
            );
          }
        }
      }

      if (hostHiddenImperativelyRef.current) {
        // A preceding MT5-slide close hides the entire retained host with an
        // imperative opacity mutation. The next sheet may be a default/search
        // picker rather than another MT5 presentation, so restore the shared
        // host on every visible edge, independent of the incoming style.
        // On iOS (RN 0.88 Fabric), omitting `style: { opacity: 1 }` leaves the
        // earlier `{ opacity: 0 }` cached in `nativeProps_DEPRECATED` and snaps
        // open sheets invisible on the next child render while blocking touches.
        const isIosPlatform = typeof Platform !== 'undefined' && Platform.OS === 'ios';
        const isParkedMt5Reveal = activeEntryMotion === 'mt5Slide' && mt5ConfigSwapHostParkedRef.current;
        overlayLayerRef.current?.setNativeProps({
          ...(isIosPlatform
            ? { style: { opacity: 1 } }
            : (activeEntryMotion === 'mt5Slide' ? {} : { style: { opacity: 1 } })),
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
          importantForAccessibility: 'auto',
          pointerEvents: 'auto',
        });

        setVisibilityBarrierNow(!isParkedMt5Reveal);
        sheetBodyRef.current?.setNativeProps({ pointerEvents: isParkedMt5Reveal ? 'none' : 'auto' });
        if (isParkedMt5Reveal) {
          overlayLayerRef.current?.setNativeProps({ pointerEvents: 'none' });
        }
        hostHiddenImperativelyRef.current = false;
      } else if (interruptedStandardClose) {
        // A standard close released native touch interception without imperatively
        // hiding the host; restore pointerEvents/accessibility on immediate reopen.
        const isParkedMt5Reveal = activeEntryMotion === 'mt5Slide' && mt5ConfigSwapHostParkedRef.current;
        overlayLayerRef.current?.setNativeProps({
          style: { opacity: 1 },
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
          importantForAccessibility: 'auto',
          pointerEvents: isParkedMt5Reveal ? 'none' : 'auto',
        });
        setVisibilityBarrierNow(!isParkedMt5Reveal);
        sheetBodyRef.current?.setNativeProps({ pointerEvents: isParkedMt5Reveal ? 'none' : 'auto' });
      }

      if (
        activeEntryMotion === 'mt5Slide' &&
        mt5ConfigSwapHostParkedRef.current
      ) {
        // Commit one fully hidden frame with the replacement rows. Releasing
        // this guard in the same layout turn lets Android replay the outgoing
        // sheet's cached final subtree before Reanimated props are attached.
        if (retainedMt5RevealInFlight) {
          // The retained controller already started the exact mounted sheet.
          // Guard release must not arm a second fallback entry animation.
          mt5ConfigSwapAnimationPendingRef.current = false;
        }

        if (mt5ConfigSwapRevealCancelRef.current === null) {
          mt5ConfigSwapRevealCancelRef.current = scheduleAfterVisualFrame(() => {
            mt5ConfigSwapRevealCancelRef.current = null;
            if (reactVisibleRef.current) {
              mt5ConfigSwapHostParkedRef.current = false;

              // Remove the imperative native hide directly. Waiting for the
              // React opacity diff can take most of the 210 ms animation on a
              // busy Android frame, making a smooth slide look like a pop.
              overlayLayerRef.current?.setNativeProps({ style: { opacity: 1 } });
              overlayLayerRef.current?.setNativeProps({ pointerEvents: 'auto' });
              sheetBodyRef.current?.setNativeProps({ pointerEvents: 'auto' });
              setVisibilityBarrierNow(true);
              refreshMt5ConfigSwapGuard((revision) => revision + 1);
              if (
                !retainedMt5RevealInFlight
                && mt5ConfigSwapAnimationPendingRef.current
                && mt5ConfigSwapAnimationCancelRef.current === null
              ) {
                // Let the now-visible parent reach the compositor before the
                // child host reveals at its parked entry position.
                mt5ConfigSwapAnimationCancelRef.current = scheduleAfterVisualFrame(() => {
                  mt5ConfigSwapAnimationCancelRef.current = null;
                  if (
                    reactVisibleRef.current
                    && mt5ConfigSwapAnimationPendingRef.current
                  ) {
                    startActionSheetEntryAnimation({
                      mode: activeEntryMotion,
                      mt5SlideMotionProfile: activeMt5SlideMotionProfile,
                      overlayOpacity,
                      sheetTranslateY,
                      mt5TranslateY: resolveMt5EntryTranslateY(),
                      mt5HostOpacity,
                      mt5OverlayOpacity,
                      mt5SheetTranslateY,
                    });

                    mt5ConfigSwapAnimationPendingRef.current = false;
                    entryAnimationStartedForOpenRef.current = true;
                  }
                });
              }
            }
          });
        }
      }

      if (activeEntryMotion === 'mt5Slide' && !retainedMt5RevealInFlight) {
        if (
          !mt5ConfigSwapHostParkedRef.current
          && mt5ConfigSwapAnimationCancelRef.current === null
        ) {
          // The target rows and capped geometry have already committed while
          // hidden. Start in layout so a coalesced reopen cannot remain parked
          // waiting for a passive effect whose dependencies did not change.
          startActionSheetEntryAnimation({
            mode: activeEntryMotion,
            mt5SlideMotionProfile: activeMt5SlideMotionProfile,
            overlayOpacity,
            sheetTranslateY,
            mt5TranslateY: resolveMt5EntryTranslateY(),
            mt5HostOpacity,
            mt5OverlayOpacity,
            mt5SheetTranslateY,
          });

          mt5ConfigSwapAnimationPendingRef.current = false;
          entryAnimationStartedForOpenRef.current = true;
        }
      }
    } else if (activeEntryMotion === 'mt5Slide' || activeImmediateHostHideOnClose) {
      if (mt5ConfigSwapRevealCancelRef.current !== null) {
        mt5ConfigSwapRevealCancelRef.current();
        mt5ConfigSwapRevealCancelRef.current = null;
      }

      if (mt5ConfigSwapAnimationCancelRef.current !== null) {
        mt5ConfigSwapAnimationCancelRef.current();
        mt5ConfigSwapAnimationCancelRef.current = null;
      }

      mt5ConfigSwapAnimationPendingRef.current = false;
      if (mt5ConfigSwapHostParkedRef.current) {
        mt5ConfigSwapHostParkedRef.current = false;
        refreshMt5ConfigSwapGuard((revision) => revision + 1);
      }

      entryAnimationStartedForOpenRef.current = false;

      // Store-driven closes can bypass dismissActionSheet. Hide in the layout
      // phase so no stale retained snapshot or passive effect can paint a
      // one-frame full-sheet ghost after the sheet already disappeared.
      overlayLayerRef.current?.setNativeProps({
        style: { opacity: 0 },
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        pointerEvents: 'none',
      });

      setVisibilityBarrierNow(false);
      hostHiddenImperativelyRef.current = true;
      sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
      overlayOpacity.stopAnimation();
      sheetTranslateY.stopAnimation();
      overlayOpacity.setValue(0);
      sheetTranslateY.setValue(resolveMt5EntryTranslateY());
      writeMt5ActionSheetValuesOnUI(
        mt5HostOpacity,
        mt5OverlayOpacity,
        mt5SheetTranslateY,
        0,
        resolveMt5EntryTranslateY(),
      );

      closeAnimationRunningRef.current = false;

      // Adopt the newest hidden preload immediately. Without this commit the
      // retained host can keep the outgoing Drawing/More visual key, forcing
      // the next symbol press through the slower React fallback.
      refreshHiddenConfig((revision) => revision + 1);
    } else {
      // Standard (non-MT5) close: clear any stale MT5 config-swap park flags/timers,
      // blur any open search input so the keyboard never stays stranded, and release
      // native touch interception immediately so underlying screens stay interactive.
      searchInputRef.current?.blur();
      Keyboard.dismiss();
      if (mt5ConfigSwapRevealCancelRef.current !== null) {
        mt5ConfigSwapRevealCancelRef.current();
        mt5ConfigSwapRevealCancelRef.current = null;
      }

      if (mt5ConfigSwapAnimationCancelRef.current !== null) {
        mt5ConfigSwapAnimationCancelRef.current();
        mt5ConfigSwapAnimationCancelRef.current = null;
      }

      mt5ConfigSwapAnimationPendingRef.current = false;
      if (mt5ConfigSwapHostParkedRef.current) {
        mt5ConfigSwapHostParkedRef.current = false;
        refreshMt5ConfigSwapGuard((revision) => revision + 1);
      }

      overlayLayerRef.current?.setNativeProps({
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        pointerEvents: 'none',
      });
      sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
    }

    prevVisibleRef.current = visible;
    prevOpenRevisionRef.current = openRevision;
  }, [
    activeEntryMotion,
    activeMt5SlideMotionProfile,
    activeImmediateHostHideOnClose,
    activeVisualKey,
    clearRetainedAdoptionWatchdog,
    clearStandardExitFailsafeTimer,
    overlayOpacity,
    refreshHiddenConfig,
    resolveMt5EntryTranslateY,
    retainedMt5RevealInFlight,
    setVisibilityBarrierNow,
    sheetTranslateY,
    mt5HostOpacity,
    mt5OverlayOpacity,
    mt5SheetTranslateY,
    openRevision,
    useNativeIosActionSheet,
    visibilityChanged,
    visible,
  ]);

  const applyRetainedVisualSnapshot = useCallback((
    retainedSnapshot: RetainedActionSheetVisualSnapshot,
  ) => {
    const wantsVisible = retainedSnapshot.mode !== 'hidden';
    if (wantsVisible && retainedSnapshot.visualKey !== activeVisualKeyRef.current) {
      return false;
    }

    if (wantsVisible && reactVisibleRef.current) {
      // React already owns this sheet. A duplicate same-key retained commit
      // must not imperatively disable pointer events with no subsequent render
      // available to restore them.
      return false;
    }

    if (
      retainedSnapshot.mode === 'committed' &&
      retainedVisualOwnerRef.current?.revision === retainedSnapshot.revision &&
      retainedVisualOwnerRef.current.visualKey === retainedSnapshot.visualKey
    ) {
      // A pending hidden passive effect may synchronize the same committed
      // snapshot again. Keep the already-running native animation untouched.
      return true;
    }

    if (retainedSnapshot.mode === 'preview') {
      // Press-in only proves that the exact hidden content is committed. It
      // remains invisible so starting a scroll or long-press never flashes a
      // tap menu over the watchlist.
      const interruptedClose = closeAnimationRunningRef.current;
      closeAnimationRunningRef.current = false;
      overlayOpacity.stopAnimation();
      sheetTranslateY.stopAnimation();
      overlayOpacity.setValue(0);
      sheetTranslateY.setValue(
        activeEntryMotion === 'mt5Slide' ? resolveMt5EntryTranslateY() : 80,
      );

      if (activeEntryMotion === 'mt5Slide') {
        writeMt5ActionSheetValuesOnUI(
          mt5HostOpacity,
          mt5OverlayOpacity,
          mt5SheetTranslateY,
          0,
          resolveMt5EntryTranslateY(),
        );
      }

      overlayLayerRef.current?.setNativeProps({
        style: { opacity: 0 },
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        pointerEvents: 'none',
      });

      setVisibilityBarrierNow(false);
      sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
      if (interruptedClose) {
        // The preview itself has already made the outgoing sheet fully hidden.
        // Let React adopt the latest preload now; a cancelled gesture must not
        // leave the old cached config held behind an interrupted close.
        refreshHiddenConfig((revision) => revision + 1);
      }

      return true;
    }

    if (!wantsVisible && retainedVisualOwnerRef.current === null) {
      // A hidden controller snapshot must not override a normal ActionSheet
      // whose visibility and pointer events are owned entirely by React.
      return false;
    }

    if (wantsVisible && retainedSnapshot.visualKey) {
      retainedVisualOwnerRef.current = {
        revision: retainedSnapshot.revision,
        visualKey: retainedSnapshot.visualKey,
      };
    } else {
      retainedVisualOwnerRef.current = null;
    }

    if (wantsVisible && activeEntryMotion === 'mt5Slide') {
      // A retained press can win while an ordinary/config-swap reveal is still
      // queued. It now owns the reveal, so remove every older parent-release
      // callback before seeding and exposing this exact mounted child.
      if (mt5ConfigSwapRevealCancelRef.current !== null) {
        mt5ConfigSwapRevealCancelRef.current();
        mt5ConfigSwapRevealCancelRef.current = null;
      }

      if (mt5ConfigSwapAnimationCancelRef.current !== null) {
        mt5ConfigSwapAnimationCancelRef.current();
        mt5ConfigSwapAnimationCancelRef.current = null;
      }

      mt5ConfigSwapAnimationPendingRef.current = false;
      if (mt5ConfigSwapHostParkedRef.current) {
        mt5ConfigSwapHostParkedRef.current = false;
        refreshMt5ConfigSwapGuard((revision) => revision + 1);
      }
    }

    // The committed sheet owns input immediately. React adopts the same state
    // in this tap turn, while the 60 ms backdrop guard protects the originating
    // release from being mistaken for a dismissal.
    const interactive = retainedSnapshot.mode === 'committed';
    if (wantsVisible) {
      standardExitGenerationRef.current += 1;
    }
    if (wantsVisible && activeEntryMotion === 'mt5Slide') {
      // Park the retained sheet before the parent host is exposed. The host
      // guard stays transparent until the entry worklet starts below.
      writeMt5ActionSheetValuesOnUI(
        mt5HostOpacity,
        mt5OverlayOpacity,
        mt5SheetTranslateY,
        0,
        resolveMt5EntryTranslateY(),
      );
    } else if (wantsVisible) {
      // This runs synchronously in the accepted press turn. The content is
      // already mounted, so only UI-thread opacity/translation work starts
      // here; the heavier React adoption happens after the first pixels paint.
      startActionSheetEntryAnimation({
        mode: activeEntryMotion,
        mt5SlideMotionProfile: activeMt5SlideMotionProfile,
        overlayOpacity,
        sheetTranslateY,
        mt5TranslateY: resolveMt5EntryTranslateY(),
        mt5HostOpacity,
        mt5OverlayOpacity,
        mt5SheetTranslateY,
      });
    } else {
      overlayOpacity.stopAnimation();
      sheetTranslateY.stopAnimation();
      overlayOpacity.setValue(0);
      sheetTranslateY.setValue(
        activeEntryMotion === 'mt5Slide' ? resolveMt5EntryTranslateY() : 80,
      );

      if (activeEntryMotion === 'mt5Slide') {
        writeMt5ActionSheetValuesOnUI(
          mt5HostOpacity,
          mt5OverlayOpacity,
          mt5SheetTranslateY,
          0,
          resolveMt5EntryTranslateY(),
        );
      }
    }

    if (retainedSnapshot.mode === 'committed') {
      openedAtRef.current = Date.now();
    }

    overlayLayerRef.current?.setNativeProps({
      style: { opacity: interactive ? 1 : 0 },
      ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !interactive } : null),
      importantForAccessibility: interactive ? 'auto' : 'no-hide-descendants',
      pointerEvents: interactive ? 'auto' : 'none',
    });

    setVisibilityBarrierNow(interactive);
    sheetBodyRef.current?.setNativeProps({
      pointerEvents: interactive ? 'auto' : 'none',
    });

    // Every retained reveal owns the native parent, including instant Drawing
    // Tools. Leaving a previous close flag set lets the next React render hide
    // the accepted menu again before its visibility is adopted.
    hostHiddenImperativelyRef.current = !interactive;
    clearStandardExitFailsafeTimer();
    clearRetainedAdoptionWatchdog();
    if (interactive && retainedSnapshot.mode === 'committed' && !reactVisibleRef.current) {
      // Failsafe: if an imperative retained reveal is never adopted by React
      // (e.g. navigation or interrupted gesture dropped the store update), auto-hide
      // the full-screen overlay so it cannot permanently block iOS touches/scrolling.
      const revealedRevision = retainedSnapshot.revision;
      retainedAdoptionWatchdogRef.current = setTimeout(() => {
        retainedAdoptionWatchdogRef.current = null;
        if (
          !reactVisibleRef.current
          && retainedVisualOwnerRef.current?.revision === revealedRevision
        ) {
          retainedVisualOwnerRef.current = null;
          cancelRetainedActionSheetPreview();
          overlayOpacity.stopAnimation();
          sheetTranslateY.stopAnimation();
          overlayOpacity.setValue(0);
          sheetTranslateY.setValue(resolveMt5EntryTranslateY());
          writeMt5ActionSheetValuesOnUI(
            mt5HostOpacity,
            mt5OverlayOpacity,
            mt5SheetTranslateY,
            0,
            resolveMt5EntryTranslateY(),
          );
          overlayLayerRef.current?.setNativeProps({
            style: { opacity: 0 },
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
            importantForAccessibility: 'no-hide-descendants',
            pointerEvents: 'none',
          });
          setVisibilityBarrierNow(false);
          sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
          hostHiddenImperativelyRef.current = true;
        }
      }, 1200);
    }
    if (wantsVisible && activeEntryMotion === 'mt5Slide') {
      // The parent is now ready while the child is still guarded. Release the
      // guard and start both animations atomically on the UI runtime.
      startActionSheetEntryAnimation({
        mode: activeEntryMotion,
        mt5SlideMotionProfile: activeMt5SlideMotionProfile,
        overlayOpacity,
        sheetTranslateY,
        mt5TranslateY: resolveMt5EntryTranslateY(),
        mt5HostOpacity,
        mt5OverlayOpacity,
        mt5SheetTranslateY,
      });
    }

    return true;
  }, [
    activeEntryMotion,
    activeMt5SlideMotionProfile,
    clearRetainedAdoptionWatchdog,
    clearStandardExitFailsafeTimer,
    mt5HostOpacity,
    mt5OverlayOpacity,
    mt5SheetTranslateY,
    overlayOpacity,
    refreshHiddenConfig,
    refreshMt5ConfigSwapGuard,
    resolveMt5EntryTranslateY,
    setVisibilityBarrierNow,
    sheetTranslateY,
  ]);

  useLayoutEffect(
    () => registerRetainedActionSheetVisualApplier(applyRetainedVisualSnapshot),
    [applyRetainedVisualSnapshot],
  );

  useLayoutEffect(() => {
    reactVisibleRef.current = visible;
    activeVisualKeyRef.current = activeVisualKey;
    if (visible && activeVisualKey) {
      clearRetainedAdoptionWatchdog();
      if (acknowledgeRetainedActionSheetVisible(activeVisualKey)) {
        // React now owns the visible state; a later unrelated controller hide
        // must not make this already-open sheet non-interactive.
        overlayLayerRef.current?.setNativeProps({
          style: { opacity: 1 },
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
          importantForAccessibility: 'auto',
          pointerEvents: 'auto',
        });

        setVisibilityBarrierNow(true);
        sheetBodyRef.current?.setNativeProps({ pointerEvents: 'auto' });
        if (activeEntryMotion === 'mt5Slide') {
          retainedAdoptionVisualKeyRef.current = activeVisualKey;
        }

        retainedVisualOwnerRef.current = null;
      } else {
        const retainedSnapshot = getRetainedActionSheetVisualSnapshot();
        if (
          retainedSnapshot.mode !== 'hidden' &&
          retainedSnapshot.visualKey !== activeVisualKey
        ) {
          cancelRetainedActionSheetPreview();
        }
        retainedVisualOwnerRef.current = null;
      }

      return;
    }

    if (visible) {
      // Opening a non-retained sheet while a stale retained `'committed'`/`'preview'`
      // snapshot lingers in the controller would otherwise reopen a ghost sheet on close.
      clearRetainedAdoptionWatchdog();
      cancelRetainedActionSheetPreview();
      retainedVisualOwnerRef.current = null;
      return;
    }

    if (!visible) {
      syncRetainedActionSheetVisual();
    }
  }, [activeEntryMotion, activeVisualKey, clearRetainedAdoptionWatchdog, setVisibilityBarrierNow, visible]);

  useLayoutEffect(() => {
    if (!visible) {
      if (activeDeferOffscreenActions) {
        // The host is already hidden. Reset the retained list offscreen so its
        // next open starts at row one without remounting cells.
        actionListRef.current?.scrollToOffset({ offset: 0, animated: false });
      }

      if (activeSearchable && query.length > 0) {
        // A retained searchable sheet must never reveal its previous filter
        // before React adopts the next visible state.
        setQuery('');
      }
    }
  }, [activeDeferOffscreenActions, activeSearchable, activeVisualKey, query, visible]);

  // Filter the visible action rows whenever `searchable={true}` and the user has typed a search query.
  const filteredActions = useMemo(
    () => (activeSearchable ? filterActionSheetActions(activeActions, query, t) : activeActions),
    [activeActions, activeSearchable, query, t],
  );

  // True when rendering the 4-column timeframe button grid (`presentation="mt5TimeframeGrid"`).
  const isTimeframeGridPresentation = activePresentation === 'mt5TimeframeGrid';

  // True when rendering the flat MetaTrader 5 plain menu (`presentation="mt5Plain"`).
  const isMt5PlainPresentation = activePresentation === 'mt5Plain';

  // True for either MT5 presentation (`mt5Plain` or `mt5TimeframeGrid`), which use a separate backdrop scrim layer.
  const isMt5StylePresentation = activeUsesTransparentMt5Host;

  // True when the header title should be horizontally centered (`titleAlign="center"`).
  const isTitleCentered = activeTitleAlign === 'center';

  // Single-line action row minimum height: 47px for MT5 presentations, 48px for default presentation.
  const actionRowMinHeight = isMt5StylePresentation
    ? ACTION_SHEET_MT5_PLAIN_ROW_MIN_HEIGHT
    : ACTION_SHEET_ROW_MIN_HEIGHT;

  // Allow action labels/subtitles to wrap onto multiple lines on narrow screens (<360px) or large accessibility font scales (>1.1x).
  const wrapActionText = windowWidth - insets.left - insets.right < 360 || fontScale > 1.1;

  // Extra 8px bottom padding inside the action list for MT5 presentations.
  const actionsContentExtraHeight = isMt5StylePresentation
    ? ACTION_SHEET_MT5_PLAIN_ACTIONS_BOTTOM_PADDING
    : 0;

  // Reserve a tappable dismiss strip above the sheet that sits clear of any
  // OS edge-gesture region. `minimumTopInset` (when explicitly passed by a
  // caller) still wins if it asks for more.
  const topInset = Math.max(
    insets.top + TAPPABLE_TOP_DISMISS_MARGIN,
    activeMinimumTopInset ?? 0,
  );

  // Compute the stable bottom safe-area inset (proportional Android cap using `windowHeight`, Home Indicator inset on iOS).
  const bottomInset = resolveActionSheetBottomInset(insets.bottom, Platform.OS, windowHeight);

  // Android keyboard behavior varies between resize and overlay modes. Use
  // whichever source reports the largest keyboard lift, then only add a bottom
  // spacer for the part that was not already handled by a smaller overlay or
  // window height. That keeps searchable sheets above the IME without the
  // double-lift jump on resize-mode devices.
  // Fixed searchable-sheet mode: opt out of keyboard avoidance entirely so
  // Symbol Picker and Drawing Tools keep their full height and fixed position;
  // the keyboard simply overlays the lower list. On Android the host is pinned to
  // full height (see the sheetHost render below), on iOS the KeyboardAvoidingView
  // is disabled so it stops padding the bottom-anchored sheet up. Isolated —
  // every other searchable sheet keeps the avoidance math unchanged.
  const keepFullHeightSheet = activeSearchable && activeKeepFullHeightOnKeyboard;

  // When `keepFullHeightSheet` is active, pad the bottom of the FlatList content by `keyboardHeight` so the user can still scroll the last rows above the keyboard.
  const fixedSheetKeyboardPadding = keepFullHeightSheet ? keyboardHeight : 0;

  // Quotes symbol menus (and other non-searchable MT5 sheets) must never sit in
  // a KeyboardAvoidingView on iOS — the padding behavior can collapse the host
  // even with the keyboard closed and is the common "sheet shrinks on iOS only"
  // failure. Only searchable sheets that are not in stay-still mode need KAV.
  const iosKeyboardAvoidanceEnabled =
    Platform.OS === 'ios' && activeSearchable && !keepFullHeightSheet;
  const androidSearchableSheet =
    Platform.OS === 'android' && activeSearchable && !keepFullHeightSheet;

  // Amount by which the native overlay View height shrank due to Android `adjustResize` when the keyboard opened.
  const overlayKeyboardLift = androidSearchableSheet
    ? Math.max(0, measuredHeight - (currentOverlayHeight || measuredHeight))
    : 0;

  // Amount by which `useWindowDimensions().height` shrank due to Android `adjustResize` when the keyboard opened.
  const windowKeyboardLift = androidSearchableSheet
    ? Math.max(0, measuredHeight - (windowHeight || measuredHeight))
    : 0;

  // Keyboard height reported directly by `Keyboard.addListener('keyboardDidShow')` when not in pure `'resize'` mode.
  const eventKeyboardLift = androidSearchableSheet
    ? (activeAndroidKeyboardAvoidance === 'resize' ? 0 : Math.max(0, keyboardHeight))
    : 0;

  // The portion of keyboard lift already handled automatically by the OS resizing the window/overlay.
  const resizeKeyboardLift = Math.max(overlayKeyboardLift, windowKeyboardLift);

  // Total effective vertical space taken by the Android keyboard across both resize and event sources.
  const effectiveKeyboardLift = Math.max(resizeKeyboardLift, eventKeyboardLift);

  // Remaining keyboard height NOT already absorbed by OS window resizing (used to size the bottom spacer View).
  const unhandledKeyboardLift = Math.max(0, eventKeyboardLift - resizeKeyboardLift);

  // Stay-still Android host height: prefer the full edge-to-edge overlay height captured with the
  // keyboard closed so `Select Symbol` and `Drawing Tools` reach `bottom: 0` with zero bottom gap.
  const androidStayStillHeight =
    Platform.OS === 'android' && fullOverlayHeight > 0
      ? Math.max(fullOverlayHeight, windowHeight)
      : 0;

  // Visible vertical space available for the sheet after accounting for any active keyboard lift.
  // On iOS searchable sheets wrapped in KeyboardAvoidingView (`behavior="padding"`), KAV already
  // shrinks the inner `sheetHost` height (`currentSheetHostHeight`), so avoid subtracting `keyboardHeight` twice.
  const measuredVisibleHeight = androidSearchableSheet
    ? measuredHeight - effectiveKeyboardLift
    : keepFullHeightSheet
      ? (Platform.OS === 'ios' ? (windowHeight || measuredHeight) : (androidStayStillHeight || measuredHeight))
      : Platform.OS === 'ios'
        ? (
          iosKeyboardAvoidanceEnabled && currentSheetHostHeight > 0
            ? Math.min(windowHeight || measuredHeight, currentSheetHostHeight)
            : (windowHeight || measuredHeight)
        )
        : Math.min(measuredHeight, currentOverlayHeight || measuredHeight, currentSheetHostHeight || measuredHeight, windowHeight || measuredHeight);

  // Height of the solid bottom spacer View rendered underneath the sheet card to push it above an non-resizing Android keyboard.
  const bottomSpacerHeight = unhandledKeyboardLift;

  // Use the measured layout height from the in-tree overlay host.
  const availableWindowHeight = Math.max(0, measuredVisibleHeight);

  // When the software keyboard is open above a searchable sheet, the bottom edge sits above the keyboard rather than the system nav bar / Home Indicator.
  const effectiveBottomInset =
    (iosKeyboardAvoidanceEnabled && keyboardHeight > 0) ||
      (androidSearchableSheet && effectiveKeyboardLift > 0)
      ? 0
      : bottomInset;

  // Maximum pixel height the sheet card is allowed to occupy while leaving `topInset` (tappable dismiss strip) and `effectiveBottomInset` clear.
  const maxVisibleHeight = Math.max(
    0,
    availableWindowHeight - topInset - effectiveBottomInset - 12,
  );

  // Estimated pixel height consumed by the non-scrolling header chrome (drag handle + optional title + optional search bar).
  const reservedChromeHeight =
    (activeTitle ? (isMt5StylePresentation ? 64 : 58) * Math.max(1, fontScale) : (isMt5StylePresentation ? 0 : 28)) +
    (activeSearchable ? Math.max(56, Math.ceil(22 * fontScale + 32)) : 0);

  // Short windows need the title and search field to scroll with the actions.
  const scrollSheetChrome = maxVisibleHeight < reservedChromeHeight + actionRowMinHeight * 2;

  // Number of 4-column rows needed when rendering in `mt5TimeframeGrid` mode.
  const timeframeGridRows = Math.ceil(filteredActions.length / ACTION_SHEET_TIMEFRAME_GRID_COLUMNS);

  // Total pixel height of the 4-column timeframe button grid including vertical padding and 8px row gaps.
  const estimatedTimeframeGridActionsHeight = timeframeGridRows > 0
    ? ACTION_SHEET_TIMEFRAME_GRID_VERTICAL_PADDING +
    (timeframeGridRows * ACTION_SHEET_TIMEFRAME_GRID_ROW_HEIGHT) +
    (Math.max(0, timeframeGridRows - 1) * ACTION_SHEET_TIMEFRAME_GRID_ROW_GAP)
    : 0;

  // Scale row-height estimates with accessibility font scale so content-sized auto sheets never clip scaled labels.
  const actionRowFontScale = Math.max(1, fontScale);

  // Single-pass memoized scan over `filteredActions` computing total height and uniform/variable row flags
  // (replaces 4 separate O(N) `.reduce`/`.some` loops across every layout/keyboard/theme render).
  const filteredActionMetrics = useMemo(() => {
    const subtitleRowH = Math.ceil(ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT * actionRowFontScale);
    const plainRowH = Math.ceil(actionRowMinHeight * actionRowFontScale);
    let rowsHeight = actionsContentExtraHeight;
    let hasSubtitle = false;
    let hasPlain = false;
    for (let i = 0; i < filteredActions.length; i += 1) {
      if (filteredActions[i].subtitle) {
        hasSubtitle = true;
        rowsHeight += subtitleRowH;
      } else {
        hasPlain = true;
        rowsHeight += plainRowH;
      }
    }
    return { rowsHeight, hasSubtitle, hasPlain };
  }, [actionRowFontScale, actionRowMinHeight, actionsContentExtraHeight, filteredActions]);

  // Total estimated pixel height of all filtered action rows (or the timeframe grid).
  const estimatedActionsHeight = isTimeframeGridPresentation
    ? estimatedTimeframeGridActionsHeight
    : filteredActionMetrics.rowsHeight;

  // Content-sized auto menus (Quotes symbol tap/long-press) need the home-
  // indicator inset baked into height so iOS does not paint the last rows under
  // the safe area and then reflow shorter.
  const contentSizedAutoSheet =
    activeDetent === 'auto'
    && !activeSearchable
    && !isTimeframeGridPresentation;

  // Bottom safe-area padding baked directly into the sheet card height for `auto` menus (or 0 when handled externally).
  const sheetBottomSafePad = contentSizedAutoSheet ? bottomInset : 0;

  // Sheets that do not bake `sheetBottomSafePad` into the card (`adaptive`,
  // `large`, `searchable`, and `mt5TimeframeGrid`) pad the bottom of their list/grid
  // by `bottomInset` whenever the keyboard is closed so bottom rows never sit behind
  // the iOS Home Indicator or Android 3-button / gesture navigation bar.
  const listBottomSafePad =
    (Platform.OS === 'ios' || Platform.OS === 'android') &&
      sheetBottomSafePad === 0 &&
      keyboardHeight === 0 &&
      effectiveKeyboardLift === 0
      ? bottomInset
      : 0;

  // Uncapped total height of the sheet if all rows were shown at once (header chrome + rows + bottom safe pad).
  const estimatedSheetHeight =
    reservedChromeHeight + estimatedActionsHeight + sheetBottomSafePad;

  // Minimum height floor from the sheet's detent policy (`'large'` ~88%, `'adaptive'` ~46-54%, `'auto'` 0px).
  const adaptiveSheetFloor = resolveActionSheetFloor({
    detent: activeDetent,
    searchable: activeSearchable,
    availableWindowHeight,
  });

  // Desired sheet height before clamping to screen bounds (`maxVisibleHeight`) or `maximumVisibleActionRows`.
  const sheetTargetHeight = Math.max(estimatedSheetHeight, adaptiveSheetFloor);

  // Sanitized integer row cap when `maximumVisibleActionRows` is provided.
  const maximumVisibleActionRowCount = activeMaximumVisibleActionRows && activeMaximumVisibleActionRows > 0
    ? Math.floor(activeMaximumVisibleActionRows)
    : null;

  // Maximum viewport height allowed for action rows when capped by `maximumVisibleActionRows`.
  const maximumActionsViewportHeight = maximumVisibleActionRowCount
    ? activeActions
      .slice(0, maximumVisibleActionRowCount)
      .reduce(
        (height, action) => height + (
          action.subtitle
            ? Math.ceil(ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT * actionRowFontScale)
            : Math.ceil(actionRowMinHeight * actionRowFontScale)
        ),
        actionsContentExtraHeight,
      ) + sheetBottomSafePad
    : Number.POSITIVE_INFINITY;

  // Large detents already target ~88% of the window. Do not also hard-cap the
  // sheet to the progressive-open row budget (e.g. 12 Drawing Tools rows) —
  // that made long catalogs look truncated when FlatList scrolling failed.
  // maximumVisibleActionRows still controls initialNumToRender only.
  const sheetMaxHeight = Math.min(
    maxVisibleHeight,
    sheetTargetHeight,
    activeDetent === 'large'
      ? Number.POSITIVE_INFINITY
      : reservedChromeHeight + maximumActionsViewportHeight,
  );

  // Animate by one real body height, not by the height of every row in the
  // data set. Drawing Tools uses a progressive open budget; using all rows
  // kept early frames entirely below the screen.
  mt5EntryTranslateYRef.current = Math.max(160, sheetMaxHeight + 1);

  // Minimum height floor applied when an `'adaptive'` or `'large'` sheet has fewer rows than its detent floor.
  const sheetFloorMinHeight = adaptiveSheetFloor > 0 && sheetMaxHeight > estimatedSheetHeight
    ? Math.min(sheetMaxHeight, adaptiveSheetFloor)
    : undefined;

  // True when a custom React subtree (`customContent`) is provided inside the sheet body.
  const hasCustomContent = activeCustomContent !== undefined && activeCustomContent !== null;

  // Content-sized auto sheets keep a stable floor so a later layout pass cannot
  // collapse them below the first settled height (iOS shrink regression).
  // Skip locking to estimated action height when custom content is supplied so it never clips.
  const sheetMinHeight = contentSizedAutoSheet && !hasCustomContent
    ? Math.min(sheetMaxHeight, estimatedSheetHeight)
    : sheetFloorMinHeight;

  // Lock exact `{ height: sheetMaxHeight }` on `'large'` and unwrapped content-sized `'auto'` sheets so they never shrink across layout passes.
  const shouldLockSheetHeight = activeDetent === 'large' || contentSizedAutoSheet && !wrapActionText && !hasCustomContent;

  // When custom content or wrapped text is enabled on an auto sheet, let `maxHeight` grow up to the capped visible viewport so content never clips.
  const effectiveSheetMaxHeight = hasCustomContent
    ? (activeDetent === 'large' ? sheetMaxHeight : maxVisibleHeight)
    : contentSizedAutoSheet && wrapActionText
      ? Math.min(maxVisibleHeight, reservedChromeHeight + maximumActionsViewportHeight)
      : sheetMaxHeight;

  // Memoized style object applied to the sheet card (`height` when locked, `maxHeight` otherwise)
  // so reference stability preserves `sheetBody`'s `useMemo` across re-renders.
  const sheetHeightStyle = useMemo(
    () => (
      shouldLockSheetHeight
        ? { height: sheetMaxHeight }
        : { maxHeight: effectiveSheetMaxHeight }
    ),
    [effectiveSheetMaxHeight, sheetMaxHeight, shouldLockSheetHeight],
  );

  // Maximum pixel height available for the scrollable action rows area inside the sheet card (below the header chrome).
  const actionsMaxHeight = Math.max(0, effectiveSheetMaxHeight - reservedChromeHeight - sheetBottomSafePad);

  // Optional minimum pixel height for the action rows area when `sheetFloorMinHeight` is active.
  const actionsMinHeight = sheetFloorMinHeight
    ? Math.min(actionsMaxHeight, Math.max(0, sheetFloorMinHeight - reservedChromeHeight - sheetBottomSafePad))
    : undefined;

  // True if at least one filtered action row has a two-line `subtitle`.
  const hasSubtitleActionRows = filteredActionMetrics.hasSubtitle;

  // True if at least one filtered action row is a single-line row without a `subtitle`.
  const hasPlainActionRows = filteredActionMetrics.hasPlain;

  // True when rows can have different heights (mixed single/subtitle rows or wrapped text), disabling fixed `getItemLayout` in `FlatList`.
  const hasVariableActionRowHeights = (hasSubtitleActionRows && hasPlainActionRows) || wrapActionText;

  // Uniform row height (60px if all rows have subtitles, otherwise 47px/48px) used by `FlatList.getItemLayout` for instant jump-free scrolling.
  const uniformActionRowHeight = hasSubtitleActionRows
    ? ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT
    : actionRowMinHeight;

  // Total estimated height of the currently filtered rows plus any full-height keyboard or bottom safe-area padding.
  const estimatedFilteredActionsHeight =
    filteredActionMetrics.rowsHeight + fixedSheetKeyboardPadding + listBottomSafePad;

  // FlatList only scrolls reliably when its layout height is strictly smaller
  // than content. maxHeight alone often expands to full content on Android and
  // the parent clips the rest — tools past the first screen never appear.
  const actionListNeedsScroll = scrollSheetChrome || estimatedFilteredActionsHeight > actionsMaxHeight + 0.5;

  // Explicit height/maxHeight style applied to the virtualized list so Android scrolling works reliably when content overflows.
  const actionListSizeStyle = useMemo(
    () => (
      scrollSheetChrome
        ? { height: Math.max(0, sheetMaxHeight - sheetBottomSafePad) }
        : actionListNeedsScroll
          ? { height: actionsMaxHeight }
          : {
            maxHeight: actionsMaxHeight,
            ...(actionsMinHeight ? { minHeight: actionsMinHeight } : null),
          }
    ),
    [actionListNeedsScroll, actionsMaxHeight, actionsMinHeight, scrollSheetChrome, sheetBottomSafePad, sheetMaxHeight],
  );

  const actionListStyle = useMemo(
    () => [styles.actionsScroll, actionListSizeStyle],
    [actionListSizeStyle, styles.actionsScroll],
  );

  const actionListContentContainerStyle = useMemo(
    () => [
      styles.actionsContent,
      isMt5PlainPresentation ? styles.actionsContentMt5Plain : null,
      fixedSheetKeyboardPadding > 0 ? { paddingBottom: actionsContentExtraHeight + fixedSheetKeyboardPadding } : null,
      fixedSheetKeyboardPadding === 0 && listBottomSafePad > 0
        ? { paddingBottom: actionsContentExtraHeight + listBottomSafePad }
        : null,

      // flexGrow on a scrollable list content container can pin the
      // content height to the viewport and hide remaining rows.
      !actionListNeedsScroll && sheetFloorMinHeight
        ? styles.actionsContentLarge
        : null,
    ],
    [
      actionListNeedsScroll,
      actionsContentExtraHeight,
      fixedSheetKeyboardPadding,
      isMt5PlainPresentation,
      listBottomSafePad,
      sheetFloorMinHeight,
      styles.actionsContent,
      styles.actionsContentLarge,
      styles.actionsContentMt5Plain,
    ],
  );

  // Count how many action rows fit inside the visible `actionsMaxHeight` viewport on open.
  const estimatedVisibleActionRows = Math.max(1, (() => {
    const usableViewportHeight = Math.max(1, actionsMaxHeight - actionsContentExtraHeight);
    let occupiedHeight = 0;
    let visibleRows = 0;
    for (const action of filteredActions) {
      occupiedHeight += action.subtitle
        ? ACTION_SHEET_SUBTITLE_ROW_MIN_HEIGHT
        : actionRowMinHeight;

      visibleRows += 1;
      if (occupiedHeight >= usableViewportHeight) {
        break;
      }
    }

    return visibleRows;
  })());

  // Initial row budget for deferred sheets (`deferOffscreenActions={true}`), capped by `maximumVisibleActionRowCount` if set.
  const deferredInitialActionRows = maximumVisibleActionRowCount
    ? Math.min(maximumVisibleActionRowCount, estimatedVisibleActionRows)
    : estimatedVisibleActionRows;

  // Opted-in long sheets mount their opening viewport first, then let FlatList
  // supply the remaining tools on scroll. Prefetch enough extra rows that the
  // first flick never lands on blank cells.
  const progressiveOpenCap = activeDeferOffscreenActions
    ? (visible
      ? Math.max(deferredInitialActionRows, Math.min(filteredActions.length, estimatedVisibleActionRows + 4))
      : deferredInitialActionRows)
    : filteredActions.length > ACTION_SHEET_INLINE_ACTION_LIMIT
      ? Math.min(8, estimatedVisibleActionRows)
      : estimatedVisibleActionRows + 1;

  // Number of rows passed to `FlatList`'s `initialNumToRender` on the opening frame.
  const initialActionRowsToRender = Math.max(
    1,
    Math.min(filteredActions.length, progressiveOpenCap),
  );

  // Virtualization window multiplier for `FlatList` (larger when visible & deferred or on iOS so fast scrolling doesn't show blank spaces).
  const actionListWindowSize = visible
    ? (activeDeferOffscreenActions || Platform.OS === 'ios' ? 7 : 3)
    : 2;

  // Maximum number of offscreen rows `FlatList` renders per incremental batch while scrolling.
  const actionListMaxToRenderPerBatch = activeDeferOffscreenActions
    ? Math.max(12, initialActionRowsToRender)
    : Math.max(4, Math.min(8, initialActionRowsToRender));

  // React `key` for the `FlatList` that resets scroll state when filtering a deferred list (unless the search bar is inside `ListHeaderComponent`).
  const deferredActionListKey = activeDeferOffscreenActions

    // In very short windows the search input lives in the list header. Keep
    // that host mounted so a search cannot blur the input with every letter.
    ? searchableActionListKey(activeVisualKey, activeSearchable && !scrollSheetChrome, query)
    : undefined;

  // True when the sheet is small, non-searchable, and fits completely on screen (<= 12 rows), allowing us to render plain inline Views instead of a `FlatList`.
  const shouldRenderInlineActions =
    !isTimeframeGridPresentation &&
    !wrapActionText &&
    !scrollSheetChrome &&
    !activeSearchable &&
    filteredActions.length <= ACTION_SHEET_INLINE_ACTION_LIMIT &&
    estimatedActionsHeight <= actionsMaxHeight;

  // Run only UI-thread opacity and translate animations. Layout and content
  // are already resolved before the first visible frame. On iOS, promote
  // `'instant'` opens to the smooth native-driver UIKit sheet glide.
  const runEntryAnimation = useCallback((mode: ActionSheetEntryMotion = 'standard') => {
    const resolvedMode: ActionSheetEntryMotion =
      Platform.OS === 'ios' && mode === 'instant' ? 'standard' : mode;
    startActionSheetEntryAnimation({
      mode: resolvedMode,
      mt5SlideMotionProfile: activeMt5SlideMotionProfile,
      overlayOpacity,
      sheetTranslateY,
      mt5TranslateY: resolveMt5EntryTranslateY(),
      mt5HostOpacity,
      mt5OverlayOpacity,
      mt5SheetTranslateY,
    });
  }, [
    activeMt5SlideMotionProfile,
    mt5HostOpacity,
    mt5OverlayOpacity,
    mt5SheetTranslateY,
    overlayOpacity,
    resolveMt5EntryTranslateY,
    sheetTranslateY,
  ]);

  // Synchronously hides the native overlay and visibility barrier (`opacity: 0, pointerEvents: 'none'`) for MT5 or immediate-hide sheets.
  const hideMt5ActionSheetHostNow = useCallback(() => {
    if (activeEntryMotion !== 'mt5Slide' && !activeImmediateHostHideOnClose) {
      return false;
    }

    // One whole-host mutation removes every outgoing pixel and releases touch
    // ownership before any destination work begins. Moving individual animated
    // values first was both slower and allowed a stale full-sheet ghost.
    overlayLayerRef.current?.setNativeProps({
      style: { opacity: 0 },
      ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
      importantForAccessibility: 'no-hide-descendants',
      pointerEvents: 'none',
    });

    setVisibilityBarrierNow(false);
    hostHiddenImperativelyRef.current = true;

    return true;
  }, [activeEntryMotion, activeImmediateHostHideOnClose, setVisibilityBarrierNow]);

  // Completes full native cleanup when closing an MT5 or immediate-hide sheet (cancels timers, blurs search input, resets animated values and scroll offset).
  const hideMt5ActionSheetNow = useCallback(() => {
    if (!hideMt5ActionSheetHostNow()) {
      return false;
    }

    // A retained/config-swap reveal may already be queued when an action is
    // selected. Cancel both frames before hiding so neither callback can
    // restore the outgoing MT5 host after this close has committed.
    if (mt5ConfigSwapRevealCancelRef.current !== null) {
      mt5ConfigSwapRevealCancelRef.current();
      mt5ConfigSwapRevealCancelRef.current = null;
    }

    if (mt5ConfigSwapAnimationCancelRef.current !== null) {
      mt5ConfigSwapAnimationCancelRef.current();
      mt5ConfigSwapAnimationCancelRef.current = null;
    }

    mt5ConfigSwapAnimationPendingRef.current = false;
    if (mt5ConfigSwapHostParkedRef.current) {
      mt5ConfigSwapHostParkedRef.current = false;
      refreshMt5ConfigSwapGuard((revision) => revision + 1);
    }

    // Retained ActionSheet content stays mounted for a fast reopen. Explicitly
    // blur its own search field or Android keeps the IME attached after the
    // sheet has disappeared.
    searchInputRef.current?.blur();

    // Remove any prepared/committed retained reveal before stopping native
    // motion. Otherwise that stale snapshot can repaint the full sheet after
    // the close has already reached the Quotes screen.
    cancelRetainedActionSheetPreview();
    retainedVisualOwnerRef.current = null;
    retainedAdoptionVisualKeyRef.current = null;
    overlayOpacity.stopAnimation();
    sheetTranslateY.stopAnimation();
    overlayOpacity.setValue(0);
    sheetTranslateY.setValue(resolveMt5EntryTranslateY());
    // Cancel any in-flight MT5 entry/exit animations on hide so no worklet
    // outlives the parked host; the UI write below then snaps to rest pose.
    if (
      mt5HostOpacity &&
      mt5OverlayOpacity &&
      mt5SheetTranslateY &&
      typeof cancelReanimatedAnimation === 'function'
    ) {
      cancelReanimatedAnimation(mt5HostOpacity);
      cancelReanimatedAnimation(mt5OverlayOpacity);
      cancelReanimatedAnimation(mt5SheetTranslateY);
    }
    writeMt5ActionSheetValuesOnUI(
      mt5HostOpacity,
      mt5OverlayOpacity,
      mt5SheetTranslateY,
      0,
      resolveMt5EntryTranslateY(),
    );

    closeAnimationRunningRef.current = false;
    mt5DismissCompletedRef.current = true;
    sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
    if (activeDeferOffscreenActions) {
      // Reset after the host is hidden so the next retained open starts at the
      // first tool without exposing a visible jump or rebuilding the list.
      actionListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }

    return true;
  }, [
    activeDeferOffscreenActions,
    hideMt5ActionSheetHostNow,
    mt5HostOpacity,
    overlayOpacity,
    mt5OverlayOpacity,
    mt5SheetTranslateY,
    resolveMt5EntryTranslateY,
    sheetTranslateY,
  ]);

  // Dismisses the sheet (hiding the MT5 host immediately if applicable) and notifies the parent `onClose` callback.
  const dismissActionSheet = useCallback(() => {
    hideMt5ActionSheetNow();
    onClose();
  }, [hideMt5ActionSheetNow, onClose]);

  const resetActionSheetForLifecycle = useCallback((phase: 'suspend' | 'resume') => {
    if (phase !== 'suspend') return;
    const shouldClose = reactVisibleRef.current || retainedVisualOwnerRef.current !== null;
    const shouldResetMt5OnUI =
      shouldClose ||
      closeAnimationRunningRef.current ||
      mt5ConfigSwapAnimationPendingRef.current ||
      entryAnimationStartedForOpenRef.current;

    // Already logically closed and natively parked: skip the redundant
    // background setNativeProps / Fabric commits below entirely.
    const isAlreadyParkedClosed =
      !shouldClose &&
      !closeAnimationRunningRef.current &&
      !mt5ConfigSwapAnimationPendingRef.current &&
      !entryAnimationStartedForOpenRef.current &&
      hostHiddenImperativelyRef.current;

    // Stop old passive effects and queued reveal/action callbacks before
    // touching animation values; stopAnimation can itself invoke callbacks.
    reactVisibleRef.current = false;
    pendingActionCancelRef.current?.();
    pendingActionCancelRef.current = null;
    pendingActionRef.current = null;
    mt5ConfigSwapRevealCancelRef.current?.();
    mt5ConfigSwapRevealCancelRef.current = null;
    mt5ConfigSwapAnimationCancelRef.current?.();
    mt5ConfigSwapAnimationCancelRef.current = null;
    mt5ConfigSwapAnimationPendingRef.current = false;
    mt5ConfigSwapHostParkedRef.current = false;
    retainedVisualOwnerRef.current = null;
    retainedAdoptionVisualKeyRef.current = null;
    closeAnimationRunningRef.current = false;
    mt5DismissCompletedRef.current = true;
    entryAnimationStartedForOpenRef.current = false;
    actionPressGestureRef.current = { start: null, cancelled: true };
    cancelRetainedActionSheetPreview();
    if (!isAlreadyParkedClosed) {
      overlayOpacity.stopAnimation();
      sheetTranslateY.stopAnimation();
      overlayOpacity.setValue(0);
      sheetTranslateY.setValue(resolveMt5EntryTranslateY());
      if (shouldResetMt5OnUI) {
        writeMt5ActionSheetValuesOnUI(mt5HostOpacity, mt5OverlayOpacity, mt5SheetTranslateY, 0, resolveMt5EntryTranslateY());
      }
      overlayLayerRef.current?.setNativeProps({
        style: { opacity: 0 }, pointerEvents: 'none',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
      });

      setVisibilityBarrierNow(false);
      sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
      hostHiddenImperativelyRef.current = true;
    }
    searchInputRef.current?.blur();
    setKeyboardHeight(0);
    hasMeasuredOverlayRef.current = false;
    if (shouldClose) onClose();
  }, [mt5HostOpacity, mt5OverlayOpacity, mt5SheetTranslateY, onClose, overlayOpacity, resolveMt5EntryTranslateY, setVisibilityBarrierNow, sheetTranslateY]);

  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    clearStandardExitFailsafeTimer();
    clearRetainedAdoptionWatchdog();
    if (phase === 'suspend') {
      if (
        nativeIosPresentedKeyRef.current !== null &&
        typeof Platform !== 'undefined' &&
        Platform.OS === 'ios'
      ) {
        (ActionSheetIOS as { dismissActionSheet?: () => void }).dismissActionSheet?.();
      }
      nativeIosPresentationIdRef.current += 1;
      nativeIosPresentedKeyRef.current = null;
      resetActionSheetForLifecycle(phase);
      return;
    }

    // On foreground resume, if no sheet is logically open or exiting, re-assert
    // hidden native `pointerEvents` so stale Fabric `nativeProps_DEPRECATED` can
    // never leave an invisible zIndex: 9999 touch blocker over the screen.
    if (
      !reactVisibleRef.current
      && retainedVisualOwnerRef.current === null
      && !closeAnimationRunningRef.current
    ) {
      overlayLayerRef.current?.setNativeProps({
        style: { opacity: 0 },
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        pointerEvents: 'none',
      });
      setVisibilityBarrierNow(false);
      sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
      hostHiddenImperativelyRef.current = true;
    }
  }), [
    clearRetainedAdoptionWatchdog,
    clearStandardExitFailsafeTimer,
    resetActionSheetForLifecycle,
    setVisibilityBarrierNow,
  ]);

  useEffect(() => () => {
    clearStandardExitFailsafeTimer();
    clearRetainedAdoptionWatchdog();
  }, [clearRetainedAdoptionWatchdog, clearStandardExitFailsafeTimer]);

  // Cancel every MT5 shared value on unmount and on backgrounding so no
  // worklet retains stale Fabric ShadowNodes across Activity teardown.
  useEffect(() => {
    const cancelMt5Animations = () => {
      // Parked-closed sheets have no running MT5 animation to cancel; skip
      // the redundant background cancel/Fabric work entirely.
      if (
        !reactVisibleRef.current &&
        retainedVisualOwnerRef.current === null &&
        !closeAnimationRunningRef.current &&
        hostHiddenImperativelyRef.current
      ) {
        return;
      }
      if (
        mt5HostOpacity &&
        mt5OverlayOpacity &&
        mt5SheetTranslateY &&
        typeof cancelReanimatedAnimation === 'function'
      ) {
        cancelReanimatedAnimation(mt5HostOpacity);
        cancelReanimatedAnimation(mt5OverlayOpacity);
        cancelReanimatedAnimation(mt5SheetTranslateY);
      }
    };
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        cancelMt5Animations();
      }
    });
    return () => {
      appStateSub.remove();
      cancelMt5Animations();
    };
  }, [mt5HostOpacity, mt5OverlayOpacity, mt5SheetTranslateY]);

  // Release retained heavy `actions` arrays (symbol catalogs, screen closures) on
  // backgrounding, OS memory warnings, or manual trim while the sheet is hidden.
  useEffect(() => registerMemoryPressureListener(() => {
    if (
      reactVisibleRef.current ||
      retainedVisualOwnerRef.current !== null ||
      closeAnimationRunningRef.current
    ) {
      return;
    }
    hiddenActionsReleasedRef.current = true;
    if (cachedConfigRef.current.actions.length > 0) {
      cachedConfigRef.current = { ...cachedConfigRef.current, actions: [] };
      refreshHiddenConfig((revision) => revision + 1);
    } else if (cachedConfigRef.current.customContent !== undefined) {
      cachedConfigRef.current = { ...cachedConfigRef.current, customContent: undefined };
      refreshHiddenConfig((revision) => revision + 1);
    }
  }), [refreshHiddenConfig]);

  // Updates `currentOverlayHeight` and ratchets `measuredHeight` upward when the outer overlay View measures its layout.
  // Skip React state commits while completely hidden after initial measurement so background layout changes don't re-render closed hosts.
  const handleOverlayLayout = useCallback((event: { nativeEvent: { layout: { height: number } } }) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0) {
      const hasMeasuredLayout = hasMeasuredOverlayRef.current;
      hasMeasuredOverlayRef.current = true;
      if (!hasMeasuredLayout && keyboardHeightRef.current === 0) {
        setFullOverlayHeight((prev) => (prev === h ? prev : h));
      }
      if (!reactVisibleRef.current && retainedVisualOwnerRef.current === null && hasMeasuredLayout) {
        return;
      }
      if (keyboardHeightRef.current === 0 && !searchInputFocusedRef.current) {
        setFullOverlayHeight((prev) => (prev === h ? prev : h));
      }
      setCurrentOverlayHeight(h);
      setMeasuredHeight((prev) =>
        resolveActionSheetMeasuredHeight({
          previousHeight: prev,
          layoutHeight: h,
          instantOpen: activeInstantOpen,
          hasMeasuredLayout,
          platform: Platform.OS,
        }),
      );
    }
  }, [activeInstantOpen]);

  // Records the rendered pixel height of the sheet card body (`measuredSheetBodyHeightRef`) for fallback slide-distance math.
  const handleSheetBodyLayout = useCallback((
    event: { nativeEvent: { layout: { height: number } } },
  ) => {
    const height = event.nativeEvent.layout.height;
    if (height > 0) {
      measuredSheetBodyHeightRef.current = height;
    }
  }, []);

  // Records the live pixel height of the inner `sheetHost` wrapper (skipping state updates while hidden).
  const handleSheetHostLayout = useCallback((event: { nativeEvent: { layout: { height: number } } }) => {
    const height = event.nativeEvent.layout.height;
    if (height > 0 && (reactVisibleRef.current || retainedVisualOwnerRef.current !== null)) {
      setCurrentSheetHostHeight(height);
    }
  }, []);

  // Release closed ActionSheet subtrees whenever memory conservation engages while hidden.
  useEffect(() => {
    if (
      !keepHostMounted &&
      !visible &&
      mounted &&
      !closeAnimationRunningRef.current &&
      retainedVisualOwnerRef.current === null
    ) {
      setMounted(false);
    }
  }, [keepHostMounted, mounted, visible]);

  // Dismiss keyboard when the ActionSheet opens and seed measured height for
  // this open cycle. Instant sheets must never reset downward after their
  // first frame, otherwise Android shows the sheet and then drops it lower.
  useEffect(() => {
    if (!visible) {
      searchInputFocusedRef.current = false;
      return;
    }

    if (!activeInstantOpen) {
      Keyboard.dismiss();
    }

    const openWindowHeight = windowHeight || Dimensions.get('window').height;
    setQuery('');
    setCurrentOverlayHeight(openWindowHeight);
    setCurrentSheetHostHeight(openWindowHeight);
    setMeasuredHeight((prev) =>
      resolveActionSheetOpenMeasuredHeight({
        previousHeight: prev,
        instantOpen: activeInstantOpen,
        screenHeight: openWindowHeight,
        windowHeight: openWindowHeight,
        platform: Platform.OS,
      }),
    );
  }, [activeInstantOpen, activeVisualKey, visible, windowHeight]);

  // Sync measured heights whenever reactive window dimensions change (portrait <->
  // landscape rotation, Android foldable/split-screen multi-window, iPad Split View /
  // Slide Over / Stage Manager), skipping hidden closed hosts (which sync fresh window
  // dimensions on open) and avoiding interference with Android `adjustResize` IME opens.
  useEffect(() => {
    const prevWidth = lastViewportWidthRef.current;
    const widthChanged = windowWidth > 0 && prevWidth > 0 && windowWidth !== prevWidth;
    if (windowWidth > 0) {
      lastViewportWidthRef.current = windowWidth;
    }

    if (widthChanged) {
      setFullOverlayHeight(0);
    }

    if (windowHeight <= 0 || (!visible && retainedVisualOwnerRef.current === null)) {
      return;
    }

    if (Platform.OS === 'ios') {
      setCurrentOverlayHeight(windowHeight);
      setCurrentSheetHostHeight(windowHeight);
      setMeasuredHeight(windowHeight);
      return;
    }

    if (keyboardHeight === 0 && (widthChanged || !activeSearchable || !searchInputFocusedRef.current)) {
      setCurrentOverlayHeight(windowHeight);
      setCurrentSheetHostHeight(windowHeight);
      setMeasuredHeight((prev) =>
        resolveActionSheetMeasuredHeight({
          previousHeight: prev,
          layoutHeight: windowHeight,
          instantOpen: activeInstantOpen,
          hasMeasuredLayout: true,
          platform: Platform.OS,
          allowShrink: true,
        }),
      );
    }
  }, [activeInstantOpen, activeSearchable, keyboardHeight, visible, windowHeight, windowWidth]);

  // Subscribes to Android (and iOS searchable) keyboard show/hide events so searchable sheets stay above the software keyboard.
  // Skip subscribing while the sheet is hidden (`!visible`): retained searchable hosts
  // (e.g. ChartSymbolPickerSheetHost) stay mounted offscreen and must never trigger
  // React ShadowTree commits mid-glide when another screen opens the keyboard.
  useEffect(() => {
    if (!visible || !activeSearchable) {
      setKeyboardHeight(0);
      return;
    }

    let lastKeyboardHeight = 0;

    const syncOverlayHeightFromWindow = () => {
      const nextWindowHeight = Dimensions.get('window').height;
      if (nextWindowHeight > 0) {
        setCurrentOverlayHeight(nextWindowHeight);
      }
    };

    const handleKeyboardShow = (event: {
      endCoordinates?: { height?: number; width?: number; screenY?: number };
    }) => {
      const liveWindow = Dimensions.get('window');
      const liveWindowHeight = liveWindow.height;
      const liveWindowWidth = liveWindow.width || windowWidth;
      let nextKeyboardHeight: number;
      if (Platform.OS === 'ios') {
        const endCoords = event.endCoordinates;
        const rawHeight = typeof endCoords?.height === 'number' ? Math.max(0, endCoords.height) : 0;
        const endWidth = typeof endCoords?.width === 'number' ? endCoords.width : 0;
        const endScreenY = typeof endCoords?.screenY === 'number' ? endCoords.screenY : undefined;
        // Geometric floating/undocked keyboard detection (no device width breakpoints).
        const isFloatingKeyboard =
          (liveWindowWidth > 0 && endWidth > 0 && endWidth < liveWindowWidth * 0.85) ||
          (endScreenY !== undefined && liveWindowHeight > 0 && endScreenY + rawHeight < liveWindowHeight - 32);
        nextKeyboardHeight = isFloatingKeyboard
          ? 0
          : endScreenY !== undefined && liveWindowHeight > 0
            ? Math.min(Math.max(0, liveWindowHeight - endScreenY), rawHeight || liveWindowHeight)
            : Math.max(0, rawHeight - insets.bottom);
      } else {
        nextKeyboardHeight = Math.max(0, event.endCoordinates?.height ?? 0);
      }

      // Deduplicate consecutive identical (< 1px) keyboard show/changeFrame
      // notifications emitted milliseconds apart on iOS (`RTX5-MOBILE-3C`).
      if (lastKeyboardHeight > 0 && Math.abs(lastKeyboardHeight - nextKeyboardHeight) < 1) {
        return;
      }
      lastKeyboardHeight = nextKeyboardHeight;

      // Keep the resize-based lift in the same render as the keyboard event.
      // Expo Go can report keyboardDidShow before useWindowDimensions/onLayout
      // publishes the shorter window height; without this seed, the sheet adds
      // a full keyboard spacer against an already resized native window.
      syncOverlayHeightFromWindow();
      setKeyboardHeight(nextKeyboardHeight);
    };

    const handleKeyboardHide = () => {
      lastKeyboardHeight = 0;
      syncOverlayHeightFromWindow();
      const restoredWindowHeight = Dimensions.get('window').height || windowHeight;
      if (restoredWindowHeight > 0) {
        setCurrentSheetHostHeight(restoredWindowHeight);
      }
      setKeyboardHeight(0);
    };

    const showSub = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillShow', handleKeyboardShow)
      : Keyboard.addListener('keyboardDidShow', handleKeyboardShow);
    const hideSub = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillHide', handleKeyboardHide)
      : Keyboard.addListener('keyboardDidHide', handleKeyboardHide);
    const frameSub = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillChangeFrame', handleKeyboardShow)
      : null;

    return () => {
      showSub.remove();
      hideSub.remove();
      frameSub?.remove();
    };
  }, [activeSearchable, insets.bottom, visible, windowHeight, windowWidth]);

  // Cancels any pending frame timers if the `ActionSheet` component ever unmounts.
  useEffect(() => {
    return () => {
      if (mt5ConfigSwapRevealCancelRef.current !== null) {
        mt5ConfigSwapRevealCancelRef.current();
        mt5ConfigSwapRevealCancelRef.current = null;
      }

      if (mt5ConfigSwapAnimationCancelRef.current !== null) {
        mt5ConfigSwapAnimationCancelRef.current();
        mt5ConfigSwapAnimationCancelRef.current = null;
      }

      if (pendingActionCancelRef.current) {
        pendingActionCancelRef.current();
        pendingActionCancelRef.current = null;
      }

      pendingActionRef.current = null;
    };
  }, []);

  // Intercepts the Android hardware Back button while the sheet is open so pressing Back dismisses the sheet instead of navigating back.
  useEffect(() => {
    if (!visible) {
      return;
    }

    const handleDismiss = () => {
      dismissActionSheet();
    };
    activeOpenActionSheetDismissers.push(handleDismiss);

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      dismissActionSheet();
      return true;
    });

    return () => {
      const idx = activeOpenActionSheetDismissers.lastIndexOf(handleDismiss);
      if (idx !== -1) {
        activeOpenActionSheetDismissers.splice(idx, 1);
      }
      subscription.remove();
    };
  }, [dismissActionSheet, visible]);

  // Passive visibility effect that runs exit animations for standard sheets and fallback entry animations when opened via normal React state.
  useEffect(() => {
    if (!visible) {
      // A hidden-render passive effect can be queued before retained adoption
      // and run after the newer visible layout commit. Never let that stale
      // close work erase the already-adopted sheet.
      if (reactVisibleRef.current) {
        return;
      }

      if (!mounted) {
        return;
      }

      // Preserve a committed retained reveal BEFORE any imperative host hide.
      // Fixed searchable sheets use immediateHostHideOnClose + retained open;
      // wiping the committed snapshot here left a layout "shrink" with no sheet.
      const retainedSnapshot = getRetainedActionSheetVisualSnapshot();
      if (
        retainedSnapshot.mode === 'committed' &&
        retainedSnapshot.visualKey === activeVisualKey &&
        applyRetainedVisualSnapshot(retainedSnapshot)
      ) {
        return;
      }

      if (activeEntryMotion === 'mt5Slide' || activeImmediateHostHideOnClose) {
        // MT5/Quotes dismissal already happens in the visibility-edge layout
        // effect (and synchronously in direct dismiss handlers). Repeating the
        // native host hide from this stale passive render can arrive after the
        // next open has begun, producing a disappear-then-pop frame sequence.
        setKeyboardHeight(0);
        hasMeasuredOverlayRef.current = false;
        if (!keepHostMounted) {
          setMounted(false);
        }
        return;
      }

      if (!closeAnimationRunningRef.current) {
        clearStandardExitFailsafeTimer();
        overlayOpacity.stopAnimation();
        sheetTranslateY.stopAnimation();
        overlayOpacity.setValue(0);
        sheetTranslateY.setValue(80);
        overlayLayerRef.current?.setNativeProps({
          style: { opacity: 0 },
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
          importantForAccessibility: 'no-hide-descendants',
          pointerEvents: 'none',
        });
        sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
        setVisibilityBarrierNow(false);
        hostHiddenImperativelyRef.current = true;
        if (!keepHostMounted) {
          setMounted(false);
        }

        return;
      }

      // Non-MT5 sheets keep their existing compact close animation. Quotes and
      // other MT5-style sheets returned through the direct-hide branch above.
      const exitGeneration = ++standardExitGenerationRef.current;
      let finalized = false;
      const finalizeStandardExit = () => {
        if (finalized) {
          return;
        }
        finalized = true;
        clearStandardExitFailsafeTimer();
        if (
          standardExitGenerationRef.current !== exitGeneration ||
          prevVisibleRef.current ||
          reactVisibleRef.current
        ) {
          return;
        }
        closeAnimationRunningRef.current = false;
        if (mt5ConfigSwapRevealCancelRef.current !== null) {
          mt5ConfigSwapRevealCancelRef.current();
          mt5ConfigSwapRevealCancelRef.current = null;
        }
        if (mt5ConfigSwapAnimationCancelRef.current !== null) {
          mt5ConfigSwapAnimationCancelRef.current();
          mt5ConfigSwapAnimationCancelRef.current = null;
        }
        mt5ConfigSwapAnimationPendingRef.current = false;
        if (mt5ConfigSwapHostParkedRef.current) {
          mt5ConfigSwapHostParkedRef.current = false;
          refreshMt5ConfigSwapGuard((revision) => revision + 1);
        }
        overlayOpacity.stopAnimation();
        sheetTranslateY.stopAnimation();
        overlayOpacity.setValue(0);
        sheetTranslateY.setValue(80);
        overlayLayerRef.current?.setNativeProps({
          style: { opacity: 0 },
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
          importantForAccessibility: 'no-hide-descendants',
          pointerEvents: 'none',
        });
        sheetBodyRef.current?.setNativeProps({ pointerEvents: 'none' });
        setVisibilityBarrierNow(false);
        hostHiddenImperativelyRef.current = true;
        setMounted(keepHostMounted);
        setKeyboardHeight(0);
        if (cachedConfigRef.current.actions.length > 0 || cachedConfigRef.current.customContent !== undefined) {
          cachedConfigRef.current = {
            ...cachedConfigRef.current,
            actions: EMPTY_ACTION_SHEET_ACTIONS,
            customContent: undefined,
          };
        }
        if (!activeVisualKeyRef.current) {
          hiddenActionsReleasedRef.current = true;
        }

        // Render the latest hidden preload only after the outgoing sheet is
        // fully transparent, ready for the next press without a close flash.
        refreshHiddenConfig((revision) => revision + 1);
      };

      clearStandardExitFailsafeTimer();
      standardExitFailsafeTimerRef.current = setTimeout(finalizeStandardExit, 360);

      startActionSheetExitAnimation({
        instantOpen: activeInstantOpen,
        overlayOpacity,
        sheetTranslateY,
        onComplete: () => {
          // Always finalize when still closed — even if iOS cancelled or interrupted
          // the native exit animation (`finished === false`) — so the `zIndex: 9999`
          // overlay can never stay stuck capturing touches invisibly.
          finalizeStandardExit();
        },
      });

      return;
    }

    // This passive effect may have been queued by the final visible/search
    // render and execute after a newer hidden layout commit. Never let that
    // stale effect restart the MT5 entry animation after selection closed it.
    if (!reactVisibleRef.current) {
      return;
    }

    if (useNativeIosActionSheet) {
      return;
    }

    setMounted(true);
    if (retainedAdoptionVisualKeyRef.current === activeVisualKey) {
      // The native MT5-style animation already started in the accepted press
      // turn. React is only adopting ownership; do not restart or snap it.
      retainedAdoptionVisualKeyRef.current = null;
      entryAnimationStartedForOpenRef.current = true;
      return;
    }

    if (
      activeEntryMotion === 'mt5Slide'
      && mt5ConfigSwapAnimationPendingRef.current
    ) {
      // A parked config swap owns its two-phase release in the layout path.
      // Starting again from this passive effect exposes the old final pose,
      // hides it, then produces a second slide in the next frame.
      return;
    }

    if (entryAnimationStartedForOpenRef.current) {
      return;
    }

    entryAnimationStartedForOpenRef.current = true;
    if (activeEntryMotion !== 'mt5Slide') {
      overlayOpacity.stopAnimation();
      sheetTranslateY.stopAnimation();
    }

    runEntryAnimation(activeEntryMotion);

    return () => { };
  }, [
    activeEntryMotion,
    activeImmediateHostHideOnClose,
    activeInstantOpen,
    activeVisualKey,
    applyRetainedVisualSnapshot,
    clearStandardExitFailsafeTimer,
    hideMt5ActionSheetNow,
    keepHostMounted,
    mounted,
    openRevision,
    overlayOpacity,
    resolveMt5EntryTranslateY,
    runEntryAnimation,
    setVisibilityBarrierNow,
    sheetTranslateY,
    useNativeIosActionSheet,
    visible,
  ]);

  // Invalidate and dismiss any in-flight native iOS ActionSheetIOS on unmount.
  useEffect(() => () => {
    if (
      nativeIosPresentedKeyRef.current !== null &&
      typeof Platform !== 'undefined' &&
      Platform.OS === 'ios'
    ) {
      (ActionSheetIOS as { dismissActionSheet?: () => void }).dismissActionSheet?.();
    }
    nativeIosPresentationIdRef.current += 1;
    nativeIosPresentedKeyRef.current = null;
  }, []);

  // Built-in iOS ActionSheetIOS fast path for simple non-searchable option menus.
  useEffect(() => {
    if (!useNativeIosActionSheet) {
      if (nativeIosPresentedKeyRef.current !== null) {
        if (typeof Platform !== 'undefined' && Platform.OS === 'ios') {
          (ActionSheetIOS as { dismissActionSheet?: () => void }).dismissActionSheet?.();
        }
        nativeIosPresentationIdRef.current += 1;
        nativeIosPresentedKeyRef.current = null;
        if (!visible) {
          mt5DismissCompletedRef.current = true;
        }
      }
      return;
    }

    const optionSummary = activeActions
      .map((action) => `${action.label}:${action.selected === true ? 1 : 0}:${action.disabled ? 1 : 0}`)
      .join('|');
    const presentationKey = `${openRevision}:${activeTitle ?? ''}:${activeActions.length}:${optionSummary}`;
    if (nativeIosPresentedKeyRef.current === presentationKey) {
      return;
    }
    nativeIosPresentedKeyRef.current = presentationKey;
    const myPresentationId = ++nativeIosPresentationIdRef.current;

    const snapshotActions = activeActions;
    const runAfterClose = activeRunActionAfterClose;
    const optionLabels = snapshotActions.map((action) =>
      action.selected === true ? `✓ ${t(action.label)}` : t(action.label),
    );
    const cancelLabel = t('Cancel');
    const options = [...optionLabels, cancelLabel];
    const cancelButtonIndex = optionLabels.length;

    const destructiveIndices: number[] = [];
    const disabledButtonIndices: number[] = [];
    snapshotActions.forEach((action, index) => {
      if (action.danger) {
        destructiveIndices.push(index);
      }
      if (action.disabled || action.selected === true) {
        disabledButtonIndices.push(index);
      }
    });

    let nativeTitle: string | undefined;
    let nativeMessage: string | undefined;
    if (activeTitle) {
      if (activeTitle.includes(': ')) {
        const splitIdx = activeTitle.indexOf(': ');
        nativeTitle = t(activeTitle.slice(0, splitIdx));
        nativeMessage = activeTitle.slice(splitIdx + 2);
      } else {
        nativeTitle = t(activeTitle);
      }
    }

    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: nativeTitle,
        message: nativeMessage,
        options,
        cancelButtonIndex,
        destructiveButtonIndex:
          destructiveIndices.length === 1
            ? destructiveIndices[0]
            : destructiveIndices.length > 1
              ? destructiveIndices
              : undefined,
        disabledButtonIndices: disabledButtonIndices.length > 0 ? disabledButtonIndices : undefined,
        userInterfaceStyle: isDark ? 'dark' : 'light',
      },
      (buttonIndex) => {
        if (nativeIosPresentationIdRef.current !== myPresentationId) return;
        nativeIosPresentedKeyRef.current = null;
        mt5DismissCompletedRef.current = true;
        if (buttonIndex === cancelButtonIndex || buttonIndex < 0 || buttonIndex >= snapshotActions.length) {
          onCloseRef.current();
          return;
        }
        const chosen = snapshotActions[buttonIndex];
        if (!chosen || chosen.disabled || chosen.selected === true) {
          onCloseRef.current();
          return;
        }
        if (runAfterClose) {
          pendingActionRef.current = chosen.onPress ?? null;
          onCloseRef.current();
          return;
        }
        try {
          chosen.onPress?.();
        } finally {
          onCloseRef.current();
        }
      },
    );
  }, [
    activeActions,
    activeRunActionAfterClose,
    activeTitle,
    isDark,
    openRevision,
    t,
    useNativeIosActionSheet,
    visible,
  ]);

  // When `runActionAfterClose={true}`, waits 1 visual frame after `visible` becomes `false` before firing the queued `action.onPress` callback.
  useEffect(() => {
    if (visible || !pendingActionRef.current) {
      return;
    }

    const action = pendingActionRef.current;
    pendingActionRef.current = null;

    pendingActionCancelRef.current = scheduleDismissSettledAction(() => {
      pendingActionCancelRef.current = null;
      action?.();
    });
  }, [visible]);

  // Executes an action button's callback either immediately before closing (`runActionAfterClose={false}`) or queues it to run after close.
  const handleActionPress = useCallback((
    actionPress?: () => void,
    deferCloseCommitForVisualHandoff = false,
  ) => {
    if (pendingActionCancelRef.current) {
      pendingActionCancelRef.current();
      pendingActionCancelRef.current = null;
    }

    if (!activeRunActionAfterClose) {
      pendingActionRef.current = null;
      hideMt5ActionSheetHostNow();
      try {
        actionPress?.();
      } finally {
        // The destination is published immediately after one host mutation.
        // Finish native/controller cleanup afterward, then reconcile React.
        hideMt5ActionSheetNow();
        if (deferCloseCommitForVisualHandoff) {
          pendingActionCancelRef.current = scheduleActionSheetVisualHandoffCloseCommit(() => {
            pendingActionCancelRef.current = null;
            onClose();
          });
        } else {
          onClose();
        }
      }

      return;
    }

    pendingActionRef.current = actionPress ?? null;
    onClose();
  }, [
    activeRunActionAfterClose,
    hideMt5ActionSheetHostNow,
    hideMt5ActionSheetNow,
    onClose,
  ]);

  // Records the initial touch-down coordinates (`pageX`, `pageY`) when a user begins pressing an action row.
  const recordActionRowPressStart = useCallback((event: GestureResponderEvent) => {
    actionPressGestureRef.current = {
      start: getActionSheetPressPoint(event),
      cancelled: false,
    };
  }, []);

  // Marks the current row touch gesture as cancelled as soon as the `FlatList` begins dragging or momentum scrolling.
  const cancelActionRowPressForScroll = useCallback(() => {
    actionPressGestureRef.current = {
      ...actionPressGestureRef.current,
      cancelled: true,
    };
  }, []);

  // Watches finger movement (`onTouchMove`) on an action row and cancels the tap if the finger drifts more than 10px.
  const recordActionRowPressMove = useCallback((event: GestureResponderEvent) => {
    const gesture = actionPressGestureRef.current;
    if (!gesture.start || gesture.cancelled) {
      return;
    }

    if (hasActionSheetPressMovedBeyondThreshold(gesture.start, getActionSheetPressPoint(event))) {
      actionPressGestureRef.current = {
        ...gesture,
        cancelled: true,
      };
    }
  }, []);

  // Invoked when a row tap completes; ignores the tap if scrolling or >10px finger drift cancelled the gesture.
  const handleActionRowPress = useCallback((
    actionPress?: () => void,
    deferCloseCommitForVisualHandoff = false,
  ) => {
    const gesture = actionPressGestureRef.current;
    actionPressGestureRef.current = {
      start: null,
      cancelled: false,
    };

    if (gesture.cancelled) {
      return;
    }

    handleActionPress(actionPress, deferCloseCommitForVisualHandoff);
  }, [handleActionPress]);

  // Dismisses the sheet when the user taps the dimmed backdrop above the sheet (ignoring taps within the first 60ms of opening).
  const handleBackdropPress = useCallback(() => {
    if (Date.now() - openedAtRef.current < ACTION_SHEET_BACKDROP_OPEN_GUARD_MS) {
      return;
    }

    dismissActionSheet();
  }, [dismissActionSheet]);

  // Pause live background ticks while scrolling action lists or timeframe grids on iOS.
  const actionListScrollPauseHandlers = useIosScrollPauseHandlers({
    onScrollBeginDrag: cancelActionRowPressForScroll,
    onMomentumScrollBegin: cancelActionRowPressForScroll,
  });
  const timeframeGridScrollPauseHandlers = useIosScrollPauseHandlers();

  const getFixedActionItemLayout = useCallback(
    (_data: ArrayLike<ActionSheetAction> | null | undefined, index: number) => ({
      length: uniformActionRowHeight,
      offset: uniformActionRowHeight * index,
      index,
    }),
    [uniformActionRowHeight],
  );

  // Stable keyExtractor callback passed to FlatList and inline row mapping.
  const keyAction = useCallback(
    actionSheetActionKey,
    [],
  );

  // Renders a single interactive row inside the ActionSheet (for both inline View lists and virtualized FlatLists).
  const renderActionRow = useCallback((action: ActionSheetAction, inFlatList = false) => (
    <ActionSheetListRow
      action={action}
      localizedLabel={t(action.label)}
      inFlatList={inFlatList}
      isMt5PlainPresentation={isMt5PlainPresentation}
      shouldRenderInlineActions={shouldRenderInlineActions}
      activeShowActionIcons={activeShowActionIcons}
      activeCompactText={activeCompactText}
      wrapActionText={wrapActionText}
      styles={styles}
      onPressInRow={recordActionRowPressStart}
      onTouchMoveRow={recordActionRowPressMove}
      handleActionRowPress={handleActionRowPress}
    />
  ), [
    handleActionRowPress,
    activeShowActionIcons,
    isMt5PlainPresentation,
    activeCompactText,
    recordActionRowPressMove,
    recordActionRowPressStart,
    shouldRenderInlineActions,
    wrapActionText,
    styles,
    t,
  ]);

  // FlatList `renderItem` adapter that delegates each item to `renderActionRow`.
  const renderAction = useCallback(
    ({ item: action }: { item: ActionSheetAction; index: number }) =>
      renderActionRow(action, true),
    [renderActionRow],
  );

  // Renders a single pill button inside the 4-column timeframe grid (`presentation="mt5TimeframeGrid"`).
  const renderTimeframeGridAction = useCallback((action: ActionSheetAction) => (
    <ActionSheetTimeframeButton
      key={action.label}
      action={action}
      localizedLabel={t(action.label)}
      styles={styles}
      recordActionRowPressStart={recordActionRowPressStart}
      recordActionRowPressMove={recordActionRowPressMove}
      handleActionRowPress={handleActionRowPress}
    />
  ), [
    handleActionRowPress,
    recordActionRowPressMove,
    recordActionRowPressStart,
    styles,
    t,
  ]);

  // Pre-renders the array of inline action row elements when `shouldRenderInlineActions` is true (<= 12 non-scrolling rows).
  const inlineActionRows = useMemo(
    () =>
      shouldRenderInlineActions
        ? filteredActions.map((action, index) => (
          <React.Fragment key={keyAction(action, index)}>
            {renderActionRow(action)}
          </React.Fragment>
        ))
        : null,
    [filteredActions, keyAction, renderActionRow, shouldRenderInlineActions],
  );

  // Pre-renders the array of 4-column grid buttons when `presentation="mt5TimeframeGrid"` is active.
  const timeframeGridActions = useMemo(
    () =>
      isTimeframeGridPresentation
        ? filteredActions.map((action) => renderTimeframeGridAction(action))
        : null,
    [filteredActions, isTimeframeGridPresentation, renderTimeframeGridAction],
  );

  // Zero-alloc hidden host guard: once a non-retained sheet has closed and released its
  // action closures, collapse inner chrome/list subtrees to null until the next open.
  const isIdleEmptyHiddenHost =
    !visible &&
    !closeAnimationRunningRef.current &&
    !isStartingClose &&
    !activeVisualKey &&
    activeActions.length === 0 &&
    !activeCustomContent;

  // Memoize sheet header chrome so unrelated layout/animation updates do not
  // rebuild the grabber, title, and search input tree unnecessarily.
  const sheetChrome = useMemo(() => {
    if (useNativeIosActionSheet || (!visible && !mounted) || isIdleEmptyHiddenHost) {
      return null;
    }

    return (
      <View>
        {/* Top grabber handle pill (shown only in `default` presentation, hidden in MT5 presentations). */}
        {isMt5StylePresentation ? null : <View style={styles.handle} />}

        {/* Optional sheet header title bar. */}
        {activeTitle ? (
          <View
            style={[
              styles.titleContainer,
              isMt5StylePresentation && styles.titleContainerMt5Plain,
              isTitleCentered && styles.titleContainerCentered,
            ]}
          >
            {/* If the title contains `": "` (e.g. `"EURUSD: Euro vs US Dollar"`), localize the prefix and keep the suffix distinct. */}
            {activeTitle.includes(': ') ? (
              <Text
                style={[
                  isMt5StylePresentation && styles.titleTextMt5Plain,
                  isTitleCentered && styles.titleTextCentered,
                ]}
                numberOfLines={1}
              >
                <Text
                  style={[
                    styles.titlePrefix,
                    isMt5StylePresentation && styles.titlePrefixMt5Plain,
                    activeCompactText && styles.titlePrefixCompact,
                    isTitleCentered && styles.titleTextCentered,
                  ]}
                >
                  {t(activeTitle.split(': ')[0])}
                </Text>
                <Text
                  style={[
                    styles.titleSuffix,
                    isMt5StylePresentation && styles.titleSuffixMt5Plain,
                    activeCompactText && styles.titleSuffixCompact,
                    isTitleCentered && styles.titleTextCentered,
                  ]}
                >
                  : {activeTitle.split(': ')[1]}
                </Text>
              </Text>
            ) : (
              // Single-part title: render localized title text on one line.
              <Text
                style={[
                  styles.titlePrefix,
                  isMt5StylePresentation && styles.titlePrefixMt5Plain,
                  activeCompactText && styles.titlePrefixCompact,
                  isTitleCentered && styles.titleTextCentered,
                ]}
                numberOfLines={1}
              >
                {t(activeTitle)}
              </Text>
            )}
          </View>
        ) : isMt5StylePresentation ? null : (
          // When there is no title in `default` presentation, keep a 16px spacer below the grabber handle.
          <View style={ACTION_SHEET_EMPTY_TITLE_SPACER_STYLE} />
        )}

        {/* Optional live search bar rendered when `searchable={true}`. On Android, avoid keeping a
            dormant native ReactEditText mounted inside hidden/opacity-0 retained sheet hosts (such
            as ChartSymbolPickerSheetHost alongside the live Chart WebView) so HWUI never tries to
            allocate an offscreen ReactEditText hardware layer with context 0 (`RTX5-MOBILE-2M`). */}
        {activeSearchable ? (
          <View style={[styles.searchContainer, { height: Math.max(40, Math.ceil(22 * fontScale + 16)) }]}>
            <Ionicons name="search" size={16} color={T.textSub} style={ACTION_SHEET_SEARCH_ICON_STYLE} />
            {Platform.OS === 'android' && !visible ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.searchInput,
                  activeCompactText && styles.searchInputCompact,
                  { color: T.textMuted, textAlignVertical: 'center' },
                ]}
              >
                {t(activeSearchPlaceholder ?? 'Search symbol...')}
              </Text>
            ) : (
              <TextInput
                ref={searchInputRef}
                style={[styles.searchInput, activeCompactText && styles.searchInputCompact, ACTION_SHEET_SEARCH_INPUT_WEB_STYLE]}
                placeholder={t(activeSearchPlaceholder ?? 'Search symbol...')}
                placeholderTextColor={T.textMuted}
                value={query}
                onChangeText={handleSearchQueryChange}
                onFocus={() => {
                  searchInputFocusedRef.current = true;
                }}
                onBlur={() => {
                  searchInputFocusedRef.current = false;
                }}
                autoCorrect={false}
                autoCapitalize="none"
              />
            )}
          </View>
        ) : null}
      </View>
    );
  }, [
    T.textMuted,
    T.textSub,
    activeCompactText,
    activeSearchPlaceholder,
    activeSearchable,
    activeTitle,
    fontScale,
    handleSearchQueryChange,
    isIdleEmptyHiddenHost,
    isMt5StylePresentation,
    isTitleCentered,
    mounted,
    query,
    styles,
    t,
    useNativeIosActionSheet,
    visible,
  ]);

  // Memoize the inner plain sheet container holding the visible sheet card and bottom keyboard spacer.
  const sheetBody = useMemo(() => {
    if (useNativeIosActionSheet || (!visible && !mounted) || isIdleEmptyHiddenHost) {
      return null;
    }

    return (
      <View
        ref={sheetBodyRef}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        onLayout={handleSheetBodyLayout}
        pointerEvents={visible ? 'auto' : 'none'}
        style={styles.sheetContainer}
      >
        {/* Visible bottom-sheet card surface with left/right safe-area padding and calculated height/maxHeight. */}
        <View
          style={[
            styles.sheet,
            { paddingLeft: insets.left, paddingRight: insets.right },
            isMt5StylePresentation && styles.sheetMt5Plain,
            isTimeframeGridPresentation && styles.sheetTimeframeGrid,
            sheetHeightStyle,
            !shouldLockSheetHeight && sheetMinHeight ? { minHeight: sheetMinHeight } : null,
            sheetBottomSafePad > 0 ? { paddingBottom: sheetBottomSafePad } : null,
          ]}
        >
          {/* Fixed header chrome above the list (unless the window is so short that the header must scroll inside the list). */}
          {!scrollSheetChrome ? sheetChrome : null}

          {/* Optional custom React content rendered cleanly above action rows (or as the sole scrollable body when no actions exist). */}
          {hasCustomContent && filteredActions.length > 0 && !scrollSheetChrome ? (
            <View style={styles.customContent}>{activeCustomContent}</View>
          ) : null}

          {/* Branch 0: Pure custom-content sheet (`customContent` supplied with no action rows). */}
          {hasCustomContent && filteredActions.length === 0 ? (
            <ScrollView
              style={[
                styles.actionsScroll,
                { maxHeight: scrollSheetChrome ? Math.max(0, effectiveSheetMaxHeight - sheetBottomSafePad) : actionsMaxHeight },
                actionsMinHeight ? { minHeight: actionsMinHeight } : null,
              ]}
              contentContainerStyle={[
                styles.customContent,
                listBottomSafePad > 0 ? { paddingBottom: listBottomSafePad } : null,
              ]}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              removeClippedSubviews={false}
              nestedScrollEnabled
              {...timeframeGridScrollPauseHandlers}
            >
              {scrollSheetChrome ? sheetChrome : null}
              {activeCustomContent}
            </ScrollView>
          ) : isTimeframeGridPresentation ? (
            // Branch 1: 4-column timeframe button grid inside a ScrollView (`presentation="mt5TimeframeGrid"`).
            <ScrollView
              style={[
                styles.actionsScroll,
                { maxHeight: scrollSheetChrome ? Math.max(0, sheetMaxHeight - sheetBottomSafePad) : actionsMaxHeight },
                actionsMinHeight ? { minHeight: actionsMinHeight } : null,
              ]}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              removeClippedSubviews={false}
              nestedScrollEnabled
              {...timeframeGridScrollPauseHandlers}
            >
              {scrollSheetChrome ? sheetChrome : null}
              {hasCustomContent && scrollSheetChrome ? (
                <View style={styles.customContent}>{activeCustomContent}</View>
              ) : null}
              <View
                style={[
                  styles.timeframeGrid,
                  listBottomSafePad > 0 ? { paddingBottom: 8 + listBottomSafePad } : null,
                ]}
              >
                {timeframeGridActions}
              </View>
            </ScrollView>
          ) : shouldRenderInlineActions ? (
            // Branch 2: Direct inline View for small non-scrolling menus (<= 12 actions) for zero-overhead instant rendering.
            <View
              style={[
                styles.actionsScroll,
                styles.actionsContent,
                isMt5PlainPresentation ? styles.actionsContentMt5Plain : null,
                listBottomSafePad > 0 ? { paddingBottom: actionsContentExtraHeight + listBottomSafePad } : null,
                sheetFloorMinHeight ? styles.actionsContentLarge : null,
                { maxHeight: actionsMaxHeight },
                actionsMinHeight ? { minHeight: actionsMinHeight } : null,
              ]}
            >
              {inlineActionRows}
            </View>
          ) : (
            // Branch 3: Virtualized FlatList for long or searchable action catalogs (Symbol Picker, Drawing Tools, Country Picker).
            <FlatList
              ref={actionListRef}
              key={deferredActionListKey}
              style={actionListStyle}
              data={filteredActions}
              ListHeaderComponent={
                scrollSheetChrome
                  ? (hasCustomContent ? (
                    <>
                      {sheetChrome}
                      <View style={styles.customContent}>{activeCustomContent}</View>
                    </>
                  ) : sheetChrome)
                  : null
              }
              keyExtractor={keyAction}
              renderItem={renderAction}
              contentContainerStyle={actionListContentContainerStyle}
              showsVerticalScrollIndicator={actionListNeedsScroll}
              bounces={actionListNeedsScroll}
              scrollEnabled
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              nestedScrollEnabled
              {...actionListScrollPauseHandlers}

              // Android Fabric: never detach off-screen subviews here. The clipping
              // state in ReactViewGroup.updateClippingToRect desyncs when children
              // mount/mutate dynamically and crashes SurfaceMountingManager.addViewAt;
              // windowSize already bounds how many rows stay mounted.
              removeClippedSubviews={false}
              initialNumToRender={initialActionRowsToRender}
              maxToRenderPerBatch={actionListMaxToRenderPerBatch}
              updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 16}
              windowSize={actionListWindowSize}
              getItemLayout={hasVariableActionRowHeights || scrollSheetChrome
                ? undefined
                : getFixedActionItemLayout}
              scrollEventThrottle={16}
            />
          )}
        </View>

        {/* Fill only keyboard lift that was not already handled by the native layout. */}
        {/* Matches the sheet background so there is no seam below it. */}
        <View
          style={{
            width: '100%',
            maxWidth: 540,
            alignSelf: 'center',
            height: bottomSpacerHeight,
            backgroundColor: isDark ? T.bg : T.glass2,
          }}
        />
      </View>
    );
  }, [
    T.bg,
    T.glass2,
    actionListContentContainerStyle,
    actionListMaxToRenderPerBatch,
    actionListNeedsScroll,
    actionListScrollPauseHandlers,
    actionListStyle,
    actionListWindowSize,
    actionsContentExtraHeight,
    actionsMaxHeight,
    actionsMinHeight,
    activeCustomContent,
    activeDeferOffscreenActions,
    bottomSpacerHeight,
    deferredActionListKey,
    effectiveSheetMaxHeight,
    filteredActions,
    getFixedActionItemLayout,
    handleSheetBodyLayout,
    hasCustomContent,
    hasVariableActionRowHeights,
    initialActionRowsToRender,
    inlineActionRows,
    insets.left,
    insets.right,
    isDark,
    isIdleEmptyHiddenHost,
    isMt5PlainPresentation,
    isMt5StylePresentation,
    isTimeframeGridPresentation,
    keyAction,
    listBottomSafePad,
    mounted,
    renderAction,
    scrollSheetChrome,
    sheetBottomSafePad,
    sheetChrome,
    sheetFloorMinHeight,
    sheetHeightStyle,
    sheetMaxHeight,
    sheetMinHeight,
    shouldLockSheetHeight,
    shouldRenderInlineActions,
    styles,
    timeframeGridActions,
    timeframeGridScrollPauseHandlers,
    useNativeIosActionSheet,
    visible,
  ]);

  // Native iOS ActionSheetIOS handles presentation directly with zero custom sheet tree overhead.
  if (useNativeIosActionSheet) {
    return null;
  }

  // Do not render anything if the sheet is both closed and not kept mounted.
  if (!visible && !mounted) {
    return null;
  }

  // Keep `sheetBodyRef` as a plain `<View>` (never an `<Animated.View>` toggling
  // between `sheetTranslateY` and literal `0`). On iOS RN 0.88 Fabric, driving
  // `transform` via `useNativeDriver: true` permanently registers `"transform"` in
  // `RCTViewComponentView._propKeysManagedByAnimated_DO_NOT_USE_THIS_IS_BROKEN`
  // until unmount, causing later MT5/instant sheets to stay translated offscreen.
  const useAnimatedSheetTranslateY =
    activeEntryMotion === 'standard' || (activeEntryMotion === 'instant' && Platform.OS === 'ios');

  // No fixed height on Android: instant sheets start from the visible window
  // height and then ratchet upward from real layout. The sheet body paints on
  // the first frame so opening never looks like a late resize.

  // Wrap `sheetBody` in the motion-specific animated layer so no single native
  // `<Animated.View>` ever mixes `Animated.Value` props with static numbers.
  const renderedSheetBody = activeEntryMotion === 'mt5Slide' ? (
    mt5Reanimated ? (
      <Reanimated.View style={[styles.sheetContainer, mt5SheetBodyAnimatedStyle]}>
        {sheetBody}
      </Reanimated.View>
    ) : (
      <Animated.View
        key="animated-sheet-mt5-legacy-android"
        needsOffscreenAlphaCompositing={false}
        style={[styles.sheetContainer, { transform: [{ translateY: sheetTranslateY }] }]}
      >
        {sheetBody}
      </Animated.View>
    )
  ) : useAnimatedSheetTranslateY ? (
    <Animated.View
      key={isMt5StylePresentation ? 'animated-sheet-mt5' : 'animated-sheet-default'}
      needsOffscreenAlphaCompositing={false}
      style={[
        styles.sheetContainer,
        isMt5StylePresentation
          ? { transform: [{ translateY: sheetTranslateY }] }
          : { opacity: overlayOpacity, transform: [{ translateY: sheetTranslateY }] },
      ]}
    >
      {sheetBody}
    </Animated.View>
  ) : isMt5StylePresentation ? (
    sheetBody
  ) : (
    <Animated.View
      key="animated-sheet-default-instant"
      needsOffscreenAlphaCompositing={false}
      style={[styles.sheetContainer, { opacity: overlayOpacity }]}
    >
      {sheetBody}
    </Animated.View>
  );

  // Check whether `retainedActionSheetVisualController` has already committed this sheet to visible pixels in the current tap turn.
  const retainedSnapshotAtRender = getRetainedActionSheetVisualSnapshot();
  const retainedCommitOwnsHost =
    retainedSnapshotAtRender.mode === 'committed'
    && retainedSnapshotAtRender.visualKey === activeVisualKey;

  // Suppress custom-sheet visibility on the exact close render of a native ActionSheetIOS
  // (whether dismissed via button callback or externally) so no custom sheet flashes or animates out.
  const isNativeIosSheetDismissing =
    !visible &&
    !useNativeIosActionSheet &&
    (nativeIosPresentedKeyRef.current !== null || mt5DismissCompletedRef.current);

  const isFastIosMt5RenderOpen =
    Platform.OS === 'ios' &&
    visible &&
    activeEntryMotion === 'mt5Slide' &&
    activeMt5SlideMotionProfile === 'fast';

  // Compute whether the outermost master visibility barrier View should be open (`opacity: 1`) or closed (`opacity: 0`).
  const visibilityBarrierOpen = resolveActionSheetVisibilityBarrierOpen({
    visible,
    hiddenImperatively: isFastIosMt5RenderOpen ? false : hostHiddenImperativelyRef.current,
    configSwapParked: isFastIosMt5RenderOpen ? false : mt5ConfigSwapHostParkedRef.current,
    startingClose: isStartingClose && !isNativeIosSheetDismissing,
    retainedCommitOwnsHost,
  });

  // Compute React-owned opacity for the plain `overlayLayerRef` host View.
  // Keeping `overlayLayerRef` as a plain `<View>` prevents iOS RN 0.88 Fabric
  // from permanently locking `"opacity"` in `_propKeysManagedByAnimated` after
  // a non-MT5 fade, which previously hid subsequent MT5 Trade/Bulk sheets until logout.
  const overlayLayerOpen = isMt5StylePresentation
    ? (
      activeEntryMotion === 'mt5Slide'
        ? (isFastIosMt5RenderOpen
          ? true
          : !(mt5ConfigSwapHostParkedRef.current || hostHiddenImperativelyRef.current))
        : (visible || retainedCommitOwnsHost)
    )
    : (visible || (isStartingClose && !isNativeIosSheetDismissing) || closeAnimationRunningRef.current || retainedCommitOwnsHost);

  const backdropTintStyle = isMt5StylePresentation
    ? styles.backdropMt5Plain
    : styles.backdropDefault;

  // Render the full-screen ActionSheet overlay hierarchy.
  return (
    // Outermost master visibility barrier View (`zIndex: 9999`, `elevation: 9999`) that blocks stale pixels when hidden or parked.
    <View
      ref={visibilityBarrierRef}
      collapsable={false}
      needsOffscreenAlphaCompositing={false}
      pointerEvents={visible && !mt5ConfigSwapHostParkedRef.current ? 'box-none' : 'none'}
      accessibilityElementsHidden={!visible || mt5ConfigSwapHostParkedRef.current}
      importantForAccessibility={visible && !mt5ConfigSwapHostParkedRef.current ? 'auto' : 'no-hide-descendants'}
      style={[
        actionSheetHostStyles.visibilityBarrier,
        { opacity: visibilityBarrierOpen ? 1 : 0 },
      ]}
      testID="global-action-sheet-visibility-barrier"
    >
      {/* Full-screen plain overlay container that measures available window height (`onLayout`) and holds the backdrop + sheet host. */}
      <View
        ref={overlayLayerRef}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        pointerEvents={visible && !mt5ConfigSwapHostParkedRef.current ? 'auto' : 'none'}
        accessibilityElementsHidden={!visible || mt5ConfigSwapHostParkedRef.current}
        importantForAccessibility={visible && !mt5ConfigSwapHostParkedRef.current ? 'auto' : 'no-hide-descendants'}
        style={[
          styles.overlay,
          isMt5StylePresentation ? styles.overlayMt5Plain : null,
          { opacity: overlayLayerOpen ? 1 : 0 },
        ]}
        onLayout={handleOverlayLayout}
      >
        {/* Dedicated animated dimmed backdrop scrim layer (Reanimated for `mt5Slide`, isolated `Animated.View` otherwise). */}
        {activeEntryMotion === 'mt5Slide' ? (
          mt5Reanimated ? (
            <Reanimated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFillObject,
                backdropTintStyle,
                mt5BackdropAnimatedStyle,
              ]}
            />
          ) : (
            <Animated.View
              key="animated-backdrop-mt5-legacy-android"
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFillObject,
                backdropTintStyle,
                { opacity: overlayOpacity },
              ]}
            />
          )
        ) : (
          <Animated.View
            key={isMt5StylePresentation ? 'animated-backdrop-mt5' : 'animated-backdrop-default'}
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              backdropTintStyle,
              { opacity: overlayOpacity },
            ]}
          />
        )}

        {/* Full-screen pressable backdrop behind the sheet: tapping anywhere outside the sheet dismisses it. */}
        <FastPressable
          style={[
            StyleSheet.absoluteFillObject,
            styles.backdrop,
          ]}
          latencyLabel="actionSheet.dismissOverlay"
          onPress={handleBackdropPress}
          activateOnPressIn
        />

        {/* On iOS searchable sheets (when not in full-height stay-still mode), wrap the sheet host in KeyboardAvoidingView. */}
        {iosKeyboardAvoidanceEnabled ? (
          <KeyboardAvoidingView
            behavior="padding"

            // Searchable sheets only. Non-searchable menus (Quotes symbol tap)
            // use the plain host below so iOS cannot pad/collapse the sheet.
            enabled
            style={styles.sheetHost}
            pointerEvents="box-none"
          >
            <View style={styles.sheetHost} pointerEvents="box-none" onLayout={handleSheetHostLayout}>
              {renderedSheetBody}
            </View>
          </KeyboardAvoidingView>
        ) : (
          // Standard / Android / stay-still sheet host that anchors `renderedSheetBody` to the bottom of the screen.
          <View
            onLayout={handleSheetHostLayout}
            style={[
              styles.sheetHost,

              // "Stay still" mode: pin the host to the full (stable) edge-to-edge height,
              // top-anchored, so it does NOT ride the overlay up as adjustResize shrinks
              // the window for the keyboard, while still reaching `bottom: 0` cleanly.
              keepFullHeightSheet && (Platform.OS !== 'android' || androidStayStillHeight > 0)
                ? {
                  position: 'absolute' as const,
                  top: 0,
                  left: 0,
                  right: 0,
                  height: Platform.OS === 'android'
                    ? androidStayStillHeight
                    : (windowHeight || currentOverlayHeight || measuredHeight),
                }
                : null,
            ]}
            pointerEvents="box-none"
          >
            {renderedSheetBody}
          </View>
        )}
      </View>
    </View>
  );
}

type ActionSheetListRowProps = {
  action: ActionSheetAction;
  localizedLabel: string;
  inFlatList: boolean;
  isMt5PlainPresentation: boolean;
  shouldRenderInlineActions: boolean;
  activeShowActionIcons: boolean;
  activeCompactText: boolean;
  wrapActionText: boolean;
  styles: ReturnType<typeof makeActionSheetStyles>;
  onPressInRow: (event: GestureResponderEvent) => void;
  onTouchMoveRow: (event: GestureResponderEvent) => void;
  handleActionRowPress: (actionPress?: () => void, deferCloseCommitForVisualHandoff?: boolean) => void;
};

const ActionSheetListRow = React.memo(function ActionSheetListRow({
  action,
  localizedLabel,
  inFlatList,
  isMt5PlainPresentation,
  shouldRenderInlineActions,
  activeShowActionIcons,
  activeCompactText,
  wrapActionText,
  styles,
  onPressInRow,
  onTouchMoveRow,
  handleActionRowPress,
}: ActionSheetListRowProps) {
  // A selected option represents the currently-active state, so it renders as
  // disabled (greyed, non-tappable) across every action sheet — you can't
  // re-select what's already active; you tap one of the other options.
  const isActiveDisabled = action.disabled || action.selected === true;

  // Muted rows look greyed-out like disabled rows in the UI, but remain tappable unless `isActiveDisabled` is true.
  const isVisuallyMuted = isActiveDisabled || action.muted === true;

  // Small non-scrolling MT5 plain menus that opt into `activateOnPressIn` can fire on the earliest `onTouchStart` event.
  const activateInlineActionOnTouchStart =
    isMt5PlainPresentation &&
    shouldRenderInlineActions &&
    action.activateOnPressIn === true &&
    !isActiveDisabled;

  const isIosScrollableListRow = Platform.OS === 'ios' && inFlatList;

  // Memoize row pressed/unpressed style arrays and text styles to eliminate per-press allocations.
  const rowBaseStyle = useMemo(
    () => [
      styles.action,
      wrapActionText && ACTION_SHEET_WRAP_PADDING_STYLE,
      isMt5PlainPresentation && styles.actionMt5Plain,
      action.danger && !isMt5PlainPresentation && styles.actionDanger,
      action.subtitle && styles.actionWithSubtitle,
      isActiveDisabled && (isMt5PlainPresentation ? styles.actionDisabledMt5Plain : styles.actionDisabled),
    ],
    [
      action.danger,
      action.subtitle,
      isActiveDisabled,
      isMt5PlainPresentation,
      styles.action,
      styles.actionDanger,
      styles.actionDisabled,
      styles.actionDisabledMt5Plain,
      styles.actionMt5Plain,
      styles.actionWithSubtitle,
      wrapActionText,
    ],
  );

  const rowPressedStyle = useMemo(
    () => [
      ...rowBaseStyle,
      isMt5PlainPresentation ? styles.actionPressedMt5Plain : styles.actionPressed,
    ],
    [isMt5PlainPresentation, rowBaseStyle, styles.actionPressed, styles.actionPressedMt5Plain],
  );

  const resolveRowStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => (pressed && !isActiveDisabled ? rowPressedStyle : rowBaseStyle),
    [isActiveDisabled, rowBaseStyle, rowPressedStyle],
  );

  const labelStyle = useMemo(
    () => [
      styles.actionText,
      isMt5PlainPresentation && styles.actionTextMt5Plain,
      activeCompactText && styles.actionTextCompact,
      action.danger
        ? styles.actionTextDanger
        : (isMt5PlainPresentation ? styles.actionTextNormalMt5Plain : styles.actionTextNormal),
      action.textColor && !isVisuallyMuted && { color: action.textColor },
      action.textFontWeight && !isVisuallyMuted && { fontWeight: action.textFontWeight },
      isVisuallyMuted && (
        isMt5PlainPresentation ? styles.actionTextDisabledMt5Plain : styles.actionTextDisabled
      ),
    ],
    [
      action.danger,
      action.textColor,
      action.textFontWeight,
      activeCompactText,
      isMt5PlainPresentation,
      isVisuallyMuted,
      styles.actionText,
      styles.actionTextCompact,
      styles.actionTextDanger,
      styles.actionTextDisabled,
      styles.actionTextDisabledMt5Plain,
      styles.actionTextMt5Plain,
      styles.actionTextNormal,
      styles.actionTextNormalMt5Plain,
    ],
  );

  const subtitleStyle = useMemo(
    () => [
      styles.actionSubtitle,
      activeCompactText && styles.actionSubtitleCompact,
      isVisuallyMuted && styles.actionTextDisabled,
    ],
    [activeCompactText, isVisuallyMuted, styles.actionSubtitle, styles.actionSubtitleCompact, styles.actionTextDisabled],
  );

  return (
    // Low-latency pressable row container with press highlight, danger tint, subtitle height, and disabled styling.
    <FastPressable
      latencyLabel={`actionSheet.${action.label}`}
      onPressIn={activateInlineActionOnTouchStart ? undefined : onPressInRow}
      onTouchMove={activateInlineActionOnTouchStart || isIosScrollableListRow ? undefined : onTouchMoveRow}
      onPress={isActiveDisabled ? undefined : () => handleActionRowPress(
        action.onPress,
        action.deferCloseCommitForVisualHandoff,
      )}
      activateOnPressIn={action.activateOnPressIn === true && !isActiveDisabled && !activateInlineActionOnTouchStart}
      activateOnTouchStart={activateInlineActionOnTouchStart}
      unstable_pressDelay={isIosScrollableListRow ? 95 : 0}
      disabled={isActiveDisabled}
      style={resolveRowStyle}
    >
      {/* Left-aligned row content: optional 24px leading icon slot + text column. */}
      <View style={styles.actionLeft}>
        {/* Render the leading icon when provided (unless hidden by `mt5Plain` without `showActionIcons`). */}
        {action.icon && (!isMt5PlainPresentation || activeShowActionIcons) ? (
          <View style={styles.iconWrap}>{action.icon}</View>
        ) : null}

        {/* Text column holding the primary localized label and optional secondary subtitle. */}
        <View style={styles.actionTextBlock}>
          <Text
            style={labelStyle}
            numberOfLines={wrapActionText ? undefined : 1}
          >
            {localizedLabel}
          </Text>

          {/* Optional secondary subtitle line below the main label (e.g., full currency pair description). */}
          {action.subtitle ? (
            <Text
              style={subtitleStyle}
              numberOfLines={wrapActionText ? undefined : 1}
            >
              {action.subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Optional trailing MT5-style checkbox for boolean toggle rows (e.g., Chart settings). */}
      {typeof action.checked === 'boolean' ? (
        <View
          style={[
            styles.actionCheckbox,
            action.checked ? styles.actionCheckboxChecked : styles.actionCheckboxUnchecked,
          ]}
        >
          {action.checked ? (
            <Ionicons name="checkmark" size={14} color="#FFFFFF" />
          ) : null}
        </View>
      ) : null}
    </FastPressable>
  );
});

type ActionSheetTimeframeButtonProps = {
  action: ActionSheetAction;
  localizedLabel: string;
  styles: ReturnType<typeof makeActionSheetStyles>;
  recordActionRowPressStart: (event: GestureResponderEvent) => void;
  recordActionRowPressMove: (event: GestureResponderEvent) => void;
  handleActionRowPress: (actionPress?: () => void, deferCloseCommitForVisualHandoff?: boolean) => void;
};

const ActionSheetTimeframeButton = React.memo(function ActionSheetTimeframeButton({
  action,
  localizedLabel,
  styles,
  recordActionRowPressStart,
  recordActionRowPressMove,
  handleActionRowPress,
}: ActionSheetTimeframeButtonProps) {
  const isSelected = action.selected === true;
  const isDisabled = action.disabled || isSelected;

  const baseButtonStyle = useMemo(
    () => [
      styles.timeframeGridAction,
      isSelected && styles.timeframeGridActionSelected,
      action.disabled && styles.timeframeGridActionDisabled,
    ],
    [action.disabled, isSelected, styles.timeframeGridAction, styles.timeframeGridActionDisabled, styles.timeframeGridActionSelected],
  );

  const pressedButtonStyle = useMemo(
    () => [...baseButtonStyle, styles.timeframeGridActionPressed],
    [baseButtonStyle, styles.timeframeGridActionPressed],
  );

  const resolveButtonStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => (pressed && !isDisabled ? pressedButtonStyle : baseButtonStyle),
    [baseButtonStyle, isDisabled, pressedButtonStyle],
  );

  const textStyle = useMemo(
    () => [
      styles.timeframeGridText,
      isSelected && styles.timeframeGridTextSelected,
      action.disabled && styles.timeframeGridTextDisabled,
    ],
    [action.disabled, isSelected, styles.timeframeGridText, styles.timeframeGridTextDisabled, styles.timeframeGridTextSelected],
  );

  return (
    <FastPressable
      latencyLabel={`actionSheet.timeframe.${action.label}`}
      onPressIn={recordActionRowPressStart}
      onTouchMove={recordActionRowPressMove}
      onPress={isDisabled ? undefined : () => handleActionRowPress(
        action.onPress,
        action.deferCloseCommitForVisualHandoff,
      )}
      activateOnPressIn={action.activateOnPressIn === true && !isDisabled}
      disabled={isDisabled}
      style={resolveButtonStyle}
    >
      <Text
        style={textStyle}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
      >
        {localizedLabel}
      </Text>
    </FastPressable>
  );
});
