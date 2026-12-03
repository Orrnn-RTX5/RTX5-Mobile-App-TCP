// =============================================================================
// FILE: src/features/quotes/SymbolPropertiesScreen/styles.ts
//
// Monochrome institutional styles for the dedicated Symbol Properties screen.
// Harmonized pixel-for-pixel with MarketStatisticsScreen and SymbolDetailsScreen:
// #121212 / #1E1E1E dark (#F2F4F8 / #FFFFFF light), 16px card radius, 1px
// crisp border, Apple HIG borderless glass top bar on iOS, clean Material bar
// on Android, and editorial typographic masthead directly on the canvas.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TEXT_METRICS,
} from '../../../ui/theme/typography';

export function makeSymbolPropertiesStyles(T: ThemeColors, isDark: boolean) {
  const isIos = Platform.OS === 'ios';
  const pageBg = isDark ? '#121212' : T.bg;
  const panelBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0';
  const hairline = isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7';

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: pageBg,
    },

    // --- Navigation Bar (Apple HIG borderless on iOS; clean bordered bar on Android) ---
    headerWrap: {
      backgroundColor: pageBg,
      borderBottomWidth: isIos ? 0 : StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    },
    headerRow: {
      height: isIos ? 44 : 52,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: isIos ? 14 : 10,
    },
    headerSideSlot: {
      width: 44,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    headerRightSlot: {
      width: 44,
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
    iosGlassOrb: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    androidHeaderBtn: {
      width: 42,
      height: 42,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 21,
    },
    androidBackBtn: {
      width: 42,
      height: 42,
      alignItems: 'flex-start',
      justifyContent: 'center',
      padding: 4,
    },
    headerTitle: {
      flex: 1,
      textAlign: 'center',
      color: T.text,
      fontSize: isIos ? FONT_SIZE.titleSm : FONT_SIZE.xl,
      lineHeight: isIos ? LINE_HEIGHT.titleSm : LINE_HEIGHT.xl,
      fontWeight: isIos ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
      letterSpacing: isIos ? LETTER_SPACING.title : 0,
      ...TEXT_METRICS,
    },

    // --- Scroll Body ---
    scrollView: {
      flex: 1,
      backgroundColor: pageBg,
    },

    // --- Editorial Instrument Masthead (directly on canvas, zero nested boxes) ---
    masthead: {
      paddingHorizontal: 16,
      paddingTop: isIos ? 4 : 8,
      paddingBottom: 14,
    },
    symbolText: {
      flexShrink: 1,
      color: T.text,
      fontSize: FONT_SIZE.hero,
      lineHeight: 29,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: -0.6,
      ...TEXT_METRICS,
    },
    instrumentName: {
      marginTop: 3,
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: LETTER_SPACING.subtle,
      ...TEXT_METRICS,
    },
    metaFooterRow: {
      marginTop: 5,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    descriptorText: {
      flex: 1,
      minWidth: 0,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    officialLinkPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: panelBg,
      borderWidth: 1,
      borderColor: cardBorder,
      flexShrink: 0,
    },
    officialLinkText: {
      color: isDark ? '#60A5FA' : T.trading.buy.primary,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },

    // --- Specification Surface Container ---
    specWrap: {
      marginHorizontal: 14,
    },

    // --- Institutional Footnote ---
    footnoteWrap: {
      marginHorizontal: 18,
      marginTop: 18,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: hairline,
    },
    footnoteText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'center',
      ...TEXT_METRICS,
    },
  });
}
