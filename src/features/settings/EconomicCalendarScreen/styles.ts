// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Creates and caches the StyleSheet used by EconomicCalendarScreen and
// EconomicEventFiltersSheet in a clean, premium institutional terminal design
// for both Light (`#FFFFFF` / `#2563EB` / `#DC2626`) and Dark
// (`#121212` / `#347DFF` / `#EF4444`) modes:
//   - Streamlined 3-band top masthead (Header + Underline Tabs + Unified Filter Rail)
//   - Sticky full-bleed day section bands with unified `EVENT | ACTUAL | FORECAST | PREVIOUS` headers
//   - Balanced Left-Identity (26×18 SVG flag, event headline, time/CCY/impact)
//     and Right-Aligned 3-Column Tabular Figures (Actual | Forecast | Previous)
//   - Refined calm Event Filters bottom sheet
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Builds the full light or dark StyleSheet strictly from RTX5's app theme palette.
function createEconomicCalendarStyles(T: ThemeColors, isDark: boolean, isCompactMetrics = false) {
  // Pure executive canvas surfaces (zero nested card-in-card noise).
  const canvasBg = isDark ? T.bg : '#FFFFFF'; // #121212 dark, #FFFFFF light
  const surfaceBand = isDark ? '#17191F' : '#F6F8FB'; // day section band & expanded tray
  const surfaceControl = isDark ? '#1D2028' : '#F1F5F9'; // soft inactive chip / filter tile
  const cardBg = isDark ? T.glass2 : '#FFFFFF'; // bottom sheet & focal expanded comparison box
  const hairline = isDark ? 'rgba(255,255,255,0.07)' : '#EDF1F6';
  const strongHairline = isDark ? 'rgba(255,255,255,0.11)' : '#E2E8F0';

  // Precision 4-step typographic ink hierarchy (both Light & Dark WCAG AA+).
  const primaryText = isDark ? T.text : '#0F172A'; // #FFFFFF dark, #0F172A light
  const secondaryText = isDark ? 'rgba(235,235,245,0.74)' : '#334155'; // currency codes & labels
  const subtleText = isDark ? 'rgba(235,235,245,0.54)' : '#64748B'; // Previous figures & muted labels
  const faintText = isDark ? 'rgba(235,235,245,0.34)' : '#94A3B8'; // empty dashes & chevrons

  // RTX5 brand & semantic volatility colors.
  const brandBlue = isDark ? T.accent : (T.trading?.buy?.primary ?? T.accent); // #347DFF dark, #2563EB light
  const brandDeep = isDark ? '#60A5FA' : '#1D4ED8';
  const brandTintBg = isDark ? 'rgba(52,125,255,0.16)' : '#EFF6FF';
  const lossAccent = isDark ? '#F87171' : '#DC2626';
  const amberAccent = isDark ? '#FBBF24' : '#D97706';
  const ruleWidth = isDark ? (StyleSheet.hairlineWidth || 1) : 1;

  return StyleSheet.create({
    // ── Screen shell & streamlined 3-layer masthead ──────────────────────────
    screen: { backgroundColor: canvasBg },
    scroll: { flex: 1, backgroundColor: canvasBg },
    content: { paddingTop: 0, paddingBottom: 36 },

    topChrome: {
      backgroundColor: canvasBg,
      borderBottomWidth: ruleWidth,
      borderBottomColor: strongHairline,
    },
    headerRow: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 4,
    },
    headerSide: {
      width: 76,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    headerSideRight: {
      width: 76,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 4,
    },
    headerCenter: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: -0.3,
    },
    headerSubRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 2,
    },
    headerSyncDot: {
      width: 5.5,
      height: 5.5,
      borderRadius: 3,
      backgroundColor: isDark ? '#34D399' : '#10B981',
    },
    headerSubText: {
      color: subtleText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.15,
    },
    headerIconBtn: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },
    headerIconBtnActive: {
      backgroundColor: brandTintBg,
    },
    refreshBtnDisabled: { opacity: 0.4 },
    filterBtnBadge: {
      position: 'absolute',
      top: 3,
      right: 3,
      minWidth: 14,
      minHeight: 14,
      borderRadius: 7,
      paddingHorizontal: 3,
      paddingVertical: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: brandBlue,
    },
    filterBtnBadgeText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Editorial full-width underline date tabs ─────────────────────────────
    tabBar: {
      flexDirection: 'row',
      borderBottomWidth: ruleWidth,
      borderBottomColor: hairline,
      paddingHorizontal: 6,
    },
    tabBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingTop: 8,
      paddingBottom: 10,
      position: 'relative',
    },
    tabBtnActive: {},
    tabActiveIndicator: {
      position: 'absolute',
      left: 16,
      right: 16,
      bottom: 0,
      height: 2.5,
      borderTopLeftRadius: 2,
      borderTopRightRadius: 2,
      backgroundColor: brandBlue,
    },
    tabBtnInner: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 5,
    },
    tabText: {
      color: subtleText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: -0.1,
    },
    tabTextActive: {
      color: primaryText,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── 7-day Mon–Sun calendar strip shown on "This Week" ────────────────────
    weekStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 4,
      backgroundColor: canvasBg,
      borderBottomWidth: ruleWidth,
      borderBottomColor: hairline,
    },
    weekDayBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 7,
      borderRadius: 10,
      gap: 2,
      backgroundColor: 'transparent',
    },
    weekDayBtnToday: {
      backgroundColor: brandTintBg,
    },
    weekDayBtnActive: {
      backgroundColor: brandBlue,
    },
    weekDayWeekday: {
      color: subtleText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
    },
    weekDayWeekdayToday: {
      color: brandDeep,
    },
    weekDayWeekdayActive: {
      color: 'rgba(255,255,255,0.84)',
    },
    weekDayNum: {
      color: primaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    weekDayNumMuted: {
      color: faintText,
      fontWeight: FONT_WEIGHT.medium,
    },
    weekDayNumToday: {
      color: brandDeep,
    },
    weekDayNumActive: {
      color: '#FFFFFF',
    },

    // ── Clean horizontal currency filter rail (with Reset chip when filtered)
    chipScroll: {},
    chipScrollContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    railDivider: {
      width: 1,
      height: 16,
      backgroundColor: strongHairline,
      marginHorizontal: 3,
    },
    chipBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 11,
      paddingVertical: 5,
      minHeight: 29,
      borderRadius: 15,
      backgroundColor: 'transparent',
    },
    chipBtnActive: {
      backgroundColor: brandTintBg,
    },
    chipText: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.3,
    },
    chipTextActive: {
      color: brandDeep,
      fontWeight: FONT_WEIGHT.semibold,
    },
    railResetBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      minHeight: 29,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: surfaceControl,
    },
    railResetText: {
      color: brandDeep,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Non-blocking refresh warning banner (sleek single-line subtle strip) ─
    warnBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: isDark ? 'rgba(245,158,11,0.08)' : '#FFFBEB',
      borderBottomWidth: ruleWidth,
      borderBottomColor: isDark ? 'rgba(245,158,11,0.18)' : '#FEF3C7',
    },
    warnTextWrap: { flex: 1 },
    warnTitle: {
      color: isDark ? '#FBBF24' : '#92400E',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 16,
    },
    warnRetryBtn: {
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    warnRetryText: {
      color: isDark ? '#FCD34D' : '#B45309',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Sticky full-bleed editorial day section band + 3-column table header ─
    dayHeaderWrap: {
      backgroundColor: surfaceBand,
      borderBottomWidth: ruleWidth,
      borderBottomColor: strongHairline,
    },
    dayHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingTop: 9,
      paddingBottom: 6,
    },
    dayHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
    },
    dayHeaderTitle: {
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.65,
      textTransform: 'uppercase',
    },
    dayRelativeDot: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },
    dayRelativeText: {
      color: brandDeep,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.55,
    },
    dayHeaderCount: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },
    // Unified 3-column header (`ACTUAL | FORECAST | PREVIOUS`) aligned pixel-for-pixel with row numbers.
    tableColHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingBottom: 7,
      gap: 6,
    },
    tableColHeaderLeft: {
      flex: 1,
      color: faintText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
    },
    tableColHeaderNum: {
      width: 56,
      textAlign: 'right',
      color: faintText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
    },

    // ── Balanced institutional financial table row (Left Identity | Right Numbers)
    eventRowWrap: {
      backgroundColor: canvasBg,
      paddingHorizontal: 14,
    },
    eventRowInner: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      paddingVertical: 12,
      columnGap: 9,
      rowGap: 8,
    },
    eventRowDivider: {
      borderBottomWidth: ruleWidth,
      borderBottomColor: hairline,
    },
    flagWrap: {
      justifyContent: 'center',
      alignItems: 'center',
    },
    eventMainCol: {
      flex: 1,
      minWidth: 108,
      gap: 4,
    },
    eventTitle: {
      color: isDark ? '#E2E8F0' : '#1E293B',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 19,
      letterSpacing: -0.15,
    },
    eventTitleStrong: {
      color: primaryText,
      fontWeight: FONT_WEIGHT.semibold,
    },
    eventTitleHoliday: {
      color: subtleText,
      fontWeight: FONT_WEIGHT.regular,
    },
    eventSubRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 5,
    },
    timeText: {
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: -0.1,
    },
    allDayText: {
      color: subtleText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
    },
    subDot: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },
    currencyCodeText: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.35,
    },
    impactGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginLeft: 1,
    },
    impactLevelHigh: {
      color: lossAccent,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
    },
    impactLevelMedium: {
      color: amberAccent,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
    },
    impactLevelLow: {
      color: subtleText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
    },
    periodInline: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
    },
    statusChip: {
      paddingHorizontal: 5.5,
      paddingVertical: 1.5,
      borderRadius: 4,
    },
    statusChipText: {
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.1,
    },
    holidayLabel: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.2,
    },

    // Right-aligned 3-column tabular figures (`ACTUAL | FORECAST | PREVIOUS`).
    // Wraps cleanly below the title on narrow phones (< 360dp) or when compact metrics mode is active.
    rowMetricsCols: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      ...(isCompactMetrics
        ? {
            width: '100%' as const,
            justifyContent: 'space-between' as const,
            paddingTop: 2,
          }
        : {
            marginLeft: 'auto' as const,
          }),
    },
    rowMetricsColsCompact: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      paddingTop: 2,
    },
    rowMetricCell: {
      alignItems: 'flex-end',
      justifyContent: 'center',
      ...(isCompactMetrics
        ? {
            flex: 1,
            minWidth: 0,
          }
        : {
            width: 56,
          }),
    },
    rowMetricCellCompact: {
      flex: 1,
      minWidth: 0,
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
    metricValueActual: {
      color: primaryText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
    metricValueForecast: {
      color: primaryText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
    metricValuePrevious: {
      color: subtleText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
    metricValueDash: {
      color: faintText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'right',
    },

    // ── Clean full-bleed loading skeletons & empty states ────────────────────
    skeletonGroup: {
      backgroundColor: canvasBg,
    },
    skeletonRow: {
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 8,
    },
    skeletonRowBorder: {
      borderBottomWidth: ruleWidth,
      borderBottomColor: hairline,
    },
    skeletonMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    skeletonBlock: {
      height: 11,
      borderRadius: 4,
      backgroundColor: isDark ? T.glass3 : '#EDF1F6',
    },
    skeletonMetricsRow: {
      flexDirection: 'row',
      gap: 18,
      marginTop: 1,
    },
    loadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      justifyContent: 'center',
      paddingVertical: 16,
    },
    emptyState: {
      alignItems: 'center',
      paddingVertical: 56,
      paddingHorizontal: 28,
      backgroundColor: canvasBg,
    },
    emptyIcon: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: surfaceBand,
      marginBottom: 14,
    },
    emptyTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'center',
    },
    emptySub: {
      color: subtleText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 5,
      textAlign: 'center',
      lineHeight: 19,
    },
    emptyActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      marginTop: 20,
      flexWrap: 'wrap',
    },
    emptyResetBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: brandTintBg,
    },
    emptyPrimaryBtn: {
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: brandBlue,
    },
    emptyResetText: {
      color: brandDeep,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
    },
    emptyPrimaryText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
    },
    emptySecondaryBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: surfaceControl,
    },
    emptySecondaryText: {
      color: secondaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    // ── Retained Event Filters bottom sheet host, card, and controls ─────────
    filterSheetHost: {
      ...StyleSheet.absoluteFillObject,
      elevation: 10000,
      zIndex: 10000,
    },

    filterSheetHostHidden: {
      opacity: 0,
    },

    filterSheetAnimatedHost: {
      ...StyleSheet.absoluteFillObject,
    },

    modalOverlay: {
      flex: 1,
      justifyContent: 'flex-end',
      alignItems: 'stretch',
      backgroundColor: 'transparent',
      overflow: 'hidden',
    },

    modalCard: {
      width: '100%',
      alignSelf: 'stretch',
      backgroundColor: cardBg,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: ruleWidth,
      borderColor: strongHairline,
      paddingHorizontal: 20,
      paddingBottom: 32,
      elevation: 0,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffset: { width: 0, height: 0 },
    },

    modalHeader: {
      alignItems: 'center',
      paddingTop: 10,
      paddingBottom: 14,
    },
    modalHandle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? T.borderHi : '#D5DCE6',
      marginBottom: 14,
    },
    modalTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: -0.25,
    },
    modalSub: {
      color: subtleText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 3,
    },
    modalGroupTitle: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.75,
      marginBottom: 10,
      marginTop: 12,
    },
    modalImpactRow: { flexDirection: 'row', gap: 8 },
    modalImpactBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingHorizontal: 10,
      paddingVertical: 13,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: 'transparent',
      backgroundColor: surfaceControl,
    },
    modalImpactIndicator: {
      height: 14,
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 2,
    },
    modalImpactLabel: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      flexShrink: 1,
    },
    modalToggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 13,
      paddingHorizontal: 12,
      borderRadius: 11,
      backgroundColor: surfaceControl,
    },
    modalToggleRowActive: {
      backgroundColor: brandTintBg,
    },
    modalToggleIconWrap: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(52,125,255,0.18)' : '#FFFFFF',
    },
    modalToggleLabel: {
      flex: 1,
      color: primaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },
    modalToggle: {
      width: 44,
      height: 25,
      borderRadius: 12.5,
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.16)' : '#CBD5E1',
      paddingHorizontal: 2.5,
    },
    modalToggleOn: { backgroundColor: brandBlue },
    modalToggleThumb: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: '#FFFFFF',
    },
    modalToggleThumbOn: { alignSelf: 'flex-end' },
    modalDoneBtn: {
      marginTop: 22,
      borderRadius: 12,
      overflow: 'hidden',
      paddingVertical: 14,
      alignItems: 'center',
    },
    modalDoneBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.15,
    },
  });
}

