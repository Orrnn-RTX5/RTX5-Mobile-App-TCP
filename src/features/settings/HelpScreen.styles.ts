// =============================================================================
// FILE: src/features/settings/HelpScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines and caches the light-mode and dark-mode StyleSheets (`makeHelpStyles`)
// for the Help & FAQ screen, styling the standalone search bar,
// compact top-right category dropdown menu, expandable FAQ rows, and empty
// search state.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

const CARD_CURVE = Platform?.OS === 'ios' ? ({ borderCurve: 'continuous' } as const) : {};

// Builds the complete Help & FAQ stylesheet for the requested theme colors and dark/light mode.
function buildHelpStyles(_T: ThemeColors, isDark = false) {
  const palette = {
    screen: isDark ? '#121212' : '#F2F4F8',
    header: isDark ? '#121212' : '#F2F4F8',
    surface: isDark ? '#1E1E1E' : '#FFFFFF',
    chipCountBg: isDark ? 'rgba(255,255,255,0.07)' : '#F1F5F9',
    iconSurface: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
    activeSoft: isDark ? 'rgba(52,125,255,0.16)' : '#EEF8FF',
    border: isDark ? 'rgba(255,255,255,0.10)' : '#E4E4E7',
    borderSubtle: isDark ? 'rgba(255,255,255,0.07)' : '#ECECEE',
    borderStrong: isDark ? 'rgba(96,165,250,0.38)' : '#93C5FD',
    text: isDark ? '#F8FAFC' : '#050505',
    textSubtle: isDark ? 'rgba(235,235,245,0.72)' : '#475467',
    textMuted: isDark ? 'rgba(235,235,245,0.54)' : '#667085',
    accent: isDark ? '#60A5FA' : '#0A6EEB',
    category: isDark ? '#60A5FA' : '#0A6EEB',
  };

  return StyleSheet.create({
    // --- Screen Shell & Top Navigation Header ---
    screen: {
      flex: 1,
      backgroundColor: palette.screen,
    },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingBottom: 12,
      backgroundColor: palette.header,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.border,
    },

    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      minWidth: 0,
    },

    menuButton: {
      width: 36,
      height: 40,
      alignItems: 'flex-start',
      justifyContent: 'center',
      marginRight: 10,
    },

    headerTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 26,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
    },

    headerFilterButton: {
      position: 'relative',
      minWidth: 36,
      minHeight: 36,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      ...CARD_CURVE,
    },

    headerFilterButtonActive: {
      backgroundColor: palette.activeSoft,
      borderColor: palette.borderStrong,
    },

    headerFilterActiveDot: {
      position: 'absolute',
      top: 6,
      right: 6,
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: palette.accent,
    },

    dropdownOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 40,
      elevation: 40,
    },

    dropdownMenu: {
      position: 'absolute',
      width: 136,
      padding: 4,
      gap: 2,
      borderRadius: 11,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: isDark ? 0.36 : 0.12,
      shadowRadius: 14,
      elevation: 8,
      ...CARD_CURVE,
    },

    dropdownItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 36,
      paddingHorizontal: 8,
      paddingVertical: 6,
      borderRadius: 8,
    },

    dropdownItemActive: {
      backgroundColor: palette.activeSoft,
    },

    dropdownItemPressed: {
      opacity: 0.78,
    },

    dropdownItemText: {
      flex: 1,
      minWidth: 0,
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.medium,
    },

    dropdownItemTextActive: {
      color: palette.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    dropdownItemCountBadge: {
      minWidth: 20,
      minHeight: 18,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.chipCountBg,
    },

    dropdownItemCountBadgeActive: {
      backgroundColor: isDark ? 'rgba(96,165,250,0.22)' : '#FFFFFF',
    },

    dropdownItemCountText: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
    },

    dropdownItemCountTextActive: {
      color: palette.accent,
    },

    scroll: {
      flex: 1,
      backgroundColor: palette.screen,
    },

    content: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 36,
    },

    // --- Standalone Search Bar ---
    searchBox: {
      minHeight: 46,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      paddingHorizontal: 13,
      flexDirection: 'row',
      alignItems: 'center',
      ...CARD_CURVE,
    },

    searchBoxFocused: {
      borderColor: palette.borderStrong,
    },

    searchInput: {
      flex: 1,
      minHeight: 44,
      color: palette.text,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      paddingHorizontal: 10,
      paddingVertical: 0,
    },

    searchClear: {
      width: 28,
      height: 36,
      alignItems: 'flex-end',
      justifyContent: 'center',
    },

    // --- FAQ Section Header & Collapsible Accordion Rows ---
    listHeader: {
      marginTop: 16,
      marginBottom: 10,
      minHeight: 24,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
      gap: 10,
    },

    listSectionLabel: {
      flex: 1,
      minWidth: 0,
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
    },

    resultPill: {
      minWidth: 26,
      minHeight: 22,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },

    resultPillText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    faqList: {
      gap: 10,
    },

    faqRow: {
      borderRadius: 15,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      padding: 14,
      ...CARD_CURVE,
    },

    faqQuestionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    faqIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.iconSurface,
      borderWidth: 1,
      borderColor: palette.borderSubtle,
      ...CARD_CURVE,
    },

    faqQuestionContent: {
      flex: 1,
      minWidth: 0,
    },

    faqCategory: {
      color: palette.category,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
      marginBottom: 2,
    },

    faqQuestion: {
      color: palette.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.1,
    },

    faqChevronWrap: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.iconSurface,
    },

    faqChevronWrapExpanded: {
      backgroundColor: palette.activeSoft,
    },

    answerPanel: {
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.borderSubtle,
    },

    answerText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    // --- Empty Search Results Panel ---
    emptyPanel: {
      borderRadius: 15,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      paddingVertical: 28,
      paddingHorizontal: 18,
      alignItems: 'center',
    },

    emptyIcon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.activeSoft,
      marginBottom: 12,
    },

    emptyTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    emptyBody: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      marginTop: 5,
      textAlign: 'center',
    },
  });
}

// Cached standard dark and light stylesheets so switching themes avoids re-allocating styles.
const DARK_HELP_STYLES = buildHelpStyles(GDark, true);
const LIGHT_HELP_STYLES = buildHelpStyles(GLight, false);

// Returns a pre-cached Help stylesheet for the standard palettes, or builds one on demand for custom themes.
export const makeHelpStyles = (T: ThemeColors, isDark = false) => {
  if (isDark && T === GDark) return DARK_HELP_STYLES;
  if (!isDark && T === GLight) return LIGHT_HELP_STYLES;
  return buildHelpStyles(T, isDark);
};

export type HelpStyles = ReturnType<typeof makeHelpStyles>;
