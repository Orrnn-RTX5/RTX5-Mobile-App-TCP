// =============================================================================
// FILE: styles.ts
//
// Styles for the Price Alerts screen and its alert rows. They depend on the theme and dark mode,
// so a function builds them. Groups in order: screen and top bar, banners, section titles, cards,
// form fields, segmented pills, form error, the "Set Alert" button, filter tabs & summary, row
// separators, alert rows, status badges, and the empty-state box.
// =============================================================================

import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * Builds the styles for the given theme colors and dark mode.
 */
export function makePriceAlertsStyles(T: ThemeColors, isDark: boolean) {
  const screenBg = T.bg;
  const cardBg = isDark ? T.glass2 : '#FFFFFF';
  const raisedBg = isDark ? T.glass1 : '#F8FAFC';
  const border = isDark ? T.border : '#E2E8F0';
  const divider = isDark ? T.borderSubtle : '#E2E8F0';
  const sectionText = isDark ? T.textMuted : '#94A3B8';
  const triggeredBadgeBg = isDark ? raisedBg : '#F1F5F9';

  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: screenBg },
    flex1: { flex: 1 },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 48,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: divider,
      backgroundColor: screenBg,
    },

    headerBtn: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.medium, textAlign: 'center', letterSpacing: 0.2 },

    scrollContent: { paddingTop: 8 },

    /* Banners */
    alertBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginHorizontal: 16,
      marginTop: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: isDark ? 'rgba(245,158,11,0.14)' : 'rgba(245,158,11,0.10)',
      borderColor: isDark ? 'rgba(245,158,11,0.45)' : 'rgba(217,119,6,0.35)',
    },
    alertBannerBody: { flex: 1, gap: 2 },
    alertBannerTitle: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.semibold },
    alertBannerText: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular },
    alertBannerDismiss: { padding: 4 },

    readOnlyBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: 16,
      marginTop: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: raisedBg,
    },
    readOnlyBannerText: { flex: 1, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },

    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 8,
    },

    sectionTitle: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.8,
      color: sectionText,
    },

    card: {
      backgroundColor: cardBg,
      borderRadius: 14,
      marginHorizontal: 16,
      borderWidth: 1,
      borderColor: border,
      overflow: 'hidden',
    },

    /* Form fields */
    fieldRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 13,
      paddingHorizontal: 16,
      minHeight: 52,
      gap: 10,
    },

    fieldColumnRow: {
      paddingVertical: 12,
      paddingHorizontal: 16,
      gap: 8,
    },

    fieldLabel: { fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.medium, minWidth: 80 },
    fieldInput: {
      flex: 1,
      textAlign: 'right',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    fieldInputSmall: {
      flex: 1,
      textAlign: 'right',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    conditionToggle: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', flex: 1 },
    conditionPill: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: divider,
      backgroundColor: isDark ? raisedBg : 'transparent',
    },

    conditionPillText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },

    pillWrapRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },

    compactPill: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: divider,
      backgroundColor: isDark ? raisedBg : '#F8FAFC',
    },

    compactPillText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    errorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 16,
      paddingBottom: 10,
    },

    errorText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, flex: 1 },

    createBtn: {
      margin: 12,
      borderRadius: 10,
      paddingVertical: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },

    createBtnText: { color: '#FFFFFF', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.3 },

    separator: { height: StyleSheet.hairlineWidth, backgroundColor: divider, marginLeft: 16 },

    /* Filter tabs & summary bar */
    filterBar: {
      marginHorizontal: 16,
      marginBottom: 8,
      gap: 6,
    },
    filterTabs: {
      flexDirection: 'row',
      gap: 8,
    },
    filterTab: {
      flex: 1,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: cardBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    filterTabText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },
    summaryRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
      paddingHorizontal: 4,
    },
    summaryText: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    /* Alert list rows */
    alertRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 14,
      gap: 12,
    },

    alertIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },

    alertBody: { flex: 1, gap: 3 },
    alertTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    alertSymbol: { fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.3 },
    alertCondition: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] },
    alertMessage: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular },
    alertMetaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
    alertMetaChip: {
      backgroundColor: raisedBg,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: divider,
    },
    alertMetaChipText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },
    alertTime: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'], marginTop: 2 },
    rowActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    actionIconBtn: { padding: 6 },
    deleteBtn: { padding: 6 },

    triggeredBadge: {
      backgroundColor: triggeredBadgeBg,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },

    triggeredBadgeText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? T.textDimmed : '#94A3B8',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },

    /* Empty state */
    emptyCard: {
      marginHorizontal: 16,
      paddingVertical: 32,
      alignItems: 'center',
      gap: 8,
      borderRadius: 14,
      borderWidth: isDark ? 1 : 0,
      borderColor: border,
      backgroundColor: isDark ? cardBg : 'transparent',
    },

    emptyText: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.regular, marginTop: 4 },
    emptySubText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, textAlign: 'center', paddingHorizontal: 24 },
  });
}

/**
 * The type of the built styles, so the row component can accept them.
 */
export type PriceAlertsStyles = ReturnType<typeof makePriceAlertsStyles>;
