// =============================================================================
// FILE: src/features/auth/LoginAccountScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the visual UI for signing into a trading account. Depending on the
// props passed in by `GuestFlowHost`, it displays one of three layouts:
// 1. `choicePopup={true}`: A bottom sheet ("Trading Account Required") shown
//    when a guest taps Buy/Sell, letting them pick Create Demo Account, Login,
//    or Keep without login.
// 2. `variant="broker"`: The broker-focused login screen shown after selecting
//    a broker from the Brokers list (broker card, "Open a demo account" button,
//    Login/Password/Server fields, Save password checkbox, Forgot password).
// 3. `variant="login"`: The classic "Login Account" screen with a broker server
//    row, Login ID & Password inputs, Remember me checkbox, and register link.
//
// HOW IT WORKS:
// - Purely presentational: holds only local UI state (show/hide password toggle,
//   broken-logo fallback, and keyboard scroll offsets). All form values and
//   network requests are managed by `GuestFlowHost.tsx`.
// - Strips raw IP:port suffixes from server names before displaying them so
//   users see clean broker/server names.
// =============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated as RNAnimated, Dimensions, Easing as RNEasing, Image, Keyboard, KeyboardAvoidingView, LayoutAnimation, Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
  cancelAnimation,
  Easing as ReanimatedEasing,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';
import {
  CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS,
  CHOICE_SHEET_CLOSE_BACKDROP_MS,
  CHOICE_SHEET_CLOSE_SLIDE_MS,
  CHOICE_SHEET_FALLBACK_OPEN_MS,
  CHOICE_SHEET_OPEN_BACKDROP_MS,
  CHOICE_SHEET_OPEN_SLIDE_MS,
  isChoiceSheetModalRootSettled,
  resolveChoiceSheetEntryTranslateY,
  resolveStableChoiceSheetInsets,
} from './tradeChoiceSheetAnimation';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { makeChoiceSheetStyles, makeLoginAccountStyles } from './loginAccountStyles';
import { makeBrokerAccountStyles } from './brokerAccountStyles';
import { makeDemoAccountStyles } from './demoAccountStyles';
import {
  LOGIN_KEYBOARD_SCROLL_EPSILON_PX,
  resolveLoginIosKeyboardContainerPadding,
  resolveLoginIosVisibleKeyboardHeight,
  resolveLoginKeyboardScrollOffset,
} from './loginKeyboardAvoidance';
import { FALLBACK_CARET_BLINK_MS, useAutofillHighlightReset } from './autofillHighlightReset';
import { useAppForeground } from '../../hooks/useAppForeground';

// Inputs, visual mode flags, and action callbacks supplied by GuestFlowHost
// (or by LoginAccountLaunchCover when rendered in display-only preview mode).
type Props = {
  variant: 'login' | 'broker'; choicePopup?: boolean; onChooseLogin?: () => void;
  brokerId: string; brokerName: string; serverName: string; logoUrl?: string;
  identity: string; password: string; remember: boolean;
  otpCode?: string; showOtpField?: boolean; otpRequired?: boolean; otpError?: string;
  onIdentityChange: (value: string) => void; onPasswordChange: (value: string) => void; onRememberChange: (value: boolean) => void;
  onOtpCodeChange?: (value: string) => void; onShowOtpFieldChange?: (visible: boolean) => void;
  explanation?: string; error?: string; retryMessage?: React.ReactNode; recoveryUrl?: unknown;
  busy: boolean; hydrating: boolean; disabled: boolean; demoAllowed: boolean;
  onSubmit: () => void; onDemo: () => void; onBack: () => void; onChangeBroker: () => void;

  /**
   * Display-only copy for the pre-built launch cover: the fields take no
   * input or autofill and the page does not follow the keyboard.
   */
  preview?: boolean;
};

type TradeAccountChoiceSheetProps = {
  T: ReturnType<typeof useTheme>;
  isDark: boolean;
  t: (key: string) => string;
  height: number;
  insets: ReturnType<typeof useSafeAreaInsets>;
  visibleServerName: string;
  busy: boolean;
  onDemo: () => void;
  onChooseLogin: () => void;
  onBack: () => void;
};

// Hoisted permanent module-level worklets scheduled via `runOnUI` so Worklets
// never allocates ephemeral synchronous UI-runtime closures (`RTX5-MOBILE-B`).
const runChoiceSheetOpenWorklet = (
  backdrop: SharedValue<number>,
  visibility: SharedValue<number>,
  translateY: SharedValue<number>,
  startY: number,
  motionReduced: boolean,
  backdropDuration: number,
  slideDuration: number,
) => {
  'worklet';

  cancelAnimation(backdrop);
  cancelAnimation(visibility);
  cancelAnimation(translateY);

  visibility.value = 1;

  if (motionReduced) {
    backdrop.value = 1;
    translateY.value = 0;
    return;
  }

  backdrop.value = 0;
  translateY.value = startY;
  backdrop.value = withTiming(1, {
    duration: backdropDuration,
    easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
  });
  translateY.value = withTiming(0, {
    duration: slideDuration,
    easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
  });
};

const runChoiceSheetCloseWorklet = (
  backdrop: SharedValue<number>,
  translateY: SharedValue<number>,
  endY: number,
  backdropDuration: number,
  slideDuration: number,
) => {
  'worklet';

  cancelAnimation(backdrop);
  cancelAnimation(translateY);

  backdrop.value = withTiming(0, {
    duration: backdropDuration,
    easing: ReanimatedEasing.in(ReanimatedEasing.quad),
  });
  translateY.value = withTiming(endY, {
    duration: slideDuration,
    easing: ReanimatedEasing.in(ReanimatedEasing.cubic),
  });
};

const runChoiceSheetOpenOnUI = (
  backdropOpacity: SharedValue<number>,
  sheetVisibility: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  entryY: number,
  reduceMotion: boolean,
) => {
  if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
    runChoiceSheetOpenWorklet(
      backdropOpacity,
      sheetVisibility,
      sheetTranslateY,
      entryY,
      reduceMotion,
      CHOICE_SHEET_OPEN_BACKDROP_MS,
      CHOICE_SHEET_OPEN_SLIDE_MS,
    );
    return;
  }

  runOnUI(runChoiceSheetOpenWorklet)(
    backdropOpacity,
    sheetVisibility,
    sheetTranslateY,
    entryY,
    reduceMotion,
    CHOICE_SHEET_OPEN_BACKDROP_MS,
    CHOICE_SHEET_OPEN_SLIDE_MS,
  );
};

const runChoiceSheetCloseOnUI = (
  backdropOpacity: SharedValue<number>,
  sheetTranslateY: SharedValue<number>,
  exitY: number,
) => {
  if (Platform.OS === 'web' || typeof runOnUI !== 'function') {
    runChoiceSheetCloseWorklet(
      backdropOpacity,
      sheetTranslateY,
      exitY,
      CHOICE_SHEET_CLOSE_BACKDROP_MS,
      CHOICE_SHEET_CLOSE_SLIDE_MS,
    );
    return;
  }

  runOnUI(runChoiceSheetCloseWorklet)(
    backdropOpacity,
    sheetTranslateY,
    exitY,
    CHOICE_SHEET_CLOSE_BACKDROP_MS,
    CHOICE_SHEET_CLOSE_SLIDE_MS,
  );
};

