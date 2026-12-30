// =============================================================================
// FILE: src/features/settings/SettingsScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines and pre-builds the light and dark StyleSheets (`makeSettingsStyles`
// and `SETTINGS_STYLES_BY_MODE`) for the main Settings screen, modeled on a
// clean iOS inset-grouped card design:
//   - Borderless top header & expandable search pill
//   - Large continuous-corner grouped cards (`groupCard`) separated by airy gaps
//   - Institutional active account profile header embedded at the top of Card 1
//     with a high-contrast broker emblem, account identity + environment pill,
//     structured comma-formatted live balance strip, and circular right chevron
//   - Compact 32x32 solid rounded-square icon tiles with aligned inset dividers
//   - Dedicated grouped Logout action card at the bottom
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS, TYPE } from '../../../ui/theme/typography';

// Fixed dark-mode palette tokens used across the main Settings screen surfaces and rows.
const SETTINGS_DARK_BACKGROUND = '#121212';
const SETTINGS_DARK_CARD_BACKGROUND = '#1E1E1E';
const SETTINGS_DARK_CARD_FOOTER_BACKGROUND = '#181818';
const SETTINGS_DARK_BORDER = 'rgba(255, 255, 255, 0.08)';
const SETTINGS_DARK_CARD_BORDER = 'rgba(255, 255, 255, 0.10)';
const SETTINGS_DARK_DIVIDER = 'rgba(255, 255, 255, 0.08)';
const SETTINGS_DARK_PRIMARY_TEXT = '#F8FAFC';
const SETTINGS_DARK_SECONDARY_TEXT = 'rgba(235, 235, 245, 0.56)';
const SETTINGS_DARK_DANGER = '#FF5A5F';

// Picks the dark override or light theme canvas color for the Settings screen background.
const resolveSettingsBackground = (T: ThemeColors, themeMode: 'light' | 'dark') =>
  themeMode === 'dark' ? SETTINGS_DARK_BACKGROUND : T.bg;

// Picks the dark override or light surface color for grouped Settings cards.
const resolveSettingsCardBackground = (T: ThemeColors, themeMode: 'light' | 'dark') =>
  themeMode === 'dark' ? SETTINGS_DARK_CARD_BACKGROUND : T.glass2;

