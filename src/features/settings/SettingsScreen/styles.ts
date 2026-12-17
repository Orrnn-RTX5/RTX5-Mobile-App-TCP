// =============================================================================
// FILE: src/features/settings/SettingsScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines and pre-builds the light and dark StyleSheets (`makeSettingsStyles`
// and `SETTINGS_STYLES_BY_MODE`) for the main Settings screen, modeled on a
// clean iOS inset-grouped card design:
//   - Borderless top header & expandable search pill
//   - Large continuous-corner grouped cards (`groupCard`) separated by airy gaps
//   - Centered active account profile header embedded at the top of Card 1 with
//     a diagonal corner environment ribbon and right disclosure chevron
//   - Compact 32x32 solid rounded-square icon tiles with aligned inset dividers
//   - Dedicated grouped Logout action card at the bottom
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS, TYPE } from '../../../ui/theme/typography';

// Fixed dark-mode palette tokens used across the main Settings screen surfaces and rows.
const SETTINGS_DARK_BACKGROUND = '#121212';
const SETTINGS_DARK_CARD_BACKGROUND = '#1E1E1E';
const SETTINGS_DARK_BORDER = 'rgba(255,255,255,0.07)';
const SETTINGS_DARK_DIVIDER = 'rgba(255,255,255,0.09)';
const SETTINGS_DARK_PRIMARY_TEXT = '#FFFFFF';
const SETTINGS_DARK_ACCOUNT_META_TEXT = 'rgba(255,255,255,0.88)';
const SETTINGS_DARK_SECONDARY_TEXT = 'rgba(235,235,245,0.58)';
const SETTINGS_DARK_DANGER = '#FF5A5F';
const SETTINGS_DARK_SHADOW = '#000000';

// Picks the dark override or light theme canvas color for the Settings screen background.
const resolveSettingsBackground = (T: ThemeColors, themeMode: 'light' | 'dark') =>
  themeMode === 'dark' ? SETTINGS_DARK_BACKGROUND : T.bg;

// Picks the dark override or light surface color for grouped Settings cards.
const resolveSettingsCardBackground = (T: ThemeColors, themeMode: 'light' | 'dark') =>
  themeMode === 'dark' ? SETTINGS_DARK_CARD_BACKGROUND : T.glass2;

// Shared iOS continuous-corner squircle radius for inset-grouped Settings cards.
const SETTINGS_CARD_RADIUS = 24;
const SETTINGS_CARD_CURVE = Platform?.OS === 'ios' ? ({ borderCurve: 'continuous' } as const) : {};
const SETTINGS_ICON_CURVE = Platform?.OS === 'ios' ? ({ borderCurve: 'continuous' } as const) : {};

