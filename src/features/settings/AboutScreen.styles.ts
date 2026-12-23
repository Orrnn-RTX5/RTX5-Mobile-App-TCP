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

import { Platform, StyleSheet } from 'react-native';
import { GDark, GLight } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';

const CARD_CURVE = Platform?.OS === 'ios' ? ({ borderCurve: 'continuous' } as const) : {};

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
    logoBg: isDark ? '#131418' : '#F3F5F9',
    logoBorder: isDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.08)',
    iconSurface: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
    chipBg: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    pressed: isDark ? GDark.glass3 : '#F4F4F5',
    pressedSoft: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.03)',
    activeSoft: isDark ? 'rgba(52,125,255,0.14)' : 'rgba(37,99,235,0.08)',
    disabled: isDark ? 'rgba(255,255,255,0.06)' : '#E2E8F0',
    text: isDark ? GDark.text : '#050505',
    textStrong: isDark ? GDark.text : '#0F172A',
    textSoft: isDark ? GDark.textSub : '#334155',
    textMuted: isDark ? GDark.textMuted : '#64748B',
    textDim: isDark ? GDark.textDimmed : '#94A3B8',
    appName: isDark ? GDark.textSub : '#4A4A4A',
    border: isDark ? GDark.border : '#E4E7EC',
    borderSoft: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)',
    inputBorder: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)',
    borderStrong: isDark ? 'rgba(96,165,250,0.45)' : '#2563EB',
    accent: isDark ? '#347DFF' : '#2563EB',
    accentGlyph: isDark ? '#60A5FA' : '#2563EB',
    accentBorder: isDark ? 'rgba(91,155,255,0.28)' : 'rgba(37,99,235,0.22)',
    destructive: isDark ? '#DC2626' : '#E11D48',
    dangerTileBg: isDark ? 'rgba(244,63,94,0.13)' : 'rgba(225,29,72,0.08)',
    dangerTileBorder: isDark ? 'rgba(251,113,133,0.28)' : 'rgba(225,29,72,0.20)',
    dangerText: isDark ? '#FB7185' : '#BE123C',
    dangerRowBg: isDark ? 'rgba(239,68,68,0.07)' : 'rgba(239,68,68,0.04)',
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
      paddingHorizontal: 12,
      paddingBottom: 10,
      backgroundColor: palette.screen,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.borderSoft,
    },

    contactHeaderSide: {
      width: 40,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },

    contactBackButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
    },

    contactBackButtonPressed: {
      backgroundColor: palette.pressedSoft,
    },

    contactPageTitle: {
      flex: 1,
      minWidth: 0,
      color: palette.text,
      fontSize: FONT_SIZE.title,
      lineHeight: 24,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.3,
      textAlign: 'center',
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
      width: '100%',
      maxWidth: 620,
      alignSelf: 'center',
      paddingHorizontal: 13,
      paddingTop: 11,
      paddingBottom: 22,
      gap: 11,
    },

    // ── Executive hero card + compact 2x2 hairline request context grid ──────
    contactHeroCard: {
      padding: 14,
      borderRadius: 18,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderSoft,
      ...CARD_CURVE,
    },

    contactHeroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },

    contactHeroIconTile: {
      width: 46,
      height: 46,
      borderRadius: 14,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      ...CARD_CURVE,
    },

    contactHeroIconTileDanger: {
      backgroundColor: palette.dangerTileBg,
      borderColor: palette.dangerTileBorder,
    },

    contactHeroIconTileAccent: {
      backgroundColor: palette.activeSoft,
      borderColor: palette.accentBorder,
    },

    contactHeroCopy: {
      flex: 1,
      minWidth: 0,
    },

    contactHeroTitle: {
      color: palette.textStrong,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: -0.25,
    },

    contactHeroTitleAccent: {
      color: '#E6A51A',
      fontWeight: FONT_WEIGHT.bold,
    },

    contactHeroText: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 18.5,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 3,
    },

    summaryRows: {
      marginTop: 12,
      paddingTop: 5,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.borderSoft,
    },

    summaryMetaRow: {
      minHeight: 32,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 14,
      paddingVertical: 6,
    },

    summaryMetaRowLast: {
      paddingBottom: 0,
      minHeight: 28,
    },

    summaryMetaDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: palette.borderSoft,
    },

    summaryMetaLabel: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.regular,
      flexShrink: 0,
    },

    summaryMetaValue: {
      flex: 1,
      minWidth: 0,
      color: palette.textStrong,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'right',
    },

    summaryMetaValueTabular: {
      fontVariant: TABULAR_NUMS,
    },

    // ── Main Request Form Card (BugReport-grade transparent bordered inputs) ─
    contactFormCard: {
      padding: 14,
      borderRadius: 18,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderSoft,
      ...CARD_CURVE,
    },

    contactSectionOverline: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
    },

    formField: {
      marginBottom: 12,
    },

    formFieldLast: {
      marginBottom: 0,
    },

    contactDetailsCard: {
      paddingTop: 14,
      paddingHorizontal: 14,
      paddingBottom: 2,
      borderRadius: 18,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderSoft,
      ...CARD_CURVE,
    },

    detailsSectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },

    detailsLabelLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    fieldLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginBottom: 7,
    },

    formFieldLabel: {
      color: palette.textSoft,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    formFieldLabelFocused: {
      color: palette.accentGlyph,
    },

    requiredMark: {
      color: '#EF4444',
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    textFieldCard: {
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.inputBorder,
      backgroundColor: 'transparent',
      justifyContent: 'center',
      paddingHorizontal: 14,
    },

    textFieldCardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingRight: 6,
      gap: 6,
    },

    textFieldCardFocused: {
      borderColor: palette.borderStrong,
    },

    textFieldCardError: {
      borderColor: '#EF4444',
    },

    lineInput: {
      minHeight: 46,
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      paddingHorizontal: 0,
      paddingVertical: 10,
    },

    lineInputFlex: {
      flex: 1,
      minWidth: 0,
    },

    fieldDropdownTrigger: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },

    errorInlineRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 6,
    },

    formFieldError: {
      color: '#DC2626',
      fontSize: FONT_SIZE.sm,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.medium,
    },

    contactLinePressed: {
      backgroundColor: palette.pressedSoft,
    },

    // ── Explicit Category field row & multiline Details input ────────────────
    categorySelectCard: {
      minHeight: 46,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.inputBorder,
      backgroundColor: 'transparent',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 14,
      marginTop: 7,
    },

    categorySelectCardLocked: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.025)',
      borderColor: palette.borderSoft,
    },

    categorySelectLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
    },

    categorySelectValue: {
      flex: 1,
      minWidth: 0,
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.medium,
    },

    problemInput: {
      height: 136,
      borderWidth: 0,
      backgroundColor: 'transparent',
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      paddingHorizontal: 0,
      paddingTop: 4,
      paddingBottom: 0,
    },

    // ── Consent toggle card & quiet Privacy Policy link ──────────────────────
    consentSection: {
      gap: 10,
    },

    consentBlock: {
      minHeight: 54,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 16,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderSoft,
      ...CARD_CURVE,
    },

    consentText: {
      flex: 1,
      minWidth: 0,
      color: palette.textSoft,
      fontSize: FONT_SIZE.md,
      lineHeight: 19.5,
      fontWeight: FONT_WEIGHT.regular,
    },

    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: isDark ? 'rgba(255,255,255,0.28)' : '#94A3B8',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    checkboxChecked: {
      backgroundColor: palette.accent,
      borderColor: palette.accent,
    },

    privacyRow: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'wrap',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderRadius: 10,
    },

    privacyRowPressed: {
      opacity: 0.72,
    },

    privacyText: {
      color: palette.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.regular,
    },

    privacyLink: {
      color: palette.accentGlyph,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.uiSemibold,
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
      minHeight: 46,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.borderSoft,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },

    inlineCategoryOptionLast: {
      borderBottomWidth: 0,
    },

    inlineCategoryText: {
      flex: 1,
      minWidth: 0,
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.medium,
    },

    inlineCategoryTextSelected: {
      color: palette.accentGlyph,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // ── Sticky bottom footer bar and SEND submit button ──────────────────────
    contactPageFooter: {
      backgroundColor: palette.screen,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.borderSoft,
      paddingHorizontal: 13,
      paddingTop: 9,
    },

    contactSendButton: {
      width: '100%',
      maxWidth: 594,
      alignSelf: 'center',
      minHeight: 50,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: palette.disabled,
      ...CARD_CURVE,
    },

    contactSendButtonEnabled: {
      backgroundColor: palette.accent,
    },

    contactSendButtonDestructive: {
      backgroundColor: palette.destructive,
    },

    contactSendButtonPressed: {
      opacity: 0.86,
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

    // ── Smooth native-driver bottom sheet for Request Title presets ──────────
    titleSheetOverlay: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'flex-end',
      zIndex: 50,
      elevation: 50,
    },

    titleSheetBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark ? 'rgba(0, 0, 0, 0.56)' : 'rgba(15, 23, 42, 0.34)',
    },

    titleSheetCard: {
      width: '100%',
      maxWidth: 620,
      alignSelf: 'center',
      maxHeight: '72%',
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      backgroundColor: palette.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: palette.border,
      overflow: 'hidden',
      ...CARD_CURVE,
    },

    titleSheetHandle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.16)',
      alignSelf: 'center',
      marginTop: 10,
      marginBottom: 6,
    },

    titleSheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingTop: 4,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.borderSoft,
    },

    titleSheetHeading: {
      flex: 1,
      minWidth: 0,
      color: palette.textStrong,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: -0.1,
    },

    titleSheetCloseBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },

    titleSheetScroll: {
      flexGrow: 0,
    },

    titleSheetList: {
      paddingHorizontal: 14,
      paddingTop: 6,
      paddingBottom: 4,
    },

    titleSheetRow: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.borderSoft,
    },

    titleSheetRowSelected: {
      backgroundColor: palette.activeSoft,
      borderBottomColor: 'transparent',
    },

    titleSheetRowTitle: {
      flex: 1,
      minWidth: 0,
      color: palette.textStrong,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
    },

    titleSheetRowTitleSelected: {
      color: palette.accentGlyph,
      fontWeight: FONT_WEIGHT.medium,
    },

    titleSheetCheckSlot: {
      width: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}

// Pre-computed StyleSheets for Dark and Light themes so renders never rebuild styles.
const DARK_ABOUT_STYLES = buildAboutStyles(true);
const LIGHT_ABOUT_STYLES = buildAboutStyles(false);

// Returns the cached theme StyleSheet for the About and Contact screens.
export const makeAboutStyles = (isDark = false) => (isDark ? DARK_ABOUT_STYLES : LIGHT_ABOUT_STYLES);

export type AboutStyles = ReturnType<typeof makeAboutStyles>;
