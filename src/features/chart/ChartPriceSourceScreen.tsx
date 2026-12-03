// =============================================================================
// FILE: ChartPriceSourceScreen.tsx
//
// What this file does:
// The "Price source" settings page. The user opens it from Chart Preferences and picks which live
// price the chart follows: the Bid price (the sell price) or the Ask price (the buy price). A
// check mark shows the current choice; tapping a row saves it in the user preferences at once.
//
// The page can run in two ways:
// - as a normal route, where back goes to the Chart Preferences page;
// - "hosted" inside ChartConfigDestinationHost (a ready layer above the app), where back calls the
//   host's close function.
//
// Main pieces: ChartPriceSourceScreen (the page) and its styles.
// =============================================================================

// A button that reacts quickly to touches, used here under the usual name for a button.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartPriceSourceScreen
 * 
 * Preferences screen to define whether the primary chart line renders the Bid
 * or the Ask price stream from the WebSocket.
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
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { safeRouterBack } from '../../utils/navigation';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/**
 * Props used only in hosted mode: "hostedActive" says whether the layer is on screen, and
 * "onHostedBack" closes the layer.
 */
export type ChartPriceSourceScreenProps = Readonly<{
  /** When true, this screen is shown from ChartConfigDestinationHost. */
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

/**
 * The Price source page.
 */
export function ChartPriceSourceScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: ChartPriceSourceScreenProps) {
  // The router and the translate function.
  const router = useRouter();
  const { t } = useTranslation();

  // When hosted but not the active layer, freeze theme updates.
  const themeActive = !hosted || hostedActive;

  // Theme colours and dark mode flag. A hidden hosted page follows theme changes only after the
  // screen has been drawn, so it does not slow the theme switch.
  const T = useTheme({ active: themeActive });
  const isDark = useIsDarkTheme({ active: themeActive });

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the styles for the current theme.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // Space of the phone's status bar, the saved price source, and the function that saves it.
  const insets = useSafeAreaInsets();
  const priceSource = useUserPreferences((s) => s.priceSource);
  const setPriceSource = useUserPreferences((s) => s.setPriceSource);

  // Saves the tapped choice. The check mark moves at once.
  const handleSelect = (source: 'bid' | 'ask') => {
    setPriceSource(source);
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
  const screenBg = T.bg;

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
          {t('Price source')}
        </Text>
        <View style={styles.headerBtn} />
      </View>

      {/* Scrolling body with the card of two choices. */}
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
          {/* "Bid price" row, with a check mark when chosen. */}
          <Pressable style={styles.row} onPress={() => handleSelect('bid')}>
            <Text style={styles.rowLabel}>{t('Bid price')}</Text>
            {priceSource === 'bid' && (
              <Ionicons name="checkmark" size={24} color={T.trading.buy.primary} />
            )}
          </Pressable>

          {/* Thin line between the rows. */}
          <View style={styles.separator} />

          {/* "Ask price" row, with a check mark when chosen. */}
          <Pressable style={styles.row} onPress={() => handleSelect('ask')}>
            <Text style={styles.rowLabel}>{t('Ask price')}</Text>
            {priceSource === 'ask' && (
              <Ionicons name="checkmark" size={24} color={T.trading.buy.primary} />
            )}
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

// Builds the page styles for the current theme.
function makeStyles(T: any, isDark: boolean) {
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
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : '#E2E8F0',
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

    // Rounded card around the two rows (dark grey in dark mode, white in light mode).
    card: {
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderRadius: 12,
      marginHorizontal: 16,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.06)' : '#E2E8F0',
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
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#E2E8F0',
      marginLeft: 16,
    },
  });
}
