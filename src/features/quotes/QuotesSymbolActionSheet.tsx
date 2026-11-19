// =============================================================================
// FILE: QuotesSymbolActionSheet.tsx
//
// The bottom sheet that opens when the user taps or long-presses a row on the Quotes screen. It
// lists the symbol options, for example New Order, Chart, Properties and Market Statistics. It
// belongs to Quotes only: it does not use the app's shared options sheet or the shared UI store,
// so other screens cannot slow it down. Parts, in order:
// 1. A tiny store (current sheet, revision number, open or closed) with present and hide
//    functions. QuotesScreen.tsx calls these.
// 2. Small functions that set and animate the sheet on the UI thread (with the Reanimated
//    library), so the motion stays smooth even while JavaScript is busy with live prices.
// 3. QuotesSymbolActionSheetHost: the component that draws the sheet. It is mounted once in the
//    tabs layout and stays mounted; it only shows what the store says.
// 4. Local styles. The look itself (colors, rows, title) comes from the shared sheet styles.
// =============================================================================

// Imports: React hooks, React Native parts, Reanimated (animations that run on the UI thread),
// safe-area sizes, the theme, the fast button and the shared sheet look.
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Reanimated, {
  cancelAnimation,
  Easing as ReanimatedEasing,
  executeOnUIRuntimeSync,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDeferredThemeMode, useThemeModeState } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { makeActionSheetStyles } from '../../ui/components/ActionSheet/styles';
import { GDark, GLight } from '../../ui/theme/glass';

// One option row:
// - label: the text; selected: the current choice (shown turned off); danger: shown in red
// - disabled: cannot be tapped; activateOnPressIn: reacts as soon as the finger touches it
// - onPress: what the option does
export type QuotesSymbolActionSheetAction = Readonly<{
  label: string;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  activateOnPressIn?: boolean;
  onPress?: () => void;
}>;

// Everything one sheet needs: the title, a text that changes whenever anything shown changes (used
// for the row keys), the option rows, and a function called after the sheet has closed.
export type QuotesSymbolActionSheetConfig = Readonly<{
  title: string;
  visualKey: string;
  actions: readonly QuotesSymbolActionSheetAction[];
  onClose?: () => void;
}>;

// The store's current state: which sheet, a revision number that grows on every open and close,
// and whether it is open.
type QuotesSymbolActionSheetSnapshot = Readonly<{
  config: QuotesSymbolActionSheetConfig | null;
  revision: number;
  visible: boolean;
}>;

// Animation times: the dark backdrop fades in in 170 ms, the sheet slides up in 195 ms, and
// closing takes 150 ms.
const QUOTES_SHEET_OPEN_BACKDROP_MS = 170;
const QUOTES_SHEET_OPEN_SURFACE_MS = 195;
const QUOTES_SHEET_CLOSE_MS = 150;

// Sizes used to work out the sheet's height: the title, each option row, and the space under them.
const QUOTES_SHEET_TITLE_HEIGHT = 64;
const QUOTES_SHEET_ROW_HEIGHT = 47;
const QUOTES_SHEET_ACTIONS_BOTTOM_PADDING = 8;

// The tiny store: who is listening, and the current state (closed at start).
const listeners = new Set<() => void>();

let snapshot: QuotesSymbolActionSheetSnapshot = Object.freeze({
  config: null,
  revision: 0,
  visible: false,
});

// Saves a new state (frozen, so nobody can change it later) and tells every listener.
const publishSnapshot = (next: QuotesSymbolActionSheetSnapshot) => {
  snapshot = Object.freeze(next);
  listeners.forEach((listener) => listener());
};

// Adds a listener. Returns a function that removes it again.
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Returns the current state.
const getSnapshot = () => snapshot;

// Marks the sheet as closed, but only if the same sheet (same revision) is still open. Then it
// tells the screen through the sheet's close function. Returns true when it closed.
const commitHidden = (revision: number) => {
  const current = snapshot;

  // Already closed, or a newer sheet has opened since: do nothing.
  if (!current.visible || current.revision !== revision) {
    return false;
  }

  publishSnapshot({
    config: null,
    revision: current.revision + 1,
    visible: false,
  });

  // Tell the screen that the sheet is closed.
  current.config?.onClose?.();

  return true;
};

// Opens the sheet with the given options, in the same moment it is called (no waiting).
export function presentQuotesSymbolActionSheet(config: QuotesSymbolActionSheetConfig) {
  publishSnapshot({
    config,
    revision: snapshot.revision + 1,
    visible: true,
  });
}

// Closes the sheet at once, without animation. Returns false when nothing was open.
export function hideQuotesSymbolActionSheet() {
  if (!snapshot.visible) {
    return false;
  }

  return commitHidden(snapshot.revision);
}

