// =============================================================================
// FILE: src/features/chart/components/OneClickRiskDisclaimerOverlay.tsx
//
// What this file does in the UI (in simple words):
// Renders a concise, theme-adaptive "One-Click Trading" risk disclaimer popup
// with "Reject" and "Accept" actions when the user takes their first One-Click
// trade or enables One-Click Trading on the Chart / Trade screens.
// =============================================================================

import React, { memo, useEffect, useRef } from 'react';
import { Alert, BackHandler, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Callback invoked once after the user taps "Accept" on the disclaimer popup.
export type OneClickDisclaimerConfirmCallback = () => void;

type OneClickDisclaimerListener = (visible: boolean) => void;

// Lightweight module-level pub/sub store so any screen (Chart, Trade, Settings)
// can request the One-Click disclaimer popup without threading props through navigation.
let disclaimerVisible = false;
let pendingConfirmCallback: OneClickDisclaimerConfirmCallback | null = null;
const disclaimerListeners = new Set<OneClickDisclaimerListener>();

// Updates visibility and notifies every mounted host listener.
function emitDisclaimerVisibility(nextVisible: boolean): void {
  disclaimerVisible = nextVisible;
  disclaimerListeners.forEach((listener) => listener(nextVisible));
}

// Opens the One-Click risk disclaimer popup and optionally stores an action
// (such as enabling One-Click mode or executing the pending tap) to run on Accept.
export function requestOneClickRiskDisclaimer(
  onConfirm?: OneClickDisclaimerConfirmCallback,
): void {
  pendingConfirmCallback = onConfirm ?? null;
  emitDisclaimerVisibility(true);
}

// Closes the disclaimer popup and discards any stored confirmation callback.
export function dismissOneClickRiskDisclaimer(): void {
  pendingConfirmCallback = null;
  emitDisclaimerVisibility(false);
}

// Closes the disclaimer popup and returns (and clears) the pending callback so
// the host can run it exactly once after the user taps "Accept".
export function consumeOneClickRiskDisclaimerConfirm(): OneClickDisclaimerConfirmCallback | null {
  const callback = pendingConfirmCallback;
  pendingConfirmCallback = null;
  emitDisclaimerVisibility(false);

  return callback;
}

// Returns whether the One-Click disclaimer popup is currently shown.
export function getOneClickRiskDisclaimerVisible(): boolean {
  return disclaimerVisible;
}

// Subscribes to visibility changes and returns an unsubscribe cleanup function.
export function subscribeOneClickRiskDisclaimer(
  listener: OneClickDisclaimerListener,
): () => void {
  disclaimerListeners.add(listener);

  return () => {
    disclaimerListeners.delete(listener);
  };
}

// Props for the centered One-Click Trading risk disclaimer dialog component.
export type OneClickRiskDisclaimerOverlayProps = Readonly<{
  visible: boolean;
  isDark: boolean;
  onCancel: () => void;
  onAccept: () => void;
}>;

// Renders the dimmed backdrop and centered Reject / Accept confirmation card
// warning users that One-Click orders execute immediately with no review step.
export const OneClickRiskDisclaimerOverlay = memo(function OneClickRiskDisclaimerOverlay({
  visible,
  isDark,
  onCancel,
  onAccept,
}: OneClickRiskDisclaimerOverlayProps) {
  const { t } = useTranslation();
  const isNativeAlertPlatform = Platform.OS === 'ios' || Platform.OS === 'android';
  const wasVisibleRef = useRef(false);
  const onCancelRef = useRef(onCancel);
  const onAcceptRef = useRef(onAccept);
  const translateRef = useRef(t);
  const isDarkRef = useRef(isDark);
  onCancelRef.current = onCancel;
  onAcceptRef.current = onAccept;
  translateRef.current = t;
  isDarkRef.current = isDark;

  useEffect(() => {
    if (!isNativeAlertPlatform) return;
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) return;
    wasVisibleRef.current = true;

    let settled = false;
    const handleNativeReject = () => {
      if (settled) return;
      settled = true;
      onCancelRef.current();
    };
    const handleNativeAccept = () => {
      if (settled) return;
      settled = true;
      onAcceptRef.current();
    };

    const translate = translateRef.current;
    Alert.alert(
      translate('One-Click Trading'),
      translate(
        'One-Click trading is highly risky. Orders execute immediately without confirmation. Are you sure you want to enable?',
      ),
      [
        { text: translate('Reject'), style: 'cancel', onPress: handleNativeReject },
        { text: translate('Accept'), onPress: handleNativeAccept },
      ],
      {
        cancelable: true,
        onDismiss: handleNativeReject,
        userInterfaceStyle: isDarkRef.current ? 'dark' : 'light',
      },
    );
  }, [isNativeAlertPlatform, visible]);

  // Intercept Android's hardware back button while the Web/fallback modal is open.
  useEffect(() => {
    if (!visible || isNativeAlertPlatform) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });

    return () => subscription.remove();
  }, [isNativeAlertPlatform, onCancel, visible]);

  if (!visible || isNativeAlertPlatform) {
    return null;
  }

  // Pick light-mode or dark-mode surface, divider, and button label colors.
  const backdropColor = isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(0, 0, 0, 0.35)';
  const cardBg = isDark ? '#242426' : '#FFFFFF';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const pressedBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const titleColor = isDark ? '#FFFFFF' : '#111827';
  const messageColor = isDark ? '#A1A1AA' : '#4B5563';
  const cancelColor = isDark ? '#E4E4E7' : '#374151';
  const confirmColor = isDark ? '#3B82F6' : '#2563EB';

  // Render a dimmed full-screen press-to-dismiss backdrop behind the centered
  // risk warning card containing the warning copy and split Reject / Accept buttons.
  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={onCancel}
    >
      <View
        style={[styles.root, { backgroundColor: backdropColor }]}
        testID="one-click-risk-disclaimer-overlay"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Close disclaimer')}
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
              {t('One-Click Trading')}
            </Text>

            <Text style={[styles.message, { color: messageColor }]}>
              {t(
                'One-Click trading is highly risky. Orders execute immediately without confirmation. Are you sure you want to enable?',
              )}
            </Text>
          </View>

          <View style={[styles.actionsRow, { borderTopColor: dividerColor }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Reject')}
              testID="one-click-disclaimer-reject"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
              onPress={onCancel}
              unstable_pressDelay={0}
            >
              <Text style={[styles.cancelText, { color: cancelColor }]}>
                {t('Reject')}
              </Text>
            </Pressable>

            <View style={[styles.verticalDivider, { backgroundColor: dividerColor }]} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Accept')}
              testID="one-click-disclaimer-accept"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
              onPress={onAccept}
              unstable_pressDelay={0}
            >
              <Text style={[styles.confirmText, { color: confirmColor }]}>
                {t('Accept')}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});

// Layout and typography styles for the centered disclaimer card and split Reject/Accept bar.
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
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.regular,
  },

  confirmText: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
  },
});
