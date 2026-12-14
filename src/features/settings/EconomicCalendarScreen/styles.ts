// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Creates and caches the StyleSheet used by EconomicCalendarScreen and
// EconomicEventFiltersSheet using RTX5's exact native dark/light theme tokens
// (`GDark` #121212/#1E1E1E/#347DFF/#EF4444 and `GLight` #F2F4F8/#FFFFFF/#2563EB/#DC2626):
// executive masthead with circular action buttons, RTX5 segmented date pill track,
// currency filter rail, compact telemetry summary strip, inset-grouped event cards
// with recessed 3-column financial ledger readouts (no left colored vertical rail/arc),
// elevated analytical detail panels, skeleton/empty states, and the retained filter sheet.
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Builds the full light or dark StyleSheet strictly from RTX5's app theme palette.
function createEconomicCalendarStyles(T: ThemeColors, isDark: boolean) {
  const screenBg = T.bg; // #121212 dark, #F2F4F8 light
  const cardBg = isDark ? T.glass2 : '#FFFFFF'; // #1E1E1E dark, #FFFFFF light
  const recessedBg = isDark ? '#15161A' : '#F4F7FB'; // recessed ledger surface inside cards
  const trackBg = isDark ? '#191B20' : '#E6ECF5'; // segmented pill track surface
  const activeSegmentBg = isDark ? '#2A2D36' : '#FFFFFF'; // elevated active segment pill
  const cardBorder = isDark ? 'rgba(255,255,255,0.08)' : T.border; // crisp 1px card outline
  const hairline = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)';
  const subtleHairline = isDark ? 'rgba(255,255,255,0.06)' : '#E8EDF5';
  const primaryText = T.text; // #FFFFFF dark, #111827 light
  const secondaryText = T.textSub; // rgba(235,235,245,0.62) dark, #4B5563 light
  const subtleText = T.textMuted; // rgba(235,235,245,0.54) dark, #6B7280 light
  const faintText = T.textDimmed ?? subtleText; // rgba(235,235,245,0.46) dark, #9CA3AF light
  const brandBlue = isDark ? T.accent : (T.trading?.buy?.primary ?? T.accent); // #347DFF dark, #2563EB light
  const brandTintBg = isDark ? 'rgba(52,125,255,0.14)' : 'rgba(37,99,235,0.09)';
  const brandTintBorder = isDark ? 'rgba(52,125,255,0.34)' : 'rgba(37,99,235,0.24)';
  const profitBlue = T.trading?.profit ?? brandBlue; // #4597FF dark, #1D4ED8 light
  const lossRed = T.trading?.loss ?? '#EF4444'; // #EF4444 dark, #DC2626 light
  const lossTintBg = isDark ? 'rgba(239,68,68,0.14)' : 'rgba(220,38,38,0.09)';
  const lossTintBorder = isDark ? 'rgba(239,68,68,0.30)' : 'rgba(220,38,38,0.22)';
  const iconBtnBg = isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF';
  const iconBtnBorder = isDark ? 'rgba(255,255,255,0.10)' : T.border;

  return StyleSheet.create({
    // ── Screen shell and pinned RTX5 top chrome ──────────────────────────────
    screen: { backgroundColor: screenBg },
    scroll: { flex: 1 },
    content: { paddingTop: 0, paddingBottom: 32 },

    topChrome: {
      backgroundColor: screenBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    headerRow: {
      height: 54,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
    },
    headerSide: {
      width: 82,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    headerSideRight: {
      width: 82,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 8,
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
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: profitBlue,
    },
    headerSubText: {
      color: faintText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.2,
    },
    headerIconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: iconBtnBg,
      borderWidth: 1,
      borderColor: iconBtnBorder,
    },
    headerIconBtnActive: {
      backgroundColor: brandTintBg,
      borderColor: brandTintBorder,
    },
    refreshBtnDisabled: { opacity: 0.45 },
    filterBtnBadge: {
      position: 'absolute',
      top: -2,
      right: -2,
      minWidth: 15,
      height: 15,
      borderRadius: 8,
      paddingHorizontal: 3,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: brandBlue,
      borderWidth: 1.5,
      borderColor: screenBg,
    },
    filterBtnBadgeText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // RTX5 native recessed segmented pill control (Today · Tomorrow · This Week).
    tabBar: {
      flexDirection: 'row',
      marginHorizontal: 14,
      marginTop: 4,
      marginBottom: 8,
      padding: 3,
      borderRadius: 12,
      backgroundColor: trackBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    tabBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 8,
      paddingHorizontal: 6,
      borderRadius: 9,
    },
    tabBtnActive: {
      backgroundColor: activeSegmentBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)',
    },
    tabBtnInner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    tabText: {
      color: subtleText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: -0.1,
    },
    tabTextActive: {
      color: primaryText,
      fontWeight: FONT_WEIGHT.semibold,
    },
    tabCountPill: {
      minWidth: 18,
      height: 17,
      borderRadius: 8.5,
      paddingHorizontal: 5,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
    },
    tabCountPillActive: {
      backgroundColor: brandTintBg,
    },
    tabCount: {
      color: faintText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    tabCountActive: {
      color: brandBlue,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // Sleek horizontal currency pill rail styled with RTX5's card surface & brand blue.
    chipScroll: {},
    chipScrollContent: {
      gap: 6,
      paddingHorizontal: 14,
      paddingTop: 2,
      paddingBottom: 11,
    },
    chipBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 13,
      height: 30,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
      backgroundColor: cardBg,
    },
    chipBtnActive: {
      backgroundColor: brandBlue,
      borderColor: brandBlue,
    },
    chipText: {
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.4,
    },
    chipTextActive: {
      color: '#FFFFFF',
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Compact institutional macro telemetry strip ──────────────────────────
    summaryBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginHorizontal: 14,
      marginTop: 12,
      marginBottom: 2,
      paddingHorizontal: 13,
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
      gap: 8,
    },
    summaryMetricsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      flexWrap: 'wrap',
      flex: 1,
    },
    summaryItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    summaryDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    summaryCount: {
      color: primaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    summaryLabel: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },
    summaryDivider: {
      width: 1,
      height: 12,
      backgroundColor: cardBorder,
    },
    summaryActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    highOnlyChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 7,
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    highOnlyChipActive: {
      backgroundColor: lossTintBg,
      borderColor: lossTintBorder,
    },
    highOnlyChipDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: lossRed,
    },
    highOnlyChipText: {
      color: secondaryText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.2,
    },
    highOnlyChipTextActive: {
      color: lossRed,
    },
    activeFilterClearBtn: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 7,
      backgroundColor: brandTintBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: brandTintBorder,
    },
    activeFilterClearText: {
      color: brandBlue,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Non-blocking refresh warning banner ──────────────────────────────────
    warnBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginHorizontal: 14,
      marginTop: 10,
      marginBottom: 2,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: isDark ? 'rgba(245,158,11,0.10)' : 'rgba(245,158,11,0.08)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245,158,11,0.24)' : 'rgba(245,158,11,0.26)',
    },
    warnIconWrap: {
      width: 28,
      height: 28,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(245,158,11,0.16)' : 'rgba(245,158,11,0.14)',
    },
    warnTextWrap: { flex: 1, gap: 1 },
    warnTitle: {
      color: isDark ? '#FBBF24' : '#92400E',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      lineHeight: 16,
    },
    warnSub: {
      color: subtleText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },
    warnRetryBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245,158,11,0.40)' : 'rgba(217,119,6,0.40)',
      backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#FFFFFF',
    },
    warnRetryText: {
      color: isDark ? '#FBBF24' : '#B45309',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Editorial day section headers ────────────────────────────────────────
    dayHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 8,
    },
    dayHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexShrink: 1,
    },
    dayHeaderTitle: {
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.75,
      textTransform: 'uppercase',
    },
    dayRelativePill: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: brandTintBg,
    },
    dayRelativeText: {
      color: brandBlue,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.6,
    },
    dayHeaderCount: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // ── Pure uninterrupted RTX5 inset-grouped event cards (no left vertical arc) ──
    eventCard: {
      marginHorizontal: 14,
      overflow: 'hidden',
    },
    eventCardGrouped: {
      backgroundColor: cardBg,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    eventCardFirst: {
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    eventCardLast: {
      borderBottomLeftRadius: 16,
      borderBottomRightRadius: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      marginBottom: 4,
    },
    eventCardNotLast: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    eventCardExpanded: {
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: brandTintBorder,
      borderRadius: 16,
    },

    // Collapsed Swiss-aligned institutional financial row.
    eventRowInner: {
      paddingVertical: 14,
      paddingHorizontal: 15,
      gap: 10,
    },
    eventMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    timeBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 6,
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: subtleHairline,
    },
    timeText: {
      color: primaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.2,
    },
    allDayTextBadge: {
      color: subtleText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.65,
    },
    metaSep: {
      width: 2.5,
      height: 2.5,
      borderRadius: 1.5,
      backgroundColor: isDark ? 'rgba(255,255,255,0.22)' : '#CBD5E1',
    },
    currencyCodeText: {
      color: primaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.35,
    },
    highImpactPill: {
      paddingHorizontal: 5.5,
      paddingVertical: 1.5,
      borderRadius: 4,
      backgroundColor: lossTintBg,
    },
    highImpactPillText: {
      color: lossRed,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.55,
    },
    metaSpacer: { flex: 1 },
    statusChip: {
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 6,
    },
    statusChipReleased: {
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 6,
      backgroundColor: brandTintBg,
    },
    statusChipReleasedText: {
      color: profitBlue,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.15,
    },
    statusChipText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.15,
    },
    upcomingLabel: {
      color: faintText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
    },
    holidayChip: {
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 6,
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: subtleHairline,
    },
    holidayChipText: {
      color: secondaryText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.3,
    },
    eventTitleRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 6,
    },
    eventTitle: {
      flex: 1,
      color: primaryText,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      lineHeight: 20,
      letterSpacing: -0.2,
    },
    eventTitleHoliday: {
      color: secondaryText,
      fontWeight: FONT_WEIGHT.medium,
    },
    periodInline: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },
    periodText: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Recessed 3-column financial ledger bar matching RTX5's native split-box surface.
    metricsGrid: {
      flexDirection: 'row',
      alignItems: 'stretch',
      borderRadius: 10,
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: subtleHairline,
      paddingVertical: 8,
    },
    metricCol: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      gap: 2,
    },
    metricColBorder: {
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: hairline,
    },
    metricLabel: {
      color: faintText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.75,
    },
    metricValue: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    metricValueActual: {
      color: primaryText,
      fontWeight: FONT_WEIGHT.semibold,
    },
    metricValueEmpty: {
      color: faintText,
      fontWeight: FONT_WEIGHT.regular,
    },

    // ── Expanded institutional analysis panel ────────────────────────────────
    expandedCardInner: {
      paddingVertical: 15,
      paddingHorizontal: 15,
      gap: 12,
    },
    expandedHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    expandedTime: {
      color: primaryText,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: -0.15,
    },
    expandedTimeSuffix: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },
    impactBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 6,
    },
    impactBadgeText: {
      marginLeft: 2,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.4,
    },
    expandedTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      lineHeight: 22,
      letterSpacing: -0.25,
    },
    valuesGrid: {
      flexDirection: 'row',
      borderRadius: 12,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
      backgroundColor: recessedBg,
    },
    valueCell: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 4,
    },
    valueCellBorder: {
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: hairline,
    },
    valueCellLabel: {
      color: faintText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.8,
      marginBottom: 5,
    },
    valueCellData: {
      color: primaryText,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    variancePill: {
      marginTop: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
    },
    variancePillText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },
    varianceSpacer: { height: 18 },
    expandedMeta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: 2,
    },
    expandedMetaLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
    },
    expandedMetaText: {
      color: subtleText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },
    sourcePill: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    sourcePillText: {
      color: secondaryText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.5,
    },
    statusTextBadge: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      color: brandBlue,
    },
    statusTextBadgeLoss: {
      color: lossRed,
    },

    // Lazy recent-releases data table inside the expanded analytical panel.
    historyBox: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    historyHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 4,
    },
    historyTitle: {
      color: secondaryText,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.7,
      textTransform: 'uppercase',
    },
    historyCountText: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },
    historyTableHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    historyHeaderCell: {
      color: faintText,
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.6,
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 7,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: subtleHairline,
    },
    historyCellDate: {
      flex: 1.2,
      color: secondaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },
    historyCellVal: {
      flex: 1,
      color: primaryText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
    historyCellMuted: {
      color: subtleText,
      fontWeight: FONT_WEIGHT.medium,
    },
    historyToggleBtn: {
      alignSelf: 'center',
      marginTop: 8,
      paddingHorizontal: 14,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: brandTintBg,
    },
    historyToggleText: {
      color: brandBlue,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // ── Loading skeletons and empty / error states ───────────────────────────
    skeletonGroup: {
      marginHorizontal: 14,
      marginTop: 12,
      borderRadius: 16,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
      overflow: 'hidden',
      marginBottom: 14,
    },
    skeletonRow: {
      paddingVertical: 15,
      paddingHorizontal: 15,
      gap: 10,
    },
    skeletonRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    skeletonBlock: {
      height: 11,
      borderRadius: 5,
      backgroundColor: isDark ? T.glass3 : '#E5E7EB',
    },
    skeletonMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    skeletonMetricsRow: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: recessedBg,
    },
    loadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      justifyContent: 'center',
      marginTop: 6,
    },
    emptyState: {
      alignItems: 'center',
      marginHorizontal: 14,
      marginTop: 14,
      paddingVertical: 40,
      paddingHorizontal: 24,
      borderRadius: 16,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    emptyIcon: {
      width: 54,
      height: 54,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: subtleHairline,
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
      marginTop: 18,
      flexWrap: 'wrap',
    },
    emptyResetBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: brandTintBg,
      borderWidth: 1,
      borderColor: brandTintBorder,
    },
    emptyPrimaryBtn: {
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: brandBlue,
    },
    emptyResetText: {
      color: brandBlue,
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
      backgroundColor: recessedBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    emptySecondaryText: {
      color: secondaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    // ── Retained Event Filters bottom sheet host, card, and controls ─────────
    // Retained in-tree host is measured before the first tap; dim remains a
    // separate layer so the opaque sheet never inherits scrim opacity.
    filterSheetHost: {
      ...StyleSheet.absoluteFillObject,
      elevation: 10000,
      zIndex: 10000,
    },

    filterSheetHostHidden: {
      // React-owned final barrier after native exit completion or immediate close.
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
      // Edge-to-edge dock (MT5-style). Centered maxWidth cards look like they
      // scale/shrink while sliding on open.
      width: '100%',
      alignSelf: 'stretch',

      // Fully opaque surface — never animate opacity on this node.
      backgroundColor: cardBg,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: cardBorder,
      paddingHorizontal: 20,
      paddingBottom: 34,

      // Flat elevation during open — soft shadows can read as a shrinking ghost.
      elevation: 0,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffset: { width: 0, height: 0 },
    },

    modalHeader: { alignItems: 'center', paddingTop: 10, paddingBottom: 14 },
    modalHandle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? T.borderHi : '#D1D5DB',
      marginBottom: 14,
    },
    modalTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: -0.2,
    },
    modalSub: {
      color: subtleText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 3,
    },
    modalGroupTitle: {
      color: faintText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 1.0,
      marginBottom: 10,
      marginTop: 14,
    },
    modalImpactRow: { flexDirection: 'row', gap: 8 },
    modalImpactBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 14,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: cardBorder,
      backgroundColor: recessedBg,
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
      gap: 10,
      paddingVertical: 14,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: cardBorder,
      backgroundColor: recessedBg,
    },
    modalToggleRowActive: {
      borderColor: brandTintBorder,
      backgroundColor: brandTintBg,
    },
    modalToggleIconWrap: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: brandTintBg,
    },
    modalToggleLabel: {
      flex: 1,
      color: primaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },
    modalToggle: {
      width: 42,
      height: 24,
      borderRadius: 12,
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.14)' : '#D1D5DB',
      paddingHorizontal: 2,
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
      paddingVertical: 15,
      alignItems: 'center',
    },
    modalDoneBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.2,
    },
  });
}

// Cached pre-built StyleSheets for the standard Dark and Light glass themes.
const DARK_ECONOMIC_CALENDAR_STYLES = createEconomicCalendarStyles(GDark, true);
const LIGHT_ECONOMIC_CALENDAR_STYLES = createEconomicCalendarStyles(GLight, false);

// Returns a cached StyleSheet for standard themes, or generates one on demand for custom palettes.
export function makeEconomicCalendarStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_ECONOMIC_CALENDAR_STYLES;
  if (T === GLight && !isDark) return LIGHT_ECONOMIC_CALENDAR_STYLES;
  return createEconomicCalendarStyles(T, isDark);
}

export type EconomicCalendarStyles = ReturnType<typeof makeEconomicCalendarStyles>;
