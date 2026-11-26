// =============================================================================
// FILE: src/features/settings/QRCodeSheet.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays a bottom sheet with a scannable QR code so a trader can quickly
// connect their active account on another phone or tablet, along with a clear
// security reminder that the QR code includes the account password.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Settings Feature UI: QRCodeSheet
 * 
 * Displays a scannable QR Code containing the encrypted login credentials
 * allowing users to instantaneously connect the active account from a secondary
 * device without manual entry.
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { ThemeColors } from '../../ui/theme/glass';
import QRCode from 'react-native-qrcode-svg';

interface Props {
  data: string;
  onClose: () => void;
}

/**
 * Displays a QR code for easy sharing of account details, app download links, or payment addresses.
 */
export function QRCodeSheet({ data, onClose }: Props) {
  const T = useTheme();
  const styles = useMemo(() => makeStyles(T), [T]);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const qrSize = Math.max(1, Math.min(220, width - insets.left - insets.right - spacing.xl * 2 - 32));

  return (
    <ScrollView
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
      style={[styles.container, { maxHeight: Math.max(0, height - insets.top - 12) }]}
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}
    >
      <Text style={styles.title}>Connect from another device</Text>

      <View style={styles.qrContainer}>
        <View style={styles.qrWrapper}>
          <QRCode
            value={data || ' '}
            size={qrSize}
            backgroundColor="white"
            color="black"
          />
        </View>
      </View>

      <Text style={styles.descText}>
        Scan this QR code to connect to the account from another device.
      </Text>

      <Text style={styles.descText}>
        Please treat the code carefully as it contains your account password.
      </Text>
    </ScrollView>
  );
}

const makeStyles = (T: ThemeColors) => StyleSheet.create({
  container: {
    backgroundColor: '#1E2530', // From screenshot, dark blue/grey
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    flexShrink: 1,
  },

  content: {
    padding: spacing.xl,
    paddingTop: 24,
    alignItems: 'center',
  },

  title: {
    textAlign: 'center',
    color: '#fff',
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.medium,
    marginBottom: 32,
  },

  qrContainer: {
    marginBottom: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },

  qrWrapper: {
    padding: 16,
    backgroundColor: '#fff',
    borderRadius: 8,
  },

  descText: {
    color: '#A0AEC0', // Soft grey text
    fontSize: FONT_SIZE.base,
    textAlign: 'center',
    marginBottom: 24,
    paddingHorizontal: 16,
    lineHeight: 20,
  },
});
