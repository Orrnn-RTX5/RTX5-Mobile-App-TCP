// =============================================================================
// FILE: src/features/trade/TradeScreen/styles.ts
//
// What this file does in the UI (in simple words):
// Defines and caches the Light and Dark React Native StyleSheet rules for the
// Trade screen (`TradeScreen.tsx` and `SummaryHeader.tsx`), including:
//
// 1. Screen & Scrollable FlatList Layout (`screen`, `list`, `listContent`):
//    Ensures the FlatList (`flex: 1, minHeight: 0`) and its content container
//    (`flexGrow: 1, paddingBottom: 96`) always scroll smoothly from top to bottom
//    without clipping the last card behind the bottom tab bar.
// 2. Pinned Floating P/L Card & Scrolling Account Breakdown (`summaryBlock`,
//    `summaryBlockFused`, `summaryDetailsCard`, `summaryDetailsCardScrolling`):
//    Fuses the pinned Floating Profit/Loss headline card seamlessly with the
//    scrolling Balance/Equity/Margin card below it using a negative top-margin
//    bleed (`TRADE_SUMMARY_OVERSCROLL_BLEED = 96`) and zero tap shadows.
// 3. Section Switcher & Bulk Action Bar (`positionsHeader`, `sectionSwitcher`,
//    `sectionTab`, `sectionTabActive`, `bulkButton`):
//    Segmented tab bar switching between "Positions" and "Pending Orders" plus
//    the "Bulk" operations button.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { spacing } from '../../../ui/theme/index';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';

// Institutional dark-mode surface tokens matching the Settings & History screens.
const SETTINGS_DARK_BACKGROUND = '#121212';
const SETTINGS_DARK_CARD_BACKGROUND = '#1E1E1E';

/**
 * The account details card is the first thing in the positions FlatList header, so
 * its top edge sits exactly on the list's clip boundary — flush against the pinned
 * Floating P/L card. Fractional scroll offsets during a fast fling, and top-edge
 * overscroll, momentarily pull it clear of that boundary and expose screen
 * background as a hairline seam. The card is pulled up by this much and padded
 * straight back down, so whatever peeks past the clip edge is card background and
 * side borders instead of a gap. Net content height is unchanged.
 */
const TRADE_SUMMARY_OVERSCROLL_BLEED = 96;

