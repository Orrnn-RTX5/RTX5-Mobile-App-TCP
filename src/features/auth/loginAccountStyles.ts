// =============================================================================
// FILE: src/features/auth/loginAccountStyles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds the React Native style sheet for the standard `variant="login"` layout
// of `LoginAccountScreen.tsx` (header bar, title/subtitle, broker selector box,
// Login ID & Password inputs, Remember me checkbox, Login button, and status
// modal styles). Adjusts gutters and input heights for narrow phones, dark/light
// themes, safe-area insets, and user accessibility font scaling (`fontScale`).
// =============================================================================

import { StyleSheet } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import type { ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

const LOGIN_ACCOUNT_STYLES_CACHE = new Map<string, ReturnType<typeof buildLoginAccountStyles>>();
const MAX_LOGIN_ACCOUNT_STYLES_CACHE = 4;

// Builds and caches the themed StyleSheet for the standard Login Account screen layout
// so opening the auth modal hits an O(1) cache instead of rebuilding StyleSheet on Frame 0.
export function makeLoginAccountStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number) {
  const key = `${isDark ? 'd' : 'l'}|${T.bg}|${insets.top}|${insets.left}|${insets.right}|${width}|${fontScale}`;
  const cached = LOGIN_ACCOUNT_STYLES_CACHE.get(key);
  if (cached) return cached;
  const built = buildLoginAccountStyles(T, isDark, insets, width, fontScale);
  if (LOGIN_ACCOUNT_STYLES_CACHE.size >= MAX_LOGIN_ACCOUNT_STYLES_CACHE) {
    const oldestKey = LOGIN_ACCOUNT_STYLES_CACHE.keys().next().value;
    if (oldestKey !== undefined) LOGIN_ACCOUNT_STYLES_CACHE.delete(oldestKey);
  }
  LOGIN_ACCOUNT_STYLES_CACHE.set(key, built);
  return built;
}

function buildLoginAccountStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number) {
  // Choose theme-appropriate surfaces and tighten horizontal side gutters on narrow phones.
  const pageBg = T.bg;
  const fieldBg = isDark ? T.glass1 : '#FFFFFF';
  const fieldBorder = isDark ? T.border : '#DFE7F1';
  const shadowColor = isDark ? '#000000' : T.textDark;
  const secondaryText = isDark ? '#93C5FD' : T.trading.buy.primary;
  const pageGutter = width - insets.left - insets.right < 360 ? 20 : 34;

  return StyleSheet.create({
    // --- Page Shell & Safe-Area Padding ---
    bg: {
      flex: 1,
      backgroundColor: T.bg,
      paddingTop: insets.top,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    },

    container: {
      flex: 1,
      backgroundColor: pageBg,
    },

    /* Header */
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 8,
    },

    backBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 8,
      backgroundColor: T.glass1,
    },

    headerTitle: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    scrollContent: {
      paddingTop: 20,
      paddingBottom: Math.max(36, insets.bottom + 16),
    },

    /* Section Title */
    sectionTitleContainer: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingHorizontal: pageGutter,
      paddingTop: 0,
      paddingBottom: 30,
    },

    sectionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 28,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'left',
      letterSpacing: 0,
    },

    sectionSubtitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.lg,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 12,
    },

    /* Form Container */
    formContainer: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingHorizontal: pageGutter,
      marginTop: 0,
    },

    /* Input Rows */
    fieldBlock: {
      marginBottom: 14,
    },

    inputRow: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 58,
      paddingVertical: 0,
      paddingLeft: 14,
      paddingRight: 12,
      marginBottom: 0,
      borderWidth: 1,
      borderColor: fieldBorder,
      borderRadius: 8,
      backgroundColor: fieldBg,
      shadowColor,
      shadowOpacity: isDark ? 0 : 0.035,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: isDark ? 0 : 1,
    },

    brokerInputRow: {
      minHeight: Math.max(80, Math.ceil(80 * fontScale)),
      paddingVertical: 12,
      alignItems: 'center',
    },

    inputLabel: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 8,
      backgroundColor: 'transparent',
    },

    input: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.regular,
      padding: 0,
      paddingHorizontal: 0,
      margin: 0,
      textAlignVertical: 'center',
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      borderRadius: 0,
      shadowOpacity: 0,
      elevation: 0,
    },

    fieldValueColumn: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },

    stackedInput: {
      height: Math.max(40, Math.ceil(22 * fontScale + 16)),
      minHeight: 40,
      marginTop: 0,
    },

    brokerInput: {
      flex: 0,
      height: Math.max(25, Math.ceil(22 * fontScale + 3)),
      minHeight: 25,
      marginTop: 0,
    },

    /* Broker Selector Dropdown Button & Health Hint */
    brokerPickerBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 8,
      borderWidth: 0,
      backgroundColor: 'transparent',
    },

    brokerPickerBtnPressed: {
      opacity: 0.78,
    },

    brokerInlineHint: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 16,
      marginTop: 1,
    },

    brokerInlineHintError: {
      color: T.trading.sell.primary,
    },

    brokerHealthStatusSlot: {
      // An empty status must not shift the broker name away from the logo's
      // center. The row can grow when a checking/error message is present.
      minHeight: 0,
    },

    /* Divider between fields */
    fieldDivider: {
      height: 0,
      backgroundColor: 'transparent',
      marginLeft: 0,
    },

    /* Eye Icon */
    eyeIconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 8,
      backgroundColor: 'transparent',
    },

    /* Broker Logo Badge & Leading Icons */
    inputLeadingIcon: {
      width: 32,
      textAlign: 'center',
      marginRight: 10,
    },

    brokerAvatar: {
      width: 32,
      height: 32,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 10,
      overflow: 'hidden',
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F8FAFC',
    },

    brokerAvatarFallback: {
      backgroundColor: T.trading.buy.primary,
    },

    brokerAvatarImage: {
      width: 24,
      height: 24,
    },

    brokerAvatarInitials: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    /* Checkbox */
    checkboxRow: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      marginTop: 2,
      marginBottom: 14,
      paddingVertical: 2,
    },

    checkboxText: {
      flexShrink: 1,
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      marginLeft: 12,
    },

    /* Solid Login Button */
    loginBtn: {
      backgroundColor: T.trading.buy.primary,
      minHeight: 56,
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 0,
      shadowColor: T.trading.buy.primary,
      shadowOpacity: 0.3,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 6,
    },

    loginBtnPressed: {
      opacity: 0.85,
    },

    loginBtnText: {
      textAlign: 'center',
      flexShrink: 1,
      color: '#ffffff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    /* Register Account Prompt Footer */
    registerPromptRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 16,
    },

    registerPromptText: {
      textAlign: 'center',
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
    },

    registerAccountBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 32,
      paddingHorizontal: 6,
      marginLeft: 4,
      backgroundColor: 'transparent',
    },

    registerAccountBtnPressed: {
      opacity: 0.82,
    },

    registerAccountText: {
      textAlign: 'center',
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    /* Success / Error Modal */
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
      justifyContent: 'center',
      zIndex: 999,
      elevation: 999,
    },

    successModal: {
      width: '100%',
      maxWidth: 340,
      backgroundColor: T.glass2,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: T.borderMedium,
      shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 24, elevation: 12,
    },

    successModalContent: {
      padding: 24,
      alignItems: 'center',
    },

    successIconBox: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: '#34C759',
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 16,
    },

    successTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 8,
    },

    successDesc: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      textAlign: 'center',
      marginBottom: 24,
      lineHeight: 20,
    },

    successBtn: {
      backgroundColor: T.accent,
      width: '100%',
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: 'center',
    },

    successBtnText: {
      color: '#fff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    /* Inline Feedback & Credential Field Helpers */
    feedbackExplanation: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      marginBottom: 16,
    },

    feedbackError: {
      color: T.trading.sell.primary,
      marginBottom: 12,
    },

    feedbackRetry: {
      color: T.textSub,
      marginBottom: 12,
    },

    inputFlexWrap: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },

    fallbackCaret: {
      position: 'absolute',
      left: 1,
      width: 2,
      height: 22,
      borderRadius: 1,
      backgroundColor: T.accent,
    },

    brokerLogoHasImage: {
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)',
    },
  });
}

