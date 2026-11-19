// =============================================================================
// FILE: styles.ts
//
// Styles for the indicator settings screen (the screen file and its body). They depend on the
// theme, so they are built by a function instead of being fixed. Groups in order: screen and top
// bar, list content, the "Add level" row, and the number box pop-up (background, card, title,
// field and buttons).
// =============================================================================

// StyleSheet builds the style objects; the theme type gives the color names.
import { StyleSheet } from 'react-native';
import type { useTheme } from '../../../ui/theme/useTheme';

/**
 * Builds the styles for the given background color, dark mode and theme colors.
 */
export function makeIndicatorConfigStyles(
  bgColor: string,
  isDark: boolean,
  T: ReturnType<typeof useTheme>,
) {
  return StyleSheet.create({
    // The whole screen.
    screen: { flex: 1, backgroundColor: bgColor },

    // Top bar: a row with a thin line under it.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: bgColor,
    },

    // Back arrow area, the centered title area and the title text.
    headerBackBtn: { width: 40, height: 32, alignItems: 'center', justifyContent: 'center' },
    headerTitleWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
    headerTitle: { color: T.text, fontSize: 16, fontWeight: '500', letterSpacing: 0.2 },

    // "Done" button and its bold text in the theme's buy color.
    headerDoneBtn: { minWidth: 56, height: 32, alignItems: 'flex-end', justifyContent: 'center' },
    headerDoneText: { color: T.trading.buy.primary, fontSize: 16, fontWeight: '700' },

    // Space at the bottom of the scrolling list, and an empty wrapper for switch rows.
    content: { paddingBottom: 40 },
    rowWrap: {},

    // The "Add level" row and its text.
    addRow: {
      minHeight: 52, paddingHorizontal: 14,
      flexDirection: 'row', alignItems: 'center', gap: 8,
    },

    addRowText: { fontSize: 15, fontWeight: '600' },

    // Dark see-through background of the number box, centering the card.
    modalBackdrop: {
      flex: 1, backgroundColor: 'rgba(0,0,0,0.5)',
      alignItems: 'center', justifyContent: 'center', padding: 20,
    },

    // The number box card: rounded, at most 360 points wide.
    modalCard: {
      width: '100%', maxWidth: 360,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 14, padding: 20,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#EEF2F7',
    },

    // Title of the number box.
    modalTitle: { color: T.text, fontSize: 15, fontWeight: '700', marginBottom: 14 },

    // The number field: rounded border and light background.
    modalInput: {
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.12)' : '#E3E8F0',
      borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
      fontSize: 16, color: T.text,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
    },

    // The button row, aligned to the right.
    modalActions: {
      flexDirection: 'row', justifyContent: 'flex-end',
      gap: 8, marginTop: 16,
    },

    // Cancel / OK buttons; OK is filled with the theme's buy color and has white text.
    modalBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
    modalBtnPrimary: { backgroundColor: T.trading.buy.primary },
    modalBtnText: { color: T.text, fontSize: 14, fontWeight: '600' },
    modalBtnTextPrimary: { color: '#FFFFFF' },
  });
}

/**
 * The type of the built styles, so the body file can accept them.
 */
export type IndicatorConfigStyles = ReturnType<typeof makeIndicatorConfigStyles>;
