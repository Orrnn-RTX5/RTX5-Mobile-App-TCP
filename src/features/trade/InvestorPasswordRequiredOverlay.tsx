// =============================================================================
// FILE: src/features/trade/InvestorPasswordRequiredOverlay.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a centered, theme-adaptive popup (matching the One-Click Trading
// risk disclaimer dialog) whenever an investor (read-only) session tries to
// place, modify, or close a trade. Buy/Sell buttons stay visible instead of
// disappearing; tapping them opens this popup asking the user to login using
// their master password.
// =============================================================================

import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, BackHandler, Modal, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../i18n/useTranslation';
import {
  dismissInvestorPasswordPrompt,
  getInvestorPasswordPromptVisible,
  subscribeInvestorPasswordPrompt,
} from '../../state/investorPasswordPrompt';
import { useThemeMode } from '../../state/themeMode';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { requestAccountEntry } from './authFlowState';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

export type InvestorPasswordRequiredOverlayProps = Readonly<{
  visible: boolean;
  isDark: boolean;
  onCancel: () => void;
  onLogin: () => void;
}>;

const PresentedInvestorPasswordRequiredOverlay = memo(function PresentedInvestorPasswordRequiredOverlay({
  isDark,
  onCancel,
  onLogin,
}: Omit<InvestorPasswordRequiredOverlayProps, 'visible'>) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [nativeVisible, setNativeVisible] = useState(true);
  const actionPhaseRef = useRef<'open' | 'dismissing' | 'complete'>('open');
  const dismissFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clearDismissFallback = useCallback(() => {
    if (dismissFallbackTimerRef.current !== null) {
      clearTimeout(dismissFallbackTimerRef.current);
      dismissFallbackTimerRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearDismissFallback();
    };
  }, [clearDismissFallback]);

  const handleCancel = useCallback(() => {
    clearDismissFallback();
    if (!mountedRef.current || actionPhaseRef.current === 'complete') return;
    actionPhaseRef.current = 'complete';
    onCancel();
  }, [clearDismissFallback, onCancel]);

  const handleLogin = useCallback(() => {
    if (!mountedRef.current || actionPhaseRef.current !== 'open') return;
    if (Platform.OS === 'ios') {
      // GuestFlowHost presents another native Modal for Login. Keep this Modal
      // mounted until UIKit fires `onDismiss`, with a bounded fallback in case
      // iOS Fabric omits `onDismiss` when `animationType="none"`.
      actionPhaseRef.current = 'dismissing';
      setNativeVisible(false);
      clearDismissFallback();
      dismissFallbackTimerRef.current = setTimeout(() => {
        dismissFallbackTimerRef.current = null;
        if (!mountedRef.current || actionPhaseRef.current !== 'dismissing') return;
        actionPhaseRef.current = 'complete';
        onLogin();
      }, 250);
      return;
    }

    actionPhaseRef.current = 'complete';
    onLogin();
  }, [clearDismissFallback, onLogin]);

  const handleDismiss = useCallback(() => {
    clearDismissFallback();
    if (!mountedRef.current || actionPhaseRef.current !== 'dismissing') return;
    actionPhaseRef.current = 'complete';
    onLogin();
  }, [clearDismissFallback, onLogin]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleCancel();
      return true;
    });

    return () => subscription.remove();
  }, [handleCancel]);

  // Exact visual tokens shared with OneClickRiskDisclaimerOverlay.
  const backdropColor = isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(0, 0, 0, 0.35)';
  const cardBg = isDark ? '#242426' : '#FFFFFF';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const pressedBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const titleColor = isDark ? '#FFFFFF' : '#111827';
  const messageColor = isDark ? '#A1A1AA' : '#4B5563';
  const cancelColor = isDark ? '#E4E4E7' : '#374151';
  const confirmColor = isDark ? '#3B82F6' : '#2563EB';
  const dialogMaxHeight = Math.max(160, windowHeight - insets.top - insets.bottom - 32);

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={nativeVisible}
      transparent
      animationType="none"
      onRequestClose={handleCancel}
      onDismiss={handleDismiss}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: backdropColor,
            paddingTop: Math.max(16, insets.top + 12),
            paddingBottom: Math.max(16, insets.bottom + 12),
            paddingLeft: Math.max(28, insets.left + 16),
            paddingRight: Math.max(28, insets.right + 16),
          },
        ]}
        testID="investor-password-required-overlay"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Close')}
          style={styles.backdrop}
          onPress={handleCancel}
          unstable_pressDelay={0}
        />

        <View
          accessibilityViewIsModal
          onAccessibilityEscape={handleCancel}
          style={[
            styles.dialog,
            {
              maxHeight: dialogMaxHeight,
              backgroundColor: cardBg,
              borderColor: dividerColor,
            },
          ]}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            showsVerticalScrollIndicator={false}
            bounces={false}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
          >
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: titleColor }]}
              numberOfLines={2}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {t('Master Password Required')}
            </Text>

            <Text style={[styles.message, { color: messageColor }]}>
              {t(
                'You are logged in with an investor (read-only) password. Please login using your master password to place or manage trades.',
              )}
            </Text>
          </ScrollView>

          <View style={[styles.actionsRow, { borderTopColor: dividerColor }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Cancel')}
              testID="investor-password-cancel"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
              onPress={handleCancel}
              unstable_pressDelay={0}
            >
              <Text style={[styles.cancelText, { color: cancelColor }]}>
                {t('Cancel')}
              </Text>
            </Pressable>

            <View style={[styles.verticalDivider, { backgroundColor: dividerColor }]} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Login')}
              testID="investor-password-login"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
              onPress={handleLogin}
              unstable_pressDelay={0}
            >
              <Text style={[styles.confirmText, { color: confirmColor }]}>
                {t('Login')}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});