// Isolated blinking caret leaf so the 530 ms Android empty-shield blink never
// re-renders the surrounding LoginAccountScreen form.
const FallbackBlinkingCaret = React.memo(function FallbackBlinkingCaret({ style }: { style: any }) {
  const appForeground = useAppForeground();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!appForeground) {
      setVisible(true);
      return;
    }
    setVisible(true);
    const interval = setInterval(() => {
      setVisible((prev) => !prev);
    }, FALLBACK_CARET_BLINK_MS);
    return () => clearInterval(interval);
  }, [appForeground]);

  return visible ? <View pointerEvents="none" style={style} /> : null;
});

/**
 * Animated bottom choice sheet ("Trading Account Required") shown when a
 * logged-out guest taps Buy/Sell. Waits for Android's translucent `<Modal>`
 * window to settle to full-screen height before sliding up cleanly at constant
 * 1:1 height (zero floating-above-tab-bar frame and zero inset-collapse shrink).
 */
function TradeAccountChoiceSheet(props: TradeAccountChoiceSheetProps) {
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <TradeAccountChoiceSheetLegacyAndroid {...props} />;
  }
  return <TradeAccountChoiceSheetReanimated {...props} />;
}

/**
 * Worklet-free native-driver RN Animated choice sheet for legacy Android binaries
 * (< 103 running `react-native-worklets@0.13.0`, `RTX5-MOBILE-3W`).
 */
function TradeAccountChoiceSheetLegacyAndroid({
  T,
  isDark,
  t,
  height,
  insets,
  visibleServerName,
  busy,
  onDemo,
  onChooseLogin,
  onBack,
}: TradeAccountChoiceSheetProps) {
  const choiceStyles = makeChoiceSheetStyles(T, isDark);
  const stableInsets = resolveStableChoiceSheetInsets(insets, initialWindowMetrics?.insets);
  const defaultEntryTranslateY = resolveChoiceSheetEntryTranslateY(0, height);
  const cardInsetStyle = useMemo(() => ({
    maxHeight: Math.max(220, height - stableInsets.top - 16),
    paddingBottom: Math.max(stableInsets.bottom + 10, 18),
    paddingLeft: stableInsets.left,
    paddingRight: stableInsets.right,
  }), [height, stableInsets.bottom, stableInsets.left, stableInsets.right, stableInsets.top]);

  const backdropOpacity = useRef(new RNAnimated.Value(0)).current;
  const sheetVisibility = useRef(new RNAnimated.Value(0)).current;
  const sheetTranslateY = useRef(new RNAnimated.Value(defaultEntryTranslateY)).current;

  const hasOpenedRef = useRef(false);
  const isDismissingRef = useRef(false);
  const reduceMotionRef = useRef(false);
  const modalRootSettledRef = useRef(false);
  const measuredSheetHeightRef = useRef(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeAnimRef = useRef<RNAnimated.CompositeAnimation | null>(null);

  const startOpenAnimation = useCallback(() => {
    if (hasOpenedRef.current || isDismissingRef.current) {
      return;
    }
    hasOpenedRef.current = true;
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    const entryY = resolveChoiceSheetEntryTranslateY(measuredSheetHeightRef.current, height, 12);
    activeAnimRef.current?.stop();
    sheetVisibility.setValue(1);
    if (reduceMotionRef.current) {
      backdropOpacity.setValue(1);
      sheetTranslateY.setValue(0);
      return;
    }
    backdropOpacity.setValue(0);
    sheetTranslateY.setValue(entryY);
    const anim = RNAnimated.parallel([
      RNAnimated.timing(backdropOpacity, {
        toValue: 1,
        duration: CHOICE_SHEET_OPEN_BACKDROP_MS,
        easing: RNEasing.out(RNEasing.cubic),
        useNativeDriver: true,
      }),
      RNAnimated.timing(sheetTranslateY, {
        toValue: 0,
        duration: CHOICE_SHEET_OPEN_SLIDE_MS,
        easing: RNEasing.out(RNEasing.cubic),
        useNativeDriver: true,
      }),
    ]);
    activeAnimRef.current = anim;
    anim.start();
  }, [backdropOpacity, height, sheetTranslateY, sheetVisibility]);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) reduceMotionRef.current = Boolean(enabled);
      })
      .catch(() => undefined);

    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      startOpenAnimation();
    }, CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS);

    return () => {
      active = false;
      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      activeAnimRef.current?.stop();
      activeAnimRef.current = null;
    };
  }, [startOpenAnimation]);

  const handleRootLayout = useCallback((event: LayoutChangeEvent) => {
    if (hasOpenedRef.current) return;
    if (
      isChoiceSheetModalRootSettled(
        Platform.OS,
        event.nativeEvent.layout.height,
        height,
        Dimensions.get('screen').height,
      )
    ) {
      modalRootSettledRef.current = true;
      if (measuredSheetHeightRef.current > 0) {
        startOpenAnimation();
      }
    }
  }, [height, startOpenAnimation]);

  const handleCardLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    if (nextHeight > 0) measuredSheetHeightRef.current = nextHeight;
    if (!hasOpenedRef.current && modalRootSettledRef.current && nextHeight > 0) {
      startOpenAnimation();
    }
  }, [startOpenAnimation]);

  const handleDismiss = useCallback(() => {
    if (busy || isDismissingRef.current) return;
    isDismissingRef.current = true;
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (reduceMotionRef.current || !hasOpenedRef.current) {
      onBack();
      return;
    }
    const exitY = resolveChoiceSheetEntryTranslateY(measuredSheetHeightRef.current, height, 24);
    activeAnimRef.current?.stop();
    const anim = RNAnimated.parallel([
      RNAnimated.timing(backdropOpacity, {
        toValue: 0,
        duration: CHOICE_SHEET_CLOSE_BACKDROP_MS,
        easing: RNEasing.in(RNEasing.quad),
        useNativeDriver: true,
      }),
      RNAnimated.timing(sheetTranslateY, {
        toValue: exitY,
        duration: CHOICE_SHEET_CLOSE_SLIDE_MS,
        easing: RNEasing.in(RNEasing.cubic),
        useNativeDriver: true,
      }),
    ]);
    activeAnimRef.current = anim;
    anim.start();
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null;
      onBack();
    }, CHOICE_SHEET_CLOSE_SLIDE_MS);
  }, [backdropOpacity, busy, height, onBack, sheetTranslateY]);

  return (
    <View onLayout={handleRootLayout} style={choiceStyles.root}>
      <RNAnimated.View
        pointerEvents="none"
        needsOffscreenAlphaCompositing={false}
        style={[choiceStyles.backdrop, { opacity: backdropOpacity }]}
      />
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPress={handleDismiss}
        accessibilityRole="button"
        accessibilityLabel={t('Keep without login')}
      />
      <RNAnimated.View
        onLayout={handleCardLayout}
        needsOffscreenAlphaCompositing={false}
        style={[
          choiceStyles.card,
          cardInsetStyle,
          { opacity: sheetVisibility, transform: [{ translateY: sheetTranslateY }] },
        ]}
      >
        <View style={choiceStyles.handle} />
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={false}
        >
          <View style={choiceStyles.header}>
            <Text style={choiceStyles.title} numberOfLines={2}>{t('Trading Account Required')}</Text>
            <Text style={choiceStyles.subtitle}>{t('Select how you want to continue with')} {visibleServerName}.</Text>
          </View>
          <View style={choiceStyles.actions}>
            <Pressable activateOnPressIn accessibilityRole="button" disabled={busy} onPress={onDemo} style={({ pressed }) => [choiceStyles.rowBase, pressed && choiceStyles.rowPressed]}>
              <View style={choiceStyles.rowDemoIcon}><Ionicons name="school-outline" size={20} color={T.trading.buy.primary} /></View>
              <View style={choiceStyles.rowTextCol}><Text style={choiceStyles.rowTitle}>{t('Create Demo Account')}</Text><Text style={choiceStyles.rowSub} numberOfLines={1}>{t('Instant virtual funds for risk-free trading')}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={T.textSub} />
            </Pressable>
            <Pressable activateOnPressIn accessibilityRole="button" disabled={busy} onPress={onChooseLogin} style={({ pressed }) => [choiceStyles.rowBase, pressed && choiceStyles.rowPressed]}>
              <View style={choiceStyles.rowLoginIcon}><Ionicons name="log-in-outline" size={20} color={T.text} /></View>
              <View style={choiceStyles.rowTextCol}><Text style={choiceStyles.rowTitle}>{t('Login')}</Text><Text style={choiceStyles.rowSub} numberOfLines={1}>{t('Sign in to an existing trading account')}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={T.textSub} />
            </Pressable>
            <Pressable activateOnPressIn accessibilityRole="button" disabled={busy} onPress={handleDismiss} style={({ pressed }) => [choiceStyles.dismissRow, pressed && choiceStyles.rowPressed]}>
              <Text style={choiceStyles.dismissText}>{t('Keep without login')}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </RNAnimated.View>
    </View>
  );
}

