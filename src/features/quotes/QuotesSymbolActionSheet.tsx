// =============================================================================
// FILE: QuotesSymbolActionSheet.tsx
//
// The Quotes-only Liquid Glass bottom ActionSheet that opens when the user taps
// or long-presses a symbol row on the Quotes screen. It lists symbol options
// (New Order, Chart, Properties, Market Statistics, view modes, Hide). Tapping
// anywhere outside the floating glass card (or pressing Android Back) dismisses
// it — there is no Cancel button below, and the full background Quotes screen
// stays completely sharp (no full-screen background blur).
//
// It belongs to Quotes only: it does not use the app's shared ActionSheet or
// the shared UI store, so other screens keep their own sheet appearance and
// cannot slow this one down.
//
// Parts, in order:
// 1. A tiny external store (current sheet, revision number, open or closed)
//    with present and hide functions, plus the blur target ref used exclusively
//    by this Quotes sheet for native in-card optical refraction on Android.
// 2. Small worklets that set and animate the sheet on the UI thread (Reanimated)
//    so motion stays smooth even while JavaScript is busy with live prices.
// 3. QuotesSymbolActionSheetHost: pre-mounted once in the tabs layout; renders
//    the Liquid Glass light/dark floating card only while open.
// 4. Local Liquid Glass theme specs (Fresnel specular rim gradient, curved top
//    meniscus highlight, bottom caustic sheen, crystal optical blur, inset
//    hairline dividers) and styles.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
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
  BackHandler,
  Platform,
  ScrollView,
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
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TEXT_METRICS } from '../../ui/theme/typography';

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

// Layout dimensions used to compute the sheet's offscreen slide distance.
const QUOTES_SHEET_HANDLE_HEIGHT = 20;
const QUOTES_SHEET_TITLE_HEIGHT = 40;
const QUOTES_SHEET_ROW_HEIGHT = 51;
const QUOTES_SHEET_MAX_WIDTH = 460;
const QUOTES_SHEET_RADIUS = 28;
const QUOTES_SHEET_RIM_WIDTH = 1.5;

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

// Puts the sheet in its hidden position immediately on the UI thread.
const writeHiddenValuesOnUI = (
  hostOpacity: SharedValue<number>,
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  entryTranslateY: number,
) => {
  executeOnUIRuntimeSync((
    host: SharedValue<number>,
    backdrop: SharedValue<number>,
    sheet: SharedValue<number>,
    entryY: number,
  ) => {
    'worklet';

    cancelAnimation(host);
    cancelAnimation(backdrop);
    cancelAnimation(sheet);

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

    cancelAnimation(host);
    cancelAnimation(backdrop);
    cancelAnimation(sheet);
    host.value = 1;

    if (motionReduced) {
      backdrop.value = 1;
      sheet.value = 0;
      return;
    }

    backdrop.value = 0;
    sheet.value = entryY;

    backdrop.value = withTiming(1, {
      duration: QUOTES_SHEET_OPEN_BACKDROP_MS,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });

    sheet.value = withTiming(0, {
      duration: QUOTES_SHEET_OPEN_SURFACE_MS,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });
  })(hostOpacity, backdropOpacity, sheetTranslateY, entryTranslateY, reduceMotion);
};

// Starts the closing animation on the UI thread.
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

    cancelAnimation(host);
    cancelAnimation(backdrop);
    cancelAnimation(sheet);

    if (motionReduced) {
      host.value = 0;
      backdrop.value = 0;
      sheet.value = entryY;
      return;
    }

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

type LiquidGlassThemeSpec = Readonly<{
  backdropColor: string;
  blurTint: BlurTint;
  blurIntensity: number;
  blurReductionFactor: number;
  // Crisp diagonal Liquid Glass rim border catching light cleanly around the curved edge.
  rimGradient: readonly [string, string, string, string];
  // Clean, even translucent liquid crystal surface wash (no cloudy white top haze).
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
}>;

