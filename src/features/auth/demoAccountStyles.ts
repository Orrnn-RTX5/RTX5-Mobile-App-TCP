// =============================================================================
// FILE: src/features/auth/demoAccountStyles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds the React Native style sheet (colors, spacing, input boxes, password
// strength bars, legal checkbox, and gradient Register button) for
// `DemoAccountScreen.tsx`. Adapts automatically to light/dark themes, safe-area
// insets, narrow screens or large system font scales (switching two-column rows
// to single-column), and extra bottom scroll padding when the keyboard is open.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import type { ThemeColors } from '../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

const DEMO_ACCOUNT_STYLES_CACHE = new Map<string, ReturnType<typeof buildDemoAccountStyles>>();
const MAX_DEMO_ACCOUNT_STYLES_CACHE = 4;

/** Preserve the previous Demo Account screen's chrome, fields and blue action. */
export function makeDemoAccountStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number, keyboardVisible = false) {
  const key = `${isDark ? 'd' : 'l'}|${T.bg}|${insets.top}|${insets.bottom}|${insets.left}|${insets.right}|${Math.round(width)}|${fontScale.toFixed(2)}|${keyboardVisible ? 1 : 0}`;
  const cached = DEMO_ACCOUNT_STYLES_CACHE.get(key);
  if (cached) return cached;
  const built = buildDemoAccountStyles(T, isDark, insets, width, fontScale, keyboardVisible);
  if (DEMO_ACCOUNT_STYLES_CACHE.size >= MAX_DEMO_ACCOUNT_STYLES_CACHE) {
    const oldestKey = DEMO_ACCOUNT_STYLES_CACHE.keys().next().value;
    if (oldestKey !== undefined) DEMO_ACCOUNT_STYLES_CACHE.delete(oldestKey);
  }
  DEMO_ACCOUNT_STYLES_CACHE.set(key, built);
  return built;
}

function buildDemoAccountStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number, keyboardVisible = false) {
  // Derive light/dark surface tokens, extra scroll clearance while the keyboard
  // is open, and whether narrow screens or large fonts should stack paired fields.
  const pageBg = isDark ? T.bg : '#F2F4F8';
  const surface = isDark ? T.glass2 : '#FFFFFF';
  const raisedSurface = isDark ? T.glass1 : 'rgba(15,23,42,0.04)';
  const border = isDark ? T.border : '#DFE7F1';
  const divider = isDark ? T.borderSubtle : 'rgba(15,23,42,0.07)';
  const heroTitleColor = isDark ? '#FFFFFF' : T.text;
  const fieldText = T.text;
  const mutedText = T.textMuted;
  const primaryBlue = isDark ? T.accent : T.trading.buy.primary;
  const secondaryText = T.textSub;
  const actionTintBg = isDark ? T.glass1 : 'rgba(37,99,235,0.08)';
  const REGISTER_KEYBOARD_BOTTOM_PADDING = Platform.OS === 'android' ? 220 : 120;
  const singleColumn = width - insets.left - insets.right < 360 || fontScale > 1.3;

  return StyleSheet.create({
    // --- Page Container & Top Header Bar ---
    bg: {
      flex: 1,
      backgroundColor: pageBg,
      paddingTop: insets.top,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    },

    container: {
      flex: 1,
    },

    scrollViewport: {
      flex: 1,
    },

    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 8,
      backgroundColor: pageBg,
      borderBottomWidth: 1,
      borderBottomColor: divider,
      zIndex: 10,
      elevation: 0,
    },

    headerBackButton: {
      width: 44,
      height: 44,
      alignSelf: 'center',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 0,
      flexShrink: 0,
    },

    headerTitle: {
      color: T.text,
      flex: 1,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textAlign: 'center',
      paddingHorizontal: 12,
    },

    headerRightSpacer: {
      width: 44,
      height: 44,
      flexShrink: 0,
    },

    // --- Scroll Body, Form Wrapper & Standard Input Shells ---
    scrollContent: {
      paddingBottom: (keyboardVisible ? REGISTER_KEYBOARD_BOTTOM_PADDING : 12) + insets.bottom,
      paddingTop: 16,
    },

    formContainer: {
      position: 'relative',
      paddingHorizontal: width - insets.left - insets.right < 360 ? 16 : 24,
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
    },

    inputRow: {
      marginBottom: 11,
    },

    inputRowIcon: {
      width: 22,
      textAlign: 'center',
    },

    inputLabel: {
      color: heroTitleColor,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 6,
      letterSpacing: 0,
    },

    inputOptionalLabel: {
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
    },

    inputShell: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
    },

    // --- Phone Country-Code Trigger & Paired Policy Columns ---
    phoneCodeButton: {
      minWidth: 54,
      minHeight: 36,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      paddingHorizontal: 5,
      borderRadius: 7,
      backgroundColor: raisedSurface,
    },

    phoneCodeText: {
      color: fieldText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      includeFontPadding: false,
    },

    phoneCodeDivider: {
      width: 1,
      height: 28,
      backgroundColor: border,
    },

    twoColumnRow: {
      flexDirection: singleColumn ? 'column' : 'row',
      gap: 8,
      alignItems: 'flex-start',
      marginBottom: 11,
    },

    halfColumn: {
      flex: singleColumn ? undefined : 1,
      alignSelf: 'stretch',
      minWidth: 0,
    },

    selectShell: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
    },

    selectValue: {
      flex: 1,
      color: fieldText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      includeFontPadding: false,
    },

    // --- Input Field Typography, Password Eye Toggle & Strength Meter ---
    input: {
      flex: 1,
      minWidth: 0,
      color: fieldText,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.regular,
      padding: 0,
      paddingHorizontal: 0,
      margin: 0,
      height: Math.max(44, Math.ceil(22 * fontScale + 16)),
      minHeight: 44,
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      borderRadius: 0,
      shadowOpacity: 0,
      elevation: 0,
      textAlignVertical: 'center',
      includeFontPadding: false,
    },

    eyeIconBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    passwordStrengthRow: {
      flexDirection: 'row',
      gap: 4,
      width: 168,
      marginTop: 10,
      marginBottom: 5,
    },

    passwordStrengthBar: {
      flex: 1,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? divider : 'rgba(100,116,139,0.42)',
    },

    passwordStrengthText: {
      color: mutedText,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.regular,
    },

    // --- Legal Terms Checkbox, Gradient Register CTA & Status Banners ---
    termsRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      marginTop: 2,
      marginBottom: 14,
    },

    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 5,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: primaryBlue,
      backgroundColor: actionTintBg,
    },

    checkboxChecked: {
      backgroundColor: primaryBlue,
    },

    termsText: {
      flex: 1,
      color: secondaryText,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
    },

    linkText: {
      color: primaryBlue,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    registerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: primaryBlue,
      minHeight: 54,
      borderRadius: 8,
      marginTop: 0,
      overflow: 'hidden',
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
    },

    registerGradient: {
      flex: 1,
      minHeight: 54,
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },

    registerBtnPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.98 }],
    },

    registerBtnDisabled: {
      opacity: 0.55,
      shadowOpacity: 0,
      elevation: 0,
    },

    registerBtnText: {
      flexShrink: 1,
      textAlign: 'center',
      color: '#ffffff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    loginPromptContainer: {
      flexDirection: 'row',
      justifyContent: 'center',
      marginTop: 24,
    },

    loginPromptText: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
    },

    loginLinkText: {
      color: T.accent,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    inlineStatus: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: isDark ? border : 'rgba(59,130,246,0.18)',
      backgroundColor: isDark ? surface : 'rgba(59,130,246,0.06)',
    },

    inlineStatusError: {
      borderColor: isDark ? 'rgba(239,68,68,0.32)' : 'rgba(239,68,68,0.22)',
      backgroundColor: isDark ? 'rgba(239,68,68,0.10)' : 'rgba(239,68,68,0.06)',
    },

    inlineStatusText: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      marginTop: 2,
    },

    inputFlexWrap: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },

    shieldPlaceholder: {
      position: 'absolute',
      left: 0,
      right: 0,
      color: T.textMuted,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
    },

    fallbackCaret: {
      position: 'absolute',
      left: 1,
      width: 2,
      height: 22,
      borderRadius: 1,
      backgroundColor: primaryBlue,
    },

    explanationText: {
      marginBottom: 14,
    },

    retryText: {
      marginBottom: 12,
    },
  });
}