// Shared modern continuous-corner squircle radius for all Settings cards.
const SETTINGS_CARD_RADIUS = 20;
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
    content: { paddingTop: 6, paddingBottom: Platform?.OS === 'ios' ? 20 : 28 },

    headerWrap: {
      backgroundColor: settingsBackground,
      zIndex: 10,
    },

    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingRight: 4,
    },

    headerSearchButton: {
      width: 32,
      height: 32,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      backgroundColor: isDark ? '#242427' : T.glass1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : T.border,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Keep Settings cards flat (hairline bordered, elevation 0) on both iOS and Android so
    // Skia does not re-tessellate four rounded 3D elevation shadows under translucent drawer scrims.
    cardShadow: {
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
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
      marginTop: 16,
    },

    // --- Standalone Theme-Native Two-Zone Active Account Card (Balance Hero Above, Identity + Switch Below) ---
    accountCard: {
      position: 'relative',
      marginHorizontal: 16,
      borderRadius: SETTINGS_CARD_RADIUS,
      borderWidth: 1,
      borderColor: isDark ? SETTINGS_DARK_CARD_BORDER : T.border,
      overflow: 'hidden',
      backgroundColor: settingsCardBackground,
      ...SETTINGS_CARD_CURVE,
    },

    accountCardMain: {
      width: '100%',
    },

    // Top-right diagonal corner ribbon matching AccountsScreen (Demo / Real / Contest / Undefined).
    accountEnvRibbon: {
      position: 'absolute',
      top: -3,
      right: -48,
      width: 130,
      height: 34,
      paddingTop: 6,
      borderTopWidth: 0,
      borderLeftWidth: 0,
      borderRightWidth: 0,
      justifyContent: 'center',
      alignItems: 'center',
      transform: [{ rotate: '45deg' }],
      zIndex: 3,
    },

    accountEnvRibbonText: {
      fontSize: FONT_SIZE.micro,
      lineHeight: LINE_HEIGHT.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.4,
      ...TEXT_METRICS,
    },

    accountCardPressed: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.035)' : 'rgba(15, 23, 42, 0.025)',
    },

    // Zone 1 (Top): Airy Centered Balance Hero with eye toggle, uppercase label, and split-decimal amount.
    accountBalanceRow: {
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      paddingTop: 22,
      paddingBottom: 20,
      paddingHorizontal: 20,
      backgroundColor: settingsCardBackground,
      minWidth: 0,
    },

    accountBalanceHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },

    accountBalanceEyeButton: {
      paddingVertical: 2,
      paddingRight: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },

    accountBalanceLabel: {
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 1.15,
      textTransform: 'uppercase',
      textAlign: 'center',
      flexShrink: 0,
      ...TEXT_METRICS,
    },

    accountBalanceValueGroup: {
      marginTop: 10,
      width: '100%',
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'center',
      gap: 6,
    },

    accBalanceValue: {
      color: primaryText,
      fontSize: FONT_SIZE.displaySm,
      lineHeight: LINE_HEIGHT.displaySm,
      fontWeight: FONT_WEIGHT.bold,
      fontVariant: TABULAR_NUMS,
      letterSpacing: LETTER_SPACING.display,
      flexShrink: 1,
      ...TEXT_METRICS,
    },

    accBalanceFraction: {
      color: isDark ? 'rgba(235, 235, 245, 0.72)' : '#4B5563',
      fontSize: FONT_SIZE.title,
      lineHeight: LINE_HEIGHT.displaySm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      letterSpacing: -0.2,
      ...TEXT_METRICS,
    },

    accBalanceCurrency: {
      color: secondaryText,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
      flexShrink: 0,
      ...TEXT_METRICS,
    },

    // Zone 2 (Bottom): Full-bleed recessed tonal strip with Logo, inline Name · Login · Server, and right chevron.
    accountTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 60,
      paddingVertical: 13,
      paddingLeft: 16,
      paddingRight: 46,
      backgroundColor: isDark ? SETTINGS_DARK_CARD_FOOTER_BACKGROUND : '#F8FAFC',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#E8EDF4',
      minWidth: 0,
    },

    accountAvatarWrap: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor: isDark ? '#26262A' : '#F1F5F9',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : '#E2E8F0',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      flexShrink: 0,
      ...SETTINGS_ICON_CURVE,
    },

    // Theme-matched broker emblem tile: soft light surface in Light Mode and rich dark surface in Dark Mode.
    accountAvatarLogoWrap: {
      backgroundColor: isDark ? '#161B26' : '#F1F5F9',
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#E2E8F0',
    },

    accountAvatarImage: {
      width: 24,
      height: 24,
    },

    accountAvatarInitials: {
      color: isDark ? '#F8FAFC' : '#1E293B',
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: 0.35,
      ...TEXT_METRICS,
    },

    accountIdentityCol: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },

    accountInlineSummary: {
      flexShrink: 1,
      ...TEXT_METRICS,
    },

    accName: {
      color: primaryText,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: -0.15,
      ...TEXT_METRICS,
    },

    accServer: {
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      letterSpacing: 0.1,
      ...TEXT_METRICS,
    },

    accCompany: {
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },

    accountChevronButton: {
      position: 'absolute',
      bottom: 0,
      right: 6,
      width: 38,
      height: 60,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 2,
    },

    accountChevronPill: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    accountChevronButtonPressed: {
      opacity: 0.6,
    },

    // Clean vertical gap separating the standalone Active Account Card from Card 1.
    accountHeaderDivider: {
      height: 16,
      backgroundColor: 'transparent',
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
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15, 23, 42, 0.04)',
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
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1,
      ...SETTINGS_ICON_CURVE,
    },

    iconBoxCustom: {
      width: 34,
      height: 34,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15, 23, 42, 0.10)',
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
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: -0.15,
      ...TEXT_METRICS,
    },

    rowSub: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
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
      position: 'relative',
    },

    singleRowCardLogoutPressed: {
      backgroundColor: isDark ? 'rgba(255,90,95,0.10)' : 'rgba(239,68,68,0.08)',
    },

    rowTitleSingle: {
      flex: 1,
      color: primaryText,
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: -0.15,
      marginLeft: 14,
      zIndex: 1,
      ...TEXT_METRICS,
    },

    logoutContainer: {
      marginTop: 0,
      marginBottom: 0,
      paddingHorizontal: 0,
    },
  });
};

export type SettingsStyles = ReturnType<typeof makeSettingsStyles>;

// Pre-built light and dark style tables so SettingsScreen swaps themes with zero rebuild cost.
export const SETTINGS_STYLES_BY_MODE: Record<'light' | 'dark', SettingsStyles> = {
  dark: makeSettingsStyles(GDark, 'dark'),
  light: makeSettingsStyles(GLight, 'light'),
};
