// =============================================================================
// FILE: src/features/settings/SettingsScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines and pre-builds the light and dark StyleSheets (`makeSettingsStyles`
// and `SETTINGS_STYLES_BY_MODE`) for the main Settings screen, including the
// top header bar, active account summary card, quick metric tiles, grouped
// setting rows, badges, and the Logout button card.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, TABULAR_NUMS, TEXT_METRICS, TYPE } from '../../../ui/theme/typography';

// Fixed dark-mode palette tokens used across the main Settings screen surfaces and rows.
const SETTINGS_DARK_BACKGROUND = '#121212';
const SETTINGS_DARK_CARD_BACKGROUND = '#1E1E1E';
const SETTINGS_DARK_ICON_BOX_BACKGROUND = '#1E1E1E';
const SETTINGS_DARK_BORDER = 'rgba(255,255,255,0.10)';
const SETTINGS_DARK_DIVIDER = 'rgba(255,255,255,0.08)';
const SETTINGS_DARK_PRIMARY_TEXT = '#FFFFFF';
const SETTINGS_DARK_SECONDARY_TEXT = 'rgba(235,235,245,0.62)';
const SETTINGS_DARK_MUTED_TEXT = 'rgba(235,235,245,0.54)';
const SETTINGS_DARK_ACCENT = '#347DFF';
const SETTINGS_DARK_DANGER = '#FF5A5F';
const SETTINGS_DARK_SHADOW = '#000000';

// Picks the dark override or light theme canvas color for the Settings screen background.
const resolveSettingsBackground = (T: ThemeColors, themeMode: 'light' | 'dark') =>
  themeMode === 'dark' ? SETTINGS_DARK_BACKGROUND : T.bg;

// Picks the dark override or light glass surface color for grouped Settings cards.
const resolveSettingsCardBackground = (T: ThemeColors, themeMode: 'light' | 'dark') =>
  themeMode === 'dark' ? SETTINGS_DARK_CARD_BACKGROUND : T.glass2;

