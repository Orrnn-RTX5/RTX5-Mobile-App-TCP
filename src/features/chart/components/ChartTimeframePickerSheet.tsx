// =============================================================================
// FILE: ChartTimeframePickerSheet.tsx
//
// The timeframe picker: a centered card over a dark background with buttons for each timeframe,
// grouped as Minutes (M1, M5, M15, M30), Hours (H1, H4) and Days (D1, W1, MN). A timeframe is the
// time each candle covers (M1 = 1 minute, H4 = 4 hours, D1 = 1 day, W1 = 1 week, MN = 1 month).
// The user opens it from the timeframe button of the chart toolbar. The current timeframe is
// highlighted; tapping another one switches the chart. For speed the overlay is always mounted
// under the chart and only made visible or hidden. A small controller
// (chartTimeframePickerController) shows or hides it by changing the native view directly, so
// opening it does not make the big Chart screen redraw. Used by the native Chart screen and the
// Chart properties screen in Settings. Main pieces, in order: types, the timeframe groups, a
// helper that builds the same choices as bottom sheet rows, the overlay component, and its styles.
// =============================================================================

// Imports: the fast button, React hooks, the Android back button, and the picker controller.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  chartTimeframePickerController,
  type ChartTimeframePickerController,
  useChartTimeframePickerVisible,
} from '../chartTimeframePickerController';
import { normalizeTimeframeStrict } from '../../../domain/candles/core/timeframeUtils';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';

// One group of timeframes with its title.
type TimeframePickerGroup = {
  title: string;
  options: readonly string[];
};

// One row for a bottom sheet list: label, small text under it, selected / disabled and the tap
// action.
type TimeframePickerActionSheetAction = {
  label: string;
  subtitle?: string;
  selected?: boolean;
  disabled?: boolean;
  activateOnPressIn?: boolean;
  onPress?: () => void;
};

// Input for building the rows: the current timeframe, the timeframes the server supports, and what
// to do when one is chosen.
type CreateTimeframePickerActionSheetActionsOptions = {
  activeTimeframe: string;
  supportedTimeframes: readonly string[];
  onSelect: (timeframe: string) => void;
};

// Props of the overlay: the controller (a shared default one when not given), current and
// supported timeframes, colors, theme and the choose callback.
type ChartTimeframePickerOverlayProps = {
  controller?: ChartTimeframePickerController;
  activeTimeframe: string;
  supportedTimeframes: readonly string[];
  accentColor: string;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  onSelect: (timeframe: string) => void;
};

// Card color in dark mode.
const CHART_DARK_PANEL_BACKGROUND = '#1E1E1E';

// Native-driver entrance and exit timings matching the smooth One-Click modal fade feel
// across both Android and 60/120Hz iOS ProMotion without Modal mount lag or worklets.
const TIMEFRAME_PICKER_OPEN_BACKDROP_DURATION_MS = 200;
const TIMEFRAME_PICKER_OPEN_CARD_DURATION_MS = 215;
const TIMEFRAME_PICKER_CLOSE_DURATION_MS = 150;
const TIMEFRAME_PICKER_CARD_HIDDEN_SCALE = 0.95;
const TIMEFRAME_PICKER_CARD_HIDDEN_TRANSLATE_Y = 6;
const TIMEFRAME_PICKER_BACKDROP_OPEN_GUARD_MS = 80;

// The three groups of timeframes in the order they appear in the picker.
/**
 * Categorizes the available chart timeframes into Minutes, Hours, and Days for organized rendering in the picker.
 */
export const TIMEFRAME_PICKER_GROUPS: readonly TimeframePickerGroup[] = [
  {
    // Short-term intraday timeframes (1 minute to 30 minutes)
    title: 'Minutes',
    options: ['M1', 'M5', 'M15', 'M30'],
  },
  {
    // Medium-term intraday timeframes (1 hour to 4 hours)
    title: 'Hours',
    options: ['H1', 'H4'],
  },
  {
    // Long-term macro timeframes (Daily, Weekly, Monthly)
    title: 'Days',
    options: ['D1', 'W1', 'MN'],
  },
];

const normalizeSupportedTimeframeSet = (supportedTimeframes: readonly string[]): Set<string> =>
  new Set(supportedTimeframes.map((tf) => normalizeTimeframeStrict(tf) ?? tf));

/**
 * Turns the timeframe groups into rows for a bottom sheet list. Unsupported timeframes are shown
 * but disabled; the current one is marked "Current".
 */