function TradeAccountChoiceSheetReanimated({
  T,
  isDark,
  t,
  height,
  insets,
  visibleServerName,
  busy,
  onDemo,
  onChooseLogin,
  onBack,
}: TradeAccountChoiceSheetProps) {
  const choiceStyles = makeChoiceSheetStyles(T, isDark);

  // Keep bottom/top safe-area insets stable from Frame 0 so a freshly mounted
  // Modal SafeAreaProvider never transiently collapses paddingBottom to 0.
  const stableInsets = resolveStableChoiceSheetInsets(insets, initialWindowMetrics?.insets);
  const defaultEntryTranslateY = resolveChoiceSheetEntryTranslateY(0, height);
  const cardInsetStyle = useMemo(() => ({
    maxHeight: Math.max(220, height - stableInsets.top - 16),
    paddingBottom: Math.max(stableInsets.bottom + 10, 18),
    paddingLeft: stableInsets.left,
    paddingRight: stableInsets.right,
  }), [height, stableInsets.bottom, stableInsets.left, stableInsets.right, stableInsets.top]);

  const backdropOpacity = useSharedValue(0);
  const sheetVisibility = useSharedValue(0);
  const sheetTranslateY = useSharedValue(defaultEntryTranslateY);

  const hasOpenedRef = useRef(false);
  const isDismissingRef = useRef(false);
  const reduceMotionRef = useRef(false);
  const modalRootSettledRef = useRef(Platform.OS !== 'android');
  const measuredSheetHeightRef = useRef(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startOpenAnimation = useCallback(() => {
    if (hasOpenedRef.current || isDismissingRef.current) {
      return;
    }

    hasOpenedRef.current = true;
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }

    const entryY = resolveChoiceSheetEntryTranslateY(measuredSheetHeightRef.current, height, 12);
    runChoiceSheetOpenOnUI(
      backdropOpacity,
      sheetVisibility,
      sheetTranslateY,
      entryY,
      reduceMotionRef.current,
    );
  }, [backdropOpacity, height, sheetTranslateY, sheetVisibility]);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) {
          reduceMotionRef.current = Boolean(enabled);
        }
      })
      .catch(() => undefined);

    // Bounded safety fallback so split-screen / multi-window / 3-button nav
    // where Modal height legitimately stays shorter than full screen height
    // still opens promptly without waiting forever.
    const waitMs =
      Platform.OS === 'android'
        ? CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS
        : CHOICE_SHEET_FALLBACK_OPEN_MS;
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      startOpenAnimation();
    }, waitMs);

    return () => {
      active = false;
      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      cancelAnimation(backdropOpacity);
      cancelAnimation(sheetVisibility);
      cancelAnimation(sheetTranslateY);
    };
  }, [backdropOpacity, sheetTranslateY, sheetVisibility, startOpenAnimation]);

  const handleRootLayout = useCallback((event: LayoutChangeEvent) => {
    if (hasOpenedRef.current || Platform.OS !== 'android') {
      return;
    }

    // On Android, a newly mounted translucent Modal briefly lays out above the
    // system navigation bar before expanding to full edge-to-edge height. Wait
    // for that expansion (typically ~30-55ms) before revealing the sheet so it
    // never flashes floating above the tab bar or jumps downward.
    if (
      isChoiceSheetModalRootSettled(
        Platform.OS,
        event.nativeEvent.layout.height,
        height,
        Dimensions.get('screen').height,
      )
    ) {
      modalRootSettledRef.current = true;
      if (measuredSheetHeightRef.current > 0) {
        startOpenAnimation();
      }
    }
  }, [height, startOpenAnimation]);

  const handleCardLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    if (nextHeight > 0) {
      measuredSheetHeightRef.current = nextHeight;
    }

    if (!hasOpenedRef.current && modalRootSettledRef.current && nextHeight > 0) {
      startOpenAnimation();
    }
  }, [startOpenAnimation]);

  const handleDismiss = useCallback(() => {
    if (busy || isDismissingRef.current) {
      return;
    }

    isDismissingRef.current = true;
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }

    if (reduceMotionRef.current || !hasOpenedRef.current) {
      onBack();
      return;
    }

    const exitY = resolveChoiceSheetEntryTranslateY(measuredSheetHeightRef.current, height, 24);
    runChoiceSheetCloseOnUI(backdropOpacity, sheetTranslateY, exitY);

    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null;
      onBack();
    }, CHOICE_SHEET_CLOSE_SLIDE_MS);
  }, [backdropOpacity, busy, height, onBack, sheetTranslateY]);

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    opacity: sheetVisibility.value,
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  return (
    <View
      onLayout={handleRootLayout}
      style={choiceStyles.root}
    >
      <Reanimated.View
        pointerEvents="none"
        style={[
          choiceStyles.backdrop,
          backdropAnimatedStyle,
        ]}
      />
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPress={handleDismiss}
        accessibilityRole="button"
        accessibilityLabel={t('Keep without login')}
      />
      <Reanimated.View
        onLayout={handleCardLayout}
        style={[
          choiceStyles.card,
          cardInsetStyle,
          sheetAnimatedStyle,
        ]}
      >
        <View style={choiceStyles.handle} />
        <ScrollView bounces={false} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'}>
          <View style={choiceStyles.header}>
            <Text style={choiceStyles.title} numberOfLines={2}>{t('Trading Account Required')}</Text>
            <Text style={choiceStyles.subtitle}>{t('Select how you want to continue with')} {visibleServerName}.</Text>
          </View>
          <View style={choiceStyles.actions}>
            <Pressable activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" disabled={busy} onPress={onDemo} style={({ pressed }) => [choiceStyles.rowBase, pressed && choiceStyles.rowPressed]}>
              <View style={choiceStyles.rowDemoIcon}><Ionicons name="school-outline" size={20} color={T.trading.buy.primary} /></View>
              <View style={choiceStyles.rowTextCol}><Text style={choiceStyles.rowTitle}>{t('Create Demo Account')}</Text><Text style={choiceStyles.rowSub} numberOfLines={1}>{t('Instant virtual funds for risk-free trading')}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={T.textSub} />
            </Pressable>
            <Pressable activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" disabled={busy} onPress={onChooseLogin} style={({ pressed }) => [choiceStyles.rowBase, pressed && choiceStyles.rowPressed]}>
              <View style={choiceStyles.rowLoginIcon}><Ionicons name="log-in-outline" size={20} color={T.text} /></View>
              <View style={choiceStyles.rowTextCol}><Text style={choiceStyles.rowTitle}>{t('Login')}</Text><Text style={choiceStyles.rowSub} numberOfLines={1}>{t('Sign in to an existing trading account')}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={T.textSub} />
            </Pressable>
            <Pressable activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" disabled={busy} onPress={handleDismiss} style={({ pressed }) => [choiceStyles.dismissRow, pressed && choiceStyles.rowPressed]}>
              <Text style={choiceStyles.dismissText}>{t('Keep without login')}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </Reanimated.View>
    </View>
  );
}

