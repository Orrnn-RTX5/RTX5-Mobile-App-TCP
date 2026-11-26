// =============================================================================
// FILE: src/features/settings/UserGuideScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds and caches the light-mode and dark-mode StyleSheets
// (`makeUserGuideStyles`) for the User Guide screen, covering the hero banner,
// summary metric cards, category filter chips, guide chapter cards, bulleted
// step lists, and footer notice card.
// =============================================================================

import { StyleSheet } from 'react-native';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Builds the User Guide screen stylesheet for either dark or light mode.
function buildUserGuideStyles(isDark = false) {
  const palette = {
    screen: isDark ? '#121212' : '#F2F4F8',
    card: isDark ? '#1E1E1E' : '#FFFFFF',
    surfaceSoft: isDark ? '#161616' : '#F7F7F8',
    iconSurface: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
    activeSoft: isDark ? 'rgba(52,125,255,0.16)' : '#EEF8FF',
    badgeGoldBg: isDark ? 'rgba(230,165,26,0.14)' : '#FEF3C7',
    badgeGoldBorder: isDark ? 'rgba(230,165,26,0.30)' : '#FDE68A',
    badgeGoldText: isDark ? '#FBBF24' : '#B45309',
    border: isDark ? 'rgba(255,255,255,0.10)' : '#E4E4E7',
    borderSubtle: isDark ? 'rgba(255,255,255,0.07)' : '#ECECEE',
    borderAccent: isDark ? 'rgba(96,165,250,0.35)' : '#93C5FD',
    text: isDark ? '#F8FAFC' : '#050505',
    title: isDark ? '#FFFFFF' : '#111827',
    textSubtle: isDark ? 'rgba(235,235,245,0.68)' : '#5E5E63',
    textMuted: isDark ? 'rgba(235,235,245,0.54)' : '#7A7A80',
    textBody: isDark ? 'rgba(235,235,245,0.86)' : '#2D2D2F',
    textFooter: isDark ? 'rgba(235,235,245,0.54)' : '#6B7280',
    accent: isDark ? '#60A5FA' : '#0A6EEB',
    bullet: isDark ? '#60A5FA' : '#0A6EEB',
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
      backgroundColor: palette.screen,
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
      borderColor: palette.borderAccent,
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

    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 38,
    },

    // --- Intro Hero Card & App Branding ---
    hero: {
      borderRadius: 16,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      padding: 18,
    },

    heroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },

    logoWrap: {
      width: 58,
      height: 58,
      borderRadius: 15,
      backgroundColor: '#2D2C31',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.12)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    logo: {
      width: 38,
      height: 38,
      borderRadius: 8,
    },

    heroIdentityCol: {
      flex: 1,
      minWidth: 0,
    },

    heroPill: {
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: palette.badgeGoldBg,
      borderWidth: 1,
      borderColor: palette.badgeGoldBorder,
      marginBottom: 5,
    },

    heroPillText: {
      color: palette.badgeGoldText,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7,
    },

    heroTitle: {
      color: palette.title,
      fontSize: FONT_SIZE.heading,
      lineHeight: 27,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: -0.3,
    },

    heroAccent: {
      color: '#E6A51A',
      fontWeight: FONT_WEIGHT.bold,
    },

    heroSubtitle: {
      color: palette.accent,
      fontSize: FONT_SIZE.md,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.2,
      marginTop: 2,
    },

    introText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 14,
      paddingTop: 13,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.border,
    },

    // --- Hero Summary Stat Cards & Topic Filter Chips ---
    summaryRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 14,
    },

    summaryCard: {
      flex: 1,
      minWidth: 0,
      minHeight: 68,
      borderRadius: 12,
      backgroundColor: palette.surfaceSoft,
      borderWidth: 1,
      borderColor: palette.borderSubtle,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      paddingVertical: 9,
    },

    summaryIconWrap: {
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: palette.iconSurface,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 4,
    },

    summaryValue: {
      color: palette.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
      textAlign: 'center',
    },

    summaryLabel: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.2,
      marginTop: 2,
      textAlign: 'center',
    },

    filterSection: {
      marginTop: 14,
      marginBottom: 4,
    },

    filterScrollContent: {
      gap: 8,
      paddingVertical: 2,
      paddingRight: 8,
    },

    filterChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
    },

    filterChipActive: {
      backgroundColor: palette.activeSoft,
      borderColor: palette.borderAccent,
    },

    filterChipText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.medium,
    },

    filterChipTextActive: {
      color: palette.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // --- Manual Chapter Cards & Bulleted Walkthrough Lists ---
    guideList: {
      paddingTop: 12,
    },

    sectionRow: {
      paddingBottom: 12,
    },

    indexRail: {
      width: 36,
      alignItems: 'center',
    },

    sectionContent: {
      flex: 1,
      minWidth: 0,
      borderRadius: 15,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      padding: 16,
    },

    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginBottom: 11,
    },

    sectionIcon: {
      width: 38,
      height: 38,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.iconSurface,
      borderWidth: 1,
      borderColor: palette.borderSubtle,
    },

    sectionTitleCol: {
      flex: 1,
      minWidth: 0,
    },

    sectionTagRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 2,
    },

    sectionTag: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7,
    },

    sectionTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
    },

    sectionSummaryWrap: {
      borderLeftWidth: 3,
      borderLeftColor: palette.accent,
      backgroundColor: palette.surfaceSoft,
      borderTopRightRadius: 8,
      borderBottomRightRadius: 8,
      paddingHorizontal: 11,
      paddingVertical: 8,
      marginBottom: 11,
    },

    sectionSummary: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.regular,
    },

    bulletList: {
      gap: 8,
    },

    bulletRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },

    bulletDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: palette.bullet,
      marginTop: 7,
    },

    bulletText: {
      flex: 1,
      minWidth: 0,
      color: palette.textBody,
      fontSize: FONT_SIZE.md,
      lineHeight: 19.5,
      fontWeight: FONT_WEIGHT.regular,
    },

    // --- Regulatory Disclaimer Footer Card ---
    footerCard: {
      marginTop: 4,
      borderRadius: 14,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      padding: 14,
    },

    footerHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      marginBottom: 6,
    },

    footerHeaderTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
    },

    footerNote: {
      color: palette.textFooter,
      fontSize: FONT_SIZE.sm,
      lineHeight: 18.5,
      fontWeight: FONT_WEIGHT.regular,
    },
  });
}

// Cached dark and light User Guide stylesheets so theme switches return immediately.
const DARK_USER_GUIDE_STYLES = buildUserGuideStyles(true);
const LIGHT_USER_GUIDE_STYLES = buildUserGuideStyles(false);

// Returns the pre-cached User Guide stylesheet for the requested theme mode.
export const makeUserGuideStyles = (isDark = false) =>
  isDark ? DARK_USER_GUIDE_STYLES : LIGHT_USER_GUIDE_STYLES;

export type UserGuideStyles = ReturnType<typeof makeUserGuideStyles>;