const buildLiquidGlassTheme = (isDark: boolean): LiquidGlassThemeSpec => {
  const isIOS = Platform.OS === 'ios';

  if (isDark) {
    return {
      // Completely transparent outside the card so the Quotes background does not dim or change at all.
      backdropColor: 'transparent',
      // Optical crystal lens blur (~12px on Android, ultra-thin material on iOS)
      // so underlying quote colors & cards refract vividly through the liquid glass.
      blurTint: 'systemUltraThinMaterialDark',
      blurIntensity: isIOS ? 64 : 46,
      blurReductionFactor: 3.8,
      rimGradient: [
        'rgba(255, 255, 255, 0.36)',
        'rgba(182, 220, 255, 0.22)',
        'rgba(255, 255, 255, 0.14)',
        'rgba(255, 255, 255, 0.28)',
      ],
      bodyGradient: isIOS
        ? ['rgba(20, 24, 34, 0.20)', 'rgba(14, 18, 26, 0.24)']
        : ['rgba(18, 22, 32, 0.16)', 'rgba(14, 18, 26, 0.20)'],
      innerBevelBorderColor: 'rgba(255, 255, 255, 0.10)',
      outerContactBorderColor: 'rgba(0, 0, 0, 0.46)',
      shadowColor: '#000000',
      shadowOpacity: 0.46,
      handleColor: 'rgba(255, 255, 255, 0.36)',
      titleColor: 'rgba(255, 255, 255, 0.68)',
      dividerColor: 'rgba(255, 255, 255, 0.12)',
      rowIconColor: 'rgba(255, 255, 255, 0.94)',
      rowTextColor: '#FFFFFF',
      dangerColor: '#F87171',
      disabledColor: 'rgba(255, 255, 255, 0.42)',
      selectedCheckColor: 'rgba(255, 255, 255, 0.70)',
      pressedPillColor: 'rgba(255, 255, 255, 0.12)',
      pressedPillBorderColor: 'rgba(255, 255, 255, 0.20)',
    };
  }

  return {
    // Completely transparent outside the card so the Quotes background does not dim or change at all.
    backdropColor: 'transparent',
    // On Android, `default` at intensity 44 applies a crystal-clear ~19% white
    // tint with ~11.5px glossy lens blur — letting underlying blue/red prices and
    // card contours shine vividly through the liquid glass.
    blurTint: isIOS ? 'systemUltraThinMaterialLight' : 'default',
    blurIntensity: isIOS ? 66 : 44,
    blurReductionFactor: 3.8,
    rimGradient: [
      'rgba(255, 255, 255, 0.95)',
      'rgba(205, 228, 255, 0.68)',
      'rgba(15, 23, 42, 0.12)',
      'rgba(255, 255, 255, 0.92)',
    ],
    bodyGradient: isIOS
      ? ['rgba(255, 255, 255, 0.26)', 'rgba(246, 250, 255, 0.22)']
      : ['rgba(255, 255, 255, 0.28)', 'rgba(246, 250, 255, 0.24)'],
    innerBevelBorderColor: 'rgba(255, 255, 255, 0.56)',
    outerContactBorderColor: 'rgba(15, 23, 42, 0.13)',
    shadowColor: '#0F172A',
    shadowOpacity: 0.15,
    handleColor: 'rgba(15, 23, 42, 0.28)',
    titleColor: 'rgba(15, 23, 42, 0.62)',
    dividerColor: 'rgba(15, 23, 42, 0.09)',
    rowIconColor: '#0F172A',
    rowTextColor: '#0B1220',
    dangerColor: '#DC2626',
    disabledColor: 'rgba(15, 23, 42, 0.40)',
    selectedCheckColor: 'rgba(15, 23, 42, 0.58)',
    pressedPillColor: 'rgba(255, 255, 255, 0.42)',
    pressedPillBorderColor: 'rgba(255, 255, 255, 0.72)',
  };
};

// The component that draws the Quotes-only Liquid Glass action sheet.
/**
 * Quotes owns this host end-to-end. It deliberately bypasses the shared UI
 * store, shared sheet component, and retained-host visual controller.
 */
