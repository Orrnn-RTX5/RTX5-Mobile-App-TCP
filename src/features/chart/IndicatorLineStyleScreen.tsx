// =============================================================================
// FILE: IndicatorLineStyleScreen.tsx
//
// The "Line" style screen: edits how one line of an indicator looks, like in MT5 (MetaTrader 5).
// An indicator is a calculated line on the chart (for example a moving average). Some indicators
// draw more than one line (for example MACD has a main line and a signal line); each has its own
// color, style and width. The user reaches this screen by tapping a line on the indicator settings
// screen. What the user sees, top to bottom:
// - a top bar with a back arrow and the line's name
// - "Preview" card: a sample of the line with the chosen color, style and width
// - "Color" card: a grid of color squares
// - "Style" card: solid / dashed / dotted choices
// - "Width" card: 1 to 5 point choices
// Every tap saves straight into the shared indicator edit store (indicatorEditState.ts), so the
// settings screen sees the change when the user goes back. The cards and rows come from
// IndicatorConfigPrimitives. Styles are at the bottom of the file.
// =============================================================================

// A faster button than React Native's Pressable, used here under the same name.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: IndicatorLineStyleScreen
 *
 * MT5-style line editor — pick color from palette, line style, and width.
 */

// Icons, navigation, React, React Native parts, safe area insets (space for the notch and system
// bars), theme, translation, the shared edit store and the line style list.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';
import {
  Card,
  LinePreview,
  MT5_COLOR_PALETTE,
  Row,
  SectionHeader,
  Separator,
} from './components/IndicatorConfigPrimitives';
import { useIndicatorEditState } from './indicatorEditState';
import { LINE_STYLE_OPTIONS, LineStyle } from './indicatorRegistry';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT } from '../../ui/theme/typography';
import type { ThemeColors } from '../../ui/theme/glass';
import {
  INDICATORS_AVAILABLE,
  INDICATORS_LOCKED_MESSAGE,
  INDICATORS_LOCKED_TITLE,
} from '../../config/indicatorAvailability';

// The line widths the user can pick, in points.
const WIDTHS = [1, 2, 3, 4, 5];

/**
 * Screen to change the color, style and width of one indicator line. The line's key comes from the
 * screen's route (address) parameters.
 */
