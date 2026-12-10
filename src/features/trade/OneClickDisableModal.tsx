// =============================================================================
// FILE: src/features/trade/OneClickDisableModal.tsx
//
// What this file does in the UI (in simple words):
// Renders a clean, natural, theme-adaptive confirmation dialog when the user
// switches off One-Click Trading in Settings or One-Click Terms.
// =============================================================================

import React, { memo, useEffect, useRef } from 'react';
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import type { OneClickDisableAlertButton } from './oneClickDisableConfirmation';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Structured prompt data needed to display the confirmation dialog.
export type OneClickDisablePromptState = Readonly<{
  title: string;
  message: string;
  cancelText: string;
  confirmText: string;
  onCancel?: () => void;
  onConfirm?: () => void;
}>;

// Normalizes the title, message, and two button descriptors into a dialog prompt object.
/**
 * Converts the `requestOneClickPreferenceChange` alert payload into modal state.
 */
export function createOneClickDisablePromptState(
  title: string,
  message: string,
  buttons: OneClickDisableAlertButton[],
): OneClickDisablePromptState {
  const cancelBtn = buttons.find((btn) => btn.style === 'cancel') ?? buttons[0];
  const confirmBtn = buttons.find((btn) => btn !== cancelBtn) ?? buttons[1];

  return {
    title,
    message,
    cancelText: cancelBtn?.text ?? 'Cancel',
    confirmText: confirmBtn?.text ?? 'OK',
    onCancel: cancelBtn?.onPress,
    onConfirm: confirmBtn?.onPress,
  };
}

// Props accepted by the confirmation popup component.
export type OneClickDisableModalProps = Readonly<{
  prompt: OneClickDisablePromptState | null;
  isDark: boolean;
  onClose: () => void;
}>;

/**
 * Natural, icon-free Dark & Light confirmation dialog for disabling One-Click Trading.
 */
export const OneClickDisableModal = memo(function OneClickDisableModal({
  prompt,
  isDark,
  onClose,
}: OneClickDisableModalProps) {
  const insets = useSafeAreaInsets();
  const isNativeAlertPlatform = Platform.OS === 'ios' || Platform.OS === 'android';
  const alertedPromptRef = useRef<OneClickDisablePromptState | null>(null);
  const onCloseRef = useRef(onClose);
  const isDarkRef = useRef(isDark);
  onCloseRef.current = onClose;
  isDarkRef.current = isDark;

  useEffect(() => {
    if (!isNativeAlertPlatform) return;
    if (!prompt) {
      alertedPromptRef.current = null;
      return;
    }
    if (alertedPromptRef.current === prompt) return;
    alertedPromptRef.current = prompt;

    let settled = false;
    const handleNativeCancel = () => {
      if (settled) return;
      settled = true;
      const cancelCallback = prompt.onCancel;
      onCloseRef.current();
      cancelCallback?.();
    };
    const handleNativeConfirm = () => {
      if (settled) return;
      settled = true;
      const confirmCallback = prompt.onConfirm;
      onCloseRef.current();
      confirmCallback?.();
    };

    Alert.alert(
      prompt.title,
      prompt.message,
      [
        { text: prompt.cancelText, style: 'cancel', onPress: handleNativeCancel },
        { text: prompt.confirmText, onPress: handleNativeConfirm },
      ],
      {
        cancelable: true,
        onDismiss: handleNativeCancel,
        userInterfaceStyle: isDarkRef.current ? 'dark' : 'light',
      },
    );
  }, [isNativeAlertPlatform, prompt]);

  // Render nothing while inactive or when delegated to native Alert.alert on iOS/Android.
  if (!prompt || isNativeAlertPlatform) {
    return null;
  }

  // Close the dialog first, then invoke any cancel callback so state updates feel instant.
  const handleCancel = () => {
    const cancelCallback = prompt.onCancel;
    onClose();
    cancelCallback?.();
  };

  // Close the dialog first, then commit the disable action so the switch turns off cleanly.
  const handleConfirm = () => {
    const confirmCallback = prompt.onConfirm;
    onClose();
    confirmCallback?.();
  };

  // Pick high-contrast dark or light colors for the backdrop, dialog card, dividers, and labels.
  const overlayBg = isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(0, 0, 0, 0.35)';
  const cardBg = isDark ? '#242426' : '#FFFFFF';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const pressedBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const titleColor = isDark ? '#FFFFFF' : '#111827';
  const messageColor = isDark ? '#A1A1AA' : '#4B5563';
  const cancelColor = isDark ? '#E4E4E7' : '#374151';
  const confirmColor = isDark ? '#3B82F6' : '#2563EB';

  // Render centered translucent overlay with tap-outside dismiss and Cancel / Confirm action bar.
  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={handleCancel}
    >
      <View
        style={[
          styles.overlay,
          { backgroundColor: overlayBg },
          Platform.OS === 'ios' && {
            paddingTop: Math.max(16, insets.top + 12),
            paddingBottom: Math.max(16, insets.bottom + 12),
            paddingLeft: Math.max(28, insets.left + 16),
            paddingRight: Math.max(28, insets.right + 16),
          },
        ]}
        testID="one-click-disable-modal"
      >
        <FastPressable
          style={StyleSheet.absoluteFillObject}
          onPress={handleCancel}
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={handleCancel}
          style={[
            styles.dialog,
            {
              backgroundColor: cardBg,
              borderColor: dividerColor,
            },
            Platform.OS === 'ios' && { maxHeight: '100%' },
          ]}
        >
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            style={styles.contentScroll}
            contentContainerStyle={styles.content}
          >
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: titleColor }]}
              numberOfLines={2}
              adjustsFontSizeToFit
            >
              {prompt.title}
            </Text>

            <Text style={[styles.message, { color: messageColor }]}>
              {prompt.message}
            </Text>
          </ScrollView>

          <View style={[styles.actionsRow, { borderTopColor: dividerColor }]}>
            <FastPressable
              onPress={handleCancel}
              accessibilityRole="button"
              accessibilityLabel={prompt.cancelText}
              testID="one-click-disable-cancel"
              latencyLabel="settings.oneClick.cancel"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
            >
              <Text style={[styles.cancelText, { color: cancelColor }]}>
                {prompt.cancelText}
              </Text>
            </FastPressable>

            <View style={[styles.verticalDivider, { backgroundColor: dividerColor }]} />

            <FastPressable
              onPress={handleConfirm}
              accessibilityRole="button"
              accessibilityLabel={prompt.confirmText}
              testID="one-click-disable-confirm"
              latencyLabel="settings.oneClick.confirm"
              style={({ pressed }) => [
                styles.button,
                pressed && { backgroundColor: pressedBg },
              ]}
            >
              <Text style={[styles.confirmText, { color: confirmColor }]}>
                {prompt.confirmText}
              </Text>
            </FastPressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});

// Static layout styles for the centered overlay card and two-button footer.
const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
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

  contentScroll: {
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
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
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