export const QuotesSymbolActionSheetHost = memo(function QuotesSymbolActionSheetHost() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const config = current.config;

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

  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [reduceMotion, setReduceMotion] = useState(false);

  // On Android, ExpoBlurView resolves `blurTargetId` inside BlurView.componentDidMount
  // via setState. Switching `blurMethod` from 'none' -> 'dimezisBlurView' on the next
  // animation frame guarantees native `setBlurMethod` runs with a non-null `blurTarget`,
  // clearing the fallback backgroundColor to TRANSPARENT and enabling live optical glass blur.
  const [androidBlurActive, setAndroidBlurActive] = useState(false);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasWrittenHiddenRef = useRef(false);

  const hostOpacity = useSharedValue(0);
  const backdropOpacity = useSharedValue(0);
  const sheetTranslateY = useSharedValue(windowHeight);

  const actionCount = config?.actions.length ?? 0;
  const hasTitle = Boolean(config?.title?.trim());
  const bottomInset = Math.max(insets.bottom, 14);
  const estimatedMainCardHeight = QUOTES_SHEET_HANDLE_HEIGHT
    + (hasTitle ? QUOTES_SHEET_TITLE_HEIGHT : 0)
    + actionCount * QUOTES_SHEET_ROW_HEIGHT
    + 12;

  const maxMainCardHeight = Math.max(
    200,
    windowHeight - bottomInset - Math.max(insets.top, 24) - 24,
  );
  const needsScroll = estimatedMainCardHeight > maxMainCardHeight;

  const entryTranslateY = Math.min(
    windowHeight * 0.82,
    Math.min(estimatedMainCardHeight, maxMainCardHeight) + bottomInset + 24,
  );

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }

    if (!current.visible || !config) {
      setAndroidBlurActive(false);
      return undefined;
    }

    setAndroidBlurActive(false);
    const rafId = requestAnimationFrame(() => {
      setAndroidBlurActive(true);
    });

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [config, current.revision, current.visible]);

  useEffect(() => {
    let mounted = true;

    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) {
        setReduceMotion(enabled);
      }
    });

    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useLayoutEffect(() => {
    clearCloseTimer();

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

    hasWrittenHiddenRef.current = false;
    startOpenAnimationOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      entryTranslateY,
      reduceMotion,
    );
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

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  const finishAnimatedClose = useCallback(() => {
    if (!current.visible) {
      return;
    }

    const revision = current.revision;
    clearCloseTimer();
    startCloseAnimationOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      entryTranslateY,
      reduceMotion,
    );

    if (reduceMotion) {
      commitHidden(revision);
      return;
    }

    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      commitHidden(revision);
    }, QUOTES_SHEET_CLOSE_MS);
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
    writeHiddenValuesOnUI(
      hostOpacity,
      backdropOpacity,
      sheetTranslateY,
      entryTranslateY,
    );
  }, [backdropOpacity, entryTranslateY, hostOpacity, sheetTranslateY]);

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

  const hostStyle = useAnimatedStyle(() => ({
    opacity: hostOpacity.value,
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  const cardOuterStyle = Platform.OS === 'ios'
    ? {
        shadowColor: glass.shadowColor,
        shadowOpacity: glass.shadowOpacity,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 10 },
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

  return (
    <View
      pointerEvents={current.visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!current.visible}
      accessibilityViewIsModal={current.visible}
      importantForAccessibility={current.visible ? 'auto' : 'no-hide-descendants'}
      style={[localStyles.host, current.visible ? null : localStyles.hiddenHost]}
      testID="quotes-symbol-action-sheet-host"
    >
      <Reanimated.View
        pointerEvents={current.visible ? 'box-none' : 'none'}
        style={[localStyles.animatedHost, hostStyle]}
      >
        {/* Sharp (zero background blur) dismiss scrim: tapping outside closes the sheet. */}
        <Reanimated.View style={[StyleSheet.absoluteFillObject, backdropStyle]}>
          <FastPressable
            accessibilityLabel="Close symbol actions"
            activateOnPressIn
            latencyLabel="quotes.symbolSheet.backdrop.close"
            onPress={finishAnimatedClose}
            style={[StyleSheet.absoluteFillObject, { backgroundColor: glass.backdropColor }]}
          />
        </Reanimated.View>

        {/* Single floating Liquid Glass card (no Cancel button below). */}
        <Reanimated.View
          pointerEvents={current.visible ? 'box-none' : 'none'}
          style={[
            localStyles.sheetPosition,
            {
              paddingBottom: bottomInset,
              paddingLeft: Math.max(14, insets.left + 8),
              paddingRight: Math.max(14, insets.right + 8),
            },
            sheetStyle,
          ]}
        >
          {config ? (
            <View style={localStyles.floatingStack} pointerEvents="box-none">
              <View
                style={[localStyles.mainCardOuter, cardOuterStyle]}
                testID="quotes-symbol-action-sheet-card"
              >
                {/* Diagonal Fresnel Liquid Glass rim border catching light around the curved edges. */}
                <LinearGradient
                  colors={glass.rimGradient}
                  locations={[0, 0.34, 0.68, 1]}
                  start={{ x: 0.05, y: 0 }}
                  end={{ x: 0.95, y: 1 }}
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
                    {/* Live crystal optical lens blur clipped strictly inside the Liquid Glass card. */}
                    <BlurView
                      intensity={glass.blurIntensity}
                      tint={glass.blurTint}
                      blurReductionFactor={glass.blurReductionFactor}
                      blurMethod={
                        Platform.OS === 'android'
                          ? (androidBlurActive ? 'dimezisBlurView' : 'none')
                          : undefined
                      }
                      blurTarget={
                        Platform.OS === 'android'
                          ? quotesSymbolActionSheetBlurTargetRef
                          : undefined
                      }
                      style={localStyles.mainBlurLayer}
                    />

                    {/* Clean, even translucent liquid crystal glass wash (no white top shadow). */}
                    <LinearGradient
                      colors={glass.bodyGradient}
                      start={{ x: 0.5, y: 0 }}
                      end={{ x: 0.5, y: 1 }}
                      pointerEvents="none"
                      style={StyleSheet.absoluteFillObject}
                    />

                    {/* Top centered liquid grab handle pill. */}
                    <View style={localStyles.handleWrap} pointerEvents="none">
                      <View
                        style={[localStyles.handlePill, { backgroundColor: glass.handleColor }]}
                        testID="quotes-symbol-action-sheet-handle"
                      />
                    </View>

                    {/* Compact symbol header (e.g. "EURUSD: Euro vs US Dollar"). */}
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

                    {/* Action rows (scrollable only on very short landscape viewports). */}
                    {needsScroll ? (
                      <ScrollView
                        bounces={false}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="always"
                        canCancelContentTouches={Platform.OS === 'ios'}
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
        </Reanimated.View>
      </Reanimated.View>
    </View>
  );
});

const localStyles = StyleSheet.create({
  animatedHost: {
    ...StyleSheet.absoluteFillObject,
  },

  hiddenHost: {
    // React owns this non-animated visibility barrier. Even if an interrupted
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
    paddingHorizontal: 14,
    position: 'absolute',
    right: 0,
  },

  floatingStack: {
    alignSelf: 'center',
    maxWidth: QUOTES_SHEET_MAX_WIDTH,
    width: '100%',
  },

  mainCardOuter: {
    borderRadius: QUOTES_SHEET_RADIUS + QUOTES_SHEET_RIM_WIDTH,
  },

  liquidRimFrame: {
    borderCurve: 'continuous',
    borderRadius: QUOTES_SHEET_RADIUS + QUOTES_SHEET_RIM_WIDTH,
    padding: QUOTES_SHEET_RIM_WIDTH,
  },

  mainCardSurface: {
    borderCurve: 'continuous',
    borderRadius: QUOTES_SHEET_RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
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
    borderRadius: 16,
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
