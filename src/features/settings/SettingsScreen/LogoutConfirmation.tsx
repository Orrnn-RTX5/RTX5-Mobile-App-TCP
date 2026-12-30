// =============================================================================
// FILE: src/features/settings/SettingsScreen/LogoutConfirmation.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Shows the themed institutional "Logout" confirmation modal when a user taps
// Logout in Settings, matching the app's Light and Dark palette on Android,
// iOS, and Web instead of falling back to an un-themed native OS Alert.
//
// HOW IT WORKS:
// - Uses getLogoutDialogLayout to size the dialog cleanly inside device safe
//   areas and automatically stacks Cancel / Logout buttons vertically on narrow
//   screens or large system font scales.
// - On iOS, waits for UIKit's `onDismiss` callback before invoking `onConfirm`
//   so the Logout modal finishes closing before the Login modal opens.
// =============================================================================

import { useLayoutEffect, useRef, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Modal, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import type { ThemeColors } from '../../../ui/theme/glass';
import { getLogoutDialogLayout } from './logoutDialogLayout';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TEXT_METRICS,
} from '../../../ui/theme/typography';

// Public logout confirmation popup wrapper that computes safe-area dialog bounds when visible.
export function LogoutConfirmation({ visible, T, isDark, accountSummary, onCancel, onConfirm }: {
  visible: boolean;
  T: ThemeColors;
  isDark?: boolean;
  accountSummary?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (!visible) return null;

  return <PresentedLogoutConfirmation
    layout={getLogoutDialogLayout(width, height, fontScale, insets)}
    T={T}
    isDark={isDark}
    accountSummary={accountSummary}
    onCancel={onCancel}
    onConfirm={onConfirm}
  />;
}

// Inner dialog instance sized reactively to the live viewport layout.
function PresentedLogoutConfirmation({ layout, T, isDark, accountSummary, onCancel, onConfirm }: {
  layout: ReturnType<typeof getLogoutDialogLayout>;
  T: ThemeColors;
  isDark?: boolean;
  accountSummary?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  // Prefer an explicit `isDark` prop, and fall back safely to light-palette tokens
  // (`GLight.bg` = `#F2F4F8`, `GLight.glass2` = `#FFFFFF`) so light theme never
  // mis-detects as dark on either Android or iOS.
  const resolvedIsDark =
    typeof isDark === 'boolean'
      ? isDark
      : T.bg !== '#F2F4F8' && T.bg !== '#F2F2F7' && T.glass2 !== '#FFFFFF';
  const trimmedAccountSummary =
    typeof accountSummary === 'string' && accountSummary.trim().length > 0
      ? accountSummary.trim()
      : null;

  // Follow live viewport, safe-area, and Dynamic Type changes across rotation,
  // iPad Split View, Slide Over, and Stage Manager without remounting the modal.
  const frame = layout;
  const [nativeVisible, setNativeVisible] = useState(true);
  const confirmPhase = useRef<'open' | 'dismissing' | 'complete'>('open');
  const dismissFallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const clearDismissFallback = () => {
    if (dismissFallbackTimer.current !== null) {
      clearTimeout(dismissFallbackTimer.current);
      dismissFallbackTimer.current = null;
    }
  };

  // Track mount status synchronously so delayed native dismissal callbacks never fire after unmount.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearDismissFallback();
    };
  }, []);

  // Confirms logout once: on iOS hides this overlay first so UIKit finishes dismissing before Login opens.
  const handleConfirm = () => {
    if (!mounted.current || confirmPhase.current !== 'open') return;
    if (Platform.OS === 'ios') {
      // Login presents another native overlay. Keep this component mounted until
      // UIKit acknowledges its dismissal, with a bounded fallback in case iOS
      // Fabric skips `onDismiss` for `animationType="none"`.
      confirmPhase.current = 'dismissing';
      setNativeVisible(false);
      clearDismissFallback();
      dismissFallbackTimer.current = setTimeout(() => {
        dismissFallbackTimer.current = null;
        if (!mounted.current || confirmPhase.current !== 'dismissing') return;
        confirmPhase.current = 'complete';
        onConfirm();
      }, 250);
      return;
    }

    confirmPhase.current = 'complete';
    onConfirm();
  };

  // Fires on iOS once UIKit finishes closing this overlay, completing the deferred logout handoff.
  const handleDismiss = () => {
    clearDismissFallback();
    if (!mounted.current || confirmPhase.current !== 'dismissing') return;
    confirmPhase.current = 'complete';
    onConfirm();
  };

  // Dismisses the confirmation popup without signing the user out.
  const handleCancel = () => {
    clearDismissFallback();
    if (!mounted.current || confirmPhase.current === 'complete') return;
    confirmPhase.current = 'complete';
    onCancel();
  };

  const overlayBg = resolvedIsDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.48)';
  const iconBadgeBg = resolvedIsDark ? 'rgba(255, 90, 95, 0.13)' : 'rgba(220, 38, 38, 0.08)';
  const iconBadgeBorder = resolvedIsDark ? 'rgba(255, 90, 95, 0.24)' : 'rgba(220, 38, 38, 0.16)';
  const iconGlyphColor = resolvedIsDark ? '#FF5A5F' : '#DC2626';
  const messageColor = resolvedIsDark ? 'rgba(235, 235, 245, 0.72)' : '#475569';
  const accountPillBg = resolvedIsDark ? 'rgba(255, 255, 255, 0.05)' : '#F8FAFC';
  const accountPillBorder = resolvedIsDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.08)';
  const accountPillTextColor = resolvedIsDark ? 'rgba(235, 235, 245, 0.74)' : '#475569';
  const dividerColor = resolvedIsDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)';
  const shadowColor = resolvedIsDark ? '#000000' : '#0F172A';
  const shadowOpacity = resolvedIsDark ? 0.34 : 0.12;

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={nativeVisible}
      transparent
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={handleCancel}
      onDismiss={handleDismiss}
    >
      <View style={[styles.overlay, {
        backgroundColor: overlayBg,
        paddingTop: frame.paddingTop,
        paddingBottom: frame.paddingBottom,
        paddingLeft: frame.paddingLeft,
        paddingRight: frame.paddingRight,
      }]}>
        {/* Dimmed backdrop press cancels logout */}
        <FastPressable
          style={StyleSheet.absoluteFillObject}
          onPress={handleCancel}
          accessible={false}
          importantForAccessibility="no"
        />

        {/* Centered institutional confirmation card sized inside safe areas & Dynamic Type */}
        <View
          testID="logout-confirmation-dialog"
          accessibilityViewIsModal
          onAccessibilityEscape={handleCancel}
          style={[
            styles.dialog,
            {
              width: frame.width,
              maxHeight: frame.maxHeight,
              backgroundColor: T.glass2,
              borderColor: resolvedIsDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.09)',
              shadowColor,
              shadowOpacity,
            },
          ]}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.content, {
              paddingHorizontal: frame.contentPaddingHorizontal,
              paddingVertical: frame.contentPaddingVertical,
            }]}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            showsVerticalScrollIndicator={false}
            bounces={false}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
          >
            {/* Soft crimson rounded-square emblem matching the Settings Logout icon tile */}
            <View
              testID="logout-confirmation-icon-badge"
              accessible={false}
              style={[
                styles.iconBadge,
                {
                  backgroundColor: iconBadgeBg,
                  borderColor: iconBadgeBorder,
                },
              ]}
            >
              <Ionicons name="log-out-outline" size={22} color={iconGlyphColor} accessible={false} />
            </View>

            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
              style={[styles.title, { color: T.text }]}
            >
              {t('Logout')}
            </Text>

            {trimmedAccountSummary ? (
              <View
                testID="logout-confirmation-account-pill"
                style={[
                  styles.accountPill,
                  {
                    backgroundColor: accountPillBg,
                    borderColor: accountPillBorder,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
                  style={[styles.accountPillText, { color: accountPillTextColor }]}
                >
                  {trimmedAccountSummary}
                </Text>
              </View>
            ) : null}

            <Text
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
              style={[styles.message, { color: messageColor }]}
            >
              {t('Are you sure you want to logout? You will need to sign in again.')}
            </Text>

            <View
              accessible={false}
              style={[styles.divider, { backgroundColor: dividerColor }]}
            />

            <View style={[styles.actions, frame.stackActions && styles.actionsStacked]}>
              <FastPressable
                onPress={handleCancel}
                accessibilityRole="button"
                accessibilityLabel={t('Cancel')}
                testID="logout-confirmation-cancel"
                latencyLabel="settings.logout.cancel"
                android_ripple={{ color: resolvedIsDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)' }}
                style={({ pressed }) => [
                  styles.button,
                  !frame.stackActions && styles.buttonInline,
                  {
                    borderColor: resolvedIsDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)',
                    backgroundColor: pressed
                      ? (resolvedIsDark ? T.inputBg : '#E2E8F0')
                      : (resolvedIsDark ? '#2A2A2D' : '#F1F5F9'),
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                  style={[styles.buttonText, { color: T.text }]}
                >
                  {t('Cancel')}
                </Text>
              </FastPressable>

              <FastPressable
                onPress={handleConfirm}
                accessibilityRole="button"
                accessibilityLabel={t('Logout')}
                testID="logout-confirmation-confirm"
                latencyLabel="settings.logout.confirm"
                android_ripple={{ color: 'rgba(255,255,255,0.16)' }}
                style={({ pressed }) => [
                  styles.button,
                  !frame.stackActions && styles.buttonInline,
                  {
                    borderColor: T.trading.sell.primary,
                    backgroundColor: pressed ? T.trading.sell.active : T.trading.sell.primary,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                  style={[styles.buttonText, styles.confirmButtonText, { color: '#FFFFFF' }]}
                >
                  {t('Logout')}
                </Text>
              </FastPressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// Overlay backdrop, card container, icon emblem, typography, and stacked/inline button styles.
const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  dialog: {
    flexGrow: 0,
    flexShrink: 0,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 20,
    elevation: 10,
  },

  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { alignItems: 'center' },
  iconBadge: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  title: {
    minWidth: 0,
    marginTop: 14,
    fontSize: FONT_SIZE.titleSm,
    lineHeight: LINE_HEIGHT.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  accountPill: {
    maxWidth: '100%',
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  accountPillText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  message: {
    alignSelf: 'stretch',
    marginTop: 10,
    paddingHorizontal: 4,
    fontSize: FONT_SIZE.base,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  divider: {
    alignSelf: 'stretch',
    height: StyleSheet.hairlineWidth,
    marginTop: 20,
    marginBottom: 16,
  },
  actions: { alignSelf: 'stretch', flexDirection: 'row', gap: 10 },
  actionsStacked: { flexDirection: 'column' },
  button: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  buttonInline: { flex: 1, minWidth: 0 },
  buttonText: {
    maxWidth: '100%',
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  confirmButtonText: { fontWeight: FONT_WEIGHT.semibold },
  pressed: { transform: [{ scale: 0.985 }] },
});