const choiceSheetStyleCache = new WeakMap<ThemeColors, Record<string, ReturnType<typeof createChoiceSheetStyles>>>();

function createChoiceSheetStyles(T: ThemeColors, isDark: boolean) {
  const sheetSurface = isDark ? T.glass2 : '#FFFFFF';
  const rowTileBg = isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC';
  const rowPressedBg = isDark ? 'rgba(255,255,255,0.08)' : '#EEF2F6';
  const backdropTint = isDark ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.20)';

  return StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: 'flex-end',
      overflow: 'hidden',
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: backdropTint,
    },
    card: {
      width: '100%',
      backgroundColor: sheetSurface,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderTopWidth: 1,
      borderColor: T.border,
      paddingTop: 10,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -8 },
      shadowOpacity: isDark ? 0.36 : 0.12,
      shadowRadius: 20,
      elevation: 18,
    },
    handle: {
      alignSelf: 'center',
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: T.border,
      marginBottom: 14,
    },
    header: {
      paddingHorizontal: 18,
      paddingBottom: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: T.border,
    },
    title: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
    },
    subtitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      marginTop: 6,
    },
    actions: {
      paddingHorizontal: 14,
      paddingTop: 12,
      gap: 8,
    },
    rowBase: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 58,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: rowTileBg,
      borderWidth: 1,
      borderColor: T.border,
    },
    rowPressed: {
      backgroundColor: rowPressedBg,
    },
    rowDemoIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(59,130,246,0.16)' : 'rgba(37,99,235,0.10)',
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    rowLoginIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : '#E2E8F0',
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    rowTextCol: {
      flex: 1,
    },
    rowTitle: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    rowSub: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      marginTop: 2,
    },
    dismissRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
      paddingHorizontal: 14,
      borderRadius: 12,
      marginTop: 2,
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: T.border,
    },
    dismissText: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },
  });
}

export function makeChoiceSheetStyles(T: ThemeColors, isDark: boolean) {
  let bucket = choiceSheetStyleCache.get(T);
  if (!bucket) {
    bucket = {};
    choiceSheetStyleCache.set(T, bucket);
  }
  const key = isDark ? 'dark' : 'light';
  let styles = bucket[key];
  if (!styles) {
    styles = createChoiceSheetStyles(T, isDark);
    bucket[key] = styles;
  }
  return styles;
}


