// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Creates and caches the StyleSheet used by EconomicCalendarScreen and
// EconomicEventFiltersSheet (sticky terminal header, institutional control
// deck with KPI pills, date tabs and currency chips, day sections, event
// rows with impact rails, inline metrics, skeleton and empty states, and the
// slide-up filter sheet). Pre-built light and dark instances are reused to
// avoid recreating styles on every render.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Builds the full light or dark StyleSheet for the Economic Calendar screen and filter bottom sheet.
function createEconomicCalendarStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = isDark ? T.glass2 : '#FFFFFF';
  const raisedBg = isDark ? T.glass1 : '#F8FAFC';
  const activeBg = isDark ? T.glass3 : '#EEF2FF';
  const cardBorder = isDark ? T.border : 'rgba(0,0,0,0.06)';
  const divider = isDark ? T.borderSubtle : 'rgba(0,0,0,0.05)';
  const subtleText = isDark ? T.textMuted : '#94A3B8';
  const primaryText = isDark ? T.text : '#0F172A';
  const secondaryText = isDark ? T.textSub : '#64748B';
  const accentColor = isDark ? T.accent : '#4F46E5';

  return StyleSheet.create({
    // ── Screen shell and sticky terminal header bar ──────────────────────────
    screen: { backgroundColor: T.bg },
    scroll: { flex: 1 },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },

    headerBar: {
      backgroundColor: T.bg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? T.borderSubtle : 'rgba(0,0,0,0.06)',
    },
    headerRow: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
    headerSide: { width: 44, alignItems: 'flex-start', justifyContent: 'center' },
    headerSideRight: { width: 44, alignItems: 'flex-end', justifyContent: 'center' },
    headerCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    headerTitle: { color: primaryText, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: -0.2 },
    utcBadge: {
      paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6,
      backgroundColor: isDark ? activeBg : 'rgba(79,70,229,0.08)',
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(79,70,229,0.14)',
    },
    utcBadgeText: { color: accentColor, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.8 },
    refreshBtn: {
      width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
      backgroundColor: isDark ? raisedBg : 'rgba(15,23,42,0.04)',
    },
    refreshBtnDisabled: { opacity: 0.55 },

    // ── Institutional control deck card ──────────────────────────────────────
    heroCard: {
      borderRadius: 16, overflow: 'hidden', marginBottom: 14,
      backgroundColor: cardBg,
      borderWidth: 1, borderColor: cardBorder,
      elevation: isDark ? 0 : 2,
      ...(Platform?.OS === 'ios'
        ? { shadowOpacity: 0, shadowRadius: 0 }
        : { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: isDark ? 0 : 0.05, shadowRadius: 10 }),
    },

    heroContent: { padding: 14 },
    heroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 18 },
    heroIconWrap: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
    heroIconBadge: { position: 'absolute', bottom: 2, right: -2, backgroundColor: raisedBg, borderRadius: 9, padding: 2 },
    heroTitle: { color: primaryText, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0 },
    heroSub: { color: secondaryText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, marginTop: 1 },
    filterBtn: {
      width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
      backgroundColor: isDark ? raisedBg : 'rgba(79,70,229,0.08)',
    },
    filterBtnBadge: {
      position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16, borderRadius: 8,
      paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center',
      backgroundColor: '#F59E0B', borderWidth: 1.5, borderColor: cardBg,
    },
    filterBtnBadgeText: { color: '#FFFFFF', fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.semibold },

    // Top utility strip: volatility KPI pills plus the filter button.
    utilityStrip: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
    kpiRow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    kpiPill: {
      flexDirection: 'row', alignItems: 'center', gap: 5,
      paddingHorizontal: 8, paddingVertical: 6, borderRadius: 99,
      backgroundColor: isDark ? raisedBg : '#F1F5F9',
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.05)',
    },
    kpiDot: { width: 7, height: 7, borderRadius: 4 },
    kpiLabel: { color: secondaryText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.2 },
    kpiCount: { color: primaryText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },

    heroPillsRow: { flexDirection: 'row', gap: 10 },
    heroPill: {
      flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
      paddingVertical: 10, paddingHorizontal: 4, borderRadius: 10,
    },

    heroPillText: { color: isDark ? '#94A3B8' : '#64748B', fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },
    segmentRow: {
      flexDirection: 'row', borderRadius: 12, padding: 3, gap: 3,
      backgroundColor: isDark ? raisedBg : '#E2E8F0', marginBottom: 10,
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.04)',
    },

    segmentBtn: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 10, overflow: 'hidden' },
    segmentBtnActive: {},
    segmentBtnInner: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    segmentText: { color: subtleText, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },
    segmentTextActive: { color: '#FFFFFF', fontWeight: FONT_WEIGHT.uiSemibold },
    segmentCountBadge: {
      minWidth: 18, height: 16, borderRadius: 8, paddingHorizontal: 5,
      alignItems: 'center', justifyContent: 'center',
      backgroundColor: isDark ? T.glass3 : 'rgba(15,23,42,0.08)',
    },
    segmentCountBadgeActive: { backgroundColor: 'rgba(255,255,255,0.24)' },
    segmentCountText: { color: subtleText, fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
    segmentCountTextActive: { color: '#FFFFFF' },
    chipScroll: { marginBottom: 2 },
    chipScrollContent: { gap: 6, paddingRight: 16, paddingBottom: 6 },
    chipBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(0,0,0,0.08)',
      backgroundColor: isDark ? raisedBg : '#FFFFFF',
    },
    chipActiveDot: { width: 6, height: 6, borderRadius: 3 },

    chipBtnActive: {
      backgroundColor: isDark ? activeBg : '#EEF2FF',
      borderColor: accentColor,
    },

    chipText: { color: subtleText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    chipTextActive: { color: accentColor },

    // Compact sync status footer shown inside the control deck.
    syncFooter: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      marginTop: 10, paddingTop: 10,
      borderTopWidth: 1, borderTopColor: divider,
    },
    syncDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' },
    syncText: { color: subtleText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },

    // ── Non-blocking refresh warning banner ──────────────────────────────────
    warnBanner: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      borderRadius: 14, padding: 12, marginBottom: 14,
      backgroundColor: isDark ? 'rgba(245,158,11,0.10)' : 'rgba(245,158,11,0.09)',
      borderWidth: 1, borderColor: isDark ? 'rgba(245,158,11,0.28)' : 'rgba(245,158,11,0.30)',
    },
    warnIconWrap: {
      width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(245,158,11,0.16)' : 'rgba(245,158,11,0.14)',
    },
    warnTextWrap: { flex: 1, gap: 2 },
    warnTitle: { color: isDark ? '#FCD34D' : '#92400E', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 17 },
    warnSub: { color: subtleText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
    warnRetryBtn: {
      paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99,
      borderWidth: 1, borderColor: isDark ? 'rgba(245,158,11,0.45)' : 'rgba(217,119,6,0.45)',
      backgroundColor: isDark ? 'rgba(245,158,11,0.10)' : '#FFFFFF',
    },
    warnRetryText: { color: isDark ? '#FCD34D' : '#B45309', fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold },

    // ── Day section headers and grouped economic event cards ─────────────────
    daySection: { marginBottom: 20 },
    dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, paddingHorizontal: 2 },
    dayHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
    dayHeaderDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: accentColor },
    dayHeaderTitle: { color: isDark ? T.textSub : '#334155', fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold },
    dayHeaderBadge: {
      paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20,
      backgroundColor: isDark ? activeBg : 'rgba(79,70,229,0.06)',
    },

    dayHeaderBadgeText: { color: accentColor, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
    dayRelativeBadge: {
      paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6,
      backgroundColor: isDark ? 'rgba(16,185,129,0.14)' : 'rgba(16,185,129,0.10)',
      borderWidth: 1, borderColor: isDark ? 'rgba(16,185,129,0.30)' : 'rgba(16,185,129,0.22)',
    },
    dayRelativeBadgeText: { color: '#10B981', fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.6 },
    eventsGroup: {
      borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: cardBorder, backgroundColor: cardBg,
    },

    eventCard: { overflow: 'hidden' },
    eventCardGrouped: {
      backgroundColor: cardBg,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: cardBorder,
    },
    eventCardExpanded: { backgroundColor: isDark ? raisedBg : '#F8FAFC' },
    eventCardFirst: { borderTopLeftRadius: 16, borderTopRightRadius: 16, borderTopWidth: 1 },
    eventCardLast: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16, borderBottomWidth: 1, marginBottom: 20 },
    eventCardNotLast: { borderBottomWidth: 1, borderBottomColor: isDark ? divider : 'rgba(0,0,0,0.04)' },
    impactRail: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3.5 },
    eventRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 14, paddingLeft: 18, paddingRight: 14, gap: 12 },
    timeBlock: { width: 58, alignItems: 'center', gap: 6, paddingTop: 1 },
    timeText: { color: primaryText, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] },
    allDayPill: {
      flexDirection: 'row', alignItems: 'center', gap: 4,
      backgroundColor: 'rgba(139,92,246,0.12)', paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6,
      borderWidth: 1, borderColor: 'rgba(139,92,246,0.25)',
    },

    allDayText: { color: '#8B5CF6', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.6 },
    releasedPill: { backgroundColor: 'rgba(16,185,129,0.12)', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99 },
    releasedPillText: { color: '#10B981', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.4 },
    upcomingPill: {
      paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99,
      backgroundColor: isDark ? raisedBg : 'rgba(15,23,42,0.05)',
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.06)',
    },
    upcomingPillText: { color: subtleText, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.4 },
    deltaPill: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99 },
    deltaPillText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
    holidayPill: { backgroundColor: 'rgba(139,92,246,0.12)', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99 },
    holidayPillText: { color: '#8B5CF6', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.4 },
    eventInfo: { flex: 1, gap: 6 },
    eventMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    metaSpacer: { flex: 1 },
    currencyTag: {
      paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6,
      backgroundColor: isDark ? raisedBg : 'rgba(15,23,42,0.05)',
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.05)',
    },

    currencyTagText: { color: isDark ? T.accent : '#4338CA', fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.4 },
    eventTitle: { color: primaryText, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 20 },
    eventTitleHoliday: { color: '#8B5CF6', fontStyle: 'italic' },
    valuePreview: { alignItems: 'flex-end', gap: 4 },
    previewActual: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold },
    previewForecast: { color: subtleText, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold },
    previewLabel: { color: isDark ? T.textDimmed : '#CBD5E1', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', letterSpacing: 0.5 },

    // Inline three-column mini metrics strip on collapsed rows.
    miniMetrics: {
      flexDirection: 'row', borderRadius: 10, overflow: 'hidden', marginTop: 2,
      backgroundColor: isDark ? raisedBg : '#F1F5F9',
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.05)',
    },
    miniMetric: { flex: 1, alignItems: 'center', paddingVertical: 6, gap: 2 },
    miniMetricBorder: { borderRightWidth: 1, borderRightColor: isDark ? divider : 'rgba(15,23,42,0.05)' },
    miniMetricLabel: { color: subtleText, fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.8 },
    miniMetricValue: { color: secondaryText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] },

    // ── Expanded analytical detail card ──────────────────────────────────────
    expandedPanel: { paddingHorizontal: 16, paddingBottom: 20, paddingTop: 4 },
    expandedCardInner: { paddingVertical: 14, paddingLeft: 18, paddingRight: 14, gap: 10 },
    expandedHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    expandedTime: { color: primaryText, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
    expandedTimeSuffix: { color: subtleText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular },
    impactPill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 99 },
    impactPillText: { marginLeft: 2, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.5 },
    expandedTitle: { color: primaryText, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 21 },
    valuesGrid: {
      flexDirection: 'row', borderRadius: 14, overflow: 'hidden',
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(0,0,0,0.06)',
      backgroundColor: isDark ? raisedBg : '#F1F5F9',
    },

    valueCell: { flex: 1, alignItems: 'center', paddingVertical: 12, paddingHorizontal: 4 },
    valueCellBorder: { borderRightWidth: 1, borderRightColor: isDark ? divider : 'rgba(0,0,0,0.05)' },
    valueCellLabel: { color: subtleText, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 1, marginBottom: 5 },
    valueCellData: { color: secondaryText, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
    variancePill: { marginTop: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 99 },
    variancePillText: { fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
    varianceSpacer: { height: 18 },
    expandedMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
    expandedMetaRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    expandedMetaText: { color: subtleText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
    statusPillText: { fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.4 },

    // Period and source badges from the live feed, plus the neutral all-day pill.
    periodTag: {
      paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5,
      backgroundColor: isDark ? raisedBg : 'rgba(15,23,42,0.05)',
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.05)',
    },
    periodTagText: { color: secondaryText, fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.4 },
    allDayEventPill: {
      flexDirection: 'row', alignItems: 'center', gap: 3,
      backgroundColor: isDark ? raisedBg : 'rgba(15,23,42,0.05)',
      paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6,
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.08)',
    },
    allDayEventText: { color: secondaryText, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.6 },
    allDayCompactPill: {
      paddingHorizontal: 5, paddingVertical: 3, borderRadius: 6, borderWidth: 1,
      alignItems: 'center', justifyContent: 'center', maxWidth: 58,
    },
    allDayCompactText: { fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.4 },
    sourcePill: {
      paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99,
      backgroundColor: isDark ? activeBg : 'rgba(79,70,229,0.08)',
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(79,70,229,0.14)',
    },
    sourcePillText: { color: accentColor, fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.6 },

    // Lazy recent-releases mini table inside the expanded analytical card.
    historyBox: {
      marginTop: 4, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 2,
      backgroundColor: isDark ? raisedBg : '#FFFFFF',
      borderWidth: 1, borderColor: isDark ? T.borderSubtle : 'rgba(15,23,42,0.06)',
    },
    historyHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    historyTitle: { color: primaryText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.3 },
    historyTableHeader: {
      flexDirection: 'row', alignItems: 'center', marginTop: 6, paddingVertical: 6,
      borderBottomWidth: 1, borderBottomColor: divider,
    },
    historyRow: {
      flexDirection: 'row', alignItems: 'center', paddingVertical: 6,
      borderBottomWidth: 1, borderBottomColor: isDark ? divider : 'rgba(15,23,42,0.04)',
    },
    historyCellDate: { flex: 1.15, color: secondaryText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
    historyCellVal: { flex: 1, color: primaryText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'], textAlign: 'right' },
    historyToggleBtn: {
      alignSelf: 'flex-end', marginTop: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99,
      backgroundColor: isDark ? activeBg : 'rgba(79,70,229,0.08)',
    },
    historyToggleText: { color: accentColor, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold },

    // ── Loading skeletons and empty / error states ───────────────────────────
    skeletonCard: {
      borderRadius: 16, padding: 16, gap: 10, marginBottom: 12,
      backgroundColor: cardBg, borderWidth: 1, borderColor: cardBorder,
    },
    skeletonBlock: { height: 12, borderRadius: 6, backgroundColor: isDark ? raisedBg : '#E2E8F0' },
    skeletonMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'center', marginTop: 4 },
    emptyState: { alignItems: 'center', paddingVertical: 44, paddingHorizontal: 24 },
    emptyIcon: {
      width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
      backgroundColor: isDark ? raisedBg : '#E2E8F0', marginBottom: 14,
    },

    emptyTitle: { color: secondaryText, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, textAlign: 'center' },
    emptySub: { color: subtleText, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, marginTop: 4, textAlign: 'center', lineHeight: 19 },
    emptyActionsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 18, flexWrap: 'wrap' },
    emptyResetBtn: {
      paddingHorizontal: 18, paddingVertical: 11, borderRadius: 12,
      backgroundColor: isDark ? activeBg : '#EEF2FF',
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(79,70,229,0.16)',
    },
    emptyPrimaryBtn: {
      paddingHorizontal: 18, paddingVertical: 11, borderRadius: 12, overflow: 'hidden',
      backgroundColor: accentColor,
    },

    emptyResetText: { color: accentColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold },
    emptyPrimaryText: { color: '#FFFFFF', fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold },
    emptySecondaryBtn: {
      paddingHorizontal: 18, paddingVertical: 11, borderRadius: 12,
      backgroundColor: isDark ? raisedBg : '#FFFFFF',
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(15,23,42,0.10)',
    },
    emptySecondaryText: { color: secondaryText, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold },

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
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: isDark ? T.border : 'rgba(0,0,0,0.06)',
      paddingHorizontal: 20,
      paddingBottom: 34,

      // Flat elevation during open — soft shadows can read as a shrinking ghost.
      elevation: 0,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffset: { width: 0, height: 0 },
    },

    modalHeader: { alignItems: 'center', paddingTop: 10, paddingBottom: 14 },
    modalHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: isDark ? T.borderHi : '#CBD5E1', marginBottom: 14 },
    modalTitle: { color: primaryText, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold },
    modalSub: { color: subtleText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, marginTop: 3 },
    modalGroupTitle: { color: subtleText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 1.2, marginBottom: 8, marginTop: 16 },
    modalImpactRow: { flexDirection: 'row', gap: 8 },
    modalImpactBtn: {
      flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start',
      gap: 10, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 14,
      borderWidth: 1.5, borderColor: isDark ? T.border : 'rgba(0,0,0,0.06)',
      backgroundColor: raisedBg,
    },

    modalImpactIndicator: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
    modalImpactLabel: { color: subtleText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, flexShrink: 1 },
    modalToggleRow: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingVertical: 14, paddingHorizontal: 14, borderRadius: 14,
      borderWidth: 1, borderColor: isDark ? T.border : 'rgba(0,0,0,0.06)',
      backgroundColor: raisedBg,
    },

    modalToggleRowActive: { borderColor: isDark ? T.borderHi : 'rgba(139,92,246,0.3)', backgroundColor: isDark ? activeBg : 'rgba(139,92,246,0.05)' },
    modalToggleLabel: { flex: 1, color: isDark ? T.textSub : '#334155', fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium },
    modalToggle: {
      width: 40, height: 22, borderRadius: 11, justifyContent: 'center',
      backgroundColor: isDark ? T.glass1 : '#CBD5E1', paddingHorizontal: 2,
    },

    modalToggleOn: { backgroundColor: '#8B5CF6' },
    modalToggleThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#FFFFFF' },
    modalToggleThumbOn: { alignSelf: 'flex-end' },
    modalDoneBtn: { marginTop: 22, borderRadius: 14, overflow: 'hidden', paddingVertical: 15, alignItems: 'center' },
    modalDoneBtnText: { color: '#FFFFFF', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.3 },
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
