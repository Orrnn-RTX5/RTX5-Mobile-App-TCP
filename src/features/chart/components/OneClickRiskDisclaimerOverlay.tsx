// =============================================================================
// FILE: src/features/chart/components/OneClickRiskDisclaimerOverlay.tsx
//
// What this file does in the UI (in simple words):
// Renders a concise, theme-adaptive "One-Click Trading" risk disclaimer popup
// with "Reject" and "Accept" actions when the user takes their first One-Click
// trade or enables One-Click Trading on the Chart / Trade screens.
// =============================================================================

import React, { memo, useEffect } from 'react';
import { BackHandler, Modal, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';

export type OneClickDisclaimerConfirmCallback = () => void;

type OneClickDisclaimerListener = (visible: boolean) => void;

let disclaimerVisible = false;
let pendingConfirmCallback: OneClickDisclaimerConfirmCallback | null = null;
const disclaimerListeners = new Set<OneClickDisclaimerListener>();

function emitDisclaimerVisibility(nextVisible: boolean): void {
  disclaimerVisible = nextVisible;
  disclaimerListeners.forEach((listener) => listener(nextVisible));
}

export function requestOneClickRiskDisclaimer(
  onConfirm?: OneClickDisclaimerConfirmCallback,
): void {
  pendingConfirmCallback = onConfirm ?? null;
  emitDisclaimerVisibility(true);
}

export function dismissOneClickRiskDisclaimer(): void {
  pendingConfirmCallback = null;
  emitDisclaimerVisibility(false);
}

export function consumeOneClickRiskDisclaimerConfirm(): OneClickDisclaimerConfirmCallback | null {
  const callback = pendingConfirmCallback;
  pendingConfirmCallback = null;
  emitDisclaimerVisibility(false);

  return callback;
}

export function getOneClickRiskDisclaimerVisible(): boolean {
  return disclaimerVisible;
}

export function subscribeOneClickRiskDisclaimer(
  listener: OneClickDisclaimerListener,
): () => void {
  disclaimerListeners.add(listener);

  return () => {
    disclaimerListeners.delete(listener);
  };
}

export type OneClickRiskDisclaimerOverlayProps = Readonly<{
  visible: boolean;
  isDark: boolean;
  onCancel: () => void;
  onAccept: () => void;
}>;

export const OneClickRiskDisclaimerOverlay = memo(function OneClickRiskDisclaimerOverlay({
  visible,
  isDark,
  onCancel,
  onAccept,
}: OneClickRiskDisclaimerOverlayProps) {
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
