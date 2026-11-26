// =============================================================================
// FILE: src/features/settings/AboutScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines all visual styles (colors, spacing, fonts, borders, and layouts) for
// the About screen and the Account Deletion / Contact Developer request form
// in `AboutScreen.tsx`, in both Light and Dark themes.
//
// HOW IT WORKS:
// Instead of rebuilding hundreds of React Native StyleSheet rules on every
// render, this file pre-builds two cached style objects once at startup
// (`DARK_ABOUT_STYLES` and `LIGHT_ABOUT_STYLES`) and returns the matching one
// from `makeAboutStyles(isDark)`.
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Accent icon colors reused directly by AboutScreen components.
export const ABOUT_STAR = '#F5B400';
export const ABOUT_LINK_CHEVRON = '#C7C7CC';

// Builds the full light or dark StyleSheet once; callers read cached copies via makeAboutStyles.
function buildAboutStyles(isDark = false) {
  // Theme-aware color tokens shared across the About page and the Contact / Account Deletion form.
  const palette = {
    screen: isDark ? GDark.bg : GLight.bg,
    surface: isDark ? GDark.glass2 : '#FFFFFF',
    surfaceAlt: isDark ? GDark.bg : '#F2F4F8',
    surfaceRecessed: isDark ? '#151515' : '#F7F8FA',
    iconSurface: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
    pressed: isDark ? GDark.glass3 : '#F4F4F5',
    pressedSoft: isDark ? GDark.glass3 : '#F2F6FF',
    activeSoft: isDark ? 'rgba(52,125,255,0.16)' : '#EEF8FF',
    disabled: isDark ? '#1A1A1A' : '#E5E7EB',
    text: isDark ? GDark.text : '#050505',
    textStrong: isDark ? GDark.text : '#101828',
    textSoft: isDark ? GDark.textSub : '#344054',
    textMuted: isDark ? GDark.textMuted : '#667085',
    textDim: isDark ? GDark.textDimmed : '#98A2B3',
    appName: isDark ? GDark.textSub : '#4A4A4A',
    border: isDark ? GDark.border : '#E4E7EC',
    borderSoft: isDark ? GDark.borderSubtle : '#EEF2F7',
    borderStrong: isDark ? 'rgba(96,165,250,0.38)' : '#93C5FD',
    accent: isDark ? '#60A5FA' : '#0A6EEB',
    badgeGoldBg: isDark ? 'rgba(230,165,26,0.14)' : '#FEF3C7',
    badgeGoldBorder: isDark ? 'rgba(230,165,26,0.30)' : '#FDE68A',
    badgeGoldText: isDark ? '#FBBF24' : '#B45309',
    shadow: isDark ? '#000000' : '#0F172A',
  };

  return StyleSheet.create({
    // ── Main About screen header and outer container ─────────────────────────
    screen: {
      flex: 1,
      backgroundColor: palette.screen,
    },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingBottom: 12,
      backgroundColor: palette.screen,
    },

    menuButton: {
      width: 36,
      height: 44,
      alignItems: 'flex-start',
      justifyContent: 'center',
      marginRight: 14,
    },

    headerTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 26,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    content: {
      flex: 1,
      backgroundColor: palette.screen,
    },

    // ── App branding header (logo, RTX5 wordmark, version number) ────────────
    identity: {
      alignItems: 'center',
      paddingTop: 16,
    },

    logo: {
      width: 96,
      height: 96,
      borderRadius: 22,
    },

    appName: {
      color: palette.appName,
      fontSize: FONT_SIZE.displaySm,
      lineHeight: 34,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: 0,
      marginTop: 8,
    },

    appNameAccent: {
      color: '#E6A51A',
      fontWeight: FONT_WEIGHT.bold,
    },

    buildLabel: {
      color: palette.text,
      fontSize: FONT_SIZE.title,
      lineHeight: 25,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      marginTop: 4,
    },

    // ── Tappable About menu rows and 5-star rating strip ─────────────────────
    actions: {
      marginTop: 24,
    },

    actionRow: {
      minHeight: 56,
      paddingHorizontal: 28,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 18,
      backgroundColor: palette.screen,
    },

    actionRowPressed: {
      backgroundColor: palette.pressed,
    },

    actionLabel: {
      flex: 1,
      minWidth: 0,
      color: palette.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 23,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    stars: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },

    // ── Contact Developer / Account Deletion page shell & top header ─────────
    contactScreen: {
      flex: 1,
      backgroundColor: palette.surfaceAlt,
    },

    contactPageHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 12,
      backgroundColor: palette.screen,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.border,
    },

    contactHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      minWidth: 0,
      paddingRight: 10,
    },

    contactBackButton: {
      width: 38,
      height: 38,
      borderRadius: 11,
      backgroundColor: palette.iconSurface,
      borderWidth: 1,
      borderColor: palette.borderSoft,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },

    contactPageTitle: {
      flex: 1,
      minWidth: 0,
      color: palette.text,
      fontSize: FONT_SIZE.title,
      lineHeight: 24,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
    },

    contactHeaderBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.activeSoft,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },

    contactHeaderBadgeText: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.5,
    },

    // ── Contact form scrollable body wrapper ─────────────────────────────────
    contactKeyboardAvoider: {
      flex: 1,
    },

    contactPageBody: {
      flex: 1,
      position: 'relative',
      backgroundColor: palette.surfaceAlt,
    },

    contactFormScroll: {
      flex: 1,
      backgroundColor: palette.surfaceAlt,
    },

    contactFormContent: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 24,
    },

    // ── Hero summary card at the top of the Contact / Deletion form ──────────
    contactHeroCard: {
      padding: 16,
      borderRadius: 16,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      marginBottom: 16,
    },

    contactHeroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 13,
    },

    contactHeroLogoWrap: {
      width: 54,
      height: 54,
      borderRadius: 14,
      backgroundColor: '#2D2C31',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.12)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    contactHeroLogo: {
      width: 36,
      height: 36,
      borderRadius: 8,
    },

    contactHeroCopy: {
      flex: 1,
      minWidth: 0,
    },

    contactHeroEyebrow: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
      marginBottom: 2,
    },

    contactHeroTitle: {
      color: palette.textStrong,
      fontSize: FONT_SIZE.title,
      lineHeight: 23,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.2,
    },

    contactHeroMetaPill: {
      alignSelf: 'flex-start',
      marginTop: 5,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: palette.surfaceRecessed,
      borderWidth: 1,
      borderColor: palette.borderSoft,
    },

    contactHeroMeta: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    contactHeroText: {
      color: palette.textSoft,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.border,
    },

    // Three trust badges below the hero text ("Verified Flow", "Data Erasure", "Audit Logged").
    contactHeroAssuranceRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 12,
    },

    contactHeroAssurancePill: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      paddingVertical: 7,
      paddingHorizontal: 6,
      borderRadius: 9,
      backgroundColor: palette.surfaceRecessed,
      borderWidth: 1,
      borderColor: palette.borderSoft,
    },

    contactHeroAssuranceText: {
      color: palette.textSoft,
      fontSize: FONT_SIZE.xs,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.medium,
    },

    // ── Form field labels and single-line text input cards ───────────────────
    formField: {
      marginBottom: 14,
    },

    formFieldHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 7,
      paddingHorizontal: 2,
    },

    formFieldLabel: {
      color: palette.textSoft,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.6,
      marginBottom: 7,
      textTransform: 'uppercase',
    },

    formFieldLabelInline: {
      color: palette.textSoft,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
    },

    formFieldContextBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: palette.activeSoft,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },

    formFieldContextBadgeText: {
      color: palette.accent,
      fontSize: FONT_SIZE.micro,
      lineHeight: 12,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    textFieldCard: {
      minHeight: 52,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingHorizontal: 10,
    },

    textFieldCardError: {
      borderColor: '#EF4444',
    },

    textFieldIconWrap: {
      width: 34,
      height: 34,
      borderRadius: 9,
      backgroundColor: palette.iconSurface,
      borderWidth: 1,
      borderColor: palette.borderSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },

    textFieldIcon: {
      transform: [{ translateY: 0 }],
    },

    lineInput: {
      flex: 1,
      minWidth: 0,
      height: 50,
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      paddingHorizontal: 0,
      paddingVertical: 0,
    },

    formFieldError: {
      color: '#DC2626',
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      marginTop: 6,
    },

    contactLinePressed: {
      backgroundColor: palette.pressedSoft,
    },

    // ── Category picker card and multiline problem details box ───────────────
    categorySelectCard: {
      minHeight: 64,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 11,
      paddingHorizontal: 10,
      paddingVertical: 10,
    },

    categorySelectCopy: {
      flex: 1,
      minWidth: 0,
    },

    categorySelectValue: {
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    categorySelectHint: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      marginTop: 2,
    },

    categoryLockedPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 7,
      backgroundColor: palette.badgeGoldBg,
      borderWidth: 1,
      borderColor: palette.badgeGoldBorder,
    },

    categoryLockedPillText: {
      color: palette.badgeGoldText,
      fontSize: FONT_SIZE.micro,
      lineHeight: 12,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    problemInput: {
      height: 136,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      color: palette.textStrong,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      paddingHorizontal: 13,
      paddingTop: 11,
      paddingBottom: 11,
    },

    // ── Data-processing consent checkbox & Privacy Policy link row ───────────
    consentBlock: {
      minHeight: 68,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 13,
      marginTop: 2,
      padding: 13,
      borderRadius: 13,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
    },

    consentText: {
      flex: 1,
      minWidth: 0,
      color: palette.textSoft,
      fontSize: FONT_SIZE.md,
      lineHeight: 18.5,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    checkbox: {
      width: 26,
      height: 26,
      borderRadius: 7,
      borderWidth: 1.5,
      borderColor: isDark ? 'rgba(255,255,255,0.28)' : '#98A2B3',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.surfaceRecessed,
    },

    checkboxChecked: {
      backgroundColor: palette.accent,
      borderColor: palette.accent,
    },

    privacyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 10,
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
    },

    privacyRowLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
      minWidth: 0,
    },

    privacyText: {
      color: palette.textSoft,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    privacyLinkWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 7,
      backgroundColor: palette.activeSoft,
    },

    privacyLink: {
      color: palette.accent,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // ── Inline category dropdown menu ────────────────────────────────────────
    inlineCategoryDropdown: {
      marginTop: 8,
      borderRadius: 12,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      overflow: 'hidden',
    },

    inlineCategoryOption: {
      minHeight: 50,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderBottomWidth: 1,
      borderBottomColor: palette.borderSoft,
      paddingHorizontal: 12,
    },

    inlineCategoryText: {
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    inlineCategoryTextSelected: {
      color: palette.accent,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // ── Sticky bottom footer bar and SEND submit button ──────────────────────
    contactPageFooter: {
      backgroundColor: palette.screen,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.border,
      paddingHorizontal: 16,
      paddingTop: 10,
    },

    contactDisclaimerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 7,
      paddingHorizontal: 2,
      paddingBottom: 10,
    },

    contactDisclaimer: {
      flex: 1,
      minWidth: 0,
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    contactSendButton: {
      height: 50,
      borderRadius: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: palette.disabled,
      borderWidth: 1,
      borderColor: palette.borderSoft,
    },

    contactSendButtonEnabled: {
      backgroundColor: palette.accent,
      borderColor: palette.accent,
    },

    contactSendText: {
      color: palette.textDim,
      fontSize: FONT_SIZE.base,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.4,
    },

    contactSendTextEnabled: {
      color: '#FFFFFF',
    },
  });
}

// Pre-computed StyleSheets for Dark and Light themes so renders never rebuild styles.
const DARK_ABOUT_STYLES = buildAboutStyles(true);
const LIGHT_ABOUT_STYLES = buildAboutStyles(false);

// Returns the cached theme StyleSheet for the About and Contact screens.
export const makeAboutStyles = (isDark = false) => (isDark ? DARK_ABOUT_STYLES : LIGHT_ABOUT_STYLES);

export type AboutStyles = ReturnType<typeof makeAboutStyles>;
