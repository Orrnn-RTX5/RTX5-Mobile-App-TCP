// =============================================================================
// FILE: src/ui/components/Calendar/ConflictResolutionModal.tsx
//
// Conditionally mounted HTTP `409 Conflict` resolution dialog for optimistic
// locking (`If-Match: <version>` mismatch). Lets the user either reload the
// latest server version or force-apply their edits against the latest version.
// =============================================================================

import React, { memo, useMemo } from 'react';
import { Modal, Platform, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OVERLAY_MODAL_PROPS } from '../../overlayModalProps';
import { FastPressable } from '../FastPressable';
import { useTheme, type ThemeColors } from '../../theme/useTheme';
import { useIsDarkTheme } from '../../../state/themeMode';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TEXT_METRICS,
} from '../../theme/typography';
import type { CalendarEventEntity } from '../../../types/calendar';
import { CALENDAR_MIN_TOUCH_TARGET } from './styles';

export interface ConflictResolutionModalProps {
  readonly visible: boolean;
  readonly message?: string | null;
  readonly conflictVersion?: number;
  readonly serverEvent?: CalendarEventEntity;
  readonly onReloadServer: () => void;
  readonly onOverwriteWithLocal: () => void;
  readonly onDismiss: () => void;
  readonly testID?: string;
}

function makeConflictStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = isDark ? T.bgSecondary : '#FFFFFF';
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.58)',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
    },
    card: {
      width: '100%',
      maxWidth: 400,
      borderRadius: 16,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: T.borderHi,
      padding: 20,
      gap: 12,
    },
    iconHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    title: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
    body: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    serverBox: {
      padding: 12,
      borderRadius: 10,
      backgroundColor: T.glass1,
      borderWidth: 1,
      borderColor: T.border,
      gap: 4,
    },
    serverLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    serverTitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    actions: {
      gap: 8,
      marginTop: 4,
    },
    primaryBtn: {
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: T.accent,
    },
    primaryBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
    secondaryBtn: {
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: T.glass1,
    },
    secondaryBtnText: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
  });
}

export const ConflictResolutionModal = memo(function ConflictResolutionModal({
  visible,
  message,
  conflictVersion,
  serverEvent,
  onReloadServer,
  onOverwriteWithLocal,
  onDismiss,
  testID = 'calendar-conflict-modal',
}: ConflictResolutionModalProps) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeConflictStyles(T, isDark), [T, isDark]);

  if (!visible) {
    return null;
  }

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={visible}
      transparent
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={onDismiss}
    >
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: Math.max(insets.top, 16),
            paddingBottom: Math.max(insets.bottom, 16),
            paddingLeft: Math.max(insets.left, 20),
            paddingRight: Math.max(insets.right, 20),
          },
        ]}
        testID={testID}
      >
        <View style={styles.card}>
          <View style={styles.iconHeader}>
            <Ionicons name="warning-outline" size={22} color="#F59E0B" />
            <Text
              accessibilityRole="header"
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
              style={styles.title}
            >
              Update Conflict (409)
            </Text>
          </View>

          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
            style={styles.body}
          >
            {message ??
              'This event was updated on another device while you were editing it. Choose how to resolve the conflict.'}
          </Text>

          {serverEvent ? (
            <View style={styles.serverBox}>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={styles.serverLabel}
              >
                Latest Server Version {conflictVersion ? `(v${conflictVersion})` : `(v${serverEvent.version})`}
              </Text>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
                style={styles.serverTitle}
              >
                {serverEvent.title}
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <FastPressable
              accessibilityRole="button"
              accessibilityLabel="Reload latest server version"
              onPress={onReloadServer}
              style={styles.primaryBtn}
              testID={`${testID}-reload`}
            >
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                style={styles.primaryBtnText}
              >
                Reload Server Version
              </Text>
            </FastPressable>

            <FastPressable
              accessibilityRole="button"
              accessibilityLabel="Overwrite with my changes"
              onPress={onOverwriteWithLocal}
              style={styles.secondaryBtn}
              testID={`${testID}-overwrite`}
            >
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                style={styles.secondaryBtnText}
              >
                Overwrite With My Changes
              </Text>
            </FastPressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});
