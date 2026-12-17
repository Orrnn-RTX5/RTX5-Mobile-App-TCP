// =============================================================================
// FILE: src/features/trade/OneClickDisableModal.tsx
//
// What this file does in the UI (in simple words):
// Renders a compact, theme-adaptive confirmation dialog when the user switches
// off One-Click Trading in Settings or One-Click Terms.
// Always matches the active in-app Light or Dark theme on Android, iOS, and Web.
// =============================================================================

import React, { memo, useCallback, useEffect } from 'react';
import {
  BackHandler,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TEXT_METRICS,
} from '../../ui/theme/typography';
import type { OneClickDisableAlertButton } from './oneClickDisableConfirmation';
import { getOneClickDialogPalette } from './oneClickDialogTheme';

// Structured prompt data needed to display the confirmation dialog.
export type OneClickDisablePromptState = Readonly<{
  title: string;
  message: string;
  cancelText: string;
  confirmText: string;
  onCancel?: () => void;
  onConfirm?: () => void;
}>;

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
 * Zero-cost outer wrapper so hidden screens never subscribe to viewport/safe-area updates.
 */
export const OneClickDisableModal = memo(function OneClickDisableModal({
  prompt,
  isDark,
  onClose,
}: OneClickDisableModalProps) {
  if (!prompt) {
    return null;
  }

  return (
    <PresentedOneClickDisableModal
      prompt={prompt}
      isDark={isDark}
      onClose={onClose}
    />
  );
});

const PresentedOneClickDisableModal = memo(function PresentedOneClickDisableModal({
  prompt,
  isDark,
  onClose,
}: {
  prompt: OneClickDisablePromptState;
  isDark: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();

  // Close the dialog first, then invoke any cancel callback so state updates feel instant.
  const handleCancel = useCallback(() => {
    const cancelCallback = prompt.onCancel;
    onClose();
    cancelCallback?.();
  }, [onClose, prompt.onCancel]);

  // Close the dialog first, then commit the disable action so the switch turns off cleanly.
  const handleConfirm = useCallback(() => {
    const confirmCallback = prompt.onConfirm;
    onClose();
    confirmCallback?.();
  }, [onClose, prompt.onConfirm]);

  // Intercept Android's hardware back button while the confirmation dialog is open.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleCancel();
      return true;
    });

    return () => subscription.remove();
  }, [handleCancel]);

  const palette = getOneClickDialogPalette(isDark, 'neutral');
  const stackActions = fontScale >= 1.35 || windowWidth < 300;
  const dialogMaxHeight = Math.max(180, windowHeight - insets.top - insets.bottom - 32);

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
          {
            backgroundColor: palette.backdrop,
            paddingTop: Math.max(16, insets.top + 12),
            paddingBottom: Math.max(16, insets.bottom + 12),
            paddingLeft: Math.max(28, insets.left + 20),
            paddingRight: Math.max(28, insets.right + 20),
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
              maxHeight: dialogMaxHeight,
              backgroundColor: palette.cardBg,
              borderColor: palette.cardBorder,
              shadowColor: palette.shadowColor,
              shadowOpacity: palette.shadowOpacity,
            },
          ]}
        >
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            style={styles.contentScroll}
            contentContainerStyle={styles.content}
          >
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: palette.titleColor }]}
              numberOfLines={2}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
            >
              {prompt.title}
            </Text>

            <Text
              style={[styles.message, { color: palette.messageColor }]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
            >
              {prompt.message}
            </Text>
          </ScrollView>

          <View style={[styles.actionsRow, stackActions && styles.actionsRowStacked]}>
            <FastPressable
              onPress={handleCancel}
              accessibilityRole="button"
              accessibilityLabel={prompt.cancelText}
              testID="one-click-disable-cancel"
              latencyLabel="settings.oneClick.cancel"
              style={({ pressed }) => [
                styles.button,
                !stackActions && styles.buttonInline,
                { backgroundColor: pressed ? palette.secondaryPressedBg : palette.secondaryBg },
                pressed && styles.buttonPressed,
              ]}
            >
              <Text
                style={[styles.secondaryText, { color: palette.secondaryText }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              >
                {prompt.cancelText}
              </Text>
            </FastPressable>

            <FastPressable
              onPress={handleConfirm}
              accessibilityRole="button"
              accessibilityLabel={prompt.confirmText}
              testID="one-click-disable-confirm"
              latencyLabel="settings.oneClick.confirm"
              style={({ pressed }) => [
                styles.button,
                !stackActions && styles.buttonInline,
                { backgroundColor: pressed ? palette.primaryPressedBg : palette.primaryBg },
                pressed && styles.buttonPressed,
              ]}
            >
              <Text
                style={[styles.primaryText, { color: palette.primaryText }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              >
                {prompt.confirmText}
              </Text>
            </FastPressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});

// Compact, native-clean layout styles for the centered confirmation card.
const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },

  dialog: {
    width: '100%',
    maxWidth: 316,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 18,
    overflow: 'hidden',
    elevation: 6,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 18,
  },

  contentScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },

  content: {
    gap: 8,
  },

  title: {
    fontSize: FONT_SIZE.titleSm,
    lineHeight: LINE_HEIGHT.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    ...TEXT_METRICS,
  },

  message: {
    fontSize: FONT_SIZE.base,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },

  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },

  actionsRowStacked: {
    flexDirection: 'column',
  },

  button: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  buttonInline: {
    flex: 1,
    minWidth: 0,
  },

  buttonPressed: {
    opacity: 0.9,
  },

  secondaryText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },

  primaryText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
});