export function IndicatorLineStyleScreen() {
  // Read the line key from the route, plus translation, theme colors, dark mode and safe area
  // insets.
  const { lineKey } = useLocalSearchParams<{ lineKey: string }>();
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // Read this line from the edit store, and the action that changes it.
  const line = useIndicatorEditState((s) =>
    s.styleLines.find((l) => l.key === lineKey),
  );

  const updateLine = useIndicatorEditState((s) => s.updateLine);

  // useMemo remembers the styles and only rebuilds them when the theme colors change.
  const bgColor = T.bg;
  const styles = useMemo(() => makeStyles(bgColor, isDark, T), [bgColor, isDark, T]);

  // The line was not found (for example the key is missing): show only the top bar with a back
  // button.
  if (!line || !lineKey) {
    return (
      <Screen style={styles.screen}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          {/* Back arrow to the indicator settings screen. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/chart/indicator-config')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Title in the middle, and an empty box on the right so the title stays centered. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle}>{t('Line')}</Text>
          </View>
          <View style={styles.headerBackBtn} />
        </View>
      </Screen>
    );
  }

  // Defensively block line-style edits while indicators are locked.
  const handleUpdateLine = (patch: Partial<Pick<typeof line, 'color' | 'style' | 'width'>>) => {
    if (!INDICATORS_AVAILABLE) return;
    updateLine(lineKey, patch);
  };

  return (
    <Screen style={styles.screen}>
      {/* Top bar. The top padding leaves room for the phone's status bar. */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        {/* Back arrow: returns to the indicator settings screen. It reacts on finger down for
            speed. */}
        <Pressable
          onPress={() => safeRouterBack(router, '/chart/indicator-config')}
          activateOnPressIn
          hitSlop={16}
          style={styles.headerBackBtn}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>

        {/* The line's name in the middle (one text line only), and an empty box on the right to
            keep it centered. */}
        <View style={styles.headerTitleWrap} pointerEvents="none">
          <Text style={styles.headerTitle} numberOfLines={1}>{t(line.name)}</Text>
        </View>
        <View style={styles.headerBackBtn} />
      </View>

      {!INDICATORS_AVAILABLE ? (
        <View style={styles.lockedBanner}>
          <Ionicons name="lock-closed-outline" size={16} color={T.accent} style={styles.lockedBannerIcon} />
          <View style={styles.lockedBannerBody}>
            <Text style={styles.lockedBannerTitle}>{t(INDICATORS_LOCKED_TITLE)}</Text>
            <Text style={styles.lockedBannerMessage}>{t(INDICATORS_LOCKED_MESSAGE)}</Text>
          </View>
        </View>
      ) : null}

      {/* The scrolling list of cards. */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'} contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        {/* "Preview" card: a sample of the line as it will look. */}
        <SectionHeader title={t('Preview')} isDark={isDark} />
        <Card isDark={isDark}>
          <View style={styles.previewRow}>
            <LinePreview
              color={line.color}
              style={line.style}
              width={line.width}
              previewWidth={180}
            />
          </View>
        </Card>

        {/* "Color" card: one square per color in the MT5 palette. Tapping a square sets the color. */}
        <SectionHeader title={t('Color')} isDark={isDark} />
        <Card isDark={isDark}>
          <View style={styles.colorGrid}>
            {MT5_COLOR_PALETTE.map((c) => {
              // Is this the line's current color? (Compared without upper/lower case.)
              const selected = c.toLowerCase() === line.color.toLowerCase();

              return (
                <Pressable
                  key={c}
                  disabled={!INDICATORS_AVAILABLE}
                  onPress={() => handleUpdateLine({ color: c })}
                  style={[
                    styles.colorCell,
                    { backgroundColor: c },
                    selected && styles.colorCellSelected,
                    !INDICATORS_AVAILABLE && styles.lockedControl,
                  ]}
                >
                  {/* The chosen color shows a check mark, black on light colors and white on dark
                      colors. */}
                  {selected && (
                    <Ionicons
                      name="checkmark"
                      size={16}
                      color={isLight(c) ? '#000' : '#FFF'}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
        </Card>

        {/* "Style" card: one row per line style. */}
        <SectionHeader title={t('Style')} isDark={isDark} />
        <Card isDark={isDark}>
          {LINE_STYLE_OPTIONS.map((opt, idx) => (
            <View key={opt.value}>
              {/* One style row: its name on the left; on the right a sample line in that style and,
                  for the chosen style, a green check mark. */}
              <Row
                label={t(opt.label)}
                rightNode={
                  <>
                    <LinePreview color={line.color} style={opt.value as LineStyle} width={line.width} />
                    {line.style === opt.value && (
                      <Ionicons name="checkmark" size={18} color={T.trading.buy.primary} />
                    )}
                  </>
                }

                // Tapping the row sets this style. No arrow on the right, because the row does not
                // open a screen.
                onPress={() => handleUpdateLine({ style: opt.value as LineStyle })}
                T={T}
                isDark={isDark}
                showChevron={false}
              />

              {/* A thin line between rows, but not after the last row. */}
              {idx < LINE_STYLE_OPTIONS.length - 1 && <Separator isDark={isDark} />}
            </View>
          ))}
        </Card>

        {/* "Width" card: one row per width. */}
        <SectionHeader title={t('Width')} isDark={isDark} />
        <Card isDark={isDark}>
          {WIDTHS.map((w, idx) => (
            <View key={w}>
              {/* One width row: for example "2 pt", a sample line at that width, and a check mark
                  if chosen. */}
              <Row
                label={`${w} pt`}
                rightNode={
                  <>
                    <LinePreview color={line.color} style={line.style} width={w} />
                    {line.width === w && (
                      <Ionicons name="checkmark" size={18} color={T.trading.buy.primary} />
                    )}
                  </>
                }

                // Tapping the row sets this width.
                onPress={() => handleUpdateLine({ width: w })}
                T={T}
                isDark={isDark}
                showChevron={false}
              />

              {/* A thin line between rows, but not after the last row. */}
              {idx < WIDTHS.length - 1 && <Separator isDark={isDark} />}
            </View>
          ))}
        </Card>
      </ScrollView>
    </Screen>
  );
}

// Tells if a color like "#RRGGBB" is light, using the usual brightness formula (green counts most,
// blue least). Used to pick a readable check mark color.
function isLight(hex: string): boolean {
  const h = hex.replace('#', '');

  // Not a 6-digit color: treat it as dark.
  if (h.length !== 6) return false;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);

  return (r * 0.299 + g * 0.587 + b * 0.114) > 186;
}

// All styles for this screen. They depend on the background color, dark mode and theme tokens.
function makeStyles(bgColor: string, isDark: boolean, T: ThemeColors) {
  const textColor = T.text;
  return StyleSheet.create({
    // The whole screen background.
    screen: {
      flex: 1,
      backgroundColor: bgColor,
    },

    // The top bar: a row with a thin line under it.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: bgColor,
    },

    // The fixed-size box for the back button (and the empty box on the right).
    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The centered title area and the title text.
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      color: textColor,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
    },

    lockedControl: {
      opacity: 0.45,
    },

    lockedBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      marginHorizontal: 14,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderColor: isDark ? T.border : '#E3E8F0',
    },

    lockedBannerIcon: {
      marginTop: 2,
    },

    lockedBannerBody: {
      flex: 1,
      gap: 2,
    },

    lockedBannerTitle: {
      color: textColor,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      lineHeight: LINE_HEIGHT.sm,
    },

    lockedBannerMessage: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: LINE_HEIGHT.xs,
    },

    // The line sample in the "Preview" card.
    previewRow: {
      alignItems: 'center',
      paddingVertical: 18,
    },

    // The color grid: squares wrap onto new rows.
    colorGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      padding: 12,
    },

    // One color square with a light border.
    colorCell: {
      width: 40,
      height: 40,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The chosen square gets a thicker blue border.
    colorCellSelected: {
      borderWidth: 2,
      borderColor: '#3B82F6',
    },
  });
}
