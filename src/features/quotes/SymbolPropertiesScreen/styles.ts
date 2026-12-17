// =============================================================================
// FILE: src/features/quotes/SymbolPropertiesScreen/styles.ts
//
// Clean flat MT5-style styles for the dedicated Symbol Properties screen.
// Uses the application Light and Dark theme colors (`T.bg`, `T.text`, `T.textSub`)
// with zero card boxes, zero shadows, and a sticky MT5-style left-aligned header
// (`← SYMBOL` + backend description subtitle).
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LINE_HEIGHT,
  TEXT_METRICS,
} from '../../../ui/theme/typography';

export function makeSymbolPropertiesStyles(T: ThemeColors, isDark: boolean) {
  const isIos = Platform.OS === 'ios';
  const pageBg = isDark ? '#121212' : T.bg;

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: pageBg,
    },

    // --- Sticky MT5-Style Navigation Bar (← SYMBOL + Description) ---
    headerWrap: {
      backgroundColor: pageBg,
    },
    headerRow: {
      minHeight: isIos ? 50 : 56,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: isIos ? 8 : 6,
      paddingVertical: 6,
    },
    backBtn: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitleBlock: {
      flex: 1,
      minWidth: 0,
      marginLeft: 4,
      paddingRight: 16,
      justifyContent: 'center',
    },
    headerSymbol: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.1,
      ...TEXT_METRICS,
    },
    headerSubtitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 1,
      ...TEXT_METRICS,
    },

    // --- Flat Edge-to-Edge Scroll Body ---
    scrollView: {
      flex: 1,
      backgroundColor: pageBg,
    },
  });
}