export function createTimeframePickerActionSheetActions({
  activeTimeframe,
  supportedTimeframes,
  onSelect,
}: CreateTimeframePickerActionSheetActionsOptions): TimeframePickerActionSheetAction[] {
  // A set makes "is this timeframe supported?" a fast check.
  const supportedSet = normalizeSupportedTimeframeSet(supportedTimeframes);
  const normalizedActiveTimeframe = normalizeTimeframeStrict(activeTimeframe) ?? activeTimeframe;

  // Go through every group and every timeframe in it, making one flat list of rows.
  return TIMEFRAME_PICKER_GROUPS.flatMap((group) =>
    group.options.map((timeframe) => {
      const supported = supportedSet.has(timeframe);

      // The row is the current timeframe of the chart.
      const active = supported && timeframe === normalizedActiveTimeframe;

      return {
        label: timeframe,
        subtitle: active ? 'Current' : group.title,
        selected: active,
        disabled: !supported,

        // The grid is non-scrollable and compact, so taps should commit immediately.
        activateOnPressIn: true,

        // Only supported, not-current timeframes do something when tapped.
        onPress: supported && !active ? () => onSelect(timeframe) : undefined,
      };
    }),
  );
}

// The always-mounted timeframe picker overlay (see the file note above). memo = skip redrawing
// when the props did not change.
/**
 * Retained centered timeframe grid. Stays mounted under the chart so open/close
 * is a native opacity flip — never a mount of this tree, and never a
 * ChartScreen setState on the open path.
 */
