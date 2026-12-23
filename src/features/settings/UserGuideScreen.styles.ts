// =============================================================================
// FILE: src/features/settings/UserGuideScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds and caches the light-mode and dark-mode StyleSheets
// (`makeUserGuideStyles`) for the User Guide screen, delivering an editorial
// fintech manual layout with a unified hairline stat bar, high-contrast
// chapter pills, jewel-satin icon chapter cards, and a quiet legal footnote.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';

const CARD_CURVE = Platform?.OS === 'ios' ? ({ borderCurve: 'continuous' } as const) : {};

// Builds the User Guide screen stylesheet for either dark or light mode.
function buildUserGuideStyles(isDark = false) {
  const palette = {
    screen: isDark ? '#121212' : '#F2F4F8',
    card: isDark ? '#1B1C1F' : '#FFFFFF',
    surfaceSoft: isDark ? 'rgba(255,255,255,0.05)' : '#F4F6FA',
    logoBg: isDark ? '#131418' : '#F3F5F9',
    logoBorder: isDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.08)',
    chipActiveBg: isDark ? '#F8FAFC' : '#0F172A',
    chipActiveText: isDark ? '#0F172A' : '#FFFFFF',
    bulletBg: isDark ? 'rgba(96,165,250,0.14)' : 'rgba(10,110,235,0.10)',
    footerBg: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)',
    border: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)',
    borderSubtle: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.06)',
    text: isDark ? '#F8FAFC' : '#0F172A',
    title: isDark ? '#FFFFFF' : '#0F172A',
    textSubtle: isDark ? 'rgba(235,235,245,0.68)' : '#475569',
    textMuted: isDark ? 'rgba(235,235,245,0.50)' : '#64748B',
    textBody: isDark ? 'rgba(248,250,252,0.88)' : '#1E293B',
    textFooter: isDark ? 'rgba(235,235,245,0.54)' : '#64748B',
    accent: isDark ? '#60A5FA' : '#0A6EEB',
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
      letterSpacing: -0.3,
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

    // --- Editorial Hero Card & Unified Hairline Stat Bar ---
    hero: {
      borderRadius: 20,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      padding: 20,
      ...CARD_CURVE,
    },

    heroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },

    logoWrap: {
      width: 52,
      height: 52,
      borderRadius: 14,
      backgroundColor: palette.logoBg,
      borderWidth: 1,
      borderColor: palette.logoBorder,
      alignItems: 'center',
      justifyContent: 'center',
      ...CARD_CURVE,
    },

    logo: {
      width: 34,
      height: 34,
      borderRadius: 7,
    },

    heroIdentityCol: {
      flex: 1,
      minWidth: 0,
    },

    heroEyebrow: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 1.0,
      textTransform: 'uppercase',
      marginBottom: 2,
    },

    heroTitle: {
      color: palette.title,
      fontSize: FONT_SIZE.heading,
      lineHeight: 26,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.35,
    },

    heroAccent: {
      color: '#E6A51A',
      fontWeight: FONT_WEIGHT.bold,
    },

    introText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 12,
    },

    summaryBar: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 16,
      paddingTop: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.borderSubtle,
    },

    summaryStat: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      paddingHorizontal: 6,
    },

    summaryDivider: {
      width: StyleSheet.hairlineWidth,
      height: 28,
      backgroundColor: palette.borderSubtle,
    },

    summaryValue: {
      color: palette.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
      fontVariant: TABULAR_NUMS,
      textAlign: 'center',
    },

    summaryValueCompact: {
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
    },

    summaryLabel: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 2,
      textAlign: 'center',
    },

    // --- High-Contrast Editorial Chapter Filter Pills ---
    filterSection: {
      marginTop: 16,
      marginBottom: 2,
    },

    filterScrollContent: {
      gap: 8,
      paddingVertical: 2,
      paddingRight: 8,
    },

    filterChip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 36,
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
    },

    filterChipActive: {
      backgroundColor: palette.chipActiveBg,
      borderColor: palette.chipActiveBg,
    },

    filterChipText: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.medium,
    },

    filterChipTextActive: {
      color: palette.chipActiveText,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // --- Premium Manual Chapter Cards & Structured Takeaways ---
    guideList: {
      paddingTop: 14,
    },

    sectionRow: {
      paddingBottom: 12,
    },

    sectionContent: {
      flex: 1,
      minWidth: 0,
      borderRadius: 18,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      padding: 18,
      ...CARD_CURVE,
    },

    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    sectionIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      ...CARD_CURVE,
    },

    sectionTitleCol: {
      flex: 1,
      minWidth: 0,
    },

    sectionTag: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.micro,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.9,
      textTransform: 'uppercase',
      marginBottom: 2,
    },

    sectionTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.25,
    },

    indexRail: {
      minWidth: 30,
      minHeight: 24,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 8,
      backgroundColor: palette.surfaceSoft,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.borderSubtle,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'flex-start',
    },

    indexRailText: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: TABULAR_NUMS,
    },

    sectionSummary: {
      color: palette.textSubtle,
      fontSize: FONT_SIZE.md,
      lineHeight: 19.5,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 10,
    },

    bulletList: {
      gap: 11,
      marginTop: 14,
      paddingTop: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.borderSubtle,
    },

    bulletRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },

    bulletBadge: {
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: palette.bulletBg,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },

    bulletText: {
      flex: 1,
      minWidth: 0,
      color: palette.textBody,
      fontSize: FONT_SIZE.base,
      lineHeight: 20.5,
      fontWeight: FONT_WEIGHT.regular,
    },

    // --- Quiet Editorial Regulatory Footnote ---
    footerCard: {
      marginTop: 6,
      borderRadius: 14,
      backgroundColor: palette.footerBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.borderSubtle,
      padding: 15,
      ...CARD_CURVE,
    },

    footerHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 5,
    },

    footerHeaderTitle: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
    },

    footerNote: {
      color: palette.textFooter,
      fontSize: FONT_SIZE.sm,
      lineHeight: 19,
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
