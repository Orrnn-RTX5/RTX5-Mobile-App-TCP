// =============================================================================
// FILE: src/features/trade/InvestorPasswordRequiredOverlay.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a centered, theme-adaptive popup (matching the One-Click Trading
// risk disclaimer dialog) whenever an investor (read-only) session tries to
// place, modify, or close a trade. Buy/Sell buttons stay visible instead of
// disappearing; tapping them opens this popup asking the user to login using
// their user (master) password.
// =============================================================================

import React, { memo, useCallback, useEffect, useSyncExternalStore } from 'react';
import { BackHandler, Modal, Platform, StyleSheet, Text, View } from 'react-native';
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

export type InvestorPasswordRequiredOverlayProps = Readonly<{
  visible: boolean;
  isDark: boolean;
  onCancel: () => void;
  onLogin: () => void;
}>;

export const InvestorPasswordRequiredOverlay = memo(function InvestorPasswordRequiredOverlay({
  visible,
  isDark,
  onCancel,
  onLogin,
}: InvestorPasswordRequiredOverlayProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!visible) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });

    return () => subscription.remove();
  }, [onCancel, visible]);

  if (!visible) {
    return null;
  }

  // Exact visual tokens shared with OneClickRiskDisclaimerOverlay.
  const backdropColor = isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(0, 0, 0, 0.35)';
  const cardBg = isDark ? '#242426' : '#FFFFFF';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const pressedBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const titleColor = isDark ? '#FFFFFF' : '#111827';
  const messageColor = isDark ? '#A1A1AA' : '#4B5563';
  const cancelColor = isDark ? '#E4E4E7' : '#374151';
  const confirmColor = isDark ? '#3B82F6' : '#2563EB';

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View
        style={[styles.root, { backgroundColor: backdropColor }]}
        testID="investor-password-required-overlay"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Close')}
          style={styles.backdrop}
          onPress={onCancel}
          unstable_pressDelay={0}
        />

        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onCancel}
          style={[
            styles.dialog,
            {
              backgroundColor: cardBg,
              borderColor: dividerColor,
            },
          ]}
        >
          <View style={styles.content}>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: titleColor }]}
              numberOfLines={1}
            >
              {t('User Password Required')}
            </Text>

            <Text style={[styles.message, { color: messageColor }]}>
              {t(
                'You are logged in with an investor (read-only) password. Please login using your user password to place or manage trades.',
              )}
            </Text>
          </View>

          <View style={[styles.actionsRow, { borderTopColor: dividerColor }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Cancel')}
              testID="investor-password-cancel"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
              onPress={onCancel}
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
              onPress={onLogin}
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
    // On iOS, let UIKit dismiss this modal before GuestFlowHost presents Login.
    const delayMs = Platform.OS === 'ios' ? 80 : 0;
    if (delayMs > 0) {
      setTimeout(() => requestAccountEntry('login'), delayMs);
    } else {
      requestAccountEntry('login');
    }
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
    paddingHorizontal: 28,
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

  content: {
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 16,
    alignItems: 'center',
  },

  title: {
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
  },

  message: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },

  actionsRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    height: 44,
  },

  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  verticalDivider: {
    width: StyleSheet.hairlineWidth,
    height: '100%',
  },

  cancelText: {
    fontSize: 16,
    fontWeight: '400',
  },

  confirmText: {
    fontSize: 16,
    fontWeight: '600',
  },
});
