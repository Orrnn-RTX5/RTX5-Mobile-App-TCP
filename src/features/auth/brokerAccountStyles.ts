// =============================================================================
// FILE: src/features/auth/brokerAccountStyles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds the React Native style definitions (colors, spacing, rounded cards,
// borders, shadows, and typography) used by the `variant="broker"` layout of
// `LoginAccountScreen.tsx`. Automatically adapts to light mode vs. dark mode
// and pads the top header below the phone's status bar / notch (`safeTop`).
// =============================================================================

import { StyleSheet } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import type { ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

const primaryBlue = '#2563EB';
const MT5_BLUE = '#0a84ff';

// Creates the complete themed StyleSheet for the broker-branded login view,
// including its broker summary card, demo account CTA, form card, and modals.
export const makeBrokerAccountStyles = (T: ThemeColors, isDark: boolean, safeTop: number) => {
  // Pure white card surface in light mode; subtle elevated slate in dark mode.
  // Keeps the form area visually distinct from the device chrome on both themes.
  const pageBg = T.bg;
  const surface = isDark ? T.glass2 : '#FFFFFF';
  const softSurface = isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC';
  const dividerColor = isDark ? T.borderSubtle : 'rgba(15,23,42,0.08)';
  const cardBorder = isDark ? T.border : 'rgba(15,23,42,0.08)';
  const cardShadowColor = isDark ? '#000000' : '#0F172A';

  return StyleSheet.create({
    // --- Page Shell, Header Bar & Scroll Layout ---
    page: { flex: 1, backgroundColor: pageBg },
    container: { flex: 1, backgroundColor: pageBg },
    scrollViewport: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 16,
      paddingRight: 16,
      paddingTop: safeTop + 8,
      paddingBottom: 12,
      gap: 8,
      backgroundColor: pageBg,
    },

    iconBtn: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
    },

    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 20,
      paddingBottom: 48,
      backgroundColor: pageBg,
    },

    divider: {
      height: 1,
      backgroundColor: dividerColor,
      marginHorizontal: 20,
    },

    // --- Selected Broker Summary Card, Logo & Status Pills ---
    brokerSummaryCard: {
      marginTop: 4,
      marginBottom: 10,
      padding: 14,
      borderRadius: 18,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
      shadowColor: cardShadowColor,
      shadowOpacity: isDark ? 0.24 : 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: isDark ? 2 : 1,
    },

    brokerSummaryTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    brokerLogoMark: {
      width: 48,
      height: 48,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#2563EB',
    },

    brokerLogoText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    brokerLogoImage: {
      width: 36,
      height: 36,
      borderRadius: 8,
    },

    brokerSummaryBody: {
      flex: 1,
      minWidth: 0,
    },

    brokerKickerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginBottom: 4,
    },

    brokerEyebrow: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
      marginBottom: 3,
    },

    brokerName: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    brokerServerPill: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      maxWidth: '100%',
      gap: 6,
      marginTop: 8,
      paddingHorizontal: 9,
      minHeight: 28,
      borderRadius: 14,
      backgroundColor: softSurface,
      borderWidth: 1,
      borderColor: dividerColor,
    },

    brokerServerLine: {
      color: T.textSub,
      flexShrink: 1,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    readyPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 9,
      minHeight: 26,
      borderRadius: 13,
      backgroundColor: isDark ? T.upGlow : T.upGlow,
    },

    readyDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: T.trading.profit,
    },

    readyText: {
      color: T.trading.profit,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    // --- Open Demo / Real Account Action Panel ---
    optionPanel: {
      marginBottom: 12,
      borderRadius: 18,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
      shadowColor: cardShadowColor,
      shadowOpacity: isDark ? 0.18 : 0.04,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: isDark ? 2 : 1,
      overflow: 'hidden',
    },

    optionCommand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 78,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },

    optionCommandPressed: {
      backgroundColor: softSurface,
    },

    optionDivider: {
      height: 1,
      marginLeft: 64,
      backgroundColor: dividerColor,
    },

    optionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 14,
      gap: 14,
    },

    optionRowDisabled: {
      opacity: 0.55,
    },

    optionIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },

    optionIconDemo: {
      backgroundColor: '#2563EB',
    },

    // Disabled real account still shows a pale-blue circle in MT5; only the
    // surrounding row opacity is dropped, not the brand color.
    optionIconReal: {
      backgroundColor: '#2563EB',
    },

    optionTextWrap: {
      flex: 1,
      minWidth: 0,
    },

    optionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 18,
    },

    optionTitleDisabled: {
      color: T.textMuted,
    },

    optionSub: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      marginTop: 3,
    },

    optionSubDisabled: {
      color: T.textDimmed,
    },

    optionModePill: {
      overflow: 'hidden',
      color: '#2563EB',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)',
    },

    optionModePillDisabled: {
      color: T.textDimmed,
      backgroundColor: isDark ? 'rgba(148,163,184,0.10)' : 'rgba(148,163,184,0.16)',
    },

    // --- Existing-Account Login Card & Section Header ---
    loginPanel: {
      padding: 16,
      borderRadius: 18,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
      shadowColor: cardShadowColor,
      shadowOpacity: isDark ? 0.22 : 0.06,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: isDark ? 3 : 1,
    },

    panelHeader: {
      gap: 8,
      marginBottom: 16,
    },

    panelTitleTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },

    panelTitleRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },

    panelIconMark: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)',
    },

    panelEyebrow: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
    },

    securePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 9,
      minHeight: 28,
      borderRadius: 14,
      backgroundColor: isDark ? T.upGlow : T.upGlow,
    },

    secureText: {
      color: T.trading.profit,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    sectionHeader: {
      alignItems: 'center',
      paddingVertical: 16,
    },

    sectionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      lineHeight: 22,
    },

    // --- Credential Inputs, Server Selector & Submit Button ---
    fieldGroup: {
      gap: 12,
    },

    fieldBlock: {
      gap: 7,
    },

    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      minHeight: 52,
      gap: 12,
    },

    inputLabel: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
    },

    inputShell: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 50,
      paddingHorizontal: 13,
      borderRadius: 14,
      backgroundColor: softSurface,
      borderWidth: 1,
      borderColor: dividerColor,
    },

    input: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      padding: 0,
      paddingVertical: 12,
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      shadowOpacity: 0,
      elevation: 0,
    },

    fieldIconButton: {
      width: 34,
      height: 34,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 17,
    },

    serverValue: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    serverLogoIcon: {
      width: 22,
      height: 22,
      borderRadius: 6,
    },

    formMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginTop: 14,
      marginBottom: 14,
    },

    checkboxRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 36,
      flexShrink: 1,
    },

    checkboxText: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
    },

    forgotBtn: {
      paddingVertical: 8,
      flexShrink: 0,
    },

    forgotText: {
      color: primaryBlue,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    loginBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: primaryBlue,
      minHeight: 54,
      borderRadius: 16,
      shadowColor: primaryBlue,
      shadowOpacity: 0.3,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },

    loginBtnPressed: { opacity: 0.85 },
    loginBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    // --- Confirmation Overlay & Forgot-Password Dialog ---
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
      zIndex: 999,
      elevation: 999,
    },

    modalCard: {
      width: '85%',
      maxWidth: 340,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 24,
      padding: 24,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: isDark ? T.borderMedium : 'rgba(0,0,0,0.08)',
    },

    modalIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: '#34C759',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 14,
    },

    modalTitle: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 8,
    },

    modalMessage: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      textAlign: 'center',
      lineHeight: 18,
    },

    // MT5-style "Forgot password?" card — square corners, no icon, left-aligned
    // body copy, single bottom-right Skip link.
    forgotCard: {
      width: '85%',
      maxWidth: 360,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 6,
      paddingHorizontal: 22,
      paddingTop: 22,
      paddingBottom: 12,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? T.borderMedium : 'transparent',
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
      elevation: 10,
    },

    forgotTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 14,
    },

    forgotBody: {
      color: T.textSub,
      fontSize: FONT_SIZE.lg,
      lineHeight: 22,
      marginBottom: 22,
    },

    forgotActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      paddingVertical: 6,
    },

    forgotSkip: {
      color: MT5_BLUE,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
  });
};

