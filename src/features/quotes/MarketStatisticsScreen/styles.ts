// =============================================================================
// FILE: styles.ts
//
// Monochrome institutional styles for the deduplicated Market Statistics screen.
// Shares the exact #121212 / #1E1E1E (#FFFFFF light), 16px card radius, and
// hairline divider grammar of Quote Details and Properties.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
} from '../../../ui/theme/typography';

export function makeMarketStatisticsStyles(T: ThemeColors, isDark: boolean) {
  const isIos = Platform.OS === 'ios';
  const pageBg = isDark ? '#121212' : T.bg;
  const panelBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0';
  const hairline = isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7';

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: pageBg,
    },

    // Native borderless top bar on iOS; clean bordered top bar on Android.
    headerContainer: {
      backgroundColor: pageBg,
      borderBottomWidth: isIos ? 0 : StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    },
    headerRow: {
      height: isIos ? 44 : 52,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: isIos ? 14 : 10,
    },
    headerSideSlot: {
      width: 44,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    backButton: isIos
      ? {
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: 'center',
          justifyContent: 'center',
        }
      : {
          width: 42,
          height: 42,
          alignItems: 'flex-start',
          justifyContent: 'center',
          padding: 4,
        },
    headerCenter: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
    },
    headerTitle: {
      color: T.text,
      fontSize: isIos ? FONT_SIZE.titleSm : FONT_SIZE.xl,
      lineHeight: isIos ? LINE_HEIGHT.titleSm : LINE_HEIGHT.xl,
      fontWeight: isIos ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
      letterSpacing: isIos ? LETTER_SPACING.title : 0,
    },
    headerRightSpacer: {
      width: 44,
      height: 36,
    },

    scrollView: {
      flex: 1,
      backgroundColor: pageBg,
    },
    scrollContent: {
      paddingTop: isIos ? 0 : 4,
    },

    // Pure typographic instrument masthead directly on the screen canvas.
    masthead: {
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 10,
    },
    mastheadTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    symbolText: {
      flexShrink: 1,
      color: T.text,
      fontSize: FONT_SIZE.hero,
      lineHeight: 29,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: -0.6,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexShrink: 0,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
    },
    statusDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    statusText: {
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.2,
    },
    instrumentName: {
      marginTop: 2,
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.regular,
    },
    instrumentDescriptor: {
      marginTop: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Unified monochrome institutional card (zero heavy shadows, crisp 1px border).
    card: {
      marginHorizontal: 14,
      marginBottom: 10,
      borderRadius: 16,
      overflow: 'hidden',
      backgroundColor: panelBg,
      borderWidth: 1,
      borderColor: cardBorder,
    },

    // Live read-only BID / ASK split-pip tick band.
    quoteRow: {
      flexDirection: 'row',
      direction: 'ltr',
      alignItems: 'stretch',
    },
    quoteSide: {
      flex: 1,
      minWidth: 0,
      paddingTop: 10,
      paddingBottom: 11,
      paddingHorizontal: 14,
    },
    quoteDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: hairline,
    },
    quoteLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 4,
    },
    quoteLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.7,
    },
    quotePriceLine: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'center',
    },
    quotePriceLead: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      lineHeight: 28,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      letterSpacing: -0.2,
    },
    quotePriceBig: {
      fontSize: FONT_SIZE.hero,
      lineHeight: 28,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      letterSpacing: -0.5,
    },
    quotePriceRaised: {
      fontSize: FONT_SIZE.base,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      marginLeft: 1,
      transform: [{ translateY: -8 }],
    },

    // Integrated 3-column performance strip: Net Change · Points · Spread (shown once).
    perfStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: hairline,
      paddingVertical: 8,
      paddingHorizontal: 8,
    },
    perfItem: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      paddingHorizontal: 4,
    },
    perfDivider: {
      width: StyleSheet.hairlineWidth,
      alignSelf: 'stretch',
      marginVertical: 2,
      backgroundColor: hairline,
    },
    perfLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: LETTER_SPACING.subtle,
    },
    perfValue: {
      marginTop: 2,
      color: T.text,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
    },

    // Clean grouped section header above Session Prices card.
    sectionLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginHorizontal: 18,
      marginTop: 2,
      marginBottom: 6,
    },
    sectionLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
    },
    sectionMeta: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Unified Session Prices key-value rows.
    statRow: {
      minHeight: 37,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 8,
      gap: 12,
    },
    statRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    statLabel: {
      flex: 1,
      minWidth: 0,
      color: isDark ? 'rgba(255,255,255,0.62)' : '#64748B',
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.regular,
    },
    statValue: {
      maxWidth: '54%',
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      textAlign: 'right',
    },

    // Precision neutral Day Range caliper card.
    analyticsCard: {
      marginHorizontal: 14,
      marginBottom: 10,
      borderRadius: 16,
      backgroundColor: panelBg,
      borderWidth: 1,
      borderColor: cardBorder,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    analyticsHeader: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 10,
    },
    analyticsTitle: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.semibold,
    },
    analyticsReadout: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
    },
    analyticsReadoutMuted: {
      color: T.textMuted,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Day Range neutral caliper track & precision thumb.
    rangeTrackWrap: {
      marginTop: 10,
      marginBottom: 9,
      paddingVertical: 4,
    },
    rangeTrack: {
      height: 3,
      borderRadius: 1.5,
      backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : '#E2E8F0',
      position: 'relative',
    },
    rangeFill: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      borderRadius: 1.5,
      backgroundColor: isDark ? 'rgba(255,255,255,0.34)' : '#94A3B8',
    },
    rangeKnob: {
      position: 'absolute',
      top: -4.5,
      width: 12,
      height: 12,
      borderRadius: 6,
      marginLeft: -6,
      backgroundColor: isDark ? '#FFFFFF' : '#0F172A',
      borderWidth: 2,
      borderColor: panelBg,
    },
    rangeEndpointsRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 8,
    },
    rangeEndpointBlock: {
      flex: 1,
      minWidth: 0,
    },
    rangeEndpointCenter: {
      alignItems: 'center',
    },
    rangeEndpointRight: {
      alignItems: 'flex-end',
    },
    rangeEndpointLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginBottom: 2,
    },
    rangeEndpointValue: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
    },
  });
}
