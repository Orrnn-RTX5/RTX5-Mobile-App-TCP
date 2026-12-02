// =============================================================================
// FILE: ChartOpenOrderModeScreen.tsx
//
// What this file does:
// The "Open order mode" settings page. The user opens it from Chart Preferences. It shows three
// choices in a card: Regular, Risk calculator and One-click. A check mark shows the current
// choice; tapping a row saves it in the user preferences. The Chart Preferences row shows the
// saved choice.
//
// The page can run in two ways:
// - as a normal route, where back goes to the Chart Preferences page;
// - "hosted" inside ChartConfigDestinationHost (a ready layer above the app), where back calls the
//   host's close function.
//
// Main pieces: ChartOpenOrderModeScreen (the page) and its styles.
// =============================================================================

// A button that reacts quickly to touches, used here under the usual name for a button.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartOpenOrderModeScreen
 *
 * Allows users to toggle their preferred order entry mode directly from the chart:
 * Regular, Risk Calculator, or One-Click trading.
 */

// Icons, the router, React, React Native views, safe-area insets, user preferences, translations,
// theme helpers and a safe "go back" helper.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUserPreferences } from '../../state/userPreferences';
import { useTranslation } from '../../i18n/useTranslation';
import type { ThemeColors } from '../../ui/theme/glass';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { safeRouterBack } from '../../utils/navigation';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/**
 * Props used only in hosted mode: "hosted" turns it on, "hostedActive" says whether the layer is
 * on screen, and "onHostedBack" closes the layer.
 */
export type ChartOpenOrderModeScreenProps = Readonly<{
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

/**
 * The Open order mode page.
 */
export function ChartOpenOrderModeScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: ChartOpenOrderModeScreenProps) {
  // The router and the translate function.
  const router = useRouter();
  const { t } = useTranslation();

  // A hidden hosted page follows theme changes only after the screen has been drawn, so it does
  // not slow the theme switch. A shown page follows them at once.
  const themeActive = !hosted || hostedActive;
  const T = useTheme({ active: themeActive });
  const isDark = useIsDarkTheme({ active: themeActive });

  // Space of the phone's status bar.
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the styles for the current theme.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // The saved choice and the function that saves a new one.
  const openOrderMode = useUserPreferences((s) => s.openOrderMode);
  const setOpenOrderMode = useUserPreferences((s) => s.setOpenOrderMode);

  // Saves the tapped choice. The check mark moves at once.
  const handleSelect = (mode: 'Regular' | 'Risk calculator' | 'One-click') => {
    setOpenOrderMode(mode);
  };

  // Back action: close the layer in hosted mode, else go back to Chart Preferences.
  const handleBack = () => {
    if (hosted && onHostedBack) {
      onHostedBack();
      return;
    }

    safeRouterBack(router, '/chart/settings');
  };

  // Page background colour.
  const screenBg = T.bgRoot;

  return (
    <View style={[styles.screen, { backgroundColor: screenBg }]}>
      {/* Status bar spacer */}
      <View style={{ height: insets.top, backgroundColor: screenBg }} />

      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: screenBg },
          Platform.OS === 'ios' && {
            paddingLeft: 12 + insets.left,
            paddingRight: 12 + insets.right,
          },
        ]}
      >
        {/* Back button. It reacts on the first touch with no delay and has a larger touch area. */}
        <Pressable
          onPress={handleBack}
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}
          hitSlop={16}
          style={styles.headerBtn}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </Pressable>

        {/* Centred title, then an empty box as wide as the back button to keep it centred. */}
        <Text style={[styles.headerTitle, { color: T.text }]} numberOfLines={1}>
          {t('Open order mode')}
        </Text>
        <View style={styles.headerBtn} />
      </View>

      {/* Scrolling body with the card of choices. */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          Platform.OS === 'ios' && {
            paddingLeft: insets.left,
            paddingRight: insets.right,
            paddingBottom: Math.max(40, insets.bottom + 24),
          },
        ]}
      >
        <View style={styles.card}>
          {/* "Regular" row, with a check mark when chosen. */}
          <Pressable style={styles.row} onPress={() => handleSelect('Regular')}>
            <Text style={styles.rowLabel}>{t('Regular')}</Text>
            {openOrderMode === 'Regular' && (
              <Ionicons name="checkmark" size={24} color={T.accent} />
            )}
          </Pressable>

          {/* Thin line between rows. */}
          <View style={styles.separator} />

          {/* "Risk calculator" row, with a check mark when chosen. */}
          <Pressable style={styles.row} onPress={() => handleSelect('Risk calculator')}>
            <Text style={styles.rowLabel}>{t('Risk calculator')}</Text>
            {openOrderMode === 'Risk calculator' && (
              <Ionicons name="checkmark" size={24} color={T.accent} />
            )}
          </Pressable>
          <View style={styles.separator} />

          {/* "One-click" row, with a check mark when chosen. */}
          <Pressable style={styles.row} onPress={() => handleSelect('One-click')}>
            <Text style={styles.rowLabel}>{t('One-click')}</Text>
            {openOrderMode === 'One-click' && (
              <Ionicons name="checkmark" size={24} color={T.accent} />
            )}
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

// Builds the page styles. The card is white in light mode and glass in dark mode.
function makeStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = isDark ? T.glass2 : '#FFFFFF';
  const cardBorder = isDark ? T.border : '#E2E8F0';
  const divider = isDark ? T.borderSubtle : '#E2E8F0';

  return StyleSheet.create({
    // The page fills the screen.
    screen: {
      flex: 1,
    },

    // Header bar with a thin bottom line, the button boxes and the title text.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 48,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: divider,
    },

    headerBtn: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.medium, textAlign: 'center', letterSpacing: 0.2 },

    // Scroll area and the space around its content.
    scrollView: {
      flex: 1,
    },

    scrollContent: {
      paddingBottom: 40,
      paddingTop: 16,
    },

    // Rounded card around the three rows.
    card: {
      backgroundColor: cardBg,
      borderRadius: 12,
      marginHorizontal: 16,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: cardBorder,
    },

    // One choice row: label on the left, check mark on the right.
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 14,
      paddingHorizontal: 16,
      minHeight: 52,
    },

    // Row label text.
    rowLabel: {
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      color: T.text,
    },

    // Thin line between rows, starting a bit in from the left.
    separator: {
      height: 1,
      backgroundColor: divider,
      marginLeft: 16,
    },
  });
}