// Builds the complete light or dark StyleSheet for SettingsScreen and SettingRow.
export const makeSettingsStyles = (T: ThemeColors, themeMode: 'light' | 'dark') => {
  const isDark = themeMode === 'dark';
  const settingsBackground = resolveSettingsBackground(T, themeMode);
  const settingsCardBackground = resolveSettingsCardBackground(T, themeMode);
  const cardBorderColor = isDark ? SETTINGS_DARK_BORDER : 'rgba(15, 23, 42, 0.06)';
  const dividerColor = isDark ? SETTINGS_DARK_DIVIDER : 'rgba(15, 23, 42, 0.08)';
  const primaryText = isDark ? SETTINGS_DARK_PRIMARY_TEXT : T.text;
  const secondaryText = isDark ? SETTINGS_DARK_SECONDARY_TEXT : T.textMuted;

  return StyleSheet.create({
    // --- Screen Shell, Header & Search Bar ---
    screen: { flex: 1, backgroundColor: settingsBackground },
    container: { flex: 1, backgroundColor: settingsBackground },
    content: { paddingTop: 6, paddingBottom: Platform?.OS === 'ios' ? 8 : 24 },

    headerWrap: {
      backgroundColor: settingsBackground,
      zIndex: 10,
    },

    searchBarWrap: { paddingHorizontal: 16, paddingBottom: 12 },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      height: 44,
      width: '100%',
      gap: 10,
    },

    cardShadow: Platform?.OS === 'ios'
      ? {
          shadowOpacity: 0,
          shadowRadius: 0,
          elevation: 0,
        }
      : {
          shadowColor: isDark ? SETTINGS_DARK_SHADOW : '#0F172A',
          shadowOffset: { width: 0, height: isDark ? 4 : 6 },
          shadowOpacity: isDark ? 0.2 : 0.04,
          shadowRadius: isDark ? 12 : 18,
          elevation: isDark ? 2 : 1,
        },

    // --- Grouped Inset Cards ---
    groupCard: {
      backgroundColor: settingsCardBackground,
      marginHorizontal: 16,
      borderRadius: SETTINGS_CARD_RADIUS,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorderColor,
      overflow: 'hidden',
      position: 'relative',
      ...SETTINGS_CARD_CURVE,
    },

    groupCardSpaced: {
      marginTop: 18,
    },

    // --- Active Account Profile Header (Embedded at Top of Card 1) ---
    accountCard: {
      flexDirection: 'row',
      alignItems: 'center',
      position: 'relative',
      overflow: 'hidden',
    },

    accountCardMain: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingTop: 15,
      paddingBottom: 15,
      paddingLeft: 16,
      paddingRight: 8,
    },

    accountCardPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.045)' : 'rgba(15, 23, 42, 0.035)',
    },

    accountAvatarWrap: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.07)',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      flexShrink: 0,
    },

    accountAvatarLogoWrap: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#FFFFFF',
      borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15, 23, 42, 0.09)',
    },

    accountAvatarImage: {
      width: 26,
      height: 26,
    },

    accountAvatarInitials: {
      color: primaryText,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.2,
      ...TEXT_METRICS,
    },

    accountIdentityCol: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },

    accountNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      minWidth: 0,
    },

    accName: {
      color: primaryText,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: -0.25,
      flexShrink: 1,
      ...TEXT_METRICS,
    },

    accountEnvBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      flexShrink: 0,
    },

    accountEnvBadgeText: {
      fontSize: FONT_SIZE.micro,
      lineHeight: 13,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.1,
      ...TEXT_METRICS,
    },

    accountMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 2,
      minWidth: 0,
    },

    accServer: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: TABULAR_NUMS,
      flexShrink: 1,
      ...TEXT_METRICS,
    },

    accCompany: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      flexShrink: 1,
      ...TEXT_METRICS,
    },

    accountBalanceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 4,
      marginTop: 6,
      minWidth: 0,
    },

    accBalanceValue: {
      color: primaryText,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      letterSpacing: -0.2,
      flexShrink: 1,
      ...TEXT_METRICS,
    },

    accBalanceCurrency: {
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.2,
      flexShrink: 0,
      ...TEXT_METRICS,
    },

    accountChevronButton: {
      width: 48,
      alignSelf: 'stretch',
      minHeight: 44,
      paddingRight: 4,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },

    accountChevronButtonPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15, 23, 42, 0.04)',
    },

    accountHeaderDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: dividerColor,
      marginHorizontal: 16,
      zIndex: 1,
    },

    // --- Rows, Icon Tiles & Dividers ---
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 54,
      paddingVertical: 11,
      paddingHorizontal: 16,
      zIndex: 1,
    },

    rowPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.055)' : 'rgba(15, 23, 42, 0.045)',
    },

    dividerInner: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: dividerColor,
      marginLeft: 64,
      marginRight: 16,
      zIndex: 1,
    },

    iconBox: {
      width: 34,
      height: 34,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1,
      ...SETTINGS_ICON_CURVE,
    },

    iconBoxCustom: {
      width: 34,
      height: 34,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15, 23, 42, 0.08)',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      zIndex: 1,
      ...SETTINGS_ICON_CURVE,
    },

    aboutLogoIcon: {
      width: 34,
      height: 34,
    },

    rowTextWrap: {
      flex: 1,
      marginLeft: 14,
      marginRight: 8,
      justifyContent: 'center',
      zIndex: 1,
    },

    rowTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: Platform?.OS === 'ios' ? FONT_WEIGHT.regular : FONT_WEIGHT.medium,
      letterSpacing: Platform?.OS === 'ios' ? -0.15 : LETTER_SPACING.normal,
      ...TEXT_METRICS,
    },

    rowSub: {
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 1,
      ...TEXT_METRICS,
    },

    rowRight: {
      flexDirection: 'row',
      alignItems: 'center',
      zIndex: 1,
    },

    badge: {
      backgroundColor: isDark ? SETTINGS_DARK_DANGER : '#dc2626',
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      marginRight: 10,
    },

    badgeText: {
      color: '#fff',
      ...TYPE.badge,
      fontVariant: TABULAR_NUMS,
    },

    // --- Single-Row Cards & Logout ---
    singleRowCard: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: settingsCardBackground,
      marginHorizontal: 16,
      minHeight: 54,
      paddingVertical: 11,
      paddingHorizontal: 16,
      borderRadius: SETTINGS_CARD_RADIUS,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorderColor,
      overflow: 'hidden',
      position: 'relative',
      ...SETTINGS_CARD_CURVE,
    },

    singleRowCardLogout: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: settingsCardBackground,
      minHeight: 54,
      paddingVertical: 11,
      paddingHorizontal: 16,
      borderRadius: SETTINGS_CARD_RADIUS,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorderColor,
      overflow: 'hidden',
      position: 'relative',
      ...SETTINGS_CARD_CURVE,
    },

    singleRowCardLogoutPressed: {
      backgroundColor: isDark ? 'rgba(255,90,95,0.10)' : 'rgba(239,68,68,0.08)',
      borderColor: isDark ? 'rgba(255,90,95,0.28)' : 'rgba(239,68,68,0.20)',
    },

    rowTitleSingle: {
      flex: 1,
      color: primaryText,
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: Platform?.OS === 'ios' ? FONT_WEIGHT.regular : FONT_WEIGHT.medium,
      letterSpacing: Platform?.OS === 'ios' ? -0.15 : LETTER_SPACING.normal,
      marginLeft: 14,
      zIndex: 1,
      ...TEXT_METRICS,
    },

    logoutContainer: {
      marginTop: 18,
      marginBottom: 16,
      paddingHorizontal: 16,
    },
  });
};

export type SettingsStyles = ReturnType<typeof makeSettingsStyles>;

// Pre-built light and dark style tables so SettingsScreen swaps themes with zero rebuild cost.
export const SETTINGS_STYLES_BY_MODE: Record<'light' | 'dark', SettingsStyles> = {
  dark: makeSettingsStyles(GDark, 'dark'),
  light: makeSettingsStyles(GLight, 'light'),
};
