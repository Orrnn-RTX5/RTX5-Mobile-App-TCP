// =============================================================================
// FILE: src/features/chart/components/OneClickRiskDisclaimerOverlay.tsx
//
// What this file does in the UI (in simple words):
// Renders a clean, natural, theme-adaptive "One-Click Trading" confirmation
// dialog over the Chart screen when the user enables One-Click Trading.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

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
  const [acknowledged, setAcknowledged] = useState(true);

  useEffect(() => {
    if (visible) {
      setAcknowledged(true);
    }
  }, [visible]);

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
    <View style={styles.root} pointerEvents="box-none" testID="one-click-risk-disclaimer-overlay">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Close disclaimer')}
        style={[styles.backdrop, { backgroundColor: backdropColor }]}
        onPress={onCancel}
        unstable_pressDelay={0}
      />

      <View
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
              'Orders execute immediately at market price without secondary confirmation.',
            )}
          </Text>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: acknowledged }}
            accessibilityLabel={t('I accept the One-Click Trading terms')}
            style={styles.checkboxRow}
            onPress={() => setAcknowledged((prev) => !prev)}
            unstable_pressDelay={0}
          >
            <View
              style={[
                styles.checkboxBox,
                acknowledged
                  ? { backgroundColor: confirmColor, borderColor: confirmColor }
                  : {
                      borderColor: isDark ? 'rgba(255, 255, 255, 0.28)' : '#9CA3AF',
                      backgroundColor: 'transparent',
                    },
              ]}
            >
              {acknowledged ? <Ionicons name="checkmark" size={12} color="#FFFFFF" /> : null}
            </View>
            <Text style={[styles.checkboxLabel, { color: titleColor }]}>
              {t('I accept these terms')}
            </Text>
          </Pressable>
        </View>

        <View style={[styles.actionsRow, { borderTopColor: dividerColor }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Decline')}
            style={({ pressed }) => [
              styles.button,
              pressed && { backgroundColor: pressedBg },
            ]}
            onPress={onCancel}
            unstable_pressDelay={0}
          >
            <Text style={[styles.cancelText, { color: cancelColor }]}>{t('Cancel')}</Text>
          </Pressable>

          <View style={[styles.verticalDivider, { backgroundColor: dividerColor }]} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Accept')}
            accessibilityState={{ disabled: !acknowledged }}
            disabled={!acknowledged}
            style={({ pressed }) => [
              styles.button,
              !acknowledged && styles.acceptBtnDisabled,
              pressed && acknowledged && { backgroundColor: pressedBg },
            ]}
            onPress={() => {
              if (!acknowledged) return;
              onAccept();
            }}
            unstable_pressDelay={0}
          >
            <Text style={[styles.confirmText, { color: confirmColor }]}>
              {t('Accept')}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 95,
    elevation: 95,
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
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkboxLabel: {
    fontSize: 13,
    fontWeight: '500',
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
  acceptBtnDisabled: {
    opacity: 0.4,
  },
});