// Builds the full set of visual styles for the Trade tab using the active theme colors.
function createTradeScreenStyles(T: ThemeColors, isDark: boolean) {
  const screenBg = isDark ? SETTINGS_DARK_BACKGROUND : T.bg;
  const cardBg = isDark ? SETTINGS_DARK_CARD_BACKGROUND : T.glass2;

  return StyleSheet.create({
    // --- Screen & Scrollable List Layout ---

    // Full-height screen container.
    screen: { flex: 1, minHeight: 0, backgroundColor: screenBg },

    // Keep the details card's negative-margin bleed inside the scrolling list.
    // `minHeight: 0` ensures the flex child FlatList shrinks to viewport height so vertical scrolling always works.
    list: { flex: 1, minHeight: 0, backgroundColor: screenBg, overflow: 'hidden', zIndex: 0 },

    // `flexGrow: 1` allows touch-scrolling even when few items are open; extra iOS bottom room clears the floating Liquid Glass tab bar.
    listContent: { flexGrow: 1, paddingBottom: Platform?.OS === 'ios' ? 116 : 96 },

    // --- Live Market Feed Health Banner (stale or offline quote warning) ---

    marketDataBanner: {
      marginHorizontal: spacing.md,
      marginTop: spacing.sm,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },

    marketDataBannerCritical: {
      backgroundColor: 'rgba(239,68,68,0.10)',
      borderColor: 'rgba(239,68,68,0.50)',
    },

    marketDataBannerWarning: {
      backgroundColor: 'rgba(245,158,11,0.10)',
      borderColor: 'rgba(245,158,11,0.50)',
    },

    marketDataBannerCopy: { flex: 1, minWidth: 0 },
    marketDataBannerTitle: { fontSize: 13, fontWeight: '700' },
    marketDataBannerReason: { marginTop: 2, fontSize: 11, fontWeight: '500' },
    marketDataBannerLastSuccess: {
      marginTop: 2,
      fontSize: 10,
      fontWeight: '400',
    },

    marketDataRetry: {
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: 'rgba(245,158,11,0.65)',
    },

    marketDataRetryText: { color: '#F59E0B', fontSize: 11, fontWeight: '700' },

    // --- Pinned Floating P/L & Collapsible Account Breakdown Card ---

    /** Applied to the pinned Floating P/L card only while the account details are
     *  expanded: it drops its own bottom edge and rounding so the scrolling details
     *  card below reads as one continuous card. The divider is drawn by `summaryTop`. */
    summaryBlockFused: {
      borderBottomWidth: 0,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
    },

    /** Account details card — same shell as `summaryBlock`, but it lives inside the
     *  positions FlatList header so it scrolls away under the pinned Floating P/L
     *  card. See TRADE_SUMMARY_OVERSCROLL_BLEED for the negative top margin. */
    summaryDetailsCard: {
      marginTop: -TRADE_SUMMARY_OVERSCROLL_BLEED,
      paddingTop: TRADE_SUMMARY_OVERSCROLL_BLEED,
      marginHorizontal: spacing.md,
      borderRadius: 16,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: T.border,
      borderTopWidth: 0,
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      shadowColor: 'transparent',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
      overflow: 'hidden',
    },

    summaryDetailsCardScrolling: { marginTop: 0, paddingTop: 0 },
    summaryDetailsCardStandalone: {
      marginTop: spacing.md,
      paddingTop: 0,
      borderTopWidth: 1,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
    },
    summaryBlock: {
      marginTop: spacing.md,
      marginHorizontal: spacing.md,
      borderRadius: 16,
      backgroundColor: cardBg,
      borderWidth: 1,

      // RN 0.81 Android turns a removed edge-width override into NaN, which
      // clips out this card's children. Keep it numeric in both toggle states.
      borderBottomWidth: 1,
      borderColor: T.border,
      shadowColor: 'transparent',
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0,
      shadowRadius: 0,

      // Keep zero elevation shadow so tapping the summary card never flashes a shadow box.
      elevation: 0,
      zIndex: 1,
      overflow: 'hidden',
    },

    summaryTop: {
      // Keep the headline toggle easy to tap in both visibility states.
      minHeight: 56,

      // Reset the expanded divider explicitly instead of unsetting its width.
      borderBottomWidth: 0,
      paddingHorizontal: spacing.md,
      paddingVertical: 14,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: 'transparent',
    },

    summaryHeadlineRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      width: '100%',
      gap: 12,
    },

    summaryHeadlineLabel: {
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0,
      textTransform: 'uppercase',
      minWidth: 0,
      flex: 1,
      flexShrink: 1,
    },

    summaryHeadlineRight: {
      minWidth: 0,
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 8,
    },

    summaryHeadlineValue: {
      fontSize: 23,
      fontWeight: '700',
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
      minWidth: 0,
      flexShrink: 1,
    },

    // --- Account Balance, Equity, Margin & Free Margin Metric Rows ---

    summaryMetricRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      minHeight: 20,
      flexWrap: 'wrap',
      columnGap: 8,
      rowGap: 4,
    },

    summaryMetricLabel: {
      fontSize: 11,
      lineHeight: 18,
      fontWeight: '600',
      letterSpacing: 0,
      textTransform: 'uppercase',
      maxWidth: '100%',
      flexShrink: 1,
    },

    summaryMetricCurrency: {
      fontSize: 10,
      fontWeight: '600',
    },

    summaryMetricValue: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
      letterSpacing: 0,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
      maxWidth: '100%',
      flexShrink: 1,
    },

    summaryLabel: {
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // Large Floating P/L figure with profit (green/blue) and loss (red) color tokens.
    floating: {
      fontSize: 24,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
      marginTop: 2,
    },

    floatingPositive: { color: T.up },
    floatingNegative: { color: T.down },
    summaryHint: {
      marginTop: 4,
      fontSize: 12,
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
    },

    // Container for the vertical metric stack and the two-column metrics grid below it.
    summaryMetrics: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 14, gap: 7 },
    metricsCard: {
      borderTopWidth: 1,
      borderColor: T.borderSubtle,
      backgroundColor: cardBg,
      overflow: 'hidden',
    },

    gridRow: { flexDirection: 'row' },
    gridCol: {
      flex: 1,
      minWidth: 0,
      flexWrap: 'wrap',
      gap: 4,
      paddingVertical: 10,
      paddingHorizontal: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },

    gridLabel: { maxWidth: '100%', flexShrink: 1, fontSize: 12, fontWeight: '500' },
    gridValue: {
      maxWidth: '100%',
      flexShrink: 1,
      fontSize: 13,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // --- Positions / Pending Orders Section Switcher & Bulk Operations Bar ---

    positionsHeader: {
      marginTop: spacing.md,
      marginHorizontal: spacing.md,
      paddingVertical: 8,
      paddingHorizontal: 2,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderBottomWidth: 1,
    },

    sectionSwitcher: {
      flex: 1,
      minWidth: 0,
      padding: 3,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: isDark ? '#181A20' : T.glass1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    // Individual tab pills ("Positions" / "Pending Orders") and count badges inside the switcher.
    sectionTab: {
      flex: 1,
      minWidth: 0,
      minHeight: 34,
      paddingHorizontal: 8,
      paddingVertical: 6,
      borderRadius: 9,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
    },

    sectionTabActive: {
      backgroundColor: isDark ? '#262932' : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.10)' : T.border,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.22 : 0.06,
      shadowRadius: 6,
      elevation: 2,
    },

    sectionTabText: {
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0,
      flexShrink: 1,
    },

    sectionBadge: {
      minWidth: 20,
      height: 18,
      paddingHorizontal: 5,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
    },

    sectionBadgeText: {
      fontSize: 10.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },

    // Left header group (title + total P/L badge) and the pill-shaped Bulk action button.
    positionsHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
      minWidth: 0,
      flexShrink: 1,
    },

    positionsTitleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
    totalPnlBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
    },

    totalPnlText: {
      fontSize: 12,
      fontWeight: '700',
      fontVariant: ['tabular-nums'] as any,
    },

    positionsTitle: { fontSize: 19, fontWeight: '600', letterSpacing: 0 },
    positionsMeta: { marginTop: 2, fontSize: 13, fontWeight: '500' },
    bulkButton: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      minHeight: 34,
      borderRadius: 999,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },

    /* Empty state shown when there are no open positions or pending orders */
    emptyState: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 60,
    },

    emptyTitle: { fontSize: 16, fontWeight: '600', marginTop: 12 },
    emptySub: { fontSize: 13, fontWeight: '500', marginTop: 4 },

    // Label inside the pill-shaped "Bulk" button for closing or cancelling many trades at once.
    bulkButtonText: {
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // --- One-Click Trading Status Banner ---

    oneClick: {
      marginTop: spacing.lg,
      marginHorizontal: spacing.md,
      paddingVertical: 12,
      paddingHorizontal: spacing.md,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 8 },
      shadowOpacity: isDark ? 0.08 : 0.08,
      shadowRadius: isDark ? 16 : 24,
      elevation: 4,
    },

    oneClickTitle: { fontSize: 15, fontWeight: '700' },
    oneClickSub: { fontSize: 12, fontWeight: '500', marginTop: 2 },
    statusPill: {
      paddingHorizontal: 11,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
    },

    statusPillText: { fontSize: 10, fontWeight: '600', letterSpacing: 0 },

    /* Top Navigation Header & Primary New Order Button */
    headerGrad: { paddingBottom: 0 },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 12,
    },

    menuBtn: {
      width: 40,
      height: 40,
      borderRadius: 10,
      backgroundColor: T.glass1,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: T.border,
    },

    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    headerIconBtn: {
      width: 40,
      height: 40,
      borderRadius: 10,
      backgroundColor: T.glass1,
      borderWidth: 1,
      borderColor: T.border,
      alignItems: 'center',
      justifyContent: 'center',
    },

    newOrderHeaderBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: '#2563EB',
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      shadowColor: '#2563EB',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.35,
      shadowRadius: 6,
      elevation: 5,
    },

    newOrderHeaderBtnPressed: { backgroundColor: '#1D4ED8' },
    newOrderHeaderText: { color: '#fff', fontSize: 12, fontWeight: '700' },

    /* Floating Profit/Loss Headline & Trend Badge */
    plSection: { flex: 1 },
    floatingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 2,
    },

    trendBadge: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
    },

    trendUp: { backgroundColor: T.upGlow },
    trendDown: { backgroundColor: 'rgba(248,113,113,0.1)' },
    plMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },

    /* Quick Balance & Equity Readout */
    balanceQuick: { alignItems: 'flex-end', justifyContent: 'center' },
    balanceQuickLabel: {
      fontSize: 11,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0,
      marginBottom: 2,
    },

    balanceQuickValue: {
      fontSize: 24,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
      marginTop: 2,
    },

    balanceQuickCurrency: { fontSize: 13, fontWeight: '600', marginBottom: 8 },
    equityRow: { flexDirection: 'row', alignItems: 'center' },
    equityLabel: { fontSize: 12, fontWeight: '600' },
    equityValue: {
      fontSize: 14,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },

    /* Net Currency Exposure Breakdown Card */
    exposureSection: {
      marginTop: spacing.md,
      marginHorizontal: spacing.md,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: T.border,
      padding: spacing.md,
      backgroundColor: cardBg,
      shadowColor: isDark ? '#000' : '#64748B',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: isDark ? 0.3 : 0.08,
      shadowRadius: 24,
      elevation: 4,
    },

    exposureHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },

    exposureSectionTitle: {
      fontSize: 11,
      fontWeight: '600',
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    exposureCount: { fontSize: 11, fontWeight: '600' },
    exposureRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 5,
    },

    exposureSymbol: { width: 50, fontSize: 12, fontWeight: '700' },
    exposureBarWrap: {
      flex: 1,
      height: 10,
      borderRadius: 5,
      marginHorizontal: 8,
      overflow: 'hidden',
      justifyContent: 'center',
    },

    exposureBar: { height: 10, borderRadius: 5 },
    exposureNet: {
      width: 80,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
  });
}

// Pre-built light and dark style tables so the Trade tab does not rebuild styles on every render.
const DARK_TRADE_SCREEN_STYLES = createTradeScreenStyles(GDark, true);
const LIGHT_TRADE_SCREEN_STYLES = createTradeScreenStyles(GLight, false);

// Returns a cached style sheet for the standard light/dark themes, or builds one for custom palettes.
export function makeTradeScreenStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_TRADE_SCREEN_STYLES;
  if (T === GLight && !isDark) return LIGHT_TRADE_SCREEN_STYLES;
  return createTradeScreenStyles(T, isDark);
}

export type TradeScreenStyles = ReturnType<typeof makeTradeScreenStyles>;
