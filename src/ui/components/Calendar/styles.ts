// =============================================================================
// FILE: src/ui/components/Calendar/styles.ts
//
// Light & Dark themed StyleSheet factory for the modular Calendar component
// system (`Calendar`, `CalendarHeader`, `WeekdayRow`, `MonthGrid`, `DayCell`,
// `AgendaList`).
//
// Design & contract guarantees:
//   - Strictly uses shared tokens (`ThemeColors`, `FONT_SIZE`, `FONT_WEIGHT`,
//     `LINE_HEIGHT`, `LETTER_SPACING`, `TABULAR_NUMS`, `TEXT_METRICS`).
//   - Zero raw numeric `fontSize`, zero forbidden `'800'|'900'|'bold'` weights,
//     zero module-scope `Dimensions.get(...)`.
//   - Minimum 44x44pt touch targets for every day cell and navigation control.
//   - Fixed row height (`CALENDAR_DAY_ROW_HEIGHT = 48`) so 4-, 5-, and 6-row
//     months and Reanimated month-to-week collapse never cause vertical jumps.
// =============================================================================

import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../theme/glass';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../theme/typography';

/** Fixed height of one day row so 4-, 5-, and 6-row layouts never jump. */
export const CALENDAR_DAY_ROW_HEIGHT = 48;

/** Height of the weekday header row (Sun..Sat / Mon..Sun). */
export const CALENDAR_WEEKDAY_ROW_HEIGHT = 28;

/** Fixed 6-row grid count used by default to keep month paging height constant. */
export const CALENDAR_FIXED_MONTH_ROWS = 6;

/** Total height of a 6-row month grid viewport. */
export const CALENDAR_MONTH_GRID_HEIGHT = CALENDAR_DAY_ROW_HEIGHT * CALENDAR_FIXED_MONTH_ROWS;

/** Minimum accessible touch target size (iOS HIG & Material Design). */
export const CALENDAR_MIN_TOUCH_TARGET = 44;