// Cached pre-built StyleSheets for the standard Dark and Light glass themes.
const DARK_ECONOMIC_CALENDAR_STYLES = createEconomicCalendarStyles(GDark, true, false);
const LIGHT_ECONOMIC_CALENDAR_STYLES = createEconomicCalendarStyles(GLight, false, false);
const DARK_ECONOMIC_CALENDAR_COMPACT_STYLES = createEconomicCalendarStyles(GDark, true, true);
const LIGHT_ECONOMIC_CALENDAR_COMPACT_STYLES = createEconomicCalendarStyles(GLight, false, true);

// Returns a cached StyleSheet for standard themes, or generates one on demand for custom palettes.
export function makeEconomicCalendarStyles(T: ThemeColors, isDark: boolean, isCompactMetrics = false) {
  if (T === GDark && isDark) {
    return isCompactMetrics ? DARK_ECONOMIC_CALENDAR_COMPACT_STYLES : DARK_ECONOMIC_CALENDAR_STYLES;
  }
  if (T === GLight && !isDark) {
    return isCompactMetrics ? LIGHT_ECONOMIC_CALENDAR_COMPACT_STYLES : LIGHT_ECONOMIC_CALENDAR_STYLES;
  }
  return createEconomicCalendarStyles(T, isDark, isCompactMetrics);
}

export type EconomicCalendarStyles = ReturnType<typeof makeEconomicCalendarStyles>;