// Puts the sheet in its hidden position at once: everything invisible and the sheet moved down
// below the screen.
const writeHiddenValuesOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  entryTranslateY: number,
) => {
  // Runs the small function below on the UI thread and waits until it is done. The 'worklet' line
  // marks a function that is allowed to run there.
  executeOnUIRuntimeSync((
    host: SharedValue<number>,
    backdrop: SharedValue<number>,
    sheet: SharedValue<number>,
    entryY: number,
  ) => {
    'worklet';

    // Stop any running animation first.
    cancelAnimation(host);
    cancelAnimation(backdrop);
    cancelAnimation(sheet);

    // Hidden values: no host, no backdrop, sheet below the screen.
    host.value = 0;
    backdrop.value = 0;
    sheet.value = entryY;
  })(hostOpacity, backdropOpacity, sheetTranslateY, entryTranslateY);
};

// Starts the opening animation on the UI thread.
const startOpenAnimationOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  entryTranslateY: number,
  reduceMotion: boolean,
) => {
  executeOnUIRuntimeSync((
    host: SharedValue<number>,
    backdrop: SharedValue<number>,
    sheet: SharedValue<number>,
    entryY: number,
    motionReduced: boolean,
  ) => {
    'worklet';

    // Stop any running animation and show the host at once.
    cancelAnimation(host);
    cancelAnimation(backdrop);
    cancelAnimation(sheet);
    host.value = 1;

    // The user asked the phone for less motion: show the backdrop and the sheet at once.
    if (motionReduced) {
      backdrop.value = 1;
      sheet.value = 0;
      return;
    }

    // Start from hidden...
    backdrop.value = 0;
    sheet.value = entryY;

    // ...fade the backdrop in...
    backdrop.value = withTiming(1, {
      duration: QUOTES_SHEET_OPEN_BACKDROP_MS,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });

    // ...and slide the sheet up into place.
    sheet.value = withTiming(0, {
      duration: QUOTES_SHEET_OPEN_SURFACE_MS,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });
  })(hostOpacity, backdropOpacity, sheetTranslateY, entryTranslateY, reduceMotion);
};

// Starts the closing animation on the UI thread. The host stays visible until the close is
// committed in JavaScript after the animation.
const startCloseAnimationOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  entryTranslateY: number,
  reduceMotion: boolean,
) => {
  executeOnUIRuntimeSync((
    host: SharedValue<number>,
    backdrop: SharedValue<number>,
    sheet: SharedValue<number>,
    entryY: number,
    motionReduced: boolean,
  ) => {
    'worklet';

    // Stop any running animation.
    cancelAnimation(host);
    cancelAnimation(backdrop);
    cancelAnimation(sheet);

    // Less motion wanted: hide everything at once.
    if (motionReduced) {
      host.value = 0;
      backdrop.value = 0;
      sheet.value = entryY;

      return;
    }

    // Fade the backdrop out and slide the sheet down, both in 150 ms.
    backdrop.value = withTiming(0, {
      duration: QUOTES_SHEET_CLOSE_MS,
      easing: ReanimatedEasing.in(ReanimatedEasing.quad),
    });

    sheet.value = withTiming(entryY, {
      duration: QUOTES_SHEET_CLOSE_MS,
      easing: ReanimatedEasing.in(ReanimatedEasing.quad),
    });
  })(hostOpacity, backdropOpacity, sheetTranslateY, entryTranslateY, reduceMotion);
};

// The component that draws the sheet. It is mounted once in the tabs layout and stays mounted.
// memo = skip redrawing when the props did not change (it has none).
/**
 * Quotes owns this host end-to-end. It deliberately bypasses the shared UI
 * store, shared sheet component, and retained-host visual controller.
 */
