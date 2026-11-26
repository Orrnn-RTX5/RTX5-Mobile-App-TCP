// =============================================================================
// FILE: src/features/settings/HelpScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines and caches the light-mode and dark-mode StyleSheets (`makeHelpStyles`)
// for the Help & FAQ screen, styling the top summary card, search bar, "Ask a
// question" prompt card, category filter chips, expandable FAQ rows, and empty
// search state.
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Builds the complete Help & FAQ stylesheet for the requested theme colors and dark/light mode.
function buildHelpStyles(T: ThemeColors, isDark = false) {
  const palette = {
    screen: isDark ? '#121212' : '#F2F4F8',
    header: isDark ? '#121212' : '#F2F4F8',
    surface: isDark ? '#1E1E1E' : '#FFFFFF',
    surfaceRecessed: isDark ? '#151515' : '#F7F8FA',
    input: isDark ? '#141414' : '#F4F6F9',
    chip: isDark ? '#1E1E1E' : '#FFFFFF',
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
    badgeGoldBg: isDark ? 'rgba(230,165,26,0.14)' : '#FEF3C7',
    badgeGoldBorder: isDark ? 'rgba(230,165,26,0.30)' : '#FDE68A',
    badgeGoldText: isDark ? '#FBBF24' : '#B45309',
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

    headerBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.activeSoft,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },

    headerBadgeText: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.6,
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

    // --- Help Hero Summary Card & Search Bar ---
    summaryPanel: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      padding: 16,
    },

    summaryTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    summaryIcon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.activeSoft,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },

    summaryTitleWrap: {
      flex: 1,
      minWidth: 0,
    },

    summaryLabel: {
      color: palette.accent,
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
    },

    summaryTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 26,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.3,
      marginTop: 1,
    },

    summaryStatPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: palette.surfaceRecessed,
      borderWidth: 1,
      borderColor: palette.borderSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },

    summaryStatValue: {
      color: palette.text,
      fontSize: FONT_SIZE.md,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.medium,
    },

    summaryStatLabel: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.micro,
      lineHeight: 12,
      fontWeight: FONT_WEIGHT.medium,
    },

    summaryBody: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 19.5,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.border,
    },

    searchBox: {
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.input,
      marginTop: 13,
      paddingHorizontal: 12,
      flexDirection: 'row',
      alignItems: 'center',
    },

    searchInput: {
      flex: 1,
      minHeight: 42,
      color: palette.text,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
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

    // --- Ask-a-Question Status Card ---
    questionOption: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginTop: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
    },

    questionOptionIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.iconSurface,
      borderWidth: 1,
      borderColor: palette.borderSubtle,
    },

    questionOptionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },

    questionOptionTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    questionStatusBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: palette.badgeGoldBg,
      borderWidth: 1,
      borderColor: palette.badgeGoldBorder,
    },

    questionStatusBadgeText: {
      color: palette.badgeGoldText,
      fontSize: FONT_SIZE.micro,
      lineHeight: 12,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    questionOptionBody: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17.5,
      marginTop: 3,
    },

    // --- Horizontal Category Filter Chips ---
    filterRail: {
      gap: 8,
      paddingTop: 14,
      paddingBottom: 12,
      paddingRight: 8,
    },

    filterChip: {
      minHeight: 36,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.chip,
      paddingLeft: 12,
      paddingRight: 8,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 7,
    },

    filterChipActive: {
      borderColor: palette.borderStrong,
      backgroundColor: palette.activeSoft,
    },

    filterChipText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    filterChipTextActive: {
      color: palette.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    filterChipCount: {
      minWidth: 22,
      height: 20,
      borderRadius: 999,
      overflow: 'hidden',
      color: palette.textMuted,
      backgroundColor: palette.chipCountBg,
      textAlign: 'center',
      textAlignVertical: 'center',
      fontSize: FONT_SIZE.xs,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.medium,
      paddingHorizontal: 5,
    },

    filterChipCountActive: {
      color: palette.accent,
      backgroundColor: isDark ? 'rgba(96,165,250,0.22)' : '#FFFFFF',
    },

    // --- FAQ Section Header & Collapsible Accordion Rows ---
    listHeader: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: 10,
      paddingHorizontal: 2,
    },

    listHeaderCopy: {
      flex: 1,
      minWidth: 0,
      paddingRight: 12,
    },

    listEyebrow: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
    },

    listTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
      marginTop: 2,
    },

    resultPill: {
      minWidth: 34,
      height: 26,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.activeSoft,
      paddingHorizontal: 10,
    },

    resultPillText: {
      color: palette.accent,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.medium,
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
    },

    faqRowExpanded: {
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
    },

    faqQuestionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    faqIcon: {
      width: 38,
      height: 38,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.iconSurface,
      borderWidth: 1,
      borderColor: palette.borderSubtle,
    },

    faqIconExpanded: {
      backgroundColor: palette.activeSoft,
      borderColor: palette.borderStrong,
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
      borderLeftWidth: 3,
      borderLeftColor: palette.accent,
      backgroundColor: palette.surfaceRecessed,
      borderTopRightRadius: 8,
      borderBottomRightRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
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