/** Previous login and broker-account layouts; transport belongs to GuestFlowHost. */
export function LoginAccountScreen(props: Props) {
  return <MemoLoginAccountScreen {...props} />;
}

const MemoLoginAccountScreen = React.memo(function LoginAccountScreenInner(props: Props) {
  const T = useTheme(); const isDark = useIsDarkTheme(); const insets = useSafeAreaInsets();
  const stableInsets = resolveStableChoiceSheetInsets(insets, initialWindowMetrics?.insets);
  const { width, height, fontScale } = useWindowDimensions(); const { t } = useTranslation();

  // Build ONLY the themed stylesheet needed for the active layout so opening
  // the Broker Login modal never constructs the unused classic login StyleSheet
  // on Frame 0 (and primitive inset deps prevent useMemo misses on re-renders).
  const isBrokerVariant = props.variant === 'broker' && !props.choicePopup;
  const isClassicLoginVariant = props.variant !== 'broker' && !props.choicePopup;
  const loginStyles = useMemo(
    () => (isClassicLoginVariant
      ? makeLoginAccountStyles(
          T,
          isDark,
          { top: stableInsets.top, bottom: stableInsets.bottom, left: stableInsets.left, right: stableInsets.right },
          width,
          fontScale,
        )
      : null),
    [T, fontScale, isClassicLoginVariant, isDark, stableInsets.bottom, stableInsets.left, stableInsets.right, stableInsets.top, width],
  );
  const brokerStyles = useMemo(
    () => (isBrokerVariant ? makeBrokerAccountStyles(T, isDark, stableInsets.top) : null),
    [T, isBrokerVariant, isDark, stableInsets.top],
  );

  // Local UI state for password masking, broken-logo fallback, iOS keyboard inset, and scroll position tracking.
  const [showPassword, setShowPassword] = useState(false); const [logoFailed, setLogoFailed] = useState(false);
  const [iosKeyboardHeight, setIosKeyboardHeight] = useState(0);
  const scroll = useRef<ScrollView>(null); const identityInput = useRef<TextInput>(null); const passwordInput = useRef<TextInput>(null); const otpInput = useRef<TextInput>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealFrameRef = useRef<number | null>(null);
  const positions = useRef<Record<string, number>>({});
  const heights = useRef<Record<string, number>>({});
  const focusedFieldRef = useRef<'identity' | 'password' | 'otp' | null>(null);
  const prevOtpRequiredRef = useRef(Boolean(props.otpRequired));
  const otpFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRevealRef = useRef(false);
  const iosKeyboardActiveRef = useRef(false);
  const iosKeyboardHeightRef = useRef(0);
  const androidKeyboardOpenRef = useRef(false);
  const viewportHeightRef = useRef(0);
  const unshrunkViewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const variantRef = useRef(props.variant);
  variantRef.current = props.variant;
  const windowDimsRef = useRef({ width, height });
  windowDimsRef.current = { width, height };
  const brokerScreenBottomInset = Math.max(stableInsets.bottom, 8);
  const brokerScreenBottomInsetRef = useRef(brokerScreenBottomInset);
  brokerScreenBottomInsetRef.current = brokerScreenBottomInset;
  const iosBrokerKeyboardBottomPadding = Platform.OS === 'ios' && !props.preview
    ? resolveLoginIosKeyboardContainerPadding(iosKeyboardHeight, brokerScreenBottomInset)
    : 0;
  const iosLoginKeyboardBottomPadding = Platform.OS === 'ios' && !props.preview
    ? resolveLoginIosKeyboardContainerPadding(iosKeyboardHeight, 0)
    : 0;
  const activeIosKeyboardBottomPaddingRef = useRef(0);
  activeIosKeyboardBottomPaddingRef.current = props.variant === 'broker'
    ? iosBrokerKeyboardBottomPadding
    : iosLoginKeyboardBottomPadding;

  const autofillReset = useAutofillHighlightReset<'identity' | 'password'>({
    fields: ['identity', 'password'],
    values: { identity: props.identity, password: props.password },
    disabled: props.busy || props.preview || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android' && !props.preview,
    blurField: field => { (field === 'password' ? passwordInput : identityInput).current?.blur(); },
  });

  // Scrolls the focused credential input (and login submit card when vertical room allows) cleanly above the keyboard.
  const revealFocusedField = useCallback(() => {
    const key = focusedFieldRef.current;
    if (!key) return;
    const isBroker = variantRef.current === 'broker';
    const baseOffset = isBroker
      ? (positions.current.panel ?? 0) + (positions.current.group ?? 0)
      : (positions.current.form ?? 0);
    const fieldTop = baseOffset + (positions.current[key] ?? 0);
    const fieldHeight = heights.current[key] ?? 72;
    const actionBottom = isBroker
      ? (positions.current.panel !== undefined && heights.current.panel !== undefined
        ? positions.current.panel + heights.current.panel
        : undefined)
      : (positions.current.form !== undefined && positions.current.submitBottom !== undefined
        ? positions.current.form + positions.current.submitBottom
        : (positions.current.form !== undefined && heights.current.form !== undefined
          ? positions.current.form + heights.current.form
          : undefined));

    let effectiveViewportHeight = viewportHeightRef.current;
    if (
      Platform.OS === 'ios'
      && iosKeyboardHeightRef.current > 0
      && unshrunkViewportHeightRef.current > 0
      && effectiveViewportHeight >= unshrunkViewportHeightRef.current - 4
    ) {
      effectiveViewportHeight = Math.max(
        0,
        unshrunkViewportHeightRef.current - activeIosKeyboardBottomPaddingRef.current,
      );
    }

    const targetY = resolveLoginKeyboardScrollOffset({
      fieldTop,
      fieldHeight,
      actionBottom,
      viewportHeight: effectiveViewportHeight,
      contentHeight: contentHeightRef.current > 0 ? contentHeightRef.current : undefined,
      currentScrollOffset: scrollOffsetRef.current,
    });
    if (Math.abs(targetY - scrollOffsetRef.current) <= LOGIN_KEYBOARD_SCROLL_EPSILON_PX) {
      return;
    }
    scroll.current?.scrollTo({ y: targetY, animated: true });
  }, []);

  const scheduleRevealFocusedField = useCallback((delayMs = 0) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (revealFrameRef.current !== null) {
      cancelAnimationFrame(revealFrameRef.current);
      revealFrameRef.current = null;
    }
    const run = () => {
      revealFrameRef.current = requestAnimationFrame(() => {
        revealFrameRef.current = null;
        revealFocusedField();
      });
    };
    if (delayMs > 0) {
      timer.current = setTimeout(() => {
        timer.current = null;
        run();
      }, delayMs);
    } else {
      run();
    }
  }, [revealFocusedField]);

  // Pre-warm the Demo Account StyleSheet after first paint on the broker login
  // screen so tapping "Open a demo account" hits the LRU StyleSheet cache in 0ms.
  const warmDemoAccountStyles = useCallback(() => {
    makeDemoAccountStyles(
      T,
      isDark,
      { top: stableInsets.top, bottom: stableInsets.bottom, left: stableInsets.left, right: stableInsets.right },
      width,
      fontScale,
    );
  }, [T, fontScale, isDark, stableInsets.bottom, stableInsets.left, stableInsets.right, stableInsets.top, width]);

  useEffect(() => {
    if (!isBrokerVariant || props.preview || !props.demoAllowed) return undefined;
    if (typeof requestAnimationFrame !== 'function') {
      warmDemoAccountStyles();
      return undefined;
    }
    const frameId = requestAnimationFrame(warmDemoAccountStyles);
    return () => cancelAnimationFrame(frameId);
  }, [isBrokerVariant, props.demoAllowed, props.preview, warmDemoAccountStyles]);

  // Clear pending scroll timers/frames when unmounting, and retry logo image if broker URL changes.
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (otpFocusTimerRef.current) clearTimeout(otpFocusTimerRef.current);
    if (revealFrameRef.current !== null) cancelAnimationFrame(revealFrameRef.current);
  }, []);
  useEffect(() => { setLogoFailed(false); }, [props.logoUrl]);
  useEffect(() => {
    const nextRequired = Boolean(props.otpRequired);
    const becameRequired = nextRequired && !prevOtpRequiredRef.current;
    prevOtpRequiredRef.current = nextRequired;
    if (becameRequired && !props.preview) {
      if (otpFocusTimerRef.current) clearTimeout(otpFocusTimerRef.current);
      otpFocusTimerRef.current = setTimeout(() => {
        otpFocusTimerRef.current = null;
        otpInput.current?.focus();
      }, 0);
    }
  }, [props.otpRequired, props.preview]);

  // Track exact iOS keyboard frame (including QuickType bar resize via keyboardWillChangeFrame and settled
  // keyboardDidShow) so the ScrollView viewport terminates flush at the keyboard top instead of bleeding under it.
  useEffect(() => {
    if (props.preview || props.choicePopup || Platform.OS === 'web') {
      iosKeyboardActiveRef.current = false;
      iosKeyboardHeightRef.current = 0;
      setIosKeyboardHeight(0);
      return undefined;
    }

    if (typeof Keyboard?.addListener !== 'function') {
      return undefined;
    }

    if (Platform.OS === 'ios') {
      const measureKeyboardHeight = (event?: { endCoordinates?: { height?: number; width?: number; screenY?: number } }) => {
        const win = typeof Dimensions?.get === 'function' ? Dimensions.get('window') : windowDimsRef.current;
        const winHeight = win?.height || windowDimsRef.current.height;
        const winWidth = win?.width || windowDimsRef.current.width;
        return resolveLoginIosVisibleKeyboardHeight(event?.endCoordinates, winHeight, winWidth);
      };

      const applyIosKeyboardHeight = (
        nextHeight: number,
        event?: { duration?: number; easing?: string },
        animate = false,
      ) => {
        const rounded = Math.round(Math.max(0, nextHeight));
        if (Math.abs(rounded - iosKeyboardHeightRef.current) < 1) {
          return false;
        }
        iosKeyboardHeightRef.current = rounded;
        activeIosKeyboardBottomPaddingRef.current = resolveLoginIosKeyboardContainerPadding(
          rounded,
          variantRef.current === 'broker' ? brokerScreenBottomInsetRef.current : 0,
        );
        if (Platform.OS === 'ios' && animate && typeof LayoutAnimation?.configureNext === 'function') {
          const duration = typeof event?.duration === 'number' && Number.isFinite(event.duration) && event.duration > 10
            ? event.duration
            : 0;
          if (duration > 10) {
            const easingKey = typeof event?.easing === 'string' ? event.easing : '';
            const animationType =
              (easingKey && (LayoutAnimation.Types as Record<string, any>)?.[easingKey])
              || LayoutAnimation.Types?.keyboard
              || LayoutAnimation.Types?.easeInEaseOut;
            LayoutAnimation.configureNext({
              duration,
              update: { duration, type: animationType },
            });
          }
        }
        setIosKeyboardHeight(rounded);
        return true;
      };

      const showSub = Keyboard.addListener('keyboardWillShow', (event) => {
        const wasOpen = iosKeyboardActiveRef.current && iosKeyboardHeightRef.current > 0;
        iosKeyboardActiveRef.current = true;
        const nextHeight = measureKeyboardHeight(event);
        // Apply container padding directly on open (no competing LayoutAnimation fighting scrollTo).
        const heightChanged = applyIosKeyboardHeight(nextHeight, event, false);
        if (focusedFieldRef.current) {
          pendingRevealRef.current = true;
          // If the ScrollView was already shrunk (or height did not change), reveal right away;
          // otherwise handleScrollViewportLayout fires right after paddingBottom commits for one smooth glide.
          if (wasOpen || !heightChanged) {
            scheduleRevealFocusedField(0);
          }
        }
      });

      const changeFrameSub = Keyboard.addListener('keyboardWillChangeFrame', (event) => {
        if (!iosKeyboardActiveRef.current) return;
        const prevHeight = iosKeyboardHeightRef.current;
        const nextHeight = measureKeyboardHeight(event);
        applyIosKeyboardHeight(nextHeight, event, false);
        if (nextHeight > prevHeight && focusedFieldRef.current) {
          pendingRevealRef.current = true;
          scheduleRevealFocusedField(0);
        }
      });

      const didShowSub = Keyboard.addListener('keyboardDidShow', (event) => {
        iosKeyboardActiveRef.current = true;
        const settledHeight = measureKeyboardHeight(event);
        const heightChanged = applyIosKeyboardHeight(settledHeight, event, false);
        if (focusedFieldRef.current && (pendingRevealRef.current || heightChanged)) {
          pendingRevealRef.current = false;
          scheduleRevealFocusedField(0);
        }
      });

      const hideSub = Keyboard.addListener('keyboardWillHide', (event) => {
        pendingRevealRef.current = false;
        // Animate smoothly only while hiding so the ScrollView glides back instead of snapping in 1 frame.
        applyIosKeyboardHeight(0, event, true);
      });

      const didHideSub = Keyboard.addListener('keyboardDidHide', () => {
        iosKeyboardActiveRef.current = false;
        pendingRevealRef.current = false;
        applyIosKeyboardHeight(0, undefined, false);
      });

      return () => {
        showSub.remove();
        changeFrameSub.remove();
        didShowSub.remove();
        hideSub.remove();
        didHideSub.remove();
      };
    }

    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      androidKeyboardOpenRef.current = true;
      if (focusedFieldRef.current && pendingRevealRef.current) {
        pendingRevealRef.current = false;
        scheduleRevealFocusedField(0);
      }
    });

    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      androidKeyboardOpenRef.current = false;
      pendingRevealRef.current = false;
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [props.preview, props.choicePopup, scheduleRevealFocusedField]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const nextY = event.nativeEvent.contentOffset.y;
    if (Number.isFinite(nextY)) {
      scrollOffsetRef.current = Math.max(0, nextY);
    }
  }, []);

  const handleScrollViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
    if (iosKeyboardHeightRef.current <= 0) {
      unshrunkViewportHeightRef.current = nextHeight;
    }
    const prevHeight = viewportHeightRef.current;
    viewportHeightRef.current = nextHeight;
    const viewportShrunk = prevHeight > 0 && nextHeight < prevHeight - 1;
    if (Math.abs(nextHeight - prevHeight) >= 2 && focusedFieldRef.current && (pendingRevealRef.current || viewportShrunk)) {
      pendingRevealRef.current = false;
      scheduleRevealFocusedField(0);
    }
  }, [scheduleRevealFocusedField]);

  const handleScrollContentSizeChange = useCallback((_contentWidth: number, nextContentHeight: number) => {
    if (Number.isFinite(nextContentHeight) && nextContentHeight > 0) {
      contentHeightRef.current = nextContentHeight;
    }
  }, []);

  // Scrolls the focused credential input cleanly above the phone keyboard without jumping.
  const focus = (key: 'identity' | 'password' | 'otp') => {
    focusedFieldRef.current = key;
    pendingRevealRef.current = true;
    if (Platform.OS === 'ios') {
      if (iosKeyboardHeightRef.current > 0) {
        scheduleRevealFocusedField(0);
      }
      return;
    }
    // On Android, wait for the keyboard resize (onLayout / keyboardDidShow) on first open
    // instead of scrolling prematurely against the unshrunk viewport; reveal right away if already open.
    if (androidKeyboardOpenRef.current) {
      scheduleRevealFocusedField(0);
    }
  };

  const blur = (key: 'identity' | 'password' | 'otp') => {
    if (focusedFieldRef.current === key) {
      focusedFieldRef.current = null;
    }
  };

  // Compute 2-letter monogram fallback initials and strip raw IP:port addresses from server labels.
  const initials = useMemo(
    () => props.brokerName.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase(),
    [props.brokerName],
  );
  const hasLogo = Boolean(props.logoUrl && !logoFailed);
  const brokerLogoSource = useMemo(() => (props.logoUrl ? { uri: props.logoUrl } : undefined), [props.logoUrl]);
  const handleLogoError = useCallback(() => setLogoFailed(true), []);
  const handleTogglePassword = useCallback(() => setShowPassword(value => !value), []);
  const handleRememberPress = useCallback(() => props.onRememberChange(!props.remember), [props.onRememberChange, props.remember]);
  const handleChooseLogin = useCallback(() => (props.onChooseLogin ?? props.onSubmit)(), [props.onChooseLogin, props.onSubmit]);
  const handleFocusPassword = useCallback(() => passwordInput.current?.focus(), []);
  const handleFocusOtp = useCallback(() => otpInput.current?.focus(), []);
  const otpVisible = Boolean(props.showOtpField || props.otpRequired);
  const handleShowOtp = useCallback(() => {
    props.onShowOtpFieldChange?.(true);
    if (otpFocusTimerRef.current) clearTimeout(otpFocusTimerRef.current);
    otpFocusTimerRef.current = setTimeout(() => {
      otpFocusTimerRef.current = null;
      otpInput.current?.focus();
    }, 0);
  }, [props.onShowOtpFieldChange]);
  const handleHideOtp = useCallback(() => {
    props.onShowOtpFieldChange?.(false);
  }, [props.onShowOtpFieldChange]);
  const visibleServerName = useMemo(() => {
    const cleaned = String(props.serverName || '')
      .replace(/\s*\((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\)\s*/g, '')
      .replace(/\s*\([^)]*:\d+\)\s*/g, '')
      .trim();

    if (!cleaned || /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(cleaned) || /^[a-z0-9.-]+\.[a-z]{2,}:\d+$/i.test(cleaned)) {
      return props.brokerName || props.brokerId;
    }

    return cleaned;
  }, [props.brokerId, props.brokerName, props.serverName]);

  // Shared inline feedback banners (pending order draft explanation, errors, rate-limit countdown).
  const activeSharedStyles = isBrokerVariant ? brokerStyles : loginStyles;
  const feedback = activeSharedStyles ? <>
    {props.explanation ? <Text style={activeSharedStyles.feedbackExplanation}>{props.explanation}</Text> : null}
    {props.error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={activeSharedStyles.feedbackError}>{props.error}</Text> : null}
    {props.retryMessage ? <Text accessibilityLiveRegion="polite" style={activeSharedStyles.feedbackRetry}>{props.retryMessage}</Text> : null}
  </> : null;

  // Reusable pieces shared between the broker-branded and standard login screens:
  // loading spinner, password eye button, remember-password checkbox, and credential input box.
  const submitContent = props.busy ? <ActivityIndicator accessibilityLabel={t(props.hydrating ? 'Loading account and trading policy' : 'Submitting authentication')} color="#fff" /> : null;
  const eye = (style: any) => <Pressable accessibilityRole="button" accessibilityLabel={t(showPassword ? 'Hide password' : 'Show password')} style={style} onPress={handleTogglePassword} hitSlop={15}><Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={21} color={T.textSub} /></Pressable>;
  const remember = (styles: ReturnType<typeof makeLoginAccountStyles> | ReturnType<typeof makeBrokerAccountStyles>, label: string, iconSize = 24) => <Pressable style={styles.checkboxRow} accessibilityRole="checkbox" accessibilityLabel={t(label)} accessibilityState={{ checked: props.remember, disabled: props.busy }} disabled={props.busy} onPress={handleRememberPress} hitSlop={10}>
    <Ionicons name={props.remember ? 'checkbox' : 'square-outline'} size={iconSize} color={props.remember ? T.trading.buy.primary : T.textSub} /><Text style={styles.checkboxText}>{t(label)}</Text>
  </Pressable>;

  const input = (key: 'identity' | 'password', style: any) => {
    const fieldValue = key === 'identity' ? props.identity : props.password;
    const shieldStyle = autofillReset.getFieldShieldStyle(key);
    const showFallbackCaret = autofillReset.showFieldFallbackCaret(key);

    return <View style={activeSharedStyles?.inputFlexWrap}>
      {showFallbackCaret ? <FallbackBlinkingCaret style={activeSharedStyles?.fallbackCaret} /> : null}
      <TextInput key={autofillReset.getFieldKey(key)} ref={key === 'password' ? passwordInput : identityInput} style={shieldStyle ? [style, shieldStyle] : style} value={fieldValue} onChangeText={next => {
        if (key === 'identity') props.onIdentityChange(next); else props.onPasswordChange(next);
        autofillReset.handleFieldChange(key, next);
      }}
        accessibilityLabel={t(key === 'identity' ? 'Account login or username' : 'Password')} editable={!props.busy && !props.preview} importantForAutofill="no" autoCapitalize="none" autoCorrect={false} spellCheck={false} disableFullscreenUI
        secureTextEntry={key === 'password' && !showPassword} textContentType="none" autoComplete="off"
        onFocus={() => { autofillReset.handleFieldFocus(key); focus(key); }} onBlur={() => { blur(key); autofillReset.handleFieldBlur(key); }} returnKeyType={key === 'identity' || otpVisible ? 'next' : 'done'} onSubmitEditing={key === 'identity' ? handleFocusPassword : (otpVisible ? handleFocusOtp : props.onSubmit)} selectionColor={T.accent} cursorColor={T.accent} underlineColorAndroid="transparent" />
    </View>;
  };

  const renderOtpSection = (mode: 'broker' | 'login') => {
    if (!props.onOtpCodeChange && !otpVisible) return null;
    const isBroker = mode === 'broker';
    const otpToggleColor = isDark ? '#93C5FD' : T.trading.buy.primary;
    const otpErrorColor = T.trading.sell.primary;

    if (!otpVisible) {
      // Keep the broker login form clean (no proactive "Have a 2FA code?" prompt);
      // if the server issues a 2FA challenge (`otpRequired`), the OTP field still renders automatically.
      if (isBroker || !props.onShowOtpFieldChange || props.preview) return null;
      return (
        <View style={otpInlineStyles.toggleRowLogin}>
          <Pressable
            onPress={handleShowOtp}
            hitSlop={10}
            disabled={props.busy}
            accessibilityRole="button"
            testID="login-toggle-otp-button"
          >
            <Text style={[otpInlineStyles.toggleText, { color: otpToggleColor }]}>
              {t('Have a 2FA code?')}
            </Text>
          </Pressable>
        </View>
      );
    }

    const inputStyle = isBroker ? brokerStyles!.input : [loginStyles!.input, loginStyles!.stackedInput];
    const shellStyle = isBroker
      ? [brokerStyles!.inputShell, props.otpError ? { borderColor: otpErrorColor } : null]
      : [loginStyles!.inputRow, props.otpError ? { borderColor: otpErrorColor } : null];
    const labelStyle = isBroker ? brokerStyles!.inputLabel : loginStyles!.inputLabel;
    const closeBtnStyle = isBroker ? brokerStyles!.fieldIconButton : loginStyles!.eyeIconBtn;

    return (
      <View
        style={isBroker ? brokerStyles!.fieldBlock : loginStyles!.fieldBlock}
        onLayout={event => {
          positions.current.otp = event.nativeEvent.layout.y;
          heights.current.otp = event.nativeEvent.layout.height;
        }}
      >
        <View style={otpInlineStyles.labelRow}>
          <Text style={[labelStyle, otpInlineStyles.labelNoMargin]}>{t('Authenticator Code (2FA)')}</Text>
          {props.otpRequired ? (
            <Text style={otpInlineStyles.requiredBadge}>{t('Required')}</Text>
          ) : null}
        </View>
        <View style={shellStyle}>
          <Ionicons
            name="shield-checkmark-outline"
            size={isBroker ? 19 : 21}
            color={isBroker ? T.textMuted : T.textSub}
            style={isBroker ? undefined : loginStyles!.inputLeadingIcon}
          />
          <View style={activeSharedStyles?.inputFlexWrap}>
            <TextInput
              ref={otpInput}
              style={inputStyle}
              value={props.otpCode ?? ''}
              onChangeText={next => props.onOtpCodeChange?.(next)}
              placeholder={t('6-digit or recovery code')}
              placeholderTextColor={T.textSub}
              autoCapitalize="characters"
              keyboardType="default"
              maxLength={16}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              autoCorrect={false}
              spellCheck={false}
              disableFullscreenUI
              editable={!props.busy && !props.preview}
              onFocus={() => focus('otp')}
              onBlur={() => blur('otp')}
              returnKeyType="done"
              onSubmitEditing={props.onSubmit}
              selectionColor={T.accent}
              cursorColor={T.accent}
              underlineColorAndroid="transparent"
              accessibilityLabel={t('Authenticator Code (2FA)')}
              testID="login-otp-input"
            />
          </View>
          {!props.otpRequired && props.onShowOtpFieldChange ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Hide 2FA code field')}
              style={closeBtnStyle}
              onPress={handleHideOtp}
              hitSlop={10}
            >
              <Ionicons name="close-outline" size={21} color={T.textSub} />
            </Pressable>
          ) : null}
        </View>
        {props.otpError ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[otpInlineStyles.errorText, { color: otpErrorColor }]}
            testID="login-otp-error"
          >
            {props.otpError}
          </Text>
        ) : null}
      </View>
    );
  };

  const webAutofillBg = props.variant === 'broker' ? (isDark ? T.glass2 : '#F8FAFC') : (isDark ? T.glass1 : '#FFFFFF');
  const webAutofillStyle = Platform.OS === 'web' ? (
    // @ts-ignore - Web only CSS override to remove browser autofill yellow/blue inset shadow
    <style>{`
      input:-webkit-autofill,
      input:-webkit-autofill:hover,
      input:-webkit-autofill:focus,
      input:-webkit-autofill:active {
        -webkit-box-shadow: 0 0 0 1000px ${webAutofillBg} inset !important;
        -webkit-text-fill-color: ${T.text} !important;
        transition: background-color 5000s ease-in-out 0s;
      }
    `}</style>
  ) : null;

  // Layout 1: "Trading Account Required" bottom choice sheet shown when a guest
  // taps Buy/Sell, offering Create Demo Account, Login, or Keep without login.
  if (props.choicePopup) {
    return (
      <TradeAccountChoiceSheet
        T={T}
        isDark={isDark}
        t={t}
        height={height}
        insets={insets}
        visibleServerName={visibleServerName}
        busy={props.busy}
        onDemo={props.onDemo}
        onChooseLogin={handleChooseLogin}
        onBack={props.onBack}
      />
    );
  }

  // Layout 2: Broker-branded login screen shown after selecting a broker from
  // the Brokers list (includes broker card, Open Demo Account action, and form card).
  if (props.variant === 'broker') {
    const styles = brokerStyles!;

    return <Screen><View style={styles.page}>
      {webAutofillStyle}
      <View style={styles.header}><Pressable activateOnPressIn activateOnTouchStart accessibilityRole="button" accessibilityLabel={t('Back')} style={styles.iconBtn} onPress={props.onBack} hitSlop={15}><Ionicons name="arrow-back" size={26} color={T.text} /></Pressable><Text accessibilityRole="header" style={styles.headerTitle} numberOfLines={1}>{props.brokerName}</Text></View>
      <KeyboardAvoidingView style={[styles.container, iosBrokerKeyboardBottomPadding > 0 ? { paddingBottom: iosBrokerKeyboardBottomPadding } : null]} enabled={Platform.OS !== 'ios' && !props.preview} behavior={Platform.OS === 'ios' ? undefined : 'padding'}>
        <ScrollView ref={scroll} style={styles.scrollViewport} onLayout={handleScrollViewportLayout} onContentSizeChange={handleScrollContentSizeChange} onScroll={handleScroll} scrollEventThrottle={16} contentContainerStyle={[styles.scrollContent, iosKeyboardHeight > 0 ? { paddingBottom: 60 } : null]} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'} contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false} keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
          <View style={styles.brokerSummaryCard}><View style={styles.brokerSummaryTop}>
            <View style={[styles.brokerLogoMark, hasLogo && styles.brokerLogoHasImage]}>{hasLogo && brokerLogoSource ? <Image key={props.logoUrl} source={brokerLogoSource} style={styles.brokerLogoImage} resizeMode="contain" resizeMethod={Platform.OS === 'android' && !String(props.logoUrl ?? '').startsWith('data:') ? 'resize' : undefined} onError={handleLogoError} /> : <Text style={styles.brokerLogoText}>{initials}</Text>}</View>
            <View style={styles.brokerSummaryBody}><View style={styles.brokerKickerRow}><Text style={styles.brokerEyebrow}>{t('Selected broker')}</Text></View>
              <Text style={styles.brokerName} numberOfLines={1}>{props.brokerName}</Text>
            </View>
          </View></View>
          {feedback}
          {props.demoAllowed ? <View style={styles.optionPanel}><Pressable style={({ pressed }) => [styles.optionCommand, pressed && styles.optionCommandPressed]} accessibilityRole="button" disabled={props.busy} unstable_pressDelay={0} onPressIn={warmDemoAccountStyles} onPress={props.onDemo}>
            <View style={[styles.optionIcon, styles.optionIconDemo]}><Ionicons name="school" size={18} color="#fff" /></View><View style={styles.optionTextWrap}><Text style={styles.optionTitle}>{t('Open a demo account')}</Text><Text style={styles.optionSub}>{t('To learn trading and to test your strategies')}</Text></View><Ionicons name="chevron-forward" size={18} color={T.textSub} />
          </Pressable></View> : <Text style={styles.optionSub}>{t('Demo signup is disabled. Login and guest browsing are available.')}</Text>}
          <View style={styles.loginPanel} onLayout={event => { positions.current.panel = event.nativeEvent.layout.y; heights.current.panel = event.nativeEvent.layout.height; }}>
            <View style={styles.panelHeader}><View style={styles.panelTitleTopRow}><View style={styles.panelTitleRow}><Text style={styles.panelEyebrow}>{t('Existing account')}</Text></View></View><Text style={styles.sectionTitle}>{t('Login to an existing account')}</Text></View>
            <View style={styles.fieldGroup} onLayout={event => { positions.current.group = event.nativeEvent.layout.y; }}>
              {(['identity', 'password'] as const).map(key => <View key={key} style={styles.fieldBlock} onLayout={event => { positions.current[key] = event.nativeEvent.layout.y; heights.current[key] = event.nativeEvent.layout.height; }}><Text style={styles.inputLabel}>{t(key === 'identity' ? 'Login' : 'Password')}</Text><View style={styles.inputShell}><Ionicons name={key === 'identity' ? 'person-outline' : 'lock-closed-outline'} size={19} color={T.textMuted} />{input(key, styles.input)}{key === 'password' ? eye(styles.fieldIconButton) : null}</View></View>)}
              {renderOtpSection('broker')}
              <View style={styles.fieldBlock}><Text style={styles.inputLabel}>{t('Server')}</Text><Pressable style={({ pressed }) => [styles.inputShell, pressed && styles.inputShellPressed]} accessibilityRole="button" accessibilityLabel={t('Select broker')} unstable_pressDelay={0} onPress={props.onChangeBroker}><Ionicons name="server-outline" size={19} color={T.textMuted} /><Text style={styles.serverValue} numberOfLines={1}>{visibleServerName}</Text><Ionicons name="chevron-down" size={18} color={T.textSub} /></Pressable></View>
            </View>
            <View style={styles.formMetaRow}>{remember(styles, 'Save password', 21)}</View>
            <Pressable activateOnPressIn latencyLabel="auth.login.submit" {...(Platform.OS === 'ios' ? { activateOnPressIn: false } : undefined)} latencyBudgetMs={100} accessibilityRole="button" accessibilityState={{ disabled: props.disabled, busy: props.busy }} disabled={props.disabled} style={({ pressed }) => [styles.loginBtn, (pressed || props.disabled) && styles.loginBtnPressed]} onPress={props.onSubmit}>{submitContent || <Text style={styles.loginBtnText}>{t('Login')}</Text>}</Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View></Screen>;
  }

  // Layout 3: Classic "Login Account" screen with a broker server picker row,
  // Login ID & Password inputs, Remember me toggle, and register-demo link.
  const styles = loginStyles!;

  return <KeyboardAvoidingView style={[styles.bg, iosLoginKeyboardBottomPadding > 0 ? { paddingBottom: iosLoginKeyboardBottomPadding } : null]} enabled={Platform.OS !== 'ios' && !props.preview} behavior={Platform.OS === 'ios' ? undefined : 'padding'}>
    {webAutofillStyle}
    <View style={styles.headerRow}><Pressable activateOnPressIn activateOnTouchStart accessibilityRole="button" accessibilityLabel={t('Back')} style={styles.backBtn} onPress={props.onBack}><Ionicons name="arrow-back" size={24} color={T.text} /></Pressable><Text accessibilityRole="header" style={styles.headerTitle}>{t('Login Account')}</Text></View>
    <ScrollView ref={scroll} style={styles.container} onLayout={handleScrollViewportLayout} onContentSizeChange={handleScrollContentSizeChange} onScroll={handleScroll} scrollEventThrottle={16} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'} contentInsetAdjustmentBehavior="never" automaticallyAdjustContentInsets={false} keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
      <View style={styles.sectionTitleContainer}><Text style={styles.sectionTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.72}>{t('Sign in to your trading account')}</Text><Text style={styles.sectionSubtitle}>{t('Secure access to your broker workspace')}</Text></View>
      <View style={styles.formContainer} onLayout={event => { positions.current.form = event.nativeEvent.layout.y; heights.current.form = event.nativeEvent.layout.height; }}>
        {feedback}
        <View style={styles.fieldBlock}><Text style={styles.inputLabel}>{t('Broker Server')}</Text><View style={[styles.inputRow, styles.brokerInputRow]}>
          <View style={[styles.brokerAvatar, hasLogo ? styles.brokerLogoHasImage : styles.brokerAvatarFallback]}>{hasLogo && brokerLogoSource ? <Image key={props.logoUrl} source={brokerLogoSource} style={styles.brokerAvatarImage} resizeMode="contain" resizeMethod={Platform.OS === 'android' ? 'resize' : undefined} onError={handleLogoError} /> : <Text style={styles.brokerAvatarInitials}>{initials}</Text>}</View>
          <View style={styles.fieldValueColumn}><Text style={[styles.input, styles.brokerInput]}>{props.brokerId}</Text><Text style={styles.brokerInlineHint} numberOfLines={1}>{visibleServerName}</Text><View style={styles.brokerHealthStatusSlot} /></View>
          <Pressable style={styles.brokerPickerBtn} accessibilityRole="button" accessibilityLabel={t('Select broker')} unstable_pressDelay={0} onPress={props.onChangeBroker}><Ionicons name="chevron-down" size={19} color={T.accent} /></Pressable>
        </View></View><View style={styles.fieldDivider} />
        {(['identity', 'password'] as const).map(key => <React.Fragment key={key}><View style={styles.fieldBlock} onLayout={event => { positions.current[key] = event.nativeEvent.layout.y; heights.current[key] = event.nativeEvent.layout.height; }}><Text style={styles.inputLabel}>{t(key === 'identity' ? 'Login ID' : 'Password')}</Text><View style={styles.inputRow}><Ionicons name={key === 'identity' ? 'person-outline' : 'lock-closed-outline'} size={21} color={T.textSub} style={styles.inputLeadingIcon} />{input(key, [styles.input, styles.stackedInput])}{key === 'password' ? eye(styles.eyeIconBtn) : null}</View></View><View style={styles.fieldDivider} /></React.Fragment>)}
        {renderOtpSection('login')}
        {remember(styles, 'Remember me')}
        <Pressable onLayout={event => { positions.current.submitBottom = event.nativeEvent.layout.y + event.nativeEvent.layout.height; }} activateOnPressIn latencyLabel="auth.login.submit" {...(Platform.OS === 'ios' ? { activateOnPressIn: false } : undefined)} latencyBudgetMs={100} accessibilityRole="button" accessibilityState={{ disabled: props.disabled, busy: props.busy }} disabled={props.disabled} style={({ pressed }) => [styles.loginBtn, (pressed || props.disabled) && styles.loginBtnPressed]} onPress={props.onSubmit}>{submitContent || <Text style={styles.loginBtnText}>{t('LOGIN')}</Text>}</Pressable>
        {props.demoAllowed ? <View style={styles.registerPromptRow}><Text style={styles.registerPromptText}>{t("Don't have an account?")}</Text><Pressable style={styles.registerAccountBtn} disabled={props.busy} unstable_pressDelay={0} onPressIn={warmDemoAccountStyles} onPress={props.onDemo}><Text style={styles.registerAccountText}>{t('Register an account')}</Text></Pressable></View> : <Text style={styles.registerPromptText}>{t('Demo signup is disabled. Login and guest browsing are available.')}</Text>}
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
});

const otpInlineStyles = StyleSheet.create({
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  labelNoMargin: {
    marginBottom: 0,
  },
  requiredBadge: {
    color: '#F59E0B',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
  },
  errorText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: 16,
    marginTop: 6,
  },
  toggleRowLogin: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: -4,
    marginBottom: 8,
  },
  toggleRowBroker: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: -2,
  },
  toggleText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },
});