export const InvestorPasswordRequiredOverlay = memo(function InvestorPasswordRequiredOverlay({
  visible,
  isDark,
  onCancel,
  onLogin,
}: InvestorPasswordRequiredOverlayProps) {
  const { t } = useTranslation();
  const isNativeAlertPlatform = Platform.OS === 'ios' || Platform.OS === 'android';
  const wasVisibleRef = useRef(false);
  const mountedRef = useRef(true);
  const onCancelRef = useRef(onCancel);
  const onLoginRef = useRef(onLogin);
  const translateRef = useRef(t);
  const isDarkRef = useRef(isDark);
  onCancelRef.current = onCancel;
  onLoginRef.current = onLogin;
  translateRef.current = t;
  isDarkRef.current = isDark;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isNativeAlertPlatform) return;
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) return;
    wasVisibleRef.current = true;

    let settled = false;
    const handleNativeCancel = () => {
      if (settled || !mountedRef.current) return;
      settled = true;
      onCancelRef.current();
    };
    const handleNativeLogin = () => {
      if (settled || !mountedRef.current) return;
      settled = true;
      onLoginRef.current();
    };

    const translate = translateRef.current;
    Alert.alert(
      translate('Master Password Required'),
      translate(
        'You are logged in with an investor (read-only) password. Please login using your master password to place or manage trades.',
      ),
      [
        { text: translate('Cancel'), style: 'cancel', onPress: handleNativeCancel },
        { text: translate('Login'), onPress: handleNativeLogin },
      ],
      {
        cancelable: true,
        onDismiss: handleNativeCancel,
        userInterfaceStyle: isDarkRef.current ? 'dark' : 'light',
      },
    );
  }, [isNativeAlertPlatform, visible]);

  if (!visible || isNativeAlertPlatform) {
    return null;
  }

  return (
    <PresentedInvestorPasswordRequiredOverlay
      isDark={isDark}
      onCancel={onCancel}
      onLogin={onLogin}
    />
  );
});

/**
 * Root-level host mounted once in `app/_layout.tsx` so any trade action from
 * Chart, Order Ticket, Trade, Close, Modify, or Bulk shows the same popup.
 */
export const InvestorPasswordRequiredHost = memo(function InvestorPasswordRequiredHost() {
  const themeMode = useThemeMode();
  const visible = useSyncExternalStore(
    subscribeInvestorPasswordPrompt,
    getInvestorPasswordPromptVisible,
    () => false,
  );

  const handleCancel = useCallback(() => {
    dismissInvestorPasswordPrompt();
  }, []);

  const handleLogin = useCallback(() => {
    dismissInvestorPasswordPrompt();
    requestAccountEntry('login');
  }, []);

  return (
    <InvestorPasswordRequiredOverlay
      visible={visible}
      isDark={themeMode === 'dark'}
      onCancel={handleCancel}
      onLogin={handleLogin}
    />
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },

  dialog: {
    width: '100%',
    maxWidth: 332,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
  },

  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },

  content: {
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 16,
    alignItems: 'center',
  },

  title: {
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.medium,
    textAlign: 'center',
  },

  message: {
    marginTop: 6,
    fontSize: FONT_SIZE.md,
    lineHeight: 18,
    textAlign: 'center',
  },

  actionsRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    minHeight: 44,
  },

  button: {
    flex: 1,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },

  verticalDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
  },

  cancelText: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
  },

  confirmText: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
  },
});