export function makeCalendarStyles(T: ThemeColors, isDark: boolean) {
  const surfaceBg = isDark ? T.bgSecondary : '#FFFFFF';
  const rangeFillColor = isDark ? 'rgba(52, 125, 255, 0.22)' : 'rgba(37, 99, 235, 0.14)';
  const todayFillColor = isDark ? 'rgba(52, 125, 255, 0.12)' : 'rgba(37, 99, 235, 0.08)';
  const weekendTextColor = isDark ? T.textSub : T.textMuted;

  const offlineBannerBg = isDark ? 'rgba(245, 158, 11, 0.16)' : '#FFFBEB';
  const offlineBannerBorder = isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A';
  const offlineBannerText = isDark ? '#FBBF24' : '#92400E';

  const agendaAccentBarWidth = 3;
  const agendaRowGap = 12;
  const agendaTimeColumnWidth = 56;
  const agendaBodyIndent =
    agendaAccentBarWidth + agendaRowGap + agendaTimeColumnWidth + agendaRowGap;

  return StyleSheet.create({
    // ── Container & card surfaces ──────────────────────────────────────────
    container: {
      flex: 1,
      minWidth: 0,
      minHeight: 0,
    },
    calendarCard: {
      backgroundColor: surfaceBg,
      borderWidth: 1,
      borderColor: T.border,
      borderRadius: 16,
      paddingTop: 10,
      paddingBottom: 4,
      overflow: 'hidden',
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.24 : 0.06,
      shadowRadius: 8,
      elevation: isDark ? 1 : 2,
    },

    // ── Header ─────────────────────────────────────────────────────────────
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      paddingHorizontal: 10,
      marginBottom: 4,
      gap: 8,
    },
    headerTitleGroup: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    headerTitleButton: {
      flexDirection: 'row',
      alignItems: 'center',
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      paddingHorizontal: 6,
      borderRadius: 10,
      flexShrink: 1,
    },
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: LETTER_SPACING.subtle,
      ...TEXT_METRICS,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    navButton: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 22,
      backgroundColor: T.glass1,
      borderWidth: 1,
      borderColor: T.border,
    },
    navButtonPressed: {
      backgroundColor: T.glass3,
      borderColor: T.borderHi,
      opacity: 0.85,
    },
    navButtonDisabled: {
      opacity: 0.32,
    },
    todayPill: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 22,
      backgroundColor: T.accentGlow,
      borderWidth: 1,
      borderColor: T.border,
    },
    todayPillText: {
      color: T.accent,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },
    collapsePill: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 22,
      backgroundColor: T.glass1,
      borderWidth: 1,
      borderColor: T.border,
    },
    collapsePillText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },

    // ── Weekday row ────────────────────────────────────────────────────────
    weekdayRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: CALENDAR_WEEKDAY_ROW_HEIGHT,
      paddingHorizontal: 8,
    },
    weekdayCell: {
      flex: 1,
      minHeight: CALENDAR_WEEKDAY_ROW_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
    },
    weekdayText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: LETTER_SPACING.caps,
      textTransform: 'uppercase',
      textAlign: 'center',
      ...TEXT_METRICS,
    },
    weekdayWeekendText: {
      color: weekendTextColor,
    },

    // ── Month grid & animated collapsible viewport ─────────────────────────
    pagerViewport: {
      width: '100%',
      overflow: 'hidden',
    },
    monthPage: {
      paddingHorizontal: 8,
    },
    monthGrid: {
      width: '100%',
      flexDirection: 'column',
    },
    weekRow: {
      flexDirection: 'row',
      alignItems: 'center',
      width: '100%',
      height: CALENDAR_DAY_ROW_HEIGHT,
    },
    collapseHandleArea: {
      width: '100%',
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 6,
    },
    collapseHandleBar: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: T.borderHi,
    },

    // ── Day cell ───────────────────────────────────────────────────────────
    dayCellSlot: {
      flex: 1,
      height: CALENDAR_DAY_ROW_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    rangeFillFull: {
      position: 'absolute',
      top: 4,
      bottom: 4,
      left: 0,
      right: 0,
      backgroundColor: rangeFillColor,
    },
    rangeFillRightHalf: {
      position: 'absolute',
      top: 4,
      bottom: 4,
      left: '50%',
      right: 0,
      backgroundColor: rangeFillColor,
    },
    rangeFillLeftHalf: {
      position: 'absolute',
      top: 4,
      bottom: 4,
      left: 0,
      right: '50%',
      backgroundColor: rangeFillColor,
    },
    dayButton: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      width: CALENDAR_MIN_TOUCH_TARGET,
      height: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: 'transparent',
      backgroundColor: 'transparent',
    },
    dayButtonSelected: {
      backgroundColor: T.accent,
      borderColor: T.accent,
    },
    dayButtonToday: {
      backgroundColor: todayFillColor,
      borderColor: T.accent,
    },
    dayButtonPressed: {
      opacity: 0.72,
    },
    dayText: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      textAlign: 'center',
      ...TEXT_METRICS,
    },
    dayTextSelected: {
      color: '#FFFFFF',
      fontWeight: FONT_WEIGHT.semibold,
    },
    dayTextToday: {
      color: T.accent,
      fontWeight: FONT_WEIGHT.semibold,
    },
    dayTextInRange: {
      color: T.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    dayTextDisabled: {
      color: T.textFaint,
      fontWeight: FONT_WEIGHT.regular,
    },
    dayTextOutsideMonth: {
      color: T.textDimmed,
      fontWeight: FONT_WEIGHT.regular,
      opacity: 0.65,
    },
    dayTextWeekend: {
      color: weekendTextColor,
    },
    eventIndicatorRow: {
      position: 'absolute',
      bottom: 5,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
    },
    eventDot: {
      width: 4,
      height: 4,
      borderRadius: 2,
      backgroundColor: T.accent,
    },
    eventDotOnSelected: {
      backgroundColor: '#FFFFFF',
    },
    eventCountBadge: {
      position: 'absolute',
      top: 1,
      right: 1,
      minWidth: 16,
      minHeight: 16,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 3,
      borderRadius: 8,
      backgroundColor: T.accent,
      borderWidth: 1,
      borderColor: surfaceBg,
    },
    eventCountBadgeSelected: {
      backgroundColor: isDark ? '#0F172A' : '#1E3A8A',
      borderColor: '#FFFFFF',
    },
    eventCountBadgeText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.nano,
      lineHeight: LINE_HEIGHT.nano,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      textAlign: 'center',
      ...TEXT_METRICS,
    },

    // ── Agenda list ────────────────────────────────────────────────────────
    agendaContainer: {
      flex: 1,
      minHeight: 180,
      marginTop: 12,
      backgroundColor: surfaceBg,
      borderWidth: 1,
      borderColor: T.border,
      borderRadius: 16,
      overflow: 'hidden',
    },
    agendaHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: T.borderSubtle,
      gap: 8,
    },
    agendaHeaderTitle: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: LETTER_SPACING.subtle,
      ...TEXT_METRICS,
    },
    agendaHeaderCount: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    agendaListContent: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      paddingBottom: 16,
      flexGrow: 1,
    },
    agendaOfflineBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: 14,
      marginTop: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: offlineBannerBg,
      borderWidth: 1,
      borderColor: offlineBannerBorder,
    },
    agendaOfflineBannerText: {
      flex: 1,
      minWidth: 0,
      color: offlineBannerText,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    agendaStateCard: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
      paddingVertical: 28,
    },
    agendaStateIconWrap: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.accentGlow,
      marginBottom: 10,
    },
    agendaStateTitle: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'center',
      ...TEXT_METRICS,
    },
    agendaStateSubtitle: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'center',
      marginTop: 6,
      ...TEXT_METRICS,
    },
    agendaRetryButton: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 18,
      paddingVertical: 10,
      marginTop: 14,
      borderRadius: 22,
      backgroundColor: T.accent,
    },
    agendaRetryButtonText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },
    agendaEventRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: 6,
      paddingVertical: 10,
      borderRadius: 10,
    },
    agendaEventRowPressed: {
      backgroundColor: T.glass3,
    },
    agendaEventAccentBar: {
      width: agendaAccentBarWidth,
      alignSelf: 'stretch',
      minHeight: 28,
      borderRadius: 2,
      backgroundColor: T.accent,
      marginRight: agendaRowGap,
    },
    agendaEventTimeCol: {
      width: agendaTimeColumnWidth,
      justifyContent: 'center',
      marginRight: agendaRowGap,
    },
    agendaEventTimeText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    agendaEventAllDayText: {
      color: T.accent,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: LETTER_SPACING.caps,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    agendaEventBody: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },
    agendaEventTitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    agendaEventSubtitle: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
      ...TEXT_METRICS,
    },
    agendaEventBadge: {
      alignSelf: 'center',
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: T.accentGlow,
    },
    agendaEventBadgeText: {
      color: T.accent,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: TABULAR_NUMS,
      textAlign: 'center',
      ...TEXT_METRICS,
    },
    agendaSeparator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: T.borderSubtle,
      marginLeft: agendaBodyIndent,
    },
  });
}

export type CalendarStyles = ReturnType<typeof makeCalendarStyles>;
