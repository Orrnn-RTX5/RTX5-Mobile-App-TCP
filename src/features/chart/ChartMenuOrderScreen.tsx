// =============================================================================
// FILE: ChartMenuOrderScreen.tsx
//
// What this file does:
// The "Order of menu items" page of the chart settings (route file app/chart/menu-order.tsx).
// Right now it only shows a header with a back button and the title; the area below is empty.
//
// Main pieces: ChartMenuOrderScreen (the page) and its styles.
// =============================================================================

// A button that reacts quickly to touches, used here under the usual name for a button.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

// Icons, the router, React, React Native views, safe-area insets, the page frame, a safe "go back"
// helper, theme and translations.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { safeRouterBack } from '../../utils/navigation';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTheme } from '../../ui/theme/useTheme';
import { useTranslation } from '../../i18n/useTranslation';
import { ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/**
 * The "Order of menu items" page. It has a header and an empty body.
 */
export function ChartMenuOrderScreen() {
  // Translate function, theme colours, dark mode flag and the space of the phone's status bar.
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the styles for the current theme.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  return (
    <Screen style={styles.screen}>
      {/* Header bar below the status bar. */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerRow}>
          {/* Back button: goes back, or to the chart tab if there is nothing to go back to. It
              reacts on the first touch and has a larger touch area than the icon. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/(tabs)/chart')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={isDark ? '#F8FAFC' : '#0F172A'} />
          </Pressable>

          {/* Centred title. It ignores touches so it never blocks the back button. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit>
              {t('Order of menu items')}
            </Text>
          </View>

          {/* Empty box as wide as the back button, to keep the title centred. */}
          <View style={styles.headerBackBtn} />
        </View>
      </View>

      {/* Empty body that fills the rest of the page. */}
      <View style={styles.content} />
    </Screen>
  );
}

// Builds the page styles for the current theme.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // The page background.
    screen: {
      backgroundColor: T.bg,
      paddingHorizontal: 0,
    },

    // Header bar with a thin bottom line, and the row inside it.
    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: T.bg,
    },

    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    // Square box for the back button (and the empty box on the right).
    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Title area in the middle, and the title text.
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    },

    headerTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
    },

    // The empty body fills the remaining space.
    content: {
      flex: 1,
    },
  });
}