export const QuotesSymbolActionSheetHost = memo(function QuotesSymbolActionSheetHost() {
  // Reads the store and redraws when it changes. useSyncExternalStore = connects a component to a
  // store that lives outside React.
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const config = current.config;

  // Theme: while the sheet is open, the current theme; while closed, a copy that changes 140 ms
  // later, so a theme switch elsewhere does not make the hidden sheet work right away.
  const deferredThemeMode = useDeferredThemeMode(140);
  const themeMode = useThemeModeState(
    useCallback(
      (state) => (current.visible ? state.themeMode : deferredThemeMode),
      [current.visible, deferredThemeMode],
    ),
  );

  // Theme colors.
  const isDark = themeMode === 'dark';
  const T = isDark ? GDark : GLight;

  // Space taken by the phone's home bar, and the screen height.
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  // The shared sheet look, built for the current theme. useMemo = remembers a calculated value and
  // only recalculates when the listed inputs change.
  const styles = useMemo(() => makeActionSheetStyles(T, isDark), [T, isDark]);

  // The phone's "reduce motion" setting.
  const [reduceMotion, setReduceMotion] = useState(false);

  // The timer that finishes a close after its animation. useRef = a box that keeps a value between
  // redraws without causing a redraw.
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // True once the hidden position was written, so it is not written again on every redraw.
  const hasWrittenHiddenRef = useRef(false);

  // Animation values that the UI thread can read and change: how visible the host is, how visible
  // the backdrop is, and how far down the sheet is (it starts a full screen below).
  const hostOpacity = useSharedValue(0);
  const backdropOpacity = useSharedValue(0);
  const sheetTranslateY = useSharedValue(windowHeight);

  // How far below its place the sheet starts: its own height (title, rows, bottom space and home
  // bar), but never more than 72% of the screen.
  const actionCount = config?.actions.length ?? 0;
  const entryTranslateY = Math.min(
    windowHeight * 0.72,
    QUOTES_SHEET_TITLE_HEIGHT
      + actionCount * QUOTES_SHEET_ROW_HEIGHT
      + QUOTES_SHEET_ACTIONS_BOTTOM_PADDING
      + Math.max(insets.bottom, 8),
  );

  // Stops the close timer, if one is waiting. useCallback = keeps the same function between
  // redraws.
  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  // Follow the "reduce motion" setting: ask once, then listen for changes. useEffect = runs after
  // the screen is drawn; the function it returns cleans up.
  useEffect(() => {
    // False after the host is removed, so a late answer is ignored.
    let mounted = true;

    // Ask once for the current setting.
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) {
        setReduceMotion(enabled);
      }
    });

    // Then listen for changes; the cleanup stops listening.
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  // Show or hide the sheet whenever the store changes. useLayoutEffect is like useEffect but runs
  // before the frame is painted, so the first frame already has the right position.
  useLayoutEffect(() => {
    // A new state wins over a close that is still waiting.
    clearCloseTimer();

    // Closed: write the hidden position, only once.
    if (!current.visible || !config) {
      if (!hasWrittenHiddenRef.current) {
        hasWrittenHiddenRef.current = true;
        writeHiddenValuesOnUI(
          hostOpacity,
          backdropOpacity,
          sheetTranslateY,
          entryTranslateY,
        );
      }

      return;
    }

    // Open (or a new sheet): play the opening animation.
    hasWrittenHiddenRef.current = false;
    startOpenAnimationOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      entryTranslateY,
      reduceMotion,
    );

  // It runs again for every new revision, so a new sheet always animates in.
  }, [
    backdropOpacity,
    clearCloseTimer,
    config,
    current.revision,
    current.visible,
    entryTranslateY,
    hostOpacity,
    reduceMotion,
    sheetTranslateY,
  ]);

  // When the host is removed, stop the close timer.
  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  // Closes with an animation (tap on the backdrop, or the Back button).
  const finishAnimatedClose = useCallback(() => {
    // Already closed: nothing to do.
    if (!current.visible) {
      return;
    }

    // Remember which sheet is closing, then start the animation.
    const revision = current.revision;
    clearCloseTimer();
    startCloseAnimationOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      entryTranslateY,
      reduceMotion,
    );

    // No animation: mark it closed now.
    if (reduceMotion) {
      commitHidden(revision);
      return;
    }

    // Mark it closed when the 150 ms animation has finished.
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      commitHidden(revision);
    }, QUOTES_SHEET_CLOSE_MS);

  // The values the close function uses.
  }, [
    backdropOpacity,
    clearCloseTimer,
    current.revision,
    current.visible,
    entryTranslateY,
    hostOpacity,
    reduceMotion,
    sheetTranslateY,
  ]);

  // Android back button: while the sheet is open, close it and report the press as handled. While
  // closed, return false so the screen behind handles the press.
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

  // Hides the sheet at once, with no animation.
  const hideImmediately = useCallback(() => {
    writeHiddenValuesOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      entryTranslateY,
    );
  }, [backdropOpacity, entryTranslateY, hostOpacity, sheetTranslateY]);

  // An option was tapped.
  const runAction = useCallback((action: QuotesSymbolActionSheetAction) => {
    // Turned-off or already-selected options, or a closed sheet: ignore.
    if (action.disabled || action.selected || !current.visible) {
      return;
    }

    // Hide the sheet at once, so the next screen is not covered by a sliding sheet.
    const revision = current.revision;
    clearCloseTimer();
    hideImmediately();

    // Run the option. Even if it fails, the sheet is marked closed afterwards.
    try {
      action.onPress?.();
    } finally {
      commitHidden(revision);
    }
  }, [clearCloseTimer, current.revision, current.visible, hideImmediately]);

  // Styles that follow the animation values on the UI thread:
  // host visibility, backdrop visibility and the sheet's slide.
  const hostStyle = useAnimatedStyle(() => ({
    opacity: hostOpacity.value,
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  return (
    // The outer layer over the whole screen. When closed it ignores touches, is hidden from screen
    // readers and is fully see-through. When open, screen readers treat it as a modal window.
    <View
      pointerEvents={current.visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!current.visible}
      accessibilityViewIsModal={current.visible}
      importantForAccessibility={current.visible ? 'auto' : 'no-hide-descendants'}
      style={[localStyles.host, current.visible ? null : localStyles.hiddenHost]}
      testID="quotes-symbol-action-sheet-host"
    >
      {/* The animated layer that fades the whole sheet in and out. */}
      <Reanimated.View
        pointerEvents={current.visible ? 'box-none' : 'none'}
        style={[localStyles.animatedHost, hostStyle]}
      >
        {/* The dark backdrop. Tapping it closes the sheet. */}
        <Reanimated.View style={[StyleSheet.absoluteFillObject, backdropStyle]}>
          <FastPressable
            accessibilityLabel="Close symbol actions"
            activateOnPressIn
            latencyLabel="quotes.symbolSheet.backdrop.close"
            onPress={finishAnimatedClose}
            style={[StyleSheet.absoluteFillObject, styles.backdropMt5Plain]}
          />
        </Reanimated.View>

        {/* The sheet panel at the bottom, with space for the home bar. It slides up and down. */}
        <Reanimated.View
          pointerEvents={current.visible ? 'auto' : 'none'}
          style={[
            localStyles.sheetPosition,
            styles.sheet,
            styles.sheetMt5Plain,
            { paddingBottom: Math.max(insets.bottom, 8) },
            sheetStyle,
          ]}
        >
          {/* Content only when a sheet is set. */}
          {config ? (
            <>
              {/* The title, for example "EURUSD: Euro vs US Dollar", on at most two lines. */}
              <View style={[styles.titleContainer, styles.titleContainerMt5Plain]}>
                <Text
                  numberOfLines={2}
                  style={[styles.titlePrefix, styles.titlePrefixMt5Plain, styles.titleTextMt5Plain]}
                >
                  {config.title}
                </Text>
              </View>

              {/* The option rows. */}
              <View style={styles.actionsContentMt5Plain}>
                {config.actions.map((action, index) => {
                  // A selected option (the current view mode) is shown as turned off.
                  const disabled = action.disabled === true || action.selected === true;

                  return (
                    // One option button. It reacts on touch-down when the option asks for it and
                    // is not turned off. The timing label lets the app measure how fast the tap is
                    // handled.
                    <FastPressable
                      key={`${config.visualKey}:${action.label}:${index}`}
                      accessibilityRole="button"
                      accessibilityState={{ disabled, selected: action.selected === true }}
                      activateOnPressIn={action.activateOnPressIn === true && !disabled}
                      disabled={disabled}
                      latencyLabel={`quotes.symbolSheet.${action.label}`}
                      onPress={() => runAction(action)}

                      // Pressed and turned-off looks.
                      style={({ pressed }) => [
                        styles.action,
                        styles.actionMt5Plain,
                        pressed && !disabled && styles.actionPressedMt5Plain,
                        disabled && styles.actionDisabledMt5Plain,
                      ]}
                    >
                      {/* The option text: red for a dangerous option (Hide), grey when turned off. */}
                      <View style={styles.actionLeft}>
                        <View style={styles.actionTextBlock}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.actionText,
                              styles.actionTextMt5Plain,
                              action.danger
                                ? styles.actionTextDanger
                                : styles.actionTextNormalMt5Plain,
                              disabled && styles.actionTextDisabledMt5Plain,
                            ]}
                          >
                            {action.label}
                          </Text>
                        </View>
                      </View>
                    </FastPressable>
                  );
                })}
              </View>
            </>
          ) : null}
        </Reanimated.View>
      </Reanimated.View>
    </View>
  );
});

// Styles that belong only to this sheet.
const localStyles = StyleSheet.create({
  // The animated layer fills the host.
  animatedHost: {
    ...StyleSheet.absoluteFillObject,
  },

  hiddenHost: {
    // React owns this non-animated visibility barrier. Even if an interrupted
    // UI-thread animation restores stale child opacity after logical close,
    // no backdrop or sheet pixel can escape this transparent parent.
    opacity: 0,
  },

  // The host covers the whole screen and sits above everything else.
  host: {
    ...StyleSheet.absoluteFillObject,
    elevation: 10000,
    zIndex: 10000,
  },

  // The sheet is pinned to the bottom edge, full width.
  sheetPosition: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
});
