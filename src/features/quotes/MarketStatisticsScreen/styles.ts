// =============================================================================
// FILE: styles.ts
//
// What this file does:
// All the styles (sizes, colors, spacing) of the Market Statistics screen. One function builds
// them for the current theme (dark or light).
//
// The styles follow the screen from top to bottom:
// - Page and top bar.
// - Main card: symbol row, status chip, BID/ASK price band, change strip.
// - Section panels (Session Statistics, Market Overview): header, table rows, 2-column grid.
// - Day Range panel: values and the bar with its knob.
// - Market Sentiment panel: the buyers/sellers bar.
//
// Used by: MarketStatisticsScreen.tsx.
// =============================================================================

// React Native's style helper and the theme color type.
import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * Builds all styles for a theme. T = the theme colors, isDark = dark mode on.
 */
export function makeMarketStatisticsStyles(T: ThemeColors, isDark: boolean) {
  // Page background.
  // Dark theme matches the app palette: #121212 canvas + #1E1E1E cards.
  const pageBg = isDark ? '#121212' : T.bg;

  // Card background, normal and soft border colors, and the slightly darker band color.
  const panelBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)';
  const subtleBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)';
  const mutedPanel = isDark ? '#1E1E1E' : '#F8FAFC';

  return StyleSheet.create({
    // Whole screen.
    root: {
      flex: 1,
      backgroundColor: pageBg,
    },

    // Top bar background with a thin line at the bottom.
    headerContainer: {
      backgroundColor: panelBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: borderColor,
    },

    // Top bar row: back button, title, spacer.
    headerRow: {
      minHeight: 58,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      gap: 10,
    },

    // Back button box.
    backButton: {
      width: 42,
      height: 42,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Middle part that holds the title.
    headerCenter: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
    },

    // Title text.
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Empty box as big as the back button, so the title stays centered.
    headerRightSpacer: {
      width: 42,
      height: 42,
    },

    // Scroll area background.
    scrollView: {
      flex: 1,
      backgroundColor: pageBg,
    },

    // Space around the content and a 12-point gap between panels.
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 14,
      gap: 12,
    },

    // Main card: rounded, bordered, with a soft shadow (elevation is the Android shadow).
    heroPanel: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: panelBg,
      overflow: 'hidden',

      // Shadow: a bit stronger and wider in dark mode.
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },

    // Symbol row inside the main card.
    instrumentRow: {
      minHeight: 88,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 12,
    },

    // Square icon box with a light blue tint.
    symbolMark: {
      width: 42,
      height: 42,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.12)' : 'rgba(37,99,235,0.08)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.22)' : 'rgba(37,99,235,0.12)',
    },

    // Text column next to the icon; it may shrink so long names are cut instead of pushing the
    // chip away.
    instrumentCopy: {
      flex: 1,
      minWidth: 0,
    },

    // Symbol text (big and bold).
    symbolText: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    // Full instrument name.
    instrumentName: {
      marginTop: 2,
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Small grey upper-case "Category / Sector" line.
    instrumentDescriptor: {
      marginTop: 3,
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // Status chip (pill shape).
    marketChip: {
      minHeight: 30,
      borderRadius: 15,
      borderWidth: 1,
      paddingHorizontal: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
    },

    // Small round dot in the chip.
    marketDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },

    // Chip text.
    marketChipText: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // BID/ASK band with lines above and below.
    quoteBand: {
      flexDirection: 'row',
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: subtleBorder,
      backgroundColor: mutedPanel,
    },

    // One side of the band (BID or ASK).
    quoteSide: {
      flex: 1,
      minWidth: 0,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },

    // Thin line between the two sides.
    quoteDivider: {
      width: 1,
      backgroundColor: subtleBorder,
    },

    // Row with the BID/ASK label and its arrow.
    quoteLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginBottom: 4,
    },

    // BID/ASK label text.
    quoteLabel: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
    },

    // Big price text; tabular digits keep every digit the same width so the price does not jump.
    quoteValue: {
      color: T.text,
      fontSize: FONT_SIZE.hero,
      fontWeight: FONT_WEIGHT.bold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // Small "Low ... / High ..." line under each price; it wraps to a new line when too long.
    quoteMetaRow: {
      marginTop: 7,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 4,
    },

    // Small grey upper-case "LOW"/"HIGH" labels.
    quoteMetaLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // Low/high values.
    quoteMetaValue: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // The faded "/" between low and high.
    quoteMetaDivider: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      opacity: 0.6,
    },

    // Strip with Net Change, Points and Range Position.
    changeStrip: {
      minHeight: 58,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 10,
    },

    // One item of the strip; all items share the width equally.
    changeItem: {
      flex: 1,
      minWidth: 0,
    },

    // Thin vertical line between strip items.
    changeDivider: {
      width: StyleSheet.hairlineWidth,
      alignSelf: 'stretch',
      backgroundColor: subtleBorder,
    },

    // Small grey upper-case label of a strip item.
    changeLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // Value of a strip item.
    changeValue: {
      marginTop: 3,
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // Section panel card (Session Statistics, Market Overview), same look as the main card.
    sectionPanel: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: panelBg,
      overflow: 'hidden',

      // Same soft shadow as the main card.
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },

    // Panel header row with a line below.
    sectionHeader: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: subtleBorder,
      gap: 12,
    },

    // Icon box and title on the left of the header.
    sectionTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      minWidth: 0,
      flex: 1,
    },

    // Small icon box with a light blue tint.
    sectionIconBox: {
      width: 28,
      height: 28,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.10)' : 'rgba(37,99,235,0.07)',
    },

    // Upper-case panel title.
    sectionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },

    // Small grey text on the right of the header (for example "Realtime").
    sectionMeta: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // One statistics row: label on the left, value on the right.
    statRow: {
      minHeight: 50,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 16,
    },

    // Thin line below every row except the last.
    statRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: subtleBorder,
    },

    // Left part of a row: marker and label.
    statLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
      minWidth: 0,
    },

    // Small round colored marker.
    rowMarker: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
    },

    // Row label text.
    statLabel: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Row value: right-aligned, at most about half the row wide.
    statValue: {
      maxWidth: '52%',
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
      letterSpacing: 0,
    },

    // Market Overview grid: cells wrap into rows.
    overviewGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
    },

    // One cell, half the width, so there are two per row.
    overviewCell: {
      width: '50%',
      minHeight: 74,
      paddingHorizontal: 14,
      paddingVertical: 12,
      justifyContent: 'center',
    },

    // Thin line on the right of cells in the left column.
    overviewCellRightBorder: {
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: subtleBorder,
    },

    // Thin line below cells that are not in the last row.
    overviewCellBottomBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: subtleBorder,
    },

    // Icon and label row in a cell.
    overviewLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 7,
    },

    // Small grey upper-case cell label.
    overviewLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textTransform: 'uppercase',
    },

    // Cell value with equal-width digits.
    overviewValue: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // Day Range panel card.
    rangePanel: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: panelBg,
      paddingBottom: 18,
      overflow: 'hidden',

      // Same soft shadow as the other panels.
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },

    // Row with the low, current and high values.
    rangeValueRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 14,
      gap: 10,
    },

    // One value block (low, current or high).
    rangeValueBlock: {
      flex: 1,
      minWidth: 0,
    },

    // The middle block is centered.
    rangeValueBlockCenter: {
      alignItems: 'center',
    },

    // The right block is right-aligned.
    rangeValueBlockRight: {
      alignItems: 'flex-end',
    },

    // Small grey upper-case label above each value.
    rangeLabelSmall: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textTransform: 'uppercase',
      marginBottom: 5,
    },

    // The value under each label.
    rangeLabelValue: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // The range bar track.
    rangeTrack: {
      marginHorizontal: 18,
      height: 6,
      borderRadius: 3,
      backgroundColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)',
      position: 'relative',
    },

    // Colored fill from the left edge.
    rangeFill: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      borderRadius: 3,
    },

    // Round knob at the price position, centered on it, with a small shadow.
    rangeKnob: {
      position: 'absolute',
      top: -6,
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 3,
      marginLeft: -9,
      backgroundColor: panelBg,

      // Small shadow under the knob.
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.16,
      shadowRadius: 4,
      elevation: 2,
    },

    // Market Sentiment panel card.
    sentimentPanel: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: panelBg,
      paddingBottom: 16,
      overflow: 'hidden',

      // Same soft shadow as the other panels.
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },

    // Row with the two percents and the bar.
    sentimentBarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 16,
    },

    // Percent text with a fixed width so the bar does not move when the numbers change.
    sentimentPct: {
      width: 44,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // The bar track holding the green and red parts next to each other.
    sentimentTrack: {
      flex: 1,
      height: 8,
      borderRadius: 4,
      flexDirection: 'row',
      overflow: 'hidden',
      backgroundColor: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)',
    },

    // Green buyers part and red sellers part; their widths are set on the screen.
    sentimentFillLeft: {
      height: 8,
    },

    sentimentFillRight: {
      height: 8,
    },

    // Row for the BUYERS / SELLERS labels, pushed in to sit under the bar.
    sentimentLabels: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 8,
      paddingHorizontal: 62,
    },

    // BUYERS / SELLERS label text.
    sentimentLabel: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0.4,
    },
  });
}