// Builds the complete light or dark StyleSheet for SettingsScreen and SettingRow.
export const makeSettingsStyles = (T: ThemeColors, themeMode: 'light' | 'dark') => {
  const settingsBackground = resolveSettingsBackground(T, themeMode);
  const settingsCardBackground = resolveSettingsCardBackground(T, themeMode);

  return StyleSheet.create({
  // --- Screen Shell, Search Bar & Card Elevation ---
  screen: { flex: 1, backgroundColor: settingsBackground },
  container: { flex: 1, backgroundColor: settingsBackground },
  content: { paddingBottom: Platform?.OS === 'ios' ? 0 : 20 },

  headerWrap: {
    backgroundColor: settingsBackground,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: themeMode === 'dark' ? SETTINGS_DARK_DIVIDER : 'rgba(0,0,0,0.06)',
    zIndex: 10,
  },

  searchBarWrap: { paddingHorizontal: 16, paddingBottom: 12 },
  searchBar: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, height: 44, width: '100%', gap: 10,
  },

  cardShadow: Platform?.OS === 'ios'
    ? {
        shadowOpacity: 0,
        shadowRadius: 0,
        elevation: themeMode === 'light' ? 0 : 4,
      }
    : {
        shadowColor: themeMode === 'light' ? '#0F172A' : SETTINGS_DARK_SHADOW,
        shadowOffset: { width: 0, height: themeMode === 'light' ? 8 : 6 },
        shadowOpacity: themeMode === 'light' ? 0.04 : 0.22,
        shadowRadius: themeMode === 'light' ? 24 : 16,
        elevation: themeMode === 'light' ? 0 : 4,
      },

  // --- Top Header Bar ---
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12,
  },

  menuBtn: {
    width: 40, height: 40, borderRadius: 10,
    backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_ICON_BOX_BACKGROUND : T.glass1,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: themeMode === 'dark' ? SETTINGS_DARK_BORDER : T.borderMedium,
  },

  headerCenter: { flex: 1, alignItems: 'center' },
  headerTitle: { color: themeMode === 'dark' ? SETTINGS_DARK_PRIMARY_TEXT : T.text, ...TYPE.screenTitle },
  headerSub: { color: themeMode === 'dark' ? SETTINGS_DARK_SECONDARY_TEXT : T.textSub, ...TYPE.bodyCompact, marginTop: 2 },
  searchBtn: {
    width: 40, height: 40, borderRadius: 10,
    backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_ICON_BOX_BACKGROUND : T.glass1,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: themeMode === 'dark' ? SETTINGS_DARK_BORDER : T.borderMedium,
  },

  // --- Active Trading Account Summary Card & Environment Ribbon ---
  accountCard: {
    marginHorizontal: 16, marginTop: 12, borderRadius: themeMode === 'dark' ? 22 : 20, padding: 20,
    borderWidth: 1, borderColor: themeMode === 'light' ? 'rgba(79,70,229,0.1)' : SETTINGS_DARK_BORDER,
    overflow: 'hidden', position: 'relative',
    ...(Platform?.OS === 'ios'
      ? { shadowOpacity: 0, shadowRadius: 0 }
      : {
          shadowColor: themeMode === 'light' ? '#4F46E5' : SETTINGS_DARK_SHADOW,
          shadowOffset: { width: 0, height: 12 }, shadowOpacity: themeMode === 'light' ? 0.15 : 0.24,
          shadowRadius: themeMode === 'light' ? 32 : 18,
        }),
    elevation: themeMode === 'light' ? 8 : 5,
  },

  cardBubbleLeft: {
    position: 'absolute', top: -70, left: -20, width: 220, height: 220,
    borderRadius: 110, opacity: themeMode === 'light' ? 0.15 : 0,
  },

  cardBubbleRight: {
    position: 'absolute', top: -80, right: -60, width: 200, height: 200,
    borderRadius: 100, opacity: themeMode === 'light' ? 0.15 : 0,
  },

  ribbonContainer: {
    position: 'absolute', top: -2, right: -54, width: 140, height: 38,
    justifyContent: 'center', alignItems: 'center', paddingTop: 8,
    transform: [{ rotate: '45deg' }], zIndex: 10,
    shadowColor: themeMode === 'light' ? 'transparent' : '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: themeMode === 'light' ? 0 : 0.3,
    shadowRadius: 4,
    elevation: themeMode === 'light' ? 0 : 4,
  },

  ribbonText: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: LETTER_SPACING.caps, ...TEXT_METRICS },

  accTopRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 20, gap: 12, paddingRight: 56,
  },

  accEmail: {
    flexShrink: 1,
    color: themeMode === 'light' ? 'rgba(255,255,255,0.9)' : SETTINGS_DARK_SECONDARY_TEXT,
    fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, letterSpacing: 0.1, ...TEXT_METRICS,
  },

  accName: { color: themeMode === 'light' ? '#FFF' : SETTINGS_DARK_PRIMARY_TEXT, ...TYPE.kpi, marginBottom: 6 },
  accBalance: { color: themeMode === 'dark' ? SETTINGS_DARK_ACCENT : '#3b82f6', ...TYPE.kpi },
  accCurrency: { fontSize: FONT_SIZE.hero, fontWeight: FONT_WEIGHT.semibold, color: themeMode === 'dark' ? SETTINGS_DARK_ACCENT : '#3b82f6', ...TEXT_METRICS },

  accDivider: { height: 1, backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_DIVIDER : 'rgba(255,255,255,0.08)', marginTop: 20, marginBottom: 16 },

  accDetailsWrap: { marginBottom: 16 },
  accCompany: { color: themeMode === 'light' ? 'rgba(255,255,255,0.9)' : SETTINGS_DARK_SECONDARY_TEXT, ...TYPE.cardTitle, marginBottom: 4 },
  accServer: { color: themeMode === 'dark' ? SETTINGS_DARK_MUTED_TEXT : T.textMuted, ...TYPE.caption, letterSpacing: 0.1 },
  accServerRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 2, gap: 12 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_ICON_BOX_BACKGROUND : 'rgba(255,255,255,0.05)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, gap: 5, borderWidth: 1, borderColor: themeMode === 'dark' ? SETTINGS_DARK_BORDER : 'rgba(255,255,255,0.1)' },
  chipText: { color: T.textSub, flexShrink: 1, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, ...TEXT_METRICS },

  // --- Quick Action Metric Tiles ---
  metricsRow: { flexDirection: 'row', gap: 10, marginHorizontal: 16, marginTop: 14 },
  metricBlock: {
    flex: 1, backgroundColor: settingsCardBackground, borderRadius: themeMode === 'dark' ? 22 : 16,
    paddingVertical: 6, paddingHorizontal: 6,
    borderWidth: 1, borderColor: themeMode === 'dark' ? SETTINGS_DARK_BORDER : T.border, overflow: 'hidden',
    position: 'relative', gap: 2,
  },

  metricTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metricBlockActive: {
    borderColor: T.trading.buy.primary, backgroundColor: settingsCardBackground,
    ...(Platform?.OS === 'ios'
      ? { shadowOpacity: 0, shadowRadius: 0 }
      : {
          shadowColor: T.trading.buy.primary, shadowOffset: { width: 0, height: 0 },
          shadowOpacity: 0.15, shadowRadius: 16,
        }),
    elevation: themeMode === 'light' ? 0 : 6,
  },

  metricIconCircle: {
    width: 32, height: 32, borderRadius: 16,
    backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_ICON_BOX_BACKGROUND : T.glass1,
    borderWidth: 1, borderColor: themeMode === 'dark' ? SETTINGS_DARK_BORDER : T.border,
    alignItems: 'center', justifyContent: 'center',
  },

  metricIconCircleActive: {
    backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_ICON_BOX_BACKGROUND : 'rgba(59, 130, 246, 0.15)',
    borderColor: themeMode === 'dark' ? SETTINGS_DARK_ACCENT : 'rgba(59, 130, 246, 0.3)',
  },

  metricLabel: { flexShrink: 1, color: themeMode === 'dark' ? SETTINGS_DARK_SECONDARY_TEXT : T.textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, letterSpacing: LETTER_SPACING.normal, ...TEXT_METRICS },
  metricValue: {
    color: themeMode === 'dark' ? SETTINGS_DARK_PRIMARY_TEXT : T.text, ...TYPE.kpiCompact, textAlign: 'center',
  },

  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, height: 34 },
  toggleText: { color: themeMode === 'dark' ? SETTINGS_DARK_PRIMARY_TEXT : T.text, ...TYPE.rowTitle },

  // --- Grouped Setting Rows, Badges & Logout Button ---
  sectionTitle: { color: themeMode === 'dark' ? SETTINGS_DARK_MUTED_TEXT : T.textMuted, ...TYPE.overline, marginLeft: 20, marginTop: 28, marginBottom: 8 },
  singleRowCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: settingsCardBackground, marginHorizontal: 16, padding: 16, borderRadius: themeMode === 'dark' ? 22 : 16, borderWidth: 1, borderColor: themeMode === 'light' ? 'rgba(0,0,0,0.03)' : SETTINGS_DARK_BORDER, overflow: 'hidden', position: 'relative' },
  singleRowCardPressed: { backgroundColor: themeMode === 'dark' ? '#252525' : 'rgba(29, 78, 216, 0.06)', borderColor: themeMode === 'dark' ? 'rgba(52,125,255,0.26)' : 'rgba(29,78,216,0.18)' },
  singleRowCardLogout: { flexDirection: 'row', alignItems: 'center', backgroundColor: settingsCardBackground, padding: 16, borderRadius: themeMode === 'dark' ? 22 : 16, borderWidth: 1, borderColor: themeMode === 'light' ? 'rgba(0,0,0,0.03)' : SETTINGS_DARK_BORDER, overflow: 'hidden', position: 'relative' },
  singleRowCardLogoutPressed: { backgroundColor: themeMode === 'dark' ? 'rgba(255,90,95,0.10)' : 'rgba(239,68,68,0.08)', borderColor: themeMode === 'dark' ? 'rgba(255,90,95,0.28)' : 'rgba(239,68,68,0.20)' },
  rowTitleSingle: { flex: 1, color: themeMode === 'dark' ? SETTINGS_DARK_PRIMARY_TEXT : T.text, ...TYPE.rowTitle, marginLeft: 16, zIndex: 1 },

  groupCard: { backgroundColor: settingsCardBackground, marginHorizontal: 16, borderRadius: themeMode === 'dark' ? 22 : 16, borderWidth: 1, borderColor: themeMode === 'light' ? 'rgba(0,0,0,0.03)' : SETTINGS_DARK_BORDER, overflow: 'hidden', position: 'relative' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, zIndex: 1 },
  rowPressed: { backgroundColor: themeMode === 'dark' ? 'rgba(255,255,255,0.045)' : 'rgba(29,78,216,0.055)' },
  dividerInner: { height: 1, backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_DIVIDER : T.borderMedium, marginLeft: 72, zIndex: 1 },

  iconBox: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  iconBoxTint: themeMode === 'dark' ? { backgroundColor: SETTINGS_DARK_ICON_BOX_BACKGROUND } : {},
  rowTextWrap: { flex: 1, marginLeft: 14, zIndex: 1 },
  rowTitle: { color: themeMode === 'dark' ? SETTINGS_DARK_PRIMARY_TEXT : T.text, ...TYPE.rowTitle },
  rowSub: { color: themeMode === 'dark' ? SETTINGS_DARK_SECONDARY_TEXT : T.textMuted, ...TYPE.caption, marginTop: 2 },
  rowRight: { flexDirection: 'row', alignItems: 'center', zIndex: 1 },
  badge: { backgroundColor: themeMode === 'dark' ? SETTINGS_DARK_DANGER : '#dc2626', minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, marginRight: 10 },
  badgeText: { color: '#fff', ...TYPE.badge, fontVariant: TABULAR_NUMS },

  radialHighlight: {
    position: 'absolute', top: -50, right: -50, width: 150, height: 150,
    backgroundColor: T.trading.buy.primary, borderRadius: 75, opacity: 0.05,
  },

  logoutContainer: { marginTop: 24, marginBottom: 24, paddingHorizontal: 16 },
  });
};

export type SettingsStyles = ReturnType<typeof makeSettingsStyles>;

// Pre-built light and dark style tables so SettingsScreen swaps themes with zero rebuild cost.
export const SETTINGS_STYLES_BY_MODE: Record<'light' | 'dark', SettingsStyles> = {
  dark: makeSettingsStyles(GDark, 'dark'),
  light: makeSettingsStyles(GLight, 'light'),
};