export const ChartTimeframePickerOverlay = memo(function ChartTimeframePickerOverlay({
  controller = chartTimeframePickerController,
  activeTimeframe,
  supportedTimeframes,
  accentColor,
  isDark,
  textColor,
  mutedColor,
  onSelect,
}: ChartTimeframePickerOverlayProps) {
  // Whether the controller says the picker is open. Changing it redraws this overlay only.
  const visible = useChartTimeframePickerVisible(controller);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const cardMaxHeight = Math.max(180, windowHeight - insets.top - insets.bottom - 24);

  // Link to the outer view so the controller can flip touch handling immediately without waiting
  // for React. Native-driver Animated values drive the smooth fade and subtle scale settle on
  // both Android and iOS without Reanimated worklets or native modal window overhead.
  const hostRef = useRef<View>(null);
  const backdropOpacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const cardProgress = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const activeAnimationRef = useRef<Animated.CompositeAnimation | null>(null);
  const lastAppliedVisibleRef = useRef<boolean | null>(null);
  const animationTokenRef = useRef(0);
  const openedAtRef = useRef(0);

  // Fast lookup of supported timeframes, rebuilt only when the list changes. useMemo = remembers a
  // calculated value and only recalculates when the listed inputs change.
  const supportedSet = useMemo(
    () => normalizeSupportedTimeframeSet(supportedTimeframes),
    [supportedTimeframes],
  );
  const normalizedActiveTimeframe = normalizeTimeframeStrict(activeTimeframe) ?? activeTimeframe;

  // Styles built from the current colors and theme.
  const styles = useMemo(
    () => makeTimeframePickerStyles({ accentColor, isDark, textColor, mutedColor }),
    [accentColor, isDark, mutedColor, textColor],
  );

  // Interpolated native-driver transform + opacity for the centered card.
  const cardAnimatedStyle = useMemo(
    () => ({
      opacity: cardProgress,
      transform: [
        {
          translateY: cardProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [TIMEFRAME_PICKER_CARD_HIDDEN_TRANSLATE_Y, 0],
          }),
        },
        {
          scale: cardProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [TIMEFRAME_PICKER_CARD_HIDDEN_SCALE, 1],
          }),
        },
      ],
    }),
    [cardProgress],
  );

  // Shows or hides the overlay immediately on the native touch layer and drives a smooth
  // native-driver fade + subtle scale settle on open/close (snapping immediately on initial
  // registration, app suspend, or resume sync so no animation ever runs in the background).
  const applyVisibility = useCallback((isVisible: boolean, immediate: boolean) => {
    const previousVisible = lastAppliedVisibleRef.current;
    lastAppliedVisibleRef.current = isVisible;

    // Avoid stamping RN 0.88 Fabric `nativeProps_DEPRECATED` on initial hidden
    // mount or redundant hidden->hidden snaps (`RTX5-MOBILE-3X`); JSX already
    // renders `pointerEvents="none"` while closed.
    if (previousVisible !== null || isVisible) {
      if (previousVisible !== isVisible || isVisible) {
        try {
          hostRef.current?.setNativeProps({
            pointerEvents: isVisible ? 'auto' : 'none',
          });
        } catch {
          // Ignore transient detached Fabric ShadowNode writes.
        }
      }
    }

    if (isVisible) {
      openedAtRef.current = Date.now();
    }

    activeAnimationRef.current?.stop();
    activeAnimationRef.current = null;
    animationTokenRef.current += 1;
    const token = animationTokenRef.current;

    if (immediate || previousVisible === null) {
      backdropOpacity.setValue(isVisible ? 1 : 0);
      cardProgress.setValue(isVisible ? 1 : 0);
      return;
    }

    if (previousVisible === isVisible) {
      return;
    }

    const nextAnimation = isVisible
      ? Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: TIMEFRAME_PICKER_OPEN_BACKDROP_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(cardProgress, {
            toValue: 1,
            duration: TIMEFRAME_PICKER_OPEN_CARD_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ])
      : Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 0,
            duration: TIMEFRAME_PICKER_CLOSE_DURATION_MS,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(cardProgress, {
            toValue: 0,
            duration: TIMEFRAME_PICKER_CLOSE_DURATION_MS,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
        ]);

    activeAnimationRef.current = nextAnimation;
    nextAnimation.start(({ finished }) => {
      if (finished && animationTokenRef.current === token) {
        activeAnimationRef.current = null;
      }
    });
  }, [backdropOpacity, cardProgress]);

  const applyVisibilityNow = useCallback((isVisible: boolean) => {
    applyVisibility(isVisible, false);
  }, [applyVisibility]);

  // Give the function above to the controller when the overlay appears, and take it back when the
  // overlay goes away (the register call returns the "take back" function). useLayoutEffect = runs
  // right after layout, before the screen is painted.
  useLayoutEffect(
    () => controller.registerApplier(applyVisibilityNow),
    [applyVisibilityNow, controller],
  );

  // Stop any running native-driver animation cleanly if the overlay ever unmounts.
  useEffect(() => () => {
    activeAnimationRef.current?.stop();
    activeAnimationRef.current = null;
  }, []);

  // Dismiss on iOS/Android suspend and re-sync native pointerEvents on resume so the
  // full-screen backdrop can never wedge over the chart after an OS interruption.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      if (controller.getSnapshot().visible) {
        controller.hide();
      }
      applyVisibility(false, true);
      return;
    }
    applyVisibility(controller.getSnapshot().visible, true);
  }), [applyVisibility, controller]);

  // While the picker is open, the Android back button closes it instead of leaving the screen.
  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up.
  useEffect(() => {
    // Picker closed: no need to catch the back button.
    if (!visible) {
      return undefined;
    }

    // Close the picker and tell Android the back press is handled.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      controller.hide();
      return true;
    });

    // Stop listening when the picker closes or the overlay goes away.
    return () => subscription.remove();
  }, [controller, visible]);

  // Closes the picker (used by a tap on the dark background). Guards against accidental
  // double-touch dismissal in the first 80ms of opening.
  const handleClose = useCallback(() => {
    if (Date.now() - openedAtRef.current < TIMEFRAME_PICKER_BACKDROP_OPEN_GUARD_MS) {
      return;
    }
    controller.hide();
  }, [controller]);

  return (
    // Full-screen overlay: transparent touch host containing an animated dimmed backdrop and the
    // smoothly fading/scaling centered card. Hidden overlays ignore all touches.
    <View
      ref={hostRef}

      // Keep this as a real native view so it can be changed directly (Android may merge it away).
      collapsable={false}
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityElementsHidden={Platform.OS === 'ios' ? !visible : undefined}
      importantForAccessibility={visible ? 'yes' : 'no-hide-descendants'}
      style={styles.overlay}
    >
      {/* Dimmed backdrop faded smoothly on the native UI thread. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.backdropLayer, { opacity: backdropOpacity }]}
      />

      {/* Invisible button over the whole background: a tap outside the card closes the picker. */}
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPress={handleClose}
        activateOnPressIn

        // Name used when the app measures how fast taps react.
        latencyLabel="chart.timeframePicker.backdrop"
        unstable_pressDelay={0}
      />

      {/* The card with one block per group, capped to safe-area window height and scrollable in landscape/Dynamic Type. */}
      <View
        pointerEvents="box-none"
        style={{
          width: '100%',
          alignItems: 'center',
          justifyContent: 'center',
          paddingTop: Math.max(12, insets.top + 8),
          paddingBottom: Math.max(12, insets.bottom + 8),
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <Animated.View style={[styles.card, { maxHeight: cardMaxHeight }, cardAnimatedStyle]}>
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
          >
            {TIMEFRAME_PICKER_GROUPS.map((group) => {
              // Only show timeframes the server supports. A group with none left is not shown at all.
              const options = group.options.filter((timeframe) => supportedSet.has(timeframe));
              if (options.length === 0) return null;

              return (
                // Group title (Minutes, Hours, Days) and a centered, wrapping grid of timeframe
                // buttons.
                <View key={group.title} style={styles.group}>
                  <Text style={styles.groupTitle}>{group.title}</Text>
                  <View style={styles.optionGrid}>
                    {options.map((timeframe) => {
                      // The current timeframe gets the accent color and cannot be tapped.
                      const active = timeframe === normalizedActiveTimeframe;

                      return (
                        <Pressable
                          key={timeframe}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}

                          // Normal, current (filled) or pressed (highlighted border) look.
                          style={({ pressed }) => [
                            styles.option,
                            active && styles.optionActive,
                            pressed && !active && styles.optionPressed,
                          ]}

                          // Choose this timeframe. The choice happens on the first touch for speed.
                          onPress={active ? undefined : () => onSelect(timeframe)}
                          activateOnPressIn={!active && Platform.OS !== 'ios'}
                          disabled={active}
                          latencyLabel={`chart.timeframePicker.${timeframe}`}
                          unstable_pressDelay={0}
                        >
                          {/* The timeframe name, white on the current one. */}
                          <Text style={[styles.optionText, active && styles.optionTextActive]}>{timeframe}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </Animated.View>
      </View>
    </View>
  );
});

// Builds the picker styles from the accent color, theme and text colors.
const makeTimeframePickerStyles = ({
  accentColor,
  isDark,
  textColor,
  mutedColor,
}: {
  accentColor: string;
  isDark: boolean;
  textColor: string;
  mutedColor: string;
}) => StyleSheet.create({
  // Full-screen touch host that centers the card; the backdrop layer inside fades smoothly.
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 80,

    // No `elevation` here: on Android, elevation on a translucent fullscreen
    // view makes HWUI cast real spot/ambient shadows that show through the
    // dim as a large gray rectangle over the chart. Sibling order + zIndex
    // already keep this overlay on top.
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },

  // Theme-matched dimmed backdrop driven by native Animated opacity.
  backdropLayer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: isDark ? 'rgba(0,0,0,0.58)' : 'rgba(15,23,42,0.36)',
  },

  // The card: rounded, thin border, white or dark gray, and no shadow at all.
  card: {
    width: '90%',
    maxWidth: 366,
    borderRadius: 12,
    paddingTop: 18,
    paddingHorizontal: 20,
    paddingBottom: 20,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)',
    backgroundColor: isDark ? CHART_DARK_PANEL_BACKGROUND : '#FFFFFF',
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  // Space under each group.
  group: {
    alignItems: 'center',
    marginBottom: 18,
  },

  // Bold, centered group title.
  groupTitle: {
    color: textColor,
    fontSize: FONT_SIZE.xl,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.uiSemibold,
    textAlign: 'center',
    marginBottom: 14,
  },

  // Buttons in rows that wrap, centered, with even gaps.
  optionGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 14,
  },

  // One timeframe button: small rounded box with a light gray (or faint white) background.
  option: {
    minWidth: 54,
    minHeight: 38,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(148,163,184,0.14)' : 'transparent',
    backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#EEEEEE',
  },

  // Look while the finger is on a button.
  optionPressed: {
    borderColor: isDark ? 'rgba(255,255,255,0.15)' : accentColor,
    backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : '#E8F1FF',
  },

  // The current timeframe: filled with the accent color.
  optionActive: {
    borderColor: isDark ? 'transparent' : accentColor,
    backgroundColor: accentColor,
  },

  // Timeframe text, and white text for the current one.
  optionText: {
    color: isDark ? mutedColor : '#2F343D',
    fontSize: FONT_SIZE.md,
    lineHeight: 18,
    fontWeight: FONT_WEIGHT.medium,
  },

  optionTextActive: {
    color: '#FFFFFF',
    fontWeight: FONT_WEIGHT.medium,
  },
});
